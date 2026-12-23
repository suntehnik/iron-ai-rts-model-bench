import { GameMap, Pt, Terrain } from './map';

/** clearance required per chassis class (distance from cell centre to nearest obstacle) */
export const CLEARANCE_REQ = { light: 1.0, medium: 1.5, heavy: 2.5, worker: 1.0 } as const;
export type NavClass = keyof typeof CLEARANCE_REQ;

const SQ2 = Math.SQRT2;
const NB: [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, SQ2],
  [1, -1, SQ2],
  [-1, 1, SQ2],
  [-1, -1, SQ2],
];

class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number) {
    const k = this.k,
      v = this.v;
    k.push(key);
    v.push(val);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop(): number {
    const k = this.k,
      v = this.v;
    const top = v[0];
    const lk = k.pop()!,
      lv = v.pop()!;
    if (k.length) {
      k[0] = lk;
      v[0] = lv;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1,
          r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]];
        [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
}

function terrainCost(m: GameMap, i: number, heavy: boolean): number {
  return m.terrain[i] === Terrain.Swamp ? (heavy ? 2.5 : 2) : 1;
}

export class Nav {
  private cache = new Map<string, { v: number; f: Float32Array }>();
  astarCalls = 0;
  flowBuilds = 0;
  constructor(public map: GameMap) {}

  /** Dijkstra flow field from all passable cells within `radius` of `goal`. */
  flow(key: string, goal: Pt, radius: number, cls: NavClass): Float32Array {
    const ck = `${key}|${cls}`;
    const c = this.cache.get(ck);
    if (c && c.v === this.map.version) return c.f;
    const m = this.map;
    const req = CLEARANCE_REQ[cls];
    const heavy = cls === 'heavy';
    const dist = new Float32Array(m.w * m.h).fill(Infinity);
    const heap = new Heap();
    const r = Math.ceil(radius);
    for (let y = Math.floor(goal.y) - r; y <= Math.floor(goal.y) + r; y++)
      for (let x = Math.floor(goal.x) - r; x <= Math.floor(goal.x) + r; x++) {
        if (!m.inside(x, y)) continue;
        if (Math.hypot(x + 0.5 - goal.x, y + 0.5 - goal.y) > radius) continue;
        const i = m.idx(x, y);
        if (m.clearance[i] < req) continue;
        dist[i] = 0;
        heap.push(0, i);
      }
    while (heap.size) {
      const i = heap.pop();
      const d = dist[i];
      const x = i % m.w,
        y = (i / m.w) | 0;
      for (const [dx, dy, w] of NB) {
        const nx = x + dx,
          ny = y + dy;
        if (!m.inside(nx, ny)) continue;
        const j = ny * m.w + nx;
        if (m.clearance[j] < req) continue;
        if (dx !== 0 && dy !== 0 && (m.clearance[y * m.w + nx] < req || m.clearance[ny * m.w + x] < req)) continue;
        const nd = d + w * terrainCost(m, j, heavy);
        if (nd < dist[j]) {
          dist[j] = nd;
          heap.push(nd, j);
        }
      }
    }
    this.flowBuilds++;
    this.cache.set(ck, { v: m.version, f: dist });
    return dist;
  }

  /** Direction (unit vector) to follow a flow field from a point. Returns null if unreachable. */
  flowDir(field: Float32Array, x: number, y: number, req: number): Pt | null {
    const m = this.map;
    const cx = Math.floor(x),
      cy = Math.floor(y);
    if (!m.inside(cx, cy)) return null;
    let i = m.idx(cx, cy);
    if (!isFinite(field[i]) || m.clearance[i] < req) {
      // off-field (e.g. pushed into a narrow spot): head to best nearby cell
      let best = -1;
      let bv = Infinity;
      for (let r = 1; r <= 3 && best < 0; r++)
        for (let yy = cy - r; yy <= cy + r; yy++)
          for (let xx = cx - r; xx <= cx + r; xx++) {
            if (!m.inside(xx, yy)) continue;
            const j = m.idx(xx, yy);
            const v = field[j] + Math.hypot(xx - cx, yy - cy);
            if (isFinite(field[j]) && v < bv) {
              bv = v;
              best = j;
            }
          }
      if (best < 0) return null;
      return norm({ x: (best % m.w) + 0.5 - x, y: ((best / m.w) | 0) + 0.5 - y });
    }
    if (field[i] === 0) return { x: 0, y: 0 };
    // look two steps ahead for smoother movement
    let tx = cx,
      ty = cy;
    for (let step = 0; step < 2; step++) {
      let bv = field[i];
      let bj = -1;
      const x0 = i % m.w,
        y0 = (i / m.w) | 0;
      for (const [dx, dy] of NB) {
        const nx = x0 + dx,
          ny = y0 + dy;
        if (!m.inside(nx, ny)) continue;
        const j = ny * m.w + nx;
        if (field[j] < bv) {
          bv = field[j];
          bj = j;
        }
      }
      if (bj < 0) break;
      i = bj;
      tx = bj % m.w;
      ty = (bj / m.w) | 0;
      if (bv === 0) break;
    }
    return norm({ x: tx + 0.5 - x, y: ty + 0.5 - y });
  }

