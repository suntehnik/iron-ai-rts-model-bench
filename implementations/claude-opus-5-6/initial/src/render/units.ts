import type { Design } from '../sim/catalog.ts';
import { M_BOLT, M_CROSS, M_GLASS, M_GLOW, M_GRILL, M_HAZARD, M_PANEL, M_PLAIN, M_ROCK, M_TREAD, Mesh, mat, type Mat, type V3 } from './mesh.ts';

export interface Pal { main: Mat; dark: Mat; trim: Mat; steel: Mat; gun: Mat; black: Mat; tread: Mat; yel: Mat; haz: Mat; grill: Mat; glow: Mat; eye: Mat; hot: Mat; glass: Mat; cross: Mat; bolt: Mat; red: Mat }
const common = {
  steel: mat('#6d7480', M_PLAIN, 0.25), gun: mat('#474d5a', M_PLAIN, 0.3), black: mat('#262a34', M_PLAIN, 0.1), tread: mat('#4a4748', M_TREAD, 0.05), yel: mat('#e9a92c', M_PLAIN, 0.2),
  haz: mat('#f0b531', M_HAZARD, 0.1), grill: mat('#5a606d', M_GRILL, 0.1), hot: mat('#ffa630', M_GLOW), red: mat('#d8402f', M_PLAIN, 0.2),
};
export const PAL: [Pal, Pal] = [
  { ...common, main: mat('#1f8f94', M_PANEL, 0.2), dark: mat('#17656d', M_PANEL, 0.15), trim: mat('#e2d8c5', M_PANEL, 0.12), glow: mat('#62e4ff', M_GLOW), eye: mat('#7df0ff', M_GLOW), glass: mat('#1b3f58', M_GLASS, 0.4), cross: mat('#ece5d8', M_CROSS, 0.1, '#2aa7d8'), bolt: mat('#2a9da0', M_BOLT, 0.2) },
  { ...common, main: mat('#e0591f', M_PANEL, 0.2), dark: mat('#a83c17', M_PANEL, 0.15), trim: mat('#d9c9b6', M_PANEL, 0.12), glow: mat('#ff9d3a', M_GLOW), eye: mat('#ffd25e', M_GLOW), glass: mat('#4c2a22', M_GLASS, 0.4), cross: mat('#ece5d8', M_CROSS, 0.1, '#e2541e'), bolt: mat('#ea6a2c', M_BOLT, 0.2) },
];

export interface Dim { L: number; W: number; H: number; z: number; k: number }
/** Габариты корпуса намеренно преувеличены относительно радиуса столкновений: силуэт важнее масштаба. */
export const DIM: Record<string, Dim> = {
  light: { L: 1.75, W: 1.05, H: 0.55, z: 0.5, k: 1 },
  medium: { L: 2.55, W: 1.5, H: 0.72, z: 0.62, k: 1.36 },
  heavy: { L: 3.7, W: 2.25, H: 0.92, z: 0.78, k: 1.85 },
};
export const TURRET_Z: Record<string, number> = { light: 1.08, medium: 1.38, heavy: 1.74 };
export const FRAMES: Record<string, number> = { wheels: 3, tracks: 3, legs: 8 };

