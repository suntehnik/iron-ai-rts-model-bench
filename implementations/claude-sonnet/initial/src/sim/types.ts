// Shared types for the deterministic simulation. No DOM here: the sim runs in node for headless tests.

export type Team = 0 | 1;
export type Lang = 'ru' | 'en' | 'it';

export const MAP_W = 100;
export const MAP_H = 60;
export const TICK_HZ = 20;
export const DT = 1 / TICK_HZ;

// ---------- resources ----------
export interface Cost { m: number; c: number; x: number } // metal, components, crystals
export const ZERO_COST: Cost = { m: 0, c: 0, x: 0 };

// ---------- parts & designs ----------
export type SlotId = 'chassis' | 'drive' | 'power' | 'armorFront' | 'armorBody' | 'weapon' | 'module1' | 'module2';
export const SLOT_IDS: SlotId[] = ['chassis', 'drive', 'power', 'armorFront', 'armorBody', 'weapon', 'module1', 'module2'];
export type ChassisClass = 'light' | 'medium' | 'heavy';
export type WeaponKind = 'melee' | 'direct' | 'indirect';
export type PartKind = 'chassis' | 'drive' | 'power' | 'armor' | 'weapon' | 'module';

export interface PartDef {
  id: string;
  kind: PartKind;
  tier: 1 | 2;
  mass: number;
  volume: number;
  cost: Cost;
  draw?: number; // kW drawn from the robot power core
  // chassis
  cls?: ChassisClass;
  hp?: number;
  radius?: number;
  maxMass?: number;
  volumeCap?: number;
  moduleSlots?: number;
  mountClass?: number; // heaviest weapon mount class supported (1..3)
  traction?: number;
  speedCap?: number;
  vision?: number;
  swampMult?: number;
  buildTime?: number;
  // drive
  thrust?: number;
  // power core
  supply?: number;
  // armor
  armor?: number;
  // weapon
  wkind?: WeaponKind;
  range?: number;
  minRange?: number;
  damage?: number;
  cooldown?: number;
  pen?: number;
  heat?: number;
  aoe?: number;
  projSpeed?: number;
  mount?: number; // weapon mount class (1..3)
  stationary?: boolean; // can only fire while standing still
  // module
  mod?: 'cooler' | 'radar' | 'repair';
}

export type Design = Record<SlotId, string>; // part id per slot ('none' for empty armor/module)

export interface DesignIssue { code: string; params?: Record<string, number | string> }

export interface DesignStats {
  valid: boolean;
  errors: DesignIssue[];
  warnings: DesignIssue[];
  cls: ChassisClass;
  mass: number;
  maxMass: number;
  volume: number;
  volumeCap: number;
  powerDraw: number;
  powerSupply: number;
  hp: number;
  armorFront: number;
  armorBody: number;
  speed: number;
  vision: number;
  range: number;
  minRange: number;
  dps: number;
  pen: number;
  damage: number;
  heatRate: number; // heat generated per second while firing
  cooling: number;
  cost: Cost;
  buildTime: number;
  radius: number;
  wkind: WeaponKind;
  stationary: boolean;
  swampMult: number;
  roles: string[]; // 'tank' | 'ranged' | 'fast' | 'melee' | 'artillery' ...
  weight: number; // approx combat value (for AI)
}

// ---------- map ----------
export const T_GROUND = 0, T_FOREST = 1, T_ROCK = 2, T_SWAMP = 3;
export type TerrainId = 0 | 1 | 2 | 3;

export interface Pad {
  id: number;
  x: number; y: number; // center (cells)
  zone: 'base' | 'forward';
  side: 'base' | 'north' | 'south' | 'mid';
  owner: Team | -1; // -1 = neutral forward pad
}

export interface DepositSpec { x: number; y: number; type: 'metal' | 'crystal'; amount: number; safe: boolean }

