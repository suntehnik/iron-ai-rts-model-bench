// The only way agents (LLM, offline interpreter, rule AI, UI buttons) change the game.
// Everything is schema-checked and validated by the engine before it is executed.
import { BUILDINGS } from './buildings.ts';
import { cloneDesign, validateDesign } from './design.ts';
import type { Design, Problem } from './design.ts';
import { ARMOR, CHASSIS, DRIVES, MAX_MODULES, MODULES, WEAPONS } from './parts.ts';
import { getLevel } from './levels.ts';
import { buildError, cancelBuilding, orderBuilding } from './construction.ts';
import type { BuildError, Place } from './construction.ts';
import { abortBatch } from './production.ts';
import { reassign } from './units.ts';
import { designRules } from './world.ts';
import { SLOTS } from './types.ts';
import type {
  BatchEntry, BuildingType, Focus, Formation, RangePolicy, Route, Side, SlotId, Stance, Tactic, World,
} from './types.ts';

export type TacticPatch = Partial<Tactic>;

export type Action =
  | { type: 'set_design'; slot: SlotId; design: Partial<Design> }
  | { type: 'set_production'; plan: BatchEntry[] }
  | { type: 'set_batch_size'; size: number }
  | { type: 'pause_production'; paused: boolean }
  | { type: 'restart_batch' }
  | { type: 'set_miners'; count: number }
  | { type: 'build'; building: BuildingType; place?: Place; workers?: 1 | 2 }
  | { type: 'cancel_build'; building?: BuildingType }
  | { type: 'set_component_target'; amount: number }
  | { type: 'set_crystal_reserve'; amount: number }
  | ({ type: 'set_tactics'; slot?: SlotId | 'all' } & TacticPatch);

export const STANCES: Stance[] = ['advance', 'hold', 'defend', 'retreat'];
export const ROUTES: Route[] = ['center', 'north', 'south', 'split'];
export const FORMATIONS: Formation[] = ['line', 'wedge', 'column', 'loose'];
export const RANGES: RangePolicy[] = ['auto', 'kite', 'close'];
export const FOCUSES: Focus[] = ['nearest', 'weakest', 'heavy', 'light', 'ranged', 'miners', 'buildings'];
export const PLACES: Place[] = ['base', 'forward', 'north', 'south'];

export type ActionError =
  | { code: 'schema'; detail: string }
  | { code: 'design'; slot: SlotId; problems: Problem[] }
  | { code: 'build'; reason: BuildError; building: BuildingType }
  | { code: 'noSlot'; slot: SlotId }
  | { code: 'nothingToCancel' };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const num = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : null;

