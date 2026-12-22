import { renderInk } from './ink.ts';
import { hullMesh, turretMesh, type HullParts } from './units.ts';

export interface BakeJob { id: number; kind: 'hull' | 'turret'; hull: HullParts; weapon: string; side: 0 | 1; yaw: number; frame: number; scale: number; ss: number; shadow: boolean }
export interface BakeResult { id: number; bmp: ImageBitmap; ax: number; ay: number }
const ctx = self as unknown as DedicatedWorkerGlobalScope;
ctx.onmessage = async (e: MessageEvent<BakeJob>) => {
  const j = e.data, h = j.hull;
  const m = j.kind === 'hull' ? hullMesh(h, j.side, j.frame) : turretMesh(h.chassis, j.weapon, h.armorFront, j.side, h.drive === 'legs', h.module === 'radar');
  const s = renderInk(m, { yaw: j.yaw, view: 0, scale: j.scale, ss: j.ss, shadow: j.shadow });
  const bmp = await createImageBitmap(new ImageData(s.data as Uint8ClampedArray<ArrayBuffer>, s.w, s.h));
  ctx.postMessage({ id: j.id, bmp, ax: s.ax, ay: s.ay } satisfies BakeResult, [bmp]);
};
