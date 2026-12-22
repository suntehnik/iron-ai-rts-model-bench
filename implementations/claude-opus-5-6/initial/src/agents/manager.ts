import type { AgentRole, GameAction, TacticalPlan } from '../sim/actions.ts';
import { BUILDINGS, type Design } from '../sim/catalog.ts';
import { computeStats, resolveDesign, type DesignProposal } from '../sim/design.ts';
import type { Doctrine } from '../sim/levels.ts';
import type { Side, World, WorldEvent } from '../sim/world.ts';
import { t } from '../ui/i18n.ts';
import type { Ledger } from './billing.ts';
import { parseReply, type AgentReply, type Lang, type LlmClient, type LlmRequest } from './llm.ts';
import { brief, catalogText, systemPrompt } from './prompts.ts';

type Info = Extract<WorldEvent, { t: 'info' }>;
export interface LogLine { time: number; who: 'player' | 'engineer' | 'tactician' | 'system'; text: string; tone: 'info' | 'good' | 'warn' }
/** Карточка подтверждения: проект и партия либо предложенные агентом действия. */
export interface Pending { source: 'order' | 'event'; role: AgentRole; say: string; proposal: DesignProposal | null; name: string | undefined; batch: number; actions: GameAction[]; at: number }
export interface Clarify { role: AgentRole; question: string; options: string[] }
export type Autonomy = 'off' | 'suggest' | 'auto';

const YES = /^\s*(да|ага|подтвержда\S*|подтвердить|ок(ей)?|согласен|согласна|запускай|yes|ok(ay)?|confirm|approve|go ahead|s[iì]|conferma|va bene)\s*[.!]?\s*$/i;
const NO = /^\s*(нет|отмена|отмени|не надо|отставить|no|cancel|dismiss|annulla)\s*[.!]?\s*$/i;
const TACTIC = /наступ|атак|отступ|отход|назад|держ\S* (лини|фронт|центр|позиц|строй|дистанц)|удерж|оборон|защища|рейд|обойд|обход|фланг|клин|колонн|рассредоточ|рассып|охраня|прикро|\sбей|\sцель|берег|добива|штурм|впер[её]д|вплотную|сближ|ближн\S* бо|издалек|кулак|накоп|север|юг|южн|attack|advance|retreat|fall back|pull back|hold|defend|protect|guard|escort|raid|flank|wedge|column|spread|disperse|distance|close combat|target the|focus|gather|mass up|north|south|attacc|avanz|ritir|tieni|difend|protegg|cuneo|distanza|corpo a corpo|razzia/i;
const ENGINEER = /брон|пушк|пулем|огнем|лазер|гаубиц|плазм|рельс|шасси|гусен|кол[её]с|двигател|быстрее|дешевле|скорост|охлажд|модул|прицел|радар|парти|выпуст|постро|строй|турел|\sдок|завод|электростанц|лаборатор|добытчик|рабоч|кристалл|месторожд|резерв|реактор|танк|против|armou?r|cannon|\sgun|laser|flame|howitzer|plasma|rail|chassis|track|wheel|legs|engine|faster|cheaper|cool|module|radar|batch|produce|build|turret|dock|factory|power|lab|worker|crystal|corazz|cannon|mitragl|lanciaf|telaio|cingol|ruote|motore|econom|modulo|produci|costru|torrett|officina|operai|cristall/i;
export function routeOrder(text: string): AgentRole[] {
  const s = ` ${text} `, tact = TACTIC.test(s), eng = ENGINEER.test(s);
  if (tact && eng) {
    // «построй турель на севере», «охраняй добытчиков», «против тяжёлых» — одна область, хотя слова из обеих.
    if (/(постро|строй|build|costru)/i.test(s) && !/(наступ|атак|attack|attacc|оборон|отступ|рейд)/i.test(s)) return ['engineer'];
    if (/(охраня|прикро|защища|рейд|бей|protect|guard|raid|protegg|охот|цель|target)/i.test(s) && !/(брон|пушк|шасси|парти|armou?r|cannon|chassis|corazz)/i.test(s)) return ['tactician'];
    if (/дальнобойн\S* атак|long.?range attack/i.test(s) && !/(брон|постав|armou?r|mount)/i.test(s)) return ['tactician'];
    return ['engineer', 'tactician'];
  }
  return [tact ? 'tactician' : 'engineer'];
}

