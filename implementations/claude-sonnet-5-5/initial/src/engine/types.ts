import type { BuildingId, Cost } from './catalog.ts';
import type { Design, DesignStats, Avail } from './design.ts';

export type Side = 0 | 1;
export type Stance = 'advance' | 'hold' | 'defend' | 'retreat' | 'raid';
export type RangeMode = 'long' | 'close' | 'auto';
export type Focus = 'nearest' | 'weakest' | 'strongest' | 'ranged' | 'workers' | 'buildings';
export type Objective = 'hq' | 'mines' | 'center';
export type Formation = 'tight' | 'spread' | 'screen';

export interface TacticRule {
  stance: Stance;
  range: RangeMode;
  focus: Focus;
  retreatHp: number; // доля 0..0.8, ниже которой робот уходит на ремонт
  objective: Objective;
  formation: Formation;
  escort: boolean; // охранять добытчиков и стройки
  waveSize: number; // размер волны перед атакой
}
export interface TacticPlan {
  rules: Record<string, Partial<TacticRule>>; // ключи: all | light | medium | heavy | melee | ranged | artillery | fast
  version: number;
}
export const DEFAULT_RULE: TacticRule = { stance: 'advance', range: 'auto', focus: 'nearest', retreatHp: 0.25, objective: 'hq', formation: 'screen', escort: true, waveSize: 5 };
export const TACTIC_GROUPS = ['all', 'light', 'medium', 'heavy', 'melee', 'ranged', 'artillery', 'fast'] as const;

export interface Unit {
  id: number;
  side: Side;
  kind: 'worker' | 'robot';
  design: Design | null;
  stats: DesignStats | null;
  designKey: string;
  x: number; y: number; px: number; py: number;
  face: number;
  hp: number; maxHp: number;
  radius: number;
  speed: number;
  nav: 'light' | 'medium' | 'heavy' | 'worker';
  vision: number;
  range: number; minRange: number; damage: number; cooldown: number; ap: number; vsBuilding: number; arc: boolean; splash: number; melee: boolean; needsStop: boolean; heatDuty: number;
  cd: number;
  target: number; // id цели, -1 нет
  targetIsBuilding: boolean;
  scanAt: number;
  tags: string[];
  // перемещение
  path: [number, number][] | null;
  pathGoal: [number, number];
  repathAt: number;
  stuck: number;
  lastX: number; lastY: number; lastCheck: number;
  stillT: number;
  moving: boolean;
  // состояние
  committed: boolean;
  retreating: boolean;
  garrison: boolean;
  lastHitT: number;
  lastHitX: number; lastHitY: number;
  born: number;
  // добытчик
  wstate: 'idle' | 'toMine' | 'mining' | 'toDrop' | 'toBuild' | 'building' | 'flee' | 'toScrap';
  cargo: number;
  cargoKind: 'metal' | 'crystal';
  depositId: number;
  scrapId: number;
  buildId: number;
  mineT: number;
  fleeUntil: number;
  swampSlow: number;
}

export interface Batch {
  id: number;
  design: Design;
  stats: DesignStats; // слепок на момент заказа (машины сохраняют оснащение)
  count: number;
  done: number;
  progress: number; // секунд в текущем юните
  paid: Cost;
  name: string;
}
export interface Building {
  id: number;
  side: Side;
  type: BuildingId;
  x: number; y: number;
  fp: number;
  hp: number; maxHp: number;
  done: boolean;
  progress: number; // 0..1 строительство
  padId: number;
  builders: number[];
  cd: number;
  paid: Cost;
  queue: Batch[]; // завод
  wq: number; // очередь добытчиков (штаб)
  wprog: number;
  active: boolean; // потребляет энергию в этом тике
  blocked: string; // причина простоя завода
  paused: boolean; // стройка на паузе (рабочий отступил)
  lastHitT: number;
  scanAt: number;
  target: number;
  freeWorkerT: number;
}
export interface Scrap { id: number; x: number; y: number; amount: number; born: number }

export interface SideState {
  side: Side;
  metal: number; comp: number; crystal: number;
  powerSupply: number; powerDemand: number; powerEff: number;
  pop: number; popCap: number;
  compReserve: number; crystalReserve: number;
  plan: TacticPlan;
  avail: Avail;
  incomeMult: number;
  income: number; // металл/с, скользящее
  incomeAcc: number;
  stats: { kills: number; losses: number; mined: number; crystals: number; spent: number; built: number; produced: number };
  hqHpMult: number;
  controller: 'human' | 'rule' | 'llm';
  workerTarget: number;
}

export type GameEvent =
  | { t: 'shot'; x: number; y: number; tx: number; ty: number; weapon: string; side: Side; arc: boolean }
  | { t: 'hit'; x: number; y: number; big: boolean }
  | { t: 'boom'; x: number; y: number; r: number }
  | { t: 'death'; x: number; y: number; kind: string; side: Side }
  | { t: 'spawn'; x: number; y: number; side: Side }
  | { t: 'built'; id: number; type: BuildingId; side: Side }
  | { t: 'msg'; code: string; side: Side; params?: Record<string, number | string> };
