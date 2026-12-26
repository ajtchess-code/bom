import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import {createHash,randomBytes} from 'node:crypto';
const path=new URL('../../apps/dashboard/app/api/misfit/[action]/route.ts',import.meta.url);
const values=new Map();
let message,sweep,clockOffset=0,engineState='ready';
class Redis {
 duplicate(){return this;}
 on(event,cb){if(event==='message')message=cb;}
 async subscribe(){}
 get(k){return values.get(k)??null;}
 set(k,v,...opts){if(opts.includes('NX')&&values.has(k))return null;values.set(k,v);return this;}
 mget(...keys){return keys.map(k=>this.get(k));}
 del(k){values.delete(k);return this;}
 eval(script,n,key,prior,next){if((values.get(key)??'')!==prior)return 0;values.set(key,next);return 1;}
 getdel(k){const v=this.get(k);this.del(k);return v;}
 multi(){return this;}exec(){}expire(){}zadd(k,score,id){values.set(k+id,score);}zscore(k,id){return values.get(k+id);}zrem(k,id){values.delete(k+id);}incr(){return 1;}
}
const origin='https://dashboard.bandofmisfits.org';
let user=null,guest=false;
const handler=runInNewContext(stripTypeScriptTypes(readFileSync(path,'utf8'),{mode:'transform'})
 .replace(/^import .*$/gm,'').replaceAll('export ','')+'\nPOST',{
 Redis,Date:{now:()=>Date.now()+clockOffset},setInterval:cb=>{sweep=cb;return {unref(){}};},process:{env:{MISFIT_LOCAL_TOKEN:'fake',MISFIT_LOCAL_PORT:'4167',REDIS_URL:'mock',DISCORD_GUILD_ID:'123',INTERNAL_API_TOKEN:'test',PUBLIC_DASHBOARD_URL:origin}},
 fetch:async(url,opts)=>url==='http://127.0.0.1:4167/status'?new Response(engineState,{status:opts.headers.Authorization==='Bearer fake'?200:401}):Response.json({access:{},guestOnly:guest}),getSession:async()=>user,createHash,randomBytes,Response,AbortSignal,URL,setTimeout,clearTimeout
});
async function call(action,body,from=origin){
 const data=typeof body==='string'?body:JSON.stringify(body);
 return handler(new Request(origin+'/api/misfit/'+action,{method:'POST',body:data,headers:{origin:from,'content-length':String(data.length)}}),{params:Promise.resolve({action})});
}
test('pairing requires signed-in membership, correct origin and fresh code, then enforces channel and revocation',async()=>{
 const key='a'.repeat(64);
 const code=(await (await call('live',key)).text()).slice(1);
 assert.match(code,/^[a-f0-9]{16}$/);
 const body={lang:'es',roles:[],code};
 assert.equal((await call('save',body)).status,403);
 user={id:'42'};guest=true;assert.equal((await call('save',body)).status,403);guest=false;
 assert.equal((await call('save',body,'https://example.com')).status,403);
 assert.equal((await call('save',body)).status,200);
 assert.equal((await call('save',body)).status,409);
 values.set('misfit:123:worker:1','idle');values.set('music:user-voice:42','new');
 await call('live',key);
 const view=channel=>message('live',JSON.stringify({id:'42',time:Date.now(),channel,text:'# test'}));
 view('old');assert.match(await (await call('live',key)).text(),/Waiting/);
 view('new');assert.equal(await (await call('live',key)).text(),'# test');
 await call('disconnect',{});assert.match(await (await call('live',key)).text(),/Disconnected/);
});
test('browser handoff requires the initiating desktop key and restores prior language and consent',async()=>{
 values.clear();guest=false;user={id:'73'};
 const pref={lang:'ko',roles:[],speak:false};
 await call('save',pref);
 const key='b'.repeat(64);
 const code=(await (await call('live',key)).text()).slice(1);
 user=null;assert.equal((await call('connect',{code})).status,403);
 user={id:'73'};
 assert.equal((await call('connect',{code},'https://example.org')).status,403);
 const bad=(await (await call('connect',{code})).json()).grant;
 assert.equal((await call('exchange','a'.repeat(64)+bad)).status,403);
 assert.equal((await call('exchange',key+bad)).status,409);
 const grant=(await (await call('connect',{code})).json()).grant;
 assert.match(grant,/^[a-f0-9]{64}$/);
 assert.equal((await (await call('live',key)).text()),'@'+code);
 user=null;
 assert.equal((await (await call('exchange',key+grant)).text()),'OK');
 assert.equal((await call('exchange',key+grant)).status,409);
 assert.match(await (await call('live',key)).text(),/Join a Discord/);
 user={id:'73'};
 const loaded=await (await call('load',{request:code})).json();
 assert.equal(loaded.pairedRequest,true);
 assert.deepEqual(loaded.pref,pref);
 await call('disconnect',{});
 assert.match(await (await call('live',key)).text(),/Disconnected/);
});
test('health distinguishes desktop, worker, permission and speaker state without returning captions',async()=>{
 values.clear();user={id:'29'};guest=false;
 const prefix='misfit:123:',status=async()=>await (await call('status',{})).json();
 values.set('music:user-voice:29','100');
 values.set(prefix+'listeners29',Date.now()+7500);
 assert.equal((await status()).desktop,true);
 assert.match((await status()).reason,/No Misfit workers/);
 values.set(prefix+'worker:1','decoder-error');
 assert.match((await status()).reason,/Opus self-test/);
 values.set(prefix+'worker:1','startup-error');
 assert.match((await status()).reason,/startup failed/);
 values.set(prefix+'worker:1','idle');
 values.set(prefix+'reason:29',JSON.stringify({channel:'100',reason:'Bot needs Connect'}));
 assert.equal((await status()).reason,'Bot needs Connect');
 message('live',JSON.stringify({id:'29',channel:'100',time:Date.now(),text:'PRIVATE',note:'Other speakers must opt in'}));
 const current=await status();
 assert.equal(current.active,true);assert.equal(current.reason,'Other speakers must opt in');
 assert(!JSON.stringify(current).includes('PRIVATE'));
 values.set('music:user-voice:29','200');
 assert.equal((await status()).active,false);
 assert.match((await status()).reason,/Waiting/);
});
test('voice test requires a live paired device, binds to current channel and stops',async()=>{
 user={id:'81'};values.clear();
 assert.equal((await call('test',{start:true})).status,409);
 values.set('music:user-voice:81','chan');values.set('misfit:123:linked:81','device');
 values.set('misfit:123:listeners81',Date.now()+4000);
 assert.equal((await call('test',{start:true})).status,403);
 values.set('misfit:123:speakers',JSON.stringify({role:'1585400457042591755',until:Date.now()+4000,channels:{81:'chan'}}));
 assert.equal((await call('test',{start:true})).status,200);
 assert.equal(values.get('misfit:123:test:81'),'chan');
 assert.equal((await call('test',{start:true})).status,429);
 await call('test',{start:false});
 assert(!values.has('misfit:123:test:81'));
});
test('provider check uses the host credential without reflecting it to members',async()=>{
 values.clear();user={id:'92'};
 const result=await (await call('provider',{})).json();
 assert.match(result.message,/passed startup checks/);
 assert(!JSON.stringify(result).includes('fake'));
});
test('live frames expire in memory, reject stale packets and never enter Redis storage',async()=>{
 values.clear();user={id:'987'};const prefix='misfit:123:';
 values.set('music:user-voice:987','11');
 await call('status',{});
 const packet=JSON.stringify({id:'987',channel:'11',time:Date.now(),text:'secret caption',note:'Listening'});
 message('live',packet);
 assert.equal((await (await call('status',{})).json()).active,true);
 assert(![...values.values()].some(s=>String(s).includes('secret caption')));
 clockOffset=4000;sweep();message('live',packet);
 assert.equal((await (await call('status',{})).json()).active,false);
 clockOffset=0;
 assert.equal((await (await call('status',{})).json()).active,false);
});

