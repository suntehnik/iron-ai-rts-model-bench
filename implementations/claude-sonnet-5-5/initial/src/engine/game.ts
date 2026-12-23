/**
 * Детерминированное ядро симуляции. Шаг 1/20 с. Никаких обращений к сети/времени/Math.random.
 * Движок принимает структурированные команды (см. actions.ts) и исполняет их.
 */
import {
  ARMORS, BUILDINGS, CHASSIS, ECON, MODULES, WEAPONS, addCost,
  type BuildingId, type Cost,
} from './catalog.ts';
import { levelDef, type LevelDef } from './campaign.ts';
import { ARENA_AVAIL, DEFAULT_DESIGN, evaluate, reduction, roleTags, designKey, type Avail, type Design } from './design.ts';
import { Fog } from './fog.ts';
import { GameMap, SWAMP, generateMap, snapCenter, type Pad } from './map.ts';
import { Rng } from './rng.ts';
import {
  DEFAULT_RULE, type Batch, type Building, type GameEvent, type Scrap, type Side, type SideState, type TacticRule, type Unit,
} from './types.ts';

export const DT = 0.05;
export const TICKS_PER_SEC = 20;

export interface GameOptions {
  seed: number;
  levelId: number; // 0 — арена
  mode: 'arena' | 'campaign' | 'aivai';
  controllers?: ['human' | 'rule' | 'llm', 'human' | 'rule' | 'llm'];
  record?: boolean; // копить события для отрисовки
  levelOverride?: LevelDef;
}
export interface SightRec {
  key: string;
  design: Design;
  count: number;
  t: number;
  x: number;
  y: number;
}
export interface Intel {
  seen: Map<string, SightRec>;
  lastContact: number; // время последнего контакта с вражескими машинами, -1 если не было
  seenBuildings: Set<number>;
  radar: boolean;
  exact?: { count: number; building: string | null; workers: number };
  recentEvents: { t: number; code: string; params?: Record<string, number | string> }[];
}
export interface CmdResult {
  ok: boolean;
  code: string;
  params?: Record<string, number | string>;
  id?: number;
}
interface Pending { t: number; x: number; y: number; dmg: number; ap: number; splash: number; side: Side; vsB: number; fx: number; fy: number }

export class Game {
  opts: GameOptions;
  level: LevelDef;
  map: GameMap;
  fog: Fog;
  rng: Rng;
  tick = 0;
  time = 0;
  units: Unit[] = [];
  buildings: Building[] = [];
  scraps: Scrap[] = [];
  pending: Pending[] = [];
  unitById = new Map<number, Unit>();
  buildingById = new Map<number, Building>();
  sides: [SideState, SideState];
  nextId = 1;
  events: GameEvent[] = [];
  winner: Side | null = null;
  intel: [Intel, Intel];
  alerts: [{ x: number; y: number; t: number }[], { x: number; y: number; t: number }[]] = [[], []];
  homeThreat: [{ x: number; y: number; n: number } | null, { x: number; y: number; n: number } | null] = [null, null]; // вражеские роботы у нашего штаба
  cmdLog: { tick: number; side: Side; cmd: unknown }[] = [];
  cells: Unit[][] = [];
  cellW = 0;
  frontMed: [number, number] = [0, 0];
  frontMin: [number, number] = [0, 0]; // прогресс самого переднего не-дальнобойного юнита
  hasFront: [boolean, boolean] = [false, false];
  rally: [{ x: number; y: number }, { x: number; y: number }];
  shotCount = 0;
  score = { metalSpentOnArmy: [0, 0] };

  constructor(opts: GameOptions) {
    this.opts = opts;
    this.level = opts.levelOverride ?? (opts.mode === 'arena' ? levelDef(0) : levelDef(Math.max(1, opts.levelId), opts.seed));
    this.rng = new Rng(opts.seed * 2654435761);
    this.map = generateMap({ ...this.level.profile, level: this.level.id, name: this.level.name.en, seed: opts.seed });
    this.fog = new Fog(this.map);
    this.cellW = Math.ceil(this.map.w / 4);
    const ctl = opts.controllers ?? ['human', 'rule'];
    const mk = (side: Side): SideState => ({
      side, metal: ECON.startMetal, comp: ECON.startComp, crystal: 0,
      powerSupply: 0, powerDemand: 0, powerEff: 1, pop: 0, popCap: 0,
      compReserve: ECON.compReserveDefault, crystalReserve: this.level.crystals ? 60 : 0,
      plan: { rules: { all: {} }, version: 0 },
      avail: this.availFor(side, false),
      incomeMult: 1, income: 0, incomeAcc: 0,
      stats: { kills: 0, losses: 0, mined: 0, crystals: 0, spent: 0, built: 0, produced: 0 },
      hqHpMult: 1, controller: ctl[side], workerTarget: 6,
    });
    this.sides = [mk(0), mk(1)];
    const isCampaignEnemy = opts.mode !== 'aivai' && opts.mode !== 'arena';
    if (isCampaignEnemy) {
      this.sides[1].incomeMult = this.level.enemyIncome;
      this.sides[1].hqHpMult = this.level.hqHp;
    }
    const intelNew = (): Intel => ({ seen: new Map(), lastContact: -1, seenBuildings: new Set(), radar: false, recentEvents: [] });
    this.intel = [intelNew(), intelNew()];
    const h0 = this.map.hq[0], h1 = this.map.hq[1];
    this.rally = [{ x: h0.x + 14, y: h0.y }, { x: h1.x - 12, y: h1.y }];
    this.setupSide(0);
    this.setupSide(1);
    this.updateVision();
  }

  /* ───────── доступность ───────── */
  availFor(side: Side, hasLab: boolean): Avail {
    const L = this.level;
    const arena = this.opts.mode === 'arena';
    if (arena) return { ...ARENA_AVAIL };
    const aivai = this.opts.mode === 'aivai';
    if (side === 1 && !aivai) return { level: L.id, crystals: L.crystals, lab: L.tier2Enemy ? true : false, chassis: L.enemyChassis };
    return { level: L.id, crystals: L.crystals, lab: L.labRequired ? hasLab : true, chassis: ['light', 'medium', 'heavy'] };
  }
  buildingsFor(side: Side): BuildingId[] {
    if (this.opts.mode === 'aivai' || side === 1) return this.level.buildings.length ? this.level.buildings : ['plant', 'factory'];
    return this.level.buildings;
  }

