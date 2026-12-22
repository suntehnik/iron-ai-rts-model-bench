// Offline interpreter of player orders (ru / en / it). It is not a language model: it spots
// parts, goals and tactical verbs, and leaves the design choice to the engine's solver.
import type { Goals } from '../sim/solver.ts';
import type { TacticPatch } from '../sim/actions.ts';
import type { Place } from '../sim/construction.ts';
import type { BuildingType, SlotId } from '../sim/types.ts';

export interface Parsed {
  control?: 'confirm' | 'cancel';
  option?: number;
  goals: Goals;
  /** +/- change of the miner count, or an absolute target */
  minersDelta?: number;
  minersSet?: number;
  batchSize?: number;
  pause?: boolean;
  restart?: boolean;
  build?: { building: BuildingType; place?: Place; workers: 1 | 2 };
  cancelBuild?: boolean;
  compTarget?: number;
  crystalReserve?: number;
  slot?: SlotId;
  mixWith?: SlotId;
  tactics: TacticPatch;
  tacticSlot?: SlotId;
  /** the player said "gun" without saying which one and we had to guess */
  guessedGun?: boolean;
}

export function normalize(text: string): string {
  return text.toLowerCase().replaceAll('ё', 'е').replace(/\[unk\]/g, ' ').replace(/[«»"“”]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** A follow-up that corrects the last proposal ("cheaper", "but without armour") rather than a new order. */
export const isRefinement = (text: string) =>
  /^(а|но|только|и|еще|чуть|дешевле|подешевле|быстрее|побыстрее|and|but|only|just|cheaper|faster|ma|solo|e|un po|piu)(?![\p{L}])/u.test(normalize(text));

const NUMBERS: Record<string, number> = {
  один: 1, одного: 1, одну: 1, два: 2, двух: 2, две: 2, двое: 2, три: 3, трех: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10, двенадцать: 12, пятнадцать: 15, двадцать: 20,
  пятерых: 5, шестерых: 6, по_пять: 5,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20,
  uno: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, venti: 20,
};

const digits = (s: string) => s.replace(/[\p{L}_]+/gu, (w) => (NUMBERS[w] !== undefined ? String(NUMBERS[w]) : w));

const has = (s: string, re: RegExp) => re.test(s);

// \b is ASCII-only in JavaScript, so word starts are written as (?<!\p{L})
const r = (src: string) => new RegExp(src.replaceAll('<', '(?<!\\p{L})').replaceAll('>', '(?!\\p{L})'), 'u');

const R = {
  confirm: r('^(да|ага|подтверждаю|подтверди|запускай|выполняй|согласен|давай|ок|окей|yes|ok|okay|confirm|do it|go ahead|si|sì|conferma|va bene|procedi)[.!]*$'),
  cancel: r('^(нет|отмена|отмени|отменить|не надо|отставить|no|cancel|never mind|annulla|lascia stare)[.!]*$'),
  option: r('^(вариант|option|opzione)? ?(1|2|первый|второй|first|second|primo|seconda|prima)( вариант)?[.!]*$'),
};

const ADJ_GAP = '(?:\\p{L}+ ){0,2}?';

function armorGoal(s: string): Goals['armor'] {
  const noun = '(брон\\p{L}*|armou?r\\p{L}*|plating|corazz\\p{L}*)';
  if (!has(s, r(`<${noun}`)) && !has(s, r('<(забронируй|бронируй)'))) return undefined;
  if (has(s, r(`(без|убери|сними|no|without|remove|senza|togli) ${ADJ_GAP}<${noun}`))) return 'none';
  if (has(s, r(`(меньше|уменьши|облегчи|less|reduce|meno|riduci) ${ADJ_GAP}<${noun}`))) return 'less';
  if (has(s, r('<(реактивн|reactive|reattiv)'))) return 'reactive';
  if (has(s, r('<(кругов|со всех сторон|all.round|all around|totale)'))) return 'plate';
  const front = has(s, r('<(передн|лобов|спереди|frontal|front|davanti|anteriore)'));
  const heavy = has(s, r(`<(тяжел|тяжелую|heavy|pesante)\\p{L}* ${ADJ_GAP}${noun}`)) || has(s, r(`${noun} ${ADJ_GAP}<(pesante)`));
  if (heavy) return 'heavy';
  if (front) return 'moreFront';
  return 'moreAll';
}

export function parse(input: string, opts: { voice?: boolean } = {}): Parsed {
  const s = digits(normalize(input));
  const out: Parsed = { goals: {}, tactics: {} };
  if (!s) return out;
  if (R.confirm.test(s)) return { ...out, control: 'confirm' };
  if (R.cancel.test(s)) return { ...out, control: 'cancel' };
  const opt = s.match(R.option);
  if (opt) return { ...out, option: /2|второй|second|seconda/.test(opt[2]) ? 2 : 1 };

  const g = out.goals;
  const t = out.tactics;
  const attackVerb = has(s, r('<(атак|напад|охот|бей|бить|уничтож|громи|рейд|attack|raid|hunt|strike|attacca|colpisci|caccia|assalt)'));
  const buildVerb = has(s, r('<(постро|построй|возвед|построить|build|construct|costruisci|costruire|erect)')) ||
    has(s, r('<(постав|поставь) (\\p{L}+ )?(турел|завод|электростанц|ремонтн|радарн|лаборатор|пункт)'));

  // ---------------- buildings
  const place: Place | undefined = has(s, r('<(на севере|северн|север|north|nord)')) ? 'north'
    : has(s, r('<(на юге|южн|юг>|south|sud>)')) ? 'south'
      : has(s, r('<(впереди|передов|на передней|forward|front line|avanti|avanzat)')) ? 'forward'
        : has(s, r('<(на базе|у базы|дома|at (the )?base|alla base)')) ? 'base' : undefined;
  const buildings: [RegExp, BuildingType][] = [
    [r('<(артиллерийск\\p{L}* турел|artillery turret|torretta d.artiglieria)'), 'arty'],
    [r('<(турел|turret|torrett)'), 'turret'],
    [r('<(ремонтн\\p{L}* док|ремдок|док>|repair dock|dock>|officina)'), 'dock'],
    [r('<(радарн\\p{L}* вышк|вышк|radar tower|torre radar)'), 'radar'],
    [r('<(пункт\\p{L}* приема|приемн\\p{L}* пункт|drop.?off|punto di scarico|scarico)'), 'dropoff'],
    [r('<(лаборатори|laboratory|lab>|laboratorio)'), 'lab'],
    [r('<(электростанц|генератор|power plant|generator|centrale)'), 'power'],
    [r('<(завод|фабрик|factory|fabbrica)'), 'factory'],
  ];
  if (buildVerb) {
    const hit = buildings.find(([re]) => re.test(s));
    if (hit) {
      out.build = { building: hit[1], place, workers: has(s, r('<(2 рабоч|2 добытчик|вдвоем|2 workers|2 operai)')) ? 2 : 1 };
    }
  }
  if (has(s, r('<(отмени|прерви|cancel|abort|annulla) (\\p{L}+ )?(стройк|строительств|construction|building|cantiere)'))) out.cancelBuild = true;

  // ---------------- economy and production
  const minerWord = '(добытчик|рабочи|шахтер|сборщик|miner|worker|minator|operai)';
  if (has(s, r(`<${minerWord}`)) && !out.build) {
    const exact = s.match(r(`(\\d+) <${minerWord}`)) ?? s.match(r(`<${minerWord}\\p{L}*:? ?(\\d+)`));
    const count = exact ? Number(exact[1].match(/\d+/) ? exact[1] : exact[2]) : undefined;
    const guard = has(s, r('<(охраняй|защищай|прикрывай|guard|protect|proteggi|scorta)'));
    if (guard) t.escort = true;
    else if (attackVerb) t.focus = 'miners';
    else if (has(s, r('<(еще|больше|добав|увелич|more|another|add|piu|più|altri|aggiungi)'))) out.minersDelta = count ?? 2;
    else if (has(s, r('<(меньше|сократи|fewer|less|meno)'))) out.minersDelta = -(count ?? 1);
    else if (count !== undefined) out.minersSet = count;
    else if (has(s, r('<(сделай|нанять|найми|выпусти|make|train|produce|crea)'))) out.minersDelta = 1;
  }
  const batch = s.match(r('<(?:парти\\p{L}+|batch\\p{L}*|lott\\p{L}+)(?: размером)?(?: по| из| of| da| di)? (\\d+)'));
  if (batch) out.batchSize = Number(batch[1]);
  if (has(s, r('<(останови|приостанови|прекрати|halt|stop|pause|ferma|sospendi) (\\p{L}+ )?(производ|выпуск|завод|production|factory|produzione)'))) out.pause = true;
  if (has(s, r('<(возобнови|продолжи|resume|restart|riprendi) (\\p{L}+ )?(производ|выпуск|завод|production|factory|produzione)'))) out.pause = false;
  if (has(s, r('<(отмени|прерви|перезапусти|cancel|abort|annulla|interrompi) (\\p{L}+ )?(парти|batch|lotto)'))) out.restart = true;
  const comp = s.match(r('<(?:компонент|component)\\p{L}*[^\\d]{0,20}(\\d+)'));
  if (comp) out.compTarget = Number(comp[1]);
  const crys = s.match(r('<(?:кристалл|crystal|cristall)\\p{L}*[^\\d]{0,20}(\\d+)'));
  if (crys) out.crystalReserve = Number(crys[1]);

  const slot = s.match(r('<(?:модел\\p{L}|model|modello) ([abcабв])>'));
  if (slot) out.slot = ({ a: 'A', b: 'B', c: 'C', а: 'A', б: 'B', в: 'C' } as const)[slot[1] as 'a'];
  if (has(s, r('<(нов\\p{L}+ модел|втор\\p{L}+ модел|new model|second model|nuovo modello|secondo modello)'))) out.slot ??= 'B';
  if (has(s, r('<(смешанн|вперемешк|чередуй|вместе с моделью|mix|alternate|misto|alterna)'))) out.mixWith = out.slot ?? 'B';

  // ---------------- design
  const buildingText = !!out.build;
  g.armor = buildingText ? undefined : armorGoal(s);
  const unitNoun = '(робот|машин|бот|шасси|танк|боец|бойц|юнит|robot|chassis|tank|bot|machine|unit|telaio|macchin|carr)';
  const beside = (adj: string) => has(s, r(`<${adj}\\p{L}* ${ADJ_GAP}<${unitNoun}`)) || has(s, r(`<${unitNoun}\\p{L}* ${ADJ_GAP}<${adj}`));
  if (!attackVerb) {
    if (beside('(тяжел|heavy|pesant)') || has(s, r('<(танк|гусениц|tanks?>|carri armati)'))) g.chassis = 'heavy';
    else if (beside('(средн|medium|medi[oe]?>)')) g.chassis = 'medium';
    else if (beside('(легк|light|legger)')) g.chassis = 'light';
  }

  const turretGun = out.build !== undefined;
  if (!turretGun) {
    if (has(s, r('<(рельс|rail|rotaia)'))) g.weapon = 'rail';
    else if (has(s, r('<(плазм|plasma)'))) g.weapon = 'plasma';
    else if (has(s, r('<(миномет|гаубиц|артиллери|mortar|mortai|artillery|artiglieria)')) && !(attackVerb && !has(s, r('<(постав|установи|сделай|fit|mount|monta|equip)')))) g.weapon = 'mortar';
    else if (has(s, r('<(пулемет|machine ?gun|mitragli)'))) g.weapon = 'mg';
    else {
      const gun = has(s, r('<(пушк|орудие|орудия|ствол|cannon|gun>|cannone)'));
      const far = has(s, r('<(дальнобой|дальнюю|дальняя|дальней|длинн|снайпер|long.?range|long gun|lunga gittata|a lungo raggio)'));
      const near = has(s, r('<(ближн|короткоствол|short.?range|close.?range|corta gittata)'));
      const plain = has(s, r('<(обычн|средн|простую|ordinary|regular|medium|normale)\\p{L}* (пушк|орудие|cannon|gun|cannone)'));
      if (gun && far) g.weapon = 'long';
      else if (gun && near) g.weapon = 'mg';
      else if (gun && plain) g.weapon = 'cannon';
      else if (gun) {
        // the offline speech model has no word "дальнобойную": by voice a bare "gun" means the long one
        if (opts.voice && !has(s, r('<(cannon|gun|cannone)'))) {
          g.weapon = 'long';
          out.guessedGun = true;
        } else g.weapon = 'cannon';
      } else if (near && has(s, r('<(оружие|weapon|arma)'))) g.weapon = 'mg';
      else if (far && has(s, r('<(оружие|weapon|arma)'))) g.weapon = 'long';
    }
  }

  if (has(s, r('<(форсирован|турбо|turbo|boosted|potenziat)'))) g.drive = 'turbo';
  else if (has(s, r('<(обычн\\p{L}+ (привод|двигател)|standard drive|trazione standard)'))) g.drive = 'standard';
  const mods: NonNullable<Goals['modules']> = [];
  if (has(s, r('<(реактор|reactor|reattore)'))) mods.push('reactor');
  if (has(s, r('<(охлажден|cooling|cooler|raffreddament)'))) mods.push('cooling');
  if (!out.build && has(s, r('<(радар|radar)'))) mods.push('radar');
  if (mods.length) g.modules = mods.slice(0, 2);

  const speedFree = has(s, r('<(скорост\\p{L}* (можно )?(пожертв|пренебр|поступ)|(пожертв|жертв)\\p{L}* скорост|скорост\\p{L}* не (важ|нуж)|пусть (будет )?медленн|speed (can be|may be|is) (sacrificed|not important)|sacrifice (the )?speed|speed (does not|doesn.t) matter|(velocita|velocità) (si puo|si può )?sacrific|anche (piu|più) lent|sacrificare la velocit)')) ||
    has(s, r('<(меньше скорост|less speed|meno veloc)'));
  if (speedFree) g.speed = 'free';
  else if (has(s, r('<(быстр|шустр|ускорь|скоростн|больше скорост|увелич\\p{L}* скорост|faster|fast>|quick|speedy|veloc|rapid)'))) g.speed = 'up';

  if (has(s, r('<(дешев|подешевле|экономн|удешеви|cheap|inexpensive|economic|meno cost|a basso costo)'))) g.cheaper = true;
  if (has(s, r('<(крепче|живуч|прочнее|выносливее|tougher|sturdier|durable|resistent|robust)'))) g.durability = 'up';
  if (has(s, r('<(мощнее|огнев\\p{L}+ мощ|больше урона|больше огня|убойн|firepower|more damage|hit harder|potenza di fuoco|piu danni|più danni)'))) g.firepower = 'up';
  if (has(s, r('<(дальность>|увелич\\p{L}* дальност|больше дальност|дальше стрел|more range|longer range|shoot further|piu gittata|più gittata)')) && !g.weapon) g.range = 'up';

  // price cap: "не увеличивай стоимость больше чем на четверть"
  const capWord = r('<(не (увелич|дорож|превыш)|не дороже|не более чем на|в пределах|лимит|no more than|at most|not more than|within|without (raising|increasing)|non (aumentare|superare|piu|più)|al massimo|entro)');
  if (capWord.test(s)) {
    const pct = s.match(/(\d+) ?(%|процент|percent|per ?cento)/u);
    if (pct) g.maxCostIncreasePct = Number(pct[1]);
    else if (has(s, r('<(четверт|quarter|un quarto)'))) g.maxCostIncreasePct = 25;
    else if (has(s, r('<(треть|third|un terzo)'))) g.maxCostIncreasePct = 33;
    else if (has(s, r('<(половин|полтора|half|meta>|metà)'))) g.maxCostIncreasePct = 50;
    else if (has(s, r('<(не дороже|without (raising|increasing) (the )?(cost|price)|non aumentare il costo)'))) g.maxCostIncreasePct = 0;
  }

  // ---------------- tactics
  if (has(s, r('<(отступ|отступай|назад|отводи|retreat|fall back(?! (for|to) repair)|pull back|ritirat(?!\\p{L}* per ripar)|ritirarsi)'))) t.stance = 'retreat';
  else if (has(s, r('<(защищай|защита базы|оборон|охраняй базу|defend|difend)')) && t.escort === undefined) t.stance = 'defend';
  else if (has(s, r('<(держ\\p{L}+ (позици|рубеж|линию|оборону)|стоять|стойте|стой на месте|hold (the )?(line|position|ground)|tien\\p{L}* (la )?(linea|posizione)|tenere la linea)'))) t.stance = 'hold';
  else if (attackVerb || has(s, r('<(наступ|в атаку|вперед|штурм|иди|идите|идти|advance|push|march|charge|avanz|all.attacco|avanti tutta)'))) t.stance = 'advance';

  if (has(s, r('<(отход\\p{L}* (на|для) ремонт|чинит|чинись|на ремонт|retreat (for|to) repair|fall back (for|to) repair|ritirat\\p{L}* per ripar)'))) {
    t.retreatHp = 0.35;
    delete t.stance;
  }
  if (has(s, r('<(до последнего|не отступать|без отступлени|never retreat|no retreat|mai ritirar)'))) {
    t.retreatHp = 0;
    delete t.stance;
    t.stance = 'advance';
  }
  if (!out.build) {
    if (has(s, r('<(с флангов|оба фланга|с двух сторон|both flanks|pincer|entrambi i fianchi|a tenaglia)'))) t.route = 'split';
    else if (place === 'north' || has(s, r('<(левый фланг|left flank|fianco sinistro)'))) t.route = 'north';
    else if (place === 'south' || has(s, r('<(правый фланг|right flank|fianco destro)'))) t.route = 'south';
    else if (has(s, r('<(по центру|через центр|в центр|center|centre|al centro|centro)'))) t.route = 'center';
    else if (has(s, r('<(обойди|в обход|фланг|flank|aggira)'))) t.route = 'north';
  }
  if (has(s, r('<(стенк|стеной|в линию|шеренг|wall|line formation|as a line|a muro|in linea)'))) t.formation = 'line';
  else if (has(s, r('<(клин|wedge|cuneo)'))) t.formation = 'wedge';
  else if (has(s, r('<(колонн|column|colonna)'))) t.formation = 'column';
  else if (has(s, r('<(россып|рассредоточ|врассыпную|spread out|loose|scatter|sparpagl|sparsa)'))) t.formation = 'loose';

  const ranged = has(s, r('<(дальнобойн\\p{L}+ (атак|бой|тактик)|издалека|с дистанции|держ\\p{L}* дистанц|не подпуска|long.range (attack|fight)|keep (your )?distance|kite|from afar|attacco a distanza|mantieni la distanza|da lontano)'));
  if (ranged) {
    t.range = 'kite';
    if (g.weapon === 'long' && !has(s, r('<(пушк|орудие|gun|cannon)'))) delete g.weapon;
    if (g.range) delete g.range;
  }
  if (has(s, r('<(сближ|в упор|ближн\\p{L}+ бой|вплотную|close in|melee|point.blank|corpo a corpo|serra sotto|avvicinati)'))) t.range = 'close';

  if (attackVerb || has(s, r('<(цель|фокус|в первую очередь|сначала|focus|target|priority|first|prima i|bersaglio|priorit)'))) {
    if (has(s, r('<(добытчик|рабочих|шахтер|miners|workers|minator)'))) t.focus = 'miners';
    else if (has(s, r('<(тяжел|танк|heavies|heavy|pesanti)'))) t.focus = 'heavy';
    else if (has(s, r('<(легк|мелк|light|leggeri)'))) t.focus = 'light';
    // "a long-range attack" is a way of fighting, "attack their artillery" is a choice of target
    else if (has(s, r('<(артиллер|дальнобойн|миномет|снайпер|artillery|snipers|long.range|tiratori|artiglieria)')) && attackVerb && !ranged) t.focus = 'ranged';
    else if (has(s, r('<(здани|базу|базы|штаб|завод|турел|buildings|base|hq|edifici|quartier)'))) t.focus = 'buildings';
    else if (has(s, r('<(подбит|ранен|слаб|добива|weak|wounded|deboli|danneggiat)'))) t.focus = 'weakest';
    else if (has(s, r('<(ближайш|nearest|closest|vicini)'))) t.focus = 'nearest';
  }
  const wave = s.match(r('<(?:волн\\p{L}+|waves?|ondat\\p{L}+)(?: по| из| of| da| di)? (\\d+)')) ?? s.match(r('<(?:копи|накопи|собирай|gather|accumula) (?:по )?(\\d+)'));
  if (wave) t.waveSize = Number(wave[1]);
  if (has(s, r('<(не отвлекай|без охраны|ignore the miners|senza scorta)'))) t.escort = false;

  // "attack their miners" is a tactical order, not a wish about the design
  if (t.focus && !has(s, r('<(постав|установи|сделай|собери|fit|mount|make|monta|equip|fai|поставь)'))) {
    delete g.weapon;
    delete g.chassis;
  }
  if (out.slot && (t.stance || t.route || t.formation || t.range || t.focus) && !Object.keys(g).some((k) => g[k as keyof Goals] !== undefined))
    out.tacticSlot = out.slot;

  for (const k of Object.keys(g) as (keyof Goals)[]) if (g[k] === undefined) delete g[k];
  return out;
}

export const hasDesignGoals = (p: Parsed) => Object.keys(p.goals).some((k) => k !== 'maxCostIncreasePct' && !(k === 'speed' && p.goals.speed === 'free'));
export const hasProduction = (p: Parsed) =>
  p.minersDelta !== undefined || p.minersSet !== undefined || p.batchSize !== undefined || p.pause !== undefined ||
  p.restart === true || p.build !== undefined || p.cancelBuild === true || p.compTarget !== undefined ||
  p.crystalReserve !== undefined || p.mixWith !== undefined;
export const hasTactics = (p: Parsed) => Object.keys(p.tactics).length > 0;

/** How much of an utterance we understood; used to choose between speech recognition variants. */
export function understood(text: string): number {
  const p = parse(text, { voice: true });
  if (p.control || p.option) return 3;
  return Object.keys(p.goals).length * 2 + Object.keys(p.tactics).length +
    [p.minersDelta, p.minersSet, p.batchSize, p.pause, p.restart, p.build, p.cancelBuild].filter((v) => v !== undefined).length * 2;
}
