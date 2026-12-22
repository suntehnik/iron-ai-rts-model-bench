// Campaign levels (brief §11). Level 0 is the flat arena of the first prototype (§8).
import type { ChassisId } from './parts.ts';
import type { BuildingType } from './types.ts';

export type MapStyle = 'flat' | 'groves' | 'lanes' | 'swamp' | 'thicket' | 'gorge' | 'fortress' | 'frontier' | 'random';
export type Doctrine = 'none' | 'defensive' | 'aggressive';

export interface Level {
  id: number;
  map: MapStyle;
  /** multiplier on metal the enemy miners deliver */
  enemyIncome: number;
  enemyChassis: ChassisId[];
  garrison: number;
  enemyHqMult: number;
  enemyArty: boolean;
  enemyFactories: 1 | 2;
  crystals: boolean;
  needLab: boolean;
  doctrine: Doctrine;
  /** buildings the player may order */
  buildable: BuildingType[];
  /** what this level introduces, for the start screen */
  unlock: string;
}

const ALL_CHASSIS: ChassisId[] = ['light', 'medium', 'heavy'];
const base: BuildingType[] = ['factory', 'power'];

function level(p: Partial<Level> & Pick<Level, 'id' | 'map' | 'buildable' | 'unlock'>): Level {
  return {
    enemyIncome: 1, enemyChassis: ALL_CHASSIS, garrison: 0, enemyHqMult: 1, enemyArty: false,
    enemyFactories: 1, crystals: false, needLab: false, doctrine: 'none', ...p,
  };
}

const L1: BuildingType[] = [...base];
const L2: BuildingType[] = [...L1, 'turret'];
const L3: BuildingType[] = [...L2, 'dock'];
const L4: BuildingType[] = [...L3, 'radar'];
const L5: BuildingType[] = [...L4, 'dropoff'];
const L6: BuildingType[] = [...L5, 'lab'];
const L7: BuildingType[] = [...L6, 'arty'];

export const ARENA: Level = level({ id: 0, map: 'flat', buildable: base, unlock: 'prototype' });

const FIXED: Level[] = [
  level({ id: 1, map: 'groves', buildable: L1, enemyIncome: 0.7, enemyChassis: ['light'], unlock: 'basics' }),
  level({ id: 2, map: 'lanes', buildable: L2, enemyIncome: 0.85, enemyChassis: ['light', 'medium'], unlock: 'turret' }),
  level({ id: 3, map: 'swamp', buildable: L3, enemyIncome: 0.95, enemyChassis: ['light', 'medium'], unlock: 'dock' }),
  level({ id: 4, map: 'thicket', buildable: L4, enemyIncome: 1, crystals: true, unlock: 'radar' }),
  level({ id: 5, map: 'gorge', buildable: L5, enemyIncome: 1.1, crystals: true, garrison: 2, doctrine: 'defensive', unlock: 'dropoff' }),
  level({ id: 6, map: 'fortress', buildable: L6, enemyIncome: 1.05, crystals: true, needLab: true, enemyArty: true, enemyHqMult: 1.25, doctrine: 'defensive', unlock: 'lab' }),
  level({ id: 7, map: 'frontier', buildable: L7, enemyIncome: 1.15, crystals: true, needLab: true, garrison: 3, enemyHqMult: 1.25, doctrine: 'aggressive', unlock: 'arty' }),
];

export const CAMPAIGN_LENGTH = FIXED.length;

export function getLevel(id: number): Level {
  if (id <= 0) return ARENA;
  if (id <= FIXED.length) return FIXED[id - 1];
  // endless mode
  const n = id - FIXED.length;
  return level({
    id,
    map: 'random',
    buildable: L7,
    enemyIncome: Math.round((1.15 + 0.05 * n) * 100) / 100,
    crystals: true,
    needLab: true,
    enemyArty: true,
    garrison: 3 + Math.floor(n / 2),
    enemyHqMult: 1.25,
    enemyFactories: n >= 4 ? 2 : 1,
    doctrine: n >= 4 ? 'defensive' : 'none',
    unlock: 'endless',
  });
}
