import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {stripTypeScriptTypes} from 'node:module';import {randomUUID} from 'node:crypto';import {PGlite} from '@electric-sql/pglite';import {ChannelType,Collection} from 'discord.js';import {HALL_OF_SALT,THREAD_EVERY_MESSAGE,REACT_EVERY_MESSAGE,builtInCovers} from '../../packages/shared/dist/index.js';
const pg=new PGlite();await pg.exec(`CREATE TABLE voice_automation_rules(id uuid PRIMARY KEY,guild_id text,creator_channel_id text,created_by text,name_template text,number_style text,owner_can_manage boolean,delete_delay_seconds int,enabled boolean DEFAULT true,UNIQUE(guild_id,creator_channel_id));CREATE TABLE temp_voice_sessions(id uuid PRIMARY KEY,guild_id text,rule_id uuid,owner_id text,channel_id text UNIQUE,room_number int,status text DEFAULT 'ACTIVE',empty_since timestamptz,created_at timestamptz DEFAULT now(),deleted_at timestamptz,waiting_channel_id text,text_channel_id text);CREATE TABLE music_rooms(id uuid,guild_id text,voice_channel_id text,enabled boolean);`);
const db={query:async(s,a)=>{const r=await pg.query(s,a);return {...r,rowCount:r.affectedRows??r.rows.length};}},many=async(s,a)=>(await db.query(s,a)).rows,oneOrNone=async(s,a)=>(await many(s,a))[0]??null;
let src=stripTypeScriptTypes(await readFile(new URL('../../apps/controller/src/automation.ts',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'').replace(/export /g,'');
const redis={locks:new Set(),async set(k){if(this.locks.has(k))return null;this.locks.add(k);return 'OK';},async del(k){this.locks.delete(k);},async get(){return null;}};
const deps={db,many,oneOrNone,redis,randomUUID,ChannelType,keys:{roomWorker:x=>x,workerLease:x=>x},publishWorkerCommand:async()=>{},HALL_OF_SALT,THREAD_EVERY_MESSAGE,REACT_EVERY_MESSAGE,builtInCovers};
const {createTemporaryVoice,checkEmpty,reconcile,handleMessage,normalizeTemporaryRooms,JOIN_TO_CREATE_CHANNEL_IDS}=Function(...Object.keys(deps),src+';return {createTemporaryVoice,checkEmpty,reconcile,handleMessage,normalizeTemporaryRooms,JOIN_TO_CREATE_CHANNEL_IDS};')(...Object.values(deps));
const cache=new Collection(),guild={id:'guild',channels:{cache,async fetch(id){return id?cache.get(id):cache;},async create(options){const c={id:randomUUID(),guildId:'guild',name:options.name,parentId:options.parent,rawPosition:10,members:new Collection(),isVoiceBased:()=>true,async setPosition(n){this.rawPosition=n;},async setParent(id){this.parentId=id;},async delete(){cache.delete(this.id);},options};cache.set(c.id,c);return c;}},async fetchAuditLogs(){return {entries:new Collection()};}};
const [JOIN_TO_CREATE_CHANNEL_ID,SECOND]=JOIN_TO_CREATE_CHANNEL_IDS;
const anchor={id:JOIN_TO_CREATE_CHANNEL_ID,parentId:'category',rawPosition:5,isVoiceBased:()=>true,bitrate:96000,userLimit:0,members:new Collection(),permissionOverwrites:{cache:new Collection([['everyone',{id:'everyone',type:0,allow:{bitfield:1024n},deny:{bitfield:0n}}]])}};cache.set(anchor.id,anchor);
const member={id:'captain',user:{bot:false},voice:{channelId:anchor.id,async setChannel(ch){this.channelId=ch.id;ch.members.set(member.id,member);}}};
let room;
test('fixed join channel creates a numbered room directly below with identical permissions',async()=>{await createTemporaryVoice(guild,member,anchor.id);room=[...cache.values()].find(c=>c!==anchor);assert.equal(room.name,'ßǾM¹');assert.equal(room.options.userLimit,99);assert.equal(room.parentId,anchor.parentId);assert.equal(room.rawPosition,6);assert.deepEqual(room.options.permissionOverwrites,[{id:'everyone',type:0,allow:1024n,deny:0n}]);assert.equal(member.voice.channelId,room.id);});
test('empty timer survives sweeps and restart; rejoining resets it; deletion waits 15 minutes',async()=>{
 const session=await oneOrNone('SELECT * FROM temp_voice_sessions WHERE channel_id=$1',[room.id]);room.members.clear();await checkEmpty(guild,session,room);const first=(await oneOrNone('SELECT empty_since FROM temp_voice_sessions WHERE id=$1',[session.id])).empty_since;await checkEmpty(guild,session,room);assert.equal((await oneOrNone('SELECT empty_since FROM temp_voice_sessions WHERE id=$1',[session.id])).empty_since.getTime(),first.getTime());assert.ok(cache.has(room.id));
 room.members.set(member.id,member);await checkEmpty(guild,session,room);assert.equal((await oneOrNone('SELECT empty_since FROM temp_voice_sessions WHERE id=$1',[session.id])).empty_since,null);room.members.clear();await checkEmpty(guild,session,room);await db.query("UPDATE temp_voice_sessions SET empty_since=now()-interval '16 minutes' WHERE id=$1",[session.id]);
 await reconcile({guilds:{fetch:async()=>guild},user:{id:'bot'}},guild.id);assert.equal(cache.has(room.id),false);assert.equal((await oneOrNone('SELECT status FROM temp_voice_sessions WHERE id=$1',[session.id])).status,'DELETED');
});
test('audit evidence recovers a channel created during a crash without adopting unrelated matching names',async()=>{
 const orphan=await guild.channels.create({name:'ßǾM²',parent:'category'}),unrelated=await guild.channels.create({name:'ßǾM³',parent:'category'});
 guild.fetchAuditLogs=async()=>({entries:new Collection([['entry',{executorId:'bot',targetId:orphan.id,reason:'BOM temporary voice '+randomUUID()}]])});await reconcile({guilds:{fetch:async()=>guild},user:{id:'bot'}},guild.id);
 assert.ok(await oneOrNone('SELECT * FROM temp_voice_sessions WHERE channel_id=$1',[orphan.id]));assert.equal(await oneOrNone('SELECT * FROM temp_voice_sessions WHERE channel_id=$1',[unrelated.id]),null);
});
test('the second join channel makes rooms in its own place, with numbers that are not in use',async()=>{
 guild.fetchAuditLogs=async()=>({entries:new Collection()});
 const second={...anchor,id:SECOND,parentId:'other category',rawPosition:20,members:new Collection(),permissionOverwrites:{cache:new Collection([['crew',{id:'crew',type:0,allow:{bitfield:2n},deny:{bitfield:0n}}]])}};cache.set(second.id,second);
 const before=new Set(cache.keys()),mate={id:'mate',user:{bot:false},voice:{channelId:second.id,async setChannel(ch){this.channelId=ch.id;ch.members.set('mate',mate);}}};
 await createTemporaryVoice(guild,mate,SECOND);
 const made=[...cache.values()].find(c=>!before.has(c.id)),names=[...cache.values()].map(c=>c.name).filter(Boolean);
 assert.equal(made.parentId,'other category');assert.equal(made.rawPosition,21);assert.equal(made.options.userLimit,99);assert.deepEqual(made.options.permissionOverwrites,[{id:'crew',type:0,allow:2n,deny:0n}]);
 const rows=await many(`SELECT s.channel_id,s.room_number,r.creator_channel_id FROM temp_voice_sessions s JOIN voice_automation_rules r ON r.id=s.rule_id WHERE s.status='ACTIVE'`);
 assert.equal(new Set(rows.map(r=>r.room_number)).size,rows.length);assert.equal(rows.find(r=>r.channel_id===made.id).creator_channel_id,SECOND);
 for(const c of cache.values())if(![anchor.id,second.id].includes(c.id)){c.setName=async n=>{c.name=n};c.permissionOverwrites={set:async()=>{}};}
 await normalizeTemporaryRooms(guild);assert.equal(made.parentId,'other category','stays with its own hub after a restart');
 assert.equal((await many('SELECT enabled FROM voice_automation_rules')).every(r=>r.enabled),true);
});
test('every message in the thread channel gets a thread, also from bots, and other channels do not',async()=>{
 const made=[],message=(o)=>({guildId:'guild',channelId:'1546259650788335617',system:false,hasThread:false,cleanContent:'Hello   there',author:{username:'kai',globalName:'Kai',bot:false},member:{displayName:'Captain Kai',roles:{cache:new Collection()}},startThread:async x=>made.push(x.name),...o});
 await pg.exec('CREATE TABLE IF NOT EXISTS channel_automation_rules(guild_id text,channel_id text,enabled boolean)');
 await handleMessage('guild',message({}));await handleMessage('guild',message({member:null,author:{username:'News',bot:true},cleanContent:''}));
 await handleMessage('guild',message({system:true}));await handleMessage('guild',message({hasThread:true}));await handleMessage('guild',message({channelId:'5'}));await handleMessage('guild',message({cleanContent:'x'.repeat(500)}));
 assert.deepEqual(made.slice(0,2),['Captain Kai — Hello there','News']);assert.equal(made.length,3);assert.ok(made[2].length<=100);
});
test('Hall of Salt: both reactions on every message, and a thread',async()=>{
 const got=[],threads=[],emojis=[{id:'1',name:'Salty'},{id:'1547037051214500052',name:'litefootz'}];
 const message=o=>({guildId:'guild',channelId:'1535016999779041451',system:false,hasThread:false,cleanContent:'ouch',author:{username:'kai',bot:true},member:null,guild:{emojis:{cache:{find:f=>emojis.find(f)}}},react:async e=>{got.push(e.id??e);},startThread:async x=>threads.push(x.name),...o});
 await handleMessage('guild',message({}));await handleMessage('guild',message({channelId:'5'}));await handleMessage('guild',message({system:true}));
 assert.deepEqual(got,['1','1547037051214500052']);assert.deepEqual(threads,['kai — ouch']);
});
test.after(()=>pg.close());
