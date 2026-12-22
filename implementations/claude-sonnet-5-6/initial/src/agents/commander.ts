// Rule-based opponent (and autopilot for headless balance runs). It plays through the same
// structured actions as the language models and knows only what its side has seen.
import { applyActions, allowedBuildings } from '../sim/actions.ts';
import type { Action } from '../sim/actions.ts';
import { BUILDINGS } from '../sim/buildings.ts';
import { buildError } from '../sim/construction.ts';
import { computeStats, designKey, validateDesign } from '../sim/design.ts';
import type { Design, Stats } from '../sim/design.ts';
import { getLevel } from '../sim/levels.ts';
import { costValue } from '../sim/solver.ts';
import { designRules, mapOf, hqOf } from '../sim/world.ts';
import type { BuildingType, Route, Side, World } from '../sim/types.ts';

const d = (chassis: Design['chassis'], armor: Design['armor'], weapon: Design['weapon'], drive: Design['drive'] = 'standard', modules: Design['modules'] = []): Design =>
  ({ chassis, armor, weapon, drive, modules });

/** The rule commander picks from a fixed handbook of designs. */
export const HANDBOOK: Design[] = [
  d('light', 'none', 'mg'),
  d('light', 'plate', 'mg'),
  d('light', 'front', 'cannon'),
  d('light', 'plate', 'cannon'),
  d('light', 'front', 'mg', 'turbo', ['reactor']),
  d('medium', 'plate', 'mg'),
  d('medium', 'plate', 'cannon'),
  d('medium', 'front', 'cannon'),
  d('medium', 'front', 'long'),
  d('medium', 'plate', 'mortar'),
  d('heavy', 'heavy', 'cannon'),
  d('heavy', 'heavy', 'long'),
  d('heavy', 'plate', 'mortar'),
  d('medium', 'front', 'plasma', 'standard', ['cooling']),
  d('heavy', 'reactive', 'plasma', 'standard', ['cooling']),
  d('heavy', 'reactive', 'rail', 'standard', ['reactor']),
];

function hitDamage(a: Stats, b: Stats): number {
  const armor = (b.armorFront * 2 + b.armorSide) / 3;
  const raw = a.damage * (a.explosive ? b.explosiveMult : 1);
  return Math.max(raw * 0.12, raw - Math.max(0, armor - a.pierce));
}

/** log of the Lanchester ratio at equal spending; positive favours `mine`. */
export function matchup(mine: Stats, theirs: Stats): number {
  const splash = (s: Stats) => (s.splash ? 1.8 : 1);
  const dpsM = (hitDamage(mine, theirs) / mine.interval) * splash(mine);
  const dpsT = (hitDamage(theirs, mine) / theirs.interval) * splash(theirs);
  const cm = costValue(mine);
  const ct = costValue(theirs);
  let v = Math.log((dpsM / theirs.hp) / Math.max(0.0001, dpsT / mine.hp)) + 1.6 * Math.log(ct / cm);
  // whoever outranges gets free volleys, more so if also faster
  const reach = mine.range - theirs.range;
  v += Math.max(-0.5, Math.min(0.5, reach / 24));
  v += Math.max(-0.2, Math.min(0.2, (mine.speed - theirs.speed) / 14));
  return v;
}

export interface Commander {
  side: Side;
  nextThink: number;
  nextDesign: number;
  route: Route;
  nextRoute: number;
  wave: number;
}

export function makeCommander(side: Side): Commander {
  return { side, nextThink: 0, nextDesign: 0, route: 'center', nextRoute: 90, wave: 0 };
}

interface Seen {
  stats: Stats;
  weight: number;
}

function threats(w: World, side: Side): Seen[] {
  const rules = designRules(w, side);
  return [...w.sides[side].intel.values()]
    .filter((e) => w.time - e.lastSeen < 120)
    .map((e) => ({ stats: computeStats(e.design, { ...rules, crystals: w.crystalsOn }), weight: e.count * e.design.chassis.length }));
}

function pickDesigns(w: World, side: Side): { main: Design; support: Design | null } {
  const st = w.sides[side];
  const rules = designRules(w, side);
  const income = w.time;
  const seen = threats(w, side);
  const assumed: Seen[] = seen.length ? seen : [{ stats: computeStats(d('light', 'plate', 'mg'), rules), weight: 1 }];
  const total = assumed.reduce((s, e) => s + e.weight, 0);
  const options = HANDBOOK.filter((x) => validateDesign(x, rules).length === 0).map((design) => {
    const s = computeStats(design, rules);
    let value = assumed.reduce((sum, e) => sum + matchup(s, e.stats) * e.weight, 0) / total;
    // expensive machines are a poor idea while the economy is young
    if (income < 150) value -= Math.max(0, costValue(s) - 130) / 200;
    if (s.cost.crystals > 0 && st.crystals < s.cost.crystals) value -= 0.7;
    if (s.indirect) value -= 0.35; // needs a front line
    if (st.designs.A && designKey(st.designs.A) === designKey(design)) value += 0.12;
    return { design, s, value };
  });
  options.sort((a, b) => b.value - a.value);
  const main = options.find((o) => o.s.range < 18)?.design ?? options[0].design;
  const support = options.find((o) => o.s.range >= 18);
  const supportOk = support && income > 180 && support.value > -0.3;
  return { main, support: supportOk ? support.design : null };
}

