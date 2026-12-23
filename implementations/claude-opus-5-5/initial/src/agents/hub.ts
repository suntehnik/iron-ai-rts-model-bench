/**
 * Agent hub: routes instructions to the engineer / commander agents, enforces
 * the same decision-rate limit for both sides, budget limits, caching, retries
 * without double charging, and converts responses into validated plans.
 * The game loop never waits for it (async).
 */
import { AgentRole, Plan, applyPlan, makePlan, parseAgentResponse, ApplyResult } from './actions';
import { LLMProvider, LLMResponse } from './provider';
import { Meter, Service, estimateTokens } from './metering';
import { systemPrompt, userPrompt } from './prompt';
import { normalize, routeInstruction } from './fixtures';
import type { Tactics, Team, World } from '../sim/world';
import type { Lang } from '../ui/i18n';

export const RATE_LIMIT = {
  /** minimum seconds (game time) between AI decisions of one agent — identical for both sides */
  playerInterval: 2,
  autonomousInterval: 20,
};

export interface AgentMessage {
  id: number;
  team: Team;
  from: 'player' | AgentRole | 'engine' | 'system';
  text: string;
  source?: string;
  t: number;
  planId?: number;
  kind?: 'info' | 'warn' | 'error' | 'ok';
}

export interface HubOptions {
  autoConfirm: boolean;
  autonomous: boolean;
}

let msgId = 1;
let reqSeq = 1;

export class AgentHub {
  messages: AgentMessage[] = [];
  pending: Plan | null = null;
  busy: Record<AgentRole, boolean> = { engineer: false, commander: false };
  lastCall: Record<AgentRole, number> = { engineer: -99, commander: -99 };
  lastAutonomous = -99;
  undoTactics: Tactics | null = null;
  private cache = new Map<string, string>();
  private queue: { role: AgentRole; text: string; kind: string }[] = [];
  onMessage: ((m: AgentMessage) => void) | null = null;
  onPlan: ((p: Plan | null) => void) | null = null;
  onApplied: ((p: Plan, r: ApplyResult) => void) | null = null;
  budgetWarned: 'ok' | 'low' | 'exhausted' = 'ok';
  /** when the budget runs out the rule AI takes over the commander role */
  fallbackActive = false;

  constructor(
    public world: World,
    public team: Team,
    public provider: LLMProvider,
    public meter: Meter,
    public lang: () => Lang,
    public opts: HubOptions,
    public tr: (k: string, v?: Record<string, string | number>) => string,
  ) {}

  post(from: AgentMessage['from'], text: string, extra: Partial<AgentMessage> = {}) {
    const m: AgentMessage = { id: msgId++, team: this.team, from, text, t: this.world.t, ...extra };
    this.messages.push(m);
    if (this.messages.length > 80) this.messages.shift();
    this.onMessage?.(m);
    return m;
  }

  estimate(role: AgentRole, instruction: string): number {
    const sys = systemPrompt(role, this.lang());
    const user = userPrompt(this.world, this.team, instruction);
    return Meter.price(role === 'engineer' ? 'llm_engineer' : 'llm_commander', { tokensIn: estimateTokens(sys + user), tokensOut: 120 });
  }

  /** Player instruction (text or recognised voice). Returns the plan (or null). */
  async instruct(text: string, forceRole?: AgentRole): Promise<Plan | null> {
    const clean = text.trim();
    if (!clean) return null;
    const role = forceRole ?? routeInstruction(clean);
    this.post('player', clean);
    return this.request(role, clean, 'player');
  }

  /** Autonomous re-planning by the commander on significant events (rate limited). */
  async onEvent(type: string): Promise<Plan | null> {
    if (!this.opts.autonomous) return null;
    if (this.world.t - this.lastAutonomous < RATE_LIMIT.autonomousInterval) return null;
    if (this.busy.commander) return null;
    this.lastAutonomous = this.world.t;
    return this.request('commander', `[event] ${type}`, `event:${type}`);
  }

