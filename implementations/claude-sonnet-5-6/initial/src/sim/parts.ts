// Catalog of allowed parts. Agents may only pick from these ids; all numbers live here.

export type ChassisId = 'light' | 'medium' | 'heavy';
export type ArmorId = 'none' | 'plate' | 'front' | 'heavy' | 'reactive';
export type WeaponId = 'mg' | 'cannon' | 'long' | 'mortar' | 'plasma' | 'rail';
export type DriveId = 'standard' | 'turbo';
export type ModuleId = 'reactor' | 'cooling' | 'radar';

export interface ChassisDef {
  hp: number;
  mass: number;
  maxMass: number;
  volume: number;
  power: number;
  cooling: number;
  stability: number;
  thrust: number;
  maxSpeed: number;
  radius: number;
  sight: number;
  metal: number;
  comp: number;
  crystals: number;
  buildSec: number;
  supply: number;
  /** multiplier for armour mass and price */
  size: number;
  /** a small hull cannot carry thick plates: multiplier for flat damage reduction */
  armorScale: number;
}

export const CHASSIS: Record<ChassisId, ChassisDef> = {
  light: {
    hp: 110, mass: 10, maxMass: 27, volume: 11, power: 11, cooling: 7, stability: 1,
    thrust: 82, maxSpeed: 7.5, radius: 0.8, sight: 24,
    metal: 34, comp: 4, crystals: 0, buildSec: 2.5, supply: 1, size: 1, armorScale: 0.55,
  },
  medium: {
    hp: 238, mass: 18, maxMass: 50, volume: 17, power: 20, cooling: 10, stability: 2,
    thrust: 135, maxSpeed: 6, radius: 1.05, sight: 20,
    metal: 77, comp: 10, crystals: 0, buildSec: 4.5, supply: 2, size: 1.8, armorScale: 0.7,
  },
  heavy: {
    hp: 479, mass: 32, maxMass: 92, volume: 26, power: 30, cooling: 13, stability: 3,
    thrust: 215, maxSpeed: 4.6, radius: 1.4, sight: 18,
    metal: 127, comp: 20, crystals: 20, buildSec: 8, supply: 3, size: 3, armorScale: 1.15,
  },
};

export interface ArmorDef {
  /** flat damage reduction per hit, by arc */
  front: number;
  side: number;
  rear: number;
  hpBonus: number;
  /** multiplier for explosive damage */
  explosive: number;
  mass: number;
  volume: number;
  metal: number;
  comp: number;
  crystals: number;
  tier: 1 | 2;
}

export const ARMOR: Record<ArmorId, ArmorDef> = {
  none: { front: 0, side: 0, rear: 0, hpBonus: 0, explosive: 1, mass: 0, volume: 0, metal: 0, comp: 0, crystals: 0, tier: 1 },
  plate: { front: 2.5, side: 2.5, rear: 2.5, hpBonus: 0.3, explosive: 1, mass: 3.5, volume: 1, metal: 16, comp: 0, crystals: 0, tier: 1 },
  front: { front: 9, side: 1.5, rear: 0.5, hpBonus: 0.22, explosive: 1, mass: 4.5, volume: 1, metal: 15, comp: 0, crystals: 0, tier: 1 },
  heavy: { front: 9, side: 6, rear: 4, hpBonus: 0.65, explosive: 0.9, mass: 9.5, volume: 2, metal: 46, comp: 0, crystals: 0, tier: 1 },
  reactive: { front: 7, side: 7, rear: 7, hpBonus: 0.45, explosive: 0.45, mass: 6, volume: 2, metal: 34, comp: 6, crystals: 10, tier: 2 },
};

