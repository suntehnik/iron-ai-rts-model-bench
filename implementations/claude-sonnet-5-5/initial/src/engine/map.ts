/**
 * Карта 100×60 клеток (1 клетка = 1 игровая единица): типы местности, расстояние до ближайшего препятствия,
 * линия видимости, A* и поля потоков, генератор по seed.
 */
import { Rng, hashString } from './rng.ts';
import type { ChassisId } from './catalog.ts';

export const MAP_W = 100;
export const MAP_H = 60;
export const GROUND = 0, FOREST = 1, ROCK = 2, SWAMP = 3;
export type Terrain = 0 | 1 | 2 | 3;

export interface Deposit {
  id: number;
  kind: 'metal' | 'crystal';
  x: number;
  y: number;
  amount: number;
  forward: boolean; // спорное/дальнее месторождение
  region: 'base0' | 'base1' | 'north' | 'south' | 'center';
  workers: number; // занятость слотов
}
export interface Pad {
  id: number;
  x: number;
  y: number;
  zone: 'base' | 'forward';
  owner: -1 | 0 | 1; // -1 — общая
  region: 'north' | 'south' | 'center';
  building: number | null; // id здания/каркаса
}
export interface MapProfile {
  level: number;
  name: string;
  forest: 'none' | 'edges' | 'corridors' | 'dense' | 'sparse';
  swamp: boolean;
  rocks: boolean;
  crystals: boolean;
  wall: 'none' | 'gate' | 'solid_gate_narrow';
  asym: number; // 0 — зеркальная, 1 — сильно в пользу противника
  seed: number;
}
export const FLAT_PROFILE: MapProfile = { level: 0, name: 'arena', forest: 'none', swamp: false, rocks: false, crystals: false, wall: 'none', asym: 0, seed: 1 };

/** Минимальное расстояние до препятствия, при котором класс шасси проходит. */
export const CLEAR_NEED: Record<ChassisId | 'worker', number> = { light: 1.2, worker: 1.2, medium: 1.8, heavy: 2.4 };
export type NavClass = ChassisId | 'worker';

export class GameMap {
  w = MAP_W;
  h = MAP_H;
  terrain = new Uint8Array(MAP_W * MAP_H);
  clear = new Float32Array(MAP_W * MAP_H);
  blocked = new Uint8Array(MAP_W * MAP_H); // здания
  deposits: Deposit[] = [];
  pads: Pad[] = [];
  hq: { x: number; y: number }[] = [{ x: 12, y: 30 }, { x: 87, y: 29 }];
  profile: MapProfile = FLAT_PROFILE;
  hasForest = false;
  blockVersion = 0;
  private fields = new Map<string, { ver: number; dist: Float32Array }>();

