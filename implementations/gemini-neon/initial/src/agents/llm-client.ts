import type { GameSimulation } from '../engine/simulation.ts';
import type { Faction, Language } from '../types/game.ts';
import { buildCompactAgentPrompt } from './context.ts';
import { resolveFixedOfflineLLMResponse, validateAndCompromiseBlueprint } from './fixtures.ts';
import type {
  AICoinLedger,
  AIServiceName,
  CommanderActionPayload,
  EngineerActionPayload,
  LLMProviderConfig,
  ServiceTelemetry,
  ValidatedCommanderResult,
  ValidatedEngineerResult,
} from './types.ts';

// Published tariff table (test coins) per Section 10
const COIN_TARIFF = {
  llmPer1kTokensIn: 0.45,
  llmPer1kTokensOut: 1.35,
  asrPerMinute: 1.8,
  ttsPerMinute: 1.2,
  minCallCoins: 0.25,
};

function createServiceTelemetry(): ServiceTelemetry {
  return {
    calls: 0,
    cachedHits: 0,
    errors: 0,
    tokensIn: 0,
    tokensOut: 0,
    audioSeconds: 0,
    totalLatencyMs: 0,
    coinsSpent: 0,
  };
}

export class AgentOrchestrator {
  config: LLMProviderConfig;
  ledger: AICoinLedger;
  private cache = new Map<string, { rawJson: string; tokensOut: number }>();
  private lastCallTime = new Map<string, number>();

  constructor(initialLang: Language = 'ru', startingCoins = 500, matchLimit = 120) {
    this.config = {
      mode: 'fixture_offline',
      endpointUrl: '',
      apiKey: '',
      model: 'qwen2.5-7b-instruct',
      language: initialLang,
    };
    this.ledger = {
      balance: startingCoins,
      matchLimit,
      matchSpent: 0,
      fallbackActive: false,
      services: {
        commander: createServiceTelemetry(),
        engineer: createServiceTelemetry(),
        asr: createServiceTelemetry(),
        tts: createServiceTelemetry(),
      },
    };
  }

  resetMatchSpend(matchLimit = 120): void {
    this.ledger.matchLimit = matchLimit;
    this.ledger.matchSpent = 0;
    this.ledger.fallbackActive = false;
    this.cache.clear();
    this.lastCallTime.clear();
    for (const k of Object.keys(this.ledger.services) as AIServiceName[]) {
      this.ledger.services[k] = createServiceTelemetry();
    }
  }

  setMatchLimit(limit: number): void {
    this.ledger.matchLimit = Math.max(1, Math.min(1000, Math.round(limit)));
    this.ledger.fallbackActive =
      this.ledger.balance <= 0.1 || this.ledger.matchSpent >= this.ledger.matchLimit;
  }

  setLanguage(lang: Language): void {
    this.config.language = lang;
  }

  canSpendCoins(estimatedCoins = 0.5): boolean {
    if (this.ledger.balance < estimatedCoins) {
      this.ledger.fallbackActive = true;
      return false;
    }
    if (this.ledger.matchSpent + estimatedCoins > this.ledger.matchLimit) {
      this.ledger.fallbackActive = true;
      return false;
    }
    return true;
  }

  recordAudioService(
    service: 'asr' | 'tts',
    audioSeconds: number,
    latencyMs: number,
    failed = false,
  ): number {
    const s = this.ledger.services[service];
    s.calls++;
    s.totalLatencyMs += latencyMs;
    if (failed) {
      s.errors++;
      // Section 10: errors never double-charge!
      return 0;
    }
    s.audioSeconds += audioSeconds;
    const rate = service === 'asr' ? COIN_TARIFF.asrPerMinute : COIN_TARIFF.ttsPerMinute;
    const cost = Number(Math.max(0.08, (audioSeconds / 60) * rate).toFixed(2));
    s.coinsSpent = Number((s.coinsSpent + cost).toFixed(2));
    this.ledger.matchSpent = Number((this.ledger.matchSpent + cost).toFixed(2));
    this.ledger.balance = Number(Math.max(0, this.ledger.balance - cost).toFixed(2));
    if (this.ledger.matchSpent >= this.ledger.matchLimit || this.ledger.balance <= 0.1) {
      this.ledger.fallbackActive = true;
    }
    return cost;
  }

