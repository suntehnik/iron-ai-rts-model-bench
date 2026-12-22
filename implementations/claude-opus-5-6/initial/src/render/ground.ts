import { FOREST, H, ROCK, SWAMP, W, type Grid } from '../sim/grid.ts';
import type { GameMap } from '../sim/mapgen.ts';
import { Rng } from '../sim/rng.ts';
import { GY, VIEW_YAW } from './ink.ts';

const C = Math.cos(VIEW_YAW), S = Math.sin(VIEW_YAW);
/** Плоскость экрана: карта, повёрнутая на VIEW_YAW и сжатая по вертикали на GY. */
export const toR = (x: number, y: number): [number, number] => [x * C + y * S, -x * S + y * C];
export const fromR = (rx: number, ry: number): [number, number] => [rx * C - ry * S, rx * S + ry * C];
export const MARGIN = 9;
export const BOUNDS = { x0: -MARGIN, x1: W * C + H * S + MARGIN, y0: -W * S - MARGIN, y1: H * C + MARGIN }; // в повёрнутых единицах
export const GPX = 20; // пикселей земли на единицу
export const OUTSIDE = '#cdb48d';

const NN = 256;
const tex = ((): Float32Array => {
  const r = new Rng(77), base = (n: number): ((x: number, y: number) => number) => { const g = new Float32Array(n * n).map(() => r.next()); return (x, y) => { const u = (x / NN) * n, v = (y / NN) * n, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, q = a * a * (3 - 2 * a), w = b * b * (3 - 2 * b), at = (p: number, o: number): number => g[(o % n) * n + (p % n)]!; return (at(i, j) * (1 - q) + at(i + 1, j) * q) * (1 - w) + (at(i, j + 1) * (1 - q) + at(i + 1, j + 1) * q) * w; }; };
  const l = [base(8), base(16), base(32), base(64)], t = new Float32Array(NN * NN);
  for (let y = 0; y < NN; y++) for (let x = 0; x < NN; x++) t[y * NN + x] = l[0]!(x, y) * 0.42 + l[1]!(x, y) * 0.28 + l[2]!(x, y) * 0.18 + l[3]!(x, y) * 0.12;
  return t;
})();
const ns = (x: number, y: number): number => tex[((y | 0) & 255) * NN + ((x | 0) & 255)]!;

