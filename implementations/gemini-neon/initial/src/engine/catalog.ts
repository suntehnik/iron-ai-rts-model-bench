import type {
  ArmorId,
  BuildingType,
  ChassisId,
  ComputedBlueprintStats,
  DriveId,
  ModuleId,
  ResourceCost,
  RobotBlueprint,
  WeaponId,
} from '../types/game.ts';

export interface ChassisSpec {
  id: ChassisId;
  tier: 1 | 2;
  baseHp: number;
  mass: number;
  powerCap: number;
  volumeCap: number;
  stability: 1 | 2 | 3;
  agility: number;
  clearance: number;
  vision: number;
  swampMult: number;
  radius: number;
  baseCooling: number;
  heatCap: number;
  cost: ResourceCost;
  crystalCostWhenEnabled: number;
  buildTime: number;
}

export interface ArmorSpec {
  id: ArmorId;
  tier: 1 | 2;
  hpBonus: number;
  frontDr: number;
  sideDr: number;
  mass: number;
  volume: number;
  cost: ResourceCost;
  buildTime: number;
}

export interface WeaponSpec {
  id: WeaponId;
  tier: 1 | 2;
  damage: number;
  fireRate: number;
  range: number;
  minRange: number;
  splash: number;
  armorPierce: number;
  heatPerShot: number;
  powerUse: number;
  mass: number;
  volume: number;
  minStability: 1 | 2 | 3;
  needsDeploy: boolean;
  deployTime: number;
  indirect: boolean;
  projectileKind: 'bullet' | 'cannon' | 'blaster' | 'mortar' | 'plasma' | 'railgun';
  cost: ResourceCost;
  buildTime: number;
}

export interface DriveSpec {
  id: DriveId;
  tier: 1 | 2;
  thrust: number;
  powerUse: number;
  mass: number;
  volume: number;
  heatPerSec: number;
  cost: ResourceCost;
  buildTime: number;
}

export interface ModuleSpec {
  id: ModuleId;
  tier: 1 | 2;
  powerBonus: number;
  powerUse: number;
  coolingBonus: number;
  visionMult: number;
  mass: number;
  volume: number;
  cost: ResourceCost;
  buildTime: number;
}

export interface BuildingSpec {
  type: BuildingType;
  maxHp: number;
  radius: number;
  vision: number;
  buildTime: number;
  cost: ResourceCost;
  powerProduce: number;
  powerUse: number;
  activePowerOnly?: boolean;
  range?: number;
  dps?: number;
  indirect?: boolean;
  repairPerSec?: number;
  buildableByPlayer: boolean;
}

export const CHASSIS_CATALOG: Record<ChassisId, ChassisSpec> = {
  light: {
    id: 'light',
    tier: 1,
    baseHp: 58,
    mass: 18,
    powerCap: 28,
    volumeCap: 26,
    stability: 1,
    agility: 1.42,
    clearance: 1,
    vision: 24,
    swampMult: 0.5,
    radius: 0.95,
    baseCooling: 6.5,
    heatCap: 36,
    cost: { metal: 42, components: 12, crystals: 0 },
    crystalCostWhenEnabled: 0,
    buildTime: 5.4,
  },
  medium: {
    id: 'medium',
    tier: 1,
    baseHp: 185,
    mass: 34,
    powerCap: 42,
    volumeCap: 38,
    stability: 2,
    agility: 1.04,
    clearance: 1,
    vision: 20,
    swampMult: 0.5,
    radius: 1.25,
    baseCooling: 15,
    heatCap: 82,
    cost: { metal: 68, components: 22, crystals: 0 },
    crystalCostWhenEnabled: 0,
    buildTime: 6.5,
  },
  heavy: {
    id: 'heavy',
    tier: 1,
    baseHp: 335,
    mass: 58,
    powerCap: 60,
    volumeCap: 52,
    stability: 3,
    agility: 0.82,
    clearance: 2,
    vision: 18,
    swampMult: 0.4,
    radius: 1.65,
    baseCooling: 20,
    heatCap: 115,
    cost: { metal: 120, components: 40, crystals: 0 },
    crystalCostWhenEnabled: 20,
    buildTime: 10.5,
  },
};

