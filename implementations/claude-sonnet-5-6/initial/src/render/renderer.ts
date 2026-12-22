// Draws the world: ground, fog, depth-sorted objects, projectiles and effects.
import { FOREST, H, ROCK, SWAMP, W, cellOf, idx } from '../sim/grid.ts';
import type { Building, Side, Unit, World } from '../sim/types.ts';
import { canSee } from '../sim/vision.ts';
import { BUILDINGS } from '../sim/buildings.ts';
import { mapOf } from '../sim/world.ts';
import { COS, K, MAP_BOUNDS, SIN, depthOf, fitZoom, isoX, isoY, toScreen, toWorld } from './iso.ts';
import type { Camera } from './iso.ts';
import { Effects } from './effects.ts';
import { SpriteCache } from './sprites.ts';
import type { Sprite } from './solid.ts';
import { PALETTES } from './models.ts';

const SAND = '#efdcbe';
const OUTSIDE = '#e5cea9';
/** machines and buildings are drawn larger than their footprint, for readability */
const UNIT_SCALE = 1.22;
const BUILDING_SCALE = 1.12;

interface Scenery {
  x: number;
  y: number;
  depth: number;
  variant: number;
  rock: boolean;
}

interface Item {
  depth: number;
  draw: () => void;
}

/** cheap deterministic noise for decoration */
const hash = (a: number, b: number) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  camera: Camera = { cx: 58, cy: 0, zoom: 14, width: 1280, height: 720 };
  sprites = new SpriteCache();
  private unitSprites = new SpriteCache();
  effects = new Effects();
  /** side whose fog is shown; -1 = spectator */
  viewer: Side | -1 = 0;
  hoverId = 0;
  dpr = 1;
  private world: World | null = null;
  private ground: HTMLCanvasElement | null = null;
  private groundScale = 0;
  private scenery: Scenery[] = [];
  private fog = document.createElement('canvas');
  private fogTick = -1;
  private route: { points: { x: number; y: number }[]; until: number } | null = null;
  private time = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.fog.width = W;
    this.fog.height = H;
    this.resize();
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.camera.width = w;
    this.camera.height = h;
    this.clamp();
  }

  setWorld(w: World) {
    this.world = w;
    this.ground = null;
    this.fogTick = -1;
    this.effects = new Effects();
    this.route = null;
    this.scenery = [];
    const g = w.grid;
    // one tree or rock per jittered 1.6×1.6 patch of blocked terrain
    for (let gy = 0; gy < H / 1.5; gy++)
      for (let gx = 0; gx < W / 1.5; gx++) {
        const x = Math.min(W - 0.3, gx * 1.5 + 0.75 + (hash(gx, gy) - 0.5) * 0.7);
        const y = Math.min(H - 0.3, gy * 1.5 + 0.75 + (hash(gy + 9, gx) - 0.5) * 0.7);
        const c = g.cells[cellOf(x, y)];
        if (c !== FOREST && c !== ROCK) continue;
        this.scenery.push({ x, y, depth: depthOf(x, y), variant: Math.floor(hash(gx + 3, gy + 7) * 12), rock: c === ROCK });
      }
    this.scenery.sort((a, b) => a.depth - b.depth);
    this.fitCamera();
  }

  fitCamera() {
    const c = this.camera;
    // close enough to read the machines, wide enough to hold both bases
    c.zoom = fitZoom(c.width, c.height) * 1.25;
    c.cx = (MAP_BOUNDS.minX + MAP_BOUNDS.maxX) / 2 - 0.5;
    c.cy = (MAP_BOUNDS.minY + MAP_BOUNDS.maxY) / 2 + 0.5;
  }

  /** F toggles between the battle view and the whole field */
  toggleFit() {
    const c = this.camera;
    const all = fitZoom(c.width, c.height);
    if (c.zoom > all * 1.05) {
      c.zoom = all;
      c.cx = (MAP_BOUNDS.minX + MAP_BOUNDS.maxX) / 2;
      c.cy = (MAP_BOUNDS.minY + MAP_BOUNDS.maxY) / 2;
    } else this.fitCamera();
  }

  zoomAt(factor: number, px: number, py: number) {
    const c = this.camera;
    const [wx, wy] = toWorld(c, px, py);
    c.zoom = Math.max(fitZoom(c.width, c.height) * 0.9, Math.min(48, c.zoom * factor));
    const [nx, ny] = toWorld(c, px, py);
    this.pan((isoX(wx, wy) - isoX(nx, ny)) * c.zoom, (isoY(wx, wy) - isoY(nx, ny)) * c.zoom);
  }

  pan(dx: number, dy: number) {
    this.camera.cx += dx / this.camera.zoom;
    this.camera.cy += dy / this.camera.zoom;
    this.clamp();
  }

  centreOn(x: number, y: number) {
    this.camera.cx = isoX(x, y);
    this.camera.cy = isoY(x, y);
    this.clamp();
  }

  private clamp() {
    const c = this.camera;
    c.cx = Math.max(MAP_BOUNDS.minX + 10, Math.min(MAP_BOUNDS.maxX - 10, c.cx));
    c.cy = Math.max(MAP_BOUNDS.minY + 8, Math.min(MAP_BOUNDS.maxY - 6, c.cy));
  }

  showRoute(points: { x: number; y: number }[], seconds = 3) {
    this.route = { points, until: this.time + seconds };
  }

  private seen(x: number, y: number): boolean {
    return this.viewer === -1 || canSee(this.world!, this.viewer, x, y);
  }

  ingest() {
    const w = this.world!;
    this.effects.ingest(w.events, (x, y, side) => side === this.viewer || this.seen(x, y));
  }

  private buildGround(scale: number) {
    const w = this.world!;
    const margin = 6;
    const width = (MAP_BOUNDS.maxX + margin * 2) * scale;
    const height = (MAP_BOUNDS.maxY - MAP_BOUNDS.minY + margin * 2) * scale;
    const cv = this.ground ?? document.createElement('canvas');
    cv.width = Math.ceil(width);
    cv.height = Math.ceil(height);
    const g = cv.getContext('2d')!;
    g.fillStyle = OUTSIDE;
    g.fillRect(0, 0, cv.width, cv.height);
    const ox = margin * scale;
    const oy = (margin - MAP_BOUNDS.minY) * scale;
    // world coordinates from here on
    g.setTransform(COS * scale, -SIN * K * scale, SIN * scale, COS * K * scale, ox, oy);
    g.fillStyle = SAND;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(150,116,76,0.35)';
    g.lineWidth = 0.25;
    g.strokeRect(0, 0, W, H);
    // soft patches and pebbles
    for (let i = 0; i < 240; i++) {
      const x = hash(i, 1) * W;
      const y = hash(i, 2) * H;
      g.fillStyle = i % 2 ? 'rgba(255,244,220,0.14)' : 'rgba(196,160,110,0.045)';
      g.beginPath();
      g.arc(x, y, 0.6 + hash(i, 3) * 2.6, 0, 7);
      g.fill();
    }
    for (let i = 0; i < 1400; i++) {
      g.fillStyle = i % 3 ? 'rgba(146,112,72,0.35)' : 'rgba(255,250,235,0.6)';
      const r = 0.05 + hash(i, 6) * 0.11;
      g.fillRect(hash(i, 4) * W, hash(i, 5) * H, r, r);
    }
    const cells = w.grid.cells;
    const blob = (x: number, y: number, r: number, color: string) => {
      g.fillStyle = color;
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.fill();
    };
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const c = cells[idx(x, y)];
        if (c === SWAMP) blob(x + 0.5, y + 0.5, 1.15, '#a9a96d');
        else if (c === FOREST) blob(x + 0.5, y + 0.5, 1.2, '#cbc188');
        else if (c === ROCK) blob(x + 0.5, y + 0.5, 1.05, '#d0bea2');
      }
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (cells[idx(x, y)] !== SWAMP) continue;
        if (hash(x, y) < 0.45) blob(x + hash(x, y + 1), y + hash(x + 1, y), 0.35 + hash(y, x) * 0.5, '#8d9a63');
        else if (hash(x, y) > 0.9) {
          g.strokeStyle = 'rgba(232,238,200,0.8)';
          g.lineWidth = 0.09;
          g.beginPath();
          g.arc(x + 0.5, y + 0.5, 0.35, 0, 7);
          g.stroke();
        }
      }
    // building pads
    for (const p of w.pads) {
      const r = p.place === 'base' ? 2.4 : 2.2;
      g.fillStyle = 'rgba(150,120,86,0.08)';
      g.strokeStyle = p.side === -1 ? 'rgba(120,96,66,0.55)' : p.side === 0 ? 'rgba(31,143,148,0.45)' : 'rgba(221,90,34,0.45)';
      g.lineWidth = 0.12;
      g.setLineDash([0.6, 0.4]);
      g.fillRect(p.x - r, p.y - r, r * 2, r * 2);
      g.strokeRect(p.x - r, p.y - r, r * 2, r * 2);
      g.setLineDash([]);
    }
    // cables from the power plants to the base
    const map = mapOf(w);
    for (const s of [0, 1] as const) {
      g.strokeStyle = '#8b6b2e';
      g.lineWidth = 0.35;
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(map.power[s].x, map.power[s].y);
      g.lineTo(map.power[s].x, map.hq[s].y);
      g.lineTo(map.hq[s].x, map.hq[s].y);
      g.moveTo(map.power[s].x, map.factory[s].y);
      g.lineTo(map.factory[s].x, map.factory[s].y);
      g.stroke();
      g.strokeStyle = '#e3b04a';
      g.lineWidth = 0.14;
      g.stroke();
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    this.ground = cv;
    this.groundScale = scale;
  }

  private updateFog() {
    const w = this.world!;
    if (w.tick - this.fogTick < 5 && this.fogTick >= 0 && w.tick >= this.fogTick) return;
    this.fogTick = w.tick;
    const g = this.fog.getContext('2d')!;
    const img = g.createImageData(W, H);
    const side = w.sides[this.viewer === -1 ? 0 : this.viewer];
    for (let i = 0; i < W * H; i++) {
      const a = this.viewer === -1 || !w.fogOn || side.visible[i] ? 0 : side.explored[i] ? 62 : 128;
      img.data[i * 4] = 44;
      img.data[i * 4 + 1] = 38;
      img.data[i * 4 + 2] = 58;
      img.data[i * 4 + 3] = a;
    }
    g.putImageData(img, 0, 0);
  }

  private sprite(s: Sprite, x: number, y: number) {
    this.ctx.drawImage(s.canvas, Math.round(x * this.dpr - s.ax) / this.dpr, Math.round(y * this.dpr - s.ay) / this.dpr, s.canvas.width / this.dpr, s.canvas.height / this.dpr);
  }

  private shadow(x: number, y: number, rx: number, ry: number) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(92,66,38,0.22)';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, -0.28, 0, Math.PI * 2);
    ctx.fill();
  }

  private bar(x: number, y: number, width: number, value: number, color: string) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(20,24,32,0.75)';
    ctx.fillRect(x - width / 2 - 1, y - 1, width + 2, 5);
    ctx.fillStyle = color;
    ctx.fillRect(x - width / 2, y, width * Math.max(0, Math.min(1, value)), 3);
  }

  private hpColor(f: number, side: Side) {
    return f < 0.35 ? '#ff5a4a' : f < 0.65 ? '#ffc23d' : side === 0 ? '#4fe0d0' : '#ff8a3d';
  }

  private drawUnit(u: Unit, x: number, y: number, sx: number, sy: number) {
    const c = this.camera;
    const z = c.zoom;
    const moving = u.vel > 0.6;
    if (moving && Math.random() < 0.05 && u.role === 'combat') this.effects.dust(x - Math.cos(u.heading) * 1.4, y - Math.sin(u.heading) * 1.4);
    const phase = moving ? Math.floor(this.time * 9 + u.id) : u.id;
    if (u.role === 'miner') {
      this.shadow(sx, sy, z * 1.15, z * 0.55);
      const cargo = u.cargo > 0 ? u.cargoKind : 'none';
      this.sprite(this.unitSprites.miner(u.side, u.heading, phase, cargo), sx, sy);
      if (u.task === 'mining') {
        this.ctx.fillStyle = PALETTES[u.side].glow;
        for (let i = 0; i < 3; i++) {
          const [px, py] = toScreen(c, x + Math.cos(u.heading) * (1.1 + Math.random()), y + Math.sin(u.heading) * (1.1 + Math.random()), Math.random());
          this.ctx.fillRect(px, py, 2, 2);
        }
      }
      if (u.task === 'building' && Math.random() < 0.3)
        this.effects.ingest([{ type: 'hit', x: x + Math.cos(u.heading), y: y + Math.sin(u.heading), side: u.side, weapon: 'mg', splash: 0, armorArc: 'front', blocked: 0 }], () => true);
    } else {
      const r = this.unitSprites.robot(u.design!, u.side, u.heading, u.aim, moving ? phase : 0);
      this.shadow(sx, sy, r.shadow[0] * z * UNIT_SCALE, r.shadow[1] * z * UNIT_SCALE * 0.55);
      const bob = u.design!.chassis === 'medium' && moving ? Math.abs(Math.sin(this.time * 9 + u.id)) * z * 0.06 : 0;
      this.sprite(r.hull, sx, sy - bob);
      // recoil kicks the turret back for a moment
      const kick = Math.max(0, 0.12 - (this.world!.time - u.lastShot)) * 2;
      const [tx, ty] = toScreen(c, x + r.tx * UNIT_SCALE - Math.cos(u.aim) * kick, y + r.ty * UNIT_SCALE - Math.sin(u.aim) * kick, r.tz * UNIT_SCALE);
      this.sprite(r.turret, tx, ty - bob);
    }
    const frac = u.hp / u.stats.hp;
    if (frac < 0.999 || u.id === this.hoverId) {
      const top = u.stats.supply >= 3 ? 3.3 : u.stats.supply === 2 ? 3.7 : 2.1;
      this.bar(sx, sy - top * z, z * (u.stats.supply >= 2 ? 2.2 : 1.4), frac, this.hpColor(frac, u.side));
    }
  }

  private drawBuilding(b: Building, sx: number, sy: number) {
    const ctx = this.ctx;
    const z = this.camera.zoom;
    const def = BUILDINGS[b.type];
    const sprite = this.sprites.building(b.type, b.side);
    if (b.progress < 1) {
      // blueprint ghost, then the finished part grows from the ground
      const w = sprite.canvas.width / this.dpr;
      const h = sprite.canvas.height / this.dpr;
      ctx.globalAlpha = 0.2;
      this.sprite(sprite, sx, sy);
      ctx.globalAlpha = 1;
      const shown = h * b.progress;
      ctx.drawImage(sprite.canvas, 0, (h - shown) * this.dpr, sprite.canvas.width, shown * this.dpr, sx - sprite.ax / this.dpr, sy - sprite.ay / this.dpr + h - shown, w, shown);
      this.scaffold(b, def.half);
      this.bar(sx, sy - def.half * z * 1.5, def.half * z * 1.6, b.progress, '#ffd23f');
    } else {
      this.sprite(sprite, sx, sy);
      if (b.type === 'turret' || b.type === 'arty' || b.type === 'hq') {
        const gun = this.sprites.gun(b.type, b.side, b.aim);
        const off = b.type === 'hq' ? (b.side ? [-1.6, -2.4] : [2.4, -1.6]) : [0, 0];
        const [gx, gy] = toScreen(this.camera, b.x + off[0] * BUILDING_SCALE, b.y + off[1] * BUILDING_SCALE, gun.height * BUILDING_SCALE);
        this.sprite(gun.sprite, gx, gy);
      }
      if (b.type === 'radar') {
        const [gx, gy] = toScreen(this.camera, b.x, b.y, 4.8 * BUILDING_SCALE);
        const a = this.time * 1.6;
        ctx.fillStyle = PALETTES[b.side].cream;
        ctx.strokeStyle = '#3a302b';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(gx, gy, z * (0.35 + Math.abs(Math.cos(a)) * 1.1), z * 0.8, Math.sin(a) * 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      if (b.type === 'dock' && b.repairing) {
        ctx.fillStyle = '#7dffb0';
        for (let i = 0; i < 5; i++) {
          const k = (this.time * 0.8 + i / 5) % 1;
          const [px, py] = toScreen(this.camera, b.x + Math.cos(i * 2.2) * 2.4, b.y + Math.sin(i * 2.2) * 2.4, k * 3);
          ctx.globalAlpha = 1 - k;
          ctx.fillRect(px - 3, py - 1, 7, 3);
          ctx.fillRect(px - 1, py - 3, 3, 7);
        }
        ctx.globalAlpha = 1;
      }
    }
    const frac = b.hp / b.maxHp;
    if (b.progress >= 1 && (frac < 0.999 || b.type === 'hq' || b.id === this.hoverId))
      this.bar(sx, sy - (b.type === 'hq' ? 9.2 : def.half * 1.9) * z, def.half * z * 1.8, frac, this.hpColor(frac, b.side));
    if (b.progress >= 1 && frac < 0.55 && Math.random() < 0.08) this.effects.dust(b.x + (Math.random() - 0.5) * def.half, b.y + (Math.random() - 0.5) * def.half);
  }

  private scaffold(b: Building, half: number) {
    const ctx = this.ctx;
    const height = half * 1.4;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([dx, dy]) => [b.x + dx * half, b.y + dy * half]);
    ctx.strokeStyle = '#b98a2e';
    ctx.lineWidth = Math.max(1.5, this.camera.zoom * 0.14);
    ctx.beginPath();
    for (const [x, y] of corners) {
      ctx.moveTo(...toScreen(this.camera, x, y, 0));
      ctx.lineTo(...toScreen(this.camera, x, y, height));
    }
    for (const z of [height, height * Math.max(0.15, b.progress)]) {
      corners.forEach(([x, y], i) => {
        const [nx, ny] = corners[(i + 1) % 4];
        ctx.moveTo(...toScreen(this.camera, x, y, z));
        ctx.lineTo(...toScreen(this.camera, nx, ny, z));
      });
    }
    ctx.stroke();
  }

  private drawProjectiles(alpha: number) {
    const w = this.world!;
    const ctx = this.ctx;
    const z = this.camera.zoom;
    ctx.lineCap = 'round';
    for (const p of w.projectiles) {
      if (p.side !== this.viewer && !this.seen(p.x, p.y)) continue;
      const k = Math.min(1, (p.t + alpha * 0.05) / p.dur);
      const dx = p.tx - p.sx;
      const dy = p.ty - p.sy;
      const len = Math.hypot(dx, dy) || 1;
      const color = PALETTES[p.side].shot;
      const height = (q: number) => (p.indirect ? 1.2 + Math.sin(Math.PI * q) * len * 0.3 : 1.3);
      const at = (q: number): [number, number] => toScreen(this.camera, p.sx + dx * q, p.sy + dy * q, height(q));
      const tail = p.weapon === 'rail' ? 9 : p.weapon === 'mg' || p.weapon === 'turret' ? 1.5 : p.indirect ? 1 : 3;
      const [hx, hy] = at(k);
      const [tx, ty] = at(Math.max(0, k - tail / len));
      const width = p.weapon === 'mg' || p.weapon === 'turret' ? 0.14 : p.weapon === 'long' ? 0.36 : p.weapon === 'rail' ? 0.3 : 0.28;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = z * width * 2.2;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = z * width;
      ctx.strokeStyle = p.weapon === 'plasma' ? '#c79bff' : color;
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = z * width * 0.4;
      ctx.stroke();
      if (p.indirect || p.weapon === 'plasma') {
        ctx.fillStyle = p.indirect ? '#3b3a40' : '#d9bcff';
        ctx.beginPath();
        ctx.arc(hx, hy, z * 0.28, 0, 7);
        ctx.fill();
      }
      if (p.indirect) {
        const [mx, my] = toScreen(this.camera, p.tx, p.ty);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 0.6;
        ctx.beginPath();
        ctx.ellipse(mx, my, p.splash * z, p.splash * z * 0.6, -0.28, 0, 7);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
  }

  draw(alpha: number, dt: number) {
    const w = this.world;
    if (!w) return;
    this.time += dt;
    const ctx = this.ctx;
    const c = this.camera;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.sprites.setScale(c.zoom * this.dpr * BUILDING_SCALE);
    this.unitSprites.setScale(c.zoom * this.dpr * UNIT_SCALE);
    const scale = Math.min(30, Math.max(12, Math.round((c.zoom * this.dpr) / 4) * 4));
    if (!this.ground || this.groundScale !== scale) this.buildGround(scale);
    ctx.fillStyle = OUTSIDE;
    ctx.fillRect(0, 0, c.width, c.height);
    const margin = 6;
    const gx = (-margin - c.cx) * c.zoom + c.width / 2;
    const gy = (MAP_BOUNDS.minY - margin - c.cy) * c.zoom + c.height / 2;
    const ratio = c.zoom / this.groundScale;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.ground!, gx, gy, this.ground!.width * ratio, this.ground!.height * ratio);
    this.effects.update(dt);
    this.effects.drawDecals(ctx, c);

    this.updateFog();
    ctx.save();
    const [ox, oy] = toScreen(c, 0, 0);
    ctx.transform(COS * c.zoom, -SIN * K * c.zoom, SIN * c.zoom, COS * K * c.zoom, ox, oy);
    ctx.drawImage(this.fog, 0, 0, W, H);
    ctx.restore();

    if (this.route && this.route.until > this.time) {
      ctx.strokeStyle = 'rgba(31,143,148,0.85)';
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -this.time * 40;
      ctx.beginPath();
      this.route.points.forEach((p, i) => {
        const [x, y] = toScreen(c, p.x, p.y);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // ---- depth sorted objects
    const items: Item[] = [];
    const visible = (sx: number, sy: number, pad: number) => sx > -pad && sy > -pad && sx < c.width + pad && sy < c.height + pad;
    const side = this.viewer === -1 ? null : w.sides[this.viewer];
    for (const t of this.scenery) {
      const [sx, sy] = toScreen(c, t.x, t.y);
      if (!visible(sx, sy, c.zoom * 4)) continue;
      const dim = !!side && w.fogOn && !side.explored[cellOf(t.x, t.y)];
      items.push({ depth: t.depth, draw: () => this.sprite(t.rock ? this.sprites.rock(t.variant) : this.sprites.tree(t.variant, dim), sx, sy) });
    }
    for (const d of w.deposits) {
      const [sx, sy] = toScreen(c, d.x, d.y);
      if (d.amount <= 0) continue;
      items.push({ depth: depthOf(d.x, d.y) - 0.5, draw: () => this.sprite(this.sprites.deposit(d.kind, d.amount / d.max), sx, sy) });
    }
    for (const r of w.wrecks) {
      if (!this.seen(r.x, r.y)) continue;
      const [sx, sy] = toScreen(c, r.x, r.y);
      items.push({ depth: depthOf(r.x, r.y) - 1, draw: () => this.wreck(sx, sy, r.id, r.chassis, r.side) });
    }
    for (const b of w.buildings) {
      const [sx, sy] = toScreen(c, b.x, b.y);
      // buildings stay on the map even under fog (the player knows them)
      items.push({ depth: depthOf(b.x, b.y) + BUILDINGS[b.type].half * 0.35, draw: () => this.drawBuilding(b, sx, sy) });
    }
    for (const u of w.units) {
      const x = u.px + (u.x - u.px) * alpha;
      const y = u.py + (u.y - u.py) * alpha;
      if (u.side !== this.viewer && !this.seen(x, y)) continue;
      const [sx, sy] = toScreen(c, x, y);
      if (!visible(sx, sy, c.zoom * 6)) continue;
      items.push({ depth: depthOf(x, y), draw: () => this.drawUnit(u, x, y, sx, sy) });
    }
    items.sort((a, b) => a.depth - b.depth);
    for (const it of items) it.draw();

    this.drawProjectiles(alpha);
    this.effects.draw(ctx, c);
    this.drawHover();
  }

  private wreck(sx: number, sy: number, seed: number, chassis: string, side: Side) {
    const ctx = this.ctx;
    const z = this.camera.zoom * (chassis === 'heavy' ? 1.4 : chassis === 'medium' ? 1.1 : 0.8);
    this.shadow(sx, sy, z, z * 0.5);
    for (let i = 0; i < 6; i++) {
      const x = sx + (hash(seed, i) - 0.5) * z * 1.8;
      const y = sy + (hash(i, seed) - 0.5) * z * 0.9;
      const r = z * (0.14 + hash(seed + i, 3) * 0.2);
      ctx.fillStyle = i % 3 === 0 ? PALETTES[side].dark : i % 3 === 1 ? '#6a6560' : '#4b4744';
      ctx.strokeStyle = 'rgba(40,30,26,0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - r, y);
      ctx.lineTo(x - r * 0.2, y - r * 0.9);
      ctx.lineTo(x + r, y - r * 0.2);
      ctx.lineTo(x + r * 0.3, y + r * 0.6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  private drawHover() {
    const e = this.world!.byId.get(this.hoverId);
    if (!e) return;
    if (e.kind === 'unit' && e.side !== this.viewer && !this.seen(e.x, e.y)) return;
    const c = this.camera;
    const r = e.kind === 'unit' ? e.stats.radius * 1.5 : BUILDINGS[e.type].half * 1.3;
    const [sx, sy] = toScreen(c, e.x, e.y);
    this.ctx.strokeStyle = e.side === this.viewer ? '#127a80' : '#b8431a';
    this.ctx.lineWidth = 2;
    this.ctx.beginPath();
    this.ctx.ellipse(sx, sy, r * c.zoom, r * c.zoom * 0.58, -0.28, 0, Math.PI * 2);
    this.ctx.stroke();
  }

  /** topmost unit or building under a screen point */
  pick(px: number, py: number): Unit | Building | null {
    const w = this.world;
    if (!w) return null;
    const c = this.camera;
    let best: Unit | Building | null = null;
    let bd = Infinity;
    for (const u of w.units) {
      if (u.side !== this.viewer && !this.seen(u.x, u.y)) continue;
      const [sx, sy] = toScreen(c, u.x, u.y, u.stats.radius);
      const d = Math.hypot(px - sx, py - sy);
      if (d < Math.max(12, u.stats.radius * 1.5 * c.zoom) && d < bd) {
        bd = d;
        best = u;
      }
    }
    if (best) return best;
    for (const b of w.buildings) {
      const half = BUILDINGS[b.type].half;
      const [sx, sy] = toScreen(c, b.x, b.y, half * 0.5);
      if (Math.abs(px - sx) < half * c.zoom * 1.1 && Math.abs(py - sy) < half * c.zoom * 0.9) return b;
    }
    return null;
  }
}
