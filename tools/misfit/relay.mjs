// NodeLink's binary voice receive stream. The existing Shoukaku connection
// remains the only Discord connection for the guild and worker.
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';

export function packet(b,guild){
 if(!Buffer.isBuffer(b)||b.length<14||b[1]!==0||![1,2,3].includes(b[0]))return;
 const gl=b[2],offset=3+gl;
 if(offset>=b.length||b.toString('ascii',3,offset)!==guild)return;
 const ul=b[offset],end=offset+1+ul;
 if(!ul||ul>20||end+8>b.length)return;
 const id=b.toString('ascii',offset+1,end);
 if(!/^\d+$/.test(id))return;
 const data=b.subarray(end+8);
 if(b[0]===3&&(!data.length||data.length>4096))return;
 return {op:b[0],id,data};
}
export async function receive(endpoint,guild,bot,WebSocket,onFailure,allowed){
 const target=new URL(endpoint.restBase);
 target.protocol=target.protocol==='https:'?'wss:':'ws:';
 target.pathname='/v4/websocket/voice/'+guild;
 const ws=new WebSocket(target,{headers:{Authorization:endpoint.auth,'User-Id':bot,'Client-Name':'Misfit/0.3'},handshakeTimeout:7000,maxPayload:16384,followRedirects:false});
 const speaking=new EventEmitter(),streams=new Map(),timers=new Map();
 speaking.users=new Set();
 let closed=false,ready=false;
 function finish(id){
  clearTimeout(timers.get(id));timers.delete(id);speaking.users.delete(id);
  const s=streams.get(id);streams.delete(id);s?.end();
 }
 function destroy(){
  if(closed)return;
  closed=true;
  for(const id of [...speaking.users])finish(id);
  for(const s of streams.values())s.destroy();
  streams.clear();speaking.removeAllListeners();ws.terminate();
 }
 function failed(){if(!closed){destroy();if(ready)onFailure();}}
 ws.on('error',failed);ws.on('close',failed);
 await new Promise((resolve,reject)=>{
  ws.once('open',()=>{ready=true;resolve();});
  ws.once('error',reject);ws.once('close',()=>reject(Error('Voice receive unavailable')));
 });
 if(closed)throw Error('Voice relay disconnected');
 ws.on('message',data=>{
  if(closed)return;
  const p=packet(data,guild);if(!p)return;
  if(p.op===2){finish(p.id);return;}
  if(!allowed(p.id))return;
  if(!speaking.users.has(p.id)){speaking.users.add(p.id);speaking.emit('start',p.id);}
  clearTimeout(timers.get(p.id));
  timers.set(p.id,setTimeout(()=>finish(p.id),850).unref());
  if(p.op===3)streams.get(p.id)?.write(p.data);
 });
 return {destroy,receiver:{speaking,subscribe(id){
  const stream=new PassThrough({objectMode:true});
  streams.set(id,stream);
  stream.once('close',()=>{if(streams.get(id)===stream)streams.delete(id);});
  return stream;
 }}};
}
