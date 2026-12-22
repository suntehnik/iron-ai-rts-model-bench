import { FOREST, H, N, ROCK, SWAMP, W } from '../sim/grid.ts';
import type { GameMap } from '../sim/mapgen.ts';
import type { World } from '../sim/world.ts';
import { fromR, toR } from '../render/ground.ts';
import { GY } from '../render/ink.ts';
import type { Scene } from '../render/scene.ts';

const RX1 = toR(W, H)[0], RY0 = toR(W, 0)[1], RY1 = toR(0, H)[1], SPAN_X = RX1, SPAN_Y = RY1 - RY0;
interface Fit { s: number; ox: number; oy: number }
const fit = (w: number, h: number, pad: number): Fit => { const s = Math.min((w - pad * 2) / SPAN_X, (h - pad * 2) / SPAN_Y); return { s, ox: (w - SPAN_X * s) / 2, oy: (h - SPAN_Y * s) / 2 - RY0 * s }; };
function affine(g: CanvasRenderingContext2D, f: Fit): void { const [a, b] = toR(1, 0), [c, d] = toR(0, 1); g.setTransform(a * f.s, b * f.s, c * f.s, d * f.s, f.ox, f.oy); }
const RGB: Record<number, [number, number, number]> = { [FOREST]: [52, 92, 68], [ROCK]: [112, 116, 126], [SWAMP]: [74, 96, 104] };
function terrain(map: GameMap): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d')!, im = g.createImageData(W, H);
  for (let i = 0; i < N; i++) { const q = RGB[map.grid.type[i]!] ?? [44, 54, 66]; im.data.set([...q, 255], i * 4); }
  g.putImageData(im, 0, 0); return c;
}
/** Статичная миниатюра карты для экрана выбора уровня. */
export function thumb(map: GameMap, w: number, h: number): HTMLCanvasElement {
  const d = Math.min(2, window.devicePixelRatio || 1), c = document.createElement('canvas'); c.width = w * d; c.height = h * d; c.style.width = w + 'px'; c.style.height = h + 'px';
  const g = c.getContext('2d')!, f = fit(c.width, c.height, 5 * d); affine(g, f); g.imageSmoothingEnabled = false; g.drawImage(terrain(map), 0, 0);
  const dot = (x: number, y: number, r: number, col: string): void => { g.fillStyle = col; g.fillRect(x - r, y - r, r * 2, r * 2); };
  for (const q of map.deposits) dot(q.x, q.y, 1.6, q.kind === 'metal' ? '#ffc43a' : '#c38bff');
  dot(map.hq[0].x, map.hq[0].y, 4, '#25d3d0'); dot(map.hq[1].x, map.hq[1].y, 4, '#ff7a35');
  return c;
}
export class Minimap {
  canvas: HTMLCanvasElement; private g: CanvasRenderingContext2D; private land: HTMLCanvasElement | null = null; private fogC = document.createElement('canvas'); private world: World | null = null; private pings: { x: number; y: number; t: number }[] = [];
  constructor(scene: () => Scene) {
    this.canvas = document.createElement('canvas'); this.g = this.canvas.getContext('2d')!; this.fogC.width = W; this.fogC.height = H;
    const go = (e: PointerEvent): void => { const r = this.canvas.getBoundingClientRect(), f = fit(r.width, r.height, 7), [x, y] = fromR((e.clientX - r.left - f.ox) / f.s, (e.clientY - r.top - f.oy) / f.s); scene().lookAt(x, y); };
    this.canvas.addEventListener('pointerdown', (e) => { this.canvas.setPointerCapture(e.pointerId); go(e); });
    this.canvas.addEventListener('pointermove', (e) => { if (e.buttons & 1) go(e); });
  }
  setWorld(w: World): void { this.world = w; this.land = terrain(w.map); this.pings = []; }
  ping(x: number, y: number): void { this.pings.push({ x, y, t: performance.now() }); if (this.pings.length > 6) this.pings.shift(); }
  draw(sc: Scene): void {
    const w = this.world, g = this.g, d = Math.min(2, window.devicePixelRatio || 1), cw = Math.round(this.canvas.clientWidth * d), ch = Math.round(this.canvas.clientHeight * d); if (!w || !this.land || !cw) return;
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    const f = fit(cw, ch, 7 * d), me = sc.viewer; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch); affine(g, f); g.imageSmoothingEnabled = false; g.drawImage(this.land, 0, 0);
    const S = me < 0 ? null : w.sides[me as 0 | 1];
    if (S && w.cfg.fog) { const q = this.fogC.getContext('2d')!, im = q.createImageData(W, H); for (let i = 0; i < N; i++) { im.data[i * 4] = 10; im.data[i * 4 + 1] = 14; im.data[i * 4 + 2] = 24; im.data[i * 4 + 3] = S.vis[i] ? 0 : S.explored[i] ? 90 : 165; } q.putImageData(im, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(this.fogC, 0, 0); }
    g.setTransform(1, 0, 0, 1, 0, 0);
    const P = (x: number, y: number): [number, number] => { const [a, b] = toR(x, y); return [a * f.s + f.ox, b * f.s + f.oy]; }, sq = (x: number, y: number, r: number, c: string): void => { const [a, b] = P(x, y), q = Math.max(1.2 * d, r * f.s); g.fillStyle = c; g.fillRect(a - q, b - q, q * 2, q * 2); };
    for (const q of w.deposits) if (q.left > 0) sq(q.x, q.y, 1, q.kind === 'metal' ? '#ffc43a' : '#c38bff');
    for (const b of w.buildings) sq(b.x, b.y, b.type === 'hq' ? 3.4 : b.r * 0.62, b.side ? (b.done ? '#ff7a35' : '#8a4a26') : b.done ? '#25d3d0' : '#1c7f86');
    for (const u of w.units) if (me < 0 || u.side === me || sc.visible(u.x, u.y)) sq(u.x, u.y, u.kind === 'worker' ? 0.6 : 0.5 + u.r * 0.45, u.side ? '#ff9a62' : '#8ffaf4');
    const now = performance.now(); this.pings = this.pings.filter((p) => now - p.t < 2400);
    for (const p of this.pings) { const [a, b] = P(p.x, p.y), u = ((now - p.t) % 800) / 800; g.strokeStyle = `rgba(255,90,60,${1 - u})`; g.lineWidth = 2 * d; g.beginPath(); g.arc(a, b, (3 + u * 14) * d, 0, 7); g.stroke(); }
    const c = sc.cam, hx = sc.vw / 2 / c.z, hy = sc.vh / 2 / (c.z * GY), X = (v: number): number => v * f.s + f.ox, Y = (v: number): number => v * f.s + f.oy, k = 0.16;
    g.save(); g.beginPath(); g.rect(2 * d, 2 * d, cw - 4 * d, ch - 4 * d); g.clip(); g.strokeStyle = 'rgba(226,246,255,.9)'; g.lineWidth = 1.3 * d; g.beginPath(); g.moveTo(X(c.rx - hx), Y(c.ry - hy)); g.lineTo(X(c.rx + hx), Y(c.ry - hy)); g.lineTo(X(c.rx + hx * (1 - k)), Y(c.ry + hy)); g.lineTo(X(c.rx - hx * (1 - k)), Y(c.ry + hy)); g.closePath(); g.stroke(); g.restore();
  }
}
