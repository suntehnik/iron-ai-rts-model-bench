export const WIDTH = 100;
export const HEIGHT = 60;
export const OPEN = 0;
export const FOREST = 1;
export const ROCK = 2;
export const SWAMP = 3;
const CAPACITY = WIDTH * HEIGHT;
const clamp = (number, low, high) => Math.max(low, Math.min(high, number));
const indexOf = (x, y) =>
  clamp(Math.floor(y), 0, HEIGHT - 1) * WIDTH +
  clamp(Math.floor(x), 0, WIDTH - 1);
const center = (index) => ({
  x: (index % WIDTH) + 0.5,
  y: Math.floor(index / WIDTH) + 0.5,
});
const blocked = (kind) => kind === FOREST || kind === ROCK;
const length = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const tileCost = (kind, heavy) => (kind === SWAMP ? (heavy ? 2.5 : 2) : 1);

export const campaignConfig = (level) => ({
  enemyIncome:
    level > 7
      ? 1.15 + (level - 7) * 0.05
      : [1, 0.7, 0.85, 0.95, 1, 1.1, 1.05, 1.15][level],
  enemyHp: level >= 6 ? 1.25 : 1,
  doctrine: [5, 6].includes(level) ? 'hold' : level >= 7 ? 'flank' : 'advance',
  garrison:
    level >= 8
      ? Math.min(12, 3 + level - 7)
      : level === 5
        ? 2
        : level === 7
          ? 3
          : 0,
});

export function flatMap() {
  return {
    tiles: new Uint8Array(CAPACITY),
    bases: [
      { x: 14, y: 22 },
      { x: 86, y: 26 },
    ],
    deposits: [
      { x: 12, y: 52, kind: 'metal', safe: 0 },
      { x: 89, y: 6, kind: 'metal', safe: 1 },
      { x: 48, y: 13, kind: 'metal' },
      { x: 57, y: 48, kind: 'metal' },
    ],
    sites: [[], []],
  };
}

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function patch(map, x, y, rx, ry, terrain, noise) {
  for (
    let row = Math.max(0, Math.floor(y - ry - 2));
    row < Math.min(HEIGHT, y + ry + 2);
    row++
  ) {
    for (
      let col = Math.max(0, Math.floor(x - rx - 2));
      col < Math.min(WIDTH, x + rx + 2);
      col++
    ) {
      const normalized = ((col - x) / rx) ** 2 + ((row - y) / ry) ** 2;
      if (normalized < 0.8 + noise() * 0.42)
        map.tiles[row * WIDTH + col] = terrain;
    }
  }
}

function corridor(map, list, radius = 3.7) {
  for (let i = 1; i < list.length; i++) {
    const from = list[i - 1];
    const to = list[i];
    const distance = Math.ceil(length(from, to));
    for (let step = 0; step <= distance; step++) {
      const fraction = distance ? step / distance : 0;
      const x = from.x + (to.x - from.x) * fraction;
      const y = from.y + (to.y - from.y) * fraction;
      for (
        let row = Math.max(0, Math.floor(y - radius));
        row < Math.min(HEIGHT, Math.ceil(y + radius));
        row++
      ) {
        for (
          let col = Math.max(0, Math.floor(x - radius));
          col < Math.min(WIDTH, Math.ceil(x + radius));
          col++
        ) {
          const index = row * WIDTH + col;
          if (
            blocked(map.tiles[index]) &&
            Math.hypot(col + 0.5 - x, row + 0.5 - y) <= radius
          )
            map.tiles[index] = OPEN;
        }
      }
    }
  }
}

