/**
 * Конструктор: проверка допустимости и расчёт характеристик робота.
 * Все числа считает движок; LLM лишь выбирает id деталей или формулирует цели.
 */
import {
  ARMORS, CHASSIS, DRIVES, ECON, MODULES, PART_IDS, WEAPONS, addCost,
  type ArmorId, type ChassisId, type Cost, type DriveId, type ModuleId, type PartSlot, type WeaponId,
} from './catalog.ts';

export interface Design {
  chassis: ChassisId;
  armor: ArmorId;
  weapon: WeaponId;
  drive: DriveId;
  module: ModuleId;
}
export interface Avail {
  level: number;
  crystals: boolean; // кристаллы есть в экономике матча
  lab: boolean; // построена лаборатория (или не требуется)
  chassis: ChassisId[]; // доступные шасси (игрок: все; ИИ противника: по уровню)
}
export const FULL_AVAIL: Avail = { level: 99, crystals: true, lab: true, chassis: ['light', 'medium', 'heavy'] };
export const ARENA_AVAIL: Avail = { level: 2, crystals: false, lab: false, chassis: ['light', 'medium', 'heavy'] };

export interface Issue {
  code: string;
  params?: Record<string, number | string>;
}
export interface DesignStats {
  mass: number;
  volume: number;
  volumeCap: number;
  power: number;
  powerCap: number;
  speed: number;
  hp: number;
  armor: number; // базовая броня
  frontArmor: number;
  toughness: number; // эффективная живучесть
  dps: number;
  range: number;
  heat: number;
  cooling: number;
  duty: number;
  needsStop: boolean;
  cost: Cost;
  buildTime: number;
  pop: number;
  vision: number;
  radius: number;
  valid: boolean;
  errors: Issue[];
  warnings: Issue[];
}

export const DEFAULT_DESIGN: Design = { chassis: 'light', armor: 'plating', weapon: 'blaster', drive: 'motor', module: 'none' };

export function designKey(d: Design): string {
  return `${d.chassis}|${d.armor}|${d.weapon}|${d.drive}|${d.module}`;
}
export function sameDesign(a: Design, b: Design): boolean {
  return designKey(a) === designKey(b);
}

/** Стоимость детали с учётом кристаллов: без кристаллов в экономике они заменяются металлом. */
export function partCost(cost: Cost, avail: Avail): Cost {
  if (avail.crystals || cost.crystal === 0) return { ...cost };
  return { metal: cost.metal + cost.crystal * 6, comp: cost.comp, crystal: 0 };
}

export function partAvailable(slot: PartSlot, id: string, avail: Avail): boolean {
  switch (slot) {
    case 'chassis': return avail.chassis.includes(id as ChassisId);
    case 'armor': {
      const a = ARMORS[id as ArmorId];
      return !!a && (a.tier === 1 || (avail.crystals && avail.lab));
    }
    case 'weapon': {
      const w = WEAPONS[id as WeaponId];
      return !!w && avail.level >= w.minLevel && (w.tier === 1 || (avail.crystals && avail.lab));
    }
    case 'drive': return id in DRIVES;
    case 'module': return id in MODULES;
  }
}
export function partLocked(slot: PartSlot, id: string, avail: Avail): 'lab' | 'level' | 'chassis' | null {
  if (partAvailable(slot, id, avail)) return null;
  if (slot === 'chassis') return 'chassis';
  if (slot === 'weapon' && avail.level < WEAPONS[id as WeaponId].minLevel) return 'level';
  return 'lab';
}

