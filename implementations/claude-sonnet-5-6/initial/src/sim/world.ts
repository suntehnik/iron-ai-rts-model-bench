// World creation, shared helpers and the fixed-step update.
import { BUILDINGS } from './buildings.ts';
import { START_DESIGN, cloneDesign, computeStats } from './design.ts';
import type { Design, DesignRules, Stats } from './design.ts';
import { H, W, makeGrid, setOccupied } from './grid.ts';
import { getLevel } from './levels.ts';
import { generateMap } from './mapgen.ts';
import type { MapData } from './mapgen.ts';
import { makeRng, range } from './rng.ts';
import type {
  Building, BuildingType, Notice, NoticeCode, Side, SideState, SlotId, Tactic, Unit, World,
} from './types.ts';
import { updateVision } from './vision.ts';
import { updateEconomy } from './economy.ts';
import { updateProduction } from './production.ts';
import { updateConstruction, updateDefences } from './construction.ts';
import { updateUnits } from './units.ts';
import { removeDead, updateProjectiles } from './combat.ts';

export const DT = 1 / 20;
export const SUPPLY_CAP = 80;

export const MINER = { hp: 90, speed: 5.2, radius: 0.7, sight: 18, metal: 60, buildSec: 6, supply: 1 };

export const DEFAULT_TACTIC: Tactic = {
  stance: 'advance', route: 'center', formation: 'line', range: 'auto', focus: 'nearest',
  retreatHp: 0, escort: true, waveSize: 6,
};

export interface WorldOptions {
  levelId: number;
  seed: number;
  /** spectator match: no handicaps for either side */
  mirrorMatch?: boolean;
}

export interface MapInfo {
  map: MapData;
}

const maps = new WeakMap<World, MapData>();
export const mapOf = (w: World): MapData => maps.get(w)!;

export function createWorld(o: WorldOptions): World {
  const level = getLevel(o.levelId);
  const map = generateMap(level.map, o.seed, level.crystals);
  const fair = o.mirrorMatch === true;
  const side = (s: Side): SideState => ({
    metal: 320,
    comp: 80,
    crystals: 0,
    powerSupply: 0,
    powerDemand: 0,
    powerRatio: 1,
    supplyUsed: 0,
    supplyCap: SUPPLY_CAP,
    designs: { A: cloneDesign(START_DESIGN) },
    activeSlot: 'A',
    plan: [{ slot: 'A', count: 5 }],
    batchSize: 5,
    productionPaused: false,
    factories: [],
    minerTarget: 4,
    minerProgress: 0,
    compTarget: 150,
    crystalReserve: level.crystals ? 40 : 0,
    tactics: { ...DEFAULT_TACTIC },
    slotTactics: {},
    incomeMult: !fair && s === 1 ? level.enemyIncome : 1,
    allowedChassis: !fair && s === 1 ? [...level.enemyChassis] : ['light', 'medium', 'heavy'],
    visible: new Uint8Array(W * H),
    explored: new Uint8Array(W * H),
    intel: new Map(),
    radarIntel: null,
    stats: {
      produced: 0, lost: 0, kills: 0, minersLost: 0, metalMined: 0, metalSalvaged: 0,
      damageDealt: 0, damageTaken: 0, takenBy: {}, dealtBy: {}, deflected: 0,
    },
    alerts: { minersAttacked: -100, baseAttacked: -100, x: 0, y: 0 },
  });

  const w: World = {
    time: 0,
    tick: 0,
    rng: makeRng(o.seed * 31 + o.levelId + 5),
    seed: o.seed,
    grid: makeGrid(map.cells),
    levelId: o.levelId,
    crystalsOn: level.crystals,
    tier2On: level.crystals,
    needLab: level.needLab,
    fogOn: level.id !== 0,
    nextId: 1,
    units: [],
    buildings: [],
    projectiles: [],
    wrecks: [],
    deposits: [],
    pads: [],
    sides: [side(0), side(1)],
    winner: -1,
    events: [],
    notices: [],
    byId: new Map(),
    flows: new Map(),
    hqHpMult: [1, fair ? 1 : level.enemyHqMult],
  };
  maps.set(w, map);

  for (const d of map.deposits)
    w.deposits.push({ id: w.nextId++, x: d.x, y: d.y, kind: d.kind, amount: d.amount, max: d.amount });
  for (const p of map.pads) w.pads.push({ id: w.nextId++, side: p.side, x: p.x, y: p.y, place: p.place, buildingId: 0 });

  for (const s of [0, 1] as const) {
    addBuilding(w, s, 'hq', map.hq[s].x, map.hq[s].y, true);
    addBuilding(w, s, 'factory', map.factory[s].x, map.factory[s].y, true);
    addBuilding(w, s, 'power', map.power[s].x, map.power[s].y, true);
    if (s === 1 && !fair && level.enemyFactories === 2) {
      addBuilding(w, s, 'factory', map.factory2[s].x, map.factory2[s].y, true);
      addBuilding(w, s, 'power', map.power[s].x, map.power[s].y - 29, true);
    }
    for (let i = 0; i < 4; i++) spawnMiner(w, s, map.hq[s].x + (s ? -5.5 : 5.5), map.hq[s].y - 3 + i * 2);
  }

  if (!fair) {
    for (let i = 0; i < level.garrison; i++) {
      const d: Design = { chassis: 'medium', armor: 'plate', weapon: 'cannon', drive: 'standard', modules: [] };
      const u = spawnUnit(w, 1, 'A', d, map.hq[1].x - 9, map.hq[1].y - 6 + i * 5);
      u.garrison = true;
      u.released = true;
      u.offset = { x: map.hq[1].x - 9, y: map.hq[1].y - 6 + i * 5 };
    }
    // right in front of the HQ: it covers the approach but not the crystals mid-field
    if (level.enemyArty) addBuilding(w, 1, 'arty', map.hq[1].x - 8, map.hq[1].y, true);
  }
  updateVision(w);
  return w;
}

