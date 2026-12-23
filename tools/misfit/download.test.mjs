import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../apps/dashboard/',import.meta.url));
async function load(path){
 const ts=await readFile(join(root,path),'utf8');
 return stripTypeScriptTypes(ts,{mode:'transform'}).replace(/^import .*$/gm,'').replaceAll('export ','');
}
const release=runInNewContext(await load('lib/misfitRelease.ts')+'\nmisfitRelease');
const route=await load('app/api/misfit/download/route.ts');
function mock({session=true,viewer={access:{}},read=readFile}={}){
 return runInNewContext(route+'\nGET',{
  process:{cwd:()=>root},join,createHash,readFile:read,release,Response,AbortSignal,
  getSession:async()=>session?{id:'100'}:null,
  internalFetch:async()=>Response.json(viewer),
 });
}
test('only full members can access the installer',async()=>{
 assert.equal((await mock({session:false})()).status,401);
 for(const flag of ['guestOnly','allianceOnly','pbOnly']){
  assert.equal((await mock({viewer:{access:{},[flag]:true}})()).status,403);
 }
});
test('a member receives the verified Misfit installer as an attachment',async()=>{
 const r=await mock()();
 assert.equal(r.status,200);
 assert.equal(r.headers.get('content-disposition'),'attachment; filename="MisfitSetup.exe"');
 assert.match(r.headers.get('cache-control'),/no-store/);
 const bytes=Buffer.from(await r.arrayBuffer());
 assert.equal(bytes.subarray(0,2).toString(),'MZ');
 assert.equal(bytes.length,release.bytes);
 assert.equal(createHash('sha256').update(bytes).digest('hex'),release.sha256);
});
test('bad hash blocks downloads even at the expected size',async()=>{
 assert.equal((await mock({read:async()=>Buffer.alloc(release.bytes)})()).status,503);
});
