import { sprite } from './art.js';
import { WIDTH, HEIGHT, FOREST, ROCK, SWAMP, lineVisible } from './map.js';

const TEAM = ['#2ee4e9', '#ff833a'];
const TAU = Math.PI * 2;
const random = (index) => {
  const n = Math.sin(index * 127.1 + 773.4) * 43758.5453;
  return n - Math.floor(n);
};
const ellipse = (ctx, x, y, rx, ry, color, angle = 0) => {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fill();
};

function fit(canvas) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (
    canvas.width !== Math.round(w * dpr) ||
    canvas.height !== Math.round(h * dpr)
  ) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

export class Renderer {
  constructor(canvas, mini) {
    this.canvas = canvas;
    this.mini = mini;
    this.focus = null;
    this.terrain = document.createElement('canvas');
    this.fogLayer = document.createElement('canvas');
    this.terrainCache = {};
  }

  projection(w, h) {
    const horizontal = Math.max(w, h * 1.12);
    const shift =
      this.focus === null ? 0 : (50 - this.focus) * horizontal * 0.006;
    return (x, y) => [
      w * 0.5 +
        (x / 100 - 0.5) * horizontal * 0.91 +
        (y / 60 - 0.5) * horizontal * 0.075 +
        shift,
      h * (0.39 + (y / 60) * 0.56 - (x / 100) * 0.245),
    ];
  }

  scenery(ctx, w, h, game, project, scale) {
    const sand = ctx.createLinearGradient(0, 0, w * 0.73, h);
    sand.addColorStop(0, '#ead0a5');
    sand.addColorStop(0.42, '#f3ddba');
    sand.addColorStop(0.73, '#ecd0a4');
    sand.addColorStop(1, '#c69f73');
    ctx.fillStyle = sand;
    ctx.fillRect(0, 0, w, h);
    for (let j = 0; j < 140; j++) {
      const [x, y] = project(
        random(j + 331) * 121 - 10,
        random(j + 611) * 110 - 13,
      );
      const radius = (15 + random(j + 777) * 84) * scale;
      const spot = ctx.createRadialGradient(x, y, 0, x, y, radius);
      spot.addColorStop(0, j % 3 ? '#aa784819' : '#fff6db70');
      spot.addColorStop(1, '#ddba9100');
      ctx.fillStyle = spot;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    for (let j = 0; j < 2450; j++) {
      const x = random(j + 46) * w;
      const y = random(j + 2400) * h;
      ellipse(
        ctx,
        x,
        y,
        (0.4 + random(j + 8873) * 1.65) * scale,
        0.6 * scale,
        j % 4 ? '#9a6b4325' : '#fff9e176',
        -0.21,
      );
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#9b745114';
    for (let col = -20; col <= 120; col += 5) {
      ctx.beginPath();
      ctx.moveTo(...project(col, -25));
      ctx.lineTo(...project(col, 97));
      ctx.stroke();
    }
    for (let row = -25; row <= 100; row += 5) {
      ctx.beginPath();
      ctx.moveTo(...project(-25, row));
      ctx.lineTo(...project(112, row));
      ctx.stroke();
    }
    for (let row = 0; row < HEIGHT; row++) {
      for (let col = 0; col < WIDTH; col++) {
        const kind = game.map.tiles[row * WIDTH + col];
        if (!kind) continue;
        const [x, y] = project(col + 0.5, row + 0.5);
        const index = col + row * WIDTH;
        const color =
          kind === SWAMP
            ? '#7e937568'
            : kind === FOREST
              ? '#53644254'
              : '#6e65505e';
        ellipse(ctx, x, y, 10 * scale, 6 * scale, color, -0.25);
        if (kind === FOREST && random(index) > 0.67)
          this.tree(ctx, x, y, (8 + 8 * random(index + 124)) * scale, index);
        if (kind === ROCK && random(index + 17) > 0.55)
          this.rock(ctx, x, y, (5 + 9 * random(index)) * scale);
        if (kind === SWAMP && random(index + 17) > 0.7)
          ellipse(ctx, x, y, 6 * scale, 1.3 * scale, '#c9d6a063', -0.2);
      }
    }
    const shadow = ctx.createLinearGradient(0, h * 0.72, 0, h);
    shadow.addColorStop(0, '#49362300');
    shadow.addColorStop(1, '#35251b6c');
    ctx.fillStyle = shadow;
    ctx.fillRect(0, h * 0.72, w, h * 0.28);
  }

  tree(ctx, x, y, s, index) {
    ellipse(ctx, x - s * 0.55, y + 1, s * 1.2, s * 0.31, '#3f4e3b55', -0.2);
    ctx.strokeStyle = '#4d4331';
    ctx.lineWidth = s * 0.25;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + s * 0.09, y - s * 1.05);
    ctx.stroke();
    for (let layer = 0; layer < 3; layer++) {
      const py = y - s * (0.46 + layer * 0.42);
      const r = s * (1 - layer * 0.19);
      ctx.beginPath();
      ctx.moveTo(x + s * 0.09, py - r);
      ctx.lineTo(x + r, py + r * 0.26);
      ctx.quadraticCurveTo(x + r * 0.25, py + r * 0.63, x - r, py + r * 0.23);
      ctx.closePath();
      ctx.fillStyle = (
        index % 2
          ? ['#31574a', '#3b6752', '#4d7656']
          : ['#4c6243', '#60764a', '#75885a']
      )[layer];
      ctx.fill();
    }
  }

  rock(ctx, x, y, s, crystal = false) {
    ellipse(ctx, x - s * 0.54, y + 2, s * 1.2, s * 0.36, '#54443755');
    const parts = [
      ['M', -1, 0],
      ['L', -0.7, -0.83],
      ['L', -0.25, -1.32],
      ['L', 0.58, -1.1],
      ['L', 0.99, -0.46],
      ['L', 0.76, 0.13],
      ['L', -0.45, 0.33],
    ];
    ctx.beginPath();
    for (const [type, dx, dy] of parts)
      ctx[type === 'M' ? 'moveTo' : 'lineTo'](x + dx * s, y + dy * s);
    ctx.closePath();
    ctx.fillStyle = crystal ? '#5d4fb8' : '#777568';
    ctx.fill();
    ctx.strokeStyle = crystal ? '#433b7e' : '#565144';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - s * 0.7, y - s * 0.83);
    ctx.lineTo(x - s * 0.25, y - s * 1.32);
    ctx.lineTo(x + s * 0.58, y - s * 1.1);
    ctx.lineTo(x + s * 0.28, y - s * 0.61);
    ctx.lineTo(x - s * 0.45, y - s * 0.39);
    ctx.closePath();
    ctx.fillStyle = crystal ? '#c1cbff' : '#b2ab95';
    ctx.fill();
  }

