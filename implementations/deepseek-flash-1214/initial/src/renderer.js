// Canvas renderer: isometric-ish battlefield, cartoon robots, buildings, effects,
// minimap and the illustrated agent portraits. All art is procedural (no network).
import {
  W as GRID_W, H as GRID_H, T_FOREST, T_ROCK, T_SWAMP, T_PLAIN, mulberry32, generateTerrain,
} from './mapgen.js';
import { getLevel, DEFAULT_DESIGN, HQ_POS, BUILDING_CATALOG } from './data.js';
import { computeStats } from './stats.js';
import { t } from './i18n.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, u) => a + (b - a) * u;
const TAU = Math.PI * 2;
const OUT = '#18262f';

export const PALETTE = {
  player: {
    primary: '#2aa9b5', light: '#58d4dc', dark: '#176e7b', deep: '#0d3a45', cream: '#f2e5c6', creamDark: '#c9b48b',
    metal: '#8da4a8', metalDark: '#5f767c', track: '#24343c', glow: '#6cf5ff', glow2: '#b7fbff', accent: '#ffb64d', hp: '#57e2ee',
  },
  enemy: {
    primary: '#e37a2d', light: '#ffa550', dark: '#a94a1b', deep: '#4b2415', cream: '#f2e3c1', creamDark: '#c9b286',
    metal: '#7c7f80', metalDark: '#545c61', track: '#2a2e32', glow: '#ffc35c', glow2: '#ffe7aa', accent: '#4bd8e8', hp: '#ff9250',
  },
};

function hash(x, y, s = 1) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function rrect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}
function poly(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}
function fillPoly(ctx, pts, fill, stroke, lw = 1) {
  poly(ctx, pts);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.stroke(); }
}
function ellipse(ctx, x, y, rx, ry, fill, stroke, lw = 1, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function line(ctx, x1, y1, x2, y2, color, lw = 1) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.stroke();
}

const BUILDING_SPRITES = {
  hq: { w: 270, h: 260, bx: 135, by: 215 },
  factory: { w: 240, h: 210, bx: 125, by: 170 },
  generator: { w: 170, h: 170, bx: 88, by: 135 },
  repair: { w: 200, h: 190, bx: 100, by: 155 },
  radar: { w: 170, h: 195, bx: 88, by: 160 },
  forward: { w: 200, h: 180, bx: 100, by: 140 },
  lab: { w: 210, h: 190, bx: 105, by: 155 },
};
const BUILDING_DRAW = { hq: '_drawHQ', factory: '_drawFactory', generator: '_drawGenerator', repair: '_drawRepair', radar: '_drawRadar', forward: '_drawForward', lab: '_drawLab' };

export class Renderer {
  constructor(canvas, minimapCanvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.miniCanvas = minimapCanvas;
    this.mini = minimapCanvas.getContext('2d');
    this.W = 0; this.H = 0; this.dpr = 1; this.S = 1;
    this.cx = 0; this.cy = 0; this.tw = 10; this.th = 9; this.zh = 7;
    this.game = null;
    this.backdrop = null; this.fog = null; this.miniBase = null; this.miniFog = null;
    this._backdropKey = ''; this._miniKey = ''; this._fogTime = -10;
    this.particles = []; this.texts = []; this.tracers = []; this.rings = [];
    this.shake = 0; this.flash = 0; this.time = 0; this.lang = 'ru';
    this.fogEnabled = true;
    this.unitSprites = new Map(); this.buildingSprites = new Map();
    this._spriteRes = 2;
  }

  resize(w, h, dpr) {
    this.W = w; this.H = h; this.dpr = Math.min(2, dpr || 1);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.S = clamp(Math.min(w / 1600, h / 900), 0.55, 1.55);
    this.tw = 10.4 * this.S;
    this.th = 8.85 * this.S;
    this.zh = 7.4 * this.S;
    this.cx = w * 0.5;
    this.cy = h * 0.512;
    this._backdropKey = '';
  }

  setLang(lang) { this.lang = lang; }

  project(x, y, z = 0) {
    return {
      x: this.cx + (x - 50) * this.tw - (y - 30) * this.tw * 0.55,
      y: this.cy + (y - 30) * this.th + (x - 50) * this.tw * 0.075 - z * this.zh,
    };
  }
  depth(x, y) { return y + x * 0.12; }

  setGame(game) {
    if (this.game === game && this._backdropKey) return;
    this.game = game;
    this.particles = []; this.texts = []; this.tracers = []; this.rings = [];
    this.shake = 0;
    this._backdropKey = ''; this._miniKey = ''; this._fogTime = -10;
  }

  // ------------------------------------------------------------- backdrop
  _makeBackdrop(game) {
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.round(this.W)); c.height = Math.max(2, Math.round(this.H));
    const b = c.getContext('2d');
    const W = this.W, H = this.H, S = this.S;
    const seed = game.level.seed || 1;
    const rng = mulberry32(seed * 131 + 71);

    // Warm desert backdrop.
    let g = b.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#ecd4a6'); g.addColorStop(0.48, '#e3c693'); g.addColorStop(1, '#d7b67f');
    b.fillStyle = g; b.fillRect(0, 0, W, H);
    // Soft colour clouds.
    for (let i = 0; i < 46; i++) {
      const x = rng() * W, y = rng() * H, r = (80 + rng() * 240) * S;
      const gr = b.createRadialGradient(x, y, 0, x, y, r);
      const warm = rng() > 0.45;
      gr.addColorStop(0, warm ? 'rgba(255,241,208,.16)' : 'rgba(170,134,84,.10)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      b.fillStyle = gr; b.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Fine sand grain.
    for (let i = 0; i < 2600; i++) {
      const x = rng() * W, y = rng() * H, r = 0.35 + rng() * 1.25;
      b.fillStyle = rng() > 0.5 ? 'rgba(255,244,216,.20)' : 'rgba(112,82,49,.13)';
      b.beginPath(); b.arc(x, y, r, 0, TAU); b.fill();
    }
    // Long wind strokes.
    b.lineCap = 'round';
    for (let i = 0; i < 34; i++) {
      const x = rng() * W, y = rng() * H, len = (40 + rng() * 130) * S;
      b.strokeStyle = rng() > 0.5 ? 'rgba(255,240,208,.13)' : 'rgba(122,91,55,.08)';
      b.lineWidth = (0.8 + rng() * 1.4) * S;
      b.beginPath(); b.moveTo(x, y); b.quadraticCurveTo(x + len * 0.5, y - 6 * S * rng(), x + len, y + 4 * S * rng()); b.stroke();
    }

    // Playable ground diamond: softly tinted and lightly outlined.
    const corners = [[0, 0], [100, 0], [100, 60], [0, 60]].map(([x, y]) => this.project(x, y));
    b.save();
    b.shadowColor = 'rgba(255,240,206,.65)'; b.shadowBlur = 38 * S;
    fillPoly(b, corners, 'rgba(248,228,188,.42)');
    b.restore();
    fillPoly(b, corners, null, 'rgba(104,79,50,.24)', 2 * S);

    // Subtle tile grid.
    b.save();
    poly(b, corners); b.clip();
    b.strokeStyle = 'rgba(107,82,53,.085)'; b.lineWidth = Math.max(0.6, 1 * S);
    for (let x = 10; x < 100; x += 10) { const a = this.project(x, 0), c2 = this.project(x, 60); b.beginPath(); b.moveTo(a.x, a.y); b.lineTo(c2.x, c2.y); b.stroke(); }
    for (let y = 10; y < 60; y += 10) { const a = this.project(0, y), c2 = this.project(100, y); b.beginPath(); b.moveTo(a.x, a.y); b.lineTo(c2.x, c2.y); b.stroke(); }
    // Worn corridors / trodden sand.
    for (const ln of game.terrain.corridors) {
      if (ln.length < 2) continue;
      b.beginPath();
      const p0 = this.project(ln[0][0], ln[0][1]); b.moveTo(p0.x, p0.y);
      for (let k = 1; k < ln.length; k++) {
        const p = this.project(ln[k][0], ln[k][1]);
        const prev = this.project(ln[k - 1][0], ln[k - 1][1]);
        const mx = (prev.x + p.x) / 2, my = (prev.y + p.y) / 2;
        b.quadraticCurveTo(prev.x, prev.y, mx, my);
      }
      const last = this.project(ln[ln.length - 1][0], ln[ln.length - 1][1]); b.lineTo(last.x, last.y);
      b.strokeStyle = 'rgba(255,241,211,.15)'; b.lineWidth = 5.4 * this.tw * 0.55; b.lineCap = 'round'; b.lineJoin = 'round'; b.stroke();
      b.strokeStyle = 'rgba(146,110,68,.06)'; b.lineWidth = 1.4 * S; b.stroke();
    }

    // Swamp ground.
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        if (game.terrain.grid[y * GRID_W + x] !== T_SWAMP) continue;
        const h1 = hash(x, y, seed + 3), h2 = hash(x, y, seed + 7);
        const p = this.project(x + 0.5 + (h1 - 0.5) * 0.3, y + 0.5 + (h2 - 0.5) * 0.3);
        const rx = (0.92 + h1 * 0.35) * this.tw, ry = (0.58 + h2 * 0.22) * this.tw;
        ellipse(b, p.x, p.y, rx, ry, h1 > 0.55 ? 'rgba(117,112,79,.48)' : 'rgba(137,124,88,.46)', 'rgba(74,73,54,.15)', 1, -0.08);
        if (h2 > 0.62) ellipse(b, p.x - rx * 0.12, p.y - ry * 0.12, rx * 0.55, ry * 0.42, 'rgba(92,150,148,.34)', null, 0, -0.08);
        if (h1 > 0.8) ellipse(b, p.x + rx * 0.24, p.y - ry * 0.22, rx * 0.2, ry * 0.16, 'rgba(182,224,212,.35)', null, 0, -0.1);
      }
    }
    b.restore();

    // Base aprons.
    for (const team of ['player', 'enemy']) {
      const hq = HQ_POS[team], pal = PALETTE[team];
      const w = 12.4, d = 11.4, c0 = 2.2;
      const pts = this._octagon(hq.x, hq.y, w, d, c0).map((p) => this.project(p[0], p[1]));
      b.save();
      b.shadowColor = 'rgba(52,38,20,.28)'; b.shadowBlur = 12 * S; b.shadowOffsetY = 5 * S;
      fillPoly(b, pts, 'rgba(70,75,70,.22)', 'rgba(62,59,47,.5)', 2 * S);
      b.restore();
      const pts2 = this._octagon(hq.x, hq.y, w - 2.2, d - 2.2, 1.7).map((p) => this.project(p[0], p[1]));
      fillPoly(b, pts2, team === 'player' ? 'rgba(61,143,150,.16)' : 'rgba(183,105,47,.17)', 'rgba(255,247,225,.2)', 1.2 * S);
    }

    // Pads (free and occupied alike; buildings sit on top later).
    const drawPad = (pad, team) => {
      const pal = PALETTE[team] || PALETTE.player;
      const pts = this._octagon(pad.x, pad.y, 6.7, 6.7, 1.5).map((q) => this.project(q[0], q[1]));
      b.save();
      fillPoly(b, pts, 'rgba(72,76,68,.27)', 'rgba(56,52,40,.55)', 1.6 * S);
      const inner = this._octagon(pad.x, pad.y, 5.4, 5.4, 1.2).map((q) => this.project(q[0], q[1]));
      fillPoly(b, inner, 'rgba(226,204,160,.22)', 'rgba(255,243,214,.3)', 1 * S);
      // corner notches & centre cross (only on free pads)
      if (!pad.occupied) {
        const c = this.project(pad.x, pad.y);
        const col = team === 'player' ? 'rgba(42,169,181,.62)' : 'rgba(227,122,45,.55)';
        b.strokeStyle = col; b.lineWidth = 2.2 * S; b.lineCap = 'round';
        b.beginPath(); b.moveTo(c.x - 5 * S, c.y); b.lineTo(c.x + 5 * S, c.y); b.moveTo(c.x, c.y - 3.2 * S); b.lineTo(c.x, c.y + 3.2 * S); b.stroke();
        for (let i = 0; i < 4; i++) {
          const q = inner[i * 2 % 8];
          ellipse(b, q.x, q.y, 2 * S, 1.5 * S, col);
        }
      }
      b.restore();
    };
    for (const team of ['player', 'enemy']) for (const pad of game.terrain.basePads[team]) drawPad(pad, team);
    for (const pad of game.terrain.forwardPads) drawPad(pad, pad.side);

