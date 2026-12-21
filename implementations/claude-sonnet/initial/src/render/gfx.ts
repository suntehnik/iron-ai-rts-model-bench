// Tiny retained-mode "pseudo 3D" painter: local model space (u forward, v side, z up, in cells)
// is rotated by a facing angle, projected isometrically and painted with depth-sorted prisms,
// tubes, discs, spheres. Used by robots and procedural buildings.
import { TW, TH, ZPX } from './iso.ts';

export type RGB = [number, number, number];

export const OUTLINE = '#0c1a24';

export function css(c: RGB, f = 1, a = 1): string {
  const r = Math.max(0, Math.min(255, Math.round(c[0] * f)));
  const g = Math.max(0, Math.min(255, Math.round(c[1] * f)));
  const b = Math.max(0, Math.min(255, Math.round(c[2] * f)));
  return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
}
export function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
export function lift(c: RGB, k: number): RGB { return mix(c, [255, 255, 255], k); }

export interface PrismOpts {
  top?: RGB;        // separate top colour
  topScale?: number; // frustum: scale of the top polygon about its centroid
  panel?: boolean;  // inset panel lines (default true)
  noOutline?: boolean;
  glow?: boolean;   // emissive: no shading
  lineW?: number;
}

type Pt = [number, number];
interface Item { key: number; draw: () => void }

export class G {
  items: Item[] = [];
  minX = 1e9; minY = 1e9; maxX = -1e9; maxY = -1e9;
  private cs: number; private sn: number;
  constructor(public ctx: CanvasRenderingContext2D, public ox: number, public oy: number, public s: number, public facing: number) {
    this.cs = Math.cos(facing); this.sn = Math.sin(facing);
  }
  get lw(): number { return Math.max(1, 1.5 * this.s); }

  /** local (u,v,z) -> cell-space offset */
  cell(u: number, v: number): Pt { return [u * this.cs - v * this.sn, u * this.sn + v * this.cs]; }

  proj(u: number, v: number, z: number): Pt {
    const cx = u * this.cs - v * this.sn, cy = u * this.sn + v * this.cs;
    const x = this.ox + (cx - cy) * (TW / 2) * this.s;
    const y = this.oy + (cx + cy) * (TH / 2) * this.s - z * ZPX * this.s;
    if (x < this.minX) this.minX = x; if (x > this.maxX) this.maxX = x;
    if (y < this.minY) this.minY = y; if (y > this.maxY) this.maxY = y;
    return [x, y];
  }
  /** screen vector of one cell along local u (no bounds tracking) */
  axisU(): Pt { return [(this.cs - this.sn) * (TW / 2) * this.s, (this.cs + this.sn) * (TH / 2) * this.s]; }
  private key(u: number, v: number, z: number): number {
    const [cx, cy] = this.cell(u, v);
    return cx + cy + z * 1.1;
  }
  add(key: number, draw: () => void): void { this.items.push({ key, draw }); }

  flush(): void {
    this.items.sort((a, b) => a.key - b.key);
    for (const it of this.items) it.draw();
    this.items.length = 0;
  }

