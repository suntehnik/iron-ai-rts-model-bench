// GenAI agent layer: providers, JSON action protocol, budget accounting and the
// offline keyword interpreter. The engine only ever receives validated actions.
import { applyActions, describeState, allowedParts, allowedBuildings, ACTION_LIST } from './actions.js';

// Illustrative tariffs in coins (configurable): per 1k tokens and per second of audio.
export const TARIFFS = { llmIn: 0.02, llmOut: 0.06, asr: 0.01, tts: 0.02 };

export class AIBudget {
  constructor(opts = {}) {
    this.balance = opts.balance ?? 100;
    this.matchLimit = opts.matchLimit ?? 20;
    this.spent = 0;
    this.calls = 0;
    this.byService = { llm: { calls: 0, tokensIn: 0, tokensOut: 0, coins: 0, latencyMs: 0 }, asr: { calls: 0, seconds: 0, coins: 0, latencyMs: 0 }, tts: { calls: 0, seconds: 0, coins: 0, latencyMs: 0 } };
    this.exhaustedNotified = false;
    this.history = [];
  }
  get remaining() { return Math.max(0, this.matchLimit - this.spent); }
  get available() { return this.remaining > 0.0001 && this.balance > 0; }
  estimateTokens(text) { return Math.ceil((text || '').length / 4); }
  canCall() { return this.available; }
  record(entry) {
    // entry: {service:'llm'|'asr'|'tts', tokensIn, tokensOut, seconds, latencyMs, label}
    let coins = 0;
    const s = this.byService[entry.service];
    if (entry.service === 'llm') coins = ((entry.tokensIn || 0) / 1000) * TARIFFS.llmIn + ((entry.tokensOut || 0) / 1000) * TARIFFS.llmOut;
    else coins = (entry.seconds || 0) * TARIFFS[entry.service];
    coins = Math.round(coins * 10000) / 10000;
    const allowed = Math.min(coins, this.remaining);
    this.spent += allowed;
    this.balance = Math.max(0, this.balance - allowed);
    this.calls++;
    if (s) { s.calls++; s.coins += allowed; s.latencyMs += entry.latencyMs || 0; if (entry.tokensIn) s.tokensIn += entry.tokensIn; if (entry.tokensOut) s.tokensOut += entry.tokensOut; if (entry.seconds) s.seconds += entry.seconds; }
    this.history.push({ t: Date.now(), ...entry, coins: allowed });
    if (this.history.length > 200) this.history.shift();
    if (!this.available && !this.exhaustedNotified) this.exhaustedNotified = true;
    return coins;
  }
  snapshot() {
    return { balance: this.balance, spent: this.spent, limit: this.matchLimit, remaining: this.remaining, calls: this.calls, byService: this.byService, available: this.available };
  }
}

export const SYSTEM_PROMPTS = {
  production: `You are the production engineer of a robot army in an isometric RTS. The player gives short voice or text instructions. Convert them into allowed robot parts and production actions. You can only choose parts from the catalogue and actions from the list. The game engine computes all stats, validates mass, power, volume and stability and will propose compromises if a request is impossible. Never invent bonuses. When requirements conflict, choose a concrete compromise and explain it in one sentence. Answer with JSON only: {"say":"<one short sentence to the player>","actions":[...]}.`,
  tactics: `You are the commander of combat robots in an isometric RTS. The player gives short voice or text battle instructions. Convert them into a deterministic tactical configuration that the game engine executes: stance, preferred range, target priority, retreat threshold and squad size. You only know what your machines have spotted. Answer with JSON only: {"say":"<one short sentence>","actions":[...]}.`,
};

export function buildRequest(st, side, role, instruction, lang = 'en') {
  const parts = allowedParts(st, side);
  const lines = Object.entries(parts).map(([g, list]) => `${g}: ${list.join(' | ')}`);
  return {
    system: SYSTEM_PROMPTS[role],
    context: JSON.stringify(describeState(st, side, lang)),
    catalogue: role === 'production' ? `Parts (id:stats): ${lines.join('\n')}\nBuildings: ${allowedBuildings(st, side).join('; ')}` : '',
    actions: ACTION_LIST[role],
    instruction: instruction || '',
  };
}