  /** A* path (cell centres) with swamp cost; null if unreachable. */
  astar(sx: number, sy: number, gx: number, gy: number, cls: NavClass, maxExpand = 4000): Pt[] | null {
    this.astarCalls++;
    const m = this.map;
    const req = CLEARANCE_REQ[cls];
    const heavy = cls === 'heavy';
    const s = m.idx(Math.floor(sx), Math.floor(sy));
    let g = m.idx(Math.max(0, Math.min(m.w - 1, Math.floor(gx))), Math.max(0, Math.min(m.h - 1, Math.floor(gy))));
    // goal may be inside an obstacle (e.g. a unit next to a forest) — accept nearest passable
    if (m.clearance[g] < req) {
      const gx0 = g % m.w,
        gy0 = (g / m.w) | 0;
      let best = -1,
        bd = Infinity;
      for (let r = 1; r <= 6 && best < 0; r++)
        for (let yy = gy0 - r; yy <= gy0 + r; yy++)
          for (let xx = gx0 - r; xx <= gx0 + r; xx++) {
            if (!m.inside(xx, yy)) continue;
            const j = m.idx(xx, yy);
            if (m.clearance[j] >= req) {
              const d = Math.hypot(xx - gx0, yy - gy0);
              if (d < bd) {
                bd = d;
                best = j;
              }
            }
          }
      if (best < 0) return null;
      g = best;
    }
    const gxC = g % m.w,
      gyC = (g / m.w) | 0;
    const gs = new Float32Array(m.w * m.h).fill(Infinity);
    const from = new Int32Array(m.w * m.h).fill(-1);
    const heap = new Heap();
    gs[s] = 0;
    heap.push(0, s);
    let expanded = 0;
    while (heap.size) {
      const i = heap.pop();
      if (i === g) break;
      if (++expanded > maxExpand) return null;
      const x = i % m.w,
        y = (i / m.w) | 0;
      for (const [dx, dy, w] of NB) {
        const nx = x + dx,
          ny = y + dy;
        if (!m.inside(nx, ny)) continue;
        const j = ny * m.w + nx;
        if (m.clearance[j] < req && j !== g) continue;
        if (dx !== 0 && dy !== 0 && (m.clearance[y * m.w + nx] < req || m.clearance[ny * m.w + x] < req)) continue;
        const ng = gs[i] + w * terrainCost(m, j, heavy);
        if (ng < gs[j]) {
          gs[j] = ng;
          from[j] = i;
          const h = Math.hypot(nx - gxC, ny - gyC);
          heap.push(ng + h, j);
        }
      }
    }
    if (from[g] < 0 && g !== s) return null;
    const cells: Pt[] = [];
    for (let i = g; i !== s && i >= 0; i = from[i]) cells.push({ x: (i % m.w) + 0.5, y: ((i / m.w) | 0) + 0.5 });
    cells.reverse();
    // string pulling
    const out: Pt[] = [];
    let cur: Pt = { x: sx, y: sy };
    let k = 0;
    while (k < cells.length) {
      let far = k;
      for (let j = Math.min(cells.length - 1, k + 12); j > k; j--) {
        if (m.lineWalkable(cur.x, cur.y, cells[j].x, cells[j].y, req) && !crossesSwamp(m, cur, cells[j])) {
          far = j;
          break;
        }
      }
      out.push(cells[far]);
      cur = cells[far];
      k = far + 1;
    }
    return out;
  }
}

function crossesSwamp(m: GameMap, a: Pt, b: Pt): boolean {
  // keep swamp-aware paths from being shortcut straight through swamp
  const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
  let sw = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / Math.max(1, n);
    if (m.terrainAt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t) === Terrain.Swamp) sw++;
  }
  return sw > 0 && m.terrainAt(a.x, a.y) !== Terrain.Swamp;
}

export function norm(p: Pt): Pt {
  const l = Math.hypot(p.x, p.y);
  return l < 1e-9 ? { x: 0, y: 0 } : { x: p.x / l, y: p.y / l };
}
