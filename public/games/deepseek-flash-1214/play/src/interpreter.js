// Offline "agent" layer. In the isolated build this is a deterministic,
// fixed-response interpreter: it maps voice/text orders to structured actions,
// validates them with the engine and explains the result. No network calls.
import {
  PART_CATALOG, PART_KINDS, BUILDING_CATALOG, COST_KEYS,
} from './data.js';
import { computeStats, partAllowed } from './stats.js';
import { t, partName, buildingName } from './i18n.js';

const L = '[\\p{L}]*';
const RX = (pattern) => new RegExp(pattern, 'gu');
const rx1 = (pattern) => new RegExp(pattern, 'u');

export function normText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[×]/g, 'x')
    .replace(/[–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

const PART_PATTERNS = {
  chassis: {
    light: [
      `л[её]гк${L}\\s+(?:шасси|корпус${L}|робот${L}|машин${L}|платформ${L})`,
      `light\\s+(?:chassis|robot\\w*|frame|body|walker|tank)`,
      `(?:legger[oa]|leggeri|leggere)\\s+(?:scafo|telaio|robot)`,
      `(?:scafo|telaio|robot)\\s+(?:legger[oa]|leggeri|leggere)`,
    ],
    medium: [
      `средн${L}\\s+(?:шасси|корпус${L}|робот${L}|машин${L}|платформ${L})`,
      `medium\\s+(?:chassis|robot|frame|tank|body|walker)`,
      `(?:scafo|telaio|robot)\\s+med[io][a-z]*`,
      `med[io][a-z]*\\s+(?:scafo|telaio|robot)`,
    ],
    heavy: [
      `тяж[её]л${L}\\s+(?:шасси|корпус${L}|робот${L}|машин${L}|платформ${L})`,
      `heavy\\s+(?:chassis|robot|frame|tank|body|walker)`,
      `(?:scafo|telaio|robot)\\s+pesant[a-z]*`,
      `pesant[a-z]*\\s+(?:scafo|telaio|robot)`,
    ],
  },
  armor: {
    reactive: [
      `реактивн${L}\\s+(?:брон${L}|защит${L}|плит${L})`,
      `(?:брон${L}|защит${L}|плит${L})\\s+реактивн${L}`,
      `reactive\\s+(?:armou?r|plating)`,
      `(?:armou?r|plating)\\s+reactive`,
      `armatura\\s+reattiv[a-z]*`,
      `reattiv[a-z]*\\s+armatura`,
    ],
    reinforced: [
      `(?:усиленн${L}|усиль${L}|усил${L}|тяж[её]л${L}|прочн${L}|толст${L}|крепк${L})\\s+(?:лобов${L}\\s+|передн${L}\\s+|бортов${L}\\s+)?(?:брон${L}|защит${L}|плит${L})`,
      `(?:брон${L}|защит${L}|плит${L})\\s+(?:побольше|покрепче|потяжелее|посерьезнее|усиленн${L}|потолще|тяж[её]л${L})`,
      `(?:больше|побольше|крепче|прочнее)\\s+(?:брон${L}|защит${L})`,
      `(?:reinforc[a-z]*|heavy|thick|stronger|more|extra)\\s+(?:(?:the|a|an)\\s+)?(?:front\\s+|frontal\\s+)?(?:armou?r|plating)`,
      `(?:armou?r|plating)\\s+(?:up|boost|reinforcement)`,
      `rinforz[a-z]*\\s+(?:(?:l['’]?|la|il|lo)\\s*)?(?:armatura|corazza|blindatura)`,
      `armatura\\s+(?:rinforzat[a-z]*|pesante|maggior[a-z]*)`,
      `(?:pi[uù]|maggiore)\\s+armatura`,
    ],
    light: [
      `(?:л[её]гк${L}|облегч${L}|тонк${L}|слаб${L}|снять|убрать)\\s+(?:лобов${L}\\s+|передн${L}\\s+|бортов${L}\\s+)?(?:брон${L}|защит${L}|плит${L})`,
      `(?:брон${L}|защит${L}|плит${L})\\s+(?:поменьше|полегче|снять|тоньше|облегч${L})`,
      `(?:light|thin|less|lighter|minimal)\\s+(?:front\\s+|frontal\\s+)?(?:armou?r|plating)`,
      `(?:armou?r|plating)\\s+(?:light|down|removed)`,
      `armatura\\s+(?:legger[a-z]*|minima|ridotta)`,
      `(?:legger[a-z]*|meno)\\s+armatura`,
    ],
  },
  weapon: {
    railgun: [
      `рельсотрон${L}`, `рельсов${L}\\s+(?:пушк${L}|оруди${L})`, `rail[\\s-]?gun[a-z]*`,
      `cannon[e]?\\s+a\\s+rotaia`, `(?:fucile|cannone)\\s+a\\s+rotaia`,
    ],
    plasma: [`плазм${L}`, `plasma${L}`, `(?:cannone|arma)\\s+al\\s+plasma`],
    autocannon: [
      `автопушк${L}`, `автоматическ${L}\\s+(?:пушк${L}|оруди${L})`, `скорострельн${L}\\s+(?:пушк${L}|оруди${L})`,
      `пулем[её]т${L}`, `(?:ближн${L}|коротк${L})\\s+(?:бой|радиус${L}|дистанц${L}|пушк${L}|оруди${L})`,
      `auto[\\s-]?cannon[s]?`, `machine[\\s-]?gun[s]?`, `gatling`, `mitragliatric[a-z]*`, `autocannon[e]?`,
      `cannon[e]?\\s+rapid[oa]`, `(?:breve|corta)\\s+gittata`,
    ],
    long_cannon: [
      `дальнобойн${L}\\s+(?:пушк${L}|оруди${L}|робот${L}|машин${L}|установк${L}|огн${L})`,
      `(?:поставь|установи|дай|нужн${L})\\s+дальнобойн${L}`,
      `дальн${L}\\s+(?:бой|пушк${L}|оруди${L}|огн${L})`,
      `осадн${L}\\s+(?:пушк${L}|оруди${L})`, `гаубиц${L}`,
      `long[\\s-]?range\\s+(?:cannon|gun|artillery|weapon|firepower|robot|turret|unit|platform)`,
      `(?:mount|install|use|fit|add|put|want)\\s+(?:a\\s+|an\\s+)?long[\\s-]?range`,
      `long\\s+(?:cannon|gun|barrel)`, `heavy\\s+(?:cannon|gun)`, `artillery\\s+(?:gun|cannon)`,
      `(?:cannone|arma|torretta|robot|pezzo)\\s+a\\s+lunga\\s+gittata`,
      `(?:monta|installa|usa|aggiungi)\\s+(?:un\\s+|una\\s+)?(?:cannone|arma|pezzo)\\s+a\\s+lunga\\s+gittata`,
      `cannon[e]?\\s+lung[oa]`, `obice`, `artiglieria\\s+(?:pesante|cannone)`,
      `(?:cannone|arma)\\s+pesante`,
    ],
  },
  drive: {
    forced: [
      `форсированн${L}`, `форсир${L}`, `мощн${L}\\s+привод${L}`, `ускоренн${L}\\s+привод${L}`, `быстр${L}\\s+привод${L}`,
      `(?:boosted|forced|high[\\s-]?power|overcharged|upgraded|stronger|powerful)\\s+drive`,
      `potenziat${L}`, `sovralimentat${L}`, `motore\\s+(?:potenziato|maggiorato|spinto)`,
    ],
    standard: [
      `стандартн${L}\\s+привод${L}`, `обычн${L}\\s+привод${L}`, `экономн${L}\\s+привод${L}`,
      `(?:standard|base|stock|normal|basic)\\s+drive`, `motore\\s+(?:standard|base|normale)`,
    ],
  },
};

function parseRequestedParts(text) {
  const mentions = [];
  for (const kind of PART_KINDS) {
    for (const id of Object.keys(PART_PATTERNS[kind])) {
      for (const pat of PART_PATTERNS[kind][id]) {
        for (const m of text.matchAll(RX(pat))) {
          const pre = text.slice(Math.max(0, m.index - 28), m.index);
          const targetLike = /(?:на|поставь|установи|водрузи|замени\s+на|перейди\s+на|mount|install|switch\s+to|replace\s+with|metti|monta|passa\s+a)\s*$/.test(pre);
          mentions.push({ kind, id, index: m.index, targetLike });
        }
      }
    }
  }
  // Generic "пушка / cannon / cannone" only when no specific weapon was named.
  if (!mentions.some((m) => m.kind === 'weapon')) {
    for (const m of text.matchAll(RX(`(?:поставь|установи|дай|нужн${L}|mount|install|add|use|metti|monta|aggiungi|usa)\\s+(?:мне\\s+|a\\s+|an\\s+|un\\s+|una\\s+)?(?:пушк${L}|оруди${L}|cannon[e]?|cannone|arma\\s+da\\s+fuoco)`))) {
      mentions.push({ kind: 'weapon', id: 'long_cannon', index: m.index + 10, targetLike: true });
    }
  }
  const desired = {};
  for (const kind of PART_KINDS) {
    const list = mentions.filter((m) => m.kind === kind).sort((a, b) => a.index - b.index);
    if (!list.length) continue;
    let best = null, bestScore = -Infinity;
    for (const m of list) {
      const score = m.index + (m.targetLike ? 1000 : 0);
      if (score > bestScore) { bestScore = score; best = m; }
    }
    if (best) desired[kind] = best.id;
  }
  return desired;
}

// ---------------------------------------------------------------- numbers
const WORD_NUM = {
  один: 1, одна: 1, одну: 1, одного: 1, два: 2, две: 2, двух: 2, три: 3, трех: 3, четыре: 4, пяти: 5, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10,
};
const NUM_TOKEN = `(\\d+|один|одна|одну|одного|два|две|двух|три|трех|четыре|пяти|пять|шесть|семь|восемь|девять|десять|one|two|three|four|five|six|seven|eight|nine|ten|uno|una|due|tre|quattro|cinque|sei|sette|otto|nove|dieci)`;
function toNum(tok) {
  if (tok == null) return null;
  if (/^\d+$/.test(tok)) return parseInt(tok, 10);
  return WORD_NUM[tok] ?? null;
}

export function parseBatchCount(text, defaultCount = 1) {
  const s = normText(text);
  const pats = [
    `(?:парти${L}|отряд${L}|batch|lotto|group|squad|team)\\s*(?:из|of|da|di|in|\\s)\\s*${NUM_TOKEN}`,
    `(?:добавь|добавить|нужно|хочу|сделай)\\s+${NUM_TOKEN}\\s+(?:робот${L}|машин${L}|единиц${L}|шт|units?|robots?|pezzi)`,
    `${NUM_TOKEN}\\s*(?:шт|штук${L}|робот${L}|машин${L}|единиц${L}|units?|robots?|mezzi|pezzi|unit[aà])`,
    `[x×]\\s*(\\d+)`,
  ];
  for (const p of pats) {
    const m = s.match(rx1(p));
    if (m) {
      const n = toNum(m[1]);
      if (n != null) return Math.max(1, Math.min(12, n));
    }
  }
  return Math.max(1, Math.min(12, Math.floor(Number(defaultCount) || 1)));
}

// -------------------------------------------------------------- constraints
function wordToPct(w) {
  const s = String(w).trim();
  if (/четверть|quarter|quarto/.test(s)) return 0.25;
  if (/треть|third|terzo/.test(s)) return 1 / 3;
  if (/половин|half|meta/.test(s)) return 0.5;
  const m = s.match(/(\d+(?:[.,]\d+)?)/);
  if (m) return parseFloat(m[1].replace(',', '.')) / 100;
  return null;
}

function parseCostInfo(text) {
  let factor = null, absCap = null, cheaper = false, limited = false, noLimit = false;
  if (/(?:стоимост|цен|бюджет|cost|price|budget|prezzo|costo|spesa)[^.;!?]{0,35}(?:не\s+важн|без\s+лимит|не\s+огранич|люб(?:ая|ой)|any|whatever|unlimited|nessun\s+limite|senza\s+limite)/.test(text)
    || /(?:не\s+ограничивай|не\s+смотри\s+на)\s+(?:стоимост|цен|бюджет|cost|price|budget|prezzo|costo)/.test(text)) noLimit = true;
  if (!noLimit) {
    const qPatterns = [
      `(?:стоимост${L}|цен${L}|бюджет${L}|cost|price|budget|costo|prezzo|spesa)[^.;!?]{0,60}?(?:на|by|di|del|of|\\+)\\s*(?:(?:more\\s+than|over|than|oltre|pi[uù]\\s+di)\\s+)?(?:(?:a|an|un|uno|una)\\s+)?(четверть|треть|половин${L}|quarter|third|half|quarto|terzo|meta|\\d+(?:[.,]\\d+)?\\s*%|\\d+\\s*процент${L}|\\d+(?:[.,]\\d+)?\\s*percent)`,
      `(?:на|by|di|of|\\+)\\s*(?:(?:more\\s+than|over|than|oltre|pi[uù]\\s+di)\\s+)?(?:(?:a|an|un|uno|una)\\s+)?(четверть|треть|половин${L}|quarter|third|half|quarto|terzo|meta|\\d+(?:[.,]\\d+)?\\s*%|\\d+\\s*процент${L})[^.;!?]{0,32}?(?:стоимост${L}|цен${L}|cost|price|costo|prezzo)`,
      `(?:лимит|предел|бюджет|рамк${L}|в\\s+пределах|не\\s+более|не\\s+больше|max|up\\s+to|within|limite|entro)\\s*\\+?\\s*(\\d+(?:[.,]\\d+)?\\s*%)`,
    ];
    for (const pat of qPatterns) {
      const m = text.match(rx1(pat));
      if (m) { factor = wordToPct(m[1]); if (factor != null) { limited = true; break; } }
    }
    if (factor == null) {
      const mult = text.match(rx1(`(?:стоимост${L}|цен${L}|cost|price|costo|prezzo)[^.;!?]{0,35}?(?:в|by|di|x|\\*)\\s*(\\d+(?:[.,]\\d+)?)\\s*(?:раза|раз|times|volte)`));
      if (mult) { factor = parseFloat(mult[1].replace(',', '.')) - 1; limited = true; }
    }
    const absPatterns = [
      `(?:не\\s+дороже|бюджет${L}|улож${L}\\s+в|стоимост${L}\\s+(?:до|не\\s+выше)|не\\s+более|не\\s+больше|максимум)\\s*(?:в\\s+|чем\\s+|:)?\\s*(\\d+)(?!\\s*%)`,
      `(?:cost\\s*(?:under|below|max|up\\s+to|<=|≤)|budget\\s*(?:of|is|max)?|not\\s+(?:more|above|over)\\s+than|no\\s+more\\s+than|max(?:imum)?\\s+cost)\\s*:?\\s*(\\d+)`,
      `(?:costo\\s*(?:massimo|max|sotto|non\\s+oltre|entro)|prezzo\\s*(?:massimo|max|entro)|budget\\s*(?:di|massimo|entro)?|non\\s+pi[uù]\\s+di)\\s*:?\\s*(\\d+)`,
      `(?:до|под|under|below|max)\\s*(\\d+)\\s*(?:металл${L}|metal|metallo)`,
    ];
    for (const pat of absPatterns) {
      const m = text.match(rx1(pat));
      if (m) {
        const after = text.slice(m.index + m[0].length, m.index + m[0].length + 18);
        if (/^\s*(?:робот|машин|юнит|units?|robots?|шт|pezzi)/.test(after) && !/(?:стоимост|цен|cost|дороже|бюджет|prezzo|costo)/.test(m[0])) continue;
        absCap = parseInt(m[1], 10);
        if (absCap > 0) { limited = true; break; }
      }
    }
    if (/(?:не\s+дороже|по\s+цене|ценой)\s+(?:чем\s+)?(?:сейчас|текущ|теперешн|как\s+сейчас)|same\s+(?:cost|price)|no\s+more\s+expensive\s+than\s+now|non\s+pi[uù]\s+costoso\s+di\s+ora|allo\s+stesso\s+costo/.test(text)) {
      factor = factor == null ? 0 : Math.min(factor, 0); limited = true;
    }
    if (/(?:дешевл${L}|подешевле|дешевле|снизь\s+стоимост|сократи\s+стоимост|сэконом${L}|удешев${L}|cheaper|lower\s+(?:the\s+)?cost|reduce\s+(?:the\s+)?cost|less\s+expensive|cut\s+cost|meno\s+costos[oa]|riduci\s+il\s+costo|pi[uù]\s+economic[oa]|risparmia)/.test(text)) {
      cheaper = true; limited = true;
      factor = factor == null ? -0.05 : Math.min(factor, -0.05);
    } else if (/(?:не\s+увелич${L}|не\s+поднимай|не\s+повышай|без\s+увеличения|без\s+роста|не\s+дорож${L}|do\s+not\s+(?:raise|increase)|don'?t\s+(?:raise|increase)|no\s+cost\s+increase|non\s+aumentare|senza\s+aument)/.test(text) && factor == null && absCap == null) {
      if (/(?:стоимост|цен|бюджет|cost|price|budget|prezzo|costo)/.test(text)) { factor = 0; limited = true; }
    }
  }
  return { factor: noLimit ? null : factor, absCap: noLimit ? null : absCap, cheaper: noLimit ? false : cheaper, limited: noLimit ? false : (limited || factor != null || absCap != null), noLimit };
}

function parseSpeedInfo(text, baselineSpeed) {
  let sacrifice = false, preserve = false, goal = null, minAbs = null, boost = false;
  const sac1 = rx1(`(?:скорост${L}|speed|velocit[aà])[^.;!?]{0,42}?(?:можно\\s+пожертвовать|пожертвовать|жертвовать|не\\s+важн${L}|не\\s+критичн${L}|вторичн${L}|can\\s+suffer|can\\s+be\\s+lower|doesn'?t\\s+matter|not\\s+important|sacrific[a-z]*|pu[oò]\\s+(?:calare|scendere)|non\\s+importa)`);
  const sac2 = rx1(`(?:пожертвовать|жертвовать|жертвуй|sacrifice|give\\s+up|sacrifica|rinuncia)[^.;!?]{0,28}?(?:скорост${L}|speed|velocit[aà])`);
  const sac3 = rx1(`(?:в\\s+ущерб|за\\s+счет|at\\s+the\\s+expense\\s+of|a\\s+scapito\\s+di)\\s+(?:скорост${L}|speed|velocit[aà])`);
  if (sac1.test(text) || sac2.test(text) || sac3.test(text)) sacrifice = true;
  if (!sacrifice) {
    const keep = rx1(`(?:сохрани${L}|сохранить|не\\s+потеряй|не\\s+снижай|не\\s+жертвуй|не\\s+уменьшай|keep|preserve|maintain|mantieni|conserva)[^.;!?]{0,34}?(?:скорост${L}|speed|velocit[aà])`);
    const keep2 = rx1(`(?:скорост${L}|speed|velocit[aà])[^.;!?]{0,20}?(?:сохрани${L}|не\\s+ниже|не\\s+меньше|не\\s+падает|at\\s+least|no\\s+lower\\s+than|almeno|non\\s+scenda)`);
    const boost1 = rx1(`(?:увелич${L}|подними${L}|повысь${L}|поднять|больше|побольше|максимальн${L}|прибавь|add|more|increase|maximi[sz]e|aumenta|pi[uù]|massim[ao])\\s+(?:максимум\\s+)?(?:скорост${L}|speed|velocit[aà])`);
    const boost2 = rx1(`(?:быстрее|пошустрее|ускорь${L}|faster|speed\\s+(?:it\\s+)?up|more\\s+speed|pi[uù]\\s+veloce|acceler[a-z]*)`);
    const absMin = text.match(rx1(`(?:скорост${L}|speed|velocit[aà])[^.;!?]{0,16}?(?:не\\s+ниже|не\\s+меньше|минимум|at\\s+least|min(?:imum)?|almeno|non\\s+inferiore\\s+a)\\s*(\\d+(?:[.,]\\d+)?)`));
    if (absMin) { minAbs = parseFloat(absMin[1].replace(',', '.')); preserve = true; }
    if (keep.test(text) || keep2.test(text)) preserve = true;
    const b1 = boost1.test(text), b2 = boost2.test(text);
    if (b1 || b2) { boost = true; if (!b2) preserve = true; }
    if (preserve && minAbs == null) minAbs = baselineSpeed;
    if (boost) goal = baselineSpeed * 1.07;
  }
  return { sacrifice, preserve, goal, minAbs, boost };
}

function parseFirepowerWish(text) {
  return rx1(`(?:больше|побольше|усиль${L}|увелич${L}|подними${L}|выше|мощнее|сильнее|more|increase|stronger|boost|pi[uù]|aumenta|potenzia)[^.;!?]{0,26}?(?:огн${L}|урон${L}|мощн${L}|дпс|dps|firepower|damage|fire\\s*power|potenza|danno)`).test(text)
    || rx1(`(?:огнев${L}\\s+мощ|урон|дпс|firepower|damage\\s+output|potenza\\s+di\\s+fuoco)[^.;!?]{0,18}?(?:больше|выше|увелич|increase|more|pi[uù]|aumenta)`).test(text);
}

function parseArmorWish(text) {
  return rx1(`(?:больше|побольше|усиль${L}|увелич${L}|подними${L}|крепче|прочнее|тяжелее|живучее|more|increase|stronger|tougher|pi[uù]|aumenta|rinforza)[^.;!?]{0,26}?(?:брон${L}|защит${L}|живуч${L}|armou?r|armatura|corazza)`).test(text)
    || rx1(`(?:живуч${L}|брон${L})[^.;!?]{0,18}?(?:больше|выше|крепче|increase|more|pi[uù])`).test(text);
}

export { parseCostInfo, parseSpeedInfo };

// ------------------------------------------------------- reply composition
function fmtNum(n, lang = 'ru') {
  const r = Math.round((Number(n) || 0) * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1).replace('.', lang === 'en' ? '.' : ',');
}
const COST_WORDS = {
  ru: { metal: 'металла', comp: 'компонентов', crystal: 'кристаллов' },
  en: { metal: 'metal', comp: 'components', crystal: 'crystals' },
  it: { metal: 'metallo', comp: 'componenti', crystal: 'cristalli' },
};
function fmtCost(lang, cost) {
  const parts = [];
  const words = COST_WORDS[lang] || COST_WORDS.ru;
  for (const k of COST_KEYS) {
    const v = Math.round(cost[k] || 0);
    if (v > 0) parts.push(v + ' ' + words[k]);
  }
  return parts.length ? parts.join(' · ') : '0 ' + words.metal;
}
function fmtMissing(lang, missing) {
  const parts = [];
  const words = COST_WORDS[lang] || COST_WORDS.ru;
  for (const k of COST_KEYS) if (missing && missing[k] > 0) parts.push(Math.ceil(missing[k]) + ' ' + words[k]);
  return parts.join(', ');
}
function designName(lang, cfg) {
  return `${partName(lang, 'weapon', cfg.weapon)} · ${partName(lang, 'chassis', cfg.chassis)}`;
}
function localizeError(lang, error, extra = {}) {
  if (error === 'resources') return t(lang, 'err.resources', { list: fmtMissing(lang, extra.missing) });
  if (error === 'pop_full') return t(lang, 'err.pop_full');
  if (error === 'queue_full') return t(lang, 'err.queue_full');
  if (error === 'invalid_design') return t(lang, 'err.invalid_design');
  return t(lang, 'err.' + error);
}

// ------------------------------------------------------ design enumeration
function allowedOptions(game, teamId) {
  const opts = game.catalogOpts(teamId);
  const out = {};
  for (const kind of PART_KINDS) out[kind] = PART_CATALOG[kind].filter((p) => partAllowed(kind, p, opts).ok).map((p) => p.id);
  return out;
}
function lockedInfo(game, teamId, kind, id) {
  const part = PART_CATALOG[kind].find((p) => p.id === id);
  if (!part) return null;
  const a = partAllowed(kind, part, game.catalogOpts(teamId));
  return a.ok ? null : { code: a.code, part };
}
const FALLBACK = {
  chassis: { medium: 'light', heavy: 'light', light: 'light' },
  armor: { reactive: 'reinforced', reinforced: 'light', light: 'light' },
  weapon: { railgun: 'long_cannon', plasma: 'long_cannon', long_cannon: 'autocannon', autocannon: 'autocannon' },
  drive: { forced: 'standard', standard: 'standard' },
};

function chooseConfig(game, teamId, requested, ctx) {
  const team = game.teams[teamId];
  const baselineCfg = { ...team.design };
  const baseline = team.blueprintStats || computeStats(baselineCfg, game.catalogOpts(teamId)).stats;
  const options = allowedOptions(game, teamId);
  const desired = {}, fallback = {}, locked = [];
  for (const kind of PART_KINDS) {
    const id = requested[kind];
    if (!id) continue;
    if (options[kind].includes(id)) desired[kind] = id;
    else {
      const info = lockedInfo(game, teamId, kind, id);
      locked.push({ kind, id, code: info ? info.code : 'part_locked', part: info ? info.part : null });
      const fb = FALLBACK[kind] && FALLBACK[kind][id];
      if (fb && options[kind].includes(fb) && fb !== baselineCfg[kind]) fallback[kind] = fb;
    }
  }
  // Locked equipment: also offer the nearest available upgrade as a compromise.
  if (locked.some((x) => x.kind === 'armor') && !desired.armor && !fallback.armor && options.armor.includes('reinforced') && baselineCfg.armor !== 'reinforced') fallback.armor = 'reinforced';
  if (locked.some((x) => x.kind === 'weapon') && !desired.weapon && !fallback.weapon && options.weapon.includes('long_cannon') && baselineCfg.weapon !== 'long_cannon') fallback.weapon = 'long_cannon';

  let costCap = null;
  if (ctx.costInfo.absCap != null) costCap = ctx.costInfo.absCap;
  if (ctx.costInfo.factor != null) {
    const byFactor = baseline.cost.metal * (1 + ctx.costInfo.factor);
    costCap = costCap == null ? byFactor : Math.min(costCap, byFactor);
  }
  const speedMin = ctx.speedInfo.minAbs != null ? ctx.speedInfo.minAbs : null;
  const speedGoal = ctx.speedInfo.goal;

  let best = null, bestScore = -Infinity, bestStats = null;
  for (const ch of options.chassis) for (const ar of options.armor) for (const we of options.weapon) for (const dr of options.drive) {
    const cfg = { chassis: ch, armor: ar, weapon: we, drive: dr };
    const res = computeStats(cfg, game.catalogOpts(teamId));
    if (!res.ok) continue;
    const st = res.stats;
    let score = 0;
    for (const kind of PART_KINDS) {
      if (desired[kind]) { if (cfg[kind] === desired[kind]) score += 260; else score -= 5000; }
      else if (fallback[kind] && cfg[kind] === fallback[kind]) score += 46;
      else if (cfg[kind] === baselineCfg[kind]) score += 9;
      else score -= 2.5;
    }
    if (desired.armor && cfg.armor === desired.armor) score += (st.armor - baseline.armor) * 0.15 + (st.hp - baseline.hp) * 0.05;
    if (ctx.armorWish && !desired.armor && !fallback.armor) score += (st.armor - baseline.armor) * 0.55 + (st.hp - baseline.hp) * 0.12;
    if (ctx.fireWish) score += (st.dps - baseline.dps) * 2.2 + (st.range - baseline.range) * 0.9;
    if (ctx.speedInfo.boost && !desired.drive) score += (st.speed - baseline.speed) * 5.5;
    if (costCap != null) {
      if (st.cost.metal > costCap + 0.001) {
        score -= 8000 + 30000 * ((st.cost.metal - costCap) / Math.max(1, costCap));
      } else {
        score += 22 + 14 * ((costCap - st.cost.metal) / Math.max(1, costCap));
        if (ctx.costInfo.cheaper) score += 60 * ((baseline.cost.metal - st.cost.metal) / Math.max(1, baseline.cost.metal));
      }
    }
    if (speedMin != null) {
      if (st.speed < speedMin - 0.015) score -= 1300 + 7000 * ((speedMin - st.speed) / Math.max(0.1, speedMin));
      else score += 26;
    }
    if (speedGoal != null) {
      if (st.speed >= speedGoal - 0.015) score += 24;
      else score -= 55 * ((speedGoal - st.speed) / Math.max(0.1, speedGoal));
    }
    score -= st.cost.metal * 0.012;
    score += (st.powerOut - st.powerNeed) * 0.01;
    if (score > bestScore) { bestScore = score; best = cfg; bestStats = st; }
  }
  if (!best) { best = baselineCfg; bestStats = baseline; }
  return { config: best, stats: bestStats, baseline, baselineCfg, desired, fallback, locked, costCap, speedMin, speedGoal, armorWish: ctx.armorWish, fireWish: ctx.fireWish };
}

export function describeDesignPreview(game, pending, lang) {
  const p = pending.preview;
  const info = pending.info;
  const base = p.baseline, next = p.stats;
  const cfg = p.config, bcfg = info.baselineCfg;
  let reply = t(lang, 'reply.head');
  const lockedMsgs = [];
  for (const lk of info.locked) {
    const why = lk.code === 'lab_required' ? t(lang, 'reply.lockedWhyLab') : t(lang, 'reply.lockedWhyLevel', { n: lk.part ? lk.part.unlockLevel : '?' });
    lockedMsgs.push(t(lang, 'reply.lockedPart', { part: partName(lang, lk.kind, lk.id), why }));
  }
  if (lockedMsgs.length) reply += lockedMsgs.join(' ') + ' ';

  const changes = [];
  for (const kind of PART_KINDS) {
    if (cfg[kind] !== bcfg[kind]) changes.push(`${partName(lang, kind, bcfg[kind])} → ${partName(lang, kind, cfg[kind])}`);
  }
  const changed = changes.length > 0;
  if (info.launchOnly && !changed) {
    reply += t(lang, 'reply.launchOnly', { name: designName(lang, cfg) }) + ' ';
  } else if (changed) {
    reply += t(lang, 'reply.changePrefix') + changes.join('; ') + '. ';
  } else {
    reply += t(lang, 'reply.noChange', { name: designName(lang, cfg) }) + ' ';
  }

  const effects = [];
  const speedPct = ((next.speed - base.speed) / base.speed) * 100;
  if (Math.abs(speedPct) >= 0.6) effects.push(t(lang, 'reply.effectSpeed', { sign: speedPct > 0 ? '+' : '-', pct: Math.abs(Math.round(speedPct)) }));
  const armorDelta = next.armor - base.armor;
  if (armorDelta !== 0) effects.push(t(lang, 'reply.effectArmor', { sign: armorDelta > 0 ? '+' : '-', delta: Math.abs(armorDelta) }));
  const dpsDelta = next.dps - base.dps;
  if (dpsDelta !== 0) effects.push(t(lang, 'reply.effectDps', { sign: dpsDelta > 0 ? '+' : '-', delta: fmtNum(Math.abs(dpsDelta), lang) }));
  const costPct = ((next.cost.metal - base.cost.metal) / base.cost.metal) * 100;
  if (Math.abs(costPct) >= 0.6) effects.push(t(lang, 'reply.effectCost', { sign: costPct > 0 ? '+' : '-', pct: Math.abs(Math.round(costPct)) }));
  const timeDelta = next.buildTime - base.buildTime;
  if (Math.abs(timeDelta) >= 0.3) effects.push(t(lang, 'reply.effectTime', { sign: timeDelta > 0 ? '+' : '-', delta: Math.abs(Math.round(timeDelta * 10) / 10) }));
  if (effects.length) reply += effects.join(', ') + '. ';

  if (info.costCap != null) {
    if (next.cost.metal > info.costCap + 0.01) reply += t(lang, 'reply.constraintCostFail', { cap: fmtNum(info.costCap, lang), cost: fmtNum(next.cost.metal, lang) }) + ' ';
    else reply += t(lang, 'reply.constraintCost', { cap: fmtNum(info.costCap, lang) }) + '. ';
  }
  if (info.speedMin != null) {
    if (next.speed < info.speedMin - 0.015) reply += t(lang, 'reply.constraintSpeedFail', { min: fmtNum(info.speedMin, lang), got: fmtNum(next.speed, lang) }) + ' ';
    else reply += t(lang, 'reply.constraintSpeed', { min: fmtNum(info.speedMin, lang) }) + '. ';
  }
  if (info.speedGoal != null && info.speedMin == null && next.speed < info.speedGoal - 0.05) {
    reply += t(lang, 'reply.speedGoalFail', { goal: fmtNum(info.speedGoal, lang) }) + ' ';
  }
  const unmetDesired = PART_KINDS.filter((k) => info.desired[k] && cfg[k] !== info.desired[k]);
  const usedFallback = PART_KINDS.filter((k) => info.fallback[k] && cfg[k] === info.fallback[k]);
  if (usedFallback.length) {
    reply += t(lang, 'reply.compromise', { parts: usedFallback.map((k) => partName(lang, k, cfg[k])).join('; ') }) + ' ';
  } else if (unmetDesired.length && !info.launchOnly) {
    reply += t(lang, 'reply.unmet', {
      parts: unmetDesired.map((k) => partName(lang, k, info.desired[k])).join('; '),
      cfg: designName(lang, cfg),
    }) + ' ';
  }
  if (!p.affordable) reply += t(lang, 'reply.notAfford', { list: fmtMissing(lang, p.missing) });
  else reply += t(lang, 'reply.afford', { n: p.count, cost: fmtCost(lang, p.totalCost), time: Math.max(1, Math.round(p.totalTime)) });
  return reply;
}

export function makeDesignPending(game, lang, count, requested, ctx, launchOnly = false) {
  const chosen = chooseConfig(game, 'player', requested, ctx);
  const preview = game.previewDesign('player', chosen.config, count);
  if (!preview.ok) return { kind: 'design', pending: null, reply: t(lang, 'err.invalid_design'), action: null, applied: false };
  const info = {
    baselineCfg: chosen.baselineCfg, desired: chosen.desired, fallback: chosen.fallback, locked: chosen.locked,
    costCap: chosen.costCap, speedMin: chosen.speedMin, speedGoal: chosen.speedGoal, launchOnly,
  };
  const pending = { preview, info, action: { type: 'design_batch', config: chosen.config, count } };
  pending.reply = describeDesignPreview(game, pending, lang);
  return { kind: 'design', pending, reply: pending.reply, action: pending.action, applied: false, info };
}

export function confirmDesign(game, pending, lang) {
  if (!pending) return { ok: false, reply: t(lang, 'agent.cancelled') };
  const p = pending.preview;
  const res = game.queueBatch('player', p.config, p.count);
  if (!res.ok) {
    let msg;
    if (res.error === 'resources') msg = t(lang, 'reply.notAfford', { list: fmtMissing(lang, res.missing || p.missing) });
    else msg = localizeError(lang, res.error);
    return { ok: false, reply: msg, error: res.error };
  }
  const reply = t(lang, 'reply.queued', { n: p.count, name: designName(lang, p.config), time: Math.max(1, Math.round(res.totalTime)) });
  return { ok: true, reply, result: res };
}

// ---------------------------------------------------------- non-design
const BUILDING_PATTERNS = [
  ['artillery', `артиллер${L}|гаубиц${L}|artillery|howitzer|artiglieria|obice`],
  ['generator', `электростанц${L}|энергостанц${L}|генератор${L}|generator|power\\s*plant|centrale\\s+elettrica|generatore`],
  ['factory', `завод${L}|фабрик${L}|factory|fabbrica`],
  ['repair', `ремонтн${L}\\s+(?:док${L}|станц${L}|цех${L}|пункт${L}|баз${L})|ремонтн${L}|repair\\s*(?:dock|bay|station)|officina\\s+di\\s+riparazione|riparazione`],
  ['forward', `передов${L}\\s+(?:пункт${L}|пост${L}|баз${L})|пункт${L}\\s+при[её]ма|forward\\s+(?:post|base|station)|outpost|avamposto|posto\\s+avanzato`],
  ['radar', `радар${L}|radar`],
  ['lab', `лаборатор${L}|lab(?:oratory)?|laborator${L}`],
  ['turret', `турел${L}|turret|torretta`],
];
function matchBuilding(text) {
  let best = null, bestIndex = Infinity;
  for (const [id, pat] of BUILDING_PATTERNS) {
    const m = text.match(rx1(pat));
    if (m && m.index < bestIndex) { bestIndex = m.index; best = id; }
  }
  return best;
}
function parsePlace(text) {
  if (/(?:север|north|nord)/.test(text)) return 'north';
  if (/(?:юг|south|sud)/.test(text)) return 'south';
  if (/(?:передов|на\s+фронт|forward|front|avanti|avamposto)/.test(text)) return 'forward';
  if (/(?:у\s+баз|около\s+баз|возле\s+баз|при\s+баз|at\s+(?:the\s+)?base|near\s+(?:the\s+)?base|alla\s+base|vicino\s+alla\s+base|in\s+base)/.test(text)) return 'base';
  return null;
}

function isRangedPhrase(text) {
  return rx1(`(?:дальнобойн${L}\\s+атак${L}|атак${L}\\s+с\\s+дистанц${L}|держи${L}\\s+дистанц${L}|с\\s+дистанц${L}|дистанц${L}\\s+огон${L}|обстрел${L}\\s+издалека|ranged\\s+attack|attack\\s+from\\s+(?:range|distance)|keep\\s+(?:our\\s+|the\\s+)?distance|kite|stand[\\s-]?off|attacco\\s+a\\s+distanza|manteniamo\\s+le\\s+distanze|tieni\\s+la\\s+distanza)`).test(text);
}

function applyTactic(game, text, lang, prev) {
  const current = game.teams.player;
  const prevStance = current.stance, prevFocus = current.focus;
  let stance = null;
  const isRetreat = rx1(`(?:отступ${L}|отход${L}|отходи${L}|отведи${L}|назад\\s+к\\s+базе|retreat|fall\\s*back|pull\\s*back|withdraw|ritir${L}|ripieg${L})`).test(text)
    || (/(?:ремонт|repair|ripara)/.test(text) && /(?:отступ|отход|retreat|withdraw|ritir)/.test(text));
  const isRanged = isRangedPhrase(text);
  const gatherWord = rx1(`(?:добытчик${L}|шахтер${L}|рабоч${L}|gatherer${L}|worker${L}|miner${L}|harvest${L}|estrattor${L}|opera[io]|minator${L})`).test(text);
  const attackVerb = rx1(`(?:атак${L}|уничтож${L}|убива${L}|убей|убить|дави${L}|режь|охот${L}|прикажи${L}|raid|hunt${L}|attack${L}|kill${L}|destroy${L}|attacc${L}|distrugg${L}|uccid${L}|cacci${L}|elimina${L})`).test(text);
  const focusVerb = rx1(`(?:сосредоточ${L}|нацель${L}|направ${L}|фокус${L}|focus${L}|concentra${L}|target${L}|цель${L}|огонь\\s+по|fire\\s+on|fuoco\\s+su|punt[ao]\\s+su)`).test(text);
  const hqWord = rx1(`(?:штаб${L}|командн${L}\\s+(?:центр${L}|пункт${L})|hq|headquarter${L}|quartier\\s+generale)`).test(text);
  const buildingWord = rx1(`(?:здани${L}|постройк${L}|строен${L}|турел${L}|завод${L}|building${L}|structure${L}|factory|turret|edifici${L}|torretta${L}|fabbrica)`).test(text);
  if (isRetreat) stance = 'retreat';
  else if (isRanged) stance = 'ranged';
  else if (gatherWord && (attackVerb || focusVerb)) stance = 'hunt';
  else if (rx1(`(?:оборон${L}|держ${L}\\s+(?:оборон${L}|позиц${L}|баз${L}|точк${L}|рубеж${L})|защищай${L}|держись|hold\\s+(?:the\\s+)?(?:base|position|line|ground)|defend|stand\\s+ground|difend${L}|tieni\\s+la\\s+posizione|mantieni\\s+la\\s+posizione)`).test(text)) stance = 'defend';
  else if (attackVerb || rx1(`(?:наступа${L}|в\\s+атаку|иди\\s+впер[её]д|впер[её]д|штурм${L}|прорыва${L}|advance|push|charge|all[\\s-]?out|avanza|assalto|avanti|carica)`).test(text)) stance = 'advance';

  let focus = null;
  if (gatherWord && (attackVerb || focusVerb)) focus = 'gatherers';
  else if (hqWord && (attackVerb || focusVerb)) focus = 'hq';
  else if (buildingWord && (attackVerb || focusVerb)) focus = 'buildings';
  if (!stance && !focus) return null;
  if (!stance) stance = prevStance;
  if (stance === 'hunt') focus = 'gatherers';
  else if (stance === 'retreat' || stance === 'defend') focus = null;
  else if (!focus && (stance === 'advance' || stance === 'ranged')) {
    // "Сосредоточь огонь на штабе" changes only the focus; pure stance commands clear it.
    if (!(focusVerb && prevFocus && (prevStance === stance || prevStance === 'defend') && attackVerb === false)) focus = null;
  }
  const result = game.setStance('player', stance, focus);
  if (!result.ok) return null;
  const same = prevStance === stance && (prevFocus || null) === (focus || null);
  let reply = t(lang, same ? 'reply.tacticSame' : 'reply.tacticSet', {
    stance: t(lang, 'stance.' + stance), focus: t(lang, 'focus.' + (focus || 'none')),
  });
  // Commander recon summary: radar gives exact enemy numbers and current factory build;
  // without radar only spotted enemies are counted (never the true hidden army).
  const radar = current.buildings.some((b) => b.built && !b.dead && b.type === 'radar');
  const enemyTeam = game.teams.enemy;
  if (radar) {
    const allEnemy = game.units.filter((u) => u.team === 'enemy' && !u.dead).length;
    const job = enemyTeam.queue[0];
    const model = job ? designName(lang, job.config) : t(lang, 'reply.reconIdle');
    reply += ' ' + t(lang, 'reply.reconRadar', { count: allEnemy, model });
  } else {
    const seen = game.units.filter((u) => u.team === 'enemy' && !u.dead && game.canSeePoint('player', u.x, u.y)).length;
    const last = current._lastContactTime != null ? Math.max(0, Math.round(game.time - current._lastContactTime)) : Math.round(game.time);
    reply += ' ' + t(lang, 'reply.reconSpotted', { count: seen, ago: last });
  }
  return { kind: 'tactic', reply, action: { type: 'tactic', stance, focus }, applied: !same, same };
}

// --------------------------------------------------------------- main entry
export function handleCommand(game, rawText, opts = {}) {
  const lang = opts.lang || 'ru';
  const text = normText(rawText);
  const team = game.teams.player;
  const base = { raw: String(rawText || ''), lang };
  if (!text) return { ...base, kind: 'unknown', applied: false, reply: t(lang, 'reply.needDesign'), action: null };

  if (/^(?:отмена|отмени|отменить|cancel|annulla|annullare)$/.test(text)) {
    return { ...base, kind: 'cancel_pending', applied: false, reply: t(lang, 'agent.cancelled'), action: null };
  }

  // 1. Crystal reserve.
  if (/(?:резерв|запас|оставляй|держать|reserve|riserva)[^.;!?]{0,28}?(?:кристалл|crystal|cristall)/.test(text) && !/(?:построй|построить|build|costruisci)/.test(text)) {
    const zero = /(?:не\s+добыва|без\s+кристалл|0\s*кристалл|ноль\s+кристалл|no\s+crystal|zero\s+crystal|nessun\s+cristall|non\s+estrarre)/.test(text);
    const m = text.match(/(\d+)/);
    const value = zero ? 0 : (m ? parseInt(m[1], 10) : 35);
    const res = game.setCrystalReserve('player', value);
    if (!res.ok) return { ...base, kind: 'reserve', applied: false, reply: t(lang, 'err.no_crystals'), action: { type: 'set_crystal_reserve', value } };
    return { ...base, kind: 'reserve', applied: true, reply: t(lang, 'reply.reserveSet', { n: res.reserve }), action: { type: 'set_crystal_reserve', value: res.reserve } };
  }

  // 2. Cancel construction.
  if (/(?:отмени|отменить|снеси|разбери|cancel|annulla|annullare)[^.;!?]{0,28}?(?:стройк|каркас|строительств|construction|scaffold|cantiere)/.test(text) && !/(?:выпуск|парти|batch|design|проект)/.test(text)) {
    const b = team.buildings.filter((x) => !x.built && !x.dead).sort((a, c) => c.x - a.x)[0];
    if (!b) return { ...base, kind: 'cancel_build', applied: false, reply: t(lang, 'reply.noBuilds'), action: { type: 'cancel_construction' } };
    const res = game.cancelConstruction(b.id, 'player');
    if (!res.ok) return { ...base, kind: 'cancel_build', applied: false, reply: localizeError(lang, res.error), action: { type: 'cancel_construction' } };
    game.toast('toast.buildCancelled', {}, 'info');
    return { ...base, kind: 'cancel_build', applied: true, reply: t(lang, 'reply.buildCancelled', { refund: fmtCost(lang, res.refund) }), action: { type: 'cancel_construction', building: b.type } };
  }

  // 3. Hire a gatherer.
  if (/(?:найми|нанять|наймите|купи|добавь|возьми|hire|recruit|assumi|assumere|recluta)[^.;!?]{0,28}?(?:добытчик|шахтер|рабоч|gatherer|worker|miner|harvester|estrattore|operaio)/.test(text)
    || /(?:нужен|нужны|дай|give\s+me|need|serve|voglio)[^.;!?]{0,20}?(?:добытчик|gatherer|estrattore)/.test(text)) {
    const res = game.queueGatherer('player');
    if (!res.ok) return { ...base, kind: 'hire', applied: false, reply: localizeError(lang, res.error), action: { type: 'hire_gatherer' } };
    game.toast('toast.gathererHired', {}, 'info');
    return { ...base, kind: 'hire', applied: true, reply: t(lang, 'reply.hired'), action: { type: 'hire_gatherer' } };
  }

  // 4. Order a building.
  const buildVerb = rx1(`(?:построй${L}|построить|постройте|строить|возведи${L}|сооруди${L}|закажи${L}\\s+каркас|build|construct|erect|costruisci|edifica|realizza)`).test(text)
    || /(?:поставь|установи|возведи)\s+(?:новую\s+|новый\s+)?(?:турель|электростанц|генератор|радар|лаборатор|завод|ремонтн|передов|артиллер)/.test(text);
  if (buildVerb) {
    const type = matchBuilding(text);
    const place = parsePlace(text);
    const doubleCrew = rx1(`(?:двумя|двух|два|парой|бригадой\\s+из\\s+двух)\\s+(?:добытчик${L}|рабоч${L}|шахтер${L})|двумя\\s+рабочими|two\\s+(?:gatherers|workers|robots)|double\\s+crew|due\\s+(?:estratti|operai|robot)|in\\s+due|coppia`).test(text);
    const workers = doubleCrew ? 2 : 1;
    const action = { type: 'build', building: type, place: place || 'auto', workers };
    if (!type) return { ...base, kind: 'build', applied: false, reply: t(lang, 'err.unknown_building'), action };
    const res = game.orderBuild('player', type, { place: place || undefined, workers });
    if (!res.ok) return { ...base, kind: 'build', applied: false, reply: localizeError(lang, res.error, res), action };
    let reply = t(lang, 'reply.buildOk', { building: buildingName(lang, type), x: Math.round(res.building.x), y: Math.round(res.building.y), workers: res.workers });
    if (res.workers === 2) reply += ' ' + t(lang, 'reply.buildWorkers2');
    if (res.workers === 0) reply += ' ' + t(lang, 'reply.buildNoWorker');
    return { ...base, kind: 'build', applied: true, reply, action, builtId: res.building.id };
  }

  // 5. Tactical phrases are checked before design so "ranged attack" is not read as a cannon order.
  const rangedPhrase = isRangedPhrase(text);
  const hasWeaponNoun = /(?:пушк|оруди|cannon|gun|cannone|artiglier|турел|turret|armou?r|armatura|брон|шасси|chassis|scafo|привод|drive|motore)/.test(text);
  if (rangedPhrase && !hasWeaponNoun) {
    const tac = applyTactic(game, text, lang, team.stance);
    if (tac) {
      if (tac.applied) game.toast('toast.tactic', { stance: t(lang, 'stance.' + tac.action.stance) }, 'info');
      return { ...base, ...tac };
    }
  }

  // 6. Engineering / design order.
  const requested = parseRequestedParts(text);
  const hasDesired = Object.keys(requested).length > 0;
  const costInfo = parseCostInfo(text);
  const speedInfo = parseSpeedInfo(text, team.blueprintStats ? team.blueprintStats.speed : 7.3);
  const fireWish = parseFirepowerWish(text);
  const armorWish = parseArmorWish(text);
  const designTrigger = hasDesired || costInfo.limited || speedInfo.sacrifice || speedInfo.preserve || speedInfo.boost || fireWish || armorWish
    || rx1(`(?:стоимост${L}|бюджет${L}|дешев${L}|дешевл${L}|настро${L}\\s+чертеж|доработ${L}|перепроект${L}|спроект${L}|cost|budget|cheaper|redesign|engineer|progetta|progettare|costo|prezzo|cambiare\\s+progetto)`).test(text);
  const launchOnly = !designTrigger && rx1(`(?:собери|выпусти|произведи|запусти|начни\\s+производство|нужна\\s+партия|build\\s+(?:a\\s+)?batch|produce|assemble|start\\s+production|produci|lancia|avvia\\s+la\\s+produzione)`).test(text);
  if (designTrigger || launchOnly) {
    const count = parseBatchCount(text, opts.batchCount || 1);
    const ctx = { text, costInfo, speedInfo, fireWish, armorWish };
    const out = makeDesignPending(game, lang, count, requested, ctx, launchOnly);
    return { ...base, kind: out.kind, applied: false, reply: out.reply, pending: out.pending, action: out.action, info: out.info };
  }

  // 7. Tactical order.
  const tac = applyTactic(game, text, lang, team.stance);
  if (tac) {
    if (tac.applied) game.toast('toast.tactic', { stance: t(lang, 'stance.' + tac.action.stance) }, 'info');
    return { ...base, ...tac };
  }

  return { ...base, kind: 'unknown', applied: false, reply: t(lang, 'reply.needDesign'), action: null };
}

export { designName, fmtCost, fmtMissing, localizeError };
