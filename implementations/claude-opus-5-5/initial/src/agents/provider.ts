import type { AgentRole } from './actions';
import { EVENT_FIXTURES, findFixture, fixtureText, interpretOffline } from './fixtures';
import { estimateTokens } from './metering';
import type { Lang } from '../ui/i18n';

export interface LLMRequest {
  id: string;
  role: AgentRole;
  system: string;
  user: string;
  instruction: string;
  lang: Lang;
  /** 'player' instruction or autonomous 'event:<type>' */
  kind: string;
}

export type ResponseSource = 'fixture' | 'rules' | 'network' | 'cache';

export interface LLMResponse {
  text: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  source: ResponseSource;
}

export interface LLMProvider {
  readonly name: string;
  complete(req: LLMRequest): Promise<LLMResponse>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Offline provider: fixed responses (fixtures) with a simulated latency.
 * Used for sandboxed verification instead of network calls.
 */
export class FixtureProvider implements LLMProvider {
  readonly name = 'fixtures';
  /** for tests: force N failures before success to check retry/no double charge */
  failNext = 0;
  constructor(public latencyMs = 450) {}
  async complete(req: LLMRequest): Promise<LLMResponse> {
    const t0 = performance.now();
    if (this.latencyMs > 0) await sleep(this.latencyMs);
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('simulated_service_error');
    }
    let text: string;
    let source: ResponseSource = 'fixture';
    if (req.kind.startsWith('event:')) {
      text = EVENT_FIXTURES[req.kind.slice(6)] ?? JSON.stringify({ say: '', actions: [] });
    } else {
      const f = findFixture(req.role, req.instruction);
      if (f) text = fixtureText(f, req.lang);
      else {
        text = interpretOffline(req.role, req.instruction, req.lang);
        source = 'rules';
      }
    }
    return {
      text,
      tokensIn: estimateTokens(req.system) + estimateTokens(req.user),
      tokensOut: estimateTokens(text),
      latencyMs: performance.now() - t0,
      source,
    };
  }
}

export interface HttpProviderConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
}

/** OpenAI-compatible chat completions endpoint (e.g. a hosted Qwen model). Not used in offline tests. */
export class OpenAICompatProvider implements LLMProvider {
  readonly name = 'http';
  constructor(public cfg: HttpProviderConfig) {}
  async complete(req: LLMRequest): Promise<LLMResponse> {
    const t0 = performance.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.cfg.timeoutMs);
    try {
      const res = await fetch(this.cfg.baseUrl.replace(/\/$/, '') + '/chat/completions', {
        method: 'POST',
        signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', ...(this.cfg.apiKey ? { Authorization: `Bearer ${this.cfg.apiKey}` } : {}) },
        body: JSON.stringify({
          model: this.cfg.model,
          temperature: 0,
          max_tokens: 350,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: req.system },
            { role: 'user', content: req.user },
          ],
        }),
      });
      if (!res.ok) throw new Error(`http_${res.status}`);
      const j = await res.json();
      const text: string = j.choices?.[0]?.message?.content ?? '';
      return {
        text,
        tokensIn: j.usage?.prompt_tokens ?? estimateTokens(req.system + req.user),
        tokensOut: j.usage?.completion_tokens ?? estimateTokens(text),
        latencyMs: performance.now() - t0,
        source: 'network',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
