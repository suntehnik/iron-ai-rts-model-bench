import { Rng } from './rng';
import { GameMap, LAYOUT, MAP_H, MAP_W, Pt, Terrain, footprintOrigin, generateMap, mirrorPt } from './map';
import { CLEARANCE_REQ, Nav, NavClass, norm } from './nav';
import {
  Availability,
  CHASSIS,
  Cost,
  Design,
  DesignStats,
  HEAT_CAP,
  HEAT_RESUME,
  WEAPONS,
  ARMOR,
  calcStats,
  damageAfterArmor,
  designSig,
  validateDesign,
} from './parts';
import { BUILDINGS, BuildingType, DOCK_REPAIR, HQ_REPAIR, POWER_USE, START, WORKER } from './buildings';
import type { LevelConfig } from './levels';

export const DT = 0.05; // 20 Hz deterministic tick
export type Team = 0 | 1;

export type Stance = 'advance' | 'hold' | 'defend' | 'retreat' | 'raid';
export type Engage = 'close' | 'max_range';
export type TargetPriority = 'nearest' | 'weakest' | 'workers' | 'buildings' | 'heavy' | 'light' | 'artillery';
export type Formation = 'line' | 'wedge' | 'column';

export interface Tactics {
  stance: Stance;
  engage: Engage;
  target: TargetPriority;
  retreatHp: number;
  formation: Formation;
  rallySize: number;
  guardWorkers: boolean;
}

export const DEFAULT_TACTICS: Tactics = { stance: 'advance', engage: 'close', target: 'nearest', retreatHp: 0.25, formation: 'line', rallySize: 4, guardWorkers: true };

export interface Unit {
  id: number;
  team: Team;
  kind: 'robot' | 'worker';
  design: Design | null;
  designNo: number;
  stats: DesignStats | null;
  x: number;
  y: number;
  px: number;
  py: number;
  angle: number;
  turret: number;
  hp: number;
  maxHp: number;
  armor: number;
  speed: number;
  radius: number;
  vision: number;
  nav: NavClass;
  heat: number;
  overheated: boolean;
  cd: number;
  targetId: number;
  retargetT: number;
  deployT: number;
  moving: boolean;
  path: Pt[] | null;
  pathGoal: Pt | null;
  pathT: number;
  stuckT: number;
  lastX: number;
  lastY: number;
  lastHit: number;
  lastAttacker: number;
  // robot
  waiting: boolean;
  factoryId: number;
  wave: boolean;
  repairing: boolean;
  garrison: boolean;
  slot: number;
  // worker
  job: 'idle' | 'toMine' | 'mining' | 'toDrop' | 'toBuild' | 'building' | 'flee';
  depositId: number;
  wreckId: number;
  carry: number;
  carryKind: 'metal' | 'crystal';
  mineT: number;
  siteId: number;
  fleeT: number;
  animT: number;
}

export interface Building {
  id: number;
  team: Team;
  type: BuildingType;
  x: number;
  y: number;
  size: number;
  cx0: number;
  cy0: number;
  hp: number;
  maxHp: number;
  built: number; // 0..1, 1 = complete
  padId: number;
  cd: number;
  targetId: number;
  // factory
  prod: { design: Design; stats: DesignStats; designNo: number; progress: number; paid: boolean } | null;
  batchLeft: number;
  batchIds: number[];
  blockedT: number;
  // hq
  trainQueue: number;
  trainT: number;
  freeWorkerT: number;
  repairingNow: boolean;
  lastHit: number;
  builders: number[];
  cost: Cost;
}

export interface Wreck {
  id: number;
  x: number;
  y: number;
  metal: number;
  t: number;
  team: Team;
  size: number;
}

export interface Shell {
  team: Team;
  x0: number;
  y0: number;
  tx: number;
  ty: number;
  t: number;
  total: number;
  dmg: number;
  splash: number;
  pierce: number;
}

export interface Fx {
  kind: 'tracer' | 'laser' | 'cannon' | 'plasma' | 'rail' | 'boom' | 'blast' | 'smoke' | 'build' | 'spark';
  x: number;
  y: number;
  x2: number;
  y2: number;
  t: number;
  life: number;
  team: Team;
  size: number;
}

export type EventType =
  | 'unit_lost'
  | 'worker_lost'
  | 'batch_launched'
  | 'enemy_design_spotted'
  | 'hq_attacked'
  | 'building_done'
  | 'building_lost'
  | 'building_started'
  | 'kill'
  | 'design_changed'
  | 'victory'
  | 'defeat';

export interface GameEvent {
  t: number;
  team: Team;
  type: EventType;
  data?: Record<string, string | number>;
}

export interface IntelEntry {
  sig: string;
  design: Design;
  seenNow: number;
  maxSeen: number;
  lastSeen: number;
  firstSeen: number;
}

export interface TeamState {
  team: Team;
  metal: number;
  comp: number;
  crystal: number;
  incomeMul: number;
  powerSupply: number;
  powerDemand: number;
  powerEff: number;
  designs: Design[];
  activeDesign: number;
  batchSize: number;
  autoProduce: boolean;
  tactics: Tactics;
  compReserve: number;
  crystalReserve: number;
  workerTarget: number;
  autoWorkers: boolean;
  intel: Map<string, IntelEntry>;
  vis: Uint8Array;
  explored: Uint8Array;
  stats: { mined: number; minedCrystal: number; kills: number; losses: number; built: number; spent: number; workersLost: number; batches: number };
  available: Availability;
  unlocks: BuildingType[];
  lastHqAlert: number;
}

export interface WorldOptions {
  level: LevelConfig;
  seed?: number;
  arena?: boolean;
  fair?: boolean; // AI vs AI without handicaps
  spectator?: boolean;
}

let nextId = 1;

export const STARTER_DESIGN: Design = { name: 'Рысь', chassis: 'medium', armor: 'light', weapon: 'cannon', drive: 'wheels', modules: [] };

export class World {
  t = 0;
  tick = 0;
  map: GameMap;
  nav: Nav;
  rng: Rng;
  level: LevelConfig;
  units: Unit[] = [];
  buildings: Building[] = [];
  wrecks: Wreck[] = [];
  shells: Shell[] = [];
  fx: Fx[] = [];
  events: GameEvent[] = [];
  teams: [TeamState, TeamState];
  winner: Team | -1 = -1;
  over = false;
  arena: boolean;
  fogEnabled: boolean;
  private unitById = new Map<number, Unit>();
  private bById = new Map<number, Building>();
  listeners: ((e: GameEvent) => void)[] = [];

  constructor(public opts: WorldOptions) {
    nextId = 1;
    this.level = opts.level;
    this.arena = !!opts.arena;
    this.rng = new Rng((opts.seed ?? this.level.seed) * 31 + 7);
    this.map = this.arena ? generateMap({ template: 'flat', seed: 1, mirrored: true, crystals: false }) : generateMap(this.level);
    if (this.arena) this.map.deposits = [];
    this.nav = new Nav(this.map);
    this.fogEnabled = this.level.fog && !this.arena;
    const lv = this.level;
    const fair = !!opts.fair;
    const mkTeam = (team: Team): TeamState => {
      const enemy = team === 1 && !fair;
      const chassis = enemy ? lv.enemyChassis : (['light', 'medium', 'heavy'] as const).slice();
      return {
        team,
        metal: START.metal,
        comp: START.comp,
        crystal: START.crystal,
        incomeMul: enemy ? lv.enemyIncome : 1,
        powerSupply: 0,
        powerDemand: 0,
        powerEff: 1,
        designs: [{ ...STARTER_DESIGN, modules: [] }],
        activeDesign: 0,
        batchSize: 3,
        autoProduce: true,
        tactics: { ...DEFAULT_TACTICS },
        compReserve: 120,
        crystalReserve: lv.crystals ? 40 : 0,
        workerTarget: 7,
        autoWorkers: team === 0,
        intel: new Map(),
        vis: new Uint8Array(MAP_W * MAP_H),
        explored: new Uint8Array(MAP_W * MAP_H),
        stats: { mined: 0, minedCrystal: 0, kills: 0, losses: 0, built: 0, spent: 0, workersLost: 0, batches: 0 },
        available: { crystalsEnabled: lv.crystals, tier2: !lv.tier2NeedsLab, chassis: [...chassis] },
        unlocks: fair ? [...new Set([...lv.unlocks, ...lv.enemyBuilds])] : team === 0 ? [...lv.unlocks] : [...lv.enemyBuilds],
        lastHqAlert: -99,
      };
    };
    this.teams = [mkTeam(0), mkTeam(1)];
    if (!this.arena) this.setupBases();
    if (!this.fogEnabled) for (const tm of this.teams) tm.vis.fill(1), tm.explored.fill(1);
    this.updatePower();
    this.updateFog();
  }

