/**
 * Structured action schema shared by LLM agents, fixtures and the rule-based AI.
 * Everything coming from a model passes through `parseAgentResponse` (strict
 * validation: unknown fields, unknown actions and invalid values are rejected)
 * and is executed by the deterministic engine.
 */
import {
  ARMOR_IDS,
  CHASSIS_IDS,
  DRIVE_IDS,
  Design,
  DesignRequest,
  DesignStats,
  Goal,
  MODULE_IDS,
  Resolution,
  WEAPON_IDS,
  calcStats,
  diffDesign,
  resolveDesign,
} from '../sim/parts';
import type { Engage, Formation, Stance, TargetPriority, Tactics, Team, World } from '../sim/world';
import { BUILDABLE, BuildingType } from '../sim/buildings';

export type AgentRole = 'engineer' | 'commander';

export const STANCES: Stance[] = ['advance', 'hold', 'defend', 'retreat', 'raid'];
export const ENGAGES: Engage[] = ['close', 'max_range'];
export const TARGETS: TargetPriority[] = ['nearest', 'weakest', 'workers', 'buildings', 'heavy', 'light', 'artillery'];
export const FORMATIONS: Formation[] = ['line', 'wedge', 'column'];
export const GOALS: Goal[] = ['armor', 'power', 'speed', 'range', 'cost', 'build_time'];
export const PLACES = ['base', 'forward', 'north', 'south', 'auto'] as const;
export type Place = (typeof PLACES)[number];

export type Action =
  | ({ type: 'propose_design' } & DesignRequest)
  | { type: 'set_batch'; size: number }
  | { type: 'set_production'; on: boolean }
  | { type: 'build'; building: BuildingType; place: Place }
  | { type: 'train_workers'; count: number }
  | { type: 'set_reserve'; resource: 'components' | 'crystals'; value: number }
  | ({ type: 'set_tactics' } & Partial<Tactics>);

export const ROLE_ACTIONS: Record<AgentRole, Action['type'][]> = {
  engineer: ['propose_design', 'set_batch', 'set_production', 'build', 'train_workers', 'set_reserve'],
  commander: ['set_tactics'],
};

