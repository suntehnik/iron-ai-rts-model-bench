import type { World, Unit, Building, Team, Order, Projectile } from './types.ts';
import { MAP_W, MAP_H } from './types.ts';
import { BUILDINGS, TURRET, ART_TURRET, DOCK, HQ_REPAIR, SCRAP_FRACTION, HARVESTER } from './data.ts';
import { HEAT_CAP } from './design.ts';
import { hasLOS, getFlow, unitTier } from './nav.ts';
import { steer, turnToward } from './move.ts';
import {
  other, pushFx, logEvent, getUnit, getBuilding, orderFor, buildingEdgeDist, isVisible, teamPower, removeBuilding,
} from './core.ts';
import { updateHarvester } from './economy.ts';
import { rnd } from './rng.ts';

// ------------------------------------------------------------------ spatial hash
export function buildGrid(w: World): void {
  const GW = Math.ceil(MAP_W / 8), GH = Math.ceil(MAP_H / 8);
  const mk = (): Unit[][] => Array.from({ length: GW * GH }, () => []);
  const all = mk(), t0 = mk(), t1 = mk();
  for (const u of w.units) {
    const i = Math.min(GH - 1, Math.max(0, Math.floor(u.y / 8))) * GW + Math.min(GW - 1, Math.max(0, Math.floor(u.x / 8)));
    all[i].push(u);
    (u.team === 0 ? t0 : t1)[i].push(u);
  }
  w.cache.gridAll = all; w.cache.grid = [t0, t1]; w.cache.gridW = GW; w.cache.gridH = GH;
}

function* nearby(w: World, team: Team, x: number, y: number, r: number): Generator<Unit> {
  const g: Unit[][] = w.cache.grid[team];
  const GW = w.cache.gridW as number, GH = w.cache.gridH as number;
  const x0 = Math.max(0, Math.floor((x - r) / 8)), x1 = Math.min(GW - 1, Math.floor((x + r) / 8));
  const y0 = Math.max(0, Math.floor((y - r) / 8)), y1 = Math.min(GH - 1, Math.floor((y + r) / 8));
  for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) for (const u of g[by * GW + bx]) yield u;
}

// ------------------------------------------------------------------ damage
function armorMult(armor: number, pen: number): number {
  const eff = Math.max(0, armor - pen);
  return 100 / (100 + 2 * eff);
}

export function damageUnit(w: World, u: Unit, dmg: number, pen: number, fromX: number, fromY: number, fromTeam: Team, body = false): void {
  if (u.hp <= 0) return;
  let armor = 0;
  if (u.kind === 'robot') {
    const ax = fromX - u.x, ay = fromY - u.y, d = Math.hypot(ax, ay) || 1;
    const front = !body && (ax / d) * Math.cos(u.facing) + (ay / d) * Math.sin(u.facing) > 0.3;
    armor = front ? u.stats.armorFront : u.stats.armorBody;
  }
  u.hp -= Math.max(0.5, dmg * armorMult(armor, pen));
  u.lastHitT = w.time;
  if (u.hp <= 0) killUnit(w, u, fromTeam);
}

export function damageBuilding(w: World, b: Building, dmg: number, pen: number, fromTeam: Team): void {
  if (b.hp <= 0) return;
  b.hp -= Math.max(0.5, dmg * armorMult(b.kind === 'hq' ? 25 : 15, pen));
  b.lastHitT = w.time;
  if (b.hp <= 0) {
    pushFx(w, { k: 'boom', t: w.time, x: b.x, y: b.y, size: b.size });
    logEvent(w, 'building_lost', b.team, { building: b.kind });
    for (const id of b.builders) { const u = getUnit(w, id); if (u) { u.hstate = 'idle'; u.buildId = 0; } }
    b.builders = [];
    removeBuilding(w, b);
    if (b.kind === 'hq') w.winner = other(b.team);
    void fromTeam;
  }
}

