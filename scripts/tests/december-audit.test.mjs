import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {PGlite} from '@electric-sql/pglite';

const root=new URL('../../',import.meta.url);
const source=path=>readFile(new URL(path,root),'utf8');
const between=(text,start,end)=>{const i=text.indexOf(start);assert.ok(i>=0,start);return text.slice(i,text.indexOf(end,i));};

test('batch import finds screenshots that were already imported',async()=>{
 const code=await source('apps/api/src/pbRankings.ts');
 const block=between(code,'if (!item.allowDuplicate) {','if (dup) {');
 const sql=block.match(/`(SELECT[\s\S]*?)`/)[1];
 assert.match(block,/JSON\.stringify\(uploads\.map/);
 const pg=new PGlite();
 try{
  await pg.exec(`CREATE TABLE pb_battles(id text,port_name text,status text);
   CREATE TABLE pb_aar_image_extractions(guild_id text,battle_id text,image_hash text);
   INSERT INTO pb_battles VALUES('b','Aruba','FINISHED'),('gone','Fiji','DELETED');
   INSERT INTO pb_aar_image_extractions VALUES('g','b','h2'),('g','gone','h3');`);
  const find=async hashes=>(await pg.query(sql,['g',JSON.stringify(hashes)])).rows;
  assert.equal((await find(['h1','h2']))[0].port_name,'Aruba');
  assert.equal((await find(['h1','h3'])).length,0);
 }finally{await pg.close();}
});

test('no query sends an array through the shared database helpers, which encode arrays as JSON',async()=>{
 for(const dir of ['apps/api/src/','apps/controller/src/','apps/worker/src/']){
  for(const file of (await readdir(new URL(dir,root))).filter(f=>f.endsWith('.ts'))){
   const code=await source(dir+file);
   for(const m of code.matchAll(/\b(?:db\.query|many|oneOrNone)(?:<[^>(]*>)?\(\s*(`[^`]*`|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g)){
    assert.doesNotMatch(m[1],/ANY\(\$\d+(::\w+\[\])?\)/,dir+file+': '+m[1].slice(0,120));
   }
  }
 }
});

test('overlapping runs join up and still notice work that arrived midway',async()=>{
 const ctx=vm.createContext({});
 vm.runInContext(stripTypeScriptTypes(await source('apps/controller/src/coalesce.ts')).replace('export function','function')+'\nglobalThis.coalesce=coalesce;',ctx);
 let active=0,most=0,runs=0;const queue=['a','b'],sent=[];
 const send=ctx.coalesce(async()=>{
  runs++;most=Math.max(most,++active);
  for(const item of [...queue]){await new Promise(r=>setTimeout(r,5));sent.push(item);queue.splice(queue.indexOf(item),1);}
  active--;return sent.length;
 });
 const first=send();await new Promise(r=>setTimeout(r,2));
 const second=send();queue.push('c');send();
 assert.equal(await first,3);assert.equal(await second,3);
 assert.deepEqual(sent,['a','b','c']);assert.equal(most,1);assert.equal(runs,2);
 const failing=ctx.coalesce(async()=>{throw new Error('down');});
 await assert.rejects(failing(),/down/);await assert.rejects(failing(),/down/);
});

test('a new Secret Santa signup never hides a match that is still to be delivered',async()=>{
 const pg=new PGlite();
 try{
  await pg.exec(`CREATE TABLE secret_santa_events(id text,guild_id text,status text,created_at timestamptz);
   CREATE TABLE secret_santa_participants(event_id text,user_id text);
   INSERT INTO secret_santa_events VALUES('old','g','MATCHED','2026-12-01'),('new','g','SIGNUPS_OPEN','2026-12-20');
   INSERT INTO secret_santa_participants VALUES('old','santa');`);
  for(const [file,start] of [['apps/api/src/secretSanta.ts','async function activeEventForMember'],['apps/controller/src/secretSanta.ts','async function activeEvent(']]){
   const sql=between(await source(file),start,'LIMIT 1`').match(/`(SELECT e\.\*[\s\S]*)$/)[1]+'LIMIT 1';
   const current=async user=>(await pg.query(sql,['g',user])).rows[0].id;
   assert.equal(await current('santa'),'old',file);assert.equal(await current('newcomer'),'new',file);assert.equal(await current(''),'new',file);
  }
 }finally{await pg.close();}
});

test('bad IDs are the caller\'s mistake, deliberate 503s keep their message, and real faults stay 500',async()=>{
 const {default:Fastify}=await import('fastify');const {ZodError}=await import('zod');
 const code=await source('apps/api/src/index.ts');
 const handler=between(code,'app.setErrorHandler(','\n});')+'\n});';
 const app=Fastify();
 app.get('/:kind',async req=>{throw Object.assign(new Error('Install a release.'),{uuid:{code:'22P02'},wiki:{statusCode:503,code:'WIKI_NOT_INSTALLED'},sql:{code:'42703'},upstream:{statusCode:502}}[req.params.kind]);});
 new Function('app','ZodError','emitPlatformEvent','guildId','userId',stripTypeScriptTypes(handler))(app,ZodError,async()=>{},'g',()=>'');
 const get=async kind=>app.inject('/'+kind);
 assert.equal((await get('uuid')).statusCode,400);
 const wiki=await get('wiki');assert.equal(wiki.statusCode,503);assert.equal(wiki.json().message,'Install a release.');
 for(const kind of ['sql','upstream']){const r=await get(kind);assert.equal(r.statusCode,500);assert.doesNotMatch(r.body,/Install/);}
 await app.close();
});

test('every rankings request on the battle scoreboard has a matching API route',async()=>{
 const board=await source('apps/dashboard/components/BattleScoreboard.tsx'),api=await source('apps/api/src/pbRankings.ts');
 for(const [,path] of board.matchAll(/api\([`"]([^`"]+)[`"]/g)){
  const route=('/v1/wosb'+path).replace('${battleId}',':id').replace('${statId}',':statId');
  assert.ok(api.includes(`'${route}'`),route);
 }
});

test('failed command registration is retried without stopping startup',async()=>{
 const code=await source('apps/controller/src/index.ts');
 const waits=[];let calls=0;
 const ctx=vm.createContext({console:{warn(){}},setTimeout:(fn,ms)=>{waits.push([fn,ms]);return {unref(){}};},syncCommands:async()=>{if(++calls<3)throw new Error('503');}});
 vm.runInContext(stripTypeScriptTypes(between(code,'async function registerCommands','\nasync function'))+'\nglobalThis.run=registerCommands;',ctx);
 await ctx.run();assert.equal(waits[0][1],15000);
 waits[0][0]();await new Promise(r=>setImmediate(r));assert.equal(waits[1][1],30000);
 waits[1][0]();await new Promise(r=>setImmediate(r));assert.equal(calls,3);assert.equal(waits.length,2);
 assert.doesNotMatch(code,/await syncCommands\(\);\s*startEphemeralJanitor/);
});
