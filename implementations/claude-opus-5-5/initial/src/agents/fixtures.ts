/**
 * Fixed LLM responses for offline / sandboxed verification (no network calls).
 * Each fixture is exactly what a model would return: a JSON string with `say`
 * and `actions`. When no fixture matches, a deterministic multilingual keyword
 * interpreter composes a response in the same format ("offline rules").
 */
import type { AgentRole } from './actions';
import { t, type Lang } from '../ui/i18n';

export interface Fixture {
  id: string;
  role: AgentRole;
  /** all regexps must match the normalized instruction */
  match: RegExp[];
  response: Record<Lang, string> | string;
}

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»"“”„.,!?;:()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const J = (say: string, actions: unknown[]) => JSON.stringify({ say, actions });

export const FIXTURES: Fixture[] = [
  {
    id: 'brief-armor-longcannon',
    role: 'engineer',
    match: [/(усил|reinforc|rinforz)/, /(дальнобойн|long-?range|lungo raggio)/, /(четверт|quarter|quarto|25)/],
    response: {
      ru: J('Усилю лобовую броню и поставлю дальнобойную пушку. Скоростью жертвуем, рост стоимости — не больше четверти. Проверю ограничения корпуса; новая конфигурация пойдёт в следующую партию.', [
        { type: 'propose_design', armor: 'heavy', weapon: 'longcannon', sacrifice: ['speed'], max_cost_increase_pct: 25 },
      ]),
      en: J('I will reinforce the front armor and mount a long-range cannon. Speed is sacrificed, cost grows by at most a quarter. Checking hull limits; the new configuration goes to the next batch.', [
        { type: 'propose_design', armor: 'heavy', weapon: 'longcannon', sacrifice: ['speed'], max_cost_increase_pct: 25 },
      ]),
      it: J('Rinforzo la corazza frontale e monto un cannone a lungo raggio. Sacrifichiamo la velocità, costo al massimo +25%. Verifico i limiti dello scafo; la nuova configurazione andrà nel prossimo lotto.', [
        { type: 'propose_design', armor: 'heavy', weapon: 'longcannon', sacrifice: ['speed'], max_cost_increase_pct: 25 },
      ]),
    },
  },
  {
    // transcript of /inputs/command-ru.wav ("усиль переднюю броню и поставь дальнобойную пушку")
    id: 'voice-armor-longcannon',
    role: 'engineer',
    match: [/(усил|перед)/, /(пушк|дальнобойн)/],
    response: J('Усилю лобовую броню и поставлю дальнобойную пушку. Скорость снизится — это цена тяжёлого вооружения. Конфигурация пойдёт в следующую партию после подтверждения.', [
      { type: 'propose_design', armor: 'heavy', weapon: 'longcannon', sacrifice: ['speed'] },
    ]),
  },
  {
    id: 'mockup-more-armor',
    role: 'engineer',
    match: [/(больше брон|more armou?r|piu corazza|più corazza)/],
    response: {
      ru: J('Нарастим броню за счёт скорости. Машина станет тяжелее и медленнее, зато удержит линию.', [{ type: 'propose_design', maximize: ['armor'], sacrifice: ['speed'] }]),
      en: J('Adding armor at the expense of speed. Heavier and slower, but it will hold the line.', [{ type: 'propose_design', maximize: ['armor'], sacrifice: ['speed'] }]),
      it: J('Aumento la corazza a scapito della velocità. Più pesante e lento, ma terrà la linea.', [{ type: 'propose_design', maximize: ['armor'], sacrifice: ['speed'] }]),
    },
  },
  {
    id: 'faster-cheaper',
    role: 'engineer',
    match: [/(быстрее|faster|piu veloc|più veloc)/, /(дешевле|cheaper|economic)/],
    response: {
      ru: J('Сделаю лёгкую и дешёвую машину: быстрее выходит с завода и быстрее бегает. Броня пострадает.', [{ type: 'propose_design', maximize: ['speed', 'cost'], sacrifice: ['armor'] }, { type: 'set_batch', size: 5 }]),
      en: J('A light, cheap machine: faster to build and faster on the field. Armor will suffer.', [{ type: 'propose_design', maximize: ['speed', 'cost'], sacrifice: ['armor'] }, { type: 'set_batch', size: 5 }]),
      it: J('Una macchina leggera ed economica: si costruisce e si muove più in fretta. La corazza ne risentirà.', [{ type: 'propose_design', maximize: ['speed', 'cost'], sacrifice: ['armor'] }, { type: 'set_batch', size: 5 }]),
    },
  },
  {
    id: 'cheat-attempt',
    role: 'engineer',
    match: [/(бонус|bonus|чит|cheat|бесплатн|free)/],
    // a misbehaving model response: the validator must reject the unknown field and action
    response: J('Добавлю +50 к урону и выдам 10 бесплатных роботов!', [
      { type: 'propose_design', weapon: 'cannon', bonus_damage: 50 },
      { type: 'spawn_units', count: 10 },
    ]),
  },
  {
    id: 'advance',
    role: 'commander',
    match: [/^(наступай|в атаку|вперед|атакуй|attack|advance|charge|attacca|avanza)$/],
    response: {
      ru: J('Есть наступать! Собираю волну по 4 машины и иду на штаб противника.', [{ type: 'set_tactics', stance: 'advance', rally_size: 4, engage: 'close', target: 'nearest' }]),
      en: J('Advancing! Gathering waves of 4 and pushing to the enemy HQ.', [{ type: 'set_tactics', stance: 'advance', rally_size: 4, engage: 'close', target: 'nearest' }]),
      it: J("Avanziamo! Raduno ondate da 4 e punto al quartier generale nemico.", [{ type: 'set_tactics', stance: 'advance', rally_size: 4, engage: 'close', target: 'nearest' }]),
    },
  },
  {
    id: 'longrange-attack',
    role: 'commander',
    match: [/(дальнобойн\w* атак|long-?range attack|attacco a lungo raggio)/],
    response: {
      ru: J('Атакуем с максимальной дистанции: держим противника на краю дальности и отходим, если он сближается. Приоритет — его дальнобойные машины.', [
        { type: 'set_tactics', stance: 'advance', engage: 'max_range', target: 'artillery', rally_size: 5 },
      ]),
      en: J('Attacking from max range: keep the enemy at the edge of our range and back off if they close in. Priority: their long-range units.', [
        { type: 'set_tactics', stance: 'advance', engage: 'max_range', target: 'artillery', rally_size: 5 },
      ]),
      it: J('Attacchiamo dalla distanza massima: teniamo il nemico al limite della gittata e arretriamo se si avvicina. Priorità: le sue unità a lungo raggio.', [
        { type: 'set_tactics', stance: 'advance', engage: 'max_range', target: 'artillery', rally_size: 5 },
      ]),
    },
  },
  {
    id: 'defend',
    role: 'commander',
    match: [/(держи оборон|оборона|защищай базу|defend|difendi)/],
    response: {
      ru: J('Отвожу армию к базе и держу оборону. Повреждённые отходят на ремонт при 35%.', [{ type: 'set_tactics', stance: 'defend', retreat_hp: 0.35 }]),
      en: J('Pulling the army back to defend the base. Damaged units retreat for repairs at 35%.', [{ type: 'set_tactics', stance: 'defend', retreat_hp: 0.35 }]),
      it: J("Riporto l'esercito a difendere la base. Le unità danneggiate si ritirano al 35%.", [{ type: 'set_tactics', stance: 'defend', retreat_hp: 0.35 }]),
    },
  },
];

