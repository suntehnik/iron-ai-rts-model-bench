// Robot design: stats computation, constraint validation and compromise search.
// The LLM only picks part ids; everything below is deterministic engine math.

import { PART_GROUPS, CHASSIS, DRIVES, ARMORS, WEAPONS, BATTERIES, COOLINGS, MODULES, isTier2 } from './catalog.js';

export const ERROR_CODES = {
  UNKNOWN_PART: 'UNKNOWN_PART',
  TIER_LOCKED: 'TIER_LOCKED',
  VOLUME: 'VOLUME',
  POWER: 'POWER',
  STABILITY: 'STABILITY',
  CRYSTALS: 'CRYSTALS',
  COST_LIMIT: 'COST_LIMIT',
  CHASSIS_LOCKED: 'CHASSIS_LOCKED',
};

const zeroCost = () => ({ metal: 0, components: 0, crystals: 0 });

export function addCost(into, c) {
  if (!c) return into;
  into.metal += c.metal || 0;
  into.components += c.components || 0;
  into.crystals += c.crystals || 0;
  return into;
}

export function costTotal(c) {
  return (c.metal || 0) + 2.5 * (c.components || 0) + 6 * (c.crystals || 0);
}

export function cloneDesign(d) {
  return { ...d };
}

export function designHash(d) {
  return `${d.chassis}-${d.drive}-${d.armor}-${d.weapon}-${d.battery}-${d.cooling}-${d.module}`;
}

export function isValidDesign(d) {
  if (!d || typeof d !== 'object') return false;
  for (const g of Object.keys(PART_GROUPS)) {
    if (!PART_GROUPS[g][d[g]]) return false;
  }
  return true;
}

export function computeStats(d) {
  const ch = CHASSIS[d.chassis], dr = DRIVES[d.drive], ar = ARMORS[d.armor], wp = WEAPONS[d.weapon];
  const bt = BATTERIES[d.battery], co = COOLINGS[d.cooling], mo = MODULES[d.module];
  const mass = ch.mass + dr.mass + ar.mass + wp.mass + bt.mass + co.mass + mo.mass;
  const massLimit = ch.massLimit * dr.carryMult;
  const massRatio = mass / massLimit;
  const speed = ch.speed * dr.speedMult * (massRatio <= 1 ? 1 : 1 / massRatio);
  const hp = Math.round(ch.hp * ar.hpMult);
  const powerDraw = dr.power + wp.power + mo.power;
  const powerCap = bt.power;
  const volUsed = dr.vol + wp.vol + bt.vol + co.vol + mo.vol;
  const heatGen = (wp.heat / wp.interval); // heat per second of continuous fire
  const cooling = ch.cooling + co.rate;
  const stability = ch.stability + dr.stability;
  const sight = ch.sight * mo.sightMult;
  const cost = zeroCost();
  for (const p of [ch, dr, ar, wp, bt, co, mo]) addCost(cost, p.cost);
  cost.metal += Math.round(mass * 0.3);
  const buildTime = 5 + mass / 30 + (isTier2(d.weapon) || isTier2(d.armor) ? 4 : 0);
  return {
    mass: Math.round(mass), massLimit: Math.round(massLimit), massRatio,
    speed: Math.round(speed * 100) / 100, hp, dps: wp.dps, range: wp.range, minRange: wp.minRange || 0,
    sight, powerDraw, powerCap, volUsed, volCap: ch.vol, heatGen, cooling, stability,
    cost: { metal: Math.round(cost.metal), components: Math.round(cost.components), crystals: Math.round(cost.crystals) },
    costTotal: costTotal(cost), buildTime: Math.round(buildTime * 10) / 10,
    clearance: ch.clearance, arc: !!wp.arc, splash: wp.splash || 0, interval: wp.interval,
    reduction: ar.reduction || 0, swampMult: d.chassis === 'heavy' ? 0.4 : 0.5,
    tier2: isTier2(d.weapon) || isTier2(d.armor),
  };
}

/**
 * Validate a design.
 * ctx: { tier2: bool, crystalsAvailable: bool, allowedChassis: string[]|null }
 */
export function validateDesign(d, ctx = {}) {
  const errors = [];
  if (!isValidDesign(d)) {
    errors.push({ code: ERROR_CODES.UNKNOWN_PART, text: 'Unknown part in design' });
    return errors;
  }
  if (ctx.allowedChassis && !ctx.allowedChassis.includes(d.chassis)) {
    errors.push({ code: ERROR_CODES.CHASSIS_LOCKED, part: 'chassis', value: d.chassis });
  }
  const st = computeStats(d);
  if (st.tier2 && !ctx.tier2) {
    errors.push({ code: ERROR_CODES.TIER_LOCKED, part: isTier2(d.weapon) ? 'weapon' : 'armor', value: isTier2(d.weapon) ? d.weapon : d.armor });
  }
  if (st.volUsed > st.volCap) {
    errors.push({ code: ERROR_CODES.VOLUME, part: 'chassis', used: st.volUsed, cap: st.volCap });
  }
  if (st.powerDraw > st.powerCap) {
    errors.push({ code: ERROR_CODES.POWER, part: 'battery', draw: st.powerDraw, cap: st.powerCap });
  }
  if (st.stability < WEAPONS[d.weapon].stabilityReq) {
    errors.push({ code: ERROR_CODES.STABILITY, part: 'drive', need: WEAPONS[d.weapon].stabilityReq, have: st.stability });
  }
  if (st.cost.crystals > 0 && ctx.crystalsAvailable === false && d.chassis !== 'heavy') {
    errors.push({ code: ERROR_CODES.CRYSTALS, part: isTier2(d.weapon) ? 'weapon' : 'armor' });
  }
  return errors;
}

