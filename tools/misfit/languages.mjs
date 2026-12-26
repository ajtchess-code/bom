// English is the main post. The order of the other languages matches pb-language.mjs.
export const labels={ko:'한국어',ru:'Русский',es:'Español',zh:'中文',fr:'Français',de:'Deutsch',en:'English'};
export const translated=Object.keys(labels).filter(code=>code!=='en');
export const threadName=translated.map(code=>labels[code]).join(' · ');

// Refresh only names previously supplied by Misfit, leaving custom thread names intact.
const oldNames=new Set(['한국어 · Русский · Español','한국어 · Русский · Español · 中文']);
export async function refreshThreadName(thread,bot){
 if(bot&&thread.ownerId===bot&&oldNames.has(thread.name)){
  await thread.setName(threadName).catch(e=>console.warn('[translations] Could not update thread name',e.code));
 }
}
