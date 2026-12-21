// Structured action API: the only way agents (LLM or rule-based) change the game.
// Every action is validated by the engine; the model never assigns arbitrary bonuses.
import { PART_GROUPS, BUILDINGS, WEAPONS, BUILD_ORDER } from './catalog.js';
import { computeStats, validateDesign, findCompromise, designDiff } from './design.js';
import { orderBatch, orderWorker, orderBuilding, cancelBuilding, cancelQueue } from './production.js';
import { buildingsOf, unitsOf, designCtx, pushEvent, logLine } from './world.js';
import { nextId } from './util.js';

export const TACTIC_VALUES = {
  stance: ['attack', 'defend', 'harass', 'hold'],
  range: ['long', 'medium', 'close'],
  priority: ['nearest', 'workers', 'heavy', 'buildings'],
};
export const TACTIC_HELP = {
  attack: 'advance on the enemy headquarters',
  defend: 'hold the rally point in front of the base, engage enemies near it',
  harass: 'raid enemy mining operations',
  hold: 'stay where you are',
  long: 'keep at maximum weapon range',
  medium: 'medium distance',
  close: 'close in',
  nearest: 'attack the nearest target',
  workers: 'prefer enemy harvesters',
  heavy: 'prefer the toughest targets',
  buildings: 'prefer buildings, turrets first',
};

export const ACTION_LIST = {
  production: [
    { type: 'design', params: '{changes:{chassis?,drive?,armor?,weapon?,battery?,cooling?,module?}, constraints?:{maxCostDelta?}}', desc: 'propose a new robot configuration from allowed parts; engine validates mass/power/volume/stability and proposes compromises' },
    { type: 'build_design', params: '{count}', desc: 'queue a batch of the confirmed proposal (resources are deducted per item)' },
    { type: 'build', params: '{building, site:"base"|"forward"|"north"|"south"}', desc: 'order a building on a free site; a harvester constructs it' },
    { type: 'build_worker', params: '{}', desc: 'queue a harvester at headquarters' },
    { type: 'build_power', params: '{}', desc: 'order a power plant on the base' },
    { type: 'set_component_target', params: '{value}', desc: 'how many components the base should keep in stock' },
    { type: 'set_crystal_reserve', params: '{value}', desc: 'crystal stock level; harvesters switch to crystals when below it' },
    { type: 'cancel_building', params: '{id}', desc: 'cancel a construction site (75% refund)' },
    { type: 'cancel_queue', params: '{id}', desc: 'clear a factory queue (full refund)' },
  ],
  tactics: [
    { type: 'tactics', params: '{stance, range, priority, retreatAt, groupSize}', desc: 'set the deterministic battle plan executed by the engine' },
    { type: 'retreat_now', params: '{}', desc: 'all machines fall back to repair for 20 seconds' },
    { type: 'hold', params: '{}', desc: 'stop advancing' },
    { type: 'attack_now', params: '{}', desc: 'attack immediately' },
  ],
};

export function allowedParts(st, side) {
  const ctx = designCtx(st, side);
  const out = {};
  for (const g of Object.keys(PART_GROUPS)) {
    out[g] = Object.values(PART_GROUPS[g])
      .filter((p) => (p.tier === 1 || ctx.tier2))
      .filter((p) => !(g === 'chassis' && ctx.allowedChassis && !ctx.allowedChassis.includes(p.id)))
      .filter((p) => !(g === 'module' && p.id === 'none'))
      .map((p) => {
        const fields = [];
        if (p.mass != null) fields.push(`m${p.mass}`);
        if (p.vol != null) fields.push(`v${p.vol}`);
        if (p.hp != null) fields.push(`hp${p.hp}`);
        if (p.speed != null) fields.push(`spd${p.speed}`);
        if (p.sight != null) fields.push(`sight${p.sight}`);
        if (p.clearance != null) fields.push(`gap${p.clearance}`);
        if (p.power != null && g !== 'battery') fields.push(`pw${p.power}`);
        if (p.power != null && g === 'battery') fields.push(`cap${p.power}`);
        if (p.range != null) fields.push(`rng${p.range}`);
        if (p.dps != null) fields.push(`dps${p.dps}`);
        if (p.stabilityReq != null) fields.push(`stab${p.stabilityReq}`);
        if (p.stability != null && g !== 'weapon') fields.push(`stab+${p.stability}`);
        if (p.hpMult != null) fields.push(`hp x${p.hpMult}`);
        if (p.rate != null) fields.push(`cool${p.rate}`);
        if (p.speedMult != null) fields.push(`spd x${p.speedMult}`);
        if (p.sightMult != null && p.sightMult !== 1) fields.push(`sight x${p.sightMult}`);
        if (p.arc) fields.push('arc');
        const c = p.cost || { metal: 0, components: 0, crystals: 0 };
        if (c.metal || c.components || c.crystals) fields.push(`cost ${c.metal || 0}m/${c.components || 0}c/${c.crystals || 0}x`);
        return `${p.id}:${fields.join(',')}`;
      });
  }
  return out;
}

