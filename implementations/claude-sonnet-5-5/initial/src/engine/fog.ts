/** Туман войны: видимость по клеткам для каждой стороны, лес перекрывает линию обзора. */
import { FOREST, type GameMap } from './map.ts';

export class Fog {
  vis: [Uint8Array, Uint8Array];
  explored: [Uint8Array, Uint8Array];
  map: GameMap;
  constructor(map: GameMap) {
    this.map = map;
    const n = map.w * map.h;
    this.vis = [new Uint8Array(n), new Uint8Array(n)];
    this.explored = [new Uint8Array(n), new Uint8Array(n)];
  }
  begin(side: 0 | 1): void {
    this.vis[side].fill(0);
  }
  /** Отметить видимую область вокруг наблюдателя. */
  stamp(side: 0 | 1, x: number, y: number, r: number): void {
    const m = this.map, w = m.w, v = this.vis[side], ex = this.explored[side];
    const cx = Math.floor(x), cy = Math.floor(y);
    if (!m.hasForest) {
      const r2 = r * r;
      for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(m.h - 1, Math.ceil(y + r)); yy++)
        for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(w - 1, Math.ceil(x + r)); xx++) {
          const dx = xx + 0.5 - x, dy = yy + 0.5 - y;
          if (dx * dx + dy * dy <= r2) { v[yy * w + xx] = 1; ex[yy * w + xx] = 1; }
        }
      return;
    }
    if (cx >= 0 && cy >= 0 && cx < w && cy < m.h) { v[cy * w + cx] = 1; ex[cy * w + cx] = 1; }
    const n = Math.ceil(2 * Math.PI * r * 1.3);
    const T = m.terrain;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      let last = -1;
      for (let d = 0.6; d <= r; d += 0.6) {
        const xx = Math.floor(x + ca * d), yy = Math.floor(y + sa * d);
        if (xx < 0 || yy < 0 || xx >= w || yy >= m.h) break;
        const i = yy * w + xx;
        if (i === last) continue;
        last = i;
        v[i] = 1;
        ex[i] = 1;
        if (T[i] === FOREST) break;
      }
    }
  }
  seen(side: 0 | 1, x: number, y: number): boolean {
    const m = this.map, cx = Math.floor(x), cy = Math.floor(y);
    if (cx < 0 || cy < 0 || cx >= m.w || cy >= m.h) return false;
    return this.vis[side][cy * m.w + cx] === 1;
  }
}
