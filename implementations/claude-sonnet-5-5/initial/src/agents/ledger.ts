/**
 * Учёт игровой монеты и AI-расходов (раздел 10). Тарифы — тестовые, не продуктовые: курс и наценка не утверждены.
 * Отдельный баланс, не связан с металлом/компонентами/энергией матча.
 */
export type Service = 'asr' | 'tts' | 'llmProd' | 'llmTac';
export const SERVICES: Service[] = ['asr', 'tts', 'llmProd', 'llmTac'];

export const TARIFFS = {
  inPer1k: 0.05, // монет за 1000 входных токенов
  outPer1k: 0.15, // за 1000 выходных
  asrPerSec: 0.02, // за секунду распознанного аудио
  ttsPerChar: 0.004, // за символ синтезированной речи
};

export interface Usage {
  calls: number;
  failed: number;
  inTokens: number;
  outTokens: number;
  seconds: number; // ASR
  chars: number; // TTS
  coins: number;
  cached: number;
  latencies: number[];
}
export interface ChargeInput {
  service: Service;
  key: string; // ключ идемпотентности: повтор того же результата не списывается второй раз
  inTokens?: number;
  outTokens?: number;
  seconds?: number;
  chars?: number;
  latencyMs?: number;
}
export type ChargeResult = { ok: true; coins: number; duplicate: boolean } | { ok: false; reason: 'limit' | 'balance'; coins: number };

export function priceOf(c: Partial<Omit<ChargeInput, 'key'>>): number {
  return ((c.inTokens ?? 0) / 1000) * TARIFFS.inPer1k + ((c.outTokens ?? 0) / 1000) * TARIFFS.outPer1k + (c.seconds ?? 0) * TARIFFS.asrPerSec + (c.chars ?? 0) * TARIFFS.ttsPerChar;
}

export class Ledger {
  balance: number;
  limit: number; // лимит AI-расходов на матч
  spent = 0;
  usage: Record<Service, Usage>;
  private charged = new Map<string, number>();
  listeners: (() => void)[] = [];

  constructor(balance = 100, limit = 30) {
    this.balance = balance;
    this.limit = limit;
    const mk = (): Usage => ({ calls: 0, failed: 0, inTokens: 0, outTokens: 0, seconds: 0, chars: 0, coins: 0, cached: 0, latencies: [] });
    this.usage = { asr: mk(), tts: mk(), llmProd: mk(), llmTac: mk() };
  }
  get remaining(): number {
    return Math.max(0, Math.min(this.balance, this.limit - this.spent));
  }
  /** Можно ли начать запрос с ожидаемой стоимостью (заранее сообщаем о недоступности). */
  canAfford(estimate: number): boolean {
    return this.remaining >= estimate - 1e-9;
  }
  exhausted(): boolean {
    return !this.canAfford(priceOf({ inTokens: 900, outTokens: 120 })); // не хватает даже на типовой запрос к LLM
  }
  charge(c: ChargeInput): ChargeResult {
    const prev = this.charged.get(c.key);
    if (prev !== undefined) return { ok: true, coins: prev, duplicate: true }; // технический повтор — без повторного списания
    const coins = priceOf(c);
    if (coins > this.remaining + 1e-9) return { ok: false, reason: this.balance < this.limit - this.spent ? 'balance' : 'limit', coins };
    this.balance -= coins;
    this.spent += coins;
    this.charged.set(c.key, coins);
    const u = this.usage[c.service];
    u.calls++;
    u.inTokens += c.inTokens ?? 0;
    u.outTokens += c.outTokens ?? 0;
    u.seconds += c.seconds ?? 0;
    u.chars += c.chars ?? 0;
    u.coins += coins;
    if (c.latencyMs !== undefined) u.latencies.push(c.latencyMs);
    this.emit();
    return { ok: true, coins, duplicate: false };
  }
  recordFailure(service: Service): void {
    this.usage[service].failed++;
    this.emit();
  }
  recordCache(service: Service): void {
    this.usage[service].cached++;
    this.usage[service].calls++;
    this.emit();
  }
  avgLatency(s: Service): number {
    const l = this.usage[s].latencies;
    return l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0;
  }
  resetMatch(): void {
    this.spent = 0;
    this.charged.clear();
    for (const s of SERVICES) this.usage[s] = { calls: 0, failed: 0, inTokens: 0, outTokens: 0, seconds: 0, chars: 0, coins: 0, cached: 0, latencies: [] };
    this.emit();
  }
  private emit(): void {
    for (const l of this.listeners) l();
  }
}

/** Грубая оценка числа токенов (≈ 3.2 символа на токен для смеси ru/en). */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 3.2));
}
