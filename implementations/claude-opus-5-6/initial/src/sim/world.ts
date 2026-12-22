import { BUILDINGS, type BuildingDef, type BuildingType, type Design } from './catalog.ts';
import { DEFAULT_DESIGN, computeStats, damageAfterArmor, designKey, isValid, resolveDesign, type DesignProposal, type DesignRules, type Stats } from './design.ts';
import { DEFAULT_PLAN, type GameAction, type Place, type TacticalPlan } from './actions.ts';
import { H, N, SWAMP, W, cellOf, type Pt } from './grid.ts';
import type { DepositDef, GameMap, Pad } from './mapgen.ts';
import { Rng } from './rng.ts';

export type Side = 0 | 1;
export const TICK = 0.05;
export const UNIT_CAP = 60;
const T = (sec: number): number => Math.round(sec / TICK);

export type Role = 'wait' | 'wave' | 'raid' | 'guard' | 'garrison' | 'retreat';
export type Job = 'mine' | 'salvage' | 'build' | 'flee' | 'idle';
export interface Unit {
  id: number; side: Side; kind: 'bot' | 'worker'; design: Design; name: string; key: string; st: Stats;
  x: number; y: number; px: number; py: number; vx: number; vy: number; heading: number; aim: number;
  hp: number; maxHp: number; r: number; heat: number; overheated: boolean; cd: number; stopT: number; moving: boolean;
  tgt: number; thinkT: number; path: Pt[] | null; pgx: number; pgy: number; pathT: number; wp: Pt | null; stuck: number; lx: number; ly: number; nudge: number;
  role: Role; leg: number; slot: number; lead: number;
  job: Job; dep: number; load: number; loadKind: 'metal' | 'crystal'; site: number; wreck: number; phase: 'go' | 'work' | 'back'; repath: number;
  hitT: number; born: number; dead: boolean;
}
export interface Building {
  id: number; side: Side; type: BuildingType; def: BuildingDef; x: number; y: number; r: number; hp: number; maxHp: number;
  done: boolean; progress: number; builders: number; pad: number; cd: number; tgt: number; aim: number; active: boolean;
  job: { batch: Batch; design: Design; time: number; progress: number } | null; hitT: number; dead: boolean;
}
export interface Batch { id: number; design: Design; name: string; count: number; started: number; done: number; auto: boolean; version: number }
export interface Projectile { id: number; side: Side; kind: string; x: number; y: number; sx: number; sy: number; tx: number; ty: number; tgt: number; dmg: number; pierce: number; splash: number; t: number; dur: number; hit: boolean; src: number }
export interface Deposit extends DepositDef { left: number; id: number }
export interface Wreck { id: number; x: number; y: number; metal: number; side: Side; size: number; t: number; heading: number }
export interface SeenModel { design: Design; key: string; first: number; last: number; count: number }

export type InfoCode = 'newModel' | 'waveLost' | 'baseAttacked' | 'workerLost' | 'buildDone' | 'buildLost' | 'depositDry' | 'lowPower' | 'waveGo' | 'freeWorker' | 'batchDone';
export type WorldEvent =
  | { t: 'shot'; kind: string; side: Side; x: number; y: number; tx: number; ty: number; src: number; hit: boolean }
  | { t: 'hit'; kind: string; x: number; y: number; big: boolean; side: Side }
  | { t: 'death'; x: number; y: number; side: Side; size: number; worker: boolean; heading: number }
  | { t: 'collapse'; x: number; y: number; side: Side; type: BuildingType; size: number }
  | { t: 'spawn'; id: number; side: Side; x: number; y: number }
  | { t: 'info'; side: Side; code: InfoCode; a?: string; x?: number; y?: number; n?: number };

export interface SideState {
  metal: number; comps: number; crystals: number; supply: number; demand: number; ratio: number;
  design: Design; designName: string; version: number; plan: TacticalPlan;
  queue: Batch[]; batchSize: number; autoBatch: boolean; workerTarget: number; workerJob: number; workerFree: boolean;
  compReserve: number; crystalReserve: number; focus: 'auto' | 'home' | 'contested' | 'crystals';
  income: number; chassis: readonly string[]; buildings: readonly BuildingType[];
  vis: Uint8Array; explored: Uint8Array; seen: Map<string, SeenModel>; contacts: Map<number, { t: number; value: number; key: string }>;
  lastContact: { t: number; x: number; y: number } | null; danger: Map<number, number>;
  stats: { mined: number; kills: number; losses: number; built: number; lostValue: number; killValue: number; workersLost: number; lostTo: Record<string, number> };
  waveN: number; incomeRate: number; incomeAcc: number; fab: boolean; waitT: number; wavePeak: number;
}
export interface SideConfig { income?: number; chassis?: readonly string[]; buildings?: readonly BuildingType[]; garrison?: number; hqMul?: number; artillery?: boolean; secondFactory?: boolean; design?: Design; metal?: number; comps?: number }
export interface WorldConfig { map: GameMap; seed: number; fog: boolean; crystals: boolean; labRequired: boolean; sides: [SideConfig, SideConfig]; arena?: boolean }
export interface ApplyResult { ok: boolean; code?: string; proposal?: DesignProposal; building?: Building }

const WORKER_DESIGN: Design = { chassis: 'light', drive: 'wheels', engine: 'standard', reactor: 'small', armorFront: 'none', armorSide: 'none', weapon: 'mg', cooling: 'none', module: 'none' };
export const WORKER = { cap: 50, crystalCap: 25, mine: 11, hp: 150, metal: 60, time: 9, speedEmpty: 5, speedFull: 4.1, max: 14, slots: 3 };
export const angDiff = (a: number, b: number): number => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2; return d; };
const turnTo = (a: number, b: number, m: number): number => { const d = angDiff(b, a); return a + Math.max(-m, Math.min(m, d)); };
const isBuilding = (e: Unit | Building): e is Building => 'type' in e;

export class World {
  cfg: WorldConfig; map: GameMap; rng: Rng; tick = 0; time = 0; winner: -1 | Side = -1;
  units: Unit[] = []; buildings: Building[] = []; projectiles: Projectile[] = []; deposits: Deposit[]; wrecks: Wreck[] = [];
  sides: [SideState, SideState]; events: WorldEvent[] = []; byId = new Map<number, Unit | Building>();
  private nid = 1;
  private buckets: Unit[][] = Array.from({ length: 20 * 12 }, () => []);
  private infoT = new Map<string, number>();

  constructor(cfg: WorldConfig) {
    this.cfg = cfg; this.map = cfg.map; this.rng = new Rng(cfg.seed ^ 0x5bd1e995);
    this.deposits = cfg.map.deposits.map((d, id) => ({ ...d, left: d.amount, id }));
    const mk = (c: SideConfig): SideState => ({
      metal: c.metal ?? 260, comps: c.comps ?? 80, crystals: 0, supply: 1, demand: 0, ratio: 1,
      design: { ...(c.design ?? DEFAULT_DESIGN) }, designName: 'Mk I', version: 1, plan: { ...DEFAULT_PLAN },
      queue: [], batchSize: 4, autoBatch: true, workerTarget: 6, workerJob: -1, workerFree: false,
      compReserve: 120, crystalReserve: cfg.crystals ? 40 : 0, focus: 'auto', income: c.income ?? 1,
      chassis: c.chassis ?? ['light', 'medium', 'heavy'], buildings: c.buildings ?? ['factory', 'power'],
      vis: new Uint8Array(N), explored: new Uint8Array(N), seen: new Map(), contacts: new Map(), lastContact: null, danger: new Map(),
      stats: { mined: 0, kills: 0, losses: 0, built: 0, lostValue: 0, killValue: 0, workersLost: 0, lostTo: {} },
      waveN: 0, incomeRate: 0, incomeAcc: 0, fab: false, waitT: 0, wavePeak: 0,
    });
    this.sides = [mk(cfg.sides[0]), mk(cfg.sides[1])];
    if (!cfg.arena) for (const s of [0, 1] as const) this.setupBase(s, cfg.sides[s]);
    this.vision(0); this.vision(1);
  }

