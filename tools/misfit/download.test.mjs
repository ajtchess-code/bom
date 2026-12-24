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
async function update(version,{revoked=false,guestOnly=false,headers={}}={}){
 const key='c'.repeat(64);
 const digest=createHash('sha256').update(key).digest('hex');
 class Redis{get(k){if(revoked)return 'revoked';return k.endsWith(digest)?'72':digest;}}
 const post=runInNewContext(route+'\nPOST',{
  process:{cwd:()=>root,env:{REDIS_URL:'mock',DISCORD_GUILD_ID:'123',INTERNAL_API_TOKEN:'mock'}},
  join,createHash,readFile,release,Response,AbortSignal,Redis,
  fetch:async()=>Response.json({access:{},guestOnly}),
 });
 return post(new Request('https://dashboard.bandofmisfits.org/api/misfit/download',{
  method:'POST',headers:{'x-misfit-version':version,'content-length':'64',...headers},body:key
 }));
}
test('authorized desktop downloads only newer releases with matching digest',async()=>{
 assert.equal((await update(release.version)).status,204);
 assert.equal((await update('0.10.0')).status,204);
 assert.equal((await update('invalid')).status,400);
 const result=await update('0.1.0');
 assert.equal(result.status,200);
 assert.equal(result.headers.get('x-misfit-sha256'),createHash('sha256').update(Buffer.from(await result.arrayBuffer())).digest('hex'));
});
test('update check blocks revoked devices and restricted accounts',async()=>{
 assert.equal((await update('0.1.0',{revoked:true})).status,401);
 assert.equal((await update('0.1.0',{guestOnly:true})).status,403);
});
test('an update check returns the version, size and notes in the player language without the file',async()=>{
 const check=(version,lang)=>update(version,{headers:{'x-misfit-check':'1','x-misfit-lang':lang}});
 const [version,bytes,notes]=(await (await check('0.5.0','ko')).text()).split('\n');
 assert.equal(version,release.version);assert.equal(Number(bytes),release.bytes);assert.match(notes,/[가-힣]/);
 assert.match((await (await check('0.5.0','xx')).text()).split('\n')[2],/^[ -~]+$/);
 assert.equal((await check(release.version,'en')).status,204);
 for(const text of Object.values(release.notes))assert(text.length<=240&&!text.includes('\n'));
});
test('every line of app text exists in all five languages with the same placeholders',async()=>{
 const rows=(await readFile(new URL('./windows/strings.txt',import.meta.url),'utf8')).split('\n').filter(l=>l&&!l.startsWith('#')).map(l=>l.split('|'));
 assert(rows.length>70);assert.equal(new Set(rows.map(r=>r[0])).size,rows.length);
 for(const row of rows){
  assert.equal(row.length,6,row[0]);
  const marks=s=>(s.match(/\{[vc]\}|\\n/g)||[]).sort().join();
  for(const text of row.slice(1)){assert(text.trim(),row[0]);assert.equal(marks(text),marks(row[1]),row[0]);}
 }
});
