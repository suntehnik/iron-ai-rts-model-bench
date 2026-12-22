// Visual-only particles. They use Math.random freely: the simulation never sees them.
import { PALETTES } from './models.ts';
import { isoX, isoY, toScreen } from './iso.ts';
import type { Camera } from './iso.ts';
import type { GameEvent } from '../sim/types.ts';

type Kind = 'flash' | 'spark' | 'smoke' | 'fire' | 'debris' | 'dust' | 'ring' | 'text' | 'scorch';

export interface Particle {
  kind: Kind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
  size: number;
  color: string;
  text?: string;
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class Effects {
  list: Particle[] = [];
  decals: Particle[] = [];

  private add(p: Partial<Particle> & Pick<Particle, 'kind' | 'x' | 'y' | 'max' | 'size' | 'color'>) {
    if (this.list.length > 700) this.list.shift();
    this.list.push({ z: 0, vx: 0, vy: 0, vz: 0, life: 0, ...p });
  }

  explosion(x: number, y: number, r: number) {
    this.add({ kind: 'flash', x, y, z: 0.8, max: 0.18, size: r * 1.8, color: '#fff2b0' });
    for (let i = 0; i < 7; i++)
      this.add({ kind: 'fire', x: x + rnd(-r, r) * 0.4, y: y + rnd(-r, r) * 0.4, z: rnd(0.3, 1.2), vz: rnd(0.5, 2), max: rnd(0.25, 0.55), size: rnd(0.4, 0.9) * r, color: i % 2 ? '#ff9c2b' : '#ffd24a' });
    for (let i = 0; i < 6; i++)
      this.add({ kind: 'smoke', x: x + rnd(-r, r) * 0.5, y: y + rnd(-r, r) * 0.5, z: rnd(0.5, 1.5), vx: rnd(-0.4, 0.4), vy: rnd(-0.4, 0.4), vz: rnd(0.8, 2), max: rnd(0.8, 1.6), size: rnd(0.45, 0.85) * r, color: '#6b6560' });
    for (let i = 0; i < 9; i++)
      this.add({ kind: 'debris', x, y, z: 0.8, vx: rnd(-5, 5), vy: rnd(-5, 5), vz: rnd(3, 8), max: rnd(0.5, 1), size: rnd(0.12, 0.28), color: i % 3 ? '#4a4440' : '#9a8f86' });
  }

  dust(x: number, y: number) {
    this.add({ kind: 'dust', x: x + rnd(-0.4, 0.4), y: y + rnd(-0.4, 0.4), z: 0.1, vz: rnd(0.2, 0.7), max: rnd(0.5, 0.9), size: rnd(0.35, 0.7), color: '#cbb592' });
  }

  ingest(events: GameEvent[], canShow: (x: number, y: number, side: number) => boolean) {
    for (const e of events) {
      if (!canShow(e.x, e.y, e.side)) continue;
      switch (e.type) {
        case 'shot': {
          const reach = e.weapon === 'long' || e.weapon === 'rail' ? 2.6 : 1.5;
          const big = e.weapon !== 'mg';
          this.add({ kind: 'flash', x: e.x + Math.cos(e.h) * reach, y: e.y + Math.sin(e.h) * reach, z: 1.4, max: big ? 0.14 : 0.08, size: big ? 1.1 : 0.55, color: PALETTES[e.side].shot });
          if (big) this.add({ kind: 'smoke', x: e.x + Math.cos(e.h) * reach, y: e.y + Math.sin(e.h) * reach, z: 1.4, vz: 1, max: 0.7, size: 0.45, color: '#aaa29a' });
          break;
        }
        case 'hit':
          if (e.splash > 0 && e.blocked === 0) this.explosion(e.x, e.y, e.splash * 0.65);
          else {
            const n = e.weapon === 'mg' ? 2 : 6;
            for (let i = 0; i < n; i++)
              this.add({ kind: 'spark', x: e.x, y: e.y, z: rnd(0.6, 1.5), vx: rnd(-6, 6), vy: rnd(-6, 6), vz: rnd(0, 5), max: rnd(0.12, 0.3), size: 0.14, color: e.blocked > 0.5 ? '#ffffff' : '#ffc04a' });
            if (e.weapon !== 'mg') this.add({ kind: 'fire', x: e.x, y: e.y, z: 1, max: 0.25, size: 0.6, color: '#ff9c2b' });
          }
          break;
        case 'death':
          this.explosion(e.x, e.y, e.big ? 1.6 : 1);
          this.decals.push({ kind: 'scorch', x: e.x, y: e.y, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 60, size: e.big ? 1.9 : 1.1, color: '#5b4b3a' });
          break;
        case 'buildingDown':
          for (let i = 0; i < 4; i++) this.explosion(e.x + rnd(-3, 3), e.y + rnd(-3, 3), 2.2);
          this.decals.push({ kind: 'scorch', x: e.x, y: e.y, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 240, size: 3.4, color: '#4a3d30' });
          break;
        case 'built':
          this.add({ kind: 'ring', x: e.x, y: e.y, max: 0.8, size: 6, color: '#ffffff' });
          break;
        case 'spawn':
          this.add({ kind: 'ring', x: e.x, y: e.y, max: 0.4, size: 2, color: PALETTES[e.side].glow });
          break;
        case 'deliver':
          if (e.side === 0) this.add({ kind: 'text', x: e.x, y: e.y, z: 1.6, vz: 1.4, max: 1, size: 0.8, color: e.kind === 'metal' ? '#3d4450' : '#6a2fbf', text: '+' });
          break;
      }
    }
  }

  update(dt: number) {
    for (const p of this.list) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.kind === 'debris' || p.kind === 'spark') {
        p.vz -= 18 * dt;
        if (p.z < 0) {
          p.z = 0;
          p.vx *= 0.5;
          p.vy *= 0.5;
          p.vz = 0;
        }
      } else if (p.kind === 'smoke' || p.kind === 'dust') {
        p.vz *= 1 - dt;
      }
    }
    this.list = this.list.filter((p) => p.life < p.max);
    for (const d of this.decals) d.life += dt;
    this.decals = this.decals.filter((d) => d.life < d.max).slice(-80);
  }

  drawDecals(ctx: CanvasRenderingContext2D, cam: Camera) {
    for (const d of this.decals) {
      const [sx, sy] = toScreen(cam, d.x, d.y);
      const r = d.size * cam.zoom;
      if (sx < -r || sy < -r || sx > cam.width + r || sy > cam.height + r) continue;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(1, 0.55);
      ctx.globalAlpha = 0.3 * Math.min(1, (d.max - d.life) / 15);
      // a few soft blots, placed by the decal's position so that they stay put
      for (let i = 0; i < 4; i++) {
        const a = d.x * 3.1 + d.y * 1.7 + i * 1.9;
        const cx = i ? Math.cos(a) * r * 0.55 : 0;
        const cy = i ? Math.sin(a) * r * 0.55 : 0;
        const rr = i ? r * 0.5 : r * 0.85;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
        g.addColorStop(0, d.color);
        g.addColorStop(0.55, d.color + 'b0');
        g.addColorStop(1, d.color + '00');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  draw(ctx: CanvasRenderingContext2D, cam: Camera) {
    const u = cam.zoom;
    for (const p of this.list) {
      const k = p.life / p.max;
      const [x, y] = toScreen(cam, p.x, p.y, p.z);
      if (x < -60 || y < -60 || x > cam.width + 60 || y > cam.height + 60) continue;
      switch (p.kind) {
        case 'flash': {
          const r = p.size * u * (0.6 + k * 0.6);
          ctx.globalAlpha = 1 - k;
          const g = ctx.createRadialGradient(x, y, 0, x, y, r);
          g.addColorStop(0, '#ffffff');
          g.addColorStop(0.35, p.color);
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'fire':
          ctx.globalAlpha = 1 - k * k;
          ctx.fillStyle = k > 0.55 ? '#e8561e' : p.color;
          ctx.beginPath();
          ctx.arc(x, y, p.size * u * (0.5 + k * 0.6), 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'smoke':
        case 'dust':
          ctx.globalAlpha = (p.kind === 'dust' ? 0.55 : 0.5) * (1 - k);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(x, y, p.size * u * (0.6 + k), 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'spark': {
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(1, u * 0.09);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - (isoX(p.vx, p.vy) * u) / 45, y - (isoY(p.vx, p.vy, p.vz) * u) / 45);
          ctx.stroke();
          break;
        }
        case 'debris':
          ctx.globalAlpha = Math.min(1, (1 - k) * 2);
          ctx.fillStyle = p.color;
          ctx.fillRect(x - (p.size * u) / 2, y - (p.size * u) / 2, p.size * u, p.size * u);
          break;
        case 'ring':
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.ellipse(x, y, p.size * u * k, p.size * u * k * 0.55, 0, 0, Math.PI * 2);
          ctx.stroke();
          break;
        case 'text':
          ctx.globalAlpha = 1 - k;
          ctx.fillStyle = p.color;
          ctx.font = `700 ${Math.round(u * 1.1)}px Rubik, sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(p.text ?? '', x, y);
          break;
      }
    }
    ctx.globalAlpha = 1;
  }
}
