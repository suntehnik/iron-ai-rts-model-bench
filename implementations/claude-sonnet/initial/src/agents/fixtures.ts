// Fixture intents: canned, network-free replies of the two agents in the protocol of docs/agent-protocol.md.
//
// Matching (see matchIntent): the last line of `req.user` (`INSTRUCTION: ...` or `EVENT: ...`) is normalised
// (lowercase, diacritics/ё stripped, punctuation -> spaces, '%' -> ' pct '). Every intent has, per language, a list of
// KEY GROUPS. A group is `a|b|c` (alternatives, counts as ONE hit). Alternative syntax:
//   word      token starts with `word`           =word   token equals `word`
//   ~sub      substring anywhere                 \d      any numeric token
//   a b       multi-word phrase (word-start match)
// An intent matches when hits >= `min` (default 2); the best score (hits + bias) wins, earlier intents win ties.
// Key groups deliberately include a few ASR-noise spellings (vosk-small-ru hears "броню" as "объёме"/"боги").
// Unknown instruction -> {"say":"<ask for clarification>","actions":[]}. Unknown EVENT -> {"say":"","actions":[]}.
//
// INTENT TABLE (id: what it does)                         agent
//  eng.front_armor_longcannon  brief example: heavy front armour + longcannon, cost limit 25%   engineer
//  eng.front_armor / eng.more_armor / eng.armor_vs_speed ("Больше брони, меньше скорости")       engineer
//  eng.fast_raiders / eng.cheap_swarm / eng.flamer_swarm / eng.contradictory (compromise)      engineer
//  eng.firepower / eng.long_gun / eng.anti_armor / eng.railgun / eng.artillery                 engineer
//  eng.cooler / eng.radar_module / eng.repair_module                                           engineer
//  eng.build_{turret,dock,radar,depot,power,lab,factory,fabricator} (+ site north/south/forward/base)   engineer
//  eng.harvesters / eng.crystal_reserve / eng.auto_on / eng.auto_off / eng.batch / eng.cancel  engineer
//  cmd.advance / cmd.hold / cmd.defend / cmd.retreat / cmd.retreat_hp (30%) / cmd.long_range   commander
//  cmd.raid_harvesters / cmd.guard_harvesters / cmd.focus_{weakest,heavy,ranged,buildings}     commander
//  cmd.formation_{spread,line,column} / cmd.clear                                              commander
import type { Lang } from '../sim/types.ts';

export type FixtureAgent = 'engineer' | 'commander';
export type Site = 'north' | 'south' | 'forward' | 'base';
export interface FixtureCtx { n: number | null; pct: number | null; site: Site | null; norm: string }
export type FixtureAction = Record<string, unknown>;
type L3<T> = Record<Lang, T>;

export interface FixtureIntent {
  id: string;
  agent: FixtureAgent;
  min?: number;
  bias?: number;
  keys: L3<string[]>;
  say: L3<string>; // may contain {n} {site} {pct}
  actions: FixtureAction[] | ((ctx: FixtureCtx) => FixtureAction[]);
  examples: L3<string[]>;
}

export interface FixtureMatch { intent: FixtureIntent; hits: number; lang: Lang; ctx: FixtureCtx }

const LANGS: Lang[] = ['ru', 'en', 'it'];

// ---------------------------------------------------------------- normalisation & matching
export function normalise(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/%/g, ' pct ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

/** Last `INSTRUCTION:` / `EVENT:` line of the user message. */
export function extractInstruction(user: string): { kind: 'INSTRUCTION' | 'EVENT'; text: string } | null {
  const lines = user.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^\s*(INSTRUCTION|EVENT)\s*:\s*(.*)$/.exec(lines[i]);
    if (m) return { kind: m[1] as 'INSTRUCTION' | 'EVENT', text: m[2].trim() };
  }
  return null;
}

function altHit(alt: string, norm: string, tokens: string[]): boolean {
  if (alt === '\\d') return tokens.some((t) => /^\d+$/.test(t));
  if (alt.startsWith('=')) return tokens.includes(alt.slice(1));
  if (alt.startsWith('~')) return norm.includes(alt.slice(1));
  if (alt.includes(' ')) return (' ' + norm).includes(' ' + alt);
  return tokens.some((t) => t.startsWith(alt));
}

const normKeyCache = new Map<string, string>();
function nk(alt: string): string {
  if (alt === '\\d') return alt;
  let r = normKeyCache.get(alt);
  if (r === undefined) {
    const pre = alt[0] === '=' || alt[0] === '~' ? alt[0] : '';
    r = pre + normalise(pre ? alt.slice(1) : alt);
    normKeyCache.set(alt, r);
  }
  return r;
}

export function countHits(groups: string[], norm: string): number {
  const tokens = norm.split(' ');
  let hits = 0;
  for (const g of groups) if (g.split('|').some((a) => altHit(nk(a), norm, tokens))) hits++;
  return hits;
}

const NUM_WORDS: Record<string, number> = {
  один: 1, одну: 1, одного: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10,
};

export function extractNumber(norm: string): number | null {
  for (const t of norm.split(' ')) {
    if (/^\d+$/.test(t)) return parseInt(t, 10);
    if (NUM_WORDS[t] !== undefined) return NUM_WORDS[t];
  }
  return null;
}

function extractPct(norm: string): number | null {
  const m = /(\d+) pct/.exec(norm) || /(\d+) (?:процент|percent|per cento|percento)/.exec(norm);
  if (m) return parseInt(m[1], 10);
  if (/четверт|quarter|quarto/.test(norm)) return 25;
  if (/половин|\bhalf\b|\bmeta\b/.test(norm)) return 50;
  return null;
}

const SITE_KEYS: Record<Site, string> = {
  north: 'север|north|nord',
  south: 'юг|южн|south|sud',
  forward: 'вперед|передов|фронт|forward|front|advanced|avanti|avanzat',
  base: 'баз|штаб|дома|base|home|basi',
};
function extractSite(norm: string): Site | null {
  const tokens = norm.split(' ');
  for (const s of ['north', 'south', 'forward', 'base'] as Site[]) if (SITE_KEYS[s].split('|').some((a) => altHit(normalise(a), norm, tokens))) return s;
  return null;
}

export function buildCtx(norm: string): FixtureCtx {
  return { n: extractNumber(norm), pct: extractPct(norm), site: extractSite(norm), norm };
}

/** Best matching intent for an agent; tries `lang` first, then the other languages. */
export function matchIntent(agent: FixtureAgent, lang: Lang, text: string): FixtureMatch | null {
  const norm = normalise(text);
  if (!norm) return null;
  const ctx = buildCtx(norm);
  for (const l of [lang, ...LANGS.filter((x) => x !== lang)]) {
    let best: FixtureMatch | null = null; let bestScore = -1;
    for (const intent of FIXTURE_INTENTS) {
      if (intent.agent !== agent) continue;
      const hits = countHits(intent.keys[l], norm);
      if (hits < (intent.min ?? 2)) continue;
      const score = hits + (intent.bias ?? 0);
      if (score > bestScore) { best = { intent, hits, lang: l, ctx }; bestScore = score; }
    }
    if (best) return best;
  }
  return null;
}

const SITE_LABEL: Record<Site, L3<string>> = {
  north: { ru: 'на севере', en: 'in the north', it: 'a nord' },
  south: { ru: 'на юге', en: 'in the south', it: 'a sud' },
  forward: { ru: 'на передовой', en: 'at the front', it: 'in prima linea' },
  base: { ru: 'на базе', en: 'at the base', it: 'alla base' },
};

