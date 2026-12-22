import type { Design, Stats } from './design.ts';
import type { FlowField, Point } from './nav.ts';
import type { Grid } from './grid.ts';
import type { Rng } from './rng.ts';
import type { ArmorId, ChassisId, WeaponId } from './parts.ts';

export type Side = 0 | 1;
export type SlotId = 'A' | 'B' | 'C';
export const SLOTS: SlotId[] = ['A', 'B', 'C'];

export type BuildingType =
  | 'hq' | 'factory' | 'power' | 'turret' | 'dock' | 'radar' | 'dropoff' | 'lab' | 'arty';

export type Stance = 'advance' | 'hold' | 'defend' | 'retreat';
export type Route = 'center' | 'north' | 'south' | 'split';
export type Formation = 'line' | 'wedge' | 'column' | 'loose';
export type RangePolicy = 'auto' | 'kite' | 'close';
export type Focus = 'nearest' | 'weakest' | 'heavy' | 'light' | 'ranged' | 'miners' | 'buildings';

export interface Tactic {
  stance: Stance;
  route: Route;
  formation: Formation;
  range: RangePolicy;
  focus: Focus;
  /** fall back for repairs below this share of hp; 0 disables */
  retreatHp: number;
  /** combat robots answer calls from attacked miners and builders */
  escort: boolean;
  /** robots wait at the rally point until this many supply have gathered */
  waveSize: number;
}

export interface Unit {
  kind: 'unit';
  id: number;
  side: Side;
  role: 'combat' | 'miner';
  slot: SlotId | null;
  design: Design | null;
  stats: Stats;
  x: number;
  y: number;
  /** previous tick position, for render interpolation */
  px: number;
  py: number;
  heading: number;
  aim: number;
  hp: number;
  vel: number;
  cooldown: number;
  deployed: number;
  targetId: number;
  lastHit: number;
  lastShot: number;
  lastAttacker: number;
  // orders
  released: boolean;
  offset: { x: number; y: number };
  /** speed cap while marching in formation */
  waveSpeed: number;
  lane: 0 | 1 | 2;
  leg: number;
  retreating: boolean;
  garrison: boolean;
  path: Point[] | null;
  pathGoal: Point | null;
  pathRev: number;
  stuck: number;
  // miner state
  cargo: number;
  cargoKind: 'metal' | 'crystals';
  mineTimer: number;
  task: 'idle' | 'toDeposit' | 'mining' | 'toBase' | 'toWreck' | 'toSite' | 'building' | 'flee';
  taskId: number;
  fleeUntil: number;
}

export interface Building {
  kind: 'building';
  id: number;
  side: Side;
  type: BuildingType;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 0..1, 1 = finished */
  progress: number;
  /** seconds of work needed */
  buildSec: number;
  workersWanted: 1 | 2;
  builders: number[];
  paid: { metal: number; comp: number; crystals: number };
  padId: number;
  cooldown: number;
  aim: number;
  targetId: number;
  lastHit: number;
  lastShot: number;
  repairing: boolean;
}

export interface Projectile {
  side: Side;
  weapon: WeaponId | 'turret' | 'arty';
  x: number;
  y: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  targetId: number;
  t: number;
  dur: number;
  damage: number;
  pierce: number;
  splash: number;
  explosive: boolean;
  indirect: boolean;
  sourceId: number;
}

export interface Wreck {
  id: number;
  x: number;
  y: number;
  metal: number;
  expires: number;
  chassis: ChassisId;
  side: Side;
}

export interface Deposit {
  id: number;
  x: number;
  y: number;
  kind: 'metal' | 'crystals';
  amount: number;
  max: number;
}

export interface Pad {
  id: number;
  /** -1: a forward pad either side may use */
  side: Side | -1;
  x: number;
  y: number;
  place: 'base' | 'forward';
  /** building occupying the pad, 0 = free */
  buildingId: number;
}

