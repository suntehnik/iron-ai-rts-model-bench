import type { World, Team, TeamState, Template, ChassisClass, GameMap, Intel } from './types.ts';
import { DT, MAP_W, MAP_H } from './types.ts';
import { levelDef, levelUnlocks, START, HARVESTER, DESIGN_SCOUT, DESIGN_TANK, BUILDINGS, ALL_BUILDINGS } from './data.ts';
import { generateMap } from './map.ts';
import { rebuildNav, nearestPassable } from './nav.ts';
import { addBuilding, makeUnit, newIntel, other, teamPower } from './core.ts';
import { updateVision } from './vision.ts';
import { updateEconomy } from './economy.ts';
import { buildGrid, updateUnits } from './combat.ts';
import { separate } from './move.ts';
import { aiTick, aiPickTemplates, spawnGarrison } from './ai.ts';
import { designKey } from './design.ts';
import type { BuildingKind } from './types.ts';

export type Mode = 'campaign' | 'arena' | 'spectate';
export interface WorldOpts {
  level: number; mode: Mode; seed?: number;
  fog?: boolean;
  playerRule?: boolean; // rule AI plays for the player (headless balance, spectator)
  visEvery?: number;
}

function teamState(team: Team, opts: WorldOpts): TeamState {
  const L = levelDef(opts.level);
  const arena = opts.mode === 'arena';
  const player = team === 0;
  const allChassis: ChassisClass[] = ['light', 'medium', 'heavy'];
  let unlocked: BuildingKind[] = arena ? ['hq', 'factory', 'power', 'fabricator', 'turret', 'dock'] : levelUnlocks(opts.level);
  if (!player && !arena) { unlocked = [...levelUnlocks(Math.max(opts.level, 1)), ...(opts.level >= 6 ? ['artillery' as BuildingKind] : [])]; for (const k of ALL_BUILDINGS) if (opts.level >= 4 && !unlocked.includes(k) && k !== 'lab') unlocked.push(k); }
  if (opts.mode === 'spectate') unlocked = [...ALL_BUILDINGS];
  const tpls: Template[] = [
    { id: 't1', name: 'Стрелок', design: { ...DESIGN_SCOUT }, weight: 1, enabled: true },
    { id: 't2', name: 'Танк', design: { ...DESIGN_TANK }, weight: 1, enabled: true },
    { id: 't3', name: '—', design: { ...DESIGN_TANK }, weight: 0, enabled: false },
  ];
  return {
    team, metal: START.metal, comp: START.comp, crystal: START.crystal, templates: tpls, plan: [], autoProd: true, batchSize: 3,
    costLimitPct: null, crystalReserve: !arena && L.crystals && player ? 60 : 0, compTarget: 150,
    income: player || opts.mode === 'spectate' ? 1 : arena ? 0.85 : L.income,
    allowedChassis: player || arena || opts.mode === 'spectate' ? allChassis : L.chassis,
    unlockedBuildings: unlocked, unlockedTier2: false, doctrine: player ? '' : L.doctrine,
    harvesterTarget: player ? 5 : 5, waveGo: false, waveSize: 6,
    stats: { produced: 0, lost: 0, kills: 0, metalMined: 0, crystalMined: 0, spentMetal: 0 },
  };
}

