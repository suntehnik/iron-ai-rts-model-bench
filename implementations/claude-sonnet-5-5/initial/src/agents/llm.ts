/**
 * Провайдеры «LLM»: fixed (фиксированные ответы для проверки интерфейса без сети), offline (локальный интерпретатор),
 * http (OpenAI-совместимый эндпоинт, например Qwen). Все возвращают один и тот же структурированный формат.
 */
import { tl, type Lang } from '../i18n.ts';
import { estimateTokens } from './ledger.ts';
import { interpret, type AgentOp } from './nlu.ts';
import { ARMORS, BUILDINGS, CHASSIS, DRIVES, MODULES, WEAPONS } from '../engine/catalog.ts';

export type Role = 'production' | 'tactics';
export interface AgentRequest {
  role: Role;
  text: string;
  lang: Lang;
  state: Record<string, unknown>;
  key: string;
}
export interface AgentResponse {
  say: string;
  ops: AgentOp[];
  question?: string;
  inTokens: number;
  outTokens: number;
  latencyMs: number;
  provider: string;
}
export interface Provider {
  name: string;
  complete(req: AgentRequest): Promise<AgentResponse>;
}

/* ───────── Промпты (компактные: каталог — по одному полю на деталь) ───────── */
export function catalogLine(): string {
  const c = Object.values(CHASSIS).map((x) => `${x.id}:${x.hp}hp`).join(' ');
  const a = Object.values(ARMORS).map((x) => `${x.id}:${x.rating}${x.front ? '+' + x.front + 'f' : ''}`).join(' ');
  const w = Object.values(WEAPONS).map((x) => `${x.id}:r${x.range}`).join(' ');
  const d = Object.values(DRIVES).map((x) => `${x.id}:t${x.thrust}`).join(' ');
  const m = Object.values(MODULES).map((x) => x.id).join(' ');
  return `chassis[${c}] armor[${a}] weapon[${w}] drive[${d}] module[${m}]`;
}
export function systemPrompt(role: Role, lang: Lang): string {
  const langName = { ru: 'русском', en: 'English', it: 'italiano' }[lang];
  if (role === 'production') {
    return [
      'You are the PRODUCTION agent (designer) of a real-time strategy game. Turn the player instruction into allowed actions.',
      'Reply ONLY with JSON: {"say":string,"question":string|null,"actions":[...]}. "say" in ' + langName + ', 1-2 short sentences, humour allowed.',
      'Actions: {"op":"design","parts":{chassis,armor,weapon,drive,module},"goals":{armor|firepower|range|speed|cost|vision:"up|much_up|down|sacrifice|keep"},"constraints":{"maxCostIncreasePct":n,"minSpeedPct":n,"maxCost":n}}',
      '{"op":"batch","count":n} {"op":"confirm"} {"op":"cancel"} {"op":"build","building":"plant|factory|turret|dock|radar|depot|lab","place":"base|forward|north|south"} {"op":"workers","count":n} {"op":"economy","compReserve":n,"crystalReserve":n}',
      'Use only ids from the catalog. Never invent numbers for stats: the engine computes them. Ask a "question" if the instruction is unclear.',
      'Catalog: ' + catalogLine(),
    ].join('\n');
  }
  return [
    'You are the TACTICS agent (general) of a real-time strategy game. Turn the player instruction into battle configuration for robots.',
    'Reply ONLY with JSON: {"say":string,"question":string|null,"actions":[...]}. "say" in ' + langName + ', 1-2 short sentences.',
    'Actions: {"op":"tactic","group":"all|light|medium|heavy|melee|ranged|artillery|fast","rule":{"stance":"advance|hold|defend|retreat|raid","range":"long|close|auto","focus":"nearest|weakest|strongest|ranged|workers|buildings","retreatHp":0..0.8,"objective":"hq|mines|center","formation":"tight|spread|screen","escort":bool,"waveSize":1..20}} {"op":"reset_tactics"}',
    'You do not control individual robots frame by frame: the engine executes the configuration deterministically.',
  ].join('\n');
}

