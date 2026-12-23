/** Уровни кампании (раздел 11 брифа) и модификаторы противника. */
import type { BuildingId, ChassisId } from './catalog.ts';
import type { MapProfile } from './map.ts';
import { Rng } from './rng.ts';

export type Doctrine = 'standard' | 'defensive' | 'aggressive';
export interface LevelDef {
  id: number; // 0 — испытательная арена
  name: Record<'ru' | 'en' | 'it', string>;
  profile: Omit<MapProfile, 'seed' | 'level' | 'name'>;
  enemyChassis: ChassisId[];
  enemyIncome: number;
  garrison: number;
  hqHp: number;
  doctrine: Doctrine;
  enemyTurrets: number;
  enemyArty: number;
  secondFactory: boolean;
  buildings: BuildingId[]; // доступно игроку (из панели)
  newBuilding?: BuildingId; // что игрок получает на этом уровне
  crystals: boolean;
  labRequired: boolean;
  tier2Enemy: boolean;
  grace: number; // секунд, в течение которых враг только обороняется и копит силы (игроку нужно время на первые команды)
}

const P = (o: Partial<MapProfile>): LevelDef['profile'] => ({ forest: 'none', swamp: false, rocks: false, crystals: false, wall: 'none', asym: 0, ...o });
const B1: BuildingId[] = ['plant', 'factory'];

export const LEVELS: LevelDef[] = [
  { id: 0, name: { ru: 'Испытательная арена', en: 'Test arena', it: 'Arena di prova' }, profile: P({}), enemyChassis: ['light', 'medium', 'heavy'], enemyIncome: 1, garrison: 0, hqHp: 1, doctrine: 'standard', enemyTurrets: 0, enemyArty: 0, secondFactory: false, buildings: B1, crystals: false, labRequired: false, tier2Enemy: false, grace: 0 },
  { id: 1, name: { ru: 'Учебный полигон', en: 'Training Grounds', it: 'Campo di addestramento' }, profile: P({ forest: 'edges' }), enemyChassis: ['light'], enemyIncome: 0.7, garrison: 0, hqHp: 1, doctrine: 'standard', enemyTurrets: 0, enemyArty: 0, secondFactory: false, buildings: B1, crystals: false, labRequired: false, tier2Enemy: false, grace: 150 },
  { id: 2, name: { ru: 'Перелесок', en: 'The Copse', it: 'Il boschetto' }, profile: P({ forest: 'corridors' }), enemyChassis: ['light', 'medium'], enemyIncome: 0.85, garrison: 0, hqHp: 1, doctrine: 'standard', enemyTurrets: 0, enemyArty: 0, secondFactory: false, buildings: [...B1, 'turret'], newBuilding: 'turret', crystals: false, labRequired: false, tier2Enemy: false, grace: 120 },
  { id: 3, name: { ru: 'Топи', en: 'The Marsh', it: 'Le paludi' }, profile: P({ forest: 'sparse', swamp: true }), enemyChassis: ['light', 'medium'], enemyIncome: 0.95, garrison: 0, hqHp: 1, doctrine: 'standard', enemyTurrets: 1, enemyArty: 0, secondFactory: false, buildings: [...B1, 'turret', 'dock'], newBuilding: 'dock', crystals: false, labRequired: false, tier2Enemy: false, grace: 110 },
  { id: 4, name: { ru: 'Чаща', en: 'The Thicket', it: 'Il fitto bosco' }, profile: P({ forest: 'dense', crystals: true }), enemyChassis: ['light', 'medium', 'heavy'], enemyIncome: 1.0, garrison: 0, hqHp: 1, doctrine: 'standard', enemyTurrets: 1, enemyArty: 0, secondFactory: false, buildings: [...B1, 'turret', 'dock', 'radar'], newBuilding: 'radar', crystals: true, labRequired: false, tier2Enemy: true, grace: 100 },
  { id: 5, name: { ru: 'Ущелье', en: 'The Gorge', it: 'La gola' }, profile: P({ forest: 'sparse', rocks: true, crystals: true, wall: 'gate' }), enemyChassis: ['light', 'medium', 'heavy'], enemyIncome: 1.1, garrison: 2, hqHp: 1, doctrine: 'defensive', enemyTurrets: 2, enemyArty: 0, secondFactory: false, buildings: [...B1, 'turret', 'dock', 'radar', 'depot'], newBuilding: 'depot', crystals: true, labRequired: false, tier2Enemy: true, grace: 90 },
  { id: 6, name: { ru: 'Крепость', en: 'The Fortress', it: 'La fortezza' }, profile: P({ forest: 'sparse', rocks: true, crystals: true, wall: 'solid_gate_narrow' }), enemyChassis: ['light', 'medium', 'heavy'], enemyIncome: 1.05, garrison: 2, hqHp: 1.25, doctrine: 'defensive', enemyTurrets: 2, enemyArty: 1, secondFactory: false, buildings: [...B1, 'turret', 'dock', 'radar', 'depot', 'lab'], newBuilding: 'lab', crystals: true, labRequired: true, tier2Enemy: true, grace: 80 },
  { id: 7, name: { ru: 'Последний рубеж', en: 'Last Stand', it: 'Ultima linea' }, profile: P({ forest: 'dense', swamp: true, rocks: true, crystals: true, asym: 1 }), enemyChassis: ['light', 'medium', 'heavy'], enemyIncome: 1.15, garrison: 3, hqHp: 1.25, doctrine: 'aggressive', enemyTurrets: 2, enemyArty: 1, secondFactory: false, buildings: [...B1, 'turret', 'dock', 'radar', 'depot', 'lab'], crystals: true, labRequired: true, tier2Enemy: true, grace: 70 },
];

