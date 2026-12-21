import type { BuildingType, LevelConfig } from '../types/game.ts';

const BASE_BUILDINGS: BuildingType[] = ['power_plant', 'factory'];

export function getLevelConfig(level: number): LevelConfig {
  const lv = Math.max(1, Math.floor(level));
  if (lv === 1) {
    return {
      level: 1,
      id: 'level-1',
      seed: 10101,
      mapStyle: 'training_ground',
      enemyIncomeMult: 0.7,
      enemyAllowedChassis: ['light'],
      enemyGarrisonCount: 0,
      enemyHqHpMult: 1.0,
      enemyHasArtilleryTurret: false,
      enemySecondFactory: false,
      enemyDoctrine: 'balanced',
      crystalsEnabled: false,
      labRequiredForT2: false,
      unlockedPlayerBuildings: [...BASE_BUILDINGS],
      asymmetric: false,
    };
  }
  if (lv === 2) {
    return {
      level: 2,
      id: 'level-2',
      seed: 20207,
      mapStyle: 'woodland',
      enemyIncomeMult: 0.85,
      enemyAllowedChassis: ['light', 'medium'],
      enemyGarrisonCount: 0,
      enemyHqHpMult: 1.0,
      enemyHasArtilleryTurret: false,
      enemySecondFactory: false,
      enemyDoctrine: 'balanced',
      crystalsEnabled: false,
      labRequiredForT2: false,
      unlockedPlayerBuildings: [...BASE_BUILDINGS, 'turret'],
      asymmetric: false,
    };
  }
  if (lv === 3) {
    return {
      level: 3,
      id: 'level-3',
      seed: 30313,
      mapStyle: 'marshes',
      enemyIncomeMult: 0.95,
      enemyAllowedChassis: ['light', 'medium'],
      enemyGarrisonCount: 0,
      enemyHqHpMult: 1.0,
      enemyHasArtilleryTurret: false,
      enemySecondFactory: false,
      enemyDoctrine: 'skirmish',
      crystalsEnabled: false,
      labRequiredForT2: false,
      unlockedPlayerBuildings: [...BASE_BUILDINGS, 'turret', 'repair_dock'],
      asymmetric: false,
    };
  }
  if (lv === 4) {
    return {
      level: 4,
      id: 'level-4',
      seed: 40423,
      mapStyle: 'thicket',
      enemyIncomeMult: 1.0,
      enemyAllowedChassis: ['light', 'medium', 'heavy'],
      enemyGarrisonCount: 0,
      enemyHqHpMult: 1.0,
      enemyHasArtilleryTurret: false,
      enemySecondFactory: false,
      enemyDoctrine: 'balanced',
      crystalsEnabled: true,
      labRequiredForT2: false,
      unlockedPlayerBuildings: [...BASE_BUILDINGS, 'turret', 'repair_dock', 'radar_tower'],
      asymmetric: false,
    };
  }
  if (lv === 5) {
    return {
      level: 5,
      id: 'level-5',
      seed: 50529,
      mapStyle: 'gorge',
      enemyIncomeMult: 1.1,
      enemyAllowedChassis: ['light', 'medium', 'heavy'],
      enemyGarrisonCount: 2,
      enemyHqHpMult: 1.0,
      enemyHasArtilleryTurret: false,
      enemySecondFactory: false,
      enemyDoctrine: 'defensive',
      crystalsEnabled: true,
      labRequiredForT2: false,
      unlockedPlayerBuildings: [
        ...BASE_BUILDINGS,
        'turret',
        'repair_dock',
        'radar_tower',
        'forward_dropoff',
      ],
      asymmetric: true,
    };
  }
  if (lv === 6) {
    return {
      level: 6,
      id: 'level-6',
      seed: 60637,
      mapStyle: 'fortress',
      enemyIncomeMult: 1.05,
      enemyAllowedChassis: ['light', 'medium', 'heavy'],
      enemyGarrisonCount: 2,
      enemyHqHpMult: 1.25,
      enemyHasArtilleryTurret: true,
      enemySecondFactory: false,
      enemyDoctrine: 'defensive',
      crystalsEnabled: true,
      labRequiredForT2: true,
      unlockedPlayerBuildings: [
        ...BASE_BUILDINGS,
        'turret',
        'repair_dock',
        'radar_tower',
        'forward_dropoff',
        'lab',
      ],
      asymmetric: true,
    };
  }
  if (lv === 7) {
    return {
      level: 7,
      id: 'level-7',
      seed: 70747,
      mapStyle: 'last_stand',
      enemyIncomeMult: 1.15,
      enemyAllowedChassis: ['light', 'medium', 'heavy'],
      enemyGarrisonCount: 3,
      enemyHqHpMult: 1.25,
      enemyHasArtilleryTurret: true,
      enemySecondFactory: false,
      enemyDoctrine: 'aggressive',
      crystalsEnabled: true,
      labRequiredForT2: true,
      unlockedPlayerBuildings: [
        ...BASE_BUILDINGS,
        'turret',
        'repair_dock',
        'radar_tower',
        'forward_dropoff',
        'lab',
        'artillery_turret',
      ],
      asymmetric: true,
    };
  }
  // Level 8+ Endless Mode
  const endlessIndex = lv - 7; // 1 for Lv8, 4 for Lv11
  return {
    level: lv,
    id: `level-${lv}`,
    seed: 80000 + lv * 1009,
    mapStyle: 'endless',
    enemyIncomeMult: Number((1.15 + endlessIndex * 0.05).toFixed(2)),
    enemyAllowedChassis: ['light', 'medium', 'heavy'],
    enemyGarrisonCount: Math.min(6, 3 + Math.floor(endlessIndex / 2)),
    enemyHqHpMult: Number((1.25 + endlessIndex * 0.05).toFixed(2)),
    enemyHasArtilleryTurret: true,
    enemySecondFactory: endlessIndex >= 4,
    enemyDoctrine: endlessIndex % 2 === 0 ? 'aggressive' : 'defensive',
    crystalsEnabled: true,
    labRequiredForT2: true,
    unlockedPlayerBuildings: [
      ...BASE_BUILDINGS,
      'turret',
      'repair_dock',
      'radar_tower',
      'forward_dropoff',
      'lab',
      'artillery_turret',
    ],
    asymmetric: true,
  };
}

