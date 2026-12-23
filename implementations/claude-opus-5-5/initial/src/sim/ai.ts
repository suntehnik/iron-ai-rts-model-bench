/**
 * Rule-based commander + engineer. Used for the AI opponent, for headless
 * balance matches (playing the player side) and as a fallback when the AI
 * budget is exhausted. It only sees intel (spotted enemy designs) and emits the
 * same structured actions as the LLM agents.
 */
import { Action, applyAction } from '../agents/actions';
import { BUILDINGS } from './buildings';
import type { Doctrine } from './levels';
import { Design, DesignStats, WEAPONS, calcStats, damageAfterArmor, designSig, validateDesign, costValue } from './parts';
import type { Team, World } from './world';

export const AI_DECISION_INTERVAL = 8; // seconds — same limit as LLM agents (section 10)

const TEMPLATES: Design[] = [
  { name: 'Оса', chassis: 'light', armor: 'light', weapon: 'mg', drive: 'wheels', modules: [] },
  { name: 'Искра', chassis: 'light', armor: 'none', weapon: 'laser', drive: 'wheels', modules: ['cooler'] },
  { name: 'Жало', chassis: 'light', armor: 'light', weapon: 'laser', drive: 'wheels', modules: ['cooler'] },
  { name: 'Таран', chassis: 'medium', armor: 'heavy', weapon: 'cannon', drive: 'tracks', modules: [] },
  { name: 'Шмель', chassis: 'medium', armor: 'light', weapon: 'mg', drive: 'wheels', modules: ['cooler'] },
  { name: 'Снайпер', chassis: 'medium', armor: 'light', weapon: 'longcannon', drive: 'tracks', modules: [] },
  { name: 'Бастион', chassis: 'heavy', armor: 'heavy', weapon: 'cannon', drive: 'tracks', modules: [] },
  { name: 'Гром', chassis: 'heavy', armor: 'light', weapon: 'longcannon', drive: 'tracks', modules: ['cooler'] },
  { name: 'Гаубица', chassis: 'heavy', armor: 'light', weapon: 'howitzer', drive: 'tracks', modules: [] },
  { name: 'Плазма', chassis: 'medium', armor: 'reactive', weapon: 'plasma', drive: 'tracks', modules: ['cooler'] },
  { name: 'Рельса', chassis: 'heavy', armor: 'reactive', weapon: 'railgun', drive: 'tracks', modules: ['cooler'] },
];

/** Analytic one-on-one value of design a vs b, per unit of cost. >1 means a is favoured. */
export function matchup(a: Design, sa: DesignStats, b: Design, sb: DesignStats): number {
  const wa = WEAPONS[a.weapon],
    wb = WEAPONS[b.weapon];
  const dutyA = sa.sustainedDps / sa.dps,
    dutyB = sb.sustainedDps / sb.dps;
  const dpsA = (damageAfterArmor(wa.dmg, sb.armor, wa.pierce) / wa.cooldown) * dutyA;
  const dpsB = (damageAfterArmor(wb.dmg, sa.armor, wb.pierce) / wb.cooldown) * dutyB;
  const ttkA = sb.hp / Math.max(0.1, dpsA); // time for a to kill b
  const ttkB = sa.hp / Math.max(0.1, dpsB);
  // range advantage: free shots while closing distance
  const gap = sa.range - sb.range;
  const closing = Math.max(0.3, gap > 0 ? sb.speed : sa.speed);
  const freeTime = Math.abs(gap) / closing;
  let ratio = gap > 0 ? ttkB / Math.max(0.1, ttkA - freeTime * 0.6) : Math.max(0.1, ttkB - freeTime * 0.6) / ttkA;
  ratio = Math.max(0.05, Math.min(20, ratio));
  const costRatio = costValue(sb.cost) / costValue(sa.cost);
  // Lanchester: value scales with square of numbers => cost ratio squared
  return ratio * costRatio * costRatio;
}