function wheel(m: Mesh, p: Pal, x: number, y: number, r: number, w: number, rot: number, side: number): void {
  m.mat(p.tread).cyl([x, y - w / 2, r], 'y', r, r, w, 16);
  m.at(x, y, r, () => {
    m.solid(() => { m.mat(p.steel).cyl([0, side * w * 0.5 - (side > 0 ? 0.02 : -0.02), 0], 'y', r * 0.6, r * 0.5, side * 0.07, 12); m.mat(p.yel).cyl([0, side * w * 0.5, 0], 'y', r * 0.24, r * 0.2, side * 0.12, 8); });
    for (let i = 0; i < 4; i++) { const a = rot + (i / 4) * Math.PI * 2; m.mat(p.black).box(Math.cos(a) * r * 0.4, side * (w * 0.5 + 0.05), Math.sin(a) * r * 0.4 - 0.05 * r, r * 0.16, 0.04, r * 0.16, 0); }
  });
}
/** Гусеничная тележка: беговая дорожка, катки и бронекрышка. */
function track(m: Mesh, p: Pal, x: number, y: number, len: number, h: number, w: number, phase: number, side: number, cover: Mat): void {
  const a = len / 2, b = len * 0.3, pts: [number, number][] = [[-b, 0], [b, 0], [a, h * 0.38], [a, h * 0.66], [b + (a - b) * 0.45, h], [-b - (a - b) * 0.45, h], [-a, h * 0.66], [-a, h * 0.38]];
  m.mat(p.black).prism(pts.map(([px, pz]) => [x + px * 0.93, pz * 0.93 + h * 0.035]), y - w / 2 + 0.02, y + w / 2 - 0.02);
  // Траки: отдельные пластины вдоль контура, сдвигаются кадрами анимации.
  const per: { x: number; z: number; a: number }[] = [];
  let total = 0;
  const seg = pts.map((q, i) => { const n = pts[(i + 1) % pts.length]!, l = Math.hypot(n[0] - q[0], n[1] - q[1]); total += l; return { q, n, l }; });
  const step = h * 0.27, n = Math.round(total / step);
  m.solid(() => {
    for (let i = 0; i < n; i++) {
      let d = ((i + phase) / n) * total;
      for (const s of seg) { if (d <= s.l) { const t = d / s.l; per.push({ x: s.q[0] + (s.n[0] - s.q[0]) * t, z: s.q[1] + (s.n[1] - s.q[1]) * t, a: Math.atan2(s.n[1] - s.q[1], s.n[0] - s.q[0]) }); break; } d -= s.l; }
    }
    m.mat(p.gun);
    for (const q of per) m.at(x + q.x, y, q.z, () => { m.box(0, 0, -0.05, (total / n) * 0.72, w, 0.1, 0.02); }, 0, q.a);
  });
  const rr = h * 0.24, k = Math.max(2, Math.round(len / (rr * 2.4)));
  for (let i = 0; i < k; i++) { const wx = x - b + (2 * b * i) / (k - 1); m.solid(() => { m.mat(p.steel).cyl([wx, y + side * (w / 2 - 0.03), rr + 0.07], 'y', rr, rr * 0.85, side * 0.1, 12); m.mat(p.yel).cyl([wx, y + side * (w / 2 + 0.05), rr + 0.07], 'y', rr * 0.35, rr * 0.3, side * 0.05, 8); }); }
  m.mat(cover).box(x, y + side * 0.03, h * 0.8, len * 0.86, w * 1.12, h * 0.36, 0.07, 0.05, h * 0.16);
}
function leg(m: Mesh, p: Pal, hx: number, hy: number, hz: number, k: number, side: number, fwd: number, phase: number): void {
  const lift = Math.max(0, Math.sin(phase)) * 0.3 * k, sw = Math.cos(phase) * 0.34 * k;
  const kx = hx + fwd * 0.34 * k + sw * 0.45, ky = hy + side * 0.5 * k, kz = hz + 0.16 * k + lift * 0.7, fx = hx + fwd * 0.5 * k + sw, fy = hy + side * 0.66 * k;
  m.mat(p.gun).dome([hx, hy, hz], 0.24 * k, 0.24 * k, 0.24 * k, 10, 6, true);
  m.mat(p.steel).tube([[hx, hy, hz], [kx, ky, kz]], 0.12 * k);
  m.at(kx, ky, kz - 0.14 * k, () => { m.mat(p.main).box(0, side * 0.05 * k, 0, 0.42 * k, 0.32 * k, 0.32 * k, 0.07); m.mat(p.yel).cyl([0, side * 0.18 * k, 0.16 * k], 'y', 0.09 * k, 0.08 * k, side * 0.08 * k, 8); });
  const L = kz - lift - 0.1 * k;
  m.at(fx, fy, lift + 0.12 * k, () => { m.mat(p.trim).box((kx - fx) * 0.4, (ky - fy) * 0.4, 0.05 * k, 0.32 * k, 0.28 * k, Math.max(0.2, L * 0.8), 0.06, 0.02); m.mat(p.gun).box(0.05 * k, 0, -0.12 * k, 0.6 * k, 0.42 * k, 0.17 * k, 0.05, 0.05); m.mat(p.dark).box(0.2 * k, 0, 0.02 * k, 0.26 * k, 0.34 * k, 0.09 * k, 0.03); });
}

