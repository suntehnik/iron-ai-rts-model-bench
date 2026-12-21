// Parametric isometric robot model: every part of a Design changes the silhouette.
import type { Design, Team } from '../sim/types.ts';
import { G, css, mix, lift, type RGB } from './gfx.ts';
import { designKey } from '../sim/design.ts';

export const TEAM_COL: [RGB, RGB] = [[22, 156, 163], [233, 106, 38]];
export const TEAM_DARK: [RGB, RGB] = [[12, 96, 108], [150, 60, 20]];
export const TEAM_GLOW: [RGB, RGB] = [[90, 220, 255], [255, 140, 60]];
const CREAM: RGB = [228, 218, 192];
const STEEL: RGB = [120, 148, 168];
const GUN: RGB = [76, 84, 96];
const DARK: RGB = [44, 50, 60];
const YELLOW: RGB = [244, 186, 44];
const METAL: RGB = [150, 158, 170];

export interface Sprite { canvas: HTMLCanvasElement; ox: number; oy: number; w: number; h: number }

export interface RobotOpts { phase?: number; cargo?: number; cargoType?: 'metal' | 'crystal' }

interface Dim { L: number; W: number; z0: number; h: number; tr: number; th: number; wr: number; wf: number }
const DIMS: Record<string, Dim> = {
  light: { L: 1.2, W: 0.78, z0: 0.27, h: 0.34, tr: 0.3, th: 0.3, wr: 0.27, wf: 0.85 },
  medium: { L: 1.65, W: 1.05, z0: 0.3, h: 0.42, tr: 0.42, th: 0.34, wr: 0.33, wf: 1.0 },
  heavy: { L: 2.25, W: 1.3, z0: 0.3, h: 0.5, tr: 0.58, th: 0.4, wr: 0.31, wf: 1.2 },
};

const ARMOR_STYLE: Record<string, { t: number; col: RGB }> = {
  armor_light: { t: 0.05, col: CREAM },
  armor_composite: { t: 0.1, col: STEEL },
  armor_heavy: { t: 0.16, col: GUN },
  armor_reactive: { t: 0.17, col: [112, 74, 62] },
};

function clsOf(d: Design): 'light' | 'medium' | 'heavy' {
  return d.chassis === 'chassis_heavy' ? 'heavy' : d.chassis === 'chassis_medium' ? 'medium' : 'light';
}

function armorBlocks(g: G, st: { t: number; col: RGB } | undefined, id: string, u: number, v: number, z: number, lu: number, lv: number, h: number, frontFace: boolean): void {
  if (!st) return;
  g.box(u, v, z, lu, lv, h, st.col, { topScale: 0.94 });
  if (id === 'armor_heavy') {
    // hazard stripes on the top
    const n = 3;
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n;
      if (frontFace) g.decal([[u - lu / 2 + 0.01, v - lv / 2 + lv * f - lv * 0.06], [u + lu / 2 - 0.01, v - lv / 2 + lv * f - lv * 0.06], [u + lu / 2 - 0.01, v - lv / 2 + lv * f + lv * 0.06], [u - lu / 2 + 0.01, v - lv / 2 + lv * f + lv * 0.06]], z + h * 0.95, YELLOW, 0.9);
    }
  }
  if (id === 'armor_reactive') {
    // reactive tiles: a row of bright blocks on the outer face
    const n = frontFace ? 4 : 3;
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n;
      if (frontFace) g.box(u + lu / 2 + 0.02, v - lv / 2 + lv * f, z + h * 0.15, 0.06, lv / n * 0.78, h * 0.7, [246, 178, 40], { panel: false });
      else g.box(u - lu / 2 + lu * f, v + (v > 0 ? 1 : -1) * (lv / 2 + 0.02), z + h * 0.15, lu / n * 0.78, 0.06, h * 0.7, [246, 178, 40], { panel: false });
    }
  }
  if (id === 'armor_composite') {
    if (frontFace) g.decal([[u + lu / 2 - 0.02, v - lv * 0.4], [u + lu / 2 + 0.0, v - lv * 0.4], [u + lu / 2 + 0.0, v + lv * 0.4], [u + lu / 2 - 0.02, v + lv * 0.4]], z + h, [210, 235, 245], 0.6);
  }
}

