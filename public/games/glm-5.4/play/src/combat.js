// Visibility, targeting, firing, projectiles, turrets and damage.
import { losClear, idx, lineClear } from './grid.js';
import { buildingsOf, unitsOf, pushEvent, nearestRepair, findBuilding, findUnit } from './world.js';
import { goTo, stopUnit } from './move.js';
import { removeBuilding } from './production.js';

const SIGHT_WORKER = 16;

// ---------------------------------------------------------------------------
// Fog of war
// ---------------------------------------------------------------------------
let bestDist = null, bestEye = null;
export function updateVisibility(st) {
  const g = st.grid, n = g.w * g.h;
  if (!bestDist || bestDist.length !== n) { bestDist = new Float32Array(n); bestEye = new Int32Array(n); }
  for (const side of [0, 1]) {
    const eyes = [];
    for (const u of st.units) if (!u.dead && u.side === side) eyes.push({ x: u.x, y: u.y, r: u.kind === 'worker' ? SIGHT_WORKER : u.stats.sight });
    for (const b of st.buildings) if (!b.dead && b.side === side && b.complete) eyes.push({ x: b.cx, y: b.cy, r: b.def.sight });
    bestDist.fill(Infinity); bestEye.fill(-1);
    for (let e = 0; e < eyes.length; e++) {
      const eye = eyes[e];
      const x0 = Math.max(0, Math.floor(eye.x - eye.r)), x1 = Math.min(g.w - 1, Math.ceil(eye.x + eye.r));
      const y0 = Math.max(0, Math.floor(eye.y - eye.r)), y1 = Math.min(g.h - 1, Math.ceil(eye.y + eye.r));
      const r2 = eye.r * eye.r;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const d2 = (x + 0.5 - eye.x) ** 2 + (y + 0.5 - eye.y) ** 2;
        if (d2 <= r2) { const i = y * g.w + x; if (d2 < bestDist[i]) { bestDist[i] = d2; bestEye[i] = e; } }
      }
    }
    const vis = st.vis[side], exp = st.explored[side];
    for (let i = 0; i < n; i++) {
      if (bestEye[i] < 0) { vis[i] = 0; continue; }
      const eye = eyes[bestEye[i]];
      const x = (i % g.w) + 0.5, y = Math.floor(i / g.w) + 0.5;
      if (losClear(g, eye.x, eye.y, x, y)) { vis[i] = 1; exp[i] = 1; } else vis[i] = 0;
    }
    for (const u of st.units) if (!u.dead && u.side !== side) u.visibleTo[side] = vis[idx(g, Math.floor(u.x), Math.floor(u.y))] === 1;
    updateIntel(st, side);
  }
}

function updateIntel(st, side) {
  const s = st.sides[side];
  const seen = s.intel.seen;
  let count = 0;
  for (const u of st.units) {
    if (u.dead || u.side === side || u.kind !== 'bot') continue;
    if (!u.visibleTo[side]) continue;
    count++;
    const e = seen.get(u.hash);
    if (e) { e.count++; e.lastSeen = st.time; }
    else {
      seen.set(u.hash, { hash: u.hash, count: 1, firstSeen: st.time, lastSeen: st.time, design: { ...u.design } });
      pushEvent(st, 'spotted_new_model', side, 'new enemy model spotted', { design: { ...u.design } });
    }
  }
  for (const [k, e] of seen) {
    if (st.time - e.lastSeen > 45) { seen.delete(k); continue; }
    if (e.count) e.last = e.count;
    e.count = 0;
  }
  s.intel.visibleArmy = count;
  if (count > 0) s.intel.lastContact = st.time;
  s.intel.exactArmy = buildingsOf(st, side, 'radar').some((b) => b.complete);
  if (s.intel.exactArmy) {
    s.intel.enemyTotal = unitsOf(st, 1 - side, 'bot').length;
    s.intel.enemyDesign = { ...st.sides[1 - side].design };
  }
}

// ---------------------------------------------------------------------------
// Targeting
// ---------------------------------------------------------------------------
export function tacticsFor(st, u) {
  const tac = st.sides[u.side].tactics;
  if (u.garrison) return { stance: 'defend', range: tac.range, priority: 'nearest', retreatAt: 0.3, groupSize: 1, point: 'hq' };
  return tac;
}

