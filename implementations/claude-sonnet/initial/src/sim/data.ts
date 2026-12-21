import type { PartDef, BuildingKind, Cost, SlotId, Design, ChassisClass, Lang } from './types.ts';

const c = (m: number, cc = 0, x = 0): Cost => ({ m, c: cc, x });

// ---------------------------------------------------------------- parts
export const PARTS: PartDef[] = [
  // chassis ------------------------------------------------------------
  { id: 'chassis_light', kind: 'chassis', tier: 1, cls: 'light', mass: 40, volume: 0, volumeCap: 11, maxMass: 130, hp: 80, radius: 0.9, moduleSlots: 1, mountClass: 1, traction: 1.0, speedCap: 4.6, vision: 24, swampMult: 0.5, buildTime: 3, cost: c(40) },
  { id: 'chassis_medium', kind: 'chassis', tier: 1, cls: 'medium', mass: 90, volume: 0, volumeCap: 17, maxMass: 250, hp: 170, radius: 1.25, moduleSlots: 1, mountClass: 2, traction: 1.35, speedCap: 3.6, vision: 20, swampMult: 0.5, buildTime: 5, cost: c(85, 10) },
  { id: 'chassis_heavy', kind: 'chassis', tier: 1, cls: 'heavy', mass: 170, volume: 0, volumeCap: 26, maxMass: 430, hp: 340, radius: 1.7, moduleSlots: 2, mountClass: 3, traction: 1.9, speedCap: 2.7, vision: 18, swampMult: 0.4, buildTime: 8, cost: c(150, 25, 20) },
  // drives -------------------------------------------------------------
  { id: 'drive_electric', kind: 'drive', tier: 1, mass: 8, volume: 2, draw: 20, thrust: 62, cost: c(12) },
  { id: 'drive_turbo', kind: 'drive', tier: 1, mass: 20, volume: 5, draw: 55, thrust: 135, cost: c(30, 16) },
  // power cores ---------------------------------------------------------
  { id: 'power_battery', kind: 'power', tier: 1, mass: 10, volume: 3, supply: 95, cost: c(10) },
  { id: 'power_reactor', kind: 'power', tier: 1, mass: 24, volume: 6, supply: 185, cost: c(28, 20) },
  // armour (used for front and body slots) -------------------------------
  { id: 'armor_none', kind: 'armor', tier: 1, mass: 0, volume: 0, armor: 0, cost: c(0) },
  { id: 'armor_light', kind: 'armor', tier: 1, mass: 8, volume: 0, armor: 12, cost: c(8) },
  { id: 'armor_composite', kind: 'armor', tier: 1, mass: 20, volume: 1, armor: 28, cost: c(18, 6) },
  { id: 'armor_heavy', kind: 'armor', tier: 1, mass: 40, volume: 2, armor: 48, cost: c(32, 8) },
  { id: 'armor_reactive', kind: 'armor', tier: 2, mass: 30, volume: 2, armor: 68, cost: c(40, 20, 15) },
  // weapons -------------------------------------------------------------
  { id: 'weapon_flamer', kind: 'weapon', tier: 1, mass: 14, volume: 3, draw: 25, wkind: 'melee', range: 6, damage: 6, cooldown: 0.2, pen: 0, heat: 1.8, mount: 1, projSpeed: 40, cost: c(16, 4) },
  { id: 'weapon_autocannon', kind: 'weapon', tier: 1, mass: 16, volume: 3, draw: 30, wkind: 'direct', range: 14, damage: 9, cooldown: 0.5, pen: 6, heat: 2.5, mount: 1, projSpeed: 30, cost: c(20, 6) },
  { id: 'weapon_cannon', kind: 'weapon', tier: 1, mass: 30, volume: 5, draw: 45, wkind: 'direct', range: 18, damage: 32, cooldown: 1.4, pen: 18, heat: 8, mount: 2, projSpeed: 28, cost: c(36, 16) },
  { id: 'weapon_longcannon', kind: 'weapon', tier: 1, mass: 46, volume: 7, draw: 60, wkind: 'direct', range: 27, damage: 58, cooldown: 2.4, pen: 30, heat: 12, mount: 3, stationary: true, projSpeed: 36, cost: c(58, 30) },
  { id: 'weapon_mortar', kind: 'weapon', tier: 1, mass: 38, volume: 6, draw: 40, wkind: 'indirect', range: 30, minRange: 8, damage: 46, cooldown: 3.0, pen: 10, heat: 12, aoe: 2.6, mount: 2, stationary: true, projSpeed: 14, cost: c(50, 30) },
  { id: 'weapon_plasma', kind: 'weapon', tier: 2, mass: 34, volume: 5, draw: 110, wkind: 'direct', range: 19, damage: 42, cooldown: 1.0, pen: 40, heat: 10, mount: 2, projSpeed: 24, cost: c(50, 30, 15) },
  { id: 'weapon_railgun', kind: 'weapon', tier: 2, mass: 60, volume: 8, draw: 150, wkind: 'direct', range: 32, damage: 125, cooldown: 4.0, pen: 75, heat: 26, mount: 3, stationary: true, projSpeed: 80, cost: c(80, 45, 25) },
  // modules -------------------------------------------------------------
  { id: 'module_none', kind: 'module', tier: 1, mass: 0, volume: 0, cost: c(0) },
  { id: 'module_cooler', kind: 'module', tier: 1, mod: 'cooler', mass: 8, volume: 3, draw: 5, cost: c(12, 4) },
  { id: 'module_radar', kind: 'module', tier: 1, mod: 'radar', mass: 6, volume: 2, draw: 20, cost: c(16, 18) },
  { id: 'module_repair', kind: 'module', tier: 1, mod: 'repair', mass: 10, volume: 3, draw: 15, cost: c(20, 12) },
];

