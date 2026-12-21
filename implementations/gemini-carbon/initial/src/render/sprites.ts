import type {
  BuildingEntity,
  FactionId,
  HarvesterEntity,
  RobotBlueprint,
} from '../engine/types.ts';

interface FactionPalette {
  main: string;
  dark: string;
  light: string;
  cream: string;
  accent: string;
  glow: string;
  outline: string;
}

export const PALETTES: Record<FactionId, FactionPalette> = {
  player: {
    main: '#1ba3b5',
    dark: '#106778',
    light: '#5ce1e6',
    cream: '#ebe4d4',
    accent: '#f5a623',
    glow: '#6ff7ff',
    outline: '#182028',
  },
  enemy: {
    main: '#e56822',
    dark: '#9e3e0c',
    light: '#ff9652',
    cream: '#dfd5c7',
    accent: '#f2b129',
    glow: '#ff5238',
    outline: '#1c1817',
  },
};

export function drawIsoBox(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  height: number,
  topColor: string,
  leftColor: string,
  rightColor: string,
  outline = '#182028',
  lineWidth = 2
): void {
  const topY = cy - height;

  // Left face
  ctx.beginPath();
  ctx.moveTo(cx - rx, topY);
  ctx.lineTo(cx, topY + ry);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
  ctx.fillStyle = leftColor;
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  // Right face
  ctx.beginPath();
  ctx.moveTo(cx, topY + ry);
  ctx.lineTo(cx + rx, topY);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.closePath();
  ctx.fillStyle = rightColor;
  ctx.fill();
  ctx.stroke();

  // Top face
  ctx.beginPath();
  ctx.moveTo(cx, topY - ry);
  ctx.lineTo(cx + rx, topY);
  ctx.lineTo(cx, topY + ry);
  ctx.lineTo(cx - rx, topY);
  ctx.closePath();
  ctx.fillStyle = topColor;
  ctx.fill();
  ctx.stroke();
}

