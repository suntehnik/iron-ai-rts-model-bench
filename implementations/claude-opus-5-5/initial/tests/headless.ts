import { World } from '../src/sim/world';
import { getLevel } from '../src/sim/levels';
import { RuleAI } from '../src/sim/ai';

export interface MatchResult { level: number; seed: number; winner: number; time: number; p0: { mined: number; kills: number; losses: number; batches: number }; p1: { mined: number; kills: number; losses: number; batches: number }; ms: number }

/** Headless match: rule-based commander plays both sides. */
export function runMatch(levelId: number, seed: number, maxTime = 1500, fair = false): MatchResult {
  const t0 = Date.now();
  const lv = getLevel(levelId);
  const w = new World({ level: lv, seed, fair });
  const ai0 = new RuleAI(w, 0, 'balanced');
  const ai1 = new RuleAI(w, 1, fair ? 'balanced' : lv.doctrine);
  while (!w.over && w.t < maxTime) {
    ai0.update();
    ai1.update();
    w.step();
  }
  const pick = (i: 0 | 1) => ({ mined: Math.round(w.teams[i].stats.mined), kills: w.teams[i].stats.kills, losses: w.teams[i].stats.losses, batches: w.teams[i].stats.batches });
  return { level: levelId, seed, winner: w.winner, time: Math.round(w.t), p0: pick(0), p1: pick(1), ms: Date.now() - t0 };
}
