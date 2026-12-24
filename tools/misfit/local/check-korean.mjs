// Explicit integration check using only public test sentences, never player data.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {detect} from 'tinyld';
import {loadRuntime,modelOptions} from './runtime.mjs';
import {koreanModel} from './korean.mjs';
import {router} from './translate.mjs';
import {render} from './battle.mjs';

const {library,runtime}=await loadRuntime();
library.env.cacheDir=join(process.cwd(),'data','misfit-models');
const korean=await koreanModel(library,modelOptions(runtime));
const translate=router(new Map([['en-ko',korean]]),()=>assert.fail('Dedicated Korean route fell back'));
const samples=[
 'Can you hear me now?',
 'We need to move before they see us.',
 'I will be there in five minutes.',
 'If they come closer, do not leave until I tell you.'
];
for(const line of samples){
 const start=performance.now();
 const result=await render(line,'ko',translate,detect,()=>false);
 console.log(runtime,Math.round(performance.now()-start)+' ms',line,result);
 assert.match(result,/\p{Script=Hangul}/u);
 assert(!result.includes('⚠'));
 if(line===samples[0])assert.equal(result,'내 말 들려?');
}