  async request(role: AgentRole, instruction: string, kind: string): Promise<Plan | null> {
    const service: Service = role === 'engineer' ? 'llm_engineer' : 'llm_commander';
    // equal rate limit for all participants
    const since = this.world.t - this.lastCall[role];
    if (this.busy[role] || since < RATE_LIMIT.playerInterval) {
      if (kind === 'player') {
        this.queue = this.queue.filter((q) => q.role !== role);
        this.queue.push({ role, text: instruction, kind });
        this.post('system', this.tr('rateLimited'), { kind: 'warn' });
      }
      return null;
    }
    const est = this.estimate(role, instruction);
    const status = this.meter.status(est);
    if (status === 'exhausted') {
      this.fallbackActive = true;
      if (this.budgetWarned !== 'exhausted') this.post('system', this.tr('budgetOut'), { kind: 'error' });
      this.budgetWarned = 'exhausted';
      return null;
    }
    if (status === 'low' && this.budgetWarned === 'ok') {
      this.post('system', this.tr('budgetLow'), { kind: 'warn' });
      this.budgetWarned = 'low';
    }
    this.busy[role] = true;
    this.lastCall[role] = this.world.t;
    const lang = this.lang();
    const doctrine = this.team === 1 ? this.world.level.doctrine : undefined;
    const system = systemPrompt(role, lang, doctrine);
    const user = userPrompt(this.world, this.team, instruction);
    const cacheKey = `${role}|${lang}|${normalize(instruction)}`;
    const reqId = `r${reqSeq++}`;
    let resp: LLMResponse | null = null;
    try {
      const cached = kind === 'player' ? this.cache.get(cacheKey) : undefined;
      if (cached) {
        resp = { text: cached, tokensIn: 0, tokensOut: 0, latencyMs: 0, source: 'cache' };
        this.meter.recordCached(service);
      } else {
        // one technical retry; the result is charged once (same request id)
        for (let attempt = 0; attempt < 2 && !resp; attempt++) {
          const t0 = performance.now();
          try {
            resp = await this.provider.complete({ id: reqId, role, system, user, instruction, lang, kind });
          } catch {
            this.meter.recordError(service, performance.now() - t0);
          }
        }
        if (!resp) {
          this.post('system', 'LLM error', { kind: 'error' });
          return null;
        }
        this.meter.charge(service, reqId, { tokensIn: resp.tokensIn, tokensOut: resp.tokensOut, latencyMs: resp.latencyMs });
      }
    } finally {
      this.busy[role] = false;
    }
    const parsed = parseAgentResponse(resp.text, role);
    if (parsed.actions.length && resp.source !== 'cache' && parsed.errors.length === 0 && kind === 'player') this.cache.set(cacheKey, resp.text);
    const plan = makePlan(this.world, this.team, role, instruction, parsed);
    const srcLabel = this.tr(resp.source === 'fixture' ? 'sourceFixture' : resp.source === 'rules' ? 'sourceRules' : resp.source === 'cache' ? 'sourceCache' : 'sourceNet');
    if (parsed.say) this.post(role, parsed.say, { source: `${srcLabel} · ${Math.round(resp.latencyMs)}ms`, planId: plan.id });
    if (plan.errors.length) this.post('engine', `${this.tr('rejected')}: ${plan.errors.join('; ')}`, { kind: 'error' });
    if (plan.design?.resolution && !plan.design.resolution.exact) {
      this.post('engine', this.describeCompromise(plan), { kind: 'warn' });
    }
    if (!plan.design && plan.other.length === 0) {
      this.drainQueue();
      return plan;
    }
    if (plan.needsConfirm && !this.opts.autoConfirm) {
      this.pending = plan;
      this.onPlan?.(plan);
    } else {
      this.apply(plan);
    }
    this.drainQueue();
    return plan;
  }

