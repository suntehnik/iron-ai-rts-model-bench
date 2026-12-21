/** Campaign level definitions (brief section 11). */
import type { ChassisId } from './catalog';
import type { BuildingType } from './actions';

export interface LevelDef {
  id: number;
  nameKey: string;
  seed: number;
  terrain: 'flat' | 'groves' | 'corridors' | 'swamp' | 'dense' | 'gorge' | 'fortress' | 'asym';
  enemyIncome: number;
  enemyChassis: ChassisId[];
  garrison: number;
  hqHpMul: number;
  doctrine: 'none' | 'defensive' | 'aggressive';
  crystals: boolean;
  enemyArtillery: boolean;
  tier2NeedsLab: boolean;
  enemySecondFactory: boolean;
  playerBuildings: BuildingType[]; // unlocked construction options
  enemyBuildings: BuildingType[];
}

const BASE_PLAYER: BuildingType[] = ['factory', 'power'];

export const LEVELS: LevelDef[] = [
  { id: 0, nameKey: 'level0', seed: 1000, terrain: 'flat', enemyIncome: 1, enemyChassis: ['light', 'medium', 'heavy'], garrison: 0, hqHpMul: 1, doctrine: 'none', crystals: false, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER], enemyBuildings: [...BASE_PLAYER] },
  { id: 1, nameKey: 'level1', seed: 1101, terrain: 'groves', enemyIncome: 0.7, enemyChassis: ['light'], garrison: 0, hqHpMul: 1, doctrine: 'none', crystals: false, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER], enemyBuildings: [...BASE_PLAYER] },
  { id: 2, nameKey: 'level2', seed: 1202, terrain: 'corridors', enemyIncome: 0.85, enemyChassis: ['light', 'medium'], garrison: 0, hqHpMul: 1, doctrine: 'none', crystals: false, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, 'turret'], enemyBuildings: [...BASE_PLAYER, 'turret'] },
  { id: 3, nameKey: 'level3', seed: 1303, terrain: 'swamp', enemyIncome: 0.95, enemyChassis: ['light', 'medium'], garrison: 0, hqHpMul: 1, doctrine: 'none', crystals: false, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, 'turret', 'dock'], enemyBuildings: [...BASE_PLAYER, 'turret', 'dock'] },
  { id: 4, nameKey: 'level4', seed: 1404, terrain: 'dense', enemyIncome: 1.0, enemyChassis: ['light', 'medium', 'heavy'], garrison: 0, hqHpMul: 1, doctrine: 'none', crystals: true, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, 'turret', 'dock', 'radar'], enemyBuildings: [...BASE_PLAYER, 'turret', 'dock', 'radar'] },
  { id: 5, nameKey: 'level5', seed: 1505, terrain: 'gorge', enemyIncome: 1.1, enemyChassis: ['light', 'medium', 'heavy'], garrison: 2, hqHpMul: 1, doctrine: 'defensive', crystals: true, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, 'turret', 'dock', 'radar', 'depot'], enemyBuildings: [...BASE_PLAYER, 'turret', 'dock', 'radar', 'depot'] },
  { id: 6, nameKey: 'level6', seed: 1606, terrain: 'fortress', enemyIncome: 1.05, enemyChassis: ['light', 'medium', 'heavy'], garrison: 0, hqHpMul: 1.25, doctrine: 'defensive', crystals: true, enemyArtillery: true, tier2NeedsLab: true, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, 'turret', 'dock', 'radar', 'depot', 'lab'], enemyBuildings: [...BASE_PLAYER, 'turret', 'dock', 'radar', 'depot', 'artillery'] },
  { id: 7, nameKey: 'level7', seed: 1707, terrain: 'asym', enemyIncome: 1.15, enemyChassis: ['light', 'medium', 'heavy'], garrison: 3, hqHpMul: 1.25, doctrine: 'aggressive', crystals: true, enemyArtillery: true, tier2NeedsLab: true, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, 'turret', 'dock', 'radar', 'depot', 'lab'], enemyBuildings: [...BASE_PLAYER, 'turret', 'dock', 'radar', 'depot', 'artillery'] },
];

export function endlessLevel(n: number): LevelDef {
  const k = n - 7; // endless index starting at 1 for level 8
  return {
    id: n, nameKey: 'levelN', seed: 1000 + n * 137, terrain: 'asym',
    enemyIncome: 1.15 * Math.pow(1.05, k),
    enemyChassis: ['light', 'medium', 'heavy'],
    garrison: 3 + Math.floor(k / 2), hqHpMul: 1.25, doctrine: 'aggressive',
    crystals: true, enemyArtillery: true, tier2NeedsLab: true,
    enemySecondFactory: k >= 4,
    playerBuildings: [...BASE_PLAYER, 'turret', 'dock', 'radar', 'depot', 'lab'],
    enemyBuildings: [...BASE_PLAYER, 'turret', 'dock', 'radar', 'depot', 'artillery'],
  };
}

export function getLevel(n: number): LevelDef {
  return n <= 7 ? LEVELS[n] : endlessLevel(n);
}