  fog(ctx, w, h, scale, game, project) {
    if (!game.map.fog || game.spectator) return;
    if (this.fogLayer.width !== w || this.fogLayer.height !== h) {
      this.fogLayer.width = w;
      this.fogLayer.height = h;
    }
    const dark = this.fogLayer.getContext('2d');
    dark.clearRect(0, 0, w, h);
    dark.fillStyle = '#141d2635';
    dark.fillRect(0, 0, w, h);
    dark.globalCompositeOperation = 'destination-out';
    const observers = game.observers(0);
    for (const observer of observers) {
      const [x, y] = project(observer.x, observer.y);
      dark.save();
      dark.beginPath();
      for (let ray = 0; ray < 32; ray++) {
        const angle = (ray / 32) * TAU;
        let length = observer.vision;
        const rayPoint = (advance) => ({
          x: observer.x + Math.cos(angle) * advance,
          y: observer.y + Math.sin(angle) * advance,
        });
        if (!lineVisible(game.map, observer, rayPoint(length))) {
          let low = 0;
          let high = length;
          for (let attempt = 0; attempt < 4; attempt++) {
            const middle = (low + high) / 2;
            if (lineVisible(game.map, observer, rayPoint(middle))) low = middle;
            else high = middle;
          }
          length = low;
        }
        const point = rayPoint(length);
        dark.lineTo(...project(point.x, point.y));
      }
      dark.closePath();
      dark.clip();
      const gradient = dark.createRadialGradient(
        x,
        y,
        20 * scale,
        x,
        y,
        observer.vision * 15 * scale,
      );
      gradient.addColorStop(0, '#fff');
      gradient.addColorStop(0.7, '#fff');
      gradient.addColorStop(1, '#fff3');
      dark.fillStyle = gradient;
      dark.fillRect(0, 0, w, h);
      dark.restore();
    }
    dark.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.fogLayer, 0, 0);
  }

  draw(game) {
    const { ctx, w, h } = fit(this.canvas);
    if (!w || !h) return;
    const project = this.projection(w, h);
    const scale = Math.max(0.54, Math.min(1.42, Math.max(w, h * 1.12) / 1440));
    const previous = this.terrainCache;
    if (
      previous.w !== w ||
      previous.h !== h ||
      previous.map !== game.map ||
      previous.focus !== this.focus
    ) {
      this.terrain.width = w;
      this.terrain.height = h;
      this.scenery(this.terrain.getContext('2d'), w, h, game, project, scale);
      this.terrainCache = { w, h, map: game.map, focus: this.focus };
    }
    ctx.drawImage(this.terrain, 0, 0);
    if (game.map.fog && !game.spectator) {
      if (
        previous !== this.terrainCache ||
        this.fogTick !== Math.floor(game.ticks / 6)
      ) {
        this.fog(ctx, w, h, scale, game, project);
        this.fogTick = Math.floor(game.ticks / 6);
      } else ctx.drawImage(this.fogLayer, 0, 0);
    }
    for (const [i, p] of game.map.sites[0].entries()) {
      if (
        !game.buildings.some(
          (b) => b.hp > 0 && Math.hypot(b.x - p.x, b.y - p.y) < 3.9,
        )
      )
        this.pad(ctx, ...project(p.x, p.y), scale, i + 1);
    }
    this.cables(ctx, game, project, scale);
    this.tracks(ctx, game, project, scale);
    const scenery = [
      ...game.map.deposits.map((deposit, i) => ({
        ...deposit,
        ore: i,
        kind: 'deposit',
      })),
      ...game.wrecks.map((wreck) => ({ ...wreck, kind: 'wreck' })),
      ...game.buildings,
      ...game.workers.filter(
        (worker) =>
          worker.team === 0 || game.spectator || game.detected(0, worker),
      ),
      ...game.units.filter(
        (unit) => unit.team === 0 || game.spectator || game.detected(0, unit),
      ),
    ];
    scenery.sort((a, b) => project(a.x, a.y)[1] - project(b.x, b.y)[1]);
    for (const entity of scenery)
      this.entity(ctx, entity, project, scale, game);
    for (const shot of game.shots)
      this.shot(ctx, shot, project, game.time, scale);
    const miniState = [
      Math.floor(game.ticks / 5),
      this.focus,
      this.mini.clientWidth,
      this.mini.clientHeight,
    ].join('/');
    if (this.miniGame !== game || this.miniState !== miniState) {
      this.miniGame = game;
      this.miniState = miniState;
      this.minimap(game);
    }
  }

  pad(ctx, x, y, scale, index) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale * 0.58);
    ctx.rotate(-0.16);
    ctx.fillStyle = '#26b5b620';
    ctx.fillRect(-18, -17, 36, 34);
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#20656d8f';
    ctx.strokeRect(-18, -17, 36, 34);
    ctx.setLineDash([]);
    ctx.fillStyle = '#25767a';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(index).padStart(2, '0'), 0, 4);
    ctx.restore();
  }

  cables(ctx, game, project, scale) {
    for (const team of [0, 1]) {
      const generator = game.active(team, 'generator')[0];
      if (!generator) continue;
      const [x, y] = project(generator.x, generator.y);
      for (const site of [game.hq(team), ...game.active(team, 'factory')]) {
        if (site.hp <= 0) continue;
        const [endX, endY] = project(site.x, site.y);
        ctx.beginPath();
        ctx.moveTo(x, y - 4 * scale);
        ctx.lineTo(x + (team ? -14 : 14) * scale, y + 2 * scale);
        ctx.lineTo(endX + (team ? 31 : -31) * scale, endY + 2 * scale);
        ctx.lineTo(endX, endY);
        ctx.strokeStyle = '#58432f9a';
        ctx.lineWidth = 6 * scale;
        ctx.stroke();
        ctx.strokeStyle = TEAM[team] + 'b5';
        ctx.lineWidth = 2 * scale;
        ctx.stroke();
      }
    }
  }

  tracks(ctx, game, project, scale) {
    for (const unit of [...game.units, ...game.workers]) {
      if (unit.team !== 0 && !game.spectator && !game.detected(0, unit))
        continue;
      const [x, y] = project(unit.x, unit.y);
      for (let index = 0; index < 6; index++) {
        const opacity = 28 - index * 4;
        const dx = (index * 5 + 14) * (unit.heading ?? 1);
        ellipse(
          ctx,
          x - dx * scale,
          y + (index * 0.85 + 2) * scale,
          (9 - index * 0.45) * scale,
          2 * scale,
          '#785134' + opacity.toString(16).padStart(2, '0'),
          -0.21,
        );
      }
    }
  }

  entity(ctx, entity, project, scale, game) {
    const { kind, team, design } = entity;
    const [x, y] = project(entity.x, entity.y);
    const color = TEAM[team];
    if (kind === 'deposit') {
      ellipse(
        ctx,
        x - 12 * scale,
        y - 5 * scale,
        55 * scale,
        15 * scale,
        '#5e402a45',
        -0.15,
      );
      if (game.map.deposits[entity.ore].kind === 'crystals') {
        for (let i = 0; i < 6; i++)
          this.rock(
            ctx,
            x + (i - 3) * 8 * scale,
            y - random(i) * 14 * scale,
            (8 + i) * scale,
            true,
          );
      } else {
        const key = ['ore0', 'ore1', 'ore2', 'ore0'][entity.ore % 4];
        sprite(ctx, key, x, y + 5 * scale, (entity.ore < 2 ? 124 : 95) * scale);
        if (entity.ore === 0)
          sprite(ctx, 'ore1', x - 40 * scale, y - 13 * scale, 92 * scale);
      }
      return;
    }
    if (kind === 'wreck' || entity.hp <= 0) {
      const rubble = kind === 'wreck' ? 3 : 7;
      for (let i = 0; i < rubble; i++)
        this.rock(
          ctx,
          x + (i - rubble / 2) * 7 * scale,
          y - random(i) * 9 * scale,
          (4 + random(i + 1) * 5) * scale,
        );
      return;
    }
    if (entity.construction) {
      this.pad(ctx, x, y, scale * 1.5, '↟');
      const progress =
        entity.construction.progress / entity.construction.cost.seconds;
      ctx.strokeStyle = '#92551c';
      ctx.lineWidth = 2.5 * scale;
      const size = 27 * scale;
      for (const offset of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + offset * size, y);
        ctx.lineTo(x + offset * size, y - size);
        ctx.lineTo(x - offset * size, y);
        ctx.stroke();
      }
      this.bar(ctx, x, y - size - 5, size * 2, progress, '#dcc169');
      return;
    }
    const profile = team ? 'orange' : 'cyan';
    const flip = team ? entity.heading === 1 : entity.heading === -1;
    let art;
    let width;
    let barrel = false;
    if (kind === 'unit') {
      const gun = design.weapon === 'cannon' || design.weapon === 'rail';
      const tank =
        design.chassis === 'heavy' ||
        ['plated', 'reactive'].includes(design.armor) ||
        (gun && design.armor !== 'light');
      const medium =
        gun || design.chassis === 'medium' || design.armor !== 'light';
      art = profile + (tank ? 'Tank' : medium ? 'Mid' : 'Light');
      barrel = gun && !tank;
      width = tank
        ? design.chassis === 'heavy'
          ? 152
          : 125
        : medium
          ? 87
          : 62;
      if (design.drive === 'turbo') {
        const flicker = 6 + random(game.ticks + entity.id) * 10;
        ellipse(
          ctx,
          x + (entity.heading || 1) * -19 * scale,
          y - 11 * scale,
          flicker * scale,
          4 * scale,
          '#47f6ff95',
        );
      }
    } else if (kind === 'worker') {
      art = 'worker' + team;
      width = team ? 73 : 64;
    } else {
      art =
        (['hq', 'factory', 'generator'].includes(kind) ? kind : 'depot') +
        (['hq', 'factory', 'generator'].includes(kind) ? team : 0);
      width = {
        hq: team ? 306 : 333,
        factory: team ? 230 : 318,
        generator: team ? 130 : 142,
        depot: 121,
        lab: 131,
        dock: 119,
        radar: 95,
        turret: 75,
        artillery: 86,
      }[kind];
    }
    const size = width * scale;
    ellipse(
      ctx,
      x - size * 0.14,
      y - size * 0.065,
      size * 0.5,
      size * 0.13,
      '#51331e60',
      -0.24,
    );
    ellipse(
      ctx,
      x - size * 0.06,
      y - size * 0.07,
      size * 0.39,
      size * 0.11,
      '#3124193d',
      -0.24,
    );
    if (kind === 'unit') {
      ctx.strokeStyle = color + '80';
      ctx.lineWidth = 1.4 * scale;
      ctx.beginPath();
      ctx.ellipse(
        x,
        y - 3 * scale,
        size * 0.36,
        size * 0.1,
        -0.18,
        0.2,
        TAU - 0.6,
      );
      ctx.stroke();
    }
    if (kind === 'turret' || kind === 'artillery') {
      sprite(ctx, profile + 'Tank', x, y, size, team === 0);
    } else sprite(ctx, art, x, y + 2 * scale, size, kind === 'unit' && flip);
    if (barrel) {
      const direction = entity.heading || (team ? -1 : 1);
      sprite(
        ctx,
        'barrel',
        x + direction * size * 0.29,
        y - size * 0.35,
        size * 0.52,
        direction < 0,
      );
    }
    if (kind === 'unit' && design.sensor === 'radar') {
      ellipse(ctx, x, y - size * 0.89, 3 * scale, 2 * scale, '#c6b6ff');
    }
    if (['dock', 'lab', 'radar', 'depot'].includes(kind)) {
      ctx.fillStyle = '#142632';
      ctx.fillRect(x - size * 0.15, y - size * 0.51, size * 0.3, 10 * scale);
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.font = `700 ${9 * scale}px monospace`;
      ctx.fillText(
        { dock: '+', lab: 'Δ', radar: '◉', depot: '▦' }[kind],
        x,
        y - size * 0.51 + 8 * scale,
      );
    }
    if (kind === 'worker' && entity.load) {
      ellipse(
        ctx,
        x + 7 * scale,
        y - 25 * scale,
        3 * scale,
        3 * scale,
        entity.cargo === 'metal' ? '#ffd064' : '#d79aff',
      );
    }
    if (kind === 'hq')
      this.marker(
        ctx,
        x,
        y - size * 0.87,
        team,
        entity.hp / entity.maxHp,
        scale,
      );
    if ((kind === 'unit' || kind === 'worker') && entity.hp < entity.maxHp)
      this.bar(
        ctx,
        x,
        y - size * 0.77,
        26 * scale,
        entity.hp / entity.maxHp,
        color,
      );
    if (kind === 'factory' && game.economy[team].queue.length) {
      const batch =
        game.economy[team].queue[game.active(team, 'factory').indexOf(entity)];
      if (batch)
        this.bar(
          ctx,
          x,
          y - size * 0.58,
          60 * scale,
          batch.elapsed / batch.stats.seconds,
          color,
        );
    }
  }

  bar(ctx, x, y, width, fraction, color) {
    ctx.fillStyle = '#19222ad9';
    ctx.fillRect(x - width / 2 - 1, y - 1, width + 2, 5);
    ctx.fillStyle = color;
    ctx.fillRect(x - width / 2, y, Math.max(0, width * fraction), 3);
  }

  marker(ctx, x, y, team, hp, scale) {
    const w = 65 * scale;
    ctx.fillStyle = '#16262bdf';
    ctx.fillRect(x - w / 2, y - 1, w, 10 * scale);
    ctx.strokeStyle = TEAM[team];
    ctx.lineWidth = 1;
    ctx.strokeRect(x - w / 2, y - 1, w, 10 * scale);
    ctx.fillStyle = TEAM[team];
    ctx.fillRect(x - w / 2 + 3, y + 2, Math.max(0, (w - 6) * hp), 4 * scale);
  }

  shot(ctx, shot, project, time, scale) {
    const [x1, y1] = project(shot.from.x, shot.from.y);
    const [x2, y2] = project(shot.to.x, shot.to.y);
    const age = time - shot.at;
    const color = TEAM[shot.team];
    const y = y2 - (shot.to.kind === 'hq' ? 64 : 21) * scale;
    const start = y1 - 27 * scale;
    if (age < 0.24) {
      ctx.save();
      ctx.globalAlpha = 1 - age * 3;
      ctx.shadowBlur = 14 * scale;
      ctx.shadowColor = color;
      ctx.strokeStyle = color;
      ctx.lineWidth = 5 * scale;
      ctx.beginPath();
      ctx.moveTo(x1, start);
      if (shot.arc)
        ctx.quadraticCurveTo(
          (x1 + x2) / 2,
          Math.min(start, y) - 100 * scale,
          x2,
          y,
        );
      else ctx.lineTo(x2, y);
      ctx.stroke();
      ctx.strokeStyle = '#fffaef';
      ctx.lineWidth = 1.6 * scale;
      ctx.stroke();
      ctx.restore();
    }
    const opacity = 1 - age / 0.55;
    ctx.save();
    ctx.globalAlpha = opacity;
    const blast = (shot.destroyed ? 28 : 13) * scale;
    const burst = ctx.createRadialGradient(x2, y, 1, x2, y, blast);
    burst.addColorStop(0, '#fffdf0');
    burst.addColorStop(0.31, '#ffe16f');
    burst.addColorStop(0.55, '#ff782f');
    burst.addColorStop(1, '#ff663d00');
    ellipse(ctx, x2, y, blast, blast, burst);
    for (let i = 0; i < (shot.destroyed ? 10 : 4); i++) {
      const angle = i * 2.399 + x2 * 0.7;
      const travel = (3 + age * 49) * scale * random(i + x2);
      ellipse(
        ctx,
        x2 + Math.cos(angle) * travel,
        y + Math.sin(angle) * travel,
        (2 + random(i) * 4) * scale,
        scale,
        i % 2 ? '#fff1aa' : '#bc532c',
        angle,
      );
    }
    ctx.restore();
  }

  minimap(game) {
    const { ctx, w, h } = fit(this.mini);
    if (!w || !h) return;
    ctx.fillStyle = '#111e26';
    ctx.fillRect(0, 0, w, h);
    const sx = w / WIDTH;
    const sy = h / HEIGHT;
    const observers = game.map.fog && !game.spectator ? game.observers(0) : [];
    for (let y = 0; y < HEIGHT; y += 2) {
      for (let x = 0; x < WIDTH; x += 2) {
        const tile = game.map.tiles[y * WIDTH + x];
        if (!tile && (x + y) % 4) continue;
        const color = ['#192832', '#426453', '#686552', '#416159'][tile];
        ctx.fillStyle = color;
        ctx.fillRect(x * sx, y * sy, sx * 2 + 0.3, sy * 2 + 0.3);
        if (
          observers.length &&
          !observers.some(
            (observer) =>
              Math.hypot(x - observer.x, y - observer.y) <= observer.vision &&
              lineVisible(game.map, observer, { x, y }),
          )
        ) {
          ctx.fillStyle = '#070e146d';
          ctx.fillRect(x * sx, y * sy, sx * 2 + 0.3, sy * 2 + 0.3);
        }
      }
    }
    ctx.strokeStyle = '#96d4d321';
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo((i * w) / 6, 0);
      ctx.lineTo((i * w) / 6, h);
      ctx.stroke();
    }
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(0, (i * h) / 4);
      ctx.lineTo(w, (i * h) / 4);
      ctx.stroke();
    }
    for (const deposit of game.map.deposits)
      ellipse(
        ctx,
        deposit.x * sx,
        deposit.y * sy,
        2.5,
        2.5,
        deposit.kind === 'metal' ? '#f5cb6c' : '#bb95ff',
      );
    for (const object of [...game.buildings, ...game.units, ...game.workers]) {
      if (
        object.hp <= 0 ||
        (['unit', 'worker'].includes(object.kind) &&
          object.team !== 0 &&
          !game.spectator &&
          !game.detected(0, object))
      )
        continue;
      ctx.fillStyle = TEAM[object.team];
      const size =
        object.kind === 'hq'
          ? 8
          : object.kind === 'unit'
            ? 3.5
            : object.kind === 'worker'
              ? 2
              : 5;
      ctx.fillRect(
        object.x * sx - size / 2,
        object.y * sy - size / 2,
        size,
        size,
      );
    }
    ctx.strokeStyle = '#b7eee679';
    ctx.strokeRect(
      Math.max(4, ((this.focus ?? 50) - 44) * sx),
      5,
      w * 0.87,
      h - 10,
    );
  }
}