  // ------------------------------------------------------------ setup

  private setupBases() {
    const lv = this.level;
    const fair = !!this.opts.fair;
    for (const team of [0, 1] as Team[]) {
      const tr = (p: Pt) => (team === 0 ? p : mirrorPt(p));
      const hq = this.addBuilding(team, 'hq', tr(LAYOUT.hq), 1);
      if (team === 1 && !fair) {
        hq.maxHp *= lv.hqHpMul;
        hq.hp = hq.maxHp;
      }
      this.addBuilding(team, 'factory', tr(LAYOUT.factory), 1);
      this.addBuilding(team, 'power', tr(LAYOUT.power), 1);
      for (let i = 0; i < START.workers; i++) {
        const a = (i / START.workers) * Math.PI * 2;
        this.spawnWorker(team, hq.x + Math.cos(a) * 3.8, hq.y + Math.sin(a) * 3.8);
      }
    }
    if (!fair) {
      const pads = this.map.pads.filter((p) => p.team === 1 && p.zone === 'base');
      let pi = 0;
      if (lv.enemyArtillery) this.addBuilding(1, 'artillery', pads[pi++ % pads.length], 1, pads[pi - 1].id);
      if (lv.enemySecondFactory) this.addBuilding(1, 'factory', pads[pi++ % pads.length], 1, pads[pi - 1].id);
      if (lv.id >= 5) this.addBuilding(1, 'turret', pads[pi++ % pads.length], 1, pads[pi - 1].id);
      // garrison
      const gd: Design = lv.enemyChassis.includes('medium')
        ? { name: 'Страж', chassis: 'medium', armor: 'heavy', weapon: 'cannon', drive: 'tracks', modules: [] }
        : { name: 'Страж', chassis: 'light', armor: 'light', weapon: 'mg', drive: 'wheels', modules: [] };
      const st = calcStats(gd, this.teams[1].available);
      const hq = this.hq(1)!;
      for (let i = 0; i < lv.garrison; i++) {
        const u = this.spawnRobot(1, gd, st, 0, hq.x - 5 - i * 1.6, hq.y + 4 + (i % 2) * 1.5);
        u.garrison = true;
      }
    }
  }

  addBuilding(team: Team, type: BuildingType, p: Pt, built: number, padId = 0): Building {
    const def = BUILDINGS[type];
    const size = def.size;
    const cx0 = footprintOrigin(p.x, size);
    const cy0 = footprintOrigin(p.y, size);
    const b: Building = {
      id: nextId++,
      team,
      type,
      x: cx0 + size / 2,
      y: cy0 + size / 2,
      size,
      cx0,
      cy0,
      hp: built >= 1 ? def.hp : Math.max(10, def.hp * 0.1),
      maxHp: def.hp,
      built,
      padId,
      cd: 0,
      targetId: 0,
      prod: null,
      batchLeft: 0,
      batchIds: [],
      blockedT: 0,
      trainQueue: 0,
      trainT: 0,
      freeWorkerT: 0,
      repairingNow: false,
      lastHit: -99,
      builders: [],
      cost: { ...def.cost },
    };
    this.buildings.push(b);
    this.bById.set(b.id, b);
    this.map.setOccupied(cx0, cy0, size, 1);
    this.map.recomputeClearance();
    return b;
  }

  spawnWorker(team: Team, x: number, y: number): Unit {
    const u = this.baseUnit(team, 'worker', x, y);
    u.hp = u.maxHp = WORKER.hp;
    u.speed = WORKER.speed;
    u.radius = WORKER.radius;
    u.vision = WORKER.vision;
    u.nav = 'worker';
    this.units.push(u);
    this.unitById.set(u.id, u);
    return u;
  }

  spawnRobot(team: Team, design: Design, stats: DesignStats, designNo: number, x: number, y: number): Unit {
    const u = this.baseUnit(team, 'robot', x, y);
    u.design = { ...design, modules: [...design.modules] };
    u.stats = stats;
    u.designNo = designNo;
    u.hp = u.maxHp = stats.hp;
    u.armor = stats.armor;
    u.speed = stats.speed;
    u.radius = stats.radius;
    u.vision = stats.vision;
    u.nav = design.chassis;
    this.units.push(u);
    this.unitById.set(u.id, u);
    return u;
  }

  private baseUnit(team: Team, kind: 'robot' | 'worker', x: number, y: number): Unit {
    return {
      id: nextId++,
      team,
      kind,
      design: null,
      designNo: 0,
      stats: null,
      x,
      y,
      px: x,
      py: y,
      angle: team === 0 ? -0.5 : Math.PI - 0.5,
      turret: team === 0 ? -0.5 : Math.PI - 0.5,
      hp: 1,
      maxHp: 1,
      armor: 0,
      speed: 1,
      radius: 0.5,
      vision: 10,
      nav: 'light',
      heat: 0,
      overheated: false,
      cd: 0,
      targetId: 0,
      retargetT: 0,
      deployT: 0,
      moving: false,
      path: null,
      pathGoal: null,
      pathT: 0,
      stuckT: 0,
      lastX: x,
      lastY: y,
      lastHit: -99,
      lastAttacker: 0,
      waiting: false,
      factoryId: 0,
      wave: false,
      repairing: false,
      garrison: false,
      slot: 0,
      job: 'idle',
      depositId: 0,
      wreckId: 0,
      carry: 0,
      carryKind: 'metal',
      mineT: 0,
      siteId: 0,
      fleeT: 0,
      animT: 0,
    };
  }

  // ------------------------------------------------------------ queries

  unit(id: number) {
    return this.unitById.get(id);
  }
  building(id: number) {
    return this.bById.get(id);
  }
  hq(team: Team) {
    return this.buildings.find((b) => b.team === team && b.type === 'hq');
  }
  activeDesign(team: Team): Design {
    const t = this.teams[team];
    return t.designs[t.activeDesign];
  }
  robots(team: Team) {
    return this.units.filter((u) => u.team === team && u.kind === 'robot');
  }
  workers(team: Team) {
    return this.units.filter((u) => u.team === team && u.kind === 'worker');
  }
  popCap(team: Team) {
    return 30 + 10 * this.buildings.filter((b) => b.team === team && b.type === 'power' && b.built >= 1).length;
  }
  pop(team: Team) {
    let n = 0;
    for (const u of this.units) if (u.team === team) n++;
    return n;
  }
  isVisibleTo(team: Team, x: number, y: number): boolean {
    if (!this.fogEnabled) return true;
    const cx = Math.floor(x),
      cy = Math.floor(y);
    if (cx < 0 || cy < 0 || cx >= MAP_W || cy >= MAP_H) return false;
    return this.teams[team].vis[cy * MAP_W + cx] === 1;
  }
  emit(team: Team, type: EventType, data?: Record<string, string | number>) {
    const e: GameEvent = { t: this.t, team, type, data };
    this.events.push(e);
    if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
    for (const l of this.listeners) l(e);
  }
  canAfford(team: Team, c: Cost) {
    const t = this.teams[team];
    return t.metal >= c.metal && t.comp >= c.comp && (c.crystal <= 0 || t.crystal >= c.crystal);
  }
  pay(team: Team, c: Cost) {
    const t = this.teams[team];
    t.metal -= c.metal;
    t.comp -= c.comp;
    t.crystal -= c.crystal;
    t.stats.spent += c.metal + c.comp + c.crystal;
  }

  // ------------------------------------------------------------ commands (validated entry points)

  /** Make `design` the active design for the next batches. Returns violations if invalid. */
  setDesign(team: Team, design: Design): string[] {
    const tm = this.teams[team];
    const v = validateDesign(design, tm.available);
    if (v.length) return v.map((x) => `${x.code}:${x.detail}`);
    tm.designs.push({ ...design, modules: [...design.modules] });
    tm.activeDesign = tm.designs.length - 1;
    this.emit(team, 'design_changed', { name: design.name, sig: designSig(design), no: tm.activeDesign });
    return [];
  }

  setBatchSize(team: Team, n: number) {
    this.teams[team].batchSize = Math.max(1, Math.min(8, Math.round(n)));
  }

