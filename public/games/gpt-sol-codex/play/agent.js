import { BUILDINGS } from './engine.js';
import { calculate } from './design.js';

const FIXTURES = [
  [
    /ретир|отступ|назад|retreat|fall back|ritirata/,
    { type: 'tactic', plan: 'retreat' },
  ],
  [
    /дистанц|дальнобойная атака|обстрел|hold range|keep.*range|ranged attack|distanza/,
    { type: 'tactic', plan: 'range' },
  ],
  [/фланг|обход|flank|aggira/, { type: 'tactic', plan: 'flank' }],
  [
    /защит.*(рабоч|добыт)|охран.*(рабоч|добыт)|protect.*worker|proteggi.*operai/,
    { type: 'tactic', plan: 'guard' },
  ],
  [
    /оборон|удерж|стой|hold position|defend|difendi/,
    { type: 'tactic', plan: 'hold' },
  ],
  [
    /наступ|атакуй|в атаку|attack|advance|attacca/,
    { type: 'tactic', plan: 'advance' },
  ],
  [
    /добытчика|нового рабочего|train.*worker|recluta.*operaio/,
    { type: 'worker' },
  ],
];

const CONSTRUCTION = [
  [/артиллер|artillery|artiglier/, 'artillery'],
  [/турел|turret|torretta/, 'turret'],
  [/ремонт|repair dock|officina/, 'dock'],
  [/радар|radar/, 'radar'],
  [/депо|пункт.*при|depot|deposito/, 'depot'],
  [/лаборатор|lab/, 'lab'],
  [/генератор|электростан|generator|generatore/, 'generator'],
  [/завод|factory|fabbrica/, 'factory'],
];

const OPTIONS = [
  [/(тяж[её]л.*шасси|титан|heavy chassis|telaio pesante)/, 'chassis', 'heavy'],
  [/средн.*шасси|бастион|medium chassis|telaio medio/, 'chassis', 'medium'],
  [/л[её]гк.*шасси|light chassis|telaio leggero/, 'chassis', 'light'],
  [/реактив.*брон|reactive armor|corazza reattiva/, 'armor', 'reactive'],
  [
    /максимум.*брони|утяжел.*брон|heavy armor|corazza pesante/,
    'armor',
    'plated',
  ],
  [/брон|armor|corazza/, 'armor', 'front'],
  [/рельсотр|railgun|rotaia/, 'weapon', 'rail'],
  [/плазм|plasma/, 'weapon', 'plasma'],
  [/дальнобо|дальн.*пуш|пушк|cannon|cannone/, 'weapon', 'cannon'],
  [/импульс|ближн.*бой|pulse|close.range|impulsi/, 'weapon', 'pulse'],
  [/ускор|форсаж|быстр|мощн.*двиг|faster|turbo|velocità/, 'drive', 'turbo'],
  [
    /стандарт.*(двиг|привод)|standard drive|motore standard/,
    'drive',
    'standard',
  ],
  [
    /постав.*радар|модул.*радар|радар.*модул|equip.*radar|radar module|monta.*radar/,
    'sensor',
    'radar',
  ],
  [/сними.*радар|remove.*radar|rimuovi.*radar/, 'sensor', 'none'],
];

const EQUIPMENT_ORDER =
  /^(?:(?:пожалуйста|please|per favore)[,\s]+)?(?:усиль|поставь|установи|замени|добавь|оснасти|сними|убери|облегчи|ускорь|утяжели|сделай|reinforce|equip|replace|add|install|remove|make|rinforza|monta|sostituisci|aggiungi|rimuovi|aumenta)(?=\s|$)/;

export function agentContext(game, team = 0, language = 'ru') {
  const { economy, map } = game;
  const side = economy[team];
  return {
    language,
    level: game.level,
    map: map.description || 'open arena',
    doctrine: side.plan.id,
    resources: {
      metal: side.metal,
      parts: side.parts,
      crystals: side.crystals,
      power: side.capacity - side.draw,
    },
    design: { ...side.design },
    queue: side.queue.map((batch) => batch.remaining),
    buildings: Object.entries(BUILDINGS)
      .filter(([, data]) => game.level >= data.min)
      .map(([name]) => name),
    contacts: Array.from(game.intel[team].values())
      .sort((a, b) => b.at - a.at)
      .slice(0, 12),
    radar: game.active(team, 'radar').some((building) => building.powered)
      ? {
          army: game.units.filter((unit) => unit.team !== team && unit.hp > 0)
            .length,
          production: economy[1 - team].queue[0]?.design ?? null,
        }
      : null,
  };
}

