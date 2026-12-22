// Original procedural models. Every part of a design is visible on the machine.
import type { Design } from '../sim/design.ts';
import type { BuildingType } from '../sim/types.ts';
import { ball, box, cylinder, decal, hull, rod, transform } from './solid.ts';
import type { Model, Prim, V3 } from './solid.ts';

export interface Palette {
  main: string;
  dark: string;
  cream: string;
  accent: string;
  glow: string;
  shot: string;
  flag: string;
}

export const PALETTES: [Palette, Palette] = [
  { main: '#1f8f94', dark: '#155c66', cream: '#e9e0cc', accent: '#f4b13b', glow: '#6ff1ff', shot: '#48c8ff', flag: '#1f9aa0' },
  { main: '#dd5a22', dark: '#98381a', cream: '#c9a58a', accent: '#f4b13b', glow: '#ffb13a', shot: '#ff5036', flag: '#e8632a' },
];

const STEEL = '#565d68';
const DARK = '#34373f';
const RUBBER = '#474a54';
const LIGHTSTEEL = '#a8adb5';

// ------------------------------------------------------------------ helpers

/** Screen face with two eyes, on the front of a head box. */
function face(x: number, z: number, w: number, h: number, p: Palette, layer: number): Prim[] {
  const quad = (y0: number, y1: number, z0: number, z1: number): V3[] => [[x, y0, z0], [x, y1, z0], [x, y1, z1], [x, y0, z1]];
  return [
    decal(quad(-w / 2, w / 2, z, z + h), '#20242c', layer),
    decal(quad(-w * 0.32, -w * 0.1, z + h * 0.32, z + h * 0.72), p.glow, layer, true),
    decal(quad(w * 0.1, w * 0.32, z + h * 0.32, z + h * 0.72), p.glow, layer, true),
  ];
}

function wheel(x: number, y: number, r: number, w: number, p: Palette, phase: number): Prim[] {
  const out: Prim[] = [rod([x, y - w / 2, r], [x, y + w / 2, r], r, RUBBER, { n: 10 })];
  const cap = y > 0 ? y + w / 2 + 0.015 : y - w / 2 - 0.015;
  out.push(rod([x, cap - 0.02, r], [x, cap + 0.02, r], r * 0.5, LIGHTSTEEL, { n: 8 }));
  const a = phase * 0.8;
  out.push(rod([x + Math.cos(a) * r * 0.25, cap - 0.03, r + Math.sin(a) * r * 0.25], [x + Math.cos(a) * r * 0.25, cap + 0.05, r + Math.sin(a) * r * 0.25], r * 0.13, p.accent, { n: 6 }));
  return out;
}

function track(y: number, len: number, h: number, w: number, p: Palette, phase: number): Prim[] {
  const profile = (yy: number): V3[] => {
    const l = len / 2;
    const r = h / 2;
    return [[-l + r, yy, 0], [l - r, yy, 0], [l, yy, r * 0.8], [l, yy, h * 0.75], [l - r * 0.7, yy, h], [-l + r * 0.7, yy, h], [-l, yy, h * 0.75], [-l, yy, r * 0.8]];
  };
  const out: Prim[] = [hull(profile(y - w / 2), profile(y + w / 2), RUBBER)];
  const side = y > 0 ? y + w / 2 + 0.01 : y - w / 2 - 0.01;
  for (let i = 0; i < 4; i++) {
    const x = -len / 2 + h / 2 + (i * (len - h)) / 3;
    out.push(rod([x, side - 0.02, h * 0.45], [x, side + 0.03, h * 0.45], h * 0.27, LIGHTSTEEL, { n: 8 }));
    const a = phase * 0.9 + i;
    out.push(rod([x + Math.cos(a) * h * 0.12, side, h * 0.45 + Math.sin(a) * h * 0.12], [x + Math.cos(a) * h * 0.12, side + (y > 0 ? 0.07 : -0.07), h * 0.45 + Math.sin(a) * h * 0.12], h * 0.06, DARK, { n: 6 }));
  }
  // fender
  out.push(box(0, y, h, len * 0.96, w * 1.12, 0.12, p.cream, { layer: 0, bevel: 0.1 }));
  return out;
}