export interface ParsedResponse {
  ok: boolean;
  say: string;
  actions: Action[];
  errors: string[];
}

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Extract the first JSON object from raw model text (models sometimes wrap JSON in prose or ``` fences). */
export function extractJson(raw: string): unknown {
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no_json');
  return JSON.parse(body.slice(start, end + 1));
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], field: string, errors: string[]): T | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) return v as T;
  errors.push(`${field}=${JSON.stringify(v)} not in [${allowed.join(',')}]`);
  return undefined;
}

function num(v: unknown, field: string, lo: number, hi: number, errors: string[]): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !isFinite(v)) {
    errors.push(`${field} must be a number`);
    return undefined;
  }
  if (v < lo || v > hi) {
    errors.push(`${field}=${v} out of range [${lo},${hi}]`);
    return Math.max(lo, Math.min(hi, v));
  }
  return v;
}

function checkFields(a: Json, allowed: string[], errors: string[], type: string) {
  for (const k of Object.keys(a)) if (k !== 'type' && !allowed.includes(k)) errors.push(`${type}.${k}: field not allowed`);
}

export function parseAgentResponse(raw: string | unknown, role: AgentRole): ParsedResponse {
  const errors: string[] = [];
  let obj: unknown;
  try {
    obj = typeof raw === 'string' ? extractJson(raw) : raw;
  } catch {
    return { ok: false, say: '', actions: [], errors: ['invalid_json'] };
  }
  if (!isObj(obj)) return { ok: false, say: '', actions: [], errors: ['not_object'] };
  for (const k of Object.keys(obj)) if (!['say', 'actions'].includes(k)) errors.push(`${k}: top-level field not allowed`);
  const say = typeof obj.say === 'string' ? obj.say.slice(0, 400) : '';
  const list = Array.isArray(obj.actions) ? obj.actions : [];
  if (obj.actions !== undefined && !Array.isArray(obj.actions)) errors.push('actions must be an array');
  const actions: Action[] = [];
  for (const a of list.slice(0, 8)) {
    if (!isObj(a) || typeof a.type !== 'string') {
      errors.push('action without type');
      continue;
    }
    if (!ROLE_ACTIONS[role].includes(a.type as Action['type'])) {
      errors.push(`${a.type}: action not allowed for ${role}`);
      continue;
    }
    const e0 = errors.length;
    switch (a.type) {
      case 'propose_design': {
        checkFields(a, ['name', 'chassis', 'armor', 'weapon', 'drive', 'modules', 'maximize', 'sacrifice', 'max_cost_increase_pct', 'max_cost', 'min_speed'], errors, a.type);
        const req: DesignRequest = {};
        if (typeof a.name === 'string') req.name = a.name.slice(0, 24);
        req.chassis = oneOf(a.chassis, CHASSIS_IDS, 'chassis', errors);
        req.armor = oneOf(a.armor, ARMOR_IDS, 'armor', errors);
        req.weapon = oneOf(a.weapon, WEAPON_IDS, 'weapon', errors);
        req.drive = oneOf(a.drive, DRIVE_IDS, 'drive', errors);
        if (a.modules !== undefined) {
          if (!Array.isArray(a.modules)) errors.push('modules must be an array');
          else req.modules = a.modules.map((m) => oneOf(m, MODULE_IDS, 'modules[]', errors)).filter((m): m is NonNullable<typeof m> => !!m);
        }
        for (const k of ['maximize', 'sacrifice'] as const) {
          const v = a[k];
          if (v === undefined) continue;
          if (!Array.isArray(v)) errors.push(`${k} must be an array`);
          else req[k] = v.map((g) => oneOf(g, GOALS, `${k}[]`, errors)).filter((g): g is Goal => !!g);
        }
        req.maxCostIncreasePct = num(a.max_cost_increase_pct, 'max_cost_increase_pct', -90, 300, errors);
        req.maxCost = num(a.max_cost, 'max_cost', 10, 2000, errors);
        req.minSpeed = num(a.min_speed, 'min_speed', 0, 5, errors);
        for (const k of Object.keys(req) as (keyof DesignRequest)[]) if (req[k] === undefined) delete req[k];
        actions.push({ type: 'propose_design', ...req });
        break;
      }
      case 'set_batch': {
        checkFields(a, ['size'], errors, a.type);
        const size = num(a.size, 'size', 1, 8, errors);
        if (size !== undefined) actions.push({ type: 'set_batch', size: Math.round(size) });
        break;
      }
      case 'set_production':
        checkFields(a, ['on'], errors, a.type);
        if (typeof a.on === 'boolean') actions.push({ type: 'set_production', on: a.on });
        else errors.push('set_production.on must be boolean');
        break;
      case 'build': {
        checkFields(a, ['building', 'place'], errors, a.type);
        const building = oneOf(a.building, BUILDABLE, 'building', errors);
        const place = oneOf(a.place ?? 'auto', PLACES, 'place', errors) ?? 'auto';
        if (building) actions.push({ type: 'build', building, place });
        break;
      }
      case 'train_workers': {
        checkFields(a, ['count'], errors, a.type);
        const count = num(a.count, 'count', 1, 5, errors);
        if (count !== undefined) actions.push({ type: 'train_workers', count: Math.round(count) });
        break;
      }
      case 'set_reserve': {
        checkFields(a, ['resource', 'value'], errors, a.type);
        const resource = oneOf(a.resource, ['components', 'crystals'] as const, 'resource', errors);
        const value = num(a.value, 'value', 0, 500, errors);
        if (resource && value !== undefined) actions.push({ type: 'set_reserve', resource, value: Math.round(value) });
        break;
      }
      case 'set_tactics': {
        checkFields(a, ['stance', 'engage', 'target', 'retreat_hp', 'formation', 'rally_size', 'guard_workers'], errors, a.type);
        const t: Partial<Tactics> = {};
        const stance = oneOf(a.stance, STANCES, 'stance', errors);
        const engage = oneOf(a.engage, ENGAGES, 'engage', errors);
        const target = oneOf(a.target, TARGETS, 'target', errors);
        const formation = oneOf(a.formation, FORMATIONS, 'formation', errors);
        const retreat = num(a.retreat_hp, 'retreat_hp', 0, 0.8, errors);
        const rally = num(a.rally_size, 'rally_size', 1, 20, errors);
        if (stance) t.stance = stance;
        if (engage) t.engage = engage;
        if (target) t.target = target;
        if (formation) t.formation = formation;
        if (retreat !== undefined) t.retreatHp = retreat;
        if (rally !== undefined) t.rallySize = Math.round(rally);
        if (typeof a.guard_workers === 'boolean') t.guardWorkers = a.guard_workers;
        else if (a.guard_workers !== undefined) errors.push('guard_workers must be boolean');
        actions.push({ type: 'set_tactics', ...t });
        break;
      }
    }
    void e0;
  }
  return { ok: errors.length === 0 || actions.length > 0 || !!say, say, actions, errors };
}

// -------------------------------------------------------------- proposals

export interface DesignProposal {
  before: Design;
  beforeStats: DesignStats;
  after: Design;
  afterStats: DesignStats;
  resolution: Resolution;
  changes: string[];
  costDeltaPct: number;
}

export interface Plan {
  id: number;
  team: Team;
  role: AgentRole;
  instruction: string;
  say: string;
  design?: DesignProposal;
  other: Action[];
  errors: string[];
  needsConfirm: boolean;
  createdAt: number;
}

let planId = 1;

export function costTotal(s: DesignStats) {
  return s.cost.metal + s.cost.comp * 2 + s.cost.crystal * 3;
}

/** Build a plan from validated actions. Design changes are resolved but not applied yet. */
export function makePlan(world: World, team: Team, role: AgentRole, instruction: string, parsed: ParsedResponse): Plan {
  const tm = world.teams[team];
  const plan: Plan = { id: planId++, team, role, instruction, say: parsed.say, other: [], errors: [...parsed.errors], needsConfirm: false, createdAt: world.t };
  let base = world.activeDesign(team);
  for (const a of parsed.actions) {
    if (a.type === 'propose_design') {
      const { type: _t, ...req } = a;
      void _t;
      const res = resolveDesign(base, req, tm.available);
      if (!res.ok) {
        plan.errors.push('design_unresolvable');
        continue;
      }
      const name = req.name ?? autoName(res.design, tm.designs.length);
      const after = { ...res.design, name };
      const beforeStats = calcStats(base, tm.available);
      const afterStats = calcStats(after, tm.available);
      plan.design = {
        before: base,
        beforeStats,
        after,
        afterStats,
        resolution: res,
        changes: diffDesign(base, after),
        costDeltaPct: Math.round(((costTotal(afterStats) - costTotal(beforeStats)) / Math.max(1, costTotal(beforeStats))) * 100),
      };
      base = after;
      plan.needsConfirm = true;
    } else {
      plan.other.push(a);
      if (a.type === 'build' || a.type === 'train_workers') plan.needsConfirm = true;
    }
  }
  return plan;
}

const NAME_POOL = ['Бастион', 'Шмель', 'Гром', 'Клинок', 'Ёж', 'Таран', 'Сокол', 'Молот', 'Искра', 'Буйвол', 'Оса', 'Титан'];
export function autoName(d: Design, n: number): string {
  const base = d.chassis === 'heavy' ? (d.armor === 'heavy' ? 'Бастион' : 'Таран') : d.chassis === 'light' ? (d.weapon === 'laser' ? 'Искра' : 'Оса') : NAME_POOL[n % NAME_POOL.length];
  return `${base}-${n + 1}`;
}

export interface ApplyResult {
  applied: string[];
  failed: string[];
}

/** Execute a plan in the engine. Every action goes through engine validation. */
export function applyPlan(world: World, plan: Plan): ApplyResult {
  const r: ApplyResult = { applied: [], failed: [] };
  if (plan.design) {
    if (plan.design.changes.length === 0) r.applied.push('design_unchanged');
    else {
      const v = world.setDesign(plan.team, plan.design.after);
      if (v.length) r.failed.push(...v);
      else r.applied.push(`design:${plan.design.after.name}`);
    }
  }
  for (const a of plan.other) applyAction(world, plan.team, a, r);
  return r;
}

export function applyAction(world: World, team: Team, a: Action, r: ApplyResult = { applied: [], failed: [] }): ApplyResult {
  const tm = world.teams[team];
  switch (a.type) {
    case 'set_batch':
      world.setBatchSize(team, a.size);
      r.applied.push(`batch:${tm.batchSize}`);
      break;
    case 'set_production':
      tm.autoProduce = a.on;
      r.applied.push(`production:${a.on}`);
      break;
    case 'build': {
      const res = world.orderBuilding(team, a.building, a.place);
      if (res.ok) r.applied.push(`build:${a.building}`);
      else r.failed.push(`build:${a.building}:${res.error}`);
      break;
    }
    case 'train_workers':
      r.applied.push(`workers:+${world.trainWorkers(team, a.count)}`);
      break;
    case 'set_reserve':
      if (a.resource === 'components') tm.compReserve = a.value;
      else tm.crystalReserve = a.value;
      r.applied.push(`reserve:${a.resource}=${a.value}`);
      break;
    case 'set_tactics': {
      const { type: _t, ...t } = a;
      void _t;
      world.setTactics(team, t);
      r.applied.push(`tactics:${JSON.stringify(t)}`);
      break;
    }
    case 'propose_design': {
      const res = resolveDesign(world.activeDesign(team), a, tm.available);
      if (res.ok) {
        const v = world.setDesign(team, { ...res.design, name: a.name ?? autoName(res.design, tm.designs.length) });
        if (v.length) r.failed.push(...v);
        else r.applied.push('design');
      } else r.failed.push('design_unresolvable');
      break;
    }
  }
  return r;
}
