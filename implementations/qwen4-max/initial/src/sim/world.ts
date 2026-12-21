/** Deterministic fixed-step simulation. The engine validates and executes structured actions. */
import { Rng } from './rng';
import { GameMap, MAP_W, MAP_H, idx, inBounds, T_FOREST, type Vec, type Pad } from './map';
import { getLevel, type LevelDef } from './levels';
import {
  type Design, type Stats, type ChassisId, DEFAULT_DESIGN, computeStats, validateDesign, designEqual,
} from './catalog';
import {
  type GameAction, type Tactics, type BuildingType, DEFAULT_TACTICS, clampTactics,
} from './actions';

export const DT = 0.05; // 20 Hz
export const POP_CAP = 80;

export interface Unit {
  id: number; side: number; kind: 'worker' | 'robot';
  x: number; y: number; px: number; py: number;
  hp: number; maxHp: number;
  design: Design | null; stats: Stats | null;
  cargo: number; cargoType: 'metal' | 'crystal';
  state: string;
  depositId: number; wreckId: number; frameId: number;
  targetId: number; cooldown: number; heat: number; overheated: boolean;
  path: Vec[] | null; goal: Vec | null; goalKey: string; repathT: number;
  stuckT: number; moved: number; flash: number; calmT: number;
  garrison: boolean; retreating: boolean;
}

export interface QueueItem { kind: 'batch' | 'components' | 'worker'; design?: Design; remaining: number; total: number; t: number; free?: boolean }

export interface Building {
  id: number; side: number; type: BuildingType; x: number; y: number;
  hp: number; maxHp: number; built: boolean; progress: number;
  workers: number[]; queue: QueueItem[]; cooldown: number; padId: string | null;
  active: boolean; flash: number;
}

export interface Deposit { id: number; x: number; y: number; type: 'metal' | 'crystal'; amount: number }
export interface Wreck { id: number; x: number; y: number; metal: number }
export interface Projectile {
  x: number; y: number; tx: number; ty: number; targetId: number; speed: number;
  dmg: number; side: number; aoe: number; indirect: boolean; color: string;
}
export interface SimEvent { t: number; type: string; x: number; y: number; side: number; data?: any }

export interface BuildingDef {
  hp: number; radius: number; cost: { metal: number; comp: number; cry: number };
  buildTime: number; draw: number; supply: number; vision: number;
  range?: number; dps?: number; interval?: number; indirect?: boolean; aoe?: number;
}

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  hq:        { hp: 1500, radius: 3,   cost: { metal: 0, comp: 0, cry: 0 },    buildTime: 60, draw: 10, supply: 60,  vision: 24 },
  factory:   { hp: 600,  radius: 2,   cost: { metal: 150, comp: 30, cry: 0 }, buildTime: 25, draw: 40, supply: 0,   vision: 18 },
  power:     { hp: 400,  radius: 2,   cost: { metal: 100, comp: 20, cry: 0 }, buildTime: 20, draw: 0,  supply: 120, vision: 18 },
  turret:    { hp: 350,  radius: 1,   cost: { metal: 120, comp: 30, cry: 0 }, buildTime: 15, draw: 20, supply: 0,   vision: 18, range: 15, dps: 35, interval: 0.8 },
  dock:      { hp: 400,  radius: 2,   cost: { metal: 140, comp: 20, cry: 0 }, buildTime: 18, draw: 60, supply: 0,   vision: 18 },
  radar:     { hp: 300,  radius: 1,   cost: { metal: 160, comp: 40, cry: 20 },buildTime: 20, draw: 40, supply: 0,   vision: 40 },
  depot:     { hp: 350,  radius: 2,   cost: { metal: 180, comp: 0, cry: 0 },  buildTime: 20, draw: 10, supply: 0,   vision: 18 },
  lab:       { hp: 450,  radius: 2,   cost: { metal: 250, comp: 80, cry: 40 },buildTime: 30, draw: 50, supply: 0,   vision: 18 },
  artillery: { hp: 350,  radius: 1,   cost: { metal: 220, comp: 60, cry: 30 },buildTime: 25, draw: 40, supply: 0,   vision: 18, range: 28, dps: 25, interval: 2.5, indirect: true, aoe: 2.2 },
};

export interface SideState {
  metal: number; comp: number; cry: number;
  design: Design; batchSize: number; tactics: Tactics;
  crystalReserve: number; workerTarget: number;
  incomeMul: number; allowedChassis: ChassisId[];
  vis: Uint8Array; explored: Uint8Array;
  lastSeen: Map<number, { x: number; y: number; t: number; kind: string; design: Design | null }>;
  intel: { enemyCount: number; enemyDesign: Design | null } | null;
  produced: number; lost: number; mined: number;
  ai: any | null; aiT: number;
}

export interface ActionResult { ok: boolean; errors: string[]; warnings: string[] }

export class World {
  map: GameMap;
  level: LevelDef;
  rng: Rng;
  time = 0;
  tickN = 0;
  units: Unit[] = [];
  buildings: Building[] = [];
  deposits: Deposit[] = [];
  wrecks: Wreck[] = [];
  projectiles: Projectile[] = [];
  events: SimEvent[] = [];
  log: { t: number; key: string; params?: any; side: number }[] = [];
  sides: [SideState, SideState];
  winner: number | null = null;
  over = false;
  fogEnabled: boolean;
  private nextId = 1;
  private fogT = 0;
  private grid = new Map<number, Unit[]>();
  hasForest = false;

