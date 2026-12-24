// No cloud transcription. One HTTP request per speaker phrase, shared across languages.
const batches=new WeakMap();
export function downsample(chunks){
 const buffer=Buffer.concat(chunks);
 const pcm=Buffer.alloc(Math.floor(buffer.length/6)*2);
 for(let i=0,k=0;i<pcm.length;i+=2,k+=6){
  pcm.writeInt16LE(Math.round((buffer.readInt16LE(k)+buffer.readInt16LE(k+2)+buffer.readInt16LE(k+4))/3),i);
 }
 return pcm;
}
async function submit(batch){
 const active=batch.clients.filter(c=>!c.cancelled());
 if(!active.length)return;
 try{
  const token=process.env.MISFIT_LOCAL_TOKEN;
  if(!token)throw Error('Local service is disabled');
  const port=Number(process.env.MISFIT_LOCAL_PORT);
  const response=await batch.request('http://127.0.0.1:'+port+'/phrase',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),body:downsample(batch.chunks),
   headers:{Authorization:'Bearer '+token,'X-Languages':[...new Set(active.map(c=>c.lang))].join(',')}
  });
  if(!response.ok){for(const c of active)c.done(null,response.status);return;}
  const results=await response.json();
  for(const c of active)c.done(results[c.lang]);
 }catch{for(const c of active)c.done(null,503);}
}
export function speech(lang,onText,onError,request=fetch){
 let chunks=[],bytes=0,closed=false,ended=false,pending=0,sequence=0,last=0;
 function stop(){closed=true;chunks=[];bytes=0;}
 function flush(){
  if(bytes<19200){chunks=[];bytes=0;return;}
  const seq=++sequence,first=chunks[0];
  let batch=batches.get(first);
  if(!batch||batch.last!==chunks.at(-1)||batch.bytes!==bytes){
   batch={chunks,bytes,last:chunks.at(-1),clients:[],request};
   batches.set(first,batch);
   queueMicrotask(()=>{batches.delete(first);void submit(batch);});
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
  if(bytes>=288000)flush();
 }};
}
