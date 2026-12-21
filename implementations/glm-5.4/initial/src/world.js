// Game state creation and shared helpers (spawning, resources, events, costs).
import { BUILDINGS, DEFAULT_DESIGN, BUILD_ORDER } from './catalog.js';
import { computeStats } from './design.js';
import { generateMap, HQ_TL, HQ_POS, MAP_W, MAP_H } from './mapgen.js';
import { idx } from './grid.js';
import { nextId, resetIds, mulberry32, hashString } from './util.js';
import { getLevel } from './campaign.js';

export const TICK_RATE = 20;
export const POP_CAP = 80;
export const WORKER = {
  hp: 60, speed: 6, sight: 16, carry: 25, metalRate: 12.5, crystalRate: 6.25,
  cost: { metal: 50, components: 0, crystals: 0 }, buildTime: 12,
};
export const FREE_WORKER_TIME = 15;
export const MAX_SITES_IN_PROGRESS = 2;

export function defaultTactics() {
  return { stance: 'attack', range: 'long', priority: 'nearest', retreatAt: 0.35, groupSize: 5 };
}

export function sideState(side) {
  return {
    side,
    metal: 300, components: 100, crystals: 0,
    componentTarget: 120, crystalReserve: 0,
    design: { ...DEFAULT_DESIGN }, proposal: null,
    tactics: defaultTactics(),
    power: { supply: 0, demand: 0, ratio: 1 },
    intel: { seen: new Map(), visibleArmy: 0, lastContact: -1, exactArmy: false, enemyDesign: null },
    forceRetreatUntil: 0,
    aiNextThink: 0, aiTick: 0, aiPattern: 0,
    stats: { built: 0, lost: 0, kills: 0, metalGathered: 0, spentMetal: 0, batchCount: 0 },
    isRuleAI: false,
    log: [],
  };
}

export function canAfford(st, side, cost) {
  const s = st.sides[side];
  return s.metal >= (cost.metal || 0) && s.components >= (cost.components || 0) && s.crystals >= (cost.crystals || 0);
}

export function pay(st, side, cost, factor = 1) {
  const s = st.sides[side];
  s.metal -= (cost.metal || 0) * factor;
  s.components -= (cost.components || 0) * factor;
  s.crystals -= (cost.crystals || 0) * factor;
  s.stats.spentMetal += (cost.metal || 0) * factor;
}

export function refund(st, side, cost, factor = 1) {
  const s = st.sides[side];
  s.metal += (cost.metal || 0) * factor;
  s.components += (cost.components || 0) * factor;
  s.crystals += (cost.crystals || 0) * factor;
}

export function pushEvent(st, type, side, text, data) {
  const ev = { id: nextId(), t: st.time, type, side, text, data: data || null };
  st.events.push(ev);
  if (st.events.length > 60) st.events.shift();
  return ev;
}

export function logLine(st, side, text, kind = 'info') {
  const s = st.sides[side];
  s.log.push({ t: st.time, text, kind });
  if (s.log.length > 40) s.log.shift();
}

export function setOcc(st, b, value) {
  const g = st.grid;
  for (let y = b.y; y < b.y + b.size; y++) for (let x = b.x; x < b.x + b.size; x++) {
    if (x >= 0 && y >= 0 && x < g.w && y < g.h) g.occ[idx(g, x, y)] = value;
  }
}

export function addBuilding(st, side, type, x, y, opts = {}) {
  const def = BUILDINGS[type];
  const hqMult = type === 'hq' ? (side === 1 ? st.modifiers.hqHpMult : 1) : 1;
  const b = {
    id: nextId(), side, type, def, x, y, size: def.size, cx: x + def.size / 2, cy: y + def.size / 2,
    maxHp: Math.round(def.hp * hqMult), hp: opts.complete === false ? Math.round(def.hp * 0.1 * hqMult) : Math.round(def.hp * hqMult),
    progress: opts.complete === false ? 0 : 1, complete: opts.complete !== false,
    siteId: opts.siteId ?? null, queue: [], progressTimer: 0, cooldown: 0, target: null, repairing: false, active: false,
    spawnTimer: 0, lastHit: -99, aim: 0, deathT: 0,
  };
  st.buildings.push(b);
  setOcc(st, b, 1);
  if (opts.siteId != null && st.map.sites[opts.siteId]) st.map.sites[opts.siteId].usedBy = b.id;
  return b;
}

