import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareMisfit} from './prepare.mjs';
test('local preparation works without provider keys, only installing once when dependencies are missing',()=>{
 const calls=[];
 const env={DISCORD_TOKEN:'private',PATH:'/usr/bin'};
 const run=(cmd,args,opts)=>{calls.push(args);assert.equal(opts.env.SONIOX_API_KEY,undefined);assert.equal(opts.env.DISCORD_TOKEN,undefined);return {status:calls.length===1?1:0};};
 assert.equal(prepareMisfit('/host',env,run),true);
 assert.equal(calls.length,3);assert.equal(calls[1][0],'install');
 
 assert.equal(prepareMisfit('/host',env,run),true);
 assert.equal(calls.length,4);
});
test('explicit off skip installation, failed npm is isolated',()=>{

 assert.equal(prepareMisfit('/host',{MISFIT_ENABLED:'0'},assert.fail),false);
 assert.equal(prepareMisfit('/host',{},()=>({status:1})),false);
});
