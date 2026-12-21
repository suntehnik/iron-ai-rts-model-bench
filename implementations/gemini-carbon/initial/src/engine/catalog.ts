import type {
  ArmorId,
  BlueprintStats,
  BuildingType,
  ChassisId,
  DriveId,
  ModuleId,
  ResourceCost,
  RobotBlueprint,
  ValidationContext,
  ValidationIssue,
  ValidationResult,
  WeaponId,
} from './types.ts';

export interface ChassisDef {
  id: ChassisId;
  hp: number;
  mass: number;
  maxVolume: number;
  stability: 1 | 2 | 3;
  vision: number;
  clearance: 1 | 2;
  swampMult: number;
  buildTime: number;
  cost: ResourceCost;
  tier: 1 | 2;
}

export interface ArmorDef {
  id: ArmorId;
  bonusHp: number;
  armorPct: number;
  frontArmorPct: number;
  explosiveResistPct: number;
  mass: number;
  volume: number;
  powerDraw: number;
  buildTime: number;
  cost: ResourceCost;
  tier: 1 | 2;
}

export interface WeaponDef {
  id: WeaponId;
  damage: number;
  fireInterval: number;
  range: number;
  minRange: number;
  splashRadius: number;
  armorPierce: number;
  indirect: boolean;
  mass: number;
  volume: number;
  powerDraw: number;
  heatPerSec: number;
  stabilityReq: 1 | 2 | 3;
  baseDeployTime: number;
  buildTime: number;
  cost: ResourceCost;
  tier: 1 | 2;
}

export interface DriveDef {
  id: DriveId;
  thrust: number;
  powerSupply: number;
  basePowerDraw: number;
  coolingPerSec: number;
  mass: number;
  volume: number;
  buildTime: number;
  cost: ResourceCost;
  tier: 1 | 2;
}

export interface ModuleDef {
  id: ModuleId;
  mass: number;
  volume: number;
  powerDraw: number;
  powerSupplyBonus: number;
  coolingBonus: number;
  visionMult: number;
  rangeBonusPct: number;
  selfRepairPerSec: number;
  buildTime: number;
  cost: ResourceCost;
  tier: 1 | 2;
}

export interface BuildingDef {
  type: BuildingType;
  maxHp: number;
  radius: number;
  vision: number;
  powerSupply: number;
  powerDemand: number;
  buildTimeSec: number;
  cost: ResourceCost;
  attackRange?: number;
  attackDamage?: number;
  attackInterval?: number;
  indirectFire?: boolean;
  splashRadius?: number;
  repairPerSec?: number;
  repairRadius?: number;
}

export const CHASSIS_CATALOG: Record<ChassisId, ChassisDef> = {
  light: {
    id: 'light',
    hp: 135,
    mass: 18,
    maxVolume: 10,
    stability: 1,
    vision: 24,
    clearance: 1,
    swampMult: 0.5,
    buildTime: 3.4,
    cost: { metal: 50, components: 10, crystals: 0 },
    tier: 1,
  },
  medium: {
    id: 'medium',
    hp: 250,
    mass: 32,
    maxVolume: 15,
    stability: 2,
    vision: 20,
    clearance: 1,
    swampMult: 0.5,
    buildTime: 5.2,
    cost: { metal: 90, components: 20, crystals: 0 },
    tier: 1,
  },
  heavy: {
    id: 'heavy',
    hp: 440,
    mass: 54,
    maxVolume: 22,
    stability: 3,
    vision: 18,
    clearance: 2,
    swampMult: 0.4,
    buildTime: 8.2,
    cost: { metal: 140, components: 35, crystals: 20 },
    tier: 1,
  },
};

export const ARMOR_CATALOG: Record<ArmorId, ArmorDef> = {
  light_plating: {
    id: 'light_plating',
    bonusHp: 25,
    armorPct: 0.08,
    frontArmorPct: 0.12,
    explosiveResistPct: 0,
    mass: 4,
    volume: 1,
    powerDraw: 0,
    buildTime: 0.3,
    cost: { metal: 15, components: 0, crystals: 0 },
    tier: 1,
  },
  reinforced_front: {
    id: 'reinforced_front',
    bonusHp: 115,
    armorPct: 0.22,
    frontArmorPct: 0.38,
    explosiveResistPct: 0.1,
    mass: 14,
    volume: 3,
    powerDraw: 0,
    buildTime: 1.1,
    cost: { metal: 40, components: 0, crystals: 0 },
    tier: 1,
  },
  heavy_composite: {
    id: 'heavy_composite',
    bonusHp: 230,
    armorPct: 0.36,
    frontArmorPct: 0.46,
    explosiveResistPct: 0.18,
    mass: 26,
    volume: 5,
    powerDraw: 0,
    buildTime: 2.2,
    cost: { metal: 80, components: 15, crystals: 0 },
    tier: 1,
  },
  reactive_armor: {
    id: 'reactive_armor',
    bonusHp: 290,
    armorPct: 0.44,
    frontArmorPct: 0.54,
    explosiveResistPct: 0.38,
    mass: 20,
    volume: 4,
    powerDraw: 8,
    buildTime: 2.4,
    cost: { metal: 95, components: 35, crystals: 15 },
    tier: 2,
  },
};