export function evaluate(d: Design, avail: Avail = FULL_AVAIL): DesignStats {
  const ch = CHASSIS[d.chassis], ar = ARMORS[d.armor], wp = WEAPONS[d.weapon], dr = DRIVES[d.drive], md = MODULES[d.module];
  const errors: Issue[] = [], warnings: Issue[] = [];
  const armorMass = ar.mass * ch.size, armorVol = ar.volume * ch.size;
  const mass = ch.mass + armorMass + wp.mass + dr.mass + md.mass;
  const volume = armorVol + wp.volume + dr.volume + md.volume;
  const power = wp.power + dr.power + md.power;
  const powerCap = ch.powerSource + md.batt;
  const ratio = dr.thrust / mass;
  const speedFactor = Math.min(1.35, Math.max(0.25, Math.pow(ratio / 1.7, 0.8)));
  const speed = ch.speed * speedFactor;
  const hp = ch.hp + armorMass * 1.4;
  const cooling = ch.cooling + md.cooling;
  const heat = wp.heat;
  const duty = Math.min(1, Math.max(0.35, cooling / heat));
  const dps = (wp.damage / wp.cooldown) * duty;
  const stabDef = wp.stability - ch.stability;
  const needsStop = stabDef > 0;

  if (volume > ch.volume) errors.push({ code: 'volume', params: { used: Math.round(volume), cap: ch.volume } });
  if (power > powerCap) errors.push({ code: 'power', params: { used: power, cap: powerCap } });
  if (stabDef >= 2) errors.push({ code: 'stability', params: { weapon: wp.id, chassis: ch.id } });
  else if (needsStop) warnings.push({ code: 'needsStop' });
  if (duty < 0.7) warnings.push({ code: 'overheat', params: { duty: Math.round(duty * 100) } });
  if (speedFactor < 0.5) warnings.push({ code: 'slow' });
  if (!partAvailable('chassis', d.chassis, avail)) errors.push({ code: 'locked', params: { part: d.chassis } });
  if (!partAvailable('armor', d.armor, avail)) errors.push({ code: 'locked', params: { part: d.armor } });
  if (!partAvailable('weapon', d.weapon, avail)) errors.push({ code: 'locked', params: { part: d.weapon } });

  let cost: Cost = { metal: 0, comp: 0, crystal: 0 };
  for (const p of [ch.cost, ar.cost, wp.cost, dr.cost, md.cost]) cost = addCost(cost, partCost(p, avail));
  const buildTime = cost.metal / 22 + cost.comp / 8 + cost.crystal * 0.5;
  const baseRating = ar.rating, frontArmor = ar.rating + ar.front;
  return {
    mass, volume, volumeCap: ch.volume, power, powerCap, speed, hp, armor: baseRating, frontArmor,
    toughness: hp / (1 - reduction(baseRating + ar.front * 0.35, 0)), dps, range: wp.range, heat, cooling, duty,
    needsStop, cost, buildTime, pop: ch.pop, vision: ch.vision * md.vision, radius: ch.radius,
    valid: errors.length === 0, errors, warnings,
  };
}

export function reduction(rating: number, ap: number): number {
  const r = Math.max(0, rating - ap);
  return r / (r + ECON.armorK);
}

export function totalCost(c: Cost): number {
  return c.metal + c.comp * 2 + c.crystal * 6;
}

export interface StatDelta {
  key: 'hp' | 'armor' | 'dps' | 'range' | 'speed' | 'cost' | 'time' | 'mass' | 'power';
  before: number;
  after: number;
}
export function diffStats(a: DesignStats, b: DesignStats): StatDelta[] {
  const rows: StatDelta[] = [
    { key: 'hp', before: a.hp, after: b.hp },
    { key: 'armor', before: a.armor, after: b.armor },
    { key: 'dps', before: a.dps, after: b.dps },
    { key: 'range', before: a.range, after: b.range },
    { key: 'speed', before: a.speed, after: b.speed },
    { key: 'cost', before: totalCost(a.cost), after: totalCost(b.cost) },
    { key: 'time', before: a.buildTime, after: b.buildTime },
    { key: 'mass', before: a.mass, after: b.mass },
    { key: 'power', before: a.power, after: b.power },
  ];
  return rows;
}

/* ───────── Подбор по целям ───────── */
export type GoalDir = 'up' | 'down' | 'much_up' | 'keep' | 'sacrifice';
export interface Goals {
  armor?: GoalDir;
  firepower?: GoalDir;
  range?: GoalDir;
  speed?: GoalDir;
  cost?: GoalDir;
  vision?: GoalDir;
}
export interface DesignConstraints {
  maxCostIncreasePct?: number;
  maxCost?: number;
  minSpeedPct?: number; // не медленнее X% от базы
  maxBuildTime?: number;
}
export interface FitResult {
  design: Design;
  stats: DesignStats;
  ok: boolean; // все ограничения соблюдены
  relaxed?: DesignConstraints; // что пришлось ослабить для компромисса
  conflict: Issue[];
  changed: PartSlot[];
  unmet: (keyof Goals)[]; // цели «вверх», которые не удалось улучшить в заданных пределах
  alt?: { design: Design; stats: DesignStats; relaxed: DesignConstraints; changed: PartSlot[] }; // компромисс с ослабленными ограничениями
}