function render(intent: FixtureIntent, m: FixtureMatch): string {
  const c = m.ctx;
  return intent.say[m.lang]
    .replace('{n}', String(c.n ?? ''))
    .replace('{pct}', String(c.pct ?? 25))
    .replace('{site}', c.site ? ' ' + SITE_LABEL[c.site][m.lang] : '');
}

const CLARIFY: Record<FixtureAgent, L3<string>> = {
  engineer: {
    ru: 'Не совсем понял. Уточните, что изменить: броню, оружие, скорость, стоимость партии или построить здание?',
    en: "I didn't quite get that. Tell me what to change: armour, weapon, speed, batch cost, or a building to construct?",
    it: 'Non ho capito bene. Dimmi cosa cambiare: corazza, arma, velocità, costo del lotto o un edificio da costruire?',
  },
  commander: {
    ru: 'Не совсем понял. Уточните приказ: наступать, держать позицию, обороняться, отступать или выбрать цель?',
    en: "I didn't quite get that. Give me an order: advance, hold, defend, retreat, or pick a target?",
    it: 'Non ho capito bene. Dammi un ordine: avanzare, tenere la posizione, difendere, ritirarsi o scegliere un bersaglio?',
  },
};

interface EventRule { agent: FixtureAgent; re: RegExp; say: L3<string>; actions: FixtureAction[] }
const EVENT_RULES: EventRule[] = [
  { agent: 'commander', re: /base.*(attack|hit|siege)|(attack|siege).*base|hq_(hit|damag)/, actions: [{ type: 'plan.set', group: 'all', stance: 'defend' }],
    say: { ru: 'Базу атакуют, все силы на оборону.', en: 'The base is under attack: everyone defends.', it: 'La base è sotto attacco: tutti in difesa.' } },
  { agent: 'commander', re: /loss|outnumber|wiped/, actions: [{ type: 'plan.set', group: 'all', retreatHp: 0.4 }],
    say: { ru: 'Потери растут, поднимаю порог отступления до 40%.', en: 'Losses are mounting, raising the retreat threshold to 40%.', it: 'Le perdite aumentano: alzo la soglia di ritirata al 40%.' } },
  { agent: 'engineer', re: /enemy.*(armor|armour|heavy)|armou?red/, actions: [{ type: 'design.set', parts: { weapon: 'weapon_cannon' } }],
    say: { ru: 'Противник бронирован: следующие партии получат пушку покрупнее.', en: 'The enemy is armoured: the next batches get a bigger cannon.', it: "Il nemico è corazzato: i prossimi lotti avranno un cannone più grosso." } },
];

/** Complete protocol reply (JSON text) for a request. Pure and deterministic. */
export function fixtureReply(agent: FixtureAgent, lang: Lang, user: string): { text: string; intentId: string | null } {
  const ins = extractInstruction(user);
  if (ins && ins.kind === 'EVENT') {
    const code = ins.text.toLowerCase();
    const rule = EVENT_RULES.find((r) => r.agent === agent && r.re.test(code));
    return { text: JSON.stringify({ say: rule ? rule.say[lang] : '', actions: rule ? rule.actions : [] }), intentId: rule ? 'event' : null };
  }
  const m = ins ? matchIntent(agent, lang, ins.text) : null;
  if (!m) return { text: JSON.stringify({ say: CLARIFY[agent][lang], actions: [] }), intentId: null };
  const actions = typeof m.intent.actions === 'function' ? m.intent.actions(m.ctx) : m.intent.actions;
  return { text: JSON.stringify({ say: render(m.intent, m), actions }), intentId: m.intent.id };
}

// ---------------------------------------------------------------- the intent table
const set = (parts: Record<string, string>, template?: string): FixtureAction => ({ type: 'design.set', ...(template ? { template } : {}), parts });
const plan = (o: Record<string, unknown>): FixtureAction => ({ type: 'plan.set', ...o });
const BUILD_VERBS: L3<string> = {
  ru: 'постро|строй|возвед|воздвиг|созда|постав|установ|сделай|нужн|хочу',
  en: 'build|construct|place|erect|set up|add|need|want',
  it: 'costru|piazza|erig|aggiung|serve|metti|voglio',
};
function buildIntent(b: string, nouns: L3<string>, say: L3<string>, examples: L3<string[]>, bias = 0): FixtureIntent {
  return {
    id: 'eng.build_' + b, agent: 'engineer', bias,
    keys: { ru: [BUILD_VERBS.ru, nouns.ru], en: [BUILD_VERBS.en, nouns.en], it: [BUILD_VERBS.it, nouns.it] },
    say, examples,
    actions: (c) => [{ type: 'build', building: b, ...(c.site ? { site: c.site } : {}) }],
  };
}