  idx(x: number, y: number): number {
    return y * this.w + x;
  }
  inb(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }
  tAt(x: number, y: number): number {
    const cx = Math.floor(x), cy = Math.floor(y);
    if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) return ROCK;
    return this.terrain[cy * this.w + cx];
  }
  isObstacle(t: number): boolean {
    return t === FOREST || t === ROCK;
  }
  /** Клетка проходима физически (для движения), без учёта класса. */
  walkable(x: number, y: number): boolean {
    const cx = Math.floor(x), cy = Math.floor(y);
    if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) return false;
    const i = cy * this.w + cx;
    const t = this.terrain[i];
    return t !== FOREST && t !== ROCK && !this.blocked[i];
  }
  passable(cls: NavClass, cx: number, cy: number): boolean {
    if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) return false;
    const i = cy * this.w + cx;
    const t = this.terrain[i];
    if (t === FOREST || t === ROCK || this.blocked[i]) return false;
    return this.clear[i] >= CLEAR_NEED[cls];
  }
  moveCost(cls: NavClass, cx: number, cy: number): number {
    return this.terrain[cy * this.w + cx] === SWAMP ? (cls === 'heavy' ? 2.5 : 2) : 1;
  }

  computeClearance(): void {
    const w = this.w, h = this.h, d = this.clear, INF = 1e6;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const t = this.terrain[y * w + x];
        d[y * w + x] = t === FOREST || t === ROCK ? 0 : INF;
      }
    const S2 = Math.SQRT2;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let v = d[i];
        v = Math.min(v, x === 0 ? 1 : d[i - 1] + 1, y === 0 ? 1 : d[i - w] + 1);
        v = Math.min(v, x === 0 || y === 0 ? 1 : d[i - w - 1] + S2, x === w - 1 || y === 0 ? 1 : d[i - w + 1] + S2);
        d[i] = v;
      }
    for (let y = h - 1; y >= 0; y--)
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x;
        let v = d[i];
        v = Math.min(v, x === w - 1 ? 1 : d[i + 1] + 1, y === h - 1 ? 1 : d[i + w] + 1);
        v = Math.min(v, x === w - 1 || y === h - 1 ? 1 : d[i + w + 1] + S2, x === 0 || y === h - 1 ? 1 : d[i + w - 1] + S2);
        d[i] = v;
      }
    this.hasForest = this.terrain.some((t) => t === FOREST);
    this.fields.clear();
    this.blockVersion++;
  }

  setBlocked(cx: number, cy: number, fp: number, v: number): void {
    const x0 = Math.round(cx - fp / 2), y0 = Math.round(cy - fp / 2);
    for (let y = y0; y < y0 + fp; y++) for (let x = x0; x < x0 + fp; x++) if (this.inb(x, y)) this.blocked[this.idx(x, y)] = v;
    this.blockVersion++;
  }

  /** Прямая линия проходима для класса (шаг 0.5). */
  lineClear(cls: NavClass, x0: number, y0: number, x1: number, y1: number): boolean {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
    const n = Math.max(1, Math.ceil(len / 0.5));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      if (!this.passable(cls, Math.floor(x0 + dx * t), Math.floor(y0 + dy * t))) return false;
    }
    return true;
  }
  /** Линия прямой видимости: лес перекрывает, скалы/топь/здания нет. */
  los(x0: number, y0: number, x1: number, y1: number): boolean {
    if (!this.hasForest) return true;
    let cx = Math.floor(x0), cy = Math.floor(y0);
    const ex = Math.floor(x1), ey = Math.floor(y1);
    const dx = Math.abs(ex - cx), dy = Math.abs(ey - cy);
    const sx = cx < ex ? 1 : -1, sy = cy < ey ? 1 : -1;
    let err = dx - dy;
    while (cx !== ex || cy !== ey) {
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; cx += sx; }
      if (e2 < dx) { err += dx; cy += sy; }
      if ((cx !== ex || cy !== ey) && this.terrain[cy * this.w + cx] === FOREST) return false;
    }
    return true;
  }

  /** Ближайшая проходимая клетка для класса (спираль). */
  nearestPassable(cls: NavClass, x: number, y: number, maxR = 12): [number, number] | null {
    const cx = Math.floor(x), cy = Math.floor(y);
    if (this.passable(cls, cx, cy)) return [cx, cy];
    // берём ближайшую по евклидову расстоянию клетку (первое найденное кольцо + следующее), а не первую в порядке обхода:
    // иначе цель оказывается в углу и результат зависит от стороны карты
    let best: [number, number] | null = null, bd = Infinity;
    for (let r = 1; r <= maxR; r++) {
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (!this.passable(cls, cx + dx, cy + dy)) continue;
          const d = Math.hypot(cx + dx + 0.5 - x, cy + dy + 0.5 - y);
          if (d < bd - 1e-9) { bd = d; best = [cx + dx, cy + dy]; }
        }
      if (best && r >= Math.ceil(bd)) return best;
    }
    return best;
  }

  /** A*: путь с учётом топи и класса шасси. Возвращает путь центров клеток или null. */
  findPath(cls: NavClass, sx: number, sy: number, tx: number, ty: number, maxNodes = 9000): [number, number][] | null {
    const s = this.nearestPassable(cls, sx, sy, 4) ?? this.nearestPassable('light', sx, sy, 6);
    const g = this.nearestPassable(cls, tx, ty, 10);
    if (!s || !g) return null;
    const w = this.w, N = w * this.h;
    const gS = new Float32Array(N).fill(Infinity), parent = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const heap = new MinHeap();
    const si = s[1] * w + s[0], gi = g[1] * w + g[0];
    gS[si] = 0;
    heap.push(si, octile(s[0], s[1], g[0], g[1]));
    let nodes = 0;
    const loose = !this.passable(cls, s[0], s[1]); // стартовая клетка может быть «узкой» — разрешаем выйти
    while (heap.size) {
      const cur = heap.pop();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === gi) break;
      if (++nodes > maxNodes) return null;
      const cx = cur % w, cy = (cur - cx) / w;
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], ny = cy + DY[k];
        if (nx < 0 || ny < 0 || nx >= w || ny >= this.h) continue;
        const ni = ny * w + nx;
        if (closed[ni]) continue;
        const ok = this.passable(cls, nx, ny) || (loose && cur === si && this.walkable(nx, ny));
        if (!ok) continue;
        if (DX[k] !== 0 && DY[k] !== 0 && (!this.walkable(cx + DX[k], cy) || !this.walkable(cx, cy + DY[k]))) continue;
        const ng = gS[cur] + (DX[k] !== 0 && DY[k] !== 0 ? Math.SQRT2 : 1) * this.moveCost(cls, nx, ny);
        if (ng < gS[ni]) {
          gS[ni] = ng;
          parent[ni] = cur;
          heap.push(ni, ng + octile(nx, ny, g[0], g[1]));
        }
      }
    }
    if (!closed[gi]) return null;
    const raw: [number, number][] = [];
    for (let c = gi; c !== -1; c = parent[c]) raw.push([(c % w) + 0.5, Math.floor(c / w) + 0.5]);
    raw.reverse();
    // сглаживание: пропускаем промежуточные точки, пока прямая проходима
    const out: [number, number][] = [];
    let a = 0;
    while (a < raw.length - 1) {
      let b = raw.length - 1;
      while (b > a + 1 && !this.lineClear(cls, raw[a][0], raw[a][1], raw[b][0], raw[b][1])) b--;
      out.push(raw[b]);
      a = b;
    }
    return out;
  }

  /** Поле потока (Дейкстра от целевых клеток). Кэшируется до изменения застройки. */
  flowField(key: string, cls: NavClass, goals: [number, number][]): Float32Array {
    const fk = key + '|' + cls;
    const hit = this.fields.get(fk);
    if (hit && hit.ver === this.blockVersion) return hit.dist;
    const w = this.w, N = w * this.h, dist = new Float32Array(N).fill(Infinity);
    const heap = new MinHeap();
    for (const [gx, gy] of goals) {
      const p = this.nearestPassable(cls, gx, gy, 8);
      if (!p) continue;
      const i = p[1] * w + p[0];
      dist[i] = 0;
      heap.push(i, 0);
    }
    while (heap.size) {
      const cur = heap.pop();
      const cx = cur % w, cy = (cur - cx) / w;
      const dcur = dist[cur];
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], ny = cy + DY[k];
        if (!this.passable(cls, nx, ny)) continue;
        if (DX[k] !== 0 && DY[k] !== 0 && (!this.walkable(cx + DX[k], cy) || !this.walkable(cx, cy + DY[k]))) continue;
        const ni = ny * w + nx;
        const nd = dcur + (DX[k] !== 0 && DY[k] !== 0 ? Math.SQRT2 : 1) * this.moveCost(cls, nx, ny);
        if (nd < dist[ni]) {
          dist[ni] = nd;
          heap.push(ni, nd);
        }
      }
    }
    this.fields.set(fk, { ver: this.blockVersion, dist });
    return dist;
  }
  /** Направление шага по полю потока из точки (x,y); null, если поля нет. */
  flowStep(dist: Float32Array, x: number, y: number): [number, number] | null {
    const cx = Math.floor(x), cy = Math.floor(y), w = this.w;
    if (!this.inb(cx, cy)) return null;
    let best = dist[cy * w + cx], bk = -1;
    for (let k = 0; k < 8; k++) {
      const nx = cx + DX[k], ny = cy + DY[k];
      if (!this.inb(nx, ny)) continue;
      const v = dist[ny * w + nx];
      if (v < best - 1e-6) {
        if (DX[k] !== 0 && DY[k] !== 0 && (!this.walkable(cx + DX[k], cy) || !this.walkable(cx, cy + DY[k]))) continue;
        best = v;
        bk = k;
      }
    }
    if (bk < 0) return Number.isFinite(dist[cy * w + cx]) ? [0, 0] : null;
    return [cx + DX[bk] + 0.5, cy + DY[bk] + 0.5];
  }

  /** Проходы шириной ≥ minWidth между точками (проверка генератора). */
  connected(ax: number, ay: number, bx: number, by: number, minClear: number): boolean {
    const w = this.w, seen = new Uint8Array(w * this.h), q: number[] = [];
    const ok = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < this.h && this.clear[y * w + x] >= minClear && !this.isObstacle(this.terrain[y * w + x]);
    const s = this.nearestWith(ax, ay, minClear), g = this.nearestWith(bx, by, minClear);
    if (!s || !g) return false;
    q.push(s[1] * w + s[0]);
    seen[q[0]] = 1;
    for (let h = 0; h < q.length; h++) {
      const c = q[h], cx = c % w, cy = (c - cx) / w;
      if (cx === g[0] && cy === g[1]) return true;
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], ny = cy + DY[k];
        if (!ok(nx, ny)) continue;
        const ni = ny * w + nx;
        if (!seen[ni]) { seen[ni] = 1; q.push(ni); }
      }
    }
    return false;
  }
  private nearestWith(x: number, y: number, minClear: number): [number, number] | null {
    const cx = Math.floor(x), cy = Math.floor(y);
    for (let r = 0; r < 10; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const nx = cx + dx, ny = cy + dy;
          if (this.inb(nx, ny) && this.clear[this.idx(nx, ny)] >= minClear) return [nx, ny];
        }
    return null;
  }

  /** Строка-описание карты для контекста агентов (одна строка). */
  describe(lang: 'ru' | 'en' | 'it' = 'en'): string {
    const p = this.profile;
    const feats: string[] = [];
    const L = { ru: { forest: 'лес', swamp: 'топь', rocks: 'скалы', flat: 'ровная арена', wall: 'лесная стена с проходом', crystals: 'кристаллы в центре', asym: 'асимметрия' },
      en: { forest: 'forest', swamp: 'swamp', rocks: 'rocks', flat: 'flat arena', wall: 'forest wall with a gate', crystals: 'crystals in the centre', asym: 'asymmetric' },
      it: { forest: 'foresta', swamp: 'palude', rocks: 'rocce', flat: 'arena piatta', wall: 'muro di foresta con varco', crystals: 'cristalli al centro', asym: 'asimmetrica' } }[lang];
    if (p.forest !== 'none') feats.push(`${L.forest}(${p.forest})`);
    if (p.swamp) feats.push(L.swamp);
    if (p.rocks) feats.push(L.rocks);
    if (p.wall !== 'none') feats.push(L.wall);
    if (p.crystals) feats.push(L.crystals);
    if (p.asym > 0) feats.push(L.asym);
    return `${this.w}x${this.h}: ${feats.length ? feats.join(', ') : L.flat}`;
  }
}

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];
function octile(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx), dy = Math.abs(ay - by);
  return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy);
}