function mask(g: Grid, t: number): Float32Array { const m = new Float32Array((W + 2) * (H + 2)); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (g.type[y * W + x] === t) m[(y + 1) * (W + 2) + x + 1] = 1; return m; }
const smp = (m: Float32Array, x: number, y: number): number => {
  const u = Math.max(0, Math.min(W + 0.999, x + 0.5)), v = Math.max(0, Math.min(H + 0.999, y + 0.5)), i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * (W + 2) + i;
  return (m[k]! * (1 - a) + m[k + 1]! * a) * (1 - b) + (m[k + W + 2]! * (1 - a) + m[k + W + 3]! * a) * b;
};
/** Рисует землю один раз на матч: песок, почву под лесом и скалами, топь с берегом, площадки и мелкие камни. */
export function paintGround(map: GameMap): HTMLCanvasElement {
  const q = GPX / 2, w = Math.ceil((BOUNDS.x1 - BOUNDS.x0) * q), h = Math.ceil((BOUNDS.y1 - BOUNDS.y0) * GY * q);
  const lo = document.createElement('canvas'); lo.width = w; lo.height = h;
  const lg = lo.getContext('2d')!, im = lg.createImageData(w, h), D = im.data, mf = mask(map.grid, FOREST), mr = mask(map.grid, ROCK), ms = mask(map.grid, SWAMP);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const rx = BOUNDS.x0 + i / q, ry = BOUNDS.y0 + j / (q * GY), x = rx * C - ry * S, y = rx * S + ry * C;
    const n = ns(x * 2.2 + 400, y * 2.2 + 400), f = ns(x * 9 + 900, y * 9 + 900), grain = ((i * 73 + j * 151) % 17) / 17;
    let R = 234, G = 214, B = 180;
    const v = (n - 0.5) * 30 + (f - 0.5) * 10 + (grain - 0.5) * 3; R += v; G += v * 0.95; B += v * 0.85;
    const out = Math.max(-x, x - W, -y, y - H);
    if (out < 1) {
      const e = (f - 0.5) * 0.9, fo = smp(mf, x, y) + e * 0.7, ro = smp(mr, x, y) + e * 0.7, sw = smp(ms, x, y) + e * 0.55;
      if (fo > 0.2) { const k = Math.min(1, (fo - 0.2) * 2.2) * 0.75; R += (142 - R) * k; G += (140 - G) * k; B += (92 - B) * k; }
      if (ro > 0.2) { const k = Math.min(1, (ro - 0.2) * 2) * 0.6; R += (176 - R) * k; G += (160 - G) * k; B += (142 - B) * k; }
      if (sw > 0.5) { const k = Math.min(1, (sw - 0.5) * 3.2), rp = Math.sin(x * 1.7 + n * 22) * Math.sin(y * 2.3 + f * 14) > 0.72 ? 26 : 0; R = 128 - 40 * k + rp + v * 0.5; G = 140 - 14 * k + rp + v * 0.5; B = 104 + 8 * k + rp + v * 0.4; }
      else if (sw > 0.3) { const k = (sw - 0.3) / 0.2; R += (134 - R) * k * 0.85; G += (112 - G) * k * 0.85; B += (80 - B) * k * 0.85; }
    }
    if (out > 0) { const k = Math.min(1, out / 1.2) * 0.75 + Math.min(1, out / MARGIN) * 0.25; R += (205 - R) * k; G += (180 - G) * k; B += (141 - B) * k; }
    const o = (j * w + i) * 4; D[o] = R; D[o + 1] = G; D[o + 2] = B; D[o + 3] = 255;
  }
  lg.putImageData(im, 0, 0);
  const c = document.createElement('canvas'); c.width = w * 2; c.height = h * 2;
  const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(lo, 0, 0, w * 2, h * 2);
  const r = new Rng(map.seed * 7 + 3), P = (x: number, y: number): [number, number] => { const [a, b] = toR(x, y); return [(a - BOUNDS.x0) * GPX, (b - BOUNDS.y0) * GY * GPX]; };
  // Граница поля боя.
  g.strokeStyle = 'rgba(120,84,48,.45)'; g.lineWidth = 2.2; g.setLineDash([16, 11]); g.beginPath();
  for (const [i, [x, y]] of ([[0, 0], [W, 0], [W, H], [0, H]] as const).entries()) { const p = P(x, y); if (i) g.lineTo(...p); else g.moveTo(...p); }
  g.closePath(); g.stroke(); g.setLineDash([]);
  // Камешки, трещины и пучки сухой травы.
  for (let i = 0; i < 1500; i++) {
    const x = r.range(-6, W + 6), y = r.range(-6, H + 6), [a, b] = P(x, y), k = r.next(), cell = x > 0 && y > 0 && x < W && y < H ? map.grid.type[(y | 0) * W + (x | 0)] : 0;
    if (cell === SWAMP) { if (k < 0.6) { g.strokeStyle = k < 0.3 ? '#6d7a3c' : '#8c9250'; g.lineWidth = 1.6; g.beginPath(); for (let q2 = -1; q2 < 3; q2++) { g.moveTo(a + q2 * 2.5, b); g.lineTo(a + q2 * 3.6, b - r.range(6, 13)); } g.stroke(); } continue; }
    if (k < 0.62) { const s = r.range(0.8, 2.6); g.fillStyle = 'rgba(96,68,46,.35)'; g.beginPath(); g.ellipse(a - 1, b + 1, s * 1.5, s, 0, 0, 7); g.fill(); g.fillStyle = k < 0.3 ? '#cbb491' : '#b7a083'; g.beginPath(); g.ellipse(a, b, s * 1.2, s * 0.85, 0, 0, 7); g.fill(); }
    else if (k < 0.8) { g.strokeStyle = 'rgba(140,104,66,.28)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(a, b); let px = a, py = b; for (let q2 = 0; q2 < 4; q2++) { px += r.range(3, 11); py += r.range(-4, 4); g.lineTo(px, py); } g.stroke(); }
    else if (k < 0.9) { g.strokeStyle = 'rgba(140,128,66,.75)'; g.lineWidth = 1.3; g.beginPath(); for (let q2 = -2; q2 < 3; q2++) { g.moveTo(a, b); g.lineTo(a + q2 * 2.4, b - r.range(4, 8)); } g.stroke(); }
  }
  // Площадки под строительство: свои и передовые.
  for (const p of map.pads) if (p.side !== 1) {
    const R = p.big ? 3.3 : 2; g.save();
    const [a, b] = P(p.x, p.y); g.translate(a, b); g.scale(1, GY); g.rotate(0.7); const s = R * GPX;
    g.fillStyle = 'rgba(120,104,92,.16)'; g.strokeStyle = 'rgba(104,82,62,.42)'; g.lineWidth = 2; g.fillRect(-s, -s, s * 2, s * 2); g.setLineDash([9, 7]); g.strokeRect(-s, -s, s * 2, s * 2); g.setLineDash([]);
    g.fillStyle = 'rgba(104,82,62,.4)'; g.fillRect(-7, -1.5, 14, 3); g.fillRect(-1.5, -7, 3, 14); g.restore();
  }
  // Накатанные дороги базы: штаб — завод — электростанция.
  g.globalCompositeOperation = 'multiply'; g.lineCap = 'round';
  for (const s of [0, 1] as const) for (const t of [map.factory[s], map.power[s], ...map.deposits.filter((d) => d.home === s)]) { const a = P(map.hq[s].x, map.hq[s].y), b = P(t.x, t.y); for (const [lw, al] of [[34, 0.05], [20, 0.06]] as const) { g.strokeStyle = `rgba(150,108,66,${al * 2})`; g.lineWidth = lw; g.beginPath(); g.moveTo(...a); g.quadraticCurveTo((a[0] + b[0]) / 2 + 14, (a[1] + b[1]) / 2 + 18, ...b); g.stroke(); } }
  g.globalCompositeOperation = 'source-over';
  return c;
}
