import { part, PARTS, SLOTS, type Design, type Slot, type Weapon } from './catalog.ts';

/** Правила матча, влияющие на допустимость и цену деталей. */
export interface DesignRules {
  crystals: boolean;           // на уровнях 1–3 кристаллов нет, и кристальная цена снимается
  tier2: boolean;              // детали второго уровня доступны (на уровнях 6+ нужна лаборатория)
  chassis: readonly string[];  // разрешённые шасси
}
export const FREE_RULES: DesignRules = { crystals: false, tier2: true, chassis: ['light', 'medium', 'heavy'] };

export interface Stats {
  hp: number; mass: number; volume: number; volumeCap: number; power: number; powerCap: number;
  heatRate: number; coolRate: number; duty: number; stability: number; recoil: number; mustStop: boolean;
  speed: number; accel: number; turn: number; radius: number; sight: number;
  armorFront: number; armorSide: number; reactive: boolean;
  dps: number; sustainedDps: number; range: number; weapon: Weapon; reload: number; aim: number; repair: number;
  metal: number; comps: number; crystals: number; time: number;
  value: number; // приведённая стоимость в металле
}
export type IssueCode = 'volume' | 'power' | 'stability' | 'tier2' | 'chassis' | 'heat' | 'slow';
export interface Issue { code: IssueCode; fatal: boolean; have: number; need: number }

export const DEFAULT_DESIGN: Design = {
  chassis: 'light', drive: 'wheels', engine: 'standard', reactor: 'small', armorFront: 'light',
  armorSide: 'none', weapon: 'mg', cooling: 'none', module: 'none',
};
export const designKey = (d: Design): string => SLOTS.map((s) => d[s]).join('/');
export const sameDesign = (a: Design, b: Design): boolean => SLOTS.every((s) => a[s] === b[s]);

/** Цена в «металле»: компонент делается из двух металла, кристалл оценён по редкости. */
export const valueOf = (c: { metal: number; comps: number; crystals: number }): number => c.metal + c.comps * 2 + c.crystals * 3;

const cache = new Map<string, Stats>();
export function computeStats(d: Design, crystalsOn = true): Stats {
  const key = designKey(d) + (crystalsOn ? '+' : '-');
  const hit = cache.get(key);
  if (hit) return hit;
  const ch = part('chassis', d.chassis), dr = part('drive', d.drive), en = part('engine', d.engine), re = part('reactor', d.reactor);
  const af = part('armorFront', d.armorFront), as = part('armorSide', d.armorSide), w = part('weapon', d.weapon);
  const co = part('cooling', d.cooling), mo = part('module', d.module);
  const k = ch.k, sum = { mass: 0, volume: 0, power: 0, metal: 0, comps: 0, crystals: 0, time: 0 };
  const add = (p: typeof sum, m: number): void => {
    sum.mass += p.mass * m; sum.volume += p.volume; sum.power += p.power;
    sum.metal += p.metal * m; sum.comps += p.comps * m; sum.crystals += p.crystals; sum.time += p.time * m;
  };
  const kd = 1 + (k - 1) * 0.55;
  add(ch, 1); add(dr, kd); add(en, 1); add(re, 1); add(af, k); add(as, k); add(w, 1); add(co, 1); add(mo, 1);
  const speed = Math.max(0.8, Math.min(dr.maxSpeed, (2.75 * en.traction * dr.eff) / sum.mass));
  const reload = w.reload / (mo.fireMul * ch.mount); // большое шасси несёт спаренный механизм заряжания
  const heatRate = w.heat / reload, coolRate = ch.cool + co.cool;
  const duty = Math.min(1, coolRate / heatRate);
  const stability = ch.stability + dr.stability;
  const dps = w.dmg / reload;
  const st: Stats = {
    hp: ch.hp, mass: sum.mass, volume: sum.volume, volumeCap: ch.volumeCap, power: sum.power, powerCap: re.supply,
    heatRate, coolRate, duty, stability, recoil: w.recoil, mustStop: w.needsStop || w.recoil > stability,
    speed, accel: Math.min(14, (en.traction * dr.eff * 5) / sum.mass), turn: dr.turn / Math.sqrt(k), radius: ch.radius, sight: ch.sight * mo.sightMul,
    armorFront: af.value, armorSide: as.value, reactive: af.reactive,
    dps, sustainedDps: dps * duty, range: w.range, weapon: w, reload, aim: mo.aim, repair: mo.repair,
    metal: Math.round(sum.metal), comps: Math.round(sum.comps), crystals: crystalsOn ? sum.crystals : 0,
    time: Math.round(sum.time * 10) / 10, value: 0,
  };
  st.value = valueOf(st);
  cache.set(key, st);
  return st;
}

