/** Parts catalog. The LLM may only pick from these ids; the engine computes all stats. */
export type ChassisId = 'light' | 'medium' | 'heavy';
export type ArmorId = 'none' | 'plates' | 'reinforced' | 'heavy' | 'reactive';
export type WeaponId = 'blaster' | 'cannon' | 'plasma' | 'railgun' | 'howitzer';
export type EngineId = 'std' | 'turbo';
export type ModuleId = 'none' | 'radar' | 'cooler';

export interface Design {
  chassis: ChassisId;
  armor: ArmorId;
  weapon: WeaponId;
  engine: EngineId;
  module: ModuleId;
}

export interface Cost { metal: number; comp: number; cry: number }

export const CHASSIS: Record<ChassisId, {
  mass: number; hp: number; volume: number; baseSpeed: number; heatCap: number;
  vision: number; cost: Cost; tier: number;
}> = {
  light:  { mass: 8,  hp: 60,  volume: 10, baseSpeed: 3.2, heatCap: 10, vision: 24, cost: { metal: 20, comp: 0,  cry: 0 },  tier: 1 },
  medium: { mass: 14, hp: 110, volume: 16, baseSpeed: 2.6, heatCap: 14, vision: 20, cost: { metal: 35, comp: 10, cry: 0 },  tier: 1 },
  heavy:  { mass: 24, hp: 200, volume: 24, baseSpeed: 2.0, heatCap: 18, vision: 18, cost: { metal: 60, comp: 20, cry: 20 }, tier: 1 },
};

export const ARMOR: Record<ArmorId, {
  mass: number; hp: number; volume: number; reduction: number; cost: Cost; tier: number;
}> = {
  none:       { mass: 0,  hp: 0,   volume: 0, reduction: 0,    cost: { metal: 0,  comp: 0,  cry: 0 },  tier: 1 },
  plates:     { mass: 4,  hp: 40,  volume: 2, reduction: 0,    cost: { metal: 10, comp: 0,  cry: 0 },  tier: 1 },
  reinforced: { mass: 9,  hp: 90,  volume: 4, reduction: 0.05, cost: { metal: 20, comp: 5,  cry: 0 },  tier: 1 },
  heavy:      { mass: 16, hp: 180, volume: 7, reduction: 0.10, cost: { metal: 35, comp: 10, cry: 0 },  tier: 1 },
  reactive:   { mass: 10, hp: 140, volume: 4, reduction: 0.25, cost: { metal: 30, comp: 20, cry: 15 }, tier: 2 },
};

export const WEAPON: Record<WeaponId, {
  mass: number; volume: number; power: number; range: number; dps: number;
  interval: number; heatPerShot: number; indirect: boolean; mustStop: boolean;
  minRange: number; aoe: number; minChassis: ChassisId; cost: Cost; tier: number;
}> = {
  blaster:  { mass: 3,  volume: 2, power: 8,  range: 6,  dps: 12, interval: 0.5, heatPerShot: 1.5, indirect: false, mustStop: false, minRange: 0, aoe: 0,   minChassis: 'light',  cost: { metal: 15, comp: 5,  cry: 0 },  tier: 1 },
  cannon:   { mass: 8,  volume: 5, power: 15, range: 12, dps: 22, interval: 1.2, heatPerShot: 4,   indirect: false, mustStop: false, minRange: 0, aoe: 0,   minChassis: 'medium', cost: { metal: 30, comp: 15, cry: 0 },  tier: 1 },
  plasma:   { mass: 6,  volume: 4, power: 25, range: 8,  dps: 35, interval: 0.7, heatPerShot: 6,   indirect: false, mustStop: false, minRange: 0, aoe: 0,   minChassis: 'medium', cost: { metal: 40, comp: 30, cry: 15 }, tier: 2 },
  railgun:  { mass: 14, volume: 8, power: 30, range: 18, dps: 30, interval: 2.0, heatPerShot: 7,   indirect: false, mustStop: true,  minRange: 0, aoe: 0,   minChassis: 'heavy',  cost: { metal: 50, comp: 35, cry: 25 }, tier: 2 },
  howitzer: { mass: 12, volume: 7, power: 18, range: 20, dps: 18, interval: 2.5, heatPerShot: 5,   indirect: true,  mustStop: true,  minRange: 6, aoe: 2.2, minChassis: 'medium', cost: { metal: 45, comp: 25, cry: 15 }, tier: 2 },
};

export const ENGINE: Record<EngineId, {
  mass: number; volume: number; supply: number; thrust: number; cost: Cost; tier: number;
}> = {
  std:   { mass: 3, volume: 3, supply: 20, thrust: 14, cost: { metal: 10, comp: 0,  cry: 0 }, tier: 1 },
  turbo: { mass: 5, volume: 5, supply: 35, thrust: 26, cost: { metal: 20, comp: 10, cry: 0 }, tier: 1 },
};

