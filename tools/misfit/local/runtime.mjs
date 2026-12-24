import {registerHooks} from 'node:module';

// Select the backend before evaluating Transformers.js. Its Node bundle imports
// the native binding eagerly, even if session options request a different provider.
export async function loadRuntime({
 mode=process.env.MISFIT_LOCAL_RUNTIME||'auto',
 native=()=>import('onnxruntime-node'),
 bundle=import.meta.resolve('@huggingface/transformers'),
 portable=()=>import.meta.resolve('onnxruntime-web'),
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
  wasm.numThreads=1;
  wasm.proxy=false;
  return {runtime:'wasm',library};
 }finally{hooks.deregister();}
}

export function modelOptions(runtime){
 // Transformers' Node device mapping accepts "cpu". Its explicit ONNX
 // executionProviders setting takes precedence over the mapped default.
 const session_options=runtime==='wasm'?{executionProviders:['wasm']}:
  {intraOpNumThreads:1,interOpNumThreads:1,executionMode:'sequential',enableCpuMemArena:false};
 return {device:'cpu',dtype:'q8',session_options};
}
