import { Rng } from './rng';
import type { LevelConfig, MapTemplate } from './levels';

export const MAP_W = 100;
export const MAP_H = 60;

export const enum Terrain {
  Ground = 0,
  Forest = 1,
  Rock = 2,
  Swamp = 3,
}

export interface DepositDef {
  id: number;
  kind: 'metal' | 'crystal';
  x: number;
  y: number;
  amount: number;
}

export interface Pad {
  id: number;
  team: 0 | 1;
  x: number;
  y: number;
  zone: 'base' | 'forward';
}

export interface Pt {
  x: number;
  y: number;
}

/** Mirror a continuous point through the map centre (point symmetry). */
export function mirrorPt(p: Pt): Pt {
  return { x: MAP_W - p.x, y: MAP_H - p.y };
}

export const LAYOUT = {
  hq: { x: 12.5, y: 46.5 },
  factory: { x: 22, y: 41 },
  power: { x: 6.5, y: 38.5 },
  safeDeposits: [
    { x: 6.5, y: 54.5 },
    { x: 21.5, y: 53.5 },
  ],
  contested: [
    { x: 34.5, y: 41.5 },
    { x: 31.5, y: 17.5 },
  ],
  crystals: [{ x: 45.5, y: 25.5 }],
  basePads: [
    { x: 17, y: 53 },
    { x: 28, y: 48 },
    { x: 14, y: 37 },
    { x: 24, y: 32 },
    { x: 6, y: 30 },
    { x: 29, y: 55 },
    { x: 4, y: 46 },
    { x: 13, y: 29 },
  ],
  forwardPads: [
    { x: 39, y: 36 },
    { x: 36, y: 21 },
    { x: 43, y: 47 },
  ],
};

export class GameMap {
  readonly w = MAP_W;
  readonly h = MAP_H;
  terrain = new Uint8Array(MAP_W * MAP_H);
  /** 1 = blocked by building */
  occupied = new Uint8Array(MAP_W * MAP_H);
  clearance = new Float32Array(MAP_W * MAP_H);
  deposits: DepositDef[] = [];
  pads: Pad[] = [];
  hq: [Pt, Pt] = [LAYOUT.hq, mirrorPt(LAYOUT.hq)];
  version = 0;
  hasForest = false;
  carved = 0;

  idx(x: number, y: number) {
    return y * this.w + x;
  }
  inside(cx: number, cy: number) {
    return cx >= 0 && cy >= 0 && cx < this.w && cy < this.h;
  }
  terrainAt(x: number, y: number): Terrain {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    if (!this.inside(cx, cy)) return Terrain.Rock;
    return this.terrain[this.idx(cx, cy)] as Terrain;
  }
  blockedCell(cx: number, cy: number): boolean {
    if (!this.inside(cx, cy)) return true;
    const i = this.idx(cx, cy);
    const t = this.terrain[i];
    return t === Terrain.Forest || t === Terrain.Rock || this.occupied[i] === 1;
  }
  /** clearance at continuous point */
  clearanceAt(x: number, y: number): number {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    if (!this.inside(cx, cy)) return 0;
    return this.clearance[this.idx(cx, cy)];
  }
  passable(cx: number, cy: number, req: number): boolean {
    if (!this.inside(cx, cy)) return false;
    return this.clearance[this.idx(cx, cy)] >= req;
  }

