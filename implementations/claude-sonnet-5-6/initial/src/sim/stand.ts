// Test stand: try a design before producing it. Equal spending on both sides, flat ground.
import { computeStats } from './design.ts';
import type { Design, DesignRules } from './design.ts';
import { costValue } from './solver.ts';
import { formUp } from './units.ts';
import { DT, createWorld, spawnUnit, step } from './world.ts';
import type { World } from './types.ts';

export interface StandResult {
  own: number;
  enemy: number;
  /** share of hit points left, 0..1 */
  ownLeft: number;
  enemyLeft: number;
  seconds: number;
}

export function standFight(mine: Design, theirs: Design, rules: DesignRules, budget = 1400, seed = 7): StandResult {
  const w: World = createWorld({ levelId: 0, seed, mirrorMatch: true });
  w.crystalsOn = rules.crystals;
  w.tier2On = true;
  w.units = [];
  w.byId = new Map(w.buildings.map((b) => [b.id, b]));
  for (const s of w.sides) {
    s.productionPaused = true;
    s.minerTarget = 0;
    s.compTarget = 0;
    s.tactics.waveSize = 1;
    s.tactics.escort = false;
  }
  const count = (d: Design) => Math.max(1, Math.min(30, Math.round(budget / costValue(computeStats(d, rules)))));
  const own = count(mine);
  const enemy = count(theirs);
  for (const [side, design, n] of [[0, mine, own], [1, theirs, enemy]] as const) {
    const units = [];
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / 9);
      const u = spawnUnit(w, side, 'A', design, side ? 66 + row * 3.4 : 34 - row * 3.4, 30 + ((i % 9) - 4) * 3.4);
      units.push(u);
    }
    formUp(w, side, units, w.sides[side].tactics);
  }
  const total = (side: number, d: Design, n: number) =>
    w.units.filter((u) => u.side === side && u.role === 'combat').reduce((s, u) => s + u.hp, 0) / (computeStats(d, rules).hp * n);
  let ticks = 0;
  const limit = 70 / DT;
  while (ticks < limit) {
    step(w);
    // the stand has no economy: drop the free miners the HQ would send
    if (w.units.some((u) => u.role === 'miner')) w.units = w.units.filter((u) => u.role !== 'miner');
    ticks++;
    if (!w.units.some((u) => u.side === 0) || !w.units.some((u) => u.side === 1)) break;
  }
  return { own, enemy, ownLeft: total(0, mine, own), enemyLeft: total(1, theirs, enemy), seconds: ticks * DT };
}
