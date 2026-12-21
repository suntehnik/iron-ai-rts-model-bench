import type { BuildingType, CampaignLevelConfig, GameMode, Lang } from './types.ts';

const STORAGE_KEY = 'iron_voice_campaign_unlocked_v1';

export function getUnlockedCampaignLevel(): number {
  try {
    if (typeof localStorage === 'undefined') return 1;
    const val = Number(localStorage.getItem(STORAGE_KEY) || '1');
    return Number.isFinite(val) && val >= 1 ? Math.floor(val) : 1;
  } catch {
    return 1;
  }
}

export function saveUnlockedCampaignLevel(level: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const cur = getUnlockedCampaignLevel();
    if (level > cur) {
      localStorage.setItem(STORAGE_KEY, String(Math.floor(level)));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function createPrototypeConfig(seed = 1080): CampaignLevelConfig {
  return {
    level: 0,
    id: 'prototype_flat',
    seed,
    mode: 'prototype_flat',
    mapStyle: 'flat_arena',
    fogEnabled: false,
    crystalsEnabled: false,
    builderConstructionEnabled: false,
    requireLabForTier2: false,
    unlockedBuildings: ['power_plant', 'factory'],
    enemyAllowedChassis: ['light', 'medium', 'heavy'],
    enemyIncomeMultiplier: 0.9,
    enemyGarrisonCount: 0,
    enemyHqHpMultiplier: 1.0,
    enemyStartsWithArtilleryTurret: false,
    enemyStartsWithSecondFactory: false,
    enemyDoctrine: 'balanced',
    asymmetricFavorEnemy: false,
  };
}

export function getCampaignLevelConfig(
  level: number,
  mode: GameMode = 'campaign'
): CampaignLevelConfig {
  if (level <= 0 || mode === 'prototype_flat') {
    const base = createPrototypeConfig(1080);
    base.mode = mode;
    return base;
  }

  const baseUnlocked: BuildingType[] = ['power_plant', 'factory'];
  if (level >= 2) baseUnlocked.push('turret');
  if (level >= 3) baseUnlocked.push('repair_dock');
  if (level >= 4) baseUnlocked.push('radar_tower');
  if (level >= 5) baseUnlocked.push('forward_depot');
  if (level >= 6) baseUnlocked.push('laboratory');
  if (level >= 7) baseUnlocked.push('artillery_turret');

  let cfg: CampaignLevelConfig;

  switch (level) {
    case 1:
      cfg = {
        level: 1,
        id: 'lvl_1_training',
        seed: 2101,
        mode,
        mapStyle: 'edge_groves',
        fogEnabled: true,
        crystalsEnabled: false,
        builderConstructionEnabled: true,
        requireLabForTier2: false,
        unlockedBuildings: baseUnlocked,
        enemyAllowedChassis: ['light'],
        enemyIncomeMultiplier: 0.7,
        enemyGarrisonCount: 0,
        enemyHqHpMultiplier: 1.0,
        enemyStartsWithArtilleryTurret: false,
        enemyStartsWithSecondFactory: false,
        enemyDoctrine: 'scout_swarm',
        asymmetricFavorEnemy: false,
      };
      break;
    case 2:
      cfg = {
        level: 2,
        id: 'lvl_2_woods',
        seed: 2202,
        mode,
        mapStyle: 'three_corridors',
        fogEnabled: true,
        crystalsEnabled: false,
        builderConstructionEnabled: true,
        requireLabForTier2: false,
        unlockedBuildings: baseUnlocked,
        enemyAllowedChassis: ['light', 'medium'],
        enemyIncomeMultiplier: 0.85,
        enemyGarrisonCount: 0,
        enemyHqHpMultiplier: 1.0,
        enemyStartsWithArtilleryTurret: false,
        enemyStartsWithSecondFactory: false,
        enemyDoctrine: 'corridor_push',
        asymmetricFavorEnemy: false,
      };
      break;
    case 3:
      cfg = {
        level: 3,
        id: 'lvl_3_swamp',
        seed: 2303,
        mode,
        mapStyle: 'central_swamp',
        fogEnabled: true,
        crystalsEnabled: false,
        builderConstructionEnabled: true,
        requireLabForTier2: false,
        unlockedBuildings: baseUnlocked,
        enemyAllowedChassis: ['light', 'medium'],
        enemyIncomeMultiplier: 0.95,
        enemyGarrisonCount: 1,
        enemyHqHpMultiplier: 1.0,
        enemyStartsWithArtilleryTurret: false,
        enemyStartsWithSecondFactory: false,
        enemyDoctrine: 'swamp_flank',
        asymmetricFavorEnemy: false,
      };
      break;
    case 4:
      cfg = {
        level: 4,
        id: 'lvl_4_thicket',
        seed: 2404,
        mode,
        mapStyle: 'dense_forest_crystals',
        fogEnabled: true,
        crystalsEnabled: true,
        builderConstructionEnabled: true,
        requireLabForTier2: false,
        unlockedBuildings: baseUnlocked,
        enemyAllowedChassis: ['light', 'medium', 'heavy'],
        enemyIncomeMultiplier: 1.0,
        enemyGarrisonCount: 1,
        enemyHqHpMultiplier: 1.0,
        enemyStartsWithArtilleryTurret: false,
        enemyStartsWithSecondFactory: false,
        enemyDoctrine: 'crystal_tech',
        asymmetricFavorEnemy: false,
      };
      break;
    case 5:
      cfg = {
        level: 5,
        id: 'lvl_5_gorge',
        seed: 2505,
        mode,
        mapStyle: 'rock_gorge_gate',
        fogEnabled: true,
        crystalsEnabled: true,
        builderConstructionEnabled: true,
        requireLabForTier2: false,
        unlockedBuildings: baseUnlocked,
        enemyAllowedChassis: ['light', 'medium', 'heavy'],
        enemyIncomeMultiplier: 1.1,
        enemyGarrisonCount: 2,
        enemyHqHpMultiplier: 1.0,
        enemyStartsWithArtilleryTurret: false,
        enemyStartsWithSecondFactory: false,
        enemyDoctrine: 'defensive_gate',
        asymmetricFavorEnemy: false,
      };
      break;
    case 6:
      cfg = {
        level: 6,
        id: 'lvl_6_fortress',
        seed: 2606,
        mode,
        mapStyle: 'fortress_wall',
        fogEnabled: true,
        crystalsEnabled: true,
        builderConstructionEnabled: true,
        requireLabForTier2: true,
        unlockedBuildings: baseUnlocked,
        enemyAllowedChassis: ['light', 'medium', 'heavy'],
        enemyIncomeMultiplier: 1.05,
        enemyGarrisonCount: 2,
        enemyHqHpMultiplier: 1.25,
        enemyStartsWithArtilleryTurret: true,
        enemyStartsWithSecondFactory: false,
        enemyDoctrine: 'fortress_artillery',
        asymmetricFavorEnemy: false,
      };
      break;
    case 7:
      cfg = {
        level: 7,
        id: 'lvl_7_last_stand',
        seed: 2707,
        mode,
        mapStyle: 'asymmetric_ridge',
        fogEnabled: true,
        crystalsEnabled: true,
        builderConstructionEnabled: true,
        requireLabForTier2: true,
        unlockedBuildings: baseUnlocked,
        enemyAllowedChassis: ['light', 'medium', 'heavy'],
        enemyIncomeMultiplier: 1.15,
        enemyGarrisonCount: 3,
        enemyHqHpMultiplier: 1.25,
        enemyStartsWithArtilleryTurret: false,
        enemyStartsWithSecondFactory: false,
        enemyDoctrine: 'aggressive_assault',
        asymmetricFavorEnemy: true,
      };
      break;
    default: {
      const endlessIdx = Math.max(1, level - 7);
      cfg = {
        level,
        id: `lvl_${level}_endless`,
        seed: 3000 + level * 137,
        mode,
        mapStyle: 'endless_procedural',
        fogEnabled: true,
        crystalsEnabled: true,
        builderConstructionEnabled: true,
        requireLabForTier2: true,
        unlockedBuildings: baseUnlocked,
        enemyAllowedChassis: ['light', 'medium', 'heavy'],
        enemyIncomeMultiplier: Number((1.15 + 0.05 * endlessIdx).toFixed(2)),
        enemyGarrisonCount: 3 + Math.floor(endlessIdx / 2),
        enemyHqHpMultiplier: 1.25,
        enemyStartsWithArtilleryTurret: true,
        enemyStartsWithSecondFactory: endlessIdx >= 4,
        enemyDoctrine: endlessIdx % 2 === 0 ? 'fortress_artillery' : 'aggressive_assault',
        asymmetricFavorEnemy: true,
      };
      break;
    }
  }

  // In "AI vs AI" mode, any map is available without handicap for either side
  if (mode === 'ai_vs_ai') {
    cfg.enemyAllowedChassis = ['light', 'medium', 'heavy'];
    cfg.enemyIncomeMultiplier = 1.0;
    cfg.enemyGarrisonCount = 0;
    cfg.enemyHqHpMultiplier = 1.0;
    cfg.enemyStartsWithArtilleryTurret = false;
    cfg.enemyStartsWithSecondFactory = false;
    cfg.asymmetricFavorEnemy = false;
  }

  return cfg;
}

export function getDoctrineLine(
  doctrine: CampaignLevelConfig['enemyDoctrine'],
  lang: Lang
): string {
  const table: Record<CampaignLevelConfig['enemyDoctrine'], Record<Lang, string>> = {
    balanced: {
      ru: 'Доктрина: сбалансированное давление и адаптация к броне.',
      en: 'Doctrine: balanced pressure and counter-armor adaptation.',
      it: 'Dottrina: pressione bilanciata e adattamento anti-corazza.',
    },
    scout_swarm: {
      ru: 'Доктрина: быстрые партии лёгких машин и рейды.',
      en: 'Doctrine: rapid batches of light scouts and raids.',
      it: 'Dottrina: lotti rapidi di esploratori leggeri e incursioni.',
    },
    corridor_push: {
      ru: 'Доктрина: прорыв по коридорам средними машинами.',
      en: 'Doctrine: corridor push with medium combat frames.',
      it: 'Dottrina: sfondamento nei corridoi con telai medi.',
    },
    swamp_flank: {
      ru: 'Доктрина: обход топи по сухим флангам и охрана добычи.',
      en: 'Doctrine: flanking around central marsh along dry lanes.',
      it: 'Dottrina: aggiramento della palude lungo i fianchi asciutti.',
    },
    crystal_tech: {
      ru: 'Доктрина: борьба за кристаллы в центре и переход в тяжёлые шасси.',
      en: 'Doctrine: contest center crystals and transition to heavy chassis.',
      it: 'Dottrina: controllo dei cristalli centrali e passaggio ai telai pesanti.',
    },
    defensive_gate: {
      ru: 'Доктрина: оборонительная крепость у ворот и дальнобойные контрудары.',
      en: 'Doctrine: defensive gate hold with long-range counter-punches.',
      it: 'Dottrina: difesa del varco e contrattacchi a lunga gittata.',
    },
    fortress_artillery: {
      ru: 'Доктрина: артиллерийское прикрытие за лесной стеной и бронекулак.',
      en: 'Doctrine: artillery cover behind forest wall and armored fist.',
      it: 'Dottrina: copertura d’artiglieria dietro la foresta e pugno corazzato.',
    },
    aggressive_assault: {
      ru: 'Доктрина: агрессивный штурм тяжёлыми и Т2-орудиями со всех направлений.',
      en: 'Doctrine: aggressive assault with heavy and T2 weapons.',
      it: 'Dottrina: assalto aggressivo con armi pesanti e di livello 2.',
    },
  };
  return table[doctrine][lang];
}
