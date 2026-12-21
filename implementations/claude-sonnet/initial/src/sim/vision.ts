import type { World, Team } from './types.ts';
import { MAP_W, MAP_H, T_FOREST } from './types.ts';
import { BUILDINGS } from './data.ts';
import { idx, inb } from './map.ts';

// Precomputed ray tables per integer radius: each ray is a list of cell offsets from the centre cell.
const RAY_CACHE = new Map<number, Int16Array[]>();
function rays(r: number): Int16Array[] {
  let t = RAY_CACHE.get(r);
  if (t) return t;
  t = [];
  const n = Math.ceil(2 * Math.PI * r * 1.1);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const pts: number[] = [];
    let lx = 0, ly = 0;
    for (let s = 0.5; s <= r + 0.01; s += 0.5) {
      const dx = Math.round(ca * s - 0.0001), dy = Math.round(sa * s - 0.0001);
      if (dx === lx && dy === ly) continue;
      lx = dx; ly = dy;
      pts.push(dx, dy);
    }
    t.push(Int16Array.from(pts));
  }
  RAY_CACHE.set(r, t);
  return t;
}

function cast(cells: Uint8Array, vis: Uint8Array, x: number, y: number, r: number): void {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (inb(cx, cy)) vis[idx(cx, cy)] = 2;
  const R = Math.max(1, Math.ceil(r));
  for (const ray of rays(R)) {
    for (let i = 0; i < ray.length; i += 2) {
      const nx = cx + ray[i], ny = cy + ray[i + 1];
      if (nx < 0 || ny < 0 || nx >= MAP_W || ny >= MAP_H) break;
      const j = ny * MAP_W + nx;
      vis[j] = 2;
      if (cells[j] === T_FOREST) break;
    }
  }
}

export function updateVision(w: World): void {
  const bcache: Map<number, number[]> = (w.cache.bvis ??= new Map());
  for (const team of [0, 1] as Team[]) {
    const vis = w.vis[team];
    for (let i = 0; i < vis.length; i++) if (vis[i] === 2) vis[i] = 1;
    for (const b of w.buildings) {
      if (b.team !== team || !b.built) continue;
      const r = BUILDINGS[b.kind].vision;
      let key = bcache.get(b.id);
      if (!key) {
        const tmp = new Uint8Array(MAP_W * MAP_H);
        cast(w.map.cells, tmp, b.x, b.y, r);
        key = [];
        for (let i = 0; i < tmp.length; i++) if (tmp[i]) key.push(i);
        bcache.set(b.id, key);
      }
      for (const i of key) vis[i] = 2;
    }
    for (const u of w.units) {
      if (u.team !== team) continue;
      cast(w.map.cells, vis, u.x, u.y, u.stats.vision);
    }
  }
  // intel memory
  for (const team of [0, 1] as Team[]) {
    const intel = w.intel[team], vis = w.vis[team];
    for (const u of w.units) {
      if (u.team === team) continue;
      if (vis[idx(Math.floor(u.x), Math.floor(u.y))] !== 2) continue;
      intel.seen.set(u.id, {
        cls: u.kind === 'harvester' ? 'harv' : u.stats.cls, roles: u.stats.roles, x: u.x, y: u.y, t: w.time, hp: u.hp,
        weapon: u.kind === 'harvester' ? 'none' : u.design.weapon, wkind: u.kind === 'harvester' ? 'none' : u.stats.wkind, dps: u.stats.dps,
      });
      intel.lastContact = w.time;
    }
    for (const b of w.buildings) {
      if (b.team === team) continue;
      if (vis[idx(Math.floor(b.x), Math.floor(b.y))] !== 2 && w.fog) continue;
      intel.buildingsSeen.set(b.id, { kind: b.kind, x: b.x, y: b.y, t: w.time, built: b.built });
    }
    if (w.time % 5 < 0.25) for (const [id, s] of intel.seen) if (w.time - s.t > 90) intel.seen.delete(id);
    for (const [id] of intel.seen) if (!(w.cache.units as Map<number, unknown>).has(id)) intel.seen.delete(id);
  }
}

export function hasRadar(w: World, team: Team): boolean {
  return w.buildings.some(b => b.team === team && b.kind === 'radar' && b.built);
}