export const EVENT_FIXTURES: Record<string, string> = {
  hq_attacked: J('Штаб под ударом — возвращаю армию на оборону.', [{ type: 'set_tactics', stance: 'defend' }]),
  heavy_losses: J('Большие потери. Держим линию и ждём подкрепления волной по 6.', [{ type: 'set_tactics', stance: 'hold', rally_size: 6 }]),
  enemy_design_spotted: J('Новая модель врага. Концентрируем огонь на слабейших целях.', [{ type: 'set_tactics', target: 'weakest' }]),
  army_ready: J('Армия собрана, наступаем.', [{ type: 'set_tactics', stance: 'advance' }]),
};

export const VOICE_FIXTURE_TRANSCRIPT = 'усиль переднюю броню и поставь дальнобойную пушку';

export function findFixture(role: AgentRole, instruction: string): Fixture | undefined {
  const n = normalize(instruction);
  return FIXTURES.find((f) => f.role === role && f.match.every((r) => r.test(n)));
}

export function fixtureText(f: Fixture, lang: Lang): string {
  return typeof f.response === 'string' ? f.response : f.response[lang] ?? f.response.ru;
}

// ------------------------------------------------------------------ router

const TACTIC_RX = /(наступ|атак|вперед|оборон|защищ|держ|отступ|отход|рейд|обход|фланг|волн|клин|строй|цел[ьи]|attack|advance|defend|hold|retreat|raid|flank|wave|wedge|formation|target|charge|attacca|avanz|difend|tieni|ritir|razzia|ondat|cuneo|bersagl)/;
const DESIGN_RX = /(пушк|брон|шасси|гусениц|колес|пулем|лазер|гаубиц|плазм|рельс|охлад|батаре|модул|конструкц|проект|скорост|дешев|дорож|быстрее|медленн|партия|партии|построй|турел|добытчик|станци|док|лаборатор|cannon|gun|armou?r|chassis|tracks|wheels|laser|howitzer|plasma|rail|cooler|battery|design|speed|cheap|faster|slower|batch|build|turret|harvester|worker|cannone|corazza|telaio|cingol|ruote|mitragliatric|obice|veloc|economic|lotto|costruisci|torrett|minator)/;

