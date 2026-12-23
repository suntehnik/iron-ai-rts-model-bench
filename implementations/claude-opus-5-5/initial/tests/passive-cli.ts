import { World } from '../src/sim/world';
import { getLevel } from '../src/sim/levels';
import { RuleAI } from '../src/sim/ai';
// Player does nothing (auto production of the starter design, auto harvesters) vs level AI.
for (const lv of (process.argv[2] ?? '1,2,3').split(',').map(Number)) {
  let wins = 0, n = 4, ts: number[] = [];
  for (let s = 0; s < n; s++) {
    const w = new World({ level: getLevel(lv), seed: 200 + s });
    const b = new RuleAI(w, 1, getLevel(lv).doctrine);
    b.adaptiveRally = process.env.ADAPT !== '0';
    while (!w.over && w.t < 1500) { b.update(); w.step(); }
    if (w.winner === 0) wins++;
    ts.push(Math.round(w.t));
  }
  console.log(`passive player, level ${lv}: wins ${wins}/${n}, times ${ts.join(',')}`);
}
