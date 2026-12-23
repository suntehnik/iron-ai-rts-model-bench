/**
 * Test bench (flat arena): deterministic N vs N skirmish between two designs.
 * Lets the player trial a design before production (section 9 open question).
 */
import { World } from './world';
import { getLevel } from './levels';
import { Availability, Design, calcStats } from './parts';

export interface TrialResult {
  winner: 0 | 1 | -1;
  survivorsA: number;
  survivorsB: number;
  hpLeftA: number;
  time: number;
}

export function runTrial(a: Design, b: Design, av: Availability, n = 5, seed = 7, maxTime = 90): TrialResult {
  const w = new World({ level: getLevel(0), arena: true, seed });
  const sa = calcStats(a, av),
    sb = calcStats(b, av);
  for (let i = 0; i < n; i++) {
    w.spawnRobot(0, a, sa, 0, 40, 26 + i * 2);
    w.spawnRobot(1, b, sb, 0, 60, 26 + i * 2);
  }
  w.setTactics(0, { stance: 'advance', rallySize: 1, engage: 'close' });
  w.setTactics(1, { stance: 'advance', rallySize: 1, engage: 'close' });
  while (!w.over && w.t < maxTime) w.step();
  const ra = w.robots(0),
    rb = w.robots(1);
  const hpA = ra.reduce((s, u) => s + u.hp, 0) / (sa.hp * n);
  const hpB = rb.reduce((s, u) => s + u.hp, 0) / (sb.hp * n);
  const winner = ra.length && !rb.length ? 0 : rb.length && !ra.length ? 1 : hpA > hpB + 0.05 ? 0 : hpB > hpA + 0.05 ? 1 : -1;
  return { winner, survivorsA: ra.length, survivorsB: rb.length, hpLeftA: hpA, time: Math.round(w.t) };
}
