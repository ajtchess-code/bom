import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadRuntime,modelOptions} from './local/runtime.mjs';

async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'misfit-loader-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 async function moduleFile(name,source){
  const file=join(dir,name+'.mjs');
  await writeFile(file,source);
  return pathToFileURL(file).href;
 }
 const portable=await moduleFile('portable',`
  export class Tensor {}
  export const env={wasm:{wasmPaths:'https://example.invalid/',numThreads:8,proxy:true}};
 `);
 const bundle=await moduleFile('bundle',`
  import * as runtime from 'onnxruntime-node';
  import {Tensor} from 'onnxruntime-common';
  export const same=Tensor===runtime.Tensor;
  export const env={backends:{onnx:runtime.env}};
 `);
 return {bundle,portable:()=>portable};
}
test('a missing glibc loader falls back before the Transformers bundle loads',async t=>{
 const error=Object.assign(Error('Error loading shared library ld-linux-x86-64.so.2: No such file or directory'),{code:'ERR_DLOPEN_FAILED'});
 const args=await fixture(t);
 const result=await loadRuntime({...args,mode:'auto',native:async()=>{throw error;}});
 assert.equal(result.runtime,'wasm');
 assert.equal(result.library.same,true);
 assert.deepEqual(result.library.env.backends.onnx.wasm,{proxy:false,numThreads:1});
 assert.deepEqual(modelOptions(result.runtime).session_options.executionProviders,['wasm']);
 await assert.rejects(loadRuntime({...args,mode:'native',native:async()=>{throw error;}}),error);
});
test('forced wasm skips native probing',async t=>{
 const result=await loadRuntime({...await fixture(t),mode:'wasm',native:assert.fail});
 assert.equal(result.runtime,'wasm');
});
test('native installations keep single-threaded CPU sessions',async()=>{
 const result=await loadRuntime({mode:'auto',native:async()=>{},bundle:'data:text/javascript,export const test=true',portable:assert.fail});
 assert.equal(result.runtime,'native');
 assert.equal(modelOptions(result.runtime).session_options.intraOpNumThreads,1);
});