class MinHeap {
  items: number[] = [];
  keys: number[] = [];
  get size(): number {
    return this.items.length;
  }
  push(v: number, k: number): void {
    const it = this.items, ks = this.keys;
    let i = it.length;
    it.push(v);
    ks.push(k);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (ks[p] <= ks[i]) break;
      [it[p], it[i]] = [it[i], it[p]];
      [ks[p], ks[i]] = [ks[i], ks[p]];
      i = p;
    }
  }
  pop(): number {
    const it = this.items, ks = this.keys, top = it[0];
    const lv = it.pop()!, lk = ks.pop()!;
    if (it.length) {
      it[0] = lv;
      ks[0] = lk;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < it.length && ks[l] < ks[m]) m = l;
        if (r < it.length && ks[r] < ks[m]) m = r;
        if (m === i) break;
        [it[m], it[i]] = [it[i], it[m]];
        [ks[m], ks[i]] = [ks[i], ks[m]];
        i = m;
      }
    }
    return top;
  }
}

/* ───────── Генератор ───────── */
/** непрерывное зеркало (центральная симметрия) и зеркало индексов клеток */
const sym = (x: number, y: number): [number, number] => [MAP_W - x, MAP_H - y];
const symC = (x: number, y: number): [number, number] => [MAP_W - 1 - x, MAP_H - 1 - y];
/** привязка центра здания к сетке: нечётная сторона — центр клетки, чётная — узел сетки */
export function snapCenter(c: number, fp: number): number {
  return fp % 2 ? Math.floor(c) + 0.5 : Math.round(c);
}

