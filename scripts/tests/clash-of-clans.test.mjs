// The Clash of Clans division keeps every finished war and only ever shows the victories.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import Fastify from "fastify";

const root = new URL("../../", import.meta.url);
const US = "#2CU0CLQ9J";
const plain = (o) => JSON.parse(JSON.stringify(o)); // objects from the vm context

async function setup(api) {
  const pg = new PGlite();
  await pg.exec(await readFile(new URL("packages/db/migrations/132_clash_of_clans.sql", root), "utf8"));
  const query = async (sql, a = []) => { const r = await pg.query(sql, a.map((v) => (v instanceof Date ? v.toISOString() : v))); return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }; };
  const dbx = { db: { query }, many: async (...a) => (await query(...a)).rows, oneOrNone: async (...a) => (await query(...a)).rows[0] ?? null };
  const context = vm.createContext({ console, process, URL, Date, AbortSignal, encodeURIComponent, fetch() { throw new Error("no network in tests"); } });
  const synthetic = (o) => new vm.SyntheticModule(Object.keys(o), function () { for (const [k, v] of Object.entries(o)) this.setExport(k, v); }, { context });
  const mod = new vm.SourceTextModule(await readFile(new URL("apps/api/dist/clashOfClans.js", root), "utf8"), { context });
  await mod.link(async (s) => synthetic(s === "@bom/db" ? dbx : await import(s)));
  await mod.evaluate();
  return { pg, query, mod: mod.namespace };
}

/** A pretend Clash of Clans API. */
function supercell() {
  const s = { calls: [], round2: "inWar" };
  const side = (tag, name, stars, pct, members) => ({ tag, name, stars, destructionPercentage: pct, badgeUrls: { small: `${name}.png`, medium: `${name}.png` }, ...(members ? { members } : {}) });
  const att = (...a) => ({ attacks: a.map(([stars, destructionPercentage]) => ({ stars, destructionPercentage })) });
  s.fetch = async (url, init) => {
    assert.equal(init.headers.authorization, "Bearer key");
    const path = decodeURIComponent(new URL(url).pathname.replace(/^\/v1/, "")); s.calls.push(path);
    const ok = (b) => new Response(JSON.stringify(b), { status: 200 });
    if (path === `/clans/${US}`) return ok({ tag: US, name: "Band Of Misfits", clanLevel: 4, members: 3, warWins: 5, warTies: 1, warLosses: 7, warWinStreak: 1, clanPoints: 51850, clanCapitalPoints: 768,
      capitalLeague: { name: "Bronze League I" }, clanCapital: { districts: [{ name: "Capital Peak", districtHallLevel: 4 }] }, type: "inviteOnly", location: { name: "United States" },
      warLeague: { name: "Gold League III" }, isWarLogPublic: true, badgeUrls: { large: "b.png" },
      memberList: [{ name: "Jake Jr", role: "leader", clanRank: 3, townHallLevel: 16, trophies: 160, donations: 139, donationsReceived: 309 },
        { name: "Snotho", role: "admin", clanRank: 1, townHallLevel: 19, trophies: 225, donations: 5075, donationsReceived: 686 },
        { name: "Litefootz", role: "coLeader", clanRank: 2, townHallLevel: 19, trophies: 0, donations: 0, donationsReceived: 0 }] });
    if (path === `/clans/${US}/warlog`) return ok({ items: [
      { result: "win", endTime: "20261127T180000.000Z", teamSize: 15, clan: side(US, "Band Of Misfits", 43, 96.8), opponent: side("#AAA", "les footix", 33, 77.9) },
      { result: "lose", endTime: "20261123T180000.000Z", teamSize: 20, clan: side(US, "Band Of Misfits", 58, 99.1), opponent: side("#BBB", "Antonino", 59, 99.8) },
      { result: "win", endTime: "20261109T180000.000Z", teamSize: 15, clan: { stars: 136 }, opponent: { stars: 215 } }, // a CWL entry: no opponent
      { result: null, endTime: "20261020T180000.000Z", clan: {}, opponent: { tag: "#CCC" } },
    ] });
    if (path === `/clans/${US}/currentwar`) return ok({ state: "warEnded", teamSize: 2, attacksPerMember: 2, endTime: "20261127T180000.000Z",
      clan: side(US, "Band Of Misfits", 43, 96.8, [att([3, 100], [2, 80]), att([3, 100])]), opponent: side("#AAA", "les footix", 33, 77.9, [att([1, 50], [2, 70]), att([2, 60], [3, 100])]) });
    if (path === `/clans/${US}/currentwar/leaguegroup`) return ok({ state: "inWar", season: "2026-12", clans: [side(US, "Band Of Misfits"), side("#X", "Other"), side("#Y", "Gulls"), side("#Z", "Zeta")],
      rounds: [{ warTags: ["#W1", "#W2"] }, { warTags: ["#W3", "#W4"] }, { warTags: ["#0", "#0"] }] });
    if (path === "/clanwarleagues/wars/#W1") return ok({ state: "warEnded", teamSize: 15, endTime: "20261203T180000.000Z", clan: side("#X", "Other", 30, 80), opponent: side(US, "Band Of Misfits", 33, 88) });
    if (path === "/clanwarleagues/wars/#W2") return ok({ state: "warEnded", teamSize: 15, endTime: "20261203T180000.000Z", clan: side("#Y", "Gulls", 20, 60), opponent: side("#Z", "Zeta", 25, 70) });
    if (path === "/clanwarleagues/wars/#W3") return ok({ state: s.round2, teamSize: 15, endTime: "20261204T180000.000Z", clan: side(US, "Band Of Misfits", 30, 85), opponent: side("#Y", "Gulls", 30, 85.5) });
    if (path === "/clanwarleagues/wars/#W4") return ok({ state: "inWar", teamSize: 15, endTime: "20261204T180000.000Z", clan: side("#X", "Other", 10, 40), opponent: side("#Z", "Zeta", 12, 44) });
    if (path === `/clans/${US}/capitalraidseasons`) return ok({ items: [
      { state: "ongoing", endTime: "20261214T070000.000Z", capitalTotalLoot: 1000, members: [] },
      { state: "ended", endTime: "20261207T070000.000Z", capitalTotalLoot: 83000, totalAttacks: 120, enemyDistrictsDestroyed: 19, offensiveReward: 14, defensiveReward: 4,
        members: [{ name: "Jake Jr", capitalResourcesLooted: 9600 }, { name: "Goldfade", capitalResourcesLooted: 9700 }] },
    ] });
    throw new Error("unexpected call " + path);
  };
  return s;
}