    // Trees and boulders, painted in depth order.
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const cell = game.terrain.grid[y * GRID_W + x];
        if (cell === T_FOREST) { if (((x + y) & 1) === 0 || hash(x, y, seed + 101) > 0.8) this._paintTree(b, x, y, seed); }
        else if (cell === T_ROCK) this._paintRock(b, x, y, seed);
      }
    }
    // Small harmless scatter: pebbles, dry grass and cracks.
    b.save();
    for (let i = 0; i < 150; i++) {
      const x = 3 + rng() * 94, y = 3 + rng() * 54;
      const p = this.project(x, y);
      const rx = (1.6 + rng() * 3.2) * S, ry = rx * 0.45;
      ellipse(b, p.x, p.y, rx, ry, rng() > 0.5 ? 'rgba(126,98,63,.22)' : 'rgba(255,240,208,.28)', null, 0, -0.1);
    }
    for (let i = 0; i < 70; i++) {
      const x = 2 + rng() * 96, y = 2 + rng() * 56;
      const p = this.project(x, y);
      b.strokeStyle = 'rgba(111,110,62,.48)'; b.lineWidth = 1.2 * S; b.lineCap = 'round';
      for (let k = 0; k < 3; k++) { b.beginPath(); b.moveTo(p.x + (k - 1) * 2.4 * S, p.y); b.lineTo(p.x + (k - 1) * 4 * S + (rng() - 0.5) * 2, p.y - (5 + rng() * 5) * S); b.stroke(); }
    }
    b.restore();
    return c;
  }

  _octagon(cx, cy, w, d, cut) {
    const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - d / 2, y1 = cy + d / 2;
    return [[x0 + cut, y0], [x1 - cut, y0], [x1, y0 + cut], [x1, y1 - cut], [x1 - cut, y1], [x0 + cut, y1], [x0, y1 - cut], [x0, y0 + cut]];
  }

  _paintTree(b, cx, cy, seed) {
    const S = this.S;
    const h1 = hash(cx, cy, seed + 11), h2 = hash(cx, cy, seed + 23), h3 = hash(cx, cy, seed + 37);
    const px = cx + 0.5 + (h1 - 0.5) * 0.78, py = cy + 0.5 + (h2 - 0.5) * 0.6;
    const p = this.project(px, py);
    const depthScale = 0.84 + (cy / 60) * 0.34;
    const size = (1.02 + h3 * 0.42) * S * depthScale;
    ellipse(b, p.x + 4 * size, p.y + 1.5 * size, 12 * size, 4.6 * size, 'rgba(55,41,22,.24)', null, 0, -0.04);
    // trunk
    b.fillStyle = '#5f4b35'; b.fillRect(p.x - 2.0 * size, p.y - 11 * size, 4.0 * size, 11 * size);
    b.fillStyle = '#8a6b47'; b.fillRect(p.x - 2.0 * size, p.y - 11 * size, 1.3 * size, 10 * size);
    const dark = h2 > 0.5 ? '#1d443f' : '#214238';
    // dark canopy silhouette (three puffs)
    ellipse(b, p.x - 6 * size, p.y - 17.5 * size, 9 * size, 8 * size, dark);
    ellipse(b, p.x + 6 * size, p.y - 17 * size, 8.6 * size, 7.8 * size, dark);
    ellipse(b, p.x, p.y - 24 * size, 10.2 * size, 9.2 * size, dark);
    ellipse(b, p.x, p.y - 14.5 * size, 9 * size, 6.8 * size, dark);
    // mid greens
    ellipse(b, p.x - 5.2 * size, p.y - 17.2 * size, 7.2 * size, 6.4 * size, h1 > 0.5 ? '#326454' : '#3a7260');
    ellipse(b, p.x + 5.6 * size, p.y - 17.8 * size, 6.8 * size, 6.2 * size, '#3f7a64');
    ellipse(b, p.x - 0.4 * size, p.y - 22.8 * size, 7.8 * size, 6.6 * size, '#356b59');
    // lit crowns
    ellipse(b, p.x - 2.6 * size, p.y - 25.4 * size, 5.6 * size, 4.2 * size, '#5e9a74');
    ellipse(b, p.x - 4.6 * size, p.y - 27.1 * size, 3.2 * size, 2.3 * size, '#90c286');
    ellipse(b, p.x + 5.0 * size, p.y - 20.2 * size, 3.6 * size, 2.6 * size, '#589271');
    ellipse(b, p.x - 7.2 * size, p.y - 19.6 * size, 2.2 * size, 1.6 * size, 'rgba(169,204,133,.65)', null, 0, -0.4);
  }

  _paintRock(b, cx, cy, seed) {
    const S = this.S;
    const h1 = hash(cx, cy, seed + 51), h2 = hash(cx, cy, seed + 67), h3 = hash(cx, cy, seed + 83);
    const p = this.project(cx + 0.5 + (h1 - 0.5) * 0.36, cy + 0.5 + (h2 - 0.5) * 0.3);
    const size = (0.82 + h3 * 0.4) * S * (0.86 + (cy / 60) * 0.28);
    ellipse(b, p.x + 5 * size, p.y + 1.5 * size, 12 * size, 4.8 * size, 'rgba(55,42,24,.25)', null, 0, -0.05);
    // side faces (chunky boulder)
    const top = [[-11, -12], [-7, -22], [2, -26], [11, -20], [13, -10], [5, -6], [-5, -6]];
    const base = [[-13, 0], [11, 0], [13, -9], [8, -20], [-7, -21], [-12, -9]];
    const mapPts = (arr, dx = 0, dy = 0) => arr.map(([x, y]) => [p.x + (x + dx) * size, p.y + (y + dy * 0.5) * size]);
    fillPoly(b, mapPts(base), '#788182', '#233238', 1.7 * size);
    fillPoly(b, mapPts([[-13, 0], [0, -3], [-2, -15], [-12, -9]]), '#667174', null);
    fillPoly(b, mapPts([[0, -3], [11, 0], [13, -9], [3, -16]]), '#858f8e', null);
    fillPoly(b, mapPts(top), h1 > 0.5 ? '#b9bcb2' : '#a7afa9', '#233238', 1.7 * size);
    fillPoly(b, mapPts([[-7, -22], [2, -26], [11, -20], [3, -17], [-5, -17]]), '#d3d1c1', null);
    // crack
    b.strokeStyle = 'rgba(37,52,57,.55)'; b.lineWidth = 1.3 * size; b.lineCap = 'round';
    b.beginPath(); b.moveTo(p.x + 1 * size, p.y - 24 * size); b.lineTo(p.x - 2 * size, p.y - 16 * size); b.lineTo(p.x + 2 * size, p.y - 11 * size); b.stroke();
  }

  _ensureCaches(game) {
    const key = game.level.seed + ':' + this.W + 'x' + this.H;
    if (this._backdropKey !== key) {
      this.backdrop = this._makeBackdrop(game);
      this._backdropKey = key;
      this._fogTime = -10;
    }
    if (game !== this._gameForFog) { this._gameForFog = game; this._fogTime = -10; this._miniKey = ''; }
  }

  _buildFog(game) {
    const vis = game.teams.player.vis;
    if (game.fogDisabled || !this.fogEnabled) { this.fog = null; this.miniFog = null; return; }
    // Fog is kept as a 100x60 alpha map and projected with the same affine
    // transform as the world; bilinear filtering gives soft fog edges cheaply.
    const make = (a0, a1) => {
      const c = document.createElement('canvas'); c.width = GRID_W; c.height = GRID_H;
      const cx = c.getContext('2d'); const img = cx.createImageData(GRID_W, GRID_H); const d = img.data;
      for (let i = 0; i < GRID_W * GRID_H; i++) {
        const st = vis[i]; if (st >= 2) continue;
        d[i * 4] = 10; d[i * 4 + 1] = 22; d[i * 4 + 2] = 31; d[i * 4 + 3] = st === 1 ? a1 : a0;
      }
      cx.putImageData(img, 0, 0); return c;
    };
    this.fog = make(78, 30);
    this.miniFog = make(145, 62);
  }

  // -------------------------------------------------------------- main loop
  render(game, dtRaw) {
    const dt = Math.min(0.05, Math.max(0, dtRaw || 0));
    this.setGame(game);
    this._ensureCaches(game);
    this.time += dt;
    const ctx = this.ctx, W = this.W, H = this.H, S = this.S;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (this.backdrop) ctx.drawImage(this.backdrop, 0, 0, W, H);
    this._processEvents(game);
    this._spawnAmbient(game, dt);
    this._updateEffects(dt);
    if (this._fogTime < 0 || game.time - this._fogTime > 0.22 || (this.fog === null && !game.fogDisabled && this.fogEnabled)) {
      this._buildFog(game);
      this._fogTime = game.time;
    }
    ctx.save();
    if (this.shake > 0.1) {
      const a = this.shake * S;
      ctx.translate((this._vfx() - 0.5) * a, (this._vfx() - 0.5) * a);
    }
    this._drawWorld(ctx, game);
    ctx.restore();
    if (this.fog && this.fogEnabled && !game.fogDisabled) this._drawFog(ctx);
    this._drawEffects(ctx);
    if (this.flash > 0.01) { ctx.fillStyle = `rgba(255,226,170,${Math.min(0.25, this.flash * 0.25)})`; ctx.fillRect(0, 0, W, H); }
  }

  _drawFog(ctx) {
    const tw = this.tw, th = this.th;
    ctx.save(); ctx.imageSmoothingEnabled = true;
    ctx.transform(tw, 0.075 * tw, -0.55 * tw, th, this.cx - 50 * tw + 30 * 0.55 * tw, this.cy - 30 * th - 50 * 0.075 * tw);
    ctx.drawImage(this.fog, 0, 0, GRID_W, GRID_H);
    ctx.restore();
  }

  _vfx() { return Math.random(); }

  _drawWorld(ctx, game) {
    const items = [];
    for (const n of game.nodes) if (!n.dead && n.amount > 0.01) items.push({ kind: 'node', ref: n, d: this.depth(n.x, n.y) - 1.2 });
    for (const b of game.buildings) if (!b.dead) items.push({ kind: 'building', ref: b, d: this.depth(b.x, b.y) + 0.2 });
    for (const u of game.units) {
      if (u.dead) continue;
      if (u.team === 'enemy' && !game.fogDisabled && !game.canSeePoint('player', u.x, u.y)) continue;
      items.push({ kind: 'unit', ref: u, d: this.depth(u.x, u.y) + 0.5 });
    }
    items.sort((a, b) => a.d - b.d);
    for (const it of items) {
      if (it.kind === 'node') this._drawNode(ctx, it.ref, game);
      else if (it.kind === 'building') this._drawBuilding(ctx, it.ref, game);
      else this._drawUnit(ctx, it.ref, game);
    }
  }

  // ------------------------------------------------------------- effects
  _processEvents(game) {
    const S = this.S, tw = this.tw;
    for (const ev of game.drainEvents()) {
      if (ev.type === 'shot') {
        const target = game.entity(ev.targetId);
        const isBuildingSrc = ev.kind === 'building';
        const oz = isBuildingSrc ? (ev.projectile === 'artillery' ? 6.6 : 4.4) : 3.1 + (ev.projectile === 'rail' ? 0.5 : 0.15);
        const tz = target ? (target.kind === 'unit' ? 2.3 : 2.9) : 2.0;
        const a = this.project(ev.x, ev.y, oz);
        let ex, ey;
        if (target) { const p = this.project(target.x, target.y, tz); ex = p.x; ey = p.y; }
        else { const p = this.project(ev.tx, ev.ty, tz); ex = p.x; ey = p.y; }
        const dist = Math.hypot(ex - a.x, ey - a.y);
        let type = ev.projectile || 'shell', life = 0.16, arc = 0;
        if (type === 'rail') life = 0.22;
        else if (type === 'plasma') { life = clamp(dist / (600 * S), 0.12, 0.36); arc = Math.min(32 * S, dist * 0.07); }
        else if (type === 'heavy_shell') { life = clamp(dist / (900 * S), 0.1, 0.28); arc = Math.min(20 * S, dist * 0.035); }
        else if (type === 'artillery') { life = 0.62; arc = (64 + dist * 0.32) * S; }
        else if (type === 'turret') { life = 0.15; arc = 0; }
        else { life = clamp(dist / (1050 * S), 0.07, 0.2); }
        this.tracers.push({ sx: a.x, sy: a.y, ex, ey, type, team: ev.team, t: 0, life, arc, dist });
        if (this.tracers.length > 70) this.tracers.shift();
        // muzzle flash
        const col = type === 'plasma' ? '#8c7dff' : type === 'rail' ? '#aef8ff' : ev.team === 'player' ? '#8ff4ff' : '#ffd175';
        for (let i = 0; i < 3; i++) {
          const ang = Math.atan2(ey - a.y, ex - a.x) + (Math.random() - 0.5) * 0.9;
          const sp = (40 + Math.random() * 110) * S;
          this.particles.push({ x: a.x, y: a.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.18, max: 0.18, size: (1.6 + Math.random() * 1.8) * S, color: col, shape: 'spark', drag: 2.5, grav: 0, glow: true });
        }
        this.rings.push({ x: a.x, y: a.y, r0: 1 * S, r1: 12 * S, t: 0, life: 0.16, color: col, lw: 2 * S });
        if (ev.projectile === 'heavy_shell' || ev.projectile === 'artillery') this.shake = Math.max(this.shake, 1.6 * S);
      } else if (ev.type === 'hit') {
        const z = ev.kind === 'unit' ? 2.2 : 2.6;
        const p = this.project(ev.x, ev.y, z);
        const col = ev.projectile === 'plasma' ? '#b8a7ff' : ev.projectile === 'rail' ? '#b9fbff' : ev.projectile === 'artillery' ? '#ffb14d' : ev.team === 'player' ? '#8ef3ff' : '#ffc06a';
        const n = ev.projectile === 'heavy_shell' || ev.projectile === 'artillery' ? 9 : 4;
        for (let i = 0; i < n; i++) {
          const ang = Math.random() * TAU, sp = (26 + Math.random() * 100) * S;
          this.particles.push({ x: p.x, y: p.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 20 * S, life: 0.22 + Math.random() * 0.18, max: 0.4, size: (1.2 + Math.random() * 2.2) * S, color: col, shape: 'spark', drag: 2, grav: 150 * S, glow: true });
        }
        if (ev.amount >= 15 || ev.lethal) {
          this.texts.push({ x: p.x + (Math.random() - 0.5) * 12 * S, y: p.y - 12 * S, text: String(ev.amount), color: ev.team === 'player' ? '#dffbff' : '#ffe0b0', size: (ev.amount >= 24 ? 13 : 11) * S, life: 0.7, max: 0.7, vy: -30 * S });
        }
        if (ev.projectile === 'heavy_shell' || ev.projectile === 'artillery' || ev.projectile === 'plasma') {
          this.rings.push({ x: p.x, y: p.y, r0: 3 * S, r1: (ev.projectile === 'artillery' ? 26 : 17) * S, t: 0, life: 0.28, color: col, lw: 2.2 * S });
        }
        if (ev.lethal) this.flash = Math.max(this.flash, 0.22);
      } else if (ev.type === 'death') {
        const p = this.project(ev.x, ev.y, 1.8);
        this._explosion(p.x, p.y, ev.role === 'gatherer' ? 0.7 : (ev.chassis === 'heavy' ? 1.45 : ev.chassis === 'medium' ? 1.15 : 0.95), ev.team === 'enemy' ? '#ffb14d' : '#62e6f3');
        if (ev.scrap > 0) this.texts.push({ x: p.x, y: p.y - 32 * S, text: '+' + ev.scrap, color: '#ffe09a', size: 12.5 * S, life: 1.0, max: 1.0, vy: -28 * S });
        this.shake = Math.max(this.shake, (ev.chassis === 'heavy' ? 6 : 3) * S);
      } else if (ev.type === 'buildingDestroyed' || ev.type === 'hqDestroyed') {
        const type = ev.type === 'hqDestroyed' ? 'hq' : ev.building;
        const p = this.project(ev.x, ev.y, 2.6);
        const big = type === 'hq' ? 2.5 : 1.75;
        this._explosion(p.x, p.y, big, ev.team === 'enemy' ? '#ffb14d' : '#5de4f1');
        this._explosion(p.x + 22 * S, p.y + 10 * S, big * 0.7, '#ffd37d');
        this.shake = Math.max(this.shake, (type === 'hq' ? 24 : 13) * S);
        this.flash = Math.max(this.flash, type === 'hq' ? 1 : 0.45);
        for (let i = 0; i < 10; i++) {
          const ang = Math.random() * TAU, sp = (40 + Math.random() * 150) * S;
          this.particles.push({ x: p.x, y: p.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 60 * S, life: 0.7 + Math.random() * 0.6, max: 1.3, size: (3 + Math.random() * 5) * S, color: '#59646a', shape: 'shard', drag: 1.2, grav: 260 * S, rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 9 });
        }
      } else if (ev.type === 'deposit') {
        const p = this.project(ev.dropX ?? ev.x, ev.dropY ?? ev.y, 5.4);
        const col = ev.type === 'crystal' ? '#d5c4ff' : '#8df4ff';
        this.texts.push({ x: p.x + (Math.random() - 0.5) * 26 * S, y: p.y, text: '+' + ev.amount, color: col, size: 12.5 * S, life: 0.95, max: 0.95, vy: -30 * S });
        for (let i = 0; i < 3; i++) this.particles.push({ x: p.x + (Math.random() - 0.5) * 22 * S, y: p.y + (Math.random() - 0.5) * 10 * S, vx: (Math.random() - 0.5) * 15 * S, vy: -20 * S - Math.random() * 20 * S, life: 0.45, max: 0.45, size: 1.8 * S, color: col, shape: 'circle', glow: true, drag: 1, grav: 0 });
      } else if (ev.type === 'mine') {
        const p = this.project(ev.x, ev.y, 1.0);
        for (let i = 0; i < 2; i++) this.particles.push({ x: p.x + (Math.random() - 0.5) * 20 * S, y: p.y + (Math.random() - 0.5) * 8 * S, vx: (Math.random() - 0.5) * 26 * S, vy: -22 * S - Math.random() * 24 * S, life: 0.32, max: 0.32, size: (1.2 + Math.random() * 1.6) * S, color: ev.type === 'crystal' ? '#d0bcff' : '#e3d6b2', shape: 'spark', drag: 1.2, grav: 130 * S });
      } else if (ev.type === 'healPulse') {
        const p0 = this.project(ev.x, ev.y, 2.0);
        for (let i = 0; i < 3; i++) {
          const ox = (Math.random() - 0.5) * 48 * S, oy = (Math.random() - 0.5) * 26 * S;
          this.particles.push({ x: p0.x + ox, y: p0.y + oy, vx: 0, vy: -28 * S, life: 0.8, max: 0.8, size: (3.4 + Math.random() * 1.6) * S, color: '#8dedaa', shape: 'plus', drag: 0, grav: 0, glow: true });
        }
      } else if (ev.type === 'buildStart') {
        const p = this.project(ev.x, ev.y, 0.6);
        for (let i = 0; i < 8; i++) this.particles.push({ x: p.x + (Math.random() - 0.5) * 32 * S, y: p.y + (Math.random() - 0.5) * 12 * S, vx: (Math.random() - 0.5) * 34 * S, vy: -12 * S - Math.random() * 18 * S, life: 0.5, max: 0.5, size: (3 + Math.random() * 4) * S, color: '#d9c39a', shape: 'smoke', drag: 1.5, grav: 0 });
        this.rings.push({ x: p.x, y: p.y, r0: 4 * S, r1: 34 * S, t: 0, life: 0.4, color: '#ffd277', lw: 2 * S });
      } else if (ev.type === 'buildComplete') {
        const p = this.project(ev.x, ev.y, 2.2);
        for (let i = 0; i < 12; i++) {
          const ang = Math.random() * TAU, sp = (24 + Math.random() * 80) * S;
          this.particles.push({ x: p.x, y: p.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 25 * S, life: 0.55, max: 0.55, size: (1.5 + Math.random() * 2) * S, color: '#ffe09a', shape: 'spark', drag: 2, grav: 80 * S, glow: true });
        }
        this.rings.push({ x: p.x, y: p.y, r0: 4 * S, r1: 46 * S, t: 0, life: 0.5, color: '#ffe09a', lw: 2.4 * S });
      } else if (ev.type === 'overheat') {
        const p = this.project(ev.x, ev.y, 3.0);
        for (let i = 0; i < 5; i++) this.particles.push({ x: p.x + (Math.random() - 0.5) * 12 * S, y: p.y, vx: (Math.random() - 0.5) * 14 * S, vy: -24 * S - Math.random() * 20 * S, life: 0.7, max: 0.7, size: (3 + Math.random() * 3) * S, color: '#aeb9bc', shape: 'smoke', drag: 1, grav: -10 * S });
      } else if (ev.type === 'nodeDepleted') {
        const p = this.project(ev.x, ev.y, 0.8);
        for (let i = 0; i < 8; i++) this.particles.push({ x: p.x + (Math.random() - 0.5) * 26 * S, y: p.y + (Math.random() - 0.5) * 10 * S, vx: (Math.random() - 0.5) * 24 * S, vy: -18 * S, life: 0.5, max: 0.5, size: (2.5 + Math.random() * 3) * S, color: '#cdbb9c', shape: 'smoke', drag: 1.4, grav: 0 });
      } else if (ev.type === 'unitProduced') {
        const p = this.project(ev.x, ev.y, 0.6);
        this.rings.push({ x: p.x, y: p.y, r0: 3 * S, r1: 26 * S, t: 0, life: 0.45, color: '#9ff4ff', lw: 2 * S });
      } else if (ev.type === 'freeGatherer') {
        const p = this.project(ev.x, ev.y, 1);
        this.texts.push({ x: p.x, y: p.y - 26 * S, text: '+1', color: '#9ff4ff', size: 12 * S, life: 0.8, max: 0.8, vy: -26 * S });
      }
    }
  }

  _explosion(x, y, size, teamColor) {
    const S = this.S;
    const n = Math.round(12 * size);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, sp = (24 + Math.random() * 140) * size * S;
      this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 35 * S, life: 0.28 + Math.random() * 0.32, max: 0.6, size: (2.2 + Math.random() * 5.2) * size * S, color: i % 3 === 0 ? '#fff3c9' : i % 3 === 1 ? '#ff9d35' : '#ff642b', shape: 'circle', drag: 2.4, grav: 60 * S, glow: true });
    }
    for (let i = 0; i < Math.round(7 * size); i++) {
      const a = Math.random() * TAU, sp = (12 + Math.random() * 42) * size * S;
      this.particles.push({ x: x + (Math.random() - 0.5) * 14 * S, y: y + (Math.random() - 0.5) * 8 * S, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 22 * S, life: 0.65 + Math.random() * 0.6, max: 1.25, size: (5 + Math.random() * 8) * size * S, color: i % 2 ? '#5d6468' : '#8b8f8e', shape: 'smoke', drag: 1.2, grav: -12 * S });
    }
    this.rings.push({ x, y, r0: 4 * S, r1: (36 + 26 * size) * S, t: 0, life: 0.32, color: '#ffe5a8', lw: 3 * S });
    this.rings.push({ x, y, r0: 2 * S, r1: (22 + 15 * size) * S, t: 0, life: 0.22, color: teamColor || '#ffb14d', lw: 4 * S });
  }

  _spawnAmbient(game, dt) {
    const S = this.S;
    // Factory smoke, generator sparkles, damaged buildings smoke, healing pluses.
    for (const b of game.buildings) {
      if (b.dead) continue;
      const team = game.teams[b.team];
      if (b.built && b.type === 'factory' && team.queue.length > 0 && Math.random() < dt * 6) {
        const p = this.project(b.x - 2.2, b.y - 1.2, 7.6);
        this.particles.push({ x: p.x + (Math.random() - 0.5) * 8 * S, y: p.y, vx: (10 + Math.random() * 12) * S, vy: -22 * S - Math.random() * 14 * S, life: 1.3 + Math.random() * 0.5, max: 1.8, size: (4.5 + Math.random() * 3.5) * S, color: '#bcc6c4', shape: 'smoke', drag: 0.5, grav: -9 * S });
      }
      if (b.built && b.type === 'generator' && Math.random() < dt * 4) {
        const p = this.project(b.x, b.y, 4.6);
        this.particles.push({ x: p.x + (Math.random() - 0.5) * 19 * S, y: p.y - Math.random() * 8 * S, vx: (Math.random() - 0.5) * 22 * S, vy: -20 * S, life: 0.35, max: 0.35, size: 1.6 * S, color: '#8df1ff', shape: 'spark', drag: 1, grav: 0, glow: true });
      }
      if (b.built && (b.hp / b.maxHp < 0.45) && Math.random() < dt * (b.type === 'hq' ? 9 : 4)) {
        const p = this.project(b.x + (Math.random() - 0.5) * 3, b.y + (Math.random() - 0.5) * 3, 4.4);
        this.particles.push({ x: p.x, y: p.y, vx: (6 + Math.random() * 12) * S, vy: -20 * S - Math.random() * 16 * S, life: 1.2, max: 1.6, size: (4 + Math.random() * 4) * S, color: '#60696c', shape: 'smoke', drag: 0.7, grav: -5 * S });
      }
      if (b.built && b.type === 'repair' && b._repairActive && Math.random() < dt * 7) {
        const p = this.project(b.x + (Math.random() - 0.5) * 3.2, b.y + (Math.random() - 0.5) * 2.4, 1.5 + Math.random() * 2.2);
        this.particles.push({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 12 * S, vy: -24 * S, life: 0.7, max: 0.7, size: 3.2 * S, color: '#8dedaa', shape: 'plus', drag: 0.5, grav: 0, glow: true });
      }
      if (b.built && b.type === 'lab' && Math.random() < dt * 3) {
        const p = this.project(b.x + (Math.random() - 0.5) * 1.8, b.y + (Math.random() - 0.5) * 1.5, 4.6 + Math.random() * 1.4);
        this.particles.push({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 10 * S, vy: -14 * S, life: 0.7, max: 0.7, size: 1.8 * S, color: '#c9b8ff', shape: 'circle', drag: 1, grav: 0, glow: true });
      }
    }
    // Steady exhaust from moving boosted units.
    for (const u of game.units) {
      if (u.dead || u.role !== 'combat' || !u.config.drive || u.config.drive !== 'forced') continue;
      if (u.team === 'enemy' && !game.canSeePoint('player', u.x, u.y)) continue;
      if (u.moving && Math.random() < dt * 7) {
        const p = this.project(u.x, u.y, 1.8);
        const dir = u.team === 'player' ? 1 : -1;
        this.particles.push({ x: p.x - dir * 15 * S, y: p.y + 2 * S, vx: -dir * (10 + Math.random() * 10) * S, vy: -8 * S, life: 0.36, max: 0.36, size: (2.6 + Math.random() * 2.3) * S, color: Math.random() > 0.45 ? '#8a9497' : '#d7d2c4', shape: 'smoke', drag: 1, grav: -6 * S });
      }
    }
  }

  _updateEffects(dt) {
    const S = this.S;
    for (const p of this.particles) {
      p.life -= dt;
      p.x += (p.vx || 0) * dt; p.y += (p.vy || 0) * dt;
      if (p.grav) p.vy += p.grav * dt;
      if (p.drag) { const f = Math.max(0, 1 - p.drag * dt); p.vx *= f; p.vy *= f; }
      if (p.rot != null) p.rot += (p.vr || 0) * dt;
    }
    if (this.particles.length > 0) this.particles = this.particles.filter((p) => p.life > 0);
    if (this.particles.length > 650) this.particles.splice(0, this.particles.length - 650);
    for (const t of this.tracers) t.t += dt / t.life;
    this.tracers = this.tracers.filter((t) => t.t < 1);
    for (const r of this.rings) r.t += dt / r.life;
    this.rings = this.rings.filter((r) => r.t < 1);
    for (const t of this.texts) { t.life -= dt; t.y += t.vy * dt; t.vy *= Math.max(0, 1 - 1.6 * dt); }
    this.texts = this.texts.filter((t) => t.life > 0);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 36);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 2.6);
  }

  _drawEffects(ctx) {
    const S = this.S;
    ctx.save();
    // ground rings
    for (const r of this.rings) {
      const u = r.t, rad = lerp(r.r0, r.r1, 1 - (1 - u) * (1 - u));
      ctx.globalAlpha = Math.max(0, 1 - u) * 0.9;
      ctx.strokeStyle = r.color; ctx.lineWidth = Math.max(0.6, r.lw * (1 - u * 0.5));
      ctx.beginPath(); ctx.ellipse(r.x, r.y, rad, rad * 0.62, 0, 0, TAU); ctx.stroke();
    }
    // tracers
    ctx.globalCompositeOperation = 'lighter';
    for (const tr of this.tracers) {
      const u = clamp(tr.t, 0, 1);
      const teamCol = tr.team === 'player' ? [110, 240, 255] : [255, 192, 104];
      let rgb = teamCol;
      if (tr.type === 'plasma') rgb = [156, 134, 255];
      else if (tr.type === 'rail') rgb = [170, 250, 255];
      else if (tr.type === 'artillery' || tr.type === 'heavy_shell') rgb = [255, 198, 98];
      const col = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      const fade = 1 - u;
      let px, py, ang;
      if (tr.arc > 0) {
        // quadratic arc, apex raised by tr.arc
        const mx = (tr.sx + tr.ex) / 2, my = (tr.sy + tr.ey) / 2 - tr.arc;
        const q = (t) => ({ x: (1 - t) * (1 - t) * tr.sx + 2 * (1 - t) * t * mx + t * t * tr.ex, y: (1 - t) * (1 - t) * tr.sy + 2 * (1 - t) * t * my + t * t * tr.ey });
        const cur = q(u), prev = q(Math.max(0, u - 0.2)); px = cur.x; py = cur.y; ang = Math.atan2(cur.y - prev.y, cur.x - prev.x);
        if (tr.type === 'artillery') {
          ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${0.26 * fade})`;
          ctx.lineWidth = 1.6 * S; ctx.beginPath(); ctx.moveTo(tr.sx, tr.sy); ctx.quadraticCurveTo(mx, my, cur.x, cur.y); ctx.stroke();
        }
        ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${0.35 + 0.65 * fade})`;
        ctx.beginPath(); ctx.arc(px, py, (tr.type === 'artillery' ? 4.2 : 3.2) * S * (0.7 + fade * 0.5), 0, TAU); ctx.fill();
        ctx.fillStyle = `rgba(255,250,230,${fade})`;
        ctx.beginPath(); ctx.arc(px, py, (tr.type === 'artillery' ? 2.1 : 1.6) * S, 0, TAU); ctx.fill();
        if (tr.type === 'artillery' || tr.type === 'plasma') {
          // trailing glow
          ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${0.3 * fade})`; ctx.lineWidth = 5 * S * fade + 1; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(lerp(prev.x, cur.x, 0.2), lerp(prev.y, cur.y, 0.2)); ctx.lineTo(cur.x, cur.y); ctx.stroke();
        }
      } else if (tr.type === 'rail') {
        const a = 1 - u;
        ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${0.55 * a})`; ctx.lineWidth = (8 * a + 1.5) * S; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(tr.sx, tr.sy); ctx.lineTo(tr.ex, tr.ey); ctx.stroke();
        ctx.strokeStyle = `rgba(255,255,250,${0.95 * a})`; ctx.lineWidth = (2.6 * a + 0.8) * S;
        ctx.beginPath(); ctx.moveTo(tr.sx, tr.sy); ctx.lineTo(tr.ex, tr.ey); ctx.stroke();
        // energy flecks
        for (let k = 1; k <= 3; k++) {
          const q = clamp((u * 2.2 + k * 0.19) % 1, 0, 1);
          ctx.fillStyle = `rgba(220,255,255,${a * (0.9 - k * 0.2)})`;
          ctx.beginPath(); ctx.arc(lerp(tr.sx, tr.ex, q), lerp(tr.sy, tr.ey, q) + (Math.random() - 0.5) * 5 * S, 1.6 * S, 0, TAU); ctx.fill();
        }
      } else {
        // fast shell / turret shot: quick streak from start to end
        const len = Math.max(10 * S, tr.dist * 0.24);
        const ang = Math.atan2(tr.ey - tr.sy, tr.ex - tr.sx);
        const hx = lerp(tr.sx, tr.ex, Math.min(1, u * 1.25)), hy = lerp(tr.sy, tr.ey, Math.min(1, u * 1.25));
        const tx = hx - Math.cos(ang) * len, ty = hy - Math.sin(ang) * len;
        const gr = ctx.createLinearGradient(tx, ty, hx, hy);
        gr.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`); gr.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${0.95 * fade})`);
        ctx.strokeStyle = gr; ctx.lineWidth = (tr.type === 'heavy_shell' ? 3.4 : 2.1) * S; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
        ctx.fillStyle = `rgba(255,248,225,${0.9 * fade})`;
        ctx.beginPath(); ctx.arc(hx, hy, (tr.type === 'heavy_shell' ? 2.3 : 1.5) * S, 0, TAU); ctx.fill();
      }
    }
    // particles
    ctx.globalCompositeOperation = 'source-over';
    for (const p of this.particles) {
      const a = clamp(p.life / p.max, 0, 1);
      if (p.shape === 'smoke') {
        const grow = 1 + (1 - a) * 0.65;
        ctx.globalAlpha = a * 0.5;
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * grow, 0, TAU); ctx.fill();
      } else if (p.shape === 'spark') {
        ctx.globalAlpha = Math.min(1, a * 1.5);
        if (p.glow) ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = p.color; ctx.lineWidth = Math.max(1, p.size * 0.72); ctx.lineCap = 'round';
        const sp = Math.hypot(p.vx || 0, p.vy || 0);
        const len = clamp(sp * 0.035, 0.6, 12 * S);
        const nx = (p.vx || 0) / (sp || 1), ny = (p.vy || 0) / (sp || 1);
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - nx * len, p.y - ny * len); ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
      } else if (p.shape === 'smoke' || p.shape === 'shard') {
        ctx.globalAlpha = Math.min(1, a * 1.4);
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot || 0);
        ctx.fillStyle = p.color; ctx.fillRect(-p.size * 0.7, -p.size * 0.42, p.size * 1.4, p.size * 0.84);
        ctx.restore();
      } else if (p.shape === 'plus') {
        ctx.globalAlpha = Math.min(1, a * 1.5);
        ctx.fillStyle = p.color; const s = p.size;
        ctx.fillRect(p.x - s * 0.3, p.y - s, s * 0.6, s * 2); ctx.fillRect(p.x - s, p.y - s * 0.3, s * 2, s * 0.6);
      } else {
        ctx.globalAlpha = Math.min(1, a * 1.5);
        if (p.glow) ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(0.4, p.size * (0.55 + a * 0.45)), 0, TAU); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
    }
    ctx.globalAlpha = 1;
    // floating labels
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const tx of this.texts) {
      const a = clamp(tx.life / tx.max, 0, 1);
      ctx.globalAlpha = Math.min(1, a * 1.6);
      ctx.font = `${Math.round(tx.size)}px "Russo One", sans-serif`;
      ctx.lineWidth = Math.max(2, tx.size * 0.26); ctx.strokeStyle = 'rgba(15,27,34,.92)'; ctx.lineJoin = 'round';
      ctx.strokeText(tx.text, tx.x, tx.y); ctx.fillStyle = tx.color; ctx.fillText(tx.text, tx.x, tx.y);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------- small helpers
  _box(ctx, x, y, w, d, zb, h, top, east, south, lw = 1.7) {
    const S = this.S, zt = zb + h;
    const A = this.project(x - w / 2, y + d / 2, zb), B = this.project(x + w / 2, y + d / 2, zb);
    const C = this.project(x + w / 2, y + d / 2, zt), D = this.project(x - w / 2, y + d / 2, zt);
    const E = this.project(x + w / 2, y - d / 2, zb), F = this.project(x + w / 2, y - d / 2, zt);
    const G = this.project(x - w / 2, y - d / 2, zt);
    const ow = Math.max(1, lw * S);
    fillPoly(ctx, [E, B, C, F], east, OUT, ow);
    fillPoly(ctx, [A, B, C, D], south, OUT, ow);
    fillPoly(ctx, [D, C, F, G], top, OUT, ow);
    // soft top highlight
    ctx.strokeStyle = 'rgba(255,255,255,.24)'; ctx.lineWidth = Math.max(0.8, 1 * S); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(D.x, D.y + 1.2); ctx.lineTo(C.x, C.y + 1.2); ctx.lineTo(F.x, F.y + 1.2); ctx.stroke();
    return { A, B, C, D, E, F, G };
  }
  _faceS(x, y, w, d, zb, h, u, v) {
    const p = this.project(x - w / 2 + u * w, y + d / 2, zb);
    return { x: p.x, y: p.y - v * h * this.zh };
  }
  _faceE(x, y, w, d, zb, h, u, v) {
    const p = this.project(x + w / 2, y - d / 2 + u * d, zb);
    return { x: p.x, y: p.y - v * h * this.zh };
  }
  _faceRect(ctx, fn, u0, u1, v0, v1, fill, stroke, lw = 1) {
    const pts = [fn(u0, v0), fn(u1, v0), fn(u1, v1), fn(u0, v1)];
    fillPoly(ctx, pts.map((p) => [p.x, p.y]), fill, stroke || (fill ? OUT : null), lw);
  }
  _cyl(ctx, x, y, r, zb, h, base, top, hi, lw = 1.5) {
    const S = this.S;
    const topC = this.project(x, y, zb + h), botC = this.project(x, y, zb);
    const rx = r * this.tw * 0.8, ry = r * this.tw * 0.4;
    ctx.beginPath();
    ctx.moveTo(topC.x - rx, topC.y);
    ctx.lineTo(botC.x - rx, botC.y);
    ctx.ellipse(botC.x, botC.y, rx, ry, 0, Math.PI, 0, true);
    ctx.lineTo(topC.x + rx, topC.y);
    ctx.ellipse(topC.x, topC.y, rx, ry, 0, 0, Math.PI, false);
    ctx.closePath();
    ctx.fillStyle = base; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = Math.max(1, lw * S); ctx.stroke();
    // highlight stripe
    ctx.strokeStyle = hi || 'rgba(255,255,255,.22)'; ctx.lineWidth = Math.max(1.2, 2.4 * S); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(topC.x - rx * 0.45, topC.y + 2 * S); ctx.lineTo(botC.x - rx * 0.45, botC.y + 2 * S); ctx.stroke();
    ellipse(ctx, topC.x, topC.y, rx, ry, top, OUT, Math.max(1, lw * S));
    return { topC, botC, rx, ry };
  }
  _drawBar(ctx, cx, cy, w, frac, color, h = null) {
    const S = this.S, bh = h || Math.max(3, 4.2 * S), bw = w;
    const x = cx - bw / 2, y = cy - bh / 2;
    ctx.fillStyle = 'rgba(9,19,25,.82)'; rrect(ctx, x - 1.2, y - 1.2, bw + 2.4, bh + 2.4, bh * 0.6); ctx.fill();
    ctx.strokeStyle = 'rgba(220,242,246,.45)'; ctx.lineWidth = Math.max(0.7, 0.9 * S); ctx.stroke();
    const fw = Math.max(0, Math.min(1, frac)) * bw;
    if (fw > 0.5) {
      ctx.fillStyle = color; rrect(ctx, x, y, fw, bh, bh * 0.45); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.28)'; rrect(ctx, x + 1, y + 0.7, Math.max(0, fw - 2), bh * 0.3, bh * 0.15); ctx.fill();
    }
  }

  // ------------------------------------------------------------- resources
  _drawNode(ctx, n, game) {
    const S = this.S, p = this.project(n.x, n.y, 0);
    const ratio = clamp(n.amount / n.max, 0, 1);
    const pulse = 0.86 + 0.14 * Math.sin(this.time * 2.1 + n.x * 0.7);
    if (n.type === 'crystal') {
      // glow pool
      const gr = ctx.createRadialGradient(p.x, p.y - 8 * S, 2, p.x, p.y - 8 * S, 44 * S);
      gr.addColorStop(0, `rgba(171,139,255,${0.24 * pulse})`); gr.addColorStop(1, 'rgba(171,139,255,0)');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.ellipse(p.x, p.y - 6 * S, 44 * S, 26 * S, 0, 0, TAU); ctx.fill();
      ellipse(ctx, p.x + 3 * S, p.y + 2 * S, 25 * S, 9 * S, 'rgba(44,28,22,.3)');
      // dark base rock
      fillPoly(ctx, [[p.x - 23 * S, p.y + 2 * S], [p.x - 17 * S, p.y - 7 * S], [p.x - 4 * S, p.y - 11 * S], [p.x + 12 * S, p.y - 8 * S], [p.x + 23 * S, p.y + 1 * S], [p.x + 12 * S, p.y + 7 * S], [p.x - 11 * S, p.y + 7 * S]].map((q) => [q[0], q[1]]), '#6f6c7f', '#2a2b44', 1.6 * S);
      const spires = [
        [-13, 1, 7, 22, 0.82], [8, 2, 8, 26, 0.9], [-3, 3, 9, 36, 1], [-19, 2, 5, 15, 0.72], [17, 2, 6, 18, 0.78], [3, -2, 5, 14, 0.68],
      ];
      for (const [dx, dy, hw, hh, sz] of spires) {
        const h = hh * S * (0.55 + 0.45 * ratio) * pulse;
        const x = p.x + dx * S, y = p.y + dy * S;
        const w = hw * S;
        const lean = dx * 0.18 * S;
        fillPoly(ctx, [[x - w, y], [x - w * 0.6 + lean, y - h * 0.55], [x + lean, y - h], [x + w * 0.6 + lean, y - h * 0.52], [x + w, y]], '#9b7ef2', '#2c2357', 1.6 * S);
        fillPoly(ctx, [[x - w * 0.45 + lean, y - h * 0.5], [x + lean, y - h], [x + w * 0.6 + lean, y - h * 0.52], [x + w * 0.15, y - 1], [x - w * 0.2, y - 1]].map((q) => [q[0], q[1]]), '#c9b5ff', null);
        fillPoly(ctx, [[x + lean, y - h], [x + w * 0.6 + lean, y - h * 0.52], [x + w * 0.15, y - 1], [x + lean * 0.8, y - h * 0.42]].map((q) => [q[0], q[1]]), 'rgba(78,57,160,.55)', null);
        line(ctx, x - w * 0.12 + lean, y - h * 0.92, x - w * 0.03, y - h * 0.3, 'rgba(255,255,255,.72)', 1.4 * S);
      }
      // sparkle
      const sp = this.project(n.x + 0.2, n.y - 0.1, 2.2 + Math.sin(this.time * 2 + n.x) * 0.4);
      this._star(ctx, sp.x + 3 * S, sp.y - 3 * S, 3.8 * S, 'rgba(240,235,255,.9)');
    } else {
      ellipse(ctx, p.x + 4 * S, p.y + 2 * S, 27 * S, 9 * S, 'rgba(44,32,19,.27)');
      // ore ground patch
      ellipse(ctx, p.x, p.y, 25 * S, 10 * S, 'rgba(82,74,61,.28)', 'rgba(66,58,46,.35)', 1.3 * S);
      const lumps = [
        [-14, -1, 11, 10], [2, 3, 14, 12], [15, -2, 10, 9], [-5, -9, 11, 12], [8, -9, 9, 9], [-17, -7, 7, 7], [17, -9, 6, 7], [0, -16, 7, 6],
      ];
      const count = Math.max(3, Math.round(3 + ratio * 5));
      for (let i = 0; i < count; i++) {
        const [dx, dy, w, h] = lumps[i];
        const x = p.x + dx * S, y = p.y + dy * S;
        const hs = h * S * (0.82 + 0.18 * ratio);
        // base rock
        fillPoly(ctx, [[x - w * 1.05, y], [x - w * 0.8, y - hs * 0.58], [x - w * 0.2, y - hs], [x + w * 0.62, y - hs * 0.85], [x + w * 1.05, y - hs * 0.18], [x + w * 0.55, y + hs * 0.14], [x - w * 0.55, y + hs * 0.14]], '#8d989d', '#23343c', 1.5 * S);
        fillPoly(ctx, [[x - w * 0.8, y - hs * 0.58], [x - w * 0.2, y - hs], [x + w * 0.62, y - hs * 0.85], [x + w * 0.05, y - hs * 0.45], [x - w * 0.45, y - hs * 0.35]], '#c7d0ce', null);
        fillPoly(ctx, [[x + w * 0.05, y - hs * 0.45], [x + w * 0.62, y - hs * 0.85], [x + w * 1.05, y - hs * 0.18], [x + w * 0.42, y - hs * 0.08]], 'rgba(83,100,108,.75)', null);
        // ore nuggets
        if (i % 2 === 0 || i === 1) {
          ellipse(ctx, x + w * 0.25, y - hs * 0.45, w * 0.24 * S / S, hs * 0.2, '#f6c15c', '#7a4c12', 1.1 * S, -0.3);
          ellipse(ctx, x - w * 0.3, y - hs * 0.2, w * 0.17, hs * 0.14, '#ffdb8b', '#7a4c12', 1 * S, 0.2);
        }
      }
    }
  }

  _star(ctx, x, y, r, color) {
    ctx.save(); ctx.fillStyle = color; ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU - Math.PI / 2, rr = i % 2 === 0 ? r : r * 0.32;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill(); ctx.restore();
  }

  // -------------------------------------------------------------- buildings
  _drawBuilding(ctx, b, game) {
    const S = this.S, p = this.project(b.x, b.y, 0);
    if (!b.built) { this._drawScaffold(ctx, b, game); return; }
    const hidden = b.team === 'enemy' && !game.fogDisabled && this.fogEnabled && !game.canSeePoint('player', b.x, b.y);
    ctx.save();
    if (hidden) ctx.globalAlpha = 0.9;
    if (b.type === 'turret' || b.type === 'artillery') {
      // Rotating guns and muzzle flashes are drawn live; the emplacement is simple enough.
      ellipse(ctx, p.x + 5 * S, p.y + 3.5 * S, b.radius * this.tw * 0.86, b.radius * this.tw * 0.4, 'rgba(38,28,15,.28)');
      this._drawTurret(ctx, b, game);
    } else {
      const sp = this._getBuildingSprite(b, game);
      ctx.drawImage(sp.canvas, p.x - sp.bx * S, p.y - sp.by * S, sp.w * S, sp.h * S);
      // cheap animated energy pulse on generators (drawn over the cached sprite)
      if (b.type === 'generator') {
        const q = this.project(b.x, b.y, 5.4); const k = 0.65 + 0.35 * Math.sin(this.time * 3.1 + (b.team === 'enemy' ? 1.2 : 0));
        const gr = ctx.createRadialGradient(q.x, q.y, 1, q.x, q.y, 20 * S);
        gr.addColorStop(0, `rgba(160,248,255,${0.35 * k})`); gr.addColorStop(1, 'rgba(160,248,255,0)');
        ctx.fillStyle = gr; ctx.beginPath(); ctx.ellipse(q.x, q.y, 20 * S, 12 * S, 0, 0, TAU); ctx.fill();
      }
    }
    if (b.hitFlash > 0) {
      const top = this.project(b.x, b.y, this._topZ(b));
      ctx.globalCompositeOperation = 'lighter';
      const gr = ctx.createRadialGradient(top.x, top.y + 30 * S, 4, top.x, top.y + 30 * S, b.radius * this.tw * 1.5);
      gr.addColorStop(0, `rgba(255,255,255,${Math.min(0.5, b.hitFlash * 3.2)})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.ellipse(top.x, top.y + 30 * S, b.radius * this.tw * 1.5, b.radius * this.tw * 0.9, 0, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    if (b.hp < b.maxHp - 0.5 || b.type === 'hq') {
      const top = this.project(b.x, b.y, this._topZ(b) + 0.9);
      const frac = clamp(b.hp / b.maxHp, 0, 1);
      const w = (b.type === 'hq' ? 64 : b.type === 'factory' ? 50 : 38) * S;
      const col = frac > 0.5 ? PALETTE[b.team].hp : frac > 0.25 ? '#ffbd52' : '#ff6257';
      this._drawBar(ctx, top.x, top.y, w, frac, col);
    }
    ctx.restore();
  }

  _getBuildingSprite(b, game) {
    const key = b.type + '|' + b.team;
    let sp = this.buildingSprites.get(key);
    if (sp) return sp;
    const spec = BUILDING_SPRITES[b.type];
    const RES = this._spriteRes;
    const c = document.createElement('canvas'); c.width = Math.ceil(spec.w * RES); c.height = Math.ceil(spec.h * RES);
    const g = c.getContext('2d'); g.scale(RES, RES); g.lineJoin = 'round'; g.lineCap = 'round';
    const saved = { S: this.S, tw: this.tw, th: this.th, zh: this.zh, cx: this.cx, cy: this.cy };
    this.S = 1; this.tw = 10.4; this.th = 8.85; this.zh = 7.4; this.cx = 0; this.cy = 0;
    const base = this.project(b.x, b.y, 0);
    this.cx = spec.bx - base.x; this.cy = spec.by - base.y;
    try {
      ellipse(g, spec.bx + 5, spec.by + 3.5, b.radius * 10.4 * 0.86, b.radius * 10.4 * 0.4, 'rgba(38,28,15,.28)');
      this[BUILDING_DRAW[b.type]](g, b, game);
    } finally {
      this.S = saved.S; this.tw = saved.tw; this.th = saved.th; this.zh = saved.zh; this.cx = saved.cx; this.cy = saved.cy;
    }
    sp = { canvas: c, res: RES, w: spec.w, h: spec.h, bx: spec.bx, by: spec.by };
    this.buildingSprites.set(key, sp);
    return sp;
  }

  _topZ(b) {
    switch (b.type) {
      case 'hq': return 16.8; case 'factory': return 9.2; case 'generator': return 6.7; case 'turret': return 5.6;
      case 'artillery': return 6.9; case 'repair': return 6.0; case 'radar': return 9.4; case 'forward': return 5.8;
      case 'lab': return 7.5; default: return 6;
    }
  }

  _drawScaffold(ctx, b, game) {
    const S = this.S, team = game.teams[b.team], P = PALETTE[b.team];
    const p = this.project(b.x, b.y, 0);
    const pr = clamp(b.buildProgress, 0, 1);
    const totalH = ({ hq: 12, factory: 8.2, generator: 6.0, turret: 4.8, repair: 5.2, radar: 7.6, forward: 4.8, lab: 6.6, artillery: 6.0 }[b.type] || 6);
    const w = b.radius * 1.85, d = b.radius * 1.8, h = totalH * (0.28 + pr * 0.72);
    ellipse(ctx, p.x + 4 * S, p.y + 3 * S, b.radius * this.tw * 0.82, b.radius * this.tw * 0.36, 'rgba(38,28,15,.24)');
    // blueprint ghost + frame
    this._box(ctx, b.x, b.y, w, d, 0, 0.5, 'rgba(236,213,168,.65)', 'rgba(102,92,72,.7)', 'rgba(164,143,108,.72)', 1.4);
    // translucent body under construction
    ctx.save(); ctx.globalAlpha *= 0.3;
    this._box(ctx, b.x, b.y, w * 0.9, d * 0.9, 0.5, Math.max(0.4, h), P.primary, P.dark, shade(P.primary, -0.1), 1.2);
    ctx.restore();
    // scaffold posts and cross braces
    const zt = 0.5 + h;
    const offs = [[-w * 0.42, -d * 0.42], [w * 0.42, -d * 0.42], [w * 0.42, d * 0.42], [-w * 0.42, d * 0.42]];
    const posts = offs.map(([ox, oy]) => ({ a: this.project(b.x + ox, b.y + oy, 0), b: this.project(b.x + ox, b.y + oy, zt) }));
    ctx.lineCap = 'round';
    for (const post of posts) { line(ctx, post.a.x, post.a.y, post.b.x, post.b.y, '#20313a', 4.2 * S); line(ctx, post.a.x, post.a.y, post.b.x, post.b.y, pr > 0.98 ? '#ffe29a' : '#e9b25f', 2.2 * S); }
    // braces on south and east faces
    const levels = 3;
    for (let lv = 0; lv < levels; lv++) {
      const v0 = lv / levels, v1 = (lv + 1) / levels;
      for (const [ia, ib] of [[0, 3], [3, 2], [2, 1], [1, 0]]) {
        // connect posts along the visible base perimeter (corners order: back-left, back-right, front-right, front-left)
        const a0 = posts[ia], b0 = posts[ib];
        const z0 = 0.5 + h * v0, z1 = 0.5 + h * v1;
        const aa = this.project(b.x + offs[ia][0], b.y + offs[ia][1], z0), ab = this.project(b.x + offs[ib][0], b.y + offs[ib][1], z0);
        const ba = this.project(b.x + offs[ia][0], b.y + offs[ia][1], z1), bb = this.project(b.x + offs[ib][0], b.y + offs[ib][1], z1);
        const visible = (ia === 3 || ia === 2 || ib === 2 || ib === 3 || ib === 0);
        if (!visible) continue;
        line(ctx, aa.x, aa.y, ab.x, ab.y, 'rgba(27,48,58,.9)', 2.2 * S);
        line(ctx, aa.x, aa.y, bb.x, bb.y, 'rgba(233,178,95,.72)', 1.5 * S);
        line(ctx, ab.x, ab.y, ba.x, ba.y, 'rgba(233,178,95,.45)', 1.2 * S);
        void a0; void b0; void z1;
      }
    }
    // progress bar with percent
    const top = this.project(b.x, b.y, zt + 0.6);
    const crew = b._crew || 0, paused = b.working === false;
    const col = pr >= 1 ? '#8ceaa0' : paused ? '#ffb35c' : '#62e2ef';
    this._drawBar(ctx, top.x, top.y, 48 * S, pr, col, 5 * S);
    ctx.font = `${Math.max(9, Math.round(10 * S))}px "Russo One", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3 * S; ctx.strokeStyle = 'rgba(10,22,28,.9)'; ctx.fillStyle = paused ? '#ffcb8a' : '#fdf3dc';
    const label = Math.round(pr * 100) + '%';
    ctx.strokeText(label, top.x, top.y - 6 * S); ctx.fillText(label, top.x, top.y - 6 * S);
    // tiny worker status dots
    for (let i = 0; i < b.desiredWorkers; i++) ellipse(ctx, top.x - (b.desiredWorkers - 1) * 4 * S + i * 8 * S, top.y + 10 * S, 2.6 * S, 2.6 * S, i < crew ? '#ffe09a' : 'rgba(15,30,38,.8)', '#243942', 1 * S);
    if (paused && crew === 0) {
      ctx.font = `${Math.max(8, Math.round(8.5 * S))}px Rubik, sans-serif`; ctx.fillStyle = '#ffcf95'; ctx.strokeStyle = 'rgba(10,22,28,.9)'; ctx.lineWidth = 3 * S; ctx.textBaseline = 'top';
      const msg = b.team === 'player' ? (b.workers && b.workers.length ? '⏸' : '…') : '';
      if (msg) { ctx.strokeText(msg, top.x, top.y + 14 * S); ctx.fillText(msg, top.x, top.y + 14 * S); }
    }
  }

  _drawHQ(ctx, b, game) {
    const S = this.S, P = PALETTE[b.team], x = b.x, y = b.y, tm = this.time;
    const F = (fn) => (u, v) => fn(u, v);
    // front ramp
    const r0 = this.project(x - 2.1, y + 3.65, 0), r1 = this.project(x + 2.1, y + 3.65, 0), r2 = this.project(x + 3.0, y + 6.5, 0), r3 = this.project(x - 3.0, y + 6.5, 0);
    fillPoly(ctx, [[r3.x, r3.y], [r2.x, r2.y], [r1.x, r1.y], [r0.x, r0.y]], 'rgba(64,54,40,.3)', null);
    for (let i = 0; i < 4; i++) {
      const t0 = i / 4, t1 = t0 + 0.11;
      const a = { x: lerp(r3.x, r2.x, t0), y: lerp(r3.y, r2.y, t0) }, c2 = { x: lerp(r3.x, r2.x, t1), y: lerp(r3.y, r2.y, t1) };
      const d2 = { x: lerp(r0.x, r1.x, t0), y: lerp(r0.y, r1.y, t0) }, e2 = { x: lerp(r0.x, r1.x, t1), y: lerp(r0.y, r1.y, t1) };
      fillPoly(ctx, [[a.x, a.y], [c2.x, c2.y], [e2.x, e2.y], [d2.x, d2.y]], i % 2 ? 'rgba(255,206,110,.52)' : 'rgba(35,45,50,.5)', null);
    }
    // shoulder towers
    this._box(ctx, x - 3.65, y - 0.2, 2.4, 5.0, 0, 5.6, P.light, P.dark, P.primary);
    this._box(ctx, x + 3.65, y - 0.2, 2.2, 4.6, 0, 5.0, P.primary, shade(P.dark, -0.1), P.dark);
    // shoulder details: glowing strips and cream caps
    for (const [bx, w, h, sgn] of [[x - 3.65, 2.4, 5.6, -1], [x + 3.65, 2.2, 5.0, 1]]) {
      const fs = F((u, v) => this._faceS(bx, y - 0.2, w, sgn < 0 ? 5.0 : 4.6, 0, h, u, v));
      this._faceRect(ctx, fs, 0.34, 0.66, 0.2, 0.82, P.deep, OUT, 1.2 * S);
      this._faceRect(ctx, fs, 0.42, 0.58, 0.28, 0.5, `rgba(108,245,255,${0.55 + 0.25 * Math.sin(tm * 2.2 + sgn)})`, null);
      this._faceRect(ctx, fs, 0.42, 0.58, 0.58, 0.76, `rgba(255,224,160,${0.6 + 0.2 * Math.sin(tm * 1.8)})`, null);
      this._faceRect(ctx, fs, 0.08, 0.28, 0.3, 0.72, P.cream, OUT, 1.1 * S);
      this._faceRect(ctx, fs, 0.72, 0.92, 0.3, 0.72, P.cream, OUT, 1.1 * S);
      this._faceRect(ctx, fs, 0.0, 1, 0.84, 1.0, P.cream, OUT, 1.3 * S);
      this._faceRect(ctx, fs, 0.12, 0.88, 0.04, 0.12, 'rgba(20,35,43,.55)', null);
    }
    // main keep
    const bw = 8.6, bd = 7.4, bh = 4.25;
    this._box(ctx, x, y, bw, bd, 0, bh, P.primary, P.dark, shade(P.primary, -0.13));
    const fs = F((u, v) => this._faceS(x, y, bw, bd, 0, bh, u, v));
    const fe = F((u, v) => this._faceE(x, y, bw, bd, 0, bh, u, v));
    // gate
    this._faceRect(ctx, fs, 0.30, 0.70, 0.0, 0.74, P.deep, OUT, 1.8 * S);
    this._faceRect(ctx, fs, 0.33, 0.67, 0.03, 0.58, shade(P.dark, 0.12), null);
    for (let i = 0; i < 3; i++) {
      const v = 0.12 + i * 0.15;
      this._faceRect(ctx, fs, 0.355, 0.645, v, v + 0.075, `rgba(112,246,255,${0.62 + 0.2 * Math.sin(tm * 2.4 + i)})`, null);
    }
    this._faceRect(ctx, fs, 0.28, 0.72, 0.74, 0.84, P.cream, OUT, 1.4 * S);
    this._faceRect(ctx, fs, 0.31, 0.69, 0.0, 0.075, '#f6c35a', OUT, 1 * S);
    for (let i = 0; i < 7; i++) this._faceRect(ctx, fs, 0.32 + i * 0.053, 0.345 + i * 0.053, 0.012, 0.064, '#2c2b26', null);
    // side panels
    for (const [u0, u1] of [[0.055, 0.25], [0.75, 0.945]]) {
      this._faceRect(ctx, fs, u0, u1, 0.2, 0.8, P.cream, OUT, 1.3 * S);
      this._faceRect(ctx, fs, u0 + 0.03, u1 - 0.03, 0.53, 0.76, P.light, OUT, 1 * S);
      for (let k = 0; k < 3; k++) ellipse(ctx, lerp(fs(u0, 0.58).x, fs(u1, 0.58).x, (k + 1) / 4), fs(u0, 0.38).y, 1.3 * S, 1.3 * S, P.dark);
    }
    // east side
    this._faceRect(ctx, fe, 0.12, 0.88, 0.18, 0.72, P.creamDark, OUT, 1.3 * S);
    for (let i = 0; i < 4; i++) this._faceRect(ctx, fe, 0.2 + i * 0.145, 0.28 + i * 0.145, 0.3, 0.6, P.deep, null);
    // mid tier
    const mw = 6.1, md = 5.3, mb = 4.25, mh = 3.8;
    this._box(ctx, x, y, mw, md, mb, mh, P.cream, P.creamDark, P.cream);
    const ms = F((u, v) => this._faceS(x, y, mw, md, mb, mh, u, v));
    const me = F((u, v) => this._faceE(x, y, mw, md, mb, mh, u, v));
    this._faceRect(ctx, ms, 0.1, 0.9, 0.08, 0.2, P.primary, OUT, 1.2 * S);
    for (let i = 0; i < 4; i++) {
      this._faceRect(ctx, ms, 0.13 + i * 0.135, 0.235 + i * 0.135, 0.38, 0.72, `rgba(111,242,252,${0.66 + 0.18 * Math.sin(tm * 2 + i)})`, OUT, 1.1 * S);
    }
    this._faceRect(ctx, ms, 0.39, 0.61, 0.28, 0.8, P.primary, OUT, 1.2 * S);
    ellipse(ctx, ms(0.5, 0.55).x, ms(0.5, 0.55).y, 3.4 * S, 3.4 * S, P.cream, OUT, 1.2 * S);
    ellipse(ctx, ms(0.5, 0.55).x, ms(0.5, 0.55).y, 1.5 * S, 1.5 * S, P.glow);
    for (let i = 0; i < 3; i++) this._faceRect(ctx, me, 0.14 + i * 0.26, 0.3 + i * 0.26, 0.3, 0.68, P.dark, OUT, 1.1 * S);
    // rim
    this._box(ctx, x, y, mw + 0.5, md + 0.5, mb + mh - 0.08, 0.45, P.cream, P.creamDark, shade(P.creamDark, -0.05), 1.5);
    // top tower
    const tw = 3.5, td = 3.1, tb = mb + mh + 0.35;
    this._box(ctx, x - 0.25, y - 0.2, tw, td, tb, 3.05, P.primary, P.dark, shade(P.primary, -0.12));
    const ts = F((u, v) => this._faceS(x - 0.25, y - 0.2, tw, td, tb, 3.05, u, v));
    const te = F((u, v) => this._faceE(x - 0.25, y - 0.2, tw, td, tb, 3.05, u, v));
    for (let i = 0; i < 3; i++) this._faceRect(ctx, ts, 0.14 + i * 0.27, 0.32 + i * 0.27, 0.34, 0.72, P.deep, OUT, 1.1 * S);
    for (let i = 0; i < 3; i++) this._faceRect(ctx, ts, 0.18 + i * 0.27, 0.28 + i * 0.27, 0.44, 0.62, `rgba(116,244,255,${0.6 + 0.25 * Math.sin(tm * 2.5 + i * 1.3)})`, null);
    this._faceRect(ctx, te, 0.24, 0.76, 0.35, 0.65, P.cream, OUT, 1.1 * S);
    this._box(ctx, x - 0.25, y - 0.2, tw + 0.55, td + 0.55, tb + 3.05, 0.55, P.cream, P.creamDark, P.creamDark, 1.6);
    // radar dish on top
    const capTop = this.project(x - 0.25, y - 0.2, tb + 3.6);
    line(ctx, capTop.x, capTop.y, capTop.x - 1 * S, capTop.y - 23 * S, OUT, 3.6 * S);
    line(ctx, capTop.x, capTop.y, capTop.x - 1 * S, capTop.y - 23 * S, P.cream, 1.8 * S);
    const dishX = capTop.x - 8 * S, dishY = capTop.y - 24 * S;
    const tilt = -0.62 + Math.sin(tm * 0.9) * 0.25;
    ctx.save(); ctx.translate(dishX, dishY); ctx.rotate(tilt);
    ellipse(ctx, 0, 0, 12.5 * S, 7.2 * S, P.cream, OUT, 2 * S, 0);
    ellipse(ctx, 1.5 * S, 1 * S, 8.2 * S, 4.2 * S, P.creamDark, null, 0, 0);
    line(ctx, 0, 0, 9 * S, -1.5 * S, OUT, 2.2 * S); ellipse(ctx, 9.5 * S, -1.8 * S, 2.2 * S, 2.2 * S, P.glow, OUT, 1.1 * S);
    ctx.restore();
    // flagpole
    const fp = this.project(x + 3.5, y - 0.4, 5.6);
    line(ctx, fp.x, fp.y, fp.x, fp.y - 34 * S, OUT, 3.4 * S); line(ctx, fp.x, fp.y, fp.x, fp.y - 34 * S, P.cream, 1.7 * S);
    const wav = Math.sin(tm * 4.4) * 2.8 * S, wv2 = Math.sin(tm * 4.4 + 1.1) * 1.8 * S;
    fillPoly(ctx, [[fp.x + 1 * S, fp.y - 34 * S], [fp.x + 17 * S, fp.y - 32 * S + wav], [fp.x + 15 * S, fp.y - 23 * S + wav * 0.6], [fp.x + 1 * S, fp.y - 24 * S]], P.primary, OUT, 1.5 * S);
    fillPoly(ctx, [[fp.x + 7.5 * S, fp.y - 31.4 * S], [fp.x + 10 * S, fp.y - 28.6 * S + wav * 0.2], [fp.x + 7.5 * S, fp.y - 26.2 * S]], P.cream, null);
    void wv2;
  }

  _drawFactory(ctx, b, game) {
    const S = this.S, P = PALETTE[b.team], x = b.x, y = b.y, tm = this.time;
    const team = game.teams[b.team];
    const active = b.built && team.queue.length > 0;
    // conveyor apron with moving chevrons
    const r0 = this.project(x - 2.3, y + 3.3, 0), r1 = this.project(x + 2.3, y + 3.3, 0), r2 = this.project(x + 2.9, y + 6.1, 0), r3 = this.project(x - 2.9, y + 6.1, 0);
    fillPoly(ctx, [[r3.x, r3.y], [r2.x, r2.y], [r1.x, r1.y], [r0.x, r0.y]], '#37464c', OUT, 1.6 * S);
    ctx.save(); poly(ctx, [[r3.x, r3.y], [r2.x, r2.y], [r1.x, r1.y], [r0.x, r0.y]]); ctx.clip();
    for (let i = 0; i < 5; i++) {
      const t = ((i / 5) + (tm * (active ? 0.35 : 0.0))) % 1;
      const a = { x: lerp(r0.x, r3.x, t), y: lerp(r0.y, r3.y, t) }, c2 = { x: lerp(r1.x, r2.x, t), y: lerp(r1.y, r2.y, t) };
      line(ctx, a.x, a.y, c2.x, c2.y, active ? 'rgba(110,240,250,.55)' : 'rgba(168,180,182,.25)', 3 * S);
    }
    ctx.restore();
    // side conveyor rail lights
    line(ctx, r0.x, r0.y, r3.x, r3.y, P.creamDark, 2.2 * S); line(ctx, r1.x, r1.y, r2.x, r2.y, P.creamDark, 2.2 * S);
    // crane on the right
    const cA = this.project(x + 3.2, y + 1.0, 0), cB = this.project(x + 3.2, y + 1.0, 7.4);
    line(ctx, cA.x, cA.y, cB.x, cB.y, OUT, 4.6 * S); line(ctx, cA.x, cA.y, cB.x, cB.y, P.cream, 2.4 * S);
    const cC = this.project(x + 5.4, y + 2.9, 7.2);
    line(ctx, cB.x, cB.y, cC.x, cC.y, OUT, 4.2 * S); line(ctx, cB.x, cB.y, cC.x, cC.y, P.creamDark, 2.1 * S);
    line(ctx, cC.x, cC.y, cC.x, cC.y + (24 + Math.sin(tm * 2) * 4) * S, OUT, 2.6 * S);
    line(ctx, cC.x, cC.y, cC.x, cC.y + (24 + Math.sin(tm * 2) * 4) * S, P.metal, 1.3 * S);
    ellipse(ctx, cC.x, cC.y + 27 * S + Math.sin(tm * 2) * 4 * S, 4.2 * S, 3.4 * S, P.dark, OUT, 1.3 * S);
    // main hall
    const w = 6.6, d = 5.6, h = 4.05;
    this._box(ctx, x, y, w, d, 0, h, P.primary, P.dark, shade(P.primary, -0.15));
    const fs = (u, v) => this._faceS(x, y, w, d, 0, h, u, v);
    const fe = (u, v) => this._faceE(x, y, w, d, 0, h, u, v);
    // south face – big gate
    this._faceRect(ctx, fs, 0.26, 0.74, 0.0, 0.82, P.cream, OUT, 1.7 * S);
    this._faceRect(ctx, fs, 0.30, 0.70, 0.0, 0.66, P.deep, OUT, 1.5 * S);
    // inner glow
    const glowA = active ? 0.72 + 0.2 * Math.sin(tm * 5) : 0.28;
    this._faceRect(ctx, fs, 0.33, 0.67, 0.05, 0.34, `rgba(111,243,255,${glowA * 0.55})`, null);
    this._faceRect(ctx, fs, 0.33, 0.67, 0.35, 0.52, `rgba(255,209,112,${active ? 0.55 + 0.2 * Math.sin(tm * 3.5) : 0.18})`, null);
    // shutter teeth
    for (let i = 0; i < 5; i++) this._faceRect(ctx, fs, 0.30 + i * 0.08, 0.34 + i * 0.08, 0.62, 0.69, P.creamDark, OUT, 1 * S);
    // hazard sill
    this._faceRect(ctx, fs, 0.27, 0.73, 0.0, 0.075, '#f6c35a', OUT, 1 * S);
    for (let i = 0; i < 7; i++) this._faceRect(ctx, fs, 0.28 + i * 0.062, 0.31 + i * 0.062, 0.01, 0.065, '#2b2b27', null);
    // side cream panels with rivets
    for (const [u0, u1] of [[0.04, 0.22], [0.78, 0.96]]) {
      this._faceRect(ctx, fs, u0, u1, 0.22, 0.76, P.cream, OUT, 1.3 * S);
      this._faceRect(ctx, fs, u0 + 0.03, u1 - 0.03, 0.48, 0.7, P.light, OUT, 1 * S);
    }
    // east face details: vents & pipes
    this._faceRect(ctx, fe, 0.12, 0.88, 0.44, 0.8, P.creamDark, OUT, 1.3 * S);
    for (let i = 0; i < 5; i++) this._faceRect(ctx, fe, 0.19 + i * 0.13, 0.25 + i * 0.13, 0.52, 0.72, P.deep, null);
    // roof sawtooth and skylights
    this._box(ctx, x - 1.6, y - 0.6, 2.5, 3.8, h, 0.85, P.cream, P.creamDark, P.cream, 1.5);
    this._box(ctx, x + 1.25, y - 0.6, 2.5, 3.8, h, 0.85, P.cream, P.creamDark, P.cream, 1.5);
    for (let i = 0; i < 2; i++) {
      const rx0 = x - 2.3 + i * 3.1;
      for (let k = 0; k < 3; k++) {
        const p = this.project(rx0 + 0.5 + k * 0.62, y + 0.9, h + 0.88);
        ctx.save(); ctx.translate(p.x, p.y); ctx.transform(1, 0.075, -0.55, 0.58, 0, 0);
        const g = ctx.createLinearGradient(0, 0, 0, 1); g.addColorStop(0, `rgba(114,241,250,${active ? 0.8 : 0.35})`); g.addColorStop(1, 'rgba(32,74,84,.55)');
        ctx.fillStyle = g; rrect(ctx, -3.0 * S, -3.0 * S, 6.0 * S, 6.0 * S, 1.2 * S); ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.1 * S; ctx.stroke();
        ctx.restore();
      }
    }
    // chimney
    this._box(ctx, x - 2.45, y - 2.0, 1.15, 1.15, h, 3.1, P.metal, P.metalDark, shade(P.metal, -0.08), 1.5);
    this._box(ctx, x - 2.45, y - 2.0, 1.5, 1.5, h + 3.1, 0.38, P.cream, P.creamDark, P.creamDark, 1.4);
    // top emblem (gear)
    const em = this.project(x + 0.9, y + 2.15, h + 0.02);
    void em;
  }

  _drawGenerator(ctx, b, game) {
    const S = this.S, P = PALETTE[b.team], x = b.x, y = b.y, tm = this.time;
    const pulse = 0.72 + 0.28 * Math.sin(tm * 3.1 + (b.team === 'enemy' ? 1.2 : 0));
    // halo
    const halo = this.project(x, y, 4.6);
    const gr = ctx.createRadialGradient(halo.x, halo.y, 3, halo.x, halo.y, 34 * S);
    gr.addColorStop(0, `rgba(110,241,255,${0.22 * pulse})`); gr.addColorStop(1, 'rgba(110,241,255,0)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.ellipse(halo.x, halo.y, 34 * S, 26 * S, 0, 0, TAU); ctx.fill();
    const w = 4.4, d = 4.0, h = 2.35;
    this._box(ctx, x, y, w, d, 0, h, P.primary, P.dark, shade(P.primary, -0.13));
    const fs = (u, v) => this._faceS(x, y, w, d, 0, h, u, v);
    const fe = (u, v) => this._faceE(x, y, w, d, 0, h, u, v);
    // big cream panel with bolt icon on south face
    this._faceRect(ctx, fs, 0.12, 0.88, 0.15, 0.86, P.cream, OUT, 1.4 * S);
    this._faceRect(ctx, fs, 0.16, 0.84, 0.2, 0.8, P.dark, OUT, 1.1 * S);
    const bolt = [[0.55, 0.76], [0.4, 0.52], [0.5, 0.52], [0.43, 0.25], [0.63, 0.55], [0.52, 0.55], [0.61, 0.76]].map(([u, v]) => { const q = fs(u, v); return [q.x, q.y]; });
    fillPoly(ctx, bolt, `rgba(255,224,112,${0.8 + 0.2 * pulse})`, '#4b3608', 1.3 * S);
    // hazard base
    this._faceRect(ctx, fs, 0.02, 0.98, 0.02, 0.12, '#2a2d2c', null);
    for (let i = 0; i < 7; i++) this._faceRect(ctx, fs, 0.04 + i * 0.135, 0.1 + i * 0.135, 0.025, 0.11, i % 2 ? '#f4bf52' : '#f4bf52', null);
    // east vents
    for (let i = 0; i < 3; i++) this._faceRect(ctx, fe, 0.18 + i * 0.23, 0.34 + i * 0.23, 0.25, 0.72, P.creamDark, OUT, 1.1 * S);
    // top metal deck
    const pt = this.project(x, y, h);
    ctx.save(); ctx.translate(pt.x, pt.y); ctx.transform(1, 0.075, -0.55, 0.58, 0, 0);
    ctx.fillStyle = P.metalDark; rrect(ctx, -20 * S, -18 * S, 40 * S, 36 * S, 4 * S); ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.5 * S; ctx.stroke();
    for (let i = 0; i < 4; i++) { ctx.fillStyle = 'rgba(22,35,42,.65)'; rrect(ctx, -16 * S + i * 8.6 * S, -15 * S, 4.2 * S, 30 * S, 1.4 * S); ctx.fill(); }
    ctx.restore();
    // glowing coil stack
    this._cyl(ctx, x, y, 1.35, h, 1.05, P.metalDark, P.creamDark, 'rgba(255,255,255,.2)', 1.6);
    this._cyl(ctx, x, y, 1.05, h + 1.05, 1.05, P.metalDark, P.metal, 'rgba(122,244,252,.55)', 1.5);
    for (let i = 0; i < 4; i++) {
      const q = this.project(x, y, h + 1.25 + i * 0.48);
      ellipse(ctx, q.x, q.y, 10.8 * S, 5.1 * S, 'rgba(20,38,46,.85)', OUT, 1.8 * S);
      ellipse(ctx, q.x, q.y, 8.2 * S, 3.5 * S, `rgba(106,242,252,${0.5 + 0.45 * pulse})`, null);
    }
    const cap = this.project(x, y, h + 3.1);
    ellipse(ctx, cap.x, cap.y, 7.2 * S, 3.3 * S, P.cream, OUT, 1.7 * S);
    ellipse(ctx, cap.x, cap.y - 1.2 * S, 3.6 * S, 1.8 * S, `rgba(255,255,255,${0.55 + 0.3 * pulse})`);
    // lightning sparks
    if (Math.random() < 0.25) { const ang = Math.random() * TAU; this._star(ctx, cap.x + Math.cos(ang) * 13 * S, cap.y - 8 * S - Math.random() * 12 * S, 2.8 * S, 'rgba(214,252,255,.9)'); }
  }

  _drawTurret(ctx, b, game) {
    const S = this.S, P = PALETTE[b.team], x = b.x, y = b.y, tm = this.time;
    const art = b.type === 'artillery';
    const def = BUILDING_CATALOG[b.type];
    const tmAt = b.targetId ? game.entity(b.targetId) : null;
    let ang = b.aimAngle != null ? b.aimAngle : (b.team === 'player' ? 0 : Math.PI);
    if (tmAt) ang = Math.atan2(tmAt.y - y, tmAt.x - x);
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const w = art ? 4.35 : 3.9, d = art ? 4.45 : 3.6, h = art ? 1.25 : 1.08;
    this._box(ctx, x, y, w, d, 0, h, P.primary, P.dark, shade(P.primary, -0.13));
    const fs = (u, v) => this._faceS(x, y, w, d, 0, h, u, v);
    // hazard/cream trim
    this._faceRect(ctx, fs, 0.06, 0.94, 0.3, 0.78, P.cream, OUT, 1.2 * S);
    for (let i = 0; i < 4; i++) this._faceRect(ctx, fs, 0.2 + i * 0.17, 0.27 + i * 0.17, 0.08, 0.66, P.deep, OUT, 1 * S);
    this._faceRect(ctx, fs, 0.04, 0.96, 0.0, 0.11, '#f5c159', OUT, 1 * S);
    for (let i = 0; i < 7; i++) this._faceRect(ctx, fs, 0.06 + i * 0.13, 0.12 + i * 0.13, 0.015, 0.095, '#292a27', null);
    // ring mount
    this._cyl(ctx, x, y, art ? 1.7 : 1.5, h, 0.55, P.dark, P.light, 'rgba(255,255,255,.22)', 1.4);
    const pivot = this.project(x, y, h + 0.9);
    if (art) {
      // support cradle
      line(ctx, pivot.x - 12 * S, pivot.y + 8 * S, pivot.x, pivot.y, OUT, 4.4 * S); line(ctx, pivot.x + 12 * S, pivot.y + 8 * S, pivot.x, pivot.y, OUT, 4.4 * S);
      line(ctx, pivot.x - 12 * S, pivot.y + 8 * S, pivot.x, pivot.y, P.creamDark, 2.3 * S); line(ctx, pivot.x + 12 * S, pivot.y + 8 * S, pivot.x, pivot.y, P.creamDark, 2.3 * S);
      const bs = this.project(x + cos * 0.8, y + sin * 0.8, h + 1.1);
      const be = this.project(x + cos * 7.1, y + sin * 7.1, h + 6.2);
      line(ctx, bs.x, bs.y, be.x, be.y, OUT, 8.2 * S);
      line(ctx, bs.x, bs.y, be.x, be.y, P.metalDark, 4.8 * S);
      line(ctx, lerp(bs.x, be.x, 0.18), lerp(bs.y, be.y, 0.18), lerp(bs.x, be.x, 0.32), lerp(bs.y, be.y, 0.32), P.cream, 5.6 * S);
      line(ctx, lerp(bs.x, be.x, 0.84), lerp(bs.y, be.y, 0.84), lerp(bs.x, be.x, 0.92), lerp(bs.y, be.y, 0.92), P.cream, 6.4 * S);
      ellipse(ctx, pivot.x, pivot.y, 10.5 * S, 9 * S, P.primary, OUT, 2.2 * S);
      ellipse(ctx, pivot.x - 2 * S, pivot.y - 2 * S, 5.5 * S, 4 * S, P.light, null, 0, -0.3);
      ellipse(ctx, pivot.x, pivot.y, 3 * S, 2.6 * S, P.glow, OUT, 1.2 * S);
      if (b.muzzle > 0) {
        const r = (b.muzzle / 0.16) * 16 * S;
        this._star(ctx, be.x, be.y, r + 5 * S, 'rgba(255,232,170,.95)');
        const g2 = ctx.createRadialGradient(be.x, be.y, 1, be.x, be.y, 28 * S); g2.addColorStop(0, 'rgba(255,241,195,.9)'); g2.addColorStop(1, 'rgba(255,170,60,0)');
        ctx.fillStyle = g2; ctx.beginPath(); ctx.arc(be.x, be.y, 28 * S, 0, TAU); ctx.fill();
      }
    } else {
      // turret dome
      const domeC = pivot;
      const bs = this.project(x + cos * 0.5, y + sin * 0.5, h + 1.15);
      const be = this.project(x + cos * 4.9, y + sin * 4.9, h + 1.2);
      line(ctx, bs.x, bs.y, be.x, be.y, OUT, 6.4 * S);
      line(ctx, bs.x, bs.y, be.x, be.y, P.dark, 3.6 * S);
      line(ctx, lerp(bs.x, be.x, 0.86), lerp(bs.y, be.y, 0.86), be.x, be.y, P.cream, 4.8 * S);
      ellipse(ctx, domeC.x, domeC.y, 11.5 * S, 9.6 * S, P.primary, OUT, 2.2 * S);
      ellipse(ctx, domeC.x - 2 * S, domeC.y - 2.5 * S, 7.4 * S, 5.2 * S, P.light, null, 0, -0.25);
      ellipse(ctx, domeC.x, domeC.y, 4.6 * S, 3.8 * S, P.cream, OUT, 1.5 * S);
      ellipse(ctx, domeC.x + cos * 2.4 * S, domeC.y + sin * 1.9 * S, 2.2 * S, 1.8 * S, P.glow, OUT, 1.1 * S);
      if (b.muzzle > 0) {
        const r = (b.muzzle / 0.16) * 11 * S;
        this._star(ctx, be.x, be.y, r + 4 * S, 'rgba(214,252,255,.95)');
      }
    }
    // status led
    const led = this.project(x - 1.3, y + (art ? 1.8 : 1.4), h + 0.25);
    ellipse(ctx, led.x, led.y, 2.2 * S, 2.2 * S, def && b.working !== false ? '#8ff3a9' : '#ffd277', OUT, 1 * S);
    void tm;
  }

  _drawRepair(ctx, b, game) {
    const S = this.S, P = PALETTE[b.team], x = b.x, y = b.y, tm = this.time;
    const w = 5.0, d = 4.6;
    // base deck
    this._box(ctx, x, y, w, d, 0, 1.5, P.metalDark, P.dark, shade(P.primary, -0.2));
    const fs = (u, v) => this._faceS(x, y, w, d, 0, 1.5, u, v);
    this._faceRect(ctx, fs, 0.1, 0.9, 0.16, 0.84, P.deep, OUT, 1.2 * S);
    this._faceRect(ctx, fs, 0.16, 0.84, 0.25, 0.66, `rgba(111,241,251,${b._repairActive ? 0.5 + 0.2 * Math.sin(tm * 4) : 0.2})`, null);
    // back wall
    this._box(ctx, x, y - 1.4, 4.6, 1.0, 1.5, 2.8, P.primary, P.dark, P.dark, 1.5);
    // central bay glow
    const bay = this.project(x, y + 0.3, 1.55);
    ellipse(ctx, bay.x, bay.y, 15 * S, 7 * S, b._repairActive ? 'rgba(111,238,170,.35)' : 'rgba(20,38,45,.45)', OUT, 1.2 * S);
    // pillars
    for (const dx of [-2.05, 2.05]) {
      this._box(ctx, x + dx, y + 1.8, 0.85, 0.95, 0, 4.1, P.cream, P.creamDark, P.cream, 1.5);
      const fp = this.project(x + dx, y + 1.8, 4.1);
      this._box(ctx, x + dx, y + 1.8, 1.05, 1.15, 4.1, 0.4, P.primary, P.dark, P.dark, 1.4);
      void fp;
    }
    // side tool cabinet
    this._box(ctx, x + 2.5, y - 0.6, 1.1, 1.8, 0, 2.1, P.metal, P.metalDark, shade(P.primary, -0.2), 1.4);
    // roof
    this._box(ctx, x, y, 5.75, 4.9, 4.15, 0.62, P.cream, P.creamDark, P.cream, 1.7);
    // cross emblem on roof (two bars in top plane)
    const c = this.project(x, y, 4.8);
    const bar = (a, b2, col) => { const p0 = this.project(x - a, y - b2, 4.8), p1 = this.project(x + a, y - b2, 4.8), p2 = this.project(x + a, y + b2, 4.8), p3 = this.project(x - a, y + b2, 4.8); fillPoly(ctx, [[p0.x, p0.y], [p1.x, p1.y], [p2.x, p2.y], [p3.x, p3.y]], col, OUT, 1.5 * S); };
    const pulse = b._repairActive ? 0.76 + 0.24 * Math.sin(tm * 4.5) : 0.55;
    bar(1.65, 0.55, `rgba(92,224,134,${pulse})`); bar(0.55, 1.65, `rgba(92,224,134,${pulse})`);
    // roof edge light strips
    for (let i = 0; i < 4; i++) { const q = this.project(x - 1.9 + i * 1.25, y + 2.46, 4.2); ellipse(ctx, q.x, q.y, 2.2 * S, 1.6 * S, b._repairActive ? '#92f2b0' : P.glow, OUT, 1 * S); }
    void c;
    // floating cross when working
    if (b._repairActive) {
      const bob = Math.sin(tm * 3) * 3 * S;
      const top = this.project(x, y, 6.5);
      this._plusShape(ctx, top.x + 8 * S, top.y + bob, 6 * S, 'rgba(140,238,170,.9)');
    }
  }

  _plusShape(ctx, x, y, r, color) {
    ctx.save(); ctx.fillStyle = color; ctx.strokeStyle = 'rgba(15,35,28,.75)'; ctx.lineWidth = Math.max(1, r * 0.22);
    rrect(ctx, x - r * 1.15, y - r * 0.36, r * 2.3, r * 0.72, r * 0.18); ctx.fill(); ctx.stroke();
    rrect(ctx, x - r * 0.36, y - r * 1.15, r * 0.72, r * 2.3, r * 0.18); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  _drawRadar(ctx, b, game) {
    const S = this.S, P = PALETTE[b.team], x = b.x, y = b.y, tm = this.time;
    this._box(ctx, x, y, 3.4, 3.1, 0, 1.85, P.primary, P.dark, shade(P.primary, -0.14));
    const fs = (u, v) => this._faceS(x, y, 3.4, 3.1, 0, 1.85, u, v);
    this._faceRect(ctx, fs, 0.14, 0.86, 0.18, 0.82, P.cream, OUT, 1.2 * S);
    this._faceRect(ctx, fs, 0.24, 0.54, 0.36, 0.64, P.deep, OUT, 1.1 * S);
    for (let i = 0; i < 3; i++) { const q = fs(0.7, 0.3 + i * 0.16); ellipse(ctx, q.x, q.y, 1.9 * S, 1.9 * S, i === 0 ? '#8df3a9' : P.glow, OUT, 0.8 * S); }
    // lattice mast
    const z0 = 1.85, z1 = 6.1;
    const corners = [[-0.62, -0.62], [0.62, -0.62], [0.62, 0.62], [-0.62, 0.62]];
    for (let i = 0; i < 4; i++) {
      const a = this.project(x + corners[i][0], y + corners[i][1], z0), c2 = this.project(x + corners[i][0] * 0.6, y + corners[i][1] * 0.6, z1);
      line(ctx, a.x, a.y, c2.x, c2.y, OUT, 3.8 * S); line(ctx, a.x, a.y, c2.x, c2.y, i % 2 ? P.creamDark : P.cream, 2 * S);
    }
    for (let lv = 1; lv <= 3; lv++) {
      const z = z0 + ((z1 - z0) * lv) / 4;
      for (let i = 0; i < 4; i++) {
        const a = this.project(x + corners[i][0] * (1 - lv * 0.1), y + corners[i][1] * (1 - lv * 0.1), z);
        const b2 = this.project(x + corners[(i + 1) % 4][0] * (1 - lv * 0.1), y + corners[(i + 1) % 4][1] * (1 - lv * 0.1), z);
        line(ctx, a.x, a.y, b2.x, b2.y, 'rgba(24,42,50,.85)', 2.4 * S); line(ctx, a.x, a.y, b2.x, b2.y, P.metal, 1.2 * S);
        if (lv < 3) {
          const b3 = this.project(x + corners[(i + 1) % 4][0] * (1 - (lv + 1) * 0.1), y + corners[(i + 1) % 4][1] * (1 - (lv + 1) * 0.1), z + (z1 - z0) / 4);
          line(ctx, a.x, a.y, b3.x, b3.y, 'rgba(233,178,95,.7)', 1.2 * S);
        }
      }
    }
    // rotating dish
    const top = this.project(x, y, z1 + 0.55);
    const spin = tm * 1.15;
    const ox = Math.cos(spin) * 4.6 * S, oy = Math.sin(spin) * 2.2 * S;
    line(ctx, top.x, top.y + 5 * S, top.x + ox, top.y + oy, OUT, 4.2 * S); line(ctx, top.x, top.y + 5 * S, top.x + ox, top.y + oy, P.creamDark, 2.2 * S);
    ctx.save(); ctx.translate(top.x + ox, top.y + oy - 2 * S); ctx.rotate(-0.55 + Math.sin(spin) * 0.12);
    ellipse(ctx, 0, 0, 14 * S, 8.2 * S, P.cream, OUT, 2.1 * S);
    ellipse(ctx, -1.4 * S, 0.4 * S, 9.8 * S, 5.3 * S, P.creamDark, null);
    ellipse(ctx, -2 * S, 0.8 * S, 6 * S, 3 * S, P.primary, null);
    line(ctx, 0, 0, 11.5 * S, -3.6 * S, OUT, 2.6 * S); ellipse(ctx, 12 * S, -3.9 * S, 2.8 * S, 2.8 * S, P.glow, OUT, 1.2 * S);
    ctx.restore();
    // emitting arcs
    const phase = (tm * 0.7) % 1;
    for (let i = 0; i < 2; i++) {
      const u = (phase + i * 0.5) % 1, r = (10 + u * 20) * S;
      ctx.save(); ctx.globalAlpha = (1 - u) * 0.55; ctx.strokeStyle = P.glow; ctx.lineWidth = 1.8 * S; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(top.x + ox, top.y + oy - 2 * S, r, -2.3, -0.85); ctx.stroke();
      ctx.beginPath(); ctx.arc(top.x + ox, top.y + oy - 2 * S, r, 0.85, 2.3); ctx.stroke();
      ctx.restore();
    }
  }

  _drawForward(ctx, b, game) {
    const S = this.S, P = PALETTE[b.team], x = b.x, y = b.y, tm = this.time;
    // sandbags / crates
    for (let i = 0; i < 5; i++) {
      const q = this.project(x - 2.7 + i * 0.48, y + 2.0 + (i % 2) * 0.16, 0.2);
      ellipse(ctx, q.x, q.y, 5.2 * S, 3.2 * S, i % 2 ? '#cdb88c' : '#bda67a', OUT, 1.3 * S, -0.15);
    }
    this._box(ctx, x + 2.5, y + 0.8, 1.15, 1.05, 0, 1.2, P.light, P.dark, shade(P.primary, -0.15), 1.4);
    this._box(ctx, x + 2.55, y - 0.2, 0.9, 0.9, 0, 0.85, P.cream, P.creamDark, P.creamDark, 1.3);
    // base slab
    this._box(ctx, x, y, 4.5, 4.0, 0, 0.65, P.metalDark, P.dark, shade(P.metalDark, -0.1), 1.5);
    // bunker
    const w = 3.9, d = 3.4, h = 2.05, zb = 0.65;
    this._box(ctx, x, y - 0.1, w, d, zb, h, P.primary, P.dark, shade(P.primary, -0.12));
    const fs = (u, v) => this._faceS(x, y - 0.1, w, d, zb, h, u, v);
    this._faceRect(ctx, fs, 0.12, 0.88, 0.12, 0.8, P.cream, OUT, 1.3 * S);
    this._faceRect(ctx, fs, 0.2, 0.55, 0.38, 0.64, P.deep, OUT, 1.2 * S);
    this._faceRect(ctx, fs, 0.25, 0.5, 0.46, 0.56, `rgba(111,243,255,${0.55 + 0.25 * Math.sin(tm * 2.6)})`, null);
    this._faceRect(ctx, fs, 0.64, 0.82, 0.2, 0.68, P.dark, OUT, 1.1 * S);
    // roof slab
    this._box(ctx, x, y - 0.1, 4.2, 3.7, zb + h, 0.38, P.cream, P.creamDark, P.cream, 1.5);
    // beacon
    const bc = this.project(x + 0.4, y - 0.3, zb + h + 0.38);
    ellipse(ctx, bc.x, bc.y, 5.4 * S, 2.8 * S, P.dark, OUT, 1.3 * S);
    line(ctx, bc.x, bc.y, bc.x, bc.y - 14 * S, OUT, 2.8 * S); line(ctx, bc.x, bc.y, bc.x, bc.y - 14 * S, P.metal, 1.4 * S);
    ellipse(ctx, bc.x, bc.y - 15 * S, 3.4 * S, 3.4 * S, `rgba(255,190,92,${0.65 + 0.3 * Math.sin(tm * 4)})`, OUT, 1.2 * S);
    // antenna + small flag
    line(ctx, bc.x, bc.y - 15 * S, bc.x, bc.y - 34 * S, OUT, 2.8 * S); line(ctx, bc.x, bc.y - 15 * S, bc.x, bc.y - 34 * S, P.cream, 1.4 * S);
    const wav = Math.sin(tm * 4 + 1) * 2 * S;
    fillPoly(ctx, [[bc.x + 1 * S, bc.y - 34 * S], [bc.x + 14 * S, bc.y - 32 * S + wav], [bc.x + 11 * S, bc.y - 25 * S + wav * 0.5], [bc.x + 1 * S, bc.y - 26 * S]], P.primary, OUT, 1.4 * S);
    fillPoly(ctx, [[bc.x + 5.4 * S, bc.y - 32 * S], [bc.x + 8 * S, bc.y - 30 * S + wav * 0.2], [bc.x + 5.4 * S, bc.y - 28 * S]], P.cream, null);
  }

  _drawLab(ctx, b, game) {
    const S = this.S, P = PALETTE[b.team], x = b.x, y = b.y, tm = this.time;
    const w = 5.2, d = 4.6;
    this._box(ctx, x, y, w, d, 0, 2.35, P.metalDark, P.dark, shade(P.primary, -0.2));
    const fs = (u, v) => this._faceS(x, y, w, d, 0, 2.35, u, v);
    const fe = (u, v) => this._faceE(x, y, w, d, 0, 2.35, u, v);
    // base cream band + glowing tanks
    this._faceRect(ctx, fs, 0.06, 0.94, 0.16, 0.84, P.cream, OUT, 1.3 * S);
    for (let i = 0; i < 3; i++) {
      this._faceRect(ctx, fs, 0.14 + i * 0.25, 0.32 + i * 0.25, 0.28, 0.7, P.deep, OUT, 1.2 * S);
      this._faceRect(ctx, fs, 0.17 + i * 0.25, 0.29 + i * 0.25, 0.34, 0.64, `rgba(167,138,255,${0.55 + 0.25 * Math.sin(tm * 2.4 + i * 1.7)})`, null);
    }
    this._faceRect(ctx, fe, 0.14, 0.86, 0.24, 0.72, P.creamDark, OUT, 1.2 * S);
    this._faceRect(ctx, fe, 0.24, 0.76, 0.34, 0.62, P.deep, OUT, 1.1 * S);
    // tank cylinder on the left
    this._cyl(ctx, x - 2.85, y + 0.9, 0.68, 0, 3.1, P.metalDark, P.metal, 'rgba(180,154,255,.65)', 1.5);
    this._cyl(ctx, x - 2.85, y + 0.9, 0.48, 3.1, 0.35, P.dark, P.cream, 'rgba(255,255,255,.2)', 1.3);
    // glass dome
    const dc = this.project(x + 0.15, y - 0.15, 2.6);
    const domeR = 17 * S;
    const base = this.project(x + 0.15, y - 0.15, 2.55);
    // dome pedestal ring
    ellipse(ctx, base.x, base.y, domeR + 3 * S, (domeR + 3 * S) * 0.46, P.cream, OUT, 1.7 * S);
    ellipse(ctx, base.x, base.y, domeR - 1 * S, (domeR - 1 * S) * 0.42, P.primary, OUT, 1.3 * S);
    // sphere
    ctx.save();
    ctx.beginPath(); ctx.arc(dc.x, dc.y - domeR * 0.35, domeR, Math.PI, 0); ctx.lineTo(dc.x + domeR, dc.y + domeR * 0.55); ctx.ellipse(dc.x, dc.y + domeR * 0.55, domeR, domeR * 0.34, 0, 0, Math.PI, false); ctx.closePath();
    const gg = ctx.createRadialGradient(dc.x - domeR * 0.35, dc.y - domeR * 0.35, domeR * 0.1, dc.x, dc.y, domeR * 1.15);
    gg.addColorStop(0, 'rgba(224,251,255,.92)'); gg.addColorStop(0.32, 'rgba(96,215,235,.58)'); gg.addColorStop(0.7, 'rgba(66,110,165,.5)'); gg.addColorStop(1, 'rgba(37,45,82,.72)');
    ctx.fillStyle = gg; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 2.2 * S; ctx.stroke();
    ctx.restore();
    // equator rim
    ctx.strokeStyle = OUT; ctx.lineWidth = 3.4 * S; ctx.beginPath(); ctx.ellipse(dc.x, dc.y + domeR * 0.55, domeR, domeR * 0.34, 0, 0, Math.PI); ctx.stroke();
    ctx.strokeStyle = P.cream; ctx.lineWidth = 1.7 * S; ctx.beginPath(); ctx.ellipse(dc.x, dc.y + domeR * 0.55, domeR, domeR * 0.34, 0, 0.15, Math.PI - 0.15); ctx.stroke();
    // atom: nucleus and orbits
    const core = { x: dc.x, y: dc.y + domeR * 0.12 };
    const orb = 0.75 + 0.25 * Math.sin(tm * 3.3);
    const gr = ctx.createRadialGradient(core.x, core.y, 1, core.x, core.y, domeR * 0.95); gr.addColorStop(0, `rgba(214,190,255,${0.65 * orb})`); gr.addColorStop(0.45, `rgba(138,110,255,${0.25 * orb})`); gr.addColorStop(1, 'rgba(138,110,255,0)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(core.x, core.y, domeR * 0.95, 0, TAU); ctx.fill();
    for (let i = 0; i < 3; i++) {
      const a = tm * (0.7 + i * 0.16) + i * 2.1, rx = domeR * 0.62, ry = domeR * 0.22;
      ctx.save(); ctx.translate(core.x, core.y); ctx.rotate(a);
      ctx.strokeStyle = 'rgba(210,242,255,.75)'; ctx.lineWidth = 1.5 * S; ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, TAU); ctx.stroke();
      ctx.fillStyle = i === 1 ? '#ffd58a' : '#d9c7ff'; ctx.beginPath(); ctx.arc(Math.cos(a * 1.7 + i) * rx, Math.sin(a * 1.7 + i) * ry, 2.6 * S, 0, TAU); ctx.fill();
      ctx.restore();
    }
    ellipse(ctx, core.x, core.y, 5 * S, 5 * S, `rgba(206,182,255,${0.7 + 0.25 * orb})`, OUT, 1.3 * S);
    // small antenna at the right
    line(ctx, dc.x + 26 * S, dc.y + 3 * S, dc.x + 29 * S, dc.y - 18 * S, OUT, 3 * S); line(ctx, dc.x + 26 * S, dc.y + 3 * S, dc.x + 29 * S, dc.y - 18 * S, P.metal, 1.5 * S);
    ellipse(ctx, dc.x + 29 * S, dc.y - 20 * S, 2.8 * S, 2.8 * S, `rgba(255,160,110,${0.6 + 0.35 * Math.sin(tm * 4.2)})`, OUT, 1.1 * S);
  }

  // ------------------------------------------------------------------ units
  _getUnitSprite(u, game) {
    let key, spec, draw;
    if (u.role === 'gatherer') {
      const cargoKey = u.cargo > 0.5 ? (u.cargoType === 'crystal' ? 'c' : 'm') : '0';
      const stateKey = u.state === 'mining' ? '1' : u.state === 'building' ? '2' : '0';
      key = 'g|' + u.team + '|' + cargoKey + '|' + stateKey;
      spec = { w: 96, h: 78, ox: 48, oy: 60 };
      draw = (g) => drawGathererBody(g, u.team, { cargo: u.cargo, cargoType: u.cargoType, state: u.state, time: 0, id: u.id }, game);
    } else {
      const c = u.config;
      key = 'r|' + u.team + '|' + c.chassis + '|' + c.armor + '|' + c.weapon + '|' + c.drive;
      spec = { w: 220, h: 148, ox: 80, oy: 106 };
      draw = (g) => drawRobotBody(g, u.config, u.stats, u.team, { time: 0, id: u.id, moving: false });
    }
    let sp = this.unitSprites.get(key);
    if (sp) return sp;
    const RES = this._spriteRes;
    const c = document.createElement('canvas'); c.width = Math.ceil(spec.w * RES); c.height = Math.ceil(spec.h * RES);
    const g = c.getContext('2d'); g.scale(RES, RES); g.translate(spec.ox, spec.oy); g.lineJoin = 'round'; g.lineCap = 'round';
    draw(g);
    sp = { canvas: c, res: RES, w: spec.w, h: spec.h, ox: spec.ox, oy: spec.oy };
    this.unitSprites.set(key, sp);
    return sp;
  }

  _drawUnit(ctx, u, game) {
    const S = this.S, p = this.project(u.x, u.y, 0);
    const target = u.targetId ? game.entity(u.targetId) : null;
    let face = u.team === 'player' ? 1 : -1;
    if (u.moving && Math.abs(Math.cos(u.moveAngle)) > 0.2) face = Math.cos(u.moveAngle) > 0 ? 1 : -1;
    else if (target) { const dx = target.x - u.x; if (Math.abs(dx) > 0.25) face = dx > 0 ? 1 : -1; }
    let sizeMul;
    if (u.role === 'gatherer') sizeMul = 0.96;
    else sizeMul = u.config.chassis === 'heavy' ? 1.23 : u.config.chassis === 'medium' ? 1.05 : 0.9;
    const bob = Math.sin(u.bob * 1.15) * (u.moving ? 1.15 : 0.35) * S;
    const sp = this._getUnitSprite(u, game);
    const k = S * sizeMul;
    ctx.save();
    ctx.translate(p.x, p.y + bob);
    if (face < 0) ctx.scale(-1, 1);
    ctx.drawImage(sp.canvas, -sp.ox * k, -sp.oy * k, (sp.canvas.width / sp.res) * k, (sp.canvas.height / sp.res) * k);
    ctx.restore();
    // overheat dribble marker (cheap)
    if (u.role === 'combat' && u.overheated > 0) {
      const top = p.y + bob - (u.config.chassis === 'heavy' ? 60 : 48) * k;
      this._star(ctx, p.x + 8 * k, top + 4 * k, 4 * k, 'rgba(255,150,86,.85)');
    }
    // health bars
    if (u.hp < u.maxHp - 0.6) {
      const topOff = u.role === 'gatherer' ? 37 : (u.config.chassis === 'heavy' ? 62 : u.config.chassis === 'medium' ? 55 : 48);
      const y = p.y + bob - topOff * k;
      const w = (u.role === 'gatherer' ? 28 : u.config.chassis === 'heavy' ? 42 : 34) * k;
      this._drawBar(ctx, p.x, y, w, clamp(u.hp / u.maxHp, 0, 1), PALETTE[u.team].hp, 3.2 * S);
    }
  }

  // --------------------------------------------------------------- minimap
  _miniProj(x, y, w = 460, h = 252) {
    const ux = (w / 460) * 3.12, uy = (h / 252) * 2.95;
    return {
      x: w * 0.5 + (x - 50) * ux - (y - 30) * 0.55 * ux,
      y: h * 0.5 + (y - 30) * uy + (x - 50) * 0.075 * ux,
    };
  }

  _makeMiniBase(game) {
    const c = document.createElement('canvas'); c.width = 460; c.height = 252;
    const b = c.getContext('2d');
    const g = b.createLinearGradient(0, 0, 460, 252);
    g.addColorStop(0, '#0b1a22'); g.addColorStop(1, '#132a34');
    b.fillStyle = g; b.fillRect(0, 0, 460, 252);
    // subtle topo rings
    b.strokeStyle = 'rgba(108,160,177,.08)'; b.lineWidth = 1;
    for (let r = 40; r < 260; r += 34) { b.beginPath(); b.ellipse(230, 126, r * 1.4, r * 0.82, -0.1, 0, TAU); b.stroke(); }
    const pts = [[0, 0], [100, 0], [100, 60], [0, 60]].map(([x, y]) => this._miniProj(x, y));
    fillPoly(b, pts, '#17313b', 'rgba(128,188,204,.55)', 2);
    b.save(); poly(b, pts); b.clip();
    const grid = game.terrain.grid;
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const cell = grid[y * GRID_W + x];
        if (cell === T_PLAIN) continue;
        const p = this._miniProj(x + 0.5, y + 0.5);
        if (cell === T_FOREST) { b.fillStyle = 'rgba(57,104,85,.82)'; b.beginPath(); b.arc(p.x, p.y, 2.6, 0, TAU); b.fill(); b.fillStyle = 'rgba(122,176,128,.35)'; b.beginPath(); b.arc(p.x - 0.7, p.y - 0.7, 1.1, 0, TAU); b.fill(); }
        else if (cell === T_ROCK) { b.fillStyle = '#8b999c'; b.fillRect(p.x - 1.5, p.y - 1.5, 3, 3); b.fillStyle = '#d5d5c8'; b.fillRect(p.x - 1.3, p.y - 1.5, 2, 1); }
        else if (cell === T_SWAMP) { b.fillStyle = 'rgba(67,110,118,.7)'; b.beginPath(); b.ellipse(p.x, p.y, 2.5, 1.5, -0.1, 0, TAU); b.fill(); }
      }
    }
    // grid
    b.strokeStyle = 'rgba(143,191,204,.1)'; b.lineWidth = 1;
    for (let x = 10; x < 100; x += 10) { const a = this._miniProj(x, 0), c2 = this._miniProj(x, 60); b.beginPath(); b.moveTo(a.x, a.y); b.lineTo(c2.x, c2.y); b.stroke(); }
    for (let y = 10; y < 60; y += 10) { const a = this._miniProj(0, y), c2 = this._miniProj(100, y); b.beginPath(); b.moveTo(a.x, a.y); b.lineTo(c2.x, c2.y); b.stroke(); }
    b.restore();
    // corner brackets
    b.strokeStyle = 'rgba(111,224,238,.6)'; b.lineWidth = 2.4; b.lineCap = 'round';
    const br = 11;
    for (const [cx, cy, sx, sy] of [[8, 8, 1, 1], [452, 8, -1, 1], [8, 244, 1, -1], [452, 244, -1, -1]]) {
      b.beginPath(); b.moveTo(cx + sx * br, cy); b.lineTo(cx, cy); b.lineTo(cx, cy + sy * br); b.stroke();
    }
    // compass N
    b.fillStyle = 'rgba(172,210,219,.55)'; b.font = '700 9px Rubik, sans-serif'; b.textAlign = 'center'; b.fillText('N', 230, 16);
    b.beginPath(); b.moveTo(230, 20); b.lineTo(226, 28); b.lineTo(234, 28); b.closePath(); b.fill();
    return c;
  }

  drawMinimap(game) {
    if (!this.miniCanvas || !this.mini) return;
    if (this._miniGame !== game || !this.miniBase) { this.miniBase = this._makeMiniBase(game); this._miniGame = game; }
    const ctx = this.mini;
    ctx.clearRect(0, 0, 460, 252);
    ctx.drawImage(this.miniBase, 0, 0);
    if (this.miniFog && this.fogEnabled && !game.fogDisabled) {
      const ux = (460 / 460) * 3.12, uy = (252 / 252) * 2.95;
      ctx.save(); ctx.imageSmoothingEnabled = true;
      ctx.transform(ux, 0.075 * ux, -0.55 * ux, uy, 230 - 50 * ux + 30 * 0.55 * ux, 126 - 30 * uy - 50 * 0.075 * ux);
      ctx.drawImage(this.miniFog, 0, 0, GRID_W, GRID_H); ctx.restore();
    }
    const P = this._miniProj.bind(this);
    // resource deposits
    for (const n of game.nodes) {
      if (n.dead || n.amount <= 0.01) continue;
      const p = P(n.x, n.y);
      const ratio = clamp(n.amount / n.max, 0.2, 1);
      if (n.type === 'crystal') {
        ctx.fillStyle = '#c2a8ff'; ctx.strokeStyle = '#281f55'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(p.x, p.y - 4.2); ctx.lineTo(p.x + 3.2, p.y); ctx.lineTo(p.x, p.y + 4.2); ctx.lineTo(p.x - 3.2, p.y); ctx.closePath(); ctx.fill(); ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(228,214,178,.9)'; ctx.strokeStyle = 'rgba(35,46,49,.85)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(p.x, p.y, 2.0 + ratio * 1.3, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'rgba(255,207,113,.95)'; ctx.beginPath(); ctx.arc(p.x - 0.6, p.y - 0.8, 1.2, 0, TAU); ctx.fill();
      }
    }
    // buildings
    for (const b of game.buildings) {
      if (b.dead) continue;
      const p = P(b.x, b.y);
      const isHq = b.type === 'hq';
      const s = isHq ? 5.2 : b.type === 'factory' ? 4.2 : 3.1;
      ctx.save();
      if (b.team === 'enemy') ctx.globalAlpha = 0.92; else ctx.globalAlpha = 1;
      ctx.fillStyle = b.team === 'player' ? (b.built ? '#49dbe9' : 'rgba(73,219,233,.42)') : (b.built ? '#ff8d3d' : 'rgba(255,141,61,.45)');
      ctx.strokeStyle = isHq ? '#fff5df' : 'rgba(8,18,24,.85)'; ctx.lineWidth = isHq ? 2 : 1.4;
      ctx.beginPath(); ctx.rect(p.x - s / 2, p.y - s / 2, s, s); ctx.fill(); ctx.stroke();
      if (isHq) { ctx.fillStyle = '#fff5df'; ctx.beginPath(); ctx.arc(p.x, p.y, 1.5, 0, TAU); ctx.fill(); }
      ctx.restore();
    }
    // units
    for (const u of game.units) {
      if (u.dead) continue;
      const enemy = u.team === 'enemy';
      if (enemy && !game.fogDisabled && !game.canSeePoint('player', u.x, u.y)) continue;
      const p = P(u.x, u.y);
      ctx.beginPath();
      ctx.fillStyle = enemy ? '#ff9a4a' : (u.role === 'gatherer' ? '#8ceef7' : '#52e3f0');
      ctx.strokeStyle = 'rgba(6,15,20,.9)'; ctx.lineWidth = 1.3;
      ctx.arc(p.x, p.y, u.role === 'gatherer' ? 2.2 : 2.9, 0, TAU); ctx.fill(); ctx.stroke();
      if (!enemy && u.role === 'combat' && u.vanguard) { ctx.fillStyle = '#fffbe9'; ctx.beginPath(); ctx.arc(p.x, p.y, 1.1, 0, TAU); ctx.fill(); }
    }
    // live ping on HQs
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 3);
    for (const [team, col] of [['player', 'rgba(104,235,248,'], ['enemy', 'rgba(255,151,77,']]) {
      const hq = game.hq(team); if (!hq) continue;
      const p = P(hq.x, hq.y);
      ctx.strokeStyle = col + (0.6 * (1 - pulse)) + ')'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(p.x, p.y, 6 + pulse * 9, 0, TAU); ctx.stroke();
    }
  }
}

// ---------------------------------------------------------------- sprites
export function shade(hex, f) {
  let h = String(hex || '#000000').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (f >= 0) { r = Math.round(lerp(r, 255, f)); g = Math.round(lerp(g, 255, f)); b = Math.round(lerp(b, 255, f)); }
  else { r = Math.round(r * (1 + f)); g = Math.round(g * (1 + f)); b = Math.round(b * (1 + f)); }
  return '#' + [r, g, b].map((v) => clamp(v, 0, 255).toString(16).padStart(2, '0')).join('');
}
function rgba(hex, a) {
  let h = String(hex || '#000000').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function wheel(ctx, x, y, r, rim, hub, lw = 1.9) {
  ellipse(ctx, x, y, r, r, '#1e2c34', '#0e1a20', lw);
  ellipse(ctx, x, y, r * 0.64, r * 0.64, rim, OUT, Math.max(1, lw * 0.7));
  ellipse(ctx, x, y, r * 0.3, r * 0.3, hub, OUT, Math.max(1, lw * 0.55));
  ellipse(ctx, x - r * 0.16, y - r * 0.16, r * 0.12, r * 0.12, 'rgba(255,255,255,.55)');
}

export function drawRobotBody(ctx, config, stats, team, opts = {}) {
  const P = PALETTE[team] || PALETTE.player;
  const chassis = (stats && stats.chassis) || config.chassis || 'light';
  const armor = config.armor || 'light', weapon = config.weapon || 'autocannon', drive = config.drive || 'standard';
  const heavy = chassis === 'heavy', medium = chassis === 'medium';
  const rearX = heavy ? -24 : medium ? -21 : -18;
  const frontX = heavy ? 21 : medium ? 19 : 17;
  const hullTop = heavy ? -27 : medium ? -23 : -20;
  const hullBot = -9;
  const outW = 2.3;

  // ground shadow
  ellipse(ctx, 3, 1.5, (heavy ? 31 : medium ? 27 : 23), 7.2, 'rgba(40,29,15,.34)', null, 0, 0);

  // running gear
  const trackTop = heavy ? -12.5 : -11.2;
  rrect(ctx, rearX - 1.5, trackTop, frontX - rearX + 3, 12.2, 4.6);
  ctx.fillStyle = P.track; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = outW; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,.1)'; ctx.lineWidth = 1.2; rrect(ctx, rearX + 1, trackTop + 1.6, frontX - rearX - 2, 2.4, 1.2); ctx.stroke();
  const wr = heavy ? 6.6 : medium ? 6.1 : 5.6;
  const wheelXs = heavy ? [rearX + 5.5, rearX + 13.5, frontX - 6.6, frontX - 14] : medium ? [rearX + 5.2, 0.2, frontX - 6.2] : [rearX + 5.1, frontX - 6.0];
  for (const wx of wheelXs) wheel(ctx, wx, -wr + 2.2, wr, P.metal, P.cream, 1.8);
  // track top guard
  rrect(ctx, rearX - 2, trackTop - 1.4, (frontX - rearX) * 0.44, 3.4, 1.7); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.4; ctx.stroke();

  // forced drive exhausts
  if (drive === 'forced') {
    for (const [ex, ey, eh] of [[rearX + 1.4, hullTop + 5, 13.5], [rearX + 6.2, hullTop + 6.5, 11.5]]) {
      rrect(ctx, ex - 2.5, ey - eh, 5.0, eh + 5, 2.2); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.8; ctx.stroke();
      rrect(ctx, ex - 3.1, ey - eh - 2.2, 6.2, 4.0, 1.6); ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.5; ctx.stroke();
      ellipse(ctx, ex, ey - eh - 2.6, 2.0, 1.7, P.glow, OUT, 1.1);
      if (opts.moving) {
        const g = ctx.createRadialGradient(ex, ey - eh - 6, 0.5, ex, ey - eh - 6, 9);
        g.addColorStop(0, 'rgba(255,232,160,.95)'); g.addColorStop(0.45, 'rgba(255,158,62,.7)'); g.addColorStop(1, 'rgba(255,120,40,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(ex, ey - eh - 7, 4.8, 7.5, 0, 0, TAU); ctx.fill();
      }
    }
  }

  // main hull
  ctx.beginPath();
  ctx.moveTo(rearX, hullBot + 1);
  ctx.lineTo(rearX + 1.2, hullTop + 5.5);
  ctx.quadraticCurveTo(rearX + 2.5, hullTop + 0.8, rearX + 6, hullTop);
  ctx.lineTo(frontX - 8, hullTop);
  ctx.quadraticCurveTo(frontX - 2.5, hullTop + 0.8, frontX, hullTop + 6.5);
  ctx.lineTo(frontX + 1.2, hullBot + 4.2);
  ctx.quadraticCurveTo(frontX, hullBot + 0.5, frontX - 4, hullBot);
  ctx.lineTo(rearX + 4, hullBot);
  ctx.quadraticCurveTo(rearX, hullBot + 0.5, rearX, hullBot + 1);
  ctx.closePath();
  const hullGrad = ctx.createLinearGradient(rearX, hullTop, frontX, hullBot);
  hullGrad.addColorStop(0, shade(P.primary, 0.12)); hullGrad.addColorStop(0.55, P.primary); hullGrad.addColorStop(1, P.dark);
  ctx.fillStyle = hullGrad; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = outW + 0.25; ctx.lineJoin = 'round'; ctx.stroke();
  // lower hull shade
  ctx.save(); ctx.beginPath(); ctx.rect(rearX - 2, hullBot - 4.2, frontX - rearX + 4, 5.2); ctx.clip();
  rrect(ctx, rearX - 2, hullBot - 4.2, frontX - rearX + 4, 8, 2); ctx.fillStyle = rgba(P.deep, 0.55); ctx.fill();
  ctx.restore();
  // rear deck vents
  ctx.fillStyle = rgba(P.deep, 0.7);
  for (let i = 0; i < 3; i++) { rrect(ctx, rearX + 4 + i * 3.0, hullTop + 5.2, 1.7, 5.1, 0.8); ctx.fill(); }
  // top deck highlight
  ctx.beginPath(); ctx.moveTo(rearX + 4.5, hullTop + 2.0); ctx.lineTo(frontX - 8.5, hullTop + 2.0); ctx.quadraticCurveTo(frontX - 4.5, hullTop + 2.4, frontX - 2.2, hullTop + 5.2);
  ctx.lineTo(frontX - 6.5, hullTop + 4.7); ctx.lineTo(rearX + 4.4, hullTop + 4.7); ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,.2)'; ctx.fill();

  // armour package
  if (armor === 'light') {
    rrect(ctx, rearX + 4.5, hullTop + 7, 9.5, 4.4, 1.4); ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.fillStyle = rgba(P.dark, 0.75); rrect(ctx, rearX + 6.2, hullTop + 8.4, 4.5, 1.5, 0.6); ctx.fill();
    // sloped front plate
    ctx.beginPath(); ctx.moveTo(frontX - 8, hullTop + 6); ctx.lineTo(frontX - 1.5, hullTop + 7.8); ctx.lineTo(frontX - 0.3, hullBot + 2.2); ctx.lineTo(frontX - 5.2, hullBot + 0.8); ctx.closePath(); ctx.fillStyle = P.light; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.5; ctx.stroke();
  } else if (armor === 'reinforced') {
    // side skirt of thick cream plates
    ctx.beginPath(); ctx.moveTo(rearX + 1.5, hullBot + 1); ctx.lineTo(rearX + 2.5, hullBot - 7.8); ctx.lineTo(frontX - 1.5, hullBot - 8.6); ctx.lineTo(frontX + 1.2, hullBot - 1.8); ctx.lineTo(frontX - 4, hullBot + 0.2); ctx.lineTo(rearX + 3.5, hullBot + 0.6); ctx.closePath();
    const ag = ctx.createLinearGradient(0, hullBot - 9, 0, 2); ag.addColorStop(0, shade(P.cream, 0.14)); ag.addColorStop(1, P.creamDark);
    ctx.fillStyle = ag; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
    // seams + rivets
    ctx.strokeStyle = 'rgba(38,45,43,.5)'; ctx.lineWidth = 1.2;
    for (const sx of [rearX + 12, rearX + 21, frontX - 11]) { ctx.beginPath(); ctx.moveTo(sx, hullBot - 7.6); ctx.lineTo(sx - 0.6, hullBot + 0.2); ctx.stroke(); }
    ctx.fillStyle = P.dark;
    for (let i = 0; i < 5; i++) ellipse(ctx, rearX + 7 + i * 6.4, hullBot - 4.0 - i * 0.12, 1.15, 1.15, P.dark);
    // top roof plate
    ctx.beginPath(); ctx.moveTo(rearX + 5.5, hullTop + 1.8); ctx.lineTo(frontX - 10, hullTop + 1.8); ctx.lineTo(frontX - 8.5, hullTop + 5.4); ctx.lineTo(rearX + 6.5, hullTop + 5.4); ctx.closePath();
    ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.6; ctx.stroke();
    // front block
    rrect(ctx, frontX - 4.8, hullTop + 6.2, 5.3, 10.3, 1.8); ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.8; ctx.stroke();
    ctx.fillStyle = P.primary; rrect(ctx, frontX - 3.5, hullTop + 8, 2.7, 5.5, 0.7); ctx.fill();
  } else { // reactive
    // dark side cage with reactive tiles
    ctx.beginPath(); ctx.moveTo(rearX + 1.2, hullBot + 1); ctx.lineTo(rearX + 2.4, hullBot - 8.2); ctx.lineTo(frontX - 1.2, hullBot - 9.0); ctx.lineTo(frontX + 1.2, hullBot - 1.6); ctx.lineTo(frontX - 4, hullBot + 0.2); ctx.closePath();
    ctx.fillStyle = P.deep; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
    const n = heavy ? 5 : 4, span = (frontX - rearX - 7) / n;
    for (let i = 0; i < n; i++) {
      const tx = rearX + 4 + i * span, ty = hullBot - 7.4 - i * 0.36;
      rrect(ctx, tx, ty, span - 1.8, 6.6, 1.3);
      ctx.fillStyle = i % 2 ? P.cream : P.primary; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.5; ctx.stroke();
      rrect(ctx, tx + 1.5, ty + 1.2, span - 4.8, 1.5, 0.6); ctx.fillStyle = i % 2 ? P.dark : rgba(P.cream, 0.65); ctx.fill();
      ellipse(ctx, tx + 2.4, ty + 4.9, 1.05, 1.05, i % 2 ? P.primary : P.deep);
    }
    // top reactive slab
    rrect(ctx, rearX + 5.5, hullTop + 1.3, frontX - rearX - 15, 4.5, 1.4); ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.7; ctx.stroke();
    for (let i = 0; i < 3; i++) { rrect(ctx, rearX + 8 + i * 7.4, hullTop + 2.4, 4.2, 2.3, 0.7); ctx.fillStyle = i % 2 ? P.primary : P.deep; ctx.fill(); }
    // front wedge
    ctx.beginPath(); ctx.moveTo(frontX - 6, hullBot - 9); ctx.lineTo(frontX - 1.2, hullBot - 7.5); ctx.lineTo(frontX + 1.5, hullBot - 1); ctx.lineTo(frontX - 3.8, hullBot + 0.6); ctx.closePath(); ctx.fillStyle = shade(P.primary, -0.15); ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.8; ctx.stroke();
  }

  // team emblem plate on rear hull
  rrect(ctx, rearX + 6.5, hullTop + 9.5, 6.2, 4.1, 1.2); ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.3; ctx.stroke();
  ctx.fillStyle = P.dark; rrect(ctx, rearX + 8.4, hullTop + 10.8, 2.4, 1.5, 0.5); ctx.fill();

  // turret collar
  ellipse(ctx, 1.0, hullTop - 1.0, 12.2, 4.8, P.dark, OUT, 2.1);
  // turret body
  const ty = hullTop - 3.2;
  ctx.beginPath();
  ctx.moveTo(-8.6, ty + 1.8);
  ctx.lineTo(-7.0, ty - 5.0);
  ctx.quadraticCurveTo(-4.5, ty - 8.8, 0.6, ty - 8.6);
  ctx.quadraticCurveTo(6.4, ty - 8.0, 9.2, ty - 4.2);
  ctx.lineTo(8.8, ty + 0.8);
  ctx.quadraticCurveTo(7.2, ty + 3.2, 3.5, ty + 3.3);
  ctx.lineTo(-4.0, ty + 3.4);
  ctx.quadraticCurveTo(-7.6, ty + 3.3, -8.6, ty + 1.8);
  ctx.closePath();
  const tg = ctx.createLinearGradient(-8, ty - 8, 8, ty + 3); tg.addColorStop(0, shade(P.primary, 0.16)); tg.addColorStop(0.55, P.primary); tg.addColorStop(1, P.dark);
  ctx.fillStyle = tg; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = outW; ctx.stroke();
  // turret cream cheek + top highlight
  ctx.beginPath(); ctx.moveTo(-5.0, ty - 6.8); ctx.quadraticCurveTo(-1.5, ty - 8.4, 2.2, ty - 7.9); ctx.quadraticCurveTo(4.8, ty - 7.2, 6.4, ty - 5.0); ctx.quadraticCurveTo(1.2, ty - 6.2, -4.2, ty - 4.9); ctx.closePath(); ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.fill();
  rrect(ctx, -6.6, ty - 1.6, 5.6, 3.1, 1.1); ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.3; ctx.stroke();
  // rear antenna
  ctx.strokeStyle = OUT; ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-6.5, ty - 5.0); ctx.lineTo(-9.5, ty - 16.0); ctx.stroke();
  ctx.strokeStyle = P.cream; ctx.lineWidth = 1.0; ctx.beginPath(); ctx.moveTo(-6.5, ty - 5.0); ctx.lineTo(-9.5, ty - 16.0); ctx.stroke();
  ellipse(ctx, -9.6, ty - 16.6, 1.7, 1.7, P.glow, OUT, 0.9);

  // weapon
  const by = ty - 3.6;
  if (weapon === 'autocannon') {
    // short twin-barrel autocannon
    rrect(ctx, 7.0, by - 3.2, 13.5, 6.1, 1.6); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.9; ctx.stroke();
    rrect(ctx, 14.5, by - 4.3, 8.0, 3.4, 1.2); ctx.fillStyle = P.metal; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.7; ctx.stroke();
    rrect(ctx, 21.0, by - 4.8, 3.8, 4.6, 1.1); ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.6; ctx.stroke();
    rrect(ctx, 12.0, by + 0.6, 7.6, 3.0, 1.0); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.6; ctx.stroke();
    rrect(ctx, 18.3, by + 0.1, 3.3, 4.0, 1.0); ctx.fillStyle = P.creamDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.fillStyle = P.dark; ellipse(ctx, 9.5, by - 5.3, 2.8, 1.9, P.dark, OUT, 1.2);
  } else if (weapon === 'long_cannon') {
    const len = heavy ? 35 : 31;
    // recoil sleeve
    rrect(ctx, 6.2, by - 4.4, 10.5, 8.6, 2.2); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 2; ctx.stroke();
    rrect(ctx, 8.8, by - 2.8, 5.6, 3.0, 1.0); ctx.fillStyle = P.cream; ctx.fill();
    // long barrel (slightly elevated)
    ctx.save(); ctx.translate(13.5, by - 0.2); ctx.rotate(-0.072);
    rrect(ctx, 0, -3.6, len, 7.0, 2.0); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 2.1; ctx.stroke();
    rrect(ctx, 1.5, -2.25, len - 7, 3.4, 1.2); ctx.fillStyle = P.metal; ctx.fill();
    rrect(ctx, len * 0.35, -3.9, 4.2, 7.6, 1.2); ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.6; ctx.stroke();
    rrect(ctx, len - 6.5, -4.7, 5.8, 9.2, 1.6); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#0c171d'; rrect(ctx, len - 5.5, -2.7, 2.8, 5.2, 1.0); ctx.fill();
    rrect(ctx, len - 12.0, -1.2, 4.4, 2.4, 0.8); ctx.fillStyle = P.creamDark; ctx.fill();
    if (opts.overheat) { ellipse(ctx, len - 3, 0, 8.5, 5.5, 'rgba(255,120,50,.48)', null); }
    ctx.restore();
    // shell rack / sight
    rrect(ctx, 1.2, ty - 11.0, 4.4, 3.6, 1.2); ctx.fillStyle = P.metal; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.5; ctx.stroke();
    ellipse(ctx, 3.4, ty - 9.8, 1.3, 1.1, P.glow, OUT, 0.9);
  } else if (weapon === 'plasma') {
    // containment chamber + coils + emitter
    rrect(ctx, 6.2, by - 5.4, 9.0, 10.0, 2.6); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 2; ctx.stroke();
    rrect(ctx, 7.5, by - 3.7, 6.6, 3.2, 1.0); ctx.fillStyle = P.cream; ctx.fill();
    for (let i = 0; i < 3; i++) {
      const cx = 16.0 + i * 3.4;
      rrect(ctx, cx, by - 4.2, 2.7, 8.4, 1.3); ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.7; ctx.stroke();
      rrect(ctx, cx + 0.8, by - 2.8 + i * 0.12, 1.1, 5.2, 0.5); ctx.fillStyle = '#c2b2ff'; ctx.fill();
    }
    rrect(ctx, 15.2, by - 2.3, 10.0, 4.6, 2.0); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.8; ctx.stroke();
    const mx = 26.4, my = by;
    const pg = ctx.createRadialGradient(mx - 1, my - 1, 0.5, mx, my, 7.5);
    pg.addColorStop(0, '#ffffff'); pg.addColorStop(0.3, '#cfc2ff'); pg.addColorStop(0.65, '#8e71ff'); pg.addColorStop(1, 'rgba(111,83,230,0)');
    ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(mx, my, 7.8, 0, TAU); ctx.fill();
    ellipse(ctx, mx, my, 4.0, 4.0, '#b7a1ff', '#2d2463', 1.5);
    ellipse(ctx, mx - 1.2, my - 1.3, 1.4, 1.2, 'rgba(255,255,255,.85)');
    // vents top
    rrect(ctx, 2.0, ty - 9.6, 5.6, 2.2, 1.0); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.2; ctx.stroke();
  } else if (weapon === 'railgun') {
    const len = heavy ? 36 : 32;
    // capacitor pack at rear turret
    rrect(ctx, -8.2, ty - 8.0, 8.6, 5.2, 1.7); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.8; ctx.stroke();
    for (let i = 0; i < 2; i++) { rrect(ctx, -6.8 + i * 3.6, ty - 7.0, 2.1, 3.2, 0.7); ctx.fillStyle = i ? '#b7a1ff' : '#8eeefa'; ctx.fill(); }
    ctx.save(); ctx.translate(6.0, by - 0.4); ctx.rotate(-0.04);
    // twin rails
    for (const ry of [-4.7, 0.6]) {
      rrect(ctx, 0, ry, len, 4.1, 1.3); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.9; ctx.stroke();
      rrect(ctx, 2.2, ry + 1.15, len - 3.8, 1.55, 0.7); ctx.fillStyle = '#9beffa'; ctx.fill();
    }
    // cross braces
    for (const bx of [len * 0.26, len * 0.52, len * 0.78]) {
      rrect(ctx, bx, -5.5, 3.1, 10.4, 1.0); ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.5; ctx.stroke();
    }
    // glowing energy channel
    const eg = ctx.createLinearGradient(2, 0, len, 0); eg.addColorStop(0, 'rgba(126,236,255,.15)'); eg.addColorStop(0.5, 'rgba(187,162,255,.95)'); eg.addColorStop(1, 'rgba(166,250,255,.2)');
    ctx.strokeStyle = eg; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(3.5, -0.1); ctx.lineTo(len - 2.5, -0.1); ctx.stroke();
    rrect(ctx, -1.5, -6.0, 8.5, 11.4, 2.0); ctx.fillStyle = P.metalDark; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.8; ctx.stroke();
    rrect(ctx, 0.6, -4.2, 3.2, 7.8, 1.0); ctx.fillStyle = P.cream; ctx.fill();
    ctx.restore();
    rrect(ctx, 1.5, ty - 11.0, 4.0, 3.2, 1.0); ctx.fillStyle = P.metal; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.4; ctx.stroke();
  }

  // overheat smoke/steam marker
  if (opts.overheat) {
    ctx.strokeStyle = 'rgba(255,150,86,.85)'; ctx.lineWidth = 1.5; ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(-3 + i * 3.5, ty - 13 - i * 1.2); ctx.quadraticCurveTo(-5 + i * 3.2, ty - 17 - i, -2.4 + i * 3.2, ty - 20 - i * 1.4); ctx.stroke(); }
  }
  // muzzle flash
  if (opts.muzzle > 0) {
    const m0 = weapon === 'autocannon' ? 25.5 : weapon === 'long_cannon' ? 6.0 : 0;
    const len = weapon === 'long_cannon' ? (heavy ? 35 : 31) : weapon === 'plasma' ? 3.2 : weapon === 'railgun' ? 2.4 : 22;
    let mx, my;
    if (weapon === 'long_cannon') { mx = 13.5 + Math.cos(-0.072) * (len + 3.4); my = by - 0.2 + Math.sin(-0.072) * (len + 3.4); }
    else if (weapon === 'railgun') { mx = 6.0 + Math.cos(-0.04) * (len + 3); my = by - 0.4 + Math.sin(-0.04) * (len + 3); }
    else if (weapon === 'plasma') { mx = 28.2; my = by; }
    else { mx = m0 + 2; my = by - 0.6; }
    const col = weapon === 'plasma' || weapon === 'railgun' ? 'rgba(206,190,255,.95)' : 'rgba(255,231,160,.95)';
    const gr = ctx.createRadialGradient(mx, my, 1, mx, my, 11); gr.addColorStop(0, '#fffdf0'); gr.addColorStop(0.35, col); gr.addColorStop(1, 'rgba(255,150,50,0)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(mx, my, 11, 0, TAU); ctx.fill();
    ctx.fillStyle = col;
    const rays = 5;
    ctx.beginPath();
    for (let i = 0; i < rays * 2; i++) { const a = (i / (rays * 2)) * TAU, r = i % 2 === 0 ? 12.5 : 4.2; const px = mx + Math.cos(a) * r, py = my + Math.sin(a) * r * 0.72; if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
    ctx.closePath(); ctx.fill();
  }
}

export function drawGathererBody(ctx, team, u, game) {
  const P = PALETTE[team] || PALETTE.player;
  const tm = u.time || 0;
  ellipse(ctx, 2, 1.5, 20, 5.6, 'rgba(40,29,15,.32)', null, 0, 0);
  // wheels
  rrect(ctx, -15, -8.5, 29, 7.4, 3.4); ctx.fillStyle = P.track; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.9; ctx.stroke();
  for (const wx of [-11, -2.5, 6.2, 12.2]) wheel(ctx, wx, -3.8, 3.5, P.metal, P.cream, 1.4);
  // utility body
  rrect(ctx, -14.5, -24.0, 26.5, 17.0, 5.2);
  const bg = ctx.createLinearGradient(0, -24, 0, -6); bg.addColorStop(0, shade(P.cream, 0.25)); bg.addColorStop(0.55, P.cream); bg.addColorStop(1, P.creamDark);
  ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 2.1; ctx.stroke();
  // coloured side band / front bumper
  rrect(ctx, -14.0, -12.0, 25.5, 4.8, 1.8); ctx.fillStyle = P.primary; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.5; ctx.stroke();
  rrect(ctx, 8.5, -22.5, 4.2, 13.0, 1.8); ctx.fillStyle = P.primary; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.4; ctx.stroke();
  // friendly visor face
  rrect(ctx, -1.0, -22.2, 10.4, 8.2, 3.4); ctx.fillStyle = '#142832'; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.8; ctx.stroke();
  const blink = (Math.sin(tm * 0.7 + (u.id ? 1 : 0)) > 0.96) ? 0.3 : 1;
  ellipse(ctx, 2.4, -18.2, 1.8, 2.2 * blink, P.glow, null, 0, 0); ellipse(ctx, 6.4, -18.2, 1.8, 2.2 * blink, P.glow, null, 0, 0);
  ellipse(ctx, 2.0, -19.0, 0.6, 0.7, 'rgba(255,255,255,.85)'); ellipse(ctx, 6.0, -19.0, 0.6, 0.7, 'rgba(255,255,255,.85)');
  // orange beacon / ear
  rrect(ctx, -5.2, -24.5, 4.0, 4.0, 1.4); ctx.fillStyle = P.accent; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.5; ctx.stroke();
  // crane arm
  const swing = u.state === 'mining' || u.state === 'building' ? Math.sin(tm * 8) * 0.22 : 0;
  ctx.save(); ctx.translate(-1.5, -23.5); ctx.rotate(0.72 + swing);
  rrect(ctx, 0, -2.6, 20, 4.8, 2.2); ctx.fillStyle = P.primary; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.8; ctx.stroke();
  rrect(ctx, 13.5, -2.1, 4.2, 3.8, 1.2); ctx.fillStyle = P.cream; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.3; ctx.stroke();
  ellipse(ctx, 20, 0, 2.6, 2.2, P.metalDark, OUT, 1.3);
  ctx.restore();
  // cargo on rear rack
  const c = u.cargo || 0;
  rrect(ctx, -23.0, -27.2, 11.2, 12.2, 2.2); ctx.fillStyle = '#5a4a37'; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = 1.9; ctx.stroke();
  if (c > 0.5) {
    if (u.cargoType === 'crystal') {
      for (const [dx, hh] of [[-20, 12], [-16, 15], [-12.8, 10]]) {
        fillPoly(ctx, [[dx - 2.3, -27], [dx, -27 - hh], [dx + 2.2, -27], [dx + 2.4, -22], [dx - 2.4, -22]], '#b79cff', OUT, 1.2);
      }
    } else {
      const lumps = [[-19.8, -29.5, 4.8, 3.8], [-15.2, -31.0, 5.4, 4.2], [-11.5, -28.8, 4.0, 3.2]];
      for (const [lx, ly, rx, ry] of lumps) { ellipse(ctx, lx, ly, rx, ry, '#a9b5b6', OUT, 1.5); ellipse(ctx, lx - 0.9, ly - 1.0, rx * 0.48, ry * 0.46, '#d9dfdf'); if (Math.abs(lx + 15.2) < 0.2) ellipse(ctx, lx + 1.4, ly + 0.6, 1.4, 1.0, '#f4bf58'); }
    }
  } else {
    // empty rack bars
    ctx.strokeStyle = 'rgba(28,43,48,.55)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-21.5, -24); ctx.lineTo(-21.5, -17); ctx.moveTo(-17.4, -24); ctx.lineTo(-17.4, -17); ctx.moveTo(-13.3, -24); ctx.lineTo(-13.3, -17); ctx.stroke();
  }
}

// ---------------------------------------------------------- preview / hero
export function drawRobotPreview(canvas, config, stats, team = 'player', opts = {}) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const hero = !!opts.hero;
  ctx.save();
  // stage glow
  const cxp = w * 0.5, cyp = h * (hero ? 0.89 : 0.9);
  const gr = ctx.createRadialGradient(cxp, cyp, 4, cxp, cyp, w * 0.52);
  gr.addColorStop(0, team === 'enemy' ? 'rgba(255,138,43,.2)' : 'rgba(62,214,230,.22)'); gr.addColorStop(0.55, 'rgba(62,214,230,.06)'); gr.addColorStop(1, 'rgba(62,214,230,0)');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
  if (opts.showGrid !== false) {
    ctx.strokeStyle = 'rgba(125,205,218,.18)'; ctx.lineWidth = 1.4;
    for (let i = 0; i < 5; i++) { const y = h * 0.78 + i * i * 2.3 + i * 9; ctx.beginPath(); ctx.moveTo(w * 0.06, y); ctx.lineTo(w * 0.94, y); ctx.stroke(); }
    for (let i = 0; i < 7; i++) { const x = w * 0.12 + i * w * 0.127; ctx.beginPath(); ctx.moveTo(x, h * 0.8); ctx.lineTo(x + (x - w * 0.5) * 0.2, h); ctx.stroke(); }
  }
  if (opts.showBadge) {
    ctx.fillStyle = 'rgba(62,214,230,.1)'; ctx.strokeStyle = 'rgba(62,214,230,.4)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(w - 62, 56, 30, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#9eeff8'; ctx.font = '20px "Russo One", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('AI', w - 62, 57);
  }
  ellipse(ctx, cxp, cyp + 4, w * 0.33, h * 0.075, 'rgba(10,24,31,.45)', 'rgba(124,222,236,.32)', 2);
  ellipse(ctx, cxp, cyp + 4, w * 0.23, h * 0.048, 'rgba(62,214,230,.12)', 'rgba(124,222,236,.25)', 1.5);
  // orchestrator robot
  const s = opts.scale || (hero ? 4.35 : (config.weapon === 'autocannon' ? 4.1 : 3.95));
  const gx = cxp + (hero ? -22 : (config.weapon === 'long_cannon' || config.weapon === 'railgun' ? -26 : -6));
  const gy = cyp - (hero ? 4 : 0);
  // enemy silhouette behind on hero
  if (hero) {
    ctx.save(); ctx.globalAlpha = 0.26; ctx.translate(w - 112, h * 0.73); ctx.scale(-3.3, 3.3);
    drawRobotBody(ctx, { armor: 'reinforced', weapon: 'long_cannon', chassis: 'medium', drive: 'standard' }, { chassis: 'medium' }, 'enemy', { time: opts.time || 0, id: 7 });
    ctx.restore();
  }
  ctx.save(); ctx.translate(gx, gy); ctx.scale(s, s);
  drawRobotBody(ctx, config, stats, team, { time: opts.time || 0, id: 3, moving: false });
  ctx.restore();
  ctx.restore();
}