export function addBuilding(w: World, side: Side, type: BuildingType, x: number, y: number, finished: boolean): Building {
  const def = BUILDINGS[type];
  const maxHp = Math.round(def.hp * (type === 'hq' ? w.hqHpMult[side] : 1));
  const b: Building = {
    kind: 'building', id: w.nextId++, side, type, x, y,
    hp: finished ? maxHp : Math.round(maxHp * 0.25), maxHp,
    progress: finished ? 1 : 0, buildSec: def.buildSec, workersWanted: 1, builders: [],
    paid: { metal: 0, comp: 0, crystals: 0 }, padId: 0, cooldown: 0, aim: side ? Math.PI : 0,
    targetId: 0, lastHit: -100, lastShot: -100, repairing: false,
  };
  w.buildings.push(b);
  w.byId.set(b.id, b);
  setOccupied(w.grid, x, y, def.half, 1);
  if (type === 'factory')
    w.sides[side].factories.push({ buildingId: b.id, batch: null, progress: 0, unitPaid: false, planIndex: 0, blocked: 'none' });
  return b;
}

function baseUnit(w: World, side: Side, stats: Stats, x: number, y: number): Unit {
  const u: Unit = {
    kind: 'unit', id: w.nextId++, side, role: 'combat', slot: null, design: null, stats,
    x, y, px: x, py: y, heading: side ? Math.PI : 0, aim: side ? Math.PI : 0, hp: stats.hp,
    vel: 0, cooldown: range(w.rng, 0, 0.5), deployed: 0, targetId: 0, lastHit: -100, lastShot: -100,
    lastAttacker: 0, released: false, offset: { x: 0, y: 0 }, waveSpeed: 99, lane: 1, leg: 0,
    retreating: false, garrison: false, path: null, pathGoal: null, pathRev: 0, stuck: 0,
    cargo: 0, cargoKind: 'metal', mineTimer: 0, task: 'idle', taskId: 0, fleeUntil: 0,
  };
  w.units.push(u);
  w.byId.set(u.id, u);
  return u;
}

export function spawnUnit(w: World, side: Side, slot: SlotId, design: Design, x: number, y: number): Unit {
  const u = baseUnit(w, side, computeStats(design, designRules(w, side)), x, y);
  u.slot = slot;
  u.design = cloneDesign(design);
  w.events.push({ type: 'spawn', x, y, side });
  return u;
}

const MINER_STATS: Stats = {
  ...computeStats(START_DESIGN),
  hp: MINER.hp, speed: MINER.speed, radius: MINER.radius, sight: MINER.sight, dps: 0, damage: 0,
  range: 0, armorFront: 1, armorSide: 1, armorRear: 1, supply: MINER.supply, accel: 9,
};

export function spawnMiner(w: World, side: Side, x: number, y: number): Unit {
  const u = baseUnit(w, side, MINER_STATS, x, y);
  u.role = 'miner';
  u.released = true;
  return u;
}

export function designRules(w: World, side: Side): DesignRules {
  return {
    crystals: w.crystalsOn,
    tier2: w.tier2On,
    needLab: w.needLab,
    hasLab: w.buildings.some((b) => b.side === side && b.type === 'lab' && b.progress >= 1),
    allowedChassis: w.sides[side].allowedChassis,
  };
}

export function notify(w: World, side: Side, code: NoticeCode, data?: Notice['data'], quiet = 8) {
  for (let i = w.notices.length - 1; i >= 0; i--) {
    const n = w.notices[i];
    if (w.time - n.t > quiet) break;
    if (n.side === side && n.code === code) return;
  }
  w.notices.push({ t: w.time, side, code, data });
  if (w.notices.length > 200) w.notices.splice(0, 100);
}

export const hqOf = (w: World, side: Side) => w.buildings.find((b) => b.side === side && b.type === 'hq');

export function step(w: World): void {
  if (w.winner !== -1) return;
  w.tick++;
  w.time = w.tick * DT;
  w.events.length = 0;
  if (w.tick % 5 === 0) updateVision(w);
  updateEconomy(w);
  updateConstruction(w);
  updateProduction(w);
  updateUnits(w);
  updateDefences(w);
  updateProjectiles(w);
  removeDead(w);
}