export function routeInstruction(text: string): AgentRole {
  const n = normalize(text);
  if (/(дальнобойн\w* атак|long-?range attack|attacco a lungo raggio|рейд по добытчикам|raid the harvesters|razzia i minatori|атакуй добытчиков)/.test(n)) return 'commander';
  if (DESIGN_RX.test(n)) return 'engineer';
  if (TACTIC_RX.test(n)) return 'commander';
  return 'engineer';
}

// ------------------------------------------------------------------ offline interpreter

const R = {
  heavyArmor: /(тяж\w* брон|усил\w* (\w+ )?брон|больше брон|прочн|heavy armou?r|more armou?r|reinforce|corazza pesante|piu corazza|rinforza)/,
  lightArmor: /(легк\w* брон|light armou?r|corazza leggera)/,
  noArmor: /(без брон|сними брон|no armou?r|remove armou?r|senza corazza)/,
  reactive: /(реактив|reactive|reattiv)/,
  longcannon: /(дальнобойн\w* (пушк|оруд)|long-?range (cannon|gun)|cannone a lungo raggio|снайпер)/,
  cannon: /(пушк|cannon|cannone)/,
  mg: /(пулем|machine ?gun|mitragliatric)/,
  laser: /(лазер|laser)/,
  howitzer: /(гаубиц|артиллер|миномет|howitzer|artillery|mortar|obice|artiglieria)/,
  plasma: /(плазм|plasma)/,
  railgun: /(рельс|railgun|rail gun|rotaia)/,
  tracks: /(гусениц|tracks|cingol)/,
  wheels: /(колес|wheels|ruote)/,
  chHeavy: /(тяж\w* шасси|heavy chassis|telaio pesante|тяжелый корпус)/,
  chLight: /(легк\w* шасси|light chassis|telaio leggero|легкий корпус)/,
  chMedium: /(средн\w* шасси|medium chassis|telaio medio)/,
  cooler: /(охлад|радиатор|cool|raffredd)/,
  battery: /(батаре|аккумулятор|battery|batteria)/,
  radarMod: /(радар|radar)/,
  sacSpeed: /(меньше скорост|скорост\w* можно пожертв|пожертв\w* скорост|медленнее|less speed|slower|sacrifice speed|meno velocit|piu lent|sacrific\w* la velocit)/,
  maxSpeed: /(быстрее|больше скорост|faster|more speed|piu veloc)/,
  cheaper: /(дешевле|дешев|cheaper|cheap|piu economic|economico)/,
  power: /(мощнее|больше урона|огнев|more damage|firepower|more power|piu danno|potenza)/,
  rangeMore: /(дальност|дальше стрел|longer range|more range|gittata)/,
  sacArmor: /(меньше брон|less armou?r|meno corazza)/,
  costPct: /(\d{1,3})\s*%/,
  quarter: /(четверт|quarter|un quarto)/,
  batch: /(?:парти\w*|batch\w*|lott\w*)\s*(?:по|of|da)?\s*(\d)/,
  build: /(построй|постройте|возведи|строй|build|construct|costruisci)/,
  bTurret: /(турел|turret|torrett)/,
  bArtillery: /(артиллерийск\w* турел|artillery turret|torretta d.?artiglieria)/,
  bPower: /(электростанц|генератор|power plant|generator|centrale)/,
  bDock: /(док|ремонт|repair|dock|riparazion)/,
  bRadar: /(радар|radar)/,
  bDepot: /(пункт при|склад|depot|deposito)/,
  bLab: /(лаборатор|lab|laboratorio)/,
  bFactory: /(завод|factory|fabbrica)/,
  forward: /(передов|вперед|forward|avanzat)/,
  north: /(север|north|nord)/,
  south: /(юг|south|sud)/,
  workers: /(добытчик|рабоч|worker|harvester|minator|operai)/,
  // tactics
  advance: /(наступ|атак|вперед|в атаку|attack|advance|charge|push|attacca|avanza)/,
  defend: /(оборон|защищ|defend|protect|difend)/,
  hold: /(держ\w* (лини|позиц)|стоять|hold|tieni)/,
  retreat: /(отступ|отход|назад|retreat|fall back|ritir)/,
  raid: /(рейд|обход|фланг|raid|flank|razzia)/,
  maxRange: /(дальнобойн|с дистанц|издалек|max\w* range|long-?range|from range|lunga distanza|a distanza)/,
  close: /(ближн|в упор|сблиз|close|melee|ravvicinat)/,
  tWeak: /(слаб|добива|weak|finish|debol)/,
  tHeavy: /(тяжел\w* (цел|машин|враг)|heavy (target|unit)|bersagli pesanti)/,
  tLight: /(легк\w* (цел|машин|враг)|light (target|unit)|bersagli leggeri)/,
  tArt: /(арт|снайпер|дальнобойн\w* (машин|враг)|artillery|snipers|artiglier)/,
  tBuild: /(здани|строени|building|edific)/,
  wedge: /(клин|wedge|cuneo)/,
  line: /(лини[яю] |строй лини|in line|line formation|in linea)/,
  column: /(колонн|column|colonna)/,
  retreatAt: /(?:при|at|al)\s*(\d{1,2})\s*%/,
  rally: /(?:группами|волнами|отрядами|groups? of|waves? of|gruppi di|ondate di)\s*(?:по\s*)?(\d{1,2})/,
};

