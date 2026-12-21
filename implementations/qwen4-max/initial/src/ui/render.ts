/** Cartoon isometric canvas renderer (visual direction: mockup.png). */
import { World, BUILDINGS, type Unit, type Building } from '../sim/world';
import { MAP_W, MAP_H, T_FOREST, T_ROCK, T_SWAMP, idx } from '../sim/map';

export const TW = 22, TH = 11; // tile half sizes

export interface Camera { x: number; y: number; zoom: number }

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; kind: 'spark' | 'smoke' | 'ring' | 'text'; text?: string }

const SIDE_COLORS = [
  { body: '#18a79b', dark: '#0e7c73', light: '#5fd6c8', accent: '#efe6d0', glow: '#3ee6ff' },
  { body: '#e8622c', dark: '#b0421c', light: '#ff9a5c', accent: '#efe6d0', glow: '#ff5a3c' },
];

export function isoX(x: number, y: number) { return (x - y) * TW; }
export function isoY(x: number, y: number) { return (x + y) * TH; }

export class Renderer {
  ctx: CanvasRenderingContext2D;
  camera: Camera = { x: 0, y: 0, zoom: 0.9 };
  particles: Particle[] = [];
  private w = 0; private h = 0;
  spectate = false;

  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth; this.h = window.innerHeight;
    this.canvas.width = this.w * dpr; this.canvas.height = this.h * dpr;
    this.canvas.style.width = this.w + 'px'; this.canvas.style.height = this.h + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  centerOn(x: number, y: number) { this.camera.x = isoX(x, y); this.camera.y = isoY(x, y); }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    const ix = (sx - this.w / 2) / this.camera.zoom + this.camera.x;
    const iy = (sy - this.h / 2) / this.camera.zoom + this.camera.y;
    return { x: (ix / TW + iy / TH) / 2, y: (iy / TH - ix / TW) / 2 };
  }

  consumeEvents(w: World) {
    for (const e of w.events) {
      const x = isoX(e.x, e.y), y = isoY(e.x, e.y);
      const c = SIDE_COLORS[e.side];
      if (e.type === 'impact') {
        for (let i = 0; i < (e.data?.aoe ? 10 : 4); i++)
          this.particles.push({ x, y, vx: (Math.random() - 0.5) * 60, vy: -Math.random() * 50, life: 0.35, max: 0.35, size: 2 + Math.random() * 2, color: e.data?.color ?? c.glow, kind: 'spark' });
        if (e.data?.aoe) this.particles.push({ x, y, vx: 0, vy: 0, life: 0.4, max: 0.4, size: e.data.aoe * TW, color: '#ffb347', kind: 'ring' });
      } else if (e.type === 'death' || e.type === 'buildingDeath') {
        const big = e.type === 'buildingDeath';
        this.particles.push({ x, y, vx: 0, vy: 0, life: 0.5, max: 0.5, size: big ? 46 : 20, color: '#ff9a3c', kind: 'ring' });
        for (let i = 0; i < (big ? 22 : 10); i++) {
          this.particles.push({ x, y, vx: (Math.random() - 0.5) * 120, vy: -Math.random() * 90, life: 0.6, max: 0.6, size: 2 + Math.random() * 3, color: i % 2 ? '#ffb347' : '#5a5a5a', kind: 'spark' });
          this.particles.push({ x, y: y - 6, vx: (Math.random() - 0.5) * 30, vy: -20 - Math.random() * 30, life: 1.1, max: 1.1, size: 6 + Math.random() * 8, color: 'rgba(90,90,90,0.5)', kind: 'smoke' });
        }
      } else if (e.type === 'deposit') {
        this.particles.push({ x, y: y - 20, vx: 0, vy: -18, life: 0.9, max: 0.9, size: 10, color: e.data?.kind === 'crystal' ? '#7ef0ff' : '#d8d8e0', kind: 'text', text: `+${Math.round(e.data?.amount ?? 0)}` });
      } else if (e.type === 'built') {
        this.particles.push({ x, y: y - 30, vx: 0, vy: -14, life: 1, max: 1, size: 12, color: '#7CFC90', kind: 'text', text: '✓' });
      }
    }
    w.events.length = 0;
  }

  draw(w: World, alpha: number, viewer: number, dt: number) {
    const ctx = this.ctx;
    const cam = this.camera;
    ctx.save();
    ctx.fillStyle = '#e9d9ae';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.translate(this.w / 2, this.h / 2);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);
    const z = cam.zoom;
    const vx0 = cam.x - this.w / 2 / z - 60, vx1 = cam.x + this.w / 2 / z + 60;
    const vy0 = cam.y - this.h / 2 / z - 80, vy1 = cam.y + this.h / 2 / z + 80;
    const onScreen = (x: number, y: number) => {
      const sx = isoX(x, y), sy = isoY(x, y);
      return sx > vx0 && sx < vx1 && sy > vy0 && sy < vy1;
    };
    // terrain
    for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
      if (!onScreen(x, y)) continue;
      const t = w.map.terrain[idx(x, y)];
      const sx = isoX(x, y), sy = isoY(x, y);
      const shade = ((x * 7 + y * 13) % 3);
      let fill = t === T_SWAMP ? ['#8fae7e', '#87a676', '#96b486'][shade] : ['#e9d9ae', '#e4d3a5', '#eedfb6'][shade];
      this.diamond(sx, sy, fill);
      if (t === T_SWAMP) {
        ctx.fillStyle = 'rgba(70,110,90,0.35)';
        ctx.beginPath(); ctx.ellipse(sx, sy, 8, 4, 0, 0, 7); ctx.fill();
      }
    }
    // depth-sorted objects
    type D = { depth: number; fn: () => void };
    const items: D[] = [];
    for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
      const t = w.map.terrain[idx(x, y)];
      if (t !== T_FOREST && t !== T_ROCK) continue;
      if (!onScreen(x, y)) continue;
      const sx = isoX(x, y), sy = isoY(x, y);
      const seed = (x * 31 + y * 17) % 7;
      items.push({ depth: x + y, fn: () => t === T_FOREST ? this.tree(sx, sy, seed) : this.rock(sx, sy, seed) });
    }
    for (const d of w.deposits) {
      if (!onScreen(d.x, d.y) || d.amount <= 0) continue;
      const sx = isoX(d.x, d.y), sy = isoY(d.x, d.y);
      items.push({ depth: d.x + d.y, fn: () => this.deposit(sx, sy, d.type, d.amount) });
    }
    for (const wk of w.wrecks) {
      if (!onScreen(wk.x, wk.y)) continue;
      const sx = isoX(wk.x, wk.y), sy = isoY(wk.x, wk.y);
      items.push({ depth: wk.x + wk.y, fn: () => this.wreck(sx, sy) });
    }
    for (const b of w.buildings) {
      if (!onScreen(b.x, b.y)) continue;
      const sx = isoX(b.x, b.y), sy = isoY(b.x, b.y);
      items.push({ depth: b.x + b.y + BUILDINGS[b.type].radius, fn: () => this.building(w, b, sx, sy) });
    }
    const visible = (u: Unit) => this.spectate || u.side === viewer || w.visibleTo(viewer, u.x, u.y);
    for (const u of w.units) {
      if (!visible(u) || !onScreen(u.x, u.y)) continue;
      const ux = u.px + (u.x - u.px) * alpha, uy = u.py + (u.y - u.py) * alpha;
      const sx = isoX(ux, uy), sy = isoY(ux, uy);
      items.push({ depth: ux + uy + 0.5, fn: () => this.unit(w, u, sx, sy) });
    }
    items.sort((a, b) => a.depth - b.depth);
    for (const it of items) it.fn();
    // projectiles
    for (const p of w.projectiles) {
      const sx = isoX(p.x, p.y), sy = isoY(p.x, p.y);
      const tx = isoX(p.tx, p.ty), ty = isoY(p.tx, p.ty);
      const dx = tx - sx, dy = ty - sy;
      const d = Math.hypot(dx, dy) || 1;
      ctx.strokeStyle = p.color; ctx.lineWidth = p.indirect ? 3 : 2;
      ctx.shadowColor = p.color; ctx.shadowBlur = 6;
      ctx.beginPath();
      const lift = p.indirect ? Math.sin(Math.min(1, 1 - d / 600) * Math.PI) * 30 : 0;
      ctx.moveTo(sx - dx / d * 8, sy - dy / d * 8 - lift);
      ctx.lineTo(sx, sy - lift);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    // fog overlay
    if (w.fogEnabled && !this.spectate) {
      const s = w.sides[viewer];
      for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
        if (!onScreen(x, y)) continue;
        const i = idx(x, y);
        if (s.vis[i]) continue;
        this.diamond(isoX(x, y), isoY(x, y), s.explored[i] ? 'rgba(12,18,30,0.45)' : 'rgba(12,18,30,0.82)');
      }
    }
    // particles
    const alive: Particle[] = [];
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.kind === 'spark') p.vy += 160 * dt;
      const k = p.life / p.max;
      ctx.globalAlpha = Math.max(0, k);
      if (p.kind === 'ring') {
        ctx.strokeStyle = p.color; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, p.size * (1.4 - k), p.size * 0.55 * (1.4 - k), 0, 0, 7); ctx.stroke();
      } else if (p.kind === 'smoke') {
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1.6 - k), 0, 7); ctx.fill();
      } else if (p.kind === 'text') {
        ctx.fillStyle = p.color; ctx.font = 'bold 11px Rubik, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(p.text ?? '', p.x, p.y);
      } else {
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
      ctx.globalAlpha = 1;
      alive.push(p);
    }
    this.particles = alive;
    ctx.restore();
  }

  private diamond(sx: number, sy: number, fill: string) {
    const ctx = this.ctx;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(sx, sy - TH); ctx.lineTo(sx + TW, sy); ctx.lineTo(sx, sy + TH); ctx.lineTo(sx - TW, sy);
    ctx.closePath(); ctx.fill();
  }

  private tree(sx: number, sy: number, seed: number) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.beginPath(); ctx.ellipse(sx, sy + 2, 9, 4, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#7a5a34'; ctx.fillRect(sx - 1.5, sy - 8, 3, 9);
    const g = ['#3f8f4f', '#357d44', '#4a9c58'][seed % 3];
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(sx, sy - 13, 8 + (seed % 3), 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath(); ctx.arc(sx - 3, sy - 16, 3.5, 0, 7); ctx.fill();
  }

  private rock(sx: number, sy: number, seed: number) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.beginPath(); ctx.ellipse(sx, sy + 2, 10, 4, 0, 0, 7); ctx.fill();
    ctx.fillStyle = ['#9a9aa2', '#8b8b93', '#a8a8b0'][seed % 3];
    ctx.beginPath();
    ctx.moveTo(sx - 10, sy + 2); ctx.lineTo(sx - 6, sy - 9); ctx.lineTo(sx + 1, sy - 12);
    ctx.lineTo(sx + 8, sy - 6); ctx.lineTo(sx + 10, sy + 2); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.beginPath(); ctx.moveTo(sx - 6, sy - 9); ctx.lineTo(sx + 1, sy - 12); ctx.lineTo(sx + 2, sy - 6); ctx.closePath(); ctx.fill();
  }

  private deposit(sx: number, sy: number, type: string, amount: number) {
    const ctx = this.ctx;
    const k = Math.min(1, amount / 2000);
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.beginPath(); ctx.ellipse(sx, sy + 3, 16, 7, 0, 0, 7); ctx.fill();
    if (type === 'crystal') {
      for (let i = 0; i < 4; i++) {
        const ox = (i - 1.5) * 7, h = (12 + (i % 2) * 8) * (0.5 + k * 0.5);
        ctx.fillStyle = i % 2 ? '#6fe8ff' : '#3fc9e8';
        ctx.beginPath();
        ctx.moveTo(sx + ox - 4, sy + 2); ctx.lineTo(sx + ox, sy - h); ctx.lineTo(sx + ox + 4, sy + 2);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = 'rgba(126,240,255,0.35)';
      ctx.beginPath(); ctx.ellipse(sx, sy, 14, 6, 0, 0, 7); ctx.fill();
    } else {
      for (let i = 0; i < 5; i++) {
        const ox = ((i * 13) % 24) - 12, oy = ((i * 7) % 8) - 4;
        ctx.fillStyle = i % 2 ? '#8f8f98' : '#a5a5ae';
        ctx.beginPath();
        ctx.moveTo(sx + ox - 5, sy + oy + 3); ctx.lineTo(sx + ox - 2, sy + oy - 5);
        ctx.lineTo(sx + ox + 4, sy + oy - 3); ctx.lineTo(sx + ox + 5, sy + oy + 3);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = '#e0a23c'; ctx.fillRect(sx + 8, sy - 2, 8, 7);
      ctx.fillStyle = '#b87f2a'; ctx.fillRect(sx + 8, sy + 1, 8, 2);
    }
  }

  private wreck(sx: number, sy: number) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.beginPath(); ctx.ellipse(sx, sy + 2, 9, 4, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#555a63';
    ctx.fillRect(sx - 7, sy - 4, 12, 6);
    ctx.fillStyle = '#3d4148';
    ctx.fillRect(sx - 3, sy - 8, 7, 5);
    ctx.strokeStyle = '#e0a23c'; ctx.lineWidth = 1;
    ctx.strokeRect(sx - 7, sy - 4, 12, 6);
  }

  private box(sx: number, sy: number, w: number, h: number, d: number, top: string, left: string, right: string) {
    const ctx = this.ctx;
    // isometric box: w,h in tile units; d = height px
    const hw = w * TW / 2, hh = h * TH / 2;
    ctx.fillStyle = left;
    ctx.beginPath();
    ctx.moveTo(sx - hw, sy); ctx.lineTo(sx, sy + hh); ctx.lineTo(sx, sy + hh - d); ctx.lineTo(sx - hw, sy - d);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = right;
    ctx.beginPath();
    ctx.moveTo(sx + hw, sy); ctx.lineTo(sx, sy + hh); ctx.lineTo(sx, sy + hh - d); ctx.lineTo(sx + hw, sy - d);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = top;
    ctx.beginPath();
    ctx.moveTo(sx, sy - hh - d); ctx.lineTo(sx + hw, sy - d); ctx.lineTo(sx, sy + hh - d); ctx.lineTo(sx - hw, sy - d);
    ctx.closePath(); ctx.fill();
  }

  private building(w: World, b: Building, sx: number, sy: number) {
    const ctx = this.ctx;
    const c = SIDE_COLORS[b.side];
    const def = BUILDINGS[b.type];
    if (!b.built) {
      // construction frame
      ctx.strokeStyle = c.body; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
      ctx.beginPath();
      const r = def.radius;
      ctx.moveTo(sx, sy - r * TH * 2); ctx.lineTo(sx + r * TW * 2, sy); ctx.lineTo(sx, sy + r * TH * 2); ctx.lineTo(sx - r * TW * 2, sy);
      ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
      this.box(sx, sy, r * 1.2, r * 1.2, 10 + b.progress * 22, '#c9c2ae', '#a89f8a', '#b8af9a');
      ctx.strokeStyle = '#e0a23c'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(sx - 10, sy); ctx.lineTo(sx - 10, sy - 26); ctx.lineTo(sx + 8, sy - 26); ctx.stroke();
      this.bar(sx, sy - 34, 30, b.progress, '#e0a23c');
      return;
    }
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.beginPath(); ctx.ellipse(sx, sy + 4, def.radius * TW * 0.9, def.radius * TH * 0.9, 0, 0, 7); ctx.fill();
    switch (b.type) {
      case 'hq': {
        this.box(sx, sy, 5, 5, 16, c.light, c.dark, c.body);
        this.box(sx, sy - 14, 3.4, 3.4, 26, c.accent, c.dark, c.body);
        this.box(sx - 16, sy - 4, 1.4, 1.4, 34, c.light, c.dark, c.body);
        this.box(sx + 16, sy - 4, 1.4, 1.4, 34, c.light, c.dark, c.body);
        // gate glow
        ctx.fillStyle = '#ffcf5c';
        ctx.fillRect(sx - 6, sy + 2, 12, 9);
        ctx.fillStyle = 'rgba(255,207,92,0.4)';
        ctx.fillRect(sx - 9, sy + 11, 18, 3);
        // flag
        ctx.strokeStyle = '#6b6b6b'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(sx, sy - 40); ctx.lineTo(sx, sy - 66); ctx.stroke();
        ctx.fillStyle = c.body;
        const wave = Math.sin(w.time * 3) * 2;
        ctx.beginPath(); ctx.moveTo(sx, sy - 66); ctx.lineTo(sx + 16, sy - 62 + wave); ctx.lineTo(sx, sy - 56); ctx.closePath(); ctx.fill();
        // emblem
        ctx.fillStyle = c.accent;
        ctx.beginPath(); ctx.moveTo(sx, sy - 34); ctx.lineTo(sx + 4, sy - 28); ctx.lineTo(sx, sy - 22); ctx.lineTo(sx - 4, sy - 28); ctx.closePath(); ctx.fill();
        break;
      }
      case 'factory': {
        this.box(sx, sy, 4, 3.4, 20, c.light, c.dark, c.body);
        this.box(sx - 8, sy - 18, 1.6, 1.6, 16, '#8a8a92', '#6a6a72', '#7a7a82');
        // conveyor
        const dir = b.side === 0 ? 1 : -1;
        ctx.fillStyle = '#4a4a52';
        ctx.beginPath();
        ctx.moveTo(sx + dir * 14, sy + 6); ctx.lineTo(sx + dir * 40, sy + 14); ctx.lineTo(sx + dir * 40, sy + 18); ctx.lineTo(sx + dir * 14, sy + 10);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#ffcf5c';
        for (let i = 0; i < 4; i++) {
          const t = ((w.time * 0.5 + i / 4) % 1);
          ctx.fillRect(sx + dir * (14 + t * 26) - 1, sy + 6 + t * 8, 3, 2);
        }
        // gate
        ctx.fillStyle = '#ffcf5c'; ctx.fillRect(sx + dir * 8 - 5, sy - 2, 10, 8);
        if (b.queue.length) {
          const item = b.queue[0];
          this.bar(sx, sy - 34, 34, item.kind === 'batch' ? (item.total - item.remaining + item.t) / item.total : item.t, c.glow);
        }
        break;
      }
      case 'power': {
        this.box(sx, sy, 3, 3, 14, c.light, c.dark, c.body);
        for (const ox of [-10, 10]) {
          ctx.fillStyle = '#3fc9e8';
          ctx.fillRect(sx + ox - 4, sy - 26, 8, 18);
          ctx.fillStyle = 'rgba(126,240,255,' + (0.5 + 0.4 * Math.sin(w.time * 4 + ox)) + ')';
          ctx.fillRect(sx + ox - 4, sy - 26, 8, 5);
        }
        ctx.fillStyle = '#ffd23c';
        ctx.beginPath();
        ctx.moveTo(sx + 2, sy - 14); ctx.lineTo(sx - 4, sy - 4); ctx.lineTo(sx, sy - 4); ctx.lineTo(sx - 2, sy + 4); ctx.lineTo(sx + 4, sy - 6); ctx.lineTo(sx, sy - 6);
        ctx.closePath(); ctx.fill();
        break;
      }
      case 'turret': {
        this.box(sx, sy, 1.6, 1.6, 8, '#9a9aa2', '#6a6a72', '#7a7a82');
        ctx.fillStyle = c.body;
        ctx.beginPath(); ctx.arc(sx, sy - 12, 7, 0, 7); ctx.fill();
        ctx.strokeStyle = c.dark; ctx.lineWidth = 4;
        const ang = b.side === 0 ? 0 : Math.PI;
        ctx.beginPath(); ctx.moveTo(sx, sy - 12); ctx.lineTo(sx + Math.cos(ang) * 16, sy - 12 + Math.sin(ang) * 6); ctx.stroke();
        break;
      }
      case 'dock': {
        this.box(sx, sy, 3.4, 3.4, 6, '#b8b2a0', '#8f897a', '#a09a8a');
        ctx.strokeStyle = c.body; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(sx - 12, sy - 4); ctx.lineTo(sx - 12, sy - 26); ctx.lineTo(sx + 6, sy - 26); ctx.stroke();
        ctx.fillStyle = '#7CFC90';
        ctx.fillRect(sx - 3, sy - 16, 6, 14); ctx.fillRect(sx - 7, sy - 12, 14, 6);
        break;
      }
      case 'radar': {
        this.box(sx, sy, 1.4, 1.4, 6, '#9a9aa2', '#6a6a72', '#7a7a82');
        ctx.strokeStyle = '#7a7a82'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(sx, sy - 6); ctx.lineTo(sx, sy - 34); ctx.stroke();
        const a = w.time * 1.5;
        ctx.fillStyle = c.light;
        ctx.beginPath(); ctx.ellipse(sx + Math.cos(a) * 4, sy - 36, 10, 6, Math.cos(a) * 0.4, 0, 7); ctx.fill();
        ctx.strokeStyle = c.body; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(sx, sy - 36, 14, a, a + 0.9); ctx.stroke();
        break;
      }
      case 'depot': {
        this.box(sx, sy, 2.6, 2.6, 5, '#b8b2a0', '#8f897a', '#a09a8a');
        for (let i = 0; i < 3; i++) this.box(sx - 8 + i * 8, sy - 4 - (i % 2) * 6, 1, 1, 8, '#e0a23c', '#b87f2a', '#cf9433');
        break;
      }
      case 'lab': {
        this.box(sx, sy, 3, 3, 12, c.light, c.dark, c.body);
        ctx.fillStyle = 'rgba(126,240,255,0.75)';
        ctx.beginPath(); ctx.arc(sx, sy - 14, 12, Math.PI, 0); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#7CFC90';
        ctx.beginPath(); ctx.arc(sx + Math.sin(w.time * 2) * 3, sy - 18, 3, 0, 7); ctx.fill();
        break;
      }
      case 'artillery': {
        this.box(sx, sy, 2, 2, 8, '#8a8a92', '#5a5a62', '#6a6a72');
        ctx.strokeStyle = c.dark; ctx.lineWidth = 7;
        ctx.beginPath(); ctx.moveTo(sx, sy - 8); ctx.lineTo(sx + (b.side === 0 ? 12 : -12), sy - 30); ctx.stroke();
        ctx.strokeStyle = c.body; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(sx, sy - 8); ctx.lineTo(sx + (b.side === 0 ? 12 : -12), sy - 30); ctx.stroke();
        break;
      }
    }
    if (b.hp < b.maxHp) this.bar(sx, sy - def.radius * 14 - 26, 34, b.hp / b.maxHp, b.hp / b.maxHp > 0.4 ? '#7CFC90' : '#ff5a3c');
  }

  private bar(sx: number, sy: number, w: number, k: number, color: string) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(10,16,26,0.75)';
    ctx.fillRect(sx - w / 2 - 1, sy - 1, w + 2, 5);
    ctx.fillStyle = color;
    ctx.fillRect(sx - w / 2, sy, w * Math.max(0, Math.min(1, k)), 3);
  }

  /** Static model preview for the confirmation dialog (brief 7). */
  drawUnitPreview(canvas: HTMLCanvasElement, design: import('../sim/catalog').Design, side: number) {
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(2.2, 0, 0, 2.2, 0, 0);
    const stub: any = { units: [], time: 0.6, buildings: [] };
    const u: any = {
      kind: 'robot', design, side, x: 1, y: 0, px: 0, py: 0, hp: 1, maxHp: 1,
      flash: 0, overheated: false, targetId: -1, garrison: false, cargo: 0,
    };
    this.unit(stub, u, canvas.width / 4.4, canvas.height / 3.2);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  private unit(w: World, u: Unit, sx: number, sy: number) {
    const ctx = this.ctx;
    const c = SIDE_COLORS[u.side];
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath(); ctx.ellipse(sx, sy + 2, u.kind === 'worker' ? 7 : 10, 4, 0, 0, 7); ctx.fill();
    // facing
    let fx = u.x - u.px, fy = u.y - u.py;
    if (Math.abs(fx) + Math.abs(fy) < 0.001 && u.targetId >= 0) {
      const t = w.units.find(o => o.id === u.targetId) ?? w.buildings.find(o => o.id === u.targetId);
      if (t) { fx = t.x - u.x; fy = t.y - u.y; }
    }
    const sdx = isoX(fx, fy), sdy = isoY(fx, fy);
    const fl = Math.hypot(sdx, sdy) || 1;
    const dx = sdx / fl, dy = sdy / fl;
    if (u.kind === 'worker') {
      ctx.fillStyle = '#3a3f4a';
      for (const ox of [-5, 4]) { ctx.beginPath(); ctx.arc(sx + ox, sy, 2.6, 0, 7); ctx.fill(); }
      ctx.fillStyle = c.body; ctx.fillRect(sx - 6, sy - 8, 12, 7);
      ctx.fillStyle = c.accent; ctx.fillRect(sx - 5 + (u.side === 0 ? 4 : -1), sy - 12, 6, 5);
      ctx.fillStyle = '#2b2f38'; ctx.fillRect(sx - 4 + (u.side === 0 ? 4 : -1), sy - 11, 4, 3);
      if (u.cargo > 0.5) {
        ctx.fillStyle = u.cargoType === 'crystal' ? '#6fe8ff' : '#9a9aa2';
        ctx.fillRect(sx - 4 - (u.side === 0 ? 3 : -3), sy - 12, 6, 5);
      }
      if (u.flash > 0) { ctx.fillStyle = 'rgba(255,80,60,0.5)'; ctx.fillRect(sx - 7, sy - 13, 14, 14); }
      if (u.hp < u.maxHp) this.bar(sx, sy - 18, 14, u.hp / u.maxHp, '#7CFC90');
      return;
    }
    const d = u.design!;
    const heavy = d.chassis === 'heavy', medium = d.chassis === 'medium';
    const bw = heavy ? 22 : medium ? 17 : 13;
    const bh = heavy ? 12 : medium ? 9 : 7;
    const hullH = heavy ? 10 : medium ? 8 : 6;
    // tracks / wheels
    ctx.fillStyle = '#33373f';
    if (d.chassis === 'light') {
      for (const ox of [-bw / 2 + 2, bw / 2 - 2]) for (const oy of [-2, 2]) {
        ctx.beginPath(); ctx.arc(sx + ox, sy + oy, 2.6, 0, 7); ctx.fill();
      }
    } else {
      ctx.beginPath(); ctx.roundRect(sx - bw / 2 - 1, sy - 3, bw + 2, 6, 3); ctx.fill();
      ctx.fillStyle = '#22252c';
      for (let i = 0; i < (heavy ? 5 : 4); i++) ctx.fillRect(sx - bw / 2 + 1 + i * (bw / (heavy ? 5 : 4)), sy - 2, 2, 4);
    }
    // hull
    ctx.fillStyle = c.body;
    ctx.beginPath(); ctx.roundRect(sx - bw / 2, sy - hullH - 2, bw, hullH, 2.5); ctx.fill();
    ctx.fillStyle = c.dark;
    ctx.fillRect(sx - bw / 2, sy - 4, bw, 2.5);
    // armor visuals
    if (d.armor !== 'none') {
      ctx.fillStyle = d.armor === 'reactive' ? '#d8d2c0' : c.accent;
      const front = dx >= 0 ? 1 : -1;
      if (d.armor === 'plates') { ctx.fillRect(sx - bw / 2 - 1.5, sy - hullH, 2.5, hullH - 2); ctx.fillRect(sx + bw / 2 - 1, sy - hullH, 2.5, hullH - 2); }
      else if (d.armor === 'reinforced') { ctx.fillRect(sx + front * (bw / 2 - 2) - 1.5, sy - hullH - 2, 4, hullH); ctx.fillRect(sx - bw / 2, sy - hullH - 1, bw, 2); }
      else if (d.armor === 'heavy') { ctx.fillRect(sx + front * (bw / 2 - 2) - 2.5, sy - hullH - 3, 6, hullH + 1); ctx.fillRect(sx - bw / 2 - 2, sy - hullH - 1, bw + 4, 3); ctx.fillRect(sx - bw / 2 - 1.5, sy - hullH, 2.5, hullH - 2); ctx.fillRect(sx + bw / 2 - 1, sy - hullH, 2.5, hullH - 2); }
      else { for (let i = 0; i < 3; i++) ctx.fillRect(sx - bw / 2 + 1 + i * (bw / 3), sy - hullH - 1.5, bw / 3 - 2, 3); }
    }
    // turret + weapon
    const ty = sy - hullH - 4;
    ctx.fillStyle = c.light;
    ctx.beginPath(); ctx.roundRect(sx - bw * 0.28, ty - 4, bw * 0.56, 6, 2); ctx.fill();
    const wl = d.weapon === 'railgun' ? 26 : d.weapon === 'cannon' ? 20 : d.weapon === 'howitzer' ? 12 : d.weapon === 'plasma' ? 15 : 11;
    const ww = d.weapon === 'cannon' || d.weapon === 'railgun' ? 3.5 : d.weapon === 'howitzer' ? 5 : 2.5;
    const lift = d.weapon === 'howitzer' ? -6 : 0;
    ctx.strokeStyle = '#3a3f4a'; ctx.lineWidth = ww + 1.5;
    ctx.beginPath(); ctx.moveTo(sx, ty); ctx.lineTo(sx + dx * wl, ty + dy * wl * 0.5 + lift); ctx.stroke();
    ctx.strokeStyle = d.weapon === 'plasma' ? '#7ef0ff' : c.accent; ctx.lineWidth = ww;
    ctx.beginPath(); ctx.moveTo(sx, ty); ctx.lineTo(sx + dx * wl, ty + dy * wl * 0.5 + lift); ctx.stroke();
    if (d.weapon === 'railgun') {
      ctx.strokeStyle = '#7ef0ff'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(sx, ty - 2); ctx.lineTo(sx + dx * wl, ty + dy * wl * 0.5 - 2); ctx.stroke();
    }
    // sensor head
    ctx.fillStyle = c.accent;
    ctx.fillRect(sx - 3 - dx * 4, ty - 8, 6, 5);
    ctx.fillStyle = u.side === 0 ? '#2bd9ff' : '#ffd23c';
    ctx.fillRect(sx - 2 - dx * 4 + (dx >= 0 ? 1 : -1), ty - 7, 3, 2);
    // module
    if (d.module === 'radar') {
      ctx.strokeStyle = c.dark; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(sx - dx * 6, ty - 6); ctx.lineTo(sx - dx * 6, ty - 13); ctx.stroke();
      ctx.fillStyle = c.light;
      ctx.beginPath(); ctx.ellipse(sx - dx * 6, ty - 14, 4, 2.5, w.time * 2, 0, 7); ctx.fill();
    } else if (d.module === 'cooler') {
      ctx.fillStyle = '#8fd8e8';
      for (let i = 0; i < 3; i++) ctx.fillRect(sx - bw / 2 + 2 + i * 3, sy - hullH - 1, 2, 2);
    }
    if (d.engine === 'turbo') {
      ctx.fillStyle = '#6a6a72';
      ctx.fillRect(sx - dx * (bw / 2) - 1.5, sy - hullH - 6, 3, 5);
    }
    if (u.overheated) {
      ctx.fillStyle = 'rgba(255,120,40,' + (0.4 + 0.3 * Math.sin(w.time * 10)) + ')';
      ctx.beginPath(); ctx.arc(sx, ty - 2, 6, 0, 7); ctx.fill();
    }
    if (u.flash > 0) { ctx.fillStyle = 'rgba(255,80,60,0.45)'; ctx.beginPath(); ctx.roundRect(sx - bw / 2 - 2, sy - hullH - 10, bw + 4, hullH + 12, 3); ctx.fill(); }
    if (u.hp < u.maxHp) this.bar(sx, sy - hullH - 16, bw + 4, u.hp / u.maxHp, u.hp / u.maxHp > 0.4 ? '#7CFC90' : '#ff5a3c');
    if (u.garrison) { ctx.fillStyle = c.glow; ctx.font = '8px Rubik'; ctx.textAlign = 'center'; ctx.fillText('★', sx, sy - hullH - 20); }
  }
}

export function drawMinimap(canvas: HTMLCanvasElement, w: World, viewer: number, cam: Camera, spectate: boolean) {
  const ctx = canvas.getContext('2d')!;
  const sx = canvas.width / MAP_W, sy = canvas.height / MAP_H;
  ctx.fillStyle = '#0d1420';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    const t = w.map.terrain[idx(x, y)];
    const i = idx(x, y);
    const s = w.sides[viewer];
    let col = t === T_FOREST ? '#2e5c38' : t === T_ROCK ? '#6a6a72' : t === T_SWAMP ? '#5c7a52' : '#c9b98a';
    if (w.fogEnabled && !spectate && !s.explored[i]) col = '#101826';
    else if (w.fogEnabled && !spectate && !s.vis[i]) col = shade(col);
    ctx.fillStyle = col;
    ctx.fillRect(x * sx, y * sy, sx + 0.5, sy + 0.5);
  }
  for (const d of w.deposits) {
    if (d.amount <= 0) continue;
    ctx.fillStyle = d.type === 'crystal' ? '#6fe8ff' : '#d8d8e0';
    ctx.fillRect(d.x * sx - 1, d.y * sy - 1, 3, 3);
  }
  for (const b of w.buildings) {
    ctx.fillStyle = b.side === 0 ? '#2bd9c8' : '#ff7a4c';
    const r = b.type === 'hq' ? 4 : 3;
    ctx.fillRect(b.x * sx - r / 2, b.y * sy - r / 2, r, r);
  }
  for (const u of w.units) {
    if (!spectate && u.side !== viewer && !w.visibleTo(viewer, u.x, u.y)) continue;
    ctx.fillStyle = u.side === 0 ? '#3ee6ff' : '#ff5a3c';
    ctx.fillRect(u.x * sx - 0.7, u.y * sy - 0.7, 1.6, 1.6);
  }
  // camera viewport
  const cx = (cam.x / TW + cam.y / TH) / 2, cy = (cam.y / TH - cam.x / TW) / 2;
  const vw = (window.innerWidth / cam.zoom / TW) / 2, vh = (window.innerHeight / cam.zoom / TH) / 2;
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1;
  ctx.strokeRect((cx - vw / 2) * sx, (cy - vh / 2) * sy, vw * sx, vh * sy);
}

function shade(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return `rgb(${(r * 0.55) | 0},${(g * 0.55) | 0},${(b * 0.55) | 0})`;
}
