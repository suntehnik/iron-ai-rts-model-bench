// Economy, factories, worker harvesting and construction by workers.
import { BUILDINGS, WEAPONS } from './catalog.js';
import { computeStats, validateDesign } from './design.js';
import { WORKER, POP_CAP, FREE_WORKER_TIME, MAX_SITES_IN_PROGRESS, canAfford, pay, refund, addBuilding, spawnUnit, pushEvent,
  buildingsOf, unitsOf, popCount, findBuilding, nearestDropoff, designCtx } from './world.js';
import { goTo, stopUnit } from './move.js';

const COMPONENT_RATE = 4; // components per second, 2 metal each
const COMPONENT_POWER = 20;

// ---------------------------------------------------------------------------
// Orders (used by both the UI and validated agent actions)
// ---------------------------------------------------------------------------
export function factoryQueues(st, side) {
  return buildingsOf(st, side, 'factory').filter((b) => b.complete);
}

export function orderBatch(st, side, design, count) {
  const errors = validateDesign(design, designCtx(st, side));
  if (errors.length) return { ok: false, error: 'INVALID_DESIGN', errors, queued: 0 };
  const factories = factoryQueues(st, side);
  if (!factories.length) return { ok: false, error: 'NO_FACTORY', queued: 0 };
  const stats = computeStats(design);
  const room = POP_CAP - popCount(st, side);
  let n = Math.min(Math.floor(count), room, 10 - totalQueued(st, side));
  while (n > 0 && !canAfford(st, side, { metal: stats.cost.metal * n, components: stats.cost.components * n, crystals: stats.cost.crystals * n })) n--;
  if (n <= 0) return { ok: false, error: room <= 0 ? 'POP_CAP' : 'RESOURCES', queued: 0 };
  for (let i = 0; i < n; i++) {
    pay(st, side, stats.cost);
    let best = factories[0];
    for (const f of factories) if (f.queue.length < best.queue.length) best = f;
    best.queue.push({ kind: 'bot', design: { ...design }, stats, time: stats.buildTime, cost: { ...stats.cost } });
  }
  st.sides[side].design = { ...design };
  st.sides[side].stats.batchCount++;
  pushEvent(st, 'batch', side, `side${side} queued ${n} x ${designHashName(design)}`);
  return { ok: true, queued: n, error: null };
}

export function designHashName(d) {
  return `${d.chassis}/${d.weapon}/${d.armor}`;
}

function totalQueued(st, side) {
  let n = 0;
  for (const b of buildingsOf(st, side, 'factory')) n += b.queue.length;
  return n;
}

export function orderWorker(st, side) {
  const hq = buildingsOf(st, side, 'hq')[0];
  if (!hq) return { ok: false, error: 'NO_HQ' };
  if (popCount(st, side) >= POP_CAP) return { ok: false, error: 'POP_CAP' };
  if (hq.queue.length >= 3) return { ok: false, error: 'QUEUE_FULL' };
  if (!canAfford(st, side, WORKER.cost)) return { ok: false, error: 'RESOURCES' };
  pay(st, side, WORKER.cost);
  hq.queue.push({ kind: 'worker', time: WORKER.buildTime, cost: { ...WORKER.cost } });
  return { ok: true, error: null };
}

export function findSiteFor(st, side, type, where) {
  const candidates = st.map.sites.filter((s) => s.usedBy == null && (s.kind === 'forward' || s.side === side));
  if (!candidates.length) return null;
  const hq = buildingsOf(st, side, 'hq')[0];
  const hx = hq ? hq.cx : side === 0 ? 10 : 90, hy = hq ? hq.cy : 30;
  const score = (s) => {
    if (where === 'base' && s.kind !== 'base') return Infinity;
    if (where === 'forward' && s.kind !== 'forward') return Infinity;
    if (where === 'north') return s.cy + (s.kind === 'base' ? 100 : 0);
    if (where === 'south') return -s.cy + (s.kind === 'base' ? 100 : 0);
    return Math.hypot(s.cx - hx, s.cy - hy);
  };
  let best = null, bs = Infinity;
  for (const s of candidates) { const v = score(s); if (v < bs) { bs = v; best = s; } }
  return best;
}

