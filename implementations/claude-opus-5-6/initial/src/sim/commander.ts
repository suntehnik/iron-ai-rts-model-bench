import { BUILDINGS, type BuildingType, type Design } from './catalog.ts';
import { computeStats, designKey, duelScore, isValid, type Stats } from './design.ts';
import type { TacticalPlan } from './actions.ts';
import type { Doctrine } from './levels.ts';
import { Rng } from './rng.ts';
import type { Side, World } from './world.ts';

const D = (s: string): Design => {
  const [chassis, drive, engine, reactor, armorFront, armorSide, weapon, cooling, module] = s.split(' ') as [string, string, string, string, string, string, string, string, string];
  return { chassis, drive, engine, reactor, armorFront, armorSide, weapon, cooling, module };
};
/** Готовые проекты правилового конструктора: каждый силён против одних и уязвим к другим. */
export const TEMPLATES: Record<string, Design> = {
  scout: D('light wheels standard small light none mg none none'),
  hunter: D('light wheels standard small light none cannon none none'),
  burner: D('light wheels standard small light light flamer radiator none'),
  lancer: D('light wheels eco small light none laser none none'),
  infantry: D('medium wheels standard small light light mg none none'),
  brawler: D('medium tracks standard small heavy light cannon none none'),
  torch: D('medium tracks turbo medium heavy light flamer radiator none'),
  beamer: D('medium wheels standard medium light light laser radiator none'),
  sniper: D('medium tracks standard small light none longgun radiator none'),
  mortar: D('medium tracks standard small light none howitzer radiator none'),
  strider: D('medium legs standard small heavy light cannon none none'),
  bulwark: D('heavy tracks turbo medium heavy heavy cannon none none'),
  siege: D('heavy tracks turbo medium heavy light longgun radiator none'),
  inferno: D('heavy tracks turbo medium heavy heavy flamer radiator repair'),
  nova: D('medium legs standard medium heavy light plasma radiator none'),
  colossus: D('heavy legs turbo large reactive light plasma cryo none'),
  lance: D('heavy tracks turbo large heavy light railgun cryo none'),
};

/**
 * Правиловый командир. Видит только то, что разведано его стороной, и отдаёт те же структурированные действия,
 * что и LLM. Им играет противник, а в безголовых матчах — обе стороны.
 */
export class Commander {
  side: Side; doctrine: Doctrine; skill: number; rng: Rng;
  /** Проект и тактику решает LLM-генерал; правиловый командир ведёт только экономику и стройку. */
  delegated = false;
  private next = 4; private designT = -99; private planT = 0;
  constructor(side: Side, doctrine: Doctrine, skill: number, seed: number) { this.side = side; this.doctrine = doctrine; this.skill = skill; this.rng = new Rng(seed * 31 + side * 977 + 5); }

  update(w: World): void {
    if (w.time < this.next || w.winner >= 0) return;
    this.next = w.time + 10; // та же частота решений, что и предел для LLM
    this.economy(w); this.build(w);
    if (!this.delegated) { this.design(w); this.plan(w); }
  }

  private economy(w: World): void {
    const s = this.side, S = w.sides[s], t = w.time;
    let want = t < 60 ? 6 : t < 180 ? 7 : 8;
    if (w.deposits.some((d) => d.home === s && d.left < 900)) want = 9;
    if (w.count(s, 'relay', true)) want += 2;
    if (this.skill < 0.5) want = Math.min(want, 6);
    if (S.workerTarget !== want) w.apply(s, { type: 'set_workers', count: want });
    const need = computeStats(S.design, w.cfg.crystals);
    const comps = Math.max(80, Math.min(260, need.comps * 2.2 + 40));
    if (Math.abs(comps - S.compReserve) > 15) w.apply(s, { type: 'set_reserve', components: comps, crystals: w.cfg.crystals ? (w.cfg.labRequired ? 70 : 50) : 0 });
  }

  private build(w: World): void {
    const s = this.side, S = w.sides[s], has = (t: BuildingType): number => w.count(s, t);
    const can = (t: BuildingType, reserve: number): boolean => S.metal >= BUILDINGS[t].metal + reserve && w.buildCheck(s, t, 'base') === null;
    if (S.demand > S.supply * 0.97 && has('power') < 4 && can('power', 0)) { w.apply(s, { type: 'build', building: 'power', place: 'base' }); return; }
    const t = w.time, k = 1.6 - this.skill * 0.6, defensive = this.doctrine === 'defensive';
    if (t > (defensive ? 70 : 110) * k && has('turret') < 1 && can('turret', 40)) w.apply(s, { type: 'build', building: 'turret', place: 'base' });
    else if (t > 170 * k && has('dock') < 1 && can('dock', 60)) w.apply(s, { type: 'build', building: 'dock', place: 'base' });
    else if (w.cfg.labRequired && t > 150 && has('lab') < 1 && can('lab', 80)) w.apply(s, { type: 'build', building: 'lab', place: 'base', workers: 2 });
    else if (t > 200 * k && has('radar') < 1 && can('radar', 80)) w.apply(s, { type: 'build', building: 'radar', place: 'base' });
    else if (t > 160 && has('relay') < 1 && S.metal > 260 && w.buildCheck(s, 'relay', 'forward') === null) w.apply(s, { type: 'build', building: 'relay', place: this.rng.chance(0.5) ? 'north' : 'south' });
    else if (has('turret') < (defensive ? 4 : 2) && t > 240 * k && can('turret', 90)) w.apply(s, { type: 'build', building: 'turret', place: 'base' });
    else if (has('factory') < 2 && S.metal > 620 && can('factory', 200)) w.apply(s, { type: 'build', building: 'factory', place: 'base', workers: 2 });
  }

