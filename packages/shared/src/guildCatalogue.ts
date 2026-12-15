/** A reference distinguishes guilds whose visible tags are identical. */
export const guildReference=(g:any):string=>String(g?.reference||g?.tag||'');
export function resolveCatalogueGuild(guilds:any[],reference:string):any {
 const raw=String(reference??'').trim();if(!raw)return undefined;
 const candidates=[raw];
 const bracketed=raw.match(/^\s*[\[(【]\s*([^\]\)】]{1,20})\s*[\])】]/);
 if(bracketed?.[1])candidates.push(bracketed[1].trim());
 for(const ref of candidates){
  const direct=guilds.find(g=>guildReference(g)===ref);if(direct)return direct;
  const tagExact=guilds.filter(g=>String(g?.tag??'').trim()===ref);if(tagExact.length===1)return tagExact[0];
  const alias=guilds.filter(g=>(g.aliases??[]).includes(ref));if(alias.length===1)return alias[0];
  const folded=guilds.filter(g=>guildReference(g).toLowerCase()===ref.toLowerCase()||String(g?.tag??'').trim().toLowerCase()===ref.toLowerCase());if(folded.length===1)return folded[0];
 }
 return undefined;
}
export function mergeGuildCatalogue(defaults:any[],saved:any[]):any[]{
 const records=defaults.map(g=>({...g}));
 for(const g of Array.isArray(saved)?saved:[]){if(!g?.tag)continue;
 const previous=records.find(d=>g.id&&d.id===g.id)||resolveCatalogueGuild(records,guildReference(g));
 if(previous)Object.assign(previous,g);else records.push({...g});
 }return records.filter(g=>String(g.tag).trim().toUpperCase()!=='YIP');
}

/** BOM can always host signups. Other guilds use the catalogue's alliance setting. */
export function portBattleSignupGuildTags(guilds: { tag?: string; allied?: boolean }[]): string[] {
  const tags = new Map([['BOM', 'BOM']]);
  for (const guild of guilds) {
    const tag = guild.tag?.trim();
    if (!tag || guild.allied !== true) continue;
    const key = tag.toUpperCase();
    if (key !== 'YIP' && !tags.has(key)) tags.set(key, tag);
  }
  return [...tags.values()];
}
