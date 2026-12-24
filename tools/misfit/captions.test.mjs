import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {EventEmitter} from 'node:events';
import * as core from './core.mjs';


const source=name=>readFileSync(new URL('./'+name+'.mjs',import.meta.url),'utf8').replace(/^import .*$/gm,'');
test('portable decoder selected when the native binding is unusable',()=>{
 const select=runInNewContext(source('decoder').replace(/^const load=.*$/m,'').replace('export function','function').replace('export default selectDecoder();','selectDecoder'),{Buffer});
 let disposed=0;
 const decoder=select(name=>{
  if(name==='@discordjs/opus')throw Error('ABI');
  return class {decode(){return Buffer.alloc(1920);}delete(){disposed++;}};
 });
 assert.equal(decoder.name,'opusscript');
 assert.equal(disposed,1);
 assert.throws(()=>select(()=>class{decode(){return Buffer.alloc(0);}}),/self-test/);
});
test('solo test captures first packet, keeps late finals through a pause and revokes audio on expiry',async()=>{
 const timers=[],sockets=[],inputs=[],frames=[];
 let test=true;
 function speech(lang,onText){
  const s={sent:[],send(p){this.sent.push(p);},finish(){},text:onText,stop(){this.readyState=3;}};
  sockets.push(s);return s;
 }
 const voice={channelId:'A'};
 const member={id:'2',user:{bot:false},displayName:'Captain',voice:{mute:false}};
 const members=new Map([['2',member]]);
 const channel={id:'A',name:'Fleet',members,type:2,joinable:true,send:async()=>{},permissionsFor:()=>({has:()=>true})};
 const guild={voiceStates:{cache:new Map([['2',{channel}]])},members:{me:{voice:{channelId:null}},cache:members},roles:{cache:new Map()},channels:{cache:new Map([['A',channel]])}};
 const db={on(){},async set(){},async zremrangebyscore(){},async zrangebyscore(){return ['2'];},async eval(){return 1;},
  async mget(){return [JSON.stringify({lang:'es',roles:[],speak:false}),test?'A':null,JSON.stringify({role:core.speakerRole,until:Date.now()+4000,channels:test?{2:'A'}:{}})];},
  pipeline(){return {publish(k,v){frames.push(JSON.parse(v));},async exec(){}};}};
 const start=runInNewContext(source('worker').replace('export function start','function start')+'\nstart',{
  ...core,console,process:{env:{REDIS_URL:'mock',MISFIT_LOCAL_TOKEN:'mock'}},
  randomUUID:()=>'test',VoiceConnectionStatus:{},entersState:async()=>{},EndBehaviorType:{},
  opus:{name:'mock',OpusEncoder:class{decode(packet){return packet;}}},
  speech,
  setTimeout(fn,ms){fn.delay=ms;timers.push(fn);fn.unref=()=>fn;return fn;},
  clearTimeout(fn){timers.splice(timers.indexOf(fn),1);},
  joinVoiceChannel(opts){
   assert.equal(opts.selfDeaf,false);guild.members.me.voice=voice;
   return {on(){},destroy(){},receiver:{speaking:new EventEmitter(),subscribe(id){
    assert.equal(id,'2');const input=new EventEmitter();
    input.destroy=()=>input.emit('close');inputs.push(input);return input;
   }}};
  }
 });
 start({client:{isReady:()=>true,guilds:{cache:new Map([['guild',guild]])}},guildId:'guild',
  redis:{duplicate:()=>db},keys:{workerLease:()=> 'lease'},workerId:'1',busy:()=>false});
 await new Promise(resolve=>setImmediate(resolve));
 const tick=async()=>{await timers.shift()();return frames.at(-1);};
 assert.match((await tick()).note,/No audio/);
 assert.equal(sockets.length,0);
 inputs[0].emit('data',Buffer.from([1]));
 assert.equal(sockets[0].sent[0][0],1);
 assert.match((await tick()).note,/Voice detected/);
 inputs[0].emit('end');await tick();
 inputs[1].emit('data',Buffer.from([2]));
 sockets[0].text('Gira');
 assert.equal(timers.length,1);assert.equal(timers[0].delay,20);
 assert.match((await tick()).text,/Captain.*Gira/);
 sockets[1].text('Fuego');sockets[0].text('Viejo');
 const result=await tick();
 assert.match(result.text,/Fuego/);assert.doesNotMatch(result.text,/Viejo/);
 assert.match(result.note,/Test caption received/);
 test=false;
 assert.doesNotMatch((await tick()).text,/Fuego/);
 assert(sockets.every(x=>x.readyState===3));
});