export const ARMOR_CATALOG: Record<ArmorId, ArmorSpec> = {
  light_alloy: {
    id: 'light_alloy',
    tier: 1,
    hpBonus: 18,
    frontDr: 0.06,
    sideDr: 0.0,
    mass: 4,
    volume: 2,
    cost: { metal: 10, components: 0, crystals: 0 },
    buildTime: 0.5,
  },
  composite: {
    id: 'composite',
    tier: 1,
    hpBonus: 62,
    frontDr: 0.2,
    sideDr: 0.1,
    mass: 14,
    volume: 5,
    cost: { metal: 20, components: 4, crystals: 0 },
    buildTime: 1.3,
  },
  heavy_frontal: {
    id: 'heavy_frontal',
    tier: 1,
    hpBonus: 125,
    frontDr: 0.36,
    sideDr: 0.12,
    mass: 28,
    volume: 9,
    cost: { metal: 48, components: 12, crystals: 0 },
    buildTime: 2.4,
  },
  reactive: {
    id: 'reactive',
    tier: 2,
    hpBonus: 160,
    frontDr: 0.44,
    sideDr: 0.24,
    mass: 24,
    volume: 8,
    cost: { metal: 54, components: 22, crystals: 15 },
    buildTime: 2.8,
  },
};

export const WEAPON_CATALOG: Record<WeaponId, WeaponSpec> = {
  autocannon: {
    id: 'autocannon',
    tier: 1,
    damage: 11,
    fireRate: 2.3,
    range: 10.5,
    minRange: 0,
    splash: 0,
    armorPierce: 0.08,
    heatPerShot: 3.4,
    powerUse: 8,
    mass: 8,
    volume: 6,
    minStability: 1,
    needsDeploy: false,
    deployTime: 0,
    indirect: false,
    projectileKind: 'bullet',
    cost: { metal: 16, components: 12, crystals: 0 },
    buildTime: 0.9,
  },
  blaster: {
    id: 'blaster',
    tier: 1,
    damage: 22,
    fireRate: 1.6,
    range: 6.8,
    minRange: 0,
    splash: 0.7,
    armorPierce: 0.12,
    heatPerShot: 5.8,
    powerUse: 10,
    mass: 10,
    volume: 7,
    minStability: 1,
    needsDeploy: false,
    deployTime: 0,
    indirect: false,
    projectileKind: 'blaster',
    cost: { metal: 18, components: 16, crystals: 0 },
    buildTime: 1.1,
  },
  long_cannon: {
    id: 'long_cannon',
    tier: 1,
    damage: 46,
    fireRate: 0.62,
    range: 17.5,
    minRange: 0,
    splash: 0.8,
    armorPierce: 0.36,
    heatPerShot: 11,
    powerUse: 14,
    mass: 19,
    volume: 12,
    minStability: 2,
    needsDeploy: false,
    deployTime: 0.65,
    indirect: false,
    projectileKind: 'cannon',
    cost: { metal: 28, components: 18, crystals: 0 },
    buildTime: 2.0,
  },
  mortar: {
    id: 'mortar',
    tier: 1,
    damage: 58,
    fireRate: 0.38,
    range: 25.0,
    minRange: 5.5,
    splash: 3.0,
    armorPierce: 0.28,
    heatPerShot: 13,
    powerUse: 13,
    mass: 21,
    volume: 14,
    minStability: 2,
    needsDeploy: true,
    deployTime: 1.0,
    indirect: true,
    projectileKind: 'mortar',
    cost: { metal: 42, components: 32, crystals: 0 },
    buildTime: 2.6,
  },
  plasma: {
    id: 'plasma',
    tier: 2,
    damage: 56,
    fireRate: 0.84,
    range: 14.5,
    minRange: 0,
    splash: 1.6,
    armorPierce: 0.46,
    heatPerShot: 16,
    powerUse: 20,
    mass: 18,
    volume: 12,
    minStability: 2,
    needsDeploy: false,
    deployTime: 0,
    indirect: false,
    projectileKind: 'plasma',
    cost: { metal: 44, components: 34, crystals: 18 },
    buildTime: 2.5,
  },
  railgun: {
    id: 'railgun',
    tier: 2,
    damage: 92,
    fireRate: 0.46,
    range: 21.5,
    minRange: 0,
    splash: 0.5,
    armorPierce: 0.78,
    heatPerShot: 19,
    powerUse: 24,
    mass: 25,
    volume: 15,
    minStability: 3,
    needsDeploy: true,
    deployTime: 0.9,
    indirect: false,
    projectileKind: 'railgun',
    cost: { metal: 58, components: 44, crystals: 25 },
    buildTime: 3.0,
  },
};