export function validateDesign(d: Design, rules: DesignRules): Issue[] {
  const st = computeStats(d, rules.crystals), out: Issue[] = [];
  if (st.volume > st.volumeCap) out.push({ code: 'volume', fatal: true, have: st.volumeCap, need: st.volume });
  if (st.power > st.powerCap) out.push({ code: 'power', fatal: true, have: st.powerCap, need: st.power });
  if (st.recoil > st.stability * 1.5) out.push({ code: 'stability', fatal: true, have: st.stability, need: st.recoil });
  else if (st.recoil > st.stability) out.push({ code: 'stability', fatal: false, have: st.stability, need: st.recoil });
  if (!rules.tier2 && SLOTS.some((s) => part(s, d[s]).tier === 2)) out.push({ code: 'tier2', fatal: true, have: 0, need: 1 });
  if (!rules.chassis.includes(d.chassis)) out.push({ code: 'chassis', fatal: true, have: 0, need: 1 });
  if (st.duty < 0.7) out.push({ code: 'heat', fatal: false, have: st.coolRate, need: st.heatRate });
  if (st.speed < 1.6) out.push({ code: 'slow', fatal: false, have: st.speed, need: 1.6 });
  return out;
}
export const isValid = (d: Design, rules: DesignRules): boolean => !validateDesign(d, rules).some((i) => i.fatal);

/** Пожелание к конструкции: LLM называет детали или направление, движок ищет исполнимый проект. */
export interface DesignRequest {
  set?: Partial<Record<Slot, string>>;
  adjust?: Partial<Record<Slot, number>>;
  maxCostIncreasePct?: number | null;
  minSpeedPct?: number | null;     // нижняя граница скорости в процентах от текущей
  prefer?: 'speed' | 'cost' | 'firepower' | null;
}
export interface DesignProposal {
  design: Design; stats: Stats; before: Stats; base: Design;
  changed: Slot[];             // всё, что отличается от исходного проекта
  auto: Slot[];                // что движок добавил сам, чтобы проект стал исполнимым
  compromise: Slot[];          // какие пожелания пришлось смягчить
  reasons: IssueCode[];        // почему буквальное исполнение невозможно
  costPct: number; speedPct: number;
  costLimitMissed: boolean;
}

const LADDER: Partial<Record<Slot, string[]>> = {
  chassis: ['light', 'medium', 'heavy'], engine: ['eco', 'standard', 'turbo'], reactor: ['small', 'medium', 'large'],
  armorFront: ['none', 'light', 'heavy'], armorSide: ['none', 'light', 'heavy'], cooling: ['none', 'radiator', 'cryo'],
  weapon: ['mg', 'cannon', 'longgun'],
};
export function shiftPart(slot: Slot, id: string, delta: number): string {
  const l = LADDER[slot];
  if (!l) return id;
  let i = l.indexOf(id);
  if (i < 0) i = l.length - 1;
  return l[Math.max(0, Math.min(l.length - 1, i + Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta)))))]!;
}

const AUX: Slot[] = ['reactor', 'engine', 'chassis', 'drive', 'cooling', 'armorSide', 'module'];
/** Цена вмешательства движка в слот, которого игрок не касался: чем важнее деталь, тем дороже. */
const AUX_COST: Record<Slot, number> = { reactor: 0.5, engine: 1.2, cooling: 0.8, drive: 2, chassis: 3.5, armorSide: 2.2, module: 2.5, armorFront: 5, weapon: 8 };

/**
 * Подбирает допустимую конструкцию, ближайшую к запросу. Полный перебор вспомогательных деталей (до 2916 вариантов)
 * детерминирован и занимает единицы миллисекунд. Если предел цены или физика не дают исполнить запрос буквально,
 * пожелания смягчаются по одному шагу и возвращаются в compromise.
 */
