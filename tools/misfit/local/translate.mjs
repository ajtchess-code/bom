// Small bilingual models answer much sooner than one large multilingual model.
// Helsinki-NLP OPUS-MT (CC BY 4.0 / Apache 2.0), ONNX exports by Xenova, pinned.
export const pairs=[
 ['ko','en','Xenova/opus-mt-ko-en','d9fa1ac6008242100fecb4fff9b0a5917a1be81f','왼쪽으로 돌아.'],
 ['en','es','Xenova/opus-mt-en-es','4b002a4c7edd54a7ced58877258b87f7efd3f892','Turn left.'],
 ['es','en','Xenova/opus-mt-es-en','eadfd7c658a9d8929ac3b8e996b68a68e2c7d480','Gira a la izquierda.'],
 ['zh','en','Xenova/opus-mt-zh-en','39d480d52a9ea3065a1f117adfe4dbc55de10e6f','向左转。'],
 ['en','zh','Xenova/opus-mt-en-zh','046f55aec303cdee3e0318604406d4df20f1e8ea','Turn left.'],
 ['en','ru','Xenova/opus-mt-en-ru','e050376e960175e8ddc5cff85025dc8436cddd68','Turn left.'],
 ['ru','en','Xenova/opus-mt-ru-en','afe8c6c738ec81b6d033fd8f44f9678a639a7c67','Поверни налево.'],
].map(([src,tgt,repo,revision,sample])=>({src,tgt,repo,revision,sample}));

const scripts={de:/\p{Script=Latin}/u,fr:/\p{Script=Latin}/u,ko:/\p{Script=Hangul}/u,ru:/\p{Script=Cyrillic}/u,en:/\p{Script=Latin}/u,es:/\p{Script=Latin}/u,zh:/\p{Script=Han}/u};
// This model writes several kinds of Chinese and needs to be told which.
const prefix=(src,tgt)=>src==='en'&&tgt==='zh'?'>>cmn_Hans<< ':'';
// Reject text in the wrong alphabet and runaway repetition. Neither is worth showing mid-battle.
export function usable(text,source,target){
 return typeof text==='string'&&scripts[target].test(text)&&text.length<=source.length*(target==='zh'?2:source.match(/\p{Script=Han}/u)?10:4)+60;
}

export async function bilingual(library,options,{repo,revision,sample,src,tgt}){
 const run=await library.pipeline('translation',repo,{...options,revision});
 const lead=prefix(src,tgt);
 const translate=async(text,limit)=>
  (await run(lead+text,{max_new_tokens:limit,num_beams:1,do_sample:false}))[0]?.translation_text?.replace(/^>>\w+<<\s*/,'').trim()??'';
 try{
  if(!usable(await translate(sample,24),sample,tgt))throw Error(src+' to '+tgt+' self-test failed');
  return translate;
 }catch(error){await run.dispose?.();throw error;}
}

// direct is a Map of 'src-tgt' to translate(text,limit). general covers every
// pair, is slow, and may be loaded only when something actually needs it.
export function router(direct,general){
 async function attempt(src,tgt,text,limit){
  const key=src+'-'+tgt,run=direct.get(key);
  if(!run)return '';
  try{
   const line=await run(text,limit);
   return usable(line,text,tgt)?line:'';
  }catch{
   direct.delete(key);
   console.warn('[misfit-local] '+key+' model failed. Using multilingual translation until restart.');
   return '';
  }
 }
 return async (text,opts)=>{
  const {src_lang:src,tgt_lang:tgt,max_new_tokens:limit}=opts;
  let line=await attempt(src,tgt,text,limit);
  // Two quick passes through English still beat one multilingual pass.
  if(!line&&src!=='en'&&tgt!=='en'&&direct.has(src+'-en')&&direct.has('en-'+tgt)){
   const english=await attempt(src,'en',text,limit);
   if(english)line=await attempt('en',tgt,english,limit);
  }
  return line?[{translation_text:line}]:general(text,opts);
 };
}
