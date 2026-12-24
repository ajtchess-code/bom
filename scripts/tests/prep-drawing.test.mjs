// The geometry behind the Strategy Hub's drawing tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as d from '../../apps/dashboard/components/prep/drawing.ts';

const shape = (tool, points, more = {}) => ({ id: Math.random().toString(36), tool, points, color: '#fff', width: 4, label: '', layer: 'Mainline', ...more });
// A hand-drawn quarter circle with hand shake, sampled unevenly like a fast mouse.
const shaky = [];
for (let a = 0, i = 0; a <= 90; a += i % 5 === 0 ? 14 : 3, i++) {
  const r = 300 + (i % 2 ? 2.5 : -2.5);
  shaky.push([600 + Math.sin((a * Math.PI) / 180) * r, 600 - Math.cos((a * Math.PI) / 180) * r]);
}
const turns = (p) => {
  let max = 0;
  for (let i = 2; i < p.length; i++) {
    let t = Math.abs(d.bearing(p[i - 1], p[i]) - d.bearing(p[i - 2], p[i - 1]));
    max = Math.max(max, Math.min(t, 360 - t));
  }
  return max;
};

test('a shaky line comes out smooth and keeps both ends', () => {
  const s = d.smoothPath(shaky);
  assert.deepEqual(s[0], shaky[0]);
  assert.deepEqual(s.at(-1), shaky.at(-1));
  assert.ok(turns(shaky) > 25 && turns(s) < 9, `${turns(shaky)} -> ${turns(s)}`);
});
test('the arrowhead points the way the line ends and the line stops inside it', () => {
  for (const width of d.WIDTHS)
    for (const pts of [shaky, [[100, 100], [400, 250]], [[400, 100], [400, 101], [390, 300], [100, 500], [101, 502]]]) {
      const { line, head } = d.arrowParts(pts, width),
        [tip, a, base, b] = head;
      assert.ok(Math.abs(d.dist(tip, a) - d.dist(tip, b)) < 1e-6, 'even sides');
      assert.deepEqual(line.at(-1), base);
      assert.deepEqual(tip, pts.at(-1));
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const off = Math.abs(d.bearing(mid, tip) - d.bearing(base, tip));
      assert.ok(Math.min(off, 360 - off) < 0.01, 'head is square to the line');
    }
});
test('dots are evenly spaced however unevenly the path was drawn', () => {
  const p = d.dotPoints(shaky, 4),
    gaps = p.slice(1).map((q, i) => d.dist(p[i], q));
  assert.ok(p.length > 20);
  assert.ok(Math.max(...gaps) - Math.min(...gaps) < 0.6, `${Math.min(...gaps)}..${Math.max(...gaps)}`);
});
test('the eraser removes everything it passes over, also in one fast move', () => {
  const s = [shape('line', [[200, 0], [200, 400]]), shape('ship', [[500, 200]]), shape('dots', [[700, 100], [700, 300]]), shape('line', [[0, 380], [900, 380]])];
  assert.deepEqual([...d.touched(s, [100, 200], [800, 200], 10)], s.slice(0, 3).map((x) => x.id));
});
test('select takes the closest line first and a zone by its inside', () => {
  const zone = shape('zone', [[100, 100], [400, 400]]), line = shape('line', [[150, 250], [350, 250]]);
  assert.equal(d.pick([zone, line], [250, 254], 10), line);
  assert.equal(d.pick([line, zone], [250, 330], 10), zone);
  assert.equal(d.pick([line, zone], [600, 600], 10), null);
});
test('zones resize from any corner and shift keeps them square', () => {
  const z = shape('zone', [[100, 100], [300, 200]]);
  assert.deepEqual(d.box(d.reshape(z, 'nw', [50, 80])), { x: 50, y: 80, w: 250, h: 120 });
  assert.deepEqual(d.box(d.reshape(z, 'se', [260, 150], true)), { x: 100, y: 100, w: 160, h: 160 });
});
test('a firing arc turns toward the mouse and keeps its range', () => {
  const c = shape('cone', [[500, 500], [500, 330]], { spread: 50 });
  for (const [p, heading] of [[[900, 500], 90], [[500, 900], 180], [[100, 500], 270]]) {
    const a = d.arc(d.aim(c, p));
    assert.equal(Math.round(a.heading), heading);
    assert.equal(Math.round(a.range), 170);
  }
  assert.equal(d.reshape(c, 'spread', [600, 400]).spread, 90);
});
test('shapes can be moved but not off the map', () => {
  assert.deepEqual(d.moveShape(shape('ship', [[100, 100]]), -500, 50).points, [[0, 150]]);
  assert.deepEqual(d.moveShape(shape('line', [[100, 100], [300, 100]]), 20, 30).points, [[120, 130], [320, 130]]);
});
test('plans from before the Strategy Hub keep everything that was drawn', () => {
  const old = {
    wind: 45,
    squadrons: [{ id: 's', name: 'Flank', side: 'friendly', color: 0, ships: [{ id: 'a', type: 'line', x: 10, y: 20, heading: 90 }, { id: 'b', type: 'siege', x: 30, y: 20, heading: 90 }] }],
    cones: [{ id: 'c', x: 200, y: 200, heading: 90, range: 160, width: 50 }],
    zones: [{ id: 'z', x: 300, y: 300, radius: 80, label: 'Mortar' }],
    towers: [{ id: 't', x: 400, y: 400, number: 3, label: '' }],
  };
  const drawing = [{ id: 'p', tool: 'arrow', points: [[1, 1], [50, 50]], color: 'rainbow', width: 6, label: 'Heavy', layer: 'Notes' }];
  const { shapes, wind } = d.readPlan(drawing, old);
  assert.equal(wind, 45);
  assert.deepEqual(shapes.map((s) => s.tool).sort(), ['arrow', 'cone', 'ship', 'ship', 'tower', 'zone']);
  assert.deepEqual(d.box(shapes.find((s) => s.tool === 'zone')), { x: 220, y: 220, w: 160, h: 160 });
  assert.equal(d.groupOf(shapes.find((s) => s.id === 'a')), 'Flank');
  assert.equal(d.groupOf(shapes.find((s) => s.id === 'p')), 'Mainline');
  // Saved again, the old lists are gone and nothing is doubled.
  assert.equal(d.readPlan(shapes, { wind }).shapes.length, 6);
  assert.deepEqual(d.readPlan([{ tool: 'arrow', points: [[1, null]] }, null, { tool: 'nope', points: [[1, 1]] }], 'x'), { shapes: [], wind: 90 });
});
test('undo and redo walk the same steps, and a slider drag is one step', () => {
  let h = d.noHistory(), v = 0;
  const change = (n, tag, at, merge) => ((h = d.remember(h, v, tag, at, merge)), (v = n));
  change(1, null, 1000); change(2, 'wind', 2000); change(3, 'wind', 2200); change(4, 'wind', 9000); change(5, null, 9100); change(6, null, 9200, true);
  const seen = [];
  for (let r; (r = d.stepBack(h, v)); ) { h = r.history; v = r.value; seen.push(v); }
  assert.deepEqual(seen, [4, 3, 1, 0]);
  const again = [];
  for (let r; (r = d.stepForward(h, v)); ) { h = r.history; v = r.value; again.push(v); }
  assert.deepEqual(again, [1, 3, 4, 6]);
});
test('the weather gauge reads ship markers', () => {
  const ships = [shape('ship', [[100, 450]]), shape('ship', [[1000, 450]], { layer: 'Enemy' })];
  assert.equal(d.weatherGauge(ships, 90).holder, 'friendly');
  assert.equal(d.weatherGauge(ships, 270).holder, 'enemy');
  assert.equal(d.weatherGauge(ships.slice(0, 1), 90).holder, null);
});