function armourParts(d: Design, len: number, wid: number, z: number, h: number, p: Palette, side: number): Prim[] {
  const out: Prim[] = [];
  const front = len / 2;
  const stripes = (x: number, ww: number, zz: number, hh: number) => {
    for (let i = -2; i <= 2; i += 2) {
      const y0 = (i * ww) / 6 - ww / 14;
      out.push(decal([[x, y0, zz], [x, y0 + ww / 9, zz], [x - hh * 0.22, y0 + ww / 6, zz + hh], [x - hh * 0.22, y0 + ww / 18, zz + hh]], p.accent, 0));
    }
  };
  if (d.armor === 'plate') {
    for (const s of [-1, 1]) out.push(box(-0.02, s * (side + 0.06), z + h * 0.15, len * 0.8, 0.12, h * 0.75, p.cream, { bevel: 0.04 }));
    out.push(box(front + 0.05, 0, z + h * 0.1, 0.14, wid * 0.8, h * 0.7, p.cream, { lean: -0.06 }));
  }
  if (d.armor === 'front' || d.armor === 'heavy') {
    const t = 0.24;
    out.push(box(front + 0.14, 0, z - h * 0.2, t, wid * 1.3, h * 1.35, p.dark, { lean: -h * 0.3, taperY: 0.86, top: p.main }));
    stripes(front + 0.14 + t / 2 + 0.012, wid * 1.2, z - h * 0.1, h * 0.95);
  }
  if (d.armor === 'heavy') {
    for (const s of [-1, 1]) {
      out.push(box(-0.05, s * (side + 0.1), z - h * 0.15, len * 0.94, 0.2, h * 1.05, p.main, { bevel: 0.06, top: p.cream }));
      for (let i = -1; i <= 1; i++)
        out.push(box(i * len * 0.28, s * (side + 0.22), z + h * 0.15, len * 0.14, 0.05, h * 0.35, STEEL));
    }
    out.push(box(-front - 0.07, 0, z, 0.16, wid, h * 0.9, p.dark));
  }
  if (d.armor === 'reactive') {
    const blocks = 4;
    for (const s of [-1, 1])
      for (let i = 0; i < blocks; i++)
        out.push(box(-len * 0.36 + (i * len * 0.72) / (blocks - 1), s * (side + 0.1), z + h * 0.15, len * 0.17, 0.2, h * 0.7, '#9a9a3f', { bevel: 0.03, top: '#c5c35a' }));
    for (let i = -1; i <= 1; i++)
      out.push(box(front + 0.14, i * wid * 0.34, z + h * 0.05, 0.2, wid * 0.28, h * 0.75, '#9a9a3f', { lean: -0.08, top: '#c5c35a' }));
  }
  return out;
}

function driveAndModules(d: Design, rear: number, wid: number, z: number, p: Palette, k: number): Prim[] {
  const out: Prim[] = [];
  if (d.drive === 'turbo') {
    for (const s of [-1, 1]) {
      out.push(rod([rear + 0.25 * k, s * wid * 0.32, z + 0.12 * k], [rear - 0.32 * k, s * wid * 0.32, z + 0.34 * k], 0.13 * k, LIGHTSTEEL));
      out.push(ball([rear - 0.38 * k, s * wid * 0.32, z + 0.37 * k], 0.11 * k, '#ff9a2a', 0, true));
    }
    out.push(box(rear - 0.05, 0, z + 0.45 * k, 0.18 * k, wid * 0.9, 0.07 * k, p.accent, { layer: 1 }));
  }
  let slot = 0;
  for (const m of d.modules) {
    const y = (slot++ === 0 ? -1 : 1) * wid * 0.26;
    const x = rear + 0.28 * k;
    if (m === 'reactor') {
      out.push(cylinder(x, y, z, 0.2 * k, 0.55 * k, STEEL, { layer: 1 }));
      out.push(cylinder(x, y, z + 0.18 * k, 0.215 * k, 0.16 * k, p.glow, { layer: 1 }));
      out.push(ball([x, y, z + 0.6 * k], 0.11 * k, p.glow, 1, true));
    } else if (m === 'cooling') {
      for (let i = 0; i < 4; i++) out.push(box(x - 0.2 * k + i * 0.14 * k, y, z, 0.07 * k, 0.4 * k, 0.4 * k, LIGHTSTEEL, { layer: 1 }));
    } else {
      out.push(rod([x, y, z], [x, y, z + 0.75 * k], 0.04 * k, DARK, { layer: 1 }));
      out.push(cylinder(x, y, z + 0.75 * k, 0.1 * k, 0.12 * k, p.cream, { r2: 0.28 * k, layer: 1, top: STEEL }));
    }
  }
  return out;
}

// ------------------------------------------------------------------ robots

export interface HullSpec {
  model: Model;
  /** turret pivot: forward offset and height */
  mount: [number, number];
  turretScale: number;
  shadow: [number, number];
}