export const WEAPON_CATALOG: Record<WeaponId, WeaponDef> = {
  autocannon: {
    id: 'autocannon',
    damage: 12,
    fireInterval: 0.4,
    range: 9.5,
    minRange: 0,
    splashRadius: 0,
    armorPierce: 0.05,
    indirect: false,
    mass: 7,
    volume: 2,
    powerDraw: 14,
    heatPerSec: 10,
    stabilityReq: 1,
    baseDeployTime: 0,
    buildTime: 0.8,
    cost: { metal: 20, components: 15, crystals: 0 },
    tier: 1,
  },
  blaster: {
    id: 'blaster',
    damage: 24,
    fireInterval: 0.58,
    range: 7.5,
    minRange: 0,
    splashRadius: 1.1,
    armorPierce: 0.1,
    indirect: false,
    mass: 8,
    volume: 2,
    powerDraw: 18,
    heatPerSec: 15,
    stabilityReq: 1,
    baseDeployTime: 0,
    buildTime: 1.0,
    cost: { metal: 30, components: 20, crystals: 0 },
    tier: 1,
  },
  long_cannon: {
    id: 'long_cannon',
    damage: 56,
    fireInterval: 1.55,
    range: 17.5,
    minRange: 0,
    splashRadius: 0.6,
    armorPierce: 0.35,
    indirect: false,
    mass: 16,
    volume: 4,
    powerDraw: 22,
    heatPerSec: 14,
    stabilityReq: 2,
    baseDeployTime: 0,
    buildTime: 1.5,
    cost: { metal: 35, components: 35, crystals: 0 },
    tier: 1,
  },
  laser_beam: {
    id: 'laser_beam',
    damage: 32,
    fireInterval: 0.82,
    range: 15.0,
    minRange: 0,
    splashRadius: 0,
    armorPierce: 0.25,
    indirect: false,
    mass: 10,
    volume: 3,
    powerDraw: 34,
    heatPerSec: 25,
    stabilityReq: 1,
    baseDeployTime: 0,
    buildTime: 1.3,
    cost: { metal: 25, components: 40, crystals: 0 },
    tier: 1,
  },
  artillery: {
    id: 'artillery',
    damage: 76,
    fireInterval: 2.6,
    range: 24.5,
    minRange: 6.5,
    splashRadius: 2.5,
    armorPierce: 0.2,
    indirect: true,
    mass: 20,
    volume: 5,
    powerDraw: 20,
    heatPerSec: 16,
    stabilityReq: 3,
    baseDeployTime: 0.65,
    buildTime: 2.2,
    cost: { metal: 45, components: 45, crystals: 0 },
    tier: 1,
  },
  plasma_cannon: {
    id: 'plasma_cannon',
    damage: 70,
    fireInterval: 1.3,
    range: 14.5,
    minRange: 0,
    splashRadius: 1.4,
    armorPierce: 0.42,
    indirect: false,
    mass: 15,
    volume: 4,
    powerDraw: 42,
    heatPerSec: 28,
    stabilityReq: 2,
    baseDeployTime: 0,
    buildTime: 2.0,
    cost: { metal: 45, components: 55, crystals: 15 },
    tier: 2,
  },
  railgun: {
    id: 'railgun',
    damage: 118,
    fireInterval: 2.25,
    range: 22.5,
    minRange: 0,
    splashRadius: 0.4,
    armorPierce: 0.62,
    indirect: false,
    mass: 19,
    volume: 5,
    powerDraw: 48,
    heatPerSec: 26,
    stabilityReq: 3,
    baseDeployTime: 0.45,
    buildTime: 2.4,
    cost: { metal: 50, components: 65, crystals: 25 },
    tier: 2,
  },
};