  /** Two-pass chamfer distance transform: distance from cell centre to nearest blocked cell. */
  recomputeClearance() {
    const { w, h } = this;
    const INF = 1e9;
    const d = this.clearance;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (this.blockedCell(x, y)) d[i] = 0;
        else d[i] = Math.min(INF, x + 1, y + 1, w - x, h - y);
      }
    const D = 1,
      D2 = Math.SQRT2;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let v = d[i];
        if (v === 0) continue;
        if (x > 0) v = Math.min(v, d[i - 1] + D);
        if (y > 0) {
          v = Math.min(v, d[i - w] + D);
          if (x > 0) v = Math.min(v, d[i - w - 1] + D2);
          if (x < w - 1) v = Math.min(v, d[i - w + 1] + D2);
        }
        d[i] = v;
      }
    for (let y = h - 1; y >= 0; y--)
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x;
        let v = d[i];
        if (v === 0) continue;
        if (x < w - 1) v = Math.min(v, d[i + 1] + D);
        if (y < h - 1) {
          v = Math.min(v, d[i + w] + D);
          if (x < w - 1) v = Math.min(v, d[i + w + 1] + D2);
          if (x > 0) v = Math.min(v, d[i + w - 1] + D2);
        }
        d[i] = v;
      }
    this.version++;
  }

  /** Line of sight: forest blocks, rocks and swamp don't. */
  los(x0: number, y0: number, x1: number, y1: number): boolean {
    if (!this.hasForest) return true;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const n = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * 2);
    const c1x = Math.floor(x1),
      c1y = Math.floor(y1);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const cx = Math.floor(x0 + dx * t);
      const cy = Math.floor(y0 + dy * t);
      if (cx === c1x && cy === c1y) return true;
      if (this.terrain[cy * this.w + cx] === Terrain.Forest) return false;
    }
    return true;
  }

  /** Walkable straight segment for a unit needing `req` clearance. */
  lineWalkable(x0: number, y0: number, x1: number, y1: number, req: number): boolean {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const n = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * 2) + 1;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const cx = Math.floor(x0 + dx * t);
      const cy = Math.floor(y0 + dy * t);
      if (!this.inside(cx, cy)) return false;
      const c = this.clearance[cy * this.w + cx];
      if (c < req) return false;
    }
    return true;
  }

  setOccupied(cx0: number, cy0: number, size: number, v: 0 | 1) {
    for (let y = cy0; y < cy0 + size; y++) for (let x = cx0; x < cx0 + size; x++) if (this.inside(x, y)) this.occupied[this.idx(x, y)] = v;
  }

  terrainHash(): number {
    let h = 7;
    for (let i = 0; i < this.terrain.length; i++) h = (Math.imul(h, 31) + this.terrain[i]) | 0;
    return h >>> 0;
  }
}

// ------------------------------------------------------------------ generator

function valueNoise(rng: Rng, scale: number) {
  const gw = Math.ceil(MAP_W / scale) + 2;
  const gh = Math.ceil(MAP_H / scale) + 2;
  const g = new Float32Array(gw * gh);
  for (let i = 0; i < g.length; i++) g[i] = rng.next();
  return (x: number, y: number) => {
    const fx = x / scale,
      fy = y / scale;
    const ix = Math.floor(fx),
      iy = Math.floor(fy);
    const tx = fx - ix,
      ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx),
      sy = ty * ty * (3 - 2 * ty);
    const a = g[iy * gw + ix],
      b = g[iy * gw + ix + 1],
      c = g[(iy + 1) * gw + ix],
      d = g[(iy + 1) * gw + ix + 1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

function blob(m: GameMap, t: Terrain, cx: number, cy: number, rx: number, ry: number, n: (x: number, y: number) => number, jag = 0.35) {
  for (let y = Math.max(0, Math.floor(cy - ry - 3)); y < Math.min(MAP_H, cy + ry + 3); y++)
    for (let x = Math.max(0, Math.floor(cx - rx - 3)); x < Math.min(MAP_W, cx + rx + 3); x++) {
      const dx = (x + 0.5 - cx) / rx,
        dy = (y + 0.5 - cy) / ry;
      const r = Math.sqrt(dx * dx + dy * dy);
      if (r < 1 - jag + n(x, y) * jag * 2) m.terrain[m.idx(x, y)] = t;
    }
}

function band(m: GameMap, t: Terrain, x0: number, y0: number, x1: number, y1: number, width: number, n: (x: number, y: number) => number) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  for (let y = 0; y < MAP_H; y++)
    for (let x = 0; x < MAP_W; x++) {
      const px = x + 0.5,
        py = y + 0.5;
      let tt = ((px - x0) * (x1 - x0) + (py - y0) * (y1 - y0)) / (len * len);
      tt = Math.max(0, Math.min(1, tt));
      const d = Math.hypot(px - (x0 + (x1 - x0) * tt), py - (y0 + (y1 - y0) * tt));
      if (d < width / 2 + (n(x, y) - 0.5) * width * 0.6) m.terrain[m.idx(x, y)] = t;
    }
}

function clearDisc(m: GameMap, cx: number, cy: number, r: number, alsoSwamp = true) {
  for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(MAP_H, cy + r + 1); y++)
    for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(MAP_W, cx + r + 1); x++) {
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) {
        const i = m.idx(x, y);
        if (alsoSwamp || m.terrain[i] !== Terrain.Swamp) m.terrain[i] = Terrain.Ground;
      }
    }
}