/** Build the full robot model into g (origin = unit ground centre). */
export function modelRobot(g: G, d: Design, team: Team, o: RobotOpts = {}): void {
  const cls = clsOf(d);
  const D = DIMS[cls];
  const tc = TEAM_COL[team], td = TEAM_DARK[team], glowC = TEAM_GLOW[team];
  const phase = o.phase ?? 0;
  const { L, W, z0, h } = D;
  const hullTop = z0 + h;
  const tz0 = hullTop - 0.02, tTop = tz0 + D.th;
  g.shadow(0, 0, L * 0.62, W * 0.7, 0.3);

  // ---- running gear ----
  if (cls === 'heavy') {
    for (const sgn of [-1, 1]) g.track(0, sgn * (W / 2 + 0.13 + 0.17), 0, L + 0.1, 0.6, 0.34, [52, 58, 66], phase);
  } else {
    const n = cls === 'light' ? 2 : 3;
    for (const sgn of [-1, 1]) {
      for (let i = 0; i < n; i++) {
        const uu = n === 2 ? (i === 0 ? -L * 0.3 : L * 0.3) : (i - 1) * L * 0.34;
        g.wheel(uu, sgn * (W / 2 + 0.13 + 0.1), D.wr, D.wr, cls === 'light' ? 0.2 : 0.26, [46, 50, 58], METAL, phase);
      }
    }
  }

  // ---- hull ----
  g.box(0, 0, z0, L, W, h, tc, { topScale: 0.88 });
  // team stripe / dark underside
  g.box(0, 0, z0 - 0.04, L * 0.92, W * 0.92, 0.06, DARK, { panel: false });
  // hull ribs
  for (const sgn of [-1, 1]) g.box(-L * 0.12, sgn * (W / 2 - 0.01), z0 + h * 0.3, L * 0.3, 0.04, h * 0.4, td, { panel: false });

  // ---- body (side) armour ----
  const ab = ARMOR_STYLE[d.armorBody];
  if (ab) {
    for (const sgn of [-1, 1]) {
      armorBlocks(g, ab, d.armorBody, -L * 0.04, sgn * (W / 2 + ab.t / 2), z0 + h * 0.18, L * 0.72, ab.t, h * 0.82, false);
    }
  }
  // ---- front armour plate ----
  const af = ARMOR_STYLE[d.armorFront];
  if (af) armorBlocks(g, af, d.armorFront, L / 2 + af.t / 2, 0, z0 - 0.01, af.t, W * 1.0, h * 1.12, true);

  // ---- drive (rear) ----
  const rearU = -L / 2;
  if (d.drive === 'drive_turbo') {
    g.box(rearU - 0.08, 0, z0 + 0.02, 0.16, W * 0.7, h * 0.7, GUN);
    for (const sgn of [-1, 1]) {
      const v0 = sgn * W * 0.26;
      g.tube([rearU - 0.1, v0, z0 + 0.12], [rearU - 0.42, v0, z0 + 0.34], 0.07, [150, 156, 166], [30, 30, 34]);
      g.glow(rearU - 0.5, v0, z0 + 0.38, 0.3, [255, 150, 40], 0.85);
      g.sphere(rearU - 0.46, v0, z0 + 0.36, 0.07, [255, 220, 120], true);
    }
  } else {
    for (const sgn of [-1, 1]) {
      g.cyl(rearU - 0.07, sgn * W * 0.28, z0 + 0.02, 0.1, 0.2, [64, 104, 168], { top: [120, 190, 255] });
    }
  }

  // ---- power core (backpack) ----
  const pu = rearU - 0.05;
  if (d.power === 'power_reactor') {
    g.box(pu - 0.06, 0, z0 + h * 0.35, 0.2, 0.46, h * 0.9, GUN);
    g.cyl(pu - 0.2, 0, z0 + h * 0.4, 0.14, 0.34, [70, 120, 150], { glow: glowC, top: glowC });
    g.glow(pu - 0.2, 0, z0 + h * 0.4 + 0.34, 0.42, glowC, 0.9);
  } else {
    g.box(pu - 0.1, 0, z0 + h * 0.35, 0.26, W * 0.58, h * 0.85, [86, 96, 70]);
    for (let i = 0; i < 3; i++) g.decal([[pu - 0.23, -W * 0.2 + i * W * 0.15], [pu - 0.23 + 0.0, -W * 0.2 + i * W * 0.15 + W * 0.08], [pu - 0.2, -W * 0.2 + i * W * 0.15 + W * 0.08], [pu - 0.2, -W * 0.2 + i * W * 0.15]], z0 + h * 0.35 + h * 0.85, [150, 240, 90]);
  }

  // ---- turret / head ----
  const tu = L * 0.06;
  g.poly(tu, 0, tz0, D.tr, D.tr * 0.92, D.th, tc, 8, { topScale: 0.85 });
  // visor on the front of the turret
  const vu = tu + D.tr * 0.88;
  g.box(vu, 0, tz0 + D.th * 0.36, 0.08, D.tr * 0.9, D.th * 0.36, [24, 30, 40], { panel: false });
  for (const sgn of [-1, 1]) g.box(vu + 0.045, sgn * D.tr * 0.24, tz0 + D.th * 0.44, 0.03, D.tr * 0.2, D.th * 0.2, o.cargo !== undefined ? [255, 214, 80] : glowC, { glow: true, panel: false });

  // ---- weapon ----
  const mu = tu + D.tr * 0.55, mz = tz0 + D.th * 0.56, wf = D.wf;
  modelWeapon(g, d.weapon, mu, mz, tTop, tu, wf, team);

  // ---- modules ----
  const mods = [d.module1, d.module2];
  const nMods = mods.filter(m => m !== 'module_none').length;
  let k = 0;
  for (const m of mods) {
    if (m === 'module_none') continue;
    const mv = nMods === 1 ? 0 : (k === 0 ? -1 : 1) * W * 0.3;
    const mu2 = -L * 0.3;
    k++;
    if (m === 'module_cooler') {
      for (let i = 0; i < 4; i++) g.box(mu2 + (i - 1.5) * 0.09, mv, hullTop - 0.02, 0.04, 0.3, 0.22, [190, 214, 230], { panel: false });
      g.box(mu2, mv, hullTop - 0.02, 0.38, 0.32, 0.05, [70, 150, 220]);
    } else if (m === 'module_radar') {
      g.tube([mu2, mv, hullTop], [mu2, mv, hullTop + 0.3], 0.03, GUN);
      g.cyl(mu2, mv, hullTop + 0.3, 0.2, 0.05, CREAM, { top: [240, 236, 220] });
      g.tube([mu2, mv, hullTop + 0.33], [mu2 + 0.04, mv, hullTop + 0.5], 0.015, [200, 60, 50], [255, 90, 70]);
      g.sphere(mu2 + 0.04, mv, hullTop + 0.52, 0.04, [255, 110, 90], true);
    } else if (m === 'module_repair') {
      g.box(mu2, mv, hullTop - 0.02, 0.22, 0.22, 0.12, CREAM);
      g.tube([mu2, mv, hullTop + 0.08], [mu2 - 0.05, mv, hullTop + 0.42], 0.035, [170, 176, 186]);
      g.tube([mu2 - 0.05, mv, hullTop + 0.42], [mu2 + 0.22, mv, hullTop + 0.5], 0.03, [170, 176, 186]);
      g.box(mu2 + 0.26, mv, hullTop + 0.44, 0.17, 0.17, 0.1, [245, 245, 245]);
      const cz = hullTop + 0.545, cu = mu2 + 0.26;
      g.decal([[cu - 0.07, mv - 0.02], [cu + 0.07, mv - 0.02], [cu + 0.07, mv + 0.02], [cu - 0.07, mv + 0.02]], cz, [220, 40, 40]);
      g.decal([[cu - 0.02, mv - 0.07], [cu + 0.02, mv - 0.07], [cu + 0.02, mv + 0.07], [cu - 0.02, mv + 0.07]], cz, [220, 40, 40]);
    }
  }
}

