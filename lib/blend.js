import { oddsCost } from './check.js';
import { logit, expit } from './model.js';
import { fee } from './kalshi.js';

/** Blended probability: market log-odds, plus a fitted share of the model's disagreement. */
export const blend = (c, model, mid) => expit(c.a + c.b * logit(mid) + c.w * (logit(model) - logit(mid)));

/** Fit a, b, w by logistic regression (Newton). rows: {model, mid, won} */
export function fitBlend(rows) {
  let t = [0, 1, 0];
  for (let it = 0; it < 25; it++) {
    const g = [0, 0, 0], H = [[1e-6, 0, 0], [0, 1e-6, 0], [0, 0, 1e-6]];
    for (const r of rows) {
      const l = logit(r.mid), x = [1, l, logit(r.model) - l], p = expit(x[0] * t[0] + x[1] * t[1] + x[2] * t[2]), v = p * (1 - p);
      for (let i = 0; i < 3; i++) { g[i] += (r.won - p) * x[i]; for (let j = 0; j < 3; j++) H[i][j] += v * x[i] * x[j]; }
    }
    const d = solve(H, g); t = t.map((x, i) => x + d[i]);
    if (Math.max(...d.map(Math.abs)) < 1e-9) break;
  }
  return { a: t[0], b: t[1], w: t[2] };
}
function solve(A, b) {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < 3; i++) {
    let p = i; for (let k = i + 1; k < 3; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
    [M[i], M[p]] = [M[p], M[i]];
    for (let k = 0; k < 3; k++) if (k !== i) { const f = M[k][i] / M[i][i]; for (let j = i; j < 4; j++) M[k][j] -= f * M[i][j]; }
  }
  return M.map((r, i) => r[3] / r[i]);
}

/** The n likeliest bets paying `odds` or better after the fee, one per player. */
export function likeliest(rows, c, n = 10, odds = -250) {
  const best = new Map();
  for (const r of rows) {
    const b = blend(c, r.model, r.mid);
    for (const s of [{ side: 'yes', p: b, cost: r.ask }, { side: 'no', p: 1 - b, cost: 1 - r.bid }]) {
    const all = s.cost + fee(s.cost);
    if (all > oddsCost(odds) + 1e-9) continue;
    if (!best.has(r.who) || best.get(r.who).p < s.p) best.set(r.who, { ...r, ...s, edge: s.p - all, all });
    }
  }
  return [...best.values()].sort((a, b) => b.p - a.p).slice(0, n);
}

/** Better side to buy at the quoted ask, net of the taker fee. */
export function bestSide(p, bid, ask) {
  const no = 1 - bid, y = p - ask - fee(ask), n = 1 - p - no - fee(no);
  return y >= n ? { side: 'yes', cost: ask, p, edge: y } : { side: 'no', cost: no, p: 1 - p, edge: n };
}
