// Isometric canvas renderer: terrain cache, depth-sorted objects, procedural robots & buildings.
import { idx } from './grid.js';
import { CHASSIS, ARMORS, WEAPONS, MODULES, DRIVES } from './catalog.js';

export const TW = 64, TH = 32, VZ = 22;
export const COLORS = {
  sand: '#E8DAB4', sandDark: '#DCCB9F', sandLight: '#EFE4C4',
  swamp: '#8FA37A', swampDark: '#6F8760', water: '#9DB7A8',
  forestFloor: '#C9C79A', rockFloor: '#CFC6B0', depositFloor: '#D9CCAA',
  sides: ['#1FA5A0', '#EE7A2B'], sidesDark: ['#13746F', '#B5511A'], sidesLight: ['#5CC9C3', '#F7A56A'],
  glow: ['#4FE3F7', '#FF7A3D'],
  cream: '#F1E6CC', creamDark: '#CFC2A2', metal: '#4A5058', metalLight: '#7C848E', dark: '#2A2E34',
  yellow: '#FFC23D', blue: '#4FC3F7', trunk: '#6B4A2B', leaf: ['#4E9A4E', '#3F8A47', '#5FAE57'], rock: '#9A9A96', rockLight: '#C2C1BA',
  ore: ['#8E9BA8', '#B7C2CC', '#6E7B88'], crystal: '#6FE7F5',
};

