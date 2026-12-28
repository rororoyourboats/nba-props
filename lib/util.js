import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = path.join(ROOT, 'data');
export const CACHE = path.join(DATA, 'cache');
fs.mkdirSync(CACHE, { recursive: true });

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function getJSON(url, tries = 6) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (r.ok) return await r.json();
      last = new Error(`HTTP ${r.status} for ${url}`);
      if (r.status !== 429 && r.status < 500) { last.fatal = true; throw last; }
    } catch (e) { if (e.fatal) throw e; last = e; }
    await sleep(500 * 2 ** i);
  }
  throw last;
}

export function readJSON(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
export function writeJSON(file, value) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

/** Run fn over items with limited concurrency, preserving order. */
export async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

export { normName } from './check.js';

/** Calendar date in New York, YYYY-MM-DD: the NBA's and Kalshi's game date. */
export const etDate = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(d));