export function createWorld(opts: WorldOpts): World {
  const arena = opts.mode === 'arena';
  const level = arena ? 1 : opts.level;
  const L = levelDef(level);
  const map: GameMap = generateMap(level, { arena, seed: opts.seed });
  const w: World = {
    tick: 0, time: 0, seed: map.seed, rng: map.seed ^ 0x9e3779b9, map, units: [], buildings: [], deposits: [], projectiles: [], fx: [], fxSeq: 0,
    teams: [teamState(0, { ...opts, level }), teamState(1, { ...opts, level })],
    vis: [new Uint8Array(MAP_W * MAP_H), new Uint8Array(MAP_W * MAP_H)],
    intel: [newIntel() as Intel, newIntel() as Intel],
    nextId: 1, fog: opts.fog ?? !arena, spectator: opts.mode === 'spectate', winner: -1, level,
    navVersion: 0, blocked: new Uint8Array(MAP_W * MAP_H), clear2: new Float32Array(MAP_W * MAP_H), log: [], padUse: {},
    rally: [{ x: 30, y: 38 }, { x: 70, y: 22 }], cache: {}, stats: { shots: 0, kills: [0, 0] },
  };
  w.cache.units = new Map(); w.cache.blds = new Map(); w.cache.flows = new Map();
  w.cache.pf = [1, 1]; w.cache.popBlocked = [false, false]; w.cache.freeH = [0, 0]; w.cache.hqMult = L.hqMult;
  w.cache.visEvery = opts.visEvery ?? 4; w.cache.playerRule = !!opts.playerRule || opts.mode === 'spectate';
  w.cache.mode = opts.mode;
  w.cache.sel = ['t1', 't1'];
  rebuildNav(w);
  w.deposits = map.deposits.map((d, i) => ({ id: 1000 + i, x: d.x, y: d.y, type: d.type, amount: d.amount, scrap: false, safe: d.safe }));
  w.nextId = 2000;
  // buildings
  for (const team of [0, 1] as Team[]) {
    const h = map.hq[team];
    w.cache.hqMult = team === 1 ? L.hqMult : 1;
    addBuilding(w, team, 'hq', h.x, h.y, -1, true);
    const pads = map.pads.filter(p => p.owner === team);
    const place = (kind: BuildingKind, i: number): void => { const p = pads[i]; addBuilding(w, team, kind, p.x, p.y, p.id, true); };
    place('factory', 0); place('power', 1); place('fabricator', 2);
    if (team === 1 && !arena) {
      let i = 3;
      for (let k = 0; k < Math.min(L.enemyTurrets, 4); k++) place('turret', i++);
      for (let k = 0; k < L.enemyArtillery && i < pads.length; k++) place('artillery', i++);
    }
  }
  w.cache.hqMult = 1;
  // rally points
  for (const team of [0, 1] as Team[]) {
    const a = map.hq[team], b = map.hq[other(team)];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    const p = nearestPassable(w, Math.floor(a.x + (dx / d) * 24), Math.floor(a.y + (dy / d) * 24), 1, 12) ?? [Math.floor(a.x), Math.floor(a.y)];
    w.rally[team] = { x: p[0] + 0.5, y: p[1] + 0.5 };
  }
  // harvesters
  for (const team of [0, 1] as Team[]) {
    const h = map.hq[team];
    for (let i = 0; i < START.harvesters; i++) {
      const p = nearestPassable(w, Math.floor(h.x + (i - 1.5) * 2.2), Math.floor(h.y + (team === 0 ? 5.2 : -5.2)), 0, 8) ?? [Math.floor(h.x), Math.floor(h.y) + 5];
      makeUnit(w, team, 'harvester', 'h', p[0] + 0.5, p[1] + 0.5);
    }
  }
  if (!arena && L.garrison > 0) spawnGarrison(w, 1, L.garrison);
  aiPickTemplates(w, 1);
  if (w.cache.playerRule) aiPickTemplates(w, 0);
  w.teams[0].crystal = !arena && L.crystals ? 0 : 0;
  refreshUnlocks(w);
  updateVision(w);
  return w;
}

export function refreshUnlocks(w: World): void {
  const L = levelDef(w.level);
  const mode = w.cache.mode as Mode;
  for (const team of [0, 1] as Team[]) {
    const ts = w.teams[team];
    const hasLab = w.buildings.some(b => b.team === team && b.kind === 'lab' && b.built);
    ts.unlockedTier2 = mode === 'arena' ? false : mode === 'spectate' ? true : L.tier2Lab ? hasLab : L.crystals;
    if (team === 1 && mode === 'campaign' && L.tier2Lab) ts.unlockedTier2 = w.level >= 6;
  }
}

export function step(w: World): void {
  if (w.winner !== -1) return;
  w.tick++;
  w.time += DT;
  buildGrid(w);
  if (w.tick % (w.cache.visEvery as number) === 0) updateVision(w);
  if (w.tick % 20 === 0) {
    refreshUnlocks(w);
    const spectate = w.cache.mode === 'spectate';
    aiTick(w, 1, { manageEconomy: true, manageTactics: true, manageDesign: true });
    if (w.cache.playerRule) aiTick(w, 0, { manageEconomy: true, manageTactics: true, manageDesign: true });
    else aiTick(w, 0, { manageEconomy: false, manageTactics: true, manageDesign: false });
    void spectate;
  }
  updateEconomy(w, DT);
  updateUnits(w, DT);
  buildGrid(w);
  separate(w);
  if (!w.buildings.some(b => b.team === 0 && b.kind === 'hq')) w.winner = 1;
  else if (!w.buildings.some(b => b.team === 1 && b.kind === 'hq')) w.winner = 0;
}

export function worldHash(w: World): string {
  let h = 2166136261 >>> 0;
  const mix = (n: number): void => { h = Math.imul(h ^ (Math.round(n * 100) | 0), 16777619) >>> 0; };
  for (const u of w.units) { mix(u.id); mix(u.x); mix(u.y); mix(u.hp); }
  for (const b of w.buildings) { mix(b.id); mix(b.hp); mix(b.progress * 100); }
  mix(w.teams[0].metal); mix(w.teams[1].metal);
  return h.toString(16);
}

export function armyOf(w: World, team: Team): { n: number; value: number } {
  let n = 0, value = 0;
  for (const u of w.units) if (u.team === team && u.kind === 'robot' && !u.garrison) { n++; value += u.stats.cost.m; }
  return { n, value };
}

export function formatPower(w: World, team: Team): { supply: number; demand: number; factor: number } { return teamPower(w, team); }

export { designKey, BUILDINGS, HARVESTER };