export const MODULE: Record<ModuleId, {
  mass: number; volume: number; power: number; cost: Cost; tier: number;
}> = {
  none:   { mass: 0, volume: 0, power: 0, cost: { metal: 0,  comp: 0,  cry: 0 },  tier: 1 },
  radar:  { mass: 2, volume: 2, power: 5, cost: { metal: 15, comp: 10, cry: 0 },  tier: 1 },
  cooler: { mass: 3, volume: 3, power: 3, cost: { metal: 10, comp: 5,  cry: 0 },  tier: 1 },
};

export const DRIVE_POWER = 4; // base drive consumption
export const COOL_RATE = 3;   // heat units per second
export const HEAT_RESUME = 0.5; // resume firing below cap*this

export interface Stats {
  hp: number; speed: number; dps: number; range: number; minRange: number;
  indirect: boolean; mustStop: boolean; aoe: number; interval: number;
  shotDamage: number; heatPerShot: number; heatCap: number;
  mass: number; powerUse: number; powerSupply: number; volumeUse: number; volumeCap: number;
  reduction: number; vision: number; cost: Cost; buildTime: number;
}

export interface DesignLimits { tier2: boolean; crystals: boolean; chassis: ChassisId[] }

export function designCost(d: Design, crystals: boolean): Cost {
  const parts = [CHASSIS[d.chassis].cost, ARMOR[d.armor].cost, WEAPON[d.weapon].cost, ENGINE[d.engine].cost, MODULE[d.module].cost];
  const c = { metal: 0, comp: 0, cry: 0 };
  for (const p of parts) { c.metal += p.metal; c.comp += p.comp; c.cry += p.cry; }
  if (!crystals) { c.comp += c.cry; c.cry = 0; } // flat arena: crystal prices fold into components
  return c;
}

export function computeStats(d: Design, crystals: boolean): Stats {
  const ch = CHASSIS[d.chassis], ar = ARMOR[d.armor], w = WEAPON[d.weapon], en = ENGINE[d.engine], mo = MODULE[d.module];
  const mass = ch.mass + ar.mass + w.mass + en.mass + mo.mass;
  const speed = ch.baseSpeed * Math.min(1.3, Math.max(0.35, en.thrust / mass));
  const powerUse = DRIVE_POWER + w.power + mo.power;
  const volumeUse = en.volume + w.volume + ar.volume + mo.volume;
  const heatCap = ch.heatCap + (d.module === 'cooler' ? 12 : 0);
  const cost = designCost(d, crystals);
  const buildTime = 2 + cost.metal / 12 + cost.comp / 8;
  const vision = ch.vision * (d.module === 'radar' ? 1.3 : 1);
  return {
    hp: ch.hp + ar.hp, speed, dps: w.dps, range: w.range, minRange: w.minRange,
    indirect: w.indirect, mustStop: w.mustStop, aoe: w.aoe, interval: w.interval,
    shotDamage: w.dps * w.interval, heatPerShot: w.heatPerShot, heatCap,
    mass, powerUse, powerSupply: en.supply, volumeUse, volumeCap: ch.volume,
    reduction: ar.reduction, vision, cost, buildTime,
  };
}

const CHASSIS_ORDER: ChassisId[] = ['light', 'medium', 'heavy'];

export function validateDesign(d: Design, limits: DesignLimits): { ok: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!CHASSIS[d.chassis] || !ARMOR[d.armor] || !WEAPON[d.weapon] || !ENGINE[d.engine] || !MODULE[d.module]) {
    return { ok: false, errors: ['unknown-part'], warnings };
  }
  if (!limits.chassis.includes(d.chassis)) errors.push('chassis-locked');
  const tiers = [CHASSIS[d.chassis].tier, ARMOR[d.armor].tier, WEAPON[d.weapon].tier, ENGINE[d.engine].tier, MODULE[d.module].tier];
  if (!limits.tier2 && Math.max(...tiers) > 1) errors.push('tier2-locked');
  const s = computeStats(d, limits.crystals);
  if (s.volumeUse > s.volumeCap) errors.push('volume-exceeded');
  if (s.powerUse > s.powerSupply) errors.push('power-exceeded');
  if (CHASSIS_ORDER.indexOf(d.chassis) < CHASSIS_ORDER.indexOf(WEAPON[d.weapon].minChassis)) errors.push('chassis-too-light');
  if (s.speed < 1.0) warnings.push('very-slow');
  if (s.heatPerShot / s.interval > COOL_RATE + 1.5) warnings.push('overheats-fast');
  if (s.cost.metal >= 120) warnings.push('expensive');
  return { ok: errors.length === 0, errors, warnings };
}

export const DEFAULT_DESIGN: Design = { chassis: 'light', armor: 'plates', weapon: 'blaster', engine: 'std', module: 'none' };

export function designEqual(a: Design, b: Design): boolean {
  return a.chassis === b.chassis && a.armor === b.armor && a.weapon === b.weapon && a.engine === b.engine && a.module === b.module;
}

/** Normalized 0..1 bars for the UI (armor / power / speed). */
export function statBars(s: Stats): { armor: number; power: number; speed: number } {
  return {
    armor: Math.min(1, (s.hp * (1 + s.reduction * 2)) / 450),
    power: Math.min(1, (s.dps * (1 + s.range / 12)) / 70),
    speed: Math.min(1, s.speed / 4.2),
  };
}
