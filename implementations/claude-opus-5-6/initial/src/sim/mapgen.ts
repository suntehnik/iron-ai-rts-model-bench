import { FOREST, Grid, H, N, PLAIN, ROCK, SWAMP, W, cellOf, type Pt } from './grid.ts';
import { Rng } from './rng.ts';

export type Layout = 'flat' | 'groves' | 'lanes' | 'swamp' | 'thicket' | 'gorge' | 'fortress' | 'last' | 'endless';
export interface DepositDef { x: number; y: number; kind: 'metal' | 'crystal'; home: -1 | 0 | 1; amount: number; tag: 'home' | 'north' | 'south' }
export interface Pad { x: number; y: number; side: -1 | 0 | 1; tag: 'base' | 'north' | 'south'; front: number; big: boolean }
export interface GameMap {
  seed: number; layout: Layout; grid: Grid; hq: [Pt, Pt]; rally: [Pt, Pt];
  factory: [Pt, Pt]; power: [Pt, Pt]; factory2: [Pt, Pt];
  deposits: DepositDef[]; pads: Pad[]; via: { north: Pt; south: Pt };
  carved: number; // сколько клеток пришлось прорубить ради проходимости
}

const HQ: Pt = { x: 13, y: 28 };
/** Площадки базы: front — насколько площадка выдвинута к фронту (туда ставятся турели). */
const BASE_PADS: [number, number, number, boolean][] = [
  [26, 21, 3, false], [29, 30, 4, false], [23, 47, 2, true], [24, 11, 2, true],
  [4.5, 19, 0, false], [5, 47, 0, false], [13.5, 52, 0, true], [4.5, 10, 0, false],
];

function noise(rng: Rng, scale: number): (x: number, y: number) => number {
  const n = 64, g = new Float32Array(n * n);
  for (let i = 0; i < g.length; i++) g[i] = rng.next();
  const at = (x: number, y: number): number => g[((y % n) + n) % n * n + (((x % n) + n) % n)]!;
  const one = (x: number, y: number): number => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    return (at(ix, iy) * (1 - u) + at(ix + 1, iy) * u) * (1 - v) + (at(ix, iy + 1) * (1 - u) + at(ix + 1, iy + 1) * u) * v;
  };
  return (x, y) => one(x / scale, y / scale) * 0.68 + one((x / scale) * 2.3 + 17, (y / scale) * 2.3 + 9) * 0.32;
}

