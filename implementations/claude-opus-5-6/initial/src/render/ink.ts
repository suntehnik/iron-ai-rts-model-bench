import { M_BOLT, M_CROSS, M_EMBLEM, M_GLASS, M_GLOW, M_GRILL, M_HAZARD, M_LEAF, M_PANEL, M_ROCK, M_TREAD, Mesh } from './mesh.ts';

/** Программный растеризатор: диметрия, мягкий «тун»-свет, карта теней, чернильный контур. Одинаков в Node и в Worker. */
export const VIEW_YAW = 0.42;                 // поворот карты относительно экрана
export const ELEV = 0.62;                     // угол камеры над горизонтом, рад
export const GY = Math.sin(ELEV), GZ = Math.cos(ELEV);
const L = ((): [number, number, number] => { const v = [0.56, 0.2, 0.8], l = Math.hypot(...v); return [v[0]! / l, v[1]! / l, v[2]! / l]; })();
const INK: [number, number, number] = [0.085, 0.095, 0.135];

export interface Sprite { w: number; h: number; ax: number; ay: number; data: Uint8ClampedArray }
export interface InkOpts {
  yaw: number;          // курс модели в координатах мира
  scale: number;        // пикселей на игровую единицу
  ss?: number;          // суперсэмплинг
  view?: number;        // поворот вида; для портретов 0
  elev?: number;
  shadow?: boolean; body?: boolean;
  outline?: number;     // толщина контура в пикселях
  box?: [number, number, number, number]; // фиксированная рамка x0,y0,x1,y1 в пикселях относительно якоря
  dust?: number;        // песочный налёт у земли
  light?: number;
  ground?: boolean;     // false — модель без земли (портрет, значки)
}
const hash = (x: number, y: number, z: number): number => { const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - Math.floor(s); };
/** Табличный 3D-шум: периодическая решётка 32³ вместо синусов на каждый пиксель. */
const NZ = ((): Float32Array => { const t = new Float32Array(32768); let q = 12345; for (let i = 0; i < 32768; i++) { q = (Math.imul(q, 1664525) + 1013904223) >>> 0; t[i] = (q >>> 8) / 16777216; } return t; })();
function vnoise(x: number, y: number, z: number): number {
  x += 512; y += 512; z += 512;
  const ix = x | 0, iy = y | 0, iz = z | 0; let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const x0 = ix & 31, x1 = (ix + 1) & 31, y0 = (iy & 31) << 5, y1 = ((iy + 1) & 31) << 5, z0 = (iz & 31) << 10, z1 = ((iz + 1) & 31) << 10;
  const a = NZ[x0 + y0 + z0]!, b = NZ[x0 + y1 + z0]!, c = NZ[x0 + y0 + z1]!, d = NZ[x0 + y1 + z1]!;
  const p = a + (NZ[x1 + y0 + z0]! - a) * fx, q = b + (NZ[x1 + y1 + z0]! - b) * fx, r = c + (NZ[x1 + y0 + z1]! - c) * fx, s = d + (NZ[x1 + y1 + z1]! - d) * fx;
  const u = p + (q - p) * fy, v = r + (s - r) * fy;
  return u + (v - u) * fz;
}
const sm = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function renderInk(mesh: Mesh, o: InkOpts): Sprite {
  const ss = o.ss ?? 3, S = o.scale * ss, psi = o.yaw - (o.view ?? VIEW_YAW), cp = Math.cos(psi), sp = Math.sin(psi);
  const el = o.elev ?? ELEV, gy = Math.sin(el), gz = Math.cos(el);
  // Всё, что ушло под землю, прижимаем к плоскости: глыбы и колёса стоят на ней, а не висят.
  const nt = mesh.tri.length, nv = nt * 3, N = mesh.nrm, P = o.ground === false ? mesh.pos : mesh.pos.map((v, i) => (i % 3 === 2 && v < 0 ? 0 : v));
  const X = new Float32Array(nv), Y = new Float32Array(nv), D = new Float32Array(nv), RX = new Float32Array(nv), RY = new Float32Array(nv);
  const NX = new Float32Array(nv), NY = new Float32Array(nv);
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const wantShadow = o.shadow !== false, wantBody = o.body !== false;
  for (let i = 0; i < nv; i++) {
    const mx = P[i * 3]!, my = P[i * 3 + 1]!, z = P[i * 3 + 2]!, rx = mx * cp - my * sp, ry = mx * sp + my * cp;
    RX[i] = rx; RY[i] = ry; X[i] = rx * S; Y[i] = (ry * gy - z * gz) * S; D[i] = ry * gz + z * gy;
    NX[i] = N[i * 3]! * cp - N[i * 3 + 1]! * sp; NY[i] = N[i * 3]! * sp + N[i * 3 + 1]! * cp;
    if (wantBody) { x0 = Math.min(x0, X[i]!); x1 = Math.max(x1, X[i]!); y0 = Math.min(y0, Y[i]!); y1 = Math.max(y1, Y[i]!); }
    if (wantShadow) { const zz = Math.max(0, z), gx = (rx - (L[0] / L[2]) * zz) * S, gg = (ry - (L[1] / L[2]) * zz) * gy * S; x0 = Math.min(x0, gx); x1 = Math.max(x1, gx); y0 = Math.min(y0, gg); y1 = Math.max(y1, gg); }
  }
  const outline = o.outline ?? 1.35, pad = Math.ceil(outline + 5);
  let bx0 = Math.floor(x0 / ss) - pad, by0 = Math.floor(y0 / ss) - pad, bx1 = Math.ceil(x1 / ss) + pad, by1 = Math.ceil(y1 / ss) + pad;
  if (o.box) [bx0, by0, bx1, by1] = o.box;
  const w = bx1 - bx0, h = by1 - by0, W = w * ss, H = h * ss, ox = -bx0 * ss, oy = -by0 * ss;
  const out: Sprite = { w, h, ax: -bx0, ay: -by0, data: new Uint8ClampedArray(w * h * 4) };

  const ib = new Int32Array(W * H).fill(-1), zb = new Float32Array(W * H).fill(-1e9), b0 = new Float32Array(W * H), b1 = new Float32Array(W * H);
  // Тень на земле.
  let sh: Float32Array | null = null;
  if (wantShadow) {
    const Wd = w, Hd = h, m = new Float32Array(Wd * Hd), k0 = L[0] / L[2], k1 = L[1] / L[2];
    const sx = new Float32Array(nv), sy = new Float32Array(nv);
    for (let i = 0; i < nv; i++) { const z = Math.max(0, P[i * 3 + 2]!); sx[i] = (RX[i]! - k0 * z) * o.scale - bx0; sy[i] = (RY[i]! - k1 * z) * gy * o.scale - by0; }
    rasterZ(sx, sy, null, nt, null, m, Wd, Hd);
    sh = blur(blur(m, Wd, Hd, 1), Wd, Hd, 1);
  }
  if (!wantBody) { for (let i = 0; i < w * h; i++) { const a = sh ? sh[i]! * 0.4 : 0; out.data[i * 4] = 58; out.data[i * 4 + 1] = 38; out.data[i * 4 + 2] = 34; out.data[i * 4 + 3] = a * 255; } return out; }

  const vis = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) { const i = t * 3; if ((NY[i]! + NY[i + 1]! + NY[i + 2]!) * gz + (N[i * 3 + 2]! + N[i * 3 + 5]! + N[i * 3 + 8]!) * gy >= -0.02) vis[t] = 1; }
  for (let i = 0; i < nv; i++) { X[i] = X[i]! + ox; Y[i] = Y[i]! + oy; }
  rasterG(X, Y, D, nt, vis, zb, ib, b0, b1, W, H);

  // Карта теней вдоль направления света.
  const ux = [L[1], -L[0], 0], ul = Math.hypot(ux[0]!, ux[1]!), U = [ux[0]! / ul, ux[1]! / ul, 0], V = [U[1]! * L[2] - 0 * L[1], 0 * L[0] - U[0]! * L[2], U[0]! * L[1] - U[1]! * L[0]];
  let lx0 = 1e9, ly0 = 1e9, lx1 = -1e9, ly1 = -1e9;
  const LX = new Float32Array(nv), LY = new Float32Array(nv), LD = new Float32Array(nv);
  for (let i = 0; i < nv; i++) { const z = P[i * 3 + 2]!; LX[i] = RX[i]! * U[0]! + RY[i]! * U[1]!; LY[i] = RX[i]! * V[0]! + RY[i]! * V[1]! + z * V[2]!; LD[i] = RX[i]! * L[0] + RY[i]! * L[1] + z * L[2]; lx0 = Math.min(lx0, LX[i]!); lx1 = Math.max(lx1, LX[i]!); ly0 = Math.min(ly0, LY[i]!); ly1 = Math.max(ly1, LY[i]!); }
  const LS = Math.min(S * 0.62, 1400 / Math.max(lx1 - lx0, ly1 - ly0, 0.1)), LW = Math.ceil((lx1 - lx0) * LS) + 6, LH = Math.ceil((ly1 - ly0) * LS) + 6, lz = new Float32Array(LW * LH).fill(-1e9);
  for (let i = 0; i < nv; i++) { LX[i] = (LX[i]! - lx0) * LS + 2; LY[i] = (LY[i]! - ly0) * LS + 2; }
  rasterZ(LX, LY, LD, nt, null, lz, LW, LH);
  const bias = 1.8 / LS + 0.02;

  const R = new Float32Array(W * H * 3), E = new Float32Array(W * H);
  const mats = mesh.mats, lightK = o.light ?? 1, dust = o.dust ?? 0.35;
  for (let p = 0; p < W * H; p++) {
    const t = ib[p]!;
    if (t < 0) continue;
    const i = t * 3, a = b0[p]!, b = b1[p]!, c = 1 - a - b, m = mats[mesh.tri[t]!]!;
    let nx = NX[i]! * a + NX[i + 1]! * b + NX[i + 2]! * c, ny = NY[i]! * a + NY[i + 1]! * b + NY[i + 2]! * c, nz = N[i * 3 + 2]! * a + N[i * 3 + 5]! * b + N[i * 3 + 8]! * c;
    const nl = 1 / (Math.hypot(nx, ny, nz) || 1); nx *= nl; ny *= nl; nz *= nl;
    const mxp = P[i * 3]! * a + P[i * 3 + 3]! * b + P[i * 3 + 6]! * c, myp = P[i * 3 + 1]! * a + P[i * 3 + 4]! * b + P[i * 3 + 7]! * c, z = P[i * 3 + 2]! * a + P[i * 3 + 5]! * b + P[i * 3 + 8]! * c;
    const fu = mesh.uv[t * 6]! * a + mesh.uv[t * 6 + 2]! * b + mesh.uv[t * 6 + 4]! * c, fv = mesh.uv[t * 6 + 1]! * a + mesh.uv[t * 6 + 3]! * b + mesh.uv[t * 6 + 5]! * c, fw = mesh.fdim[t * 2]!, fh = mesh.fdim[t * 2 + 1]!;
    let r = m.c[0], g = m.c[1], bl = m.c[2], glow = 0, ink = 0;
    const edge = Math.min(fu, fv, fw - fu, fh - fv), big = Math.min(fw, fh);
    switch (m.kind) {
      case M_PANEL: {
        if (big > 0.5) {
          const st = Math.max(0.55, big > 1.6 ? 0.95 : 0.7), q = Math.abs(((fu + st * 0.5) % st) - st * 0.5) , q2 = Math.abs(((fv + st * 0.31) % (st * 1.2)) - st * 0.6);
          if (fw > st * 1.4 && edge > 0.05 && q < 0.022) ink = 0.55;
          if (fh > st * 1.7 && edge > 0.05 && Math.abs(q2) < 0.02) ink = 0.55;
          const du = Math.min(fu, fw - fu), dv = Math.min(fv, fh - fv);
          if (Math.hypot(du - 0.14, dv - 0.14) < 0.04) ink = 0.6;
          // Отдельные панели чуть другого тона.
          const id = hash(Math.floor((fu + st * 0.5) / st), Math.floor(fv / st), fw * 7.7 + fh); const k = 0.94 + id * 0.11; r *= k; g *= k; bl *= k;
        }
        break;
      }
      case M_HAZARD: { if ((((fu + fv) * 2.6) % 1 + 1) % 1 < 0.5) { r = 0.13; g = 0.13; bl = 0.16; } break; }
      case M_GRILL: { const q = (fv * 7) % 1; if (q < 0.42 && edge > 0.03) { r *= 0.42; g *= 0.42; bl *= 0.46; } break; }
      case M_TREAD: { const q = (fu * 4.2) % 1; if (q < 0.34) { r *= 0.5; g *= 0.5; bl *= 0.52; } break; }
      case M_BOLT: { const du = Math.min(fu, fw - fu), dv = Math.min(fv, fh - fv); if (Math.hypot(du - 0.1, dv - 0.1) < 0.045) { r *= 0.45; g *= 0.45; bl *= 0.45; } break; }
      case M_CROSS: { const cu = Math.abs(fu - fw / 2), cv = Math.abs(fv - fh / 2), k = big; if ((cu < k * 0.11 && cv < k * 0.32) || (cv < k * 0.11 && cu < k * 0.32)) { r = m.g![0]; g = m.g![1]; bl = m.g![2]; glow = 0.25; } break; }
      case M_EMBLEM: { // молния
        const cu = (fu - fw / 2) / big, cv = (fv - fh / 2) / big; const zig = cv > 0 ? cu - cv * 0.28 + 0.04 : cu - cv * 0.28 - 0.04; const wd = 0.16 * (1 - Math.abs(cv) * 1.7) + 0.02;
        if (Math.abs(cv) < 0.36 && Math.abs(zig) < wd) { r = m.g![0]; g = m.g![1]; bl = m.g![2]; glow = 0.5; } break;
      }
      case M_GLOW: glow = 1; break;
      case M_ROCK: { const n = vnoise(mxp * 2.2, myp * 2.2, z * 2.2); const k = 0.82 + n * 0.32; r *= k; g *= k; bl *= k; break; }
      case M_LEAF: { const n = vnoise(mxp * 5 + 3, myp * 5, z * 5); const k = n > 0.6 ? 1.22 : n < 0.36 ? 0.8 : 1; r *= k; g *= k; bl *= k; break; }
      case M_GLASS: { const k = 0.75 + 0.6 * sm(0.3, 0.9, (fu + fv * 0.6) % 1.3); r *= k; g *= k; bl *= k; break; }
    }
    if (glow < 1) {
      // Потёртости на рёбрах и пятна грязи.
      const nse = vnoise(mxp * 3.1, myp * 3.1, z * 3.1);
      if (m.kind !== M_ROCK && m.kind !== M_LEAF && m.kind !== M_TREAD) {
        const wear = edge < 0.045 ? 0.16 + 0.2 * nse : 0; r += wear * (1 - r) * 0.7; g += wear * (1 - g) * 0.7; bl += wear * (1 - bl) * 0.65;
        const gr = 1 - 0.16 * sm(0.55, 0.85, nse); r *= gr; g *= gr; bl *= gr;
      }
      if (dust > 0 && z < 0.7) { const k = dust * (1 - z / 0.7) * (0.55 + nse * 0.6); r += (0.72 - r) * k; g += (0.6 - g) * k; bl += (0.44 - bl) * k; }
    }
    // Свет.
    let nd = nx * L[0] + ny * L[1] + nz * L[2], lit = 0;
    if (nd > 0.02) {
      const rx = mxp * cp - myp * sp, ry = mxp * sp + myp * cp, qx = (rx * U[0]! + ry * U[1]! - lx0) * LS + 2, qy = (rx * V[0]! + ry * V[1]! + z * V[2]! - ly0) * LS + 2, ld = rx * L[0] + ry * L[1] + z * L[2];
      const lim = ld + bias, q0 = (qy | 0) * LW + (qx | 0), q1 = ((qy + 1.1) | 0) * LW + ((qx - 0.7) | 0), q2 = ((qy - 0.7) | 0) * LW + ((qx + 1.1) | 0);
      lit = ((lz[q0]! <= lim ? 1 : 0) + (lz[q1]! <= lim ? 1 : 0) + (lz[q2]! <= lim ? 1 : 0)) / 3;
    }
    nd = Math.max(0, nd);
    const tone = (0.5 * sm(0.08, 0.2, nd) + 0.32 * sm(0.42, 0.54, nd) + 0.18 * sm(0.76, 0.9, nd)) * lit, amb = 0.52 + 0.13 * nz + 0.05 * ny;
    const kr = (amb * 0.88 + tone * 0.62) * lightK, kg = (amb * 0.88 + tone * 0.58) * lightK, kb = (amb * 1.02 + tone * 0.47) * lightK;
    if (glow < 1) {
      const hx = L[0], hy = L[1] + gz, hz = L[2] + gy, hl = Math.hypot(hx, hy, hz), sdot = (nx * hx + ny * hy + nz * hz) / hl, spec = m.spec * lit * sm(0.965, 0.985, sdot);
      const q = 1 - glow; r = r * (kr * q + glow * 1.1) + spec; g = g * (kg * q + glow * 1.1) + spec; bl = bl * (kb * q + glow * 1.1) + spec;
    } else { const f = (0.86 + 0.2 * sm(0.0, 0.16, edge)) * (big > 1 && fh < 90 ? 1.06 - 0.3 * (fv / fh) : 1); r *= f; g *= f; bl *= f; }
    if (ink) { r += (INK[0] - r) * ink; g += (INK[1] - g) * ink; bl += (INK[2] - bl) * ink; }
    R[p * 3] = r; R[p * 3 + 1] = g; R[p * 3 + 2] = bl; E[p] = glow >= 1 ? 1 : glow > 0.3 ? 0.5 : 0;
  }

  // Контур: снаружи силуэта и на границах деталей.
  const A = new Uint8Array(W * H), wo = outline * ss, wi = Math.max(1, outline * 0.62 * ss), eps = 0.05, K = new Float32Array(W * H), margin = Math.ceil(wo) + 1;
  const ring = (rad: number, dirs: number): Int32Array => { const q = new Set<number>(); for (let k = 0; k < dirs; k++) { const a = (k / dirs) * 6.2832; q.add(Math.round(Math.sin(a) * rad) * W + Math.round(Math.cos(a) * rad)); } return Int32Array.from(q); };
  const disk = Int32Array.from(new Set([...ring(wo, 16), ...ring(wo * 0.6, 10), ...ring(1, 8)])), oi = ring(wi, 8), pb = new Int32Array(W * H), part = Int32Array.from(mesh.part), nd = disk.length, ni = oi.length;
  for (let p = 0; p < W * H; p++) { const t = ib[p]!; if (t >= 0) { pb[p] = part[t]!; A[p] = 1; } }
  for (let y = margin; y < H - margin; y++) for (let p = y * W + margin, e = y * W + W - margin; p < e; p++) {
    const pt = pb[p]!;
    if (!pt) continue;
    const a = pb[p + 1]!, b = pb[p - 1]!, c = pb[p + W]!, d = pb[p - W]!;
    if (!a || !b || !c || !d) for (let i = 0; i < nd; i++) { const q = p + disk[i]!; if (!pb[q]) K[q] = 1; } // силуэт утолщаем наружу
    const z = zb[p]!;
    let k = 0;
    for (let i = 0; i < ni; i++) {
      const q = p + oi[i]!, o = pb[q]!;
      if (!o) continue;
      const dz = zb[q]! - z;
      if (o !== pt) { if (dz > eps) { const v = dz > 0.16 ? 0.92 : 0.7; if (v > k) k = v; } } else if (dz > 0.35 && k < 0.7) k = 0.7;
    }
    if (!k && ((a && a !== pt && zb[p + 1]! >= z) || (b && b !== pt && zb[p - 1]! >= z) || (c && c !== pt && zb[p + W]! >= z) || (d && d !== pt && zb[p - W]! >= z))) k = 0.6;
    if (k) K[p] = E[p] === 1 ? k * 0.55 : k;
  }

  const inv = 1 / (ss * ss), gl = new Float32Array(w * h * 3), F = new Float32Array(w * h * 4);
  let hasGlow = false;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, al = 0, er = 0, eg = 0, eb = 0;
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
      const p = (y * ss + j) * W + x * ss + i, k = K[p]!;
      if (A[p]) { r += R[p * 3]! * (1 - k) + INK[0] * k; g += R[p * 3 + 1]! * (1 - k) + INK[1] * k; b += R[p * 3 + 2]! * (1 - k) + INK[2] * k; al++; if (E[p]) { const e = E[p]! * (1 - k); er += R[p * 3]! * e; eg += R[p * 3 + 1]! * e; eb += R[p * 3 + 2]! * e; } }
      else if (k) { r += INK[0]; g += INK[1]; b += INK[2]; al++; }
    }
    const q = (y * w + x) * 4; F[q] = r * inv; F[q + 1] = g * inv; F[q + 2] = b * inv; F[q + 3] = al * inv;
    if (er + eg + eb > 0) { hasGlow = true; const n = y * w + x; gl[n * 3] = er * inv; gl[n * 3 + 1] = eg * inv; gl[n * 3 + 2] = eb * inv; }
  }
  if (hasGlow) {
    const rad = Math.max(1, Math.round(o.scale / 14));
    for (let c = 0; c < 3; c++) { let ch: Float32Array = new Float32Array(w * h); for (let i = 0; i < w * h; i++) ch[i] = gl[i * 3 + c]!; ch = blur(blur(ch, w, h, rad), w, h, rad); for (let i = 0; i < w * h; i++) gl[i * 3 + c] = ch[i]!; }
  }
  for (let i = 0; i < w * h; i++) {
    let r = F[i * 4]!, g = F[i * 4 + 1]!, b = F[i * 4 + 2]!, a = F[i * 4 + 3]!;
    if (hasGlow) { const k = 0.4 + 0.35 * (1 - a), e = Math.max(gl[i * 3]!, gl[i * 3 + 1]!, gl[i * 3 + 2]!) * 0.55; r += gl[i * 3]! * k; g += gl[i * 3 + 1]! * k; b += gl[i * 3 + 2]! * k; a = Math.max(a, Math.min(1, e)); r = Math.min(r, a); g = Math.min(g, a); b = Math.min(b, a); }
    if (sh) { const s = sh[i]! * 0.4 * (1 - a); r += 0.227 * s; g += 0.149 * s; b += 0.133 * s; a += s; }
    if (a <= 0.003) continue;
    out.data[i * 4] = (r / a) * 255; out.data[i * 4 + 1] = (g / a) * 255; out.data[i * 4 + 2] = (b / a) * 255; out.data[i * 4 + 3] = a * 255;
  }
  return out;
}
function blur(a: Float32Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(w * h), o = new Float32Array(w * h), k = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) { let s = 0; for (let x = -r; x <= r; x++) s += a[y * w + Math.max(0, Math.min(w - 1, x))]!; for (let x = 0; x < w; x++) { t[y * w + x] = s * k; s += a[y * w + Math.min(w - 1, x + r + 1)]! - a[y * w + Math.max(0, x - r)]!; } }
  for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y <= r; y++) s += t[Math.max(0, Math.min(h - 1, y)) * w + x]!; for (let y = 0; y < h; y++) { o[y * w + x] = s * k; s += t[Math.min(h - 1, y + r + 1) * w + x]! - t[Math.max(0, y - r) * w + x]!; } }
  return o;
}

