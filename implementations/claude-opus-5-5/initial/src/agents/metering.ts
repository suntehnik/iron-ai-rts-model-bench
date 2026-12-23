/**
 * AI coin metering (section 10). Test balance only — no real payments.
 * Tracks tokens, ASR/TTS seconds, calls and latency per service; charges each
 * successful result exactly once (dedup by request id).
 */
export type Service = 'llm_commander' | 'llm_engineer' | 'asr' | 'tts';
export const SERVICES: Service[] = ['llm_commander', 'llm_engineer', 'asr', 'tts'];

/** Published test tariffs (coins). */
export const TARIFF = {
  llmInPer1k: 0.4,
  llmOutPer1k: 1.2,
  asrPerSec: 0.03,
  ttsPerSec: 0.02,
};

export interface ServiceStats {
  calls: number;
  errors: number;
  cached: number;
  coins: number;
  tokensIn: number;
  tokensOut: number;
  seconds: number;
  latencyMs: number;
}

export interface Usage {
  tokensIn?: number;
  tokensOut?: number;
  seconds?: number;
  latencyMs: number;
}

export type BudgetStatus = 'ok' | 'low' | 'exhausted';

export class Meter {
  balance: number;
  matchLimit: number;
  matchSpent = 0;
  stats: Record<Service, ServiceStats>;
  private charged = new Set<string>();
  onChange: (() => void) | null = null;

  constructor(balance = 500, matchLimit = 60) {
    this.balance = balance;
    this.matchLimit = matchLimit;
    this.stats = Object.fromEntries(SERVICES.map((s) => [s, { calls: 0, errors: 0, cached: 0, coins: 0, tokensIn: 0, tokensOut: 0, seconds: 0, latencyMs: 0 }])) as Record<Service, ServiceStats>;
  }

  static price(service: Service, u: Omit<Usage, 'latencyMs'>): number {
    if (service === 'asr') return (u.seconds ?? 0) * TARIFF.asrPerSec;
    if (service === 'tts') return (u.seconds ?? 0) * TARIFF.ttsPerSec;
    return ((u.tokensIn ?? 0) / 1000) * TARIFF.llmInPer1k + ((u.tokensOut ?? 0) / 1000) * TARIFF.llmOutPer1k;
  }

  remaining(): number {
    return Math.max(0, Math.min(this.balance, this.matchLimit - this.matchSpent));
  }

  /** Can we afford a call with this estimated price? */
  canSpend(estimate: number): boolean {
    return this.remaining() >= estimate;
  }

  status(nextEstimate = 0.5): BudgetStatus {
    const r = this.remaining();
    if (r < nextEstimate) return 'exhausted';
    if (r < nextEstimate * 8) return 'low';
    return 'ok';
  }

  /** Charge once per requestId. Returns coins charged (0 if duplicate). */
  charge(service: Service, requestId: string, u: Usage): number {
    const s = this.stats[service];
    s.latencyMs += u.latencyMs;
    if (this.charged.has(requestId)) return 0;
    this.charged.add(requestId);
    const coins = Meter.price(service, u);
    s.calls++;
    s.coins += coins;
    s.tokensIn += u.tokensIn ?? 0;
    s.tokensOut += u.tokensOut ?? 0;
    s.seconds += u.seconds ?? 0;
    this.matchSpent += coins;
    this.balance -= coins;
    this.onChange?.();
    return coins;
  }

  recordCached(service: Service) {
    this.stats[service].cached++;
    this.onChange?.();
  }

  recordError(service: Service, latencyMs: number) {
    this.stats[service].errors++;
    this.stats[service].latencyMs += latencyMs;
    this.onChange?.();
  }

  avgLatency(service: Service): number {
    const s = this.stats[service];
    const n = s.calls + s.errors;
    return n ? s.latencyMs / n : 0;
  }

  resetMatch() {
    this.matchSpent = 0;
    for (const s of SERVICES) this.stats[s] = { calls: 0, errors: 0, cached: 0, coins: 0, tokensIn: 0, tokensOut: 0, seconds: 0, latencyMs: 0 };
    this.charged.clear();
    this.onChange?.();
  }
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}
