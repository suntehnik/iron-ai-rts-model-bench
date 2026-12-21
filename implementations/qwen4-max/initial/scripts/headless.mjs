/** Headless balance runs: rule-based commander on both sides. Usage: npm run headless [-- levels] [matches] */
import { World, DT, RuleAI } from '../dist/sim.mjs';

const levels = process.argv[2] ? process.argv[2].split(',').map(Number) : [0, 1, 2, 3, 4, 5, 6, 7, 8];
const N = Number(process.argv[3] ?? 3);
console.log(`level | wins/draws/losses (player) | avg duration | avg produced`);
for (const lvl of levels) {
  let win = 0, draw = 0, loss = 0, dur = 0, prod = 0;
  for (let i = 0; i < N; i++) {
    const w = new World(lvl, getSeed(lvl) + i * 7);
    w.sides[0].ai = new RuleAI('none');
    w.sides[1].ai = new RuleAI(w.level.doctrine);
    let t = 0;
    while (!w.over && t < 1000) { w.tick(); t += DT; }
    if (w.winner === 0) win++; else if (w.winner === 1) loss++; else draw++;
    dur += w.time; prod += w.sides[0].produced;
  }
  console.log(`L${lvl.toString().padStart(2)}  | ${win}/${draw}/${loss} | ${(dur / N / 60).toFixed(1)} min | ${(prod / N).toFixed(0)}`);
}
function getSeed(lvl) { return lvl <= 7 ? [1000, 1101, 1202, 1303, 1404, 1505, 1606, 1707][lvl] : 1000 + lvl * 137; }
