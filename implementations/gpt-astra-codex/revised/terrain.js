const W = 100,
  H = 60,
  N = W * H;
export const cell = (x, y) =>
  Math.max(0, Math.min(99, Math.floor(x))) + W * Math.max(0, Math.min(59, Math.floor(y)));
const id = (p) => cell(p.x, p.y);
const center = (n) => ({ x: (n % 100) + 0.5, y: Math.floor(n / 100) + 0.5 });
const offsets = [-1, 1, -100, 100, -101, -99, 99, 101];
export const names = [
  'Арена',
  'Учебный полигон',
  'Перелесок',
  'Топи',
  'Чаща',
  'Ущелье',
  'Крепость',
  'Последний рубеж',
  'Бесконечность',
];
class Heap {
  a = [];
  put(n, v) {
    const a = this.a;
    let i = a.length;
    while (i) {
      let j = (i - 1) >> 1;
      if (a[j][1] <= v) break;
      a[i] = a[j];
      i = j;
    }
    a[i] = [n, v];
  }
  pop() {
    const a = this.a,
      r = a[0][0],
      last = a.pop();
    if (a.length) {
      let i = 0;
      while (2 * i + 1 < a.length) {
        let j = i * 2 + 1;
        if (j + 1 < a.length && a[j + 1][1] < a[j][1]) j++;
        if (a[j][1] >= last[1]) break;
        a[i] = a[j];
        i = j;
      }
      a[i] = last;
    }
    return r;
  }
}
export class Terrain {
  constructor(level, sites, seed = level * 311 + 91) {
    this.level = level;
    this.seed = seed;
    this.tiles = new Uint8Array(N);
    this.clearance = new Float32Array(N);
    this.fields = new Map();
    this.info = names[Math.min(8, level)] + ' 100×60 #' + seed;
    this.common = new Set(sites.map(id));
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const blob = (x, y, w, h, type = 1, mirror = level < 5) => {
      for (let j = 1; j < 59; j++)
        for (let i = 1; i < 99; i++)
          if (((i - x) / w) ** 2 + ((j - y) / h) ** 2 < 0.88 + rnd() * 0.23) {
            this.tiles[j * 100 + i] = type;
            if (mirror) this.tiles[j * 100 + 99 - i] = type;
          }
    };
    if (level === 1) {
      blob(34, 5, 6, 4);
      blob(44, 55, 4, 3);
    }
    if (level === 3) {
      for (let y of [12, 48]) blob(43, y, 7, 5);
    }
    if (level === 2 || level === 4) {
      for (let y of [19, 41]) blob(43, y, 10, 5);
    }
    if (level === 3 || level >= 7) blob(level === 3 ? 49 : 37, 30, 11, 8, 3);
    if (level === 4 || level >= 7) for (let y of [7, 24, 46, 54]) blob(31 + rnd() * 8, y, 5, 6);
    if (level >= 5) {
      for (let y of [9, 49]) blob(52, y, 5, 12, 2);
      for (let y = 0; y < 60; y++)
        if (Math.abs(y - 29) > 6) for (let x = 62; x < 67; x++) this.tiles[y * 100 + x] = 1;
      if (level >= 7) {
        blob(38, 17, 6, 7, 2);
        blob(27, 34, 4, 11);
      }
    }
    if (level >= 8)
      for (let i = 0; i < 8; i++)
        blob(25 + rnd() * 35, 3 + rnd() * 54, 3 + rnd() * 5, 3 + rnd() * 4, 1 + Math.floor(rnd() * 3));
    const carve = (x, y, r = 3) => {
      for (let j = -r; j <= r; j++)
        for (let i = -r; i <= r; i++) {
          let n = cell(x + i, y + j);
          if (this.tiles[n] !== 3) this.tiles[n] = 0;
        }
    };
    for (let p of sites) carve(p.x, p.y);
    this.info += ' · ' + ['forest', 'rock', 'marsh'].filter((_, i) => this.tiles.includes(i + 1)).join(', ');
    this.measure();
    for (const p of sites) {
      const goal = id(p),
        base = id(sites[0]);
      if (level && this.search(goal, base, 3.01) === null) {
        let x = sites[0].x,
          y = sites[0].y;
        const dig = (ex, ey) => {
          while (x !== ex || y !== ey) {
            x += Math.sign(ex - x);
            y += Math.sign(ey - y);
            carve(x, y);
          }
        };
        dig(x, 29);
        dig(p.x, 29);
        dig(p.x, p.y);
        this.measure();
      }
    }
  }
  measure() {
    const d = this.clearance;
    d.fill(120);
    for (let i = 0; i < N; i++) if (this.tiles[i] === 1 || this.tiles[i] === 2) d[i] = 0;
    for (let k of [1, -1])
      for (let n = 0; n < N; n++) {
        let i = k > 0 ? n : N - 1 - n,
          x = i % 100;
        if (x > 0 && x < 99) d[i] = Math.min(d[i], d[i - k] + 1);
        if (i - k * 100 >= 0 && i - k * 100 < N)
          d[i] = Math.min(
            d[i],
            d[i - k * 100] + 1,
            x ? d[i - k * 100 - 1] + 1.414 : 120,
            x < 99 ? d[i - k * 100 + 1] + 1.414 : 120,
          );
      }
  }
  clear(a, b, r = 0, avoid = false) {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      sx = Math.sign(dx),
      sy = Math.sign(dy);
    let x = Math.floor(a.x),
      y = Math.floor(a.y);
    const stepX = dx ? 1 / Math.abs(dx) : Infinity,
      stepY = dy ? 1 / Math.abs(dy) : Infinity;
    let tx = dx ? (sx > 0 ? x + 1 - a.x : a.x - x) * stepX : Infinity;
    let ty = dy ? (sy > 0 ? y + 1 - a.y : a.y - y) * stepY : Infinity;
    const ex = Math.floor(b.x),
      ey = Math.floor(b.y);
    while (x !== ex || y !== ey) {
      if (x !== ex && (y === ey || tx < ty)) {
        x += sx;
        tx += stepX;
      } else {
        y += sy;
        ty += stepY;
      }
      const i = cell(x, y);
      if (r ? this.clearance[i] < r || (avoid && this.tiles[i] === 3) : this.tiles[i] === 1) return false;
    }
    return true;
  }
  nearest(n, r) {
    if (this.clearance[n] >= r) return n;
    for (let k = 1; k <= 30; k++)
      for (let j = -k; j <= k; j++)
        for (let i = -k; i <= k; i++) {
          let p = cell((n % 100) + i, Math.floor(n / 100) + j);
          if (this.clearance[p] >= r) return p;
        }
    return n;
  }
  search(start, goal, r) {
    const open = new Heap(),
      cost = new Float64Array(N).fill(Infinity),
      next = new Int16Array(N).fill(-1),
      done = new Uint8Array(N);
    cost[start] = 0;
    open.put(start, 0);
    const gx = goal % 100,
      gy = Math.floor(goal / 100);
    while (open.a.length) {
      let p = open.pop();
      if (done[p]) continue;
      if (p === goal) return next;
      done[p] = 1;
      for (let i = 0; i < 8; i++) {
        let q = p + offsets[i],
          dx = (q % 100) - (p % 100);
        if (q < 0 || q >= N || done[q] || Math.abs(dx) > 1 || this.clearance[q] < r) continue;
        if (i >= 4 && (this.clearance[p + dx] < r || this.clearance[q - dx] < r)) continue;
        const v = cost[p] + (i < 4 ? 1 : 1.414) * (this.tiles[p] === 3 ? (r === 2 ? 2.5 : 2) : 1);
        if (v >= cost[q]) continue;
        next[q] = p;
        cost[q] = v;
        open.put(q, v + (goal === -1 ? 0 : Math.hypot(gx - (q % 100), gy - Math.floor(q / 100))));
      }
    }
    return goal === -1 ? next : null;
  }
  route(u, target, tick) {
    const r = 1 + (u.d?.chassis === 2),
      raw = id(target),
      goal = this.nearest(raw, r);
    const end = goal === raw ? target : center(goal);
    const here = id(u);
    if (this.clearance[here] < r) return center(this.nearest(here, r));
    if (this.clear(u, end, r, true) || here === goal) return null;
    let route;
    if (this.common.has(raw)) {
      const key = goal * 3 + r;
      if (!this.fields.has(key)) this.fields.set(key, this.search(goal, -1, r));
      route = this.fields.get(key);
    } else {
      if (!u.path || u.until < tick || u.goal !== goal || u.path[here] < 0) {
        u.goal = goal;
        u.path = this.search(goal, here, r);
        u.until = tick + 21;
      }
      route = u.path;
    }
    if (!route || route[here] < 0) return null;
    let next = route[here];
    for (let i = 0; i < 5 && route[next] >= 0; i++) {
      let n = route[next];
      if (!this.clear(u, center(n), r, true)) break;
      next = n;
    }
    return center(next);
  }
}
