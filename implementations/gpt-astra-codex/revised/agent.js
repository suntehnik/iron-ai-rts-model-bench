import { tr } from './i18n.js';
import { parts, plans, targets, shapes, buildings, zones, unlock, validate } from './design.js';
// Offline fixtures are selected by utterance. The transport boundary also accepts a recorded JSON reply.
export function context(m, i, text, lang = 'ru', draft) {
  const b = m.sides[i];
  const loc = (s) => tr(s, lang),
    list = (arr) => arr.map(loc);
  const catalog = Object.fromEntries(
    Object.entries(parts).map(([k, v]) => [
      k,
      v.map((name, j) => [
        loc(name),
        m.level < 4
          ? 0
          : k === 'chassis' && j === 2
            ? 20
            : k === 'armor' && j === 3
              ? 10
              : k === 'gun'
                ? [0, 0, 10, 15, 0][j]
                : 0,
      ]),
    ]),
  );
  if (typeof text !== 'string' || text.length > 240) throw Error('Недопустимый параметр');
  return {
    role: 'engineer+commander',
    system:
      lang === 'ru'
        ? 'Верни одно разрешённое действие JSON. Индексы от нуля. Не меняй характеристики напрямую.'
        : 'Return one permitted JSON action using zero-based indices. Never change stats directly.',
    text,
    draft,
    map: loc(m.map?.info || '100x60, flat'),
    intel: b.intel || {},
    doctrine: loc(b.doctrine),
    lab: b.lab,
    economy: [b.metal, b.comp, b.gems, b.capacity - b.used, b.reserve],
    production: [b.workers.length, b.queue.length, b.design],
    army: [b.army.length, b.plan, b.target, b.shape, b.retreat],
    catalog,
    actions: {
      design: 'parts,count=1..12,cap%,repeat:0/1',
      tactic: { plans: list(plans), targets: list(targets), shapes: list(shapes), retreat: '0..90%' },
      build: {
        buildings: list(buildings.filter((_, k) => unlock[k] <= m.level)),
        zones: list(zones),
        crew: '1..2',
      },
      worker: true,
      stop: true,
      reserve: '0..500',
    },
  };
}
export function fixture({ text, draft }) {
  const t = text.trim().toLowerCase().replaceAll('ё', 'е'),
    has = (r) => r.test(t);
  // ASR can insert a sector or maneuver between an equipment verb and its object.
  // Route explicit refits first, leaving "обход с фланга" and "дальнобойная атака" tactical.
  const refit = has(
    /(?:^|\s)(?:усиль|укрепи|добавь|замени|поставь|установи|сними|поменяй)\s+(?:\S+\s+){0,4}(?:брон|пуш|гаубиц|автомат|пулемет|плазм|рельсотрон|привод|шасси|турбо)/,
  );
  if (refit) return designOrder(t, draft);
  if (
    draft?.type === 'build' &&
    has(/север|юг|передов|баз|north|south|base|front|sud|nord/) &&
    !has(/наступ|атак|штурм/)
  ) {
    return {
      ...draft,
      zone: has(/север|north|nord/) ? 2 : has(/юг|south|sud/) ? 3 : has(/передов|front/) ? 1 : 0,
    };
  }
  if (has(/прекрати|выключи повтор|останови производство|stop production|ferma produzione/))
    return { type: 'stop' };
  if (has(/резерв|reserve|riserva/)) return { type: 'reserve', amount: Number(t.match(/\d+/)?.[0] ?? 50) };
  const building = [
    /завод|factory|fabbrica/,
    /электростанц|энергостанц|генератор|power plant|generator/,
    /турел|башн|turret|torretta/,
    /ремонт|док|dock|officina/,
    /радар|radar/,
    /пункт|склад|depot|deposito/,
    /лаборат|\blab|laborator/,
    /арт.*турел|artillery turret|torretta artiglieria/,
  ].findLastIndex((r) => has(r));
  if (building !== -1 && (building !== 4 || has(/стро|выш|баш|build|costrui/)))
    return {
      type: 'build',
      building,
      zone: has(/север|north|nord/) ? 2 : has(/юг|south|sud/) ? 3 : has(/передов|front|avanz/) ? 1 : 0,
      crew: has(/двум|двоих|двух|двое|two|due/) ? 2 : 1,
    };
  const plan = [
    /наступ|вперед|атак|штурм|attack|advance|avanti|attacc/,
    /дальн.*атак|держи.*дистан|дальний бой|издалека|ranged|distance|distanza/,
    /защищай баз|обор|держи пози|defen|difend/,
    /отступ|назад|отход|retreat|ritir/,
    /обход|обойди|фланг|flank|fianco/,
    /(охр|защи|прикр).*?(рабоч|добы|строит)|guard|proteggi/,
  ].findLastIndex((r) => has(r));
  const a = { type: 'tactic' };
  if (plan >= 0) a.plan = plan;
  if (has(/клин|wedge|cuneo/)) a.shape = 1;
  if (has(/колон|column/)) a.shape = 2;
  if (has(/лини|line/)) a.shape = 0;
  if (has(/(бей|цель|приоритет|атак|уничто|target|colp|attack|attacc|штурм)/)) {
    if (has(/штаб|баз|hq|base/)) a.target = 2;
    if (has(/рабоч|добы|miner|worker|minator/)) a.target = 1;
    if (has(/слаб|ранен|weak|debol/)) a.target = 3;
    if (has(/ближ|nearest|vicin/)) a.target = 0;
  }
  const n = t.match(/(\d+)\s*(%|процент)/);
  if (n && plan === 3) {
    a.retreat = +n[1];
    delete a.plan;
  }
  if (Object.keys(a).length > 1) return { ...(draft?.type === 'tactic' ? draft : {}), ...a };
  if (has(/рабоч|добыт|шахтер|miner|worker|minator/)) return { type: 'worker' };
  return designOrder(t, draft);
}

