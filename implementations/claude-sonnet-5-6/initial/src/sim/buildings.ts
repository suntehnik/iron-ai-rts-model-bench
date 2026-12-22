import type { BuildingType } from './types.ts';

export interface BuildingDef {
  hp: number;
  /** half of the square footprint, in cells */
  half: number;
  metal: number;
  comp: number;
  crystals: number;
  buildSec: number;
  power: number;
  sight: number;
}

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  hq: { hp: 3200, half: 4, metal: 0, comp: 0, crystals: 0, buildSec: 60, power: 0, sight: 24 },
  factory: { hp: 1100, half: 3, metal: 280, comp: 40, crystals: 0, buildSec: 28, power: 50, sight: 18 },
  power: { hp: 600, half: 2, metal: 140, comp: 0, crystals: 0, buildSec: 18, power: 0, sight: 18 },
  turret: { hp: 520, half: 1.5, metal: 120, comp: 30, crystals: 0, buildSec: 14, power: 20, sight: 18 },
  dock: { hp: 600, half: 2, metal: 140, comp: 20, crystals: 0, buildSec: 15, power: 60, sight: 18 },
  radar: { hp: 420, half: 1.5, metal: 160, comp: 40, crystals: 20, buildSec: 18, power: 40, sight: 40 },
  dropoff: { hp: 650, half: 2, metal: 180, comp: 0, crystals: 0, buildSec: 15, power: 10, sight: 18 },
  lab: { hp: 700, half: 2.5, metal: 250, comp: 80, crystals: 40, buildSec: 30, power: 50, sight: 18 },
  arty: { hp: 600, half: 2, metal: 220, comp: 60, crystals: 30, buildSec: 24, power: 40, sight: 18 },
};

export const HQ_POWER = 80;
export const PLANT_POWER = 120;

export const TURRET_WEAPON = { range: 15, minRange: 0, damage: 17.5, interval: 0.5, pierce: 3, splash: 0 };
export const ARTY_WEAPON = { range: 28, minRange: 8, damage: 60, interval: 4, pierce: 3, splash: 3 };
export const HQ_WEAPON = { range: 14, minRange: 0, damage: 22, interval: 0.7, pierce: 5, splash: 0 };
export const DOCK_RADIUS = 7;
export const DOCK_REPAIR = 25;
export const HQ_REPAIR = 9;
export const MAX_SITES = 2;
export const CANCEL_REFUND = 0.75;