export function defendPoint(st, side) {
  const key = 'rally' + side;
  return st.goals.get(key) || { x: 30, y: 30 };
}

export function acquireTarget(st, u, tac) {
  const side = u.side, enemy = 1 - side;
  const sight = u.stats.sight;
  let best = null, bs = Infinity;
  let dp = null;
  if (tac.stance === 'defend' || u.garrison) {
    if (u.garrison) { const hq = buildingsOf(st, side, 'hq')[0]; dp = hq ? { x: hq.cx, y: hq.cy } : defendPoint(st, side); }
    else dp = defendPoint(st, side);
  }
  for (const v of st.units) {
    if (v.dead || v.side !== enemy || !v.visibleTo[side]) continue;
    const d = Math.hypot(v.x - u.x, v.y - u.y);
    if (d > sight + 1) continue;
    if (dp && Math.hypot(v.x - dp.x, v.y - dp.y) > 14) continue;
    let score = d;
    if (v.kind === 'worker') score *= tac.priority === 'workers' ? 0.25 : 0.9;
    if (tac.priority === 'heavy') score -= v.maxHp / 40;
    if (v.garrison) score += 4;
    if (score < bs) { bs = score; best = { kind: 'unit', id: v.id, x: v.x, y: v.y, dist: d, ref: v }; }
  }
  if (!best || tac.priority !== 'workers') {
    for (const b of st.buildings) {
      if (b.dead || b.side !== enemy) continue;
      const d = Math.max(0, Math.hypot(b.cx - u.x, b.cy - u.y) - b.size / 2);
      if (d > sight) continue;
      if (dp && Math.hypot(b.cx - dp.x, b.cy - dp.y) > 14) continue;
      let score = d * (tac.priority === 'buildings' ? 0.4 : 1.15);
      if (b.type === 'turret' || b.type === 'artillery') score -= 3;
      if (b.type === 'hq' && tac.priority !== 'buildings') score += 8;
      if (!b.complete) score -= 1;
      if (score < bs) { bs = score; best = { kind: 'building', id: b.id, x: b.cx, y: b.cy, dist: d + b.size / 2, ref: b }; }
    }
  }
  return best;
}

function harassObjective(st, u) {
  const enemy = 1 - u.side;
  let best = null, bd = -Infinity;
  for (const d of st.map.deposits) {
    if (d.amount <= 0) continue;
    const enemySide = enemy === 0 ? d.cx < 30 : d.cx > 70;
    if (!enemySide) continue;
    const v = -Math.abs(d.cx - (enemy === 0 ? 10 : 90));
    if (v > bd) { bd = v; best = d; }
  }
  if (best) return { x: best.cx, y: best.cy, key: 'dep' + best.id };
  return null;
}

export function objectiveFor(st, u, tac) {
  const side = u.side, enemy = 1 - side;
  if (tac.stance === 'hold' || u.garrison) return null;
  if (tac.stance === 'defend') {
    const p = defendPoint(st, side);
    return { x: p.x + ((u.id % 5) - 2) * 1.5, y: p.y + (((u.id >> 2) % 5) - 2) * 1.5, key: 'rally' + side };
  }
  if (tac.stance === 'harass') { const h = harassObjective(st, u); if (h) return h; }
  // Cohesion: gather at the rally point until a squad of groupSize machines is within 8 cells.
  const total = st.sides[side].botCount || 0;
  if (tac.groupSize > 1 && total >= tac.groupSize) {
    let near = 0;
    for (const v of st.units) if (!v.dead && v.side === side && v.kind === 'bot' && !v.garrison && Math.hypot(v.x - u.x, v.y - u.y) <= 8) near++;
    const farFromHome = side === 0 ? u.x > 36 : u.x < 64;
    if (near < tac.groupSize && !farFromHome) {
      const p = defendPoint(st, side);
      return { x: p.x + ((u.id % 5) - 2) * 1.4, y: p.y + (((u.id >> 2) % 5) - 2) * 1.4, key: 'rally' + side };
    }
  }
  const hq = st.goals.get('hq' + enemy);
  return hq ? { x: hq.x, y: hq.y, key: 'hq' + enemy } : null;
}

