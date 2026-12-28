// Reads typed props and rates them. Self-contained: daily.js also inlines this file into the page.
export const normName = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[.'’`]/g, '').replace(/-/g, ' ').replace(/\s+(jr|sr|ii|iii|iv|v)$/, '').replace(/\s+/g, ' ').trim();
export const STAT_NAMES = { pts: 'points', reb: 'rebounds', ast: 'assists', tpm: 'threes', pra: 'pts+reb+ast', stl: 'steals', blk: 'blocks', pr: 'pts+reb', pa: 'pts+ast', ra: 'reb+ast' };
/** Cost per $1 payout implied by American odds (-250 is 0.714, +100 is 0.5), and back. */
export const oddsCost = o => o < 0 ? -o / (100 - o) : 100 / (100 + o);
export const toOdds = p => { const c = Math.min(0.99, Math.max(0.01, p)), o = Math.round(c >= 0.5 ? -100 * c / (1 - c) : 100 * (1 - c) / c); return o === -100 ? '+100' : o > 0 ? '+' + o : '−' + -o; };
const lo = p => Math.log(p / (1 - p)), ex = x => 1 / (1 + Math.exp(-x));

/** Kalshi-informed chance of reaching `line`. The model supplies the shape between quoted lines. */
export function chance(st, line) {
  if (line <= 0) return { p: 1, basis: 'certain' };
  const m = l => Math.min(0.999, Math.max(0.001, st.model[l - 1] ?? 0.001)), q = st.quotes;
  const hit = q.find(x => x[0] === line); if (hit) return { p: hit[1], basis: 'price' };
  if (!q.length) return { p: m(line), basis: 'model' };
  const gap = x => lo(x[1]) - lo(m(x[0])), a = q.filter(x => x[0] < line).at(-1), b = q.find(x => x[0] > line);
  const g = a && b ? gap(a) + (gap(b) - gap(a)) * (line - a[0]) / (b[0] - a[0]) : gap(a ?? b);
  let p = ex(lo(m(line)) + g);
  if (a) p = Math.min(p, a[1]); if (b) p = Math.max(p, b[1]);
  return { p, basis: a && b ? 'between' : 'beyond' };
}

function edits(a, b) {
  let r = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const n = [i]; for (let j = 1; j <= b.length; j++) n[j] = Math.min(r[j] + 1, n[j - 1] + 1, r[j - 1] + (a[i - 1] !== b[j - 1])); r = n; }
  return r[b.length];
}
function findPlayers(text, players) {
  const words = text.split(' ').filter(w => /^[a-z]{2,}$/.test(w)); if (!words.length) return [];
  let best = 0, out = [];
  for (const p of players) {
    const n = normName(p.name).split(' '), last = n.at(-1); let s = 0;
    for (const w of words) s += Math.max(...n.map(x => x === w ? (x === last ? 3 : 2) : w.length >= 5 && edits(w, x) <= (w.length >= 8 ? 2 : 1) ? (x === last ? 2 : 1) : 0));
    if (s > best) { best = s; out = [p]; } else if (s && s === best) out.push(p);
  }
  return out;
}

/** Parse free text such as "Jokic 25+ points, 10+ rebounds" (one prop per line or comma). */
export function parseProps(text, players) {
  let prev = null;
  return text.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean).map(raw => {
    let t = ' ' + raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’'`]/g, '').replace(/½/g, '.5') + ' ';
    const has = {}, eat = (k, re) => { t = t.replace(re, () => { has[k] = 1; return ' '; }); };
    eat('pra', /\bp(ts)? ?\+ ?r(ebs?)? ?\+ ?a(sts?)?\b|\bpra\b/g);
    eat('pr', /\bp(ts)? ?\+ ?r(ebs?)?\b/g); eat('pa', /\bp(ts)? ?\+ ?a(sts?)?\b/g); eat('ra', /\br(ebs?)? ?\+ ?a(sts?)?\b/g);
    eat('tpm', /\b(threes?( pointers?)?( made)?|3s|3 ?ptm?|3pm|3[ -]?pointers?( made)?|3[ -]?pt made)\b/g);
    t = t.replace(/(\d)([a-z])/g, '$1 $2').replace(/\b([ou])(\d)/g, '$1 $2');
    eat('pts', /\b(points?|pts?)\b/g); eat('reb', /\b(rebounds?|rebs?|boards?)\b/g); eat('ast', /\b(assists?|asts?|dimes?)\b/g);
    eat('stl', /\b(steals?|stls?)\b/g); eat('blk', /\b(blocks?|blks?)\b/g);
    const k = Object.keys(has), combo = { 'pts,reb,ast': 'pra', 'pts,reb': 'pr', 'pts,ast': 'pa', 'reb,ast': 'ra' };
    const stat = k.length === 1 ? k[0] : combo[['pts', 'reb', 'ast', 'stl', 'blk', 'tpm', 'pra', 'pr', 'pa', 'ra'].filter(x => has[x]).join()] ?? null;
    const under = /\b(under|less|lower|no|u)\b/.test(t), over = /\b(over|more|higher|o)\b/.test(t), num = t.match(/\d+(\.\d+)?/), plus = /\d\s*\+/.test(t);
    const nameText = normName(t.replace(/\b(under|less|lower|over|more|higher|than|yes|no|on|o|u|or|at|least|and|to|record|has|have|get|gets)\b/g, ' ').replace(/[\d.+]+/g, ' ').replace(/[^a-z \-]/g, ' '));
    let found = findPlayers(nameText, players);
    if (!nameText && prev) found = [prev];
    if (found.length === 1) prev = found[0]; else if (nameText) prev = null;
    const err = e => ({ raw, error: e });
    if (!found.length) return err(nameText ? `No player in tonight's games matches "${nameText}".` : 'Add a player name.');
    if (found.length > 1) return err(`Which player: ${found.slice(0, 4).map(p => p.name).join(' or ')}?`);
    if (!stat) return err('Add one stat, such as points, rebounds, assists, threes, steals, blocks or PRA.');
    if (!num) return err('Add a line, such as 25+ or over 24.5.');
    const x = +num[0], whole = Number.isInteger(x);
    // "over 25" needs 26; "25+" and a bare "25" need 25. "under 25" and "no on 25+" both mean 24 or fewer.
    const line = whole ? (over && !plus && !/at least|or more/.test(t) ? x + 1 : x) : Math.ceil(x);
    return { raw, player: found[0], stat, line, side: under ? 'under' : 'over', push: whole && (over || under) && !plus && !/or more/.test(t) };
  });
}

export function rate(prop) {
  if (prop.error) return prop;
  const { player: p, stat, line, side } = prop, what = side === 'over' ? `${line} or more ${STAT_NAMES[stat]}` : `${line - 1} or fewer ${STAT_NAMES[stat]}`;
  if (p.out) return { ...prop, what, error: `${p.name} is listed as ${p.injury?.status ?? 'out'} tonight.` };
  const st = p.stats?.[stat]; if (!st) return { ...prop, what, error: `Not enough games to rate ${p.name}.` };
  const c = chance(st, line), my = side === 'over' ? c.p : 1 - c.p, mo = st.model[line - 1] ?? 0;
  return { ...prop, what, p: my, model: side === 'over' ? mo : 1 - mo, basis: c.basis };
}
export const BASIS = { price: 'Kalshi price for this line', between: 'Between two Kalshi lines', beyond: 'Outside Kalshi’s lines: less certain', model: 'Model only, no Kalshi price: least certain', certain: 'Always true' };
