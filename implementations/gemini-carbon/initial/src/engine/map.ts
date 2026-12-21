import type {
  BuildingPad,
  CampaignLevelConfig,
  Lang,
  MapGrid,
  ResourceNode,
  TerrainType,
} from './types.ts';

export const MAP_WIDTH = 100;
export const MAP_HEIGHT = 60;

export function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface GeneratedMapData {
  grid: MapGrid;
  playerHqPos: { x: number; y: number };
  enemyHqPos: { x: number; y: number };
  pads: BuildingPad[];
  resources: ResourceNode[];
}

function idx(x: number, y: number): number {
  return y * MAP_WIDTH + x;
}

function inBounds(x: number, y: number): boolean {
  return x >= 0 && x < MAP_WIDTH && y >= 0 && y < MAP_HEIGHT;
}

function paintBlob(
  terrain: TerrainType[],
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  kind: TerrainType,
  mirror: boolean
): void {
  const minX = Math.max(1, Math.floor(cx - rx - 1));
  const maxX = Math.min(MAP_WIDTH - 2, Math.ceil(cx + rx + 1));
  const minY = Math.max(1, Math.floor(cy - ry - 1));
  const maxY = Math.min(MAP_HEIGHT - 2, Math.ceil(cy + ry + 1));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = (x - cx) / Math.max(0.5, rx);
      const dy = (y - cy) / Math.max(0.5, ry);
      if (dx * dx + dy * dy <= 1.0) {
        terrain[idx(x, y)] = kind;
        if (mirror) {
          const mx = MAP_WIDTH - 1 - x;
          const my = MAP_HEIGHT - 1 - y;
          if (inBounds(mx, my)) {
            terrain[idx(mx, my)] = kind;
          }
        }
      }
    }
  }
}

function clearDisk(terrain: TerrainType[], cx: number, cy: number, radius: number): void {
  const r2 = radius * radius;
  for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(MAP_HEIGHT - 1, Math.ceil(cy + radius)); y++) {
    for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(MAP_WIDTH - 1, Math.ceil(cx + radius)); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        terrain[idx(x, y)] = 'open';
      }
    }
  }
}

function carveCorridor(
  terrain: TerrainType[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  halfWidth = 3.4
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.5));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    const r2 = halfWidth * halfWidth;
    for (let yy = Math.max(1, Math.floor(y - halfWidth)); yy <= Math.min(MAP_HEIGHT - 2, Math.ceil(y + halfWidth)); yy++) {
      for (let xx = Math.max(1, Math.floor(x - halfWidth)); xx <= Math.min(MAP_WIDTH - 2, Math.ceil(x + halfWidth)); xx++) {
        const dx = xx - x;
        const dy = yy - y;
        if (dx * dx + dy * dy <= r2) {
          const cur = terrain[idx(xx, yy)];
          if (cur === 'forest' || cur === 'rock') {
            terrain[idx(xx, yy)] = 'open';
          }
        }
      }
    }
  }
}

export function computeClearanceGrid(terrain: TerrainType[]): Uint8Array {
  const dist = new Uint16Array(MAP_WIDTH * MAP_HEIGHT);
  const INF = 9999;
  const queue: number[] = [];

  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const i = idx(x, y);
      const t = terrain[i];
      const isObstacle = t === 'forest' || t === 'rock';
      const isBorder = x === 0 || y === 0 || x === MAP_WIDTH - 1 || y === MAP_HEIGHT - 1;
      if (isObstacle) {
        dist[i] = 0;
        queue.push(i);
      } else if (isBorder) {
        dist[i] = 1;
        queue.push(i);
      } else {
        dist[i] = INF;
      }
    }
  }

  let head = 0;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  while (head < queue.length) {
    const cur = queue[head++];
    const cx = cur % MAP_WIDTH;
    const cy = Math.floor(cur / MAP_WIDTH);
    const nextD = dist[cur] + 1;
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inBounds(nx, ny)) continue;
      const ni = idx(nx, ny);
      if (dist[ni] > nextD) {
        dist[ni] = nextD;
        queue.push(ni);
      }
    }
  }

  const out = new Uint8Array(MAP_WIDTH * MAP_HEIGHT);
  for (let i = 0; i < dist.length; i++) {
    out[i] = Math.min(255, dist[i]);
  }
  return out;
}