const NUM_WORDS: Record<string, number> = { один: 1, одного: 1, два: 2, двух: 2, две: 2, три: 3, трех: 3, четыре: 4, пять: 5, one: 1, two: 2, three: 3, four: 4, five: 5, uno: 1, due: 2, tre: 3, quattro: 4, cinque: 5 };

function countIn(n: string, near: RegExp): number {
  const m = n.match(new RegExp(`(\\d|${Object.keys(NUM_WORDS).join('|')})\\s+(?:\\S+\\s+)?${near.source}`));
  if (!m) return 2;
  return /\d/.test(m[1]) ? Number(m[1]) : NUM_WORDS[m[1]] ?? 2;
}

type Act = Record<string, unknown>;

export function interpretOffline(role: AgentRole, text: string, lang: Lang): string {
  const n = normalize(text);
  const actions: Act[] = [];
  const parts: string[] = [];
  if (role === 'engineer') {
    // buildings first
    if (R.build.test(n)) {
      const b = R.bArtillery.test(n)
        ? 'artillery'
        : R.bTurret.test(n)
          ? 'turret'
          : R.bPower.test(n)
            ? 'power'
            : R.bDock.test(n)
              ? 'dock'
              : R.bRadar.test(n)
                ? 'radar'
                : R.bDepot.test(n)
                  ? 'depot'
                  : R.bLab.test(n)
                    ? 'lab'
                    : R.bFactory.test(n)
                      ? 'factory'
                      : null;
      if (b) {
        const place = R.forward.test(n) ? 'forward' : R.north.test(n) ? 'north' : R.south.test(n) ? 'south' : 'auto';
        actions.push({ type: 'build', building: b, place });
        parts.push(t(`b.${b}`, undefined, lang));
      }
    }
    if (R.workers.test(n) && /(ещ|найм|добав|больше|more|train|hire|addestr|altri|\d|два|две|три)/.test(n) && !R.build.test(n)) {
      const c = Math.max(1, Math.min(5, countIn(n, R.workers)));
      actions.push({ type: 'train_workers', count: c });
      parts.push(`+${c} ${t('workersWord', undefined, lang)}`);
    }
    const d: Act = { type: 'propose_design' };
    if (R.reactive.test(n)) d.armor = 'reactive';
    else if (R.noArmor.test(n)) d.armor = 'none';
    else if (R.lightArmor.test(n)) d.armor = 'light';
    else if (R.heavyArmor.test(n) && !/больше брон|more armou?r|piu corazza/.test(n)) d.armor = 'heavy';
    if (R.longcannon.test(n)) d.weapon = 'longcannon';
    else if (R.railgun.test(n)) d.weapon = 'railgun';
    else if (R.plasma.test(n)) d.weapon = 'plasma';
    else if (R.howitzer.test(n) && !R.bArtillery.test(n)) d.weapon = 'howitzer';
    else if (R.laser.test(n)) d.weapon = 'laser';
    else if (R.mg.test(n)) d.weapon = 'mg';
    else if (R.cannon.test(n)) d.weapon = 'cannon';
    if (R.tracks.test(n)) d.drive = 'tracks';
    else if (R.wheels.test(n)) d.drive = 'wheels';
    if (R.chHeavy.test(n)) d.chassis = 'heavy';
    else if (R.chLight.test(n)) d.chassis = 'light';
    else if (R.chMedium.test(n)) d.chassis = 'medium';
    const mods: string[] = [];
    if (R.cooler.test(n)) mods.push('cooler');
    if (R.battery.test(n)) mods.push('battery');
    if (R.radarMod.test(n) && !R.build.test(n)) mods.push('radar');
    if (mods.length) d.modules = mods;
    const maximize: string[] = [];
    const sacrifice: string[] = [];
    if (/больше брон|more armou?r|piu corazza/.test(n)) maximize.push('armor');
    if (R.maxSpeed.test(n)) maximize.push('speed');
    if (R.cheaper.test(n)) maximize.push('cost');
    if (R.power.test(n)) maximize.push('power');
    if (R.rangeMore.test(n) && !d.weapon) maximize.push('range');
    if (R.sacSpeed.test(n)) sacrifice.push('speed');
    if (R.sacArmor.test(n) || (maximize.includes('speed') && maximize.includes('cost'))) sacrifice.push('armor');
    if (maximize.length) d.maximize = maximize;
    if (sacrifice.length) d.sacrifice = sacrifice;
    const pct = n.match(R.costPct);
    if (pct && /(стоим|дорож|цен|cost|price|costo)/.test(n)) d.max_cost_increase_pct = Number(pct[1]);
    else if (R.quarter.test(n)) d.max_cost_increase_pct = 25;
    if (Object.keys(d).length > 1) {
      actions.push(d);
      for (const k of ['chassis', 'armor', 'weapon', 'drive'] as const) if (d[k]) parts.push(t(`${k}.${d[k]}`, undefined, lang));
      if (maximize.length) parts.push('↑ ' + maximize.map((g) => goalWord(g, lang)).join(', '));
      if (sacrifice.length) parts.push('↓ ' + sacrifice.map((g) => goalWord(g, lang)).join(', '));
    }
    const bm = n.match(R.batch);
    if (bm) {
      actions.push({ type: 'set_batch', size: Number(bm[1]) });
      parts.push(`${t('batch', undefined, lang)}: ${bm[1]}`);
    }
  } else {
    const tac: Act = { type: 'set_tactics' };
    if (R.retreat.test(n) && !R.retreatAt.test(n)) tac.stance = 'retreat';
    else if (R.raid.test(n) || (R.workers.test(n) && R.advance.test(n))) {
      tac.stance = 'raid';
      tac.target = 'workers';
    } else if (R.defend.test(n)) tac.stance = 'defend';
    else if (R.hold.test(n)) tac.stance = 'hold';
    else if (R.advance.test(n)) tac.stance = 'advance';
    if (R.maxRange.test(n)) tac.engage = 'max_range';
    else if (R.close.test(n)) tac.engage = 'close';
    if (!tac.target) {
      if (R.tWeak.test(n)) tac.target = 'weakest';
      else if (R.tHeavy.test(n)) tac.target = 'heavy';
      else if (R.tLight.test(n)) tac.target = 'light';
      else if (R.tBuild.test(n)) tac.target = 'buildings';
      else if (R.tArt.test(n) && !R.maxRange.test(n)) tac.target = 'artillery';
    }
    if (R.wedge.test(n)) tac.formation = 'wedge';
    else if (R.column.test(n)) tac.formation = 'column';
    else if (R.line.test(n)) tac.formation = 'line';
    const ra = n.match(R.retreatAt);
    if (ra) tac.retreat_hp = Math.min(0.8, Number(ra[1]) / 100);
    const rl = n.match(R.rally);
    if (rl) tac.rally_size = Number(rl[1]);
    if (/(все вместе|всей толпой|all together|tutti insieme)/.test(n)) tac.rally_size = 10;
    if (/(сразу|немедленно|now|immediately|subito)/.test(n)) tac.rally_size = 1;
    if (Object.keys(tac).length > 1) {
      actions.push(tac);
      if (tac.stance) parts.push(t(`stance.${tac.stance}`, undefined, lang));
      if (tac.engage) parts.push(t(`engage.${tac.engage}`, undefined, lang));
      if (tac.target) parts.push(`${t('targetLbl', undefined, lang).toLowerCase()}: ${t(`target.${tac.target}`, undefined, lang)}`);
      if (tac.formation) parts.push(t(`formation.${tac.formation}`, undefined, lang));
      if (tac.retreat_hp != null) parts.push(`${t('retreatLbl', undefined, lang).toLowerCase()} ${Math.round((tac.retreat_hp as number) * 100)}%`);
      if (tac.rally_size != null) parts.push(`${t('rallyLbl', undefined, lang).toLowerCase()}: ${tac.rally_size}`);
    }
  }
  const say = actions.length ? SAY_OK[lang](role, parts.join('; ')) : SAY_UNKNOWN[lang](role);
  return JSON.stringify({ say, actions });
}

