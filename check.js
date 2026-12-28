// node check.js "Jokic over 24.5 points, Booker 5+ assists"   or   node check.js --top
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseProps, rate, BASIS, STAT_NAMES, toOdds } from './lib/check.js';
import { CACHE, ROOT, readJSON, etDate } from './lib/util.js';
const load = () => readJSON(path.join(CACHE, 'tonight.json'), null);
let t = load();
if (!t || t.today !== etDate(new Date()) || Date.now() - Date.parse(t.built) > 20 * 60e3) {
  console.error('Refreshing prices and injuries...'); execFileSync(process.execPath, ['daily.js'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] }); t = load();
}
const args = process.argv.slice(2), pc = x => (x * 100).toFixed(0) + '%';
if (args.includes('--top')) for (const p of t.top[-250]) console.log(`${pc(p.p)}  ${p.name} ${p.side === 'yes' ? p.line + ' or more' : p.line - 1 + ' or fewer'} ${STAT_NAMES[p.stat]}  odds ${toOdds(p.all)}${p.injury ? '  ' + p.injury : ''}`);
else for (const r of parseProps(args.join('\n'), t.players).map(rate))
  console.log(r.error ? `?    ${r.raw}: ${r.error}` : `${pc(r.p)}  ${r.player.name} ${r.what}  (fair odds ${toOdds(r.p)}; model ${pc(r.model)}; ${BASIS[r.basis]})${r.player.injury ? '  ' + r.player.injury.status : ''}`);