export class RuleAI {
  private nextDecision: number;
  private lastDesignT = -999;
  private lostRecently = 0;
  private hqAttackedT = -999;
  log: string[] = [];
  enabled = true;
  /** whether this AI manages tactics/design (false when an LLM agent owns that role) */
  manageDesign = true;
  manageTactics = true;
  manageEconomy = true;
  /** scale attack waves with the spotted enemy army */
  adaptiveRally = true;

  constructor(
    public world: World,
    public team: Team,
    public doctrine: Doctrine = 'balanced',
  ) {
    this.nextDecision = 2 + team * 0.5;
    world.listeners.push((e) => {
      if (e.team !== team) return;
      if (e.type === 'unit_lost') this.lostRecently++;
      if (e.type === 'hq_attacked') this.hqAttackedT = world.t;
    });
  }

  update() {
    if (!this.enabled || this.world.over) return;
    if (this.world.t < this.nextDecision) return;
    this.nextDecision = this.world.t + AI_DECISION_INTERVAL;
    const actions = this.decide();
    for (const a of actions) {
      const r = applyAction(this.world, this.team, a);
      if (r.applied.length || r.failed.length) this.log.push(`${this.world.t.toFixed(0)}s ${[...r.applied, ...r.failed].join(' ')}`);
    }
    if (this.log.length > 40) this.log.splice(0, this.log.length - 40);
  }

  decide(): Action[] {
    const w = this.world;
    const tm = w.teams[this.team];
    const out: Action[] = [];
    const robots = w.robots(this.team).filter((u) => !u.garrison);
    const workers = w.workers(this.team);
    const sites = w.buildings.filter((b) => b.team === this.team && b.built < 1);
    const hq = w.hq(this.team);
    const count = (type: string) => w.buildings.filter((b) => b.team === this.team && b.type === type).length;

    if (this.manageEconomy && hq) {
      const wantWorkers = Math.min(10, 6 + Math.floor(w.t / 120));
      if (workers.length + hq.trainQueue < wantWorkers && tm.metal >= 60) out.push({ type: 'train_workers', count: 1 });
      const factories = count('factory');
      if (sites.length < 2 && (factories === 0 || (factories === 1 && tm.metal > 900 && w.t > 240)) && !sites.some((x) => x.type === 'factory') && tm.metal >= 220 && tm.comp >= 30) {
        out.push({ type: 'build', building: 'factory', place: 'base' });
      } else if (sites.length < 2) {
        const margin = tm.powerSupply - tm.powerDemand;
        const powerSite = sites.some((s) => s.type === 'power');
        const capped = w.pop(this.team) >= w.popCap(this.team) - 4;
        if (!powerSite && (tm.powerEff < 0.98 || margin < 12 || capped) && tm.metal >= 100) out.push({ type: 'build', building: 'power', place: 'base' });
        else if (tm.unlocks.includes('turret') && count('turret') < Math.min(3, 1 + Math.floor(w.t / 240)) && w.t > 70 && tm.metal >= 220 && tm.comp >= 40) out.push({ type: 'build', building: 'turret', place: this.doctrine === 'aggressive' ? 'forward' : 'base' });
        else if (tm.unlocks.includes('dock') && count('dock') < 1 && w.t > 140 && tm.metal >= 240) out.push({ type: 'build', building: 'dock', place: 'base' });
        else if (tm.unlocks.includes('lab') && count('lab') < 1 && w.t > 200 && tm.metal >= 320 && tm.crystal >= 40 && tm.comp >= 80) out.push({ type: 'build', building: 'lab', place: 'base' });
      }
    }

    if (this.manageDesign && (w.t - this.lastDesignT > 35 || this.lastDesignT < 0)) {
      const d = this.chooseDesign();
      if (d && designSig(d) !== designSig(w.activeDesign(this.team))) {
        out.push({ type: 'propose_design', name: d.name, chassis: d.chassis, armor: d.armor, weapon: d.weapon, drive: d.drive, modules: d.modules });
        const cost = calcStats(d, tm.available);
        out.push({ type: 'set_batch', size: cost.buildTime > 9 ? 2 : cost.buildTime > 6 ? 3 : 4 });
      }
      this.lastDesignT = w.t;
    }

    if (this.manageTactics) {
      const enemySeen = [...tm.intel.values()].filter((e) => w.t - e.lastSeen < 30).reduce((s, e) => s + e.seenNow, 0);
      const underAttack = w.t - this.hqAttackedT < 20;
      // waves scale with the enemy force that was actually seen (intel only)
      const seenArmy = [...tm.intel.values()].filter((e) => w.t - e.lastSeen < 60).reduce((s, e) => s + e.maxSeen, 0);
      const baseRally = this.doctrine === 'aggressive' ? 3 : this.doctrine === 'defensive' ? 7 : 5;
      const rally = this.adaptiveRally ? Math.min(12, Math.max(baseRally, Math.round(seenArmy * 0.8))) : baseRally;
      let stance: Action & { type: 'set_tactics' } = { type: 'set_tactics', stance: 'advance', rallySize: rally, retreatHp: count('dock') ? 0.3 : 0.15, engage: 'close', target: 'nearest' };
      if (underAttack && robots.length < enemySeen + 2) stance = { ...stance, stance: 'defend' };
      else if (this.doctrine === 'defensive' && robots.length < 8) stance = { ...stance, stance: 'hold' };
      else if (this.lostRecently >= 6 && robots.length < 3) stance = { ...stance, stance: 'defend' };
      const ranged = robots.filter((u) => (u.stats?.range ?? 0) >= 13).length;
      if (ranged > robots.length / 2) stance.engage = 'max_range';
      const enemyArt = [...tm.intel.values()].some((e) => WEAPONS[e.design.weapon].range >= 13 && w.t - e.lastSeen < 40);
      if (enemyArt) stance.target = 'artillery';
      const cur = tm.tactics;
      if (cur.stance !== stance.stance || cur.engage !== stance.engage || cur.target !== stance.target || cur.rallySize !== stance.rallySize || cur.retreatHp !== stance.retreatHp) out.push(stance);
      if (w.t % 60 < AI_DECISION_INTERVAL) this.lostRecently = Math.max(0, this.lostRecently - 3);
    }
    void BUILDINGS;
    return out;
  }

