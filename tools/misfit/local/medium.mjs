// Xenova/whisper-medium q8 exports all 24 encoder attention maps for timestamps.
// A 1500 x 1500 x 16 float tensor per layer costs over 3 GiB before JS copies.
// Misfit needs only last_hidden_state. Remove those output declarations from
// this exact ONNX ModelProto, leaving nodes, weights and the decoder untouched.
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const source='7d6b4a00e441271646327f8a71b6e1bd1a305013cd914b51ddd76919c59ee3af';
const compact='5120d20e2623825bd31c0f955368638fd08971ab4172d4fe9abfaaa24917d39e';
const sha=bytes=>bytes&&createHash('sha256').update(bytes).digest('hex');
const revision='8c5b90880ab9f79487ab33613413431bf661d595';
const file='encoder_model_quantized.onnx';

export function speechEncoder(bytes){
 if(sha(bytes)!==source)throw Error('Unexpected Whisper Medium encoder version');
 // GraphProto length varint at byte 25. Its 24 consecutive extra output
 // fields occupy [313316125,313317579). Both file digests are mandatory.
 const start=313316125,end=313317579;
 const outputs=bytes.subarray(start,end).toString('latin1');
 if((outputs.match(/encoder_attentions\.\d+/g)||[]).length!==24)throw Error('Invalid Whisper outputs');
 const result=Buffer.concat([bytes.subarray(0,25),Buffer.from([0x8b,0xbd,0xbc,0x95,0x01]),
  bytes.subarray(30,start),bytes.subarray(end)]);
 if(sha(result)!==compact)throw Error('Invalid speech encoder');
 return result;
}

export async function prepareMedium(cache){
 const dir=join(cache,'Xenova','whisper-medium','onnx'),path=join(dir,file);
 let bytes=await readFile(path).catch(()=>null);
 if(sha(bytes)===compact)return;
 if(sha(bytes)!==source){
  const response=await fetch('https://huggingface.co/Xenova/whisper-medium/resolve/'+revision+'/onnx/'+file,
   {signal:AbortSignal.timeout(240000)});
  if(!response.ok)throw Error('Whisper Medium download failed: '+response.status);
  bytes=Buffer.from(await response.arrayBuffer());
 }
 const encoder=speechEncoder(bytes);
 await mkdir(dir,{recursive:true});
 const tmp=path+'.'+randomUUID();
 await writeFile(tmp,encoder);
 await rename(tmp,path);
}
