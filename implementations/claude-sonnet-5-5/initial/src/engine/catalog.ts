/**
 * Каталог деталей и зданий. Единственный источник чисел для движка;
 * модель (LLM) выбирает только id отсюда и не назначает бонусов.
 * Единицы: масса — условные кг, мощность — кВт, объём — условные дм³, дистанции — клетки карты (1 клетка = 1 ед.).
 */
export type ChassisId = 'light' | 'medium' | 'heavy';
export type ArmorId = 'none' | 'plating' | 'frontal' | 'steel' | 'composite' | 'reactive';
export type WeaponId = 'saw' | 'blaster' | 'cannon' | 'mortar' | 'plasma' | 'railgun';
export type DriveId = 'motor' | 'turbo';
export type ModuleId = 'none' | 'cooler' | 'radar' | 'battery';
export type PartSlot = 'chassis' | 'armor' | 'weapon' | 'drive' | 'module';

export interface Cost {
  metal: number;
  comp: number;
  crystal: number;
}

export interface ChassisDef {
  id: ChassisId;
  mass: number;
  hp: number;
  volume: number;
  powerSource: number; // кВт источника питания робота
  cooling: number; // единиц тепла/с
  stability: number; // 1..3
  radius: number;
  speed: number; // клеток/с при эталонной тяговооружённости
  vision: number;
  pop: number;
  size: number; // множитель массы/объёма брони
  cost: Cost;
  tier: 1 | 2;
}
export interface ArmorDef {
  id: ArmorId;
  rating: number; // общая броня
  front: number; // добавка спереди (±70°)
  mass: number;
  volume: number;
  cost: Cost;
  tier: 1 | 2;
  explosive?: number; // доп. сопротивление взрывному (миномёт, ракеты)
}
export interface WeaponDef {
  id: WeaponId;
  range: number;
  minRange: number;
  damage: number; // за выстрел
  cooldown: number; // с
  ap: number; // бронебойность
  power: number;
  heat: number;
  mass: number;
  volume: number;
  stability: number; // требуемая устойчивость шасси
  cost: Cost;
  vsBuilding: number;
  arc: boolean; // навесной огонь (игнорирует лес, цель должен подсвечивать союзник)
  splash: number;
  melee: boolean;
  tier: 1 | 2;
  minLevel: number; // с какого уровня кампании доступно (1 для базовых)
}
export interface DriveDef {
  id: DriveId;
  thrust: number;
  mass: number;
  volume: number;
  power: number;
  cost: Cost;
}
export interface ModuleDef {
  id: ModuleId;
  mass: number;
  volume: number;
  power: number;
  cooling: number;
  batt: number;
  vision: number; // множитель обзора
  cost: Cost;
}

const c = (metal: number, comp = 0, crystal = 0): Cost => ({ metal, comp, crystal });