export function robotHull(d: Design, p: Palette, phase: number): HullSpec {
  if (d.chassis === 'light') {
    const m: Model = [];
    for (const x of [-0.66, 0.66]) for (const y of [-0.66, 0.66]) m.push(...wheel(x, y, 0.4, 0.3, p, phase));
    m.push(box(0, 0, 0.3, 1.75, 0.92, 0.45, p.cream, { bevel: 0.2, top: p.main }));
    m.push(box(0.52, 0, 0.75, 0.62, 0.74, 0.55, p.main, { layer: 1, bevel: 0.16, taper: 0.9 }));
    m.push(...face(0.835, 0.83, 0.52, 0.34, p, 2));
    m.push(rod([0.35, -0.3, 1.25], [0.25, -0.34, 1.75], 0.025, DARK, { layer: 3 }), ball([0.25, -0.34, 1.78], 0.07, p.accent, 3, true));
    m.push(...armourParts(d, 1.75, 0.92, 0.34, 0.44, p, 0.46));
    m.push(...driveAndModules(d, -0.88, 0.92, 0.75, p, 0.85));
    return { model: m, mount: [-0.2, 0.75], turretScale: 0.8, shadow: [1.25, 0.95] };
  }
  if (d.chassis === 'medium') {
    const m: Model = [];
    for (const s of [-1, 1]) {
      // two-legged walker with a four-step stride
      const step = [0, 1, 0, -1][(phase + (s > 0 ? 2 : 0)) % 4];
      const fx = step * 0.32;
      const lift = step > 0 ? 0.12 : 0;
      const y = s * 0.66;
      m.push(box(fx, y, lift, 0.95, 0.46, 0.22, STEEL, { bevel: 0.12, top: p.main }));
      m.push(rod([fx - 0.05, y, lift + 0.2], [fx * 0.4 - 0.34, y, 0.72], 0.16, DARK));
      m.push(rod([fx * 0.4 - 0.34, y, 0.72], [0, y * 0.92, 1.15], 0.19, p.main));
      m.push(ball([fx * 0.4 - 0.34, y * 1.04, 0.72], 0.17, p.accent));
      m.push(box(0, s * 0.82, 1.45, 0.75, 0.38, 0.62, p.main, { layer: 1, bevel: 0.1, top: p.cream }));
    }
    m.push(box(0, 0, 0.95, 0.9, 0.95, 0.35, DARK, { bevel: 0.2 }));
    m.push(box(0.02, 0, 1.3, 1.35, 1.2, 0.85, p.cream, { layer: 1, bevel: 0.24, taper: 0.86, top: p.main }));
    m.push(box(0.55, 0, 1.42, 0.36, 0.7, 0.5, p.main, { layer: 2, bevel: 0.08 }));
    m.push(...face(0.745, 1.5, 0.52, 0.32, p, 3));
    m.push(...armourParts(d, 1.4, 1.2, 1.3, 0.75, p, 0.95));
    m.push(...driveAndModules(d, -0.75, 1.1, 2.0, p, 1));
    return { model: m, mount: [-0.08, 2.15], turretScale: 1.02, shadow: [1.45, 1.2] };
  }
  const m: Model = [];
  m.push(...track(-1.02, 3.5, 0.82, 0.62, p, phase), ...track(1.02, 3.5, 0.82, 0.62, p, phase));
  m.push(box(0, 0, 0.45, 3.15, 1.5, 0.72, p.main, { bevel: 0.3, taperY: 0.92 }));
  m.push(box(-0.1, 0, 1.17, 2.5, 1.55, 0.18, p.cream, { layer: 1, bevel: 0.3 }));
  m.push(box(1.62, 0, 0.55, 0.12, 0.85, 0.4, DARK, { layer: 0 }));
  m.push(...face(1.69, 0.6, 0.62, 0.3, p, 1));
  m.push(...armourParts(d, 3.2, 1.6, 0.62, 0.72, p, 1.34));
  m.push(...driveAndModules(d, -1.65, 1.6, 1.3, p, 1.35));
  return { model: m, mount: [-0.15, 1.35], turretScale: 1.35, shadow: [2.3, 1.7] };
}

