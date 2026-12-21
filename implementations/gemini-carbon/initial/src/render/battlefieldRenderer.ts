import { computeBlueprintStats } from '../engine/catalog.ts';
import { isPointVisibleToFaction } from '../engine/fog.ts';
import { MAP_HEIGHT, MAP_WIDTH } from '../engine/map.ts';
import { getValidationContextForFaction } from '../engine/simulation.ts';
import type { GameState, RobotBlueprint } from '../engine/types.ts';
import { type CameraState, screenToWorld, worldToScreen } from './iso.ts';
import { drawBuilding, drawHarvester, drawIsoBox, drawRobotModel } from './sprites.ts';

interface DrawItem {
  sortY: number;
  draw: () => void;
}

function drawHealthBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  ratio: number,
  isPlayer: boolean
): void {
  const clamped = Math.max(0, Math.min(1, ratio));
  ctx.fillStyle = 'rgba(14, 20, 26, 0.85)';
  ctx.fillRect(x - width / 2 - 1, y - 1, width + 2, 6);
  ctx.fillStyle = isPlayer ? '#45e6f2' : '#ff7b2e';
  ctx.fillRect(x - width / 2, y, width * clamped, 4);
}

function drawCartoonTree(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  scale: number,
  seedVal: number
): void {
  const s = scale * (0.85 + (seedVal % 5) * 0.06);
  ctx.save();
  ctx.translate(sx, sy);
  ctx.beginPath();
  ctx.ellipse(0, 0.08 * s, 0.48 * s, 0.25 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(25, 22, 14, 0.25)';
  ctx.fill();

  // Trunk
  ctx.fillStyle = '#6b472b';
  ctx.strokeStyle = '#182028';
  ctx.lineWidth = Math.max(1.1, 1.5 * (s / 18));
  ctx.fillRect(-0.11 * s, -0.35 * s, 0.22 * s, 0.38 * s);
  ctx.strokeRect(-0.11 * s, -0.35 * s, 0.22 * s, 0.38 * s);

  // Layered cartoon pine/canopy spheres
  const greens = ['#2f6f3e', '#3c8a4b', '#52a85c'];
  for (let layer = 0; layer < 2; layer++) {
    const r = (0.5 - layer * 0.12) * s;
    const cy = (-0.52 - layer * 0.32) * s;
    ctx.beginPath();
    ctx.arc(0, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = greens[(layer + (seedVal % 2)) % greens.length];
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawCartoonRock(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  scale: number,
  seedVal: number
): void {
  const s = scale * (0.82 + (seedVal % 4) * 0.07);
  drawIsoBox(
    ctx,
    sx,
    sy,
    0.52 * s,
    0.32 * s,
    0.42 * s,
    '#b59f84',
    '#948067',
    '#6e5d49',
    '#1c2024',
    Math.max(1.1, 1.5 * (s / 18))
  );
}

export function renderBattlefield(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  cam: CameraState,
  viewW: number,
  viewH: number
): void {
  const spectatorAll = state.config.mode === 'ai_vs_ai' || !state.config.fogEnabled;
  const fogGrid = state.fog.player;

  // 1. Warm desert sand background matching mockup.png
  const grad = ctx.createLinearGradient(0, 0, viewW, viewH);
  grad.addColorStop(0, '#f3dec0');
  grad.addColorStop(0.5, '#ecd1ad');
  grad.addColorStop(1, '#e3c39a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, viewW, viewH);

  // Arena boundary diamond
  const c00 = worldToScreen(0, 0, cam, viewW, viewH);
  const c10 = worldToScreen(MAP_WIDTH, 0, cam, viewW, viewH);
  const c11 = worldToScreen(MAP_WIDTH, MAP_HEIGHT, cam, viewW, viewH);
  const c01 = worldToScreen(0, MAP_HEIGHT, cam, viewW, viewH);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(c00.sx, c00.sy);
  ctx.lineTo(c10.sx, c10.sy);
  ctx.lineTo(c11.sx, c11.sy);
  ctx.lineTo(c01.sx, c01.sy);
  ctx.closePath();
  ctx.strokeStyle = 'rgba(130, 102, 68, 0.38)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Subtle isometric grid lines every 10 world units
  ctx.strokeStyle = 'rgba(150, 118, 82, 0.13)';
  ctx.lineWidth = 1;
  for (let gx = 10; gx < MAP_WIDTH; gx += 10) {
    const a = worldToScreen(gx, 0, cam, viewW, viewH);
    const b = worldToScreen(gx, MAP_HEIGHT, cam, viewW, viewH);
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
  }
  for (let gy = 10; gy < MAP_HEIGHT; gy += 10) {
    const a = worldToScreen(0, gy, cam, viewW, viewH);
    const b = worldToScreen(MAP_WIDTH, gy, cam, viewW, viewH);
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
  }
  ctx.restore();

  // 2. Swamp ground patches & empty building pads
  const drawList: DrawItem[] = [];

  for (let gy = 0; gy < MAP_HEIGHT; gy++) {
    for (let gx = 0; gx < MAP_WIDTH; gx++) {
      const cellIdx = gy * MAP_WIDTH + gx;
      const t = state.map.terrain[cellIdx];
      if (t === 'open') continue;
      const p = worldToScreen(gx + 0.5, gy + 0.5, cam, viewW, viewH);
      if (p.sx < -70 || p.sx > viewW + 70 || p.sy < -70 || p.sy > viewH + 70) continue;

      if (t === 'swamp') {
        ctx.beginPath();
        ctx.ellipse(p.sx, p.sy, cam.zoom * 0.72, cam.zoom * 0.42, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(84, 118, 86, 0.52)';
        ctx.fill();
      } else if (t === 'forest' && (gx + gy) % 2 === 0) {
        const seed = (gx * 73 + gy * 37) & 255;
        drawList.push({
          sortY: p.sy,
          draw: () => drawCartoonTree(ctx, p.sx, p.sy, cam.zoom * 1.05, seed),
        });
      } else if (t === 'rock' && (gx + gy) % 2 === 0) {
        const seed = (gx * 31 + gy * 91) & 255;
        drawList.push({
          sortY: p.sy,
          draw: () => drawCartoonRock(ctx, p.sx, p.sy, cam.zoom * 0.98, seed),
        });
      }
    }
  }

  // Empty Building Pads & Base Power Cables
  for (const pad of state.pads) {
    if (pad.occupiedById) continue;
    const p = worldToScreen(pad.x, pad.y, cam, viewW, viewH);
    if (p.sx < -50 || p.sx > viewW + 50 || p.sy < -50 || p.sy > viewH + 50) continue;
    ctx.save();
    ctx.translate(p.sx, p.sy);
    ctx.beginPath();
    ctx.moveTo(0, -0.7 * cam.zoom);
    ctx.lineTo(1.25 * cam.zoom, 0);
    ctx.lineTo(0, 0.7 * cam.zoom);
    ctx.lineTo(-1.25 * cam.zoom, 0);
    ctx.closePath();
    ctx.fillStyle =
      pad.factionHint === 'player'
        ? 'rgba(27, 163, 181, 0.14)'
        : 'rgba(229, 104, 34, 0.12)';
    ctx.fill();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle =
      pad.factionHint === 'player'
        ? 'rgba(16, 103, 120, 0.45)'
        : 'rgba(158, 62, 12, 0.4)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // Yellow-black industrial power conduits connecting HQ to nearby Power Plants & Factories (like mockup.png!)
  for (const faction of ['player', 'enemy'] as const) {
    const hq = state.buildings.find((b) => b.faction === faction && b.type === 'hq' && !b.isScaffold);
    if (!hq) continue;
    const hqS = worldToScreen(hq.x, hq.y, cam, viewW, viewH);
    for (const b of state.buildings) {
      if (b.faction !== faction || b.id === hq.id || b.isScaffold) continue;
      if (Math.hypot(b.x - hq.x, b.y - hq.y) > 18) continue;
      const bS = worldToScreen(b.x, b.y, cam, viewW, viewH);
      ctx.save();
      ctx.strokeStyle = '#182028';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(hqS.sx, hqS.sy + 4);
      ctx.lineTo(bS.sx, bS.sy + 4);
      ctx.stroke();
      ctx.strokeStyle = '#f5b324';
      ctx.lineWidth = 2.0;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3. Resource deposits & Battlefield Wreckage
  for (const res of state.resources) {
    if (res.amount <= 0) continue;
    const p = worldToScreen(res.x, res.y, cam, viewW, viewH);
    drawList.push({
      sortY: p.sy,
      draw: () => {
        const s = cam.zoom;
        if (res.kind === 'crystal') {
          // Glowing cyan-violet crystal cluster
          ctx.save();
          ctx.translate(p.sx, p.sy);
          for (const [ox, oy, h] of [
            [-0.4, 0.05, 0.85],
            [0.35, 0.1, 0.72],
            [0, -0.05, 1.15],
          ]) {
            ctx.beginPath();
            ctx.moveTo(ox * s - 0.22 * s, oy * s);
            ctx.lineTo(ox * s, (oy - h) * s);
            ctx.lineTo(ox * s + 0.22 * s, oy * s);
            ctx.closePath();
            ctx.fillStyle = '#5eeeff';
            ctx.fill();
            ctx.strokeStyle = '#182028';
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }
          ctx.restore();
        } else {
          // Industrial Metal Ore Pile + Yellow Frame matching mockup.png!
          drawIsoBox(
            ctx,
            p.sx,
            p.sy,
            1.1 * s,
            0.62 * s,
            0.3 * s,
            '#f2a922',
            '#c98614',
            '#8f5d0a',
            '#182028',
            1.8
          );
          for (const [ox, oy, sz] of [
            [-0.35, -0.22, 0.36],
            [0.32, -0.18, 0.34],
            [0, -0.35, 0.44],
          ]) {
            drawIsoBox(
              ctx,
              p.sx + ox * s,
              p.sy + oy * s,
              sz * s,
              sz * 0.6 * s,
              sz * 0.85 * s,
              '#aeb8c2',
              '#85919c',
              '#5d6770',
              '#182028',
              1.5
            );
          }
        }
      },
    });
  }

  for (const wr of state.wreckage) {
    const p = worldToScreen(wr.x, wr.y, cam, viewW, viewH);
    drawList.push({
      sortY: p.sy - 2,
      draw: () => {
        drawIsoBox(
          ctx,
          p.sx,
          p.sy,
          0.45 * cam.zoom,
          0.26 * cam.zoom,
          0.18 * cam.zoom,
          '#6a737d',
          '#4b5259',
          '#32373d',
          '#182028',
          1.3
        );
      },
    });
  }

  // 4. Buildings
  for (const b of state.buildings) {
    if (b.hp <= 0) continue;
    const p = worldToScreen(b.x, b.y, cam, viewW, viewH);
    drawList.push({
      sortY: p.sy,
      draw: () => {
        drawBuilding(ctx, b, p.sx, p.sy, cam.zoom * 1.48, state.timeSec);
        if (b.hp < b.maxHp) {
          drawHealthBar(
            ctx,
            p.sx,
            p.sy - b.radius * 1.3 * cam.zoom - 20,
            48,
            b.hp / b.maxHp,
            b.faction === 'player'
          );
        }
        // Factory batch progress bar
        if (b.type === 'factory' && !b.isScaffold && b.batchProgress > 0) {
          const valCtx = getValidationContextForFaction(state, b.faction);
          const st = computeBlueprintStats(b.activeBlueprint, valCtx);
          const totalT = Math.max(2.5, st.buildTimeSec * b.batchTargetCount * 0.78);
          const pct = Math.min(1, b.batchProgress / totalT);
          ctx.fillStyle = '#121b24';
          ctx.fillRect(p.sx - 22, p.sy + 10, 44, 6);
          ctx.fillStyle = '#ffcc29';
          ctx.fillRect(p.sx - 21, p.sy + 11, 42 * pct, 4);
        }
      },
    });
  }

  // 5. Harvesters
  for (const h of state.harvesters) {
    if (h.hp <= 0) continue;
    if (
      h.faction === 'enemy' &&
      !spectatorAll &&
      !isPointVisibleToFaction(state, 'player', h.x, h.y)
    ) {
      continue;
    }
    const p = worldToScreen(h.x, h.y, cam, viewW, viewH);
    drawList.push({
      sortY: p.sy,
      draw: () => {
        drawHarvester(ctx, h, p.sx, p.sy, cam.zoom * 1.65);
        if (h.hp < h.maxHp) {
          drawHealthBar(ctx, p.sx, p.sy - 1.35 * cam.zoom, 26, h.hp / h.maxHp, h.faction === 'player');
        }
      },
    });
  }

  // 6. Combat Units
  for (const u of state.units) {
    if (u.hp <= 0) continue;
    if (
      u.faction === 'enemy' &&
      !spectatorAll &&
      !isPointVisibleToFaction(state, 'player', u.x, u.y)
    ) {
      continue;
    }
    const p = worldToScreen(u.x, u.y, cam, viewW, viewH);
    drawList.push({
      sortY: p.sy,
      draw: () => {
        drawRobotModel(
          ctx,
          u.blueprint,
          u.faction,
          p.sx,
          p.sy,
          u.facing,
          u.turretAngle,
          cam.zoom * 1.85,
          state.timeSec,
          {
            overheated: u.overheatedTimer > 0,
            deploying: u.deployTimer > 0,
          }
        );
        if (u.hp < u.maxHp) {
          drawHealthBar(
            ctx,
            p.sx,
            p.sy - 1.8 * cam.zoom,
            34,
            u.hp / u.maxHp,
            u.faction === 'player'
          );
        }
      },
    });
  }

  // Execute depth-sorted painter's algorithm
  drawList.sort((a, b) => a.sortY - b.sortY);
  for (const item of drawList) {
    item.draw();
  }

  // 7. Projectiles & Explosions / Beams
  for (const proj of state.projectiles) {
    if (
      proj.faction === 'enemy' &&
      !spectatorAll &&
      !isPointVisibleToFaction(state, 'player', proj.x, proj.y)
    ) {
      continue;
    }
    const curS = worldToScreen(proj.x, proj.y, cam, viewW, viewH);
    const startS = worldToScreen(proj.startX, proj.startY, cam, viewW, viewH);
    const endS = worldToScreen(proj.targetX, proj.targetY, cam, viewW, viewH);

    if (proj.isBeam) {
      ctx.save();
      ctx.strokeStyle = proj.faction === 'player' ? '#58f3ff' : '#ff4d2e';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(startS.sx, startS.sy - 0.5 * cam.zoom);
      ctx.lineTo(endS.sx, endS.sy - 0.4 * cam.zoom);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    } else if (proj.indirect) {
      // High parabolic arc over forests!
      const arcLift = Math.sin(Math.min(1, proj.progress) * Math.PI) * 3.8 * cam.zoom;
      ctx.save();
      // Target ground shadow reticle
      ctx.beginPath();
      ctx.ellipse(endS.sx, endS.sy, 0.45 * cam.zoom, 0.25 * cam.zoom, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 130, 40, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(curS.sx, curS.sy - 0.5 * cam.zoom - arcLift, 0.22 * cam.zoom, 0, Math.PI * 2);
      ctx.fillStyle = '#ffbe3b';
      ctx.fill();
      ctx.strokeStyle = '#182028';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    } else {
      const ang = Math.atan2(endS.sy - startS.sy, endS.sx - startS.sx);
      ctx.save();
      ctx.translate(curS.sx, curS.sy - 0.45 * cam.zoom);
      ctx.rotate(ang);
      ctx.fillStyle = proj.faction === 'player' ? '#67f5ff' : '#ff8133';
      ctx.fillRect(-7, -2.2, 14, 4.4);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-3, -1, 8, 2);
      ctx.restore();
    }
  }

  for (const fx of state.effects) {
    const p = worldToScreen(fx.x, fx.y, cam, viewW, viewH);
    const alpha = Math.max(0, fx.ttl / fx.maxTtl);
    const r = fx.radius * cam.zoom * (1.35 - 0.45 * alpha);
    ctx.save();
    ctx.globalAlpha = alpha;
    if (fx.kind === 'explosion') {
      // Starburst cartoon explosion like mockup.png center battle!
      ctx.beginPath();
      ctx.arc(p.sx, p.sy - 0.3 * cam.zoom, r, 0, Math.PI * 2);
      ctx.fillStyle = '#ff7b24';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p.sx, p.sy - 0.3 * cam.zoom, r * 0.58, 0, Math.PI * 2);
      ctx.fillStyle = '#fff275';
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(p.sx, p.sy - 0.4 * cam.zoom, r, 0, Math.PI * 2);
      ctx.fillStyle = fx.color;
      ctx.fill();
    }
    ctx.restore();
  }

  // 8. Fog of War overlay (Section 11: unexplored darkened, out-of-vision dimmed, terrain & buildings remain visible)
  if (!spectatorAll) {
    ctx.save();
    const step = 2;
    for (let gy = 0; gy < MAP_HEIGHT; gy += step) {
      for (let gx = 0; gx < MAP_WIDTH; gx += step) {
        const vis = fogGrid[gy * MAP_WIDTH + gx];
        if (vis === 2) continue;
        const p0 = worldToScreen(gx, gy, cam, viewW, viewH);
        const p1 = worldToScreen(gx + step, gy, cam, viewW, viewH);
        const p2 = worldToScreen(gx + step, gy + step, cam, viewW, viewH);
        const p3 = worldToScreen(gx, gy + step, cam, viewW, viewH);
        if (p0.sx < -80 || p0.sx > viewW + 80 || p0.sy < -80 || p0.sy > viewH + 80) continue;

        ctx.beginPath();
        ctx.moveTo(p0.sx, p0.sy);
        ctx.lineTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
        ctx.lineTo(p3.sx, p3.sy);
        ctx.closePath();
        ctx.fillStyle = vis === 0 ? 'rgba(15, 22, 30, 0.54)' : 'rgba(18, 26, 36, 0.24)';
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

export function renderMinimap(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  cam: CameraState,
  mainViewW: number,
  mainViewH: number
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const sx = w / MAP_WIDTH;
  const sy = h / MAP_HEIGHT;
  const spectatorAll = state.config.mode === 'ai_vs_ai' || !state.config.fogEnabled;
  const fogGrid = state.fog.player;

  ctx.fillStyle = '#1b2631';
  ctx.fillRect(0, 0, w, h);

  // Terrain & Fog
  for (let gy = 0; gy < MAP_HEIGHT; gy++) {
    for (let gx = 0; gx < MAP_WIDTH; gx++) {
      const i = gy * MAP_WIDTH + gx;
      const t = state.map.terrain[i];
      if (t === 'forest') ctx.fillStyle = '#2d5c39';
      else if (t === 'rock') ctx.fillStyle = '#756858';
      else if (t === 'swamp') ctx.fillStyle = '#405b4d';
      else ctx.fillStyle = '#263442';
      ctx.fillRect(gx * sx, gy * sy, Math.ceil(sx), Math.ceil(sy));

      if (!spectatorAll) {
        const vis = fogGrid[i];
        if (vis === 0) {
          ctx.fillStyle = 'rgba(8, 12, 18, 0.58)';
          ctx.fillRect(gx * sx, gy * sy, Math.ceil(sx), Math.ceil(sy));
        } else if (vis === 1) {
          ctx.fillStyle = 'rgba(10, 15, 22, 0.25)';
          ctx.fillRect(gx * sx, gy * sy, Math.ceil(sx), Math.ceil(sy));
        }
      }
    }
  }

  // Resources
  for (const r of state.resources) {
    if (r.amount <= 0) continue;
    ctx.fillStyle = r.kind === 'crystal' ? '#6af2ff' : '#d6b254';
    ctx.fillRect(r.x * sx - 2, r.y * sy - 2, 4, 4);
  }

  // Buildings
  for (const b of state.buildings) {
    if (b.hp <= 0) continue;
    ctx.fillStyle = b.faction === 'player' ? '#3be5f5' : '#ff772b';
    const sz = b.type === 'hq' ? 7 : 5;
    ctx.fillRect(b.x * sx - sz / 2, b.y * sy - sz / 2, sz, sz);
  }

  // Units & Harvesters
  for (const hr of state.harvesters) {
    if (hr.hp <= 0) continue;
    if (hr.faction === 'enemy' && !spectatorAll && !isPointVisibleToFaction(state, 'player', hr.x, hr.y)) {
      continue;
    }
    ctx.fillStyle = hr.faction === 'player' ? '#7cf6ff' : '#ffa463';
    ctx.fillRect(hr.x * sx - 1.5, hr.y * sy - 1.5, 3, 3);
  }
  for (const u of state.units) {
    if (u.hp <= 0) continue;
    if (u.faction === 'enemy' && !spectatorAll && !isPointVisibleToFaction(state, 'player', u.x, u.y)) {
      continue;
    }
    ctx.fillStyle = u.faction === 'player' ? '#2de3f7' : '#ff6820';
    ctx.fillRect(u.x * sx - 2, u.y * sy - 2, 4, 4);
  }

  // Camera viewport polygon
  const corners = [
    screenToWorld(0, 0, cam, mainViewW, mainViewH),
    screenToWorld(mainViewW, 0, cam, mainViewW, mainViewH),
    screenToWorld(mainViewW, mainViewH, cam, mainViewW, mainViewH),
    screenToWorld(0, mainViewH, cam, mainViewW, mainViewH),
  ];
  ctx.strokeStyle = 'rgba(130, 240, 255, 0.85)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(corners[0].wx * sx, corners[0].wy * sy);
  for (let i = 1; i < corners.length; i++) {
    ctx.lineTo(corners[i].wx * sx, corners[i].wy * sy);
  }
  ctx.closePath();
  ctx.stroke();
}

export function renderBlueprintPreview(
  ctx: CanvasRenderingContext2D,
  bp: RobotBlueprint,
  timeSec: number,
  isPendingProposal: boolean
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Subtle industrial hangar pedestal
  const grad = ctx.createRadialGradient(w * 0.48, h * 0.62, 6, w * 0.48, h * 0.62, w * 0.48);
  grad.addColorStop(0, isPendingProposal ? 'rgba(92, 225, 230, 0.25)' : 'rgba(58, 92, 114, 0.22)');
  grad.addColorStop(1, 'rgba(20, 28, 36, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.beginPath();
  ctx.ellipse(w * 0.47, h * 0.73, w * 0.36, h * 0.16, 0, 0, Math.PI * 2);
  ctx.strokeStyle = isPendingProposal ? '#5ce1e6' : '#35495c';
  ctx.lineWidth = 2;
  ctx.stroke();

  const facing = -0.36;
  const turretSweep = facing + Math.sin(timeSec * 1.1) * 0.12;
  drawRobotModel(ctx, bp, 'player', w * 0.45, h * 0.72, facing, turretSweep, 68, timeSec);
}
