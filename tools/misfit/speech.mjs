import {createRequire} from 'node:module';
const load=createRequire(import.meta.url);
import {tokens} from './core.mjs';
// One short-lived provider stream per speaking Discord identity and requested language.
export function speech(lang,onText,onError,Socket=load('ws')){
 const socket=new Socket('wss://stt-rt.soniox.com/transcribe-websocket',{headers:{Authorization:'Bearer '+(process.env.SONIOX_API_KEY||'').trim()},handshakeTimeout:6500,followRedirects:false,perMessageDeflate:false});
 const state={final:''},pending=[];
 let ended=false,closed=false,timer;
 function stop(){
  if(closed)return;
  closed=true;clearTimeout(timer);pending.length=0;state.final='';
  try{socket.close();}catch{}
 }
 function fail(code){if(!closed)onError(Number.isInteger(code)?code:null);stop();}
 function timeout(ms,fn){clearTimeout(timer);timer=setTimeout(fn,ms);timer.unref();}
 socket.on?.('unexpected-response',(_req,res)=>{res.resume();fail(res.statusCode);});
 timeout(7000,fail);
 socket.onopen=()=>{
  if(closed)return;
  clearTimeout(timer);
  socket.send(JSON.stringify({model:process.env.MISFIT_MODEL?.trim()||'stt-rt-v6',
   audio_format:'pcm_s16le',sample_rate:48000,num_channels:1,enable_language_identification:true,
   enable_endpoint_detection:true,context:{terms:['Hounnd','Huracan','Saxon Shot','Heavy Shot','BOM','Trinidad','Navidad']},
   translation:{type:'one_way',target_language:lang}}));
  for(const pcm of pending)socket.send(pcm);
  pending.length=0;
  if(ended)finish();
 };
 socket.onmessage=e=>{
  if(closed)return;
  try{
   const data=JSON.parse(e.data);if(data.error_code||data.error_message)return fail(Number(data.error_code));
   const line=tokens(state,data.tokens||[],lang);if(line)onText(line);
   if(data.finished)stop();
  }catch{fail();}
 };
 socket.onerror=fail;
 socket.onclose=()=>{if(!closed)fail();};
 function finish(){
  ended=true;
  if(socket.readyState===1&&!closed){socket.send('');timeout(8000,fail);}
 }
 return {stop,finish,get closed(){return closed;},send(pcm){
  if(closed||ended)return;
  if(socket.readyState===0){if(pending.length>=100)return fail();pending.push(Buffer.from(pcm));}
  else if(socket.readyState===1&&socket.bufferedAmount<192000)socket.send(pcm);
  else fail();
 }};
}
