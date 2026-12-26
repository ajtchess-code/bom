import test from 'node:test';
import assert from 'node:assert/strict';
import {MessageType} from 'discord.js';
import {installThreadNoticeCleanup,cleanRecentThreadNotices} from '../../apps/controller/dist/threadNotices.js';

function fixture(){
 const removed=[],reads=[];
 const message=(id,options={})=>({id,guildId:'g',channelId:'schedule',type:MessageType.ThreadCreated,
   channel:{isThread:()=>false},author:{id:'misfit'},delete:async()=>{removed.push(id)},...options});
 const messages=[message('notice'),message('member',{author:{id:'member'}}),message('other',{guildId:'x'}),
   message('starter',{type:MessageType.ThreadStarterMessage}),message('post',{type:MessageType.Default}),
   message('inside',{channel:{isThread:()=>true}})];
 const client={user:{id:'misfit'},on(name,handler){assert.equal(name,'messageCreate');this.receive=handler;},
  channels:{fetch:async id=>({id,guildId:'g',isTextBased:()=>true,isDMBased:()=>false,isThread:()=>false,
    messages:{fetch:async options=>{reads.push([id,options]);return messages;}}})}};
 return {client,removed,reads,messages};
}
test('only the bot’s own thread creation notice in the parent channel is removed',()=>{
 const {client,removed,messages}=fixture();
 installThreadNoticeCleanup(client,'g');
 for(const message of messages)client.receive(message);
 assert.deepEqual(removed,['notice']);
});
test('startup checks each configured channel once without touching original posts or threads',async()=>{
 const {client,removed,reads}=fixture();
 await cleanRecentThreadNotices(client,'g',['schedule',null,'schedule']);
 assert.deepEqual(reads,[['schedule',{limit:100,cache:false}]]);
 assert.deepEqual(removed,['notice']);
});
