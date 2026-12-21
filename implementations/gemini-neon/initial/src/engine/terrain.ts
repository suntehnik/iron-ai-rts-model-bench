import type { BuildPad, LevelConfig, ResourceNode, TerrainType, Vec2 } from '../types/game.ts';
import { SeededRNG } from './rng.ts';

export const MAP_WIDTH = 100;
export const MAP_HEIGHT = 60;

export const PLAYER_HQ_POS: Vec2 = { x: 11, y: 30 };
export const ENEMY_HQ_POS: Vec2 = { x: 89, y: 30 };

export interface FlowField {
  goalX: number;
  goalY: number;
  clearance: number;
  dirX: Float32Array;
  dirY: Float32Array;
  dist: Float32Array;
}

export class TerrainMap {
  readonly width = MAP_WIDTH;
  readonly height = MAP_HEIGHT;
  readonly tiles: Uint8Array; // 0=plain, 1=forest, 2=rock, 3=swamp
  readonly clearance: Uint8Array; // distance to nearest impassable tile (forest/rock/border)
  readonly resourceNodes: ResourceNode[] = [];
  readonly buildPads: BuildPad[] = [];
  readonly flowFields = new Map<string, FlowField>();
  readonly mapDescriptionRu: string;
  readonly mapDescriptionEn: string;

  constructor(levelConfig: LevelConfig, seedOverride?: number) {
    this.tiles = new Uint8Array(this.width * this.height);
    this.clearance = new Uint8Array(this.width * this.height);
    const seed = seedOverride ?? levelConfig.seed;
    const rng = new SeededRNG(seed);

    this.generateTerrain(levelConfig, rng);
    this.placeResources(levelConfig, rng);
    this.placeBuildPads(levelConfig);
    this.clearBaseZones();
    this.ensureConnectivity();
    this.computeClearanceMap();

    const desc = this.buildMapSummaries(levelConfig);
    this.mapDescriptionRu = desc.ru;
    this.mapDescriptionEn = desc.en;
  }

  idx(x: number, y: number): number {
    return y * this.width + x;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  getTile(x: number, y: number): TerrainType {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return 'rock';
    const v = this.tiles[this.idx(ix, iy)];
    if (v === 1) return 'forest';
    if (v === 2) return 'rock';
    if (v === 3) return 'swamp';
    return 'plain';
  }

  setTile(x: number, y: number, type: TerrainType): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return;
    const v = type === 'plain' ? 0 : type === 'forest' ? 1 : type === 'rock' ? 2 : 3;
    this.tiles[this.idx(ix, iy)] = v;
  }

  isPassable(x: number, y: number, requiredClearance = 1): boolean {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return false;
    const v = this.tiles[this.idx(ix, iy)];
    if (v === 1 || v === 2) return false;
    return this.clearance[this.idx(ix, iy)] >= requiredClearance;
  }

  isTileImpassable(ix: number, iy: number): boolean {
    if (!this.inBounds(ix, iy)) return true;
    const v = this.tiles[this.idx(ix, iy)];
    return v === 1 || v === 2;
  }

  blocksVision(ix: number, iy: number): boolean {
    if (!this.inBounds(ix, iy)) return true;
    return this.tiles[this.idx(ix, iy)] === 1; // Only forest blocks LOS!
  }

  movementMultiplier(x: number, y: number, swampMult: number): number {
    return this.getTile(x, y) === 'swamp' ? swampMult : 1.0;
  }

