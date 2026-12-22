// The agents as the player sees them: an order goes in, a checked proposal comes out.
// Design and spending changes wait for confirmation; tactics take effect at once.
import { t, tk } from '../i18n/index.ts';
import type { Lang, Key } from '../i18n/index.ts';
import { applyActions, checkActions, needsConfirmation, parseAction, resolveDesign } from '../sim/actions.ts';
import type { Action, ActionError } from '../sim/actions.ts';
import { computeStats, sameDesign } from '../sim/design.ts';
import type { Design } from '../sim/design.ts';
import { costValue, solve } from '../sim/solver.ts';
import { designRules } from '../sim/world.ts';
import type { Side, World } from '../sim/types.ts';
import { buildContext, systemPrompt } from './context.ts';
import type { Role } from './context.ts';
import { capitalize, consequences, describeAction, describeDesign, describeError } from './describe.ts';
import { hasProduction, hasTactics, hasDesignGoals, isRefinement, parse } from './parse.ts';
import type { Provider } from './providers.ts';
import { canSpend, charge } from './usage.ts';
import type { Usage } from './usage.ts';

export interface Choice {
  label: string;
  actions: Action[];
  /** design this choice would lead to, for the preview */
  design: Design | null;
}

export interface Proposal {
  role: Role;
  instruction: string;
  /** one entry for a plain proposal, several for a compromise */
  choices: Choice[];
}

export interface AgentMessage {
  from: 'player' | Role | 'system';
  text: string;
  time: number;
}

export interface Outcome {
  messages: AgentMessage[];
  /** actions already executed (tactics) */
  applied: Action[];
  proposal: Proposal | null;
}

const RATE_LIMIT_MS = 800;

export class AgentService {
  pending: Proposal | null = null;
  log: AgentMessage[] = [];
  autonomy = false;
  private counter = 0;
  private lastCall = -Infinity;
  private lastAutonomous = -Infinity;
  private noticeCursor = 0;
  private getWorld: () => World;
  private side: Side;
  provider: Provider;
  usage: Usage;
  getLang: () => Lang;
  now: () => number;

  constructor(o: { world: () => World; side: Side; provider: Provider; usage: Usage; lang: () => Lang; now?: () => number }) {
    this.getWorld = o.world;
    this.side = o.side;
    this.provider = o.provider;
    this.usage = o.usage;
    this.getLang = o.lang;
    this.now = o.now ?? (() => performance.now());
  }

  private say(out: Outcome, from: AgentMessage['from'], text: string) {
    const m = { from, text, time: this.getWorld().time };
    out.messages.push(m);
    this.log.push(m);
    if (this.log.length > 60) this.log.shift();
  }

  private blank(): Outcome {
    return { messages: [], applied: [], proposal: this.pending };
  }

  confirm(choice = 0): Outcome {
    const out = this.blank();
    const lang = this.getLang();
    const c = this.pending?.choices[choice];
    if (!this.pending || !c) {
      this.say(out, 'system', t('chat.nothingPending', undefined, lang));
      return out;
    }
    const role = this.pending.role;
    this.pending = null;
    out.proposal = null;
    const errors = applyActions(this.getWorld(), this.side, c.actions);
    out.applied = c.actions;
    if (errors.length) this.say(out, role, t('agent.rejected', { why: errors.map((e) => describeError(e, lang)).join('; ') }, lang));
    else {
      const design = c.actions.some((a) => a.type === 'set_design');
      this.say(out, role, t('agent.applied', undefined, lang) + (design ? ' ' + t('agent.nextBatch', undefined, lang) : ''));
    }
    return out;
  }

  cancel(): Outcome {
    const out = this.blank();
    const had = this.pending;
    this.pending = null;
    out.proposal = null;
    this.say(out, had?.role ?? 'system', t(had ? 'chat.cancelled' : 'chat.nothingPending', undefined, this.getLang()));
    return out;
  }

