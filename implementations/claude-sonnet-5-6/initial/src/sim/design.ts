// Derived robot characteristics and validation of physical limits.
import {
  ARMOR, ARMOR_IDS, CHASSIS, CHASSIS_IDS, DRIVES, DRIVE_IDS, MAX_MODULES, MODULES, MODULE_IDS,
  WEAPONS, WEAPON_IDS,
} from './parts.ts';
import type { ArmorId, ChassisId, DriveId, ModuleId, WeaponId } from './parts.ts';

export interface Design {
  chassis: ChassisId;
  armor: ArmorId;
  weapon: WeaponId;
  drive: DriveId;
  modules: ModuleId[];
}

/** Rules that depend on the match, not on the parts. */
export interface DesignRules {
  /** crystals exist on this map: heavy chassis and tier-2 parts cost them */
  crystals: boolean;
  /** tier-2 parts are available at all */
  tier2: boolean;
  /** a finished laboratory is required for tier-2 parts */
  needLab: boolean;
  hasLab: boolean;
  allowedChassis: ChassisId[];
}

export const BASIC_RULES: DesignRules = {
  crystals: false, tier2: false, needLab: false, hasLab: false,
  allowedChassis: ['light', 'medium', 'heavy'],
};

export interface Cost {
  metal: number;
  comp: number;
  crystals: number;
}

export interface Stats {
  hp: number;
  armorFront: number;
  armorSide: number;
  armorRear: number;
  explosiveMult: number;
  mass: number;
  maxMass: number;
  volume: number;
  maxVolume: number;
  power: number;
  maxPower: number;
  heat: number;
  cooling: number;
  /** 0..1, share of the nominal rate of fire that cooling sustains */
  fireRate: number;
  speed: number;
  accel: number;
  range: number;
  minRange: number;
  damage: number;
  interval: number;
  pierce: number;
  splash: number;
  explosive: boolean;
  indirect: boolean;
  deploy: number;
  projectileSpeed: number;
  dps: number;
  sight: number;
  radius: number;
  supply: number;
  buildSec: number;
  cost: Cost;
}

export type Problem =
  | { code: 'mass'; value: number; max: number }
  | { code: 'volume'; value: number; max: number }
  | { code: 'power'; value: number; max: number }
  | { code: 'stability'; value: number; max: number }
  | { code: 'modules'; value: number; max: number }
  | { code: 'chassisLocked'; part: ChassisId }
  | { code: 'tierLocked'; part: ArmorId | WeaponId }
  | { code: 'needLab'; part: ArmorId | WeaponId }
  | { code: 'unknownPart'; part: string };

export function computeStats(d: Design, rules: DesignRules = BASIC_RULES): Stats {
  const c = CHASSIS[d.chassis];
  const a = ARMOR[d.armor];
  const w = WEAPONS[d.weapon];
  const dr = DRIVES[d.drive];
  const mods = d.modules.map((m) => MODULES[m]);
  const sum = (f: (m: (typeof mods)[number]) => number) => mods.reduce((s, m) => s + f(m), 0);
  const powerSize = 1 + (c.size - 1) * 0.5;

  const armorMass = a.mass * c.size;
  const driveMass = dr.mass * c.size;
  const mass = c.mass + armorMass + w.mass + driveMass + sum((m) => m.mass);
  const volume = a.volume + w.volume + dr.volume + sum((m) => m.volume);
  const power = w.power + Math.round(dr.power * powerSize) + sum((m) => m.power);
  const maxPower = c.power + sum((m) => m.addPower);
  const heat = w.heat + dr.heat;
  const cooling = c.cooling + sum((m) => m.addCooling);
  const fireRate = Math.min(1, cooling / heat);
  const thrust = c.thrust * dr.thrust;
  const speed = Math.min(c.maxSpeed * dr.speedCap, thrust / mass);
  const cost: Cost = {
    metal: Math.round(c.metal + a.metal * c.size + w.metal + dr.metal * c.size + sum((m) => m.metal)),
    comp: Math.round(c.comp + a.comp * c.size + w.comp + dr.comp * c.size + sum((m) => m.comp)),
    crystals: rules.crystals ? c.crystals + a.crystals + w.crystals : 0,
  };
  const interval = w.interval / fireRate;
  return {
    hp: Math.round(c.hp * (1 + a.hpBonus)),
    armorFront: Math.round(a.front * c.armorScale * 10) / 10,
    armorSide: Math.round(a.side * c.armorScale * 10) / 10,
    armorRear: Math.round(a.rear * c.armorScale * 10) / 10,
    explosiveMult: a.explosive,
    mass: Math.round(mass * 10) / 10,
    maxMass: c.maxMass,
    volume,
    maxVolume: c.volume,
    power,
    maxPower,
    heat,
    cooling,
    fireRate,
    speed: Math.round(speed * 100) / 100,
    accel: thrust / mass,
    range: w.range,
    minRange: w.minRange,
    damage: w.damage,
    interval,
    pierce: w.pierce,
    splash: w.splash,
    explosive: w.explosive,
    indirect: w.indirect,
    deploy: w.deploy,
    projectileSpeed: w.projectileSpeed,
    dps: Math.round((w.damage / interval) * 10) / 10,
    sight: c.sight * mods.reduce((s, m) => s * m.sightMult, 1),
    radius: c.radius,
    supply: c.supply,
    buildSec: Math.round((c.buildSec + (cost.metal + cost.comp * 2) / 45) * 10) / 10,
    cost,
  };
}