function isConnectedWithWidth(
  clearance: Uint8Array,
  start: { x: number; y: number },
  goal: { x: number; y: number },
  minClearance = 3
): boolean {
  const sx = Math.round(start.x);
  const sy = Math.round(start.y);
  const gx = Math.round(goal.x);
  const gy = Math.round(goal.y);
  if (!inBounds(sx, sy) || !inBounds(gx, gy)) return false;

  const visited = new Uint8Array(MAP_WIDTH * MAP_HEIGHT);
  const q: number[] = [idx(sx, sy)];
  visited[idx(sx, sy)] = 1;
  let head = 0;

  while (head < q.length) {
    const cur = q[head++];
    const cx = cur % MAP_WIDTH;
    const cy = Math.floor(cur / MAP_WIDTH);
    if (Math.abs(cx - gx) <= 2 && Math.abs(cy - gy) <= 2) {
      return true;
    }
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inBounds(nx, ny)) continue;
      const ni = idx(nx, ny);
      if (visited[ni]) continue;
      if (clearance[ni] >= minClearance) {
        visited[ni] = 1;
        q.push(ni);
      }
    }
  }
  return false;
}

function describeMap(style: CampaignLevelConfig['mapStyle']): Record<Lang, string> {
  switch (style) {
    case 'flat_arena':
      return {
        ru: 'Ровная пустынная арена 100×60 без препятствий, прямой фронт.',
        en: 'Flat desert arena 100×60 without obstacles, open frontline.',
        it: 'Arena desertica piatta 100×60 senza ostacoli, fronte aperto.',
      };
    case 'edge_groves':
      return {
        ru: 'Открытый центр и лесные рощи по краям карты.',
        en: 'Open center with forest groves along map edges.',
        it: 'Centro aperto con boschetti lungo i bordi della mappa.',
      };
    case 'three_corridors':
      return {
        ru: 'Лес делит центр на три прохода: северный, центральный и южный.',
        en: 'Forest splits center into three corridors: north, center, south.',
        it: 'La foresta divide il centro in tre corridoi: nord, centro, sud.',
      };
    case 'central_swamp':
      return {
        ru: 'Топь в центре (замедление ×0.5/×0.4) и лесные фланги.',
        en: 'Central marsh (×0.5/×0.4 slowdown) flanked by forest.',
        it: 'Palude centrale (rallentamento ×0.5/×0.4) e fianchi boscosi.',
      };
    case 'dense_forest_crystals':
      return {
        ru: 'Густой лес, два месторождения кристаллов в центре карты.',
        en: 'Dense forest with two crystal deposits in the center.',
        it: 'Foresta fitta con due giacimenti di cristalli al centro.',
      };
    case 'rock_gorge_gate':
      return {
        ru: 'Каменные гряды в центре, база врага за лесной стеной с воротами.',
        en: 'Central rock ridges; enemy base behind forest wall with single gate.',
        it: 'Creste rocciose al centro; base nemica dietro muro boscoso con varco.',
      };
    case 'fortress_wall':
      return {
        ru: 'Укреплённая лесная стена и скалы перед базой врага с арт-турелью.',
        en: 'Fortified forest wall and rocks before enemy base with artillery.',
        it: 'Muro di foresta fortificato e rocce davanti alla base nemica.',
      };
    case 'asymmetric_ridge':
      return {
        ru: 'Асимметричные скальные гряды и топь, выгодные высоты у противника.',
        en: 'Asymmetric rock ridges and marsh favoring enemy approaches.',
        it: 'Creste rocciose asimmetriche e palude favorevoli al nemico.',
      };
    default:
      return {
        ru: 'Процедурный рубеж: лес, скалы, топь и центральные кристаллы.',
        en: 'Procedural frontier: forest, rocks, marsh, and central crystals.',
        it: 'Frontiera procedurale: foresta, rocce, palude e cristalli centrali.',
      };
  }
}