/** Растеризация с z-буфером: номер треугольника и барицентрические координаты в каждом пикселе. */
function rasterG(X: Float32Array, Y: Float32Array, D: Float32Array, nt: number, vis: Uint8Array, zb: Float32Array, ib: Int32Array, b0: Float32Array, b1: Float32Array, W: number, H: number): void {
  for (let t = 0; t < nt; t++) {
    if (!vis[t]) continue;
    const i = t * 3, ax = X[i]!, ay = Y[i]!, bx = X[i + 1]!, by = Y[i + 1]!, cx = X[i + 2]!, cy = Y[i + 2]!, ar = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (ar < 1e-7 && ar > -1e-7) continue;
    const inv = 1 / ar, x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx))), y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
    const ux = (by - cy) * inv, uy = (cx - bx) * inv, vx = (cy - ay) * inv, vy = (ax - cx) * inv, dc = D[i + 2]!, da = D[i]! - dc, db = D[i + 1]! - dc;
    const px = x0 + 0.5, py = y0 + 0.5;
    let ur = ((bx - px) * (cy - py) - (by - py) * (cx - px)) * inv, vr = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) * inv;
    for (let y = y0; y <= y1; y++, ur += uy, vr += vy) {
      let u = ur, v = vr, p = y * W + x0, seen = false;
      for (let x = x0; x <= x1; x++, p++, u += ux, v += vx) {
        if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) { if (seen) break; continue; }
        seen = true;
        const z = da * u + db * v + dc;
        if (z > zb[p]!) { zb[p] = z; ib[p] = t; b0[p] = u; b1[p] = v; }
      }
    }
  }
}
/** Только глубина (карта теней) или, без глубины, маска покрытия. */
function rasterZ(X: Float32Array, Y: Float32Array, D: Float32Array | null, nt: number, vis: Uint8Array | null, zb: Float32Array, W: number, H: number): void {
  for (let t = 0; t < nt; t++) {
    if (vis && !vis[t]) continue;
    const i = t * 3, ax = X[i]!, ay = Y[i]!, bx = X[i + 1]!, by = Y[i + 1]!, cx = X[i + 2]!, cy = Y[i + 2]!, ar = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (ar < 1e-7 && ar > -1e-7) continue;
    const inv = 1 / ar, x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx))), y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
    const ux = (by - cy) * inv, uy = (cx - bx) * inv, vx = (cy - ay) * inv, vy = (ax - cx) * inv, dc = D ? D[i + 2]! : 1, da = D ? D[i]! - dc : 0, db = D ? D[i + 1]! - dc : 0;
    const px = x0 + 0.5, py = y0 + 0.5;
    let ur = ((bx - px) * (cy - py) - (by - py) * (cx - px)) * inv, vr = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) * inv;
    for (let y = y0; y <= y1; y++, ur += uy, vr += vy) {
      let u = ur, v = vr, p = y * W + x0, seen = false;
      for (let x = x0; x <= x1; x++, p++, u += ux, v += vx) {
        if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) { if (seen) break; continue; }
        seen = true;
        const z = da * u + db * v + dc;
        if (z > zb[p]!) zb[p] = z;
      }
    }
  }
}