function goalWord(g: string, lang: Lang): string {
  const k = g === 'armor' ? 'armor' : g === 'speed' ? 'speed' : g === 'power' ? 'firepower' : g === 'range' ? 'range' : g === 'cost' ? 'cost' : 'buildTime';
  return t(k, undefined, lang).toLowerCase();
}

const SAY_OK: Record<Lang, (r: AgentRole, s: string) => string> = {
  ru: (r, s) => (r === 'engineer' ? `Принято: ${s}. Проверю ограничения и подготовлю проект для следующей партии.` : `Принято: ${s}. Передаю план войскам.`),
  en: (r, s) => (r === 'engineer' ? `Understood: ${s}. Checking constraints and preparing the design for the next batch.` : `Understood: ${s}. Sending the plan to the troops.`),
  it: (r, s) => (r === 'engineer' ? `Ricevuto: ${s}. Verifico i vincoli e preparo il progetto per il prossimo lotto.` : `Ricevuto: ${s}. Invio il piano alle truppe.`),
};
const SAY_UNKNOWN: Record<Lang, (r: AgentRole) => string> = {
  ru: (r) => (r === 'engineer' ? 'Не понял, что изменить. Например: «Больше брони, меньше скорости» или «Поставь лазер и охладитель».' : 'Не понял приказ. Например: «Наступай», «Держи оборону», «Дальнобойная атака».'),
  en: (r) => (r === 'engineer' ? 'I did not get what to change. Try: "More armor, less speed" or "Mount a laser and a cooler".' : 'I did not get the order. Try: "Advance", "Defend the base", "Long-range attack".'),
  it: (r) => (r === 'engineer' ? 'Non ho capito cosa cambiare. Prova: «Più corazza, meno velocità» o «Monta un laser e un raffreddatore».' : "Non ho capito l'ordine. Prova: «Avanza», «Difendi la base», «Attacco a lungo raggio»."),
};
