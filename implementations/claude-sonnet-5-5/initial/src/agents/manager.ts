/**
 * Менеджер агентов игрока: принимает текст/голос, вызывает провайдера (LLM), проверяет ответ,
 * готовит предложение конструкции с подтверждением, исполняет тактику и постройки через команды движка.
 * Движок — единственный, кто считает характеристики и меняет мир.
 */
import { ARMORS, BUILDINGS, CHASSIS, DRIVES, MODULES, WEAPONS, type BuildingId } from '../engine/catalog.ts';
import {
  batchTime, checkConstraints, DEFAULT_DESIGN, designKey, diffStats, evaluate, fitDesign, sameDesign, totalCost,
  type Design, type DesignConstraints, type DesignStats, type FitResult, type GoalDir, type Goals, type Issue, type StatDelta,
} from '../engine/design.ts';
import type { Game } from '../engine/game.ts';
import { RuleCommander } from '../engine/ai.ts';
import type { Place } from '../engine/actions.ts';
import { sanitizeRule } from '../engine/actions.ts';
import type { PartSlot } from '../engine/catalog.ts';
import { tl, type Lang } from '../i18n.ts';
import { estimateTokens, Ledger, priceOf, type Service } from './ledger.ts';
import { systemPrompt, type AgentRequest, type AgentResponse, type Provider, type Role } from './llm.ts';
import { classify, type AgentOp, type DesignOp } from './nlu.ts';
import { productionState, tacticsState } from './summary.ts';
import type { TacticRule } from '../engine/types.ts';
import { hashString } from '../engine/rng.ts';

export interface Proposal {
  id: number;
  base: Design;
  baseStats: DesignStats;
  design: Design;
  stats: DesignStats;
  diffs: StatDelta[];
  changed: PartSlot[];
  conflict: Issue[];
  unmet: string[];
  constraintIssues: Issue[];
  alt?: { design: Design; stats: DesignStats; relaxed: DesignConstraints; changed: PartSlot[] };
  count: number;
  launch: boolean; // игрок просил партию
  say: string;
}
export type MsgKind = 'user' | 'agent' | 'system' | 'error';
export interface Msg { id: number; kind: MsgKind; text: string; role?: Role; source?: 'voice' | 'text' }

/** Предел частоты AI-решений: одинаков для обеих сторон матча (раздел 10). Секунды игрового времени. */
export const RATE_LIMIT: Record<Role, number> = { production: 3, tactics: 5 };

export class AgentManager {
  game: Game;
  side: 0 = 0;
  ledger: Ledger;
  provider: Provider;
  lang: Lang;
  activeDesign: Design;
  proposal: Proposal | null = null;
  lastCount = 4;
  log: Msg[] = [];
  listeners: (() => void)[] = [];
  lastCall: Record<Role, number> = { production: -999, tactics: -999 };
  busy: Record<Role, boolean> = { production: false, tactics: false };
  waitingUntil: Record<Role, number> = { production: 0, tactics: 0 };
  cache = new Map<string, AgentResponse>();
  autopilot: RuleCommander | null = null;
  rateScale = 1;
  nextId = 1;
  lastTranscript = '';
  speak: ((text: string) => void) | null = null;
  unavailableShown = false;

  constructor(game: Game, ledger: Ledger, provider: Provider, lang: Lang) {
    this.game = game;
    this.ledger = ledger;
    this.provider = provider;
    this.lang = lang;
    this.activeDesign = { ...DEFAULT_DESIGN };
  }
  T(key: string, p?: Record<string, string | number>): string {
    return tl(key, this.lang, p);
  }
  private emit(): void {
    for (const l of this.listeners) l();
  }
  push(kind: MsgKind, text: string, extra: Partial<Msg> = {}): void {
    this.log.push({ id: this.nextId++, kind, text, ...extra });
    if (this.log.length > 60) this.log.shift();
    this.emit();
  }

