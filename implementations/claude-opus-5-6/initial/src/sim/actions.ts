import { BUILDABLE, SLOTS, hasPart, type BuildingType, type Design, type Slot } from './catalog.ts';
import type { DesignRequest } from './design.ts';

/** Боевая конфигурация: LLM заполняет её, движок детерминированно исполняет. */
export interface TacticalPlan {
  stance: 'advance' | 'hold' | 'defend' | 'raid' | 'retreat';
  formation: 'line' | 'wedge' | 'column' | 'spread';
  distance: 'close' | 'optimal' | 'max';
  target: 'nearest' | 'weakest' | 'strongest' | 'workers' | 'buildings';
  route: 'direct' | 'north' | 'south';
  retreatHp: number;  // доля прочности, при которой машина уходит в ремонт, 0..0.7
  waveSize: number;   // сколько машин собрать перед атакой, 1..30
  raidShare: number;  // доля самых быстрых машин в рейде по добыче, 0..0.5
  guards: number;     // машин на охране рабочих, 0..8
}
export const DEFAULT_PLAN: TacticalPlan = {
  stance: 'advance', formation: 'line', distance: 'optimal', target: 'nearest', route: 'direct',
  retreatHp: 0.2, waveSize: 6, raidShare: 0, guards: 0,
};
export const PLAN_ENUMS = {
  stance: ['advance', 'hold', 'defend', 'raid', 'retreat'],
  formation: ['line', 'wedge', 'column', 'spread'],
  distance: ['close', 'optimal', 'max'],
  target: ['nearest', 'weakest', 'strongest', 'workers', 'buildings'],
  route: ['direct', 'north', 'south'],
} as const;
export const PLAN_RANGES = { retreatHp: [0, 0.7], waveSize: [1, 30], raidShare: [0, 0.5], guards: [0, 8] } as const;

export type Place = 'base' | 'forward' | 'north' | 'south';
export const PLACES: readonly Place[] = ['base', 'forward', 'north', 'south'];
export type GameAction =
  | ({ type: 'modify_design'; name?: string } & DesignRequest)
  | { type: 'set_design'; design: Design; name?: string }                    // внутреннее: подтверждённый проект
  | { type: 'start_batch'; count: number; repeat?: boolean }
  | { type: 'cancel_batch' }
  | { type: 'build'; building: BuildingType; place: Place; workers?: number }
  | { type: 'cancel_build'; building?: BuildingType }
  | { type: 'set_workers'; count: number }
  | { type: 'set_reserve'; components?: number; crystals?: number }
  | { type: 'set_focus'; deposit: 'auto' | 'home' | 'contested' | 'crystals' }
  | ({ type: 'set_plan' } & Partial<TacticalPlan>)
  | { type: 'clarify'; question: string; options: string[] };
export type AgentRole = 'engineer' | 'tactician';
export const ROLE_ACTIONS: Record<AgentRole, readonly string[]> = {
  engineer: ['modify_design', 'start_batch', 'cancel_batch', 'build', 'cancel_build', 'set_workers', 'set_reserve', 'set_focus', 'clarify'],
  tactician: ['set_plan', 'clarify'],
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number): number | null => typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null;
const str = (v: unknown, max = 160): string | null => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

const FIELDS: Record<string, readonly string[]> = {
  modify_design: ['set', 'adjust', 'maxCostIncreasePct', 'minSpeedPct', 'prefer', 'name'], start_batch: ['count', 'repeat'], cancel_batch: [],
  build: ['building', 'place', 'workers'], cancel_build: ['building'], set_workers: ['count'], set_reserve: ['components', 'crystals'],
  set_focus: ['deposit'], set_plan: ['stance', 'formation', 'distance', 'target', 'route', 'retreatHp', 'waveSize', 'raidShare', 'guards'], clarify: ['question', 'options'],
};

/**
 * Граница доверия: всё, что пришло от модели, проходит здесь. Неизвестные действия, детали и поля (например,
 * придуманный бонус к урону) отбрасываются и попадают в errors; числа ограничиваются диапазонами.
 */
