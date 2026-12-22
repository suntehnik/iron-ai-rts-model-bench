// Robot behaviour between agent calls: the engine executes the tactical plan every tick.
import { BUILDINGS, DOCK_RADIUS } from './buildings.ts';
import { H, W, cellOf, lineOfSight, speedFactor } from './grid.ts';
import { clearLine, findPath, flowStep, makeFlowField, needClearance, nearestWalkable } from './nav.ts';
import type { Point } from './nav.ts';
import type { Building, Deposit, Side, Tactic, Unit, World, Wreck } from './types.ts';
import { DT, mapOf, notify } from './world.ts';
import { canSee, canSeeArea } from './vision.ts';
import { fire } from './combat.ts';

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const angleTo = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);

export function tacticOf(w: World, u: Unit): Tactic {
  const st = w.sides[u.side];
  const over = u.slot ? st.slotTactics[u.slot] : undefined;
  return over ? { ...st.tactics, ...over } : st.tactics;
}

function turn(current: number, wanted: number, rate: number): number {
  const d = Math.atan2(Math.sin(wanted - current), Math.cos(wanted - current));
  return Math.abs(d) <= rate ? wanted : current + Math.sign(d) * rate;
}

/** Waypoints of a lane towards the enemy HQ. Side 1 mirrors side 0. */
export function laneRoute(w: World, side: Side, lane: 0 | 1 | 2): Point[] {
  const y = lane === 0 ? 9 : lane === 2 ? 51 : 30;
  const mid: Point[] = lane === 1 ? [{ x: 50, y: 30 }] : [{ x: 40, y }, { x: 60, y }];
  // mirroring keeps the travel order: the point nearer to home stays first
  const pts = side ? mid.map((p) => ({ x: W - p.x, y: p.y })) : mid;
  return [...pts, mapOf(w).hq[(1 - side) as Side]];
}

// ---------------------------------------------------------------- waves

export function releaseWaves(w: World, side: Side): void {
  const st = w.sides[side];
  const rally = mapOf(w).rally[side];
  const waiting = w.units.filter((u) => u.side === side && u.role === 'combat' && !u.released);
  if (!waiting.length) return;
  const groups = new Map<string, Unit[]>();
  for (const u of waiting) {
    const slot = u.slot && st.slotTactics[u.slot] ? u.slot : 'all';
    (groups.get(slot) ?? groups.set(slot, []).get(slot)!).push(u);
  }
  for (const group of groups.values()) {
    const t = tacticOf(w, group[0]);
    const supply = group.reduce((s, u) => s + u.stats.supply, 0);
    const full = supply >= t.waveSize || st.supplyUsed >= st.supplyCap - 3;
    if (!full) continue;
    // only those who already reached the assembly area march out together
    const ready = group.filter((u) => dist(u, rally) < 14);
    if (ready.reduce((s, u) => s + u.stats.supply, 0) < Math.min(t.waveSize, supply) * 0.8) continue;
    formUp(w, side, ready, t);
    notify(w, side, 'batchLaunched', { count: ready.length }, 1);
  }
}

/** Assign formation slots. offset.x = how far behind the front, offset.y = sideways. */
export function formUp(w: World, side: Side, units: Unit[], t: Tactic): void {
  const order = [...units].sort((a, b) => a.stats.range - b.stats.range || b.stats.hp - a.stats.hp || a.id - b.id);
  const n = order.length;
  const speed = Math.min(...order.map((u) => u.stats.speed)) * 1.1;
  const width = t.formation === 'column' ? 2 : t.formation === 'line' ? Math.min(9, n) : t.formation === 'loose' ? 5 : 1;
  const gap = t.formation === 'loose' ? 5 : 3;
  order.forEach((u, i) => {
    let ox: number;
    let oy: number;
    if (t.formation === 'wedge') {
      const rank = Math.ceil(i / 2);
      ox = rank * 2.4;
      oy = (i % 2 ? 1 : -1) * rank * 2.4;
    } else {
      const row = Math.floor(i / width);
      const inRow = Math.min(width, n - row * width);
      ox = row * gap;
      oy = ((i % width) - (inRow - 1) / 2) * gap;
    }
    u.offset = { x: ox, y: Math.max(-14, Math.min(14, oy)) };
    u.released = true;
    u.leg = 0;
    u.path = null;
    u.waveSpeed = t.formation === 'loose' ? 99 : speed;
    u.lane = t.route === 'north' ? 0 : t.route === 'south' ? 2 : t.route === 'split' ? (i % 2 ? 2 : 0) : 1;
  });
}