function clearance(map) {
  const values = new Float32Array(CAPACITY).fill(100);
  for (let i = 0; i < CAPACITY; i++) if (blocked(map.tiles[i])) values[i] = 0;
  for (const direction of [1, -1]) {
    const additions = [
      [-direction, 0, 1],
      [0, -direction, 1],
      [-1, -direction, Math.SQRT2],
      [1, -direction, Math.SQRT2],
    ];
    for (let pass = 0; pass < CAPACITY; pass++) {
      const i = direction > 0 ? pass : CAPACITY - pass - 1;
      const x = i % WIDTH;
      const y = Math.floor(i / WIDTH);
      for (const [dx, dy, cost] of additions) {
        const col = x + dx;
        const row = y + dy;
        if (col < 0 || col >= WIDTH || row < 0 || row >= HEIGHT) continue;
        values[i] = Math.min(values[i], values[row * WIDTH + col] + cost);
      }
    }
  }
  return values;
}

const at = (x, y) => ({ x, y });

export function campaignMap(level, seed = 123) {
  if (!level) return flatMap();
  const noise = seeded(seed + level * 17);
  const map = flatMap();
  map.fog = true;
  map.description = [
    'open arena',
    'edge groves',
    'three forest corridors',
    'central swamp and groves',
    'dense forest and crystal outcrops',
    'rock ridges and single forest gate',
    'fortress forest wall',
    'asymmetric forest and swamp',
  ][Math.min(7, level)];
  map.start = [
    [at(24, 42), at(6, 40)],
    [at(77, 10), at(96, 34)],
  ];
  const baseSites = [
    at(7, 17),
    at(20, 12),
    at(27, 21),
    at(12, 33),
    at(18, 53),
    at(32, 45),
    at(34, 13),
    at(26, 54),
  ];
  const enemySites = [
    at(82, 16),
    at(94, 18),
    at(91, 40),
    at(76, 35),
    at(80, 46),
    at(89, 49),
    at(70, 18),
    at(73, 52),
  ];
  for (const [team, sites] of [baseSites, enemySites].entries()) {
    map.sites[team] = sites.map((site) => ({
      ...site,
      zone: site.y < 30 ? 'north' : 'south',
      front: false,
    }));
    const forward = team ? [at(63, 12), at(63, 49)] : [at(40, 13), at(46, 49)];
    map.sites[team].push(
      ...forward.map((site) => ({
        ...site,
        zone: site.y < 30 ? 'north' : 'south',
        front: true,
      })),
    );
  }

  // Mirrored obstruction groups keep the early middle lanes comparable.
  const pair = (x, y, rx, ry, kind) => {
    patch(map, x, y, rx, ry, kind, noise);
    patch(map, 99 - x, 59 - y, rx, ry, kind, noise);
  };
  pair(30, 2, 8, 3, FOREST);
  pair(61, 4, 6, 3, FOREST);
  if (level >= 2 && level <= 4) {
    pair(48, 19, 9 + (level === 4 ? 4 : 0), 5, FOREST);
    pair(37, 10, 5, 5, FOREST);
    pair(41, 52, 4, 6, FOREST);
  }
  if (level === 3 || level >= 7) {
    patch(map, level === 3 ? 50 : 34, 31, 15, 11, SWAMP, noise);
    if (level >= 7) patch(map, 56, 49, 13, 7, SWAMP, noise);
  }
  if (level >= 4)
    map.deposits.push(
      { x: level >= 7 ? 61 : 50, y: 25, kind: 'crystals' },
      { x: level >= 7 ? 58 : 51, y: 39, kind: 'crystals' },
    );
  if (level >= 5) {
    patch(map, 40, 22, 10, 6, ROCK, noise);
    patch(map, 55, 39, 13, 5, ROCK, noise);
    patch(map, level === 5 ? 71 : 73, 12, 5, 18, FOREST, noise);
    patch(map, level === 5 ? 71 : 74, 47, 5, 18, FOREST, noise);
  }
  if (level >= 7) {
    patch(map, 32, 10, 14, 8, FOREST, noise);
    patch(map, 42, 44, 13, 9, FOREST, noise);
    patch(map, 63, 19, 7, 9, ROCK, noise);
  }
  if (level >= 8) {
    for (let i = 0; i < 10; i++) {
      const x = 25 + noise() * 46;
      const y = 2 + noise() * 56;
      patch(
        map,
        x,
        y,
        2 + noise() * 7,
        2 + noise() * 5,
        [FOREST, ROCK, SWAMP][Math.floor(noise() * 3)],
        noise,
      );
    }
  }

  const central = at(55, 30);
  const gate = at(72, 30);
  const [west, east] = map.bases;
  corridor(map, [west, at(33, 25), central, gate, east]);
  for (const deposit of map.deposits) {
    if (deposit.safe !== undefined)
      corridor(map, [map.bases[deposit.safe], deposit]);
    else corridor(map, [deposit, central]);
  }
  for (let team = 0; team < 2; team++) {
    const base = map.bases[team];
    for (const site of map.start[team]) corridor(map, [site, base], 3.3);
    for (const site of map.sites[team]) {
      const via = site.front ? central : base;
      const points =
        level >= 5 && team && site.front
          ? [site, via, gate, base]
          : [site, via];
      corridor(map, points, 3.3);
    }
  }
  for (const position of [
    [32, 17],
    [37, 23],
    [30, 31],
    [41, 32],
    [37, 40],
    [44, 24],
  ]) {
    const [x, y] = position;
    corridor(map, [at(x, y), at(x, y)], 2.5);
    corridor(map, [at(103 - x, y + 1), at(103 - x, y + 1)], 2.5);
  }
  if (level <= 4) {
    for (let index = 0; index < CAPACITY / 2; index++) {
      const opposite = CAPACITY - index - 1;
      const left = map.tiles[index];
      const right = map.tiles[opposite];
      map.tiles[index] = map.tiles[opposite] = left === right ? left : OPEN;
    }
  }
  map.clearance = clearance(map);
  if (!wideConnections(map)) {
    corridor(map, [west, central, gate, east], 4.8);
    for (const deposit of map.deposits) {
      corridor(
        map,
        [
          deposit,
          deposit.safe === undefined ? central : map.bases[deposit.safe],
        ],
        4.8,
      );
    }
    map.clearance = clearance(map);
  }
  map.fields = new Map();
  map.common = new Set(
    [...map.bases, ...map.deposits, ...map.sites.flat()].map((point) =>
      indexOf(point.x, point.y),
    ),
  );
  return map;
}

