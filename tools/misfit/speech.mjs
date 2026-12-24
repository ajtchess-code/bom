// No cloud transcription. One HTTP request per speaker phrase, shared across languages.
const batches=new WeakMap(),batchDelay=4;
// 48 kHz mono 16-bit audio is 96 bytes per millisecond.
const minimum=76800,pause=23040,rate=96;
// Band-limit 48 kHz Discord audio before reducing it to 16 kHz for Whisper.
// A three-point average allowed high-frequency noise to fold back into speech.
const taps=Float64Array.from({length:49},(_,i)=>{
 const k=i-24,fc=7000/48000;
 return (k?Math.sin(2*Math.PI*fc*k)/(Math.PI*k):2*fc)*(0.54-0.46*Math.cos(2*Math.PI*i/48));
});
const gain=taps.reduce((n,x)=>n+x,0);
export function downsample(chunks){
 const buffer=Buffer.concat(chunks);
 const samples=new Int16Array(buffer.buffer,buffer.byteOffset,buffer.length>>1);
 const pcm=Buffer.alloc(Math.floor(samples.length/3)*2);
 for(let i=0,k=1;i<pcm.length;i+=2,k+=3){
  let sum=0;
  for(let t=0;t<taps.length;t++){
   const n=k+t-24;
   sum+=taps[t]*samples[n<0?0:n>=samples.length?samples.length-1:n];
  }
  pcm.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(sum/gain))),i);
 }
 return pcm;
}

async function submit(batch){
 let active=batch.clients.filter(c=>!c.cancelled());
 if(!active.length)return;
 try{
  const token=process.env.MISFIT_LOCAL_TOKEN;
  if(!token)throw Error('Local service is disabled');
  const port=Number(process.env.MISFIT_LOCAL_PORT);
  const response=await batch.request('http://127.0.0.1:'+port+'/phrase',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),body:downsample(batch.chunks),
   headers:{Accept:'application/x-ndjson',Authorization:'Bearer '+token,'X-Spoken-Language':batch.spoken,'X-Languages':[...new Set(active.map(c=>c.lang))].join(',')}
  });
  if(!response.ok){for(const c of active)c.done(null,response.status);return;}
  if(response.headers?.get('content-type')==='application/x-ndjson'){
   let buffer='';
   const decoder=new TextDecoder();
   for await(const chunk of response.body){
    buffer+=decoder.decode(chunk,{stream:true});
    let end;
    while((end=buffer.indexOf('\n'))>=0){
     const result=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);
     const ready=active.filter(c=>Object.hasOwn(result,c.lang));
     active=active.filter(c=>!Object.hasOwn(result,c.lang));
     for(const c of ready)c.done(result[c.lang]);
    }
   }
   for(const c of active)c.done(null,503);
   return;
  }
  const results=await response.json();
  for(const c of active)c.done(results[c.lang]);
 }catch{for(const c of active)c.done(null,503);}
}
export function speech(lang,onText,onError,request=fetch,spoken='auto'){
 let quiet=0,peak=0,breakAt=0;
 let chunks=[],bytes=0,closed=false,ended=false,pending=0,sequence=0,last=0;
 let timer,idleAt=0;
 function stop(){closed=true;chunks=[];bytes=0;clearTimeout(timer);timer=undefined;}
 // Discord stops sending packets a moment after someone stops talking. Count that
 // gap as quiet too, so a finished sentence does not wait for the stream to close.
 function idle(){
  timer=undefined;
  if(closed||ended||bytes<minimum)return;
  const left=idleAt-Date.now();
  if(left>0){timer=setTimeout(idle,left);timer.unref?.();return;}
  // After a stall this can fire ahead of packets already waiting on the socket.
  setImmediate(()=>{if(!closed&&!ended&&bytes>=minimum&&Date.now()>=idleAt)flush();});
 }
 function flush(){
  clearTimeout(timer);timer=undefined;
  quiet=0;peak=0;breakAt=0;
  if(bytes<19200){chunks=[];bytes=0;return;}
  const seq=++sequence,first=chunks[0];
  let batch=batches.get(first);
  if(!batch||batch.spoken!==spoken||batch.last!==chunks.at(-1)||batch.bytes!==bytes){
   batch={chunks,bytes,spoken,last:chunks.at(-1),clients:[],request};
   batches.set(first,batch);
   // Listeners in other languages flush the same phrase within a few milliseconds.
   setTimeout(()=>{if(batches.get(first)===batch)batches.delete(first);void submit(batch);},batchDelay);
  }
  pending++;
  batch.clients.push({lang,cancelled:()=>closed,done(text,err){
   if(closed)return;
   if(err){stop();onError(err);return;}
   if(seq>last&&typeof text==='string'&&text.trim()){last=seq;onText(text.trim());}
   if(--pending===0&&ended)stop();
  }});
  chunks=[];bytes=0;
 }
 return {stop,get closed(){return closed;},finish(){
  if(ended||closed)return;
  ended=true;flush();if(!pending)stop();
 },send(packet){
  if(closed||ended)return;
  chunks.push(packet);bytes+=packet.length;
  // Prefer a break between words. A continuous speaker still has a hard bound.
  let energy=0;
  for(let i=0;i+1<packet.length;i+=8)energy+=packet.readInt16LE(i)**2;
  const power=energy/Math.max(1,Math.ceil(packet.length/8));
  peak=Math.max(peak,power);
  quiet=peak>1600&&power<Math.max(400,peak*0.003)?quiet+packet.length:0;
  // Keep brief hesitations inside the same sentence. At the three-second
  // limit prefer a recent word boundary over splitting an active syllable.
  if(bytes>=201600&&bytes<=268800&&quiet>=7680)breakAt=chunks.length;
  if(bytes>=minimum&&quiet>=pause){flush();return;}
  if(bytes>=288000){
   const tail=breakAt?chunks.splice(breakAt):[];
   for(const chunk of tail)bytes-=chunk.length;
   flush();
   for(const chunk of tail){chunks.push(chunk);bytes+=chunk.length;}
  }
  if(bytes>=minimum){
   idleAt=Date.now()+Math.max(60,(pause-quiet)/rate);
   if(!timer){timer=setTimeout(idle,idleAt-Date.now());timer.unref?.();}
  }
 }};
}