/** A new tactic takes effect on the machines already in the field. */
export function reassign(w: World, side: Side): void {
  const units = w.units.filter((u) => u.side === side && u.role === 'combat' && u.released && !u.garrison);
  const groups = new Map<string, Unit[]>();
  for (const u of units) {
    const key = u.slot && w.sides[side].slotTactics[u.slot] ? u.slot : 'all';
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(u);
  }
  for (const g of groups.values()) {
    const t = tacticOf(w, g[0]);
    formUp(w, side, g, t);
    // skip waypoints that are already behind
    for (const u of g) {
      const route = laneRoute(w, side, u.lane);
      while (u.leg < route.length - 1 && (side ? u.x < route[u.leg].x + 4 : u.x > route[u.leg].x - 4)) u.leg++;
    }
  }
}

// ---------------------------------------------------------------- movement

function flowTo(w: World, goal: Point, need: number) {
  const key = `${cellOf(goal.x, goal.y)}:${need}`;
  const hit = w.flows.get(key);
  if (hit && hit.rev === w.grid.rev) return hit.field;
  const field = makeFlowField(w.grid, goal, need);
  w.flows.delete(key);
  w.flows.set(key, { rev: w.grid.rev, field });
  if (w.flows.size > 64) w.flows.delete(w.flows.keys().next().value!);
  return field;
}

/** Next point to steer at to get from the unit to the goal. */
function steer(w: World, u: Unit, goal: Point, shared: boolean): Point {
  const need = needClearance(u.stats.radius);
  if (clearLine(w.grid, u.x, u.y, goal.x, goal.y, need)) {
    u.path = null;
    return goal;
  }
  if (shared) return flowStep(w.grid, flowTo(w, goal, need), u, need) ?? goal;
  if (!u.path || !u.pathGoal || u.pathRev !== w.grid.rev || dist(u.pathGoal, goal) > 4) {
    if ((w.tick + u.id) % 6 !== 0 && u.path === null && u.pathGoal) return goal;
    u.path = findPath(w.grid, u, goal, need);
    u.pathGoal = { x: goal.x, y: goal.y };
    u.pathRev = w.grid.rev;
  }
  while (u.path.length > 1 && dist(u, u.path[0]) < 1.2) u.path.shift();
  return u.path[0] ?? goal;
}

function canStand(w: World, x: number, y: number, radius: number): boolean {
  if (x < radius * 0.6 || y < radius * 0.6 || x > W - radius * 0.6 || y > H - radius * 0.6) return false;
  return w.grid.clearance[cellOf(x, y)] >= 1;
}

function tryMove(w: World, u: Unit, dx: number, dy: number): boolean {
  const r = u.stats.radius;
  if (!canStand(w, u.x, u.y, 0)) {
    // pushed into an obstacle (a building was placed on top): step out
    const c = nearestWalkable(w.grid, u.x, u.y, 1);
    const p = { x: (c % W) + 0.5, y: Math.floor(c / W) + 0.5 };
    const d = dist(u, p) || 1;
    u.x += ((p.x - u.x) / d) * 0.3;
    u.y += ((p.y - u.y) / d) * 0.3;
    return true;
  }
  if (canStand(w, u.x + dx, u.y + dy, r)) {
    u.x += dx;
    u.y += dy;
    return true;
  }
  if (canStand(w, u.x + dx, u.y, r)) {
    u.x += dx;
    return true;
  }
  if (canStand(w, u.x, u.y + dy, r)) {
    u.y += dy;
    return true;
  }
  return false;
}

/** Drive towards a point; returns true when there. face overrides the hull heading. */
function drive(w: World, u: Unit, goal: Point, stopAt: number, shared: boolean, face?: number): boolean {
  const d = dist(u, goal);
  if (d <= stopAt) {
    u.vel = Math.max(0, u.vel - u.stats.accel * 2 * DT);
    if (face !== undefined) u.heading = turn(u.heading, face, 5 * DT);
    return true;
  }
  const next = steer(w, u, goal, shared);
  const a = angleTo(u, next);
  const slow = speedFactor(w.grid, u.x, u.y, u.design?.chassis === 'heavy');
  const top = Math.min(u.stats.speed, u.waveSpeed) * slow * (u.role === 'miner' ? Math.max(0.4, w.sides[u.side].powerRatio) : 1);
  u.vel = Math.min(top, u.vel + u.stats.accel * DT);
  const stepLen = Math.min(u.vel * DT, Math.max(d - stopAt, 0.02));
  const ok = tryMove(w, u, Math.cos(a) * stepLen, Math.sin(a) * stepLen);
  if (!ok) {
    u.stuck += DT;
    if (u.stuck > 0.6) {
      u.stuck = 0;
      u.path = null;
      u.pathGoal = null;
      tryMove(w, u, Math.cos(a + 1.6) * 0.4, Math.sin(a + 1.6) * 0.4);
    }
  } else u.stuck = 0;
  u.heading = turn(u.heading, face ?? a, 7 * DT);
  return false;
}

