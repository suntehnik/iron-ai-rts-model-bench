/** Отрисовка кадра: изометрическая карта, объекты с сортировкой по глубине, эффекты, туман войны. */
import { BUILDINGS, CHASSIS, type BuildingId } from '../engine/catalog.ts';
import type { Design } from '../engine/design.ts';
import type { Game } from '../engine/game.ts';
import { FOREST, ROCK, SWAMP } from '../engine/map.ts';
import { Rng } from '../engine/rng.ts';
import type { Building, GameEvent, Unit } from '../engine/types.ts';
import { Camera, HH, HW, project } from './iso.ts';
import { Painter, TEAM, paintBuilding, paintCrystal, paintMetalDeposit, paintRobot, paintRock, paintTree, paintWorker } from './sprites.ts';

const SS = 1.5;
interface Drawable { depth: number; draw: () => void }
interface Shot { x0: number; y0: number; x1: number; y1: number; t0: number; dur: number; color: string; arc: boolean; weapon: string; width: number }
interface Boom { x: number; y: number; t0: number; dur: number; r: number }
interface Puff { x: number; y: number; t0: number; dur: number; r: number }

export interface RenderOpts {
  fog: boolean; // применять туман войны (false — режим зрителя: видно всё поле)
  buildMode: BuildingId | null;
  hoverPad: number;
  selected: number; // id выбранного юнита
  perspective: 0 | 1;
}

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  cam = new Camera();
  game: Game;
  opts: RenderOpts = { fog: true, buildMode: null, hoverPad: -1, selected: -1, perspective: 0 };
  sprites = new Map<string, HTMLCanvasElement>();
  trees: { x: number; y: number; v: number; s: number; depth: number }[] = [];
  rocks: { x: number; y: number; v: number; s: number; depth: number }[] = [];
  decor: { x: number; y: number; k: number }[] = [];
  swampBubbles: { x: number; y: number }[] = [];
  shots: Shot[] = [];
  booms: Boom[] = [];
  puffs: Puff[] = [];
  evIdx = 0;
  onMsg: ((e: Extract<GameEvent, { t: 'msg' }>) => void) | null = null;
  fogCanvas: HTMLCanvasElement;
  fogCtx: CanvasRenderingContext2D;
  fogStamp = -1;
  frameCount = 0;
  lastFrameMs = 0;

  constructor(canvas: HTMLCanvasElement, game: Game) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.game = game;
    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = game.map.w;
    this.fogCanvas.height = game.map.h;
    this.fogCtx = this.fogCanvas.getContext('2d')!;
    this.buildScenery();
    const h = game.map.hq[0];
    this.cam.x = h.x + 8;
    this.cam.y = h.y;
  }
  setGame(g: Game): void {
    this.game = g;
    this.sprites.clear();
    this.fogCanvas.width = g.map.w;
    this.fogCanvas.height = g.map.h;
    this.fogStamp = -1;
    this.evIdx = 0;
    this.shots = []; this.booms = []; this.puffs = [];
    this.buildScenery();
    const h = g.map.hq[0];
    this.cam.x = h.x + 8;
    this.cam.y = h.y;
  }
  resize(w: number, h: number): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.cam.w = w;
    this.cam.h = h;
    this.dpr = dpr;
  }
  dpr = 1;

  buildScenery(): void {
    const m = this.game.map;
    const rng = new Rng(m.profile.seed * 977 + 5);
    this.trees = []; this.rocks = []; this.decor = []; this.swampBubbles = [];
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      const t = m.terrain[y * m.w + x];
      if (t === FOREST) {
        // два дерева на клетку, со смещением; на краю леса — реже
        for (let k = 0; k < 2; k++) {
          const px = x + 0.25 + rng.next() * 0.5, py = y + 0.25 + rng.next() * 0.5;
          this.trees.push({ x: px, y: py, v: rng.int(0, 2), s: 0.9 + rng.next() * 0.35, depth: px + py });
        }
      } else if (t === ROCK) {
        this.rocks.push({ x: x + 0.5 + (rng.next() - 0.5) * 0.3, y: y + 0.5 + (rng.next() - 0.5) * 0.3, v: rng.int(0, 3), s: 0.9 + rng.next() * 0.5, depth: x + y + 1 });
      } else if (t === SWAMP) {
        if (rng.next() < 0.25) this.swampBubbles.push({ x: x + rng.next(), y: y + rng.next() });
      } else if (rng.next() < 0.05) this.decor.push({ x: x + rng.next(), y: y + rng.next(), k: rng.int(0, 2) });
    }
    this.trees.sort((a, b) => a.depth - b.depth);
  }

  /* ───────── спрайты ───────── */
  robotSprite(d: Design, team: 0 | 1, dir: number): HTMLCanvasElement {
    const key = `r|${d.chassis}|${d.armor}|${d.weapon}|${d.drive}|${d.module}|${team}|${dir}`;
    let s = this.sprites.get(key);
    if (s) return s;
    s = document.createElement('canvas');
    s.width = 240; s.height = 240;
    const c = s.getContext('2d')!;
    paintRobot(new Painter(c, 120, 170, (dir * Math.PI) / 4, SS), d, team);
    this.sprites.set(key, s);
    return s;
  }
  workerSprite(team: 0 | 1, dir: number, cargo: 'none' | 'metal' | 'crystal'): HTMLCanvasElement {
    const key = `w|${team}|${dir}|${cargo}`;
    let s = this.sprites.get(key);
    if (s) return s;
    s = document.createElement('canvas');
    s.width = 160; s.height = 160;
    paintWorker(new Painter(s.getContext('2d')!, 80, 115, (dir * Math.PI) / 4, SS), team, cargo);
    this.sprites.set(key, s);
    return s;
  }
  buildingSprite(type: BuildingId, team: 0 | 1): { c: HTMLCanvasElement; ox: number; oy: number } {
    const fp = BUILDINGS[type].fp;
    const key = `b|${type}|${team}`;
    const ox = Math.ceil(((fp + 1) * HW + 30) * SS * 1.0), oy = Math.ceil((fp * HH + 150) * SS);
    let s = this.sprites.get(key);
    if (!s) {
      s = document.createElement('canvas');
      s.width = ox * 2; s.height = oy + Math.ceil((fp * HH + 20) * SS);
      paintBuilding(new Painter(s.getContext('2d')!, ox, oy, team === 0 ? 0 : Math.PI, SS), type, team, fp);
      this.sprites.set(key, s);
    }
    return { c: s, ox, oy };
  }
  /** Превью конструкции для панели конструктора. */
  previewCanvas(d: Design, team: 0 | 1, size = 150, dir = 7): HTMLCanvasElement {
    const out = document.createElement('canvas');
    out.width = size; out.height = size;
    const c = out.getContext('2d')!;
    const sp = this.robotSprite(d, team, dir);
    // подгоняем по реальным границам непрозрачных пикселей спрайта
    const sw = sp.width, sh = sp.height;
    let x0 = 0, y0 = 0, w = sw, h = sh;
    try {
      const tmp = document.createElement('canvas'); tmp.width = sw; tmp.height = sh;
      const tc = tmp.getContext('2d', { willReadFrequently: true })!;
      tc.drawImage(sp, 0, 0);
      const data = tc.getImageData(0, 0, sw, sh).data;
      let minX = sw, minY = sh, maxX = -1, maxY = -1;
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (data[(y * sw + x) * 4 + 3] > 24) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
      if (maxX >= 0) { x0 = minX; y0 = minY; w = maxX - minX + 1; h = maxY - minY + 1; }
    } catch { /* без обрезки */ }
    const k = Math.min((size * 0.94) / w, (size * 0.94) / h);
    c.drawImage(sp, x0, y0, w, h, (size - w * k) / 2, (size - h * k) / 2, w * k, h * k);
    return out;
  }

  /* ───────── события ───────── */
  consumeEvents(): void {
    const ev = this.game.events;
    const now = performance.now() / 1000;
    for (; this.evIdx < ev.length; this.evIdx++) this.onEvent(ev[this.evIdx], now);
    if (ev.length > 3500) { this.game.events.splice(0, ev.length - 100); this.evIdx = this.game.events.length; }
  }
  private onEvent(e: GameEvent, now: number): void {
    if (e.t === 'shot') {
      const col = e.weapon === 'plasma' ? '#ff6bd6' : e.weapon === 'railgun' ? '#7ec8ff' : e.weapon === 'saw' ? '#ffffff' : e.side === 0 ? '#7af0ff' : '#ff6a45';
      const dur = e.weapon === 'saw' ? 0.1 : e.arc ? 0.8 : e.weapon === 'cannon' ? 0.16 : 0.12;
      this.shots.push({ x0: e.x, y0: e.y, x1: e.tx, y1: e.ty, t0: now, dur, color: col, arc: e.arc, weapon: e.weapon, width: e.weapon === 'cannon' ? 4 : e.weapon === 'railgun' ? 3 : e.weapon === 'plasma' ? 5 : 2.2 });
    } else if (e.t === 'boom') this.booms.push({ x: e.x, y: e.y, t0: now, dur: 0.5 + e.r * 0.05, r: Math.max(0.8, e.r) });
    else if (e.t === 'msg') this.onMsg?.(e);
    else if (e.t === 'death' || e.t === 'hit') this.puffs.push({ x: e.x, y: e.y, t0: now, dur: e.t === 'death' ? 1.3 : 0.35, r: e.t === 'death' ? 1.2 : 0.4 });
  }

  /* ───────── кадр ───────── */
  frame(alpha: number): void {
    const t0 = performance.now();
    const c = this.ctx, g = this.game, cam = this.cam, m = g.map;
    this.consumeEvents();
    const now = performance.now() / 1000;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = '#b79f72';
    c.fillRect(0, 0, cam.w, cam.h);
    this.drawGround(c);
    const z = cam.zoom;
    // площадки
    this.drawPads(c, now);
    // сортируемые объекты
    const items: Drawable[] = [];
    const R = cam.cellRange(m.w, m.h, 4);
    const sx0 = -120, sx1 = cam.w + 120, sy0 = -200, sy1 = cam.h + 140;
    const onScreen = (x: number, y: number, ext = 80) => x > sx0 - ext && x < sx1 + ext && y > sy0 - ext && y < sy1 + ext;
    for (const t of this.trees) {
      if (t.x < R.x0 || t.x > R.x1 + 1 || t.y < R.y0 || t.y > R.y1 + 1) continue;
      const [sx, sy] = cam.toScreen(t.x, t.y);
      if (!onScreen(sx, sy, 40)) continue;
      items.push({ depth: t.depth, draw: () => paintTree(c, sx, sy, z * t.s * 0.9, t.v) });
    }
    for (const r of this.rocks) {
      if (r.x < R.x0 || r.x > R.x1 + 1 || r.y < R.y0 || r.y > R.y1 + 1) continue;
      const [sx, sy] = cam.toScreen(r.x, r.y);
      if (!onScreen(sx, sy, 40)) continue;
      items.push({ depth: r.depth, draw: () => paintRock(c, sx, sy, z * r.s * 0.9, r.v) });
    }
    for (const d of m.deposits) {
      const [sx, sy] = cam.toScreen(d.x, d.y);
      if (!onScreen(sx, sy)) continue;
      const fill = Math.max(0, Math.min(1, d.amount / (d.forward ? 6000 : 4500)));
      items.push({ depth: d.x + d.y, draw: () => (d.kind === 'metal' ? paintMetalDeposit(c, sx, sy, z, fill) : paintCrystal(c, sx, sy, z, fill, now)) });
    }
    for (const s of g.scraps) {
      if (this.hidden(s.x, s.y)) continue;
      const [sx, sy] = cam.toScreen(s.x, s.y);
      if (!onScreen(sx, sy)) continue;
      items.push({ depth: s.x + s.y, draw: () => { c.fillStyle = '#8b939c'; c.beginPath(); c.moveTo(sx - 8 * z, sy); c.lineTo(sx - 2 * z, sy - 7 * z); c.lineTo(sx + 8 * z, sy - 1 * z); c.lineTo(sx + 3 * z, sy + 3 * z); c.closePath(); c.fill(); c.fillStyle = '#c0c8d0'; c.fillRect(sx - 2 * z, sy - 4 * z, 5 * z, 2 * z); } });
    }
    for (const b of g.buildings) {
      const [sx, sy] = cam.toScreen(b.x, b.y);
      if (!onScreen(sx, sy, 200)) continue;
      items.push({ depth: b.x + b.y + b.fp * 0.4, draw: () => this.drawBuilding(c, b, sx, sy, now) });
    }
    for (const u of g.units) {
      if (u.hp <= 0) continue;
      if (this.hidden(u.x, u.y, u.side)) continue;
      const ux = u.px + (u.x - u.px) * alpha, uy = u.py + (u.y - u.py) * alpha;
      const [sx, sy] = cam.toScreen(ux, uy);
      if (!onScreen(sx, sy)) continue;
      items.push({ depth: ux + uy, draw: () => this.drawUnit(c, u, sx, sy, now) });
    }
    items.sort((a, b) => a.depth - b.depth);
    for (const it of items) it.draw();
    this.drawEffects(c, now);
    this.drawFog(c);
    this.frameCount++;
    this.lastFrameMs = performance.now() - t0;
  }

  /** Скрыт ли объект стороны side туманом для игрока. */
  hidden(x: number, y: number, side?: number): boolean {
    if (!this.opts.fog) return false;
    if (side === this.opts.perspective) return false;
    return !this.game.fog.seen(this.opts.perspective, x, y);
  }

  private drawGround(c: CanvasRenderingContext2D): void {
    const cam = this.cam, m = this.game.map;
    const corners = [cam.toScreen(0, 0), cam.toScreen(m.w, 0), cam.toScreen(m.w, m.h), cam.toScreen(0, m.h)];
    // бортик карты
    c.fillStyle = '#9c8458';
    c.beginPath();
    corners.forEach(([x, y], i) => (i ? c.lineTo(x, y + 14 * cam.zoom) : c.moveTo(x, y + 14 * cam.zoom)));
    c.closePath(); c.fill();
    c.fillStyle = '#ead9b6';
    c.beginPath();
    corners.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath(); c.fill();
    c.strokeStyle = '#c9b184'; c.lineWidth = 3 * cam.zoom; c.stroke();
    // лёгкая сетка (еле заметная) и декор
    c.save();
    c.beginPath(); corners.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.clip();
    const R = cam.cellRange(m.w, m.h, 1);
    c.strokeStyle = 'rgba(160,130,80,0.10)'; c.lineWidth = 1;
    c.beginPath();
    for (let x = R.x0; x <= R.x1 + 1; x += 4) { const [ax, ay] = cam.toScreen(x, R.y0), [bx, by] = cam.toScreen(x, R.y1 + 1); c.moveTo(ax, ay); c.lineTo(bx, by); }
    for (let y = R.y0; y <= R.y1 + 1; y += 4) { const [ax, ay] = cam.toScreen(R.x0, y), [bx, by] = cam.toScreen(R.x1 + 1, y); c.moveTo(ax, ay); c.lineTo(bx, by); }
    c.stroke();
    // топь
    const z = cam.zoom;
    for (let y = R.y0; y <= R.y1; y++) for (let x = R.x0; x <= R.x1; x++) {
      if (m.terrain[y * m.w + x] !== SWAMP) continue;
      const [ax, ay] = cam.toScreen(x, y), [bx, by] = cam.toScreen(x + 1, y), [cx, cy] = cam.toScreen(x + 1, y + 1), [dx, dy] = cam.toScreen(x, y + 1);
      c.fillStyle = (x + y) % 2 ? '#8f9a5e' : '#899557';
      c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.lineTo(cx, cy); c.lineTo(dx, dy); c.closePath(); c.fill();
    }
    c.fillStyle = 'rgba(55,80,50,0.55)';
    for (const b of this.swampBubbles) {
      if (b.x < R.x0 || b.x > R.x1 || b.y < R.y0 || b.y > R.y1) continue;
      const [sx, sy] = cam.toScreen(b.x, b.y);
      c.beginPath(); c.ellipse(sx, sy, 5 * z, 2.5 * z, 0, 0, Math.PI * 2); c.fill();
    }
    for (const d of this.decor) {
      if (d.x < R.x0 || d.x > R.x1 || d.y < R.y0 || d.y > R.y1) continue;
      const [sx, sy] = cam.toScreen(d.x, d.y);
      c.fillStyle = d.k === 0 ? 'rgba(170,140,95,0.55)' : 'rgba(150,170,100,0.5)';
      c.beginPath(); c.ellipse(sx, sy, (d.k === 0 ? 3 : 4) * z, 1.6 * z, 0, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }

  private drawPads(c: CanvasRenderingContext2D, now: number): void {
    const g = this.game, cam = this.cam;
    const side = this.opts.perspective;
    for (const p of g.map.pads) {
      if (p.building !== null) continue;
      if (p.owner !== -1 && p.owner !== side) continue;
      const building = this.opts.buildMode;
      const fp = building ? BUILDINGS[building].fp : 3;
      const usable = !building || !BUILDINGS[building].forwardOnly || p.zone === 'forward';
      if (!building && p.zone !== 'base' && false) continue;
      const hov = this.opts.hoverPad === p.id;
      const hs = fp / 2;
      const pts = [cam.toScreen(p.x - hs, p.y - hs), cam.toScreen(p.x + hs, p.y - hs), cam.toScreen(p.x + hs, p.y + hs), cam.toScreen(p.x - hs, p.y + hs)];
      if (pts.every(([x, y]) => x < -50 || x > cam.w + 50 || y < -50 || y > cam.h + 50)) continue;
      c.beginPath();
      pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
      if (building) {
        c.fillStyle = usable ? (hov ? 'rgba(80,230,140,0.45)' : `rgba(80,230,140,${0.16 + 0.08 * Math.sin(now * 4)})`) : 'rgba(230,80,80,0.18)';
        c.fill();
      }
      c.setLineDash([6, 5]);
      c.strokeStyle = building ? (usable ? '#37c978' : '#d05050') : p.zone === 'forward' ? 'rgba(230,150,40,0.65)' : 'rgba(40,120,140,0.45)';
      c.lineWidth = building ? 2 : 1.5;
      c.stroke();
      c.setLineDash([]);
    }
  }

  private drawBuilding(c: CanvasRenderingContext2D, b: Building, sx: number, sy: number, now: number): void {
    const z = this.cam.zoom;
    const team = b.side;
    const spr = this.buildingSprite(b.type, team);
    const w = spr.c.width * z / SS, h = spr.c.height * z / SS;
    const x0 = sx - spr.ox * z / SS, y0 = sy - spr.oy * z / SS;
    if (this.hidden(b.x, b.y, b.side) && false) return;
    if (!b.done) {
      c.globalAlpha = 0.28;
      c.drawImage(spr.c, x0, y0, w, h);
      c.globalAlpha = 1;
      c.save();
      c.beginPath();
      const reveal = Math.max(0.04, b.progress);
      const top = y0 + h * (1 - reveal);
      c.rect(x0, top, w, y0 + h - top);
      c.clip();
      c.drawImage(spr.c, x0, y0, w, h);
      c.restore();
      // леса
      const hs = b.fp / 2;
      c.strokeStyle = '#f3b52f'; c.lineWidth = 2 * z;
      for (const [dx, dy] of [[-hs, -hs], [hs, -hs], [hs, hs], [-hs, hs]]) {
        const [ax, ay] = this.cam.toScreen(b.x + dx, b.y + dy), [bx, by] = this.cam.toScreen(b.x + dx, b.y + dy, 2.6);
        c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
      }
      const top4 = [[-hs, -hs], [hs, -hs], [hs, hs], [-hs, hs]].map(([dx, dy]) => this.cam.toScreen(b.x + dx, b.y + dy, 2.6));
      c.beginPath(); top4.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.stroke();
      this.bar(c, sx, y0 + 4 * z, 60 * z, b.progress, b.paused ? '#e0a23a' : '#58e6ff', b.paused ? '⏸' : '');
    } else {
      c.drawImage(spr.c, x0, y0, w, h);
      // индикатор работы
      if (b.type === 'factory' && b.queue.length && b.active) {
        const [gx, gy] = this.cam.toScreen(b.x + (team === 0 ? 1.6 : -1.6), b.y, 1.2);
        c.fillStyle = `rgba(255,190,60,${0.35 + 0.25 * Math.sin(now * 8)})`;
        c.beginPath(); c.arc(gx, gy, 10 * z, 0, Math.PI * 2); c.fill();
      }
    }
    if (b.hp < b.maxHp - 1 && b.done) this.bar(c, sx, y0 + 6 * z, 70 * z, b.hp / b.maxHp, b.hp / b.maxHp > 0.5 ? '#6fdc6f' : b.hp / b.maxHp > 0.25 ? '#e8c43a' : '#e0503a', '');
    if (b.type === 'hq' && b.done) this.bar(c, sx, y0 + 6 * z, 90 * z, b.hp / b.maxHp, '#' + (team === 0 ? '2fd0d0' : 'f08a3a'), '');
  }

  private bar(c: CanvasRenderingContext2D, x: number, y: number, w: number, f: number, col: string, label: string): void {
    const h = 6;
    c.fillStyle = 'rgba(10,14,20,0.75)';
    c.fillRect(x - w / 2 - 1, y - 1, w + 2, h + 2);
    c.fillStyle = col;
    c.fillRect(x - w / 2, y, Math.max(0, w * f), h);
    if (label) { c.fillStyle = '#fff'; c.font = 'bold 10px sans-serif'; c.textAlign = 'center'; c.fillText(label, x, y - 4); }
  }

  private drawUnit(c: CanvasRenderingContext2D, u: Unit, sx: number, sy: number, now: number): void {
    const z = this.cam.zoom;
    const dir = ((Math.round(u.face / (Math.PI / 4)) % 8) + 8) % 8;
    const bob = u.moving ? Math.sin(now * 14 + u.id) * 1.2 * z : 0;
    if (u.kind === 'worker') {
      const spr = this.workerSprite(u.side, dir, u.cargo > 0 ? u.cargoKind : 'none');
      c.drawImage(spr, sx - 80 * z / SS, sy - 115 * z / SS + bob, 160 * z / SS, 160 * z / SS);
      if (u.wstate === 'building') {
        c.fillStyle = `rgba(255,220,90,${0.5 + 0.4 * Math.sin(now * 20)})`;
        c.beginPath(); c.arc(sx + 8 * z, sy - 22 * z, 3 * z, 0, Math.PI * 2); c.fill();
      }
    } else {
      const spr = this.robotSprite(u.design!, u.side, dir);
      const k = z / SS * (u.nav === 'heavy' ? 1.0 : 1.0);
      c.drawImage(spr, sx - 120 * k, sy - 170 * k + bob, 240 * k, 240 * k);
      if (u.retreating) { c.fillStyle = '#ffe46a'; c.font = `bold ${12 * z}px sans-serif`; c.textAlign = 'center'; c.fillText('✚', sx, sy - 55 * z); }
    }
    const sel = this.opts.selected === u.id;
    if (u.hp < u.maxHp - 0.5 || sel) this.bar(c, sx, sy - (u.kind === 'robot' ? (u.nav === 'heavy' ? 78 : u.nav === 'medium' ? 56 : 44) : 36) * z, 26 * z, u.hp / u.maxHp, u.hp / u.maxHp > 0.5 ? '#6fdc6f' : u.hp / u.maxHp > 0.25 ? '#e8c43a' : '#e0503a', '');
    if (sel) {
      c.strokeStyle = '#ffffff'; c.lineWidth = 2;
      c.beginPath(); c.ellipse(sx, sy + 2, u.radius * HW * z * 1.1, u.radius * HH * z * 1.1, 0, 0, Math.PI * 2); c.stroke();
    }
  }

  private drawEffects(c: CanvasRenderingContext2D, now: number): void {
    const cam = this.cam, z = cam.zoom;
    this.shots = this.shots.filter((s) => now - s.t0 < s.dur + 0.1);
    for (const s of this.shots) {
      const p = Math.min(1, (now - s.t0) / s.dur);
      const hidden = this.opts.fog && !this.game.fog.seen(this.opts.perspective, s.x0, s.y0) && !this.game.fog.seen(this.opts.perspective, s.x1, s.y1);
      if (hidden) continue;
      if (s.arc) {
        const hgt = 4;
        const at = (q: number): [number, number] => cam.toScreen(s.x0 + (s.x1 - s.x0) * q, s.y0 + (s.y1 - s.y0) * q, 0.8 + Math.sin(q * Math.PI) * hgt);
        const [x, y] = at(p);
        c.fillStyle = '#2b2e33'; c.beginPath(); c.arc(x, y, 3.5 * z, 0, Math.PI * 2); c.fill();
        c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 1.5; c.beginPath();
        for (let q = Math.max(0, p - 0.25); q <= p; q += 0.04) { const [qx, qy] = at(q); q === Math.max(0, p - 0.25) ? c.moveTo(qx, qy) : c.lineTo(qx, qy); }
        c.stroke();
        continue;
      }
      const [x0, y0] = cam.toScreen(s.x0, s.y0, 0.9), [x1, y1] = cam.toScreen(s.x1, s.y1, 0.7);
      const head = p, tail = Math.max(0, p - 0.45);
      const hx = x0 + (x1 - x0) * head, hy = y0 + (y1 - y0) * head, tx = x0 + (x1 - x0) * tail, ty = y0 + (y1 - y0) * tail;
      c.strokeStyle = s.color; c.lineWidth = s.width * z; c.lineCap = 'round';
      c.shadowColor = s.color; c.shadowBlur = 8;
      c.beginPath(); c.moveTo(tx, ty); c.lineTo(hx, hy); c.stroke();
      c.shadowBlur = 0;
      if (p < 0.35) { c.fillStyle = '#fff'; c.beginPath(); c.arc(x0, y0, 4 * z * (1 - p * 2), 0, Math.PI * 2); c.fill(); }
    }
    this.puffs = this.puffs.filter((p) => now - p.t0 < p.dur);
    for (const p of this.puffs) {
      if (this.opts.fog && !this.game.fog.seen(this.opts.perspective, p.x, p.y)) continue;
      const q = (now - p.t0) / p.dur;
      const [x, y] = cam.toScreen(p.x, p.y, 0.5 + q * 1.5);
      c.fillStyle = `rgba(70,66,62,${0.5 * (1 - q)})`;
      c.beginPath(); c.arc(x, y, (8 + q * 18) * z * p.r, 0, Math.PI * 2); c.fill();
    }
    this.booms = this.booms.filter((b) => now - b.t0 < b.dur);
    for (const b of this.booms) {
      if (this.opts.fog && !this.game.fog.seen(this.opts.perspective, b.x, b.y)) continue;
      const q = (now - b.t0) / b.dur;
      const [x, y] = cam.toScreen(b.x, b.y, 0.6);
      const r = (10 + q * 34) * z * b.r;
      const gr = c.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(255,250,200,${0.95 * (1 - q)})`);
      gr.addColorStop(0.4, `rgba(255,150,40,${0.8 * (1 - q)})`);
      gr.addColorStop(1, 'rgba(120,40,10,0)');
      c.fillStyle = gr;
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    }
  }

  private drawFog(c: CanvasRenderingContext2D): void {
    if (!this.opts.fog) return;
    const g = this.game, m = g.map, side = this.opts.perspective;
    if (this.fogStamp !== g.tick) {
      this.fogStamp = g.tick;
      const img = this.fogCtx.createImageData(m.w, m.h);
      const vis = g.fog.vis[side], ex = g.fog.explored[side];
      for (let i = 0; i < m.w * m.h; i++) {
        const a = vis[i] ? 0 : ex[i] ? 70 : 150;
        img.data[i * 4] = 14; img.data[i * 4 + 1] = 22; img.data[i * 4 + 2] = 40; img.data[i * 4 + 3] = a;
      }
      this.fogCtx.putImageData(img, 0, 0);
    }
    const cam = this.cam, z = cam.zoom;
    const [ox, oy] = cam.toScreen(0, 0);
    c.save();
    c.setTransform(this.dpr * HW * z, this.dpr * HH * z, -this.dpr * HW * z, this.dpr * HH * z, this.dpr * ox, this.dpr * oy);
    c.imageSmoothingEnabled = true;
    c.drawImage(this.fogCanvas, 0, 0, m.w, m.h);
    c.restore();
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }
}

export { CHASSIS, TEAM, project };
