import type { World, Unit, Building, Team, BuildingKind, Cost, Design, QueueItem } from './types.ts';
import { DT } from './types.ts';
import { BUILDINGS, HARVESTER, FABRICATOR, BUILD_MAX_PARALLEL, CANCEL_REFUND, DESIGN_HARVESTER } from './data.ts';
import { computeStats, designAvailability } from './design.ts';
import { nearestPassable } from './nav.ts';
import { steer } from './move.ts';
import { makeUnit, harvesterStats, getBuilding, pushFx, logEvent, teamPower, popUsed, popCap, buildingEdgeDist, isVisible } from './core.ts';

const hqOf = (w: World, team: Team): Building | undefined => w.buildings.find(b => b.team === team && b.kind === 'hq' && b.hp > 0);

export function canAfford(w: World, team: Team, c: Cost, k = 1): boolean {
  const t = w.teams[team];
  return t.metal >= c.m * k - 1e-6 && t.comp >= c.c * k - 1e-6 && t.crystal >= c.x * k - 1e-6;
}
export function pay(w: World, team: Team, c: Cost, k = 1): void {
  const t = w.teams[team];
  t.metal -= c.m * k; t.comp -= c.c * k; t.crystal -= c.x * k;
  t.stats.spentMetal += c.m * k;
}
export function refund(w: World, team: Team, c: Cost, k = 1): void {
  const t = w.teams[team];
  t.metal += c.m * k; t.comp += c.c * k; t.crystal += c.x * k;
}

// ------------------------------------------------------------------ production
export interface Res { ok: boolean; code: string; params?: Record<string, number | string> }

export function queueBatch(w: World, team: Team, tplId: string, count: number): Res {
  const ts = w.teams[team];
  const tpl = ts.templates.find(t => t.id === tplId);
  if (!tpl) return { ok: false, code: 'no_template' };
  count = Math.max(1, Math.min(10, Math.floor(count)));
  const stats = computeStats(tpl.design);
  if (!stats.valid) return { ok: false, code: 'invalid_design', params: { err: stats.errors[0].code } };
  const lock = designAvailability(tpl.design, ts);
  if (lock.length) return { ok: false, code: lock[0].code };
  const factories = w.buildings.filter(b => b.team === team && b.kind === 'factory' && b.built);
  if (!factories.length) return { ok: false, code: 'no_factory' };
  const f = factories.reduce((a, b) => (a.queue.length <= b.queue.length ? a : b));
  if (f.queue.length >= 4) return { ok: false, code: 'queue_full' };
  if (!canAfford(w, team, stats.cost, count)) return { ok: false, code: 'no_resources', params: { m: stats.cost.m * count, c: stats.cost.c * count, x: stats.cost.x * count } };
  pay(w, team, stats.cost, count);
  f.queue.push({ tpl: tplId, design: { ...tpl.design }, stats, count, done: 0, progress: 0, paid: true });
  return { ok: true, code: 'queued', params: { count, time: Math.round(stats.buildTime * count) } };
}

export function cancelQueue(w: World, team: Team): number {
  let n = 0;
  for (const b of w.buildings) {
    if (b.team !== team || b.kind !== 'factory') continue;
    for (const it of b.queue) {
      const rem = it.count - it.done - (it.progress > 0 ? 0 : 0);
      refund(w, team, it.stats.cost, rem);
      n += rem;
    }
    b.queue = [];
    b.active = false;
  }
  return n;
}

export function queueHarvesters(w: World, team: Team, n: number): Res {
  const hq = hqOf(w, team);
  if (!hq) return { ok: false, code: 'no_hq' };
  const have = w.units.filter(u => u.team === team && u.kind === 'harvester').length + hq.queue.reduce((s, i) => s + i.count - i.done, 0);
  n = Math.min(n, HARVESTER.maxPerTeam - have);
  if (n <= 0) return { ok: false, code: 'max_harvesters' };
  if (!canAfford(w, team, HARVESTER.cost, n)) return { ok: false, code: 'no_resources' };
  pay(w, team, HARVESTER.cost, n);
  hq.queue.push({ tpl: 'h', design: DESIGN_HARVESTER, stats: harvesterStats(), count: n, done: 0, progress: 0, paid: true });
  return { ok: true, code: 'queued', params: { count: n } };
}