function separate(w: World) {
  const units = [...w.units].sort((a, b) => a.x - b.x);
  for (let i = 0; i < units.length; i++) {
    const a = units[i];
    for (let j = i + 1; j < units.length; j++) {
      const b = units[j];
      const dx = b.x - a.x;
      if (dx > 3) break;
      const dy = b.y - a.y;
      const min = a.stats.radius + b.stats.radius;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min) continue;
      // miners slip through each other so that deposits never jam
      if (a.role === 'miner' && b.role === 'miner') continue;
      const d = Math.sqrt(d2) || 0.01;
      const push = (min - d) * 0.25;
      const nx = d2 ? dx / d : 1;
      const ny = d2 ? dy / d : 0;
      const wa = b.stats.hp / (a.stats.hp + b.stats.hp);
      tryMove(w, a, -nx * push * wa * 2, -ny * push * wa * 2);
      tryMove(w, b, nx * push * (1 - wa) * 2, ny * push * (1 - wa) * 2);
    }
  }
}

// ---------------------------------------------------------------- miners

function dropPoints(w: World, side: Side): Building[] {
  return w.buildings.filter((b) => b.side === side && (b.type === 'hq' || b.type === 'dropoff') && b.progress >= 1);
}

function nearest<T extends Point>(from: Point, items: T[]): T | undefined {
  let best: T | undefined;
  let bd = Infinity;
  for (const it of items) {
    const d = (it.x - from.x) ** 2 + (it.y - from.y) ** 2;
    if (d < bd) {
      bd = d;
      best = it;
    }
  }
  return best;
}

function dangerous(w: World, side: Side, p: Point): boolean {
  if (w.units.some((e) => e.side !== side && e.role === 'combat' && canSee(w, side, e.x, e.y) && Math.hypot(e.x - p.x, e.y - p.y) < 15)) return true;
  return w.buildings.some((e) => e.side !== side && (e.type === 'hq' || e.type === 'turret' || e.type === 'arty') && e.progress >= 1 && Math.hypot(e.x - p.x, e.y - p.y) < 17);
}

function chooseDeposit(w: World, u: Unit): { deposit?: Deposit; wreck?: Wreck } {
  const st = w.sides[u.side];
  const drops = dropPoints(w, u.side);
  if (!drops.length) return {};
  const busy = new Map<number, number>();
  let miners = 0;
  let onCrystals = 0;
  for (const m of w.units) {
    if (m.side !== u.side || m.role !== 'miner') continue;
    miners++;
    if (m.id === u.id) continue;
    if (m.taskId && (m.task === 'toDeposit' || m.task === 'mining' || m.task === 'toWreck')) busy.set(m.taskId, (busy.get(m.taskId) ?? 0) + 1);
    if (m.cargoKind === 'crystals' && (m.task === 'toDeposit' || m.task === 'mining' || (m.task === 'toBase' && m.cargo > 0))) onCrystals++;
  }
  const wantCrystals = w.crystalsOn && st.crystals < st.crystalReserve && onCrystals < Math.ceil(miners * 0.4);

  if (!wantCrystals) {
    let wreck: Wreck | undefined;
    let ws = 24;
    for (const r of w.wrecks) {
      if (busy.has(r.id)) continue;
      const d = dist(u, r) * 0.6 + Math.min(...drops.map((b) => dist(b, r))) * 0.4;
      if (d < ws && !dangerous(w, u.side, r)) {
        ws = d;
        wreck = r;
      }
    }
    if (wreck) return { wreck };
  }

  const pick = (kind: Deposit['kind']) => {
    let best: Deposit | undefined;
    let bs = Infinity;
    for (const d of w.deposits) {
      if (d.kind !== kind || d.amount <= 0) continue;
      const home = Math.min(...drops.map((b) => dist(b, d)));
      let score = home + (busy.get(d.id) ?? 0) * 5 + dist(u, d) * 0.1;
      if (dangerous(w, u.side, d)) score += 200;
      if (score < bs) {
        bs = score;
        best = d;
      }
    }
    return best && bs < 190 ? best : undefined;
  };
  const deposit = (wantCrystals ? pick('crystals') : undefined) ?? pick('metal');
  return { deposit };
}

