// Projection model: minutes x per-minute rate, adjusted for opponent and absent teammates,
// then simulated so every line (and points+rebounds+assists) comes from one joint distribution.
export const STATS = ['pts', 'reb', 'ast', 'tpm', 'stl', 'blk'];

export const PARAMS = {
  minHalf: 5,        // games; half-life of the minutes average
  rateHalf: 40,      // games; half-life of the per-minute rates
  prior: { pts: 120, reb: 120, ast: 120, tpm: 250, stl: 400, blk: 300 }, // minutes of position-average mixed in
  oppPrior: 12,      // games of league-average mixed into opponent factors
  minutesFill: 0.4,  // how much of a team's missing minutes flows to those available
  usageFill: 0.2,    // how much of a team's missing production flows to those available
  // Extra game-to-game spread in the rate (squared coefficient of variation), set from games through Dec 5
  disp: { pts: 0.14, reb: 0.025, ast: 0.02, tpm: 0.03, stl: 0.05, blk: 0.05 },
};

const LEAGUE_RATE = { pts: 0.47, reb: 0.18, ast: 0.11, tpm: 0.055, stl: 0.034, blk: 0.02 };

/** Rolling view of the season. Feed games in order with add(); project() only sees what was added. */
export class Season {
  constructor(params = PARAMS) {
    this.p = params; this.players = new Map(); this.teams = new Map(); this.pos = {}; this.league = this.#tot();
  }
  #tot() { return { min: 0, ...Object.fromEntries(STATS.map(s => [s, 0])) }; }
  team(id) {
    if (!this.teams.has(id)) this.teams.set(id, { id, games: 0, last: null, allowed: this.#tot(), made: this.#tot() });
    return this.teams.get(id);
  }
  add(g) {
    for (const [me, opp] of [[g.home, g.away], [g.away, g.home]]) {
      const t = this.team(me.id), o = this.team(opp.id);
      t.games++; t.last = g.date;
      for (const r of g.rows) {
        if (r.team !== me.id) continue;
        if (!this.players.has(r.id)) this.players.set(r.id, { id: r.id, name: r.name, log: [] });
        const pl = this.players.get(r.id);
        pl.team = me.id; pl.pos = r.pos;
        const e = { date: g.date, opp: opp.abbr, home: me === g.home, teamGame: t.games };
        for (const k of ['min', 'start', ...STATS]) e[k] = r[k];
        pl.log.push(e);
        const pos = this.pos[r.pos] ??= this.#tot();
        for (const k of ['min', ...STATS]) { o.allowed[k] += r[k]; t.made[k] += r[k]; pos[k] += r[k]; this.league[k] += r[k]; }
      }
    }
  }
  posRate(pos, s) {
    const x = this.pos[pos], L = this.league;
    const lg = (L[s] + LEAGUE_RATE[s] * 2000) / (L.min + 2000);
    return x ? (x[s] + lg * 2000) / (x.min + 2000) : lg;
  }
  /** Player baseline before any context. */
  base(pl) {
    const played = pl.log.filter(e => e.min > 0); if (!played.length) return null;
    const { minHalf, rateHalf, prior } = this.p, n = played.length;
    let w = 0, m = 0;
    played.forEach((e, i) => { const k = 0.5 ** ((n - 1 - i) / minHalf); w += k; m += k * e.min; });
    const min = m / w;
    let v = 0; played.forEach((e, i) => { v += 0.5 ** ((n - 1 - i) / minHalf / 2) * (e.min - min) ** 2; });
    let vw = 0; played.forEach((e, i) => { vw += 0.5 ** ((n - 1 - i) / minHalf / 2); });
    const sd = Math.sqrt((v + 5 * 36) / (vw + 5));
    const rate = {};
    for (const s of STATS) {
      let a = 0, b = 0;
      played.forEach((e, i) => { const k = 0.5 ** ((n - 1 - i) / rateHalf); a += k * e[s]; b += k * e.min; });
      rate[s] = (a + prior[s] * this.posRate(pl.pos, s)) / (b + prior[s]);
    }
    return { min, sd, rate, games: n };
  }
  oppFactor(oppId, s) {
    const o = this.team(oppId), k = this.p.oppPrior, perGame = this.league[s] / Math.max(1, this.league.min / 240);
    return perGame ? (o.allowed[s] + k * perGame) / ((o.games + k) * perGame) : 1;
  }
  /**
   * Project everyone on `teamId` who is not in `out` (a Set of player ids).
   * `on` optionally limits the team to a known roster.
   */
  projectTeam(teamId, oppId, out, on = null) {
    const t = this.team(teamId), avail = [], absent = [];
    for (const pl of this.players.values()) {
      if (on ? !on.has(pl.id) : pl.team !== teamId) continue;
      const b = this.base(pl); if (!b) continue;
      if (out.has(pl.id)) { absent.push({ id: pl.id, name: pl.name, min: b.min }); continue; }
      // How often he plays when the team does, over its last 10 games (long absences count as returning).
      const recent = pl.log.filter(e => e.teamGame > t.games - 10), pp = recent.length ? recent.filter(e => e.min > 0).length / recent.length : 0.5;
      avail.push({ pl, b, freq: b.min >= 20 ? Math.max(pp, 0.9) : pp });
    }
    const sum = f => avail.reduce((a, x) => a + f(x) * x.freq, 0);
    const total = sum(x => x.b.min);
    const mf = total ? Math.min(1.25, Math.max(0.85, (240 / total) ** this.p.minutesFill)) : 1;
    const uf = {};
    for (const s of STATS) {
      const have = sum(x => x.b.min * mf * x.b.rate[s]), usual = t.games ? t.made[s] / t.games : 0;
      uf[s] = have && usual && s !== 'stl' && s !== 'blk' ? Math.min(1.15, Math.max(0.9, (usual / have) ** this.p.usageFill)) : 1;
    }
    return { absent, players: avail.map(({ pl, b }) => {
      const min = Math.min(b.min * mf, Math.max(38.5, b.min)), mean = {};
      for (const s of STATS) mean[s] = min * b.rate[s] * uf[s] * this.oppFactor(oppId, s);
      return { id: pl.id, name: pl.name, pos: pl.pos, team: teamId, games: b.games, baseMin: b.min, min, sd: b.sd, mean, log: pl.log };
    }) };
  }
}

// ---- simulation ----
export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
function gamma(k, r) { // Marsaglia-Tsang, k >= 1 here because dispersion stays below 1
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) { const x = gauss(r), v = (1 + c * x) ** 3; if (v > 0 && Math.log(1 - r()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v; }
}
function poisson(l, r) {
  if (l > 40) return Math.max(0, Math.round(l + Math.sqrt(l) * gauss(r)));
  const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1;
}

/** Returns prob(stat, line): chance of at least `line`, from n simulated games. */
export function simulate(proj, disp = PARAMS.disp, n = 10000) {
  const r = rng(Number(proj.id) || 1), hist = {}, keys = [...STATS, 'pra', 'pr', 'pa', 'ra'];
  for (const s of keys) hist[s] = new Uint32Array(130);
  for (let i = 0; i < n; i++) {
    const m = Math.min(46, Math.max(1, proj.min + proj.sd * gauss(r))) / proj.min, v = {};
    for (const s of STATS) {
      const k = 1 / disp[s], x = Math.min(129, poisson(proj.mean[s] * m * gamma(k, r) / k, r));
      hist[s][x]++; v[s] = x;
    }
    const add = (k, x) => hist[k][Math.min(129, x)]++;
    add('pra', v.pts + v.reb + v.ast); add('pr', v.pts + v.reb); add('pa', v.pts + v.ast); add('ra', v.reb + v.ast);
  }
  for (const s of keys) { const h = hist[s]; for (let i = 128; i >= 0; i--) h[i] += h[i + 1]; }
  return (s, line) => (hist[s][Math.min(129, line)] + 0.5) / (n + 1);
}

export const logit = p => Math.log(p / (1 - p));
export const expit = x => 1 / (1 + Math.exp(-x));
