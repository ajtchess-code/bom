import test from 'node:test';
import assert from 'node:assert/strict';
import {sentinelPlainEnglish as plain,fixSentinelSpelling} from '../../apps/controller/src/sentinelLanguage.ts';

test('player slang becomes the wording Sentinel understands',()=>{
  assert.equal(plain("yo who yoinked <@123456789012345678>'s perms in #pb-chat lst nite lol"),"who removed <@123456789012345678>'s permissions in #pb-chat in the last 24 hours");
  assert.equal(plain('who booted Remy?? lmao'),'who kicked Remy?');
  assert.equal(plain('why cant <@123456789012345678> see the officer chan rn'),"why can't <@123456789012345678> see the officer channel right now");
  assert.equal(plain('wat happened 2 #general a few mins ago'),'what happened to #general in the last 15 minutes');
  assert.equal(plain('who nuked the msgs in "Trade Talk" yday'),'who deleted the messages in "Trade Talk" yesterday');
  assert.equal(plain('who messed w/ the roles past couple days'),'who changed the roles last 3 days');
  assert.equal(plain('who muted @Goldfade earlier'),'who timed out @Goldfade today');
  assert.equal(plain('can Sam see the pb channel'),'does Sam have access to the pb channel');
  assert.equal(plain('did u see who took away my role'),'did you see who removed my role');
});
test('names, mentions, channels and IDs are never changed',()=>{
  assert.equal(plain('did "Yeeted Pirate" get banned'),'did "Yeeted Pirate" get banned');
  assert.equal(plain('who removed #yoinked-loot 123456789012345678'),'who removed #yoinked-loot 123456789012345678');
});
test('spelling fixes stay inside Sentinel vocabulary',()=>{
  assert.equal(fixSentinelSpelling('removd'),'removed');assert.equal(fixSentinelSpelling('chanel'),'channel');assert.equal(fixSentinelSpelling('yesterdya'),'yesterday');
  for(const w of ['rules','timer','remote','Kikced','Goldfade','pirate'])assert.equal(fixSentinelSpelling(w),w);
});
