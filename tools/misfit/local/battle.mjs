import {names,mask,unmask} from './glossary.mjs';
const protectedText=/(https?:\/\/[^\s]+|`[^`\n]+`|<(?:@!|@&|@|#)\d+>|<a?:\w+:\d+>|<t:\d+(?::[a-zA-Z])?>|@everyone|@here|\p{Extended_Pictographic}(?:[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]|\p{Extended_Pictographic})*)/gu;
const latinSpoken=new Set(['en','es','fr','de']);
export function sourceOf(text,detect){
 const clean=text.replace(protectedText,' ');
 const count=re=>clean.match(re)?.length||0;
 const ko=count(/\p{Script=Hangul}/gu),ru=count(/\p{Script=Cyrillic}/gu),latin=count(/\p{Script=Latin}/gu),zh=count(/\p{Script=Han}/gu);
 // Han characters carry about as much meaning as three Latin letters.
 if(zh&&zh>=ko&&zh>=ru&&zh*3>=latin)return 'zh';
 if(ko&&ko>=ru&&ko>=latin)return 'ko';
 if(ru&&ru>=latin)return 'ru';
 if(!latin)return ko?'ko':ru?'ru':null;
 if(/[¿¡ñ]/iu.test(clean))return 'es';
 return detect(clean,{only:['en','es','fr','de']})||null;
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

const englishNumbers='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const chineseDigits=new Map([...'零一二三四五六七八九'].map((c,i)=>[c,i]).concat([['两',2],['〇',0]]));
// Reads numbers up to 9,999 written with Chinese characters: 三 is 3, 二十五 is 25.
export function chineseNumbers(text){
 return text.replace(/[零〇一二两三四五六七八九十百千]+/g,run=>{
  if(!/[十百千]/.test(run))return [...run].map(c=>chineseDigits.get(c)).join('');
  let total=0,digit=0;
  for(const c of run){
   const unit={十:10,百:100,千:1000}[c];
   if(unit){total+=(digit||1)*unit;digit=0;}else digit=chineseDigits.get(c);
  }
  return String(total+digit);
 });
}
// Chinese also uses 一 in ordinary words, so extra numbers there are expected.
const list=s=>s.match(/\d+/g)||[];
function within(expected,actual){
 let i=0;
 for(const n of actual)if(n===expected[i])i++;
 return i===expected.length;
}
export function numbersMatch(text,output,src,tgt){
 const digits=s=>(s.match(/\d+/g)||[]).join('|');
 const expected=digits(text),actual=digits(output);
 if(expected===actual)return true;
 if(tgt==='zh')return within(list(text),list(chineseNumbers(output)));
 if(src==='zh')return within(list(text),list(output))&&within(list(output),list(chineseNumbers(text)));
 // Permit English number words on one side and digits on the other, without
 // relaxing checks on existing coordinates, quantities or headings.
 const spelled=s=>digits(s.replace(/\b[a-z]+\b/gi,word=>{
  const n=englishNumbers.indexOf(word.toLowerCase());
  return n<0?word:String(n);
 }));
 if(src==='en')return !!actual&&spelled(text)===actual;
 return !!expected&&spelled(output)===expected;
}

export async function render(line,target,translate,detect,cancelled,spoken,pause){
 const fallback=spoken||sourceOf(line,detect);
 const result=[];
 for(const part of sentences(line)){
  // Long messages step aside for live speech between sentences.
  await pause?.();
  if(cancelled())return '';
  if(part.literal){result.push(part.literal);continue;}
  const text=part.line.trim();
  let src=spoken||sourceOf(text,detect)||fallback;
  // A few words in the Latin alphabet are hard to tell apart, so go by the rest of the message.
  if(!spoken&&latinSpoken.has(src)&&latinSpoken.has(fallback)&&text.split(/\s+/).length<=3)src=fallback;
  if(!src)return '';
  let output=text;
  if(src!==target){
   const run=async line=>(await translate(line,{src_lang:src,tgt_lang:target,max_new_tokens:spoken?96:224,num_beams:1,do_sample:false}))[0]?.translation_text?.trim()||'';
   // Ship and port names keep the spelling the game uses, if the model leaves them in place.
   const found=names(text,src,target);
   if(found.length===1&&found[0].raw.length===text.replace(/[.!?。！？]+$/u,'').length)output=found[0].name;
   else{
    output='';
    if(found.length&&!cancelled()){
     const masked=mask(text,found),line=await run(masked);
     if(line&&numbersMatch(masked,line,src,target))output=unmask(line,found);
    }
    output||=cancelled()?'':await run(text);
    if(!output)return '';
    if(!numbersMatch(text,output,src,target))output='⚠ '+text;
   }
  }
  result.push(part.line.match(/^\s*/)[0]+output+part.line.match(/\s*$/)[0]);
 }
 return result.join('').trim();
}
