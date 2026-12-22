// Terrain grid: one cell is one game unit. Forest blocks movement and sight, rock blocks
// movement only, swamp slows. Buildings add a movement-only occupancy layer.

export const W = 100;
export const H = 60;
export const N = W * H;

export const PLAIN = 0;
export const FOREST = 1;
export const ROCK = 2;
export const SWAMP = 3;

export interface Grid {
  cells: Uint8Array;
  /** number of buildings covering a cell */
  occupied: Uint8Array;
  /** distance (cells) to the nearest blocked cell or map edge; 0 on blocked cells */
  clearance: Float32Array;
  /** bumped whenever walkability changes; used to drop path caches */
  rev: number;
  /** true when there is no terrain at all (flat arena) */
  flat: boolean;
  visCache: Map<number, Uint16Array>;
}

export function makeGrid(cells?: Uint8Array): Grid {
  const g: Grid = {
    cells: cells ?? new Uint8Array(N),
    occupied: new Uint8Array(N),
    clearance: new Float32Array(N),
    rev: 0,
    flat: true,
    visCache: new Map(),
  };
  g.flat = !g.cells.some((c) => c !== PLAIN);
  updateClearance(g);
  return g;
}

export const idx = (x: number, y: number) => y * W + x;

export function cellOf(x: number, y: number): number {
  const cx = x < 0 ? 0 : x >= W ? W - 1 : x | 0;
  const cy = y < 0 ? 0 : y >= H ? H - 1 : y | 0;
  return cy * W + cx;
}

export const blocksMove = (g: Grid, i: number) =>
  g.cells[i] === FOREST || g.cells[i] === ROCK || g.occupied[i] > 0;

export function updateClearance(g: Grid): void {
  const d = g.clearance;
  const big = 1000;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      d[i] = blocksMove(g, i) ? 0 : Math.min(big, x + 1, y + 1, W - x, H - y);
    }
  const DIAG = 1.414;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 1);
      if (y > 0) {
        v = Math.min(v, d[i - W] + 1);
        if (x > 0) v = Math.min(v, d[i - W - 1] + DIAG);
        if (x < W - 1) v = Math.min(v, d[i - W + 1] + DIAG);
      }
      d[i] = v;
    }
  for (let y = H - 1; y >= 0; y--)
    for (let x = W - 1; x >= 0; x--) {
      const i = idx(x, y);
      let v = d[i];
      if (x < W - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < H - 1) {
        v = Math.min(v, d[i + W] + 1);
        if (x < W - 1) v = Math.min(v, d[i + W + 1] + DIAG);
        if (x > 0) v = Math.min(v, d[i + W - 1] + DIAG);
      }
      d[i] = v;
    }
  g.rev++;
}

export function setOccupied(g: Grid, x: number, y: number, half: number, delta: 1 | -1): void {
  for (let cy = Math.max(0, Math.floor(y - half)); cy < Math.min(H, Math.ceil(y + half)); cy++)
    for (let cx = Math.max(0, Math.floor(x - half)); cx < Math.min(W, Math.ceil(x + half)); cx++)
      g.occupied[idx(cx, cy)] += delta;
  updateClearance(g);
}

export function speedFactor(g: Grid, x: number, y: number, heavy: boolean): number {
  return g.cells[cellOf(x, y)] === SWAMP ? (heavy ? 0.4 : 0.5) : 1;
}

/** Sight and direct fire: only forest blocks. The end cells themselves never block. */
export function lineOfSight(g: Grid, x0: number, y0: number, x1: number, y1: number): boolean {
  if (g.flat) return true;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * 1.6);
  const a = cellOf(x0, y0);
  const b = cellOf(x1, y1);
  for (let s = 1; s < steps; s++) {
    const i = cellOf(x0 + (dx * s) / steps, y0 + (dy * s) / steps);
    if (i !== a && i !== b && g.cells[i] === FOREST) return false;
  }
  return true;
}

/** Cells visible from a cell with the given radius. Terrain never changes, so this is cached. */
export function visibleFrom(g: Grid, cell: number, radius: number): Uint16Array {
  const r = Math.round(radius);
  const key = cell * 64 + r;
  let hit = g.visCache.get(key);
  if (hit) return hit;
  const cx = (cell % W) + 0.5;
  const cy = Math.floor(cell / W) + 0.5;
  const out: number[] = [];
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(H - 1, Math.floor(cy + r)); y++)
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(W - 1, Math.floor(cx + r)); x++) {
      const ex = x + 0.5 - cx;
      const ey = y + 0.5 - cy;
      if (ex * ex + ey * ey > r * r) continue;
      if (lineOfSight(g, cx, cy, x + 0.5, y + 0.5)) out.push(idx(x, y));
    }
  hit = Uint16Array.from(out);
  g.visCache.set(key, hit);
  return hit;
}
