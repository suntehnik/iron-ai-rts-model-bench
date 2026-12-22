// Seeded map generator. Terrain is laid on a 100×60 grid, then every HQ and deposit is
// checked for a corridor at least six cells wide and one is carved where missing.
import { FOREST, H, N, PLAIN, ROCK, SWAMP, W, idx, makeGrid } from './grid.ts';
import { makeRng, next, range } from './rng.ts';
import type { Rng } from './rng.ts';
import type { MapStyle } from './levels.ts';
import type { Point } from './nav.ts';

export interface MapData {
  cells: Uint8Array;
  hq: [Point, Point];
  factory: [Point, Point];
  factory2: [Point, Point];
  power: [Point, Point];
  rally: [Point, Point];
  deposits: { x: number; y: number; kind: 'metal' | 'crystals'; amount: number }[];
  pads: { x: number; y: number; place: 'base' | 'forward'; side: 0 | 1 | -1 }[];
  symmetric: boolean;
}

const mirror = (p: Point): Point => ({ x: W - p.x, y: p.y });
const pair = (x: number, y: number): [Point, Point] => [{ x, y }, mirror({ x, y })];

const BASE_PADS = [
  { x: 21, y: 7 }, { x: 8, y: 54 }, { x: 16, y: 52 }, { x: 28, y: 50 },
  { x: 30, y: 11 }, { x: 8, y: 6 }, { x: 31, y: 22 }, { x: 31, y: 39 },
];
const FORWARD_PADS = [{ x: 42, y: 8 }, { x: 42, y: 52 }];

function blob(cells: Uint8Array, rng: Rng, cx: number, cy: number, rx: number, ry: number, type: number) {
  const p1 = next(rng) * 6.28;
  const p2 = next(rng) * 6.28;
  for (let y = Math.floor(cy - ry * 1.4); y <= cy + ry * 1.4; y++)
    for (let x = Math.floor(cx - rx * 1.4); x <= cx + rx * 1.4; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      const a = Math.atan2(dy, dx);
      const wobble = 1 + 0.18 * Math.sin(3 * a + p1) + 0.12 * Math.sin(5 * a + p2);
      if (dx * dx + dy * dy <= wobble * wobble) cells[idx(x, y)] = type;
    }
}

function clearDisc(cells: Uint8Array, p: Point, r: number) {
  for (let y = Math.max(0, Math.floor(p.y - r)); y <= Math.min(H - 1, p.y + r); y++)
    for (let x = Math.max(0, Math.floor(p.x - r)); x <= Math.min(W - 1, p.x + r); x++)
      if ((x + 0.5 - p.x) ** 2 + (y + 0.5 - p.y) ** 2 <= r * r) cells[idx(x, y)] = PLAIN;
}

/** Which cells a wide machine (clearance >= 3, i.e. a six-cell corridor) can reach from p. */
export function reachableWide(cells: Uint8Array, from: Point): Uint8Array {
  const g = makeGrid(cells);
  const seen = new Uint8Array(N);
  const start = idx(from.x | 0, from.y | 0);
  const stack = [start];
  seen[start] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % W;
    const y = (i / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = idx(nx, ny);
      if (seen[j] || g.clearance[j] < 3) continue;
      seen[j] = 1;
      stack.push(j);
    }
  }
  return seen;
}

function carve(cells: Uint8Array, a: Point, b: Point) {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
  for (let s = 0; s <= steps; s++) {
    const x = a.x + ((b.x - a.x) * s) / steps;
    const y = a.y + ((b.y - a.y) * s) / steps;
    clearDisc(cells, { x, y }, 3.6);
  }
}

