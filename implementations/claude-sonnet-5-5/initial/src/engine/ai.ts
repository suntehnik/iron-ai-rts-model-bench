/**
 * Правиловый командир: простой ИИ-противник, он же «игрок» в безголовых матчах.
 * Видит только то, что замечено (intel), и отдаёт те же структурированные команды, что и LLM-агенты.
 */
import { ARMORS, BUILDINGS, ECON, WEAPONS, type BuildingId } from './catalog.ts';
import { allDesigns, evaluate, reduction, totalCost, type Avail, type Design, type DesignStats } from './design.ts';
import type { Game } from './game.ts';
import type { Doctrine } from './campaign.ts';
import type { Side } from './types.ts';

interface Cand { d: Design; s: DesignStats }
const candCache = new Map<string, Cand[]>();
function candidates(avail: Avail): Cand[] {
  const key = `${avail.level}|${avail.crystals}|${avail.lab}|${avail.chassis.join()}`;
  let c = candCache.get(key);
  if (!c) {
    c = allDesigns(avail).map((d) => ({ d, s: evaluate(d, avail) })).filter((x) => x.s.valid);
    candCache.set(key, c);
  }
  return c;
}

export interface EnemyProfile { hp: number; dps: number; armor: number; front: number; range: number; speed: number; ap: number; melee: number; ranged: number; n: number }
export function enemyProfile(g: Game, side: Side): EnemyProfile {
  const I = g.intel[side];
  let n = 0, hp = 0, dps = 0, armor = 0, front = 0, range = 0, speed = 0, ap = 0, melee = 0, ranged = 0;
  for (const r of I.seen.values()) {
    if (g.time - r.t > 90) continue;
    const s = evaluate(r.design);
    const w = r.count;
    n += w; hp += s.hp * w; dps += s.dps * w; armor += s.armor * w; front += s.frontArmor * w; range += s.range * w; speed += s.speed * w;
    ap += (r.design.weapon === 'cannon' ? 25 : r.design.weapon === 'railgun' ? 70 : r.design.weapon === 'plasma' ? 10 : 0) * w;
    if (r.design.weapon === 'saw') melee += w;
    if (s.range >= 12) ranged += w;
  }
  if (!n) { // ничего не замечено: предполагаем лёгкую базовую машину
    const s = evaluate({ chassis: 'light', armor: 'plating', weapon: 'blaster', drive: 'motor', module: 'none' });
    return { hp: s.hp, dps: s.dps, armor: s.armor, front: s.frontArmor, range: s.range, speed: s.speed, ap: 0, melee: 0, ranged: 0, n: 0 };
  }
  return { hp: hp / n, dps: dps / n, armor: armor / n, front: front / n, range: range / n, speed: speed / n, ap: ap / n, melee: melee / n, ranged: ranged / n, n };
}

/** Оценка конструкции против профиля врага (ланчестерова: sqrt(dps·hp)/стоимость). */
export function designScore(c: Cand, e: EnemyProfile, compW = 2, tw = 45): number {
  const s = c.s;
  const wApAll = (id: string) => (id === 'cannon' ? 25 : id === 'railgun' ? 70 : id === 'plasma' ? 10 : id === 'mortar' ? 5 : 0);
  const myAp = wApAll(c.d.weapon);
  const effDps = s.dps * (1 - reduction(e.armor + e.front * 0.3, myAp)) * (s.needsStop ? 0.85 : 1);
  const eDps = e.dps * (1 - reduction(s.armor + (s.frontArmor - s.armor) * 0.35, e.ap));
  const free = Math.max(-4, Math.min(6, (s.range - e.range) / Math.max(1, e.speed)));
  const rangeMul = 1 + 0.05 * free;
  const strength = Math.sqrt(Math.max(1, effDps * s.hp) * Math.max(1, s.hp / Math.max(5, eDps))) ;
  const cost = (s.cost.metal + s.cost.comp * compW + s.cost.crystal * 6) * (1 + s.buildTime / tw) * (1 + 0.12 * s.pop);
  const slow = s.speed < 3 ? 0.8 : 1;
  const stop = c.d.weapon === 'mortar' ? 0.8 : 1;
  // в ближнем бою вокруг цели помещается меньше крупных корпусов, а юркие лёгкие роем окружают их
  const contact = WEAPONS[c.d.weapon].melee ? Math.max(0.5, 1 - 0.7 * (s.radius - 0.7)) : 1;
  // контры: подвижные стрелки бьют ближний бой (отходят и стреляют), ближний бой давит дальнобойных
  const w = WEAPONS[c.d.weapon];
  const meleeShare = e.n > 0 ? e.melee / e.n : 0.5, rangedShare = e.n > 0 ? e.ranged / e.n : 0;
  let counter = 1;
  if (!w.melee && w.range >= 8 && !w.arc && s.speed >= e.speed * 0.85) counter *= 1 + 0.6 * meleeShare;
  if (w.melee && rangedShare > 0.5) counter *= 1.3;
  return (strength * rangeMul * slow * stop * contact * counter) / cost;
}