  private setupBase(s: Side, c: SideConfig): void {
    const map = this.map, hq = this.addBuilding(s, 'hq', map.hq[s], true);
    hq.maxHp = hq.hp = Math.round(hq.maxHp * (c.hqMul ?? 1));
    this.addBuilding(s, 'factory', map.factory[s], true);
    this.addBuilding(s, 'power', map.power[s], true);
    for (const [on, type] of [[c.secondFactory, 'factory'], [c.artillery, 'artillery']] as const) {
      const p = on ? this.freePad(s, type, 'base') : -1;
      if (p >= 0) this.addBuilding(s, type, map.pads[p]!, true, p);
    }
    // Готовым укреплениям и второму заводу нужна мощность, иначе «подарок» обесточит базу.
    if (c.secondFactory || c.artillery) { const p = this.freePad(s, 'power', 'base'); if (p >= 0) this.addBuilding(s, 'power', map.pads[p]!, true, p); }
    for (let i = 0; i < 4; i++) this.addWorker(s, i);
    const dx = s ? -1 : 1;
    const gd: Design = this.sides[s].chassis.includes('medium')
      ? { chassis: 'medium', drive: 'tracks', engine: 'standard', reactor: 'small', armorFront: 'heavy', armorSide: 'light', weapon: 'cannon', cooling: 'none', module: 'none' } : { ...DEFAULT_DESIGN };
    for (let i = 0; i < (c.garrison ?? 0); i++) this.addUnit(s, gd, map.hq[s].x + dx * 8, map.hq[s].y - 5 + (i % 4) * 4, 'Garrison').role = 'garrison';
  }

  rules(s: Side): DesignRules {
    return { crystals: this.cfg.crystals, tier2: !this.cfg.labRequired || this.buildings.some((b) => b.side === s && b.type === 'lab' && b.done), chassis: this.sides[s].chassis };
  }
  hq(s: Side): Building | undefined { return this.buildings.find((b) => b.side === s && b.type === 'hq'); }
  army(s: Side): Unit[] { return this.units.filter((u) => u.side === s && u.kind === 'bot'); }
  workers(s: Side): Unit[] { return this.units.filter((u) => u.side === s && u.kind === 'worker'); }
  count(s: Side, k: BuildingType, doneOnly = false): number { let n = 0; for (const b of this.buildings) if (b.side === s && b.type === k && (b.done || !doneOnly)) n++; return n; }
  unitCount(s: Side): number { let n = 0; for (const u of this.units) if (u.side === s) n++; return n; }

  addBuilding(side: Side, type: BuildingType, at: Pt, done: boolean, pad = -1): Building {
    const def = BUILDINGS[type];
    const b: Building = {
      id: this.nid++, side, type, def, x: at.x, y: at.y, r: def.radius, hp: done ? def.hp : def.hp * 0.15, maxHp: def.hp, done, progress: done ? 1 : 0,
      builders: 1, pad, cd: 0, tgt: 0, aim: side ? Math.PI : 0, active: false, job: null, hitT: -999, dead: false,
    };
    this.buildings.push(b); this.byId.set(b.id, b);
    return b;
  }
  addUnit(side: Side, design: Design, x: number, y: number, name: string): Unit {
    const st = computeStats(design, this.cfg.crystals);
    return this.mkUnit(side, 'bot', design, st, x, y, name, st.hp);
  }
  addWorker(side: Side, i = 0): Unit {
    const q = this.map.hq[side], dx = side ? -1 : 1;
    return this.mkUnit(side, 'worker', WORKER_DESIGN, computeStats(WORKER_DESIGN, false), q.x + dx * (5.6 + (i % 2)), q.y - 2.4 + (i % 4) * 1.6, 'Worker', WORKER.hp);
  }
  private mkUnit(side: Side, kind: 'bot' | 'worker', design: Design, st: Stats, x: number, y: number, name: string, hp: number): Unit {
    const h = side ? Math.PI : 0, id = this.nid++;
    const u: Unit = {
      id, side, kind, design: { ...design }, name, key: designKey(design), st, x, y, px: x, py: y, vx: 0, vy: 0, heading: h, aim: h,
      hp, maxHp: hp, r: st.radius, heat: 0, overheated: false, cd: this.rng.range(0, 0.4), stopT: 0, moving: false,
      tgt: 0, thinkT: id % 6, path: null, pgx: -99, pgy: -99, pathT: -999, wp: null, stuck: 0, lx: x, ly: y, nudge: 0,
      role: 'wait', leg: 0, slot: 0, lead: 0, job: 'idle', dep: -1, load: 0, loadKind: 'metal', site: 0, wreck: 0, phase: 'go', repath: 0, hitT: -999, born: this.tick, dead: false,
    };
    this.units.push(u); this.byId.set(u.id, u);
    return u;
  }

  // ───────────────────────── Действия игрока и агентов ─────────────────────────

  /** Единственный вход для команд: игрок, LLM и правиловый командир проходят одинаковую проверку. */
  apply(s: Side, a: GameAction): ApplyResult {
    const S = this.sides[s];
    switch (a.type) {
      case 'modify_design': {
        const p = resolveDesign(S.design, a, this.rules(s));
        if (!p) return { ok: false, code: 'impossible' };
        this.setDesign(s, p.design, a.name);
        return { ok: true, proposal: p };
      }
      case 'set_design': {
        if (!isValid(a.design, this.rules(s))) return { ok: false, code: 'invalid' };
        this.setDesign(s, a.design, a.name);
        return { ok: true };
      }
      case 'start_batch': {
        if (a.repeat !== undefined) S.autoBatch = a.repeat;
        S.batchSize = Math.max(1, Math.min(12, a.count));
        S.queue = S.queue.filter((q) => q.started > 0 || !q.auto); // не начатые автопартии уступают место заказанной
        if (S.queue.length >= 4) return { ok: false, code: 'queueFull' };
        this.pushBatch(s, S.batchSize, false);
        return { ok: true };
      }
      case 'cancel_batch': {
        const q = S.queue[0];
        if (!q) return { ok: false, code: 'noBatch' };
        q.count = q.started;
        S.queue = S.queue.filter((b) => b.count > b.done);
        return { ok: true };
      }
      case 'build': return this.orderBuild(s, a.building, a.place, a.workers ?? 1);
      case 'cancel_build': {
        const b = [...this.buildings].reverse().find((x) => x.side === s && !x.done && (!a.building || x.type === a.building));
        if (!b) return { ok: false, code: 'noSite' };
        S.metal += b.def.metal * 0.75; S.comps += b.def.comps * 0.75; S.crystals += this.crystalCost(b.def) * 0.75;
        b.dead = true; this.sweep();
        return { ok: true };
      }
      case 'set_workers': S.workerTarget = Math.max(1, Math.min(WORKER.max, a.count)); return { ok: true };
      case 'set_reserve':
        if (a.components !== undefined) S.compReserve = a.components;
        if (a.crystals !== undefined) S.crystalReserve = a.crystals;
        return { ok: true };
      case 'set_focus':
        if (a.deposit === 'crystals' && !this.cfg.crystals) return { ok: false, code: 'noCrystals' };
        S.focus = a.deposit;
        for (const u of this.workers(s)) if (u.job === 'mine' && u.phase === 'go') u.job = 'idle';
        return { ok: true };
      case 'set_plan': {
        const { type: _t, ...p } = a, before = S.plan;
        S.plan = { ...before, ...p };
        if (S.plan.stance !== before.stance || S.plan.route !== before.route) for (const u of this.units) {
          if (u.side !== s || u.kind !== 'bot' || u.role === 'garrison' || u.role === 'retreat') continue;
          if (S.plan.stance !== 'advance' && S.plan.stance !== 'raid' && u.role === 'wave') u.role = 'wait';
          u.leg = 0; u.path = null; u.repath = 0;
        }
        return { ok: true };
      }
      case 'clarify': return { ok: true };
    }
  }
  private setDesign(s: Side, d: Design, name?: string): void {
    const S = this.sides[s];
    S.design = { ...d }; S.version++; S.designName = name ?? 'Mk ' + roman(S.version);
    S.queue = S.queue.filter((q) => q.started > 0 || !q.auto); // начатая партия доделывается по старому проекту
  }
  private pushBatch(s: Side, count: number, auto: boolean): void {
    const S = this.sides[s];
    S.queue.push({ id: this.nid++, design: { ...S.design }, name: S.designName, count, started: 0, done: 0, auto, version: S.version });
  }
  crystalCost(d: BuildingDef): number { return this.cfg.crystals ? d.crystals : 0; }