const shadeCache = new Map();
export function shade(hex, amt) {
  const key = hex + amt;
  let v = shadeCache.get(key);
  if (v) return v;
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (amt >= 0) { r += (255 - r) * amt; g += (255 - g) * amt; b += (255 - b) * amt; }
  else { r *= 1 + amt; g *= 1 + amt; b *= 1 + amt; }
  v = `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
  shadeCache.set(key, v);
  return v;
}

function hash2(x, y) { let h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >> 13)) * 1274126177; return ((h ^ (h >> 16)) >>> 0) / 4294967296; }

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------
export class Camera {
  constructor() { this.x = 14; this.y = 30; this.zoom = 1; this.w = 800; this.h = 600; }
  resize(w, h) { this.w = w; this.h = h; }
  toScreen(x, y) { return { x: (x - y) * TW / 2 * this.zoom + this.w / 2 - (this.x - this.y) * TW / 2 * this.zoom, y: (x + y) * TH / 2 * this.zoom + this.h / 2 - (this.x + this.y) * TH / 2 * this.zoom }; }
  toWorld(sx, sy) {
    const ox = (sx - this.w / 2) / this.zoom + (this.x - this.y) * TW / 2;
    const oy = (sy - this.h / 2) / this.zoom + (this.x + this.y) * TH / 2;
    return { x: ox / TW + oy / TH, y: oy / TH - ox / TW };
  }
  visibleBounds(margin = 3) {
    const a = this.toWorld(0, 0), b = this.toWorld(this.w, 0), c = this.toWorld(0, this.h), d = this.toWorld(this.w, this.h);
    return { x0: Math.min(a.x, b.x, c.x, d.x) - margin, x1: Math.max(a.x, b.x, c.x, d.x) + margin, y0: Math.min(a.y, b.y, c.y, d.y) - margin, y1: Math.max(a.y, b.y, c.y, d.y) + margin };
  }
}

// ---------------------------------------------------------------------------
// Iso primitives
// ---------------------------------------------------------------------------
/** Box with footprint w (x) by d (y) in cells, height h in cells, base centre at (sx,sy). */
export function box(ctx, sx, sy, w, d, h, col, opts = {}) {
  const z = h * VZ * (opts.scale || 1);
  const s = opts.scale || 1;
  const ax = sx + ((w + d) * TW / 4) * s, ay = sy + ((w - d) * TH / 4) * s; // A (+x,-y)
  const bx = sx + ((w - d) * TW / 4) * s, by = sy + ((w + d) * TH / 4) * s; // B front
  const cx = sx - ((w + d) * TW / 4) * s, cy = sy + ((d - w) * TH / 4) * s; // C (-x,+y)
  const dx = sx - ((w - d) * TW / 4) * s, dy = sy - ((w + d) * TH / 4) * s; // D back
  const top = opts.top || shade(col, 0.3), right = opts.right || col, left = opts.left || shade(col, -0.3);
  ctx.lineWidth = opts.lw ?? 1.2;
  ctx.strokeStyle = opts.stroke || 'rgba(30,32,36,0.75)';
  ctx.lineJoin = 'round';
  // left face (y+): B C C' B'
  ctx.fillStyle = left; ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy - z); ctx.lineTo(bx, by - z); ctx.closePath(); ctx.fill(); if (!opts.noStroke) ctx.stroke();
  // right face (x+): A B B' A'
  ctx.fillStyle = right; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(bx, by - z); ctx.lineTo(ax, ay - z); ctx.closePath(); ctx.fill(); if (!opts.noStroke) ctx.stroke();
  // top
  ctx.fillStyle = top; ctx.beginPath(); ctx.moveTo(dx, dy - z); ctx.lineTo(ax, ay - z); ctx.lineTo(bx, by - z); ctx.lineTo(cx, cy - z); ctx.closePath(); ctx.fill(); if (!opts.noStroke) ctx.stroke();
  return { topY: by - z, ax, ay, bx, by, cx, cy, dx, dy, z };
}

function ellipse(ctx, x, y, rx, ry, col) { ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); }

// ---------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------
export class TileCache {
  constructor() { this.tiles = new Map(); }
  get(kind) {
    let c = this.tiles.get(kind);
    if (c) return c;
    c = document.createElement('canvas'); c.width = TW + 2; c.height = TH + 2;
    const g = c.getContext('2d');
    g.translate(TW / 2 + 1, TH / 2 + 1);
    const fill = (col) => { g.fillStyle = col; g.beginPath(); g.moveTo(0, -TH / 2); g.lineTo(TW / 2, 0); g.lineTo(0, TH / 2); g.lineTo(-TW / 2, 0); g.closePath(); g.fill(); };
    if (kind.startsWith('ground')) { const v = Number(kind.slice(6)) % 4; fill([COLORS.sand, COLORS.sandLight, COLORS.sand, COLORS.sandDark][v]); }
    else if (kind === 'swamp') {
      fill(COLORS.swamp);
      g.fillStyle = COLORS.water; g.globalAlpha = 0.5; g.beginPath(); g.ellipse(6, 2, 12, 5, 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
      g.strokeStyle = COLORS.swampDark; g.lineWidth = 1.5; for (const [rx, ry] of [[-14, -2], [-10, 4], [12, -4], [16, 3], [2, -6]]) { g.beginPath(); g.moveTo(rx, ry); g.lineTo(rx - 2, ry - 7); g.stroke(); }
    } else if (kind === 'forestFloor') { fill(COLORS.forestFloor); g.fillStyle = 'rgba(90,120,70,0.35)'; g.beginPath(); g.ellipse(-6, 2, 10, 5, 0, 0, Math.PI * 2); g.fill(); }
    else if (kind === 'rockFloor') { fill(COLORS.rockFloor); }
    else if (kind === 'depositFloor') { fill(COLORS.depositFloor); }
    this.tiles.set(kind, c);
    return c;
  }
}

// ---------------------------------------------------------------------------
// Robots (procedural, part-driven)
// ---------------------------------------------------------------------------
/** Draw a robot at screen (sx, sy). design: parts; side: 0/1; face: radians; scale. */
export function drawRobot(ctx, sx, sy, design, side, face, scale = 1, opts = {}) {
  const ch = CHASSIS[design.chassis], ar = ARMORS[design.armor], wp = WEAPONS[design.weapon], mo = MODULES[design.module];
  const main = opts.color || COLORS.sides[side], dark = COLORS.dark, metal = COLORS.metalLight, cream = COLORS.cream;
  const s = scale;
  const dim = opts.dim ? 0.55 : 1;
  ctx.save();
  ctx.globalAlpha = dim;
  // shadow
  ellipse(ctx, sx, sy + 2 * s, 22 * s * (ch.id === 'heavy' ? 1.25 : ch.id === 'medium' ? 1.1 : 0.9), 9 * s, 'rgba(60,45,20,0.25)');
  const faceScreen = { x: Math.cos(face) - Math.sin(face), y: (Math.cos(face) + Math.sin(face)) * 0.5 };
  const fl = Math.hypot(faceScreen.x, faceScreen.y) || 1;
  const fx = faceScreen.x / fl, fy = faceScreen.y / fl;
  const baseW = ch.id === 'heavy' ? 1.05 : ch.id === 'medium' ? 0.85 : 0.62;
  const baseD = baseW * 0.85;
  const baseH = ch.id === 'heavy' ? 0.42 : ch.id === 'medium' ? 0.34 : 0.28;
  const tracked = design.drive === 'tracks';
  // wheels / tracks
  const wheelCol = tracked ? COLORS.metal : dark;
  const half = baseW * TW / 4 * s;
  if (tracked) {
    box(ctx, sx - half * 0.9, sy + 2 * s, baseW * 0.32, baseD * 1.05, baseH * 0.9, wheelCol, { scale: s, top: COLORS.metalLight, lw: 1 });
    box(ctx, sx + half * 0.9, sy - 2 * s, baseW * 0.32, baseD * 1.05, baseH * 0.9, wheelCol, { scale: s, top: COLORS.metalLight, lw: 1 });
  } else {
    const n = ch.id === 'light' ? 2 : 4;
    for (let i = 0; i < n; i++) {
      const t = (i % 2 === 0 ? -1 : 1) * half * 0.95;
      const u = n === 2 ? 0 : (i < 2 ? -1 : 1) * baseD * TH / 4 * s;
      ellipse(ctx, sx + t + u, sy + 4 * s, 6 * s, 5 * s, wheelCol);
      ellipse(ctx, sx + t + u, sy + 4 * s, 2.5 * s, 2 * s, COLORS.metalLight);
    }
  }
  // hull
  const hull = box(ctx, sx, sy, baseW, baseD, baseH, main, { scale: s, lw: 1.3 });
  // hull top-face centre: average of opposite corners A and C.
  const tcx = (hull.ax + hull.cx) / 2, tcy = (hull.ay + hull.cy) / 2 - baseH * VZ * s;
  // armour / turret body: size and colour reflect armour level
  const lvl = design.armor === 'heavy' ? 1 : design.armor === 'reactive' ? 1.1 : design.armor === 'standard' ? 0.75 : 0.5;
  const tw = baseW * (0.55 + 0.4 * lvl), td = baseD * (0.55 + 0.4 * lvl), th = 0.2 + 0.22 * lvl;
  const armourCol = design.armor === 'heavy' || design.armor === 'reactive' ? cream : main;
  const tur = box(ctx, tcx + fx * 4 * s, tcy + fy * 4 * s, tw, td, th, armourCol, { scale: s, lw: 1.2 });
  if (design.armor === 'reactive') {
    box(ctx, tcx - half * 0.6, tcy + 3 * s, 0.14, 0.3, th * 0.8, COLORS.yellow, { scale: s, lw: 0.8 });
    box(ctx, tcx + half * 0.6, tcy - 3 * s, 0.14, 0.3, th * 0.8, COLORS.yellow, { scale: s, lw: 0.8 });
  }
  if (design.armor === 'heavy') { box(ctx, tcx, tcy, tw * 0.8, td * 0.8, 0.08, shade(main, 0.1), { scale: s, lw: 0.8 }); }
  const gx = (tur.ax + tur.cx) / 2, gy = ((tur.ay + tur.cy) / 2) - th * VZ * s;
  // weapon
  const wcol = design.weapon === 'plasma' || design.weapon === 'railgun' ? COLORS.metal : dark;
  const glow = COLORS.glow[side];
  if (wp.id === 'blade') {
    ctx.fillStyle = COLORS.metalLight; ctx.strokeStyle = dark; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(gx - 6 * s, gy - 2 * s); ctx.lineTo(gx + fx * 26 * s, gy + fy * 26 * s - 6 * s); ctx.lineTo(gx + 6 * s, gy - 2 * s); ctx.closePath(); ctx.fill(); ctx.stroke();
  } else if (wp.id === 'plasma') {
    ellipse(ctx, gx + fx * 6 * s, gy + fy * 6 * s - 4 * s, 7 * s, 6 * s, glow);
    ellipse(ctx, gx + fx * 6 * s, gy + fy * 6 * s - 4 * s, 3.5 * s, 3 * s, '#FFFFFF');
  } else {
    const len = { mg: 16, cannon: 28, mortar: 14, railgun: 34 }[wp.id] * s;
    const thick = { mg: 3, cannon: 4.5, mortar: 7, railgun: 4 }[wp.id] * s;
    ctx.lineCap = 'round';
    ctx.strokeStyle = wcol; ctx.lineWidth = thick * 2;
    ctx.beginPath(); ctx.moveTo(gx, gy - 3 * s); ctx.lineTo(gx + fx * len, gy + fy * len - 3 * s - (wp.id === 'mortar' ? 10 * s : 0)); ctx.stroke();
    ctx.strokeStyle = design.weapon === 'railgun' ? glow : COLORS.metalLight; ctx.lineWidth = thick * 0.8;
    ctx.beginPath(); ctx.moveTo(gx + fx * len * 0.2, gy + fy * len * 0.2 - 3 * s); ctx.lineTo(gx + fx * len, gy + fy * len - 3 * s); ctx.stroke();
    if (wp.id === 'railgun') { ctx.strokeStyle = glow; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(gx + fx * len * 0.1 - fy * 4 * s, gy + fy * len * 0.1 + fx * 2 * s - 3 * s); ctx.lineTo(gx + fx * len * 0.9 - fy * 4 * s, gy + fy * len * 0.9 + fx * 2 * s - 3 * s); ctx.stroke(); }
  }
  // lights & module
  ellipse(ctx, tcx + fx * 2 * s, gy - 2 * s, 2.2 * s, 2.2 * s, glow);
  if (mo.id === 'radar') {
    ctx.strokeStyle = dark; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(tcx - fx * 6 * s, gy); ctx.lineTo(tcx - fx * 6 * s, gy - 22 * s); ctx.stroke();
    ellipse(ctx, tcx - fx * 6 * s, gy - 24 * s, 6 * s, 3.5 * s, COLORS.cream);
    ellipse(ctx, tcx - fx * 6 * s, gy - 24 * s, 2 * s, 1.2 * s, glow);
  }
  ctx.restore();
  return { top: gy - 30 * s };
}

export function drawWorker(ctx, sx, sy, side, cargo, scale = 1, face = 0) {
  const s = scale, main = COLORS.sides[side], dark = COLORS.dark;
  ctx.save();
  ellipse(ctx, sx, sy + 2 * s, 14 * s, 6 * s, 'rgba(60,45,20,0.25)');
  for (const t of [-10, 10]) { ellipse(ctx, sx + t * s, sy + 3 * s, 5 * s, 4.5 * s, dark); ellipse(ctx, sx + t * s, sy + 3 * s, 2 * s, 1.8 * s, COLORS.metalLight); }
  const hull = box(ctx, sx, sy, 0.5, 0.45, 0.3, COLORS.cream, { scale: s, lw: 1.2 });
  const tcx = (hull.ax + hull.cx) / 2, tcy = (hull.ay + hull.cy) / 2 - 0.3 * VZ * s;
  box(ctx, tcx, tcy, 0.3, 0.3, 0.22, main, { scale: s, lw: 1 });
  ellipse(ctx, tcx, tcy - 0.22 * VZ * s - 2 * s, 2.5 * s, 2.5 * s, COLORS.glow[side]);
  // bucket with cargo
  if (cargo && cargo.amount > 0) {
    const col = cargo.type === 'crystal' ? COLORS.crystal : COLORS.ore[1];
    box(ctx, hull.bx + 6 * s, hull.by + 2 * s, 0.22, 0.22, 0.2, col, { scale: s, lw: 1 });
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Buildings: per-cell pillars for correct depth sorting
// ---------------------------------------------------------------------------
const BUILD_STYLE = {
  hq: { h: 1.5, col: 'main', roof: 0.45 },
  factory: { h: 0.95, col: 'main', roof: 0.35 },
  powerplant: { h: 0.8, col: 'cream', roof: 0.3 },
  turret: { h: 0.35, col: 'metal', roof: 0 },
  dock: { h: 0.25, col: 'cream', roof: 0 },
  radar: { h: 0.45, col: 'metal', roof: 0 },
  outpost: { h: 0.35, col: 'cream', roof: 0.2 },
  lab: { h: 0.85, col: 'cream', roof: 0.35 },
  artillery: { h: 0.35, col: 'metal', roof: 0 },
};

export function drawBuildingPillar(ctx, b, cx, cy, sx, sy, scale) {
  const st = BUILD_STYLE[b.type] || BUILD_STYLE.outpost;
  const side = b.side;
  const main = st.col === 'main' ? COLORS.sides[side] : st.col === 'cream' ? COLORS.cream : COLORS.metal;
  const s = scale;
  const progress = b.complete ? 1 : Math.max(0.08, b.progress);
  if (!b.complete) {
    // skeleton frame with progress fill
    const h = st.h * progress;
    box(ctx, sx, sy, 0.9, 0.9, Math.max(0.08, h), shade(main, -0.15), { scale: s, lw: 1, stroke: 'rgba(40,40,40,0.5)' });
    ctx.strokeStyle = COLORS.yellow; ctx.lineWidth = 1.5;
    const z = st.h * VZ * s;
    for (const [ox, oy] of [[-TW / 4 + 4, 0], [TW / 4 - 4, 0]]) { ctx.beginPath(); ctx.moveTo(sx + ox * s, sy + oy * s); ctx.lineTo(sx + ox * s, sy - z); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(sx - TW / 4 * s + 4 * s, sy - z); ctx.lineTo(sx + TW / 4 * s - 4 * s, sy - z); ctx.stroke();
    return;
  }
  const isFront = cx === b.x + b.size - 1 && cy === b.y + b.size - 1;
  const isRight = cx === b.x + b.size - 1, isLeft = cy === b.y + b.size - 1;
  let col = main;
  const r = box(ctx, sx, sy, 1.0, 1.0, st.h, col, { scale: s, lw: 1, noStroke: !(isRight || isLeft), top: shade(col, 0.3) });
  // Panel lines on visible faces
  if (isRight || isLeft) {
    ctx.strokeStyle = 'rgba(30,32,36,0.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(isRight ? r.ax : r.cx, (isRight ? r.ay : r.cy) - r.z * 0.5); ctx.lineTo(r.bx, r.by - r.z * 0.5); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.beginPath(); ctx.moveTo(isRight ? r.ax : r.cx, (isRight ? r.ay : r.cy) - r.z); ctx.lineTo(r.bx, r.by - r.z); ctx.lineTo(r.bx, r.by - r.z * 0.78); ctx.lineTo(isRight ? r.ax : r.cx, (isRight ? r.ay : r.cy) - r.z * 0.78); ctx.closePath(); ctx.fill();
  }
  if (st.roof) {
    const rc = st.col === 'cream' ? COLORS.sides[side] : COLORS.cream;
    box(ctx, sx, sy, 0.72, 0.72, st.roof, rc, { scale: s, lw: 1 }).topY;
  }
  // type-specific decoration on the front pillar
  if (isFront) {
    const ty = r.by - (st.h + st.roof) * VZ * s;
    const tx = sx;
    if (b.type === 'hq') {
      // mast + flag
      ctx.strokeStyle = COLORS.dark; ctx.lineWidth = 2.5 * s; ctx.beginPath(); ctx.moveTo(tx + 10 * s, ty + 4 * s); ctx.lineTo(tx + 10 * s, ty - 70 * s); ctx.stroke();
      ctx.fillStyle = COLORS.sides[side]; ctx.beginPath(); ctx.moveTo(tx + 10 * s, ty - 70 * s); ctx.lineTo(tx + 36 * s, ty - 62 * s); ctx.lineTo(tx + 10 * s, ty - 52 * s); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = COLORS.cream; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(tx + 17 * s, ty - 66 * s); ctx.lineTo(tx + 17 * s, ty - 56 * s); ctx.moveTo(tx + 22 * s, ty - 66 * s); ctx.lineTo(tx + 22 * s, ty - 58 * s); ctx.stroke();
      // dish
      ellipse(ctx, tx - 12 * s, ty - 30 * s, 11 * s, 5 * s, COLORS.cream); ctx.strokeStyle = COLORS.dark; ctx.lineWidth = 1; ctx.stroke();
      ellipse(ctx, tx - 12 * s, ty - 30 * s, 3 * s, 1.5 * s, COLORS.sides[side]);
    } else if (b.type === 'factory') {
      // glowing door on the front face
      const g = ctx.createLinearGradient(tx - 14 * s, ty + 10 * s, tx + 14 * s, ty + 10 * s);
      g.addColorStop(0, '#FFB300'); g.addColorStop(0.5, '#FFF3B0'); g.addColorStop(1, '#FFB300');
      ctx.fillStyle = g; ctx.fillRect(tx - 13 * s, ty + 8 * s, 26 * s, 16 * s);
      ctx.strokeStyle = COLORS.dark; ctx.lineWidth = 1.5; ctx.strokeRect(tx - 13 * s, ty + 8 * s, 26 * s, 16 * s);
      // gantry arm
      ctx.strokeStyle = COLORS.sides[side]; ctx.lineWidth = 5 * s; ctx.beginPath(); ctx.moveTo(tx + 18 * s, ty + 6 * s); ctx.lineTo(tx + 18 * s, ty - 26 * s); ctx.lineTo(tx - 2 * s, ty - 26 * s); ctx.stroke();
      ctx.fillStyle = COLORS.yellow; ctx.fillRect(tx - 6 * s, ty - 28 * s, 8 * s, 6 * s);
    } else if (b.type === 'powerplant') {
      for (const ox of [-14, 0, 14]) {
        ctx.fillStyle = b.active === false ? COLORS.blue : COLORS.blue; ctx.globalAlpha = 0.9;
        ctx.fillRect(tx + ox * s - 3 * s, ty - 14 * s, 6 * s, 20 * s);
        ctx.globalAlpha = 0.35; ctx.fillRect(tx + ox * s - 6 * s, ty - 18 * s, 12 * s, 28 * s); ctx.globalAlpha = 1;
      }
      ctx.fillStyle = COLORS.yellow; ctx.beginPath(); ctx.moveTo(tx + 2 * s, ty + 12 * s); ctx.lineTo(tx - 6 * s, ty + 22 * s); ctx.lineTo(tx - 1 * s, ty + 22 * s); ctx.lineTo(tx - 5 * s, ty + 32 * s); ctx.lineTo(tx + 6 * s, ty + 20 * s); ctx.lineTo(tx + 1 * s, ty + 20 * s); ctx.lineTo(tx + 6 * s, ty + 12 * s); ctx.closePath(); ctx.fill();
    } else if (b.type === 'turret' || b.type === 'artillery') {
      // rotating gun
      const a = b.aim || 0;
      const fx2 = Math.cos(a) - Math.sin(a), fy2 = (Math.cos(a) + Math.sin(a)) * 0.5;
      const l = Math.hypot(fx2, fy2) || 1;
      box(ctx, tx, ty + 8 * s, 0.5, 0.5, 0.25, COLORS.sides[side], { scale: s, lw: 1 });
      ctx.lineCap = 'round'; ctx.strokeStyle = COLORS.dark; ctx.lineWidth = (b.type === 'artillery' ? 6 : 4) * s;
      ctx.beginPath(); ctx.moveTo(tx, ty - 2 * s); ctx.lineTo(tx + (fx2 / l) * (b.type === 'artillery' ? 34 : 22) * s, ty - 2 * s + (fy2 / l) * (b.type === 'artillery' ? 34 : 22) * s - (b.type === 'artillery' ? 10 * s : 0)); ctx.stroke();
      if (b.attackFlash > 0) ellipse(ctx, tx + (fx2 / l) * 30 * s, ty - 4 * s, 6 * s, 4 * s, '#FFF6C0');
    } else if (b.type === 'dock') {
      ctx.fillStyle = COLORS.sides[side]; ctx.fillRect(tx - 5 * s, ty - 4 * s, 10 * s, 22 * s); ctx.fillRect(tx - 12 * s, ty + 4 * s, 24 * s, 7 * s);
      ctx.strokeStyle = COLORS.dark; ctx.lineWidth = 2 * s; ctx.beginPath(); ctx.moveTo(tx + 16 * s, ty + 6 * s); ctx.lineTo(tx + 16 * s, ty - 30 * s); ctx.lineTo(tx - 6 * s, ty - 30 * s); ctx.stroke();
      if (b.repairing) ellipse(ctx, tx - 6 * s, ty - 26 * s, 4 * s, 4 * s, COLORS.glow[side]);
    } else if (b.type === 'radar') {
      ctx.strokeStyle = COLORS.dark; ctx.lineWidth = 2.5 * s; ctx.beginPath(); ctx.moveTo(tx, ty + 6 * s); ctx.lineTo(tx, ty - 50 * s); ctx.stroke();
      ellipse(ctx, tx, ty - 54 * s, 16 * s, 7 * s, COLORS.cream); ellipse(ctx, tx, ty - 54 * s, 5 * s, 2.5 * s, COLORS.glow[side]);
    } else if (b.type === 'outpost') {
      box(ctx, tx, ty + 8 * s, 0.35, 0.35, 0.3, COLORS.sides[side], { scale: s, lw: 1 });
      ctx.fillStyle = COLORS.ore[1]; ctx.fillRect(tx + 8 * s, ty + 6 * s, 10 * s, 8 * s); ctx.fillRect(tx + 9 * s, ty - 2 * s, 8 * s, 7 * s);
    } else if (b.type === 'lab') {
      ellipse(ctx, tx, ty - 4 * s, 14 * s, 10 * s, '#9FE8EF'); ctx.strokeStyle = COLORS.dark; ctx.lineWidth = 1; ctx.stroke();
      ellipse(ctx, tx - 4 * s, ty - 7 * s, 4 * s, 2.5 * s, '#FFFFFF');
    }
  }
  if (b.hp < b.maxHp) {
    const w = 30 * s;
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(sx - w / 2, r.by - (st.h + st.roof) * VZ * s - 10 * s, w, 4 * s);
    ctx.fillStyle = b.hp / b.maxHp > 0.4 ? '#5BE35B' : '#FF5A36'; ctx.fillRect(sx - w / 2, r.by - (st.h + st.roof) * VZ * s - 10 * s, w * Math.max(0, b.hp / b.maxHp), 4 * s);
  }
}

// ---------------------------------------------------------------------------
// Trees, rocks, deposits, wrecks
// ---------------------------------------------------------------------------
function drawTree(ctx, sx, sy, v, scale, dim) {
  const s = scale;
  ctx.save(); ctx.globalAlpha = dim;
  ellipse(ctx, sx, sy + 2 * s, 16 * s, 7 * s, 'rgba(60,45,20,0.22)');
  ctx.fillStyle = COLORS.trunk; ctx.fillRect(sx - 3 * s, sy - 14 * s, 6 * s, 16 * s);
  const h = (26 + v * 14) * s;
  const leaf = COLORS.leaf[Math.floor(v * 3) % 3];
  ellipse(ctx, sx, sy - 18 * s - h * 0.45, (14 + v * 5) * s, (13 + v * 4) * s, shade(leaf, -0.15));
  ellipse(ctx, sx - 4 * s, sy - 22 * s - h * 0.55, (10 + v * 4) * s, (9 + v * 3) * s, leaf);
  ellipse(ctx, sx + 5 * s, sy - 26 * s - h * 0.7, (6 + v * 3) * s, (5 + v * 3) * s, shade(leaf, 0.2));
  ctx.restore();
}
function drawRock(ctx, sx, sy, v, scale, dim) {
  const s = scale;
  ctx.save(); ctx.globalAlpha = dim;
  ellipse(ctx, sx, sy + 2 * s, 20 * s, 8 * s, 'rgba(60,45,20,0.22)');
  const h = (18 + v * 16) * s;
  ctx.fillStyle = COLORS.rock; ctx.strokeStyle = COLORS.dark; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(sx - 22 * s, sy); ctx.lineTo(sx - 14 * s, sy - h * 0.7); ctx.lineTo(sx - 2 * s, sy - h); ctx.lineTo(sx + 14 * s, sy - h * 0.75); ctx.lineTo(sx + 22 * s, sy); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = COLORS.rockLight; ctx.beginPath(); ctx.moveTo(sx - 14 * s, sy - h * 0.7); ctx.lineTo(sx - 2 * s, sy - h); ctx.lineTo(sx + 6 * s, sy - h * 0.85); ctx.lineTo(sx - 6 * s, sy - h * 0.55); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function drawDeposit(ctx, sx, sy, dep, scale, dim) {
  const s = scale;
  ctx.save(); ctx.globalAlpha = dim;
  const amountF = Math.max(0.25, Math.min(1, dep.amount / dep.initial));
  if (dep.type === 'crystal') {
    for (const [ox, oy, h] of [[-12, 2, 26], [2, -4, 34], [14, 4, 22], [-4, 8, 18]]) {
      const hh = h * amountF * s;
      ctx.fillStyle = COLORS.crystal; ctx.strokeStyle = '#2B8F9C'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(sx + (ox - 7) * s, sy + oy * s); ctx.lineTo(sx + ox * s, sy + oy * s - hh); ctx.lineTo(sx + (ox + 7) * s, sy + oy * s); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.beginPath(); ctx.moveTo(sx + (ox - 2) * s, sy + oy * s); ctx.lineTo(sx + ox * s, sy + oy * s - hh); ctx.lineTo(sx + (ox + 2) * s, sy + oy * s); ctx.closePath(); ctx.fill();
    }
  } else {
    for (const [ox, oy, w] of [[-10, 0, 16], [8, -2, 14], [0, 8, 12], [-2, -6, 10]]) {
      box(ctx, sx + ox * s, sy + oy * s, w / 24 * amountF, w / 24 * amountF, w / 40 * amountF, COLORS.ore[(ox + 10) % 3 === 0 ? 1 : 0], { scale: s, lw: 1 });
    }
  }
  ctx.restore();
}
function drawWreck(ctx, sx, sy, scale, dim) {
  const s = scale;
  ctx.save(); ctx.globalAlpha = dim;
  ellipse(ctx, sx, sy, 16 * s, 7 * s, 'rgba(60,45,20,0.25)');
  box(ctx, sx, sy, 0.4, 0.35, 0.16, '#5B5F63', { scale: s, lw: 1 });
  box(ctx, sx + 8 * s, sy - 2 * s, 0.18, 0.18, 0.12, '#3E4247', { scale: s, lw: 1 });
  ctx.strokeStyle = '#2A2E34'; ctx.lineWidth = 2 * s; ctx.beginPath(); ctx.moveTo(sx - 8 * s, sy - 2 * s); ctx.lineTo(sx - 18 * s, sy - 10 * s); ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Main renderer
// ---------------------------------------------------------------------------
export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.camera = new Camera();
    this.tiles = new TileCache();
    this.dpr = 1;
  }
  resize() {
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const w = this.canvas.clientWidth || 960, h = this.canvas.clientHeight || 600;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.dpr = dpr;
    this.camera.resize(w, h);
  }
  /** view: { side, fog: bool, selectedId, showAll } */
  draw(st, view) {
    const ctx = this.ctx, cam = this.camera, g = st.grid;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = COLORS.sandDark; ctx.fillRect(0, 0, cam.w, cam.h);
    const b = cam.visibleBounds(4);
    const x0 = Math.max(0, Math.floor(b.x0)), x1 = Math.min(g.w - 1, Math.ceil(b.x1)), y0 = Math.max(0, Math.floor(b.y0)), y1 = Math.min(g.h - 1, Math.ceil(b.y1));
    const z = cam.zoom;
    const vis = view.fog ? st.vis[view.side] : null, explored = view.fog ? st.explored[view.side] : null;
    // terrain tiles
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const t = g.cells[idx(g, x, y)];
      const p = cam.toScreen(x + 0.5, y + 0.5);
      let kind = 'ground' + Math.floor(hash2(x, y) * 4);
      if (t === 3) kind = 'swamp'; else if (t === 1) kind = 'forestFloor'; else if (t === 2) kind = 'rockFloor'; else if (t === 4) kind = 'depositFloor';
      const tile = this.tiles.get(kind);
      ctx.drawImage(tile, p.x - TW / 2 - 1, p.y - TH / 2 - 1, (TW + 2) * z, (TH + 2) * z);
    }
    // map edge
    ctx.strokeStyle = 'rgba(120,95,50,0.5)'; ctx.lineWidth = 2;
    const c1 = cam.toScreen(0, 0), c2 = cam.toScreen(g.w, 0), c3 = cam.toScreen(g.w, g.h), c4 = cam.toScreen(0, g.h);
    ctx.beginPath(); ctx.moveTo(c1.x, c1.y); ctx.lineTo(c2.x, c2.y); ctx.lineTo(c3.x, c3.y); ctx.lineTo(c4.x, c4.y); ctx.closePath(); ctx.stroke();
    // fog for terrain
    if (vis) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const i = idx(g, x, y);
        if (vis[i]) continue;
        const p = cam.toScreen(x + 0.5, y + 0.5);
        ctx.fillStyle = explored[i] ? 'rgba(10,20,30,0.42)' : 'rgba(8,14,22,0.7)';
        ctx.beginPath(); ctx.moveTo(p.x, p.y - TH / 2 * z); ctx.lineTo(p.x + TW / 2 * z, p.y); ctx.lineTo(p.x, p.y + TH / 2 * z); ctx.lineTo(p.x - TW / 2 * z, p.y); ctx.closePath(); ctx.fill();
      }
    }
    // collect drawables
    const items = [];
    const inView = (x, y) => x >= b.x0 - 2 && x <= b.x1 + 2 && y >= b.y0 - 2 && y <= b.y1 + 2;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const t = g.cells[idx(g, x, y)];
      if (t === 1) items.push({ k: x + y + 1 + (hash2(x, y) - 0.5) * 0.2, type: 'tree', x: x + 0.5 + (hash2(x + 7, y) - 0.5) * 0.5, y: y + 0.5 + (hash2(x, y + 9) - 0.5) * 0.5, v: hash2(x * 3, y * 5) });
      else if (t === 2) items.push({ k: x + y + 1, type: 'rock', x: x + 0.5, y: y + 0.5, v: hash2(x, y + 3) });
    }
    for (const d of st.map.deposits) if (inView(d.cx, d.cy)) items.push({ k: d.cx + d.cy - 1.2, type: 'deposit', dep: d });
    for (const w of st.wrecks) if (inView(w.x, w.y)) items.push({ k: w.x + w.y - 0.05, type: 'wreck', x: w.x, y: w.y });
    for (const bd of st.buildings) {
      if (bd.dead) continue;
      for (let cy = bd.y; cy < bd.y + bd.size; cy++) for (let cx = bd.x; cx < bd.x + bd.size; cx++) if (inView(cx + 0.5, cy + 0.5)) items.push({ k: cx + cy + 1.02, type: 'pillar', b: bd, cx, cy });
    }
    for (const u of st.units) {
      if (u.dead || !inView(u.x, u.y)) continue;
      if (vis && u.side !== view.side && !vis[idx(g, Math.floor(u.x), Math.floor(u.y))]) continue;
      items.push({ k: u.x + u.y, type: 'unit', u });
    }
    items.sort((a, b2) => a.k - b2.k);
    const dim = (x, y) => {
      if (!vis) return 1;
      const i = idx(g, Math.max(0, Math.min(g.w - 1, Math.floor(x))), Math.max(0, Math.min(g.h - 1, Math.floor(y))));
      return vis[i] ? 1 : 0.75;
    };
    for (const it of items) {
      if (it.type === 'tree') { const p = cam.toScreen(it.x, it.y); drawTree(ctx, p.x, p.y, it.v, z, dim(it.x, it.y)); }
      else if (it.type === 'rock') { const p = cam.toScreen(it.x, it.y); drawRock(ctx, p.x, p.y, it.v, z, dim(it.x, it.y)); }
      else if (it.type === 'deposit') { const p = cam.toScreen(it.dep.cx - 0.5, it.dep.cy - 0.5); drawDeposit(ctx, p.x, p.y, it.dep, z, dim(it.dep.cx, it.dep.cy)); }
      else if (it.type === 'wreck') { const p = cam.toScreen(it.x, it.y); drawWreck(ctx, p.x, p.y, z, 1); }
      else if (it.type === 'pillar') { const p = cam.toScreen(it.cx + 0.5, it.cy + 0.5); drawBuildingPillar(ctx, it.b, it.cx, it.cy, p.x, p.y, z); }
      else if (it.type === 'unit') {
        const u = it.u;
        const p = cam.toScreen(u.x, u.y);
        const d = dim(u.x, u.y);
        if (u.kind === 'worker') drawWorker(ctx, p.x, p.y, u.side, u.cargo, z, u.face);
        else drawRobot(ctx, p.x, p.y, u.design, u.side, u.face, z, { dim: d < 1 });
        // selection & status
        if (view.selectedId === u.id) { ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(p.x, p.y + 2 * z, 24 * z, 10 * z, 0, 0, Math.PI * 2); ctx.stroke(); }
        if (u.hp < u.maxHp || view.selectedId === u.id) {
          const w = (u.kind === 'worker' ? 22 : 30) * z;
          ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(p.x - w / 2, p.y - (u.kind === 'worker' ? 30 : 44) * z, w, 4 * z);
          ctx.fillStyle = u.hp / u.maxHp > 0.4 ? '#5BE35B' : '#FF5A36'; ctx.fillRect(p.x - w / 2, p.y - (u.kind === 'worker' ? 30 : 44) * z, w * Math.max(0, u.hp / u.maxHp), 4 * z);
        }
        if (u.overheat) { ctx.fillStyle = '#FFB300'; ctx.beginPath(); ctx.arc(p.x + 14 * z, p.y - 40 * z, 3 * z, 0, Math.PI * 2); ctx.fill(); }
        if (u.retreat) { ctx.fillStyle = '#FF5A36'; ctx.font = `${Math.round(11 * z)}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('!', p.x, p.y - 48 * z); }
        if (u.buildTarget != null) { ctx.fillStyle = COLORS.yellow; ctx.fillRect(p.x - 2 * z, p.y - 36 * z, 4 * z, 6 * z); }
      }
    }
    // projectiles and effects on top
    for (const p of st.projectiles) {
      const a = cam.toScreen(p.x, p.y), c = cam.toScreen(p.tx, p.ty);
      let x = a.x, y = a.y;
      if (p.arc) { const t = Math.min(1, p.t / p.dur); x = a.x + (c.x - a.x) * t; y = a.y + (c.y - a.y) * t - Math.sin(t * Math.PI) * 60 * z; }
      const col = COLORS.glow[p.side];
      ctx.strokeStyle = col; ctx.lineWidth = (p.splash ? 3 : 2) * z; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - (c.x - a.x) * 0.06, y - (c.y - a.y) * 0.06); ctx.stroke();
      ellipse(ctx, x, y, (p.splash ? 4 : 2.5) * z, (p.splash ? 4 : 2.5) * z, '#FFFFFF');
    }
    for (const e of st.effects) {
      const p = cam.toScreen(e.x, e.y); const t = e.t / e.dur;
      if (e.kind === 'boom') {
        const r = (e.big ? 34 : 18) * z * (0.4 + t);
        ctx.globalAlpha = 1 - t;
        ellipse(ctx, p.x, p.y - 6 * z, r, r * 0.6, '#FFB300'); ellipse(ctx, p.x, p.y - 6 * z, r * 0.6, r * 0.36, '#FFF3B0');
        ctx.globalAlpha = (1 - t) * 0.5; ellipse(ctx, p.x, p.y - 16 * z * t, r * 0.9, r * 0.5, '#555555');
        ctx.globalAlpha = 1;
      } else if (e.kind === 'muzzle') { ctx.globalAlpha = 1 - t; ellipse(ctx, p.x, p.y - 14 * z, 7 * z, 5 * z, '#FFF6C0'); ctx.globalAlpha = 1; }
      else if (e.kind === 'hit' || e.kind === 'slash') { ctx.globalAlpha = 1 - t; ellipse(ctx, p.x, p.y - 10 * z, 9 * z * (0.5 + t), 6 * z * (0.5 + t), e.side === 0 ? '#4FE3F7' : '#FF7A3D'); ctx.globalAlpha = 1; }
      else if (e.kind === 'splash') { ctx.globalAlpha = 1 - t; ctx.strokeStyle = '#FFB300'; ctx.lineWidth = 3 * z; ctx.beginPath(); ctx.ellipse(p.x, p.y, e.r * TW / 2 * z * t, e.r * TH / 2 * z * t, 0, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1; }
    }
    // fog over objects (dims hidden areas uniformly)
    if (vis) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const i = idx(g, x, y);
        if (vis[i]) continue;
        const p = cam.toScreen(x + 0.5, y + 0.5);
        ctx.fillStyle = explored[i] ? 'rgba(10,20,30,0.28)' : 'rgba(8,14,22,0.5)';
        ctx.beginPath(); ctx.moveTo(p.x, p.y - TH / 2 * z); ctx.lineTo(p.x + TW / 2 * z, p.y); ctx.lineTo(p.x, p.y + TH / 2 * z); ctx.lineTo(p.x - TW / 2 * z, p.y); ctx.closePath(); ctx.fill();
      }
    }
  }

  /** Minimap: terrain, buildings, units, fog, camera rectangle. */
  drawMinimap(mm, st, view) {
    const ctx = mm.getContext('2d');
    const g = st.grid, w = mm.width, h = mm.height, sx = w / g.w, sy = h / g.h;
    const img = ctx.createImageData(w, h);
    const vis = view.fog ? st.vis[view.side] : null, explored = view.fog ? st.explored[view.side] : null;
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
      const i = idx(g, x, y);
      let r = 40, gg = 52, b = 60;
      const t = g.cells[i];
      if (t === 0) { r = 52; gg = 68; b = 76; } else if (t === 1) { r = 30; gg = 110; b = 60; } else if (t === 2) { r = 120; gg = 120; b = 116; } else if (t === 3) { r = 70; gg = 100; b = 70; } else if (t === 4) { r = 170; gg = 150; b = 90; }
      if (vis && !explored[i]) { r *= 0.4; gg *= 0.4; b *= 0.4; }
      for (let dy = 0; dy < sy; dy++) for (let dx = 0; dx < sx; dx++) {
        const o = ((Math.floor(y * sy + dy)) * w + Math.floor(x * sx + dx)) * 4;
        img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = b; img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const dot = (x, y, col, r) => { ctx.fillStyle = col; ctx.fillRect(x * sx - r, y * sy - r, r * 2 + 1, r * 2 + 1); };
    for (const bd of st.buildings) { if (bd.dead) continue; dot(bd.cx, bd.cy, COLORS.sidesLight[bd.side], 3); }
    for (const u of st.units) {
      if (u.dead) continue;
      if (vis && u.side !== view.side && !vis[idx(g, Math.floor(u.x), Math.floor(u.y))]) continue;
      dot(u.x, u.y, u.side === 0 ? '#4FE3F7' : '#FF7A3D', 1);
    }
    const b = this.camera.visibleBounds(0);
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 1;
    ctx.strokeRect(Math.max(0, b.x0) * sx, Math.max(0, b.y0) * sy, (Math.min(g.w, b.x1) - Math.max(0, b.x0)) * sx, (Math.min(g.h, b.y1) - Math.max(0, b.y0)) * sy);
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}

/** Portrait of the engineer agent for the UI panel. */
export function drawAgentPortrait(ctx, w, h, t) {
  ctx.clearRect(0, 0, w, h);
  const cx = w / 2, cy = h * 0.58, r = Math.min(w, h) * 0.36;
  ctx.fillStyle = '#F3EADB'; ctx.strokeStyle = '#2A2E34'; ctx.lineWidth = 3;
  roundRect(ctx, cx - r, cy - r * 1.1, r * 2, r * 2, r * 0.5); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#1FA5A0'; roundRect(ctx, cx - r * 1.25, cy + r * 0.55, r * 2.5, r * 0.9, r * 0.3); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#0E1B22'; roundRect(ctx, cx - r * 0.72, cy - r * 0.7, r * 1.44, r * 0.95, r * 0.3); ctx.fill();
  const blink = Math.sin(t * 0.7) > 0.97 ? 0.15 : 1;
  ctx.fillStyle = '#4FE3F7'; ctx.beginPath(); ctx.ellipse(cx - r * 0.3, cy - r * 0.25, r * 0.16, r * 0.2 * blink, 0, 0, Math.PI * 2); ctx.ellipse(cx + r * 0.3, cy - r * 0.25, r * 0.16, r * 0.2 * blink, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#4FE3F7'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy - r * 0.05, r * 0.25, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  ctx.fillStyle = '#EE7A2B'; ctx.beginPath(); ctx.arc(cx, cy - r * 1.2, r * 0.12, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#2A2E34'; ctx.beginPath(); ctx.moveTo(cx, cy - r * 1.1); ctx.lineTo(cx, cy - r * 1.3); ctx.stroke();
}