/** Turn untrusted JSON into a well-formed action, or explain why it is not one. */
export function parseAction(raw: unknown): Action | { error: string } {
  if (!isObj(raw)) return { error: 'action is not an object' };
  const bad = (what: string) => ({ error: `${String(raw.type)}: ${what}` });
  switch (raw.type) {
    case 'set_design': {
      const slot = raw.slot ?? 'A';
      if (!has(SLOTS, slot)) return bad('unknown slot');
      if (!isObj(raw.design)) return bad('design missing');
      const d = raw.design;
      const out: Partial<Design> = {};
      for (const [key, value] of Object.entries(d)) {
        if (key === 'chassis') {
          if (!has(Object.keys(CHASSIS), value)) return bad(`unknown chassis ${String(value)}`);
          out.chassis = value as Design['chassis'];
        } else if (key === 'armor') {
          if (!has(Object.keys(ARMOR), value)) return bad(`unknown armor ${String(value)}`);
          out.armor = value as Design['armor'];
        } else if (key === 'weapon') {
          if (!has(Object.keys(WEAPONS), value)) return bad(`unknown weapon ${String(value)}`);
          out.weapon = value as Design['weapon'];
        } else if (key === 'drive') {
          if (!has(Object.keys(DRIVES), value)) return bad(`unknown drive ${String(value)}`);
          out.drive = value as Design['drive'];
        } else if (key === 'modules') {
          if (!Array.isArray(value) || value.length > MAX_MODULES || !value.every((m) => has(Object.keys(MODULES), m)))
            return bad('bad module list');
          out.modules = value as Design['modules'];
        } else return bad(`unknown field ${key}`);
      }
      return { type: 'set_design', slot, design: out };
    }
    case 'set_production': {
      if (!Array.isArray(raw.plan) || raw.plan.length === 0 || raw.plan.length > 3) return bad('plan must have 1-3 entries');
      const plan: BatchEntry[] = [];
      for (const e of raw.plan) {
        if (!isObj(e) || !has(SLOTS, e.slot)) return bad('unknown slot');
        const count = num(e.count, 1, 20);
        if (count === null) return bad('bad count');
        plan.push({ slot: e.slot, count });
      }
      return { type: 'set_production', plan };
    }
    case 'set_batch_size': {
      const size = num(raw.size, 1, 20);
      return size === null ? bad('bad size') : { type: 'set_batch_size', size };
    }
    case 'pause_production':
      return typeof raw.paused === 'boolean' ? { type: 'pause_production', paused: raw.paused } : bad('paused must be boolean');
    case 'restart_batch':
      return { type: 'restart_batch' };
    case 'set_miners': {
      const count = num(raw.count, 1, 12);
      return count === null ? bad('bad count') : { type: 'set_miners', count };
    }
    case 'build': {
      if (!has(Object.keys(BUILDINGS), raw.building) || raw.building === 'hq') return bad('unknown building');
      if (raw.place !== undefined && !has(PLACES, raw.place)) return bad('unknown place');
      const workers = raw.workers === 2 ? 2 : 1;
      return { type: 'build', building: raw.building as BuildingType, place: raw.place as Place | undefined, workers };
    }
    case 'cancel_build':
      if (raw.building !== undefined && !has(Object.keys(BUILDINGS), raw.building)) return bad('unknown building');
      return { type: 'cancel_build', building: raw.building as BuildingType | undefined };
    case 'set_component_target':
    case 'set_crystal_reserve': {
      const amount = num(raw.amount, 0, 1000);
      return amount === null ? bad('bad amount') : { type: raw.type, amount };
    }
    case 'set_tactics': {
      const out: Extract<Action, { type: 'set_tactics' }> = { type: 'set_tactics' };
      for (const [key, value] of Object.entries(raw)) {
        if (key === 'type' || value === undefined || value === null) continue;
        if (key === 'slot' && (value === 'all' || has(SLOTS, value))) out.slot = value as SlotId | 'all';
        else if (key === 'stance' && has(STANCES, value)) out.stance = value;
        else if (key === 'route' && has(ROUTES, value)) out.route = value;
        else if (key === 'formation' && has(FORMATIONS, value)) out.formation = value;
        else if (key === 'range' && has(RANGES, value)) out.range = value;
        else if (key === 'focus' && has(FOCUSES, value)) out.focus = value;
        else if (key === 'escort' && typeof value === 'boolean') out.escort = value;
        else if (key === 'retreatHp' && typeof value === 'number') out.retreatHp = Math.max(0, Math.min(0.7, value));
        else if (key === 'waveSize' && typeof value === 'number') out.waveSize = Math.max(1, Math.min(40, Math.round(value)));
        else return bad(`bad field ${key}`);
      }
      return out;
    }
    default:
      return { error: `unknown action type ${String(raw.type)}` };
  }
}

export function resolveDesign(w: World, side: Side, slot: SlotId, patch: Partial<Design>): Design {
  const st = w.sides[side];
  const base = st.designs[slot] ?? st.designs[st.activeSlot] ?? st.designs.A!;
  return { ...cloneDesign(base), ...patch, modules: [...(patch.modules ?? base.modules)] };
}

export interface Checked {
  ok: Action[];
  errors: ActionError[];
}

/** Validate a batch of actions in order, so that later ones may rely on earlier ones. */
export function checkActions(w: World, side: Side, actions: Action[]): Checked {
  const st = w.sides[side];
  const ok: Action[] = [];
  const errors: ActionError[] = [];
  const slots = new Set<SlotId>(SLOTS.filter((s) => st.designs[s]));
  const level = getLevel(w.levelId);
  let sites = 0;
  for (const a of actions) {
    if (a.type === 'set_design') {
      const design = resolveDesign(w, side, a.slot, a.design);
      const problems = validateDesign(design, designRules(w, side));
      if (problems.length) {
        errors.push({ code: 'design', slot: a.slot, problems });
        continue;
      }
      slots.add(a.slot);
    } else if (a.type === 'set_production') {
      const missing = a.plan.find((e) => !slots.has(e.slot));
      if (missing) {
        errors.push({ code: 'noSlot', slot: missing.slot });
        continue;
      }
    } else if (a.type === 'build') {
      let reason = buildError(w, side, a.building, a.place, allowedBuildings(w, side, level.buildable));
      if (!reason && sites++ >= 2) reason = 'sites';
      if (reason) {
        errors.push({ code: 'build', reason, building: a.building });
        continue;
      }
    } else if (a.type === 'cancel_build') {
      if (!w.buildings.some((b) => b.side === side && b.progress < 1 && (!a.building || b.type === a.building))) {
        errors.push({ code: 'nothingToCancel' });
        continue;
      }
    }
    ok.push(a);
  }
  return { ok, errors };
}

