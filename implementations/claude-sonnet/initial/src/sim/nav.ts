import type { World, Unit } from './types.ts';
import { MAP_W, MAP_H, T_FOREST, T_SWAMP } from './types.ts';
import { idx, inb, computeClearance } from './map.ts';

// Navigation layers: tier 0 = light/medium chassis, tier 1 = heavy chassis (needs wider passages).
export const TIER_NEED = [1.0, 1.8];
export const tierOf = (radius: number): number => (radius + 0.1 > 1.5 ? 1 : 0);
const SWAMP_COST = [2, 2.5];

export function rebuildNav(w: World): void {
  const b = new Uint8Array(w.map.cells.length);
  for (let i = 0; i < b.length; i++) {
    const t = w.map.cells[i];
    b[i] = t === 1 || t === 2 ? 1 : 0;
  }
  for (const bd of w.buildings) {
    if (bd.hp <= 0) continue;
    const half = bd.size / 2;
    for (let y = Math.floor(bd.y - half); y < Math.ceil(bd.y + half); y++) for (let x = Math.floor(bd.x - half); x < Math.ceil(bd.x + half); x++) {
      if (inb(x, y)) b[idx(x, y)] = 1;
    }
  }
  w.blocked = b;
  w.clear2 = computeClearance(b, w.clear2);
  w.navVersion++;
  w.cache.flows = new Map();
}

export function cellPassable(w: World, cx: number, cy: number, tier: number): boolean {
  if (!inb(cx, cy)) return false;
  const i = idx(cx, cy);
  return !w.blocked[i] && w.clear2[i] >= TIER_NEED[tier];
}

export function passableAt(w: World, x: number, y: number, tier: number): boolean {
  return cellPassable(w, Math.floor(x), Math.floor(y), tier);
}

/** Looser check used for movement collisions (units may skim closer to walls than path planning allows). */
export function walkable(w: World, x: number, y: number, radius: number): boolean {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (!inb(cx, cy)) return false;
  const i = idx(cx, cy);
  if (w.blocked[i]) return false;
  return w.clear2[i] >= Math.min(radius * 0.55, 0.9) || w.clear2[i] >= 0.5 && radius < 1.1;
}

export function isSwamp(w: World, x: number, y: number): boolean {
  const cx = Math.floor(x), cy = Math.floor(y);
  return inb(cx, cy) && w.map.cells[idx(cx, cy)] === T_SWAMP;
}

/** Straight corridor test for a unit of the given tier. Swamp counts as not free unless allowSwamp. */
export function lineClear(w: World, x0: number, y0: number, x1: number, y1: number, tier: number, allowSwamp = false): boolean {
  const dx = x1 - x0, dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const n = Math.max(1, Math.ceil(dist / 0.6));
  for (let s = 1; s <= n; s++) {
    const x = x0 + (dx * s) / n, y = y0 + (dy * s) / n;
    const cx = Math.floor(x), cy = Math.floor(y);
    if (!inb(cx, cy)) return false;
    const i = idx(cx, cy);
    if (w.blocked[i] || w.clear2[i] < TIER_NEED[tier] - 0.45) return false;
    if (!allowSwamp && w.map.cells[i] === T_SWAMP) return false;
  }
  return true;
}

/** Line of sight for direct fire / vision: forest blocks, rock and swamp do not. */
export function hasLOS(w: World, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = x1 - x0, dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const n = Math.max(1, Math.ceil(dist / 0.7));
  const sx = Math.floor(x0), sy = Math.floor(y0), ex = Math.floor(x1), ey = Math.floor(y1);
  for (let s = 1; s < n; s++) {
    const x = x0 + (dx * s) / n, y = y0 + (dy * s) / n;
    const cx = Math.floor(x), cy = Math.floor(y);
    if ((cx === sx && cy === sy) || (cx === ex && cy === ey)) continue;
    if (!inb(cx, cy)) return false;
    if (w.map.cells[idx(cx, cy)] === T_FOREST) return false;
  }
  return true;
}

