// Seeded map generator: 100x60 grid, terrain, deposits, building sites, connectivity.
import { makeGrid, T, idx, inBounds, computeClearance, reachableMask } from './grid.js';
import { mulberry32 } from './util.js';

export const MAP_W = 100;
export const MAP_H = 60;
// HQ centres (continuous coordinates).
export const HQ_POS = [{ x: 10, y: 30 }, { x: 90, y: 30 }];
export const HQ_TL = [{ x: 8, y: 28 }, { x: 88, y: 28 }];

const SAFE_DEPOSITS = [{ x: 14, y: 18 }, { x: 14, y: 42 }];
const CONTESTED = [{ x: 50, y: 12 }, { x: 50, y: 48 }];
const CRYSTALS = [{ x: 46, y: 30 }, { x: 44, y: 36 }];
const FORWARD_LEFT = [{ x: 40, y: 12 }, { x: 40, y: 48 }, { x: 36, y: 30 }];

function mirrorX(x) { return MAP_W - x; }
function mirrorY(y) { return MAP_H - y; }

class Painter {
  constructor(seed) {
    this.g = makeGrid(MAP_W, MAP_H);
    this.rng = mulberry32(seed);
    this.protected_ = new Uint8Array(MAP_W * MAP_H);
    this.mirror = true;
    for (const hq of HQ_POS) this.protectCircle(hq.x, hq.y, 7.5);
  }
  protectCircle(cx, cy, r) {
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      if (inBounds(this.g, x, y) && (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) this.protected_[idx(this.g, x, y)] = 1;
    }
  }
  protectRect(x, y, w, h) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (inBounds(this.g, i, j)) this.protected_[idx(this.g, i, j)] = 1;
  }
  set(x, y, t, force = false) {
    if (!inBounds(this.g, x, y)) return;
    const i = idx(this.g, x, y);
    if (!force && (this.protected_[i] || this.g.cells[i] === T.DEPOSIT)) return;
    this.g.cells[i] = t;
  }
  setMir(x, y, t, force = false) {
    this.set(x, y, t, force);
    if (this.mirror) this.set(mirrorX(x) - 1, mirrorY(y) - 1, t, force);
  }
  ellipse(cx, cy, rx, ry, t, density = 1, mirrored = true) {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
      const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1 && this.rng() < density) (mirrored ? this.setMir(x, y, t) : this.set(x, y, t));
    }
  }
  line(x0, y0, x1, y1, t, thickness, mirrored = true) {
    const d = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.ceil(d);
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const cx = x0 + (x1 - x0) * u, cy = y0 + (y1 - y0) * u;
      for (let y = Math.floor(cy - thickness); y <= cy + thickness; y++) for (let x = Math.floor(cx - thickness); x <= cx + thickness; x++) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= thickness * thickness && this.rng() < 0.9) (mirrored ? this.setMir(x, y, t) : this.set(x, y, t));
      }
    }
  }
  groves(count, sizeMin, sizeMax, region) {
    for (let k = 0; k < count; k++) {
      const r = sizeMin + this.rng() * (sizeMax - sizeMin);
      let cx, cy;
      if (region === 'edges') { cx = 15 + this.rng() * 30; cy = this.rng() < 0.5 ? 2 + r + this.rng() * 2 : MAP_H - 3 - r - this.rng() * 2; }
      else if (region === 'left') { cx = 20 + this.rng() * 29; cy = 6 + this.rng() * (MAP_H - 12); }
      else { cx = 12 + this.rng() * 38; cy = 4 + this.rng() * (MAP_H - 8); }
      this.ellipse(cx, cy, r, r * (0.6 + this.rng() * 0.5), T.FOREST, 0.85);
    }
  }
  // Vertical forest wall at column x with gates (gaps of >= 6 cells) at the given y positions.
  wall(x, gates, thickness = 3) {
    for (let gx = x; gx < x + thickness; gx++) for (let y = 0; y < MAP_H; y++) {
      const nearGate = gates.some((gy) => Math.abs(y + 0.5 - gy) < 4);
      if (!nearGate) this.setMir(gx, y, T.FOREST);
    }
  }
  rockRidges(count) {
    for (let k = 0; k < count; k++) {
      const x0 = 18 + this.rng() * 30, y0 = 4 + this.rng() * (MAP_H - 8);
      const len = 8 + this.rng() * 10, ang = this.rng() * Math.PI;
      this.line(x0, y0, x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len, T.ROCK, 1.4);
    }
  }
  swamp(cx, cy, rx, ry) { this.ellipse(cx, cy, rx, ry, T.SWAMP, 1); }
}

function carveLine(g, x0, y0, x1, y1, radius) {
  const d = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.ceil(d * 2);
  const clear = (cx, cy) => {
    for (let y = Math.floor(cy - radius); y <= cy + radius; y++) for (let x = Math.floor(cx - radius); x <= cx + radius; x++) {
      if (!inBounds(g, x, y)) continue;
      const i = idx(g, x, y);
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= radius * radius && g.cells[i] !== T.DEPOSIT) g.cells[i] = T.GROUND;
    }
  };
  for (let s = 0; s <= steps; s++) {
    const u = s / steps;
    const cx = x0 + (x1 - x0) * u, cy = y0 + (y1 - y0) * u;
    clear(cx, cy);
    clear(mirrorX(cx), mirrorY(cy));
  }
}

