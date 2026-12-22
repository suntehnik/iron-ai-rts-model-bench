import type { Design } from './catalog.ts';
import { computeStats } from './design.ts';
import { Commander } from './commander.ts';
import { levelDef, type LevelDef } from './levels.ts';
import { generateMap, type GameMap } from './mapgen.ts';
import { World, type Side } from './world.ts';

export type Mode = 'campaign' | 'prototype' | 'spectate';
/** Собирает матч по описанию уровня. fair — «ИИ против ИИ»: карта уровня, но без форы одной из сторон. */
export function createMatch(L: LevelDef, seed: number, fair = false, map?: GameMap): World {
  const buildings = L.n === 0 ? L.playerBuildings : L.playerBuildings;
  return new World({
    map: map ?? generateMap(L.seed, L.layout, L.crystals), seed, fog: L.n > 0, crystals: L.crystals, labRequired: L.labRequired,
    sides: fair ? [{ buildings }, { buildings }] : [
      { buildings },
      { buildings: L.enemyBuildings, chassis: L.enemyChassis, income: L.income, garrison: L.garrison, hqMul: L.hqMul, artillery: L.enemyArtillery, secondFactory: L.enemySecondFactory },
    ],
  });
}
export interface MatchResult { winner: -1 | Side; time: number; world: World }
/** Безголовый матч двух правиловых командиров. */
export function playHeadless(level: number | LevelDef, seed: number, opts: { fair?: boolean; maxMin?: number; map?: GameMap; onTick?: (w: World) => void } = {}): MatchResult {
  const L = typeof level === 'number' ? levelDef(level) : level, w = createMatch(L, seed, opts.fair, opts.map);
  const a = new Commander(0, 'balanced', 1, seed), b = new Commander(1, opts.fair ? 'balanced' : L.doctrine, opts.fair ? 1 : L.skill, seed + 1);
  const max = (opts.maxMin ?? 30) * 60;
  while (w.winner < 0 && w.time < max) { a.update(w); b.update(w); w.step(); opts.onTick?.(w); }
  return { winner: w.winner, time: w.time, world: w };
}

let flat: GameMap | null = null;
export interface TrialResult { a: { count: number; left: number; hp: number }; b: { count: number; left: number; hp: number }; time: number; winner: -1 | Side; score: number }
/** Испытательный стенд: равные бюджеты на ровной арене. score — от −1 (разгром) до 1 (победа без потерь). */
export function trial(a: Design, b: Design, budget: number, seed: number, crystals = false): TrialResult {
  flat ??= generateMap(1, 'flat', false);
  const w = new World({ map: flat, seed, fog: false, crystals, labRequired: false, arena: true, sides: [{}, {}] });
  const put = (s: Side, d: Design): number => {
    const st = computeStats(d, crystals), n = Math.max(1, Math.min(40, Math.round(budget / st.value)));
    for (let i = 0; i < n; i++) { const r = Math.floor(i / 9), k = (i % 9) - Math.min(8, n - 1 - r * 9) / 2; w.addUnit(s, d, (s ? 1 : -1) * (13 + r * 2.6) + 50, 30 + k * 2.7, ''); }
    return n;
  };
  const na = put(0, a), nb = put(1, b);
  for (const s of [0, 1] as const) w.sides[s].plan = { ...w.sides[s].plan, stance: 'advance', waveSize: 1, retreatHp: 0, distance: 'optimal' };
  w.map = { ...flat, hq: [{ x: 30, y: 30 }, { x: 70, y: 30 }] };
  while (w.time < 120 && w.army(0).length && w.army(1).length) w.step();
  const hp = (s: Side): number => w.army(s).reduce((n, u) => n + u.hp / u.maxHp, 0) / (s ? nb : na);
  const ha = hp(0), hb = hp(1);
  return { a: { count: na, left: w.army(0).length, hp: ha }, b: { count: nb, left: w.army(1).length, hp: hb }, time: w.time, winner: ha > hb ? 0 : hb > ha ? 1 : -1, score: ha - hb };
}
