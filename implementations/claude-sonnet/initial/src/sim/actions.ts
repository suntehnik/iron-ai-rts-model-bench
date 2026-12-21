import type {
  World, Team, AgentAction, EngineerAction, CommanderAction, Design, DesignStats, SlotId, ActionResult, Order, BuildingKind, SiteSel, GroupSel,
} from './types.ts';
import { SLOT_IDS } from './types.ts';
import { PART_BY_ID, SLOT_KIND, BUILDINGS } from './data.ts';
import { computeStats, costValue, findCompromise, designAvailability } from './design.ts';
import type { Compromise } from './design.ts';
import { queueBatch, orderBuild, queueHarvesters, cancelQueue } from './economy.ts';

const GROUPS = ['all', 'light', 'medium', 'heavy', 'ranged', 'melee', 'artillery'];
const STANCES = ['advance', 'hold', 'defend', 'retreat', 'raid'];
const RANGES = ['default', 'close', 'max'];
const TARGETS = ['nearest', 'weakest', 'ranged', 'heavy', 'harvesters', 'buildings'];
const FORMS = ['line', 'column', 'spread'];
const BUILD_KINDS = ['power', 'factory', 'fabricator', 'turret', 'dock', 'radar', 'depot', 'lab'];
const SITES = ['base', 'forward', 'north', 'south'];

/** Turn arbitrary parsed JSON into a typed action or null. Nothing outside the whitelist survives. */
export function sanitizeAction(raw: any): AgentAction | null {
  if (!raw || typeof raw !== 'object' || typeof raw.type !== 'string') return null;
  const num = (v: any, a: number, b: number): number | null => (typeof v === 'number' && isFinite(v) ? Math.min(b, Math.max(a, v)) : null);
  switch (raw.type) {
    case 'design.set': {
      if (!raw.parts || typeof raw.parts !== 'object') return null;
      const parts: Partial<Record<SlotId, string>> = {};
      for (const [k, v] of Object.entries(raw.parts)) if (typeof v === 'string') parts[k as SlotId] = v;
      return { type: 'design.set', template: typeof raw.template === 'string' ? raw.template : undefined, parts };
    }
    case 'design.cost_limit': {
      if (raw.maxIncreasePct === null) return { type: 'design.cost_limit', maxIncreasePct: null };
      const n = num(raw.maxIncreasePct, 0, 300);
      return n === null ? null : { type: 'design.cost_limit', maxIncreasePct: n };
    }
    case 'template.select': return typeof raw.template === 'string' ? { type: 'template.select', template: raw.template } : null;
    case 'template.mix': {
      if (!raw.weights || typeof raw.weights !== 'object') return null;
      const weights: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw.weights)) { const n = num(v, 0, 10); if (n !== null) weights[k] = n; }
      return { type: 'template.mix', weights };
    }
    case 'batch.queue': { const n = num(raw.count, 1, 10); return n === null ? null : { type: 'batch.queue', template: typeof raw.template === 'string' ? raw.template : undefined, count: Math.round(n) }; }
    case 'production.auto': return { type: 'production.auto', enabled: !!raw.enabled, batchSize: num(raw.batchSize, 1, 10) === null ? undefined : Math.round(raw.batchSize) };
    case 'build': return BUILD_KINDS.includes(raw.building) ? { type: 'build', building: raw.building as BuildingKind, site: SITES.includes(raw.site) ? (raw.site as SiteSel) : undefined } : null;
    case 'economy.crystal_reserve': { const n = num(raw.amount, 0, 500); return n === null ? null : { type: 'economy.crystal_reserve', amount: Math.round(n) }; }
    case 'economy.harvesters': { const n = num(raw.target, 2, 10); return n === null ? null : { type: 'economy.harvesters', target: Math.round(n) }; }
    case 'queue.cancel': return { type: 'queue.cancel' };
    case 'plan.clear': return { type: 'plan.clear' };
    case 'plan.set': {
      const a: CommanderAction = { type: 'plan.set' };
      if (raw.group !== undefined) { if (!GROUPS.includes(raw.group)) return null; a.group = raw.group; }
      if (raw.stance !== undefined) { if (!STANCES.includes(raw.stance)) return null; a.stance = raw.stance; }
      if (raw.range !== undefined) { if (!RANGES.includes(raw.range)) return null; a.range = raw.range; }
      if (raw.target !== undefined) { if (!TARGETS.includes(raw.target)) return null; a.target = raw.target; }
      if (raw.formation !== undefined) { if (!FORMS.includes(raw.formation)) return null; a.formation = raw.formation; }
      if (raw.retreatHp !== undefined) { const n = num(raw.retreatHp, 0, 0.6); if (n === null) return null; a.retreatHp = n; }
      return a;
    }
  }
  return null;
}

export const isCommanderAction = (a: AgentAction): a is CommanderAction => a.type === 'plan.set' || a.type === 'plan.clear';

