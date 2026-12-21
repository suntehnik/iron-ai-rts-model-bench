import type { GameSimulation } from '../engine/simulation.ts';
import { MAP_HEIGHT, MAP_WIDTH } from '../engine/terrain.ts';
import type { BuildingType, BuildPad } from '../types/game.ts';
import { IsoCamera } from './iso.ts';
import {
  drawBuildingSprite,
  drawResourceNodeSprite,
  drawRobotModel,
  drawRockFormation,
  drawTreeCluster,
  drawWorkerSprite,
} from './sprites.ts';

interface StaticProp {
  kind: 'forest' | 'rock';
  wx: number;
  wy: number;
  variant: number;
}

export class BattlefieldRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  readonly camera = new IsoCamera();

  private staticProps: StaticProp[] = [];
  private builtForSim: GameSimulation | null = null;
  hoveredPadId: string | null = null;
  placingBuildingType: BuildingType | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
  }

  resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width));
    const h = Math.max(240, Math.round(rect.height));
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.camera.setViewport(w, h);
  }

  private ensureProps(sim: GameSimulation): void {
    if (this.builtForSim === sim) return;
    this.builtForSim = sim;
    this.staticProps = [];
    // Sample forest & rock tiles on a clean 2x2 stride so clusters look lush without cluttering
    for (let y = 1; y < MAP_HEIGHT - 1; y += 2) {
      for (let x = 1; x < MAP_WIDTH - 1; x += 2) {
        const tile = sim.terrain.getTile(x, y);
        if (tile === 'forest' || tile === 'rock') {
          const hash = (x * 73 + y * 137) % 11;
          const jx = ((hash % 5) - 2) * 0.25;
          const jy = (((hash >> 1) % 5) - 2) * 0.25;
          this.staticProps.push({
            kind: tile,
            wx: x + 0.5 + jx,
            wy: y + 0.5 + jy,
            variant: hash,
          });
        }
      }
    }
  }

  findPadAtScreen(sim: GameSimulation, sx: number, sy: number): BuildPad | null {
    const world = this.camera.screenToWorld(sx, sy);
    let best: BuildPad | null = null;
    let bestD = 4.2;
    for (const pad of sim.terrain.buildPads) {
      if (pad.occupiedByBuildingId) continue;
      if (pad.owner === 'enemy') continue;
      const d = Math.hypot(pad.x - world.x, pad.y - world.y);
      if (d < bestD) {
        bestD = d;
        best = pad;
      }
    }
    return best;
  }

  render(sim: GameSimulation): void {
    this.ensureProps(sim);
    const ctx = this.ctx;
    const w = this.camera.viewportW;
    const h = this.camera.viewportH;

    // 1) Warm sandy background matching /inputs/mockup.png
    const bgGrad = ctx.createLinearGradient(0, 0, w, h);
    bgGrad.addColorStop(0, '#f3e1c4');
    bgGrad.addColorStop(0.55, '#ebd4b0');
    bgGrad.addColorStop(1, '#e4c9a1');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 2) Arena floor diamond boundary & subtle sand grid
    this.drawBattlefieldFloor(ctx, sim);

    // 3) Swamp patches on ground (drawn before units!)
    this.drawSwampTiles(ctx, sim);

    // 4) Build pads (highlight when placing building or hovering)
    this.drawBuildPads(ctx, sim);

    // 5) Power cables connecting base buildings (cute detail from mockup.png!)
    this.drawBaseCables(ctx, sim);

    // 6) Depth-sorted entities: props (trees/rocks), resources, buildings, workers, robots
    const drawList: Array<{ depth: number; draw: () => void }> = [];
    const scale = this.camera.zoom * 1.24;
    const spectator = sim.config.mode === 'ai_vs_ai' || sim.config.mode === 'test_stand';

    for (const prop of this.staticProps) {
      const p = this.camera.worldToScreen(prop.wx, prop.wy);
      if (p.x < -80 || p.x > w + 80 || p.y < -80 || p.y > h + 80) continue;
      drawList.push({
        depth: this.camera.depthKey(prop.wx, prop.wy),
        draw: () => {
          if (prop.kind === 'forest') drawTreeCluster(ctx, p.x, p.y, scale, prop.variant);
          else drawRockFormation(ctx, p.x, p.y, scale, prop.variant);
        },
      });
    }

    for (const node of sim.terrain.resourceNodes) {
      if (node.amount <= 0) continue;
      const p = this.camera.worldToScreen(node.x, node.y);
      if (p.x < -80 || p.x > w + 80 || p.y < -80 || p.y > h + 80) continue;
      drawList.push({
        depth: this.camera.depthKey(node.x, node.y),
        draw: () => drawResourceNodeSprite(ctx, node, p.x, p.y, scale, sim.time),
      });
    }

    for (const b of sim.buildings) {
      const p = this.camera.worldToScreen(b.x, b.y);
      if (p.x < -140 || p.x > w + 140 || p.y < -140 || p.y > h + 140) continue;
      drawList.push({
        depth: this.camera.depthKey(b.x, b.y),
        draw: () => drawBuildingSprite(ctx, b, p.x, p.y, scale, sim.time),
      });
    }

    for (const wk of sim.workers) {
      if (!spectator && wk.faction === 'enemy' && !sim.fog.isVisible('player', wk.x, wk.y)) continue;
      const p = this.camera.worldToScreen(wk.x, wk.y);
      if (p.x < -60 || p.x > w + 60 || p.y < -60 || p.y > h + 60) continue;
      drawList.push({
        depth: this.camera.depthKey(wk.x, wk.y),
        draw: () => drawWorkerSprite(ctx, wk, p.x, p.y, scale),
      });
    }

    for (const r of sim.robots) {
      if (!spectator && r.faction === 'enemy' && !sim.fog.isVisible('player', r.x, r.y)) continue;
      const p = this.camera.worldToScreen(r.x, r.y);
      if (p.x < -80 || p.x > w + 80 || p.y < -80 || p.y > h + 80) continue;
      // Convert world turret angle to screen angle for accurate aiming visuals
      const aimTip = this.camera.worldToScreen(
        r.x + Math.cos(r.turretAngle) * 3,
        r.y + Math.sin(r.turretAngle) * 3,
      );
      const screenAngle = Math.atan2(aimTip.y - p.y, aimTip.x - p.x);
      drawList.push({
        depth: this.camera.depthKey(r.x, r.y),
        draw: () =>
          drawRobotModel(ctx, r.blueprint, r.faction, p.x, p.y, scale, screenAngle, r.walkPhase, {
            hpRatio: r.hp / r.maxHp,
            overheated: r.overheated,
            hitFlash: r.hitFlash,
            muzzleFlash: r.muzzleFlash,
            deployed: r.deployed,
            needsDeploy: r.stats.needsDeploy,
            time: sim.time,
          }),
      });
    }

    drawList.sort((a, b) => a.depth - b.depth);
    for (const item of drawList) {
      item.draw();
    }

    // 7) Projectiles (lasers, cannon tracers, arcing artillery shells!)
    this.drawProjectiles(ctx, sim, scale);

    // 8) Particles & Explosions
    this.drawParticles(ctx, sim, scale);

    // 9) Fog of War Shroud (unexplored & non-visible areas dimmed, Section 11!)
    if (!spectator && sim.config.levelConfig.mapStyle !== 'flat') {
      this.drawFogOverlay(ctx, sim);
    }

    // 10) Floating texts
    for (const ft of sim.floatingTexts) {
      const p = this.camera.worldToScreen(ft.x, ft.y, 2);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - ft.life / ft.maxLife);
      ctx.font = `700 ${Math.round(13 * Math.max(0.8, this.camera.zoom))}px "Rubik", sans-serif`;
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#141d26';
      ctx.lineWidth = 3;
      ctx.strokeText(ft.text, p.x, p.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, p.x, p.y);
      ctx.restore();
    }
  }

  private drawBattlefieldFloor(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
    const c0 = this.camera.worldToScreen(0, 0);
    const c1 = this.camera.worldToScreen(MAP_WIDTH, 0);
    const c2 = this.camera.worldToScreen(MAP_WIDTH, MAP_HEIGHT);
    const c3 = this.camera.worldToScreen(0, MAP_HEIGHT);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(c0.x, c0.y);
    ctx.lineTo(c1.x, c1.y);
    ctx.lineTo(c2.x, c2.y);
    ctx.lineTo(c3.x, c3.y);
    ctx.closePath();
    ctx.fillStyle = '#eed8b5';
    ctx.fill();
    ctx.strokeStyle = 'rgba(130, 102, 68, 0.38)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Subtle tactical grid lines every 10 units
    ctx.strokeStyle = 'rgba(155, 126, 88, 0.12)';
    ctx.lineWidth = 1;
    for (let x = 10; x < MAP_WIDTH; x += 10) {
      const a = this.camera.worldToScreen(x, 0);
      const b = this.camera.worldToScreen(x, MAP_HEIGHT);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let y = 10; y < MAP_HEIGHT; y += 10) {
      const a = this.camera.worldToScreen(0, y);
      const b = this.camera.worldToScreen(MAP_WIDTH, y);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawSwampTiles(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
    const w = this.camera.viewportW;
    const h = this.camera.viewportH;
    const rx = 26 * this.camera.zoom;
    const ry = 14 * this.camera.zoom;

    ctx.save();
    for (let y = 1; y < MAP_HEIGHT - 1; y += 2) {
      for (let x = 1; x < MAP_WIDTH - 1; x += 2) {
        if (sim.terrain.getTile(x, y) !== 'swamp') continue;
        const p = this.camera.worldToScreen(x + 0.5, y + 0.5);
        if (p.x < -40 || p.x > w + 40 || p.y < -40 || p.y > h + 40) continue;
        ctx.fillStyle = 'rgba(92, 118, 76, 0.55)';
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(65, 92, 66, 0.42)';
        ctx.beginPath();
        ctx.ellipse(p.x + 2, p.y + 1, rx * 0.65, ry * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawBuildPads(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
    const placing = this.placingBuildingType !== null;
    for (const pad of sim.terrain.buildPads) {
      if (pad.occupiedByBuildingId) continue;
      if (pad.owner === 'enemy' && !placing) continue;
      if (pad.owner === 'enemy') continue;
      const p = this.camera.worldToScreen(pad.x, pad.y);
      const hovered = this.hoveredPadId === pad.id;
      const r = 24 * this.camera.zoom;

      ctx.save();
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, r * 1.2, r * 0.68, 0, 0, Math.PI * 2);
      if (hovered && placing) {
        ctx.fillStyle = 'rgba(71, 232, 255, 0.35)';
        ctx.strokeStyle = '#47e8ff';
        ctx.lineWidth = 2.5;
      } else if (placing) {
        ctx.fillStyle = 'rgba(245, 184, 46, 0.22)';
        ctx.strokeStyle = 'rgba(245, 184, 46, 0.85)';
        ctx.lineWidth = 2;
      } else {
        ctx.fillStyle = 'rgba(55, 72, 86, 0.08)';
        ctx.strokeStyle = 'rgba(55, 72, 86, 0.22)';
        ctx.lineWidth = 1.2;
      }
      ctx.fill();
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawBaseCables(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
    for (const faction of ['player', 'enemy'] as const) {
      const hq = sim.getHq(faction);
      if (!hq) continue;
      const pHq = this.camera.worldToScreen(hq.x, hq.y);
      ctx.save();
      ctx.strokeStyle = faction === 'player' ? 'rgba(245, 184, 46, 0.7)' : 'rgba(235, 98, 29, 0.6)';
      ctx.lineWidth = Math.max(1.5, 2.5 * this.camera.zoom);
      for (const b of sim.buildings) {
        if (b.faction !== faction || b.id === hq.id || !b.constructed) continue;
        if (Math.hypot(b.x - hq.x, b.y - hq.y) > 20) continue;
        const pb = this.camera.worldToScreen(b.x, b.y);
        ctx.beginPath();
        ctx.moveTo(pHq.x, pHq.y + 8 * this.camera.zoom);
        ctx.quadraticCurveTo(
          (pHq.x + pb.x) * 0.5,
          (pHq.y + pb.y) * 0.5 + 14 * this.camera.zoom,
          pb.x,
          pb.y + 6 * this.camera.zoom,
        );
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawProjectiles(ctx: CanvasRenderingContext2D, sim: GameSimulation, scale: number): void {
    ctx.save();
    for (const p of sim.projectiles) {
      const arcZ = Math.sin(Math.min(1, p.progress) * Math.PI) * p.arcHeight;
      const pos = this.camera.worldToScreen(p.x, p.y, arcZ + 0.9);
      const tailProgress = Math.max(0, p.progress - 0.16);
      const tx = p.startX + (p.targetX - p.startX) * tailProgress;
      const ty = p.startY + (p.targetY - p.startY) * tailProgress;
      const tailZ = Math.sin(tailProgress * Math.PI) * p.arcHeight;
      const tail = this.camera.worldToScreen(tx, ty, tailZ + 0.9);

      if (p.kind === 'mortar') {
        // Lobbed artillery shell with smoke arc
        ctx.strokeStyle = 'rgba(255, 195, 95, 0.55)';
        ctx.lineWidth = Math.max(1.5, 3 * scale);
        ctx.beginPath();
        ctx.moveTo(tail.x, tail.y);
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
        ctx.fillStyle = '#252c34';
        ctx.strokeStyle = '#ffaa33';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 4.5 * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (p.kind === 'railgun') {
        const startPt = this.camera.worldToScreen(p.startX, p.startY, 1.1);
        ctx.strokeStyle = '#7cf8ff';
        ctx.lineWidth = Math.max(2.5, 5 * scale);
        ctx.beginPath();
        ctx.moveTo(startPt.x, startPt.y);
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
      } else {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(2, (p.kind === 'cannon' || p.kind === 'plasma' ? 5 : 3) * scale);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tail.x, tail.y);
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, (p.kind === 'cannon' ? 3.2 : 2.1) * scale, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D, sim: GameSimulation, scale: number): void {
    ctx.save();
    for (const pt of sim.particles) {
      const p = this.camera.worldToScreen(pt.x, pt.y, pt.z);
      ctx.globalAlpha = Math.max(0, pt.alpha);
      if (pt.kind === 'ring') {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = Math.max(1.5, 3 * scale);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, pt.size * 3.8 * scale, pt.size * 2.1 * scale, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (pt.kind === 'heal') {
        ctx.fillStyle = pt.color;
        ctx.fillRect(p.x - 1.5 * scale, p.y - 4 * scale, 3 * scale, 8 * scale);
        ctx.fillRect(p.x - 4 * scale, p.y - 1.5 * scale, 8 * scale, 3 * scale);
      } else {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, pt.size * scale, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawFogOverlay(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
    const grid = sim.fog.playerGrid;
    const w = this.camera.viewportW;
    const h = this.camera.viewportH;
    const step = 2;

    ctx.save();
    for (let y = 0; y < MAP_HEIGHT; y += step) {
      for (let x = 0; x < MAP_WIDTH; x += step) {
        const val = grid[y * MAP_WIDTH + x];
        if (val === 2) continue;
        const p0 = this.camera.worldToScreen(x, y);
        if (p0.x < -80 || p0.x > w + 80 || p0.y < -80 || p0.y > h + 80) continue;
        const p1 = this.camera.worldToScreen(Math.min(MAP_WIDTH, x + step), y);
        const p2 = this.camera.worldToScreen(Math.min(MAP_WIDTH, x + step), Math.min(MAP_HEIGHT, y + step));
        const p3 = this.camera.worldToScreen(x, Math.min(MAP_HEIGHT, y + step));
        ctx.fillStyle = val === 0 ? 'rgba(18, 26, 36, 0.56)' : 'rgba(22, 30, 42, 0.24)';
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.lineTo(p3.x, p3.y);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }
}
