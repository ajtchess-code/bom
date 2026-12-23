import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import {createHash,randomBytes} from 'node:crypto';
const path=new URL('../../apps/dashboard/app/api/misfit/[action]/route.ts',import.meta.url);
const values=new Map();
class Redis {
 get(k){return values.get(k)??null;}
 set(k,v){values.set(k,v);return this;}
 mget(...keys){return keys.map(k=>this.get(k));}
 del(k){values.delete(k);return this;}
 getdel(k){const v=this.get(k);this.del(k);return v;}
 multi(){return this;}exec(){}expire(){}zadd(){}zrem(){}incr(){return 1;}
}
const origin='https://dashboard.bandofmisfits.org';
let user=null,guest=false;
const handler=runInNewContext(stripTypeScriptTypes(readFileSync(path,'utf8'),{mode:'transform'})
 .replace(/^import .*$/gm,'').replaceAll('export ','')+'\nPOST',{
 Redis,process:{env:{REDIS_URL:'mock',DISCORD_GUILD_ID:'123',INTERNAL_API_TOKEN:'test',PUBLIC_DASHBOARD_URL:origin}},
 fetch:async()=>Response.json({access:{},guestOnly:guest}),getSession:async()=>user,createHash,randomBytes,Response,AbortSignal,URL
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
 values.set('music:user-voice:42','new');
 const view=channel=>values.set('misfit:123:view:42',JSON.stringify({time:Date.now(),channel,text:'# test'}));
 view('old');assert.match(await (await call('live',key)).text(),/Waiting/);
 view('new');assert.equal(await (await call('live',key)).text(),'# test');
 await call('disconnect',{});assert.match(await (await call('live',key)).text(),/Disconnected/);
});
