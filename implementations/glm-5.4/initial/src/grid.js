// Grid, clearance, line checks, A* and flow fields. Pure functions over a grid object.

export const T = { GROUND: 0, FOREST: 1, ROCK: 2, SWAMP: 3, DEPOSIT: 4 };

export function makeGrid(w, h) {
  return { w, h, cells: new Uint8Array(w * h), clearance: new Uint8Array(w * h), blocked: new Uint8Array(w * h), occ: new Uint8Array(w * h) };
}

export const idx = (g, x, y) => y * g.w + x;
export const inBounds = (g, x, y) => x >= 0 && y >= 0 && x < g.w && y < g.h;
export const cellType = (g, x, y) => (inBounds(g, x, y) ? g.cells[y * g.w + x] : T.ROCK);

export function isBlockingType(t) {
  return t === T.FOREST || t === T.ROCK || t === T.DEPOSIT;
}

export function isBlocked(g, x, y) {
  if (!inBounds(g, x, y)) return true;
  return g.blocked[y * g.w + x] === 1;
}

/** Recompute blocked flags and clearance (distance in cells to the nearest blocking cell). */
export function computeClearance(g) {
  const { w, h } = g;
  const n = w * h;
  const cl = g.clearance;
  const q = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) {
    g.blocked[i] = isBlockingType(g.cells[i]) ? 1 : 0;
    if (g.blocked[i]) { cl[i] = 0; q[qt++] = i; } else cl[i] = 255;
  }
  // Out of bounds counts as blocked: border cells get clearance 1 at most.
  for (let x = 0; x < w; x++) { for (const y of [0, h - 1]) { const i = idx(g, x, y); if (!g.blocked[i] && cl[i] > 1) { cl[i] = 1; if (qh === qt || cl[q[qt - 1]] !== 1) q[qt++] = i; } } }
  for (let y = 0; y < h; y++) { for (const x of [0, w - 1]) { const i = idx(g, x, y); if (!g.blocked[i] && cl[i] > 1) { cl[i] = 1; q[qt++] = i; } } }
  // BFS (edge cells may be queued twice; harmless).
  qh = 0;
  while (qh < qt) {
    const i = q[qh++];
    const x = i % w, y = (i - x) / w;
    const d = cl[i] + 1;
    if (d >= 250) continue;
    if (x > 0) { const j = i - 1; if (cl[j] > d) { cl[j] = d; q[qt++] = j; } }
    if (x < w - 1) { const j = i + 1; if (cl[j] > d) { cl[j] = d; q[qt++] = j; } }
    if (y > 0) { const j = i - w; if (cl[j] > d) { cl[j] = d; q[qt++] = j; } }
    if (y < h - 1) { const j = i + w; if (cl[j] > d) { cl[j] = d; q[qt++] = j; } }
  }
  for (let i = 0; i < n; i++) if (cl[i] > 200) cl[i] = 200;
}

export function passable(g, x, y, cls) {
  if (!inBounds(g, x, y)) return false;
  const i = y * g.w + x;
  if (g.blocked[i]) return false;
  if (g.occ && g.occ[i]) return false;
  return g.clearance[i] >= cls;
}

/** Direct line walkable for a chassis class (forest/rock/deposits block, swamp does not). */
export function lineClear(g, x0, y0, x1, y1, cls = 1) {
  const d = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(d / 0.4));
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const x = Math.floor(x0 + (x1 - x0) * t), y = Math.floor(y0 + (y1 - y0) * t);
    if (!passable(g, x, y, cls)) return false;
  }
  return true;
}

/** Line of sight: only forest blocks. */
export function losClear(g, x0, y0, x1, y1) {
  const d = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(d / 0.5));
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const x = Math.floor(x0 + (x1 - x0) * t), y = Math.floor(y0 + (y1 - y0) * t);
    if (cellType(g, x, y) === T.FOREST) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// A*
// ---------------------------------------------------------------------------
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(node, pri) { const a = this.a; a.push({ node, pri }); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p].pri <= a[i].pri) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a; const top = a[0]; const last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l].pri < a[m].pri) m = l; if (r < a.length && a[r].pri < a[m].pri) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
}

const SQ2 = Math.SQRT2;

/**
 * A* over the grid. Returns array of cell centers [{x,y}] (excluding start) or null.
 * opts: { cls, swampMult, maxExpansions }
 */