// ------------------------------------------------------------------ binary heap
class Heap {
  k: number[] = [];
  v: number[] = [];
  get size(): number { return this.k.length; }
  push(key: number, val: number): void {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop(): number {
    const k = this.k, v = this.v;
    const top = v[0];
    const lk = k.pop()!, lv = v.pop()!;
    const n = k.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];

// ------------------------------------------------------------------ A*
export function astar(w: World, sx: number, sy: number, gx: number, gy: number, tier: number): { x: number; y: number }[] | null {
  let scx = Math.floor(sx), scy = Math.floor(sy);
  let gcx = Math.floor(gx), gcy = Math.floor(gy);
  const s = nearestPassable(w, scx, scy, tier, 4);
  const g = nearestPassable(w, gcx, gcy, tier, 6);
  if (!s || !g) return null;
  [scx, scy] = s; [gcx, gcy] = g;
  const N = MAP_W * MAP_H;
  const gs = new Float32Array(N).fill(1e9);
  const from = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const h = new Heap();
  const si = idx(scx, scy), gi = idx(gcx, gcy);
  gs[si] = 0;
  h.push(0, si);
  const swampC = SWAMP_COST[tier];
  let expanded = 0;
  while (h.size && expanded < 7000) {
    const i = h.pop();
    if (closed[i]) continue;
    closed[i] = 1; expanded++;
    if (i === gi) break;
    const x = i % MAP_W, y = (i / MAP_W) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!cellPassable(w, nx, ny, tier)) continue;
      if (dx && dy && (!cellPassable(w, x + dx, y, tier) || !cellPassable(w, x, y + dy, tier))) continue;
      const j = idx(nx, ny);
      if (closed[j]) continue;
      const step = (dx && dy ? Math.SQRT2 : 1) * (w.map.cells[j] === T_SWAMP ? swampC : 1);
      const ng = gs[i] + step;
      if (ng < gs[j]) {
        gs[j] = ng; from[j] = i;
        const hx = Math.abs(nx - gcx), hy = Math.abs(ny - gcy);
        h.push(ng + (hx + hy) - 0.586 * Math.min(hx, hy), j);
      }
    }
  }
  if (!closed[gi]) return null;
  const rev: { x: number; y: number }[] = [];
  for (let i = gi; i >= 0; i = from[i]) rev.push({ x: (i % MAP_W) + 0.5, y: ((i / MAP_W) | 0) + 0.5 });
  rev.reverse();
  // string pulling
  const out: { x: number; y: number }[] = [];
  let a = 0;
  while (a < rev.length - 1) {
    let b = rev.length - 1;
    while (b > a + 1 && !lineClear(w, rev[a].x, rev[a].y, rev[b].x, rev[b].y, tier, true)) b--;
    out.push(rev[b]);
    a = b;
  }
  return out;
}

export function nearestPassable(w: World, cx: number, cy: number, tier: number, maxR: number): [number, number] | null {
  if (cellPassable(w, cx, cy, tier)) return [cx, cy];
  for (let r = 1; r <= maxR; r++) {
    let best: [number, number] | null = null, bd = 1e9;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      if (!cellPassable(w, cx + dx, cy + dy, tier)) continue;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = [cx + dx, cy + dy]; }
    }
    if (best) return best;
  }
  return null;
}

// ------------------------------------------------------------------ flow fields (shared targets)
export interface Flow { dist: Float32Array; tier: number }

export function getFlow(w: World, key: string, seeds: { x: number; y: number }[], tier: number): Flow {
  const flows: Map<string, Flow> = w.cache.flows;
  const k = key + '|' + tier;
  const hit = flows.get(k);
  if (hit) return hit;
  const dist = new Float32Array(MAP_W * MAP_H).fill(1e9);
  const h = new Heap();
  for (const s of seeds) {
    const c = nearestPassable(w, Math.floor(s.x), Math.floor(s.y), tier, 5);
    if (!c) continue;
    const i = idx(c[0], c[1]);
    if (dist[i] > 0) { dist[i] = 0; h.push(0, i); }
  }
  const swampC = SWAMP_COST[tier];
  while (h.size) {
    const i = h.pop();
    const d0 = dist[i];
    const x = i % MAP_W, y = (i / MAP_W) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!cellPassable(w, nx, ny, tier)) continue;
      if (dx && dy && (!cellPassable(w, x + dx, y, tier) || !cellPassable(w, x, y + dy, tier))) continue;
      const j = idx(nx, ny);
      const nd = d0 + (dx && dy ? Math.SQRT2 : 1) * (w.map.cells[j] === T_SWAMP ? swampC : 1);
      if (nd < dist[j]) { dist[j] = nd; h.push(nd, j); }
    }
  }
  const f = { dist, tier };
  if (flows.size > 90) flows.clear();
  flows.set(k, f);
  return f;
}

/** Point to steer to: follows the flow descent and string-pulls to the farthest straight reachable waypoint. */
export function flowWaypoint(w: World, f: Flow, x: number, y: number): { x: number; y: number; d: number } | null {
  let cx = Math.floor(x), cy = Math.floor(y);
  if (!inb(cx, cy)) return null;
  if (f.dist[idx(cx, cy)] >= 1e8) {
    const np = nearestPassable(w, cx, cy, f.tier, 4);
    if (!np) return null;
    [cx, cy] = np;
    if (f.dist[idx(cx, cy)] >= 1e8) return null;
  }
  const startD = f.dist[idx(cx, cy)];
  let bestX = cx + 0.5, bestY = cy + 0.5;
  for (let step = 0; step < 9; step++) {
    let bd = f.dist[idx(cx, cy)], bx = -1, by = -1;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (!inb(nx, ny)) continue;
      const d = f.dist[idx(nx, ny)];
      if (d < bd && (!(dx && dy) || (cellPassable(w, cx + dx, cy, f.tier) && cellPassable(w, cx, cy + dy, f.tier)))) { bd = d; bx = nx; by = ny; }
    }
    if (bx < 0) break;
    cx = bx; cy = by;
    if (step === 0 || lineClear(w, x, y, cx + 0.5, cy + 0.5, f.tier, true)) { bestX = cx + 0.5; bestY = cy + 0.5; }
    else if (step > 2) break;
    if (bd <= 0) break;
  }
  return { x: bestX, y: bestY, d: startD };
}

export function unitTier(u: Unit): number { return tierOf(u.stats.radius); }
