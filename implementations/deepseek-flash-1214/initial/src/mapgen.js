// Deterministic 100x60 terrain generation, pathfinding and line-of-sight helpers.
import { WORLD_W, WORLD_H, BASE_PADS, FORWARD_PADS, METAL_SPOTS, CRYSTAL_SPOTS } from './data.js';

export const T_PLAIN = 0;
export const T_FOREST = 1;
export const T_ROCK = 2;
export const T_SWAMP = 3;
export const W = WORLD_W;
export const H = WORLD_H;
export const NCELLS = W * H;

export function idxOf(x, y) {
  return (y | 0) * W + (x | 0);
}
export function cellX(i) { return i % W; }
export function cellY(i) { return (i / W) | 0; }
export function inBounds(x, y) { return x >= 0 && y >= 0 && x < W && y < H; }

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function distPointSeg(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const l2 = vx * vx + vy * vy;
  let t = l2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = px - (ax + vx * t), dy = py - (ay + vy * t);
  return Math.hypot(dx, dy);
}

const PROTECT_R = 3.7;

function corridorPolylines(level) {
  const gateY = level.gateY ?? 30;
  const wall = ['gorge', 'fortress', 'frontier', 'endless'].includes(level.terrain);
  const base = [
    [[16, 30], [25, 18], [29, 21]],
    [[16, 30], [25, 42], [29, 39]],
    [[29, 21], [45, 22]],
    [[45, 22], [45, 12]],
    [[45, 22], [50, 30]],
    [[45, 38], [50, 30]],
    [[45, 38], [45, 48]],
    [[47.5, 30], [50, 30]],
    [[52.5, 30], [50, 30]],
  ];
  if (!wall) {
    return base.concat([
      [[16, 30], [28, 30], [50, 30], [72, 30], [86, 30]],
      [[24, 30], [25, 18], [45, 12], [55, 12], [75, 18], [76, 30]],
      [[24, 30], [25, 42], [45, 48], [55, 48], [75, 42], [76, 30]],
      [[50, 30], [45, 22]], [[50, 30], [55, 22]], [[50, 30], [45, 38]], [[50, 30], [55, 38]],
      [[55, 22], [55, 12]], [[55, 38], [55, 48]],
      [[75, 18], [71, 21]], [[75, 42], [71, 39]],
      [[71, 21], [86, 30]], [[71, 39], [86, 30]],
    ]);
  }
  const gateX = 61;
  const mainMid = [[16, 30], [28, 30], [50, 30], [57, 30]];
  // Approach to the gate from the centre.
  const approach = [[57, 30], [61, (30 + gateY) / 2], [gateX - 5.5, gateY], [gateX - 3, gateY], [gateX + 3, gateY], [86, 30]];
  const topLane = [[24, 30], [25, 18], [45, 12], [54, 12], [58, 21], [57, 30]];
  const botLane = [[24, 30], [25, 42], [45, 48], [54, 48], [58, 39], [57, 30]];
  const upperNode = [[gateX + 3, gateY], [gateX + 4.2, gateY], [gateX + 4.2, 21], [71, 21]];
  const lowerNode = [[gateX + 3, gateY], [gateX + 4.2, gateY], [gateX + 4.2, 39], [71, 39]];
  return base.concat([
    mainMid, approach, topLane, botLane, upperNode, lowerNode,
    [[50, 30], [45, 22]], [[50, 30], [55, 22]], [[50, 30], [45, 38]], [[50, 30], [55, 38]],
    [[55, 22], [55, 12]], [[55, 38], [55, 48]],
    [[25, 18], [45, 12]], [[25, 42], [45, 48]],
  ]);
}

