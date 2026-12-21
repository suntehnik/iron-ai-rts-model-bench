import { MAP_HEIGHT, MAP_WIDTH } from './map.ts';
import type { MapGrid } from './types.ts';

function idx(x: number, y: number): number {
  return y * MAP_WIDTH + x;
}

function inBounds(x: number, y: number): boolean {
  return x >= 0 && x < MAP_WIDTH && y >= 0 && y < MAP_HEIGHT;
}

export function getTerrainAt(map: MapGrid, x: number, y: number) {
  const gx = Math.max(0, Math.min(MAP_WIDTH - 1, Math.floor(x)));
  const gy = Math.max(0, Math.min(MAP_HEIGHT - 1, Math.floor(y)));
  return map.terrain[idx(gx, gy)];
}

export function isCellWalkable(map: MapGrid, gx: number, gy: number, minClearance = 1): boolean {
  if (!inBounds(gx, gy)) return false;
  const i = idx(gx, gy);
  const t = map.terrain[i];
  if (t === 'forest' || t === 'rock') return false;
  return map.clearance[i] >= minClearance;
}

export function isDirectPathClear(
  map: MapGrid,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minClearance = 1
): boolean {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  if (dist < 0.5) return true;
  const steps = Math.ceil(dist * 2);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const gx = Math.floor(x0 + (x1 - x0) * t);
    const gy = Math.floor(y0 + (y1 - y0) * t);
    if (!isCellWalkable(map, gx, gy, minClearance)) return false;
    if (map.terrain[idx(gx, gy)] === 'swamp') return false;
  }
  return true;
}

export function findNearestWalkable(
  map: MapGrid,
  tx: number,
  ty: number,
  minClearance = 1
): { x: number; y: number } {
  const gx = Math.max(1, Math.min(MAP_WIDTH - 2, Math.floor(tx)));
  const gy = Math.max(1, Math.min(MAP_HEIGHT - 2, Math.floor(ty)));
  if (isCellWalkable(map, gx, gy, minClearance)) return { x: gx, y: gy };
  for (let r = 1; r <= 10; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const nx = gx + dx;
        const ny = gy + dy;
        if (isCellWalkable(map, nx, ny, minClearance)) {
          return { x: nx, y: ny };
        }
      }
    }
  }
  if (minClearance > 1) return findNearestWalkable(map, tx, ty, 1);
  return { x: gx, y: gy };
}

const DIRS_8 = [
  [1, 0, 1.0],
  [-1, 0, 1.0],
  [0, 1, 1.0],
  [0, -1, 1.0],
  [1, 1, 1.4142],
  [1, -1, 1.4142],
  [-1, 1, 1.4142],
  [-1, -1, 1.4142],
] as const;

