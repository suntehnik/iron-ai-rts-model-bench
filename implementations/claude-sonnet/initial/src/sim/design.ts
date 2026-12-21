import type { Design, DesignStats, DesignIssue, SlotId, Cost, PartDef, TeamState, ChassisClass } from './types.ts';
import { SLOT_IDS } from './types.ts';
import { PART_BY_ID, BODY_ARMOR_MASS_MULT, SLOT_KIND, partsForSlot } from './data.ts';

const SPEED_K = 4.3;
export const DISS_BASE: Record<ChassisClass, number> = { light: 5, medium: 7, heavy: 9 };
export const COOLER_DISS = 4;
export const HEAT_CAP = 45;

export function part(id: string): PartDef {
  const p = PART_BY_ID[id];
  if (!p) throw new Error('unknown part ' + id);
  return p;
}

export function designKey(d: Design): string {
  return SLOT_IDS.map(s => d[s]).join('|');
}

export function cloneDesign(d: Design): Design { return { ...d }; }

export function addCost(a: Cost, b: Cost, k = 1): Cost { return { m: a.m + b.m * k, c: a.c + b.c * k, x: a.x + b.x * k }; }

export function computeStats(d: Design): DesignStats {
  const errors: DesignIssue[] = [];
  const warnings: DesignIssue[] = [];
  // structural validity of slot contents
  for (const s of SLOT_IDS) {
    const p = PART_BY_ID[d[s]];
    if (!p || p.kind !== SLOT_KIND[s]) errors.push({ code: 'bad_part', params: { slot: s, part: d[s] } });
  }
  const ch = part(d.chassis), dr = part(d.drive), pw = part(d.power), af = part(d.armorFront), ab = part(d.armorBody), wp = part(d.weapon);
  const mods = [part(d.module1), part(d.module2)];
  const cls = ch.cls!;

  let mass = ch.mass + dr.mass + pw.mass + af.mass + ab.mass * BODY_ARMOR_MASS_MULT + wp.mass;
  let volume = dr.volume + pw.volume + af.volume + ab.volume + wp.volume;
  let draw = (dr.draw ?? 0) + (wp.draw ?? 0);
  const cost: Cost = { m: 0, c: 0, x: 0 };
  for (const p of [ch, dr, pw, af, wp]) { cost.m += p.cost.m; cost.c += p.cost.c; cost.x += p.cost.x; }
  cost.m += ab.cost.m * BODY_ARMOR_MASS_MULT; cost.c += ab.cost.c * BODY_ARMOR_MASS_MULT; cost.x += ab.cost.x * BODY_ARMOR_MASS_MULT;
  let coolers = 0, radar = false, repair = false;
  for (const m of mods) {
    mass += m.mass; volume += m.volume; draw += m.draw ?? 0;
    cost.m += m.cost.m; cost.c += m.cost.c; cost.x += m.cost.x;
    if (m.mod === 'cooler') coolers++;
    if (m.mod === 'radar') radar = true;
    if (m.mod === 'repair') repair = true;
  }
  cost.m = Math.round(cost.m); cost.c = Math.round(cost.c); cost.x = Math.round(cost.x);

  const volumeCap = ch.volumeCap!;
  const supply = pw.supply!;
  if (volume > volumeCap) errors.push({ code: 'volume', params: { have: volume, cap: volumeCap } });
  if (mass > ch.maxMass!) errors.push({ code: 'mass', params: { have: Math.round(mass), cap: ch.maxMass! } });
  if (draw > supply) errors.push({ code: 'power', params: { have: draw, cap: supply } });
  if (wp.mount! > ch.mountClass!) errors.push({ code: 'mount', params: { weapon: wp.id, chassis: ch.id } });
  const usedMods = [d.module1, d.module2].filter(m => m !== 'module_none').length;
  if (usedMods > ch.moduleSlots!) errors.push({ code: 'module_slots', params: { have: usedMods, cap: ch.moduleSlots! } });
  if (mods[0].mod && mods[0].mod === mods[1].mod) warnings.push({ code: 'duplicate_module', params: { mod: mods[0].mod } });

  const speed = Math.min(ch.speedCap!, (SPEED_K * dr.thrust! * ch.traction!) / mass);
  const diss = DISS_BASE[cls] + COOLER_DISS * coolers;
  const dps = wp.damage! / wp.cooldown!;
  const heatRate = wp.heat! / wp.cooldown!;
  if (heatRate > diss * 1.6) warnings.push({ code: 'overheat', params: { rate: +heatRate.toFixed(1), diss } });
  if (wp.stationary) warnings.push({ code: 'stationary', params: {} });
  const vision = ch.vision! * (radar ? 1.3 : 1);
  if (wp.range! > vision + 4 && wp.wkind !== 'indirect') warnings.push({ code: 'needs_spotter', params: { range: wp.range!, vision: Math.round(vision) } });

  const cost2 = cost.m + 2.5 * cost.c + 6 * cost.x;
  const buildTime = ch.buildTime! + 0.03 * (cost2 - ch.cost.m);
  const hp = ch.hp!;
  const roles: string[] = [];
  if (cls === 'heavy' || (af.armor! >= 28 && cls !== 'light')) roles.push('tank');
  if (wp.range! >= 20 || wp.wkind === 'indirect') roles.push('ranged');
  if (speed >= 3.6) roles.push('fast');
  if (wp.wkind === 'melee') roles.push('melee');
  if (wp.wkind === 'indirect') roles.push('artillery');
  const effHp = hp * (1 + (af.armor! * 0.6 + ab.armor! * 0.4) / 60);
  const weight = Math.sqrt(effHp * dps) * (1 + Math.min(wp.range!, 30) / 60);
  return {
    valid: errors.length === 0, errors, warnings, cls, mass, maxMass: ch.maxMass!, volume, volumeCap,
    powerDraw: draw, powerSupply: supply, hp, armorFront: af.armor!, armorBody: ab.armor!, speed, vision,
    range: wp.range!, minRange: wp.minRange ?? 0, dps, pen: wp.pen!, damage: wp.damage!, heatRate, cooling: diss,
    cost, buildTime, radius: ch.radius!, wkind: wp.wkind!, stationary: !!wp.stationary, swampMult: ch.swampMult!,
    roles, weight,
  };
}

