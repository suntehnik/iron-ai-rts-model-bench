import type { Lang } from '../sim/types.ts';
import { fixtureReply } from './fixtures.ts';

export interface LlmRequest { agent: 'engineer' | 'commander'; lang: Lang; system: string; user: string; requestId: string; maxTokens: number }
export interface LlmResponse { text: string; inputTokens: number; outputTokens: number; latencyMs: number; provider: string; cached?: boolean }
export interface LlmProvider { id: string; complete(req: LlmRequest, signal?: AbortSignal): Promise<LlmResponse> }

export const estimateTokens = (s: string): number => Math.ceil(s.length / 3.5);

function hash(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }

/** Fixed canned replies: no network at all. Used for isolated tests and offline play. */
export class FixtureProvider implements LlmProvider {
  id = 'fixtures';
  delay: boolean;
  constructor(delay = true) { this.delay = delay; }
  async complete(req: LlmRequest): Promise<LlmResponse> {
    const r = fixtureReply(req.agent, req.lang, req.user);
    const latencyMs = 120 + (hash(req.requestId + req.agent) % 280);
    if (this.delay) await new Promise(res => setTimeout(res, latencyMs));
    return { text: r.text, inputTokens: estimateTokens(req.system + req.user), outputTokens: estimateTokens(r.text), latencyMs, provider: 'fixtures' };
  }
}

/** Calls our server proxy (/api/llm) or a user-supplied OpenAI-compatible endpoint. Retries reuse the same requestId. */
export class HttpProvider implements LlmProvider {
  id = 'http';
  url: string;
  retries: number;
  cache = new Map<string, { at: number; res: LlmResponse }>();
  ttlMs = 60000;
  constructor(url = '/api/llm', retries = 2) { this.url = url; this.retries = retries; }
  async complete(req: LlmRequest, signal?: AbortSignal): Promise<LlmResponse> {
    const ck = req.agent + '|' + req.lang + '|' + req.user;
    const hit = this.cache.get(ck);
    if (hit && Date.now() - hit.at < this.ttlMs) return { ...hit.res, cached: true, inputTokens: 0, outputTokens: 0, latencyMs: 0 };
    let lastErr: unknown;
    for (let i = 0; i <= this.retries; i++) {
      try {
        const r = await fetch(this.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req), signal });
        if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 160)}`);
        const res = (await r.json()) as LlmResponse;
        this.cache.set(ck, { at: Date.now(), res });
        return res;
      } catch (e) { lastErr = e; if (signal?.aborted) break; await new Promise(res => setTimeout(res, 300 * (i + 1))); }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
}