function designOrder(t, draft) {
  const has = (r) => r.test(t);
  const n = t.match(/(\d+)\s*(%|процент)/);
  const d = { type: 'design' };
  if (has(/тяж|heavy|pesant/) && !has(/тяжел\S* брон/)) d.chassis = 2;
  if (has(/средн|гусен|medium|cingol/)) d.chassis = 1;
  if (has(/легк|колес|light|legger/) && !has(/легк\S* брон/)) d.chassis = 0;
  if (has(/брон|защит|усил(?!.*(двиг|оруж|атак|огонь))|укреп|armor|armour|corazz/))
    d.armor = has(/реактив|reactiv|reattiv/)
      ? 3
      : has(/сними|меньше брон|без брон|легк\S* брон|reduce|less armor/)
        ? 0
        : has(/перед|лоб|front/)
          ? 1
          : 2;
  if (has(/пуш|дальн|снайп|дистанц|дальше|range|cannon|cannone/)) d.gun = 1;
  // Use the last named weapon for replacements ("замени автомат на пушку")
  // and noisy transcripts with a stray weapon name before the requested one.
  const weapon = t.match(/пушк|автомат|пулемет/g)?.at(-1);
  if ((weapon && weapon !== 'пушк') || has(/ближн|short|rapid|mitragl/)) d.gun = 0;
  if (has(/плазм|plasma/)) d.gun = 2;
  if (has(/рельс|rail|rotaia/)) d.gun = 3;
  if (has(/гаубиц|артилл|howitzer|obice/)) d.gun = 4;
  if (has(/быстр|ускор|турбо|(мощн|усил).*двиг|больше скорост|fast|turbo|veloc/)) d.drive = 1;
  if (has(/стандарт|медлен|меньше скорост|standard|slow/)) d.drive = 0;
  if (has(/радар|radar/)) d.sensor = 1;
  if (has(/оптик|optic/)) d.sensor = 0;
  if (has(/дешев|эконом|cheap|economic/))
    Object.assign(d, { chassis: 0, armor: 0, gun: 0, drive: 0, sensor: 0 });
  if (has(/четверт/)) d.cap = 25;
  else if (n) d.cap = +n[1];
  const count = t.replace(/\d+\s*(%|процент)/, '').match(/\d+/);
  if (count) d.count = +count[0];
  else {
    const n = [
      /один|одного|one /,
      /двух|два|two |due /,
      /три|трех|three |tre /,
      /четыре|four /,
      /пять|пяти|five /,
      /шесть|six /,
      /семь/,
      /восемь/,
      /девять/,
      /десять/,
    ].findLastIndex((r) => has(r));
    if (n >= 0) d.count = n + 1;
  }
  if (has(/постоян|повтор|непрерыв|repeat|ripeti/)) d.repeat = 1;
  if (Object.keys(d).length === 1 && !has(/выпус|собери|произв|парт|запу|танк|робот|produce|launch|produci/))
    throw Error('Не понял приказ. Попробуйте «Усиль броню»');
  if (d.armor === 2 && has(/(без|не.*увелич).*масс/)) d.armor = 1;
  return { ...(draft?.type === 'design' ? draft : {}), ...d };
}
export async function requestAgent(ctx, transport = async (input) => JSON.stringify(fixture(input))) {
  const raw = await transport(structuredClone(ctx));
  if (typeof raw !== 'string' || raw.length > 600) throw Error('Ошибка ответа');
  return validate(JSON.parse(raw));
}
