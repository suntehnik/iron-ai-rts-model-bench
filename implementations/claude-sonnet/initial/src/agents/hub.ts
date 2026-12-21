import type { World, Team, Lang, AgentAction } from '../sim/types.ts';
import { AI_MIN_INTERVAL } from '../sim/data.ts';
import { sanitizeAction } from '../sim/actions.ts';
import type { LlmProvider, LlmResponse } from './providers.ts';
import { Ledger, RateLimiter } from './ledger.ts';
import { engineerSystem, commanderSystem, engineerState, commanderState } from './prompts.ts';

export type AgentName = 'engineer' | 'commander';
export interface AgentReply {
  agent: AgentName; say: string; actions: AgentAction[]; raw: string;
  error?: 'parse' | 'network' | 'limit' | 'rate' | 'budget';
  detail?: string; waitSec?: number; ms: number; provider?: string; rejected: number;
}

const ENG_RE = /брон|пушк|оруж|шасси|привод|скорост|стоим|цен[аыу]|дорог|дешев|партия|партию|завод|собер|проект|робот|модул|радиатор|охлажд|реактор|турел|док|ремонт|радар|лаборатор|электростанц|добытч|кристалл|построй|стро[йи]|арми|armor|armour|weapon|cannon|gun|chassis|drive|speed|cost|cheap|batch|factory|build|design|module|cooler|radar|turret|dock|depot|plant|harvest|crystal|swarm|flamethrower|mortar|railgun|plasma|corazz|arma|cannone|telaio|motore|veloc|costo|lotto|fabbrica|costru|progett|modulo|torrett|raccogl|cristall|sciame|lanciafiamme|mortaio/i;
const CMD_RE = /наступ|атак|отступ|держ|оборон|защищ|линию|строй|колонн|фланг|рейд|цел[иь]|фокус|дистанц|рассред|прикры|гряд|сброс|план|advance|attack|retreat|hold|defend|guard|formation|flank|raid|focus|target|spread|column|line|plan|avanz|attacc|ritira|tieni|difend|formazione|fianco|incursione|bersagl|sparpagl|piano/i;

export function routeAgents(text: string): AgentName[] {
  const e = ENG_RE.test(text), c = CMD_RE.test(text);
  if (e && !c) return ['engineer'];
  if (c && !e) return ['commander'];
  return ['engineer', 'commander'];
}

export function extractJson(text: string): any | null {
  let s = text.trim();
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

export function parseReply(text: string): { say: string; actions: AgentAction[]; rejected: number } | null {
  const j = extractJson(text);
  if (!j || typeof j !== 'object') return null;
  const say = typeof j.say === 'string' ? j.say : '';
  const arr: unknown[] = Array.isArray(j.actions) ? j.actions : [];
  const actions: AgentAction[] = [];
  let rejected = 0;
  for (const r of arr) { const a = sanitizeAction(r); if (a) actions.push(a); else rejected++; }
  return { say, actions, rejected };
}

let REQ = 0;

export class AgentHub {
  provider: LlmProvider;
  ledger: Ledger;
  limiter: RateLimiter;
  now: () => number;
  inflight = 0;
  constructor(provider: LlmProvider, ledger: Ledger, now: () => number, minInterval = AI_MIN_INTERVAL) {
    this.provider = provider; this.ledger = ledger; this.now = now; this.limiter = new RateLimiter(minInterval);
  }

  setProvider(p: LlmProvider): void { this.provider = p; }

  async ask(w: World, team: Team, agent: AgentName, lang: Lang, line: string, kind: 'INSTRUCTION' | 'EVENT' = 'INSTRUCTION'): Promise<AgentReply> {
    const t0 = this.now();
    const key = `${team}:${agent}`;
    if (this.ledger.exhausted || !this.ledger.canSpend(0.03)) return { agent, say: '', actions: [], raw: '', error: 'limit', ms: 0, rejected: 0 };
    const wait = this.limiter.waitSec(key, t0);
    if (wait > 0) return { agent, say: '', actions: [], raw: '', error: 'rate', waitSec: Math.ceil(wait), ms: 0, rejected: 0 };
    this.limiter.mark(key, t0);
    const system = agent === 'engineer' ? engineerSystem(w, team, lang) : commanderSystem(w, team, lang);
    const user = (agent === 'engineer' ? engineerState(w, team, lang) : commanderState(w, team, lang)) + `\n${kind}: ${line}`;
    const requestId = `${team}-${agent}-${++REQ}-${Math.round(t0 * 1000)}`;
    let res: LlmResponse;
    try {
      res = await this.provider.complete({ agent, lang, system, user, requestId, maxTokens: 400 });
    } catch (e) {
      this.ledger.recordFailure(agent);
      return { agent, say: '', actions: [], raw: '', error: 'network', detail: String((e as Error).message ?? e), ms: Math.round((this.now() - t0) * 1000), rejected: 0 };
    }
    this.ledger.record(requestId, agent, { inputTokens: res.inputTokens, outputTokens: res.outputTokens, latencyMs: res.latencyMs });
    const p = parseReply(res.text);
    if (!p) return { agent, say: '', actions: [], raw: res.text, error: 'parse', ms: res.latencyMs, provider: res.provider, rejected: 0 };
    return { agent, say: p.say, actions: p.actions, raw: res.text, ms: res.latencyMs, provider: res.provider, rejected: p.rejected };
  }

  /** Player instruction (voice or text): route to the agents that care. */
  async instruct(w: World, team: Team, lang: Lang, text: string): Promise<AgentReply[]> {
    const agents = routeAgents(text);
    return Promise.all(agents.map(a => this.ask(w, team, a, lang, text)));
  }
}
