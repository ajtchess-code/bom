// Ship, port and ammunition names as the game itself writes them in each language.
// glossary.json comes from the WoSB Wiki. Rebuild it with ../build_glossary.py.
import {readFileSync} from 'node:fs';
const order=['en','ko','ru','es','zh'];
const rows=JSON.parse(readFileSync(new URL('../glossary.json',import.meta.url),'utf8'));
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/[’']/g,"[’']").replace(/ /g,'\\s+');
const tables=new Map(order.map((lang,column)=>{
 const exact=new Map(),loose=new Map();
 for(const row of rows){
  const term=row[column];
  // One short syllable in Korean or Chinese is often part of another word.
  if((lang==='ko'||lang==='zh')&&/^[^\p{Script=Latin}]+$/u.test(term)&&term.length<3&&!row[0].includes(' '))continue;
  // "Leopard" is a ship, "a leopard" is not. Names of two words or more are safe in any case.
  const proper=!/\s/.test(term)&&/^\p{Lu}/u.test(term);
  const map=proper?exact:loose,key=proper?term:term.toLowerCase();
  if(!map.has(key))map.set(key,row);
 }
 const sorted=[...exact.keys(),...loose.keys()].sort((a,b)=>b.length-a.length);
 const edge=lang==='ko'?['(?<!\\p{L})','']:lang==='zh'?['','']:['(?<![\\p{L}\\d])','(?![\\p{L}\\d])'];
 return [lang,{exact,loose,pattern:new RegExp(edge[0]+'(?:'+sorted.map(escape).join('|')+')'+edge[1],'giu')}];
}));
const tidy=s=>s.replace(/\s+/g,' ').replace(/'/g,'’');

/** Every glossary name in the text, with how the target language writes it. */
export function names(text,src,tgt){
 const table=tables.get(src),column=order.indexOf(tgt);
 if(!table||column<0||src===tgt)return [];
 const found=[];
 for(const match of text.matchAll(table.pattern)){
  const raw=match[0],row=table.exact.get(raw)??table.exact.get(tidy(raw))??table.loose.get(raw.toLowerCase())??table.loose.get(tidy(raw).toLowerCase());
  if(row)found.push({at:match.index,raw,name:row[column]});
 }
 return found;
}

const tag=i=>'X'+'QZJV'[i]+(i+1);
/** Hide names behind codes that models copy as they are. At most four per sentence. */
export function mask(text,found){
 let out='',from=0;
 found.slice(0,4).forEach(({at,raw},i)=>{out+=text.slice(from,at)+tag(i);from=at+raw.length;});
 return out+text.slice(from);
}
/** Put the names back, or return '' if the model lost, repeated or changed a code. */
export function unmask(text,found){
 let out=text;
 for(const [i,{name}] of found.slice(0,4).entries()){
  const parts=out.split(tag(i));
  if(parts.length!==2)return '';
  out=parts[0]+name+parts[1];
 }
 return /X[QZJV]\d/.test(out)?'':out;
}
