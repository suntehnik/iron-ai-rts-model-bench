import type { Building, CombatRobot, Faction, ResourceNode, RobotBlueprint, WorkerUnit } from '../types/game.ts';

export const INK = '#16202a';

export interface FactionPalette {
  primary: string;
  primaryDark: string;
  primaryLight: string;
  trim: string;
  trimDark: string;
  glow: string;
  accent: string;
}

export const PALETTES: Record<Faction, FactionPalette> = {
  player: {
    primary: '#19a9a7',
    primaryDark: '#0f7377',
    primaryLight: '#49d6cf',
    trim: '#e6eff2',
    trimDark: '#9fb4be',
    glow: '#4ae8ff',
    accent: '#f5b82e',
  },
  enemy: {
    primary: '#eb621d',
    primaryDark: '#aa3c0e',
    primaryLight: '#ff8a45',
    trim: '#4e5660',
    trimDark: '#2f353d',
    glow: '#ff5d2a',
    accent: '#ffbe33',
  },
};

function drawIsoBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  d: number,
  h: number,
  topCol: string,
  leftCol: string,
  rightCol: string,
  lineWidth = 2,
): void {
  const hw = w * 0.5;
  const hd = d * 0.5;

  // Left face
  ctx.beginPath();
  ctx.moveTo(x - hw, y - h);
  ctx.lineTo(x, y + hd - h);
  ctx.lineTo(x, y + hd);
  ctx.lineTo(x - hw, y);
  ctx.closePath();
  ctx.fillStyle = leftCol;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Right face
  ctx.beginPath();
  ctx.moveTo(x + hw, y - h);
  ctx.lineTo(x, y + hd - h);
  ctx.lineTo(x, y + hd);
  ctx.lineTo(x + hw, y);
  ctx.closePath();
  ctx.fillStyle = rightCol;
  ctx.fill();
  ctx.stroke();

  // Top face
  ctx.beginPath();
  ctx.moveTo(x, y - hd - h);
  ctx.lineTo(x + hw, y - h);
  ctx.lineTo(x, y + hd - h);
  ctx.lineTo(x - hw, y - h);
  ctx.closePath();
  ctx.fillStyle = topCol;
  ctx.fill();
  ctx.stroke();
}

