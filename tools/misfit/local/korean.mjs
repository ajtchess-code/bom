// Helsinki-NLP opus-mt-tc-big-en-ko, quantized ONNX export by teamwon
// https://huggingface.co/teamwon/opus-mt-en-ko-onnx (CC BY 4.0).
import {createHash} from 'node:crypto';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const repo='teamwon/opus-mt-en-ko-onnx';
const revision='02880a71a90306e381027ce6621e38d262fef479';
const digest='6d5082192897c52fe701fe73a08360f54fb5f1c8e9c0b0316bdc498801bb53cb';
const valid=bytes=>bytes&&createHash('sha256').update(bytes).digest('hex')===digest;

// This export has separate source and target vocabularies. The standard
// translation pipeline would decode Korean output with the English vocabulary.
async function targetVocabulary(cache){
 const dir=join(cache,repo,revision),file=join(dir,'tokenizer_target.json');
 let bytes=await readFile(file).catch(()=>null);
 if(!valid(bytes)){
  const response=await fetch('https://huggingface.co/'+repo+'/resolve/'+revision+'/tokenizer_target.json',{signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw Error('Korean vocabulary download failed');
  bytes=Buffer.from(await response.arrayBuffer());
  if(!valid(bytes))throw Error('Korean vocabulary mismatch');
  await mkdir(dir,{recursive:true});
  const tmp=file+'.'+process.pid+'.tmp';
  await writeFile(tmp,bytes);await rename(tmp,file);
 }
 return JSON.parse(bytes.toString('utf8'));
}

export async function koreanModel(library,options){
 const {env,AutoModelForSeq2SeqLM,PreTrainedTokenizer}=library;
 const opts={...options,revision};
 const source=await PreTrainedTokenizer.from_pretrained(repo,opts);
 const target=new PreTrainedTokenizer(await targetVocabulary(env.cacheDir),{
  pad_token:'<pad>',eos_token:'</s>',unk_token:'<unk>',clean_up_tokenization_spaces:false
 });
 const model=await AutoModelForSeq2SeqLM.from_pretrained(repo,opts);
 async function run(text,limit){
  const output=await model.generate({...source(text),max_new_tokens:limit,num_beams:1,do_sample:false});
  const ids=Array.from(output.data,Number);
  if(ids.at(-1)!==2||ids.includes(0))return '';
  return target.decode(ids.filter(id=>id!==32000&&id!==2),{skip_special_tokens:true}).trim();
 }
 try{
  if(!/\p{Script=Hangul}/u.test(await run('Can you hear me now?',32)))throw Error('Korean translation self-test failed');
  return run;
 }catch(error){await model.dispose();throw error;}
}

export function routeTranslation(general,korean){
 let failed=false;
 return async (text,opts)=>{
  if(!failed&&opts.src_lang==='en'&&opts.tgt_lang==='ko'){
   try{
    const line=await korean(text,opts.max_new_tokens);
    if(line&&/\p{Script=Hangul}/u.test(line))return [{translation_text:line}];
   }catch{
    failed=true;
    console.warn('[misfit-local] Korean model failed. Using multilingual translation until restart.');
   }
  }
  return general(text,opts);
 };
}