/** Один запрос к модели с одним техническим повтором. Списание — только за принятый ответ и только один раз. */
async function ask(client: LlmClient, req: LlmRequest, ledger: Ledger | null, signal: AbortSignal): Promise<AgentReply | null> {
  for (let i = 0; i < 2 && !signal.aborted; i++) {
    try {
      const r = await client.complete(req, signal), p = parseReply(r.text, req.role);
      if (p) { ledger?.charge(req.id, req.role, r); return p; }
    } catch { if (signal.aborted) return null; }
    ledger?.fail(req.role);
  }
  return null;
}
let seq = 0;
function request(w: World, s: Side, role: AgentRole, lang: Lang, kind: 'order' | 'event', instruction: string, events: readonly string[], doctrine: Doctrine | null, note = ''): LlmRequest {
  const ru = lang === 'ru', S = w.sides[s], head = brief(w, s, role, lang, events, doctrine);
  const ask = kind === 'order' ? `${ru ? 'Приказ игрока' : 'Player order'}: «${instruction}»` : `${ru ? 'Приказа нет. Событие' : 'No order. Event'}: ${instruction}. ${ru ? 'Предложи одно полезное действие.' : 'Propose one useful action.'}`;
  return {
    id: `${Date.now().toString(36)}-${++seq}`, role, lang, kind, instruction, system: systemPrompt(role, lang, role === 'engineer' ? catalogText(w, s) : ''),
    user: `${head}\n${note ? note + '\n' : ''}${ask}`, hints: { workers: S.workerTarget, batch: S.batchSize, weapon: S.design.weapon },
  };
}

/** Агенты игрока: превращают инструкции в проверенные действия и карточки подтверждения. */
export class AgentManager {
  world: World; side: Side = 0; lang: Lang; client: LlmClient; ledger: Ledger;
  autonomy: Autonomy = 'suggest'; tab: AgentRole = 'engineer';
  pending: Pending | null = null; clarify: Clarify | null = null; undo: TacticalPlan | null = null;
  log: LogLine[] = []; busy = 0; lastInstruction = ''; lastSay = ''; mood: 'idle' | 'think' | 'talk' | 'alert' = 'idle';
  latency: number[] = [];
  onChange: () => void = () => {}; onSpeak: (text: string) => void = () => {};
  /** Проверка автономного предложения на испытательном стенде: слабые проекты игроку не показываются. */
  verify: ((next: Design, now: Design, foe: Design) => Promise<boolean>) | null = null; private foe: Design | null = null;
  private ctl = new AbortController(); private events: string[] = []; private eventT = new Map<string, number>(); private lastAuto = -99;

  constructor(world: World, lang: Lang, client: LlmClient, ledger: Ledger) { this.world = world; this.lang = lang; this.client = client; this.ledger = ledger; }
  dispose(): void { this.ctl.abort(); }

  say(who: LogLine['who'], text: string, tone: LogLine['tone'] = 'info', speak = false): void {
    if (!text) return;
    this.log.push({ time: this.world.time, who, text, tone });
    if (this.log.length > 60) this.log.shift();
    if (who === 'engineer' || who === 'tactician') { this.lastSay = text; this.mood = tone === 'warn' ? 'alert' : 'talk'; }
    if (speak) this.onSpeak(text);
    this.onChange();
  }

