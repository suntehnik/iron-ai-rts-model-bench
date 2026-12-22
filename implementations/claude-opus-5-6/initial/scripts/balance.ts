// Безголовые матчи правиловых командиров по уровням. node scripts/balance.ts [матчей] [уровни через запятую]
import { levelDef, PROTOTYPE } from '../src/sim/levels.ts';
import { playHeadless } from '../src/sim/match.ts';
import { pool } from './pool.ts';
const n = Number(process.argv[2] ?? 12), levels = (process.argv[3] ?? '0,1,2,3,4,5,6,7,8,11').split(',').map(Number), fair = process.argv[4] === 'fair';
const jobs = levels.flatMap((l) => Array.from({ length: n }, (_, i) => ({ l, s: i + 1 })));
await pool(import.meta.url, jobs, ({ l, s }) => {
  const r = playHeadless(l === 0 ? PROTOTYPE : levelDef(l), s, { fair, maxMin: 25 }), w = r.world;
  return { winner: r.winner, t: r.time, x: w.sides.map((S) => ({ m: S.metal, c: S.comps, k: S.crystals, built: S.stats.built, mined: S.stats.mined, wl: S.stats.workersLost, d: S.designName })), b: [0, 1].map((q) => w.buildings.filter((b) => b.side === q).map((b) => b.type[0]).join('')) };
}, (r) => {
  for (const l of levels) {
    const q = r.filter((_, i) => jobs[i]!.l === l), av = (f: (v: (typeof q)[0]) => number): string => (q.reduce((a, v) => a + f(v), 0) / q.length).toFixed(0);
    const t = q.map((v) => v.t / 60).sort((a, b) => a - b);
    console.log(`уровень ${String(l).padStart(2)}: побед игрока ${q.filter((v) => v.winner === 0).length}/${n}, ничьих ${q.filter((v) => v.winner < 0).length}; длительность ${t[0]!.toFixed(1)}–${t[t.length >> 1]!.toFixed(1)}–${t.at(-1)!.toFixed(1)} мин; металл на складе ${av((v) => v.x[0]!.m)}/${av((v) => v.x[1]!.m)}, выпущено ${av((v) => v.x[0]!.built)}/${av((v) => v.x[1]!.built)}, добыто ${av((v) => v.x[0]!.mined)}/${av((v) => v.x[1]!.mined)}, потеряно рабочих ${av((v) => v.x[0]!.wl)}/${av((v) => v.x[1]!.wl)}`);
    if (process.argv.includes('-v')) for (const v of q) console.log('   ', v.winner, (v.t / 60).toFixed(1), v.x[0]!.d, v.b[0], '|', v.x[1]!.d, v.b[1], 'm', v.x.map((y) => y.m | 0).join('/'), 'c', v.x.map((y) => y.c | 0).join('/'), 'k', v.x.map((y) => y.k | 0).join('/'));
  }
});