export const DRIVE_CATALOG: Record<DriveId, DriveDef> = {
  standard_drive: {
    id: 'standard_drive',
    thrust: 210,
    powerSupply: 52,
    basePowerDraw: 10,
    coolingPerSec: 15,
    mass: 6,
    volume: 2,
    buildTime: 0.6,
    cost: { metal: 20, components: 15, crystals: 0 },
    tier: 1,
  },
  turbo_drive: {
    id: 'turbo_drive',
    thrust: 325,
    powerSupply: 82,
    basePowerDraw: 16,
    coolingPerSec: 18,
    mass: 12,
    volume: 4,
    buildTime: 1.3,
    cost: { metal: 35, components: 30, crystals: 0 },
    tier: 1,
  },
};

export const MODULE_CATALOG: Record<ModuleId, ModuleDef> = {
  none: {
    id: 'none',
    mass: 0,
    volume: 0,
    powerDraw: 0,
    powerSupplyBonus: 0,
    coolingBonus: 0,
    visionMult: 1,
    rangeBonusPct: 0,
    selfRepairPerSec: 0,
    buildTime: 0,
    cost: { metal: 0, components: 0, crystals: 0 },
    tier: 1,
  },
  heatsink: {
    id: 'heatsink',
    mass: 5,
    volume: 2,
    powerDraw: 6,
    powerSupplyBonus: 0,
    coolingBonus: 18,
    visionMult: 1,
    rangeBonusPct: 0,
    selfRepairPerSec: 0,
    buildTime: 0.7,
    cost: { metal: 15, components: 20, crystals: 0 },
    tier: 1,
  },
  power_cell: {
    id: 'power_cell',
    mass: 6,
    volume: 2,
    powerDraw: 0,
    powerSupplyBonus: 34,
    coolingBonus: 2,
    visionMult: 1,
    rangeBonusPct: 0,
    selfRepairPerSec: 0,
    buildTime: 0.8,
    cost: { metal: 15, components: 25, crystals: 0 },
    tier: 1,
  },
  radar_module: {
    id: 'radar_module',
    mass: 4,
    volume: 2,
    powerDraw: 10,
    powerSupplyBonus: 0,
    coolingBonus: 0,
    visionMult: 1.3,
    rangeBonusPct: 0.08,
    selfRepairPerSec: 0,
    buildTime: 0.8,
    cost: { metal: 15, components: 25, crystals: 0 },
    tier: 1,
  },
  repair_nanites: {
    id: 'repair_nanites',
    mass: 6,
    volume: 3,
    powerDraw: 12,
    powerSupplyBonus: 0,
    coolingBonus: 0,
    visionMult: 1,
    rangeBonusPct: 0,
    selfRepairPerSec: 7,
    buildTime: 1.0,
    cost: { metal: 20, components: 30, crystals: 0 },
    tier: 1,
  },
};

export const BUILDING_CATALOG: Record<BuildingType, BuildingDef> = {
  hq: {
    type: 'hq',
    maxHp: 2200,
    radius: 3.4,
    vision: 24,
    powerSupply: 120,
    powerDemand: 0,
    buildTimeSec: 30,
    cost: { metal: 500, components: 150, crystals: 0 },
    repairPerSec: 14,
    repairRadius: 7.5,
  },
  power_plant: {
    type: 'power_plant',
    maxHp: 620,
    radius: 2.1,
    vision: 18,
    powerSupply: 140,
    powerDemand: 0,
    buildTimeSec: 14,
    cost: { metal: 110, components: 15, crystals: 0 },
  },
  factory: {
    type: 'factory',
    maxHp: 950,
    radius: 2.8,
    vision: 18,
    powerSupply: 0,
    powerDemand: 70,
    buildTimeSec: 24,
    cost: { metal: 200, components: 45, crystals: 0 },
  },
  turret: {
    type: 'turret',
    maxHp: 560,
    radius: 1.6,
    vision: 18,
    powerSupply: 0,
    powerDemand: 20,
    buildTimeSec: 14,
    cost: { metal: 120, components: 30, crystals: 0 },
    attackRange: 15,
    attackDamage: 28,
    attackInterval: 0.8, // 35 DPS
    indirectFire: false,
    splashRadius: 0,
  },
  repair_dock: {
    type: 'repair_dock',
    maxHp: 600,
    radius: 2.0,
    vision: 18,
    powerSupply: 0,
    powerDemand: 60, // active while repairing
    buildTimeSec: 16,
    cost: { metal: 140, components: 20, crystals: 0 },
    repairPerSec: 25,
    repairRadius: 6.5,
  },
  radar_tower: {
    type: 'radar_tower',
    maxHp: 480,
    radius: 1.8,
    vision: 40,
    powerSupply: 0,
    powerDemand: 40,
    buildTimeSec: 16,
    cost: { metal: 160, components: 40, crystals: 20 },
  },
  forward_depot: {
    type: 'forward_depot',
    maxHp: 680,
    radius: 2.2,
    vision: 18,
    powerSupply: 0,
    powerDemand: 10,
    buildTimeSec: 15,
    cost: { metal: 180, components: 0, crystals: 0 },
  },
  laboratory: {
    type: 'laboratory',
    maxHp: 750,
    radius: 2.4,
    vision: 18,
    powerSupply: 0,
    powerDemand: 50,
    buildTimeSec: 22,
    cost: { metal: 250, components: 80, crystals: 40 },
  },
  artillery_turret: {
    type: 'artillery_turret',
    maxHp: 640,
    radius: 1.9,
    vision: 18,
    powerSupply: 0,
    powerDemand: 40,
    buildTimeSec: 20,
    cost: { metal: 220, components: 60, crystals: 30 },
    attackRange: 28,
    attackDamage: 84,
    attackInterval: 2.5,
    indirectFire: true,
    splashRadius: 2.4,
  },
};

