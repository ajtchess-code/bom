import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {runInNewContext} from 'node:vm';
import * as core from './core.mjs';
import {packet,receive} from './relay.mjs';

function frame(id,op=3){
 return Buffer.concat([Buffer.from([op,0,1,49,id.length]),Buffer.from(id),Buffer.alloc(8),Buffer.from([42])]);
}
test('relay rejects wrong guild, truncated packets and unsupported audio',()=>{
 assert.equal(packet(frame('7'),'1').data[0],42);
 assert.equal(packet(frame('7'),'2'),undefined);
 assert.equal(packet(frame('7').subarray(0,12),'1'),undefined);
 const pcm=frame('7');pcm[1]=2;
 assert.equal(packet(pcm,'1'),undefined);
});

test('a listener switches rooms while another stays, music stays and bot packets never decode',async()=>{
 const data=new Map(),timers=[],sockets=[],joins=[],leaves=[],decoded=[];
 const grants={role:core.speakerRole,until:Date.now()+4000,channels:{4:'A',5:'A'}};
 const player={},playing={roomId:'room',channelId:'A',player};
 const people=['2','3','4','5','6'].map(id=>({id,user:{bot:id==='5'||id==='6'}}));
 const channel=id=>({id,type:2,name:id,members:new Map(),joinable:true,send:async()=>{},permissionsFor:()=>({has:()=>true})});
 const a=channel('A'),b=channel('B'),states=new Map();
 function move(user,target){
  states.get(user.id)?.channel.members.delete(user.id);
  states.set(user.id,{channel:target});target.members.set(user.id,user);
 }
 for(const person of people)move(person,a);
 const db={on(){},async set(){},async get(k){return data.get(k);},async zremrangebyscore(){},async zrangebyscore(){return ['2','3'];},
  async mget(...keys){return keys.map(k=>k.endsWith(':speakers')?JSON.stringify(grants):k.includes('pref:')?JSON.stringify({speak:true,roles:[],lang:'en'}):null);},
  pipeline(){return {publish(){},async exec(){}};},
  async eval(script,n,...args){
   const [lease,key,seat,ready]=args,owner=args[n];
   if(script===core.shareClaim){
    if(data.has(key)||data.has(seat))return 0;
    data.set(key,owner);data.set(seat,owner);return 1;
   }
   if(script===core.releaseScript)for(const k of args.slice(0,n))if(data.get(k)===owner)data.delete(k);
   return 1;
  }};
 class Socket extends EventEmitter{
  constructor(){super();sockets.push(this);queueMicrotask(()=>this.emit('open'));}
  terminate(){}
 }
 const source=readFileSync(new URL('./worker.mjs',import.meta.url),'utf8').replace(/^import .*$/gm,'').replace('export function start','function start');
 const start=runInNewContext(source+'\nstart',{
  ...core,receive,console,process:{env:{REDIS_URL:'mock',MISFIT_LOCAL_TOKEN:'mock'}},
  opus:{name:'mock',OpusEncoder:class{decode(p){decoded.push(p[0]);return p;}}},
  speech:()=>({send(){},stop(){},finish(){}}),EndBehaviorType:{},
  randomUUID:()=> 'test',setTimeout(fn){timers.push(fn);return {unref(){}};}
 });
 function worker(workerId,music){
  const voice={channelId:music?.channelId};
  const guild={voiceStates:{cache:states},members:{me:{voice}},roles:{cache:new Map()},channels:{cache:new Map([['A',a],['B',b]])}};
  return start({client:{user:{id:workerId},isReady:()=>true,guilds:{cache:new Map([['1',guild]])}},guildId:'1',
   redis:{duplicate:()=>db},keys:{workerLease:id=>'lease:'+id},workerId,busy:()=>!!music,
   shared:{Socket,current:()=>music,endpoint:()=>({restBase:'https://voice.test',auth:'test'}),
    join:async id=>{joins.push(id);voice.channelId=id;return {};},leave:async()=>leaves.push(workerId)}});
 }
 const turn=async()=>{for(const fn of timers.splice(0))await fn();await new Promise(r=>setImmediate(r));};
 const first=worker('1',playing);
 await turn();await turn();
 assert.equal(first.playerFor('A'),player);
 sockets[0].emit('message',frame('3'));
 sockets[0].emit('message',frame('5'));
 sockets[0].emit('message',frame('6'));
 sockets[0].emit('message',frame('4'));
 assert.deepEqual(decoded,[42]);
 delete grants.channels['4'];
 await turn();
 sockets[0].emit('message',frame('4'));
 assert.deepEqual(decoded,[42]);
 move(people[0],b);
 const second=worker('2'),third=worker('3');
 await turn();await turn();
 assert.deepEqual(joins,['B']);
 assert.equal(first.playerFor('A'),player);
 assert.equal(Number(second.holds())+Number(third.holds()),1);
 move(people[1],b);await turn();
 assert.equal(first.holds(),false);
 assert.deepEqual(leaves,[]);
 states.clear();await turn();
 assert.equal(leaves.length,1);
 assert.notEqual(leaves[0],'1');
});
