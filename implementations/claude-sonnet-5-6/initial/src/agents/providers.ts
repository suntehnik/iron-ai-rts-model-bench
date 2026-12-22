// Where agent replies come from. All three produce the same JSON text, which then goes through
// one validation path: offline interpreter, fixed replies, or a real LLM behind the local server.
import { costValue, solve } from '../sim/solver.ts';
import type { Goals, Solution } from '../sim/solver.ts';
import { designRules } from '../sim/world.ts';
import { computeStats, sameDesign } from '../sim/design.ts';
import type { Design } from '../sim/design.ts';
import type { Side, World } from '../sim/types.ts';
import type { Lang } from '../i18n/index.ts';
import { t } from '../i18n/index.ts';
import type { Key } from '../i18n/index.ts';
import { hasDesignGoals, normalize, parse } from './parse.ts';
import type { Parsed } from './parse.ts';
import type { Role } from './context.ts';
import { estimateTokens } from './usage.ts';
import { findFixture } from './fixtures.ts';

export interface ProviderRequest {
  id: string;
  role: Role;
  lang: Lang;
  instruction: string;
  voice: boolean;
  system: string;
  context: string;
  /** design of the unconfirmed proposal that this order refines */
  previous?: Design;
}

export interface ProviderResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export type ProviderId = 'rules' | 'fixtures' | 'http';

export interface Provider {
  id: ProviderId;
  complete(req: ProviderRequest): Promise<ProviderResult>;
}

const estimated = (req: ProviderRequest, text: string): ProviderResult => ({
  text,
  inputTokens: estimateTokens(req.system + req.context + req.instruction),
  outputTokens: estimateTokens(text),
});

/** Design changes for a wish, as raw actions. */
function designActions(slot: string, design: Solution['design']) {
  return [{ type: 'set_design', slot, design }];
}

