import { part } from '../sim/catalog.ts';
import { FOREST, H, N, ROCK, W, cellOf } from '../sim/grid.ts';
import { Rng } from '../sim/rng.ts';
import type { Building, Side, Unit, World, WorldEvent } from '../sim/world.ts';
import { TICK } from '../sim/world.ts';
import { drawSpr, type Atlas } from './atlas.ts';
import { BAKE, DISH_DIRS, FLAG_FRAMES, HEAD_DIRS, ROCKS, SCAFFOLD, TREES, WORKER_DIRS, WORKER_FRAMES, WRECK_DIRS } from './atlas-spec.ts';
import { Fx } from './fx.ts';
import { BOUNDS, GPX, OUTSIDE, fromR, paintGround, toR } from './ground.ts';
import { GY, GZ, VIEW_YAW } from './ink.ts';
import type { RobotBank } from './robots.ts';
import { DIM, FRAMES, TURRET_Z } from './units.ts';

const TAU = Math.PI * 2, mod = (a: number, n: number): number => ((a % n) + n) % n;
const FM = 36; // поле тумана вокруг карты, чтобы затемнение не обрывалось на границе
interface Anim { dist: number; dust: number; recoil: number; seen: number; x: number; y: number; smoke: number }
interface Prop { rx: number; ry: number; key: string; k: number }
interface Item { y: number; draw: () => void }
export type Pick = { kind: 'unit'; u: Unit } | { kind: 'building'; b: Building } | { kind: 'deposit'; id: number } | null;

/** Диметрическая сцена на Canvas 2D: сортировка по глубине, интерполяция 20 Гц симуляции, туман, эффекты. */
export class Scene {
  canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; atlas: Atlas; bank: RobotBank; fx = new Fx();
  world!: World; viewer: Side | -1 = 0; pickId = 0;
  cam = { rx: 0, ry: 0, z: 34, trx: 0, try_: 0, tz: 34 };
  dpr = 1; vw = 0; vh = 0; stats = { ms: 0, items: 0 };
  private ground: HTMLCanvasElement | null = null; private decal!: HTMLCanvasElement; private dg!: CanvasRenderingContext2D; private decalT = 0;
  private props: Prop[] = []; private anim = new Map<number, Anim>(); private fog = new Float32Array(N); private fogC: HTMLCanvasElement; private fogG: CanvasRenderingContext2D; private fogIm: ImageData; private fogT = 0; private t = 0;