function spawnPoint(w: World, b: Building, team: Team): { x: number; y: number } {
  const r = w.rally[team];
  const a = Math.atan2(r.y - b.y, r.x - b.x);
  const d = b.size / 2 + 2.6;
  const p = nearestPassable(w, Math.floor(b.x + Math.cos(a) * d), Math.floor(b.y + Math.sin(a) * d), 0, 8);
  return p ? { x: p[0] + 0.5, y: p[1] + 0.5 } : { x: b.x + d, y: b.y };
}

function updateProduction(w: World, dt: number, pf: [number, number]): void {
  for (const b of w.buildings) {
    if (!b.built || (b.kind !== 'factory' && b.kind !== 'hq')) continue;
    const team = b.team;
    const it: QueueItem | undefined = b.queue[0];
    if (!it) { b.active = false; continue; }
    const need = it.tpl !== 'h' && it.stats.cls === 'heavy' ? 2 : 1;
    if (popUsed(w, team) + need > popCap(w, team)) { b.active = false; w.cache.popBlocked[team] = true; continue; }
    b.active = true;
    const rate = b.kind === 'hq' ? 1 : pf[team];
    it.progress += dt * rate;
    const bt = it.tpl === 'h' ? HARVESTER.buildTime : it.stats.buildTime;
    if (it.progress >= bt) {
      it.progress = 0; it.done++;
      const p = spawnPoint(w, b, team);
      if (it.tpl === 'h') { const u = makeUnit(w, team, 'harvester', 'h', p.x, p.y); u.hstate = 'idle'; }
      else {
        const u = makeUnit(w, team, it.design, it.tpl, p.x, p.y);
        u.facing = Math.atan2(w.rally[team].y - p.y, w.rally[team].x - p.x);
        w.teams[team].stats.produced++;
      }
      pushFx(w, { k: 'spawn', t: w.time, x: p.x, y: p.y, team });
      if (it.done >= it.count) b.queue.shift();
    }
  }
}

function updateFabricators(w: World, dt: number, pf: [number, number]): void {
  for (const b of w.buildings) {
    if (b.kind !== 'fabricator' || !b.built) continue;
    const ts = w.teams[b.team];
    const want = ts.comp < ts.compTarget && ts.metal >= 20;
    b.active = want;
    if (!want) continue;
    const amt = Math.min(FABRICATOR.rate * pf[b.team] * dt, (ts.metal - 10) / FABRICATOR.metalPerComp);
    if (amt <= 0) { b.active = false; continue; }
    ts.metal -= amt * FABRICATOR.metalPerComp;
    ts.comp += amt;
  }
}

// ------------------------------------------------------------------ auto production & harvester quota
export function autoProduction(w: World, team: Team): void {
  const ts = w.teams[team];
  if (!ts.autoProd) return;
  for (const f of w.buildings) {
    if (f.team !== team || f.kind !== 'factory' || !f.built || f.queue.length > 0) continue;
    const opts = ts.templates.filter(t => t.enabled && t.weight > 0);
    if (!opts.length) return;
    const counts: Record<string, number> = (w.cache.tplCount ??= {});
    const tcount = (t: string) => counts[team + t] ?? 0;
    opts.sort((a, b) => tcount(a.id) / a.weight - tcount(b.id) / b.weight);
    for (const tpl of opts) {
      const stats = computeStats(tpl.design);
      if (!stats.valid || designAvailability(tpl.design, ts).length) continue;
      let n = Math.min(ts.batchSize, Math.max(1, Math.floor(ts.metal / Math.max(1, stats.cost.m))));
      while (n > 0 && !canAfford(w, team, stats.cost, n)) n--;
      if (n <= 0) continue;
      if (queueBatch(w, team, tpl.id, n).ok) { counts[team + tpl.id] = tcount(tpl.id) + n; }
      break;
    }
  }
}

function harvesterQuota(w: World, team: Team): void {
  const ts = w.teams[team];
  const hq = hqOf(w, team);
  if (!hq) return;
  const have = w.units.filter(u => u.team === team && u.kind === 'harvester').length;
  const queued = hq.queue.reduce((s, i) => s + i.count - i.done, 0);
  if (have + queued < ts.harvesterTarget && ts.metal >= HARVESTER.cost.m + 40) queueHarvesters(w, team, 1);
  const t: number = (w.cache.freeH[team] ??= 0);
  if (have === 0 && queued === 0) {
    w.cache.freeH[team] = t + 1;
    if (t >= 8) {
      w.cache.freeH[team] = 0;
      hq.queue.push({ tpl: 'h', design: DESIGN_HARVESTER, stats: harvesterStats(), count: 1, done: 0, progress: 0, paid: true });
      logEvent(w, 'free_harvester', team);
    }
  } else w.cache.freeH[team] = 0;
}

