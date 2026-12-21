/** Grid map 100x60, seeded generator, terrain, A*, flow fields, line of sight. */
import { Rng } from './rng';
import type { LevelDef } from './levels';

export const MAP_W = 100;
export const MAP_H = 60;
export const T_FLAT = 0, T_FOREST = 1, T_ROCK = 2, T_SWAMP = 3;

export interface Vec { x: number; y: number }
export interface Pad { id: string; x: number; y: number; side: number; label: 'base' | 'forward' | 'north' | 'south'; buildingId: number | null }
export interface DepositSpawn { x: number; y: number; type: 'metal' | 'crystal'; amount: number }

export const idx = (x: number, y: number) => y * MAP_W + x;
export const inBounds = (x: number, y: number) => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H;

export class GameMap {
  terrain = new Uint8Array(MAP_W * MAP_H);
  clearance = new Uint8Array(MAP_W * MAP_H); // distance to nearest static obstacle (capped 255)
  blocked = new Uint8Array(MAP_W * MAP_H);   // dynamic: buildings, deposits
  pads: Pad[] = [];
  deposits: DepositSpawn[] = [];
  hq: [Vec, Vec] = [{ x: 12, y: 30 }, { x: 87, y: 30 }];
  private flowCache = new Map<string, Int32Array>();
  version = 0; // bump when blocked changes

  constructor(public level: LevelDef) {
    this.generate();
  }

  passable(x: number, y: number): boolean {
    if (!inBounds(x, y)) return false;
    const i = idx(x, y);
    const t = this.terrain[i];
    return t !== T_FOREST && t !== T_ROCK && !this.blocked[i];
  }

  /** movement cost multiplier for a chassis class */
  terrainSpeed(x: number, y: number, heavy: boolean): number {
    if (!inBounds(x, y)) return 0;
    return this.terrain[idx(x, y)] === T_SWAMP ? (heavy ? 0.4 : 0.5) : 1;
  }

  private generate() {
    const rng = new Rng(this.level.seed);
    const t = this.terrain;
    const blob = (cx: number, cy: number, r: number, type: number, irregular = 0.4) => {
      for (let y = Math.max(0, Math.floor(cy - r - 2)); y <= Math.min(MAP_H - 1, Math.ceil(cy + r + 2)); y++)
        for (let x = Math.max(0, Math.floor(cx - r - 2)); x <= Math.min(MAP_W - 1, Math.ceil(cx + r + 2)); x++) {
          const d = Math.hypot(x - cx, y - cy);
          if (d <= r * (1 - irregular / 2 + rng.next() * irregular)) t[idx(x, y)] = type;
        }
    };
    const wall = (x0: number, y0: number, x1: number, y1: number, type: number, gates: number[]) => {
      // vertical-ish wall from (x0,y0) to (x1,y1) with gate rows
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      for (let s = 0; s <= steps; s++) {
        const x = Math.round(x0 + (x1 - x0) * s / steps);
        const y = Math.round(y0 + (y1 - y0) * s / steps);
        if (gates.some(g => Math.abs(y - g) <= 3)) continue;
        for (let w = -1; w <= 1; w++) if (inBounds(x + w, y)) t[idx(x + w, y)] = type;
      }
    };
    switch (this.level.terrain) {
      case 'flat': break;
      case 'groves':
        blob(25, 6, 6, T_FOREST); blob(70, 5, 7, T_FOREST); blob(30, 54, 6, T_FOREST); blob(75, 55, 6, T_FOREST);
        break;
      case 'corridors':
        wall(38, 4, 38, 55, T_FOREST, [12, 30, 48]); wall(60, 4, 60, 55, T_FOREST, [12, 30, 48]);
        blob(50, 8, 4, T_FOREST); blob(50, 52, 4, T_FOREST);
        break;
      case 'swamp':
        blob(50, 30, 9, T_SWAMP, 0.5); blob(42, 20, 4, T_SWAMP); blob(58, 42, 4, T_SWAMP);
        blob(30, 8, 5, T_FOREST); blob(68, 52, 5, T_FOREST); blob(65, 10, 4, T_FOREST); blob(33, 50, 4, T_FOREST);
        break;
      case 'dense': {
        const keepOut = [[40, 12], [50, 48], [50, 26], [46, 34], [55, 22], [40, 18], [50, 42], [44, 30]];
        for (let i = 0; i < 16; i++) {
          const cx = rng.range(20, 80), cy = rng.range(5, 55);
          if (Math.abs(cy - 30) < 6) continue; // main lane stays open
          if (keepOut.some(([kx, ky]) => Math.hypot(cx - kx, cy - ky) < 8)) continue;
          blob(cx, cy, rng.range(3, 5.5), T_FOREST);
        }
        blob(50, 30, 4, T_SWAMP);
        break;
      }
      case 'gorge':
        wall(35, 2, 35, 57, T_ROCK, [15, 45]); wall(55, 2, 55, 57, T_ROCK, [30]);
        wall(72, 6, 72, 54, T_FOREST, [30]); // enemy base behind forest wall, one gate
        blob(45, 10, 4, T_FOREST); blob(45, 50, 4, T_FOREST);
        break;
      case 'fortress':
        wall(70, 4, 70, 56, T_FOREST, [30]); wall(76, 10, 76, 50, T_FOREST, [30]);
        blob(30, 10, 5, T_FOREST); blob(30, 50, 5, T_FOREST); blob(50, 30, 5, T_SWAMP);
        break;
      case 'asym': {
        const keepOut = [[40, 12], [50, 48], [50, 26], [46, 34], [55, 22], [40, 18], [50, 42], [44, 30]];
        for (let i = 0; i < 12; i++) {
          const cx = rng.range(16, 58), cy = rng.range(5, 55);
          if (Math.abs(cy - 30) < 5) continue;
          if (keepOut.some(([kx, ky]) => Math.hypot(cx - kx, cy - ky) < 8)) continue;
          blob(cx, cy, rng.range(3, 5), T_FOREST);
        }
        wall(62, 4, 62, 56, T_ROCK, [20, 42]); blob(75, 30, 5, T_SWAMP); blob(40, 36, 4, T_SWAMP);
        break;
      }
    }
    // keep base areas and deposit spots clear
    const clearArea = (cx: number, cy: number, r: number) => {
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++)
        if (inBounds(x, y)) t[idx(x, y)] = T_FLAT;
    };
    clearArea(this.hq[0].x, this.hq[0].y, 8);
    clearArea(this.hq[1].x, this.hq[1].y, 8);