  /** A change picked by hand in the constructor: same checks and confirmation, no model call. */
  propose(actions: Action[], label: string): Outcome {
    const out = this.blank();
    const lang = this.getLang();
    const w = this.getWorld();
    const { ok, errors } = checkActions(w, this.side, actions);
    if (errors.length) this.say(out, 'engineer', t('agent.rejected', { why: errors.map((e) => describeError(e, lang)).join('; ') }, lang));
    if (!ok.length) return out;
    const d = ok.find((a) => a.type === 'set_design');
    const design = d && d.type === 'set_design' ? resolveDesign(w, this.side, d.slot, d.design) : null;
    this.setPending(out, 'engineer', label, [{ label: '', actions: ok, design }]);
    let msg = t('agent.proposal', { changes: ok.map((a) => describeAction(a, design, lang)).join('; ') }, lang);
    if (d && d.type === 'set_design' && design) {
      const before = w.sides[this.side].designs[d.slot] ?? w.sides[this.side].designs.A!;
      const list = consequences(before, design, designRules(w, this.side), lang);
      if (list.length) msg += ` ${capitalize(list.join(', '))}.`;
    }
    this.say(out, 'engineer', msg);
    return out;
  }

  /** Handle one order typed or spoken by the player. */
  async handle(instruction: string, opts: { voice?: boolean } = {}): Promise<Outcome> {
    const out = this.blank();
    const lang = this.getLang();
    const text = instruction.trim().slice(0, 400);
    if (!text) return out;
    this.say(out, 'player', text);
    // "cheaper" after a proposal refines it: the agent gets both orders together
    const previous = this.pending?.role === 'engineer' && isRefinement(text) ? this.pending : null;
    const p = parse(text, opts);

    // confirmations never need a model
    if (p.control === 'confirm' || (p.option && this.pending)) {
      const r = this.confirm((p.option ?? 1) - 1);
      return { ...r, messages: [...out.messages, ...r.messages] };
    }
    if (p.control === 'cancel') {
      const r = this.cancel();
      return { ...r, messages: [...out.messages, ...r.messages] };
    }
    if (!canSpend(this.usage)) {
      this.say(out, 'system', t('agent.limit', undefined, lang));
      return out;
    }
    if (this.now() - this.lastCall < RATE_LIMIT_MS) {
      this.say(out, 'system', t('agent.rate', undefined, lang));
      return out;
    }
    this.lastCall = this.now();

    const roles: Role[] = [];
    if (hasDesignGoals(p) || hasProduction(p) || p.goals.maxCostIncreasePct !== undefined) roles.push('engineer');
    if (hasTactics(p)) roles.push('commander');
    if (!roles.length) roles.push('engineer');
    this.pending = null;
    out.proposal = null;
    for (const role of roles) {
      const refines = role === 'engineer' ? previous : null;
      await this.ask(out, role, refines ? `${refines.instruction}. ${text}` : text, opts.voice === true, lang, false, refines?.choices[0]?.design ?? undefined);
    }
    return out;
  }

  /** Autonomous reaction to major events, rate limited and never spending resources. */
  async observe(): Promise<Outcome | null> {
    const w = this.getWorld();
    const fresh = w.notices.slice(this.noticeCursor).filter((n) => n.side === this.side);
    this.noticeCursor = w.notices.length;
    if (!this.autonomy || !canSpend(this.usage)) return null;
    const trigger = fresh.find((n) => n.code === 'newModel' || n.code === 'baseAttacked' || n.code === 'buildingLost');
    if (!trigger || w.time - this.lastAutonomous < 30) return null;
    this.lastAutonomous = w.time;
    const lang = this.getLang();
    const order = trigger.code === 'baseAttacked'
      ? { ru: 'Защищай базу', en: 'Defend the base', it: 'Difendi la base' }[lang]
      : { ru: 'Наступай', en: 'Advance', it: 'Avanza' }[lang];
    const out = this.blank();
    await this.ask(out, 'commander', order, false, lang, true);
    return out;
  }