function noise2(seed: number, x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const h = (a: number, b: number) => {
    let n = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 2246822519);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const sm = (t: number) => t * t * (3 - 2 * t);
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  const u = sm(xf), v = sm(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(seed: number, x: number, y: number): number {
  return noise2(seed, x / 7, y / 7) * 0.55 + noise2(seed + 11, x / 3.5, y / 3.5) * 0.3 + noise2(seed + 23, x / 1.8, y / 1.8) * 0.15;
}

export function generateMap(profile: MapProfile): GameMap {
  const m = new GameMap();
  m.profile = profile;
  const rng = new Rng(profile.seed * 7919 + profile.level * 131 + 17);
  const T = m.terrain;
  const set = (x: number, y: number, t: Terrain) => { if (m.inb(x, y)) T[m.idx(x, y)] = t; };
  const nseed = profile.seed * 31 + profile.level;

  // позиции: игрок слева, противник — центральная симметрия
  const hq0 = { x: 12.5, y: 30.5 };
  const [hx1, hy1] = sym(hq0.x, hq0.y);
  m.hq = [hq0, { x: hx1, y: hy1 }];

  const depDefs: { kind: 'metal' | 'crystal'; x: number; y: number; amount: number; forward: boolean; region: Deposit['region'] }[] = [
    { kind: 'metal', x: 24.5, y: 21.5, amount: 4500, forward: false, region: 'base0' },
    { kind: 'metal', x: 24.5, y: 39.5, amount: 4500, forward: false, region: 'base0' },
    { kind: 'metal', x: 50.5, y: 10.5, amount: 6000, forward: true, region: 'north' },
    { kind: 'metal', x: 49.5, y: 49.5, amount: 6000, forward: true, region: 'south' },
  ];
  for (const d of depDefs.slice(0, 2)) { const [sx, sy] = sym(d.x, d.y); depDefs.push({ ...d, x: sx, y: sy, region: 'base1' }); }
  if (profile.crystals) {
    depDefs.push({ kind: 'crystal', x: 46.5, y: 26.5, amount: 2500, forward: true, region: 'center' });
    depDefs.push({ kind: 'crystal', x: 53.5, y: 33.5, amount: 2500, forward: true, region: 'center' });
  }
  if (profile.asym > 0) {
    // асимметрия в пользу противника: спорные месторождения смещены к нему
    for (const d of depDefs) if (d.forward && d.kind === 'metal') d.x += Math.round(8 * profile.asym);
  }
  depDefs.forEach((d, i) => m.deposits.push({ id: i, ...d, workers: 0 }));

  const basePadOff: [number, number][] = [[-4, -10], [4, -10], [10, -5], [-4, 10], [4, 10], [10, 5], [-8, 0], [14, 0]];
  const padSpecs: { x: number; y: number; zone: Pad['zone']; owner: Pad['owner']; region: Pad['region'] }[] = [];
  const regionOf = (y: number): Pad['region'] => (y < 22 ? 'north' : y > 38 ? 'south' : 'center');
  for (const [ox, oy] of basePadOff) {
    padSpecs.push({ x: hq0.x + ox, y: hq0.y + oy, zone: 'base', owner: 0, region: regionOf(hq0.y + oy) });
    const [sx, sy] = sym(hq0.x + ox, hq0.y + oy);
    padSpecs.push({ x: sx, y: sy, zone: 'base', owner: 1, region: regionOf(sy) });
  }
  const fwd: [number, number][] = [[44.5, 15.5], [51.5, 22.5]];
  for (const [fx, fy] of fwd) {
    padSpecs.push({ x: fx, y: fy, zone: 'forward', owner: -1, region: regionOf(fy) });
    const [sx, sy] = sym(fx, fy);
    padSpecs.push({ x: sx, y: sy, zone: 'forward', owner: -1, region: regionOf(sy) });
  }
  padSpecs.forEach((p, i) => m.pads.push({ id: i, ...p, building: null }));

  // ── рельеф ──
  const mirrorSet = (x: number, y: number, t: Terrain) => { set(x, y, t); if (profile.asym === 0) { const [sx, sy] = symC(x, y); set(sx, sy, t); } };
  const f = profile.forest;
  const forestAt = (x: number, y: number): boolean => {
    const n = fbm(nseed, x, y);
    switch (f) {
      case 'edges': return (y < 9 || y > 50) && n > 0.5 + (y < 9 ? y : 59 - y) * 0.03 && x > 18 && x < 81 ? true : (y < 6 || y > 53) && n > 0.45;
      case 'corridors': {
        const band = (y >= 15 && y <= 21) || (y >= 38 && y <= 44);
        return band && x >= 34 && x <= 65 && n > 0.04 + Math.abs(x - 50) * 0.012;
      }
      case 'dense': return x > 28 && x < 71 && n > 0.52;
      case 'sparse': return n > 0.62;
      default: return false;
    }
  };
  if (f !== 'none') for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) if (forestAt(x, y)) mirrorSet(x, y, FOREST);
  if (profile.rocks) {
    for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
      const diag = Math.abs(((x * 0.5 + y) % 22) - 11);
      const n = fbm(nseed + 5, x * 1.3, y * 1.3);
      if (x > 30 && x < 70 && diag < 1.6 && n > 0.42) mirrorSet(x, y, ROCK);
      else if (n > 0.8 && x > 26 && x < 74) mirrorSet(x, y, ROCK);
    }
  }
  if (profile.swamp) {
    for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
      const dx = (x - 50) / 17, dy = (y - 30) / 12;
      const n = fbm(nseed + 9, x, y);
      if (dx * dx + dy * dy + (n - 0.5) * 0.8 < 1 && T[m.idx(x, y)] === GROUND) mirrorSet(x, y, SWAMP);
    }
  }
  if (profile.wall !== 'none') {
    // лесная стена перед базой противника с проходом
    const gateH = profile.wall === 'gate' ? 8 : 6;
    const gy = profile.wall === 'gate' ? 30 - gateH / 2 : 40;
    for (let y = 0; y < MAP_H; y++) for (let x = 64; x <= 69; x++) if (y < gy || y >= gy + gateH) set(x, y, FOREST);
  }
  if (profile.asym > 0) {
    // неудобная для игрока карта: лес вокруг базы игрока (выход на север и юг), топь на подходе
    for (let y = 0; y < MAP_H; y++) for (let x = 28; x < 38; x++) if (!(y >= 12 && y <= 20) && !(y >= 40 && y <= 47) && fbm(nseed + 3, x, y) > 0.3 && T[m.idx(x, y)] === GROUND) set(x, y, FOREST);
    for (let y = 22; y < 38; y++) for (let x = 36; x < 48; x++) if (T[m.idx(x, y)] === GROUND) set(x, y, SWAMP);
  }

  // ── защитные зоны: вокруг баз, месторождений и площадок рельеф расчищается ──
  const clearDisc = (cx: number, cy: number, r: number) => {
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) if (m.inb(x, y) && Math.hypot(x - cx, y - cy) <= r) T[m.idx(x, y)] = GROUND;
  };
  for (const h of m.hq) clearDisc(h.x, h.y, 13);
  for (const d of m.deposits) clearDisc(d.x, d.y, 5);
  for (const p of m.pads) clearDisc(p.x, p.y, 3.5);
  // стена: ворота должны остаться
  m.computeClearance();

  // ── связность: штабы и месторождения соединены проходом шириной ≥ 6 клеток (clear ≥ 3) ──
  const MIN_CLEAR = 3;
  const targets: [number, number][] = [[m.hq[1].x, m.hq[1].y], ...m.deposits.map((d) => [d.x, d.y] as [number, number])];
  for (let pass = 0; pass < 12; pass++) {
    const reach = reachable(m, m.hq[0].x, m.hq[0].y, MIN_CLEAR);
    const missing = targets.filter(([tx, ty]) => !reach[Math.floor(ty) * MAP_W + Math.floor(tx)]);
    if (!missing.length) break;
    carveFrom(m, reach, missing[0][0], missing[0][1], MIN_CLEAR);
    m.computeClearance();
  }
  m.computeClearance();
  return m;
}