  /* ───────── ввод ───────── */
  /** Основной вход: текст (или распознанная речь). Определяет роли, вызывает агентов, исполняет результат. */
  async submit(text: string, source: 'voice' | 'text' = 'text'): Promise<void> {
    const clean = text.trim();
    if (!clean) return;
    this.lastTranscript = clean;
    this.push('user', clean, { source });
    let roles = classify(clean);
    if (!roles.length) roles = ['production'];
    for (const role of roles) await this.callAgent(role, clean);
  }

  private stateSig(role: Role): string {
    const g = this.game, S = g.sides[0];
    return [role, designKey(this.activeDesign), this.proposal ? designKey(this.proposal.design) + ':' + this.proposal.count : '-', S.plan.version, S.avail.lab ? 1 : 0].join('|');
  }

  async callAgent(role: Role, text: string): Promise<void> {
    const g = this.game;
    // бюджет: заранее сообщаем, что запросы недоступны
    const est = priceOf({ inTokens: 900, outTokens: 120 });
    if (!this.ledger.canAfford(est)) {
      this.push('error', this.T('ai.unavailable'));
      this.unavailableShown = true;
      this.emit();
      return;
    }
    const sig = this.stateSig(role);
    const cacheKey = `${this.lang}|${text.toLowerCase().trim()}|${sig}`;
    const reqKey = 'req-' + hashString(cacheKey).toString(16) + '-' + this.nextId; // один запрос — один ключ (повторы используют тот же)
    let resp = this.cache.get(cacheKey);
    let fromCache = false;
    if (resp) {
      fromCache = true;
      this.ledger.recordCache(role === 'production' ? 'llmProd' : 'llmTac');
    } else {
      // единый предел частоты решений
      const interval = RATE_LIMIT[role] * this.rateScale;
      const wait = this.lastCall[role] + interval - g.time;
      if (wait > 0.05) {
        this.waitingUntil[role] = this.lastCall[role] + interval;
        this.push('system', this.T('ai.rate', { s: Math.ceil(wait) }));
        await this.until(() => g.time >= this.lastCall[role] + interval || g.winner !== null);
        this.waitingUntil[role] = 0;
      }
      this.busy[role] = true;
      this.emit();
      this.lastCall[role] = g.time;
      const req: AgentRequest = {
        role, text, lang: this.lang, key: reqKey,
        state: role === 'production' ? productionState(g, 0, this.lang, this.activeDesign, this.proposal?.design ?? null) : tacticsState(g, 0, this.lang),
      };
      const service: Service = role === 'production' ? 'llmProd' : 'llmTac';
      let err: unknown = null;
      for (let attempt = 0; attempt < 2 && !resp; attempt++) {
        try {
          resp = await this.provider.complete(req);
        } catch (e) {
          err = e;
        }
      }
      this.busy[role] = false;
      if (!resp) {
        this.ledger.recordFailure(service);
        this.push('error', this.T('ai.failed', { e: String((err as Error)?.message ?? err) }));
        return;
      }
      const ch = this.ledger.charge({ service, key: reqKey, inTokens: resp.inTokens, outTokens: resp.outTokens, latencyMs: resp.latencyMs });
      if (!ch.ok) {
        this.push('error', this.T('ai.unavailable'));
        return;
      }
      this.cache.set(cacheKey, resp);
    }
    void fromCache;
    this.handleResponse(role, resp, text, fromCache);
  }

  private until(cond: () => boolean): Promise<void> {
    return new Promise((res) => {
      const tick = () => (cond() ? res() : setTimeout(tick, 60));
      tick();
    });
  }

