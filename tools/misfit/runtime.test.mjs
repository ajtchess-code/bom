import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadRuntime,modelOptions,cpuBudget,threadCount} from './local/runtime.mjs';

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
 const result=await loadRuntime({...args,threads:2,mode:'auto',native:async()=>{throw error;}});
 assert.equal(result.runtime,'wasm');
 assert.equal(result.library.same,true);
 assert.deepEqual(result.library.env.backends.onnx.wasm,{proxy:false,numThreads:2});
 assert.deepEqual(modelOptions(result.runtime).session_options.executionProviders,['wasm']);
 await assert.rejects(loadRuntime({...args,mode:'native',native:async()=>{throw error;}}),error);
});
test('forced wasm skips native probing',async t=>{
 const result=await loadRuntime({...await fixture(t),mode:'wasm',native:assert.fail});
 assert.equal(result.runtime,'wasm');
});
test('native installations limit CPU threads and let idle ones sleep',async()=>{
 const result=await loadRuntime({mode:'auto',native:async()=>{},bundle:'data:text/javascript,export const test=true',portable:assert.fail});
 assert.equal(result.runtime,'native');
 const {session_options}=modelOptions(result.runtime,3);
 assert.equal(session_options.intraOpNumThreads,3);
 assert.equal(session_options.extra.session.intra_op.allow_spinning,'0');
});
test('threads follow the container quota instead of the host core count',()=>{
 const files=map=>path=>{if(path in map)return map[path];throw Error('ENOENT');};
 const v2='/sys/fs/cgroup/cpu.max',v1='/sys/fs/cgroup/cpu/cpu.cfs_';
 assert.equal(cpuBudget(32,files({[v2]:'200000 100000\n'})),2);
 assert.equal(cpuBudget(8,files({[v2]:'max 100000\n'})),8);
 assert.equal(cpuBudget(32,files({[v1+'quota_us']:'400000\n',[v1+'period_us']:'100000\n'})),4);
 assert.equal(cpuBudget(8,files({[v1+'quota_us']:'-1\n',[v1+'period_us']:'100000\n'})),8);
 assert.equal(cpuBudget(6,files({})),6);
 assert.deepEqual([0.5,2,4,32].map(n=>threadCount({},n)),[1,1,2,4]);
 assert.equal(threadCount({MISFIT_LOCAL_THREADS:'6'},2),6);
 assert.equal(threadCount({MISFIT_LOCAL_THREADS:'lots'},4),2);
});
