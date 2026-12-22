// Projection of the flat world. Yaw of 30° and a squashed ground plane give the cartoon
// isometric look; the player's base ends up lower left and the enemy upper right.

export const YAW = Math.PI / 6;
export const SIN = Math.sin(YAW);
export const COS = Math.cos(YAW);
/** vertical squash of the ground = sine of the camera elevation */
export const K = 0.58;
export const ZK = Math.sqrt(1 - K * K);

/** screen offset (in units of the zoom factor) of a world point */
export const isoX = (x: number, y: number) => x * COS + y * SIN;
export const isoY = (x: number, y: number, z = 0) => (y * COS - x * SIN) * K - z * ZK;
/** larger is closer to the viewer */
export const depthOf = (x: number, y: number) => y * COS - x * SIN;

/** unit vector pointing at the camera */
export const VIEW: [number, number, number] = [-SIN * ZK, COS * ZK, K];

export interface Camera {
  /** iso coordinates shown at the centre of the screen */
  cx: number;
  cy: number;
  /** pixels per world unit */
  zoom: number;
  width: number;
  height: number;
}

export const toScreen = (c: Camera, x: number, y: number, z = 0): [number, number] => [
  (isoX(x, y) - c.cx) * c.zoom + c.width / 2,
  (isoY(x, y, z) - c.cy) * c.zoom + c.height / 2,
];

/** ground point under a screen pixel */
export function toWorld(c: Camera, px: number, py: number): [number, number] {
  const u = (px - c.width / 2) / c.zoom + c.cx;
  const v = ((py - c.height / 2) / c.zoom + c.cy) / K;
  return [u * COS - v * SIN, u * SIN + v * COS];
}

/** bounding box of the 100×60 map in iso coordinates */
export const MAP_BOUNDS = {
  minX: 0,
  maxX: isoX(100, 60),
  minY: isoY(100, 0),
  maxY: isoY(0, 60),
};

export function fitZoom(width: number, height: number): number {
  return Math.min(width / (MAP_BOUNDS.maxX + 2), height / (MAP_BOUNDS.maxY - MAP_BOUNDS.minY + 6));
}
