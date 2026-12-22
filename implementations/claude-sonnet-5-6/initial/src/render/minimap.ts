// Minimap in the same orientation as the field: terrain, fog, forces and the camera frame.
import { FOREST, H, ROCK, SWAMP, W, cellOf, idx } from '../sim/grid.ts';
import type { World, Side } from '../sim/types.ts';
import { canSee } from '../sim/vision.ts';
import { BUILDINGS } from '../sim/buildings.ts';
import { COS, K, MAP_BOUNDS, SIN, isoX, isoY, toWorld } from './iso.ts';
import type { Camera } from './iso.ts';

const COLORS = ['#35d6d0', '#ff7a30'];

export class Minimap {
  canvas: HTMLCanvasElement;
  private terrain = document.createElement('canvas');
  private fog = document.createElement('canvas');
  private built: World | null = null;
  private scale = 1;
  private offX = 0;
  private offY = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.terrain.width = this.fog.width = W;
    this.terrain.height = this.fog.height = H;
  }

  private layout() {
    const w = this.canvas.width;
    const h = this.canvas.height;
    this.scale = Math.min((w - 8) / MAP_BOUNDS.maxX, (h - 8) / (MAP_BOUNDS.maxY - MAP_BOUNDS.minY));
    this.offX = (w - MAP_BOUNDS.maxX * this.scale) / 2;
    this.offY = (h - (MAP_BOUNDS.maxY - MAP_BOUNDS.minY) * this.scale) / 2 - MAP_BOUNDS.minY * this.scale;
  }

  draw(w: World, viewer: Side | -1, cam: Camera) {
    this.layout();
    const g = this.canvas.getContext('2d')!;
    if (this.built !== w) {
      this.built = w;
      const t = this.terrain.getContext('2d')!;
      const img = t.createImageData(W, H);
      for (let i = 0; i < W * H; i++) {
        const c = w.grid.cells[i];
        const [r, gg, b] = c === FOREST ? [61, 110, 70] : c === ROCK ? [128, 122, 116] : c === SWAMP ? [110, 112, 66] : [62, 70, 82];
        img.data.set([r, gg, b, 255], i * 4);
      }
      t.putImageData(img, 0, 0);
    }
    const f = this.fog.getContext('2d')!;
    const img = f.createImageData(W, H);
    const st = viewer === -1 ? null : w.sides[viewer];
    if (st && w.fogOn)
      for (let i = 0; i < W * H; i++) img.data[i * 4 + 3] = st.visible[i] ? 0 : st.explored[i] ? 90 : 185;
    f.putImageData(img, 0, 0);

    const s = this.scale;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#131a24';
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    g.setTransform(COS * s, -SIN * K * s, SIN * s, COS * K * s, this.offX, this.offY);
    g.drawImage(this.terrain, 0, 0);
    g.drawImage(this.fog, 0, 0);
    for (const d of w.deposits) {
      if (d.amount <= 0) continue;
      g.fillStyle = d.kind === 'metal' ? '#d5dbe6' : '#c58bff';
      g.fillRect(d.x - 1.1, d.y - 1.1, 2.2, 2.2);
    }
    for (const b of w.buildings) {
      const half = BUILDINGS[b.type].half;
      g.fillStyle = COLORS[b.side];
      g.globalAlpha = b.progress < 1 ? 0.5 : 1;
      g.fillRect(b.x - half, b.y - half, half * 2, half * 2);
    }
    g.globalAlpha = 1;
    for (const u of w.units) {
      if (viewer !== -1 && u.side !== viewer && !canSee(w, viewer, u.x, u.y)) continue;
      g.fillStyle = COLORS[u.side];
      const r = u.role === 'miner' ? 1.3 : 1.2 + u.stats.supply * 0.35;
      g.fillRect(u.x - r / 2, u.y - r / 2, r, r);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    // camera frame
    const corners = [[0, 0], [cam.width, 0], [cam.width, cam.height], [0, cam.height]].map(([px, py]) => toWorld(cam, px, py));
    g.strokeStyle = 'rgba(225,245,255,0.75)';
    g.lineWidth = 1;
    g.beginPath();
    corners.forEach(([x, y], i) => {
      const mx = isoX(x, y) * s + this.offX;
      const my = isoY(x, y) * s + this.offY;
      if (i) g.lineTo(mx, my);
      else g.moveTo(mx, my);
    });
    g.closePath();
    g.stroke();
    void cellOf;
    void idx;
  }

  /** world point under a click on the minimap */
  toWorld(px: number, py: number): [number, number] {
    this.layout();
    const u = (px - this.offX) / this.scale;
    const v = (py - this.offY) / this.scale / K;
    return [u * COS - v * SIN, u * SIN + v * COS];
  }
}