const LOAD = { metal: 30, crystals: 25 };
const MINE_TIME = { metal: 2.5, crystals: 5 };

function goHome(w: World, u: Unit): boolean {
  const drop = nearest(u, dropPoints(w, u.side));
  if (!drop) return false;
  const half = BUILDINGS[drop.type].half;
  return drive(w, u, drop, half + 1.8, true);
}

function updateMiner(w: World, u: Unit) {
  const st = w.sides[u.side];
  if (w.time - u.lastHit < 0.1 && u.task !== 'flee') {
    u.task = 'flee';
    u.fleeUntil = w.time + 6;
    u.path = null;
  }
  switch (u.task) {
    case 'flee': {
      goHome(w, u);
      if (w.time >= u.fleeUntil) {
        // return to the construction site if one is still waiting for us
        const site = w.buildings.find((b) => b.progress < 1 && b.builders.includes(u.id));
        u.task = site ? 'toSite' : 'idle';
        u.taskId = site?.id ?? 0;
      }
      return;
    }
    case 'toSite':
    case 'building': {
      const b = w.byId.get(u.taskId) as Building | undefined;
      if (!b || b.progress >= 1) {
        u.task = 'idle';
        return;
      }
      const there = drive(w, u, b, BUILDINGS[b.type].half + 1.9, true, angleTo(u, b));
      u.task = there ? 'building' : 'toSite';
      return;
    }
    case 'idle': {
      if (u.cargo > 0) {
        u.task = 'toBase';
        u.taskId = 0;
        return;
      }
      if ((w.tick + u.id) % 10 !== 0) return;
      const { deposit, wreck } = chooseDeposit(w, u);
      if (wreck) {
        u.task = 'toWreck';
        u.taskId = wreck.id;
        u.cargoKind = 'metal';
      } else if (deposit) {
        u.task = 'toDeposit';
        u.taskId = deposit.id;
        u.cargoKind = deposit.kind;
      } else goHome(w, u);
      return;
    }
    case 'toDeposit': {
      const d = w.deposits.find((d) => d.id === u.taskId);
      if (!d || d.amount <= 0) {
        u.task = 'idle';
        return;
      }
      if (drive(w, u, d, 2.2, true)) {
        u.task = 'mining';
        u.mineTimer = 0;
      }
      return;
    }
    case 'mining': {
      const d = w.deposits.find((d) => d.id === u.taskId);
      if (!d || d.amount <= 0) {
        u.task = 'idle';
        return;
      }
      u.heading = turn(u.heading, angleTo(u, d), 6 * DT);
      u.mineTimer += DT * st.powerRatio;
      if (u.mineTimer >= MINE_TIME[d.kind]) {
        u.cargo = Math.min(LOAD[d.kind], d.amount);
        d.amount -= u.cargo;
        if (d.amount <= 0) notify(w, u.side, 'depositEmpty', undefined, 20);
        u.task = 'toBase';
      }
      return;
    }
    case 'toWreck': {
      const r = w.wrecks.find((r) => r.id === u.taskId);
      if (!r || r.metal <= 0) {
        u.task = 'idle';
        return;
      }
      if (drive(w, u, r, 1.2, false)) {
        u.cargo = r.metal;
        st.stats.metalSalvaged += r.metal;
        r.metal = 0;
        u.task = 'toBase';
      }
      return;
    }
    case 'toBase': {
      if (goHome(w, u)) {
        const amount = u.cargo * st.incomeMult;
        if (u.cargoKind === 'metal') {
          st.metal += amount;
          st.stats.metalMined += amount;
        } else st.crystals += amount;
        if (u.cargo) w.events.push({ type: 'deliver', x: u.x, y: u.y, side: u.side, kind: u.cargoKind });
        u.cargo = 0;
        u.task = 'idle';
      }
    }
  }
}

// ---------------------------------------------------------------- combat robots

type Target = Unit | Building;

const halfOf = (t: Target) => (t.kind === 'building' ? BUILDINGS[t.type].half : t.stats.radius * 0.5);

function reachDist(u: Unit, t: Target) {
  return Math.max(0, dist(u, t) - halfOf(t));
}

