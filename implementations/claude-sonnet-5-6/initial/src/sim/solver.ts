// The engineer's search: turn wishes ("more front armour, long gun, +25% cost at most") into a
// valid design, or into concrete compromises when the wishes contradict each other.
import { allDesigns, computeStats, designKey } from './design.ts';
import type { Design, DesignRules, Stats } from './design.ts';
import type { ArmorId, ChassisId, DriveId, ModuleId, WeaponId } from './parts.ts';

export interface Goals {
  chassis?: ChassisId;
  /** 'front' | 'all' demand more protection; a concrete id demands exactly that */
  armor?: ArmorId | 'moreFront' | 'moreAll' | 'less';
  weapon?: WeaponId;
  drive?: DriveId;
  modules?: ModuleId[];
  speed?: 'up' | 'free';
  durability?: 'up';
  firepower?: 'up';
  range?: 'up';
  cheaper?: boolean;
  maxCostIncreasePct?: number;
}

export const costValue = (s: Stats) => s.cost.metal + s.cost.comp * 2 + s.cost.crystals * 2.5;

export const effectiveFront = (s: Stats) => s.hp * (1 + s.armorFront / 8);
export const effectiveAll = (s: Stats) => s.hp * (1 + (s.armorFront + s.armorSide + s.armorRear) / 24);
export const firepower = (s: Stats) => s.dps * (1 + s.pierce / 12) * (s.splash ? 1.6 : 1);

export interface Solution {
  design: Design;
  /** which hard wish was given up to get here */
  dropped: (keyof Goals)[];
}

export interface SolveResult {
  best: Solution | null;
  /** offered when the wishes cannot all be met */
  options: Solution[];
}

const HARD: (keyof Goals)[] = ['chassis', 'armor', 'weapon', 'drive', 'modules', 'speed', 'durability', 'firepower', 'range', 'cheaper', 'maxCostIncreasePct'];

function meets(goals: Goals, d: Design, s: Stats, cs: Stats): boolean {
  if (goals.chassis && d.chassis !== goals.chassis) return false;
  if (goals.armor) {
    if (goals.armor === 'moreFront') {
      if (!(effectiveFront(s) > effectiveFront(cs) * 1.05 && (d.armor !== 'none'))) return false;
    } else if (goals.armor === 'moreAll') {
      if (!(effectiveAll(s) > effectiveAll(cs) * 1.05 && d.armor !== 'none')) return false;
    } else if (goals.armor === 'less') {
      if (!(effectiveAll(s) < effectiveAll(cs))) return false;
    } else if (d.armor !== goals.armor) return false;
  }
  if (goals.weapon && d.weapon !== goals.weapon) return false;
  if (goals.drive && d.drive !== goals.drive) return false;
  if (goals.modules && !goals.modules.every((m) => d.modules.includes(m))) return false;
  if (goals.speed === 'up' && !(s.speed > cs.speed * 1.08)) return false;
  if (goals.durability === 'up' && !(effectiveAll(s) > effectiveAll(cs) * 1.1)) return false;
  if (goals.firepower === 'up' && !(firepower(s) > firepower(cs) * 1.08)) return false;
  if (goals.range === 'up' && !(s.range > cs.range)) return false;
  if (goals.cheaper && !(costValue(s) < costValue(cs) * 0.95)) return false;
  if (goals.maxCostIncreasePct !== undefined && costValue(s) > costValue(cs) * (1 + goals.maxCostIncreasePct / 100) + 0.5) return false;
  return true;
}

const SIZE_RANK = { light: 0, medium: 1, heavy: 2 } as const;

/**
 * Among the designs that satisfy the wishes, prefer the smallest change: keep what was not
 * mentioned, take the least expensive way to the goal and do not give away other qualities.
 */
