// Usage / cost ledger (brief, section 10): test tariffs, match limit, idempotent charging, per-service counters.
export type Service = 'engineer' | 'commander' | 'asr' | 'tts';
export const SERVICES: Service[] = ['engineer', 'commander', 'asr', 'tts'];

/** Test tariffs, in game coins. Real prices are an open decision of the brief. */
export const TARIFF = { inPer1k: 0.05, outPer1k: 0.15, asrPerSec: 0.08, ttsPerSec: 0.06 };
export const START_BALANCE = 100;
export const DEFAULT_MATCH_LIMIT = 25;

export interface Usage { inputTokens?: number; outputTokens?: number; seconds?: number; latencyMs?: number }
export interface ServiceStats { calls: number; failed: number; inTok: number; outTok: number; seconds: number; coins: number; latSum: number; latMax: number }

export function priceOf(service: Service, u: Usage): number {
  if (service === 'asr') return (u.seconds ?? 0) * TARIFF.asrPerSec;
  if (service === 'tts') return (u.seconds ?? 0) * TARIFF.ttsPerSec;
  return ((u.inputTokens ?? 0) / 1000) * TARIFF.inPer1k + ((u.outputTokens ?? 0) / 1000) * TARIFF.outPer1k;
}

function mem(): { getItem(k: string): string | null; setItem(k: string, v: string): void } | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export class Ledger {
  balance = START_BALANCE;
  limit = DEFAULT_MATCH_LIMIT;
  spent = 0;
  stats: Record<Service, ServiceStats> = Object.fromEntries(SERVICES.map(s => [s, { calls: 0, failed: 0, inTok: 0, outTok: 0, seconds: 0, coins: 0, latSum: 0, latMax: 0 }])) as Record<Service, ServiceStats>;
  charged = new Set<string>();
  notified = false;
  listeners: ((kind: 'exhausted') => void)[] = [];
  persist: boolean;

  constructor(persist = true) {
    this.persist = persist;
    const m = persist ? mem() : null;
    const b = m?.getItem('rf.balance');
    if (b !== null && b !== undefined && isFinite(Number(b))) this.balance = Number(b);
  }

  newMatch(): void {
    this.spent = 0; this.notified = false; this.charged.clear();
    for (const s of SERVICES) this.stats[s] = { calls: 0, failed: 0, inTok: 0, outTok: 0, seconds: 0, coins: 0, latSum: 0, latMax: 0 };
  }

  get exhausted(): boolean { return this.balance <= 0.0001 || this.spent >= this.limit - 0.0001; }

  /** Is there room for another call of about `estimate` coins? */
  canSpend(estimate = 0.05): boolean { return this.balance >= estimate && this.spent + estimate <= this.limit; }

  record(requestId: string, service: Service, u: Usage): number {
    const st = this.stats[service];
    if (this.charged.has(requestId)) return 0; // a retry/replay of an already charged result is free
    this.charged.add(requestId);
    const coins = Math.min(priceOf(service, u), Math.max(0, this.balance));
    this.balance -= coins; this.spent += coins;
    st.calls++; st.inTok += u.inputTokens ?? 0; st.outTok += u.outputTokens ?? 0; st.seconds += u.seconds ?? 0; st.coins += coins;
    st.latSum += u.latencyMs ?? 0; st.latMax = Math.max(st.latMax, u.latencyMs ?? 0);
    this.save();
    if (this.exhausted && !this.notified) { this.notified = true; for (const l of this.listeners) l('exhausted'); }
    return coins;
  }

  /** Failed calls are counted but never charged. */
  recordFailure(service: Service, latencyMs = 0): void { const st = this.stats[service]; st.failed++; st.latSum += latencyMs; st.latMax = Math.max(st.latMax, latencyMs); }

  topUp(n: number): void { this.balance += n; this.notified = false; this.save(); }
  setLimit(n: number): void { this.limit = Math.max(0, n); if (!this.exhausted) this.notified = false; }
  private save(): void { if (this.persist) mem()?.setItem('rf.balance', String(this.balance)); }

  snapshot() {
    return {
      balance: this.balance, spent: this.spent, limit: this.limit, exhausted: this.exhausted,
      services: SERVICES.map(s => ({ service: s, ...this.stats[s], avgLatency: this.stats[s].calls ? this.stats[s].latSum / this.stats[s].calls : 0 })),
    };
  }
}

/** Same minimum interval for every participant: a bigger balance never buys more frequent decisions. */
export class RateLimiter {
  minInterval: number;
  last = new Map<string, number>();
  constructor(minIntervalSec: number) { this.minInterval = minIntervalSec; }
  waitSec(key: string, now: number): number { const l = this.last.get(key); return l === undefined ? 0 : Math.max(0, l + this.minInterval - now); }
  allow(key: string, now: number): boolean { return this.waitSec(key, now) <= 0; }
  mark(key: string, now: number): void { this.last.set(key, now); }
}
