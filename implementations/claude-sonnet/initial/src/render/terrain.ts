// Terrain pre-rendering: ground texture (offscreen), props (trees / boulders) as depth-sorted sprites.
import type { GameMap } from '../sim/types.ts';
import { MAP_W, MAP_H, T_FOREST, T_ROCK, T_SWAMP } from '../sim/types.ts';
import { TW, TH } from './iso.ts';
import { hash2 } from '../sim/rng.ts';

export const GROUND_OX = (MAP_H * TW) / 2; // world-x offset so that canvas x >= 0
export const GROUND_W = ((MAP_W + MAP_H) * TW) / 2;
export const GROUND_H = ((MAP_W + MAP_H) * TH) / 2;

function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, w = 1, h = 1): void {
  // cell-space rect -> iso diamond path (canvas coordinates incl. offset)
  const p = (cx: number, cy: number): [number, number] => [GROUND_OX + (cx - cy) * (TW / 2), (cx + cy) * (TH / 2)];
  const a = p(x, y), b = p(x + w, y), c = p(x + w, y + h), d = p(x, y + h);
  ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.closePath();
}

const SAND: [number, number, number] = [232, 212, 176];

export function buildGround(map: GameMap): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = GROUND_W; cv.height = GROUND_H;
  const ctx = cv.getContext('2d')!;
  const seed = map.seed;
  // base sand
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    const t = map.cells[y * MAP_W + x];
    const n = hash2(x, y, seed + 5) * 0.06 + hash2(Math.floor(x / 4), Math.floor(y / 4), seed + 9) * 0.07;
    let c: [number, number, number] = [SAND[0] - n * 90, SAND[1] - n * 95, SAND[2] - n * 105];
    if (t === T_FOREST) c = [150 - n * 50, 150 - n * 40, 96 - n * 30];
    else if (t === T_ROCK) c = [196 - n * 70, 180 - n * 70, 150 - n * 70];
    else if (t === T_SWAMP) c = [92 + n * 40, 126 + n * 40, 104 + n * 20];
    ctx.fillStyle = `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
    diamond(ctx, x, y, 1.04, 1.04);
    ctx.fill();
  }
  // sand speckles / patches
  for (let i = 0; i < 1400; i++) {
    const x = hash2(i, 1, seed) * MAP_W, y = hash2(i, 2, seed) * MAP_H;
    const t = map.cells[Math.floor(y) * MAP_W + Math.floor(x)];
    if (t !== 0) continue;
    ctx.fillStyle = hash2(i, 3, seed) < 0.5 ? 'rgba(160,128,84,0.16)' : 'rgba(255,244,214,0.22)';
    const r = 0.15 + hash2(i, 4, seed) * 0.35;
    diamond(ctx, x, y, r * 1.6, r);
    ctx.fill();
  }
  // swamp puddles
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    if (map.cells[y * MAP_W + x] !== T_SWAMP) continue;
    if (hash2(x, y, seed + 21) < 0.3) { ctx.fillStyle = 'rgba(40,84,92,0.55)'; diamond(ctx, x + 0.15, y + 0.2, 0.7, 0.5); ctx.fill(); }
    if (hash2(x, y, seed + 22) < 0.12) { ctx.fillStyle = 'rgba(190,230,210,0.35)'; diamond(ctx, x + 0.35, y + 0.35, 0.3, 0.2); ctx.fill(); }
  }
  // soft grid
  ctx.strokeStyle = 'rgba(120,92,58,0.10)'; ctx.lineWidth = 1;
  for (let x = 0; x <= MAP_W; x += 5) { diamond(ctx, x, 0, 0, MAP_H); ctx.stroke(); }
  for (let y = 0; y <= MAP_H; y += 5) { diamond(ctx, 0, y, MAP_W, 0); ctx.stroke(); }
  // construction pads (paved plates)
  for (const p of map.pads) {
    const s = 4;
    diamond(ctx, p.x - s / 2 - 0.25, p.y - s / 2 - 0.25, s + 0.5, s + 0.5);
    ctx.fillStyle = p.zone === 'base' ? (p.owner === 0 ? 'rgba(70,150,160,0.28)' : 'rgba(210,110,60,0.28)') : 'rgba(110,110,120,0.28)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,70,80,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
    // corner marks
    ctx.strokeStyle = 'rgba(240,190,50,0.75)'; ctx.lineWidth = 2;
    for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const bx = p.x + (cx * s) / 2, by = p.y + (cy * s) / 2;
      const a = (px: number, py: number): [number, number] => [GROUND_OX + (px - py) * (TW / 2), (px + py) * (TH / 2)];
      const o = a(bx, by), h = a(bx - cx * 0.7, by), v = a(bx, by - cy * 0.7);
      ctx.beginPath(); ctx.moveTo(h[0], h[1]); ctx.lineTo(o[0], o[1]); ctx.lineTo(v[0], v[1]); ctx.stroke();
    }
  }
  // map border
  ctx.strokeStyle = 'rgba(60,44,28,0.5)'; ctx.lineWidth = 6;
  diamond(ctx, 0, 0, MAP_W, MAP_H); ctx.stroke();
  return cv;
}

// ---------------------------------------------------------------- props
export interface Prop { x: number; y: number; key: number; spr: HTMLCanvasElement; ox: number; oy: number; kind: 'tree' | 'rock' }

function outline(ctx: CanvasRenderingContext2D, w = 2): void { ctx.lineWidth = w; ctx.strokeStyle = '#1b2a1c'; ctx.lineJoin = 'round'; ctx.stroke(); }

function treeSprite(v: number): { c: HTMLCanvasElement; ox: number; oy: number } {
  const c = document.createElement('canvas'); c.width = 72; c.height = 92;
  const ctx = c.getContext('2d')!;
  const ox = 36, oy = 80;
  // shadow
  ctx.fillStyle = 'rgba(40,40,20,0.28)'; ctx.beginPath(); ctx.ellipse(ox + 4, oy, 22, 8, 0, 0, Math.PI * 2); ctx.fill();
  // trunk
  ctx.fillStyle = '#7a5434'; ctx.beginPath(); ctx.roundRect(ox - 5, oy - 26, 10, 28, 3); ctx.fill(); outline(ctx);
  const greens = [['#5fbf5a', '#2f8a3e'], ['#74c95b', '#3a9544'], ['#4fb06a', '#26774a'], ['#8bcf5a', '#4a9a3a']][v % 4];
  const blobs: [number, number, number][] = v % 2 ? [[0, -52, 20], [-14, -38, 16], [14, -38, 16], [0, -30, 18]] : [[0, -56, 17], [-15, -42, 17], [15, -42, 17], [0, -32, 20]];
  for (const [dx, dy, r] of blobs) {
    const g = ctx.createRadialGradient(ox + dx - r * 0.3, oy + dy - r * 0.4, r * 0.2, ox + dx, oy + dy, r);
    g.addColorStop(0, greens[0]); g.addColorStop(1, greens[1]);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ox + dx, oy + dy, r, 0, Math.PI * 2); ctx.fill(); outline(ctx, 2);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.beginPath(); ctx.ellipse(ox - 6, oy - 58, 7, 4, -0.5, 0, Math.PI * 2); ctx.fill();
  return { c, ox, oy };
}

function rockSprite(v: number): { c: HTMLCanvasElement; ox: number; oy: number } {
  const c = document.createElement('canvas'); c.width = 76; c.height = 64;
  const ctx = c.getContext('2d')!;
  const ox = 38, oy = 52;
  ctx.fillStyle = 'rgba(40,40,30,0.3)'; ctx.beginPath(); ctx.ellipse(ox + 4, oy, 26, 9, 0, 0, Math.PI * 2); ctx.fill();
  const shapes: [number, number][][] = [
    [[-24, 0], [-20, -20], [-6, -34], [12, -30], [24, -12], [22, 2], [0, 6]],
    [[-26, 0], [-22, -14], [-8, -24], [6, -36], [20, -22], [26, -4], [10, 6]],
    [[-22, 2], [-24, -16], [-10, -28], [8, -26], [22, -18], [24, 0], [2, 8]],
  ][v % 3];
  const g = ctx.createLinearGradient(ox - 20, oy - 36, ox + 24, oy);
  g.addColorStop(0, '#c9c4b8'); g.addColorStop(1, '#797c84');
  ctx.fillStyle = g; ctx.beginPath(); shapes.forEach(([x, y], i) => (i ? ctx.lineTo(ox + x, oy + y) : ctx.moveTo(ox + x, oy + y))); ctx.closePath(); ctx.fill();
  ctx.lineWidth = 2.5; ctx.strokeStyle = '#2b2d33'; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.beginPath(); ctx.moveTo(ox - 14, oy - 14); ctx.lineTo(ox - 4, oy - 28); ctx.lineTo(ox + 6, oy - 20); ctx.lineTo(ox - 6, oy - 10); ctx.fill();
  ctx.strokeStyle = 'rgba(30,30,40,0.5)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(ox + 2, oy - 20); ctx.lineTo(ox + 8, oy - 6); ctx.stroke();
  return { c, ox, oy };
}

export function buildProps(map: GameMap): Prop[] {
  const trees = [0, 1, 2, 3].map(treeSprite), rocks = [0, 1, 2].map(rockSprite);
  const out: Prop[] = [];
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    const t = map.cells[y * MAP_W + x];
    if (t !== T_FOREST && t !== T_ROCK) continue;
    const jx = (hash2(x, y, 31) - 0.5) * 0.5, jy = (hash2(x, y, 32) - 0.5) * 0.5;
    const px = x + 0.5 + jx, py = y + 0.5 + jy;
    if (t === T_FOREST) { const s = trees[Math.floor(hash2(x, y, 33) * 4)]; out.push({ x: px, y: py, key: px + py, spr: s.c, ox: s.ox, oy: s.oy, kind: 'tree' }); }
    else { const s = rocks[Math.floor(hash2(x, y, 34) * 3)]; out.push({ x: px, y: py, key: px + py, spr: s.c, ox: s.ox, oy: s.oy, kind: 'rock' }); }
  }
  out.sort((a, b) => a.key - b.key);
  return out;
}
