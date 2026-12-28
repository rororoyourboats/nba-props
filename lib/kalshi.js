import path from 'node:path';
import { getJSON, readJSON, writeJSON, pool, CACHE } from './util.js';

const K = 'https://api.elections.kalshi.com/trade-api/v2';
export const SERIES = { pts: 'KXNBAPTS', reb: 'KXNBAREB', ast: 'KXNBAAST', tpm: 'KXNBA3PT', pra: 'KXNBAPRA', stl: 'KXNBASTL', blk: 'KXNBABLK' };
const FIX = { GS: 'GSW', NO: 'NOP', NY: 'NYK', SA: 'SAS', UTAH: 'UTA', WSH: 'WAS' };
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** 26DEC28CLEBOS style key shared by every prop series for a game. */
export function gameKey(g) {
  const [y, m, d] = g.date.split('-'), a = t => FIX[t.abbr] ?? t.abbr;
  return y.slice(2) + MON[m - 1] + d + a(g.away) + a(g.home);
}

/** Taker fee per contract in dollars (standard quadratic schedule, multiplier 1), before rounding. */
export const fee = p => 0.07 * p * (1 - p);

async function pages(base) {
  const out = []; let cursor = '';
  do {
    const j = await getJSON(base + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''));
    out.push(...(j.markets ?? [])); cursor = j.cursor;
  } while (cursor);
  return out;
}

function parse(m, stat) {
  const n = k => Number(m[k] || 0);
  return { ticker: m.ticker, key: m.event_ticker.split('-')[1], stat, name: m.yes_sub_title.replace(/:\s*\d+\+\s*$/, ''),
    line: Math.ceil(m.floor_strike), status: m.status, result: m.result, vol: n('volume_fp'),
    bid: n('yes_bid_dollars'), ask: n('yes_ask_dollars'), noAsk: n('no_ask_dollars'),
    askSize: n('yes_ask_size_fp'), noAskSize: n('yes_bid_size_fp') };
}

export async function openMarkets() {
  return (await pool(Object.entries(SERIES), 2, async ([stat, s]) =>
    (await pages(`${K}/markets?series_ticker=${s}&status=open&limit=1000`)).map(m => parse(m, stat)))).flat();
}

export const market = async ticker => { const { market: m } = await getJSON(`${K}/markets/${ticker}`); return { status: m.status, result: m.result }; };

/** Settled props with the last quote 5 to 10 minutes before scheduled tip. Incremental by game. */
export async function syncSettled(games, log = () => {}) {
  const file = path.join(CACHE, 'settled.json');
  const store = readJSON(file, { keys: {}, rows: [] });
  const byKey = new Map(games.map(g => [gameKey(g), g]));
  if ([...byKey.keys()].every(k => store.keys[k])) return store.rows;
  const fresh = [];
  for (const [stat, s] of Object.entries(SERIES)) {
    const seen = new Set();
    for (const u of [`${K}/markets?series_ticker=${s}&status=settled&limit=1000`, `${K}/historical/markets?series_ticker=${s}&limit=1000`]) {
      for (const m of await pages(u)) {
        if (seen.has(m.ticker) || m.floor_strike == null) continue; seen.add(m.ticker);
        const r = parse(m, stat);
        if (byKey.has(r.key) && !store.keys[r.key]) fresh.push(r);
      }
    }
    log(`  ${s}: ${seen.size} settled markets`);
  }
  const groups = Object.values(Object.groupBy(fresh.filter(r => r.result === 'yes' || r.result === 'no'), r => r.key));
  const batches = groups.flatMap(g => Array.from({ length: Math.ceil(g.length / 100) }, (_, i) => g.slice(i * 100, i * 100 + 100)));
  log(`  fetching pre-tip quotes in ${batches.length} batches`);
  let failed = 0;
  await pool(batches, 4, async b => {
    const tip = Date.parse(byKey.get(b[0].key).tip) / 1000;
    try {
      const j = await getJSON(`${K}/markets/candlesticks?market_tickers=${b.map(r => r.ticker).join(',')}&start_ts=${tip - 600}&end_ts=${tip - 300}&period_interval=1&include_latest_before_start=true`);
      const q = new Map(j.markets.map(m => [m.market_ticker, m.candlesticks.at(-1)]));
      for (const r of b) { const c = q.get(r.ticker); r.bid = +(c?.yes_bid?.close_dollars ?? 0); r.ask = +(c?.yes_ask?.close_dollars ?? 0); }
    } catch (e) { if (!failed++) log('  quote error: ' + e.message); b.bad = true; }
  });
  if (failed) log(`  ${failed}/${batches.length} quote batches failed`);
  const bad = new Set(batches.filter(b => b.bad).map(b => b[0].key));
  const got = fresh.filter(r => !bad.has(r.key) && r.bid > 0 && r.ask > 0 && r.ask < 1 && r.ask > r.bid)
    .map(({ ticker, key, stat, name, line, result, vol, bid, ask }) => ({ ticker, key, stat, name, line, won: result === 'yes', vol, bid, ask }));
  // Games in the last two days may still be settling, so they are looked at again next time.
  const old = Date.now() - 2 * 864e5;
  for (const [k, g] of byKey) if (!bad.has(k) && Date.parse(g.tip) < old) store.keys[k] = 1;
  const rows = [...store.rows, ...got];
  writeJSON(file, { keys: store.keys, rows: rows.filter(r => store.keys[r.key]) });
  return rows;
}