// ------------------------------------------------------------------ construction
export function unlockedKinds(w: World, team: Team): BuildingKind[] { return w.teams[team].unlockedBuildings; }

export function freePads(w: World, team: Team, kind: BuildingKind, site?: string): number[] {
  const def = BUILDINGS[kind];
  const hq = w.map.hq[team];
  const out = w.map.pads.filter(p => {
    if (w.padUse[p.id] !== undefined) return false;
    if (p.owner !== -1 && p.owner !== team) return false;
    if (def.forward && p.zone !== 'forward') return false;
    if (site === 'base' && p.zone !== 'base') return false;
    if (site === 'forward' && p.zone !== 'forward') return false;
    if ((site === 'north' || site === 'south') && p.side !== site && !(p.side === 'mid')) return false;
    return true;
  });
  // prefer pads closest to our HQ for base buildings / closest to the front otherwise
  out.sort((a, b) => Math.hypot(a.x - hq.x, a.y - hq.y) - Math.hypot(b.x - hq.x, b.y - hq.y));
  if (site === 'forward' || def.forward) out.reverse();
  return out.map(p => p.id);
}

export function orderBuild(w: World, team: Team, kind: BuildingKind, opts: { site?: string; padId?: number } = {}): Res {
  const ts = w.teams[team];
  const def = BUILDINGS[kind];
  if (kind === 'hq' || !ts.unlockedBuildings.includes(kind)) return { ok: false, code: 'locked', params: { building: kind } };
  if (kind === 'artillery' && !w.spectator && team === 0) return { ok: false, code: 'locked', params: { building: kind } };
  if (kind === 'lab' && w.buildings.some(b => b.team === team && b.kind === 'lab')) return { ok: false, code: 'already_built', params: { building: kind } };
  if (kind === 'factory' && w.buildings.filter(b => b.team === team && b.kind === 'factory').length >= 2) return { ok: false, code: 'max_factories' };
  const active = w.buildings.filter(b => b.team === team && !b.built).length;
  if (active >= BUILD_MAX_PARALLEL) return { ok: false, code: 'build_limit' };
  let pad = opts.padId;
  if (pad === undefined) {
    const free = freePads(w, team, kind, opts.site);
    if (!free.length) return { ok: false, code: 'no_pad', params: { building: kind } };
    pad = free[0];
  } else if (w.padUse[pad] !== undefined) return { ok: false, code: 'no_pad' };
  if (!canAfford(w, team, def.cost)) return { ok: false, code: 'no_resources', params: { m: def.cost.m, c: def.cost.c, x: def.cost.x } };
  const p = w.map.pads[pad];
  pay(w, team, def.cost);
  const b = addBuilding2(w, team, kind, p.x, p.y, pad);
  assignBuilders(w, b, 1);
  logEvent(w, 'build_ordered', team, { building: kind });
  return { ok: true, code: 'build_ordered', params: { building: kind, pad } };
}

import { addBuilding } from './core.ts';
function addBuilding2(w: World, team: Team, kind: BuildingKind, x: number, y: number, pad: number): Building {
  return addBuilding(w, team, kind, x, y, pad, false, BUILDINGS[kind].cost);
}

export function assignBuilders(w: World, b: Building, n: number): number {
  let got = 0;
  for (let k = 0; k < n; k++) {
    let best: Unit | null = null, bs = 1e9;
    for (const u of w.units) {
      if (u.team !== b.team || u.kind !== 'harvester' || u.hstate === 'building' || u.hstate === 'fleeing') continue;
      const s = u.cargo * 3 + Math.hypot(u.x - b.x, u.y - b.y);
      if (s < bs) { bs = s; best = u; }
    }
    if (!best) break;
    best.hstate = 'building'; best.buildId = b.id; best.path = null;
    b.builders.push(best.id);
    got++;
  }
  return got;
}

export function addSecondBuilder(w: World, buildingId: number): boolean {
  const b = getBuilding(w, buildingId);
  if (!b || b.built || b.builders.length >= 2) return false;
  return assignBuilders(w, b, 1) > 0;
}

export function cancelBuild(w: World, buildingId: number): boolean {
  const b = getBuilding(w, buildingId);
  if (!b || b.built || b.kind === 'hq') return false;
  refund(w, b.team, b.cost, CANCEL_REFUND);
  releaseBuilders(w, b);
  removeScaffold(w, b);
  return true;
}