export interface GameMap {
  w: number; h: number;
  seed: number;
  level: number;
  cells: Uint8Array;        // terrain per cell
  clearance: Float32Array;  // distance (cells) from cell centre to nearest blocking cell edge
  hq: [ { x: number; y: number }, { x: number; y: number } ];
  deposits: DepositSpec[];
  pads: Pad[];
  desc: Record<Lang, string>; // one-line map description for the agents
  arena: boolean;
}

// ---------- world entities ----------
export interface UnitStatsSnapshot extends DesignStats { }

export type GroupSel = 'all' | 'light' | 'medium' | 'heavy' | 'ranged' | 'melee' | 'artillery';
export type Stance = 'advance' | 'hold' | 'defend' | 'retreat' | 'raid';
export type RangePref = 'default' | 'close' | 'max';
export type TargetPref = 'nearest' | 'weakest' | 'ranged' | 'heavy' | 'harvesters' | 'buildings';
export type Formation = 'line' | 'column' | 'spread';

export interface Order {
  group: GroupSel;
  stance: Stance;
  range: RangePref;
  target: TargetPref;
  retreatHp: number; // 0..0.6 fraction
  formation: Formation;
}

export interface Unit {
  id: number;
  team: Team;
  kind: 'robot' | 'harvester';
  design: Design;
  designKey: string;
  stats: DesignStats;
  tpl: string; // template id it was built from ('h' for harvesters)
  x: number; y: number;
  facing: number; // radians in cell space (atan2(dy,dx))
  hp: number; maxHp: number;
  speed: number; // current effective cells/s (before terrain)
  moving: boolean;
  heat: number; overheated: boolean;
  cooldown: number;
  target: number; // enemy entity id or 0
  targetIsBuilding: boolean;
  retreating: boolean;
  born: number;
  // path following
  path: { x: number; y: number }[] | null;
  pathGoalX: number; pathGoalY: number;
  stuckT: number; lastX: number; lastY: number; stuckCheckT: number;
  // harvester state
  hstate: 'idle' | 'toDeposit' | 'loading' | 'toDrop' | 'unloading' | 'building' | 'fleeing';
  cargo: number; cargoType: 'metal' | 'crystal';
  depositId: number; dropId: number; buildId: number;
  timer: number;
  lastHitT: number; // sim time of last damage taken
  killedBy?: number;
  garrison: boolean;
  lat: number; // stable lateral formation offset -1..1
  wanderT: number;
}

export type BuildingKind =
  | 'hq' | 'factory' | 'power' | 'fabricator'
  | 'turret' | 'dock' | 'radar' | 'depot' | 'lab' | 'artillery';

export interface QueueItem {
  tpl: string; design: Design; stats: DesignStats; count: number; done: number; progress: number; paid: boolean;
}

export interface Building {
  id: number;
  team: Team;
  kind: BuildingKind;
  x: number; y: number; // centre
  size: number; // footprint edge length in cells
  hp: number; maxHp: number;
  built: boolean;
  progress: number; // 0..1 construction
  padId: number; // -1 for hq etc.
  builders: number[]; // harvester ids
  paused: boolean;
  cooldown: number;
  target: number;
  active: boolean; // currently consuming power (turret firing, dock repairing, factory producing)
  queue: QueueItem[]; // factory / hq (harvester) queue
  cost: Cost; // paid cost (for refund)
  born: number;
  lastHitT: number;
}

export interface Deposit {
  id: number;
  x: number; y: number;
  type: 'metal' | 'crystal';
  amount: number;
  scrap: boolean;
  safe: boolean;
}

export interface Projectile {
  id: number; team: Team;
  sx: number; sy: number; tx: number; ty: number;
  t: number; dur: number; // elapsed/duration
  dmg: number; pen: number; aoe: number; targetId: number; targetIsBuilding: boolean;
  from: number; kind: WeaponKind; weaponId: string;
  frontDirX: number; frontDirY: number;
}

export type FxEvent =
  | { k: 'shot'; t: number; x: number; y: number; tx: number; ty: number; team: Team; wkind: WeaponKind; weapon: string }
  | { k: 'hit'; t: number; x: number; y: number; big: boolean }
  | { k: 'boom'; t: number; x: number; y: number; size: number }
  | { k: 'spawn'; t: number; x: number; y: number; team: Team }
  | { k: 'repair'; t: number; x: number; y: number }
  | { k: 'built'; t: number; x: number; y: number };

