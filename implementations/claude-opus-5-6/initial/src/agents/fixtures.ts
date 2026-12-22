import type { AgentRole } from '../sim/actions.ts';
import { estTokens, type LlmClient, type LlmRequest, type LlmResponse } from './llm.ts';

/**
 * Фиксированные ответы вместо сетевой модели. Каждая запись — готовый фрагмент ответа, выбираемый по словам приказа;
 * если приказ затрагивает несколько записей, их действия складываются в один JSON. Дальше ответ идёт тем же путём,
 * что и у настоящей LLM: разбор текста → валидация → расчёт движка. Числа ($n, $w) подставляются из приказа и сводки.
 */
type Say = [ru: string, en: string, it: string];
interface Fix { id: string; role: AgentRole; re: RegExp; say: Say; act: string[]; not?: RegExp; soft?: boolean }
const F = (id: string, role: AgentRole, re: RegExp, say: Say, act: string[], x: Partial<Fix> = {}): Fix => ({ id, role, re, say, act, ...x });
const E = 'engineer' as const, T = 'tactician' as const;
const UP = '(усил|потолще|укреп|больш|толще|добав|увелич|прибав|нарасти|more|tougher|strong|reinforc|thick|increase|add |boost|rinforza|più|piu|aumenta|aggiungi)';
const DOWN = '(меньше|убери|сними|убав|облегч|без |remove|less|drop|strip|lighter|togli|meno|riduci)';
const FRONT = '(лоб|перед|фронтальн|спереди|front|anterior|frontal)', SIDE = '(боков|борт|side|later|fianc)', ARM = '(брон|armou?r|corazz|blindat|armatur)';
/** Фраза о противнике: названные в ней детали описывают врага, а не нашу машину. */
const FOE = '(( враг| противник| неприятель|у (врага|них|противника)|против (нас|врага)) |(the )?enemy (has|is|uses|have|fields)|they (have|use|are|field)|(il )?nemico (ha|usa)|(loro )?hanno )';
const PART = '(пушк|оруди|пулем|лазер|огнем|плазм|рельс|гаубиц|кол[её]с|гусен|ног|шасси|л[её]гк|средн|тяж|cannon|gun|machine|laser|flame|plasma|rail|howitzer|wheel|track|leg|light|medium|heavy|cannone|mitragl|lanciafiamme|ruote|cingoli|zampe)';
/** «Замени A на B» и «вместо A поставь B»: старая деталь убирается из текста, чтобы не выбрать её снова. */
const SWAP = [new RegExp(`(замен|помен|смен|меня)\\S* ((эт|наш|стар|вс)\\S* )?${PART}\\S*( \\S+)? на `, 'gi'), new RegExp(`(replace|swap|change) (the |our )?${PART}\\S*( \\S+)? (with|for|to) `, 'gi'), new RegExp(`(sostituisci|cambia) (il |la |le |i |lo )?${PART}\\S*( \\S+)? con `, 'gi'), new RegExp(`(вместо|instead of|al posto (di|del|della|dei|delle)) (the )?${PART}\\S*`, 'gi')];
const BUILD = '(постро|строй|возвед|поставь|нужн|build|construct|place|costru)';
const all = (...p: string[]): RegExp => new RegExp(p.map((x) => `(?=.*${x})`).join(''), 'i');
const mod = (set: string): string[] => [`{"type":"modify_design","set":${set}}`];
const plan = (p: string): string[] => [`{"type":"set_plan",${p}}`];
const build = (b: string, place = '$p'): string[] => [`{"type":"build","building":"${b}","place":"${place}","workers":$b}`];
const weapon = (id: string, re: RegExp, n: Say, not?: RegExp): Fix => F('weapon-' + id, E, re, [`Ставлю ${n[0]}.`, `Mounting ${n[1]}.`, `Monto ${n[2]}.`], mod(`{"weapon":"${id}"}`), not ? { not } : {});
const LONG = /(дальнобойн|снайперск|дальн\S* )\S*\s*(пушк|оруд|ствол)|long.?(range|barrel)?\s*(gun|cannon|rifle)|lunga gittata|cannone lungo/i;

