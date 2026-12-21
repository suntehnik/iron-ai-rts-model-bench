/** Fixed canned LLM responses used instead of network calls (isolated environment). */
import type { AgentResponse } from '../sim/actions';

export interface Fixture {
  id: string;
  patterns: RegExp[];
  response: AgentResponse;
  replies: [string, string, string]; // ru, en, it
}

export const FIXTURES: Fixture[] = [
  {
    id: 'front-armor-cannon',
    patterns: [/брон.*пушк|пушк.*брон|лобов.* брон.*пушк|armor.*cannon|cannon.*armor|corazza.*cannone|cannone.*corazza/],
    response: {
      reply: '',
      actions: [{ type: 'design.set', design: { chassis: 'medium', armor: 'reinforced', weapon: 'cannon', engine: 'std', module: 'none' } }],
    },
    replies: [
      'Усилю лобовую броню и поставлю дальнобойную пушку на среднее шасси. Машина станет медленнее и дороже, зато бьёт дальше вражеских бластеров. Новая конфигурация пойдёт в следующую партию.',
      'I will reinforce the front armor and mount a long-range cannon on a medium chassis. Slower and pricier, but it outranges enemy blasters. The new config goes into the next batch.',
      'Rinforzerò la corazza frontale e monterò un cannone a lunga gittata su telaio medio. Più lento e costoso, ma supera in gittata i blaster nemici. La nuova configurazione andrà nel prossimo lotto.',
    ],
  },
  {
    id: 'more-armor-less-speed',
    patterns: [/больше брон|усиль брон|тяжёл.* брон|more armor|heavy armor|più corazza|corazza pesante/],
    response: {
      reply: '',
      actions: [{ type: 'design.set', design: { chassis: 'heavy', armor: 'heavy', weapon: 'cannon', engine: 'turbo', module: 'cooler' } }],
    },
    replies: [
      'Ставлю тяжёлую броню на тяжёлое шасси с пушкой и турбоприводом. Скорость заметно упадёт, стоимость вырастет, зато линия будет держаться долго. Изменения — со следующей партии.',
      'Heavy armor on a heavy chassis with a cannon and turbo drive. Speed drops a lot and cost rises, but the line will hold. Changes apply to the next batch.',
      'Corazza pesante su telaio pesante con cannone e turbo. La velocità cala molto e il costo sale, ma la linea terrà. Le modifiche valgono dal prossimo lotto.',
    ],
  },
  {
    id: 'fast',
    patterns: [/скорост|быстр|fast|speed|veloc/],
    response: {
      reply: '',
      actions: [{ type: 'design.set', design: { chassis: 'light', armor: 'plates', weapon: 'blaster', engine: 'turbo', module: 'none' } }],
    },
    replies: [
      'Лёгкое шасси, турбопривод, бластер и лёгкие пластины. Быстрая и дешёвая машина для обходов и рейдов, но броня слабая. Со следующей партии.',
      'Light chassis, turbo drive, blaster and light plates. Fast and cheap for flanks and raids, but thin armor. Next batch onward.',
      'Telaio leggero, turbo, blaster e piastre leggere. Veloce ed economico per aggiramenti e incursioni, ma corazza debole. Dal prossimo lotto.',
    ],
  },
  {
    id: 'cheap-swarm',
    patterns: [/дешев|массов|cheap|swarm|economic|mass/],
    response: {
      reply: '',
      actions: [
        { type: 'design.set', design: { chassis: 'light', armor: 'none', weapon: 'blaster', engine: 'std', module: 'none' } },
        { type: 'production.batch', size: 8 },
      ],
    },
    replies: [
      'Самый дешёвый вариант: лёгкое шасси без брони, бластер. Запускаю партию из 8 — числом задавим. Качество отдельной машины низкое.',
      'Cheapest option: light chassis, no armor, blaster. Launching a batch of 8 — win by numbers. Individual quality is low.',
      'Opzione più economica: telaio leggero senza corazza, blaster. Lancio un lotto da 8: vinciamo col numero. Qualità individuale bassa.',
    ],
  },
  {
    id: 'plasma',
    patterns: [/плазм|plasma/],
    response: { reply: '', actions: [{ type: 'design.set', design: { chassis: 'medium', armor: 'reinforced', weapon: 'plasma', engine: 'turbo', module: 'none' } }] },
    replies: ['Плазменная пушка: высокий урон, но сильное тепловыделение и нужен турбопривод. Требуется лаборатория и кристаллы.', 'Plasma gun: high damage but heavy heat and a turbo drive is required. Needs a lab and crystals.', 'Cannone al plasma: alto danno ma molto calore e serve il turbo. Servono laboratorio e cristalli.'],
  },
  {
    id: 'railgun',
    patterns: [/рельс|railgun/],
    response: { reply: '', actions: [{ type: 'design.set', design: { chassis: 'heavy', armor: 'heavy', weapon: 'railgun', engine: 'turbo', module: 'cooler' } }] },
    replies: ['Рельсотрон на тяжёлом шасси: дальность 18, стреляет только с остановки. Очень дорого, нужна лаборатория.', 'Railgun on a heavy chassis: range 18, fires only when stopped. Very expensive, requires a lab.', 'Railgun su telaio pesante: gittata 18, spara solo da fermo. Costosissimo, serve il laboratorio.'],
  },
  {
    id: 'howitzer',
    patterns: [/гаубиц|howitzer|obice|артилл/],
    response: { reply: '', actions: [{ type: 'design.set', design: { chassis: 'medium', armor: 'plates', weapon: 'howitzer', engine: 'turbo', module: 'radar' } }] },
    replies: ['Гаубица стреляет навесом через лес по подсвеченным целям, минимальная дистанция 6. Ставлю радар для обзора. Нужна лаборатория.', 'The howitzer fires indirectly over forest at spotted targets, min range 6. Adding a radar module for vision. Requires a lab.', 'L’obice spara ad alzo sopra il bosco su bersagli segnalati, gittata minima 6. Aggiungo il radar. Serve il laboratorio.'],
  },
  {
    id: 'reactive',
    patterns: [/реактивн|reactive|reattiv/],
    response: { reply: '', actions: [{ type: 'design.set', design: { chassis: 'medium', armor: 'reactive', weapon: 'cannon', engine: 'turbo', module: 'none' } }] },
    replies: ['Реактивная броня гасит четверть урона и легче тяжёлой. Нужны лаборатория и кристаллы.', 'Reactive armor absorbs a quarter of damage and is lighter than heavy plates. Needs a lab and crystals.', 'La corazza reattiva assorbe un quarto del danno ed è più leggera. Servono laboratorio e cristalli.'],
  },
  {
    id: 'keep-distance',
    patterns: [/дальнобойн.* атаку|держ.* дистанц|keep.* distance|long.range attack|attacco.* distanza/],
    response: { reply: '', actions: [{ type: 'tactics.set', tactics: { stance: 'attack', rangeFactor: 1.0, targetPriority: 'nearest' } }] },
    replies: ['Наступаю, держа максимальную дистанцию огня. Дальнобойные машины будут отходить при сближении врага.', 'Advancing while keeping maximum firing distance. Ranged units will back off when the enemy closes in.', 'Avanzo mantenendo la massima distanza di fuoco. Le unità a lungo raggio arretrano se il nemico si avvicina.'],
  },
  {
    id: 'attack',
    patterns: [/наступ|атак|attack|attacca|advance|вперёд/],
    response: { reply: '', actions: [{ type: 'tactics.set', tactics: { stance: 'attack', guardWorkers: false } }] },
    replies: ['Армия наступает на базу противника. Добытчики остаются без прикрытия.', 'The army advances on the enemy base. Workers are left without cover.', 'L’esercito avanza sulla base nemica. I raccoglitori restano senza copertura.'],
  },
  {
    id: 'defend',
    patterns: [/оборон|защищ|держ.* позиц|defend|difendi|hold/],
    response: { reply: '', actions: [{ type: 'tactics.set', tactics: { stance: 'defend', guardWorkers: true } }] },
    replies: ['Перехожу к обороне базы и прикрываю добытчиков.', 'Switching to base defense and covering the workers.', 'Passo alla difesa della base e copro i raccoglitori.'],
  },
  {
    id: 'retreat',
    patterns: [/отступ|retreat|ritira/],
    response: { reply: '', actions: [{ type: 'tactics.set', tactics: { stance: 'retreat', retreatHp: 0.35 } }] },
    replies: ['Все машины отходят к штабу и ремонтным докам на восстановление.', 'All units fall back to the HQ and repair docks to recover.', 'Tutte le unità ripiegano al quartier generale e ai dock per riparazioni.'],
  },
  {
    id: 'harass',
    patterns: [/рейд|харасс|harass|incurs/],
    response: { reply: '', actions: [{ type: 'tactics.set', tactics: { stance: 'harass', targetPriority: 'workers' } }] },
    replies: ['Отправляю рейд на вражеских добытчиков — подрываю их экономику.', 'Sending a raid against enemy workers to cripple their economy.', 'Mando un’incursione contro i raccoglitori nemici per colpirne l’economia.'],
  },
  {
    id: 'guard-workers',
    patterns: [/охран.* рабоч|защит.* добыт|охран.* добыт|guard.* worker|proteggi.* raccoglit/],
    response: { reply: '', actions: [{ type: 'tactics.set', tactics: { guardWorkers: true } }] },
    replies: ['Боевые машины будут перехватывать врагов рядом с добытчиками.', 'Combat units will intercept enemies near the workers.', 'Le unità da combattimento intercetteranno i nemici vicino ai raccoglitori.'],
  },
  {
    id: 'turret',
    patterns: [/турел|turret|torretta/],
    response: { reply: '', actions: [{ type: 'build.place', building: 'turret', site: 'base' }] },
    replies: ['Заказываю турель на базе: дальность 15, 35 урона в секунду. Добытчик возведёт её.', 'Ordering a turret at base: range 15, 35 damage per second. A worker will build it.', 'Ordino una torretta in base: gittata 15, 35 danni al secondo. La costruirà un raccoglitore.'],
  },
  {
    id: 'dock',
    patterns: [/ремонтн.* док|док|repair dock|dock/],
    response: { reply: '', actions: [{ type: 'build.place', building: 'dock', site: 'base' }] },
    replies: ['Строю ремонтный док: 25 прочности в секунду для отступающих машин.', 'Building a repair dock: 25 hull per second for retreating units.', 'Costruisco un dock di riparazione: 25 scafo al secondo per le unità in ritirata.'],
  },
  {
    id: 'radar',
    patterns: [/радар|radar/],
    response: { reply: '', actions: [{ type: 'build.place', building: 'radar', site: 'base' }] },
    replies: ['Радарная вышка даст обзор 40 и точные разведданные о численности и модели противника.', 'A radar tower gives vision 40 plus exact intel on enemy count and current design.', 'La torre radar dà vista 40 e informazioni esatte su numero e modello nemico.'],
  },
  {
    id: 'lab',
    patterns: [/лаборатор|laborator|lab/],
    response: { reply: '', actions: [{ type: 'build.place', building: 'lab', site: 'base' }] },
    replies: ['Лаборатория откроет детали второго уровня: плазму, рельсотрон, реактивную броню и гаубицу.', 'The lab unlocks tier-2 parts: plasma, railgun, reactive armor and howitzer.', 'Il laboratorio sblocca i componenti di livello 2: plasma, railgun, corazza reattiva e obice.'],
  },
  {
    id: 'depot',
    patterns: [/пункт приёма|передов.* пункт|depot|deposito/],
    response: { reply: '', actions: [{ type: 'build.place', building: 'depot', site: 'forward' }] },
    replies: ['Передовой пункт приёма у спорных месторождений: рейсы короче, но точка уязвима.', 'A forward depot near contested deposits: shorter trips, but exposed.', 'Un deposito avanzato presso i giacimenti contesi: viaggi più brevi ma esposto.'],
  },
  {
    id: 'factory',
    patterns: [/завод|factory|fabbrica/],
    response: { reply: '', actions: [{ type: 'build.place', building: 'factory', site: 'base' }] },
    replies: ['Заказываю новый завод на базе.', 'Ordering a new factory at base.', 'Ordino una nuova fabbrica in base.'],
  },
  {
    id: 'power',
    patterns: [/электростанц|power plant|centrale/],
    response: { reply: '', actions: [{ type: 'build.place', building: 'power', site: 'base' }] },
    replies: ['Строю электростанцию: +120 кВт мощности базы.', 'Building a power plant: +120 kW of base power.', 'Costruisco una centrale: +120 kW di potenza.'],
  },
  {
    id: 'crystal-reserve',
    patterns: [/резерв.* кристалл|кристалл.* резерв|crystal reserve|riserva.* cristall/],
    response: { reply: '', actions: [{ type: 'economy.crystalReserve', value: 80 }] },
    replies: ['Поднимаю резерв кристаллов до 80 — часть добытчиков переключится на них.', 'Raising the crystal reserve to 80 — some workers will switch to crystals.', 'Alzo la riserva di cristalli a 80: alcuni raccoglitori passeranno ai cristalli.'],
  },
  {
    id: 'workers',
    patterns: [/добытчик|больше рабоч|worker|raccoglit/],
    response: { reply: '', actions: [{ type: 'production.workers', count: 2 }] },
    replies: ['Заказываю двух добытчиков в штабе.', 'Ordering two workers from the HQ.', 'Ordino due raccoglitori al quartier generale.'],
  },
  {
    id: 'components',
    patterns: [/компонент|component/],
    response: { reply: '', actions: [{ type: 'production.components', amount: 50 }] },
    replies: ['Завод переключается на выпуск компонентов: 20 металла → 10 компонентов.', 'The factory switches to components: 20 metal → 10 components.', 'La fabbrica passa ai componenti: 20 metallo → 10 componenti.'],
  },
  {
    id: 'batch',
    patterns: [/парти|batch|lotto/],
    response: { reply: '', actions: [{ type: 'production.batch', size: 6 }] },
    replies: ['Запускаю партию из 6 машин текущей конструкции.', 'Launching a batch of 6 units of the current design.', 'Lancio un lotto di 6 unità del progetto attuale.'],
  },
];