  // ---- prism: polygon (u,v) extruded from z to z+h (optionally tapering to topScale) ----
  prism(pts: Pt[], z: number, h: number, col: RGB, o: PrismOpts = {}): void {
    const n = pts.length;
    let cu = 0, cv = 0;
    for (const p of pts) { cu += p[0]; cv += p[1]; }
    cu /= n; cv /= n;
    const ts = o.topScale ?? 1;
    const top: Pt[] = pts.map(p => [cu + (p[0] - cu) * ts, cv + (p[1] - cv) * ts]);
    const bot2 = pts.map(p => this.proj(p[0], p[1], z));
    const top2 = top.map(p => this.proj(p[0], p[1], z + h));
    const ctx = this.ctx, s = this.s, lw = o.lineW ?? this.lw;
    const topCol = o.top ?? col;
    this.add(this.key(cu, cv, z + h * 0.5), () => {
      ctx.lineJoin = 'round';
      ctx.lineWidth = lw;
      ctx.strokeStyle = OUTLINE;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        // outward normal of edge i->j in local space
        let nu = pts[j][1] - pts[i][1], nv = -(pts[j][0] - pts[i][0]);
        const mu = (pts[i][0] + pts[j][0]) / 2 - cu, mv = (pts[i][1] + pts[j][1]) / 2 - cv;
        if (nu * mu + nv * mv < 0) { nu = -nu; nv = -nv; }
        const l = Math.hypot(nu, nv) || 1; nu /= l; nv /= l;
        const nx = nu * this.cs - nv * this.sn, ny = nu * this.sn + nv * this.cs;
        if (nx + ny <= 0.02) continue; // back-facing
        const sh = o.glow ? 1.08 : 0.86 + 0.14 * (ny - nx) / Math.max(0.001, Math.hypot(nx, ny));
        ctx.fillStyle = css(col, sh);
        ctx.beginPath();
        ctx.moveTo(bot2[i][0], bot2[i][1]); ctx.lineTo(bot2[j][0], bot2[j][1]);
        ctx.lineTo(top2[j][0], top2[j][1]); ctx.lineTo(top2[i][0], top2[i][1]);
        ctx.closePath(); ctx.fill();
        if (!o.noOutline) ctx.stroke();
        if (o.panel !== false && h > 0.16 && Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]) > 0.35) {
          // inset panel line
          const k = 0.14;
          const a = [bot2[i][0] + (top2[i][0] - bot2[i][0]) * k, bot2[i][1] + (top2[i][1] - bot2[i][1]) * k];
          const b = [bot2[j][0] + (top2[j][0] - bot2[j][0]) * k, bot2[j][1] + (top2[j][1] - bot2[j][1]) * k];
          const c = [bot2[j][0] + (top2[j][0] - bot2[j][0]) * (1 - k), bot2[j][1] + (top2[j][1] - bot2[j][1]) * (1 - k)];
          const d = [bot2[i][0] + (top2[i][0] - bot2[i][0]) * (1 - k), bot2[i][1] + (top2[i][1] - bot2[i][1]) * (1 - k)];
          const e = (t: number[], u: number[], f: number) => [t[0] + (u[0] - t[0]) * f, t[1] + (u[1] - t[1]) * f];
          ctx.strokeStyle = css(col, 0.68, 0.55);
          ctx.lineWidth = Math.max(0.8, 0.9 * s);
          const a2 = e(a, b, 0.1), b2 = e(a, b, 0.9), c2 = e(d, c, 0.9), d2 = e(d, c, 0.1);
          ctx.beginPath(); ctx.moveTo(a2[0], a2[1]); ctx.lineTo(b2[0], b2[1]); ctx.lineTo(c2[0], c2[1]); ctx.lineTo(d2[0], d2[1]); ctx.closePath(); ctx.stroke();
          ctx.strokeStyle = OUTLINE; ctx.lineWidth = lw;
        }
      }
      // top face
      ctx.fillStyle = css(topCol, o.glow ? 1.1 : 1.14);
      ctx.beginPath();
      top2.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.closePath(); ctx.fill();
      if (!o.noOutline) ctx.stroke();
      if (o.panel !== false && n === 4 && Math.abs(h) > 0.001) {
        // glossy highlight along the two far top edges + inset
        ctx.strokeStyle = css(lift(topCol, 0.55), 1, 0.7);
        ctx.lineWidth = Math.max(0.8, s);
        ctx.beginPath();
        const m = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const c = top2.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n] as Pt, [0, 0] as Pt);
        const q = top2.map(p => m(p, c, 0.16));
        // draw the upper-left edges (highlight) only
        let best = 0, bestY = 1e9;
        for (let i = 0; i < n; i++) { const my = (q[i][1] + q[(i + 1) % n][1]) / 2; if (my < bestY) { bestY = my; best = i; } }
        ctx.moveTo(q[(best + n - 1) % n][0], q[(best + n - 1) % n][1]);
        ctx.lineTo(q[best][0], q[best][1]); ctx.lineTo(q[(best + 1) % n][0], q[(best + 1) % n][1]);
        ctx.stroke();
      }
    });
  }

  box(u: number, v: number, z: number, lu: number, lv: number, h: number, col: RGB, o: PrismOpts = {}): void {
    const a = lu / 2, b = lv / 2;
    this.prism([[u - a, v - b], [u + a, v - b], [u + a, v + b], [u - a, v + b]], z, h, col, o);
  }

  /** regular n-gon prism (n=8 ~ round turret) */
  poly(u: number, v: number, z: number, ru: number, rv: number, h: number, col: RGB, n = 8, o: PrismOpts = {}): void {
    const pts: Pt[] = [];
    for (let i = 0; i < n; i++) { const a = (i + 0.5) / n * Math.PI * 2; pts.push([u + Math.cos(a) * ru, v + Math.sin(a) * rv]); }
    this.prism(pts, z, h, col, o);
  }

  /** vertical cylinder drawn as a screen-space ellipse tube. */
  cyl(u: number, v: number, z: number, r: number, h: number, col: RGB, o: { glow?: RGB; top?: RGB } = {}): void {
    const [bx, by] = this.proj(u, v, z);
    const [, ty] = this.proj(u, v, z + h);
    this.proj(u - r, v - r, z + h); this.proj(u + r, v + r, z);
    const rx = r * Math.SQRT2 * (TW / 2) * this.s, ry = r * Math.SQRT2 * (TH / 2) * this.s;
    const ctx = this.ctx;
    this.add(this.key(u, v, z + h * 0.5), () => {
      const g = ctx.createLinearGradient(bx - rx, 0, bx + rx, 0);
      g.addColorStop(0, css(col, 1.12)); g.addColorStop(0.45, css(col, 1.0)); g.addColorStop(1, css(col, 0.62));
      ctx.lineWidth = this.lw; ctx.strokeStyle = OUTLINE; ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(bx, by, rx, ry, 0, 0, Math.PI);
      ctx.lineTo(bx - rx, ty);
      ctx.ellipse(bx, ty, rx, ry, 0, Math.PI, 0, true);
      ctx.lineTo(bx + rx, by);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = css(o.top ?? col, 1.18);
      ctx.beginPath(); ctx.ellipse(bx, ty, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      if (o.glow) {
        ctx.fillStyle = css(o.glow, 1, 0.85);
        ctx.beginPath(); ctx.ellipse(bx, ty, rx * 0.6, ry * 0.6, 0, 0, Math.PI * 2); ctx.fill();
      }
    });
  }

  /** capsule / round barrel between two local points. */
  tube(a: [number, number, number], b: [number, number, number], r: number, col: RGB, cap?: RGB): void {
    const p0 = this.proj(a[0], a[1], a[2]), p1 = this.proj(b[0], b[1], b[2]);
    const w = Math.max(1.5, r * 2 * 30 * this.s);
    const ctx = this.ctx;
    this.add(this.key((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2) + 0.01, () => {
      ctx.lineCap = 'round';
      ctx.strokeStyle = OUTLINE; ctx.lineWidth = w + this.lw * 1.6;
      ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.strokeStyle = css(col, 0.78); ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
      ctx.strokeStyle = css(col, 1.15); ctx.lineWidth = w * 0.5;
      ctx.beginPath(); ctx.moveTo(p0[0], p0[1] - w * 0.12); ctx.lineTo(p1[0], p1[1] - w * 0.12); ctx.stroke();
      ctx.strokeStyle = css(lift(col, 0.7), 1, 0.7); ctx.lineWidth = Math.max(0.8, w * 0.14);
      ctx.beginPath(); ctx.moveTo(p0[0], p0[1] - w * 0.25); ctx.lineTo(p1[0], p1[1] - w * 0.25); ctx.stroke();
      if (cap) {
        ctx.fillStyle = css(cap); ctx.strokeStyle = OUTLINE; ctx.lineWidth = this.lw;
        ctx.beginPath(); ctx.arc(p1[0], p1[1], w * 0.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    });
  }

  sphere(u: number, v: number, z: number, r: number, col: RGB, glow = false): void {
    const [x, y] = this.proj(u, v, z);
    const rr = r * 30 * this.s;
    this.proj(u, v, z - r); this.proj(u, v, z + r);
    const ctx = this.ctx;
    this.add(this.key(u, v, z) + 0.02, () => {
      if (glow) {
        const g0 = ctx.createRadialGradient(x, y, rr * 0.3, x, y, rr * 2.6);
        g0.addColorStop(0, css(col, 1, 0.55)); g0.addColorStop(1, css(col, 1, 0));
        ctx.fillStyle = g0; ctx.beginPath(); ctx.arc(x, y, rr * 2.6, 0, Math.PI * 2); ctx.fill();
      }
      const g = ctx.createRadialGradient(x - rr * 0.35, y - rr * 0.4, rr * 0.1, x, y, rr);
      g.addColorStop(0, css(lift(col, 0.75))); g.addColorStop(0.5, css(col, 1)); g.addColorStop(1, css(col, 0.65));
      ctx.fillStyle = g; ctx.strokeStyle = OUTLINE; ctx.lineWidth = this.lw;
      ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });
  }

  glow(u: number, v: number, z: number, r: number, col: RGB, a = 0.7): void {
    const [x, y] = this.proj(u, v, z);
    const rr = r * 30 * this.s;
    const ctx = this.ctx;
    this.add(this.key(u, v, z) + 0.5, () => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, rr);
      g.addColorStop(0, css(lift(col, 0.6), 1, a)); g.addColorStop(0.4, css(col, 1, a * 0.6)); g.addColorStop(1, css(col, 1, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill();
    });
  }

  /** disc in the (u,z) plane extruded along v (wheels, track rollers). side: which v slices; hub with spokes. */
  wheel(u: number, v: number, z: number, r: number, wid: number, tire: RGB, hub: RGB, phase = 0): void {
    const ctx = this.ctx;
    // choose near side: normal along +v is visible if cs - sn > 0 (cell normal (-sn,cs): nx+ny = cs - sn)
    const nearSign = (-this.sn + this.cs) > 0 ? 1 : -1;
    const slices = 3;
    const pts: Pt[][] = [];
    for (let k = 0; k < slices; k++) {
      const vv = v - nearSign * wid / 2 + nearSign * wid * (k / (slices - 1));
      const ring: Pt[] = [];
      for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2; ring.push(this.proj(u + Math.cos(a) * r, vv, z + Math.sin(a) * r)); }
      pts.push(ring);
    }
    const nearC = this.proj(u, v + nearSign * wid / 2, z);
    const axU = this.axisU(), axZ: Pt = [0, -ZPX * this.s];
    this.add(this.key(u, v, z) + 0.001, () => {
      ctx.lineJoin = 'round';
      for (let k = 0; k < slices; k++) {
        ctx.fillStyle = css(tire, k === slices - 1 ? 1.2 : 0.85); ctx.strokeStyle = OUTLINE; ctx.lineWidth = this.lw;
        ctx.beginPath(); pts[k].forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      // hub: ellipse in the wheel plane (u,z) on the near face
      const [hx, hy] = nearC;
      const hr = r * 0.55;
      ctx.save(); ctx.translate(hx, hy);
      ctx.transform(axU[0] * hr, axU[1] * hr, axZ[0] * hr, axZ[1] * hr, 0, 0);
      ctx.fillStyle = css(hub); ctx.strokeStyle = OUTLINE; ctx.lineWidth = 0.1;
      ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = css(hub, 0.5); ctx.lineWidth = 0.16;
      for (let i = 0; i < 3; i++) {
        const a = phase * Math.PI / 6 + i * Math.PI / 3 + 0.3;
        ctx.beginPath(); ctx.moveTo(Math.cos(a), Math.sin(a)); ctx.lineTo(-Math.cos(a), -Math.sin(a)); ctx.stroke();
      }
      ctx.restore();
    });
  }

  /** Stadium-profile track slab along u, extruded along v. */
  track(u: number, v: number, z: number, len: number, h: number, wid: number, col: RGB, phase = 0): void {
    const ctx = this.ctx;
    const nearSign = (-this.sn + this.cs) > 0 ? 1 : -1;
    const slices = 3;
    const r = h / 2;
    const prof: Pt[] = [];
    const nArc = 6;
    for (let i = 0; i <= nArc; i++) { const a = -Math.PI / 2 + i / nArc * Math.PI; prof.push([len / 2 - r + Math.cos(a) * r, z + r + Math.sin(a) * r]); }
    for (let i = 0; i <= nArc; i++) { const a = Math.PI / 2 + i / nArc * Math.PI; prof.push([-len / 2 + r + Math.cos(a) * r, z + r + Math.sin(a) * r]); }
    const rings: Pt[][] = [];
    for (let k = 0; k < slices; k++) {
      const vv = v - nearSign * wid / 2 + nearSign * wid * (k / (slices - 1));
      rings.push(prof.map(p => this.proj(u + p[0], vv, p[1])));
    }
    const near = (rings[slices - 1]);
    const ctr = this.proj(u, v + nearSign * wid / 2, z + r);
    const rollers: Pt[] = [];
    const nr = Math.max(3, Math.round(len / (h * 0.95)));
    for (let i = 0; i < nr; i++) rollers.push(this.proj(u - len / 2 + r + (len - 2 * r) * (i / (nr - 1)), v + nearSign * wid / 2, z + r));
    const treads: [Pt, Pt][] = [];
    const nt = Math.round(len / 0.16);
    for (let i = 0; i < nt; i++) {
      const uu = u - len / 2 + r + ((i + phase * 0.5) % nt) / nt * (len - 2 * r);
      treads.push([this.proj(uu, v + nearSign * wid / 2, z + 0.01), this.proj(uu, v + nearSign * wid / 2, z + h - 0.01)]);
    }
    void ctr;
    this.add(this.key(u, v, z) + 0.001, () => {
      ctx.lineJoin = 'round';
      for (let k = 0; k < slices; k++) {
        ctx.fillStyle = css(col, k === slices - 1 ? 1.0 : 0.7); ctx.strokeStyle = OUTLINE; ctx.lineWidth = this.lw;
        ctx.beginPath(); rings[k].forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      ctx.strokeStyle = css(col, 0.5); ctx.lineWidth = Math.max(0.8, 0.9 * this.s);
      for (const t of treads) { ctx.beginPath(); ctx.moveTo(t[0][0], t[0][1]); ctx.lineTo(t[1][0], t[1][1]); ctx.stroke(); }
      for (const p of rollers) {
        ctx.fillStyle = css([150, 150, 150], 1); ctx.strokeStyle = OUTLINE; ctx.lineWidth = this.lw * 0.8;
        ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(2, h * 0.32 * 30 * this.s), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      void near;
    });
  }

  /** flat polygon decal on top of something at height z (lights, crosses, stripes) */
  decal(pts: Pt[], z: number, col: RGB, a = 1): void {
    const p2 = pts.map(p => this.proj(p[0], p[1], z));
    let cu = 0, cv = 0; for (const p of pts) { cu += p[0]; cv += p[1]; }
    const ctx = this.ctx;
    this.add(this.key(cu / pts.length, cv / pts.length, z) + 0.05, () => {
      ctx.fillStyle = css(col, 1, a);
      ctx.beginPath(); p2.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.fill();
    });
  }

  /** flat disc on the ground plane (shadow) */
  shadow(u: number, v: number, ru: number, rv: number, a = 0.28): void {
    const [x, y] = this.proj(u, v, 0);
    const [cx, cy] = this.cell(1, 0);
    void cx; void cy;
    const r = Math.max(ru, rv);
    this.proj(u - r, v - r, 0); this.proj(u + r, v + r, 0);
    const ctx = this.ctx, s = this.s, fac = this.facing;
    this.add(-1e6, () => {
      ctx.save(); ctx.translate(x, y);
      // local u axis projected
      ctx.rotate(0);
      ctx.fillStyle = `rgba(30,25,10,${a})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(ru, rv) * (TW / 2) * Math.SQRT2 * s * 0.98, Math.max(ru, rv) * (TH / 2) * Math.SQRT2 * s * 0.98, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      void fac;
    });
  }
}
