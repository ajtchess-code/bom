import test from 'node:test';
import assert from 'node:assert/strict';
import {languagePrefix} from './local/engine.mjs';
import {render,sourceOf,numbersMatch} from './local/battle.mjs';
import {plan,frame,spokenBy} from './core.mjs';
import {tokenLimit} from './local/english.mjs';
import {downsample,speech} from './speech.mjs';

test('ordinary short commands use the model without preset translations',async()=>{
 const model=async line=>[{translation_text:'model '+line}];
 assert.equal(await render('Hold fire','es',model,()=> 'en',()=>false),'model Hold fire');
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
 const job=plan(members,prefs,new Set(['b']),new Set(),{role:'1585400457042591755',until:Date.now()+4000,channels:{a:'vc'}},'vc').get('a/ru');
 assert.equal(job.spoken,'ko');assert.equal(job.lang,'ru');
 const config={lang_to_id:{'<|it|>':1,'<|ko|>':2,'<|en|>':3}};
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
 await settle();
 assert.equal(calls.length,0,'a brief hesitation must not split a sentence');
 for(let i=0;i<6;i++)stream.send(Buffer.alloc(1920));
 await settle();
 assert.equal(calls.length,1);
 assert.equal(calls[0].headers['X-Spoken-Language'],'en');
 assert.equal(calls[0].body.length,92*640);stream.stop();
});

import {router,usable} from './local/translate.mjs';
const settle=()=>new Promise(resolve=>setTimeout(resolve,20));
test('English clauses stay together for conversational Korean in speech and text',async()=>{
 const source='If they come closer, do not leave until I tell you.';
 const seen=[];
 const route=router(new Map([['en-ko',async text=>{
  seen.push(text);return '그들이 가까이 오면, 내가 말해 줄 때까지 떠나지 마라.';
 }]]),async()=>[{translation_text:'fallback'}]);
 for(const spoken of [undefined,'en']){
  const result=await render(source,'ko',route,()=> 'en',()=>false,spoken);
  assert.match(result,/때까지/);
 }
 assert.deepEqual(seen,[source,source]);
 for(const [src_lang,tgt_lang] of [['en','es'],['en','ru'],['ru','ko'],['ko','en']]){
  assert.equal((await route(source,{src_lang,tgt_lang}))[0].translation_text,'fallback');
 }
 assert.equal(seen.length,2);
});
test('Korean fallback handles unusable output and keeps numeric safeguards',async()=>{
 const fallback=async()=>[{translation_text:'다시 해봐.'}];
 for(const invalid of [async()=>'',async()=>'Hi',async()=>{throw Error('test');}]){
  assert.equal(await render('Try again.','ko',router(new Map([['en-ko',invalid]]),fallback),()=> 'en',()=>false),'다시 해봐.');
 }
 assert(numbersMatch('I will be there in five minutes.','5분 후에 올게','en'));
 assert(!numbersMatch('I will be there in five minutes.','3분 후에 올게','en'));
 assert(!numbersMatch('Turn 275 in five minutes','5분 후 75','en'));
 assert(numbersMatch('5분 후에 갈게','I will go in five minutes.','ko'));
 assert(!numbersMatch('5분 후에 갈게','I will go in three minutes.','ko'));
 assert(!numbersMatch('곧 갈게','I will go in 5 minutes.','ko'));
});
test('continuous speech splits at the latest gap without dropping trailing words',async t=>{
 process.env.MISFIT_LOCAL_TOKEN='test';process.env.MISFIT_LOCAL_PORT='4167';
 t.after(()=>{delete process.env.MISFIT_LOCAL_TOKEN;delete process.env.MISFIT_LOCAL_PORT;});
 const batches=[];
 const stream=speech('ko',()=>{},assert.fail,async(url,opts)=>{
  batches.push(opts.body.length/640);return Response.json({ko:'좋아'});
 },'en');
 for(let i=0;i<150;i++)stream.send(Buffer.alloc(1920,i>=110&&i<115?0:3));
 stream.finish();
 await settle();
 assert.deepEqual(batches,[115,35]);
});

