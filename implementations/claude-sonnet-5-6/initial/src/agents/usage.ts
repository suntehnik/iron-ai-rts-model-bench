// Metering of AI services (brief §10): tokens, audio seconds, calls, latency, test-balance coins.

export type Service = 'engineer' | 'commander' | 'asr' | 'tts';

/** Test tariffs, in coins. Real prices are not fixed by the brief. */
export const TARIFF = {
  inputPer1k: 1,
  outputPer1k: 3,
  asrPerSecond: 0.1,
  ttsPerSecond: 0.15,
};

export interface Meter {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  seconds: number;
  latencyMs: number;
  coins: number;
}

const empty = (): Meter => ({ calls: 0, inputTokens: 0, outputTokens: 0, seconds: 0, latencyMs: 0, coins: 0 });

export interface Usage {
  balance: number;
  limit: number;
  meters: Record<Service, Meter>;
  /** request ids already charged, so retries are never billed twice */
  charged: Set<string>;
}

export function makeUsage(balance = 1000, limit = 100): Usage {
  return { balance, limit, meters: { engineer: empty(), commander: empty(), asr: empty(), tts: empty() }, charged: new Set() };
}

export const spent = (u: Usage) => Object.values(u.meters).reduce((s, m) => s + m.coins, 0);

export const canSpend = (u: Usage) => spent(u) < u.limit && u.balance > 0;

export const totalCalls = (u: Usage) => Object.values(u.meters).reduce((s, m) => s + m.calls, 0);

/** Rough count for providers that report none (about 3 characters per token for mixed ru/en text). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3);

export function charge(
  u: Usage,
  service: Service,
  requestId: string,
  what: { inputTokens?: number; outputTokens?: number; seconds?: number; latencyMs?: number },
): number {
  if (u.charged.has(requestId)) return 0;
  u.charged.add(requestId);
  const m = u.meters[service];
  const input = what.inputTokens ?? 0;
  const output = what.outputTokens ?? 0;
  const seconds = what.seconds ?? 0;
  let coins = (input * TARIFF.inputPer1k + output * TARIFF.outputPer1k) / 1000;
  if (service === 'asr') coins += seconds * TARIFF.asrPerSecond;
  if (service === 'tts') coins += seconds * TARIFF.ttsPerSecond;
  m.calls++;
  m.inputTokens += input;
  m.outputTokens += output;
  m.seconds += seconds;
  m.latencyMs += what.latencyMs ?? 0;
  m.coins += coins;
  u.balance = Math.max(0, u.balance - coins);
  return coins;
}