    // deposits: 2 near each base, 3 contested in the middle
    this.deposits = [
      { x: 6, y: 16, type: 'metal', amount: 2200 }, { x: 7, y: 45, type: 'metal', amount: 2200 },
      { x: 93, y: 16, type: 'metal', amount: 2200 }, { x: 92, y: 45, type: 'metal', amount: 2200 },
      { x: 40, y: 12, type: 'metal', amount: 1500 }, { x: 50, y: 48, type: 'metal', amount: 1500 },
      { x: 50, y: 26, type: 'metal', amount: 1500 },
    ];
    if (this.level.crystals) {
      this.deposits.push({ x: 46, y: 34, type: 'crystal', amount: 1200 }, { x: 55, y: 22, type: 'crystal', amount: 1200 });
    }
    for (const d of this.deposits) clearArea(d.x, d.y, 3);

    // building pads: 8 per base + forward pads near contested resources
    const padOffsets = [[-5, -6], [0, -7], [5, -6], [-6, 0], [6, 0], [-5, 6], [0, 7], [5, 6]];
    for (let side = 0; side < 2; side++) {
      const hq = this.hq[side];
      padOffsets.forEach(([dx, dy], i) => {
        this.pads.push({ id: `b${side}-${i}`, x: hq.x + dx, y: hq.y + dy, side, label: 'base', buildingId: null });
      });
    }
    this.pads.push({ id: 'f-n', x: 40, y: 18, side: -1, label: 'north', buildingId: null });
    this.pads.push({ id: 'f-s', x: 50, y: 42, side: -1, label: 'south', buildingId: null });
    this.pads.push({ id: 'f-c', x: 44, y: 30, side: -1, label: 'forward', buildingId: null });
    for (const p of this.pads) clearArea(p.x, p.y, 2);