export function pickDesigns(g: Game, side: Side, maxCost: number): Cand[] {
  const S = g.sides[side];
  const e = enemyProfile(g, side);
  const cands = candidates(S.avail).filter((c) => totalCost(c.s.cost) <= maxCost && c.s.cost.crystal <= S.crystal + 1e-6);
  // компоненты — узкое место, если их мало, а металла в избытке: тогда конструкции с большим расходом компонентов дороже
  const compW = S.comp < 45 && S.metal > 250 ? 5 : 2;
  const tw = S.metal > 350 ? 18 : 45; // металл копится — упираемся в пропускную способность завода: время сборки важнее
  const scored = cands.map((c) => ({ c, v: designScore(c, e, compW, tw) })).sort((a, b) => b.v - a.v);
  return scored.slice(0, 6).map((x) => x.c);
}

export class RuleCommander {
  side: Side;
  doctrine: Doctrine;
  allowSecondFactory: boolean;
  nextThink = 20;
  batches = 0;
  lastPlanSig = '';
  g: Game;
  constructor(g: Game, side: Side, doctrine: Doctrine = 'standard', opts: { secondFactory?: boolean } = {}) {
    this.g = g;
    this.side = side;
    this.doctrine = doctrine;
    this.allowSecondFactory = !!opts.secondFactory;
  }

  think(): void {
    const g = this.g;
    if (g.tick < this.nextThink || g.winner !== null) return;
    this.nextThink = g.tick + 20;
    this.economy();
    this.buildings();
    this.production();
    this.tactics();
  }

  private scaffolds(type?: BuildingId): number {
    return this.g.buildings.filter((b) => b.side === this.side && !b.done && (!type || b.type === type)).length;
  }
  private count(type: BuildingId, includeScaffold = true): number {
    return this.g.buildings.filter((b) => b.side === this.side && b.type === type && (includeScaffold || b.done)).length;
  }

  private economy(): void {
    const g = this.g, S = g.sides[this.side];
    const hq = g.doneOf(this.side, 'hq')[0];
    if (!hq) return;
    const workers = g.workersOf(this.side).length + hq.wq;
    let target = S.workerTarget;
    if (g.time > 150) target += 1;
    if (this.count('depot') > 0) target += 2;
    if (g.level.crystals) target += 1;
    if (workers < target && S.metal >= ECON.workerCost.metal + 30) g.command(this.side, { type: 'order_workers', count: 1 });
    if (g.level.crystals) g.command(this.side, { type: 'set_economy', crystalReserve: 80 });
  }

  private buildings(): void {
    const g = this.g, S = g.sides[this.side];
    const allowed = new Set(g.buildingsFor(this.side));
    const tryBuild = (type: BuildingId, place?: 'base' | 'forward' | 'north' | 'south'): boolean => {
      if (!allowed.has(type) && !(this.side === 1 && g.opts.mode !== 'arena' && (type === 'arty' || type === 'depot'))) return false;
      if (this.scaffolds() >= 1 && type !== 'plant') return false;
      return g.command(this.side, { type: 'build', building: type, place }).ok;
    };
    const supplyTight = S.popCap - S.pop < 4;
    const powerTight = S.powerDemand > S.powerSupply * 0.9 || S.powerSupply - S.powerDemand < 45;
    if ((supplyTight || powerTight) && this.scaffolds('plant') === 0 && S.metal >= BUILDINGS.plant.cost.metal + 40 && this.count('plant') < 6) { tryBuild('plant'); return; }
    if (g.time < 60) return;
    const army = g.armyOf(this.side).length;
    if (allowed.has('turret') && this.count('turret') < (this.doctrine === 'defensive' ? 3 : 1) + Math.floor(g.time / 400) && S.metal > 260 && S.comp >= 30) { if (tryBuild('turret')) return; }
    if (allowed.has('dock') && this.count('dock') < 1 && army >= 4 && S.metal > 220 && S.comp >= 20) { if (tryBuild('dock')) return; }
    if (allowed.has('radar') && this.count('radar') < 1 && S.metal > 380 && S.comp >= 40 && S.crystal >= 20) { if (tryBuild('radar')) return; }
    if (allowed.has('depot') && this.count('depot') < 1 && S.metal > 420 && g.time > 90) { if (tryBuild('depot', 'forward')) return; }
    if (allowed.has('lab') && this.count('lab') < 1 && S.metal > 450 && S.comp >= 80 && S.crystal >= 40) { if (tryBuild('lab')) return; }
    if (allowed.has('factory') && this.count('factory') < 2 && this.allowSecondFactory && S.metal > 420 && S.comp >= 20 && g.time > 55) { if (tryBuild('factory')) return; }
  }