function clearLine(m: GameMap, a: Pt, b: Pt, r: number) {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
  for (let i = 0; i <= n; i++) {
    const t = i / Math.max(1, n);
    const x = a.x + (b.x - a.x) * t,
      y = a.y + (b.y - a.y) * t;
    for (let yy = Math.floor(y - r); yy <= y + r; yy++)
      for (let xx = Math.floor(x - r); xx <= x + r; xx++) {
        if (!m.inside(xx, yy)) continue;
        if (Math.hypot(xx + 0.5 - x, yy + 0.5 - y) > r) continue;
        const k = m.idx(xx, yy);
        if (m.terrain[k] === Terrain.Forest || m.terrain[k] === Terrain.Rock) m.terrain[k] = Terrain.Ground;
      }
  }
}

function paintTemplate(m: GameMap, tpl: MapTemplate, rng: Rng) {
  const n1 = valueNoise(rng, 6);
  const n2 = valueNoise(rng, 11);
  const e = mirrorPt(LAYOUT.hq);
  switch (tpl) {
    case 'flat':
      return;
    case 'groves':
      blob(m, Terrain.Forest, 50, 5, 9, 5, n1);
      blob(m, Terrain.Forest, 30, 3, 5, 3, n1);
      break;
    case 'corridors':
      // a forest wall across the centre cut by three corridors
      band(m, Terrain.Forest, 38, 2, 50, 30, 7, n1);
      blob(m, Terrain.Forest, 50, 30, 6, 6, n1, 0.2);
      // corridors are carved below (mirrored)
      clearLine(m, { x: 30, y: 9 }, { x: 52, y: 2 }, 3.5);
      clearLine(m, { x: 34, y: 26 }, { x: 56, y: 16 }, 3.5);
      blob(m, Terrain.Forest, 20, 4, 5, 3, n2);
      break;
    case 'swamp':
      blob(m, Terrain.Swamp, 50, 30, 15, 9, n1, 0.3);
      blob(m, Terrain.Forest, 50, 7, 8, 4, n2);
      blob(m, Terrain.Forest, 36, 30, 3, 5, n2);
      blob(m, Terrain.Swamp, 28, 22, 4, 3, n1);
      break;
    case 'thicket':
      for (let y = 0; y < MAP_H; y++)
        for (let x = 0; x < MAP_W; x++) {
          if (n1(x, y) * 0.6 + n2(x, y) * 0.4 > 0.56) m.terrain[m.idx(x, y)] = Terrain.Forest;
        }
      blob(m, Terrain.Swamp, 40, 45, 4, 3, n2);
      break;
    case 'gorge':
      band(m, Terrain.Rock, 30, 0, 44, 22, 3, n1);
      band(m, Terrain.Rock, 26, 30, 44, 34, 3, n1);
      band(m, Terrain.Rock, 56, 26, 74, 30, 3, n1);
      band(m, Terrain.Rock, 56, 38, 70, 60, 3, n1);
      blob(m, Terrain.Swamp, 50, 31, 5, 4, n2);
      forestRing(m, e, 17, 2.5, { x: e.x - 17, y: e.y + 10 }, n1);
      blob(m, Terrain.Forest, 20, 8, 6, 4, n2);
      break;
    case 'fortress':
      forestArc(m, e, 19, 3, n1, [{ x: e.x - 15, y: e.y + 12 }, { x: e.x - 19, y: e.y - 2 }]);
      blob(m, Terrain.Forest, 48, 52, 7, 4, n2);
      blob(m, Terrain.Swamp, 46, 30, 5, 5, n2);
      band(m, Terrain.Rock, 30, 28, 40, 30, 2.5, n1);
      break;
    case 'lastline':
      blob(m, Terrain.Swamp, 26, 36, 9, 6, n1);
      blob(m, Terrain.Forest, 40, 52, 10, 5, n2);
      blob(m, Terrain.Forest, 38, 12, 7, 5, n2);
      band(m, Terrain.Rock, 62, 30, 76, 24, 2.5, n1);
      band(m, Terrain.Rock, 66, 40, 80, 34, 2.5, n1);
      forestArc(m, e, 20, 2.5, n1, [{ x: e.x - 18, y: e.y + 9 }, { x: e.x - 9, y: e.y + 18 }]);
      blob(m, Terrain.Swamp, 55, 28, 6, 5, n1);
      break;
    case 'random': {
      const kinds = ['thicket', 'swamp', 'gorge', 'corridors'] as MapTemplate[];
      paintTemplate(m, rng.pick(kinds), rng);
      if (rng.next() < 0.6) blob(m, Terrain.Swamp, rng.range(30, 70), rng.range(15, 45), rng.range(4, 9), rng.range(3, 6), n2);
      for (let i = 0; i < 4; i++) blob(m, Terrain.Forest, rng.range(25, 75), rng.range(5, 55), rng.range(2, 6), rng.range(2, 5), n1);
      break;
    }
  }
}