export interface HullParts { chassis: string; drive: string; engine: string; armorFront: string; armorSide: string; cooling: string; module: string }
export function hullMesh(d: HullParts, side: 0 | 1, frame: number): Mesh {
  const m = new Mesh(), p = PAL[side], g = DIM[d.chassis]!, { L, W, H, k } = g, heavy = d.chassis === 'heavy', light = d.chassis === 'light';
  const fr = frame / FRAMES[d.drive]!;
  let z = g.z;
  if (d.drive === 'wheels') {
    const r = light ? 0.4 : heavy ? 0.62 : 0.52, w = 0.34 * k, xs = heavy ? [-1.3, 0, 1.3] : [-L * 0.36, L * 0.36];
    for (const s of [-1, 1]) for (const x of xs) {
      wheel(m, p, x, s * (W / 2 + w * 0.42), r, w, fr * Math.PI / 2, s);
      m.mat(p.main).box(x, s * (W / 2 + w * 0.36), r * 1.72, r * 1.9, w * 1.1, 0.13 * k, 0.05, 0.03, 0.12);
    }
    m.mat(p.gun).box(0, 0, z - 0.2 * k, L * 0.8, W * 0.9, 0.24 * k, 0.05);
  } else if (d.drive === 'tracks') {
    const h = 0.86 * k * (light ? 0.95 : 0.88), w = 0.42 * k;
    if (heavy) for (const s of [-1, 1]) for (const x of [-1, 1]) track(m, p, x * 1.12, s * (W / 2 + w * 0.42), 1.98, h, w, fr, s, x > 0 ? p.main : p.trim);
    else for (const s of [-1, 1]) track(m, p, 0, s * (W / 2 + w * 0.3), L * 1.12, h, w, fr, s, s > 0 ? p.main : p.main);
    m.mat(p.gun).box(0, 0, z - 0.22 * k, L * 0.8, W * 0.95, 0.26 * k, 0.05);
  } else {
    z += 0.32 * k;
    const n: [number, number, number][] = [[1, 1, 0], [1, -1, 0.5], [-1, 1, 0.5], [-1, -1, 0]];
    for (const [fx, sy, ph] of n) leg(m, p, fx * L * 0.3, sy * W * 0.42, z - 0.02, k * (light ? 0.9 : 0.95), sy, fx, (fr + ph) * Math.PI * 2);
    m.mat(p.gun).box(0, 0, z - 0.2 * k, L * 0.62, W * 0.8, 0.26 * k, 0.06);
  }
  const lift = z - g.z;
  // Корпус со скошенным лбом.
  m.mat(p.main).prism([[-L / 2, z], [L * 0.38, z], [L / 2, z + H * 0.36], [L * 0.3, z + H], [-L * 0.42, z + H], [-L / 2, z + H * 0.7]], -W / 2, W / 2, 0.07);
  m.mat(p.trim).box(-L * 0.06, 0, z + H * 0.9, L * 0.5, W * 0.72, H * 0.16, 0.05);
  m.mat(p.hot); for (const s of [-1, 1]) m.box(L * 0.45, s * W * 0.3, z + H * 0.32, 0.12, 0.16 * k, 0.1 * k, 0.02);
  m.mat(p.grill).box(-L * 0.44, 0, z + H * 0.66, L * 0.12, W * 0.6, H * 0.3, 0.03);
  // Лобовая броня.
  if (d.armorFront !== 'none') {
    const t = d.armorFront === 'light' ? 0.12 : 0.24, n = d.armorFront === 'light' ? 1 : 2;
    m.at(L * 0.47, 0, z + H * 0.02, () => {
      if (d.armorFront === 'reactive') {
        m.mat(p.gun).box(0, 0, -0.05, 0.16 * k, W * 1.12, H * 1.02, 0.05);
        for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) m.mat((i + j) % 2 ? p.yel : p.trim).box(0.14 * k, (i - 1.5) * W * 0.27, 0.02 + j * H * 0.48, 0.17 * k, W * 0.23, H * 0.4, 0.04);
      } else {
        m.mat(p.trim).box(0, 0, -0.06, t * k, W * (n > 1 ? 1.16 : 0.92), H * (n > 1 ? 1 : 0.72), 0.05);
        if (n > 1) { m.mat(p.bolt).box(t * k * 0.7, 0, 0.02, t * k * 0.8, W * 0.62, H * 0.82, 0.06); for (const s of [-1, 1]) m.mat(p.dark).box(0.02, s * W * 0.62, -0.02, 0.5 * k, 0.16 * k, H * 1.02, 0.05); m.mat(p.haz).box(t * k * 1.12, 0, 0.0, 0.05, W * 0.5, H * 0.18, 0.01); }
      }
    }, 0, -0.42);
  }
  // Бортовые экраны.
  if (d.armorSide !== 'none') {
    const hv = d.armorSide === 'heavy', y = W / 2 + (d.drive === 'legs' ? 0.1 : 0.62 * k * (d.drive === 'tracks' ? 0.92 : 0.9)), n = hv ? 3 : 2, len = (L * 0.86) / n;
    for (const s of [-1, 1]) for (let i = 0; i < n; i++) m.at((i - (n - 1) / 2) * len, s * y, z + H * (hv ? -0.16 : 0.12), () => { m.mat(hv ? (i % 2 ? p.trim : p.bolt) : p.trim).box(0, 0, 0, len * 0.93, (hv ? 0.2 : 0.11) * k, H * (hv ? 0.92 : 0.56), 0.05); }, 0, 0, s * 0.14);
  }
  // Двигатель: число и калибр труб видны сзади.
  const ex = d.engine === 'turbo' ? 2 : 1, er = d.engine === 'eco' ? 0.09 : d.engine === 'turbo' ? 0.19 : 0.13;
  for (let i = 0; i < ex; i++) {
    const y = ex === 2 ? (i ? 1 : -1) * W * 0.3 : -W * 0.3;
    m.mat(p.gun).cyl([-L * 0.44, y, z + H * 0.75], 'z', er * k, er * k * 0.85, (d.engine === 'eco' ? 0.35 : 0.62) * k, 10);
    m.mat(d.engine === 'turbo' ? p.glow : p.black).cyl([-L * 0.44, y, z + H * 0.75 + (d.engine === 'eco' ? 0.35 : 0.62) * k], 'z', er * k * 0.62, er * k * 0.5, 0.05, 8);
  }
  if (d.engine === 'turbo') m.mat(p.yel).box(-L * 0.47, 0, z + H * 0.72, L * 0.16, W * 0.34, H * 0.42, 0.05);
  if (d.cooling === 'radiator') for (let i = 0; i < 4; i++) m.mat(p.steel).box(-L * 0.24 - i * 0.1 * k, W * 0.28, z + H * 0.98, 0.05 * k, W * 0.34, 0.26 * k, 0.01);
  if (d.cooling === 'cryo') for (const s of [0, 1]) m.solid(() => { m.mat(p.glow).cyl([-L * 0.46 + s * 0.3 * k, W * 0.3, z + H * 0.95], 'z', 0.13 * k, 0.13 * k, 0.42 * k, 10); m.mat(p.steel).cyl([-L * 0.46 + s * 0.3 * k, W * 0.3, z + H * 0.95 + 0.42 * k], 'z', 0.15 * k, 0.09 * k, 0.09 * k, 10); });
  if (d.module === 'repair') { m.at(-L * 0.4, W * 0.02, z + H * 0.95, () => { m.mat(p.cross).box(0, 0, 0, 0.5 * k, 0.5 * k, 0.42 * k, 0.06); m.mat(p.yel).tube([[0.1, 0, 0.42 * k], [0.05, 0.1 * k, 0.9 * k], [0.35 * k, 0.2 * k, 1.12 * k]], 0.06 * k); m.mat(p.gun).box(0.4 * k, 0.2 * k, 1.05 * k, 0.16 * k, 0.16 * k, 0.12 * k, 0.03); }); }
  if (d.module === 'targeting') m.at(-L * 0.36, W * 0.1, z + H * 0.9, () => { m.mat(p.gun).tube([[0, 0, 0], [0, 0, 1.0 * k]], 0.05 * k); m.mat(p.trim).box(0.04 * k, 0, 0.92 * k, 0.32 * k, 0.24 * k, 0.24 * k, 0.05); m.mat(p.red).cyl([0.2 * k, 0, 1.04 * k], 'x', 0.08 * k, 0.07 * k, 0.06 * k, 8); });
  void lift; void M_GRILL; void M_GLASS; void M_CROSS;
  return m;
}

