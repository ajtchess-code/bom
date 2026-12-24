import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const source=readFileSync(new URL('../../apps/controller/src/index.ts',import.meta.url),'utf8');
const body=source.slice(source.indexOf('function cronFieldMatch('),source.indexOf('let bomRadioSweeping'));
const {field,at}=new Function(ts.transpileModule(body,{compilerOptions:{target:'es2022'}}).outputText+';return {field:cronFieldMatch,at:cronMatches}')();
const hits=(f,from,to,first)=>Array.from({length:to-from+1},(_,i)=>from+i).filter(v=>field(f,v,first));

test('cron fields: lists, ranges and steps count from where they start',()=>{
  assert.deepEqual(hits('*/15',0,59),[0,15,30,45]);
  assert.deepEqual(hits('10-30/10',0,59),[10,20,30]);
  assert.deepEqual(hits('5/20',0,59),[5,25,45]);
  assert.deepEqual(hits('*/10',1,31,1),[1,11,21,31]);
  assert.deepEqual(hits('1,3-4',0,6),[1,3,4]);
});
test('a schedule follows its time zone, Sunday is 0 or 7, and a date or a weekday is enough',()=>{
  const sunday=new Date('2026-12-27T19:30:00Z');
  assert.equal(at('30 20 * * 7','Europe/Berlin',sunday),true);
  assert.equal(at('30 20 * * 0','Europe/Berlin',sunday),true);
  assert.equal(at('30 19 * * 0','Europe/Berlin',sunday),false);
  assert.equal(at('30 20 1 * 0','Europe/Berlin',sunday),true);
  assert.equal(at('30 20 1 * *','Europe/Berlin',sunday),false);
  assert.equal(at('nonsense','UTC',sunday),false);
});