function forestRing(m: GameMap, c: Pt, r: number, width: number, gate: Pt, n: (x: number, y: number) => number) {
  for (let y = 0; y < MAP_H; y++)
    for (let x = 0; x < MAP_W; x++) {
      const d = Math.hypot(x + 0.5 - c.x, y + 0.5 - c.y);
      if (Math.abs(d - r) < width / 2 + (n(x, y) - 0.5) * 1.2) m.terrain[m.idx(x, y)] = Terrain.Forest;
    }
  clearDisc(m, gate.x, gate.y, 3.5);
}

/** Arc of forest facing the player side (between angles towards player), with gates. */
function forestArc(m: GameMap, c: Pt, r: number, width: number, n: (x: number, y: number) => number, gates: Pt[]) {
  for (let y = 0; y < MAP_H; y++)
    for (let x = 0; x < MAP_W; x++) {
      const dx = x + 0.5 - c.x,
        dy = y + 0.5 - c.y;
      const d = Math.hypot(dx, dy);
      // only the half facing the player (dx<0 or dy>0)
      if (dx > 4 && dy < -4) continue;
      if (Math.abs(d - r) < width / 2 + (n(x, y) - 0.5) * 1.2) m.terrain[m.idx(x, y)] = Terrain.Forest;
    }
  for (const g of gates) clearDisc(m, g.x, g.y, 3.5);
}

export function footprintOrigin(cx: number, size: number): number {
  return Math.round(cx - size / 2);
}

/** Generates a map for a level. Deterministic for (template, seed). */
export function generateMap(level: Pick<LevelConfig, 'template' | 'seed' | 'mirrored' | 'crystals'>): GameMap {
  const m = new GameMap();
  const rng = new Rng(level.seed);
  paintTemplate(m, level.template, rng);
  if (level.mirrored) {
    // point symmetry: copy the player half onto the enemy half
    for (let y = 0; y < MAP_H; y++)
      for (let x = 0; x < MAP_W; x++) {
        const i = m.idx(x, y);
        const j = m.idx(MAP_W - 1 - x, MAP_H - 1 - y);
        if (x + y * 0.0001 < MAP_W / 2) m.terrain[j] = m.terrain[i];
      }
  }
  // deposits
  let id = 1;
  const addDep = (kind: 'metal' | 'crystal', p: Pt, amount: number) => m.deposits.push({ id: id++, kind, x: p.x, y: p.y, amount });
  for (const p of LAYOUT.safeDeposits) addDep('metal', p, 1800);
  for (const p of LAYOUT.safeDeposits) addDep('metal', mirrorPt(p), 1800);
  for (const p of LAYOUT.contested) addDep('metal', p, 2400);
  for (const p of LAYOUT.contested) addDep('metal', mirrorPt(p), 2400);
  if (level.crystals) {
    for (const p of LAYOUT.crystals) {
      addDep('crystal', p, 600);
      addDep('crystal', mirrorPt(p), 600);
    }
  }
  // pads
  let pid = 1;
  for (const team of [0, 1] as const) {
    const tr = (p: Pt) => (team === 0 ? p : mirrorPt(p));
    for (const p of LAYOUT.basePads) m.pads.push({ id: pid++, team, ...tr(p), zone: 'base' });
    for (const p of LAYOUT.forwardPads) m.pads.push({ id: pid++, team, ...tr(p), zone: 'forward' });
  }
  // clear around key points
  for (const team of [0, 1] as const) {
    const tr = (p: Pt) => (team === 0 ? p : mirrorPt(p));
    clearDisc(m, tr(LAYOUT.hq).x, tr(LAYOUT.hq).y, 13);
    clearDisc(m, tr(LAYOUT.factory).x, tr(LAYOUT.factory).y, 6);
    clearDisc(m, tr(LAYOUT.power).x, tr(LAYOUT.power).y, 5);
  }
  for (const p of m.pads) clearDisc(m, p.x, p.y, 4);
  for (const d of m.deposits) clearDisc(m, d.x, d.y, 4);
  m.hasForest = m.terrain.some((t) => t === Terrain.Forest);
  m.recomputeClearance();
  ensureConnectivity(m, level.mirrored);
  m.hasForest = m.terrain.some((t) => t === Terrain.Forest);
  return m;
}

