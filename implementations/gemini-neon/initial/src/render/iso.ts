import { MAP_HEIGHT, MAP_WIDTH } from '../engine/terrain.ts';
import type { Vec2 } from '../types/game.ts';

/**
 * Skewed cartoon isometric projection matching /inputs/mockup.png:
 * - Player base (x=11, y=30) sits in the lower-left
 * - Enemy base (x=89, y=30) sits in the upper-right
 * - Armies clash diagonally across the center
 */
const A = 19.5; // dScreenX / dWorldX
const B = 9.5; // dScreenX / dWorldY
const C = -8.2; // dScreenY / dWorldX
const D = 14.8; // dScreenY / dWorldY
const DET = A * D - B * C;

export class IsoCamera {
  // Center of camera in world coordinates
  worldX = 50;
  worldY = 30;
  zoom = 0.72;
  minZoom = 0.42;
  maxZoom = 1.65;
  viewportW = 1280;
  viewportH = 720;

  setViewport(w: number, h: number): void {
    this.viewportW = Math.max(1, w);
    this.viewportH = Math.max(1, h);
  }

  fitWholeBattlefield(): void {
    // Frame both bases cleanly while leaving the bottom-right HUD unobstructed
    this.worldX = 53;
    this.worldY = 34;
    const spanX = MAP_WIDTH * A + MAP_HEIGHT * B;
    const spanY = MAP_WIDTH * Math.abs(C) + MAP_HEIGHT * D;
    const zx = (this.viewportW * 0.92) / spanX;
    const zy = (this.viewportH * 0.92) / spanY;
    this.zoom = Math.max(this.minZoom, Math.min(1.12, Math.min(zx, zy) * 1.24));
  }

  worldToScreen(wx: number, wy: number, wz = 0): Vec2 {
    const dx = wx - this.worldX;
    const dy = wy - this.worldY;
    const sx = (dx * A + dy * B) * this.zoom + this.viewportW * 0.5;
    const sy = (dx * C + dy * D) * this.zoom + this.viewportH * 0.5 - wz * 14 * this.zoom;
    return { x: sx, y: sy };
  }

  screenToWorld(sx: number, sy: number): Vec2 {
    const rx = (sx - this.viewportW * 0.5) / this.zoom;
    const ry = (sy - this.viewportH * 0.5) / this.zoom;
    const dx = (D * rx - B * ry) / DET;
    const dy = (-C * rx + A * ry) / DET;
    return {
      x: this.worldX + dx,
      y: this.worldY + dy,
    };
  }

  panByScreenDelta(dsx: number, dsy: number): void {
    const rx = -dsx / this.zoom;
    const ry = -dsy / this.zoom;
    const dx = (D * rx - B * ry) / DET;
    const dy = (-C * rx + A * ry) / DET;
    this.worldX = Math.max(8, Math.min(MAP_WIDTH - 8, this.worldX + dx));
    this.worldY = Math.max(5, Math.min(MAP_HEIGHT - 5, this.worldY + dy));
  }

  centerOn(wx: number, wy: number): void {
    this.worldX = Math.max(8, Math.min(MAP_WIDTH - 8, wx));
    this.worldY = Math.max(5, Math.min(MAP_HEIGHT - 5, wy));
  }

  zoomAt(factor: number, screenX: number, screenY: number): void {
    const before = this.screenToWorld(screenX, screenY);
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
    const after = this.screenToWorld(screenX, screenY);
    this.worldX = Math.max(8, Math.min(MAP_WIDTH - 8, this.worldX + (before.x - after.x)));
    this.worldY = Math.max(5, Math.min(MAP_HEIGHT - 5, this.worldY + (before.y - after.y)));
  }

  /**
   * Depth sorting key (painter's algorithm back-to-front)
   */
  depthKey(wx: number, wy: number): number {
    return wx * C + wy * D;
  }

  /**
   * Returns 4 corners of current screen viewport in world coordinates (for minimap trapezoid!)
   */
  getViewportWorldPolygon(): Vec2[] {
    return [
      this.screenToWorld(0, 0),
      this.screenToWorld(this.viewportW, 0),
      this.screenToWorld(this.viewportW, this.viewportH),
      this.screenToWorld(0, this.viewportH),
    ];
  }
}
