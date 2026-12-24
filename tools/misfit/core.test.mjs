import test from 'node:test';
import assert from 'node:assert/strict';
import {speakerRole,speakerSnapshot,plan,frame,rooms} from './core.mjs';

const member=(id,...roles)=>({id,displayName:id,user:{bot:false},roles:{cache:new Set(roles)}});
const permits=(...ids)=>({role:speakerRole,until:Date.now()+4000,channels:Object.fromEntries(ids.map(id=>[id,'vc']))});
const route=(members,prefs,viewers,tests=new Set())=>plan(members,prefs,viewers,tests,permits(...members.keys()),'vc');
function fixture(){
 const members=new Map([member('fc','fleet'),member('flank','flank'),member('silent','fleet'),member('a'),member('b'),member('c')].map(m=>[m.id,m]));
 const prefs=new Map([['fc',{speak:true}],['flank',{speak:true}],['silent',{speak:false}],['a',{speak:false,lang:'es',roles:['fleet','flank']}],['b',{speak:false,lang:'es',roles:['fleet']}],['c',{speak:false,lang:'ko',roles:[]}]]);
 return {members,prefs,viewers:new Set(['a','b','c'])};
}
test('two simultaneous speakers, two languages, one shared Spanish feed',()=>{
 const {members,prefs,viewers}=fixture(),jobs=route(members,prefs,viewers);
 assert.equal(jobs.size,4);assert.equal(jobs.get('fc/es').targets.size,2);
 assert(!jobs.has('silent/es'));
 const lines=new Map([...jobs.keys()].map((k,i)=>[k,{at:100+i,text:k}]));
 assert.deepEqual(frame(jobs,lines,'a',110),['flank   ·   flank/es','fc   ·   fc/es']);
 assert.deepEqual(frame(jobs,lines,'b',110),['flank   ·   flank/es','fc   ·   fc/es']);
 assert.equal(frame(jobs,lines,'c',110).length,2);
 assert.deepEqual(frame(jobs,lines,'c',7100),[]);
});
test('role change, consent withdrawal and viewer departure stop matching',()=>{
 const {members,prefs,viewers}=fixture();members.delete('c');members.get('fc').roles.cache.clear();prefs.get('flank').speak=false;
 assert.equal(plan(members,prefs,viewers,new Set(),permits('flank'),'vc').size,0);
});
test('restrict to allowlisted live channels and follow moves',()=>{
 const {members,viewers}=fixture(),a={type:2,members,id:'1'},b={...a,id:'2'};
 const guild={voiceStates:{cache:new Map([['a',{channel:a}],['b',{channel:b}]])}};
 assert.equal(rooms(guild,viewers,new Set(['1'])).size,1);
 assert.equal(rooms(guild,viewers,new Set(['1','2'])).size,2);
 guild.voiceStates.cache.get('a').channel=b;
 assert.equal(rooms(guild,viewers,new Set(['1'])).size,0);
});
test('100 listeners and 20 speakers share work across four languages',()=>{
 const members=new Map(),prefs=new Map(),ids=new Set();
 for(let i=0;i<120;i++){
  members.set(i,member(i,'fleet'));prefs.set(i,{lang:['en','es','ko','ru'][i%4],roles:['fleet'],speak:i>=100});if(i<100)ids.add(i);
 }
 const start=performance.now();
 for(let i=0;i<100;i++)assert.equal(route(members,prefs,ids).size,80);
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
 const jobs=route(members,prefs,viewers,new Set(['a']));
 assert.deepEqual([...jobs.get('a/es').targets.keys()],['a']);
 assert(!jobs.has('a/ko'));
 assert(!route(members,prefs,viewers).has('a/es'));
});
test('no Misfit account required for a human speaker, bots and exclusions stay out',()=>{
 const {members,prefs,viewers}=fixture();
 prefs.delete('fc');
 members.set('music',{...member('music','fleet'),user:{bot:true}});
 const jobs=route(members,prefs,viewers);
 assert(jobs.has('fc/es'));assert(!jobs.has('music/es'));assert(!jobs.has('silent/es'));
});

test('only current designated human speakers reach ordinary listeners',()=>{
 const {members,prefs,viewers}=fixture();
 members.get('fc').roles.cache.add(speakerRole);
 members.set('bot',{...member('bot',speakerRole),user:{bot:true}});
 prefs.delete('fc');prefs.get('b').lang='ru';
 const guild={roles:{cache:new Map([[speakerRole,{}]])},voiceStates:{cache:new Map([...members].map(([id,member])=>[id,{member,id,channelId:'vc'}]))}};
 const grants=speakerSnapshot(guild);
 assert.deepEqual(grants.channels,{fc:'vc'});
 const run=g=>plan(members,prefs,viewers,new Set(['a']),g,'vc');
 assert.deepEqual([...run(grants).values()].map(j=>[j.spoken,j.key]),[['en','fc/es'],['en','fc/ru'],['en','fc/ko']]);
 for(const bad of [null,{...grants,until:1},{...grants,role:'other'},{...grants,channels:{fc:'other'}}])assert.equal(run(bad).size,0);
 members.get('fc').roles.cache.clear();
 assert.equal(run(speakerSnapshot(guild)).size,0);
});