export function killUnit(w: World, u: Unit, killer: Team): void {
  u.hp = 0;
  w.teams[u.team].stats.lost++;
  w.teams[killer].stats.kills++;
  w.stats.kills[killer]++;
  pushFx(w, { k: 'boom', t: w.time, x: u.x, y: u.y, size: u.kind === 'harvester' ? 1 : u.stats.cls === 'heavy' ? 2.2 : u.stats.cls === 'medium' ? 1.6 : 1.2 });
  const amt = u.kind === 'harvester' ? 20 + u.cargo * (u.cargoType === 'metal' ? 0.5 : 0) : Math.max(10, u.stats.cost.m * SCRAP_FRACTION);
  addScrap(w, u.x, u.y, amt);
  if (u.kind === 'robot') logEvent(w, 'unit_lost', u.team, { cls: u.stats.cls, weapon: u.design.weapon });
  else logEvent(w, 'harvester_lost', u.team);
}

function addScrap(w: World, x: number, y: number, amt: number): void {
  for (const d of w.deposits) if (d.scrap && Math.hypot(d.x - x, d.y - y) < 2.5) { d.amount += amt; return; }
  w.deposits.push({ id: w.nextId++, x, y, type: 'metal', amount: amt, scrap: true, safe: false });
}

// ------------------------------------------------------------------ targeting
interface Tgt { t: Unit | Building; isB: boolean; dist: number }

function classPenalty(t: Unit | Building, isB: boolean): number {
  if (!isB) return (t as Unit).kind === 'harvester' ? 5 : 0;
  const k = (t as Building).kind;
  return k === 'turret' || k === 'artillery' ? 1 : (t as Building).built ? 10 : 14;
}

function canHit(w: World, u: Unit, t: Unit | Building, isB: boolean, dist: number): boolean {
  const s = u.stats;
  if (dist > s.range + 0.01) return false;
  if (s.wkind === 'indirect') { if (dist < s.minRange) return false; }
  else if (!hasLOS(w, u.x, u.y, t.x, t.y)) return false;
  if (!isB || w.fog) { if (!isVisible(w, u.team, t.x, t.y)) return false; }
  return true;
}

function score(t: Unit | Building, isB: boolean, dist: number, o: Order): number {
  const pen = classPenalty(t, isB);
  let s = dist + pen;
  const un = t as Unit;
  switch (o.target) {
    case 'weakest': s = (isB ? 400 : un.hp) + dist * 0.5 + pen * 8; break;
    case 'ranged': if (!isB && un.kind === 'robot' && un.stats.range >= 20) s -= 100; break;
    case 'heavy': if (!isB && un.kind === 'robot' && un.stats.cls === 'heavy') s -= 100; break;
    case 'harvesters': if (!isB && un.kind === 'harvester') s -= 200; break;
    case 'buildings': if (isB) s -= 200; break;
  }
  return s;
}

function acquire(w: World, u: Unit, o: Order, range: number): Tgt | null {
  const et = other(u.team);
  let best: Tgt | null = null, bs = 1e9;
  for (const e of nearby(w, et, u.x, u.y, range + 2)) {
    if (e.hp <= 0) continue;
    const d = Math.hypot(e.x - u.x, e.y - u.y);
    if (d > range) continue;
    if (!canHit(w, u, e, false, d)) continue;
    const s = score(e, false, d, o);
    if (s < bs) { bs = s; best = { t: e, isB: false, dist: d }; }
  }
  for (const b of w.buildings) {
    if (b.team === u.team || b.hp <= 0) continue;
    const d = buildingEdgeDist(b, u.x, u.y);
    if (d > range) continue;
    if (!canHit(w, u, b, true, d)) continue;
    const s = score(b, true, d, o);
    if (s < bs) { bs = s; best = { t: b, isB: true, dist: d }; }
  }
  return best;
}

function nearestVisibleEnemy(w: World, u: Unit, r: number): Unit | null {
  let best: Unit | null = null, bd = r;
  for (const e of nearby(w, other(u.team), u.x, u.y, r)) {
    if (e.hp <= 0 || e.kind !== 'robot') continue;
    const d = Math.hypot(e.x - u.x, e.y - u.y);
    if (d < bd && isVisible(w, u.team, e.x, e.y)) { bd = d; best = e; }
  }
  return best;
}

// ------------------------------------------------------------------ firing
function spawnProjectile(w: World, p: Omit<Projectile, 'id'>): void {
  w.projectiles.push({ ...p, id: w.nextId++ });
}

