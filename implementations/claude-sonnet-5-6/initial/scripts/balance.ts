// Headless matches: the rule commander plays both sides.
//   node scripts/balance.ts [--levels 1,2,7] [--seeds 20] [--mirror]
import { createWorld, step, DT } from '../src/sim/world.ts';
import { makeCommander, runCommander } from '../src/agents/commander.ts';

const args = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const levels = opt('levels', '0,1,2,3,4,5,6,7').split(',').map(Number);
const seeds = Number(opt('seeds', '10'));
const mirror = args.includes('--mirror');
const LIMIT = Number(opt('minutes', '25')) * 60;

export function playMatch(levelId: number, seed: number, mirrorMatch = false, limit = LIMIT) {
  const w = createWorld({ levelId, seed, mirrorMatch });
  const a = makeCommander(0);
  const b = makeCommander(1);
  const ticks = Math.round(limit / DT);
  for (let i = 0; i < ticks && w.winner === -1; i++) {
    runCommander(w, a);
    runCommander(w, b);
    step(w);
  }
  let winner: number = w.winner;
  if (winner === -1) {
    const hp = [0, 1].map((s) => {
      const h = w.buildings.find((x) => x.side === s && x.type === 'hq')!;
      return h.hp / h.maxHp;
    });
    winner = Math.abs(hp[0] - hp[1]) < 0.05 ? -1 : hp[0] > hp[1] ? 0 : 1;
  }
  return { w, winner, decided: w.winner !== -1 };
}

const main = process.argv[1] === new URL(import.meta.url).pathname;

for (const level of main ? levels : []) {
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let undecided = 0;
  let time = 0;
  const t0 = Date.now();
  for (let seed = 1; seed <= seeds; seed++) {
    const r = playMatch(level, seed, mirror);
    if (r.winner === 0) wins++;
    else if (r.winner === 1) losses++;
    else draws++;
    if (!r.decided) undecided++;
    time += r.w.time;
  }
  console.log(`level ${level}: player ${wins} enemy ${losses} draw ${draws} | HQ not destroyed ${undecided} | avg ${(time / seeds / 60).toFixed(1)} min | ${((Date.now() - t0) / seeds / 1000).toFixed(1)} s/match`);
}