export function allowedBuildings(st, side) {
  const unlocked = side === 0 ? st.modifiers.playerUnlocks : BUILD_ORDER;
  return unlocked.map((t) => {
    const b = BUILDINGS[t];
    return `${t}:cost ${b.cost.metal}m/${b.cost.components}c/${b.cost.crystals}x,power ${b.power || -b.supply || 0},${b.desc.en}`;
  });
}

export function confirmProposal(st, side) {
  const s = st.sides[side];
  if (!s.proposal || s.proposal.errors.length) return false;
  s.proposal.confirmed = true;
  return true;
}

/**
 * Apply a list of actions for one side. Returns one result per action.
 * opts.autoConfirm: allow build_design without an explicit confirmation (rule AI / AI-vs-AI).
 */
export function applyActions(st, side, actions, opts = {}) {
  const results = [];
  const s = st.sides[side];
  const list = Array.isArray(actions) ? actions : [];
  for (let i = 0; i < list.length && i < 12; i++) {
    const a = list[i];
    const r = { index: i, type: a && a.type, ok: false, error: null };
    try { applyOne(st, side, a, r, opts); } catch (e) { r.error = 'EXCEPTION'; r.detail = String(e && e.message); }
    results.push(r);
    logLine(st, side, `${r.type}:${r.ok ? 'ok' : r.error}`, r.ok ? 'action' : 'warn');
  }
  return results;
}

function applyOne(st, side, a, r, opts) {
  const s = st.sides[side];
  if (!a || typeof a !== 'object' || typeof a.type !== 'string') { r.error = 'BAD_ACTION'; return; }
  switch (a.type) {
    case 'design': {
      const changes = a.changes && typeof a.changes === 'object' ? a.changes : (a.design && typeof a.design === 'object' ? a.design : null);
      if (!changes) { r.error = 'BAD_PARAMS'; return; }
      const constraints = a.constraints && typeof a.constraints === 'object' ? a.constraints : {};
      if (constraints.maxCostDelta != null && typeof constraints.maxCostDelta !== 'number') constraints.maxCostDelta = parseFloat(constraints.maxCostDelta);
      const base = s.design;
      const { design, notes, errors } = findCompromise(base, changes, designCtx(st, side), constraints);
      const before = computeStats(base), after = computeStats(design);
      const proposal = {
        id: nextId(), design, base: { ...base }, notes, errors, before, after, diff: designDiff(base, design),
        costDelta: before.costTotal ? after.costTotal / before.costTotal - 1 : 0, createdAt: st.time, confirmed: false,
      };
      s.proposal = proposal;
      r.proposal = proposal;
      if (errors.length) { r.error = 'INVALID_DESIGN'; r.errors = errors; return; }
      r.ok = true;
      return;
    }
    case 'build_design': {
      const p = s.proposal;
      // Without a proposal the batch uses the current (already accepted) model.
      const design = p ? p.design : s.design;
      if (p && p.errors && p.errors.length) { r.error = 'INVALID_DESIGN'; return; }
      if (p && !p.confirmed && !opts.autoConfirm) { r.error = 'NOT_CONFIRMED'; return; }
      let count = a.count == null ? 5 : Math.floor(Number(a.count));
      if (!(count > 0)) count = 5;
      const res = orderBatch(st, side, design, count);
      r.ok = res.ok; r.error = res.error; r.queued = res.queued;
      if (res.ok) { if (p) p.status = 'ordered'; pushEvent(st, 'batch_ordered', side, `batch of ${res.queued}`, { design }); }
      return;
    }
    case 'build': {
      const type = String(a.building || a.type_name || '');
      if (!BUILDINGS[type]) { r.error = 'UNKNOWN_BUILDING'; return; }
      const where = ['base', 'forward', 'north', 'south'].includes(a.site) ? a.site : 'base';
      const res = orderBuilding(st, side, type, where, { doubleWorkers: !!a.doubleWorkers });
      r.ok = res.ok; r.error = res.error;
      if (res.ok) r.buildingId = res.building.id;
      return;
    }
    case 'build_worker': { const res = orderWorker(st, side); r.ok = res.ok; r.error = res.error; return; }
    case 'build_power': {
      const res = orderBuilding(st, side, 'powerplant', 'base');
      r.ok = res.ok; r.error = res.error;
      if (res.ok) r.buildingId = res.building.id;
      return;
    }
    case 'set_component_target': { const v = Math.max(0, Math.min(1000, Number(a.value) || 0)); s.componentTarget = v; r.ok = true; return; }
    case 'set_crystal_reserve': { const v = Math.max(0, Math.min(500, Number(a.value) || 0)); s.crystalReserve = v; r.ok = true; return; }
    case 'cancel_building': { const res = cancelBuilding(st, side, Number(a.id)); r.ok = res.ok; r.error = res.error; return; }
    case 'cancel_queue': { const res = cancelQueue(st, side, Number(a.id)); r.ok = res.ok; r.error = res.error; return; }
    case 'tactics': {
      const t = {};
      for (const k of Object.keys(TACTIC_VALUES)) {
        if (a[k] == null) continue;
        if (!TACTIC_VALUES[k].includes(a[k])) { r.error = 'INVALID_VALUE'; r.field = k; return; }
        t[k] = a[k];
      }
      if (a.retreatAt != null) { const v = Number(a.retreatAt); if (!(v >= 0 && v <= 0.9)) { r.error = 'INVALID_VALUE'; r.field = 'retreatAt'; return; } t.retreatAt = v; }
      if (a.groupSize != null) { const v = Math.floor(Number(a.groupSize)); if (!(v >= 1 && v <= 8)) { r.error = 'INVALID_VALUE'; r.field = 'groupSize'; return; } t.groupSize = v; }
      Object.assign(s.tactics, t);
      pushEvent(st, 'tactics', side, JSON.stringify(t));
      r.ok = true;
      return;
    }
    case 'retreat_now': s.forceRetreatUntil = st.time + 20; pushEvent(st, 'retreat', side, 'retreat'); r.ok = true; return;
    case 'hold': s.tactics.stance = 'hold'; r.ok = true; return;
    case 'attack_now': s.tactics.stance = 'attack'; r.ok = true; return;
    default: r.error = 'UNKNOWN_ACTION';
  }
}

