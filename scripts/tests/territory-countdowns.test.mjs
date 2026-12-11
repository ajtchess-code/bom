import test from 'node:test';import assert from 'node:assert/strict';
import {portWindowEnd,nextPortAttackAt,territoryMapSummary,territoryProtection} from '../../packages/shared/dist/territory.js';
const now=Date.parse('2026-10-22T12:00:00Z'),port={name:'Aruba',window_start:'19:00',window_end:'20:00',time_zone:'UTC',game_offset_minutes:0};
test('expiry inside a window becomes the next attack instant',()=>{const until='2026-10-25T19:30:00Z';assert.equal(nextPortAttackAt({...port,protected_until:until},now),Date.parse(until));});
test('expiry after a window waits for the following window',()=>{assert.equal(nextPortAttackAt({...port,protected_until:'2026-10-25T21:00:00Z'},now),Date.parse('2026-10-26T19:00:00Z'));});
test('active window is available now; fixed/unknown-window ports have no invented time',()=>{const at=Date.parse('2026-10-22T19:10:00Z');assert.equal(nextPortAttackAt(port,at),at);assert.equal(nextPortAttackAt({...port,name:'Tortuga'},now),null);assert.equal(nextPortAttackAt({name:'Aruba'},now),null);});
test('summary includes absolute and relative times for protection and attack',()=>{const result=territoryMapSummary([{...port,protected_until:'2026-10-25T21:00:00Z'}],now,3500,{detailed:true});assert.match(result,/Protection ends/);for(const ms of ['2026-10-25T21:00:00Z','2026-10-26T19:00:00Z']){const ts=Date.parse(ms)/1000;assert.ok(result.includes(`<t:${ts}:t>`));assert.ok(result.includes(`<t:${ts}:R>`));}});
test('summary fits Discord budget and reports omitted ports',()=>{const result=territoryMapSummary(Array.from({length:80},(_,i)=>({...port,name:'Port '+i})),now);assert.ok(result.length<=3500);assert.match(result,/more ports/);});
test('taxing guild change starts default timer; unchanged tax preserves state',()=>{const current={taxing_tag:'BOM',protected_until:'2026-10-26T00:00:00Z'};assert.equal(Date.parse(territoryProtection(current,{taxingTag:'DVS'},now).protected_until)-now,3.2*86400000);assert.equal(territoryProtection(current,{taxingTag:'BOM'},now).protected_until,current.protected_until);});

test('port window end is always one hour later, with midnight rollover',()=>{assert.equal(portWindowEnd('19:00'),'20:00');assert.equal(portWindowEnd('23:00'),'00:00');assert.equal(portWindowEnd(''),'');assert.equal(nextPortAttackAt({...port,window_start:'19:00',window_end:'23:00'},Date.parse('2026-10-22T20:30:00Z')),Date.parse('2026-10-23T19:00:00Z'));});

test('timer-backed map waits for the next battle hour and respects BOM liberation only on attack',()=>{
 const marker={name:'North Bastion',timer_hour:19,game_offset_minutes:60,protected_until:'2026-10-22T12:00:00Z',liberations:[{tag:'BOM',expiresAt:'2026-10-24T01:00:00Z'}]};
 const before=Date.parse('2026-10-23T00:30:00Z');
 assert.equal(nextPortAttackAt({...marker,timer_defense:true},before),Date.parse('2026-10-23T01:00:00Z'));
 assert.equal(nextPortAttackAt(marker,before),Date.parse('2026-10-25T01:00:00Z'));
 assert.equal(nextPortAttackAt({...marker,timer_hour:null},before),null);
 assert.match(territoryMapSummary([marker],before,3500,{detailed:true}),/Liberated \[BOM\]/);
});
