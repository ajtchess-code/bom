import test from 'node:test';
import assert from 'node:assert/strict';
import {whisperSize,callout} from './local/engine.mjs';
import {voiceGate} from './local/vad.mjs';

test('Medium defaults and intentional speech model overrides',()=>{
 assert.equal(whisperSize({}),'medium');
 for(const size of ['tiny','base','small','medium'])assert.equal(whisperSize({MISFIT_WHISPER_MODEL:size}),size);
 assert.throws(()=>whisperSize({MISFIT_WHISPER_MODEL:'unknown'}));
});
test('WoSB voice corrections preserve headings and apply only to English',()=>{
 assert.equal(callout('B.O.M. Light Foot, heavy shot 270','en'),'BOM. Litefoot, Heavy Shot 270');
 assert.equal(callout('BOMBER 270','en'),'BOMBER 270');
 assert.equal(callout('B O M 270','ko'),'B O M 270');
});
test('Silero requires consecutive frames and resets state and context between phrases',async()=>{
 const probabilities=[0.9,0.1,0.8,0.8,0.8];
 const calls=[];
 class Tensor {constructor(type,data,dims){Object.assign(this,{type,data,dims});}}
 const gate=voiceGate({Tensor},{async run({input,state,sr}){
  assert.equal(sr.data[0],16000n);
  assert.deepEqual(input.dims,[1,576]);
  calls.push([input.data[0],state.data[0]]);
  return {output:{data:[probabilities.shift()]},stateN:{data:[1]}};
 }});
 assert.equal(await gate(new Float32Array(1100).fill(1)),false);
 assert.equal(await gate(new Float32Array(1024).fill(1)),true);
 assert.equal(await gate(new Float32Array(1024),()=>true),false);
 assert.deepEqual(calls,[[0,0],[1,1],[1,1],[0,0],[1,1]]);
});

test('encoder optimization rejects an unfamiliar export',async()=>{
 const {speechEncoder}=await import('./local/medium.mjs');
 assert.throws(()=>speechEncoder(Buffer.from('unknown model')),/Unexpected Whisper Medium/);
});