  freePad(s: Side, type: BuildingType, place: Place): number {
    const used = new Set(this.buildings.filter((b) => !b.dead).map((b) => b.pad));
    const front = type === 'turret' || type === 'dock' || type === 'radar';
    let best = -1, bs = -1e9;
    this.map.pads.forEach((p: Pad, i) => {
      if (used.has(i) || (p.side !== -1 && p.side !== s)) return;
      const fwd = p.side === -1;
      if ((place === 'base') === fwd) return;
      if (fwd && (Math.abs(p.x - this.map.hq[s].x) > 50 || (place !== 'forward' && p.tag !== place))) return;
      if (type === 'factory' && !p.big) return;
      if (fwd && (type === 'factory' || type === 'power' || type === 'lab')) return;
      let v = type === 'artillery' ? -Math.abs(p.front - 3) : front ? p.front : -p.front;
      if (type !== 'factory' && p.big) v -= 6;
      if (fwd) v -= this.enemyNear(s, p, 14) * 3 + Math.abs(p.x - this.map.hq[s].x) * 0.1;
      if (v > bs) { bs = v; best = i; }
    });
    return best;
  }
  /** Проверка постройки без исполнения — для подписей кнопок и ответов агента. */
  buildCheck(s: Side, type: BuildingType, place: Place): string | null {
    const S = this.sides[s], d = BUILDINGS[type];
    if (!S.buildings.includes(type)) return 'locked';
    if (this.count(s, type) >= d.limit) return 'limit';
    if (this.buildings.filter((b) => b.side === s && !b.done).length >= 2) return 'twoSites';
    if (S.metal < d.metal || S.comps < d.comps || S.crystals < this.crystalCost(d)) return 'cost';
    if (this.freePad(s, type, type === 'relay' && place === 'base' ? 'forward' : place) < 0) return 'noPad';
    return null;
  }
  private orderBuild(s: Side, type: BuildingType, place: Place, workers: number): ApplyResult {
    if (type === 'relay' && place === 'base') place = 'forward';
    const e = this.buildCheck(s, type, place);
    if (e) return { ok: false, code: e };
    const S = this.sides[s], d = BUILDINGS[type], p = this.freePad(s, type, place);
    S.metal -= d.metal; S.comps -= d.comps; S.crystals -= this.crystalCost(d);
    const b = this.addBuilding(s, type, this.map.pads[p]!, false, p);
    b.builders = Math.max(1, Math.min(2, workers));
    return { ok: true, building: b };
  }

  // ───────────────────────── Главный цикл ─────────────────────────