const WEAPON = /пушк|пулем[её]т|лазер|огнем[её]т|плазм|рельс|гаубиц|дальнобойн|cannon|machine.?gun|laser|flame|plasma|rail|howitzer|long.?range|cannone|mitragl|lanciafiamme|obice/i;
export const FIXTURES: Fix[] = [
  F('contradiction', E, /сам\S* (сильн|мощн|лучш|крут)\S* (машин|робот|танк)|(strongest|best|ultimate) (robot|machine|tank)|(robot|carro) più forte|(максимум|самый|самую|самое|maximum|max|massim).{0,40}(брон|armou?r|corazz).{0,60}(скорост|быстр|speed|fast|veloc).{0,60}(дальн|мощ|урон|огн|range|fire|damage|potenza|gittata)/i,
    ['Всё сразу не поместится: масса брони съедает скорость. Выберите, что важнее.', 'You cannot have it all: armour mass eats speed. Pick a priority.', 'Tutto insieme non ci sta: la corazza mangia velocità. Scegli la priorità.'],
    ['{"type":"clarify","question":"@q","options":["@o1","@o2","@o3"]}'], { soft: true }),
  F('armor-front-up', E, new RegExp(`${all(UP, FRONT, ARM).source}|(толще|крепче|прочнее) (спереди|в лоб)|(лобов|передн)\\S* брон`, 'i'), ['Усилю лобовую броню.', 'Reinforcing the front armour.', 'Rinforzo la corazza anteriore.'], ['{"type":"modify_design","adjust":{"armorFront":1}}'], { not: new RegExp(`${DOWN}.{0,24}${ARM}|против|against|contro`, 'i') }),
  F('armor-side-up', E, all(UP, SIDE, ARM), ['Закрою борта экранами.', 'Adding side plates.', 'Aggiungo piastre laterali.'], ['{"type":"modify_design","adjust":{"armorSide":1}}']),
  F('armor-up', E, new RegExp(`${all(UP, ARM).source}|прочнее|крепче|живуч|tougher|sturdier|più (robust|resistent)`, 'i'), ['Добавлю брони со всех сторон.', 'More armour all around.', 'Più corazza ovunque.'], ['{"type":"modify_design","adjust":{"armorFront":1,"armorSide":1}}'], { not: new RegExp(`${FRONT}|${SIDE}|${DOWN}.{0,14}${ARM}`, 'i') }),
  F('armor-side-down', E, new RegExp(`${DOWN}.{0,16}(${SIDE}\\S*.{0,12}${ARM}|${ARM}\\S*.{0,12}${SIDE})`, 'i'), ['Сниму бортовые экраны.', 'Removing side plates.', 'Tolgo le piastre laterali.'], mod('{"armorSide":"none"}')),
  F('armor-down', E, new RegExp(`${DOWN}.{0,14}${ARM}`, 'i'), ['Облегчу бронирование.', 'Lightening the armour.', 'Alleggerisco la corazza.'], ['{"type":"modify_design","adjust":{"armorFront":-1,"armorSide":-1}}'], { not: new RegExp(SIDE, 'i') }),
  F('armor-reactive', E, /реактивн\S* брон|динамическ\S* защит|reactive|reattiv/i, ['Навешу реактивную броню: снаряды и плазма потеряют треть силы.', 'Fitting reactive armour against shells and plasma.', 'Monto corazza reattiva contro proiettili e plasma.'], mod('{"armorFront":"reactive"}')),
  weapon('longgun', LONG, ['дальнобойную пушку: стреляет только с места, ей нужно прикрытие', 'a long gun: it fires only when stationary and needs cover', 'un cannone a lunga gittata: spara solo da fermo']),
  weapon('railgun', /рельс|rail/i, ['рельсотрон', 'a railgun', 'il railgun']),
  weapon('howitzer', /гаубиц|(постав|смонтир|вооруж|установ|замени).{0,24}(артиллери|миномёт|мортир)|навесн\S* (огон|огн)|нужн\S* артиллер|need artillery|serve l.?artiglieria|howitzer|(mount|fit|give).{0,20}artillery|obice|monta.{0,14}artiglieria/i, ['гаубицу: бьёт через лес по целям, которые видят союзники', 'a howitzer: it fires over forest at targets allies can see', 'un obice: spara oltre il bosco sui bersagli visti dagli alleati']),
  weapon('plasma', /плазм|plasma/i, ['плазменное орудие', 'a plasma gun', 'il cannone al plasma']),
  weapon('flamer', /огнем[её]т|flame|lanciafiamme/i, ['огнемёт: страшен вплотную', 'a flamethrower, deadly up close', 'il lanciafiamme, letale da vicino']),
  weapon('laser', /лазер|laser/i, ['лазер', 'a laser', 'il laser']),
  weapon('mg', /пулем[её]т|machine.?gun|mitragl/i, ['пулемёт: дёшев и хорош против лёгких машин', 'a machine gun: cheap and good against light machines', 'la mitragliatrice: economica contro i leggeri'], /против/i),
  weapon('cannon', /пушк|cannon/i, ['пушку', 'a cannon', 'il cannone'], new RegExp(LONG.source + '|плазм|plasma', 'i')),
  F('chassis-heavy', E, /тяж[её]л\S* (шасси|корпус|машин|робот|танк|модел)|heavy (chassis|tank|robot|machine|hull)|(telaio|carro( armato)?|robot) pesant/i, ['Перехожу на тяжёлое шасси: прочнее, но дороже и медленнее.', 'Switching to the heavy chassis: tougher, slower, pricier.', 'Passo al telaio pesante: robusto ma lento e caro.'], mod('{"chassis":"heavy"}'), { not: /против|against|contro|бей|target|colpisc/i }),
  F('chassis-medium', E, /средн\S* (шасси|корпус|машин|робот|танк|модел)|medium|telaio medio|robot medi/i, ['Беру среднее шасси.', 'Using the medium chassis.', 'Uso il telaio medio.'], mod('{"chassis":"medium"}'), { not: /против|against|contro/i }),
  F('chassis-light', E, /л[её]гк\S* (шасси|корпус|машин|робот|модел|развед)|разведчик|скаут|scout|light (chassis|robot|machine)|telaio leggero|robot leggeri/i, ['Беру лёгкое шасси: быстро и дёшево.', 'Using the light chassis: fast and cheap.', 'Uso il telaio leggero: veloce ed economico.'], mod('{"chassis":"light"}'), { not: /против|against|contro|бей|target/i }),
  F('drive-tracks', E, /гусени|tracks|tracked|cingol/i, ['Ставлю гусеницы: устойчивее, но медленнее.', 'Fitting tracks: steadier but slower.', 'Monto i cingoli: più stabile ma lento.'], mod('{"drive":"tracks"}')),
  F('drive-wheels', E, /кол[её]с|wheel|ruote/i, ['Ставлю колёса.', 'Fitting wheels.', 'Monto le ruote.'], mod('{"drive":"wheels"}')),
  F('drive-legs', E, /шага(ющ|ход)|на ног| ноги|legs|walker|zampe|gambe/i, ['Поставлю шагающий привод.', 'Fitting legs.', 'Monto le zampe.'], mod('{"drive":"legs"}')),
  F('engine-up', E, /(мощн|сильн|турбо)\S* (двигател|мотор)|(двигател|мотор)\S* (по)?(мощ|сильн|больш)|быстрее|ускор|(больш|добав|прибав|увелич|подними)\S* скорост|faster|more speed|stronger engine|bigger engine|turbo|più veloc|motore più|più potente/i, ['Поставлю более мощный двигатель: он тяжелее и требует питания.', 'Fitting a stronger engine: heavier and power-hungry.', 'Monto un motore più potente: più pesante e affamato di energia.'], ['{"type":"modify_design","adjust":{"engine":1},"prefer":"speed"}'], { not: /(стро|build|costru).{0,30}(быстрее|faster|veloc)/i }),
  F('reactor-up', E, /(мощн|больш|сильн|крупн|увелич|усил|нов)\S* (реактор|генератор на)|реактор\S* (по)?(больш|мощ|сильн)|(bigger|stronger|better|larger) reactor|reattore più|più reattore/i, ['Поставлю реактор мощнее.', 'Fitting a stronger reactor.', 'Monto un reattore più potente.'], ['{"type":"modify_design","adjust":{"reactor":1}}']),
  F('firepower', E, /(больш|увелич|повыс|прибав|добав|усил)\S* (урон|огнев|огня|калибр|силу огня)|(more|increase|higher|extra).{0,8} (damage|firepower|fire power)|bigger gun|big gun|(più|aumenta).{0,8} (dann|potenza di fuoco)|cannone più grande/i, ['Возьму орудие крупнее: урон важнее цены.', 'Going up in calibre: damage over price.', 'Passo a un calibro maggiore: danno prima del costo.'], mod('{"weapon":"cannon"}').map((a) => a.replace(/}$/, ',"prefer":"firepower"}')), { not: WEAPON }),
  F('range-up', E, /(увелич|больш|повыс|подними)\S* (дальност|радиус стрельб)|стрелял\S* дальше|(more|increase|longer|extend).{0,8} range|(aumenta|più).{0,8} gittata/i, ['Поставлю дальнобойную пушку: стреляет только с места.', 'Mounting a long gun: it fires only when stationary.', 'Monto un cannone a lunga gittata: spara solo da fermo.'], mod('{"weapon":"longgun"}'), { not: WEAPON }),
  F('cooling-up', E, /охлажд|перегрев|радиатор|cooling|overheat|radiator|raffredd|surriscald/i, ['Добавлю охлаждение.', 'Adding cooling.', 'Aggiungo raffreddamento.'], ['{"type":"modify_design","adjust":{"cooling":1}}']),
  F('module-repair', E, /рем(онтн\S* модул|комплект)|самопочин|чинил|repair (module|kit)|modulo di ripar|kit di ripar/i, ['Добавлю ремонтный модуль: он чинит и соседей.', 'Adding a repair module: it heals neighbours too.', 'Aggiungo il modulo di riparazione, cura anche i vicini.'], mod('{"module":"repair"}')),
  F('module-radar', E, /радарн\S* модул|модул\S* радар|радар на (робот|машин)|поставь радар|radar module|(mount|fit|add).{0,8} radar|aggiungi un radar|modulo radar/i, ['Ставлю радарный модуль: обзор вырастет в 1,3 раза.', 'Adding a radar module: sight ×1.3.', 'Aggiungo il modulo radar: vista ×1,3.'], mod('{"module":"radar"}'), { not: /вышк|tower|torre/i }),
  F('module-aim', E, /прицел|точнее|точност|наведени|targeting|accura| aim|mirare|precis/i, ['Добавлю модуль наведения.', 'Adding a targeting module.', 'Aggiungo il modulo di puntamento.'], mod('{"module":"targeting"}')),
  F('cheaper', E, /деш[её]в|подешевле|удешев|экономн|массов\S* (машин|робот|модел)|cheap|economic|meno caro/i, ['Упрощу конструкцию ради цены.', 'Simplifying the design to cut cost.', 'Semplifico il progetto per ridurre il costo.'], ['{"type":"modify_design","adjust":{"armorSide":-1,"armorFront":-1},"maxCostIncreasePct":-12,"prefer":"cost"}']),
  F('vs-long', E, new RegExp(`${FOE}.{0,30}(дальнобойн|снайпер|long.?range|sniper|lunga gittata)`, 'i'), ['Ответим той же дальностью на среднем шасси.', 'Matching their range on a medium chassis.', 'Rispondiamo con la stessa gittata su telaio medio.'], ['{"type":"modify_design","set":{"weapon":"longgun","chassis":"medium"},"name":"Sniper"}']),
  F('vs-heavy', E, new RegExp(`${FOE}.{0,30}(тяж|танк|брон|heav|tank|armou?r|pesant|corazz|carri)|` + /против (тяж|танк|брон)|against (heavy|tank|armou?r)|contro .{0,8}(pesant|corazz|carri)/.source, 'i'), ['Против тяжёлых нужен крупный калибр: его броня гасит слабее.', 'Against heavies we need big calibre.', 'Contro i pesanti serve il grosso calibro.'], ['{"type":"modify_design","set":{"weapon":"longgun","chassis":"medium"},"name":"Anti-tank"}']),
  F('vs-light', E, new RegExp(`${FOE}.{0,30}(л[её]гк|быстр|числ|количеств|толп|light|fast|swarm|legger|veloc|numer)|(дав\\S*|бер\\S*|зада\\S*) .{0,8}(числом|количеством)|outnumber|swarm(ed|ing)` + '|' + /против (л[её]гк|быстр|скаут|пулем)|against (light|fast|scout|swarm)|contro .{0,8}(legger|veloc)/.source, 'i'), ['Против лёгких — огнемёт и толстый лоб.', 'Against lights: a flamer and a thick front.', 'Contro i leggeri: lanciafiamme e fronte spesso.'], ['{"type":"modify_design","set":{"weapon":"flamer","armorFront":"heavy"},"name":"Sweeper"}']),
  F('batch', E, /(выпуст|произвед|собер\S* парт|сдел\S* парт|запуст|клеп|нужн\S*).{0,30}(парти|машин|робот|штук)|(сдел|дела|постро|стро)\S* (по )?(\d+|пару|дв|тр|чет|пят|шест|сем|вос|дев|дес|двен)\S* (машин|робот|танк|штук)|fai \S+ (robot|carri|macchine)|(produce|make|build).{0,18}(batch|robots|machines|units)|produci/i, ['Запускаю партию.', 'Starting the batch.', 'Avvio la produzione.'], ['{"type":"start_batch","count":$n}'], { not: /отмен|cancel|annulla/i }),
  F('batch-cancel', E, /(отмен|останов|прекрат)\S* (парти|производств|выпуск)|(cancel|stop) (the )?(batch|production)|(annulla|ferma) la produzione/i, ['Останавливаю оставшуюся часть партии.', 'Cancelling the rest of the batch.', 'Annullo il resto della produzione.'], ['{"type":"cancel_batch"}']),
  F('workers', E, /(больше|ещ[её]|добав|построй|нужн).{0,16}(добытчик|рабоч|шахт)|more (workers|miners|harvesters)|(più|altri) (operai|minatori)/i, ['Соберу ещё добытчиков: сначала расход, потом доход.', 'Adding workers: cost now, income later.', 'Aggiungo operai: prima costo, poi reddito.'], ['{"type":"set_workers","count":$w}']),
  F('build-turret', E, new RegExp(`(?=.*${BUILD}).*(турел|башн|turret|torrett)`, 'i'), ['Поставлю турель. Добытчик на время стройки перестанет возить руду.', 'Building a turret. A worker stops mining meanwhile.', 'Costruisco una torretta. Un operaio smette di estrarre.'], build('turret')),
  F('build-dock', E, /ремонтн\S* док| док |repair (dock|bay|station)|officina/i, ['Построю ремонтный док.', 'Building a repair dock.', 'Costruisco una officina di riparazione.'], build('dock')),
  F('build-radar', E, new RegExp('(?=.*(постро|строй|возвед|build|construct|costru)).*(радар|radar)|радарн\\S* вышк', 'i'), ['Построю радарную вышку: увидим точную численность врага.', 'Building a radar tower: exact enemy numbers.', 'Costruisco la torre radar: numeri esatti del nemico.'], build('radar')),
  F('build-relay', E, /пункт\S* при[её]м|передов\S* (пункт|баз)|relay|depot|outpost|punto di raccolta|avamposto/i, ['Построю передовой пункт приёма: рейсы станут короче, но их надо защищать.', 'Building a forward depot: shorter trips, more exposure.', 'Costruisco un punto di raccolta avanzato.'], build('relay', '$f')),
  F('build-lab', E, /лаборатор| lab |laborator/i, ['Построю лабораторию: откроются детали второго уровня.', 'Building a lab to unlock tier-two parts.', 'Costruisco il laboratorio per i pezzi di livello due.'], build('lab', 'base')),
  F('build-factory', E, /(второй|ещ[её]|нов|дополнит|построй|строй|нужен).{0,20}завод|(build|second|another).{0,12}factory|(costruisci|seconda).{0,10}fabbrica/i, ['Построю ещё один завод.', 'Building another factory.', 'Costruisco una nuova fabbrica.'], build('factory', 'base')),
  F('build-power', E, /электростанц|генератор|(больше|не хватает) (энерги|электр)|power (plant|station)|generator|more power|centrale|più energia/i, ['Построю электростанцию.', 'Building a power plant.', 'Costruisco una centrale.'], build('power', 'base')),
  F('build-cancel', E, /(отмен|останов|прекрат)\S* (стройк|строительств|постройк)|cancel (the )?(construction|building)|annulla la costruzione/i, ['Отменяю стройку: вернётся 75% цены.', 'Cancelling: 75% refund.', 'Annullo: rimborso del 75%.'], ['{"type":"cancel_build"}']),
  F('focus-crystal', E, /кристалл|crystal|cristall/i, ['Часть добытчиков переключаю на кристаллы.', 'Sending some workers to crystals.', 'Mando alcuni operai sui cristalli.'], ['{"type":"set_focus","deposit":"crystals"}', '{"type":"set_reserve","crystals":80}']),
  F('focus-center', E, /(спорн|центральн|дальн)\S* (месторожд|площадк|рудник|добыч)|contested|central (deposit|mine)|giaciment\S* central/i, ['Отправляю добытчиков к спорным месторождениям. Им нужна охрана.', 'Sending workers to contested deposits. They need escort.', 'Mando gli operai ai giacimenti contesi. Serve scorta.'], ['{"type":"set_focus","deposit":"contested"}']),
  F('focus-home', E, /(добыва|добыч|копа).{0,20}(у базы|дома|безопасн)|mine (at home|safely)|estra.{0,14}(base|sicur)/i, ['Добываем только у базы.', 'Mining at home only.', 'Estraiamo solo vicino alla base.'], ['{"type":"set_focus","deposit":"home"}']),

  F('advance', T, /наступа|в атаку|атакуй|атаковать|впер[её]д|штурм|дави |дави,| вперёд|\battack|advance|push| go |move out|avanti|charge|assault|attacc|avanz|carica/i, ['Наступаем волнами на базу противника.', 'Advancing in waves on the enemy base.', 'Avanziamo a ondate sulla base nemica.'], plan('"stance":"advance"'), { not: /дальнобойн\S* атак|long.?range attack|attacco a distanza|не атакуй|don.?t attack|рейд|raid/i }),
  F('long-range', T, /дальнобойн\S* атак|издалек|(держ|сохран|увелич)\S* (дистанц|подальше|на расстоян)|на (максимальн|предельн)\S* (дистанц|дальн)|long.?range attack|keep (your |the )?distance|from afar|attacco a distanza|mantien\S* la distanza|da lontano/i, ['Бьём с предельной дистанции и отходим, когда враг сближается.', 'Firing from maximum range, backing off when they close in.', 'Colpiamo da distanza massima e arretriamo se si avvicinano.'], plan('"stance":"advance","distance":"max","formation":"line"')),
  F('close', T, /ближн\S* бо|(подойди|подойдите|подъезжай\S*|идите) ближе|get closer|вплотную|в упор|сближ|close (combat|in|range)|point.?blank|corpo a corpo|ravvicinat/i, ['Идём на сближение.', 'Closing in.', 'Andiamo a distanza ravvicinata.'], plan('"distance":"close"')),
  F('hold', T, /(держ|удерж|закреп)\S* (лини|фронт|центр|позиц|строй)| стой|hold|tieni|mantieni la posizione/i, ['Держим линию у центра карты.', 'Holding the line near the centre.', 'Teniamo la linea al centro.'], plan('"stance":"hold"'), { not: /дистанц|distance|distanza/i }),
  F('defend', T, /оборон|защища\S* (баз|штаб)|defend|protect (the )?(base|hq)|difend|difesa/i, ['Отводим армию на оборону базы.', 'Pulling the army back to defend the base.', 'Riporto le truppe a difesa della base.'], plan('"stance":"defend"')),
  F('retreat', T, /отступа|отступи|отход|отойд|(все|всем) назад|назад на базу|вернись|возвращай|back to base|torna\S* (alla base|indietro)|отвед|retreat|fall back|pull back|withdraw|ritir|indietro/i, ['Отходим к штабу и ремонтируемся.', 'Falling back to HQ for repairs.', 'Ci ritiriamo al quartier generale.'], plan('"stance":"retreat"'), { not: /отступа\S* при|при \d+ ?%|retreat at|не отступа|no retreat/i }),
  F('raid', T, /рейд|по (их |вражеск\S* )?добыч|(уничтож|перехват|охот|бей|атакуй)\S* .{0,18}(добытчик|рабоч)|raid|(enemy|their) (miners|workers|economy)|incursion|minatori nemic/i, ['Отправляю быстрые машины в рейд по вражеской добыче.', 'Sending fast machines to raid enemy mining.', 'Mando i veloci a razziare la loro economia.'], plan('"raidShare":0.4'), { not: /охраня|protect|protegg/i }),
  F('raid-all', T, /(все|всеми|всей арми)\S* .{0,12}рейд|all.{0,10}raid/i, ['Вся армия уходит в рейд.', 'The whole army goes raiding.', 'Tutti in razzia.'], plan('"stance":"raid"')),
  F('guard', T, /(охраня|прикро|защит|защища)\S* .{0,12}(добытчик|рабоч|добыч)|(protect|guard|escort) .{0,10}(workers|miners)|protegg\S* gli operai|scort/i, ['Выделяю четыре машины на охрану добытчиков.', 'Four machines will escort the workers.', 'Quattro robot scorteranno gli operai.'], plan('"guards":4')),
  F('vs-arty', T, new RegExp(`${FOE}.{0,30}(артиллер|гаубиц|мином[её]т|artillery|howitzer|artiglieria|obic)|(против|against|contro) .{0,6}(артиллер|гаубиц|artillery|howitzer|artiglieria)`, 'i'), ['Против артиллерии рассредоточимся и пошлём быструю группу.', 'Against artillery we spread out and send a fast group.', 'Contro l’artiglieria ci sparpagliamo e mandiamo un gruppo veloce.'], plan('"formation":"spread","raidShare":0.3')),
  F('vs-flame', T, new RegExp(`${FOE}.{0,30}(огнем|flame|lanciafiamme)|(против|against|contro) .{0,6}(огнем|flame|lanciafiamme)`, 'i'), ['Огнемёты бьют только вплотную: держим дистанцию.', 'Flamers only reach point-blank: keep the distance.', 'I lanciafiamme colpiscono solo da vicino: teniamo la distanza.'], plan('"distance":"max","formation":"line"')),
  F('north', T, /(с|на|по|через) север|северн\S* (фланг|маршрут|путь)|from the north|north(ern)? (flank|route|side)|da nord|a nord/i, ['Идём северным маршрутом.', 'Taking the northern route.', 'Prendiamo la via nord.'], plan('"route":"north"'), { not: new RegExp(BUILD, 'i') }),
  F('south', T, /(с|на|по|через) юг|южн\S* (фланг|маршрут|путь)|from the south|south(ern)? (flank|route|side)|da sud|a sud/i, ['Идём южным маршрутом.', 'Taking the southern route.', 'Prendiamo la via sud.'], plan('"route":"south"'), { not: new RegExp(BUILD, 'i') }),
  F('flank', T, /обойди|обход|фланг|flank|aggira/i, ['Обходим с фланга.', 'Going around the flank.', 'Aggiriamo sul fianco.'], plan('"route":"south","stance":"advance"'), { not: /север|юг|южн|north|south|nord|sud/i }),
  F('direct', T, /напрямую|по центру|прям\S* (путь|дорог)|straight|through the (centre|center|middle)|dritto|dal centro/i, ['Идём по центру.', 'Going through the centre.', 'Passiamo dal centro.'], plan('"route":"direct"')),
  F('wedge', T, /клин|wedge|cuneo/i, ['Строимся клином: броня впереди.', 'Forming a wedge: armour in front.', 'Formazione a cuneo.'], plan('"formation":"wedge"')),
  F('line', T, /(стро|построй|разверн)\S*.{0,14}(линией|в линию|шеренг)|line formation|form (a )?line|formazione in linea/i, ['Разворачиваемся в линию.', 'Forming a line.', 'Formazione in linea.'], plan('"formation":"line"')),
  F('column', T, /колонн|column|colonna/i, ['Идём колонной.', 'Moving in column.', 'In colonna.'], plan('"formation":"column"')),
  F('spread', T, /рассредоточ|рассып|разойд|раздели|шире строй|spread|disperse|scatter|sparpagl|disperd/i, ['Рассредоточиваемся: артиллерии будет труднее.', 'Spreading out against artillery.', 'Ci sparpagliamo contro la loro artiglieria.'], plan('"formation":"spread"')),
  F('t-weak', T, /(слаб|подбит|раненн?)\S*|weak|wounded|debol/i, ['Добиваем слабых первыми.', 'Focusing the weak first.', 'Prima i più deboli.'], plan('"target":"weakest"')),
  F('t-strong', T, /(бей|фокус|сначала|цель|целься|огонь).{0,18}(тяж|сильн|крупн|танк)|(target|focus).{0,14}(heav|strong|tank)|(colpisci|prima).{0,14}(pesant|forti)/i, ['Огонь по самым тяжёлым.', 'Focusing the heaviest.', 'Fuoco sui più pesanti.'], plan('"target":"strongest"')),
  F('t-build', T, /(бей|атакуй|уничтож|ломай|снес|цель).{0,18}(здани|турел|завод|постройк|штаб)|(target|destroy|attack).{0,14}(building|turret|factor|hq)|(colpisci|distrug|attacca).{0,14}(edific|torrett|fabbric)/i, ['Главная цель — постройки.', 'Buildings are the main target.', 'Bersaglio principale: gli edifici.'], plan('"target":"buildings"')),
  F('save', T, /берег|ремонт\S* при|отступа\S* при|не теря|жале|save the|preserve|retreat at|repair at|conserva|risparmia/i, ['Повреждённые машины уходят в ремонт раньше.', 'Damaged machines go for repair earlier.', 'I danneggiati si ritirano prima.'], plan('"retreatHp":$h')),
  F('to-death', T, /до конца|ни шагу назад|не отступа|stand and die|no retreat|to the (end|death)|fino alla fine/i, ['Ремонта не будет: стоим до конца.', 'No repairs: fight to the end.', 'Niente riparazioni: fino alla fine.'], plan('"retreatHp":0')),
  F('mass', T, /(собер|накоп|копи|кулак|больш\S* групп|все вместе)|gather|mass up|build up|big group|raduna|accumula/i, ['Собираем кулак и бьём одной большой волной.', 'Massing for one big wave.', 'Ammassiamo per una grande ondata unica.'], plan('"waveSize":$m'), { not: /парти|batch/i }),
  F('trickle', T, /(сразу|не жд|немедленно|постоянн\S* давлен)|immediately|don.?t wait|constant pressure|subito|senza aspettare/i, ['Атакуем малыми группами без пауз.', 'Attacking in small groups without pause.', 'Attacchiamo a piccoli gruppi senza pause.'], plan('"waveSize":3,"stance":"advance"')),
];