const SLOTS: PartSlot[] = ['chassis', 'armor', 'weapon', 'drive', 'module'];
const W: Record<GoalDir, number> = { much_up: 2.2, up: 1, keep: 0, down: 0, sacrifice: 0 };
/** «меньше скорости» / «скоростью можно пожертвовать» — допускают снижение, но не до нуля */
const SPEED_FLOOR: Record<string, number> = { down: 0.5, sacrifice: 0.4 };

export function allDesigns(avail: Avail): Design[] {
  const out: Design[] = [];
  for (const chassis of PART_IDS.chassis) {
    if (!partAvailable('chassis', chassis, avail)) continue;
    for (const armor of PART_IDS.armor) {
      if (!partAvailable('armor', armor, avail)) continue;
      for (const weapon of PART_IDS.weapon) {
        if (!partAvailable('weapon', weapon, avail)) continue;
        for (const drive of PART_IDS.drive) for (const module of PART_IDS.module) out.push({ chassis, armor, weapon, drive, module });
      }
    }
  }
  return out;
}

function metric(s: DesignStats, g: keyof Goals): number {
  switch (g) {
    case 'armor': return s.toughness;
    case 'firepower': return s.dps;
    case 'range': return s.range;
    case 'speed': return s.speed;
    case 'cost': return 1 / totalCost(s.cost);
    case 'vision': return s.vision;
  }
}

export function changedSlots(a: Design, b: Design): PartSlot[] {
  return SLOTS.filter((s) => a[s] !== b[s]);
}

/**
 * Находит допустимую конфигурацию, ближайшую к base, которая лучше всего отвечает целям.
 * Если ограничения противоречат целям, возвращает компромисс с ослабленным ограничением (relaxed).
 */
