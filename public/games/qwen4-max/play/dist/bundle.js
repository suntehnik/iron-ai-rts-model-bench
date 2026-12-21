"use strict";
(() => {
  // src/sim/rng.ts
  var Rng = class {
    s;
    constructor(seed) {
      this.s = seed >>> 0;
    }
    next() {
      let t = this.s += 1831565813;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    }
    int(n) {
      return Math.floor(this.next() * n);
    }
    range(a, b) {
      return a + this.next() * (b - a);
    }
    pick(arr) {
      return arr[this.int(arr.length)];
    }
  };

  // src/sim/map.ts
  var MAP_W = 100;
  var MAP_H = 60;
  var T_FLAT = 0;
  var T_FOREST = 1;
  var T_ROCK = 2;
  var T_SWAMP = 3;
  var idx = (x, y) => y * MAP_W + x;
  var inBounds = (x, y) => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H;
  var GameMap = class {
    // bump when blocked changes
    constructor(level) {
      this.level = level;
      this.generate();
    }
    level;
    terrain = new Uint8Array(MAP_W * MAP_H);
    clearance = new Uint8Array(MAP_W * MAP_H);
    // distance to nearest static obstacle (capped 255)
    blocked = new Uint8Array(MAP_W * MAP_H);
    // dynamic: buildings, deposits
    pads = [];
    deposits = [];
    hq = [{ x: 12, y: 30 }, { x: 87, y: 30 }];
    flowCache = /* @__PURE__ */ new Map();
    version = 0;
    passable(x, y) {
      if (!inBounds(x, y)) return false;
      const i = idx(x, y);
      const t = this.terrain[i];
      return t !== T_FOREST && t !== T_ROCK && !this.blocked[i];
    }
    /** movement cost multiplier for a chassis class */
    terrainSpeed(x, y, heavy) {
      if (!inBounds(x, y)) return 0;
      return this.terrain[idx(x, y)] === T_SWAMP ? heavy ? 0.4 : 0.5 : 1;
    }
    generate() {
      const rng = new Rng(this.level.seed);
      const t = this.terrain;
      const blob = (cx, cy, r, type, irregular = 0.4) => {
        for (let y = Math.max(0, Math.floor(cy - r - 2)); y <= Math.min(MAP_H - 1, Math.ceil(cy + r + 2)); y++)
          for (let x = Math.max(0, Math.floor(cx - r - 2)); x <= Math.min(MAP_W - 1, Math.ceil(cx + r + 2)); x++) {
            const d = Math.hypot(x - cx, y - cy);
            if (d <= r * (1 - irregular / 2 + rng.next() * irregular)) t[idx(x, y)] = type;
          }
      };
      const wall = (x0, y0, x1, y1, type, gates) => {
        const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
        for (let s = 0; s <= steps; s++) {
          const x = Math.round(x0 + (x1 - x0) * s / steps);
          const y = Math.round(y0 + (y1 - y0) * s / steps);
          if (gates.some((g) => Math.abs(y - g) <= 3)) continue;
          for (let w = -1; w <= 1; w++) if (inBounds(x + w, y)) t[idx(x + w, y)] = type;
        }
      };
      switch (this.level.terrain) {
        case "flat":
          break;
        case "groves":
          blob(25, 6, 6, T_FOREST);
          blob(70, 5, 7, T_FOREST);
          blob(30, 54, 6, T_FOREST);
          blob(75, 55, 6, T_FOREST);
          break;
        case "corridors":
          wall(38, 4, 38, 55, T_FOREST, [12, 30, 48]);
          wall(60, 4, 60, 55, T_FOREST, [12, 30, 48]);
          blob(50, 8, 4, T_FOREST);
          blob(50, 52, 4, T_FOREST);
          break;
        case "swamp":
          blob(50, 30, 9, T_SWAMP, 0.5);
          blob(42, 20, 4, T_SWAMP);
          blob(58, 42, 4, T_SWAMP);
          blob(30, 8, 5, T_FOREST);
          blob(68, 52, 5, T_FOREST);
          blob(65, 10, 4, T_FOREST);
          blob(33, 50, 4, T_FOREST);
          break;
        case "dense": {
          const keepOut = [[40, 12], [50, 48], [50, 26], [46, 34], [55, 22], [40, 18], [50, 42], [44, 30]];
          for (let i = 0; i < 16; i++) {
            const cx = rng.range(20, 80), cy = rng.range(5, 55);
            if (Math.abs(cy - 30) < 6) continue;
            if (keepOut.some(([kx, ky]) => Math.hypot(cx - kx, cy - ky) < 8)) continue;
            blob(cx, cy, rng.range(3, 5.5), T_FOREST);
          }
          blob(50, 30, 4, T_SWAMP);
          break;
        }
        case "gorge":
          wall(35, 2, 35, 57, T_ROCK, [15, 45]);
          wall(55, 2, 55, 57, T_ROCK, [30]);
          wall(72, 6, 72, 54, T_FOREST, [30]);
          blob(45, 10, 4, T_FOREST);
          blob(45, 50, 4, T_FOREST);
          break;
        case "fortress":
          wall(70, 4, 70, 56, T_FOREST, [30]);
          wall(76, 10, 76, 50, T_FOREST, [30]);
          blob(30, 10, 5, T_FOREST);
          blob(30, 50, 5, T_FOREST);
          blob(50, 30, 5, T_SWAMP);
          break;
        case "asym": {
          const keepOut = [[40, 12], [50, 48], [50, 26], [46, 34], [55, 22], [40, 18], [50, 42], [44, 30]];
          for (let i = 0; i < 12; i++) {
            const cx = rng.range(16, 58), cy = rng.range(5, 55);
            if (Math.abs(cy - 30) < 5) continue;
            if (keepOut.some(([kx, ky]) => Math.hypot(cx - kx, cy - ky) < 8)) continue;
            blob(cx, cy, rng.range(3, 5), T_FOREST);
          }
          wall(62, 4, 62, 56, T_ROCK, [20, 42]);
          blob(75, 30, 5, T_SWAMP);
          blob(40, 36, 4, T_SWAMP);
          break;
        }
      }
      const clearArea = (cx, cy, r) => {
        for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++)
          if (inBounds(x, y)) t[idx(x, y)] = T_FLAT;
      };
      clearArea(this.hq[0].x, this.hq[0].y, 8);
      clearArea(this.hq[1].x, this.hq[1].y, 8);
      this.deposits = [
        { x: 6, y: 16, type: "metal", amount: 2200 },
        { x: 7, y: 45, type: "metal", amount: 2200 },
        { x: 93, y: 16, type: "metal", amount: 2200 },
        { x: 92, y: 45, type: "metal", amount: 2200 },
        { x: 40, y: 12, type: "metal", amount: 1500 },
        { x: 50, y: 48, type: "metal", amount: 1500 },
        { x: 50, y: 26, type: "metal", amount: 1500 }
      ];
      if (this.level.crystals) {
        this.deposits.push({ x: 46, y: 34, type: "crystal", amount: 1200 }, { x: 55, y: 22, type: "crystal", amount: 1200 });
      }
      for (const d of this.deposits) clearArea(d.x, d.y, 3);
      const padOffsets = [[-5, -6], [0, -7], [5, -6], [-6, 0], [6, 0], [-5, 6], [0, 7], [5, 6]];
      for (let side = 0; side < 2; side++) {
        const hq = this.hq[side];
        padOffsets.forEach(([dx, dy], i) => {
          this.pads.push({ id: `b${side}-${i}`, x: hq.x + dx, y: hq.y + dy, side, label: "base", buildingId: null });
        });
      }
      this.pads.push({ id: "f-n", x: 40, y: 18, side: -1, label: "north", buildingId: null });
      this.pads.push({ id: "f-s", x: 50, y: 42, side: -1, label: "south", buildingId: null });
      this.pads.push({ id: "f-c", x: 44, y: 30, side: -1, label: "forward", buildingId: null });
      for (const p of this.pads) clearArea(p.x, p.y, 2);
      this.recomputeClearance();
      this.ensureCorridors();
      this.recomputeClearance();
    }
    /** multi-source BFS distance from forest/rock */
    recomputeClearance() {
      const dist = this.clearance;
      dist.fill(255);
      const q = [];
      for (let i = 0; i < dist.length; i++) {
        const t = this.terrain[i];
        if (t === T_FOREST || t === T_ROCK) {
          dist[i] = 0;
          q.push(i);
        }
      }
      let head = 0;
      while (head < q.length) {
        const i = q[head++];
        const x = i % MAP_W, y = i / MAP_W | 0;
        const nd = dist[i] + 1;
        if (nd > 8) continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (!inBounds(nx, ny)) continue;
          const ni = idx(nx, ny);
          if (dist[ni] > nd) {
            dist[ni] = nd;
            q.push(ni);
          }
        }
      }
    }
    /** BFS reachability requiring corridor width >= 6 (clearance >= 3) */
    wideReachable(a, b) {
      const seen = new Uint8Array(MAP_W * MAP_H);
      const ok = (x, y) => inBounds(x, y) && this.terrain[idx(x, y)] !== T_FOREST && this.terrain[idx(x, y)] !== T_ROCK && this.clearance[idx(x, y)] >= 3;
      const q = [idx(a.x, a.y)];
      seen[q[0]] = 1;
      let head = 0;
      while (head < q.length) {
        const i = q[head++];
        const x = i % MAP_W, y = i / MAP_W | 0;
        if (Math.abs(x - b.x) <= 3 && Math.abs(y - b.y) <= 3) return true;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (!ok(nx, ny)) continue;
          const ni = idx(nx, ny);
          if (!seen[ni]) {
            seen[ni] = 1;
            q.push(ni);
          }
        }
      }
      return false;
    }
    carve(a, b) {
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
      for (let s = 0; s <= steps; s++) {
        const x = Math.round(a.x + (b.x - a.x) * s / steps);
        const y = Math.round(a.y + (b.y - a.y) * s / steps);
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          if (!inBounds(x + dx, y + dy)) continue;
          const i = idx(x + dx, y + dy);
          if (this.terrain[i] === T_FOREST || this.terrain[i] === T_ROCK) this.terrain[i] = T_FLAT;
        }
      }
    }
    ensureCorridors() {
      if (!this.wideReachable(this.hq[0], this.hq[1])) {
        this.carve(this.hq[0], this.hq[1]);
        this.recomputeClearance();
      }
      const targets = [...this.deposits.map((d) => ({ x: d.x, y: d.y })), ...this.pads.filter((p) => p.side === -1).map((p) => ({ x: p.x, y: p.y }))];
      for (const t of targets) {
        if (this.wideReachable(this.hq[0], t) || this.wideReachable(this.hq[1], t)) continue;
        const near = Math.hypot(t.x - this.hq[0].x, t.y - this.hq[0].y) < Math.hypot(t.x - this.hq[1].x, t.y - this.hq[1].y) ? this.hq[0] : this.hq[1];
        this.carve(near, t);
        this.recomputeClearance();
      }
    }
    setBlocked(x, y, v) {
      if (!inBounds(x, y)) return;
      this.blocked[idx(x, y)] = v;
      this.version++;
      this.flowCache.clear();
    }
    /** straight movement possible (terrain + dynamic blocks), sampled */
    lineClear(x0, y0, x1, y1) {
      const d = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.ceil(d * 2);
      for (let s = 0; s <= steps; s++) {
        const x = Math.round(x0 + (x1 - x0) * s / steps);
        const y = Math.round(y0 + (y1 - y0) * s / steps);
        if (!this.passable(x, y)) return false;
      }
      return true;
    }
    /** line of sight: forest blocks, rocks do not (brief 11) */
    losClear(x0, y0, x1, y1) {
      const d = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.ceil(d * 2);
      for (let s = 1; s < steps; s++) {
        const x = Math.round(x0 + (x1 - x0) * s / steps);
        const y = Math.round(y0 + (y1 - y0) * s / steps);
        if (inBounds(x, y) && this.terrain[idx(x, y)] === T_FOREST) return false;
      }
      return true;
    }
    /** Dijkstra flow field toward a target cell; returns dist array (Int32, max = unreachable) */
    flowTo(tx, ty, heavy) {
      const key = `${tx},${ty},${heavy ? 1 : 0},${this.version}`;
      const cached = this.flowCache.get(key);
      if (cached) return cached;
      const dist = new Int32Array(MAP_W * MAP_H).fill(1073741823);
      const buckets = [];
      const push = (i, d) => {
        (buckets[d] ??= []).push(i);
      };
      const start = idx(tx, ty);
      dist[start] = 0;
      push(start, 0);
      let cur = 0;
      const cellCost = (x, y) => {
        if (!this.passable(x, y)) return -1;
        let c = this.terrain[idx(x, y)] === T_SWAMP ? heavy ? 25 : 20 : 10;
        if (heavy && this.clearance[idx(x, y)] < 1) c += 30;
        return c;
      };
      while (cur < buckets.length) {
        const bucket = buckets[cur];
        if (!bucket || bucket.length === 0) {
          cur++;
          continue;
        }
        const i = bucket.pop();
        if (dist[i] !== cur) continue;
        const x = i % MAP_W, y = i / MAP_W | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx, ny = y + dy;
          const cc = cellCost(nx, ny);
          if (cc < 0) continue;
          if (dx && dy && (!this.passable(x + dx, y) || !this.passable(x, y + dy))) continue;
          const ni = idx(nx, ny);
          const nd = cur + cc * (dx && dy ? 14 : 10) / 10;
          if (nd < dist[ni]) {
            dist[ni] = nd;
            push(ni, nd);
          }
        }
      }
      if (this.flowCache.size > 40) this.flowCache.clear();
      this.flowCache.set(key, dist);
      return dist;
    }
    /** A* path; returns list of waypoints (cell centers) or null */
    findPath(sx, sy, tx, ty, heavy) {
      sx = Math.round(sx);
      sy = Math.round(sy);
      tx = Math.round(tx);
      ty = Math.round(ty);
      if (!inBounds(tx, ty)) return null;
      if (!this.passable(tx, ty)) {
        let best = null, bd = 1e9;
        for (let r = 1; r <= 5 && !best; r++)
          for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
            const nx = tx + dx, ny = ty + dy;
            if (this.passable(nx, ny)) {
              const d = Math.hypot(nx - sx, ny - sy);
              if (d < bd) {
                bd = d;
                best = { x: nx, y: ny };
              }
            }
          }
        if (!best) return null;
        tx = best.x;
        ty = best.y;
      }
      const N = MAP_W * MAP_H;
      const g = new Float64Array(N).fill(Infinity);
      const from = new Int32Array(N).fill(-1);
      const closed = new Uint8Array(N);
      const start = idx(sx, sy), goal = idx(tx, ty);
      const h = (i) => {
        const x = i % MAP_W, y = i / MAP_W | 0;
        const dx = Math.abs(x - tx), dy = Math.abs(y - ty);
        return dx + dy + (1.414 - 2) * Math.min(dx, dy);
      };
      const heap = [];
      const f = new Float64Array(N).fill(Infinity);
      const pushH = (i) => {
        heap.push(i);
        let c = heap.length - 1;
        while (c > 0) {
          const p = c - 1 >> 1;
          if (f[heap[p]] <= f[heap[c]]) break;
          [heap[p], heap[c]] = [heap[c], heap[p]];
          c = p;
        }
      };
      const popH = () => {
        const top = heap[0];
        const last2 = heap.pop();
        if (heap.length) {
          heap[0] = last2;
          let p = 0;
          for (; ; ) {
            const l = p * 2 + 1, r = l + 1;
            let m = p;
            if (l < heap.length && f[heap[l]] < f[heap[m]]) m = l;
            if (r < heap.length && f[heap[r]] < f[heap[m]]) m = r;
            if (m === p) break;
            [heap[p], heap[m]] = [heap[m], heap[p]];
            p = m;
          }
        }
        return top;
      };
      g[start] = 0;
      f[start] = h(start);
      pushH(start);
      let iter = 0;
      while (heap.length && iter++ < 9e3) {
        const i = popH();
        if (i === goal) {
          const path = [];
          let c = goal;
          while (c !== -1 && c !== start) {
            path.push({ x: c % MAP_W, y: c / MAP_W | 0 });
            c = from[c];
          }
          path.reverse();
          return path;
        }
        if (closed[i]) continue;
        closed[i] = 1;
        const x = i % MAP_W, y = i / MAP_W | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx, ny = y + dy;
          if (!this.passable(nx, ny)) continue;
          if (dx && dy && (!this.passable(x + dx, y) || !this.passable(x, y + dy))) continue;
          const ni = idx(nx, ny);
          if (closed[ni]) continue;
          let cost = this.terrain[ni] === T_SWAMP ? heavy ? 2.5 : 2 : 1;
          if (heavy && this.clearance[ni] < 1) cost += 3;
          const ng = g[i] + cost * (dx && dy ? 1.414 : 1);
          if (ng < g[ni]) {
            g[ni] = ng;
            from[ni] = i;
            f[ni] = ng + h(ni);
            pushH(ni);
          }
        }
      }
      return null;
    }
  };

  // src/sim/levels.ts
  var BASE_PLAYER = ["factory", "power"];
  var LEVELS = [
    { id: 0, nameKey: "level0", seed: 1e3, terrain: "flat", enemyIncome: 1, enemyChassis: ["light", "medium", "heavy"], garrison: 0, hqHpMul: 1, doctrine: "none", crystals: false, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER], enemyBuildings: [...BASE_PLAYER] },
    { id: 1, nameKey: "level1", seed: 1101, terrain: "groves", enemyIncome: 0.7, enemyChassis: ["light"], garrison: 0, hqHpMul: 1, doctrine: "none", crystals: false, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER], enemyBuildings: [...BASE_PLAYER] },
    { id: 2, nameKey: "level2", seed: 1202, terrain: "corridors", enemyIncome: 0.85, enemyChassis: ["light", "medium"], garrison: 0, hqHpMul: 1, doctrine: "none", crystals: false, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, "turret"], enemyBuildings: [...BASE_PLAYER, "turret"] },
    { id: 3, nameKey: "level3", seed: 1303, terrain: "swamp", enemyIncome: 0.95, enemyChassis: ["light", "medium"], garrison: 0, hqHpMul: 1, doctrine: "none", crystals: false, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, "turret", "dock"], enemyBuildings: [...BASE_PLAYER, "turret", "dock"] },
    { id: 4, nameKey: "level4", seed: 1404, terrain: "dense", enemyIncome: 1, enemyChassis: ["light", "medium", "heavy"], garrison: 0, hqHpMul: 1, doctrine: "none", crystals: true, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, "turret", "dock", "radar"], enemyBuildings: [...BASE_PLAYER, "turret", "dock", "radar"] },
    { id: 5, nameKey: "level5", seed: 1505, terrain: "gorge", enemyIncome: 1.1, enemyChassis: ["light", "medium", "heavy"], garrison: 2, hqHpMul: 1, doctrine: "defensive", crystals: true, enemyArtillery: false, tier2NeedsLab: false, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, "turret", "dock", "radar", "depot"], enemyBuildings: [...BASE_PLAYER, "turret", "dock", "radar", "depot"] },
    { id: 6, nameKey: "level6", seed: 1606, terrain: "fortress", enemyIncome: 1.05, enemyChassis: ["light", "medium", "heavy"], garrison: 0, hqHpMul: 1.25, doctrine: "defensive", crystals: true, enemyArtillery: true, tier2NeedsLab: true, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, "turret", "dock", "radar", "depot", "lab"], enemyBuildings: [...BASE_PLAYER, "turret", "dock", "radar", "depot", "artillery"] },
    { id: 7, nameKey: "level7", seed: 1707, terrain: "asym", enemyIncome: 1.15, enemyChassis: ["light", "medium", "heavy"], garrison: 3, hqHpMul: 1.25, doctrine: "aggressive", crystals: true, enemyArtillery: true, tier2NeedsLab: true, enemySecondFactory: false, playerBuildings: [...BASE_PLAYER, "turret", "dock", "radar", "depot", "lab"], enemyBuildings: [...BASE_PLAYER, "turret", "dock", "radar", "depot", "artillery"] }
  ];
  function endlessLevel(n) {
    const k = n - 7;
    return {
      id: n,
      nameKey: "levelN",
      seed: 1e3 + n * 137,
      terrain: "asym",
      enemyIncome: 1.15 * Math.pow(1.05, k),
      enemyChassis: ["light", "medium", "heavy"],
      garrison: 3 + Math.floor(k / 2),
      hqHpMul: 1.25,
      doctrine: "aggressive",
      crystals: true,
      enemyArtillery: true,
      tier2NeedsLab: true,
      enemySecondFactory: k >= 4,
      playerBuildings: [...BASE_PLAYER, "turret", "dock", "radar", "depot", "lab"],
      enemyBuildings: [...BASE_PLAYER, "turret", "dock", "radar", "depot", "artillery"]
    };
  }
  function getLevel(n) {
    return n <= 7 ? LEVELS[n] : endlessLevel(n);
  }

  // src/sim/catalog.ts
  var CHASSIS = {
    light: { mass: 8, hp: 60, volume: 10, baseSpeed: 3.2, heatCap: 10, vision: 24, cost: { metal: 20, comp: 0, cry: 0 }, tier: 1 },
    medium: { mass: 14, hp: 110, volume: 16, baseSpeed: 2.6, heatCap: 14, vision: 20, cost: { metal: 35, comp: 10, cry: 0 }, tier: 1 },
    heavy: { mass: 24, hp: 200, volume: 24, baseSpeed: 2, heatCap: 18, vision: 18, cost: { metal: 60, comp: 20, cry: 20 }, tier: 1 }
  };
  var ARMOR = {
    none: { mass: 0, hp: 0, volume: 0, reduction: 0, cost: { metal: 0, comp: 0, cry: 0 }, tier: 1 },
    plates: { mass: 4, hp: 40, volume: 2, reduction: 0, cost: { metal: 10, comp: 0, cry: 0 }, tier: 1 },
    reinforced: { mass: 9, hp: 90, volume: 4, reduction: 0.05, cost: { metal: 20, comp: 5, cry: 0 }, tier: 1 },
    heavy: { mass: 16, hp: 180, volume: 7, reduction: 0.1, cost: { metal: 35, comp: 10, cry: 0 }, tier: 1 },
    reactive: { mass: 10, hp: 140, volume: 4, reduction: 0.25, cost: { metal: 30, comp: 20, cry: 15 }, tier: 2 }
  };
  var WEAPON = {
    blaster: { mass: 3, volume: 2, power: 8, range: 6, dps: 12, interval: 0.5, heatPerShot: 1.5, indirect: false, mustStop: false, minRange: 0, aoe: 0, minChassis: "light", cost: { metal: 15, comp: 5, cry: 0 }, tier: 1 },
    cannon: { mass: 8, volume: 5, power: 15, range: 12, dps: 22, interval: 1.2, heatPerShot: 4, indirect: false, mustStop: false, minRange: 0, aoe: 0, minChassis: "medium", cost: { metal: 30, comp: 15, cry: 0 }, tier: 1 },
    plasma: { mass: 6, volume: 4, power: 25, range: 8, dps: 35, interval: 0.7, heatPerShot: 6, indirect: false, mustStop: false, minRange: 0, aoe: 0, minChassis: "medium", cost: { metal: 40, comp: 30, cry: 15 }, tier: 2 },
    railgun: { mass: 14, volume: 8, power: 30, range: 18, dps: 30, interval: 2, heatPerShot: 7, indirect: false, mustStop: true, minRange: 0, aoe: 0, minChassis: "heavy", cost: { metal: 50, comp: 35, cry: 25 }, tier: 2 },
    howitzer: { mass: 12, volume: 7, power: 18, range: 20, dps: 18, interval: 2.5, heatPerShot: 5, indirect: true, mustStop: true, minRange: 6, aoe: 2.2, minChassis: "medium", cost: { metal: 45, comp: 25, cry: 15 }, tier: 2 }
  };
  var ENGINE = {
    std: { mass: 3, volume: 3, supply: 20, thrust: 14, cost: { metal: 10, comp: 0, cry: 0 }, tier: 1 },
    turbo: { mass: 5, volume: 5, supply: 35, thrust: 26, cost: { metal: 20, comp: 10, cry: 0 }, tier: 1 }
  };
  var MODULE = {
    none: { mass: 0, volume: 0, power: 0, cost: { metal: 0, comp: 0, cry: 0 }, tier: 1 },
    radar: { mass: 2, volume: 2, power: 5, cost: { metal: 15, comp: 10, cry: 0 }, tier: 1 },
    cooler: { mass: 3, volume: 3, power: 3, cost: { metal: 10, comp: 5, cry: 0 }, tier: 1 }
  };
  var DRIVE_POWER = 4;
  var COOL_RATE = 3;
  function designCost(d, crystals) {
    const parts = [CHASSIS[d.chassis].cost, ARMOR[d.armor].cost, WEAPON[d.weapon].cost, ENGINE[d.engine].cost, MODULE[d.module].cost];
    const c = { metal: 0, comp: 0, cry: 0 };
    for (const p of parts) {
      c.metal += p.metal;
      c.comp += p.comp;
      c.cry += p.cry;
    }
    if (!crystals) {
      c.comp += c.cry;
      c.cry = 0;
    }
    return c;
  }
  function computeStats(d, crystals) {
    const ch = CHASSIS[d.chassis], ar = ARMOR[d.armor], w = WEAPON[d.weapon], en = ENGINE[d.engine], mo = MODULE[d.module];
    const mass = ch.mass + ar.mass + w.mass + en.mass + mo.mass;
    const speed = ch.baseSpeed * Math.min(1.3, Math.max(0.35, en.thrust / mass));
    const powerUse = DRIVE_POWER + w.power + mo.power;
    const volumeUse = en.volume + w.volume + ar.volume + mo.volume;
    const heatCap = ch.heatCap + (d.module === "cooler" ? 12 : 0);
    const cost = designCost(d, crystals);
    const buildTime = 2 + cost.metal / 12 + cost.comp / 8;
    const vision = ch.vision * (d.module === "radar" ? 1.3 : 1);
    return {
      hp: ch.hp + ar.hp,
      speed,
      dps: w.dps,
      range: w.range,
      minRange: w.minRange,
      indirect: w.indirect,
      mustStop: w.mustStop,
      aoe: w.aoe,
      interval: w.interval,
      shotDamage: w.dps * w.interval,
      heatPerShot: w.heatPerShot,
      heatCap,
      mass,
      powerUse,
      powerSupply: en.supply,
      volumeUse,
      volumeCap: ch.volume,
      reduction: ar.reduction,
      vision,
      cost,
      buildTime
    };
  }
  var CHASSIS_ORDER = ["light", "medium", "heavy"];
  function validateDesign(d, limits) {
    const errors = [];
    const warnings = [];
    if (!CHASSIS[d.chassis] || !ARMOR[d.armor] || !WEAPON[d.weapon] || !ENGINE[d.engine] || !MODULE[d.module]) {
      return { ok: false, errors: ["unknown-part"], warnings };
    }
    if (!limits.chassis.includes(d.chassis)) errors.push("chassis-locked");
    const tiers = [CHASSIS[d.chassis].tier, ARMOR[d.armor].tier, WEAPON[d.weapon].tier, ENGINE[d.engine].tier, MODULE[d.module].tier];
    if (!limits.tier2 && Math.max(...tiers) > 1) errors.push("tier2-locked");
    const s = computeStats(d, limits.crystals);
    if (s.volumeUse > s.volumeCap) errors.push("volume-exceeded");
    if (s.powerUse > s.powerSupply) errors.push("power-exceeded");
    if (CHASSIS_ORDER.indexOf(d.chassis) < CHASSIS_ORDER.indexOf(WEAPON[d.weapon].minChassis)) errors.push("chassis-too-light");
    if (s.speed < 1) warnings.push("very-slow");
    if (s.heatPerShot / s.interval > COOL_RATE + 1.5) warnings.push("overheats-fast");
    if (s.cost.metal >= 120) warnings.push("expensive");
    return { ok: errors.length === 0, errors, warnings };
  }
  var DEFAULT_DESIGN = { chassis: "light", armor: "plates", weapon: "blaster", engine: "std", module: "none" };
  function designEqual(a, b) {
    return a.chassis === b.chassis && a.armor === b.armor && a.weapon === b.weapon && a.engine === b.engine && a.module === b.module;
  }
  function statBars(s) {
    return {
      armor: Math.min(1, s.hp * (1 + s.reduction * 2) / 450),
      power: Math.min(1, s.dps * (1 + s.range / 12) / 70),
      speed: Math.min(1, s.speed / 4.2)
    };
  }

  // src/sim/actions.ts
  var DEFAULT_TACTICS = {
    stance: "attack",
    rangeFactor: 0.9,
    targetPriority: "nearest",
    retreatHp: 0.15,
    guardWorkers: false
  };
  function clampTactics(t) {
    const stance = ["attack", "defend", "retreat", "harass"];
    const prio = ["nearest", "workers", "weakest"];
    return {
      stance: t.stance && stance.includes(t.stance) ? t.stance : "attack",
      rangeFactor: Math.min(1.1, Math.max(0.4, t.rangeFactor ?? 0.9)),
      targetPriority: t.targetPriority && prio.includes(t.targetPriority) ? t.targetPriority : "nearest",
      retreatHp: Math.min(0.6, Math.max(0, t.retreatHp ?? 0.15)),
      guardWorkers: !!t.guardWorkers
    };
  }

  // src/sim/world.ts
  var DT = 0.05;
  var POP_CAP = 80;
  var BUILDINGS = {
    hq: { hp: 1500, radius: 3, cost: { metal: 0, comp: 0, cry: 0 }, buildTime: 60, draw: 10, supply: 60, vision: 24 },
    factory: { hp: 600, radius: 2, cost: { metal: 150, comp: 30, cry: 0 }, buildTime: 25, draw: 40, supply: 0, vision: 18 },
    power: { hp: 400, radius: 2, cost: { metal: 100, comp: 20, cry: 0 }, buildTime: 20, draw: 0, supply: 120, vision: 18 },
    turret: { hp: 350, radius: 1, cost: { metal: 120, comp: 30, cry: 0 }, buildTime: 15, draw: 20, supply: 0, vision: 18, range: 15, dps: 35, interval: 0.8 },
    dock: { hp: 400, radius: 2, cost: { metal: 140, comp: 20, cry: 0 }, buildTime: 18, draw: 60, supply: 0, vision: 18 },
    radar: { hp: 300, radius: 1, cost: { metal: 160, comp: 40, cry: 20 }, buildTime: 20, draw: 40, supply: 0, vision: 40 },
    depot: { hp: 350, radius: 2, cost: { metal: 180, comp: 0, cry: 0 }, buildTime: 20, draw: 10, supply: 0, vision: 18 },
    lab: { hp: 450, radius: 2, cost: { metal: 250, comp: 80, cry: 40 }, buildTime: 30, draw: 50, supply: 0, vision: 18 },
    artillery: { hp: 350, radius: 1, cost: { metal: 220, comp: 60, cry: 30 }, buildTime: 25, draw: 40, supply: 0, vision: 18, range: 28, dps: 25, interval: 2.5, indirect: true, aoe: 2.2 }
  };
  var World = class {
    map;
    level;
    rng;
    time = 0;
    tickN = 0;
    units = [];
    buildings = [];
    deposits = [];
    wrecks = [];
    projectiles = [];
    events = [];
    log = [];
    sides;
    winner = null;
    over = false;
    fogEnabled;
    nextId = 1;
    fogT = 0;
    grid = /* @__PURE__ */ new Map();
    hasForest = false;
    constructor(levelId = 0, seedOverride, fair = false) {
      this.level = getLevel(levelId);
      if (seedOverride !== void 0) this.level = { ...this.level, seed: seedOverride };
      if (fair) this.level = { ...this.level, enemyIncome: 1, garrison: 0, hqHpMul: 1, enemyArtillery: false, enemySecondFactory: false, enemyChassis: ["light", "medium", "heavy"] };
      this.map = new GameMap(this.level);
      this.rng = new Rng(this.level.seed ^ 2654435769);
      this.fogEnabled = this.level.terrain !== "flat";
      for (let i = 0; i < this.map.terrain.length; i++) if (this.map.terrain[i] === T_FOREST) {
        this.hasForest = true;
        break;
      }
      const mkSide = (incomeMul, chassis) => ({
        metal: 300,
        comp: 60,
        cry: 0,
        design: { ...DEFAULT_DESIGN },
        batchSize: 4,
        tactics: { ...DEFAULT_TACTICS },
        crystalReserve: 40,
        workerTarget: 8,
        incomeMul,
        allowedChassis: chassis,
        vis: new Uint8Array(MAP_W * MAP_H),
        explored: new Uint8Array(MAP_W * MAP_H),
        lastSeen: /* @__PURE__ */ new Map(),
        intel: null,
        produced: 0,
        lost: 0,
        mined: 0,
        ai: null,
        aiT: 0
      });
      this.sides = [mkSide(1, ["light", "medium", "heavy"]), mkSide(this.level.enemyIncome, this.level.enemyChassis)];
      for (const d of this.map.deposits) {
        this.deposits.push({ id: this.nextId++, x: d.x, y: d.y, type: d.type, amount: d.amount });
        this.blockArea(d.x, d.y, 1, 1);
      }
      for (let side = 0; side < 2; side++) {
        const hq = this.map.hq[side];
        this.placeBuilding(side, "hq", hq.x, hq.y, null, true);
        const dir = side === 0 ? 1 : -1;
        const factoryPad = side === 0 ? "b0-4" : "b1-3";
        const powerPad = side === 0 ? "b0-2" : "b1-0";
        this.placeBuilding(side, "factory", 0, 0, factoryPad, true);
        this.placeBuilding(side, "power", 0, 0, powerPad, true);
        if (this.level.crystals) this.sides[side].cry = 30;
        for (let i = 0; i < 4; i++) this.spawnWorker(side, hq.x + dir * (3 + i * 1.2), hq.y + 6.5 + i * 1.1);
      }
      for (let i = 0; i < this.level.garrison; i++) {
        const d = { chassis: "medium", armor: "reinforced", weapon: "cannon", engine: "std", module: "none" };
        const u = this.spawnRobot(1, d, this.map.hq[1].x - 6 - i % 2 * 2, this.map.hq[1].y - 4 + i * 3);
        u.garrison = true;
      }
      if (this.level.enemyArtillery) {
        this.placeBuilding(1, "artillery", 0, 0, this.freePad(1, "base")?.id ?? null, true);
      }
      if (this.level.enemySecondFactory) {
        this.placeBuilding(1, "factory", 0, 0, this.freePad(1, "base")?.id ?? null, true);
      }
      this.updateFog();
    }
    // ---------- helpers ----------
    blockArea(cx, cy, r, v) {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++)
        if (inBounds(cx + dx, cy + dy)) this.map.setBlocked(cx + dx, cy + dy, v);
    }
    freePad(side, label) {
      const pads = this.map.pads.filter((p) => p.buildingId === null && (p.side === side || p.side === -1));
      return pads.find((p) => p.label === label) ?? pads.find((p) => p.label === "base") ?? pads[0] ?? null;
    }
    buildingAt(type, side) {
      return this.buildings.find((b) => b.side === side && b.type === type && b.built);
    }
    hq(side) {
      return this.buildings.find((b) => b.side === side && b.type === "hq");
    }
    pop(side) {
      return this.units.reduce((n, u) => n + (u.side === side ? 1 : 0), 0);
    }
    army(side) {
      return this.units.filter((u) => u.side === side && u.kind === "robot" && !u.garrison);
    }
    workers(side) {
      return this.units.filter((u) => u.side === side && u.kind === "worker");
    }
    energy(side) {
      let supply = 0, draw = 0;
      for (const b of this.buildings) {
        if (b.side !== side || !b.built) continue;
        const def = BUILDINGS[b.type];
        supply += def.supply;
        if (b.type === "dock") {
          if (b.active) draw += def.draw;
        } else if (b.type === "factory") {
          if (b.queue.length) draw += def.draw;
        } else draw += def.draw;
      }
      draw += this.workers(side).length * 2;
      return { supply, draw, eff: draw > 0 ? Math.min(1, supply / draw) : 1 };
    }
    tier2Unlocked(side) {
      if (!this.level.tier2NeedsLab) return true;
      return !!this.buildingAt("lab", side);
    }
    limits(side) {
      return { tier2: this.tier2Unlocked(side), crystals: this.level.crystals, chassis: this.sides[side].allowedChassis };
    }
    spawnWorker(side, x, y) {
      const u = {
        id: this.nextId++,
        side,
        kind: "worker",
        x,
        y,
        px: x,
        py: y,
        hp: 40,
        maxHp: 40,
        design: null,
        stats: null,
        cargo: 0,
        cargoType: "metal",
        state: "idle",
        depositId: -1,
        wreckId: -1,
        frameId: -1,
        targetId: -1,
        cooldown: 0,
        heat: 0,
        overheated: false,
        path: null,
        goal: null,
        goalKey: "",
        repathT: 0,
        stuckT: 0,
        moved: 0,
        flash: 0,
        calmT: 0,
        garrison: false,
        retreating: false
      };
      this.units.push(u);
      return u;
    }
    spawnRobot(side, design, x, y) {
      const stats = computeStats(design, this.level.crystals);
      const u = {
        id: this.nextId++,
        side,
        kind: "robot",
        x,
        y,
        px: x,
        py: y,
        hp: stats.hp,
        maxHp: stats.hp,
        design,
        stats,
        cargo: 0,
        cargoType: "metal",
        state: "move",
        depositId: -1,
        wreckId: -1,
        frameId: -1,
        targetId: -1,
        cooldown: 0,
        heat: 0,
        overheated: false,
        path: null,
        goal: null,
        goalKey: "",
        repathT: 0,
        stuckT: 0,
        moved: 0,
        flash: 0,
        calmT: 0,
        garrison: false,
        retreating: false
      };
      this.units.push(u);
      this.sides[side].produced++;
      return u;
    }
    placeBuilding(side, type, x, y, padId, built) {
      const def = BUILDINGS[type];
      if (padId) {
        const p = this.map.pads.find((p2) => p2.id === padId);
        if (p) {
          x = p.x;
          y = p.y;
        }
      }
      const hp = type === "hq" ? def.hp * (side === 1 ? this.level.hqHpMul : 1) : def.hp;
      const b = {
        id: this.nextId++,
        side,
        type,
        x,
        y,
        hp: built ? hp : hp * 0.25,
        maxHp: hp,
        built,
        progress: built ? 1 : 0,
        workers: [],
        queue: [],
        cooldown: 0,
        padId,
        active: false,
        flash: 0
      };
      this.buildings.push(b);
      this.blockArea(x, y, def.radius, 1);
      if (padId) {
        const p = this.map.pads.find((p2) => p2.id === padId);
        if (p) p.buildingId = b.id;
      }
      return b;
    }
    // ---------- structured action execution (brief section 5) ----------
    validateAction(side, a) {
      const errors = [];
      const warnings = [];
      const s = this.sides[side];
      switch (a.type) {
        case "design.set": {
          const v = validateDesign(a.design, this.limits(side));
          errors.push(...v.errors);
          warnings.push(...v.warnings);
          if (designEqual(a.design, s.design)) warnings.push("no-change");
          break;
        }
        case "production.batch":
          if (!Number.isFinite(a.size) || a.size < 1 || a.size > 10) errors.push("bad-size");
          if (!this.buildingAt("factory", side)) errors.push("no-factory");
          break;
        case "production.components":
          if (!Number.isFinite(a.amount) || a.amount < 10 || a.amount > 100 || a.amount % 10) errors.push("bad-amount");
          if (s.metal < 20) errors.push("no-metal");
          break;
        case "production.workers":
          if (!Number.isFinite(a.count) || a.count < 1 || a.count > 6) errors.push("bad-count");
          break;
        case "tactics.set":
          break;
        case "build.place": {
          if (!this.level.playerBuildings.includes(a.building) && side === 0) errors.push("building-locked");
          if (!["factory", "power", "turret", "dock", "radar", "depot", "lab"].includes(a.building)) errors.push("bad-building");
          const pad = this.resolvePad(side, a.site);
          if (!pad) errors.push("no-site");
          const cost = BUILDINGS[a.building].cost;
          if (s.metal < cost.metal || s.comp < cost.comp || s.cry < cost.cry) errors.push("no-resources");
          if (this.buildings.filter((b) => b.side === side && !b.built).length >= 2) errors.push("too-many-sites");
          break;
        }
        case "build.cancel":
          if (!this.buildings.find((b) => b.id === a.frameId && b.side === side && !b.built)) errors.push("no-frame");
          break;
        case "build.second": {
          const b = this.buildings.find((b2) => b2.id === a.frameId && b2.side === side && !b2.built);
          if (!b) errors.push("no-frame");
          else if (b.workers.length >= 2) errors.push("already-two");
          else if (!this.workers(side).some((w) => w.frameId === -1)) errors.push("no-free-worker");
          break;
        }
        case "economy.crystalReserve":
          if (!Number.isFinite(a.value) || a.value < 0 || a.value > 300) errors.push("bad-value");
          break;
        default:
          errors.push("unknown-action");
      }
      return { ok: errors.length === 0, errors, warnings };
    }
    resolvePad(side, site) {
      if (site === "base") return this.freePad(side, "base");
      if (site === "north") return this.map.pads.find((p) => p.id === "f-n" && p.buildingId === null) ?? null;
      if (site === "south") return this.map.pads.find((p) => p.id === "f-s" && p.buildingId === null) ?? null;
      if (site === "forward") return this.map.pads.find((p) => p.side === -1 && p.buildingId === null) ?? null;
      return this.map.pads.find((p) => p.id === site && p.buildingId === null && (p.side === side || p.side === -1)) ?? null;
    }
    applyAction(side, a) {
      const v = this.validateAction(side, a);
      if (!v.ok) return v;
      const s = this.sides[side];
      switch (a.type) {
        case "design.set":
          s.design = { ...a.design };
          this.log.push({ t: this.time, key: "designChanged", side });
          break;
        case "production.batch": {
          s.batchSize = a.size;
          const f = this.buildingAt("factory", side);
          f.queue.push({ kind: "batch", design: { ...s.design }, remaining: a.size, total: a.size, t: 0 });
          break;
        }
        case "production.components": {
          const f = this.buildingAt("factory", side);
          if (f) f.queue.push({ kind: "components", remaining: a.amount / 10, total: a.amount / 10, t: 0 });
          else {
            const hq = this.hq(side);
            if (hq) hq.queue.push({ kind: "components", remaining: a.amount / 10, total: a.amount / 10, t: 0 });
          }
          break;
        }
        case "production.workers": {
          const hq = this.hq(side);
          if (hq) for (let i = 0; i < a.count; i++) hq.queue.push({ kind: "worker", remaining: 1, total: 1, t: 0 });
          break;
        }
        case "tactics.set":
          s.tactics = clampTactics({ ...s.tactics, ...a.tactics });
          this.log.push({ t: this.time, key: "tacticsChanged", side, params: s.tactics });
          break;
        case "build.place": {
          const pad = this.resolvePad(side, a.site);
          const def = BUILDINGS[a.building];
          s.metal -= def.cost.metal;
          s.comp -= def.cost.comp;
          s.cry -= def.cost.cry;
          const b = this.placeBuilding(side, a.building, pad.x, pad.y, pad.id, false);
          this.assignBuilder(b);
          this.log.push({ t: this.time, key: "buildOrdered", side, params: { building: a.building } });
          break;
        }
        case "build.cancel": {
          const b = this.buildings.find((b2) => b2.id === a.frameId);
          const def = BUILDINGS[b.type];
          s.metal += Math.floor(def.cost.metal * 0.75);
          s.comp += Math.floor(def.cost.comp * 0.75);
          s.cry += Math.floor(def.cost.cry * 0.75);
          this.removeBuilding(b);
          break;
        }
        case "build.second": {
          const b = this.buildings.find((b2) => b2.id === a.frameId);
          this.assignBuilder(b, 2);
          break;
        }
        case "economy.crystalReserve":
          s.crystalReserve = a.value;
          break;
      }
      return v;
    }
    assignBuilder(b, target = 1) {
      const ws = this.workers(b.side).filter((w) => w.frameId === -1 || w.frameId === b.id);
      ws.sort((a, c) => a.cargo - c.cargo || Math.hypot(a.x - b.x, a.y - b.y) - Math.hypot(c.x - b.x, c.y - b.y));
      const need = target - b.workers.length;
      for (let i = 0; i < need && i < ws.length; i++) {
        ws[i].frameId = b.id;
        ws[i].state = "build";
        ws[i].path = null;
        ws[i].goalKey = "";
        b.workers.push(ws[i].id);
      }
    }
    removeBuilding(b) {
      this.blockArea(b.x, b.y, BUILDINGS[b.type].radius, 0);
      if (b.padId) {
        const p = this.map.pads.find((p2) => p2.id === b.padId);
        if (p) p.buildingId = null;
      }
      for (const w of this.units) if (w.frameId === b.id) {
        w.frameId = -1;
        w.state = "idle";
      }
      this.buildings = this.buildings.filter((x) => x !== b);
    }
    // ---------- fog of war ----------
    updateFog() {
      for (let side = 0; side < 2; side++) {
        const s = this.sides[side];
        if (!this.fogEnabled) {
          s.vis.fill(1);
          s.explored.fill(1);
          continue;
        }
        s.vis.fill(0);
        const sources = [];
        for (const u of this.units) if (u.side === side) sources.push({ x: u.x, y: u.y, r: u.kind === "worker" ? 14 : u.stats.vision });
        for (const b of this.buildings) if (b.side === side && b.built) sources.push({ x: b.x, y: b.y, r: BUILDINGS[b.type].vision });
        for (const src of sources) {
          const r = Math.ceil(src.r);
          const x0 = Math.max(0, Math.floor(src.x - r)), x1 = Math.min(MAP_W - 1, Math.ceil(src.x + r));
          const y0 = Math.max(0, Math.floor(src.y - r)), y1 = Math.min(MAP_H - 1, Math.ceil(src.y + r));
          for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const i = idx(x, y);
            if (s.vis[i]) continue;
            if (Math.hypot(x - src.x, y - src.y) > src.r) continue;
            if (this.hasForest && !this.map.losClear(src.x, src.y, x, y)) continue;
            s.vis[i] = 1;
            s.explored[i] = 1;
          }
        }
        if (this.buildingAt("radar", side)) {
          const enemy = 1 - side;
          s.intel = {
            enemyCount: this.army(enemy).length,
            enemyDesign: this.buildingAt("factory", enemy)?.queue.find((q) => q.kind === "batch")?.design ?? this.sides[enemy].design
          };
        } else s.intel = null;
        for (const u of this.units) {
          if (u.side === side) continue;
          if (s.vis[idx(Math.round(u.x), Math.round(u.y))]) {
            s.lastSeen.set(u.id, { x: u.x, y: u.y, t: this.time, kind: u.kind, design: u.design });
          }
        }
        for (const [id, rec] of s.lastSeen) if (this.time - rec.t > 30) s.lastSeen.delete(id);
      }
    }
    visibleTo(side, x, y) {
      if (!this.fogEnabled) return true;
      const cx = Math.round(x), cy = Math.round(y);
      if (!inBounds(cx, cy)) return false;
      return !!this.sides[side].vis[idx(cx, cy)];
    }
    // ---------- spatial hash ----------
    rebuildGrid() {
      this.grid.clear();
      for (const u of this.units) {
        const key = Math.floor(u.x / 4) << 8 | Math.floor(u.y / 4);
        let arr = this.grid.get(key);
        if (!arr) {
          arr = [];
          this.grid.set(key, arr);
        }
        arr.push(u);
      }
    }
    near(x, y, r) {
      const out = [];
      const c0 = Math.floor((x - r) / 4), c1 = Math.floor((x + r) / 4);
      const r0 = Math.floor((y - r) / 4), r1 = Math.floor((y + r) / 4);
      for (let cx = c0; cx <= c1; cx++) for (let cy = r0; cy <= r1; cy++) {
        const arr = this.grid.get(cx << 8 | cy);
        if (arr) {
          for (const u of arr) if (Math.hypot(u.x - x, u.y - y) <= r) out.push(u);
        }
      }
      return out;
    }
    // ---------- main tick ----------
    tick() {
      if (this.over) return;
      this.time += DT;
      this.tickN++;
      this.rebuildGrid();
      this.fogT -= DT;
      if (this.fogT <= 0) {
        this.updateFog();
        this.fogT = 0.5;
      }
      for (const b of this.buildings) this.tickBuilding(b);
      for (const u of this.units) u.kind === "worker" ? this.tickWorker(u) : this.tickRobot(u);
      this.tickProjectiles();
      this.cleanupDead();
      for (let side = 0; side < 2; side++) {
        const s = this.sides[side];
        if (!s.ai) continue;
        s.aiT -= DT;
        if (s.aiT <= 0) {
          s.aiT = 0.5;
          s.ai.update(this, side);
        }
      }
      for (let side = 0; side < 2; side++) {
        if (this.workers(side).length === 0) {
          const hq = this.hq(side);
          if (hq && !hq.queue.some((q) => q.kind === "worker")) hq.queue.push({ kind: "worker", remaining: 1, total: 1, t: 0, free: true });
        }
      }
      for (let side = 0; side < 2; side++) {
        const hq = this.hq(side);
        if (!hq || hq.hp <= 0) {
          this.winner = 1 - side;
          this.over = true;
          this.log.push({ t: this.time, key: this.winner === 0 ? "victory" : "defeat", side: 0 });
        }
      }
    }
    tickBuilding(b) {
      b.flash = Math.max(0, b.flash - DT);
      const def = BUILDINGS[b.type];
      const s = this.sides[b.side];
      if (!b.built) {
        b.workers = b.workers.filter((id) => this.units.some((u) => u.id === id && u.frameId === b.id));
        if (b.workers.length === 0) this.assignBuilder(b);
        let rate = 0;
        for (const id of b.workers) {
          const w = this.units.find((u) => u.id === id);
          if (w && w.state === "build" && Math.hypot(w.x - b.x, w.y - b.y) <= def.radius + 2.2) rate += 1;
        }
        if (rate > 0) {
          const mul = b.workers.length >= 2 ? 1.6 : 1;
          b.progress += (rate >= 2 ? mul : rate) * DT / def.buildTime;
          b.hp = Math.min(b.maxHp, b.maxHp * (0.25 + 0.75 * b.progress));
        }
        if (b.progress >= 1) {
          b.built = true;
          b.hp = b.maxHp;
          for (const id of b.workers) {
            const w = this.units.find((u) => u.id === id);
            if (w) {
              w.frameId = -1;
              w.state = "idle";
            }
          }
          b.workers = [];
          this.events.push({ t: this.time, type: "built", x: b.x, y: b.y, side: b.side });
          this.log.push({ t: this.time, key: "buildDone", side: b.side, params: { building: b.type } });
        }
        return;
      }
      const en = this.energy(b.side);
      if (b.queue.length && (b.type === "factory" || b.type === "hq")) {
        const item = b.queue[0];
        b.active = true;
        if (item.kind === "batch") {
          const stats = computeStats(item.design, this.level.crystals);
          const cost = stats.cost;
          if (item.t === 0) {
            if (s.metal < cost.metal || s.comp < cost.comp || s.cry < cost.cry) {
              b.active = false;
              return;
            }
            if (this.pop(b.side) >= POP_CAP) {
              b.active = false;
              return;
            }
            s.metal -= cost.metal;
            s.comp -= cost.comp;
            s.cry -= cost.cry;
          }
          item.t += DT * en.eff / stats.buildTime;
          if (item.t >= 1) {
            const dir = b.side === 0 ? 1 : -1;
            this.spawnRobot(b.side, item.design, b.x + dir * (def.radius + 1.5), b.y + this.rng.range(-2, 2));
            this.events.push({ t: this.time, type: "produced", x: b.x, y: b.y, side: b.side });
            item.remaining--;
            item.t = 0;
            if (item.remaining <= 0) b.queue.shift();
          }
        } else if (item.kind === "components") {
          if (item.t === 0) {
            if (s.metal < 20) {
              b.active = false;
              return;
            }
            s.metal -= 20;
          }
          item.t += DT * en.eff / 3.5;
          if (item.t >= 1) {
            s.comp += 10;
            item.remaining--;
            item.t = 0;
            if (item.remaining <= 0) b.queue.shift();
          }
        } else if (item.kind === "worker") {
          if (item.t === 0 && !item.free) {
            if (s.metal < 30 || this.pop(b.side) >= POP_CAP) {
              b.active = false;
              return;
            }
            s.metal -= 30;
          }
          item.t += DT / 4;
          if (item.t >= 1) {
            const dir = b.side === 0 ? 1 : -1;
            this.spawnWorker(b.side, b.x + dir * 1.5, b.y + 5.5 + this.rng.range(0, 1.5));
            b.queue.shift();
          }
        }
      } else b.active = false;
      if (def.range && def.dps) {
        b.cooldown -= DT;
        if (b.cooldown <= 0) {
          const target = this.pickTarget(b.side, b.x, b.y, def.range, 0, "nearest", !!def.indirect, def.indirect ? 6 : 0);
          if (target) {
            b.cooldown = def.interval;
            const dmg = def.dps * def.interval;
            this.fire(b.side, b.x, b.y, target, dmg, def.aoe ?? 0, !!def.indirect, b.side === 0 ? "#3ee6ff" : "#ff5a3c");
          }
        }
      }
      if (b.type === "dock") {
        b.active = false;
        for (const u of this.near(b.x, b.y, def.radius + 2.5)) {
          if (u.side === b.side && u.hp < u.maxHp && (u.retreating || u.kind === "worker")) {
            u.hp = Math.min(u.maxHp, u.hp + 25 * DT);
            b.active = true;
          }
        }
      }
      if (b.type === "hq") {
        for (const u of this.near(b.x, b.y, def.radius + 2.5)) {
          if (u.side === b.side && u.hp < u.maxHp && (u.retreating || u.kind === "worker")) u.hp = Math.min(u.maxHp, u.hp + 10 * DT);
        }
      }
    }
    // ---------- movement ----------
    moveToward(u, gx, gy, speed, key) {
      if (u.goalKey !== key) {
        u.goalKey = key;
        u.path = null;
        u.repathT = 0;
      }
      u.repathT -= DT;
      const heavy = u.design?.chassis === "heavy";
      const dist = Math.hypot(gx - u.x, gy - u.y);
      if (dist < 0.35) return 0;
      let wx = gx, wy = gy;
      const direct = this.map.lineClear(u.x, u.y, gx, gy);
      if (direct) {
        u.path = null;
      } else {
        if (!u.path || u.repathT <= 0) {
          u.path = this.map.findPath(u.x, u.y, gx, gy, heavy);
          u.repathT = 1.5;
        }
        if (u.path && u.path.length) {
          while (u.path.length && Math.hypot(u.path[0].x - u.x, u.path[0].y - u.y) < 0.6) u.path.shift();
          if (u.path.length) {
            wx = u.path[0].x;
            wy = u.path[0].y;
          }
        } else if (!u.path) {
          const flow = this.map.flowTo(Math.round(gx), Math.round(gy), heavy);
          const cx = Math.round(u.x), cy = Math.round(u.y);
          let best = flow[idx(cx, cy)], bx = cx, by = cy;
          for (let dy2 = -1; dy2 <= 1; dy2++) for (let dx2 = -1; dx2 <= 1; dx2++) {
            if (!inBounds(cx + dx2, cy + dy2)) continue;
            const v = flow[idx(cx + dx2, cy + dy2)];
            if (v < best) {
              best = v;
              bx = cx + dx2;
              by = cy + dy2;
            }
          }
          if (best >= 1073741823) return 0;
          wx = bx;
          wy = by;
        }
      }
      let dx = wx - u.x, dy = wy - u.y;
      const d = Math.hypot(dx, dy) || 1;
      dx /= d;
      dy /= d;
      let sx = 0, sy = 0;
      for (const o of this.near(u.x, u.y, 1.1)) {
        if (o === u || o.side !== u.side) continue;
        const ox = u.x - o.x, oy = u.y - o.y;
        const od = Math.hypot(ox, oy);
        if (od > 1e-3 && od < 1.1) {
          sx += ox / od * (1.1 - od);
          sy += oy / od * (1.1 - od);
        }
      }
      dx += sx * 1.6;
      dy += sy * 1.6;
      const nd = Math.hypot(dx, dy) || 1;
      const terr = this.map.terrainSpeed(Math.round(u.x), Math.round(u.y), heavy);
      const step = Math.min(dist, speed * terr * DT);
      const nx = u.x + dx / nd * step, ny = u.y + dy / nd * step;
      const curBlocked = !this.map.passable(Math.round(u.x), Math.round(u.y));
      if (curBlocked) {
        u.x = nx;
        u.y = ny;
      } else if (this.map.passable(Math.round(nx), Math.round(ny))) {
        u.x = nx;
        u.y = ny;
      } else if (this.map.passable(Math.round(nx), Math.round(u.y))) u.x = nx;
      else if (this.map.passable(Math.round(u.x), Math.round(ny))) u.y = ny;
      const moved2 = Math.hypot(u.x - u.px, u.y - u.py);
      u.moved = moved2;
      if (moved2 < 5e-3 && dist > 1) {
        u.stuckT += DT;
        if (u.stuckT > 1.2) {
          u.path = null;
          u.repathT = 0;
          u.stuckT = 0;
          u.goalKey = "";
        }
      } else u.stuckT = 0;
      return moved2;
    }
    // ---------- workers ----------
    tickWorker(u) {
      u.px = u.x;
      u.py = u.y;
      u.flash = Math.max(0, u.flash - DT);
      const s = this.sides[u.side];
      const hq = this.hq(u.side);
      if (!hq) return;
      const en = this.energy(u.side);
      if (u.flash > 0 && u.hp < u.maxHp * 0.85 && u.state !== "flee") {
        u.state = "flee";
        u.path = null;
        u.goalKey = "";
      }
      if (u.state === "flee") {
        this.moveToward(u, hq.x, hq.y, 3.4, `flee${hq.id}`);
        if (Math.hypot(u.x - hq.x, u.y - hq.y) < 5) {
          u.calmT += DT;
          u.hp = Math.min(u.maxHp, u.hp + 5 * DT);
        }
        if (u.calmT > 4 && u.flash <= 0) {
          u.calmT = 0;
          u.state = u.frameId >= 0 ? "build" : "idle";
          u.goalKey = "";
        }
        return;
      }
      if (u.frameId >= 0) {
        const b = this.buildings.find((b2) => b2.id === u.frameId);
        if (!b || b.built) {
          u.frameId = -1;
          u.state = "idle";
        } else {
          u.state = "build";
          const def = BUILDINGS[b.type];
          this.moveToward(u, b.x, b.y + def.radius + 1.2, 3, `build${b.id}`);
          return;
        }
      }
      const speed = 3;
      if (u.state === "idle" || u.state === "toDeposit" || u.state === "toWreck") {
        if (u.cargo === 0) {
          let wreck = null, bd = 30;
          for (const wk of this.wrecks) {
            if (wk.metal <= 0) continue;
            const d2 = Math.hypot(wk.x - u.x, wk.y - u.y);
            if (d2 >= bd) continue;
            const danger = this.near(wk.x, wk.y, 10).some((o) => o.side !== u.side && o.kind === "robot");
            if (danger) continue;
            bd = d2;
            wreck = wk;
          }
          if (wreck && (u.state !== "toDeposit" || bd < 10)) {
            u.state = "toWreck";
            u.wreckId = wreck.id;
          }
        }
        if (u.state === "toWreck") {
          const w = this.wrecks.find((w2) => w2.id === u.wreckId && w2.metal > 0);
          if (!w) {
            u.state = "idle";
            u.wreckId = -1;
          } else {
            this.moveToward(u, w.x, w.y, speed, `wreck${w.id}`);
            if (Math.hypot(u.x - w.x, u.y - w.y) < 2) {
              const take = Math.min(5 * DT * en.eff, w.metal, 10 - u.cargo);
              u.cargo += take;
              w.metal -= take;
              u.cargoType = "metal";
              if (u.cargo >= 9.9 || w.metal <= 0) {
                u.state = "return";
                u.goalKey = "";
              }
            }
            return;
          }
        }
        if (u.depositId < 0 || !this.deposits.some((d2) => d2.id === u.depositId && d2.amount > 0)) {
          const wantCrystal = this.level.crystals && s.cry < s.crystalReserve && u.id % 3 === 0;
          const pool = this.deposits.filter((d2) => d2.amount > 0 && (wantCrystal ? d2.type === "crystal" : d2.type === "metal"));
          const list = pool.length ? pool : this.deposits.filter((d2) => d2.amount > 0 && d2.type === "metal");
          let best = null, bd = 1e9;
          for (const d2 of list) {
            const crowd = this.units.filter((o) => o.kind === "worker" && o.side === u.side && o.depositId === d2.id).length;
            const dist = Math.hypot(d2.x - u.x, d2.y - u.y) + crowd * 14;
            if (dist < bd) {
              bd = dist;
              best = d2;
            }
          }
          if (!best) {
            u.state = "idle";
            return;
          }
          u.depositId = best.id;
          u.cargoType = best.type;
          u.state = "toDeposit";
          u.goalKey = "";
        }
        const d = this.deposits.find((d2) => d2.id === u.depositId);
        this.moveToward(u, d.x, d.y, speed, `dep${d.id}`);
        if (Math.hypot(u.x - d.x, u.y - d.y) < 2.6) u.state = "mine";
        return;
      }
      if (u.state === "mine") {
        const d = this.deposits.find((d2) => d2.id === u.depositId);
        if (!d || d.amount <= 0) {
          u.state = u.cargo > 0 ? "return" : "idle";
          u.depositId = -1;
          u.goalKey = "";
          return;
        }
        const rate = (u.cargoType === "crystal" ? 2.5 : 5) * en.eff;
        const cap = u.cargoType === "crystal" ? 25 : 10;
        const take = Math.min(rate * DT, d.amount, cap - u.cargo);
        u.cargo += take;
        d.amount -= take;
        if (u.cargo >= cap - 0.01) {
          u.state = "return";
          u.goalKey = "";
        }
        return;
      }
      if (u.state === "return") {
        let drop = null, bd = 1e9;
        for (const b of this.buildings) {
          if (b.side !== u.side || !b.built || b.type !== "hq" && b.type !== "depot") continue;
          const d = Math.hypot(b.x - u.x, b.y - u.y);
          if (d < bd) {
            bd = d;
            drop = b;
          }
        }
        if (!drop) return;
        this.moveToward(u, drop.x, drop.y, speed, `drop${drop.id}`);
        if (Math.hypot(u.x - drop.x, u.y - drop.y) < BUILDINGS[drop.type].radius + 2) {
          if (u.cargoType === "crystal") s.cry += u.cargo * s.incomeMul;
          else s.metal += u.cargo * s.incomeMul;
          s.mined += u.cargo;
          this.events.push({ t: this.time, type: "deposit", x: drop.x, y: drop.y, side: u.side, data: { amount: u.cargo, kind: u.cargoType } });
          u.cargo = 0;
          u.state = "idle";
          u.depositId = -1;
          u.goalKey = "";
        }
      }
    }
    // ---------- combat ----------
    pickTarget(side, x, y, range, minRange, prio, indirect, indirectMin) {
      const enemy = 1 - side;
      const cands = [];
      for (const u of this.near(x, y, range)) {
        if (u.side !== enemy || u.hp <= 0) continue;
        const d = Math.hypot(u.x - x, u.y - y);
        if (d < (indirect ? indirectMin : minRange)) continue;
        if (!this.visibleTo(side, u.x, u.y)) continue;
        if (!indirect && this.hasForest && !this.map.losClear(x, y, u.x, u.y)) continue;
        cands.push(u);
      }
      for (const b of this.buildings) {
        if (b.side !== enemy || b.hp <= 0) continue;
        const d = Math.hypot(b.x - x, b.y - y);
        if (d > range || d < (indirect ? indirectMin : minRange)) continue;
        if (!this.visibleTo(side, b.x, b.y)) continue;
        if (!indirect && this.hasForest && !this.map.losClear(x, y, b.x, b.y)) continue;
        cands.push(b);
      }
      if (!cands.length) return null;
      const score = (c) => {
        const d = Math.hypot(c.x - x, c.y - y);
        const isUnit = "kind" in c;
        if (prio === "workers" && isUnit && c.kind === "worker") return d - 100;
        if (prio === "weakest" && isUnit) return c.hp - 1e3;
        return d + (isUnit ? 0 : 4);
      };
      cands.sort((a, b) => score(a) - score(b));
      return cands[0];
    }
    fire(side, x, y, target, dmg, aoe, indirect, color) {
      this.projectiles.push({
        x,
        y,
        tx: target.x,
        ty: target.y,
        targetId: target.id,
        speed: indirect ? 14 : 34,
        dmg,
        side,
        aoe,
        indirect,
        color
      });
      this.events.push({ t: this.time, type: "shot", x, y, side, data: { tx: target.x, ty: target.y, color, indirect } });
    }
    tickRobot(u) {
      u.px = u.x;
      u.py = u.y;
      u.flash = Math.max(0, u.flash - DT);
      u.cooldown -= DT;
      u.heat = Math.max(0, u.heat - 3 * DT);
      if (u.overheated && u.heat < u.stats.heatCap * 0.5) u.overheated = false;
      const s = this.sides[u.side];
      const st = u.stats;
      const tac = s.tactics;
      const hq = this.hq(u.side);
      const enemyHq = this.hq(1 - u.side);
      if (!u.retreating && u.hp < u.maxHp * tac.retreatHp) {
        u.retreating = true;
        u.goalKey = "";
        u.path = null;
      }
      if (u.retreating && u.hp > u.maxHp * 0.85) {
        u.retreating = false;
        u.goalKey = "";
      }
      const wantRetreat = u.retreating || tac.stance === "retreat" && !u.garrison;
      if (wantRetreat) {
        let drop = null, bd = 1e9;
        for (const b of this.buildings) {
          if (b.side !== u.side || !b.built || b.type !== "hq" && b.type !== "dock") continue;
          const d = Math.hypot(b.x - u.x, b.y - u.y);
          if (d < bd) {
            bd = d;
            drop = b;
          }
        }
        if (drop) {
          this.moveToward(u, drop.x, drop.y, st.speed, `ret${drop.id}`);
          if (Math.hypot(u.x - drop.x, u.y - drop.y) < BUILDINGS[drop.type].radius + 2.5) u.state = "heal";
          else u.state = "move";
        }
        return;
      }
      let target = this.pickTarget(u.side, u.x, u.y, st.range, st.minRange, tac.targetPriority, st.indirect, st.minRange);
      u.targetId = target ? target.id : -1;
      let gx, gy, key;
      if (u.garrison) {
        const h = this.hq(u.side);
        gx = h.x + (u.id % 3 - 1) * 3;
        gy = h.y + 4 + u.id % 2 * 2;
        key = `gar${u.id}`;
        if (target && Math.hypot(target.x - h.x, target.y - h.y) > 20) {
        }
      } else if (tac.stance === "defend") {
        const h = this.hq(u.side);
        const dir = u.side === 0 ? 1 : -1;
        gx = h.x + dir * 10;
        gy = h.y + (u.id % 5 - 2) * 3;
        key = `def${u.id}`;
      } else if (tac.stance === "harass") {
        const ew = this.units.find((o) => o.side !== u.side && o.kind === "worker" && this.visibleTo(u.side, o.x, o.y));
        if (ew) {
          gx = ew.x;
          gy = ew.y;
          key = `har${ew.id}`;
        } else if (enemyHq) {
          gx = enemyHq.x;
          gy = enemyHq.y;
          key = "atk";
        } else return;
      } else {
        if (enemyHq) {
          gx = enemyHq.x;
          gy = enemyHq.y;
          key = "atk";
        } else return;
      }
      let guardThreat = null;
      if (tac.guardWorkers && !u.garrison) {
        const ws = this.workers(u.side);
        let bd = 1e9;
        for (const w of ws) {
          for (const o of this.near(w.x, w.y, 12)) {
            if (o.side === u.side || o.kind !== "robot") continue;
            if (!this.visibleTo(u.side, o.x, o.y)) continue;
            const d = Math.hypot(o.x - u.x, o.y - u.y);
            if (d < bd) {
              bd = d;
              guardThreat = o;
            }
          }
        }
        if (guardThreat) {
          gx = guardThreat.x;
          gy = guardThreat.y;
          key = `guard${guardThreat.id}`;
          if (!target || Math.hypot(target.x - u.x, target.y - u.y) > st.range) target = guardThreat;
        }
      }
      const desired = st.range * tac.rangeFactor;
      let moved2 = 0;
      if (target) {
        const d = Math.hypot(target.x - u.x, target.y - u.y);
        const leashOk = !u.garrison || Math.hypot(u.x - this.hq(u.side).x, u.y - this.hq(u.side).y) < 16;
        if (d > desired && leashOk && !(tac.stance === "defend" && Math.hypot(u.x - gx, u.y - gy) > 12)) {
          moved2 = this.moveToward(u, target.x, target.y, st.speed, `tgt${target.id}`);
        } else if (d < st.minRange && st.indirect) {
          moved2 = this.moveToward(u, u.x + (u.x - target.x), u.y + (u.y - target.y), st.speed, `back${target.id}`);
        } else if (d < desired * 0.55 && st.range >= 10 && !st.mustStop) {
          moved2 = this.moveToward(u, u.x + (u.x - target.x) * 0.5, u.y + (u.y - target.y) * 0.5, st.speed * 0.6, `kite${target.id}`);
        }
        const canFire = d <= st.range && d >= st.minRange && u.cooldown <= 0 && !u.overheated && (!st.mustStop || moved2 < 0.01) && (st.indirect || !this.hasForest || this.map.losClear(u.x, u.y, target.x, target.y));
        if (canFire) {
          u.cooldown = st.interval;
          u.heat += st.heatPerShot;
          if (u.heat >= st.heatCap) u.overheated = true;
          this.fire(u.side, u.x, u.y, target, st.shotDamage, st.aoe, st.indirect, u.side === 0 ? "#3ee6ff" : "#ff5a3c");
        }
        u.state = moved2 > 0.01 ? "move" : "fight";
      } else {
        moved2 = this.moveToward(u, gx, gy, st.speed, key);
        u.state = "move";
      }
      u.moved = moved2;
    }
    tickProjectiles() {
      const alive = [];
      for (const p of this.projectiles) {
        if (!p.indirect) {
          const t = this.units.find((u) => u.id === p.targetId) ?? this.buildings.find((b) => b.id === p.targetId);
          if (t && t.hp > 0) {
            p.tx = t.x;
            p.ty = t.y;
          }
        }
        const dx = p.tx - p.x, dy = p.ty - p.y;
        const d = Math.hypot(dx, dy);
        const step = p.speed * DT;
        if (d <= step) {
          if (p.aoe > 0) {
            for (const u of this.units) {
              if (u.side === p.side || u.hp <= 0) continue;
              if (Math.hypot(u.x - p.tx, u.y - p.ty) <= p.aoe) this.damage(u, p.dmg * (1 - Math.hypot(u.x - p.tx, u.y - p.ty) / (p.aoe + 0.5)));
            }
            for (const b of this.buildings) {
              if (b.side === p.side || b.hp <= 0) continue;
              if (Math.hypot(b.x - p.tx, b.y - p.ty) <= p.aoe + BUILDINGS[b.type].radius) this.damage(b, p.dmg * 0.6);
            }
          } else {
            const t = this.units.find((u) => u.id === p.targetId) ?? this.buildings.find((b) => b.id === p.targetId);
            if (t && t.hp > 0 && Math.hypot(t.x - p.tx, t.y - p.ty) < 1.5) this.damage(t, p.dmg);
          }
          this.events.push({ t: this.time, type: "impact", x: p.tx, y: p.ty, side: p.side, data: { aoe: p.aoe, color: p.color } });
        } else {
          p.x += dx / d * step;
          p.y += dy / d * step;
          alive.push(p);
        }
      }
      this.projectiles = alive;
    }
    damage(t, dmg) {
      const red = "stats" in t && t.stats ? t.stats.reduction : 0;
      t.hp -= dmg * (1 - red);
      t.flash = 0.4;
      if ("kind" in t && t.kind === "worker" && t.frameId >= 0) {
      }
    }
    cleanupDead() {
      const deadU = this.units.filter((u) => u.hp <= 0);
      for (const u of deadU) {
        this.events.push({ t: this.time, type: "death", x: u.x, y: u.y, side: u.side, data: { kind: u.kind, design: u.design } });
        if (u.kind === "robot" && u.design) {
          const metal = Math.floor(computeStats(u.design, this.level.crystals).cost.metal * 0.4);
          if (metal > 0) this.wrecks.push({ id: this.nextId++, x: u.x, y: u.y, metal });
          this.sides[u.side].lost++;
        }
        if (u.frameId >= 0) {
          const b = this.buildings.find((b2) => b2.id === u.frameId);
          if (b) {
            b.workers = b.workers.filter((id) => id !== u.id);
            this.assignBuilder(b);
          }
        }
      }
      if (deadU.length) this.units = this.units.filter((u) => u.hp > 0);
      const deadB = this.buildings.filter((b) => b.hp <= 0);
      for (const b of deadB) {
        this.events.push({ t: this.time, type: "buildingDeath", x: b.x, y: b.y, side: b.side, data: { building: b.type } });
        this.log.push({ t: this.time, key: "buildingLost", side: b.side, params: { building: b.type } });
        this.removeBuilding(b);
      }
      this.wrecks = this.wrecks.filter((w) => w.metal > 0.5);
      if (this.wrecks.length > 120) this.wrecks.splice(0, this.wrecks.length - 120);
    }
    /** Compact context for an LLM agent (brief 10: short context, no full history). */
    agentContext(side) {
      const s = this.sides[side];
      const en = this.energy(side);
      const army = this.army(side);
      const byChassis = {};
      for (const u of army) byChassis[u.design.chassis] = (byChassis[u.design.chassis] ?? 0) + 1;
      const seen = [...s.lastSeen.values()].filter((r) => this.time - r.t < 10);
      const enemyRobots = seen.filter((r) => r.kind === "robot").length;
      const recent = this.log.filter((l) => this.time - l.t < 20).slice(-4).map((l) => l.key).join(",");
      const parts = [
        `map=${this.level.terrain} ${MAP_W}x${MAP_H}${this.fogEnabled ? " fog" : ""}`,
        side === 1 ? `doctrine=${this.level.doctrine}` : "",
        `t=${this.time.toFixed(0)}`,
        `metal=${s.metal.toFixed(0)} comp=${s.comp.toFixed(0)} cry=${s.cry.toFixed(0)}`,
        `energy=${en.supply}/${en.draw}`,
        `workers=${this.workers(side).length} army=${JSON.stringify(byChassis)}`,
        `design=${JSON.stringify(s.design)}`,
        `tactics=${JSON.stringify(s.tactics)}`,
        this.fogEnabled ? `seen_enemy=${enemyRobots} last_contact=${seen.length ? (this.time - Math.max(...seen.map((r) => r.t))).toFixed(0) : "none"}` : `enemy_army=${this.army(1 - side).length}`,
        s.intel ? `radar: enemy=${s.intel.enemyCount} enemy_design=${JSON.stringify(s.intel.enemyDesign)}` : "",
        `events=${recent}`
      ];
      return parts.filter(Boolean).join(" | ");
    }
  };

  // src/sim/ai.ts
  var PRESETS = {
    swarm: { chassis: "light", armor: "plates", weapon: "blaster", engine: "turbo", module: "none" },
    line: { chassis: "medium", armor: "reinforced", weapon: "blaster", engine: "std", module: "none" },
    sniper: { chassis: "medium", armor: "reinforced", weapon: "cannon", engine: "std", module: "none" },
    tank: { chassis: "heavy", armor: "heavy", weapon: "cannon", engine: "turbo", module: "cooler" },
    arty: { chassis: "medium", armor: "plates", weapon: "howitzer", engine: "turbo", module: "radar" }
  };
  var RuleAI = class {
    constructor(doctrine = "none", aggression = 1) {
      this.doctrine = doctrine;
      this.aggression = aggression;
    }
    doctrine;
    aggression;
    designT = 8;
    prodT = 1;
    tacT = 2;
    buildT = 12;
    lostAtLast = 0;
    lastPick = "sniper";
    raiding = false;
    update(w, side) {
      const s = w.sides[side];
      const dt = 0.5;
      this.designT -= dt;
      this.prodT -= dt;
      this.tacT -= dt;
      this.buildT -= dt;
      const army = w.army(side);
      const workers = w.workers(side);
      const enemy = 1 - side;
      if (this.prodT <= 0) {
        this.prodT = 2;
        if (workers.length < s.workerTarget && s.metal >= 60) {
          const hq = w.hq(side);
          if (hq && !hq.queue.some((q) => q.kind === "worker")) w.applyAction(side, { type: "production.workers", count: 1 });
        }
        const f = w.buildingAt("factory", side);
        const compUrgent = s.comp < 120 && s.metal > 300;
        if (f && (s.comp < 90 || compUrgent) && s.metal > 160 && !f.queue.some((q) => q.kind === "components")) {
          w.applyAction(side, { type: "production.components", amount: s.metal > 400 ? 100 : 50 });
          if (compUrgent) return;
        }
        const cap = Math.round((18 + w.level.id) * this.aggression);
        if (f && f.queue.length === 0 && army.length < cap) {
          const st = computeStats(s.design, w.level.crystals);
          const rich = s.metal > 350 ? 8 : s.batchSize;
          const size = Math.min(
            rich,
            Math.floor(s.metal / Math.max(1, st.cost.metal)),
            Math.floor(s.comp / Math.max(1, st.cost.comp)),
            st.cost.cry > 0 ? Math.floor(s.cry / st.cost.cry) : 99
          );
          if (size >= 2 || size >= 1 && army.length < 4) {
            w.applyAction(side, { type: "production.batch", size: Math.max(1, size) });
          }
        }
      }
      if (this.designT <= 0) {
        this.designT = 20;
        const seen = w.fogEnabled ? [...s.lastSeen.values()].filter((r) => r.kind === "robot" && w.time - r.t < 25 && r.design) : w.army(enemy).map((u) => ({ design: u.design, t: w.time, kind: "robot", x: u.x, y: u.y }));
        let long = 0, heavy = 0, light = 0;
        for (const r of seen) {
          const d = r.design;
          if (d.weapon === "cannon" || d.weapon === "railgun" || d.weapon === "howitzer") long++;
          if (d.chassis === "heavy") heavy++;
          if (d.chassis === "light") light++;
        }
        const lostDelta = s.lost - this.lostAtLast;
        this.lostAtLast = s.lost;
        let pick = this.lastPick;
        if (seen.length === 0) pick = "sniper";
        else if (heavy > seen.length * 0.3) pick = "swarm";
        else if (long > seen.length * 0.5) pick = "swarm";
        else if (light > seen.length * 0.6) pick = "sniper";
        else pick = "sniper";
        if (lostDelta >= 3 && pick === this.lastPick) pick = pick === "sniper" ? "tank" : "sniper";
        if (this.doctrine === "defensive" && seen.length > 0) pick = heavy >= 2 ? "sniper" : "tank";
        if (this.doctrine === "aggressive" && seen.length > 0 && long <= seen.length / 2) pick = "swarm";
        const ehq = w.hq(1 - side);
        if (w.time > 240 && ehq && ehq.hp >= ehq.maxHp * 0.98 && pick === "line") pick = "tank";
        if (w.tier2Unlocked(side) && w.level.crystals && s.cry >= 30 && heavy > 0) {
          const arty = PRESETS.arty;
          if (w.validateAction(side, { type: "design.set", design: arty }).ok) pick = "arty";
        }
        const allowed = (d) => s.allowedChassis.includes(d.chassis) && w.validateAction(side, { type: "design.set", design: d }).ok;
        let design = PRESETS[pick];
        if (!allowed(design)) {
          design = PRESETS.line;
          pick = "line";
        }
        if (!allowed(design)) design = PRESETS.swarm;
        if (allowed(design)) {
          this.lastPick = pick;
          w.applyAction(side, { type: "design.set", design });
        }
      }
      if (this.tacT <= 0) {
        this.tacT = 3;
        const hq = w.hq(side);
        const threat = hq ? [...s.lastSeen.values()].some((r) => w.time - r.t < 8 && Math.hypot(r.x - hq.x, r.y - hq.y) < 22) : false;
        const ehqVisible = w.hq(1 - side);
        let threshold = this.doctrine === "aggressive" ? 5 : this.doctrine === "defensive" ? 10 : 6;
        if (w.time > 420) threshold = Math.min(threshold, 4);
        const push = s.metal > 420 || ehqVisible && ehqVisible.hp < ehqVisible.maxHp * 0.6;
        if (threat && army.length < 4 && !push) w.applyAction(side, { type: "tactics.set", tactics: { stance: "defend", guardWorkers: true } });
        else if (army.length >= threshold || push) w.applyAction(side, { type: "tactics.set", tactics: { stance: "attack", guardWorkers: threat } });
        else w.applyAction(side, { type: "tactics.set", tactics: { stance: "defend", guardWorkers: true } });
        if (this.doctrine === "defensive") w.applyAction(side, { type: "tactics.set", tactics: { rangeFactor: 1, retreatHp: 0.3 } });
        else if (s.lost - w.sides[1 - side].lost > 4) w.applyAction(side, { type: "tactics.set", tactics: { retreatHp: 0.3 } });
      }
      if (this.buildT <= 0) {
        this.buildT = 10;
        const available = side === 0 ? w.level.playerBuildings : w.level.enemyBuildings;
        const count = (t) => w.buildings.filter((b) => b.side === side && b.type === t).length;
        if (!w.buildingAt("factory", side) && s.metal >= 150) w.applyAction(side, { type: "build.place", building: "factory", site: "base" });
        if (!w.buildingAt("power", side) && s.metal >= 100) w.applyAction(side, { type: "build.place", building: "power", site: "base" });
        const tryBuild = (t, site, max) => {
          if (!available.includes(t) || count(t) >= max) return false;
          const r = w.applyAction(side, { type: "build.place", building: t, site });
          return r.ok;
        };
        if (w.level.id >= 2) tryBuild("turret", "base", 2);
        if (w.level.id >= 3) tryBuild("dock", "base", 1);
        if (w.level.id >= 4 && w.level.crystals) tryBuild("radar", "base", 1);
        if (w.level.id >= 5) tryBuild("depot", "forward", 1);
        if (w.level.id >= 6 && side === 0 && (w.time > 240 || w.level.enemyArtillery && w.time > 100)) tryBuild("lab", "base", 1);
        if (w.level.crystals && s.cry < 20) w.applyAction(side, { type: "economy.crystalReserve", value: 60 });
      }
    }
  };

  // src/llm/client.ts
  function emptyUsage() {
    return { calls: 0, coins: 0, ms: 0, tokensIn: 0, tokensOut: 0 };
  }
  function newLedger(balance = 100, limit = 60) {
    return { balance, limit, spent: 0, services: { asr: emptyUsage(), tts: emptyUsage(), production: emptyUsage(), tactics: emptyUsage() } };
  }

  // src/llm/fixtures.ts
  var FIXTURES = [
    {
      id: "front-armor-cannon",
      patterns: [/брон.*пушк|пушк.*брон|лобов.* брон.*пушк|armor.*cannon|cannon.*armor|corazza.*cannone|cannone.*corazza/],
      response: {
        reply: "",
        actions: [{ type: "design.set", design: { chassis: "medium", armor: "reinforced", weapon: "cannon", engine: "std", module: "none" } }]
      },
      replies: [
        "\u0423\u0441\u0438\u043B\u044E \u043B\u043E\u0431\u043E\u0432\u0443\u044E \u0431\u0440\u043E\u043D\u044E \u0438 \u043F\u043E\u0441\u0442\u0430\u0432\u043B\u044E \u0434\u0430\u043B\u044C\u043D\u043E\u0431\u043E\u0439\u043D\u0443\u044E \u043F\u0443\u0448\u043A\u0443 \u043D\u0430 \u0441\u0440\u0435\u0434\u043D\u0435\u0435 \u0448\u0430\u0441\u0441\u0438. \u041C\u0430\u0448\u0438\u043D\u0430 \u0441\u0442\u0430\u043D\u0435\u0442 \u043C\u0435\u0434\u043B\u0435\u043D\u043D\u0435\u0435 \u0438 \u0434\u043E\u0440\u043E\u0436\u0435, \u0437\u0430\u0442\u043E \u0431\u044C\u0451\u0442 \u0434\u0430\u043B\u044C\u0448\u0435 \u0432\u0440\u0430\u0436\u0435\u0441\u043A\u0438\u0445 \u0431\u043B\u0430\u0441\u0442\u0435\u0440\u043E\u0432. \u041D\u043E\u0432\u0430\u044F \u043A\u043E\u043D\u0444\u0438\u0433\u0443\u0440\u0430\u0446\u0438\u044F \u043F\u043E\u0439\u0434\u0451\u0442 \u0432 \u0441\u043B\u0435\u0434\u0443\u044E\u0449\u0443\u044E \u043F\u0430\u0440\u0442\u0438\u044E.",
        "I will reinforce the front armor and mount a long-range cannon on a medium chassis. Slower and pricier, but it outranges enemy blasters. The new config goes into the next batch.",
        "Rinforzer\xF2 la corazza frontale e monter\xF2 un cannone a lunga gittata su telaio medio. Pi\xF9 lento e costoso, ma supera in gittata i blaster nemici. La nuova configurazione andr\xE0 nel prossimo lotto."
      ]
    },
    {
      id: "more-armor-less-speed",
      patterns: [/больше брон|усиль брон|тяжёл.* брон|more armor|heavy armor|più corazza|corazza pesante/],
      response: {
        reply: "",
        actions: [{ type: "design.set", design: { chassis: "heavy", armor: "heavy", weapon: "cannon", engine: "turbo", module: "cooler" } }]
      },
      replies: [
        "\u0421\u0442\u0430\u0432\u043B\u044E \u0442\u044F\u0436\u0451\u043B\u0443\u044E \u0431\u0440\u043E\u043D\u044E \u043D\u0430 \u0442\u044F\u0436\u0451\u043B\u043E\u0435 \u0448\u0430\u0441\u0441\u0438 \u0441 \u043F\u0443\u0448\u043A\u043E\u0439 \u0438 \u0442\u0443\u0440\u0431\u043E\u043F\u0440\u0438\u0432\u043E\u0434\u043E\u043C. \u0421\u043A\u043E\u0440\u043E\u0441\u0442\u044C \u0437\u0430\u043C\u0435\u0442\u043D\u043E \u0443\u043F\u0430\u0434\u0451\u0442, \u0441\u0442\u043E\u0438\u043C\u043E\u0441\u0442\u044C \u0432\u044B\u0440\u0430\u0441\u0442\u0435\u0442, \u0437\u0430\u0442\u043E \u043B\u0438\u043D\u0438\u044F \u0431\u0443\u0434\u0435\u0442 \u0434\u0435\u0440\u0436\u0430\u0442\u044C\u0441\u044F \u0434\u043E\u043B\u0433\u043E. \u0418\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u044F \u2014 \u0441\u043E \u0441\u043B\u0435\u0434\u0443\u044E\u0449\u0435\u0439 \u043F\u0430\u0440\u0442\u0438\u0438.",
        "Heavy armor on a heavy chassis with a cannon and turbo drive. Speed drops a lot and cost rises, but the line will hold. Changes apply to the next batch.",
        "Corazza pesante su telaio pesante con cannone e turbo. La velocit\xE0 cala molto e il costo sale, ma la linea terr\xE0. Le modifiche valgono dal prossimo lotto."
      ]
    },
    {
      id: "fast",
      patterns: [/скорост|быстр|fast|speed|veloc/],
      response: {
        reply: "",
        actions: [{ type: "design.set", design: { chassis: "light", armor: "plates", weapon: "blaster", engine: "turbo", module: "none" } }]
      },
      replies: [
        "\u041B\u0451\u0433\u043A\u043E\u0435 \u0448\u0430\u0441\u0441\u0438, \u0442\u0443\u0440\u0431\u043E\u043F\u0440\u0438\u0432\u043E\u0434, \u0431\u043B\u0430\u0441\u0442\u0435\u0440 \u0438 \u043B\u0451\u0433\u043A\u0438\u0435 \u043F\u043B\u0430\u0441\u0442\u0438\u043D\u044B. \u0411\u044B\u0441\u0442\u0440\u0430\u044F \u0438 \u0434\u0435\u0448\u0451\u0432\u0430\u044F \u043C\u0430\u0448\u0438\u043D\u0430 \u0434\u043B\u044F \u043E\u0431\u0445\u043E\u0434\u043E\u0432 \u0438 \u0440\u0435\u0439\u0434\u043E\u0432, \u043D\u043E \u0431\u0440\u043E\u043D\u044F \u0441\u043B\u0430\u0431\u0430\u044F. \u0421\u043E \u0441\u043B\u0435\u0434\u0443\u044E\u0449\u0435\u0439 \u043F\u0430\u0440\u0442\u0438\u0438.",
        "Light chassis, turbo drive, blaster and light plates. Fast and cheap for flanks and raids, but thin armor. Next batch onward.",
        "Telaio leggero, turbo, blaster e piastre leggere. Veloce ed economico per aggiramenti e incursioni, ma corazza debole. Dal prossimo lotto."
      ]
    },
    {
      id: "cheap-swarm",
      patterns: [/дешев|массов|cheap|swarm|economic|mass/],
      response: {
        reply: "",
        actions: [
          { type: "design.set", design: { chassis: "light", armor: "none", weapon: "blaster", engine: "std", module: "none" } },
          { type: "production.batch", size: 8 }
        ]
      },
      replies: [
        "\u0421\u0430\u043C\u044B\u0439 \u0434\u0435\u0448\u0451\u0432\u044B\u0439 \u0432\u0430\u0440\u0438\u0430\u043D\u0442: \u043B\u0451\u0433\u043A\u043E\u0435 \u0448\u0430\u0441\u0441\u0438 \u0431\u0435\u0437 \u0431\u0440\u043E\u043D\u0438, \u0431\u043B\u0430\u0441\u0442\u0435\u0440. \u0417\u0430\u043F\u0443\u0441\u043A\u0430\u044E \u043F\u0430\u0440\u0442\u0438\u044E \u0438\u0437 8 \u2014 \u0447\u0438\u0441\u043B\u043E\u043C \u0437\u0430\u0434\u0430\u0432\u0438\u043C. \u041A\u0430\u0447\u0435\u0441\u0442\u0432\u043E \u043E\u0442\u0434\u0435\u043B\u044C\u043D\u043E\u0439 \u043C\u0430\u0448\u0438\u043D\u044B \u043D\u0438\u0437\u043A\u043E\u0435.",
        "Cheapest option: light chassis, no armor, blaster. Launching a batch of 8 \u2014 win by numbers. Individual quality is low.",
        "Opzione pi\xF9 economica: telaio leggero senza corazza, blaster. Lancio un lotto da 8: vinciamo col numero. Qualit\xE0 individuale bassa."
      ]
    },
    {
      id: "plasma",
      patterns: [/плазм|plasma/],
      response: { reply: "", actions: [{ type: "design.set", design: { chassis: "medium", armor: "reinforced", weapon: "plasma", engine: "turbo", module: "none" } }] },
      replies: ["\u041F\u043B\u0430\u0437\u043C\u0435\u043D\u043D\u0430\u044F \u043F\u0443\u0448\u043A\u0430: \u0432\u044B\u0441\u043E\u043A\u0438\u0439 \u0443\u0440\u043E\u043D, \u043D\u043E \u0441\u0438\u043B\u044C\u043D\u043E\u0435 \u0442\u0435\u043F\u043B\u043E\u0432\u044B\u0434\u0435\u043B\u0435\u043D\u0438\u0435 \u0438 \u043D\u0443\u0436\u0435\u043D \u0442\u0443\u0440\u0431\u043E\u043F\u0440\u0438\u0432\u043E\u0434. \u0422\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u043B\u0430\u0431\u043E\u0440\u0430\u0442\u043E\u0440\u0438\u044F \u0438 \u043A\u0440\u0438\u0441\u0442\u0430\u043B\u043B\u044B.", "Plasma gun: high damage but heavy heat and a turbo drive is required. Needs a lab and crystals.", "Cannone al plasma: alto danno ma molto calore e serve il turbo. Servono laboratorio e cristalli."]
    },
    {
      id: "railgun",
      patterns: [/рельс|railgun/],
      response: { reply: "", actions: [{ type: "design.set", design: { chassis: "heavy", armor: "heavy", weapon: "railgun", engine: "turbo", module: "cooler" } }] },
      replies: ["\u0420\u0435\u043B\u044C\u0441\u043E\u0442\u0440\u043E\u043D \u043D\u0430 \u0442\u044F\u0436\u0451\u043B\u043E\u043C \u0448\u0430\u0441\u0441\u0438: \u0434\u0430\u043B\u044C\u043D\u043E\u0441\u0442\u044C 18, \u0441\u0442\u0440\u0435\u043B\u044F\u0435\u0442 \u0442\u043E\u043B\u044C\u043A\u043E \u0441 \u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0438. \u041E\u0447\u0435\u043D\u044C \u0434\u043E\u0440\u043E\u0433\u043E, \u043D\u0443\u0436\u043D\u0430 \u043B\u0430\u0431\u043E\u0440\u0430\u0442\u043E\u0440\u0438\u044F.", "Railgun on a heavy chassis: range 18, fires only when stopped. Very expensive, requires a lab.", "Railgun su telaio pesante: gittata 18, spara solo da fermo. Costosissimo, serve il laboratorio."]
    },
    {
      id: "howitzer",
      patterns: [/гаубиц|howitzer|obice|артилл/],
      response: { reply: "", actions: [{ type: "design.set", design: { chassis: "medium", armor: "plates", weapon: "howitzer", engine: "turbo", module: "radar" } }] },
      replies: ["\u0413\u0430\u0443\u0431\u0438\u0446\u0430 \u0441\u0442\u0440\u0435\u043B\u044F\u0435\u0442 \u043D\u0430\u0432\u0435\u0441\u043E\u043C \u0447\u0435\u0440\u0435\u0437 \u043B\u0435\u0441 \u043F\u043E \u043F\u043E\u0434\u0441\u0432\u0435\u0447\u0435\u043D\u043D\u044B\u043C \u0446\u0435\u043B\u044F\u043C, \u043C\u0438\u043D\u0438\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u0434\u0438\u0441\u0442\u0430\u043D\u0446\u0438\u044F 6. \u0421\u0442\u0430\u0432\u043B\u044E \u0440\u0430\u0434\u0430\u0440 \u0434\u043B\u044F \u043E\u0431\u0437\u043E\u0440\u0430. \u041D\u0443\u0436\u043D\u0430 \u043B\u0430\u0431\u043E\u0440\u0430\u0442\u043E\u0440\u0438\u044F.", "The howitzer fires indirectly over forest at spotted targets, min range 6. Adding a radar module for vision. Requires a lab.", "L\u2019obice spara ad alzo sopra il bosco su bersagli segnalati, gittata minima 6. Aggiungo il radar. Serve il laboratorio."]
    },
    {
      id: "reactive",
      patterns: [/реактивн|reactive|reattiv/],
      response: { reply: "", actions: [{ type: "design.set", design: { chassis: "medium", armor: "reactive", weapon: "cannon", engine: "turbo", module: "none" } }] },
      replies: ["\u0420\u0435\u0430\u043A\u0442\u0438\u0432\u043D\u0430\u044F \u0431\u0440\u043E\u043D\u044F \u0433\u0430\u0441\u0438\u0442 \u0447\u0435\u0442\u0432\u0435\u0440\u0442\u044C \u0443\u0440\u043E\u043D\u0430 \u0438 \u043B\u0435\u0433\u0447\u0435 \u0442\u044F\u0436\u0451\u043B\u043E\u0439. \u041D\u0443\u0436\u043D\u044B \u043B\u0430\u0431\u043E\u0440\u0430\u0442\u043E\u0440\u0438\u044F \u0438 \u043A\u0440\u0438\u0441\u0442\u0430\u043B\u043B\u044B.", "Reactive armor absorbs a quarter of damage and is lighter than heavy plates. Needs a lab and crystals.", "La corazza reattiva assorbe un quarto del danno ed \xE8 pi\xF9 leggera. Servono laboratorio e cristalli."]
    },
    {
      id: "keep-distance",
      patterns: [/дальнобойн.* атаку|держ.* дистанц|keep.* distance|long.range attack|attacco.* distanza/],
      response: { reply: "", actions: [{ type: "tactics.set", tactics: { stance: "attack", rangeFactor: 1, targetPriority: "nearest" } }] },
      replies: ["\u041D\u0430\u0441\u0442\u0443\u043F\u0430\u044E, \u0434\u0435\u0440\u0436\u0430 \u043C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u0443\u044E \u0434\u0438\u0441\u0442\u0430\u043D\u0446\u0438\u044E \u043E\u0433\u043D\u044F. \u0414\u0430\u043B\u044C\u043D\u043E\u0431\u043E\u0439\u043D\u044B\u0435 \u043C\u0430\u0448\u0438\u043D\u044B \u0431\u0443\u0434\u0443\u0442 \u043E\u0442\u0445\u043E\u0434\u0438\u0442\u044C \u043F\u0440\u0438 \u0441\u0431\u043B\u0438\u0436\u0435\u043D\u0438\u0438 \u0432\u0440\u0430\u0433\u0430.", "Advancing while keeping maximum firing distance. Ranged units will back off when the enemy closes in.", "Avanzo mantenendo la massima distanza di fuoco. Le unit\xE0 a lungo raggio arretrano se il nemico si avvicina."]
    },
    {
      id: "attack",
      patterns: [/наступ|атак|attack|attacca|advance|вперёд/],
      response: { reply: "", actions: [{ type: "tactics.set", tactics: { stance: "attack", guardWorkers: false } }] },
      replies: ["\u0410\u0440\u043C\u0438\u044F \u043D\u0430\u0441\u0442\u0443\u043F\u0430\u0435\u0442 \u043D\u0430 \u0431\u0430\u0437\u0443 \u043F\u0440\u043E\u0442\u0438\u0432\u043D\u0438\u043A\u0430. \u0414\u043E\u0431\u044B\u0442\u0447\u0438\u043A\u0438 \u043E\u0441\u0442\u0430\u044E\u0442\u0441\u044F \u0431\u0435\u0437 \u043F\u0440\u0438\u043A\u0440\u044B\u0442\u0438\u044F.", "The army advances on the enemy base. Workers are left without cover.", "L\u2019esercito avanza sulla base nemica. I raccoglitori restano senza copertura."]
    },
    {
      id: "defend",
      patterns: [/оборон|защищ|держ.* позиц|defend|difendi|hold/],
      response: { reply: "", actions: [{ type: "tactics.set", tactics: { stance: "defend", guardWorkers: true } }] },
      replies: ["\u041F\u0435\u0440\u0435\u0445\u043E\u0436\u0443 \u043A \u043E\u0431\u043E\u0440\u043E\u043D\u0435 \u0431\u0430\u0437\u044B \u0438 \u043F\u0440\u0438\u043A\u0440\u044B\u0432\u0430\u044E \u0434\u043E\u0431\u044B\u0442\u0447\u0438\u043A\u043E\u0432.", "Switching to base defense and covering the workers.", "Passo alla difesa della base e copro i raccoglitori."]
    },
    {
      id: "retreat",
      patterns: [/отступ|retreat|ritira/],
      response: { reply: "", actions: [{ type: "tactics.set", tactics: { stance: "retreat", retreatHp: 0.35 } }] },
      replies: ["\u0412\u0441\u0435 \u043C\u0430\u0448\u0438\u043D\u044B \u043E\u0442\u0445\u043E\u0434\u044F\u0442 \u043A \u0448\u0442\u0430\u0431\u0443 \u0438 \u0440\u0435\u043C\u043E\u043D\u0442\u043D\u044B\u043C \u0434\u043E\u043A\u0430\u043C \u043D\u0430 \u0432\u043E\u0441\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0435.", "All units fall back to the HQ and repair docks to recover.", "Tutte le unit\xE0 ripiegano al quartier generale e ai dock per riparazioni."]
    },
    {
      id: "harass",
      patterns: [/рейд|харасс|harass|incurs/],
      response: { reply: "", actions: [{ type: "tactics.set", tactics: { stance: "harass", targetPriority: "workers" } }] },
      replies: ["\u041E\u0442\u043F\u0440\u0430\u0432\u043B\u044F\u044E \u0440\u0435\u0439\u0434 \u043D\u0430 \u0432\u0440\u0430\u0436\u0435\u0441\u043A\u0438\u0445 \u0434\u043E\u0431\u044B\u0442\u0447\u0438\u043A\u043E\u0432 \u2014 \u043F\u043E\u0434\u0440\u044B\u0432\u0430\u044E \u0438\u0445 \u044D\u043A\u043E\u043D\u043E\u043C\u0438\u043A\u0443.", "Sending a raid against enemy workers to cripple their economy.", "Mando un\u2019incursione contro i raccoglitori nemici per colpirne l\u2019economia."]
    },
    {
      id: "guard-workers",
      patterns: [/охран.* рабоч|защит.* добыт|охран.* добыт|guard.* worker|proteggi.* raccoglit/],
      response: { reply: "", actions: [{ type: "tactics.set", tactics: { guardWorkers: true } }] },
      replies: ["\u0411\u043E\u0435\u0432\u044B\u0435 \u043C\u0430\u0448\u0438\u043D\u044B \u0431\u0443\u0434\u0443\u0442 \u043F\u0435\u0440\u0435\u0445\u0432\u0430\u0442\u044B\u0432\u0430\u0442\u044C \u0432\u0440\u0430\u0433\u043E\u0432 \u0440\u044F\u0434\u043E\u043C \u0441 \u0434\u043E\u0431\u044B\u0442\u0447\u0438\u043A\u0430\u043C\u0438.", "Combat units will intercept enemies near the workers.", "Le unit\xE0 da combattimento intercetteranno i nemici vicino ai raccoglitori."]
    },
    {
      id: "turret",
      patterns: [/турел|turret|torretta/],
      response: { reply: "", actions: [{ type: "build.place", building: "turret", site: "base" }] },
      replies: ["\u0417\u0430\u043A\u0430\u0437\u044B\u0432\u0430\u044E \u0442\u0443\u0440\u0435\u043B\u044C \u043D\u0430 \u0431\u0430\u0437\u0435: \u0434\u0430\u043B\u044C\u043D\u043E\u0441\u0442\u044C 15, 35 \u0443\u0440\u043E\u043D\u0430 \u0432 \u0441\u0435\u043A\u0443\u043D\u0434\u0443. \u0414\u043E\u0431\u044B\u0442\u0447\u0438\u043A \u0432\u043E\u0437\u0432\u0435\u0434\u0451\u0442 \u0435\u0451.", "Ordering a turret at base: range 15, 35 damage per second. A worker will build it.", "Ordino una torretta in base: gittata 15, 35 danni al secondo. La costruir\xE0 un raccoglitore."]
    },
    {
      id: "dock",
      patterns: [/ремонтн.* док|док|repair dock|dock/],
      response: { reply: "", actions: [{ type: "build.place", building: "dock", site: "base" }] },
      replies: ["\u0421\u0442\u0440\u043E\u044E \u0440\u0435\u043C\u043E\u043D\u0442\u043D\u044B\u0439 \u0434\u043E\u043A: 25 \u043F\u0440\u043E\u0447\u043D\u043E\u0441\u0442\u0438 \u0432 \u0441\u0435\u043A\u0443\u043D\u0434\u0443 \u0434\u043B\u044F \u043E\u0442\u0441\u0442\u0443\u043F\u0430\u044E\u0449\u0438\u0445 \u043C\u0430\u0448\u0438\u043D.", "Building a repair dock: 25 hull per second for retreating units.", "Costruisco un dock di riparazione: 25 scafo al secondo per le unit\xE0 in ritirata."]
    },
    {
      id: "radar",
      patterns: [/радар|radar/],
      response: { reply: "", actions: [{ type: "build.place", building: "radar", site: "base" }] },
      replies: ["\u0420\u0430\u0434\u0430\u0440\u043D\u0430\u044F \u0432\u044B\u0448\u043A\u0430 \u0434\u0430\u0441\u0442 \u043E\u0431\u0437\u043E\u0440 40 \u0438 \u0442\u043E\u0447\u043D\u044B\u0435 \u0440\u0430\u0437\u0432\u0435\u0434\u0434\u0430\u043D\u043D\u044B\u0435 \u043E \u0447\u0438\u0441\u043B\u0435\u043D\u043D\u043E\u0441\u0442\u0438 \u0438 \u043C\u043E\u0434\u0435\u043B\u0438 \u043F\u0440\u043E\u0442\u0438\u0432\u043D\u0438\u043A\u0430.", "A radar tower gives vision 40 plus exact intel on enemy count and current design.", "La torre radar d\xE0 vista 40 e informazioni esatte su numero e modello nemico."]
    },
    {
      id: "lab",
      patterns: [/лаборатор|laborator|lab/],
      response: { reply: "", actions: [{ type: "build.place", building: "lab", site: "base" }] },
      replies: ["\u041B\u0430\u0431\u043E\u0440\u0430\u0442\u043E\u0440\u0438\u044F \u043E\u0442\u043A\u0440\u043E\u0435\u0442 \u0434\u0435\u0442\u0430\u043B\u0438 \u0432\u0442\u043E\u0440\u043E\u0433\u043E \u0443\u0440\u043E\u0432\u043D\u044F: \u043F\u043B\u0430\u0437\u043C\u0443, \u0440\u0435\u043B\u044C\u0441\u043E\u0442\u0440\u043E\u043D, \u0440\u0435\u0430\u043A\u0442\u0438\u0432\u043D\u0443\u044E \u0431\u0440\u043E\u043D\u044E \u0438 \u0433\u0430\u0443\u0431\u0438\u0446\u0443.", "The lab unlocks tier-2 parts: plasma, railgun, reactive armor and howitzer.", "Il laboratorio sblocca i componenti di livello 2: plasma, railgun, corazza reattiva e obice."]
    },
    {
      id: "depot",
      patterns: [/пункт приёма|передов.* пункт|depot|deposito/],
      response: { reply: "", actions: [{ type: "build.place", building: "depot", site: "forward" }] },
      replies: ["\u041F\u0435\u0440\u0435\u0434\u043E\u0432\u043E\u0439 \u043F\u0443\u043D\u043A\u0442 \u043F\u0440\u0438\u0451\u043C\u0430 \u0443 \u0441\u043F\u043E\u0440\u043D\u044B\u0445 \u043C\u0435\u0441\u0442\u043E\u0440\u043E\u0436\u0434\u0435\u043D\u0438\u0439: \u0440\u0435\u0439\u0441\u044B \u043A\u043E\u0440\u043E\u0447\u0435, \u043D\u043E \u0442\u043E\u0447\u043A\u0430 \u0443\u044F\u0437\u0432\u0438\u043C\u0430.", "A forward depot near contested deposits: shorter trips, but exposed.", "Un deposito avanzato presso i giacimenti contesi: viaggi pi\xF9 brevi ma esposto."]
    },
    {
      id: "factory",
      patterns: [/завод|factory|fabbrica/],
      response: { reply: "", actions: [{ type: "build.place", building: "factory", site: "base" }] },
      replies: ["\u0417\u0430\u043A\u0430\u0437\u044B\u0432\u0430\u044E \u043D\u043E\u0432\u044B\u0439 \u0437\u0430\u0432\u043E\u0434 \u043D\u0430 \u0431\u0430\u0437\u0435.", "Ordering a new factory at base.", "Ordino una nuova fabbrica in base."]
    },
    {
      id: "power",
      patterns: [/электростанц|power plant|centrale/],
      response: { reply: "", actions: [{ type: "build.place", building: "power", site: "base" }] },
      replies: ["\u0421\u0442\u0440\u043E\u044E \u044D\u043B\u0435\u043A\u0442\u0440\u043E\u0441\u0442\u0430\u043D\u0446\u0438\u044E: +120 \u043A\u0412\u0442 \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u0438 \u0431\u0430\u0437\u044B.", "Building a power plant: +120 kW of base power.", "Costruisco una centrale: +120 kW di potenza."]
    },
    {
      id: "crystal-reserve",
      patterns: [/резерв.* кристалл|кристалл.* резерв|crystal reserve|riserva.* cristall/],
      response: { reply: "", actions: [{ type: "economy.crystalReserve", value: 80 }] },
      replies: ["\u041F\u043E\u0434\u043D\u0438\u043C\u0430\u044E \u0440\u0435\u0437\u0435\u0440\u0432 \u043A\u0440\u0438\u0441\u0442\u0430\u043B\u043B\u043E\u0432 \u0434\u043E 80 \u2014 \u0447\u0430\u0441\u0442\u044C \u0434\u043E\u0431\u044B\u0442\u0447\u0438\u043A\u043E\u0432 \u043F\u0435\u0440\u0435\u043A\u043B\u044E\u0447\u0438\u0442\u0441\u044F \u043D\u0430 \u043D\u0438\u0445.", "Raising the crystal reserve to 80 \u2014 some workers will switch to crystals.", "Alzo la riserva di cristalli a 80: alcuni raccoglitori passeranno ai cristalli."]
    },
    {
      id: "workers",
      patterns: [/добытчик|больше рабоч|worker|raccoglit/],
      response: { reply: "", actions: [{ type: "production.workers", count: 2 }] },
      replies: ["\u0417\u0430\u043A\u0430\u0437\u044B\u0432\u0430\u044E \u0434\u0432\u0443\u0445 \u0434\u043E\u0431\u044B\u0442\u0447\u0438\u043A\u043E\u0432 \u0432 \u0448\u0442\u0430\u0431\u0435.", "Ordering two workers from the HQ.", "Ordino due raccoglitori al quartier generale."]
    },
    {
      id: "components",
      patterns: [/компонент|component/],
      response: { reply: "", actions: [{ type: "production.components", amount: 50 }] },
      replies: ["\u0417\u0430\u0432\u043E\u0434 \u043F\u0435\u0440\u0435\u043A\u043B\u044E\u0447\u0430\u0435\u0442\u0441\u044F \u043D\u0430 \u0432\u044B\u043F\u0443\u0441\u043A \u043A\u043E\u043C\u043F\u043E\u043D\u0435\u043D\u0442\u043E\u0432: 20 \u043C\u0435\u0442\u0430\u043B\u043B\u0430 \u2192 10 \u043A\u043E\u043C\u043F\u043E\u043D\u0435\u043D\u0442\u043E\u0432.", "The factory switches to components: 20 metal \u2192 10 components.", "La fabbrica passa ai componenti: 20 metallo \u2192 10 componenti."]
    },
    {
      id: "batch",
      patterns: [/парти|batch|lotto/],
      response: { reply: "", actions: [{ type: "production.batch", size: 6 }] },
      replies: ["\u0417\u0430\u043F\u0443\u0441\u043A\u0430\u044E \u043F\u0430\u0440\u0442\u0438\u044E \u0438\u0437 6 \u043C\u0430\u0448\u0438\u043D \u0442\u0435\u043A\u0443\u0449\u0435\u0439 \u043A\u043E\u043D\u0441\u0442\u0440\u0443\u043A\u0446\u0438\u0438.", "Launching a batch of 6 units of the current design.", "Lancio un lotto di 6 unit\xE0 del progetto attuale."]
    }
  ];

  // src/ui/i18n.ts
  var LANGS = ["ru", "en", "it"];
  var S = {
    title: ["ROBOFRONT", "ROBOFRONT", "ROBOFRONT"],
    subtitle: ["\u0421\u0442\u0440\u0430\u0442\u0435\u0433\u0438\u044F \u0441 \u0418\u0418-\u043A\u043E\u043D\u0441\u0442\u0440\u0443\u043A\u0442\u043E\u0440\u043E\u043C \u0431\u043E\u0435\u0432\u044B\u0445 \u0440\u043E\u0431\u043E\u0442\u043E\u0432", "RTS with an AI robot-engineer agent", "Strategia con un agente IA ingegnere di robot"],
    quickBattle: ["\u0411\u044B\u0441\u0442\u0440\u044B\u0439 \u0431\u043E\u0439 \xB7 \u043F\u043E\u043B\u0438\u0433\u043E\u043D", "Quick battle \xB7 test arena", "Battaglia rapida \xB7 arena"],
    campaign: ["\u041A\u0430\u043C\u043F\u0430\u043D\u0438\u044F", "Campaign", "Campagna"],
    aiVsAi: ["\u0418\u0418 \u043F\u0440\u043E\u0442\u0438\u0432 \u0418\u0418 (\u0437\u0440\u0438\u0442\u0435\u043B\u044C)", "AI vs AI (spectator)", "IA contro IA (spettatore)"],
    start: ["\u0412 \u0431\u043E\u0439", "Start", "Avvia"],
    level: ["\u0423\u0440\u043E\u0432\u0435\u043D\u044C", "Level", "Livello"],
    level0: ["\u0418\u0441\u043F\u044B\u0442\u0430\u0442\u0435\u043B\u044C\u043D\u044B\u0439 \u043F\u043E\u043B\u0438\u0433\u043E\u043D", "Test arena", "Arena di prova"],
    level1: ["\u0423\u0447\u0435\u0431\u043D\u044B\u0439 \u043F\u043E\u043B\u0438\u0433\u043E\u043D", "Training grounds", "Poligono di addestramento"],
    level2: ["\u041F\u0435\u0440\u0435\u043B\u0435\u0441\u043E\u043A", "Copse", "Boschetto"],
    level3: ["\u0422\u043E\u043F\u0438", "Marshes", "Paludi"],
    level4: ["\u0427\u0430\u0449\u0430", "Thicket", "Folta"],
    level5: ["\u0423\u0449\u0435\u043B\u044C\u0435", "Gorge", "Gola"],
    level6: ["\u041A\u0440\u0435\u043F\u043E\u0441\u0442\u044C", "Fortress", "Fortezza"],
    level7: ["\u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0439 \u0440\u0443\u0431\u0435\u0436", "Last stand", "Ultima linea"],
    levelN: ["\u0411\u0435\u0441\u043A\u043E\u043D\u0435\u0447\u043D\u044B\u0439 \u0440\u0435\u0436\u0438\u043C", "Endless mode", "Modalit\xE0 infinita"],
    locked: ["\u0417\u0430\u043A\u0440\u044B\u0442", "Locked", "Bloccato"],
    metal: ["\u041C\u0435\u0442\u0430\u043B\u043B", "Metal", "Metallo"],
    components: ["\u041A\u043E\u043C\u043F\u043E\u043D\u0435\u043D\u0442\u044B", "Components", "Componenti"],
    crystals: ["\u041A\u0440\u0438\u0441\u0442\u0430\u043B\u043B\u044B", "Crystals", "Cristalli"],
    energy: ["\u042D\u043D\u0435\u0440\u0433\u0438\u044F", "Energy", "Energia"],
    population: ["\u041D\u0430\u0441\u0435\u043B\u0435\u043D\u0438\u0435", "Population", "Popolazione"],
    coins: ["\u041C\u043E\u043D\u0435\u0442\u044B", "Coins", "Monete"],
    aiSpent: ["\u0418\u0418-\u0440\u0430\u0441\u0445\u043E\u0434 \u0437\u0430 \u043C\u0430\u0442\u0447", "AI spend this match", "Spesa IA nella partita"],
    aiLimit: ["\u041B\u0438\u043C\u0438\u0442 \u0418\u0418 \u043D\u0430 \u043C\u0430\u0442\u0447", "AI limit per match", "Limite IA per partita"],
    agent: ["\u0418\u043D\u0436\u0435\u043D\u0435\u0440-\u0430\u0433\u0435\u043D\u0442", "Engineer agent", "Agente ingegnere"],
    micHint: ["\u041D\u0430\u0436\u043C\u0438\u0442\u0435 \u0438 \u0433\u043E\u0432\u043E\u0440\u0438\u0442\u0435", "Press and speak", "Premi e parla"],
    listening: ["\u0421\u043B\u0443\u0448\u0430\u044E\u2026", "Listening\u2026", "In ascolto\u2026"],
    asrOffline: ["ASR-\u0441\u0435\u0440\u0432\u0435\u0440 \u043D\u0435 \u0437\u0430\u043F\u0443\u0449\u0435\u043D (npm run asr)", "ASR server not running (npm run asr)", "Server ASR non attivo (npm run asr)"],
    instructionPh: ["\u0418\u043D\u0441\u0442\u0440\u0443\u043A\u0446\u0438\u044F: \xAB\u0443\u0441\u0438\u043B\u044C \u0431\u0440\u043E\u043D\u044E \u0438 \u043F\u043E\u0441\u0442\u0430\u0432\u044C \u0434\u0430\u043B\u044C\u043D\u043E\u0431\u043E\u0439\u043D\u0443\u044E \u043F\u0443\u0448\u043A\u0443\xBB\u2026", "Instruction: \u201Cmore armor and a long-range cannon\u201D\u2026", "Istruzione: \xABpi\xF9 corazza e un cannone a lunga gittata\xBB\u2026"],
    send: ["\u041E\u0442\u043F\u0440\u0430\u0432\u0438\u0442\u044C", "Send", "Invia"],
    thinking: ["\u0410\u0433\u0435\u043D\u0442 \u0434\u0443\u043C\u0430\u0435\u0442\u2026", "Agent thinking\u2026", "L'agente pensa\u2026"],
    confirmTitle: ["\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u0435 \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u044F", "Confirm change", "Conferma modifica"],
    current: ["\u0421\u0435\u0439\u0447\u0430\u0441", "Current", "Attuale"],
    proposed: ["\u041F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u043E", "Proposed", "Proposto"],
    confirm: ["\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C", "Confirm", "Conferma"],
    cancel: ["\u041E\u0442\u043C\u0435\u043D\u0430", "Cancel", "Annulla"],
    apply: ["\u041F\u0440\u0438\u043C\u0435\u043D\u0438\u0442\u044C", "Apply", "Applica"],
    armor: ["\u0411\u0420\u041E\u041D\u042F", "ARMOR", "CORAZZA"],
    power: ["\u041C\u041E\u0429\u042C", "POWER", "POTENZA"],
    speed: ["\u0421\u041A\u041E\u0420\u041E\u0421\u0422\u042C", "SPEED", "VELOCIT\xC0"],
    hp: ["\u041F\u0440\u043E\u0447\u043D\u043E\u0441\u0442\u044C", "Hull", "Scafo"],
    dps: ["\u0423\u0440\u043E\u043D/\u0441", "DPS", "DPS"],
    range: ["\u0414\u0430\u043B\u044C\u043D\u043E\u0441\u0442\u044C", "Range", "Gittata"],
    cost: ["\u0421\u0442\u043E\u0438\u043C\u043E\u0441\u0442\u044C", "Cost", "Costo"],
    buildTime: ["\u0421\u0431\u043E\u0440\u043A\u0430", "Build time", "Assemblaggio"],
    mass: ["\u041C\u0430\u0441\u0441\u0430", "Mass", "Massa"],
    powerUse: ["\u041F\u043E\u0442\u0440\u0435\u0431\u043B\u0435\u043D\u0438\u0435", "Power draw", "Consumo"],
    volume: ["\u041E\u0431\u044A\u0451\u043C", "Volume", "Volume"],
    nextBatch: ["\u0418\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u044F \u2014 \u0441\u043E \u0441\u043B\u0435\u0434\u0443\u044E\u0449\u0435\u0439 \u043F\u0430\u0440\u0442\u0438\u0438", "Changes apply to the next batch", "Le modifiche valgono dal prossimo lotto"],
    production: ["\u041F\u0440\u043E\u0438\u0437\u0432\u043E\u0434\u0441\u0442\u0432\u043E", "Production", "Produzione"],
    batch: ["\u041F\u0430\u0440\u0442\u0438\u044F", "Batch", "Lotto"],
    launchBatch: ["\u0412\u044B\u043F\u0443\u0441\u0442\u0438\u0442\u044C \u043F\u0430\u0440\u0442\u0438\u044E", "Launch batch", "Lancia lotto"],
    queue: ["\u041E\u0447\u0435\u0440\u0435\u0434\u044C", "Queue", "Coda"],
    empty: ["\u043F\u0443\u0441\u0442\u043E", "empty", "vuoto"],
    workers: ["\u0414\u043E\u0431\u044B\u0442\u0447\u0438\u043A\u0438", "Workers", "Raccoglitori"],
    orderWorker: ["+ \u0434\u043E\u0431\u044B\u0442\u0447\u0438\u043A (30)", "+ worker (30)", "+ raccoglitore (30)"],
    makeComponents: ["\u041A\u043E\u043C\u043F\u043E\u043D\u0435\u043D\u0442\u044B (20\u219210)", "Components (20\u219210)", "Componenti (20\u219210)"],
    build: ["\u0421\u0442\u0440\u043E\u0438\u0442\u0435\u043B\u044C\u0441\u0442\u0432\u043E", "Construction", "Costruzione"],
    crystalReserve: ["\u0420\u0435\u0437\u0435\u0440\u0432 \u043A\u0440\u0438\u0441\u0442\u0430\u043B\u043B\u043E\u0432", "Crystal reserve", "Riserva cristalli"],
    turret: ["\u0422\u0443\u0440\u0435\u043B\u044C", "Turret", "Torretta"],
    dock: ["\u0420\u0435\u043C\u043E\u043D\u0442\u043D\u044B\u0439 \u0434\u043E\u043A", "Repair dock", "Dock riparazioni"],
    radar: ["\u0420\u0430\u0434\u0430\u0440", "Radar", "Radar"],
    depot: ["\u041F\u0443\u043D\u043A\u0442 \u043F\u0440\u0438\u0451\u043C\u0430", "Forward depot", "Deposito avanzato"],
    lab: ["\u041B\u0430\u0431\u043E\u0440\u0430\u0442\u043E\u0440\u0438\u044F", "Laboratory", "Laboratorio"],
    factory: ["\u0417\u0430\u0432\u043E\u0434", "Factory", "Fabbrica"],
    powerPlant: ["\u042D\u043B\u0435\u043A\u0442\u0440\u043E\u0441\u0442\u0430\u043D\u0446\u0438\u044F", "Power plant", "Centrale"],
    artillery: ["\u0410\u0440\u0442. \u0442\u0443\u0440\u0435\u043B\u044C", "Artillery", "Artiglieria"],
    hq: ["\u0428\u0442\u0430\u0431", "HQ", "Quartier generale"],
    siteBase: ["\u0431\u0430\u0437\u0430", "base", "base"],
    siteForward: ["\u043F\u0435\u0440\u0435\u0434\u043E\u0432\u0430\u044F", "forward", "avamposto"],
    siteNorth: ["\u0441\u0435\u0432\u0435\u0440", "north", "nord"],
    siteSouth: ["\u044E\u0433", "south", "sud"],
    attack: ["\u041D\u0430\u0441\u0442\u0443\u043F\u0430\u0442\u044C", "Attack", "Attacca"],
    defend: ["\u041E\u0431\u043E\u0440\u043E\u043D\u0430", "Defend", "Difendi"],
    retreat: ["\u041E\u0442\u0441\u0442\u0443\u043F\u0438\u0442\u044C", "Retreat", "Ritirati"],
    harass: ["\u0420\u0435\u0439\u0434 \u043D\u0430 \u0440\u0430\u0431\u043E\u0447\u0438\u0445", "Harass workers", "Incursorisci"],
    victory: ["\u041F\u043E\u0431\u0435\u0434\u0430!", "Victory!", "Vittoria!"],
    defeat: ["\u041F\u043E\u0440\u0430\u0436\u0435\u043D\u0438\u0435", "Defeat", "Sconfitta"],
    nextLevel: ["\u0421\u043B\u0435\u0434\u0443\u044E\u0449\u0438\u0439 \u0443\u0440\u043E\u0432\u0435\u043D\u044C", "Next level", "Livello successivo"],
    retry: ["\u041F\u0435\u0440\u0435\u0438\u0433\u0440\u0430\u0442\u044C", "Retry", "Riprova"],
    menu: ["\u041C\u0435\u043D\u044E", "Menu", "Menu"],
    time: ["\u0412\u0440\u0435\u043C\u044F", "Time", "Tempo"],
    produced: ["\u0412\u044B\u043F\u0443\u0449\u0435\u043D\u043E", "Produced", "Prodotti"],
    lost: ["\u041F\u043E\u0442\u0435\u0440\u0438", "Losses", "Perdite"],
    mined: ["\u0414\u043E\u0431\u044B\u0442\u043E", "Mined", "Estratto"],
    paused: ["\u041F\u0430\u0443\u0437\u0430", "Paused", "Pausa"],
    speedX: ["\u0421\u043A\u043E\u0440\u043E\u0441\u0442\u044C", "Speed", "Velocit\xE0"],
    designChanged: ["\u041D\u043E\u0432\u0430\u044F \u043A\u043E\u043D\u0441\u0442\u0440\u0443\u043A\u0446\u0438\u044F \u043F\u0440\u0438\u043D\u044F\u0442\u0430", "New design accepted", "Nuovo progetto accettato"],
    tacticsChanged: ["\u0422\u0430\u043A\u0442\u0438\u043A\u0430 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0430", "Tactics updated", "Tattica aggiornata"],
    buildOrdered: ["\u0421\u0442\u0440\u043E\u0439\u043A\u0430 \u043D\u0430\u0447\u0430\u0442\u0430", "Construction ordered", "Costruzione avviata"],
    buildDone: ["\u0417\u0434\u0430\u043D\u0438\u0435 \u0433\u043E\u0442\u043E\u0432\u043E", "Building complete", "Edificio completato"],
    buildingLost: ["\u0417\u0434\u0430\u043D\u0438\u0435 \u043F\u043E\u0442\u0435\u0440\u044F\u043D\u043E!", "Building lost!", "Edificio perso!"],
    noFactory: ["\u041D\u0435\u0442 \u0437\u0430\u0432\u043E\u0434\u0430", "No factory", "Nessuna fabbrica"],
    noResources: ["\u041D\u0435 \u0445\u0432\u0430\u0442\u0430\u0435\u0442 \u0440\u0435\u0441\u0443\u0440\u0441\u043E\u0432", "Not enough resources", "Risorse insufficienti"],
    noSite: ["\u041D\u0435\u0442 \u0441\u0432\u043E\u0431\u043E\u0434\u043D\u043E\u0439 \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0438", "No free site", "Nessun piazzale libero"],
    tooManySites: ["\u041E\u0434\u043D\u043E\u0432\u0440\u0435\u043C\u0435\u043D\u043D\u043E \u043D\u0435 \u0431\u043E\u043B\u044C\u0448\u0435 \u0434\u0432\u0443\u0445 \u0441\u0442\u0440\u043E\u0435\u043A", "At most two construction sites", "Al massimo due cantieri"],
    buildingLocked: ["\u0417\u0434\u0430\u043D\u0438\u0435 \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E \u043D\u0430 \u044D\u0442\u043E\u043C \u0443\u0440\u043E\u0432\u043D\u0435", "Building locked on this level", "Edificio bloccato in questo livello"],
    chassisLocked: ["\u0428\u0430\u0441\u0441\u0438 \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E", "Chassis locked", "Telaio bloccato"],
    tier2Locked: ["\u041D\u0443\u0436\u043D\u0430 \u043B\u0430\u0431\u043E\u0440\u0430\u0442\u043E\u0440\u0438\u044F", "Laboratory required", "Serve il laboratorio"],
    volumeExceeded: ["\u041D\u0435 \u0445\u0432\u0430\u0442\u0430\u0435\u0442 \u043E\u0431\u044A\u0451\u043C\u0430 \u043A\u043E\u0440\u043F\u0443\u0441\u0430", "Hull volume exceeded", "Volume scafo superato"],
    powerExceeded: ["\u041D\u0435 \u0445\u0432\u0430\u0442\u0430\u0435\u0442 \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u0438 \u043F\u0438\u0442\u0430\u043D\u0438\u044F", "Power budget exceeded", "Potenza insufficiente"],
    chassisTooLight: ["\u0421\u043B\u0438\u0448\u043A\u043E\u043C \u043B\u0451\u0433\u043A\u043E\u0435 \u0448\u0430\u0441\u0441\u0438 \u0434\u043B\u044F \u044D\u0442\u043E\u0433\u043E \u043E\u0440\u0443\u0436\u0438\u044F", "Chassis too light for this weapon", "Telaio troppo leggero per quest\u2019arma"],
    verySlow: ["\u041E\u0447\u0435\u043D\u044C \u043C\u0435\u0434\u043B\u0435\u043D\u043D\u0430\u044F \u043C\u0430\u0448\u0438\u043D\u0430", "Very slow vehicle", "Veicolo molto lento"],
    overheatsFast: ["\u0411\u044B\u0441\u0442\u0440\u043E \u043F\u0435\u0440\u0435\u0433\u0440\u0435\u0432\u0430\u0435\u0442\u0441\u044F", "Overheats quickly", "Si surriscalda in fretta"],
    expensive: ["\u0414\u043E\u0440\u043E\u0433\u0430\u044F \u043A\u043E\u043D\u0441\u0442\u0440\u0443\u043A\u0446\u0438\u044F", "Expensive design", "Progetto costoso"],
    limitReached: ["\u041B\u0438\u043C\u0438\u0442 \u0418\u0418-\u0440\u0430\u0441\u0445\u043E\u0434\u043E\u0432 \u0438\u0441\u0447\u0435\u0440\u043F\u0430\u043D \u2014 \u0432\u044B\u043F\u043E\u043B\u043D\u044F\u0435\u0442\u0441\u044F \u043F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0439 \u043F\u043B\u0430\u043D", "AI spending limit reached \u2014 last plan keeps running", "Limite spesa IA raggiunto \u2014 continua l\u2019ultimo piano"],
    coinsOut: ["\u041D\u0435\u0434\u043E\u0441\u0442\u0430\u0442\u043E\u0447\u043D\u043E \u043C\u043E\u043D\u0435\u0442 \u0434\u043B\u044F \u0418\u0418-\u0437\u0430\u043F\u0440\u043E\u0441\u0430", "Not enough coins for an AI request", "Monete insufficienti per una richiesta IA"],
    notUnderstood: ["\u041D\u0435 \u043F\u043E\u043D\u044F\u043B \u0438\u043D\u0441\u0442\u0440\u0443\u043A\u0446\u0438\u044E. \u0423\u0442\u043E\u0447\u043D\u0438\u0442\u0435: \u0431\u0440\u043E\u043D\u044F, \u043E\u0440\u0443\u0436\u0438\u0435, \u0441\u043A\u043E\u0440\u043E\u0441\u0442\u044C, \u0442\u0430\u043A\u0442\u0438\u043A\u0430 \u0438\u043B\u0438 \u0441\u0442\u0440\u043E\u0439\u043A\u0430.", "I did not understand. Try: armor, weapon, speed, tactics or construction.", "Non ho capito. Prova: corazza, arma, velocit\xE0, tattica o costruzione."],
    enemy: ["\u041F\u0440\u043E\u0442\u0438\u0432\u043D\u0438\u043A", "Enemy", "Nemico"],
    you: ["\u0412\u044B", "You", "Tu"],
    spectator: ["\u0417\u0440\u0438\u0442\u0435\u043B\u044C: \u0418\u0418 \u043F\u0440\u043E\u0442\u0438\u0432 \u0418\u0418", "Spectator: AI vs AI", "Spettatore: IA contro IA"],
    fogHint: ["\u0422\u0443\u043C\u0430\u043D \u0432\u043E\u0439\u043D\u044B: \u0432\u0440\u0430\u0433\u0438 \u0432\u0438\u0434\u043D\u044B \u0442\u043E\u043B\u044C\u043A\u043E \u0432 \u0437\u043E\u043D\u0435 \u043E\u0431\u0437\u043E\u0440\u0430", "Fog of war: enemies visible only in sight range", "Nebbia di guerra: nemici visibili solo nel raggio di vista"],
    chassis: ["\u0428\u0430\u0441\u0441\u0438", "Chassis", "Telaio"],
    weapon: ["\u041E\u0440\u0443\u0436\u0438\u0435", "Weapon", "Arma"],
    engine: ["\u041F\u0440\u0438\u0432\u043E\u0434", "Drive", "Motore"],
    module: ["\u041C\u043E\u0434\u0443\u043B\u044C", "Module", "Modulo"],
    light: ["\u041B\u0451\u0433\u043A\u043E\u0435", "Light", "Leggero"],
    medium: ["\u0421\u0440\u0435\u0434\u043D\u0435\u0435", "Medium", "Medio"],
    heavy: ["\u0422\u044F\u0436\u0451\u043B\u043E\u0435", "Heavy", "Pesante"],
    none: ["\u041D\u0435\u0442", "None", "Nessuno"],
    plates: ["\u041F\u043B\u0430\u0441\u0442\u0438\u043D\u044B", "Plates", "Piastre"],
    reinforced: ["\u0423\u0441\u0438\u043B\u0435\u043D\u043D\u0430\u044F", "Reinforced", "Rinforzata"],
    heavyArmor: ["\u0422\u044F\u0436\u0451\u043B\u0430\u044F", "Heavy", "Pesante"],
    reactive: ["\u0420\u0435\u0430\u043A\u0442\u0438\u0432\u043D\u0430\u044F", "Reactive", "Reattiva"],
    blaster: ["\u0411\u043B\u0430\u0441\u0442\u0435\u0440", "Blaster", "Blaster"],
    cannon: ["\u041F\u0443\u0448\u043A\u0430", "Cannon", "Cannone"],
    plasma: ["\u041F\u043B\u0430\u0437\u043C\u0430", "Plasma", "Plasma"],
    railgun: ["\u0420\u0435\u043B\u044C\u0441\u043E\u0442\u0440\u043E\u043D", "Railgun", "Railgun"],
    howitzer: ["\u0413\u0430\u0443\u0431\u0438\u0446\u0430", "Howitzer", "Obice"],
    std: ["\u041E\u0431\u044B\u0447\u043D\u044B\u0439", "Standard", "Standard"],
    turbo: ["\u0422\u0443\u0440\u0431\u043E", "Turbo", "Turbo"],
    radarMod: ["\u0420\u0430\u0434\u0430\u0440", "Radar", "Radar"],
    cooler: ["\u041E\u0445\u043B\u0430\u0434\u0438\u0442\u0435\u043B\u044C", "Cooler", "Raffreddatore"],
    frame: ["\u041A\u0430\u0440\u043A\u0430\u0441", "Frame", "Telaio"],
    cancelFrame: ["\u041E\u0442\u043C\u0435\u043D\u0438\u0442\u044C (75%)", "Cancel (75%)", "Annulla (75%)"],
    workerLost: ["\u0414\u043E\u0431\u044B\u0442\u0447\u0438\u043A \u043F\u043E\u0433\u0438\u0431", "Worker lost", "Raccoglitore perso"],
    asrService: ["\u0420\u0430\u0441\u043F\u043E\u0437\u043D\u0430\u0432\u0430\u043D\u0438\u0435 \u0440\u0435\u0447\u0438", "Speech recognition", "Riconoscimento vocale"],
    ttsService: ["\u041E\u0437\u0432\u0443\u0447\u0438\u0432\u0430\u043D\u0438\u0435", "Speech synthesis", "Sintesi vocale"],
    prodService: ["\u0410\u0433\u0435\u043D\u0442 \u043F\u0440\u043E\u0438\u0437\u0432\u043E\u0434\u0441\u0442\u0432\u0430", "Production agent", "Agente produzione"],
    tacService: ["\u0410\u0433\u0435\u043D\u0442 \u0442\u0430\u043A\u0442\u0438\u043A\u0438", "Tactics agent", "Agente tattica"],
    balance: ["\u0411\u0430\u043B\u0430\u043D\u0441", "Balance", "Saldo"],
    calls: ["\u0432\u044B\u0437\u043E\u0432\u043E\u0432", "calls", "chiamate"],
    doctrineDef: ["\u0414\u043E\u043A\u0442\u0440\u0438\u043D\u0430: \u043E\u0431\u043E\u0440\u043E\u043D\u0430", "Doctrine: defense", "Dottrina: difesa"],
    doctrineAgg: ["\u0414\u043E\u043A\u0442\u0440\u0438\u043D\u0430: \u0430\u0433\u0440\u0435\u0441\u0441\u0438\u044F", "Doctrine: aggression", "Dottrina: aggressione"],
    intel: ["\u0420\u0430\u0434\u0430\u0440", "Radar intel", "Intel radar"],
    intelEnemy: ["\u0430\u0440\u043C\u0438\u044F \u043F\u0440\u043E\u0442\u0438\u0432\u043D\u0438\u043A\u0430", "enemy army", "esercito nemico"],
    intelDesign: ["\u0441\u043E\u0431\u0438\u0440\u0430\u0435\u0442", "building", "sta costruendo"],
    help: ["\u0413\u043E\u043B\u043E\u0441/\u0442\u0435\u043A\u0441\u0442 \u2192 \u0430\u0433\u0435\u043D\u0442 \u2192 \u0441\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u043E\u0435 \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0435 \u2192 \u0434\u0432\u0438\u0436\u043E\u043A \u043F\u0440\u043E\u0432\u0435\u0440\u044F\u0435\u0442 \u0438 \u0438\u0441\u043F\u043E\u043B\u043D\u044F\u0435\u0442", "Voice/text \u2192 agent \u2192 structured action \u2192 engine validates & executes", "Voce/testo \u2192 agente \u2192 azione strutturata \u2192 il motore valida ed esegue"]
  };
  function tr(lang, key) {
    const e = S[key];
    if (!e) return key;
    return e[LANGS.indexOf(lang)] ?? e[0];
  }
  function partName(lang, id) {
    const map = {
      light: "light",
      medium: "medium",
      heavy: "heavy",
      none: "none",
      plates: "plates",
      reinforced: "reinforced",
      reactive: "reactive",
      blaster: "blaster",
      cannon: "cannon",
      plasma: "plasma",
      railgun: "railgun",
      howitzer: "howitzer",
      std: "std",
      turbo: "turbo",
      radar: "radarMod",
      cooler: "cooler"
    };
    if (id === "heavy" && map[id]) return tr(lang, "heavy");
    return tr(lang, map[id] ?? id);
  }
  function armorName(lang, id) {
    if (id === "heavy") return tr(lang, "heavyArmor");
    return partName(lang, id);
  }

  // src/llm/mock.ts
  var MockLLM = class {
    ledger;
    queue = [];
    latencyMs = 350;
    constructor(balance = 100, limit = 60) {
      this.ledger = newLedger(balance, limit);
    }
    /** Test hook: force the next response. */
    enqueue(r) {
      this.queue.push(r);
    }
    charge(service, coins, ms) {
      const l = this.ledger;
      if (l.balance < coins || l.spent + coins > l.limit) return false;
      l.balance -= coins;
      l.spent += coins;
      const u = l.services[service];
      u.calls++;
      u.coins += coins;
      u.ms += ms;
      return true;
    }
    async request(req) {
      const t0 = performance.now();
      await new Promise((r) => setTimeout(r, this.latencyMs));
      const li = LANGS.indexOf(req.lang);
      const queued = this.queue.shift();
      const fixture = queued ? null : FIXTURES.find((f) => f.patterns.some((p) => p.test(req.instruction.toLowerCase())));
      const response = queued ?? (fixture ? { reply: fixture.replies[li], actions: fixture.response.actions } : { reply: "", actions: [] });
      if (!response.reply) {
        response.reply = [
          "\u041D\u0435 \u043F\u043E\u043D\u044F\u043B \u0438\u043D\u0441\u0442\u0440\u0443\u043A\u0446\u0438\u044E. \u0423\u0442\u043E\u0447\u043D\u0438\u0442\u0435: \u0431\u0440\u043E\u043D\u044F, \u043E\u0440\u0443\u0436\u0438\u0435, \u0441\u043A\u043E\u0440\u043E\u0441\u0442\u044C, \u0442\u0430\u043A\u0442\u0438\u043A\u0430 \u0438\u043B\u0438 \u0441\u0442\u0440\u043E\u0439\u043A\u0430.",
          "I did not understand. Try: armor, weapon, speed, tactics or construction.",
          "Non ho capito. Prova: corazza, arma, velocit\xE0, tattica o costruzione."
        ][li];
      }
      const tokensIn = Math.ceil((req.context.length + req.instruction.length) / 3);
      const tokensOut = Math.ceil((response.reply.length + JSON.stringify(response.actions).length) / 3);
      const coins = Math.max(1, Math.ceil((tokensIn + tokensOut) / 400));
      const ms = Math.round(performance.now() - t0);
      const u = this.ledger.services[req.role];
      u.tokensIn += tokensIn;
      u.tokensOut += tokensOut;
      if (!this.charge(req.role, coins, ms)) {
        return {
          reply: [
            "\u041B\u0438\u043C\u0438\u0442 \u0418\u0418-\u0440\u0430\u0441\u0445\u043E\u0434\u043E\u0432 \u0438\u0441\u0447\u0435\u0440\u043F\u0430\u043D \u2014 \u0432\u044B\u043F\u043E\u043B\u043D\u044F\u0435\u0442\u0441\u044F \u043F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0439 \u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u043F\u043B\u0430\u043D \u043E\u0431\u044B\u0447\u043D\u044B\u043C \u0438\u0433\u0440\u043E\u0432\u044B\u043C \u0418\u0418.",
            "AI spending limit reached \u2014 the last valid plan keeps running under game AI.",
            "Limite spesa IA raggiunto: continua l\u2019ultimo piano valido con l\u2019IA di gioco."
          ][li],
          actions: []
        };
      }
      return response;
    }
  };

  // src/ui/render.ts
  var TW = 22;
  var TH = 11;
  var SIDE_COLORS = [
    { body: "#18a79b", dark: "#0e7c73", light: "#5fd6c8", accent: "#efe6d0", glow: "#3ee6ff" },
    { body: "#e8622c", dark: "#b0421c", light: "#ff9a5c", accent: "#efe6d0", glow: "#ff5a3c" }
  ];
  function isoX(x, y) {
    return (x - y) * TW;
  }
  function isoY(x, y) {
    return (x + y) * TH;
  }
  var Renderer = class {
    constructor(canvas2) {
      this.canvas = canvas2;
      this.ctx = canvas2.getContext("2d");
      this.resize();
    }
    canvas;
    ctx;
    camera = { x: 0, y: 0, zoom: 0.9 };
    particles = [];
    w = 0;
    h = 0;
    spectate = false;
    resize() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      this.w = window.innerWidth;
      this.h = window.innerHeight;
      this.canvas.width = this.w * dpr;
      this.canvas.height = this.h * dpr;
      this.canvas.style.width = this.w + "px";
      this.canvas.style.height = this.h + "px";
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    centerOn(x, y) {
      this.camera.x = isoX(x, y);
      this.camera.y = isoY(x, y);
    }
    screenToWorld(sx, sy) {
      const ix = (sx - this.w / 2) / this.camera.zoom + this.camera.x;
      const iy = (sy - this.h / 2) / this.camera.zoom + this.camera.y;
      return { x: (ix / TW + iy / TH) / 2, y: (iy / TH - ix / TW) / 2 };
    }
    consumeEvents(w) {
      for (const e of w.events) {
        const x = isoX(e.x, e.y), y = isoY(e.x, e.y);
        const c = SIDE_COLORS[e.side];
        if (e.type === "impact") {
          for (let i = 0; i < (e.data?.aoe ? 10 : 4); i++)
            this.particles.push({ x, y, vx: (Math.random() - 0.5) * 60, vy: -Math.random() * 50, life: 0.35, max: 0.35, size: 2 + Math.random() * 2, color: e.data?.color ?? c.glow, kind: "spark" });
          if (e.data?.aoe) this.particles.push({ x, y, vx: 0, vy: 0, life: 0.4, max: 0.4, size: e.data.aoe * TW, color: "#ffb347", kind: "ring" });
        } else if (e.type === "death" || e.type === "buildingDeath") {
          const big = e.type === "buildingDeath";
          this.particles.push({ x, y, vx: 0, vy: 0, life: 0.5, max: 0.5, size: big ? 46 : 20, color: "#ff9a3c", kind: "ring" });
          for (let i = 0; i < (big ? 22 : 10); i++) {
            this.particles.push({ x, y, vx: (Math.random() - 0.5) * 120, vy: -Math.random() * 90, life: 0.6, max: 0.6, size: 2 + Math.random() * 3, color: i % 2 ? "#ffb347" : "#5a5a5a", kind: "spark" });
            this.particles.push({ x, y: y - 6, vx: (Math.random() - 0.5) * 30, vy: -20 - Math.random() * 30, life: 1.1, max: 1.1, size: 6 + Math.random() * 8, color: "rgba(90,90,90,0.5)", kind: "smoke" });
          }
        } else if (e.type === "deposit") {
          this.particles.push({ x, y: y - 20, vx: 0, vy: -18, life: 0.9, max: 0.9, size: 10, color: e.data?.kind === "crystal" ? "#7ef0ff" : "#d8d8e0", kind: "text", text: `+${Math.round(e.data?.amount ?? 0)}` });
        } else if (e.type === "built") {
          this.particles.push({ x, y: y - 30, vx: 0, vy: -14, life: 1, max: 1, size: 12, color: "#7CFC90", kind: "text", text: "\u2713" });
        }
      }
      w.events.length = 0;
    }
    draw(w, alpha, viewer, dt) {
      const ctx = this.ctx;
      const cam = this.camera;
      ctx.save();
      ctx.fillStyle = "#e9d9ae";
      ctx.fillRect(0, 0, this.w, this.h);
      ctx.translate(this.w / 2, this.h / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);
      const z = cam.zoom;
      const vx0 = cam.x - this.w / 2 / z - 60, vx1 = cam.x + this.w / 2 / z + 60;
      const vy0 = cam.y - this.h / 2 / z - 80, vy1 = cam.y + this.h / 2 / z + 80;
      const onScreen = (x, y) => {
        const sx = isoX(x, y), sy = isoY(x, y);
        return sx > vx0 && sx < vx1 && sy > vy0 && sy < vy1;
      };
      for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
        if (!onScreen(x, y)) continue;
        const t = w.map.terrain[idx(x, y)];
        const sx = isoX(x, y), sy = isoY(x, y);
        const shade2 = (x * 7 + y * 13) % 3;
        let fill = t === T_SWAMP ? ["#8fae7e", "#87a676", "#96b486"][shade2] : ["#e9d9ae", "#e4d3a5", "#eedfb6"][shade2];
        this.diamond(sx, sy, fill);
        if (t === T_SWAMP) {
          ctx.fillStyle = "rgba(70,110,90,0.35)";
          ctx.beginPath();
          ctx.ellipse(sx, sy, 8, 4, 0, 0, 7);
          ctx.fill();
        }
      }
      const items = [];
      for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
        const t = w.map.terrain[idx(x, y)];
        if (t !== T_FOREST && t !== T_ROCK) continue;
        if (!onScreen(x, y)) continue;
        const sx = isoX(x, y), sy = isoY(x, y);
        const seed = (x * 31 + y * 17) % 7;
        items.push({ depth: x + y, fn: () => t === T_FOREST ? this.tree(sx, sy, seed) : this.rock(sx, sy, seed) });
      }
      for (const d of w.deposits) {
        if (!onScreen(d.x, d.y) || d.amount <= 0) continue;
        const sx = isoX(d.x, d.y), sy = isoY(d.x, d.y);
        items.push({ depth: d.x + d.y, fn: () => this.deposit(sx, sy, d.type, d.amount) });
      }
      for (const wk of w.wrecks) {
        if (!onScreen(wk.x, wk.y)) continue;
        const sx = isoX(wk.x, wk.y), sy = isoY(wk.x, wk.y);
        items.push({ depth: wk.x + wk.y, fn: () => this.wreck(sx, sy) });
      }
      for (const b of w.buildings) {
        if (!onScreen(b.x, b.y)) continue;
        const sx = isoX(b.x, b.y), sy = isoY(b.x, b.y);
        items.push({ depth: b.x + b.y + BUILDINGS[b.type].radius, fn: () => this.building(w, b, sx, sy) });
      }
      const visible = (u) => this.spectate || u.side === viewer || w.visibleTo(viewer, u.x, u.y);
      for (const u of w.units) {
        if (!visible(u) || !onScreen(u.x, u.y)) continue;
        const ux = u.px + (u.x - u.px) * alpha, uy = u.py + (u.y - u.py) * alpha;
        const sx = isoX(ux, uy), sy = isoY(ux, uy);
        items.push({ depth: ux + uy + 0.5, fn: () => this.unit(w, u, sx, sy) });
      }
      items.sort((a, b) => a.depth - b.depth);
      for (const it of items) it.fn();
      for (const p of w.projectiles) {
        const sx = isoX(p.x, p.y), sy = isoY(p.x, p.y);
        const tx = isoX(p.tx, p.ty), ty = isoY(p.tx, p.ty);
        const dx = tx - sx, dy = ty - sy;
        const d = Math.hypot(dx, dy) || 1;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.indirect ? 3 : 2;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 6;
        ctx.beginPath();
        const lift = p.indirect ? Math.sin(Math.min(1, 1 - d / 600) * Math.PI) * 30 : 0;
        ctx.moveTo(sx - dx / d * 8, sy - dy / d * 8 - lift);
        ctx.lineTo(sx, sy - lift);
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      if (w.fogEnabled && !this.spectate) {
        const s = w.sides[viewer];
        for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
          if (!onScreen(x, y)) continue;
          const i = idx(x, y);
          if (s.vis[i]) continue;
          this.diamond(isoX(x, y), isoY(x, y), s.explored[i] ? "rgba(12,18,30,0.45)" : "rgba(12,18,30,0.82)");
        }
      }
      const alive = [];
      for (const p of this.particles) {
        p.life -= dt;
        if (p.life <= 0) continue;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.kind === "spark") p.vy += 160 * dt;
        const k = p.life / p.max;
        ctx.globalAlpha = Math.max(0, k);
        if (p.kind === "ring") {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, p.size * (1.4 - k), p.size * 0.55 * (1.4 - k), 0, 0, 7);
          ctx.stroke();
        } else if (p.kind === "smoke") {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (1.6 - k), 0, 7);
          ctx.fill();
        } else if (p.kind === "text") {
          ctx.fillStyle = p.color;
          ctx.font = "bold 11px Rubik, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(p.text ?? "", p.x, p.y);
        } else {
          ctx.fillStyle = p.color;
          ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
        }
        ctx.globalAlpha = 1;
        alive.push(p);
      }
      this.particles = alive;
      ctx.restore();
    }
    diamond(sx, sy, fill) {
      const ctx = this.ctx;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(sx, sy - TH);
      ctx.lineTo(sx + TW, sy);
      ctx.lineTo(sx, sy + TH);
      ctx.lineTo(sx - TW, sy);
      ctx.closePath();
      ctx.fill();
    }
    tree(sx, sy, seed) {
      const ctx = this.ctx;
      ctx.fillStyle = "rgba(0,0,0,0.12)";
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2, 9, 4, 0, 0, 7);
      ctx.fill();
      ctx.fillStyle = "#7a5a34";
      ctx.fillRect(sx - 1.5, sy - 8, 3, 9);
      const g = ["#3f8f4f", "#357d44", "#4a9c58"][seed % 3];
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sx, sy - 13, 8 + seed % 3, 0, 7);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.beginPath();
      ctx.arc(sx - 3, sy - 16, 3.5, 0, 7);
      ctx.fill();
    }
    rock(sx, sy, seed) {
      const ctx = this.ctx;
      ctx.fillStyle = "rgba(0,0,0,0.12)";
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2, 10, 4, 0, 0, 7);
      ctx.fill();
      ctx.fillStyle = ["#9a9aa2", "#8b8b93", "#a8a8b0"][seed % 3];
      ctx.beginPath();
      ctx.moveTo(sx - 10, sy + 2);
      ctx.lineTo(sx - 6, sy - 9);
      ctx.lineTo(sx + 1, sy - 12);
      ctx.lineTo(sx + 8, sy - 6);
      ctx.lineTo(sx + 10, sy + 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.25)";
      ctx.beginPath();
      ctx.moveTo(sx - 6, sy - 9);
      ctx.lineTo(sx + 1, sy - 12);
      ctx.lineTo(sx + 2, sy - 6);
      ctx.closePath();
      ctx.fill();
    }
    deposit(sx, sy, type, amount) {
      const ctx = this.ctx;
      const k = Math.min(1, amount / 2e3);
      ctx.fillStyle = "rgba(0,0,0,0.12)";
      ctx.beginPath();
      ctx.ellipse(sx, sy + 3, 16, 7, 0, 0, 7);
      ctx.fill();
      if (type === "crystal") {
        for (let i = 0; i < 4; i++) {
          const ox = (i - 1.5) * 7, h = (12 + i % 2 * 8) * (0.5 + k * 0.5);
          ctx.fillStyle = i % 2 ? "#6fe8ff" : "#3fc9e8";
          ctx.beginPath();
          ctx.moveTo(sx + ox - 4, sy + 2);
          ctx.lineTo(sx + ox, sy - h);
          ctx.lineTo(sx + ox + 4, sy + 2);
          ctx.closePath();
          ctx.fill();
        }
        ctx.fillStyle = "rgba(126,240,255,0.35)";
        ctx.beginPath();
        ctx.ellipse(sx, sy, 14, 6, 0, 0, 7);
        ctx.fill();
      } else {
        for (let i = 0; i < 5; i++) {
          const ox = i * 13 % 24 - 12, oy = i * 7 % 8 - 4;
          ctx.fillStyle = i % 2 ? "#8f8f98" : "#a5a5ae";
          ctx.beginPath();
          ctx.moveTo(sx + ox - 5, sy + oy + 3);
          ctx.lineTo(sx + ox - 2, sy + oy - 5);
          ctx.lineTo(sx + ox + 4, sy + oy - 3);
          ctx.lineTo(sx + ox + 5, sy + oy + 3);
          ctx.closePath();
          ctx.fill();
        }
        ctx.fillStyle = "#e0a23c";
        ctx.fillRect(sx + 8, sy - 2, 8, 7);
        ctx.fillStyle = "#b87f2a";
        ctx.fillRect(sx + 8, sy + 1, 8, 2);
      }
    }
    wreck(sx, sy) {
      const ctx = this.ctx;
      ctx.fillStyle = "rgba(0,0,0,0.15)";
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2, 9, 4, 0, 0, 7);
      ctx.fill();
      ctx.fillStyle = "#555a63";
      ctx.fillRect(sx - 7, sy - 4, 12, 6);
      ctx.fillStyle = "#3d4148";
      ctx.fillRect(sx - 3, sy - 8, 7, 5);
      ctx.strokeStyle = "#e0a23c";
      ctx.lineWidth = 1;
      ctx.strokeRect(sx - 7, sy - 4, 12, 6);
    }
    box(sx, sy, w, h, d, top, left, right) {
      const ctx = this.ctx;
      const hw = w * TW / 2, hh = h * TH / 2;
      ctx.fillStyle = left;
      ctx.beginPath();
      ctx.moveTo(sx - hw, sy);
      ctx.lineTo(sx, sy + hh);
      ctx.lineTo(sx, sy + hh - d);
      ctx.lineTo(sx - hw, sy - d);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = right;
      ctx.beginPath();
      ctx.moveTo(sx + hw, sy);
      ctx.lineTo(sx, sy + hh);
      ctx.lineTo(sx, sy + hh - d);
      ctx.lineTo(sx + hw, sy - d);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = top;
      ctx.beginPath();
      ctx.moveTo(sx, sy - hh - d);
      ctx.lineTo(sx + hw, sy - d);
      ctx.lineTo(sx, sy + hh - d);
      ctx.lineTo(sx - hw, sy - d);
      ctx.closePath();
      ctx.fill();
    }
    building(w, b, sx, sy) {
      const ctx = this.ctx;
      const c = SIDE_COLORS[b.side];
      const def = BUILDINGS[b.type];
      if (!b.built) {
        ctx.strokeStyle = c.body;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        const r = def.radius;
        ctx.moveTo(sx, sy - r * TH * 2);
        ctx.lineTo(sx + r * TW * 2, sy);
        ctx.lineTo(sx, sy + r * TH * 2);
        ctx.lineTo(sx - r * TW * 2, sy);
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
        this.box(sx, sy, r * 1.2, r * 1.2, 10 + b.progress * 22, "#c9c2ae", "#a89f8a", "#b8af9a");
        ctx.strokeStyle = "#e0a23c";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx - 10, sy);
        ctx.lineTo(sx - 10, sy - 26);
        ctx.lineTo(sx + 8, sy - 26);
        ctx.stroke();
        this.bar(sx, sy - 34, 30, b.progress, "#e0a23c");
        return;
      }
      ctx.fillStyle = "rgba(0,0,0,0.15)";
      ctx.beginPath();
      ctx.ellipse(sx, sy + 4, def.radius * TW * 0.9, def.radius * TH * 0.9, 0, 0, 7);
      ctx.fill();
      switch (b.type) {
        case "hq": {
          this.box(sx, sy, 5, 5, 16, c.light, c.dark, c.body);
          this.box(sx, sy - 14, 3.4, 3.4, 26, c.accent, c.dark, c.body);
          this.box(sx - 16, sy - 4, 1.4, 1.4, 34, c.light, c.dark, c.body);
          this.box(sx + 16, sy - 4, 1.4, 1.4, 34, c.light, c.dark, c.body);
          ctx.fillStyle = "#ffcf5c";
          ctx.fillRect(sx - 6, sy + 2, 12, 9);
          ctx.fillStyle = "rgba(255,207,92,0.4)";
          ctx.fillRect(sx - 9, sy + 11, 18, 3);
          ctx.strokeStyle = "#6b6b6b";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 40);
          ctx.lineTo(sx, sy - 66);
          ctx.stroke();
          ctx.fillStyle = c.body;
          const wave = Math.sin(w.time * 3) * 2;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 66);
          ctx.lineTo(sx + 16, sy - 62 + wave);
          ctx.lineTo(sx, sy - 56);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = c.accent;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 34);
          ctx.lineTo(sx + 4, sy - 28);
          ctx.lineTo(sx, sy - 22);
          ctx.lineTo(sx - 4, sy - 28);
          ctx.closePath();
          ctx.fill();
          break;
        }
        case "factory": {
          this.box(sx, sy, 4, 3.4, 20, c.light, c.dark, c.body);
          this.box(sx - 8, sy - 18, 1.6, 1.6, 16, "#8a8a92", "#6a6a72", "#7a7a82");
          const dir = b.side === 0 ? 1 : -1;
          ctx.fillStyle = "#4a4a52";
          ctx.beginPath();
          ctx.moveTo(sx + dir * 14, sy + 6);
          ctx.lineTo(sx + dir * 40, sy + 14);
          ctx.lineTo(sx + dir * 40, sy + 18);
          ctx.lineTo(sx + dir * 14, sy + 10);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = "#ffcf5c";
          for (let i = 0; i < 4; i++) {
            const t = (w.time * 0.5 + i / 4) % 1;
            ctx.fillRect(sx + dir * (14 + t * 26) - 1, sy + 6 + t * 8, 3, 2);
          }
          ctx.fillStyle = "#ffcf5c";
          ctx.fillRect(sx + dir * 8 - 5, sy - 2, 10, 8);
          if (b.queue.length) {
            const item = b.queue[0];
            this.bar(sx, sy - 34, 34, item.kind === "batch" ? (item.total - item.remaining + item.t) / item.total : item.t, c.glow);
          }
          break;
        }
        case "power": {
          this.box(sx, sy, 3, 3, 14, c.light, c.dark, c.body);
          for (const ox of [-10, 10]) {
            ctx.fillStyle = "#3fc9e8";
            ctx.fillRect(sx + ox - 4, sy - 26, 8, 18);
            ctx.fillStyle = "rgba(126,240,255," + (0.5 + 0.4 * Math.sin(w.time * 4 + ox)) + ")";
            ctx.fillRect(sx + ox - 4, sy - 26, 8, 5);
          }
          ctx.fillStyle = "#ffd23c";
          ctx.beginPath();
          ctx.moveTo(sx + 2, sy - 14);
          ctx.lineTo(sx - 4, sy - 4);
          ctx.lineTo(sx, sy - 4);
          ctx.lineTo(sx - 2, sy + 4);
          ctx.lineTo(sx + 4, sy - 6);
          ctx.lineTo(sx, sy - 6);
          ctx.closePath();
          ctx.fill();
          break;
        }
        case "turret": {
          this.box(sx, sy, 1.6, 1.6, 8, "#9a9aa2", "#6a6a72", "#7a7a82");
          ctx.fillStyle = c.body;
          ctx.beginPath();
          ctx.arc(sx, sy - 12, 7, 0, 7);
          ctx.fill();
          ctx.strokeStyle = c.dark;
          ctx.lineWidth = 4;
          const ang = b.side === 0 ? 0 : Math.PI;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 12);
          ctx.lineTo(sx + Math.cos(ang) * 16, sy - 12 + Math.sin(ang) * 6);
          ctx.stroke();
          break;
        }
        case "dock": {
          this.box(sx, sy, 3.4, 3.4, 6, "#b8b2a0", "#8f897a", "#a09a8a");
          ctx.strokeStyle = c.body;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(sx - 12, sy - 4);
          ctx.lineTo(sx - 12, sy - 26);
          ctx.lineTo(sx + 6, sy - 26);
          ctx.stroke();
          ctx.fillStyle = "#7CFC90";
          ctx.fillRect(sx - 3, sy - 16, 6, 14);
          ctx.fillRect(sx - 7, sy - 12, 14, 6);
          break;
        }
        case "radar": {
          this.box(sx, sy, 1.4, 1.4, 6, "#9a9aa2", "#6a6a72", "#7a7a82");
          ctx.strokeStyle = "#7a7a82";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 6);
          ctx.lineTo(sx, sy - 34);
          ctx.stroke();
          const a = w.time * 1.5;
          ctx.fillStyle = c.light;
          ctx.beginPath();
          ctx.ellipse(sx + Math.cos(a) * 4, sy - 36, 10, 6, Math.cos(a) * 0.4, 0, 7);
          ctx.fill();
          ctx.strokeStyle = c.body;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(sx, sy - 36, 14, a, a + 0.9);
          ctx.stroke();
          break;
        }
        case "depot": {
          this.box(sx, sy, 2.6, 2.6, 5, "#b8b2a0", "#8f897a", "#a09a8a");
          for (let i = 0; i < 3; i++) this.box(sx - 8 + i * 8, sy - 4 - i % 2 * 6, 1, 1, 8, "#e0a23c", "#b87f2a", "#cf9433");
          break;
        }
        case "lab": {
          this.box(sx, sy, 3, 3, 12, c.light, c.dark, c.body);
          ctx.fillStyle = "rgba(126,240,255,0.75)";
          ctx.beginPath();
          ctx.arc(sx, sy - 14, 12, Math.PI, 0);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = "#7CFC90";
          ctx.beginPath();
          ctx.arc(sx + Math.sin(w.time * 2) * 3, sy - 18, 3, 0, 7);
          ctx.fill();
          break;
        }
        case "artillery": {
          this.box(sx, sy, 2, 2, 8, "#8a8a92", "#5a5a62", "#6a6a72");
          ctx.strokeStyle = c.dark;
          ctx.lineWidth = 7;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 8);
          ctx.lineTo(sx + (b.side === 0 ? 12 : -12), sy - 30);
          ctx.stroke();
          ctx.strokeStyle = c.body;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 8);
          ctx.lineTo(sx + (b.side === 0 ? 12 : -12), sy - 30);
          ctx.stroke();
          break;
        }
      }
      if (b.hp < b.maxHp) this.bar(sx, sy - def.radius * 14 - 26, 34, b.hp / b.maxHp, b.hp / b.maxHp > 0.4 ? "#7CFC90" : "#ff5a3c");
    }
    bar(sx, sy, w, k, color) {
      const ctx = this.ctx;
      ctx.fillStyle = "rgba(10,16,26,0.75)";
      ctx.fillRect(sx - w / 2 - 1, sy - 1, w + 2, 5);
      ctx.fillStyle = color;
      ctx.fillRect(sx - w / 2, sy, w * Math.max(0, Math.min(1, k)), 3);
    }
    /** Static model preview for the confirmation dialog (brief 7). */
    drawUnitPreview(canvas2, design, side) {
      const ctx = canvas2.getContext("2d");
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas2.width, canvas2.height);
      ctx.setTransform(2.2, 0, 0, 2.2, 0, 0);
      const stub = { units: [], time: 0.6, buildings: [] };
      const u = {
        kind: "robot",
        design,
        side,
        x: 1,
        y: 0,
        px: 0,
        py: 0,
        hp: 1,
        maxHp: 1,
        flash: 0,
        overheated: false,
        targetId: -1,
        garrison: false,
        cargo: 0
      };
      this.unit(stub, u, canvas2.width / 4.4, canvas2.height / 3.2);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    unit(w, u, sx, sy) {
      const ctx = this.ctx;
      const c = SIDE_COLORS[u.side];
      ctx.fillStyle = "rgba(0,0,0,0.18)";
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2, u.kind === "worker" ? 7 : 10, 4, 0, 0, 7);
      ctx.fill();
      let fx = u.x - u.px, fy = u.y - u.py;
      if (Math.abs(fx) + Math.abs(fy) < 1e-3 && u.targetId >= 0) {
        const t = w.units.find((o) => o.id === u.targetId) ?? w.buildings.find((o) => o.id === u.targetId);
        if (t) {
          fx = t.x - u.x;
          fy = t.y - u.y;
        }
      }
      const sdx = isoX(fx, fy), sdy = isoY(fx, fy);
      const fl = Math.hypot(sdx, sdy) || 1;
      const dx = sdx / fl, dy = sdy / fl;
      if (u.kind === "worker") {
        ctx.fillStyle = "#3a3f4a";
        for (const ox of [-5, 4]) {
          ctx.beginPath();
          ctx.arc(sx + ox, sy, 2.6, 0, 7);
          ctx.fill();
        }
        ctx.fillStyle = c.body;
        ctx.fillRect(sx - 6, sy - 8, 12, 7);
        ctx.fillStyle = c.accent;
        ctx.fillRect(sx - 5 + (u.side === 0 ? 4 : -1), sy - 12, 6, 5);
        ctx.fillStyle = "#2b2f38";
        ctx.fillRect(sx - 4 + (u.side === 0 ? 4 : -1), sy - 11, 4, 3);
        if (u.cargo > 0.5) {
          ctx.fillStyle = u.cargoType === "crystal" ? "#6fe8ff" : "#9a9aa2";
          ctx.fillRect(sx - 4 - (u.side === 0 ? 3 : -3), sy - 12, 6, 5);
        }
        if (u.flash > 0) {
          ctx.fillStyle = "rgba(255,80,60,0.5)";
          ctx.fillRect(sx - 7, sy - 13, 14, 14);
        }
        if (u.hp < u.maxHp) this.bar(sx, sy - 18, 14, u.hp / u.maxHp, "#7CFC90");
        return;
      }
      const d = u.design;
      const heavy = d.chassis === "heavy", medium = d.chassis === "medium";
      const bw = heavy ? 22 : medium ? 17 : 13;
      const bh = heavy ? 12 : medium ? 9 : 7;
      const hullH = heavy ? 10 : medium ? 8 : 6;
      ctx.fillStyle = "#33373f";
      if (d.chassis === "light") {
        for (const ox of [-bw / 2 + 2, bw / 2 - 2]) for (const oy of [-2, 2]) {
          ctx.beginPath();
          ctx.arc(sx + ox, sy + oy, 2.6, 0, 7);
          ctx.fill();
        }
      } else {
        ctx.beginPath();
        ctx.roundRect(sx - bw / 2 - 1, sy - 3, bw + 2, 6, 3);
        ctx.fill();
        ctx.fillStyle = "#22252c";
        for (let i = 0; i < (heavy ? 5 : 4); i++) ctx.fillRect(sx - bw / 2 + 1 + i * (bw / (heavy ? 5 : 4)), sy - 2, 2, 4);
      }
      ctx.fillStyle = c.body;
      ctx.beginPath();
      ctx.roundRect(sx - bw / 2, sy - hullH - 2, bw, hullH, 2.5);
      ctx.fill();
      ctx.fillStyle = c.dark;
      ctx.fillRect(sx - bw / 2, sy - 4, bw, 2.5);
      if (d.armor !== "none") {
        ctx.fillStyle = d.armor === "reactive" ? "#d8d2c0" : c.accent;
        const front = dx >= 0 ? 1 : -1;
        if (d.armor === "plates") {
          ctx.fillRect(sx - bw / 2 - 1.5, sy - hullH, 2.5, hullH - 2);
          ctx.fillRect(sx + bw / 2 - 1, sy - hullH, 2.5, hullH - 2);
        } else if (d.armor === "reinforced") {
          ctx.fillRect(sx + front * (bw / 2 - 2) - 1.5, sy - hullH - 2, 4, hullH);
          ctx.fillRect(sx - bw / 2, sy - hullH - 1, bw, 2);
        } else if (d.armor === "heavy") {
          ctx.fillRect(sx + front * (bw / 2 - 2) - 2.5, sy - hullH - 3, 6, hullH + 1);
          ctx.fillRect(sx - bw / 2 - 2, sy - hullH - 1, bw + 4, 3);
          ctx.fillRect(sx - bw / 2 - 1.5, sy - hullH, 2.5, hullH - 2);
          ctx.fillRect(sx + bw / 2 - 1, sy - hullH, 2.5, hullH - 2);
        } else {
          for (let i = 0; i < 3; i++) ctx.fillRect(sx - bw / 2 + 1 + i * (bw / 3), sy - hullH - 1.5, bw / 3 - 2, 3);
        }
      }
      const ty = sy - hullH - 4;
      ctx.fillStyle = c.light;
      ctx.beginPath();
      ctx.roundRect(sx - bw * 0.28, ty - 4, bw * 0.56, 6, 2);
      ctx.fill();
      const wl = d.weapon === "railgun" ? 26 : d.weapon === "cannon" ? 20 : d.weapon === "howitzer" ? 12 : d.weapon === "plasma" ? 15 : 11;
      const ww = d.weapon === "cannon" || d.weapon === "railgun" ? 3.5 : d.weapon === "howitzer" ? 5 : 2.5;
      const lift = d.weapon === "howitzer" ? -6 : 0;
      ctx.strokeStyle = "#3a3f4a";
      ctx.lineWidth = ww + 1.5;
      ctx.beginPath();
      ctx.moveTo(sx, ty);
      ctx.lineTo(sx + dx * wl, ty + dy * wl * 0.5 + lift);
      ctx.stroke();
      ctx.strokeStyle = d.weapon === "plasma" ? "#7ef0ff" : c.accent;
      ctx.lineWidth = ww;
      ctx.beginPath();
      ctx.moveTo(sx, ty);
      ctx.lineTo(sx + dx * wl, ty + dy * wl * 0.5 + lift);
      ctx.stroke();
      if (d.weapon === "railgun") {
        ctx.strokeStyle = "#7ef0ff";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sx, ty - 2);
        ctx.lineTo(sx + dx * wl, ty + dy * wl * 0.5 - 2);
        ctx.stroke();
      }
      ctx.fillStyle = c.accent;
      ctx.fillRect(sx - 3 - dx * 4, ty - 8, 6, 5);
      ctx.fillStyle = u.side === 0 ? "#2bd9ff" : "#ffd23c";
      ctx.fillRect(sx - 2 - dx * 4 + (dx >= 0 ? 1 : -1), ty - 7, 3, 2);
      if (d.module === "radar") {
        ctx.strokeStyle = c.dark;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx - dx * 6, ty - 6);
        ctx.lineTo(sx - dx * 6, ty - 13);
        ctx.stroke();
        ctx.fillStyle = c.light;
        ctx.beginPath();
        ctx.ellipse(sx - dx * 6, ty - 14, 4, 2.5, w.time * 2, 0, 7);
        ctx.fill();
      } else if (d.module === "cooler") {
        ctx.fillStyle = "#8fd8e8";
        for (let i = 0; i < 3; i++) ctx.fillRect(sx - bw / 2 + 2 + i * 3, sy - hullH - 1, 2, 2);
      }
      if (d.engine === "turbo") {
        ctx.fillStyle = "#6a6a72";
        ctx.fillRect(sx - dx * (bw / 2) - 1.5, sy - hullH - 6, 3, 5);
      }
      if (u.overheated) {
        ctx.fillStyle = "rgba(255,120,40," + (0.4 + 0.3 * Math.sin(w.time * 10)) + ")";
        ctx.beginPath();
        ctx.arc(sx, ty - 2, 6, 0, 7);
        ctx.fill();
      }
      if (u.flash > 0) {
        ctx.fillStyle = "rgba(255,80,60,0.45)";
        ctx.beginPath();
        ctx.roundRect(sx - bw / 2 - 2, sy - hullH - 10, bw + 4, hullH + 12, 3);
        ctx.fill();
      }
      if (u.hp < u.maxHp) this.bar(sx, sy - hullH - 16, bw + 4, u.hp / u.maxHp, u.hp / u.maxHp > 0.4 ? "#7CFC90" : "#ff5a3c");
      if (u.garrison) {
        ctx.fillStyle = c.glow;
        ctx.font = "8px Rubik";
        ctx.textAlign = "center";
        ctx.fillText("\u2605", sx, sy - hullH - 20);
      }
    }
  };
  function drawMinimap(canvas2, w, viewer, cam, spectate) {
    const ctx = canvas2.getContext("2d");
    const sx = canvas2.width / MAP_W, sy = canvas2.height / MAP_H;
    ctx.fillStyle = "#0d1420";
    ctx.fillRect(0, 0, canvas2.width, canvas2.height);
    for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
      const t = w.map.terrain[idx(x, y)];
      const i = idx(x, y);
      const s = w.sides[viewer];
      let col = t === T_FOREST ? "#2e5c38" : t === T_ROCK ? "#6a6a72" : t === T_SWAMP ? "#5c7a52" : "#c9b98a";
      if (w.fogEnabled && !spectate && !s.explored[i]) col = "#101826";
      else if (w.fogEnabled && !spectate && !s.vis[i]) col = shade(col);
      ctx.fillStyle = col;
      ctx.fillRect(x * sx, y * sy, sx + 0.5, sy + 0.5);
    }
    for (const d of w.deposits) {
      if (d.amount <= 0) continue;
      ctx.fillStyle = d.type === "crystal" ? "#6fe8ff" : "#d8d8e0";
      ctx.fillRect(d.x * sx - 1, d.y * sy - 1, 3, 3);
    }
    for (const b of w.buildings) {
      ctx.fillStyle = b.side === 0 ? "#2bd9c8" : "#ff7a4c";
      const r = b.type === "hq" ? 4 : 3;
      ctx.fillRect(b.x * sx - r / 2, b.y * sy - r / 2, r, r);
    }
    for (const u of w.units) {
      if (!spectate && u.side !== viewer && !w.visibleTo(viewer, u.x, u.y)) continue;
      ctx.fillStyle = u.side === 0 ? "#3ee6ff" : "#ff5a3c";
      ctx.fillRect(u.x * sx - 0.7, u.y * sy - 0.7, 1.6, 1.6);
    }
    const cx = (cam.x / TW + cam.y / TH) / 2, cy = (cam.y / TH - cam.x / TW) / 2;
    const vw = window.innerWidth / cam.zoom / TW / 2, vh = window.innerHeight / cam.zoom / TH / 2;
    ctx.strokeStyle = "rgba(255,255,255,0.7)";
    ctx.lineWidth = 1;
    ctx.strokeRect((cx - vw / 2) * sx, (cy - vh / 2) * sy, vw * sx, vh * sy);
  }
  function shade(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
    return `rgb(${r * 0.55 | 0},${g * 0.55 | 0},${b * 0.55 | 0})`;
  }

  // src/ui/voice.ts
  var Voice = class {
    constructor(url, h, lang = "ru") {
      this.url = url;
      this.h = h;
      this.lang = lang;
    }
    url;
    h;
    lang;
    ws = null;
    ctx = null;
    stream = null;
    proc = null;
    src = null;
    active = false;
    setLang(l) {
      this.lang = l;
    }
    async toggle() {
      if (this.active) {
        this.stop();
        return;
      }
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (e) {
        this.h.onState("error", "mic");
        return;
      }
      this.ctx = new AudioContext();
      await this.ctx.resume();
      const rate = this.ctx.sampleRate;
      this.src = this.ctx.createMediaStreamSource(this.stream);
      this.proc = this.ctx.createScriptProcessor(4096, 1, 1);
      const ws = new WebSocket(`${this.url}?lang=${this.lang}`);
      ws.binaryType = "arraybuffer";
      this.ws = ws;
      ws.onopen = () => {
        this.active = true;
        this.h.onState("listening");
      };
      ws.onerror = () => {
        this.stop();
        this.h.onState("error", "asr");
      };
      ws.onclose = () => {
        if (this.active) {
          this.h.onState("idle");
          this.stop();
        }
      };
      ws.onmessage = (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (m.partial) this.h.onPartial(m.partial);
          if (m.text !== void 0) {
            const text = (m.text || m.free || "").trim();
            if (text) this.h.onFinal(text);
            this.stop();
          }
        } catch {
        }
      };
      let carry = [];
      this.proc.onaudioprocess = (ev) => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const input = ev.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let i = 0; i < input.length; i += 32) sum += input[i] * input[i];
        this.h.onLevel(Math.min(1, Math.sqrt(sum / (input.length / 32)) * 6));
        const ratio = rate / 16e3;
        const outLen = Math.floor(input.length / ratio);
        const out = new Int16Array(outLen);
        for (let i = 0; i < outLen; i++) {
          const pos = i * ratio;
          const i0 = Math.floor(pos);
          const frac = pos - i0;
          const s = input[i0] * (1 - frac) + (input[i0 + 1] ?? input[i0]) * frac;
          out[i] = Math.max(-32768, Math.min(32767, Math.round(s * 32767)));
        }
        this.ws.send(out.buffer);
      };
      this.src.connect(this.proc);
      this.proc.connect(this.ctx.destination);
    }
    stop() {
      this.active = false;
      try {
        this.proc?.disconnect();
        this.src?.disconnect();
      } catch {
      }
      this.proc = null;
      this.src = null;
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
      this.ctx?.close().catch(() => {
      });
      this.ctx = null;
      if (this.ws) {
        const ws = this.ws;
        this.ws = null;
        try {
          ws.close();
        } catch {
        }
      }
      this.h.onState("idle");
    }
  };

  // src/ui/main.ts
  var $ = (id) => document.getElementById(id);
  var G = {
    world: null,
    llm: new MockLLM(100, 60),
    renderer: null,
    lang: localStorage.getItem("robofront.lang") || "ru",
    level: 0,
    spectate: false,
    running: false,
    paused: false,
    speed: 1,
    pending: null,
    manualDesign: { ...DEFAULT_DESIGN },
    voiceStart: 0,
    ended: false,
    batch: 4
  };
  var voice;
  var canvas = $("game");
  G.renderer = new Renderer(canvas);
  function applyLang() {
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = tr(G.lang, el.dataset.i18n);
    });
    document.querySelectorAll("[data-i18n-ph]").forEach((el) => {
      el.placeholder = tr(G.lang, el.dataset.i18nPh);
    });
    document.documentElement.lang = G.lang;
    voice?.setLang(G.lang);
    buildLevelGrid();
    if (G.running) {
      refreshProdPanel();
      refreshDesignSelects();
    }
  }
  function unlocked() {
    return Number(localStorage.getItem("robofront.progress") ?? 1);
  }
  function buildLevelGrid() {
    const grid = $("levelGrid");
    grid.innerHTML = "";
    const max = unlocked();
    const items = [...LEVELS.map((l) => l.id), Math.max(8, max)];
    for (const id of items) {
      const lvl = getLevel(id);
      const btn = document.createElement("button");
      btn.className = "levelBtn" + (id === G.level ? " sel" : "") + (id > max ? " locked" : "");
      btn.disabled = id > max;
      const name = id >= 8 ? `${tr(G.lang, "levelN")} ${id - 7}` : tr(G.lang, lvl.nameKey);
      btn.innerHTML = `<span class="lvNum">${id === 0 ? "\u25C6" : id}</span><span>${name}</span>` + (id > max ? `<span class="lock">\u{1F512}</span>` : "");
      btn.onclick = () => {
        G.level = id;
        buildLevelGrid();
      };
      grid.appendChild(btn);
    }
  }
  function startGame() {
    G.world = new World(G.level, void 0, G.spectate);
    G.world.sides[1].ai = new RuleAI(G.world.level.doctrine);
    if (G.spectate) G.world.sides[0].ai = new RuleAI("none");
    G.llm = new MockLLM(100, Number($("aiLimitStart").value));
    $("aiLimit").value = $("aiLimitStart").value;
    G.running = true;
    G.ended = false;
    G.paused = false;
    G.pending = null;
    G.manualDesign = { ...G.world.sides[0].design };
    G.renderer.spectate = G.spectate;
    G.renderer.particles = [];
    const hq = G.world.hq(G.spectate ? 0 : 0);
    G.renderer.centerOn(G.spectate ? 50 : hq.x + 8, G.spectate ? 30 : hq.y);
    G.renderer.camera.zoom = 0.95;
    $("startScreen").classList.add("hidden");
    $("hud").classList.remove("hidden");
    $("agentPanel").classList.toggle("hidden", G.spectate);
    $("prodPanel").classList.toggle("hidden", G.spectate);
    $("spectatorBanner").classList.toggle("hidden", !G.spectate);
    $("levelName").textContent = G.level >= 8 ? `${tr(G.lang, "levelN")} ${G.level - 7}` : tr(G.lang, getLevel(G.level).nameKey);
    $("fogHint").classList.toggle("hidden", !G.world.fogEnabled || G.spectate);
    refreshProdPanel();
    refreshDesignSelects();
    updateHUD(true);
  }
  function backToMenu() {
    G.running = false;
    $("hud").classList.add("hidden");
    $("endOverlay").classList.add("hidden");
    $("startScreen").classList.remove("hidden");
    buildLevelGrid();
  }
  function detectRole(text) {
    return /наступ|атак|оборон|отступ|рейд|охран|дистанц|attack|defend|retreat|harass|guard|distance|attacca|difendi|ritira|incurs/i.test(text) ? "tactics" : "production";
  }
  async function sendInstruction(text) {
    if (!G.world || G.spectate || !text.trim()) return;
    const replyEl = $("agentReply");
    replyEl.textContent = tr(G.lang, "thinking");
    $("transcript").textContent = text;
    const role = detectRole(text);
    const res = await G.llm.request({ role, instruction: text, context: G.world.agentContext(0), lang: G.lang });
    replyEl.textContent = res.reply;
    speak(res.reply);
    const designAction = res.actions.find((a) => a.type === "design.set");
    if (designAction) {
      G.pending = { response: res, design: designAction.design };
      showConfirm(designAction.design);
    } else if (res.actions.length) {
      applyActions(res.actions);
    }
    updateHUD(true);
  }
  function applyActions(actions) {
    if (!G.world) return;
    for (const a of actions) {
      const r = G.world.applyAction(0, a);
      if (!r.ok) {
        const keyMap = {
          "no-factory": "noFactory",
          "no-resources": "noResources",
          "no-site": "noSite",
          "too-many-sites": "tooManySites",
          "building-locked": "buildingLocked",
          "chassis-locked": "chassisLocked",
          "tier2-locked": "tier2Locked",
          "volume-exceeded": "volumeExceeded",
          "power-exceeded": "powerExceeded",
          "chassis-too-light": "chassisTooLight"
        };
        const msg = r.errors.map((e) => tr(G.lang, keyMap[e] ?? e)).join("; ");
        $("agentReply").textContent = msg;
      }
    }
    refreshProdPanel();
  }
  function speak(text) {
    try {
      if (!("speechSynthesis" in window)) return;
      const voices = speechSynthesis.getVoices();
      if (!voices.length) return;
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = G.lang === "ru" ? "ru-RU" : G.lang === "it" ? "it-IT" : "en-US";
      u.rate = 1.05;
      speechSynthesis.speak(u);
      G.llm.charge("tts", 1, 0);
    } catch {
    }
  }
  function statRows(s) {
    return [
      [tr(G.lang, "hp"), `${s.hp}`],
      [tr(G.lang, "dps"), `${s.dps}`],
      [tr(G.lang, "range"), `${s.range}`],
      [tr(G.lang, "speed"), s.speed.toFixed(2)],
      [tr(G.lang, "mass"), `${s.mass}`],
      [tr(G.lang, "powerUse"), `${s.powerUse}/${s.powerSupply}`],
      [tr(G.lang, "volume"), `${s.volumeUse}/${s.volumeCap}`],
      [tr(G.lang, "cost"), `${s.cost.metal}\u2B21 ${s.cost.comp}\u2699${s.cost.cry ? ` ${s.cost.cry}\u25C6` : ""}`],
      [tr(G.lang, "buildTime"), `${s.buildTime.toFixed(1)}s`]
    ];
  }
  function showConfirm(design) {
    if (!G.world) return;
    const cur = computeStats(G.world.sides[0].design, G.world.level.crystals);
    const next = computeStats(design, G.world.level.crystals);
    const v = validateDesign(design, G.world.limits(0));
    const modal = $("confirmModal");
    modal.classList.remove("hidden");
    $("confirmBody").innerHTML = "";
    const table = document.createElement("table");
    const ra = statRows(cur), rb = statRows(next);
    table.innerHTML = `<tr><th></th><th>${tr(G.lang, "current")}</th><th>${tr(G.lang, "proposed")}</th></tr>` + ra.map((r, i) => {
      const changed = r[1] !== rb[i][1];
      return `<tr><td>${r[0]}</td><td>${r[1]}</td><td class="${changed ? "changed" : ""}">${rb[i][1]}</td></tr>`;
    }).join("");
    $("confirmBody").appendChild(table);
    const warns = [
      ...v.errors.map((e) => "\u26D4 " + tr(G.lang, { "volume-exceeded": "volumeExceeded", "power-exceeded": "powerExceeded", "chassis-too-light": "chassisTooLight", "tier2-locked": "tier2Locked", "chassis-locked": "chassisLocked" }[e] ?? e)),
      ...v.warnings.filter((w) => w !== "no-change").map((w) => "\u26A0 " + tr(G.lang, { "very-slow": "verySlow", "overheats-fast": "overheatsFast", expensive: "expensive" }[w] ?? w))
    ];
    $("confirmWarn").innerHTML = warns.join("<br>");
    $("confirmNote").textContent = tr(G.lang, "nextBatch");
    $("confirmOk").disabled = !v.ok;
    updateBars(next);
  }
  function confirmPending(ok) {
    $("confirmModal").classList.add("hidden");
    if (ok && G.pending) applyActions(G.pending.response.actions);
    G.pending = null;
    updateBars(null);
    refreshDesignSelects();
  }
  function updateBars(proposed) {
    if (!G.world) return;
    const cur = statBars(computeStats(G.world.sides[0].design, G.world.level.crystals));
    const next = proposed ? statBars(proposed) : null;
    for (const k of ["armor", "power", "speed"]) {
      $(`bar-${k}`).style.width = `${cur[k] * 100}%`;
      const p = $(`barP-${k}`);
      p.style.width = next ? `${next[k] * 100}%` : "0%";
      p.style.opacity = next ? "1" : "0";
    }
  }
  var PART_OPTIONS = {
    chassis: ["light", "medium", "heavy"],
    armor: ["none", "plates", "reinforced", "heavy", "reactive"],
    weapon: ["blaster", "cannon", "plasma", "railgun", "howitzer"],
    engine: ["std", "turbo"],
    module: ["none", "radar", "cooler"]
  };
  function refreshDesignSelects() {
    if (!G.world) return;
    const d = G.world.sides[0].design;
    for (const key of Object.keys(PART_OPTIONS)) {
      const sel = $(`sel-${key}`);
      sel.innerHTML = "";
      for (const id of PART_OPTIONS[key]) {
        const o = document.createElement("option");
        o.value = id;
        o.textContent = key === "armor" ? armorName(G.lang, id) : partName(G.lang, id);
        sel.appendChild(o);
      }
      sel.value = d[key];
    }
    G.manualDesign = { ...d };
  }
  function manualChanged() {
    for (const key of Object.keys(PART_OPTIONS)) {
      G.manualDesign[key] = $(`sel-${key}`).value;
    }
    const s = computeStats(G.manualDesign, G.world?.level.crystals ?? false);
    updateBars(s);
  }
  function refreshProdPanel() {
    if (!G.world) return;
    const w = G.world, s = w.sides[0];
    const buildGrid = $("buildGrid");
    buildGrid.innerHTML = "";
    const site = $("siteSelect").value;
    for (const type of w.level.playerBuildings) {
      const def = BUILDINGS[type];
      const btn = document.createElement("button");
      btn.className = "buildBtn";
      btn.innerHTML = `<b>${tr(G.lang, type === "power" ? "powerPlant" : type)}</b><span>${def.cost.metal}\u2B21 ${def.cost.comp}\u2699${def.cost.cry ? ` ${def.cost.cry}\u25C6` : ""}</span>`;
      btn.onclick = () => {
        applyActions([{ type: "build.place", building: type, site }]);
      };
      buildGrid.appendChild(btn);
    }
    $("crystalRow").classList.toggle("hidden", !w.level.crystals);
    $("cryReserve").value = String(s.crystalReserve);
    $("batchSize").value = String(G.batch);
  }
  function launchBatch() {
    applyActions([{ type: "production.batch", size: G.batch }]);
  }
  var hudT = 0;
  function updateHUD(force = false) {
    if (!G.world) return;
    const w = G.world, s = w.sides[0];
    const en = w.energy(0);
    $("resMetal").textContent = String(Math.floor(s.metal));
    $("resComp").textContent = String(Math.floor(s.comp));
    $("resCry").textContent = String(Math.floor(s.cry));
    $("cryBox").classList.toggle("hidden", !w.level.crystals);
    $("resEnergy").textContent = `${en.supply}/${en.draw}`;
    $("resEnergy").classList.toggle("warn", en.eff < 1);
    $("resPop").textContent = `${w.pop(0)}/${POP_CAP}`;
    $("coinBalance").textContent = String(G.llm.ledger.balance);
    $("coinSpent").textContent = `${G.llm.ledger.spent}/${G.llm.ledger.limit}`;
    $("coinSpent2").textContent = `${G.llm.ledger.spent}/${G.llm.ledger.limit}`;
    $("gameTime").textContent = `${Math.floor(w.time / 60)}:${String(Math.floor(w.time % 60)).padStart(2, "0")}`;
    const f = w.buildingAt("factory", 0);
    const qEl = $("queueList");
    const q = [];
    if (f) for (const item of f.queue) {
      const pct = item.kind === "batch" ? Math.round((item.total - item.remaining + item.t) / item.total * 100) : Math.round(item.t * 100);
      q.push(item.kind === "batch" ? `${tr(G.lang, "batch")} \xD7${item.remaining} \xB7 ${pct}%` : item.kind === "components" ? `${tr(G.lang, "components")} \xD7${item.remaining * 10} \xB7 ${pct}%` : `${tr(G.lang, "workers")} \xB7 ${pct}%`);
    }
    const hq = w.hq(0);
    if (hq) for (const item of hq.queue) q.push(`${tr(G.lang, "workers")} \xB7 ${Math.round(item.t * 100)}%`);
    qEl.textContent = q.length ? q.join(" | ") : tr(G.lang, "empty");
    $("workerCount").textContent = String(w.workers(0).length);
    const frames = w.buildings.filter((b) => b.side === 0 && !b.built);
    const fEl = $("frameList");
    fEl.innerHTML = "";
    for (const b of frames) {
      const row = document.createElement("div");
      row.className = "frameRow";
      row.innerHTML = `<span>${tr(G.lang, b.type === "power" ? "powerPlant" : b.type)} ${Math.round(b.progress * 100)}%</span>`;
      const second = document.createElement("button");
      second.textContent = "\xD72";
      second.title = "+1 worker (\xD71.6 speed)";
      second.disabled = b.workers.length >= 2;
      second.onclick = () => applyActions([{ type: "build.second", frameId: b.id }]);
      row.appendChild(second);
      const cancel = document.createElement("button");
      cancel.textContent = tr(G.lang, "cancelFrame");
      cancel.onclick = () => applyActions([{ type: "build.cancel", frameId: b.id }]);
      row.appendChild(cancel);
      fEl.appendChild(row);
    }
    const site = $("siteSelect").value;
    document.querySelectorAll(".buildBtn").forEach((btn, i) => {
      const type = w.level.playerBuildings[i];
      const def = BUILDINGS[type];
      const r = w.validateAction(0, { type: "build.place", building: type, site });
      btn.disabled = !r.ok;
      btn.title = r.errors.map((e) => tr(G.lang, e)).join(", ");
    });
    $("launchBatch").disabled = w.validateAction(0, { type: "production.batch", size: G.batch }).ok === false;
    const logEl = $("log");
    const recent = w.log.filter((l) => l.side === 0 || l.key === "victory" || l.key === "defeat").slice(-5);
    logEl.innerHTML = recent.map((l) => `<div>${tr(G.lang, l.key)}${l.params?.building ? `: ${tr(G.lang, l.params.building === "power" ? "powerPlant" : l.params.building)}` : ""}</div>`).join("");
    const led = G.llm.ledger;
    $("coinDetails").innerHTML = ["asr", "tts", "production", "tactics"].map((k) => {
      const u = led.services[k];
      const name = tr(G.lang, k === "asr" ? "asrService" : k === "tts" ? "ttsService" : k === "production" ? "prodService" : "tacService");
      return `<div>${name}: ${u.coins}\u{1FA99} \xB7 ${u.calls} ${tr(G.lang, "calls")}${u.tokensIn ? ` \xB7 ${u.tokensIn}\u2192${u.tokensOut} tok` : ""}</div>`;
    }).join("");
    const intel = w.sides[0].intel;
    $("intelRow").classList.toggle("hidden", !intel);
    if (intel) {
      const d = intel.enemyDesign;
      const dn = d ? `${partName(G.lang, d.chassis)} / ${armorName(G.lang, d.armor)} / ${partName(G.lang, d.weapon)}` : "\u2014";
      $("intelRow").textContent = `\u{1F4E1} ${tr(G.lang, "intel")}: ${tr(G.lang, "intelEnemy")} \u2248 ${intel.enemyCount} \xB7 ${tr(G.lang, "intelDesign")}: ${dn}`;
    }
    if (!G.pending) updateBars(null);
  }
  function showEnd() {
    if (!G.world || G.ended) return;
    G.ended = true;
    const win = G.world.winner === 0;
    const overlay = $("endOverlay");
    overlay.classList.remove("hidden");
    $("endTitle").textContent = G.spectate ? `${tr(G.lang, G.world.winner === 0 ? "you" : "enemy")}: ${tr(G.lang, "victory")}` : tr(G.lang, win ? "victory" : "defeat");
    $("endTitle").className = win || G.spectate ? "win" : "lose";
    const s = G.world.sides[0];
    $("endStats").innerHTML = [
      `${tr(G.lang, "time")}: ${Math.floor(G.world.time / 60)}:${String(Math.floor(G.world.time % 60)).padStart(2, "0")}`,
      `${tr(G.lang, "produced")}: ${s.produced}`,
      `${tr(G.lang, "lost")}: ${s.lost}`,
      `${tr(G.lang, "mined")}: ${Math.floor(s.mined)}`,
      `${tr(G.lang, "aiSpent")}: ${G.llm.ledger.spent}\u{1FA99}`
    ].map((x) => `<div>${x}</div>`).join("");
    $("nextLevelBtn").classList.toggle("hidden", !win || G.spectate || G.level === 0);
    if (win && !G.spectate && G.level >= 1) {
      const next = G.level + 1;
      if (next > unlocked()) localStorage.setItem("robofront.progress", String(next));
    }
  }
  var dragging = false;
  var dragX = 0;
  var dragY = 0;
  var moved = 0;
  canvas.addEventListener("mousedown", (e) => {
    dragging = true;
    dragX = e.clientX;
    dragY = e.clientY;
    moved = 0;
  });
  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - dragX, dy = e.clientY - dragY;
    moved += Math.abs(dx) + Math.abs(dy);
    G.renderer.camera.x -= dx / G.renderer.camera.zoom;
    G.renderer.camera.y -= dy / G.renderer.camera.zoom;
    dragX = e.clientX;
    dragY = e.clientY;
  });
  window.addEventListener("mouseup", () => {
    dragging = false;
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const cam = G.renderer.camera;
    const before = G.renderer.screenToWorld(e.clientX, e.clientY);
    cam.zoom = Math.min(2.2, Math.max(0.45, cam.zoom * (e.deltaY > 0 ? 0.9 : 1.1)));
    const after = G.renderer.screenToWorld(e.clientX, e.clientY);
    cam.x += isoX(before.x, before.y) - isoX(after.x, after.y);
    cam.y += isoY(before.x, before.y) - isoY(after.x, after.y);
  }, { passive: false });
  $("minimap").addEventListener("mousedown", (e) => {
    const rect = $("minimap").getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width * 100;
    const y = (e.clientY - rect.top) / rect.height * 60;
    G.renderer.centerOn(x, y);
  });
  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
    const cam = G.renderer.camera;
    const pan = 40 / cam.zoom;
    if (e.key === "ArrowLeft" || e.key === "a") cam.x -= pan;
    if (e.key === "ArrowRight" || e.key === "d") cam.x += pan;
    if (e.key === "ArrowUp" || e.key === "w") cam.y -= pan;
    if (e.key === "ArrowDown" || e.key === "s") cam.y += pan;
    if (e.key === " ") {
      e.preventDefault();
      togglePause();
    }
  });
  window.addEventListener("resize", () => G.renderer.resize());
  function togglePause() {
    G.paused = !G.paused;
    $("pauseBtn").textContent = G.paused ? "\u25B6" : "\u23F8";
    $("pausedTag").classList.toggle("hidden", !G.paused);
  }
  function wire() {
    voice = new Voice("ws://127.0.0.1:8765/", {
      onPartial: (t) => {
        $("transcript").textContent = t + "\u2026";
      },
      onFinal: (t) => {
        const ms = performance.now() - G.voiceStart;
        G.llm.charge("asr", 1, Math.round(ms));
        $("transcript").textContent = t;
        $("instrInput").value = t;
        sendInstruction(t);
        updateHUD(true);
      },
      onState: (st, detail) => {
        $("micBtn").classList.toggle("active", st === "listening");
        $("micStatus").textContent = st === "listening" ? tr(G.lang, "listening") : detail === "asr" ? tr(G.lang, "asrOffline") : tr(G.lang, "micHint");
        if (st !== "listening") drawWave(0);
      },
      onLevel: (l) => drawWave(l)
    }, G.lang);
    $("micBtn").onclick = () => {
      G.voiceStart = performance.now();
      voice.toggle();
    };
    $("sendBtn").onclick = () => {
      const v = $("instrInput").value;
      $("instrInput").value = "";
      sendInstruction(v);
    };
    $("instrInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") $("sendBtn").click();
    });
    $("confirmOk").onclick = () => confirmPending(true);
    $("confirmCancel").onclick = () => confirmPending(false);
    $("launchBatch").onclick = launchBatch;
    $("batchSize").onchange = () => {
      G.batch = Number($("batchSize").value);
    };
    $("orderWorker").onclick = () => applyActions([{ type: "production.workers", count: 1 }]);
    $("makeComp").onclick = () => applyActions([{ type: "production.components", amount: 30 }]);
    $("siteSelect").onchange = refreshProdPanel;
    $("cryReserve").onchange = () => applyActions([{ type: "economy.crystalReserve", value: Number($("cryReserve").value) }]);
    $("applyDesign").onclick = () => {
      if (!G.world) return;
      G.pending = { response: { reply: "", actions: [{ type: "design.set", design: { ...G.manualDesign } }] }, design: { ...G.manualDesign } };
      showConfirm(G.manualDesign);
    };
    for (const key of Object.keys(PART_OPTIONS)) $(`sel-${key}`).onchange = manualChanged;
    const tacBtns = [
      ["tacAttack", { stance: "attack" }],
      ["tacDefend", { stance: "defend", guardWorkers: true }],
      ["tacRetreat", { stance: "retreat", retreatHp: 0.35 }],
      ["tacHarass", { stance: "harass", targetPriority: "workers" }]
    ];
    for (const [id, t] of tacBtns) $(id).onclick = () => {
      applyActions([{ type: "tactics.set", tactics: t }]);
      $("agentReply").textContent = tr(G.lang, "tacticsChanged");
    };
    $("pauseBtn").onclick = togglePause;
    $("speedBtn").onclick = () => {
      G.speed = G.speed === 1 ? 2 : G.speed === 2 ? 3 : 1;
      $("speedBtn").textContent = `${G.speed}\xD7`;
    };
    $("menuBtn").onclick = backToMenu;
    $("startBtn").onclick = () => {
      G.spectate = $("spectateChk").checked;
      startGame();
    };
    $("retryBtn").onclick = () => {
      $("endOverlay").classList.add("hidden");
      startGame();
    };
    $("nextLevelBtn").onclick = () => {
      G.level += 1;
      $("endOverlay").classList.add("hidden");
      startGame();
    };
    $("endMenuBtn").onclick = backToMenu;
    $("coinToggle").onclick = () => $("coinDetails").classList.toggle("hidden");
    for (const l of LANGS) {
      $(`lang-${l}`).onclick = () => {
        G.lang = l;
        localStorage.setItem("robofront.lang", l);
        document.querySelectorAll(".langBtn").forEach((b) => b.classList.remove("sel"));
        $(`lang-${l}`).classList.add("sel");
        applyLang();
      };
    }
    $(`lang-${G.lang}`).classList.add("sel");
    $("aiLimit").onchange = () => {
      G.llm.ledger.limit = Number($("aiLimit").value);
    };
    buildLevelGrid();
    applyLang();
    drawPortrait();
  }
  function drawWave(level) {
    const c = $("wave");
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = "#3ee6ff";
    const n = 14;
    for (let i = 0; i < n; i++) {
      const h = 2 + level * 18 * (0.4 + 0.6 * Math.abs(Math.sin(i * 1.7 + performance.now() / 120)));
      ctx.fillRect(i * (c.width / n) + 1, (c.height - h) / 2, c.width / n - 3, h);
    }
  }
  function drawPortrait() {
    const c = $("portrait");
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#0d1420";
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = "#18a79b";
    ctx.beginPath();
    ctx.roundRect(12, 14, 40, 34, 8);
    ctx.fill();
    ctx.fillStyle = "#efe6d0";
    ctx.beginPath();
    ctx.roundRect(16, 20, 32, 16, 5);
    ctx.fill();
    ctx.fillStyle = "#2bd9ff";
    ctx.fillRect(22, 25, 8, 6);
    ctx.fillRect(36, 25, 8, 6);
    ctx.fillStyle = "#0e7c73";
    ctx.fillRect(20, 42, 24, 4);
    ctx.strokeStyle = "#5fd6c8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(32, 14);
    ctx.lineTo(32, 6);
    ctx.stroke();
    ctx.fillStyle = "#ffd23c";
    ctx.beginPath();
    ctx.arc(32, 5, 3, 0, 7);
    ctx.fill();
    ctx.fillStyle = "#e8622c";
    ctx.fillRect(8, 24, 4, 12);
    ctx.fillRect(52, 24, 4, 12);
  }
  var acc = 0;
  var last = performance.now();
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1e3);
    last = now;
    if (G.running && G.world) {
      if (!G.paused && !G.world.over) {
        acc += dt * G.speed;
        let steps = 0;
        while (acc >= DT && steps < 12) {
          G.world.tick();
          acc -= DT;
          steps++;
        }
        if (steps >= 12) acc = 0;
      }
      G.renderer.consumeEvents(G.world);
      G.renderer.draw(G.world, acc / DT, 0, dt);
      drawMinimap($("minimap"), G.world, 0, G.renderer.camera, G.spectate);
      hudT -= dt;
      if (hudT <= 0) {
        hudT = 0.15;
        updateHUD();
      }
      if (G.world.over) showEnd();
    }
    requestAnimationFrame(frame);
  }
  wire();
  requestAnimationFrame(frame);
  window.__game = {
    get world() {
      return G.world;
    },
    get llm() {
      return G.llm;
    },
    G,
    sendInstruction,
    confirmPending,
    startGame,
    applyActions,
    tr: (k) => tr(G.lang, k)
  };
})();
//# sourceMappingURL=bundle.js.map