  setTactics(team: Team, t: Partial<Tactics>) {
    const tm = this.teams[team];
    const prevStance = tm.tactics.stance;
    tm.tactics = { ...tm.tactics, ...t };
    tm.tactics.retreatHp = Math.max(0, Math.min(0.8, tm.tactics.retreatHp));
    tm.tactics.rallySize = Math.max(1, Math.min(20, Math.round(tm.tactics.rallySize)));
    if (prevStance !== tm.tactics.stance) {
      for (const u of this.units) if (u.team === team && u.kind === 'robot') {
        if (tm.tactics.stance !== 'advance') u.wave = false;
        if (tm.tactics.stance === 'advance' && prevStance === 'raid') u.wave = true;
        u.path = null;
      }
    }
  }

  trainWorkers(team: Team, n: number): number {
    const hq = this.hq(team);
    if (!hq) return 0;
    const k = Math.max(0, Math.min(5, Math.round(n)));
    const tm = this.teams[team];
    if (tm.autoWorkers) tm.workerTarget = Math.min(16, tm.workerTarget + k);
    else hq.trainQueue += k;
    return k;
  }

  /** Order a building on a pad. Resources are paid immediately; a worker builds it. */
  orderBuilding(team: Team, type: BuildingType, place: 'base' | 'forward' | 'north' | 'south' | 'auto' = 'auto'): { ok: boolean; error?: string; id?: number } {
    const tm = this.teams[team];
    if (type === 'hq') return { ok: false, error: 'not_buildable' };
    if (type !== 'power' && type !== 'factory' && !tm.unlocks.includes(type)) return { ok: false, error: 'locked' };
    const sites = this.buildings.filter((b) => b.team === team && b.built < 1);
    if (sites.length >= 2) return { ok: false, error: 'max_sites' };
    const def = BUILDINGS[type];
    const cost = { ...def.cost };
    if (!tm.available.crystalsEnabled) cost.crystal = 0;
    if (!this.canAfford(team, cost)) return { ok: false, error: 'no_resources' };
    const usedPads = new Set(this.buildings.map((b) => b.padId).filter((x) => x));
    const hq = this.hq(team);
    const mid = MAP_H / 2;
    let pads = this.map.pads.filter((p) => p.team === team && !usedPads.has(p.id));
    if (place === 'base') pads = pads.filter((p) => p.zone === 'base');
    else if (place === 'forward') pads = pads.filter((p) => p.zone === 'forward');
    else if (place === 'north') pads = pads.filter((p) => p.y < mid - 3 || (team === 0 ? p.y < 42 : p.y < 18));
    else if (place === 'south') pads = pads.filter((p) => (team === 0 ? p.y >= 42 : p.y >= 18));
    else if (type === 'turret' || type === 'artillery') pads = pads.sort((a, b) => (a.zone === 'forward' ? 0 : 1) - (b.zone === 'forward' ? 0 : 1));
    // default ordering: closest to HQ (forward ones last unless requested)
    if (place !== 'forward' && hq) pads = pads.slice().sort((a, b) => (a.zone === b.zone ? Math.hypot(a.x - hq.x, a.y - hq.y) - Math.hypot(b.x - hq.x, b.y - hq.y) : a.zone === 'base' ? -1 : 1));
    if (type === 'depot') pads = pads.slice().sort((a, b) => (a.zone === 'forward' ? -1 : 0) - (b.zone === 'forward' ? -1 : 0));
    const pad = pads[0];
    if (!pad) return { ok: false, error: 'no_pad' };
    this.pay(team, cost);
    const b = this.addBuilding(team, type, pad, 0, pad.id);
    b.cost = cost;
    this.emit(team, 'building_started', { type, id: b.id });
    return { ok: true, id: b.id };
  }

  cancelSite(team: Team, id: number): boolean {
    const b = this.bById.get(id);
    if (!b || b.team !== team || b.built >= 1) return false;
    const tm = this.teams[team];
    tm.metal += Math.round(b.cost.metal * 0.75);
    tm.comp += Math.round(b.cost.comp * 0.75);
    tm.crystal += Math.round(b.cost.crystal * 0.75);
    this.removeBuilding(b);
    return true;
  }

  // ------------------------------------------------------------ main step

  step() {
    if (this.over) return;
    this.t += DT;
    this.tick++;
    for (const u of this.units) {
      u.px = u.x;
      u.py = u.y;
    }
    if (this.tick % 10 === 0) this.updatePower();
    if (!this.arena) {
      this.economy();
      this.buildingsStep();
      this.construction();
    }
    for (const u of this.units) {
      if (u.hp <= 0) continue;
      if (u.kind === 'worker') this.workerStep(u);
      else this.robotStep(u);
    }
    this.separate();
    this.shellsStep();
    this.cleanup();
    if (this.tick % 4 === 0) this.updateFog();
    if (this.tick % 2 === 0) this.updateWave();
    // fx aging
    for (const f of this.fx) f.t += DT;
    if (this.fx.length) this.fx = this.fx.filter((f) => f.t < f.life);
    if (this.tick % 20 === 0) this.wrecks = this.wrecks.filter((w) => this.t - w.t < 120 && w.metal > 0.5);
    this.checkEnd();
  }

  private checkEnd() {
    if (this.arena) {
      const a = this.robots(0).length,
        b = this.robots(1).length;
      if (a === 0 || b === 0) {
        this.over = true;
        this.winner = a > 0 ? 0 : b > 0 ? 1 : -1;
      }
      return;
    }
    for (const team of [0, 1] as Team[]) {
      if (!this.hq(team)) {
        this.over = true;
        this.winner = (1 - team) as Team;
        this.emit((1 - team) as Team, 'victory');
        this.emit(team, 'defeat');
        return;
      }
    }
  }

  // ------------------------------------------------------------ economy

  updatePower() {
    for (const tm of this.teams) {
      let supply = 0,
        demand = 0;
      for (const b of this.buildings) {
        if (b.team !== tm.team || b.built < 1) continue;
        const def = BUILDINGS[b.type];
        if (def.power > 0) supply += def.power;
        else demand += -def.power;
        if (b.type === 'factory' && b.prod) demand += POWER_USE.factory;
        if (b.type === 'dock' && b.repairingNow) demand += POWER_USE.dockRepair;
        if (b.type === 'hq' && this.assemblerActive(tm)) demand += POWER_USE.assembler;
      }
      for (const u of this.units) if (u.team === tm.team && u.kind === 'worker' && u.job === 'mining') demand += POWER_USE.workerMining;
      tm.powerSupply = supply;
      tm.powerDemand = demand;
      tm.powerEff = demand <= 0 ? 1 : Math.min(1, supply / demand);
    }
  }

  private assemblerActive(tm: TeamState) {
    return tm.comp < tm.compReserve && tm.metal >= 30;
  }

  private economy() {
    for (const tm of this.teams) {
      if (!this.hq(tm.team)) continue;
      // components assembler in HQ: 2 metal -> 1 component
      if (this.assemblerActive(tm)) {
        const rate = 3.6 * tm.powerEff * DT;
        tm.comp += rate;
        tm.metal -= rate * 2;
      }
    }
  }

  private buildingsStep() {
    for (const b of this.buildings) {
      if (b.built < 1) continue;
      const tm = this.teams[b.team];
      if (b.type === 'factory') this.factoryStep(b, tm);
      if (b.type === 'hq') this.hqStep(b, tm);
      if (b.type === 'dock') this.dockStep(b, tm);
      const w = BUILDINGS[b.type].weapon;
      if (w) this.buildingWeaponStep(b, tm, w);
    }
  }

  private factoryStep(b: Building, tm: TeamState) {
    // a partially built batch is released if production is blocked (pop cap, resources, paused)
    if (b.batchIds.length && (!b.prod || !b.prod.paid)) {
      b.blockedT += DT;
      if (b.blockedT > 12) {
        b.batchLeft = 0;
        this.releaseBatch(b);
      }
    } else b.blockedT = 0;
    if (!b.prod) {
      if (!tm.autoProduce) return;
      if (this.pop(b.team) >= this.popCap(b.team)) return;
      const d = tm.designs[tm.activeDesign];
      const st = calcStats(d, tm.available);
      if (validateDesign(d, tm.available).length) return;
      if (b.batchLeft <= 0) {
        b.batchLeft = tm.batchSize;
        b.batchIds = [];
      }
      b.prod = { design: d, stats: st, designNo: tm.activeDesign, progress: 0, paid: false };
    }
    const p = b.prod;
    if (!p.paid) {
      if (!this.canAfford(b.team, p.stats.cost)) return;
      this.pay(b.team, p.stats.cost);
      p.paid = true;
    }
    p.progress += (DT * tm.powerEff) / p.stats.buildTime;
    if (p.progress >= 1) {
      const out = this.factoryExit(b);
      const u = this.spawnRobot(b.team, p.design, p.stats, p.designNo, out.x, out.y);
      u.waiting = true;
      u.factoryId = b.id;
      u.slot = b.batchIds.length;
      b.batchIds.push(u.id);
      b.batchLeft--;
      b.prod = null;
      if (b.batchLeft <= 0) this.releaseBatch(b);
    }
  }

