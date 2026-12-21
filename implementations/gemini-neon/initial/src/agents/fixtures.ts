import {
  ARMOR_CATALOG,
  CHASSIS_CATALOG,
  computeBlueprintStats,
  DRIVE_CATALOG,
  MODULE_CATALOG,
  WEAPON_CATALOG,
} from '../engine/catalog.ts';
import type { GameSimulation } from '../engine/simulation.ts';
import type {
  ArmorId,
  BuildingType,
  BuildPadZone,
  ChassisId,
  DriveId,
  Faction,
  Language,
  ModuleId,
  RobotBlueprint,
  WeaponId,
} from '../types/game.ts';
import type { CommanderActionPayload, EngineerActionPayload } from './types.ts';

/**
 * Explicit fixed LLM JSON response fixtures for deterministic isolated verification
 * (Prompt requirement: "Для проверки интерфейса LLM в изолированной среде используй фиксированные ответы вместо сетевых вызовов").
 */
export interface NamedLLMFixture {
  id: string;
  role: 'engineer' | 'commander';
  triggerPhrase: string;
  rawJsonResponse: string;
}

export const LLM_FIXED_FIXTURES: NamedLLMFixture[] = [
  {
    id: 'brief_frontal_armor_long_cannon_budget_25',
    role: 'engineer',
    triggerPhrase:
      'Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть',
    rawJsonResponse: JSON.stringify({
      kind: 'propose_blueprint',
      maxCostIncreaseRatio: 0.25,
      blueprint: {
        id: 'bp-fix-frontal-long',
        name: 'Mk-2 Bastion Line',
        chassis: 'medium',
        armor: 'heavy_frontal',
        weapon: 'long_cannon',
        drive: 'standard_drive',
        module: 'none',
      },
      explanation:
        'Усилю лобовую броню и поставлю дальнобойную пушку; если выйдет за +25% цены, движок подберёт компромисс в пределах лимита.',
    } satisfies EngineerActionPayload),
  },
  {
    id: 'heavy_siege_tank',
    role: 'engineer',
    triggerPhrase: 'Сделай тяжёлый танк с мощной пушкой',
    rawJsonResponse: JSON.stringify({
      kind: 'propose_blueprint',
      blueprint: {
        id: 'bp-fix-heavy',
        name: 'Mk-3 Goliath',
        chassis: 'heavy',
        armor: 'heavy_frontal',
        weapon: 'long_cannon',
        drive: 'heavy_torque',
        module: 'cooler',
      },
      explanation:
        'Тяжёлое гусеничное шасси, лобовая броня и дальнобойная пушка. Высокая живучесть, но ниже скорость и дольше сборка.',
    } satisfies EngineerActionPayload),
  },
  {
    id: 'fast_radar_scout',
    role: 'engineer',
    triggerPhrase: 'Быстрый лёгкий разведчик с радаром',
    rawJsonResponse: JSON.stringify({
      kind: 'propose_blueprint',
      blueprint: {
        id: 'bp-fix-scout',
        name: 'Mk-2 Recon',
        chassis: 'light',
        armor: 'light_alloy',
        weapon: 'autocannon',
        drive: 'turbo_drive',
        module: 'radar_pod',
      },
      explanation:
        'Лёгкое шасси с форсированным приводом и радарным модулем (+30% обзор). Отлично для разведки и флангов.',
    } satisfies EngineerActionPayload),
  },
  {
    id: 'forest_artillery_mortar',
    role: 'engineer',
    triggerPhrase: 'Поставь миномёт для стрельбы через лес',
    rawJsonResponse: JSON.stringify({
      kind: 'propose_blueprint',
      blueprint: {
        id: 'bp-fix-mortar',
        name: 'Mk-2 Howitzer',
        chassis: 'medium',
        armor: 'composite',
        weapon: 'mortar',
        drive: 'standard_drive',
        module: 'cooler',
      },
      explanation:
        'Установлен миномёт: стреляет навесом через лес по подсвеченным целям, требует остановки для развёртывания.',
    } satisfies EngineerActionPayload),
  },
  {
    id: 'tactical_ranged_attack',
    role: 'commander',
    triggerPhrase: 'Дальнобойная атака, держи дистанцию',
    rawJsonResponse: JSON.stringify({
      kind: 'set_tactics',
      tactics: {
        stance: 'skirmish_ranged',
        formation: 'screened_ranged',
        targetPriority: 'heavy',
        preferredRange: 'max',
        retreatHpRatio: 0.28,
      },
      explanation:
        'Перевожу армию в дальнобойный обстрел: держим максимальную дистанцию, приоритет — тяжёлые цели.',
    } satisfies CommanderActionPayload),
  },
  {
    id: 'tactical_advance_center',
    role: 'commander',
    triggerPhrase: 'Наступай по центру',
    rawJsonResponse: JSON.stringify({
      kind: 'set_tactics',
      tactics: {
        stance: 'advance',
        formation: 'wedge',
        targetPriority: 'nearest',
        preferredRange: 'optimal',
        retreatHpRatio: 0.18,
        rallyZone: 'center',
      },
      explanation: 'Общее наступление клином по центру к базе противника.',
    } satisfies CommanderActionPayload),
  },
  {
    id: 'tactical_flank_north_workers',
    role: 'commander',
    triggerPhrase: 'Обойди с севера и бей по добытчикам',
    rawJsonResponse: JSON.stringify({
      kind: 'set_tactics',
      tactics: {
        stance: 'flank_north',
        formation: 'dispersed',
        targetPriority: 'workers',
        preferredRange: 'close',
        retreatHpRatio: 0.25,
        rallyZone: 'north',
      },
      explanation: 'Обход северным флангом с приоритетом по добытчикам противника.',
    } satisfies CommanderActionPayload),
  },
  {
    id: 'invalid_overpower_fixture',
    role: 'engineer',
    triggerPhrase: '__TEST_INVALID_OVERPOWER__',
    rawJsonResponse: JSON.stringify({
      kind: 'propose_blueprint',
      blueprint: {
        id: 'bp-invalid-test',
        name: 'Impossible Bot',
        chassis: 'light',
        armor: 'heavy_frontal',
        weapon: 'railgun',
        drive: 'turbo_drive',
        module: 'radar_pod',
      },
      explanation: 'Test fixture deliberately exceeding stability, power, and volume.',
    } satisfies EngineerActionPayload),
  },
];

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}%+.\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolves a fixed LLM JSON response offline (no network calls):
 * 1) Checks exact/near matches in LLM_FIXED_FIXTURES
 * 2) Otherwise deterministically compiles RU/EN/IT natural language (including noisy Vosk ASR transcripts)
 *    into a strict JSON EngineerActionPayload or CommanderActionPayload using only allowed catalog IDs.
 */