  /** Приказ игрока: текстом, голосом или кнопкой быстрой инструкции. */
  async submit(text: string, forced?: AgentRole): Promise<void> {
    text = text.trim().slice(0, 300);
    if (!text || this.world.winner >= 0) return;
    this.lastInstruction = text; this.say('player', text);
    if (this.pending || this.clarify) { // «да» и «нет» не требуют модели и ничего не стоят
      if (YES.test(text)) { if (this.pending) this.confirm(); return; }
      if (NO.test(text)) { this.cancel(); return; }
    }
    const block = this.ledger.blocked();
    if (block) { this.say('system', t(block === 'limit' ? 'ai.limit' : 'ai.balance'), 'warn'); return; }
    const note = this.clarify ? `${this.lang === 'ru' ? 'Это ответ на твой вопрос' : 'This answers your question'}: «${this.clarify.question}»` : this.pending?.proposal ? `${this.lang === 'ru' ? 'Игрок уточняет неподтверждённый проект' : 'The player refines the unconfirmed design'}: ${JSON.stringify(this.pending.proposal.design)}` : '';
    this.clarify = null;
    const roles = forced ? [forced] : routeOrder(text), t0 = performance.now();
    this.busy++; this.mood = 'think'; this.onChange();
    try {
      const done = new Set<AgentRole>(roles);
      await Promise.all(roles.map(async (role) => {
        let r = await this.ask(role, 'order', text, note);
        if (r?.handoff && !done.has(r.handoff)) { done.add(r.handoff); role = r.handoff; r = await this.ask(role, 'order', text, note); }
        if (this.ctl.signal.aborted) return;
        if (!r) { this.say(role, t('ai.failed'), 'warn'); return; }
        if (r.handoff && !r.actions.length) return;
        for (const e of r.errors) console.warn('[agent]', role, e);
        this.accept(role, r, 'order');
      }));
    } finally { this.busy--; this.latency.push(performance.now() - t0); if (this.mood === 'think') this.mood = 'idle'; this.onChange(); }
  }
  private ask(role: AgentRole, kind: 'order' | 'event', instruction: string, note: string): Promise<AgentReply | null> {
    return ask(this.client, request(this.world, this.side, role, this.lang, kind, instruction, this.events, null, note), this.ledger, this.ctl.signal);
  }

  private accept(role: AgentRole, r: AgentReply, source: 'order' | 'event'): void {
    const w = this.world, s = this.side, S = w.sides[s], clar = r.actions.find((a) => a.type === 'clarify');
    if (clar?.type === 'clarify') { this.clarify = { role, question: clar.question, options: clar.options }; this.say(role, clar.question, 'info', true); return; }
    const mods = r.actions.filter((a) => a.type === 'modify_design'), batch = r.actions.find((a) => a.type === 'start_batch'), rest = r.actions.filter((a) => a.type !== 'modify_design' && a.type !== 'start_batch');
    if (mods.length || batch) {
      let p: DesignProposal | null = null, base: Design = this.pending?.proposal?.design ?? S.design, name = this.pending?.name;
      for (const m of mods) if (m.type === 'modify_design') {
        p = resolveDesign(base, m, w.rules(s), S.design);
        if (!p) { this.say(role, t('ai.impossible'), 'warn', true); return; }
        base = p.design; name = m.name ?? name;
      }
      p ??= this.pending?.proposal ?? null;
      if (p && !p.changed.length) { this.say(role, p.compromise.length ? t('ai.noRoom') : t('ai.same'), 'warn', true); if (!batch) return; p = null; }
      this.pending = { source, role, say: r.say, proposal: p, name, batch: batch?.type === 'start_batch' ? batch.count : this.pending?.batch ?? S.batchSize, actions: [], at: w.time };
      const extra = p ? this.explain(p) : '';
      // При уступке слова модели расходятся с итогом — говорит только расчёт движка.
      this.say(role, [p?.compromise.length ? '' : r.say, extra].filter(Boolean).join(' '), p?.compromise.length ? 'warn' : 'info', true);
      if (source === 'event' && this.autonomy === 'auto' && (!p || p.costPct <= 25)) this.confirm();
    }
    if (!rest.length) { if (!mods.length && !batch) this.say(role, r.say, 'info', true); return; }
    if (source === 'event' && this.autonomy !== 'auto') { this.pending = { source, role, say: r.say, proposal: null, name: undefined, batch: 0, actions: rest, at: w.time }; this.say(role, r.say, 'info', true); return; }
    this.run(role, rest, r.say);
  }
  /** Исполняет проверенные действия; отказ движка превращается в понятное объяснение. */
  private run(role: AgentRole, actions: GameAction[], say: string): void {
    const w = this.world, bad: string[] = [];
    if (actions.some((a) => a.type === 'set_plan')) this.undo = { ...w.sides[this.side].plan };
    for (const a of actions) {
      const r = w.apply(this.side, a);
      if (!r.ok) bad.push(a.type === 'build' ? t('fail.build', { b: t('b.' + a.building), why: t('why.' + r.code) }) + (r.code === 'cost' ? ` (${BUILDINGS[a.building].metal}/${BUILDINGS[a.building].comps})` : '') : t('why.' + (r.code ?? 'impossible')));
    }
    this.say(role, bad.length ? bad.join(' ') : say || t('ai.done'), bad.length ? 'warn' : 'good', true);
  }
  /** Последствия считает движок, а не модель: коротко о скорости, цене и сделанных уступках. */
  private explain(p: DesignProposal): string {
    const out: string[] = [], list = (q: typeof p.auto): string => q.map((s) => `${t('slot.' + s).toLowerCase()} → ${t(`p.${s}.${p.design[s]}`).toLowerCase()}`).join(', '), pc = (v: number): string => `${v > 0 ? '+' : '−'}${Math.abs(Math.round(v))}%`;
    if (p.compromise.length) out.push(t(p.costLimitMissed ? 'x.overLimit' : 'x.compromise', { s: list(p.compromise) }));
    const auto = p.auto.filter((s) => !p.compromise.includes(s));
    if (auto.length) out.push(t('x.auto', { s: list(auto) }));
    out.push(t('x.numbers', { speed: pc(p.speedPct), cost: pc(p.costPct) }));
    return out.join(' ');
  }

