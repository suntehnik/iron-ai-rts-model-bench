// Firing, projectiles, armour by arc, deaths and wreckage.
import { BUILDINGS } from './buildings.ts';
import { setOccupied } from './grid.ts';
import type { ArmorArc, Building, Projectile, Side, Unit, World } from './types.ts';
import { DT, notify } from './world.ts';
import { releaseBuilder } from './construction.ts';

export interface Shot {
  side: Side;
  sourceId: number;
  weapon: Projectile['weapon'];
  x: number;
  y: number;
  target: Unit | Building;
  damage: number;
  pierce: number;
  splash: number;
  explosive: boolean;
  indirect: boolean;
  speed: number;
}

export function fire(w: World, s: Shot): void {
  const dx = s.target.x - s.x;
  const dy = s.target.y - s.y;
  const dist = Math.hypot(dx, dy);
  w.projectiles.push({
    side: s.side, weapon: s.weapon, x: s.x, y: s.y, sx: s.x, sy: s.y, tx: s.target.x, ty: s.target.y,
    targetId: s.target.id, t: 0, dur: Math.max(DT, dist / s.speed), damage: s.damage, pierce: s.pierce,
    splash: s.splash, explosive: s.explosive, indirect: s.indirect, sourceId: s.sourceId,
  });
  w.events.push({ type: 'shot', x: s.x, y: s.y, side: s.side, weapon: s.weapon, h: Math.atan2(dy, dx) });
}

export function arcOf(heading: number, fromX: number, fromY: number, x: number, y: number): ArmorArc {
  let diff = Math.atan2(fromY - y, fromX - x) - heading;
  diff = Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff)));
  return diff < Math.PI / 3 ? 'front' : diff > (Math.PI * 2.1) / 3 ? 'rear' : 'side';
}

function damage(w: World, p: Projectile, t: Unit | Building, raw: number) {
  let dmg = raw;
  let arc: ArmorArc = 'front';
  let blocked = 0;
  if (t.kind === 'unit') {
    const s = t.stats;
    arc = arcOf(t.heading, p.sx, p.sy, t.x, t.y);
    if (p.explosive) dmg *= s.explosiveMult;
    const armor = arc === 'front' ? s.armorFront : arc === 'side' ? s.armorSide : s.armorRear;
    dmg = Math.max(dmg * 0.12, dmg - Math.max(0, armor - p.pierce));
    blocked = 1 - dmg / raw;
  } else {
    // small arms barely scratch walls, explosives crack them
    dmg *= p.explosive ? 1.5 : p.weapon === 'mg' ? 0.7 : 1;
  }
  const taken = Math.min(t.hp, dmg);
  if (taken <= 0) return;
  t.hp -= dmg;
  t.lastHit = w.time;
  const atk = w.sides[p.side].stats;
  const def = w.sides[t.side].stats;
  atk.damageDealt += taken;
  def.damageTaken += taken;
  def.takenBy[p.weapon] = (def.takenBy[p.weapon] ?? 0) + taken;
  atk.dealtBy[p.weapon] = (atk.dealtBy[p.weapon] ?? 0) + taken;
  def.deflected += Math.max(0, raw - dmg);
  w.events.push({ type: 'hit', x: t.x, y: t.y, side: p.side, weapon: p.weapon, splash: p.splash, armorArc: arc, blocked });
  const st = w.sides[t.side];
  if (t.kind === 'unit') {
    t.lastAttacker = p.sourceId;
    if (t.role === 'miner') {
      st.alerts.minersAttacked = w.time;
      st.alerts.x = t.x;
      st.alerts.y = t.y;
      notify(w, t.side, 'minersAttacked', undefined, 20);
    }
    if (t.hp <= 0) atk.kills++;
  } else {
    if (t.progress < 1) {
      st.alerts.minersAttacked = w.time;
      st.alerts.x = t.x;
      st.alerts.y = t.y;
    }
    if (t.type === 'hq' || t.type === 'factory' || t.type === 'power') {
      st.alerts.baseAttacked = w.time;
      notify(w, t.side, 'baseAttacked', undefined, 25);
    }
  }
}

