import { MAP_HEIGHT, MAP_WIDTH } from '../engine/map.ts';

export interface CameraState {
  centerX: number; // world X (0..100)
  centerY: number; // world Y (0..60)
  zoom: number; // pixels per world unit (~14..36)
}

// Rotated 2:1 isometric basis matching mockup.png (Player HQ bottom-left, Enemy HQ top-right)
const A11 = 0.92;
const A12 = -0.38;
const A21 = -0.26 * 0.58;
const A22 = 0.96 * 0.58;
const DET = A11 * A22 - A12 * A21;

export function worldToScreen(
  wx: number,
  wy: number,
  cam: CameraState,
  viewW: number,
  viewH: number
): { sx: number; sy: number } {
  const dx = wx - cam.centerX;
  const dy = wy - cam.centerY;
  const sx = viewW * 0.46 + (A11 * dx + A12 * dy) * cam.zoom;
  const sy = viewH * 0.43 + (A21 * dx + A22 * dy) * cam.zoom;
  return { sx, sy };
}

export function screenToWorld(
  sx: number,
  sy: number,
  cam: CameraState,
  viewW: number,
  viewH: number
): { wx: number; wy: number } {
  const px = (sx - viewW * 0.46) / cam.zoom;
  const py = (sy - viewH * 0.43) / cam.zoom;
  const dx = (A22 * px - A12 * py) / DET;
  const dy = (-A21 * px + A11 * py) / DET;
  return {
    wx: Math.max(0, Math.min(MAP_WIDTH, cam.centerX + dx)),
    wy: Math.max(0, Math.min(MAP_HEIGHT, cam.centerY + dy)),
  };
}

export function createDefaultCamera(): CameraState {
  return {
    centerX: 52,
    centerY: 32,
    zoom: 13.8,
  };
}