export function resolveFixedOfflineLLMResponse(
  sim: GameSimulation,
  faction: Faction,
  role: 'engineer' | 'commander',
  instruction: string,
  lang: Language,
): string {
  const norm = normalizeText(instruction);

  // 1) Exact / fixture match
  for (const fx of LLM_FIXED_FIXTURES) {
    if (fx.role !== role) continue;
    if (normalizeText(fx.triggerPhrase) === norm) {
      return fx.rawJsonResponse;
    }
  }

  // Handle noisy Vosk ASR output for /inputs/command-ru.wav ("Усиль переднюю броню и поставь дальнобойную пушку")
  if (
    role === 'engineer' &&
    ((norm.includes('после') && norm.includes('перед') && norm.includes('пушкин')) ||
      (norm.includes('перед') && norm.includes('объем') && norm.includes('постав')))
  ) {
    return JSON.stringify({
      kind: 'propose_blueprint',
      blueprint: {
        id: `bp-asr-${sim.tickCount}`,
        name: 'Mk-2 Vanguard Heavy',
        chassis: sim.factions[faction].production.activeBlueprint.chassis,
        armor: 'heavy_frontal',
        weapon: 'long_cannon',
        drive: 'standard_drive',
        module: 'none',
      },
      explanation:
        lang === 'ru'
          ? 'Распознана голосовая команда: усилю лобовую броню и поставлю дальнобойную пушку.'
          : lang === 'it'
            ? 'Comando vocale riconosciuto: rinforzo la corazza frontale e monto il cannone a lungo raggio.'
            : 'Voice command recognized: reinforcing front armor and mounting long-range cannon.',
    } satisfies EngineerActionPayload);
  }

  if (role === 'commander') {
    return compileCommanderJson(sim, faction, norm, lang);
  }
  return compileEngineerJson(sim, faction, norm, lang);
}

