// Factories build in batches. A batch freezes its design: later changes apply to the next one.
import { BUILDINGS } from './buildings.ts';
import { cloneDesign, computeStats, validateDesign } from './design.ts';
import { canPay, pay } from './economy.ts';
import type { Factory, Side, World } from './types.ts';
import { DT, designRules, notify, spawnUnit } from './world.ts';
import { releaseWaves } from './units.ts';

export function startBatch(w: World, s: Side, f: Factory): boolean {
  const st = w.sides[s];
  const rules = designRules(w, s);
  for (let k = 0; k < st.plan.length; k++) {
    const entry = st.plan[(f.planIndex + k) % st.plan.length];
    const design = st.designs[entry.slot];
    if (!design || entry.count <= 0 || validateDesign(design, rules).length) continue;
    f.planIndex = (f.planIndex + k) % st.plan.length;
    f.batch = { slot: entry.slot, design: cloneDesign(design), size: entry.count, done: 0, started: w.time };
    f.progress = 0;
    f.unitPaid = false;
    notify(w, s, 'batchStarted', { slot: entry.slot, count: entry.count }, 0.5);
    return true;
  }
  f.blocked = 'invalid';
  return false;
}

/** Drop the current batch; an already paid machine is refunded in full. */
export function abortBatch(w: World, s: Side, f: Factory): void {
  if (f.batch && f.unitPaid) pay(w, s, computeStats(f.batch.design, designRules(w, s)).cost, -1);
  f.batch = null;
  f.progress = 0;
  f.unitPaid = false;
}

export function updateProduction(w: World): void {
  for (const s of [0, 1] as const) {
    const st = w.sides[s];
    for (const f of st.factories) {
      const b = w.byId.get(f.buildingId);
      if (!b || b.kind !== 'building' || b.progress < 1 || st.productionPaused) continue;
      f.blocked = 'none';
      if (!f.batch && !startBatch(w, s, f)) continue;
      const batch = f.batch!;
      const stats = computeStats(batch.design, designRules(w, s));
      if (!f.unitPaid) {
        if (st.supplyUsed + stats.supply > st.supplyCap) {
          f.blocked = 'supply';
          continue;
        }
        if (!canPay(w, s, stats.cost)) {
          f.blocked = 'resources';
          if (w.tick > 200) notify(w, s, 'noResources', undefined, 45);
          continue;
        }
        pay(w, s, stats.cost);
        f.unitPaid = true;
        st.supplyUsed += stats.supply;
      }
      f.progress += (DT * st.powerRatio) / stats.buildSec;
      if (f.progress >= 1) {
        const half = BUILDINGS.factory.half;
        // out of the conveyor, mirrored so that neither side gets a shorter way to the front
        const lane = (batch.done % 3) - 1;
        const u = spawnUnit(w, s, batch.slot, batch.design, b.x + (s ? -lane : lane), b.y + half + 1.6);
        u.heading = u.aim = s ? Math.PI : 0;
        st.stats.produced++;
        batch.done++;
        f.progress = 0;
        f.unitPaid = false;
        if (batch.done >= batch.size) {
          f.batch = null;
          f.planIndex = (f.planIndex + 1) % st.plan.length;
        }
      }
    }
    releaseWaves(w, s);
  }
}
