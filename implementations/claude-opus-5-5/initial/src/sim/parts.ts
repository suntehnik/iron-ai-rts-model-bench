/**
 * Robot parts catalog, stat calculation, validation and the compromise resolver.
 * The LLM may only pick part ids from this catalog; all numbers are computed here.
 */

export type ChassisId = 'light' | 'medium' | 'heavy';
export type ArmorId = 'none' | 'light' | 'heavy' | 'reactive';
export type WeaponId = 'mg' | 'laser' | 'cannon' | 'longcannon' | 'howitzer' | 'plasma' | 'railgun';
export type DriveId = 'wheels' | 'tracks';
export type ModuleId = 'cooler' | 'battery' | 'radar';

export interface Design {
  name: string;
  chassis: ChassisId;
  armor: ArmorId;
  weapon: WeaponId;
  drive: DriveId;
  modules: ModuleId[];
}

export interface Cost {
  metal: number;
  comp: number;
  crystal: number;
}

interface PartBase {
  mass: number;
  volume: number;
  metal: number;
  comp: number;
  crystal: number;
  tier: 1 | 2;
}

export interface ChassisDef extends PartBase {
  hp: number;
  capacity: number;
  stability: number;
  vision: number;
  radius: number;
  speedMul: number;
  baseBuild: number;
  dissipation: number;
}
export interface ArmorDef extends PartBase {
  armor: number;
  hp: number;
  splashReduce: number;
}
export interface WeaponDef extends PartBase {
  dmg: number;
  cooldown: number;
  range: number;
  minRange: number;
  power: number;
  heat: number;
  stability: number;
  deploy: boolean;
  indirect: boolean;
  splash: number;
  pierce: number;
}
export interface DriveDef extends PartBase {
  power: number;
  thrust: number;
  maxSpeed: number;
}
export interface ModuleDef extends PartBase {
  power: number;
  cooling: number;
  battery: number;
  visionMul: number;
}

export const CHASSIS: Record<ChassisId, ChassisDef> = {
  light: { hp: 70, mass: 3, volume: 0, capacity: 7, stability: 1, vision: 24, radius: 0.45, speedMul: 1.15, baseBuild: 3, dissipation: 4, metal: 30, comp: 0, crystal: 0, tier: 1 },
  medium: { hp: 130, mass: 6, volume: 0, capacity: 10, stability: 2, vision: 20, radius: 0.6, speedMul: 1.0, baseBuild: 4.5, dissipation: 5, metal: 55, comp: 5, crystal: 0, tier: 1 },
  heavy: { hp: 230, mass: 10, volume: 0, capacity: 13, stability: 3, vision: 18, radius: 0.8, speedMul: 0.9, baseBuild: 6.5, dissipation: 6, metal: 90, comp: 10, crystal: 20, tier: 1 },
};