function compileCommanderJson(
  sim: GameSimulation,
  faction: Faction,
  norm: string,
  lang: Language,
): string {
  const cur = sim.factions[faction].tactics;
  const tactics: CommanderActionPayload['tactics'] = {};
  const notesRu: string[] = [];
  const notesEn: string[] = [];
  const notesIt: string[] = [];

  if (/(фланг|север|обход.*север|flank.*north|north|nord|aggira.*nord)/.test(norm)) {
    tactics.stance = 'flank_north';
    tactics.rallyZone = 'north';
    notesRu.push('обход с севера');
    notesEn.push('flanking north');
    notesIt.push('aggiramento da nord');
  } else if (/(юг|flank.*south|south|sud)/.test(norm)) {
    tactics.stance = 'flank_south';
    tactics.rallyZone = 'south';
    notesRu.push('обход с юга');
    notesEn.push('flanking south');
    notesIt.push('aggiramento da sud');
  } else if (/(оборон|защит.*баз|домой|defend|protect base|difendi)/.test(norm)) {
    tactics.stance = 'defend_base';
    tactics.rallyZone = 'base';
    notesRu.push('оборона базы');
    notesEn.push('defending base');
    notesIt.push('difesa della base');
  } else if (/(охран.*добыт|защит.*рабоч|guard.*work|protect.*harv|scorta.*operai)/.test(norm)) {
    tactics.stance = 'guard_workers';
    notesRu.push('охрана добытчиков и строителей');
    notesEn.push('guarding workers and builders');
    notesIt.push('scorta operai e costruttori');
  } else if (/(дальноб|дистанц|обстрел|ranged|skirmish|distance|distanza|portata)/.test(norm)) {
    tactics.stance = 'skirmish_ranged';
    tactics.preferredRange = 'max';
    tactics.formation = 'screened_ranged';
    notesRu.push('дальнобойный обстрел на дистанции');
    notesEn.push('ranged standoff skirmish');
    notesIt.push('attacco a distanza');
  } else if (/(держ|удержи|стой|hold|wait|mantieni)/.test(norm)) {
    tactics.stance = 'hold';
    notesRu.push('удержание позиции');
    notesEn.push('holding line');
    notesIt.push('mantenimento linea');
  } else if (/(наступ|атак|вперед|штурм|advance|attack|push|charge|avanza|attacca)/.test(norm)) {
    tactics.stance = 'advance';
    tactics.formation = 'wedge';
    notesRu.push('наступление');
    notesEn.push('advancing');
    notesIt.push('avanzata');
  }

  if (/(добыт|рабоч|worker|harvester|operai)/.test(norm) && tactics.stance !== 'guard_workers') {
    tactics.targetPriority = 'workers';
    notesRu.push('приоритет по добытчикам');
    notesEn.push('targeting workers');
    notesIt.push('bersaglio operai');
  } else if (/(тяжел|танк|heavy|tank|pesant|carr)/.test(norm)) {
    tactics.targetPriority = 'heavy';
    notesRu.push('фокус на тяжёлых машинах');
    notesEn.push('focusing heavy units');
    notesIt.push('focus su unità pesanti');
  } else if (/(артил|дальн.*цел|ranged|artillery)/.test(norm) && !/(дальноб.*атак|ranged attack)/.test(norm)) {
    tactics.targetPriority = 'ranged';
    notesRu.push('подавление дальнобойных');
    notesEn.push('suppressing ranged units');
    notesIt.push('soppressione unità a distanza');
  } else if (/(баз|штаб|здан|турел|structure|hq|building|edific)/.test(norm) && tactics.stance !== 'defend_base') {
    tactics.targetPriority = 'structures';
    notesRu.push('приоритет по строениям');
    notesEn.push('targeting structures');
    notesIt.push('bersaglio edifici');
  }

  if (/(отступ|ремонт|берег|retreat|repair|ritir|ripar)/.test(norm)) {
    tactics.retreatHpRatio = 0.35;
    notesRu.push('отход на ремонт при 35% прочности');
    notesEn.push('retreat for repair at 35% HP');
    notesIt.push('ritirata per riparazione al 35% HP');
  } else if (/(до конца|без отступ|no retreat|all in|senza ritir)/.test(norm)) {
    tactics.retreatHpRatio = 0;
    notesRu.push('без отступления');
    notesEn.push('no retreat');
    notesIt.push('nessuna ritirata');
  }

  if (/(ближн|в упор|close|brawl|ravvicinat)/.test(norm)) {
    tactics.preferredRange = 'close';
  } else if (/(макс.*дист|издалек|max range|long range|lunga)/.test(norm)) {
    tactics.preferredRange = 'max';
  }

  if (Object.keys(tactics).length === 0) {
    tactics.stance = cur.stance === 'advance' ? 'skirmish_ranged' : 'advance';
    notesRu.push(tactics.stance === 'advance' ? 'переход в наступление' : 'переход к обстрелу');
    notesEn.push(tactics.stance === 'advance' ? 'switching to advance' : 'switching to ranged skirmish');
    notesIt.push(tactics.stance === 'advance' ? 'passaggio ad avanzata' : 'fuoco a distanza');
  }

  const explanation =
    lang === 'ru'
      ? `Приказ принят: ${notesRu.join(', ')}.`
      : lang === 'it'
        ? `Ordine eseguito: ${notesIt.join(', ')}.`
        : `Order confirmed: ${notesEn.join(', ')}.`;

  const payload: CommanderActionPayload = {
    kind: 'set_tactics',
    tactics,
    explanation,
  };
  return JSON.stringify(payload);
}

