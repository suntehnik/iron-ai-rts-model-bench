/** LLM interface. The game only accepts structured actions; stats are computed by the engine. */
import type { AgentResponse } from '../sim/actions';
import type { Lang } from '../ui/i18n';

export interface AgentRequest {
  role: 'production' | 'tactics';
  instruction: string;
  context: string;
  lang: Lang;
}

export interface ServiceUsage { calls: number; coins: number; ms: number; tokensIn: number; tokensOut: number }

export interface Ledger {
  balance: number;
  limit: number;
  spent: number;
  services: { asr: ServiceUsage; tts: ServiceUsage; production: ServiceUsage; tactics: ServiceUsage };
}

export interface LLMClient {
  request(req: AgentRequest): Promise<AgentResponse>;
  readonly ledger: Ledger;
  charge(service: keyof Ledger['services'], coins: number, ms: number): boolean;
}

export function emptyUsage(): ServiceUsage { return { calls: 0, coins: 0, ms: 0, tokensIn: 0, tokensOut: 0 }; }

export function newLedger(balance = 100, limit = 60): Ledger {
  return { balance, limit, spent: 0, services: { asr: emptyUsage(), tts: emptyUsage(), production: emptyUsage(), tactics: emptyUsage() } };
}
