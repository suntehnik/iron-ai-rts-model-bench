import { parseActions, type AgentRole, type GameAction } from '../sim/actions.ts';

export type Lang = 'ru' | 'en' | 'it';
export interface LlmRequest {
  id: string; role: AgentRole; lang: Lang; kind: 'order' | 'event';
  system: string; user: string;
  instruction: string;          // распознанная или набранная инструкция; для события — его код
  hints: { workers: number; batch: number; weapon: string };  // то же, что в сводке: нужно фиксированным ответам
}
export interface LlmResponse { text: string; tokensIn: number; tokensOut: number; ms: number }
/** Единственная точка подключения модели. Игра одинаково работает с фиксированными ответами и с сетью. */
export interface LlmClient { readonly name: 'fixture' | 'http'; complete(r: LlmRequest, signal: AbortSignal): Promise<LlmResponse> }

/** Сетевая модель через локальный прокси server/api.mjs (OpenAI-совместимый API, ключ в браузер не попадает). */
export class HttpClient implements LlmClient {
  readonly name = 'http' as const;
  async complete(r: LlmRequest, signal: AbortSignal): Promise<LlmResponse> {
    const res = await fetch('/api/llm', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: r.id, system: r.system, user: r.user }) });
    const d = await res.json() as Partial<LlmResponse> & { error?: string };
    if (!res.ok) throw new Error(d.error ?? 'HTTP ' + res.status);
    return { text: d.text ?? '', tokensIn: d.tokensIn || estTokens(r.system + r.user), tokensOut: d.tokensOut || estTokens(d.text ?? ''), ms: d.ms ?? 0 };
  }
}
/** Оценка числа токенов, когда провайдер его не вернул: кириллица дробится мельче латиницы. */
export const estTokens = (s: string): number => { const cyr = (s.match(/[\u0400-\u04ff]/g) ?? []).length; return Math.ceil(cyr / 2.6 + (s.length - cyr) / 3.8); };

export interface AgentReply { say: string; actions: GameAction[]; handoff: AgentRole | null; errors: string[] }
/** Достаёт JSON из ответа модели (терпит размышления и ограждения кода) и валидирует действия. null — ответ не разобран. */
export function parseReply(text: string, role: AgentRole): AgentReply | null {
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  let depth = 0, from = -1, inStr = false, esc = false, raw: unknown;
  for (let i = 0; i < t.length && raw === undefined; i++) {
    const c = t[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"' && depth) inStr = true;
    else if (c === '{') { if (!depth++) from = i; }
    else if (c === '}' && depth && !--depth) { try { raw = JSON.parse(t.slice(from, i + 1)); } catch { /* ищем следующий объект */ } }
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>, { actions, errors } = parseActions(o.actions ?? [], role);
  const say = typeof o.say === 'string' ? o.say.replace(/\s+/g, ' ').trim().slice(0, 320) : '';
  const handoff = (o.handoff === 'engineer' || o.handoff === 'tactician') && o.handoff !== role ? o.handoff : null;
  if (!say && !actions.length && !handoff) return null;
  return { say, actions, handoff, errors };
}