export function totalScalarCost(cost: ResourceCost): number {
  return cost.metal + cost.components + cost.crystals * 2;
}

export function createDefaultBlueprint(faction: 'player' | 'enemy' = 'player'): RobotBlueprint {
  return {
    id: `${faction}_mk1`,
    name: faction === 'player' ? 'МК-1 Страж' : 'МК-1 Мародёр',
    chassis: 'medium',
    armor: 'light_plating',
    weapon: 'blaster',
    drive: 'standard_drive',
    module: 'none',
  };
}

export function createLightScoutBlueprint(faction: 'player' | 'enemy' = 'enemy'): RobotBlueprint {
  return {
    id: `${faction}_scout`,
    name: 'МК-Л Разведчик',
    chassis: 'light',
    armor: 'light_plating',
    weapon: 'autocannon',
    drive: 'standard_drive',
    module: 'none',
  };
}

export function computeBlueprintStats(
  bp: RobotBlueprint,
  ctx: ValidationContext = {}
): BlueprintStats {
  const ch = CHASSIS_CATALOG[bp.chassis];
  const ar = ARMOR_CATALOG[bp.armor];
  const wp = WEAPON_CATALOG[bp.weapon];
  const dr = DRIVE_CATALOG[bp.drive];
  const md = MODULE_CATALOG[bp.module];

  const heavyCrystalCost = ctx.requireCrystalsForHeavy ? ch.cost.crystals : 0;
  const cost: ResourceCost = {
    metal: ch.cost.metal + ar.cost.metal + wp.cost.metal + dr.cost.metal + md.cost.metal,
    components:
      ch.cost.components +
      ar.cost.components +
      wp.cost.components +
      dr.cost.components +
      md.cost.components,
    crystals: heavyCrystalCost + ar.cost.crystals + wp.cost.crystals + dr.cost.crystals + md.cost.crystals,
  };

  const totalMass = ch.mass + ar.mass + wp.mass + dr.mass + md.mass;
  const rawSpeed = dr.thrust / totalMass;
  const speed = Math.max(1.35, Math.min(7.2, Number(rawSpeed.toFixed(2))));

  const powerCapacity = dr.powerSupply + md.powerSupplyBonus;
  const powerUsed = dr.basePowerDraw + ar.powerDraw + wp.powerDraw + md.powerDraw;

  const volumeCapacity = ch.maxVolume;
  const volumeUsed = ar.volume + wp.volume + dr.volume + md.volume;

  const coolingPerSec = dr.coolingPerSec + md.coolingBonus;
  const heatPerSec = wp.heatPerSec;
  const sustainedFireRatio =
    heatPerSec <= coolingPerSec
      ? 1
      : Number(Math.max(0.42, coolingPerSec / heatPerSec).toFixed(2));

  const stabilityDiff = wp.stabilityReq - ch.stability;
  const mustStopToFire = wp.baseDeployTime > 0 || stabilityDiff === 1;
  const deployTime =
    wp.baseDeployTime + (stabilityDiff === 1 ? 0.5 : 0);

  const range = Number((wp.range * (1 + md.rangeBonusPct)).toFixed(1));
  const rawDps = wp.damage / wp.fireInterval;
  const dps = Number((rawDps * (0.7 + 0.3 * sustainedFireRatio)).toFixed(1));
  const maxHp = ch.hp + ar.bonusHp;

  const buildTimeSec = Number(
    (ch.buildTime + ar.buildTime + wp.buildTime + dr.buildTime + md.buildTime).toFixed(1)
  );

  // HUD 0..100 visual bars matching mockup ("БРОНЯ", "МОЩЬ", "СКОРОСТЬ")
  const armorScore = Math.min(100, Math.round(((maxHp / 730) * 55 + (ar.frontArmorPct / 0.54) * 45)));
  const powerScore = Math.min(
    100,
    Math.round(((rawDps / 55) * 60 + (range / 25) * 25 + wp.armorPierce * 25))
  );
  const speedScore = Math.min(100, Math.max(10, Math.round(((speed - 1.2) / 5.6) * 100)));

  return {
    maxHp,
    armorPct: ar.armorPct,
    frontArmorPct: ar.frontArmorPct,
    explosiveResistPct: ar.explosiveResistPct,
    damage: wp.damage,
    fireInterval: wp.fireInterval,
    dps,
    range,
    minRange: wp.minRange,
    splashRadius: wp.splashRadius,
    armorPierce: wp.armorPierce,
    indirectFire: wp.indirect,
    speed,
    totalMass,
    powerUsed,
    powerCapacity,
    volumeUsed,
    volumeCapacity,
    heatPerSec,
    coolingPerSec,
    sustainedFireRatio,
    stabilityMargin: ch.stability - wp.stabilityReq,
    mustStopToFire,
    deployTime: Number(deployTime.toFixed(2)),
    visionRadius: Number((ch.vision * md.visionMult).toFixed(1)),
    clearance: ch.clearance,
    swampSpeedMult: ch.swampMult,
    selfRepairPerSec: md.selfRepairPerSec,
    buildTimeSec,
    cost,
    armorScore,
    powerScore,
    speedScore,
  };
}

