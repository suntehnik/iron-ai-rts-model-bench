// Buildings are raised by miners (brief §11). Also turret, artillery, HQ gun and repair.
import {
  ARTY_WEAPON, BUILDINGS, CANCEL_REFUND, DOCK_RADIUS, DOCK_REPAIR, HQ_REPAIR, HQ_WEAPON, MAX_SITES,
  TURRET_WEAPON,
} from './buildings.ts';
import { canPay, pay } from './economy.ts';
import { lineOfSight } from './grid.ts';
import { mapOf, DT, addBuilding, notify } from './world.ts';
import type { Building, BuildingType, Pad, Side, Unit, World } from './types.ts';
import { canSee } from './vision.ts';
import { fire } from './combat.ts';

export type Place = 'base' | 'forward' | 'north' | 'south';

export function freePad(w: World, side: Side, type: BuildingType, place: Place | undefined): Pad | null {
  const hq = mapOf(w).hq[side];
  const forwardOnly = type === 'dropoff';
  const wanted = place ?? (forwardOnly ? 'forward' : 'base');
  const pool = w.pads.filter((p) => {
    if (p.buildingId) return false;
    if (p.place === 'base') return p.side === side && wanted === 'base';
    if (wanted === 'base') return false;
    if (wanted === 'north') return p.y < 30;
    if (wanted === 'south') return p.y > 30;
    return true;
  });
  // defences go to the pads facing the enemy, the rest stay at the back
  const front = type === 'turret' || type === 'dock' || type === 'dropoff' || wanted !== 'base';
  const score = (p: Pad) => {
    const d = Math.hypot(p.x - hq.x, p.y - hq.y);
    if (wanted !== 'base') return d;
    const ahead = side ? hq.x - p.x : p.x - hq.x;
    return front ? -ahead + d * 0.1 : ahead + d * 0.2;
  };
  return pool.sort((a, b) => score(a) - score(b) || a.id - b.id)[0] ?? null;
}

export type BuildError = 'resources' | 'sites' | 'noPad' | 'notAllowed' | 'limit';

export function buildError(w: World, side: Side, type: BuildingType, place: Place | undefined, allowed: BuildingType[]): BuildError | null {
  if (type === 'hq' || !allowed.includes(type)) return 'notAllowed';
  const own = w.buildings.filter((b) => b.side === side);
  if (own.filter((b) => b.progress < 1).length >= MAX_SITES) return 'sites';
  if ((type === 'lab' || type === 'radar') && own.some((b) => b.type === type)) return 'limit';
  if (type === 'factory' && own.filter((b) => b.type === type).length >= 2) return 'limit';
  if (!freePad(w, side, type, place)) return 'noPad';
  const def = BUILDINGS[type];
  if (!canPay(w, side, { metal: def.metal, comp: def.comp, crystals: w.crystalsOn ? def.crystals : 0 })) return 'resources';
  return null;
}

export function orderBuilding(w: World, side: Side, type: BuildingType, place: Place | undefined, workers: 1 | 2): Building {
  const def = BUILDINGS[type];
  const pad = freePad(w, side, type, place)!;
  const cost = { metal: def.metal, comp: def.comp, crystals: w.crystalsOn ? def.crystals : 0 };
  pay(w, side, cost);
  const b = addBuilding(w, side, type, pad.x, pad.y, false);
  b.paid = cost;
  b.padId = pad.id;
  b.workersWanted = workers;
  pad.buildingId = b.id;
  return b;
}

export function cancelBuilding(w: World, b: Building): void {
  pay(w, b.side, {
    metal: Math.round(b.paid.metal * CANCEL_REFUND),
    comp: Math.round(b.paid.comp * CANCEL_REFUND),
    crystals: Math.round(b.paid.crystals * CANCEL_REFUND),
  }, -1);
  b.hp = 0;
  b.paid = { metal: 0, comp: 0, crystals: 0 };
  b.lastHit = -100;
}

export function releaseBuilder(u: Unit) {
  u.task = 'idle';
  u.taskId = 0;
  u.path = null;
}