export interface BatchEntry {
  slot: SlotId;
  count: number;
}

export interface Factory {
  buildingId: number;
  /** design snapshot: changes apply to the next batch only */
  batch: { slot: SlotId; design: Design; size: number; done: number; started: number } | null;
  progress: number;
  unitPaid: boolean;
  planIndex: number;
  blocked: 'none' | 'resources' | 'supply' | 'invalid';
}

export interface SeenDesign {
  design: Design;
  key: string;
  /** most machines of this model in view at once since the last contact */
  count: number;
  lastSeen: number;
}

export interface SideState {
  metal: number;
  comp: number;
  crystals: number;
  powerSupply: number;
  powerDemand: number;
  /** 0..1, how much of the demand is met */
  powerRatio: number;
  supplyUsed: number;
  supplyCap: number;
  designs: Partial<Record<SlotId, Design>>;
  activeSlot: SlotId;
  plan: BatchEntry[];
  batchSize: number;
  productionPaused: boolean;
  factories: Factory[];
  minerTarget: number;
  minerProgress: number;
  compTarget: number;
  crystalReserve: number;
  tactics: Tactic;
  slotTactics: Partial<Record<SlotId, Partial<Tactic>>>;
  incomeMult: number;
  allowedChassis: ChassisId[];
  visible: Uint8Array;
  explored: Uint8Array;
  intel: Map<string, SeenDesign>;
  /** exact enemy information, only with a radar tower */
  radarIntel: { army: number; building: Design | null } | null;
  stats: SideStats;
  alerts: { minersAttacked: number; baseAttacked: number; x: number; y: number };
}

export interface SideStats {
  produced: number;
  lost: number;
  kills: number;
  minersLost: number;
  metalMined: number;
  metalSalvaged: number;
  damageDealt: number;
  damageTaken: number;
  /** damage taken by enemy weapon, used to explain defeats */
  takenBy: Partial<Record<string, number>>;
  dealtBy: Partial<Record<string, number>>;
  deflected: number;
}

export type GameEvent =
  | { type: 'shot'; x: number; y: number; side: Side; weapon: string; h: number }
  | { type: 'hit'; x: number; y: number; side: Side; weapon: string; splash: number; armorArc: 'front' | 'side' | 'rear'; blocked: number }
  | { type: 'death'; x: number; y: number; side: Side; big: boolean }
  | { type: 'buildingDown'; x: number; y: number; side: Side; building: BuildingType }
  | { type: 'built'; x: number; y: number; side: Side; building: BuildingType }
  | { type: 'spawn'; x: number; y: number; side: Side }
  | { type: 'deliver'; x: number; y: number; side: Side; kind: 'metal' | 'crystals' };

export type NoticeCode =
  | 'batchLaunched' | 'batchStarted' | 'newModel' | 'minersAttacked' | 'baseAttacked' | 'buildingDone'
  | 'buildingLost' | 'powerLow' | 'noResources' | 'freeMiner' | 'firstContact' | 'armorBlocks' | 'depositEmpty';

export interface Notice {
  t: number;
  side: Side;
  code: NoticeCode;
  data?: Record<string, string | number>;
}

export interface World {
  time: number;
  tick: number;
  rng: Rng;
  seed: number;
  grid: Grid;
  levelId: number;
  crystalsOn: boolean;
  tier2On: boolean;
  needLab: boolean;
  fogOn: boolean;
  nextId: number;
  units: Unit[];
  buildings: Building[];
  projectiles: Projectile[];
  wrecks: Wreck[];
  deposits: Deposit[];
  pads: Pad[];
  sides: [SideState, SideState];
  winner: Side | -1;
  events: GameEvent[];
  notices: Notice[];
  byId: Map<number, Unit | Building>;
  flows: Map<string, { rev: number; field: FlowField }>;
  hqHpMult: [number, number];
}

export type ArmorArc = 'front' | 'side' | 'rear';
export type { Design, Stats, ArmorId };
