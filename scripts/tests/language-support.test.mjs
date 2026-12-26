import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {tr} from '../../packages/shared/dist/index.js';
import {LANGUAGES} from '../../apps/controller/dist/recruitmentText.js';
import {languages} from '../../tools/misfit/local/engine.mjs';
import {threadLanguages} from '../../tools/misfit/channel-threads.mjs';
import {languages as mirrors,translate} from '../../tools/misfit/pb-language.mjs';
import {refreshThreadName,threadName} from '../../tools/misfit/languages.mjs';

const supported=['de','en','es','fr','ko','ru','zh'];
const read=path=>readFile(new URL('../../'+path,import.meta.url),'utf8');
test('the seven guild languages stay available across member tools',async()=>{
 const page=stripTypeScriptTypes(await read('apps/dashboard/lib/misfitText.ts')).replaceAll('export ','');
 const companion=Function(page+';return languages')();
 for(const codes of [[...languages],LANGUAGES.map(l=>l.code),threadLanguages.map(([code])=>code),['en',...mirrors],Object.keys(companion)]){
  assert.deepEqual(codes.sort(),supported);
 }
 const rankings=await read('apps/dashboard/app/rankings/page.tsx');
 for(const code of supported){
  const line=rankings.split('\n').find(row=>row.startsWith('  '+code+': "'));
  assert.equal(line?.split('|').length,30,code);
  if(code==='en')continue;
  assert.notEqual(tr(code,'nothingPlaying'),tr('en','nothingPlaying'));
  assert.notEqual(translate('Port Battle Schedule',code),'Port Battle Schedule');
  assert.doesNotMatch(translate('Battle starts in 5 min · 3rd rate',code),/undefined|Battle starts|3rd rate/);
 }
});
test('only legacy translation threads owned by Misfit get the new language list',async()=>{
 const changes=[],thread={name:'한국어 · Русский · Español',ownerId:'bot',setName:async name=>changes.push(name)};
 await refreshThreadName(thread,'bot');
 await refreshThreadName(thread,'somebody');
 await refreshThreadName({...thread,name:'My notes'},'bot');
 assert.deepEqual(changes,[threadName]);
 assert.match(threadName,/Français · Deutsch/);
});