function modelWeapon(g: G, w: string, mu: number, mz: number, tTop: number, tu: number, wf: number, team: Team): void {
  const glowC = TEAM_GLOW[team];
  const hot: RGB = [255, 170, 60];
  const bar = (len: number) => [mu + len * wf, 0, mz] as [number, number, number];
  switch (w) {
    case 'weapon_flamer': {
      g.box(mu, 0, mz - 0.1, 0.2, 0.22, 0.2, GUN);
      g.tube([mu, 0, mz], [mu + 0.46 * wf, 0, mz - 0.02], 0.085 * wf, [90, 96, 104], [255, 140, 40]);
      g.sphere(mu + 0.5 * wf, 0, mz - 0.02, 0.06, [255, 210, 90], true);
      g.cyl(tu - 0.12, -0.14, tTop - 0.02, 0.12, 0.24, [210, 56, 44], { top: [236, 90, 70] });
      g.cyl(tu - 0.12, 0.14, tTop - 0.02, 0.12, 0.24, [210, 56, 44], { top: [236, 90, 70] });
      g.box(tu - 0.12, 0, tTop + 0.14, 0.1, 0.34, 0.04, YELLOW, { panel: false });
      break;
    }
    case 'weapon_autocannon': {
      g.box(mu - 0.02, 0, mz - 0.13, 0.3, 0.34, 0.26, GUN);
      for (const sgn of [-1, 1]) g.tube([mu, sgn * 0.1, mz], [mu + 0.62 * wf, sgn * 0.1, mz], 0.045 * wf, [112, 120, 132], [24, 24, 28]);
      g.box(mu + 0.14, 0, mz + 0.04, 0.16, 0.26, 0.05, YELLOW, { panel: false });
      break;
    }
    case 'weapon_cannon': {
      g.box(mu - 0.02, 0, mz - 0.13, 0.26, 0.3, 0.28, GUN);
      g.tube([mu, 0, mz], bar(1.0), 0.085 * wf, [118, 126, 138], [26, 26, 30]);
      g.tube([mu + 0.1, 0, mz], [mu + 0.3, 0, mz], 0.12 * wf, [90, 98, 110]);
      break;
    }
    case 'weapon_longcannon': {
      g.cyl(mu - 0.08, 0, mz - 0.1, 0.16, 0.2, [90, 98, 110], { top: [120, 128, 140] });
      g.tube([mu - 0.05, 0, mz], bar(1.8), 0.075 * wf, [118, 126, 138], undefined);
      g.tube([mu + 0.05, 0, mz], [mu + 0.45 * wf, 0, mz], 0.115 * wf, [88, 96, 108]);
      // muzzle brake
      const bu = mu + 1.72 * wf;
      g.box(bu, 0, mz - 0.075, 0.24, 0.17, 0.15, [70, 78, 90]);
      g.box(bu + 0.0, 0, mz - 0.03, 0.04, 0.2, 0.05, DARK, { panel: false });
      g.box(bu + 0.08, 0, mz - 0.03, 0.04, 0.2, 0.05, DARK, { panel: false });
      g.box(mu + 0.1, 0, mz + 0.1, 0.5, 0.06, 0.05, YELLOW, { panel: false });
      break;
    }
    case 'weapon_mortar': {
      g.poly(mu - 0.12, 0, tTop - 0.04, 0.24, 0.24, 0.1, GUN, 8);
      g.tube([mu - 0.12, 0, tTop + 0.04], [mu - 0.34, 0, tTop + 0.82 * wf], 0.14 * wf, [100, 108, 120], [18, 18, 22]);
      g.tube([mu - 0.16, 0, tTop + 0.2], [mu - 0.2, 0, tTop + 0.32], 0.17 * wf, [76, 84, 96]);
      g.box(mu + 0.02, 0, tTop - 0.04, 0.12, 0.3, 0.1, YELLOW, { panel: false });
      break;
    }
    case 'weapon_plasma': {
      g.box(mu - 0.04, 0, mz - 0.14, 0.3, 0.32, 0.3, [70, 74, 100]);
      g.tube([mu, 0, mz], bar(0.55), 0.085 * wf, [96, 100, 130], undefined);
      for (let i = 0; i < 3; i++) g.cyl(mu + 0.15 + i * 0.14, 0, mz - 0.14, 0.13, 0.06, [60, 60, 80], { top: glowC });
      for (const sgn of [-1, 1]) g.tube([mu + 0.4 * wf, sgn * 0.09, mz], [mu + 0.72 * wf, sgn * 0.17, mz], 0.025, [150, 150, 190], glowC);
      g.sphere(mu + 0.66 * wf, 0, mz, 0.11 * wf, glowC, true);
      break;
    }
    case 'weapon_railgun': {
      g.box(mu - 0.02, 0, mz - 0.16, 0.3, 0.42, 0.34, [60, 64, 84]);
      for (const sgn of [-1, 1]) g.box(mu + 0.68 * wf, sgn * 0.13, mz - 0.06, 1.3 * wf, 0.08, 0.14, [150, 160, 182]);
      g.decal([[mu + 0.1, -0.06], [mu + 1.32 * wf, -0.06], [mu + 1.32 * wf, 0.06], [mu + 0.1, 0.06]], mz - 0.045, glowC, 0.9);
      g.glow(mu + 0.6, 0, mz - 0.04, 0.35, glowC, 0.5);
      for (let i = 0; i < 3; i++) g.box(mu + 0.25 + i * 0.4, 0, mz - 0.07, 0.07, 0.34, 0.16, DARK, { panel: false });
      g.box(mu - 0.14, 0, tTop - 0.03, 0.14, 0.4, 0.14, YELLOW, { panel: false });
      break;
    }
    default:
      g.tube([mu, 0, mz], bar(0.6), 0.06, GUN);
  }
  void hot; void lift; void mix;
}

