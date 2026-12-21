import type { World, Team, GameMap } from '../sim/types.ts';
import { MAP_W, MAP_H, T_FOREST, T_ROCK, T_SWAMP } from '../sim/types.ts';
import { screenToCell, type Camera } from './iso.ts';

export class Minimap {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  terrain: HTMLCanvasElement | null = null;
  fog: HTMLCanvasElement;
  fogCtx: CanvasRenderingContext2D;
  fogT = 0;
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.fog = document.createElement('canvas'); this.fog.width = MAP_W; this.fog.height = MAP_H;
    this.fogCtx = this.fog.getContext('2d')!;
  }

  buildTerrain(map: GameMap): void {
    const c = document.createElement('canvas'); c.width = MAP_W; c.height = MAP_H;
    const g = c.getContext('2d')!;
    const img = g.createImageData(MAP_W, MAP_H);
    for (let i = 0; i < MAP_W * MAP_H; i++) {
      const t = map.cells[i];
      const col = t === T_FOREST ? [58, 118, 74] : t === T_ROCK ? [118, 120, 128] : t === T_SWAMP ? [66, 110, 104] : [48, 58, 70];
      img.data[i * 4] = col[0]; img.data[i * 4 + 1] = col[1]; img.data[i * 4 + 2] = col[2]; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    this.terrain = c;
  }

  /** minimap pixel -> map cell */
  toCell(px: number, py: number): { x: number; y: number } {
    return { x: (px / this.canvas.clientWidth) * MAP_W, y: (py / this.canvas.clientHeight) * MAP_H };
  }

  draw(w: World, cam: Camera, viewTeam: Team): void {
    if (!this.terrain) this.buildTerrain(w.map);
    const ctx = this.ctx, W = this.canvas.width, H = this.canvas.height;
    const sx = W / MAP_W, sy = H / MAP_H;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this.terrain!, 0, 0, W, H);
    for (const d of w.deposits) {
      ctx.fillStyle = d.scrap ? '#777' : d.type === 'metal' ? '#d7dbe2' : '#5fe0ff';
      ctx.fillRect(d.x * sx - 1.5, d.y * sy - 1.5, 3, 3);
    }
    const see = (x: number, y: number): boolean => w.spectator || !w.fog || w.vis[viewTeam][Math.floor(y) * MAP_W + Math.floor(x)] === 2;
    for (const b of w.buildings) {
      ctx.fillStyle = b.team === viewTeam ? '#2fd6d6' : '#ff7a2e';
      const s = Math.max(3, b.size * 0.9);
      ctx.fillRect(b.x * sx - (s * sx) / 2, b.y * sy - (s * sy) / 2, s * sx, s * sy);
    }
    for (const u of w.units) {
      if (u.team !== viewTeam && !see(u.x, u.y)) continue;
      ctx.fillStyle = u.team === 0 ? '#6ff3ff' : '#ff8a3a';
      ctx.fillRect(u.x * sx - 1, u.y * sy - 1, u.kind === 'harvester' ? 2 : 3, u.kind === 'harvester' ? 2 : 3);
    }
    if (w.fog && !w.spectator) {
      if (performance.now() - this.fogT > 250) {
        this.fogT = performance.now();
        const img = this.fogCtx.createImageData(MAP_W, MAP_H), vis = w.vis[viewTeam];
        for (let i = 0; i < vis.length; i++) { img.data[i * 4] = 6; img.data[i * 4 + 1] = 12; img.data[i * 4 + 2] = 22; img.data[i * 4 + 3] = vis[i] === 2 ? 0 : vis[i] === 1 ? 100 : 200; }
        this.fogCtx.putImageData(img, 0, 0);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.fog, 0, 0, W, H);
    }
    // camera quad
    const pts = [screenToCell(cam, 0, 0), screenToCell(cam, cam.vw, 0), screenToCell(cam, cam.vw, cam.vh), screenToCell(cam, 0, cam.vh)];
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.beginPath();
    pts.forEach((p, i) => { const x = Math.max(0, Math.min(W, p.x * sx)), y = Math.max(0, Math.min(H, p.y * sy)); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.closePath(); ctx.stroke();
  }
}