export function isKnownDesign(d: Design): Problem | null {
  if (!CHASSIS_IDS.includes(d.chassis)) return { code: 'unknownPart', part: String(d.chassis) };
  if (!ARMOR_IDS.includes(d.armor)) return { code: 'unknownPart', part: String(d.armor) };
  if (!WEAPON_IDS.includes(d.weapon)) return { code: 'unknownPart', part: String(d.weapon) };
  if (!DRIVE_IDS.includes(d.drive)) return { code: 'unknownPart', part: String(d.drive) };
  if (!Array.isArray(d.modules)) return { code: 'unknownPart', part: String(d.modules) };
  for (const m of d.modules) if (!MODULE_IDS.includes(m)) return { code: 'unknownPart', part: String(m) };
  return null;
}

export function validateDesign(d: Design, rules: DesignRules = BASIC_RULES): Problem[] {
  const unknown = isKnownDesign(d);
  if (unknown) return [unknown];
  const out: Problem[] = [];
  const s = computeStats(d, rules);
  if (!rules.allowedChassis.includes(d.chassis)) out.push({ code: 'chassisLocked', part: d.chassis });
  for (const [part, tier] of [[d.armor, ARMOR[d.armor].tier], [d.weapon, WEAPONS[d.weapon].tier]] as const) {
    if (tier === 2) {
      if (!rules.tier2) out.push({ code: 'tierLocked', part });
      else if (rules.needLab && !rules.hasLab) out.push({ code: 'needLab', part });
    }
  }
  if (d.modules.length > MAX_MODULES || new Set(d.modules).size !== d.modules.length)
    out.push({ code: 'modules', value: d.modules.length, max: MAX_MODULES });
  if (s.mass > s.maxMass) out.push({ code: 'mass', value: s.mass, max: s.maxMass });
  if (s.volume > s.maxVolume) out.push({ code: 'volume', value: s.volume, max: s.maxVolume });
  if (s.power > s.maxPower) out.push({ code: 'power', value: s.power, max: s.maxPower });
  if (WEAPONS[d.weapon].recoil > CHASSIS[d.chassis].stability)
    out.push({ code: 'stability', value: WEAPONS[d.weapon].recoil, max: CHASSIS[d.chassis].stability });
  return out;
}

export function designKey(d: Design): string {
  return `${d.chassis}-${d.armor}-${d.weapon}-${d.drive}-${[...d.modules].sort().join('+') || 'none'}`;
}

export function sameDesign(a: Design, b: Design): boolean {
  return designKey(a) === designKey(b);
}

export function cloneDesign(d: Design): Design {
  return { chassis: d.chassis, armor: d.armor, weapon: d.weapon, drive: d.drive, modules: [...d.modules] };
}

/** Every physically valid design under the given rules. */
export function allDesigns(rules: DesignRules): Design[] {
  const moduleSets: ModuleId[][] = [[]];
  MODULE_IDS.forEach((m, i) => {
    moduleSets.push([m]);
    for (const n of MODULE_IDS.slice(i + 1)) moduleSets.push([m, n]);
  });
  const out: Design[] = [];
  for (const chassis of CHASSIS_IDS)
    for (const armor of ARMOR_IDS)
      for (const weapon of WEAPON_IDS)
        for (const drive of DRIVE_IDS)
          for (const modules of moduleSets) {
            const d = { chassis, armor, weapon, drive, modules: [...modules] };
            if (validateDesign(d, rules).length === 0) out.push(d);
          }
  return out;
}

export const START_DESIGN: Design = { chassis: 'light', armor: 'none', weapon: 'mg', drive: 'standard', modules: [] };
