// Run from the repository root with Sharp and Noto Serif CJK installed.
// Ship the finished assets so Discord always gets a static file, independent of server fonts.
import sharp from 'sharp';
const dir='apps/dashboard/public/wosb/pb';
const titles={
 signups:{ko:['항구전','참가 신청'],ru:['ЗАПИСЬ НА БОИ','ЗА ПОРТЫ'],es:['INSCRIPCIÓN A','BATALLAS POR PUERTOS'],zh:['港口战','报名']},
 schedule:{ko:['항구전','일정'],ru:['РАСПИСАНИЕ','БОЁВ ЗА ПОРТЫ'],es:['CALENDARIO DE','BATALLAS POR PUERTOS'],zh:['港口战','日程']},
 officers:{ko:['현재','장교 명단'],ru:['ДЕЙСТВУЮЩИЕ','ОФИЦЕРЫ'],es:['OFICIALES','ACTUALES'],zh:['现任','军官']}
};
for(const [kind,captions] of Object.entries(titles)){
 const [x,y,w,h]={signups:[418,112,704,206],schedule:[403,106,716,206],officers:[436,107,722,222]}[kind];
 const base=await sharp(dir+'/pb-'+kind+'-banner.png').resize(1200,400).png().toBuffer();
 for(const [lang,lines] of Object.entries(captions)){
  const parts=[],font=({ko:'Noto Serif CJK KR',zh:'Noto Serif CJK SC'})[lang]||'DejaVu Serif';
  const plate=Buffer.from(`<svg width="${w}" height="${h}"><defs>
  <linearGradient id="wood" x2="0" y2="1"><stop stop-color="#080707"/><stop offset=".52" stop-color="#211913"/><stop offset="1" stop-color="#08090b"/></linearGradient>
  <linearGradient id="brass"><stop stop-color="#724321"/><stop offset=".5" stop-color="#deb867"/><stop offset="1" stop-color="#714119"/></linearGradient></defs>
  <rect width="100%" height="100%" fill="url(#wood)" rx="9"/>
  <path d="M16 4H${w-16}l12 12V${h-16}l-12 12H16L4 ${h-16}V16Z" stroke="url(#brass)" stroke-width="2" fill="none"/>
  <path d="M19 ${h/2}H${w-19}" stroke="url(#brass)" opacity=".5"/>
  </svg>`);
  parts.push({input:plate,left:x,top:y});
  for(const [i,text] of lines.entries()){
   const mask=await sharp({text:{text,font:font+' Bold 140',rgba:true}}).resize(w-54,Math.floor(h/2)-28,{fit:'inside'}).png().toBuffer({resolveWithObject:true});
   const {width,height}=mask.info,left=x+Math.round((w-width)/2),top=y+Math.round(h*(i+.5)/2-height/2);
   const gold=Buffer.from(`<svg width="${width}" height="${height}"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#fff1b8"/><stop offset=".36" stop-color="#ffd277"/><stop offset=".55" stop-color="#da9239"/><stop offset=".78" stop-color="#f7be59"/><stop offset="1" stop-color="#af631e"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`);
   const ink=await sharp(gold).composite([{input:mask.data,blend:'dest-in'}]).png().toBuffer();
   parts.push({input:mask.data,left:left+2,top:top+4},{input:ink,left,top});
  }
  await sharp(base).composite(parts).webp({quality:91}).toFile(`${dir}/pb-${kind}-banner.${lang}.webp`);
 }
}
