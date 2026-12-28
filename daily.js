// Daily run: grade old paper picks, project tonight, compare with Kalshi, write today.html.
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { syncGames, schedule, injuries, roster } from './lib/espn.js';
import { openMarkets, gameKey } from './lib/kalshi.js';
import { Season, simulate } from './lib/model.js';
import { blend, bestSide, likeliest } from './lib/blend.js';
import { STAT_NAMES } from './lib/check.js';
import * as picks from './lib/picks.js';
import { ROOT, DATA, CACHE, readJSON, writeJSON, normName, etDate, pool } from './lib/util.js';

const WATCH = 10; // biggest model-vs-market gaps logged each day, to keep testing the model
const cal = readJSON(path.join(DATA, 'calibration.json'), null);
if (!cal) { console.error('Run "node backtest.js" first.'); process.exit(1); }
const now = new Date(), today = etDate(now);
const S = new Season(); for (const g of await syncGames(console.log)) S.add(g);
let log = await picks.grade(picks.load());

const games = (await schedule(today.replaceAll('-', ''))).filter(g => g.state === 'pre' && Date.parse(g.tip) > +now);
const [mk, inj] = await Promise.all([openMarkets(), injuries()]);
const by = Object.groupBy(mk, m => m.key), rows = [], view = [], players = []; let unmatched = new Set();
for (const g of games) {
  const props = by[gameKey(g)] ?? [], proj = new Map(), teams = [];
  await pool([[g.away, g.home], [g.home, g.away]], 2, async ([a, b]) => {
    const on = new Map((await roster(a.id)).map(p => [p.id, p]));
    const out = new Set([...on.keys()].filter(id => /out|doubtful|suspen/i.test(inj.get(id)?.status ?? '')));
    const t = S.projectTeam(a.id, b.id, out, on);
    const absent = t.absent.filter(p => p.min >= 12).sort((x, y) => y.min - x.min);
    teams.push({ abbr: a.abbr, out: absent.map(p => p.name), dtd: [...on.values()].filter(p => inj.get(p.id)?.status === 'Day-To-Day').map(p => p.name) });
    for (const id of out) players.push({ id, name: on.get(id).name, team: a.abbr, out: true, injury: { status: inj.get(id).status, note: inj.get(id).note } });
    for (const p of t.players) proj.set(normName(p.name), { ...p, abbr: a.abbr, opp: b, home: a === g.home, absent });
  });
  const quotes = Object.groupBy(props.filter(m => m.bid > 0 && m.ask < 1 && m.ask - m.bid <= 0.0601), m => normName(m.name) + '|' + m.stat);
  for (const [nm, p] of proj) {
    const e = { id: p.id, name: p.name, team: p.abbr, opp: p.opp.abbr, game: `${g.away.abbr} @ ${g.home.abbr}`, min: +p.min.toFixed(1), injury: inj.has(p.id) ? { status: inj.get(p.id).status, note: inj.get(p.id).note } : null };
    if (p.games >= 5) {
      p.prob ??= simulate(p); e.stats = {};
      for (const s of Object.keys(STAT_NAMES)) {
        const model = []; for (let l = 1; l < 129; l++) { const v = p.prob(s, l); if (v < 0.002) break; model.push(+v.toFixed(4)); }
        e.stats[s] = { model, quotes: (quotes[nm + '|' + s] ?? []).sort((a, b) => a.line - b.line).map(m => [m.line, +blend(cal.blend, p.prob(s, m.line), (m.bid + m.ask) / 2).toFixed(4)]) };
      }
    }
    players.push(e);
  }
  view.push({ name: `${g.away.abbr} @ ${g.home.abbr}`, tip: g.tip, spread: g.spread, total: g.total, props: props.length, teams });
  const lines = Object.groupBy(props, m => normName(m.name) + '|' + m.stat);
  for (const ms of Object.values(lines)) {
    const p = proj.get(normName(ms[0].name)), stat = ms[0].stat;
    if (!p) { unmatched.add(ms[0].name); continue; }
    if (p.games < 5) continue;
    p.prob ??= simulate(p);
    const ls = ms.filter(m => m.bid > 0 && m.ask > 0 && m.ask < 1).sort((a, b) => a.line - b.line).map(m => {
      const mid = (m.bid + m.ask) / 2, model = p.prob(stat, m.line), bl = blend(cal.blend, model, mid);
      return { ticker: m.ticker, line: m.line, bid: m.bid, ask: m.ask, vol: m.vol, askSize: m.askSize, noAskSize: m.noAskSize, model, blend: bl,
        usable: m.ask - m.bid <= 0.0601 && mid >= 0.05 && mid <= 0.95, raw: bestSide(model, m.bid, m.ask), net: bestSide(bl, m.bid, m.ask) };
    });
    const ok = ls.filter(l => l.usable); if (!ok.length) continue;
    const top = ok.reduce((a, b) => b.raw.edge > a.raw.edge ? b : a), bestNet = ok.reduce((a, b) => b.net.edge > a.net.edge ? b : a);
    const val = e => stat === 'pra' ? e.pts + e.reb + e.ast : e[stat], played = p.log.filter(e => e.min > 0);
    const avg = (a, f) => a.reduce((s, e) => s + f(e), 0) / a.length, i = inj.get(p.id);
    rows.push({ id: p.id, name: p.name, team: p.abbr, opp: p.opp.abbr, home: p.home, game: `${g.away.abbr} @ ${g.home.abbr}`, tip: g.tip, stat,
      mean: stat === 'pra' ? p.mean.pts + p.mean.reb + p.mean.ast : p.mean[stat], min: p.min,
      season: avg(played, val), seasonMin: avg(played, e => e.min), last5: avg(played.slice(-5), val), last5Min: avg(played.slice(-5), e => e.min),
      oppF: stat === 'pra' ? null : S.oppFactor(p.opp.id, stat), absent: p.absent.map(a => a.name), injury: i ? { status: i.status, note: i.note } : null,
      recent: played.slice(-10).map(e => ({ d: e.date, o: (e.home ? 'vs ' : '@ ') + e.opp, v: val(e), m: e.min })), lines: ls, top: top.line, net: bestNet.line });
  }
}
const pick = (group, r, l, s) => ({ id: [today, group, r.id, r.stat].join(':'), date: today, group, logged: now.toISOString(), ticker: l.ticker, name: r.name, team: r.team, game: r.game, stat: r.stat, line: l.line, side: s.side, cost: +s.cost.toFixed(4), p: +s.p.toFixed(4), edge: +s.edge.toFixed(4), result: null });
const at = (r, k) => r.lines.find(l => l.line === r[k]);
const qualified = rows.filter(r => at(r, 'net').net.edge > 0).map(r => pick('edge', r, at(r, 'net'), at(r, 'net').net));
const had = log.filter(p => p.date === today && p.group === 'watch').length;
const watch = rows.map(r => pick('watch', r, at(r, 'top'), at(r, 'top').raw)).filter(p => p.edge > 0).sort((a, b) => b.edge - a.edge).filter(p => !log.some(q => q.id === p.id)).slice(0, Math.max(0, WATCH - had));
const flat = rows.flatMap(r => r.lines.filter(l => l.usable).map(l => ({ id: r.id, who: r.id, game: r.game, ticker: l.ticker, name: r.name, team: r.team, opp: r.opp, home: r.home, stat: r.stat, injury: r.injury?.status ?? null, line: l.line, bid: l.bid, ask: l.ask, mid: (l.bid + l.ask) / 2, model: l.model })));
const top = Object.fromEntries([-250, -200, -150, -110, 100].map(o => [o, likeliest(flat, cal.blend, 10, o)]));
const had10 = log.some(p => p.date === today && p.group === 'top10');
const top10 = had10 ? [] : top[-250].map(t => pick('top10', t, t, t));
// Log once a day, close to the first tip, when prices and injury news are settled.
const soon = games.length && Math.min(...games.map(g => Date.parse(g.tip))) - now < 2 * 3600e3;
if (process.env.CI && soon) log = picks.record(log, [...qualified, ...top10, ...watch]);