export function thinkBot(st, u) {
  const side = u.side, s = st.sides[side];
  const tac = tacticsFor(st, u);
  const S = u.stats;
  if (st.time < s.forceRetreatUntil) u.retreat = true;
  else if (u.hp <= u.maxHp * tac.retreatAt) u.retreat = true;
  else if (u.hp >= u.maxHp * 0.9) u.retreat = false;
  if (u.retreat && u.hp < u.maxHp) {
    const r = nearestRepair(st, side, u.x, u.y);
    if (r) goTo(st, u, r.cx, r.cy, 'bld' + r.id); else { u.retreat = false; stopUnit(u); }
    u.target = null;
    return;
  }
  u.retreat = false;
  const tgt = acquireTarget(st, u, tac);
  u.target = tgt;
  if (tgt) {
    const range = S.range;
    const pref = tac.range === 'close' ? range * 0.5 : tac.range === 'medium' ? range * 0.75 : range * 0.9;
    const dx = u.x - tgt.x, dy = u.y - tgt.y;
    const d = Math.hypot(dx, dy) || 1;
    u.backing = false;
    if (tgt.dist > range * 0.95) goTo(st, u, tgt.x, tgt.y, null);
    else if (tgt.dist < S.minRange) { u.backing = true; goTo(st, u, u.x + (dx / d) * 3, u.y + (dy / d) * 3, null); }
    else if (range >= 6 && tgt.kind === 'unit' && tgt.dist < pref * 0.6 && tac.range !== 'close' && !u.garrison) {
      // Kiting: step back, but reversing is slow (x0.6) so fast machines can close in.
      u.backing = true;
      const bx = u.x + (dx / d) * 2, by = u.y + (dy / d) * 2;
      if (lineClear(st.grid, u.x, u.y, bx, by, u.stats.clearance)) goTo(st, u, bx, by, null); else stopUnit(u);
    } else stopUnit(u);
    return;
  }
  const obj = objectiveFor(st, u, tac);
  if (!obj) { stopUnit(u); return; }
  goTo(st, u, obj.x, obj.y, obj.key);
}

// ---------------------------------------------------------------------------
// Firing
// ---------------------------------------------------------------------------
export function fireAt(st, shooter, tgt, S, side, isBuilding = false) {
  if (shooter.cooldown > 0 || shooter.overheat) return false;
  const arc = isBuilding ? !!shooter.def.arc : S.arc;
  if (!isBuilding && S.range >= 10 && (shooter.still || 0) < 0.6) return false;
  if (!arc && !losClear(st.grid, shooter.x ?? shooter.cx, shooter.y ?? shooter.cy, tgt.x, tgt.y)) return false;
  const interval = isBuilding ? 1 : S.interval;
  const dmg = isBuilding ? shooter.def.dps * interval : S.dps * interval;
  shooter.cooldown = interval;
  if (!isBuilding) {
    shooter.heat += S.heatGen * interval;
    if (shooter.heat >= 100) shooter.overheat = true;
  }
  const sx = isBuilding ? shooter.cx : shooter.x, sy = isBuilding ? shooter.cy : shooter.y;
  shooter.aim = Math.atan2(tgt.y - sy, tgt.x - sx);
  shooter.attackFlash = 0.12;
  if (!isBuilding && S.range <= 3) {
    applyDamage(st, tgt, dmg * (1 - (tgt.ref.stats ? tgt.ref.stats.reduction || 0 : 0)), side, shooter);
    st.effects.push({ kind: 'slash', x: tgt.x, y: tgt.y, t: 0, dur: 0.18, side });
    return true;
  }
  const splash = isBuilding ? shooter.def.splash || 0 : S.splash;
  const speed = arc ? 8 : 24;
  const dist = Math.hypot(tgt.x - sx, tgt.y - sy);
  st.projectiles.push({
    side, x: sx, y: sy, sx, sy, tx: tgt.x, ty: tgt.y, target: tgt.ref, targetId: tgt.id, targetKind: tgt.kind,
    speed, dmg, splash: splash || 0, arc, t: 0, dur: Math.max(0.3, dist / speed), dist, style: isBuilding ? shooter.type : (S.tier2 ? 'tier2' : 'basic'),
  });
  st.effects.push({ kind: 'muzzle', x: sx, y: sy, t: 0, dur: 0.1, side, aim: shooter.aim });
  return true;
}