/** Harvester: little cart with a robot cab and an ore bin. */
export function modelHarvester(g: G, team: Team, o: RobotOpts = {}): void {
  const tc = TEAM_COL[team];
  const phase = o.phase ?? 0;
  g.shadow(0, 0, 0.8, 0.6, 0.3);
  for (const sgn of [-1, 1]) for (const u of [-0.42, 0.34]) g.wheel(u, sgn * 0.48, 0.2, 0.2, 0.17, [46, 50, 58], METAL, phase);
  g.box(0, 0, 0.2, 1.25, 0.74, 0.22, DARK, { panel: false });
  // cab (front)
  g.box(0.36, 0, 0.3, 0.46, 0.66, 0.4, tc, { topScale: 0.85 });
  g.box(0.6, 0, 0.5, 0.06, 0.5, 0.14, [24, 30, 40], { panel: false });
  for (const sgn of [-1, 1]) g.box(0.64, sgn * 0.12, 0.54, 0.03, 0.1, 0.07, [255, 214, 80], { glow: true, panel: false });
  g.box(0.3, 0, 0.7, 0.22, 0.4, 0.06, CREAM);
  // bin (rear)
  const bu = -0.3, binTop = 0.68;
  g.box(bu, 0, 0.24, 0.66, 0.74, 0.44, YELLOW, { topScale: 1.0, panel: true });
  g.decal([[bu - 0.26, -0.3], [bu + 0.26, -0.3], [bu + 0.26, 0.3], [bu - 0.26, 0.3]], binTop, [60, 52, 40], 0.95);
  const lvl = Math.max(0, Math.min(1, o.cargo ?? 0));
  const n = Math.round(lvl * 7);
  const spots: [number, number][] = [[-0.12, -0.14], [0.08, 0.12], [-0.18, 0.15], [0.1, -0.15], [-0.3, 0.0], [0.2, 0.0], [-0.05, 0.0]];
  for (let i = 0; i < n; i++) {
    const [du, dv] = spots[i];
    if (o.cargoType === 'crystal') g.poly(bu + du, dv, binTop - 0.01, 0.1, 0.1, 0.28 + (i % 3) * 0.05, [96, 214, 246], 5, { topScale: 0.15, panel: false });
    else g.poly(bu + du, dv, binTop - 0.01, 0.13, 0.12, 0.13 + (i % 2) * 0.05, [146, 154, 166], 6, { topScale: 0.55, panel: false });
  }
  // tiny team flag/antenna
  g.tube([0.2, 0.2, 0.7], [0.2, 0.2, 1.0], 0.015, GUN);
  g.box(0.2, 0.12, 0.9, 0.02, 0.16, 0.1, TEAM_COL[team], { panel: false });
}