/** Орудие в местных координатах: x — вдоль ствола, начало в цапфе. */
export function weaponMesh(m: Mesh, p: Pal, w: string, k: number): void {
  switch (w) {
    case 'mg':
      m.mat(p.gun).box(0.1 * k, 0, -0.13 * k, 0.42 * k, 0.3 * k, 0.28 * k, 0.05);
      for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2 + 0.5; m.mat(p.steel).cyl([0.25 * k, Math.cos(a) * 0.075 * k, Math.sin(a) * 0.075 * k], 'x', 0.045 * k, 0.045 * k, 0.72 * k, 7); }
      m.mat(p.black).cyl([0.72 * k, 0, 0], 'x', 0.14 * k, 0.14 * k, 0.08 * k, 10);
      m.mat(p.yel).box(0.02 * k, 0.22 * k, -0.18 * k, 0.28 * k, 0.16 * k, 0.26 * k, 0.03); break;
    case 'flamer':
      m.mat(p.gun).cyl([0, 0, 0], 'x', 0.17 * k, 0.14 * k, 0.55 * k, 10); m.mat(p.haz).cyl([0.5 * k, 0, 0], 'x', 0.15 * k, 0.24 * k, 0.26 * k, 12); m.mat(p.hot).cyl([0.76 * k, 0, 0], 'x', 0.16 * k, 0.1 * k, 0.06 * k, 10);
      m.mat(p.yel).cyl([-0.35 * k, 0.24 * k, 0.05 * k], 'x', 0.16 * k, 0.16 * k, 0.55 * k, 10); m.mat(p.red).cyl([-0.35 * k, -0.24 * k, 0.05 * k], 'x', 0.13 * k, 0.13 * k, 0.5 * k, 10); break;
    case 'cannon':
      m.mat(p.gun).box(0.1 * k, 0, -0.17 * k, 0.4 * k, 0.42 * k, 0.36 * k, 0.06); m.mat(p.steel).cyl([0.25 * k, 0, 0], 'x', 0.115 * k, 0.1 * k, 0.8 * k, 12); m.mat(p.trim).cyl([0.36 * k, 0, 0], 'x', 0.15 * k, 0.15 * k, 0.2 * k, 12);
      m.mat(p.gun).cyl([1.0 * k, 0, 0], 'x', 0.165 * k, 0.165 * k, 0.22 * k, 12); m.mat(p.black).cyl([1.22 * k, 0, 0], 'x', 0.09 * k, 0.09 * k, 0.02, 10); break;
    case 'laser':
      m.mat(p.trim).box(0.15 * k, 0, -0.16 * k, 0.5 * k, 0.34 * k, 0.32 * k, 0.07); m.mat(p.steel).cyl([0.38 * k, 0, 0], 'x', 0.09 * k, 0.09 * k, 0.6 * k, 10);
      for (const x of [0.48, 0.64, 0.8]) m.mat(p.glow).cyl([x * k, 0, 0], 'x', 0.15 * k, 0.15 * k, 0.06 * k, 12); m.mat(p.glow).dome([0.99 * k, 0, 0], 0.12 * k, 0.12 * k, 0.12 * k, 8, 5, true); break;
    case 'longgun':
      m.mat(p.gun).box(0.08 * k, 0, -0.2 * k, 0.5 * k, 0.5 * k, 0.42 * k, 0.07); m.mat(p.steel).cyl([0.28 * k, 0, 0], 'x', 0.15 * k, 0.12 * k, 1.75 * k, 12);
      m.mat(p.main).cyl([0.3 * k, 0, 0], 'x', 0.21 * k, 0.19 * k, 0.55 * k, 12); m.mat(p.yel).cyl([0.98 * k, 0, 0], 'x', 0.17 * k, 0.17 * k, 0.08 * k, 12); m.mat(p.gun).cyl([1.86 * k, 0, 0], 'x', 0.2 * k, 0.2 * k, 0.3 * k, 12); m.mat(p.glow).cyl([2.16 * k, 0, 0], 'x', 0.1 * k, 0.1 * k, 0.03, 10); break;
    case 'howitzer':
      m.at(0, 0, 0, () => { m.mat(p.gun).box(0, 0, -0.24 * k, 0.56 * k, 0.56 * k, 0.46 * k, 0.07); m.mat(p.steel).cyl([0.2 * k, 0, 0], 'x', 0.24 * k, 0.21 * k, 0.95 * k, 14); m.mat(p.trim).cyl([0.36 * k, 0, 0], 'x', 0.28 * k, 0.28 * k, 0.16 * k, 14); m.mat(p.yel).cyl([1.08 * k, 0, 0], 'x', 0.27 * k, 0.27 * k, 0.16 * k, 14); m.mat(p.black).cyl([1.24 * k, 0, 0], 'x', 0.18 * k, 0.18 * k, 0.02, 12); }, 0, 0.72); break;
    case 'plasma':
      m.mat(p.gun).cyl([-0.1 * k, 0, 0], 'x', 0.24 * k, 0.24 * k, 0.4 * k, 12); m.mat(p.glow).dome([0.52 * k, 0, 0], 0.25 * k, 0.25 * k, 0.25 * k, 12, 8, true);
      for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2 + 0.52, y = Math.cos(a) * 0.26 * k, z = Math.sin(a) * 0.26 * k; m.mat(p.steel).tube([[0.2 * k, y * 0.8, z * 0.8], [0.52 * k, y * 1.15, z * 1.15], [0.95 * k, y * 0.6, z * 0.6]], 0.055 * k); }
      m.mat(p.yel).cyl([0.92 * k, 0, 0], 'x', 0.2 * k, 0.17 * k, 0.14 * k, 12); m.mat(p.glow).cyl([1.06 * k, 0, 0], 'x', 0.11 * k, 0.09 * k, 0.03, 10); break;
    case 'railgun':
      m.mat(p.gun).box(0.05 * k, 0, -0.2 * k, 0.6 * k, 0.44 * k, 0.42 * k, 0.06); m.mat(p.glow).box(1.05 * k, 0, -0.035 * k, 1.6 * k, 0.1 * k, 0.07 * k, 0.01);
      for (const s of [-1, 1]) m.mat(p.trim).box(1.1 * k, 0, s * 0.14 * k - 0.06 * k, 1.8 * k, 0.2 * k, 0.12 * k, 0.03);
      for (const x of [0.5, 0.95, 1.4, 1.85]) m.mat(p.main).box(x * k, 0, -0.24 * k, 0.12 * k, 0.32 * k, 0.48 * k, 0.03); break;
  }
}
export function turretMesh(chassis: string, weapon: string, armorFront: string, side: 0 | 1, legs: boolean, radar: boolean): Mesh {
  const m = new Mesh(), p = PAL[side], k = DIM[chassis]!.k, z = TURRET_Z[chassis]! + (legs ? 0.32 * k : 0), thick = armorFront === 'heavy' || armorFront === 'reactive';
  m.mat(p.gun).cyl([0, 0, z - 0.02], 'z', 0.34 * k, 0.32 * k, 0.16 * k, 14);
  if (chassis === 'light') {
    // Голова-куб с экраном-лицом, орудие на правом плече.
    m.mat(p.main).box(0, -0.08, z + 0.12, 0.74, 0.74, 0.62, 0.1);
    m.mat(p.trim).box(-0.02, -0.08, z + 0.72, 0.56, 0.56, 0.1, 0.04);
    m.mat(p.black).box(0.35, -0.08, z + 0.2, 0.08, 0.6, 0.42, 0.04);
    for (const s of [-1, 1]) m.mat(p.eye).box(0.4, -0.08 + s * 0.15, z + 0.3, 0.04, 0.13, 0.2, 0.02);
    m.mat(p.yel).cyl([-0.02, -0.45, z + 0.42], 'y', 0.14, 0.12, -0.08, 10);
    m.mat(p.gun).tube([[-0.22, -0.3, z + 0.7], [-0.26, -0.32, z + 1.12]], 0.025, 5); m.mat(p.eye).dome([-0.26, -0.32, z + 1.13], 0.05, 0.05, 0.05, 6, 4, true);
    if (thick) m.mat(p.trim).box(0.1, -0.08, z + 0.04, 0.72, 0.9, 0.16, 0.05);
    m.at(0.02, 0.46, z + 0.38, () => { m.mat(p.dark).box(0, -0.02, -0.18, 0.34, 0.24, 0.36, 0.05); weaponMesh(m, p, weapon, weapon === 'longgun' || weapon === 'railgun' ? 0.85 : 0.98); });
  } else if (chassis === 'medium') {
    m.mat(p.main).prism([[-0.62, z + 0.12], [0.5, z + 0.12], [0.66, z + 0.38], [0.42, z + 0.78], [-0.44, z + 0.78], [-0.68, z + 0.5]], -0.54, 0.54, 0.1);
    m.mat(p.trim).box(-0.06, 0, z + 0.75, 0.62, 0.74, 0.13, 0.05);
    m.mat(p.black).box(0.52, -0.3, z + 0.36, 0.2, 0.34, 0.26, 0.04); m.mat(p.eye).box(0.61, -0.3, z + 0.44, 0.05, 0.24, 0.1, 0.02);
    m.mat(p.yel).box(-0.2, 0.1, z + 0.86, 0.26, 0.3, 0.1, 0.03); m.mat(p.gun).tube([[-0.4, -0.36, z + 0.8], [-0.46, -0.38, z + 1.35]], 0.03, 5);
    m.mat(p.dark).box(-0.62, 0, z + 0.26, 0.34, 0.7, 0.42, 0.06);
    if (thick) for (const s of [-1, 1]) m.at(0.36, s * 0.56, z + 0.1, () => m.mat(p.trim).box(0, 0, 0, 0.66, 0.15, 0.6, 0.05), s * -0.16);
    m.at(0.5, 0.14, z + 0.42, () => weaponMesh(m, p, weapon, 1.1));
  } else {
    m.mat(p.main).prism([[-0.98, z + 0.14], [0.8, z + 0.14], [1.06, z + 0.44], [0.62, z + 1.04], [-0.66, z + 1.04], [-1.1, z + 0.62]], -0.86, 0.86, 0.12);
    m.mat(p.trim).box(-0.1, 0.02, z + 0.99, 0.9, 1.05, 0.15, 0.06);
    m.mat(p.dark).cyl([-0.28, 0.3, z + 1.12], 'z', 0.32, 0.27, 0.2, 14); m.mat(p.steel).cyl([-0.28, 0.3, z + 1.32], 'z', 0.12, 0.1, 0.07, 10);
    m.mat(p.hot).box(0.34, -0.52, z + 1.04, 0.3, 0.26, 0.12, 0.03); m.mat(p.eye).box(0.82, -0.56, z + 0.52, 0.16, 0.34, 0.12, 0.03);
    m.mat(p.trim).box(-1.04, 0, z + 0.3, 0.5, 1.2, 0.5, 0.07); m.mat(p.grill).box(-1.3, 0, z + 0.36, 0.08, 0.8, 0.36, 0.02);
    m.mat(p.gun).tube([[-0.7, -0.6, z + 1.0], [-0.78, -0.64, z + 1.75]], 0.035, 5);
    for (const s of [-1, 1]) m.at(0.12, s * 0.88, z + 0.24, () => m.mat(thick ? p.trim : p.dark).box(0, 0, 0, 1.15, thick ? 0.24 : 0.12, 0.62, 0.07));
    if (armorFront === 'reactive') for (const s of [-1, 1]) for (let i = 0; i < 3; i++) m.mat(i % 2 ? p.yel : p.bolt).box(-0.24 + i * 0.38, s * 1.04, z + 0.36, 0.32, 0.12, 0.36, 0.04);
    m.at(0.86, 0.06, z + 0.5, () => weaponMesh(m, p, weapon, 1.5));
  }
  if (radar) m.at(chassis === 'light' ? -0.1 : -0.3 * k, chassis === 'light' ? -0.08 : -0.18 * k, z + (chassis === 'light' ? 0.8 : 0.62 * k), () => { m.mat(p.gun).tube([[0, 0, 0], [0, 0, 0.26 * k]], 0.05 * k); dish(m, p, 0.32 * k, 0.26 * k); });
  return m;
}
export function dish(m: Mesh, p: Pal, r: number, z: number): void {
  m.at(0, 0, z, () => {
    const seg = 14, prof: [number, number][] = [[0.02, 0], [0.45, 0.06], [0.8, 0.2], [1, 0.38]];
    m.solid(() => { for (const [mt, off] of [[p.trim, 0.05], [p.main, 0]] as const) { m.mat(mt); for (let i = 0; i + 1 < prof.length; i++) m.cyl([off * r, 0, 0], 'x', 0.001, 0.001, 0.001, 3, false).cyl([(prof[i]![1] + off) * r, 0, 0], 'x', prof[i]![0] * r, prof[i + 1]![0] * r, (prof[i + 1]![1] - prof[i]![1]) * r, seg, false); } });
    m.mat(p.steel).tube([[0, 0, 0], [0.62 * r, 0, 0]], 0.05 * r, 5); m.mat(p.yel).dome([0.66 * r, 0, 0], 0.12 * r, 0.12 * r, 0.12 * r, 8, 6, true);
  }, 0, 0.5);
}