  /* ───────── разбор и исполнение ответа ───────── */
  handleResponse(role: Role, resp: AgentResponse, _text: string, cached = false): void {
    const facts: string[] = [];
    let batchCount: number | undefined;
    let wantBatch = false;
    let designOp: DesignOp | null = null;
    for (const op of resp.ops) {
      switch (op.op) {
        case 'design': designOp = op; break;
        case 'batch': wantBatch = true; batchCount = typeof op.count === 'number' ? op.count : batchCount; break;
        case 'confirm': this.confirm(); break;
        case 'cancel': this.cancel(true); break;
        case 'build': facts.push(this.doBuild(op.building, op.place)); break;
        case 'workers': facts.push(this.doWorkers(op.count)); break;
        case 'economy': facts.push(this.doEconomy(op.compReserve, op.crystalReserve)); break;
        case 'tactic': facts.push(this.doTactic(op.group, op.rule)); break;
        case 'reset_tactics': this.game.command(0, { type: 'reset_plan' }); facts.push(this.T('tac.reset')); break;
        default: facts.push(this.T('ai.badAction'));
      }
    }
    if (designOp) this.proposeFromOp(designOp, wantBatch ? batchCount ?? this.lastCount : undefined, resp.say);
    else if (wantBatch) this.proposeBatch(batchCount ?? this.lastCount, resp.say);
    const say = resp.say || '';
    const cacheTag = cached ? ' ' + this.T('ai.cached') : '';
    if (say) this.push('agent', say + cacheTag, { role });
    if (resp.question) this.push('agent', '❓ ' + resp.question, { role });
    for (const f of facts) if (f) this.push('system', f);
    if (this.speak && say) this.speak(say);
    this.emit();
  }

  /* ───────── конструктор ───────── */
  private baseDesign(): Design {
    return this.proposal ? this.proposal.design : this.activeDesign;
  }

  proposeFromOp(op: DesignOp, count: number | undefined, say = ''): void {
    const g = this.game, S = g.sides[0];
    const base = this.baseDesign();
    const pinned: Partial<Design> = {};
    const bad: string[] = [];
    for (const [slot, id] of Object.entries(op.parts ?? {})) {
      const tbl: Record<string, Record<string, unknown>> = { chassis: CHASSIS, armor: ARMORS, weapon: WEAPONS, drive: DRIVES, module: MODULES };
      if (tbl[slot] && id in tbl[slot]) (pinned as Record<string, string>)[slot] = id;
      else bad.push(`${slot}:${id}`);
    }
    // части, недоступные по условиям уровня/лаборатории, сообщаем игроку
    const locked: string[] = [];
    for (const [slot, id] of Object.entries(pinned)) {
      const st = evaluate({ ...base, [slot]: id } as Design, S.avail);
      if (st.errors.some((e) => e.code === 'locked' && e.params?.part === id)) locked.push(id as string);
    }
    const goals: Goals = {};
    for (const [k, v] of Object.entries(op.goals ?? {})) {
      if (['armor', 'firepower', 'range', 'speed', 'cost', 'vision'].includes(k) && ['up', 'much_up', 'down', 'keep', 'sacrifice'].includes(v)) (goals as Record<string, GoalDir>)[k] = v as GoalDir;
    }
    const cons: DesignConstraints = {};
    for (const [k, v] of Object.entries(op.constraints ?? {})) {
      if (['maxCostIncreasePct', 'minSpeedPct', 'maxCost', 'maxBuildTime'].includes(k) && typeof v === 'number' && isFinite(v)) (cons as Record<string, number>)[k] = Math.max(0, v);
    }
    for (const id of locked) delete (pinned as Record<string, string>)[Object.keys(pinned).find((k) => (pinned as Record<string, string>)[k] === id)!];
    if (locked.length) this.push('system', this.T('design.locked', { parts: locked.map((p) => this.partName(p)).join(', ') }));
    if (bad.length) this.push('system', this.T('ai.badParts', { parts: bad.join(', ') }));
    const fit: FitResult = fitDesign(base, goals, cons, S.avail, pinned);
    const baseStats = evaluate(base, S.avail);
    const stats = fit.stats;
    const constraintIssues = checkConstraints(base, fit.design, cons, S.avail);
    const prevCount = this.proposal?.count ?? this.lastCount;
    const p: Proposal = {
      id: this.nextId++, base: this.proposal ? this.proposal.base : base, baseStats: this.proposal ? this.proposal.baseStats : baseStats,
      design: fit.design, stats, diffs: [], changed: fit.changed, conflict: fit.conflict, unmet: fit.unmet as string[], constraintIssues,
      alt: fit.alt, count: count ?? prevCount, launch: count !== undefined || !!this.proposal?.launch, say,
    };
    p.diffs = diffStats(p.baseStats, p.stats);
    p.changed = (['chassis', 'armor', 'weapon', 'drive', 'module'] as PartSlot[]).filter((s) => p.base[s] !== p.design[s]);
    this.proposal = p;
    this.push('system', this.describeProposal(p));
    this.emit();
  }