  factoryExit(b: Building): Pt {
    const enemy = this.map.hq[1 - b.team];
    const d = norm({ x: enemy.x - b.x, y: enemy.y - b.y });
    return { x: b.x + d.x * (b.size / 2 + 1.6), y: b.y + d.y * (b.size / 2 + 1.6) };
  }

  private releaseBatch(b: Building) {
    const ids = b.batchIds.filter((id) => this.unitById.has(id));
    for (const id of ids) {
      const u = this.unitById.get(id)!;
      u.waiting = false;
    }
    b.batchIds = [];
    this.teams[b.team].stats.batches++;
    if (ids.length) {
      const u = this.unitById.get(ids[0])!;
      this.emit(b.team, 'batch_launched', { count: ids.length, name: u.design?.name ?? '', no: u.designNo });
    }
  }

  private hqStep(b: Building, tm: TeamState) {
    // keep the harvester count at the team's target (player/agent adjust the target)
    const nWorkers = this.units.reduce((n, u) => n + (u.team === b.team && u.kind === 'worker' ? 1 : 0), 0);
    if (tm.autoWorkers && nWorkers + b.trainQueue < tm.workerTarget) b.trainQueue++;
    // worker training
    if (b.trainQueue > 0) {
      if (b.trainT === 0) {
        if (tm.metal >= WORKER.cost && this.pop(b.team) < this.popCap(b.team)) {
          tm.metal -= WORKER.cost;
          b.trainT = 0.0001;
        }
      } else {
        b.trainT += DT / WORKER.trainTime;
        if (b.trainT >= 1) {
          b.trainT = 0;
          b.trainQueue--;
          const a = this.rng.range(0, Math.PI * 2);
          this.spawnWorker(b.team, b.x + Math.cos(a) * 3.6, b.y + Math.sin(a) * 3.6);
        }
      }
    }
    // free worker when none left
    if (!this.units.some((u) => u.team === b.team && u.kind === 'worker')) {
      b.freeWorkerT += DT;
      if (b.freeWorkerT > 5) {
        b.freeWorkerT = 0;
        this.spawnWorker(b.team, b.x + 3.5, b.y + 1);
      }
    } else b.freeWorkerT = 0;
    // repair nearby units
    for (const u of this.units) {
      if (u.team !== b.team || u.hp >= u.maxHp) continue;
      if (Math.hypot(u.x - b.x, u.y - b.y) < 7) u.hp = Math.min(u.maxHp, u.hp + HQ_REPAIR * DT);
    }
    if (this.t - b.lastHit < 1 && this.t - tm.lastHqAlert > 15) {
      tm.lastHqAlert = this.t;
      this.emit(b.team, 'hq_attacked');
    }
  }

  private dockStep(b: Building, tm: TeamState) {
    b.repairingNow = false;
    for (const u of this.units) {
      if (u.team !== b.team || u.hp >= u.maxHp) continue;
      if (Math.hypot(u.x - b.x, u.y - b.y) < b.size / 2 + 2.5) {
        u.hp = Math.min(u.maxHp, u.hp + DOCK_REPAIR * tm.powerEff * DT);
        b.repairingNow = true;
      }
    }
  }

  private buildingWeaponStep(b: Building, tm: TeamState, w: NonNullable<(typeof BUILDINGS)['hq']['weapon']>) {
    b.cd -= DT * (b.type === 'hq' ? 1 : tm.powerEff);
    if (b.cd > 0) return;
    let tgt = this.unitById.get(b.targetId);
    const inRange = (u: Unit) => Math.hypot(u.x - b.x, u.y - b.y) <= w.range + b.size / 2 && this.isVisibleTo(b.team, u.x, u.y) && (w.indirect || this.map.los(b.x, b.y, u.x, u.y));
    if (!tgt || tgt.hp <= 0 || !inRange(tgt)) {
      tgt = undefined;
      let bd = Infinity;
      for (const u of this.units) {
        if (u.team === b.team || u.hp <= 0) continue;
        const d = Math.hypot(u.x - b.x, u.y - b.y);
        if (d < bd && inRange(u)) {
          bd = d;
          tgt = u;
        }
      }
      b.targetId = tgt?.id ?? 0;
    }
    if (!tgt) return;
    b.cd = w.cooldown;
    if (w.indirect) {
      const d = Math.hypot(tgt.x - b.x, tgt.y - b.y);
      this.shells.push({ team: b.team, x0: b.x, y0: b.y, tx: tgt.x, ty: tgt.y, t: 0, total: 0.6 + d / 14, dmg: w.dmg, splash: w.splash, pierce: w.pierce });
    } else {
      this.hitUnit(tgt, w.dmg, w.pierce, b.id, b.team);
      this.addFx(b.type === 'hq' ? 'tracer' : 'cannon', b.x, b.y - 0.4, tgt.x, tgt.y, b.team, 0.12, 1);
    }
  }

  // ------------------------------------------------------------ construction by workers

  private construction() {
    for (const b of this.buildings) {
      if (b.built >= 1) continue;
      b.builders = b.builders.filter((id) => {
        const u = this.unitById.get(id);
        return u && u.siteId === b.id;
      });
      const want = this.teams[b.team].workerTarget >= 0 ? (b.type === 'factory' || b.type === 'lab' ? 2 : 1) : 1;
      if (b.builders.length < want) {
        // nearest worker with least cargo that is not fleeing / building
        let best: Unit | undefined;
        let bs = Infinity;
        for (const u of this.units) {
          if (u.team !== b.team || u.kind !== 'worker' || u.siteId || u.job === 'flee') continue;
          const s = Math.hypot(u.x - b.x, u.y - b.y) + u.carry * 0.8;
          if (s < bs) {
            bs = s;
            best = u;
          }
        }
        if (best && (b.builders.length === 0 || this.workers(b.team).length > 3)) {
          best.siteId = b.id;
          best.job = 'toBuild';
          best.path = null;
          b.builders.push(best.id);
        }
      }
      // progress
      const active = b.builders.map((id) => this.unitById.get(id)!).filter((u) => u.job === 'building');
      if (active.length) {
        const mul = active.length >= 2 ? 1.6 : 1;
        const def = BUILDINGS[b.type];
        b.built = Math.min(1, b.built + (DT * mul) / def.buildTime);
        b.hp = Math.min(b.maxHp, Math.max(b.hp, b.maxHp * (0.1 + 0.9 * b.built)));
        if (this.tick % 6 === 0) this.addFx('build', b.x + this.rng.range(-1, 1), b.y + this.rng.range(-1, 1), 0, 0, b.team, 0.4, 1);
        if (b.built >= 1) {
          b.hp = b.maxHp;
          for (const u of active) {
            u.siteId = 0;
            u.job = 'idle';
          }
          b.builders = [];
          this.teams[b.team].stats.built++;
          this.emit(b.team, 'building_done', { type: b.type, id: b.id });
          this.updatePower();
          this.refreshAvailability();
        }
      }
    }
  }

  // ------------------------------------------------------------ movement

  private terrainSpeed(u: Unit) {
    if (this.map.terrainAt(u.x, u.y) === Terrain.Swamp) return u.nav === 'heavy' ? 0.4 : 0.5;
    return 1;
  }