export function findPathAStar(
  map: MapGrid,
  startX: number,
  startY: number,
  goalX: number,
  goalY: number,
  minClearance = 1,
  swampMult = 0.5
): Array<{ x: number; y: number }> {
  const start = findNearestWalkable(map, startX, startY, minClearance);
  const goal = findNearestWalkable(map, goalX, goalY, minClearance);
  const sIdx = idx(start.x, start.y);
  const gIdx = idx(goal.x, goal.y);
  if (sIdx === gIdx) return [{ x: goalX, y: goalY }];

  const total = MAP_WIDTH * MAP_HEIGHT;
  const gScore = new Float32Array(total).fill(1e9);
  const parent = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);

  // Min-heap of cell indices ordered by fScore
  const heapNodes: number[] = [];
  const heapF: number[] = [];

  const pushHeap = (node: number, f: number) => {
    heapNodes.push(node);
    heapF.push(f);
    let i = heapNodes.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= heapF[i]) break;
      [heapNodes[p], heapNodes[i]] = [heapNodes[i], heapNodes[p]];
      [heapF[p], heapF[i]] = [heapF[i], heapF[p]];
      i = p;
    }
  };

  const popHeap = (): number => {
    const top = heapNodes[0];
    const lastN = heapNodes.pop()!;
    const lastF = heapF.pop()!;
    if (heapNodes.length > 0) {
      heapNodes[0] = lastN;
      heapF[0] = lastF;
      let i = 0;
      const n = heapNodes.length;
      while (true) {
        let smallest = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < n && heapF[l] < heapF[smallest]) smallest = l;
        if (r < n && heapF[r] < heapF[smallest]) smallest = r;
        if (smallest === i) break;
        [heapNodes[i], heapNodes[smallest]] = [heapNodes[smallest], heapNodes[i]];
        [heapF[i], heapF[smallest]] = [heapF[smallest], heapF[i]];
        i = smallest;
      }
    }
    return top;
  };

  gScore[sIdx] = 0;
  pushHeap(sIdx, Math.hypot(goal.x - start.x, goal.y - start.y));

  let bestIdx = sIdx;
  let bestHeuristic = Math.hypot(goal.x - start.x, goal.y - start.y);
  let expansions = 0;
  const swampPenalty = 1 / Math.max(0.25, swampMult);

  while (heapNodes.length > 0 && expansions < 4500) {
    const cur = popHeap();
    if (closed[cur]) continue;
    closed[cur] = 1;
    expansions++;

    if (cur === gIdx) {
      bestIdx = cur;
      break;
    }

    const cx = cur % MAP_WIDTH;
    const cy = Math.floor(cur / MAP_WIDTH);
    const hCur = Math.hypot(goal.x - cx, goal.y - cy);
    if (hCur < bestHeuristic) {
      bestHeuristic = hCur;
      bestIdx = cur;
    }

    for (const [dx, dy, baseLen] of DIRS_8) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!isCellWalkable(map, nx, ny, minClearance)) continue;
      if (dx !== 0 && dy !== 0) {
        if (!isCellWalkable(map, cx + dx, cy, minClearance)) continue;
        if (!isCellWalkable(map, cx, cy + dy, minClearance)) continue;
      }
      const ni = idx(nx, ny);
      if (closed[ni]) continue;

      const terrainCost = map.terrain[ni] === 'swamp' ? swampPenalty : 1.0;
      const tentativeG = gScore[cur] + baseLen * terrainCost;
      if (tentativeG < gScore[ni]) {
        gScore[ni] = tentativeG;
        parent[ni] = cur;
        const h = Math.hypot(goal.x - nx, goal.y - ny);
        pushHeap(ni, tentativeG + h * 1.05);
      }
    }
  }

  // Reconstruct & thin waypoints
  const raw: Array<{ x: number; y: number }> = [];
  let trace = bestIdx;
  while (trace !== -1 && trace !== sIdx) {
    const tx = (trace % MAP_WIDTH) + 0.5;
    const ty = Math.floor(trace / MAP_WIDTH) + 0.5;
    raw.push({ x: tx, y: ty });
    trace = parent[trace];
  }
  raw.reverse();
  if (bestIdx === gIdx && raw.length > 0) {
    raw[raw.length - 1] = { x: goalX, y: goalY };
  }

  // String-pull every few waypoints when direct line is clear
  if (raw.length <= 2) return raw;
  const smoothed: Array<{ x: number; y: number }> = [];
  let anchorX = startX;
  let anchorY = startY;
  let i = 0;
  while (i < raw.length) {
    let furthest = i;
    for (let j = Math.min(raw.length - 1, i + 6); j > i; j--) {
      if (isDirectPathClear(map, anchorX, anchorY, raw[j].x, raw[j].y, minClearance)) {
        furthest = j;
        break;
      }
    }
    smoothed.push(raw[furthest]);
    anchorX = raw[furthest].x;
    anchorY = raw[furthest].y;
    i = furthest + 1;
  }
  return smoothed;
}

export interface FlowField {
  dirX: Float32Array;
  dirY: Float32Array;
}

export class FlowFieldCache {
  private cache = new Map<string, FlowField>();

  clear(): void {
    this.cache.clear();
  }

