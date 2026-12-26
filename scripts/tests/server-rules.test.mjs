import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import ts from 'typescript';
import {MessageFlags} from 'discord.js';
import {rulesMessages,ruleText,toRule} from '../../packages/shared/dist/serverRules.js';

const full=(n)=>({title:`Rule ${n}`,summary:'Short',details:'Long text.'});
const walk=(m,out=[])=>{for(const c of m){out.push(c);walk(c.components??[],out);for(const i of c.items??[])walk(i.components,out);}return out;};

test('rules keep their numbers, fold out when there is more to read, and fit Discord',()=>{
  const [page]=rulesMessages({title:'Rules',intro:'Read these.',rules:[full(1),{title:'No spam',summary:'Really.',details:''},full(3)]});
  const parts=page[0].components;
  assert.equal(parts[0].content,'# Rules\nRead these.');
  assert.deepEqual(parts.slice(2).map(p=>p.type),[24,10,24]);
  assert.equal(parts[2].items[0].label,'1. Rule 1');assert.equal(parts[2].items[0].description,'Short');assert.equal(parts[2].items[0].components[0].content,'Long text.');
  assert.equal(parts[3].content,'**2. No spam**\nReally.');assert.equal(parts[4].items[0].label,'3. Rule 3');
  const many=rulesMessages({title:'R',intro:'',rules:Array.from({length:40},(_,i)=>({title:'T'.repeat(90),summary:'s'.repeat(100),details:'d'.repeat(i%2?1800:0)}))});
  for(const m of many){
    const all=walk(m);assert.ok(all.length<=40,`${all.length} parts`);
    const chars=all.reduce((n,c)=>n+(c.content?.length??0)+(c.items??[]).reduce((k,i)=>k+i.label.length+(i.description?.length??0),0),0);assert.ok(chars<=4000,`${chars} characters`);
    for(const c of all)if(c.items){assert.ok(c.items.length<=10);for(const i of c.items)assert.ok(i.label.length<=100&&i.description.length<=100);}
  }
});
test('rules from before still work, for the panel and for answers',()=>{
  assert.deepEqual(toRule('No spam'),{title:'No spam',summary:'',details:''});
  const old='Be kind to everyone. '+'We mean it in chat, in voice and in direct messages with other members. '.repeat(3);
  assert.equal(toRule(old).title,'Be kind to everyone');assert.equal(toRule(old).details,old.trim());
  assert.equal(ruleText(full(1)),'Rule 1. Short. Long text.');
});

const source=readFileSync(new URL('../../apps/controller/src/community.ts',import.meta.url),'utf8');
const body=ts.transpileModule(source.slice(source.indexOf('const PANEL_PIECES='),source.indexOf('export function installCommunity(')).replace('export async','async'),{compilerOptions:{target:'es2022'}}).outputText;
function setup({refuse=false}={}){
  const row={rules_channel_id:'c',rules_title:'Rules',rules_intro:'',rules:[full(1)],rules_message_ids:[{id:'old',channelId:'other'}]},log=[],messages=new Map();let n=0;
  const make=(id,b)=>({id,body:b,author:{id:'me'},flags:{has:()=>true},edit:async x=>{log.push('edit '+id);messages.get(id).body=x;return messages.get(id);},delete:async()=>{log.push('delete '+id);messages.delete(id);}});
  messages.set('old',make('old',{}));
  const channel=id=>({id,guildId:'g',isTextBased:()=>true,messages:{fetch:async q=>{const m=messages.get(q.message??q);if(!m)throw Object.assign(Error('gone'),{code:10008});return m;}},
    send:async b=>{if(refuse&&JSON.stringify(b).includes('"type":24'))throw Object.assign(Error('bad'),{code:50035});const m=make('m'+ ++n,b);messages.set(m.id,m);log.push('send '+m.id);return m;}});
  const sync=new Function('communitySettings','toRule','rulesMessages','digest','MessageFlags','db','guildId','console',body+';return syncRules')(async()=>structuredClone(row),toRule,rulesMessages,s=>createHash('sha256').update(s).digest('hex'),MessageFlags,{query:async(_,v)=>{row.rules_message_ids=JSON.parse(v[1]);}},'g',{warn:()=>{}});
  return {row,log,messages,run:()=>sync({channels:{fetch:async id=>channel(id)},user:{id:'me'}})};
}
test('the bot posts once, removes the old message, edits on a change, and posts again when someone deletes it',async()=>{
  const t=setup();await t.run();assert.deepEqual(t.log,['send m1','delete old']);
  await t.run();assert.equal(t.log.length,2,'nothing to do');
  t.row.rules[0].details='New text';await t.run();assert.equal(t.log.at(-1),'edit m1');assert.match(JSON.stringify(t.messages.get('m1').body),/New text/);
  t.messages.delete('m1');await t.run();assert.equal(t.log.at(-1),'send m2');
  t.row.rules=[];await t.run();assert.equal(t.log.at(-1),'delete m2');assert.deepEqual(t.row.rules_message_ids,[]);
});
test('if Discord refuses the fold-out part, the rules are written out, and not tried again until they change',async()=>{
  const t=setup({refuse:true});await t.run();assert.match(JSON.stringify(t.messages.get('m1').body),/\*\*1\. Rule 1\*\*\\nShort\\nLong text/);
  const before=t.log.length;await t.run();assert.equal(t.log.length,before);
});

test('the six BOM rules preload only in a new editor and fit one Discord post',async()=>{
  const {BOM_RULES,initialRuleDraft,RULE_LIMITS}=await import('../../packages/shared/dist/serverRules.js');
  const empty={title:'Server Rules',intro:'',rules:[],revision:1,posted:false};
  const draft=initialRuleDraft(empty);
  assert.equal(empty.rules.length,0);
  assert.equal(draft.rules.length,6);
  for(const r of BOM_RULES){
    for(const key of ['title','summary','details'])assert.ok(r[key].length>0 && r[key].length<=RULE_LIMITS[key],r.title+' '+key);
  }
  for(const plain of [true,false]){
    const pages=rulesMessages(draft,plain);
    assert.equal(pages.length,1);
    assert.match(JSON.stringify(pages),/guacamole/);
    assert.match(JSON.stringify(pages),/#Hall-of-Salt/);
  }
  for(const saved of [{...empty,posted:true},{...empty,revision:2},{...empty,rules:[full(1)]}])assert.equal(initialRuleDraft(saved),saved);
});
