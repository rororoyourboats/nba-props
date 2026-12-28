import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate, Season, STATS } from './lib/model.js';
import { bestSide, blend, fitBlend, likeliest } from './lib/blend.js';
import { fee, gameKey } from './lib/kalshi.js';
import { normName } from './lib/util.js';
import { settle } from './lib/picks.js';

test('names match across sources', () => {
  assert.equal(normName('Nikola Jokić'), normName('Nikola Jokic'));
  assert.equal(normName('Jaren Jackson Jr.'), normName('Jaren Jackson'));
  assert.equal(normName('Shai Gilgeous-Alexander'), normName('Shai Gilgeous Alexander'));
});
test('game key uses Kalshi abbreviations', () => assert.equal(gameKey({ date: '2026-12-28', away: { abbr: 'GS' }, home: { abbr: 'PHX' } }), '26DEC28GSWPHX'));
test('fee peaks at 50c', () => { assert.ok(Math.abs(fee(0.5) - 0.0175) < 1e-9); assert.ok(fee(0.1) < fee(0.5)); });
test('simulated chances fall as the line rises and match the mean', () => {
  const f = simulate({ id: 5, min: 34, sd: 5, mean: { pts: 25, reb: 7, ast: 5, tpm: 2, stl: 1, blk: 0.5 } });
  let ev = 0; for (let i = 1; i < 120; i++) { assert.ok(f('pts', i) >= f('pts', i + 1)); ev += f('pts', i); }
  assert.ok(Math.abs(ev - 25) < 0.6, `mean ${ev}`); assert.ok(f('pra', 30) > f('pts', 30));
});
test('best side nets out price and fee', () => {
  const y = bestSide(0.6, 0.5, 0.52); assert.equal(y.side, 'yes'); assert.ok(Math.abs(y.edge - (0.08 - fee(0.52))) < 1e-9);
  const n = bestSide(0.4, 0.5, 0.52); assert.equal(n.side, 'no'); assert.ok(Math.abs(n.cost - 0.5) < 1e-9);
  assert.ok(bestSide(0.51, 0.5, 0.52).edge < 0);
});
test('blend ignores the model at zero weight and fit recovers a known weight', () => {
  assert.ok(Math.abs(blend({ a: 0, b: 1, w: 0 }, 0.9, 0.5) - 0.5) < 1e-9);
  const rows = []; let s = 1; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 40000; i++) { const mid = 0.1 + 0.8 * r(), model = 0.1 + 0.8 * r(); rows.push({ mid, model, won: +(r() < blend({ a: 0, b: 1, w: 0.5 }, model, mid)) }); }
  assert.ok(Math.abs(fitBlend(rows).w - 0.5) < 0.05);
});
test('paper picks settle on the right side; voids cost nothing', () => {
  const p = { side: 'no', cost: 0.4 };
  assert.equal(settle(p, { status: 'finalized', result: 'no' }).result, 'win');
  assert.ok(settle(p, { status: 'finalized', result: 'yes' }).pnl < -0.4);
  assert.equal(settle(p, { status: 'finalized', result: 'scalar' }).pnl, 0);
  assert.equal(settle(p, { status: 'active', result: '' }).result, undefined);
});
test('losing a teammate raises the others\' projected minutes', () => {
  const S = new Season(), z = Object.fromEntries(STATS.map(s => [s, 2]));
  const side = t => Array.from({ length: 9 }, (_, i) => ({ id: t + i, name: t + i, pos: 'G', team: t, start: i < 5, min: 240 / 9, ...z }));
  for (let i = 0; i < 12; i++) S.add({ date: '2026-11-' + (i + 10), home: { id: 'A', abbr: 'A' }, away: { id: 'B', abbr: 'B' }, rows: [...side('A'), ...side('B')] });
  const m = out => S.projectTeam('A', 'B', new Set(out)).players.find(p => p.id === 'A1').min;
  assert.ok(m(['A0']) > m([]));
});
test('likeliest never lists odds worse than the limit after fees', () => {
  const r = (who, mid) => ({ who, mid, model: mid, bid: mid - 0.01, ask: mid + 0.01 }), c = { a: 0, b: 1, w: 0 };
  const out = likeliest([r(1, 0.94), r(2, 0.68), r(3, 0.33), r(4, 0.71)], c, 10, -250);
  assert.ok(out.every(x => x.all <= 250 / 350)); assert.deepEqual(out.slice(0, 2).map(x => [x.who, x.side]), [[2, 'yes'], [3, 'no']]);
});
