import test from 'node:test';
import assert from 'node:assert/strict';
import {localize,route,languages} from './pb-language.mjs';
import {sync} from './threads.mjs';
const payload={flags:32768,components:[{type:17,components:[{type:10,content:'## Battle of Aruba — Signups\nBattle starts <t:123:R>\n• Heavy Horn · Late +15m'},{type:1,components:[{type:2,label:'Sign up',custom_id:'pb:form:battle'}]}]}]};
test('interactive translated copies preserve player names, time, flags, actions and input values',()=>{
 for(const lang of languages){
  const copy=localize(payload,lang);
  const [text,row]=copy.components[0].components;
  assert.match(text.content,/Heavy Horn/);assert.match(text.content,/Aruba/);assert.match(text.content,/<t:123:R>/);
  assert(!text.content.includes('Signups'));assert.equal(copy.flags,32768);
  const i={customId:row.components[0].custom_id,showModal:m=>m,editReply:m=>m};
  route(i);assert.equal(i.customId,'pb:form:battle');
  const modal=i.showModal({toJSON:()=>({title:'Running Late',custom_id:'pb:latemodal:battle',components:[{custom_id:'minutes',label:'How many minutes late?',value:'HORN'}]})});
  assert.equal(modal.custom_id,lang+'|pb:latemodal:battle');assert.equal(modal.components[0].custom_id,'minutes');assert.equal(modal.components[0].value,'HORN');
  const submit={customId:modal.custom_id,editReply:s=>s};route(submit);
  assert.notEqual(submit.editReply('Your signup was removed.'),'Your signup was removed.');
  assert.equal(submit.customId,'pb:latemodal:battle');
 }
 assert.equal(payload.components[0].components[1].components[0].custom_id,'pb:form:battle');
});
test('one thread and six translated messages reused after roster refresh',async()=>{
 const m=new Map(),db=new Map();let threads=0;
 const message={id:'123',channelId:'12',client:{user:{id:'1'},channels:{fetch:async()=>null}},startThread:async()=>{threads++;return message.thread={isThread:()=>true,parentId:'12'};}};
 const upsert=async(t,id,body,key)=>{assert.equal(id||key,key);m.set(key,body);return {id:key};};
 const opts={message,payload,key:'signup:1',redis:db,upsert};
 await sync(opts);await sync(opts);assert.equal(m.size,6);assert.equal(threads,1);
});

test('translated media uses the shipped banner for each language and keeps unrelated links',async()=>{
 const {access}=await import('node:fs/promises');
 for(const kind of ['signups','schedule','officers']){
  const base='https://bom.test/wosb/pb/pb-'+kind+'-banner',url=base+'.png?v=crest';
  const original={items:[{media:{url}}],thumbnail:{url:'https://bom.test/logo.png'}};
  for(const lang of languages){
   const copy=localize(original,lang);
   const asset=copy.items[0].media.url;
   assert.equal(asset,base+'.'+lang+'.webp?v=crest&art=engraved-1');
   await access(new URL('../../apps/dashboard/public'+new URL(asset).pathname,import.meta.url));
   assert.deepEqual(copy.thumbnail,original.thumbnail);
  }
  assert.deepEqual(localize(original,'en'),original);
 }
});

test('each thread receives its own rendered battle artwork',async()=>{
 const url='https://bom.test/pb-art/abc.png',sent=new Map();
 const message={id:'1',channelId:'2',client:{user:{id:'3'}},thread:{isThread:()=>true,parentId:'2'}};
 await sync({message,payload:{items:[{media:{url}}]},redis:new Map(),artwork:{url,render:async lang=>url+'?'+lang},
  upsert:async(_,id,body,key)=>{sent.set(key,body.items[0].media.url);return {id:key};}});
 for(const lang of languages)assert.equal(sent.get('translation:1:'+lang),url+'?'+lang);
});
