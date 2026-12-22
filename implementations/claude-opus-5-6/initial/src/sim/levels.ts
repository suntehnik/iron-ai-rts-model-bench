import type { BuildingType } from './catalog.ts';
import type { Layout } from './mapgen.ts';

export type Doctrine = 'balanced' | 'defensive' | 'aggressive';
export interface LevelDef {
  n: number; layout: Layout; seed: number; crystals: boolean; labRequired: boolean;
  playerBuildings: BuildingType[]; enemyBuildings: BuildingType[]; enemyChassis: string[];
  income: number;           // множитель металла, который привозят добытчики противника
  garrison: number; hqMul: number; doctrine: Doctrine; enemyArtillery: boolean; enemySecondFactory: boolean;
  /** Насколько грамотен правиловый генерал противника: он реже и хуже подбирает контрмодели на учебных уровнях. */
  skill: number;
  unlock: BuildingType | 'crystals' | 'none';
}
const BASE: BuildingType[] = ['factory', 'power'];
const L = (n: number, p: Partial<LevelDef>): LevelDef => ({
  n, layout: 'groves', seed: 100 + n, crystals: n >= 4, labRequired: n >= 6, playerBuildings: BASE, enemyBuildings: BASE,
  enemyChassis: ['light', 'medium', 'heavy'], income: 1, garrison: 0, hqMul: 1, doctrine: 'balanced', enemyArtillery: false, enemySecondFactory: false, skill: 1, unlock: 'none', ...p,
});
const T2: BuildingType[] = [...BASE, 'turret'], T3: BuildingType[] = [...T2, 'dock'], T4: BuildingType[] = [...T3, 'radar'], T5: BuildingType[] = [...T4, 'relay'], T6: BuildingType[] = [...T5, 'lab'];

export const LEVELS: LevelDef[] = [
  L(1, { layout: 'groves', enemyChassis: ['light'], income: 0.7, skill: 0.3 }),
  L(2, { layout: 'lanes', enemyChassis: ['light', 'medium'], income: 0.85, playerBuildings: T2, enemyBuildings: T2, unlock: 'turret', skill: 0.55 }),
  L(3, { layout: 'swamp', enemyChassis: ['light', 'medium'], income: 0.95, playerBuildings: T3, enemyBuildings: T3, unlock: 'dock', skill: 0.95 }),
  L(4, { layout: 'thicket', income: 1, playerBuildings: T4, enemyBuildings: T4, unlock: 'radar', skill: 0.9 }),
  L(5, { layout: 'gorge', income: 1.1, garrison: 2, doctrine: 'defensive', playerBuildings: T5, enemyBuildings: T5, unlock: 'relay' }),
  L(6, { layout: 'fortress', income: 1.05, hqMul: 1.25, enemyArtillery: true, playerBuildings: T6, enemyBuildings: T6, unlock: 'lab' }),
  L(7, { layout: 'last', income: 1.15, garrison: 3, hqMul: 1.25, doctrine: 'aggressive', enemyArtillery: true, playerBuildings: T6, enemyBuildings: T6 }),
];
export function levelDef(n: number): LevelDef {
  if (n <= 7) return LEVELS[Math.max(1, n) - 1]!;
  const e = n - 7; // номер бесконечного уровня
  return L(n, {
    layout: 'endless', seed: 1000 + n * 37, income: Math.round((1.15 + 0.05 * e) * 100) / 100, garrison: 3 + Math.floor(e / 2), hqMul: 1.25,
    doctrine: (['balanced', 'aggressive', 'defensive'] as const)[e % 3]!, enemyArtillery: true, enemySecondFactory: e >= 4,
    playerBuildings: T6, enemyBuildings: T6,
  });
}
/** Первый прототип (раздел 8): ровная карта, металл, компоненты и энергия, без тумана и новых построек. */
export const PROTOTYPE: LevelDef = L(0, { layout: 'flat', seed: 1, enemyChassis: ['light', 'medium', 'heavy'], income: 0.8, skill: 0.5, crystals: false, labRequired: false });