function fire(w: World, u: Unit, tg: Tgt): void {
  const s = u.stats;
  const wp = u.design.weapon;
  u.cooldown = s.damage > 0 ? (s.damage / s.dps) : 1;
  u.heat += s.heatRate * u.cooldown;
  if (u.heat > HEAT_CAP) u.overheated = true;
  const speed = wkSpeed(s.wkind, wp);
  const dur = Math.max(0.06, tg.dist / speed);
  const dx = u.x - tg.t.x, dy = u.y - tg.t.y, dd = Math.hypot(dx, dy) || 1;
  const aoe = s.wkind === 'indirect' ? 2.6 : 0;
  spawnProjectile(w, {
    team: u.team, sx: u.x, sy: u.y, tx: tg.t.x, ty: tg.t.y, t: 0, dur, dmg: s.damage, pen: s.pen, aoe,
    targetId: tg.t.id, targetIsBuilding: tg.isB, from: u.id, kind: s.wkind, weaponId: wp, frontDirX: dx / dd, frontDirY: dy / dd,
  });
  pushFx(w, { k: 'shot', t: w.time, x: u.x, y: u.y, tx: tg.t.x, ty: tg.t.y, team: u.team, wkind: s.wkind, weapon: wp });
  w.stats.shots++;
}

function wkSpeed(kind: string, id: string): number {
  if (kind === 'melee') return 40;
  if (kind === 'indirect') return 14;
  if (id === 'weapon_railgun') return 80;
  if (id === 'weapon_longcannon') return 36;
  if (id === 'weapon_plasma') return 24;
  return 30;
}

export function updateProjectiles(w: World, dt: number): void {
  const keep: Projectile[] = [];
  for (const p of w.projectiles) {
    p.t += dt;
    if (p.kind !== 'indirect') {
      const tgt = p.targetIsBuilding ? getBuilding(w, p.targetId) : getUnit(w, p.targetId);
      if (tgt && tgt.hp > 0) { p.tx = tgt.x; p.ty = tgt.y; }
    }
    if (p.t < p.dur) { keep.push(p); continue; }
    // impact
    if (p.kind === 'indirect') {
      pushFx(w, { k: 'boom', t: w.time, x: p.tx, y: p.ty, size: 1.4 });
      for (const e of w.units) {
        if (e.team === p.team || e.hp <= 0) continue;
        const d = Math.hypot(e.x - p.tx, e.y - p.ty);
        if (d <= p.aoe + e.stats.radius) damageUnit(w, e, p.dmg * (1 - 0.5 * Math.min(1, d / (p.aoe + 0.01))), p.pen, p.tx, p.ty - 5, p.team, true);
      }
      for (const b of w.buildings) {
        if (b.team === p.team || b.hp <= 0) continue;
        if (Math.hypot(b.x - p.tx, b.y - p.ty) <= p.aoe + b.size / 2) damageBuilding(w, b, p.dmg * 0.8, p.pen, p.team);
      }
    } else {
      if (p.targetIsBuilding) {
        const b = getBuilding(w, p.targetId);
        if (b && b.hp > 0) { damageBuilding(w, b, p.dmg, p.pen, p.team); pushFx(w, { k: 'hit', t: w.time, x: p.tx, y: p.ty, big: p.dmg > 30 }); }
      } else {
        const u = getUnit(w, p.targetId);
        if (u && u.hp > 0) {
          damageUnit(w, u, p.dmg, p.pen, p.sx, p.sy, p.team);
          pushFx(w, { k: 'hit', t: w.time, x: p.tx, y: p.ty, big: p.dmg > 30 });
        }
      }
    }
  }
  w.projectiles = keep;
}

// ------------------------------------------------------------------ robots
function guardPoint(w: World, u: Unit): { x: number; y: number } {
  let sx = 0, sy = 0, n = 0;
  for (const h of w.units) if (h.team === u.team && h.kind === 'harvester' && h.depositId) {
    const d = w.deposits.find(q => q.id === h.depositId);
    if (d) { sx += d.x; sy += d.y; n++; }
  }
  const hq = w.map.hq[u.team];
  if (!n) return w.rally[u.team];
  const cx = sx / n, cy = sy / n;
  return { x: (cx * 2 + hq.x) / 3, y: (cy * 2 + hq.y) / 3 };
}