  constructor(levelId = 0, seedOverride?: number, fair = false) {
    this.level = getLevel(levelId);
    if (seedOverride !== undefined) this.level = { ...this.level, seed: seedOverride };
    if (fair) this.level = { ...this.level, enemyIncome: 1, garrison: 0, hqHpMul: 1, enemyArtillery: false, enemySecondFactory: false, enemyChassis: ['light', 'medium', 'heavy'] };
    this.map = new GameMap(this.level);
    this.rng = new Rng(this.level.seed ^ 0x9e3779b9);
    this.fogEnabled = this.level.terrain !== 'flat';
    for (let i = 0; i < this.map.terrain.length; i++) if (this.map.terrain[i] === T_FOREST) { this.hasForest = true; break; }
    const mkSide = (incomeMul: number, chassis: ChassisId[]): SideState => ({
      metal: 300, comp: 60, cry: 0,
      design: { ...DEFAULT_DESIGN }, batchSize: 4, tactics: { ...DEFAULT_TACTICS },
      crystalReserve: 40, workerTarget: 8,
      incomeMul, allowedChassis: chassis,
      vis: new Uint8Array(MAP_W * MAP_H), explored: new Uint8Array(MAP_W * MAP_H),
      lastSeen: new Map(), intel: null,
      produced: 0, lost: 0, mined: 0, ai: null, aiT: 0,
    });
    this.sides = [mkSide(1, ['light', 'medium', 'heavy']), mkSide(this.level.enemyIncome, this.level.enemyChassis)];
    for (const d of this.map.deposits) {
      this.deposits.push({ id: this.nextId++, x: d.x, y: d.y, type: d.type, amount: d.amount });
      this.blockArea(d.x, d.y, 1, 1);
    }
    // starting buildings
    for (let side = 0; side < 2; side++) {
      const hq = this.map.hq[side];
      this.placeBuilding(side, 'hq', hq.x, hq.y, null, true);
      const dir = side === 0 ? 1 : -1;
      const factoryPad = side === 0 ? 'b0-4' : 'b1-3';
      const powerPad = side === 0 ? 'b0-2' : 'b1-0';
      this.placeBuilding(side, 'factory', 0, 0, factoryPad, true);
      this.placeBuilding(side, 'power', 0, 0, powerPad, true);
      if (this.level.crystals) this.sides[side].cry = 30;
      for (let i = 0; i < 4; i++) this.spawnWorker(side, hq.x + dir * (3 + i * 1.2), hq.y + 6.5 + i * 1.1);
    }
    // enemy garrison
    for (let i = 0; i < this.level.garrison; i++) {
      const d: Design = { chassis: 'medium', armor: 'reinforced', weapon: 'cannon', engine: 'std', module: 'none' };
      const u = this.spawnRobot(1, d, this.map.hq[1].x - 6 - (i % 2) * 2, this.map.hq[1].y - 4 + i * 3);
      u.garrison = true;
    }
    if (this.level.enemyArtillery) {
      this.placeBuilding(1, 'artillery', 0, 0, this.freePad(1, 'base')?.id ?? null, true);
    }
    if (this.level.enemySecondFactory) {
      this.placeBuilding(1, 'factory', 0, 0, this.freePad(1, 'base')?.id ?? null, true);
    }
    this.updateFog();
  }

