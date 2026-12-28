import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProps, rate, chance, toOdds, oddsCost } from './lib/check.js';
const P = ['Nikola Jokic', 'Devin Booker', 'Jalen Green', 'Draymond Green', 'Shai Gilgeous-Alexander', 'RJ Barrett', "De'Aaron Fox"].map((name, i) => ({ id: i, name }));
const one = s => { const r = parseProps(s, P)[0]; return r.error ? r.error : [r.player.name.split(' ').at(-1), r.stat, r.side, r.line]; };
test('reads common ways of writing a prop', () => {
  for (const [s, e] of [
    ['Jokic over 24.5 points', ['Jokic', 'pts', 'over', 25]], ['Nikola Jokić 25+ pts', ['Jokic', 'pts', 'over', 25]], ['jokic o24.5 pts', ['Jokic', 'pts', 'over', 25]],
    ['Booker u8.5 ast', ['Booker', 'ast', 'under', 9]], ['Booker 3+ threes', ['Booker', 'tpm', 'over', 3]], ['Booker 2+ 3-pointers made', ['Booker', 'tpm', 'over', 2]],
    ['Booker over 2.5 3pt', ['Booker', 'tpm', 'over', 3]], ['Booker 25pts', ['Booker', 'pts', 'over', 25]], ['Barrett under 30.5 PRA', ['Barrett', 'pra', 'under', 31]],
    ['Barrett over 25.5 pts+reb', ['Barrett', 'pr', 'over', 26]], ['Barrett over 25.5 points rebounds assists', ['Barrett', 'pra', 'over', 26]], ['Jokic over 20.5 reb+ast', ['Jokic', 'ra', 'over', 21]],
    ['Jokic over 25 points', ['Jokic', 'pts', 'over', 26]], ['Jokic under 25 points', ['Jokic', 'pts', 'under', 25]], ['No on Jokic 25+ points', ['Jokic', 'pts', 'under', 25]],
    ['Shai Gilgeous-Alexander 30+ points', ['Gilgeous-Alexander', 'pts', 'over', 30]], ["De'Aaron Fox 1+ steals", ['Fox', 'stl', 'over', 1]], ['Jalen Green 20+ points', ['Green', 'pts', 'over', 20]], ['Bookr 20+ points', ['Booker', 'pts', 'over', 20]],
  ]) assert.deepEqual(one(s), e, s);
});
test('asks instead of guessing', () => {
  assert.match(one('Green 20+ points'), /Which player/); assert.match(one('LeBron 20+ points'), /No player/); assert.match(one('Jokic 20'), /stat/); assert.match(one('Jokic points'), /line/);
});
test('a prop without a name uses the player before it', () => assert.deepEqual(parseProps('Jokic 25+ points, 10+ rebounds', P).map(r => [r.player.name, r.stat]), [['Nikola Jokic', 'pts'], ['Nikola Jokic', 'reb']]));
test('chances stay between neighbouring quotes; under is the complement', () => {
  const st = { model: Array.from({ length: 40 }, (_, i) => 1 / (1 + Math.exp((i - 20) / 4))), quotes: [[20, 0.7], [25, 0.4]] };
  const c = chance(st, 22).p; assert.ok(c < 0.7 && c > 0.4); assert.equal(chance(st, 20).p, 0.7); assert.ok(chance(st, 30).p < 0.4);
  const pl = { name: 'X', stats: { pts: st } }, r = s => rate({ player: pl, stat: 'pts', line: 22, side: s }).p; assert.ok(Math.abs(r('over') + r('under') - 1) < 1e-9);
  assert.match(rate({ player: { name: 'X', out: true }, stat: 'pts', line: 5, side: 'over' }).error, /out/);
});
test('American odds convert both ways', () => {
  assert.equal(toOdds(oddsCost(-250)), '−250'); assert.equal(toOdds(oddsCost(150)), '+150'); assert.equal(toOdds(0.5), '+100');
});