  private async ask(out: Outcome, role: Role, instruction: string, voice: boolean, lang: Lang, autonomous = false, previous?: Design) {
    const w = this.getWorld();
    const id = `${w.seed}-${w.levelId}-${++this.counter}-${Math.floor(w.time * 1000)}`;
    const started = this.now();
    let raw: { text: string; inputTokens: number; outputTokens: number };
    try {
      raw = await this.provider.complete({
        id, role, lang, instruction, voice,
        system: systemPrompt(role, lang),
        context: buildContext(w, this.side, role, lang) +
          (previous ? `\nunconfirmed proposal: ${previous.chassis}/${previous.armor}/${previous.weapon}/${previous.drive}; the latest sentence of the order refines it` : ''),
        previous,
      });
    } catch (e) {
      this.say(out, 'system', t('agent.offline', { why: e instanceof Error ? e.message : String(e) }, lang));
      return;
    }
    if (this.getWorld() !== w) return; // the match was restarted while we waited
    charge(this.usage, role, id, { inputTokens: raw.inputTokens, outputTokens: raw.outputTokens, latencyMs: this.now() - started });
    this.interpretReply(out, role, instruction, voice, raw.text, lang, autonomous);
  }

  private interpretReply(out: Outcome, role: Role, instruction: string, voice: boolean, text: string, lang: Lang, autonomous: boolean) {
    const w = this.getWorld();
    let data: Record<string, unknown>;
    try {
      const start = text.indexOf('{');
      data = JSON.parse(text.slice(start, text.lastIndexOf('}') + 1));
      if (typeof data !== 'object' || data === null || !Array.isArray(data.actions)) throw new Error('no actions array');
    } catch (e) {
      this.say(out, role, t('agent.badReply', { why: e instanceof Error ? e.message.slice(0, 80) : 'JSON' }, lang));
      return;
    }

    const rejected: string[] = [];
    const read = (list: unknown): Action[] => {
      const good: Action[] = [];
      for (const item of Array.isArray(list) ? list.slice(0, 8) : []) {
        const a = parseAction(item);
        if ('error' in a) rejected.push(a.error);
        else if ((a.type === 'set_tactics') !== (role === 'commander')) rejected.push(`${a.type}: ${role}`);
        else good.push(a);
      }
      return good;
    };

    // the player's own price limit binds the model, whatever it claims
    const p = parse(instruction, { voice });
    const claimed = typeof data.max_cost_increase_pct === 'number' ? data.max_cost_increase_pct : undefined;
    const cap = p.goals.maxCostIncreasePct ?? claimed;
    const slotCost = (a: Extract<Action, { type: 'set_design' }>) => {
      const rules = designRules(w, this.side);
      const st = w.sides[this.side];
      const before = st.designs[a.slot] ?? st.designs[st.activeSlot]!;
      const after = resolveDesign(w, this.side, a.slot, a.design);
      return { before, after, pct: Math.round((costValue(computeStats(after, rules)) / costValue(computeStats(before, rules)) - 1) * 100), rules };
    };

    let actions = read(data.actions);
    let errors: ActionError[] = [];
    let overBudget = false;
    {
      const checked = checkActions(w, this.side, actions);
      errors = checked.errors;
      actions = checked.ok.filter((a) => {
        if (a.type !== 'set_design' || cap === undefined) return true;
        const { pct } = slotCost(a);
        if (pct <= cap) return true;
        overBudget = true;
        return false;
      });
    }

    const choiceOf = (label: string, list: Action[]): Choice => {
      const d = list.find((a) => a.type === 'set_design');
      return { label, actions: list, design: d && d.type === 'set_design' ? resolveDesign(w, this.side, d.slot, d.design) : null };
    };
    const describe = (list: Action[]) =>
      list.map((a) => describeAction(a, a.type === 'set_design' ? resolveDesign(w, this.side, a.slot, a.design) : null, lang)).join('; ');
    const explain = (a: Action) => {
      if (a.type !== 'set_design') return '';
      const { before, after, rules } = slotCost(a);
      const list = consequences(before, after, rules, lang);
      return list.length ? ` ${capitalize(list.join(', '))}.` : '';
    };

    const reply = typeof data.reply === 'string' ? data.reply.trim().slice(0, 600) : '';
    let choices: Choice[] = [];
    if (Array.isArray(data.options) && data.options.length) {
      for (const o of data.options.slice(0, 3) as Record<string, unknown>[]) {
        const list = checkActions(w, this.side, read(o?.actions));
        errors.push(...list.errors);
        if (list.ok.length) choices.push(choiceOf(String(o.label ?? ''), list.ok));
      }
    }

    // over budget with no alternative: the engineer of the engine offers a compromise
    if (overBudget && !choices.length) {
      const st = w.sides[this.side];
      const cur = st.designs[st.activeSlot]!;
      const res = solve(cur, { ...p.goals, maxCostIncreasePct: cap }, designRules(w, this.side));
      const list = res.best ? [{ design: res.best.design, dropped: [] as string[] }] : res.options;
      for (const o of list) {
        if (sameDesign(o.design, cur)) continue;
        const action: Action = { type: 'set_design', slot: st.activeSlot, design: o.design };
        choices.push(choiceOf(o.dropped.map((k) => t(`agent.drop.${k}` as Key, undefined, lang)).join(', '), [action]));
      }
      this.say(out, role, t('agent.rejected', { why: `+${cap}% max` }, lang));
    }

    if (errors.length) this.say(out, role, t('agent.rejected', { why: errors.map((e) => describeError(e, lang)).join('; ') }, lang));
    if (rejected.length) this.say(out, role, t('agent.rejected', { why: rejected.join('; ') }, lang));

    // tactics run immediately
    const now = actions.filter((a) => !needsConfirmation(a));
    if (now.length) {
      applyActions(w, this.side, now);
      out.applied.push(...now);
    }
    const later = actions.filter(needsConfirmation);

    // a reply the engine could not honour at all must not be presented as done
    const refused = (errors.length > 0 || rejected.length > 0 || overBudget) && !actions.length && !choices.length;
    if (reply && !refused) this.say(out, role, reply);

    if (choices.length) {
      this.setPending(out, role, instruction, choices);
      const head = reply ? '' : t('agent.compromise', undefined, lang) + ' ';
      const lines = choices.map((c, i) => {
        const a = c.actions.find((x) => x.type === 'set_design');
        return t('agent.option', { n: i + 1, text: `${c.label ? c.label + ': ' : ''}${describe(c.actions)}.` }, lang) + (a ? explain(a) : '');
      });
      this.say(out, role, head + lines.join('\n'));
    } else if (later.length) {
      this.setPending(out, role, instruction, [choiceOf('', later)]);
      if (autonomous) return;
      const design = later.find((a) => a.type === 'set_design');
      let msg = t('agent.proposal', { changes: describe(later) }, lang);
      if (design) msg += explain(design);
      if (data.guessed_gun) msg += ` («${tk('weapon', 'long', lang)}»?)`;
      this.say(out, role, msg);
    }
    if (now.length && !reply) this.say(out, role, t('agent.tactics', { changes: describe(now) }, lang));

    if (!choices.length && !later.length && !now.length && !reply && !errors.length && !rejected.length && !overBudget) {
      const st = w.sides[this.side];
      if (data.note === 'same') this.say(out, role, t('agent.alreadyOk', { design: describeDesign(st.designs[st.activeSlot]!, lang) }, lang));
      else if (data.note === 'impossible') this.say(out, role, t('agent.impossible', { why: instruction }, lang));
      else this.say(out, role, t('agent.unknown', undefined, lang));
    }
  }

  private setPending(out: Outcome, role: Role, instruction: string, choices: Choice[]) {
    // engineer and commander may answer the same order: only the engineer asks for confirmation
    this.pending = { role, instruction, choices };
    out.proposal = this.pending;
  }
}