test('voice sharing defaults on and language changes preserve an exclusion',async()=>{
 values.clear();user={id:'994'};guest=false;
 const load=async()=>await (await call('load',{})).json();
 assert.equal((await load()).pref.speak,true);
 await call('save',{lang:'ko',roles:[],speak:false});
 await call('save',{lang:'ru',roles:[],speak:true});
 assert.equal((await load()).pref.speak,false);
 await call('save',{lang:'es',roles:[],speak:true,voiceChanged:true});
 assert.equal((await load()).pref.speak,true);
 assert.equal((await call('save',{lang:'de',roles:[]})).status,200);
});

test('dashboard distinguishes working WebAssembly from a startup failure',async()=>{
 user={id:'92'};guest=false;
 try{
  engineState='ready-wasm';
  assert.match((await (await call('provider',{})).json()).message,/WebAssembly/);
  engineState='failed';
  assert.match((await (await call('provider',{})).json()).message,/failed/);
 }finally{engineState='ready';}
});
test('spoken language can be set independently, preserved by older clients and reset to auto',async()=>{
 user={id:'700'};guest=false;values.clear();
 const save=async extra=>call('save',{lang:'es',roles:[],...extra});
 assert.equal((await (await save({spoken:'ru'})).json()).pref.spoken,'ru');
 assert.equal((await (await save({})).json()).pref.spoken,'ru');
 assert.equal((await save({spoken:'xx'})).status,400);
 assert.equal((await (await save({spoken:'auto'})).json()).pref.spoken,'auto');
});