// ------------------------------------------------------------------ sprite cache
let scratch: HTMLCanvasElement | null = null;
const SCR_W = 760, SCR_H = 760;

export function renderSprite(model: (g: G) => void, facing: number, scale: number): Sprite {
  if (!scratch) { scratch = document.createElement('canvas'); scratch.width = SCR_W; scratch.height = SCR_H; }
  const sctx = scratch.getContext('2d', { willReadFrequently: false })!;
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.clearRect(0, 0, SCR_W, SCR_H);
  const ox = SCR_W / 2, oy = SCR_H * 0.6;
  const g = new G(sctx, ox, oy, scale, facing);
  model(g);
  g.flush();
  const pad = Math.ceil(3 * scale) + 2;
  const x0 = Math.max(0, Math.floor(g.minX - pad)), y0 = Math.max(0, Math.floor(g.minY - pad));
  const x1 = Math.min(SCR_W, Math.ceil(g.maxX + pad)), y1 = Math.min(SCR_H, Math.ceil(g.maxY + pad));
  const w = Math.max(2, x1 - x0), h = Math.max(2, y1 - y0);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d')!.drawImage(scratch, x0, y0, w, h, 0, 0, w, h);
  return { canvas: c, ox: ox - x0, oy: oy - y0, w, h };
}