export function generateMap(seed: number, layout: Layout, crystals: boolean): GameMap {
  const rng = new Rng(seed * 7919 + 13), t = new Uint8Array(N);
  const mir = (p: Pt): Pt => ({ x: W - p.x, y: p.y });
  const deposits: DepositDef[] = [];
  const home: Pt[] = [{ x: 13, y: 13 }, { x: 25.5, y: 38.5 }];
  for (const p of home) { deposits.push({ ...p, kind: 'metal', home: 0, amount: 5000, tag: 'home' }); deposits.push({ ...mir(p), kind: 'metal', home: 1, amount: 5000, tag: 'home' }); }
  deposits.push({ x: 50, y: 10, kind: 'metal', home: -1, amount: 11000, tag: 'north' }, { x: 50, y: 50, kind: 'metal', home: -1, amount: 11000, tag: 'south' });
  if (crystals) deposits.push({ x: 50, y: 23.5, kind: 'crystal', home: -1, amount: 1200, tag: 'north' }, { x: 50, y: 36.5, kind: 'crystal', home: -1, amount: 1200, tag: 'south' });
  const pads: Pad[] = [];
  for (const [x, y, front, big] of BASE_PADS) { pads.push({ x, y, front, big, side: 0, tag: 'base' }); pads.push({ x: W - x, y, front, big, side: 1, tag: 'base' }); }
  for (const [x, y, tag] of [[42.5, 14, 'north'], [57.5, 14, 'north'], [42.5, 46, 'south'], [57.5, 46, 'south']] as const) pads.push({ x, y, side: -1, tag, front: 5, big: false });

  const set = (x: number, y: number, v: number): void => { if (x >= 0 && y >= 0 && x < W && y < H) t[(y | 0) * W + (x | 0)] = v; };
  const both = (x: number, y: number, v: number, m = true): void => { set(x, y, v); if (m) set(W - 1 - (x | 0), y, v); };
  const blob = (cx: number, cy: number, rx: number, ry: number, v: number, m = true): void => {
    const nz = noise(rng, 4);
    for (let y = Math.floor(cy - ry - 2); y <= cy + ry + 2; y++) for (let x = Math.floor(cx - rx - 2); x <= cx + rx + 2; x++) {
      const d = Math.hypot((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry) + (nz(x, y) - 0.5) * 0.7;
      if (d < 1) both(x, y, v, m);
    }
  };
  /** Рваная полоса препятствий от точки к точке. */
  const wall = (pts: [number, number][], th: number, v: number, m = true): void => {
    const nz = noise(rng, 3);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i]!, [bx, by] = pts[i + 1]!, n = Math.ceil(Math.hypot(bx - ax, by - ay) * 2);
      for (let k = 0; k <= n; k++) {
        const x = ax + ((bx - ax) * k) / n, y = ay + ((by - ay) * k) / n, r = th * (0.65 + nz(x, y) * 0.8);
        for (let yy = Math.floor(y - r); yy <= y + r; yy++) for (let xx = Math.floor(x - r); xx <= x + r; xx++) if (Math.hypot(xx + 0.5 - x, yy + 0.5 - y) < r) both(xx, yy, v, m);
      }
    }
  };
  const scatter = (thr: number, scale: number, v: number, x0: number, x1: number, m = true): void => {
    const nz = noise(rng, scale);
    for (let y = 0; y < H; y++) for (let x = x0; x < x1; x++) if (nz(x, y) > thr && t[y * W + x] === PLAIN) both(x, y, v, m);
  };

  const j = (a: number): number => rng.range(-a, a);
  let symmetric = true;
  if (layout === 'groves') {
    blob(36 + j(2), 3.5, 7, 3.5, FOREST); blob(38 + j(2), 57, 8, 3.4, FOREST); blob(2, 57, 4, 3, FOREST); blob(48, 1, 6, 2, FOREST);
  } else if (layout === 'lanes') {
    wall([[34, 20 + j(1)], [42, 21 + j(1)], [50, 20.5]], 2.6, FOREST); wall([[34, 39 + j(1)], [42, 39 + j(1)], [50, 39.5]], 2.6, FOREST);
    blob(37, 2.5, 6, 2.6, FOREST); blob(37, 58, 6, 2.6, FOREST);
  } else if (layout === 'swamp') {
    blob(50, 30, 12, 8.5, SWAMP); blob(38, 21, 5, 3, SWAMP);
    blob(38 + j(1), 29, 3, 4.6, FOREST); blob(37, 3, 8, 3, FOREST); blob(39, 57.5, 7, 3, FOREST); blob(36, 41, 3.4, 2.6, FOREST);
  } else if (layout === 'thicket') {
    scatter(0.565, 6, FOREST, 27, 50); blob(50, 30, 4, 2.4, SWAMP);
  } else if (layout === 'gorge') {
    symmetric = false;
    wall([[35, 17 + j(1)], [46, 20]], 1.9, ROCK, false); wall([[54, 20], [65, 17 + j(1)]], 1.9, ROCK, false);
    wall([[35, 43], [46, 40 + j(1)]], 1.9, ROCK, false); wall([[54, 40], [65, 43 + j(1)]], 1.9, ROCK, false);
    wall([[69, -1], [70, 10], [68, 23]], 2.6, FOREST, false); wall([[68, 37], [70, 48], [69, 61]], 2.6, FOREST, false);
    blob(38, 57, 6, 3, FOREST, false); blob(38, 3, 6, 3, FOREST, false);
  } else if (layout === 'fortress') {
    symmetric = false;
    wall([[66, 6], [68, 14], [66, 24]], 2.8, FOREST, false); wall([[66, 36], [68, 46], [66, 54]], 2.8, FOREST, false);
    blob(50, 30, 5, 3.4, ROCK, false); blob(36, 20, 4, 3, FOREST, false); blob(37, 42, 4, 3, FOREST, false); blob(58, 30, 3, 6, SWAMP, false);
    blob(40, 3, 8, 3, ROCK, false); blob(40, 57, 8, 3, ROCK, false);
  } else if (layout === 'last') {
    // Асимметрия: игроку достаются топь и узкие выходы, противнику — каменный щит и сухая дорога.
    symmetric = false;
    blob(39, 30, 4.4, 6, SWAMP, false); blob(39, 11, 4, 2.6, SWAMP, false); blob(39, 49, 4, 2.4, SWAMP, false);
    wall([[33, 19], [40, 20], [44, 18]], 1.7, FOREST, false); wall([[33, 41], [40, 40], [44, 42]], 1.7, FOREST, false);
    wall([[64, 20], [70, 24]], 2, ROCK, false); wall([[64, 40], [70, 36]], 2, ROCK, false);
    blob(62, 4, 7, 3.6, FOREST, false); blob(62, 56, 7, 3.6, FOREST, false);
  } else if (layout === 'endless') {
    symmetric = false;
    const k = rng.int(0, 3);
    if (k === 0) { scatter(0.58, 6, FOREST, 28, 72, false); blob(rng.range(38, 60), 30, 8, 6, SWAMP, false); }
    else if (k === 1) { wall([[34, 20 + j(3)], [66, 20 + j(3)]], 2.4, FOREST, false); wall([[34, 40 + j(3)], [66, 40 + j(3)]], 2.4, ROCK, false); blob(rng.range(36, 48), 30, 7, 5, SWAMP, false); }
    else if (k === 2) { for (let i = 0; i < 9; i++) blob(rng.range(33, 67), rng.range(3, 57), rng.range(2.4, 5), rng.range(2, 4.6), rng.pick([FOREST, FOREST, ROCK, SWAMP]), false); }
    else { wall([[67, 2], [69, 24]], 2.6, FOREST, false); wall([[69, 37], [67, 58]], 2.6, FOREST, false); scatter(0.62, 5, ROCK, 32, 62, false); blob(rng.range(38, 48), rng.range(20, 40), 7, 7, SWAMP, false); }
  }

  // Заповедные зоны: базы, месторождения и площадки всегда открыты.
  const keep = (p: Pt, r: number): void => { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y) < r) t[y * W + x] = PLAIN; };
  const hq: [Pt, Pt] = [HQ, mir(HQ)];
  keep(hq[0], 11); keep(hq[1], 11);
  for (const s of [0, 1]) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const bx = s ? W - 1 - x : x;
    if (bx < 29 - Math.abs(y - 30) * 0.12 && t[y * W + x] !== PLAIN && !(bx < 6 && y > 54)) t[y * W + x] = PLAIN;
  }
  for (const d of deposits) keep(d, d.kind === 'crystal' ? 4.2 : 5);
  for (const p of pads) keep(p, 3.4);
  const rally: [Pt, Pt] = [{ x: 34, y: 30 }, { x: 66, y: 30 }];
  keep(rally[0], 3.6); keep(rally[1], 3.6);

  const grid = new Grid(t);
  let carved = 0;
  const goals = [hq[1], ...deposits];
  // Проверка связности проходом ≥ 6 клеток: центр прохода не ближе 2.5 к краю препятствия (2.5+1+2.5).
  for (let pass = 0; pass < goals.length * 2; pass++) {
    const seen = floodWide(grid, hq[0]);
    const bad = goals.find((g) => !nearSeen(seen, g));
    if (!bad) break;
    const path = carvePath(grid, hq[0], bad);
    for (const c of path) {
      const px = (c % W) + 0.5, py = ((c / W) | 0) + 0.5;
      for (let y = Math.floor(py - 4); y <= py + 4; y++) for (let x = Math.floor(px - 4); x <= px + 4; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H || Math.hypot(x + 0.5 - px, y + 0.5 - py) > 3.7) continue;
        for (const i of symmetric ? [y * W + x, y * W + (W - 1 - x)] : [y * W + x]) if (t[i] === FOREST || t[i] === ROCK) { t[i] = PLAIN; carved++; }
      }
    }
    grid.refresh();
  }
  const via = { north: grid.nearestFree(50, 15.5, 2), south: grid.nearestFree(50, 44.5, 2) };
  return {
    seed, layout, grid, hq, rally, deposits, pads, via, carved,
    factory: [{ x: 14, y: 41 }, { x: W - 14, y: 41 }], power: [{ x: 4.5, y: 36.5 }, { x: W - 4.5, y: 36.5 }],
    factory2: [{ x: 23, y: 47 }, { x: W - 23, y: 47 }],
  };
}