  confirm(): void {
    const p = this.pending, w = this.world;
    if (!p) return;
    this.pending = null;
    if (p.actions.length) { this.run(p.role, p.actions, t('ai.done')); return; }
    if (p.proposal) { const r = w.apply(this.side, { type: 'set_design', design: p.proposal.design, ...(p.name ? { name: p.name } : {}) }); if (!r.ok) { this.say(p.role, t('ai.stale'), 'warn'); return; } }
    const r = w.apply(this.side, { type: 'start_batch', count: p.batch });
    this.say(p.role, r.ok ? t('ai.confirmed', { n: p.batch, name: w.sides[this.side].designName }) : t('why.' + r.code), r.ok ? 'good' : 'warn', true);
  }
  cancel(): void { if (!this.pending && !this.clarify) return; const role = this.pending?.role ?? this.clarify!.role; this.pending = null; this.clarify = null; this.say(role, t('ai.cancelled'), 'info'); }
  undoPlan(): void { if (!this.undo) return; this.world.apply(this.side, { type: 'set_plan', ...this.undo }); this.undo = null; this.say('system', t('ai.undone')); }

  /** Значимые события боя: попадают в сводку и могут вызвать предложение агента (не чаще раза в 10 секунд). */
  onInfo(e: Info): void {
    const w = this.world, mm = `${Math.floor(w.time / 60)}:${String(Math.floor(w.time % 60)).padStart(2, '0')}`;
    let code: string = e.code;
    if (e.code === 'newModel') {
      const d = w.sides[this.side].seen.get(e.a ?? '')?.design;
      if (!d) return;
      this.foe = d;
      this.events.push(`${mm} ${t('ev.newModel')}: ${d.chassis}/${d.weapon} F:${d.armorFront}`);
      code = d.weapon === 'howitzer' ? 'newModel:arty' : d.weapon === 'longgun' || d.weapon === 'railgun' ? 'newModel:long' : d.chassis === 'heavy' || d.armorFront === 'heavy' || d.armorFront === 'reactive' ? 'newModel:heavy' : d.chassis === 'light' && w.time > 45 ? 'newModel:swarm' : '';
    } else if (['waveLost', 'baseAttacked', 'workerLost', 'lowPower', 'depositDry', 'buildLost', 'buildDone'].includes(e.code)) this.events.push(`${mm} ${t('ev.' + e.code)}${e.a ? ' ' + t('b.' + e.a) : ''}`);
    else code = '';
    if (this.events.length > 6) this.events.shift();
    if (!code || code === 'buildLost' || code === 'buildDone' || this.autonomy === 'off') return;
    if (w.time - (this.eventT.get(code) ?? -999) < 150 || w.time - this.lastAuto < 10 || this.pending || this.clarify || this.busy || this.ledger.blocked()) return;
    // Предложение должно быть исполнимо и ещё не выполнено.
    const S = w.sides[this.side];
    if (code === 'baseAttacked' && S.plan.stance === 'defend' || code === 'workerLost' && S.plan.guards > 0 || code === 'lowPower' && w.buildCheck(this.side, 'power', 'base') !== null || code === 'waveLost' && S.plan.waveSize >= 9) return;
    if ((code === 'newModel:heavy' || code === 'newModel:long') && S.design.weapon === 'longgun' || code === 'newModel:swarm' && S.design.weapon === 'flamer' || code === 'newModel:arty' && S.plan.formation === 'spread') return;
    this.eventT.set(code, w.time); this.lastAuto = w.time;
    void this.autoAsk(code);
  }
  /** Периодическая проверка: металл копится, а завод один — инженер предложит расшириться. */
  watch(): void {
    const w = this.world, S = w.sides[this.side];
    if (this.autonomy === 'off' || w.time < 90 || S.metal < 700 || w.buildCheck(this.side, 'factory', 'base') !== null || w.time - (this.eventT.get('richMetal') ?? -999) < 150 || w.time - this.lastAuto < 10 || this.pending || this.clarify || this.busy || this.ledger.blocked()) return;
    this.eventT.set('richMetal', w.time); this.lastAuto = w.time; void this.autoAsk('richMetal');
  }
  private async autoAsk(code: string): Promise<void> {
    this.busy++; this.onChange();
    try {
      let role: AgentRole = /^(newModel|lowPower|depositDry|richMetal)/.test(code) && code !== 'newModel:arty' ? 'engineer' : 'tactician', r = await this.ask(role, 'event', code, '');
      if (r?.handoff) { role = r.handoff; r = await this.ask(role, 'event', code, ''); }
      const m = r?.actions.find((a) => a.type === 'modify_design'), foe = this.foe, S = this.world.sides[this.side];
      if (m?.type === 'modify_design' && foe && this.verify) { const p = resolveDesign(S.design, m, this.world.rules(this.side)); if (!p || !(await this.verify(p.design, S.design, foe))) return; }
      if (r && !this.ctl.signal.aborted && !this.pending) this.accept(role, r, 'event');
    } finally { this.busy--; this.onChange(); }
  }
  costOf(d: Design): string { const s = computeStats(d, this.world.cfg.crystals); return `${s.metal}/${s.comps}`; }
}