export function spawnUnit(st, side, kind, x, y, extra = {}) {
  const u = {
    id: nextId(), side, kind, x, y, face: side === 0 ? 0 : Math.PI,
    hp: 1, maxHp: 1, state: 'idle', target: null, path: null, pathIdx: 0, direct: null, flow: null,
    goal: null, cooldown: 0, heat: 0, overheat: false, cargo: { type: 'metal', amount: 0 }, mineTimer: 0,
    stuckTicks: 0, lastX: x, lastY: y, thinkOffset: 0, retreat: false, retreatUntil: 0, garrison: false,
    buildTarget: null, lastHit: -99, deployedAt: st.time, visibleTo: [false, false], dead: false, pathPending: false,
    waitUntil: 0, hash: 0, attackFlash: 0,
  };
  if (kind === 'worker') {
    u.maxHp = WORKER.hp;
    u.stats = { speed: WORKER.speed, sight: WORKER.sight, clearance: 1, swampMult: 0.5, range: 0, hp: WORKER.hp };
  } else {
    const design = extra.design;
    const stats = computeStats(design);
    u.design = { ...design };
    u.stats = stats;
    u.maxHp = stats.hp;
    u.hash = hashDesign(design);
  }
  u.hp = u.maxHp;
  u.thinkOffset = u.id % 5;
  Object.assign(u, extra);
  st.units.push(u);
  return u;
}

import { designHash } from './design.js';
function hashDesign(d) { return designHash(d); }

export function unitsOf(st, side, kind) {
  const out = [];
  for (const u of st.units) if (!u.dead && u.side === side && (kind == null || u.kind === kind)) out.push(u);
  return out;
}

export function buildingsOf(st, side, type) {
  const out = [];
  for (const b of st.buildings) if (!b.dead && b.side === side && (type == null || b.type === type)) out.push(b);
  return out;
}

export function popCount(st, side) {
  let n = 0;
  for (const u of st.units) if (!u.dead && u.side === side) n++;
  for (const b of st.buildings) if (!b.dead && b.side === side) for (const q of b.queue) if (q.kind === 'worker' || q.kind === 'bot') n++;
  return n;
}

export function findBuilding(st, id) {
  for (const b of st.buildings) if (b.id === id && !b.dead) return b;
  return null;
}
export function findUnit(st, id) {
  for (const u of st.units) if (u.id === id && !u.dead) return u;
  return null;
}

