// Round-robin of designs at equal spending on the flat test stand.
//   node scripts/matchups.ts
import { BASIC_RULES, computeStats } from '../src/sim/design.ts';
import type { Design } from '../src/sim/design.ts';
import { standFight } from '../src/sim/stand.ts';
import { costValue } from '../src/sim/solver.ts';

const d = (chassis: Design['chassis'], armor: Design['armor'], weapon: Design['weapon'], drive: Design['drive'] = 'standard', modules: Design['modules'] = []): Design => ({ chassis, armor, weapon, drive, modules });

export const POOL: [string, Design][] = [
  ['L-none-mg', d('light', 'none', 'mg')],
  ['L-plate-mg', d('light', 'plate', 'mg')],
  ['L-front-cannon', d('light', 'front', 'cannon')],
  ['M-plate-mg', d('medium', 'plate', 'mg')],
  ['M-front-cannon', d('medium', 'front', 'cannon')],
  ['M-front-long', d('medium', 'front', 'long')],
  ['M-plate-mortar', d('medium', 'plate', 'mortar')],
  ['H-heavy-cannon', d('heavy', 'heavy', 'cannon')],
  ['H-heavy-long', d('heavy', 'heavy', 'long')],
];

if (process.argv[1]?.endsWith('matchups.ts')) {
  const rules = BASIC_RULES;
  console.log(' '.repeat(16) + POOL.map((_, i) => String(i).padStart(5)).join('') + '  wins  value');
  for (const [name, mine] of POOL) {
    let wins = 0;
    const row = POOL.map(([, theirs]) => {
      if (theirs === mine) return '    -';
      let score = 0;
      for (const budget of [900, 2000]) {
        const r = standFight(mine, theirs, rules, budget);
        score += r.ownLeft - r.enemyLeft;
      }
      score /= 2;
      if (score > 0) wins++;
      return String(Math.round(score * 100)).padStart(5);
    });
    console.log(name.padEnd(16) + row.join('') + String(wins).padStart(6) + String(Math.round(costValue(computeStats(mine)))).padStart(7));
  }
}