function releaseBuilders(w: World, b: Building): void {
  for (const id of b.builders) {
    const u = (w.cache.units as Map<number, Unit>).get(id);
    if (u && u.hstate === 'building') { u.hstate = 'idle'; u.buildId = 0; }
  }
  b.builders = [];
}
import { removeBuilding } from './core.ts';
function removeScaffold(w: World, b: Building): void { removeBuilding(w, b); }

function updateConstruction(w: World, dt: number): void {
  for (const b of w.buildings) {
    if (b.built) continue;
    const def = BUILDINGS[b.kind];
    b.builders = b.builders.filter(id => { const u = (w.cache.units as Map<number, Unit>).get(id); return !!u && u.hp > 0 && u.buildId === b.id; });
    if (b.builders.length === 0) { assignBuilders(w, b, 1); }
    let present = 0;
    for (const id of b.builders) {
      const u = (w.cache.units as Map<number, Unit>).get(id)!;
      if (u.hstate === 'building' && buildingEdgeDist(b, u.x, u.y) <= 3.4) present++;
    }
    b.paused = present === 0;
    if (present > 0) {
      const rate = (present >= 2 ? 1.6 : 1) / def.buildTime;
      b.progress = Math.min(1, b.progress + rate * dt);
      b.hp = Math.min(b.maxHp, b.hp + (b.maxHp * 0.9 * rate * dt));
      if (b.progress >= 1) {
        b.built = true; b.hp = Math.max(b.hp, b.maxHp * 0.95);
        releaseBuilders(w, b);
        pushFx(w, { k: 'built', t: w.time, x: b.x, y: b.y });
        logEvent(w, 'built', b.team, { building: b.kind });
      }
    }
  }
}

// ------------------------------------------------------------------ harvesters
function dropPoints(w: World, team: Team): Building[] {
  return w.buildings.filter(b => b.team === team && b.built && (b.kind === 'hq' || b.kind === 'depot'));
}

function nearestDrop(w: World, u: Unit): Building | undefined {
  let best: Building | undefined, bd = 1e9;
  for (const b of dropPoints(w, u.team)) { const d = Math.hypot(b.x - u.x, b.y - u.y); if (d < bd) { bd = d; best = b; } }
  return best;
}

function ringSeeds(b: Building): { x: number; y: number }[] {
  const r = b.size / 2 + 2.2, out = [];
  for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; out.push({ x: b.x + Math.cos(a) * r, y: b.y + Math.sin(a) * r }); }
  return out;
}

function dangerAt(w: World, team: Team, x: number, y: number): number {
  let n = 0;
  for (const e of w.units) {
    if (e.team === team || e.kind !== 'robot') continue;
    if (Math.abs(e.x - x) < 15 && Math.abs(e.y - y) < 15 && isVisible(w, team, e.x, e.y)) n++;
  }
  return n;
}

function chooseDeposit(w: World, u: Unit): void {
  const ts = w.teams[u.team];
  const crystalHarv = w.units.filter(h => h.team === u.team && h.kind === 'harvester' && h.cargoType === 'crystal' && h.hstate !== 'idle').length;
  const total = w.units.filter(h => h.team === u.team && h.kind === 'harvester').length;
  const wantCrystal = ts.crystal < ts.crystalReserve && w.deposits.some(d => d.type === 'crystal' && d.amount > 0) && crystalHarv < Math.max(1, Math.round(total * 0.3));
  let best = 0, bs = 1e9;
  const drop = nearestDrop(w, u);
  for (const d of w.deposits) {
    if (d.amount <= 0) continue;
    if ((d.type === 'crystal') !== wantCrystal) continue;
    // forward deposits closer to the enemy's HQ than ours are avoided when guarded
    let s = Math.hypot(d.x - u.x, d.y - u.y) * 0.5;
    let dd = 1e9;
    for (const dp of dropPoints(w, u.team)) dd = Math.min(dd, Math.hypot(dp.x - d.x, dp.y - d.y));
    s += dd + dangerAt(w, u.team, d.x, d.y) * 25;
    if (d.scrap) s -= 6;
    s += w.units.filter(h => h.team === u.team && h.kind === 'harvester' && h.depositId === d.id && h !== u).length * 6;
    if (s < bs) { bs = s; best = d.id; }
  }
  void drop;
  u.depositId = best;
  u.cargoType = best ? w.deposits.find(d => d.id === best)!.type : 'metal';
}