export const FIXTURE_INTENTS: FixtureIntent[] = [
  // ------------------------------------------------------------ engineer: design
  {
    id: 'eng.front_armor_longcannon', agent: 'engineer', min: 3, bias: 1,
    keys: {
      ru: ['перед|лоб', 'брон|боги|объем', 'пушк|дальноб|орудие|ствол'],
      en: ['front', 'armor|armour|plating', 'long|range|cannon|gun'],
      it: ['front|anterior', 'corazz|armatur', 'cannon|gittata|lung'],
    },
    say: {
      ru: 'Усилю лобовую броню и заменю оружие. Машина станет медленнее, стоимость вырастет в пределах лимита. Новая конфигурация пойдёт в следующую партию.',
      en: 'I will reinforce the front armour and swap the weapon. The robot gets slower and costs more, within the limit. The new design goes into the next batch.',
      it: 'Rinforzo la corazza frontale e cambio l\'arma. Il robot sarà più lento e costerà di più, entro il limite. Il nuovo progetto andrà nel prossimo lotto.',
    },
    actions: (c) => [set({ armorFront: 'armor_heavy', weapon: 'weapon_longcannon' }), { type: 'design.cost_limit', maxIncreasePct: c.pct ?? 25 }],
    examples: {
      ru: ['Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть',
        'после перед объёме постав т о боги пушкин', 'Сделай лобовую броню толще и поставь длинную пушку'],
      en: ['Reinforce the front armor and install a long-range cannon. Speed can be sacrificed but do not raise the cost by more than a quarter',
        'Thicker front armour and a long gun please'],
      it: ['Rinforza la corazza frontale e monta un cannone a lunga gittata, senza aumentare il costo di più di un quarto',
        'Più armatura frontale e un cannone lungo'],
    },
  },
  {
    id: 'eng.front_armor', agent: 'engineer',
    keys: { ru: ['перед|лоб', 'брон|боги|объем'], en: ['front', 'armor|armour|plating'], it: ['front|anterior', 'corazz|armatur'] },
    say: {
      ru: 'Усилю лобовую броню. Машина станет тяжелее и дороже. Изменение пойдёт в следующую партию.',
      en: 'Strengthening the front armour. The robot gets heavier and pricier. It applies from the next batch.',
      it: 'Rinforzo la corazza frontale. Il robot sarà più pesante e costoso. Vale dal prossimo lotto.',
    },
    actions: [set({ armorFront: 'armor_heavy' })],
    examples: { ru: ['Усиль переднюю броню', 'Нужна более толстая лобовая броня'], en: ['Strengthen the front armor', 'Give them thicker frontal plating'], it: ['Rinforza la corazza frontale', 'Serve più armatura anteriore'] },
  },
  {
    id: 'eng.armor_vs_speed', agent: 'engineer', bias: 1,
    keys: { ru: ['брон|боги|объем', 'скорост|медлен|быстр|тихоход'], en: ['armor|armour|plating', 'speed|slow|fast|quick'], it: ['corazz|armatur', 'velocit|lent|vel|rapid'] },
    say: {
      ru: 'Принято: больше брони ценой скорости. Беру средний корпус с тяжёлой бронёй и штатным приводом. Пойдёт в следующую партию.',
      en: 'Understood: more armour at the cost of speed. A medium chassis with heavy armour and the standard drive. Goes into the next batch.',
      it: 'Ricevuto: più corazza a scapito della velocità. Telaio medio con corazza pesante e motore standard. Nel prossimo lotto.',
    },
    actions: (c) => /меньше брон|less armo|meno (armatur|corazz)|больше скорост|more speed|piu veloc/.test(c.norm)
      ? [set({ chassis: 'chassis_light', drive: 'drive_turbo', power: 'power_battery', armorFront: 'armor_light', armorBody: 'armor_none', weapon: 'weapon_autocannon' })]
      : [set({ chassis: 'chassis_medium', drive: 'drive_electric', power: 'power_battery', armorFront: 'armor_heavy', armorBody: 'armor_composite', weapon: 'weapon_cannon' })],
    examples: { ru: ['Больше брони, меньше скорости', 'Нужна броня потолще, пусть будут помедленнее'], en: ['More armor, less speed', 'Armour matters more than speed, slow is fine'], it: ['Più corazza, meno velocità', 'Meglio corazza che velocità'] },
  },
  {
    id: 'eng.more_armor', agent: 'engineer',
    keys: { ru: ['брон|боги|объем', 'больше|усил|толще|толст|крепч|прочн|добав|увелич'], en: ['armor|armour|plating', 'more|stronger|thicker|add|increase|reinforce|tougher'], it: ['corazz|armatur', 'piu|rinforz|spess|aggiung|aument|robust'] },
    say: {
      ru: 'Добавлю брони: лоб тяжёлая, корпус композитная. Стоимость вырастет. Пойдёт в следующую партию.',
      en: 'Adding armour: heavy front, composite body. Cost goes up. Applies to the next batch.',
      it: 'Aggiungo corazza: fronte pesante, corpo composito. Il costo sale. Vale dal prossimo lotto.',
    },
    actions: [set({ chassis: 'chassis_medium', armorFront: 'armor_heavy', armorBody: 'armor_composite' })],
    examples: { ru: ['Добавь побольше брони', 'Нужно усилить броню'], en: ['Add more armor', 'Make the armour stronger'], it: ['Aggiungi più corazza', 'Rinforza l\'armatura'] },
  },
  {
    id: 'eng.fast_raiders', agent: 'engineer',
    keys: { ru: ['быстр|скорост|шустр|рейдер|налет|мобильн', 'легк|облегч|лёгк|рейдер|налет|робот|машин'], en: ['fast|quick|speed|raider|mobile|agile', 'light|lighter|raider|robot|unit'], it: ['veloc|rapid|raider|mobil|agil', 'legger|leggero|raider|robot|unit'] },
    say: {
      ru: 'Делаю быстрых лёгких рейдеров: лёгкий корпус, турбопривод, минимум брони. Хрупкие, но быстрые. В следующую партию.',
      en: 'Building fast, light raiders: light chassis, turbo drive, minimal armour. Fragile but quick. In the next batch.',
      it: 'Preparo incursori veloci e leggeri: telaio leggero, motore turbo, poca corazza. Fragili ma rapidi. Nel prossimo lotto.',
    },
    actions: [set({ chassis: 'chassis_light', drive: 'drive_turbo', power: 'power_battery', armorFront: 'armor_light', armorBody: 'armor_none', weapon: 'weapon_autocannon' })],
    examples: { ru: ['Хочу быстрых и лёгких рейдеров', 'Сделай роботов быстрее и легче'], en: ['I want faster, lighter raiders', 'Make the robots faster and lighter'], it: ['Voglio incursori più veloci e leggeri', 'Robot più rapidi e leggeri'] },
  },
  {
    id: 'eng.cheap_swarm', agent: 'engineer',
    keys: { ru: ['дешев|недорог|бюджет|эконом', 'рой|масс|толп|много|лёгк|легк|мелк'], en: ['cheap|cheaper|budget|inexpensive', 'swarm|mass|many|horde|light|small'], it: ['econom|poco costos|meno costos|a buon prezzo', 'sciame|massa|molti|legger|piccol'] },
    say: {
      ru: 'Перехожу на дешёвый рой лёгких роботов: простой корпус без брони, автопушка, больше лёгких в миксе. Со следующей партии.',
      en: 'Switching to a cheap swarm of light robots: bare chassis, autocannon, more light units in the mix. From the next batch.',
      it: 'Passo a uno sciame economico di robot leggeri: telaio nudo, autocannone, più unità leggere nel mix. Dal prossimo lotto.',
    },
    actions: [set({ chassis: 'chassis_light', drive: 'drive_electric', power: 'power_battery', armorFront: 'armor_none', armorBody: 'armor_none', weapon: 'weapon_autocannon' }, 't1'),
      { type: 'design.cost_limit', maxIncreasePct: 0 }, { type: 'template.mix', weights: { t1: 4, t2: 1 } }],
    examples: { ru: ['Сделай дешёвый рой лёгких роботов', 'Нужно много дешёвых мелких роботов'], en: ['Build a cheaper mass swarm of light robots', 'Cheap and many please'], it: ['Uno sciame economico di robot leggeri', 'Molti robot piccoli ed economici'] },
  },
  {
    id: 'eng.firepower', agent: 'engineer',
    keys: { ru: ['огнев|мощн|урон|пушк|автопушк|стрельб|вооруж|пушек|убойн', 'больше|усил|сильн|мощн|добав|увелич|поднимай'], en: ['firepower|damage|cannon|autocannon|gun|weapon|punch', 'more|stronger|increase|boost|bigger|add'], it: ['potenza di fuoco|fuoco|danno|cannon|autocannon|arma|armament', 'piu|forte|aument|potenzia|aggiung|maggior'] },
    say: {
      ru: 'Усилю огневую мощь: средний корпус с пушкой калибром побольше. Дороже и тяжелее. В следующую партию.',
      en: 'Boosting firepower: a medium chassis with a bigger cannon. Heavier and pricier. In the next batch.',
      it: 'Aumento la potenza di fuoco: telaio medio con cannone più grosso. Più pesante e costoso. Nel prossimo lotto.',
    },
    actions: [set({ chassis: 'chassis_medium', weapon: 'weapon_cannon' })],
    examples: { ru: ['Нужно больше огневой мощи', 'Усили пушки'], en: ['We need more firepower', 'Give them a stronger cannon'], it: ['Serve più potenza di fuoco', 'Potenzia i cannoni'] },
  },
  {
    id: 'eng.long_gun', agent: 'engineer',
    keys: { ru: ['дальноб|длинн|дальн', 'пушк|орудие|ствол|оружие'], en: ['long|range|ranged|distance', 'cannon|gun|weapon|barrel'], it: ['lunga gittata|lung|gittata|distanza', 'cannon|arma|bocca'] },
    say: {
      ru: 'Ставлю дальнобойную пушку на тяжёлый корпус: бьёт далеко, но стреляет только стоя. В следующую партию.',
      en: 'Fitting a long-range cannon on a heavy chassis: hits far but fires only when stationary. Next batch.',
      it: 'Monto un cannone a lunga gittata su telaio pesante: colpisce lontano ma spara solo da fermo. Nel prossimo lotto.',
    },
    actions: [set({ chassis: 'chassis_heavy', weapon: 'weapon_longcannon' })],
    examples: { ru: ['Поставь дальнобойную пушку', 'Нужно орудие подлиннее'], en: ['Install a long-range cannon', 'Give them a long gun'], it: ['Monta un cannone a lunga gittata', 'Serve un cannone lungo'] },
  },
  {
    id: 'eng.anti_armor', agent: 'engineer',
    keys: { ru: ['плазм|бронебой|пробив|противотанк|против брон', 'оруж|пушк|пробив|добав|поставь|нужн|робот|машин|брон'], en: ['plasma|armor piercing|armour piercing|anti armor|anti armour|piercing|penetrat', 'weapon|gun|add|need|robot|armor|armour'], it: ['plasma|perforant|anticorazz|antiarmatur|penetra', 'arma|cannon|aggiung|serve|robot|corazz'] },
    say: {
      ru: 'Против брони ставлю плазму на средний корпус с реактором. Дорого, требует лабораторию. В следующую партию.',
      en: 'Against armour I fit plasma on a medium chassis with a reactor. Costly, needs the lab. Next batch.',
      it: 'Contro la corazza monto il plasma su telaio medio con reattore. Costoso, richiede il laboratorio. Nel prossimo lotto.',
    },
    actions: [set({ chassis: 'chassis_medium', power: 'power_reactor', weapon: 'weapon_plasma' })],
    examples: { ru: ['Нужно оружие против брони, плазма', 'Добавь бронебойную плазму'], en: ['We need anti-armor weapons, plasma', 'Add armor piercing plasma'], it: ['Servono armi anticorazza, plasma', 'Aggiungi plasma perforante'] },
  },
  {
    id: 'eng.railgun', agent: 'engineer', bias: 1,
    keys: { ru: ['рельс|рэйлган|рейлган|гаусс', 'пушк|оруж|поставь|добав|нужн|робот'], en: ['rail|railgun|coilgun', 'gun|weapon|add|need|robot|install'], it: ['rotaia|railgun|rail', 'cannon|arma|aggiung|serve|robot|monta'] },
    say: {
      ru: 'Ставлю рельсотрон на тяжёлый корпус с реактором: огромный урон, медленная перезарядка. Требует лабораторию.',
      en: 'Fitting a railgun on a heavy chassis with a reactor: huge damage, slow reload. Needs the lab.',
      it: 'Monto un railgun su telaio pesante con reattore: danno enorme, ricarica lenta. Richiede il laboratorio.',
    },
    actions: [set({ chassis: 'chassis_heavy', power: 'power_reactor', weapon: 'weapon_railgun' })],
    examples: { ru: ['Поставь рельсотрон', 'Нужна рельсовая пушка'], en: ['Install a railgun', 'We need a rail gun'], it: ['Monta un railgun', 'Serve un cannone a rotaia'] },
  },
  {
    id: 'eng.artillery', agent: 'engineer',
    keys: { ru: ['артиллер|миномет|мортир|навесн|гаубиц', 'поддержк|добав|нужн|поставь|робот|машин|огонь|обстрел'], en: ['artillery|mortar|howitzer|indirect', 'support|add|need|install|robot|fire|shell'], it: ['artiglieria|mortaio|obice|indiretto', 'support|aggiung|serve|monta|robot|fuoco'] },
    say: {
      ru: 'Добавляю артиллерийскую поддержку: средний корпус с миномётом. Бьёт навесом по площади, вблизи беспомощен.',
      en: 'Adding artillery support: a medium chassis with a mortar. Area fire from afar, helpless up close.',
      it: 'Aggiungo supporto d\'artiglieria: telaio medio con mortaio. Fuoco ad area da lontano, indifeso da vicino.',
    },
    actions: [set({ chassis: 'chassis_medium', weapon: 'weapon_mortar' })],
    examples: { ru: ['Нужна артиллерийская поддержка', 'Добавь миномёты'], en: ['We need artillery support', 'Add some mortars'], it: ['Serve supporto di artiglieria', 'Aggiungi dei mortai'] },
  },
  {
    id: 'eng.cooler', agent: 'engineer',
    keys: { ru: ['охлажд|кулер|перегрев|перегрев|остыв|холод', 'добав|постав|модул|нужн|установ|робот|оруж|пушк'], en: ['cooler|cooling|overheat|heat|coolant', 'add|install|module|need|fix|robot|weapon|gun'], it: ['raffredd|surriscald|calore|dissipat', 'aggiung|monta|modulo|serve|robot|arma|cannon'] },
    say: {
      ru: 'Добавлю модуль охлаждения: оружие реже перегревается. Занимает слот модуля, чуть дороже. В следующую партию.',
      en: 'Adding a cooler module: weapons overheat less. Uses a module slot, slightly pricier. Next batch.',
      it: 'Aggiungo un modulo di raffreddamento: le armi si surriscaldano meno. Occupa uno slot, costa un po\' di più. Nel prossimo lotto.',
    },
    actions: [set({ module1: 'module_cooler' })],
    examples: { ru: ['Добавь охладитель, пушки перегреваются', 'Нужен модуль охлаждения'], en: ['Add a cooler, the guns overheat', 'Install a cooling module'], it: ['Aggiungi un raffreddatore, i cannoni si surriscaldano', 'Serve un modulo di raffreddamento'] },
  },
  {
    id: 'eng.radar_module', agent: 'engineer',
    keys: { ru: ['радар|сенсор|разведк', 'модул|на робот|на машин|добав|установ'], en: ['radar|sensor', 'module|on the robot|on robots|add|install|fit'], it: ['radar|sensor', 'modulo|sui robot|aggiung|monta|installa'] },
    say: {
      ru: 'Добавлю радарный модуль: дальше видят и целятся. Занимает слот модуля. В следующую партию.',
      en: 'Adding a radar module: they see and target farther. Uses a module slot. Next batch.',
      it: 'Aggiungo un modulo radar: vedono e mirano più lontano. Occupa uno slot. Nel prossimo lotto.',
    },
    actions: [set({ module1: 'module_radar' })],
    examples: { ru: ['Добавь радарный модуль на роботов', 'Установи радар на машины'], en: ['Add a radar module to the robots', 'Fit a radar module'], it: ['Aggiungi un modulo radar ai robot', 'Monta un modulo radar'] },
  },
  {
    id: 'eng.repair_module', agent: 'engineer',
    keys: { ru: ['ремонт|починк|лечени|регенер', 'модул|на робот|на машин'], en: ['repair|heal|regen', 'module|on the robot|on robots'], it: ['riparazion|ripar|cura|rigener', 'modulo|sui robot'] },
    say: {
      ru: 'Добавлю ремонтный модуль: роботы будут чиниться в бою. Дороже и занимает слот. В следующую партию.',
      en: 'Adding a repair module: robots mend themselves in battle. Pricier, uses a slot. Next batch.',
      it: 'Aggiungo un modulo di riparazione: i robot si riparano in battaglia. Più costoso, occupa uno slot. Nel prossimo lotto.',
    },
    actions: [set({ module1: 'module_repair' })],
    examples: { ru: ['Добавь ремонтный модуль на роботов', 'Нужен модуль починки'], en: ['Add a repair module to the robots', 'Install a repair module'], it: ['Aggiungi un modulo di riparazione ai robot', 'Serve un modulo riparazione'] },
  },
  {
    id: 'eng.flamer_swarm', agent: 'engineer',
    keys: { ru: ['огнемет|огнемёт|поджиг|огнен|пламя', 'рой|ближн|толп|масс|робот|машин|добав|нужн|построй'], en: ['flame|flamer|flamethrower|fire thrower|burn', 'swarm|melee|close|mass|robot|add|need|build'], it: ['lanciafiamme|fiamm|brucia', 'sciame|mischia|vicin|massa|robot|aggiung|serve'] },
    say: {
      ru: 'Огнемётный рой: лёгкие дешёвые роботы, горят вблизи. Хороши против пехоты, уязвимы для дальнего огня.',
      en: 'Flamethrower swarm: cheap light robots that burn up close. Great in melee, weak against ranged fire.',
      it: 'Sciame di lanciafiamme: robot leggeri ed economici che bruciano da vicino. Ottimi in mischia, deboli contro il fuoco a distanza.',
    },
    actions: [set({ chassis: 'chassis_light', drive: 'drive_electric', power: 'power_battery', armorFront: 'armor_none', armorBody: 'armor_none', weapon: 'weapon_flamer' }, 't1'), { type: 'template.mix', weights: { t1: 4, t2: 1 } }],
    examples: { ru: ['Сделай рой с огнемётами', 'Нужны огнемётные роботы для ближнего боя'], en: ['Make a flamethrower swarm', 'We need flamethrower robots for melee'], it: ['Fai uno sciame di lanciafiamme', 'Servono robot lanciafiamme per la mischia'] },
  },
  {
    id: 'eng.contradictory', agent: 'engineer', min: 3, bias: 2,
    keys: {
      ru: ['максим|самый|самая|самое|одновременно|сразу|идеальн', 'брон|боги', 'скорост|быстр', 'огнев|мощн|урон|пушк|дешев|недорог'],
      en: ['maxim|best|highest|simultaneous|all at once|ultimate|perfect', 'armor|armour', 'speed|fast', 'firepower|damage|gun|cheap|inexpensive'],
      it: ['massim|miglior|contemporane|tutto insieme|perfett', 'corazz|armatur', 'velocit|veloc|rapid', 'potenza|fuoco|danno|cannon|econom'],
    },
    say: {
      ru: 'Всё максимум сразу не влезет в массу и бюджет. Предлагаю компромисс: средний корпус, турбопривод, композитная броня, пушка, рост стоимости не выше 15%. Подходит?',
      en: "Maximum armour, speed and firepower at once won't fit the mass and budget. My compromise: medium chassis, turbo drive, composite armour, cannon, cost up at most 15%. OK?",
      it: 'Massima corazza, velocità e potenza insieme non stanno in massa e budget. Compromesso: telaio medio, motore turbo, corazza composita, cannone, costo +15% al massimo. Va bene?',
    },
    actions: [set({ chassis: 'chassis_medium', drive: 'drive_turbo', power: 'power_reactor', armorFront: 'armor_composite', armorBody: 'armor_light', weapon: 'weapon_cannon' }), { type: 'design.cost_limit', maxIncreasePct: 15 }],
    examples: {
      ru: ['Хочу максимум брони, максимум скорости и максимум огневой мощи, и чтобы всё было дешёвым', 'Самый быстрый, самый бронированный и самый мощный робот, но дешевый'],
      en: ['I want maximum armor, maximum speed and maximum firepower, and cheap too', 'The best armour, fastest speed and strongest gun all at once, and cheap'],
      it: ['Voglio massima corazza, massima velocità e massima potenza di fuoco, e a basso costo', 'Corazza, velocità e potenza di fuoco al massimo tutto insieme, ed economico'],
    },
  },
  // ------------------------------------------------------------ engineer: buildings
  buildIntent('turret', { ru: 'турел|башн|огневая точк', en: 'turret|tower|gun emplacement', it: 'torrett|torre' },
    { ru: 'Строю турель{site}. Нужен свободный строитель и металл.', en: 'Building a turret{site}. A free builder and metal are needed.', it: 'Costruisco una torretta{site}. Servono un costruttore libero e metallo.' },
    { ru: ['Построй турель на севере', 'Нужна оборонительная турель на передовой'], en: ['Build a turret in the south', 'I need a turret at the front'], it: ['Costruisci una torretta a nord', 'Serve una torretta in prima linea'] }),
  buildIntent('dock', { ru: 'док|ремонтн|мастерск|ремонт', en: 'dock|repair bay|repair station|repair|workshop', it: 'dock|riparazion|officina|ripar' },
    { ru: 'Строю ремонтный док{site}. Раненые роботы будут чиниться рядом.', en: 'Building a repair dock{site}. Wounded robots will mend nearby.', it: 'Costruisco un dock di riparazione{site}. I robot feriti verranno riparati lì.' },
    { ru: ['Построй ремонтный док на базе', 'Нужен ремонтный док впереди'], en: ['Build a repair dock at the base', 'I need a repair dock forward'], it: ['Costruisci un dock di riparazione alla base', 'Serve un dock di riparazione avanzato'] }),
  buildIntent('radar', { ru: 'радар', en: 'radar', it: 'radar' },
    { ru: 'Строю радар{site}: шире обзор, раньше видим врага.', en: 'Building a radar{site}: wider vision, we spot the enemy sooner.', it: 'Costruisco un radar{site}: visuale più ampia, vediamo il nemico prima.' },
    { ru: ['Построй радар', 'Нужен радар на юге'], en: ['Build a radar', 'We need a radar in the north'], it: ['Costruisci un radar', 'Serve un radar a sud'] }, 1),
  buildIntent('depot', { ru: 'склад|депо|пункт приема|приемн|хранилищ|пункт', en: 'depot|warehouse|storage|drop off|dropoff', it: 'deposit|magazzin|punto di raccolta' },
    { ru: 'Строю пункт приёма{site}: добытчикам ближе везти.', en: 'Building a depot{site}: harvesters have a shorter haul.', it: 'Costruisco un deposito{site}: i raccoglitori fanno meno strada.' },
    { ru: ['Построй передовой пункт приёма', 'Нужен склад на юге'], en: ['Build a forward depot', 'We need a depot in the north'], it: ['Costruisci un deposito avanzato', 'Serve un deposito a sud'] }),
  buildIntent('power', { ru: 'электростанц|генератор|энергостанц|станци|реактор|электричеств', en: 'power plant|powerplant|power station|generator|reactor|power building|power', it: 'central|generator|reattore|energia|elettric' },
    { ru: 'Строю электростанцию{site}: больше мощности для заводов и добычи.', en: 'Building a power plant{site}: more power for factories and mining.', it: 'Costruisco una centrale elettrica{site}: più energia per fabbriche ed estrazione.' },
    { ru: ['Построй электростанцию', 'Нужна ещё одна электростанция на базе'], en: ['Build a power plant', 'We need another power plant at the base'], it: ['Costruisci una centrale elettrica', 'Serve un\'altra centrale alla base'] }),
  buildIntent('lab', { ru: 'лаборатор|лаб', en: 'lab|laboratory|research', it: 'laborator|lab' },
    { ru: 'Строю лабораторию{site}: откроет детали 2-го уровня.', en: 'Building a lab{site}: it unlocks tier-2 parts.', it: 'Costruisco un laboratorio{site}: sblocca le parti di 2° livello.' },
    { ru: ['Построй лабораторию', 'Нужна лаборатория на базе'], en: ['Build a laboratory', 'We need a lab at the base'], it: ['Costruisci un laboratorio', 'Serve un laboratorio alla base'] }),
  buildIntent('factory', { ru: 'завод|цех|второй завод', en: 'factory|plant|assembly|production line', it: 'fabbrica|stabilimento|linea di produzione' },
    { ru: 'Строю второй завод{site}: роботы пойдут быстрее. Нужна энергия.', en: 'Building another factory{site}: robots come out faster. Needs power.', it: 'Costruisco un\'altra fabbrica{site}: i robot escono più in fretta. Serve energia.' },
    { ru: ['Построй ещё один завод', 'Нужен завод на базе'], en: ['Build another factory', 'We need a factory at the base'], it: ['Costruisci un\'altra fabbrica', 'Serve una fabbrica alla base'] }),
  buildIntent('fabricator', { ru: 'фабрикатор|компонент|фабрик', en: 'fabricator|component maker|component plant|components', it: 'fabbricatore|component' },
    { ru: 'Строю фабрикатор{site}: больше компонентов из металла.', en: 'Building a fabricator{site}: more components from metal.', it: 'Costruisco un fabbricatore{site}: più componenti dal metallo.' },
    { ru: ['Построй фабрикатор компонентов', 'Нужен фабрикатор на базе'], en: ['Build a fabricator', 'We need a component fabricator at the base'], it: ['Costruisci un fabbricatore di componenti', 'Serve un fabbricatore alla base'] }, 1),
  // ------------------------------------------------------------ engineer: economy & production
  {
    id: 'eng.harvesters', agent: 'engineer',
    keys: { ru: ['добытчик|сборщик|харвест|рабочи', 'больше|ещё|еще|добав|построй|нужн|увелич|выпусти'], en: ['harvester|miner|gatherer|worker', 'more|another|add|build|need|increase|produce'], it: ['raccoglitor|minator|harvester|lavorator', 'piu|altro|altri|aggiung|costru|serve|aument|produc'] },
    say: { ru: 'Увеличиваю число добытчиков до {n}: больше добычи, но их надо охранять.', en: 'Raising the harvester target to {n}: more income, but they need protecting.', it: 'Porto i raccoglitori a {n}: più reddito, ma vanno protetti.' },
    actions: (c) => [{ type: 'economy.harvesters', target: Math.min(12, Math.max(1, c.n ?? 6)) }],
    examples: { ru: ['Нужно больше добытчиков, доведи до 7', 'Построй ещё добытчиков'], en: ['Build more harvesters, up to 7', 'We need more miners'], it: ['Serve più raccoglitori, fino a 7', 'Aggiungi altri raccoglitori'] },
  },
  {
    id: 'eng.crystal_reserve', agent: 'engineer',
    keys: { ru: ['кристалл', 'резерв|запас|остав|придерж|сберег|копи'], en: ['crystal', 'reserve|keep|save|stock|hold back|stockpile'], it: ['cristall', 'riserva|tieni|risparmia|scorta|accumula'] },
    say: { ru: 'Держу резерв кристаллов {n}: тратить только сверх него.', en: 'Keeping a crystal reserve of {n}: I only spend what is above it.', it: 'Mantengo una riserva di {n} cristalli: spendo solo il surplus.' },
    actions: (c) => [{ type: 'economy.crystal_reserve', amount: Math.max(0, c.n ?? 20) }],
    examples: { ru: ['Оставь резерв 30 кристаллов', 'Придержи кристаллы про запас'], en: ['Keep a reserve of 30 crystals', 'Save the crystals in stock'], it: ['Tieni una riserva di 30 cristalli', 'Risparmia i cristalli di scorta'] },
  },
  {
    id: 'eng.auto_off', agent: 'engineer', bias: 1,
    keys: { ru: ['выключ|останов|отключ|прекрат|хватит|стоп', 'авто'], en: ['=off|disable|stop|halt|pause|cancel', 'auto'], it: ['disattiv|spegn|ferma|interromp|sospend', 'autom|auto'] },
    say: { ru: 'Автопроизводство выключено. Новые партии только по вашей команде.', en: 'Auto production is off. New batches only on your command.', it: 'Produzione automatica disattivata. Nuovi lotti solo al tuo comando.' },
    actions: [{ type: 'production.auto', enabled: false }],
    examples: { ru: ['Выключи автопроизводство', 'Останови авто выпуск'], en: ['Turn off auto production', 'Stop auto production'], it: ['Disattiva la produzione automatica', 'Ferma la produzione automatica'] },
  },
  {
    id: 'eng.auto_on', agent: 'engineer',
    keys: { ru: ['включ|запуст|активир|давай|начни|продолж', 'авто'], en: ['=on|enable|start|activate|resume', 'auto'], it: ['attiv|accend|avvia|inizia', 'autom|auto'] },
    say: { ru: 'Автопроизводство включено: партии по {n} будут выпускаться сами, пока хватает ресурсов.', en: 'Auto production is on: batches of {n} roll out on their own while resources last.', it: 'Produzione automatica attiva: lotti da {n} partono da soli finché ci sono risorse.' },
    actions: (c) => [{ type: 'production.auto', enabled: true, batchSize: Math.min(10, Math.max(1, c.n ?? 3)) }],
    examples: { ru: ['Включи автопроизводство', 'Запусти авто выпуск партиями по 4'], en: ['Turn on auto production', 'Enable auto production in batches of 4'], it: ['Attiva la produzione automatica', 'Avvia la produzione automatica a lotti di 4'] },
  },
  {
    id: 'eng.batch', agent: 'engineer',
    keys: { ru: ['выпуст|произвед|сделай|партию|партия|заказ|запусти', '\\d|робот|машин|штук|партию|партия'], en: ['produce|batch|make|build|order|queue|launch', '\\d|robot|unit|machine|piece|batch'], it: ['produc|lotto|fai|costru|ordin|lancia', '\\d|robot|unit|macchin|pezzi|lotto'] },
    say: { ru: 'Ставлю в очередь партию из {n} роботов по текущему проекту.', en: 'Queueing a batch of {n} robots with the current design.', it: 'Metto in coda un lotto di {n} robot con il progetto attuale.' },
    actions: (c) => [{ type: 'batch.queue', count: Math.min(10, Math.max(1, c.n ?? 5)) }],
    examples: { ru: ['Выпусти партию из 5 роботов', 'Сделай восемь машин'], en: ['Produce a batch of 5 robots', 'Queue 8 units'], it: ['Produci un lotto di 5 robot', 'Metti in coda 8 unità'] },
  },
  {
    id: 'eng.cancel', agent: 'engineer', min: 1,
    keys: { ru: ['отмен|отбой|сбрось очеред|очист'], en: ['cancel|abort|scrap|clear queue|never mind'], it: ['annull|cancell|abort|svuota'] },
    say: { ru: 'Отменяю очередь производства. Уточните, что запустить вместо неё.', en: 'Cancelling the production queue. Tell me what to launch instead.', it: 'Annullo la coda di produzione. Dimmi cosa avviare al suo posto.' },
    actions: [{ type: 'queue.cancel' }],
    examples: { ru: ['Отмени очередь', 'Отбой, отмена партии'], en: ['Cancel the queue', 'Abort that batch'], it: ['Annulla la coda', 'Cancella il lotto'] },
  },
  // ------------------------------------------------------------ commander
  {
    id: 'cmd.long_range', agent: 'commander', bias: 1,
    keys: { ru: ['дальнобойн|дальн|издалек|с дистанци|дистанц', 'атак|наступ|огонь|удар|бой|стрел'], en: ['long range|long-range|ranged|from afar|distance|stand off', 'attack|assault|advance|fire|strike|offensive'], it: ['lunga gittata|distanza|da lontano|a distanza', 'attacc|assalt|avanz|fuoco|offensiv'] },
    say: { ru: 'Дальнобойная атака: стрелки наступают и бьют с максимальной дистанции, тяжёлые идут вплотную прикрывать.', en: 'Long-range attack: ranged units advance and fire from max range while the heavies close in to screen.', it: 'Attacco a distanza: i tiratori avanzano e sparano alla massima gittata mentre i pesanti si avvicinano a coprire.' },
    actions: [plan({ group: 'ranged', stance: 'advance', range: 'max' }), plan({ group: 'heavy', stance: 'advance', range: 'close' })],
    examples: { ru: ['Дальнобойная атака', 'Атакуй с дистанции'], en: ['Long-range attack', 'Attack from a distance'], it: ['Attacco a distanza', 'Attacca da lontano'] },
  },
  {
    id: 'cmd.advance', agent: 'commander', min: 1,
    keys: { ru: ['наступ|в атаку|атакуй|вперед|в бой|штурм|продвигай|давите'], en: ['advance|attack|push|charge|assault|go forward|move out'], it: ['avanz|attacc|all assalto|assalt|vai avanti|in avanti|spingi'] },
    say: { ru: 'Наступаем: все группы идут вперёд и бьют ближайшие цели.', en: 'Advancing: all groups move forward and engage the nearest targets.', it: 'Avanziamo: tutti i gruppi vanno avanti e attaccano i bersagli più vicini.' },
    actions: [plan({ group: 'all', stance: 'advance', range: 'default', target: 'nearest' })],
    examples: { ru: ['Наступай!', 'Все в атаку, вперёд'], en: ['Advance!', 'Attack, push forward'], it: ['Avanzate!', 'All\'attacco, in avanti'] },
  },
  {
    id: 'cmd.hold', agent: 'commander', min: 1,
    keys: { ru: ['держи|держат|удерж|стой|стоять|не двигай|позици|оставайтесь'], en: ['hold|stay|stand|dont move|do not move|position|stand ground'], it: ['tieni|mantieni|resta|fermi|non muover|posizion'] },
    say: { ru: 'Держим позицию: стоим на месте и стреляем по тем, кто подойдёт.', en: 'Holding the line: staying put and firing at whoever comes close.', it: 'Teniamo la linea: restiamo fermi e spariamo a chi si avvicina.' },
    actions: [plan({ group: 'all', stance: 'hold' })],
    examples: { ru: ['Держи линию', 'Стой на позиции'], en: ['Hold the line', 'Hold your position'], it: ['Tieni la linea', 'Mantieni la posizione'] },
  },
  {
    id: 'cmd.defend', agent: 'commander', min: 1,
    keys: { ru: ['защищай|защит|оборон|обороняй|охраняй базу|прикрой базу|назад на базу'], en: ['defend|defense|defence|protect the base|guard the base|fall back to base'], it: ['difend|difesa|proteggi la base|guarda la base'] },
    say: { ru: 'Обороняемся: группы возвращаются к базе и прикрывают её.', en: 'Defending: groups pull back to the base and cover it.', it: 'Difendiamo: i gruppi tornano alla base e la coprono.' },
    actions: [plan({ group: 'all', stance: 'defend' })],
    examples: { ru: ['Защищай базу', 'Переходи к обороне'], en: ['Defend the base', 'Go on the defensive'], it: ['Difendi la base', 'Passa alla difesa'] },
  },
  {
    id: 'cmd.retreat_hp', agent: 'commander', min: 2, bias: 1,
    keys: { ru: ['отступ|отход|уходи|отвод|назад', 'ремонт|здоров|прочност|\\d|pct|процент|раненн|починк|жизн'], en: ['retreat|withdraw|fall back|pull back|back off', 'repair|health|hp|\\d|pct|percent|wounded|damaged'], it: ['ritir|ripieg|indietreg|arretra', 'riparaz|salute|hp|\\d|pct|percent|ferit|danneggiat'] },
    say: { ru: 'Раненые отступают на ремонт при {pct}% прочности и возвращаются в бой после починки.', en: 'Wounded units retreat for repairs at {pct}% health and rejoin after.', it: 'I feriti si ritirano per le riparazioni al {pct}% di salute e rientrano dopo.' },
    actions: (c) => [plan({ group: 'all', retreatHp: Math.min(0.6, Math.max(0, (c.pct ?? 30) / 100)) })],
    examples: { ru: ['Отступай на ремонт при тридцати процентах здоровья', 'Отходи на ремонт, когда останется 30%'], en: ['Retreat to repair at 30% health', 'Pull back for repairs when under 30 percent'], it: ['Ritirati per le riparazioni al 30% di salute', 'Ripiega a riparare quando hai il 30 per cento'] },
  },
  {
    id: 'cmd.retreat', agent: 'commander', min: 1,
    keys: { ru: ['отступ|отход|отвод|назад|бежим|уходи'], en: ['retreat|withdraw|fall back|pull back|run'], it: ['ritir|ripieg|indietreg|scappa|arretra'] },
    say: { ru: 'Отступаем: все группы отходят к базе на ремонт.', en: 'Retreating: all groups fall back to base for repairs.', it: 'Ritirata: tutti i gruppi tornano alla base per le riparazioni.' },
    actions: [plan({ group: 'all', stance: 'retreat' })],
    examples: { ru: ['Отступай!', 'Всем назад, отход'], en: ['Retreat!', 'Fall back everyone'], it: ['Ritirata!', 'Tutti indietro'] },
  },
  {
    id: 'cmd.raid_harvesters', agent: 'commander', bias: 1,
    keys: { ru: ['фланг|обход|рейд|налет|набег|диверси|вылазк|вырежи|убей|бей|атакуй', 'добытчик|харвест|сборщик|рабочи|экономик|ресурс'], en: ['flank|raid|harass|sneak|strike|hit|kill|attack', 'harvester|miner|worker|economy|resource|gatherer'], it: ['fianc|incursion|raid|molesta|colpisci|uccidi|attacca', 'raccoglitor|minator|lavorator|economia|risors'] },
    say: { ru: 'Лёгкие уходят в рейд на фланг: бьют добытчиков врага, в бой с армией не вступают.', en: 'Light units raid the flank, hunting enemy harvesters and avoiding the main army.', it: 'Le unità leggere fanno un raid sul fianco: cacciano i raccoglitori nemici evitando l\'esercito.' },
    actions: [plan({ group: 'light', stance: 'raid', target: 'harvesters' })],
    examples: { ru: ['Обойди с фланга и бей добытчиков', 'Рейд лёгкими по харвестерам врага'], en: ['Flank and raid the enemy harvesters', 'Send the light units to hit their miners'], it: ['Aggira sul fianco e colpisci i raccoglitori nemici', 'Raid con le unità leggere sui minatori'] },
  },
  {
    id: 'cmd.guard_harvesters', agent: 'commander',
    keys: { ru: ['охраняй|охран|защищай|защит|прикрой|прикрыв|сопровожд', 'добытчик|харвест|сборщик|рабочи'], en: ['guard|protect|escort|cover|defend', 'harvester|miner|worker|gatherer'], it: ['proteggi|guarda|scorta|copri|difendi', 'raccoglitor|minator|lavorator'] },
    say: { ru: 'Лёгкие группы охраняют добытчиков: держатся рядом и бьют ближайших врагов.', en: 'Light groups guard the harvesters, staying close and hitting the nearest enemies.', it: 'I gruppi leggeri scortano i raccoglitori restando vicini e colpendo i nemici più vicini.' },
    actions: [plan({ group: 'light', stance: 'defend', target: 'nearest' })],
    examples: { ru: ['Охраняй добытчиков', 'Прикрой харвестеры'], en: ['Guard the harvesters', 'Protect the miners'], it: ['Proteggi i raccoglitori', 'Scorta i minatori'] },
  },
  {
    id: 'cmd.focus_weakest', agent: 'commander',
    keys: { ru: ['слабейш|слабых|слабый|слабого|раненых|раненого|добив', 'цел|бей|focus|фокус|огонь|атак|по'], en: ['weakest|weak|wounded|finish', 'target|focus|fire|attack|hit'], it: ['piu debol|debol|ferit|finisci', 'bersagl|focus|fuoco|attacc|colpisci'] },
    say: { ru: 'Фокус на слабейших: добиваем раненых и слабозащищённых.', en: 'Focusing the weakest: finishing off wounded and soft targets first.', it: 'Focus sui più deboli: prima finiamo feriti e bersagli fragili.' },
    actions: [plan({ group: 'all', target: 'weakest' })],
    examples: { ru: ['Фокусируй огонь на слабейших', 'Бей по слабым целям'], en: ['Focus fire on the weakest', 'Target the weak ones'], it: ['Concentra il fuoco sui più deboli', 'Colpisci i bersagli deboli'] },
  },
  {
    id: 'cmd.focus_heavy', agent: 'commander',
    keys: { ru: ['тяжел|тяжёл|толст|танк|бронирован|крупн', 'цел|бей|focus|фокус|огонь|атак|по'], en: ['heavy|heavies|tank|armoured|armored|big', 'target|focus|fire|attack|hit|kill'], it: ['pesant|carri|corazzat|grossi', 'bersagl|focus|fuoco|attacc|colpisci'] },
    say: { ru: 'Фокус на тяжёлых: сначала валим крупные машины противника.', en: 'Focusing the heavies: we take down the big enemy machines first.', it: 'Focus sui pesanti: abbattiamo prima le grosse macchine nemiche.' },
    actions: [plan({ group: 'all', target: 'heavy' })],
    examples: { ru: ['Фокус на тяжёлых', 'Бей по тяжёлым танкам'], en: ['Focus on the heavies', 'Target their big tanks'], it: ['Focus sui pesanti', 'Colpisci i loro carri pesanti'] },
  },
  {
    id: 'cmd.focus_ranged', agent: 'commander',
    keys: { ru: ['стрелк|артиллер|дальнобойн|миномет|дальник', 'цел|бей|focus|фокус|огонь|атак|по'], en: ['ranged|artillery|shooters|snipers|mortar', 'target|focus|fire|attack|hit|kill'], it: ['tiratori|artiglieria|a distanza|mortai', 'bersagl|focus|fuoco|attacc|colpisci'] },
    say: { ru: 'Фокус на дальнобойных: давим стрелков и артиллерию врага.', en: 'Focusing the ranged units: suppress enemy shooters and artillery.', it: 'Focus sui tiratori: sopprimiamo artiglieria e tiratori nemici.' },
    actions: [plan({ group: 'all', target: 'ranged' })],
    examples: { ru: ['Фокус на артиллерии и стрелках', 'Бей по дальнобойным'], en: ['Focus on the ranged units', 'Target the artillery'], it: ['Focus sui tiratori', 'Colpisci l\'artiglieria'] },
  },
  {
    id: 'cmd.focus_buildings', agent: 'commander',
    keys: { ru: ['здани|постро|базу|турел|штаб|строен', 'цел|бей|focus|фокус|огонь|атак|ломай|разруш|по'], en: ['building|structure|turret|base|hq', 'target|focus|fire|attack|destroy|hit|raze'], it: ['edific|struttur|torrett|base|quartier', 'bersagl|focus|fuoco|attacc|distrugg|colpisci'] },
    say: { ru: 'Фокус на строениях: ломаем турели и базу врага.', en: 'Focusing buildings: tearing down enemy turrets and base.', it: 'Focus sugli edifici: abbattiamo torrette e base nemiche.' },
    actions: [plan({ group: 'all', target: 'buildings' })],
    examples: { ru: ['Бей по зданиям', 'Фокус на строениях врага'], en: ['Focus on buildings', 'Destroy the enemy structures'], it: ['Colpisci gli edifici', 'Distruggi le strutture nemiche'] },
  },
  {
    id: 'cmd.formation_spread', agent: 'commander', min: 1,
    keys: { ru: ['рассред|разреж|разброс|вразброс|врассып|широко'], en: ['spread|disperse|scatter|loose|wide'], it: ['disperd|sparpagl|spargi|largo|distanzia'] },
    say: { ru: 'Строй врассыпную: роботы держат дистанцию, взрывы по площади бьют меньше.', en: 'Spread formation: robots keep their distance so area damage hurts less.', it: 'Formazione sparsa: i robot restano distanziati, il danno ad area fa meno male.' },
    actions: [plan({ group: 'all', formation: 'spread' })],
    examples: { ru: ['Рассредоточьтесь', 'Строй вразброс'], en: ['Spread out', 'Use a loose formation'], it: ['Sparpagliatevi', 'Formazione dispersa'] },
  },
  {
    id: 'cmd.formation_line', agent: 'commander', min: 1,
    keys: { ru: ['шеренг|линией|линия|фронтом|стенкой|стенка|в линию|строй в лини'], en: ['line|wall|abreast|battle line|phalanx'], it: ['linea|fila|muro|schiera|falange'] },
    say: { ru: 'Строй линией: стенка на стенку, весь огонь на фронт.', en: 'Line formation: a solid wall, all firepower to the front.', it: 'Formazione a linea: un muro compatto, tutta la potenza di fuoco in avanti.' },
    actions: [plan({ group: 'all', formation: 'line' })],
    examples: { ru: ['Стройтесь в линию', 'Идите стенкой'], en: ['Form a line', 'Advance in a battle line'], it: ['Mettetevi in linea', 'Formate un muro'] },
  },
  {
    id: 'cmd.formation_column', agent: 'commander', min: 1,
    keys: { ru: ['колонн|цепочк|друг за другом|гуськом'], en: ['column|single file|file|convoy'], it: ['colonna|fila indiana|convoglio'] },
    say: { ru: 'Строй колонной: узкие проходы пройдём быстрее, но фланги уязвимы.', en: 'Column formation: faster through narrow passes but the flanks are exposed.', it: 'Formazione in colonna: più veloci nei passaggi stretti, ma i fianchi sono esposti.' },
    actions: [plan({ group: 'all', formation: 'column' })],
    examples: { ru: ['Построиться колонной', 'Идите колонной'], en: ['Form a column', 'Move in single file'], it: ['Formate una colonna', 'Muovetevi in colonna'] },
  },
  {
    id: 'cmd.clear', agent: 'commander', bias: 1,
    keys: { ru: ['сброс|сбрось|отмен|забудь|очист|обнул|отбой', 'план|приказ|команд|инструкц'], en: ['clear|reset|cancel|forget|drop|scrap', 'plan|order|command|instruction'], it: ['annull|cancell|azzera|dimentica|resetta|svuota', 'piano|ordin|comand|istruzion'] },
    say: { ru: 'План сброшен: возвращаюсь к стандартному поведению.', en: 'Plan cleared: back to default behaviour.', it: 'Piano azzerato: torno al comportamento standard.' },
    actions: [{ type: 'plan.clear' }],
    examples: { ru: ['Сбрось план', 'Отмени все приказы'], en: ['Clear the plan', 'Forget all orders'], it: ['Azzera il piano', 'Annulla tutti gli ordini'] },
  },
];