function score(goals: Goals, d: Design, s: Stats, cur: Design, cs: Stats): number {
  let v = 0;
  v -= 3 * Math.abs(SIZE_RANK[d.chassis] - SIZE_RANK[cur.chassis]);
  if (d.armor !== cur.armor) v -= 0.8;
  if (d.weapon !== cur.weapon) v -= 1.6;
  if (d.drive !== cur.drive) v -= 0.8;
  for (const m of d.modules) if (!cur.modules.includes(m)) v -= 0.9;
  for (const m of cur.modules) if (!d.modules.includes(m)) v -= 0.5;
  // "front armour" means the frontal plates, "more armour" the all-round ones
  if (goals.armor === 'moreFront' && d.armor === 'front') v += 1.5;
  if (goals.armor === 'moreAll' && d.armor === 'plate') v += 0.6;

  const rel = (a: number, b: number) => Math.log((a + 0.1) / (b + 0.1));
  /** gains saturate: twice as tough is plenty, ten times is not five times better */
  const gain = (x: number) => Math.min(x, 0.7);
  const wSpeed = goals.speed === 'up' ? 6 : goals.speed === 'free' ? 0.3 : 2.2;
  const wDur = goals.durability || goals.armor === 'moreFront' || goals.armor === 'moreAll' ? 2.5 : 1.2;
  const wFire = goals.firepower ? 5 : 1.5;
  const wCost = goals.cheaper ? 6 : 2.6;
  v += wSpeed * gain(rel(s.speed, cs.speed));
  v += wDur * gain(goals.armor === 'moreFront' ? rel(effectiveFront(s), effectiveFront(cs)) : rel(effectiveAll(s), effectiveAll(cs)));
  v += wFire * gain(rel(firepower(s), firepower(cs)));
  if (goals.range) v += 4 * rel(s.range, cs.range);
  else if (s.range < cs.range) v += 1.5 * rel(s.range, cs.range);
  v -= wCost * rel(costValue(s), costValue(cs));
  // overheating wastes the gun
  v -= (1 - s.fireRate) * 3;
  return v;
}

function bestFor(goals: Goals, pool: [Design, Stats][], cur: Design, cs: Stats): Design | null {
  let best: Design | null = null;
  let bs = -Infinity;
  for (const [d, s] of pool) {
    if (!meets(goals, d, s, cs)) continue;
    const v = score(goals, d, s, cur, cs);
    if (v > bs) {
      bs = v;
      best = d;
    }
  }
  return best;
}

export function solve(current: Design, goals: Goals, rules: DesignRules): SolveResult {
  const cs = computeStats(current, rules);
  const pool = allDesigns(rules).map((d) => [d, computeStats(d, rules)] as [Design, Stats]);
  const exact = bestFor(goals, pool, current, cs);
  if (exact) return { best: { design: exact, dropped: [] }, options: [] };

  // relax one wish, then two, until something fits
  const asked = HARD.filter((k) => goals[k] !== undefined && !(k === 'speed' && goals.speed === 'free'));
  const found = new Map<string, Solution>();
  const attempt = (drop: (keyof Goals)[]) => {
    const g: Goals = { ...goals };
    for (const k of drop) delete g[k];
    if (!asked.some((k) => g[k] !== undefined)) return;
    const d = bestFor(g, pool, current, cs);
    if (d && designKey(d) !== designKey(current) && !found.has(designKey(d))) found.set(designKey(d), { design: d, dropped: drop });
  };
  for (const k of asked) attempt([k]);
  if (found.size < 2)
    for (let i = 0; i < asked.length; i++) for (let j = i + 1; j < asked.length; j++) attempt([asked[i], asked[j]]);
  if (!found.size && asked.length > 2) for (const keep of asked) attempt(asked.filter((k) => k !== keep));

  // offer the two most useful: one that respects the budget and one that respects the hardware
  const list = [...found.values()].sort((a, b) => a.dropped.length - b.dropped.length);
  const options: Solution[] = [];
  const budget = list.find((o) => !o.dropped.includes('maxCostIncreasePct'));
  const full = list.find((o) => o.dropped.includes('maxCostIncreasePct'));
  for (const o of [budget, full, ...list]) if (o && !options.includes(o) && options.length < 2) options.push(o);
  return { best: null, options };
}