  private async invokeModel(
    sim: GameSimulation,
    faction: Faction,
    role: 'engineer' | 'commander',
    instruction: string,
    prompt: string,
    tokensIn: number,
  ): Promise<{ rawJson: string; cached: boolean; latencyMs: number; tokensOut: number; coinCost: number }> {
    const cacheKey = `${role}|${this.config.language}|${sim.factions[faction].production.activeBlueprint.chassis}|${sim.factions[faction].production.activeBlueprint.armor}|${sim.factions[faction].production.activeBlueprint.weapon}|${instruction.trim().toLowerCase()}`;
    const cached = this.cache.get(cacheKey);
    const s = this.ledger.services[role];

    if (cached) {
      s.calls++;
      s.cachedHits++;
      return {
        rawJson: cached.rawJson,
        cached: true,
        latencyMs: 6,
        tokensOut: cached.tokensOut,
        coinCost: 0, // Section 10: cached standard responses cost 0!
      };
    }

    if (!this.canSpendCoins(0.4)) {
      throw new Error('AI_COIN_LIMIT_REACHED');
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let rawJson: string;

    if (this.config.mode === 'openai_compatible' && this.config.endpointUrl) {
      // Optional live endpoint (only if explicitly configured by user outside isolated testing)
      const res = await fetch(this.config.endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.config.model,
          temperature: 0.1,
          max_tokens: 280,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: prompt },
            { role: 'user', content: instruction },
          ],
        }),
      });
      if (!res.ok) {
        s.errors++;
        throw new Error(`HTTP_${res.status}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawJson = data.choices?.[0]?.message?.content ?? '{}';
    } else {
      // Deterministic fixed/offline response mode (zero network calls)
      rawJson = resolveFixedOfflineLLMResponse(sim, faction, role, instruction, this.config.language);
    }

    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const latencyMs = Math.max(12, Math.round(t1 - t0));
    const tokensOut = Math.ceil(rawJson.length / 3.5);
    const rawCost =
      (tokensIn / 1000) * COIN_TARIFF.llmPer1kTokensIn +
      (tokensOut / 1000) * COIN_TARIFF.llmPer1kTokensOut;
    const coinCost = Number(Math.max(COIN_TARIFF.minCallCoins, rawCost).toFixed(2));

    s.calls++;
    s.tokensIn += tokensIn;
    s.tokensOut += tokensOut;
    s.totalLatencyMs += latencyMs;
    s.coinsSpent = Number((s.coinsSpent + coinCost).toFixed(2));
    this.ledger.matchSpent = Number((this.ledger.matchSpent + coinCost).toFixed(2));
    this.ledger.balance = Number(Math.max(0, this.ledger.balance - coinCost).toFixed(2));
    if (this.ledger.matchSpent >= this.ledger.matchLimit || this.ledger.balance <= 0.1) {
      this.ledger.fallbackActive = true;
    }

    this.cache.set(cacheKey, { rawJson, tokensOut });
    return { rawJson, cached: false, latencyMs, tokensOut, coinCost };
  }

  async handleEngineerInstruction(
    sim: GameSimulation,
    faction: Faction,
    instruction: string,
  ): Promise<ValidatedEngineerResult> {
    const lang = this.config.language;
    const { prompt, estimatedTokens } = buildCompactAgentPrompt(
      sim,
      faction,
      'engineer',
      instruction,
      lang,
    );

    const call = await this.invokeModel(sim, faction, 'engineer', instruction, prompt, estimatedTokens);
    const parsed = JSON.parse(call.rawJson) as EngineerActionPayload;

    if (parsed.kind === 'order_building' && parsed.buildOrder) {
      const orderRes = sim.orderBuilding(
        faction,
        parsed.buildOrder.building,
        parsed.buildOrder.zone,
        parsed.buildOrder.twoWorkers,
      );
      const summary = orderRes.ok
        ? parsed.explanation
        : lang === 'ru'
          ? `Не удалось начать стройку (${orderRes.reason}).`
          : lang === 'it'
            ? `Impossibile avviare costruzione (${orderRes.reason}).`
            : `Could not start construction (${orderRes.reason}).`;
      return {
        action: parsed,
        accepted: orderRes.ok,
        validationErrors: orderRes.ok ? [] : [orderRes.reason ?? 'BUILD_FAILED'],
        compromiseApplied: false,
        summaryText: summary,
        rawJson: call.rawJson,
        cached: call.cached,
        latencyMs: call.latencyMs,
        tokensIn: estimatedTokens,
        tokensOut: call.tokensOut,
        coinCost: call.coinCost,
        promptText: prompt,
        promptTokens: estimatedTokens,
      };
    }

    if (parsed.kind === 'hire_worker') {
      const res = sim.hireWorker(faction);
      return {
        action: parsed,
        accepted: res.ok,
        validationErrors: res.ok ? [] : [res.reason ?? 'WORKER_FAILED'],
        compromiseApplied: false,
        summaryText: res.ok ? parsed.explanation : `Worker order failed: ${res.reason}`,
        rawJson: call.rawJson,
        cached: call.cached,
        latencyMs: call.latencyMs,
        tokensIn: estimatedTokens,
        tokensOut: call.tokensOut,
        coinCost: call.coinCost,
        promptText: prompt,
        promptTokens: estimatedTokens,
      };
    }

    if (parsed.kind === 'set_crystal_reserve' && typeof parsed.crystalReserve === 'number') {
      sim.setCrystalReserve(faction, parsed.crystalReserve);
      return {
        action: parsed,
        accepted: true,
        validationErrors: [],
        compromiseApplied: false,
        summaryText: parsed.explanation,
        rawJson: call.rawJson,
        cached: call.cached,
        latencyMs: call.latencyMs,
        tokensIn: estimatedTokens,
        tokensOut: call.tokensOut,
        coinCost: call.coinCost,
        promptText: prompt,
        promptTokens: estimatedTokens,
      };
    }

    if (parsed.kind === 'set_batch_size' && typeof parsed.batchSize === 'number') {
      sim.setBatchSize(faction, parsed.batchSize);
      return {
        action: parsed,
        accepted: true,
        validationErrors: [],
        compromiseApplied: false,
        summaryText: parsed.explanation,
        rawJson: call.rawJson,
        cached: call.cached,
        latencyMs: call.latencyMs,
        tokensIn: estimatedTokens,
        tokensOut: call.tokensOut,
        coinCost: call.coinCost,
        promptText: prompt,
        promptTokens: estimatedTokens,
      };
    }

    // Blueprint proposal: run deterministic engine validator & compromise solver!
    const beforeStats = sim.evaluateBlueprint(faction, sim.factions[faction].production.activeBlueprint);
    const proposedBp = parsed.blueprint ?? sim.factions[faction].production.activeBlueprint;
    const validated = validateAndCompromiseBlueprint(
      sim,
      faction,
      proposedBp,
      parsed.maxCostIncreaseRatio,
      lang,
    );
    const afterStats = sim.evaluateBlueprint(faction, validated.finalBlueprint);

    const finalAction: EngineerActionPayload = {
      ...parsed,
      blueprint: validated.finalBlueprint,
      compromiseNote: validated.compromiseNote,
    };

    // Store as pending proposal until player clicks Apply (Section 5 confirmation flow!)
    if (validated.accepted) {
      sim.factions[faction].production.pendingBlueprint = validated.finalBlueprint;
    }

    const summaryText = validated.compromiseApplied && validated.compromiseNote
      ? `${parsed.explanation} (${validated.compromiseNote})`
      : parsed.explanation;

    return {
      action: finalAction,
      accepted: validated.accepted,
      beforeStats,
      afterStats,
      validationErrors: validated.validationErrors,
      compromiseApplied: validated.compromiseApplied,
      summaryText,
      rawJson: call.rawJson,
      cached: call.cached,
      latencyMs: call.latencyMs,
      tokensIn: estimatedTokens,
      tokensOut: call.tokensOut,
      coinCost: call.coinCost,
      promptText: prompt,
      promptTokens: estimatedTokens,
    };
  }

  async handleCommanderInstruction(
    sim: GameSimulation,
    faction: Faction,
    instruction: string,
  ): Promise<ValidatedCommanderResult> {
    const lang = this.config.language;
    const { prompt, estimatedTokens } = buildCompactAgentPrompt(
      sim,
      faction,
      'commander',
      instruction,
      lang,
    );

    const call = await this.invokeModel(sim, faction, 'commander', instruction, prompt, estimatedTokens);
    const parsed = JSON.parse(call.rawJson) as CommanderActionPayload;
    const appliedTactics = sim.applyTactics(faction, parsed.tactics ?? {});

    return {
      action: parsed,
      appliedTactics,
      summaryText: parsed.explanation,
      rawJson: call.rawJson,
      cached: call.cached,
      latencyMs: call.latencyMs,
      tokensIn: estimatedTokens,
      tokensOut: call.tokensOut,
      coinCost: call.coinCost,
      promptText: prompt,
      promptTokens: estimatedTokens,
    };
  }
}