  private production(): void {
    const g = this.g, S = g.sides[this.side];
    const factories = g.doneOf(this.side, 'factory');
    if (!factories.length) return;
    const queued = factories.reduce((a, f) => a + f.queue.reduce((x, b) => x + (b.count - b.done) * b.stats.buildTime, 0), 0);
    if (queued > 18 * factories.length) return;
    const reserve = g.time < 40 ? 20 : 70;
    const budget = S.metal - reserve;
    if (budget < 60) return;
    // стоимость одной машины ограничиваем разумной долей бюджета, чтобы быстро выпустить партию
    const picks = pickDesigns(g, this.side, Math.max(140, budget / 2));
    if (!picks.length) return;
    const pick = this.batches % 3 === 2 && picks[1] && designScoreRatio(g, this.side, picks[1], picks[0]) > 0.82 ? picks[1] : picks[0];
    const unit = totalCost(pick.s.cost);
    let n = Math.floor(budget / unit);
    if (S.comp < pick.s.cost.comp * Math.max(1, n)) n = Math.floor(S.comp / Math.max(1, pick.s.cost.comp));
    n = Math.min(n, this.doctrine === 'aggressive' ? 4 : 6);
    if (n < 1) return;
    if (n < 2 && budget < unit * 2 && queued > 0) return;
    const r = g.command(this.side, { type: 'order_batch', design: pick.d, count: n });
    if (r.ok) this.batches++;
  }

  private tactics(): void {
    const g = this.g, S = g.sides[this.side];
    const docks = g.doneOf(this.side, 'dock').length;
    // известные (разведанные) оборонительные постройки врага: перед ними волна должна быть крупнее
    const M = g.map, foe = (1 - this.side) as Side;
    const knownDef = g.buildings.filter((b) => b.side === foe && b.done && (b.type === 'turret' || b.type === 'arty') && g.fog.explored[this.side][Math.floor(b.y) * M.w + Math.floor(b.x)] === 1).length;
    const baseWave = this.doctrine === 'defensive' ? (g.time < 300 ? 9 : 7) : this.doctrine === 'aggressive' ? 4 : 6;
    const e = enemyProfile(g, this.side);
    // не идём в атаку меньшими силами, чем видели у противника
    const wave = Math.min(22, Math.max(baseWave + 3 * knownDef, Math.ceil(e.n * 1.25)));
    const focus = e.ranged > e.n * 0.5 && e.n > 2 ? 'ranged' : 'nearest';
    // льготный период: враг кампании только обороняется и копит силы
    const grace = this.side === 1 && g.opts.mode === 'campaign' && g.time < g.level.grace;
    const sig = `${wave}|${docks}|${focus}|${this.doctrine}|${grace ? 'g' : 'a'}`;
    if (sig === this.lastPlanSig) return;
    this.lastPlanSig = sig;
    g.command(this.side, { type: 'set_plan', group: 'all', rule: { stance: grace ? 'defend' : 'advance', waveSize: wave, retreatHp: docks ? 0.3 : 0.2, focus, formation: 'screen', range: 'auto' } });
    if (this.doctrine === 'aggressive' && !grace) g.command(this.side, { type: 'set_plan', group: 'fast', rule: { stance: 'raid', objective: 'mines', focus: 'workers' } });
    void S; void ARMORS;
  }
}

function designScoreRatio(g: Game, side: Side, a: Cand, b: Cand): number {
  const e = enemyProfile(g, side);
  const S = g.sides[side];
  const w = S.comp < 45 && S.metal > 250 ? 5 : 2;
  const tw = S.metal > 350 ? 18 : 45;
  return designScore(a, e, w, tw) / designScore(b, e, w, tw);
}

/** Создаёт командиров согласно режиму игры. */
export function makeCommanders(g: Game): RuleCommander[] {
  const out: RuleCommander[] = [];
  for (const side of [0, 1] as Side[]) {
    const S = g.sides[side];
    if (S.controller === 'rule') {
      const doc = side === 1 && g.opts.mode === 'campaign' ? g.level.doctrine : 'standard';
      const camp = g.opts.mode === 'campaign';
      out.push(new RuleCommander(g, side, doc, { secondFactory: side === 0 || !camp || g.level.secondFactory }));
    }
  }
  return out;
}