// ------------------------------------------------------------------ engineer: plan (preview) + commit
export interface PlanItem { action: AgentAction; ok: boolean; code: string; params?: Record<string, number | string>; changes?: Compromise['changes'] }

export interface DesignPreview {
  template: string;
  before: Design; after: Design;
  beforeStats: DesignStats; afterStats: DesignStats;
  changed: SlotId[];
  compromise: Compromise['changes'];
  costLimitPct: number | null;
}

export interface Proposal {
  team: Team;
  items: PlanItem[];
  designs: DesignPreview[];
  queue: { template: string; count: number; cost: { m: number; c: number; x: number }; time: number }[];
  costLimitPct: number | null | undefined;
  hasEffect: boolean;
}

export function planEngineer(w: World, team: Team, actions: AgentAction[]): Proposal {
  const ts = w.teams[team];
  const sel: string = w.cache.sel[team];
  const items: PlanItem[] = [];
  const designs: DesignPreview[] = [];
  const queue: Proposal['queue'] = [];
  let costLimit: number | null | undefined = undefined;
  for (const a of actions) if (a.type === 'design.cost_limit') costLimit = a.maxIncreasePct;
  const effLimit = costLimit !== undefined ? costLimit : ts.costLimitPct;
  const pending = new Map<string, Design>();
  for (const a of actions) {
    if (isCommanderAction(a)) { items.push({ action: a, ok: false, code: 'wrong_agent' }); continue; }
    const e = a as EngineerAction;
    switch (e.type) {
      case 'design.set': {
        const id = e.template ?? sel;
        const tpl = ts.templates.find(t => t.id === id);
        if (!tpl) { items.push({ action: a, ok: false, code: 'no_template', params: { template: id } }); break; }
        const requested: Partial<Record<SlotId, string>> = {};
        let bad = false;
        for (const [slot, part] of Object.entries(e.parts)) {
          const p = PART_BY_ID[part];
          if (!SLOT_IDS.includes(slot as SlotId) || !p || p.kind !== SLOT_KIND[slot as SlotId]) { items.push({ action: a, ok: false, code: 'unknown_part', params: { slot, part } }); bad = true; continue; }
          requested[slot as SlotId] = part;
        }
        if (bad && !Object.keys(requested).length) break;
        const base = pending.get(id) ?? tpl.design;
        const candidate: Design = { ...base, ...requested };
        const baseCost = costValue(computeStats(tpl.design).cost);
        const maxCost = effLimit !== null && effLimit !== undefined ? baseCost * (1 + effLimit / 100) : Infinity;
        const st = computeStats(candidate);
        let finalD = candidate, changes: Compromise['changes'] = [];
        let ok = true;
        if (!st.valid || designAvailability(candidate, ts).length || costValue(st.cost) > maxCost + 1e-6) {
          let c = findCompromise(candidate, ts, maxCost, Object.keys(requested) as SlotId[]);
          if (!c.ok) c = findCompromise(candidate, ts, maxCost, []);
          finalD = c.design; changes = c.changes; ok = c.ok;
        }
        if (!ok) { items.push({ action: a, ok: false, code: 'design_impossible' }); break; }
        pending.set(id, finalD);
        const before = tpl.design;
        const prev = designs.find(d => d.template === id);
        const preview: DesignPreview = {
          template: id, before, after: finalD, beforeStats: computeStats(before), afterStats: computeStats(finalD),
          changed: SLOT_IDS.filter(s => before[s] !== finalD[s]), compromise: changes, costLimitPct: effLimit ?? null,
        };
        if (prev) designs[designs.indexOf(prev)] = preview; else designs.push(preview);
        items.push({ action: a, ok: true, code: changes.length ? 'compromise' : 'design_ok', changes });
        break;
      }
      case 'design.cost_limit': items.push({ action: a, ok: true, code: 'cost_limit', params: { pct: e.maxIncreasePct ?? -1 } }); break;
      case 'batch.queue': {
        const id = e.template ?? sel;
        const tpl = ts.templates.find(t => t.id === id);
        if (!tpl) { items.push({ action: a, ok: false, code: 'no_template', params: { template: id } }); break; }
        const d = pending.get(id) ?? tpl.design;
        const st = computeStats(d);
        queue.push({ template: id, count: e.count, cost: { m: st.cost.m * e.count, c: st.cost.c * e.count, x: st.cost.x * e.count }, time: Math.round(st.buildTime * e.count) });
        items.push({ action: a, ok: true, code: 'batch_planned', params: { count: e.count } });
        break;
      }
      case 'build': {
        const def = BUILDINGS[e.building];
        const known = ts.unlockedBuildings.includes(e.building);
        items.push({ action: a, ok: known, code: known ? 'build_planned' : 'locked', params: { building: e.building, m: def.cost.m, c: def.cost.c, x: def.cost.x } });
        break;
      }
      default: items.push({ action: a, ok: true, code: 'planned' });
    }
  }
  const hasEffect = items.some(i => i.ok && i.code !== 'wrong_agent');
  return { team, items, designs, queue, costLimitPct: costLimit, hasEffect };
}