const WIDE = 2.5;
export function floodWide(grid: Grid, from: Pt): Uint8Array {
  const seen = new Uint8Array(N), q = [cellOf(from.x, from.y)];
  seen[q[0]!] = 1;
  while (q.length) {
    const c = q.pop()!, x = c % W, y = (c / W) | 0;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      if (!seen[n] && grid.clear[n]! >= WIDE) { seen[n] = 1; q.push(n); }
    }
  }
  return seen;
}
export function nearSeen(seen: Uint8Array, p: Pt): boolean {
  for (let y = Math.floor(p.y - 2); y <= p.y + 2; y++) for (let x = Math.floor(p.x - 2); x <= p.x + 2; x++) if (x >= 0 && y >= 0 && x < W && y < H && seen[y * W + x]) return true;
  return false;
}
/** Дейкстра, где клетки у препятствий дороги: коридор рубится там, где рубить меньше всего. */
function carvePath(grid: Grid, a: Pt, b: Pt): number[] {
  const dist = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  const s = cellOf(a.x, a.y), t = cellOf(b.x, b.y), open: [number, number][] = [[0, s]];
  dist[s] = 0;
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i]![0] < open[bi]![0]) bi = i;
    const [, c] = open.splice(bi, 1)[0]!;
    if (done[c]) continue;
    done[c] = 1;
    if (c === t) break;
    const x = c % W, y = (c / W) | 0;
    for (const [nx, ny, l] of [[x + 1, y, 1], [x - 1, y, 1], [x, y + 1, 1], [x, y - 1, 1], [x + 1, y + 1, 1.41], [x - 1, y - 1, 1.41], [x + 1, y - 1, 1.41], [x - 1, y + 1, 1.41]] as const) {
      if (nx < 3 || ny < 3 || nx >= W - 3 || ny >= H - 3) continue;
      const n = ny * W + nx, cl = grid.clear[n]!, nd = dist[c]! + l * (cl <= 0.02 ? 9 : cl < WIDE ? 4 : 1);
      if (nd < dist[n]!) { dist[n] = nd; from[n] = c; open.push([nd, n]); }
    }
  }
  const out: number[] = [];
  for (let c = t; c !== -1; c = from[c]!) out.push(c);
  return out;
}
export function terrainShare(grid: Grid): { forest: number; rock: number; swamp: number } {
  const n = [0, 0, 0, 0];
  for (const v of grid.type) n[v]!++;
  return { forest: n[1]! / N, rock: n[2]! / N, swamp: n[3]! / N };
}
