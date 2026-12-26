import {prepareMedium} from './medium.mjs';
import {silero} from './vad.mjs';
import {koreanModel} from './korean.mjs';
import {englishModel} from './english.mjs';
import {pairs,bilingual,router} from './translate.mjs';
import {render} from './battle.mjs';
import {loadRuntime,modelOptions,threadCount} from './runtime.mjs';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {join} from 'node:path';

const directory=fileURLToPath(new URL('.',import.meta.url));
import {labels} from '../languages.mjs';
export const languages=new Set(Object.keys(labels));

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
// spoken is one code, a list of codes to choose between, or undefined for all seven.
export function languagePrefix(config,spoken){
 const wanted=spoken===undefined?languages:new Set([spoken].flat());
 const ids=new Map(Object.entries(config.lang_to_id).map(([tag,id])=>[id,tag.slice(2,-2)]).filter(([,language])=>languages.has(language)&&wanted.has(language)));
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

// Whisper always works through a 30 second window, however short the phrase is. One caption job runs at a time,
// and a phrase that waits longer than 3.5 seconds is dropped. So the model has to keep up with people talking.
export const liveMs=3000;
// Time and free memory of the bigger models, compared with Whisper Base on the same computer.
const bigger=[{size:'medium',cost:9,memory:3.5},{size:'small',cost:3.2,memory:2}];
/** A model that the owner asked for by name, or null to choose the best one that is fast enough. */
export function whisperSize(env){
 const size=env.MISFIT_WHISPER_MODEL||'auto';
 if(!['auto','tiny','base','small','medium'].includes(size))throw Error('Choose auto, tiny, base, small or medium for MISFIT_WHISPER_MODEL');
 return size==='auto'?null:size;
}
/** Bigger models worth downloading, best first, when Base needs this long for one phrase. */
export const worthTrying=(baseMs,freeGiB=Infinity)=>bigger.filter(m=>baseMs*m.cost<=liveMs*1.15&&freeGiB>m.memory).map(m=>m.size);

// Correct only unambiguous spoken spellings. Keep ordinary words and headings intact.
export function callout(line,src){
 if(src!=='en')return line;
 return line.replace(/\bB[ .-]+O[ .-]+M\b/gi,'BOM')
  .replace(/\b(?:light|lite)[ -]foot\b/gi,'Litefoot')
  .replace(/\bsaxon shot\b/gi,'Saxon Shot')
  .replace(/\bheavy shot\b/gi,'Heavy Shot');
}

// The Latin detector cannot reliably distinguish one-word greetings.
// Script detection in sourceOf still handles Korean, Chinese and Russian.
export function ticketDetector(detect,source){
 if(!source)return detect;
 return (line,options)=>{
  const guess=detect(line,options);
  if(['en','es','fr','de'].includes(source))
   return line.trim().split(/\s+/).length<=3?source:guess||source;
  return guess||'en';
 };
}

export async function createEngine(progress,textReady=()=>{}){
 progress('installing');
 const {library,runtime}=await dependencies();
 const threads=threadCount();
 const {pipeline,env}=library;
 console.info('[misfit-local] ONNX backend',runtime,'threads',threads);
 env.cacheDir=join(process.cwd(),'data','misfit-models');
 const options=modelOptions(runtime,threads);
 const {detect}=await import('tinyld');
 const GiB=1024**3,free=()=>process.availableMemory?.()??Infinity;
 const attempt=async(name,load)=>{
  try{const model=await load();console.info('[misfit-local]',name,'ready');return model;}
  catch(error){console.warn('[misfit-local]',name,'unavailable.',String(error.message).slice(0,160));return null;}
 };
 progress('translation');
 const direct=new Map();
 // The eight pairs are about 1.1 GB of weights. Do not begin a set the host could
 // not finish, since it would then need the multilingual model as well.
 const fast=process.env.MISFIT_TRANSLATION_MODEL!=='multilingual'&&free()>4.5*GiB;
 const korean=process.env.MISFIT_KOREAN_MODEL!=='multilingual'&&process.env.MISFIT_TRANSLATION_MODEL!=='multilingual';
 let general;
 // Share one load between callers, and let a failed download be tried again.
 const loadGeneral=()=>general??=pipeline('translation','Xenova/m2m100_418M',options).catch(error=>{general=undefined;throw error;});
 // Without the pairs, reserve room for the model that covers everything first.
 if(!fast)await loadGeneral();
 if(korean&&(fast||free()>1.5*GiB)){
  const run=await attempt('English to Korean OPUS-MT',()=>koreanModel(library,options));
  if(run)direct.set('en-ko',run);
 }
 if(fast)for(const pair of pairs){
  const run=await attempt(pair.src+' to '+pair.tgt+' OPUS-MT',()=>bilingual(library,options,pair));
  if(run)direct.set(pair.src+'-'+pair.tgt,run);
 }
 if(fast&&direct.size<pairs.length+1)await loadGeneral();
 const translate=router(direct,async(text,opts)=>(await loadGeneral())(text,opts));
 // Text tickets can translate while Whisper loads, and if voice setup fails.
 const text=async (line,lang,cancelled,pause,source)=>({
  [lang]:await render(line,lang,translate,ticketDetector(detect,source),cancelled,undefined,pause)
 });
 textReady(text);
 progress('speech');
 const chosen=whisperSize(process.env);
 const loadSpeech=async size=>{
  if(size==='medium')await prepareMedium(env.cacheDir);
  return pipeline('automatic-speech-recognition','Xenova/whisper-'+size,options);
 };
 async function recognizer(size){
  const asr=await loadSpeech(size);
  const config={...asr.model.config,...asr.model.generation_config};
  if(!config.lang_to_id||!config.task_to_id||!config.decoder_start_token_id)throw Error('Whisper multilingual tokens unavailable');
  // Prefixes are cached by hint: 'en', 'en,ko', or 'auto' for all seven.
  const prefixes=new Map();
  const prefix=hint=>{
   if(!prefixes.has(hint))prefixes.set(hint,languagePrefix(config,hint==='auto'?undefined:hint.split(',')));
   return prefixes.get(hint);
  };
  const run=async(audio,spoken)=>{
   const {ids,force}=prefix(spoken);
   const {input_features}=await asr.processor(audio);
   const output=await asr.model.generate({inputs:input_features,decoder_input_ids:[config.decoder_start_token_id],
    logits_processor:[force],max_new_tokens:64,num_beams:1,do_sample:false});
   const tokens=Array.from(output.data,Number);
   return {src:ids.get(tokens[1]),line:asr.tokenizer.decode(tokens.slice(4),{skip_special_tokens:true}).trim()};
  };
  // Time real work before anything else loads. The first run also warms up, so it does not count.
  try{
   const sample=new Float32Array(48000);
   await run(sample,'auto');
   const start=performance.now();
   await run(sample,'auto');
   const ms=Math.round(performance.now()-start);
   console.info('[misfit-local] Whisper',size,'takes',ms,'ms for one phrase');
   return {size,run,ms,dispose:()=>asr.dispose()};
  }catch(error){
   await asr.dispose();
   throw error;
  }
 }
 const load=async size=>{
  try{return await recognizer(size);}
  catch(error){console.warn('[misfit-local] Whisper',size,'unavailable.',String(error.message).slice(0,160));return null;}
 };
 let speech=chosen?await load(chosen):null;
 if(speech&&speech.ms>liveMs)console.warn('[misfit-local] Whisper',speech.size,'is too slow for live captions here. Some phrases will be missed. Remove MISFIT_WHISPER_MODEL to let Misfit choose.');
 if(!speech){
  speech=await load('base');
  // Try a more accurate model only where Base shows that it can keep up.
  if(speech&&!chosen)for(const size of worthTrying(speech.ms,free()/GiB)){
   const better=await load(size);
   if(better&&better.ms<=liveMs){await speech.dispose();speech=better;break;}
   await better?.dispose();
  }
  speech??=await recognizer('tiny');
 }
 const recognize=speech.run;
 console.info('[misfit-local] Speech model: Whisper',speech.size);
 let vad=await attempt('Silero VAD',()=>silero(runtime,env.cacheDir));
 let english=null;
 // Moonshine works only as long as the phrase is, so English stays quick. Small and Medium are better than it.
 const small=speech.size==='tiny'||speech.size==='base',wish=process.env.MISFIT_ENGLISH_MODEL;
 if((wish==='moonshine'||small&&wish!=='whisper')&&free()>1.25*GiB){
  english=await attempt('English Moonshine',()=>englishModel(library,options));
 }
 async function transcribe(audio,spoken){
  if(spoken==='en'&&english){
   try{
    const line=await english(audio);
    if(line!==null)return {line,src:'en'};
   }catch{
    english=null;
    console.warn('[misfit-local] English Moonshine failed. Using Whisper until restart.');
   }
  }
  return recognize(audio,spoken);
 }
 async function infer(audio,targets,cancelled=()=>false,spoken='auto',emit){
  if(vad){
   try{if(!await vad(audio,cancelled))return {};}
   catch(err){
    console.warn('[misfit-local] Silero unavailable, retaining phrase audio.',String(err).slice(0,120));
    vad=null;
   }
  }
  if(cancelled())return {};
  const {line:raw,src}=await transcribe(audio,spoken);
  const line=callout(raw,src);
  const results={};
  if(!line||!languages.has(src))return results;
  // Deliver the transcript, then direct pairs, before anything that needs two passes.
  const rank=lang=>lang===src?0:direct.has(src+'-'+lang)?1:2;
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
 for(const lang of ['ko','ru','es','zh']){
  const check=await translate('Turn left.',{src_lang:'en',tgt_lang:lang,max_new_tokens:20});
  if(!check[0]?.translation_text)throw Error('Translation self-test failed');
 }
 return Object.assign(infer,{text,runtime});
}
