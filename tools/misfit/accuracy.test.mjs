import test from 'node:test';
import assert from 'node:assert/strict';
import {languagePrefix} from './local/engine.mjs';
import {callout,orders,render,sourceOf} from './local/battle.mjs';
import {plan,frame} from './core.mjs';
import {downsample,speech} from './speech.mjs';

test('every full battle call maps in all four languages without a model call',async()=>{
 const langs=['en','es','ko','ru'];
 for(const row of orders)for(const line of row)for(const [i,target] of langs.entries()){
  assert.equal(await render(line+'!',target,assert.fail,assert.fail,()=>false),row[i]+'!');
 }
 assert.equal(callout("DON’T FIRE!",'es'),'No disparen!');
 assert.equal(callout('Огонь!','ko'),'발사!');
 assert.equal(callout('Do not open fire until I say so.','es'),undefined);
 assert.equal(callout('Fire?','ru'),undefined);
});
test('English and Spanish commands in one message keep the direction and the negative',async()=>{
 const output=await render('Hold fire. Giren a la derecha!','ru',assert.fail,()=> 'en',()=>false);
 assert.equal(output,'Прекратить огонь. Поворот направо!');
});
test('translated sentences protect mentions, code, URLs and call out changed numbers',async()=>{
 const seen=[];
 const translate=async s=>{seen.push(s);return [{translation_text:s.includes('275')?'Rumbo 75':'Miren'}];};
 const output=await render('Heading 275. Look <@12345> `BOM` https://example.org/x','es',translate,()=> 'en',()=>false);
 assert.match(output,/⚠ Heading 275/);
 assert.match(output,/<@12345> `BOM` https:\/\/example.org\/x/);
 assert(!seen.some(s=>s.includes('12345')||s.includes('example.org')));
 assert.equal(sourceOf('Turn left, Игорь',()=> 'en'),'en');
});
test('spoken language comes from speaker only and auto considers supported languages only',()=>{
 const members=new Map([['a',{id:'a',user:{bot:false}}],['b',{id:'b',user:{bot:false}}]]);
 const prefs=new Map([['a',{spoken:'ko',lang:'es',roles:[]}],['b',{lang:'ru',spoken:'en',roles:[]}]]);
 const job=plan(members,prefs,new Set(['b'])).get('a/ru');
 assert.equal(job.spoken,'ko');assert.equal(job.lang,'ru');
 const config={lang_to_id:{'<|de|>':1,'<|ko|>':2,'<|en|>':3}};
 for(const [hint,expected] of [['ko',2],['auto',3]]){
  const data=Float32Array.from([0,100,1,3]);
  languagePrefix(config,hint==='auto'?undefined:hint).force([[0]],{data});
  assert.equal(data.indexOf(0),expected);
 }
});
test('long orders keep the leading negation without crowding out simultaneous speakers',()=>{
 const jobs=new Map(),lines=new Map();
 for(let i=0;i<4;i++){
  jobs.set(i,{key:i,speaker:{displayName:'FC'+i},targets:new Map([['a',i]])});
  lines.set(i,{at:100,text:"Do not fire until "+'the entire line '.repeat(10)+'is ready.'});
 }
 const rows=frame(jobs,lines,'a',110);
 assert.equal(rows.length,4);
 rows.forEach((row,i)=>assert.match(row,new RegExp('^FC'+i+'.*Do not fire')));
 assert.equal(frame(new Map([[0,jobs.get(0)]]),lines,'a',110).length,4);
});
test('resampling passes speech frequencies and attenuates out-of-band interference',()=>{
 const signal=hz=>{
  const input=Buffer.alloc(9600);
  for(let i=0;i<4800;i++)input.writeInt16LE(Math.round(Math.sin(2*Math.PI*hz*i/48000)*12000),i*2);
  const output=downsample([input]);let peak=0;
  for(let i=100;i<output.length-100;i+=2)peak=Math.max(peak,Math.abs(output.readInt16LE(i)));
  return peak;
 };
 assert(signal(1500)>11500);assert(signal(12000)<100);
});
test('speech requests end on a pause and include the speaker language',async t=>{
 process.env.MISFIT_LOCAL_TOKEN='test';process.env.MISFIT_LOCAL_PORT='4167';
 t.after(()=>{delete process.env.MISFIT_LOCAL_TOKEN;delete process.env.MISFIT_LOCAL_PORT;});
 const calls=[];
 const stream=speech('ko',()=>{},assert.fail,async(url,opts)=>{calls.push(opts);return Response.json({ko:'발사'});},'en');
 for(let i=0;i<80;i++)stream.send(Buffer.alloc(1920,3));
 for(let i=0;i<6;i++)stream.send(Buffer.alloc(1920));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls.length,1);
 assert.equal(calls[0].headers['X-Spoken-Language'],'en');
 assert.equal(calls[0].body.length,86*640);stream.stop();
});