/** Ответы на события боя: автономные предложения агентов. */
const EVENTS: Record<string, { role: AgentRole; say: Say; act: string[] }> = {
  'newModel:heavy': { role: E, say: ['У врага тяжёлая броня. Предлагаю дальнобойную пушку на среднем шасси.', 'Enemy heavy armour spotted. I suggest a long gun on a medium chassis.', 'Corazza pesante nemica. Propongo un cannone a lunga gittata.'], act: ['{"type":"modify_design","set":{"weapon":"longgun","chassis":"medium"},"name":"Anti-tank"}'] },
  'newModel:swarm': { role: E, say: ['Враг берёт числом. Огнемёт и толстый лоб разгонят толпу.', 'The enemy swarms us. A flamer with a thick front will break the crowd.', 'Il nemico attacca in massa. Un lanciafiamme con fronte spesso li disperderà.'], act: ['{"type":"modify_design","set":{"weapon":"flamer","armorFront":"heavy"},"name":"Sweeper"}'] },
  'newModel:arty': { role: T, say: ['Замечена артиллерия. Рассредоточиться и добраться до неё быстрой группой?', 'Artillery spotted. Spread out and send a fast group after it?', 'Artiglieria avvistata. Ci sparpagliamo e mandiamo un gruppo veloce?'], act: plan('"formation":"spread","raidShare":0.3') },
  'newModel:long': { role: E, say: ['У врага дальнобойные пушки. Ответим тем же на среднем шасси: выйдет дешевле, а дальность сравняется.', 'The enemy has long guns. I suggest matching the range on a cheaper medium chassis.', 'Il nemico ha cannoni lunghi. Propongo la stessa gittata su un telaio medio più economico.'], act: ['{"type":"modify_design","set":{"chassis":"medium","weapon":"longgun"},"name":"Sniper"}'] },
  waveLost: { role: T, say: ['Волна разбита. Соберём кулак побольше и будем чинить повреждённых?', 'The wave is gone. Mass a bigger one and repair the damaged?', 'Ondata persa. Ne raduniamo una più grande e ripariamo i danneggiati?'], act: plan('"waveSize":9,"retreatHp":0.35,"formation":"wedge"') },
  baseAttacked: { role: T, say: ['Нас атакуют на базе! Отвести армию на оборону?', 'Our base is under attack! Pull the army back to defend?', 'La base è sotto attacco! Riporto le truppe in difesa?'], act: plan('"stance":"defend"') },
  workerLost: { role: T, say: ['Теряем добытчиков. Выделить охрану?', 'We are losing workers. Assign an escort?', 'Perdiamo operai. Assegno una scorta?'], act: plan('"guards":3') },
  lowPower: { role: E, say: ['Энергии не хватает: завод и добыча замедлились. Построить электростанцию?', 'Power is short: factory and mining slowed. Build a power plant?', 'Manca energia. Costruisco una centrale?'], act: ['{"type":"build","building":"power","place":"base","workers":1}'] },
  richMetal: { role: E, say: ['Металл лежит без дела: один завод не успевает. Построить второй?', 'Metal is piling up: one factory cannot keep up. Build another?', 'Il metallo si accumula: una fabbrica non basta. Ne costruisco un’altra?'], act: ['{"type":"build","building":"factory","place":"base","workers":2}'] },
  depositDry: { role: E, say: ['Домашняя площадка иссякает. Перебросить добытчиков к центру?', 'The home deposit is running dry. Move workers to the centre?', 'Il giacimento di casa si esaurisce. Sposto gli operai al centro?'], act: ['{"type":"set_focus","deposit":"contested"}'] },
  review: { role: T, say: ['План действует.', 'The plan holds.', 'Il piano regge.'], act: plan('"stance":"advance"') },
};