export function drawHeroCanvas(canvas, time = 0) {
  const stats = computeStats({ chassis: 'heavy', armor: 'reinforced', weapon: 'long_cannon', drive: 'forced' }, { level: getLevel(1), teamId: 'player', hasLab: true }).stats;
  drawRobotPreview(canvas, { chassis: 'heavy', armor: 'reinforced', weapon: 'long_cannon', drive: 'forced' }, stats, 'player', { hero: true, time, showGrid: true });
}

// friendly engineer android bust
export function drawAvatarCanvas(canvas, time = 0, talking = false) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
  const bob = Math.sin(time * 1.8) * 3 + (talking ? Math.sin(time * 9) * 1.5 : 0);
  // backdrop glow
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.34, 8, w * 0.5, h * 0.5, w * 0.6);
  bg.addColorStop(0, 'rgba(87,205,223,.35)'); bg.addColorStop(0.55, 'rgba(33,87,101,.2)'); bg.addColorStop(1, 'rgba(13,29,38,0)');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  ctx.save(); ctx.translate(w * 0.5, h * 0.98 + bob * 0.5);
  const O = '#192b34';
  // shoulders / torso (cream white with teal chest)
  ctx.beginPath(); ctx.moveTo(-86, 5); ctx.quadraticCurveTo(-80, -48, -34, -58); ctx.lineTo(34, -58); ctx.quadraticCurveTo(80, -48, 88, 5); ctx.closePath();
  const tg = ctx.createLinearGradient(0, -62, 0, 6); tg.addColorStop(0, '#faf0db'); tg.addColorStop(0.6, '#eadbbd'); tg.addColorStop(1, '#c6b48f');
  ctx.fillStyle = tg; ctx.fill(); ctx.strokeStyle = O; ctx.lineWidth = 5; ctx.lineJoin = 'round'; ctx.stroke();
  // chest plate
  rrect(ctx, -31, -46, 62, 46, 14); ctx.fillStyle = '#f4e7c8'; ctx.fill(); ctx.strokeStyle = O; ctx.lineWidth = 4.5; ctx.stroke();
  rrect(ctx, -23, -39, 46, 30, 9); ctx.fillStyle = '#1d8d9d'; ctx.fill(); ctx.strokeStyle = O; ctx.lineWidth = 3.5; ctx.stroke();
  ellipse(ctx, 0, -24, 10, 10, '#71effa', O, 3); ellipse(ctx, -3, -27, 3.2, 3.2, 'rgba(255,255,255,.8)'); ellipse(ctx, 0, -24, 4.2, 4.2, '#1e8597');
  // orange shoulder pad (viewer left) and teal right
  ellipse(ctx, -66, -24, 23, 30, '#e97c2c', O, 5, -0.24); ellipse(ctx, -70, -32, 10, 13, '#ffb15e', null, 0, -0.3);
  ellipse(ctx, 68, -22, 22, 29, '#2aa9b5', O, 5, 0.24); ellipse(ctx, 72, -30, 9, 12, '#66dbe4', null, 0, 0.3);
  // neck
  rrect(ctx, -18, -78, 36, 32, 9); ctx.fillStyle = '#78878b'; ctx.fill(); ctx.strokeStyle = O; ctx.lineWidth = 4.5; ctx.stroke();
  for (let i = 0; i < 3; i++) { rrect(ctx, -12, -72 + i * 7, 24, 3, 1.5); ctx.fillStyle = '#3e5259'; ctx.fill(); }
  // headset band behind head
  ctx.beginPath(); ctx.arc(0, -128, 62, Math.PI * 1.06, Math.PI * 1.94); ctx.strokeStyle = O; ctx.lineWidth = 19; ctx.lineCap = 'round'; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, -128, 62, Math.PI * 1.06, Math.PI * 1.94); ctx.strokeStyle = '#f08b35'; ctx.lineWidth = 12; ctx.lineCap = 'round'; ctx.stroke();
  // head
  rrect(ctx, -54, -174, 108, 96, 34);
  const hg = ctx.createLinearGradient(-50, -174, 50, -78); hg.addColorStop(0, '#fff8e8'); hg.addColorStop(0.58, '#f1e2c4'); hg.addColorStop(1, '#cdb991');
  ctx.fillStyle = hg; ctx.fill(); ctx.strokeStyle = O; ctx.lineWidth = 5.5; ctx.stroke();
  // top head cap seam & antenna
  ctx.beginPath(); ctx.moveTo(-34, -165); ctx.quadraticCurveTo(0, -181, 36, -164); ctx.strokeStyle = 'rgba(60,72,72,.35)'; ctx.lineWidth = 3; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(14, -174); ctx.lineTo(20, -200); ctx.strokeStyle = O; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(14, -174); ctx.lineTo(20, -200); ctx.strokeStyle = '#49d7e7'; ctx.lineWidth = 3; ctx.stroke();
  ellipse(ctx, 20, -202, 7, 7, '#ff9b3d', O, 3);
  // ear cups
  rrect(ctx, -72, -146, 22, 44, 9); ctx.fillStyle = '#f08b35'; ctx.fill(); ctx.strokeStyle = O; ctx.lineWidth = 4.5; ctx.stroke();
  rrect(ctx, 50, -146, 22, 44, 9); ctx.fillStyle = '#f08b35'; ctx.fill(); ctx.strokeStyle = O; ctx.lineWidth = 4.5; ctx.stroke();
  ellipse(ctx, -61, -124, 5, 7, '#ffd28a');
  // face visor with glowing eyes
  rrect(ctx, -39, -148, 78, 51, 20); ctx.fillStyle = '#10232d'; ctx.fill(); ctx.strokeStyle = O; ctx.lineWidth = 4.5; ctx.stroke();
  const eg = ctx.createRadialGradient(-17, -122, 1, -17, -122, 16); eg.addColorStop(0, '#e6fdff'); eg.addColorStop(0.45, '#5ce5f3'); eg.addColorStop(1, 'rgba(60,212,230,0)');
  ctx.fillStyle = eg; ctx.beginPath(); ctx.ellipse(-16, -123, 13, 16, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = eg; ctx.beginPath(); ctx.ellipse(17, -123, 13, 16, 0, 0, TAU); ctx.fill();
  const blink = (Math.sin(time * 0.9) > 0.985) ? 0.15 : 1;
  rrect(ctx, -22, -131 - 7 * (1 - blink), 12, 16 * blink, 5.5); ctx.fillStyle = '#8af2fb'; ctx.fill();
  rrect(ctx, 11, -131 - 7 * (1 - blink), 12, 16 * blink, 5.5); ctx.fillStyle = '#8af2fb'; ctx.fill();
  if (talking) {
    const mo = 7 + Math.sin(time * 11) * 5;
    rrect(ctx, -9, -110, 18, Math.max(3, mo * 0.5), 3); ctx.fillStyle = '#67dfec'; ctx.fill();
  } else {
    ctx.beginPath(); ctx.arc(0, -110, 8, 0.15 * Math.PI, 0.85 * Math.PI); ctx.strokeStyle = '#67dfec'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke();
  }
  // little orange cheek bolts
  ellipse(ctx, -44, -100, 4, 4, '#e97c2c', O, 2.2); ellipse(ctx, 44, -100, 4, 4, '#e97c2c', O, 2.2);
  // waving hand at right bottom (animated)
  const wave = Math.sin(time * 3.1) * 0.18 - 0.25;
  ctx.save(); ctx.translate(80, -32); ctx.rotate(wave);
  rrect(ctx, -10, -30, 19, 42, 9); ctx.fillStyle = '#f5ead1'; ctx.fill(); ctx.strokeStyle = O; ctx.lineWidth = 4; ctx.stroke();
  ellipse(ctx, 0, -32, 12, 12, '#f8efd9', O, 4);
  ellipse(ctx, 3, -40, 5, 7, '#f8efd9', O, 3);
  ctx.restore();
  ctx.restore();
}