export function tileAt(map, x, y) {
  return map.tiles[indexOf(x, y)];
}

function clearLine(map, from, to, mode, heavy = false) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * 1.65);
  if (!steps) return true;
  for (let i = 1; i <= steps; i++) {
    const index = indexOf(from.x + (dx * i) / steps, from.y + (dy * i) / steps);
    const tile = map.tiles[index];
    if (mode === 'vision') {
      if (tile === FOREST) return false;
    } else if (tile !== OPEN || (heavy && map.clearance[index] < 2))
      return false;
  }
  return true;
}

export function lineVisible(map, from, to) {
  return !map.fog || clearLine(map, from, to, 'vision');
}

class MinHeap {
  constructor() {
    this.items = [];
  }
  push(index, priority) {
    const entry = { index, priority };
    const items = this.items;
    let at = items.length;
    items.push(entry);
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (items[parent].priority <= priority) break;
      items[at] = items[parent];
      at = parent;
    }
    items[at] = entry;
  }
  pop() {
    const items = this.items;
    const min = items[0];
    const entry = items.pop();
    if (!items.length) return min;
    let at = 0;
    while (at * 2 + 1 < items.length) {
      let child = at * 2 + 1;
      if (
        child + 1 < items.length &&
        items[child + 1].priority < items[child].priority
      )
        child++;
      if (items[child].priority >= entry.priority) break;
      items[at] = items[child];
      at = child;
    }
    items[at] = entry;
    return min;
  }
}

const cardinal = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];
const deltas = [...cardinal, [-1, -1], [-1, 1], [1, -1], [1, 1]];
const passable = (map, index, heavy) =>
  !blocked(map.tiles[index]) && (!heavy || map.clearance[index] >= 2);
