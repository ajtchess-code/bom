import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as core from './core.mjs';

test('worker without channel IDs skips denied rooms, joins a listener and releases on departure',async()=>{
 const timers=[],events=[],sent=[];
 const makeRoom=(id,allowed)=>({
  id,type:2,joinable:true,members:new Set([id]),
  permissionsFor:()=>({has:()=>allowed}),send:async()=>sent.push(id)
 });
 const channels=new Map([['1',makeRoom('1',false)],['2',makeRoom('2',true)]]);
 const states=new Map([...channels].map(([id,channel])=>[id,{channel}]));
 const guild={voiceStates:{cache:states},members:{me:{voice:{channelId:null}}},roles:{cache:new Map()},channels:{cache:channels}};
 const db={on(){},async set(){},async zremrangebyscore(){},async zrangebyscore(){return ['1','2'];},async eval(){return 1;}};
 const source=readFileSync(new URL('./worker.mjs',import.meta.url),'utf8').replace(/^import .*$/gm,'').replace('export function start','function start');
 const start=runInNewContext(source+'\nstart',{
  ...core,opus:{name:'mock'},console,process:{env:{REDIS_URL:'mock',MISFIT_LOCAL_TOKEN:'mock'}},
  randomUUID:()=> 'test',VoiceConnectionStatus:{},entersState:async()=>{},
  setTimeout(fn){timers.push(fn);return {unref(){}};},
  joinVoiceChannel({channelId}){
   events.push(channelId);
   guild.members.me.voice.channelId=channelId;
   return {on(){},receiver:{speaking:{on(){}}},destroy(){events.push('released');}};
  }
 });
 start({client:{isReady:()=>true,guilds:{cache:new Map([['guild',guild]])}},guildId:'guild',
  redis:{duplicate:()=>db},keys:{workerLease:()=> 'lease'},workerId:'1',busy:()=>false});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(sent,['2']);
 assert.deepEqual(events,['2']);
 states.delete('2');
 await timers.shift()();
 assert.deepEqual(events,['2','released']);
});