export function turretModel(d: Design, p: Palette): Model {
  const m: Model = [];
  const house = (len: number, wid: number, h: number) => {
    m.push(cylinder(0, 0, 0, wid * 0.42, 0.12, DARK, { n: 10 }));
    m.push(box(-0.02, 0, 0.12, len, wid, h, p.main, { layer: 1, bevel: 0.18, taper: 0.82, top: p.cream }));
    m.push(box(-len * 0.3, -wid * 0.14, 0.12 + h, len * 0.24, wid * 0.3, 0.1, DARK, { layer: 2 }));
  };
  switch (d.weapon) {
    case 'mg':
      house(0.66, 0.6, 0.34);
      for (const y of [-0.13, 0.13]) {
        m.push(rod([0.2, y, 0.32], [1.05, y, 0.32], 0.07, STEEL, { layer: 2 }));
        m.push(rod([0.98, y, 0.32], [1.12, y, 0.32], 0.095, DARK, { layer: 2 }));
      }
      m.push(box(-0.05, 0.42, 0.16, 0.4, 0.22, 0.28, p.accent, { layer: 2 }));
      break;
    case 'cannon':
      house(0.92, 0.84, 0.44);
      m.push(rod([0.3, 0, 0.36], [1.55, 0, 0.36], 0.13, STEEL, { layer: 2 }));
      m.push(rod([1.4, 0, 0.36], [1.68, 0, 0.36], 0.18, DARK, { layer: 2 }));
      m.push(rod([0.36, 0, 0.36], [0.62, 0, 0.36], 0.2, p.dark, { layer: 2 }));
      break;
    case 'long':
      house(1.15, 0.9, 0.5);
      m.push(rod([0.4, 0, 0.42], [2.75, 0, 0.42], 0.11, STEEL, { layer: 2 }));
      m.push(rod([0.4, 0, 0.42], [1.25, 0, 0.42], 0.18, LIGHTSTEEL, { layer: 2 }));
      m.push(box(2.72, 0, 0.29, 0.32, 0.34, 0.26, DARK, { layer: 3 }));
      m.push(box(-0.72, 0, 0.16, 0.4, 0.66, 0.36, DARK, { layer: 2 }));
      break;
    case 'mortar': {
      m.push(cylinder(0, 0, 0, 0.5, 0.26, p.main, { top: p.cream }));
      const a: V3 = [-0.3, 0, 0.3];
      const b: V3 = [0.55, 0, 1.25];
      m.push(rod(a, b, 0.27, STEEL, { layer: 1, n: 10 }));
      m.push(rod([0.4, 0, 1.08], [0.62, 0, 1.33], 0.33, DARK, { layer: 2, n: 10, cap: '#15161a' }));
      m.push(rod([0.0, 0, 0.64], [0.15, 0, 0.8], 0.33, p.accent, { layer: 2, n: 10 }));
      for (const y of [-0.4, 0.4]) m.push(box(-0.35, y, 0.1, 0.3, 0.2, 0.4, p.dark, { layer: 1 }));
      break;
    }
    case 'plasma':
      house(0.85, 0.82, 0.44);
      m.push(rod([0.3, 0, 0.38], [1.25, 0, 0.38], 0.1, DARK, { layer: 2 }));
      for (const x of [0.55, 0.8, 1.05]) m.push(rod([x, 0, 0.38], [x + 0.11, 0, 0.38], 0.23, '#8d5cf0', { layer: 3 }));
      m.push(ball([1.38, 0, 0.38], 0.19, '#c79bff', 4, true));
      m.push(ball([-0.25, 0, 0.72], 0.2, '#a672ff', 3, true));
      break;
    case 'rail':
      house(1.2, 0.96, 0.46);
      for (const y of [-0.2, 0.2]) m.push(box(1.45, y, 0.3, 2.3, 0.12, 0.2, LIGHTSTEEL, { layer: 2 }));
      for (const x of [0.75, 1.4, 2.05]) m.push(box(x, 0, 0.33, 0.14, 0.34, 0.12, p.glow, { layer: 3 }));
      m.push(rod([-0.5, -0.3, 0.72], [0.2, -0.3, 0.72], 0.14, p.accent, { layer: 3 }));
      m.push(rod([-0.5, 0.3, 0.72], [0.2, 0.3, 0.72], 0.14, p.accent, { layer: 3 }));
      break;
  }
  return m;
}

export function minerModel(p: Palette, phase: number, cargo: 'none' | 'metal' | 'crystals'): Model {
  const m: Model = [];
  for (const x of [-0.5, 0.5]) for (const y of [-0.52, 0.52]) m.push(...wheel(x, y, 0.3, 0.24, p, phase));
  m.push(box(0, 0, 0.22, 1.4, 0.8, 0.26, p.cream, { bevel: 0.14, top: p.main }));
  m.push(box(0.42, 0, 0.48, 0.5, 0.66, 0.52, '#eef0ec', { layer: 1, bevel: 0.16, taper: 0.9 }));
  m.push(...face(0.682, 0.55, 0.48, 0.34, p, 2));
  m.push(box(0.42, 0, 1.0, 0.3, 0.4, 0.1, p.accent, { layer: 3 }));
  // tray for ore
  m.push(box(-0.36, 0, 0.48, 0.72, 0.74, 0.28, p.accent, { layer: 1, taper: 1.14, top: '#8a6428' }));
  if (cargo !== 'none') {
    const c = cargo === 'metal' ? '#b9bfc9' : '#b06cff';
    m.push(...shards([-0.36, 0, 0.72], 0.34, c, 2, 5));
  }
  return m;
}

/** A clump of angular crystals or ore. */
export function shards(at: V3, size: number, color: string, layer: number, count: number): Prim[] {
  const out: Prim[] = [];
  const spots = [[0, 0, 1.25], [-0.55, -0.35, 0.8], [0.5, -0.45, 0.9], [0.55, 0.45, 0.7], [-0.45, 0.5, 0.95], [-0.95, 0.1, 0.55], [0.95, 0, 0.6], [0.05, -0.85, 0.6], [0, 0.9, 0.55]];
  for (let i = 0; i < Math.min(count, spots.length); i++) {
    const [dx, dy, s] = spots[i];
    out.push(box(at[0] + dx * size, at[1] + dy * size, at[2], size * 0.85 * s, size * 0.8 * s, size * 1.35 * s, color, { layer, taper: 0.28, rot: i * 0.9, lean: dx * size * 0.25 }));
  }
  return out;
}

// ------------------------------------------------------------------ buildings