function wantedBuilding(w: World, side: Side): { type: BuildingType; forward: boolean } | null {
  const st = w.sides[side];
  const level = getLevel(w.levelId);
  const allowed = allowedBuildings(w, side, level.buildable);
  const count = (t: BuildingType) => w.buildings.filter((b) => b.side === side && b.type === t).length;
  const can = (t: BuildingType, spare: number) =>
    allowed.includes(t) && st.metal >= BUILDINGS[t].metal + spare && !buildError(w, side, t, undefined, allowed);
  if (st.powerDemand > st.powerSupply - 15 && can('power', 0)) return { type: 'power', forward: false };
  if (!count('factory') && can('factory', 0)) return { type: 'factory', forward: false };
  if (w.time < 100) return null;
  if (count('turret') < (level.doctrine === 'defensive' ? 3 : 1) && can('turret', 80)) return { type: 'turret', forward: false };
  if (!count('dock') && can('dock', 160)) return { type: 'dock', forward: false };
  if (level.needLab && !count('lab') && st.crystals >= 40 && can('lab', 80)) return { type: 'lab', forward: false };
  if (!count('radar') && w.time > 200 && can('radar', 200)) return { type: 'radar', forward: false };
  if (side === 1 && level.enemyArty && !count('arty') && w.time > 260 && can('arty', 200)) return { type: 'arty', forward: false };
  if (count('factory') < 2 && st.metal > 900 && can('factory', 400)) return { type: 'factory', forward: false };
  return null;
}

export function think(w: World, c: Commander): Action[] {
  if (w.time < c.nextThink || w.winner !== -1) return [];
  c.nextThink = w.time + 4;
  const side = c.side;
  const st = w.sides[side];
  const level = getLevel(w.levelId);
  const actions: Action[] = [];

  const miners = w.units.filter((u) => u.side === side && u.role === 'miner').length;
  const minerGoal = w.time < 60 ? 5 : 7;
  if (st.minerTarget !== minerGoal && miners <= minerGoal) actions.push({ type: 'set_miners', count: minerGoal });
  if (w.crystalsOn && st.crystalReserve !== 60) actions.push({ type: 'set_crystal_reserve', amount: 60 });

  if (w.time >= c.nextDesign) {
    c.nextDesign = w.time + 30;
    if (w.time > 40) {
      const { main, support } = pickDesigns(w, side);
      if (!st.designs.A || designKey(st.designs.A) !== designKey(main)) actions.push({ type: 'set_design', slot: 'A', design: main });
      if (support) {
        if (!st.designs.B || designKey(st.designs.B) !== designKey(support)) actions.push({ type: 'set_design', slot: 'B', design: support });
        if (st.plan.length !== 2) actions.push({ type: 'set_production', plan: [{ slot: 'A', count: 4 }, { slot: 'B', count: 2 }] });
      } else if (st.plan.length !== 1 || st.plan[0].slot !== 'A') actions.push({ type: 'set_production', plan: [{ slot: 'A', count: 5 }] });
    }
  }

  const build = wantedBuilding(w, side);
  if (build && !w.buildings.some((b) => b.side === side && b.progress < 1))
    actions.push({ type: 'build', building: build.type, workers: 1 });

  // tactics
  const home = mapOf(w).hq[side];
  const hq = hqOf(w, side);
  const threatNear = w.units.some((u) => u.side !== side && u.role === 'combat' && st.visible[(u.y | 0) * 100 + (u.x | 0)] && Math.hypot(u.x - home.x, u.y - home.y) < 30);
  const hqHurt = hq !== undefined && w.time - hq.lastHit < 8;
  if (w.time >= c.nextRoute) {
    c.nextRoute = w.time + 75;
    const roll = w.rng.s % 5;
    c.route = roll === 0 ? 'north' : roll === 1 ? 'south' : 'center';
  }
  const fighters = w.units.filter((u) => u.side === side && u.role === 'combat' && !u.garrison);
  const supply = fighters.reduce((s, u) => s + u.stats.supply, 0);
  const late = Math.min(1, w.time / 500);
  let wave = Math.round(8 + 14 * late);
  if (level.doctrine === 'defensive') wave += 8;
  if (level.doctrine === 'aggressive') wave -= 2;
  const stance = threatNear || hqHurt ? 'defend' : 'advance';
  const enemyRanged = [...st.intel.values()].some((e) => e.design.weapon === 'mortar' || e.design.weapon === 'long' || e.design.weapon === 'rail');
  const focus = enemyRanged && supply > 10 ? 'ranged' : 'nearest';
  const retreatHp = w.buildings.some((b) => b.side === side && b.type === 'dock' && b.progress >= 1) ? 0.25 : 0;
  const t = st.tactics;
  if (t.stance !== stance || t.route !== c.route || t.focus !== focus || Math.abs(t.waveSize - wave) > 2 || t.retreatHp !== retreatHp)
    actions.push({
      type: 'set_tactics', waveSize: wave, focus, retreatHp,
      ...(t.stance !== stance ? { stance } : {}),
      ...(t.route !== c.route ? { route: c.route } : {}),
    });
  return actions;
}

export function runCommander(w: World, c: Commander): void {
  const actions = think(w, c);
  if (actions.length) applyActions(w, c.side, actions);
}