  /**
   * Move a unit toward goal. Uses straight line if walkable, a shared flow field
   * for common goals (flowKey), otherwise a cached A* path.
   * Returns true when within `radius` of the goal.
   */
  moveTo(u: Unit, gx: number, gy: number, radius: number, flowKey: string | null = null, flowRadius = radius): boolean {
    const dist = Math.hypot(gx - u.x, gy - u.y);
    if (dist <= radius) {
      u.moving = false;
      return true;
    }
    const req = CLEARANCE_REQ[u.nav];
    let dir: Pt | null = null;
    if (dist < 40 && this.map.lineWalkable(u.x, u.y, gx, gy, Math.min(req, this.map.clearanceAt(u.x, u.y))) && !this.swampOnLine(u, gx, gy)) {
      dir = norm({ x: gx - u.x, y: gy - u.y });
      u.path = null;
    } else if (flowKey) {
      const f = this.nav.flow(flowKey, { x: gx, y: gy }, flowRadius, u.nav);
      dir = this.nav.flowDir(f, u.x, u.y, req);
      if (dir && dir.x === 0 && dir.y === 0) dir = norm({ x: gx - u.x, y: gy - u.y });
    } else {
      if (!u.path || !u.pathGoal || Math.hypot(u.pathGoal.x - gx, u.pathGoal.y - gy) > 3 || this.t - u.pathT > 4) {
        const path = this.nav.astar(u.x, u.y, gx, gy, u.nav);
        u.path = path && path.length ? path : [{ x: gx, y: gy }];
        u.pathGoal = { x: gx, y: gy };
        u.pathT = this.t;
      }
      while (u.path.length > 1 && Math.hypot(u.path[0].x - u.x, u.path[0].y - u.y) < 0.8) u.path.shift();
      const wp = u.path[0];
      dir = norm({ x: wp.x - u.x, y: wp.y - u.y });
    }
    if (!dir) {
      dir = norm({ x: gx - u.x, y: gy - u.y });
    }
    const sp = u.speed * this.terrainSpeed(u) * DT;
    this.stepUnit(u, dir.x * sp, dir.y * sp);
    u.moving = true;
    u.angle = turnToward(u.angle, Math.atan2(dir.y, dir.x), 6 * DT);
    return false;
  }