export const ARMOR: Record<ArmorId, ArmorDef> = {
  none: { armor: 0, hp: 0, splashReduce: 0, mass: 0, volume: 0, metal: 0, comp: 0, crystal: 0, tier: 1 },
  light: { armor: 2, hp: 25, splashReduce: 0, mass: 2, volume: 1, metal: 15, comp: 0, crystal: 0, tier: 1 },
  heavy: { armor: 5, hp: 60, splashReduce: 0.1, mass: 6, volume: 2, metal: 40, comp: 5, crystal: 0, tier: 1 },
  reactive: { armor: 4, hp: 45, splashReduce: 0.45, mass: 3, volume: 2, metal: 35, comp: 15, crystal: 15, tier: 2 },
};

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  mg: { dmg: 4, cooldown: 0.25, range: 6, minRange: 0, power: 2, heat: 1.5, stability: 1, deploy: false, indirect: false, splash: 0, pierce: 0, mass: 1, volume: 1, metal: 10, comp: 5, crystal: 0, tier: 1 },
  laser: { dmg: 9, cooldown: 0.5, range: 8, minRange: 0, power: 6, heat: 6, stability: 1, deploy: false, indirect: false, splash: 0, pierce: 0.5, mass: 1.5, volume: 2, metal: 15, comp: 15, crystal: 0, tier: 1 },
  cannon: { dmg: 22, cooldown: 1.4, range: 9, minRange: 0, power: 3, heat: 8, stability: 2, deploy: false, indirect: false, splash: 0, pierce: 0, mass: 3, volume: 3, metal: 25, comp: 10, crystal: 0, tier: 1 },
  longcannon: { dmg: 34, cooldown: 2.2, range: 13, minRange: 0, power: 4, heat: 12, stability: 2, deploy: true, indirect: false, splash: 0, pierce: 0.1, mass: 5, volume: 4, metal: 40, comp: 20, crystal: 0, tier: 1 },
  howitzer: { dmg: 30, cooldown: 3.0, range: 16, minRange: 4, power: 4, heat: 12, stability: 3, deploy: true, indirect: true, splash: 1.6, pierce: 0, mass: 5, volume: 4, metal: 45, comp: 25, crystal: 0, tier: 1 },
  plasma: { dmg: 16, cooldown: 0.6, range: 8, minRange: 0, power: 8, heat: 10, stability: 1, deploy: false, indirect: false, splash: 0, pierce: 0.6, mass: 2.5, volume: 3, metal: 30, comp: 25, crystal: 15, tier: 2 },
  railgun: { dmg: 60, cooldown: 3.0, range: 16, minRange: 0, power: 10, heat: 18, stability: 2, deploy: true, indirect: false, splash: 0, pierce: 0.7, mass: 5, volume: 4, metal: 50, comp: 35, crystal: 25, tier: 2 },
};

export const DRIVES: Record<DriveId, DriveDef> = {
  wheels: { power: 8, thrust: 30, maxSpeed: 5.0, mass: 1, volume: 2, metal: 10, comp: 5, crystal: 0, tier: 1 },
  tracks: { power: 14, thrust: 60, maxSpeed: 3.4, mass: 3, volume: 3, metal: 25, comp: 10, crystal: 0, tier: 1 },
};

export const MODULES: Record<ModuleId, ModuleDef> = {
  cooler: { power: 0, cooling: 6, battery: 0, visionMul: 1, mass: 1, volume: 1, metal: 5, comp: 5, crystal: 0, tier: 1 },
  battery: { power: 0, cooling: 0, battery: 6, visionMul: 1, mass: 1.5, volume: 1, metal: 5, comp: 10, crystal: 0, tier: 1 },
  radar: { power: 2, cooling: 0, battery: 0, visionMul: 1.3, mass: 0.5, volume: 1, metal: 5, comp: 15, crystal: 0, tier: 1 },
};

export const CHASSIS_IDS = Object.keys(CHASSIS) as ChassisId[];
export const ARMOR_IDS = Object.keys(ARMOR) as ArmorId[];
export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];
export const DRIVE_IDS = Object.keys(DRIVES) as DriveId[];
export const MODULE_IDS = Object.keys(MODULES) as ModuleId[];
export const MAX_MODULES = 2;
export const SPEED_K = 0.55;
export const HEAT_CAP = 100;
export const HEAT_RESUME = 40;

export interface DesignStats {
  hp: number;
  armor: number;
  mass: number;
  volume: number;
  capacity: number;
  powerUse: number;
  powerSupply: number;
  heatPerSec: number;
  dissipation: number;
  speed: number;
  range: number;
  minRange: number;
  dps: number;
  sustainedDps: number;
  vision: number;
  radius: number;
  needsDeploy: boolean;
  deployTime: number;
  indirect: boolean;
  cost: Cost;
  buildTime: number;
  tier: 1 | 2;
  /** normalised 0..1 for UI bars */
  bars: { armor: number; power: number; speed: number; range: number };
}

export interface CalcOptions {
  crystalsEnabled: boolean;
}

function parts(d: Design): PartBase[] {
  return [CHASSIS[d.chassis], ARMOR[d.armor], WEAPONS[d.weapon], DRIVES[d.drive], ...d.modules.map((m) => MODULES[m])];
}

