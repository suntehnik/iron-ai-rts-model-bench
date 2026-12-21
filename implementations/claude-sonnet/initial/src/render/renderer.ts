import type { World, Team, Unit, Building, Deposit, Projectile, FxEvent } from '../sim/types.ts';
import { MAP_W, MAP_H } from '../sim/types.ts';
import { BUILDINGS } from '../sim/data.ts';
import { TW, TH, makeCamera, cellToScreen, screenToCell, clampCamera, panCamera, zoomCameraAt, type Camera } from './iso.ts';
import { buildGround, buildProps, GROUND_OX, GROUND_W, GROUND_H, type Prop } from './terrain.ts';
import { getRobotSprite, getHarvesterSprite, scaleBucket, TEAM_COL, TEAM_GLOW } from './robot.ts';
import { imageFor, oreImage, proceduralSprite, loadBuildingAssets } from './buildings.ts';

export interface RenderOpts {
  alpha: number;                 // 0..1 interpolation between sim ticks
  placePads?: Set<number> | null; // pads highlighted for placement
  hoverPad?: number;
  selectedBuilding?: number;
  selectedUnit?: number;
}

interface Particle { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; kind: 'smoke' | 'spark' | 'flash' | 'ring' | 'debris' | 'plus' | 'dust'; col: string }