/* ───────── fixed: фиксированные ответы ───────── */
export interface Fixture {
  match: string | RegExp;
  role?: Role;
  response: { say: string; ops: AgentOp[]; question?: string };
}
export const DEFAULT_FIXTURES: Fixture[] = [
  { match: /больше брони,? меньше скорости/i, role: 'production', response: { say: 'Усилю броню, скорость придётся уменьшить.', ops: [{ op: 'design', goals: { armor: 'up', speed: 'down' } }] } },
  { match: /усиль переднюю броню и поставь дальнобойную пушку/i, role: 'production', response: { say: 'Усилю лобовую броню и заменю оружие. Машина станет медленнее; новая конфигурация пойдёт в следующую партию.', ops: [{ op: 'design', parts: { armor: 'frontal', weapon: 'cannon' }, goals: { speed: 'sacrifice' }, constraints: { maxCostIncreasePct: 25 } }] } },
  { match: /усиль броню,? поставь пушку/i, role: 'production', response: { say: 'Броню усилю, пушку поставлю.', ops: [{ op: 'design', parts: { weapon: 'cannon' }, goals: { armor: 'up' } }] } },
  { match: /дальнобойная пушка с большим запасом брони, но не дороже 5%/i, role: 'production', response: { say: 'Постараюсь, но лимит жёсткий.', ops: [{ op: 'design', parts: { weapon: 'cannon' }, goals: { armor: 'much_up' }, constraints: { maxCostIncreasePct: 5 } }] } },
  { match: /выпусти партию из (\d+)/i, role: 'production', response: { say: 'Готовлю партию.', ops: [{ op: 'batch', count: 4 }] } },
  { match: /^(подтверждаю|запускай|да)$/i, role: 'production', response: { say: 'Запускаю.', ops: [{ op: 'confirm' }] } },
  { match: /^отмена$/i, role: 'production', response: { say: 'Отменяю.', ops: [{ op: 'cancel' }] } },
  { match: /построй турель на севере/i, role: 'production', response: { say: 'Заказываю турель на севере.', ops: [{ op: 'build', building: 'turret', place: 'north' }] } },
  { match: /^наступай$/i, role: 'tactics', response: { say: 'Вперёд, стенка на стенку!', ops: [{ op: 'tactic', group: 'all', rule: { stance: 'advance', waveSize: 1 } }] } },
  { match: /^дальнобойная атака$/i, role: 'tactics', response: { say: 'Держим дистанцию и бьём издалека.', ops: [{ op: 'tactic', group: 'ranged', rule: { range: 'long', formation: 'screen' } }] } },
  { match: /^отступай$/i, role: 'tactics', response: { say: 'Отходим на ремонт.', ops: [{ op: 'tactic', group: 'all', rule: { stance: 'retreat' } }] } },
  { match: /^сделай что-нибудь непонятное$/i, role: 'production', response: { say: 'Не уверен, что понял.', ops: [], question: 'Что именно улучшить: броню, оружие или скорость?' } },
];
export class FixedProvider implements Provider {
  name = 'fixed';
  fixtures: Fixture[];
  delayMs: number;
  failNext = 0; // для проверки повторов: сколько ближайших вызовов завершить ошибкой
  calls = 0;
  constructor(fixtures: Fixture[] = DEFAULT_FIXTURES, delayMs = 60) {
    this.fixtures = fixtures;
    this.delayMs = delayMs;
  }
  async complete(req: AgentRequest): Promise<AgentResponse> {
    this.calls++;
    const t0 = Date.now();
    await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.failNext > 0) { this.failNext--; throw new Error('fixed: simulated network failure'); }
    const text = req.text.trim();
    const hit = this.fixtures.find((f) => (!f.role || f.role === req.role) && (typeof f.match === 'string' ? f.match.toLowerCase() === text.toLowerCase() : f.match.test(text)));
    const r = hit?.response ?? { say: tl('fixed.unknown', req.lang), ops: [] as AgentOp[], question: tl('fixed.unknownQ', req.lang) };
    const raw = JSON.stringify({ say: r.say, question: r.question ?? null, actions: r.ops });
    return { say: r.say, ops: r.ops, question: r.question, inTokens: estimateTokens(systemPrompt(req.role, req.lang) + JSON.stringify(req.state) + req.text), outTokens: estimateTokens(raw), latencyMs: Date.now() - t0, provider: this.name };
  }
}

/* ───────── offline: локальный интерпретатор ───────── */
export class OfflineProvider implements Provider {
  name = 'offline';
  async complete(req: AgentRequest): Promise<AgentResponse> {
    const t0 = Date.now();
    const it = interpret(req.text, req.lang);
    const ops = it.ops.filter((o) => (req.role === 'tactics' ? o.op === 'tactic' || o.op === 'reset_tactics' : o.op !== 'tactic' && o.op !== 'reset_tactics'));
    const say = ops.length ? tl(req.role === 'tactics' ? 'say.tactics' : 'say.production', req.lang) : tl('fixed.unknown', req.lang);
    const question = ops.length ? undefined : tl('fixed.unknownQ', req.lang);
    const raw = JSON.stringify({ say, actions: ops });
    return { say, ops, question, inTokens: estimateTokens(systemPrompt(req.role, req.lang) + JSON.stringify(req.state) + req.text), outTokens: estimateTokens(raw), latencyMs: Date.now() - t0, provider: this.name };
  }
}

/* ───────── http: OpenAI-совместимый эндпоинт ───────── */
export class HttpProvider implements Provider {
  name = 'http';
  baseUrl: string;
  model: string;
  apiKey: string;
  constructor(baseUrl: string, model = 'qwen2.5-7b-instruct', apiKey = '') {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.model = model;
    this.apiKey = apiKey;
  }
  async complete(req: AgentRequest): Promise<AgentResponse> {
    const t0 = Date.now();
    const sys = systemPrompt(req.role, req.lang);
    const user = `State: ${JSON.stringify(req.state)}\nInstruction: ${req.text}`;
    const res = await fetch(this.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(this.apiKey ? { Authorization: 'Bearer ' + this.apiKey } : {}) },
      body: JSON.stringify({ model: this.model, temperature: 0, max_tokens: 400, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }),
    });
    if (!res.ok) throw new Error('http ' + res.status);
    const j = await res.json();
    const content: string = j.choices?.[0]?.message?.content ?? '';
    const parsed = parseModelJson(content);
    return { say: parsed.say, ops: parsed.ops, question: parsed.question, inTokens: j.usage?.prompt_tokens ?? estimateTokens(sys + user), outTokens: j.usage?.completion_tokens ?? estimateTokens(content), latencyMs: Date.now() - t0, provider: this.name };
  }
}

/** Разбор ответа модели: допускает ```json-ограждения, отбрасывает всё, что не похоже на действие. */
export function parseModelJson(content: string): { say: string; ops: AgentOp[]; question?: string } {
  let s = content.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1];
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('no json');
  const j = JSON.parse(s.slice(a, b + 1)) as { say?: unknown; question?: unknown; actions?: unknown };
  const ops = Array.isArray(j.actions) ? (j.actions.filter((x) => x && typeof x === 'object' && typeof (x as { op?: unknown }).op === 'string') as AgentOp[]) : [];
  return { say: typeof j.say === 'string' ? j.say : '', ops, question: typeof j.question === 'string' ? j.question : undefined };
}
export { BUILDINGS };
