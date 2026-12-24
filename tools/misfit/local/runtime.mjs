import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {availableParallelism} from 'node:os';

// A container can see every core of a shared host while being allowed a fraction of
// them. Extra threads there only burn the allowance, so read the quota first.
export function cpuBudget(cores=availableParallelism(),read=path=>readFileSync(path,'utf8')){
 const quota=(limit,period)=>limit>0&&period>0?Math.min(cores,limit/period):cores;
 try{
  const [limit,period]=read('/sys/fs/cgroup/cpu.max').trim().split(/\s+/);
  return quota(Number(limit),Number(period));
 }catch{/* Not cgroup v2. */}
 try{return quota(Number(read('/sys/fs/cgroup/cpu/cpu.cfs_quota_us')),Number(read('/sys/fs/cgroup/cpu/cpu.cfs_period_us')));}
 catch{return cores;}
}
// Leave at least half of the host to the bots, dashboard and music.
export function threadCount(env=process.env,budget=cpuBudget()){
 const chosen=Number(env.MISFIT_LOCAL_THREADS);
 if(Number.isInteger(chosen)&&chosen>=1&&chosen<=8)return chosen;
 return Math.min(4,Math.max(1,Math.floor(budget/2)));
}

// Select the backend before evaluating Transformers.js. Its Node bundle imports
// the native binding eagerly, even if session options request a different provider.
export async function loadRuntime({
 mode=process.env.MISFIT_LOCAL_RUNTIME||'auto',
 native=()=>import('onnxruntime-node'),
 bundle=import.meta.resolve('@huggingface/transformers'),
 portable=()=>import.meta.resolve('onnxruntime-web'),
 threads=threadCount(),
}={}){
 if(!['auto','native','wasm'].includes(mode))throw Error('Invalid MISFIT_LOCAL_RUNTIME');
 if(mode!=='wasm'){
  let available=false;
  try{
   await native();available=true;
  }catch(error){
   if(mode==='native')throw error;
   if(error.code!=='ERR_DLOPEN_FAILED'&&error.code!=='ERR_MODULE_NOT_FOUND'&&
      !/onnxruntime|ld-linux|glibc/i.test(error.message))throw error;
   console.warn('[misfit-local] Native ONNX unavailable. Using local WebAssembly.');
  }
  if(available)return {runtime:'native',library:await import(bundle)};
 }
 const web=portable();
 // Restrict aliasing to the pinned Node entry point and the duration of its import.
 // Keep the tensor constructor and session implementation from the same package.
 const hooks=registerHooks({resolve(name,context,next){
  if(context.parentURL===bundle&&(name==='onnxruntime-node'||name==='onnxruntime-common')){
   return {url:web,shortCircuit:true};
  }
  return next(name,context);
 }});
 try{
  const library=await import(bundle);
  const wasm=library.env.backends.onnx.wasm;
  // Undo the browser CDN default. Node resolves the matching .mjs and .wasm
  // assets next to its installed onnxruntime-web build.
  delete wasm.wasmPaths;
  wasm.numThreads=threads;
  wasm.proxy=false;
  return {runtime:'wasm',library};
 }finally{hooks.deregister();}
}

export function modelOptions(runtime,threads=threadCount()){
 // Transformers' Node device mapping accepts "cpu". Its explicit ONNX
 // executionProviders setting takes precedence over the mapped default.
 const session_options=runtime==='wasm'?{executionProviders:['wasm']}:
  {intraOpNumThreads:threads,interOpNumThreads:1,executionMode:'sequential',enableCpuMemArena:false,
   // Idle threads sleep. Spinning would take CPU time from the music workers.
   extra:{session:{intra_op:{allow_spinning:'0'}}}};
 return {device:'cpu',dtype:'q8',session_options};
}