  chooseDesign(): Design | null {
    const w = this.world;
    const tm = w.teams[this.team];
    const av = tm.available;
    const cands = TEMPLATES.filter((d) => validateDesign(d, av).length === 0);
    if (!cands.length) return null;
    const seen = [...tm.intel.values()].filter((e) => w.t - e.lastSeen < 90);
    if (!seen.length) {
      // opening: counter the standard starter design (public knowledge), flavoured by doctrine
      const pref = this.doctrine === 'aggressive' ? ['Таран', 'Жало'] : this.doctrine === 'defensive' ? ['Таран', 'Снайпер', 'Жало'] : ['Таран', 'Жало', 'Оса'];
      for (const n of pref) {
        const d = cands.find((c) => c.name === n);
        if (d) return d;
      }
      return cands[0];
    }
    let best = cands[0];
    let bs = -Infinity;
    for (const c of cands) {
      const sc = calcStats(c, av);
      // affordability: don't pick designs we cannot pay crystals for
      if (sc.cost.crystal > tm.crystal + 20) continue;
      let score = 0;
      let wsum = 0;
      for (const e of seen) {
        const se = calcStats(e.design, av);
        const weight = e.maxSeen + 1;
        score += Math.log(matchup(c, sc, e.design, se)) * weight;
        wsum += weight;
      }
      score /= wsum;
      if (score > bs) {
        bs = score;
        best = c;
      }
    }
    return best;
  }
}
