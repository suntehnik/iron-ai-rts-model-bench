import type { GameMap, Pad, DepositSpec, Lang } from './types.ts';
import { MAP_W, MAP_H, T_GROUND, T_FOREST, T_ROCK, T_SWAMP } from './types.ts';
import { makeRng, rnd, hash2 } from './rng.ts';
import { levelDef } from './data.ts';

export const HQ0 = { x: 14, y: 46 };
export const HQ1 = { x: 86, y: 14 };
export const CORRIDOR_WIDTH = 6;
export const CLEAR_THRESHOLD = 2.4; // clearance (cells) that a 6-wide corridor guarantees

export const idx = (x: number, y: number): number => y * MAP_W + x;
export const inb = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H;

// Player-half layout (the enemy half is the point reflection).
const BASE_PADS: [number, number][] = [[25, 41], [15, 35], [24, 51], [6, 36], [24, 32], [30, 47], [6, 55], [30, 38]];
const FORWARD_PADS: [number, number][] = [[45, 16], [46, 44]];
const SAFE_DEPOSITS: [number, number][] = [[30, 55], [6, 27]];
const CONTESTED: [number, number][] = [[40, 18], [41, 40]];
const CRYSTALS: [number, number][] = [[46, 26]];

const mirrorP = (x: number, y: number): [number, number] => [MAP_W - x, MAP_H - y];

/** Chamfer distance transform: distance from each free cell centre to the nearest blocked cell edge. */
export function computeClearance(blocked: Uint8Array, out?: Float32Array): Float32Array {
  const d = out ?? new Float32Array(MAP_W * MAP_H);
  const INF = 1e6;
  for (let i = 0; i < d.length; i++) d[i] = blocked[i] ? 0 : INF;
  const S2 = Math.SQRT2;
  const at = (x: number, y: number): number => (inb(x, y) ? d[idx(x, y)] : 0); // outside the map is a wall
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    const i = idx(x, y);
    if (d[i] === 0) continue;
    d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + S2, at(x + 1, y - 1) + S2);
  }
  for (let y = MAP_H - 1; y >= 0; y--) for (let x = MAP_W - 1; x >= 0; x--) {
    const i = idx(x, y);
    if (d[i] === 0) continue;
    d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + S2, at(x - 1, y + 1) + S2);
  }
  for (let i = 0; i < d.length; i++) d[i] = blocked[i] ? 0 : Math.max(0.5, d[i] - 0.5);
  return d;
}

export function blockedFromCells(cells: Uint8Array): Uint8Array {
  const b = new Uint8Array(cells.length);
  for (let i = 0; i < cells.length; i++) b[i] = cells[i] === T_FOREST || cells[i] === T_ROCK ? 1 : 0;
  return b;
}

// -------------------------------------------------------------- painting primitives
class Painter {
  cells: Uint8Array;
  seed: number;
  constructor(cells: Uint8Array, seed: number) { this.cells = cells; this.seed = seed; }
  set(x: number, y: number, t: number): void { if (inb(x, y)) this.cells[idx(x, y)] = t; }
  rect(x0: number, y0: number, x1: number, y1: number, t: number, sym = false, ragged = 0): void {
    for (let y = Math.floor(y0); y < Math.ceil(y1); y++) for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
      if (ragged && (x === Math.floor(x0) || x === Math.ceil(x1) - 1 || y === Math.floor(y0) || y === Math.ceil(y1) - 1) && hash2(x, y, this.seed) < ragged) continue;
      this.set(x, y, t);
      if (sym) this.set(MAP_W - 1 - x, MAP_H - 1 - y, t);
    }
  }
  blob(cx: number, cy: number, rx: number, ry: number, t: number, sym = false, noise = 0.25): void {
    for (let y = Math.floor(cy - ry - 2); y <= Math.ceil(cy + ry + 2); y++) for (let x = Math.floor(cx - rx - 2); x <= Math.ceil(cx + rx + 2); x++) {
      const nx = (x - cx) / rx, ny = (y - cy) / ry;
      const n = 1 + (hash2(x, y, this.seed) - 0.5) * noise * 2;
      if (nx * nx + ny * ny < n) {
        this.set(x, y, t);
        if (sym) this.set(MAP_W - 1 - x, MAP_H - 1 - y, t);
      }
    }
  }
  disk(cx: number, cy: number, r: number, t: number): void {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) this.set(x, y, t);
    }
  }
  noiseForest(x0: number, y0: number, x1: number, y1: number, density: number, seedOff = 0): void {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const v = vnoise(x / 6, y / 6, this.seed + seedOff) * 0.65 + vnoise(x / 3, y / 3, this.seed + 77 + seedOff) * 0.35;
      if (v < density) this.set(x, y, T_FOREST);
    }
  }
}

function vnoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const s = (t: number): number => t * t * (3 - 2 * t);
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed), c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  const u = s(xf), v = s(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// -------------------------------------------------------------- terrain presets
type Terrain = ReturnType<typeof levelDef>['terrain'];

function paintTerrain(p: Painter, terrain: Terrain, level: number, rngw: { rng: number }): { gates: [number, number][]; contested: [number, number][]; enemySafe?: [number, number][]; enemyHQ?: { x: number; y: number }; extraForward: [number, number][] } {
  const out = { gates: [] as [number, number][], contested: CONTESTED.map(c => c) as [number, number][], extraForward: [] as [number, number][], enemySafe: undefined as [number, number][] | undefined, enemyHQ: undefined as { x: number; y: number } | undefined };
  switch (terrain) {
    case 'flat': break;
    case 'groves':
      p.blob(56, 5, 11, 5, T_FOREST, true);
      p.blob(30, 3, 7, 4, T_FOREST, true);
      p.blob(70, 55, 6, 3, T_FOREST, false);
      break;
    case 'corridors':
      p.rect(34, 11, 66, 23, T_FOREST, true, 0.35);
      p.blob(50, 4, 6, 3, T_FOREST, true);
      p.noiseForest(30, 0, 70, 60, 0.12, 9);
      break;
    case 'swamp':
      p.blob(50, 30, 17, 11, T_SWAMP, true, 0.3);
      p.blob(37, 10, 8, 5, T_FOREST, true);
      p.blob(50, 8, 6, 4, T_FOREST, true);
      p.blob(33, 28, 4, 3, T_ROCK, true);
      break;
    case 'thicket':
      p.noiseForest(22, 0, 78, 60, 0.42, 3);
      p.blob(50, 30, 7, 5, T_SWAMP, true);
      p.blob(50, 4, 4, 2, T_ROCK, true);
      break;
    case 'gorge':
      p.rect(34, 4, 38, 27, T_ROCK, true, 0.2);
      p.rect(48, 12, 52, 24, T_ROCK, true, 0.2);
      p.rect(62, 0, 66, 60, T_FOREST, false, 0.1);
      p.rect(62, 10, 66, 18, T_GROUND); // the single gate
      p.noiseForest(24, 0, 60, 60, 0.18, 5);
      out.gates.push([64, 14]);
      break;
    case 'fortress':
      p.rect(62, 0, 66, 37, T_FOREST, false, 0.05);
      p.rect(62, 37, 100, 41, T_FOREST, false, 0.05);
      p.rect(62, 22, 66, 29, T_GROUND); // gate
      p.rect(34, 4, 37, 22, T_ROCK, true, 0.2);
      p.noiseForest(26, 0, 60, 60, 0.2, 7);
      p.blob(50, 30, 6, 4, T_SWAMP, true);
      out.gates.push([64, 25]);
      break;
    case 'asym': {
      // Not mirrored; favours the enemy: the player base sits in a pocket with two forest-flanked exits and a swamp lane.
      p.blob(38, 38, 7, 6, T_FOREST, false);
      p.blob(24, 26, 6, 5, T_FOREST, false);
      p.blob(40, 50, 6, 4, T_ROCK, false);
      p.blob(33, 30, 9, 4, T_SWAMP, false, 0.3);
      p.blob(47, 24, 8, 5, T_SWAMP, false, 0.3);
      p.noiseForest(26, 20, 52, 60, 0.3, 11);
      p.blob(66, 30, 5, 3, T_ROCK, false);
      p.blob(60, 10, 6, 4, T_FOREST, false);
      out.contested = [[58, 20], [63, 38]];
      out.extraForward = [[62, 24], [66, 36]];
      break;
    }
    case 'random': {
      const n = 5 + Math.floor(rnd(rngw) * 4) + Math.min(6, Math.max(0, level - 7));
      for (let i = 0; i < n; i++) {
        const t = [T_FOREST, T_FOREST, T_ROCK, T_SWAMP][Math.floor(rnd(rngw) * 4)];
        const cx = 24 + rnd(rngw) * 52, cy = 4 + rnd(rngw) * 52;
        p.blob(cx, cy, 4 + rnd(rngw) * 8, 3 + rnd(rngw) * 6, t, rnd(rngw) < 0.5, 0.35);
      }
      p.noiseForest(24, 0, 76, 60, 0.22 + (level % 3) * 0.04, 13);
      if (level % 2 === 0) { out.contested = [[57, 21], [62, 41]]; out.extraForward = [[60, 26]]; }
      break;
    }
  }
  return out;
}

// -------------------------------------------------------------- generation
export interface GenOptions { arena?: boolean; seed?: number }

export function generateMap(level: number, opts: GenOptions = {}): GameMap {
  const def = opts.arena ? { ...levelDef(1), terrain: 'flat' as Terrain, crystals: false } : levelDef(level);
  const seed = (opts.seed ?? level * 7919 + 13) | 0;
  const rngw = makeRng(seed);
  const cells = new Uint8Array(MAP_W * MAP_H);
  const p = new Painter(cells, seed);
  const terr = paintTerrain(p, def.terrain, level, rngw);

  const hq: GameMap['hq'] = [{ ...HQ0 }, terr.enemyHQ ?? { ...HQ1 }];
  const deposits: DepositSpec[] = [];
  const safeAmt = 6000, contAmt = 5000, crystalAmt = 1200;
  for (const [x, y] of SAFE_DEPOSITS) deposits.push({ x, y, type: 'metal', amount: safeAmt, safe: true });
  const enemySafe = terr.enemySafe ?? SAFE_DEPOSITS.map(([x, y]) => mirrorP(x, y));
  for (const [x, y] of enemySafe) deposits.push({ x, y, type: 'metal', amount: Math.round(safeAmt * 1), safe: true });
  for (const [x, y] of terr.contested) {
    deposits.push({ x, y, type: 'metal', amount: contAmt, safe: false });
    const m = mirrorP(x, y);
    if (!(def.terrain === 'asym')) deposits.push({ x: m[0], y: m[1], type: 'metal', amount: contAmt, safe: false });
  }
  if (def.terrain === 'asym') for (const [x, y] of terr.contested) { void x; void y; }
  if (def.crystals) for (const [x, y] of CRYSTALS) {
    deposits.push({ x, y, type: 'crystal', amount: crystalAmt, safe: false });
    const m = mirrorP(x, y);
    deposits.push({ x: m[0], y: m[1], type: 'crystal', amount: crystalAmt, safe: false });
  }

  const pads: Pad[] = [];
  let pid = 0;
  for (const [x, y] of BASE_PADS) pads.push({ id: pid++, x, y, zone: 'base', side: y < hq[0].y ? 'north' : 'south', owner: 0 });
  for (const [x, y] of BASE_PADS) { const [mx, my] = mirrorP(x, y); pads.push({ id: pid++, x: mx, y: my, zone: 'base', side: my < hq[1].y ? 'north' : 'south', owner: 1 }); }
  const fw = [...FORWARD_PADS, ...FORWARD_PADS.map(([x, y]) => mirrorP(x, y)), ...terr.extraForward];
  for (const [x, y] of fw) pads.push({ id: pid++, x, y, zone: 'forward', side: Math.abs(y - MAP_H / 2) < 5 ? 'mid' : y < MAP_H / 2 ? 'north' : 'south', owner: -1 });

  // keep bases, pads and deposits free of obstacles (only a small disk, so wall structures stay intact)
  const protectDisk = (x: number, y: number, r: number): void => { p.disk(x, y, r, T_GROUND); };
  for (const h of hq) protectDisk(h.x, h.y, 14);
  for (const d of deposits) protectDisk(d.x, d.y, 4.2);
  for (const pd of pads) protectDisk(pd.x, pd.y, 3.6);

  const map: GameMap = {
    w: MAP_W, h: MAP_H, seed, level, cells, clearance: new Float32Array(MAP_W * MAP_H), hq, deposits, pads,
    desc: { ru: '', en: '', it: '' }, arena: !!opts.arena,
  };
  ensureConnectivity(map, terr.gates);
  map.clearance = computeClearance(blockedFromCells(map.cells));
  map.desc = describeMap(map, def.terrain);
  return map;
}

function describeMap(map: GameMap, terrain: Terrain): Record<Lang, string> {
  const t: Record<Terrain, Record<Lang, string>> = {
    flat: { ru: 'ровная арена без препятствий', en: 'flat arena, no obstacles', it: 'arena piatta senza ostacoli' },
    groves: { ru: 'две рощи по краям, центр открыт', en: 'two groves at the edges, open centre', it: 'due boschetti ai bordi, centro aperto' },
    corridors: { ru: 'лес делит центр на три коридора (север, центр, юг)', en: 'forest splits the centre into three corridors (north, centre, south)', it: 'la foresta divide il centro in tre corridoi (nord, centro, sud)' },
    swamp: { ru: 'топь в центре замедляет технику, лес по флангам', en: 'central swamp slows vehicles, forest on the flanks', it: 'palude centrale rallenta i mezzi, foresta ai fianchi' },
    thicket: { ru: 'густой лес, кристаллы в центре', en: 'dense forest, crystals in the centre', it: 'foresta fitta, cristalli al centro' },
    gorge: { ru: 'каменные гряды; база врага за лесной стеной с одними воротами', en: 'rock ridges; enemy base behind a forest wall with a single gate', it: 'creste rocciose; base nemica dietro un muro di foresta con un solo varco' },
    fortress: { ru: 'лесная стена с воротами перед базой врага', en: 'forest wall with a gate in front of the enemy base', it: 'muro di foresta con un varco davanti alla base nemica' },
    asym: { ru: 'асимметричная карта, выходы игрока стеснены лесом и топью', en: 'asymmetric map, player exits cramped by forest and swamp', it: 'mappa asimmetrica, uscite del giocatore strette da foresta e palude' },
    random: { ru: `случайная карта, seed ${map.seed}`, en: `random map, seed ${map.seed}`, it: `mappa casuale, seed ${map.seed}` },
  };
  return t[terrain];
}

/** BFS over clearance >= CLEAR_THRESHOLD cells; carve 6-wide corridors until bases and all deposits/pads connect. */
function ensureConnectivity(map: GameMap, gates: [number, number][]): void {
  void gates;
  const targets: { x: number; y: number }[] = [map.hq[1], ...map.deposits.map(d => ({ x: d.x, y: d.y })), ...map.pads.map(p => ({ x: p.x, y: p.y }))];
  for (let iter = 0; iter < 40; iter++) {
    const blocked = blockedFromCells(map.cells);
    const clr = computeClearance(blocked);
    const seen = floodFrom(clr, Math.round(map.hq[0].x), Math.round(map.hq[0].y));
    let fixed = true;
    for (const t of targets) {
      const tx = Math.round(t.x), ty = Math.round(t.y);
      if (seen[idx(tx, ty)]) continue;
      fixed = false;
      // carve from the target to the nearest connected cell
      let best = -1, bd = 1e9;
      for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
        if (!seen[idx(x, y)]) continue;
        const d = (x - tx) ** 2 + (y - ty) ** 2;
        if (d < bd) { bd = d; best = idx(x, y); }
      }
      if (best < 0) best = idx(Math.round(map.hq[0].x), Math.round(map.hq[0].y));
      carve(map.cells, tx, ty, best % MAP_W, Math.floor(best / MAP_W), CORRIDOR_WIDTH);
      break;
    }
    if (fixed) return;
  }
}