export function generateMap(config: CampaignLevelConfig): GeneratedMapData {
  const rng = createRng(config.seed);
  const terrain: TerrainType[] = new Array(MAP_WIDTH * MAP_HEIGHT).fill('open');

  const playerHqPos = { x: 13, y: 46 };
  const enemyHqPos = { x: 87, y: 14 };
  const mirror = !config.asymmetricFavorEnemy;

  if (config.mapStyle === 'edge_groves') {
    paintBlob(terrain, 28, 8, 9, 5, 'forest', true);
    paintBlob(terrain, 52, 6, 8, 4, 'forest', true);
  } else if (config.mapStyle === 'three_corridors') {
    paintBlob(terrain, 50, 20, 7, 6.5, 'forest', false);
    paintBlob(terrain, 50, 40, 7, 6.5, 'forest', false);
    paintBlob(terrain, 34, 18, 4.5, 4, 'forest', true);
  } else if (config.mapStyle === 'central_swamp') {
    paintBlob(terrain, 50, 30, 14, 9, 'swamp', false);
    paintBlob(terrain, 36, 17, 6, 4.5, 'forest', true);
    paintBlob(terrain, 64, 17, 5.5, 4, 'forest', true);
  } else if (config.mapStyle === 'dense_forest_crystals') {
    paintBlob(terrain, 44, 18, 8, 6, 'forest', true);
    paintBlob(terrain, 34, 34, 6, 5.5, 'forest', true);
    paintBlob(terrain, 25, 14, 7, 5, 'forest', true);
    paintBlob(terrain, 50, 30, 6, 4, 'swamp', false);
  } else if (config.mapStyle === 'rock_gorge_gate') {
    paintBlob(terrain, 46, 23, 6, 3.5, 'rock', true);
    paintBlob(terrain, 40, 38, 5.5, 3.5, 'rock', true);
    // Forest wall shielding enemy base with one central gate
    for (let y = 3; y <= 34; y++) {
      for (let x = 70; x <= 74; x++) {
        if (inBounds(x, y)) terrain[idx(x, y)] = 'forest';
      }
    }
    carveCorridor(terrain, 66, 22, 78, 20, 4.0);
  } else if (config.mapStyle === 'fortress_wall') {
    for (let y = 2; y <= 36; y++) {
      for (let x = 69; x <= 73; x++) {
        if (inBounds(x, y)) terrain[idx(x, y)] = 'forest';
      }
    }
    paintBlob(terrain, 66, 14, 3.5, 4.5, 'rock', false);
    paintBlob(terrain, 50, 30, 8, 5, 'swamp', false);
    paintBlob(terrain, 36, 20, 6, 4.5, 'forest', false);
    carveCorridor(terrain, 64, 26, 78, 22, 3.8);
    carveCorridor(terrain, 64, 8, 78, 10, 3.5);
  } else if (config.mapStyle === 'asymmetric_ridge') {
    // Unfavorable swamp on player's direct approach, protective rocks for enemy
    paintBlob(terrain, 36, 38, 10, 7, 'swamp', false);
    paintBlob(terrain, 64, 20, 5.5, 4, 'rock', false);
    paintBlob(terrain, 72, 28, 6, 4, 'forest', false);
    paintBlob(terrain, 48, 16, 7, 5, 'forest', false);
    paintBlob(terrain, 54, 44, 7, 5, 'forest', false);
  } else if (config.mapStyle === 'endless_procedural') {
    const blobs = 5 + (config.level % 4);
    for (let i = 0; i < blobs; i++) {
      const bx = 24 + rng() * 52;
      const by = 8 + rng() * 44;
      const roll = rng();
      const kind: TerrainType = roll < 0.5 ? 'forest' : roll < 0.78 ? 'rock' : 'swamp';
      paintBlob(terrain, bx, by, 4 + rng() * 4.5, 3.5 + rng() * 4, kind, mirror);
    }
  }

  // Resource deposits
  const resources: ResourceNode[] = [
    // Safe player base metal deposits
    { id: 'res_p_safe1', kind: 'metal', x: 8, y: 53, amount: 4500, maxAmount: 4500 },
    { id: 'res_p_safe2', kind: 'metal', x: 23, y: 53, amount: 4200, maxAmount: 4200 },
    // Safe enemy base metal deposits
    { id: 'res_e_safe1', kind: 'metal', x: 92, y: 7, amount: 4500, maxAmount: 4500 },
    { id: 'res_e_safe2', kind: 'metal', x: 77, y: 7, amount: 4200, maxAmount: 4200 },
    // Contested mid-map metal deposits (north & south)
    { id: 'res_mid_north', kind: 'metal', x: 38, y: 16, amount: 5200, maxAmount: 5200 },
    { id: 'res_mid_south', kind: 'metal', x: 62, y: 44, amount: 5200, maxAmount: 5200 },
  ];

  if (config.crystalsEnabled) {
    resources.push(
      { id: 'res_crys_1', kind: 'crystal', x: 46, y: 26, amount: 1800, maxAmount: 1800 },
      { id: 'res_crys_2', kind: 'crystal', x: 54, y: 34, amount: 1800, maxAmount: 1800 }
    );
  }

  // Building pads: 8 on player base, 4 forward/flank; mirrored for enemy
  const pads: BuildingPad[] = [
    // Player base pads (8)
    { id: 'pad_p_base_1', factionHint: 'player', zone: 'base', x: 8, y: 41, occupiedById: null },
    { id: 'pad_p_base_2', factionHint: 'player', zone: 'base', x: 20, y: 46, occupiedById: null },
    { id: 'pad_p_base_3', factionHint: 'player', zone: 'base', x: 16, y: 39, occupiedById: null },
    { id: 'pad_p_base_4', factionHint: 'player', zone: 'base', x: 24, y: 41, occupiedById: null },
    { id: 'pad_p_base_5', factionHint: 'player', zone: 'base', x: 11, y: 35, occupiedById: null },
    { id: 'pad_p_base_6', factionHint: 'player', zone: 'base', x: 27, y: 48, occupiedById: null },
    { id: 'pad_p_base_7', factionHint: 'player', zone: 'base', x: 20, y: 34, occupiedById: null },
    { id: 'pad_p_base_8', factionHint: 'player', zone: 'base', x: 29, y: 37, occupiedById: null },
    // Player forward / north / south pads (4)
    { id: 'pad_p_fwd_1', factionHint: 'player', zone: 'forward', x: 36, y: 36, occupiedById: null },
    { id: 'pad_p_fwd_2', factionHint: 'player', zone: 'forward', x: 42, y: 43, occupiedById: null },
    { id: 'pad_p_north_1', factionHint: 'player', zone: 'north', x: 32, y: 21, occupiedById: null },
    { id: 'pad_p_south_1', factionHint: 'player', zone: 'south', x: 54, y: 47, occupiedById: null },

    // Enemy base pads (8)
    { id: 'pad_e_base_1', factionHint: 'enemy', zone: 'base', x: 92, y: 19, occupiedById: null },
    { id: 'pad_e_base_2', factionHint: 'enemy', zone: 'base', x: 80, y: 14, occupiedById: null },
    { id: 'pad_e_base_3', factionHint: 'enemy', zone: 'base', x: 84, y: 21, occupiedById: null },
    { id: 'pad_e_base_4', factionHint: 'enemy', zone: 'base', x: 76, y: 19, occupiedById: null },
    { id: 'pad_e_base_5', factionHint: 'enemy', zone: 'base', x: 89, y: 25, occupiedById: null },
    { id: 'pad_e_base_6', factionHint: 'enemy', zone: 'base', x: 73, y: 12, occupiedById: null },
    { id: 'pad_e_base_7', factionHint: 'enemy', zone: 'base', x: 80, y: 26, occupiedById: null },
    { id: 'pad_e_base_8', factionHint: 'enemy', zone: 'base', x: 71, y: 23, occupiedById: null },
    // Enemy forward pads (4)
    { id: 'pad_e_fwd_1', factionHint: 'enemy', zone: 'forward', x: 64, y: 24, occupiedById: null },
    { id: 'pad_e_fwd_2', factionHint: 'enemy', zone: 'forward', x: 58, y: 17, occupiedById: null },
    { id: 'pad_e_north_1', factionHint: 'enemy', zone: 'north', x: 46, y: 13, occupiedById: null },
    { id: 'pad_e_south_1', factionHint: 'enemy', zone: 'south', x: 68, y: 39, occupiedById: null },
  ];

  // Clear bases, pads, and resource areas so nothing spawns inside forest/rock
  clearDisk(terrain, playerHqPos.x, playerHqPos.y, 13);
  clearDisk(terrain, enemyHqPos.x, enemyHqPos.y, 13);
  for (const res of resources) {
    clearDisk(terrain, res.x, res.y, 4.5);
  }
  for (const pad of pads) {
    clearDisk(terrain, pad.x, pad.y, 3.4);
  }

  // Verify >= 6-cell wide corridors (clearance >= 3) between HQs and all resource nodes
  let clearance = computeClearanceGrid(terrain);
  const mustReach = [enemyHqPos, ...resources.map((r) => ({ x: r.x, y: r.y }))];
  let modified = false;
  for (const target of mustReach) {
    if (!isConnectedWithWidth(clearance, playerHqPos, target, 3)) {
      carveCorridor(terrain, playerHqPos.x, playerHqPos.y, target.x, target.y, 3.6);
      modified = true;
    }
    if (!isConnectedWithWidth(clearance, enemyHqPos, target, 3)) {
      carveCorridor(terrain, enemyHqPos.x, enemyHqPos.y, target.x, target.y, 3.6);
      modified = true;
    }
  }
  if (modified) {
    clearance = computeClearanceGrid(terrain);
  }

  return {
    grid: {
      width: MAP_WIDTH,
      height: MAP_HEIGHT,
      terrain,
      clearance,
      summaryLine: describeMap(config.mapStyle),
    },
    playerHqPos,
    enemyHqPos,
    pads,
    resources,
  };
}