export function nearestDropoff(st, side, x, y) {
  let best = null, bd = Infinity;
  for (const b of st.buildings) {
    if (b.dead || b.side !== side || !b.complete || !b.def.dropoff) continue;
    const d = Math.hypot(b.cx - x, b.cy - y);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

export function nearestRepair(st, side, x, y) {
  let best = null, bd = Infinity, bestRate = 0;
  for (const b of st.buildings) {
    if (b.dead || b.side !== side || !b.complete || !b.def.repair) continue;
    const d = Math.hypot(b.cx - x, b.cy - y) * (b.type === 'hq' ? 1.6 : 1);
    if (d < bd) { bd = d; best = b; bestRate = b.def.repair; }
  }
  return best;
}

/** Tier-2 parts are available when crystals exist and (on later levels) a laboratory is built. */
export function tier2Available(st, side) {
  const lvl = st.level;
  const lab = buildingsOf(st, side, 'lab').some((b) => b.complete);
  if (lab) return true;
  if (lvl.tier2NeedsLab) return false;
  return !!st.map.hasCrystals;
}

export function designCtx(st, side) {
  return {
    tier2: tier2Available(st, side),
    crystalsAvailable: !!st.map.hasCrystals,
    allowedChassis: side === 1 ? st.modifiers.enemyChassis : null,
  };
}

export function pickStartSite(st, side, angleDeg) {
  let best = null, bd = Infinity;
  const hq = HQ_POS[side];
  for (const s of st.map.sites) {
    if (s.kind !== 'base' || s.side !== side || s.usedBy != null) continue;
    const a = (Math.atan2(s.cy - hq.y, s.cx - hq.x) * 180) / Math.PI;
    let diff = Math.abs(((a - angleDeg + 540) % 360) - 180);
    if (diff < bd) { bd = diff; best = s; }
  }
  return best;
}

/**
 * Create a full game state.
 * opts: { levelIndex, seed, mode: 'campaign'|'spectate'|'stand', playerRuleAI }
 */
export function createGame(opts = {}) {
  resetIds();
  const levelIndex = opts.levelIndex ?? 1;
  const level = getLevel(levelIndex);
  const seed = opts.seed ?? 1234;
  const map = generateMap(level, seed);
  const st = {
    tick: 0, time: 0, seed, rng: mulberry32(seed ^ 0x9e3779b9),
    map, grid: map.grid, level, levelIndex,
    mode: opts.mode || 'campaign',
    units: [], buildings: [], projectiles: [], wrecks: [],
    sides: [sideState(0), sideState(1)],
    vis: [new Uint8Array(MAP_W * MAP_H), new Uint8Array(MAP_W * MAP_H)],
    explored: [new Uint8Array(MAP_W * MAP_H), new Uint8Array(MAP_W * MAP_H)],
    events: [], pathQueue: [], flows: new Map(), goals: new Map(),
    result: null, winner: null,
    modifiers: {
      enemyIncome: level.enemyIncome ?? 1, enemyChassis: level.enemyChassis || ['light', 'medium', 'heavy'],
      hqHpMult: level.hqHpMult ?? 1, garrison: level.garrison ?? 0, doctrine: level.doctrine || 'balanced',
      enemyArtillery: !!level.enemyArtillery, enemySecondFactory: !!level.enemySecondFactory,
      playerUnlocks: level.playerUnlocks || ['factory', 'powerplant'], resourcesMult: level.resourcesMult ?? 1,
    },
    effects: [], nextAIBudgetReset: 0,
  };
  st.sides[0].isRuleAI = !!opts.playerRuleAI;
  st.sides[1].isRuleAI = true;
  const resMult = st.modifiers.resourcesMult;
  for (const s of st.sides) { s.metal *= resMult; s.components *= resMult; }

  // Common goals for flow fields.
  st.goals.set('hq0', { x: HQ_POS[0].x, y: HQ_POS[0].y });
  st.goals.set('hq1', { x: HQ_POS[1].x, y: HQ_POS[1].y });
  st.goals.set('rally0', { x: 30, y: 30 });
  st.goals.set('rally1', { x: 70, y: 30 });
  for (const d of map.deposits) st.goals.set('dep' + d.id, { x: d.cx, y: d.cy });
  for (const s of map.sites) st.goals.set('site' + s.id, { x: s.cx, y: s.cy });

  for (const side of [0, 1]) {
    const hqTl = HQ_TL[side];
    addBuilding(st, side, 'hq', hqTl.x, hqTl.y, { complete: true });
    const factorySite = pickStartSite(st, side, side === 0 ? 0 : 180);
    if (factorySite) addBuilding(st, side, 'factory', factorySite.x, factorySite.y, { complete: true, siteId: factorySite.id });
    const ppSite = pickStartSite(st, side, 90);
    if (ppSite) addBuilding(st, side, 'powerplant', ppSite.x, ppSite.y, { complete: true, siteId: ppSite.id });
    if (side === 1 && st.modifiers.enemySecondFactory) {
      const s2 = pickStartSite(st, 1, 270);
      if (s2) addBuilding(st, 1, 'factory', s2.x, s2.y, { complete: true, siteId: s2.id });
    }
    if (side === 1 && st.modifiers.enemyArtillery) {
      const s3 = pickStartSite(st, 1, 0);
      if (s3) addBuilding(st, 1, 'artillery', s3.x, s3.y, { complete: true, siteId: s3.id });
    }
    // Starting workers.
    for (let i = 0; i < 4; i++) {
      const x = side === 0 ? 13.5 : 86.5;
      const y = 27.5 + i * 1.6;
      spawnUnit(st, side, 'worker', x, y);
    }
    st.sides[side].crystalReserve = map.hasCrystals ? 40 : 0;
  }
  // Enemy garrison: free defenders that never leave the base.
  const garrisonDesign = levelIndex >= 4 ? { chassis: 'heavy', drive: 'tracks', armor: 'heavy', weapon: 'cannon', battery: 'small', cooling: 'advanced', module: 'none' }
    : { chassis: 'medium', drive: 'tracks', armor: 'standard', weapon: 'cannon', battery: 'small', cooling: 'basic', module: 'none' };
  for (let i = 0; i < st.modifiers.garrison; i++) {
    const allowed = st.modifiers.enemyChassis;
    const d = { ...garrisonDesign };
    if (!allowed.includes(d.chassis)) d.chassis = allowed[allowed.length - 1];
    const u = spawnUnit(st, 1, 'bot', 84.5, 24.5 + i * 2.5, { design: d });
    u.garrison = true;
  }
  // Enemy doctrine sets its initial tactics.
  st.sides[1].tactics = doctrineTactics(st.modifiers.doctrine);
  return st;
}

export function doctrineTactics(doctrine) {
  const t = defaultTactics();
  if (doctrine === 'defensive') { t.stance = 'defend'; t.retreatAt = 0.45; t.groupSize = 6; }
  else if (doctrine === 'aggressive') { t.stance = 'attack'; t.retreatAt = 0.25; t.groupSize = 3; }
  else { t.stance = 'attack'; t.retreatAt = 0.35; t.groupSize = 5; }
  return t;
}

export { BUILD_ORDER };