/** Compact state summary for agent prompts and UI. */
export function describeState(st, side, lang = 'en') {
  const s = st.sides[side];
  const enemy = 1 - side;
  const hq = buildingsOf(st, side, 'hq')[0];
  const buildings = {};
  for (const b of buildingsOf(st, side)) buildings[b.type] = (buildings[b.type] || 0) + (b.complete ? 1 : 0.5);
  const seen = [...s.intel.seen.values()].map((e) => ({ model: `${e.design.chassis}/${e.design.weapon}/${e.design.armor}`, last: e.last || 0, secondsAgo: Math.round(st.time - e.lastSeen) }));
  const army = unitsOf(st, side, 'bot');
  const armyByModel = {};
  for (const u of army) { const k = `${u.design.chassis}/${u.design.weapon}`; armyByModel[k] = (armyByModel[k] || 0) + 1; }
  const events = st.events.filter((e) => e.side === side || e.type === 'building_destroyed').slice(-5).map((e) => `${Math.round(e.t)}s:${e.type}`);
  return {
    time: Math.round(st.time),
    resources: { metal: Math.round(s.metal), components: Math.round(s.components), crystals: Math.round(s.crystals), componentTarget: s.componentTarget, crystalReserve: s.crystalReserve },
    power: { supply: s.power.supply, demand: s.power.demand, ratio: Math.round(s.power.ratio * 100) / 100 },
    workers: unitsOf(st, side, 'worker').length,
    buildings,
    sitesFree: st.map.sites.filter((x) => x.usedBy == null && (x.kind === 'forward' || x.side === side)).length,
    construction: buildingsOf(st, side).filter((b) => !b.complete).map((b) => `${b.type} ${Math.round(b.progress * 100)}%`),
    factoryQueue: buildingsOf(st, side, 'factory').reduce((n, b) => n + b.queue.length, 0),
    hqHp: hq ? Math.round(hq.hp) : 0,
    currentDesign: s.design,
    currentStats: statsLine(computeStats(s.design)),
    proposal: s.proposal ? { design: s.proposal.design, stats: statsLine(s.proposal.after), notes: s.proposal.notes, confirmed: !!s.proposal.confirmed } : null,
    army: { total: army.length, byModel: armyByModel },
    tactics: s.tactics,
    intel: {
      enemySeenNow: s.intel.visibleArmy, lastContactSecondsAgo: s.intel.lastContact < 0 ? null : Math.round(st.time - s.intel.lastContact),
      seenModels: seen,
      exactArmy: s.intel.exactArmy ? { total: s.intel.enemyTotal, enemyBuildingModel: `${s.intel.enemyDesign.chassis}/${s.intel.enemyDesign.weapon}` } : null,
    },
    recentEvents: events,
    map: st.level.brief[lang] || st.level.brief.en,
  };
}

export function statsLine(st) {
  return `hp${st.hp} dps${st.dps} rng${st.range} spd${st.speed} sight${st.sight} mass${st.mass}/${st.massLimit} pw${st.powerDraw}/${st.powerCap} vol${st.volUsed}/${st.volCap} cost${st.cost.metal}m/${st.cost.components}c/${st.cost.crystals}x build${st.buildTime}s`;
}