/**
 * LLM в роли генерала для режима «ИИ против ИИ» и противника. Частота ограничена одинаково для обеих сторон;
 * при ошибке сервиса решения возвращаются правиловому командиру, а последний допустимый план продолжает действовать.
 */
export class LlmGeneral {
  world: World; side: Side; lang: Lang; client: LlmClient; doctrine: Doctrine; ledger: Ledger | null;
  active = true; decisions = 0; lastSay = '';
  private next = 12; private turn = 0; private busy = false; private events: string[] = []; private code = 'review'; private ctl = new AbortController();
  constructor(world: World, side: Side, lang: Lang, client: LlmClient, doctrine: Doctrine, ledger: Ledger | null) { this.world = world; this.side = side; this.lang = lang; this.client = client; this.doctrine = doctrine; this.ledger = ledger; }
  dispose(): void { this.ctl.abort(); }
  onInfo(e: Info): void {
    this.events.push(`${e.code}${e.a ? ' ' + e.a : ''}`); if (this.events.length > 5) this.events.shift();
    if (e.code === 'waveLost' || e.code === 'baseAttacked') this.code = e.code;
    else if (e.code === 'newModel') { const d = this.world.sides[this.side].seen.get(e.a ?? '')?.design; if (d) this.code = d.chassis === 'heavy' || d.armorFront === 'heavy' ? 'newModel:heavy' : d.weapon === 'howitzer' ? 'newModel:arty' : 'newModel:swarm'; }
  }
  update(): void {
    const w = this.world;
    if (this.busy || w.time < this.next || w.winner >= 0 || this.ledger?.blocked()) return;
    this.next = w.time + 20; this.busy = true;
    const role: AgentRole = this.code.startsWith('newModel') && this.code !== 'newModel:arty' ? 'engineer' : this.code !== 'review' ? 'tactician' : this.turn++ % 2 ? 'engineer' : 'tactician', code = this.code;
    this.code = 'review';
    void ask(this.client, request(w, this.side, role, this.lang, 'event', code, this.events, role === 'tactician' ? this.doctrine : null), this.ledger, this.ctl.signal).then((r) => {
      this.busy = false; this.active = !!r;
      if (!r) { this.next = w.time + 60; return; }
      this.decisions++; if (r.say) this.lastSay = r.say;
      for (const a of r.actions) if (a.type !== 'clarify') w.apply(this.side, a);
    });
  }
}