function reachable(m: GameMap, x: number, y: number, minClear: number): Uint8Array {
  const w = m.w, seen = new Uint8Array(w * m.h), q: number[] = [];
  const s = m.nearestPassable('light', x, y, 6);
  if (!s) return seen;
  const ok = (cx: number, cy: number) => m.inb(cx, cy) && m.clear[cy * w + cx] >= minClear;
  // старт — ближайшая клетка нужной ширины
  let st: number | null = null;
  for (let r = 0; r < 8 && st === null; r++)
    for (let dy = -r; dy <= r && st === null; dy++)
      for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dy)) === r && ok(Math.floor(x) + dx, Math.floor(y) + dy)) { st = (Math.floor(y) + dy) * w + Math.floor(x) + dx; break; }
  if (st === null) return seen;
  q.push(st);
  seen[st] = 1;
  for (let h = 0; h < q.length; h++) {
    const c = q[h], cx = c % w, cy = (c - cx) / w;
    for (let k = 0; k < 8; k++) {
      const nx = cx + DX[k], ny = cy + DY[k];
      if (!ok(nx, ny)) continue;
      const ni = ny * w + nx;
      if (!seen[ni]) { seen[ni] = 1; q.push(ni); }
    }
  }
  return seen;
}

/** Прорубает коридор от уже достижимой области к цели, минимизируя число срубленных клеток (существующие проходы предпочтительны). */
function carveFrom(m: GameMap, reach: Uint8Array, tx: number, ty: number, halfWidth: number): void {
  const w = m.w, N = w * m.h, dist = new Float32Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
  const heap = new MinHeap();
  for (let i = 0; i < N; i++) if (reach[i]) { dist[i] = 0; heap.push(i, 0); }
  const goal = Math.floor(ty) * w + Math.floor(tx);
  while (heap.size) {
    const c = heap.pop();
    if (c === goal) break;
    const cx = c % w, cy = (c - cx) / w;
    for (let k = 0; k < 8; k++) {
      const nx = cx + DX[k], ny = cy + DY[k];
      if (!m.inb(nx, ny)) continue;
      const ni = ny * w + nx;
      const obs = m.isObstacle(m.terrain[ni]);
      const nd = dist[c] + (DX[k] && DY[k] ? Math.SQRT2 : 1) * (obs ? 8 : m.clear[ni] >= halfWidth ? 1 : 2);
      if (nd < dist[ni]) { dist[ni] = nd; prev[ni] = c; heap.push(ni, nd); }
    }
  }
  for (let c = goal; c !== -1 && !reach[c]; c = prev[c]) {
    const cx = c % w, cy = (c - cx) / w;
    for (let y = cy - halfWidth - 1; y <= cy + halfWidth + 1; y++)
      for (let x = cx - halfWidth - 1; x <= cx + halfWidth + 1; x++)
        if (m.inb(x, y) && Math.hypot(x - cx, y - cy) <= halfWidth + 0.8 && m.isObstacle(m.terrain[m.idx(x, y)])) m.terrain[m.idx(x, y)] = GROUND;
  }
}

export function mapChecksum(m: GameMap): number {
  return hashString(Array.from(m.terrain).join(''));
}