export function costValue(c: Cost): number { return c.m + 2.5 * c.c + 6 * c.x; }

export function matchesGroup(stats: DesignStats, group: string): boolean {
  switch (group) {
    case 'all': return true;
    case 'light': case 'medium': case 'heavy': return stats.cls === group;
    case 'ranged': return stats.range >= 20 || stats.wkind === 'indirect';
    case 'melee': return stats.wkind === 'melee';
    case 'artillery': return stats.wkind === 'indirect';
  }
  return false;
}

// ---------------------------------------------------------------- availability
export interface PartAvail { ok: boolean; reason?: string }
export function partAvailability(p: PartDef, ts: Pick<TeamState, 'allowedChassis' | 'unlockedTier2' | 'unlockedBuildings'>): PartAvail {
  if (p.kind === 'chassis' && !ts.allowedChassis.includes(p.cls!)) return { ok: false, reason: 'chassis_locked' };
  if (p.tier === 2 && !ts.unlockedTier2) return { ok: false, reason: 'tier2_locked' };
  if (p.mod === 'radar' && !ts.unlockedBuildings.includes('radar')) return { ok: false, reason: 'radar_locked' };
  return { ok: true };
}

export function designAvailability(d: Design, ts: Pick<TeamState, 'allowedChassis' | 'unlockedTier2' | 'unlockedBuildings'>): DesignIssue[] {
  const out: DesignIssue[] = [];
  for (const s of SLOT_IDS) {
    const p = PART_BY_ID[d[s]];
    if (!p) continue;
    const a = partAvailability(p, ts);
    if (!a.ok) out.push({ code: a.reason!, params: { part: p.id } });
  }
  return out;
}

// ---------------------------------------------------------------- compromise search
export interface Compromise { design: Design; changes: { slot: SlotId; from: string; to: string; why: string }[]; ok: boolean; stats: DesignStats }

const CHASSIS_ORDER = ['chassis_light', 'chassis_medium', 'chassis_heavy'];
const ARMOR_ORDER = ['armor_none', 'armor_light', 'armor_composite', 'armor_heavy', 'armor_reactive'];
const WEAPON_DOWN: Record<string, string> = {
  weapon_railgun: 'weapon_longcannon', weapon_plasma: 'weapon_cannon', weapon_longcannon: 'weapon_cannon',
  weapon_cannon: 'weapon_autocannon', weapon_mortar: 'weapon_cannon',
};

/**
 * Greedy repair of an invalid design / a design above the cost cap.
 * The LLM may ask for anything; this is the deterministic engine proposing a concrete compromise.
 */
