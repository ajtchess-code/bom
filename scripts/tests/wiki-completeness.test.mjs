import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile,writeFile} from 'node:fs/promises';import {fileURLToPath} from 'node:url';import {stripTypeScriptTypes} from 'node:module';
import {mergeWikiRecordData,wikiNumber,applyWikiOverrides,canonicalWikiShipKey} from '../../packages/shared/dist/index.js';
import { loadModules } from "./helpers/loadModules.mjs";
const root=new URL('../../',import.meta.url),seed=JSON.parse(await readFile(new URL('data/wiki/seed.json',root),'utf8'));const sourceNames=new Map(seed.sources.map(s=>[s.sourceId,s.name]));
const rows=seed.records.map(r=>({entity_key:r.entityKey,kind:r.kind,name:r.name,data:r.data,qualifiers:r.qualifiers??{},aliases:r.aliases??[],source_id:r.sourceId,source_name:sourceNames.get(r.sourceId),source_kind:seed.sources.find(s=>s.sourceId===r.sourceId)?.kind,source_ref:r.sourceRef})).sort((a,b)=>a.name.localeCompare(b.name)||a.source_id.localeCompare(b.source_id));
const ctx=vm.createContext({console,process,Buffer,URL,AbortSignal,fetch,setTimeout,clearTimeout,setInterval,clearInterval,structuredClone});
const standIns={'@bom/db':{db:{query:async()=>({rows:[],rowCount:0})},many:async()=>[],oneOrNone:async()=>null,pool:{}},'@bom/redis':{redis:{},releaseLease:async()=>{}},'./openai.js':{openAIEnabled:()=>false,openAIResponse:async()=>null}};
const load=(path,append='')=>loadModules(path,{context:ctx,replace:spec=>standIns[spec],source:async file=>{const raw=await readFile(file,'utf8');return (file.endsWith('.ts')?stripTypeScriptTypes(raw):raw)+(file===path?append:'');}});
const portal=await load(fileURLToPath(new URL('apps/api/dist/wikiPortal.js',root)),'\nexport {shipRows,weaponRows,genericKinds};');
const article=await load(fileURLToPath(new URL('apps/api/dist/wiki.js',root)),'\nexport {articleForEntity,constraintSearch,comparisonFor};');
const old=await load(fileURLToPath(new URL('scripts/tests/fixtures/wikiPortal-legacy.ts',root)),'\nexport {shipRows};');
const cache={records:rows,overrides:[],expires:Date.now()+10000};const fields=['durability','speed','maneuverability','armor','crew','guns','hold'];
test('Anson combines base stats, missing guns, materials and separate source references',()=>{
 const s=portal.shipRows(rows).find(s=>s.entityKey==='ship:anson');assert.equal(s.stats.hold,18500);assert.equal(s.stats.crew,160);assert.equal(s.stats.guns,66);assert.equal(s.rate,3);assert.equal(s.stats.durability,2700);assert.ok(s.image);
 const a=article.articleForEntity(cache,'ship:anson');assert.equal(a.current.data.stats.hold,18500);assert.equal(a.current.data.stats.guns,66);assert.equal(a.current.data.materials.beam,253);assert.ok(a.supplemental.some(r=>r.kind==='ship_constructor'));assert.ok(a.supplemental.some(r=>r.kind==='ship_builder_hull'));assert.ok(a.historical.some(r=>r.facts.some(f=>f.path==='stats.crew'&&f.value==='40')));assert.ok(a.historicalInspiration);assert.equal(a.kind,'ship');
});
test('all bundled ship pages retain every available current basic statistic',async()=>{
 const before=old.shipRows(rows),after=portal.shipRows(rows);const beforeGaps=[],afterGaps=[];
 for(const row of after){const originals=rows.filter(r=>r.entity_key===row.entityKey&&r.kind==='ship'&&!r.qualifiers.historical&&r.qualifiers.current!==false);const known=fields.filter(f=>originals.some(r=>typeof r.data?.stats?.[f]==='number'));const previous=before.find(s=>canonicalWikiShipKey(s.name)===canonicalWikiShipKey(row.name));for(const f of known){if(previous?.stats?.[f]!==row.stats?.[f])beforeGaps.push({ship:row.name,field:f,before:previous?.stats?.[f]??null,after:row.stats?.[f],reason:previous?.stats?.[f]==null||previous?.stats?.[f]===0?'missing_or_false_zero':'incorrect_reference_fallback'});if(row.stats?.[f]==null)afterGaps.push({ship:row.name,field:f});}
 const a=article.articleForEntity(cache,row.entityKey);for(const f of known)assert.notEqual(a.current.data.stats?.[f],undefined,`${row.name}: ${f}`);
 }
 assert.equal(afterGaps.length,0,JSON.stringify(afterGaps));assert.ok(beforeGaps.length>0);
 const report={records:rows.length,shipPages:after.length,correctedFields:beforeGaps.length,missingOrFalseZeroFields:beforeGaps.filter(x=>x.reason==='missing_or_false_zero').length,incorrectReferenceFallbacks:beforeGaps.filter(x=>x.reason==='incorrect_reference_fallback').length,shipsAffected:[...new Set(beforeGaps.map(x=>x.ship))].length,remainingMissingAvailableFields:afterGaps.length,restoredFields:beforeGaps};await writeFile('/tmp/wiki-completeness-audit.json',JSON.stringify(report,null,2));
});
test('current facts exclude historical crew counts and approved corrections win everywhere',()=>{
 const overrides=[{entity_key:'ship:anson',field_path:'stats.hold',value:21000}];const corrected=applyWikiOverrides(rows,overrides);assert.equal(portal.shipRows(corrected).find(s=>s.entityKey==='ship:anson').stats.hold,21000);
 const correctedArticle=article.articleForEntity({...cache,overrides},'ship:anson');assert.equal(correctedArticle.current.data.stats.hold,21000);assert.ok(correctedArticle.historical.some(r=>String(r.data.stats?.hold)==='18500'));
 const comparison=article.comparisonFor({...cache,overrides},['Anson','Bellona'],'cargo hold');assert.equal(comparison.entities.find(e=>e.entityKey==='ship:anson').fields['stats.hold'],21000);
 const search=article.constraintSearch({...cache,overrides},'show 3rd rate ships with cargo hold over 20000');assert.ok(search.some(s=>s.entityKey==='ship:anson'));
 const a=article.articleForEntity(cache,'ship:anson');assert.equal(a.current.data.stats.crew,160);assert.equal(a.facts.some(f=>f.path==='profile.Crew'),false);
});
test('missing values stay unknown; sparse higher-priority records cannot hide known fields',()=>{
 assert.equal(wikiNumber(undefined),null);assert.equal(wikiNumber(''),null);assert.equal(wikiNumber('—'),null);assert.equal(wikiNumber('3rd-rate (level 3)'),3);assert.equal(wikiNumber('18,500'),18500);assert.equal(wikiNumber(0),0);
 const merged=mergeWikiRecordData([{qualifiers:{current:true},data:{stats:{speed:null},portBattle:{role:'Combat'}}},{data:{stats:{speed:8.2,hold:18500,zero:0},materials:{wood:3}}},{qualifiers:{historical:true},data:{stats:{speed:99,extra:9}}}]);assert.equal(merged.stats.speed,8.2);assert.equal(merged.stats.hold,18500);assert.equal(merged.stats.zero,0);assert.equal(merged.stats.extra,undefined);
 assert.equal(mergeWikiRecordData([{data:JSON.parse('{"__proto__":{"polluted":true},"stats":{"hold":12}}')}]).polluted,undefined);
});