export function estimateTokens(req) {
  const text = [req.system, req.context, req.catalogue, JSON.stringify(req.actions), req.instruction].join('\n');
  return Math.ceil(text.length / 4);
}

export function parseActions(text) {
  if (!text) return null;
  let t = String(text).trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; } }
  return null;
}

/** Provider with scripted responses (isolated tests, demos). */
export class FixedProvider {
  constructor(responses, opts = {}) {
    this.responses = responses || [];
    this.name = 'fixed';
    this.delayMs = opts.delayMs || 0;
    this.calls = 0;
  }
  async complete(req) {
    this.calls++;
    const t0 = Date.now();
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    for (const r of this.responses) {
      const m = r.match;
      const hit = typeof m === 'function' ? m(req) : m instanceof RegExp ? m.test(req.instruction || '') : typeof m === 'string' ? (req.instruction || '').includes(m) : true;
      if (hit) return { text: typeof r.text === 'function' ? r.text(req) : r.text, tokensIn: estimateTokens(req), tokensOut: 80, latencyMs: Date.now() - t0 };
    }
    throw new Error('FIXED_PROVIDER: no response for instruction');
  }
}

/** HTTP provider (OpenAI-compatible chat completions). Only used when configured in the UI. */
export class HttpProvider {
  constructor(url, opts = {}) {
    this.url = url; this.model = opts.model || 'local'; this.headers = opts.headers || {}; this.name = 'http'; this.maxTokens = opts.maxTokens || 220;
  }
  async complete(req) {
    const t0 = Date.now();
    const body = {
      model: this.model, temperature: 0.2, max_tokens: this.maxTokens,
      messages: [
        { role: 'system', content: `${req.system}\nAllowed actions: ${JSON.stringify(req.actions)}\n${req.catalogue}` },
        { role: 'user', content: `State: ${req.context}\nInstruction: ${req.instruction}` },
      ],
    };
    const res = await fetch(this.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...this.headers }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content || '';
    return { text, tokensIn: data.usage?.prompt_tokens ?? estimateTokens(req), tokensOut: data.usage?.completion_tokens ?? Math.ceil(text.length / 4), latencyMs: Date.now() - t0 };
  }
}