export function interpret(world: World, side: Side, req: Pick<ProviderRequest, 'role' | 'instruction' | 'voice' | 'lang' | 'previous'>): Record<string, unknown> {
  const p: Parsed = parse(req.instruction, { voice: req.voice });
  const st = world.sides[side];
  const actions: unknown[] = [];
  if (req.role === 'commander') {
    if (Object.keys(p.tactics).length) actions.push({ type: 'set_tactics', ...(p.tacticSlot ? { slot: p.tacticSlot } : {}), ...p.tactics });
    return { actions };
  }

  const slot = p.slot ?? st.activeSlot;
  const current = st.designs[slot] ?? st.designs[st.activeSlot]!;
  let options: unknown[] | undefined;
  let note: string | undefined;
  const goals: Goals = { ...p.goals };
  if (p.tactics.range === 'kite' && goals.weapon === undefined && /(постав|сделай|fit|mount|monta)/.test(normalize(req.instruction))) goals.range = 'up';
  if (hasDesignGoals(p)) {
    const rules = designRules(world, side);
    const res = solve(current, goals, rules);
    const price = (d: Design) => costValue(computeStats(d, rules));
    // "Cheaper" after a proposal means cheaper than that proposal, not than today's model (which
    // nothing may undercut): offer which of the earlier wishes to give up.
    const prev = req.previous && goals.cheaper ? req.previous : null;
    const wishes: Goals = { ...goals, cheaper: undefined };
    const trade: { dropped: string; design: Design }[] = [];
    if (prev)
      for (const k of ['armor', 'weapon', 'range', 'firepower', 'durability', 'chassis', 'drive', 'speed', 'modules'] as const) {
        if (wishes[k] === undefined) continue;
        const rest: Goals = { ...wishes, [k]: undefined };
        if (!Object.values(rest).some((v) => v !== undefined)) continue;
        const best = solve(current, rest, rules).best;
        if (best && price(best.design) < price(prev) && !sameDesign(best.design, current) && !trade.some((o) => sameDesign(o.design, best.design)))
          trade.push({ dropped: k, design: best.design });
      }
    if (prev && !trade.length) {
      // only one wish: look for a cheaper machine that still has the proposed gun
      const best = solve(prev, { cheaper: true, weapon: prev.weapon }, rules).best;
      if (best && price(best.design) < price(prev)) actions.push(...designActions(slot, best.design));
      else note = 'impossible';
    } else if (trade.length) {
      options = trade.slice(0, 3).map((o) => ({ label: t(`agent.drop.${o.dropped}` as Key, undefined, req.lang), actions: designActions(slot, o.design) }));
    } else if (res.best) {
      if (!st.designs[slot] || !sameDesign(res.best.design, current)) actions.push(...designActions(slot, res.best.design));
      else note = 'same';
    } else if (res.options.length) {
      options = res.options.map((o) => ({
        label: o.dropped.map((k) => t(`agent.drop.${k}` as Key, undefined, req.lang)).join(', '),
        actions: designActions(slot, o.design),
      }));
    } else note = 'impossible';
  }

  const miners = world.units.filter((u) => u.side === side && u.role === 'miner').length;
  if (p.minersSet !== undefined) actions.push({ type: 'set_miners', count: p.minersSet });
  else if (p.minersDelta !== undefined) actions.push({ type: 'set_miners', count: Math.max(1, Math.max(st.minerTarget, miners) + p.minersDelta) });
  if (p.mixWith) {
    const other = p.mixWith === 'A' ? 'B' : p.mixWith;
    actions.push({ type: 'set_production', plan: [{ slot: 'A', count: Math.max(2, st.batchSize - 2) }, { slot: other, count: 2 }] });
  }
  if (p.batchSize !== undefined) actions.push({ type: 'set_batch_size', size: p.batchSize });
  if (p.pause !== undefined) actions.push({ type: 'pause_production', paused: p.pause });
  if (p.restart) actions.push({ type: 'restart_batch' });
  if (p.build) actions.push({ type: 'build', ...p.build });
  if (p.cancelBuild) actions.push({ type: 'cancel_build' });
  if (p.compTarget !== undefined) actions.push({ type: 'set_component_target', amount: p.compTarget });
  if (p.crystalReserve !== undefined) actions.push({ type: 'set_crystal_reserve', amount: p.crystalReserve });
  return {
    actions,
    ...(options ? { options } : {}),
    ...(p.goals.maxCostIncreasePct !== undefined ? { max_cost_increase_pct: p.goals.maxCostIncreasePct } : {}),
    ...(p.guessedGun ? { guessed_gun: true } : {}),
    ...(note ? { note } : {}),
  };
}

export function rulesProvider(getWorld: () => World, side: Side): Provider {
  return {
    id: 'rules',
    async complete(req) {
      return estimated(req, JSON.stringify(interpret(getWorld(), side, req)));
    },
  };
}

export function fixturesProvider(): Provider {
  return {
    id: 'fixtures',
    async complete(req) {
      return estimated(req, findFixture(req.role, req.instruction, req.lang));
    },
  };
}

export interface HttpOptions {
  url?: string;
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
}

/** A real model behind server/serve.py. The request id lets the server answer retries from
 *  its cache, so a technical retry is never paid twice. */
export function httpProvider(o: HttpOptions = {}): Provider {
  const { url = 'api/llm', timeoutMs = 15000, retries = 1, fetchImpl } = o;
  return {
    id: 'http',
    async complete(req) {
      const body = JSON.stringify({
        id: req.id,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: `${req.context}\n\nORDER: ${req.instruction}` },
        ],
      });
      let last: unknown;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const res = await (fetchImpl ?? fetch)(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Foundry': '1' },
            body,
            signal: AbortSignal.timeout(timeoutMs),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
          if (typeof data.text !== 'string') throw new Error('empty reply');
          return {
            text: data.text,
            inputTokens: data.inputTokens ?? estimateTokens(body),
            outputTokens: data.outputTokens ?? estimateTokens(data.text),
          };
        } catch (e) {
          last = e;
        }
      }
      throw last instanceof Error ? last : new Error(String(last));
    },
  };
}
