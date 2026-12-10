import test from 'node:test';
import assert from 'node:assert/strict';
import {parseWikiPage,buildSearchIndex,searchWiki,pickFields,queryTerms,editDistance} from '../../packages/shared/src/wikiCopy.ts';

const ship=(name,cls,type,rank,hp,armor,speed)=>`<!doctype html><html><head><title>${name}</title><script>alert(1)</script></head><body><main id="content"><div class="crumbs"><a href="../index.html">Main Page</a> › <a href="../category/ships.html">Ships</a> › ${name}</div><h1>${name}</h1><table class="infobox"><tr><td colspan="2" class="ibimg"><img src="../assets/s/${name}.png" alt="${name}"></td></tr><tr><th>Class</th><td>${cls}</td></tr><tr><th>Type</th><td>${type}</td></tr><tr><th>Rank</th><td>${rank}</td></tr><tr><th>Hull HP</th><td>${hp}</td></tr><tr><th>Armor</th><td>${armor}</td></tr><tr><th>Speed</th><td>${speed}</td></tr></table><p>The ${name} is a famous warship &amp; a crew favourite.</p><h2 id="handling">Handling</h2><table class="wikitable"><tr><td>Broadside guns</td><td><a href="../cannon/12-pdr.html#stats" onclick="x()">30 per side</a></td></tr></table><canvas class="hitbox"></canvas><p><a href="javascript:alert(1)">bad</a> <a href="https://example.com">out</a> <img src="x" onerror="alert(1)"></p></main></body></html>`;
const pages=[parseWikiPage('ship/anson.html',ship('Anson','Battleship','Ship of the Line',3,'2,700',5.6,8.2),'Ships'),parseWikiPage('ship/al-fatih.html',ship('Al-Fatih','Battleship','Galleass',3,'2,600',4.4,8.2),'Ships'),parseWikiPage('ship/black-wind.html',ship('Black Wind','Battleship','Frigate',5,'1,820',4,9.4),'Ships')];

test('a wiki page becomes facts plus safe dashboard HTML',()=>{
  const p=pages[0];
  assert.equal(p.title,'Anson');assert.equal(p.section,'Ships');assert.equal(p.image,'assets/s/Anson.png');
  assert.deepEqual(p.crumbs.map(c=>c.path),['index.html','category/ships.html']);
  assert.deepEqual(p.infobox[0],['Class','Battleship']);assert.match(p.summary,/famous warship & a crew/);
  assert.equal(p.headings[0].id,'handling');assert.deepEqual(p.tables[0].rows[0],['Broadside guns','30 per side']);assert.equal(p.tables[0].section,'Handling');
  assert.equal(p.interactive,true);
  assert.ok(!/script|onclick|onerror|javascript:|canvas|<h1|infobox/i.test(p.html),p.html);
  assert.match(p.html,/href="\/dashboard\/wiki\?page=cannon%2F12-pdr\.html#stats"/);
  assert.match(p.html,/href="https:\/\/example\.com" target="_blank" rel="noreferrer"/);
  assert.match(p.html,/<img src="\/compendium\/ship\/x"/);
});
test('search copes with typos, missing spaces, slang and plurals',()=>{
  const idx=buildSearchIndex(pages);
  const top=q=>searchWiki(idx,q,1)[0]?.title;
  assert.equal(top('ansn armour?'),'Anson');assert.equal(top('alfatih'),'Al-Fatih');assert.equal(top('whats the hp on the al fatih'),'Al-Fatih');
  assert.equal(top('blak wind'),'Black Wind');assert.equal(searchWiki(idx,'asdfgh').length,0);
  assert.deepEqual(queryTerms('wat r the pb rules pls'),['port','battle','rule']);
  assert.equal(editDistance('anosn','anson'),1);
});
test('the asked-for stat is picked from the infobox',()=>{
  assert.deepEqual(pickFields('ansn armour n hp?',pages[0].infobox),[['Hull HP','2,700'],['Armor','5.6']]);
  assert.deepEqual(pickFields('how fast is it',pages[0].infobox),[['Speed','8.2']]);
});
