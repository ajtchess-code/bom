import test from 'node:test';
import assert from 'node:assert/strict';
import {plan,frame,rooms,tokens} from './core.mjs';
import {speech} from './speech.mjs';
const member=(id,...roles)=>({id,displayName:id,user:{bot:false},roles:{cache:new Set(roles)}});
function fixture(){
 const members=new Map([member('fc','fleet'),member('flank','flank'),member('silent','fleet'),member('a'),member('b'),member('c')].map(m=>[m.id,m]));
 const prefs=new Map([['fc',{speak:true}],['flank',{speak:true}],['silent',{speak:false}],['a',{lang:'es',roles:['fleet','flank']}],['b',{lang:'es',roles:['fleet']}],['c',{lang:'ko',roles:[]}]]);
 return {members,prefs,viewers:new Set(['a','b','c'])};
}
test('two simultaneous speakers, two languages, one shared Spanish feed',()=>{
 const {members,prefs,viewers}=fixture(),jobs=plan(members,prefs,viewers);
 assert.equal(jobs.size,4);assert.equal(jobs.get('fc/es').targets.size,2);
 assert(!jobs.has('silent/es'));
 const lines=new Map([...jobs.keys()].map((k,i)=>[k,{at:100+i,text:k}]));
 assert.deepEqual(frame(jobs,lines,'a',110),['fc   ·   fc/es','flank   ·   flank/es']);
 assert.deepEqual(frame(jobs,lines,'b',110),['fc   ·   fc/es']);
 assert.equal(frame(jobs,lines,'c',110).length,2);
 assert.deepEqual(frame(jobs,lines,'c',7100),[]);
});
test('role change, consent withdrawal and viewer departure stop matching',()=>{
 const {members,prefs,viewers}=fixture();members.delete('c');members.get('fc').roles.cache.clear();prefs.get('flank').speak=false;
 assert.equal(plan(members,prefs,viewers).size,0);
});
test('restrict to allowlisted live channels and follow moves',()=>{
 const {members,viewers}=fixture(),a={type:2,members,id:'1'},b={...a,id:'2'};
 const guild={voiceStates:{cache:new Map([['a',{channel:a}],['b',{channel:b}]])}};
 assert.equal(rooms(guild,viewers,new Set(['1'])).size,1);
 assert.equal(rooms(guild,viewers,new Set(['1','2'])).size,2);
 guild.voiceStates.cache.get('a').channel=b;
 assert.equal(rooms(guild,viewers,new Set(['1'])).size,0);
});
test('interim tokens replace earlier guesses and translated text stays separate',()=>{
 const s={final:''};const t=(text,is_final=false)=>({text,is_final,translation_status:'translation'});
 assert.equal(tokens(s,[{text:'Turn',language:'en'},t('Gira',true),t(' a')],'es'),'Gira a');
 assert.equal(tokens(s,[t(' ya',true),t('<end>')],'es'),'Gira ya');
 assert.equal(tokens({final:''},[{text:'Aquí',language:'es',translation_status:'none'}],'es'),'Aquí');
});
test('interleaved sockets buffer independently and flush on silence',()=>{
 const sockets=[];
 class Fake{constructor(){sockets.push(this);this.readyState=0;this.sent=[];this.bufferedAmount=0;}
 send(b){this.sent.push(b);}close(){this.readyState=3;}open(){this.readyState=1;this.onopen();}
 emit(text){this.onmessage({data:JSON.stringify({tokens:[{text,translation_status:'translation'}]})});}}
 const out=[];const a=speech('es',t=>out.push('a '+t),assert.fail,Fake),b=speech('ko',t=>out.push('b '+t),assert.fail,Fake);
 a.send(Buffer.from([1]));b.send(Buffer.from([2]));a.finish();sockets[1].open();sockets[0].open();
 assert.equal(sockets[0].sent[1][0],1);assert.equal(sockets[1].sent[1][0],2);assert.equal(sockets[0].sent[2],'');
 sockets[1].emit('우현');sockets[0].emit('babor');a.stop();b.stop();sockets[1].emit('late');
 assert.deepEqual(out,['b 우현','a babor']);
});
test('100 listeners and 20 speakers share work across four languages',()=>{
 const members=new Map(),prefs=new Map(),ids=new Set();
 for(let i=0;i<120;i++){
  members.set(i,member(i,'fleet'));prefs.set(i,{lang:['en','es','ko','pt'][i%4],roles:['fleet'],speak:i>=100});if(i<100)ids.add(i);
 }
 const start=performance.now();
 for(let i=0;i<100;i++)assert.equal(plan(members,prefs,ids).size,80);
 console.log('Mean routing ms:',(performance.now()-start)/100);
});
test('default discovery follows listeners, merges rooms and drops disconnected users without channel configuration',()=>{
 const first={type:2,id:'11',members:new Set(['a','b'])};
 const next={type:2,id:'12',members:new Set(['a'])};
 const cache=new Map([['a',{channel:first}],['b',{channel:first}],['other',{channel:next}]]);
 const guild={voiceStates:{cache}};
 const active=['a','b'];
 assert.deepEqual(rooms(guild,active),new Map([['11',new Set(active)]]));
 cache.get('a').channel=next;
 first.members.delete('a');
 assert.deepEqual(rooms(guild,active,new Set()),new Map([['12',new Set(['a'])],['11',new Set(['b'])]]));
 cache.delete('b');
 assert.deepEqual([...rooms(guild,active).keys()],['12']);
 cache.delete('a');
 assert.equal(rooms(guild,active).size,0);
});
test('automatic mode ignores stages, missing members and absent voice states',()=>{
 const c={type:13,id:'stage',members:new Set(['a'])};
 const guild={voiceStates:{cache:new Map([['a',{channel:c}],['b',{channel:{...c,type:2}}]])}};
 assert.equal(rooms(guild,['a','b','c'],new Set()).size,0);
});
test('a temporary solo test cannot grant voice sharing to other listeners',()=>{
 const {members,prefs,viewers}=fixture();
 const jobs=plan(members,prefs,viewers,new Set(['a']));
 assert.deepEqual([...jobs.get('a/es').targets.keys()],['a']);
 assert(!jobs.has('a/ko'));
 assert(!plan(members,prefs,viewers).has('a/es'));
});
test('speech authentication happens at the handshake, without a key in the audio configuration',()=>{
 let socket;
 class WS{
  constructor(url,options){socket=this;this.options=options;}
  send(v){this.config=JSON.parse(v);}
  close(){}
 }
 const prev=process.env.SONIOX_API_KEY;
 try{
  process.env.SONIOX_API_KEY='test-token';
  const stream=speech('es',()=>{},assert.fail,WS);
  socket.onopen();
  assert.equal(socket.options.headers.Authorization,'Bearer test-token');
  assert.equal(socket.options.followRedirects,false);
  assert(!('api_key' in socket.config));
  stream.stop();
 }finally{if(prev===undefined)delete process.env.SONIOX_API_KEY;else process.env.SONIOX_API_KEY=prev;}
});