function flag(x: number, y: number, z: number, p: Palette): Prim[] {
  const top = z + 3.6;
  const pts = (dz: number, dy: number): V3 => [x, y + dy, top - dz];
  return [
    rod([x, y, z], [x, y, top + 0.2], 0.09, DARK, { layer: 6 }),
    ball([x, y, top + 0.3], 0.16, p.accent, 7),
    decal([pts(0, 0.05), pts(0.05, 1.5), pts(1.9, 1.5), pts(1.55, 0.78), pts(1.95, 0.05)], p.flag, 7),
    // emblem: a cog-shaped spark, the faction mark
    decal([pts(0.35, 0.78), pts(0.8, 1.0), pts(0.75, 1.2), pts(1.0, 0.95), pts(1.35, 0.78), pts(1.0, 0.6), pts(0.75, 0.36), pts(0.8, 0.56)], p.cream, 8),
  ];
}

function windows(x: number, y0: number, z: number, n: number, gap: number, color: string, layer: number, side: 'x' | 'y'): Prim[] {
  const out: Prim[] = [];
  for (let i = 0; i < n; i++) {
    const a = y0 + i * gap;
    const q: V3[] = side === 'x'
      ? [[x, a, z], [x, a + gap * 0.55, z], [x, a + gap * 0.55, z + 0.4], [x, a, z + 0.4]]
      : [[a, x, z], [a + gap * 0.55, x, z], [a + gap * 0.55, x, z + 0.4], [a, x, z + 0.4]];
    out.push(decal(q, color, layer, true));
  }
  return out;
}

function lightning(x: number, y: number, z: number, s: number, color: string, layer: number): Prim {
  const q = (dy: number, dz: number): V3 => [x, y + dy * s, z + dz * s];
  return decal([q(0.25, 1.5), q(-0.45, 0.65), q(-0.05, 0.65), q(-0.3, 0), q(0.5, 0.95), q(0.08, 0.95)], color, layer, true);
}

