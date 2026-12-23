/**
 * Локальный интерпретатор инструкций (ru/en/it). Работает офлайн и играет роль «LLM» в режиме по умолчанию:
 * принимает фразу игрока и возвращает те же структурированные действия, что вернула бы модель.
 * Он не является генеративной моделью: словарь ключевых слов + правила.
 */
import type { Lang } from '../i18n.ts';

export interface DesignOp { op: 'design'; parts?: Record<string, string>; goals?: Record<string, string>; constraints?: Record<string, number> }
export type AgentOp =
  | DesignOp
  | { op: 'batch'; count?: number }
  | { op: 'confirm' }
  | { op: 'cancel' }
  | { op: 'build'; building: string; place?: string }
  | { op: 'workers'; count: number }
  | { op: 'economy'; compReserve?: number; crystalReserve?: number }
  | { op: 'tactic'; group: string; rule: Record<string, unknown> }
  | { op: 'reset_tactics' };

export interface Interpretation {
  ops: AgentOp[];
  roles: ('production' | 'tactics')[];
  unknown: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[«»"“”]/g, ' ').replace(/\s+/g, ' ').trim();
/** В JS \w и \b не знают кириллицы: подменяем их на юникодные эквиваленты (латиница + кириллица + цифры). */
const WCH = 'a-zа-яàèéìòù0-9_';
const BOUND = `(?:(?<=[${WCH}])(?![${WCH}])|(?<![${WCH}])(?=[${WCH}]))`;
const rxCache = new Map<RegExp, RegExp>();
function fx(re: RegExp): RegExp {
  let r = rxCache.get(re);
  if (!r) {
    r = new RegExp(re.source.replace(/\\b/g, BOUND).replace(/\\w/g, `[${WCH}]`), re.flags);
    rxCache.set(re, r);
  }
  return r;
}
const has = (s: string, re: RegExp) => fx(re).test(s);
const mt = (s: string, re: RegExp) => s.match(fx(re));

const WORDS = {
  armorPlating: /пластин|plating|piastr|placch/, armorSteel: /сталь|стальн|steel|acciaio/, armorFrontal: /(лобов|передн)\w*\s*(плит|брон|защит)?|front\w*\s*(plate|armor|armour|coraz|piastra)?|frontal/,
  armorComposite: /композит|composite|composit/, armorReactive: /реактив|reactive|reattiv/,
  saw: /пил[аыуе]|saw|sega|ближн\w+ (оруж|бо)|melee/, blaster: /бластер|blaster/, cannon: /пушк|орудие|cannon|cannone|cannoni/, mortar: /миномет|минометы|mortar|mortaio|артиллер|artillery|artiglieria/,
  plasma: /плазм|plasma/, rail: /рельс|rail/,
  turbo: /турбо|turbo|мощн\w+ (двигат|привод)|stronger (engine|drive)|motore potente/, motor: /электромотор|электро|electric|elettric|слаб\w+ (двигат|привод)/,
  light: /легк\w+ (шасси|корпус|робот)|light (chassis|frame|robot)|telaio leggero|leggero/, medium: /средн\w+ (шасси|корпус)|medium (chassis|frame)|telaio medio/, heavy: /тяжел\w+ (шасси|корпус)|heavy (chassis|frame)|telaio pesante|pesante/,
  cooler: /радиатор|охлажд|cooler|cooling|radiator|raffredd/, radarMod: /радарн\w+ модул|radar module|modulo radar/, battery: /батаре|аккум|battery|batteria/,
};

function parsePct(s: string): number | undefined {
  // «не увеличивай стоимость больше чем на четверть», «не дороже чем на 30%», "no more than 25% more expensive"
  if (!has(s, /стоимост|цен[ауы]|дорож|cost|price|expens|costo|prezzo|caro/)) return undefined;
  if (!has(s, /не (увелич|повыш|дорож|больше)|нельзя|не более|не боле|not (increase|more|exceed)|no more|don'?t (increase|raise)|non (aumentare|superare|più)|al massimo|massimo/)) return undefined;
  if (has(s, /четверт|quarter|quarto/)) return 25;
  if (has(s, /трет|third|terzo/)) return 33;
  if (has(s, /половин|half|metà|meta\b/)) return 50;
  const m = mt(s, /(\d{1,3})\s*(%|процент|percent|per cento|percento)/);
  if (m) return Math.min(200, Number(m[1]));
  return undefined;
}

function n(s: string): number | undefined {
  const m = mt(s, /(?:из|по|x|×|count|di|da)?\s*(\d{1,2})\b/);
  if (m) return Number(m[1]);
  const words: [RegExp, number][] = [[/\b(одн|один|one|uno|una)\w*/, 1], [/\b(дв[ае]|two|due)\b/, 2], [/\b(три|three|tre)\b/, 3], [/\b(четыр|four|quattro)\w*/, 4], [/\b(пят|five|cinque)\w*/, 5], [/\b(шест|six|sei)\w*/, 6], [/\b(восем|eight|otto)\w*/, 8], [/\b(десят|ten|dieci)\w*/, 10]];
  for (const [re, v] of words) if (has(s, re)) return v;
  return undefined;
}

export function classify(raw: string): ('production' | 'tactics')[] {
  const s = norm(raw);
  const roles = new Set<'production' | 'tactics'>();
  const tac = /наступ|атак|отступ|оборон|держ|фокус|добытчик\w* против|рейд|набег|налет|строй|построй атак|дальнобойн\w+ атак|не отступ|retreat|attack|advance|hold|defen[cs]e|focus|raid|flank|avanza|attacc|ritira|difes|concentr|incurs|fuoco|flanc|обход|волн|wave|ondat|фланг|прикрыв|escort|cover|formazion|строй\b|формац|formation|держи линию|держись/;
  const prod = /брон|пушк|оруж|скорост|шасси|корпус|привод|двигат|мотор|турбо|стоимост|дешев|дорог|партию|партия|выпуст|запуст|конструкц|робот\w* (с|из)|радиатор|радарн\w+ модул|батаре|миномет|бластер|пил|плазм|рельс|построй|постро|электростанц|турел|док|радар|лаборатор|добытчик|ресурс|компонент|кристалл|armor|armour|gun|cannon|weapon|speed|chassis|engine|drive|cost|cheap|batch|launch|design|build|turret|plant|power|worker|miner|corazz|cannone|arma|velocit|telaio|motore|costo|lotto|costruisci|torretta|centrale|minator|подтвержд|отмен|confirm|cancel|annull|conferm|ok\b/;
  if (has(s, tac)) roles.add('tactics');
  if (has(s, prod)) roles.add('production');
  // «наступай»/«в атаку» без деталей — только тактика; «строй» как формация — тактика
  if (has(s, /^(наступай|атакуй|отступай|держи оборону|в атаку|advance|attack|retreat|hold|avanza|attacca|ritirata)\b/) && !has(s, /брон|пушк|скорост|armor|speed|corazz/)) roles.delete('production');
  return [...roles];
}

export function interpret(raw: string, _lang: Lang): Interpretation {
  const text = norm(raw);
  const ops: AgentOp[] = [];
  const roles = classify(raw);
  if (!text) return { ops, roles, unknown: true };

  // ── подтверждение / отмена ──
  if (has(text, /^(да|ок|окей|подтвержда\w*|запускай|запусти(ть)?|давай|поехали|yes|ok|okay|confirm|go|launch|sì|si|conferma\w*|vai|avvia)\b/) && text.length < 40) {
    return { ops: [{ op: 'confirm' }], roles: ['production'], unknown: false };
  }
  if (has(text, /^(нет|отмен\w*|отбой|не надо|стоп|cancel|no|stop|never ?mind|annulla\w*|ferma)\b/) && text.length < 40) {
    return { ops: [{ op: 'cancel' }], roles: ['production'], unknown: false };
  }

  // ── тактика ──
  const tac: AgentOp[] = [];
  const grpSpec = (): string => {
    if (has(text, /быстр\w* (робот|машин|юнит|отряд)|быстрые|разведчик|fast (robot|unit)|the fast|veloci/)) return 'fast';
    if (has(text, /тяжел\w* (робот|машин|юнит)|тяжелые|heavy (robot|unit)|the heavy|pesanti/)) return 'heavy';
    if (has(text, /легк\w* (робот|машин|юнит)|легкие|light (robot|unit)|the light|leggeri/)) return 'light';
    if (has(text, /дальнобойн\w* (робот|машин|юнит)|стрелк|the ranged|ranged (robot|unit)|a distanza/)) return 'ranged';
    if (has(text, /артиллер|миномет|artillery|mortar|artiglieria/) && has(text, /(артиллер|миномет)\w* (держ|оста|стреля|прикры)|artillery (hold|stay|fire)/)) return 'artillery';
    if (has(text, /ближн\w* (боя|робот)|melee|corpo a corpo/)) return 'melee';
    return 'all';
  };
  const g = grpSpec();
  if (has(text, /не отступай|never retreat|non ritirarti|без отступлен/)) tac.push({ op: 'tactic', group: g, rule: { retreatHp: 0 } });
  else if (has(text, /отступ|отход|назад|на ремонт|retreat|fall back|pull back|ritira|indietro/)) {
    const m = mt(text, /(?:при|ниже|below|under|sotto|al)\s*(\d{1,2})\s*%/);
    if (m) tac.push({ op: 'tactic', group: g, rule: { retreatHp: Number(m[1]) / 100 } });
    else tac.push({ op: 'tactic', group: g, rule: { stance: 'retreat' } });
  }
  if (has(text, /оборон|держи (позици|линию|базу)|защищай|hold|defen[cs]e|stay back|difend|tieni|resta/)) tac.push({ op: 'tactic', group: g, rule: { stance: has(text, /базу|base|escort|охран/) ? 'defend' : 'hold' } });
  const longRangeAsked = has(text, /дальнобойн\w* атак|long[- ]range|a (lunga )?distanza|attacco a lunga/);
  const plainAttack = has(text, /^(attack|attacco|assalto|all-out attack|atta[ck]+a?)\b|\b(attack|attacco)[!.]?$/) && !longRangeAsked && !has(text, /armor|armour|armatur|cannon|cannone/);
  if ((has(text, /наступ|в атаку|вперед|штурм|атакуй (базу|штаб|врага)|advance|attack the base|push|charge|all in|avanza|attacca|alla carica|vai avanti/) || plainAttack) && !has(text, /не наступ|don'?t advance/)) {
    const m = mt(text, /волн\w*\s*(?:из|по|of|di)?\s*(\d{1,2})|(?:wave|ondata)\s*(?:of|di)?\s*(\d{1,2})/);
    tac.push({ op: 'tactic', group: g, rule: { stance: 'advance', objective: 'hq', ...(m ? { waveSize: Number(m[1] ?? m[2]) } : has(text, /сразу|все вместе|all at once|subito|immediately|now/) ? { waveSize: 1 } : {}) } });
  }
  if (has(text, /дальнобойн\w* атак|держи дистанци|не подпуск|kite|long[- ]range|keep (your )?distance|stay at range|a distanza|mantieni la distanza|gittata/) && !has(text, /пушк|брон|armor|cannon|corazz/)) tac.push({ op: 'tactic', group: g === 'all' ? 'ranged' : g, rule: { range: 'long', formation: 'screen' } });
  if (has(text, /ближн\w* бой|сближай|в упор|подходи (вплотную|ближе)|close in|get close|brawl|corpo a corpo|avvicin/)) tac.push({ op: 'tactic', group: g, rule: { range: 'close' } });
  if (has(text, /(набег|рейд|налет|обойд|обход|фланг)\w*|raid|flank|harass|incurs|aggira/) || has(text, /(на|по|атакуй) добытчик|(kill|hit|attack|raid) (the )?(workers|miners)|minator/)) {
    tac.push({ op: 'tactic', group: g === 'all' ? 'fast' : g, rule: { stance: 'raid', objective: 'mines', focus: 'workers' } });
  }
  if (has(text, /фокус|бей|цель|приоритет|focus|target|prioriti|concentra|colpisci|bersaglio/)) {
    let f: string | undefined;
    if (has(text, /слаб|раненн|добив|weak|wounded|finish|deboli|feriti/)) f = 'weakest';
    else if (has(text, /сильн|тяжел|толст|strongest|heavy|tanks?|forti|pesant/)) f = 'strongest';
    else if (has(text, /дальнобой|стрелк|артил|ranged|artillery|shooters|a distanza/)) f = 'ranged';
    else if (has(text, /добытчик|рабоч|worker|miner|minator/)) f = 'workers';
    else if (has(text, /здани|башн|штаб|building|turret|hq|edific|torrett/)) f = 'buildings';
    else if (has(text, /ближайш|nearest|closest|vicin/)) f = 'nearest';
    if (f) tac.push({ op: 'tactic', group: g, rule: { focus: f } });
  }
  if (has(text, /охран\w* добытчик|прикрой(те)? добытчик|escort|protect (the )?(workers|miners)|proteggi|scorta/)) tac.push({ op: 'tactic', group: 'all', rule: { escort: true } });
  if (has(text, /разомкни|разреди|рассредоточ|spread out|loose formation|disperd|sparpagli/)) tac.push({ op: 'tactic', group: 'all', rule: { formation: 'spread' } });
  if (has(text, /плотн\w* строй|сомкн|держи(тесь)? вместе|tight formation|stay together|close ranks|stretti|compatt/)) tac.push({ op: 'tactic', group: 'all', rule: { formation: 'tight' } });
  if (has(text, /сбросить тактик|по умолчанию|reset tactics|default tactics|reimposta tattic/)) tac.push({ op: 'reset_tactics' });
  if (has(text, /центр\w* карт|в центр|захвати центр|center of the map|take the (center|centre)|centro/) && has(text, /захват|держ|займ|take|hold|control|prendi|tieni/)) tac.push({ op: 'tactic', group: g, rule: { stance: 'advance', objective: 'center' } });
  ops.push(...tac);

  // ── производство ──
  const prod: DesignOp = { op: 'design' };
  const parts: Record<string, string> = {};
  const goals: Record<string, string> = {};
  const clauses = text.split(/[.;!?]|,| но | а | but | ma | и (?=не |нельзя)/).map((c) => c.trim()).filter(Boolean);
  const wholeConstraint = parsePct(text);
  for (const c of clauses) {
    // детали
    if (has(c, WORDS.armorComposite)) parts.armor = 'composite';
    else if (has(c, WORDS.armorReactive)) parts.armor = 'reactive';
    else if (has(c, /(лобов|передн)\w*|front\w*/) && has(c, /брон|плит|armor|armour|plate|coraz|piastra/)) parts.armor = 'frontal';
    else if (has(c, WORDS.armorSteel)) parts.armor = 'steel';
    else if (has(c, WORDS.armorPlating)) parts.armor = 'plating';
    if (has(c, WORDS.mortar)) parts.weapon = 'mortar';
    else if (has(c, WORDS.rail)) parts.weapon = 'railgun';
    else if (has(c, WORDS.plasma)) parts.weapon = 'plasma';
    else if (has(c, WORDS.cannon) && !has(c, /без пушк|without (a )?cannon|убери пушк/)) parts.weapon = 'cannon';
    else if (has(c, WORDS.blaster)) parts.weapon = 'blaster';
    else if (has(c, WORDS.saw)) parts.weapon = 'saw';
    if (has(c, WORDS.turbo)) parts.drive = 'turbo';
    else if (has(c, WORDS.motor) && !has(c, /турбо|turbo/)) parts.drive = 'motor';
    if (has(c, WORDS.heavy)) parts.chassis = 'heavy';
    else if (has(c, WORDS.medium)) parts.chassis = 'medium';
    else if (has(c, WORDS.light)) parts.chassis = 'light';
    if (has(c, WORDS.cooler)) parts.module = 'cooler';
    else if (has(c, WORDS.radarMod)) parts.module = 'radar';
    else if (has(c, WORDS.battery)) parts.module = 'battery';

    // цели
    const speedWord = has(c, /скорост|быстр|медленн|speed|fast|slow|veloc|rapid|lent/);
    const sacrifice = has(c, /пожертв|жертв|sacrific|sacrific|rinunc|può essere sacrific/);
    if (speedWord && sacrifice) goals.speed = 'sacrifice';
    else if (speedWord && has(c, /меньше|ниже|снизь|уменьш|медленн|less|lower|reduce|slower|meno|ridu|più lent/)) goals.speed = 'down';
    else if (speedWord && has(c, /больше|выше|увелич|повыс|быстрее|ускор|more|faster|increase|higher|più|veloce|aument/)) goals.speed = 'up';
    const armorWord = has(c, /брон|прочн|живуч|толще|armor|armour|tough|durab|armatur|corazz|resisten|robust/);
    if (armorWord && !parts.armor || (armorWord && has(c, /усил|больше|добав|толще|more|stronger|increase|add|reinforc|più|forte|aument|rinfor/))) {
      if (has(c, /меньше|слабее|облегч|less|lighter|meno|più leggera/)) goals.armor = 'down';
      else if (has(c, /усил|больше|добав|толще|прочн|живуч|more|stronger|increase|add|reinforc|tough|durab|più|forte|aument|rinfor|robust/) || !parts.armor) goals.armor = has(c, /намного|значительно|гораздо|much|way|a lot|molto|tanto/) ? 'much_up' : 'up';
    }
    if (has(c, /дальнобойн|дальность|дальше|range|longer|outrange|gittata|lunga distanza|più lontano/) && !parts.weapon && !has(c, /дальнобойн\w* атак|long[- ]range attack|attacco a (lunga )?distanza/)) goals.range = 'up';
    if (has(c, /мощн\w* (огонь|оружи|урон)|огневую мощь|огнев|урон|firepower|damage|dps|more punch|potenza di fuoco|danno/) && has(c, /больше|усил|увелич|more|increase|boost|più|aument/)) goals.firepower = 'up';
    if (has(c, /дешевле|подешевле|дешев|удешевить|cheaper|cost less|lower cost|economic|meno costos|più economic/)) goals.cost = 'up';
    if (has(c, /обзор|видим|vision|sight|visibil|vista/) && has(c, /больше|шире|more|wider|increase|più/)) { parts.module = 'radar'; }
  }
  const cp = wholeConstraint ?? clauses.map(parsePct).find((x) => x !== undefined);
  const constraints: Record<string, number> = {};
  if (cp !== undefined) constraints.maxCostIncreasePct = cp;
  const mm = mt(text, /(?:не дороже|не более|up to|at most|max(?:imum)?|massimo|fino a)\s*(\d{2,4})\s*(?:металл|metal)/);
  if (mm) constraints.maxCost = Number(mm[1]);
  const minSpeed = mt(text, /(?:скорость не (?:ниже|меньше)|speed (?:not|no) (?:below|less than)|velocità non inferiore a)\s*(\d{2,3})\s*%/);
  if (minSpeed) constraints.minSpeedPct = Number(minSpeed[1]);
  if (Object.keys(parts).length) prod.parts = parts;
  if (Object.keys(goals).length) prod.goals = goals;
  if (Object.keys(constraints).length) prod.constraints = constraints;
  const designTouched = !!(prod.parts || prod.goals);
  if (designTouched) ops.push(prod);

  // партии
  if (has(text, /партию|партия|партии|выпуст|запуст\w* (производ|партию)|произвед|сделай \d|build \d|batch|produce|make \d|launch|lotto|produci|costruisci \d|(fai|crea|prepara) \d|avvia la produzione/) && !has(text, /^(запусти|launch)$/)) {
    const cnt = n(text);
    ops.push({ op: 'batch', count: cnt });
  }
  if (has(text, /электростанц|генератор|power plant|generator|centrale/)) ops.push({ op: 'build', building: 'plant', place: placeOf(text) });
  if (has(text, /турел|башн|turret|torretta/) && has(text, /постро|поставь|возведи|build|place|put|costruisci|metti/)) ops.push({ op: 'build', building: has(text, /артиллер|artillery|artiglieria/) ? 'arty' : 'turret', place: placeOf(text) });
  if (has(text, /ремонтн\w* док|\bдок\b|repair dock|\bdock\b|riparazione/) && has(text, /постро|поставь|build|place|costruisci|metti/)) ops.push({ op: 'build', building: 'dock', place: placeOf(text) });
  if (has(text, /радарн\w* вышк|радар\b|radar tower|radar\b/) && !has(text, WORDS.radarMod) && has(text, /постро|поставь|build|place|costruisci|metti/)) ops.push({ op: 'build', building: 'radar', place: placeOf(text) });
  if (has(text, /лаборатор|laborator|\blab\b/) && has(text, /постро|поставь|build|place|costruisci|metti/)) ops.push({ op: 'build', building: 'lab', place: placeOf(text) });
  if (has(text, /пункт приема|пункт приёма|депо|склад|depot|collection point|punto di raccolta/) && has(text, /постро|поставь|build|place|costruisci|metti/)) ops.push({ op: 'build', building: 'depot', place: 'forward' });
  if (has(text, /(постро|поставь|build|costruisci)\w* (второй |another |a second |un secondo )?завод|(second|another|new) (factory|plant)|secondo stabilimento|nuova fabbrica/) && !has(text, /электростанц|power/)) ops.push({ op: 'build', building: 'factory', place: placeOf(text) });
  if (has(text, /добытчик|рабоч\w+ робот|worker|miner|minator/) && has(text, /еще|ещё|больше|добавь|закажи|more|add|another|order|più|altri|aggiungi/) && !has(text, /фокус|атак|focus|attack/)) ops.push({ op: 'workers', count: n(text) ?? 2 });
  if (has(text, /резерв\w* компонент|компонент\w* (резерв|запас)|component reserve|riserva di componenti/)) {
    const v = n(text);
    if (v) ops.push({ op: 'economy', compReserve: v });
  }
  if (has(text, /кристалл|crystal|cristall/) && has(text, /резерв|запас|накопи|reserve|stock|riserva/)) {
    const v = n(text);
    ops.push({ op: 'economy', crystalReserve: v ?? 100 });
  }
  // уточнение стоимости
  const unknown = ops.length === 0;
  return { ops, roles: unknown ? roles : [...new Set(ops.map((o) => (o.op === 'tactic' || o.op === 'reset_tactics' ? 'tactics' : 'production') as 'production' | 'tactics'))], unknown };
}

function placeOf(text: string): string | undefined {
  if (has(text, /север|north|nord/)) return 'north';
  if (has(text, /юг|south|sud/)) return 'south';
  if (has(text, /передов|вперед|forward|front|avanzat/)) return 'forward';
  if (has(text, /баз[еауы]|base/)) return 'base';
  return undefined;
}
