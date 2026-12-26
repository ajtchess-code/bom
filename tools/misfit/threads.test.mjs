import test from 'node:test';
import assert from 'node:assert/strict';
import {installChannelThreads,translateText,chunks,threadChannels} from './channel-threads.mjs';
import {names,mask,unmask} from './local/glossary.mjs';
import {render,sourceOf,numbersMatch,chineseNumbers} from './local/battle.mjs';
import {localize} from './pb-language.mjs';

test('ship and port names follow the game in every direction',async()=>{
 assert.deepEqual(names('Sail to Thermopylae with the Black Prince','en','ru').map(n=>n.name),['Фермопилы',names('Black Prince','en','ru')[0].name]);
 assert.deepEqual(names('I saw a leopard on a diana','en','ko'),[]);
 assert.equal(names('Фермопилы сегодня','ru','en')[0].name,'Thermopylae');
 const text='Attack Aruba then Bridgetown',found=names(text,'en','ru');
 assert.equal(mask(text,found),'Attack XQ1 then XZ2');
 assert.equal(unmask('Атакуйте XQ1, затем XZ2',found),'Атакуйте Аруба, затем Бриджтаун');
 assert.equal(unmask('Атакуйте XQ1, затем',found),'');
 const calls=[];
 const good=async line=>{calls.push(line);return [{translation_text:line.replace('Attack','Атакуйте').replace('at','в')}];};
 assert.equal(await render('Attack Aruba at 9',"ru",good,()=>'en',()=>false,'en'),'Атакуйте Аруба в 9');
 assert.deepEqual(calls,['Attack XQ1 at 9']);
 // A model that drops the code is asked again with the plain sentence.
 const bad=async line=>[{translation_text:/X[QZ]/.test(line)?'Атакуйте':'Атакуйте Арубу'}];
 assert.equal(await render('Attack Aruba','ru',bad,()=>'en',()=>false,'en'),'Атакуйте Арубу');
 assert.equal(await render('Thermopylae!','ru',()=>assert.fail('no model needed'),()=>'en',()=>false,'en'),'Фермопилы');
});
test('Chinese is recognized and its numbers are compared',()=>{
 assert.equal(sourceOf('进攻阿鲁巴',()=>null),'zh');assert.equal(sourceOf('항구전 9시',()=>null),'ko');
 assert.equal(chineseNumbers('二十五艘船和两千门炮'),'25艘船和2000门炮');
 assert(numbersMatch('Send 3 ships','派三艘船','en','zh'));assert(numbersMatch('Turn left together','一起左转','en','zh'));
 assert(!numbersMatch('Send 3 ships','派五艘船','en','zh'));
 assert(numbersMatch('派三艘船','Send 3 ships','zh','en'));assert(!numbersMatch('派3艘船','Send 5 ships','zh','en'));
 assert(numbersMatch('派三艘船','Send three ships','zh','en'));
});
test('Chinese port battle panels keep names and controls',()=>{
 const copy=localize({content:'## Battle of Aruba — Signups',components:[{type:2,label:'Sign up',custom_id:'pb:form:1'}]},'zh');
 assert.match(copy.content,/Aruba/);assert.match(copy.content,/报名/);assert.equal(copy.components[0].custom_id,'zh|pb:form:1');
});
const upper=async(text,lang)=>text.split(/(\*\*|<[^>]+>|https?:\S+)/).map(p=>/^(\*\*|<|http)/.test(p)?p:p.replace(/\p{L}+/gu,lang)).join('');
test('formatting, code, links and mentions survive translation',async()=>{
 const text='## Big news\n\n- **Fleet up** tonight\n> quoted words\n**all bold**\n```\nleave this\n```\nhttps://example.com\n<@123>';
 assert.equal(await translateText(text,'ko',upper),'## ko ko\n\n- **ko ko** ko\n> ko ko\n**ko ko**\n```\nleave this\n```\nhttps://example.com\n<@123>');
 assert.equal(await translateText('**a** b','ko',async()=>'x** y'),'x y');
 assert(chunks('word '.repeat(900)).every(c=>c.length<=2000));
});
test('only the listed channels are used',()=>{
 assert.deepEqual([...threadChannels({})],['1567263533140287519','1279461757781413988']);
 assert.equal(threadChannels({MISFIT_THREAD_CHANNEL_IDS:''}).size,0);
});
function fixture({fail=0,env={},store=new Map(),opened=new Map()}={}){
 const handlers={},posts=new Map();let next=0,threads=0,deleted=0,down=fail;
 const thread={ownerId:'1',isThread:()=>true,send:async b=>{const id='t'+ ++next;const m={id,...b,edit:async v=>{Object.assign(m,v);return m;}};posts.set(id,m);return m;},
  messages:{fetch:async id=>posts.get(id),delete:async id=>posts.delete(id)},delete:async()=>{deleted++;}};
 const client={user:{id:'1'},channels:{fetch:async id=>opened.get(id)??null},on:(name,run)=>{handlers[name]=run;}};
 const redis={get:async k=>store.get(k)??null,set:async(k,v)=>store.set(k,v)};
 const request=async(url,o)=>{if(down-->0)return {ok:false};const lang=o.headers['X-Languages'];return {ok:true,json:async()=>({[lang]:lang==='en'?o.body:'['+lang+'] '+o.body})};};
 const service=installChannelThreads(client,redis,'9',{env:{MISFIT_LOCAL_TOKEN:'t',MISFIT_LOCAL_PORT:'1',MISFIT_THREAD_CHANNEL_IDS:'100000000000000001',...env},request,wait:async()=>{}});
 const message=o=>({id:'77',guildId:'9',channelId:'100000000000000001',author:{id:'5',bot:false},content:'Hello crew',embeds:[],components:[],async startThread(){threads++;opened.set(this.id,thread);return thread;},...o});
 return {handlers,posts,service,message,get threads(){return threads;},get deleted(){return deleted;}};
}
test('a message gets one thread with every other language, and edits update it',async()=>{
 const f=fixture({fail:2}),m=f.message();
 f.handlers.messageCreate(m);await f.service.idle();
 assert.equal(f.threads,1);
 assert.deepEqual([...f.posts.values()].map(p=>p.content),['**한국어**\n[ko] Hello crew','**Русский**\n[ru] Hello crew','**Español**\n[es] Hello crew','**中文**\n[zh] Hello crew','**Français**\n[fr] Hello crew','**Deutsch**\n[de] Hello crew']);
 assert([...f.posts.values()].every(p=>p.allowedMentions.parse.length===0));
 f.handlers.messageUpdate(m,f.message({content:'New plan'}));await new Promise(r=>setTimeout(r,5));await f.service.idle();
 assert.equal(f.posts.size,6);assert.match(f.posts.get('t1').content,/New plan/);
 f.handlers.messageDelete(m);await new Promise(r=>setTimeout(r,5));assert.equal(f.deleted,1);
});
test('bot announcements are copied with their cards, while other channels, threads and controls are ignored',async()=>{
 const f=fixture();
 f.handlers.messageCreate(f.message({channelId:'2'}));
 f.handlers.messageCreate(f.message({content:'',embeds:[]}));
 f.handlers.messageCreate(f.message({author:{id:'1',bot:true},components:[{}]}));
 f.handlers.messageCreate(f.message({content:'https://example.com <@5>'}));
 await f.service.idle();assert.equal(f.threads,0);assert.equal(f.posts.size,0);
 f.handlers.messageCreate(f.message({id:'78',author:{id:'6',bot:true},content:'',embeds:[{type:'rich',title:'Patch',description:'New ship',color:5,fields:[{name:'Speed',value:'10'}]}]}));
 await f.service.idle();
 const card=f.posts.get('t1').embeds[0];
 assert.equal(card.title,'[ko] Patch');assert.equal(card.color,5);assert.equal(card.fields[0].name,'[ko] Speed');assert.equal(card.fields[0].value,'10');
});