export function parseActions(raw: unknown, role: AgentRole): { actions: GameAction[]; errors: string[] } {
  const actions: GameAction[] = [], errors: string[] = [];
  if (!Array.isArray(raw)) return { actions, errors: ['actions: ожидался массив'] };
  for (const [i, a] of raw.slice(0, 6).entries()) {
    const at = `actions[${i}]`;
    if (!isObj(a) || typeof a.type !== 'string') { errors.push(`${at}: нет поля type`); continue; }
    if (!ROLE_ACTIONS[role].includes(a.type)) { errors.push(`${at}: действие «${a.type.slice(0, 40)}» недоступно агенту ${role}`); continue; }
    for (const k of Object.keys(a)) if (k !== 'type' && !FIELDS[a.type]!.includes(k)) errors.push(`${at}: поле «${k.slice(0, 40)}» не разрешено и отброшено`);
    switch (a.type) {
      case 'modify_design': {
        const out: GameAction & { type: 'modify_design' } = { type: 'modify_design' };
        const set: Partial<Record<Slot, string>> = {}, adjust: Partial<Record<Slot, number>> = {};
        if (isObj(a.set)) for (const [s, v] of Object.entries(a.set)) {
          if (SLOTS.includes(s as Slot) && hasPart(s, v)) set[s as Slot] = v as string; else errors.push(`${at}: детали ${s}=${String(v).slice(0, 30)} нет в каталоге`);
        }
        if (isObj(a.adjust)) for (const [s, v] of Object.entries(a.adjust)) {
          const n = num(v, -2, 2);
          if (SLOTS.includes(s as Slot) && n) adjust[s as Slot] = Math.round(n) || Math.sign(n); else errors.push(`${at}: неверный сдвиг ${s}`);
        }
        if (!Object.keys(set).length && !Object.keys(adjust).length) { errors.push(`${at}: пустое изменение проекта`); break; }
        out.set = set; out.adjust = adjust;
        const c = num(a.maxCostIncreasePct, -90, 1000), s = num(a.minSpeedPct, 0, 300), nm = str(a.name, 28);
        if (c !== null) out.maxCostIncreasePct = c;
        if (s !== null) out.minSpeedPct = s;
        if (a.prefer === 'speed' || a.prefer === 'cost' || a.prefer === 'firepower') out.prefer = a.prefer;
        if (nm) out.name = nm;
        actions.push(out); break;
      }
      case 'start_batch': { const n = num(a.count, 1, 12); if (n === null) errors.push(`${at}: нет count`); else actions.push({ type: 'start_batch', count: Math.round(n), ...(typeof a.repeat === 'boolean' ? { repeat: a.repeat } : {}) }); break; }
      case 'cancel_batch': actions.push({ type: 'cancel_batch' }); break;
      case 'build': {
        if (!BUILDABLE.includes(a.building as BuildingType)) { errors.push(`${at}: неизвестное здание ${String(a.building).slice(0, 30)}`); break; }
        const place = PLACES.includes(a.place as Place) ? a.place as Place : 'base';
        actions.push({ type: 'build', building: a.building as BuildingType, place, workers: Math.round(num(a.workers, 1, 2) ?? 1) }); break;
      }
      case 'cancel_build': actions.push(BUILDABLE.includes(a.building as BuildingType) ? { type: 'cancel_build', building: a.building as BuildingType } : { type: 'cancel_build' }); break;
      case 'set_workers': { const n = num(a.count, 1, 14); if (n === null) errors.push(`${at}: нет count`); else actions.push({ type: 'set_workers', count: Math.round(n) }); break; }
      case 'set_reserve': {
        const c = num(a.components, 0, 600), k = num(a.crystals, 0, 300);
        if (c === null && k === null) { errors.push(`${at}: пустой резерв`); break; }
        actions.push({ type: 'set_reserve', ...(c !== null ? { components: Math.round(c) } : {}), ...(k !== null ? { crystals: Math.round(k) } : {}) }); break;
      }
      case 'set_focus': if (['auto', 'home', 'contested', 'crystals'].includes(a.deposit as string)) actions.push({ type: 'set_focus', deposit: a.deposit as 'auto' }); else errors.push(`${at}: неизвестный приоритет добычи`); break;
      case 'set_plan': {
        const out: Record<string, unknown> = { type: 'set_plan' };
        for (const [k, vals] of Object.entries(PLAN_ENUMS)) if (a[k] !== undefined) { if ((vals as readonly string[]).includes(a[k] as string)) out[k] = a[k]; else errors.push(`${at}: ${k}=${String(a[k]).slice(0, 30)} не разрешено`); }
        for (const [k, [lo, hi]] of Object.entries(PLAN_RANGES)) if (a[k] !== undefined) { const n = num(a[k], lo, hi); if (n === null) errors.push(`${at}: ${k} не число`); else out[k] = k === 'waveSize' || k === 'guards' ? Math.round(n) : n; }
        if (Object.keys(out).length > 1) actions.push(out as unknown as GameAction); else errors.push(`${at}: пустой план`);
        break;
      }
      case 'clarify': {
        const q = str(a.question, 240);
        if (q) actions.push({ type: 'clarify', question: q, options: Array.isArray(a.options) ? a.options.map((o) => str(o, 80)).filter((o): o is string => !!o).slice(0, 3) : [] });
        else errors.push(`${at}: пустой вопрос`);
      }
    }
  }
  return { actions, errors };
}