function hqSeeds(w: World, team: Team): { x: number; y: number }[] {
  const h = w.map.hq[team];
  const out = [];
  for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; out.push({ x: h.x + Math.cos(a) * 6.5, y: h.y + Math.sin(a) * 6.5 }); }
  return out;
}

function enemyBaseGoal(w: World, u: Unit): { x: number; y: number; key: string; seeds: { x: number; y: number }[] } {
  const et = other(u.team);
  return { x: w.map.hq[et].x, y: w.map.hq[et].y, key: 'hq' + et, seeds: hqSeeds(w, et) };
}

function updateRobot(w: World, u: Unit, dt: number): void {
  const s = u.stats;
  u.moving = false;
  u.heat = Math.max(0, u.heat - s.cooling * dt);
  if (u.overheated && u.heat < HEAT_CAP * 0.5) u.overheated = false;
  u.cooldown -= dt;
  if (u.design.module1 === 'module_repair' || u.design.module2 === 'module_repair') {
    u.hp = Math.min(u.maxHp, u.hp + 2.5 * dt);
  }
  const o = u.garrison ? ({ group: 'all', stance: 'defend', range: 'default', target: 'nearest', retreatHp: 0, formation: 'line' } as Order) : orderFor(w, u);
  const hqE = w.map.hq[u.team];

  // retreat state machine
  if (o.stance === 'retreat' || (o.retreatHp > 0 && u.hp < u.maxHp * o.retreatHp)) u.retreating = true;
  else if (u.retreating && u.hp >= u.maxHp * 0.75) u.retreating = false;
  if (u.retreating && o.stance !== 'retreat' && w.time - u.lastHitT > 25 && u.hp < u.maxHp * 0.75) { /* waiting for repair */ }

  // acquire (staggered)
  let tg: Tgt | null = null;
  if (u.target) {
    const t = u.targetIsBuilding ? getBuilding(w, u.target) : getUnit(w, u.target);
    if (t && t.hp > 0) {
      const d = u.targetIsBuilding ? buildingEdgeDist(t as Building, u.x, u.y) : Math.hypot(t.x - u.x, t.y - u.y);
      if (canHit(w, u, t, u.targetIsBuilding, d)) tg = { t, isB: u.targetIsBuilding, dist: d };
    }
  }
  if ((!tg || (w.tick + u.id) % 8 === 0) && (w.tick + u.id) % 3 === 0) {
    const n = acquire(w, u, o, s.range);
    if (n) tg = n;
  }
  u.target = tg ? tg.t.id : 0; u.targetIsBuilding = tg ? tg.isB : false;

  const rf = o.range === 'close' ? 0.5 : o.range === 'max' ? 1.0 : 0.9;
  const stopDist = Math.max(2, s.range * rf);
  const flowKeyHome = 'hq' + u.team;

  const doFire = (): void => {
    if (!tg) return;
    const ang = Math.atan2(tg.t.y - u.y, tg.t.x - u.x);
    const err = turnToward(u, ang, dt);
    if (u.cooldown <= 0 && !u.overheated && err < 0.5 && !(s.stationary && u.moving)) fire(w, u, tg);
  };

  if (u.retreating) {
    // nearest dock or HQ
    let px = hqE.x, py = hqE.y, key = flowKeyHome, seeds = hqSeeds(w, u.team), bd = Math.hypot(px - u.x, py - u.y), arrive = 7;
    for (const b of w.buildings) {
      if (b.team !== u.team || b.kind !== 'dock' || !b.built) continue;
      const d = Math.hypot(b.x - u.x, b.y - u.y);
      if (d < bd) { bd = d; px = b.x; py = b.y; key = 'dock' + b.id; seeds = [{ x: b.x, y: b.y + 4 }, { x: b.x + 4, y: b.y }, { x: b.x - 4, y: b.y }, { x: b.x, y: b.y - 4 }]; arrive = 5; }
    }
    steer(w, u, px, py, dt, { arrive, flowKey: key, seeds });
    if (tg && !s.stationary) doFire();
    return;
  }

  switch (o.stance) {
    case 'hold': {
      const r = w.rally[u.team];
      if (tg) { u.moving = false; doFire(); break; }
      const ex = nearestVisibleEnemy(w, u, Math.min(s.vision, 14));
      if (ex && Math.hypot(ex.x - r.x, ex.y - r.y) < 18) { steer(w, u, ex.x, ex.y, dt, { arrive: s.range * 0.8 }); break; }
      if (Math.hypot(r.x - u.x, r.y - u.y) > 7 + (u.id % 5)) steer(w, u, r.x, r.y, dt, { arrive: 5 + (u.id % 5), flowKey: 'rally' + u.team, seeds: [r] });
      break;
    }
    case 'defend': {
      const g = u.garrison ? { x: hqE.x + (w.map.hq[other(u.team)].x - hqE.x) * 0.12, y: hqE.y + (w.map.hq[other(u.team)].y - hqE.y) * 0.12 } : guardPoint(w, u);
      if (tg) { doFire(); if (!s.stationary && Math.hypot(tg.t.x - g.x, tg.t.y - g.y) > 22) { /* leave */ } break; }
      const ex = nearestVisibleEnemy(w, u, 20);
      if (ex && Math.hypot(ex.x - g.x, ex.y - g.y) < 18) { steer(w, u, ex.x, ex.y, dt, { arrive: s.range * 0.8 }); break; }
      if (Math.hypot(g.x - u.x, g.y - u.y) > 6) steer(w, u, g.x, g.y, dt, { arrive: 4, flowKey: 'g' + Math.round(g.x) + '_' + Math.round(g.y), seeds: [g] });
      break;
    }
    case 'raid':
    case 'advance': {
      if (tg) {
        const dtt = tg.dist;
        const wantClose = o.range === 'close' && !s.stationary && dtt > stopDist && s.wkind !== 'indirect';
        if (wantClose) { steer(w, u, tg.t.x, tg.t.y, dt, { arrive: stopDist }); doFire(); }
        else { u.moving = false; doFire(); }
        break;
      }
      let goal = enemyBaseGoal(w, u);
      let raidTarget: { x: number; y: number } | null = null;
      if (o.stance === 'raid' || o.target === 'harvesters') {
        let bd = 1e9;
        for (const e of w.intel[u.team].seen.values()) {
          if (e.cls !== 'harv' || w.time - e.t > 45) continue;
          const d = Math.hypot(e.x - u.x, e.y - u.y);
          if (d < bd) { bd = d; raidTarget = { x: e.x, y: e.y }; }
        }
        if (!raidTarget) {
          for (const d of w.deposits) {
            if (d.scrap || d.type !== 'metal') continue;
            const dd = Math.hypot(d.x - w.map.hq[other(u.team)].x, d.y - w.map.hq[other(u.team)].y);
            if (dd < bd) { bd = dd; raidTarget = { x: d.x, y: d.y }; }
          }
        }
      }
      const aggro = Math.min(Math.max(s.vision, 14), 22);
      const ex = nearestVisibleEnemy(w, u, aggro);
      if (ex && (o.range !== 'max' || Math.hypot(ex.x - u.x, ex.y - u.y) > s.range * 1.05)) {
        steer(w, u, ex.x, ex.y, dt, { arrive: Math.max(2, s.range * 0.8) });
        break;
      }
      if (raidTarget) { steer(w, u, raidTarget.x, raidTarget.y, dt, { arrive: 4, flowKey: 'pt' + Math.round(raidTarget.x / 4) + '_' + Math.round(raidTarget.y / 4), seeds: [raidTarget] }); break; }
      if (u.garrison) break;
      // formation: lateral offset when far from the goal
      let gx = goal.x, gy = goal.y;
      const dgx = gx - u.x, dgy = gy - u.y, dg = Math.hypot(dgx, dgy);
      const spread = o.formation === 'column' ? 0 : o.formation === 'spread' ? 9 : 4.5;
      if (dg > 24 && spread > 0) {
        gx += (-dgy / dg) * u.lat * spread; gy += (dgx / dg) * u.lat * spread;
      }
      steer(w, u, gx, gy, dt, { arrive: 3, flowKey: goal.key, seeds: goal.seeds });
      break;
    }
  }
}

