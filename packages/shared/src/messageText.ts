/** The words of a Discord message, whichever way it was written: plain text, embeds or the newer panels. */
export function messageText(m:{content?:string|null;embeds?:any[]|null;components?:any[]|null}):string{
  const parts:string[]=[];if(m.content)parts.push(m.content);
  for(const e of m.embeds??[]){const lines=[e.title,e.description,...(e.fields??[]).map((f:any)=>`${f.name}: ${f.value}`)].filter(Boolean);if(lines.length)parts.push(lines.join('\n'));}
  const walk=(c:any)=>{if(!c||typeof c!=='object')return;if(c.type===10&&c.content)parts.push(String(c.content));if(c.accessory)walk(c.accessory);for(const x of c.components??[])walk(x);};
  for(const c of m.components??[])walk(c);
  return parts.join('\n').trim();
}