export const PART_BY_ID: Record<string, PartDef> = Object.fromEntries(PARTS.map(p => [p.id, p]));

export const SLOT_KIND: Record<SlotId, PartDef['kind']> = {
  chassis: 'chassis', drive: 'drive', power: 'power', armorFront: 'armor', armorBody: 'armor',
  weapon: 'weapon', module1: 'module', module2: 'module',
};

export function partsForSlot(slot: SlotId): PartDef[] {
  return PARTS.filter(p => p.kind === SLOT_KIND[slot]);
}

export const BODY_ARMOR_MASS_MULT = 1.4; // side/rear armour covers a larger area

// ---------------------------------------------------------------- default designs
export const DESIGN_SCOUT: Design = {
  chassis: 'chassis_light', drive: 'drive_electric', power: 'power_battery', armorFront: 'armor_light', armorBody: 'armor_none',
  weapon: 'weapon_autocannon', module1: 'module_none', module2: 'module_none',
};
export const DESIGN_TANK: Design = {
  chassis: 'chassis_medium', drive: 'drive_electric', power: 'power_battery', armorFront: 'armor_composite', armorBody: 'armor_light',
  weapon: 'weapon_cannon', module1: 'module_none', module2: 'module_none',
};
export const DESIGN_HARVESTER: Design = {
  chassis: 'chassis_light', drive: 'drive_electric', power: 'power_battery', armorFront: 'armor_none', armorBody: 'armor_none',
  weapon: 'weapon_flamer', module1: 'module_none', module2: 'module_none',
};

// ---------------------------------------------------------------- buildings
export interface BuildingDef {
  kind: BuildingKind; size: number; hp: number; cost: Cost; buildTime: number; // seconds of builder work
  power: number;        // kW supplied (+) or drawn (-)
  vision: number;
  tier: 1 | 2; forward?: boolean; pop?: number;
  tags?: string[];
}

export const BUILDINGS: Record<BuildingKind, BuildingDef> = {
  hq:         { kind: 'hq', size: 6, hp: 3000, cost: c(0), buildTime: 0, power: -20, vision: 24, tier: 1, pop: 30 },
  factory:    { kind: 'factory', size: 5, hp: 900, cost: c(300, 50), buildTime: 28, power: -60, vision: 18, tier: 1 },
  power:      { kind: 'power', size: 3, hp: 500, cost: c(150), buildTime: 16, power: 150, vision: 18, tier: 1, pop: 10 },
  fabricator: { kind: 'fabricator', size: 4, hp: 500, cost: c(160), buildTime: 16, power: -45, vision: 18, tier: 1 },
  turret:     { kind: 'turret', size: 2, hp: 450, cost: c(120, 30), buildTime: 14, power: -20, vision: 18, tier: 1 },
  dock:       { kind: 'dock', size: 3, hp: 450, cost: c(140, 20), buildTime: 14, power: -60, vision: 18, tier: 1 },
  radar:      { kind: 'radar', size: 2, hp: 350, cost: c(160, 40, 20), buildTime: 18, power: -40, vision: 40, tier: 1 },
  depot:      { kind: 'depot', size: 3, hp: 500, cost: c(180), buildTime: 18, power: -10, vision: 18, tier: 1, forward: true },
  lab:        { kind: 'lab', size: 4, hp: 600, cost: c(250, 80, 40), buildTime: 26, power: -50, vision: 18, tier: 2 },
  artillery:  { kind: 'artillery', size: 3, hp: 550, cost: c(220, 60, 30), buildTime: 22, power: -40, vision: 18, tier: 2 },
};