function placeDeposit(g, map, cx, cy, type, amount, prot) {
  const tx = Math.round(cx - 1), ty = Math.round(cy - 1);
  for (let y = ty - 1; y <= ty + 2; y++) for (let x = tx - 1; x <= tx + 2; x++) {
    if (!inBounds(g, x, y)) continue;
    const i = idx(g, x, y);
    if (g.cells[i] !== T.DEPOSIT) g.cells[i] = T.GROUND;
    prot[i] = 1;
  }
  for (let y = ty; y < ty + 2; y++) for (let x = tx; x < tx + 2; x++) g.cells[idx(g, x, y)] = T.DEPOSIT;
  map.deposits.push({ id: map.deposits.length, x: tx, y: ty, cx: tx + 1, cy: ty + 1, type, amount, initial: amount });
}

function findSiteSpot(g, prot, cx, cy, size) {
  // Search for a size x size block of ground not overlapping other sites, nearest to (cx, cy).
  for (let r = 0; r <= 4; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const tx = Math.round(cx - size / 2 + dx), ty = Math.round(cy - size / 2 + dy);
      let ok = true;
      for (let y = ty - 1; y <= ty + size && ok; y++) for (let x = tx - 1; x <= tx + size; x++) {
        if (!inBounds(g, x, y)) { ok = false; break; }
        const i = idx(g, x, y);
        if (g.cells[i] !== T.GROUND || (prot[i] & 2)) { ok = false; break; }
      }
      if (ok) return { tx, ty };
    }
  }
  return null;
}

function addSite(g, prot, map, cx, cy, kind, side) {
  const spot = findSiteSpot(g, prot, cx, cy, 4) || { tx: Math.round(cx - 2), ty: Math.round(cy - 2) };
  for (let y = spot.ty; y < spot.ty + 4; y++) for (let x = spot.tx; x < spot.tx + 4; x++) {
    const i = idx(g, x, y);
    if (inBounds(g, x, y)) { if (g.cells[i] !== T.GROUND) g.cells[i] = T.GROUND; prot[i] |= 2; }
  }
  map.sites.push({ id: map.sites.length, kind, side, x: spot.tx, y: spot.ty, cx: spot.tx + 2, cy: spot.ty + 2, usedBy: null });
}

/**
 * Generate a map. layout: { id, mirror, terrain: string }
 * terrain ids: flat, polygone, woodland, swamps, thicket, canyon, fortress, laststand, wild
 */
