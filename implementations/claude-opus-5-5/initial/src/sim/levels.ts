import type { ChassisId } from './parts';

export type MapTemplate = 'flat' | 'groves' | 'corridors' | 'swamp' | 'thicket' | 'gorge' | 'fortress' | 'lastline' | 'random';
export type Doctrine = 'balanced' | 'defensive' | 'aggressive';
export type BuildingUnlock = 'turret' | 'dock' | 'radar' | 'depot' | 'lab' | 'artillery';

export interface LevelConfig {
  id: number;
  key: string; // i18n key for name
  template: MapTemplate;
  seed: number;
  fog: boolean;
  mirrored: boolean;
  enemyIncome: number;
  enemyChassis: ChassisId[];
  garrison: number;
  hqHpMul: number;
  doctrine: Doctrine;
  crystals: boolean;
  /** buildings available to the player in this level */
  unlocks: BuildingUnlock[];
  /** new mechanic shown on the level card (i18n key) */
  newMechanic: string;
  enemyArtillery: boolean;
  enemySecondFactory: boolean;
  tier2NeedsLab: boolean;
  enemyBuilds: BuildingUnlock[];
}

const base = {
  fog: true,
  mirrored: true,
  garrison: 0,
  hqHpMul: 1,
  doctrine: 'balanced' as Doctrine,
  crystals: false,
  enemyArtillery: false,
  enemySecondFactory: false,
  tier2NeedsLab: false,
};

/** Level 0 is the flat prototype arena (section 8) — no terrain, no fog. */
export function getLevel(id: number): LevelConfig {
  switch (id) {
    case 0:
      return { ...base, id, key: 'lvl0', template: 'flat', seed: 1001, fog: false, enemyIncome: 0.8, enemyChassis: ['light', 'medium', 'heavy'], unlocks: ['turret', 'dock'], newMechanic: 'mech0', tier2NeedsLab: false, enemyBuilds: [] };
    case 1:
      return { ...base, id, key: 'lvl1', template: 'groves', seed: 1101, enemyIncome: 0.7, enemyChassis: ['light'], unlocks: [], newMechanic: 'mech1', enemyBuilds: [] };
    case 2:
      return { ...base, id, key: 'lvl2', template: 'corridors', seed: 1202, enemyIncome: 0.85, enemyChassis: ['light', 'medium'], unlocks: ['turret'], newMechanic: 'mech2', enemyBuilds: ['turret'] };
    case 3:
      return { ...base, id, key: 'lvl3', template: 'swamp', seed: 1303, enemyIncome: 0.95, enemyChassis: ['light', 'medium'], unlocks: ['turret', 'dock'], newMechanic: 'mech3', enemyBuilds: ['turret', 'dock'] };
    case 4:
      return { ...base, id, key: 'lvl4', template: 'thicket', seed: 1404, enemyIncome: 1.0, enemyChassis: ['light', 'medium', 'heavy'], crystals: true, unlocks: ['turret', 'dock', 'radar'], newMechanic: 'mech4', enemyBuilds: ['turret', 'dock'] };
    case 5:
      return { ...base, id, key: 'lvl5', template: 'gorge', seed: 1505, mirrored: false, enemyIncome: 1.1, enemyChassis: ['light', 'medium', 'heavy'], crystals: true, garrison: 2, doctrine: 'defensive', unlocks: ['turret', 'dock', 'radar', 'depot'], newMechanic: 'mech5', enemyBuilds: ['turret', 'dock'] };
    case 6:
      return { ...base, id, key: 'lvl6', template: 'fortress', seed: 1606, mirrored: false, enemyIncome: 0.95, enemyChassis: ['light', 'medium', 'heavy'], crystals: true, hqHpMul: 1.0, enemyArtillery: true, tier2NeedsLab: true, unlocks: ['turret', 'dock', 'radar', 'depot', 'lab'], newMechanic: 'mech6', enemyBuilds: ['turret', 'dock', 'lab'] };
    case 7:
      return { ...base, id, key: 'lvl7', template: 'lastline', seed: 1707, mirrored: false, enemyIncome: 1.0, enemyChassis: ['light', 'medium', 'heavy'], crystals: true, garrison: 3, hqHpMul: 1.1, doctrine: 'aggressive', enemyArtillery: true, tier2NeedsLab: true, unlocks: ['turret', 'dock', 'radar', 'depot', 'lab'], newMechanic: 'mech7', enemyBuilds: ['turret', 'dock', 'lab'] };
    default: {
      const n = id - 7; // endless level index (1..)
      return {
        ...base,
        id,
        key: 'lvlEndless',
        template: 'random',
        seed: 2000 + id * 7919,
        mirrored: false,
        enemyIncome: 1.15 * Math.pow(1.05, n),
        enemyChassis: ['light', 'medium', 'heavy'],
        crystals: true,
        garrison: 3 + Math.floor(n / 2),
        hqHpMul: 1.25,
        doctrine: (['balanced', 'aggressive', 'defensive'] as Doctrine[])[n % 3],
        enemyArtillery: true,
        enemySecondFactory: n >= 4,
        tier2NeedsLab: true,
        unlocks: ['turret', 'dock', 'radar', 'depot', 'lab', 'artillery'],
        newMechanic: 'mechEndless',
        enemyBuilds: ['turret', 'dock', 'lab'],
      };
    }
  }
}

export const LAST_STORY_LEVEL = 7;