export const CHASSIS: Record<ChassisId, ChassisDef> = {
  light: { id: 'light', mass: 30, hp: 70, volume: 20, powerSource: 60, cooling: 6, stability: 1, radius: 0.7, speed: 7.5, vision: 24, pop: 1, size: 1, cost: c(35, 4), tier: 1 },
  medium: { id: 'medium', mass: 60, hp: 160, volume: 34, powerSource: 100, cooling: 10, stability: 2, radius: 1.0, speed: 6.2, vision: 20, pop: 2, size: 1.5, cost: c(75, 10), tier: 1 },
  heavy: { id: 'heavy', mass: 110, hp: 340, volume: 52, powerSource: 160, cooling: 16, stability: 3, radius: 1.4, speed: 5.2, vision: 18, pop: 4, size: 2.2, cost: c(130, 20, 20), tier: 1 },
};
export const ARMORS: Record<ArmorId, ArmorDef> = {
  none: { id: 'none', rating: 0, front: 0, mass: 0, volume: 0, cost: c(0), tier: 1 },
  plating: { id: 'plating', rating: 12, front: 0, mass: 6, volume: 3, cost: c(10), tier: 1 },
  frontal: { id: 'frontal', rating: 6, front: 48, mass: 11, volume: 5, cost: c(20, 4), tier: 1 },
  steel: { id: 'steel', rating: 28, front: 0, mass: 16, volume: 6, cost: c(22, 4), tier: 1 },
  composite: { id: 'composite', rating: 46, front: 0, mass: 28, volume: 10, cost: c(40, 12), tier: 1 },
  reactive: { id: 'reactive', rating: 56, front: 0, mass: 34, volume: 12, cost: c(55, 20, 10), tier: 2, explosive: 0.35 },
};
export const WEAPONS: Record<WeaponId, WeaponDef> = {
  saw: { id: 'saw', range: 1.6, minRange: 0, damage: 9, cooldown: 0.42, ap: 0, power: 14, heat: 4, mass: 9, volume: 6, stability: 1, cost: c(22, 2), vsBuilding: 1, arc: false, splash: 0, melee: true, tier: 1, minLevel: 1 },
  blaster: { id: 'blaster', range: 9, minRange: 0, damage: 6, cooldown: 0.36, ap: 0, power: 22, heat: 7, mass: 8, volume: 7, stability: 1, cost: c(28, 8), vsBuilding: 0.7, arc: false, splash: 0, melee: false, tier: 1, minLevel: 1 },
  cannon: { id: 'cannon', range: 17, minRange: 0, damage: 28, cooldown: 1.9, ap: 25, power: 34, heat: 10, mass: 22, volume: 15, stability: 2, cost: c(55, 18), vsBuilding: 1.2, arc: false, splash: 0, melee: false, tier: 1, minLevel: 1 },
  mortar: { id: 'mortar', range: 26, minRange: 8, damage: 30, cooldown: 2.8, ap: 5, power: 30, heat: 8, mass: 24, volume: 16, stability: 3, cost: c(70, 24), vsBuilding: 1.5, arc: true, splash: 2.5, melee: false, tier: 1, minLevel: 2 },
  plasma: { id: 'plasma', range: 11, minRange: 0, damage: 17, cooldown: 0.5, ap: 10, power: 55, heat: 24, mass: 20, volume: 14, stability: 2, cost: c(70, 30, 15), vsBuilding: 0.9, arc: false, splash: 0, melee: false, tier: 2, minLevel: 1 },
  railgun: { id: 'railgun', range: 24, minRange: 0, damage: 90, cooldown: 3.2, ap: 70, power: 75, heat: 18, mass: 30, volume: 18, stability: 3, cost: c(90, 40, 25), vsBuilding: 1, arc: false, splash: 0, melee: false, tier: 2, minLevel: 1 },
};
export const DRIVES: Record<DriveId, DriveDef> = {
  motor: { id: 'motor', thrust: 90, mass: 8, volume: 5, power: 18, cost: c(15) },
  turbo: { id: 'turbo', thrust: 160, mass: 14, volume: 9, power: 42, cost: c(30, 10) },
};
export const MODULES: Record<ModuleId, ModuleDef> = {
  none: { id: 'none', mass: 0, volume: 0, power: 0, cooling: 0, batt: 0, vision: 1, cost: c(0) },
  cooler: { id: 'cooler', mass: 5, volume: 5, power: 0, cooling: 14, batt: 0, vision: 1, cost: c(10, 4) },
  radar: { id: 'radar', mass: 4, volume: 4, power: 10, cooling: 0, batt: 0, vision: 1.3, cost: c(20, 10) },
  battery: { id: 'battery', mass: 8, volume: 6, power: 0, cooling: 0, batt: 40, vision: 1, cost: c(18, 6) },
};
export const PART_IDS = {
  chassis: Object.keys(CHASSIS) as ChassisId[],
  armor: Object.keys(ARMORS) as ArmorId[],
  weapon: Object.keys(WEAPONS) as WeaponId[],
  drive: Object.keys(DRIVES) as DriveId[],
  module: Object.keys(MODULES) as ModuleId[],
};