export function getFlatPrototypeConfig(seed = 4242): LevelConfig {
  return {
    level: 0,
    id: 'flat-prototype',
    seed,
    mapStyle: 'flat',
    enemyIncomeMult: 0.9,
    enemyAllowedChassis: ['light', 'medium', 'heavy'],
    enemyGarrisonCount: 0,
    enemyHqHpMult: 1.0,
    enemyHasArtilleryTurret: false,
    enemySecondFactory: false,
    enemyDoctrine: 'balanced',
    crystalsEnabled: false,
    labRequiredForT2: false,
    unlockedPlayerBuildings: [...BASE_BUILDINGS, 'turret', 'repair_dock', 'forward_dropoff'],
    asymmetric: false,
  };
}

export interface CampaignProgress {
  highestUnlockedLevel: number;
  completedLevels: number[];
}

const STORAGE_KEY = 'iron_directive_campaign_v1';

export function loadCampaignProgress(): CampaignProgress {
  if (typeof localStorage === 'undefined') {
    return { highestUnlockedLevel: 1, completedLevels: [] };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { highestUnlockedLevel: 1, completedLevels: [] };
    const parsed = JSON.parse(raw) as Partial<CampaignProgress>;
    return {
      highestUnlockedLevel: Math.max(1, Number(parsed.highestUnlockedLevel) || 1),
      completedLevels: Array.isArray(parsed.completedLevels) ? parsed.completedLevels : [],
    };
  } catch {
    return { highestUnlockedLevel: 1, completedLevels: [] };
  }
}

export function saveCampaignVictory(level: number): CampaignProgress {
  const prog = loadCampaignProgress();
  if (!prog.completedLevels.includes(level)) {
    prog.completedLevels.push(level);
    prog.completedLevels.sort((a, b) => a - b);
  }
  prog.highestUnlockedLevel = Math.max(prog.highestUnlockedLevel, level + 1);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prog));
    } catch {
      // ignore storage quota errors
    }
  }
  return prog;
}
