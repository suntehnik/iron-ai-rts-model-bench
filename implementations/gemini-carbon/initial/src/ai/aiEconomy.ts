export type AIServiceKind = 'production_llm' | 'combat_llm' | 'asr' | 'tts';

export interface ServiceTelemetry {
  calls: number;
  cacheHits: number;
  inputTokens: number;
  outputTokens: number;
  audioSec: number;
  totalLatencyMs: number;
  lastLatencyMs: number;
  coinsSpent: number;
}

export interface AIEconomySnapshot {
  balance: number;
  matchLimit: number;
  matchSpent: number;
  exhausted: boolean;
  lowBudgetWarning: boolean;
  rateLimitCooldownSec: number;
  services: Record<AIServiceKind, ServiceTelemetry>;
}

// Published test tariffs per Section 10
export const AI_TARIFFS = {
  inputTokenCoins: 0.004, // 4 coins per 1k input tokens
  outputTokenCoins: 0.012, // 12 coins per 1k output tokens
  asrPerSecCoins: 0.45, // 0.45 coins per second of recognized audio
  ttsPerSecCoins: 0.30, // 0.30 coins per second of synthesized audio
  minCallCoins: 0.25,
};

function emptyTelemetry(): ServiceTelemetry {
  return {
    calls: 0,
    cacheHits: 0,
    inputTokens: 0,
    outputTokens: 0,
    audioSec: 0,
    totalLatencyMs: 0,
    lastLatencyMs: 0,
    coinsSpent: 0,
  };
}

export class AICoinLedger {
  private balance: number;
  private matchLimit: number;
  private matchSpent = 0;
  private services: Record<AIServiceKind, ServiceTelemetry>;
  private chargedRequestIds = new Set<string>();
  private lastAutonomousCallSec = -999;
  public readonly minAutonomousIntervalSec = 9.0; // Equal cap as RuleCommanderAI

  constructor(initialBalance = 250, initialMatchLimit = 80) {
    this.balance = initialBalance;
    this.matchLimit = initialMatchLimit;
    this.services = {
      production_llm: emptyTelemetry(),
      combat_llm: emptyTelemetry(),
      asr: emptyTelemetry(),
      tts: emptyTelemetry(),
    };
  }

  resetForNewMatch(): void {
    this.matchSpent = 0;
    this.chargedRequestIds.clear();
    this.lastAutonomousCallSec = -999;
    this.services = {
      production_llm: emptyTelemetry(),
      combat_llm: emptyTelemetry(),
      asr: emptyTelemetry(),
      tts: emptyTelemetry(),
    };
  }

  setMatchLimit(limit: number): void {
    this.matchLimit = Math.max(0, Number(limit.toFixed(2)));
  }

  topUpTestCoins(amount = 100): void {
    this.balance = Number((this.balance + Math.max(0, amount)).toFixed(2));
  }

  canSpendMore(): boolean {
    return this.balance >= AI_TARIFFS.minCallCoins && this.matchSpent < this.matchLimit;
  }

  canRunAutonomousReview(gameTimeSec: number): boolean {
    if (!this.canSpendMore()) return false;
    return gameTimeSec - this.lastAutonomousCallSec >= this.minAutonomousIntervalSec;
  }

  markAutonomousReview(gameTimeSec: number): void {
    this.lastAutonomousCallSec = gameTimeSec;
  }

  recordLlmCall(params: {
    service: 'production_llm' | 'combat_llm';
    requestId: string;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
    cached: boolean;
    failed?: boolean;
  }): { chargedCoins: number; allowed: boolean } {
    const svc = this.services[params.service];
    svc.lastLatencyMs = params.latencyMs;
    svc.totalLatencyMs = Number((svc.totalLatencyMs + params.latencyMs).toFixed(1));

    // Technical errors or retries with same requestId never charge twice (Section 10)
    if (params.failed || this.chargedRequestIds.has(params.requestId)) {
      return { chargedCoins: 0, allowed: true };
    }

    if (params.cached) {
      svc.cacheHits++;
      return { chargedCoins: 0, allowed: true };
    }

    if (!this.canSpendMore()) {
      return { chargedCoins: 0, allowed: false };
    }

    const rawCost =
      params.inputTokens * AI_TARIFFS.inputTokenCoins +
      params.outputTokens * AI_TARIFFS.outputTokenCoins;
    const cost = Number(
      Math.min(
        this.balance,
        this.matchLimit - this.matchSpent,
        Math.max(AI_TARIFFS.minCallCoins, rawCost)
      ).toFixed(2)
    );

    this.chargedRequestIds.add(params.requestId);
    this.balance = Number(Math.max(0, this.balance - cost).toFixed(2));
    this.matchSpent = Number((this.matchSpent + cost).toFixed(2));

    svc.calls++;
    svc.inputTokens += params.inputTokens;
    svc.outputTokens += params.outputTokens;
    svc.coinsSpent = Number((svc.coinsSpent + cost).toFixed(2));
    return { chargedCoins: cost, allowed: true };
  }

  recordAudioCall(params: {
    service: 'asr' | 'tts';
    requestId: string;
    durationSec: number;
    latencyMs: number;
    failed?: boolean;
  }): { chargedCoins: number; allowed: boolean } {
    const svc = this.services[params.service];
    svc.lastLatencyMs = params.latencyMs;
    svc.totalLatencyMs = Number((svc.totalLatencyMs + params.latencyMs).toFixed(1));

    if (params.failed || this.chargedRequestIds.has(params.requestId)) {
      return { chargedCoins: 0, allowed: true };
    }
    if (!this.canSpendMore()) {
      return { chargedCoins: 0, allowed: false };
    }

    const rate =
      params.service === 'asr' ? AI_TARIFFS.asrPerSecCoins : AI_TARIFFS.ttsPerSecCoins;
    const rawCost = params.durationSec * rate;
    const cost = Number(
      Math.min(
        this.balance,
        this.matchLimit - this.matchSpent,
        Math.max(AI_TARIFFS.minCallCoins, rawCost)
      ).toFixed(2)
    );

    this.chargedRequestIds.add(params.requestId);
    this.balance = Number(Math.max(0, this.balance - cost).toFixed(2));
    this.matchSpent = Number((this.matchSpent + cost).toFixed(2));

    svc.calls++;
    svc.audioSec = Number((svc.audioSec + params.durationSec).toFixed(2));
    svc.coinsSpent = Number((svc.coinsSpent + cost).toFixed(2));
    return { chargedCoins: cost, allowed: true };
  }

  getSnapshot(gameTimeSec = 0): AIEconomySnapshot {
    const remainingMatch = Math.max(0, this.matchLimit - this.matchSpent);
    const exhausted = !this.canSpendMore();
    const lowBudgetWarning =
      !exhausted && (remainingMatch <= this.matchLimit * 0.2 || this.balance <= 12);
    const cooldown = Math.max(
      0,
      Number((this.minAutonomousIntervalSec - (gameTimeSec - this.lastAutonomousCallSec)).toFixed(1))
    );
    return {
      balance: this.balance,
      matchLimit: this.matchLimit,
      matchSpent: this.matchSpent,
      exhausted,
      lowBudgetWarning,
      rateLimitCooldownSec: cooldown,
      services: {
        production_llm: { ...this.services.production_llm },
        combat_llm: { ...this.services.combat_llm },
        asr: { ...this.services.asr },
        tts: { ...this.services.tts },
      },
    };
  }
}