export function updateConstruction(w: World): void {
  for (const b of w.buildings) {
    if (b.progress >= 1) continue;
    b.builders = b.builders.filter((id) => w.byId.has(id));
    while (b.builders.length < b.workersWanted) {
      let best: Unit | null = null;
      let score = Infinity;
      for (const u of w.units) {
        if (u.side !== b.side || u.role !== 'miner' || u.task === 'building' || u.task === 'toSite') continue;
        if (w.buildings.some((o) => o.progress < 1 && o.builders.includes(u.id))) continue;
        const s = u.cargo * 3 + Math.hypot(u.x - b.x, u.y - b.y);
        if (s < score) {
          score = s;
          best = u;
        }
      }
      if (!best) break;
      b.builders.push(best.id);
      if (best.task !== 'flee') {
        best.task = 'toSite';
        best.taskId = b.id;
        best.path = null;
      }
    }
    let working = 0;
    for (const id of b.builders) {
      const u = w.byId.get(id) as Unit;
      if (u.task === 'building' && u.taskId === b.id) working++;
    }
    if (!working) continue;
    const delta = (DT / b.buildSec) * (working >= 2 ? 1.6 : 1);
    const before = b.progress;
    b.progress = Math.min(1, b.progress + delta);
    b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.75 * (b.progress - before));
    if (b.progress >= 1) {
      for (const id of b.builders) releaseBuilder(w.byId.get(id) as Unit);
      b.builders = [];
      notify(w, b.side, 'buildingDone', { building: b.type }, 0.2);
      w.events.push({ type: 'built', x: b.x, y: b.y, side: b.side, building: b.type });
    }
  }
}

export function updateDefences(w: World): void {
  for (const b of w.buildings) {
    if (b.progress < 1) continue;
    const st = w.sides[b.side];
    if (b.type === 'turret' || b.type === 'arty' || b.type === 'hq') {
      const gun = b.type === 'turret' ? TURRET_WEAPON : b.type === 'arty' ? ARTY_WEAPON : HQ_WEAPON;
      const indirect = b.type === 'arty';
      const rate = b.type === 'hq' ? 1 : st.powerRatio;
      b.cooldown = Math.max(0, b.cooldown - DT * rate);
      const ok = (u: Unit) => {
        const d = Math.hypot(u.x - b.x, u.y - b.y);
        return u.hp > 0 && d <= gun.range && d >= gun.minRange && canSee(w, b.side, u.x, u.y) &&
          (indirect || lineOfSight(w.grid, b.x, b.y, u.x, u.y));
      };
      let t = w.byId.get(b.targetId) as Unit | undefined;
      if (!t || !ok(t)) {
        t = undefined;
        if ((w.tick + b.id) % 5 === 0) {
          let bd = Infinity;
          for (const u of w.units) {
            if (u.side === b.side || !ok(u)) continue;
            const d = Math.hypot(u.x - b.x, u.y - b.y);
            if (d < bd) {
              bd = d;
              t = u;
            }
          }
        }
        b.targetId = t?.id ?? 0;
      }
      if (t) {
        b.aim = Math.atan2(t.y - b.y, t.x - b.x);
        if (b.cooldown <= 0) {
          b.cooldown = gun.interval;
          b.lastShot = w.time;
          fire(w, {
            side: b.side, sourceId: b.id, weapon: indirect ? 'arty' : 'turret', x: b.x, y: b.y, target: t,
            damage: gun.damage, pierce: gun.pierce, splash: gun.splash, explosive: indirect,
            indirect, speed: indirect ? 16 : 40,
          });
        }
      }
    }
    if (b.type === 'dock' || b.type === 'hq') {
      const radius = b.type === 'dock' ? DOCK_RADIUS : BUILDINGS.hq.half + 6;
      const amount = (b.type === 'dock' ? DOCK_REPAIR * st.powerRatio : HQ_REPAIR) * DT;
      let n = 0;
      for (const u of w.units) {
        if (n >= 4) break;
        if (u.side !== b.side || u.hp >= u.stats.hp || u.hp <= 0 || w.time - u.lastHit < 2) continue;
        if (Math.hypot(u.x - b.x, u.y - b.y) > radius) continue;
        u.hp = Math.min(u.stats.hp, u.hp + amount);
        n++;
      }
      b.repairing = n > 0;
    }
  }
}