export function designCost(d: Design, opt: CalcOptions): Cost {
  const c: Cost = { metal: 0, comp: 0, crystal: 0 };
  for (const p of parts(d)) {
    c.metal += p.metal;
    c.comp += p.comp;
    c.crystal += p.crystal;
  }
  if (!opt.crystalsEnabled) c.crystal = 0;
  return c;
}

export function costValue(c: Cost): number {
  return c.metal + c.comp * 2 + c.crystal * 3;
}

export function calcStats(d: Design, opt: CalcOptions): DesignStats {
  const ch = CHASSIS[d.chassis];
  const ar = ARMOR[d.armor];
  const wp = WEAPONS[d.weapon];
  const dr = DRIVES[d.drive];
  const mods = d.modules.map((m) => MODULES[m]);
  const ps = parts(d);
  const mass = ps.reduce((s, p) => s + p.mass, 0);
  const volume = ps.reduce((s, p) => s + p.volume, 0);
  const powerUse = wp.power + mods.reduce((s, m) => s + m.power, 0);
  const powerSupply = dr.power + mods.reduce((s, m) => s + m.battery, 0);
  const dissipation = ch.dissipation + mods.reduce((s, m) => s + m.cooling, 0);
  const heatPerSec = wp.heat / wp.cooldown;
  const dps = wp.dmg / wp.cooldown;
  const duty = Math.min(1, dissipation / heatPerSec);
  const speed = Math.min(dr.maxSpeed, dr.thrust / mass) * ch.speedMul * SPEED_K;
  const visionMul = mods.reduce((s, m) => s * m.visionMul, 1);
  const needsDeploy = wp.deploy && (wp.indirect || ch.stability < wp.stability + 1);
  const cost = designCost(d, opt);
  const buildTime = Math.round((ch.baseBuild + mass * 0.3 + (wp.tier === 2 ? 2 : 0)) * 10) / 10;
  const hp = ch.hp + ar.hp;
  const tier = ps.some((p) => p.tier === 2) ? 2 : 1;
  const stats: DesignStats = {
    hp,
    armor: ar.armor,
    mass,
    volume,
    capacity: ch.capacity,
    powerUse,
    powerSupply,
    heatPerSec,
    dissipation,
    speed,
    range: wp.range,
    minRange: wp.minRange,
    dps,
    sustainedDps: dps * duty,
    vision: ch.vision * visionMul,
    radius: ch.radius,
    needsDeploy,
    deployTime: needsDeploy ? 1.0 : 0,
    indirect: wp.indirect,
    cost,
    buildTime,
    tier,
    bars: { armor: 0, power: 0, speed: 0, range: 0 },
  };
  stats.bars = {
    armor: clamp01((hp * (1 + ar.armor / 6)) / 470),
    power: clamp01(stats.sustainedDps / 22),
    speed: clamp01(speed / 3.3),
    range: clamp01(wp.range / 16),
  };
  return stats;
}

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}

export type ViolationCode = 'volume' | 'power' | 'stability' | 'modules' | 'tier2' | 'chassis_locked' | 'duplicate_module' | 'unknown_part' | 'cost' | 'speed_min';

export interface Violation {
  code: ViolationCode;
  detail: string;
}

export interface Availability {
  crystalsEnabled: boolean;
  tier2: boolean;
  chassis: ChassisId[];
}

export const FULL_AVAILABILITY: Availability = { crystalsEnabled: false, tier2: true, chassis: ['light', 'medium', 'heavy'] };