export function commitProposal(w: World, team: Team, p: Proposal): ActionResult[] {
  const ts = w.teams[team];
  const out: ActionResult[] = [];
  if (p.costLimitPct !== undefined) ts.costLimitPct = p.costLimitPct;
  for (const d of p.designs) {
    const tpl = ts.templates.find(t => t.id === d.template);
    if (tpl) { tpl.design = { ...d.after }; tpl.enabled = true; if (tpl.weight <= 0) tpl.weight = 1; w.cache.sel[team] = tpl.id; }
  }
  for (const it of p.items) {
    if (!it.ok) { out.push({ ok: false, code: it.code, params: it.params, action: it.action }); continue; }
    const e = it.action as EngineerAction;
    switch (e.type) {
      case 'design.set': out.push({ ok: true, code: it.code, action: e }); break;
      case 'design.cost_limit': out.push({ ok: true, code: 'cost_limit', params: it.params, action: e }); break;
      case 'template.select': if (ts.templates.some(t => t.id === e.template)) { w.cache.sel[team] = e.template; out.push({ ok: true, code: 'selected', params: { template: e.template }, action: e }); } else out.push({ ok: false, code: 'no_template', action: e }); break;
      case 'template.mix': {
        for (const [id, wt] of Object.entries(e.weights)) { const t = ts.templates.find(q => q.id === id); if (t) { t.weight = wt; t.enabled = wt > 0; } }
        out.push({ ok: true, code: 'mix_set', action: e }); break;
      }
      case 'batch.queue': { const r = queueBatch(w, team, e.template ?? w.cache.sel[team], e.count); out.push({ ok: r.ok, code: r.code, params: r.params, action: e }); break; }
      case 'production.auto': ts.autoProd = e.enabled; if (e.batchSize) ts.batchSize = e.batchSize; out.push({ ok: true, code: e.enabled ? 'auto_on' : 'auto_off', params: { n: ts.batchSize }, action: e }); break;
      case 'build': { const r = orderBuild(w, team, e.building, { site: e.site }); out.push({ ok: r.ok, code: r.code, params: r.params, action: e }); break; }
      case 'economy.crystal_reserve': ts.crystalReserve = e.amount; out.push({ ok: true, code: 'crystal_reserve', params: { n: e.amount }, action: e }); break;
      case 'economy.harvesters': { ts.harvesterTarget = e.target; const have = w.units.filter(u => u.team === team && u.kind === 'harvester').length; const r = have < e.target ? queueHarvesters(w, team, e.target - have) : { ok: true, code: 'harvesters_set' }; out.push({ ok: r.ok, code: r.ok ? 'harvesters_set' : r.code, params: { n: e.target }, action: e }); break; }
      case 'queue.cancel': { const n = cancelQueue(w, team); out.push({ ok: true, code: 'queue_cancelled', params: { n }, action: e }); break; }
    }
  }
  return out;
}

// ------------------------------------------------------------------ commander
export function applyCommander(w: World, team: Team, actions: AgentAction[]): ActionResult[] {
  const ts = w.teams[team];
  const out: ActionResult[] = [];
  for (const a of actions) {
    if (!isCommanderAction(a)) { out.push({ ok: false, code: 'wrong_agent', action: a }); continue; }
    if (a.type === 'plan.clear') { ts.plan = []; ts.waveGo = false; out.push({ ok: true, code: 'plan_cleared', action: a }); continue; }
    const group = (a.group ?? 'all') as GroupSel;
    const idx = ts.plan.findIndex(o => o.group === group);
    const prev: Order = idx >= 0 ? ts.plan[idx] : { group, stance: 'advance', range: 'default', target: 'nearest', retreatHp: 0.2, formation: 'line' };
    const next: Order = {
      group, stance: a.stance ?? prev.stance, range: a.range ?? prev.range, target: a.target ?? prev.target,
      retreatHp: a.retreatHp ?? prev.retreatHp, formation: a.formation ?? prev.formation,
    };
    if (idx >= 0) ts.plan[idx] = next; else { if (ts.plan.length >= 7) ts.plan.shift(); ts.plan.push(next); }
    // 'all' order must come first so group-specific orders override it
    ts.plan.sort((x, y) => (x.group === 'all' ? 0 : 1) - (y.group === 'all' ? 0 : 1));
    out.push({ ok: true, code: 'plan_set', params: { group, stance: next.stance, range: next.range, target: next.target, hp: next.retreatHp, formation: next.formation }, action: a });
  }
  return out;
}