test('every language pair uses the quick models, through English when there is no direct one',async()=>{
 const seen=[];
 const say=(key,line)=>[key,async text=>{seen.push(key+':'+text);return line;}];
 const direct=new Map([say('ko-en','Turn left'),say('en-ru','Поверни налево'),say('en-es','Gira'),say('ru-en','Hold')]);
 const route=router(direct,assert.fail);
 const ask=async(src_lang,tgt_lang,text)=>(await route(text,{src_lang,tgt_lang,max_new_tokens:40}))[0].translation_text;
 assert.equal(await ask('ko','en','왼쪽'),'Turn left');
 assert.deepEqual(seen.splice(0),['ko-en:왼쪽']);
 assert.equal(await ask('ko','ru','왼쪽'),'Поверни налево');
 assert.deepEqual(seen,['ko-en:왼쪽','en-ru:Turn left']);
});
test('missing pairs, wrong alphabets, loops and crashes reach the multilingual model',async()=>{
 let general=0;
 const slow=async()=>{general++;return [{translation_text:'медленно'}];};
 const opts={src_lang:'en',tgt_lang:'ru',max_new_tokens:40};
 for(const line of ['','Hold fire','огонь '.repeat(60)]){
  assert.equal((await router(new Map([['en-ru',async()=>line]]),slow)('Hold fire',opts))[0].translation_text,'медленно');
 }
 assert(usable('Огонь!','Fire!','ru'));
 const direct=new Map([['en-ru',async()=>{throw Error('session');}]]);
 const route=router(direct,slow);
 await route('Fire',opts);await route('Fire',opts);
 assert.equal(general,5);assert.equal(direct.size,0);
});
test('a finished sentence is sent when Discord goes silent, once for every language',async t=>{
 process.env.MISFIT_LOCAL_TOKEN='test';process.env.MISFIT_LOCAL_PORT='4167';
 t.after(()=>{delete process.env.MISFIT_LOCAL_TOKEN;delete process.env.MISFIT_LOCAL_PORT;});
 // A clock that the test moves itself: on a busy machine the real one is late.
 const tick=async ms=>{for(let i=0;i<ms;i++){t.mock.timers.tick(1);await new Promise(resolve=>setImmediate(resolve));}};
 t.mock.timers.enable({apis:['setTimeout','Date'],now:1_000_000});
 const calls=[],send=async(url,opts)=>{calls.push({at:Date.now(),opts});return Response.json({ko:'가자',es:'Vamos'});};
 const streams=['ko','es'].map(lang=>speech(lang,()=>{},assert.fail,send,'en'));
 const both=packet=>{for(const s of streams)s.send(packet);};
 for(let i=0;i<45;i++)both(Buffer.alloc(1920,3));
 // The five silent frames that end a Discord transmission, then nothing.
 for(let i=0;i<5;i++)both(Buffer.alloc(1920));
 const start=Date.now();
 await tick(300);
 assert.equal(calls.length,1);
 assert(calls[0].at-start>=135&&calls[0].at-start<260,'sent after '+(calls[0].at-start)+' ms');
 assert.equal(calls[0].opts.headers['X-Languages'],'ko,es');
 // A pause shorter than the limit keeps the sentence whole.
 for(let i=0;i<45;i++)both(Buffer.alloc(1920,3));
 await tick(120);
 both(Buffer.alloc(1920,3));await tick(20);
 assert.equal(calls.length,1);
 for(const s of streams)s.stop();
});
test('recognition chooses between English and the language a speaker reads',()=>{
 for(const [pref,expected] of [[undefined,'en'],[{lang:'en'},'en'],[{lang:'ko'},'en,ko'],[{lang:'ko',spoken:'ko'},'ko'],[{lang:'en',spoken:'auto'},'auto']]){
  assert.equal(spokenBy(pref),expected);
 }
 const config={lang_to_id:{'<|ru|>':1,'<|ko|>':2,'<|en|>':3}},data=Float32Array.from([0,100,5,3]);
 languagePrefix(config,['en','ko']).force([[0]],{data});
 assert.equal(data.indexOf(0),2);
});
test('phrases that hit the English model token limit are left to Whisper',()=>{
 assert(tokenLimit(3200)>=5);assert(tokenLimit(48000)>=18&&tokenLimit(48000)<40);
});

test('a short line follows the language of the whole message', async () => {
 const asked=[],model=async(text,{src_lang})=>{asked.push(src_lang);return [{translation_text:'x '+text}];};
 // Three English words that the detector takes for French.
 const detect=text=>text.trim()==='Kill the mortar.'?'fr':'en';
 await render('Kill the mortar. Then all ships attack the fort together.','es',model,detect,()=>false);
 assert.deepEqual([...new Set(asked)],['en']);
 // Another alphabet is never in doubt.
 asked.length=0;await render('안녕하세요 여러분. All ships attack the fort together now please.','es',model,()=>'en',()=>false);
 assert.ok(asked.includes('ko'));
});
