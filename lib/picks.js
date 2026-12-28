import path from 'node:path';
import { fee, market } from './kalshi.js';
import { DATA, readJSON, writeJSON, pool } from './util.js';
const FILE = path.join(DATA, 'picks.json');
// Only the online run saves the record, so a local run can't conflict with it.
const save = v => { if (process.env.CI) writeJSON(FILE, v); };
export const load = () => readJSON(FILE, []);

/** Add today's paper picks. The first price logged for a pick stands; reruns never rewrite it. */
export function record(log, picks) {
  const seen = new Set(log.map(p => p.id));
  const add = picks.filter(p => !seen.has(p.id));
  const all = [...log, ...add]; save(all); return all;
}
export function settle(p, m) {
  if (!['finalized', 'settled', 'determined'].includes(m.status)) return p;
  if (m.result !== 'yes' && m.result !== 'no') return m.result ? { ...p, result: 'void', pnl: 0 } : p;
  const win = m.result === p.side;
  return { ...p, result: win ? 'win' : 'loss', pnl: (win ? 1 : 0) - p.cost - fee(p.cost) };
}
export async function grade(log) {
  const out = await pool(log, 3, async p => p.result ? p : settle(p, await market(p.ticker).catch(() => ({}))));
  save(out); return out;
}
export function summary(log, group) {
  const g = log.filter(p => p.group === group), d = g.filter(p => p.result === 'win' || p.result === 'loss');
  return { n: g.length, graded: d.length, wins: d.filter(p => p.result === 'win').length, pnl: d.reduce((s, p) => s + p.pnl, 0) };
}