test("clan tags are read the way players type them", async () => {
  const { pg, mod } = await setup();
  try {
    for (const t of ["#2CU0CLQ9J", "2cu0clq9j", "#2CUOCLQ9J", " #2CU0CLQ9J "]) assert.equal(mod.normalizeTag(t), US);
    assert.equal(mod.normalizeTag("#HELLO"), null);
    assert.equal(mod.cocTime("20261201T180000.000Z").toISOString(), "2026-12-01T18:00:00.000Z");
    assert.equal(mod.warResult({ stars: 30, destructionPercentage: 80 }, { stars: 30, destructionPercentage: 81 }), "lose");
  } finally { await pg.close(); }
});

test("only victories are listed, with standings, stats and raids", async () => {
  const { pg, query, mod } = await setup(), s = supercell(), app = Fastify();
  try {
    const off = mod.registerClashRoutes(Fastify(), { token: "" });
    assert.deepEqual(plain(await off.sync()), { configured: false });
    const clash = mod.registerClashRoutes(app, { token: "key", base: "https://api.test/v1", fetcher: s.fetch });
    assert.deepEqual(plain(await clash.sync()), { configured: true, wars: 2, current: 1, cwl: 1, raids: 2 });

    const view = (await app.inject({ method: "GET", url: "/v1/clash/division" })).json();
    assert.equal(view.tag, US); assert.equal(view.link, "https://link.clashofclans.com/en?action=OpenClanProfile&tag=2CU0CLQ9J");
    assert.deepEqual(view.clan.record, { wins: 5, ties: 1, losses: 7, winRate: 38 });
    assert.equal(view.clan.type, "Invite only"); assert.deepEqual(view.clan.donations, { given: 5214, received: 995 });
    assert.deepEqual(view.roster.members.map((m) => [m.name, m.role]), [["Snotho", "Elder"], ["Litefootz", "Co-leader"], ["Jake Jr", "Leader"]], "in clan rank order");
    assert.equal(view.roster.averageTownHall, 18); assert.equal(view.roster.openSpots, 47);
    assert.deepEqual(view.roster.topDonors.map((d) => d.name), ["Snotho", "Jake Jr"], "members who gave nothing are left out");
    assert.deepEqual(view.roster.townHalls, [{ level: 16, count: 1 }, { level: 19, count: 2 }]);
    assert.deepEqual(view.wars.map((w) => w.opponent), ["les footix"], "the loss is not listed");
    assert.deepEqual(view.warStats, { wars: 1, avgStars: 2.67, opponentAvgStars: 2, avgDestruction: 93, opponentAvgDestruction: 70, attackUsage: 75 });

    const cwl = view.cwl.current;
    assert.equal(cwl.season, "2026-12"); assert.equal(cwl.status, "Battle day"); assert.equal(cwl.roundsPlayed, 2); assert.equal(cwl.rank, 1); assert.equal(cwl.clans, 4);
    assert.deepEqual(cwl.wins.map((w) => [w.round, w.opponent, w.stars]), [[1, "Other", 33]], "we were the opponent side in #W1");
    assert.deepEqual(cwl.standings.map((r) => [r.name, r.stars]), [["Band Of Misfits", 73], ["Gulls", 50], ["Zeta", 47], ["Other", 40]], "10 bonus stars per finished win");
    assert.ok(cwl.standings[0].us);

    assert.deepEqual(view.capital.raids.map((r) => [r.loot, r.medals, r.districts]), [[83000, 88, 19]], "only finished raid weekends");
    assert.deepEqual(view.capital.topLooters.map((l) => l.name), ["Goldfade", "Jake Jr"]);
    assert.equal((await query("SELECT count(*)::int n FROM coc_wars")).rows[0].n, 3, "losses are kept for the record");

    // Later syncs: finished CWL wars are never fetched again. Round 2 now ends in a loss on destruction.
    s.calls.length = 0; s.round2 = "warEnded";
    await clash.sync(); await clash.sync();
    assert.ok(!s.calls.includes("/clanwarleagues/wars/#W1") && !s.calls.includes("/clanwarleagues/wars/#W2"));
    assert.equal(s.calls.filter((c) => c === "/clanwarleagues/wars/#W3").length, 1, "an ended war is read once");
    const again = (await app.inject({ method: "GET", url: "/v1/clash/division" })).json();
    assert.equal(again.cwl.current.wins.length, 1);
    assert.deepEqual(again.cwl.current.standings.map((r) => [r.name, r.stars]), [["Band Of Misfits", 73], ["Gulls", 60], ["Zeta", 47], ["Other", 40]]);
  } finally { await app.close(); await pg.close(); }
});
