// A tiny software 3D renderer for flat-shaded, outlined toy-like models.
// Model space: +x forward, +y right-hand side, +z up; one unit = one map cell.
import { COS, K, SIN, VIEW, ZK } from './iso.ts';

export type V3 = [number, number, number];

export interface Face {
  pts: V3[];
  color: string;
  /** draw unshaded (screens, lamps) */
  glow?: boolean;
}

export interface Prim {
  faces: Face[];
  /** higher layers are always drawn over lower ones */
  layer: number;
  sphere?: { c: V3; r: number; color: string; glow?: boolean };
}

export type Model = Prim[];

const LIGHT = norm([-0.5, 0.18, 0.85]);

function norm(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function centroid(pts: V3[]): V3 {
  const c: V3 = [0, 0, 0];
  for (const p of pts) {
    c[0] += p[0];
    c[1] += p[1];
    c[2] += p[2];
  }
  return [c[0] / pts.length, c[1] / pts.length, c[2] / pts.length];
}

/** A convex solid between two polygons with the same number of corners. */
export function hull(bottom: V3[], top: V3[], color: string, layer = 0, topColor?: string): Prim {
  const n = bottom.length;
  const faces: Face[] = [
    { pts: top, color: topColor ?? color },
    { pts: [...bottom].reverse(), color },
  ];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push({ pts: [bottom[i], bottom[j], top[j], top[i]], color });
  }
  return { faces, layer };
}

export interface BoxOpts {
  layer?: number;
  top?: string;
  /** shrink of the top face on each axis, 1 = straight */
  taper?: number;
  taperY?: number;
  /** shift of the top face along x, for slanted plates */
  lean?: number;
  /** corner bevel */
  bevel?: number;
  rot?: number;
}

function outline(sx: number, sy: number, bevel: number): [number, number][] {
  const x = sx / 2;
  const y = sy / 2;
  if (!bevel) return [[x, -y], [x, y], [-x, y], [-x, -y]];
  const b = Math.min(bevel, x * 0.9, y * 0.9);
  return [[x, -y + b], [x, y - b], [x - b, y], [-x + b, y], [-x, y - b], [-x, -y + b], [-x + b, -y], [x - b, -y]];
}

export function box(cx: number, cy: number, z: number, sx: number, sy: number, h: number, color: string, o: BoxOpts = {}): Prim {
  const t = o.taper ?? 1;
  const ty = o.taperY ?? t;
  const c = Math.cos(o.rot ?? 0);
  const s = Math.sin(o.rot ?? 0);
  const place = (px: number, py: number, pz: number, lean: number): V3 => [cx + px * c - py * s + lean, cy + px * s + py * c, pz];
  const pts = outline(sx, sy, o.bevel ?? 0);
  return hull(
    pts.map(([px, py]) => place(px, py, z, 0)),
    pts.map(([px, py]) => place(px * t, py * ty, z + h, o.lean ?? 0)),
    color, o.layer ?? 0, o.top,
  );
}

export function cylinder(cx: number, cy: number, z: number, r: number, h: number, color: string, o: { layer?: number; n?: number; top?: string; r2?: number } = {}): Prim {
  const n = o.n ?? 10;
  const r2 = o.r2 ?? r;
  const ring = (rr: number, pz: number): V3[] =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 + 0.3;
      return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, pz] as V3;
    });
  return hull(ring(r, z), ring(r2, z + h), color, o.layer ?? 0, o.top);
}

/** Cylinder lying between two points (barrels, wheels, pipes). */
export function rod(a: V3, b: V3, r: number, color: string, o: { layer?: number; n?: number; r2?: number; cap?: string } = {}): Prim {
  const n = o.n ?? 8;
  const dir = norm(sub(b, a));
  const side = norm(Math.abs(dir[2]) > 0.9 ? cross(dir, [1, 0, 0]) : cross(dir, [0, 0, 1]));
  const up = cross(side, dir);
  const ring = (c: V3, rr: number): V3[] =>
    Array.from({ length: n }, (_, i) => {
      const t = (i / n) * Math.PI * 2;
      const u = Math.cos(t) * rr;
      const v = Math.sin(t) * rr;
      return [c[0] + side[0] * u + up[0] * v, c[1] + side[1] * u + up[1] * v, c[2] + side[2] * u + up[2] * v] as V3;
    });
  return hull(ring(a, r), ring(b, o.r2 ?? r), color, o.layer ?? 0, o.cap);
}

export function ball(c: V3, r: number, color: string, layer = 0, glow = false): Prim {
  return { faces: [], layer, sphere: { c, r, color, glow } };
}

/** A flat decal on an arbitrary quad, e.g. eyes, emblems, lamps. */
export function decal(pts: V3[], color: string, layer = 0, glow = false): Prim {
  return { faces: [{ pts, color, glow }], layer };
}

