import { M_CROSS, M_EMBLEM, M_GLASS, M_GLOW, M_GRILL, M_LEAF, M_PANEL, M_PLAIN, M_ROCK, Mesh, mat, type V3 } from './mesh.ts';
import { CRY, CRY2, CRYG, ORE, ORE2, PAL, dish, weaponMesh, type Pal } from './units.ts';

type S = 0 | 1;
const emb = [mat('#1c7f86', M_EMBLEM, 0.2, '#ffd34a'), mat('#c94c18', M_EMBLEM, 0.2, '#ffd34a')];
const conc = mat('#8f8a86', M_PANEL, 0.05), conc2 = mat('#6f6d70', M_PANEL, 0.05), belt = mat('#4b505c', M_GRILL, 0.1);
/** Зеркалим модель противника, чтобы ворота и детали смотрели на зрителя с обеих сторон карты. */
const start = (s: S): [Mesh, Pal] => { const m = new Mesh(); if (s) m.scale(1, -1, 1); return [m, PAL[s]]; };

function tower(m: Mesh, p: Pal, x: number, y: number, z: number, w: number, h: number, lamp = true): void {
  m.mat(p.dark).box(x, y, z, w * 1.12, w * 1.12, h * 0.2, 0.08); m.mat(p.main).box(x, y, z + h * 0.18, w, w, h * 0.66, 0.14, 0.05);
  m.mat(p.trim).box(x, y, z + h * 0.8, w * 1.08, w * 1.08, h * 0.13, 0.08); m.mat(p.gun).cyl([x, y, z + h * 0.92], 'z', w * 0.3, w * 0.26, h * 0.14, 12);
  if (lamp) m.mat(p.glow).cyl([x, y, z + h * 1.05], 'z', w * 0.2, w * 0.2, h * 0.06, 10);
  m.mat(p.gun).cyl([x, y, z + h * 1.11], 'z', w * 0.24, w * 0.16, h * 0.05, 12);
  for (const [dx, dy] of [[1, 0], [0, 1]] as const) { m.mat(p.glow).box(x + dx * w * 0.5, y + dy * w * 0.5, z + h * 0.42, dx ? 0.06 : w * 0.16, dy ? 0.06 : w * 0.16, h * 0.24, 0.02); }
}
function crate(m: Mesh, p: Pal, x: number, y: number, z: number, s: number, k = 0): void {
  m.mat(k === 1 ? p.main : k === 2 ? p.trim : p.yel).box(x, y, z, s, s, s * 0.8, 0.05); m.mat(k ? p.dark : p.black).box(x, y, z + s * 0.24, s * 1.03, s * 0.6, s * 0.3, 0.02); m.mat(p.gun).box(x, y, z + s * 0.24, s * 0.6, s * 1.03, s * 0.3, 0.02);
}
function rail(m: Mesh, p: Pal, pts: V3[], r = 0.09): void { m.mat(p.yel).tube(pts, r); }
function ladder(m: Mesh, p: Pal, x: number, y: number, z: number, h: number): void { for (const s of [-1, 1]) rail(m, p, [[x, y + s * 0.18, z], [x, y + s * 0.18, z + h]], 0.05); m.solid(() => { for (let i = 1; i < h / 0.3; i++) m.mat(p.yel).box(x, y, z + i * 0.3, 0.05, 0.34, 0.05, 0); }); }

