// Pathfinding: direct when the straight line is clear, otherwise A* for one-off goals and
// cached flow fields for goals shared by many robots (HQs, rally points, deposits).
import { H, N, SWAMP, W, cellOf } from './grid.ts';
import type { Grid } from './grid.ts';

/** Clearance a chassis needs: heavy machines do not fit where light ones do. */
export const needClearance = (radius: number) => (radius > 1.2 ? 2 : 1);

export function walkable(g: Grid, i: number, need: number): boolean {
  return g.clearance[i] >= need;
}

export function clearLine(g: Grid, x0: number, y0: number, x1: number, y1: number, need: number): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.ceil(Math.hypot(dx, dy) * 2);
  for (let s = 1; s <= steps; s++) {
    const i = cellOf(x0 + (dx * s) / steps, y0 + (dy * s) / steps);
    if (g.clearance[i] < need) return false;
    if (!g.flat && g.cells[i] === SWAMP) return false; // let the search weigh the swamp
  }
  return true;
}

export function nearestWalkable(g: Grid, x: number, y: number, need: number): number {
  const c = cellOf(x, y);
  if (walkable(g, c, need)) return c;
  const cx = c % W;
  const cy = Math.floor(c / W);
  for (let r = 1; r < 24; r++) {
    let best = -1;
    let bd = Infinity;
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const i = ny * W + nx;
        const d = (nx + 0.5 - x) ** 2 + (ny + 0.5 - y) ** 2;
        if (d < bd && walkable(g, i, need)) {
          bd = d;
          best = i;
        }
      }
    if (best >= 0) return best;
  }
  return c;
}

class Heap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, key: number) {
    let i = this.ids.length;
    this.ids.push(id);
    this.keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= key) break;
      this.ids[i] = this.ids[p];
      this.keys[i] = this.keys[p];
      i = p;
    }
    this.ids[i] = id;
    this.keys[i] = key;
  }
  pop(): number {
    const top = this.ids[0];
    const id = this.ids.pop()!;
    const key = this.keys.pop()!;
    const n = this.ids.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && this.keys[c + 1] < this.keys[c]) c++;
        if (this.keys[c] >= key) break;
        this.ids[i] = this.ids[c];
        this.keys[i] = this.keys[c];
        i = c;
      }
      this.ids[i] = id;
      this.keys[i] = key;
    }
    return top;
  }
}

const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414],
] as const;

function neighbours(g: Grid, i: number, need: number, visit: (j: number, cost: number) => void) {
  const x = i % W;
  const y = (i / W) | 0;
  for (const [dx, dy, len] of DIRS) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const j = ny * W + nx;
    if (g.clearance[j] < need) continue;
    // no corner cutting
    if (dx && dy && (g.clearance[y * W + nx] < need || g.clearance[ny * W + x] < need)) continue;
    const terrain = g.cells[j] === SWAMP ? 2.2 : 1;
    // prefer to stay a little away from walls
    const hug = g.clearance[j] < need + 1 ? 1.25 : 1;
    visit(j, len * terrain * hug);
  }
}

export interface Point {
  x: number;
  y: number;
}

export function findPath(g: Grid, from: Point, to: Point, need: number): Point[] {
  const start = nearestWalkable(g, from.x, from.y, need);
  const goal = nearestWalkable(g, to.x, to.y, need);
  if (start === goal) return [{ x: to.x, y: to.y }];
  const gx = goal % W;
  const gy = (goal / W) | 0;
  const h = (i: number) => {
    const dx = Math.abs((i % W) - gx);
    const dy = Math.abs(((i / W) | 0) - gy);
    return Math.max(dx, dy) + 0.414 * Math.min(dx, dy);
  };
  const cost = new Float32Array(N).fill(Infinity);
  const came = new Int32Array(N).fill(-1);
  const heap = new Heap();
  cost[start] = 0;
  heap.push(start, h(start));
  let best = start;
  while (heap.size) {
    const i = heap.pop();
    if (i === goal) {
      best = i;
      break;
    }
    if (h(i) < h(best)) best = i;
    neighbours(g, i, need, (j, c) => {
      const t = cost[i] + c;
      if (t < cost[j]) {
        cost[j] = t;
        came[j] = i;
        heap.push(j, t + h(j));
      }
    });
  }
  const cells: number[] = [];
  for (let i = best; i !== start && i >= 0; i = came[i]) cells.push(i);
  cells.reverse();
  const pts = cells.map((i) => ({ x: (i % W) + 0.5, y: ((i / W) | 0) + 0.5 }));
  // string pulling
  const out: Point[] = [];
  let anchor: Point = from;
  for (let k = 0; k < pts.length - 1; k++) {
    if (!clearLine(g, anchor.x, anchor.y, pts[k + 1].x, pts[k + 1].y, need)) {
      out.push(pts[k]);
      anchor = pts[k];
    }
  }
  if (best === goal && walkable(g, cellOf(to.x, to.y), need)) out.push({ x: to.x, y: to.y });
  else if (pts.length) out.push(pts[pts.length - 1]);
  return out;
}

export interface FlowField {
  dist: Float32Array;
}

export function makeFlowField(g: Grid, to: Point, need: number): FlowField {
  const dist = new Float32Array(N).fill(Infinity);
  const goal = nearestWalkable(g, to.x, to.y, need);
  const heap = new Heap();
  dist[goal] = 0;
  heap.push(goal, 0);
  while (heap.size) {
    const i = heap.pop();
    neighbours(g, i, need, (j, c) => {
      const t = dist[i] + c;
      if (t < dist[j]) {
        dist[j] = t;
        heap.push(j, t);
      }
    });
  }
  return { dist };
}

/** Next point to steer at when following a flow field from a position. */
export function flowStep(g: Grid, f: FlowField, from: Point, need: number): Point | null {
  let i = nearestWalkable(g, from.x, from.y, need);
  if (!Number.isFinite(f.dist[i])) return null;
  // look a few cells ahead for smoother motion
  for (let k = 0; k < 3; k++) {
    let best = i;
    neighbours(g, i, need, (j) => {
      if (f.dist[j] < f.dist[best]) best = j;
    });
    if (best === i) break;
    i = best;
  }
  return { x: (i % W) + 0.5, y: ((i / W) | 0) + 0.5 };
}
