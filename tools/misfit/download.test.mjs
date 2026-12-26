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
const source=(await load('lib/misfitRelease.ts')+await load('lib/githubReleases.ts')+await load('lib/misfitInstaller.ts')).replaceAll('import.meta','({})');
/** The installer module with GitHub answering as given, or not at all. */
const installer=({read=readFile,github=async()=>{throw Error('offline')}}={})=>runInNewContext(source+'\nmisfitInstaller',{
 process:{cwd:()=>root},join,createHash,readFile:read,Buffer,AbortSignal,fetch:github,
});
const route=await load('app/api/misfit/download/route.ts');
function mock({session=true,viewer={access:{}},read=readFile}={}){
 return runInNewContext(route+'\nGET',{
  process:{cwd:()=>root},createHash,Response,AbortSignal,misfitInstaller:installer({read}),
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
async function update(version,{revoked=false,guestOnly=false,headers={},github}={}){
 const key='c'.repeat(64);
 const digest=createHash('sha256').update(key).digest('hex');
 class Redis{get(k){if(revoked)return 'revoked';return k.endsWith(digest)?'72':digest;}}
 const post=runInNewContext(route+'\nPOST',{
  process:{cwd:()=>root,env:{REDIS_URL:'mock',DISCORD_GUILD_ID:'123',INTERNAL_API_TOKEN:'mock'}},
  createHash,Response,AbortSignal,Redis,misfitInstaller:installer({github}),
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
const published=(version,{data=Buffer.concat([Buffer.from('MZ'),Buffer.alloc(3000,7)]),spoil=false,tag='companion-v'}={})=>{
 const about=Buffer.from(JSON.stringify({version,sha256:createHash('sha256').update(data).digest('hex'),notes:{en:'New things',ko:'새 기능'}}));
 const base='https://github.com/ajtchess-code/bom/releases/download/',files={'MisfitSetup.exe':data,'release.json':about};
 return async url=>{
  if(url.startsWith('https://api.github.com/'))return Response.json([{tag_name:'replay-v99.0.0',assets:[]},{tag_name:tag+version,assets:Object.entries(files).map(([name,b])=>({name,size:b.length,browser_download_url:base+name,digest:'sha256:'+createHash('sha256').update(b).digest('hex')}))}]);
  const name=url.slice(base.length);return new Response(spoil&&name.endsWith('.exe')?Buffer.alloc(data.length):files[name]);
 };
};
test('a newer GitHub release reaches installed copies without a new dashboard',async()=>{
 const check={headers:{'x-misfit-check':'1','x-misfit-lang':'ko'},github:published('9.1.0')};
 assert.equal(await (await update(release.version,check)).text(),'9.1.0\n3002\n새 기능');
 const file=await update(release.version,{github:published('9.1.0')});
 assert.equal((await file.arrayBuffer()).byteLength,3002);
 assert.equal((await update('9.1.0',check)).status,204);
});
test('older, foreign or damaged GitHub files are ignored',async()=>{
 for(const github of [published('0.0.1'),published('9.1.0',{spoil:true}),published('9.1.0',{tag:'replay-v'}),async()=>new Response('rate limit',{status:403})])
  assert.equal((await update(release.version,{github})).status,204);
});
test('every line of app text exists in all seven languages with the same placeholders',async()=>{
 const rows=(await readFile(new URL('./windows/strings.txt',import.meta.url),'utf8')).split('\n').filter(l=>l&&!l.startsWith('#')).map(l=>l.split('|'));
 assert(rows.length>50);assert.equal(new Set(rows.map(r=>r[0])).size,rows.length);
 for(const row of rows){
  assert.equal(row.length,8,row[0]);
  const marks=s=>(s.match(/\{[vc]\}|\\n/g)||[]).sort().join();
  for(const text of row.slice(1)){assert(text.trim(),row[0]);assert.equal(marks(text),marks(row[1]),row[0]);}
 }
});