// ------------------------------------------------------------------ static defences, repair
function updateBuildingsCombat(w: World, dt: number): void {
  const pf = w.cache.pf as [number, number];
  for (const b of w.buildings) {
    if (!b.built) continue;
    b.cooldown -= dt * pf[b.team];
    if (b.kind === 'turret') {
      let best: Unit | null = null, bd = TURRET.range;
      for (const e of nearby(w, other(b.team), b.x, b.y, TURRET.range + 1)) {
        if (e.hp <= 0) continue;
        const d = Math.hypot(e.x - b.x, e.y - b.y);
        if (d < bd && hasLOS(w, b.x, b.y, e.x, e.y) && isVisible(w, b.team, e.x, e.y)) { bd = d; best = e; }
      }
      b.active = !!best;
      if (best && b.cooldown <= 0) {
        b.cooldown = TURRET.cooldown;
        spawnProjectile(w, { team: b.team, sx: b.x, sy: b.y, tx: best.x, ty: best.y, t: 0, dur: Math.max(0.06, bd / 40), dmg: TURRET.shot, pen: TURRET.pen, aoe: 0, targetId: best.id, targetIsBuilding: false, from: b.id, kind: 'direct', weaponId: 'turret', frontDirX: 0, frontDirY: 0 });
        pushFx(w, { k: 'shot', t: w.time, x: b.x, y: b.y, tx: best.x, ty: best.y, team: b.team, wkind: 'direct', weapon: 'turret' });
      }
    } else if (b.kind === 'artillery') {
      let best: Unit | null = null, bd = 1e9;
      for (const e of nearby(w, other(b.team), b.x, b.y, ART_TURRET.range + 1)) {
        if (e.hp <= 0 || e.kind !== 'robot') continue;
        const d = Math.hypot(e.x - b.x, e.y - b.y);
        if (d <= ART_TURRET.range && d >= ART_TURRET.minRange && d < bd && isVisible(w, b.team, e.x, e.y)) { bd = d; best = e; }
      }
      if (best && b.cooldown <= 0) {
        b.cooldown = ART_TURRET.cooldown;
        spawnProjectile(w, { team: b.team, sx: b.x, sy: b.y, tx: best.x, ty: best.y, t: 0, dur: bd / 14, dmg: ART_TURRET.dmg, pen: ART_TURRET.pen, aoe: ART_TURRET.aoe, targetId: best.id, targetIsBuilding: false, from: b.id, kind: 'indirect', weaponId: 'artillery', frontDirX: 0, frontDirY: 0 });
        pushFx(w, { k: 'shot', t: w.time, x: b.x, y: b.y, tx: best.x, ty: best.y, team: b.team, wkind: 'indirect', weapon: 'artillery' });
      }
    } else if (b.kind === 'dock' || b.kind === 'hq') {
      const rate = b.kind === 'dock' ? DOCK.repairRate * pf[b.team] : HQ_REPAIR.rate;
      const rad = b.kind === 'dock' ? DOCK.radius : HQ_REPAIR.radius;
      const maxN = b.kind === 'dock' ? 2 : 4;
      let n = 0;
      for (const u of w.units) {
        if (u.team !== b.team || u.hp >= u.maxHp || u.hp <= 0) continue;
        if (Math.hypot(u.x - b.x, u.y - b.y) > rad + b.size / 2) continue;
        if (n++ >= maxN) break;
        u.hp = Math.min(u.maxHp, u.hp + rate * dt);
        if (w.tick % 10 === 0) pushFx(w, { k: 'repair', t: w.time, x: u.x, y: u.y });
      }
      if (b.kind === 'dock') b.active = n > 0;
    }
  }
}

// ------------------------------------------------------------------ main unit loop
export function updateUnits(w: World, dt: number): void {
  for (const u of w.units) {
    if (u.hp <= 0) continue;
    if (u.kind === 'harvester') { u.moving = false; updateHarvester(w, u, dt); }
    else updateRobot(w, u, dt);
  }
  updateBuildingsCombat(w, dt);
  updateProjectiles(w, dt);
  // cull dead
  if (w.units.some(u => u.hp <= 0)) {
    const um = w.cache.units as Map<number, Unit>;
    w.units = w.units.filter(u => { if (u.hp <= 0) { um.delete(u.id); return false; } return true; });
  }
}

export { rnd, teamPower, getFlow, unitTier, HARVESTER, BUILDINGS };