    this.recomputeClearance();
    this.ensureCorridors();
    this.recomputeClearance();
  }

  /** multi-source BFS distance from forest/rock */
  recomputeClearance() {
    const dist = this.clearance; dist.fill(255);
    const q: number[] = [];
    for (let i = 0; i < dist.length; i++) {
      const t = this.terrain[i];
      if (t === T_FOREST || t === T_ROCK) { dist[i] = 0; q.push(i); }
    }
    let head = 0;
    while (head < q.length) {
      const i = q[head++]; const x = i % MAP_W, y = (i / MAP_W) | 0;
      const nd = dist[i] + 1;
      if (nd > 8) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (!inBounds(nx, ny)) continue;
        const ni = idx(nx, ny);
        if (dist[ni] > nd) { dist[ni] = nd; q.push(ni); }
      }
    }
  }

  /** BFS reachability requiring corridor width >= 6 (clearance >= 3) */
  private wideReachable(a: Vec, b: Vec): boolean {
    const seen = new Uint8Array(MAP_W * MAP_H);
    const ok = (x: number, y: number) => inBounds(x, y) && this.terrain[idx(x, y)] !== T_FOREST && this.terrain[idx(x, y)] !== T_ROCK && this.clearance[idx(x, y)] >= 3;
    const q = [idx(a.x, a.y)]; seen[q[0]] = 1;
    let head = 0;
    while (head < q.length) {
      const i = q[head++]; const x = i % MAP_W, y = (i / MAP_W) | 0;
      if (Math.abs(x - b.x) <= 3 && Math.abs(y - b.y) <= 3) return true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (!ok(nx, ny)) continue;
        const ni = idx(nx, ny);
        if (!seen[ni]) { seen[ni] = 1; q.push(ni); }
      }
    }
    return false;
  }

  private carve(a: Vec, b: Vec) {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
    for (let s = 0; s <= steps; s++) {
      const x = Math.round(a.x + (b.x - a.x) * s / steps);
      const y = Math.round(a.y + (b.y - a.y) * s / steps);
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        if (!inBounds(x + dx, y + dy)) continue;
        const i = idx(x + dx, y + dy);
        if (this.terrain[i] === T_FOREST || this.terrain[i] === T_ROCK) this.terrain[i] = T_FLAT;
      }
    }
  }

  private ensureCorridors() {
    // main corridor first; then only carve from the nearest HQ when a target is unreachable from both
    if (!this.wideReachable(this.hq[0], this.hq[1])) { this.carve(this.hq[0], this.hq[1]); this.recomputeClearance(); }
    const targets: Vec[] = [...this.deposits.map(d => ({ x: d.x, y: d.y })), ...this.pads.filter(p => p.side === -1).map(p => ({ x: p.x, y: p.y }))];
    for (const t of targets) {
      if (this.wideReachable(this.hq[0], t) || this.wideReachable(this.hq[1], t)) continue;
      const near = Math.hypot(t.x - this.hq[0].x, t.y - this.hq[0].y) < Math.hypot(t.x - this.hq[1].x, t.y - this.hq[1].y) ? this.hq[0] : this.hq[1];
      this.carve(near, t);
      this.recomputeClearance();
    }
  }

  setBlocked(x: number, y: number, v: number) {
    if (!inBounds(x, y)) return;
    this.blocked[idx(x, y)] = v;
    this.version++;
    this.flowCache.clear();
  }

  /** straight movement possible (terrain + dynamic blocks), sampled */
  lineClear(x0: number, y0: number, x1: number, y1: number): boolean {
    const d = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.ceil(d * 2);
    for (let s = 0; s <= steps; s++) {
      const x = Math.round(x0 + (x1 - x0) * s / steps);
      const y = Math.round(y0 + (y1 - y0) * s / steps);
      if (!this.passable(x, y)) return false;
    }
    return true;
  }

  /** line of sight: forest blocks, rocks do not (brief 11) */
  losClear(x0: number, y0: number, x1: number, y1: number): boolean {
    const d = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.ceil(d * 2);
    for (let s = 1; s < steps; s++) {
      const x = Math.round(x0 + (x1 - x0) * s / steps);
      const y = Math.round(y0 + (y1 - y0) * s / steps);
      if (inBounds(x, y) && this.terrain[idx(x, y)] === T_FOREST) return false;
    }
    return true;
  }

  /** Dijkstra flow field toward a target cell; returns dist array (Int32, max = unreachable) */
  flowTo(tx: number, ty: number, heavy: boolean): Int32Array {
    const key = `${tx},${ty},${heavy ? 1 : 0},${this.version}`;
    const cached = this.flowCache.get(key);
    if (cached) return cached;
    const dist = new Int32Array(MAP_W * MAP_H).fill(0x3fffffff);
    // simple bucket queue (costs are small integers: 10 flat, 20/25 swamp)
    const buckets: number[][] = [];
    const push = (i: number, d: number) => { (buckets[d] ??= []).push(i); };
    const start = idx(tx, ty);
    dist[start] = 0; push(start, 0);
    let cur = 0;
    const cellCost = (x: number, y: number): number => {
      if (!this.passable(x, y)) return -1;
      let c = this.terrain[idx(x, y)] === T_SWAMP ? (heavy ? 25 : 20) : 10;
      if (heavy && this.clearance[idx(x, y)] < 1) c += 30;
      return c;
    };
    while (cur < buckets.length) {
      const bucket = buckets[cur];
      if (!bucket || bucket.length === 0) { cur++; continue; }
      const i = bucket.pop()!;
      if (dist[i] !== cur) continue;
      const x = i % MAP_W, y = (i / MAP_W) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        const cc = cellCost(nx, ny);
        if (cc < 0) continue;
        if (dx && dy && (!this.passable(x + dx, y) || !this.passable(x, y + dy))) continue;
        const ni = idx(nx, ny);
        const nd = cur + cc * (dx && dy ? 14 : 10) / 10;
        if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd); }
      }
    }
    if (this.flowCache.size > 40) this.flowCache.clear();
    this.flowCache.set(key, dist);
    return dist;
  }

  /** A* path; returns list of waypoints (cell centers) or null */
  findPath(sx: number, sy: number, tx: number, ty: number, heavy: boolean): Vec[] | null {
    sx = Math.round(sx); sy = Math.round(sy); tx = Math.round(tx); ty = Math.round(ty);
    if (!inBounds(tx, ty)) return null;
    // target may be blocked (building/deposit): aim at nearest passable neighbor
    if (!this.passable(tx, ty)) {
      let best: Vec | null = null, bd = 1e9;
      for (let r = 1; r <= 5 && !best; r++)
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          const nx = tx + dx, ny = ty + dy;
          if (this.passable(nx, ny)) {
            const d = Math.hypot(nx - sx, ny - sy);
            if (d < bd) { bd = d; best = { x: nx, y: ny }; }
          }
        }
      if (!best) return null;
      tx = best.x; ty = best.y;
    }
    const N = MAP_W * MAP_H;
    const g = new Float64Array(N).fill(Infinity);
    const from = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const start = idx(sx, sy), goal = idx(tx, ty);
    const h = (i: number) => {
      const x = i % MAP_W, y = (i / MAP_W) | 0;
      const dx = Math.abs(x - tx), dy = Math.abs(y - ty);
      return (dx + dy) + (1.414 - 2) * Math.min(dx, dy);
    };
    // binary heap
    const heap: number[] = []; const f = new Float64Array(N).fill(Infinity);
    const pushH = (i: number) => {
      heap.push(i);
      let c = heap.length - 1;
      while (c > 0) { const p = (c - 1) >> 1; if (f[heap[p]] <= f[heap[c]]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; }
    };
    const popH = (): number => {
      const top = heap[0]; const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last; let p = 0;
        for (;;) {
          const l = p * 2 + 1, r = l + 1; let m = p;
          if (l < heap.length && f[heap[l]] < f[heap[m]]) m = l;
          if (r < heap.length && f[heap[r]] < f[heap[m]]) m = r;
          if (m === p) break; [heap[p], heap[m]] = [heap[m], heap[p]]; p = m;
        }
      }
      return top;
    };
    g[start] = 0; f[start] = h(start); pushH(start);
    let iter = 0;
    while (heap.length && iter++ < 9000) {
      const i = popH();
      if (i === goal) {
        const path: Vec[] = [];
        let c = goal;
        while (c !== -1 && c !== start) { path.push({ x: c % MAP_W, y: (c / MAP_W) | 0 }); c = from[c]; }
        path.reverse();
        return path;
      }
      if (closed[i]) continue;
      closed[i] = 1;
      const x = i % MAP_W, y = (i / MAP_W) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (!this.passable(nx, ny)) continue;
        if (dx && dy && (!this.passable(x + dx, y) || !this.passable(x, y + dy))) continue;
        const ni = idx(nx, ny);
        if (closed[ni]) continue;
        let cost = this.terrain[ni] === T_SWAMP ? (heavy ? 2.5 : 2) : 1;
        if (heavy && this.clearance[ni] < 1) cost += 3;
        const ng = g[i] + cost * (dx && dy ? 1.414 : 1);
        if (ng < g[ni]) { g[ni] = ng; from[ni] = i; f[ni] = ng + h(ni); pushH(ni); }
      }
    }
    return null;
  }
}
