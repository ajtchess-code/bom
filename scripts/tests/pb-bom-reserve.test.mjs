// When BOM defends a 20v20, 10 of the 20 fleet places are kept for BOM captains.
import test from "node:test";
import assert from "node:assert/strict";
import { bomReserveBlock, bomReservedPlaces, isBomSignup } from "../../apps/api/dist/pbBomReserve.js";

const ally = (n) => Array.from({ length: n }, (_, i) => ({ user_id: `a${i}`, guild_tag: "FAT" }));
const bom = (n) => Array.from({ length: n }, (_, i) => ({ user_id: `b${i}`, guild_tag: "BOM" }));

test("the rule only applies when BOM defends a 20v20", () => {
  assert.equal(bomReservedPlaces({ team_size: 20, defender: "BOM" }), 10);
  assert.equal(bomReservedPlaces({ team_size: 20, defender: "bom " }), 10);
  assert.equal(bomReservedPlaces({ team_size: 20, defender: "DED" }), 0, "BOM attacking");
  assert.equal(bomReservedPlaces({ team_size: 25, defender: "BOM" }), 0, "other sizes");
});

test("non-BOM captains fill at most 10 places; BOM captains are never blocked", () => {
  const battle = { team_size: 20, defender: "BOM" };
  assert.equal(bomReserveBlock(battle, { user_id: "x", guild_tag: "FAT" }, ally(9)), null, "the 10th ally fits");
  assert.match(bomReserveBlock(battle, { user_id: "x", guild_tag: "FAT" }, ally(10)), /10 of the 20 places/);
  assert.match(bomReserveBlock(battle, { guest_name: "Guest", guild_tag: "GUEST" }, [...ally(10), ...bom(3)]), /kept for BOM/);
  assert.equal(bomReserveBlock(battle, { user_id: "y", guild_tag: "BOM" }, [...ally(10), ...bom(9)]), null);
  assert.equal(bomReserveBlock({ team_size: 20, defender: "DED" }, { user_id: "x", guild_tag: "FAT" }, ally(15)), null);
});

test("older signups without a tag count as BOM when tied to a Discord account", () => {
  assert.equal(isBomSignup({ user_id: "123" }), true);
  assert.equal(isBomSignup({ user_id: null, guest_name: "Guest" }), false);
  assert.equal(isBomSignup({ user_id: "123", guild_tag: "PAL" }), false);
});

test('the [TAG] in a name decides the guild, so tagged allies never count toward BOM',async()=>{
  const {isBomSignup}=await import('../../apps/api/src/pbBomReserve.ts');
  assert.equal(isBomSignup({display_name:'[DED] SaltyBall',guild_tag:'BOM',user_id:'1'}),false);
  assert.equal(isBomSignup({display_name:'[BOM] Chonk',guild_tag:'ALLY',user_id:'1'}),true);
  assert.equal(isBomSignup({display_name:'Litefootz',guild_tag:'BOM',user_id:'1'}),true);
  assert.equal(isBomSignup({display_name:'Guest Captain',guild_tag:'GUEST'}),false);
});