function compileEngineerJson(
  sim: GameSimulation,
  faction: Faction,
  norm: string,
  lang: Language,
): string {
  const curBp = sim.factions[faction].production.activeBlueprint;

  // Check building construction commands first
  const buildMatch = parseBuildingCommand(norm);
  if (buildMatch) {
    const payload: EngineerActionPayload = {
      kind: 'order_building',
      buildOrder: buildMatch,
      explanation:
        lang === 'ru'
          ? `Направляю добытчика на постройку: ${buildMatch.building} (${buildMatch.zone}).`
          : lang === 'it'
            ? `Invio un operaio a costruire: ${buildMatch.building} (${buildMatch.zone}).`
            : `Dispatching worker to construct ${buildMatch.building} (${buildMatch.zone}).`,
    };
    return JSON.stringify(payload);
  }

  // Worker hire command
  if (/(нанять|еще|добав|нов).*(добыт|рабоч)|(hire|build|add|more).*(worker|harv)|(aggiungi|nuov).*operai/.test(norm)) {
    return JSON.stringify({
      kind: 'hire_worker',
      hireWorker: true,
      explanation:
        lang === 'ru'
          ? 'Заказываю дополнительного добытчика в штабе (60 металла).'
          : lang === 'it'
            ? 'Addestro un nuovo operaio al QG (60 metallo).'
            : 'Deploying an additional harvester worker at HQ (60 metal).',
    } satisfies EngineerActionPayload);
  }

  // Crystal reserve command
  if (/(кристал|crystal|cristall)/.test(norm) && !/(плазм|рельс|реактив|plasma|railgun|reactive)/.test(norm)) {
    const numMatch = norm.match(/\b(\d{2,3})\b/);
    const reserve = numMatch ? Number(numMatch[1]) : 120;
    return JSON.stringify({
      kind: 'set_crystal_reserve',
      crystalReserve: reserve,
      explanation:
        lang === 'ru'
          ? `Устанавливаю целевой резерв кристаллов: ${reserve}. Добытчики переключатся автоматически.`
          : lang === 'it'
            ? `Imposto la riserva cristalli a ${reserve}. Gli operai raccoglieranno automaticamente.`
            : `Setting crystal reserve to ${reserve}. Workers will auto-assign to center crystals.`,
    } satisfies EngineerActionPayload);
  }

  // Batch size command
  if (/(парти|batch|lotto)/.test(norm) && /\b([1-6])\b/.test(norm)) {
    const size = Number(norm.match(/\b([1-6])\b/)![1]);
    return JSON.stringify({
      kind: 'set_batch_size',
      batchSize: size,
      explanation:
        lang === 'ru'
          ? `Размер следующей производственной партии: ${size} роботов.`
          : lang === 'it'
            ? `Dimensione del prossimo lotto impostata a ${size} robot.`
            : `Next factory batch size set to ${size} robots.`,
    } satisfies EngineerActionPayload);
  }

  // Otherwise: robot blueprint engineering command
  const nextBp: RobotBlueprint = {
    ...curBp,
    id: `bp-eng-${sim.tickCount + 1}`,
  };

  let maxCostIncreaseRatio: number | undefined;
  if (/(четверт|25%|quarter|25 percent)/.test(norm)) {
    maxCostIncreaseRatio = 0.25;
  } else if (/(20%|пят.*част)/.test(norm)) {
    maxCostIncreaseRatio = 0.2;
  } else if (/(30%|трет)/.test(norm)) {
    maxCostIncreaseRatio = 0.3;
  } else if (/(дешев|эконом|cheap|budget|low cost|economic)/.test(norm)) {
    maxCostIncreaseRatio = 0.0;
  }

  // Chassis selection
  if (/(тяжел.*шасс|танк|гусениц|heavy|tank|tracked|pesant|carro|cingol)/.test(norm)) {
    nextBp.chassis = 'heavy';
  } else if (/(легк|развед|быстр.*робот|light|scout|buggy|legger|esplor)/.test(norm)) {
    nextBp.chassis = 'light';
  } else if (/(средн|шага|мех|medium|walker|mech|medio|bipede)/.test(norm)) {
    nextBp.chassis = 'medium';
  }

  // Armor selection
  if (/(реактив|reactive|reattiv)/.test(norm)) {
    nextBp.armor = 'reactive';
  } else if (/(передн|лобов|макс.*брон|усиль.*брон|больше брон|тяжел.*брон|front.*armor|heavy.*armor|more armor|rinforz.*corazz|corazza.*front)/.test(norm)) {
    nextBp.armor = 'heavy_frontal';
  } else if (/(композит|средн.*брон|немного брон|composite|composita)/.test(norm)) {
    nextBp.armor = 'composite';
  } else if (/(легк.*брон|сними брон|без брон|light armor|less armor|meno corazz)/.test(norm)) {
    nextBp.armor = 'light_alloy';
  }

  // Weapon selection
  if (/(рельс|railgun)/.test(norm)) {
    nextBp.weapon = 'railgun';
    nextBp.chassis = 'heavy';
  } else if (/(плазм|plasma)/.test(norm)) {
    nextBp.weapon = 'plasma';
    if (nextBp.chassis === 'light') nextBp.chassis = 'medium';
  } else if (/(миномет|артил|навес|через лес|mortar|artillery|indirect|mortaio|artiglier)/.test(norm)) {
    nextBp.weapon = 'mortar';
    if (nextBp.chassis === 'light') nextBp.chassis = 'medium';
  } else if (/(дальноб|пушк|снайп|long.*cannon|sniper|long.*range|cannone.*lung)/.test(norm)) {
    nextBp.weapon = 'long_cannon';
  } else if (/(бластер|ближн|дробов|штурм|blaster|close|shotgun|ravvicinat)/.test(norm)) {
    nextBp.weapon = 'blaster';
  } else if (/(автопуш|пулемет|скоростр|autocannon|rapid|cannone rapido)/.test(norm)) {
    nextBp.weapon = 'autocannon';
  }

  // Drive selection
  if (/(быстр|ускор|турбо|форсир|скорост.*выш|fast|turbo|speed up|veloce)/.test(norm) && !/(пожертв.*скорост|меньше скорост|sacrifice speed)/.test(norm)) {
    nextBp.drive = nextBp.chassis === 'heavy' ? 'heavy_torque' : 'turbo_drive';
  } else if (/(тягов|torque|coppia)/.test(norm)) {
    nextBp.drive = 'heavy_torque';
  } else if (/(пожертв.*скорост|меньше скорост|стандарт.*привод|sacrifice speed|standard drive)/.test(norm)) {
    nextBp.drive = 'standard_drive';
  }

  // Module selection
  if (/(радар|развед.*мод|обзор|radar|vision|recon)/.test(norm)) {
    nextBp.module = 'radar_pod';
  } else if (/(охлаж|радиатор|перегрев|cool|heat|radiator)/.test(norm)) {
    nextBp.module = 'cooler';
  } else if (/(энергоядр|батаре|мощност.*ядр|capacitor|reactor|aux)/.test(norm)) {
    nextBp.module = 'capacitor';
  }

  // Auto-fit drive/chassis if budget says cheap
  if (maxCostIncreaseRatio === 0.0) {
    nextBp.chassis = 'light';
    nextBp.drive = 'standard_drive';
    if (nextBp.armor === 'heavy_frontal') nextBp.armor = 'composite';
  }

  // Name the model cleanly
  const gen = (sim.tickCount % 8) + 2;
  nextBp.name =
    nextBp.weapon === 'mortar'
      ? `Mk-${gen} Howitzer`
      : nextBp.chassis === 'heavy'
        ? `Mk-${gen} Bastion`
        : nextBp.chassis === 'light'
          ? `Mk-${gen} Striker`
          : `Mk-${gen} Vanguard`;

  const explanation =
    lang === 'ru'
      ? `Подготовлен проект ${nextBp.name}: шасси ${nextBp.chassis}, броня ${nextBp.armor}, оружие ${nextBp.weapon}. Применится к следующей партии.`
      : lang === 'it'
        ? `Progetto ${nextBp.name} pronto: telaio ${nextBp.chassis}, corazza ${nextBp.armor}, arma ${nextBp.weapon}. Applicato al prossimo lotto.`
        : `Blueprint ${nextBp.name} ready: ${nextBp.chassis} chassis, ${nextBp.armor} armor, ${nextBp.weapon}. Applies to next batch.`;

  return JSON.stringify({
    kind: 'propose_blueprint',
    blueprint: nextBp,
    maxCostIncreaseRatio,
    explanation,
  } satisfies EngineerActionPayload);
}