function seen(w: World, u: Unit, t: Target) {
  return t.kind === 'unit' ? canSee(w, u.side, t.x, t.y) : canSeeArea(w, u.side, t.x, t.y, BUILDINGS[t.type].half);
}

function shootable(w: World, u: Unit, t: Target): boolean {
  if (!seen(w, u, t)) return false;
  return u.stats.indirect || lineOfSight(w.grid, u.x, u.y, t.x, t.y);
}

function targetScore(u: Unit, t: Target, focus: Tactic['focus']): number {
  const d = reachDist(u, t);
  let score = d;
  if (d > u.stats.range) score += 6;
  if (d < u.stats.minRange) score += 14;
  if (t.kind === 'building') {
    const armed = t.type === 'turret' || t.type === 'hq' || t.type === 'arty';
    score += focus === 'buildings' ? -10 : armed ? 3 : 9;
    return score;
  }
  if (t.role === 'miner') score += focus === 'miners' ? -18 : 7;
  else if (t.design) {
    if (focus === 'weakest') score += (t.hp / 40) - 3;
    if (focus === 'heavy' && t.design.chassis === 'heavy') score -= 12;
    if (focus === 'heavy' && t.design.chassis === 'medium') score -= 6;
    if (focus === 'light' && t.design.chassis === 'light') score -= 9;
    if (focus === 'ranged' && t.stats.range >= 18) score -= 14;
  } else score += 2;
  return score;
}

function acquire(w: World, u: Unit, t: Tactic): Target | undefined {
  const reach = Math.max(u.stats.range + 4, 15);
  const wide = t.focus === 'miners' ? reach + 14 : t.focus === 'buildings' ? reach + 4 : reach;
  let best: Target | undefined;
  let bs = Infinity;
  const consider = (e: Target) => {
    if (e.hp <= 0 || reachDist(u, e) > wide || !seen(w, u, e)) return;
    let s = targetScore(u, e, t.focus);
    if (!u.stats.indirect && !lineOfSight(w.grid, u.x, u.y, e.x, e.y)) s += 8;
    if (e.id === u.targetId) s -= 2.5;
    if (e.kind === 'unit' && e.id === u.lastAttacker) s -= 3;
    if (s < bs) {
      bs = s;
      best = e;
    }
  };
  for (const e of w.units) if (e.side !== u.side) consider(e);
  for (const b of w.buildings) if (b.side !== u.side) consider(b);
  return best;
}

interface Order {
  goal: Point;
  /** how far from the goal the robot may chase targets */
  leash: number;
  shared: boolean;
}

function orderFor(w: World, u: Unit, t: Tactic): Order {
  const map = mapOf(w);
  const side = u.side;
  const rally = map.rally[side];
  const forward = side ? -1 : 1;
  const st = w.sides[side];
  if (u.garrison) {
    const under = w.time - st.alerts.baseAttacked < 6;
    return { goal: u.offset, leash: under ? 22 : 14, shared: false };
  }
  if (!u.released) return { goal: { x: rally.x - forward * (u.id % 3) * 2, y: rally.y + ((u.id % 7) - 3) * 2.2 }, leash: 16, shared: false };
  if (t.stance === 'retreat') return { goal: { x: rally.x - forward * (u.offset.x + 2), y: rally.y + u.offset.y }, leash: 3, shared: false };
  if (t.stance === 'defend') return { goal: { x: rally.x - forward * u.offset.x + forward * 3, y: rally.y + u.offset.y }, leash: 24, shared: false };
  const lane = t.route === 'split' ? u.lane : t.route === 'north' ? 0 : t.route === 'south' ? 2 : 1;
  if (t.escort && w.time - st.alerts.minersAttacked < 5 && Math.hypot(u.x - st.alerts.x, u.y - st.alerts.y) < 28)
    return { goal: st.alerts, leash: 18, shared: false };
  if (t.stance === 'hold') {
    const y = lane === 0 ? 11 : lane === 2 ? 49 : 30;
    const x = (side ? 58 : 42) - forward * u.offset.x;
    return { goal: { x, y: y + u.offset.y }, leash: 14, shared: false };
  }
  const route = laneRoute(w, side, lane);
  u.leg = Math.min(u.leg, route.length - 1);
  const wp = route[u.leg];
  const last = u.leg === route.length - 1;
  if (!last && (Math.hypot(u.x - wp.x, u.y - wp.y) < 9 || (side ? u.x < wp.x + 2 : u.x > wp.x - 2))) u.leg++;
  if (last) return { goal: wp, leash: 40, shared: true };
  const goal = { x: wp.x - forward * u.offset.x, y: Math.max(2, Math.min(H - 2, wp.y + u.offset.y)) };
  if (w.grid.clearance[cellOf(goal.x, goal.y)] < needClearance(u.stats.radius)) return { goal: wp, leash: 40, shared: true };
  return { goal, leash: 40, shared: false };
}