export function buildingModel(type: BuildingType, p: Palette, side: 0 | 1): Model {
  const m: Model = [];
  const lamp = p.glow;
  switch (type) {
    case 'hq': {
      m.push(box(0, 0, 0, 7.8, 7.8, 0.5, '#8f8a80', { bevel: 1.2, top: '#b5ae9f' }));
      m.push(box(-0.3, 0, 0.5, 5.6, 5.6, 2.2, p.main, { layer: 1, bevel: 0.7, top: p.cream }));
      m.push(box(-0.6, 0, 2.7, 4.0, 4.2, 1.4, p.cream, { layer: 2, bevel: 0.5 }));
      m.push(box(-0.8, 0, 4.1, 2.8, 2.9, 1.2, p.main, { layer: 3, bevel: 0.5, top: p.dark }));
      m.push(box(-0.9, 0, 5.3, 1.6, 1.8, 0.7, p.cream, { layer: 4, bevel: 0.3 }));
      // corner towers with lamps
      for (const [x, y] of [[2.6, -2.9], [2.6, 2.9], [-3, -2.9], [-3, 2.9]]) {
        m.push(box(x, y, 0.5, 1.35, 1.35, 3.0, p.main, { layer: 2, bevel: 0.25, top: p.cream }));
        m.push(box(x, y, 3.5, 0.95, 0.95, 0.5, DARK, { layer: 3 }));
        m.push(ball([x, y, 4.15], 0.3, lamp, 4, true));
        m.push(...windows(x + 0.69, y - 0.3, 1.6, 2, 0.34, lamp, 3, 'x'));
      }
      // gate and ramp
      m.push(box(2.6, 0, 0.5, 0.5, 2.6, 2.0, p.dark, { layer: 2, top: p.accent }));
      m.push(decal([[2.86, -0.9, 0.55], [2.86, 0.9, 0.55], [2.86, 0.9, 1.9], [2.86, -0.9, 1.9]], '#1d1f26', 3));
      m.push(decal([[2.87, -0.8, 1.55], [2.87, 0.8, 1.55], [2.87, 0.8, 1.75], [2.87, -0.8, 1.75]], '#ffd36b', 4, true));
      m.push(hull([[2.9, -0.8, 0], [4.6, -0.8, 0], [4.6, 0.8, 0], [2.9, 0.8, 0]], [[2.9, -0.8, 0.55], [4.5, -0.8, 0.06], [4.5, 0.8, 0.06], [2.9, 0.8, 0.55]], '#8a6a2f', 2));
      for (let i = 0; i < 3; i++) m.push(decal([[3.3 + i * 0.4, -0.75, 0.45 - i * 0.12], [3.45 + i * 0.4, -0.75, 0.41 - i * 0.12], [3.45 + i * 0.4, 0.75, 0.41 - i * 0.12], [3.3 + i * 0.4, 0.75, 0.45 - i * 0.12]], p.accent, 3));
      m.push(...windows(2.52, -2.3, 1.7, 3, 0.45, lamp, 3, 'x'), ...windows(2.52, 1.25, 1.7, 3, 0.45, lamp, 3, 'x'));
      m.push(...windows(1.42, -1.6, 3.1, 6, 0.55, lamp, 4, 'x'));
      // satellite dish
      m.push(rod([-0.9, 0, 6], [-0.9, 0, 6.9], 0.2, STEEL, { layer: 5 }));
      m.push(cylinder(-0.9, 0, 6.8, 0.3, 0.55, p.cream, { r2: 1.35, layer: 6, top: LIGHTSTEEL, n: 14 }));
      m.push(rod([-0.9, 0, 7.2], [-0.5, 0.2, 8.1], 0.06, DARK, { layer: 7 }), ball([-0.5, 0.2, 8.15], 0.17, lamp, 8, true));
      m.push(...flag(-2.4, -1.6, 4.1, p));
      break;
    }
    case 'factory': {
      m.push(box(0, 0, 0, 6, 6, 0.3, '#8f8a80', { bevel: 0.6, top: '#b5ae9f' }));
      for (const y of [-2.1, 2.1]) {
        m.push(box(-0.3, y, 0.3, 4.6, 1.5, 2.6, p.main, { layer: 1, bevel: 0.35, top: p.cream }));
        m.push(box(-0.8, y, 2.9, 2.6, 1.1, 0.45, STEEL, { layer: 3, bevel: 0.2 }));
      }
      m.push(box(-1.5, 0, 0.3, 2.2, 3.0, 2.5, p.dark, { layer: 1, top: p.main }));
      m.push(box(0.6, 0, 2.55, 2.6, 3.1, 0.85, p.main, { layer: 2, bevel: 0.3, top: p.cream }));
      m.push(box(1.85, 0, 2.6, 0.2, 2.9, 0.45, p.accent, { layer: 3 }));
      // glowing mouth
      m.push(decal([[-0.38, -1.35, 0.35], [-0.38, 1.35, 0.35], [-0.38, 1.35, 2.5], [-0.38, -1.35, 2.5]], '#4a2f14', 2));
      m.push(decal([[-0.37, -1.15, 1.9], [-0.37, 1.15, 1.9], [-0.37, 1.15, 2.2], [-0.37, -1.15, 2.2]], '#ffd36b', 3, true));
      // conveyor
      m.push(box(2.0, 0, 0.3, 4.4, 1.9, 0.35, DARK, { layer: 2, top: '#474a52' }));
      for (let i = 0; i < 8; i++) m.push(decal([[0.0 + i * 0.52, -0.75, 0.66], [0.22 + i * 0.52, -0.75, 0.66], [0.22 + i * 0.52, 0.75, 0.66], [0.0 + i * 0.52, 0.75, 0.66]], '#6b6f78', 3));
      for (const y of [-1, 1]) m.push(box(2.0, y, 0.3, 4.4, 0.18, 0.55, p.accent, { layer: 3 }));
      // crane arm
      m.push(box(1.9, -2.2, 2.9, 0.6, 0.6, 1.0, p.accent, { layer: 4 }));
      m.push(rod([1.9, -2.2, 3.9], [1.3, -1.2, 5.0], 0.16, p.accent, { layer: 5 }));
      m.push(rod([1.3, -1.2, 5.0], [1.9, -0.2, 4.2], 0.13, p.accent, { layer: 6 }));
      m.push(box(1.9, -0.2, 3.85, 0.45, 0.45, 0.35, DARK, { layer: 7 }));
      for (const x of [-1.9, -0.6]) m.push(cylinder(x, 2.1, 3.35, 0.32, 0.75, STEEL, { layer: 4, top: DARK }));
      m.push(...windows(2.01, -2.7, 1.5, 3, 0.4, lamp, 2, 'x'), ...windows(2.01, 1.55, 1.5, 3, 0.4, lamp, 2, 'x'));
      m.push(...windows(2.86, -2.3, 1.6, 6, 0.65, lamp, 2, 'y'));
      break;
    }
    case 'power': {
      m.push(box(0, 0, 0, 4.2, 4.2, 0.3, '#8f8a80', { bevel: 0.5, top: '#b5ae9f' }));
      m.push(box(0.7, 0.6, 0.3, 2.3, 2.6, 1.7, p.main, { layer: 1, bevel: 0.3, top: p.cream }));
      m.push(lightning(1.86, 0.6, 0.5, 0.9, '#ffd23f', 2));
      m.push(cylinder(-0.9, -0.7, 0.3, 1.15, 1.0, STEEL, { layer: 1, top: DARK, n: 12 }));
      m.push(cylinder(-0.9, -0.7, 1.3, 0.75, 2.0, '#4fc8ff', { layer: 2, n: 12 }));
      for (const z of [1.7, 2.4, 3.1]) m.push(cylinder(-0.9, -0.7, z, 0.9, 0.22, p.main, { layer: 3 + z, n: 12 }));
      m.push(cylinder(-0.9, -0.7, 3.32, 0.85, 0.4, p.cream, { layer: 8, top: DARK, n: 12 }));
      m.push(ball([-0.9, -0.7, 4.0], 0.45, lamp, 9, true));
      for (const [x, y] of [[-1.4, 1.35], [0.9, -1.45]]) {
        m.push(cylinder(x, y, 0.3, 0.5, 1.5, p.cream, { layer: 2, top: STEEL }));
        m.push(cylinder(x, y, 1.1, 0.53, 0.35, p.glow, { layer: 3 }));
      }
      break;
    }
    case 'turret': {
      m.push(cylinder(0, 0, 0, 1.55, 0.35, '#8f8a80', { n: 8, top: '#b5ae9f' }));
      m.push(cylinder(0, 0, 0.35, 1.15, 0.9, p.main, { layer: 1, n: 8, r2: 0.95, top: p.cream }));
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        m.push(box(Math.cos(a) * 1.2, Math.sin(a) * 1.2, 0.2, 0.5, 0.5, 0.45, p.accent, { layer: 2, rot: a }));
      }
      break;
    }
    case 'arty': {
      m.push(box(0, 0, 0, 3.9, 3.9, 0.35, '#8f8a80', { bevel: 0.8, top: '#b5ae9f' }));
      m.push(box(0, 0, 0.35, 2.7, 2.7, 0.7, p.dark, { layer: 1, bevel: 0.5, top: p.main }));
      for (const y of [-1.45, 1.45]) m.push(box(-0.5, y, 0.35, 1.2, 0.5, 1.0, p.accent, { layer: 2, taper: 0.7 }));
      break;
    }
    case 'dock': {
      m.push(box(0, 0, 0, 4.2, 4.2, 0.3, p.dark, { bevel: 0.7, top: '#7d8791' }));
      m.push(box(0, 0, 0.3, 2.4, 0.7, 0.05, '#f4f1e6', { layer: 1 }), box(0, 0, 0.3, 0.7, 2.4, 0.06, '#f4f1e6', { layer: 1 }));
      for (const y of [-1.75, 1.75]) {
        m.push(box(-1.2, y, 0.3, 0.7, 0.55, 1.6, p.main, { layer: 2, top: p.cream }));
        m.push(rod([-1.2, y, 1.9], [0.1, y * 0.55, 2.6], 0.15, p.accent, { layer: 3 }));
        m.push(rod([0.1, y * 0.55, 2.6], [0.5, y * 0.35, 1.7], 0.11, p.accent, { layer: 4 }));
        m.push(ball([0.5, y * 0.35, 1.6], 0.17, p.glow, 5, true));
      }
      break;
    }
    case 'radar': {
      m.push(box(0, 0, 0, 3, 3, 0.3, '#8f8a80', { bevel: 0.6, top: '#b5ae9f' }));
      m.push(box(0, 0, 0.3, 1.8, 1.8, 1.0, p.main, { layer: 1, bevel: 0.3, top: p.cream }));
      for (const [x, y] of [[-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]]) m.push(rod([x, y, 1.3], [x * 0.3, y * 0.3, 4.2], 0.09, p.cream, { layer: 2 }));
      for (const z of [2.2, 3.2]) m.push(box(0, 0, z, 0.85, 0.85, 0.12, p.accent, { layer: 3 }));
      m.push(box(0, 0, 4.2, 0.8, 0.8, 0.35, p.dark, { layer: 4 }));
      break;
    }
    case 'dropoff': {
      m.push(box(0, 0, 0, 4, 4, 0.25, '#8f8a80', { bevel: 0.6, top: '#b5ae9f' }));
      for (const y of [-1, 1]) {
        m.push(box(-0.6, y, 0.25, 1.7, 1.5, 0.95, p.accent, { layer: 1, taper: 1.15, top: '#7a5a26' }));
        m.push(...shards([-0.6, y, 1.15], 0.55, '#b9bfc9', 2, 5));
      }
      m.push(box(1.15, 0, 0.25, 1.1, 2.4, 1.3, p.main, { layer: 1, bevel: 0.2, top: p.cream }));
      m.push(...windows(1.72, -0.8, 0.75, 4, 0.45, lamp, 2, 'x'));
      m.push(rod([1.2, -0.9, 1.55], [1.2, -0.9, 3.0], 0.08, DARK, { layer: 3 }), ball([1.2, -0.9, 3.1], 0.2, p.glow, 4, true));
      break;
    }
    case 'lab': {
      m.push(box(0, 0, 0, 5, 5, 0.3, '#8f8a80', { bevel: 0.9, top: '#b5ae9f' }));
      m.push(cylinder(0, 0, 0.3, 2.1, 1.4, p.cream, { layer: 1, n: 14, top: p.main }));
      m.push(cylinder(0, 0, 1.7, 1.75, 0.7, p.main, { layer: 2, n: 14, r2: 1.35, top: p.dark }));
      m.push(ball([0, 0, 2.55], 1.2, '#9b6cf0', 3));
      m.push(rod([0, 0, 3.6], [0, 0, 4.6], 0.07, DARK, { layer: 4 }), ball([0, 0, 4.7], 0.22, p.glow, 5, true));
      for (const y of [-2.0, 2.0]) m.push(box(1.0, y, 0.3, 0.9, 0.7, 1.8, p.main, { layer: 2, taper: 0.8, top: p.cream }));
      m.push(...windows(2.12, -0.9, 0.8, 4, 0.5, lamp, 4, 'x'));
      break;
    }
  }
  // fronts face the camera: the player's gates look south, the enemy's look west at the player
  return transform(m, Math.PI / 2);
}