  describeCompromise(plan: Plan): string {
    const d = plan.design!;
    const parts = d.resolution.deviations.map((dev) => {
      const [slot, change] = dev.split(':');
      const [from, to] = change.split('->');
      const name = (id: string) => (slot === 'modules' ? id.split('+').map((m) => (m === '-' ? '—' : this.tr(`module.${m}`))).join('+') : this.tr(`${slot}.${id}`));
      return `${this.tr('slot.' + slot)}: ${name(from)} → ${name(to)}`;
    });
    const why = d.resolution.reasons.map((r) => this.tr(`v.${r.code}`)).filter((x, i, a) => a.indexOf(x) === i);
    return `${this.tr('compromise')}: ${parts.join(', ') || this.tr('noChanges')}${why.length ? ` (${why.join(', ')})` : ''}`;
  }

  private drainQueue() {
    if (!this.queue.length) return;
    const q = this.queue.shift()!;
    const wait = Math.max(0, (RATE_LIMIT.playerInterval - (this.world.t - this.lastCall[q.role])) * 1000);
    setTimeout(() => void this.request(q.role, q.text, q.kind), wait + 50);
  }

  confirm(): ApplyResult | null {
    const p = this.pending;
    if (!p) return null;
    this.pending = null;
    this.onPlan?.(null);
    return this.apply(p);
  }

  cancel() {
    if (!this.pending) return;
    this.pending = null;
    this.onPlan?.(null);
    this.post('engine', this.tr('cancelled'), { kind: 'info' });
  }

  apply(plan: Plan): ApplyResult {
    if (plan.other.some((a) => a.type === 'set_tactics')) this.undoTactics = { ...this.world.teams[this.team].tactics };
    const r = applyPlan(this.world, plan);
    const failed = r.failed.map((f) => {
      const code = f.split(':').pop()!;
      return this.tr(`e.${code}`) !== `e.${code}` ? `${f.split(':')[1] ?? ''} — ${this.tr(`e.${code}`)}` : f;
    });
    if (r.applied.length) this.post('engine', `${this.tr('applied')}: ${r.applied.map((a) => this.prettyApplied(a)).join(', ')}`, { kind: 'ok' });
    if (failed.length) this.post('engine', failed.join('; '), { kind: 'error' });
    this.onApplied?.(plan, r);
    return r;
  }

  undo() {
    if (!this.undoTactics) return;
    this.world.setTactics(this.team, this.undoTactics);
    this.undoTactics = null;
    this.post('engine', this.tr('undo'), { kind: 'info' });
  }

  private prettyApplied(a: string): string {
    const [k, v] = a.split(/:(.*)/s);
    switch (k) {
      case 'design':
        return `${this.tr('designChanged')} «${v}»`;
      case 'design_unchanged':
        return this.tr('noChanges');
      case 'batch':
        return `${this.tr('batchSize')} ${v}`;
      case 'build':
        return this.tr(`b.${v}`);
      case 'workers':
        return `${v} ${this.tr('workersWord')}`;
      case 'tactics': {
        const o = JSON.parse(v) as Partial<Tactics>;
        const p: string[] = [];
        if (o.stance) p.push(this.tr(`stance.${o.stance}`));
        if (o.engage) p.push(this.tr(`engage.${o.engage}`));
        if (o.target) p.push(`${this.tr('targetLbl').toLowerCase()}: ${this.tr(`target.${o.target}`)}`);
        if (o.formation) p.push(this.tr(`formation.${o.formation}`));
        if (o.retreatHp != null) p.push(`${this.tr('retreatLbl').toLowerCase()} ${Math.round(o.retreatHp * 100)}%`);
        if (o.rallySize != null) p.push(`${this.tr('rallyLbl').toLowerCase()} ${o.rallySize}`);
        return `${this.tr('tactics')}: ${p.join(', ')}`;
      }
      default:
        return a;
    }
  }
}
