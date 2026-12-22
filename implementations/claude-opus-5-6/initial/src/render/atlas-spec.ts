import type { Mesh } from './mesh.ts';
import * as S from './structures.ts';
import { workerMesh } from './units.ts';
import type { InkOpts } from './ink.ts';

/** Что запекается заранее в PNG-атлас (npm run assets). Боевые машины печёт Web Worker по проекту. */
export const BAKE = 40;                 // пикселей на игровую единицу
export const HEAD_DIRS = 24, DISH_DIRS = 16, WORKER_DIRS = 16, WORKER_FRAMES = 3, FLAG_FRAMES = 6, WRECK_DIRS = 4, TREES = 8, ROCKS = 8;
export const FACE: [number, number] = [0.7, Math.PI - 0.7]; // разворот построек сторон относительно экрана
export const SCAFFOLD = [1.7, 2.4, 3.6];
export interface Job { key: string; sheet: string; mesh: () => Mesh; opts: InkOpts }
const world = { scale: BAKE, ss: 3 };
const TAU = Math.PI * 2;

export function atlasJobs(): Job[] {
  const out: Job[] = [];
  const add = (key: string, sheet: string, mesh: () => Mesh, opts: Omit<InkOpts, 'scale'> & { scale?: number }): void => { out.push({ key, sheet, mesh, opts: { ...world, ...opts } }); };
  for (const s of [0, 1] as const) {
    const st = { yaw: FACE[s], view: 0 };
    add(`hq${s}`, 'base', () => S.hqMesh(s), st); add(`factory${s}`, 'base', () => S.factoryMesh(s), st); add(`power${s}`, 'base', () => S.powerMesh(s), st);
    add(`turret${s}`, 'base', () => S.turretBase(s, false), st); add(`artillery${s}`, 'base', () => S.turretBase(s, true), st); add(`dock${s}`, 'base', () => S.dockMesh(s), st);
    add(`radar${s}`, 'base', () => S.radarMesh(s), st); add(`relay${s}`, 'base', () => S.relayMesh(s), st); add(`lab${s}`, 'base', () => S.labMesh(s), st);
    for (let i = 0; i < FLAG_FRAMES; i++) add(`flag${s}_${i}`, 'moving', () => S.flagMesh(s, (i / FLAG_FRAMES) * TAU), { yaw: 0.2, view: 0, shadow: false });
    for (let d = 0; d < HEAD_DIRS; d++) { const yaw = (d / HEAD_DIRS) * TAU; add(`headT${s}_${d}`, 'moving', () => S.turretHead(s, 'turret'), { yaw, view: 0, shadow: false }); add(`headA${s}_${d}`, 'moving', () => S.turretHead(s, 'artillery'), { yaw, view: 0, shadow: false }); }
    for (let d = 0; d < DISH_DIRS; d++) { const yaw = (d / DISH_DIRS) * TAU; add(`dishH${s}_${d}`, 'moving', () => S.dishMesh(s, 1.25, S.DISH_Z.hq), { yaw, view: 0, shadow: false, ss: 2 }); add(`dishR${s}_${d}`, 'moving', () => S.dishMesh(s, 1.15, S.DISH_Z.radar), { yaw, view: 0, shadow: false, ss: 2 }); }
    for (const [li, l] of (['none', 'metal', 'crystal'] as const).entries()) for (let d = 0; d < WORKER_DIRS; d++) for (let f = 0; f < WORKER_FRAMES; f++) add(`worker${s}_${li}_${d}_${f}`, 'moving', () => workerMesh(s, l, f), { yaw: (d / WORKER_DIRS) * TAU, view: 0, ss: 2 });
    for (let z = 0; z < 3; z++) for (let d = 0; d < WRECK_DIRS; d++) add(`wreck${s}_${z}_${d}`, 'nature', () => S.wreckMesh(s, z), { yaw: (d / WRECK_DIRS) * TAU + 0.3, view: 0 });
  }
  for (const [i, r] of SCAFFOLD.entries()) add(`scaffold${i}`, 'base', () => S.scaffoldMesh(r), { yaw: 0.7, view: 0 });
  for (const k of ['metal', 'crystal'] as const) for (let l = 0; l < 3; l++) add(`${k}${l}`, 'nature', () => S.depositMesh(k, l), { yaw: 0.5, view: 0 });
  for (let v = 0; v < TREES; v++) add(`tree${v}`, 'nature', () => S.treeMesh(v), { yaw: v, view: 0, dust: 0.15 });
  for (let v = 0; v < ROCKS; v++) add(`rock${v}`, 'nature', () => S.rockMesh(v), { yaw: v * 1.3, view: 0, dust: 0.25 });
  const flat = { shadow: false, dust: 0, view: 0, ground: false };
  for (const n of ['metal', 'gear', 'energy', 'units', 'crystal', 'coin'] as const) add(`i_${n}`, 'ui', () => S.iconMesh(n), { ...flat, yaw: -0.5, elev: 0.4, scale: 30, outline: 1.7 });
  for (const n of ['armor', 'gun', 'engine', 'module', 'reactor', 'cooling'] as const) add(`i_${n}`, 'ui', () => S.iconMesh(n), { ...flat, yaw: -0.5, elev: 0.4, scale: 40, outline: 2 });
  for (const n of ['idle', 'blink', 'talk', 'think', 'alert'] as const) add(`face_${n}`, 'ui', () => S.portraitMesh(n), { ...flat, yaw: 0.35, elev: 0.12, scale: 92, outline: 2.6 });
  for (const n of ['factory', 'power', 'turret', 'dock', 'radar', 'relay', 'lab'] as const) add(`b_${n}`, 'ui', () => n === 'factory' ? S.factoryMesh(0) : n === 'power' ? S.powerMesh(0) : n === 'turret' ? S.turretBase(0, false) : n === 'dock' ? S.dockMesh(0) : n === 'radar' ? S.radarMesh(0) : n === 'relay' ? S.relayMesh(0) : S.labMesh(0), { yaw: 0.7, view: 0, shadow: false, scale: n === 'factory' ? 11 : n === 'turret' ? 25 : 16, outline: 1 });
  return out;
}
