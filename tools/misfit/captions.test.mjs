import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {EventEmitter} from 'node:events';
import * as core from './core.mjs';
import {speech} from './speech.mjs';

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
test('Soniox handshake status reaches diagnostics without response contents',()=>{
 let socket;
 class WS extends EventEmitter{constructor(){super();socket=this;}close(){}}
 const errors=[];
 const stream=speech('en',assert.fail,code=>errors.push(code),WS);
 socket.emit('unexpected-response',null,{statusCode:403,resume(){}});
 assert.equal(stream.closed,true);
 assert.deepEqual(errors,[403]);
});
test('solo test captures first packet, keeps late finals through a pause and revokes audio on expiry',async()=>{
 const timers=[],sockets=[],inputs=[],frames=[];
 let test=true;
 class WS{
  constructor(){this.sent=[];this.bufferedAmount=0;this.readyState=0;sockets.push(this);}
  open(){this.readyState=1;this.onopen();}
  send(v){this.sent.push(v);}
  close(){this.readyState=3;}
  text(text){this.onmessage({data:JSON.stringify({tokens:[{text,translation_status:'translation'}]})});}
 }
 const voice={channelId:'A'};
 const member={id:'2',user:{bot:false},displayName:'Captain',voice:{mute:false}};
 const members=new Map([['2',member]]);
 const channel={id:'A',name:'Fleet',members,type:2,joinable:true,send:async()=>{},permissionsFor:()=>({has:()=>true})};
 const guild={voiceStates:{cache:new Map([['2',{channel}]])},members:{me:{voice:{channelId:null}},cache:members},roles:{cache:new Map()},channels:{cache:new Map([['A',channel]])}};
 const db={on(){},async set(){},async zremrangebyscore(){},async zrangebyscore(){return ['2'];},async eval(){return 1;},
  async mget(){return [JSON.stringify({lang:'es',roles:[],speak:false}),test?'A':null];},
  pipeline(){return {publish(k,v){frames.push(JSON.parse(v));},async exec(){}};}};
 const start=runInNewContext(source('worker').replace('export function start','function start')+'\nstart',{
  ...core,console,process:{env:{REDIS_URL:'mock',SONIOX_API_KEY:'mock'}},
  randomUUID:()=>'test',VoiceConnectionStatus:{},entersState:async()=>{},EndBehaviorType:{},
  opus:{name:'mock',OpusEncoder:class{decode(packet){return packet;}}},
  speech:(lang,text,fail)=>speech(lang,text,fail,WS),
  setTimeout(fn){timers.push(fn);return {unref(){}};},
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
 inputs[0].emit('data',Buffer.from([1]));sockets[0].open();
 assert.equal(sockets[0].sent[1][0],1);
 assert.match((await tick()).note,/Voice detected/);
 inputs[0].emit('end');await tick();
 inputs[1].emit('data',Buffer.from([2]));sockets[1].open();
 sockets[0].text('Gira');
 assert.match((await tick()).text,/Captain.*Gira/);
 sockets[1].text('Fuego');sockets[0].text('Viejo');
 const result=await tick();
 assert.match(result.text,/Fuego/);assert.doesNotMatch(result.text,/Viejo/);
 assert.match(result.note,/Test caption received/);
 test=false;
 assert.doesNotMatch((await tick()).text,/Fuego/);
 assert(sockets.every(x=>x.readyState===3));
});