  step(): void {
    this.events.length = 0;
    if (this.winner >= 0) return;
    this.tick++; this.time = this.tick * TICK;
    for (const b of this.buckets) b.length = 0;
    for (const u of this.units) { u.px = u.x; u.py = u.y; this.buckets[this.bucket(u.x, u.y)]!.push(u); }
    if (this.tick % 6 === 0) this.vision(0);
    if (this.tick % 6 === 3) this.vision(1);
    if (!this.cfg.arena) {
      this.economy(0); this.economy(1);
      if (this.tick % 10 === 0) { this.assignBuilders(0); this.assignBuilders(1); }
    }
    if (this.tick % 10 === 1) this.squads(0);
    if (this.tick % 10 === 6) this.squads(1);
    for (const b of this.buildings) if (b.done && b.def.range) this.turret(b);
    for (const u of this.units) if (!u.dead) { if (u.kind === 'worker') this.worker(u); else this.bot(u); }
    this.moveProjectiles();
    this.sweep();
  }
  private bucket(x: number, y: number): number { return Math.max(0, Math.min(11, (y / 5) | 0)) * 20 + Math.max(0, Math.min(19, (x / 5) | 0)); }
  /** Живые машины в квадрате вокруг точки. */
  private near(x: number, y: number, r: number): Unit[] {
    const x0 = Math.max(0, ((x - r) / 5) | 0), x1 = Math.min(19, ((x + r) / 5) | 0), y0 = Math.max(0, ((y - r) / 5) | 0), y1 = Math.min(11, ((y + r) / 5) | 0);
    const out: Unit[] = [];
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) for (const u of this.buckets[j * 20 + i]!) if (!u.dead) out.push(u);
    return out;
  }
  private info(side: Side, code: InfoCode, gap: number, extra: { a?: string; x?: number; y?: number; n?: number } = {}): void {
    const k = side + code + (code === 'newModel' || code === 'buildDone' || code === 'buildLost' ? extra.a ?? '' : ''), last = this.infoT.get(k) ?? -1e9;
    if (this.time - last < gap) return;
    this.infoT.set(k, this.time);
    this.events.push({ t: 'info', side, code, ...extra });
  }

  private vision(s: Side): void {
    const S = this.sides[s], g = this.map.grid;
    if (!this.cfg.fog) S.vis.fill(1);
    else {
      S.vis.fill(0);
      for (const u of this.units) if (u.side === s) g.reveal(S.vis, u.x, u.y, u.kind === 'worker' ? 14 : u.st.sight);
      for (const b of this.buildings) if (b.side === s) g.reveal(S.vis, b.x, b.y, b.done ? b.def.sight : 8);
    }
    for (let i = 0; i < N; i++) if (S.vis[i]) S.explored[i] = 1;
    const groups = new Map<string, number>();
    let sx = 0, sy = 0, n = 0;
    for (const u of this.units) {
      if (u.side === s || u.dead || u.kind !== 'bot' || !S.vis[cellOf(u.x, u.y)]) continue;
      groups.set(u.key, (groups.get(u.key) ?? 0) + 1);
      S.contacts.set(u.id, { t: this.time, value: u.st.value, key: u.key });
      const m = S.seen.get(u.key);
      if (!m) { S.seen.set(u.key, { design: u.design, key: u.key, first: this.time, last: this.time, count: 1 }); this.info(s, 'newModel', 5, { a: u.key, x: u.x, y: u.y }); }
      else m.last = this.time;
      sx += u.x; sy += u.y; n++;
    }
    for (const [k, c] of groups) { const m = S.seen.get(k)!; m.count = Math.max(c, m.count * 0.995); }
    if (n) S.lastContact = { t: this.time, x: sx / n, y: sy / n };
  }
  sees(s: Side, x: number, y: number): boolean { return this.sides[s].vis[cellOf(x, y)] === 1; }

  /** Оценка вражеской армии только по замеченным машинам; радар даёт точную численность и модель на сборке. */
  estimate(s: Side): { count: number; value: number; exact: boolean; building: Design | null } {
    const foe = (1 - s) as Side, S = this.sides[s];
    if (S.ratio > 0.3 && this.buildings.some((b) => b.side === s && b.type === 'radar' && b.done)) {
      const a = this.army(foe), f = this.buildings.find((b) => b.side === foe && b.type === 'factory' && b.job);
      return { count: a.length, value: a.reduce((q, u) => q + u.st.value, 0), exact: true, building: f?.job?.design ?? null };
    }
    let count = 0, value = 0;
    for (const [id, c] of S.contacts) { if (this.time - c.t > 60) { S.contacts.delete(id); continue; } count++; value += c.value; }
    return { count, value, exact: false, building: null };
  }

  // ───────────────────────── Экономика ─────────────────────────

  private economy(s: Side): void {
    const S = this.sides[s], hq = this.hq(s);
    let supply = 0, demand = 0, nw = 0;
    for (const b of this.buildings) {
      if (b.side !== s || !b.done) continue;
      if (b.def.power < 0) supply -= b.def.power;
      else if ((b.type !== 'factory' && b.type !== 'dock') || b.active) demand += b.def.power;
    }
    for (const u of this.units) if (u.side === s && u.kind === 'worker') { nw++; if (u.job === 'mine' && u.phase === 'work') demand += 10; }
    if (S.fab) demand += 30;
    S.supply = supply; S.demand = demand; S.ratio = demand > supply ? Math.max(0.1, supply / demand) : 1;
    if (S.ratio < 0.85) this.info(s, 'lowPower', 60, { n: Math.round(S.ratio * 100) });
    // Цех компонентов в штабе: два металла в один компонент.
    S.fab = !!hq && S.comps < S.compReserve && S.metal > 30;
    if (S.fab) { const n = (S.metal > 500 ? 11 : 6.5) * S.ratio * TICK; S.metal -= n * 2; S.comps += n; }
    if (hq) {
      // Если не осталось ни одного добытчика, штаб выдаёт бесплатного — партию всегда можно восстановить.
      if (S.workerJob < 0) {
        if (nw === 0) { S.workerJob = 0; S.workerFree = true; }
        else if (nw < S.workerTarget && S.metal >= WORKER.metal && this.unitCount(s) < UNIT_CAP) { S.metal -= WORKER.metal; S.workerJob = 0; S.workerFree = false; }
      } else {
        S.workerJob += (TICK / WORKER.time) * (S.workerFree ? 1 : 0.4 + 0.6 * S.ratio);
        if (S.workerJob >= 1) { this.addWorker(s, this.tick % 4); if (S.workerFree) this.info(s, 'freeWorker', 1); S.workerJob = -1; }
      }
      this.repairZone(hq, 9, 22, S);
    }
    if (S.autoBatch && S.queue.length < 3 && S.queue.every((q) => q.started >= q.count)) this.pushBatch(s, S.batchSize, true);
    for (const b of this.buildings) {
      if (b.side !== s || !b.done) continue;
      if (b.type === 'factory') this.factory(b, S);
      else if (b.type === 'dock') b.active = this.repairZone(b, 6.5, 25, S);
    }
    if (this.tick % 200 === 0) { const r = S.incomeAcc / 10; S.incomeRate = S.incomeRate ? S.incomeRate * 0.5 + r * 0.5 : r; S.incomeAcc = 0; }
  }
  private factory(b: Building, S: SideState): void {
    b.active = !!b.job;
    if (!b.job) {
      const q = S.queue.find((x) => x.started < x.count);
      if (!q || this.unitCount(b.side) >= UNIT_CAP) return;
      const st = computeStats(q.design, this.cfg.crystals);
      if (S.metal < st.metal || S.comps < st.comps || S.crystals < st.crystals) return;
      S.metal -= st.metal; S.comps -= st.comps; S.crystals -= st.crystals; q.started++;
      b.job = { batch: q, design: q.design, time: st.time, progress: 0 };
      return;
    }
    b.job.progress += (TICK / b.job.time) * S.ratio;
    if (b.job.progress < 1) return;
    const q = b.job.batch, dx = b.side ? -1 : 1;
    const u = this.addUnit(b.side, q.design, b.x + dx * (b.r + 0.8), b.y - 0.6, q.name);
    q.done++; S.stats.built++; b.job = null;
    this.events.push({ t: 'spawn', id: u.id, side: b.side, x: u.x, y: u.y });
    if (q.done >= q.count) { S.queue = S.queue.filter((x) => x !== q); this.info(b.side, 'batchDone', 0, { a: q.name, n: q.count }); }
  }
  private repairZone(b: Building, r: number, rate: number, S: SideState): boolean {
    let n = 0;
    for (const u of this.near(b.x, b.y, b.r + r)) {
      if (u.side !== b.side || u.hp >= u.maxHp || this.tick - u.hitT < T(2) || Math.hypot(u.x - b.x, u.y - b.y) > b.r + r) continue;
      u.hp = Math.min(u.maxHp, u.hp + rate * S.ratio * TICK);
      if (++n >= 2) break;
    }
    return n > 0;
  }

  // ───────────────────────── Рабочие и стройка ─────────────────────────

  private assignBuilders(s: Side): void {
    const ws = this.units.filter((u) => u.side === s && u.kind === 'worker' && !u.dead);
    for (const b of this.buildings) {
      if (b.side !== s || b.done || b.dead) continue;
      const have = ws.filter((w) => w.job === 'build' && w.site === b.id).length;
      for (let k = have; k < b.builders; k++) {
        let best: Unit | null = null, bs = 1e9;
        for (const w of ws) {
          if (w.job === 'build' || w.job === 'flee' || this.tick - w.hitT < T(6)) continue;
          const v = Math.hypot(w.x - b.x, w.y - b.y) + w.load * 0.25;
          if (v < bs) { bs = v; best = w; }
        }
        if (!best || (k > 0 && ws.length < 3)) break; // второй рабочий не должен останавливать экономику целиком
        best.job = 'build'; best.site = b.id; best.phase = 'go'; best.path = null;
      }
    }
  }
  private dropoffs(s: Side): Building[] { return this.buildings.filter((b) => b.side === s && b.done && (b.type === 'hq' || b.type === 'relay')); }
  private enemyNear(s: Side, p: Pt, r: number): number {
    let n = 0;
    for (const u of this.near(p.x, p.y, r)) if (u.side !== s && u.kind === 'bot' && this.sees(s, u.x, u.y) && Math.hypot(u.x - p.x, u.y - p.y) < r) n++;
    return n;
  }
  private chooseDeposit(u: Unit): number {
    const S = this.sides[u.side], drops = this.dropoffs(u.side), load = new Map<number, number>();
    let best = -1, bs = 1e9, onCrystal = 0, total = 0;
    for (const w of this.units) if (w.side === u.side && w.kind === 'worker' && w !== u) {
      total++;
      if (w.job === 'mine') { load.set(w.dep, (load.get(w.dep) ?? 0) + 1); if (this.deposits[w.dep]?.kind === 'crystal') onCrystal++; }
    }
    const wantCrystal = this.cfg.crystals && (S.focus === 'crystals' ? onCrystal < Math.ceil(total * 0.7) : S.crystals < S.crystalReserve && onCrystal < Math.max(1, Math.round(total * 0.3)));
    for (const d of this.deposits) {
      if (d.home === 1 - u.side || (S.danger.get(d.id) ?? 0) > this.time) continue;
      if (d.kind === 'crystal' && (!wantCrystal || d.left <= 0)) continue;
      let trip = 1e9;
      for (const b of drops) trip = Math.min(trip, Math.hypot(b.x - d.x, b.y - d.y) - b.r - 1.8);
      const here = load.get(d.id) ?? 0;
      let rate = WORKER.mine * (d.home < 0 ? 1.4 : 1) * (d.left <= 0 ? 0.4 : 1);
      if (here >= WORKER.slots) rate *= WORKER.slots / (here + 1.6);
      let v = trip * 0.44 + WORKER.cap / rate + Math.hypot(u.x - d.x, u.y - d.y) * 0.05;
      if (d.kind === 'crystal') v -= 200;
      else if (d.home < 0) {
        if (S.focus === 'home') v += 60;
        if (S.focus === 'contested' && here < 5) v -= 40;
        if (this.enemyNear(u.side, d, 12)) v += 60;
      }
      if (v < bs) { bs = v; best = d.id; }
    }
    return best;
  }
  private worker(u: Unit): void {
    const S = this.sides[u.side], hq = this.hq(u.side);
    if (!hq) return;
    if (this.tick - u.hitT === 1 && u.job !== 'flee') {
      if (u.job === 'mine') S.danger.set(u.dep, this.time + 14);
      u.job = 'flee'; u.path = null; u.site = 0; // каркас сохраняет прогресс и ждёт рабочего
    }
    const speed = u.load > 0 ? WORKER.speedFull : WORKER.speedEmpty;
    if (u.job === 'flee') {
      this.go(u, hq.x, hq.y, hq.r + 2.2, speed * 1.1, true);
      if (Math.hypot(u.x - hq.x, u.y - hq.y) < hq.r + 3.5 && this.tick - u.hitT > T(4)) u.job = 'idle';
      return;
    }
    if (u.job === 'build') {
      const b = this.byId.get(u.site);
      if (!b || !isBuilding(b) || b.dead || b.done) { u.job = 'idle'; u.path = null; return; }
      if (Math.hypot(u.x - b.x, u.y - b.y) > b.r + 1.9) { this.go(u, b.x, b.y, b.r + 1.4, speed, false); u.phase = 'go'; return; }
      this.halt(u); u.phase = 'work'; u.heading = turnTo(u.heading, Math.atan2(b.y - u.y, b.x - u.x), 0.2);
      // Один рабочий даёт скорость 1, двое вместе — 1,6.
      const two = this.units.some((w) => w !== u && w.job === 'build' && w.site === b.id && w.phase === 'work');
      const inc = (TICK / b.def.time) * (two ? 0.8 : 1);
      b.progress += inc; b.hp = Math.min(b.maxHp, b.hp + inc * b.maxHp * 0.85);
      if (b.progress >= 1) { b.progress = 1; b.done = true; this.info(u.side, 'buildDone', 0, { a: b.type, x: b.x, y: b.y }); }
      return;
    }
    if (u.job === 'idle') {
      u.path = null;
      if (u.load > 0) { u.job = 'mine'; u.phase = 'back'; if (u.dep < 0) u.dep = 0; }
      else {
        const w = this.pickWreck(u);
        if (w) { u.job = 'salvage'; u.wreck = w.id; u.phase = 'go'; }
        else {
          u.dep = this.chooseDeposit(u);
          if (u.dep < 0) { this.go(u, hq.x, hq.y, hq.r + 2.5, speed, true); return; }
          u.job = 'mine'; u.phase = 'go';
        }
      }
    }
    if (u.phase === 'back') {
      let drop: Building = hq, bd = 1e9;
      for (const b of this.dropoffs(u.side)) { const d = Math.hypot(b.x - u.x, b.y - u.y) - b.r; if (d < bd) { bd = d; drop = b; } }
      if (bd < 1.9) {
        const n = u.load * (u.loadKind === 'metal' ? S.income : 1);
        if (u.loadKind === 'metal') { S.metal += n; S.incomeAcc += n; S.stats.mined += n; } else S.crystals += n;
        u.load = 0; u.job = 'idle'; this.halt(u); return;
      }
      this.go(u, drop.x, drop.y, drop.r + 1.5, speed, true);
      return;
    }
    if (u.job === 'salvage') {
      const w = this.wrecks.find((q) => q.id === u.wreck);
      if (!w) { u.job = 'idle'; return; }
      if (Math.hypot(u.x - w.x, u.y - w.y) > 1.7) { u.phase = 'go'; this.go(u, w.x, w.y, 1.4, speed, false); return; }
      this.halt(u); u.phase = 'work'; u.loadKind = 'metal';
      const n = Math.min(w.metal, WORKER.mine * 1.6 * TICK, WORKER.cap - u.load);
      w.metal -= n; u.load += n;
      if (w.metal <= 0.5) this.wrecks = this.wrecks.filter((q) => q !== w);
      if (w.metal <= 0.5 || u.load >= WORKER.cap) { u.phase = 'back'; u.path = null; }
      return;
    }
    const d = this.deposits[u.dep]!;
    if (u.phase === 'go') {
      if (Math.hypot(u.x - d.x, u.y - d.y) > 2.9) { this.go(u, d.x, d.y, 2.6, speed, true); return; }
      u.phase = 'work';
    }
    this.halt(u); u.heading = turnTo(u.heading, Math.atan2(d.y - u.y, d.x - u.x), 0.2);
    let here = 0;
    for (const w of this.near(d.x, d.y, 3.4)) if (w.kind === 'worker' && w.job === 'mine' && w.phase === 'work' && w.dep === d.id) here++;
    let rate = WORKER.mine * (d.home < 0 ? 1.4 : 1) * S.ratio * (here > WORKER.slots ? WORKER.slots / here : 1);
    if (d.kind === 'crystal') rate = WORKER.mine * 0.5 * S.ratio;
    if (d.left <= 0) {
      if (d.kind === 'crystal') { u.job = u.load ? 'mine' : 'idle'; u.phase = 'back'; return; }
      rate *= 0.4; this.info(u.side, 'depositDry', 9999); // иссякшая площадка всё ещё даёт немного металла
    }
    const n = rate * TICK; d.left -= n; u.load += n; u.loadKind = d.kind;
    if (u.load >= (d.kind === 'crystal' ? WORKER.crystalCap : WORKER.cap)) { u.phase = 'back'; u.path = null; }
  }
  private pickWreck(u: Unit): Wreck | null {
    let best: Wreck | null = null, bs = 16;
    const q = this.map.hq[u.side], S = this.sides[u.side];
    for (const w of this.wrecks) {
      if (w.metal < 14 || !S.explored[cellOf(w.x, w.y)]) continue;
      const home = Math.hypot(w.x - q.x, w.y - q.y);
      if (home > 46) continue;
      const v = Math.hypot(w.x - u.x, w.y - u.y) * 0.5 + home * 0.45 - Math.min(50, w.metal) * 0.22;
      if (v >= bs || this.enemyNear(u.side, w, 13) || this.units.some((o) => o !== u && o.job === 'salvage' && o.wreck === w.id)) continue;
      bs = v; best = w;
    }
    return best;
  }

  // ───────────────────────── Командование отрядами ─────────────────────────

  private squads(s: Side): void {
    const S = this.sides[s], P = S.plan, rally = this.rallyPoint(s), free: Unit[] = [];
    for (const u of this.units) {
      if (u.side !== s || u.kind !== 'bot' || u.role === 'garrison') continue;
      if (u.role === 'retreat') { if (u.hp >= u.maxHp * 0.92) { u.role = 'wait'; u.path = null; } else continue; }
      else if (P.retreatHp > 0 && u.hp < u.maxHp * P.retreatHp && !this.cfg.arena) { u.role = 'retreat'; u.path = null; continue; }
      free.push(u);
    }
    // Назначения устойчивы: рейд набирается из быстрых, охрана — из ближайших к добыче.
    const active = P.stance === 'advance' || P.stance === 'hold';
    const wantRaid = P.stance === 'raid' ? free.length : active ? Math.floor(free.length * P.raidShare + 0.01) : 0;
    const wantGuard = P.stance === 'raid' ? 0 : Math.min(P.guards, Math.max(0, free.length - wantRaid));
    this.fill(free, 'raid', wantRaid, (u) => -u.st.speed + (u.st.mustStop ? 4 : 0) + u.st.value * 0.002);
    const wc = this.workerCenter(s);
    this.fill(free, 'guard', wantGuard, (u) => Math.hypot(u.x - wc.x, u.y - wc.y) + u.st.value * 0.02);
    if (P.stance === 'advance') {
      const waiting = free.filter((u) => u.role === 'wait'), nWave = free.reduce((n, u) => n + (u.role === 'wave' ? 1 : 0), 0);
      const ready = waiting.filter((u) => Math.hypot(u.x - rally.x, u.y - rally.y) < 9);
      S.waitT = ready.length ? S.waitT + TICK * 10 : 0;
      const capped = this.unitCount(s) >= UNIT_CAP - 1;
      const reinforce = nWave >= 3 && ready.length >= Math.max(2, Math.ceil(P.waveSize * 0.5)); // подкрепление идёт группами
      if (this.cfg.arena || ready.length >= P.waveSize || reinforce || (capped && ready.length > 2) || (S.waitT > 70 && ready.length >= Math.max(2, P.waveSize * 0.6))) {
        for (const u of this.cfg.arena ? waiting : ready) { u.role = 'wave'; u.leg = 0; u.path = null; }
        if (ready.length >= P.waveSize) { S.waveN++; this.info(s, 'waveGo', 5, { n: ready.length }); }
        S.waitT = 0;
      }
    }
    const wave = free.filter((u) => u.role === 'wave'), goal = this.waveGoal(s);
    if (wave.length) {
      // Построение: броня впереди, дальнобойные позади, поперечный слот — по порядку.
      let sum = 0;
      const ds = wave.map((u) => { const f = this.map.grid.flow(goal.x, goal.y, u.r)[cellOf(u.x, u.y)]!, d = Number.isFinite(f) ? f : Math.hypot(u.x - goal.x, u.y - goal.y); sum += d; return d; });
      const avg = sum / wave.length, k = P.formation === 'column' ? 0 : P.formation === 'spread' ? 3.4 : 2.3;
      wave.forEach((u, i) => {
        u.slot = Math.max(-11, Math.min(11, (i % 2 ? -1 : 1) * Math.ceil(i / 2) * k));
        let want = (u.st.armorFront > 10 ? 2 : 0) - Math.max(0, u.st.range - 11) * 0.45;
        if (P.formation === 'wedge') want += 3 - Math.abs(u.slot) * 0.6;
        u.lead = avg - ds[i]! - want;
      });
    }
    // Волна потеряна: сообщаем, а остатки уводим перегруппироваться.
    if (wave.length > S.wavePeak) S.wavePeak = wave.length;
    else if (S.wavePeak >= 4 && wave.length <= S.wavePeak * 0.3) {
      this.info(s, 'waveLost', 20, { n: S.wavePeak });
      S.wavePeak = 0;
      for (const u of wave) if (Math.hypot(u.x - goal.x, u.y - goal.y) > 16) { u.role = 'wait'; u.path = null; }
    } else if (!wave.length) S.wavePeak = 0;
  }
  private fill(free: Unit[], role: Role, want: number, score: (u: Unit) => number): void {
    const have = free.filter((u) => u.role === role);
    if (have.length > want) for (const u of have.slice(want)) { u.role = 'wait'; u.path = null; }
    else if (have.length < want) {
      const all = role === 'raid' && want === free.length;
      const c = free.filter((u) => u.role === 'wait' || (all && u.role !== role)).sort((a, b) => score(a) - score(b) || a.id - b.id);
      for (const u of c.slice(0, want - have.length)) { u.role = role; u.leg = 0; u.path = null; }
    }
  }
  rallyPoint(s: Side): Pt {
    const P = this.sides[s].plan, r = this.map.rally[s], q = this.map.hq[s], dx = s ? -1 : 1;
    if (P.stance === 'hold') return P.route === 'direct' ? { x: r.x + dx * 9, y: r.y } : { x: this.map.via[P.route].x - dx * 6, y: this.map.via[P.route].y };
    if (P.stance === 'defend') return { x: q.x + dx * 12, y: q.y + 2 };
    if (P.stance === 'retreat') return { x: q.x + dx * 7.5, y: q.y + 1 };
    return r;
  }
  waveGoal(s: Side): Pt {
    const P = this.sides[s].plan;
    return P.target === 'workers' || P.stance === 'raid' ? this.raidGoal(s) : this.map.hq[1 - s]!;
  }
  /** Цель рейда — вражеские месторождения; приоритет тем, где добычу видно. */
  private raidGoal(s: Side): Pt {
    const foe = (1 - s) as Side;
    let best: Pt = this.map.hq[foe], bs = 1e9;
    for (const d of this.deposits) {
      if (d.home === s || d.kind === 'crystal') continue;
      let v = d.home === foe ? 10 : 20;
      if (this.sees(s, d.x, d.y)) v += this.near(d.x, d.y, 7).some((u) => u.side === foe && u.kind === 'worker') ? -12 : 15;
      v += Math.abs(d.y - 13) * 0.05;
      if (v < bs) { bs = v; best = d; }
    }
    return best;
  }
  /** Центр охраны: сильнее всего весят те, кто далеко от штаба, — спорная добыча и передовые стройки. */
  private workerCenter(s: Side): Pt {
    const q = this.map.hq[s];
    let x = 0, y = 0, n = 0;
    for (const u of this.units) if (u.side === s && u.kind === 'worker') { const w = 1 + Math.max(0, Math.hypot(u.x - q.x, u.y - q.y) - 18) * 0.6; x += u.x * w; y += u.y * w; n += w; }
    return n ? { x: x / n, y: y / n } : q;
  }

  // ───────────────────────── Боевая машина ─────────────────────────

  private targetScore(u: Unit, e: Unit | Building, d: number): number {
    const pref = this.sides[u.side].plan.target, b = isBuilding(e);
    let v = d;
    if (b) v += e.def.range > 0 && e.done ? 0 : 7; else if (e.kind === 'worker') v += u.role === 'raid' ? -9 : 3;
    if (e.id === u.tgt) v -= 1.5;
    if (pref === 'weakest') v = v * 0.6 + Math.min(30, e.hp / 30);
    else if (pref === 'strongest') v = v * 0.6 - (b ? 0 : Math.min(14, e.st.value / 45));
    else if (pref === 'workers') { if (!b && e.kind === 'worker') v -= 14; }
    else if (pref === 'buildings' && b) v -= 16;
    return v;
  }
  private acquire(u: Unit, aggro: number): void {
    const foe = 1 - u.side, vis = this.sides[u.side].vis, w = u.st.weapon, g = this.map.grid, R = u.st.range + aggro;
    let best = 0, bs = 1e9;
    const test = (e: Unit | Building): void => {
      const d = Math.hypot(e.x - u.x, e.y - u.y) - (isBuilding(e) ? e.r : 0);
      if (d > R || d < w.minRange * 0.8 || !vis[cellOf(e.x, e.y)]) return;
      let v = this.targetScore(u, e, d);
      if (w.kind !== 'arc' && !g.los(u.x, u.y, e.x, e.y)) v += 9; // лес на линии огня
      if (d > u.st.range) v += 4;
      if (v < bs) { bs = v; best = e.id; }
    };
    for (const e of this.near(u.x, u.y, R)) if (e.side === foe) test(e);
    for (const b of this.buildings) if (b.side === foe && !b.dead) test(b);
    u.tgt = best;
  }

  private bot(u: Unit): void {
    const P = this.sides[u.side].plan, st = u.st, w = st.weapon;
    u.heat = Math.max(0, u.heat - st.coolRate * TICK);
    if (u.overheated && u.heat < 28) u.overheated = false;
    if (st.repair && this.tick % 10 === u.id % 10) {
      u.hp = Math.min(u.maxHp, u.hp + st.repair * 0.25);
      let n = 0;
      for (const o of this.near(u.x, u.y, 5)) if (o.side === u.side && o !== u && o.hp < o.maxHp) { o.hp = Math.min(o.maxHp, o.hp + st.repair * 0.25); if (++n >= 2) break; }
    }
    if (!u.overheated) u.cd -= TICK;
    if (--u.thinkT <= 0) {
      u.thinkT = 5;
      const aggro = u.role === 'retreat' || P.stance === 'retreat' ? 0 : u.role === 'raid' ? 1 : u.role === 'garrison' ? 7 : P.stance === 'hold' ? 3 : 5;
      this.acquire(u, aggro);
    }
    let e = u.tgt ? this.byId.get(u.tgt) : undefined;
    if (e && (e.dead || !this.sees(u.side, e.x, e.y))) { e = undefined; u.tgt = 0; }
    let d = 1e9, clear = false;
    if (e) { d = Math.hypot(e.x - u.x, e.y - u.y) - (isBuilding(e) ? e.r * 0.8 : 0); clear = w.kind === 'arc' || this.map.grid.los(u.x, u.y, e.x, e.y); }
    const inRange = !!e && clear && d <= st.range && d >= w.minRange;

    const evade = u.role === 'retreat' || (P.stance === 'retreat' && u.role !== 'garrison');
    if (evade) {
      const p = u.role === 'retreat' ? this.nearestDock(u) : this.rallyPoint(u.side);
      this.go(u, p.x, p.y, u.role === 'retreat' ? 6 : 1 + (u.id % 5), st.speed, true);
    } else {
      // Рейд стреляет на ходу и останавливается только ради рабочих и построек у цели.
      const passBy = u.role === 'raid' && !st.mustStop && !!e && (isBuilding(e) || e.kind !== 'worker') && Math.hypot(u.x - u.pgx, u.y - u.pgy) > 9;
      if (!e || passBy || !this.fightMove(u, e, d, clear, inRange)) this.march(u);
    }

    if (e && clear) u.aim = turnTo(u.aim, Math.atan2(e.y - u.y, e.x - u.x), (9 / Math.sqrt(w.mass)) * TICK);
    else u.aim = turnTo(u.aim, u.heading, 0.12);
    u.stopT = u.moving ? 0 : u.stopT + TICK;
    if (!e || !inRange || u.overheated || u.cd > 0) return;
    if (st.mustStop && u.stopT < 0.25 + w.deploy) return;
    if (Math.abs(angDiff(Math.atan2(e.y - u.y, e.x - u.x), u.aim)) > 0.18) return;
    u.cd = st.reload; u.heat += w.heat;
    if (u.heat > 60) u.overheated = true;
    const spd = isBuilding(e) ? 0 : Math.hypot(e.vx, e.vy);
    let p = 0.97 - (1 - w.track) * spd * 0.24 * Math.min(1.3, d / 10 + 0.3) + st.aim;
    if (u.moving && !st.mustStop) p -= st.recoil > st.stability * 0.8 ? 0.2 : 0.06;
    this.fire(u.side, u.x, u.y, u.aim, u.r * 1.5, e, w.kind, w.dmg, w.pierce, w.splash, w.proj, this.rng.chance(Math.max(0.25, p)), u.id);
  }
  private nearestDock(u: Unit): Pt {
    let best: Pt = this.map.hq[u.side], bd = Math.hypot(best.x - u.x, best.y - u.y);
    for (const b of this.buildings) if (b.side === u.side && b.done && b.type === 'dock') { const d = Math.hypot(b.x - u.x, b.y - u.y); if (d < bd && !this.enemyNear(u.side, b, 9)) { bd = d; best = b; } }
    return best;
  }
  /** Держим дистанцию, заданную планом. Возвращает false, если цель не стоит отвлечения. */
  private fightMove(u: Unit, e: Unit | Building, d: number, clear: boolean, inRange: boolean): boolean {
    const P = this.sides[u.side].plan, st = u.st, w = st.weapon;
    if (!inRange && (u.role === 'garrison' || u.role === 'guard' || P.stance === 'defend' || P.stance === 'hold')) {
      const c = u.role === 'garrison' ? this.map.hq[u.side] : u.role === 'guard' ? this.workerCenter(u.side) : this.rallyPoint(u.side);
      const lim = u.role === 'garrison' ? 17 : P.stance === 'defend' ? 20 : 13;
      if (Math.hypot(e.x - c.x, e.y - c.y) > lim + st.range * 0.5) return false;
    }
    const f = P.distance === 'close' ? 0.45 : P.distance === 'max' ? 0.95 : 0.8;
    const want = Math.max(w.minRange + 0.5, st.range * f);
    if (inRange && d < want * 0.55 && P.distance === 'max' && !st.mustStop && !isBuilding(e)) {
      const k = 4 / Math.max(0.1, Math.hypot(u.x - e.x, u.y - e.y));
      this.go(u, u.x + (u.x - e.x) * k, u.y + (u.y - e.y) * k, 0.5, st.speed * 0.8, false);
      return true;
    }
    if (inRange && (d <= want + 0.3 || (st.mustStop && u.stopT > 0))) { this.halt(u); u.heading = turnTo(u.heading, Math.atan2(e.y - u.y, e.x - u.x), st.turn * TICK); return true; }
    if (d < w.minRange) return false;
    this.go(u, e.x, e.y, clear ? Math.max(want, 1) : 1.5, st.speed, false);
    return true;
  }
  private march(u: Unit): void {
    const s = u.side, P = this.sides[s].plan, st = u.st, dx = s ? -1 : 1;
    if (u.role === 'garrison') { const q = this.map.hq[s]; this.go(u, q.x + dx * 8, q.y - 5 + (u.id % 3) * 5, 2, st.speed, false); return; }
    if (u.role === 'guard') { const c = this.workerCenter(s); this.go(u, c.x, c.y, 4 + (u.id % 3), st.speed, false); return; }
    if (u.role === 'wait') {
      const r = this.rallyPoint(s), n = u.id % 12;
      this.go(u, r.x - dx * (st.range > 13 ? 3 : 0) + Math.cos(n * 2.4) * (1 + n * 0.32), r.y + Math.sin(n * 2.4) * (1.5 + n * 0.5), 1.2, st.speed, false); return;
    }
    let goal = u.role === 'raid' ? this.raidGoal(s) : this.waveGoal(s), arrive = u.role === 'raid' ? 3 : 7;
    const route = u.role === 'raid' && P.route === 'direct' ? (goal.y > 30 ? 'south' : 'north') : P.route;
    if (route !== 'direct' && u.leg === 0 && !this.cfg.arena) {
      const v = this.map.via[route];
      if (Math.hypot(u.x - v.x, u.y - v.y) < 7 || (s ? u.x < v.x + 2 : u.x > v.x - 2)) { u.leg = 1; u.path = null; } else { goal = v; arrive = 3; }
    }
    const wave = u.role === 'wave', speed = st.speed * (wave ? (u.lead > 7 ? 0.25 : u.lead > 3 ? 0.55 : 1) : 1);
    this.go(u, goal.x, goal.y, arrive, speed, true, wave ? u.slot : 0);
  }

  // ───────────────────────── Движение ─────────────────────────

  private halt(u: Unit): void { u.vx *= 0.6; u.vy *= 0.6; if (Math.abs(u.vx) + Math.abs(u.vy) < 0.1) u.vx = u.vy = 0; this.integrate(u, 0, 0, true); }

  /** Двигает машину к цели. shared — общая цель (поле потоков), иначе личная (A*). */
  private go(u: Unit, gx: number, gy: number, arrive: number, speed: number, shared: boolean, slot = 0): void {
    const g = this.map.grid, dist = Math.hypot(gx - u.x, gy - u.y);
    if (dist <= arrive) { this.halt(u); return; }
    if (Math.hypot(gx - u.pgx, gy - u.pgy) > 2.5) { u.path = null; u.wp = null; u.pgx = gx; u.pgy = gy; u.repath = 0; }
    const need = u.r * 0.95;
    if (--u.repath <= 0 || !u.wp || Math.hypot(u.wp.x - u.x, u.wp.y - u.y) < 0.9) {
      u.repath = 7;
      if (g.straight(u.x, u.y, gx, gy, need)) { u.wp = { x: gx, y: gy }; u.path = null; }
      else if (shared) u.wp = g.flowNext(g.flow(gx, gy, u.r), u.x, u.y, need) ?? { x: gx, y: gy };
      else {
        if (this.tick - u.pathT > T(u.path ? 4 : 0.5)) { u.path = g.astar(u.x, u.y, gx, gy, need); u.pathT = this.tick; }
        while (u.path && u.path.length > 1 && (Math.hypot(u.path[0]!.x - u.x, u.path[0]!.y - u.y) < 1.1 || g.straight(u.x, u.y, u.path[1]!.x, u.path[1]!.y, need, true))) u.path.shift();
        u.wp = u.path?.[0] ?? g.flowNext(g.flow(gx, gy, u.r), u.x, u.y, need) ?? { x: gx, y: gy };
      }
      // Место в строю: смещаем точку поперёк фронта, если там свободно.
      if (slot && dist > arrive + 8 && Math.hypot(u.wp.x - u.x, u.wp.y - u.y) > 6) {
        const ny = u.wp.y + Math.max(-5, Math.min(5, slot - (u.y - this.map.rally[u.side].y)));
        if (g.straight(u.x, u.y, u.wp.x, ny, need)) u.wp = { x: u.wp.x, y: ny };
      }
    }
    const wx = u.wp.x - u.x, wy = u.wp.y - u.y, wl = Math.hypot(wx, wy) || 1;
    let ax = wx / wl, ay = wy / wl;
    for (const b of this.buildings) { // обход зданий по касательной
      const bx = b.x - u.x, by = b.y - u.y, R = b.r + u.r + 0.35, bd = Math.hypot(bx, by);
      if (bd > R + 3 || bx * ax + by * ay <= 0 || Math.hypot(b.x - gx, b.y - gy) < b.r) continue;
      const side = bx * ay - by * ax;
      if (Math.abs(side) >= R) continue;
      const sg = side >= 0 ? 1 : -1, k = Math.min(1, (R + 3 - bd) / 3);
      ax = ax * (1 - k) - (by / bd) * sg * k; ay = ay * (1 - k) + (bx / bd) * sg * k;
    }
    if (u.nudge > 0) { u.nudge--; const an = u.id % 2 ? 0.9 : -0.9, c = Math.cos(an), s = Math.sin(an); [ax, ay] = [ax * c - ay * s, ax * s + ay * c]; }
    const v = speed * Math.min(1, (dist - arrive) / 1.5 + 0.35);
    this.integrate(u, ax * v, ay * v, false);
    if (this.tick % 20 === u.id % 20) { // застряли — перестроить путь и отъехать в сторону
      if (Math.hypot(u.x - u.lx, u.y - u.ly) < Math.min(0.35, speed * 0.2)) { if (++u.stuck > 1) { u.nudge = 14; u.path = null; u.wp = null; u.pathT = -999; u.stuck = 0; } } else u.stuck = 0;
      u.lx = u.x; u.ly = u.y;
    }
  }
  private integrate(u: Unit, tx: number, ty: number, braking: boolean): void {
    const g = this.map.grid, st = u.st;
    const slow = g.hasSwamp && g.type[cellOf(u.x, u.y)] === SWAMP ? (u.design.chassis === 'heavy' ? 0.4 : 0.5) : 1;
    let sx = 0, sy = 0;
    for (const o of this.near(u.x, u.y, u.r + 1.7)) { // расталкивание соседей
      if (o === u) continue;
      const dx = u.x - o.x, dy = u.y - o.y, R = (u.r + o.r) * (o.kind === 'worker' && u.kind === 'worker' ? 0.62 : 1.02), d2 = dx * dx + dy * dy;
      if (d2 >= R * R) continue;
      const d = Math.sqrt(d2) || 0.01, k = ((R - d) / R) * (o.st.mass / (o.st.mass + st.mass)) * 9;
      sx += (dx / d) * k; sy += (dy / d) * k;
      if (d2 < 0.0004) { sx += (u.id % 3) - 1; sy += (u.id % 5) - 2; }
    }
    const want = Math.hypot(tx, ty);
    if (!braking && want > 0.05) { // машина едет туда, куда смотрит: тяжёлые разворачиваются медленнее
      const dir = Math.atan2(ty, tx), off = Math.abs(angDiff(dir, u.heading));
      u.heading = turnTo(u.heading, dir, st.turn * TICK);
      const ns = Math.min(want * (off > 1.2 ? 0.25 : off > 0.5 ? 0.65 : 1) * slow, Math.hypot(u.vx, u.vy) + st.accel * TICK);
      u.vx = (Math.cos(dir) * 0.55 + Math.cos(u.heading) * 0.45) * ns; u.vy = (Math.sin(dir) * 0.55 + Math.sin(u.heading) * 0.45) * ns;
    }
    u.moving = Math.hypot(u.vx, u.vy) > 0.25;
    let nx = u.x + (u.vx + sx) * TICK, ny = u.y + (u.vy + sy) * TICK;
    for (const b of this.buildings) {
      const dx = nx - b.x, dy = ny - b.y, R = b.r + u.r * 0.7;
      if (dx * dx + dy * dy < R * R) { const d = Math.hypot(dx, dy) || 0.1; nx = b.x + (dx / d) * R; ny = b.y + (dy / d) * R; }
    }
    const need = u.r * 0.72;
    if (g.clearAt(nx, ny) < need) {
      if (g.clearAt(nx, u.y) >= need) ny = u.y;
      else if (g.clearAt(u.x, ny) >= need) nx = u.x;
      else if (g.clearAt(u.x, u.y) < need) { const p = g.nearestFree(u.x, u.y, need + 0.1), d = Math.hypot(p.x - u.x, p.y - u.y) || 1, k = Math.min(d, 0.12) / d; nx = u.x + (p.x - u.x) * k; ny = u.y + (p.y - u.y) * k; }
      else { nx = u.x; ny = u.y; }
    }
    u.x = Math.max(0.6, Math.min(W - 0.6, nx)); u.y = Math.max(0.6, Math.min(H - 0.6, ny));
  }

  // ───────────────────────── Огонь ─────────────────────────

  private turret(b: Building): void {
    const S = this.sides[b.side], foe = 1 - b.side, arc = b.type === 'artillery';
    b.cd -= TICK * Math.max(0.4, S.ratio);
    const reach = (o: Unit | Building): number => {
      const d = Math.hypot(o.x - b.x, o.y - b.y) - (isBuilding(o) ? o.r : 0);
      return d <= b.def.range && (!arc || d > 8) && this.sees(b.side, o.x, o.y) && (arc || this.map.grid.los(b.x, b.y, o.x, o.y)) ? d : 1e9;
    };
    let e = b.tgt ? this.byId.get(b.tgt) : undefined;
    if (e && (e.dead || reach(e) > 1e8)) { e = undefined; b.tgt = 0; }
    if (!e && this.tick % 5 === b.id % 5) {
      let bs = 1e8;
      for (const o of this.near(b.x, b.y, b.def.range)) if (o.side === foe) { const v = reach(o) + (o.kind === 'worker' ? 6 : 0); if (v < bs) { bs = v; e = o; } }
      b.tgt = e?.id ?? 0;
    }
    if (!e) return;
    const dir = Math.atan2(e.y - b.y, e.x - b.x);
    b.aim = turnTo(b.aim, dir, 0.16);
    if (b.cd > 0 || Math.abs(angDiff(dir, b.aim)) > 0.2) return;
    b.cd = b.def.reload;
    this.fire(b.side, b.x, b.y, b.aim, b.r * 0.9, e, arc ? 'arc' : 'shell', b.def.dmg, 0.25, arc ? 2.8 : 0, arc ? 16 : 30, this.rng.chance(0.92), b.id);
  }
  private fire(side: Side, x: number, y: number, aim: number, muzzle: number, e: Unit | Building, kind: string, dmg: number, pierce: number, splash: number, speed: number, hit: boolean, src: number): void {
    const mx = x + Math.cos(aim) * muzzle, my = y + Math.sin(aim) * muzzle;
    let tx = e.x, ty = e.y;
    const d = Math.hypot(tx - mx, ty - my);
    if (kind === 'arc') { // артиллерия бьёт по месту с упреждением, быстрые цели успевают уйти
      const tm = (d / speed) * 0.6;
      if (!isBuilding(e)) { tx += e.vx * tm; ty += e.vy * tm; }
      tx += this.rng.range(-0.9, 0.9); ty += this.rng.range(-0.9, 0.9);
    } else if (!hit) { tx += this.rng.range(-1.8, 1.8); ty += this.rng.range(-1.8, 1.8); }
    else if (isBuilding(e)) { const k = (e.r * 0.7) / Math.max(1, d); tx -= (tx - mx) * k; ty -= (ty - my) * k; }
    this.events.push({ t: 'shot', kind, side, x: mx, y: my, tx, ty, src, hit });
    if (kind === 'beam' || kind === 'rail') {
      if (hit) this.damage(e, dmg, pierce, x, y, side, kind);
      this.events.push({ t: 'hit', kind, x: tx, y: ty, big: kind === 'rail', side });
      return;
    }
    this.projectiles.push({ id: this.nid++, side, kind, x: mx, y: my, sx: mx, sy: my, tx, ty, tgt: e.id, dmg, pierce, splash, t: 0, dur: Math.max(0.05, d / speed), hit, src });
  }
  private moveProjectiles(): void {
    let alive = 0;
    const list = this.projectiles;
    for (const p of list) {
      p.t += TICK;
      const e = this.byId.get(p.tgt), lock = p.kind !== 'arc' && p.hit && !!e && !e.dead;
      if (lock && !isBuilding(e!)) { p.tx = e!.x; p.ty = e!.y; }
      const k = Math.min(1, p.t / p.dur);
      p.x = p.sx + (p.tx - p.sx) * k; p.y = p.sy + (p.ty - p.sy) * k;
      if (k < 1) { list[alive++] = p; continue; }
      if (lock) this.damage(e!, p.dmg, p.pierce, p.sx, p.sy, p.side, p.kind);
      if (p.splash > 0) {
        for (const o of this.near(p.tx, p.ty, p.splash + 1.5)) {
          if (o.side === p.side || (lock && o.id === p.tgt)) continue;
          const d = Math.max(0, Math.hypot(o.x - p.tx, o.y - p.ty) - o.r * 0.6);
          if (d < p.splash) this.damage(o, p.dmg * (1 - (d / p.splash) * 0.6) * (p.kind === 'arc' ? 1 : 0.6), p.pierce, p.sx, p.sy, p.side, p.kind);
        }
        if (p.kind === 'arc') for (const b of this.buildings) if (b.side !== p.side && !b.dead && Math.hypot(b.x - p.tx, b.y - p.ty) < b.r + p.splash * 0.5) this.damage(b, p.dmg, p.pierce, p.sx, p.sy, p.side, p.kind);
      }
      this.events.push({ t: 'hit', kind: p.kind, x: p.tx, y: p.ty, big: p.splash > 1.3 || p.dmg > 60, side: p.side });
    }
    list.length = alive;
  }
  private damage(e: Unit | Building, dmg: number, pierce: number, sx: number, sy: number, by: Side, kind: string): void {
    if (e.dead) return;
    const S = this.sides[e.side];
    e.hitT = this.tick;
    if (isBuilding(e)) {
      e.hp -= damageAfterArmor(dmg, e.type === 'hq' ? 7 : 4, pierce);
      this.info(e.side, 'baseAttacked', 40, { a: e.type, x: e.x, y: e.y });
      if (e.hp > 0) return;
      e.dead = true;
      this.events.push({ t: 'collapse', x: e.x, y: e.y, side: e.side, type: e.type, size: e.r });
      this.info(e.side, 'buildLost', 0, { a: e.type, x: e.x, y: e.y });
      this.wrecks.push({ id: this.nid++, x: e.x, y: e.y, metal: e.def.metal * (e.done ? 0.25 : 0.12), side: e.side, size: e.r, t: this.time, heading: 0 });
      if (e.type === 'hq') this.winner = by;
      return;
    }
    const front = Math.abs(angDiff(Math.atan2(sy - e.y, sx - e.x), e.heading)) < 1.15;
    const armor = e.kind === 'worker' ? 0 : front ? e.st.armorFront : e.st.armorSide;
    if (front && e.st.reactive && (kind === 'shell' || kind === 'plasma' || kind === 'arc')) dmg *= 0.65;
    e.hp -= damageAfterArmor(dmg, armor, pierce);
    if (e.hp > 0) return;
    e.dead = true;
    this.events.push({ t: 'death', x: e.x, y: e.y, side: e.side, size: e.r, worker: e.kind === 'worker', heading: e.heading });
    const K = this.sides[by], wreck = { id: this.nid++, x: e.x, y: e.y, side: e.side, t: this.time, heading: e.heading };
    if (e.kind === 'worker') { S.stats.workersLost++; this.info(e.side, 'workerLost', 15, { x: e.x, y: e.y }); this.wrecks.push({ ...wreck, metal: 20, size: 0.7 }); return; }
    S.stats.lostTo[kind] = (S.stats.lostTo[kind] ?? 0) + 1; S.stats.losses++; S.stats.lostValue += e.st.value; K.stats.kills++; K.stats.killValue += e.st.value; K.contacts.delete(e.id);
    this.wrecks.push({ ...wreck, metal: e.st.metal * 0.32, size: e.r });
  }
  private sweep(): void {
    if (this.units.some((u) => u.dead)) { for (const u of this.units) if (u.dead) this.byId.delete(u.id); this.units = this.units.filter((u) => !u.dead); }
    if (this.buildings.some((b) => b.dead)) {
      for (const b of this.buildings) if (b.dead) { this.byId.delete(b.id); if (b.job) b.job.batch.started--; }
      this.buildings = this.buildings.filter((b) => !b.dead);
    }
    if (this.tick % 100 === 0) this.wrecks = this.wrecks.filter((w) => this.time - w.t < 130);
  }
  /** Контрольная сумма состояния: одинаковые seed и команды дают одинаковую партию. */
  hash(): number {
    let h = 2166136261 ^ this.tick;
    const mix = (v: number): void => { h = Math.imul(h ^ (Math.round(v * 1000) | 0), 16777619); };
    for (const u of this.units) { mix(u.id); mix(u.x); mix(u.y); mix(u.hp); }
    for (const b of this.buildings) { mix(b.id); mix(b.hp); mix(b.progress); }
    for (const s of this.sides) { mix(s.metal); mix(s.comps); mix(s.crystals); }
    return h >>> 0;
  }
}
export function roman(n: number): string {
  const t: [number, string][] = [[50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = '';
  for (const [v, r] of t) while (n >= v) { s += r; n -= v; }
  return s;
}