  proposeBatch(count: number, say = ''): void {
    const S = this.game.sides[0];
    const base = this.baseDesign();
    const st = evaluate(base, S.avail);
    const p: Proposal = this.proposal
      ? { ...this.proposal, count, launch: true }
      : { id: this.nextId++, base, baseStats: st, design: base, stats: st, diffs: diffStats(st, st), changed: [], conflict: [], unmet: [], constraintIssues: [], count, launch: true, say };
    this.proposal = p;
    this.push('system', this.T('design.batchPrep', { n: count, name: this.designName(p.design) }));
    this.emit();
  }

  /** Ручной выбор детали (панель конструктора). Недопустимая комбинация остаётся черновиком с пояснением. */
  pickPart(slot: PartSlot, id: string): void {
    const S = this.game.sides[0];
    const base = this.baseDesign();
    const design = { ...base, [slot]: id } as Design;
    const stats = evaluate(design, S.avail);
    const baseStats = this.proposal ? this.proposal.baseStats : evaluate(this.activeDesign, S.avail);
    const origin = this.proposal ? this.proposal.base : this.activeDesign;
    const p: Proposal = {
      id: this.nextId++, base: origin, baseStats, design, stats, diffs: diffStats(baseStats, stats),
      changed: (['chassis', 'armor', 'weapon', 'drive', 'module'] as PartSlot[]).filter((s) => origin[s] !== design[s]),
      conflict: [], unmet: [], constraintIssues: [], count: this.proposal?.count ?? this.lastCount, launch: this.proposal?.launch ?? false, say: '',
    };
    if (sameDesign(design, origin)) { this.proposal = null; this.emit(); return; }
    this.proposal = p;
    if (!stats.valid) this.push('system', this.T('design.invalid', { why: this.issuesText(stats.errors) }));
    this.emit();
  }
  /** Автоисправление недопустимого черновика: подбирает ближайшую допустимую конфигурацию. */
  autoFix(): void {
    const p = this.proposal;
    if (!p || p.stats.valid) return;
    const S = this.game.sides[0];
    const lastSlot = p.changed[p.changed.length - 1];
    const fit = fitDesign(p.base, {}, {}, S.avail, lastSlot ? { [lastSlot]: p.design[lastSlot] } : {});
    if (!fit.stats.valid) return;
    const np: Proposal = { ...p, design: fit.design, stats: fit.stats, diffs: diffStats(p.baseStats, fit.stats), conflict: [{ code: 'autofix' }], changed: (['chassis', 'armor', 'weapon', 'drive', 'module'] as PartSlot[]).filter((s) => p.base[s] !== fit.design[s]) };
    this.proposal = np;
    this.push('system', this.T('design.fixed', { text: this.describeChanges(np) }));
    this.emit();
  }
  useAlt(): void {
    const p = this.proposal;
    if (!p?.alt) return;
    const alt = p.alt;
    this.proposal = { ...p, design: alt.design, stats: alt.stats, diffs: diffStats(p.baseStats, alt.stats), changed: alt.changed, alt: undefined, conflict: [], unmet: [], constraintIssues: [] };
    this.push('system', this.T('design.altUsed'));
    this.emit();
  }
  setCount(n: number): void {
    const c = Math.max(1, Math.min(12, Math.round(n)));
    this.lastCount = c;
    if (this.proposal) this.proposal = { ...this.proposal, count: c };
    this.emit();
  }
  /** Принять конструкцию (без запуска): применится к следующим партиям. */
  accept(): boolean {
    const p = this.proposal;
    if (!p || !p.stats.valid) return false;
    this.activeDesign = { ...p.design };
    this.proposal = null;
    this.push('system', this.T('design.accepted', { name: this.designName(p.design) }));
    this.emit();
    return true;
  }
  /** Подтвердить: принять и запустить партию. */
  launch(): boolean {
    const p = this.proposal;
    if (!p || !p.stats.valid) return false;
    const r = this.game.command(0, { type: 'order_batch', design: p.design, count: p.count, name: this.designName(p.design) });
    if (!r.ok) {
      this.push('error', this.cmdText(r.code, r.params));
      return false;
    }
    this.activeDesign = { ...p.design };
    this.lastCount = p.count;
    this.proposal = null;
    this.push('system', this.T('design.launched', { n: p.count, name: this.designName(p.design), t: r.params?.time ?? 0 }));
    this.emit();
    return true;
  }
  /** Команда «да/подтверждаю»: запустить, если просили партию, иначе принять конструкцию. */
  confirm(): void {
    const p = this.proposal;
    if (!p) { this.push('system', this.T('design.nothing')); return; }
    if (p.launch) this.launch();
    else this.accept();
  }
  cancel(fromOp = false): void {
    if (this.proposal) {
      this.proposal = null;
      this.push('system', this.T('design.cancelled'));
    } else if (fromOp) this.push('system', this.T('design.nothing'));
    this.emit();
  }
  /** Заказ партии текущей конструкцией через подтверждение (ручная кнопка). */
  requestBatch(): void {
    this.proposeBatch(this.proposal?.count ?? this.lastCount);
  }

