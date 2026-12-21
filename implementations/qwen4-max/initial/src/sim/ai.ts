/** Rule-based commander. Uses only spotted intel when fog is on (brief 11). */
import { World } from './world';
import type { Design, ChassisId } from './catalog';
import { computeStats } from './catalog';
import type { BuildingType } from './actions';

const PRESETS: Record<string, Design> = {
  swarm:  { chassis: 'light', armor: 'plates', weapon: 'blaster', engine: 'turbo', module: 'none' },
  line:   { chassis: 'medium', armor: 'reinforced', weapon: 'blaster', engine: 'std', module: 'none' },
  sniper: { chassis: 'medium', armor: 'reinforced', weapon: 'cannon', engine: 'std', module: 'none' },
  tank:   { chassis: 'heavy', armor: 'heavy', weapon: 'cannon', engine: 'turbo', module: 'cooler' },
  arty:   { chassis: 'medium', armor: 'plates', weapon: 'howitzer', engine: 'turbo', module: 'radar' },
};

export class RuleAI {
  private designT = 8;
  private prodT = 1;
  private tacT = 2;
  private buildT = 12;
  private lostAtLast = 0;
  private lastPick = 'sniper';
  private raiding = false;

  constructor(private doctrine: 'none' | 'defensive' | 'aggressive' = 'none', private aggression = 1) {}