export function validateDesign(d: Design, av: Availability): Violation[] {
  const v: Violation[] = [];
  if (!(d.chassis in CHASSIS) || !(d.armor in ARMOR) || !(d.weapon in WEAPONS) || !(d.drive in DRIVES) || d.modules.some((m) => !(m in MODULES))) {
    return [{ code: 'unknown_part', detail: 'unknown part id' }];
  }
  const s = calcStats(d, av);
  if (s.volume > s.capacity) v.push({ code: 'volume', detail: `${s.volume}/${s.capacity}` });
  if (s.powerUse > s.powerSupply) v.push({ code: 'power', detail: `${s.powerUse}/${s.powerSupply}` });
  if (WEAPONS[d.weapon].stability > CHASSIS[d.chassis].stability) v.push({ code: 'stability', detail: `${d.weapon}@${d.chassis}` });
  if (d.modules.length > MAX_MODULES) v.push({ code: 'modules', detail: `${d.modules.length}/${MAX_MODULES}` });
  if (new Set(d.modules).size !== d.modules.length) v.push({ code: 'duplicate_module', detail: d.modules.join(',') });
  if (s.tier === 2 && !av.tier2) v.push({ code: 'tier2', detail: 'lab required' });
  if (!av.chassis.includes(d.chassis)) v.push({ code: 'chassis_locked', detail: d.chassis });
  return v;
}

export function designSig(d: Design): string {
  return `${d.chassis}/${d.armor}/${d.weapon}/${d.drive}/${[...d.modules].sort().join('+')}`;
}

export function sameDesign(a: Design, b: Design): boolean {
  return designSig(a) === designSig(b);
}

// ---------------------------------------------------------------- resolver

export type Goal = 'armor' | 'power' | 'speed' | 'range' | 'cost' | 'build_time';

export interface DesignRequest {
  name?: string;
  chassis?: ChassisId;
  armor?: ArmorId;
  weapon?: WeaponId;
  drive?: DriveId;
  modules?: ModuleId[];
  /** stats the player wants more of ("cost"/"build_time" mean cheaper/faster) */
  maximize?: Goal[];
  /** stats the player is willing to sacrifice */
  sacrifice?: Goal[];
  maxCostIncreasePct?: number;
  maxCost?: number;
  minSpeed?: number;
}

export interface Resolution {
  design: Design;
  exact: boolean;
  /** human readable list of deviations from what was asked (part slots) */
  deviations: string[];
  reasons: Violation[];
  ok: boolean;
}

let allCombos: Design[] | null = null;
function enumerate(): Design[] {
  if (allCombos) return allCombos;
  const modSets: ModuleId[][] = [[]];
  for (let i = 0; i < MODULE_IDS.length; i++) {
    modSets.push([MODULE_IDS[i]]);
    for (let j = i + 1; j < MODULE_IDS.length; j++) modSets.push([MODULE_IDS[i], MODULE_IDS[j]]);
  }
  const out: Design[] = [];
  for (const chassis of CHASSIS_IDS)
    for (const armor of ARMOR_IDS)
      for (const weapon of WEAPON_IDS)
        for (const drive of DRIVE_IDS)
          for (const modules of modSets) out.push({ name: '', chassis, armor, weapon, drive, modules });
  allCombos = out;
  return out;
}

function goalValue(s: DesignStats, g: Goal): number {
  switch (g) {
    case 'armor':
      return s.bars.armor;
    case 'power':
      return s.bars.power;
    case 'speed':
      return s.bars.speed;
    case 'range':
      return s.bars.range;
    case 'cost':
      return -costValue(s.cost) / 300;
    case 'build_time':
      return -s.buildTime / 15;
  }
}

/**
 * Deterministically finds the closest valid design to a request, honouring
 * hard constraints (cost cap, min speed, availability). This is how the engine
 * produces a "concrete compromise" for contradictory requirements.
 */