export function generateMap(layout, seed) {
  const p = new Painter(seed);
  p.mirror = layout.mirror !== false;
  const g = p.g;
  const map = { w: MAP_W, h: MAP_H, grid: g, sites: [], deposits: [], layout };
  const L = layout.terrain;
  const hasCrystals = !!layout.crystals;
  switch (L) {
    case 'flat': break;
    case 'polygone': p.groves(2, 4, 6, 'edges'); break;
    case 'woodland':
      p.ellipse(50, 21, 7, 10, T.FOREST, 0.95);
      p.ellipse(50, 39, 7, 10, T.FOREST, 0.95);
      p.groves(2, 3, 5, 'left');
      break;
    case 'swamps':
      p.swamp(50, 30, 11, 14);
      p.groves(3, 3, 6, 'left');
      break;
    case 'thicket':
      p.groves(9, 3, 6, 'any');
      p.ellipse(50, 30, 5, 8, T.FOREST, 0.9);
      break;
    case 'canyon':
      p.rockRidges(4);
      p.wall(20, [30], 3);
      p.groves(1, 3, 4, 'left');
      break;
    case 'fortress':
      p.wall(20, [14, 46], 4);
      p.groves(3, 3, 5, 'left');
      break;
    case 'laststand':
      p.mirror = false;
      p.wall(78, [30], 3); // only the enemy base is walled
      p.groves(5, 3, 6, 'any');
      p.swamp(30, 30, 8, 12);
      p.rockRidges(2);
      break;
    case 'wild': {
      const pick = Math.floor(p.rng() * 3);
      if (pick === 0) { p.groves(6, 3, 6, 'any'); p.swamp(50, 30, 8, 10); }
      else if (pick === 1) { p.rockRidges(3); p.groves(4, 3, 5, 'left'); p.wall(22, [30], 3); }
      else { p.groves(8, 3, 6, 'any'); p.swamp(50, 14, 8, 7); p.swamp(50, 46, 8, 7); }
      break;
    }
    default: break;
  }

  // Deposits (protected ring keeps terrain away from them).
  const prot = p.protected_;
  for (const d of SAFE_DEPOSITS) {
    placeDeposit(g, map, d.x, d.y, 'metal', 4000, prot);
    placeDeposit(g, map, mirrorX(d.x), mirrorY(d.y), 'metal', 4000, prot);
  }
  for (const d of CONTESTED) placeDeposit(g, map, d.x, d.y, 'metal', 5000, prot);
  if (hasCrystals) {
    for (const d of CRYSTALS) {
      placeDeposit(g, map, d.x, d.y, 'crystal', 1500, prot);
      if (p.mirror) placeDeposit(g, map, mirrorX(d.x), mirrorY(d.y), 'crystal', 1500, prot);
    }
  }

  // Building sites: 8 around each base, 2-4 forward.
  const ring = [0, 45, 90, 135, 180, 225, 270, 315];
  const hq = HQ_POS[0];
  for (const a of ring) {
    const rad = (a * Math.PI) / 180;
    const r = a % 90 === 0 ? 7.5 : 8.5;
    addSite(g, prot, map, hq.x + Math.cos(rad) * r, hq.y + Math.sin(rad) * r, 'base', 0);
  }
  const fwdCount = layout.forwardSites || 2;
  for (let i = 0; i < fwdCount; i++) {
    const f = FORWARD_LEFT[i];
    addSite(g, prot, map, f.x, f.y, 'forward', null);
  }
  // Enemy base sites mirror the player's sites exactly (forward sites are shared, so they are mirrored too).
  const playerSites = map.sites.slice();
  for (const s of playerSites) {
    if (s.kind === 'forward' && !p.mirror) continue;
    const tx = MAP_W - s.x - 4, ty = MAP_H - s.y - 4;
    for (let y = ty; y < ty + 4; y++) for (let x = tx; x < tx + 4; x++) {
      const i = idx(g, x, y);
      if (inBounds(g, x, y)) { if (g.cells[i] !== T.GROUND) g.cells[i] = T.GROUND; prot[i] |= 2; }
    }
    map.sites.push({ id: map.sites.length, kind: s.kind, side: s.kind === 'base' ? 1 : null, x: tx, y: ty, cx: tx + 2, cy: ty + 2, usedBy: null, mirrorOf: s.id });
  }
  if (!p.mirror) {
    // Asymmetric map: the enemy still needs its own ring of base sites.
    const hq1 = HQ_POS[1];
    for (const a of ring) {
      const rad = (a * Math.PI) / 180;
      const r = a % 90 === 0 ? 7.5 : 8.5;
      addSite(g, prot, map, hq1.x + Math.cos(rad) * r, hq1.y + Math.sin(rad) * r, 'base', 1);
    }
  }

  // Connectivity: HQs and every deposit must be linked by a corridor at least 6 cells wide
  // (clearance >= 3 means a heavy chassis can pass through the centre line).
  computeClearance(g);
  const targets = map.deposits.map((d) => ({ x: d.cx, y: d.cy, deposit: d }));
  targets.push({ x: 87, y: 30 }, { x: 13, y: 30 });
  for (let iter = 0; iter < 6; iter++) {
    let carved = false;
    const maskP = reachableMask(g, 12.5, 30.5, 3);
    const maskE = reachableMask(g, 87.5, 30.5, 3);
    for (const t of targets) {
      let okP = false, okE = false;
      for (let dy = -2; dy <= 3 && !(okP && okE); dy++) for (let dx = -2; dx <= 3; dx++) {
        const x = Math.floor(t.x) + dx, y = Math.floor(t.y) + dy;
        if (!inBounds(g, x, y)) continue;
        const i = idx(g, x, y);
        if (g.cells[i] !== T.DEPOSIT && maskP[i]) okP = true;
        if (g.cells[i] !== T.DEPOSIT && maskE[i]) okE = true;
      }
      if (!okP) { carveLine(g, 12.5, 30.5, t.x, t.y, 3.2); carved = true; }
      if (!okE) { carveLine(g, 87.5, 30.5, t.x, t.y, 3.2); carved = true; }
    }
    if (!carved) break;
    computeClearance(g);
  }
  computeClearance(g);
  map.hasCrystals = hasCrystals;
  map.connectivity = checkConnectivity(map);
  return map;
}

export function checkConnectivity(map) {
  const g = map.grid;
  const maskP = reachableMask(g, 12.5, 30.5, 3);
  const maskE = reachableMask(g, 87.5, 30.5, 3);
  const res = { player: true, enemy: true, deposits: [] };
  for (const d of map.deposits) {
    let okP = false, okE = false;
    for (let dy = -2; dy <= 3; dy++) for (let dx = -2; dx <= 3; dx++) {
      const x = d.x + dx, y = d.y + dy;
      if (!inBounds(g, x, y)) continue;
      const i = idx(g, x, y);
      if (g.cells[i] !== T.DEPOSIT && maskP[i]) okP = true;
      if (g.cells[i] !== T.DEPOSIT && maskE[i]) okE = true;
    }
    res.deposits.push(okP && okE);
    if (!okP) res.player = false;
    if (!okE) res.enemy = false;
  }
  if (!maskE[idx(g, 87, 30)]) res.player = false;
  if (!maskP[idx(g, 12, 30)]) res.enemy = false;
  return res;
}

export function isMirrorSymmetric(map) {
  const g = map.grid;
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W / 2; x++) {
    if (g.cells[idx(g, x, y)] !== g.cells[idx(g, MAP_W - 1 - x, MAP_H - 1 - y)]) return false;
  }
  return true;
}