  /* ───────── построение стороны ───────── */
  padsOf(side: Side, zone: Pad['zone']): Pad[] {
    return this.map.pads.filter((p) => p.zone === zone && (zone === 'forward' || p.owner === side));
  }
  private setupSide(side: Side): void {
    const S = this.sides[side], hq = this.map.hq[side];
    const hqB = this.addBuilding(side, 'hq', hq.x, hq.y, -1, true);
    hqB.maxHp = hqB.hp = BUILDINGS.hq.hp * S.hqHpMult;
    const bp = this.padsOf(side, 'base');
    const place = (type: BuildingId, idx: number) => this.addBuilding(side, type, bp[idx].x, bp[idx].y, bp[idx].id, true);
    place('works', 0);
    place('factory', 2);
    place('plant', 3);
    const dir = side === 0 ? 1 : -1;
    // добытчики у ближайших месторождений
    const deps = this.map.deposits.filter((d) => d.region === (side === 0 ? 'base0' : 'base1'));
    for (let i = 0; i < ECON.baseWorkers; i++) {
      const w = this.spawnWorker(side, hq.x + dir * 4, hq.y + (i - 1.5) * 1.5);
      w.depositId = deps[i % deps.length]?.id ?? -1;
    }
    this.recomputeCaps();
    // укрепления и гарнизон противника
    const isEnemyCampaign = side === 1 && this.opts.mode === 'campaign';
    if (isEnemyCampaign) {
      const L = this.level;
      S.crystal = L.crystals ? 0 : 0;
      const fpads = bp.filter((p) => p.building === null);
      // башни — на передних площадках базы, ближайших к центру
      const front = [...fpads].sort((a, b) => Math.abs(a.x - 50) - Math.abs(b.x - 50));
      let k = 0;
      for (let i = 0; i < L.enemyTurrets && k < front.length; i++) this.addBuilding(1, 'turret', front[k].x, front[k].y, front[k++].id, true);
      for (let i = 0; i < L.enemyArty && k < front.length; i++) this.addBuilding(1, 'arty', front[k].x, front[k].y, front[k++].id, true);
      if (L.tier2Enemy && L.labRequired && k < front.length) this.addBuilding(1, 'lab', front[k].x, front[k].y, front[k++].id, true);
      if (L.id >= 3 && k < front.length) this.addBuilding(1, 'dock', front[k].x, front[k].y, front[k++].id, true);
      if (L.secondFactory && k < front.length) this.addBuilding(1, 'factory', front[k].x, front[k].y, front[k++].id, true);
      this.recomputeCaps();
      const gd: Design = { chassis: L.enemyChassis.includes('medium') ? 'medium' : 'light', armor: 'steel', weapon: 'cannon', drive: 'motor', module: 'none' };
      const gdesign = evaluate(gd, S.avail).valid ? gd : { ...DEFAULT_DESIGN };
      for (let i = 0; i < L.garrison; i++) {
        const u = this.spawnRobot(1, gdesign, hq.x - 8 - (i % 3) * 2, hq.y + (i - 1) * 3);
        u.garrison = true;
      }
    }
    S.avail = this.availFor(side, this.hasDone(side, 'lab'));
  }

  hasDone(side: Side, type: BuildingId): boolean {
    return this.buildings.some((b) => b.side === side && b.type === type && b.done && b.hp > 0);
  }
  doneOf(side: Side, type: BuildingId): Building[] {
    return this.buildings.filter((b) => b.side === side && b.type === type && b.done && b.hp > 0);
  }

  addBuilding(side: Side, type: BuildingId, x: number, y: number, padId: number, done: boolean): Building {
    const def = BUILDINGS[type];
    x = snapCenter(x, def.fp);
    y = snapCenter(y, def.fp);
    const b: Building = {
      id: this.nextId++, side, type, x, y, fp: def.fp, hp: done ? def.hp : def.hp * 0.1, maxHp: def.hp, done, progress: done ? 1 : 0,
      padId, builders: [], cd: 0, paid: { metal: 0, comp: 0, crystal: 0 }, queue: [], wq: 0, wprog: 0, active: false, blocked: '', paused: false,
      lastHitT: -99, scanAt: 0, target: -1, freeWorkerT: 6,
    };
    this.buildings.push(b);
    this.buildingById.set(b.id, b);
    this.map.setBlocked(x, y, def.fp, 1);
    if (padId >= 0) this.map.pads[padId].building = b.id;
    return b;
  }
  removeBuilding(b: Building): void {
    b.hp = 0;
    this.map.setBlocked(b.x, b.y, b.fp, 0);
    if (b.padId >= 0) this.map.pads[b.padId].building = null;
    this.buildingById.delete(b.id);
    this.buildings = this.buildings.filter((x) => x !== b);
  }

  spawnWorker(side: Side, x: number, y: number): Unit {
    const u = this.baseUnit(side, 'worker', x, y);
    u.maxHp = u.hp = ECON.workerHp;
    u.speed = ECON.workerSpeed;
    u.nav = 'worker';
    u.radius = 0.6;
    u.vision = 14;
    u.range = 0;
    this.units.push(u);
    this.unitById.set(u.id, u);
    this.sides[side].pop++;
    return u;
  }
  spawnRobot(side: Side, design: Design, x: number, y: number, stats = evaluate(design, this.sides[side].avail.chassis.length ? this.sides[side].avail : undefined)): Unit {
    const u = this.baseUnit(side, 'robot', x, y);
    const wp = WEAPONS[design.weapon], ch = CHASSIS[design.chassis];
    u.design = design;
    u.stats = stats;
    u.designKey = designKey(design);
    u.maxHp = u.hp = stats.hp;
    u.radius = ch.radius;
    u.speed = stats.speed;
    u.nav = design.chassis;
    u.vision = stats.vision;
    u.range = wp.range; u.minRange = wp.minRange; u.damage = wp.damage; u.cooldown = wp.cooldown / stats.duty; u.ap = wp.ap;
    u.vsBuilding = wp.vsBuilding; u.arc = wp.arc; u.splash = wp.splash; u.melee = wp.melee; u.needsStop = stats.needsStop; u.heatDuty = stats.duty;
    u.tags = roleTags(design);
    u.cd = 0.5;
    this.units.push(u);
    this.unitById.set(u.id, u);
    this.sides[side].pop += ch.pop;
    this.sides[side].stats.produced++;
    this.emit({ t: 'spawn', x, y, side });
    return u;
  }
  private baseUnit(side: Side, kind: 'worker' | 'robot', x: number, y: number): Unit {
    const dir = side === 0 ? 0 : Math.PI;
    return {
      id: this.nextId++, side, kind, design: null, stats: null, designKey: kind, x, y, px: x, py: y, face: dir, hp: 1, maxHp: 1, radius: 0.7, speed: 5,
      nav: 'light', vision: 20, range: 0, minRange: 0, damage: 0, cooldown: 1, ap: 0, vsBuilding: 1, arc: false, splash: 0, melee: false, needsStop: false, heatDuty: 1,
      cd: 0, target: -1, targetIsBuilding: false, scanAt: 0, tags: ['all'],
      path: null, pathGoal: [0, 0], repathAt: 0, stuck: 0, lastX: x, lastY: y, lastCheck: 0, stillT: 0, moving: false,
      committed: false, retreating: false, garrison: false, lastHitT: -99, lastHitX: x, lastHitY: y, born: this.time,
      wstate: 'idle', cargo: 0, cargoKind: 'metal', depositId: -1, scrapId: -1, buildId: -1, mineT: 0, fleeUntil: 0, swampSlow: 1,
    };
  }