// ---------------------------------------------------------------------------
// Offline keyword interpreter (ru/en/it). Produces the same JSON action protocol.
// ---------------------------------------------------------------------------
const RE = {
  armor: /брон|armou?r|armatur/i,
  heavy: /тяжел|тяжёл|heavy|pesant/i,
  light: /лёгк|легк|light|legger/i,
  standard: /стандарт|standard/i,
  reactive: /реактив|reactive|reattiv/i,
  longRange: /дальнобой|дальн|long.?range|sniper|lungh.?gittata|a lunga/i,
  melee: /ближн|клинок|blade|melee|corpo a corpo|spada|coltell/i,
  mg: /пулем|machine ?gun|mitragli/i,
  cannon: /пушк|cannon|cannone/i,
  mortar: /мином|мортир|артиллер|mortar|artiglier|mortai/i,
  plasma: /плазм|plasma/i,
  rail: /рельс|railgun|rail gun/i,
  chassis: /шасси|chassis|telaio/i,
  tracks: /гусениц|tracks?|cingol/i,
  wheels: /кол[её]с|wheels?|ruote/i,
  faster: /быстр|скорост|faster|speed|fast|più veloce|veloc/i,
  costPct: /(?:не|not|no)\s+(?:больше|более|more than|oltre)\s*(?:чем\s*)?(?:на\s*)?(\d{1,3})\s*%|(\d{1,3})\s*%\s*(?:дорож|more expensive|più costoso)|quarter|четверт|un quarto/i,
  count: /(\d+)(?![\d%])(?:\D{0,40}?)(?:шт|робот|машин|unit|pezzi|robot|macchin|bots?)/i,
  attack: /наступ|атакуй|в атаку|attack|advance|attacc|avanz|all'attacco/i,
  defend: /оборон|защищай базу|defend|hold the base|difend/i,
  retreat: /отступ|retreat|ritirat|fall back/i,
  hold: /держать позицию|стоять|останов|hold position|stand|fermati|maintenance|mantieni la posizione/i,
  keepDistance: /дистанци|keep (?:at )?(?:distance|range)|держи дистанцию|a distanza|from afar|издалека/i,
  closeIn: /сблиз|вплотную|close in|close range|в ближний бой|ravvicin|da vicino/i,
  harass: /обход|фланг|raid|harass|обойти|attacк добытчиков|hit (?:their |the )?(?:workers|harvesters|mining|economy)|incursione/i,
  workersWord: /рабочих|добытчик|harvester|workers?|operai|lavoratori|minatori|estrazione/i,
  protect: /охраняй|protect|proteggi|защищай (?:добытчиков|рабочих|добычу)/i,
  focusBuildings: /штаб|здани|уничтожь базу|headquarters|base|buildings?|edifici|distruggi la base/i,
  turret: /турел|turret|torrett/i,
  dock: /\bдок|dock|bacino|ремонтн.*(?:док|станц)/i,
  radar: /радар|radar/i,
  outpost: /пункт|outpost|avamposto/i,
  lab: /лаборатор|\blab\b|laboratorio/i,
  artillery: /артиллерийск|artillery turret|artiglieria/i,
  power: /электростан|power ?plant|centrale|генератор|generator/i,
  factory: /завод|factory|fabbrica|second factory/i,
  worker: /добытчик|harvester|worker|operaio|рабоч(его|их)/i,
  forward: /передов|forward|avanzat/i,
  north: /север|north|nord/i,
  south: /юг|south|sud/i,
  crystals: /кристалл|crystal|cristall/i,
  number: /(\d+)/,
};

export class LocalInterpreter {
  constructor() { this.name = 'local'; this.calls = 0; }
  async complete(req) {
    this.calls++;
    const text = req.instruction || '';
    const actions = [];
    const role = req.role || 'production';
    if (role === 'production') {
      const site = RE.forward.test(text) ? 'forward' : RE.north.test(text) ? 'north' : RE.south.test(text) ? 'south' : 'base';
      for (const [re, building] of [[RE.turret, 'turret'], [RE.artillery, 'artillery'], [RE.dock, 'dock'], [RE.radar, 'radar'], [RE.outpost, 'outpost'], [RE.lab, 'lab'], [RE.power, 'power'], [RE.factory, 'factory']]) {
        if (re.test(text)) actions.push({ type: 'build', building, site });
      }
      if (RE.worker.test(text) && !RE.protect.test(text)) actions.push({ type: 'build_worker' });
      const changes = {};
      if (RE.armor.test(text)) {
        if (RE.heavy.test(text)) changes.armor = 'heavy';
        else if (RE.light.test(text)) changes.armor = 'light';
        else if (RE.reactive.test(text)) changes.armor = 'reactive';
        else if (RE.standard.test(text)) changes.armor = 'standard';
        else changes.armor = 'standard';
      }
      if (RE.melee.test(text)) changes.weapon = 'blade';
      else if (RE.rail.test(text)) changes.weapon = 'railgun';
      else if (RE.plasma.test(text)) changes.weapon = 'plasma';
      else if (RE.mortar.test(text)) changes.weapon = 'mortar';
      else if (RE.cannon.test(text)) changes.weapon = 'cannon';
      else if (RE.mg.test(text)) changes.weapon = 'mg';
      else if (RE.longRange.test(text)) changes.weapon = 'cannon';
      if (RE.chassis.test(text)) {
        if (RE.heavy.test(text)) changes.chassis = 'heavy';
        else if (RE.light.test(text)) changes.chassis = 'light';
        else changes.chassis = 'medium';
      }
      if (RE.tracks.test(text)) changes.drive = 'tracks';
      if (RE.wheels.test(text) || (RE.faster.test(text) && !RE.tracks.test(text))) changes.drive = 'wheels';
      const constraints = {};
      const pm = text.match(RE.costPct);
      if (pm) constraints.maxCostDelta = (Number(pm[1] || pm[2]) || 25) / 100;
      const hasDesign = Object.keys(changes).length > 0;
      if (hasDesign) actions.push({ type: 'design', changes, constraints });
      const cm = text.match(RE.count);
      const count = cm ? Math.max(1, Math.min(10, Number(cm[1]))) : 5;
      if (hasDesign || /парти|batch|выпуст|release|produce|лот|produrre/i.test(text)) actions.push({ type: 'build_design', count });
      const km = text.match(RE.crystals) && text.match(RE.number);
      if (RE.crystals.test(text) && km) actions.push({ type: 'set_crystal_reserve', value: Number(km[1]) });
    } else {
      const t = {};
      if (RE.retreat.test(text)) actions.push({ type: 'retreat_now' });
      if (RE.hold.test(text)) t.stance = 'hold';
      if (RE.attack.test(text)) t.stance = 'attack';
      if (RE.defend.test(text) || RE.protect.test(text)) { t.stance = 'defend'; t.priority = 'nearest'; }
      if (RE.harass.test(text) || (RE.workersWord.test(text) && !RE.protect.test(text))) { t.stance = 'harass'; t.priority = 'workers'; }
      if (RE.keepDistance.test(text) || (RE.longRange.test(text) && RE.attack.test(text))) t.range = 'long';
      if (RE.closeIn.test(text)) t.range = 'close';
      if (RE.focusBuildings.test(text)) t.priority = 'buildings';
      if (Object.keys(t).length) actions.push({ type: 'tactics', ...t });
    }
    return { text: JSON.stringify({ say: '', actions }), tokensIn: estimateTokens(req), tokensOut: 40, latencyMs: 1 };
  }
}