function parseBuildingCommand(
  norm: string,
): { building: BuildingType; zone: BuildPadZone; twoWorkers?: boolean } | null {
  const isBuildVerb = /(постро|возвед|постав.*здан|постав.*турел|постав.*завод|постав.*электро|постав.*док|постав.*радар|постав.*лаб|build|construct|place|costruisc)/.test(
    norm,
  );
  if (!isBuildVerb) return null;

  let building: BuildingType | null = null;
  if (/(арт.*турел|артиллерийск.*турел|artillery.*turret|torretta.*artig)/.test(norm)) {
    building = 'artillery_turret';
  } else if (/(турел|пушк.*оборон|turret|torretta)/.test(norm)) {
    building = 'turret';
  } else if (/(электро|генерат|энерг|power.*plant|centrale)/.test(norm)) {
    building = 'power_plant';
  } else if (/(завод|фабрик|factory|fabbrica)/.test(norm)) {
    building = 'factory';
  } else if (/(ремонт|док|repair|bacino)/.test(norm)) {
    building = 'repair_dock';
  } else if (/(радар|вышк|radar)/.test(norm)) {
    building = 'radar_tower';
  } else if (/(пункт|прием|передов.*баз|dropoff|drop-off|consegna)/.test(norm)) {
    building = 'forward_dropoff';
  } else if (/(лаборатор|лаб|lab)/.test(norm)) {
    building = 'lab';
  }
  if (!building) return null;

  let zone: BuildPadZone = 'base';
  if (/(передов|фронт|вперед|forward|front|avanzat)/.test(norm)) zone = 'forward';
  else if (/(север|north|nord)/.test(norm)) zone = 'north';
  else if (/(юг|south|sud)/.test(norm)) zone = 'south';

  const twoWorkers = /(двух|двоих|быстр|ускор|two worker|2 worker|due operai)/.test(norm);
  return { building, zone, twoWorkers };
}