/* ───────── Здания ───────── */
export type BuildingId = 'hq' | 'plant' | 'factory' | 'works' | 'turret' | 'dock' | 'radar' | 'depot' | 'lab' | 'arty';
export interface BuildingDef {
  id: BuildingId;
  fp: number; // сторона основания (клетки)
  hp: number;
  cost: Cost;
  buildTime: number; // с одним рабочим
  power: number; // потребление, кВт (0 для источников)
  supply: number; // генерация, кВт
  pop: number; // прибавка к лимиту
  vision: number;
  range?: number;
  dps?: number;
  arc?: boolean;
  /** уровень кампании, с которого игроку доступна постройка */
  minLevel: number;
  /** на лидере-карте: доступно только после лаборатории и т.п. */
  tier: 1 | 2;
  forwardOnly?: boolean;
}
export const BUILDINGS: Record<BuildingId, BuildingDef> = {
  hq: { id: 'hq', fp: 5, hp: 3000, cost: c(0), buildTime: 1, power: 0, supply: 80, pop: 24, vision: 24, minLevel: 99, tier: 1 },
  plant: { id: 'plant', fp: 3, hp: 600, cost: c(100), buildTime: 15, power: 0, supply: 100, pop: 6, vision: 18, minLevel: 1, tier: 1 },
  factory: { id: 'factory', fp: 4, hp: 900, cost: c(300, 20), buildTime: 28, power: 60, supply: 0, pop: 0, vision: 18, minLevel: 1, tier: 1 },
  works: { id: 'works', fp: 3, hp: 500, cost: c(120), buildTime: 16, power: 40, supply: 0, pop: 0, vision: 18, minLevel: 99, tier: 1 },
  turret: { id: 'turret', fp: 2, hp: 450, cost: c(120, 30), buildTime: 14, power: 20, supply: 0, pop: 0, vision: 18, range: 15, dps: 35, minLevel: 2, tier: 1 },
  dock: { id: 'dock', fp: 3, hp: 500, cost: c(140, 20), buildTime: 16, power: 60, supply: 0, pop: 0, vision: 18, minLevel: 3, tier: 1 },
  radar: { id: 'radar', fp: 2, hp: 350, cost: c(160, 40, 20), buildTime: 18, power: 40, supply: 0, pop: 0, vision: 40, minLevel: 4, tier: 1 },
  depot: { id: 'depot', fp: 3, hp: 500, cost: c(180), buildTime: 18, power: 10, supply: 0, pop: 0, vision: 18, minLevel: 5, tier: 1, forwardOnly: true },
  lab: { id: 'lab', fp: 3, hp: 700, cost: c(250, 80, 40), buildTime: 30, power: 50, supply: 0, pop: 0, vision: 18, minLevel: 6, tier: 2 },
  arty: { id: 'arty', fp: 2, hp: 500, cost: c(220, 60, 30), buildTime: 22, power: 40, supply: 0, pop: 0, vision: 18, range: 28, dps: 30, arc: true, minLevel: 99, tier: 2 },
};
/** Какие здания игрок может заказывать из панели (HQ/цех — стартовые). */
export const PLAYER_BUILDABLE: BuildingId[] = ['plant', 'factory', 'turret', 'dock', 'radar', 'depot', 'lab'];

export const ECON = {
  workerCost: c(45),
  workerBuildTime: 6,
  workerHp: 60,
  workerSpeed: 7,
  carryMetal: 30,
  carryCrystal: 25,
  mineRateMetal: 12, // /с у месторождения
  mineRateCrystal: 6,
  baseWorkers: 4,
  startMetal: 600,
  startComp: 80,
  worksRate: 2.4, // компонентов в секунду
  worksMetalPerComp: 2,
  compReserveDefault: 120,
  scrapReturn: 0.4,
  swampMult: 0.5,
  swampMultHeavy: 0.4,
  forwardCostMult: 1.25,
  buildRefund: 0.75,
  twoBuilderSpeed: 1.6,
  maxConstruction: 2,
  minPowerEff: 0.35,
  hqRepair: 6,
  dockRepair: 25,
  armorK: 50,
  frontArc: (70 * Math.PI) / 180,
};

export function addCost(a: Cost, b: Cost, k = 1): Cost {
  return { metal: a.metal + b.metal * k, comp: a.comp + b.comp * k, crystal: a.crystal + b.crystal * k };
}
export const ZERO: Cost = { metal: 0, comp: 0, crystal: 0 };