export function generateTerrain(level) {
  const grid = new Uint8Array(NCELLS);
  const rng = mulberry32((level.seed || 1) * 2654435761 + 17);
  const corridors = corridorPolylines(level);

  const nodes = METAL_SPOTS.map((n, i) => ({ ...n, id: 'n' + i }));
  if (level.id >= 4) {
    CRYSTAL_SPOTS.forEach((n, i) => nodes.push({ ...n, id: 'c' + i }));
  }
  const basePads = {
    player: BASE_PADS.player.map((p, i) => ({ ...p, id: 'p' + i, team: 'player', index: i })),
    enemy: BASE_PADS.enemy.map((p, i) => ({ ...p, id: 'e' + i, team: 'enemy', index: i })),
  };
  const forwardPads = FORWARD_PADS.map((p, i) => ({ ...p, id: 'f' + i, index: i, occupied: null }));
  const allPads = [...basePads.player, ...basePads.enemy, ...forwardPads];

  // Protected ground: corridors, resource spots, pads and headquarters yards.
  const protectedMask = new Uint8Array(NCELLS);
  const clearMask = new Uint8Array(NCELLS);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px = x + 0.5, py = y + 0.5;
      let isProtected = false;
      for (const line of corridors) {
        for (let k = 0; k < line.length - 1 && !isProtected; k++) {
          if (distPointSeg(px, py, line[k][0], line[k][1], line[k + 1][0], line[k + 1][1]) <= PROTECT_R) isProtected = true;
        }
        if (isProtected) break;
      }
      const i = y * W + x;
      if (isProtected) protectedMask[i] = 1;

      let isClear = false;
      if (Math.hypot(px - 16, py - 30) < 8.2 || Math.hypot(px - 86, py - 30) < 8.2) isClear = true;
      if (!isClear) {
        for (const n of nodes) {
          const r = n.type === 'crystal' ? 2.4 : 2.8;
          if (Math.hypot(px - n.x, py - n.y) <= r) { isClear = true; break; }
        }
      }
      if (!isClear) {
        for (const p of allPads) {
          if (Math.hypot(px - p.x, py - p.y) <= 3.2) { isClear = true; break; }
        }
      }
      if (isClear) clearMask[i] = 1;
    }
  }

  const setBlob = (type, cx, cy, rx, ry, opts = {}) => {
    const seed = opts.seed ?? Math.floor(rng() * 1e9);
    const skipProtected = opts.skipProtected !== false;
    const allowExisting = opts.allowExisting === true;
    for (let y = Math.max(0, Math.floor(cy - ry - 1)); y <= Math.min(H - 1, Math.ceil(cy + ry + 1)); y++) {
      for (let x = Math.max(0, Math.floor(cx - rx - 1)); x <= Math.min(W - 1, Math.ceil(cx + rx + 1)); x++) {
        const i = y * W + x;
        if (clearMask[i]) continue;
        if (skipProtected && protectedMask[i]) continue;
        const px = x + 0.5, py = y + 0.5;
        const d = Math.pow((px - cx) / rx, 2) + Math.pow((py - cy) / ry, 2);
        if (d <= 0.78 + hash2(x, y, seed) * 0.38) {
          const cur = grid[i];
          if (!allowExisting && cur !== T_PLAIN) continue;
          if (type === T_SWAMP && cur !== T_PLAIN) continue;
          grid[i] = type;
        }
      }
    }
  };

  const gateInfo = { hasWall: false, gateX: 0, gateY: level.gateY ?? 30, wallRx: 2.4 };
  const gateY = gateInfo.gateY;

  const addWall = (gateX, wallRx, halfGap) => {
    gateInfo.hasWall = true; gateInfo.gateX = gateX; gateInfo.gateY = gateY; gateInfo.wallRx = wallRx; gateInfo.halfGap = halfGap;
    for (let y = -2; y < H + 2; y += 4) {
      if (Math.abs(y + 2 - gateY) < halfGap + 1.5) continue;
      setBlob(T_FOREST, gateX, y + 2, wallRx, 3.8, { seed: 9000 + y });
    }
    // Gate posts: small rocks framing the single opening.
    for (const s of [-1, 1]) {
      setBlob(T_ROCK, gateX, gateY + s * (halfGap + 0.5), wallRx + 0.6, 1.1, { seed: 9500 + s });
    }
  };

  const t = level.terrain;
  if (t === 'training') {
    const blobs = [
      [8, 7, 7, 5], [24, 4, 6, 3], [90, 7, 7, 5], [75, 4, 5, 3],
      [8, 53, 6, 5], [26, 56, 5, 3], [91, 52, 7, 6], [74, 55, 6, 4],
      [50, 3, 5, 2.5], [49, 57, 5, 2.5], [37, 7, 4, 3], [63, 53, 4, 3],
    ];
    blobs.forEach((b, i) => setBlob(T_FOREST, b[0], b[1], b[2], b[3], { seed: 100 + i }));
    setBlob(T_ROCK, 48, 10, 2.2, 1.4, { seed: 140 });
    setBlob(T_ROCK, 53, 50, 2.0, 1.3, { seed: 141 });
    setBlob(T_SWAMP, 14, 49, 5, 3, { seed: 142 });
  } else if (t === 'woods') {
    const blobs = [
      [39, 17, 8, 5], [61, 17, 8, 5], [39, 43, 8, 5], [61, 43, 8, 5],
      [50, 9, 6, 2.6], [50, 51, 6, 2.6], [18, 9, 5, 3.5], [82, 51, 5, 3.5],
      [9, 49, 5, 4], [91, 10, 5, 4], [28, 54, 4, 3], [72, 6, 4, 3],
    ];
    blobs.forEach((b, i) => setBlob(T_FOREST, b[0], b[1], b[2], b[3], { seed: 200 + i }));
    setBlob(T_ROCK, 66, 30, 2.0, 1.2, { seed: 230 });
    setBlob(T_ROCK, 34, 30, 1.8, 1.1, { seed: 231 });
    setBlob(T_SWAMP, 50, 30, 7, 3.2, { seed: 232, skipProtected: false, allowExisting: true });
  } else if (t === 'swamp') {
    setBlob(T_SWAMP, 50, 30, 15, 9.5, { seed: 300, skipProtected: false, allowExisting: true });
    setBlob(T_SWAMP, 38, 25, 5, 3, { seed: 301, skipProtected: false, allowExisting: true });
    setBlob(T_SWAMP, 62, 35, 5, 3, { seed: 302, skipProtected: false, allowExisting: true });
    const blobs = [
      [34, 12, 6, 4], [66, 12, 6, 4], [34, 48, 6, 4], [66, 48, 6, 4],
      [11, 10, 5, 4], [89, 50, 5, 4], [12, 51, 5, 4], [88, 9, 5, 4],
      [25, 55, 4, 3], [76, 5, 4, 2.5],
    ];
    blobs.forEach((b, i) => setBlob(T_FOREST, b[0], b[1], b[2], b[3], { seed: 310 + i }));
    setBlob(T_ROCK, 50, 12, 2.3, 1.3, { seed: 330 });
    setBlob(T_ROCK, 50, 48, 2.3, 1.3, { seed: 331 });
  } else if (t === 'thicket') {
    const blobs = [
      [35, 15, 8, 5], [65, 15, 8, 5], [35, 45, 8, 5], [65, 45, 8, 5],
      [50, 8, 7, 2.6], [50, 52, 7, 2.6], [14, 10, 6, 4], [86, 50, 6, 4],
      [88, 9, 5, 4], [12, 51, 5, 4], [22, 53, 4, 3], [78, 6, 4, 3],
    ];
    blobs.forEach((b, i) => setBlob(T_FOREST, b[0], b[1], b[2], b[3], { seed: 400 + i }));
    setBlob(T_SWAMP, 43.5, 31, 3.2, 2.2, { seed: 430, skipProtected: true, allowExisting: true });
    setBlob(T_SWAMP, 56.5, 29, 3.2, 2.2, { seed: 431, skipProtected: true, allowExisting: true });
    setBlob(T_ROCK, 22, 30, 2.0, 1.3, { seed: 432 });
    setBlob(T_ROCK, 78, 30, 2.0, 1.3, { seed: 433 });
    setBlob(T_ROCK, 50, 44, 2.2, 1.4, { seed: 434 });
  } else if (t === 'gorge') {
    addWall(61, 2.4, 5.5);
    const blobs = [
      [30, 7, 7, 3.5], [60, 54, 7, 3.5], [13, 9, 5, 4], [90, 51, 5, 4],
      [20, 52, 6, 4], [83, 8, 6, 4], [45, 55, 5, 3], [50, 5, 5, 2.6],
    ];
    blobs.forEach((b, i) => setBlob(T_FOREST, b[0], b[1], b[2], b[3], { seed: 500 + i }));
    setBlob(T_SWAMP, 24, 49, 6, 3, { seed: 530, skipProtected: false, allowExisting: true });
    setBlob(T_SWAMP, 64, 12, 5, 2.5, { seed: 531, skipProtected: false, allowExisting: true });
    setBlob(T_ROCK, 43, 30, 1.8, 1.1, { seed: 532 });
    setBlob(T_ROCK, 60, 46, 2.2, 1.4, { seed: 533 });
    setBlob(T_ROCK, 60, 14, 2.2, 1.4, { seed: 534 });
  } else if (t === 'fortress') {
    addWall(61, 2.6, 5.5);
    const blobs = [
      [31, 7, 8, 3.5], [31, 53, 8, 3.5], [58, 8, 6, 3], [58, 52, 6, 3],
      [66, 12, 5, 4], [66, 48, 5, 4], [89, 10, 6, 4], [89, 50, 6, 4],
      [12, 10, 5, 4], [12, 50, 5, 4], [45, 55, 4, 2.6], [45, 5, 4, 2.6],
    ];
    blobs.forEach((b, i) => setBlob(T_FOREST, b[0], b[1], b[2], b[3], { seed: 600 + i }));
    // A second, inner belt of woods behind the wall.
    setBlob(T_FOREST, 84, 21, 5, 3, { seed: 650 });
    setBlob(T_FOREST, 84, 39, 5, 3, { seed: 651 });
    setBlob(T_SWAMP, 33, 24, 5, 3, { seed: 652, skipProtected: false, allowExisting: true });
    setBlob(T_SWAMP, 51, 41, 6, 3.4, { seed: 653, skipProtected: false, allowExisting: true });
    setBlob(T_ROCK, 67, 30, 2.4, 1.5, { seed: 654 });
    setBlob(T_ROCK, 48, 14, 2.0, 1.3, { seed: 655 });
    setBlob(T_ROCK, 48, 46, 2.0, 1.3, { seed: 656 });
    setBlob(T_ROCK, 86, 14, 2.2, 1.6, { seed: 657 });
  } else if (t === 'frontier') {
    addWall(61, 2.4, 5.5);
    // Deliberately asymmetric: the player's side has more obstacles.
    const blobs = [
      [27, 14, 8, 5], [36, 45, 9, 5], [46, 34, 5, 3], [20, 17, 5, 4],
      [8, 8, 5, 4], [9, 50, 5, 4], [52, 8, 6, 3], [80, 10, 4, 3],
      [86, 48, 6, 4], [56, 52, 5, 3], [64, 12, 4, 3], [11, 38, 4, 3],
      [54, 42, 4, 3], [36, 55, 5, 3],
    ];
    blobs.forEach((b, i) => setBlob(T_FOREST, b[0], b[1], b[2], b[3], { seed: 700 + i }));
    setBlob(T_SWAMP, 36, 26, 7, 4, { seed: 730, skipProtected: false, allowExisting: true });
    setBlob(T_SWAMP, 48, 44, 7, 4, { seed: 731, skipProtected: false, allowExisting: true });
    setBlob(T_ROCK, 41, 20, 3, 1.8, { seed: 732 });
    setBlob(T_ROCK, 30, 36, 2.4, 1.6, { seed: 733 });
    setBlob(T_ROCK, 50, 34, 2.2, 1.5, { seed: 734 });
    setBlob(T_ROCK, 82, 32, 2.0, 1.4, { seed: 735 });
  } else {
    // Endless: fresh seeded map each level.
    addWall(61, 2.5, 5.5);
    const countForest = 14 + Math.min(5, Math.floor((level.id - 8) / 2));
    for (let k = 0; k < countForest; k++) {
      setBlob(T_FOREST, 6 + rng() * 88, 4 + rng() * 52, 3.5 + rng() * 4.5, 2.5 + rng() * 3);
    }
    for (let k = 0; k < 8; k++) setBlob(T_ROCK, 10 + rng() * 80, 6 + rng() * 48, 1.5 + rng() * 1.4, 1.1 + rng() * 1.0);
    for (let k = 0; k < 5; k++) setBlob(T_SWAMP, 15 + rng() * 70, 8 + rng() * 44, 4 + rng() * 4, 2.5 + rng() * 3, { skipProtected: false, allowExisting: true });
  }

  // BFS reachability check (4-neighbour, passable = not forest and not rock).
  const isPassable = (x, y) => inBounds(x, y) && grid[y * W + x] !== T_FOREST && grid[y * W + x] !== T_ROCK;
  const bfs = (sx, sy) => {
    const seen = new Uint8Array(NCELLS);
    const q = new Int32Array(NCELLS);
    let qh = 0, qt = 0;
    const s = (sy | 0) * W + (sx | 0);
    if (!isPassable(sx | 0, sy | 0)) return seen;
    seen[s] = 1; q[qt++] = s;
    while (qh < qt) {
      const c = q[qh++]; const cx = c % W, cy = (c / W) | 0;
      if (cx > 0 && !seen[c - 1] && isPassable(cx - 1, cy)) { seen[c - 1] = 1; q[qt++] = c - 1; }
      if (cx < W - 1 && !seen[c + 1] && isPassable(cx + 1, cy)) { seen[c + 1] = 1; q[qt++] = c + 1; }
      if (cy > 0 && !seen[c - W] && isPassable(cx, cy - 1)) { seen[c - W] = 1; q[qt++] = c - W; }
      if (cy < H - 1 && !seen[c + W] && isPassable(cx, cy + 1)) { seen[c + W] = 1; q[qt++] = c + W; }
    }
    return seen;
  };
  const carveLine = (ax, ay, bx, by, r = 3.6) => {
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 2);
    for (let s = 0; s <= steps; s++) {
      const x = ax + ((bx - ax) * s) / steps, y = ay + ((by - ay) * s) / steps;
      for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(H - 1, Math.ceil(y + r)); yy++) {
        for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(W - 1, Math.ceil(x + r)); xx++) {
          if (Math.hypot(xx + 0.5 - x, yy + 0.5 - y) <= r) {
            const ii = yy * W + xx;
            if (clearMask[ii]) continue;
            // Do not breach a wall when repairing an unrelated node; carve straight otherwise.
            grid[ii] = grid[ii] === T_SWAMP ? T_SWAMP : T_PLAIN;
          }
        }
      }
    }
  };
  for (let pass = 0; pass < 3; pass++) {
    const seen = bfs(16, 30);
    let missing = false;
    for (const n of nodes) {
      if (!seen[(n.y | 0) * W + (n.x | 0)]) {
        missing = true;
        carveLine(16, 30, n.x, n.y, 3.6);
      }
    }
    if (!seen[(30) * W + 86] || !seen[(30) * W + 86]) {
      missing = true;
      carveLine(16, 30, 86, 30, 3.6);
    }
    // Make sure enemy HQ is connected to the player HQ even with gates.
    const seen2 = bfs(86, 30);
    if (!seen2[30 * W + 16]) {
      // Carve a thin route along the protected gate corridor as a fallback.
      for (const line of corridors) {
        for (let k = 0; k < line.length - 1; k++) carveLine(line[k][0], line[k][1], line[k + 1][0], line[k + 1][1], 2.2);
      }
    }
    if (!missing) break;
  }

  return {
    grid, corridors, nodes, basePads, forwardPads, gate: gateInfo,
    protectMask: protectedMask, clearMask,
  };
}

