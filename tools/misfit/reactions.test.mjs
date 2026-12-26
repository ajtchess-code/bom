import test from 'node:test';
import assert from 'node:assert/strict';
import {translateMessage,chooseLanguage} from './reactions.mjs';
function fixture(){
 const id='123456789012345678',guildId='g',posts=[],messages=[],menus=[],requests=[],keys=new Map();
 const db={async get(k){return keys.get(k);},async set(k,v){if(keys.has(k))return null;keys.set(k,v);return 'OK';},async del(k){keys.delete(k);},async eval(script,n,key,prior,next){if(key.includes(':pref:')){if((keys.get(key)??'')!==prior)return 0;keys.set(key,next);}return 1;}};
 const m={id:'900',channelId:id,content:'Fire',author:{bot:false},async fetch(){return m;},async reply(body){posts.push(body);return {delete:async()=>{}};}};
 const perms={has:()=>true};
 const i={guildId,user:{id:'1'},memberPermissions:perms,appPermissions:perms,channelId:id,channel:{isTextBased:()=>true,isThread:()=>false},targetMessage:m,editReply:body=>{messages.push(body.content);menus.push(body.components);}};
 const env={DISCORD_GUILD_ID:guildId,MISFIT_LOCAL_TOKEN:'secret',MISFIT_LOCAL_PORT:4167,REDIS_URL:'test'};
 const request=async(url,options)=>{requests.push({url,options});return Response.json({ko:'발사',es:'Fuego',en:'Fire',ru:'Огонь',fr:'Feu',de:'Feuer'});};
 function run(user,lang,changes={}){
  if(lang)keys.set('misfit:g:pref:'+user,JSON.stringify({lang}));
  return translateMessage({...i,user:{id:user},...changes},db,env,request);
 }
 function choose(user,lang,customId='misfit:lang:900'){
  return chooseLanguage({...i,user:{id:user},targetMessage:undefined,customId,values:[lang],
   channel:{...i.channel,messages:{fetch:async id=>{assert.equal(id,'900');return m;}}}},db,env,request);
 }
 return {run,choose,menus,m,env,requests,posts,messages,keys};
}
const thread={isTextBased:()=>true,isThread:()=>true,parentId:'222222222222222222'};
test('blocked channels and child threads deny before model use or quota',async()=>{
 const f=fixture();
 f.env.MISFIT_TEXT_BLOCKED_CHANNEL_IDS='111111111111111111, '+f.m.channelId+' ,';
 await f.run('1','ko');
 await f.run('2','ko',{channel:thread});
 f.env.MISFIT_TEXT_BLOCKED_CHANNEL_IDS=thread.parentId;
 await f.run('3','ko',{channel:thread});
 assert.equal(f.messages.length,3);
 assert(f.messages.every(v=>v.includes('unavailable in this channel')));
 assert.deepEqual([f.requests,f.posts],[[],[]]);
 assert.equal(f.keys.size,3);
 await f.run('4','ko');
 assert.equal(f.posts.length,1);
});
test('default includes open threads with thread send permission and ignores legacy allowlist',async()=>{
 const f=fixture();
 f.env.MISFIT_TEXT_CHANNEL_IDS='other';
 f.env.MISFIT_TEXT_BLOCKED_CHANNEL_IDS=' ';
 const perms={has:p=>p.includes('SendMessagesInThreads')&&!p.includes('SendMessages')};
 await f.run('1','ko',{channel:thread,memberPermissions:perms,appPermissions:perms});
 assert.equal(f.posts.length,1);
});
test('foreign guilds, DMs, bots, archived threads and disabled service never send text',async()=>{
 const f=fixture();
 for(const changes of [{guildId:'other'},{guildId:null},{channel:{...thread,archived:true}},{channel:{...thread,parentId:null}},
  {targetMessage:{...f.m,author:{bot:true}}},{targetMessage:{...f.m,channelId:'other'}}])await f.run('1','ko',changes);
 f.env.MISFIT_TEXT_ENABLED='0';
 await f.run('1','ko');
 assert.deepEqual([f.requests,f.posts],[[],[]]);
});
test('Apps Translate uses local language preferences and suppresses duplicate replies',async()=>{
 const f=fixture();
 await f.run('1','ko');await f.run('2','es');await f.run('3','ko');
 assert.equal(f.requests.length,2);
 assert.equal(f.requests[0].url,'http://127.0.0.1:4167/text');
 assert.equal(f.requests[0].options.body,'Fire');
 assert.equal(f.posts.length,2);
 assert.match(f.posts[0].content,/발사/);assert.match(f.posts[1].content,/Fuego/);
 assert.deepEqual(f.posts[0].allowedMentions,{parse:[],repliedUser:false});
 assert.doesNotMatch(JSON.stringify([...f.keys]),/Fire|Fuego/);
});
test('permission failures and edits get private feedback',async()=>{
 const f=fixture();
 await f.run('1','ko',{memberPermissions:{has:()=>false}});
 assert.equal(f.requests.length,0);
 f.m.fetch=async()=>({...f.m,content:'New'});
 await f.run('1','ko');assert.match(f.messages.at(-1),/changed/);
 assert.equal(f.posts.length,0);
});

test('translation works before any setup and the private reply switches language',async()=>{
 const f=fixture(),lang=()=>JSON.parse(f.keys.get('misfit:g:pref:7')).lang;
 await f.run('7',undefined,{locale:'es-419'});
 assert.match(f.posts[0].content,/Fuego/);
 const menu=f.menus.at(-1)[0].components[0];
 assert.deepEqual(menu.options.filter(o=>o.default).map(o=>o.value),['es']);
 assert.equal(menu.custom_id,'misfit:lang:900');
 await f.choose('7','ru');
 assert.equal(lang(),'ru');assert.match(f.posts[1].content,/Огонь/);
 assert.match(f.messages.at(-1),/Русский/);
 await f.choose('7','ru');assert.equal(f.posts.length,2);
 await f.choose('7','xx');await f.choose('7','ko','misfit:lang:nope');
 assert.equal(lang(),'ru');assert.equal(f.posts.length,2);
 const g=fixture();await g.run('8',undefined,{locale:'fr'});
 assert.match(g.posts[0].content,/Français/);
});
test('switching language keeps a saved voice exclusion',async()=>{
 const f=fixture();
 f.keys.set('misfit:g:pref:7',JSON.stringify({lang:'en',roles:[],speak:false,spoken:'ko'}));
 await f.choose('7','ko');
 assert.deepEqual(JSON.parse(f.keys.get('misfit:g:pref:7')),{lang:'ko',roles:[],speak:false,spoken:'ko'});
});