  emit(e: GameEvent): void {
    if (this.opts.record) {
      this.events.push(e);
      if (this.events.length > 4000) this.events.splice(0, 2000);
    }
  }
  note(side: Side, code: string, params?: Record<string, number | string>): void {
    const r = this.intel[side].recentEvents;
    r.push({ t: this.time, code, params });
    if (r.length > 12) r.shift();
    this.emit({ t: 'msg', code, side, params });
  }

  /* ───────── планы тактики ───────── */
  ruleFor(u: Unit): TacticRule {
    const plan = this.sides[u.side].plan.rules;
    let r: TacticRule = { ...DEFAULT_RULE, ...(plan.all ?? {}) };
    for (const tag of u.tags) if (tag !== 'all' && plan[tag]) r = { ...r, ...plan[tag] };
    if (u.garrison) r = { ...r, stance: 'defend' };
    return r;
  }

  /* ───────── главный цикл ───────── */
  step(): void {
    if (this.winner !== null) return;
    this.tick++;
    this.time = this.tick * DT;
    for (const u of this.units) { u.px = u.x; u.py = u.y; }
    this.rebuildHash();
    this.updatePower();
    this.updateBuildings();
    if (this.tick % 20 === 0) this.updateWaves();
    const n = this.units.length, rev = this.tick % 2 === 1;
    for (let i = 0; i < n; i++) {
      const u = this.units[rev ? n - 1 - i : i];
      if (!u || u.hp <= 0) continue;
      if (u.kind === 'worker') this.updateWorker(u);
      else this.updateRobot(u);
    }
    this.resolvePending();
    this.cleanup();
    if (this.tick % 6 === 0) this.updateVision();
    if (this.tick % 20 === 0) this.updateEconomyStats();
    this.checkVictory();
  }