export function updateProjectiles(w: World): void {
  const keep: Projectile[] = [];
  for (const p of w.projectiles) {
    p.t += DT;
    const target = w.byId.get(p.targetId) as Unit | Building | undefined;
    if (!p.indirect && target && target.hp > 0) {
      p.tx = target.x;
      p.ty = target.y;
    }
    const k = Math.min(1, p.t / p.dur);
    p.x = p.sx + (p.tx - p.sx) * k;
    p.y = p.sy + (p.ty - p.sy) * k;
    if (k < 1) {
      keep.push(p);
      continue;
    }
    if (p.splash > 0) {
      w.events.push({ type: 'hit', x: p.tx, y: p.ty, side: p.side, weapon: p.weapon, splash: p.splash, armorArc: 'front', blocked: 0 });
      for (const u of w.units) {
        if (u.side === p.side || u.hp <= 0) continue;
        const d = Math.hypot(u.x - p.tx, u.y - p.ty);
        if (d <= p.splash + u.stats.radius * 0.5) damage(w, p, u, p.damage * (1 - 0.5 * Math.min(1, d / p.splash)));
      }
      for (const b of w.buildings) {
        if (b.side === p.side || b.hp <= 0) continue;
        const half = BUILDINGS[b.type].half;
        if (Math.abs(b.x - p.tx) <= half + 0.5 && Math.abs(b.y - p.ty) <= half + 0.5) damage(w, p, b, p.damage);
      }
    } else if (target && target.hp > 0) damage(w, p, target, p.damage);
  }
  w.projectiles = keep;
}

export function removeDead(w: World): void {
  if (w.units.some((u) => u.hp <= 0)) {
    for (const u of w.units) {
      if (u.hp > 0) continue;
      const st = w.sides[u.side];
      if (u.role === 'miner') st.stats.minersLost++;
      else st.stats.lost++;
      const metal = u.role === 'miner' ? 20 : Math.round((u.stats.cost.metal + u.stats.cost.comp) * 0.3);
      w.wrecks.push({
        id: w.nextId++, x: u.x, y: u.y, metal, expires: w.time + 100,
        chassis: u.design?.chassis ?? 'light', side: u.side,
      });
      w.events.push({ type: 'death', x: u.x, y: u.y, side: u.side, big: u.stats.supply > 1 });
      w.byId.delete(u.id);
    }
    w.units = w.units.filter((u) => u.hp > 0);
  }
  if (w.wrecks.some((r) => r.expires <= w.time || r.metal <= 0)) w.wrecks = w.wrecks.filter((r) => r.expires > w.time && r.metal > 0);
  if (w.wrecks.length > 90) w.wrecks.splice(0, w.wrecks.length - 90);

  if (w.buildings.some((b) => b.hp <= 0)) {
    for (const b of w.buildings) {
      if (b.hp > 0) continue;
      setOccupied(w.grid, b.x, b.y, BUILDINGS[b.type].half, -1);
      w.byId.delete(b.id);
      const pad = w.pads.find((p) => p.id === b.padId);
      if (pad) pad.buildingId = 0;
      for (const id of b.builders) {
        const u = w.byId.get(id);
        if (u && u.kind === 'unit') releaseBuilder(u);
      }
      const st = w.sides[b.side];
      st.factories = st.factories.filter((f) => f.buildingId !== b.id);
      if (b.paid.metal || b.progress >= 1) {
        w.events.push({ type: 'buildingDown', x: b.x, y: b.y, side: b.side, building: b.type });
        notify(w, b.side, 'buildingLost', { building: b.type }, 0.2);
      }
      if (b.type === 'hq' && w.winner === -1) w.winner = (1 - b.side) as Side;
    }
    w.buildings = w.buildings.filter((b) => b.hp > 0);
  }
}
