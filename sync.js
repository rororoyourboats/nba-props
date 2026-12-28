import { syncGames } from './lib/espn.js';
import { syncSettled, gameKey } from './lib/kalshi.js';
const games = await syncGames(console.log);
console.log(games.length, 'games', games[0]?.date, games.at(-1)?.date);
const rows = await syncSettled(games, console.log);
const k = new Set(rows.map(r => r.key));
console.log(rows.length, 'priced props over', k.size, 'games; games without props:', games.filter(g => !k.has(gameKey(g))).map(gameKey).slice(0, 60).join(' '));