function paint(style: MapStyle, cells: Uint8Array, rng: Rng) {
  const j = (v: number, d = 2) => v + range(rng, -d, d);
  const B = (x: number, y: number, rx: number, ry: number, t: number) => blob(cells, rng, x, y, rx, ry, t);
  /** the same blob on both halves */
  const M = (x: number, y: number, rx: number, ry: number, t: number) => {
    const one = new Uint8Array(N);
    blob(one, rng, x, y, rx, ry, t);
    for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < W; cx++)
      if (one[idx(cx, cy)]) cells[idx(cx, cy)] = cells[idx(W - 1 - cx, cy)] = t;
  };
  switch (style) {
    case 'flat':
      return;
    case 'groves':
      M(j(34), j(3, 1), 5, 3.5, FOREST);
      M(j(33), j(57, 1), 5, 3.5, FOREST);
      M(j(44, 1), j(56, 1), 3, 3, FOREST);
      return;
    case 'lanes':
      M(42, j(19, 1), 7, 3.5, FOREST);
      M(42, j(41, 1), 7, 3.5, FOREST);
      B(50, 19, 7, 3, FOREST);
      B(50, 41, 7, 3, FOREST);
      M(j(36), 1, 6, 3, FOREST);
      M(j(36), 59, 6, 3, FOREST);
      return;
    case 'swamp':
      B(50, 30, 11, 11, SWAMP);
      M(j(39), j(30, 3), 4, 6, SWAMP);
      M(j(36, 1), j(16), 4, 3.5, FOREST);
      M(j(36, 1), j(44), 4, 3.5, FOREST);
      M(j(46, 1), j(3, 1), 5, 3, FOREST);
      M(j(46, 1), j(57, 1), 5, 3, FOREST);
      return;
    case 'thicket':
      for (const [x, y, rx, ry] of [[36, 17, 4, 4], [37, 42, 4, 4], [45, 30, 3, 4.5], [44, 15, 3, 3], [44, 45, 3, 3], [34, 2, 6, 3], [34, 58, 6, 3], [27, 16, 2.5, 2.5]] as const)
        M(j(x, 1), j(y, 1), rx, ry, FOREST);
      B(50, 15, 3.5, 3, FOREST);
      B(50, 45, 3.5, 3, FOREST);
      return;
    case 'gorge':
      // rock ridges mid-field and a forest wall with a single gate before the enemy base
      M(40, j(17), 3, 7, ROCK);
      M(40, j(43), 3, 7, ROCK);
      B(52, j(30, 3), 3, 3, ROCK);
      for (let y = 0; y < H; y += 2) if (Math.abs(y - 30) > 6) B(j(70, 0.7), y, 2.6, 2, FOREST);
      return;
    case 'fortress':
      M(j(38), 16, 4, 3, FOREST);
      M(j(38), 44, 4, 3, FOREST);
      M(48, j(30), 2.5, 5, ROCK);
      for (let y = 0; y < H; y += 2)
        if (Math.abs(y - 15) > 5.5 && Math.abs(y - 45) > 5.5) B(j(69, 0.7), y, 3, 2, FOREST);
      return;
    case 'frontier':
      // deliberately lopsided: the player's half is boggy and cramped
      B(33, j(29), 6, 8, SWAMP);
      B(38, j(14), 4, 4, FOREST);
      B(40, j(46), 5, 4, FOREST);
      B(27, 57, 6, 3, FOREST);
      B(50, j(30), 3, 8, ROCK);
      B(62, j(19), 6, 3, ROCK);
      B(62, j(41), 6, 3, ROCK);
      B(70, j(4), 6, 4, FOREST);
      B(70, j(56), 6, 4, FOREST);
      return;
    case 'random': {
      const count = 9 + Math.floor(next(rng) * 5);
      for (let k = 0; k < count; k++) {
        const t = next(rng);
        const type = t < 0.55 ? FOREST : t < 0.75 ? ROCK : SWAMP;
        B(range(rng, 30, 70), range(rng, 2, 58), range(rng, 2.5, 6), range(rng, 2.5, 6), type);
      }
      // the enemy gets extra cover in front of its base
      for (let k = 0; k < 3; k++) B(range(rng, 66, 73), range(rng, 4, 56), 2.5, 4, FOREST);
    }
  }
}

export function generateMap(style: MapStyle, seed: number, crystals: boolean): MapData {
  const rng = makeRng(seed * 7919 + 17);
  const cells = new Uint8Array(N);
  const symmetric = !['gorge', 'fortress', 'frontier', 'random'].includes(style);

  const hq = pair(10, 29);
  const factory = pair(20, 40);
  const factory2 = pair(20, 8);
  const power = pair(8, 43);
  const rally = pair(27, 30);

  const metalLeft = [{ x: 7, y: 15, amount: 6000 }, { x: 20, y: 19, amount: 6000 }];
  const deposits: MapData['deposits'] = [];
  for (const d of metalLeft) {
    deposits.push({ ...d, kind: 'metal' });
    deposits.push({ ...mirror(d), amount: d.amount, kind: 'metal' });
  }
  for (const d of [{ x: 50, y: 8 }, { x: 50, y: 52 }]) deposits.push({ ...d, kind: 'metal', amount: 9000 });
  if (crystals) for (const d of [{ x: 50, y: 24 }, { x: 50, y: 36 }]) deposits.push({ ...d, kind: 'crystals', amount: 3000 });
  else deposits.push({ x: 50, y: 30, kind: 'metal', amount: 9000 });

  const pads: MapData['pads'] = [];
  for (const p of BASE_PADS) pads.push({ ...p, place: 'base', side: 0 });
  for (const p of BASE_PADS) pads.push({ ...mirror(p), place: 'base', side: 1 });
  for (const p of FORWARD_PADS) pads.push({ ...p, place: 'forward', side: -1 });
  for (const p of FORWARD_PADS) pads.push({ ...mirror(p), place: 'forward', side: -1 });

  paint(style, cells, rng);
  if (symmetric) for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) cells[idx(W - 1 - x, y)] = cells[idx(x, y)];

  // keep bases, building sites and deposits free
  if (style !== 'flat') {
    for (const side of [0, 1] as const) {
      clearDisc(cells, hq[side], 9);
      clearDisc(cells, factory[side], 7);
      clearDisc(cells, factory2[side], 5);
      clearDisc(cells, power[side], 5);
      clearDisc(cells, rally[side], 6);
    }
    for (const p of pads) clearDisc(cells, p, p.place === 'base' ? 4 : 3.5);
    for (const d of deposits) clearDisc(cells, d, 4.5);
    let reach = reachableWide(cells, hq[0]);
    for (const target of [hq[1], ...deposits]) {
      if (!reach[idx(target.x | 0, target.y | 0)]) {
        carve(cells, hq[0], target);
        if (symmetric) carve(cells, hq[1], mirror(target));
        reach = reachableWide(cells, hq[0]);
      }
    }
  }
  return { cells, hq, factory, factory2, power, rally, deposits, pads, symmetric };
}