  update(w: World, side: number) {
    const s = w.sides[side];
    const dt = 0.5;
    this.designT -= dt; this.prodT -= dt; this.tacT -= dt; this.buildT -= dt;
    const army = w.army(side);
    const workers = w.workers(side);
    const enemy = 1 - side;

    // economy
    if (this.prodT <= 0) {
      this.prodT = 2;
      if (workers.length < s.workerTarget && s.metal >= 60) {
        const hq = w.hq(side);
        if (hq && !hq.queue.some(q => q.kind === 'worker')) w.applyAction(side, { type: 'production.workers', count: 1 });
      }
      const f = w.buildingAt('factory', side);
      const compUrgent = s.comp < 120 && s.metal > 300;
      if (f && (s.comp < 90 || compUrgent) && s.metal > 160 && !f.queue.some(q => q.kind === 'components')) {
        w.applyAction(side, { type: 'production.components', amount: s.metal > 400 ? 100 : 50 });
        if (compUrgent) return; // components before the next batch
      }
      const cap = Math.round((18 + w.level.id) * this.aggression);
      if (f && f.queue.length === 0 && army.length < cap) {
        const st = computeStats(s.design, w.level.crystals);
        const rich = s.metal > 350 ? 8 : s.batchSize;
        const size = Math.min(rich,
          Math.floor(s.metal / Math.max(1, st.cost.metal)),
          Math.floor(s.comp / Math.max(1, st.cost.comp)),
          st.cost.cry > 0 ? Math.floor(s.cry / st.cost.cry) : 99);
        if (size >= 2 || (size >= 1 && army.length < 4)) {
          w.applyAction(side, { type: 'production.batch', size: Math.max(1, size) });
        }
      }
    }

    // design adaptation
    if (this.designT <= 0) {
      this.designT = 20;
      const seen = w.fogEnabled
        ? [...s.lastSeen.values()].filter(r => r.kind === 'robot' && w.time - r.t < 25 && r.design)
        : w.army(enemy).map(u => ({ design: u.design!, t: w.time, kind: 'robot', x: u.x, y: u.y }));
      let long = 0, heavy = 0, light = 0;
      for (const r of seen) {
        const d = r.design!;
        if (d.weapon === 'cannon' || d.weapon === 'railgun' || d.weapon === 'howitzer') long++;
        if (d.chassis === 'heavy') heavy++;
        if (d.chassis === 'light') light++;
      }
      const lostDelta = s.lost - this.lostAtLast;
      this.lostAtLast = s.lost;
      // rock-paper-scissors: swarm closes on ranged, tank shrugs off swarm, sniper punishes slow masses
      let pick = this.lastPick;
      if (seen.length === 0) pick = 'sniper';
      else if (heavy > seen.length * 0.3) pick = 'swarm';
      else if (long > seen.length * 0.5) pick = 'swarm';
      else if (light > seen.length * 0.6) pick = 'sniper';
      else pick = 'sniper';
      if (lostDelta >= 3 && pick === this.lastPick) pick = pick === 'sniper' ? 'tank' : 'sniper';
      if (this.doctrine === 'defensive' && seen.length > 0) pick = heavy >= 2 ? 'sniper' : 'tank';
      if (this.doctrine === 'aggressive' && seen.length > 0 && long <= seen.length / 2) pick = 'swarm';
      // escalation: stalemate breaks toward heavier compositions or worker raids
      const ehq = w.hq(1 - side);
      if (w.time > 240 && ehq && ehq.hp >= ehq.maxHp * 0.98 && pick === 'line') pick = 'tank';
      // tier-2 upgrade when lab available
      if (w.tier2Unlocked(side) && w.level.crystals && s.cry >= 30 && heavy > 0) {
        const arty: Design = PRESETS.arty;
        if (w.validateAction(side, { type: 'design.set', design: arty }).ok) pick = 'arty';
      }
      const allowed = (d: Design) => s.allowedChassis.includes(d.chassis) && w.validateAction(side, { type: 'design.set', design: d }).ok;
      let design = PRESETS[pick];
      if (!allowed(design)) { design = PRESETS.line; pick = 'line'; }
      if (!allowed(design)) design = PRESETS.swarm;
      if (allowed(design)) {
        this.lastPick = pick;
        w.applyAction(side, { type: 'design.set', design });
      }
    }

    // tactics
    if (this.tacT <= 0) {
      this.tacT = 3;
      const hq = w.hq(side);
      const threat = hq ? [...s.lastSeen.values()].some(r => w.time - r.t < 8 && Math.hypot(r.x - hq.x, r.y - hq.y) < 22) : false;
      const ehqVisible = w.hq(1 - side);
      let threshold = this.doctrine === 'aggressive' ? 5 : this.doctrine === 'defensive' ? 10 : 6;
      if (w.time > 420) threshold = Math.min(threshold, 4); // late-game all-in
      const push = s.metal > 420 || (ehqVisible && ehqVisible.hp < ehqVisible.maxHp * 0.6);
      if (threat && army.length < 4 && !push) w.applyAction(side, { type: 'tactics.set', tactics: { stance: 'defend', guardWorkers: true } });
      else if (army.length >= threshold || push) w.applyAction(side, { type: 'tactics.set', tactics: { stance: 'attack', guardWorkers: threat } });
      else w.applyAction(side, { type: 'tactics.set', tactics: { stance: 'defend', guardWorkers: true } });
      if (this.doctrine === 'defensive') w.applyAction(side, { type: 'tactics.set', tactics: { rangeFactor: 1.0, retreatHp: 0.3 } });
      else if (s.lost - w.sides[1 - side].lost > 4) w.applyAction(side, { type: 'tactics.set', tactics: { retreatHp: 0.3 } });
    }

    // construction (stage 2)
    if (this.buildT <= 0) {
      this.buildT = 10;
      const available: BuildingType[] = side === 0 ? w.level.playerBuildings : w.level.enemyBuildings;
      const count = (t: BuildingType) => w.buildings.filter(b => b.side === side && b.type === t).length;
      // rebuild critical infrastructure
      if (!w.buildingAt('factory', side) && s.metal >= 150) w.applyAction(side, { type: 'build.place', building: 'factory', site: 'base' });
      if (!w.buildingAt('power', side) && s.metal >= 100) w.applyAction(side, { type: 'build.place', building: 'power', site: 'base' });
      const tryBuild = (t: BuildingType, site: string, max: number) => {
        if (!available.includes(t) || count(t) >= max) return false;
        const r = w.applyAction(side, { type: 'build.place', building: t, site });
        return r.ok;
      };
      if (w.level.id >= 2) tryBuild('turret', 'base', 2);
      if (w.level.id >= 3) tryBuild('dock', 'base', 1);
      if (w.level.id >= 4 && w.level.crystals) tryBuild('radar', 'base', 1);
      if (w.level.id >= 5) tryBuild('depot', 'forward', 1);
      if (w.level.id >= 6 && side === 0 && (w.time > 240 || (w.level.enemyArtillery && w.time > 100))) tryBuild('lab', 'base', 1);
      if (w.level.crystals && s.cry < 20) w.applyAction(side, { type: 'economy.crystalReserve', value: 60 });
    }
  }
}