export function applyChanges(base, changes) {
  const d = cloneDesign(base);
  if (!changes || typeof changes !== 'object') return d;
  for (const g of Object.keys(PART_GROUPS)) {
    if (typeof changes[g] === 'string' && PART_GROUPS[g][changes[g]]) d[g] = changes[g];
  }
  return d;
}

const CHASSIS_LADDER = ['light', 'medium', 'heavy'];
const ARMOR_LADDER = ['light', 'standard', 'heavy', 'reactive'];
const WEAPON_POWER_LADDER = ['railgun', 'plasma', 'mortar', 'cannon', 'mg', 'blade'];

export function stepPart(group, id, dir, ctx) {
  let ladder;
  if (group === 'chassis') ladder = CHASSIS_LADDER;
  else if (group === 'armor') ladder = ARMOR_LADDER;
  else if (group === 'weapon') ladder = ['blade', 'mg', 'cannon', 'mortar', 'plasma', 'railgun'];
  else if (group === 'drive') ladder = ['wheels', 'tracks'];
  else if (group === 'battery') ladder = ['small', 'large'];
  else if (group === 'cooling') ladder = ['basic', 'advanced'];
  else return id;
  let i = ladder.indexOf(id);
  if (i < 0) i = 0;
  for (let k = i + dir; k >= 0 && k < ladder.length; k += dir) {
    const cand = ladder[k];
    if (isTier2(cand) && !ctx.tier2) continue;
    if (ctx.allowedChassis && group === 'chassis' && !ctx.allowedChassis.includes(cand)) continue;
    return cand;
  }
  return id;
}

/**
 * Try to satisfy constraints by making the smallest sensible adjustments.
 * Returns { design, notes: string[] (language-neutral codes), errors }.
 * Notes are codes like 'UPGRADE_BATTERY', 'DOWNGRADE_WEAPON', 'UPGRADE_CHASSIS', 'UPGRADE_DRIVE', 'LIGHTER_ARMOR'.
 */
export function findCompromise(base, changes, ctx = {}, constraints = {}) {
  const notes = [];
  let d = applyChanges(base, changes);
  let errors = validateDesign(d, ctx);
  for (let iter = 0; iter < 8 && errors.length; iter++) {
    const e = errors[0];
    if (e.code === ERROR_CODES.UNKNOWN_PART) break;
    if (e.code === ERROR_CODES.CHASSIS_LOCKED) { d.chassis = base.chassis; notes.push('KEEP_CHASSIS'); }
    else if (e.code === ERROR_CODES.TIER_LOCKED) {
      if (isTier2(d.weapon)) { d.weapon = 'cannon'; notes.push('DOWNGRADE_WEAPON'); }
      else { d.armor = 'heavy'; notes.push('DOWNGRADE_ARMOR'); }
    } else if (e.code === ERROR_CODES.POWER) {
      if (d.battery !== 'large') { d.battery = 'large'; notes.push('UPGRADE_BATTERY'); }
      else if (d.weapon !== 'mg' && d.weapon !== 'blade') { d.weapon = 'cannon'; notes.push('DOWNGRADE_WEAPON'); }
      else break;
    } else if (e.code === ERROR_CODES.VOLUME) {
      const up = stepPart('chassis', d.chassis, 1, ctx);
      if (up !== d.chassis) { d.chassis = up; notes.push('UPGRADE_CHASSIS'); }
      else if (d.battery === 'large' && d.battery !== base.battery) { d.battery = 'small'; notes.push('DOWNGRADE_BATTERY'); }
      else if (d.cooling === 'advanced') { d.cooling = 'basic'; notes.push('DOWNGRADE_COOLING'); }
      else break;
    } else if (e.code === ERROR_CODES.STABILITY) {
      if (d.drive !== 'tracks') { d.drive = 'tracks'; notes.push('UPGRADE_DRIVE'); }
      else { const up = stepPart('chassis', d.chassis, 1, ctx); if (up !== d.chassis) { d.chassis = up; notes.push('UPGRADE_CHASSIS'); } else break; }
    } else if (e.code === ERROR_CODES.CRYSTALS) {
      if (isTier2(d.weapon)) { d.weapon = 'cannon'; notes.push('DOWNGRADE_WEAPON'); } else { d.armor = 'heavy'; notes.push('DOWNGRADE_ARMOR'); }
    } else break;
    errors = validateDesign(d, ctx);
  }
  // Cost constraint: relative to the base design's total cost.
  const limit = constraints.maxCostDelta;
  let costOk = true;
  if (typeof limit === 'number' && !errors.length) {
    const baseCost = computeStats(base).costTotal;
    let st = computeStats(d);
    while (st.costTotal > baseCost * (1 + limit) + 0.01) {
      const lighter = stepPart('armor', d.armor, -1, ctx);
      if (lighter === d.armor) break;
      d.armor = lighter;
      notes.push('LIGHTER_ARMOR');
      st = computeStats(d);
    }
    costOk = st.costTotal <= baseCost * (1 + limit) + 0.01;
    if (!costOk) errors = [{ code: ERROR_CODES.COST_LIMIT, limit }];
  }
  return { design: d, notes, errors };
}

/** Describe the difference between two designs as a list of changed groups. */
export function designDiff(before, after) {
  const out = [];
  for (const g of Object.keys(PART_GROUPS)) if (before[g] !== after[g]) out.push(g);
  return out;
}
