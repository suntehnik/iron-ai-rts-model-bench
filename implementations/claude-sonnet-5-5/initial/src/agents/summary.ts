/** Компактное состояние для контекста агентов: роль, инструкции, доступные действия, сводка машин/производства, последние события. */
import { BUILDINGS } from '../engine/catalog.ts';
import { DOCTRINE_LINE } from '../engine/campaign.ts';
import { designKey, evaluate, type Design } from '../engine/design.ts';
import type { Game } from '../engine/game.ts';
import type { Side } from '../engine/types.ts';
import type { Lang } from '../i18n.ts';

const r1 = (x: number) => Math.round(x * 10) / 10;

export function designBrief(d: Design, g?: Game, side?: Side): Record<string, unknown> {
  const s = evaluate(d, g && side !== undefined ? g.sides[side].avail : undefined);
  return { d: designKey(d), hp: Math.round(s.hp), arm: s.armor, dps: r1(s.dps), rng: s.range, spd: r1(s.speed), cost: Math.round(s.cost.metal), comp: s.cost.comp };
}

export function intelSummary(g: Game, side: Side): Record<string, unknown> {
  const I = g.intel[side];
  const seen = [...I.seen.values()].sort((a, b) => b.t - a.t).slice(0, 5).map((r) => ({ ...designBrief(r.design), n: r.count, ago: Math.round(g.time - r.t) }));
  const out: Record<string, unknown> = { seen, lastContactAgo: I.lastContact < 0 ? null : Math.round(g.time - I.lastContact) };
  if (I.exact) out.radar = { armyCount: I.exact.count, building: I.exact.building, workers: I.exact.workers };
  return out;
}

export function baseSummary(g: Game, side: Side, lang: Lang): Record<string, unknown> {
  const S = g.sides[side];
  const army = g.armyOf(side);
  const groups = new Map<string, { n: number; hp: number }>();
  for (const u of army) {
    const e = groups.get(u.designKey) ?? { n: 0, hp: 0 };
    e.n++; e.hp += u.hp / u.maxHp;
    groups.set(u.designKey, e);
  }
  const factories = g.doneOf(side, 'factory');
  return {
    t: Math.round(g.time),
    map: g.map.describe(lang),
    res: { metal: Math.round(S.metal), comp: Math.round(S.comp), crystal: Math.round(S.crystal) },
    power: { supply: S.powerSupply, demand: Math.round(S.powerDemand) },
    pop: `${S.pop}/${S.popCap}`,
    workers: g.workersOf(side).length,
    army: [...groups].map(([k, v]) => ({ d: k, n: v.n, hp: r1(v.hp / v.n) })),
    queue: factories.map((f) => f.queue.map((b) => ({ d: designKey(b.design), left: b.count - b.done }))),
    buildings: [...new Set(g.buildings.filter((b) => b.side === side && b.done).map((b) => b.type))],
    scaffolds: g.buildings.filter((b) => b.side === side && !b.done).map((b) => ({ type: b.type, p: Math.round(b.progress * 100) })),
    avail: g.buildingsFor(side).filter((b) => BUILDINGS[b]),
    crystals: g.level.crystals,
    events: g.intel[side].recentEvents.slice(-4).map((e) => ({ ago: Math.round(g.time - e.t), c: e.code })),
  };
}

export function productionState(g: Game, side: Side, lang: Lang, active: Design, draft: Design | null): Record<string, unknown> {
  const o = baseSummary(g, side, lang);
  o.active = designBrief(active, g, side);
  if (draft) o.draft = designBrief(draft, g, side);
  o.enemy = intelSummary(g, side);
  return o;
}
export function tacticsState(g: Game, side: Side, lang: Lang, withDoctrine = false): Record<string, unknown> {
  const o = baseSummary(g, side, lang);
  o.plan = g.sides[side].plan.rules;
  o.enemy = intelSummary(g, side);
  if (withDoctrine) o.doctrine = DOCTRINE_LINE[g.level.doctrine][lang];
  return o;
}