  getFlowVector(
    map: MapGrid,
    goalX: number,
    goalY: number,
    minClearance: number,
    swampMult: number,
    posX: number,
    posY: number
  ): { x: number; y: number } | null {
    const g = findNearestWalkable(map, goalX, goalY, minClearance);
    const key = `${g.x}_${g.y}_${minClearance}_${Math.round(swampMult * 10)}`;
    let field = this.cache.get(key);
    if (!field) {
      if (this.cache.size > 32) this.cache.clear();
      field = this.buildField(map, g.x, g.y, minClearance, swampMult);
      this.cache.set(key, field);
    }
    const cx = Math.max(0, Math.min(MAP_WIDTH - 1, Math.floor(posX)));
    const cy = Math.max(0, Math.min(MAP_HEIGHT - 1, Math.floor(posY)));
    const i = idx(cx, cy);
    const dx = field.dirX[i];
    const dy = field.dirY[i];
    if (dx === 0 && dy === 0) return null;
    return { x: dx, y: dy };
  }

  private buildField(
    map: MapGrid,
    gx: number,
    gy: number,
    minClearance: number,
    swampMult: number
  ): FlowField {
    const total = MAP_WIDTH * MAP_HEIGHT;
    const cost = new Float32Array(total).fill(1e9);
    const dirX = new Float32Array(total);
    const dirY = new Float32Array(total);
    const swampPenalty = 1 / Math.max(0.25, swampMult);

    const gIdx = idx(gx, gy);
    cost[gIdx] = 0;

    // Simple bucketed queue / priority queue
    const heapNodes: number[] = [gIdx];
    const heapC: number[] = [0];

    const push = (n: number, c: number) => {
      heapNodes.push(n);
      heapC.push(c);
      let i = heapNodes.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapC[p] <= heapC[i]) break;
        [heapNodes[p], heapNodes[i]] = [heapNodes[i], heapNodes[p]];
        [heapC[p], heapC[i]] = [heapC[i], heapC[p]];
        i = p;
      }
    };
    const pop = (): number => {
      const top = heapNodes[0];
      const ln = heapNodes.pop()!;
      const lc = heapC.pop()!;
      if (heapNodes.length > 0) {
        heapNodes[0] = ln;
        heapC[0] = lc;
        let i = 0;
        const len = heapNodes.length;
        while (true) {
          let s = i;
          const l = i * 2 + 1;
          const r = l + 1;
          if (l < len && heapC[l] < heapC[s]) s = l;
          if (r < len && heapC[r] < heapC[s]) s = r;
          if (s === i) break;
          [heapNodes[i], heapNodes[s]] = [heapNodes[s], heapNodes[i]];
          [heapC[i], heapC[s]] = [heapC[s], heapC[i]];
          i = s;
        }
      }
      return top;
    };

    while (heapNodes.length > 0) {
      const cur = pop();
      const cVal = cost[cur];
      const cx = cur % MAP_WIDTH;
      const cy = Math.floor(cur / MAP_WIDTH);
      for (const [dx, dy, len] of DIRS_8) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!isCellWalkable(map, nx, ny, minClearance)) continue;
        const ni = idx(nx, ny);
        const step = len * (map.terrain[ni] === 'swamp' ? swampPenalty : 1.0);
        if (cVal + step < cost[ni]) {
          cost[ni] = cVal + step;
          push(ni, cost[ni]);
        }
      }
    }

    for (let y = 0; y < MAP_HEIGHT; y++) {
      for (let x = 0; x < MAP_WIDTH; x++) {
        const i = idx(x, y);
        if (cost[i] >= 1e8 || i === gIdx) continue;
        let bestC = cost[i];
        let bx = 0;
        let by = 0;
        for (const [dx, dy] of DIRS_8) {
          const nx = x + dx;
          const ny = y + dy;
          if (!inBounds(nx, ny)) continue;
          const ni = idx(nx, ny);
          if (cost[ni] < bestC) {
            bestC = cost[ni];
            bx = dx;
            by = dy;
          }
        }
        const mag = Math.hypot(bx, by);
        if (mag > 0) {
          dirX[i] = bx / mag;
          dirY[i] = by / mag;
        }
      }
    }

    return { dirX, dirY };
  }
}
