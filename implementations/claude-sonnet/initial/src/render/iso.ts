// Isometric projection + camera. Cell (x,y) -> screen px at zoom 1: sx=(x-y)*TW/2, sy=(x+y)*TH/2.
import { MAP_W, MAP_H } from '../sim/types.ts';

export const TW = 48;
export const TH = 24;
/** Screen px of one cell of height (z) at zoom 1. */
export const ZPX = 26;

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 1.8;

/** World-pixel (zoom 1) position of a cell-space point. */
export function cellToWorld(x: number, y: number): { x: number; y: number } {
  return { x: (x - y) * (TW / 2), y: (x + y) * (TH / 2) };
}
export function worldToCell(wx: number, wy: number): { x: number; y: number } {
  const a = wx / (TW / 2), b = wy / (TH / 2); // a = x-y, b = x+y
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

export interface Camera {
  cx: number; cy: number; // cell coords of the view centre
  zoom: number;
  vw: number; vh: number; // viewport size in CSS px
}

export function makeCamera(): Camera {
  return { cx: MAP_W / 2, cy: MAP_H / 2, zoom: 1, vw: 800, vh: 600 };
}

export function cellToScreen(cam: Camera, x: number, y: number): { x: number; y: number } {
  const c = cellToWorld(cam.cx, cam.cy);
  const w = cellToWorld(x, y);
  return { x: cam.vw / 2 + (w.x - c.x) * cam.zoom, y: cam.vh / 2 + (w.y - c.y) * cam.zoom };
}

export function screenToCell(cam: Camera, px: number, py: number): { x: number; y: number } {
  const c = cellToWorld(cam.cx, cam.cy);
  return worldToCell(c.x + (px - cam.vw / 2) / cam.zoom, c.y + (py - cam.vh / 2) / cam.zoom);
}

/** Keep the view centre inside the map (with a small overscan margin). */
export function clampCamera(cam: Camera, mapW = MAP_W, mapH = MAP_H): void {
  cam.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, cam.zoom));
  // clamp in world-pixel space: the centre must stay within the map diamond's bounding box
  const c = cellToWorld(cam.cx, cam.cy);
  const minX = -mapH * TW / 2, maxX = mapW * TW / 2, minY = 0, maxY = (mapW + mapH) * TH / 2;
  const mx = 120, my = 60;
  c.x = Math.min(maxX - mx, Math.max(minX + mx, c.x));
  c.y = Math.min(maxY - my, Math.max(minY + my, c.y));
  const cell = worldToCell(c.x, c.y);
  cam.cx = Math.min(mapW, Math.max(0, cell.x));
  cam.cy = Math.min(mapH, Math.max(0, cell.y));
}

/** Pan by a screen-space delta (px). */
export function panCamera(cam: Camera, dxPx: number, dyPx: number): void {
  const c = cellToWorld(cam.cx, cam.cy);
  const cell = worldToCell(c.x - dxPx / cam.zoom, c.y - dyPx / cam.zoom);
  cam.cx = cell.x; cam.cy = cell.y;
  clampCamera(cam);
}

/** Zoom keeping the cell under screen point (px,py) fixed. */
export function zoomCameraAt(cam: Camera, factor: number, px: number, py: number): void {
  const before = screenToCell(cam, px, py);
  cam.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, cam.zoom * factor));
  const after = screenToCell(cam, px, py);
  cam.cx += before.x - after.x;
  cam.cy += before.y - after.y;
  clampCamera(cam);
}

/** Visible cell-space bounding box (loose) for culling. */
export function visibleCellRect(cam: Camera, margin = 0): { x0: number; y0: number; x1: number; y1: number } {
  const pts = [screenToCell(cam, 0, 0), screenToCell(cam, cam.vw, 0), screenToCell(cam, 0, cam.vh), screenToCell(cam, cam.vw, cam.vh)];
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x0: x0 - margin, y0: y0 - margin, x1: x1 + margin, y1: y1 + margin };
}
