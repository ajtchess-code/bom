import test from 'node:test';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const root=new URL('../../',import.meta.url);
const text=p=>readFileSync(new URL(p,root),'utf8');
const source=text('apps/controller/src/banterKnowledge.ts');
const {BANTER_VOICE,gazetteContext,seasonalVoice}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
test('live and preview share refined voice and retrieval',()=>{
 assert.equal(source,text('apps/api/src/banterKnowledge.ts'));
 for(const p of ['apps/controller/src/banter.ts','apps/api/src/banter.ts']){const s=text(p);assert.ok(s.includes('BANTER_VOICE'));assert.ok(s.includes('await gazetteContext('));stripTypeScriptTypes(s);}
 assert.ok(BANTER_VOICE.includes('schoolyard'));assert.ok(BANTER_VOICE.includes('never guild history'));
});
test('retrieval selects relevant lore, reloads changes, bounds context, and tolerates missing/bad files',async()=>{
 const original=process.cwd(),dir=await mkdtemp(join(tmpdir(),'bom-lore-'));process.chdir(dir);
 const write=async articles=>writeFile('data/banter/gazette-archive.json',JSON.stringify({articles}));
 try{
 assert.equal(await gazetteContext('Laguna'), '');await mkdir('data/banter',{recursive:true});
 await write([{id:'one',title:'Laguna',text:'Sir Litefoot led the Laguna campaign.'},{id:'two',title:'Aruba',text:'An entirely different campaign.'}]);
 const result=await gazetteContext('What happened in Laguna?');assert.ok(result.includes('Sir Litefoot'));assert.ok(!result.includes('different campaign'));assert.ok(result.includes('unverified historical satire'));
 assert.equal(await gazetteContext('electromagnetism'), '');
 await write([{id:'one',title:'Laguna',text:'A corrected Laguna story now includes the fleet.'}]);assert.ok((await gazetteContext('Laguna')).includes('corrected'));
 await write(Array.from({length:10},(_,i)=>({id:String(i),title:'Laguna',text:'Laguna '+i+' '+('x'.repeat(5000))})));assert.ok((await gazetteContext('Laguna')).length<4500);
 await writeFile('data/banter/gazette-archive.json','invalid json');assert.equal(await gazetteContext('Laguna'),'');
 }finally{process.chdir(original);await rm(dir,{recursive:true,force:true});}
});
test('bundled archive has readable text, distinct content IDs, and extraction provenance',()=>{
 const data=JSON.parse(text('data/banter/gazette-archive.json'));assert.equal(data.articles.length,46);assert.equal(new Set(data.articles.map(x=>x.id)).size,46);assert.ok(data.articles.every(x=>x.text.length>=80&&x.extraction&&x.libraryFileId));
});

const toneSource=text('packages/shared/src/banterTone.ts');
const {banterTone,banterToneInstructions}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(toneSource)).toString('base64'));
test('Misfit matches the current speaker and keeps unsolicited jokes situational',()=>{
 const samples=[
  ['direct','Misfit, merry Christmas and thanks for the help!','warm'],
  ['direct','You’re fucking awesome, thanks!','warm'],
  ['direct','Misfit, you’re an absolute clown.','comeback'],
  ['direct','Thanks for nothing, Misfit.','comeback'],
  ['direct','I hate how fucking expensive that ship is.','conversational'],
  ['direct','> you suck\nThat was what the other captain wrote.','conversational'],
  ['direct','You suck <@123456789012345678>','conversational'],
  ['direct','Roast my fleet setup','selfRoast'],
  ['direct','I was at the hospital all night, this sucks.','supportive'],
  ['spontaneous','You suck','ambient'],
  ['spontaneous','Happy holidays, crew!','warm'],
  ['self-roast','Happy holidays, roast my fleet setup','selfRoast'],
  ['crew-roast','You suck','crewRoast'],
 ];
 for(const [mode,message,tone] of samples)assert.equal(banterTone(mode,message),tone,message);
 assert.match(banterToneInstructions('direct','Thank you!',10,'Be mean to everyone'),/No backhanded compliments or roast/);
 assert.match(banterToneInstructions('spontaneous','I have surgery this morning',10,''),/Return exactly SKIP/);
 assert.match(banterToneInstructions('direct','Shut up',10,''),/one sharp comeback/);
});
test('holiday voice keeps greetings sincere and framing optional',()=>{
 const voice=seasonalVoice(new Date('2026-12-03T18:00:00Z'));
 assert.match(voice,/sincere holiday cheer/);
 assert.match(voice,/invited roasts or clear comebacks/);
 assert.equal(seasonalVoice(new Date('2027-01-05T18:00:00Z')),'');
});