export const TURRET = { range: 15, dps: 35, shot: 7, cooldown: 0.2, pen: 8 };
export const ART_TURRET = { range: 28, minRange: 8, dmg: 50, cooldown: 3.0, aoe: 2.8, pen: 10 };
export const DOCK = { repairRate: 25, radius: 7 };
export const HQ_REPAIR = { rate: 14, radius: 9 };

export const BUILD_ORDER: BuildingKind[] = ['power', 'factory', 'fabricator', 'turret', 'dock', 'radar', 'depot', 'lab', 'artillery'];

// ---------------------------------------------------------------- harvester / economy constants
export const HARVESTER = {
  cost: c(50), buildTime: 6, speed: 3.6, hp: 120, radius: 0.9,
  cargoMetal: 70, cargoCrystal: 25, loadTime: 2.0, loadTimeCrystal: 4.0, unloadTime: 1.2,
  vision: 14, maxPerTeam: 10,
};
export const FABRICATOR = { metalPerComp: 2.5, rate: 3.0 }; // comps/s
export const POP_CAP_BASE = 0; // from hq + power plants
export const START = { metal: 700, comp: 120, crystal: 0, harvesters: 4 };
export const SCRAP_FRACTION = 0.4;
export const BUILD_MAX_PARALLEL = 2;
export const CANCEL_REFUND = 0.75;
export const AI_MIN_INTERVAL = 6; // seconds: same limit for every side (brief, section 10)

// ---------------------------------------------------------------- levels (section 11)
export interface LevelDef {
  id: number;
  name: Record<Lang, string>;
  blurb: Record<Lang, string>;
  income: number;
  chassis: ChassisClass[];
  garrison: number;
  hqMult: number;
  doctrine: 'standard' | 'defensive' | 'aggressive';
  unlockBuildings: BuildingKind[]; // cumulative handled by levelUnlocks()
  newMechanic: Record<Lang, string>;
  enemyTurrets: number;
  enemyArtillery: number;
  crystals: boolean;
  tier2Lab: boolean; // tier-2 parts require the lab
  terrain: 'groves' | 'corridors' | 'swamp' | 'thicket' | 'gorge' | 'fortress' | 'asym' | 'random' | 'flat';
  secondFactory?: boolean;
}

const L = (ru: string, en: string, it: string): Record<Lang, string> => ({ ru, en, it });