/**
 * Run one agent turn: build context, call the provider, validate and apply actions.
 * Returns { ok, say, results, error, usage, cost }.
 */
export async function runAgent(st, side, role, provider, budget, instruction, opts = {}) {
  const lang = opts.lang || 'en';
  const req = buildRequest(st, side, role, instruction, lang);
  req.role = role;
  if (budget && !budget.canCall()) {
    return { ok: false, error: 'BUDGET_EXHAUSTED', say: '', results: [], cost: 0 };
  }
  const t0 = Date.now();
  let res;
  try { res = await provider.complete(req); } catch (e) { return { ok: false, error: 'PROVIDER_ERROR', detail: String(e && e.message), say: '', results: [], cost: 0 }; }
  const latencyMs = Date.now() - t0;
  const tokensIn = res.tokensIn ?? estimateTokens(req);
  const tokensOut = res.tokensOut ?? Math.ceil((res.text || '').length / 4);
  const cost = budget ? budget.record({ service: 'llm', tokensIn, tokensOut, latencyMs, label: role }) : 0;
  const parsed = parseActions(res.text);
  if (!parsed || typeof parsed !== 'object') return { ok: false, error: 'BAD_JSON', say: '', results: [], cost, latencyMs, raw: res.text };
  const results = applyActions(st, side, parsed.actions, { autoConfirm: !!opts.autoConfirm });
  return { ok: results.some((r) => r.ok) || results.length === 0, say: String(parsed.say || ''), results, cost, latencyMs, tokensIn, tokensOut };
}

/** Choose the agent role from an instruction (both roles may be tried when ambiguous). */
export function routeInstruction(text) {
  const t = String(text || '');
  const tactical = /наступ|атак|оборон|отступ|держи|дистанци|обход|фланг|охраняй|attack|defend|retreat|hold|distance|flank|harass|protect|attacc|difend|ritirat/i.test(t);
  const production = /брон|пушк|клинок|шасси|гусениц|кол[её]с|парти|постро|турел|док|радар|завод|добытчик|дизайн|конструкци|armor|cannon|chassis|batch|build|factory|turret|armatura|costruire/i.test(t);
  if (tactical && !production) return 'tactics';
  if (production && !tactical) return 'production';
  return 'both';
}
