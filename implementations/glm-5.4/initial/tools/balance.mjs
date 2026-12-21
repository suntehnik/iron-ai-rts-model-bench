// Headless balance runs: rule-based commander plays both sides on every level.
// Usage: node tools/balance.mjs [gamesPerLevel] [maxSeconds]
import { createGame } from '../src/world.js';
import { runHeadless } from '../src/sim.js';
import { LEVELS } from '../src/campaign.js';

const games = Number(process.argv[2] || 4);
const maxSec = Number(process.argv[3] || 1500);
const levels = process.argv[4] ? process.argv[4].split(',').map(Number) : [1, 2, 3, 4, 5, 6, 7, 9];
console.log(`level | games | player wins | avg time s | avg built P/E | avg gathered P/E`);
for (const lvl of levels) {
  let wins = 0, time = 0, built = [0, 0], gathered = [0, 0], workers = [0, 0];
  for (let g = 0; g < games; g++) {
    const st = createGame({ levelIndex: lvl, seed: 1000 + g * 17 + lvl, mode: 'spectate', playerRuleAI: true });
    const r = runHeadless(st, maxSec);
    if (r.winner === 0) wins++;
    time += r.time;
    built[0] += r.built[0]; built[1] += r.built[1];
    gathered[0] += r.metalGathered[0]; gathered[1] += r.metalGathered[1];
  }
  const name = (LEVELS[lvl] ? LEVELS[lvl].name.en : 'Endless ' + lvl).padEnd(18);
  console.log(`${String(lvl).padStart(2)} ${name} | ${games} | ${wins}/${games} (${Math.round((wins / games) * 100)}%) | ${Math.round(time / games)} | ${Math.round(built[0] / games)}/${Math.round(built[1] / games)} | ${Math.round(gathered[0] / games)}/${Math.round(gathered[1] / games)}`);
}