export function findCompromise(input: Design, ts: Pick<TeamState, 'allowedChassis' | 'unlockedTier2' | 'unlockedBuildings'>, maxCostValue = Infinity, protect: SlotId[] = []): Compromise {
  const d = cloneDesign(input);
  const changes: Compromise['changes'] = [];
  const set = (slot: SlotId, to: string, why: string): boolean => {
    if (d[slot] === to || protect.includes(slot)) return false;
    const p = PART_BY_ID[to];
    if (!p || !partAvailability(p, ts).ok) return false;
    changes.push({ slot, from: d[slot], to, why });
    d[slot] = to;
    return true;
  };
  const lowerArmor = (slot: SlotId, why: string): boolean => {
    const i = ARMOR_ORDER.indexOf(d[slot]);
    for (let j = i - 1; j >= 0; j--) if (set(slot, ARMOR_ORDER[j], why)) return true;
    return false;
  };
  for (let iter = 0; iter < 30; iter++) {
    const st = computeStats(d);
    const avail = designAvailability(d, ts);
    if (avail.length) {
      // replace locked parts with the nearest allowed one
      let fixed = false;
      for (const s of SLOT_IDS) {
        const p = PART_BY_ID[d[s]];
        if (!p || partAvailability(p, ts).ok) continue;
        if (s === 'chassis') { for (const alt of [...CHASSIS_ORDER].reverse()) if (set('chassis', alt, 'locked')) { fixed = true; break; } }
        else if (s === 'weapon') fixed = set('weapon', WEAPON_DOWN[d.weapon] ?? 'weapon_cannon', 'locked');
        else if (SLOT_KIND[s] === 'armor') fixed = lowerArmor(s, 'locked');
        else if (SLOT_KIND[s] === 'module') fixed = set(s, 'module_none', 'locked');
        if (fixed) break;
      }
      if (fixed) continue;
    }
    const over = costValue(st.cost) > maxCostValue;
    if (st.valid && !over) break;
    let done = false;
    const codes = st.errors.map(e => e.code);
    if (codes.includes('mount')) {
      const need = part(d.weapon).mount!;
      const have = part(d.chassis).mountClass!;
      const up = CHASSIS_ORDER.find(c => PART_BY_ID[c].mountClass! >= need && CHASSIS_ORDER.indexOf(c) > CHASSIS_ORDER.indexOf(d.chassis));
      if (up && !over && set('chassis', up, 'mount')) done = true;
      else if (have < need) done = set('weapon', WEAPON_DOWN[d.weapon] ?? 'weapon_autocannon', 'mount');
    }
    if (!done && codes.includes('module_slots')) done = set('module2', 'module_none', 'slots') || set('module1', 'module_none', 'slots');
    if (!done && codes.includes('power')) {
      if (d.power === 'power_battery' && !over && st.volume - 3 + 6 <= st.volumeCap && set('power', 'power_reactor', 'power')) done = true;
      else if (d.drive === 'drive_turbo' && set('drive', 'drive_electric', 'power')) done = true;
      else if (set('module2', 'module_none', 'power') || set('module1', 'module_none', 'power')) done = true;
      else done = set('weapon', WEAPON_DOWN[d.weapon] ?? 'weapon_autocannon', 'power');
    }
    if (!done && codes.includes('volume')) {
      done = set('module2', 'module_none', 'volume') || set('module1', 'module_none', 'volume') || lowerArmor('armorBody', 'volume') || lowerArmor('armorFront', 'volume') || set('power', 'power_battery', 'volume');
      if (!done) done = set('weapon', WEAPON_DOWN[d.weapon] ?? 'weapon_autocannon', 'volume');
    }
    if (!done && codes.includes('mass')) {
      done = lowerArmor('armorBody', 'mass') || lowerArmor('armorFront', 'mass') || set('module2', 'module_none', 'mass') || set('module1', 'module_none', 'mass') || set('weapon', WEAPON_DOWN[d.weapon] ?? 'weapon_autocannon', 'mass');
    }
    if (!done && over) {
      done = set('module2', 'module_none', 'cost') || set('module1', 'module_none', 'cost') || set('drive', 'drive_electric', 'cost') || lowerArmor('armorBody', 'cost')
        || set('power', 'power_battery', 'cost') || lowerArmor('armorFront', 'cost') || set('weapon', WEAPON_DOWN[d.weapon] ?? d.weapon, 'cost')
        || (d.chassis === 'chassis_heavy' && set('chassis', 'chassis_medium', 'cost'));
    }
    if (!done) break;
  }
  const stats = computeStats(d);
  return { design: d, changes, ok: stats.valid && costValue(stats.cost) <= maxCostValue + 1e-6, stats };
}

export function describeDiff(a: Design, b: Design): SlotId[] {
  return SLOT_IDS.filter(s => a[s] !== b[s]);
}

/** One-line catalog entry per part (4096-token budget: one field per part). */
export function catalogLine(p: PartDef): string {
  switch (p.kind) {
    case 'chassis': return `${p.id}:hp${p.hp},cap${p.maxMass}kg,v${p.volumeCap},mnt${p.mountClass}`;
    case 'drive': return `${p.id}:thrust${p.thrust},${p.draw}kW`;
    case 'power': return `${p.id}:${p.supply}kW`;
    case 'armor': return `${p.id}:ar${p.armor},m${p.mass}`;
    case 'weapon': return `${p.id}:${p.wkind},r${p.range},dps${Math.round(p.damage! / p.cooldown!)},m${p.mass}${p.stationary ? ',stat' : ''}`;
    case 'module': return `${p.id}:${p.mod ?? 'none'}`;
  }
}

export { partsForSlot };
