import type { World, Unit } from './types.ts';
import { DT } from './types.ts';
import { lineClear, astar, getFlow, flowWaypoint, unitTier, walkable, isSwamp } from './nav.ts';

export interface SteerOpts { arrive: number; flowKey?: string; seeds?: { x: number; y: number }[]; speedMult?: number; face?: boolean }

const TURN = 6.0;

function angDiff(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

export function turnToward(u: Unit, ang: number, dt: number): number {
  const d = angDiff(u.facing, ang);
  const m = TURN * dt;
  u.facing += Math.abs(d) <= m ? d : Math.sign(d) * m;
  return Math.abs(angDiff(u.facing, ang));
}

/** Move one step toward (gx,gy). Returns true when within `arrive` of the goal. */
export function steer(w: World, u: Unit, gx: number, gy: number, dt: number, o: SteerOpts): boolean {
  const dist = Math.hypot(gx - u.x, gy - u.y);
  if (dist <= o.arrive) { u.moving = false; return true; }
  const tier = unitTier(u);
  let wx = gx, wy = gy;
  const direct = dist < 70 && lineClear(w, u.x, u.y, gx, gy, tier, false);
  if (!direct) {
    let done = false;
    if (o.flowKey) {
      const f = getFlow(w, o.flowKey, o.seeds ?? [{ x: gx, y: gy }], tier);
      const wp = flowWaypoint(w, f, u.x, u.y);
      if (wp) { wx = wp.x; wy = wp.y; done = true; u.path = null; }
    }
    if (!done) {
      const moved = Math.hypot(gx - u.pathGoalX, gy - u.pathGoalY) > 3;
      if (!u.path || moved || u.path.length === 0) {
        u.path = astar(w, u.x, u.y, gx, gy, tier);
        u.pathGoalX = gx; u.pathGoalY = gy;
      }
      if (u.path && u.path.length) {
        while (u.path.length > 1 && Math.hypot(u.path[0].x - u.x, u.path[0].y - u.y) < 1.2) u.path.shift();
        wx = u.path[0].x; wy = u.path[0].y;
        if (u.path.length === 1 && Math.hypot(wx - u.x, wy - u.y) < 0.8) { u.path = null; }
      }
    }
  } else u.path = null;

  const dx = wx - u.x, dy = wy - u.y;
  const d = Math.hypot(dx, dy) || 1;
  const want = Math.atan2(dy, dx);
  const err = turnToward(u, want, dt);
  const swamp = isSwamp(w, u.x, u.y) ? u.stats.swampMult : 1;
  const turnSlow = err > 1.3 ? 0.25 : err > 0.6 ? 0.7 : 1;
  const step = Math.min(d, u.stats.speed * swamp * turnSlow * (o.speedMult ?? 1) * dt);
  const nx = u.x + (dx / d) * step, ny = u.y + (dy / d) * step;
  const r = u.stats.radius;
  if (walkable(w, nx, ny, r)) { u.x = nx; u.y = ny; }
  else if (walkable(w, nx, u.y, r)) u.x = nx;
  else if (walkable(w, u.x, ny, r)) u.y = ny;
  u.moving = true;
  // stuck detection
  u.stuckCheckT += dt;
  if (u.stuckCheckT >= 1.2) {
    const moved = Math.hypot(u.x - u.lastX, u.y - u.lastY);
    if (moved < u.stats.speed * 0.25) { u.path = null; u.stuckT += 1; u.x += (Math.sin(u.id + u.stuckT) * 0.4); u.y += (Math.cos(u.id * 1.7 + u.stuckT) * 0.4); }
    else u.stuckT = 0;
    u.lastX = u.x; u.lastY = u.y; u.stuckCheckT = 0;
  }
  return false;
}

/** Soft separation between units using the per-tick spatial hash. */
export function separate(w: World): void {
  const grid: Unit[][] = w.cache.gridAll;
  const GW = w.cache.gridW as number;
  for (const u of w.units) {
    const gx = Math.floor(u.x / 8), gy = Math.floor(u.y / 8);
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const bx = gx + ox, by = gy + oy;
      if (bx < 0 || by < 0 || bx >= GW || by >= (w.cache.gridH as number)) continue;
      for (const v of grid[by * GW + bx]) {
        if (v.id <= u.id) continue;
        const dx = v.x - u.x, dy = v.y - u.y;
        const min = (u.stats.radius + v.stats.radius) * 0.9;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 < 1e-6) { if (d2 < 1e-6) { u.x += 0.05; } continue; }
        const d = Math.sqrt(d2), push = (min - d) * 0.5;
        const wu = u.stats.radius / (u.stats.radius + v.stats.radius); // heavier pushes lighter
        const ux = (dx / d) * push, uy = (dy / d) * push;
        const mu = u.moving && !v.moving ? 0.3 : 1, mv = v.moving && !u.moving ? 0.3 : 1;
        const nux = u.x - ux * (1 - wu) * 2 * mu, nuy = u.y - uy * (1 - wu) * 2 * mu;
        const nvx = v.x + ux * wu * 2 * mv, nvy = v.y + uy * wu * 2 * mv;
        if (walkable(w, nux, nuy, u.stats.radius)) { u.x = nux; u.y = nuy; }
        if (walkable(w, nvx, nvy, v.stats.radius)) { v.x = nvx; v.y = nvy; }
      }
    }
  }
}

export { DT };