  private swampOnLine(u: Unit, gx: number, gy: number): boolean {
    if (this.map.terrainAt(u.x, u.y) === Terrain.Swamp) return false;
    const d = Math.hypot(gx - u.x, gy - u.y);
    if (d < 4) return false;
    const n = Math.ceil(d / 1.5);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (this.map.terrainAt(u.x + (gx - u.x) * t, u.y + (gy - u.y) * t) === Terrain.Swamp) return true;
    }
    return false;
  }

  private stepUnit(u: Unit, dx: number, dy: number) {
    const m = this.map;
    const ok = (x: number, y: number) => m.clearanceAt(x, y) >= 0.75;
    if (ok(u.x + dx, u.y + dy)) {
      u.x += dx;
      u.y += dy;
    } else if (ok(u.x + dx, u.y)) u.x += dx;
    else if (ok(u.x, u.y + dy)) u.y += dy;
  }

  private separate() {
    const us = this.units;
    const n = us.length;
    // bucket grid for O(n) neighbour checks
    const cell = 3;
    const gw = Math.ceil(MAP_W / cell);
    const buckets = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const k = Math.floor(us[i].x / cell) + Math.floor(us[i].y / cell) * gw;
      let arr = buckets.get(k);
      if (!arr) buckets.set(k, (arr = []));
      arr.push(i);
    }
    for (let i = 0; i < n; i++) {
      const a = us[i];
      const bx = Math.floor(a.x / cell),
        by = Math.floor(a.y / cell);
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const arr = buckets.get(bx + ox + (by + oy) * gw);
          if (!arr) continue;
          for (const j of arr) {
            if (j <= i) continue;
            const b = us[j];
            const dx = b.x - a.x,
              dy = b.y - a.y;
            const min = (a.radius + b.radius) * 0.9;
            const d2 = dx * dx + dy * dy;
            if (d2 >= min * min) continue;
            const d = Math.sqrt(d2) || 0.01;
            const push = (min - d) * 0.5;
            const nx = d2 === 0 ? 1 : dx / d,
              ny = d2 === 0 ? 0 : dy / d;
            const wa = a.deployT > 0 ? 0.2 : 1,
              wb = b.deployT > 0 ? 0.2 : 1;
            this.stepUnit(a, -nx * push * wa, -ny * push * wa);
            this.stepUnit(b, nx * push * wb, ny * push * wb);
          }
        }
    }
  }

  // ------------------------------------------------------------ workers

  private dropPoints(team: Team) {
    return this.buildings.filter((b) => b.team === team && b.built >= 1 && (b.type === 'hq' || b.type === 'depot'));
  }

  private workerStep(u: Unit) {
    u.animT += DT;
    const tm = this.teams[u.team];
    // flee if shot at
    if (this.t - u.lastHit < 0.2 && u.job !== 'flee') {
      u.job = 'flee';
      u.fleeT = 4;
      u.path = null;
    }
    if (u.job === 'flee') {
      const hq = this.hq(u.team);
      u.fleeT -= DT;
      if (hq) this.moveTo(u, hq.x, hq.y, hq.size / 2 + 1.2, `drop${hq.id}`, hq.size / 2 + 1.5);
      if (u.fleeT <= 0) u.job = u.siteId ? 'toBuild' : 'idle';
      return;
    }
    if (u.siteId) {
      const site = this.bById.get(u.siteId);
      if (!site || site.built >= 1) {
        u.siteId = 0;
        u.job = 'idle';
      } else {
        if (this.moveTo(u, site.x, site.y, site.size / 2 + 1.3, `site${site.id}`, site.size / 2 + 1.8)) {
          u.job = 'building';
          u.animT += DT;
        } else u.job = 'toBuild';
        return;
      }
    }
    if (u.job === 'idle') {
      if (u.carry >= (u.carryKind === 'crystal' ? WORKER.crystalCapacity : WORKER.capacity)) u.job = 'toDrop';
      else this.assignMining(u, tm);
    }
    if (u.job === 'toMine') {
      const w = u.wreckId ? this.wrecks.find((x) => x.id === u.wreckId) : undefined;
      if (u.wreckId && (!w || w.metal <= 0)) {
        u.wreckId = 0;
        u.job = 'idle';
        return;
      }
      const dep = this.map.deposits.find((d) => d.id === u.depositId);
      if (!w && (!dep || dep.amount <= 0)) {
        u.job = 'idle';
        return;
      }
      const tx = w ? w.x : dep!.x,
        ty = w ? w.y : dep!.y;
      if (this.moveTo(u, tx, ty, 1.4, w ? null : `dep${dep!.id}`, 1.8)) {
        u.job = 'mining';
        u.mineT = 0;
      }
    } else if (u.job === 'mining') {
      const w = u.wreckId ? this.wrecks.find((x) => x.id === u.wreckId) : undefined;
      const dep = this.map.deposits.find((d) => d.id === u.depositId);
      const crystal = !w && dep?.kind === 'crystal';
      const cap = crystal ? WORKER.crystalCapacity : WORKER.capacity;
      const rate = (crystal ? WORKER.crystalRate : WORKER.mineRate) * tm.powerEff * DT;
      const src = w ? w.metal : dep ? dep.amount : 0;
      const take = Math.min(rate, cap - u.carry, src);
      if (u.carry > 0 && u.carryKind !== (crystal ? 'crystal' : 'metal')) {
        u.job = 'toDrop';
        return;
      }
      u.carryKind = crystal ? 'crystal' : 'metal';
      u.carry += take;
      if (w) w.metal -= take;
      else if (dep) dep.amount -= take;
      if (u.carry >= cap - 1e-6 || src - take <= 0) u.job = 'toDrop';
    } else if (u.job === 'toDrop') {
      const drops = this.dropPoints(u.team);
      if (!drops.length) return;
      let d = drops[0];
      for (const b of drops) if (Math.hypot(b.x - u.x, b.y - u.y) < Math.hypot(d.x - u.x, d.y - u.y)) d = b;
      if (this.moveTo(u, d.x, d.y, d.size / 2 + 1.0, `drop${d.id}`, d.size / 2 + 1.5)) {
        if (u.carryKind === 'crystal') {
          tm.crystal += u.carry;
          tm.stats.minedCrystal += u.carry;
        } else {
          const v = u.carry * tm.incomeMul;
          tm.metal += v;
          tm.stats.mined += v;
        }
        u.carry = 0;
        u.job = 'idle';
      }
    }
  }

  private assignMining(u: Unit, tm: TeamState) {
    const drops = this.dropPoints(u.team);
    if (!drops.length) return;
    const nearestDrop = (x: number, y: number) => Math.min(...drops.map((b) => Math.hypot(b.x - x, b.y - y)));
    // wrecks near own drop points (salvage)
    let bestW: Wreck | undefined;
    let bwd = 13;
    for (const w of this.wrecks) {
      if (w.metal < 3) continue;
      const d = nearestDrop(w.x, w.y);
      if (d < bwd && this.isVisibleTo(u.team, w.x, w.y) && !this.dangerAt(u.team, w.x, w.y)) {
        const taken = this.units.filter((o) => o.wreckId === w.id && o.team === u.team).length;
        if (taken < 2) {
          bwd = d;
          bestW = w;
        }
      }
    }
    if (bestW && this.rng.next() < 0.5) {
      u.wreckId = bestW.id;
      u.depositId = 0;
      u.job = 'toMine';
      return;
    }
    const wantCrystal =
      tm.available.crystalsEnabled &&
      tm.crystal < tm.crystalReserve &&
      this.units.filter((o) => o.team === u.team && o.kind === 'worker' && this.map.deposits.find((d) => d.id === o.depositId)?.kind === 'crystal').length <
        Math.ceil(this.workers(u.team).length / 3);
    let best = -1;
    let bs = Infinity;
    for (const d of this.map.deposits) {
      if (d.amount <= 0) continue;
      if ((d.kind === 'crystal') !== wantCrystal) continue;
      if (this.dangerAt(u.team, d.x, d.y)) continue;
      const assigned = this.units.filter((o) => o.team === u.team && o.kind === 'worker' && o.depositId === d.id && o.id !== u.id).length;
      const s = nearestDrop(d.x, d.y) * 1.0 + Math.hypot(d.x - u.x, d.y - u.y) * 0.3 + assigned * 4.5;
      if (s < bs) {
        bs = s;
        best = d.id;
      }
    }
    if (best < 0 && wantCrystal) {
      // fall back to metal
      for (const d of this.map.deposits) {
        if (d.amount <= 0 || d.kind !== 'metal' || this.dangerAt(u.team, d.x, d.y)) continue;
        const s = nearestDrop(d.x, d.y);
        if (s < bs) {
          bs = s;
          best = d.id;
        }
      }
    }
    if (best >= 0) {
      u.depositId = best;
      u.wreckId = 0;
      u.job = 'toMine';
    }
  }

  /** enemy robots visible near point */
  dangerAt(team: Team, x: number, y: number): boolean {
    for (const o of this.units) {
      if (o.team === team || o.kind !== 'robot') continue;
      if (Math.abs(o.x - x) < 9 && Math.abs(o.y - y) < 9 && this.isVisibleTo(team, o.x, o.y)) return true;
    }
    return false;
  }

  // ------------------------------------------------------------ robots

  private objectivePoint(team: Team, frac: number): Pt {
    const a = this.map.hq[team],
      b = this.map.hq[1 - team];
    const p = { x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac };
    return this.nearestPassable(p, CLEARANCE_REQ.heavy);
  }

  private passCache = new Map<string, Pt>();
  nearestPassable(p: Pt, req: number): Pt {
    const k = `${Math.round(p.x)},${Math.round(p.y)},${req},${this.map.version}`;
    const c = this.passCache.get(k);
    if (c) return c;
    let best = p,
      bd = Infinity;
    const cx = Math.floor(p.x),
      cy = Math.floor(p.y);
    for (let r = 0; r < 20 && bd === Infinity; r++)
      for (let y = cy - r; y <= cy + r; y++)
        for (let x = cx - r; x <= cx + r; x++) {
          if (!this.map.passable(x, y, req)) continue;
          const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
          if (d < bd) {
            bd = d;
            best = { x: x + 0.5, y: y + 0.5 };
          }
        }
    this.passCache.set(k, best);
    return best;
  }

  private formationOffset(u: Unit, team: Team): Pt {
    const f = this.teams[team].tactics.formation;
    if (f === 'column') return { x: 0, y: 0 };
    const a = this.map.hq[team],
      b = this.map.hq[1 - team];
    const d = norm({ x: b.x - a.x, y: b.y - a.y });
    const perp = { x: -d.y, y: d.x };
    const k = (u.slot % 9) - 4;
    const lat = k * 1.9;
    const back = f === 'wedge' ? -Math.abs(k) * 1.2 : 0;
    return { x: perp.x * lat + d.x * back, y: perp.y * lat + d.y * back };
  }

  private updateWave() {
    for (const team of [0, 1] as Team[]) {
      const tac = this.teams[team].tactics;
      if (tac.stance !== 'advance') continue;
      const stage = this.objectivePoint(team, 0.22);
      const staged = this.units.filter((u) => u.team === team && u.kind === 'robot' && !u.waiting && !u.wave && !u.garrison && !u.repairing && Math.hypot(u.x - stage.x, u.y - stage.y) < 10);
      if (staged.length >= tac.rallySize || (this.arena && staged.length)) for (const u of staged) u.wave = true;
    }
  }

  private robotStep(u: Unit) {
    const st = u.stats!;
    const tm = this.teams[u.team];
    const tac = tm.tactics;
    u.cd -= DT;
    u.heat = Math.max(0, u.heat - st.dissipation * DT);
    if (u.overheated && u.heat <= HEAT_RESUME) u.overheated = false;

    // retreat for repairs
    if (!u.repairing && tac.retreatHp > 0 && u.hp < u.maxHp * tac.retreatHp && !u.garrison && !this.arena) {
      u.repairing = true;
      u.wave = false;
    }
    if (u.repairing && u.hp >= u.maxHp * 0.92) u.repairing = false;

    // target selection
    u.retargetT -= DT;
    let tgt: Unit | Building | undefined = this.unitById.get(u.targetId) ?? this.bById.get(u.targetId);
    if (u.retargetT <= 0 || !tgt || tgt.hp <= 0) {
      u.retargetT = 0.3 + (u.id % 5) * 0.03;
      tgt = this.pickTarget(u);
      u.targetId = tgt?.id ?? 0;
    }

    const targetDist = tgt ? this.distToTarget(u, tgt) : Infinity;
    const canShootTarget = !!tgt && targetDist <= st.range && targetDist >= st.minRange && (st.indirect || this.map.los(u.x, u.y, tgt.x, tgt.y));

    // movement intent
    let moved = false;
    const anchor = this.anchorFor(u);
    const leash = anchor ? anchor.leash : Infinity;
    const tgtAnchorDist = tgt && anchor ? Math.hypot(tgt.x - anchor.p.x, tgt.y - anchor.p.y) : 0;

    if (u.repairing) {
      const dock = this.nearestOf(u, (b) => b.team === u.team && b.type === 'dock' && b.built >= 1) ?? this.hq(u.team);
      if (dock) moved = !this.moveTo(u, dock.x, dock.y, dock.size / 2 + 1.5, `drop${dock.id}`, dock.size / 2 + 2);
    } else if (tgt && (canShootTarget || tgtAnchorDist < leash)) {
      if (canShootTarget) {
        const isUnit = 'kind' in tgt;
        if (tac.engage === 'max_range' && isUnit && targetDist < st.range * 0.65 && !u.waiting) {
          // kite: back off
          const away = norm({ x: u.x - tgt.x, y: u.y - tgt.y });
          this.stepUnit(u, away.x * u.speed * 0.8 * DT, away.y * u.speed * 0.8 * DT);
          moved = true;
        } else if (tac.engage === 'close' && isUnit && targetDist > st.range * 0.75 && !st.needsDeploy && !u.waiting) {
          this.moveTo(u, tgt.x, tgt.y, st.range * 0.7);
          moved = true;
        }
      } else if (!u.waiting) {
        const want = tac.engage === 'max_range' ? st.range * 0.9 : st.range * 0.75;
        if (st.minRange > 0 && targetDist < st.minRange) {
          const away = norm({ x: u.x - tgt.x, y: u.y - tgt.y });
          this.stepUnit(u, away.x * u.speed * DT, away.y * u.speed * DT);
          moved = true;
        } else {
          moved = !this.moveTo(u, tgt.x, tgt.y, 'kind' in tgt ? want : want + (tgt as Building).size / 2);
        }
      }
    } else if (anchor) {
      const off = anchor.formation ? this.formationOffset(u, u.team) : { x: 0, y: 0 };
      const gx = anchor.p.x + off.x,
        gy = anchor.p.y + off.y;
      const p = anchor.formation ? this.nearestPassable({ x: gx, y: gy }, CLEARANCE_REQ[u.nav]) : { x: gx, y: gy };
      moved = !this.moveTo(u, p.x, p.y, anchor.radius, anchor.flowKey, anchor.flowRadius);
    }
    u.moving = moved;

    // deploy & fire
    if (moved) u.deployT = 0;
    else u.deployT = Math.min(st.deployTime + 0.01, u.deployT + DT);
    if (tgt) u.turret = turnToward(u.turret, Math.atan2(tgt.y - u.y, tgt.x - u.x), 5 * DT);
    else u.turret = turnToward(u.turret, u.angle, 3 * DT);
    if (!moved && !tgt && u.moving === false) {
      /* idle */
    }
    if (canShootTarget && u.cd <= 0 && !u.overheated && (!st.needsDeploy || u.deployT >= st.deployTime) && this.isTargetVisible(u.team, tgt!)) {
      this.fire(u, tgt!);
    }
    // stuck detection: re-path
    if (this.tick % 40 === u.id % 40) {
      if (u.moving && Math.hypot(u.x - u.lastX, u.y - u.lastY) < 0.3) {
        u.path = null;
        u.stuckT++;
        if (u.stuckT > 2) {
          const a = this.rng.range(0, Math.PI * 2);
          this.stepUnit(u, Math.cos(a) * 0.4, Math.sin(a) * 0.4);
        }
      } else u.stuckT = 0;
      u.lastX = u.x;
      u.lastY = u.y;
    }
  }

  private anchorFor(u: Unit): { p: Pt; radius: number; flowKey: string | null; flowRadius: number; leash: number; formation: boolean } | null {
    const team = u.team;
    const tac = this.teams[team].tactics;
    const enemyTeam = (1 - team) as Team;
    if (u.waiting) {
      const f = this.bById.get(u.factoryId);
      const p = f ? this.factoryExit(f) : { x: u.x, y: u.y };
      return { p, radius: 2.5, flowKey: null, flowRadius: 2, leash: 6, formation: false };
    }
    if (this.arena) {
      // test bench: advance straight to the other side
      const enemies = this.units.filter((o) => o.team !== team);
      const c = enemies.length ? { x: enemies[0].x, y: enemies[0].y } : { x: u.x, y: u.y };
      return { p: c, radius: 1, flowKey: null, flowRadius: 1, leash: Infinity, formation: false };
    }
    const hq = this.hq(team);
    if (u.garrison) {
      const p = hq ? { x: hq.x - (team === 0 ? -6 : 6), y: hq.y + (team === 0 ? -5 : 5) } : { x: u.x, y: u.y };
      return { p: this.nearestPassable(p, CLEARANCE_REQ[u.nav]), radius: 3, flowKey: null, flowRadius: 2, leash: 16, formation: false };
    }
    switch (tac.stance) {
      case 'advance': {
        if (!u.wave) return { p: this.objectivePoint(team, 0.22), radius: 2.5, flowKey: null, flowRadius: 3, leash: 12, formation: true };
        const eh = this.hq(enemyTeam);
        if (!eh) return null;
        return { p: { x: eh.x, y: eh.y }, radius: eh.size / 2 + 1, flowKey: `hq${eh.id}`, flowRadius: eh.size / 2 + 4, leash: Infinity, formation: false };
      }
      case 'hold':
        return { p: this.objectivePoint(team, 0.4), radius: 2.5, flowKey: null, flowRadius: 3, leash: 11, formation: true };
      case 'defend':
        return { p: this.objectivePoint(team, 0.1), radius: 2.5, flowKey: null, flowRadius: 3, leash: 20, formation: true };
      case 'retreat':
        return hq ? { p: { x: hq.x, y: hq.y }, radius: hq.size / 2 + 3, flowKey: `drop${hq.id}`, flowRadius: hq.size / 2 + 4, leash: 0, formation: false } : null;
      case 'raid': {
        // go for enemy mining sites
        const deps = this.map.deposits.filter((d) => Math.hypot(d.x - this.map.hq[enemyTeam].x, d.y - this.map.hq[enemyTeam].y) < 30 && d.amount > 0);
        const d = deps[(u.slot + Math.floor(this.t / 25)) % Math.max(1, deps.length)];
        if (!d) return null;
        return { p: { x: d.x, y: d.y }, radius: 2, flowKey: `dep${d.id}`, flowRadius: 2, leash: 14, formation: false };
      }
    }
  }

  private nearestOf(u: Unit, pred: (b: Building) => boolean): Building | undefined {
    let best: Building | undefined;
    let bd = Infinity;
    for (const b of this.buildings) {
      if (!pred(b)) continue;
      const d = Math.hypot(b.x - u.x, b.y - u.y);
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    return best;
  }

  private distToTarget(u: Unit, t: Unit | Building): number {
    if ('kind' in t) return Math.hypot(t.x - u.x, t.y - u.y);
    const hx = t.size / 2;
    const dx = Math.max(Math.abs(u.x - t.x) - hx, 0);
    const dy = Math.max(Math.abs(u.y - t.y) - hx, 0);
    return Math.hypot(dx, dy);
  }

  private isTargetVisible(team: Team, t: Unit | Building) {
    if (!('kind' in t)) return true; // buildings are always known
    return this.isVisibleTo(team, t.x, t.y);
  }

  private pickTarget(u: Unit): Unit | Building | undefined {
    const st = u.stats!;
    const tac = this.teams[u.team].tactics;
    const aggro = Math.max(st.vision * 0.75, st.range + 2);
    let best: Unit | Building | undefined;
    let bs = Infinity;
    // guard workers: respond to attackers of own workers
    if (tac.guardWorkers && !this.arena) {
      for (const w of this.units) {
        if (w.team !== u.team || w.kind !== 'worker' || this.t - w.lastHit > 3) continue;
        const att = this.unitById.get(w.lastAttacker);
        if (att && Math.hypot(att.x - u.x, att.y - u.y) < 22 && this.isVisibleTo(u.team, att.x, att.y)) return att;
      }
    }
    for (const o of this.units) {
      if (o.team === u.team || o.hp <= 0) continue;
      const d = Math.hypot(o.x - u.x, o.y - u.y);
      if (d > aggro) continue;
      if (!this.isVisibleTo(u.team, o.x, o.y)) continue;
      if (!st.indirect && d > st.range && !this.map.los(u.x, u.y, o.x, o.y)) continue;
      let s = d;
      const os = o.stats;
      switch (tac.target) {
        case 'weakest':
          s -= (1 - o.hp / o.maxHp) * 10 + (o.armor < 2 ? 2 : 0);
          break;
        case 'workers':
          if (o.kind === 'worker') s -= 14;
          break;
        case 'buildings':
          s += 4;
          break;
        case 'heavy':
          if (os && os.mass >= 16) s -= 10;
          break;
        case 'light':
          if (os && os.mass < 10) s -= 10;
          break;
        case 'artillery':
          if (os && os.range >= 13) s -= 12;
          break;
      }
      if (o.kind === 'worker' && tac.target !== 'workers') s += 3;
      if (o.id === u.targetId) s -= 2;
      if (s < bs) {
        bs = s;
        best = o;
      }
    }
    for (const b of this.buildings) {
      if (b.team === u.team) continue;
      const d = this.distToTarget(u, b);
      if (d > aggro) continue;
      let s = d + (b.type === 'turret' || b.type === 'artillery' ? -2 : 3);
      if (tac.target === 'buildings') s -= 12;
      if (b.type === 'hq') s -= 1;
      if (b.id === u.targetId) s -= 2;
      if (s < bs) {
        bs = s;
        best = b;
      }
    }
    return best;
  }

  private fire(u: Unit, tgt: Unit | Building) {
    const st = u.stats!;
    const w = WEAPONS[u.design!.weapon];
    u.cd = w.cooldown;
    u.heat += w.heat;
    if (u.heat >= HEAT_CAP) u.overheated = true;
    if (w.indirect) {
      const d = Math.hypot(tgt.x - u.x, tgt.y - u.y);
      // small deterministic scatter
      const sx = this.rng.range(-0.8, 0.8),
        sy = this.rng.range(-0.8, 0.8);
      this.shells.push({ team: u.team, x0: u.x, y0: u.y, tx: tgt.x + sx, ty: tgt.y + sy, t: 0, total: 0.5 + d / 12, dmg: w.dmg, splash: w.splash, pierce: w.pierce });
      this.addFx('blast', u.x, u.y, 0, 0, u.team, 0.25, 0.6);
      return;
    }
    if ('kind' in tgt) this.hitUnit(tgt, w.dmg, w.pierce, u.id, u.team);
    else this.hitBuilding(tgt, w.dmg, w.pierce, u.team);
    const kind = u.design!.weapon === 'mg' ? 'tracer' : u.design!.weapon === 'laser' ? 'laser' : u.design!.weapon === 'plasma' ? 'plasma' : u.design!.weapon === 'railgun' ? 'rail' : 'cannon';
    this.addFx(kind, u.x, u.y, tgt.x, tgt.y, u.team, kind === 'tracer' ? 0.08 : kind === 'rail' ? 0.3 : 0.15, st.dps > 15 ? 1.3 : 1);
    void st;
  }

  hitUnit(t: Unit, dmg: number, pierce: number, srcId: number, srcTeam: Team) {
    const d = damageAfterArmor(dmg, t.armor, pierce);
    t.hp -= d;
    t.lastHit = this.t;
    t.lastAttacker = srcId;
    if (t.hp <= 0) this.killUnit(t, srcTeam);
  }

  hitBuilding(b: Building, dmg: number, pierce: number, srcTeam: Team) {
    const armor = b.built >= 1 ? BUILDINGS[b.type].armor : 0;
    b.hp -= damageAfterArmor(dmg, armor, pierce);
    b.lastHit = this.t;
    if (b.hp <= 0) {
      this.teams[srcTeam].stats.kills++;
      this.emit(b.team, 'building_lost', { type: b.type });
      this.addFx('boom', b.x, b.y, 0, 0, b.team, 1.2, b.size);
      this.wrecks.push({ id: nextId++, x: b.x, y: b.y, metal: b.cost.metal * 0.25 + 20, t: this.t, team: b.team, size: b.size / 2 });
      this.removeBuilding(b);
    }
  }

  private removeBuilding(b: Building) {
    this.buildings = this.buildings.filter((x) => x !== b);
    this.bById.delete(b.id);
    this.map.setOccupied(b.cx0, b.cy0, b.size, 0);
    this.map.recomputeClearance();
    for (const u of this.units) if (u.siteId === b.id) {
      u.siteId = 0;
      u.job = 'idle';
    }
    if (b.type === 'factory') for (const id of b.batchIds) {
      const u = this.unitById.get(id);
      if (u) u.waiting = false;
    }
    this.updatePower();
  }

  private killUnit(t: Unit, srcTeam: Team) {
    if (t.hp > 0 || (t as { dead?: boolean }).dead) return;
    (t as { dead?: boolean }).dead = true;
    const tm = this.teams[t.team];
    this.teams[srcTeam].stats.kills++;
    if (t.kind === 'worker') {
      tm.stats.workersLost++;
      this.emit(t.team, 'worker_lost');
    } else {
      tm.stats.losses++;
      this.emit(t.team, 'unit_lost', { name: t.design?.name ?? '', sig: designSig(t.design!) });
    }
    const metal = t.kind === 'worker' ? 15 : t.stats!.cost.metal * 0.35;
    this.wrecks.push({ id: nextId++, x: t.x, y: t.y, metal, t: this.t, team: t.team, size: t.radius });
    this.addFx('boom', t.x, t.y, 0, 0, t.team, 0.8, t.radius * 2);
  }

  private shellsStep() {
    const keep: Shell[] = [];
    for (const s of this.shells) {
      s.t += DT;
      if (s.t < s.total) {
        keep.push(s);
        continue;
      }
      this.addFx('boom', s.tx, s.ty, 0, 0, s.team, 0.6, s.splash);
      for (const u of this.units) {
        if (u.team === s.team || u.hp <= 0) continue;
        const d = Math.hypot(u.x - s.tx, u.y - s.ty);
        if (d > s.splash + u.radius) continue;
        const red = u.design ? ARMOR[u.design.armor].splashReduce : 0;
        const fall = d < 0.6 ? 1 : 0.6;
        this.hitUnit(u, s.dmg * fall * (1 - red), s.pierce, 0, s.team);
      }
      for (const b of [...this.buildings]) {
        if (b.team === s.team) continue;
        if (Math.abs(b.x - s.tx) < b.size / 2 + s.splash * 0.5 && Math.abs(b.y - s.ty) < b.size / 2 + s.splash * 0.5) this.hitBuilding(b, s.dmg, s.pierce, s.team);
      }
    }
    this.shells = keep;
  }

  private cleanup() {
    if (!this.units.some((u) => u.hp <= 0)) return;
    const alive: Unit[] = [];
    for (const u of this.units) {
      if (u.hp <= 0) {
        if (!(u as { dead?: boolean }).dead) this.killUnit(u, (1 - u.team) as Team);
        this.unitById.delete(u.id);
      } else alive.push(u);
    }
    this.units = alive;
  }

  addFx(kind: Fx['kind'], x: number, y: number, x2: number, y2: number, team: Team, life: number, size: number) {
    if (this.fx.length > 600) return;
    this.fx.push({ kind, x, y, x2, y2, t: 0, life, team, size });
  }

  // ------------------------------------------------------------ fog of war & intel

  updateFog() {
    if (!this.fogEnabled) {
      this.updateIntel();
      return;
    }
    for (const tm of this.teams) {
      const vis = tm.vis;
      vis.fill(0);
      const reveal = (x: number, y: number, r: number) => this.revealFrom(vis, x, y, r);
      for (const u of this.units) if (u.team === tm.team) reveal(u.x, u.y, u.vision);
      for (const b of this.buildings) if (b.team === tm.team) reveal(b.x, b.y, b.built >= 1 ? BUILDINGS[b.type].vision : 6);
      const ex = tm.explored;
      for (let i = 0; i < vis.length; i++) if (vis[i]) ex[i] = 1;
    }
    this.updateIntel();
  }

  private revealFrom(vis: Uint8Array, x: number, y: number, r: number) {
    const m = this.map;
    if (!m.hasForest) {
      const r2 = r * r;
      for (let cy = Math.max(0, Math.floor(y - r)); cy <= Math.min(MAP_H - 1, Math.floor(y + r)); cy++)
        for (let cx = Math.max(0, Math.floor(x - r)); cx <= Math.min(MAP_W - 1, Math.floor(x + r)); cx++) {
          const dx = cx + 0.5 - x,
            dy = cy + 0.5 - y;
          if (dx * dx + dy * dy <= r2) vis[cy * MAP_W + cx] = 1;
        }
      return;
    }
    // ray casting: forest cells are visible but block further sight
    const rays = Math.ceil(r * 6.5);
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2;
      const dx = Math.cos(a),
        dy = Math.sin(a);
      for (let s = 0; s <= r; s += 0.5) {
        const cx = Math.floor(x + dx * s),
          cy = Math.floor(y + dy * s);
        if (cx < 0 || cy < 0 || cx >= MAP_W || cy >= MAP_H) break;
        const k = cy * MAP_W + cx;
        vis[k] = 1;
        if (m.terrain[k] === Terrain.Forest && s > 0.7) break;
      }
    }
  }

  private updateIntel() {
    for (const tm of this.teams) {
      for (const e of tm.intel.values()) e.seenNow = 0;
      for (const u of this.units) {
        if (u.team === tm.team || u.kind !== 'robot') continue;
        if (!this.isVisibleTo(tm.team, u.x, u.y)) continue;
        const sig = designSig(u.design!);
        let e = tm.intel.get(sig);
        if (!e) {
          e = { sig, design: u.design!, seenNow: 0, maxSeen: 0, lastSeen: this.t, firstSeen: this.t };
          tm.intel.set(sig, e);
          this.emit(tm.team, 'enemy_design_spotted', { sig, name: u.design!.name });
        }
        e.seenNow++;
        e.maxSeen = Math.max(e.maxSeen, e.seenNow);
        e.lastSeen = this.t;
      }
    }
  }

  hasBuilding(team: Team, type: BuildingType) {
    return this.buildings.some((b) => b.team === team && b.type === type && b.built >= 1);
  }

  /** compact deterministic state hash (for determinism tests) */
  hash(): string {
    let h = 17;
    const mix = (v: number) => (h = (Math.imul(h, 31) + Math.round(v * 100)) | 0);
    for (const u of this.units) {
      mix(u.id);
      mix(u.x);
      mix(u.y);
      mix(u.hp);
    }
    for (const b of this.buildings) {
      mix(b.id);
      mix(b.hp);
      mix(b.built);
    }
    for (const t of this.teams) {
      mix(t.metal);
      mix(t.comp);
    }
    return (h >>> 0).toString(16);
  }

  /** used by labs: unlock tier 2 parts */
  refreshAvailability() {
    if (!this.level.tier2NeedsLab) return;
    for (const tm of this.teams) tm.available.tier2 = this.hasBuilding(tm.team, 'lab');
  }
}

export function turnToward(a: number, b: number, maxStep: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  if (Math.abs(d) <= maxStep) return b;
  return a + Math.sign(d) * maxStep;
}

export { CHASSIS };
