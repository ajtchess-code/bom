import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {service} from './local/service.mjs';
import {languagePrefix,languages} from './local/engine.mjs';
import {speech,downsample} from './speech.mjs';
test('exactly seven languages and auto language detection before transcription',()=>{
 assert.deepEqual([...languages].sort(),['de','en','es','fr','ko','ru','zh']);
 const {ids,force}=languagePrefix({lang_to_id:{'<|ru|>':3,'<|es|>':4},task_to_id:{transcribe:2},no_timestamps_token_id:1});
 assert.equal(ids.get(3),'ru');
 for(let n=1;n<=4;n++){
  const data=Float32Array.from([100,0,0,7,4]);
  force([Array(n)],{data});
  assert.equal(data.indexOf(Math.max(...data)),[0,3,2,1,0][n]);
 }
});
test('real authenticated loopback requests share voice decoding and isolate local text',async t=>{
 let calls=0;
 const infer=async(audio,targets)=>{
  calls++;assert.equal(audio.length,16000);
  assert.deepEqual(targets,['ko','ru']);
  return {ko:'왼쪽',ru:'Налево'};
 };
 infer.text=async(text,lang)=>({[lang]:text==='Turn left'?'Gira a la izquierda':'unexpected'});
 const server=service('test-key',{stage:'ready',infer});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const port=server.address().port,base='http://127.0.0.1:'+port;
 process.env.MISFIT_LOCAL_PORT=String(port);process.env.MISFIT_LOCAL_TOKEN='test-key';
 t.after(()=>{server.close();delete process.env.MISFIT_LOCAL_PORT;delete process.env.MISFIT_LOCAL_TOKEN;});
 assert.equal((await fetch(base+'/status')).status,403);
 const headers={Authorization:'Bearer test-key','X-Languages':'es'};
 assert.equal(await (await fetch(base+'/status',{headers})).text(),'ready');
 const text=await fetch(base+'/text',{headers,body:'Turn left',method:'POST'});
 assert.deepEqual(await text.json(),{es:'Gira a la izquierda'});
 assert.equal((await fetch(base+'/text',{headers:{...headers,'X-Languages':'xx'},method:'POST',body:'abc'})).status,400);
 const packet=Buffer.alloc(96000,3);
 const results=await Promise.all(['ko','ru'].map(lang=>new Promise((resolve,reject)=>{
  const s=speech(lang,resolve,reject);s.send(packet);s.finish();
 })));
 assert.deepEqual(results,['왼쪽','Налево']);assert.equal(calls,1);
});
test('discard cancelled and very short audio and bound continuous chunks',async()=>{
 let calls=0;
 const send=async(url,opts)=>{calls++;assert.equal(opts.body.length,96000);return Response.json({en:'Turn'});};
 const dropped=speech('en',assert.fail,assert.fail,send);
 dropped.send(Buffer.alloc(19200));dropped.finish();dropped.stop();
 const short=speech('en',assert.fail,assert.fail,send);short.send(Buffer.alloc(6));short.finish();
 assert.equal(downsample([Buffer.from([3,0,6,0,9,0])]).readInt16LE(),6);
 process.env.MISFIT_LOCAL_TOKEN='test-key';process.env.MISFIT_LOCAL_PORT='4167';
 const line=await new Promise((resolve,reject)=>{
  const stream=speech('en',resolve,reject,send);
  for(let i=0;i<150;i++)stream.send(Buffer.alloc(1920));
  stream.finish();
 });
 assert.equal(line,'Turn');assert.equal(calls,1);
 delete process.env.MISFIT_LOCAL_TOKEN;delete process.env.MISFIT_LOCAL_PORT;
});
test('Korean caption is delivered before a second language finishes decoding',{timeout:3000},async t=>{
 let release;
 const wait=new Promise(done=>{release=done;});
 const infer=async(audio,targets,cancel,src,emit)=>{
  emit('ko','내 말 들려?');
  await wait;
  return {ko:'내 말 들려?',es:'¿Me oyes?'};
 };
 const server=service('stream-key',{stage:'ready',infer});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 process.env.MISFIT_LOCAL_TOKEN='stream-key';process.env.MISFIT_LOCAL_PORT=String(server.address().port);
 t.after(()=>{release();server.close();delete process.env.MISFIT_LOCAL_TOKEN;delete process.env.MISFIT_LOCAL_PORT;});
 const packet=Buffer.alloc(96000,3),seen=[];
 const results=['es','ko'].map(lang=>new Promise((resolve,reject)=>{
  const stream=speech(lang,text=>{seen.push(text);resolve(text);},reject);
  stream.send(packet);stream.finish();
 }));
 await results[1];assert.deepEqual(seen,['내 말 들려?']);
 release();await results[0];assert.deepEqual(seen,['내 말 들려?','¿Me oyes?']);
});
test('live speech overtakes typed messages, including one already being translated',{timeout:3000},async t=>{
 const order=[];
 const infer=async(audio,targets,cancel,spoken)=>{order.push('voice '+spoken);return {ko:'가'};};
 infer.text=async(line,lang,cancel,pause)=>{
  for(const part of line.split('|')){await pause();order.push(part);await new Promise(resolve=>setTimeout(resolve,250));}
  return {[lang]:'done'};
 };
 const server=service('order-key',{stage:'ready',infer});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
 const post=(path,body,extra={})=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',body,headers:{Authorization:'Bearer order-key','X-Languages':'ko',...extra}});
 const first=post('/text','one|two');while(!order.length)await new Promise(resolve=>setTimeout(resolve,5));
 const second=post('/text','three');await new Promise(resolve=>setTimeout(resolve,10));
 const voice=post('/phrase',Buffer.alloc(32000,3),{'X-Spoken-Language':'en,ko'});
 for(const response of await Promise.all([first,second,voice]))assert.equal(response.status,200);
 assert.deepEqual(order,['one','voice en,ko','two','three']);
 for(const hint of ['xx','en,xx','en,'])assert.equal((await post('/phrase',Buffer.alloc(32000,3),{'X-Spoken-Language':hint})).status,400);
});

test('application text works before voice is ready and uses the ticket hint for short greetings',async t=>{
 const {ticketDetector}=await import('./local/engine.mjs');
 const {render}=await import('./local/battle.mjs');
 const state={stage:'speech',text:async(line,lang,cancelled,pause,source)=>{
  const detect=ticketDetector(word=>word==='Hello'?'es':null,source);
  const translate=async(_,options)=>[{translation_text:options.src_lang+' to '+options.tgt_lang}];
  return {[lang]:await render(line,lang,translate,detect,cancelled,undefined,pause)};
 }};
 const server=service('ticket-key',state);
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>server.close());
 const post=(source,target,body,path='text')=>fetch('http://127.0.0.1:'+server.address().port+'/'+path,{
  method:'POST',body,headers:{Authorization:'Bearer ticket-key','X-Source-Language':source,'X-Languages':target}
 });
 assert.deepEqual(await (await post('en','es','Hello')).json(),{es:'en to es'});
 assert.deepEqual(await (await post('es','en','Hola')).json(),{en:'es to en'});
 assert.deepEqual(await (await post('en','ko','Hi')).json(),{ko:'en to ko'});
 assert.equal((await post('invalid','es','Hi')).status,400);
 assert.equal((await post('en','ko','Hi','phrase')).status,503);
 state.stage='failed';
 assert.deepEqual(await (await post('ko','en','안녕')).json(),{en:'ko to en'});
});