export function astar(g, sx, sy, tx, ty, opts = {}) {
  const cls = opts.cls || 1, swampMult = opts.swampMult || 2;
  const { w, h } = g;
  const n = w * h;
  sx = Math.floor(sx); sy = Math.floor(sy); tx = Math.floor(tx); ty = Math.floor(ty);
  if (!inBounds(g, tx, ty)) return null;
  if (sx === tx && sy === ty) return [];
  const start = sy * w + sx, goal = ty * w + tx;
  // If the goal itself is not passable for this class, aim at the nearest passable neighbour.
  if (!passable(g, tx, ty, cls)) {
    let best = null, bd = Infinity;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (passable(g, tx + dx, ty + dy, cls)) { const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = { x: tx + dx, y: ty + dy }; } }
    }
    if (!best) return null;
    tx = best.x; ty = best.y;
    if (sx === tx && sy === ty) return [];
  }
  const gScore = new Float32Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const heap = new Heap();
  const heur = (x, y) => { const dx = Math.abs(x - tx), dy = Math.abs(y - ty); return (dx + dy) + (SQ2 - 2) * Math.min(dx, dy); };
  gScore[start] = 0;
  heap.push(start, heur(sx, sy));
  const maxExp = opts.maxExpansions || 6000;
  let exp = 0;
  const goalIdx = ty * w + tx;
  while (heap.size && exp < maxExp) {
    const { node } = heap.pop();
    if (closed[node]) continue;
    closed[node] = 1;
    if (node === goalIdx) {
      const path = [];
      let c = node;
      while (c !== start && c !== -1) { path.push({ x: (c % w) + 0.5, y: Math.floor(c / w) + 0.5 }); c = came[c]; }
      path.reverse();
      return path;
    }
    exp++;
    const x = node % w, y = (node - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (!passable(g, nx, ny, cls)) continue;
      if (dx && dy && !(passable(g, x + dx, y, cls) && passable(g, x, y + dy, cls))) continue; // no corner cutting
      const ni = ny * w + nx;
      if (closed[ni]) continue;
      let step = dx && dy ? SQ2 : 1;
      if (g.cells[ni] === T.SWAMP) step *= swampMult;
      const ng = gScore[node] + step;
      if (ng < gScore[ni]) { gScore[ni] = ng; came[ni] = node; heap.push(ni, ng + heur(nx, ny)); }
    }
  }
  return null;
}

/** Dijkstra distance field from a goal for a chassis class. Returns Float32Array (Infinity = unreachable). */
export function flowField(g, tx, ty, cls = 1, swampMult = 2) {
  const { w, h } = g;
  const n = w * h;
  const dist = new Float32Array(n).fill(Infinity);
  tx = Math.floor(tx); ty = Math.floor(ty);
  if (!passable(g, tx, ty, cls)) {
    let best = null, bd = Infinity;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      if (passable(g, tx + dx, ty + dy, cls)) { const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = { x: tx + dx, y: ty + dy }; } }
    }
    if (!best) return dist;
    tx = best.x; ty = best.y;
  }
  const heap = new Heap();
  const closed = new Uint8Array(n);
  const start = ty * w + tx;
  dist[start] = 0;
  heap.push(start, 0);
  while (heap.size) {
    const { node } = heap.pop();
    if (closed[node]) continue;
    closed[node] = 1;
    const x = node % w, y = (node - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (!passable(g, nx, ny, cls)) continue;
      if (dx && dy && !(passable(g, x + dx, y, cls) && passable(g, x, y + dy, cls))) continue;
      const ni = ny * w + nx;
      let step = dx && dy ? SQ2 : 1;
      if (g.cells[ni] === T.SWAMP) step *= swampMult;
      const nd = dist[node] + step;
      if (nd < dist[ni]) { dist[ni] = nd; heap.push(ni, nd); }
    }
  }
  return dist;
}

/** Next cell centre to move to when following a flow field. Returns null if no better neighbour. */
export function flowStep(g, field, x, y, cls) {
  const cx = Math.floor(x), cy = Math.floor(y);
  let best = null, bd = field[cy * g.w + cx];
  if (!isFinite(bd)) {
    // Off-field (e.g. standing on a cell not passable for this class): find any finite neighbour.
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx, ny = cy + dy;
      if (inBounds(g, nx, ny) && isFinite(field[ny * g.w + nx])) { const cand = field[ny * g.w + nx]; if (cand < bd) { bd = cand; best = { x: nx + 0.5, y: ny + 0.5 }; } }
    }
    return best;
  }
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = cx + dx, ny = cy + dy;
    if (!passable(g, nx, ny, cls)) continue;
    if (dx && dy && !(passable(g, cx + dx, cy, cls) && passable(g, cx, cy + dy, cls))) continue;
    const v = field[ny * g.w + nx];
    if (v < bd) { bd = v; best = { x: nx + 0.5, y: ny + 0.5 }; }
  }
  return best;
}

/** Breadth-first reachability for a class; returns Uint8Array mask of reachable cells. */
export function reachableMask(g, sx, sy, cls) {
  const { w, h } = g;
  const mask = new Uint8Array(w * h);
  const q = new Int32Array(w * h);
  let qh = 0, qt = 0;
  const push = (x, y) => { if (passable(g, x, y, cls)) { const i = y * w + x; if (!mask[i]) { mask[i] = 1; q[qt++] = i; } } };
  push(Math.floor(sx), Math.floor(sy));
  if (qt === 0) { for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) push(Math.floor(sx) + dx, Math.floor(sy) + dy); }
  while (qh < qt) {
    const i = q[qh++]; const x = i % w, y = (i - x) / w;
    push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1);
  }
  return mask;
}
