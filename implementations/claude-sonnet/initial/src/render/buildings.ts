// Building sprites: art cropped from the concept mockup (hq/factory/power/fabricator, ore piles)
// + procedural ones in the same style (turret, dock, radar, depot, lab, artillery).
import type { BuildingKind, Team } from '../sim/types.ts';
import { TW, TH } from './iso.ts';
import { G, type RGB } from './gfx.ts';
import { renderSprite, TEAM_COL, TEAM_DARK, TEAM_GLOW, scaleBucket, type Sprite } from './robot.ts';
import manifest from '../assets/manifest.json';
import hqTeal from '../assets/hq_teal.png?url';
import hqOrange from '../assets/hq_orange.png?url';
import factoryTeal from '../assets/factory_teal.png?url';
import factoryOrange from '../assets/factory_orange.png?url';
import powerTeal from '../assets/power_teal.png?url';
import powerOrange from '../assets/power_orange.png?url';
import fabTeal from '../assets/fabricator_teal.png?url';
import fabOrange from '../assets/fabricator_orange.png?url';
import orePile from '../assets/ore_pile.png?url';
import orePile2 from '../assets/ore_pile2.png?url';

const URLS: Record<string, string> = {
  hq_teal: hqTeal, hq_orange: hqOrange, factory_teal: factoryTeal, factory_orange: factoryOrange, power_teal: powerTeal, power_orange: powerOrange,
  fabricator_teal: fabTeal, fabricator_orange: fabOrange, ore_pile: orePile, ore_pile2: orePile2,
};
export const IMAGES: Record<string, HTMLImageElement> = {};
const META = manifest as Record<string, { w: number; h: number; ax: number; ay: number; foot: number }>;

export function loadBuildingAssets(): Promise<void> {
  return Promise.all(Object.entries(URLS).map(([k, u]) => new Promise<void>(res => {
    const im = new Image();
    im.onload = () => res(); im.onerror = () => res();
    im.src = u; IMAGES[k] = im;
  }))).then(() => undefined);
}

export interface ImgDraw { img: HTMLImageElement; k: number; ax: number; ay: number }

/** Image-based sprite info for a building kind, scaled so the art's footprint matches the cell footprint. */
export function imageFor(kind: BuildingKind, team: Team, size: number): ImgDraw | null {
  const names: Partial<Record<BuildingKind, string>> = { hq: 'hq', factory: 'factory', power: 'power', fabricator: 'fabricator' };
  const base = names[kind];
  if (!base) return null;
  const key = base + (team === 0 ? '_teal' : '_orange');
  const img = IMAGES[key], m = META[key];
  if (!img || !img.complete || !img.naturalWidth) return null;
  return { img, k: (size * TW) / m.foot, ax: m.ax, ay: m.ay };
}

export function oreImage(kind: 'metal' | 'crystal'): ImgDraw | null {
  const key = kind === 'metal' ? 'ore_pile' : 'ore_pile2';
  const img = IMAGES[key], m = META[key];
  if (!img || !img.complete || !img.naturalWidth) return null;
  return { img, k: (4.2 * TW) / m.foot, ax: m.ax, ay: m.ay };
}

// ---------------------------------------------------------------- procedural models
const STEEL: RGB = [128, 150, 170], CREAM: RGB = [226, 216, 190], DARK: RGB = [52, 58, 68], YELLOW: RGB = [244, 186, 44], GUN: RGB = [78, 86, 98];