export function drawRobotModel(
  ctx: CanvasRenderingContext2D,
  bp: RobotBlueprint,
  faction: FactionId,
  sx: number,
  sy: number,
  facing: number,
  turretAngle: number,
  scale: number,
  timeSec: number,
  opts?: { overheated?: boolean; deploying?: boolean }
): void {
  const pal = PALETTES[faction];
  ctx.save();
  ctx.translate(sx, sy);

  const s = scale;
  const lw = Math.max(1.3, 1.8 * (s / 18));
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Ground shadow
  const shadowRx = bp.chassis === 'heavy' ? 1.05 * s : bp.chassis === 'medium' ? 0.85 * s : 0.68 * s;
  ctx.beginPath();
  ctx.ellipse(0, 0.14 * s, shadowRx, shadowRx * 0.52, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(26, 20, 14, 0.28)';
  ctx.fill();

  const cosF = Math.cos(facing);
  const sinF = Math.sin(facing) * 0.58;

  // 1. CHASSIS / LOCOMOTION
  if (bp.chassis === 'heavy') {
    // Chunky armored caterpillar tracks matching mockup.png tanks!
    for (const side of [-1, 1]) {
      const ox = -sinF * side * 0.48 * s;
      const oy = cosF * side * 0.34 * s;
      drawIsoBox(
        ctx,
        ox,
        oy + 0.08 * s,
        0.78 * s,
        0.34 * s,
        0.34 * s,
        '#4c5561',
        '#343b44',
        '#252a31',
        pal.outline,
        lw
      );
      // Track tread ticks & roadwheels
      ctx.fillStyle = '#758191';
      for (let w = -1; w <= 1; w++) {
        ctx.beginPath();
        ctx.arc(ox + w * 0.28 * s, oy + 0.02 * s, 0.11 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = lw * 0.7;
        ctx.stroke();
      }
    }
    // Heavy main hull body
    drawIsoBox(
      ctx,
      0,
      -0.08 * s,
      0.82 * s,
      0.46 * s,
      0.46 * s,
      pal.main,
      pal.cream,
      pal.dark,
      pal.outline,
      lw
    );
    // Hazard yellow trim stripe
    ctx.fillStyle = pal.accent;
    ctx.fillRect(-0.34 * s, -0.26 * s, 0.68 * s, 0.11 * s);
  } else if (bp.chassis === 'medium') {
    // 6-wheel rugged combat frame
    for (const side of [-1, 1]) {
      for (const w of [-0.42, 0, 0.42]) {
        const wx = cosF * w * s - sinF * side * 0.44 * s;
        const wy = sinF * w * s + cosF * side * 0.28 * s;
        ctx.beginPath();
        ctx.ellipse(wx, wy + 0.04 * s, 0.19 * s, 0.15 * s, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#2d343d';
        ctx.fill();
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = lw * 0.85;
        ctx.stroke();
      }
    }
    drawIsoBox(
      ctx,
      0,
      -0.08 * s,
      0.64 * s,
      0.38 * s,
      0.40 * s,
      pal.main,
      pal.cream,
      pal.dark,
      pal.outline,
      lw
    );
  } else {
    // Light agile 4-wheeled scout buggy with cute visor face
    for (const side of [-1, 1]) {
      for (const w of [-0.34, 0.34]) {
        const wx = cosF * w * s - sinF * side * 0.38 * s;
        const wy = sinF * w * s + cosF * side * 0.24 * s;
        ctx.beginPath();
        ctx.arc(wx, wy + 0.04 * s, 0.17 * s, 0, Math.PI * 2);
        ctx.fillStyle = '#2a3038';
        ctx.fill();
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = lw * 0.8;
        ctx.stroke();
      }
    }
    drawIsoBox(
      ctx,
      0,
      -0.08 * s,
      0.48 * s,
      0.30 * s,
      0.34 * s,
      pal.main,
      pal.cream,
      pal.dark,
      pal.outline,
      lw
    );
  }

  // 2. VISIBLE ARMOR UPGRADES
  const hullScale = bp.chassis === 'heavy' ? 1.0 : bp.chassis === 'medium' ? 0.82 : 0.66;
  if (bp.armor === 'reinforced_front' || bp.armor === 'heavy_composite' || bp.armor === 'reactive_armor') {
    // Bold frontal glacis shield in direction of facing
    const fx = cosF * 0.56 * s * hullScale;
    const fy = sinF * 0.56 * s * hullScale - 0.22 * s;
    ctx.beginPath();
    ctx.ellipse(fx, fy, 0.34 * s * hullScale, 0.22 * s * hullScale, facing * 0.4, 0, Math.PI * 2);
    ctx.fillStyle = bp.armor === 'reactive_armor' ? pal.accent : pal.cream;
    ctx.fill();
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
  if (bp.armor === 'heavy_composite' || bp.armor === 'reactive_armor') {
    // Thick armored side skirts
    ctx.fillStyle = bp.armor === 'reactive_armor' ? '#3d4c5c' : pal.cream;
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw * 0.85;
    ctx.beginPath();
    ctx.roundRect(-0.55 * s * hullScale, -0.22 * s, 1.1 * s * hullScale, 0.19 * s, 3);
    ctx.fill();
    ctx.stroke();
    if (bp.armor === 'reactive_armor') {
      // ERA reactive armor tiles
      ctx.fillStyle = pal.glow;
      for (let t = -2; t <= 2; t++) {
        ctx.fillRect(t * 0.18 * s * hullScale - 0.05 * s, -0.17 * s, 0.1 * s * hullScale, 0.08 * s);
      }
    }
  }

  // 3. DRIVE EXHAUST / TURBO THRUSTERS
  if (bp.drive === 'turbo_drive') {
    const bx = -cosF * 0.58 * s * hullScale;
    const by = -sinF * 0.58 * s * hullScale - 0.28 * s;
    ctx.beginPath();
    ctx.arc(bx, by, 0.16 * s, 0, Math.PI * 2);
    ctx.fillStyle = pal.glow;
    ctx.fill();
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw * 0.7;
    ctx.stroke();
  }

  // 4. TURRET HEAD & EXPRESSIVE VISOR
  const turretY = bp.chassis === 'heavy' ? -0.52 * s : bp.chassis === 'medium' ? -0.46 * s : -0.40 * s;
  const tRx = bp.chassis === 'heavy' ? 0.52 * s : bp.chassis === 'medium' ? 0.42 * s : 0.34 * s;
  drawIsoBox(
    ctx,
    0,
    turretY + 0.16 * s,
    tRx,
    tRx * 0.62,
    tRx * 0.62,
    pal.cream,
    pal.main,
    pal.dark,
    pal.outline,
    lw
  );

  // Cute glowing cartoon visor eyes on light/medium turrets (like mockup.png!)
  const tCos = Math.cos(turretAngle);
  const tSin = Math.sin(turretAngle) * 0.58;
  const visorX = tCos * tRx * 0.48;
  const visorY = turretY - tRx * 0.12 + tSin * tRx * 0.48;
  ctx.beginPath();
  ctx.roundRect(visorX - 0.18 * s, visorY - 0.09 * s, 0.36 * s, 0.18 * s, 4);
  ctx.fillStyle = '#121a22';
  ctx.fill();
  ctx.fillStyle = opts?.overheated ? '#ff3b2f' : pal.glow;
  ctx.beginPath();
  ctx.arc(visorX - 0.07 * s, visorY, 0.045 * s, 0, Math.PI * 2);
  ctx.arc(visorX + 0.07 * s, visorY, 0.045 * s, 0, Math.PI * 2);
  ctx.fill();

  // 5. WEAPON BARREL (visibly distinct per weapon!)
  const barrelOriginX = tCos * tRx * 0.35;
  const barrelOriginY = turretY - tRx * 0.1 + tSin * tRx * 0.35;

  if (bp.weapon === 'long_cannon' || bp.weapon === 'railgun') {
    const len = bp.weapon === 'railgun' ? 1.25 * s : 1.15 * s;
    const endX = barrelOriginX + tCos * len;
    const endY = barrelOriginY + tSin * len;
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = 0.28 * s;
    ctx.beginPath();
    ctx.moveTo(barrelOriginX, barrelOriginY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    ctx.strokeStyle = bp.weapon === 'railgun' ? pal.light : '#b9c4cf';
    ctx.lineWidth = 0.17 * s;
    ctx.beginPath();
    ctx.moveTo(barrelOriginX, barrelOriginY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    // Muzzle brake
    ctx.beginPath();
    ctx.arc(endX, endY, 0.14 * s, 0, Math.PI * 2);
    ctx.fillStyle = bp.weapon === 'railgun' ? pal.glow : '#5d6875';
    ctx.fill();
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw * 0.8;
    ctx.stroke();
  } else if (bp.weapon === 'autocannon') {
    // Twin rapid barrels
    const perpX = -tSin * 0.12 * s;
    const perpY = tCos * 0.08 * s;
    for (const side of [-1, 1]) {
      const sx0 = barrelOriginX + perpX * side;
      const sy0 = barrelOriginY + perpY * side;
      const ex = sx0 + tCos * 0.68 * s;
      const ey = sy0 + tSin * 0.68 * s;
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = 0.15 * s;
      ctx.beginPath();
      ctx.moveTo(sx0, sy0);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.strokeStyle = '#9aa7b4';
      ctx.lineWidth = 0.08 * s;
      ctx.stroke();
    }
  } else if (bp.weapon === 'laser_beam' || bp.weapon === 'plasma_cannon') {
    const len = 0.88 * s;
    const ex = barrelOriginX + tCos * len;
    const ey = barrelOriginY + tSin * len;
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = 0.24 * s;
    ctx.beginPath();
    ctx.moveTo(barrelOriginX, barrelOriginY);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.strokeStyle = bp.weapon === 'plasma_cannon' ? '#c56bff' : pal.glow;
    ctx.lineWidth = 0.12 * s;
    ctx.stroke();
  } else if (bp.weapon === 'artillery') {
    // Elevated angled siege mortar tube!
    const ex = barrelOriginX + tCos * 0.72 * s;
    const ey = barrelOriginY + tSin * 0.72 * s - 0.55 * s;
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = 0.34 * s;
    ctx.beginPath();
    ctx.moveTo(barrelOriginX, barrelOriginY);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 0.21 * s;
    ctx.stroke();
  } else {
    // Close pulse blaster
    const ex = barrelOriginX + tCos * 0.62 * s;
    const ey = barrelOriginY + tSin * 0.62 * s;
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = 0.26 * s;
    ctx.beginPath();
    ctx.moveTo(barrelOriginX, barrelOriginY);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 0.15 * s;
    ctx.stroke();
  }

  // 6. AUXILIARY MODULES
  if (bp.module === 'radar_module') {
    const spin = Math.sin(timeSec * 4) * 0.18 * s;
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw * 0.8;
    ctx.beginPath();
    ctx.moveTo(0, turretY - tRx * 0.5);
    ctx.lineTo(0, turretY - tRx * 0.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, turretY - tRx * 1.0, Math.abs(0.22 * s + spin * 0.3), 0.13 * s, -0.3, 0, Math.PI * 2);
    ctx.fillStyle = pal.light;
    ctx.fill();
    ctx.stroke();
  } else if (bp.module === 'heatsink') {
    ctx.fillStyle = '#8be8ff';
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw * 0.7;
    for (const k of [-0.14, 0, 0.14]) {
      ctx.fillRect(k * s - 0.04 * s, turretY - tRx * 0.78, 0.08 * s, 0.22 * s);
      ctx.strokeRect(k * s - 0.04 * s, turretY - tRx * 0.78, 0.08 * s, 0.22 * s);
    }
  } else if (bp.module === 'repair_nanites') {
    // Medical '+' emblem like the cute medic bot in mockup.png!
    ctx.fillStyle = '#47f096';
    ctx.fillRect(-0.12 * s, turretY - tRx * 0.7, 0.24 * s, 0.08 * s);
    ctx.fillRect(-0.04 * s, turretY - tRx * 0.78, 0.08 * s, 0.24 * s);
  } else if (bp.module === 'power_cell') {
    ctx.beginPath();
    ctx.arc(0, turretY - tRx * 0.62, 0.14 * s, 0, Math.PI * 2);
    ctx.fillStyle = '#ffe14d';
    ctx.fill();
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw * 0.7;
    ctx.stroke();
  }

  ctx.restore();
}

export function drawHarvester(
  ctx: CanvasRenderingContext2D,
  h: HarvesterEntity,
  sx: number,
  sy: number,
  scale: number
): void {
  const pal = PALETTES[h.faction];
  const s = scale;
  const lw = Math.max(1.2, 1.6 * (s / 18));
  ctx.save();
  ctx.translate(sx, sy);

  // Shadow
  ctx.beginPath();
  ctx.ellipse(0, 0.1 * s, 0.56 * s, 0.28 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20,16,10,0.25)';
  ctx.fill();

  // Cute boxy industrial worker cart
  drawIsoBox(
    ctx,
    0,
    -0.04 * s,
    0.46 * s,
    0.28 * s,
    0.34 * s,
    pal.accent,
    pal.cream,
    pal.dark,
    pal.outline,
    lw
  );

  // Cute robot head with glowing screen eyes (like the workers at bottom-left of mockup.png!)
  drawIsoBox(
    ctx,
    -0.08 * s,
    -0.36 * s,
    0.26 * s,
    0.18 * s,
    0.22 * s,
    pal.main,
    pal.cream,
    pal.dark,
    pal.outline,
    lw * 0.85
  );
  ctx.fillStyle = '#121a22';
  ctx.fillRect(-0.18 * s, -0.52 * s, 0.22 * s, 0.12 * s);
  ctx.fillStyle = pal.glow;
  ctx.fillRect(-0.14 * s, -0.48 * s, 0.05 * s, 0.05 * s);
  ctx.fillRect(-0.05 * s, -0.48 * s, 0.05 * s, 0.05 * s);

  // Cargo crate if carrying metal or crystals
  if (h.carryAmount > 3) {
    ctx.beginPath();
    ctx.arc(0.18 * s, -0.34 * s, 0.17 * s, 0, Math.PI * 2);
    ctx.fillStyle = h.carryKind === 'crystal' ? '#86ecff' : '#9aa5b1';
    ctx.fill();
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw * 0.75;
    ctx.stroke();
  }

  ctx.restore();
}

export function drawBuilding(
  ctx: CanvasRenderingContext2D,
  b: BuildingEntity,
  sx: number,
  sy: number,
  scale: number,
  timeSec: number
): void {
  const pal = PALETTES[b.faction];
  const s = scale;
  const lw = Math.max(1.5, 2.1 * (s / 18));

  ctx.save();
  ctx.translate(sx, sy);

  // Ground pad shadow
  const rx = b.radius * 0.88 * s;
  const ry = rx * 0.56;
  ctx.beginPath();
  ctx.ellipse(0, 0.12 * s, rx * 1.08, ry * 1.08, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(28, 22, 14, 0.26)';
  ctx.fill();

  if (b.isScaffold) {
    // Wireframe construction scaffold ("Каркас") rising with buildProgress!
    const pct = Math.max(0.1, b.buildProgress / Math.max(1, b.buildTimeSec));
    const h = 1.2 * s * pct;
    drawIsoBox(
      ctx,
      0,
      0,
      rx * 0.85,
      ry * 0.85,
      0.16 * s,
      '#6d7884',
      '#515b66',
      '#3c444d',
      pal.outline,
      lw * 0.85
    );
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = lw;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(-rx * 0.65, -h - ry * 0.4, rx * 1.3, h + ry * 0.4);
    ctx.setLineDash([]);

    // Progress badge
    ctx.fillStyle = '#16212c';
    ctx.fillRect(-26, -h - 26, 52, 14);
    ctx.fillStyle = pal.light;
    ctx.fillRect(-24, -h - 24, Math.round(48 * pct), 10);
    ctx.restore();
    return;
  }

  if (b.type === 'hq') {
    // Grand multi-tier Command Center matching mockup.png!
    drawIsoBox(ctx, 0, 0, rx, ry, 1.15 * s, pal.main, pal.cream, pal.dark, pal.outline, lw);
    drawIsoBox(
      ctx,
      0,
      -1.1 * s,
      rx * 0.62,
      ry * 0.62,
      0.68 * s,
      pal.cream,
      pal.main,
      pal.dark,
      pal.outline,
      lw
    );
    // Side silo towers
    drawIsoBox(
      ctx,
      -rx * 0.72,
      0.1 * s,
      rx * 0.28,
      ry * 0.28,
      1.3 * s,
      pal.main,
      pal.cream,
      pal.dark,
      pal.outline,
      lw * 0.85
    );
    // Glowing amber bay door
    ctx.fillStyle = '#ffb62e';
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw * 0.8;
    ctx.fillRect(-0.45 * s, -0.52 * s, 0.9 * s, 0.45 * s);
    ctx.strokeRect(-0.45 * s, -0.52 * s, 0.9 * s, 0.45 * s);

    // Roof radar dish + tall vertical faction banner flag
    ctx.beginPath();
    ctx.arc(-0.35 * s, -2.15 * s, 0.36 * s, Math.PI * 0.8, Math.PI * 1.9);
    ctx.fillStyle = '#d7dfe6';
    ctx.fill();
    ctx.stroke();

    const flagX = rx * 0.55;
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(flagX, -1.2 * s);
    ctx.lineTo(flagX, -2.7 * s);
    ctx.stroke();
    ctx.fillStyle = pal.main;
    ctx.beginPath();
    ctx.moveTo(flagX, -2.65 * s);
    ctx.lineTo(flagX + 0.58 * s, -2.5 * s);
    ctx.lineTo(flagX + 0.58 * s, -1.75 * s);
    ctx.lineTo(flagX + 0.29 * s, -1.95 * s);
    ctx.lineTo(flagX, -1.75 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (b.type === 'power_plant') {
    // Power Generator with glowing coils & lightning bolt '⚡' badge like mockup.png!
    drawIsoBox(ctx, 0, 0, rx, ry, 0.95 * s, pal.cream, '#8d9aa6', '#56626e', pal.outline, lw);
    // Glowing plasma reactor cylinder on top
    drawIsoBox(
      ctx,
      0,
      -0.92 * s,
      rx * 0.45,
      ry * 0.45,
      0.62 * s,
      pal.main,
      pal.glow,
      pal.dark,
      pal.outline,
      lw * 0.85
    );
    // Lightning bolt badge
    ctx.fillStyle = '#1d2731';
    ctx.fillRect(-0.32 * s, -0.58 * s, 0.64 * s, 0.52 * s);
    ctx.fillStyle = '#ffcc29';
    ctx.beginPath();
    ctx.moveTo(0.06 * s, -0.54 * s);
    ctx.lineTo(-0.14 * s, -0.3 * s);
    ctx.lineTo(0.02 * s, -0.3 * s);
    ctx.lineTo(-0.08 * s, -0.1 * s);
    ctx.lineTo(0.16 * s, -0.35 * s);
    ctx.lineTo(0.01 * s, -0.35 * s);
    ctx.closePath();
    ctx.fill();
  } else if (b.type === 'factory') {
    // Wide Robot Factory with glowing assembly doorway, yellow crane & conveyor ramp!
    drawIsoBox(ctx, 0, 0, rx, ry, 1.08 * s, pal.main, pal.cream, pal.dark, pal.outline, lw);
    // Conveyor rollout ramp
    const dir = b.faction === 'player' ? 1 : -1;
    ctx.fillStyle = '#49535e';
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw * 0.85;
    ctx.beginPath();
    ctx.moveTo(dir * 0.3 * s, 0.1 * s);
    ctx.lineTo(dir * 1.65 * s, 0.62 * s);
    ctx.lineTo(dir * 1.95 * s, 0.32 * s);
    ctx.lineTo(dir * 0.65 * s, -0.2 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Glowing assembly bay interior
    ctx.fillStyle = '#ffae2b';
    ctx.fillRect(dir > 0 ? 0.05 * s : -0.75 * s, -0.68 * s, 0.7 * s, 0.62 * s);
    ctx.strokeRect(dir > 0 ? 0.05 * s : -0.75 * s, -0.68 * s, 0.7 * s, 0.62 * s);

    // Overhead yellow gantry arch
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 0.18 * s;
    ctx.beginPath();
    ctx.moveTo(dir * 1.15 * s, 0.15 * s);
    ctx.lineTo(dir * 1.15 * s, -0.95 * s);
    ctx.lineTo(dir * 0.45 * s, -1.15 * s);
    ctx.stroke();
  } else if (b.type === 'turret' || b.type === 'artillery_turret') {
    drawIsoBox(ctx, 0, 0, rx, ry, 0.55 * s, '#63707d', pal.cream, '#3f4852', pal.outline, lw);
    drawIsoBox(
      ctx,
      0,
      -0.52 * s,
      rx * 0.65,
      ry * 0.65,
      0.45 * s,
      pal.main,
      pal.cream,
      pal.dark,
      pal.outline,
      lw * 0.85
    );
    const dir = b.faction === 'player' ? 1 : -1;
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = b.type === 'artillery_turret' ? 0.3 * s : 0.2 * s;
    ctx.beginPath();
    ctx.moveTo(0, -0.82 * s);
    ctx.lineTo(
      dir * 0.95 * s,
      b.type === 'artillery_turret' ? -1.45 * s : -0.95 * s
    );
    ctx.stroke();
  } else if (b.type === 'repair_dock') {
    drawIsoBox(ctx, 0, 0, rx, ry, 0.42 * s, pal.cream, pal.main, pal.dark, pal.outline, lw);
    // Bold green '+' cross on repair pad
    ctx.fillStyle = '#38e889';
    ctx.fillRect(-0.36 * s, -0.54 * s, 0.72 * s, 0.18 * s);
    ctx.fillRect(-0.09 * s, -0.8 * s, 0.18 * s, 0.7 * s);
  } else if (b.type === 'radar_tower') {
    drawIsoBox(ctx, 0, 0, rx * 0.8, ry * 0.8, 1.25 * s, pal.main, pal.cream, pal.dark, pal.outline, lw);
    const sweep = Math.cos(timeSec * 2.5) * 0.45 * s;
    ctx.beginPath();
    ctx.ellipse(0, -1.55 * s, Math.max(0.2 * s, Math.abs(sweep) + 0.3 * s), 0.28 * s, -0.25, 0, Math.PI * 2);
    ctx.fillStyle = pal.light;
    ctx.fill();
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw * 0.85;
    ctx.stroke();
  } else if (b.type === 'laboratory') {
    drawIsoBox(ctx, 0, 0, rx, ry, 0.85 * s, pal.cream, pal.main, pal.dark, pal.outline, lw);
    ctx.beginPath();
    ctx.arc(0, -1.05 * s, 0.56 * s, Math.PI, 0);
    ctx.fillStyle = pal.glow;
    ctx.fill();
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = lw;
    ctx.stroke();
  } else {
    // Forward drop-off depot
    drawIsoBox(ctx, 0, 0, rx, ry, 0.65 * s, pal.accent, pal.cream, pal.dark, pal.outline, lw);
  }

  ctx.restore();
}