export function orderBuilding(st, side, type, where = 'base', opts = {}) {
  const def = BUILDINGS[type];
  if (!def || !def.buildable) return { ok: false, error: 'NOT_BUILDABLE' };
  if (side === 0 && !st.modifiers.playerUnlocks.includes(type)) return { ok: false, error: 'LOCKED' };
  const inProgress = buildingsOf(st, side).filter((b) => !b.complete).length;
  if (inProgress >= MAX_SITES_IN_PROGRESS) return { ok: false, error: 'TOO_MANY_SITES' };
  if (!canAfford(st, side, def.cost)) return { ok: false, error: 'RESOURCES' };
  const site = opts.siteId != null ? st.map.sites[opts.siteId] : findSiteFor(st, side, type, where);
  if (!site || site.usedBy != null) return { ok: false, error: 'NO_SITE' };
  pay(st, side, def.cost);
  const b = addBuilding(st, side, type, site.x, site.y, { complete: false, siteId: site.id });
  b.workersWanted = opts.doubleWorkers ? 2 : 1;
  pushEvent(st, 'construction', side, `side${side} started ${type}`);
  assignBuilders(st, side);
  return { ok: true, error: null, building: b };
}

export function cancelBuilding(st, side, buildingId) {
  const b = findBuilding(st, buildingId);
  if (!b || b.side !== side || b.complete) return { ok: false, error: 'NOT_FOUND' };
  refund(st, side, b.def.cost, 0.75);
  removeBuilding(st, b);
  return { ok: true, error: null };
}

export function cancelQueue(st, side, buildingId) {
  const b = findBuilding(st, buildingId);
  if (!b || b.side !== side) return { ok: false, error: 'NOT_FOUND' };
  let n = 0;
  for (const item of b.queue) { refund(st, side, item.cost); n++; }
  b.queue.length = 0; b.progressTimer = 0;
  return { ok: true, error: null, refunded: n };
}

