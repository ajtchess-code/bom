import {koreanModel,routeTranslation} from './korean.mjs';
import {render} from './battle.mjs';
import {loadRuntime,modelOptions} from './runtime.mjs';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {join} from 'node:path';

const directory=fileURLToPath(new URL('.',import.meta.url));
export const languages=new Set('en es ko ru'.split(' '));

async function dependencies(){
 const resolve=createRequire(import.meta.url).resolve;
 try{resolve('tinyld');resolve('@huggingface/transformers');resolve('onnxruntime-web');}
 catch(error){
  if(error.code!=='MODULE_NOT_FOUND')throw error;
  // Standalone install. No postinstall downloads of GPU runtimes on this CPU host.
  await new Promise((resolve,reject)=>{
   const child=spawn('npm',['install','--workspaces=false','--ignore-scripts','--omit=dev','--no-fund','--no-audit'],{
    cwd:directory,stdio:'inherit',timeout:240000,
    env:{HOME:process.env.HOME,PATH:process.env.PATH,TMPDIR:process.env.TMPDIR,NODE_EXTRA_CA_CERTS:process.env.NODE_EXTRA_CA_CERTS}
   });
   child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Dependency install failed')));
  });
 }
 return loadRuntime();
}

// Transformers.js 3 defaults to English unless supplied a language. Let Whisper
// choose the most likely language token, then force transcription without timestamps.
export function languagePrefix(config,spoken){
 const ids=new Map(Object.entries(config.lang_to_id).map(([tag,id])=>[id,tag.slice(2,-2)]).filter(([,language])=>languages.has(language)&&(!spoken||spoken===language)));
 const force=(history,logits)=>{
  const step=history[0].length;
  if(step>3)return logits;
  const scores=logits.data;
  let choice=step===2?config.task_to_id.transcribe:config.no_timestamps_token_id;
  if(step===1){
   choice=undefined;
   for(const id of ids.keys())if(choice===undefined||scores[id]>scores[choice])choice=id;
  }
  if(!Number.isInteger(choice)||choice>=scores.length)throw Error('Invalid Whisper configuration');
  scores.fill(-Infinity);scores[choice]=0;
  return logits;
 };
 return {ids,force};
}

export async function createEngine(progress){
 progress('installing');
 const {library,runtime}=await dependencies();
 const {pipeline,env}=library;
 console.info('[misfit-local] ONNX backend',runtime);
 env.cacheDir=join(process.cwd(),'data','misfit-models');
 const options=modelOptions(runtime);
 const {detect}=await import('tinyld');
 progress('speech');
 const preferred=process.env.MISFIT_WHISPER_MODEL||'base';
 if(!['tiny','base','small'].includes(preferred))throw Error('Choose tiny, base or small for MISFIT_WHISPER_MODEL');
 const loadSpeech=size=>pipeline('automatic-speech-recognition','Xenova/whisper-'+size,options);
 let asr;
 try{asr=await loadSpeech(preferred);console.info('[misfit-local] Whisper',preferred);}
 catch(error){
  if(preferred==='tiny')throw error;
  console.warn('[misfit-local] Preferred speech model failed to load. Retrying Whisper Tiny.');
  asr=await loadSpeech('tiny');
 }
 const config={...asr.model.config,...asr.model.generation_config};
 if(!config.lang_to_id||!config.task_to_id||!config.decoder_start_token_id)throw Error('Whisper multilingual tokens unavailable');
 const automatic=languagePrefix(config);
 const fixed=new Map([...languages].map(code=>[code,languagePrefix(config,code)]));
 progress('translation');
 const general=await pipeline('translation','Xenova/m2m100_418M',options);
 let translate=general;
 const memory=process.availableMemory?.();
 if(process.env.MISFIT_KOREAN_MODEL==='multilingual'||(memory!==undefined&&memory<1536*1024*1024)){
  console.info('[misfit-local] Korean using multilingual model due to configuration or available memory');
 }else{
  try{
   const korean=await koreanModel(library,options);
   translate=routeTranslation(general,korean);
   console.info('[misfit-local] English to Korean OPUS-MT ready');
  }catch(error){
   console.warn('[misfit-local] Korean model unavailable. Using multilingual model.',String(error.message).slice(0,160));
  }
 }
 async function infer(audio,targets,cancelled=()=>false,spoken,emit){
  const {ids,force}=fixed.get(spoken)??automatic;
  const {input_features}=await asr.processor(audio);
  const output=await asr.model.generate({inputs:input_features,decoder_input_ids:[config.decoder_start_token_id],
   logits_processor:[force],max_new_tokens:64,num_beams:1,do_sample:false});
  const tokens=Array.from(output.data,Number);
  const src=ids.get(tokens[1]);
  const line=asr.tokenizer.decode(tokens.slice(4),{skip_special_tokens:true}).trim();
  const results={};
  if(!line||!languages.has(src))return results;
  // Deliver the transcript and the fast bilingual path before slower decodes.
  const rank=lang=>lang===src?0:src==='en'&&lang==='ko'?1:2;
  for(const lang of [...targets].sort((a,b)=>rank(a)-rank(b))){
   if(cancelled())break;
   if(!languages.has(lang))continue;
   results[lang]=src===lang?line:await render(line,lang,translate,detect,cancelled,src);
   if(!cancelled())emit?.(lang,results[lang]);
  }
  return results;
 }
 progress('checking');
 // Smoke-test actual model inference before announcing readiness. No Discord audio involved.
 await infer(new Float32Array(16000),[]);
 for(const lang of ['ko','ru','es']){
  const check=await translate('Turn left.',{src_lang:'en',tgt_lang:lang,max_new_tokens:20});
  if(!check[0]?.translation_text)throw Error('Translation self-test failed');
 }
 const text=async (line,lang,cancelled)=>({[lang]:await render(line,lang,translate,detect,cancelled)});
 return Object.assign(infer,{text,runtime});
}
