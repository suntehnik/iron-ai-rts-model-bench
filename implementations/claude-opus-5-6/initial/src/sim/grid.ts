/** Сетка карты 100×60, расстояния до препятствий, видимость, поля потоков и A*. */
export const W = 100, H = 60, N = W * H;
export const PLAIN = 0, FOREST = 1, ROCK = 2, SWAMP = 3;
export const cellOf = (x: number, y: number): number => {
  const cx = x < 0 ? 0 : x >= W ? W - 1 : x | 0, cy = y < 0 ? 0 : y >= H ? H - 1 : y | 0;
  return cy * W + cx;
};
export interface Pt { x: number; y: number }

class Heap {
  keys = new Float64Array(N * 9); vals = new Int32Array(N * 9); n = 0;
  push(k: number, v: number): void {
    let i = this.n++;
    const K = this.keys, V = this.vals;
    while (i > 0) { const p = (i - 1) >> 1; if (K[p]! <= k) break; K[i] = K[p]!; V[i] = V[p]!; i = p; }
    K[i] = k; V[i] = v;
  }
  pop(): number {
    const K = this.keys, V = this.vals, top = V[0]!, k = K[--this.n]!, v = V[this.n]!, n = this.n;
    let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && K[c + 1]! < K[c]!) c++; if (K[c]! >= k) break; K[i] = K[c]!; V[i] = V[c]!; i = c; }
    K[i] = k; V[i] = v;
    return top;
  }
}
const heap = new Heap();
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1];

export class Grid {
  type: Uint8Array;
  clear = new Float32Array(N);        // расстояние от центра клетки до края ближайшего препятствия
  hasForest = false; hasObstacles = false; hasSwamp = false;
  private flows = new Map<string, Float32Array>();
  private g = new Float32Array(N); private from = new Int32Array(N); private stamp = new Uint32Array(N); private closed = new Uint32Array(N); private gen = 0;
  flowBuilds = 0; astarRuns = 0;

  constructor(type?: Uint8Array) { this.type = type ?? new Uint8Array(N); this.refresh(); }

  blocked(c: number): boolean { const t = this.type[c]!; return t === FOREST || t === ROCK; }

