import {createServer} from 'node:http';
import {setPriority} from 'node:os';
import {pathToFileURL} from 'node:url';
import {createEngine,languages} from './engine.mjs';

// One code, 'auto', or a list to choose between such as 'en,ko'.
const validHint=hint=>hint==='auto'||String(hint).split(',').every(code=>languages.has(code));

export function service(secret,state){
 const queue=[];
 let busy=false;
 // Captions lose their value within seconds. A typed message can wait behind them.
 function next(voiceOnly){
  const index=queue.findIndex(job=>!job.isText);
  return index>=0?queue.splice(index,1)[0]:voiceOnly?undefined:queue.shift();
 }
 async function speechFirst(){
  // Let requests that arrived during the last model call reach the queue.
  await new Promise(resolve=>setImmediate(resolve));
  for(let job;(job=next(true));)await run(job);
 }
 async function run({bytes,targets,reply,expires,isText,spoken,stream,source}){
  if(reply.destroyed)return;
  if(Date.now()>expires){reply.writeHead(429).end();return;}
  try{
   if(isText){
    const result=await (state.text??state.infer.text)(bytes.toString('utf8'),targets[0],()=>reply.destroyed||Date.now()>expires+6000,speechFirst,source);
    if(!reply.destroyed)reply.end(JSON.stringify(result));
    return;
   }
   const audio=new Float32Array(bytes.length/2);
   for(let i=0;i<audio.length;i++)audio[i]=bytes.readInt16LE(i*2)/32768;
   if(!audio.some(sample=>Math.abs(sample)>0.001)){reply.end('{}');return;}
   const sent=new Set();
   function emit(lang,value){
    if(!stream||reply.destroyed||sent.has(lang)||!targets.includes(lang))return;
    sent.add(lang);
    if(!reply.headersSent)reply.setHeader('Content-Type','application/x-ndjson');
    reply.write(JSON.stringify({[lang]:value})+'\n');
   }
   const result=await state.infer(audio,targets,()=>reply.destroyed||Date.now()>expires+6000,spoken,stream?emit:undefined);
   if(reply.destroyed)return;
   if(stream){
    for(const lang of targets)emit(lang,result[lang]??'');
    reply.end();
   }else reply.end(JSON.stringify(result));
  }catch{if(reply.headersSent)reply.destroy();else if(!reply.destroyed)reply.writeHead(500).end();}
 }
 async function drain(){
  if(busy)return;
  busy=true;
  try{while(queue.length)await run(next());}
  finally{busy=false;}
 }
 return createServer({requestTimeout:10000,headersTimeout:5000},async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(!secret||req.headers.authorization!=='Bearer '+secret)return res.writeHead(403).end();
  if(req.method==='GET'&&req.url==='/status')return res.end(state.stage);
  const isText=req.url==='/text';
  if(req.method!=='POST'||(!isText&&req.url!=='/phrase'))return res.writeHead(404).end();
  if(isText?!(state.text??state.infer?.text):!state.infer)return res.writeHead(503).end(state.stage);
  const source=req.headers['x-source-language'];
  if(source!==undefined&&!languages.has(source))return res.writeHead(400).end();
  const spoken=req.headers['x-spoken-language']||'auto';
  if(!validHint(spoken))return res.writeHead(400).end();
  const targets=[...new Set(String(req.headers['x-languages']||'').split(','))];
  if(!targets.every(t=>languages.has(t)))return res.writeHead(400).end();
  const length=Number(req.headers['content-length']);
  if(!Number.isInteger(length)||length<1||(isText?length>16000||targets.length!==1:length>128000||length%2))return res.writeHead(400).end();
  try{
   const chunks=[];
   for await(const chunk of req)chunks.push(chunk);
   if(queue.length>=5)return res.writeHead(429).end();
   const stream=!isText&&req.headers.accept==='application/x-ndjson';
   queue.push({isText,stream,spoken,source,bytes:Buffer.concat(chunks),targets,reply:res,expires:Date.now()+(isText?8500:3500)});
   void drain();
  }catch{res.destroy();}
 });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{setPriority(10);}catch{}
 const state={stage:'starting'};
 const stage=value=>{state.stage=value;console.info('[misfit-local]',value);};
 const server=service(process.env.MISFIT_LOCAL_TOKEN,state);
 server.listen(Number(process.env.MISFIT_LOCAL_PORT),'127.0.0.1',async()=>{
  try{
   // Leave the main bot, dashboard and music workers room to run.
   const available=process.availableMemory?.();
   if(available&&available<2048*1024*1024){stage('memory');return;}
   state.infer=await createEngine(stage,text=>{state.text=text;console.info('[misfit-local] Text translation ready');});
   stage(state.infer.runtime==='wasm'?'ready-wasm':'ready');
  }catch(error){
   stage('failed');
   console.error('[misfit-local] Model startup failed',String(error.message).slice(0,240));
  }
 });
}
