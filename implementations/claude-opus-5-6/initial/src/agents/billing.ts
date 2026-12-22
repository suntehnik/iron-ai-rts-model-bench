/** Учёт AI-вычислений в тестовых монетах. Никак не связан с металлом, компонентами и энергией матча. */
export type Service = 'tactician' | 'engineer' | 'asr' | 'tts';
export const SERVICES: readonly Service[] = ['engineer', 'tactician', 'asr', 'tts'];
/** Тестовый тариф: монет за 1000 токенов входа/выхода и за минуту аудио. Реальные цены брифом не зафиксированы. */
export const TARIFF = { in: 0.4, out: 1.6, asrMin: 3, ttsMin: 4 };
export interface Usage { calls: number; tokensIn: number; tokensOut: number; seconds: number; ms: number; errors: number; coins: number }
const zero = (): Usage => ({ calls: 0, tokensIn: 0, tokensOut: 0, seconds: 0, ms: 0, errors: 0, coins: 0 });

export class Ledger {
  balance: number; limit: number; spent = 0; use: Record<Service, Usage>; private seen = new Set<string>(); private save: (b: number) => void;
  constructor(balance: number, limit: number, save: (b: number) => void = () => {}) { this.balance = balance; this.limit = limit; this.save = save; this.use = { engineer: zero(), tactician: zero(), asr: zero(), tts: zero() }; }
  resetMatch(): void { this.spent = 0; this.use = { engineer: zero(), tactician: zero(), asr: zero(), tts: zero() }; }
  topUp(n: number): void { this.balance += n; this.save(this.balance); }
  /** Причина, по которой новый запрос недоступен. */
  blocked(): 'balance' | 'limit' | null { return this.balance <= 0.05 ? 'balance' : this.spent >= this.limit ? 'limit' : null; }
  low(): boolean { return !this.blocked() && (this.balance < 5 || this.spent > this.limit * 0.85); }
  /** Списание идемпотентно: повтор с тем же id (технический ретрай, дубль ответа) ничего не стоит. */
  charge(id: string, s: Service, u: { tokensIn?: number; tokensOut?: number; seconds?: number; ms?: number }): number {
    if (this.seen.has(id)) return 0;
    this.seen.add(id);
    const c = s === 'asr' ? ((u.seconds ?? 0) / 60) * TARIFF.asrMin : s === 'tts' ? ((u.seconds ?? 0) / 60) * TARIFF.ttsMin : ((u.tokensIn ?? 0) * TARIFF.in + (u.tokensOut ?? 0) * TARIFF.out) / 1000;
    const q = this.use[s];
    q.calls++; q.tokensIn += u.tokensIn ?? 0; q.tokensOut += u.tokensOut ?? 0; q.seconds += u.seconds ?? 0; q.ms += u.ms ?? 0; q.coins += c;
    this.spent += c; this.balance = Math.max(0, this.balance - c); this.save(this.balance);
    return c;
  }
  /** Ошибка сервиса учитывается в статистике, но не списывается. */
  fail(s: Service): void { this.use[s].errors++; }
}
