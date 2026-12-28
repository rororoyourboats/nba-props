// Walk-forward backtest. Each game is projected only from earlier games, then compared with
// Kalshi's quote 5-10 minutes before tip. Blend is fitted before SPLIT and scored after it.
import path from 'node:path';
import { syncGames } from './lib/espn.js';
import { syncSettled, gameKey, fee } from './lib/kalshi.js';
import { chance } from './lib/check.js';
import { Season, simulate, rng } from './lib/model.js';
import { blend, fitBlend, bestSide, likeliest } from './lib/blend.js';
import { DATA, normName, writeJSON } from './lib/util.js';

const SPLIT = '2026-12-06';
const games = await syncGames(console.log);
const by = Object.groupBy(await syncSettled(games, console.log), r => r.key);
const S = new Season(), rows = [];
for (const g of games) {
  const props = by[gameKey(g)];
  if (props) {
    const proj = new Map();
    for (const [a, b] of [[g.home, g.away], [g.away, g.home]]) {
      const act = new Map(g.rows.filter(r => r.team === a.id).map(r => [r.id, r]));
      const out = new Set([...S.players.values()].filter(p => p.team === a.id && !(act.get(p.id)?.min > 0)).map(p => p.id));
      for (const p of S.projectTeam(a.id, b.id, out).players) proj.set(normName(p.name), p);
    }
    for (const r of props) {
      const p = proj.get(normName(r.name)), spread = r.ask - r.bid, mid = (r.ask + r.bid) / 2;
      if (!p || p.games < 5 || spread > 0.0601 || mid < 0.05 || mid > 0.95) continue;
      p.prob ??= simulate(p, undefined, 5000);
      rows.push({ date: g.date, key: r.key, stat: r.stat, who: p.id, line: r.line, bid: r.bid, ask: r.ask, mid, vol: r.vol, won: +r.won, model: p.prob(r.stat, r.line) });
    }
  }
  S.add(g);
}
const train = rows.filter(r => r.date < SPLIT), test = rows.filter(r => r.date >= SPLIT);
const ll = (rs, f) => rs.reduce((s, r) => { const p = f(r); return s - Math.log(r.won ? p : 1 - p); }, 0) / rs.length;
const c = fitBlend(train);
console.log(`train ${train.length}, test ${test.length}`, 'blend', c);

/** Mean of per-row values with a 95% interval from resampling whole games. */
function boot(rs, f) {
  const g = Object.values(Object.groupBy(rs, r => r.key)).map(x => [x.reduce((s, r) => s + f(r), 0), x.length]), r = rng(7), v = [];
  for (let i = 0; i < 2000; i++) { let a = 0, b = 0; for (let j = 0; j < g.length; j++) { const x = g[r() * g.length | 0]; a += x[0]; b += x[1]; } v.push(a / b); }
  v.sort((a, b) => a - b); return [rs.reduce((s, r) => s + f(r), 0) / rs.length, v[50], v[1949]];
}
const L = (r, p) => -Math.log(r.won ? p : 1 - p);
const report = { split: SPLIT, train: train.length, test: test.length, games: new Set(test.map(r => r.key)).size,
  logloss: { market: ll(test, r => r.mid), model: ll(test, r => r.model), blend: ll(test, r => blend(c, r.model, r.mid)) },
  gain: boot(test, r => L(r, r.mid) - L(r, blend(c, r.model, r.mid))), byStat: {}, picks: [], calib: [] };
