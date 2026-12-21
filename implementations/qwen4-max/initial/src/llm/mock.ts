/** Mock LLM client: fixed canned responses, simulated latency and coin metering. No network calls. */
import type { AgentResponse } from '../sim/actions';
import type { AgentRequest, LLMClient, Ledger } from './client';
import { newLedger } from './client';
import { FIXTURES } from './fixtures';
import { LANGS } from '../ui/i18n';

export class MockLLM implements LLMClient {
  readonly ledger: Ledger;
  private queue: AgentResponse[] = [];
  latencyMs = 350;

  constructor(balance = 100, limit = 60) { this.ledger = newLedger(balance, limit); }

  /** Test hook: force the next response. */
  enqueue(r: AgentResponse) { this.queue.push(r); }

  charge(service: keyof Ledger['services'], coins: number, ms: number): boolean {
    const l = this.ledger;
    if (l.balance < coins || l.spent + coins > l.limit) return false;
    l.balance -= coins; l.spent += coins;
    const u = l.services[service];
    u.calls++; u.coins += coins; u.ms += ms;
    return true;
  }

  async request(req: AgentRequest): Promise<AgentResponse> {
    const t0 = performance.now();
    await new Promise(r => setTimeout(r, this.latencyMs));
    const li = LANGS.indexOf(req.lang);
    const queued = this.queue.shift();
    const fixture = queued ? null : FIXTURES.find(f => f.patterns.some(p => p.test(req.instruction.toLowerCase())));
    const response: AgentResponse = queued ?? (fixture
      ? { reply: fixture.replies[li], actions: fixture.response.actions }
      : { reply: '', actions: [] });
    if (!response.reply) {
      response.reply = ['Не понял инструкцию. Уточните: броня, оружие, скорость, тактика или стройка.',
        'I did not understand. Try: armor, weapon, speed, tactics or construction.',
        'Non ho capito. Prova: corazza, arma, velocità, tattica o costruzione.'][li];
    }
    const tokensIn = Math.ceil((req.context.length + req.instruction.length) / 3);
    const tokensOut = Math.ceil((response.reply.length + JSON.stringify(response.actions).length) / 3);
    const coins = Math.max(1, Math.ceil((tokensIn + tokensOut) / 400));
    const ms = Math.round(performance.now() - t0);
    const u = this.ledger.services[req.role];
    u.tokensIn += tokensIn; u.tokensOut += tokensOut;
    if (!this.charge(req.role, coins, ms)) {
      return {
        reply: ['Лимит ИИ-расходов исчерпан — выполняется последний допустимый план обычным игровым ИИ.',
          'AI spending limit reached — the last valid plan keeps running under game AI.',
          'Limite spesa IA raggiunto: continua l’ultimo piano valido con l’IA di gioco.'][li],
        actions: [],
      };
    }
    return response;
  }
}

/** Network client placeholder — intentionally not used in the isolated build. */
export class NetworkLLM implements LLMClient {
  readonly ledger = newLedger();
  charge(): boolean { return false; }
  async request(): Promise<AgentResponse> {
    throw new Error('Network LLM is disabled in the isolated environment; use MockLLM with fixed responses.');
  }
}
