// Silero VAD v6.2 (MIT), 16 kHz mono. One state per Discord phrase, never shared between speakers.
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';

const digest='1a153a22f4509e292a94e67d6f9b85e8deb25b4988682b7e174c65279d8788e3';
const valid=b=>b&&createHash('sha256').update(b).digest('hex')===digest;
async function weights(cache){
 const file=join(cache,'silero.onnx');
 const cached=await readFile(file).catch(()=>null);
 if(valid(cached))return cached;
 const response=await fetch('https://raw.githubusercontent.com/snakers4/silero-vad/v6.2/src/silero_vad/data/silero_vad.onnx',{signal:AbortSignal.timeout(30000)});
 if(!response.ok)throw Error('Silero download failed: '+response.status);
 const bytes=Buffer.from(await response.arrayBuffer());
 if(!valid(bytes))throw Error('Silero model checksum mismatch');
 await mkdir(cache,{recursive:true});
 const temp=file+'.'+randomUUID();
 await writeFile(temp,bytes);
 await rename(temp,file);
 return bytes;
}

export async function silero(runtime,cache){
 const ort=runtime==='native'?await import('onnxruntime-node'):await import('onnxruntime-web');
 const session=await ort.InferenceSession.create(await weights(cache),runtime==='native'?
  {intraOpNumThreads:1,interOpNumThreads:1}:{executionProviders:['wasm']});
 return voiceGate(ort,session);
}

export function voiceGate(ort,session){
 const sr=new ort.Tensor("int64",BigInt64Array.of(16000n),[]);
 return async function hasSpeech(audio,cancelled=()=>false){
  let state=new ort.Tensor('float32',new Float32Array(256),[2,1,128]);
  let hits=0;
  for(let pos=0;pos<audio.length;pos+=512){
   if(cancelled())return false;
   // Silero expects 64 samples of left context before each 32 ms frame.
   const frame=new Float32Array(576);
   frame.set(audio.subarray(Math.max(0,pos-64),pos+512),pos?0:64);
   const {output,stateN}=await session.run({input:new ort.Tensor('float32',frame,[1,576]),sr,state});
   state=stateN;
   hits=output.data[0]>=0.45?hits+1:0;
   // Keep the original phrase including attack and trailing consonants.
   if(hits>=2)return true;
  }
  return false;
 };
}