export interface Template {
  id: string;
  name: string;
  design: Design;
  weight: number; // production mix weight
  enabled: boolean;
}

export interface Plan { orders: Order[] }

export interface TeamState {
  team: Team;
  metal: number; comp: number; crystal: number;
  templates: Template[];
  plan: Order[];            // per-group orders (later entries override earlier)
  autoProd: boolean;
  batchSize: number;
  costLimitPct: number | null; // engineer constraint: max cost increase vs. the template before change
  crystalReserve: number;
  compTarget: number;
  income: number;           // enemy income multiplier (1 for player)
  allowedChassis: ChassisClass[];
  unlockedBuildings: BuildingKind[];
  unlockedTier2: boolean;
  doctrine: string;
  harvesterTarget: number;
  waveGo: boolean;
  waveSize: number;
  stats: { produced: number; lost: number; kills: number; metalMined: number; crystalMined: number; spentMetal: number };
}

export interface Intel {
  // enemy memory for a team: what it has seen and when
  seen: Map<number, { cls: ChassisClass | 'harv'; roles: string[]; x: number; y: number; t: number; hp: number; weapon: string; wkind: WeaponKind | 'none'; dps: number }>;
  lastContact: number; // sim time of the last sighting, -1 never
  buildingsSeen: Map<number, { kind: BuildingKind; x: number; y: number; t: number; built: boolean }>;
}

export interface World {
  tick: number;
  time: number;
  seed: number;
  rng: number; // mutable rng state (mulberry32)
  map: GameMap;
  units: Unit[];
  buildings: Building[];
  deposits: Deposit[];
  projectiles: Projectile[];
  fx: FxEvent[];
  fxSeq: number; // total number of fx events ever pushed (renderer keeps a cursor)
  teams: [TeamState, TeamState];
  vis: [Uint8Array, Uint8Array]; // 0 unseen, 1 explored, 2 visible
  intel: [Intel, Intel];
  nextId: number;
  fog: boolean;
  spectator: boolean;
  winner: -1 | 0 | 1;
  level: number;
  navVersion: number;
  blocked: Uint8Array; // terrain + building footprints
  clear2: Float32Array; // clearance including buildings
  log: GameEvent[]; // significant events for agents/UI
  padUse: Record<number, number>; // pad id -> building id
  rally: [ { x: number; y: number }, { x: number; y: number } ];
  cache: Record<string, any>; // non-serialisable per-world caches (spatial hash, flow fields, AI state)
  stats: { shots: number; kills: [number, number] };
}

export interface GameEvent { t: number; code: string; team: Team | -1; params?: Record<string, number | string> }

// ---------- structured actions (the only thing LLM output can become) ----------
export type SiteSel = 'base' | 'forward' | 'north' | 'south';

export type EngineerAction =
  | { type: 'design.set'; template?: string; parts: Partial<Record<SlotId, string>> }
  | { type: 'design.cost_limit'; maxIncreasePct: number | null }
  | { type: 'template.select'; template: string }
  | { type: 'template.mix'; weights: Record<string, number> }
  | { type: 'batch.queue'; template?: string; count: number }
  | { type: 'production.auto'; enabled: boolean; batchSize?: number }
  | { type: 'build'; building: BuildingKind; site?: SiteSel }
  | { type: 'economy.crystal_reserve'; amount: number }
  | { type: 'economy.harvesters'; target: number }
  | { type: 'queue.cancel' };

export interface CommanderAction {
  type: 'plan.set' | 'plan.clear';
  group?: GroupSel;
  stance?: Stance;
  range?: RangePref;
  target?: TargetPref;
  retreatHp?: number;
  formation?: Formation;
}

export type AgentAction = EngineerAction | CommanderAction;

export interface ActionResult { ok: boolean; code: string; params?: Record<string, number | string>; action: AgentAction }