export function resolveDesign(base: Design, req: DesignRequest, rules: DesignRules, ref: Design = base): DesignProposal | null {
  // ref — действующий проект: при уточнении неподтверждённого предложения сравнение и предел цены считаются от него.
  const before = computeStats(ref, rules.crystals);
  const want: Design = { ...base }, locked = new Set<Slot>();
  for (const s of SLOTS) {
    const v = req.set?.[s];
    if (v !== undefined && hasId(s, v)) { want[s] = v; locked.add(s); }
    const a = req.adjust?.[s];
    if (a && v === undefined) { want[s] = shiftPart(s, base[s], a); locked.add(s); }
  }
  const costCap = req.maxCostIncreasePct != null ? Math.floor(before.value * (1 + req.maxCostIncreasePct / 100) + 1e-6) : Infinity;
  const speedMin = req.minSpeedPct != null ? before.speed * (req.minSpeedPct / 100) - 1e-6 : 0;
  const reasons = [...new Set(validateDesign(want, rules).filter((i) => i.fatal).map((i) => i.code))];

  const search = (target: Design, locks: Set<Slot>, cap: number): { d: Design; pen: number } | null => {
    let best: { d: Design; pen: number } | null = null;
    const opts = AUX.map((s) => locks.has(s) ? [target[s]] : PARTS[s].filter((p) => (p.tier === 1 || rules.tier2) && (s !== 'chassis' || rules.chassis.includes(p.id))).map((p) => p.id));
    const d: Design = { ...target };
    const rec = (i: number, pen: number): void => {
      if (best && pen >= best.pen + 6) return;
      if (i === AUX.length) {
        if (!isValid(d, rules)) return;
        const st = computeStats(d, rules.crystals);
        if (st.value > cap || st.speed < speedMin) return;
        let p = pen + Math.abs(st.value - before.value) / before.value * (req.prefer === 'cost' ? 6 : 1.6);
        p += Math.max(0, before.speed - st.speed) / before.speed * (req.prefer === 'speed' ? 10 : 2.4);
        p += Math.max(0, 0.85 - st.duty) * 14 + (st.speed < 2.2 ? (2.2 - st.speed) * 7 : 0);
        if (st.mustStop && !st.weapon.needsStop) p += 2;
        if (!best || p < best.pen - 1e-9) best = { d: { ...d }, pen: p };
        return;
      }
      const s = AUX[i]!, ladder = LADDER[s];
      for (const o of opts[i]!) {
        d[s] = o;
        let c = 0;
        if (o !== target[s]) c = AUX_COST[s] * (ladder ? Math.max(1, Math.abs(ladder.indexOf(o) - ladder.indexOf(target[s]))) : 1);
        rec(i + 1, pen + c);
      }
      d[s] = target[s];
    };
    rec(0, 0);
    return best;
  };

  let found = search(want, locked, costCap), target = want, compromise: Slot[] = [], missed = false;
  if (!found) {
    // Смягчаем пожелания: перебор комбинаций с возрастающим числом уступок.
    const steps: { d: Design; locks: Set<Slot>; comp: Slot[]; w: number }[] = [];
    const softer = (s: Slot, id: string): string[] => {
      if (s === 'weapon') return [id, ...({ railgun: ['longgun', 'cannon'], longgun: ['cannon'], howitzer: ['longgun', 'cannon'], plasma: ['laser', 'cannon'], laser: ['cannon', 'mg'], cannon: ['mg'], flamer: ['mg'] } as Record<string, string[]>)[id] ?? []];
      if (s === 'armorFront' && id === 'reactive') return [id, 'heavy', 'light'];
      const l = LADDER[s]; if (!l) return id === base[s] ? [id] : [id, base[s]];
      const i = l.indexOf(id), b = l.indexOf(base[s]), dir = Math.sign(b - i), r = [id];
      for (let j = i; dir && j !== b;) { j += dir; r.push(l[j]!); }
      return r;
    };
    const ls = [...locked];
    const rec = (i: number, d: Design, comp: Slot[], w: number): void => {
      if (i === ls.length) { if (comp.length) steps.push({ d: { ...d }, locks: new Set(ls), comp, w }); return; }
      const s = ls[i]!;
      softer(s, want[s]).forEach((o, n) => rec(i + 1, { ...d, [s]: o }, n ? [...comp, s] : comp, w + n * (s === 'weapon' ? 2.5 : s === 'armorFront' ? 2 : 1)));
    };
    rec(0, want, [], 0);
    steps.sort((a, b) => a.w - b.w);
    for (const c of steps) { found = search(c.d, c.locks, costCap); if (found) { target = c.d; compromise = c.comp; break; } }
    if (!found) {
      missed = Number.isFinite(costCap);
      found = search(want, locked, Infinity);
      if (!found) for (const c of steps) { found = search(c.d, c.locks, Infinity); if (found) { target = c.d; compromise = c.comp; break; } }
    }
    if (!found) return null;
  }
  const design = found.d, stats = computeStats(design, rules.crystals);
  return {
    design, stats, before, base: ref, compromise, reasons, costLimitMissed: missed,
    changed: SLOTS.filter((s) => design[s] !== ref[s]),
    auto: SLOTS.filter((s) => design[s] !== base[s] && !(locked.has(s) && design[s] === target[s])),
    costPct: (stats.value / before.value - 1) * 100, speedPct: (stats.speed / before.speed - 1) * 100,
  };
}
const hasId = (s: Slot, id: string): boolean => PARTS[s].some((p) => p.id === id);

/** Урон после брони: слабые частые попадания вязнут, тяжёлые снаряды проходят. */
export function damageAfterArmor(dmg: number, armor: number, pierce: number): number {
  return Math.max(dmg * 0.15, (dmg * dmg) / (dmg + armor * (1 - pierce)));
}

/** Аналитическая оценка дуэли на единицу стоимости — ею пользуется правиловый конструктор. */
export function duelScore(a: Stats, b: Stats): number {
  const eff = (x: Stats, y: Stats): number => {
    const w = x.weapon, arm = y.armorFront * 0.75 + y.armorSide * 0.25;
    const per = damageAfterArmor(w.dmg * (y.reactive && (w.splash > 0 || w.kind === 'shell') ? 0.65 : 1), arm, w.pierce);
    const hit = Math.max(0.3, Math.min(1, 1 - (1 - w.track) * y.speed * 0.2 + x.aim));
    return (per / x.reload) * x.duty * hit * (1 + w.splash * 0.22);
  };
  const reach = Math.max(-1, Math.min(1, (a.range - b.range) / 14));
  const ab = eff(a, b) * a.hp * (1 + 0.45 * reach) * (1 + 0.05 * (a.speed - b.speed));
  const ba = eff(b, a) * b.hp;
  return (ab / ba) * Math.pow(b.value / a.value, 1.6);
}