export function resolveDesign(base: Design, req: DesignRequest, av: Availability): Resolution {
  const wanted: Design = {
    name: req.name ?? base.name,
    chassis: req.chassis ?? base.chassis,
    armor: req.armor ?? base.armor,
    weapon: req.weapon ?? base.weapon,
    drive: req.drive ?? base.drive,
    modules: req.modules ? [...new Set(req.modules)].slice(0, 4) : [...base.modules],
  };
  const baseStats = calcStats(base, av);
  const baseCost = costValue(baseStats.cost);
  const capFromPct = req.maxCostIncreasePct != null ? baseCost * (1 + req.maxCostIncreasePct / 100) : Infinity;
  const cap = Math.min(capFromPct, req.maxCost ?? Infinity);
  const fits = (d: Design, s: DesignStats) =>
    validateDesign(d, av).length === 0 && costValue(s.cost) <= cap + 1e-6 && (req.minSpeed == null || s.speed >= req.minSpeed);

  const wantedStats = calcStats(wanted, av);
  const reasons = validateDesign(wanted, av);
  if (costValue(wantedStats.cost) > cap + 1e-6) reasons.push({ code: 'cost', detail: `${Math.round(costValue(wantedStats.cost))}>${Math.round(cap)}` });
  if (req.minSpeed != null && wantedStats.speed < req.minSpeed) reasons.push({ code: 'speed_min', detail: wantedStats.speed.toFixed(2) });
  if (reasons.length === 0 && !req.maximize?.length) {
    return { design: wanted, exact: true, deviations: [], reasons: [], ok: true };
  }

  const explicit = {
    chassis: req.chassis != null,
    armor: req.armor != null,
    weapon: req.weapon != null,
    drive: req.drive != null,
    modules: req.modules != null,
  };
  const maximize = req.maximize ?? [];
  const sacrifice = new Set(req.sacrifice ?? []);
  let best: Design | null = null;
  let bestScore = -Infinity;
  for (const cand of enumerate()) {
    const s = calcStats(cand, av);
    if (!fits(cand, s)) continue;
    let score = 0;
    // deviation from explicitly requested parts is expensive, from base parts is cheap
    score -= (cand.weapon !== wanted.weapon ? (explicit.weapon ? 10 : 1.2) : 0);
    score -= (cand.armor !== wanted.armor ? (explicit.armor ? 9 : 1) : 0);
    score -= (cand.chassis !== wanted.chassis ? (explicit.chassis ? 9 : 1.1) : 0);
    score -= (cand.drive !== wanted.drive ? (explicit.drive ? 8 : 0.6) : 0);
    const modDiff = cand.modules.filter((m) => !wanted.modules.includes(m)).length + wanted.modules.filter((m) => !cand.modules.includes(m)).length;
    score -= modDiff * (explicit.modules ? 4 : 0.35);
    for (const g of maximize) score += 6 * (goalValue(s, g) - goalValue(baseStats, g));
    // keep stats that were not sacrificed
    for (const g of ['armor', 'power', 'speed', 'range'] as Goal[]) {
      if (sacrifice.has(g) || maximize.includes(g)) continue;
      const loss = goalValue(baseStats, g) - goalValue(s, g);
      if (loss > 0) score -= loss * 2.5;
    }
    if (!sacrifice.has('cost')) score -= Math.max(0, costValue(s.cost) - baseCost) / 400;
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  if (!best) return { design: base, exact: false, deviations: [], reasons, ok: false };
  best = { ...best, modules: [...best.modules], name: wanted.name };
  const deviations: string[] = [];
  for (const k of ['chassis', 'armor', 'weapon', 'drive'] as const) if (best[k] !== wanted[k]) deviations.push(`${k}:${wanted[k]}->${best[k]}`);
  if (best.modules.slice().sort().join() !== wanted.modules.slice().sort().join()) deviations.push(`modules:${wanted.modules.join('+') || '-'}->${best.modules.join('+') || '-'}`);
  return { design: best, exact: deviations.length === 0, deviations, reasons, ok: true };
}

export function diffDesign(a: Design, b: Design): string[] {
  const out: string[] = [];
  for (const k of ['chassis', 'armor', 'weapon', 'drive'] as const) if (a[k] !== b[k]) out.push(`${k}:${a[k]}->${b[k]}`);
  const am = a.modules.slice().sort().join('+');
  const bm = b.modules.slice().sort().join('+');
  if (am !== bm) out.push(`modules:${am || '-'}->${bm || '-'}`);
  return out;
}

/** Damage after armour for one hit. */
export function damageAfterArmor(dmg: number, armor: number, pierce: number): number {
  return Math.max(dmg * 0.25, dmg - armor * (1 - pierce));
}