export function applyDamage(st, tgt, dmg, attackerSide, shooter) {
  const ref = tgt.ref || (tgt.kind === 'unit' ? findUnit(st, tgt.id) : findBuilding(st, tgt.id));
  if (!ref || ref.dead) return;
  ref.hp -= dmg;
  ref.lastHit = st.time;
  if (ref.hp <= 0) {
    if (tgt.kind === 'unit') killUnit(st, ref, attackerSide);
    else destroyBuilding(st, ref, attackerSide);
  }
}

export function killUnit(st, u, attackerSide) {
  if (u.dead) return;
  u.dead = true;
  const s = st.sides[u.side];
  s.stats.lost++;
  if (attackerSide != null) st.sides[attackerSide].stats.kills++;
  // Per-model combat record (kills / losses) used by commanders to evaluate designs.
  const own = s.modelRecord || (s.modelRecord = new Map());
  const rec = own.get(u.hash) || { k: 0, l: 0 };
  rec.l++;
  own.set(u.hash, rec);
  if (attackerSide != null && u.hash) {
    const other = st.sides[attackerSide];
    const map = other.modelRecord || (other.modelRecord = new Map());
    const cur = other.design;
    const r2 = map.get(u.hash) || { k: 0, l: 0 };
    r2.k++;
    map.set(u.hash, r2);
  }
  s.lossTimes = (s.lossTimes || []).filter((t) => st.time - t < 10);
  s.lossTimes.push(st.time);
  if (s.lossTimes.length === 5) pushEvent(st, 'losses', u.side, '5 machines lost in 10s', { side: u.side });
  if (u.kind === 'bot' && u.stats.cost) st.wrecks.push({ id: u.id, x: u.x, y: u.y, amount: Math.round(u.stats.cost.metal * 0.4), type: 'metal', deathT: st.time });
  else if (u.kind === 'worker') st.wrecks.push({ id: u.id, x: u.x, y: u.y, amount: 15, type: 'metal', deathT: st.time });
  st.effects.push({ kind: 'boom', x: u.x, y: u.y, t: 0, dur: 0.5, side: u.side, big: u.kind === 'bot' && u.stats.mass > 150 });
}

export function destroyBuilding(st, b, attackerSide) {
  if (b.dead) return;
  const side = b.side;
  st.effects.push({ kind: 'boom', x: b.cx, y: b.cy, t: 0, dur: 1.1, side, big: true });
  removeBuilding(st, b);
  pushEvent(st, 'building_destroyed', side, `${b.type} destroyed`, { type: b.type, side });
  if (attackerSide != null) st.sides[attackerSide].stats.kills++;
  if (b.type === 'hq') {
    st.result = { winner: 1 - side, loser: side, time: st.time, reason: 'hq' };
    st.winner = 1 - side;
  }
}

function updateUnitFiring(st, u, dt) {
  if (u.cooldown > 0) u.cooldown -= dt;
  if (u.heat > 0) { u.heat = Math.max(0, u.heat - u.stats.cooling * dt); if (u.overheat && u.heat <= 50) u.overheat = false; }
  if (u.attackFlash > 0) u.attackFlash -= dt;
  const tgt = u.target;
  if (!tgt) return;
  const ref = tgt.kind === 'unit' ? findUnit(st, tgt.id) : findBuilding(st, tgt.id);
  if (!ref) { u.target = null; return; }
  tgt.ref = ref;
  tgt.x = ref.x ?? ref.cx; tgt.y = ref.y ?? ref.cy;
  const d = tgt.kind === 'unit' ? Math.hypot(ref.x - u.x, ref.y - u.y) : Math.max(0, Math.hypot(ref.cx - u.x, ref.cy - u.y) - ref.size / 2);
  tgt.dist = d;
  if (u.retreat) return;
  if (d > u.stats.range || d < u.stats.minRange) return;
  if (tgt.kind === 'unit' && !ref.visibleTo[u.side]) return;
  fireAt(st, u, tgt, u.stats, u.side, false);
}