export function fitDesign(base: Design, goals: Goals, cons: DesignConstraints, avail: Avail, pinned: Partial<Design> = {}): FitResult {
  const baseStats = evaluate(base, avail);
  const cand = allDesigns(avail).filter((d) => {
    for (const k of Object.keys(pinned) as PartSlot[]) if (pinned[k] !== undefined && d[k] !== pinned[k]) return false;
    return evaluate(d, avail).valid;
  });
  const goalKeys = Object.keys(goals) as (keyof Goals)[];
  const nGoals = goalKeys.filter((g) => goals[g] && goals[g] !== 'keep').length;
  const maxChanges = Math.max(2, Math.min(4, nGoals + 1 + Object.keys(pinned).length));

  const free = allDesigns(avail).filter((d) => evaluate(d, avail).valid); // кандидаты без закреплённых деталей
  const run = (c: DesignConstraints, pool: Design[] = cand, pins: Partial<Design> = pinned): { d: Design; s: DesignStats; score: number } | null => {
    let best: { d: Design; s: DesignStats; score: number } | null = null;
    const baseCost = totalCost(baseStats.cost);
    for (const d of pool) {
      const ch = changedSlots(base, d).filter((s) => pins[s] === undefined);
      if (ch.length > maxChanges) continue;
      const s = evaluate(d, avail);
      const cost = totalCost(s.cost);
      if (c.maxCostIncreasePct !== undefined && cost > baseCost * (1 + c.maxCostIncreasePct / 100) + 0.01) continue;
      if (c.maxCost !== undefined && cost > c.maxCost) continue;
      if (c.minSpeedPct !== undefined && s.speed < baseStats.speed * (c.minSpeedPct / 100) - 0.01) continue;
      if (c.maxBuildTime !== undefined && s.buildTime > c.maxBuildTime) continue;
      const sf = goals.speed ? SPEED_FLOOR[goals.speed] : undefined;
      if (sf !== undefined && s.speed < baseStats.speed * sf) continue;
      let score = 0;
      if (ch.includes('chassis') && pins.chassis === undefined) score -= 0.6;
      for (const g of goalKeys) {
        const dir = goals[g];
        if (!dir) continue;
        const ratio = Math.log(metric(s, g) / metric(baseStats, g));
        if (dir === 'keep') score -= 2 * Math.abs(ratio);
        else score += W[dir] * ratio;
      }
      // нетронутые метрики слегка штрафуются за ухудшение, чтобы не ломать машину ради цели
      for (const g of ['armor', 'firepower', 'speed', 'range'] as (keyof Goals)[]) {
        if (goals[g]) continue;
        const ratio = Math.log(metric(s, g) / metric(baseStats, g));
        if (ratio < 0) score += 0.45 * ratio;
      }
      score -= 0.12 * ch.length;
      score -= 0.5 * Math.max(0, Math.log(cost / baseCost));
      if (!best || score > best.score + 1e-9) best = { d, s, score };
    }
    return best;
  };

  const unmetOf = (st: DesignStats): (keyof Goals)[] =>
    goalKeys.filter((g) => (goals[g] === 'up' || goals[g] === 'much_up') && metric(st, g) / metric(baseStats, g) < 1.03);
  const limited = cons.maxCostIncreasePct !== undefined || cons.minSpeedPct !== undefined;
  const relax = (c: DesignConstraints, step: number): DesignConstraints => {
    const c2: DesignConstraints = { ...c };
    if (c.maxCostIncreasePct !== undefined) c2.maxCostIncreasePct = c.maxCostIncreasePct + step * 10;
    if (c.minSpeedPct !== undefined) c2.minSpeedPct = Math.max(10, c.minSpeedPct - step * 10);
    return c2;
  };
  let res = run(cons);
  const conflict: Issue[] = [];
  let alt: FitResult['alt'];
  const unmet = res ? unmetOf(res.s) : goalKeys.filter((g) => goals[g] === 'up' || goals[g] === 'much_up');
  if ((!res || unmet.length) && limited) {
    // цели недостижимы в заданных пределах: ослабляем ограничения ступенями и предлагаем конкретный компромисс
    for (let step = 1; step <= 10; step++) {
      const c2 = relax(cons, step);
      const r2 = run(c2);
      if (r2 && unmetOf(r2.s).length === 0 && r2.score > 0.001) {
        alt = { design: r2.d, stats: r2.s, relaxed: c2, changed: changedSlots(base, r2.d) };
        break;
      }
    }
    conflict.push({ code: 'relaxed' });
  }
  if (!res) {
    // жёсткие пределы важнее закреплённых деталей: основной вариант остаётся в рамках лимитов, а нарушающий их — только как явный компромисс
    const hasPins = Object.values(pinned).some((v) => v !== undefined);
    const fb = hasPins ? run(cons, free, {}) : null;
    if (fb) {
      conflict.push({ code: 'pinsDropped' });
      return { design: fb.d, stats: fb.s, ok: false, conflict, changed: changedSlots(base, fb.d), unmet: unmetOf(fb.s), alt };
    }
    return { design: base, stats: baseStats, ok: false, conflict: [...conflict, { code: 'nofit' }], changed: [], unmet, alt };
  }
  if (res.score <= 0.001 && !alt && goalKeys.length) conflict.push({ code: 'nogain' });
  return { design: res.d, stats: res.s, ok: unmet.length === 0, conflict, changed: changedSlots(base, res.d), unmet, alt };
}

/** Проверка пользовательских ограничений на уже выбранную конфигурацию. */
export function checkConstraints(base: Design, next: Design, cons: DesignConstraints, avail: Avail): Issue[] {
  const a = evaluate(base, avail), b = evaluate(next, avail), out: Issue[] = [];
  if (cons.maxCostIncreasePct !== undefined && totalCost(b.cost) > totalCost(a.cost) * (1 + cons.maxCostIncreasePct / 100) + 0.01)
    out.push({ code: 'costLimit', params: { pct: cons.maxCostIncreasePct, got: Math.round((totalCost(b.cost) / totalCost(a.cost) - 1) * 100) } });
  if (cons.minSpeedPct !== undefined && b.speed < a.speed * (cons.minSpeedPct / 100) - 0.01) out.push({ code: 'speedLimit', params: { pct: cons.minSpeedPct } });
  return out;
}

export function roleTags(d: Design): string[] {
  const w = WEAPONS[d.weapon], s = evaluate(d);
  const tags = ['all', d.chassis];
  if (w.melee) tags.push('melee');
  if (!w.melee && w.range >= 12) tags.push('ranged');
  if (w.arc) tags.push('artillery');
  if (s.speed >= 6.5) tags.push('fast');
  return tags;
}

/** Время выпуска партии: каждая следующая машина партии собирается на 8% быстрее (до 4-й). */
export function batchTime(stats: DesignStats, count: number, done = 0): number {
  let t = 0;
  for (let i = done; i < count; i++) t += stats.buildTime * (1 - 0.08 * Math.min(i, 4));
  return t;
}