  /* ───────── прямые действия ───────── */
  doBuild(building: string, place?: string): string {
    if (!(building in BUILDINGS)) return this.T('ai.badAction');
    const pl = (['base', 'forward', 'north', 'south', 'center'] as string[]).includes(place ?? '') ? (place as Place) : undefined;
    const r = this.game.command(0, { type: 'build', building: building as BuildingId, place: pl });
    if (!r.ok) { this.push('error', this.cmdText(r.code, r.params)); return ''; }
    return this.T('build.started', { b: this.T('b.' + building), place: this.T('place.' + (r.params?.zone === 'forward' ? 'forward' : r.params?.region ?? 'base')) });
  }
  /** Постройка на выбранной площадке из UI (клик по площадке) или автоматически (padId не задан). */
  buildAt(type: BuildingId, padId?: number): boolean {
    const r = this.game.command(0, { type: 'build', building: type, padId, place: padId === undefined && type === 'depot' ? 'forward' : undefined });
    if (!r.ok) { this.push('error', this.cmdText(r.code, r.params)); return false; }
    this.push('system', this.T('build.started', { b: this.T('b.' + type), place: this.T('place.' + (r.params?.zone === 'forward' ? 'forward' : r.params?.region ?? 'base')) }));
    return true;
  }
  doWorkers(n: number): string {
    const r = this.game.command(0, { type: 'order_workers', count: n });
    if (!r.ok) { this.push('error', this.cmdText(r.code, r.params)); return ''; }
    return this.T('workers.ordered', { n });
  }
  doEconomy(comp?: number, crystal?: number): string {
    this.game.command(0, { type: 'set_economy', compReserve: comp, crystalReserve: crystal });
    return this.T('economy.set', { text: [comp !== undefined ? this.T('res.comp') + ' ≥ ' + comp : '', crystal !== undefined ? this.T('res.crystal') + ' ≥ ' + crystal : ''].filter(Boolean).join(', ') });
  }
  doTactic(group: string, rule: Record<string, unknown>): string {
    const clean = sanitizeRule(rule as Partial<TacticRule>);
    if (!Object.keys(clean).length) return this.T('ai.badAction');
    const r = this.game.command(0, { type: 'set_plan', group, rule: clean });
    if (!r.ok) return this.T('ai.badAction');
    return this.T('tac.applied', { g: this.T('grp.' + group), text: this.ruleText(clean) });
  }
  ruleText(r: Partial<TacticRule>): string {
    const parts: string[] = [];
    if (r.stance) parts.push(this.T('stance.' + r.stance));
    if (r.range) parts.push(this.T('range.' + r.range));
    if (r.focus) parts.push(this.T('focus.' + r.focus));
    if (r.objective) parts.push(this.T('obj.' + r.objective));
    if (r.formation) parts.push(this.T('form.' + r.formation));
    if (r.retreatHp !== undefined) parts.push(this.T('tac.retreatHp', { p: Math.round(r.retreatHp * 100) }));
    if (r.escort !== undefined) parts.push(this.T(r.escort ? 'tac.escortOn' : 'tac.escortOff'));
    if (r.waveSize !== undefined) parts.push(this.T('tac.wave', { n: r.waveSize }));
    return parts.join(', ');
  }
  setAutopilot(on: boolean): void {
    if (on && !this.autopilot) {
      this.autopilot = new RuleCommander(this.game, 0, 'standard', { secondFactory: true });
      this.game.sides[0].controller = 'rule';
      this.push('system', this.T('ai.autopilotOn'));
    } else if (!on && this.autopilot) {
      this.autopilot = null;
      this.game.sides[0].controller = 'human';
      this.push('system', this.T('ai.autopilotOff'));
    }
    this.emit();
  }