function floodFrom(clr: Float32Array, sx: number, sy: number): Uint8Array {
  const seen = new Uint8Array(MAP_W * MAP_H);
  const q = [idx(sx, sy)];
  seen[q[0]] = 1;
  for (let h = 0; h < q.length; h++) {
    const i = q[h], x = i % MAP_W, y = (i / MAP_W) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (!inb(nx, ny)) continue;
      const j = idx(nx, ny);
      if (seen[j] || clr[j] < CLEAR_THRESHOLD) continue;
      seen[j] = 1; q.push(j);
    }
  }
  return seen;
}

function carve(cells: Uint8Array, x0: number, y0: number, x1: number, y1: number, width: number): void {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2 + 1;
  const r = width / 2;
  for (let s = 0; s <= n; s++) {
    const cx = x0 + ((x1 - x0) * s) / n, cy = y0 + ((y1 - y0) * s) / n;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (!inb(x, y)) continue;
      if (Math.abs(x + 0.5 - cx) <= r && Math.abs(y + 0.5 - cy) <= r) {
        const i = idx(x, y);
        if (cells[i] === T_FOREST || cells[i] === T_ROCK) cells[i] = T_GROUND;
      }
    }
  }
}

/** All deposits/pads/HQs reachable from HQ0 through clearance>=CLEAR_THRESHOLD cells (used by tests). */
export function connectivityReport(map: GameMap): { hq1: boolean; deposits: boolean[]; pads: boolean[] } {
  const clr = computeClearance(blockedFromCells(map.cells));
  const seen = floodFrom(clr, Math.round(map.hq[0].x), Math.round(map.hq[0].y));
  const ok = (x: number, y: number): boolean => !!seen[idx(Math.round(x), Math.round(y))];
  return { hq1: ok(map.hq[1].x, map.hq[1].y), deposits: map.deposits.map(d => ok(d.x, d.y)), pads: map.pads.map(p => ok(p.x, p.y)) };
}

export function terrainAt(map: GameMap, x: number, y: number): number {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (!inb(cx, cy)) return T_ROCK;
  return map.cells[idx(cx, cy)];
}