const NUM: Record<string, number> = {
  один: 1, одну: 1, два: 2, две: 2, двух: 2, три: 3, трёх: 3, трех: 3, четыре: 4, четырёх: 4, четырех: 4, пять: 5, пяти: 5, шесть: 6, шести: 6, семь: 7, семи: 7, восемь: 8, восьми: 8, девять: 9, десять: 10, десяти: 10, двенадцать: 12, двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20, thirty: 30, forty: 40, fifty: 50, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, venti: 20, trenta: 30,
};
export function firstNumber(s: string): number | null {
  const d = s.match(/\d+/);
  if (d) return Number(d[0]);
  for (const w of s.toLowerCase().split(/[^a-zа-яё]+/i)) if (Object.hasOwn(NUM, w)) return NUM[w]!;
  return null;
}
/** Предел цены и требование к скорости — общие ограничения для любого изменения конструкции. */
function limits(s: string): string[] {
  const out: string[] = [], key = /(стоимост|цен[аыу]|дорож|cost|expens|pric|costo|car[ao] )/i;
  if (key.test(s)) {
    const n = firstNumber(s.slice(s.search(key)));
    const pct = /четверт|quarter|un quarto/i.test(s) ? 25 : /трет|third|un terzo/i.test(s) ? 33 : /половин|half|metà/i.test(s) ? 50 : n && /%|процент|percent|per cento/i.test(s) ? n
      : /не дорож|без удорож|не увелич|no more expens|same (cost|price)|don.?t (raise|increase)|senza aument|stesso costo|non aumentare/i.test(s) ? 3 : null;
    if (pct !== null) out.push(`"maxCostIncreasePct":${pct}`);
  }
  if (/без потер\S* скорост|не (потеря|снижа|уменьша|жертву)\S* скорост|сохран\S* скорост|не медленнее|(without losing|keep( the)?|same) speed|senza perdere veloc|stessa velocit/i.test(s)) out.push('"minSpeedPct":95');
  return out;
}

