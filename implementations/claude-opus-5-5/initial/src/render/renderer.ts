import { Camera, HH, HW, TEAM_COLORS, isoX, isoY, toScreen } from './iso';
import {
  BUILDING_ANCHOR,
  Painter,
  ROBOT_ANCHOR,
  SPRITE_SCALE,
  buildingSprite,
  drawDeposit,
  drawFrame,
  drawRock,
  drawTree,
  drawTurretGun,
  drawWorker,
  hullSprite,
  turretSprite,
} from './sprites';
import { MAP_H, MAP_W, Terrain } from '../sim/map';
import type { Building, Fx, Team, Unit, World } from '../sim/world';
import { Rng } from '../sim/rng';

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  t: number;
  kind: 'smoke' | 'debris' | 'spark' | 'fire';
  size: number;
  color: string;
}

const TERRAIN_PAD = 40;

export class Renderer {
  ctx: CanvasRenderingContext2D;
  cam: Camera;
  terrain: HTMLCanvasElement | null = null;
  terrainFor: World | null = null;
  fogCanvas = document.createElement('canvas');
  particles: Particle[] = [];
  seenFx = new WeakSet<Fx>();
  treeSprites: HTMLCanvasElement[] = [];
  rockSprites: HTMLCanvasElement[] = [];
  depSprites = new Map<string, HTMLCanvasElement>();
  forestCells: { x: number; y: number; v: number; ox: number; oy: number; rock: boolean }[] = [];
  viewTeam: Team = 0;
  spectator = false;
  showPads = true;
  time = 0;

  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.cam = { x: 0, y: 0, zoom: 1.25, w: canvas.width, h: canvas.height };
    this.fogCanvas.width = MAP_W;
    this.fogCanvas.height = MAP_H;
    for (let v = 0; v < 4; v++) this.treeSprites.push(this.envSprite((p) => drawTree(p, v)));
    for (let v = 0; v < 3; v++) this.rockSprites.push(this.envSprite((p) => drawRock(p, v)));
  }

  private envSprite(fn: (p: Painter) => void): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 64 * SPRITE_SCALE;
    c.height = 80 * SPRITE_SCALE;
    const p = new Painter(c.getContext('2d')!, 32 * SPRITE_SCALE, 62 * SPRITE_SCALE, SPRITE_SCALE);
    fn(p);
    return c;
  }

  resize(w: number, h: number) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.cam.w = this.canvas.width;
    this.cam.h = this.canvas.height;
  }

  centerOn(x: number, y: number) {
    this.cam.x = isoX(x, y);
    this.cam.y = isoY(x, y);
  }

  clampCamera() {
    const minX = isoX(0, 0) - 200,
      maxX = isoX(MAP_W, MAP_H) + 200;
    const minY = isoY(MAP_W, 0) - 200,
      maxY = isoY(0, MAP_H) + 200;
    this.cam.x = Math.max(minX, Math.min(maxX, this.cam.x));
    this.cam.y = Math.max(minY, Math.min(maxY, this.cam.y));
    this.cam.zoom = Math.max(0.45, Math.min(2.6, this.cam.zoom));
  }

  // ---------------------------------------------------------------- terrain cache

  private buildTerrain(w: World) {
    const W = (MAP_W + MAP_H) * HW + TERRAIN_PAD * 2;
    const H = (MAP_W + MAP_H) * HH + TERRAIN_PAD * 2;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d')!;
    const ox = TERRAIN_PAD,
      oy = TERRAIN_PAD + MAP_W * HH;
    const rng = new Rng(w.map.terrainHash() ^ 0x5eed);
    // base sand
    ctx.fillStyle = '#d9c39a';
    ctx.fillRect(0, 0, W, H);
    const cell = (x: number, y: number, color: string) => {
      const sx = ox + (x + y) * HW,
        sy = oy + (y - x) * HH;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + HW, sy - HH);
      ctx.lineTo(sx + 2 * HW, sy);
      ctx.lineTo(sx + HW, sy + HH);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };
    for (let y = 0; y < MAP_H; y++)
      for (let x = 0; x < MAP_W; x++) {
        const tt = w.map.terrain[y * MAP_W + x];
        const n = Math.sin(x * 0.37 + y * 0.21) * 0.5 + Math.sin(x * 0.11 - y * 0.29) * 0.5;
        let col: string;
        if (tt === Terrain.Swamp) col = n > 0.2 ? '#7f8a52' : '#8a9158';
        else if (tt === Terrain.Forest) col = '#a9a46a';
        else if (tt === Terrain.Rock) col = '#c9b68f';
        else {
          const l = 236 + Math.round(n * 6 + rng.range(-2, 2));
          col = `rgb(${l},${l - 20},${l - 56})`;
        }
        cell(x, y, col);
      }
    // swamp puddles & reeds
    for (let y = 0; y < MAP_H; y++)
      for (let x = 0; x < MAP_W; x++) {
        if (w.map.terrain[y * MAP_W + x] !== Terrain.Swamp) continue;
        const sx = ox + (x + y + 1) * HW,
          sy = oy + (y - x) * HH;
        if (rng.next() < 0.35) {
          ctx.fillStyle = 'rgba(70,95,80,0.55)';
          ctx.beginPath();
          ctx.ellipse(sx + rng.range(-6, 6), sy + rng.range(-3, 3), rng.range(5, 11), rng.range(2.5, 5), 0, 0, Math.PI * 2);
          ctx.fill();
        }
        if (rng.next() < 0.25) {
          ctx.strokeStyle = '#5d6b33';
          ctx.lineWidth = 1;
          for (let k = 0; k < 3; k++) {
            const bx = sx + rng.range(-8, 8),
              by = sy + rng.range(-3, 3);
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + rng.range(-2, 2), by - rng.range(5, 9));
            ctx.stroke();
          }
        }
      }
    // pebbles / sand specks
    for (let i = 0; i < 2600; i++) {
      const x = rng.range(0, MAP_W),
        y = rng.range(0, MAP_H);
      const tt = w.map.terrain[Math.floor(y) * MAP_W + Math.floor(x)];
      if (tt !== Terrain.Ground) continue;
      const sx = ox + (x + y) * HW,
        sy = oy + (y - x) * HH;
      ctx.fillStyle = rng.next() < 0.5 ? 'rgba(170,140,100,0.35)' : 'rgba(255,250,235,0.35)';
      ctx.beginPath();
      ctx.ellipse(sx, sy, rng.range(1, 3), rng.range(0.6, 1.6), 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // map border
    ctx.strokeStyle = 'rgba(120,90,50,0.6)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + MAP_W * HW, oy - MAP_W * HH);
    ctx.lineTo(ox + (MAP_W + MAP_H) * HW, oy + (MAP_H - MAP_W) * HH);
    ctx.lineTo(ox + MAP_H * HW, oy + MAP_H * HH);
    ctx.closePath();
    ctx.stroke();
    this.terrain = c;
    this.terrainFor = w;
    // trees and rocks list
    this.forestCells = [];
    for (let y = 0; y < MAP_H; y++)
      for (let x = 0; x < MAP_W; x++) {
        const tt = w.map.terrain[y * MAP_W + x];
        if (tt === Terrain.Forest || tt === Terrain.Rock) {
          const rock = tt === Terrain.Rock;
          if (rock && (x + y) % 2 === 1 && rng.next() < 0.5) continue;
          this.forestCells.push({ x: x + 0.5, y: y + 0.5, v: rng.int(0, 3), ox: rng.range(-0.25, 0.25), oy: rng.range(-0.25, 0.25), rock });
        }
      }
  }

  // ---------------------------------------------------------------- frame

  render(w: World, alpha: number, dt: number) {
    this.time += dt;
    if (this.terrainFor !== w) {
      this.buildTerrain(w);
      this.particles = [];
    }
    const ctx = this.ctx;
    const cam = this.cam;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#c8b089';
    ctx.fillRect(0, 0, cam.w, cam.h);
    // terrain
    const [tx, ty] = toScreen(cam, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.terrain!, tx - TERRAIN_PAD * cam.zoom, ty - (TERRAIN_PAD + MAP_W * HH) * cam.zoom, this.terrain!.width * cam.zoom, this.terrain!.height * cam.zoom);

    const visible = (x: number, y: number) => this.spectator || w.isVisibleTo(this.viewTeam, x, y);
    const explored = (x: number, y: number) => {
      if (this.spectator || !w.fogEnabled) return true;
      const cx = Math.floor(x),
        cy = Math.floor(y);
      return w.teams[this.viewTeam].explored[cy * MAP_W + cx] === 1;
    };

    // flat decals: pads, wrecks
    if (this.showPads) {
      const used = new Set(w.buildings.map((b) => b.padId));
      for (const pad of w.map.pads) {
        if (pad.team !== this.viewTeam || used.has(pad.id)) continue;
        this.diamond(pad.x - 2, pad.y - 2, 4, 'rgba(31,154,160,0.10)', 'rgba(31,154,160,0.55)', true);
      }
    }
    for (const wr of w.wrecks) {
      if (!explored(wr.x, wr.y)) continue;
      const [sx, sy] = toScreen(cam, wr.x, wr.y);
      const r = (6 + wr.size * 10) * cam.zoom;
      ctx.fillStyle = 'rgba(40,36,30,0.55)';
      ctx.beginPath();
      ctx.ellipse(sx, sy, r, r * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(90,85,80,0.9)';
      for (let k = 0; k < 4; k++) ctx.fillRect(sx + Math.cos(k * 2 + wr.id) * r * 0.6 - 2 * cam.zoom, sy + Math.sin(k * 2 + wr.id) * r * 0.3 - 2 * cam.zoom, 4 * cam.zoom, 3 * cam.zoom);
    }

    // depth sorted objects
    type Item = { d: number; draw: () => void };
    const items: Item[] = [];
    const margin = 120 * cam.zoom;
    const onScreen = (x: number, y: number) => {
      const [sx, sy] = toScreen(cam, x, y);
      return sx > -margin && sy > -margin * 1.5 && sx < cam.w + margin && sy < cam.h + margin;
    };
    for (const f of this.forestCells) {
      const x = f.x + f.ox,
        y = f.y + f.oy;
      if (!onScreen(x, y)) continue;
      items.push({
        d: y - x,
        draw: () => {
          const spr = f.rock ? this.rockSprites[f.v % 3] : this.treeSprites[f.v];
          const [sx, sy] = toScreen(cam, x, y);
          const k = cam.zoom / SPRITE_SCALE;
          ctx.drawImage(spr, sx - 32 * SPRITE_SCALE * k, sy - 62 * SPRITE_SCALE * k, spr.width * k, spr.height * k);
        },
      });
    }
    for (const d of w.map.deposits) {
      if (!onScreen(d.x, d.y) || d.amount <= 0) continue;
      items.push({ d: d.y - d.x - 0.5, draw: () => this.drawDeposit(d.kind, d.amount, d.id, d.x, d.y) });
    }
    for (const b of w.buildings) {
      if (!onScreen(b.x, b.y)) continue;
      items.push({ d: b.y - b.x, draw: () => this.drawBuilding(w, b) });
    }
    for (const u of w.units) {
      const x = u.px + (u.x - u.px) * alpha,
        y = u.py + (u.y - u.py) * alpha;
      if (!onScreen(x, y)) continue;
      if (u.team !== this.viewTeam && !visible(u.x, u.y)) continue;
      items.push({ d: y - x, draw: () => this.drawUnit(u, x, y) });
    }
    items.sort((a, b) => a.d - b.d);
    for (const it of items) it.draw();

    // shells
    for (const s of w.shells) {
      const k = s.t / s.total;
      const x = s.x0 + (s.tx - s.x0) * k,
        y = s.y0 + (s.ty - s.y0) * k;
      const z = Math.sin(k * Math.PI) * (2 + s.total * 1.5);
      if (!visible(x, y) && !visible(s.x0, s.y0)) continue;
      const [sx, sy] = toScreen(cam, x, y, z);
      ctx.fillStyle = '#2b2b2b';
      ctx.beginPath();
      ctx.arc(sx, sy, 3 * cam.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,200,80,0.7)';
      ctx.beginPath();
      ctx.arc(sx, sy, 1.5 * cam.zoom, 0, Math.PI * 2);
      ctx.fill();
    }

    this.drawFx(w, visible, dt);
    this.drawParticles(dt);
    this.drawBars(w, alpha, visible);
    if (w.fogEnabled && !this.spectator) this.drawFog(w);
    this.drawRallyMarker(w);
  }

  private diamond(x: number, y: number, s: number, fill: string, stroke: string, dashed = false) {
    const ctx = this.ctx,
      cam = this.cam;
    const a = toScreen(cam, x, y),
      b = toScreen(cam, x + s, y),
      c = toScreen(cam, x + s, y + s),
      d = toScreen(cam, x, y + s);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(c[0], c[1]);
    ctx.lineTo(d[0], d[1]);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.setLineDash(dashed ? [6 * cam.zoom, 5 * cam.zoom] : []);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5 * cam.zoom;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawDeposit(kind: 'metal' | 'crystal', amount: number, id: number, x: number, y: number) {
    const frac = Math.min(1, amount / (kind === 'metal' ? 1800 : 600));
    const bucket = Math.ceil(frac * 4);
    const key = `${kind}|${bucket}|${id % 5}`;
    let spr = this.depSprites.get(key);
    if (!spr) {
      spr = document.createElement('canvas');
      spr.width = 110 * SPRITE_SCALE;
      spr.height = 90 * SPRITE_SCALE;
      const p = new Painter(spr.getContext('2d')!, 55 * SPRITE_SCALE, 60 * SPRITE_SCALE, SPRITE_SCALE);
      drawDeposit(p, kind, bucket / 4, id);
      this.depSprites.set(key, spr);
    }
    const [sx, sy] = toScreen(this.cam, x, y);
    const k = this.cam.zoom / SPRITE_SCALE;
    this.ctx.drawImage(spr, sx - 55 * SPRITE_SCALE * k, sy - 60 * SPRITE_SCALE * k, spr.width * k, spr.height * k);
  }

  private drawBuilding(w: World, b: Building) {
    const ctx = this.ctx,
      cam = this.cam;
    const [sx, sy] = toScreen(cam, b.x, b.y);
    if (b.built < 1) {
      const p = new Painter(ctx, sx, sy, cam.zoom);
      drawFrame(p, b.team, b.size, b.built);
      this.progressBar(sx, sy - (30 + b.size * 6) * cam.zoom, b.built, '#f2b632');
      return;
    }
    const spr = buildingSprite(b.type, b.team, b.size);
    const k = cam.zoom / SPRITE_SCALE;
    ctx.drawImage(spr, sx - BUILDING_ANCHOR.x * k, sy - BUILDING_ANCHOR.y * k, spr.width * k, spr.height * k);
    if (b.type === 'turret' || b.type === 'artillery') {
      const tgt = w.unit(b.targetId);
      const a = tgt ? Math.atan2(tgt.y - b.y, tgt.x - b.x) : b.team === 0 ? -0.6 : Math.PI - 0.6;
      drawTurretGun(new Painter(ctx, sx, sy, cam.zoom), b.team, a, b.type === 'artillery');
    }
    if (b.type === 'factory' && b.prod) {
      // production glow + progress
      this.progressBar(sx, sy - 70 * cam.zoom, b.prod.progress, TEAM_COLORS[b.team].glow);
    }
    if (b.type === 'power') {
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 4 + b.id);
      const p = new Painter(ctx, sx, sy, cam.zoom);
      p.glow(-0.6, 0.55, 1.5, 10 + pulse * 6, `rgba(120,230,255,${0.25 + pulse * 0.25})`);
    }
    if (b.type === 'dock' && b.repairingNow) {
      const p = new Painter(ctx, sx, sy, cam.zoom);
      p.glow(0, 0, 0.3, 26, 'rgba(70,209,122,0.45)');
    }
  }

  private progressBar(x: number, y: number, v: number, color: string) {
    const ctx = this.ctx;
    const w = 42 * this.cam.zoom,
      h = 5 * this.cam.zoom;
    ctx.fillStyle = 'rgba(20,25,35,0.85)';
    ctx.fillRect(x - w / 2 - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = color;
    ctx.fillRect(x - w / 2, y, w * Math.max(0, Math.min(1, v)), h);
  }

  private drawUnit(u: Unit, x: number, y: number) {
    const ctx = this.ctx,
      cam = this.cam;
    const [sx, sy] = toScreen(cam, x, y);
    if (u.kind === 'worker') {
      const p = new Painter(ctx, sx, sy, cam.zoom * 1.35);
      drawWorker(p, u.team, u.angle, u.carry, u.carryKind, u.job === 'mining' || u.job === 'building' ? Math.sin(this.time * 12) : 0);
      if (u.job === 'building' && Math.sin(this.time * 20 + u.id) > 0.6) p.glow(0.4, 0, 0.4, 6, 'rgba(255,220,120,0.9)');
      return;
    }
    const d = u.design!;
    const hb = ((Math.round((u.angle / (Math.PI * 2)) * 16) % 16) + 16) % 16;
    const tb = ((Math.round((u.turret / (Math.PI * 2)) * 32) % 32) + 32) % 32;
    const k = cam.zoom / SPRITE_SCALE;
    const hull = hullSprite(d, u.team, hb);
    const tur = turretSprite(d, u.team, tb);
    const bob = u.moving ? Math.sin(this.time * 16 + u.id) * 0.6 * cam.zoom : 0;
    ctx.drawImage(hull, sx - ROBOT_ANCHOR.x * k, sy - ROBOT_ANCHOR.y * k + bob, hull.width * k, hull.height * k);
    ctx.drawImage(tur, sx - ROBOT_ANCHOR.x * k, sy - ROBOT_ANCHOR.y * k + bob, tur.width * k, tur.height * k);
    if (u.stats!.needsDeploy && u.deployT >= u.stats!.deployTime) {
      // deployed outriggers indicator
      ctx.strokeStyle = 'rgba(242,182,50,0.8)';
      ctx.lineWidth = 1.5 * cam.zoom;
      ctx.beginPath();
      ctx.ellipse(sx, sy, 16 * cam.zoom * u.radius * 1.6, 8 * cam.zoom * u.radius * 1.6, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (u.overheated) {
      const p = new Painter(ctx, sx, sy, cam.zoom);
      p.glow(0, 0, 0.9, 8, 'rgba(255,90,40,0.7)');
    }
  }

  private drawBars(w: World, alpha: number, visible: (x: number, y: number) => boolean) {
    const ctx = this.ctx,
      cam = this.cam;
    for (const u of w.units) {
      if (u.hp >= u.maxHp - 0.5) continue;
      if (u.team !== this.viewTeam && !visible(u.x, u.y)) continue;
      const x = u.px + (u.x - u.px) * alpha,
        y = u.py + (u.y - u.py) * alpha;
      const [sx, sy] = toScreen(cam, x, y, 1.3 + u.radius);
      const bw = (14 + u.radius * 18) * cam.zoom;
      ctx.fillStyle = 'rgba(15,20,28,0.8)';
      ctx.fillRect(sx - bw / 2 - 1, sy - 1, bw + 2, 4 * cam.zoom + 2);
      const f = u.hp / u.maxHp;
      ctx.fillStyle = f > 0.5 ? (u.team === 0 ? '#5be7ff' : '#ff9a4d') : f > 0.25 ? '#f2b632' : '#ff4d3a';
      ctx.fillRect(sx - bw / 2, sy, bw * f, 4 * cam.zoom);
    }
    for (const b of w.buildings) {
      if (b.hp >= b.maxHp - 1 || b.built < 1) continue;
      const [sx, sy] = toScreen(cam, b.x, b.y, 2.6 + b.size * 0.3);
      const bw = b.size * 14 * cam.zoom;
      ctx.fillStyle = 'rgba(15,20,28,0.85)';
      ctx.fillRect(sx - bw / 2 - 1, sy - 1, bw + 2, 6 * cam.zoom + 2);
      ctx.fillStyle = b.team === 0 ? '#3fc4c4' : '#ff9a4d';
      ctx.fillRect(sx - bw / 2, sy, (bw * b.hp) / b.maxHp, 6 * cam.zoom);
    }
  }

  private drawFx(w: World, visible: (x: number, y: number) => boolean, dt: number) {
    const ctx = this.ctx,
      cam = this.cam;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const f of w.fx) {
      if (!visible(f.x, f.y) && !visible(f.x2, f.y2)) continue;
      const fresh = !this.seenFx.has(f);
      if (fresh) {
        this.seenFx.add(f);
        this.spawnParticles(f);
      }
      const k = 1 - f.t / f.life;
      const tc = TEAM_COLORS[f.team];
      if (f.kind === 'tracer' || f.kind === 'laser' || f.kind === 'cannon' || f.kind === 'plasma' || f.kind === 'rail') {
        const [ax, ay] = toScreen(cam, f.x, f.y, 0.55);
        const [bx, by] = toScreen(cam, f.x2, f.y2, 0.4);
        const color = f.kind === 'plasma' ? '#c58bff' : f.kind === 'rail' ? '#e6f6ff' : tc.beam;
        if (f.kind === 'cannon' || f.kind === 'tracer') {
          // travelling bolt
          const p = Math.min(1, f.t / f.life);
          const hx = ax + (bx - ax) * p,
            hy = ay + (by - ay) * p;
          const tx = ax + (bx - ax) * Math.max(0, p - 0.35),
            ty = ay + (by - ay) * Math.max(0, p - 0.35);
          ctx.strokeStyle = color;
          ctx.lineWidth = (f.kind === 'cannon' ? 4 : 2) * cam.zoom;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(hx, hy);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(255,255,255,0.9)';
          ctx.lineWidth = 1.2 * cam.zoom;
          ctx.stroke();
          if (f.t < 0.06) this.flash(ax, ay, (f.kind === 'cannon' ? 10 : 5) * cam.zoom, color);
        } else {
          ctx.strokeStyle = color;
          ctx.globalAlpha = k;
          ctx.lineWidth = (f.kind === 'rail' ? 5 : 3.5) * cam.zoom;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2 * cam.zoom;
          ctx.stroke();
          ctx.globalAlpha = 1;
          this.flash(bx, by, 6 * cam.zoom * k, color);
        }
      } else if (f.kind === 'boom') {
        const [sx, sy] = toScreen(cam, f.x, f.y, 0.3);
        const r = (10 + f.size * 12) * cam.zoom * (0.5 + (1 - k) * 0.9);
        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
        g.addColorStop(0, `rgba(255,250,200,${0.95 * k})`);
        g.addColorStop(0.4, `rgba(255,160,40,${0.8 * k})`);
        g.addColorStop(1, 'rgba(200,60,10,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (f.kind === 'blast') {
        const [sx, sy] = toScreen(cam, f.x, f.y, 0.8);
        this.flash(sx, sy, 12 * cam.zoom * k, '#ffd27a');
      } else if (f.kind === 'build') {
        const [sx, sy] = toScreen(cam, f.x, f.y, 0.6);
        this.flash(sx, sy, 4 * cam.zoom * k, '#fff2a8');
      }
    }
    ctx.restore();
    void dt;
  }

  private flash(x: number, y: number, r: number, color: string) {
    const ctx = this.ctx;
    const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(0.1, r));
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.35, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2);
    ctx.fill();
  }

  private spawnParticles(f: Fx) {
    if (this.particles.length > 900) return;
    if (f.kind === 'boom') {
      const n = Math.round(6 + f.size * 6);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 0.6 + Math.random() * 1.6;
        this.particles.push({ x: f.x, y: f.y, z: 0.3, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: 2 + Math.random() * 3, life: 0.8 + Math.random() * 0.6, t: 0, kind: 'debris', size: 1.5 + Math.random() * 2.5, color: Math.random() < 0.5 ? '#3a3f48' : TEAM_COLORS[f.team].dark });
      }
      for (let i = 0; i < n; i++) {
        this.particles.push({ x: f.x + (Math.random() - 0.5) * f.size, y: f.y + (Math.random() - 0.5) * f.size, z: 0.4, vx: (Math.random() - 0.5) * 0.4, vy: (Math.random() - 0.5) * 0.4, vz: 0.5 + Math.random() * 0.6, life: 1.6 + Math.random() * 1.2, t: 0, kind: 'smoke', size: 6 + Math.random() * 6 * Math.max(1, f.size * 0.6), color: '' });
      }
    } else if ((f.kind === 'cannon' || f.kind === 'rail' || f.kind === 'plasma') && Math.random() < 0.7) {
      for (let i = 0; i < 3; i++) this.particles.push({ x: f.x2, y: f.y2, z: 0.4, vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3, vz: 1 + Math.random() * 2, life: 0.35, t: 0, kind: 'spark', size: 1.5, color: '#ffd27a' });
      this.particles.push({ x: f.x2, y: f.y2, z: 0.3, vx: 0, vy: 0, vz: 0.6, life: 0.9, t: 0, kind: 'smoke', size: 5, color: '' });
    }
  }

  private drawParticles(dt: number) {
    const ctx = this.ctx,
      cam = this.cam;
    const keep: Particle[] = [];
    for (const p of this.particles) {
      p.t += dt;
      if (p.t >= p.life) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.kind === 'debris' || p.kind === 'spark') {
        p.vz -= 9 * dt;
        if (p.z < 0) {
          p.z = 0;
          p.vz *= -0.3;
          p.vx *= 0.6;
          p.vy *= 0.6;
        }
      }
      keep.push(p);
      const [sx, sy] = toScreen(cam, p.x, p.y, p.z);
      const k = 1 - p.t / p.life;
      if (p.kind === 'smoke') {
        const r = p.size * (1 + p.t) * cam.zoom;
        ctx.fillStyle = `rgba(95,88,80,${0.2 * k})`;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = p.color;
        const s = p.size * cam.zoom;
        ctx.fillRect(sx - s / 2, sy - s / 2, s, s);
      }
    }
    this.particles = keep;
  }

  private drawFog(w: World) {
    const tm = w.teams[this.viewTeam];
    const fctx = this.fogCanvas.getContext('2d')!;
    const img = fctx.createImageData(MAP_W, MAP_H);
    for (let i = 0; i < MAP_W * MAP_H; i++) {
      // image row = y; but we draw with transform mapping (u=x, v=y)
      const a = tm.vis[i] ? 0 : tm.explored[i] ? 120 : 215;
      img.data[i * 4] = 22;
      img.data[i * 4 + 1] = 26;
      img.data[i * 4 + 2] = 36;
      img.data[i * 4 + 3] = a;
    }
    fctx.putImageData(img, 0, 0);
    const ctx = this.ctx,
      cam = this.cam;
    const [ox, oy] = toScreen(cam, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    // affine: screen = origin + x*(HW, -HH)*z + y*(HW, HH)*z
    ctx.setTransform(HW * cam.zoom, -HH * cam.zoom, HW * cam.zoom, HH * cam.zoom, ox, oy);
    ctx.drawImage(this.fogCanvas, 0, 0);
    ctx.restore();
  }

  private drawRallyMarker(w: World) {
    void w;
  }
}

// ------------------------------------------------------------------ minimap

export function drawMinimap(canvas: HTMLCanvasElement, w: World, r: Renderer) {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width,
    H = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#121a24';
  ctx.fillRect(0, 0, W, H);
  // iso-like projection scaled to fit
  const sc = Math.min(W / ((MAP_W + MAP_H) * HW), H / ((MAP_W + MAP_H) * HH)) * 0.98;
  const ox = (W - (MAP_W + MAP_H) * HW * sc) / 2;
  const oy = H / 2 - ((MAP_H - MAP_W) * HH * sc) / 2;
  const P = (x: number, y: number): [number, number] => [ox + (x + y) * HW * sc, oy + (y - x) * HH * sc];
  ctx.setTransform(HW * sc, -HH * sc, HW * sc, HH * sc, ox, oy);
  ctx.fillStyle = '#2a3440';
  ctx.fillRect(0, 0, MAP_W, MAP_H);
  const tr = w.map.terrain;
  for (let y = 0; y < MAP_H; y++)
    for (let x = 0; x < MAP_W; x++) {
      const t = tr[y * MAP_W + x];
      if (t === Terrain.Ground) continue;
      ctx.fillStyle = t === Terrain.Forest ? '#2f5a36' : t === Terrain.Rock ? '#5d6066' : '#4d5a3a';
      ctx.fillRect(x, y, 1, 1);
    }
  for (const d of w.map.deposits) {
    if (d.amount <= 0) continue;
    ctx.fillStyle = d.kind === 'crystal' ? '#9ff0ff' : '#aab3c2';
    ctx.fillRect(d.x - 1, d.y - 1, 2, 2);
  }
  for (const b of w.buildings) {
    ctx.fillStyle = b.team === 0 ? '#3fe0e0' : '#ff7a30';
    ctx.globalAlpha = b.built < 1 ? 0.5 : 1;
    ctx.fillRect(b.cx0, b.cy0, b.size, b.size);
  }
  ctx.globalAlpha = 1;
  for (const u of w.units) {
    if (u.team !== r.viewTeam && !r.spectator && !w.isVisibleTo(r.viewTeam, u.x, u.y)) continue;
    ctx.fillStyle = u.team === 0 ? (u.kind === 'worker' ? '#b8ffff' : '#5be7ff') : u.kind === 'worker' ? '#ffd0a8' : '#ff5a2a';
    const s = u.kind === 'worker' ? 0.9 : 1.4;
    ctx.fillRect(u.x - s / 2, u.y - s / 2, s, s);
  }
  if (w.fogEnabled && !r.spectator) {
    const tm = w.teams[r.viewTeam];
    for (let y = 0; y < MAP_H; y++)
      for (let x = 0; x < MAP_W; x++) {
        const i = y * MAP_W + x;
        if (tm.vis[i]) continue;
        ctx.fillStyle = tm.explored[i] ? 'rgba(10,14,20,0.45)' : 'rgba(10,14,20,0.82)';
        ctx.fillRect(x, y, 1, 1);
      }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // camera frame
  const cam = r.cam;
  const corners = [
    [0, 0],
    [cam.w, 0],
    [cam.w, cam.h],
    [0, cam.h],
  ].map(([sx, sy]) => {
    const ix = (sx - cam.w / 2) / cam.zoom + cam.x;
    const iy = (sy - cam.h / 2) / cam.zoom + cam.y;
    const a = ix / HW,
      b = iy / HH;
    return P((a - b) / 2, (a + b) / 2);
  });
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  corners.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.stroke();
}

/** minimap pixel -> world point */
export function minimapToWorld(canvas: HTMLCanvasElement, px: number, py: number): [number, number] {
  const W = canvas.width,
    H = canvas.height;
  const sc = Math.min(W / ((MAP_W + MAP_H) * HW), H / ((MAP_W + MAP_H) * HH)) * 0.98;
  const ox = (W - (MAP_W + MAP_H) * HW * sc) / 2;
  const oy = H / 2 - ((MAP_H - MAP_W) * HH * sc) / 2;
  const a = (px - ox) / (HW * sc),
    b = (py - oy) / (HH * sc);
  return [(a - b) / 2, (a + b) / 2];
}