export const DRIVE_CATALOG: Record<DriveId, DriveSpec> = {
  standard_drive: {
    id: 'standard_drive',
    tier: 1,
    thrust: 210,
    powerUse: 7,
    mass: 8,
    volume: 6,
    heatPerSec: 0.4,
    cost: { metal: 12, components: 10, crystals: 0 },
    buildTime: 0.6,
  },
  turbo_drive: {
    id: 'turbo_drive',
    tier: 1,
    thrust: 355,
    powerUse: 16,
    mass: 13,
    volume: 10,
    heatPerSec: 2.2,
    cost: { metal: 24, components: 24, crystals: 0 },
    buildTime: 1.3,
  },
  heavy_torque: {
    id: 'heavy_torque',
    tier: 1,
    thrust: 405,
    powerUse: 14,
    mass: 18,
    volume: 12,
    heatPerSec: 0.9,
    cost: { metal: 30, components: 22, crystals: 0 },
    buildTime: 1.5,
  },
};

export const MODULE_CATALOG: Record<ModuleId, ModuleSpec> = {
  none: {
    id: 'none',
    tier: 1,
    powerBonus: 0,
    powerUse: 0,
    coolingBonus: 0,
    visionMult: 1.0,
    mass: 0,
    volume: 0,
    cost: { metal: 0, components: 0, crystals: 0 },
    buildTime: 0,
  },
  cooler: {
    id: 'cooler',
    tier: 1,
    powerBonus: 0,
    powerUse: 2,
    coolingBonus: 11,
    visionMult: 1.0,
    mass: 6,
    volume: 6,
    cost: { metal: 14, components: 14, crystals: 0 },
    buildTime: 0.8,
  },
  capacitor: {
    id: 'capacitor',
    tier: 1,
    powerBonus: 16,
    powerUse: 0,
    coolingBonus: -1.5,
    visionMult: 1.0,
    mass: 8,
    volume: 7,
    cost: { metal: 18, components: 18, crystals: 0 },
    buildTime: 0.9,
  },
  radar_pod: {
    id: 'radar_pod',
    tier: 1,
    powerBonus: 0,
    powerUse: 4,
    coolingBonus: 0,
    visionMult: 1.3,
    mass: 5,
    volume: 5,
    cost: { metal: 16, components: 20, crystals: 0 },
    buildTime: 0.9,
  },
};

export const BUILDING_CATALOG: Record<BuildingType, BuildingSpec> = {
  hq: {
    type: 'hq',
    maxHp: 1600,
    radius: 3.1,
    vision: 24,
    buildTime: 30,
    cost: { metal: 500, components: 150, crystals: 0 },
    powerProduce: 100,
    powerUse: 0,
    buildableByPlayer: false,
  },
  power_plant: {
    type: 'power_plant',
    maxHp: 420,
    radius: 2.0,
    vision: 18,
    buildTime: 12,
    cost: { metal: 100, components: 0, crystals: 0 },
    powerProduce: 140,
    powerUse: 0,
    buildableByPlayer: true,
  },
  factory: {
    type: 'factory',
    maxHp: 680,
    radius: 2.6,
    vision: 18,
    buildTime: 22,
    cost: { metal: 200, components: 40, crystals: 0 },
    powerProduce: 0,
    powerUse: 50,
    buildableByPlayer: true,
  },
  turret: {
    type: 'turret',
    maxHp: 380,
    radius: 1.7,
    vision: 18,
    buildTime: 13,
    cost: { metal: 120, components: 30, crystals: 0 },
    powerProduce: 0,
    powerUse: 20,
    range: 15,
    dps: 35,
    indirect: false,
    buildableByPlayer: true,
  },
  repair_dock: {
    type: 'repair_dock',
    maxHp: 420,
    radius: 2.1,
    vision: 18,
    buildTime: 14,
    cost: { metal: 140, components: 20, crystals: 0 },
    powerProduce: 0,
    powerUse: 60,
    activePowerOnly: true,
    repairPerSec: 25,
    buildableByPlayer: true,
  },
  radar_tower: {
    type: 'radar_tower',
    maxHp: 320,
    radius: 1.8,
    vision: 40,
    buildTime: 15,
    cost: { metal: 160, components: 40, crystals: 20 },
    powerProduce: 0,
    powerUse: 40,
    buildableByPlayer: true,
  },
  forward_dropoff: {
    type: 'forward_dropoff',
    maxHp: 460,
    radius: 2.1,
    vision: 18,
    buildTime: 14,
    cost: { metal: 180, components: 0, crystals: 0 },
    powerProduce: 0,
    powerUse: 10,
    buildableByPlayer: true,
  },
  lab: {
    type: 'lab',
    maxHp: 480,
    radius: 2.3,
    vision: 18,
    buildTime: 20,
    cost: { metal: 250, components: 80, crystals: 40 },
    powerProduce: 0,
    powerUse: 50,
    buildableByPlayer: true,
  },
  artillery_turret: {
    type: 'artillery_turret',
    maxHp: 400,
    radius: 1.9,
    vision: 18,
    buildTime: 18,
    cost: { metal: 220, components: 60, crystals: 30 },
    powerProduce: 0,
    powerUse: 40,
    range: 28,
    dps: 32,
    indirect: true,
    buildableByPlayer: true,
  },
};

