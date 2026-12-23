/** Изометрическая проекция и камера. */
export const HW = 28; // половина ширины клетки (px при zoom=1)
export const HH = 14; // половина высоты клетки
export const ZH = 24; // px на единицу высоты

export function project(wx: number, wy: number, z = 0): [number, number] {
  return [(wx - wy) * HW, (wx + wy) * HH - z * ZH];
}

export class Camera {
  x = 20; // центр обзора в мировых координатах
  y = 30;
  zoom = 0.85;
  w = 1280;
  h = 720;
  toScreen(wx: number, wy: number, z = 0): [number, number] {
    const [px, py] = project(wx, wy, z);
    const [cx, cy] = project(this.x, this.y);
    return [(px - cx) * this.zoom + this.w / 2, (py - cy) * this.zoom + this.h / 2];
  }
  toWorld(sx: number, sy: number): [number, number] {
    const [cx, cy] = project(this.x, this.y);
    const px = (sx - this.w / 2) / this.zoom + cx, py = (sy - this.h / 2) / this.zoom + cy;
    const a = px / HW, b = py / HH; // a = wx-wy, b = wx+wy
    return [(a + b) / 2, (b - a) / 2];
  }
  clamp(mw: number, mh: number): void {
    this.x = Math.max(0, Math.min(mw, this.x));
    this.y = Math.max(0, Math.min(mh, this.y));
    this.zoom = Math.max(0.35, Math.min(2.2, this.zoom));
  }
  /** Диапазон клеток, попадающих в экран (с запасом). */
  cellRange(mw: number, mh: number, pad = 3): { x0: number; x1: number; y0: number; y1: number } {
    const cs = [this.toWorld(0, 0), this.toWorld(this.w, 0), this.toWorld(0, this.h), this.toWorld(this.w, this.h)];
    const xs = cs.map((c) => c[0]), ys = cs.map((c) => c[1]);
    return {
      x0: Math.max(0, Math.floor(Math.min(...xs)) - pad), x1: Math.min(mw - 1, Math.ceil(Math.max(...xs)) + pad),
      y0: Math.max(0, Math.floor(Math.min(...ys)) - pad), y1: Math.min(mh - 1, Math.ceil(Math.max(...ys)) + pad),
    };
  }
}