export const LEVELS: LevelDef[] = [
  { id: 1, name: L('Учебный полигон', 'Training Ground', 'Poligono di addestramento'), blurb: L('Пара рощ по краям карты. Противник использует только лёгкое шасси.', 'A pair of groves at the map edges. The enemy fields light chassis only.', 'Due boschetti ai bordi. Il nemico usa solo telai leggeri.'),
    income: 0.7, chassis: ['light'], garrison: 0, hqMult: 1, doctrine: 'standard', unlockBuildings: [], newMechanic: L('Разведка и туман войны', 'Scouting and fog of war', 'Esplorazione e nebbia di guerra'), enemyTurrets: 0, enemyArtillery: 0, crystals: false, tier2Lab: false, terrain: 'groves' },
  { id: 2, name: L('Перелесок', 'The Copse', 'Il boschetto'), blurb: L('Лес делит центр на три коридора. Противнику доступно среднее шасси.', 'Forest splits the centre into three corridors. The enemy gets medium chassis.', 'La foresta divide il centro in tre corridoi. Il nemico ha telai medi.'),
    income: 0.85, chassis: ['light', 'medium'], garrison: 0, hqMult: 1, doctrine: 'standard', unlockBuildings: ['turret'], newMechanic: L('Турель', 'Turret', 'Torretta'), enemyTurrets: 1, enemyArtillery: 0, crystals: false, tier2Lab: false, terrain: 'corridors' },
  { id: 3, name: L('Топи', 'The Marsh', 'Le paludi'), blurb: L('Топь в центре и лес. Топь замедляет технику.', 'Swamp in the centre plus forest. Swamp slows everything down.', 'Palude al centro e foresta. La palude rallenta i mezzi.'),
    income: 0.95, chassis: ['light', 'medium'], garrison: 0, hqMult: 1, doctrine: 'standard', unlockBuildings: ['dock'], newMechanic: L('Ремонтный док', 'Repair dock', 'Dock di riparazione'), enemyTurrets: 1, enemyArtillery: 0, crystals: false, tier2Lab: false, terrain: 'swamp' },
  { id: 4, name: L('Чаща', 'The Thicket', 'Il fitto'), blurb: L('Густой лес, кристаллы в центре. Противнику доступны все шасси.', 'Dense forest, crystals in the centre. The enemy has every chassis.', 'Foresta fitta, cristalli al centro. Il nemico ha ogni telaio.'),
    income: 1.0, chassis: ['light', 'medium', 'heavy'], garrison: 0, hqMult: 1, doctrine: 'standard', unlockBuildings: ['radar'], newMechanic: L('Радар и кристаллы', 'Radar and crystals', 'Radar e cristalli'), enemyTurrets: 2, enemyArtillery: 0, crystals: true, tier2Lab: false, terrain: 'thicket' },
  { id: 5, name: L('Ущелье', 'The Gorge', 'La gola'), blurb: L('Каменные гряды. База противника за лесной стеной с одними воротами.', 'Rock ridges. The enemy base sits behind a forest wall with a single gate.', 'Creste rocciose. La base nemica è dietro un muro di foresta con un solo varco.'),
    income: 1.1, chassis: ['light', 'medium', 'heavy'], garrison: 2, hqMult: 1, doctrine: 'defensive', unlockBuildings: ['depot'], newMechanic: L('Передовой пункт приёма', 'Forward depot', 'Deposito avanzato'), enemyTurrets: 2, enemyArtillery: 0, crystals: true, tier2Lab: false, terrain: 'gorge' },
  { id: 6, name: L('Крепость', 'The Fortress', 'La fortezza'), blurb: L('Лесная стена перед базой. Артиллерийская турель у штаба, штаб прочнее.', 'A forest wall before the base. Artillery turret at the HQ, tougher HQ.', 'Un muro di foresta davanti alla base. Torretta d\'artiglieria al quartier generale, QG più robusto.'),
    income: 1.05, chassis: ['light', 'medium', 'heavy'], garrison: 2, hqMult: 1.25, doctrine: 'defensive', unlockBuildings: ['lab'], newMechanic: L('Лаборатория: детали 2-го уровня', 'Lab: tier-2 parts', 'Laboratorio: parti di 2° livello'), enemyTurrets: 2, enemyArtillery: 1, crystals: true, tier2Lab: true, terrain: 'fortress' },
  { id: 7, name: L('Последний рубеж', 'Last Stand', 'Ultima linea'), blurb: L('Асимметричная карта, неудобная для игрока. Агрессивная доктрина.', 'An asymmetric map that favours the enemy. Aggressive doctrine.', 'Mappa asimmetrica a favore del nemico. Dottrina aggressiva.'),
    income: 1.15, chassis: ['light', 'medium', 'heavy'], garrison: 3, hqMult: 1.25, doctrine: 'aggressive', unlockBuildings: [], newMechanic: L('Асимметрия', 'Asymmetry', 'Asimmetria'), enemyTurrets: 3, enemyArtillery: 1, crystals: true, tier2Lab: true, terrain: 'asym' },
];

export function levelDef(level: number): LevelDef {
  if (level <= 7) return LEVELS[Math.max(1, level) - 1];
  const extra = level - 7; // endless mode
  const base = LEVELS[6];
  return {
    ...base, id: level,
    name: L(`Бесконечный ${extra}`, `Endless ${extra}`, `Infinito ${extra}`),
    blurb: L('Новая карта на каждом уровне. Доход противника растёт на 5% за уровень.', 'A new map every level. Enemy income grows 5% per level.', 'Nuova mappa a ogni livello. Il reddito nemico cresce del 5% a livello.'),
    income: 1.15 + 0.05 * extra, garrison: 3 + extra, secondFactory: extra >= 4,
    terrain: 'random', newMechanic: L('Бесконечный режим', 'Endless mode', 'Modalità infinita'),
    enemyTurrets: 3 + Math.floor(extra / 2), enemyArtillery: 1 + Math.floor(extra / 3),
  };
}

/** Cumulative buildings the player has unlocked at a campaign level. */
export function levelUnlocks(level: number): BuildingKind[] {
  const out: BuildingKind[] = ['hq', 'factory', 'power', 'fabricator'];
  for (let l = 1; l <= Math.min(level, 7); l++) for (const b of LEVELS[l - 1].unlockBuildings) if (!out.includes(b)) out.push(b);
  return out;
}

export const ALL_BUILDINGS: BuildingKind[] = ['hq', 'factory', 'power', 'fabricator', 'turret', 'dock', 'radar', 'depot', 'lab'];