export function transform(model: Model, angle: number, offset: V3 = [0, 0, 0], scale = 1): Model {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const f = (p: V3): V3 => [
    (p[0] * c - p[1] * s) * scale + offset[0],
    (p[0] * s + p[1] * c) * scale + offset[1],
    p[2] * scale + offset[2],
  ];
  return model.map((m) => ({
    layer: m.layer,
    faces: m.faces.map((face) => ({ ...face, pts: face.pts.map(f) })),
    sphere: m.sphere && { ...m.sphere, c: f(m.sphere.c), r: m.sphere.r * scale },
  }));
}

const shadeCache = new Map<string, string>();

/** brightness factor applied to a hex colour, warm in the light and cool in shade */
export function shade(color: string, f: number): string {
  const q = Math.round(f * 40);
  const key = color + q;
  let out = shadeCache.get(key);
  if (out) return out;
  const n = parseInt(color.slice(1), 16);
  const k = q / 40;
  const ch = (v: number, warm: number) => Math.max(0, Math.min(255, Math.round(k <= 1 ? v * (k * warm + (1 - warm)) : v + (255 - v) * (k - 1) * warm)));
  out = `rgb(${ch((n >> 16) & 255, 1)},${ch((n >> 8) & 255, 0.98)},${ch(n & 255, 0.9)})`;
  shadeCache.set(key, out);
  return out;
}

export interface Sprite {
  canvas: HTMLCanvasElement;
  /** pixel position of the model origin */
  ax: number;
  ay: number;
}

const px = (p: V3, u: number): [number, number] => [
  (p[0] * COS + p[1] * SIN) * u,
  ((p[1] * COS - p[0] * SIN) * K - p[2] * ZK) * u,
];

export function drawModel(ctx: CanvasRenderingContext2D, model: Model, u: number, line = Math.max(0.6, u * 0.042)): void {
  const prims = model.map((p) => {
    let depth = 0;
    if (p.sphere) depth = dot(p.sphere.c, VIEW);
    else {
      // middle of the bounding box, stable for every orientation
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (const f of p.faces)
        for (const v of f.pts)
          for (let i = 0; i < 3; i++) {
            lo[i] = Math.min(lo[i], v[i]);
            hi[i] = Math.max(hi[i], v[i]);
          }
      depth = dot([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], VIEW);
    }
    return { p, depth };
  });
  prims.sort((a, b) => a.p.layer - b.p.layer || a.depth - b.depth);
  ctx.lineJoin = 'round';
  ctx.lineWidth = line;
  for (const { p } of prims) {
    if (p.sphere) {
      const { c, r, color, glow } = p.sphere;
      const [x, y] = px(c, u);
      const rr = r * u;
      const g = ctx.createRadialGradient(x - rr * 0.35, y - rr * 0.4, rr * 0.1, x, y, rr);
      g.addColorStop(0, shade(color, 1.45));
      g.addColorStop(0.6, color);
      g.addColorStop(1, shade(color, glow ? 0.9 : 0.6));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, rr, 0, Math.PI * 2);
      ctx.fill();
      if (!glow) {
        ctx.strokeStyle = 'rgba(38,30,28,0.85)';
        ctx.stroke();
      }
      continue;
    }
    const solid = p.faces.length > 1;
    const mid = solid ? centroid(p.faces.flatMap((f) => f.pts)) : null;
    for (const f of p.faces) {
      let n = norm(cross(sub(f.pts[1], f.pts[0]), sub(f.pts[2], f.pts[0])));
      if (mid) {
        // orient outwards regardless of the winding used by the builder
        if (dot(n, sub(centroid(f.pts), mid)) < 0) n = [-n[0], -n[1], -n[2]];
        if (dot(n, VIEW) <= 0.001) continue;
      } else if (dot(n, VIEW) < 0) n = [-n[0], -n[1], -n[2]];
      const lit = f.glow ? 1 : 0.62 + 0.5 * Math.max(0, dot(n, LIGHT));
      ctx.fillStyle = f.glow ? f.color : shade(f.color, lit);
      ctx.beginPath();
      for (let i = 0; i < f.pts.length; i++) {
        const [x, y] = px(f.pts[i], u);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      if (!f.glow) {
        ctx.strokeStyle = 'rgba(46,34,30,0.7)';
        ctx.stroke();
      }
    }
  }
}

export function renderSprite(model: Model, u: number): Sprite {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x: number, y: number, r: number) => {
    minX = Math.min(minX, x - r);
    maxX = Math.max(maxX, x + r);
    minY = Math.min(minY, y - r);
    maxY = Math.max(maxY, y + r);
  };
  for (const p of model) {
    for (const f of p.faces) for (const v of f.pts) grow(...px(v, u), 0);
    if (p.sphere) grow(...px(p.sphere.c, u), p.sphere.r * u);
  }
  if (!Number.isFinite(minX)) minX = minY = maxX = maxY = 0;
  const pad = 3;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(maxX - minX) + pad * 2;
  canvas.height = Math.ceil(maxY - minY) + pad * 2;
  const ctx = canvas.getContext('2d')!;
  const ax = Math.round(pad - minX);
  const ay = Math.round(pad - minY);
  ctx.translate(ax, ay);
  drawModel(ctx, model, u);
  return { canvas, ax, ay };
}