  private get me(): Side { return (this.viewer < 0 ? 0 : this.viewer) as Side; }
  constructor(canvas: HTMLCanvasElement, atlas: Atlas, bank: RobotBank) {
    this.canvas = canvas; this.g = canvas.getContext('2d', { alpha: false })!; this.atlas = atlas; this.bank = bank;
    this.fogC = document.createElement('canvas'); this.fogC.width = W + FM * 2; this.fogC.height = H + FM * 2; this.fogG = this.fogC.getContext('2d')!; this.fogIm = this.fogG.createImageData(W + FM * 2, H + FM * 2);
  }
  setWorld(w: World, viewer: Side | -1): void {
    this.world = w; this.viewer = viewer; this.anim.clear(); this.fx.clear(); this.pickId = 0;
    this.ground = paintGround(w.map);
    this.decal = document.createElement('canvas'); this.decal.width = this.ground.width; this.decal.height = this.ground.height; this.dg = this.decal.getContext('2d', { alpha: false })!; this.dg.drawImage(this.ground, 0, 0);
    this.props = [];
    const r = new Rng(w.map.seed * 13 + 1), T = w.map.grid.type;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const c = T[y * W + x]!; if (c !== FOREST && c !== ROCK) continue;
      const inner = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => { const u = x + dx!, v = y + dy!; return u < 0 || v < 0 || u >= W || v >= H || T[v * W + u] === c; });
      if (inner && r.chance(c === ROCK ? 0.3 : 0.12)) continue;
      const [rx, ry] = toR(x + 0.5 + r.range(-0.28, 0.28), y + 0.5 + r.range(-0.28, 0.28));
      this.props.push({ rx, ry, key: c === FOREST ? 'tree' + r.int(0, TREES - 1) : 'rock' + r.int(0, ROCKS - 1), k: r.range(0.86, 1.14) * (c === ROCK ? 1.12 : 1) });
    }
    this.props.sort((a, b) => a.ry - b.ry);
    this.fog.fill(viewer < 0 ? 0 : 0.5); this.updateFog(true);
    this.resize(); this.cam.tz = this.cam.z = this.vw / 53;
    const h = w.map.hq[this.me];
    if (viewer < 0) { this.cam.tz = this.cam.z = Math.max(this.minZ(), this.vw / 88); this.lookAt(W / 2, H / 2, true); } else this.lookAt(h.x + 12, h.y + 6, true);
  }
  resize(): void {
    const r = this.canvas.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
    this.vw = Math.max(320, r.width); this.vh = Math.max(240, r.height); this.dpr = d;
    const w = Math.round(this.vw * d), h = Math.round(this.vh * d);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }
  minZ(): number { return Math.max(9, this.vw / 122); }
  // Камера хранится в повёрнутых единицах; экран = (r − cam)·z.
  lookAt(x: number, y: number, snap = false): void { const [rx, ry] = toR(x, y); this.cam.trx = rx; this.cam.try_ = ry; this.clamp(); if (snap) { this.cam.rx = this.cam.trx; this.cam.ry = this.cam.try_; } }
  pan(dx: number, dy: number, snap = false): void { this.cam.trx += dx / this.cam.z; this.cam.try_ += dy / (this.cam.z * GY); this.clamp(); if (snap) { this.cam.rx = this.cam.trx; this.cam.ry = this.cam.try_; } }
  zoom(f: number, sx = this.vw / 2, sy = this.vh / 2): void {
    const c = this.cam, z = Math.max(this.minZ(), Math.min(72, c.tz * f)), k = 1 / c.tz - 1 / z;
    c.trx += (sx - this.vw / 2) * k; c.try_ += ((sy - this.vh / 2) * k) / GY; c.tz = z; this.clamp();
  }
  private clamp(): void { const c = this.cam, hx = Math.min((this.vw / 2 / c.tz) * 0.8, 50), hy = Math.min((this.vh / 2 / c.tz / GY) * 0.72, 40); c.trx = Math.max(BOUNDS.x0 + hx, Math.min(BOUNDS.x1 - hx, c.trx)); c.try_ = Math.max(BOUNDS.y0 + hy, Math.min(BOUNDS.y1 - hy, c.try_)); }
  X(rx: number): number { return (rx - this.cam.rx) * this.cam.z + this.vw / 2; }
  Y(ry: number, z = 0): number { return (ry - this.cam.ry) * this.cam.z * GY - z * this.cam.z * GZ + this.vh / 2; }
  screen(x: number, y: number, z = 0): [number, number] { const [rx, ry] = toR(x, y); return [this.X(rx), this.Y(ry, z)]; }
  toWorld(sx: number, sy: number): [number, number] { return fromR((sx - this.vw / 2) / this.cam.z + this.cam.rx, (sy - this.vh / 2) / (this.cam.z * GY) + this.cam.ry); }
  onScreen(x: number, y: number, m = 60): boolean { const [a, b] = this.screen(x, y); return a > -m && b > -m && a < this.vw + m && b < this.vh + m; }
  visible(x: number, y: number): boolean { return this.viewer < 0 || this.world.sees(this.me, x, y); }

  pick(sx: number, sy: number): Pick {
    let best: Pick = null, bd = 30;
    for (const u of this.world.units) { if (this.viewer >= 0 && u.side !== this.viewer && !this.visible(u.x, u.y)) continue; const [x, y] = this.screen(u.x, u.y, 0.8), d = Math.hypot(x - sx, y - sy) / Math.max(0.8, u.r); if (d < bd) { bd = d; best = { kind: 'unit', u }; } }
    if (best) return best;
    for (const b of this.world.buildings) { const [x, y] = this.screen(b.x, b.y, b.r * 0.4); if (Math.hypot(x - sx, (y - sy) * 1.3) < b.r * this.cam.z * 1.1) return { kind: 'building', b }; }
    for (const d of this.world.deposits) { const [x, y] = this.screen(d.x, d.y, 0.4); if (Math.hypot(x - sx, y - sy) < 1.8 * this.cam.z) return { kind: 'deposit', id: d.id }; }
    return null;
  }

  /** Превращает события симуляции в эффекты; вызывается после каждого шага. */
  onEvents(ev: readonly WorldEvent[], sound: (k: string, x: number, y: number, big: boolean) => void): void {
    for (const e of ev) {
      if (e.t === 'info' || e.t === 'spawn') continue;
      if (!this.visible(e.x, e.y) && !(e.t === 'shot' && this.visible(e.tx, e.ty))) continue;
      const near = this.onScreen(e.x, e.y, 260), [rx, ry] = toR(e.x, e.y);
      if (e.t === 'shot') {
        const s = this.world.byId.get(e.src), [tx, ty] = toR(e.tx, e.ty), ang = Math.atan2(e.ty - e.y, e.tx - e.x) - VIEW_YAW;
        let z = 1.9, x = rx, y = ry, big = 1;
        if (s && 'design' in s) { const k = DIM[s.design.chassis]!.k; z = TURRET_Z[s.design.chassis]! + 0.5 * k + (s.design.drive === 'legs' ? 0.32 * k : 0); const [ux, uy] = toR(s.x, s.y), l = (s.design.weapon === 'longgun' || s.design.weapon === 'railgun' ? 1.95 : 1.4) * k; x = ux + Math.cos(ang) * l; y = uy + Math.sin(ang) * l; big = k; const a = this.anim.get(s.id); if (a) a.recoil = 1; }
        const sa = Math.atan2(Math.sin(ang) * GY, Math.cos(ang));
        if (near) {
          if (e.kind === 'flame') this.fx.flame(x, y, z, tx, ty);
          else if (e.kind === 'beam' || e.kind === 'rail') { this.fx.beam(x, y, z, tx, ty, 0.9, e.side, e.kind === 'rail'); this.fx.muzzle(x, y, z, sa, 0.5 * big, e.kind === 'rail' ? 2 : e.side); }
          else { this.fx.muzzle(x, y, z, e.kind === 'arc' ? -1.1 * Math.sign(Math.cos(sa) || 1) + (Math.cos(sa) < 0 ? Math.PI : 0) : sa, (e.kind === 'bullet' ? 0.4 : 0.85) * big, e.side); if (e.kind === 'arc' || e.kind === 'shell') this.fx.puffs(x, y, z, 1, 0.55 * big, 0.7); }
        }
        sound('shot:' + e.kind, e.x, e.y, big > 1.5);
      } else if (e.t === 'hit') {
        if (near) { if (e.kind === 'bullet' || e.kind === 'flame') this.fx.sparks(rx, ry, 0.8, e.kind === 'bullet' ? 3 : 1, 0.6); else if (e.kind === 'beam') this.fx.sparks(rx, ry, 0.9, 4, 0.7, e.side === 0 ? 1 : 0); else { this.fx.boom(rx, ry, 0.6, e.kind === 'arc' ? 1.7 : e.big ? 1.15 : 0.7, e.kind); if (e.kind === 'arc') { this.scorch(rx, ry, 1.5); this.fx.chunks(rx, ry, 0.3, 5, 0.8, 2); this.fx.shake = Math.min(1, this.fx.shake + 0.25); } } }
        if (e.kind !== 'beam' && e.kind !== 'flame') sound('hit:' + e.kind, e.x, e.y, e.big);
      } else if (e.t === 'death') {
        const s = e.worker ? 1 : 0.9 + e.size * 0.75;
        if (near) { this.fx.boom(rx, ry, 0.7, s); this.fx.chunks(rx, ry, 0.7, Math.round(6 + s * 5), 0.6 + s * 0.3, e.side); this.fx.shake = Math.min(1, this.fx.shake + s * 0.14); }
        this.scorch(rx, ry, s * 1.15); sound('death', e.x, e.y, s > 1.7);
      } else {
        if (near) { for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU; this.fx.boom(rx + Math.cos(a) * e.size * 0.55, ry + Math.sin(a) * e.size * 0.4, 0.6 + (i % 3) * 0.8, 1 + e.size * 0.35); } this.fx.chunks(rx, ry, 1.6, 26, 1.3, e.side); this.fx.puffs(rx, ry, 1, 12, e.size * 0.6, 2.4); this.fx.shake = 1; }
        this.scorch(rx, ry, e.size * 1.2); sound('collapse', e.x, e.y, true);
      }
    }
  }
  private scorch(rx: number, ry: number, s: number): void {
    const g = this.dg, x = (rx - BOUNDS.x0) * GPX, y = (ry - BOUNDS.y0) * GY * GPX, R = s * GPX * 1.25;
    g.save(); g.translate(x, y); g.scale(1, GY); const q = g.createRadialGradient(0, 0, 0, 0, 0, R); q.addColorStop(0, 'rgba(46,32,28,.5)'); q.addColorStop(0.55, 'rgba(66,46,36,.26)'); q.addColorStop(1, 'rgba(80,54,38,0)'); g.fillStyle = q; g.fillRect(-R, -R, R * 2, R * 2);
    g.fillStyle = 'rgba(40,28,26,.2)'; for (let i = 0; i < 9; i++) { const a = i * 2.4 + rx * 7, q2 = R * (0.18 + ((i * 37) % 10) * 0.045); g.beginPath(); g.arc(Math.cos(a) * q2, Math.sin(a) * q2, R * (0.08 + ((i * 53) % 7) * 0.022), 0, 7); g.fill(); } g.restore();
  }
  private track(u: Unit, rx: number, ry: number): void {
    const g = this.dg, k = u.kind === 'worker' ? 0.8 : DIM[u.design.chassis]!.k, a = u.heading - VIEW_YAW, ox = -Math.sin(a) * 0.52 * k, oy = Math.cos(a) * 0.52 * k, heavy = u.kind === 'bot' && u.design.drive === 'tracks';
    if (u.kind === 'bot' && u.design.drive === 'legs') { g.fillStyle = 'rgba(112,80,52,.16)'; for (const s of [-1, 1]) { g.beginPath(); g.ellipse((rx + ox * s - BOUNDS.x0) * GPX, (ry + oy * s - BOUNDS.y0) * GY * GPX, 0.2 * k * GPX, 0.12 * k * GPX, 0, 0, 7); g.fill(); } return; }
    g.strokeStyle = heavy ? 'rgba(112,78,50,.13)' : 'rgba(120,86,56,.09)'; g.lineWidth = GPX * (heavy ? 0.42 : 0.2) * k; g.beginPath();
    const L = 0.62;
    for (const s of [-1, 1]) { const x = (rx + ox * s - BOUNDS.x0) * GPX, y = (ry + oy * s - BOUNDS.y0) * GY * GPX; g.moveTo(x, y); g.lineTo(x - Math.cos(a) * L * GPX, y - Math.sin(a) * L * GPX * GY); }
    g.stroke();
  }
  private updateFog(snap: boolean): void {
    const D = this.fogIm.data, S = this.viewer < 0 ? null : this.world.sides[this.me], f = this.fog, WW = W + FM * 2;
    if (!S || !this.world.cfg.fog) { D.fill(0); this.fogG.putImageData(this.fogIm, 0, 0); return; }
    for (let i = 0; i < N; i++) { const want = S.vis[i] ? 0 : S.explored[i] ? 0.34 : 0.62; f[i] = snap ? want : f[i]! + (want - f[i]!) * 0.28; }
    for (let y = -FM; y < H + FM; y++) for (let x = -FM; x < W + FM; x++) {
      const cx = Math.max(0, Math.min(W - 1, x)), cy = Math.max(0, Math.min(H - 1, y)), i = cy * W + cx, l = cx ? i - 1 : i, r = cx < W - 1 ? i + 1 : i, u = cy ? i - W : i, d = cy < H - 1 ? i + W : i;
      const a = f[i]! * 0.36 + (f[l]! + f[r]! + f[u]! + f[d]!) * 0.16, o = ((y + FM) * WW + x + FM) * 4;
      D[o] = 22; D[o + 1] = 27; D[o + 2] = 46; D[o + 3] = a * 255;
    }
    this.fogG.putImageData(this.fogIm, 0, 0);
  }

  render(dt: number, alpha: number, speed: number): void {
    const t0 = performance.now(), g = this.g, w = this.world, c = this.cam, A = this.atlas; this.t += dt;
    const e = 1 - Math.exp(-dt * 13); c.rx += (c.trx - c.rx) * e; c.ry += (c.try_ - c.ry) * e; c.z += (c.tz - c.z) * e;
    this.fx.step(dt * Math.max(speed ? 1 : 0, Math.min(2, speed)));
    this.fogT += dt; if (this.fogT > 0.08) { this.fogT = 0; this.updateFog(false); }
    this.decalT += dt * speed; if (this.decalT > 4) { this.decalT = 0; if (this.ground) { this.dg.globalAlpha = 0.055; this.dg.drawImage(this.ground, 0, 0); this.dg.globalAlpha = 1; } }
    // Рисуем в физических пикселях: спрайты и эффекты получают масштаб с учётом плотности экрана.
    const d = this.dpr, Z = c.z * d, vw = this.vw * d, vh = this.vh * d, sh = this.fx.shake * this.fx.shake * 7 * d, ox = Math.sin(this.t * 61) * sh, oy = Math.cos(this.t * 53) * sh;
    const X = (rx: number): number => (rx - c.rx) * Z + vw / 2 + ox, Y = (ry: number, z: number): number => (ry - c.ry) * Z * GY - z * Z * GZ + vh / 2 + oy, K = Z / BAKE;
    g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'low'; g.fillStyle = OUTSIDE; g.fillRect(0, 0, vw, vh);
    if (this.ground) {
      const kx = GPX / Z, gx = (-ox - vw / 2) / Z + c.rx - BOUNDS.x0, gy = ((-oy - vh / 2) / Z + (c.ry - BOUNDS.y0) * GY), GW = this.ground.width, GH = this.ground.height;
      const x0 = Math.max(0, gx * GPX), y0 = Math.max(0, gy * GPX), x1 = Math.min(GW, gx * GPX + vw * kx), y1 = Math.min(GH, gy * GPX + vh * kx);
      if (x1 > x0 && y1 > y0) g.drawImage(this.decal, x0, y0, x1 - x0, y1 - y0, (x0 - gx * GPX) / kx, (y0 - gy * GPX) / kx, (x1 - x0) / kx, (y1 - y0) / kx);
    }
    this.fx.draw(g, X, (y, z) => Y(y, z), Z, true, vw, vh);
    const items: Item[] = [], bars: (() => void)[] = [], put = (y: number, draw: () => void): void => { items.push({ y, draw }); };
    const spr = (key: string, x: number, y: number, k = K): void => { const s = A.get(key); if (s) drawSpr(g, s, x, y, k); };
    const m = 5 * Z, inView = (x: number, y: number): boolean => x > -m && y > -m * 0.6 && x < vw + m && y < vh + m;
    for (const q of w.wrecks) { const [rx, ry] = toR(q.x, q.y), x = X(rx), y = Y(ry, 0); if (!inView(x, y)) continue; const z = q.size > 1.2 ? 2 : q.size > 0.85 ? 1 : 0; put(ry - 0.4, () => { g.globalAlpha = Math.min(1, (130 - (w.time - q.t)) / 6); spr(`wreck${q.side}_${z}_${mod(q.id, WRECK_DIRS)}`, x, y); g.globalAlpha = 1; }); }
    for (const q of w.deposits) { const [rx, ry] = toR(q.x, q.y), x = X(rx), y = Y(ry, 0); if (inView(x, y)) { const f = q.left / q.amount; put(ry, () => spr(`${q.kind}${f > 0.55 ? 0 : f > 0.15 ? 1 : 2}`, x, y, K * (q.home < 0 && q.kind === 'metal' ? 1.3 : 1.12))); } }
    for (const b of w.buildings) this.building(b, X, Y, K, Z, inView, put, bars, spr);
    const live = this.viewer;
    for (const u of w.units) {
      const an = this.anim.get(u.id) ?? { dist: u.id * 0.37, dust: 0, recoil: 0, seen: 0, x: u.x, y: u.y, smoke: 0 }; if (!an.seen) this.anim.set(u.id, an);
      const ux = u.px + (u.x - u.px) * alpha, uy = u.py + (u.y - u.py) * alpha, mv = Math.hypot(ux - an.x, uy - an.y); an.x = ux; an.y = uy; an.seen = this.t; an.recoil = Math.max(0, an.recoil - dt * 6);
      if (mv < 1.5) an.dist += mv;
      if (live >= 0 && u.side !== live && !this.visible(u.x, u.y)) continue;
      const [rx, ry] = toR(ux, uy), x = X(rx), y = Y(ry, 0);
      if (mv > 0.001 && mv < 1.5) { an.dust += mv; if (an.dust > 0.62) { an.dust = 0; this.track(u, rx, ry); if (inView(x, y) && (u.r > 0.9 || rnd() < 0.5)) this.fx.dust(rx - Math.cos(u.heading - VIEW_YAW) * u.r, ry - Math.sin(u.heading - VIEW_YAW) * u.r * 0.9, 0.35 + u.r * 0.35); } }
      if (inView(x, y)) this.unit(u, an, x, y, ry, rx, K, Z, dt, put, bars, spr);
    }
    if (this.anim.size > w.units.length + 60) for (const [id, a] of this.anim) if (this.t - a.seen > 1) this.anim.delete(id);
    // Деревья и камни отсортированы заранее; берём только видимую полосу.
    const top = c.ry - vh / 2 / (Z * GY) - 3, bot = c.ry + vh / 2 / (Z * GY) + 6; let lo = 0, hi = this.props.length;
    while (lo < hi) { const q = (lo + hi) >> 1; if (this.props[q]!.ry < top) lo = q + 1; else hi = q; }
    items.sort((a, b) => a.y - b.y); let j = 0, np = 0;
    const prop = (p: Prop): void => { const x = X(p.rx); if (x < -3 * Z || x > vw + 3 * Z) return; np++; spr(p.key, x, Y(p.ry, 0), K * p.k); };
    for (let i = lo; i < this.props.length; i++) { const p = this.props[i]!; if (p.ry > bot) break; while (j < items.length && items[j]!.y <= p.ry) items[j++]!.draw(); prop(p); }
    while (j < items.length) items[j++]!.draw();
    this.shots(g, X, Y, Z, alpha);
    this.fx.draw(g, X, (y, z) => Y(y, z), Z, false, vw, vh);
    if (live >= 0 && w.cfg.fog) { // туман — карта 100×60, растянутая аффинно под поворот вида
      const [e0, e1] = toR(-FM, -FM), [ax, ay] = toR(1, 0), [bx, by] = toR(0, 1);
      g.setTransform(ax * Z, ay * Z * GY, bx * Z, by * Z * GY, X(e0), Y(e1, 0)); g.drawImage(this.fogC, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0);
    }
    for (const f of bars) f();
    this.stats.ms = this.stats.ms * 0.9 + (performance.now() - t0) * 0.1; this.stats.items = items.length + np;
  }

  private bar(x: number, y: number, w: number, f: number, col: string): void { const g = this.g, h = Math.max(3, 4 * this.dpr); g.fillStyle = 'rgba(14,18,28,.85)'; g.fillRect(x - w / 2 - 1, y - 1, w + 2, h + 2); g.fillStyle = col; g.fillRect(x - w / 2, y, w * Math.max(0, Math.min(1, f)), h); }
  private building(b: Building, X: (r: number) => number, Y: (r: number, z: number) => number, K: number, Z: number, inView: (x: number, y: number) => boolean, put: (y: number, d: () => void) => void, bars: (() => void)[], spr: (k: string, x: number, y: number, q?: number) => void): void {
    const [rx, ry] = toR(b.x, b.y), x = X(rx), y = Y(ry, 0), g = this.g, s = b.side;
    if (!inView(x, y)) return;
    put(ry + 0.3, () => {
      if (!b.done) { // каркас: здание проявляется снизу вверх по мере стройки
        const i = b.r > 3 ? 2 : b.r > 1.9 ? 1 : 0, q = this.atlas.get(`${b.type}${s}`), k = (b.r + 0.5) / SCAFFOLD[i]!;
        if (q) { const h = q.h * (0.12 + 0.88 * b.progress); g.drawImage(q.img, q.x, q.y + q.h - h, q.w, h, x - q.ax * K, y + (q.h - h - q.ay) * K, q.w * K, h * K); }
        spr('scaffold' + i, x, y, K * Math.min(1.15, k)); return;
      }
      spr(b.type + s, x, y);
      if (b.type === 'hq') { const f = Math.floor(this.t * 7) % FLAG_FRAMES, fx = (s ? -4.4 : 4.4) * Z; spr(`flag${s}_${f}`, x + fx, y - 3.75 * Z, K * 1.25); spr(`dishH${s}_${mod(Math.floor(this.t * 1.6), DISH_DIRS)}`, x, y); }
      else if (b.type === 'radar') spr(`dishR${s}_${mod(Math.floor(this.t * 3), DISH_DIRS)}`, x, y);
      else if (b.type === 'turret' || b.type === 'artillery') spr(`head${b.type === 'turret' ? 'T' : 'A'}${s}_${mod(Math.round(((b.aim - VIEW_YAW) / TAU) * HEAD_DIRS), HEAD_DIRS)}`, x, y);
      if (b.type === 'factory' && b.job) { const p = 0.5 + 0.5 * Math.sin(this.t * 9); g.globalAlpha = 0.25 + 0.35 * p; const q = this.fx.glows[1]!, r = 1.7 * Z; g.drawImage(q, x + (s ? -1.6 : 1.6) * Z - r, y - 1.1 * Z - r, r * 2, r * 2); g.globalAlpha = 1; if (Math.random() < 0.08) this.fx.sparks(rx + (s ? -1.6 : 1.6), ry + 1.2, 1.2, 3, 0.5); }
    });
    if (b.done && b.hp < b.maxHp * 0.5 && Math.random() < (b.hp < b.maxHp * 0.25 ? 0.2 : 0.08)) this.fx.puffs(rx + (Math.random() - 0.5) * b.r, ry, b.r * 0.7, 1, 0.9, 2);
    const near = this.pickId === b.id;
    if (!b.done) bars.push(() => { this.bar(x, y - b.r * 1.5 * Z, b.r * 1.3 * Z, b.progress, '#ffc43a'); if (b.hp < b.maxHp * (0.15 + 0.85 * b.progress) - 2) this.bar(x, y - b.r * 1.5 * Z - 8 * this.dpr, b.r * 1.3 * Z, b.hp / b.maxHp, '#ff6a4a'); });
    else if (b.hp < b.maxHp - 1 || near) bars.push(() => this.bar(x, y - (b.type === 'hq' ? 7.2 : b.r * 1.5 + 1) * Z, b.r * 1.4 * Z, b.hp / b.maxHp, s ? '#ff8a3c' : '#38d6d0'));
    if (b.job && b.done && this.viewer !== 1 - s) bars.push(() => this.bar(x, y - (b.r * 1.5 + 1) * Z + 8 * this.dpr, b.r * 1.0 * Z, b.job ? b.job.progress : 0, '#ffd34a'));
    if (near) put(ry - b.r, () => this.ring(x, y, (b.r + 0.6) * Z, s, b.def.range * Z));
  }
  private ring(x: number, y: number, r: number, s: Side, range: number): void { const g = this.g; g.lineWidth = 2 * this.dpr; g.strokeStyle = s ? '#ffb27a' : '#9ff6ff'; g.beginPath(); g.ellipse(x, y, r, r * GY, 0, 0, 7); g.stroke(); if (range > 1) { g.globalAlpha = 0.4; g.setLineDash([10, 8]); g.beginPath(); g.ellipse(x, y, range, range * GY, 0, 0, 7); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; } }
  private unit(u: Unit, an: Anim, x: number, y: number, ry: number, rx: number, K: number, Z: number, dt: number, put: (y: number, d: () => void) => void, bars: (() => void)[], spr: (k: string, x: number, y: number, q?: number) => void): void {
    const g = this.g, s = u.side, yaw = u.heading - VIEW_YAW;
    if (this.pickId === u.id) put(ry - 1.5, () => this.ring(x, y, (u.r + 0.5) * Z, s, u.kind === 'bot' ? u.st.range * Z : 0));
    if (u.kind === 'worker') {
      const f = Math.floor(an.dist / 0.22), l = u.load > 4 ? (u.loadKind === 'metal' ? '1metal' : '2crystal') : '0none', work = u.phase === 'work' && u.job !== 'flee';
      put(ry, () => spr(`worker${s}_${l[0]}_${mod(Math.round((yaw / TAU) * WORKER_DIRS), WORKER_DIRS)}_${mod(f, WORKER_FRAMES)}`, x, y + (work ? Math.sin(this.t * 16 + u.id) * 0.03 * Z : 0)));
      if (work && Math.random() < dt * 5) this.fx.sparks(rx + Math.cos(yaw) * 1.3, ry + Math.sin(yaw) * 1.3, 0.7, 2, 0.45, u.job === 'mine' && u.loadKind === 'crystal' ? 2 : 0);
    } else {
      const k = DIM[u.design.chassis]!.k, step = u.design.drive === 'legs' ? 0.26 * k : 0.12 * k, frame = Math.floor(an.dist / step), aim = u.aim - VIEW_YAW, bob = u.moving ? Math.sin(an.dist * 5) * 0.025 * k * Z : 0;
      put(ry, () => {
        const h = this.bank.get('hull', u.design, s, yaw, frame), t = this.bank.get('turret', u.design, s, aim, 0), r = an.recoil * 0.13 * k * Z;
        if (h) drawSpr(g, h, x, y + bob, K); if (t) drawSpr(g, t, x - Math.cos(aim) * r, y - Math.sin(aim) * GY * r + bob * 1.4, K);
        if (!h) { g.fillStyle = s ? '#e0642a' : '#1f8f96'; g.beginPath(); g.ellipse(x, y - 0.4 * Z, u.r * Z, u.r * Z * 0.7, 0, 0, 7); g.fill(); }
      });
      if (u.overheated || u.hp < u.maxHp * 0.35) { an.smoke += dt; if (an.smoke > (u.overheated ? 0.22 : 0.45)) { an.smoke = 0; this.fx.puffs(rx, ry, 1.2 * k, 1, 0.42 * k, 0.9); } }
    }
    if (u.hp < u.maxHp - 0.5 || this.pickId === u.id) bars.push(() => this.bar(x, y - (u.kind === 'worker' ? 1.9 : (TURRET_Z[u.design.chassis]! + 1.1 * DIM[u.design.chassis]!.k)) * Z, Math.max(18 * this.dpr, u.r * 1.7 * Z), u.hp / u.maxHp, s ? '#ff8a3c' : u.hp < u.maxHp * 0.3 ? '#ffd34a' : '#38d6d0'));
  }
  private shots(g: CanvasRenderingContext2D, X: (r: number) => number, Y: (r: number, z: number) => number, Z: number, alpha: number): void {
    for (const p of this.world.projectiles) {
      if (!this.visible(p.x, p.y)) continue;
      const u = Math.min(1, (p.t + alpha * TICK) / p.dur), a = Math.max(0, u - (p.kind === 'bullet' ? 0.12 : 0.07) - 0.02), at = (q: number): [number, number] => { const [rx, ry] = toR(p.sx + (p.tx - p.sx) * q, p.sy + (p.ty - p.sy) * q), l = Math.hypot(p.tx - p.sx, p.ty - p.sy); return [X(rx), Y(ry, p.kind === 'arc' ? 1.8 * (1 - q) + 0.2 + Math.sin(q * Math.PI) * l * 0.36 : 1.5 - 0.7 * q)]; };
      if (p.kind === 'flame') continue;
      const [x, y] = at(u), [x0, y0] = at(a), i = this.fx.glows[p.kind === 'plasma' ? 2 : p.side]!;
      if (p.kind === 'arc') {
        const [rx, ry] = toR(p.x, p.y), sx = X(rx), sy = Y(ry, 0); g.fillStyle = 'rgba(50,30,30,.28)'; g.beginPath(); g.ellipse(sx, sy, 0.28 * Z, 0.17 * Z, 0, 0, 7); g.fill();
        g.strokeStyle = 'rgba(90,80,84,.4)'; g.lineWidth = 0.16 * Z; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x, y); g.stroke(); g.fillStyle = '#22242e'; g.beginPath(); g.arc(x, y, 0.2 * Z, 0, 7); g.fill(); const s = 0.5 * Z; g.drawImage(i, x - s / 2, y - s / 2, s, s); continue;
      }
      const s = (p.kind === 'bullet' ? 0.62 : p.kind === 'plasma' ? 1.7 : 1.15) * Z, an = Math.atan2(y - y0, x - x0), len = Math.max(s * 1.3, Math.hypot(x - x0, y - y0) + s);
      g.setTransform(Math.cos(an), Math.sin(an), -Math.sin(an), Math.cos(an), x, y); g.drawImage(i, -len, -s * 0.36, len + s * 0.4, s * 0.72); if (p.kind !== 'bullet') g.drawImage(i, -s * 0.55, -s * 0.5, s, s); g.setTransform(1, 0, 0, 1, 0, 0);
    }
  }
}
const rnd = Math.random;
export const weaponKind = (id: string): string => part('weapon', id).kind;
export { cellOf };