export function terrainAt(grid, x, y) {
  if (x < 0 || y < 0 || x >= W || y >= H) return T_ROCK;
  return grid[(y | 0) * W + (x | 0)];
}

export function isMoveTerrain(grid, x, y) {
  const t = terrainAt(grid, x, y);
  return t !== T_FOREST && t !== T_ROCK;
}

// Line of sight for shooting / vision: forest blocks, rocks and swamp do not.
export function losClear(grid, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.001) return true;
  const steps = Math.ceil(dist / 0.35);
  for (let s = 1; s <= steps; s++) {
    const x = x1 + (dx * s) / steps, y = y1 + (dy * s) / steps;
    if (terrainAt(grid, x, y) === T_FOREST) return false;
  }
  return true;
}

// Ground movement line: forest/rocks and building cells block.
export function moveClear(grid, blocked, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.001) return true;
  const steps = Math.ceil(dist / 0.3);
  for (let s = 1; s <= steps; s++) {
    const x = x1 + (dx * s) / steps, y = y1 + (dy * s) / steps;
    const cx = x | 0, cy = y | 0;
    if (!inBounds(cx, cy)) return false;
    const t = grid[cy * W + cx];
    if (t === T_FOREST || t === T_ROCK) return false;
    if (blocked && blocked[cy * W + cx]) return false;
  }
  return true;
}