// level select thumbnail (top-down seeded map sketch)
export function drawLevelThumb(canvas, level) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
  const terrain = generateTerrain(level);
  const g = ctx.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#e8cfa0'); g.addColorStop(1, '#cfad78'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const padX = 8, padY = 8, mw = w - padX * 2, mh = h - padY * 2;
  const cw = mw / GRID_W, ch = mh / GRID_H;
  for (let y = 0; y < GRID_H; y++) for (let x = 0; x < GRID_W; x++) {
    const c = terrain.grid[y * GRID_W + x];
    if (c === T_PLAIN) continue;
    if (c === T_FOREST) { ctx.fillStyle = 'rgba(49,94,75,.88)'; ctx.beginPath(); ctx.arc(padX + (x + 0.5) * cw, padY + (y + 0.5) * ch, 1.5, 0, TAU); ctx.fill(); }
    else if (c === T_ROCK) { ctx.fillStyle = '#879391'; ctx.fillRect(padX + x * cw, padY + y * ch, cw + 0.5, ch + 0.5); }
    else if (c === T_SWAMP) { ctx.fillStyle = 'rgba(76,135,138,.65)'; ctx.fillRect(padX + x * cw, padY + y * ch, cw + 0.3, ch + 0.3); }
  }
  // corridor glow
  ctx.strokeStyle = 'rgba(255,240,206,.35)'; ctx.lineWidth = 1.2;
  for (const ln of terrain.corridors) { ctx.beginPath(); ln.forEach(([x, y], i) => { const px = padX + x * cw, py = padY + y * ch; if (!i) ctx.moveTo(px, py); else ctx.lineTo(px, py); }); ctx.stroke(); }
  // nodes and bases
  for (const n of terrain.nodes) {
    const px = padX + n.x * cw, py = padY + n.y * ch;
    ctx.fillStyle = n.type === 'crystal' ? '#b69cff' : '#ffe08a'; ctx.strokeStyle = 'rgba(25,36,38,.8)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(px, py, n.type === 'crystal' ? 3.6 : 2.5, 0, TAU); ctx.fill(); ctx.stroke();
  }
  for (const [team, col] of [['player', '#39d6e4'], ['enemy', '#ff8c3d']]) {
    const hq = HQ_POS[team]; const px = padX + hq.x * cw, py = padY + hq.y * ch;
    ctx.fillStyle = col; ctx.strokeStyle = '#11242d'; ctx.lineWidth = 2.4; rrect(ctx, px - 9, py - 6, 18, 12, 3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.fillRect(px - 3, py - 1.5, 6, 3);
  }
  // soft inner frame
  const gr = ctx.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(8,20,27,.25)'); gr.addColorStop(0.4, 'rgba(8,20,27,0)'); gr.addColorStop(1, 'rgba(8,20,27,.4)');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
}
