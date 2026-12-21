import type { GameSimulation } from '../engine/simulation.ts';
import { MAP_HEIGHT, MAP_WIDTH } from '../engine/terrain.ts';
import type { IsoCamera } from './iso.ts';

/**
 * Renders the bottom-left tactical minimap (inspired directly by /inputs/mockup.png):
 * dark slate tactical radar backdrop, terrain features, fog shroud, resource nodes,
 * teal player icons, orange enemy icons, and white camera viewport trapezoid!
 */
export class MinimapRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Minimap 2D context unavailable');
    this.ctx = ctx;
  }

  screenToWorld(offsetX: number, offsetY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, offsetX / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, offsetY / Math.max(1, rect.height)));
    return {
      x: nx * MAP_WIDTH,
      y: ny * MAP_HEIGHT,
    };
  }

  render(sim: GameSimulation, camera: IsoCamera): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const sx = w / MAP_WIDTH;
    const sy = h / MAP_HEIGHT;
    const spectator = sim.config.mode === 'ai_vs_ai' || sim.config.mode === 'test_stand';
    const flat = sim.config.levelConfig.mapStyle === 'flat';

    // Dark tactical map background matching mockup.png bottom-left minimap
    ctx.fillStyle = '#1b2733';
    ctx.fillRect(0, 0, w, h);

    // Terrain & Fog
    const fog = sim.fog.playerGrid;
    for (let y = 0; y < MAP_HEIGHT; y += 2) {
      for (let x = 0; x < MAP_WIDTH; x += 2) {
        const idx = y * MAP_WIDTH + x;
        const tile = sim.terrain.tiles[idx];
        const vis = spectator || flat ? 2 : fog[idx];
        if (tile === 1) {
          ctx.fillStyle = vis === 0 ? '#162822' : '#1f5e46';
        } else if (tile === 2) {
          ctx.fillStyle = vis === 0 ? '#2b2d30' : '#656a70';
        } else if (tile === 3) {
          ctx.fillStyle = vis === 0 ? '#232e22' : '#4a5f3c';
        } else {
          ctx.fillStyle = vis === 2 ? '#344452' : vis === 1 ? '#263441' : '#18222c';
        }
        ctx.fillRect(x * sx, y * sy, sx * 2 + 0.5, sy * 2 + 0.5);
      }
    }

    // Resource deposits
    for (const node of sim.terrain.resourceNodes) {
      if (node.amount <= 0) continue;
      ctx.fillStyle =
        node.kind === 'crystal' ? '#6cf6ff' : node.kind === 'wreckage' ? '#8c9aa6' : '#f0b83a';
      ctx.fillRect(node.x * sx - 2, node.y * sy - 2, 4, 4);
    }

    // Buildings (always visible on minimap per Section 11)
    for (const b of sim.buildings) {
      ctx.fillStyle = b.faction === 'player' ? '#2de0dc' : '#ff6a26';
      const sz = b.type === 'hq' ? 6.5 : 4.5;
      ctx.fillRect(b.x * sx - sz * 0.5, b.y * sy - sz * 0.5, sz, sz);
    }

    // Workers
    for (const wk of sim.workers) {
      if (!spectator && wk.faction === 'enemy' && !sim.fog.isVisible('player', wk.x, wk.y)) continue;
      ctx.fillStyle = wk.faction === 'player' ? '#95f7f5' : '#ffab66';
      ctx.fillRect(wk.x * sx - 1.2, wk.y * sy - 1.2, 2.4, 2.4);
    }

    // Combat Robots
    for (const r of sim.robots) {
      if (!spectator && r.faction === 'enemy' && !sim.fog.isVisible('player', r.x, r.y)) continue;
      ctx.fillStyle = r.faction === 'player' ? '#3af7ff' : '#ff4d1a';
      const sz = r.blueprint.chassis === 'heavy' ? 4 : 3;
      ctx.fillRect(r.x * sx - sz * 0.5, r.y * sy - sz * 0.5, sz, sz);
    }

    // White camera viewport trapezoid (just like mockup.png!)
    const poly = camera.getViewportWorldPolygon();
    ctx.strokeStyle = 'rgba(235, 248, 255, 0.85)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    poly.forEach((pt, idx) => {
      const px = pt.x * sx;
      const py = pt.y * sy;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.stroke();
  }
}
