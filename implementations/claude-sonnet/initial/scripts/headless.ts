// Headless match runner: rule AI vs rule AI (or enemy AI vs idle-rule player). Usage: node scripts/headless.ts [level] [mode] [seconds]
import { createWorld, step, armyOf } from '../src/sim/world.ts';

const level = Number(process.argv[2] ?? 1);
const mode = (process.argv[3] ?? 'spectate') as 'campaign' | 'arena' | 'spectate';
const secs = Number(process.argv[4] ?? 600);
const w = createWorld({ level, mode, playerRule: true, visEvery: 10 });
const t0 = Date.now();
let n = 0;
while (w.winner === -1 && w.time < secs) {
  step(w); n++;
  if (w.tick % 400 === 0) {
    const a = armyOf(w, 0), b = armyOf(w, 1);
    console.log(`t=${w.time.toFixed(0)}s m0=${w.teams[0].metal.toFixed(0)} c0=${w.teams[0].comp.toFixed(0)} m1=${w.teams[1].metal.toFixed(0)} army ${a.n}/${b.n} units ${w.units.length} harv ${w.units.filter(u => u.kind === 'harvester' && u.team === 0).length}/${w.units.filter(u => u.kind === 'harvester' && u.team === 1).length} mined ${w.teams[0].stats.metalMined.toFixed(0)}/${w.teams[1].stats.metalMined.toFixed(0)}`);
  }
}
console.log('winner', w.winner, 'time', w.time.toFixed(0), 'ticks', n, 'ms', Date.now() - t0, 'kills', w.stats.kills.join('/'));