export function drawShadow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  alpha = 0.22,
): void {
  ctx.save();
  ctx.fillStyle = `rgba(42, 32, 22, ${alpha})`;
  ctx.beginPath();
  ctx.ellipse(x + rx * 0.08, y + ry * 0.14, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawBuildingSprite(
  ctx: CanvasRenderingContext2D,
  b: Building,
  sx: number,
  sy: number,
  scale: number,
  time: number,
): void {
  const pal = PALETTES[b.faction];
  const s = scale;
  const lw = Math.max(1.2, 2.2 * s);

  ctx.save();
  ctx.translate(sx, sy);

  // Under construction wireframe / scaffolding
  if (!b.constructed) {
    const r = b.radius * 19 * s;
    drawShadow(ctx, 0, 2 * s, r * 1.15, r * 0.65, 0.15);
    ctx.strokeStyle = '#f5b82e';
    ctx.lineWidth = Math.max(1.5, 2 * s);
    ctx.setLineDash([6 * s, 4 * s]);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.1, r * 0.62, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    const h = Math.max(8, b.buildProgress * 36) * s;
    drawIsoBox(ctx, 0, 4 * s, r * 1.5, r * 0.85, h, '#6f8599', '#4a5d6e', '#384856', lw);

    // Scaffolding poles
    ctx.strokeStyle = '#f5b82e';
    ctx.lineWidth = Math.max(1.4, 2 * s);
    ctx.beginPath();
    ctx.moveTo(-r * 0.72, 4 * s);
    ctx.lineTo(-r * 0.72, -32 * s);
    ctx.moveTo(r * 0.72, 4 * s);
    ctx.lineTo(r * 0.72, -32 * s);
    ctx.moveTo(-r * 0.72, -24 * s);
    ctx.lineTo(r * 0.72, -24 * s);
    ctx.stroke();

    // Progress bar above frame
    drawMiniBar(ctx, 0, -40 * s, 44 * s, 6 * s, b.buildProgress, '#f5c23b');
    ctx.restore();
    return;
  }

  if (b.hitFlash > 0.2) {
    ctx.filter = 'brightness(1.35)';
  }

  switch (b.type) {
    case 'hq': {
      drawShadow(ctx, 0, 6 * s, 66 * s, 38 * s, 0.24);
      // Base foundation
      drawIsoBox(ctx, 0, 12 * s, 114 * s, 64 * s, 26 * s, pal.trim, pal.primary, pal.primaryDark, lw);
      // Side armored towers
      drawIsoBox(ctx, -40 * s, 2 * s, 32 * s, 22 * s, 38 * s, pal.primaryLight, pal.primary, pal.primaryDark, lw);
      drawIsoBox(ctx, 40 * s, 2 * s, 32 * s, 22 * s, 34 * s, pal.primaryLight, pal.primary, pal.primaryDark, lw);
      // Upper command tier
      drawIsoBox(ctx, 0, -10 * s, 70 * s, 40 * s, 26 * s, pal.trim, pal.primaryLight, pal.primary, lw);
      // Glowing front hangar door
      ctx.fillStyle = '#ffcb47';
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(-12 * s, 16 * s);
      ctx.lineTo(12 * s, 24 * s);
      ctx.lineTo(12 * s, 6 * s);
      ctx.lineTo(-12 * s, -2 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Rotating radar dish on top
      const dishAngle = Math.sin(time * 1.4) * 0.5;
      ctx.save();
      ctx.translate(-8 * s, -44 * s);
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw;
      ctx.fillStyle = pal.trim;
      ctx.beginPath();
      ctx.moveTo(0, 8 * s);
      ctx.lineTo(0, -4 * s);
      ctx.stroke();
      ctx.rotate(dishAngle);
      ctx.beginPath();
      ctx.arc(0, -6 * s, 11 * s, Math.PI * 0.85, Math.PI * 2.15);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Faction banner flag on pole (iconic in mockup.png!)
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(1.5, 2.4 * s);
      ctx.beginPath();
      ctx.moveTo(24 * s, -28 * s);
      ctx.lineTo(24 * s, -72 * s);
      ctx.stroke();
      const wave = Math.sin(time * 3.5) * 2.5 * s;
      ctx.fillStyle = pal.primary;
      ctx.beginPath();
      ctx.moveTo(25 * s, -70 * s);
      ctx.lineTo(44 * s, -67 * s + wave);
      ctx.lineTo(44 * s, -48 * s + wave);
      ctx.lineTo(34.5 * s, -53 * s);
      ctx.lineTo(25 * s, -48 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'power_plant': {
      drawShadow(ctx, 0, 5 * s, 40 * s, 24 * s, 0.24);
      drawIsoBox(ctx, 0, 8 * s, 66 * s, 38 * s, 22 * s, pal.trim, pal.primary, pal.primaryDark, lw);
      // Glowing coil tower
      const pulse = 0.78 + Math.sin(time * 5) * 0.22;
      drawIsoBox(ctx, -6 * s, -10 * s, 28 * s, 18 * s, 24 * s, pal.glow, pal.primaryLight, pal.primaryDark, lw);
      ctx.save();
      ctx.globalAlpha = 0.55 * pulse;
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(-6 * s, -34 * s, 14 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Lightning bolt emblem (straight from mockup.png!)
      ctx.fillStyle = '#ffe142';
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(1, 1.5 * s);
      ctx.beginPath();
      ctx.moveTo(14 * s, -2 * s);
      ctx.lineTo(6 * s, 9 * s);
      ctx.lineTo(12 * s, 9 * s);
      ctx.lineTo(9 * s, 19 * s);
      ctx.lineTo(21 * s, 6 * s);
      ctx.lineTo(14 * s, 6 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'factory': {
      drawShadow(ctx, 0, 6 * s, 56 * s, 32 * s, 0.24);
      // Conveyor ramp extending forward
      const dir = b.faction === 'player' ? 1 : -1;
      ctx.fillStyle = '#53606e';
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(dir * 10 * s, 6 * s);
      ctx.lineTo(dir * 52 * s, 20 * s);
      ctx.lineTo(dir * 42 * s, 30 * s);
      ctx.lineTo(dir * 2 * s, 16 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Main hall
      drawIsoBox(ctx, 0, 10 * s, 92 * s, 50 * s, 32 * s, pal.primaryLight, pal.primary, pal.primaryDark, lw);
      drawIsoBox(ctx, -8 * s, -16 * s, 56 * s, 30 * s, 12 * s, pal.trim, pal.trimDark, pal.primaryDark, lw);

      // Glowing yellow assembly bay doorway
      ctx.fillStyle = '#ffbe30';
      ctx.beginPath();
      ctx.moveTo(dir * 6 * s, 12 * s);
      ctx.lineTo(dir * 28 * s, 20 * s);
      ctx.lineTo(dir * 28 * s, -4 * s);
      ctx.lineTo(dir * 6 * s, -12 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Yellow gantry crane arm
      ctx.strokeStyle = '#f5b82e';
      ctx.lineWidth = Math.max(2, 3.2 * s);
      ctx.beginPath();
      ctx.moveTo(dir * 24 * s, -18 * s);
      ctx.lineTo(dir * 44 * s, -12 * s);
      ctx.lineTo(dir * 44 * s, 8 * s);
      ctx.stroke();

      // Production progress bar when assembling
      if (b.produceProgress > 0) {
        drawMiniBar(ctx, 0, -44 * s, 54 * s, 6 * s, b.produceProgress, '#4ae8ff');
      }
      break;
    }

    case 'turret': {
      drawShadow(ctx, 0, 4 * s, 30 * s, 18 * s, 0.24);
      drawIsoBox(ctx, 0, 6 * s, 46 * s, 26 * s, 16 * s, pal.trim, pal.primary, pal.primaryDark, lw);
      // Rotating turret dome & twin barrels
      ctx.save();
      ctx.translate(0, -14 * s);
      ctx.fillStyle = pal.primaryLight;
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(0, 0, 12 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      const bx = Math.cos(b.turretAngle) * 24 * s;
      const by = Math.sin(b.turretAngle) * 14 * s;
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(3, 6 * s);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.strokeStyle = pal.trim;
      ctx.lineWidth = Math.max(1.5, 3 * s);
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'repair_dock': {
      drawShadow(ctx, 0, 5 * s, 40 * s, 24 * s, 0.22);
      drawIsoBox(ctx, 0, 8 * s, 68 * s, 40 * s, 14 * s, '#dbe9ee', pal.primary, pal.primaryDark, lw);
      // Repair arch & glowing green cross
      ctx.strokeStyle = '#3ef29c';
      ctx.lineWidth = Math.max(2, 4 * s);
      ctx.beginPath();
      ctx.moveTo(-18 * s, -6 * s);
      ctx.quadraticCurveTo(0, -34 * s, 18 * s, -6 * s);
      ctx.stroke();
      // Medical cross
      ctx.fillStyle = '#3ef29c';
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(1, 1.5 * s);
      ctx.fillRect(-3 * s, -16 * s, 6 * s, 14 * s);
      ctx.fillRect(-7 * s, -12 * s, 14 * s, 6 * s);
      break;
    }

    case 'radar_tower': {
      drawShadow(ctx, 0, 4 * s, 32 * s, 18 * s, 0.22);
      drawIsoBox(ctx, 0, 6 * s, 46 * s, 26 * s, 18 * s, pal.trim, pal.primary, pal.primaryDark, lw);
      // Tall mast
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(2, 3 * s);
      ctx.beginPath();
      ctx.moveTo(-6 * s, -12 * s);
      ctx.lineTo(0, -48 * s);
      ctx.lineTo(6 * s, -12 * s);
      ctx.stroke();
      // Spinning dish
      const spin = Math.cos(time * 2.8);
      ctx.fillStyle = pal.glow;
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.ellipse(0, -50 * s, Math.max(4, Math.abs(spin) * 16) * s, 10 * s, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'forward_dropoff': {
      drawShadow(ctx, 0, 5 * s, 38 * s, 22 * s, 0.22);
      drawIsoBox(ctx, 0, 8 * s, 64 * s, 36 * s, 16 * s, '#f5b82e', pal.primary, pal.primaryDark, lw);
      drawIsoBox(ctx, 0, -4 * s, 36 * s, 22 * s, 10 * s, '#434d56', '#2e363e', '#232a30', lw);
      break;
    }

    case 'lab': {
      drawShadow(ctx, 0, 5 * s, 46 * s, 26 * s, 0.24);
      drawIsoBox(ctx, 0, 8 * s, 74 * s, 42 * s, 20 * s, pal.trim, pal.primary, pal.primaryDark, lw);
      // Glowing crystal tech dome
      ctx.fillStyle = '#a46bff';
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(0, -16 * s, 18 * s, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#73f7ff';
      ctx.beginPath();
      ctx.arc(0, -24 * s, 6 * s + Math.sin(time * 4) * 1.5 * s, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'artillery_turret': {
      drawShadow(ctx, 0, 5 * s, 36 * s, 22 * s, 0.24);
      drawIsoBox(ctx, 0, 8 * s, 54 * s, 32 * s, 18 * s, pal.trimDark, pal.primary, pal.primaryDark, lw);
      // Elevated heavy mortar barrel
      ctx.save();
      ctx.translate(0, -14 * s);
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(4, 9 * s);
      ctx.lineCap = 'round';
      const dirX = Math.cos(b.turretAngle) * 20 * s;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(dirX, -22 * s);
      ctx.stroke();
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = Math.max(2, 5 * s);
      ctx.stroke();
      ctx.restore();
      break;
    }
  }

  // Health bar when damaged
  if (b.hp < b.maxHp) {
    drawMiniBar(ctx, 0, -b.radius * 18 * s - 16 * s, 54 * s, 6 * s, b.hp / b.maxHp, b.faction === 'player' ? '#3ef29c' : '#ff5e3a');
  }

  ctx.restore();
}

/**
 * Draws a modular cartoon isometric robot whose visual silhouette clearly changes
 * based on chassis, armor, weapon, drive, and module (Section 7 & 8 requirement!).
 */
export function drawRobotModel(
  ctx: CanvasRenderingContext2D,
  bp: RobotBlueprint,
  faction: Faction,
  sx: number,
  sy: number,
  scale: number,
  turretAngle: number,
  walkPhase = 0,
  options?: {
    hpRatio?: number;
    overheated?: boolean;
    hitFlash?: number;
    muzzleFlash?: number;
    deployed?: boolean;
    needsDeploy?: boolean;
    time?: number;
  },
): void {
  const pal = PALETTES[faction];
  const s = scale;
  const lw = Math.max(1.2, 2.2 * s);
  const facingLeft = Math.cos(turretAngle) < 0;
  const dirSign = facingLeft ? -1 : 1;

  ctx.save();
  ctx.translate(sx, sy);

  if (options?.hitFlash && options.hitFlash > 0.25) {
    ctx.filter = 'brightness(1.4)';
  }

  const baseRadius = bp.chassis === 'heavy' ? 24 : bp.chassis === 'medium' ? 18 : 13;
  drawShadow(ctx, 0, 4 * s, baseRadius * 1.15 * s, baseRadius * 0.62 * s, 0.25);

  // Turbo drive exhaust glow behind robot
  if (bp.drive === 'turbo_drive') {
    ctx.fillStyle = '#47f3ff';
    ctx.beginPath();
    ctx.ellipse(-dirSign * baseRadius * 0.9 * s, -4 * s, 7 * s, 4 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // --- 1) CHASSIS ---
  if (bp.chassis === 'heavy') {
    // Heavy Tracked Tank (like mockup.png tanks!)
    // Treads
    ctx.fillStyle = '#323a42';
    ctx.strokeStyle = INK;
    ctx.lineWidth = lw;
    roundRect(ctx, -24 * s, -4 * s, 48 * s, 14 * s, 6 * s);
    ctx.fill();
    ctx.stroke();
    // Road wheels
    ctx.fillStyle = '#758491';
    for (let i = -16; i <= 16; i += 8) {
      ctx.beginPath();
      ctx.arc(i * s, 3 * s, 3.2 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // Tank hull
    drawIsoBox(ctx, 0, -2 * s, 44 * s, 24 * s, 13 * s, pal.primaryLight, pal.primary, pal.primaryDark, lw);
    // Rotating turret
    drawIsoBox(ctx, 0, -14 * s, 26 * s, 16 * s, 11 * s, pal.trim, pal.primaryLight, pal.primary, lw);
  } else if (bp.chassis === 'medium') {
    // Medium Bipedal Walker Mech (like mockup.png walkers!)
    const stride = Math.sin(walkPhase) * 4 * s;
    ctx.fillStyle = pal.trimDark;
    ctx.strokeStyle = INK;
    ctx.lineWidth = lw;
    // Legs
    roundRect(ctx, -10 * s, -4 * s + stride * 0.5, 7 * s, 13 * s, 3 * s);
    ctx.fill();
    ctx.stroke();
    roundRect(ctx, 3 * s, -4 * s - stride * 0.5, 7 * s, 13 * s, 3 * s);
    ctx.fill();
    ctx.stroke();
    // Torso
    drawIsoBox(ctx, 0, -6 * s, 28 * s, 18 * s, 17 * s, pal.primaryLight, pal.primary, pal.primaryDark, lw);
    // Expressive visor head
    ctx.fillStyle = '#141d26';
    roundRect(ctx, dirSign * 1 * s - 8 * s, -22 * s, 16 * s, 7 * s, 3 * s);
    ctx.fill();
    ctx.fillStyle = pal.glow;
    ctx.beginPath();
    ctx.arc(dirSign * 1 * s - 3 * s, -18.5 * s, 2.2 * s, 0, Math.PI * 2);
    ctx.arc(dirSign * 1 * s + 3 * s, -18.5 * s, 2.2 * s, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Light Wheeled Scout Buggy (like mockup.png little wheeled bots!)
    ctx.fillStyle = '#2a323a';
    ctx.strokeStyle = INK;
    ctx.lineWidth = lw;
    for (const wx of [-9, 9]) {
      ctx.beginPath();
      ctx.arc(wx * s, 2 * s, 5.5 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#9aaab5';
      ctx.beginPath();
      ctx.arc(wx * s, 2 * s, 2.2 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2a323a';
    }
    // Cute rounded hull
    ctx.fillStyle = pal.primary;
    roundRect(ctx, -12 * s, -14 * s, 24 * s, 14 * s, 5 * s);
    ctx.fill();
    ctx.stroke();
    // Visor eyes
    ctx.fillStyle = '#141d26';
    roundRect(ctx, dirSign * 2 * s - 6 * s, -11 * s, 12 * s, 6 * s, 2.5 * s);
    ctx.fill();
    ctx.fillStyle = pal.glow;
    ctx.fillRect(dirSign * 2 * s - 4 * s, -9.5 * s, 3 * s, 3 * s);
    ctx.fillRect(dirSign * 2 * s + 1 * s, -9.5 * s, 3 * s, 3 * s);
  }

  // --- 2) ARMOR UPGRADES (Visibly distinct!) ---
  const armorY = bp.chassis === 'heavy' ? -8 * s : bp.chassis === 'medium' ? -13 * s : -7 * s;
  if (bp.armor === 'composite') {
    ctx.fillStyle = pal.trim;
    ctx.strokeStyle = INK;
    ctx.lineWidth = lw * 0.9;
    roundRect(ctx, -baseRadius * 0.72 * s, armorY, baseRadius * 1.44 * s, 6 * s, 2 * s);
    ctx.fill();
    ctx.stroke();
  } else if (bp.armor === 'heavy_frontal') {
    // Massive thick angled frontal glacis shield plate!
    ctx.fillStyle = pal.trim;
    ctx.strokeStyle = INK;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(dirSign * baseRadius * 0.45 * s, armorY - 8 * s);
    ctx.lineTo(dirSign * baseRadius * 1.05 * s, armorY - 2 * s);
    ctx.lineTo(dirSign * baseRadius * 0.95 * s, armorY + 11 * s);
    ctx.lineTo(dirSign * baseRadius * 0.35 * s, armorY + 8 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Yellow hazard trim stripe
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = Math.max(1.5, 2.4 * s);
    ctx.beginPath();
    ctx.moveTo(dirSign * baseRadius * 0.55 * s, armorY - 4 * s);
    ctx.lineTo(dirSign * baseRadius * 0.85 * s, armorY + 7 * s);
    ctx.stroke();
  } else if (bp.armor === 'reactive') {
    // Tier-2 Reactive ERA armor bricks with violet/cyan energy seam
    ctx.fillStyle = '#333b4a';
    ctx.strokeStyle = '#9f6bff';
    ctx.lineWidth = lw;
    for (let k = -1; k <= 1; k++) {
      roundRect(ctx, dirSign * baseRadius * 0.55 * s - 4 * s, armorY + k * 5 * s - 2 * s, 9 * s, 4.5 * s, 1 * s);
      ctx.fill();
      ctx.stroke();
    }
  }

  // --- 3) WEAPON MOUNT (Visibly distinct!) ---
  const mountY = bp.chassis === 'heavy' ? -20 * s : bp.chassis === 'medium' ? -15 * s : -10 * s;
  const aimCos = Math.cos(turretAngle);
  const aimSin = Math.sin(turretAngle) * 0.58;

  ctx.save();
  ctx.translate(0, mountY);
  ctx.lineCap = 'round';

  if (bp.weapon === 'long_cannon') {
    const len = 34 * s;
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(4, 8 * s);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(aimCos * len, aimSin * len);
    ctx.stroke();
    ctx.strokeStyle = '#c8d6de';
    ctx.lineWidth = Math.max(2, 4.5 * s);
    ctx.stroke();
    // Muzzle brake
    ctx.fillStyle = pal.accent;
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1, 1.5 * s);
    ctx.beginPath();
    ctx.arc(aimCos * len, aimSin * len, 3.8 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (bp.weapon === 'mortar') {
    // Angled heavy indirect artillery tube
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(5, 10 * s);
    ctx.beginPath();
    ctx.moveTo(-dirSign * 4 * s, 0);
    ctx.lineTo(dirSign * 14 * s, -18 * s);
    ctx.stroke();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = Math.max(2.5, 5.5 * s);
    ctx.stroke();
  } else if (bp.weapon === 'plasma') {
    const len = 26 * s;
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(4.5, 8.5 * s);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(aimCos * len, aimSin * len);
    ctx.stroke();
    ctx.strokeStyle = '#c46bff';
    ctx.lineWidth = Math.max(2, 4.8 * s);
    ctx.stroke();
  } else if (bp.weapon === 'railgun') {
    const len = 38 * s;
    const px = -aimSin * 2.5 * s;
    const py = aimCos * 2.5 * s;
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(2.5, 4.5 * s);
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(aimCos * len + px, aimSin * len + py);
    ctx.moveTo(-px, -py);
    ctx.lineTo(aimCos * len - px, aimSin * len - py);
    ctx.stroke();
    ctx.strokeStyle = '#73f7ff';
    ctx.lineWidth = Math.max(1.2, 2.2 * s);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(aimCos * len, aimSin * len);
    ctx.stroke();
  } else if (bp.weapon === 'blaster') {
    const len = 18 * s;
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(4, 7.5 * s);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(aimCos * len, aimSin * len);
    ctx.stroke();
    ctx.strokeStyle = pal.glow;
    ctx.lineWidth = Math.max(2, 4 * s);
    ctx.stroke();
  } else {
    // Autocannon
    const len = 21 * s;
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(3, 5.5 * s);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(aimCos * len, aimSin * len);
    ctx.stroke();
    ctx.strokeStyle = '#8fa0ad';
    ctx.lineWidth = Math.max(1.4, 2.8 * s);
    ctx.stroke();
  }

  // Muzzle flash burst
  if (options?.muzzleFlash && options.muzzleFlash > 0.15) {
    const len = bp.weapon === 'long_cannon' || bp.weapon === 'railgun' ? 36 * s : 22 * s;
    ctx.fillStyle = bp.weapon === 'plasma' ? '#df9cff' : pal.glow;
    ctx.beginPath();
    ctx.arc(aimCos * len, aimSin * len, 7 * s * options.muzzleFlash, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // --- 4) MODULE VISUAL ---
  const topY = bp.chassis === 'heavy' ? -30 * s : bp.chassis === 'medium' ? -28 * s : -18 * s;
  if (bp.module === 'radar_pod') {
    const t = options?.time ?? 0;
    ctx.strokeStyle = INK;
    ctx.fillStyle = '#7df9ff';
    ctx.lineWidth = Math.max(1, 1.6 * s);
    ctx.beginPath();
    ctx.moveTo(0, topY + 4 * s);
    ctx.lineTo(0, topY - 4 * s);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, topY - 5 * s, Math.max(2, Math.abs(Math.cos(t * 4)) * 7) * s, 4 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (bp.module === 'cooler') {
    ctx.fillStyle = '#5ee8ff';
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1, 1.5 * s);
    roundRect(ctx, -dirSign * baseRadius * 0.7 * s - 4 * s, topY + 4 * s, 8 * s, 10 * s, 2 * s);
    ctx.fill();
    ctx.stroke();
  } else if (bp.module === 'capacitor') {
    ctx.fillStyle = '#ffd633';
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1, 1.5 * s);
    roundRect(ctx, -dirSign * baseRadius * 0.7 * s - 4 * s, topY + 4 * s, 8 * s, 10 * s, 2 * s);
    ctx.fill();
    ctx.stroke();
  }

  // Overheat indicator
  if (options?.overheated) {
    ctx.fillStyle = 'rgba(255, 92, 26, 0.85)';
    ctx.beginPath();
    ctx.arc(0, topY - 8 * s, 5 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  // Health bar when damaged
  if (typeof options?.hpRatio === 'number' && options.hpRatio < 0.99) {
    drawMiniBar(
      ctx,
      0,
      topY - 12 * s,
      Math.max(22, baseRadius * 1.6) * s,
      4.5 * s,
      options.hpRatio,
      faction === 'player' ? '#3ef29c' : '#ff5e3a',
    );
  }

  ctx.restore();
}

export function drawWorkerSprite(
  ctx: CanvasRenderingContext2D,
  w: WorkerUnit,
  sx: number,
  sy: number,
  scale: number,
): void {
  const pal = PALETTES[w.faction];
  const s = scale;
  const lw = Math.max(1, 1.8 * s);

  ctx.save();
  ctx.translate(sx, sy);
  drawShadow(ctx, 0, 3 * s, 12 * s, 6.5 * s, 0.22);

  // Wheels
  ctx.fillStyle = '#2a323a';
  ctx.strokeStyle = INK;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.arc(-5 * s, 2 * s, 3.6 * s, 0, Math.PI * 2);
  ctx.arc(5 * s, 2 * s, 3.6 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Body (yellow utility trim + faction paint)
  ctx.fillStyle = pal.primary;
  roundRect(ctx, -8 * s, -10 * s, 16 * s, 11 * s, 3 * s);
  ctx.fill();
  ctx.stroke();

  // Visor
  ctx.fillStyle = '#18212b';
  roundRect(ctx, -5 * s, -8 * s, 10 * s, 4.5 * s, 2 * s);
  ctx.fill();
  ctx.fillStyle = pal.glow;
  ctx.fillRect(-3 * s, -6.5 * s, 2 * s, 2 * s);
  ctx.fillRect(1 * s, -6.5 * s, 2 * s, 2 * s);

  // Cargo box on back when carrying ore/crystals!
  if (w.cargoAmount > 0) {
    ctx.fillStyle = w.cargoKind === 'crystal' ? '#66f3ff' : '#9aa8b5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = lw * 0.9;
    roundRect(ctx, -5 * s, -16 * s, 10 * s, 7 * s, 1.5 * s);
    ctx.fill();
    ctx.stroke();
  }

  // Welding spark if building
  if (w.task === 'build') {
    ctx.fillStyle = '#ffe552';
    ctx.beginPath();
    ctx.arc(9 * s, -6 * s, 3.5 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function drawResourceNodeSprite(
  ctx: CanvasRenderingContext2D,
  node: ResourceNode,
  sx: number,
  sy: number,
  scale: number,
  time: number,
): void {
  const s = scale;
  const lw = Math.max(1.2, 2 * s);
  ctx.save();
  ctx.translate(sx, sy);

  if (node.kind === 'crystal') {
    drawShadow(ctx, 0, 4 * s, 24 * s, 14 * s, 0.2);
    const pulse = 0.85 + Math.sin(time * 3 + node.x) * 0.15;
    const shards = [
      { x: -10, y: 2, h: 22, w: 7, col: '#48e6ff' },
      { x: 0, y: 4, h: 30, w: 9, col: '#84f7ff' },
      { x: 11, y: 2, h: 20, w: 7, col: '#9e7aff' },
      { x: -4, y: 8, h: 15, w: 6, col: '#5ad9ff' },
    ];
    for (const sh of shards) {
      ctx.fillStyle = sh.col;
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(sh.x * s, (sh.y - sh.h) * s);
      ctx.lineTo((sh.x + sh.w) * s, sh.y * s);
      ctx.lineTo(sh.x * s, (sh.y + 4) * s);
      ctx.lineTo((sh.x - sh.w) * s, sh.y * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.globalAlpha = 0.35 * pulse;
    ctx.fillStyle = '#6cf4ff';
    ctx.beginPath();
    ctx.arc(0, -10 * s, 18 * s, 0, Math.PI * 2);
    ctx.fill();
  } else if (node.kind === 'wreckage') {
    drawShadow(ctx, 0, 2 * s, 14 * s, 8 * s, 0.2);
    ctx.fillStyle = '#5e6b78';
    ctx.strokeStyle = INK;
    ctx.lineWidth = lw * 0.85;
    ctx.beginPath();
    ctx.moveTo(-10 * s, 2 * s);
    ctx.lineTo(-4 * s, -7 * s);
    ctx.lineTo(8 * s, -4 * s);
    ctx.lineTo(11 * s, 4 * s);
    ctx.lineTo(-2 * s, 7 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f5b82e';
    ctx.fillRect(-3 * s, -3 * s, 5 * s, 3 * s);
  } else {
    // Metal ore pile with yellow industrial frame (matching mockup.png!)
    drawShadow(ctx, 0, 5 * s, 28 * s, 16 * s, 0.22);
    // Yellow crate frame base
    drawIsoBox(ctx, 0, 8 * s, 42 * s, 22 * s, 9 * s, '#f5b82e', '#d9961c', '#a96f10', lw);
    // Chunky grey metal ore rocks piled on top
    const rocks = [
      { x: -9, y: -2, r: 9, c: '#8d9ca8' },
      { x: 6, y: -1, r: 10, c: '#7a8a97' },
      { x: -1, y: -8, r: 11, c: '#a4b3bf' },
    ];
    for (const rk of rocks) {
      ctx.fillStyle = rk.c;
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo((rk.x - rk.r) * s, (rk.y + 3) * s);
      ctx.lineTo((rk.x - rk.r * 0.5) * s, (rk.y - rk.r * 0.8) * s);
      ctx.lineTo((rk.x + rk.r * 0.6) * s, (rk.y - rk.r * 0.65) * s);
      ctx.lineTo((rk.x + rk.r) * s, (rk.y + 2) * s);
      ctx.lineTo(rk.x * s, (rk.y + 6) * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  ctx.restore();
}

export function drawTreeCluster(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  scale: number,
  variant: number,
): void {
  const s = scale;
  const lw = Math.max(1, 1.8 * s);
  ctx.save();
  ctx.translate(sx, sy);

  drawShadow(ctx, 2 * s, 4 * s, 16 * s, 9 * s, 0.2);

  // Trunk
  ctx.fillStyle = '#6c4932';
  ctx.strokeStyle = INK;
  ctx.lineWidth = lw;
  ctx.fillRect(-3.5 * s, -6 * s, 7 * s, 10 * s);
  ctx.strokeRect(-3.5 * s, -6 * s, 7 * s, 10 * s);

  // Stylized Warcraft cartoon pine/canopy layers
  const c1 = variant % 2 === 0 ? '#1f6e52' : '#257c58';
  const c2 = variant % 2 === 0 ? '#2f966a' : '#35a46e';
  const c3 = '#4ec485';

  ctx.fillStyle = c1;
  ctx.beginPath();
  ctx.moveTo(0, -34 * s);
  ctx.lineTo(16 * s, -6 * s);
  ctx.lineTo(-16 * s, -6 * s);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = c2;
  ctx.beginPath();
  ctx.moveTo(0, -42 * s);
  ctx.lineTo(13 * s, -16 * s);
  ctx.lineTo(-13 * s, -16 * s);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = c3;
  ctx.beginPath();
  ctx.moveTo(0, -45 * s);
  ctx.lineTo(7 * s, -28 * s);
  ctx.lineTo(-5 * s, -27 * s);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

export function drawRockFormation(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  scale: number,
  variant: number,
): void {
  const s = scale;
  const lw = Math.max(1.1, 1.9 * s);
  ctx.save();
  ctx.translate(sx, sy);
  drawShadow(ctx, 3 * s, 5 * s, 19 * s, 10 * s, 0.22);

  const h = (17 + (variant % 3) * 5) * s;
  ctx.fillStyle = '#8b8378';
  ctx.strokeStyle = INK;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.moveTo(-16 * s, 4 * s);
  ctx.lineTo(-11 * s, -h * 0.8);
  ctx.lineTo(-1 * s, -h);
  ctx.lineTo(12 * s, -h * 0.65);
  ctx.lineTo(17 * s, 3 * s);
  ctx.lineTo(3 * s, 8 * s);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Light facet highlight
  ctx.fillStyle = '#b4aa9c';
  ctx.beginPath();
  ctx.moveTo(-11 * s, -h * 0.8);
  ctx.lineTo(-1 * s, -h);
  ctx.lineTo(4 * s, -h * 0.35);
  ctx.lineTo(-6 * s, -h * 0.25);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

export function drawMiniBar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  ratio: number,
  color: string,
): void {
  const clamped = Math.max(0, Math.min(1, ratio));
  ctx.fillStyle = 'rgba(14, 21, 29, 0.86)';
  ctx.fillRect(cx - w * 0.5, cy, w, h);
  ctx.fillStyle = color;
  ctx.fillRect(cx - w * 0.5 + 1, cy + 1, Math.max(0, (w - 2) * clamped), Math.max(1, h - 2));
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