async function paired(id,key,channel='70'){
 const hash=createHash('sha256').update(key).digest('hex'),prefix='misfit:123:';
 values.set(prefix+'device:'+hash,id);values.set(prefix+'linked:'+id,hash);values.set('music:user-voice:'+id,channel);
 return prefix+'pref:'+id;
}
test('the desktop menu changes languages for its own account without touching other settings',async()=>{
 values.clear();guest=false;user=null;
 const key='d'.repeat(64),settings=await paired('501',key);
 values.set(settings,JSON.stringify({lang:'en',roles:[],speak:false}));
 const live=await call('live',key);
 assert.equal(live.headers.get('x-misfit-language'),'en');assert.equal(live.headers.get('x-misfit-spoken'),'en');
 const chosen=await call('choose',key+'oko');
 assert.equal(await chosen.text(),'OK');
 assert.equal(chosen.headers.get('x-misfit-language'),'ko');assert.equal(chosen.headers.get('x-misfit-spoken'),'auto');
 await call('choose',key+'sru');
 assert.deepEqual(JSON.parse(values.get(settings)),{lang:'ko',roles:[],speak:false,spoken:'ru'});
 for(const body of [key+'oauto',key+'oxx',key+'xko',key,'z'+key.slice(1)+'oko'])assert.equal((await call('choose',body)).status,400);
 assert.equal((await call('choose','e'.repeat(64)+'oko')).status,401);
 guest=true;assert.equal((await call('choose',key+'oes')).status,403);guest=false;
 user={id:'501'};await call('disconnect',{});
 assert.equal((await call('choose',key+'oes')).status,401);
 assert.equal(JSON.parse(values.get(settings)).lang,'ko');
});
test('saving the companion page leaves a language chosen elsewhere alone',async()=>{
 values.clear();user={id:'502'};guest=false;
 const settings='misfit:123:pref:502';
 values.set(settings,JSON.stringify({lang:'ru',roles:[],speak:true,spoken:'ko'}));
 const {pref}=await (await call('save',{code:'',speak:false,voiceChanged:true})).json();
 assert.deepEqual(pref,{lang:'ru',roles:[],speak:false,spoken:'ko'});
});
test('a waiting desktop receives a new caption at once and unchanged text only after the hold',{timeout:9000},async()=>{
 values.clear();guest=false;user=null;
 const key='f'.repeat(64);await paired('503',key);
 await call('live',key);
 const show=text=>message('live',JSON.stringify({id:'503',time:Date.now(),channel:'70',text}));
 show('# a');assert.equal(await (await call('live',key)).text(),'# a');
 const start=Date.now(),held=call('live',key);
 const repeat=setInterval(()=>show('# a'),100);
 setTimeout(()=>show('# a\nCaptain   ·   Left'),350);
 assert.match(await (await held).text(),/Left/);
 clearInterval(repeat);
 const took=Date.now()-start;assert(took>=330&&took<1500,took+' ms');
 const idle=Date.now(),again=setInterval(()=>show('# a\nCaptain   ·   Left'),100);
 await call('live',key);clearInterval(again);
 assert(Date.now()-idle>=1900);
});