function updateTurrets(st, dt) {
  for (const b of st.buildings) {
    if (b.dead || !b.complete || !b.def.range) continue;
    if (b.cooldown > 0) b.cooldown -= dt * Math.max(0.15, st.sides[b.side].power.ratio);
    if (b.attackFlash > 0) b.attackFlash -= dt;
    if (b.cooldown > 0) continue;
    let best = null, bd = Infinity;
    for (const v of st.units) {
      if (v.dead || v.side === b.side || !v.visibleTo[b.side]) continue;
      const d = Math.hypot(v.x - b.cx, v.y - b.cy);
      if (d > b.def.range || d < (b.def.minRange || 0)) continue;
      if (d < bd) { bd = d; best = v; }
    }
    if (best) fireAt(st, b, { kind: 'unit', id: best.id, x: best.x, y: best.y, dist: bd, ref: best }, null, b.side, true);
  }
}

function updateProjectiles(st, dt) {
  const g = st.grid;
  for (const p of st.projectiles) {
    if (p.arc) {
      p.t += dt;
      if (p.t >= p.dur) {
        p.done = true;
        st.effects.push({ kind: 'splash', x: p.tx, y: p.ty, t: 0, dur: 0.4, side: p.side, r: p.splash });
        if (p.splash > 0) {
          for (const v of st.units) if (!v.dead && v.side !== p.side && Math.hypot(v.x - p.tx, v.y - p.ty) <= p.splash) applyDamage(st, { kind: 'unit', id: v.id, ref: v }, p.dmg * (1 - (v.stats.reduction || 0)), p.side);
          for (const b of st.buildings) if (!b.dead && b.side !== p.side && Math.hypot(b.cx - p.tx, b.cy - p.ty) <= p.splash + b.size / 2) applyDamage(st, { kind: 'building', id: b.id, ref: b }, p.dmg, p.side);
        }
      }
      continue;
    }
    const ref = p.target;
    if (ref && !ref.dead) { p.tx = ref.x ?? ref.cx; p.ty = ref.y ?? ref.cy; }
    const dx = p.tx - p.x, dy = p.ty - p.y;
    const d = Math.hypot(dx, dy);
    const step = p.speed * dt;
    if (d <= step + 0.4) {
      p.done = true;
      st.effects.push({ kind: 'hit', x: p.tx, y: p.ty, t: 0, dur: 0.2, side: p.side });
      if (ref && !ref.dead) applyDamage(st, { kind: p.targetKind, id: p.targetId, ref }, p.dmg * (p.targetKind === 'unit' ? 1 - (ref.stats.reduction || 0) : 1), p.side);
    } else { p.x += (dx / d) * step; p.y += (dy / d) * step; }
  }
  st.projectiles = st.projectiles.filter((p) => !p.done);
}

export function updateCombat(st, dt) {
  for (const u of st.units) if (!u.dead && u.kind === 'bot') updateUnitFiring(st, u, dt);
  updateTurrets(st, dt);
  updateProjectiles(st, dt);
  // Significant events for agent briefings.
  for (const side of [0, 1]) {
    const s = st.sides[side];
    const bots = unitsOf(st, side, 'bot').filter((u) => !u.garrison).length;
    if (s.botCount > 0 && bots === 0 && s.botCount >= 4) pushEvent(st, 'army_wiped', side, 'army wiped out', { side });
    s.botCount = bots;
    const hq = buildingsOf(st, side, 'hq')[0];
    if (hq && st.time - hq.lastHit < 0.1 && st.time - (s.lastHqAlert || -99) > 15) { s.lastHqAlert = st.time; pushEvent(st, 'hq_under_attack', side, 'headquarters under attack', { side }); }
    if (s.power.ratio < 0.999 && !s.lowPowerFlag) { s.lowPowerFlag = true; pushEvent(st, 'low_power', side, 'base power shortage', { side }); }
    if (s.power.ratio >= 0.999) s.lowPowerFlag = false;
    if (unitsOf(st, side, 'worker').length === 0 && !s.noWorkersFlag) { s.noWorkersFlag = true; pushEvent(st, 'no_workers', side, 'no workers left', { side }); }
  }
}