/** rotating gun of the turret and artillery buildings, origin at its pivot */
export function defenceGun(type: 'turret' | 'arty' | 'hq', p: Palette): { model: Model; height: number } {
  const m: Model = [];
  if (type === 'turret') {
    m.push(box(-0.1, 0, 0, 1.5, 1.35, 0.75, p.main, { bevel: 0.3, taper: 0.8, top: p.cream }));
    for (const y of [-0.3, 0.3]) {
      m.push(rod([0.5, y, 0.4], [2.05, y, 0.4], 0.13, STEEL, { layer: 1 }));
      m.push(rod([1.9, y, 0.4], [2.15, y, 0.4], 0.18, DARK, { layer: 1 }));
    }
    m.push(ball([-0.35, 0, 0.9], 0.18, p.glow, 2, true));
    return { model: m, height: 1.25 };
  }
  if (type === 'arty') {
    m.push(box(-0.3, 0, 0, 1.8, 1.6, 0.8, p.main, { bevel: 0.35, top: p.cream }));
    m.push(rod([0, 0, 0.6], [2.2, 0, 2.3], 0.33, STEEL, { layer: 1, n: 10 }));
    m.push(rod([1.95, 0, 2.1], [2.35, 0, 2.42], 0.43, DARK, { layer: 2, n: 10, cap: '#15161a' }));
    return { model: m, height: 1.05 };
  }
  m.push(box(0, 0, 0, 0.8, 0.8, 0.45, p.dark, { bevel: 0.2 }));
  m.push(rod([0.2, 0, 0.3], [1.3, 0, 0.3], 0.13, STEEL, { layer: 1 }));
  return { model: m, height: 3.55 };
}

