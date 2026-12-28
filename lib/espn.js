import path from 'node:path';
import { getJSON, readJSON, writeJSON, pool, CACHE, etDate } from './util.js';

const S = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/';
const GAMES = path.join(CACHE, 'games.json');

export function seasonMonths(now = new Date()) {
  const [y, m] = etDate(now).split('-').map(Number);
  const start = m >= 10 ? y : y - 1, out = [];
  for (let yy = start, mm = 10; yy < y || (yy === y && mm <= m); mm === 12 ? (yy++, mm = 1) : mm++)
    out.push(`${yy}${String(mm).padStart(2, '0')}`);
  return out;
}

function parseEvent(e) {
  const c = e.competitions[0], o = c.odds?.[0];
  const side = h => { const t = c.competitors.find(x => x.homeAway === h).team; return { id: t.id, abbr: t.abbreviation, name: t.displayName }; };
  return { id: e.id, tip: e.date, date: etDate(e.date), home: side('home'), away: side('away'),
    state: e.status.type.state, done: !!e.status.type.completed, seasonType: e.season?.type,
    spread: o?.spread ?? null, total: o?.overUnder ?? null };
}

export async function schedule(dates) {
  const j = await getJSON(`${S}scoreboard?dates=${dates}&limit=500`);
  return j.events.map(parseEvent);
}

function parseBox(j) {
  const rows = [];
  for (const t of j.boxscore?.players ?? []) {
    const st = t.statistics?.[0]; if (!st) continue;
    const at = k => st.keys.indexOf(k);
    const [im, ip, i3, ir, ia, is, ib] = ['minutes', 'points', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'rebounds', 'assists', 'steals', 'blocks'].map(at);
    for (const a of st.athletes) {
      const s = a.stats ?? [], min = +s[im] || 0;
      rows.push({ id: a.athlete.id, name: a.athlete.displayName, pos: (a.athlete.position?.abbreviation ?? 'F').slice(-1), team: t.team.id,
        start: !!a.starter, min, pts: +s[ip] || 0, tpm: +(s[i3] ?? '0').split('-')[0] || 0,
        reb: +s[ir] || 0, ast: +s[ia] || 0, stl: +s[is] || 0, blk: +s[ib] || 0 });
    }
  }
  return rows;
}

/** All completed regular-season/playoff games this season with player lines. Incremental. */
export async function syncGames(log = () => {}) {
  const have = new Map(readJSON(GAMES, []).map(g => [g.id, g]));
  const events = (await pool(seasonMonths(), 3, schedule)).flat();
  const need = events.filter(e => e.done && e.seasonType >= 2 && !have.has(e.id));
  log(`${have.size} games cached, ${need.length} to download`);
  let n = 0;
  await pool(need, 8, async e => {
    const rows = parseBox(await getJSON(`${S}summary?event=${e.id}`));
    if (rows.filter(r => r.min > 0).length < 10) { log(`skipping ${e.id}: box score incomplete`); return; }
    have.set(e.id, { ...e, rows });
    if (++n % 100 === 0) { log(`  ${n}/${need.length}`); writeJSON(GAMES, [...have.values()]); }
  });
  const games = [...have.values()].sort((a, b) => a.tip.localeCompare(b.tip) || a.id.localeCompare(b.id));
  writeJSON(GAMES, games);
  return games;
}

export async function injuries() {
  const j = await getJSON(`${S}injuries`), out = new Map();
  for (const t of j.injuries) for (const i of t.injuries) {
    const id = i.athlete.links?.map(l => l.href?.match(/\/id\/(\d+)/)?.[1]).find(Boolean) ?? i.athlete.headshot?.href?.match(/(\d+)\.png/)?.[1];
    if (id && !out.has(id)) out.set(id, { id, name: i.athlete.displayName, team: t.id, status: i.status,
      note: i.shortComment ?? '', date: i.date });
  }
  return out;
}

export async function roster(teamId) {
  const j = await getJSON(`${S}teams/${teamId}/roster`);
  return j.athletes.map(a => ({ id: a.id, name: a.displayName, pos: (a.position?.abbreviation ?? 'F').slice(-1) }));
}