function closestOpen(map, source, heavy) {
  if (passable(map, source, heavy)) return source;
  const x = source % WIDTH;
  const y = Math.floor(source / WIDTH);
  for (let radius = 1; radius <= 8; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        if (x + dx < 0 || x + dx >= WIDTH || y + dy < 0 || y + dy >= HEIGHT)
          continue;
        const index = (y + dy) * WIDTH + x + dx;
        if (passable(map, index, heavy)) return index;
      }
    }
  }
  return -1;
}

function explore(map, start, end, heavy, reverse) {
  const frontier = new MinHeap();
  const cost = new Float64Array(CAPACITY).fill(Infinity);
  const visited = new Uint8Array(CAPACITY);
  const parent = new Int32Array(CAPACITY).fill(-1);
  const destination = reverse ? null : center(end);
  frontier.push(start, 0);
  cost[start] = 0;
  while (frontier.items.length) {
    const { index } = frontier.pop();
    if (visited[index]) continue;
    if (!reverse && index === end) break;
    visited[index] = 1;
    const col = index % WIDTH;
    const row = Math.floor(index / WIDTH);
    for (const [dx, dy] of deltas) {
      if (
        col + dx < 0 ||
        col + dx >= WIDTH ||
        row + dy < 0 ||
        row + dy >= HEIGHT
      )
        continue;
      const next = index + dy * WIDTH + dx;
      if (visited[next] || !passable(map, next, heavy)) continue;
      const diagonal = dx !== 0 && dy !== 0;
      if (
        diagonal &&
        (!passable(map, index + dx, heavy) ||
          !passable(map, index + dy * WIDTH, heavy))
      )
        continue;
      const weight =
        cost[index] +
        (diagonal ? Math.SQRT2 : 1) *
          tileCost(map.tiles[reverse ? index : next], heavy);
      if (weight >= cost[next]) continue;
      cost[next] = weight;
      parent[next] = index;
      frontier.push(
        next,
        weight + (destination ? length(center(next), destination) : 0),
      );
    }
  }
  return parent;
}

export function route(map, from, to, heavy = false) {
  if (!map.fog || clearLine(map, from, to, 'route', heavy)) return [to];
  const source = indexOf(from.x, from.y);
  const target = indexOf(to.x, to.y);
  const start = closestOpen(map, source, heavy);
  const end = closestOpen(map, target, heavy);
  if (start < 0 || end < 0) return [];
  if (start === end) return [end === target ? to : center(end)];
  const nodes = [];
  if (map.common.has(end)) {
    const key = end * 2 + Number(heavy);
    if (!map.fields.has(key))
      map.fields.set(key, explore(map, end, start, heavy, true));
    const parents = map.fields.get(key);
    for (let node = parents[start]; node >= 0; node = parents[node])
      nodes.push(node);
  } else {
    const parents = explore(map, start, end, heavy, false);
    if (parents[end] < 0) return [];
    for (let node = end; node !== start; node = parents[node]) nodes.push(node);
    nodes.reverse();
  }
  if (!nodes.length) return [];
  const points = [];
  if (source !== start) points.push(center(start));
  for (const index of nodes) points.push(center(index));
  if (end === target) points.push(to);
  return points;
}

export function wideConnections(map) {
  if (!map.clearance) return true;
  const start = indexOf(map.bases[0].x, map.bases[0].y);
  const reached = new Uint8Array(CAPACITY);
  const stack = [start];
  reached[start] = 1;
  while (stack.length) {
    const index = stack.pop();
    const x = index % WIDTH;
    const y = Math.floor(index / WIDTH);
    for (const [dx, dy] of cardinal) {
      if (x + dx < 0 || x + dx >= WIDTH || y + dy < 0 || y + dy >= HEIGHT)
        continue;
      const next = index + dy * WIDTH + dx;
      if (reached[next] || map.clearance[next] < 3) continue;
      reached[next] = 1;
      stack.push(next);
    }
  }
  return [...map.bases, ...map.deposits].every(
    (point) =>
      reached[indexOf(point.x, point.y)] &&
      map.clearance[indexOf(point.x, point.y)] >= 3,
  );
}