function modelTurret(g: G, team: Team): void {
  const tc = TEAM_COL[team], td = TEAM_DARK[team], gl = TEAM_GLOW[team];
  g.shadow(0, 0, 1.2, 1.2, 0.3);
  g.poly(0, 0, 0, 0.95, 0.95, 0.32, STEEL, 8);
  g.poly(0, 0, 0.32, 0.7, 0.7, 0.18, DARK, 8);
  g.box(-0.1, 0, 0.5, 0.9, 0.8, 0.42, tc, { topScale: 0.9 });
  g.box(-0.3, 0, 0.9, 0.4, 0.5, 0.14, td);
  g.tube([0.3, -0.2, 0.74], [1.45, -0.2, 0.74], 0.09, GUN, DARK);
  g.tube([0.3, 0.2, 0.74], [1.45, 0.2, 0.74], 0.09, GUN, DARK);
  g.glow(1.45, 0, 0.74, 0.16, gl, 0.35);
  g.box(0.1, 0, 0.62, 0.3, 0.7, 0.1, YELLOW, { panel: false });
}
function modelDock(g: G, team: Team): void {
  const tc = TEAM_COL[team], gl: RGB = [110, 240, 150];
  g.shadow(0, 0, 1.9, 1.9, 0.3);
  g.box(0, 0, 0, 2.7, 2.7, 0.16, STEEL, { topScale: 0.98 });
  g.box(0, 0, 0.16, 2.2, 2.2, 0.05, DARK, { panel: false });
  g.decal([[-0.2, -0.7], [0.2, -0.7], [0.2, 0.7], [-0.2, 0.7]], 0.22, gl, 0.95);
  g.decal([[-0.7, -0.2], [0.7, -0.2], [0.7, 0.2], [-0.7, 0.2]], 0.22, gl, 0.95);
  for (const s of [-1, 1]) { g.box(-1.0, s * 1.1, 0.16, 0.35, 0.35, 1.1, tc); g.box(-1.0, s * 1.1, 1.26, 0.45, 0.45, 0.1, YELLOW, { panel: false }); }
  g.tube([-1.0, -1.1, 1.3], [0.2, 0, 1.55], 0.07, YELLOW);
  g.tube([-1.0, 1.1, 1.3], [0.2, 0, 1.55], 0.07, YELLOW);
  g.sphere(0.2, 0, 1.55, 0.14, gl, true);
}
function modelRadar(g: G, team: Team): void {
  const tc = TEAM_COL[team], gl = TEAM_GLOW[team];
  g.shadow(0, 0, 1.2, 1.2, 0.3);
  g.box(0, 0, 0, 1.5, 1.5, 0.45, STEEL);
  g.box(0, 0, 0.45, 0.8, 0.8, 0.1, DARK);
  g.tube([0, 0, 0.5], [0, 0, 2.5], 0.1, CREAM);
  g.box(0, 0, 0.9, 0.5, 0.5, 0.5, tc);
  g.poly(0.2, 0, 2.3, 0.85, 0.85, 0.12, CREAM, 14, { topScale: 0.4 });
  g.tube([0.2, 0, 2.4], [0.85, 0, 2.95], 0.04, DARK);
  g.sphere(0.85, 0, 2.95, 0.1, gl, true);
}
function modelDepot(g: G, team: Team): void {
  const tc = TEAM_COL[team];
  g.shadow(0, 0, 1.9, 1.9, 0.3);
  g.box(0, 0, 0, 2.8, 2.8, 0.14, STEEL);
  g.box(-0.5, -0.6, 0.14, 1.2, 1.0, 0.85, YELLOW);
  g.box(0.7, 0.5, 0.14, 1.0, 1.1, 0.65, tc);
  g.box(-0.4, 0.8, 0.14, 0.9, 0.8, 0.5, GUN);
  g.box(0.7, -0.7, 0.14, 0.7, 0.7, 1.1, CREAM);
  g.tube([0.7, -0.7, 1.24], [0.7, -0.7, 1.9], 0.05, DARK);
  g.tube([0.7, -0.7, 1.9], [-0.2, -0.2, 1.7], 0.05, YELLOW);
  g.box(1.2, 0, 0.14, 0.2, 2.4, 0.1, DARK, { panel: false });
}
function modelLab(g: G, team: Team): void {
  const tc = TEAM_COL[team], gl = TEAM_GLOW[team];
  g.shadow(0, 0, 2.3, 2.3, 0.3);
  g.box(0, 0, 0, 3.4, 3.4, 0.7, CREAM);
  g.box(0, 0, 0.7, 3.0, 3.0, 0.12, tc);
  g.poly(0, 0, 0.82, 1.2, 1.2, 0.2, DARK, 12);
  g.sphere(0, 0, 1.25, 0.95, [150, 220, 240]);
  g.glow(0, 0, 1.3, 1.0, gl, 0.45);
  for (const s of [-1, 1]) g.poly(s * 1.35, 1.3, 0.7, 0.3, 0.3, 0.95, tc, 10);
  g.tube([1.3, -1.3, 0.7], [1.3, -1.3, 1.8], 0.05, STEEL);
  g.sphere(1.3, -1.3, 1.85, 0.12, gl, true);
}
function modelArtillery(g: G, team: Team): void {
  const tc = TEAM_COL[team], gl = TEAM_GLOW[team];
  g.shadow(0, 0, 1.8, 1.8, 0.3);
  g.box(0, 0, 0, 2.7, 2.7, 0.4, STEEL);
  g.poly(0, 0, 0.4, 1.0, 1.0, 0.3, DARK, 10);
  g.box(-0.2, 0, 0.7, 1.3, 1.0, 0.5, tc);
  g.tube([0, 0, 1.0], [1.3, 0, 2.2], 0.26, GUN, DARK);
  g.tube([0, 0, 1.0], [-0.5, 0, 0.8], 0.2, DARK);
  g.glow(1.3, 0, 2.2, 0.22, gl, 0.4);
  g.box(0.9, 1.0, 0.4, 0.6, 0.5, 0.4, YELLOW);
  g.box(0.9, -1.0, 0.4, 0.6, 0.5, 0.4, YELLOW);
}
const MODELS: Partial<Record<BuildingKind, (g: G, team: Team) => void>> = {
  turret: modelTurret, dock: modelDock, radar: modelRadar, depot: modelDepot, lab: modelLab, artillery: modelArtillery,
};

const cache = new Map<string, Sprite>();
export function proceduralSprite(kind: BuildingKind, team: Team, zoom: number, aim = 0): Sprite | null {
  const m = MODELS[kind];
  if (!m) return null;
  const sc = scaleBucket(zoom);
  const steps = kind === 'turret' || kind === 'artillery' ? 16 : 1;
  const fi = steps === 1 ? 0 : Math.round((((aim % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * steps) % steps;
  const key = `${kind}|${team}|${sc}|${fi}`;
  let s = cache.get(key);
  if (!s) { s = renderSprite(g => m(g, team), (fi / steps) * Math.PI * 2 + (steps === 1 ? Math.PI / 4 * 0 : 0), sc); cache.set(key, s); }
  return s;
}
export { scaleBucket, TH };
