/** Мини-библиотека процедурной геометрии. Оси модели: x — вперёд, y — вправо (к зрителю при курсе на восток), z — вверх. */
export type V3 = [number, number, number];
export type Rgb = [number, number, number];
export const M_PLAIN = 0, M_PANEL = 1, M_GLOW = 2, M_HAZARD = 3, M_GRILL = 4, M_ROCK = 5, M_TREAD = 6, M_GLASS = 7, M_LEAF = 8, M_CROSS = 9, M_BOLT = 10, M_EMBLEM = 11;
export interface Mat { c: Rgb; kind: number; spec: number; g?: Rgb }
export const rgb = (h: string): Rgb => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
export const mat = (h: string, kind = M_PLAIN, spec = 0.12, g?: string): Mat => ({ c: rgb(h), kind, spec, ...(g ? { g: rgb(g) } : {}) });

export class Mesh {
  pos: number[] = []; nrm: number[] = []; uv: number[] = []; fdim: number[] = []; mats: Mat[] = []; tri: number[] = []; part: number[] = [];
  private m: number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]; private stack: number[][] = []; private pid = 1; private mi = 0; private lock = 0;
  mat(m: Mat): this { let i = this.mats.indexOf(m); if (i < 0) i = this.mats.push(m) - 1; this.mi = i; return this; }
  push(): this { this.stack.push(this.m.slice()); return this; }
  pop(): this { this.m = this.stack.pop()!; return this; }
  at(x: number, y: number, z: number, fn: () => void, rz = 0, ry = 0, rx = 0, s = 1): this { this.push(); this.move(x, y, z); if (rz) this.rotZ(rz); if (ry) this.rotY(ry); if (rx) this.rotX(rx); if (s !== 1) this.scale(s, s, s); fn(); return this.pop(); }
  /** Всё внутри fn рисуется как одна деталь: без внутренних контуров. */
  solid(fn: () => void): this { this.pid++; this.lock++; fn(); this.lock--; return this; }
  private mul(b: number[]): void {
    const a = this.m, r = new Array<number>(12);
    for (let i = 0; i < 3; i++) { for (let j = 0; j < 4; j++) r[i * 4 + j] = a[i * 4]! * b[j]! + a[i * 4 + 1]! * b[4 + j]! + a[i * 4 + 2]! * b[8 + j]! + (j === 3 ? a[i * 4 + 3]! : 0); }
    this.m = r;
  }
  move(x: number, y: number, z: number): this { this.mul([1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z]); return this; }
  scale(x: number, y: number, z: number): this { this.mul([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0]); return this; }
  rotZ(a: number): this { const c = Math.cos(a), s = Math.sin(a); this.mul([c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]); return this; }
  /** Положительный угол поднимает нос модели вверх. */
  rotY(a: number): this { const c = Math.cos(a), s = Math.sin(a); this.mul([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0]); return this; }
  rotX(a: number): this { const c = Math.cos(a), s = Math.sin(a); this.mul([1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]); return this; }
  private next(): void { if (!this.lock) this.pid++; }

  t(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3, uv: number[], fw: number, fh: number): void {
    const m = this.m, p = this.pos, n = this.nrm;
    for (const v of [a, b, c]) p.push(m[0]! * v[0] + m[1]! * v[1] + m[2]! * v[2] + m[3]!, m[4]! * v[0] + m[5]! * v[1] + m[6]! * v[2] + m[7]!, m[8]! * v[0] + m[9]! * v[1] + m[10]! * v[2] + m[11]!);
    for (const v of [na, nb, nc]) { const x = m[0]! * v[0] + m[1]! * v[1] + m[2]! * v[2], y = m[4]! * v[0] + m[5]! * v[1] + m[6]! * v[2], z = m[8]! * v[0] + m[9]! * v[1] + m[10]! * v[2], l = Math.hypot(x, y, z) || 1; n.push(x / l, y / l, z / l); }
    this.uv.push(...uv); this.fdim.push(fw, fh); this.tri.push(this.mi); this.part.push(this.pid);
  }
  quad(a: V3, b: V3, c: V3, d: V3, n?: V3): void {
    const l = (p: V3, q: V3): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), w = (l(a, b) + l(c, d)) / 2, h = (l(b, c) + l(d, a)) / 2;
    n ??= norm(cross(sub(b, a), sub(d, a)));
    this.t(a, b, c, n, n, n, [0, 0, w, 0, w, h], w, h); this.t(a, c, d, n, n, n, [0, 0, w, h, 0, h], w, h);
  }

  /** Ящик с фаской; центр в (x,y), основание на z. taper сужает верх. */
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, b = 0.06, taper = 0, taperX = taper): this {
    this.next();
    b = Math.min(b, sx * 0.45, sy * 0.45, sz * 0.45);
    const P = (i: number, j: number, k: number, ix: number, iy: number, iz: number): V3 => {
      const t = k ? 1 : 0, hx = sx / 2 - (t ? taperX : 0), hy = sy / 2 - (t ? taper : 0);
      return [x + (i ? 1 : -1) * (hx - ix * b), y + (j ? 1 : -1) * (hy - iy * b), z + (k ? sz - iz * b : iz * b)];
    };
    const f = (a: V3, bb: V3, c: V3, d: V3, o: V3): void => { let n = norm(cross(sub(bb, a), sub(d, a))); if (dot(n, o) < 0) n = [-n[0], -n[1], -n[2]]; this.quad(a, bb, c, d, n); };
    // Грани: v идёт вверх, чтобы узоры (грязь снизу, решётки) знали направление.
    for (const s of [0, 1]) {
      const o = s ? 1 : -1;
      f(P(s, 0, 0, 0, 1, 1), P(s, 1, 0, 0, 1, 1), P(s, 1, 1, 0, 1, 1), P(s, 0, 1, 0, 1, 1), [o, 0, 0]);
      f(P(0, s, 0, 1, 0, 1), P(1, s, 0, 1, 0, 1), P(1, s, 1, 1, 0, 1), P(0, s, 1, 1, 0, 1), [0, o, 0]);
      f(P(0, 0, s, 1, 1, 0), P(1, 0, s, 1, 1, 0), P(1, 1, s, 1, 1, 0), P(0, 1, s, 1, 1, 0), [0, 0, o]);
    }
    if (b > 0.001) {
      for (const i of [0, 1]) for (const j of [0, 1]) f(P(i, j, 0, 0, 1, 1), P(i, j, 0, 1, 0, 1), P(i, j, 1, 1, 0, 1), P(i, j, 1, 0, 1, 1), [i ? 1 : -1, j ? 1 : -1, 0]);
      for (const i of [0, 1]) for (const k of [0, 1]) f(P(i, 0, k, 0, 1, 1), P(i, 1, k, 0, 1, 1), P(i, 1, k, 1, 1, 0), P(i, 0, k, 1, 1, 0), [i ? 1 : -1, 0, k ? 1 : -1]);
      for (const j of [0, 1]) for (const k of [0, 1]) f(P(0, j, k, 1, 0, 1), P(1, j, k, 1, 0, 1), P(1, j, k, 1, 1, 0), P(0, j, k, 1, 1, 0), [0, j ? 1 : -1, k ? 1 : -1]);
      for (const i of [0, 1]) for (const j of [0, 1]) for (const k of [0, 1]) { const n = norm([i ? 1 : -1, j ? 1 : -1, k ? 1 : -1]); this.t(P(i, j, k, 0, 1, 1), P(i, j, k, 1, 0, 1), P(i, j, k, 1, 1, 0), n, n, n, [0, 0, b, 0, b, b], b, b); }
    }
    return this;
  }
  /** Призма: профиль в плоскости xz, вытянутый по y от y0 до y1. */
  prism(pts: [number, number][], y0: number, y1: number, inset = 0): this {
    this.next();
    let cx = 0, cz = 0;
    for (const p of pts) { cx += p[0] / pts.length; cz += p[1] / pts.length; }
    const area = pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0), sg = area > 0 ? 1 : -1;
    const ins = pts.map(([px, pz]) => [cx + (px - cx) * (1 - inset), cz + (pz - cz) * (1 - inset)] as [number, number]), bv = inset ? Math.min(0.12, Math.abs(y1 - y0) * 0.2) : 0;
    pts.forEach((p, i) => {
      const j = (i + 1) % pts.length, q = pts[j]!, n = norm([(q[1] - p[1]) * sg, 0, -(q[0] - p[0]) * sg]);
      this.quad([p[0], y0 + bv, p[1]], [p[0], y1 - bv, p[1]], [q[0], y1 - bv, q[1]], [q[0], y0 + bv, q[1]], n);
      if (inset) for (const [ya, yb, o] of [[y0 + bv, y0, -1], [y1 - bv, y1, 1]] as const) this.quad([p[0], ya, p[1]], [q[0], ya, q[1]], [ins[j]![0], yb, ins[j]![1]], [ins[i]![0], yb, ins[i]![1]], norm([n[0], o, n[2]]));
    });
    const minX = Math.min(...pts.map((p) => p[0])), maxX = Math.max(...pts.map((p) => p[0])), minZ = Math.min(...pts.map((p) => p[1])), maxZ = Math.max(...pts.map((p) => p[1]));
    for (const [y, o] of [[y0, -1], [y1, 1]] as const) for (const [a, b, c] of earclip(ins)) {
      const v = (k: number): V3 => [ins[k]![0], y, ins[k]![1]], n: V3 = [0, o, 0], U = (k: number): number[] => [ins[k]![0] - minX, ins[k]![1] - minZ];
      this.t(v(a), v(b), v(c), n, n, n, [...U(a), ...U(b), ...U(c)], maxX - minX, maxZ - minZ);
    }
    return this;
  }
  /** Цилиндр или усечённый конус вдоль оси от точки p. */
  cyl(p: V3, axis: 'x' | 'y' | 'z', r0: number, r1: number, len: number, seg = 14, caps = true): this {
    this.next();
    const ring = (k: number, r: number, l: number): V3 => { const a = (k / seg) * Math.PI * 2, c = Math.cos(a) * r, s = Math.sin(a) * r; return axis === 'x' ? [p[0] + l, p[1] + c, p[2] + s] : axis === 'y' ? [p[0] + c, p[1] + l, p[2] + s] : [p[0] + c, p[1] + s, p[2] + l]; };
    const nr = (k: number): V3 => { const a = (k / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), q = (r0 - r1) / Math.abs(len) * Math.sign(len); return norm(axis === 'x' ? [q, c, s] : axis === 'y' ? [c, q, s] : [c, s, q]); };
    const circ = Math.PI * 2 * Math.max(r0, r1), L = Math.abs(len);
    for (let k = 0; k < seg; k++) {
      const a = ring(k, r0, 0), b = ring(k + 1, r0, 0), c = ring(k + 1, r1, len), d = ring(k, r1, len), na = nr(k), nb = nr(k + 1), u0 = (k / seg) * circ, u1 = ((k + 1) / seg) * circ;
      this.t(a, b, c, na, nb, nb, [u0, 0, u1, 0, u1, L], circ, L); this.t(a, c, d, na, nb, na, [u0, 0, u1, L, u0, L], circ, L);
    }
    if (caps) for (const [r, l, o] of [[r0, 0, -Math.sign(len)], [r1, len, Math.sign(len)]] as const) {
      if (r < 0.005) continue;
      const n: V3 = axis === 'x' ? [o, 0, 0] : axis === 'y' ? [0, o, 0] : [0, 0, o], ctr: V3 = axis === 'x' ? [p[0] + l, p[1], p[2]] : axis === 'y' ? [p[0], p[1] + l, p[2]] : [p[0], p[1], p[2] + l];
      for (let k = 0; k < seg; k++) { const a = (k / seg) * Math.PI * 2, b = ((k + 1) / seg) * Math.PI * 2; this.t(ctr, ring(k, r, l), ring(k + 1, r, l), n, n, n, [r, r, r + Math.cos(a) * r, r + Math.sin(a) * r, r + Math.cos(b) * r, r + Math.sin(b) * r], r * 2, r * 2); }
    }
    return this;
  }
  /** Полусфера (или эллипсоид) с основанием в p; full — полная сфера. */
  dome(p: V3, rx: number, ry: number, rz: number, seg = 14, rings = 5, full = false): this {
    this.next();
    const v = (i: number, k: number): [V3, V3] => { const t = full ? (i / rings - 0.5) * Math.PI : (i / rings) * Math.PI / 2, a = (k / seg) * Math.PI * 2, c = Math.cos(t), n: V3 = [Math.cos(a) * c, Math.sin(a) * c, Math.sin(t)]; return [[p[0] + n[0] * rx, p[1] + n[1] * ry, p[2] + n[2] * rz], norm([n[0] / rx, n[1] / ry, n[2] / rz])]; };
    for (let i = 0; i < rings; i++) for (let k = 0; k < seg; k++) {
      const [a, na] = v(i, k), [b, nb] = v(i, k + 1), [c, nc] = v(i + 1, k + 1), [d, nd] = v(i + 1, k), U = (q: number, w: number): number[] => [q * rx * 0.5, w * rz * 0.4];
      this.t(a, b, c, na, nb, nc, [...U(k, i), ...U(k + 1, i), ...U(k + 1, i + 1)], 99, 99); this.t(a, c, d, na, nc, nd, [...U(k, i), ...U(k + 1, i + 1), ...U(k, i + 1)], 99, 99);
    }
    return this;
  }
  /** Труба по точкам. */
  tube(pts: V3[], r: number, seg = 7): this {
    this.next();
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]!, b = pts[i + 1]!, d = norm(sub(b, a)), up: V3 = Math.abs(d[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1], u = norm(cross(d, up)), v = cross(d, u), L = Math.hypot(...sub(b, a));
      for (let k = 0; k < seg; k++) {
        const f = (q: number): V3 => { const t = (q / seg) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t); return [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s]; };
        const n0 = f(k), n1 = f(k + 1), P = (o: V3, n: V3, e: number): V3 => [o[0] + n[0] * r + d[0] * e, o[1] + n[1] * r + d[1] * e, o[2] + n[2] * r + d[2] * e], e = r * 0.35;
        this.t(P(a, n0, -e), P(a, n1, -e), P(b, n1, e), n0, n1, n1, [0, 0, 0.1, 0, 0.1, L], 99, L); this.t(P(a, n0, -e), P(b, n1, e), P(b, n0, e), n0, n1, n0, [0, 0, 0.1, L, 0, L], 99, L);
      }
    }
    return this;
  }
  /** Неровная глыба: деформированная сфера с плоскими гранями. */
  rock(p: V3, rx: number, ry: number, rz: number, seed: number, seg = 7, rings = 5, rough = 0.35, smooth = false): this {
    this.next();
    const h = (i: number, k: number): number => { const s = Math.sin(i * 127.1 + (k % seg) * 311.7 + seed * 74.7) * 43758.5453; return s - Math.floor(s); };
    const g = (i: number, k: number): V3 => { const t = (i / rings - 0.5) * Math.PI, a = ((k + h(i, k) * 0.5) / seg) * Math.PI * 2, q = 1 - rough / 2 + h(i, k) * rough, c = Math.cos(t) * q; return [p[0] + Math.cos(a) * c * rx, p[1] + Math.sin(a) * c * ry, p[2] + Math.sin(t) * q * rz]; };
    for (let i = 0; i < rings; i++) for (let k = 0; k < seg; k++) {
      const a = g(i, k), b = g(i, k + 1), c = g(i + 1, k + 1), d = g(i + 1, k);
      for (const [x, y, z] of [[a, b, c], [a, c, d]] as const) {
        let n = cross(sub(y, x), sub(z, x));
        if (Math.hypot(...n) < 1e-6) continue;
        n = norm(n);
        const m: V3 = [(x[0] + y[0] + z[0]) / 3 - p[0], (x[1] + y[1] + z[1]) / 3 - p[1], (x[2] + y[2] + z[2]) / 3 - p[2]];
        if (dot(n, m) < 0) n = [-n[0], -n[1], -n[2]];
        const sn = (v: V3): V3 => smooth ? norm([(v[0] - p[0]) / rx, (v[1] - p[1]) / ry, (v[2] - p[2]) / rz]) : n;
        this.t(x, y, z, sn(x), sn(y), sn(z), [0, 0, 1, 0, 0, 1], 99, 99);
      }
    }
    return this;
  }
  /** Кристалл: гранёная призма с остриём. */
  crystal(p: V3, r: number, h: number, tx: number, ty: number, seg = 5): this {
    this.next();
    const q = (k: number, l: number, rr: number): V3 => { const a = (k / seg) * Math.PI * 2 + p[0] * 3; return [p[0] + Math.cos(a) * rr + tx * l, p[1] + Math.sin(a) * rr + ty * l, p[2] + l]; }, tip: V3 = [p[0] + tx * h, p[1] + ty * h, p[2] + h];
    for (let k = 0; k < seg; k++) {
      this.quad(q(k, 0, r * 0.8), q(k + 1, 0, r * 0.8), q(k + 1, h * 0.7, r), q(k, h * 0.7, r), flip(norm(cross(sub(q(k + 1, 0, r), q(k, 0, r)), sub(q(k, h * 0.7, r), q(k, 0, r)))), sub(q(k + 0.5, 0, r), p)));
      const a = q(k, h * 0.7, r), b = q(k + 1, h * 0.7, r), n = flip(norm(cross(sub(b, a), sub(tip, a))), sub(q(k + 0.5, 0, r), p)); this.t(a, b, tip, n, n, n, [0, 0, 1, 0, 0.5, 1], 99, 99);
    }
    return this;
  }
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const flip = (n: V3, o: V3): V3 => (dot(n, o) < 0 ? [-n[0], -n[1], -n[2]] : n);
function earclip(p: [number, number][]): [number, number, number][] {
  const idx = p.map((_, i) => i), out: [number, number, number][] = [];
  const cr = (a: number, b: number, c: number): number => (p[b]![0] - p[a]![0]) * (p[c]![1] - p[a]![1]) - (p[b]![1] - p[a]![1]) * (p[c]![0] - p[a]![0]);
  const sg = Math.sign(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]!; return s + q[0] * r[1] - r[0] * q[1]; }, 0)) || 1;
  for (let guard = 0; idx.length > 3 && guard < 200; guard++) {
    const n = idx.length;
    for (let i = 0; i < n; i++) {
      const a = idx[(i + n - 1) % n]!, b = idx[i]!, c = idx[(i + 1) % n]!;
      if (cr(a, b, c) * sg <= 1e-9) continue;
      if (idx.some((q) => q !== a && q !== b && q !== c && cr(a, b, q) * sg >= 0 && cr(b, c, q) * sg >= 0 && cr(c, a, q) * sg >= 0)) continue;
      out.push([a, b, c]); idx.splice(i, 1); break;
    }
  }
  if (idx.length === 3) out.push([idx[0]!, idx[1]!, idx[2]!]);
  return out;
}