  private rebuildHash(): void {
    const n = this.cellW * Math.ceil(this.map.h / 4);
    if (this.cells.length !== n) this.cells = Array.from({ length: n }, () => []);
    else for (const c of this.cells) c.length = 0;
    for (const u of this.units) if (u.hp > 0) this.cells[Math.min(this.cellW - 1, Math.max(0, (u.x / 4) | 0)) + Math.min(Math.ceil(this.map.h / 4) - 1, Math.max(0, (u.y / 4) | 0)) * this.cellW].push(u);
  }
  nearbyUnits(x: number, y: number, r: number, fn: (u: Unit) => void): void {
    const cw = this.cellW, ch = Math.ceil(this.map.h / 4);
    const x0 = Math.max(0, ((x - r) / 4) | 0), x1 = Math.min(cw - 1, ((x + r) / 4) | 0), y0 = Math.max(0, ((y - r) / 4) | 0), y1 = Math.min(ch - 1, ((y + r) / 4) | 0);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) for (const u of this.cells[cx + cy * cw]) fn(u);
  }

  /* ───────── энергия, население ───────── */
  recomputeCaps(): void {
    for (const S of this.sides) {
      let cap = 0;
      for (const b of this.buildings) if (b.side === S.side && b.done) cap += BUILDINGS[b.type].pop;
      S.popCap = cap;
      let pop = 0;
      for (const u of this.units) if (u.side === S.side && u.hp > 0) pop += u.kind === 'worker' ? 1 : CHASSIS[u.design!.chassis].pop;
      S.pop = pop;
    }
  }
  private updatePower(): void {
    for (const S of this.sides) { S.powerSupply = 0; S.powerDemand = 0; }
    for (const b of this.buildings) {
      if (!b.done) continue;
      const S = this.sides[b.side], def = BUILDINGS[b.type];
      S.powerSupply += def.supply;
      if (def.power > 0) {
        const always = b.type === 'turret' || b.type === 'radar' || b.type === 'depot' || b.type === 'lab' || b.type === 'arty';
        if (always || b.active) S.powerDemand += def.power;
      }
    }
    for (const S of this.sides) S.powerEff = S.powerDemand <= S.powerSupply ? 1 : Math.max(ECON.minPowerEff, S.powerSupply / S.powerDemand);
  }

  /* ───────── здания ───────── */
  private updateBuildings(): void {
    if (this.tick % 10 === 0) this.recomputeCaps();
    for (const b of [...this.buildings]) {
      const S = this.sides[b.side];
      b.active = false;
      if (!b.done) { this.updateScaffold(b); continue; }
      switch (b.type) {
        case 'hq': this.updateHQ(b, S); break;
        case 'factory': this.updateFactory(b, S); break;
        case 'works':
          if (S.comp < S.compReserve && S.metal >= 1) {
            b.active = true;
            const k = S.powerEff * DT, dc = ECON.worksRate * k, dm = Math.min(S.metal, dc * ECON.worksMetalPerComp);
            S.metal -= dm;
            S.comp += dm / ECON.worksMetalPerComp;
          }
          break;
        case 'turret': case 'arty': this.updateTurret(b, S); break;
        case 'dock': this.updateDock(b, S); break;
        default: break;
      }
    }
    // «Спасательный» добытчик: штаб выдаёт бесплатного добытчика, когда их не осталось
  }
  private updateHQ(b: Building, S: SideState): void {
    if (b.wq > 0) {
      if (S.pop < S.popCap) {
        b.wprog += DT;
        if (b.wprog >= ECON.workerBuildTime) {
          b.wprog = 0; b.wq--;
          const dir = b.side === 0 ? 1 : -1;
          this.spawnWorker(b.side, b.x + dir * 3.5, b.y + (this.rng.next() - 0.5) * 3);
        }
      }
    }
    const workers = this.units.filter((u) => u.side === b.side && u.kind === 'worker' && u.hp > 0).length;
    if (workers === 0 && b.wq === 0) {
      b.freeWorkerT -= DT;
      if (b.freeWorkerT <= 0) {
        b.freeWorkerT = 8;
        const dir = b.side === 0 ? 1 : -1;
        this.spawnWorker(b.side, b.x + dir * 3.5, b.y);
        this.note(b.side, 'freeWorker');
      }
    } else b.freeWorkerT = 6;
  }
  private updateFactory(b: Building, S: SideState): void {
    const head = b.queue[0];
    b.blocked = '';
    if (!head) return;
    const pop = CHASSIS[head.design.chassis].pop;
    if (S.pop + pop > S.popCap) { b.blocked = 'pop'; return; }
    b.active = true;
    const idx = Math.min(head.done, 4);
    const t = head.stats.buildTime * (1 - 0.08 * idx);
    head.progress += DT * S.powerEff;
    if (head.progress >= t) {
      head.progress = 0;
      head.done++;
      const dir = b.side === 0 ? 1 : -1;
      const u = this.spawnRobot(b.side, head.design, b.x + dir * (b.fp / 2 + 1.2), b.y + ((head.done % 3) - 1) * 1.3, head.stats);
      u.face = dir > 0 ? 0 : Math.PI;
      if (head.done >= head.count) b.queue.shift();
    }
  }
  private updateScaffold(b: Building): void {
    // убрать погибших/ушедших строителей, назначить новых
    b.builders = b.builders.filter((id) => { const w = this.unitById.get(id); return w && w.hp > 0 && w.buildId === b.id; });
    if (b.builders.length === 0 && this.tick % 20 === b.id % 20) this.assignBuilder(b);
    let atSite = 0;
    for (const id of b.builders) if (this.unitById.get(id)!.wstate === 'building') atSite++;
    b.paused = atSite === 0;
    if (atSite > 0) {
      const mult = atSite >= 2 ? ECON.twoBuilderSpeed : 1;
      b.progress = Math.min(1, b.progress + (DT * mult) / BUILDINGS[b.type].buildTime);
      b.hp = Math.max(b.hp, b.maxHp * (0.1 + 0.9 * b.progress));
      if (b.progress >= 1) this.finishBuilding(b);
    }
  }
  private finishBuilding(b: Building): void {
    b.done = true;
    b.hp = b.maxHp;
    this.sides[b.side].stats.built++;
    for (const id of b.builders) {
      const w = this.unitById.get(id);
      if (w) { w.buildId = -1; w.wstate = w.cargo > 0 ? 'toDrop' : 'idle'; w.path = null; }
    }
    b.builders = [];
    this.emit({ t: 'built', id: b.id, type: b.type, side: b.side });
    this.note(b.side, 'built', { type: b.type });
    if (b.type === 'lab') this.sides[b.side].avail = this.availFor(b.side, true);
    this.recomputeCaps();
  }
  assignBuilder(b: Building, extra = false): boolean {
    let best: Unit | null = null, bs = Infinity;
    for (const u of this.units) {
      if (u.side !== b.side || u.kind !== 'worker' || u.hp <= 0 || u.buildId >= 0 || u.wstate === 'flee') continue;
      const s = Math.hypot(u.x - b.x, u.y - b.y) + u.cargo * 1.2;
      if (s < bs) { bs = s; best = u; }
    }
    if (!best) return false;
    best.buildId = b.id;
    best.wstate = 'toBuild';
    best.path = null;
    b.builders.push(best.id);
    void extra;
    return true;
  }
  private updateTurret(b: Building, S: SideState): void {
    const def = BUILDINGS[b.type];
    b.cd -= DT;
    if (b.cd > 0) return;
    // выбрать цель: видимая вражеская машина в радиусе
    let best: Unit | null = null, bd = Infinity;
    const range = def.range!;
    this.nearbyUnits(b.x, b.y, range, (u) => {
      if (u.side === b.side || u.hp <= 0) return;
      const d = Math.hypot(u.x - b.x, u.y - b.y);
      if (d > range || d >= bd) return;
      if (!this.fog.seen(b.side, u.x, u.y)) return;
      if (!def.arc && !this.map.los(b.x, b.y, u.x, u.y)) return;
      best = u; bd = d;
    });
    if (!best) return;
    b.active = true;
    const t = best as Unit;
    b.cd = 0.5 / Math.max(0.2, S.powerEff);
    const dmg = def.dps! * 0.5;
    this.emit({ t: 'shot', x: b.x, y: b.y, tx: t.x, ty: t.y, weapon: b.type === 'arty' ? 'mortar' : 'blaster', side: b.side, arc: !!def.arc });
    if (def.arc) this.pending.push({ t: this.time + 0.9, x: t.x, y: t.y, dmg: dmg * 2, ap: 10, splash: 2.5, side: b.side, vsB: 1, fx: b.x, fy: b.y });
    else this.damageUnit(t, dmg, 10, b.x, b.y, b.side);
  }
  private updateDock(b: Building, S: SideState): void {
    let n = 0;
    const hurt: Unit[] = [];
    this.nearbyUnits(b.x, b.y, 7, (u) => {
      if (u.side === b.side && u.kind === 'robot' && u.hp < u.maxHp && Math.hypot(u.x - b.x, u.y - b.y) <= 6.5) hurt.push(u);
    });
    n = hurt.length;
    if (n === 0) return;
    b.active = true;
    const heal = (ECON.dockRepair * S.powerEff * DT) / n;
    for (const u of hurt) u.hp = Math.min(u.maxHp, u.hp + heal * (n > 3 ? 1 : 1));
  }

  /* ───────── волны, охрана ───────── */
  private updateWaves(): void {
    for (const side of [0, 1] as Side[]) {
      const rule0 = { ...DEFAULT_RULE, ...(this.sides[side].plan.rules.all ?? {}) };
      const army = this.units.filter((u) => u.side === side && u.kind === 'robot' && u.hp > 0 && !u.garrison);
      const committed = army.filter((u) => u.committed).length;
      const waiting = army.filter((u) => !u.committed);
      const ready = waiting.filter((u) => this.ruleFor(u).stance === 'advance' || this.ruleFor(u).stance === 'raid');
      for (const u of army) {
        const r = this.ruleFor(u);
        if (r.stance === 'hold' || r.stance === 'defend' || r.stance === 'retreat') u.committed = false;
        if (r.stance === 'raid') u.committed = true;
      }
      const need = Math.max(1, rule0.waveSize);
      if (ready.length >= need || (committed >= Math.max(2, need / 2) && ready.length > 0)) for (const u of ready) u.committed = true;
      // угроза базе: вражеские роботы у нашего штаба (для возврата отрядов из своей половины карты)
      const myHq = this.map.hq[side];
      let tx = 0, ty = 0, tn = 0;
      for (const o of this.units) {
        if (o.side === side || o.kind !== 'robot' || o.hp <= 0) continue;
        if (Math.hypot(o.x - myHq.x, o.y - myHq.y) < 24) { tx += o.x; ty += o.y; tn++; }
      }
      this.homeThreat[side] = tn ? { x: tx / tn, y: ty / tn, n: tn } : null;
      // прогресс фронта
      const e = this.map.hq[side === 0 ? 1 : 0];
      const prog: number[] = [], front: number[] = [];
      for (const u of army) {
        if (!u.committed || u.retreating) continue;
        const r = this.ruleFor(u);
        if (r.stance === 'raid') continue;
        const d = Math.hypot(u.x - e.x, u.y - e.y);
        prog.push(d);
        if (!u.tags.includes('ranged') && !u.tags.includes('artillery')) front.push(d);
      }
      prog.sort((a, b) => a - b);
      this.frontMed[side] = prog.length ? prog[prog.length >> 1] : 0;
      this.hasFront[side] = front.length > 0;
      this.frontMin[side] = front.length ? Math.min(...front) : 0;
    }
    // оповещения устаревают
    for (const a of this.alerts) while (a.length && this.time - a[0].t > 8) a.shift();
  }
  alert(side: Side, x: number, y: number): void {
    const a = this.alerts[side];
    if (a.length && this.time - a[a.length - 1].t < 1) return;
    a.push({ x, y, t: this.time });
    if (a.length > 6) a.shift();
  }

  /* ───────── ущерб ───────── */
  damageUnit(u: Unit, dmg: number, ap: number, ax: number, ay: number, fromSide: Side, explosive = false): void {
    if (u.hp <= 0) return;
    let rating = 0, expl = 0;
    if (u.stats) {
      rating = u.stats.armor;
      const front = u.stats.frontArmor - u.stats.armor;
      if (front > 0) {
        let da = Math.atan2(ay - u.y, ax - u.x) - u.face;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        if (Math.abs(da) <= ECON.frontArc) rating += front;
      }
      expl = ARMORS[u.design!.armor].explosive ?? 0;
    }
    let d = dmg * (1 - reduction(rating, ap));
    if (explosive) d *= 1 - expl;
    u.hp -= d;
    u.lastHitT = this.time;
    u.lastHitX = ax; u.lastHitY = ay;
    if (u.kind === 'worker' || u.kind === 'robot') this.alert(u.side, u.x, u.y);
    if (u.hp <= 0) this.killUnit(u, fromSide);
  }
  damageBuilding(b: Building, dmg: number, ap: number, vsB: number, ax: number, ay: number, fromSide: Side): void {
    if (b.hp <= 0) return;
    b.hp -= dmg * vsB * (1 - reduction(b.type === 'hq' ? 25 : 18, ap));
    b.lastHitT = this.time;
    if (b.side !== fromSide) this.alert(b.side, b.x, b.y);
    void ax; void ay;
    if (b.hp <= 0) {
      this.emit({ t: 'boom', x: b.x, y: b.y, r: b.fp });
      this.emit({ t: 'death', x: b.x, y: b.y, kind: b.type, side: b.side });
      if (!b.done) {
        // каркас разрушен — строитель освобождается
        for (const id of b.builders) { const w = this.unitById.get(id); if (w) { w.buildId = -1; w.wstate = 'idle'; } }
      }
      this.note(b.side, b.done ? 'buildingLost' : 'scaffoldLost', { type: b.type });
      if (b.type === 'lab') this.sides[b.side].avail = this.availFor(b.side, this.doneOf(b.side, 'lab').filter((x) => x !== b).length > 0);
      this.removeBuilding(b);
      this.recomputeCaps();
    }
  }
  private killUnit(u: Unit, bySide: Side): void {
    u.hp = 0;
    this.sides[u.side].stats.losses++;
    if (bySide !== u.side) this.sides[bySide].stats.kills++;
    this.emit({ t: 'death', x: u.x, y: u.y, kind: u.kind === 'worker' ? 'worker' : u.design!.chassis, side: u.side });
    this.emit({ t: 'boom', x: u.x, y: u.y, r: u.radius * 1.5 });
    const metal = u.kind === 'worker' ? ECON.workerCost.metal : u.stats!.cost.metal;
    const val = Math.round(metal * ECON.scrapReturn + u.cargo);
    if (val >= 5) this.scraps.push({ id: this.nextId++, x: u.x, y: u.y, amount: val, born: this.time });
    if (u.kind === 'worker') {
      if (u.depositId >= 0 && (u.wstate === 'mining')) this.map.deposits[u.depositId].workers = Math.max(0, this.map.deposits[u.depositId].workers - 1);
      this.note(u.side, 'workerLost');
    }
  }
  private resolvePending(): void {
    if (!this.pending.length) return;
    const rest: Pending[] = [];
    for (const p of this.pending) {
      if (p.t > this.time) { rest.push(p); continue; }
      this.emit({ t: 'boom', x: p.x, y: p.y, r: p.splash || 1 });
      this.nearbyUnits(p.x, p.y, p.splash + 3, (u) => {
        if (u.side === p.side || u.hp <= 0) return;
        const d = Math.hypot(u.x - p.x, u.y - p.y) - u.radius;
        if (d > p.splash) return;
        const f = d <= 0 ? 1 : 1 - 0.5 * (d / p.splash);
        this.damageUnit(u, p.dmg * f, p.ap, p.fx, p.fy, p.side, true);
      });
      for (const b of [...this.buildings]) {
        if (b.side === p.side) continue;
        const d = Math.hypot(b.x - p.x, b.y - p.y) - b.fp / 2;
        if (d <= p.splash) this.damageBuilding(b, p.dmg * (d <= 0 ? 1 : 0.6), p.ap, p.vsB, p.fx, p.fy, p.side);
      }
    }
    this.pending = rest;
  }
  private cleanup(): void {
    let dead = false;
    for (const u of this.units) if (u.hp <= 0) { dead = true; this.unitById.delete(u.id); }
    if (dead) this.units = this.units.filter((u) => u.hp > 0);
    if (this.scraps.length && this.tick % 40 === 0) this.scraps = this.scraps.filter((s) => s.amount > 0 && this.time - s.born < 90);
  }
  private checkVictory(): void {
    for (const side of [0, 1] as Side[]) {
      if (!this.buildings.some((b) => b.side === side && b.type === 'hq' && b.hp > 0)) {
        this.winner = side === 0 ? 1 : 0;
        this.note(this.winner, 'victory');
      }
    }
  }

  /* ───────── видимость и разведданные ───────── */
  updateVision(): void {
    for (const side of [0, 1] as Side[]) {
      this.fog.begin(side);
      let radar = false;
      for (const u of this.units) if (u.side === side && u.hp > 0) this.fog.stamp(side, u.x, u.y, u.vision);
      for (const b of this.buildings) {
        if (b.side !== side || !b.done) continue;
        const def = BUILDINGS[b.type];
        this.fog.stamp(side, b.x, b.y, def.vision);
        if (b.type === 'radar' && this.sides[side].powerEff > 0.3) radar = true;
      }
      const I = this.intel[side];
      I.radar = radar;
      const counts = new Map<string, { n: number; u: Unit }>();
      let contact = false;
      for (const u of this.units) {
        if (u.side === side || u.hp <= 0 || u.kind !== 'robot') continue;
        if (!this.fog.seen(side, u.x, u.y)) continue;
        contact = true;
        const c = counts.get(u.designKey);
        if (c) c.n++; else counts.set(u.designKey, { n: 1, u });
      }
      if (contact) I.lastContact = this.time;
      for (const [k, c] of counts) I.seen.set(k, { key: k, design: c.u.design!, count: c.n, t: this.time, x: c.u.x, y: c.u.y });
      if (radar) {
        const en = (side === 0 ? 1 : 0) as Side;
        const robots = this.units.filter((u) => u.side === en && u.kind === 'robot' && u.hp > 0).length;
        const workers = this.units.filter((u) => u.side === en && u.kind === 'worker' && u.hp > 0).length;
        const fac = this.buildings.find((b) => b.side === en && b.type === 'factory' && b.queue.length);
        I.exact = { count: robots, building: fac ? designKey(fac.queue[0].design) : null, workers };
        for (const u of this.units) if (u.side === en && u.kind === 'robot' && u.hp > 0 && Math.hypot(u.x - this.map.hq[side].x, u.y - this.map.hq[side].y) < 40) { /* радар 40 — подсвечивается через stamp ниже */ }
      } else I.exact = undefined;
    }
    // радар: обзор 40 применяется к клеткам через stamp в цикле зданий (def.vision = 40)
  }
  private updateEconomyStats(): void {
    for (const S of this.sides) {
      S.income = S.income * 0.8 + S.incomeAcc * 0.2;
      S.incomeAcc = 0;
    }
  }

  /* ───────── поведение добытчиков ───────── */
  isSwamp(x: number, y: number): boolean {
    return this.map.tAt(x, y) === SWAMP;
  }
  dropPoints(side: Side): Building[] {
    return this.buildings.filter((b) => b.side === side && b.done && (b.type === 'hq' || b.type === 'depot'));
  }
  nearestDrop(side: Side, x: number, y: number): Building | null {
    let best: Building | null = null, bd = Infinity;
    for (const b of this.dropPoints(side)) {
      const d = Math.hypot(b.x - x, b.y - y);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }
  /** Угроза: видимые вооружённые враги рядом с точкой. */
  threatNear(side: Side, x: number, y: number, r: number): boolean {
    let found = false;
    this.nearbyUnits(x, y, r, (u) => {
      if (found || u.side === side || u.kind !== 'robot' || u.hp <= 0) return;
      if (Math.hypot(u.x - x, u.y - y) <= r && this.fog.seen(side, u.x, u.y)) found = true;
    });
    return found;
  }
  private chooseDeposit(u: Unit): number {
    const S = this.sides[u.side];
    const drop = this.nearestDrop(u.side, u.x, u.y);
    let best = -1, bs = Infinity;
    const crystalWorkers = this.units.filter((w) => w.side === u.side && w.kind === 'worker' && w.hp > 0 && w.depositId >= 0 && this.map.deposits[w.depositId]?.kind === 'crystal').length;
    const workers = this.units.filter((w) => w.side === u.side && w.kind === 'worker' && w.hp > 0).length;
    const wantCrystal = this.level.crystals && S.crystal < S.crystalReserve && crystalWorkers < Math.max(1, Math.ceil(workers / 3));
    for (const d of this.map.deposits) {
      if (d.amount <= 0) continue;
      if (d.kind === 'crystal' && !wantCrystal) continue;
      let sc = Math.hypot(d.x - u.x, d.y - u.y) * 0.4;
      // ближайшая сдача к месторождению
      let dd = Infinity;
      for (const b of this.dropPoints(u.side)) dd = Math.min(dd, Math.hypot(b.x - d.x, b.y - d.y));
      sc += dd;
      sc += d.workers * 7;
      if (d.region === (u.side === 0 ? 'base1' : 'base0')) sc += 80; // чужая база
      if (this.threatNear(u.side, d.x, d.y, 14)) sc += 60;
      if (d.kind === 'crystal') sc -= 25;
      if (sc < bs) { bs = sc; best = d.id; }
    }
    void drop;
    return best;
  }
  private chooseScrap(u: Unit): number {
    let best = -1, bs = -Infinity;
    const drop = this.nearestDrop(u.side, u.x, u.y);
    if (!drop || u.cargo > 0) return -1;
    for (const s of this.scraps) {
      if (s.amount < 12) continue;
      const dd = Math.hypot(s.x - u.x, s.y - u.y), dr = Math.hypot(s.x - drop.x, s.y - drop.y);
      if (dd > 28 || dr > 45) continue;
      if (this.threatNear(u.side, s.x, s.y, 12)) continue;
      const sc = s.amount / (dd + dr * 0.5 + 8);
      if (sc > bs && sc > 0.9) { bs = sc; best = s.id; }
    }
    return best;
  }
  private updateWorker(u: Unit): void {
    const S = this.sides[u.side];
    const eff = Math.max(ECON.minPowerEff, S.powerEff);
    // бегство от угрозы
    if (u.wstate !== 'flee' && this.tick % 5 === u.id % 5) {
      const hit = this.time - u.lastHitT < 1.5;
      if (hit || this.threatNear(u.side, u.x, u.y, 11)) {
        if (u.wstate === 'mining' && u.depositId >= 0) this.map.deposits[u.depositId].workers = Math.max(0, this.map.deposits[u.depositId].workers - 1);
        u.wstate = 'flee';
        u.fleeUntil = this.time + 4;
        u.path = null;
      }
    }
    switch (u.wstate) {
      case 'flee': {
        const hq = this.nearestDrop(u.side, u.x, u.y) ?? this.buildings.find((b) => b.side === u.side && b.type === 'hq');
        if (!hq) return;
        this.goTo(u, hq.x, hq.y, 'drop' + u.side, hq.fp / 2 + 1);
        if (this.time >= u.fleeUntil && !this.threatNear(u.side, u.x, u.y, 14)) {
          u.wstate = u.buildId >= 0 && this.buildingById.has(u.buildId) ? 'toBuild' : u.cargo > 0 ? 'toDrop' : 'idle';
          u.path = null;
        }
        break;
      }
      case 'idle': {
        if (u.buildId >= 0) { u.wstate = 'toBuild'; break; }
        if (u.cargo > 0) { u.wstate = 'toDrop'; break; }
        const sid = this.chooseScrap(u);
        if (sid >= 0) { u.scrapId = sid; u.wstate = 'toScrap'; break; }
        const dep = this.chooseDeposit(u);
        if (dep < 0) break;
        u.depositId = dep;
        u.wstate = 'toMine';
        u.path = null;
        break;
      }
      case 'toScrap': {
        const s = this.scraps.find((x) => x.id === u.scrapId);
        if (!s || s.amount <= 0) { u.wstate = 'idle'; break; }
        if (this.goTo(u, s.x, s.y, null, 1.2)) {
          const take = Math.min(s.amount, ECON.carryMetal);
          s.amount -= take;
          u.cargo = take;
          u.cargoKind = 'metal';
          u.wstate = 'toDrop';
          u.path = null;
        }
        break;
      }
      case 'toMine': {
        const d = this.map.deposits[u.depositId];
        if (!d || d.amount <= 0) { u.wstate = 'idle'; break; }
        if (d.workers >= 4 && Math.hypot(d.x - u.x, d.y - u.y) < 6) { u.wstate = 'idle'; u.depositId = -1; break; }
        if (this.goTo(u, d.x, d.y, 'dep' + d.id, 2.2)) {
          if (d.workers >= 4) { u.wstate = 'idle'; break; }
          d.workers++;
          u.wstate = 'mining';
          u.mineT = 0;
        }
        break;
      }
      case 'mining': {
        const d = this.map.deposits[u.depositId];
        if (!d || d.amount <= 0) { if (d) d.workers = Math.max(0, d.workers - 1); u.wstate = 'idle'; break; }
        const carryMax = d.kind === 'metal' ? ECON.carryMetal : ECON.carryCrystal;
        const rate = (d.kind === 'metal' ? ECON.mineRateMetal : ECON.mineRateCrystal) * eff;
        const take = Math.min(rate * DT, d.amount, carryMax - u.cargo);
        u.cargo += take;
        d.amount -= take;
        u.cargoKind = d.kind;
        u.moving = false;
        if (u.cargo >= carryMax - 1e-6 || d.amount <= 0) {
          d.workers = Math.max(0, d.workers - 1);
          u.wstate = 'toDrop';
          u.path = null;
        }
        break;
      }
      case 'toDrop': {
        const drop = this.nearestDrop(u.side, u.x, u.y);
        if (!drop) break;
        if (this.goTo(u, drop.x, drop.y, 'drop' + u.side, drop.fp / 2 + 1.3)) {
          if (u.cargoKind === 'metal') {
            const v = u.cargo * S.incomeMult;
            S.metal += v;
            S.stats.mined += v;
            S.incomeAcc += v;
          } else {
            S.crystal += u.cargo;
            S.stats.crystals += u.cargo;
          }
          u.cargo = 0;
          u.wstate = 'idle';
          u.path = null;
        }
        break;
      }
      case 'toBuild': {
        const b = this.buildingById.get(u.buildId);
        if (!b || b.done) { u.buildId = -1; u.wstate = u.cargo > 0 ? 'toDrop' : 'idle'; break; }
        if (this.goTo(u, b.x, b.y, null, b.fp / 2 + 1.6)) u.wstate = 'building';
        break;
      }
      case 'building': {
        const b = this.buildingById.get(u.buildId);
        if (!b || b.done) { u.buildId = -1; u.wstate = u.cargo > 0 ? 'toDrop' : 'idle'; break; }
        u.moving = false;
        u.face = Math.atan2(b.y - u.y, b.x - u.x);
        break;
      }
    }
  }

  /* ───────── перемещение ───────── */
  /**
   * Двигает юнит к точке. Возвращает true, если дистанция до центра цели ≤ stopDist.
   * Прямой путь, если свободен; иначе поле потока (общие цели) или A*.
   */
  goTo(u: Unit, tx: number, ty: number, flowKey: string | null, stopDist: number, speedMul = 1): boolean {
    const d = Math.hypot(tx - u.x, ty - u.y);
    if (d <= stopDist) { u.moving = false; return true; }
    let wx = tx, wy = ty;
    const map = this.map;
    const direct = map.lineClear(u.nav, u.x, u.y, tx, ty);
    if (!direct) {
      let handled = false;
      if (flowKey) {
        const key = flowKey;
        const goals = this.goalsFor(key, tx, ty);
        const f = map.flowField(key, u.nav, goals);
        const step = map.flowStep(f, u.x, u.y);
        if (step && Number.isFinite(f[Math.floor(u.y) * map.w + Math.floor(u.x)])) { wx = step[0]; wy = step[1]; handled = true; }
      }
      if (!handled) {
        if (!u.path || this.time >= u.repathAt || Math.hypot(u.pathGoal[0] - tx, u.pathGoal[1] - ty) > 3) {
          u.path = map.findPath(u.nav, u.x, u.y, tx, ty);
          u.pathGoal = [tx, ty];
          u.repathAt = this.time + 2.5 + (u.id % 7) * 0.1;
        }
        if (u.path && u.path.length) {
          while (u.path.length > 1 && Math.hypot(u.path[0][0] - u.x, u.path[0][1] - u.y) < 1.0) u.path.shift();
          wx = u.path[0][0]; wy = u.path[0][1];
        }
      }
    } else u.path = null;
    this.moveToward(u, wx, wy, speedMul);
    return false;
  }
  private goalsFor(key: string, tx: number, ty: number): [number, number][] {
    if (key.startsWith('drop')) {
      const side = Number(key.slice(4)) as Side;
      // подходы к серединам сторон здания: радиус сдачи груза достижим с любой стороны (не только из угла)
      const out: [number, number][] = [];
      for (const b of this.dropPoints(side)) {
        const o = b.fp / 2 + 1;
        out.push([b.x - o, b.y], [b.x + o, b.y], [b.x, b.y - o], [b.x, b.y + o]);
      }
      return out;
    }
    return [[tx, ty]];
  }
  moveToward(u: Unit, wx: number, wy: number, speedMul = 1): void {
    const dx = wx - u.x, dy = wy - u.y, d = Math.hypot(dx, dy);
    if (d < 1e-4) { u.moving = false; return; }
    const terr = this.map.tAt(u.x, u.y) === SWAMP ? (u.nav === 'heavy' ? ECON.swampMultHeavy : ECON.swampMult) : 1;
    const sp = u.speed * terr * speedMul * DT;
    const step = Math.min(sp, d);
    let nx = u.x + (dx / d) * step, ny = u.y + (dy / d) * step;
    // отталкивание от соседей
    this.nearbyUnits(u.x, u.y, 3.2, (o) => {
      if (o === u || o.hp <= 0) return;
      const ox = u.x - o.x, oy = u.y - o.y, od = Math.hypot(ox, oy) || 0.01;
      const min = (u.radius + o.radius) * 0.95;
      if (od < min) {
        const share = (o.radius * o.radius) / (u.radius * u.radius + o.radius * o.radius);
        const push = (min - od) * 0.5 * (0.4 + share);
        nx += (ox / od) * push * 0.6;
        ny += (oy / od) * push * 0.6;
      }
    });
    const need = Math.min(u.radius * 0.9, 1.3), M = this.map;
    const cur = M.clear[Math.floor(u.y) * M.w + Math.floor(u.x)];
    const okp = (x: number, y: number) => M.walkable(x, y) && (M.clear[Math.floor(y) * M.w + Math.floor(x)] >= need || M.clear[Math.floor(y) * M.w + Math.floor(x)] >= cur);
    if (okp(nx, ny)) { u.x = nx; u.y = ny; }
    else if (okp(nx, u.y)) u.x = nx;
    else if (okp(u.x, ny)) u.y = ny;
    u.face = Math.atan2(dy, dx);
    u.moving = true;
    // детектор застревания
    if (this.time - u.lastCheck >= 1) {
      const moved = Math.hypot(u.x - u.lastX, u.y - u.lastY);
      if (moved < u.speed * terr * speedMul * 0.25) {
        u.stuck++;
        u.path = null;
        if (u.stuck >= 3) {
          const a = (u.id * 2.399 + this.tick * 0.37) % (Math.PI * 2);
          const tx = u.x + Math.cos(a) * 1.5, ty = u.y + Math.sin(a) * 1.5;
          if (this.map.walkable(tx, ty)) { u.x = tx; u.y = ty; }
        }
        if (u.stuck >= 6) {
          const p = this.map.nearestPassable('light', u.x, u.y, 8);
          if (p) { u.x = p[0] + 0.5; u.y = p[1] + 0.5; }
          u.stuck = 0;
        }
      } else u.stuck = 0;
      u.lastX = u.x; u.lastY = u.y; u.lastCheck = this.time;
    }
  }

  /* ───────── поведение роботов ───────── */
  updateRobot(u: Unit): void {
    // реализация в combat.ts для читаемости
    robotAI(this, u);
  }

  command(side: Side, cmd: Cmd): CmdResult {
    return runCommand(this, side, cmd);
  }

  /* ───────── утилиты для UI и ИИ ───────── */
  armyOf(side: Side): Unit[] {
    return this.units.filter((u) => u.side === side && u.kind === 'robot' && u.hp > 0);
  }
  workersOf(side: Side): Unit[] {
    return this.units.filter((u) => u.side === side && u.kind === 'worker' && u.hp > 0);
  }
  canAfford(side: Side, c: Cost): boolean {
    const S = this.sides[side];
    return S.metal >= c.metal - 1e-6 && S.comp >= c.comp - 1e-6 && S.crystal >= c.crystal - 1e-6;
  }
  spend(side: Side, c: Cost): void {
    const S = this.sides[side];
    S.metal -= c.metal; S.comp -= c.comp; S.crystal -= c.crystal;
    S.stats.spent += c.metal + c.comp * 2 + c.crystal * 6;
  }
  refund(side: Side, c: Cost): void {
    const S = this.sides[side];
    S.metal += c.metal; S.comp += c.comp; S.crystal += c.crystal;
  }
  sumCost(a: Cost, b: Cost, k = 1): Cost {
    return addCost(a, b, k);
  }
  moduleVision(d: Design): number {
    return CHASSIS[d.chassis].vision * MODULES[d.module].vision;
  }
}

import { robotAI } from './combat.ts';
import { runCommand, type Cmd } from './actions.ts';

export function applyCommand(g: Game, side: Side, cmd: Cmd): CmdResult {
  return runCommand(g, side, cmd);
}