  /* ───────── текстовые описания ───────── */
  partName(id: string): string {
    return this.T('part.' + id);
  }
  designName(d: Design): string {
    return `${this.T('part.' + d.chassis)} · ${this.T('part.' + d.armor)} · ${this.T('part.' + d.weapon)}`;
  }
  issuesText(is: Issue[]): string {
    return is.map((i) => this.T('issue.' + i.code, (i.params ?? {}) as Record<string, string | number>)).join('; ');
  }
  describeChanges(p: Proposal): string {
    if (!p.changed.length) return this.T('design.noChange');
    return p.changed.map((s) => `${this.T('slot.' + s)}: ${this.partName(p.base[s])} → ${this.partName(p.design[s])}`).join(', ');
  }
  describeProposal(p: Proposal): string {
    const lines: string[] = [];
    lines.push(this.T('design.proposed', { text: this.describeChanges(p) }));
    if (p.unmet.length) lines.push(this.T('design.unmet', { goals: p.unmet.map((g) => this.T('goal.' + g)).join(', ') }));
    if (p.constraintIssues.length) lines.push(this.issuesText(p.constraintIssues));
    if (p.alt) lines.push(this.T('design.altOffer', { text: this.altText(p) }));
    return lines.join(' ');
  }
  altText(p: Proposal): string {
    const a = p.alt!;
    const c0 = totalCost(p.baseStats.cost), c1 = totalCost(a.stats.cost);
    const pct = Math.round((c1 / c0 - 1) * 100);
    return `${p.changed.length ? '' : ''}${(['chassis', 'armor', 'weapon', 'drive', 'module'] as PartSlot[]).filter((s) => p.base[s] !== a.design[s]).map((s) => this.partName(a.design[s])).join(' + ')}, ${this.T('stat.cost')} ${pct >= 0 ? '+' : ''}${pct}%`;
  }
  cmdText(code: string, params?: Record<string, number | string>): string {
    return this.T('cmd.' + code, (params ?? {}) as Record<string, string | number>);
  }
  totals(p: Proposal): { cost: number; comp: number; crystal: number; time: number; affordable: boolean } {
    const S = this.game.sides[0];
    const metal = p.stats.cost.metal * p.count, comp = p.stats.cost.comp * p.count, crystal = p.stats.cost.crystal * p.count;
    return { cost: metal, comp, crystal, time: batchTime(p.stats, p.count), affordable: S.metal >= metal && S.comp >= comp && S.crystal >= crystal };
  }
  estimate(text: string): number {
    return priceOf({ inTokens: estimateTokens(systemPrompt('production', this.lang) + text) + 300, outTokens: 120 });
  }
}
