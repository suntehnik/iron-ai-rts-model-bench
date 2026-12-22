// Fog of war: each side sees only through its own machines and buildings.
import { BUILDINGS } from './buildings.ts';
import { cellOf, visibleFrom } from './grid.ts';
import { designKey, cloneDesign } from './design.ts';
import type { Side, World, SeenDesign } from './types.ts';
import { notify } from './world.ts';

export function canSee(w: World, side: Side, x: number, y: number): boolean {
  return !w.fogOn || w.sides[side].visible[cellOf(x, y)] === 1;
}

/** Buildings are visible if any part of the footprint is. */
export function canSeeArea(w: World, side: Side, x: number, y: number, half: number): boolean {
  if (!w.fogOn) return true;
  return (
    canSee(w, side, x, y) || canSee(w, side, x - half - 0.5, y) || canSee(w, side, x + half + 0.5, y) ||
    canSee(w, side, x, y - half - 0.5) || canSee(w, side, x, y + half + 0.5)
  );
}

export function updateVision(w: World): void {
  for (const s of [0, 1] as const) {
    const st = w.sides[s];
    const vis = st.visible;
    if (!w.fogOn) {
      vis.fill(1);
      st.explored.fill(1);
    } else {
      vis.fill(0);
      const seenFrom = new Set<number>();
      const look = (x: number, y: number, r: number) => {
        const cell = cellOf(x, y);
        const key = cell * 64 + Math.round(r);
        if (seenFrom.has(key)) return;
        seenFrom.add(key);
        const list = visibleFrom(w.grid, cell, r);
        for (let i = 0; i < list.length; i++) vis[list[i]] = 1;
      };
      for (const u of w.units) if (u.side === s && u.hp > 0) look(u.x, u.y, u.stats.sight);
      for (const b of w.buildings)
        if (b.side === s) look(b.x, b.y, b.progress >= 1 ? BUILDINGS[b.type].sight : 8);
      for (let i = 0; i < vis.length; i++) if (vis[i]) st.explored[i] = 1;
    }
    updateIntel(w, s);
  }
}

function updateIntel(w: World, s: Side) {
  const st = w.sides[s];
  const now = new Map<string, SeenDesign>();
  let army = 0;
  for (const u of w.units) {
    if (u.side === s || u.role !== 'combat' || !u.design || u.hp <= 0) continue;
    army++;
    if (!canSee(w, s, u.x, u.y)) continue;
    const key = designKey(u.design);
    const e = now.get(key);
    if (e) e.count++;
    else now.set(key, { design: u.design, key, count: 1, lastSeen: w.time });
  }
  for (const [key, e] of now) {
    const old = st.intel.get(key);
    if (!old) {
      notify(w, s, st.intel.size === 0 ? 'firstContact' : 'newModel', { key }, 3);
      st.intel.set(key, { ...e, design: cloneDesign(e.design) });
    } else {
      // keep the larger figure while contact lasts, reset after a gap
      old.count = w.time - old.lastSeen > 6 ? e.count : Math.max(old.count, e.count);
      old.lastSeen = w.time;
    }
  }
  const radar = w.buildings.some((b) => b.side === s && b.type === 'radar' && b.progress >= 1);
  if (radar && st.powerRatio > 0.5) {
    const enemy = w.sides[(1 - s) as Side];
    const batch = enemy.factories.find((f) => f.batch)?.batch;
    st.radarIntel = { army, building: batch ? cloneDesign(batch.design) : null };
  } else st.radarIntel = null;
}
