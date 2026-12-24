// Full callouts only. Never replace a keyword inside a longer order.
const codes=['en','es','ko','ru'];
export const orders=[
 ['Hold fire','Alto el fuego','사격 중지','Прекратить огонь'],
 ['Do not fire','No disparen','사격 금지','Не стрелять'],
 ['Open fire','Abran fuego','사격 개시','Открыть огонь'],
 ['Fire','Fuego','발사','Огонь'],
 ['Focus fire','Concentren el fuego','집중 사격','Сосредоточить огонь'],
 ['Turn left','Giren a la izquierda','좌회전','Поворот налево'],
 ['Turn right','Giren a la derecha','우회전','Поворот направо'],
 ['Turn to port','Giren a babor','좌현으로 선회','Повернуть на левый борт'],
 ['Turn to starboard','Giren a estribor','우현으로 선회','Повернуть на правый борт'],
 ['Hard to port','Todo a babor','좌현 전타','Лево на борт'],
 ['Hard to starboard','Todo a estribor','우현 전타','Право на борт'],
 ['Hold position','Mantengan la posición','위치 유지','Удерживать позицию'],
 ['Hold the line','Mantengan la línea','전열 유지','Держать строй'],
 ['Form a line','Formen una línea','전열 형성','Построиться в линию'],
 ['Full speed ahead','Avante toda','전속 전진','Полный вперёд'],
 ['Slow down','Reduzcan la velocidad','감속','Сбавить скорость'],
 ['Fall back','Retrocedan','후퇴','Отступить'],
 ['Regroup','Reagrúpense','재집결','Перегруппироваться'],
 ['Do not chase','No los persigan','추격 금지','Не преследовать'],
 ['Do not push','No avancen','전진 금지','Не наступать'],
 ['Push forward','Avancen','전진','Вперёд'],
 ['Left flank','Flanco izquierdo','좌익','Левый фланг'],
 ['Right flank','Flanco derecho','우익','Правый фланг'],
 ['Red flare','Bengala roja','빨간색 신호탄','Красная сигнальная ракета'],
 ['Blue flare','Bengala azul','파란색 신호탄','Синяя сигнальная ракета'],
 ['Gold flare','Bengala dorada','금색 신호탄','Золотая сигнальная ракета'],
 ['Drop mines','Suelten minas','기뢰 투하','Сбросить мины'],
 ['Watch out for mines','Cuidado con las minas','기뢰 조심','Осторожно, мины'],
 ['Port battle','Batalla por el puerto','항구전','Битва за порт']
];
const normalize=s=>s.normalize('NFC').trim().replace(/’/gu,"'").replace(/\s+/gu,' ').toLowerCase().replace(/ё/gu,'е');
const dictionary=new Map();
for(const row of orders)for(const phrase of row)dictionary.set(normalize(phrase),row);
for(const [phrase,aliases] of [
 ['Hold fire',['cease fire','hold your fire','alto el fuego','прекратить стрельбу','사격중지']],
 ['Do not fire',["don't fire","don't shoot","do not shoot",'no disparar','не стреляйте','쏘지 마']],
 ['Do not chase',["don't chase",'не гнаться']],
 ['Do not push',["don't push"]],
 ['Fall back',['retreat','pull back','retírense','отходим','отход']],
 ['Turn left',['gira a la izquierda','налево','왼쪽으로 돌아']],
 ['Turn right',['gira a la derecha','направо','오른쪽으로 돌아']]
])for(const alias of aliases)dictionary.set(normalize(alias),dictionary.get(normalize(phrase)));

export function callout(line,target){
 const parts=/^(.+?)([.!。！]*)$/u.exec(line.trim());
 if(!parts)return;
 const row=dictionary.get(normalize(parts[1]));
 if(row)return row[codes.indexOf(target)]+parts[2];
}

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
 const exact=callout(line,target);
 if(exact)return exact;
 const fallback=spoken||sourceOf(line,detect);
 const result=[];
 for(const part of sentences(line)){
  if(cancelled())return '';
  if(part.literal){result.push(part.literal);continue;}
  const text=part.line.trim();
  const known=callout(text,target);
  const src=spoken||sourceOf(text,detect)||fallback;
  let output=known;
  if(!output){
   if(!src)return '';
   if(src===target)output=text;
   else{
    const response=await translate(text,{src_lang:src,tgt_lang:target,max_new_tokens:spoken?96:224,num_beams:1,do_sample:false});
    output=response[0]?.translation_text?.trim();
    if(!output)return '';
    // A changed heading or count is unsafe to present as a reliable translation.
    if((text.match(/\d+/g)||[]).join('|')!==(output.match(/\d+/g)||[]).join('|'))output='⚠ '+text;
   }
  }
  result.push(part.line.match(/^\s*/)[0]+output+part.line.match(/\s*$/)[0]);
 }
 return result.join('').trim();
}
