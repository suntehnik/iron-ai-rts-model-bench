import { HH, HW, ZS, shade, TEAM_COLORS, CREAM, STEEL, DARK, YELLOW, OUTLINE } from './iso';
import type { Design } from '../sim/parts';
import type { BuildingType } from '../sim/buildings';

type V2 = [number, number];

/** Draws 3D primitives in local iso coordinates onto a 2D context. */
export class Painter {
  constructor(
    public ctx: CanvasRenderingContext2D,
    public ox: number,
    public oy: number,
    public s: number,
  ) {}
  P(x: number, y: number, z = 0): V2 {
    return [this.ox + (x + y) * HW * this.s, this.oy + ((y - x) * HH - z * ZS) * this.s];
  }
  poly(pts: V2[], fill: string, stroke: string | null = OUTLINE, lw = 1) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = lw * this.s;
      c.lineJoin = 'round';
      c.stroke();
    }
  }
  /** Convex prism from ground polygon (local x,y) between z0 and z1. */
  prism(pts: V2[], z0: number, z1: number, color: string, top?: string, outline: string | null = OUTLINE) {
    let cx = 0,
      cy = 0;
    for (const p of pts) {
      cx += p[0];
      cy += p[1];
    }
    cx /= pts.length;
    cy /= pts.length;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i],
        b = pts[(i + 1) % n];
      let nx = b[1] - a[1],
        ny = -(b[0] - a[0]);
      const mx = (a[0] + b[0]) / 2 - cx,
        my = (a[1] + b[1]) / 2 - cy;
      if (nx * mx + ny * my < 0) {
        nx = -nx;
        ny = -ny;
      }
      const l = Math.hypot(nx, ny) || 1;
      nx /= l;
      ny /= l;
      if (ny - nx <= 0.02) continue; // faces away from camera
      const f = 0.78 - 0.2 * ((nx + ny) / Math.SQRT2);
      this.poly([this.P(a[0], a[1], z0), this.P(b[0], b[1], z0), this.P(b[0], b[1], z1), this.P(a[0], a[1], z1)], shade(color, f), outline);
    }
    this.poly(
      pts.map((p) => this.P(p[0], p[1], z1)),
      top ?? shade(color, 1.12),
      outline,
    );
  }
  box(x: number, y: number, w: number, d: number, z0: number, h: number, color: string, top?: string, outline: string | null = OUTLINE) {
    this.prism(
      [
        [x, y],
        [x + w, y],
        [x + w, y + d],
        [x, y + d],
      ],
      z0,
      z0 + h,
      color,
      top,
      outline,
    );
  }
  /** rectangle painted on the visible west (x = x0) face of a box */
  faceW(x0: number, y0: number, y1: number, z0: number, z1: number, color: string, stroke: string | null = null) {
    this.poly([this.P(x0, y0, z0), this.P(x0, y1, z0), this.P(x0, y1, z1), this.P(x0, y0, z1)], color, stroke);
  }
  /** rectangle painted on the visible south (y = y0) face */
  faceS(y0: number, x0: number, x1: number, z0: number, z1: number, color: string, stroke: string | null = null) {
    this.poly([this.P(x0, y0, z0), this.P(x1, y0, z0), this.P(x1, y0, z1), this.P(x0, y0, z1)], color, stroke);
  }
  ellipse(x: number, y: number, z: number, r: number, fill: string, stroke: string | null = OUTLINE) {
    const [sx, sy] = this.P(x, y, z);
    const c = this.ctx;
    c.beginPath();
    c.ellipse(sx, sy, r * HW * Math.SQRT2 * this.s, r * HH * Math.SQRT2 * this.s, 0, 0, Math.PI * 2);
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = this.s;
      c.stroke();
    }
  }
  cyl(x: number, y: number, r: number, z0: number, h: number, color: string, top?: string) {
    const c = this.ctx;
    const [sx, sy0] = this.P(x, y, z0);
    const [, sy1] = this.P(x, y, z0 + h);
    const rx = r * HW * Math.SQRT2 * this.s,
      ry = r * HH * Math.SQRT2 * this.s;
    const g = c.createLinearGradient(sx - rx, 0, sx + rx, 0);
    g.addColorStop(0, shade(color, 1.1));
    g.addColorStop(0.45, shade(color, 0.95));
    g.addColorStop(1, shade(color, 0.6));
    c.beginPath();
    c.moveTo(sx - rx, sy1);
    c.lineTo(sx - rx, sy0);
    c.ellipse(sx, sy0, rx, ry, 0, Math.PI, 0, true);
    c.lineTo(sx + rx, sy1);
    c.closePath();
    c.fillStyle = g;
    c.fill();
    c.strokeStyle = OUTLINE;
    c.lineWidth = this.s;
    c.stroke();
    c.beginPath();
    c.ellipse(sx, sy1, rx, ry, 0, 0, Math.PI * 2);
    c.fillStyle = top ?? shade(color, 1.15);
    c.fill();
    c.stroke();
  }
  line(a: V2, b: V2, color: string, w: number, cap: CanvasLineCap = 'round') {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(a[0], a[1]);
    c.lineTo(b[0], b[1]);
    c.strokeStyle = color;
    c.lineWidth = w * this.s;
    c.lineCap = cap;
    c.stroke();
  }
  glow(x: number, y: number, z: number, r: number, color: string) {
    const [sx, sy] = this.P(x, y, z);
    const c = this.ctx;
    const g = c.createRadialGradient(sx, sy, 0, sx, sy, r * this.s);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(sx, sy, r * this.s, 0, Math.PI * 2);
    c.fill();
  }
}

function rot(pts: V2[], a: number, dx = 0, dy = 0): V2[] {
  const c = Math.cos(a),
    s = Math.sin(a);
  return pts.map(([x, y]) => [dx + x * c - y * s, dy + x * s + y * c]);
}
function rect(x0: number, y0: number, x1: number, y1: number): V2[] {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}