export function updateHarvester(w: World, u: Unit, dt: number): void {
  const ts = w.teams[u.team];
  const hq = hqOf(w, u.team);
  if (!hq) return;
  const pf = w.cache.pf[u.team] as number;
  // flee from fire
  if (u.hstate !== 'fleeing' && w.time - u.lastHitT < 1.2) {
    u.hstate = 'fleeing'; u.timer = 0; u.path = null;
  }
  switch (u.hstate) {
    case 'fleeing': {
      u.timer += dt;
      steer(w, u, hq.x, hq.y, dt, { arrive: hq.size / 2 + 2.4, flowKey: 'hq' + u.team, seeds: ringSeeds(hq) });
      if (u.timer > 5 && w.time - u.lastHitT > 4) {
        const b = u.buildId ? getBuilding(w, u.buildId) : undefined;
        u.hstate = b && !b.built ? 'building' : (u.cargo > 0 ? 'toDrop' : 'idle');
      }
      return;
    }
    case 'idle': {
      u.timer += dt;
      if (u.cargo > 0) { u.hstate = 'toDrop'; return; }
      if (u.timer > 0.4 || !u.depositId) {
        u.timer = 0;
        chooseDeposit(w, u);
        if (u.depositId) u.hstate = 'toDeposit';
      }
      u.moving = false;
      return;
    }
    case 'toDeposit': {
      const d = w.deposits.find(q => q.id === u.depositId);
      if (!d || d.amount <= 0) { u.hstate = 'idle'; u.depositId = 0; return; }
      if (steer(w, u, d.x, d.y, dt, { arrive: 2.0, flowKey: 'dep' + d.id, seeds: [{ x: d.x, y: d.y }] })) { u.hstate = 'loading'; u.timer = d.type === 'crystal' ? HARVESTER.loadTimeCrystal : HARVESTER.loadTime; u.cargoType = d.type; }
      return;
    }
    case 'loading': {
      u.moving = false;
      u.timer -= dt;
      if (u.timer <= 0) {
        const d = w.deposits.find(q => q.id === u.depositId);
        if (d && d.amount > 0) {
          const cap = d.type === 'crystal' ? HARVESTER.cargoCrystal : HARVESTER.cargoMetal;
          const take = Math.min(cap, d.amount);
          d.amount -= take; u.cargo = take; u.cargoType = d.type;
          if (d.amount <= 0) w.deposits.splice(w.deposits.indexOf(d), 1);
        }
        u.hstate = u.cargo > 0 ? 'toDrop' : 'idle';
      }
      return;
    }
    case 'toDrop': {
      const drop = nearestDrop(w, u);
      if (!drop) { u.hstate = 'idle'; return; }
      u.dropId = drop.id;
      const key = drop.kind === 'hq' ? 'hq' + u.team : 'drop' + drop.id;
      if (steer(w, u, drop.x, drop.y, dt, { arrive: drop.size / 2 + 2.4, flowKey: key, seeds: ringSeeds(drop) })) { u.hstate = 'unloading'; u.timer = HARVESTER.unloadTime; }
      return;
    }
    case 'unloading': {
      u.moving = false;
      u.timer -= dt * pf;
      if (u.timer <= 0) {
        if (u.cargoType === 'crystal') { ts.crystal += u.cargo; ts.stats.crystalMined += u.cargo; }
        else { const g = u.cargo * ts.income; ts.metal += g; ts.stats.metalMined += g; }
        u.cargo = 0; u.hstate = 'idle'; u.timer = 0;
      }
      return;
    }
    case 'building': {
      const b = u.buildId ? getBuilding(w, u.buildId) : undefined;
      if (!b || b.built) { u.hstate = u.cargo > 0 ? 'toDrop' : 'idle'; u.buildId = 0; return; }
      steer(w, u, b.x, b.y, dt, { arrive: b.size / 2 + 2.2, flowKey: 'bld' + b.id, seeds: ringSeeds(b) });
      return;
    }
  }
}

export function updateEconomy(w: World, dt: number): void {
  const pw0 = teamPower(w, 0), pw1 = teamPower(w, 1);
  // set active flags first (production / fabricators), then recompute demand
  w.cache.pf = [pw0.factor, pw1.factor];
  w.cache.popBlocked = [false, false];
  updateFabricators(w, dt, w.cache.pf);
  updateProduction(w, dt, w.cache.pf);
  updateConstruction(w, dt);
  const p0 = teamPower(w, 0), p1 = teamPower(w, 1);
  w.cache.pf = [p0.factor, p1.factor];
  w.cache.power = [p0, p1];
  if (w.tick % 10 === 0) {
    for (const team of [0, 1] as Team[]) { autoProduction(w, team); harvesterQuota(w, team); }
  }
}

export { DT, logEvent };