  private design(w: World): void {
    const s = this.side, S = w.sides[s];
    if (w.time - this.designT < 40 + (1 - this.skill) * 50) return;
    const rules = w.rules(s), foes = [...S.seen.values()].filter((m) => w.time - m.last < 150);
    let options = Object.entries(TEMPLATES).filter(([, d]) => isValid(d, rules));
    // Кристальные модели берём, только если склад позволяет собрать хотя бы пару.
    if (w.cfg.crystals) options = options.filter(([, d]) => { const c = computeStats(d, true).crystals; return !c || S.crystals >= c * 1.5; });
    const income = Math.max(12, S.incomeRate), weight = foes.reduce((n, m) => n + m.count, 0);
    const score = (d: Design): number => {
      const st = computeStats(d, w.cfg.crystals);
      let v = 0;
      if (foes.length) for (const m of foes) v += Math.log(duelScore(st, computeStats(m.design, w.cfg.crystals))) * m.count / weight;
      else v = d.chassis === 'light' ? 0.05 : 0.15;
      // Массовое производство ограничено одним заводом: дорогие машины полезнее, когда металл копится.
      v += Math.min(0.5, (st.value / 600) * Math.min(1.2, (income * 13 + S.metal * 0.2) / 420));
      if (st.weapon.kind === 'arc') v -= w.army(s).filter((u) => u.st.weapon.kind !== 'arc').length < 5 ? 1 : 0.1;
      if (designKey(d) === designKey(S.design)) v += 0.12;
      return v + this.rng.range(0, 0.15 + (1 - this.skill) * 1.6);
    };
    const best = options.map(([n, d]) => ({ n, d, v: score(d) })).sort((a, b) => b.v - a.v)[0];
    if (!best) return;
    this.designT = w.time;
    const st = computeStats(best.d, w.cfg.crystals), size = Math.max(2, Math.min(6, Math.round(900 / st.value)));
    if (designKey(best.d) !== designKey(S.design)) { w.apply(s, { type: 'set_design', design: best.d, name: best.n }); S.batchSize = size; }
  }

  private plan(w: World): void {
    if (w.time < this.planT) return;
    this.planT = w.time + 15;
    const s = this.side, S = w.sides[s], mine = w.army(s).filter((u) => u.role !== 'garrison');
    const value = mine.reduce((n, u) => n + u.st.value, 0), foe = w.estimate(s), q = w.map.hq[s];
    const c = S.lastContact, threat = !!c && w.time - c.t < 12 && Math.hypot(c.x - q.x, c.y - q.y) < 30;
    const aggr = this.doctrine === 'aggressive' ? 1.35 : this.doctrine === 'defensive' ? 0.6 : 1;
    const ranged = mine.filter((u) => u.st.range > 13).length > mine.length * 0.45, fast = mine.some((u) => u.st.speed > 4.4);
    let wave = Math.round((5 + Math.min(8, w.time / 75)) / (0.6 + aggr * 0.4));
    if (S.design.chassis === 'medium') wave = Math.round(wave * 0.8); else if (S.design.chassis === 'heavy') wave = Math.round(wave * 0.6);
    const p: Partial<TacticalPlan> = {
      stance: 'advance', formation: ranged ? 'line' : S.design.chassis === 'light' ? 'spread' : 'wedge',
      distance: ranged ? 'max' : 'optimal', waveSize: Math.max(3, wave), retreatHp: S.design.chassis === 'light' ? 0 : 0.25,
      raidShare: fast && w.time > 120 && this.skill > 0.5 ? 0.15 * aggr : 0, guards: S.stats.workersLost > 2 ? 2 : 0, target: 'nearest',
      route: this.skill > 0.6 && S.waveN > 1 && this.rng.chance(0.4) ? this.rng.pick(['north', 'south', 'direct'] as const) : S.plan.route,
    };
    if (threat && foe.value > value * (1.15 / aggr)) p.stance = 'defend';
    else if (foe.exact && foe.value > value * 1.6 * aggr) p.stance = 'defend';
    // Замечена артиллерия — охотимся на неё, а не толкаемся в лоб.
    if ([...S.seen.values()].some((m) => m.design.weapon === 'howitzer' && w.time - m.last < 40)) p.target = 'weakest';
    w.apply(s, { type: 'set_plan', ...p });
  }
}
export const statsOf = (name: string): Stats => computeStats(TEMPLATES[name]!, false);
