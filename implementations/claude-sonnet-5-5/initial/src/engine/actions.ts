/**
 * Структурированные команды: единственный путь изменить мир извне движка (игрок, LLM-агенты, правиловый ИИ).
 * Каждая команда проверяется; движок исполняет, а не доверяет.
 */
import { BUILDINGS, ECON, PLAYER_BUILDABLE, type BuildingId, type Cost } from './catalog.ts';
import { batchTime, evaluate, type Design } from './design.ts';
import type { CmdResult, Game } from './game.ts';
import type { Pad } from './map.ts';
import type { Batch, Building, Side, TacticRule } from './types.ts';
import { TACTIC_GROUPS } from './types.ts';

export type Place = 'base' | 'forward' | 'north' | 'south' | 'center';
export type Cmd =
  | { type: 'order_batch'; design: Design; count: number; name?: string }
  | { type: 'cancel_batch'; factoryId: number; batchId: number }
  | { type: 'order_workers'; count: number }
  | { type: 'build'; building: BuildingId; place?: Place; padId?: number }
  | { type: 'cancel_build'; id: number }
  | { type: 'add_builder'; id: number }
  | { type: 'set_plan'; group: string; rule: Partial<TacticRule> }
  | { type: 'reset_plan' }
  | { type: 'set_economy'; compReserve?: number; crystalReserve?: number; workerTarget?: number };

const FAIL = (code: string, params?: CmdResult['params']): CmdResult => ({ ok: false, code, params });

export function factoryLoad(f: Building): number {
  let t = 0;
  for (const b of f.queue) t += batchTime(b.stats, b.count, b.done) - b.progress;
  return t;
}
export function buildingCost(g: Game, side: Side, type: BuildingId, pad: Pad): Cost {
  const c = BUILDINGS[type].cost;
  const k = pad.zone === 'forward' ? ECON.forwardCostMult : 1;
  const crystalToMetal = g.level.crystals || c.crystal === 0 ? 0 : c.crystal * 6;
  void side;
  return { metal: Math.ceil((c.metal + crystalToMetal) * k), comp: c.comp, crystal: g.level.crystals ? c.crystal : 0 };
}

export function pickPad(g: Game, side: Side, type: BuildingId, place?: Place, padId?: number): Pad | null {
  const def = BUILDINGS[type];
  const free = (p: Pad) => p.building === null && (p.owner === side || p.owner === -1);
  if (padId !== undefined) {
    const p = g.map.pads[padId];
    if (!p || !free(p)) return null;
    if (def.forwardOnly && p.zone !== 'forward') return null;
    return p;
  }
  const hq = g.map.hq[side], en = g.map.hq[side === 0 ? 1 : 0];
  let cand = g.map.pads.filter(free);
  if (def.forwardOnly) cand = cand.filter((p) => p.zone === 'forward');
  if (place === 'forward') cand = cand.filter((p) => p.zone === 'forward');
  else if (place === 'north' || place === 'south' || place === 'center') cand = cand.filter((p) => p.region === place);
  else cand = cand.filter((p) => p.zone === 'base' || def.forwardOnly);
  if (!cand.length) return null;
  const frontFirst = type === 'turret' || type === 'arty' || type === 'radar';
  cand.sort((a, b) => {
    const da = frontFirst ? Math.hypot(a.x - en.x, a.y - en.y) : Math.hypot(a.x - hq.x, a.y - hq.y);
    const db = frontFirst ? Math.hypot(b.x - en.x, b.y - en.y) : Math.hypot(b.x - hq.x, b.y - hq.y);
    return da - db || a.id - b.id;
  });
  return cand[0];
}