// A* over the 100x60 grid, 8-neighbour, with swamp cost. Returns array of {x,y}
// or null when no route exists.
export function findPath(grid, blocked, sx, sy, tx, ty, heavy = false) {
  let startX = Math.max(0, Math.min(W - 1, sx | 0)), startY = Math.max(0, Math.min(H - 1, sy | 0));
  let goalX = Math.max(0, Math.min(W - 1, tx | 0)), goalY = Math.max(0, Math.min(H - 1, ty | 0));
  const free = (x, y) => isMoveTerrain(grid, x, y) && !(blocked && blocked[y * W + x]);
  // Find nearest free cell to a blocked goal.
  const nearestFree = (gx, gy) => {
    if (free(gx, gy)) return [gx, gy];
    let best = null, bestD = Infinity;
    for (let r = 1; r <= 5 && !best; r++) {
      for (let yy = Math.max(0, gy - r); yy <= Math.min(H - 1, gy + r); yy++) {
        for (let xx = Math.max(0, gx - r); xx <= Math.min(W - 1, gx + r); xx++) {
          if (!free(xx, yy)) continue;
          const d = Math.hypot(xx - gx, yy - gy);
          if (d < bestD) { bestD = d; best = [xx, yy]; }
        }
      }
    }
    return best;
  };
  if (!free(startX, startY)) {
    const nf = nearestFree(startX, startY); if (!nf) return null; [startX, startY] = nf;
  }
  const ng = nearestFree(goalX, goalY); if (!ng) return null; [goalX, goalY] = ng;
  if (startX === goalX && startY === goalY) return [{ x: startX + 0.5, y: startY + 0.5 }];

  const size = NCELLS;
  const gScore = new Float32Array(size).fill(Infinity);
  const fScore = new Float32Array(size).fill(Infinity);
  const came = new Int32Array(size).fill(-1);
  const closed = new Uint8Array(size);
  // Binary heap of cell ids keyed by fScore.
  const heap = new Int32Array(size * 4);
  let heapLen = 0;
  const push = (c) => {
    let i = heapLen++;
    heap[i] = c;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (fScore[heap[p]] <= fScore[heap[i]]) break;
      const t = heap[p]; heap[p] = heap[i]; heap[i] = t; i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    heapLen--;
    if (heapLen > 0) {
      heap[0] = heap[heapLen];
      let i = 0;
      for (;;) {
        let l = i * 2 + 1, r = l + 1, m = i;
        if (l < heapLen && fScore[heap[l]] < fScore[heap[m]]) m = l;
        if (r < heapLen && fScore[heap[r]] < fScore[heap[m]]) m = r;
        if (m === i) break;
        const t = heap[m]; heap[m] = heap[i]; heap[i] = t; i = m;
      }
    }
    return top;
  };
  const start = startY * W + startX, goal = goalY * W + goalX;
  const h = (x, y) => {
    const dx = Math.abs(x - goalX), dy = Math.abs(y - goalY);
    return (dx + dy) + (Math.SQRT2 - 2) * Math.min(dx, dy);
  };
  gScore[start] = 0; fScore[start] = h(startX, startY); push(start);
  let iterations = 0;
  while (heapLen > 0 && iterations++ < 6000) {
    const cur = pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (cur === goal) break;
    const cx = cur % W, cy = (cur / W) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx, ny = cy + dy;
        if (!inBounds(nx, ny) || !free(nx, ny)) continue;
        if (dx && dy && (!free(cx + dx, cy) || !free(cx, cy + dy))) continue; // no corner cutting
        const ni = ny * W + nx;
        if (closed[ni]) continue;
        const terr = grid[ni];
        const moveCost = (dx && dy ? Math.SQRT2 : 1) * (terr === T_SWAMP ? (heavy ? 2.3 : 1.65) : 1);
        const tentative = gScore[cur] + moveCost;
        if (tentative < gScore[ni]) {
          gScore[ni] = tentative;
          fScore[ni] = tentative + h(nx, ny);
          came[ni] = cur;
          if (heapLen < heap.length) push(ni);
        }
      }
    }
  }
  if (came[goal] === -1) return null;
  const path = [];
  for (let c = goal; c !== -1; c = came[c]) {
    path.push({ x: (c % W) + 0.5, y: ((c / W) | 0) + 0.5 });
    if (c === start) break;
  }
  path.reverse();
  return path;
}

// Smooth a grid path by skipping waypoints that can be reached directly.
export function smoothPath(grid, blocked, fromX, fromY, path) {
  if (!path || path.length <= 1) return path || [];
  const out = [];
  let cx = fromX, cy = fromY, i = 0;
  while (i < path.length) {
    let far = i;
    for (let j = path.length - 1; j > i; j--) {
      if (moveClear(grid, blocked, cx, cy, path[j].x, path[j].y)) { far = j; break; }
    }
    out.push(path[far]);
    cx = path[far].x; cy = path[far].y; i = far + 1;
  }
  return out;
}