/** The AI opponent may raise what the level gives it; the player only what was unlocked. */
export function allowedBuildings(w: World, side: Side, playerList: BuildingType[]): BuildingType[] {
  if (side === 0) return playerList;
  const enemy: BuildingType[] = ['factory', 'power'];
  if (w.levelId >= 2) enemy.push('turret');
  if (w.levelId >= 3) enemy.push('dock');
  if (w.levelId >= 4) enemy.push('radar');
  if (w.levelId >= 5) enemy.push('dropoff');
  if (w.levelId >= 6) enemy.push('lab', 'arty');
  return enemy;
}

/** Execute checked actions. Returns what could not be executed. */
export function applyActions(w: World, side: Side, actions: Action[]): ActionError[] {
  const st = w.sides[side];
  const { ok, errors } = checkActions(w, side, actions);
  for (const a of ok) {
    switch (a.type) {
      case 'set_design':
        st.designs[a.slot] = resolveDesign(w, side, a.slot, a.design);
        st.activeSlot = a.slot;
        // a plan of one model follows the model that was just edited
        if (st.plan.length === 1) st.plan = [{ slot: a.slot, count: st.batchSize }];
        for (const f of st.factories) if (f.blocked === 'invalid') f.blocked = 'none';
        break;
      case 'set_production':
        st.plan = a.plan.map((e) => ({ ...e }));
        st.activeSlot = a.plan[0].slot;
        if (a.plan.length === 1) st.batchSize = a.plan[0].count;
        for (const f of st.factories) f.planIndex = 0;
        break;
      case 'set_batch_size':
        st.batchSize = a.size;
        st.plan = st.plan.map((e) => ({ slot: e.slot, count: st.plan.length === 1 ? a.size : e.count }));
        break;
      case 'pause_production':
        st.productionPaused = a.paused;
        break;
      case 'restart_batch':
        for (const f of st.factories) abortBatch(w, side, f);
        break;
      case 'set_miners':
        st.minerTarget = a.count;
        break;
      case 'build': {
        const reason = buildError(w, side, a.building, a.place, allowedBuildings(w, side, getLevel(w.levelId).buildable));
        if (reason) errors.push({ code: 'build', reason, building: a.building });
        else orderBuilding(w, side, a.building, a.place, a.workers ?? 1);
        break;
      }
      case 'cancel_build': {
        const sites = w.buildings.filter((b) => b.side === side && b.progress < 1 && b.hp > 0 && (!a.building || b.type === a.building));
        const b = sites[sites.length - 1];
        if (b) cancelBuilding(w, b);
        break;
      }
      case 'set_component_target':
        st.compTarget = a.amount;
        break;
      case 'set_crystal_reserve':
        st.crystalReserve = a.amount;
        break;
      case 'set_tactics': {
        const { type: _t, slot, ...patch } = a;
        if (slot && slot !== 'all') st.slotTactics[slot] = { ...st.slotTactics[slot], ...patch };
        else {
          Object.assign(st.tactics, patch);
          // a general order overrides per-model ones
          for (const key of Object.keys(st.slotTactics) as SlotId[]) {
            const over = st.slotTactics[key]!;
            for (const k of Object.keys(patch) as (keyof Tactic)[]) delete over[k];
            if (!Object.keys(over).length) delete st.slotTactics[key];
          }
        }
        if (patch.stance || patch.route || patch.formation) reassign(w, side);
        break;
      }
    }
  }
  return errors;
}

export const needsConfirmation = (a: Action) => a.type !== 'set_tactics' && a.type !== 'pause_production';