export interface BlueprintValidationContext {
  crystalsEnabled: boolean;
  labRequiredForT2: boolean;
  hasLab: boolean;
  allowedChassis?: ChassisId[];
}

export function computeBlueprintStats(
  bp: RobotBlueprint,
  ctx: BlueprintValidationContext = {
    crystalsEnabled: false,
    labRequiredForT2: false,
    hasLab: true,
  },
): ComputedBlueprintStats {
  const chassis = CHASSIS_CATALOG[bp.chassis];
  const armor = ARMOR_CATALOG[bp.armor];
  const weapon = WEAPON_CATALOG[bp.weapon];
  const drive = DRIVE_CATALOG[bp.drive];
  const mod = MODULE_CATALOG[bp.module];

  const errors: string[] = [];
  const warnings: string[] = [];

  if (ctx.allowedChassis && !ctx.allowedChassis.includes(bp.chassis)) {
    errors.push(`CHASSIS_LOCKED:${bp.chassis}`);
  }

  const tier: 1 | 2 = armor.tier === 2 || weapon.tier === 2 ? 2 : 1;
  if (tier === 2) {
    if (!ctx.crystalsEnabled) {
      errors.push('TIER2_REQUIRES_CRYSTALS');
    } else if (ctx.labRequiredForT2 && !ctx.hasLab) {
      errors.push('TIER2_REQUIRES_LAB');
    }
  }

  const mass = chassis.mass + armor.mass + weapon.mass + drive.mass + mod.mass;
  const powerCap = chassis.powerCap + mod.powerBonus;
  const powerUsed = weapon.powerUse + drive.powerUse + mod.powerUse;
  const volumeCap = chassis.volumeCap;
  const volumeUsed = armor.volume + weapon.volume + drive.volume + mod.volume;

  if (powerUsed > powerCap) {
    errors.push(`POWER_EXCEEDED:${powerUsed}/${powerCap}`);
  }
  if (volumeUsed > volumeCap) {
    errors.push(`VOLUME_EXCEEDED:${volumeUsed}/${volumeCap}`);
  }

  // Stability rule: weapon can be mounted if chassis.stability >= weapon.minStability - 1,
  // but if below minStability, weapon requires stopping/deploying; if gap >= 2 (e.g. railgun on light), invalid!
  let needsDeploy = weapon.needsDeploy;
  let deployTime = weapon.deployTime;
  if (chassis.stability < weapon.minStability - 1) {
    errors.push(`STABILITY_TOO_LOW:${chassis.stability}/${weapon.minStability}`);
  } else if (chassis.stability < weapon.minStability) {
    needsDeploy = true;
    deployTime = Math.max(deployTime, 0.85);
    warnings.push('UNSTABLE_DEPLOY_REQUIRED');
  }

  const hp = chassis.baseHp + armor.hpBonus;
  const speedRaw = (drive.thrust / Math.max(18, mass)) * chassis.agility;
  const speed = Math.max(1.4, Math.min(8.6, speedRaw));
  const accel = Math.max(2.5, speed * 2.2);

  if (speed < 2.5) {
    warnings.push('LOW_SPEED');
  }

  const dps = weapon.damage * weapon.fireRate;
  const coolingPerSec = Math.max(4, chassis.baseCooling + mod.coolingBonus - drive.heatPerSec);
  const heatGenPerSec = weapon.heatPerShot * weapon.fireRate;
  const overheatRatio = heatGenPerSec / coolingPerSec;
  if (overheatRatio > 1.08) {
    warnings.push('OVERHEAT_RISK');
  }

  const metal =
    chassis.cost.metal +
    armor.cost.metal +
    weapon.cost.metal +
    drive.cost.metal +
    mod.cost.metal;
  const components =
    chassis.cost.components +
    armor.cost.components +
    weapon.cost.components +
    drive.cost.components +
    mod.cost.components;
  const crystals =
    (ctx.crystalsEnabled ? chassis.crystalCostWhenEnabled : 0) +
    (ctx.crystalsEnabled ? armor.cost.crystals + weapon.cost.crystals : 0);

  const cost: ResourceCost = { metal, components, crystals };
  const costScore = Math.round(metal + components * 1.4 + crystals * 2.8);
  const buildTime = Number(
    (
      chassis.buildTime +
      armor.buildTime +
      weapon.buildTime +
      drive.buildTime +
      mod.buildTime
    ).toFixed(1),
  );

  // Normalized 0..100 ratings for mockup HUD segmented bars
  const effectiveHp = hp / (1 - armor.frontDr * 0.7);
  const armorRating = Math.min(100, Math.max(10, Math.round((effectiveHp / 560) * 100)));
  const firepowerRating = Math.min(
    100,
    Math.max(
      12,
      Math.round(((dps * (1 + weapon.armorPierce * 0.45) + weapon.range * 0.9) / 76) * 100),
    ),
  );
  const speedRating = Math.min(100, Math.max(10, Math.round((speed / 8.0) * 100)));

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    hp,
    frontDr: armor.frontDr,
    sideDr: armor.sideDr,
    armorRating,
    firepowerRating,
    speedRating,
    dps: Number(dps.toFixed(1)),
    damage: weapon.damage,
    fireRate: weapon.fireRate,
    range: weapon.range,
    minRange: weapon.minRange,
    splash: weapon.splash,
    armorPierce: weapon.armorPierce,
    indirect: weapon.indirect,
    needsDeploy,
    deployTime,
    speed: Number(speed.toFixed(2)),
    accel: Number(accel.toFixed(2)),
    mass,
    powerUsed,
    powerCap,
    volumeUsed,
    volumeCap,
    heatCapacity: chassis.heatCap,
    heatPerShot: weapon.heatPerShot,
    coolingPerSec: Number(coolingPerSec.toFixed(1)),
    overheatRatio: Number(overheatRatio.toFixed(2)),
    vision: Math.round(chassis.vision * mod.visionMult),
    clearance: chassis.clearance,
    swampMult: chassis.swampMult,
    buildTime,
    cost,
    costScore,
    tier,
  };
}

export function createDefaultPlayerBlueprint(): RobotBlueprint {
  return {
    id: 'bp-mk1',
    name: 'Mk-1 Vanguard',
    chassis: 'medium',
    armor: 'light_alloy',
    weapon: 'autocannon',
    drive: 'standard_drive',
    module: 'none',
  };
}

export function createLightScoutBlueprint(id = 'bp-scout'): RobotBlueprint {
  return {
    id,
    name: 'Mk-1 Striker',
    chassis: 'light',
    armor: 'light_alloy',
    weapon: 'autocannon',
    drive: 'standard_drive',
    module: 'none',
  };
}

export function createHeavyTankBlueprint(id = 'bp-tank'): RobotBlueprint {
  return {
    id,
    name: 'Mk-3 Bastion',
    chassis: 'heavy',
    armor: 'heavy_frontal',
    weapon: 'long_cannon',
    drive: 'heavy_torque',
    module: 'cooler',
  };
}

export function createArtilleryBlueprint(id = 'bp-arty'): RobotBlueprint {
  return {
    id,
    name: 'Mk-2 Howitzer',
    chassis: 'medium',
    armor: 'composite',
    weapon: 'mortar',
    drive: 'standard_drive',
    module: 'cooler',
  };
}