writeJSON(path.join(CACHE, 'tonight.json'), { today, built: now.toISOString(), players, top });
const data = { top, players, today, built: now.toISOString(), games: view, rows, log: log.slice(-300), sum: { edge: picks.summary(log, 'edge'), top10: picks.summary(log, 'top10'), watch: picks.summary(log, 'watch') },
  cal: { w: cal.blend.w, through: cal.through, report: { split: cal.report.split, test: cal.report.test, games: cal.report.games, logloss: cal.report.logloss, picks: cal.report.picks, top: cal.report.top, perStat: cal.report.perStat } } };
const html = fs.readFileSync(path.join(ROOT, 'template.html'), 'utf8').replace('/*CHECK*/', () => fs.readFileSync(path.join(ROOT, 'lib/check.js'), 'utf8').replace(/^export /gm, ''))
  .replace('/*DATA*/null', () => JSON.stringify(data).replace(/</g, '\\u003c'));
const file = path.join(ROOT, 'today.html'); fs.writeFileSync(file, html);
console.log(`${games.length} games, ${rows.length} player props, ${qualified.length} with a net edge after blending and fees, ${process.env.CI && soon ? top10.length + watch.length : 0} paper picks logged`);
if (unmatched.size) console.log('No model data for:', [...unmatched].join(', '));
console.log('Wrote', file);
if (process.argv.includes('--open')) exec(`start "" "${file}"`);