// ------------------------------------------------------------------ scenery

export function treeModel(variant: number): Model {
  const greens = ['#4f8a4a', '#5d9a4c', '#3f7b52', '#6c9c43'];
  const g = greens[variant % 4];
  const h = 1 + (variant % 3) * 0.22;
  const m: Model = [cylinder(0, 0, 0, 0.16, 0.7 * h, '#7a5536', { n: 6 })];
  if (variant % 4 === 2) {
    for (let i = 0; i < 3; i++) m.push(cylinder(0, 0, (0.45 + i * 0.6) * h, 0.95 - i * 0.22, 0.85 * h, g, { r2: 0.05, layer: 1 + i, n: 8 }));
  } else {
    m.push(ball([0, 0, 1.15 * h], 0.85, g, 1), ball([0.35, 0.3, 0.9 * h], 0.55, g, 2), ball([-0.2, -0.1, 1.7 * h], 0.55, greens[(variant + 1) % 4], 3));
  }
  return m;
}

export function rockModel(variant: number): Model {
  const m: Model = [];
  m.push(box(0, 0, 0, 1.45, 1.3, 0.75 + (variant % 3) * 0.3, '#9a9087', { taper: 0.62, bevel: 0.4, rot: variant * 0.7, top: '#b7ada1' }));
  if (variant % 2) m.push(box(0.45, 0.35, 0, 0.8, 0.7, 0.55, '#877e77', { taper: 0.55, bevel: 0.2, rot: variant }));
  else m.push(box(-0.4, -0.3, 0.3, 0.7, 0.6, 0.9, '#a39a90', { taper: 0.4, rot: variant * 1.3, layer: 1 }));
  return m;
}

export function depositModel(kind: 'metal' | 'crystals', level: number): Model {
  const m: Model = [];
  const count = Math.max(1, Math.min(9, Math.ceil(level * 9)));
  if (kind === 'metal') {
    m.push(...shards([0, 0, 0], 1.15, '#aab0bb', 1, count));
    m.push(box(-1.9, 0.9, 0, 0.9, 0.9, 0.7, '#e3a33c', { taper: 1.12, top: '#7a5a26' }), ...shards([-1.9, 0.9, 0.6], 0.3, '#c5cbd4', 2, 4));
  } else {
    m.push(cylinder(0, 0, 0, 1.9, 0.12, '#8c7f9c', { n: 9 }));
    m.push(...shards([0, 0, 0.1], 1.05, '#a866ff', 1, count));
    m.push(ball([0.15, 0.1, 2.0], 0.14, '#e2c9ff', 2, true), ball([-0.7, -0.4, 1.2], 0.1, '#e2c9ff', 2, true));
  }
  return m;
}