const cache = new Map<string, Sprite>();
const CACHE_MAX = 1400;
export function clearRobotCache(): void { cache.clear(); }

export const FACING_STEPS = 16;
const SCALE_BUCKETS = [0.75, 1, 1.5, 2];
export function scaleBucket(z: number): number {
  for (const b of SCALE_BUCKETS) if (z <= b * 1.02) return b;
  return SCALE_BUCKETS[SCALE_BUCKETS.length - 1];
}
export function facingStep(f: number): number {
  const t = ((f % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return Math.round(t / (Math.PI * 2) * FACING_STEPS) % FACING_STEPS;
}

export function getRobotSprite(design: Design, team: Team, facing: number, scale: number, o: RobotOpts = {}): Sprite {
  const fi = facingStep(facing);
  const key = `r|${designKey(design)}|${team}|${fi}|${scale}|${o.phase ?? 0}`;
  let s = cache.get(key);
  if (!s) {
    if (cache.size > CACHE_MAX) cache.clear();
    s = renderSprite(g => modelRobot(g, design, team, o), fi / FACING_STEPS * Math.PI * 2, scale);
    cache.set(key, s);
  }
  return s;
}

export function getHarvesterSprite(team: Team, facing: number, scale: number, o: RobotOpts = {}): Sprite {
  const fi = facingStep(facing);
  const lvl = Math.round(Math.max(0, Math.min(1, o.cargo ?? 0)) * 7);
  const key = `h|${team}|${fi}|${scale}|${o.phase ?? 0}|${lvl}|${o.cargoType ?? 'metal'}`;
  let s = cache.get(key);
  if (!s) {
    if (cache.size > CACHE_MAX) cache.clear();
    s = renderSprite(g => modelHarvester(g, team, { ...o, cargo: lvl / 7 }), fi / FACING_STEPS * Math.PI * 2, scale);
    cache.set(key, s);
  }
  return s;
}

/** Draw a robot (any scale) centred on ground point (x,y). */
export function drawRobot(ctx: CanvasRenderingContext2D, design: Design, team: Team, facing: number, x: number, y: number, scale: number): void {
  const sc = Math.round(scale * 8) / 8;
  const fi = Math.round(((facing % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / (Math.PI * 2) * 64) % 64;
  const key = `rp|${designKey(design)}|${team}|${fi}|${sc}`;
  let s = cache.get(key);
  if (!s) {
    if (cache.size > CACHE_MAX) cache.clear();
    s = renderSprite(g => modelRobot(g, design, team), fi / 64 * Math.PI * 2, sc);
    cache.set(key, s);
  }
  ctx.drawImage(s.canvas, Math.round(x - s.ox), Math.round(y - s.oy));
}

export function drawHarvester(ctx: CanvasRenderingContext2D, team: Team, facing: number, x: number, y: number, scale: number, cargo = 0, cargoType: 'metal' | 'crystal' = 'metal'): void {
  const sc = Math.round(scale * 8) / 8;
  const s = getHarvesterSprite(team, facing, sc, { cargo, cargoType });
  ctx.drawImage(s.canvas, Math.round(x - s.ox), Math.round(y - s.oy));
}

/** HUD helper: renders a robot into the given canvas, auto-fitted and centred. */
export function renderRobotPreview(canvas: HTMLCanvasElement, design: Design, team: Team, angle = -0.55, kind: 'robot' | 'harvester' = 'robot'): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const model = (g: G) => (kind === 'harvester' ? modelHarvester(g, team, { cargo: 0.6 }) : modelRobot(g, design, team));
  const probe = renderSprite(model, angle, 1);
  const fit = Math.min((canvas.width * 0.92) / probe.w, (canvas.height * 0.92) / probe.h, 3.2);
  const sp = renderSprite(model, angle, fit);
  // soft floor shadow
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(canvas.width / 2, canvas.height / 2 + sp.h * 0.18, sp.w * 0.38, sp.h * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.drawImage(sp.canvas, Math.round(canvas.width / 2 - sp.w / 2), Math.round(canvas.height / 2 - sp.h / 2));
  void css;
}