test('multipart news uses one thread and keeps each part editable across restarts',async()=>{
 const store=new Map(),opened=new Map(),f=fixture({store,opened});
 const a=f.message({channel:{type:5},createdTimestamp:1000}),b=f.message({id:'78',channel:{type:5},createdTimestamp:9000,content:'Meet at Aruba'});
 f.handlers.messageCreate(a);f.handlers.messageCreate(b);
 await f.service.idle();
 assert.equal(f.threads,1);
 assert.equal(f.posts.size,12);
 assert.equal([...f.posts.values()].filter(p=>p.content.includes('Meet at Aruba')).length,6);
 assert.ok(!JSON.stringify([...store]).includes('Aruba'));
 const restarted=fixture({store,opened});
 restarted.handlers.messageUpdate(b,{...b,content:'Meet at Laguna'});
 await restarted.service.idle();
 assert.equal(restarted.threads,0);
 assert.equal(f.posts.size,12);
 assert.equal([...f.posts.values()].filter(p=>p.content.includes('Laguna')).length,6);
 restarted.handlers.messageDelete(a);await restarted.service.idle();
 assert.equal(f.deleted,0);assert.equal(f.posts.size,6);
 assert.ok([...f.posts.values()].every(p=>p.content.includes('Laguna')));
 restarted.handlers.messageDelete(b);await restarted.service.idle();
 assert.equal(f.deleted,1);
});
test('news grouping isolates authors, time gaps, new headings and ordinary short posts',async()=>{
 for(const [first,second,count,env] of [
  [{},{},2],
  [{channel:{name:'bom-news'}},{channel:{name:'bom-news'}},1],
  [{},{},1,{MISFIT_NEWS_CHANNEL_IDS:'100000000000000001'}],
  [{content:'A'.repeat(1980)},{},1],
  [{content:'Part 1/2 fleet'},{content:'Part 2/2 instructions'},1],
  [{},{channel:{type:5},author:{id:'6'}},2],
  [{},{channel:{type:5},createdTimestamp:47000},2],
  [{},{channel:{type:5},content:'# New announcement'},2],
  [{},{channel:{type:5},reference:{messageId:'other'}},2],
  [{},{channel:{type:5}},2,{MISFIT_NEWS_WINDOW_SECONDS:'0'}],
  [{webhookId:'a'},{channel:{type:5},webhookId:'b'},2],
 ]){
  const f=fixture({env});
  f.handlers.messageCreate(f.message({createdTimestamp:1000,...first}));
  f.handlers.messageCreate(f.message({id:'78',createdTimestamp:2000,...second}));
  await f.service.idle();
  assert.equal(f.threads,count,JSON.stringify(second));
 }
});
test('a later part is still translated when the first part was deleted at once',async()=>{
 const f=fixture({}),gone=Object.assign(new Error('Unknown Message'),{code:10008});
 const channel={type:5,messages:{fetch:async()=>{throw gone;}}};
 const a=f.message({channel,createdTimestamp:1000,startThread:async()=>{throw gone;}}),b=f.message({id:'78',channel,createdTimestamp:9000,content:'Meet at Aruba'});
 f.handlers.messageCreate(a);f.handlers.messageCreate(b);f.handlers.messageDelete(a);
 await f.service.idle();
 assert.equal(f.threads,1);assert.equal(f.posts.size,6);
 assert.ok([...f.posts.values()].every(p=>p.content.includes('Meet at Aruba')));
});