export function hqMesh(s: S): Mesh {
  const [m, p] = start(s);
  m.mat(conc2).box(0, 0, 0, 9, 9, 0.28, 0.1); m.mat(p.haz).box(4.25, 0, 0.26, 0.4, 3.4, 0.05, 0.01);
  m.mat(p.dark).box(-0.2, 0, 0.26, 7, 7.2, 0.8, 0.14); m.mat(p.main).box(-0.3, 0, 1.0, 6.2, 6.4, 2.3, 0.26, 0.35);
  m.mat(p.trim).box(-0.3, 0, 3.2, 5.2, 5.4, 0.36, 0.12);
  // Наклонные панели крыши и второй ярус.
  m.mat(p.dark).box(-0.5, 0, 3.5, 4.4, 4.6, 1.3, 0.2, 0.3); m.mat(p.main).prism([[-2.6, 3.5], [2.1, 3.5], [1.4, 4.9], [-2.2, 4.9]], -1.5, 1.5, 0.08);
  for (const y of [-1.75, 1.75]) m.mat(p.trim).box(0.2, y, 3.52, 3.4, 0.62, 1.02, 0.12, 0.08);
  m.mat(p.trim).box(-0.5, 0, 4.85, 3, 3, 0.3, 0.1); m.mat(p.main).cyl([-0.5, 0, 5.1], 'z', 1.32, 1.12, 0.8, 8); m.mat(p.glow).cyl([-0.5, 0, 5.36], 'z', 1.31, 1.27, 0.16, 8);
  m.mat(p.trim).cyl([-0.5, 0, 5.9], 'z', 1.2, 0.95, 0.26, 8); m.mat(p.gun).cyl([-0.5, 0, 6.1], 'z', 0.4, 0.34, 0.45, 12);
  // Ворота с тёплым светом и рампа.
  m.mat(p.trim).box(3.0, 0, 0.3, 0.9, 3.6, 2.7, 0.16); m.mat(p.dark).box(3.1, 0, 2.7, 1.2, 3.9, 0.6, 0.12, 0.06); m.mat(p.hot).box(3.42, 0, 0.5, 0.1, 2.2, 1.85, 0.03);
  for (const y of [-1.42, 1.42]) { m.mat(p.main).box(3.4, y, 0.28, 0.9, 0.62, 2.5, 0.1, 0.04); m.mat(p.hot).box(3.88, y, 1.2, 0.05, 0.2, 0.9, 0.02); }
  m.mat(p.haz).box(3.58, 0, 2.42, 0.14, 2.3, 0.26, 0.02); m.mat(p.hot).box(3.72, 0, 2.92, 0.08, 1.5, 0.2, 0.02);
  m.mat(belt).prism([[3.4, 0.5], [5.4, 0.02], [3.4, 0.02]], -1.05, 1.05); for (const y of [-1.18, 1.18]) m.mat(p.haz).prism([[3.4, 0.66], [5.5, 0.12], [5.5, 0], [3.4, 0]], y - 0.12, y + 0.12);
  // Боковой фасад.
  m.mat(p.trim).box(-0.6, 3.28, 0.5, 2.6, 0.5, 1.9, 0.12); m.mat(p.grill).box(-0.6, 3.56, 0.8, 1.9, 0.08, 1.1, 0.02); m.mat(p.hot).box(-0.6, 3.1, 2.66, 2.2, 0.1, 0.24, 0.03);
  m.mat(p.dark).box(1.7, 3.3, 0.4, 1.1, 0.6, 1.5, 0.1); m.mat(p.eye).box(1.7, 3.62, 1.1, 0.6, 0.05, 0.3, 0.02); ladder(m, p, 0.95, 3.45, 0.3, 2.9);
  rail(m, p, [[-3.6, 3.6, 0.3], [-3.6, 3.6, 1.4], [-2.2, 3.62, 1.4], [-2.2, 3.62, 0.8]]); rail(m, p, [[2.4, 3.55, 0.3], [2.4, 3.55, 2.3], [2.4, 2.8, 3.2]], 0.11);
  for (const [x, y] of [[3.1, 3.3], [3.1, -3.3], [-3.3, 3.3], [-3.3, -3.3]] as const) tower(m, p, x, y, 0.24, 1.55, x > 0 ? 3.4 : 4.2);
  m.mat(p.grill).box(1.55, 0, 3.55, 0.9, 1.9, 0.5, 0.06); m.mat(p.yel).box(-1.9, 1.1, 5.1, 0.6, 0.6, 0.44, 0.06); m.mat(p.gun).cyl([-1.6, -1.6, 4.8], 'z', 0.3, 0.26, 1.3, 10); m.mat(p.gun).cyl([-2.3, -0.9, 4.8], 'z', 0.24, 0.2, 1.7, 10); m.mat(p.hot).cyl([-1.6, -1.6, 6.1], 'z', 0.2, 0.2, 0.04, 8);
  m.mat(p.gun).tube([[-2.3, 1.9, 4.6], [-2.3, 1.9, 7.2]], 0.05, 5); m.mat(p.red).dome([-2.3, 1.9, 7.2], 0.1, 0.1, 0.1, 6, 4, true);
  crate(m, p, 4.4, 2.6, 0.26, 0.75); crate(m, p, 4.35, 3.45, 0.26, 0.6, 1); crate(m, p, 4.4, -2.7, 0.26, 0.7, 2);
  return m;
}
export function factoryMesh(s: S): Mesh {
  const [m, p] = start(s);
  m.mat(conc2).box(-0.3, 0, 0, 7, 7, 0.24, 0.08);
  m.mat(p.dark).box(-1.1, 0, 0.22, 4.9, 6, 0.6, 0.12); m.mat(p.main).box(-1.1, 0, 0.8, 4.6, 5.7, 2.4, 0.26, 0.16); m.mat(p.trim).box(-1.1, 0, 3.1, 3.7, 4.9, 0.3, 0.1);
  m.mat(p.main).box(-1.1, -1.2, 3.35, 2.5, 1.7, 0.6, 0.14, 0.12); m.mat(p.grill).box(-1.1, 1.1, 3.35, 2.2, 1.5, 0.36, 0.06);
  for (const y of [-2.1, 0.0, 2.1]) rail(m, p, [[-2.9, y, 3.3], [-2.9, y, 3.75], [0.7, y, 3.75], [0.7, y, 3.3]], 0.12);
  // Ворота цеха.
  m.mat(p.yel).box(1.25, 0, 0.3, 0.5, 3.8, 2.7, 0.14); m.mat(p.haz).box(1.46, 0, 2.62, 0.18, 3.5, 0.34, 0.02); m.mat(p.hot).box(1.5, 0, 0.4, 0.08, 2.9, 2.15, 0.02);
  m.mat(p.black).box(1.54, 0, 1.9, 0.08, 2.8, 0.1, 0.01); for (const y of [-1.0, 1.0]) m.mat(p.dark).box(1.56, y, 0.4, 0.07, 0.16, 2.1, 0.01);
  for (const y of [-2.2, 2.2]) { m.mat(p.main).box(1.2, y, 0.24, 1.0, 0.86, 2.9, 0.12, 0.05); m.mat(p.eye).box(1.73, y, 1.6, 0.05, 0.3, 0.7, 0.02); }
  // Конвейер.
  m.mat(p.gun).box(3.3, 0, 0.12, 3.6, 2.3, 0.42, 0.06); m.mat(belt).box(3.3, 0, 0.52, 3.6, 1.8, 0.08, 0.02); for (const y of [-1.08, 1.08]) m.mat(p.haz).box(3.3, y, 0.5, 3.6, 0.2, 0.18, 0.03);
  for (let i = 0; i < 4; i++) m.mat(p.eye).box(1.9 + i * 0.95, 1.2, 0.26, 0.4, 0.04, 0.12, 0.01);
  // Кран-манипулятор.
  m.mat(p.gun).box(2.7, 2.5, 0.2, 1.1, 1.0, 0.7, 0.1); m.mat(p.yel).tube([[2.7, 2.5, 0.9], [2.7, 2.5, 3.3], [2.7, 0.7, 3.5]], 0.17); m.mat(p.yel).dome([2.7, 2.5, 3.35], 0.28, 0.28, 0.28, 10, 6, true); m.mat(p.gun).tube([[2.7, 0.7, 3.5], [2.7, 0.7, 2.4]], 0.09); m.mat(p.gun).box(2.7, 0.7, 2.1, 0.5, 0.5, 0.34, 0.06);
  // Бок.
  m.mat(p.trim).box(-1.4, 2.95, 0.5, 2.2, 0.3, 1.7, 0.1); m.mat(p.hot).box(-1.4, 3.12, 1.1, 1.5, 0.05, 0.5, 0.02); m.mat(p.dark).box(-2.9, 2.6, 0.24, 1.0, 1.0, 1.9, 0.1); ladder(m, p, 0.2, 3.02, 0.24, 2.8);
  rail(m, p, [[-3.4, 3.1, 0.3], [-3.4, 3.1, 1.2], [-2.4, 3.2, 1.2]], 0.1); m.mat(p.gun).cyl([-2.7, -2.1, 3.1], 'z', 0.34, 0.28, 1.5, 12); m.mat(p.yel).cyl([-2.7, -2.1, 4.3], 'z', 0.36, 0.36, 0.14, 12);
  crate(m, p, 2.3, -2.5, 0.24, 0.9, 1); crate(m, p, 3.2, -2.5, 0.24, 0.7); crate(m, p, 2.4, -2.5, 0.96, 0.6, 2);
  return m;
}
export function powerMesh(s: S): Mesh {
  const [m, p] = start(s);
  m.mat(conc2).box(0, 0, 0, 4.7, 4.7, 0.22, 0.08); m.mat(p.dark).box(0, 0, 0.2, 4.0, 4.0, 0.5, 0.1); m.mat(p.trim).box(0, 0, 0.6, 3.7, 3.7, 1.2, 0.2, 0.1);
  m.mat(emb[s]!).box(1.8, 0, 0.62, 0.22, 1.5, 1.2, 0.08); m.mat(emb[s]!).box(0, 1.8, 0.62, 1.5, 0.22, 1.2, 0.08);
  m.mat(p.main).box(0, 0, 1.75, 2.8, 2.8, 0.4, 0.12); m.mat(p.gun).cyl([0, 0, 2.1], 'z', 1.0, 0.9, 0.3, 16);
  for (let i = 0; i < 4; i++) { m.mat(p.glow).cyl([0, 0, 2.4 + i * 0.42], 'z', 0.66, 0.66, 0.28, 16); m.mat(p.steel).cyl([0, 0, 2.66 + i * 0.42], 'z', 0.82, 0.82, 0.16, 16); }
  m.mat(p.main).cyl([0, 0, 4.06], 'z', 0.8, 0.56, 0.36, 12); m.mat(p.gun).cyl([0, 0, 4.4], 'z', 0.3, 0.24, 0.3, 10);
  for (const [x, y] of [[1.5, 1.5], [1.5, -1.5], [-1.5, 1.5], [-1.5, -1.5]] as const) { m.mat(p.dark).cyl([x, y, 0.5], 'z', 0.5, 0.46, 1.5, 12); m.mat(p.glow).cyl([x, y, 2.0], 'z', 0.34, 0.34, 0.6, 12); m.mat(p.trim).cyl([x, y, 2.6], 'z', 0.42, 0.24, 0.24, 12); m.mat(p.gun).tube([[x, y, 2.8], [x * 0.75, y * 0.75, 3.1], [x * 0.45, y * 0.45, 2.9]], 0.06); }
  rail(m, p, [[2.2, 1.2, 0.25], [2.2, 1.2, 1.0], [1.8, 1.2, 1.0]], 0.09); rail(m, p, [[2.2, -1.3, 0.25], [2.2, -1.3, 1.0], [1.8, -1.3, 1.0]], 0.09); m.mat(p.haz).box(2.1, 0, 0.2, 0.2, 2.0, 0.14, 0.02);
  return m;
}
function plinth(m: Mesh, p: Pal, r: number, h: number): void {
  m.mat(conc2).cyl([0, 0, 0], 'z', r * 1.1, r * 1.08, 0.2, 8); m.mat(p.dark).cyl([0, 0, 0.18], 'z', r, r * 0.9, h * 0.5, 8); m.mat(p.main).cyl([0, 0, 0.18 + h * 0.5], 'z', r * 0.88, r * 0.7, h * 0.4, 8); m.mat(p.haz).cyl([0, 0, 0.18 + h * 0.46], 'z', r * 0.93, r * 0.9, h * 0.1, 8);
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; m.at(Math.cos(a) * r * 0.86, Math.sin(a) * r * 0.86, 0.1, () => m.mat(p.trim).box(0, 0, 0, r * 0.4, r * 0.34, h * 0.8, 0.07, 0.05), a); }
  m.mat(p.gun).cyl([0, 0, 0.18 + h * 0.88], 'z', r * 0.56, r * 0.5, h * 0.2, 14);
}
export function turretBase(s: S, big: boolean): Mesh { const [m, p] = start(s); plinth(m, p, big ? 1.7 : 1.5, big ? 1.1 : 1.3); return m; }
export const HEAD_Z = { turret: 1.5, artillery: 1.3 };
export function turretHead(s: S, kind: 'turret' | 'artillery'): Mesh {
  const m = new Mesh(), p = PAL[s], z = HEAD_Z[kind];
  if (kind === 'turret') {
    m.mat(p.main).prism([[-0.75, z], [0.6, z], [0.8, z + 0.4], [0.45, z + 0.95], [-0.5, z + 0.95], [-0.85, z + 0.5]], -0.62, 0.62, 0.1); m.mat(p.trim).box(-0.1, 0, z + 0.92, 0.7, 0.8, 0.14, 0.05); m.mat(p.eye).box(0.68, 0, z + 0.5, 0.14, 0.5, 0.14, 0.03);
    for (const y of [-0.78, 0.78]) { m.mat(p.trim).box(0, y, z + 0.16, 0.95, 0.34, 0.62, 0.07); m.at(0.36, y, z + 0.48, () => weaponMesh(m, p, 'cannon', 1.12)); }
    m.mat(p.gun).tube([[-0.45, 0.3, z + 1.0], [-0.5, 0.32, z + 1.6]], 0.035, 5); m.mat(p.red).dome([-0.5, 0.32, z + 1.62], 0.07, 0.07, 0.07, 6, 4, true);
  } else {
    m.mat(p.main).box(-0.2, 0, z, 1.7, 1.7, 0.5, 0.12, 0.08); for (const y of [-0.72, 0.72]) m.mat(p.trim).prism([[-0.7, z + 0.4], [0.5, z + 0.4], [0.3, z + 1.3], [-0.3, z + 1.3]], y - 0.16, y + 0.16, 0.08);
    m.at(-0.1, 0, z + 1.0, () => weaponMesh(m, p, 'howitzer', 1.9)); m.mat(p.yel).box(-1.0, 0, z + 0.4, 0.4, 0.8, 0.6, 0.06);
  }
  return m;
}
export function dockMesh(s: S): Mesh {
  const [m, p] = start(s);
  m.mat(conc2).box(0, 0, 0, 4.8, 4.8, 0.24, 0.08); m.mat(p.haz).box(0, 0, 0.22, 4.1, 4.1, 0.1, 0.03); m.mat(conc).box(0, 0, 0.26, 3.6, 3.6, 0.14, 0.03); m.mat(belt).box(0.4, 0, 0.38, 2.8, 1.6, 0.05, 0.01);
  m.mat(p.main).box(-1.75, 0, 0.24, 1.1, 3.8, 1.7, 0.14, 0.06); m.mat(p.cross).box(-1.18, 0, 0.6, 0.12, 1.25, 1.2, 0.04); m.mat(p.trim).box(-1.75, 0, 1.9, 0.9, 3.4, 0.2, 0.06);
  m.at(-1.75, -1.0, 2.1, () => { m.mat(p.cross).box(0, 0, 0, 0.9, 0.9, 0.8, 0.08); });
  for (const y of [-1.7, 1.7]) { m.mat(p.gun).cyl([-0.6, y, 0.3], 'z', 0.36, 0.3, 0.5, 12); m.mat(p.yel).tube([[-0.6, y, 0.7], [-0.5, y, 2.4], [0.7, y * 0.6, 2.6]], 0.14); m.mat(p.gun).dome([-0.5, y, 2.4], 0.22, 0.22, 0.22, 8, 6, true); m.mat(p.gun).tube([[0.7, y * 0.6, 2.6], [0.8, y * 0.5, 1.8]], 0.09); m.mat(p.glow).dome([0.8, y * 0.5, 1.74], 0.13, 0.13, 0.13, 8, 6, true); }
  for (const x of [-1.9, -1.3]) m.mat(p.glow).cyl([x, 1.35, 2.05], 'z', 0.2, 0.2, 0.6, 10);
  crate(m, p, 1.7, 1.9, 0.24, 0.6, 2);
  return m;
}
export function radarMesh(s: S): Mesh {
  const [m, p] = start(s);
  m.mat(conc2).box(0, 0, 0, 3.4, 3.4, 0.22, 0.08); m.mat(p.main).box(0, 0, 0.2, 2.5, 2.5, 1.2, 0.18, 0.12); m.mat(p.trim).box(0, 0, 1.36, 1.9, 1.9, 0.24, 0.08); m.mat(p.eye).box(1.24, 0, 0.7, 0.05, 1.3, 0.24, 0.02); m.mat(p.grill).box(0, 1.24, 0.5, 1.3, 0.05, 0.6, 0.02);
  for (const [x, y] of [[0.7, 0.7], [0.7, -0.7], [-0.7, 0.7], [-0.7, -0.7]] as const) m.mat(p.yel).tube([[x, y, 1.5], [x * 0.45, y * 0.45, 4.1]], 0.09, 6);
  for (const [z, w] of [[2.2, 1.12], [3.1, 0.84]] as const) for (const q of [-1, 1]) { m.mat(p.gun).box(0, q * w / 2, z, w, 0.08, 0.1, 0.01); m.mat(p.gun).box(q * w / 2, 0, z, 0.08, w, 0.1, 0.01); }
  m.mat(p.trim).cyl([0, 0, 4.05], 'z', 0.56, 0.5, 0.24, 12); m.mat(p.gun).cyl([0, 0, 4.25], 'z', 0.2, 0.2, 0.4, 10);
  return m;
}
export const DISH_Z = { hq: 6.5, radar: 4.5 };
export function dishMesh(s: S, r: number, z: number): Mesh { const m = new Mesh(); dish(m, PAL[s], r, z); return m; }
export function relayMesh(s: S): Mesh {
  const [m, p] = start(s);
  m.mat(conc2).box(0, 0, 0, 4.2, 4.2, 0.22, 0.08); m.mat(p.main).box(-0.8, 0, 0.2, 1.9, 2.9, 1.3, 0.16, 0.1);
  m.mat(p.yel).prism([[-1.6, 1.5], [0.0, 1.5], [0.4, 2.5], [-2.0, 2.5]], -1.1, 1.1, 0.06); m.mat(p.black).box(-0.8, 0, 2.36, 2.0, 1.9, 0.18, 0.03); for (let i = 0; i < 4; i++) m.mat(i % 2 ? ORE : ORE2).rock([-1.3 + i * 0.35, (i % 2) * 0.6 - 0.3, 2.55], 0.42, 0.4, 0.36, i + 9);
  m.mat(p.gun).prism([[0.1, 1.2], [2.1, 0.3], [2.1, 0.1], [0.1, 0.9]], -0.55, 0.55); m.mat(belt).prism([[0.1, 1.28], [2.1, 0.38], [2.1, 0.3], [0.1, 1.2]], -0.45, 0.45); m.mat(p.hot).box(0.18, 0.95, 0.7, 0.05, 0.5, 0.3, 0.02);
  m.mat(p.dark).box(-1.6, 1.5, 0.2, 0.8, 0.8, 2.2, 0.1); m.mat(p.glow).cyl([-1.6, 1.5, 2.4], 'z', 0.2, 0.2, 0.3, 10); crate(m, p, 1.3, 1.5, 0.2, 0.8); crate(m, p, 0.5, 1.6, 0.2, 0.65, 1); crate(m, p, 1.4, -1.5, 0.2, 0.75, 2);
  return m;
}
const bubble = [mat('#59d9e8', M_GLASS, 0.9), mat('#ffb45a', M_GLASS, 0.9)];
export function labMesh(s: S): Mesh {
  const [m, p] = start(s);
  m.mat(conc2).cyl([0, 0, 0], 'z', 2.6, 2.55, 0.22, 8); m.mat(p.dark).cyl([0, 0, 0.2], 'z', 2.2, 2.1, 0.5, 8); m.mat(p.trim).cyl([0, 0, 0.68], 'z', 2.05, 1.8, 0.95, 8); m.mat(p.main).cyl([0, 0, 1.6], 'z', 1.72, 1.6, 0.28, 16); m.mat(p.glow).cyl([0, 0, 1.86], 'z', 1.5, 1.5, 0.12, 16);
  m.mat(bubble[s]!).dome([0, 0, 1.95], 1.42, 1.42, 1.5, 18, 8); m.mat(p.steel).cyl([0, 0, 3.4], 'z', 0.26, 0.12, 0.7, 10); m.mat(p.glow).dome([0, 0, 4.18], 0.2, 0.2, 0.2, 10, 6, true);
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + 0.3; m.mat(p.main).tube([[Math.cos(a) * 1.7, Math.sin(a) * 1.7, 1.7], [Math.cos(a) * 1.3, Math.sin(a) * 1.3, 2.9], [Math.cos(a) * 0.3, Math.sin(a) * 0.3, 3.5]], 0.09); }
  m.mat(p.yel).box(2.0, 0, 0.3, 0.5, 1.1, 1.0, 0.08); m.mat(p.hot).box(2.26, 0, 0.5, 0.05, 0.6, 0.6, 0.02); for (const x of [-0.6, 0.6]) { m.mat(CRY).crystal([x, 2.1, 0.5], 0.22, 1.0, 0, 0.1); m.mat(p.gun).cyl([x, 2.1, 0.2], 'z', 0.36, 0.3, 0.36, 10); }
  return m;
}
export function scaffoldMesh(r: number): Mesh {
  const m = new Mesh(), p = PAL[0], w = r * 0.92, h = r * 1.25;
  m.mat(conc2).box(0, 0, 0, r * 2, r * 2, 0.18, 0.06); m.mat(p.haz).box(r * 0.97, 0, 0.1, 0.12, r * 1.7, 0.12, 0.02); m.mat(p.haz).box(0, r * 0.97, 0.1, r * 1.7, 0.12, 0.12, 0.02);
  for (const [x, y] of [[w, w], [w, -w], [-w, w], [-w, -w]] as const) m.mat(p.yel).tube([[x, y, 0.1], [x, y, h]], 0.08, 6);
  for (const z of [h * 0.5, h]) for (const q of [-1, 1]) { m.mat(p.yel).tube([[-w, q * w, z], [w, q * w, z]], 0.06, 6); m.mat(p.yel).tube([[q * w, -w, z], [q * w, w, z]], 0.06, 6); }
  m.mat(p.gun).tube([[w, -w, 0.1], [w, w, h * 0.5]], 0.05, 5); m.mat(p.gun).tube([[-w, w, 0.1], [w, w, h * 0.5]], 0.05, 5);
  return m;
}
export function depositMesh(kind: 'metal' | 'crystal', level: number): Mesh {
  const m = new Mesh(), p = PAL[0], k = [0.55, 0.8, 1][level]!;
  if (kind === 'metal') {
    const n = [4, 7, 11][level]!;
    for (let i = 0; i < n; i++) { const a = i * 2.4, r = 0.25 + Math.sqrt(i) * 0.5; m.mat(i % 3 ? ORE : ORE2).rock([Math.cos(a) * r, Math.sin(a) * r, 0.42 * k], 0.78 * k + (i % 3) * 0.1, 0.7 * k, (1.35 - r * 0.34) * k, i + 1, 6, 5, 0.42); }
    crate(m, p, 1.5, 1.35, 0, 0.72); if (level > 0) { crate(m, p, -1.6, 1.3, 0, 0.62); m.mat(ORE).rock([1.5, 1.35, 0.7], 0.34, 0.32, 0.3, 5); }
    if (level > 1) for (let i = 0; i < 3; i++) m.mat(mat('#7fa6e8', M_GLASS, 0.6)).crystal([0.3 - i * 0.6, 0.9 - i * 0.7, 0.5], 0.22, 1.2 + i * 0.2, 0.15 * (i - 1), 0.12);
  } else {
    const n = [4, 7, 11][level]!;
    for (let i = 0; i < 4; i++) { const a = i * 1.7; m.mat(ORE2).rock([Math.cos(a) * 1.1, Math.sin(a) * 1.0, 0.1], 0.7, 0.6, 0.4, i + 20); }
    for (let i = 0; i < n; i++) { const a = i * 2.4, r = Math.sqrt(i) * 0.42; m.mat(i % 3 === 1 ? CRY2 : CRY).crystal([Math.cos(a) * r, Math.sin(a) * r, 0], (0.34 + (i % 2) * 0.1) * k, (2.5 - r * 0.9) * k, Math.cos(a) * r * 0.24, Math.sin(a) * r * 0.24); }
    m.mat(CRYG).crystal([0.5, 0.6, 0.1], 0.16, 0.9 * k, 0.2, 0.3);
  }
  return m;
}
const trunk = mat('#7a5636', M_ROCK, 0.05), leaf = [mat('#6f9a3e', M_LEAF, 0.05), mat('#5b8838', M_LEAF, 0.05), mat('#83a844', M_LEAF, 0.05), mat('#4c7a3c', M_LEAF, 0.05)], stone = [mat('#a39384', M_ROCK, 0.1), mat('#8d7f76', M_ROCK, 0.1), mat('#b5a390', M_ROCK, 0.1)];
export function treeMesh(v: number): Mesh {
  const m = new Mesh(), c = leaf[v % 4]!, c2 = leaf[(v + 2) % 4]!, h = 1 + (v % 3) * 0.16;
  m.mat(trunk).tube([[0, 0, 0], [0.06, 0.03, 0.8 * h], [0, 0, 1.3 * h]], 0.17, 7);
  if (v % 5 < 3) { // раскидистое
    m.mat(c).rock([0, 0, 1.75 * h], 0.98, 0.95, 0.78, v + 1, 9, 7, 0.22, true); m.mat(c2).rock([0.42, 0.4, 1.4 * h], 0.62, 0.6, 0.5, v + 7, 8, 6, 0.22, true); m.mat(c).rock([-0.46, 0.34, 1.5 * h], 0.58, 0.56, 0.48, v + 13, 8, 6, 0.22, true); m.mat(c).rock([0.05, -0.05, 2.35 * h], 0.62, 0.6, 0.52, v + 19, 8, 6, 0.22, true);
  } else for (let i = 0; i < 3; i++) m.mat(i % 2 ? c2 : c).rock([0, 0, (0.95 + i * 0.72) * h], 1.02 - i * 0.27, 1.02 - i * 0.27, 0.62, v + i * 5, 9, 5, 0.2, true); // ель
  return m;
}
export function rockMesh(v: number): Mesh {
  const m = new Mesh(), a = stone[v % 3]!, b = stone[(v + 1) % 3]!;
  m.mat(a).rock([0, 0, 0.4], 0.95, 0.85, 1.05 + (v % 3) * 0.28, v * 3 + 2, 7, 5, 0.4); m.mat(b).rock([0.62, 0.5, 0.18], 0.55, 0.5, 0.5, v * 5 + 1, 6, 5, 0.4); if (v % 2) m.mat(a).rock([-0.66, 0.42, 0.14], 0.46, 0.42, 0.42, v * 7, 6, 4, 0.4);
  return m;
}
export function wreckMesh(s: S, size: number): Mesh {
  const m = new Mesh(), burnt = mat('#3b3a40', M_PANEL, 0.08), dk = mat('#2a2a30', M_PLAIN, 0.05), team = s ? mat('#8d4527', M_PANEL, 0.05) : mat('#2b5f63', M_PANEL, 0.05), k = [0.75, 1.1, 1.6][size]!;
  m.at(0, 0, 0.02, () => m.mat(burnt).box(0, 0, 0, 1.5 * k, 0.95 * k, 0.42 * k, 0.08, 0.05), 0.25, 0.09, 0.14); m.at(0.2 * k, -0.1 * k, 0.36 * k, () => m.mat(team).box(0, 0, 0, 0.8 * k, 0.6 * k, 0.32 * k, 0.07, 0.06), -0.5, -0.25, 0.2);
  m.at(-0.75 * k, 0.6 * k, 0, () => m.mat(team).box(0, 0, 0, 0.55 * k, 0.4 * k, 0.1 * k, 0.03), 0.8, 0.35); m.at(0.3 * k, 0.1 * k, 0.5 * k, () => m.mat(dk).cyl([0, 0, 0], 'x', 0.08 * k, 0.07 * k, 0.9 * k, 9), 0.7, -0.3);
  m.mat(dk).cyl([0.8 * k, 0.55 * k, 0.05], 'z', 0.26 * k, 0.26 * k, 0.14 * k, 12); m.mat(dk).cyl([-0.4 * k, -0.7 * k, 0.05], 'z', 0.22 * k, 0.22 * k, 0.12 * k, 12); m.mat(mat('#ff7a2a', M_GLOW)).box(-0.3 * k, 0.2 * k, 0.4 * k, 0.16 * k, 0.12 * k, 0.05, 0.01);
  return m;
}
/** Полотнище флага: волна задаётся фазой. */
export function flagMesh(s: S, ph: number): Mesh {
  const m = new Mesh(), p = PAL[s];
  m.mat(p.gun).tube([[0, 0, 0], [0, 0, 3.3]], 0.055, 6); m.mat(p.yel).dome([0, 0, 3.35], 0.1, 0.1, 0.1, 8, 6, true);
  const n = 7, y = (i: number): number => Math.sin(ph + i * 0.95) * 0.13 * (i / n), cloth = mat(s ? '#e8602a' : '#23999c', M_PLAIN, 0.1), sign = mat('#f2ead9', M_PLAIN, 0.1);
  m.solid(() => { for (let i = 0; i < n; i++) { const a = i / n * 1.35 + 0.05, b = (i + 1) / n * 1.35 + 0.05, cut = i === n - 1 ? 0.22 : 0; m.mat(cloth); for (const q of [-0.01, 0.01]) m.quad([a, y(i) + q, 1.7], [b, y(i + 1) + q, 1.7 + cut], [b, y(i + 1) + q, 3.15 - cut * 0.2], [a, y(i) + q, 3.15], [0.15, 0.95, 0.25]); } });
  m.solid(() => { m.mat(sign); for (const [x0, z0, x1, z1] of [[0.42, 2.85, 0.6, 2.2], [0.6, 2.2, 0.72, 2.75], [0.72, 2.75, 0.84, 2.2], [0.84, 2.2, 1.02, 2.85]] as const) { const i0 = (x0 - 0.05) / 1.35 * n, i1 = (x1 - 0.05) / 1.35 * n; m.quad([x0, y(i0) + 0.05, z0 - 0.1], [x1, y(i1) + 0.05, z1 - 0.1], [x1, y(i1) + 0.05, z1 + 0.1], [x0, y(i0) + 0.05, z0 + 0.1], [0.15, 0.95, 0.25]); } });
  return m;
}
/** Бюст робота-инженера для панели агента. Смотрит вдоль +y (на зрителя при view 0). */
export function portraitMesh(mood: 'idle' | 'blink' | 'talk' | 'think' | 'alert'): Mesh {
  const m = new Mesh(), p = PAL[0], white = mat('#f1ece2', M_PLAIN, 0.35), visor = mat('#141b28', M_PLAIN, 0.6), eye = mat(mood === 'alert' ? '#ffc04a' : '#7df0ff', M_GLOW), or = mat('#f0982c', M_PLAIN, 0.3), teal = p.main, gl = p.gun;
  // Торс и плечи.
  m.mat(white).box(0, 0, -1.9, 2.1, 1.3, 1.5, 0.3, 0.12); m.mat(teal).box(0, 0.62, -1.75, 1.2, 0.2, 0.9, 0.1); m.mat(eye).box(0, 0.74, -1.3, 0.5, 0.06, 0.12, 0.03); m.mat(gl).cyl([0, 0, -0.45], 'z', 0.42, 0.38, 0.35, 14);
  for (const s of [-1, 1]) { m.mat(teal).dome([s * 1.35, 0, -0.95], 0.52, 0.55, 0.52, 14, 8, true); m.mat(or).cyl([s * 1.42, 0.1, -0.95], 'y', 0.2, 0.18, 0.5, 12); }
  // Рука с поднятым пальцем.
  m.mat(white).tube([[1.5, 0.2, -1.2], [1.95, 0.55, -1.35], [1.98, 0.85, -0.55]], 0.19, 9); m.mat(white).box(1.98, 0.86, -0.62, 0.5, 0.4, 0.46, 0.13); m.mat(gl).tube([[1.9, 0.92, -0.2], [1.86, 0.95, 0.5]], 0.12, 8); m.mat(gl).tube([[2.08, 0.98, -0.2], [2.16, 1.12, -0.02], [2.06, 1.2, -0.22]], 0.09, 8); m.mat(gl).tube([[1.72, 1.0, -0.42], [1.62, 1.14, -0.24]], 0.09, 8);
  // Голова: скруглённый белый корпус и тёмный визор.
  m.at(0, 0, 0, () => {
    m.solid(() => { m.mat(white).box(0, 0, -0.32, 2.12, 1.55, 1.75, 0.5, 0.02); }); m.mat(teal).box(0, -0.05, 1.32, 0.95, 1.0, 0.2, 0.09); m.mat(or).box(0, -0.05, 1.46, 0.5, 0.6, 0.14, 0.06);
    m.solid(() => { m.mat(visor).box(0, 0.68, -0.12, 1.62, 0.3, 1.16, 0.26); });
    const ey = 0.86;
    for (const s of [-1, 1]) {
      const x = s * 0.36 + (mood === 'think' ? 0.12 : 0), z = 0.42 + (mood === 'think' ? 0.12 : 0);
      if (mood === 'blink') m.mat(eye).box(x, ey, z, 0.32, 0.05, 0.07, 0.02); else m.mat(eye).box(x, ey, z - 0.2, 0.25, 0.05, mood === 'alert' ? 0.5 : 0.42, 0.1);
      if (mood === 'alert') m.at(x, ey + 0.02, z + 0.36, () => m.mat(eye).box(0, 0, 0, 0.36, 0.04, 0.07, 0.01), 0, s * -0.3);
    }
    m.mat(eye); if (mood === 'talk') m.box(0, ey, -0.02, 0.3, 0.05, 0.15, 0.05); else if (mood === 'think') m.box(0.1, ey, 0.05, 0.2, 0.05, 0.05, 0.01); else for (const [x, z] of [[-0.12, 0.08], [0, 0.04], [0.12, 0.08]] as const) m.box(x, ey, z, 0.12, 0.05, 0.05, 0.01);
    for (const s of [-1, 1]) { m.mat(or).cyl([s * 1.04, 0, 0.45], 'x', 0.52, 0.46, s * 0.2, 18); m.mat(gl).cyl([s * 1.22, 0, 0.45], 'x', 0.36, 0.3, s * 0.14, 16); m.mat(teal).cyl([s * 1.34, 0, 0.45], 'x', 0.16, 0.14, s * 0.06, 12); }
    m.mat(gl).tube([[-1.0, 0.2, 1.0], [-1.1, 0.15, 1.75]], 0.05, 6); m.mat(eye).dome([-1.1, 0.15, 1.78], 0.1, 0.1, 0.1, 8, 6, true);
  }, -0.14, 0, 0.05);
  return m;
}
export type IconName = 'metal' | 'gear' | 'energy' | 'units' | 'crystal' | 'armor' | 'gun' | 'engine' | 'module' | 'coin' | 'reactor' | 'cooling';
export function iconMesh(n: IconName): Mesh {
  const m = new Mesh(), p = PAL[0], sil = mat('#c3cad6', M_PLAIN, 0.5), blu = mat('#7fa2c4', M_PLAIN, 0.4);
  if (n === 'metal') { m.mat(sil).prism([[-0.9, 0], [0.9, 0], [0.62, 0.62], [-0.62, 0.62]], -0.5, 0.5, 0.05); }
  else if (n === 'gear') { m.solid(() => { m.mat(blu).cyl([0, -0.2, 0], 'y', 0.72, 0.72, 0.4, 18); for (let i = 0; i < 8; i++) m.at(0, 0, 0, () => m.box(0.82, 0, -0.17, 0.34, 0.4, 0.34, 0.04), 0, i * Math.PI / 4); }); m.mat(p.black).cyl([0, 0.16, 0], 'y', 0.3, 0.3, 0.08, 14); }
  else if (n === 'energy') { m.mat(mat('#ffc83a', M_PLAIN, 0.3)).prism([[0.25, 1], [-0.62, -0.1], [-0.08, -0.1], [-0.3, -1], [0.62, 0.22], [0.08, 0.22]], -0.14, 0.14); }
  else if (n === 'units') { for (const [x, y, s] of [[-0.55, -0.4, 0.8], [0.55, -0.4, 0.8], [0, 0.3, 1]] as const) { m.mat(sil).box(x, y, -0.7 * s, 0.7 * s, 0.4, 0.8 * s, 0.14); m.mat(blu).box(x, y, 0.16 * s, 0.56 * s, 0.4, 0.52 * s, 0.12); } }
  else if (n === 'crystal') { m.mat(CRY).crystal([0, 0, -0.9], 0.4, 2, 0, 0, 6); m.mat(CRY2).crystal([-0.5, 0.1, -0.9], 0.27, 1.25, -0.16, 0, 6); m.mat(CRY).crystal([0.5, 0.15, -0.9], 0.25, 1.1, 0.2, 0, 6); }
  else if (n === 'coin') { m.mat(mat('#f2b63a', M_PLAIN, 0.6)).cyl([0, -0.12, 0], 'y', 0.95, 0.95, 0.24, 22); m.mat(mat('#ffdc7a', M_PLAIN, 0.4)).cyl([0, 0.12, 0], 'y', 0.72, 0.72, 0.05, 20); m.mat(mat('#b97d18')).box(0, 0.2, -0.36, 0.2, 0.06, 0.72, 0.03); }
  else if (n === 'armor') { m.at(0, 0, 0, () => { m.mat(blu).prism([[-0.95, -0.5], [0.75, -0.5], [0.95, 0.1], [0.5, 0.6], [-0.7, 0.6]], -0.42, 0.42, 0.14); m.mat(sil).box(0, 0.46, -0.3, 1.0, 0.12, 0.62, 0.05); }, 0.2); }
  else if (n === 'gun') { const q = { ...p, steel: sil, gun: blu, main: blu, trim: sil, yel: p.yel } as Pal; m.at(-0.95, 0, -0.5, () => weaponMesh(m, q, 'longgun', 0.92), 0, 0.5); }
  else if (n === 'engine') { m.mat(blu).box(0, 0, -0.55, 1.25, 0.9, 0.85, 0.12); m.mat(sil).cyl([0.62, 0, -0.12], 'x', 0.42, 0.38, 0.22, 14); m.mat(p.black).cyl([0.84, 0, -0.12], 'x', 0.26, 0.26, 0.04, 12); for (let i = 0; i < 3; i++) m.mat(sil).box(-0.4 + i * 0.36, 0, 0.28, 0.2, 0.7, 0.3, 0.05); m.mat(p.yel).tube([[-0.6, 0.4, -0.3], [-0.85, 0.5, 0.0], [-0.5, 0.45, 0.35]], 0.08); }
  else if (n === 'module') { m.mat(blu).box(0, 0, -0.7, 1.2, 1.2, 0.6, 0.1); m.mat(sil).box(-0.1, 0, -0.12, 0.8, 0.8, 0.5, 0.1); m.mat(p.glow).box(0.05, 0.42, 0.02, 0.4, 0.04, 0.2, 0.02); m.mat(blu).box(0.4, 0.3, -0.12, 0.3, 0.3, 0.75, 0.06); m.mat(sil).cyl([-0.3, -0.2, 0.36], 'z', 0.14, 0.12, 0.4, 10); }
  else if (n === 'reactor') { m.mat(blu).cyl([0, 0, -0.8], 'z', 0.7, 0.7, 0.3, 14); for (let i = 0; i < 3; i++) { m.mat(p.glow).cyl([0, 0, -0.5 + i * 0.36], 'z', 0.46, 0.46, 0.24, 14); m.mat(sil).cyl([0, 0, -0.28 + i * 0.36], 'z', 0.58, 0.58, 0.14, 14); } }
  else { m.mat(blu).box(0, 0, -0.75, 1.3, 1.1, 0.3, 0.08); for (let i = 0; i < 5; i++) m.mat(sil).box(-0.5 + i * 0.25, 0, -0.45, 0.11, 0.95, 1.0, 0.03); m.mat(p.glow).tube([[-0.6, 0.55, 0.3], [0.6, 0.55, 0.3]], 0.07); }
  return m;
}
export { M_CROSS, M_GLOW };
