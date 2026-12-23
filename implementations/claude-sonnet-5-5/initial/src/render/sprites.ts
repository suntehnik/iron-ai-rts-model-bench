/** Процедурные спрайты: роботы по составу конструкции, здания, ландшафт. Без внешних ассетов. */
import type { Design } from '../engine/design.ts';
import type { BuildingId } from '../engine/catalog.ts';
import { HH, HW, ZH } from './iso.ts';

export interface Palette { body: string; dark: string; cream: string; trim: string; glow: string; metal: string }
export const TEAM: Palette[] = [
  { body: '#1fb0ae', dark: '#0d5f69', cream: '#e8dcc0', trim: '#f3b52f', glow: '#58e6ff', metal: '#8a97a3' },
  { body: '#ee7a2b', dark: '#8a3512', cream: '#d8cbb8', trim: '#ffd34d', glow: '#ff4a3a', metal: '#6f6a66' },
];

type RGB = [number, number, number];
function hex(c: string): RGB {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function shade(c: string, f: number): string {
  const [r, g, b] = hex(c);
  const k = (v: number) => Math.max(0, Math.min(255, Math.round(f >= 1 ? v + (255 - v) * (f - 1) : v * f)));
  return `rgb(${k(r)},${k(g)},${k(b)})`;
}

export interface Part { cx: number; cy: number; w: number; d: number; z0: number; h: number; color: string; kind?: 'box' | 'cyl' | 'glow'; edge?: boolean }

/** Рисовальщик в локальной системе (x вперёд), с поворотом angle и якорем (ox, oy) в пикселях. */
export class Painter {
  c: CanvasRenderingContext2D;
  ox: number; oy: number; angle: number; sc: number;
  parts: Part[] = [];
  constructor(c: CanvasRenderingContext2D, ox: number, oy: number, angle: number, sc = 1) {
    this.c = c; this.ox = ox; this.oy = oy; this.angle = angle; this.sc = sc;
  }
  pt(lx: number, ly: number, z: number): [number, number] {
    const ca = Math.cos(this.angle), sa = Math.sin(this.angle);
    const wx = lx * ca - ly * sa, wy = lx * sa + ly * ca;
    return [this.ox + (wx - wy) * HW * this.sc, this.oy + ((wx + wy) * HH - z * ZH) * this.sc];
  }
  depth(lx: number, ly: number): number {
    const ca = Math.cos(this.angle), sa = Math.sin(this.angle);
    return lx * ca - ly * sa + (lx * sa + ly * ca);
  }
  add(p: Part): void {
    this.parts.push(p);
  }
  flush(): void {
    this.parts.sort((a, b) => this.depth(a.cx, a.cy) - this.depth(b.cx, b.cy) || a.z0 - b.z0);
    for (const p of this.parts) {
      if (p.kind === 'cyl') this.cyl(p);
      else if (p.kind === 'glow') this.glow(p);
      else this.box(p);
    }
    this.parts = [];
  }
  private poly(pts: [number, number][], fill: string, stroke?: string): void {
    const c = this.c;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = Math.max(0.8, this.sc * 1.2); c.lineJoin = 'round'; c.stroke(); }
  }
  box(p: Part): void {
    const hw = p.w / 2, hd = p.d / 2;
    const corners: [number, number][] = [[hw, hd], [-hw, hd], [-hw, -hd], [hw, -hd]]; // углы по часовой в локальных коордах
    const ca = Math.cos(this.angle), sa = Math.sin(this.angle);
    const edgeCol = 'rgba(20,24,30,0.65)';
    // видимые грани: нормаль в мире должна смотреть на камеру (nx+ny>0)
    const sides: { a: number; b: number; nx: number; ny: number }[] = [
      { a: 0, b: 1, nx: 0, ny: 1 }, { a: 1, b: 2, nx: -1, ny: 0 }, { a: 2, b: 3, nx: 0, ny: -1 }, { a: 3, b: 0, nx: 1, ny: 0 },
    ];
    const faces = sides.map((s) => {
      const wx = s.nx * ca - s.ny * sa, wy = s.nx * sa + s.ny * ca;
      return { ...s, wx, wy, vis: wx + wy > 1e-6, light: 1 + (wy - wx) * 0.18 - 0.12 };
    }).filter((f) => f.vis);
    for (const f of faces) {
      const A = corners[f.a], B = corners[f.b];
      const pts: [number, number][] = [
        this.pt(p.cx + A[0], p.cy + A[1], p.z0), this.pt(p.cx + B[0], p.cy + B[1], p.z0),
        this.pt(p.cx + B[0], p.cy + B[1], p.z0 + p.h), this.pt(p.cx + A[0], p.cy + A[1], p.z0 + p.h),
      ];
      this.poly(pts, shade(p.color, Math.max(0.55, Math.min(1.1, 0.82 + (f.wy - f.wx) * 0.16))), p.edge === false ? undefined : edgeCol);
    }
    const top = corners.map((q) => this.pt(p.cx + q[0], p.cy + q[1], p.z0 + p.h));
    this.poly(top, shade(p.color, 1.22), p.edge === false ? undefined : edgeCol);
  }
  cyl(p: Part): void {
    const c = this.c, [x, y] = this.pt(p.cx, p.cy, p.z0), [, yt] = this.pt(p.cx, p.cy, p.z0 + p.h);
    const rx = (p.w / 2) * HW * 1.414 * this.sc, ry = (p.w / 2) * HH * 1.414 * this.sc;
    c.fillStyle = shade(p.color, 0.78);
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, Math.PI);
    c.lineTo(x - rx, yt);
    c.ellipse(x, yt, rx, ry, 0, Math.PI, 0, true);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(20,24,30,0.6)';
    c.lineWidth = Math.max(0.8, this.sc * 1.1);
    c.stroke();
    c.fillStyle = shade(p.color, 1.2);
    c.beginPath();
    c.ellipse(x, yt, rx, ry, 0, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  }
  glow(p: Part): void {
    const c = this.c, [x, y] = this.pt(p.cx, p.cy, p.z0);
    const r = (p.w / 2) * HW * this.sc * 1.2;
    const g = c.createRadialGradient(x, y, 0, x, y, r * 1.8);
    g.addColorStop(0, p.color);
    g.addColorStop(0.35, p.color);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(x, y, r * 1.8, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc(x, y, r * 0.45, 0, Math.PI * 2);
    c.fill();
  }
  line(a: [number, number, number], b: [number, number, number], color: string, width: number): void {
    const [x0, y0] = this.pt(a[0], a[1], a[2]), [x1, y1] = this.pt(b[0], b[1], b[2]);
    this.c.strokeStyle = color; this.c.lineWidth = width * this.sc; this.c.lineCap = 'round';
    this.c.beginPath(); this.c.moveTo(x0, y0); this.c.lineTo(x1, y1); this.c.stroke();
  }
  shadow(rx: number, ry: number, cx = 0, cy = 0): void {
    const [x, y] = this.pt(cx, cy, 0);
    this.c.fillStyle = 'rgba(60,40,10,0.28)';
    this.c.beginPath();
    this.c.ellipse(x, y + 2 * this.sc, rx * HW * this.sc, ry * HH * this.sc, 0, 0, Math.PI * 2);
    this.c.fill();
  }
}

const B = (cx: number, cy: number, w: number, d: number, z0: number, h: number, color: string, extra: Partial<Part> = {}): Part => ({ cx, cy, w, d, z0, h, color, ...extra });

/* ───────── Роботы ───────── */
export function paintRobot(P: Painter, d: Design, team: 0 | 1): void {
  const pal = TEAM[team];
  const parts: Part[] = [];
  const chassis = d.chassis;
  let topZ = 0.7, front = 0.5, bodyW = 1, bodyD = 0.62, bodyH = 0.42, bodyZ = 0.3;
  const dark = '#2d3138';
  if (chassis === 'light') {
    P.shadow(0.8, 0.55);
    const wr = d.drive === 'turbo' ? 0.4 : 0.32;
    for (const sx of [0.4, -0.4]) for (const sy of [0.38, -0.38]) {
      parts.push(B(sx, sy, wr, 0.14, 0, wr + 0.05, dark));
      parts.push(B(sx, sy * 1.12, wr * 0.5, 0.05, 0.08, wr * 0.55, pal.cream, { edge: false }));
    }
    parts.push(B(0, 0, 1.0, 0.62, 0.3, 0.42, pal.body));
    parts.push(B(-0.05, 0, 0.34, 0.34, 0.72, 0.2, pal.cream));
    parts.push(B(0.12, 0, 0.06, 0.26, 0.8, 0.07, '#ffe46a', { edge: false }));
    topZ = 0.92; front = 0.5;
  } else if (chassis === 'medium') {
    bodyW = 1.35; bodyD = 0.9; bodyH = 0.4; bodyZ = 0.3;
    P.shadow(1.05, 0.75);
    for (const sy of [0.62, -0.62]) {
      parts.push(B(0, sy, 1.7, 0.4, 0, 0.44, dark));
      for (const sx of [-0.6, -0.2, 0.2, 0.6]) parts.push(B(sx, sy * 1.18, 0.26, 0.05, 0.08, 0.26, pal.cream, { edge: false }));
    }
    parts.push(B(0, 0, 1.4, 0.92, 0.3, 0.4, pal.body));
    parts.push(B(-0.12, 0, 0.74, 0.7, 0.7, 0.3, pal.dark));
    parts.push(B(-0.12, 0, 0.5, 0.5, 1.0, 0.1, pal.cream));
    topZ = 1.0; front = 0.7;
  } else {
    bodyW = 1.1; bodyD = 1.3; bodyH = 0.8; bodyZ = 0.78;
    P.shadow(1.1, 0.95);
    for (const sy of [0.55, -0.55]) {
      parts.push(B(0.05, sy, 0.8, 0.5, 0, 0.16, dark));
      parts.push(B(0, sy, 0.38, 0.38, 0.16, 0.66, pal.dark));
      parts.push(B(0, sy * 1.55, 0.5, 0.34, 0.95, 0.52, pal.trim));
    }
    parts.push(B(0, 0, 1.1, 1.3, 0.78, 0.8, pal.body));
    parts.push(B(0.3, 0, 0.5, 0.5, 1.6, 0.34, pal.cream));
    parts.push(B(0.56, 0, 0.06, 0.34, 1.7, 0.08, '#ffe46a', { edge: false }));
    topZ = 1.65; front = 0.65;
  }
  // привод
  if (d.drive === 'turbo') {
    const rz = chassis === 'heavy' ? 1.2 : chassis === 'medium' ? 0.55 : 0.5;
    for (const sy of [0.2, -0.2]) {
      parts.push(B(-bodyW / 2 - 0.08, sy, 0.16, 0.16, rz, 0.34, '#59606a'));
      parts.push({ cx: -bodyW / 2 - 0.2, cy: sy, w: 0.2, d: 0.2, z0: rz + 0.2, h: 0, color: '#ff9a2e', kind: 'glow' });
    }
  }
  // броня (видимые накладки)
  const az = bodyZ, ah = bodyH;
  switch (d.armor) {
    case 'plating':
      for (const sy of [1, -1]) parts.push(B(0, sy * (bodyD / 2 + 0.03), bodyW * 0.7, 0.06, az + ah * 0.2, ah * 0.6, '#d9cdb0'));
      break;
    case 'steel':
      for (const sy of [1, -1]) parts.push(B(0, sy * (bodyD / 2 + 0.06), bodyW * 0.95, 0.12, az - 0.02, ah * 0.95, '#8995a1'));
      parts.push(B(-0.05, 0, bodyW * 0.7, bodyD * 0.7, az + ah, 0.08, '#9aa6b1'));
      break;
    case 'frontal':
      parts.push(B(bodyW / 2 + 0.08, 0, 0.2, bodyD + 0.3, az - 0.02, ah + 0.32, '#a4afb9'));
      parts.push(B(bodyW / 2 + 0.2, 0, 0.05, bodyD * 0.8, az + 0.15, 0.1, pal.trim, { edge: false }));
      break;
    case 'composite':
      for (const sy of [1, -1]) {
        parts.push(B(0, sy * (bodyD / 2 + 0.08), bodyW, 0.16, az - 0.03, ah + 0.1, '#d6c28f'));
        parts.push(B(0, sy * (bodyD / 2 + 0.17), bodyW * 0.8, 0.05, az + 0.1, ah * 0.5, pal.trim, { edge: false }));
      }
      parts.push(B(bodyW / 2 + 0.09, 0, 0.18, bodyD + 0.2, az - 0.03, ah + 0.2, '#e2cf9d'));
      parts.push(B(-0.05, 0, bodyW * 0.8, bodyD * 0.8, az + ah, 0.1, '#e2cf9d'));
      break;
    case 'reactive':
      for (const sy of [1, -1]) for (const sx of [-0.35, 0, 0.35]) parts.push(B(sx * bodyW, sy * (bodyD / 2 + 0.07), 0.26 * bodyW, 0.12, az + ah * 0.1, ah * 0.7, '#3b3f46'));
      for (const sx of [-0.3, 0.1]) parts.push(B(sx * bodyW, 0, 0.3, bodyD * 0.7, az + ah, 0.12, '#3b3f46'));
      parts.push(B(bodyW / 2 + 0.07, 0, 0.14, bodyD * 0.9, az, ah * 0.9, pal.trim));
      break;
  }
  // модуль
  const rear = -bodyW / 2 + 0.15;
  if (d.module === 'cooler') for (const k of [-0.18, 0, 0.18]) parts.push(B(rear, k, 0.1, 0.1, topZ - 0.1, 0.3, '#9fd6e6'));
  else if (d.module === 'radar') { parts.push(B(rear, 0, 0.06, 0.06, topZ - 0.1, 0.35, '#59606a')); parts.push(B(rear, 0, 0.1, 0.55, topZ + 0.25, 0.28, pal.cream)); }
  else if (d.module === 'battery') parts.push(B(rear, 0, 0.34, 0.5, topZ - 0.15, 0.22, '#e9c13a'));
  // оружие
  const wz = topZ - 0.08;
  switch (d.weapon) {
    case 'saw':
      parts.push(B(front + 0.1, 0, 0.1, 0.1, 0.3, 0.12, '#59606a'));
      parts.push(B(front + 0.28, 0, 0.07, 0.8, 0.12, 0.78, '#c9d0d6'));
      parts.push(B(front + 0.28, 0, 0.1, 0.28, 0.36, 0.28, '#59606a'));
      break;
    case 'blaster':
      for (const sy of [0.13, -0.13]) parts.push(B(front - 0.05, sy, 0.7, 0.1, wz - 0.05, 0.1, dark));
      parts.push({ cx: front + 0.38, cy: 0, w: 0.16, d: 0.16, z0: wz, h: 0, color: pal.glow, kind: 'glow' });
      break;
    case 'cannon':
      parts.push(B(front + 0.25, 0, 1.5, 0.17, wz - 0.07, 0.17, dark));
      parts.push(B(front + 1.0, 0, 0.22, 0.25, wz - 0.1, 0.24, '#59606a'));
      break;
    case 'mortar':
      parts.push(B(-0.15, 0, 0.5, 0.5, wz - 0.1, 0.2, '#59606a'));
      for (let i = 0; i < 4; i++) parts.push(B(-0.1 + i * 0.12, 0, 0.3, 0.26, wz + 0.1 + i * 0.16, 0.18, i === 3 ? '#59606a' : dark));
      break;
    case 'plasma':
      parts.push(B(front - 0.1, 0, 0.5, 0.26, wz - 0.1, 0.22, dark));
      parts.push({ cx: front + 0.25, cy: 0, w: 0.34, d: 0.34, z0: wz + 0.02, h: 0, color: '#ff6bd6', kind: 'glow' });
      break;
    case 'railgun':
      for (const sy of [0.11, -0.11]) parts.push(B(front + 0.45, sy, 1.9, 0.08, wz - 0.06, 0.12, '#46607a'));
      parts.push(B(front + 0.45, 0, 1.8, 0.1, wz + 0.04, 0.05, '#58c8ff', { edge: false }));
      break;
  }
  // эмблема команды
  parts.push(B(0.05, 0, 0.3, 0.18, topZ - 0.08 + (chassis === 'light' ? 0.0 : 0.0), 0.05, pal.trim, { edge: false }));
  for (const p of parts) P.add(p);
  P.flush();
}

export function paintWorker(P: Painter, team: 0 | 1, cargo: 'none' | 'metal' | 'crystal'): void {
  const pal = TEAM[team];
  P.shadow(0.6, 0.45);
  const dark = '#2d3138';
  for (const sx of [0.22, -0.22]) for (const sy of [0.26, -0.26]) P.add(B(sx, sy, 0.24, 0.1, 0, 0.28, dark));
  P.add(B(0.05, 0, 0.62, 0.46, 0.22, 0.3, pal.body));
  P.add(B(0.2, 0, 0.26, 0.28, 0.52, 0.22, pal.cream));
  P.add(B(0.32, 0, 0.05, 0.2, 0.58, 0.06, '#ffe46a', { edge: false }));
  P.add(B(-0.34, 0, 0.5, 0.5, 0.2, 0.18, pal.trim));
  if (cargo === 'metal') P.add(B(-0.34, 0, 0.4, 0.4, 0.38, 0.3, '#98a2ad'));
  else if (cargo === 'crystal') { P.add(B(-0.34, 0, 0.3, 0.3, 0.38, 0.42, '#5ec8ff')); }
  P.flush();
}

/* ───────── Здания ───────── */
export function paintBuilding(P: Painter, type: BuildingId, team: 0 | 1, fp: number): void {
  const pal = TEAM[team];
  const dark = '#2d3138', conc = '#cfc6b3';
  const hf = fp / 2;
  P.shadow(hf * 1.15, hf * 1.15);
  switch (type) {
    case 'hq': {
      P.add(B(0, 0, fp - 0.2, fp - 0.2, 0, 0.3, conc));
      P.add(B(0, 0, 3.6, 3.6, 0.3, 1.5, pal.body));
      P.add(B(0.2, 0, 2.0, 2.0, 1.8, 1.1, pal.cream));
      P.add(B(0.2, 0, 1.5, 1.5, 2.9, 0.25, pal.dark));
      for (const [sx, sy] of [[1.9, 1.9], [1.9, -1.9], [-1.9, 1.9], [-1.9, -1.9]]) {
        P.add(B(sx, sy, 0.9, 0.9, 0.3, 1.2, pal.dark));
        P.add(B(sx, sy, 0.5, 0.5, 1.5, 0.25, pal.trim));
      }
      P.add(B(1.82, 0, 0.12, 1.3, 0.3, 0.9, '#1a1d22'));
      P.add(B(1.9, 0, 0.1, 1.0, 0.35, 0.6, '#ffb84a', { edge: false }));
      for (const sy of [-0.6, 0.6]) P.add(B(1.0, sy, 0.05, 0.4, 2.1, 0.5, '#ffe46a', { edge: false }));
      P.add(B(-0.5, -0.5, 0.1, 0.1, 3.15, 0.6, '#59606a'));
      P.add(B(-0.5, -0.5, 0.9, 0.12, 3.75, 0.9, '#d9d2c0'));
      P.add(B(1.9, -1.9, 0.08, 0.08, 1.5, 1.6, '#59606a'));
      P.add(B(1.9, -1.55, 0.04, 0.7, 2.5, 0.55, pal.glow, { edge: false }));
      break;
    }
    case 'factory': {
      P.add(B(0, 0, fp - 0.2, fp - 0.2, 0, 0.25, conc));
      P.add(B(-0.2, 0, 3.0, 3.2, 0.25, 1.25, pal.body));
      P.add(B(-0.2, 0, 2.6, 2.8, 1.5, 0.25, pal.dark));
      P.add(B(1.35, 0, 0.12, 1.7, 0.25, 1.0, '#15181c'));
      P.add(B(1.42, 0, 0.1, 1.4, 0.3, 0.75, '#ffb23a', { edge: false }));
      P.add(B(2.8, 0, 2.2, 0.7, 0.25, 0.12, '#3a3f47'));
      for (let i = 0; i < 5; i++) P.add(B(2.0 + i * 0.4, 0, 0.12, 0.76, 0.37, 0.04, pal.trim, { edge: false }));
      P.add(B(-1.2, 1.1, 0.6, 0.6, 1.75, 1.0, '#59606a'));
      P.add(B(0.8, -1.4, 0.4, 0.4, 1.75, 0.6, pal.trim));
      P.add(B(0.2, 1.65, 1.0, 0.08, 1.0, 0.4, pal.cream));
      break;
    }
    case 'plant': {
      P.add(B(0, 0, fp - 0.2, fp - 0.2, 0, 0.2, conc));
      P.add({ cx: -0.3, cy: -0.3, w: 1.7, d: 1.7, z0: 0.2, h: 1.6, color: pal.dark, kind: 'cyl' });
      P.add({ cx: -0.3, cy: -0.3, w: 1.2, d: 1.2, z0: 1.8, h: 0.35, color: '#6fe3ff', kind: 'cyl' });
      P.add(B(0.9, 0.5, 1.1, 1.3, 0.2, 1.0, pal.body));
      P.add(B(1.46, 0.5, 0.05, 0.8, 0.5, 0.55, '#ffd23a', { edge: false }));
      P.add(B(-0.2, 1.0, 0.5, 0.5, 0.2, 0.6, pal.trim));
      break;
    }
    case 'works': {
      P.add(B(0, 0, fp - 0.2, fp - 0.2, 0, 0.2, conc));
      P.add(B(-0.2, 0, 2.0, 2.0, 0.2, 1.1, pal.body));
      P.add(B(-0.2, 0, 1.6, 1.6, 1.3, 0.2, pal.dark));
      P.add({ cx: 0.9, cy: 0.9, w: 0.5, d: 0.5, z0: 0.2, h: 1.4, color: '#59606a', kind: 'cyl' });
      P.add(B(0.9, -0.8, 0.7, 0.7, 0.2, 0.5, '#98a2ad'));
      P.add(B(0.4, -0.7, 0.4, 0.4, 0.2, 0.35, pal.trim));
      break;
    }
    case 'turret': case 'arty': {
      P.add(B(0, 0, fp - 0.2, fp - 0.2, 0, 0.35, conc));
      P.add({ cx: 0, cy: 0, w: 1.2, d: 1.2, z0: 0.35, h: 0.5, color: pal.dark, kind: 'cyl' });
      P.add(B(0, 0, 0.8, 0.8, 0.85, 0.4, pal.body));
      if (type === 'turret') {
        P.add(B(0.8, 0.18, 1.1, 0.14, 1.0, 0.14, dark));
        P.add(B(0.8, -0.18, 1.1, 0.14, 1.0, 0.14, dark));
      } else for (let i = 0; i < 5; i++) P.add(B(0.1 + i * 0.22, 0, 0.4, 0.3, 1.1 + i * 0.22, 0.24, i === 4 ? '#59606a' : dark));
      break;
    }
    case 'dock': {
      P.add(B(0, 0, fp - 0.2, fp - 0.2, 0, 0.2, conc));
      P.add(B(0, 0, 2.1, 2.1, 0.2, 0.1, pal.trim));
      for (const sy of [-1.1, 1.1]) P.add(B(0, sy, 0.3, 0.3, 0.2, 1.6, pal.body));
      P.add(B(0, 0, 0.3, 2.5, 1.8, 0.3, pal.dark));
      P.add(B(0, 0, 0.9, 0.3, 0.32, 0.04, '#7be08a', { edge: false }));
      P.add(B(0, 0, 0.3, 0.9, 0.32, 0.05, '#7be08a', { edge: false }));
      break;
    }
    case 'radar': {
      P.add(B(0, 0, fp - 0.2, fp - 0.2, 0, 0.25, conc));
      P.add(B(0, 0, 0.8, 0.8, 0.25, 1.8, pal.body));
      P.add(B(0, 0, 0.2, 0.2, 2.05, 0.5, '#59606a'));
      P.add(B(0, 0, 0.14, 1.9, 2.5, 1.2, pal.cream));
      P.add({ cx: 0, cy: 0, w: 0.3, d: 0.3, z0: 3.1, h: 0, color: pal.glow, kind: 'glow' });
      break;
    }
    case 'depot': {
      P.add(B(0, 0, fp - 0.2, fp - 0.2, 0, 0.2, conc));
      P.add(B(-0.3, -0.2, 1.8, 1.6, 0.2, 0.9, pal.body));
      P.add(B(0.2, 0.2, 1.0, 1.0, 1.1, 0.12, pal.trim));
      for (const [sx, sy] of [[0.9, -0.8], [0.9, 0.2], [-0.2, 0.9]]) P.add(B(sx, sy, 0.6, 0.6, 0.2, 0.5, '#e0a23a'));
      P.add(B(1.2, 0.9, 0.3, 0.3, 0.2, 1.5, '#59606a'));
      P.add(B(0.7, 0.9, 1.0, 0.16, 1.7, 0.16, pal.trim));
      break;
    }
    case 'lab': {
      P.add(B(0, 0, fp - 0.2, fp - 0.2, 0, 0.2, conc));
      P.add(B(0, 0, 2.3, 2.3, 0.2, 1.0, pal.cream));
      P.add({ cx: 0, cy: 0, w: 1.7, d: 1.7, z0: 1.2, h: 0.5, color: '#b78bff', kind: 'cyl' });
      P.add({ cx: 0, cy: 0, w: 0.5, d: 0.5, z0: 1.8, h: 0, color: '#d6b8ff', kind: 'glow' });
      P.add(B(1.2, 0, 0.1, 0.8, 0.4, 0.5, pal.body, { edge: false }));
      break;
    }
    default: P.add(B(0, 0, fp - 0.3, fp - 0.3, 0, 1, pal.body));
  }
  P.flush();
}

/* ───────── Ландшафт ───────── */
export function paintTree(c: CanvasRenderingContext2D, x: number, y: number, s: number, variant: number): void {
  const greens = ['#4d9a46', '#5aa84e', '#3f8a52'];
  const g = greens[variant % 3];
  c.fillStyle = 'rgba(60,40,10,0.25)';
  c.beginPath(); c.ellipse(x, y + 2 * s, 17 * s, 7 * s, 0, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#7a5230';
  c.fillRect(x - 3 * s, y - 14 * s, 6 * s, 16 * s);
  const blobs: [number, number, number][] = [[0, -34, 17], [-12, -24, 13], [12, -25, 13], [0, -20, 14]];
  for (const [dx, dy, r] of blobs) {
    c.fillStyle = shade(g, 0.78);
    c.beginPath(); c.arc(x + dx * s, y + dy * s + 2 * s, r * s, 0, Math.PI * 2); c.fill();
  }
  for (const [dx, dy, r] of blobs) {
    c.fillStyle = g;
    c.beginPath(); c.arc(x + dx * s, y + dy * s, r * s, 0, Math.PI * 2); c.fill();
  }
  c.fillStyle = shade(g, 1.25);
  c.beginPath(); c.arc(x - 5 * s, y - 38 * s, 7 * s, 0, Math.PI * 2); c.fill();
  c.strokeStyle = 'rgba(20,40,20,0.5)'; c.lineWidth = 1.2 * s;
  c.beginPath(); c.arc(x, y - 34 * s, 17 * s, 0, Math.PI * 2); c.stroke();
}
export function paintRock(c: CanvasRenderingContext2D, x: number, y: number, s: number, variant: number): void {
  c.fillStyle = 'rgba(60,40,10,0.28)';
  c.beginPath(); c.ellipse(x, y + 3 * s, 24 * s, 9 * s, 0, 0, Math.PI * 2); c.fill();
  const pts: [number, number][] = variant % 2 ? [[-22, 0], [-18, -16], [-4, -30], [14, -26], [24, -8], [20, 4], [0, 8]] : [[-24, 2], [-14, -20], [6, -32], [22, -18], [26, 0], [8, 8]];
  const poly = (f: string, dx: number, dy: number, k: number) => {
    c.fillStyle = f; c.beginPath();
    pts.forEach(([px, py], i) => (i ? c.lineTo(x + px * s * k + dx, y + py * s * k + dy) : c.moveTo(x + px * s * k + dx, y + py * s * k + dy)));
    c.closePath(); c.fill();
  };
  poly('#6f6a66', 0, 0, 1);
  poly('#9a948c', -2 * s, -2 * s, 0.85);
  poly('#b6b0a6', -4 * s, -6 * s, 0.5);
  c.strokeStyle = 'rgba(40,36,32,0.6)'; c.lineWidth = 1.2 * s;
  c.beginPath(); pts.forEach(([px, py], i) => (i ? c.lineTo(x + px * s, y + py * s) : c.moveTo(x + px * s, y + py * s))); c.closePath(); c.stroke();
}
export function paintMetalDeposit(c: CanvasRenderingContext2D, x: number, y: number, s: number, fill: number): void {
  c.fillStyle = 'rgba(60,40,10,0.28)';
  c.beginPath(); c.ellipse(x, y + 3 * s, 40 * s, 15 * s, 0, 0, Math.PI * 2); c.fill();
  const k = 0.55 + 0.45 * fill;
  const rocks: [number, number, number][] = [[-16, 0, 15], [10, -3, 18], [-2, -12, 13], [22, 6, 11]];
  for (const [dx, dy, r] of rocks) {
    c.fillStyle = '#8b939c';
    c.beginPath(); c.moveTo(x + (dx - r) * s * k, y + dy * s); c.lineTo(x + (dx - r * 0.4) * s * k, y + (dy - r * 1.3) * s * k); c.lineTo(x + (dx + r * 0.6) * s * k, y + (dy - r) * s * k); c.lineTo(x + (dx + r) * s * k, y + dy * s); c.closePath(); c.fill();
    c.fillStyle = '#b4bcc5';
    c.beginPath(); c.moveTo(x + (dx - r * 0.4) * s * k, y + (dy - r * 1.3) * s * k); c.lineTo(x + (dx + r * 0.6) * s * k, y + (dy - r) * s * k); c.lineTo(x + dx * s * k, y + (dy - r * 0.4) * s * k); c.closePath(); c.fill();
  }
  // ящики
  c.fillStyle = '#e5a93a'; c.fillRect(x + 20 * s, y - 8 * s, 16 * s, 12 * s);
  c.fillStyle = '#b57d1f'; c.fillRect(x + 20 * s, y - 8 * s, 16 * s, 3 * s);
  c.fillStyle = '#e5a93a'; c.fillRect(x - 38 * s, y - 4 * s, 14 * s, 11 * s);
}
export function paintCrystal(c: CanvasRenderingContext2D, x: number, y: number, s: number, fill: number, t: number): void {
  c.fillStyle = 'rgba(60,40,10,0.25)';
  c.beginPath(); c.ellipse(x, y + 3 * s, 34 * s, 12 * s, 0, 0, Math.PI * 2); c.fill();
  const k = 0.55 + 0.45 * fill;
  const cr: [number, number, number, number][] = [[-14, 0, 9, 34], [0, 2, 12, 46], [14, 0, 8, 30], [-4, -4, 7, 26]];
  for (const [dx, dy, w, h] of cr) {
    const bx = x + dx * s, by = y + dy * s, hh = h * s * k;
    c.fillStyle = '#2f8fd6'; c.beginPath(); c.moveTo(bx - w * s, by); c.lineTo(bx - w * s * 0.6, by - hh * 0.7); c.lineTo(bx, by - hh); c.lineTo(bx, by); c.closePath(); c.fill();
    c.fillStyle = '#7fd8ff'; c.beginPath(); c.moveTo(bx, by - hh); c.lineTo(bx + w * s * 0.6, by - hh * 0.7); c.lineTo(bx + w * s, by); c.lineTo(bx, by); c.closePath(); c.fill();
    c.strokeStyle = 'rgba(10,40,80,0.6)'; c.lineWidth = 1; c.stroke();
  }
  const a = 0.35 + 0.25 * Math.sin(t * 3);
  const g = c.createRadialGradient(x, y - 20 * s, 0, x, y - 20 * s, 40 * s);
  g.addColorStop(0, `rgba(120,220,255,${a})`); g.addColorStop(1, 'rgba(120,220,255,0)');
  c.fillStyle = g; c.beginPath(); c.arc(x, y - 20 * s, 40 * s, 0, Math.PI * 2); c.fill();
}
