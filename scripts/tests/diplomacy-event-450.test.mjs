import test from 'node:test';import assert from 'node:assert/strict';import{readFile}from'node:fs/promises';import{allianceChartSvg,diplomacyOverlaps,layoutDiplomacy,validateDiplomacy,EVENT_CREW_GUIDE,EVENT_GUIDANCE}from'../../packages/shared/dist/index.js';
const snapshot=JSON.parse(await readFile('data/pb/battle-map-defaults-2026-10-24.json')),guilds=JSON.parse(await readFile('data/pb/guild-defaults.json'));
test('chart connects exact treaty endpoints with styled lines',()=>{const svg=allianceChartSvg(snapshot.diplomacy,guilds);assert.equal((svg.match(/data-external-treaties=/g)??[]).length,1);assert.equal((svg.match(/data-treaty-from=/g)??[]).length,4);assert.ok(svg.includes('data-treaty-from="guild:AK+" data-treaty-to="alliance:kairites"'));for(const tag of ['T.E','FLN','KSB'])assert.ok(svg.includes(`data-treaty-from="guild:${tag}" data-treaty-to="guild:WO."`));assert.ok(!svg.includes('data-treaty-from="guild:WYC"'));assert.ok(svg.includes('<line'));for(const member of snapshot.diplomacy.trackedGuilds)assert.ok(svg.includes(`data-member="${member}"`));});
test('chart escapes labels and states one-way treaty direction',()=>{const d={trackedGuilds:['<guild>','B'],alliances:[],memberships:[],relations:[{from:'guild:<guild>',to:'guild:B',status:'HOSTILE',directed:true}]};const svg=allianceChartSvg(d,[]);assert.ok(svg.includes('&lt;guild&gt;'));assert.ok(!svg.includes('<guild>'));assert.ok(svg.includes('HOSTILE · One-way'));});
test('crew and farming guidance match supplied screenshots and directions',()=>{assert.match(EVENT_CREW_GUIDE,/88 Seamen and 234 Mercenaries/);assert.ok(!EVENT_CREW_GUIDE.includes('200 Mercenaries'));for(const text of ['Ghost Ships','whaling','Pumpkins','Flying Cloud','Insurance','Construction Licenses','Heavy Shot','Voodoo Skulls','Escudo'])assert.ok(EVENT_GUIDANCE.includes(text),text);});
test('guide points at new build, crew and speed-build assets',async()=>{const source=await readFile('apps/dashboard/components/EventBuildGuide.tsx','utf8');for(const name of ['event-build-2026-10-24.png','event-crew-2026-10-24.png','flying-cloud-pumpkins-2026-10-24.png']){assert.ok(source.includes(name));const image=await readFile('apps/dashboard/public/event-guide/'+name);assert.ok(image.length>1000);}assert.ok(!source.includes('huracan-build.png'));assert.ok(!source.includes('200 Mercenaries'));});
test('each direct Seal duration is capped once and old saved carts migrate without discarding other items',async()=>{const{eventCartTotal,normalizeEventCart,eventSealQuestReward}=await import('../../packages/shared/dist/index.js');assert.throws(()=>eventCartTotal({'seal-3':2}),/only once/);assert.equal(eventCartTotal({'seal-3':1,'seal-7':1,'seal-30':1}),875);const cart=normalizeEventCart({'seal-3':9,'keys-10':5});assert.equal(cart['seal-3'],1);assert.equal(cart['keys-10'],5);assert.deepEqual(eventSealQuestReward(29),{kind:'SEAL',days:14});assert.deepEqual(eventSealQuestReward(30),{kind:'COINS',coins:200});});

test('multi-alliance guilds appear once and keep conflicting guild and alliance relationships', () => {
 const data={
  trackedGuilds:['BOM','DED','FAT'],
  guildFactions:{BOM:'Kai & Severia',DED:'Pirate',FAT:'Trader'},
  alliances:[{id:'a',name:'Alliance A',color:'#60dac2'},{id:'b',name:'Alliance B',color:'#ffcf75'},{id:'c',name:'Alliance C',color:'#ff8c88'}],
  memberships:[{guildTag:'BOM',allianceId:'a'},{guildTag:'BOM',allianceId:'b'},{guildTag:'DED',allianceId:'c'}],
  relations:[
   {from:'alliance:a',to:'alliance:c',status:'HOSTILE',directed:false},
   {from:'guild:BOM',to:'guild:DED',status:'NEUTRAL',directed:false},
   {from:'guild:BOM',to:'guild:FAT',status:'UNOFFICIALLY_ALLIED',directed:false},
  ],
 };
 const validated=validateDiplomacy(data,data.trackedGuilds);
 const graph=layoutDiplomacy(validated,[]);
 assert.equal(graph.nodes.size,6);
 assert.equal(graph.nodes.get('guild:BOM').detail,'Alliance A · Alliance B');
 assert.equal(graph.nodes.get('guild:FAT').detail,'Independent');
 assert.equal(diplomacyOverlaps(validated,...validated.relations.slice(0,2)),true);
 assert.equal(diplomacyOverlaps(validated,validated.relations[0],validated.relations[2]),false);
 assert.equal((allianceChartSvg(validated,[]).match(/data-member="BOM"/g)??[]).length,1);
 assert.throws(()=>validateDiplomacy({...data,memberships:[...data.memberships,data.memberships[0]]},data.trackedGuilds),/membership once/);
});