  refresh(): void {
    this.flows.clear();
    this.hasForest = this.type.includes(FOREST); this.hasSwamp = this.type.includes(SWAMP);
    this.hasObstacles = this.hasForest || this.type.includes(ROCK);
    // Точное евклидово преобразование расстояний (Felzenszwalb) по клеткам, край карты — тоже препятствие.
    const INF = 1e9, f = new Float64Array(N);
    for (let i = 0; i < N; i++) f[i] = this.blocked(i) ? 0 : INF;
    const pass = (n: number, get: (q: number) => number, set: (q: number, v: number) => void): void => {
      const v = new Int32Array(n), z = new Float64Array(n + 1), src = new Float64Array(n);
      for (let q = 0; q < n; q++) src[q] = get(q);
      let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < n; q++) {
        let s = (src[q]! + q * q - src[v[k]!]! - v[k]! * v[k]!) / (2 * q - 2 * v[k]!);
        while (s <= z[k]!) { k--; s = (src[q]! + q * q - src[v[k]!]! - v[k]! * v[k]!) / (2 * q - 2 * v[k]!); }
        v[++k] = q; z[k] = s; z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < n; q++) { while (z[k + 1]! < q) k++; set(q, (q - v[k]!) ** 2 + src[v[k]!]!); }
    };
    for (let x = 0; x < W; x++) pass(H, (q) => f[q * W + x]!, (q, v) => { f[q * W + x] = v; });
    for (let y = 0; y < H; y++) pass(W, (q) => f[y * W + q]!, (q, v) => { f[y * W + q] = v; });
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const border = Math.min(x + 0.5, y + 0.5, W - x - 0.5, H - y - 0.5) + 0.6;
      const i = y * W + x;
      this.clear[i] = this.blocked(i) ? 0 : Math.min(border, Math.max(0.01, Math.sqrt(f[i]!) - 0.5));
    }
  }

  /** Билинейно сглаженный зазор: машины скользят вдоль опушки, а не цепляются за углы клеток. */
  clearAt(x: number, y: number): number {
    if (x < 0.1 || y < 0.1 || x > W - 0.1 || y > H - 0.1) return 0;
    const c = cellOf(x, y);
    if (this.blocked(c)) return 0;
    const fx = Math.max(0, Math.min(W - 1.001, x - 0.5)), fy = Math.max(0, Math.min(H - 1.001, y - 0.5));
    const ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy, i = iy * W + ix, k = this.clear;
    return (k[i]! * (1 - tx) + k[i + 1]! * tx) * (1 - ty) + (k[i + W]! * (1 - tx) + k[i + W + 1]! * tx) * ty;
  }

  /** Прямая дорога свободна для машины радиуса r и не задевает топь. */
  straight(x0: number, y0: number, x1: number, y1: number, r: number, swampOk = false): boolean {
    if (!this.hasObstacles && (swampOk || !this.hasSwamp)) return true;
    const d = Math.hypot(x1 - x0, y1 - y0), n = Math.ceil(d / 0.6);
    for (let i = 1; i <= n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
      if (this.clearAt(x, y) < r) return false;
      if (!swampOk && this.type[cellOf(x, y)] === SWAMP) return false;
    }
    return true;
  }

  /** Линия видимости: её перекрывает только лес. */
  los(x0: number, y0: number, x1: number, y1: number): boolean {
    if (!this.hasForest) return true;
    let cx = x0 | 0, cy = y0 | 0;
    const ex = x1 | 0, ey = y1 | 0, dx = x1 - x0, dy = y1 - y0;
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
    const tdx = dx ? Math.abs(1 / dx) : 1e9, tdy = dy ? Math.abs(1 / dy) : 1e9;
    let tx = dx ? (dx > 0 ? cx + 1 - x0 : x0 - cx) * tdx : 1e9, ty = dy ? (dy > 0 ? cy + 1 - y0 : y0 - cy) * tdy : 1e9;
    for (let i = 0; i < 200; i++) {
      if (cx === ex && cy === ey) return true;
      if (tx < ty) { tx += tdx; cx += sx; } else { ty += tdy; cy += sy; }
      if (cx < 0 || cy < 0 || cx >= W || cy >= H) return true;
      if (cx === ex && cy === ey) return true;
      if (this.type[cy * W + cx] === FOREST) return false;
    }
    return true;
  }

  /** Отмечает клетки, видимые из точки. Лучи по окружности, лес гасит луч (сама опушка видна). */
  reveal(out: Uint8Array, x: number, y: number, r: number): void {
    const t = this.type;
    if (!this.hasForest) {
      const r2 = r * r, y0 = Math.max(0, Math.ceil(y - r - 0.5)), y1 = Math.min(H - 1, Math.floor(y + r - 0.5));
      for (let cy = y0; cy <= y1; cy++) {
        const dy = cy + 0.5 - y, h = Math.sqrt(Math.max(0, r2 - dy * dy));
        out.fill(1, cy * W + Math.max(0, Math.ceil(x - h - 0.5)), cy * W + Math.min(W - 1, Math.floor(x + h - 0.5)) + 1);
      }
      return;
    }
    const n = Math.ceil(r * 7.5);
    for (let a = 0; a < n; a++) {
      const an = (a / n) * Math.PI * 2, dx = Math.cos(an) * 0.8, dy = Math.sin(an) * 0.8;
      let px = x, py = y;
      for (let d = 0; d < r; d += 0.8) {
        if (px < 0 || py < 0 || px >= W || py >= H) break;
        const c = (py | 0) * W + (px | 0);
        out[c] = 1;
        if (t[c] === FOREST && d > 1) break;
        px += dx; py += dy;
      }
    }
  }

  nearestFree(x: number, y: number, r: number): Pt {
    if (this.clearAt(x, y) >= r) return { x, y };
    let best = { x, y }, bd = 1e9;
    const cx = x | 0, cy = y | 0;
    for (let R = 1; R < 30; R++) {
      for (let yy = cy - R; yy <= cy + R; yy++) for (let xx = cx - R; xx <= cx + R; xx++) {
        if (Math.max(Math.abs(xx - cx), Math.abs(yy - cy)) !== R || xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        if (this.clear[yy * W + xx]! < r) continue;
        const d = Math.hypot(xx + 0.5 - x, yy + 0.5 - y);
        if (d < bd) { bd = d; best = { x: xx + 0.5, y: yy + 0.5 }; }
      }
      if (bd < 1e9) return best;
    }
    return best;
  }

  private stepCost(c: number, heavy: boolean): number { return this.type[c] === SWAMP ? (heavy ? 2.5 : 2) : 1; }

  /** Поле потоков к общей цели: стоимость пути из каждой клетки. Кэшируется на весь матч. */
  flow(gx: number, gy: number, r: number): Float32Array {
    const heavy = r > 1.3, key = `${gx | 0},${gy | 0},${r > 1.3 ? 2 : r > 0.9 ? 1 : 0}`;
    const hit = this.flows.get(key);
    if (hit) return hit;
    this.flowBuilds++;
    const need = r > 1.3 ? 1.5 : r > 0.9 ? 1.1 : 0.8;
    const dist = new Float32Array(N).fill(Infinity), p = this.nearestFree(gx, gy, need), s = cellOf(p.x, p.y);
    dist[s] = 0; heap.n = 0; heap.push(0, s);
    const done = new Uint8Array(N);
    while (heap.n) {
      const c = heap.pop();
      if (done[c]) continue;
      done[c] = 1;
      const x = c % W, y = (c / W) | 0, d = dist[c]!, sc = this.stepCost(c, heavy);
      for (let k = 0; k < 8; k++) {
        const nx = x + DX[k]!, ny = y + DY[k]!;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const n = ny * W + nx, cl = this.clear[n]!;
        if (done[n] || cl < need) continue;
        const nd = d + (k < 4 ? 1 : 1.4142) * (sc + this.stepCost(n, heavy)) * 0.5 * (cl < need + 1 ? 1.25 : 1);
        if (nd < dist[n]!) { dist[n] = nd; heap.push(nd, n); }
      }
    }
    if (this.flows.size > 160) this.flows.delete(this.flows.keys().next().value!);
    this.flows.set(key, dist);
    return dist;
  }

  /** Следующая точка вдоль поля потоков: идём по спуску и берём самую дальнюю точку на прямой видимости. */
  flowNext(dist: Float32Array, x: number, y: number, r: number): Pt | null {
    let c = cellOf(x, y);
    if (!Number.isFinite(dist[c]!)) {
      const p = this.nearestFree(x, y, r + 0.05);
      c = cellOf(p.x, p.y);
      if (!Number.isFinite(dist[c]!)) return null;
      if (Math.hypot(p.x - x, p.y - y) > 0.4) return p;
    }
    const inSwamp = this.type[c] === SWAMP;
    let best: Pt | null = null;
    for (let i = 0; i < 12; i++) {
      const cx = c % W, cy = (c / W) | 0;
      let bn = -1, bd = dist[c]!;
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k]!, ny = cy + DY[k]!;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const d = dist[ny * W + nx]!;
        if (d < bd) { bd = d; bn = ny * W + nx; }
      }
      if (bn < 0) break;
      c = bn;
      const p = { x: (c % W) + 0.5, y: ((c / W) | 0) + 0.5 };
      if (!best || this.straight(x, y, p.x, p.y, r * 0.95, inSwamp || this.type[c] === SWAMP)) best = p; else break;
    }
    return best;
  }

  /** A* к индивидуальной цели с учётом топи и ширины машины; путь спрямляется. */
  astar(x0: number, y0: number, x1: number, y1: number, r: number): Pt[] | null {
    this.astarRuns++;
    const need = Math.max(0.5, r), heavy = r > 1.3;
    const a = this.nearestFree(x0, y0, need), b = this.nearestFree(x1, y1, need);
    const s = cellOf(a.x, a.y), t = cellOf(b.x, b.y), tx = t % W, ty = (t / W) | 0, gen = ++this.gen;
    const g = this.g, from = this.from, stamp = this.stamp, closed = this.closed;
    heap.n = 0; g[s] = 0; from[s] = -1; stamp[s] = gen;
    heap.push(0, s);
    let ok = false;
    while (heap.n) {
      const c = heap.pop();
      if (closed[c] === gen) continue;
      closed[c] = gen;
      if (c === t) { ok = true; break; }
      const x = c % W, y = (c / W) | 0;
      for (let k = 0; k < 8; k++) {
        const nx = x + DX[k]!, ny = y + DY[k]!;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const n = ny * W + nx, cl = this.clear[n]!;
        if (closed[n] === gen || cl < need) continue;
        const ng = g[c]! + (k < 4 ? 1 : 1.4142) * this.stepCost(n, heavy) * (cl < need + 1 ? 1.25 : 1);
        if (stamp[n] !== gen || ng < g[n]!) {
          stamp[n] = gen; g[n] = ng; from[n] = c;
          const dx = Math.abs(nx - tx), dy = Math.abs(ny - ty);
          heap.push(ng + Math.max(dx, dy) + 0.4142 * Math.min(dx, dy), n);
        }
      }
    }
    if (!ok) return null;
    const cells: Pt[] = [];
    for (let c = t; c !== -1; c = from[c]!) cells.push({ x: (c % W) + 0.5, y: ((c / W) | 0) + 0.5 });
    cells.reverse();
    cells[cells.length - 1] = b;
    const out: Pt[] = [];
    let i = 0, px = x0, py = y0;
    while (i < cells.length) {
      let j = i;
      const swampAll = (k: number): boolean => this.type[cellOf(cells[k]!.x, cells[k]!.y)] === SWAMP;
      for (let k = Math.min(cells.length - 1, i + 24); k > i; k--) if (this.straight(px, py, cells[k]!.x, cells[k]!.y, need, swampAll(k))) { j = k; break; }
      out.push(cells[j]!); px = cells[j]!.x; py = cells[j]!.y; i = j + 1;
    }
    return out;
  }
}
