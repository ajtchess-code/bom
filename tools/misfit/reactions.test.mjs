import test from 'node:test';
import assert from 'node:assert/strict';
import {installReactions} from './reactions.mjs';

function fixture(overrides={}){
 const id='123456789012345678',guild='g',requests=[],removed=[],posts=[],keys=new Map();
 let react;
 const db={
  async get(k){return keys.get(k);},
  async set(k,v,...opts){if(opts.includes('NX')&&keys.has(k))return null;keys.set(k,v);return 'OK';},
  async eval(){return overrides.quota??1;}
 };
 const client={user:{id:'controller'},on(name,fn){assert.equal(name,'messageReactionAdd');react=fn;}};
 const env={DISCORD_GUILD_ID:guild,REDIS_URL:'test',MISFIT_TEXT_TIER:'F0',MISFIT_AZURE_TRANSLATOR_KEY:'test',
  MISFIT_TEXT_CHANNEL_IDS:id,...overrides.env};
 installReactions(client,db,env,async(url,opts)=>{
  requests.push({url,opts});return {ok:true,json:async()=>[{translations:[{text:'@everyone Fire!'}]}]};
 });
 const m={guildId:guild,channelId:id,channel:{type:0,permissionsFor:()=>({has:()=>true})},id:'m',content:'Disparen',author:{bot:false},
  async fetch(){return overrides.latest||m;},async reply(data){posts.push(data);return {async delete(){}};}};
 function run(user,lang,changes={},emoji='🌐'){
  if(lang)keys.set('misfit:g:pref:'+user,JSON.stringify({lang}));
  return react({message:{...m,...changes},emoji:{name:emoji},users:{async remove(u){removed.push(u);}}},{id:user,bot:false});
 }
 return {react,run,m,requests,removed,posts,keys};
}

test('disabled without an explicit channel list, F0 acknowledgement and key',()=>{
 for(const env of [{MISFIT_TEXT_CHANNEL_IDS:''},{MISFIT_TEXT_TIER:'S1'},{MISFIT_AZURE_TRANSLATOR_KEY:''}]){
  assert.equal(fixture({env}).react,undefined);
 }
});
test('unapproved channels, threads, other guilds and unrelated emoji are untouched',async()=>{
 const f=fixture();
 await f.run('1','en',{channelId:'other'});
 await f.run('1','en',{guildId:'other'});
 await f.run('1','en',{channel:{type:11}});
 await f.run('1','en',{},'✅');
 assert.deepEqual([f.removed,f.requests,f.posts],[[],[],[]]);
});
test('each requester gets the saved language on the same message with no pings or text persistence',async()=>{
 const f=fixture();
 await f.run('1','ko',{partial:true});
 await f.run('2','ru');
 await f.run('3','ko');
 assert.deepEqual(f.removed,['1','2','3']);
 assert.equal(f.requests.length,2);
 assert.match(f.requests[0].url,/to=ko$/);assert.match(f.requests[1].url,/to=ru$/);
 assert.deepEqual(JSON.parse(f.requests[0].opts.body),[{Text:'Disparen'}]);
 assert.equal(f.posts.length,2);
 assert.deepEqual(f.posts[0].allowedMentions,{parse:[],repliedUser:false});
 assert.doesNotMatch(JSON.stringify([...f.keys]),/Disparen|Fire!/);
});
test('no translation for bots, missing preferences or exhausted budget',async()=>{
 const f=fixture({quota:0});
 await f.run('1','en',{author:{bot:true}});
 await f.run('2',null);
 await f.run('3','zh');
 assert.deepEqual(f.removed,['1','2','3']);assert.equal(f.requests.length,0);
 assert.match(f.posts[0].content,/Misfit Companion/);
});
test('edits during translation discard stale replies and still clean up the reaction',async()=>{
 const f=fixture({latest:{content:'changed'}});
 await f.run('1','en');
 assert.equal(f.requests.length,1);assert.equal(f.posts.length,0);assert.deepEqual(f.removed,['1']);
});
