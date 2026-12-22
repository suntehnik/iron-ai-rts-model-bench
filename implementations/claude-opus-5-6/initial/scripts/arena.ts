// Круговой турнир готовых проектов на ровной арене: ищем доминирующие и бесполезные конструкции.
import { TEMPLATES } from '../src/sim/commander.ts';
import { FREE_RULES, computeStats, isValid } from '../src/sim/design.ts';
import { trial } from '../src/sim/match.ts';
import { pool } from './pool.ts';
const ks = Object.keys(TEMPLATES), B = Number(process.argv[2] ?? 3000), jobs: [number, number][] = [];
ks.forEach((_, i) => ks.forEach((_, j) => { if (i < j) jobs.push([i, j]); }));
await pool(import.meta.url, jobs, ([i, j]) => [1, 2, 3].reduce((v, s) => v + trial(TEMPLATES[ks[i]!]!, TEMPLATES[ks[j]!]!, B, s, true).score / 3, 0), (r) => {
  const m = ks.map(() => ks.map(() => 0));
  jobs.forEach(([i, j], n) => { m[i]![j] = r[n]!; m[j]![i] = -r[n]!; });
  console.log(' '.repeat(26) + ks.map((k) => k.slice(0, 5).padStart(6)).join('') + '   avg  loses');
  ks.forEach((k, i) => {
    const s = computeStats(TEMPLATES[k]!, true), row = m[i]!;
    console.log(k.padEnd(9) + `${s.value}`.padStart(4) + ` v${s.speed.toFixed(1)}` + ` t${s.time.toFixed(0)}`.padStart(4) + (isValid(TEMPLATES[k]!, FREE_RULES) ? '   ' : ' !!') + '  ' + row.map((v, j) => (i === j ? '.' : v.toFixed(1)).padStart(6)).join('') + (row.reduce((a, b) => a + b) / (ks.length - 1)).toFixed(2).padStart(7) + String(row.filter((v) => v < -0.1).length).padStart(5));
  });
});
