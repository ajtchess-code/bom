import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';

// Pure helpers only: load the sources without their database imports.
const load=async(path,names)=>Function('Buffer',stripTypeScriptTypes(await readFile(new URL(`../../${path}`,import.meta.url),'utf8')).replace(/^import[^\n]*\n/gm,'').replace(/^export /gm,'')+`;return {${names}};`)(Buffer);
const {decodeImage,imageMime,AAR_MAX_BYTES}=await load('apps/api/src/pbAar.ts','decodeImage,imageMime,AAR_MAX_BYTES');
const {aarMessage}=await load('apps/controller/src/pbAarPost.ts','aarMessage');

test('screenshots are checked by their bytes, not their label',()=>{
  const png=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(16)]);
  assert.equal(imageMime(png),'image/png');
  assert.equal(decodeImage('data:image/png;base64,'+png.toString('base64')).mime,'image/png');
  assert.match(decodeImage('data:image/png;base64,'+Buffer.from('<svg onload=alert(1)>').toString('base64')).error,/PNG, JPEG/);
  assert.match(decodeImage('not an image').error,/image/);
  assert.match(decodeImage('data:image/png;base64,'+Buffer.concat([png,Buffer.alloc(AAR_MAX_BYTES)]).toString('base64')).error,/8 MB/);
});
test('the alliance post shows result, report, fleet by role and every screenshot',()=>{
  const fleet=[{display_name:'Zed',confirmed_ship:'Siege'},{display_name:'Amy',confirmed_ship:'Heavy',horn_duty:'Primary Horn'},{display_name:'@everyone',confirmed_ship:'Heavy',flare_duty:'Gold Flare'}];
  const msg=aarMessage({id:'b1',port_name:'Nevis',attacker:'WO',defender:'BOM',starts_at:'2026-12-10T02:00:00Z',team_size:20},{result:'WIN',notes:'Held the line'},fleet,[{name:'aar-1.png'},{name:'aar-2.webp'}],'https://bom.example');
  const card=msg.components[0],text=JSON.stringify(card);
  assert.equal(card.accent_color,0x3fa85a);
  assert.match(text,/Victory/);assert.match(text,/Held the line/);
  assert.ok(text.indexOf('**Heavy**')<text.indexOf('**Siege**'));assert.match(text,/Amy \(Horn\)/);
  assert.ok(!text.includes('@everyone'));
  assert.deepEqual(card.components.find(c=>c.type===12).items.map(i=>i.media.url),['attachment://aar-1.png','attachment://aar-2.webp']);
  assert.match(JSON.stringify(msg.components[1]),/after-action-reports\?battle=b1/);
  assert.deepEqual(msg.allowedMentions,{parse:[]});
});