export function validateBlueprint(
  bp: RobotBlueprint,
  ctx: ValidationContext = {}
): ValidationResult {
  const stats = computeBlueprintStats(bp, ctx);
  const issues: ValidationIssue[] = [];
  const warnings: string[] = [];

  const ch = CHASSIS_CATALOG[bp.chassis];
  const ar = ARMOR_CATALOG[bp.armor];
  const wp = WEAPON_CATALOG[bp.weapon];
  const md = MODULE_CATALOG[bp.module];

  if (ctx.allowedChassis && !ctx.allowedChassis.includes(bp.chassis)) {
    issues.push({
      code: 'CHASSIS_LOCKED',
      detail: `Chassis ${bp.chassis} is not available`,
    });
  }

  if (stats.volumeUsed > stats.volumeCapacity) {
    issues.push({
      code: 'VOLUME_EXCEEDED',
      detail: `Volume ${stats.volumeUsed}/${stats.volumeCapacity} exceeds ${bp.chassis} hull capacity`,
    });
  }

  if (stats.powerUsed > stats.powerCapacity) {
    issues.push({
      code: 'POWER_EXCEEDED',
      detail: `Power draw ${stats.powerUsed} kW exceeds onboard core ${stats.powerCapacity} kW`,
    });
  }

  if (wp.stabilityReq - ch.stability >= 2) {
    issues.push({
      code: 'STABILITY_INVALID',
      detail: `Weapon ${bp.weapon} is too heavy for ${bp.chassis} chassis`,
    });
  }

  if (ctx.requireLabForTier2 && !ctx.hasLaboratory) {
    if (ar.tier === 2 || wp.tier === 2 || md.tier === 2) {
      issues.push({
        code: 'TIER2_REQUIRES_LAB',
        detail: `Tier-2 components require an active Laboratory`,
      });
    }
  }

  if (ctx.previousCost && ctx.maxCostRatio) {
    const prev = totalScalarCost(ctx.previousCost);
    const next = totalScalarCost(stats.cost);
    if (next > prev * ctx.maxCostRatio + 0.01) {
      issues.push({
        code: 'COST_LIMIT_EXCEEDED',
        detail: `Cost ${next} exceeds allowed ratio ${Math.round(ctx.maxCostRatio * 100)}% of ${prev}`,
      });
    }
  }

  if (stats.mustStopToFire) {
    warnings.push(`Must stop ${stats.deployTime}s before firing`);
  }
  if (stats.sustainedFireRatio < 0.85) {
    warnings.push(`High weapon heat: periodic thermal venting without Cryo-Cooler`);
  }

  return {
    valid: issues.length === 0,
    issues,
    stats,
    warnings,
  };
}
