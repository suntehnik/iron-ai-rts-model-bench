import type { World, Unit, Building, BuildingKind, Team, Design, FxEvent, Order, Cost, Intel } from './types.ts';
import { MAP_W, MAP_H } from './types.ts';
import { BUILDINGS, DESIGN_HARVESTER, HARVESTER, POP_CAP_BASE } from './data.ts';
import { computeStats, matchesGroup, designKey } from './design.ts';
import { idx, inb } from './map.ts';
import { rebuildNav } from './nav.ts';

export const other = (t: Team): Team => (t === 0 ? 1 : 0);

export function pushFx(w: World, e: FxEvent): void {
  w.fx.push(e);
  w.fxSeq++;
  if (w.fx.length > 600) w.fx.splice(0, 200);
}

export function logEvent(w: World, code: string, team: Team | -1, params?: Record<string, number | string>): void {
  w.log.push({ t: w.time, code, team, params });
  if (w.log.length > 200) w.log.splice(0, 80);
}

export function getUnit(w: World, id: number): Unit | undefined { return (w.cache.units as Map<number, Unit>).get(id); }
export function getBuilding(w: World, id: number): Building | undefined { return (w.cache.blds as Map<number, Building>).get(id); }
export function getTarget(w: World, id: number, isB: boolean): Unit | Building | undefined {
  return isB ? getBuilding(w, id) : getUnit(w, id);
}

let HARV_STATS: ReturnType<typeof computeStats> | null = null;
export function harvesterStats() {
  if (!HARV_STATS) {
    const s = computeStats(DESIGN_HARVESTER);
    HARV_STATS = { ...s, hp: HARVESTER.hp, speed: HARVESTER.speed, vision: HARVESTER.vision, radius: HARVESTER.radius, dps: 0, range: 0, roles: ['harvester'], weight: 1 };
  }
  return HARV_STATS;
}

export function makeUnit(w: World, team: Team, design: Design | 'harvester', tpl: string, x: number, y: number): Unit {
  const harv = design === 'harvester';
  const d = harv ? DESIGN_HARVESTER : design;
  const stats = harv ? harvesterStats() : computeStats(d);
  const u: Unit = {
    id: w.nextId++, team, kind: harv ? 'harvester' : 'robot', design: d, designKey: harv ? 'harvester' : designKey(d), stats, tpl,
    x, y, facing: team === 0 ? -0.6 : Math.PI - 0.6, hp: stats.hp, maxHp: stats.hp, speed: stats.speed, moving: false,
    heat: 0, overheated: false, cooldown: 0.3, target: 0, targetIsBuilding: false, retreating: false, born: w.time,
    path: null, pathGoalX: 0, pathGoalY: 0, stuckT: 0, lastX: x, lastY: y, stuckCheckT: 0,
    hstate: 'idle', cargo: 0, cargoType: 'metal', depositId: 0, dropId: 0, buildId: 0, timer: 0, lastHitT: -99,
    garrison: false, lat: ((w.nextId * 2654435761) % 1000) / 500 - 1, wanderT: 0,
  };
  w.units.push(u);
  (w.cache.units as Map<number, Unit>).set(u.id, u);
  return u;
}

export function addBuilding(w: World, team: Team, kind: BuildingKind, x: number, y: number, padId: number, built: boolean, cost?: Cost): Building {
  const def = BUILDINGS[kind];
  const hpMult = kind === 'hq' ? (team === 1 ? w.cache.hqMult ?? 1 : 1) : 1;
  const b: Building = {
    id: w.nextId++, team, kind, x, y, size: def.size, hp: built ? def.hp * hpMult : Math.max(10, def.hp * 0.1), maxHp: def.hp * hpMult, built,
    progress: built ? 1 : 0, padId, builders: [], paused: false, cooldown: 0, target: 0, active: false, queue: [],
    cost: cost ?? def.cost, born: w.time, lastHitT: -99,
  };
  w.buildings.push(b);
  (w.cache.blds as Map<number, Building>).set(b.id, b);
  if (padId >= 0) w.padUse[padId] = b.id;
  rebuildNav(w);
  return b;
}

export function removeBuilding(w: World, b: Building): void {
  const i = w.buildings.indexOf(b);
  if (i >= 0) w.buildings.splice(i, 1);
  (w.cache.blds as Map<number, Building>).delete(b.id);
  if (b.padId >= 0 && w.padUse[b.padId] === b.id) delete w.padUse[b.padId];
  rebuildNav(w);
}

export interface PowerState { supply: number; demand: number; factor: number }
export function teamPower(w: World, team: Team): PowerState {
  let supply = 0, demand = 0;
  for (const b of w.buildings) {
    if (b.team !== team || !b.built) continue;
    const def = BUILDINGS[b.kind];
    if (def.power > 0) { supply += def.power; continue; }
    const draw = -def.power;
    if (b.kind === 'factory' || b.kind === 'fabricator' || b.kind === 'dock') { if (b.active) demand += draw; }
    else demand += draw;
  }
  const factor = demand <= supply ? 1 : Math.max(0.15, supply / demand);
  return { supply, demand, factor };
}

export function popUsed(w: World, team: Team): number {
  let n = 0;
  for (const u of w.units) if (u.team === team) n += u.kind === 'robot' && u.stats.cls === 'heavy' ? 2 : 1;
  // queued items already hold pop reservations only when produced
  return n;
}
export function popCap(w: World, team: Team): number {
  let cap = POP_CAP_BASE;
  for (const b of w.buildings) if (b.team === team && b.built) cap += BUILDINGS[b.kind].pop ?? 0;
  return cap + 10;
}

export function isVisible(w: World, team: Team, x: number, y: number): boolean {
  if (!w.fog) return true;
  const cx = Math.floor(x), cy = Math.floor(y);
  return inb(cx, cy) && w.vis[team][idx(cx, cy)] === 2;
}

export function orderFor(w: World, u: Unit): Order {
  const plan = w.teams[u.team].plan;
  let res = null as Order | null;
  for (const o of plan) if (matchesGroup(u.stats, o.group)) res = res ? ({ ...res, ...o } as Order) : o;
  if (res) return res;
  return w.teams[u.team].waveGo ? DEFAULT_ORDER : HOLD_ORDER;
}

export const DEFAULT_ORDER: Order = { group: 'all', stance: 'advance', range: 'default', target: 'nearest', retreatHp: 0.2, formation: 'line' };

export const HOLD_ORDER: Order = { ...DEFAULT_ORDER, stance: 'hold' };

export function buildingEdgeDist(b: Building, x: number, y: number): number {
  return Math.max(0, Math.hypot(b.x - x, b.y - y) - b.size * 0.5);
}

export function distTo(t: Unit | Building, x: number, y: number, isB: boolean): number {
  return isB ? buildingEdgeDist(t as Building, x, y) : Math.hypot(t.x - x, t.y - y);
}

export function newIntel(): Intel {
  return { seen: new Map(), lastContact: -1, buildingsSeen: new Map() };
}

export { MAP_W, MAP_H };
