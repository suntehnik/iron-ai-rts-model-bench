// Deterministic simulation step. No rendering, no network, no randomness outside the seeded RNG.
import { TICK_RATE, buildingsOf, unitsOf } from './world.js';
import { updateSideEconomy, updateRepairs } from './production.js';
import { updateVisibility, thinkBot, updateCombat } from './combat.js';
import { moveUnit, processPathQueue, checkStuck, separate } from './move.js';
import { runRuleAI } from './ai.js';

export const AI_INTERVAL = 10; // seconds between commander decisions (both sides)

export function step(st, dt = 1 / TICK_RATE) {
  if (st.result) return;
  st.tick++;
  st.time += dt;
  st.unitIndex = new Map();
  for (const u of st.units) if (!u.dead) st.unitIndex.set(u.id, u);
  for (const side of [0, 1]) {
    updateSideEconomy(st, side, dt);
    const s = st.sides[side];
    if (s.isRuleAI && st.time >= s.aiNextThink) { s.aiNextThink = st.time + AI_INTERVAL; runRuleAI(st, side); }
  }
  if (st.tick % 4 === 0) updateVisibility(st);
  for (const u of st.units) if (!u.dead && u.kind === 'bot' && (st.tick + u.thinkOffset) % 5 === 0) thinkBot(st, u);
  processPathQueue(st, 8);
  for (const u of st.units) {
    if (u.dead) continue;
    const px = u.x, py = u.y;
    moveUnit(st, u, dt);
    // Long-barrel weapons (range >= 10) need a stable platform: 0.6 s without moving.
    u.still = Math.hypot(u.x - px, u.y - py) > 1e-6 ? 0 : (u.still || 0) + dt;
    checkStuck(st, u, 25);
  }
  separate(st);
  updateCombat(st, dt);
  updateRepairs(st, 0, dt);
  updateRepairs(st, 1, dt);
  if (st.tick % 20 === 0) st.units = st.units.filter((u) => !u.dead);
  for (const e of st.effects) e.t += dt;
  if (st.tick % 10 === 0) st.effects = st.effects.filter((e) => e.t < e.dur);
}

/** Run the simulation until it ends or maxSeconds pass. Returns summary. */
export function runHeadless(st, maxSeconds = 1800, onTick) {
  const dt = 1 / TICK_RATE;
  const maxTicks = Math.ceil(maxSeconds * TICK_RATE);
  while (!st.result && st.tick < maxTicks) {
    step(st, dt);
    if (onTick && st.tick % 20 === 0) onTick(st);
  }
  return summarize(st);
}

export function summarize(st) {
  const s0 = st.sides[0], s1 = st.sides[1];
  return {
    winner: st.result ? st.result.winner : null, time: st.time,
    units: [unitsOf(st, 0).length, unitsOf(st, 1).length],
    bots: [unitsOf(st, 0, 'bot').length, unitsOf(st, 1, 'bot').length],
    workers: [unitsOf(st, 0, 'worker').length, unitsOf(st, 1, 'worker').length],
    built: [s0.stats.built, s1.stats.built], lost: [s0.stats.lost, s1.stats.lost],
    metalGathered: [Math.round(s0.stats.metalGathered), Math.round(s1.stats.metalGathered)],
    buildings: [buildingsOf(st, 0).length, buildingsOf(st, 1).length],
  };
}