export function runCommand(g: Game, side: Side, cmd: Cmd): CmdResult {
  const S = g.sides[side];
  g.cmdLog.push({ tick: g.tick, side, cmd });
  switch (cmd.type) {
    case 'order_batch': {
      const count = Math.max(1, Math.min(12, Math.floor(cmd.count)));
      const st = evaluate(cmd.design, S.avail);
      if (!st.valid) return FAIL('invalidDesign', { issues: st.errors.map((e) => e.code).join(',') });
      const factories = g.doneOf(side, 'factory');
      if (!factories.length) return FAIL('noFactory');
      const cost: Cost = { metal: st.cost.metal * count, comp: st.cost.comp * count, crystal: st.cost.crystal * count };
      if (!g.canAfford(side, cost)) return FAIL('noFunds', { metal: Math.max(0, Math.ceil(cost.metal - S.metal)), comp: Math.max(0, Math.ceil(cost.comp - S.comp)), crystal: Math.max(0, Math.ceil(cost.crystal - S.crystal)) });
      factories.sort((a, b) => factoryLoad(a) - factoryLoad(b) || a.id - b.id);
      g.spend(side, cost);
      const batch: Batch = { id: g.nextId++, design: { ...cmd.design }, stats: st, count, done: 0, progress: 0, paid: cost, name: cmd.name ?? '' };
      factories[0].queue.push(batch);
      return { ok: true, code: 'batchQueued', id: batch.id, params: { count, time: Math.round(batchTime(st, count)) } };
    }
    case 'cancel_batch': {
      const f = g.buildingById.get(cmd.factoryId);
      if (!f || f.side !== side) return FAIL('notFound');
      const i = f.queue.findIndex((b) => b.id === cmd.batchId);
      if (i < 0) return FAIL('notFound');
      const b = f.queue[i];
      const left = b.count - b.done;
      g.refund(side, { metal: b.stats.cost.metal * left, comp: b.stats.cost.comp * left, crystal: b.stats.cost.crystal * left });
      f.queue.splice(i, 1);
      return { ok: true, code: 'batchCancelled' };
    }
    case 'order_workers': {
      const hq = g.doneOf(side, 'hq')[0];
      if (!hq) return FAIL('noHq');
      const n = Math.max(1, Math.min(10, Math.floor(cmd.count)));
      const c: Cost = { metal: ECON.workerCost.metal * n, comp: 0, crystal: 0 };
      if (!g.canAfford(side, c)) return FAIL('noFunds', { metal: Math.ceil(c.metal - S.metal), comp: 0, crystal: 0 });
      g.spend(side, c);
      hq.wq += n;
      return { ok: true, code: 'workersQueued', params: { count: n } };
    }
    case 'build': {
      const type = cmd.building;
      if (!(type in BUILDINGS) || type === 'hq' || type === 'works') return FAIL('badBuilding');
      const allowed = g.buildingsFor(side).includes(type) || (g.opts.mode === 'aivai' && PLAYER_BUILDABLE.includes(type)) || (side === 1 && g.opts.mode !== 'arena' && (type === 'arty' || type === 'depot'));
      if (!allowed) return FAIL('locked', { building: type });
      if (type === 'lab' && (g.buildings.some((b) => b.side === side && b.type === 'lab'))) return FAIL('already');
      if (type === 'factory' && g.buildings.filter((b) => b.side === side && b.type === 'factory').length >= 2) return FAIL('already');
      const active = g.buildings.filter((b) => b.side === side && !b.done).length;
      if (active >= ECON.maxConstruction) return FAIL('tooManyBuilds');
      const pad = pickPad(g, side, type, cmd.place, cmd.padId);
      if (!pad) return FAIL('noPad', { place: cmd.place ?? 'base' });
      if (!g.workersOf(side).length) return FAIL('noWorkers');
      const cost = buildingCost(g, side, type, pad);
      if (!g.canAfford(side, cost)) return FAIL('noFunds', { metal: Math.max(0, Math.ceil(cost.metal - S.metal)), comp: Math.max(0, Math.ceil(cost.comp - S.comp)), crystal: Math.max(0, Math.ceil(cost.crystal - S.crystal)) });
      g.spend(side, cost);
      const b = g.addBuilding(side, type, pad.x, pad.y, pad.id, false);
      b.paid = cost;
      g.assignBuilder(b);
      return { ok: true, code: 'buildStarted', id: b.id, params: { building: type, zone: pad.zone, region: pad.region } };
    }
    case 'cancel_build': {
      const b = g.buildingById.get(cmd.id);
      if (!b || b.side !== side || b.done) return FAIL('notFound');
      for (const id of b.builders) { const w = g.unitById.get(id); if (w) { w.buildId = -1; w.wstate = 'idle'; } }
      g.refund(side, { metal: Math.floor(b.paid.metal * ECON.buildRefund), comp: Math.floor(b.paid.comp * ECON.buildRefund), crystal: Math.floor(b.paid.crystal * ECON.buildRefund) });
      g.removeBuilding(b);
      return { ok: true, code: 'buildCancelled' };
    }
    case 'add_builder': {
      const b = g.buildingById.get(cmd.id);
      if (!b || b.side !== side || b.done) return FAIL('notFound');
      if (b.builders.length >= 2) return FAIL('already');
      return g.assignBuilder(b, true) ? { ok: true, code: 'builderAdded' } : FAIL('noWorkers');
    }
    case 'set_plan': {
      if (!(TACTIC_GROUPS as readonly string[]).includes(cmd.group)) return FAIL('badGroup');
      const r = sanitizeRule(cmd.rule);
      S.plan.rules[cmd.group] = { ...(S.plan.rules[cmd.group] ?? {}), ...r };
      S.plan.version++;
      return { ok: true, code: 'planSet' };
    }
    case 'reset_plan':
      S.plan = { rules: { all: {} }, version: S.plan.version + 1 };
      return { ok: true, code: 'planReset' };
    case 'set_economy': {
      if (cmd.compReserve !== undefined) S.compReserve = Math.max(0, Math.min(600, cmd.compReserve));
      if (cmd.crystalReserve !== undefined) S.crystalReserve = Math.max(0, Math.min(400, cmd.crystalReserve));
      if (cmd.workerTarget !== undefined) S.workerTarget = Math.max(2, Math.min(14, cmd.workerTarget));
      return { ok: true, code: 'economySet' };
    }
  }
}

const STANCES = ['advance', 'hold', 'defend', 'retreat', 'raid'];
const RANGES = ['long', 'close', 'auto'];
const FOCI = ['nearest', 'weakest', 'strongest', 'ranged', 'workers', 'buildings'];
const OBJ = ['hq', 'mines', 'center'];
const FORM = ['tight', 'spread', 'screen'];
export function sanitizeRule(r: Partial<TacticRule>): Partial<TacticRule> {
  const o: Partial<TacticRule> = {};
  if (r.stance && STANCES.includes(r.stance)) o.stance = r.stance;
  if (r.range && RANGES.includes(r.range)) o.range = r.range;
  if (r.focus && FOCI.includes(r.focus)) o.focus = r.focus;
  if (r.objective && OBJ.includes(r.objective)) o.objective = r.objective;
  if (r.formation && FORM.includes(r.formation)) o.formation = r.formation;
  if (typeof r.retreatHp === 'number' && isFinite(r.retreatHp)) o.retreatHp = Math.max(0, Math.min(0.8, r.retreatHp));
  if (typeof r.escort === 'boolean') o.escort = r.escort;
  if (typeof r.waveSize === 'number' && isFinite(r.waveSize)) o.waveSize = Math.max(1, Math.min(20, Math.round(r.waveSize)));
  return o;
}