export function removeBuilding(st, b) {
  b.dead = true;
  const g = st.grid;
  for (let y = b.y; y < b.y + b.size; y++) for (let x = b.x; x < b.x + b.size; x++) if (x >= 0 && y >= 0 && x < g.w && y < g.h) g.occ[y * g.w + x] = 0;
  if (b.siteId != null && st.map.sites[b.siteId] && st.map.sites[b.siteId].usedBy === b.id) st.map.sites[b.siteId].usedBy = null;
  for (const w of st.units) if (w.buildTarget === b.id) { w.buildTarget = null; if (w.state === 'build') w.state = 'idle'; }
  st.buildings = st.buildings.filter((x) => x !== b);
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------
export function assignBuilders(st, side) {
  const sites = buildingsOf(st, side).filter((b) => !b.complete);
  const workers = unitsOf(st, side, 'worker');
  for (const b of sites) {
    const assigned = workers.filter((w) => w.buildTarget === b.id);
    const want = b.workersWanted || 1;
    if (assigned.length > want) for (let i = want; i < assigned.length; i++) { assigned[i].buildTarget = null; if (assigned[i].state === 'build') assigned[i].state = 'idle'; }
    if (assigned.length < want) {
      let best = null, bs = Infinity;
      for (const w of workers) {
        if (w.buildTarget != null || w.retreat) continue;
        const score = Math.hypot(w.x - b.cx, w.y - b.cy) + w.cargo.amount * 0.5;
        if (score < bs) { bs = score; best = w; }
      }
      if (best) { best.buildTarget = b.id; best.state = 'build'; best.resId = null; }
    }
  }
}

function completeBuilding(st, b) {
  b.complete = true; b.progress = 1; b.hp = b.maxHp;
  for (const w of st.units) if (w.buildTarget === b.id) { w.buildTarget = null; w.state = w.cargo.amount > 0 ? 'toDrop' : 'idle'; }
  pushEvent(st, 'building_complete', b.side, `${b.type} ready`, { type: b.type });
}

function updateConstruction(st, b, dt) {
  let present = 0;
  for (const w of st.units) {
    if (w.dead || w.buildTarget !== b.id || w.retreat) continue;
    if (Math.hypot(w.x - b.cx, w.y - b.cy) <= b.size / 2 + 1.8) present++;
  }
  b.workersPresent = present;
  if (present > 0) {
    b.progress = Math.min(1, b.progress + (dt * (present === 1 ? 1 : 1.6)) / b.def.buildTime);
    b.hp = Math.min(b.maxHp, Math.max(b.hp, b.maxHp * (0.1 + 0.9 * b.progress)));
    if (b.progress >= 1) completeBuilding(st, b);
  }
}

// ---------------------------------------------------------------------------
// Power & components
// ---------------------------------------------------------------------------
export function updatePower(st, side) {
  const s = st.sides[side];
  let supply = 0, demand = 0;
  for (const b of st.buildings) {
    if (b.dead || b.side !== side || !b.complete) continue;
    if (b.def.supply) supply += b.def.supply;
    if (b.type === 'hq') supply += 50;
    if (b.type === 'factory' && b.queue.length) demand += b.def.power;
    else if (b.type === 'dock') { if (b.repairing) demand += b.def.power; }
    else if (b.def.power && b.type !== 'factory') demand += b.def.power;
  }
  if (s.makingComponents) demand += COMPONENT_POWER;
  s.power.supply = supply;
  s.power.demand = demand;
  s.power.ratio = demand <= 0 ? 1 : supply <= 0 ? 0 : Math.min(1, supply / demand);
}

function updateComponents(st, side, dt) {
  const s = st.sides[side];
  const hq = buildingsOf(st, side, 'hq').some((b) => b.complete);
  s.makingComponents = false;
  if (!hq) return;
  if (s.components >= s.componentTarget || s.metal < 2) return;
  s.makingComponents = true;
  const amount = Math.min(COMPONENT_RATE * dt * s.power.ratio, (s.componentTarget - s.components), s.metal / 2);
  s.metal -= amount * 2;
  s.components += amount;
}

// ---------------------------------------------------------------------------
// Factories and HQ
// ---------------------------------------------------------------------------
function spawnExit(st, b, side) {
  const cands = [];
  const front = side === 0 ? b.x + b.size + 0.6 : b.x - 0.6;
  for (let k = 0; k < 6; k++) cands.push({ x: front + (side === 0 ? (k % 2) * 0.9 : -(k % 2) * 0.9), y: b.cy - 1.5 + Math.floor(k / 2) * 1.5 });
  const g = st.grid;
  for (const c of cands) {
    const x = Math.floor(c.x), y = Math.floor(c.y);
    if (x >= 0 && y >= 0 && x < g.w && y < g.h && !g.occ[y * g.w + x] && g.cells[y * g.w + x] !== 1 && g.cells[y * g.w + x] !== 2 && g.cells[y * g.w + x] !== 4) return c;
  }
  return { x: b.cx, y: b.y + b.size + 1 };
}

function updateProduction(st, b, side, dt) {
  if (!b.queue.length) { b.active = false; b.progressTimer = 0; return; }
  const item = b.queue[0];
  b.active = true;
  b.progressTimer += dt * (b.type === 'factory' ? st.sides[side].power.ratio : 1);
  if (b.progressTimer >= item.time) {
    b.progressTimer -= item.time;
    b.queue.shift();
    const pos = spawnExit(st, b, side);
    if (item.kind === 'worker') spawnUnit(st, side, 'worker', pos.x, pos.y);
    else spawnUnit(st, side, 'bot', pos.x, pos.y, { design: item.design });
    st.sides[side].stats.built++;
  }
}

function updateHq(st, b, side, dt) {
  const s = st.sides[side];
  updateProduction(st, b, side, dt);
  if (b.queue.length) return;
  const workers = unitsOf(st, side, 'worker').length;
  if (workers === 0) {
    b.spawnTimer += dt;
    if (b.spawnTimer >= FREE_WORKER_TIME && popCount(st, side) < POP_CAP) {
      b.spawnTimer = 0;
      const pos = spawnExit(st, b, side);
      spawnUnit(st, side, 'worker', pos.x, pos.y);
      pushEvent(st, 'free_worker', side, 'free worker issued');
    }
  } else b.spawnTimer = 0;
}

// ---------------------------------------------------------------------------
// Workers
// ---------------------------------------------------------------------------
function resourceOptions(st, side, w) {
  const s = st.sides[side];
  const wantCrystal = st.map.hasCrystals && s.crystals < s.crystalReserve && (s.crystalWorkers || 0) < Math.ceil((s.workerCount || 1) * 0.35);
  const opts = [];
  for (const d of st.map.deposits) {
    if (d.amount <= 0) continue;
    if (d.type === 'crystal' && !wantCrystal) continue;
    opts.push({ kind: 'deposit', id: d.id, x: d.cx, y: d.cy, type: d.type, key: 'dep' + d.id });
  }
  for (const k of st.wrecks) if (k.amount > 0) opts.push({ kind: 'wreck', id: k.id, x: k.x, y: k.y, type: 'metal', key: null });
  let best = null, bd = Infinity;
  for (const o of opts) { const d = Math.hypot(o.x - w.x, o.y - w.y); if (d < bd) { bd = d; best = o; } }
  return best;
}

export function thinkWorker(st, w, dt) {
  const side = w.side;
  const s = st.sides[side];
  if (st.time - w.lastHit < 0.5 && !w.retreat) { w.retreat = true; w.retreatUntil = st.time + 6; }
  if (w.retreat) {
    if (st.time > w.retreatUntil && st.time - w.lastHit > 3) { w.retreat = false; w.state = 'idle'; }
    else {
      const hq = buildingsOf(st, side, 'hq')[0];
      if (hq) goTo(st, w, hq.cx, hq.cy, 'hq' + side); else stopUnit(w);
      return;
    }
  }
  if (w.buildTarget != null) {
    const b = findBuilding(st, w.buildTarget);
    if (!b || b.complete) { w.buildTarget = null; w.state = 'idle'; }
    else {
      const d = Math.hypot(w.x - b.cx, w.y - b.cy);
      if (d > b.size / 2 + 1.5) goTo(st, w, b.cx, b.cy, b.siteId != null ? 'site' + b.siteId : null);
      else stopUnit(w);
      return;
    }
  }
  if (w.state === 'idle' || w.state === 'toRes') {
    if (w.state === 'idle') { w.res = resourceOptions(st, side, w); w.state = 'toRes'; }
    if (!w.res) { stopUnit(w); return; }
    const r = w.res;
    const live = r.kind === 'deposit' ? st.map.deposits[r.id] : st.wrecks.find((k) => k.id === r.id);
    if (!live || live.amount <= 0) { w.state = 'idle'; return; }
    const d = Math.hypot(r.x - w.x, r.y - w.y);
    if (d <= 2.3) {
      stopUnit(w);
      w.state = 'mining';
      w.mineTimer = WORKER.carry / (r.type === 'crystal' ? WORKER.crystalRate : WORKER.metalRate);
      return;
    }
    goTo(st, w, r.x, r.y, r.key);
    return;
  }
  if (w.state === 'mining') {
    const r = w.res;
    const live = r.kind === 'deposit' ? st.map.deposits[r.id] : st.wrecks.find((k) => k.id === r.id);
    if (!live) { w.state = 'idle'; return; }
    w.mineTimer -= dt;
    if (w.mineTimer <= 0) {
      const amount = Math.min(WORKER.carry, live.amount);
      live.amount -= amount;
      w.cargo = { type: r.type, amount };
      if (live.amount <= 0 && r.kind === 'deposit') pushEvent(st, 'deposit_depleted', side, 'deposit depleted', { x: live.cx, y: live.cy });
      if (live.amount <= 0 && r.kind === 'wreck') st.wrecks = st.wrecks.filter((k) => k !== live);
      w.state = 'toDrop';
    }
    return;
  }
  if (w.state === 'toDrop') {
    const drop = nearestDropoff(st, side, w.x, w.y);
    if (!drop) { stopUnit(w); return; }
    const d = Math.hypot(drop.cx - w.x, drop.cy - w.y);
    if (d <= drop.size / 2 + 1.7) {
      const inc = side === 1 ? st.modifiers.enemyIncome : 1;
      if (w.cargo.type === 'crystal') s.crystals += w.cargo.amount;
      else { s.metal += w.cargo.amount * inc; s.stats.metalGathered += w.cargo.amount; }
      w.cargo = { type: 'metal', amount: 0 };
      w.state = 'idle';
      stopUnit(w);
      return;
    }
    goTo(st, w, drop.cx, drop.cy, 'bld' + drop.id);
    return;
  }
}

// ---------------------------------------------------------------------------
// Per-tick side update
// ---------------------------------------------------------------------------
export function updateSideEconomy(st, side, dt) {
  const s = st.sides[side];
  const workers = unitsOf(st, side, 'worker');
  s.workerCount = workers.length;
  let cw = 0;
  for (const w of workers) if (w.cargo.type === 'crystal' || (w.res && w.res.type === 'crystal' && w.state !== 'toDrop')) cw++;
  s.crystalWorkers = cw;
  s.makingComponents = false;
  updatePower(st, side);
  updateComponents(st, side, dt);
  for (const b of buildingsOf(st, side)) {
    if (b.type === 'hq') { st.goals.set('bld' + b.id, { x: b.cx, y: b.cy }); updateHq(st, b, side, dt); }
    else if (b.type === 'factory') updateProduction(st, b, side, dt);
    else if (b.def.dropoff) st.goals.set('bld' + b.id, { x: b.cx, y: b.cy });
  }
  if (st.tick % 10 === side * 5) assignBuilders(st, side);
  for (const b of buildingsOf(st, side)) if (!b.complete) updateConstruction(st, b, dt);
  for (const w of workers) if ((st.tick + w.thinkOffset) % 5 === 0) thinkWorker(st, w, 0.25);
}

/** Repair afloat: HQ and docks heal nearby damaged friendly machines. */
export function updateRepairs(st, side, dt) {
  const s = st.sides[side];
  for (const b of buildingsOf(st, side)) {
    if (!b.complete || !b.def.repair) continue;
    b.repairing = false;
    if (b.type === 'dock' && s.power.ratio <= 0) continue;
    const r = b.size / 2 + 2.5;
    for (const u of st.units) {
      if (u.dead || u.side !== side || u.hp >= u.maxHp) continue;
      if (Math.hypot(u.x - b.cx, u.y - b.cy) <= r) {
        u.hp = Math.min(u.maxHp, u.hp + b.def.repair * dt * (b.type === 'dock' ? s.power.ratio : 1));
        b.repairing = true;
      }
    }
  }
}

export { COMPONENT_POWER };