export const CHASSIS_DIM = {
  light: { L: 0.95, W: 0.72, z0: 0.2, h: 0.3, tl: 0.5, tw: 0.46, th: 0.3 },
  medium: { L: 1.25, W: 0.95, z0: 0.22, h: 0.36, tl: 0.64, tw: 0.56, th: 0.3 },
  heavy: { L: 1.62, W: 1.22, z0: 0.25, h: 0.42, tl: 0.82, tw: 0.7, th: 0.36 },
};

export const SPRITE_SCALE = 2;
/** cartoon exaggeration of robots relative to their physical footprint */
export const ROBOT_VIS = 1.45;
const ROBOT_CANVAS = 190; // logical px (x2 scale)

const spriteCache = new Map<string, HTMLCanvasElement>();
function mk(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Hull (drive, body, armor, modules) for a design at hull angle bucket. Anchor = canvas centre. */
export function hullSprite(d: Design, team: number, bucket: number, buckets = 16): HTMLCanvasElement {
  const key = `h|${d.chassis}|${d.armor}|${d.drive}|${d.modules.join('+')}|${team}|${bucket}`;
  const c0 = spriteCache.get(key);
  if (c0) return c0;
  const size = ROBOT_CANVAS * SPRITE_SCALE;
  const [cv, ctx] = mk(size, size);
  const p = new Painter(ctx, size / 2, size / 2 + 10 * SPRITE_SCALE, SPRITE_SCALE * ROBOT_VIS);
  drawHull(p, d, team, (bucket / buckets) * Math.PI * 2);
  spriteCache.set(key, cv);
  return cv;
}

export function turretSprite(d: Design, team: number, bucket: number, buckets = 32): HTMLCanvasElement {
  const key = `t|${d.chassis}|${d.weapon}|${team}|${bucket}`;
  const c0 = spriteCache.get(key);
  if (c0) return c0;
  const size = ROBOT_CANVAS * SPRITE_SCALE;
  const [cv, ctx] = mk(size, size);
  const p = new Painter(ctx, size / 2, size / 2 + 10 * SPRITE_SCALE, SPRITE_SCALE * ROBOT_VIS);
  drawTurret(p, d, team, (bucket / buckets) * Math.PI * 2);
  spriteCache.set(key, cv);
  return cv;
}
export const ROBOT_ANCHOR = { x: (ROBOT_CANVAS * SPRITE_SCALE) / 2, y: (ROBOT_CANVAS * SPRITE_SCALE) / 2 + 10 * SPRITE_SCALE };

export function drawHull(p: Painter, d: Design, team: number, a: number) {
  const tc = TEAM_COLORS[team];
  const D = CHASSIS_DIM[d.chassis];
  const { L, W, z0, h } = D;
  // shadow
  p.ctx.save();
  p.ctx.globalAlpha = 0.28;
  p.ellipse(0, 0, 0, Math.max(L, W) * 0.62, '#3a2a10', null);
  p.ctx.restore();
  // parts on the far side are drawn before the hull, near-side parts after it
  const nearSide = (side: number) => side * (Math.cos(a) + Math.sin(a)) > 0;
  const sideParts = (side: number) => {
    if (d.drive === 'tracks') {
      const y0 = side * (W / 2 - 0.02);
      const tr = rot(rect(-L * 0.54, y0 - 0.14, L * 0.54, y0 + 0.14), a);
      p.prism(tr, 0, z0 + 0.1, '#3d434f', '#5d6472');
      for (let i = -4; i <= 4; i++) {
        const x = (i / 4.5) * L * 0.5;
        const q = rot(
          [
            [x, y0 - 0.14],
            [x, y0 + 0.14],
          ],
          a,
        );
        p.line(p.P(q[0][0], q[0][1], z0 + 0.1), p.P(q[1][0], q[1][1], z0 + 0.1), '#2a2f38', 0.8);
      }
      // road wheels on the outer face
      for (let i = -2; i <= 2; i++) {
        const c = rot([[(i / 2.6) * L * 0.45, y0 + side * 0.145]], a)[0];
        p.ellipse(c[0], c[1], 0.12, 0.06, '#7b8494', null);
      }
    } else {
      const wx = [-L * 0.33, L * 0.33];
      if (d.chassis === 'heavy') wx.splice(1, 0, 0);
      for (const x of wx) {
        const y0 = side * (W / 2 + 0.02);
        const wr = rot(rect(x - 0.17, y0 - 0.09, x + 0.17, y0 + 0.09), a);
        p.prism(wr, 0.02, 0.34, '#33373f', '#5a606b');
        const hub = rot([[x, y0 + side * 0.09]], a)[0];
        p.ellipse(hub[0], hub[1], 0.18, 0.05, YELLOW, null);
      }
    }
    if (d.armor === 'light' || d.armor === 'heavy') {
      const th = d.armor === 'heavy' ? 0.1 : 0.05;
      const y0 = side * (W / 2 + th / 2 + 0.01);
      p.prism(rot(rect(-L * 0.4, y0 - th / 2, L * 0.36, y0 + th / 2), a), z0 + 0.04, z0 + h * (d.armor === 'heavy' ? 0.95 : 0.7), CREAM);
    } else if (d.armor === 'reactive') {
      for (let i = 0; i < 4; i++) {
        const x = -L * 0.38 + i * L * 0.22;
        const y0 = side * (W / 2 + 0.05);
        p.prism(rot(rect(x, y0 - 0.05, x + L * 0.18, y0 + 0.05), a), z0 + 0.05, z0 + h * 0.85, i % 2 ? '#d9c27a' : '#c9b26a');
      }
    }
  };
  for (const side of [-1, 1]) if (!nearSide(side)) sideParts(side);
  // hull: chamfered body
  const body: V2[] = [
    [-L / 2, -W / 2 + 0.08],
    [-L / 2 + 0.08, -W / 2],
    [L / 2 - 0.16, -W / 2],
    [L / 2, -W / 2 + 0.14],
    [L / 2, W / 2 - 0.14],
    [L / 2 - 0.16, W / 2],
    [-L / 2 + 0.08, W / 2],
    [-L / 2, W / 2 - 0.08],
  ];
  p.prism(rot(body, a), z0, z0 + h, tc.main, shade(tc.main, 1.18));
  // cream top panel + yellow trim line
  p.prism(rot(rect(-L * 0.36, -W * 0.3, L * 0.2, W * 0.3), a), z0 + h, z0 + h + 0.02, CREAM, CREAM);
  if (d.armor === 'heavy') {
    // thick front glacis plate
    const fp: V2[] = [
      [L / 2 - 0.02, -W / 2 + 0.04],
      [L / 2 + 0.16, -W / 2 + 0.12],
      [L / 2 + 0.16, W / 2 - 0.12],
      [L / 2 - 0.02, W / 2 - 0.04],
    ];
    p.prism(rot(fp, a), z0, z0 + h * 0.95, CREAM, shade(CREAM, 1.05));
    for (const yy of [-W * 0.3, 0, W * 0.3]) {
      const r = rot([[L / 2 + 0.17, yy]], a)[0];
      p.ellipse(r[0], r[1], z0 + h * 0.5, 0.025, '#8b8370', null);
    }
  }
  // headlights
  for (const yy of [-W * 0.28, W * 0.28]) {
    const r = rot([[L / 2 + 0.01, yy]], a)[0];
    if (Math.cos(a) * -1 + Math.sin(a) > -0.2) p.glow(r[0], r[1], z0 + h * 0.55, 3, tc.glow);
  }
  for (const side of [-1, 1]) if (nearSide(side)) sideParts(side);
  // yellow hazard stripe at rear
  p.prism(rot(rect(-L / 2 - 0.02, -W * 0.3, -L / 2 + 0.04, W * 0.3), a), z0 + h * 0.3, z0 + h * 0.6, YELLOW, YELLOW);
  // modules at rear
  const top = z0 + h;
  d.modules.forEach((m, i) => {
    const mx = -L * 0.32,
      my = (i === 0 ? -1 : 1) * W * 0.22;
    const c = rot([[mx, my]], a)[0];
    if (m === 'radar') {
      p.line(p.P(c[0], c[1], top), p.P(c[0], c[1], top + 0.35), '#555', 1.2);
      p.ellipse(c[0], c[1], top + 0.38, 0.14, '#d8dde3');
      p.glow(c[0], c[1], top + 0.4, 3, tc.glow);
    } else if (m === 'cooler') {
      p.prism(rot(rect(mx - 0.1, my - 0.12, mx + 0.1, my + 0.12), a), top, top + 0.12, '#8fa0ad');
      for (let k = -1; k <= 1; k++) {
        const q = rot(
          [
            [mx - 0.09, my + k * 0.07],
            [mx + 0.09, my + k * 0.07],
          ],
          a,
        );
        p.line(p.P(q[0][0], q[0][1], top + 0.12), p.P(q[1][0], q[1][1], top + 0.12), '#4d5a66', 0.8);
      }
    } else if (m === 'battery') {
      p.prism(rot(rect(mx - 0.09, my - 0.1, mx + 0.09, my + 0.1), a), top, top + 0.16, YELLOW);
    }
  });
}

export function turretHeight(d: Design) {
  const D = CHASSIS_DIM[d.chassis];
  return D.z0 + D.h;
}

export function drawTurret(p: Painter, d: Design, team: number, a: number) {
  const tc = TEAM_COLORS[team];
  const D = CHASSIS_DIM[d.chassis];
  const z = D.z0 + D.h;
  let tl = D.tl,
    tw = D.tw;
  const th = D.th;
  if (d.weapon === 'longcannon' || d.weapon === 'railgun') {
    tl *= 1.12;
    tw *= 1.05;
  }
  const back = -tl * 0.45;
  const tp: V2[] = [
    [back, -tw / 2 + 0.06],
    [back + 0.06, -tw / 2],
    [tl * 0.4, -tw / 2],
    [tl * 0.55, -tw / 4],
    [tl * 0.55, tw / 4],
    [tl * 0.4, tw / 2],
    [back + 0.06, tw / 2],
    [back, tw / 2 - 0.06],
  ];
  // barrel first if pointing "away" from camera (so turret overlaps it)
  const barrelBehind = Math.sin(a) - Math.cos(a) < 0; // direction ny - nx < 0 => away
  const drawBarrel = () => drawWeapon(p, d, team, a, tl * 0.5, z + th * 0.55);
  if (barrelBehind) drawBarrel();
  p.prism(rot(tp, a), z, z + th, tc.main, shade(tc.main, 1.2));
  // visor / eye
  const e = rot([[tl * 0.5, 0]], a)[0];
  const e1 = rot([[tl * 0.5, -tw * 0.2]], a)[0];
  const e2 = rot([[tl * 0.5, tw * 0.2]], a)[0];
  if (Math.cos(a) * -1 + Math.sin(a) > -0.3) {
    p.line(p.P(e1[0], e1[1], z + th * 0.62), p.P(e2[0], e2[1], z + th * 0.62), DARK, 3.2);
    p.line(p.P(e1[0], e1[1], z + th * 0.62), p.P(e2[0], e2[1], z + th * 0.62), tc.glow, 1.6);
  }
  void e;
  // hatch
  p.ellipse(...(rot([[-tl * 0.1, 0]], a)[0] as [number, number]), z + th + 0.005, tw * 0.22, CREAM);
  if (!barrelBehind) drawBarrel();
}

function drawWeapon(p: Painter, d: Design, team: number, a: number, x0: number, z: number) {
  const tc = TEAM_COLORS[team];
  const at = (x: number, y: number, zz: number) => {
    const r = rot([[x, y]], a)[0];
    return p.P(r[0], r[1], zz);
  };
  const barrel = (len: number, w: number, y = 0, rise = 0, color = '#4a515e') => {
    const b = at(x0, y, z),
      e = at(x0 + len, y, z + rise);
    p.line(b, e, OUTLINE, w + 1.6, 'butt');
    p.line(b, e, color, w, 'butt');
    p.line(b, e, 'rgba(255,255,255,0.25)', w * 0.3, 'butt');
    return e;
  };
  switch (d.weapon) {
    case 'mg':
      barrel(0.42, 1.6, -0.06);
      barrel(0.42, 1.6, 0.06);
      break;
    case 'laser': {
      barrel(0.4, 3.2, 0, 0, '#d9dde2');
      const e = at(x0 + 0.45, 0, z);
      p.ctx.fillStyle = tc.glow;
      p.ctx.beginPath();
      p.ctx.arc(e[0], e[1], 2.4 * p.s, 0, Math.PI * 2);
      p.ctx.fill();
      break;
    }
    case 'cannon': {
      const e = barrel(0.72, 3.4);
      p.ctx.fillStyle = DARK;
      p.ctx.fillRect(e[0] - 2.4 * p.s, e[1] - 2.4 * p.s, 4.8 * p.s, 4.8 * p.s);
      break;
    }
    case 'longcannon': {
      barrel(1.3, 3.8);
      const e = at(x0 + 1.3, 0, z);
      p.ctx.fillStyle = DARK;
      p.ctx.fillRect(e[0] - 3 * p.s, e[1] - 3 * p.s, 6 * p.s, 6 * p.s);
      const m = at(x0 + 0.5, 0, z);
      p.ctx.fillStyle = CREAM;
      p.ctx.fillRect(m[0] - 2.2 * p.s, m[1] - 2.2 * p.s, 4.4 * p.s, 4.4 * p.s);
      break;
    }
    case 'howitzer':
      barrel(0.55, 6, 0, 0.45, '#454c58');
      break;
    case 'plasma': {
      barrel(0.35, 3.4, 0, 0, '#6d5aa8');
      const e = at(x0 + 0.42, 0, z);
      const g = p.ctx.createRadialGradient(e[0], e[1], 0, e[0], e[1], 5 * p.s);
      g.addColorStop(0, '#f4d8ff');
      g.addColorStop(1, 'rgba(160,80,255,0)');
      p.ctx.fillStyle = g;
      p.ctx.beginPath();
      p.ctx.arc(e[0], e[1], 5 * p.s, 0, Math.PI * 2);
      p.ctx.fill();
      break;
    }
    case 'railgun':
      barrel(1.2, 1.8, -0.08, 0, '#9aa6b5');
      barrel(1.2, 1.8, 0.08, 0, '#9aa6b5');
      p.line(at(x0 + 0.1, 0, z), at(x0 + 1.1, 0, z), tc.glow, 1);
      break;
  }
}

/** Full robot (hull+turret) drawn directly (used for the large designer preview). */
export function drawRobotPreview(ctx: CanvasRenderingContext2D, d: Design, team: number, w: number, h: number, angle = -0.35) {
  ctx.clearRect(0, 0, w, h);
  const D = CHASSIS_DIM[d.chassis];
  const sc = (Math.min(w, h) / 44) * (1.25 / Math.max(1.0, D.L * 0.8));
  const p = new Painter(ctx, w / 2, h * 0.66, sc);
  drawHull(p, d, team, angle);
  drawTurret(p, d, team, angle);
}

// ------------------------------------------------------------------ workers

export function drawWorker(p: Painter, team: number, a: number, carry: number, kind: 'metal' | 'crystal', bob: number) {
  const tc = TEAM_COLORS[team];
  p.ctx.save();
  p.ctx.globalAlpha = 0.25;
  p.ellipse(0, 0, 0, 0.42, '#3a2a10', null);
  p.ctx.restore();
  for (const [x, y] of [
    [-0.2, -0.22],
    [0.2, -0.22],
    [-0.2, 0.22],
    [0.2, 0.22],
  ] as V2[]) {
    const r = rot([[x, y]], a)[0];
    p.ellipse(r[0], r[1], 0.08, 0.09, '#2b2f37');
  }
  p.prism(rot(rect(-0.3, -0.22, 0.3, 0.22), a), 0.1, 0.3, CREAM);
  // cargo bin
  p.prism(rot(rect(-0.28, -0.2, 0.04, 0.2), a), 0.3, 0.48, YELLOW);
  if (carry > 0) {
    const c = rot([[-0.12, 0]], a)[0];
    for (let i = 0; i < 3; i++) {
      const o = rot([[-0.18 + i * 0.08, (i - 1) * 0.07]], a)[0];
      p.ellipse(o[0], o[1], 0.52, 0.07, kind === 'crystal' ? '#8fe9ff' : '#8a93a6');
    }
    void c;
  }
  // head
  const hpos = rot([[0.16, 0]], a)[0];
  p.prism(rot(rect(0.04, -0.15, 0.3, 0.15), a), 0.3, 0.56 + bob * 0.02, tc.main);
  const eye = rot([[0.31, 0]], a)[0];
  p.ellipse(eye[0], eye[1], 0.46, 0.05, tc.glow, null);
  void hpos;
}

// ------------------------------------------------------------------ environment

export function drawTree(p: Painter, variant: number) {
  const greens = [
    ['#4f8a3c', '#3c6e2e', '#6aa64b'],
    ['#3f7f4a', '#2f6239', '#5c9e5e'],
    ['#5a8f3a', '#466f2c', '#78ad4e'],
    ['#2f6e50', '#245740', '#4b8f69'],
  ][variant % 4];
  p.ctx.save();
  p.ctx.globalAlpha = 0.25;
  p.ellipse(0.1, 0.1, 0, 0.5, '#2a2010', null);
  p.ctx.restore();
  p.cyl(0, 0, 0.08, 0, 0.45, '#6e4a2c');
  const layers = variant % 2 === 0 ? 3 : 2;
  for (let i = 0; i < layers; i++) {
    const r = 0.48 - i * 0.12;
    const z = 0.45 + i * 0.32;
    const [sx, sy] = p.P(0, 0, z);
    const c = p.ctx;
    c.beginPath();
    if (variant % 2 === 0) {
      // conifer tier
      c.moveTo(sx - r * HW * 1.6 * p.s, sy);
      c.lineTo(sx, sy - (0.62 * ZS + 4) * p.s);
      c.lineTo(sx + r * HW * 1.6 * p.s, sy);
      c.quadraticCurveTo(sx, sy + r * HH * 1.4 * p.s, sx - r * HW * 1.6 * p.s, sy);
    } else {
      c.ellipse(sx, sy - 6 * p.s, r * HW * 1.7 * p.s, r * HW * 1.35 * p.s, 0, 0, Math.PI * 2);
    }
    c.fillStyle = greens[i === 0 ? 1 : 0];
    c.fill();
    c.strokeStyle = 'rgba(25,40,20,0.8)';
    c.lineWidth = p.s;
    c.stroke();
    // highlight
    c.beginPath();
    c.ellipse(sx - r * HW * 0.5 * p.s, sy - (variant % 2 === 0 ? 12 : 10) * p.s, r * HW * 0.5 * p.s, r * HW * 0.3 * p.s, -0.4, 0, Math.PI * 2);
    c.fillStyle = greens[2];
    c.fill();
  }
}

export function drawRock(p: Painter, variant: number) {
  const base = ['#a29d95', '#aca69c', '#96918a'][variant % 3];
  const low = ['#8a857e', '#938d84', '#7f7b75'][variant % 3];
  p.ctx.save();
  p.ctx.globalAlpha = 0.22;
  p.ellipse(0.08, 0.08, 0, 0.6, '#2a2010', null);
  p.ctx.restore();
  const boulder = (cx: number, cy: number, s: number, hgt: number, seed: number) => {
    const pts: V2[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + seed;
      const r = s * (0.78 + 0.28 * Math.sin(i * 2.7 + seed * 3));
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    p.prism(pts, 0, hgt * 0.55, low, shade(base, 1.08), 'rgba(70,62,52,0.55)');
    // rounded cap: smaller, lighter top
    const cap: V2[] = pts.map(([x, y]) => [cx + (x - cx) * 0.72, cy + (y - cy) * 0.72]);
    p.prism(cap, hgt * 0.55, hgt, base, shade(base, 1.28), 'rgba(70,62,52,0.45)');
    const hl = p.P(cx - s * 0.2, cy - s * 0.1, hgt + 0.01);
    p.ctx.fillStyle = 'rgba(255,255,255,0.35)';
    p.ctx.beginPath();
    p.ctx.ellipse(hl[0], hl[1], s * 6 * p.s, s * 3 * p.s, -0.3, 0, Math.PI * 2);
    p.ctx.fill();
  };
  boulder(-0.12, 0.05, 0.42 + (variant % 2) * 0.06, 0.5 + (variant % 3) * 0.1, variant);
  boulder(0.3, -0.28, 0.22, 0.3, variant + 2);
  if (variant !== 1) boulder(-0.3, -0.35, 0.16, 0.22, variant + 5);
}

export function drawDeposit(p: Painter, kind: 'metal' | 'crystal', frac: number, seed: number) {
  const n = Math.max(2, Math.round(3 + frac * 5));
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996 + seed;
    const r = 0.25 + (i % 3) * 0.32;
    const x = Math.cos(a) * r,
      y = Math.sin(a) * r;
    if (kind === 'metal') {
      const s = 0.22 + ((i * 7) % 3) * 0.06;
      const pts: V2[] = [];
      for (let k = 0; k < 5; k++) {
        const b = (k / 5) * Math.PI * 2 + i;
        pts.push([x + Math.cos(b) * s, y + Math.sin(b) * s]);
      }
      p.prism(pts, 0, s * 1.2, i % 2 ? '#7d8799' : '#9aa3b4', '#c4cad6');
    } else {
      const h = 0.4 + (i % 3) * 0.2;
      const s = 0.12;
      p.prism(
        [
          [x - s, y],
          [x, y - s],
          [x + s, y],
          [x, y + s],
        ],
        0,
        h,
        i % 2 ? '#5fd8f0' : '#a06ef0',
        i % 2 ? '#c8f6ff' : '#e0c8ff',
      );
    }
  }
  if (kind === 'crystal') p.glow(0, 0, 0.3, 18, 'rgba(120,220,255,0.35)');
}

// ------------------------------------------------------------------ buildings

const BUILD_CANVAS = 260;
export const BUILDING_ANCHOR = { x: (BUILD_CANVAS * SPRITE_SCALE) / 2, y: (BUILD_CANVAS * SPRITE_SCALE) * 0.68 };

export function buildingSprite(type: BuildingType, team: number, size: number): HTMLCanvasElement {
  const key = `b|${type}|${team}`;
  const c0 = spriteCache.get(key);
  if (c0) return c0;
  const W = BUILD_CANVAS * SPRITE_SCALE;
  const [cv, ctx] = mk(W, W);
  const p = new Painter(ctx, BUILDING_ANCHOR.x, BUILDING_ANCHOR.y, SPRITE_SCALE);
  drawBuilding(p, type, team, size);
  spriteCache.set(key, cv);
  return cv;
}

function hazard(p: Painter, y0: number, x0: number, x1: number, z0: number, z1: number) {
  const n = Math.max(2, Math.round((x1 - x0) / 0.35));
  for (let i = 0; i < n; i++) {
    const a = x0 + ((x1 - x0) * i) / n,
      b = x0 + ((x1 - x0) * (i + 1)) / n;
    p.faceS(y0, a, b, z0, z1, i % 2 ? DARK : YELLOW);
  }
}

function flag(p: Painter, x: number, y: number, z: number, team: number, h = 1.6) {
  const tc = TEAM_COLORS[team];
  const b = p.P(x, y, z),
    t = p.P(x, y, z + h);
  p.line(b, t, '#3b3f48', 1.4);
  const c = p.ctx;
  const s = p.s;
  c.beginPath();
  c.moveTo(t[0], t[1] + 1 * s);
  c.lineTo(t[0] + 20 * s, t[1] + 4 * s);
  c.lineTo(t[0] + 17 * s, t[1] + 14 * s);
  c.lineTo(t[0] + 20 * s, t[1] + 24 * s);
  c.lineTo(t[0], t[1] + 21 * s);
  c.closePath();
  c.fillStyle = tc.flag;
  c.fill();
  c.strokeStyle = OUTLINE;
  c.lineWidth = s;
  c.stroke();
  // emblem
  c.fillStyle = CREAM;
  c.beginPath();
  c.moveTo(t[0] + 6 * s, t[1] + 7 * s);
  c.lineTo(t[0] + 13 * s, t[1] + 9 * s);
  c.lineTo(t[0] + 9.5 * s, t[1] + 17 * s);
  c.closePath();
  c.fill();
}

function windowsS(p: Painter, y0: number, x0: number, x1: number, z: number, n: number, color: string) {
  const w = (x1 - x0) / n;
  for (let i = 0; i < n; i++) p.faceS(y0, x0 + i * w + w * 0.2, x0 + i * w + w * 0.8, z, z + 0.16, color, OUTLINE);
}
function windowsW(p: Painter, x0: number, y0: number, y1: number, z: number, n: number, color: string) {
  const w = (y1 - y0) / n;
  for (let i = 0; i < n; i++) p.faceW(x0, y0 + i * w + w * 0.2, y0 + i * w + w * 0.8, z, z + 0.16, color, OUTLINE);
}

export function drawBuilding(p: Painter, type: BuildingType, team: number, size: number) {
  const tc = TEAM_COLORS[team];
  const h = size / 2;
  const glow = team === 0 ? '#ffd36b' : '#ffcf5a';
  // shadow
  p.ctx.save();
  p.ctx.globalAlpha = 0.22;
  p.poly([p.P(-h + 0.3, -h + 0.3), p.P(h + 0.5, -h + 0.3), p.P(h + 0.5, h + 0.5), p.P(-h + 0.3, h + 0.5)], '#3a2a10', null);
  p.ctx.restore();
  switch (type) {
    case 'hq': {
      p.box(-h, -h, size, size, 0, 0.18, STEEL, '#59606e');
      hazard(p, h, -h, h, 0.02, 0.16);
      p.box(-2.1, -2.0, 3.9, 3.8, 0.18, 1.15, tc.main, shade(tc.main, 1.2));
      p.box(-2.1, -2.0, 3.9, 3.8, 1.33, 0.08, CREAM, CREAM);
      windowsS(p, 1.8, -1.8, 1.6, 0.7, 4, glow);
      windowsW(p, -2.1, -1.8, 1.6, 0.7, 4, glow);
      // gate on south face
      p.faceS(1.8, -0.5, 0.6, 0.18, 0.75, '#2c2416', OUTLINE);
      p.faceS(1.8, -0.4, 0.5, 0.18, 0.66, glow);
      // tower
      p.box(-1.9, -1.9, 1.6, 1.6, 1.41, 1.0, CREAM, shade(CREAM, 1.05));
      p.box(-1.9, -1.9, 1.6, 1.6, 2.41, 0.12, tc.main);
      windowsS(p, -0.3, -1.8, -0.4, 1.9, 2, tc.glow);
      // dish
      p.cyl(-1.1, -1.1, 0.12, 2.53, 0.35, '#555');
      p.ellipse(-1.1, -1.1, 2.95, 0.55, '#dfe3e8');
      p.ellipse(-1.1, -1.1, 2.98, 0.2, '#b9c0c9', null);
      // side blocks
      p.box(0.4, -1.6, 1.3, 1.2, 1.41, 0.55, tc.dark, shade(tc.main, 1.1));
      p.cyl(1.2, 0.8, 0.35, 1.41, 0.6, CREAM, tc.main);
      p.glow(1.2, 0.8, 2.05, 10, tc.glow);
      flag(p, 1.6, -1.8, 1.41, team, 1.9);
      break;
    }
    case 'factory': {
      p.box(-h, -h, size, size, 0, 0.14, STEEL, '#59606e');
      p.box(-1.8, -1.7, 3.2, 3.3, 0.14, 1.15, tc.main, shade(tc.main, 1.15));
      // roof ridge
      p.box(-1.8, -1.7, 3.2, 3.3, 1.29, 0.12, CREAM, CREAM);
      p.box(-1.3, -1.2, 2.2, 2.4, 1.41, 0.32, tc.dark, shade(tc.main, 1.25));
      // hangar opening (south face)
      p.faceS(1.6, -1.3, 0.9, 0.14, 0.95, '#2c2416', OUTLINE);
      p.faceS(1.6, -1.15, 0.75, 0.14, 0.82, glow);
      hazard(p, 1.6, -1.3, 0.9, 0.95, 1.05);
      // conveyor
      p.box(-1.2, 1.6, 2.0, 0.42, 0.05, 0.18, '#4a505c', '#6b7280');
      windowsW(p, -1.8, -1.5, 1.4, 0.65, 3, glow);
      // chimneys
      p.cyl(1.0, -1.2, 0.22, 1.29, 0.8, CREAM, '#333');
      p.cyl(0.4, -1.3, 0.16, 1.29, 0.6, CREAM, '#333');
      // crane arm
      p.box(1.4, -1.6, 0.18, 0.18, 0.14, 1.9, YELLOW);
      p.line(p.P(1.5, -1.5, 2.0), p.P(0.0, 0.6, 1.7), YELLOW, 3);
      p.line(p.P(1.5, -1.5, 2.0), p.P(0.0, 0.6, 1.7), '#8a6a10', 1);
      flag(p, -1.6, -1.5, 1.41, team, 1.3);
      break;
    }
    case 'power': {
      p.box(-h, -h, size, size, 0, 0.14, STEEL, '#59606e');
      p.box(-1.3, -1.3, 2.6, 1.3, 0.14, 0.8, CREAM, shade(CREAM, 1.05));
      p.cyl(-0.6, 0.55, 0.55, 0.14, 1.2, tc.main, shade(tc.main, 1.2));
      p.cyl(-0.6, 0.55, 0.36, 1.34, 0.25, '#9ecfff', '#e3f6ff');
      p.glow(-0.6, 0.55, 1.5, 16, 'rgba(110,220,255,0.6)');
      p.cyl(0.65, 0.55, 0.4, 0.14, 0.9, tc.main, shade(tc.main, 1.2));
      // lightning sign on west face of block
      const c = p.ctx;
      const a = p.P(-1.3, -0.85, 0.65),
        b = p.P(-1.3, -0.55, 0.35);
      c.fillStyle = YELLOW;
      c.strokeStyle = OUTLINE;
      c.beginPath();
      c.moveTo(a[0] + 2 * p.s, a[1]);
      c.lineTo(b[0] - 3 * p.s, b[1] - 4 * p.s);
      c.lineTo(b[0] + 3 * p.s, b[1] - 6 * p.s);
      c.lineTo(b[0] - 1 * p.s, b[1] + 6 * p.s);
      c.lineTo(a[0] + 7 * p.s, a[1] + 9 * p.s);
      c.lineTo(a[0] + 1 * p.s, a[1] + 11 * p.s);
      c.closePath();
      c.fill();
      c.lineWidth = p.s;
      c.stroke();
      break;
    }
    case 'turret':
    case 'artillery': {
      p.box(-h, -h, size, size, 0, 0.12, STEEL, '#59606e');
      p.prism(
        [
          [-0.8, -0.4],
          [-0.4, -0.8],
          [0.4, -0.8],
          [0.8, -0.4],
          [0.8, 0.4],
          [0.4, 0.8],
          [-0.4, 0.8],
          [-0.8, 0.4],
        ],
        0.12,
        0.5,
        CREAM,
      );
      hazard(p, 0.8, -0.4, 0.4, 0.2, 0.32);
      break;
    }
    case 'dock': {
      p.box(-h, -h, size, size, 0, 0.12, STEEL, '#59606e');
      p.box(-1.2, -1.2, 2.4, 2.4, 0.12, 0.06, '#6b7280', '#7c8390');
      // green cross
      p.box(-0.15, -0.6, 0.3, 1.2, 0.18, 0.02, '#46d17a', '#46d17a', null);
      p.box(-0.6, -0.15, 1.2, 0.3, 0.18, 0.02, '#46d17a', '#46d17a', null);
      p.box(-1.4, -1.4, 0.3, 0.3, 0.12, 1.3, tc.main);
      p.box(1.1, -1.4, 0.3, 0.3, 0.12, 1.3, tc.main);
      p.box(-1.4, -1.4, 2.8, 0.3, 1.42, 0.2, YELLOW);
      p.line(p.P(0, -1.25, 1.42), p.P(0, -0.2, 0.8), '#333', 1.2);
      break;
    }
    case 'radar': {
      p.box(-h, -h, size, size, 0, 0.12, STEEL, '#59606e');
      for (const [x, y] of [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ] as V2[])
        p.line(p.P(x, y, 0.12), p.P(x * 0.3, y * 0.3, 2.0), '#4a515e', 2);
      p.box(-0.3, -0.3, 0.6, 0.6, 1.9, 0.3, tc.main);
      p.ellipse(0, 0, 2.45, 0.85, '#e5e9ee');
      p.ellipse(0, 0, 2.47, 0.3, '#bfc6cf', null);
      p.glow(0, 0, 2.6, 10, tc.glow);
      break;
    }
    case 'depot': {
      p.box(-h, -h, size, size, 0, 0.12, STEEL, '#59606e');
      p.box(-1.3, -1.3, 1.2, 1.2, 0.12, 0.6, YELLOW);
      p.box(0.1, -1.3, 1.2, 1.0, 0.12, 0.5, YELLOW);
      p.box(-1.2, 0.2, 2.4, 1.0, 0.12, 0.35, tc.main);
      drawDeposit(new Painter(p.ctx, ...p.P(0.5, 0.5, 0.47), p.s * 0.6), 'metal', 0.4, 1);
      flag(p, 1.2, -1.2, 0.12, team, 1.4);
      break;
    }
    case 'lab': {
      p.box(-h, -h, size, size, 0, 0.12, STEEL, '#59606e');
      p.box(-1.2, -1.2, 2.4, 2.4, 0.12, 0.7, CREAM);
      windowsS(p, 1.2, -1.0, 1.0, 0.35, 3, tc.glow);
      p.cyl(0, 0, 0.9, 0.82, 0.25, tc.main);
      const [sx, sy] = p.P(0, 0, 1.07);
      const c = p.ctx;
      c.beginPath();
      c.ellipse(sx, sy, 0.9 * HW * Math.SQRT2 * p.s, 0.9 * HW * 1.1 * p.s, 0, Math.PI, 0);
      c.closePath();
      const g = c.createLinearGradient(sx - 20 * p.s, sy - 20 * p.s, sx + 20 * p.s, sy);
      g.addColorStop(0, '#d6fbff');
      g.addColorStop(1, '#4fb6c9');
      c.fillStyle = g;
      c.fill();
      c.strokeStyle = OUTLINE;
      c.lineWidth = p.s;
      c.stroke();
      p.line(p.P(0, 0, 1.6), p.P(0, 0, 2.3), '#555', 1.2);
      p.glow(0, 0, 2.3, 6, tc.glow);
      break;
    }
  }
}

/** rotating gun on top of turrets (drawn each frame) */
export function drawTurretGun(p: Painter, team: number, a: number, artillery: boolean) {
  const tc = TEAM_COLORS[team];
  const z = 0.5;
  const pts = rot(
    [
      [-0.45, -0.35],
      [0.35, -0.35],
      [0.5, 0],
      [0.35, 0.35],
      [-0.45, 0.35],
    ],
    a,
  );
  const tip = rot([[artillery ? 0.9 : 1.2, 0]], a)[0];
  const base = rot([[0.3, 0]], a)[0];
  const behind = Math.sin(a) - Math.cos(a) < 0;
  const barrel = () => {
    const b = p.P(base[0], base[1], z + 0.2),
      e = p.P(tip[0], tip[1], z + (artillery ? 0.8 : 0.22));
    p.line(b, e, OUTLINE, artillery ? 8 : 5, 'butt');
    p.line(b, e, '#4a515e', artillery ? 6.4 : 3.4, 'butt');
  };
  if (behind) barrel();
  p.prism(pts, z, z + 0.36, tc.main, shade(tc.main, 1.2));
  const e1 = rot([[0.45, -0.15]], a)[0],
    e2 = rot([[0.45, 0.15]], a)[0];
  p.line(p.P(e1[0], e1[1], z + 0.22), p.P(e2[0], e2[1], z + 0.22), tc.glow, 1.4);
  if (!behind) barrel();
}

/** construction scaffold */
export function drawFrame(p: Painter, team: number, size: number, progress: number) {
  const h = size / 2;
  const tc = TEAM_COLORS[team];
  p.box(-h, -h, size, size, 0, 0.08, '#7b725f', '#9a8f78');
  const H = 0.3 + progress * 1.2;
  p.ctx.save();
  p.ctx.globalAlpha = 0.55;
  p.box(-h + 0.3, -h + 0.3, size - 0.6, size - 0.6, 0.08, H * 0.8, tc.main, shade(tc.main, 1.2));
  p.ctx.restore();
  for (const [x, y] of [
    [-h + 0.15, -h + 0.15],
    [h - 0.15, -h + 0.15],
    [h - 0.15, h - 0.15],
    [-h + 0.15, h - 0.15],
  ] as V2[])
    p.line(p.P(x, y, 0.08), p.P(x, y, 0.08 + H), YELLOW, 1.6);
  p.line(p.P(-h + 0.15, h - 0.15, 0.08 + H), p.P(h - 0.15, h - 0.15, 0.08 + H), YELLOW, 1.6);
  p.line(p.P(-h + 0.15, -h + 0.15, 0.08 + H), p.P(-h + 0.15, h - 0.15, 0.08 + H), YELLOW, 1.6);
  p.line(p.P(-h + 0.15, h - 0.15, 0.08), p.P(h - 0.15, h - 0.15, 0.08 + H), '#b08a20', 1);
}

// ------------------------------------------------------------------ agent portrait

export function drawPortrait(ctx: CanvasRenderingContext2D, w: number, h: number, talking: number, t: number) {
  ctx.clearRect(0, 0, w, h);
  const cx = w / 2,
    cy = h * 0.52;
  const s = w / 100;
  // body
  ctx.fillStyle = CREAM;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2 * s;
  roundRect(ctx, cx - 26 * s, cy + 18 * s, 52 * s, 34 * s, 10 * s);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = TEAM_COLORS[0].main;
  roundRect(ctx, cx - 16 * s, cy + 24 * s, 32 * s, 12 * s, 4 * s);
  ctx.fill();
  // raised hand
  ctx.fillStyle = CREAM;
  roundRect(ctx, cx + 26 * s, cy + 4 * s + Math.sin(t * 3) * 2 * s, 10 * s, 26 * s, 5 * s);
  ctx.fill();
  ctx.stroke();
  // head
  ctx.fillStyle = '#f3ecdc';
  roundRect(ctx, cx - 30 * s, cy - 36 * s, 60 * s, 52 * s, 16 * s);
  ctx.fill();
  ctx.stroke();
  // face screen
  ctx.fillStyle = '#16202c';
  roundRect(ctx, cx - 22 * s, cy - 26 * s, 44 * s, 32 * s, 10 * s);
  ctx.fill();
  // eyes
  const blink = Math.sin(t * 1.3) > 0.97 ? 0.2 : 1;
  ctx.fillStyle = TEAM_COLORS[0].glow;
  ctx.shadowColor = TEAM_COLORS[0].glow;
  ctx.shadowBlur = 8 * s;
  for (const ex of [-9, 9]) {
    ctx.beginPath();
    ctx.ellipse(cx + ex * s, cy - 13 * s, 5 * s, 6 * s * blink, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // mouth
  ctx.beginPath();
  const mo = 1 + talking * Math.abs(Math.sin(t * 18)) * 4;
  ctx.ellipse(cx, cy - 1 * s, 6 * s, mo * s, 0, 0, Math.PI);
  ctx.fill();
  ctx.shadowBlur = 0;
  // headset
  ctx.strokeStyle = '#2a3240';
  ctx.lineWidth = 4 * s;
  ctx.beginPath();
  ctx.arc(cx, cy - 12 * s, 34 * s, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();
  ctx.fillStyle = YELLOW;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2 * s;
  for (const ex of [-33, 33]) {
    roundRect(ctx, cx + ex * s - 6 * s, cy - 22 * s, 12 * s, 20 * s, 5 * s);
    ctx.fill();
    ctx.stroke();
  }
  ctx.strokeStyle = '#2a3240';
  ctx.lineWidth = 2 * s;
  ctx.beginPath();
  ctx.moveTo(cx - 33 * s, cy - 4 * s);
  ctx.quadraticCurveTo(cx - 30 * s, cy + 10 * s, cx - 14 * s, cy + 8 * s);
  ctx.stroke();
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** small part icons for designer slots */
export function drawSlotIcon(ctx: CanvasRenderingContext2D, slot: 'chassis' | 'armor' | 'weapon' | 'drive', w: number, h: number) {
  ctx.clearRect(0, 0, w, h);
  const p = new Painter(ctx, w / 2, h * 0.62, w / 52);
  if (slot === 'armor') {
    p.prism(
      [
        [-0.5, -0.35],
        [0.5, -0.35],
        [0.65, 0.35],
        [-0.65, 0.35],
      ],
      0,
      0.35,
      '#c9ced6',
    );
  } else if (slot === 'weapon') {
    p.line(p.P(-0.6, 0.3, 0.3), p.P(0.7, -0.4, 0.3), OUTLINE, 6);
    p.line(p.P(-0.6, 0.3, 0.3), p.P(0.7, -0.4, 0.3), '#c9ced6', 4);
    p.box(-0.7, 0.1, 0.5, 0.4, 0, 0.35, '#9aa3b4');
  } else if (slot === 'drive') {
    p.cyl(0, 0, 0.5, 0, 0.35, '#9aa3b4', '#c9ced6');
    p.cyl(0, 0, 0.22, 0.35, 0.05, '#5a6270');
  } else {
    p.box(-0.6, -0.45, 1.2, 0.9, 0, 0.3, '#9aa3b4', '#c9ced6');
    p.box(-0.3, -0.25, 0.6, 0.5, 0.3, 0.25, '#c9ced6');
  }
}