function updateFighter(w: World, u: Unit) {
  const t = tacticOf(w, u);
  const s = u.stats;
  u.cooldown = Math.max(0, u.cooldown - DT);

  if (!u.retreating && t.retreatHp > 0 && u.hp < s.hp * t.retreatHp) u.retreating = true;
  if (u.retreating && (u.hp >= s.hp * 0.9 || t.retreatHp <= 0)) u.retreating = false;

  let target = w.byId.get(u.targetId) as Target | undefined;
  if (target && (target.hp <= 0 || !seen(w, u, target))) target = undefined;
  if ((w.tick + u.id) % 6 === 0 || (!target && u.targetId)) target = acquire(w, u, t);
  u.targetId = target?.id ?? 0;

  let moved = false;
  if (u.retreating) {
    const havens = w.buildings.filter((b) => b.side === u.side && (b.type === 'dock' || b.type === 'hq') && b.progress >= 1);
    const haven = nearest(u, havens.filter((b) => b.type === 'dock')) ?? nearest(u, havens);
    if (haven) moved = !drive(w, u, haven, haven.type === 'dock' ? DOCK_RADIUS - 2 : BUILDINGS.hq.half + 3, true);
  } else {
    const order = orderFor(w, u, t);
    const engage = target && dist(target, order.goal) <= order.leash + s.range * (t.stance === 'advance' ? 1 : 0.5) && t.stance !== 'retreat';
    if (target && engage) {
      const d = reachDist(u, target);
      const clear = shootable(w, u, target);
      const face = angleTo(u, target);
      let want = s.range * 0.85;
      let back = 0;
      if (t.range === 'close') want = Math.max(s.minRange + 1, s.range * 0.45);
      else if (t.range === 'kite') {
        want = s.range * 0.94;
        back = s.range * 0.75;
      } else if (s.range >= 18) want = s.range * 0.93;
      if (s.minRange) back = Math.max(back, s.minRange + 0.5);
      if (!clear || d > want) moved = !drive(w, u, target, halfOf(target) + (clear ? want : 1), target.kind === 'building');
      else if (back && d < back && target.kind === 'unit') {
        const away = { x: u.x - Math.cos(face) * 3, y: u.y - Math.sin(face) * 3 };
        moved = !drive(w, u, away, 0.3, false, face);
      } else {
        u.vel = 0;
        u.heading = turn(u.heading, face, (s.radius > 1.2 ? 2.2 : 4.5) * DT);
      }
    } else {
      const stop = order.shared ? 3 + (u.id % 4) : 1;
      moved = !drive(w, u, order.goal, stop, order.shared);
    }
  }

  // deploy and fire
  if (moved) u.deployed = 0;
  else u.deployed += DT;
  if (!target) {
    u.aim = turn(u.aim, u.heading, 4 * DT);
    return;
  }
  const wanted = angleTo(u, target);
  u.aim = turn(u.aim, wanted, 7 * DT);
  if (u.cooldown > 0) return;
  const d = reachDist(u, target);
  if (d > s.range || d < s.minRange - 0.5 || !shootable(w, u, target)) return;
  if (s.deploy && u.deployed < s.deploy) return;
  if (Math.abs(Math.atan2(Math.sin(wanted - u.aim), Math.cos(wanted - u.aim))) > 0.35) return;
  u.cooldown = s.interval;
  u.lastShot = w.time;
  fire(w, {
    side: u.side, sourceId: u.id, weapon: u.design!.weapon, x: u.x, y: u.y, target,
    damage: s.damage, pierce: s.pierce, splash: s.splash, explosive: s.explosive,
    indirect: s.indirect, speed: s.projectileSpeed,
  });
}

export function updateUnits(w: World): void {
  for (const u of w.units) {
    u.px = u.x;
    u.py = u.y;
  }
  // Whoever moves later in a tick sees the other already in range, so the order alternates.
  const n = w.units.length;
  for (let i = 0; i < n; i++) {
    const u = w.units[w.tick & 1 ? n - 1 - i : i];
    if (u.hp <= 0) continue;
    if (u.role === 'miner') updateMiner(w, u);
    else updateFighter(w, u);
  }
  separate(w);
}

