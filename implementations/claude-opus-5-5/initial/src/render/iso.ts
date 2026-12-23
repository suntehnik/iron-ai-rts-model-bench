/** Isometric projection: map x axis goes up-right, y axis goes down-right on screen. */
export const HW = 16; // half tile width (px at zoom 1)
export const HH = 8; // half tile height
export const ZS = 20; // px per height unit

export function isoX(x: number, y: number) {
  return (x + y) * HW;
}
export function isoY(x: number, y: number, z = 0) {
  return (y - x) * HH - z * ZS;
}

export interface Camera {
  x: number; // iso-space centre
  y: number;
  zoom: number;
  w: number; // viewport px
  h: number;
}

export function toScreen(cam: Camera, x: number, y: number, z = 0): [number, number] {
  return [(isoX(x, y) - cam.x) * cam.zoom + cam.w / 2, (isoY(x, y, z) - cam.y) * cam.zoom + cam.h / 2];
}

export function toWorld(cam: Camera, sx: number, sy: number): [number, number] {
  const ix = (sx - cam.w / 2) / cam.zoom + cam.x;
  const iy = (sy - cam.h / 2) / cam.zoom + cam.y;
  // ix = (x+y)*HW ; iy = (y-x)*HH
  const a = ix / HW,
    b = iy / HH;
  return [(a - b) / 2, (a + b) / 2];
}

export function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255,
    g = (n >> 8) & 255,
    b = n & 255;
  if (f >= 1) {
    const k = f - 1;
    r = r + (255 - r) * k;
    g = g + (255 - g) * k;
    b = b + (255 - b) * k;
  } else {
    r *= f;
    g *= f;
    b *= f;
  }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

export const TEAM_COLORS = [
  { main: '#1f9aa0', dark: '#146a72', light: '#3fc4c4', glow: '#6ff3ff', beam: '#5be7ff', flag: '#2aa9ad' },
  { main: '#e8742a', dark: '#a84a17', light: '#ff9a4d', glow: '#ffb347', beam: '#ff5a3c', flag: '#e8742a' },
];
export const CREAM = '#e9dfc6';
export const STEEL = '#3a4150';
export const DARK = '#262b35';
export const YELLOW = '#f2b632';
export const OUTLINE = 'rgba(22,26,34,0.85)';
