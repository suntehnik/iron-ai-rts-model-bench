// Electric power, the component line, miner replacement at the HQ.
import { BUILDINGS, HQ_POWER, PLANT_POWER } from './buildings.ts';
import type { Side, World } from './types.ts';
import { DT, MINER, hqOf, notify, spawnMiner } from './world.ts';

export const MINER_POWER = 8;
export const CONVERTER_POWER = 20;
export const CONVERT_RATE = 3;
export const METAL_PER_COMP = 2;
const CONVERT_FLOOR = 70;

export function updateEconomy(w: World): void {
  for (const s of [0, 1] as const) {
    const st = w.sides[s];
    let supply = 0;
    let demand = 0;
    for (const b of w.buildings) {
      if (b.side !== s || b.progress < 1) continue;
      if (b.type === 'hq') supply += HQ_POWER;
      else if (b.type === 'power') supply += PLANT_POWER;
      else if (b.type === 'factory') {
        const f = st.factories.find((f) => f.buildingId === b.id);
        if (f?.batch && !st.productionPaused) demand += BUILDINGS.factory.power;
      } else if (b.type === 'dock') demand += b.repairing ? BUILDINGS.dock.power : 0;
      else demand += BUILDINGS[b.type].power;
    }
    let miners = 0;
    let supplyUsed = 0;
    for (const u of w.units) {
      if (u.side !== s) continue;
      if (u.role === 'miner') miners++;
      supplyUsed += u.stats.supply;
    }
    demand += miners * MINER_POWER;
    const converting = st.comp < st.compTarget && st.metal > CONVERT_FLOOR;
    if (converting) demand += CONVERTER_POWER;
    st.powerSupply = supply;
    st.powerDemand = demand;
    st.powerRatio = demand <= supply ? 1 : supply / demand;
    st.supplyUsed = supplyUsed;
    if (st.powerRatio < 0.99 && w.tick > 100) notify(w, s, 'powerLow', undefined, 30);

    if (converting) {
      const made = Math.min(CONVERT_RATE * DT * st.powerRatio, st.compTarget - st.comp, (st.metal - CONVERT_FLOOR) / METAL_PER_COMP);
      st.comp += made;
      st.metal -= made * METAL_PER_COMP;
    }

    // replace miners; a free one arrives when none are left
    const hq = hqOf(w, s);
    if (!hq) continue;
    const free = miners === 0;
    if ((miners < st.minerTarget || free) && (st.minerProgress > 0 || free || (st.metal >= MINER.metal && st.supplyUsed < st.supplyCap))) {
      if (st.minerProgress === 0) {
        if (free) notify(w, s, 'freeMiner', undefined, 15);
        else st.metal -= MINER.metal;
      }
      st.minerProgress += (DT * Math.max(free ? 1 : st.powerRatio, 0.25)) / MINER.buildSec;
      if (st.minerProgress >= 1) {
        st.minerProgress = 0;
        spawnMiner(w, s, hq.x + (s ? -5 : 5), hq.y + 2);
      }
    }
  }
}

export function canPay(w: World, side: Side, cost: { metal: number; comp: number; crystals: number }): boolean {
  const st = w.sides[side];
  return st.metal >= cost.metal && st.comp >= cost.comp && st.crystals >= cost.crystals;
}

export function pay(w: World, side: Side, cost: { metal: number; comp: number; crystals: number }, sign = 1): void {
  const st = w.sides[side];
  st.metal -= cost.metal * sign;
  st.comp -= cost.comp * sign;
  st.crystals -= cost.crystals * sign;
}