for (const s of ['pts', 'reb', 'ast', 'tpm', 'pra', 'stl', 'blk']) {
  const t = test.filter(r => r.stat === s); if (!t.length) continue;
  report.byStat[s] = { n: t.length, market: ll(t, r => r.mid), model: ll(t, r => r.model), blend: ll(t, r => blend(c, r.model, r.mid)), wTrain: fitBlend(train.filter(r => r.stat === s)).w };
}
for (let i = 0; i < 10; i++) { const t = test.filter(r => (r.model * 10 | 0) === i); report.calib.push([i / 10, t.length, t.reduce((s, r) => s + r.model, 0) / t.length, t.reduce((s, r) => s + r.won, 0) / t.length, t.reduce((s, r) => s + r.mid, 0) / t.length].map(x => +x.toFixed(3))); }
/** One bet per player and stat: the line with the largest net edge. */
export function picksFrom(rs, prob, min) {
  const best = new Map();
  for (const r of rs) { const b = bestSide(prob(r), r.bid, r.ask); if (b.edge < min) continue;
    const k = r.key + r.who + r.stat; if (!best.has(k) || best.get(k).edge < b.edge) best.set(k, { ...r, ...b }); }
  return [...best.values()].map(b => ({ ...b, pnl: (b.side === 'yes' ? b.won : 1 - b.won) - b.cost - fee(b.cost) }));
}
for (const [name, f] of [['blend', r => blend(c, r.model, r.mid)], ['model alone', r => r.model]]) for (const min of [0, 0.01, 0.02, 0.03, 0.05]) {
  const p = picksFrom(test, f, min); if (!p.length) { report.picks.push({ name, min, n: 0 }); continue; }
  const [m, lo, hi] = boot(p, r => r.pnl);
  report.picks.push({ name, min, n: p.length, win: p.filter(x => x.pnl > 0).length / p.length, cents: m * 100, lo: lo * 100, hi: hi * 100, claimed: p.reduce((s, x) => s + x.edge, 0) / p.length * 100, cost: p.reduce((s, x) => s + x.cost, 0) / p.length, no: p.filter(x => x.side === 'no').length / p.length });
}
// Second, separate check: one blend per stat, also fitted only on the training games.
const cs = Object.fromEntries(Object.keys(report.byStat).map(s => [s, fitBlend(train.filter(r => r.stat === s))]));
report.perStat = Object.keys(cs).map(s => {
  const t = test.filter(r => r.stat === s), f = r => blend(cs[s], r.model, r.mid), p = picksFrom(t, f, 0);
  const g = boot(t, r => L(r, r.mid) - L(r, f(r))).map(x => +(x * 1000).toFixed(2)), b = p.length > 20 ? boot(p, r => r.pnl).map(x => +(x * 100).toFixed(1)) : [];
  return { stat: s, w: +cs[s].w.toFixed(3), gain: g[0], gLo: g[1], gHi: g[2], bets: p.length, cents: b[0], lo: b[1], hi: b[2] };
});
console.table(report.perStat);
console.log(JSON.stringify(report.logloss), 'gain', report.gain); console.table(report.byStat); console.table(report.picks); console.table(report.calib);
// Does the daily top 10 hit as often as it claims?
const evalTop = (rs, cap) => {
  const p = Object.values(Object.groupBy(rs, r => r.date)).flatMap(d => likeliest(d, c, 10, cap)).map(r => ({ ...r, hit: r.side === 'yes' ? r.won : 1 - r.won }));
  const [hit, lo, hi] = boot(p, r => r.hit), [pnl, pl, ph] = boot(p, r => r.hit - r.cost - fee(r.cost));
  return { cap, n: p.length, odds: p.reduce((s, r) => s + r.all, 0) / p.length, said: p.reduce((s, r) => s + r.p, 0) / p.length, hit, lo, hi, cents: pnl * 100, cLo: pl * 100, cHi: ph * 100 };
};
for (const [k, rs] of [['tuning period', train], ['test period', test]]) { console.log(k); console.table([-250, -200, -150, -110, 100].map(o => evalTop(rs, o))); }
report.top = [-250, -200, -150, -110, 100].map(o => evalTop(rows, o));
console.table(report.top);
// Lines Kalshi doesn't quote: hide each inner line, rebuild it from its neighbours, and score that.
{
  const hidden = [];
  for (const g of Object.values(Object.groupBy(test, r => r.key + r.who + r.stat))) {
    g.sort((a, b) => a.line - b.line);
    for (let i = 1; i < g.length - 1; i++) {
      const o = g.filter((_, j) => j !== i), model = []; for (const r of g) model[r.line - 1] = r.model;
      hidden.push({ ...g[i], est: chance({ model, quotes: o.map(r => [r.line, blend(c, r.model, r.mid)]) }, g[i].line).p });
    }
  }
  report.hidden = { n: hidden.length, est: ll(hidden, r => r.est), market: ll(hidden, r => r.mid), model: ll(hidden, r => r.model) }; console.log('hidden lines', report.hidden);
}
// Production weights use every game; the verdict above stays the untouched test result.
writeJSON(path.join(DATA, 'calibration.json'), { blend: fitBlend(rows), through: games.at(-1).date, report });