const CORRIDOR_HALF = 3; // 6-cell wide corridors

/** Guarantees 6-wide passages between both HQs and all deposits; carves corridors if necessary. */
export function ensureConnectivity(m: GameMap, mirrored = false) {
  const targets: Pt[] = [m.hq[1], ...m.deposits.map((d) => ({ x: d.x, y: d.y })), ...m.pads.map((p) => ({ x: p.x, y: p.y }))];
  for (let iter = 0; iter < 80; iter++) {
    const reach = floodReach(m, m.hq[0], CORRIDOR_HALF);
    const missing = targets.find((t) => !reach[m.idx(Math.floor(t.x), Math.floor(t.y))]);
    if (!missing) return;
    // carve from missing target to nearest reachable cell
    let best: Pt | null = null;
    let bd = Infinity;
    for (let y = 0; y < m.h; y++)
      for (let x = 0; x < m.w; x++)
        if (reach[m.idx(x, y)]) {
          const d = Math.hypot(x + 0.5 - missing.x, y + 0.5 - missing.y);
          if (d < bd) {
            bd = d;
            best = { x: x + 0.5, y: y + 0.5 };
          }
        }
    clearLine(m, missing, best ?? m.hq[0], CORRIDOR_HALF + 0.6);
    if (mirrored) clearLine(m, mirrorPt(missing), mirrorPt(best ?? m.hq[0]), CORRIDOR_HALF + 0.6);
    m.carved++;
    m.recomputeClearance();
  }
}

/** Cells reachable from start by a unit that needs clearance >= req (terrain only). */
export function floodReach(m: GameMap, start: Pt, req: number): Uint8Array {
  const seen = new Uint8Array(m.w * m.h);
  const q: number[] = [];
  // start: nearest cell to start point satisfying req
  let s = -1;
  let bd = Infinity;
  for (let y = 0; y < m.h; y++)
    for (let x = 0; x < m.w; x++)
      if (m.clearance[m.idx(x, y)] >= req) {
        const d = Math.hypot(x + 0.5 - start.x, y + 0.5 - start.y);
        if (d < bd) {
          bd = d;
          s = m.idx(x, y);
        }
      }
  if (s < 0) return seen;
  seen[s] = 1;
  q.push(s);
  // reachable "zone" also includes cells within req distance of a passable centre (the unit footprint)
  while (q.length) {
    const i = q.pop()!;
    const x = i % m.w,
      y = (i / m.w) | 0;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx,
        ny = y + dy;
      if (!m.inside(nx, ny)) continue;
      const j = m.idx(nx, ny);
      if (seen[j]) continue;
      if (m.clearance[j] >= req) {
        seen[j] = 1;
        q.push(j);
      }
    }
  }
  // dilate by req so targets near walls count as reached
  const out = new Uint8Array(seen);
  const r = Math.ceil(req) + 1;
  for (let y = 0; y < m.h; y++)
    for (let x = 0; x < m.w; x++) {
      if (!seen[m.idx(x, y)]) continue;
      for (let yy = y - r; yy <= y + r; yy++) for (let xx = x - r; xx <= x + r; xx++) if (m.inside(xx, yy)) out[m.idx(xx, yy)] = 1;
    }
  return out;
}