/** Добытчик: кабина с лицом, кран и кузов; load — содержимое кузова. */
export function workerMesh(side: 0 | 1, load: 'none' | 'metal' | 'crystal', frame: number): Mesh {
  const m = new Mesh(), p = PAL[side], fr = frame / 3;
  for (const s of [-1, 1]) for (const x of [-0.72, 0.62]) wheel(m, p, x, s * 0.62, 0.36, 0.3, fr * Math.PI / 2, s);
  m.mat(p.gun).box(-0.05, 0, 0.34, 1.9, 0.86, 0.2, 0.05);
  m.mat(p.trim).box(0.56, 0, 0.5, 0.66, 0.84, 0.72, 0.12); m.mat(p.main).box(0.52, 0, 1.2, 0.56, 0.72, 0.13, 0.05);
  m.mat(p.black).box(0.88, 0, 0.72, 0.07, 0.66, 0.38, 0.04); for (const s of [-1, 1]) m.mat(p.eye).box(0.92, s * 0.16, 0.8, 0.04, 0.13, 0.19, 0.02);
  m.mat(p.yel).box(-0.5, 0, 0.54, 1.15, 1.0, 0.12, 0.03);
  for (const s of [-1, 1]) { m.mat(p.yel).box(-0.5, s * 0.47, 0.62, 1.15, 0.09, 0.42, 0.03); m.mat(p.yel).box(-0.5 + s * 0.55, 0, 0.62, 0.09, 1.0, 0.42, 0.03); m.mat(p.black).box(-0.5, s * 0.53, 0.72, 0.7, 0.03, 0.2, 0.01); }
  m.mat(p.dark).cyl([0.12, -0.3, 0.5], 'z', 0.15, 0.13, 0.7, 10); m.mat(p.yel).tube([[0.12, -0.3, 1.2], [-0.25, -0.2, 1.62], [-0.72, 0, 1.42]], 0.08); m.mat(p.gun).box(-0.74, 0, 1.2, 0.2, 0.26, 0.2, 0.04);
  if (load !== 'none') oreHeap(m, load, -0.5, 0, 0.62, 0.42);
  return m;
}
const ORE = mat('#8d95a8', M_ROCK, 0.35), ORE2 = mat('#6f778c', M_ROCK, 0.3), CRY = mat('#b57bff', M_GLASS, 0.6), CRY2 = mat('#8a4df0', M_GLASS, 0.6), CRYG = mat('#e0c2ff', M_GLOW);
export function oreHeap(m: Mesh, kind: 'metal' | 'crystal', x: number, y: number, z: number, r: number): void {
  if (kind === 'metal') for (let i = 0; i < 5; i++) { const a = i * 2.4; m.mat(i % 2 ? ORE : ORE2).rock([x + Math.cos(a) * r * 0.55 * (i ? 1 : 0), y + Math.sin(a) * r * 0.5 * (i ? 1 : 0), z + 0.18 + (i ? 0 : 0.16)], r * 0.62, r * 0.55, r * 0.6, i + 3); }
  else for (let i = 0; i < 6; i++) { const a = i * 1.05; m.mat(i % 2 ? CRY : CRY2).crystal([x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.45, z], r * 0.24, r * (1.3 + (i % 3) * 0.4), Math.cos(a) * 0.3, Math.sin(a) * 0.3); }
}
export { ORE, ORE2, CRY, CRY2, CRYG };
export const hullParts = (d: Design): HullParts => ({ chassis: d.chassis, drive: d.drive, engine: d.engine, armorFront: d.armorFront, armorSide: d.armorSide, cooling: d.cooling, module: d.module });
export type { V3 };