export class FixtureClient implements LlmClient {
  readonly name = 'fixture' as const;
  delay: number;
  constructor(delay = 450) { this.delay = delay; }
  async complete(r: LlmRequest, signal: AbortSignal): Promise<LlmResponse> {
    const text = fixtureReply(r), ms = this.delay ? this.delay + Math.min(500, text.length) : 0;
    if (ms) await new Promise<void>((ok, bad) => { const t = setTimeout(ok, ms); signal.addEventListener('abort', () => { clearTimeout(t); bad(new Error('отменено')); }, { once: true }); });
    return { text, tokensIn: estTokens(r.system + r.user), tokensOut: estTokens(text), ms };
  }
}

export function fixtureReply(r: LlmRequest): string {
  const li = r.lang === 'ru' ? 0 : r.lang === 'en' ? 1 : 2, s = ` ${r.instruction.toLowerCase()} `;
  if (r.kind === 'event') {
    const e = EVENTS[r.instruction] ?? EVENTS.review!;
    return e.role === r.role ? `{"say":${JSON.stringify(e.say[li])},"actions":[${e.act.join(',')}]}` : JSON.stringify({ say: '', actions: [], handoff: e.role });
  }
  const mine = SWAP.reduce((a, re) => a.replace(re, ' поставь '), s), own = mine.replace(new RegExp(`${FOE}[^,.;!?]*`, 'gi'), ' ');
  const match = (role: AgentRole): Fix[] => { const h = FIXTURES.filter((f) => { const x = f.id.startsWith('vs-') ? s : own; return f.role === role && f.re.test(x) && !f.not?.test(x); }), soft = h.find((f) => f.soft); return soft ? [soft] : h; };
  let hits = match(r.role);
  if (hits.some((f) => f.id.startsWith('vs-'))) hits = hits.filter((f) => !/^(weapon|chassis)/.test(f.id));
  if (!hits.length) {
    const other: AgentRole = r.role === E ? T : E;
    if (match(other).length) return JSON.stringify({ say: '', actions: [], handoff: other });
    const q = ['Не понял приказ. Скажите, что изменить в машине или как вести бой.', 'I did not get that. Tell me what to change in the machine or how to fight.', 'Non ho capito. Dimmi cosa cambiare nel robot o come combattere.'][li]!;
    const o: Say[] = r.role === E ? [['Усиль лобовую броню', 'More front armour', 'Più corazza anteriore'], ['Поставь пушку', 'Mount a cannon', 'Monta un cannone'], ['Построй турель', 'Build a turret', 'Costruisci una torretta']]
      : [['Наступай', 'Attack', 'Attacca'], ['Держи линию', 'Hold the line', 'Tieni la linea'], ['Обороняйся', 'Defend the base', 'Difendi la base']];
    return JSON.stringify({ say: q, actions: [{ type: 'clarify', question: q, options: o.map((x) => x[li]) }] });
  }
  const n = firstNumber(s), pct = s.match(/(\d+) ?(%|процент|percent|per cento)/);
  const place = /север|north|nord/.test(s) ? 'north' : /юг|южн|south|sud/.test(s) ? 'south' : /передов|впереди|в центр|forward|front ?line|avanzat|al centro/.test(s) ? 'forward' : 'base';
  const vars: Record<string, string> = {
    n: String(Math.max(1, Math.min(12, n ?? r.hints.batch))), w: String(Math.min(14, r.hints.workers + (n && n < 6 ? n : 2))), p: place, f: place === 'base' ? 'forward' : place,
    b: /(двумя|два рабоч|двух рабоч|вдво[её]м|быстрее|two workers|faster|due operai)/.test(s) ? '2' : '1', h: pct ? String(Math.min(0.7, Number(pct[1]) / 100)) : '0.4', m: String(n && n > 2 ? Math.min(30, n) : 12),
  };
  const q3: Say[] = [['Что важнее?', 'What matters most?', 'Cosa conta di più?'], ['Больше брони, скорость не важна', 'More armor, speed can go', 'Più corazza, la velocità non conta'], ['Сделай быстрее и дешевле', 'Make it faster and cheaper', 'Più veloce ed economico'], ['Дальнобойная пушка на гусеницах', 'Long range gun on tracks', 'Cannone a lunga gittata su cingoli']];
  const acts = hits.flatMap((f) => f.act).map((a) => a.replace(/\$([a-z])/g, (_, k: string) => vars[k] ?? '').replace('@q', q3[0]![li]!).replace(/@o(\d)/g, (_, d: string) => q3[Number(d)]![li]!));
  // Несколько правок конструкции сливаются в одну команду с общими ограничениями.
  type Mod = { set?: object; adjust?: object; prefer?: string };
  const isMod = (a: string): boolean => a.includes('modify_design'), mods = acts.filter(isMod).map((a) => JSON.parse(a) as Mod), out = acts.filter((a) => !isMod(a)), lim = mods.length ? limits(s) : [];
  if (mods.length) {
    const m: Mod = Object.assign({}, ...mods, { set: Object.assign({}, ...mods.map((x) => x.set)), adjust: Object.assign({}, ...mods.map((x) => x.adjust)) });
    out.unshift(JSON.stringify(m).replace(/}$/, (lim.length ? ',' + lim.join(',') : '') + '}'));
  }
  // «Построй две турели» — две отдельные стройки.
  const sites = n && n > 1 && n <= 3 && !/рабоч|добытчик|worker|operai/.test(s) ? out.filter((a) => a.includes('"type":"build"')) : [];
  for (let i = 1; i < (n ?? 1) && sites.length === 1; i++) out.push(sites[0]!);
  const say = hits.slice(0, 3).map((f) => f.say[li]).join(' ') + (lim.some((x) => x.includes('Cost')) ? ' ' + ['Стоимость удержу в пределах лимита.', 'I will keep the cost within the limit.', 'Terrò il costo entro il limite.'][li]! : '');
  return `{"say":${JSON.stringify(say)},"actions":[${out.join(',')}]}`;
}