export interface WeaponDef {
  range: number;
  minRange: number;
  damage: number;
  interval: number;
  pierce: number;
  splash: number;
  explosive: boolean;
  indirect: boolean;
  /** must stand still (deploy) to fire */
  deploy: number;
  projectileSpeed: number;
  mass: number;
  volume: number;
  power: number;
  heat: number;
  recoil: number;
  metal: number;
  comp: number;
  crystals: number;
  tier: 1 | 2;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  mg: {
    range: 9, minRange: 0, damage: 10, interval: 0.3, pierce: 0, splash: 0, explosive: false,
    indirect: false, deploy: 0, projectileSpeed: 45,
    mass: 2, volume: 2, power: 2, heat: 4, recoil: 1, metal: 8, comp: 5, crystals: 0, tier: 1,
  },
  cannon: {
    range: 14, minRange: 0, damage: 24, interval: 1.6, pierce: 4, splash: 0, explosive: false,
    indirect: false, deploy: 0, projectileSpeed: 34,
    mass: 5, volume: 4, power: 4, heat: 5, recoil: 1, metal: 23, comp: 12, crystals: 0, tier: 1,
  },
  long: {
    range: 22, minRange: 3, damage: 70, interval: 3.4, pierce: 7, splash: 0, explosive: false,
    indirect: false, deploy: 0.6, projectileSpeed: 48,
    mass: 10, volume: 7, power: 7, heat: 7, recoil: 2, metal: 40, comp: 27, crystals: 0, tier: 1,
  },
  mortar: {
    range: 25, minRange: 8, damage: 48, interval: 3.1, pierce: 3, splash: 3.6, explosive: true,
    indirect: true, deploy: 1, projectileSpeed: 15,
    mass: 9, volume: 7, power: 5, heat: 6, recoil: 2, metal: 31, comp: 15, crystals: 0, tier: 1,
  },
  plasma: {
    range: 12, minRange: 0, damage: 19, interval: 0.55, pierce: 9, splash: 0, explosive: false,
    indirect: false, deploy: 0, projectileSpeed: 30,
    mass: 5, volume: 4, power: 8, heat: 11, recoil: 1, metal: 14, comp: 30, crystals: 15, tier: 2,
  },
  rail: {
    range: 24, minRange: 4, damage: 170, interval: 4.5, pierce: 40, splash: 0, explosive: false,
    indirect: false, deploy: 0.8, projectileSpeed: 110,
    mass: 11, volume: 8, power: 14, heat: 9, recoil: 3, metal: 40, comp: 46, crystals: 25, tier: 2,
  },
};

export interface DriveDef {
  thrust: number;
  speedCap: number;
  mass: number;
  volume: number;
  power: number;
  heat: number;
  metal: number;
  comp: number;
}

/** mass, power, metal, comp are multiplied by chassis size (power by a softer factor) */
export const DRIVES: Record<DriveId, DriveDef> = {
  standard: { thrust: 1, speedCap: 1, mass: 2, volume: 3, power: 4, heat: 1, metal: 0, comp: 0 },
  turbo: { thrust: 1.65, speedCap: 1.3, mass: 3, volume: 5, power: 8, heat: 3, metal: 8, comp: 12 },
};

export interface ModuleDef {
  mass: number;
  volume: number;
  power: number;
  metal: number;
  comp: number;
  addPower: number;
  addCooling: number;
  sightMult: number;
}

export const MODULES: Record<ModuleId, ModuleDef> = {
  reactor: { mass: 3, volume: 3, power: 0, metal: 14, comp: 10, addPower: 9, addCooling: 0, sightMult: 1 },
  cooling: { mass: 2, volume: 3, power: 0, metal: 4, comp: 8, addPower: 0, addCooling: 6, sightMult: 1 },
  radar: { mass: 1, volume: 2, power: 2, metal: 4, comp: 14, addPower: 0, addCooling: 0, sightMult: 1.3 },
};

export const CHASSIS_IDS = Object.keys(CHASSIS) as ChassisId[];
export const ARMOR_IDS = Object.keys(ARMOR) as ArmorId[];
export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];
export const DRIVE_IDS = Object.keys(DRIVES) as DriveId[];
export const MODULE_IDS = Object.keys(MODULES) as ModuleId[];
export const MAX_MODULES = 2;
