import { Rng } from '../sim/rng.ts';
import { GY, GZ } from './ink.ts';

/** Частицы и вспышки. Чисто визуальный слой: на бой не влияет и берёт случайность из собственного генератора. */
type Kind = 'smoke' | 'dust' | 'burst' | 'flash' | 'flame' | 'spark' | 'chunk' | 'ring' | 'beam' | 'spit';
interface P { k: Kind; x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; life: number; s0: number; s1: number; rot: number; vr: number; v: number; x2: number; y2: number; z2: number; col: number }
const rnd = new Rng(4242), R = (a: number, b: number): number => rnd.range(a, b);
const cv = (w: number, h: number, f: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement => { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d')!); return c; };

function puff(cols: [string, string, string], seed: number): HTMLCanvasElement {
  return cv(96, 96, (g) => {
    const r = new Rng(seed), b: [number, number, number][] = [[48, 50, 24]];
    for (let i = 0; i < 7; i++) { const a = (i / 7) * 6.28 + r.range(-0.3, 0.3); b.push([48 + Math.cos(a) * r.range(15, 21), 49 + Math.sin(a) * r.range(13, 18), r.range(12, 18)]); }
    const blob = (dx: number, dy: number, k: number): void => { g.beginPath(); for (const [x, y, q] of b) { g.moveTo(x + dx + q * k, y + dy); g.arc(x + dx, y + dy, q * k, 0, 7); } g.fill(); };
    g.fillStyle = cols[0]; blob(0, 0, 1.1); g.fillStyle = cols[1]; blob(0, 0, 0.98); g.save(); g.beginPath(); for (const [x, y, q] of b) { g.moveTo(x + q, y); g.arc(x, y, q * 0.98, 0, 7); } g.clip(); g.fillStyle = cols[2]; blob(5, -8, 0.78); g.restore();
  });
}
function star(seed: number, cols: string[]): HTMLCanvasElement {
  return cv(160, 160, (g) => {
    const r = new Rng(seed), n = 13, a0 = r.range(0, 1), rays = Array.from({ length: n * 2 }, (_, i) => (i % 2 ? r.range(24, 34) : r.range(48, 78)));
    cols.forEach((c, q) => { const k = [1, 0.8, 0.58, 0.36][q]!; g.fillStyle = c; g.beginPath(); rays.forEach((l, i) => { const a = a0 + (i / (n * 2)) * 6.2832; g.lineTo(80 + Math.cos(a) * l * k, 80 + Math.sin(a) * l * k); }); g.closePath(); g.fill(); });
  });
}
const glow = (stops: [number, string][]): HTMLCanvasElement => cv(128, 128, (g) => { const q = g.createRadialGradient(64, 64, 0, 64, 64, 64); for (const [a, c] of stops) q.addColorStop(a, c); g.fillStyle = q; g.fillRect(0, 0, 128, 128); });
export const SIDE_FX = [{ core: '#f2fdff', mid: '#6fd4ff', rim: '#2f8dff' }, { core: '#fff6e0', mid: '#ff9a5c', rim: '#ff3b26' }] as const;

export class Fx {
  private list: P[] = []; flash = 0; shake = 0;
  private smoke = [1, 2, 3].map((s) => puff(['rgba(38,34,40,.85)', '#5b5458', '#857b78'], s)); private dustS = [4, 5].map((s) => puff(['rgba(176,140,98,.5)', 'rgba(214,184,140,.85)', 'rgba(238,216,178,.9)'], s));
  private fire = [6, 7].map((s) => puff(['rgba(196,58,18,.95)', '#ff9226', '#ffe27a'], s)); private stars = [8, 9, 10].map((s) => star(s, ['#d9481c', '#ff8a1e', '#ffd34a', '#fffbe6']));
  private bstar = [11, 12].map((s) => star(s, ['#2468d8', '#4fb4ff', '#b8ecff', '#ffffff'])); private pstar = [13, 14].map((s) => star(s, ['#5a2ac8', '#9a6bff', '#dcc4ff', '#ffffff']));
  readonly glows = [glow([[0, 'rgba(235,252,255,1)'], [0.22, 'rgba(120,214,255,.95)'], [0.5, 'rgba(52,140,255,.4)'], [1, 'rgba(40,110,255,0)']]), glow([[0, 'rgba(255,250,225,1)'], [0.22, 'rgba(255,160,90,.95)'], [0.5, 'rgba(255,66,36,.42)'], [1, 'rgba(255,40,20,0)']]), glow([[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(196,150,255,.95)'], [0.6, 'rgba(130,70,255,.4)'], [1, 'rgba(110,40,255,0)']])];
  private warm = glow([[0, 'rgba(255,220,130,.75)'], [0.4, 'rgba(255,150,50,.32)'], [1, 'rgba(255,120,30,0)']]);
  get count(): number { return this.list.length; }
  clear(): void { this.list.length = 0; }
  private add(k: Kind, x: number, y: number, z: number, o: Partial<P>): void {
    if (this.list.length > 700 && (k === 'dust' || k === 'spark')) return;
    if (this.list.length > 1100) this.list.shift();
    this.list.push({ k, x, y, z, vx: 0, vy: 0, vz: 0, t: 0, life: 1, s0: 1, s1: 1, rot: 0, vr: 0, v: rnd.int(0, 97), x2: 0, y2: 0, z2: 0, col: 0, ...o });
  }
  dust(x: number, y: number, s: number): void { this.add('dust', x + R(-0.3, 0.3), y + R(-0.2, 0.2), 0.15, { vx: R(-0.3, 0.3), vy: R(-0.2, 0.2), vz: R(0.2, 0.5), life: R(0.5, 0.95), s0: s * 0.5, s1: s * 1.35, rot: R(0, 6), vr: R(-0.6, 0.6) }); }
  puffs(x: number, y: number, z: number, n: number, s: number, life = 1.4): void { for (let i = 0; i < n; i++) this.add('smoke', x + R(-s, s) * 0.5, y + R(-s, s) * 0.35, z + R(0, s * 0.4), { vx: R(-0.8, 0.8) * s, vy: R(-0.5, 0.5) * s, vz: R(0.5, 1.5) * s, life: life * R(0.7, 1.25), s0: s * R(0.45, 0.7), s1: s * R(1.1, 1.7), rot: R(0, 6), vr: R(-0.7, 0.7) }); }
  spit(x: number, y: number, z: number, side: number): void { this.add('spit', x, y, z, { life: 0.09, s0: 1, s1: 1.4, col: side }); }
  muzzle(x: number, y: number, z: number, ang: number, s: number, side: number): void { this.add('flash', x, y, z, { life: 0.11, s0: s, s1: s * 1.35, rot: ang, col: side }); }
  sparks(x: number, y: number, z: number, n: number, s: number, col = 0): void { for (let i = 0; i < n; i++) { const a = R(0, 6.28), v = R(2, 8) * s; this.add('spark', x, y, z, { vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: R(1, 6) * s, life: R(0.16, 0.42), s0: R(0.12, 0.3) * s, col }); } }
  chunks(x: number, y: number, z: number, n: number, s: number, col: number): void { for (let i = 0; i < n; i++) { const a = R(0, 6.28), v = R(1.4, 6) * s; this.add('chunk', x, y, z, { vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: R(3, 8.5) * Math.sqrt(s), life: R(0.7, 1.5), s0: R(0.07, 0.17) * s, rot: R(0, 6), vr: R(-9, 9), col }); } }
  boom(x: number, y: number, z: number, s: number, kind = 'shell'): void {
    this.add('burst', x, y, z, { life: 0.2 + s * 0.06, s0: s * 0.9, s1: s * 1.75, rot: R(0, 6), col: kind === 'plasma' ? 2 : kind === 'rail' ? 1 : 0 });
    if (s > 0.8) this.add('ring', x, y, 0.05, { life: 0.35, s0: s * 0.6, s1: s * 2.6 });
    for (let i = 0; i < 2 + s * 2; i++) this.add('flame', x + R(-s, s) * 0.4, y + R(-s, s) * 0.3, z + R(0, 0.5) * s, { vx: R(-2, 2) * s, vy: R(-1.4, 1.4) * s, vz: R(0.6, 2.4) * s, life: R(0.18, 0.42), s0: s * 0.5, s1: s * R(0.7, 1.1), rot: R(0, 6) });
    this.puffs(x, y, z + 0.2, Math.ceil(1 + s * 2.2), s * 0.85); this.sparks(x, y, z, Math.ceil(4 + s * 5), 0.7 + s * 0.35);
  }
  flame(x: number, y: number, z: number, tx: number, ty: number): void { for (let i = 0; i < 2; i++) { const life = R(0.3, 0.42); this.add('flame', x, y, z, { vx: (tx - x) / life + R(-1.1, 1.1), vy: (ty - y) / life + R(-0.9, 0.9), vz: R(-0.6, 0.6), life, s0: 0.22, s1: R(0.9, 1.35), rot: R(0, 6), vr: R(-4, 4) }); } }
  beam(x: number, y: number, z: number, x2: number, y2: number, z2: number, side: number, rail: boolean): void { this.add('beam', x, y, z, { x2, y2, z2, life: rail ? 0.38 : 0.13, s0: rail ? 0.2 : 0.11, s1: rail ? 0.05 : 0.07, col: rail ? 2 : side }); }

  step(dt: number): void {
    let n = 0;
    for (const p of this.list) {
      p.t += dt; if (p.t >= p.life) continue;
      const drag = p.k === 'smoke' || p.k === 'dust' ? Math.exp(-2.2 * dt) : p.k === 'flame' ? Math.exp(-1.6 * dt) : 1;
      p.vx *= drag; p.vy *= drag; if (p.k === 'chunk' || p.k === 'spark') p.vz -= 15 * dt; else p.vz *= drag;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rot += p.vr * dt;
      if (p.z < 0 && p.k === 'chunk') { p.z = 0; p.vz *= -0.35; p.vx *= 0.5; p.vy *= 0.5; p.vr *= 0.4; }
      this.list[n++] = p;
    }
    this.list.length = n;
    this.shake = Math.max(0, this.shake - dt * 2.6);
  }
  /** Координаты уже повёрнуты на угол вида; z — высота. low — слой под машинами. */
  draw(g: CanvasRenderingContext2D, X: (rx: number) => number, Y: (ry: number, z: number) => number, Z: number, low: boolean, vw: number, vh: number): void {
    for (const p of this.list) {
      if ((p.k === 'dust' || p.k === 'ring') !== low) continue;
      const u = p.t / p.life, s = (p.s0 + (p.s1 - p.s0) * (1 - (1 - u) * (1 - u))) * Z, x = X(p.x), y = Y(p.y, p.z);
      if (p.k !== 'beam' && (x < -120 || y < -120 || x > vw + 120 || y > vh + 120)) continue;
      const img = (i: CanvasImageSource, k: number): void => { g.setTransform(Math.cos(p.rot) * k, Math.sin(p.rot) * k, -Math.sin(p.rot) * k, Math.cos(p.rot) * k, x, y); };
      switch (p.k) {
        case 'smoke': g.globalAlpha = Math.min(1, (1 - u) * 1.5) * 0.72; { const i = this.smoke[p.v % 3]!; img(i, s / 48); g.drawImage(i, -48, -48); } break;
        case 'dust': g.globalAlpha = (1 - u) * 0.62; { const i = this.dustS[p.v % 2]!; img(i, s / 60); g.drawImage(i, -48, -48); } break;
        case 'flame': g.globalAlpha = Math.min(1, (1 - u) * 2); { const i = this.fire[p.v % 2]!; img(i, s / 48); g.drawImage(i, -48, -48); } break;
        case 'burst': { g.globalAlpha = 0.85 * (1 - u * 0.6); g.setTransform(1, 0, 0, 1, x, y); const w = s * 2.4; g.drawImage(this.warm, -w, -w * 0.85, w * 2, w * 1.7); g.globalAlpha = Math.min(1, (1 - u) * 2.4); const l = p.col === 2 ? this.pstar : p.col === 1 ? this.bstar : this.stars, i = l[p.v % l.length]!; img(i, s / 58); g.drawImage(i, -80, -80); break; }
        case 'flash': case 'spit': { const i = this.glows[p.col]!; g.globalAlpha = 1 - u * 0.5; if (p.k === 'flash') { img(i, s / 64); g.drawImage(i, -34, -26, 150, 52); g.drawImage(i, -44, -44, 88, 88); } else { g.setTransform(1, 0, 0, 1, x, y); g.drawImage(i, -s * 0.5, -s * 0.5, s, s); } break; }
        case 'spark': { g.globalAlpha = 1 - u; g.setTransform(1, 0, 0, 1, 0, 0); g.strokeStyle = p.col === 2 ? '#d9b8ff' : p.col === 1 ? '#bdeaff' : u < 0.5 ? '#fff0a8' : '#ff9a3c'; g.lineWidth = Math.max(1, Z * 0.06); g.beginPath(); g.moveTo(x, y); g.lineTo(X(p.x - p.vx * 0.035), Y(p.y - p.vy * 0.035, p.z - p.vz * 0.035)); g.stroke(); break; }
        case 'chunk': { g.globalAlpha = Math.min(1, (1 - u) * 3); img(this.warm, 1); const q = p.s0 * Z; const a = 0.5 + (p.v % 7) * 0.09, b = 0.45 + (p.v % 5) * 0.12; g.beginPath(); g.moveTo(-q * 1.2, q * a); g.lineTo(-q * b, -q); g.lineTo(q * 1.1, -q * a * 0.6); g.lineTo(q * b, q * 0.9); g.closePath(); g.strokeStyle = '#20222c'; g.lineWidth = 2.4; g.stroke(); g.fillStyle = [['#2b9aa0', '#e3dccf', '#5c6270'], ['#e0642a', '#e3d2bd', '#5c5660'], ['#8d8a90', '#6f6d74', '#a8a4a2']][p.col]![p.v % 3]!; g.fill(); break; }
        case 'ring': g.globalAlpha = (1 - u) * 0.5; g.setTransform(1, 0, 0, 1, 0, 0); g.strokeStyle = '#fff1cf'; g.lineWidth = Math.max(1, (1 - u) * Z * 0.22); g.beginPath(); g.ellipse(x, y, s, s * GY, 0, 0, 7); g.stroke(); break;
        case 'beam': { const x2 = X(p.x2), y2 = Y(p.y2, p.z2); g.setTransform(1, 0, 0, 1, 0, 0); g.lineCap = 'round'; const c = p.col === 2 ? ['#ffffff', '#c79bff', '#7a3dff'] : [SIDE_FX[p.col as 0 | 1].core, SIDE_FX[p.col as 0 | 1].mid, SIDE_FX[p.col as 0 | 1].rim]; for (const [w, a, q] of [[4.2, 0.28, 2], [2.1, 0.75, 1], [0.8, 1, 0]] as const) { g.globalAlpha = a * (1 - u); g.strokeStyle = c[q]!; g.lineWidth = Math.max(1, s * w); g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke(); } break; }
      }
    }
    g.globalAlpha = 1; g.setTransform(1, 0, 0, 1, 0, 0);
  }
}
export { GZ };