const TEAM_BULLET = ['#9ff4ff', '#ffb070'];

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  camera: Camera = makeCamera();
  world: World | null = null;
  viewTeam: Team = 0;
  ground: HTMLCanvasElement | null = null;
  props: Prop[] = [];
  fogCanvas: HTMLCanvasElement;
  fogCtx: CanvasRenderingContext2D;
  fogT = -1;
  particles: Particle[] = [];
  lastSeq = 0;
  prevPos = new Map<number, { x: number; y: number; f: number }>();
  curPos = new Map<number, { x: number; y: number; f: number }>();
  lastTick = -1;
  lastMs = 0;
  dpr = 1;
  assetsReady = false;
  frameMs = 16;
  scaffoldCanvas: HTMLCanvasElement | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = MAP_W; this.fogCanvas.height = MAP_H;
    this.fogCtx = this.fogCanvas.getContext('2d')!;
    loadBuildingAssets().then(() => { this.assetsReady = true; });
  }

  setWorld(w: World, viewTeam: Team): void {
    this.world = w; this.viewTeam = viewTeam;
    this.ground = buildGround(w.map);
    this.props = buildProps(w.map);
    this.lastSeq = w.fxSeq; this.particles = []; this.prevPos.clear(); this.curPos.clear(); this.lastTick = -1; this.fogT = -1;
    const h = w.map.hq[viewTeam];
    this.camera.cx = h.x + (viewTeam === 0 ? 8 : -8); this.camera.cy = h.y + (viewTeam === 0 ? -6 : 6);
    this.camera.zoom = 0.9;
    clampCamera(this.camera);
  }

  resize(cssW: number, cssH: number, dpr = Math.min(2, window.devicePixelRatio || 1)): void {
    this.dpr = dpr;
    this.canvas.width = Math.round(cssW * dpr); this.canvas.height = Math.round(cssH * dpr);
    this.canvas.style.width = cssW + 'px'; this.canvas.style.height = cssH + 'px';
    this.camera.vw = cssW; this.camera.vh = cssH;
    clampCamera(this.camera);
  }

  screenToCell(px: number, py: number): { x: number; y: number } { return screenToCell(this.camera, px, py); }
  pan(dx: number, dy: number): void { panCamera(this.camera, dx, dy); }
  zoomAt(f: number, px: number, py: number): void { zoomCameraAt(this.camera, f, px, py); }
  centerOn(x: number, y: number): void { this.camera.cx = x; this.camera.cy = y; clampCamera(this.camera); }

  private canSee(u: Unit): boolean {
    const w = this.world!;
    if (w.spectator || !w.fog || u.team === this.viewTeam) return true;
    const cx = Math.floor(u.x), cy = Math.floor(u.y);
    return w.vis[this.viewTeam][cy * MAP_W + cx] === 2;
  }

  private snapshot(w: World): void {
    if (w.tick === this.lastTick) return;
    this.prevPos = this.curPos;
    this.curPos = new Map();
    for (const u of w.units) this.curPos.set(u.id, { x: u.x, y: u.y, f: u.facing });
    this.lastTick = w.tick;
  }

  private interp(u: Unit, alpha: number): { x: number; y: number; f: number } {
    const p = this.prevPos.get(u.id);
    if (!p) return { x: u.x, y: u.y, f: u.facing };
    let df = u.facing - p.f;
    while (df > Math.PI) df -= 2 * Math.PI;
    while (df < -Math.PI) df += 2 * Math.PI;
    if (Math.hypot(u.x - p.x, u.y - p.y) > 4) return { x: u.x, y: u.y, f: u.facing };
    return { x: p.x + (u.x - p.x) * alpha, y: p.y + (u.y - p.y) * alpha, f: p.f + df * alpha };
  }

  // ---------------------------------------------------------------- fx -> particles
  private ingestFx(w: World): void {
    const n = Math.min(w.fx.length, w.fxSeq - this.lastSeq);
    this.lastSeq = w.fxSeq;
    if (n <= 0) return;
    const evs = w.fx.slice(w.fx.length - n);
    for (const e of evs) this.spawnFx(e, w);
    if (this.particles.length > 700) this.particles.splice(0, this.particles.length - 700);
  }

  private visibleCell(w: World, x: number, y: number): boolean {
    if (w.spectator || !w.fog) return true;
    return w.vis[this.viewTeam][Math.floor(y) * MAP_W + Math.floor(x)] === 2;
  }

  private spawnFx(e: FxEvent, w: World): void {
    if (!this.visibleCell(w, e.x, e.y) && e.k !== 'built') return;
    const P = this.particles;
    const r = (a: number) => (Math.random() - 0.5) * a;
    switch (e.k) {
      case 'shot': {
        const dx = e.tx - e.x, dy = e.ty - e.y, d = Math.hypot(dx, dy) || 1;
        P.push({ x: e.x + (dx / d) * 0.9, y: e.y + (dy / d) * 0.9, z: 0.9, vx: 0, vy: 0, vz: 0, life: 0.09, max: 0.09, size: e.weapon === 'weapon_longcannon' || e.weapon === 'weapon_railgun' ? 0.7 : 0.45, kind: 'flash', col: e.team === 0 ? '#bff6ff' : '#ffd29a' });
        if (e.wkind === 'melee') for (let i = 0; i < 3; i++) P.push({ x: e.x + (dx / d) * 1.4, y: e.y + (dy / d) * 1.4, z: 0.8, vx: (dx / d) * 4 + r(1), vy: (dy / d) * 4 + r(1), vz: r(1), life: 0.3, max: 0.3, size: 0.45, kind: 'flash', col: '#ffae3c' });
        break;
      }
      case 'hit':
        for (let i = 0; i < (e.big ? 6 : 3); i++) P.push({ x: e.x, y: e.y, z: 0.7, vx: r(5), vy: r(5), vz: 2 + Math.random() * 3, life: 0.35, max: 0.35, size: 0.12, kind: 'spark', col: '#ffd05a' });
        break;
      case 'boom': {
        const s = e.size;
        P.push({ x: e.x, y: e.y, z: 0.3, vx: 0, vy: 0, vz: 0, life: 0.45, max: 0.45, size: 0.8 * s + 0.5, kind: 'ring', col: '#ffb43c' });
        for (let i = 0; i < 6 + s * 3; i++) P.push({ x: e.x + r(s), y: e.y + r(s), z: 0.5, vx: r(2), vy: r(2), vz: 1 + Math.random() * 1.5, life: 1.1 + Math.random() * 0.8, max: 1.9, size: 0.5 * s + 0.3, kind: 'smoke', col: '#4a4a52' });
        for (let i = 0; i < 6 + s * 2; i++) P.push({ x: e.x, y: e.y, z: 0.5, vx: r(8), vy: r(8), vz: 3 + Math.random() * 5, life: 0.7, max: 0.7, size: 0.16, kind: 'debris', col: '#6b6b70' });
        for (let i = 0; i < 6; i++) P.push({ x: e.x + r(s * 0.8), y: e.y + r(s * 0.8), z: 0.6, vx: r(1), vy: r(1), vz: 0.6, life: 0.4 + i * 0.05, max: 0.6, size: 0.55 * s + 0.3, kind: 'flash', col: '#ff9a2e' });
        break;
      }
      case 'spawn':
        P.push({ x: e.x, y: e.y, z: 0.1, vx: 0, vy: 0, vz: 0, life: 0.6, max: 0.6, size: 1.2, kind: 'ring', col: e.team === 0 ? '#7ae8ff' : '#ff9a60' });
        break;
      case 'repair':
        P.push({ x: e.x + r(1), y: e.y + r(1), z: 1.2, vx: 0, vy: 0, vz: 1.2, life: 0.8, max: 0.8, size: 0.3, kind: 'plus', col: '#7cff9c' });
        break;
      case 'built':
        for (let i = 0; i < 10; i++) P.push({ x: e.x + r(3), y: e.y + r(3), z: 0.2, vx: r(2), vy: r(2), vz: 0.8, life: 0.9, max: 0.9, size: 0.7, kind: 'dust', col: '#d6c39a' });
        break;
    }
  }

  private stepParticles(dt: number): void {
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.kind === 'spark' || p.kind === 'debris') p.vz -= 14 * dt;
      if (p.kind === 'smoke') { p.vz *= 0.98; p.size += dt * 0.5; }
    }
    this.particles = this.particles.filter(p => p.life > 0);
  }

  // ---------------------------------------------------------------- fog overlay
  private updateFog(w: World, now: number): void {
    if (now - this.fogT < 120) return;
    this.fogT = now;
    const vis = w.vis[this.viewTeam];
    const img = this.fogCtx.createImageData(MAP_W, MAP_H);
    for (let i = 0; i < vis.length; i++) {
      const v = vis[i];
      const a = v === 2 ? 0 : v === 1 ? 105 : 205;
      img.data[i * 4] = 10; img.data[i * 4 + 1] = 18; img.data[i * 4 + 2] = 32; img.data[i * 4 + 3] = a;
    }
    this.fogCtx.putImageData(img, 0, 0);
  }

  // ---------------------------------------------------------------- main frame
  frame(nowMs: number, o: RenderOpts): void {
    const w = this.world;
    if (!w || !this.ground) return;
    const t0 = performance.now();
    const dt = Math.min(0.1, (nowMs - this.lastMs) / 1000 || 0.016);
    this.lastMs = nowMs;
    const cam = this.camera;
    const ctx = this.ctx;
    this.snapshot(w);
    this.ingestFx(w);
    this.stepParticles(dt);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#16212c';
    ctx.fillRect(0, 0, cam.vw, cam.vh);
    const z = cam.zoom;
    // ground
    const c = cellToScreen(cam, 0, 0);
    const wx = c.x - GROUND_OX * z, wy = c.y;
    ctx.imageSmoothingEnabled = true;
    // draw only the visible part of the ground canvas
    const sx0 = Math.max(0, Math.floor(-wx / z)), sy0 = Math.max(0, Math.floor(-wy / z));
    const sx1 = Math.min(GROUND_W, Math.ceil((cam.vw - wx) / z)), sy1 = Math.min(GROUND_H, Math.ceil((cam.vh - wy) / z));
    if (sx1 > sx0 && sy1 > sy0) ctx.drawImage(this.ground, sx0, sy0, sx1 - sx0, sy1 - sy0, wx + sx0 * z, wy + sy0 * z, (sx1 - sx0) * z, (sy1 - sy0) * z);

    // pad highlights
    if (o.placePads) for (const p of w.map.pads) {
      if (!o.placePads.has(p.id)) continue;
      const hov = o.hoverPad === p.id;
      this.diamondAt(p.x, p.y, 4.4, hov ? 'rgba(120,255,160,0.5)' : 'rgba(120,255,160,0.22)', hov ? '#aaffc0' : 'rgba(150,255,180,0.8)');
    }

    // ---- depth-sorted pass
    type Item = { key: number; draw: () => void };
    const items: Item[] = [];
    const margin = 120;
    const onScreen = (x: number, y: number, mx = margin, my = 160): boolean => {
      const s = cellToScreen(cam, x, y);
      return s.x > -mx && s.x < cam.vw + mx && s.y > -my && s.y < cam.vh + 80;
    };
    const bucket = scaleBucket(z);
    const ratio = z / bucket;

    for (const d of w.deposits) if (onScreen(d.x, d.y)) items.push({ key: d.x + d.y, draw: () => this.drawDeposit(d, w) });
    for (const b of w.buildings) if (onScreen(b.x, b.y, 260, 300)) items.push({ key: b.x + b.y + b.size * 0.45, draw: () => this.drawBuilding(b, w, o, nowMs) });
    for (const u of w.units) {
      if (!this.canSee(u) || !onScreen(u.x, u.y)) continue;
      const ip = this.interp(u, o.alpha);
      items.push({ key: ip.x + ip.y, draw: () => this.drawUnit(u, ip, bucket, ratio, nowMs, o) });
    }
    // props (already sorted) merged
    const propsVis: Prop[] = [];
    for (const p of this.props) if (onScreen(p.x, p.y, 60, 100)) propsVis.push(p);
    for (const p of propsVis) items.push({ key: p.key, draw: () => this.drawProp(p) });
    items.sort((a, b) => a.key - b.key);
    for (const it of items) it.draw();

    // projectiles
    this.drawProjectiles(w, o.alpha);

    // fog
    if (w.fog && !w.spectator) {
      this.updateFog(w, nowMs);
      ctx.save();
      const h = z * TH / 2, v = z * TW / 2;
      const origin = cellToScreen(cam, 0, 0);
      ctx.setTransform(this.dpr * v, this.dpr * h, -this.dpr * v, this.dpr * h, this.dpr * origin.x, this.dpr * origin.y);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.fogCanvas, 0, 0);
      ctx.restore();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
    this.drawParticles();
    this.frameMs = this.frameMs * 0.9 + (performance.now() - t0) * 0.1;
  }

  private diamondAt(x: number, y: number, size: number, fill: string, stroke: string): void {
    const ctx = this.ctx, cam = this.camera, h = size / 2;
    const a = cellToScreen(cam, x - h, y - h), b = cellToScreen(cam, x + h, y - h), c = cellToScreen(cam, x + h, y + h), d = cellToScreen(cam, x - h, y + h);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath();
    ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke();
  }

  private drawProp(p: Prop): void {
    const s = cellToScreen(this.camera, p.x, p.y), z = this.camera.zoom;
    this.ctx.drawImage(p.spr, s.x - p.ox * z, s.y - p.oy * z, p.spr.width * z, p.spr.height * z);
  }

  private drawDeposit(d: Deposit, w: World): void {
    const ctx = this.ctx, z = this.camera.zoom;
    const s = cellToScreen(this.camera, d.x, d.y);
    if (d.scrap) {
      const n = Math.min(6, 2 + Math.floor(d.amount / 25));
      for (let i = 0; i < n; i++) {
        const a = i * 2.4, rx = Math.cos(a) * (6 + (i % 3) * 3) * z, ry = Math.sin(a) * 3 * z;
        ctx.fillStyle = i % 2 ? '#6e7480' : '#9aa0aa'; ctx.strokeStyle = '#20252c'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(s.x + rx - 4 * z, s.y + ry); ctx.lineTo(s.x + rx, s.y + ry - 5 * z); ctx.lineTo(s.x + rx + 5 * z, s.y + ry - 1 * z); ctx.lineTo(s.x + rx + 2 * z, s.y + ry + 2 * z); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      return;
    }
    const im = oreImage(d.type);
    const spec = w.map.deposits[d.id - 1000];
    const frac = spec ? Math.max(0.35, Math.min(1, d.amount / spec.amount)) : 1;
    if (im) {
      const k = im.k * z * (0.65 + 0.35 * frac);
      ctx.drawImage(im.img, s.x - im.ax * k, s.y - im.ay * k, im.img.width * k, im.img.height * k);
    } else {
      ctx.fillStyle = d.type === 'metal' ? '#8c929c' : '#62d6f6';
      ctx.beginPath(); ctx.ellipse(s.x, s.y, 30 * z, 15 * z, 0, 0, Math.PI * 2); ctx.fill();
    }
    if (d.type === 'crystal') { ctx.fillStyle = 'rgba(120,230,255,0.25)'; ctx.beginPath(); ctx.ellipse(s.x, s.y - 4 * z, 36 * z, 18 * z, 0, 0, Math.PI * 2); ctx.fill(); }
  }

  private bar(x: number, y: number, wpx: number, frac: number, col: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(8,16,24,0.85)'; ctx.fillRect(x - wpx / 2 - 1, y - 1, wpx + 2, 5);
    ctx.fillStyle = col; ctx.fillRect(x - wpx / 2, y, Math.max(0, wpx * Math.min(1, frac)), 3);
  }

  private drawUnit(u: Unit, ip: { x: number; y: number; f: number }, bucket: number, ratio: number, now: number, o: RenderOpts): void {
    const ctx = this.ctx, cam = this.camera;
    const s = cellToScreen(cam, ip.x, ip.y);
    const phase = u.moving ? Math.floor(now / 90) % 4 : 0;
    const sp = u.kind === 'harvester'
      ? getHarvesterSprite(u.team, ip.f, bucket, { phase, cargo: Math.min(1, u.cargo / (u.cargoType === 'crystal' ? 25 : 70)), cargoType: u.cargoType })
      : getRobotSprite(u.design, u.team, ip.f, bucket, { phase });
    ctx.drawImage(sp.canvas, s.x - sp.ox * ratio, s.y - sp.oy * ratio, sp.w * ratio, sp.h * ratio);
    if (u.id === o.selectedUnit) { ctx.strokeStyle = '#8cf'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(s.x, s.y, 22 * cam.zoom, 11 * cam.zoom, 0, 0, Math.PI * 2); ctx.stroke(); }
    if (u.hp < u.maxHp || u.overheated) {
      const f = u.hp / u.maxHp;
      this.bar(s.x, s.y - (sp.oy * ratio) - 2, 26 * Math.max(0.7, cam.zoom), f, f > 0.6 ? '#5be37d' : f > 0.3 ? '#f2c744' : '#ee5a4a');
    }
    if (u.overheated) { ctx.fillStyle = '#ff7a3a'; ctx.font = `${Math.round(11 * cam.zoom)}px sans-serif`; ctx.fillText('♨', s.x - 4, s.y - sp.oy * ratio - 8); }
    if (u.retreating && u.kind === 'robot') { ctx.fillStyle = '#7cff9c'; ctx.font = `${Math.round(11 * cam.zoom)}px sans-serif`; ctx.fillText('+', s.x - 3, s.y - sp.oy * ratio - 8); }
  }

  private drawBuilding(b: Building, w: World, o: RenderOpts, now: number): void {
    const ctx = this.ctx, cam = this.camera, z = cam.zoom;
    const s = cellToScreen(cam, b.x, b.y);
    const img = imageFor(b.kind, b.team, b.size);
    let spr: { canvas: HTMLCanvasElement; ox: number; oy: number; w: number; h: number } | null = null;
    let aim = 0;
    if (!img) {
      if (b.kind === 'turret' || b.kind === 'artillery') {
        const t = b.target ? w.units.find(u => u.id === b.target) : null;
        aim = t ? Math.atan2(t.y - b.y, t.x - b.x) : b.team === 0 ? -0.5 : Math.PI - 0.5;
        // aim at the nearest enemy unit if firing
        if (!t && b.active) aim = (w.tick % 60) / 60 * Math.PI * 2;
      }
      spr = proceduralSprite(b.kind, b.team, z, aim);
    }
    const p = b.built ? 1 : Math.max(0.04, b.progress);
    // ground footprint when under construction
    if (!b.built) {
      this.diamondAt(b.x, b.y, b.size, 'rgba(60,110,160,0.18)', 'rgba(240,190,50,0.9)');
    }
    const drawSprite = (): void => {
      if (img) {
        const k = img.k * z;
        ctx.drawImage(img.img, s.x - img.ax * k, s.y - img.ay * k, img.img.width * k, img.img.height * k);
      } else if (spr) {
        const r = z / scaleBucket(z);
        ctx.drawImage(spr.canvas, s.x - spr.ox * r, s.y - spr.oy * r, spr.w * r, spr.h * r);
      } else {
        this.diamondAt(b.x, b.y, b.size, '#889', '#222');
      }
    };
    if (b.built) {
      drawSprite();
      if (b.active && (b.kind === 'factory' || b.kind === 'fabricator' || b.kind === 'hq')) {
        // activity glow + chimney puff
        ctx.fillStyle = `rgba(255,200,80,${0.12 + 0.08 * Math.sin(now / 160)})`;
        ctx.beginPath(); ctx.ellipse(s.x, s.y - 12 * z, b.size * 9 * z, b.size * 4.5 * z, 0, 0, Math.PI * 2); ctx.fill();
        if (w.tick % 8 === 0 && Math.random() < 0.6 && this.particles.length < 700) this.particles.push({ x: b.x - 1, y: b.y - 1, z: 2.6, vx: 0.2, vy: -0.2, vz: 0.8, life: 1.4, max: 1.4, size: 0.4, kind: 'smoke', col: '#6a6a72' });
      }
    } else {
      // scaffold: reveal bottom-up, with poles
      const bottom = s.y + 6 * z, topY = s.y - 150 * z;
      ctx.save();
      ctx.beginPath(); ctx.rect(s.x - 400 * z, bottom - (bottom - topY) * p, 800 * z, (bottom - topY) * p + 8 * z); ctx.clip();
      ctx.globalAlpha = 0.9; drawSprite();
      ctx.restore();
      const h = b.size / 2;
      ctx.strokeStyle = '#e8b83a'; ctx.lineWidth = 2 * z;
      for (const [dx, dy] of [[-h, -h], [h, -h], [h, h], [-h, h]]) {
        const a = cellToScreen(cam, b.x + dx, b.y + dy);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(a.x, a.y - (40 + b.size * 12) * z); ctx.stroke();
      }
      ctx.beginPath();
      const t1 = cellToScreen(cam, b.x - h, b.y - h), t2 = cellToScreen(cam, b.x + h, b.y - h), t3 = cellToScreen(cam, b.x + h, b.y + h);
      const lift = (40 + b.size * 12) * z;
      ctx.moveTo(t1.x, t1.y - lift); ctx.lineTo(t2.x, t2.y - lift); ctx.lineTo(t3.x, t3.y - lift); ctx.stroke();
    }
    // overlays
    const top = s.y - ((img ? img.ay * img.k : spr ? spr.oy : 40) * (img ? z : z / scaleBucket(z))) - 4;
    const hurt = b.hp < b.maxHp - 1;
    if (!b.built) {
      this.bar(s.x, top, 54 * Math.max(0.7, z), b.progress, b.paused ? '#8896a8' : '#f2c744');
      if (b.paused) { ctx.fillStyle = '#fff'; ctx.font = `${Math.round(12 * z)}px sans-serif`; ctx.fillText('⏸', s.x - 5, top - 4); }
    } else if (hurt) this.bar(s.x, top, 54 * Math.max(0.7, z), b.hp / b.maxHp, b.hp / b.maxHp > 0.5 ? '#5be37d' : b.hp / b.maxHp > 0.25 ? '#f2c744' : '#ee5a4a');
    if (b.id === o.selectedBuilding) this.diamondAt(b.x, b.y, b.size + 0.8, 'rgba(140,200,255,0.12)', '#8cf');
    void BUILDINGS; void TW;
  }

  private drawProjectiles(w: World, alpha: number): void {
    const ctx = this.ctx, cam = this.camera, z = cam.zoom;
    for (const p of w.projectiles) {
      if (!this.visibleCell(w, p.sx, p.sy) && !this.visibleCell(w, p.tx, p.ty)) continue;
      const f = Math.min(1, (p.t + alpha * 0.05) / p.dur);
      const x = p.sx + (p.tx - p.sx) * f, y = p.sy + (p.ty - p.sy) * f;
      const s = cellToScreen(cam, x, y);
      const col = TEAM_BULLET[p.team];
      if (p.kind === 'indirect') {
        const h = Math.sin(Math.PI * f) * 5 * z * 26;
        const sh = cellToScreen(cam, x, y);
        ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(sh.x, sh.y, 5 * z, 2.5 * z, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#2a2d35'; ctx.beginPath(); ctx.arc(s.x, s.y - h - 12 * z, 4.5 * z, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 1.5; ctx.stroke();
      } else if (p.kind === 'melee') {
        const g = ctx.createRadialGradient(s.x, s.y - 18 * z, 1, s.x, s.y - 18 * z, 10 * z);
        g.addColorStop(0, '#fff2a0'); g.addColorStop(0.5, '#ff8a2a'); g.addColorStop(1, 'rgba(255,60,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y - 18 * z, 10 * z, 0, Math.PI * 2); ctx.fill();
      } else {
        const f2 = Math.max(0, f - 0.12);
        const x2 = p.sx + (p.tx - p.sx) * f2, y2 = p.sy + (p.ty - p.sy) * f2;
        const s2 = cellToScreen(cam, x2, y2);
        const big = p.dmg > 30;
        ctx.strokeStyle = col; ctx.lineWidth = (big ? 3.5 : 2) * z; ctx.lineCap = 'round';
        ctx.globalAlpha = 0.95;
        ctx.beginPath(); ctx.moveTo(s2.x, s2.y - 18 * z); ctx.lineTo(s.x, s.y - 18 * z); ctx.stroke();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = (big ? 1.4 : 0.8) * z; ctx.beginPath(); ctx.moveTo(s2.x, s2.y - 18 * z); ctx.lineTo(s.x, s.y - 18 * z); ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
  }

  private drawParticles(): void {
    const ctx = this.ctx, cam = this.camera, z = cam.zoom;
    for (const p of this.particles) {
      const s = cellToScreen(cam, p.x, p.y);
      const f = Math.max(0, p.life / p.max);
      const y = s.y - p.z * 26 * z;
      switch (p.kind) {
        case 'smoke': ctx.fillStyle = `rgba(70,70,78,${0.5 * f})`; ctx.beginPath(); ctx.arc(s.x, y, p.size * 18 * z, 0, Math.PI * 2); ctx.fill(); break;
        case 'dust': ctx.fillStyle = `rgba(214,195,154,${0.5 * f})`; ctx.beginPath(); ctx.arc(s.x, y, p.size * 14 * z * (2 - f), 0, Math.PI * 2); ctx.fill(); break;
        case 'flash': ctx.fillStyle = p.col; ctx.globalAlpha = f; ctx.beginPath(); ctx.arc(s.x, y, p.size * 22 * z * (0.6 + 0.4 * f), 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; break;
        case 'spark': case 'debris': ctx.fillStyle = p.col; ctx.fillRect(s.x, y, Math.max(1.5, p.size * 20 * z), Math.max(1.5, p.size * 20 * z)); break;
        case 'ring': ctx.strokeStyle = p.col; ctx.globalAlpha = f; ctx.lineWidth = 3 * z; ctx.beginPath(); ctx.ellipse(s.x, y, p.size * 24 * z * (2 - f), p.size * 12 * z * (2 - f), 0, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1; break;
        case 'plus': ctx.fillStyle = p.col; ctx.globalAlpha = f; ctx.fillRect(s.x - 1.5, y - 5, 3, 10); ctx.fillRect(s.x - 5, y - 1.5, 10, 3); ctx.globalAlpha = 1; break;
      }
    }
    void TEAM_COL; void TEAM_GLOW;
  }
}

export type { Projectile };