/**
 * Deterministic Engine Validator & Compromise Solver (Section 4 & 5):
 * Validates any LLM-proposed EngineerActionPayload against physical robot constraints
 * (power, volume, stability, unlocked tech, crystals, and optional cost cap),
 * and proposes a concrete legal compromise if constraints conflict!
 */
export function validateAndCompromiseBlueprint(
  sim: GameSimulation,
  faction: Faction,
  proposed: RobotBlueprint,
  maxCostIncreaseRatio: number | undefined,
  lang: Language,
): {
  finalBlueprint: RobotBlueprint;
  accepted: boolean;
  compromiseApplied: boolean;
  compromiseNote?: string;
  validationErrors: string[];
} {
  const ctx = sim.getValidationContext(faction);
  const currentBp = sim.factions[faction].production.activeBlueprint;
  const currentStats = computeBlueprintStats(currentBp, ctx);

  // Sanitize any unknown LLM part IDs strictly to catalog keys
  const sanitized: RobotBlueprint = {
    id: proposed.id || `bp-${sim.tickCount}`,
    name: proposed.name || 'Mk-2 Custom',
    chassis: (proposed.chassis in CHASSIS_CATALOG ? proposed.chassis : currentBp.chassis) as ChassisId,
    armor: (proposed.armor in ARMOR_CATALOG ? proposed.armor : currentBp.armor) as ArmorId,
    weapon: (proposed.weapon in WEAPON_CATALOG ? proposed.weapon : currentBp.weapon) as WeaponId,
    drive: (proposed.drive in DRIVE_CATALOG ? proposed.drive : currentBp.drive) as DriveId,
    module: (proposed.module in MODULE_CATALOG ? proposed.module : 'none') as ModuleId,
  };

  let stats = computeBlueprintStats(sanitized, ctx);
  const costLimit =
    typeof maxCostIncreaseRatio === 'number'
      ? Math.round(currentStats.costScore * (1 + maxCostIncreaseRatio))
      : Infinity;

  if (stats.valid && stats.costScore <= costLimit) {
    return {
      finalBlueprint: sanitized,
      accepted: true,
      compromiseApplied: false,
      validationErrors: [],
    };
  }

  // Constraints conflicted -> engine proposes concrete valid compromise!
  const candidate: RobotBlueprint = { ...sanitized };
  const notesRu: string[] = [];
  const notesEn: string[] = [];
  const notesIt: string[] = [];

  // 1) Tier 2 locked fallback
  if (stats.errors.some((e) => e.startsWith('TIER2_'))) {
    if (candidate.armor === 'reactive') {
      candidate.armor = 'heavy_frontal';
      notesRu.push('реактивная броня T2 недоступна — заменена на усиленную лобовую');
      notesEn.push('T2 reactive armor locked — substituted heavy frontal armor');
      notesIt.push('corazza reattiva T2 bloccata — sostituita con frontale pesante');
    }
    if (candidate.weapon === 'plasma' || candidate.weapon === 'railgun') {
      candidate.weapon = 'long_cannon';
      notesRu.push('оружие T2 недоступно без лаборатории — заменено на дальнобойную пушку');
      notesEn.push('T2 weapon requires Lab — substituted long cannon');
      notesIt.push('arma T2 richiede laboratorio — sostituita con cannone lungo');
    }
  }

  // 2) Stability too low -> upgrade chassis or downgrade weapon
  stats = computeBlueprintStats(candidate, ctx);
  if (stats.errors.some((e) => e.startsWith('STABILITY_'))) {
    if (candidate.chassis === 'light') {
      candidate.chassis = 'medium';
      notesRu.push('шасси повышено до среднего для устойчивости оружия');
      notesEn.push('upgraded chassis to medium for weapon stability');
      notesIt.push('telaio potenziato a medio per stabilità arma');
    } else if (candidate.chassis === 'medium' && candidate.weapon === 'railgun') {
      candidate.chassis = 'heavy';
      notesRu.push('для рельсотрона требуется тяжёлое шасси');
      notesEn.push('railgun requires heavy chassis');
      notesIt.push('railgun richiede telaio pesante');
    }
  }

  // 3) Power or Volume exceeded -> step down drive/module or add capacitor
  stats = computeBlueprintStats(candidate, ctx);
  if (stats.errors.some((e) => e.startsWith('POWER_'))) {
    if (candidate.drive === 'turbo_drive') {
      candidate.drive = 'standard_drive';
      notesRu.push('привод снижен до стандартного из-за лимита мощности');
      notesEn.push('stepped drive to standard to fit reactor power');
      notesIt.push('motore ridotto a standard per limite potenza');
    } else if (candidate.module === 'none') {
      candidate.module = 'capacitor';
      notesRu.push('добавлено энергоядро для питания оружия');
      notesEn.push('added aux reactor pack to power weapon');
      notesIt.push('aggiunto reattore ausiliario per alimentare arma');
    } else {
      candidate.module = 'none';
      notesRu.push('снят доп. модуль для экономии энергии');
      notesEn.push('removed auxiliary module to save power');
      notesIt.push('rimosso modulo ausiliario per energia');
    }
  }

  stats = computeBlueprintStats(candidate, ctx);
  if (stats.errors.some((e) => e.startsWith('VOLUME_'))) {
    if (candidate.module !== 'none') {
      candidate.module = 'none';
      notesRu.push('снят модуль из-за нехватки объёма корпуса');
      notesEn.push('removed module to fit hull volume');
      notesIt.push('rimosso modulo per limite volume');
    }
    stats = computeBlueprintStats(candidate, ctx);
    if (stats.errors.some((e) => e.startsWith('VOLUME_')) && candidate.armor === 'heavy_frontal') {
      candidate.armor = 'composite';
      notesRu.push('броня заменена на композитную по объёму корпуса');
      notesEn.push('stepped armor to composite to fit volume');
      notesIt.push('corazza ridotta a composita per volume');
    }
  }

  // 4) Cost cap enforcement (e.g. "+25% max cost" from Section 5!)
  stats = computeBlueprintStats(candidate, ctx);
  if (stats.costScore > costLimit) {
    // Try keeping user's requested upgrades while fitting budget cap:
    // Step 1: drop module & turbo drive
    if (candidate.module !== 'none') candidate.module = 'none';
    if (candidate.drive !== 'standard_drive') candidate.drive = 'standard_drive';
    stats = computeBlueprintStats(candidate, ctx);

    // Step 2: if still over budget and armor is heavy_frontal, step to composite (still stronger frontal armor!)
    if (stats.costScore > costLimit && candidate.armor === 'heavy_frontal') {
      candidate.armor = 'composite';
      notesRu.push(
        `усиленная лобовая + пушка превышают лимит +${Math.round((maxCostIncreaseRatio ?? 0) * 100)}% — предложена композитная броня в рамках бюджета`,
      );
      notesEn.push(
        `heavy frontal + cannon exceeded +${Math.round((maxCostIncreaseRatio ?? 0) * 100)}% budget — proposed composite armor within cap`,
      );
      notesIt.push(
        `corazza pesante + cannone superano il limite +${Math.round((maxCostIncreaseRatio ?? 0) * 100)}% — proposta corazza composita nel budget`,
      );
      stats = computeBlueprintStats(candidate, ctx);
    }

    // Step 3: if still over budget, try light chassis only if it does not cut armor when armor upgrade was requested
    if (stats.costScore > costLimit && candidate.chassis !== 'light') {
      const lighter: RobotBlueprint = { ...candidate, chassis: 'light' };
      const lightStats = computeBlueprintStats(lighter, ctx);
      const armorWanted = proposed.armor === 'heavy_frontal' || proposed.armor === 'reactive';
      if (
        lightStats.valid &&
        lightStats.costScore <= costLimit &&
        (!armorWanted || lightStats.armorRating >= currentStats.armorRating)
      ) {
        candidate.chassis = 'light';
        notesRu.push('переведено на лёгкое шасси для укладки в бюджет');
        notesEn.push('moved to light chassis to stay under cost limit');
        notesIt.push('spostato su telaio leggero per restare nel budget');
        stats = lightStats;
      }
    }
  }

  stats = computeBlueprintStats(candidate, ctx);
  const compromiseNote =
    lang === 'ru'
      ? notesRu.join('; ') || 'Скорректировано по физическим ограничениям корпуса.'
      : lang === 'it'
        ? notesIt.join('; ') || 'Adattato ai limiti fisici dello scafo.'
        : notesEn.join('; ') || 'Adjusted to fit chassis physical constraints.';

  return {
    finalBlueprint: candidate,
    accepted: stats.valid,
    compromiseApplied: true,
    compromiseNote,
    validationErrors: stats.errors,
  };
}