export const DOCTRINE_LINE: Record<Doctrine, Record<'ru' | 'en' | 'it', string>> = {
  standard: { ru: 'Доктрина генерала: сбалансированная.', en: 'General doctrine: balanced.', it: 'Dottrina del generale: equilibrata.' },
  defensive: { ru: 'Доктрина генерала: оборонительная, копит силы и держит базу.', en: 'General doctrine: defensive, builds up and holds the base.', it: 'Dottrina del generale: difensiva, accumula forze e tiene la base.' },
  aggressive: { ru: 'Доктрина генерала: агрессивная, малые волны и набеги на добытчиков.', en: 'General doctrine: aggressive, small waves and raids on miners.', it: 'Dottrina del generale: aggressiva, piccole ondate e incursioni sui minatori.' },
};

export function levelDef(n: number, seed = 1): LevelDef {
  if (n < LEVELS.length) return LEVELS[n];
  // бесконечный режим: новая карта на каждом уровне, доход +5% за уровень, растущий гарнизон
  const k = n - 7;
  const r = new Rng(n * 4099 + seed);
  const forest = r.pick(['dense', 'corridors', 'sparse'] as const);
  const base = LEVELS[7];
  return {
    ...base,
    id: n,
    name: { ru: `Бесконечный режим ${k}`, en: `Endless ${k}`, it: `Infinito ${k}` },
    profile: P({ forest, swamp: r.next() < 0.6, rocks: r.next() < 0.6, crystals: true, wall: r.next() < 0.4 ? 'gate' : 'none', asym: r.next() < 0.5 ? 1 : 0 }),
    enemyIncome: +(1.15 + 0.05 * k).toFixed(2),
    garrison: 3 + k,
    enemyTurrets: Math.min(5, 2 + Math.floor(k / 2)),
    enemyArty: Math.min(3, 1 + Math.floor(k / 3)),
    secondFactory: k >= 4,
    newBuilding: undefined,
    grace: 60,
  };
}

export const MAX_STATIC_LEVEL = 7;
