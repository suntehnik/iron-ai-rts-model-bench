// Deterministic design calculator. All numbers come from the catalog; the agent
// can only choose part ids, this module and the engine validate the result.
import { PART_KINDS, findPart, zeroCost, addCost, PART_CATALOG } from './data.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round2 = (v) => Math.round(v * 100) / 100;

export function hasLab(team) {
  return !!team && team.buildings.some((b) => b.built && !b.dead && b.type === 'lab');
}

export function partAllowed(kind, part, opts = {}) {
  const level = opts.level;
  const levelId = level ? level.id : 99;
  if (opts.teamId === 'enemy') {
    if (kind === 'chassis' && level && !level.enemyChassis.includes(part.id)) {
      return { ok: false, code: 'chassis_locked', kind, id: part.id };
    }
    if (part.lab && level && level.enemyTier < 2) return { ok: false, code: 'tier_locked', kind, id: part.id };
    // The enemy is allowed to use parts of its tier regardless of the nominal
    // unlock level (e.g. medium chassis on level 2+).
    if (part.unlockLevel > levelId && !(kind === 'armor' && part.id === 'reinforced')) {
      return { ok: false, code: 'part_locked', kind, id: part.id };
    }
  } else {
    if (part.unlockLevel > levelId) return { ok: false, code: 'part_locked', kind, id: part.id };
  }
  if (part.lab && !opts.hasLab) return { ok: false, code: 'lab_required', kind, id: part.id };
  return { ok: true };
}

export function computeStats(config, opts = {}) {
  const errors = [];
  const parts = {};
  for (const kind of PART_KINDS) {
    const id = config && config[kind];
    const part = id ? findPart(kind, id) : null;
    if (!part) {
      errors.push({ code: 'unknown_part', kind, id: id || null });
      continue;
    }
    parts[kind] = part;
    const allowed = partAllowed(kind, part, opts);
    if (!allowed.ok) errors.push({ code: allowed.code, kind, id: part.id });
  }
  if (errors.some((e) => e.code === 'unknown_part')) {
    return { ok: false, errors, stats: null };
  }
  const { chassis, armor, weapon, drive } = parts;
  const cost = zeroCost();
  for (const p of Object.values(parts)) addCost(cost, p.cost);
  const mass = round2(chassis.mass + armor.mass + weapon.mass + drive.mass);
  const powerNeed = weapon.power + armor.power + 4;
  const powerOut = drive.power;
  const load = mass / chassis.maxMass;
  if (mass > chassis.maxMass) errors.push({ code: 'mass_over', value: mass, limit: chassis.maxMass });
  if (powerNeed > powerOut) errors.push({ code: 'power_short', need: powerNeed, out: powerOut });
  const loadFactor = clamp(1.28 - load * 0.62, 0.5, 1.03);
  const speed = round2(chassis.speed * drive.thrust * loadFactor);
  const buildTime = round2(3 + cost.metal / 22 + mass / 12);
  const stats = {
    parts,
    cost,
    mass,
    maxMass: chassis.maxMass,
    load: round2(load),
    hp: Math.round(chassis.hp + armor.hp),
    armor: armor.armor + (chassis.id === 'heavy' ? 6 : chassis.id === 'medium' ? 3 : 0),
    armorName: armor.id,
    chassis: chassis.id,
    speed,
    dps: weapon.dps,
    range: weapon.range + (chassis.id === 'heavy' ? 0.5 : 0),
    fireInterval: weapon.burst,
    projectile: weapon.projectile,
    weaponId: weapon.id,
    minRange: weapon.minRange || 0,
    brace: !!weapon.brace,
    pierce: weapon.pierce || 0,
    blastResist: armor.blastResist || 0,
    powerNeed,
    powerOut,
    powerMargin: powerOut - powerNeed,
    vision: chassis.id === 'light' ? 24 : chassis.id === 'medium' ? 20 : 18,
    cooling: round2(11 + (chassis.id === 'heavy' ? 3 : 0) + drive.cooling),
    heatPerShot: weapon.heat,
    buildTime,
  };
  return { ok: errors.length === 0, errors, stats };
}

export function designCost(stats) {
  return { metal: stats.cost.metal, comp: stats.cost.comp, crystal: stats.cost.crystal || 0 };
}

export function designsEqual(a, b) {
  return !!a && !!b && PART_KINDS.every((k) => a[k] === b[k]);
}

export function statsForPart(kind, id) {
  return PART_CATALOG[kind].find((p) => p.id === id) || null;
}
