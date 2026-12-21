import type {
  BuildingType,
  BuildPadZone,
  ComputedBlueprintStats,
  Language,
  RobotBlueprint,
  TacticalConfig,
} from '../types/game.ts';

export type AgentRole = 'engineer' | 'commander';

export interface EngineerActionPayload {
  kind: 'propose_blueprint' | 'order_building' | 'set_batch_size' | 'hire_worker' | 'set_crystal_reserve' | 'compound';
  blueprint?: RobotBlueprint;
  maxCostIncreaseRatio?: number;
  buildOrder?: {
    building: BuildingType;
    zone: BuildPadZone;
    twoWorkers?: boolean;
  };
  batchSize?: number;
  hireWorker?: boolean;
  crystalReserve?: number;
  compromiseNote?: string;
  explanation: string;
}

export interface CommanderActionPayload {
  kind: 'set_tactics';
  tactics: Partial<TacticalConfig>;
  explanation: string;
}

export interface ValidatedEngineerResult {
  action: EngineerActionPayload;
  accepted: boolean;
  beforeStats?: ComputedBlueprintStats;
  afterStats?: ComputedBlueprintStats;
  validationErrors: string[];
  compromiseApplied: boolean;
  summaryText: string;
  rawJson: string;
  cached: boolean;
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  coinCost: number;
  promptText: string;
  promptTokens: number;
}

export interface ValidatedCommanderResult {
  action: CommanderActionPayload;
  appliedTactics: TacticalConfig;
  summaryText: string;
  rawJson: string;
  cached: boolean;
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  coinCost: number;
  promptText: string;
  promptTokens: number;
}

export type AIServiceName = 'commander' | 'engineer' | 'asr' | 'tts';

export interface ServiceTelemetry {
  calls: number;
  cachedHits: number;
  errors: number;
  tokensIn: number;
  tokensOut: number;
  audioSeconds: number;
  totalLatencyMs: number;
  coinsSpent: number;
}

export interface AICoinLedger {
  balance: number;
  matchLimit: number;
  matchSpent: number;
  fallbackActive: boolean;
  services: Record<AIServiceName, ServiceTelemetry>;
}

export interface LLMProviderConfig {
  mode: 'fixture_offline' | 'openai_compatible';
  endpointUrl: string;
  apiKey: string;
  model: string;
  language: Language;
}