// A local fixture provider with the same JSON boundary as an external agent.
export async function fixedProvider({ instruction, context }) {
  const command = instruction.toLowerCase().trim();
  const number = command.match(/\b(\d{1,3})\b/)?.[1];
  if (/резерв|запас.*кристалл|crystal reserve|riserva.*cristall/.test(command))
    return { type: 'reserve', amount: Number(number ?? 50) };
  if (/^\s*(построй|сооруди|build|costruisci)/.test(command)) {
    const building = CONSTRUCTION.find(([pattern]) =>
      pattern.test(command),
    )?.[1];
    const site = /север|north|nord/.test(command)
      ? 'north'
      : /юг|south|sud/.test(command)
        ? 'south'
        : /передов|front|avamposto/.test(command)
          ? 'front'
          : 'base';
    if (building)
      return {
        type: 'build',
        building,
        site,
        workers: /дву|двумя|two workers|due operai/.test(command) ? 2 : 1,
      };
  }
  if (
    /выпус|выпуст|произвед|партию|produce|deploy|produci/.test(command) &&
    !/брон|armor|corazza|пушк|weapon|cannon/.test(command)
  ) {
    const words = [
      [/\b(one|uno)\b|одного/, 1],
      [/\b(two|due)\b|двух/, 2],
      [/\b(four|quattro)\b|четыр/, 4],
      [/\b(five|cinque)\b|пять/, 5],
      [/\b(six|sei)\b|шесть/, 6],
    ];
    return {
      type: 'produce',
      count: Number(
        number ?? words.find(([pattern]) => pattern.test(command))?.[1] ?? 3,
      ),
    };
  }
  const parts = {};
  for (const [pattern, slot, option] of OPTIONS)
    if (!parts[slot] && pattern.test(command)) parts[slot] = option;
  if (
    /облегчи.*брон|сними.*брон|убери.*брон|less armor|lighter armor|meno corazza/.test(
      command,
    )
  )
    parts.armor = 'light';
  if (
    /меньше скорости|скоростью можно|less speed|sacrifice speed|meno velocità/.test(
      command,
    )
  )
    delete parts.drive;

  const hasParts = Object.keys(parts).length > 0;
  // A command that starts with an equipment change can contain stray tactical words.
  const equipmentOrder = hasParts && EQUIPMENT_ORDER.test(command);
  const conditional =
    /(%|процент|percent)/.test(command) &&
    /отступ|retreat|ritira/.test(command);
  const fixture = equipmentOrder
    ? undefined
    : FIXTURES.find(
        ([pattern, action]) =>
          !(conditional && action.plan === 'retreat') && pattern.test(command),
      );
  if (!equipmentOrder && conditional && !fixture && number)
    return {
      type: 'tactic',
      plan: context.doctrine,
      retreat: Number(number) / 100,
    };
  if (fixture) {
    if (fixture[1].type !== 'tactic') return { ...fixture[1] };
    const plan = { ...fixture[1] };
    if (/колонн|column|colonna/.test(command)) plan.formation = 'column';
    if (/широк|wide|larga/.test(command)) plan.formation = 'wide';
    if (/цель.*рабоч|target workers|bersaglio.*operai/.test(command))
      plan.priority = 'workers';
    if (/цель.*здани|target buildings|bersaglio.*edifici/.test(command))
      plan.priority = 'buildings';
    if (/цель.*тяж|target armor|bersaglio.*pesant/.test(command))
      plan.priority = 'armor';
    if (conditional && number) plan.retreat = Number(number) / 100;
    return plan;
  }
  if (!hasParts || !context.design) return null;
  const action = { type: 'design', parts };
  const percentage = command.match(/(\d+)\s*(?:%|процент|percent)/)?.[1];
  if (/стоим|дороже|бюджет|cost|budget|prezz/.test(command) && percentage)
    action.budget = Number(percentage) / 100;
  else if (/четверть|quarter|quarto/.test(command)) action.budget = 0.25;
  return action;
}

export async function interpret(
  game,
  instruction,
  { language = 'ru', provider = fixedProvider } = {},
) {
  const raw = await provider({
    instruction,
    context: agentContext(game, 0, language),
  });
  if (!raw) return { issue: 'clarify' };
  const issue = game.validate(raw);
  if (!issue) return { action: raw };
  if (
    raw.type !== 'design' ||
    !['budget', 'volume', 'power', 'stability', 'technology'].includes(issue)
  )
    return { issue };
  const supplied = Object.entries(raw.parts);
  const variants = [];
  for (let mask = 1; mask < 2 ** supplied.length; mask++) {
    const parts = Object.fromEntries(
      supplied.filter((_, index) => mask & (1 << index)),
    );
    if (
      !Object.entries(parts).some(
        ([slot, part]) => game.economy[0].design[slot] !== part,
      )
    )
      continue;
    const candidate = { ...raw, parts };
    const support =
      raw.parts.weapon === 'rail' || raw.parts.weapon === 'plasma'
        ? {
            ...candidate,
            parts: {
              chassis: raw.parts.weapon === 'rail' ? 'heavy' : 'medium',
              ...parts,
            },
          }
        : null;
    for (const action of [candidate, support]) {
      if (!action || game.validate(action)) continue;
      const stats = calculate(
        { ...game.economy[0].design, ...action.parts },
        game.rules(0),
      );
      variants.push({
        action,
        accepted: Object.keys(parts).length,
        cost: stats.metal + stats.parts + stats.crystals,
      });
    }
  }
  variants.sort((a, b) => b.accepted - a.accepted || a.cost - b.cost);
  return variants.length
    ? { action: variants[0].action, compromise: issue }
    : { issue };
}