  hasLineOfSight(x0: number, y0: number, x1: number, y1: number): boolean {
    let ix0 = Math.floor(x0);
    let iy0 = Math.floor(y0);
    const ix1 = Math.floor(x1);
    const iy1 = Math.floor(y1);

    const dx = Math.abs(ix1 - ix0);
    const dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;

    while (ix0 !== ix1 || iy0 !== iy1) {
      if (this.blocksVision(ix0, iy0)) return false;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        ix0 += sx;
      }
      if (e2 < dx) {
        err += dx;
        iy0 += sy;
      }
    }
    return true;
  }

  hasDirectPath(x0: number, y0: number, x1: number, y1: number, clearance = 1): boolean {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(2, Math.ceil(dist * 1.4));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      if (!this.isPassable(px, py, clearance)) return false;
      // Avoid walking straight through deep swamp if there is an easier path nearby
      if (this.getTile(px, py) === 'swamp' && dist > 14) return false;
    }
    return true;
  }

  private paintBlob(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    type: TerrainType,
    rng: SeededRNG,
    mirror = false,
  ): void {
    const minX = Math.max(1, Math.floor(cx - rx - 2));
    const maxX = Math.min(this.width - 2, Math.ceil(cx + rx + 2));
    const minY = Math.max(1, Math.floor(cy - ry - 2));
    const maxY = Math.min(this.height - 2, Math.ceil(cy + ry + 2));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const nx = (x - cx) / Math.max(1, rx);
        const ny = (y - cy) / Math.max(1, ry);
        const noise = (rng.next() - 0.5) * 0.35;
        if (nx * nx + ny * ny + noise <= 1.0) {
          this.setTile(x, y, type);
          if (mirror) {
            this.setTile(this.width - 1 - x, y, type);
          }
        }
      }
    }
  }

  private paintRect(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    type: TerrainType,
    mirror = false,
  ): void {
    for (let y = Math.max(1, Math.floor(y0)); y <= Math.min(this.height - 2, Math.floor(y1)); y++) {
      for (let x = Math.max(1, Math.floor(x0)); x <= Math.min(this.width - 2, Math.floor(x1)); x++) {
        this.setTile(x, y, type);
        if (mirror) {
          this.setTile(this.width - 1 - x, y, type);
        }
      }
    }
  }

  private carveCorridor(a: Vec2, b: Vec2, halfWidth = 3.5): void {
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(4, Math.ceil(dist * 1.5));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = a.x + (b.x - a.x) * t;
      const cy = a.y + (b.y - a.y) * t;
      for (let dy = -Math.ceil(halfWidth); dy <= Math.ceil(halfWidth); dy++) {
        for (let dx = -Math.ceil(halfWidth); dx <= Math.ceil(halfWidth); dx++) {
          if (dx * dx + dy * dy <= halfWidth * halfWidth) {
            const tx = Math.floor(cx + dx);
            const ty = Math.floor(cy + dy);
            if (this.inBounds(tx, ty) && this.isTileImpassable(tx, ty)) {
              this.setTile(tx, ty, 'plain');
            }
          }
        }
      }
    }
  }

  private generateTerrain(levelConfig: LevelConfig, rng: SeededRNG): void {
    const style = levelConfig.mapStyle;
    if (style === 'flat') {
      return; // Pure flat arena for Section 8 prototype & Test Stand
    }

    if (style === 'training_ground') {
      // Level 1: Pair of small groves near top & bottom edges
      this.paintBlob(36, 7, 7, 4.5, 'forest', rng, true);
      this.paintBlob(38, 53, 7, 4.5, 'forest', rng, true);
      return;
    }

    if (style === 'woodland') {
      // Level 2: Forest divides center into 3 corridors (north, center, south)
      this.paintBlob(50, 17, 7, 6, 'forest', rng, false);
      this.paintBlob(50, 43, 7, 6, 'forest', rng, false);
      this.paintBlob(33, 6, 5, 4, 'forest', rng, true);
      this.paintBlob(33, 54, 5, 4, 'forest', rng, true);
      return;
    }

    if (style === 'marshes') {
      // Level 3: Central swamp + flanking forests
      this.paintBlob(50, 30, 13, 10, 'swamp', rng, false);
      this.paintBlob(48, 12, 6, 5, 'forest', rng, true);
      this.paintBlob(48, 48, 6, 5, 'forest', rng, true);
      this.paintBlob(35, 29, 5, 6, 'swamp', rng, true);
      return;
    }

    if (style === 'thicket') {
      // Level 4: Dense forest with center crystal clearing
      this.paintBlob(36, 16, 7, 6, 'forest', rng, true);
      this.paintBlob(36, 44, 7, 6, 'forest', rng, true);
      this.paintBlob(50, 8, 9, 5, 'forest', rng, false);
      this.paintBlob(50, 52, 9, 5, 'forest', rng, false);
      this.paintBlob(43, 30, 4.5, 5, 'forest', rng, true);
      return;
    }

    if (style === 'gorge') {
      // Level 5: Rock ridges + enemy base behind forest wall with 1 central gate
      this.paintBlob(38, 20, 6, 3.5, 'rock', rng, false);
      this.paintBlob(38, 40, 6, 3.5, 'rock', rng, false);
      this.paintBlob(58, 18, 5.5, 4, 'rock', rng, false);
      this.paintBlob(58, 42, 5.5, 4, 'rock', rng, false);
      // Enemy forest wall with 1 gate at y=25..35
      this.paintRect(72, 2, 76, 23, 'forest', false);
      this.paintRect(72, 37, 76, 57, 'forest', false);
      this.paintBlob(49, 30, 6, 5, 'swamp', rng, false);
      return;
    }

    if (style === 'fortress') {
      // Level 6: Forest wall before enemy base + protective rocks for enemy artillery
      this.paintRect(70, 3, 74, 22, 'forest', false);
      this.paintRect(70, 38, 74, 56, 'forest', false);
      this.paintBlob(78, 22, 4, 3, 'rock', rng, false);
      this.paintBlob(78, 38, 4, 3, 'rock', rng, false);
      this.paintBlob(44, 15, 7, 5, 'forest', rng, false);
      this.paintBlob(44, 45, 7, 5, 'forest', rng, false);
      this.paintBlob(52, 30, 8, 6, 'swamp', rng, false);
      return;
    }

    if (style === 'last_stand') {
      // Level 7: Asymmetric map unfavorable to player (swamp in player approach, rocks/forest shielding enemy)
      this.paintBlob(30, 30, 10, 11, 'swamp', rng, false);
      this.paintBlob(34, 12, 7, 5, 'forest', rng, false);
      this.paintBlob(34, 48, 7, 5, 'forest', rng, false);
      this.paintBlob(54, 19, 6, 4.5, 'rock', rng, false);
      this.paintBlob(54, 41, 6, 4.5, 'rock', rng, false);
      this.paintRect(71, 3, 75, 22, 'forest', false);
      this.paintRect(71, 38, 75, 56, 'forest', false);
      this.paintBlob(62, 30, 4.5, 4.5, 'rock', rng, false);
      return;
    }

    // Endless procedural seeded map
    const featureCount = 6 + rng.int(0, 4);
    for (let i = 0; i < featureCount; i++) {
      const fx = rng.range(26, 74);
      const fy = rng.range(8, 52);
      const rx = rng.range(4, 8);
      const ry = rng.range(3.5, 7);
      const roll = rng.next();
      const kind: TerrainType = roll < 0.48 ? 'forest' : roll < 0.78 ? 'rock' : 'swamp';
      this.paintBlob(fx, fy, rx, ry, kind, rng, false);
    }
    this.paintRect(71, 4, 74, 22, 'forest', false);
    this.paintRect(71, 38, 74, 55, 'forest', false);
  }

  private placeResources(levelConfig: LevelConfig, rng: SeededRNG): void {
    const jitter = () => (levelConfig.mapStyle === 'flat' ? 0 : rng.range(-1.2, 1.2));

    // Safe player deposits (2)
    this.resourceNodes.push(
      {
        id: 'metal-p1',
        kind: 'metal',
        x: 13 + jitter(),
        y: 16 + jitter(),
        amount: 4200,
        maxAmount: 4200,
        zone: 'player_safe',
      },
      {
        id: 'metal-p2',
        kind: 'metal',
        x: 13 + jitter(),
        y: 44 + jitter(),
        amount: 4200,
        maxAmount: 4200,
        zone: 'player_safe',
      },
    );

    // Safe enemy deposits (2)
    this.resourceNodes.push(
      {
        id: 'metal-e1',
        kind: 'metal',
        x: 87 + jitter(),
        y: 16 + jitter(),
        amount: 4200,
        maxAmount: 4200,
        zone: 'enemy_safe',
      },
      {
        id: 'metal-e2',
        kind: 'metal',
        x: 87 + jitter(),
        y: 44 + jitter(),
        amount: 4200,
        maxAmount: 4200,
        zone: 'enemy_safe',
      },
    );

    // Contested mid-field metal deposits (north & south)
    const midXOffset = levelConfig.asymmetric ? 4 : 0;
    this.resourceNodes.push(
      {
        id: 'metal-mid-n',
        kind: 'metal',
        x: 50 + midXOffset,
        y: 10,
        amount: 5500,
        maxAmount: 5500,
        zone: 'north',
      },
      {
        id: 'metal-mid-s',
        kind: 'metal',
        x: 50 + midXOffset,
        y: 50,
        amount: 5500,
        maxAmount: 5500,
        zone: 'south',
      },
    );

    // Crystals (Section 11: Level 4+ only, 2 deposits in the center between contested metal)
    if (levelConfig.crystalsEnabled) {
      this.resourceNodes.push(
        {
          id: 'crystal-c1',
          kind: 'crystal',
          x: 50,
          y: 23,
          amount: 1600,
          maxAmount: 1600,
          zone: 'center',
        },
        {
          id: 'crystal-c2',
          kind: 'crystal',
          x: 50,
          y: 37,
          amount: 1600,
          maxAmount: 1600,
          zone: 'center',
        },
      );
    }

    // Clear forest/rock around deposits so workers can always harvest cleanly
    for (const node of this.resourceNodes) {
      this.clearDisk(node.x, node.y, 4.5, true);
    }
  }

  private placeBuildPads(levelConfig: LevelConfig): void {
    // 8 player base pads (index 0: power_plant, index 1: factory, rest free)
    const playerBaseCoords: Array<{ x: number; y: number; zone: BuildPad['zone'] }> = [
      { x: 7, y: 21, zone: 'base' }, // starter power plant
      { x: 20, y: 35, zone: 'base' }, // starter factory
      { x: 20, y: 24, zone: 'base' }, // base pad
      { x: 7, y: 39, zone: 'base' }, // base pad
      { x: 18, y: 15, zone: 'north' }, // base north
      { x: 18, y: 45, zone: 'south' }, // base south
      { x: 26, y: 29, zone: 'base' }, // front gate
      { x: 11, y: 22, zone: 'base' }, // inner pad
    ];

    playerBaseCoords.forEach((c, idx) => {
      this.buildPads.push({
        id: `pad-p-${idx}`,
        x: c.x,
        y: c.y,
        owner: 'player',
        zone: c.zone,
        occupiedByBuildingId: null,
      });
    });

    // 8 enemy base pads (mirrored)
    playerBaseCoords.forEach((c, idx) => {
      this.buildPads.push({
        id: `pad-e-${idx}`,
        x: this.width - c.x,
        y: c.y,
        owner: 'enemy',
        zone: c.zone,
        occupiedByBuildingId: null,
      });
    });

    // 4 Forward / contested pads near mid deposits & approaches
    const forwardCoords: Array<{ x: number; y: number; zone: BuildPad['zone'] }> = [
      { x: 37, y: 12, zone: 'north' },
      { x: 37, y: 48, zone: 'south' },
      { x: 40, y: 30, zone: 'forward' },
      { x: 63, y: 12, zone: 'north' },
      { x: 63, y: 48, zone: 'south' },
      { x: 60, y: 30, zone: 'forward' },
    ];
    forwardCoords.forEach((c, idx) => {
      this.buildPads.push({
        id: `pad-fwd-${idx}`,
        x: c.x,
        y: c.y,
        owner: 'neutral',
        zone: c.zone,
        occupiedByBuildingId: null,
      });
      // Keep pad clear of impassable obstacles
      this.clearDisk(c.x, c.y, 3.2, true);
    });

    // Level 6+ enemy artillery pad near HQ
    if (levelConfig.enemyHasArtilleryTurret) {
      this.clearDisk(82, 23, 3.2, true);
    }
  }

  private clearDisk(cx: number, cy: number, radius: number, onlyImpassable = false): void {
    const r2 = radius * radius;
    for (let y = Math.max(1, Math.floor(cy - radius)); y <= Math.min(this.height - 2, Math.ceil(cy + radius)); y++) {
      for (let x = Math.max(1, Math.floor(cx - radius)); x <= Math.min(this.width - 2, Math.ceil(cx + radius)); x++) {
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r2) {
          if (!onlyImpassable || this.isTileImpassable(x, y)) {
            this.setTile(x, y, 'plain');
          }
        }
      }
    }
  }

  private clearBaseZones(): void {
    // Keep both base areas clean for smooth harvesting & factory rally
    this.clearDisk(PLAYER_HQ_POS.x + 4, PLAYER_HQ_POS.y, 14, false);
    this.clearDisk(ENEMY_HQ_POS.x - 4, ENEMY_HQ_POS.y, 14, false);
  }

  private ensureConnectivity(): void {
    // Verify HQs are connected to each other and all resource nodes via >= 6 tile wide corridor.
    // Test using clearance >= 3 (which guarantees a corridor of width >= 6 tiles).
    this.computeClearanceMap();
    const targets: Vec2[] = [ENEMY_HQ_POS, ...this.resourceNodes.map((n) => ({ x: n.x, y: n.y }))];
    for (const target of targets) {
      if (!this.isReachableWithClearance(PLAYER_HQ_POS, target, 3)) {
        this.carveCorridor(PLAYER_HQ_POS, target, 3.5);
        this.computeClearanceMap();
      }
    }
    // Also ensure Enemy HQ connects to all deposits
    for (const node of this.resourceNodes) {
      const target = { x: node.x, y: node.y };
      if (!this.isReachableWithClearance(ENEMY_HQ_POS, target, 3)) {
        this.carveCorridor(ENEMY_HQ_POS, target, 3.5);
        this.computeClearanceMap();
      }
    }
  }

  private isReachableWithClearance(start: Vec2, goal: Vec2, minClearance: number): boolean {
    const sx = Math.floor(start.x);
    const sy = Math.floor(start.y);
    const gx = Math.floor(goal.x);
    const gy = Math.floor(goal.y);
    const visited = new Uint8Array(this.width * this.height);
    const queue = new Int32Array(this.width * this.height);
    let head = 0;
    let tail = 0;
    const sIdx = this.idx(sx, sy);
    visited[sIdx] = 1;
    queue[tail++] = sIdx;

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % this.width;
      const cy = (cur - cx) / this.width;
      if (Math.abs(cx - gx) <= 2 && Math.abs(cy - gy) <= 2) return true;
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.inBounds(nx, ny)) continue;
        const nIdx = this.idx(nx, ny);
        if (visited[nIdx]) continue;
        if (this.clearance[nIdx] < minClearance) continue;
        visited[nIdx] = 1;
        queue[tail++] = nIdx;
      }
    }
    return false;
  }

  computeClearanceMap(): void {
    const size = this.width * this.height;
    const dist = new Uint8Array(size);
    dist.fill(255);
    const queue = new Int32Array(size);
    let head = 0;
    let tail = 0;

    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const i = this.idx(x, y);
        const onBorder = x === 0 || y === 0 || x === this.width - 1 || y === this.height - 1;
        if (onBorder || this.isTileImpassable(x, y)) {
          dist[i] = 0;
          queue[tail++] = i;
        }
      }
    }

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % this.width;
      const cy = (cur - cx) / this.width;
      const nextD = Math.min(254, dist[cur] + 1);
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.inBounds(nx, ny)) continue;
        const nIdx = this.idx(nx, ny);
        if (dist[nIdx] > nextD) {
          dist[nIdx] = nextD;
          queue[tail++] = nIdx;
        }
      }
    }
    this.clearance.set(dist);
  }

  getOrBuildFlowField(goalX: number, goalY: number, clearance = 1): FlowField {
    const gx = Math.max(1, Math.min(this.width - 2, Math.round(goalX)));
    const gy = Math.max(1, Math.min(this.height - 2, Math.round(goalY)));
    const key = `${gx},${gy},${clearance}`;
    const cached = this.flowFields.get(key);
    if (cached) return cached;

    const size = this.width * this.height;
    const dist = new Float32Array(size);
    dist.fill(Infinity);
    const dirX = new Float32Array(size);
    const dirY = new Float32Array(size);

    // Dijkstra on 100x60 accounting for swamp cost
    const heapIdx: number[] = [];
    const heapCost: number[] = [];
    const push = (idx: number, cost: number) => {
      heapIdx.push(idx);
      heapCost.push(cost);
      let i = heapIdx.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapCost[p] <= heapCost[i]) break;
        [heapIdx[p], heapIdx[i]] = [heapIdx[i], heapIdx[p]];
        [heapCost[p], heapCost[i]] = [heapCost[i], heapCost[p]];
        i = p;
      }
    };
    const pop = (): number => {
      const top = heapIdx[0];
      const lastI = heapIdx.pop()!;
      const lastC = heapCost.pop()!;
      if (heapIdx.length > 0) {
        heapIdx[0] = lastI;
        heapCost[0] = lastC;
        let i = 0;
        const n = heapIdx.length;
        while (true) {
          let s = i;
          const l = 2 * i + 1;
          const r = 2 * i + 2;
          if (l < n && heapCost[l] < heapCost[s]) s = l;
          if (r < n && heapCost[r] < heapCost[s]) s = r;
          if (s === i) break;
          [heapIdx[i], heapIdx[s]] = [heapIdx[s], heapIdx[i]];
          [heapCost[i], heapCost[s]] = [heapCost[s], heapCost[i]];
          i = s;
        }
      }
      return top;
    };

    const gIdx = this.idx(gx, gy);
    dist[gIdx] = 0;
    push(gIdx, 0);

    const neighbors = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, 1.414],
      [-1, 1, 1.414],
      [1, -1, 1.414],
      [-1, -1, 1.414],
    ];

    while (heapIdx.length > 0) {
      const cur = pop();
      const cx = cur % this.width;
      const cy = (cur - cx) / this.width;
      const curCost = dist[cur];
      for (const [dx, dy, step] of neighbors) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.inBounds(nx, ny)) continue;
        const nIdx = this.idx(nx, ny);
        if (this.tiles[nIdx] === 1 || this.tiles[nIdx] === 2) continue;
        if (this.clearance[nIdx] < clearance && Math.hypot(nx - gx, ny - gy) > 3) continue;
        const swampFactor = this.tiles[nIdx] === 3 ? (clearance >= 2 ? 2.4 : 1.9) : 1.0;
        const nCost = curCost + step * swampFactor;
        if (nCost < dist[nIdx]) {
          dist[nIdx] = nCost;
          push(nIdx, nCost);
        }
      }
    }

    for (let y = 1; y < this.height - 1; y++) {
      for (let x = 1; x < this.width - 1; x++) {
        const i = this.idx(x, y);
        if (!Number.isFinite(dist[i])) continue;
        let bestX = 0;
        let bestY = 0;
        let bestVal = dist[i];
        for (const [dx, dy] of neighbors) {
          const ni = this.idx(x + dx, y + dy);
          if (dist[ni] < bestVal) {
            bestVal = dist[ni];
            bestX = dx;
            bestY = dy;
          }
        }
        const len = Math.hypot(bestX, bestY);
        if (len > 0.001) {
          dirX[i] = bestX / len;
          dirY[i] = bestY / len;
        }
      }
    }

    const field: FlowField = { goalX: gx, goalY: gy, clearance, dirX, dirY, dist };
    this.flowFields.set(key, field);
    return field;
  }

  sampleFlowDirection(x: number, y: number, goalX: number, goalY: number, clearance = 1): Vec2 {
    const field = this.getOrBuildFlowField(goalX, goalY, clearance);
    const ix = Math.max(0, Math.min(this.width - 1, Math.floor(x)));
    const iy = Math.max(0, Math.min(this.height - 1, Math.floor(y)));
    const i = this.idx(ix, iy);
    const dx = field.dirX[i];
    const dy = field.dirY[i];
    if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
      return { x: dx, y: dy };
    }
    const vx = goalX - x;
    const vy = goalY - y;
    const len = Math.hypot(vx, vy) || 1;
    return { x: vx / len, y: vy / len };
  }

  findPathAStar(start: Vec2, goal: Vec2, clearance = 1): Vec2[] {
    if (this.hasDirectPath(start.x, start.y, goal.x, goal.y, clearance)) {
      return [{ x: goal.x, y: goal.y }];
    }

    const sx = Math.max(1, Math.min(this.width - 2, Math.floor(start.x)));
    const sy = Math.max(1, Math.min(this.height - 2, Math.floor(start.y)));
    let gx = Math.max(1, Math.min(this.width - 2, Math.floor(goal.x)));
    let gy = Math.max(1, Math.min(this.height - 2, Math.floor(goal.y)));

    // Snap goal to nearest passable cell if needed
    if (this.isTileImpassable(gx, gy)) {
      outer: for (let r = 1; r <= 5; r++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (this.inBounds(gx + dx, gy + dy) && !this.isTileImpassable(gx + dx, gy + dy)) {
              gx += dx;
              gy += dy;
              break outer;
            }
          }
        }
      }
    }

    const size = this.width * this.height;
    const gScore = new Float32Array(size);
    gScore.fill(Infinity);
    const cameFrom = new Int32Array(size);
    cameFrom.fill(-1);
    const closed = new Uint8Array(size);

    const sIdx = this.idx(sx, sy);
    const gIdx = this.idx(gx, gy);
    gScore[sIdx] = 0;

    const heapIdx: number[] = [sIdx];
    const heapF: number[] = [Math.hypot(gx - sx, gy - sy)];
    const push = (idx: number, f: number) => {
      heapIdx.push(idx);
      heapF.push(f);
      let i = heapIdx.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= heapF[i]) break;
        [heapIdx[p], heapIdx[i]] = [heapIdx[i], heapIdx[p]];
        [heapF[p], heapF[i]] = [heapF[i], heapF[p]];
        i = p;
      }
    };
    const pop = (): number => {
      const top = heapIdx[0];
      const li = heapIdx.pop()!;
      const lf = heapF.pop()!;
      if (heapIdx.length > 0) {
        heapIdx[0] = li;
        heapF[0] = lf;
        let i = 0;
        const n = heapIdx.length;
        while (true) {
          let s = i;
          const l = 2 * i + 1;
          const r = 2 * i + 2;
          if (l < n && heapF[l] < heapF[s]) s = l;
          if (r < n && heapF[r] < heapF[s]) s = r;
          if (s === i) break;
          [heapIdx[i], heapIdx[s]] = [heapIdx[s], heapIdx[i]];
          [heapF[i], heapF[s]] = [heapF[s], heapF[i]];
          i = s;
        }
      }
      return top;
    };

    const dirs = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, 1.414],
      [-1, 1, 1.414],
      [1, -1, 1.414],
      [-1, -1, 1.414],
    ];

    let iterations = 0;
    let found = false;
    while (heapIdx.length > 0 && iterations < 3000) {
      iterations++;
      const cur = pop();
      if (cur === gIdx) {
        found = true;
        break;
      }
      if (closed[cur]) continue;
      closed[cur] = 1;
      const cx = cur % this.width;
      const cy = (cur - cx) / this.width;

      for (const [dx, dy, step] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.inBounds(nx, ny)) continue;
        const nIdx = this.idx(nx, ny);
        if (closed[nIdx]) continue;
        if (this.tiles[nIdx] === 1 || this.tiles[nIdx] === 2) continue;
        if (this.clearance[nIdx] < clearance && nIdx !== gIdx && Math.hypot(nx - gx, ny - gy) > 2.5) {
          continue;
        }
        const swampPenalty = this.tiles[nIdx] === 3 ? (clearance >= 2 ? 2.4 : 1.9) : 1.0;
        const tentG = gScore[cur] + step * swampPenalty;
        if (tentG < gScore[nIdx]) {
          cameFrom[nIdx] = cur;
          gScore[nIdx] = tentG;
          push(nIdx, tentG + Math.hypot(gx - nx, gy - ny));
        }
      }
    }

    if (!found) {
      return [{ x: goal.x, y: goal.y }];
    }

    const raw: Vec2[] = [];
    let cur = gIdx;
    while (cur !== -1 && cur !== sIdx) {
      const cx = cur % this.width;
      const cy = (cur - cx) / this.width;
      raw.push({ x: cx + 0.5, y: cy + 0.5 });
      cur = cameFrom[cur];
    }
    raw.reverse();

    // Downsample waypoints every 2-3 steps for smooth steering
    const simplified: Vec2[] = [];
    for (let i = 0; i < raw.length; i += 3) {
      simplified.push(raw[i]);
    }
    simplified.push({ x: goal.x, y: goal.y });
    return simplified;
  }

  private buildMapSummaries(levelConfig: LevelConfig): { ru: string; en: string } {
    let forest = 0;
    let rock = 0;
    let swamp = 0;
    for (let i = 0; i < this.tiles.length; i++) {
      if (this.tiles[i] === 1) forest++;
      else if (this.tiles[i] === 2) rock++;
      else if (this.tiles[i] === 3) swamp++;
    }
    const partsRu: string[] = [];
    const partsEn: string[] = [];
    if (forest > 40) {
      partsRu.push('лес (перекрывает обзор/прямой огонь)');
      partsEn.push('forest (blocks LOS/direct fire)');
    }
    if (rock > 20) {
      partsRu.push('скалы (непроходимы, обзор открыт)');
      partsEn.push('rocks (impassable, open LOS)');
    }
    if (swamp > 30) {
      partsRu.push('топь (замедление ×0.5/×0.4)');
      partsEn.push('swamp (slows ×0.5/×0.4)');
    }
    if (partsRu.length === 0) {
      partsRu.push('ровная открытая арена');
      partsEn.push('flat open arena');
    }
    if (levelConfig.crystalsEnabled) {
      partsRu.push('кристаллы в центре');
      partsEn.push('crystals in center');
    }
    return {
      ru: `Карта 100×60 (ур.${levelConfig.level}): ${partsRu.join(', ')}.`,
      en: `Map 100x60 (lv.${levelConfig.level}): ${partsEn.join(', ')}.`,
    };
  }
}
