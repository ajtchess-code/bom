const protectedText=/(https?:\/\/[^\s]+|`[^`\n]+`|<(?:@!|@&|@|#)\d+>|<a?:\w+:\d+>)/gu;
export function sourceOf(text,detect){
 const clean=text.replace(protectedText,' ');
 const count=re=>clean.match(re)?.length||0;
 const ko=count(/\p{Script=Hangul}/gu),ru=count(/\p{Script=Cyrillic}/gu),latin=count(/\p{Script=Latin}/gu);
 if(ko&&ko>=ru&&ko>=latin)return 'ko';
 if(ru&&ru>=latin)return 'ru';
 if(!latin)return ko?'ko':ru?'ru':null;
 if(/[¿¡ñ]/iu.test(clean))return 'es';
 return detect(clean,{only:['en','es']})||null;
}
export function sentences(line){
 const out=[];
 for(const {segment} of new Intl.Segmenter('en',{granularity:'sentence'}).segment(line)){
  for(const part of segment.split(protectedText)){
   if(!part)continue;
   if(part.match(protectedText)||!/[\p{L}]/u.test(part)){out.push({literal:part});continue;}
   let remaining=part;
   while(remaining.length>320){
    const head=remaining.slice(0,320);
    const boundary=Math.max(head.lastIndexOf(' '),head.lastIndexOf(','));
    const split=boundary>120?boundary+1:head.replace(/[\uD800-\uDBFF]$/,'').length;
    out.push({line:remaining.slice(0,split)});remaining=remaining.slice(split);
   }
   if(remaining)out.push({line:remaining});
  }
 }
 return out;
}

export async function render(line,target,translate,detect,cancelled,spoken){
 const fallback=spoken||sourceOf(line,detect);
 const result=[];
 for(const part of sentences(line)){
  if(cancelled())return '';
  if(part.literal){result.push(part.literal);continue;}
  const text=part.line.trim();
  const src=spoken||sourceOf(text,detect)||fallback;
  if(!src)return '';
  let output=text;
  if(src!==target){
   const response=await translate(text,{src_lang:src,tgt_lang:target,max_new_tokens:spoken?96:224,num_beams:1,do_sample:false});
   output=response[0]?.translation_text?.trim();
   if(!output)return '';
   if((text.match(/\d+/g)||[]).join('|')!==(output.match(/\d+/g)||[]).join('|'))output='⚠ '+text;
  }
  result.push(part.line.match(/^\s*/)[0]+output+part.line.match(/\s*$/)[0]);
 }
 return result.join('').trim();
}