  // ---------- helpers ----------
  private blockArea(cx: number, cy: number, r: number, v: number) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++)
      if (inBounds(cx + dx, cy + dy)) this.map.setBlocked(cx + dx, cy + dy, v);
  }

  freePad(side: number, label: string): Pad | null {
    const pads = this.map.pads.filter(p => p.buildingId === null && (p.side === side || p.side === -1));
    return pads.find(p => p.label === label) ?? pads.find(p => p.label === 'base') ?? pads[0] ?? null;
  }

  buildingAt(type: BuildingType, side: number): Building | undefined {
    return this.buildings.find(b => b.side === side && b.type === type && b.built);
  }
  hq(side: number): Building | undefined { return this.buildings.find(b => b.side === side && b.type === 'hq'); }

  pop(side: number): number { return this.units.reduce((n, u) => n + (u.side === side ? 1 : 0), 0); }
  army(side: number): Unit[] { return this.units.filter(u => u.side === side && u.kind === 'robot' && !u.garrison); }
  workers(side: number): Unit[] { return this.units.filter(u => u.side === side && u.kind === 'worker'); }

  energy(side: number): { supply: number; draw: number; eff: number } {
    let supply = 0, draw = 0;
    for (const b of this.buildings) {
      if (b.side !== side || !b.built) continue;
      const def = BUILDINGS[b.type];
      supply += def.supply;
      if (b.type === 'dock') { if (b.active) draw += def.draw; }
      else if (b.type === 'factory') { if (b.queue.length) draw += def.draw; }
      else draw += def.draw;
    }
    draw += this.workers(side).length * 2;
    return { supply, draw, eff: draw > 0 ? Math.min(1, supply / draw) : 1 };
  }

  tier2Unlocked(side: number): boolean {
    if (!this.level.tier2NeedsLab) return true;
    return !!this.buildingAt('lab', side);
  }

  limits(side: number) {
    return { tier2: this.tier2Unlocked(side), crystals: this.level.crystals, chassis: this.sides[side].allowedChassis };
  }

  private spawnWorker(side: number, x: number, y: number): Unit {
    const u: Unit = {
      id: this.nextId++, side, kind: 'worker', x, y, px: x, py: y, hp: 40, maxHp: 40,
      design: null, stats: null, cargo: 0, cargoType: 'metal', state: 'idle',
      depositId: -1, wreckId: -1, frameId: -1, targetId: -1, cooldown: 0, heat: 0, overheated: false,
      path: null, goal: null, goalKey: '', repathT: 0, stuckT: 0, moved: 0, flash: 0, calmT: 0,
      garrison: false, retreating: false,
    };
    this.units.push(u);
    return u;
  }

  spawnRobot(side: number, design: Design, x: number, y: number): Unit {
    const stats = computeStats(design, this.level.crystals);
    const u: Unit = {
      id: this.nextId++, side, kind: 'robot', x, y, px: x, py: y, hp: stats.hp, maxHp: stats.hp,
      design, stats, cargo: 0, cargoType: 'metal', state: 'move',
      depositId: -1, wreckId: -1, frameId: -1, targetId: -1, cooldown: 0, heat: 0, overheated: false,
      path: null, goal: null, goalKey: '', repathT: 0, stuckT: 0, moved: 0, flash: 0, calmT: 0,
      garrison: false, retreating: false,
    };
    this.units.push(u);
    this.sides[side].produced++;
    return u;
  }

  placeBuilding(side: number, type: BuildingType, x: number, y: number, padId: string | null, built: boolean): Building {
    const def = BUILDINGS[type];
    if (padId) { const p = this.map.pads.find(p => p.id === padId); if (p) { x = p.x; y = p.y; } }
    const hp = type === 'hq' ? def.hp * (side === 1 ? this.level.hqHpMul : 1) : def.hp;
    const b: Building = {
      id: this.nextId++, side, type, x, y, hp: built ? hp : hp * 0.25, maxHp: hp,
      built, progress: built ? 1 : 0, workers: [], queue: [], cooldown: 0, padId, active: false, flash: 0,
    };
    this.buildings.push(b);
    this.blockArea(x, y, def.radius, 1);
    if (padId) { const p = this.map.pads.find(p => p.id === padId); if (p) p.buildingId = b.id; }
    return b;
  }

  // ---------- structured action execution (brief section 5) ----------
  validateAction(side: number, a: GameAction): ActionResult {
    const errors: string[] = []; const warnings: string[] = [];
    const s = this.sides[side];
    switch (a.type) {
      case 'design.set': {
        const v = validateDesign(a.design, this.limits(side));
        errors.push(...v.errors); warnings.push(...v.warnings);
        if (designEqual(a.design, s.design)) warnings.push('no-change');
        break;
      }
      case 'production.batch':
        if (!Number.isFinite(a.size) || a.size < 1 || a.size > 10) errors.push('bad-size');
        if (!this.buildingAt('factory', side)) errors.push('no-factory');
        break;
      case 'production.components':
        if (!Number.isFinite(a.amount) || a.amount < 10 || a.amount > 100 || a.amount % 10) errors.push('bad-amount');
        if (s.metal < 20) errors.push('no-metal');
        break;
      case 'production.workers':
        if (!Number.isFinite(a.count) || a.count < 1 || a.count > 6) errors.push('bad-count');
        break;
      case 'tactics.set': break;
      case 'build.place': {
        if (!this.level.playerBuildings.includes(a.building) && side === 0) errors.push('building-locked');
        if (!['factory', 'power', 'turret', 'dock', 'radar', 'depot', 'lab'].includes(a.building)) errors.push('bad-building');
        const pad = this.resolvePad(side, a.site);
        if (!pad) errors.push('no-site');
        const cost = BUILDINGS[a.building].cost;
        if (s.metal < cost.metal || s.comp < cost.comp || s.cry < cost.cry) errors.push('no-resources');
        if (this.buildings.filter(b => b.side === side && !b.built).length >= 2) errors.push('too-many-sites');
        break;
      }
      case 'build.cancel':
        if (!this.buildings.find(b => b.id === a.frameId && b.side === side && !b.built)) errors.push('no-frame');
        break;
      case 'build.second': {
        const b = this.buildings.find(b => b.id === a.frameId && b.side === side && !b.built);
        if (!b) errors.push('no-frame');
        else if (b.workers.length >= 2) errors.push('already-two');
        else if (!this.workers(side).some(w => w.frameId === -1)) errors.push('no-free-worker');
        break;
      }
      case 'economy.crystalReserve':
        if (!Number.isFinite(a.value) || a.value < 0 || a.value > 300) errors.push('bad-value');
        break;
      default: errors.push('unknown-action');
    }
    return { ok: errors.length === 0, errors, warnings };
  }

  resolvePad(side: number, site: string): Pad | null {
    if (site === 'base') return this.freePad(side, 'base');
    if (site === 'north') return this.map.pads.find(p => p.id === 'f-n' && p.buildingId === null) ?? null;
    if (site === 'south') return this.map.pads.find(p => p.id === 'f-s' && p.buildingId === null) ?? null;
    if (site === 'forward') return this.map.pads.find(p => p.side === -1 && p.buildingId === null) ?? null;
    return this.map.pads.find(p => p.id === site && p.buildingId === null && (p.side === side || p.side === -1)) ?? null;
  }

  applyAction(side: number, a: GameAction): ActionResult {
    const v = this.validateAction(side, a);
    if (!v.ok) return v;
    const s = this.sides[side];
    switch (a.type) {
      case 'design.set':
        s.design = { ...a.design };
        this.log.push({ t: this.time, key: 'designChanged', side });
        break;
      case 'production.batch': {
        s.batchSize = a.size;
        const f = this.buildingAt('factory', side)!;
        f.queue.push({ kind: 'batch', design: { ...s.design }, remaining: a.size, total: a.size, t: 0 });
        break;
      }
      case 'production.components': {
        const f = this.buildingAt('factory', side);
        if (f) f.queue.push({ kind: 'components', remaining: a.amount / 10, total: a.amount / 10, t: 0 });
        else { // HQ can fabricate components slowly
          const hq = this.hq(side); if (hq) hq.queue.push({ kind: 'components', remaining: a.amount / 10, total: a.amount / 10, t: 0 });
        }
        break;
      }
      case 'production.workers': {
        const hq = this.hq(side);
        if (hq) for (let i = 0; i < a.count; i++) hq.queue.push({ kind: 'worker', remaining: 1, total: 1, t: 0 });
        break;
      }
      case 'tactics.set':
        s.tactics = clampTactics({ ...s.tactics, ...a.tactics });
        this.log.push({ t: this.time, key: 'tacticsChanged', side, params: s.tactics });
        break;
      case 'build.place': {
        const pad = this.resolvePad(side, a.site)!;
        const def = BUILDINGS[a.building];
        s.metal -= def.cost.metal; s.comp -= def.cost.comp; s.cry -= def.cost.cry;
        const b = this.placeBuilding(side, a.building, pad.x, pad.y, pad.id, false);
        this.assignBuilder(b);
        this.log.push({ t: this.time, key: 'buildOrdered', side, params: { building: a.building } });
        break;
      }
      case 'build.cancel': {
        const b = this.buildings.find(b => b.id === a.frameId)!;
        const def = BUILDINGS[b.type];
        s.metal += Math.floor(def.cost.metal * 0.75); s.comp += Math.floor(def.cost.comp * 0.75); s.cry += Math.floor(def.cost.cry * 0.75);
        this.removeBuilding(b);
        break;
      }
      case 'build.second': {
        const b = this.buildings.find(b => b.id === a.frameId)!;
        this.assignBuilder(b, 2);
        break;
      }
      case 'economy.crystalReserve':
        s.crystalReserve = a.value;
        break;
    }
    return v;
  }

  private assignBuilder(b: Building, target = 1) {
    const ws = this.workers(b.side).filter(w => w.frameId === -1 || w.frameId === b.id);
    ws.sort((a, c) => (a.cargo - c.cargo) || (Math.hypot(a.x - b.x, a.y - b.y) - Math.hypot(c.x - b.x, c.y - b.y)));
    const need = target - b.workers.length;
    for (let i = 0; i < need && i < ws.length; i++) {
      ws[i].frameId = b.id; ws[i].state = 'build'; ws[i].path = null; ws[i].goalKey = '';
      b.workers.push(ws[i].id);
    }
  }

  private removeBuilding(b: Building) {
    this.blockArea(b.x, b.y, BUILDINGS[b.type].radius, 0);
    if (b.padId) { const p = this.map.pads.find(p => p.id === b.padId); if (p) p.buildingId = null; }
    for (const w of this.units) if (w.frameId === b.id) { w.frameId = -1; w.state = 'idle'; }
    this.buildings = this.buildings.filter(x => x !== b);
  }

  // ---------- fog of war ----------
  private updateFog() {
    for (let side = 0; side < 2; side++) {
      const s = this.sides[side];
      if (!this.fogEnabled) { s.vis.fill(1); s.explored.fill(1); continue; }
      s.vis.fill(0);
      const sources: { x: number; y: number; r: number }[] = [];
      for (const u of this.units) if (u.side === side) sources.push({ x: u.x, y: u.y, r: u.kind === 'worker' ? 14 : u.stats!.vision });
      for (const b of this.buildings) if (b.side === side && b.built) sources.push({ x: b.x, y: b.y, r: BUILDINGS[b.type].vision });
      for (const src of sources) {
        const r = Math.ceil(src.r);
        const x0 = Math.max(0, Math.floor(src.x - r)), x1 = Math.min(MAP_W - 1, Math.ceil(src.x + r));
        const y0 = Math.max(0, Math.floor(src.y - r)), y1 = Math.min(MAP_H - 1, Math.ceil(src.y + r));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const i = idx(x, y);
          if (s.vis[i]) continue;
          if (Math.hypot(x - src.x, y - src.y) > src.r) continue;
          if (this.hasForest && !this.map.losClear(src.x, src.y, x, y)) continue;
          s.vis[i] = 1; s.explored[i] = 1;
        }
      }
      // intel from radar
      if (this.buildingAt('radar', side)) {
        const enemy = 1 - side;
        s.intel = {
          enemyCount: this.army(enemy).length,
          enemyDesign: this.buildingAt('factory', enemy)?.queue.find(q => q.kind === 'batch')?.design ?? this.sides[enemy].design,
        };
      } else s.intel = null;
      // last-seen registry
      for (const u of this.units) {
        if (u.side === side) continue;
        if (s.vis[idx(Math.round(u.x), Math.round(u.y))]) {
          s.lastSeen.set(u.id, { x: u.x, y: u.y, t: this.time, kind: u.kind, design: u.design });
        }
      }
      for (const [id, rec] of s.lastSeen) if (this.time - rec.t > 30) s.lastSeen.delete(id);
    }
  }

  visibleTo(side: number, x: number, y: number): boolean {
    if (!this.fogEnabled) return true;
    const cx = Math.round(x), cy = Math.round(y);
    if (!inBounds(cx, cy)) return false;
    return !!this.sides[side].vis[idx(cx, cy)];
  }

  // ---------- spatial hash ----------
  private rebuildGrid() {
    this.grid.clear();
    for (const u of this.units) {
      const key = (Math.floor(u.x / 4) << 8) | Math.floor(u.y / 4);
      let arr = this.grid.get(key);
      if (!arr) { arr = []; this.grid.set(key, arr); }
      arr.push(u);
    }
  }
  private near(x: number, y: number, r: number): Unit[] {
    const out: Unit[] = [];
    const c0 = Math.floor((x - r) / 4), c1 = Math.floor((x + r) / 4);
    const r0 = Math.floor((y - r) / 4), r1 = Math.floor((y + r) / 4);
    for (let cx = c0; cx <= c1; cx++) for (let cy = r0; cy <= r1; cy++) {
      const arr = this.grid.get((cx << 8) | cy);
      if (arr) for (const u of arr) if (Math.hypot(u.x - x, u.y - y) <= r) out.push(u);
    }
    return out;
  }

  // ---------- main tick ----------
  tick() {
    if (this.over) return;
    this.time += DT; this.tickN++;
    this.rebuildGrid();
    this.fogT -= DT;
    if (this.fogT <= 0) { this.updateFog(); this.fogT = 0.5; }
    for (const b of this.buildings) this.tickBuilding(b);
    for (const u of this.units) u.kind === 'worker' ? this.tickWorker(u) : this.tickRobot(u);
    this.tickProjectiles();
    this.cleanupDead();
    // AI commanders decide on a fixed cadence (same for both sides, brief 10)
    for (let side = 0; side < 2; side++) {
      const s = this.sides[side];
      if (!s.ai) continue;
      s.aiT -= DT;
      if (s.aiT <= 0) { s.aiT = 0.5; s.ai.update(this, side); }
    }
    // free worker when none left (brief 11)
    for (let side = 0; side < 2; side++) {
      if (this.workers(side).length === 0) {
        const hq = this.hq(side);
        if (hq && !hq.queue.some(q => q.kind === 'worker')) hq.queue.push({ kind: 'worker', remaining: 1, total: 1, t: 0, free: true });
      }
    }
    for (let side = 0; side < 2; side++) {
      const hq = this.hq(side);
      if (!hq || hq.hp <= 0) { this.winner = 1 - side; this.over = true; this.log.push({ t: this.time, key: this.winner === 0 ? 'victory' : 'defeat', side: 0 }); }
    }
  }

  private tickBuilding(b: Building) {
    b.flash = Math.max(0, b.flash - DT);
    const def = BUILDINGS[b.type];
    const s = this.sides[b.side];
    if (!b.built) {
      // progress only while an assigned worker stands at the frame; energy does not matter
      b.workers = b.workers.filter(id => this.units.some(u => u.id === id && u.frameId === b.id));
      if (b.workers.length === 0) this.assignBuilder(b);
      let rate = 0;
      for (const id of b.workers) {
        const w = this.units.find(u => u.id === id);
        if (w && w.state === 'build' && Math.hypot(w.x - b.x, w.y - b.y) <= def.radius + 2.2) rate += 1;
      }
      if (rate > 0) {
        const mul = b.workers.length >= 2 ? 1.6 : 1;
        b.progress += (rate >= 2 ? mul : rate) * DT / def.buildTime;
        b.hp = Math.min(b.maxHp, b.maxHp * (0.25 + 0.75 * b.progress));
      }
      if (b.progress >= 1) {
        b.built = true; b.hp = b.maxHp;
        for (const id of b.workers) { const w = this.units.find(u => u.id === id); if (w) { w.frameId = -1; w.state = 'idle'; } }
        b.workers = [];
        this.events.push({ t: this.time, type: 'built', x: b.x, y: b.y, side: b.side });
        this.log.push({ t: this.time, key: 'buildDone', side: b.side, params: { building: b.type } });
      }
      return;
    }
    const en = this.energy(b.side);
    // production queues
    if (b.queue.length && (b.type === 'factory' || b.type === 'hq')) {
      const item = b.queue[0];
      b.active = true;
      if (item.kind === 'batch') {
        const stats = computeStats(item.design!, this.level.crystals);
        const cost = stats.cost;
        if (item.t === 0) {
          if (s.metal < cost.metal || s.comp < cost.comp || s.cry < cost.cry) { b.active = false; return; }
          if (this.pop(b.side) >= POP_CAP) { b.active = false; return; }
          s.metal -= cost.metal; s.comp -= cost.comp; s.cry -= cost.cry;
        }
        item.t += DT * en.eff / stats.buildTime;
        if (item.t >= 1) {
          const dir = b.side === 0 ? 1 : -1;
          this.spawnRobot(b.side, item.design!, b.x + dir * (def.radius + 1.5), b.y + this.rng.range(-2, 2));
          this.events.push({ t: this.time, type: 'produced', x: b.x, y: b.y, side: b.side });
          item.remaining--; item.t = 0;
          if (item.remaining <= 0) b.queue.shift();
        }
      } else if (item.kind === 'components') {
        if (item.t === 0) {
          if (s.metal < 20) { b.active = false; return; }
          s.metal -= 20;
        }
        item.t += DT * en.eff / 3.5;
        if (item.t >= 1) { s.comp += 10; item.remaining--; item.t = 0; if (item.remaining <= 0) b.queue.shift(); }
      } else if (item.kind === 'worker') {
        if (item.t === 0 && !item.free) {
          if (s.metal < 30 || this.pop(b.side) >= POP_CAP) { b.active = false; return; }
          s.metal -= 30;
        }
        item.t += DT / 4;
        if (item.t >= 1) {
          const dir = b.side === 0 ? 1 : -1;
          this.spawnWorker(b.side, b.x + dir * 1.5, b.y + 5.5 + this.rng.range(0, 1.5));
          b.queue.shift();
        }
      }
    } else b.active = false;
    // defensive fire
    if (def.range && def.dps) {
      b.cooldown -= DT;
      if (b.cooldown <= 0) {
        const target = this.pickTarget(b.side, b.x, b.y, def.range, 0, 'nearest', !!def.indirect, def.indirect ? 6 : 0);
        if (target) {
          b.cooldown = def.interval!;
          const dmg = def.dps * def.interval!;
          this.fire(b.side, b.x, b.y, target, dmg, def.aoe ?? 0, !!def.indirect, b.side === 0 ? '#3ee6ff' : '#ff5a3c');
        }
      }
    }
    // repair dock
    if (b.type === 'dock') {
      b.active = false;
      for (const u of this.near(b.x, b.y, def.radius + 2.5)) {
        if (u.side === b.side && u.hp < u.maxHp && (u.retreating || u.kind === 'worker')) {
          u.hp = Math.min(u.maxHp, u.hp + 25 * DT);
          b.active = true;
        }
      }
    }
    // HQ slow heal for retreating units
    if (b.type === 'hq') {
      for (const u of this.near(b.x, b.y, def.radius + 2.5)) {
        if (u.side === b.side && u.hp < u.maxHp && (u.retreating || u.kind === 'worker')) u.hp = Math.min(u.maxHp, u.hp + 10 * DT);
      }
    }
  }

  // ---------- movement ----------
  private moveToward(u: Unit, gx: number, gy: number, speed: number, key: string): number {
    if (u.goalKey !== key) { u.goalKey = key; u.path = null; u.repathT = 0; }
    u.repathT -= DT;
    const heavy = u.design?.chassis === 'heavy';
    const dist = Math.hypot(gx - u.x, gy - u.y);
    if (dist < 0.35) return 0;
    let wx = gx, wy = gy;
    const direct = this.map.lineClear(u.x, u.y, gx, gy);
    if (direct) { u.path = null; }
    else {
      if (!u.path || u.repathT <= 0) {
        u.path = this.map.findPath(u.x, u.y, gx, gy, heavy);
        u.repathT = 1.5;
      }
      if (u.path && u.path.length) {
        while (u.path.length && Math.hypot(u.path[0].x - u.x, u.path[0].y - u.y) < 0.6) u.path.shift();
        if (u.path.length) { wx = u.path[0].x; wy = u.path[0].y; }
      } else if (!u.path) {
        // flow field fallback toward common goals
        const flow = this.map.flowTo(Math.round(gx), Math.round(gy), heavy);
        const cx = Math.round(u.x), cy = Math.round(u.y);
        let best = flow[idx(cx, cy)], bx = cx, by = cy;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!inBounds(cx + dx, cy + dy)) continue;
          const v = flow[idx(cx + dx, cy + dy)];
          if (v < best) { best = v; bx = cx + dx; by = cy + dy; }
        }
        if (best >= 0x3fffffff) return 0; // unreachable
        wx = bx; wy = by;
      }
    }
    let dx = wx - u.x, dy = wy - u.y;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    // separation from allies
    let sx = 0, sy = 0;
    for (const o of this.near(u.x, u.y, 1.1)) {
      if (o === u || o.side !== u.side) continue;
      const ox = u.x - o.x, oy = u.y - o.y;
      const od = Math.hypot(ox, oy);
      if (od > 0.001 && od < 1.1) { sx += (ox / od) * (1.1 - od); sy += (oy / od) * (1.1 - od); }
    }
    dx += sx * 1.6; dy += sy * 1.6;
    const nd = Math.hypot(dx, dy) || 1;
    const terr = this.map.terrainSpeed(Math.round(u.x), Math.round(u.y), heavy);
    const step = Math.min(dist, speed * terr * DT);
    const nx = u.x + (dx / nd) * step, ny = u.y + (dy / nd) * step;
    const curBlocked = !this.map.passable(Math.round(u.x), Math.round(u.y));
    if (curBlocked) { u.x = nx; u.y = ny; }
    else if (this.map.passable(Math.round(nx), Math.round(ny))) { u.x = nx; u.y = ny; }
    else if (this.map.passable(Math.round(nx), Math.round(u.y))) u.x = nx;
    else if (this.map.passable(Math.round(u.x), Math.round(ny))) u.y = ny;
    // stuck detection
    const moved = Math.hypot(u.x - u.px, u.y - u.py);
    u.moved = moved;
    if (moved < 0.005 && dist > 1) { u.stuckT += DT; if (u.stuckT > 1.2) { u.path = null; u.repathT = 0; u.stuckT = 0; u.goalKey = ''; } }
    else u.stuckT = 0;
    return moved;
  }

  // ---------- workers ----------
  private tickWorker(u: Unit) {
    u.px = u.x; u.py = u.y;
    u.flash = Math.max(0, u.flash - DT);
    const s = this.sides[u.side];
    const hq = this.hq(u.side);
    if (!hq) return;
    const en = this.energy(u.side);
    // flee under fire
    if (u.flash > 0 && u.hp < u.maxHp * 0.85 && u.state !== 'flee') { u.state = 'flee'; u.path = null; u.goalKey = ''; }
    if (u.state === 'flee') {
      this.moveToward(u, hq.x, hq.y, 3.4, `flee${hq.id}`);
      if (Math.hypot(u.x - hq.x, u.y - hq.y) < 5) { u.calmT += DT; u.hp = Math.min(u.maxHp, u.hp + 5 * DT); }
      if (u.calmT > 4 && u.flash <= 0) { u.calmT = 0; u.state = u.frameId >= 0 ? 'build' : 'idle'; u.goalKey = ''; }
      return;
    }
    if (u.frameId >= 0) {
      const b = this.buildings.find(b => b.id === u.frameId);
      if (!b || b.built) { u.frameId = -1; u.state = 'idle'; }
      else {
        u.state = 'build';
        const def = BUILDINGS[b.type];
        this.moveToward(u, b.x, b.y + def.radius + 1.2, 3.0, `build${b.id}`);
        return;
      }
    }
    const speed = 3.0;
    if (u.state === 'idle' || u.state === 'toDeposit' || u.state === 'toWreck') {
      // salvage nearby wrecks first
      if (u.cargo === 0) {
        let wreck: Wreck | null = null, bd = 30;
        for (const wk of this.wrecks) {
          if (wk.metal <= 0) continue;
          const d = Math.hypot(wk.x - u.x, wk.y - u.y);
          if (d >= bd) continue;
          const danger = this.near(wk.x, wk.y, 10).some(o => o.side !== u.side && o.kind === 'robot');
          if (danger) continue;
          bd = d; wreck = wk;
        }
        if (wreck && (u.state !== 'toDeposit' || bd < 10)) {
          u.state = 'toWreck'; u.wreckId = wreck.id;
        }
      }
      if (u.state === 'toWreck') {
        const w = this.wrecks.find(w => w.id === u.wreckId && w.metal > 0);
        if (!w) { u.state = 'idle'; u.wreckId = -1; }
        else {
          this.moveToward(u, w.x, w.y, speed, `wreck${w.id}`);
          if (Math.hypot(u.x - w.x, u.y - w.y) < 2) {
            const take = Math.min(5 * DT * en.eff, w.metal, 10 - u.cargo);
            u.cargo += take; w.metal -= take; u.cargoType = 'metal';
            if (u.cargo >= 9.9 || w.metal <= 0) { u.state = 'return'; u.goalKey = ''; }
          }
          return;
        }
      }
      // choose deposit
      if (u.depositId < 0 || !this.deposits.some(d => d.id === u.depositId && d.amount > 0)) {
        const wantCrystal = this.level.crystals && s.cry < s.crystalReserve && u.id % 3 === 0;
        const pool = this.deposits.filter(d => d.amount > 0 && (wantCrystal ? d.type === 'crystal' : d.type === 'metal'));
        const list = pool.length ? pool : this.deposits.filter(d => d.amount > 0 && d.type === 'metal');
        let best: Deposit | null = null, bd = 1e9;
        for (const d of list) {
          const crowd = this.units.filter(o => o.kind === 'worker' && o.side === u.side && o.depositId === d.id).length;
          const dist = Math.hypot(d.x - u.x, d.y - u.y) + crowd * 14;
          if (dist < bd) { bd = dist; best = d; }
        }
        if (!best) { u.state = 'idle'; return; }
        u.depositId = best.id; u.cargoType = best.type; u.state = 'toDeposit'; u.goalKey = '';
      }
      const d = this.deposits.find(d => d.id === u.depositId)!;
      this.moveToward(u, d.x, d.y, speed, `dep${d.id}`);
      if (Math.hypot(u.x - d.x, u.y - d.y) < 2.6) u.state = 'mine';
      return;
    }
    if (u.state === 'mine') {
      const d = this.deposits.find(d => d.id === u.depositId);
      if (!d || d.amount <= 0) { u.state = u.cargo > 0 ? 'return' : 'idle'; u.depositId = -1; u.goalKey = ''; return; }
      const rate = (u.cargoType === 'crystal' ? 2.5 : 5) * en.eff;
      const cap = u.cargoType === 'crystal' ? 25 : 10;
      const take = Math.min(rate * DT, d.amount, cap - u.cargo);
      u.cargo += take; d.amount -= take;
      if (u.cargo >= cap - 0.01) { u.state = 'return'; u.goalKey = ''; }
      return;
    }
    if (u.state === 'return') {
      // nearest drop-off: HQ or forward depot
      let drop: Building | null = null, bd = 1e9;
      for (const b of this.buildings) {
        if (b.side !== u.side || !b.built || (b.type !== 'hq' && b.type !== 'depot')) continue;
        const d = Math.hypot(b.x - u.x, b.y - u.y);
        if (d < bd) { bd = d; drop = b; }
      }
      if (!drop) return;
      this.moveToward(u, drop.x, drop.y, speed, `drop${drop.id}`);
      if (Math.hypot(u.x - drop.x, u.y - drop.y) < BUILDINGS[drop.type].radius + 2) {
        if (u.cargoType === 'crystal') s.cry += u.cargo * s.incomeMul; else s.metal += u.cargo * s.incomeMul;
        s.mined += u.cargo;
        this.events.push({ t: this.time, type: 'deposit', x: drop.x, y: drop.y, side: u.side, data: { amount: u.cargo, kind: u.cargoType } });
        u.cargo = 0; u.state = 'idle'; u.depositId = -1; u.goalKey = '';
      }
    }
  }

  // ---------- combat ----------
  private pickTarget(side: number, x: number, y: number, range: number, minRange: number, prio: string, indirect: boolean, indirectMin: number): Unit | Building | null {
    const enemy = 1 - side;
    const cands: (Unit | Building)[] = [];
    for (const u of this.near(x, y, range)) {
      if (u.side !== enemy || u.hp <= 0) continue;
      const d = Math.hypot(u.x - x, u.y - y);
      if (d < (indirect ? indirectMin : minRange)) continue;
      if (!this.visibleTo(side, u.x, u.y)) continue;
      if (!indirect && this.hasForest && !this.map.losClear(x, y, u.x, u.y)) continue;
      cands.push(u);
    }
    for (const b of this.buildings) {
      if (b.side !== enemy || b.hp <= 0) continue;
      const d = Math.hypot(b.x - x, b.y - y);
      if (d > range || d < (indirect ? indirectMin : minRange)) continue;
      if (!this.visibleTo(side, b.x, b.y)) continue;
      if (!indirect && this.hasForest && !this.map.losClear(x, y, b.x, b.y)) continue;
      cands.push(b);
    }
    if (!cands.length) return null;
    const score = (c: Unit | Building): number => {
      const d = Math.hypot(c.x - x, c.y - y);
      const isUnit = 'kind' in c;
      if (prio === 'workers' && isUnit && c.kind === 'worker') return d - 100;
      if (prio === 'weakest' && isUnit) return c.hp - 1000;
      return d + (isUnit ? 0 : 4); // units slightly preferred over buildings
    };
    cands.sort((a, b) => score(a) - score(b));
    return cands[0];
  }

  private fire(side: number, x: number, y: number, target: Unit | Building, dmg: number, aoe: number, indirect: boolean, color: string) {
    this.projectiles.push({
      x, y, tx: target.x, ty: target.y, targetId: target.id, speed: indirect ? 14 : 34,
      dmg, side, aoe, indirect, color,
    });
    this.events.push({ t: this.time, type: 'shot', x, y, side, data: { tx: target.x, ty: target.y, color, indirect } });
  }

  private tickRobot(u: Unit) {
    u.px = u.x; u.py = u.y;
    u.flash = Math.max(0, u.flash - DT);
    u.cooldown -= DT;
    u.heat = Math.max(0, u.heat - 3 * DT);
    if (u.overheated && u.heat < u.stats!.heatCap * 0.5) u.overheated = false;
    const s = this.sides[u.side];
    const st = u.stats!;
    const tac = s.tactics;
    const hq = this.hq(u.side);
    const enemyHq = this.hq(1 - u.side);
    // individual retreat
    if (!u.retreating && u.hp < u.maxHp * tac.retreatHp) { u.retreating = true; u.goalKey = ''; u.path = null; }
    if (u.retreating && u.hp > u.maxHp * 0.85) { u.retreating = false; u.goalKey = ''; }
    const wantRetreat = u.retreating || (tac.stance === 'retreat' && !u.garrison);
    if (wantRetreat) {
      let drop: Building | null = null, bd = 1e9;
      for (const b of this.buildings) {
        if (b.side !== u.side || !b.built || (b.type !== 'hq' && b.type !== 'dock')) continue;
        const d = Math.hypot(b.x - u.x, b.y - u.y);
        if (d < bd) { bd = d; drop = b; }
      }
      if (drop) {
        this.moveToward(u, drop.x, drop.y, st.speed, `ret${drop.id}`);
        if (Math.hypot(u.x - drop.x, u.y - drop.y) < BUILDINGS[drop.type].radius + 2.5) u.state = 'heal';
        else u.state = 'move';
      }
      return; // no firing while retreating
    }
    // target selection
    let target = this.pickTarget(u.side, u.x, u.y, st.range, st.minRange, tac.targetPriority, st.indirect, st.minRange);
    u.targetId = target ? target.id : -1;
    // goal by stance
    let gx: number, gy: number, key: string;
    if (u.garrison) {
      const h = this.hq(u.side)!;
      gx = h.x + (u.id % 3 - 1) * 3; gy = h.y + 4 + (u.id % 2) * 2; key = `gar${u.id}`;
      // garrison engages but never leaves base area
      if (target && Math.hypot(target.x - h.x, target.y - h.y) > 20) { /* ignore far targets for movement */ }
    } else if (tac.stance === 'defend') {
      const h = this.hq(u.side)!;
      const dir = u.side === 0 ? 1 : -1;
      gx = h.x + dir * 10; gy = h.y + ((u.id % 5) - 2) * 3; key = `def${u.id}`;
    } else if (tac.stance === 'harass') {
      const ew = this.units.find(o => o.side !== u.side && o.kind === 'worker' && this.visibleTo(u.side, o.x, o.y));
      if (ew) { gx = ew.x; gy = ew.y; key = `har${ew.id}`; }
      else if (enemyHq) { gx = enemyHq.x; gy = enemyHq.y; key = 'atk'; }
      else return;
    } else { // attack
      if (enemyHq) { gx = enemyHq.x; gy = enemyHq.y; key = 'atk'; }
      else return;
    }
    // guard workers: intercept visible enemies near our workers (overrides engagement)
    let guardThreat: Unit | null = null;
    if (tac.guardWorkers && !u.garrison) {
      const ws = this.workers(u.side);
      let bd = 1e9;
      for (const w of ws) {
        for (const o of this.near(w.x, w.y, 12)) {
          if (o.side === u.side || o.kind !== 'robot') continue;
          if (!this.visibleTo(u.side, o.x, o.y)) continue;
          const d = Math.hypot(o.x - u.x, o.y - u.y);
          if (d < bd) { bd = d; guardThreat = o; }
        }
      }
      if (guardThreat) {
        gx = guardThreat.x; gy = guardThreat.y; key = `guard${guardThreat.id}`;
        if (!target || Math.hypot(target.x - u.x, target.y - u.y) > st.range) target = guardThreat;
      }
    }
    const desired = st.range * tac.rangeFactor;
    let moved = 0;
    if (target) {
      const d = Math.hypot(target.x - u.x, target.y - u.y);
      const leashOk = !u.garrison || Math.hypot(u.x - this.hq(u.side)!.x, u.y - this.hq(u.side)!.y) < 16;
      if (d > desired && leashOk && !(tac.stance === 'defend' && Math.hypot(u.x - gx, u.y - gy) > 12)) {
        moved = this.moveToward(u, target.x, target.y, st.speed, `tgt${target.id}`);
      } else if (d < st.minRange && st.indirect) {
        moved = this.moveToward(u, u.x + (u.x - target.x), u.y + (u.y - target.y), st.speed, `back${target.id}`);
      } else if (d < desired * 0.55 && st.range >= 10 && !st.mustStop) {
        // ranged units keep distance
        moved = this.moveToward(u, u.x + (u.x - target.x) * 0.5, u.y + (u.y - target.y) * 0.5, st.speed * 0.6, `kite${target.id}`);
      }
      // fire
      const canFire = d <= st.range && d >= st.minRange && u.cooldown <= 0 && !u.overheated
        && (!st.mustStop || moved < 0.01)
        && (st.indirect || !this.hasForest || this.map.losClear(u.x, u.y, target.x, target.y));
      if (canFire) {
        u.cooldown = st.interval;
        u.heat += st.heatPerShot;
        if (u.heat >= st.heatCap) u.overheated = true;
        this.fire(u.side, u.x, u.y, target, st.shotDamage, st.aoe, st.indirect, u.side === 0 ? '#3ee6ff' : '#ff5a3c');
      }
      u.state = moved > 0.01 ? 'move' : 'fight';
    } else {
      moved = this.moveToward(u, gx, gy, st.speed, key);
      u.state = 'move';
    }
    u.moved = moved;
  }

  private tickProjectiles() {
    const alive: Projectile[] = [];
    for (const p of this.projectiles) {
      if (!p.indirect) {
        const t = this.units.find(u => u.id === p.targetId) ?? this.buildings.find(b => b.id === p.targetId);
        if (t && t.hp > 0) { p.tx = t.x; p.ty = t.y; }
      }
      const dx = p.tx - p.x, dy = p.ty - p.y;
      const d = Math.hypot(dx, dy);
      const step = p.speed * DT;
      if (d <= step) {
        // impact
        if (p.aoe > 0) {
          for (const u of this.units) {
            if (u.side === p.side || u.hp <= 0) continue;
            if (Math.hypot(u.x - p.tx, u.y - p.ty) <= p.aoe) this.damage(u, p.dmg * (1 - Math.hypot(u.x - p.tx, u.y - p.ty) / (p.aoe + 0.5)));
          }
          for (const b of this.buildings) {
            if (b.side === p.side || b.hp <= 0) continue;
            if (Math.hypot(b.x - p.tx, b.y - p.ty) <= p.aoe + BUILDINGS[b.type].radius) this.damage(b, p.dmg * 0.6);
          }
        } else {
          const t = this.units.find(u => u.id === p.targetId) ?? this.buildings.find(b => b.id === p.targetId);
          if (t && t.hp > 0 && Math.hypot(t.x - p.tx, t.y - p.ty) < 1.5) this.damage(t, p.dmg);
        }
        this.events.push({ t: this.time, type: 'impact', x: p.tx, y: p.ty, side: p.side, data: { aoe: p.aoe, color: p.color } });
      } else {
        p.x += dx / d * step; p.y += dy / d * step;
        alive.push(p);
      }
    }
    this.projectiles = alive;
  }

  private damage(t: Unit | Building, dmg: number) {
    const red = 'stats' in t && t.stats ? t.stats.reduction : 0;
    t.hp -= dmg * (1 - red);
    t.flash = 0.4;
    if ('kind' in t && t.kind === 'worker' && t.frameId >= 0) {
      // worker under fire interrupts construction (flee handled in tickWorker)
    }
  }

  private cleanupDead() {
    const deadU = this.units.filter(u => u.hp <= 0);
    for (const u of deadU) {
      this.events.push({ t: this.time, type: 'death', x: u.x, y: u.y, side: u.side, data: { kind: u.kind, design: u.design } });
      if (u.kind === 'robot' && u.design) {
        const metal = Math.floor(computeStats(u.design, this.level.crystals).cost.metal * 0.4);
        if (metal > 0) this.wrecks.push({ id: this.nextId++, x: u.x, y: u.y, metal });
        this.sides[u.side].lost++;
      }
      if (u.frameId >= 0) {
        const b = this.buildings.find(b => b.id === u.frameId);
        if (b) { b.workers = b.workers.filter(id => id !== u.id); this.assignBuilder(b); }
      }
    }
    if (deadU.length) this.units = this.units.filter(u => u.hp > 0);
    const deadB = this.buildings.filter(b => b.hp <= 0);
    for (const b of deadB) {
      this.events.push({ t: this.time, type: 'buildingDeath', x: b.x, y: b.y, side: b.side, data: { building: b.type } });
      this.log.push({ t: this.time, key: 'buildingLost', side: b.side, params: { building: b.type } });
      this.removeBuilding(b);
    }
    this.wrecks = this.wrecks.filter(w => w.metal > 0.5);
    if (this.wrecks.length > 120) this.wrecks.splice(0, this.wrecks.length - 120);
  }

  /** Compact context for an LLM agent (brief 10: short context, no full history). */
  agentContext(side: number): string {
    const s = this.sides[side];
    const en = this.energy(side);
    const army = this.army(side);
    const byChassis: Record<string, number> = {};
    for (const u of army) byChassis[u.design!.chassis] = (byChassis[u.design!.chassis] ?? 0) + 1;
    const seen = [...s.lastSeen.values()].filter(r => this.time - r.t < 10);
    const enemyRobots = seen.filter(r => r.kind === 'robot').length;
    const recent = this.log.filter(l => this.time - l.t < 20).slice(-4).map(l => l.key).join(',');
    const parts = [
      `map=${this.level.terrain} ${MAP_W}x${MAP_H}${this.fogEnabled ? ' fog' : ''}`,
      side === 1 ? `doctrine=${this.level.doctrine}` : '',
      `t=${this.time.toFixed(0)}`,
      `metal=${s.metal.toFixed(0)} comp=${s.comp.toFixed(0)} cry=${s.cry.toFixed(0)}`,
      `energy=${en.supply}/${en.draw}`,
      `workers=${this.workers(side).length} army=${JSON.stringify(byChassis)}`,
      `design=${JSON.stringify(s.design)}`,
      `tactics=${JSON.stringify(s.tactics)}`,
      this.fogEnabled ? `seen_enemy=${enemyRobots} last_contact=${seen.length ? (this.time - Math.max(...seen.map(r => r.t))).toFixed(0) : 'none'}` : `enemy_army=${this.army(1 - side).length}`,
      s.intel ? `radar: enemy=${s.intel.enemyCount} enemy_design=${JSON.stringify(s.intel.enemyDesign)}` : '',
      `events=${recent}`,
    ];
    return parts.filter(Boolean).join(' | ');
  }
}
