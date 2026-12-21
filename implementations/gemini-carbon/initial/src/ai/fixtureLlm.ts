import { AICoinLedger } from './aiEconomy.ts';
import { buildCompactAgentContext, type CompactAgentContext } from './contextBuilder.ts';
import { computeBlueprintStats, totalScalarCost, validateBlueprint } from '../engine/catalog.ts';
import {
  applyTacticalPlan,
  cancelPendingProposal,
  confirmPendingProposal,
  getValidationContextForFaction,
  orderBuilding,
  orderHarvester,
  proposeBlueprint,
} from '../engine/simulation.ts';
import type {
  BuildingType,
  FactionId,
  GameState,
  Lang,
  PadZone,
  RobotBlueprint,
  TacticalPlan,
} from '../engine/types.ts';

export interface StructuredAgentAction {
  kind:
    | 'blueprint_proposal'
    | 'confirm_proposal'
    | 'cancel_proposal'
    | 'tactical_plan'
    | 'build_structure'
    | 'economy_order';
  fixtureId: string;
  blueprintPatch?: Partial<RobotBlueprint>;
  maxCostRatio?: number;
  forceContradictionCheck?: boolean;
  batchSize?: number;
  tacticalPatch?: Partial<TacticalPlan>;
  buildOrder?: {
    buildingType: BuildingType;
    zone: PadZone;
    builders: 1 | 2;
  };
  trainHarvester?: boolean;
  crystalReserve?: number;
}

export interface AgentDispatchResult {
  ok: boolean;
  fixtureId: string;
  agentRole: 'production_constructor' | 'combat_tactician';
  replyText: string;
  cached: boolean;
  chargedCoins: number;
  exhaustedFallback: boolean;
  context: CompactAgentContext;
  structuredAction: StructuredAgentAction;
}

interface FixedFixtureEntry {
  id: string;
  role: 'production_constructor' | 'combat_tactician';
  matchers: RegExp[];
  action: StructuredAgentAction;
  replies: Record<Lang, string>;
}

// Deterministic Fixed LLM Responses Catalog (Offline / Zero-Network)
export const FIXED_LLM_FIXTURES: FixedFixtureEntry[] = [
  {
    id: 'FIXTURE_CONFIRM_PENDING',
    role: 'production_constructor',
    matchers: [
      /^(подтверд|примен|выпусти партию|запусти партию|давай|ок\b)/i,
      /^(confirm|apply|launch batch|approve)/i,
      /^(conferma|applica|avvia lotto)/i,
    ],
    action: { kind: 'confirm_proposal', fixtureId: 'FIXTURE_CONFIRM_PENDING' },
    replies: {
      ru: 'Принято! Новая конфигурация передана на конвейер завода и выйдет в следующей партии.',
      en: 'Confirmed! New robot configuration queued for the next factory batch.',
      it: 'Confermato! Nuova configurazione inviata alla prossima produzione della fabbrica.',
    },
  },
  {
    id: 'FIXTURE_CANCEL_PENDING',
    role: 'production_constructor',
    matchers: [/^(отмен|не надо|стоп проект)/i, /^(cancel|abort|discard)/i, /^(annulla)/i],
    action: { kind: 'cancel_proposal', fixtureId: 'FIXTURE_CANCEL_PENDING' },
    replies: {
      ru: 'Чертеж отменён. Завод продолжает выпуск текущей проверенной модели.',
      en: 'Draft cancelled. Factory continues producing the current active model.',
      it: 'Progetto annullato. La fabbrica mantiene il modello attuale.',
    },
  },
  {
    id: 'FIXTURE_CONTRADICTION_COMPROMISE',
    role: 'production_constructor',
    matchers: [
      /(тяж[её]л.*брон|макс.*брон).*(быстр|скорост).*(дешев|не дорож)/i,
      /(max.*armor|heavy.*armor).*(faster|more speed).*(cheaper|lower cost)/i,
      /(max.*corazza|corazza pesante).*(più veloce).*(economico)/i,
      /(л[её]гк.*шасси).*(артиллер|мортир|рельсотрон)/i,
      /(light chassis).*(artillery|mortar|railgun)/i,
    ],
    action: {
      kind: 'blueprint_proposal',
      fixtureId: 'FIXTURE_CONTRADICTION_COMPROMISE',
      blueprintPatch: {
        chassis: 'heavy',
        armor: 'heavy_composite',
        weapon: 'long_cannon',
        drive: 'turbo_drive',
      },
      forceContradictionCheck: true,
    },
    replies: {
      ru: 'Требования противоречат физике: тяжёлая броня и орудие увеличивают массу и цену. Предлагаю компромисс: среднее шасси с лобовой бронёй, дальнобойной пушкой и форсированным приводом.',
      en: 'Contradictory requirements: maximum armor and heavy gun add mass and cost. Compromise proposal: medium chassis with front armor, long-range cannon, and turbo drive.',
      it: 'Requisiti contraddittori: massima corazza e cannone aumentano massa e costo. Compromesso: telaio medio con corazza frontale, cannone lungo e motore turbo.',
    },
  },
  {
    id: 'FIXTURE_FRONT_ARMOR_LONG_CANNON',
    role: 'production_constructor',
    matchers: [
      /(передн|лобов).*брон.*(пушк|оруд)/i,
      /(пушк|оруд).*(передн|лобов).*брон/i,
      /усиль.*брон.*поставь.*пушк/i,
      /(front armor).*(long.*cannon|cannon)/i,
      /(corazza frontale).*(cannone)/i,
    ],
    action: {
      kind: 'blueprint_proposal',
      fixtureId: 'FIXTURE_FRONT_ARMOR_LONG_CANNON',
      blueprintPatch: {
        armor: 'reinforced_front',
        weapon: 'long_cannon',
      },
    },
    replies: {
      ru: 'Усилю лобовую броню и поставлю дальнобойную пушку. Машина станет тяжелее и медленнее, стоимость вырастет в пределах лимита. Проверьте расчёт перед запуском следующей партии.',
      en: 'Reinforcing front armor and mounting long-range cannon. Speed drops slightly due to added mass, within cost limits. Ready for next batch confirmation.',
      it: 'Rinforzo la corazza frontale e monto il cannone a lunga gittata. Velocità ridotta ma costo nei limiti per il prossimo lotto.',
    },
  },
  {
    id: 'FIXTURE_MORE_ARMOR_LESS_SPEED',
    role: 'production_constructor',
    matchers: [
      /больше брони.*меньше скорост/i,
      /(тяж[её]л.*шасси|тяж[её]л.*танк|тяж[её]л.*брон)/i,
      /(more armor.*less speed|heavy tank|heavy chassis|heavy armor)/i,
      /(più corazza.*meno velocità|telaio pesante|corazza pesante)/i,
    ],
    action: {
      kind: 'blueprint_proposal',
      fixtureId: 'FIXTURE_MORE_ARMOR_LESS_SPEED',
      blueprintPatch: {
        chassis: 'heavy',
        armor: 'heavy_composite',
        weapon: 'long_cannon',
        drive: 'turbo_drive',
        module: 'none',
      },
      batchSize: 2,
    },
    replies: {
      ru: 'Перевожу конвейер на тяжёлое гусеничное шасси с композитной бронёй и дальнобойным орудием. Скорость ниже, но лобовой удар держит отлично; выпуск партиями по 2 танка.',
      en: 'Switching blueprint to heavy tracked hull with composite armor and long cannon. Slower advance, superior frontline durability in batches of 2.',
      it: 'Configuro telaio pesante cingolato con corazza composita e cannone lungo. Più lento ma resistentissimo.',
    },
  },
  {
    id: 'FIXTURE_FAST_LIGHT_RAIDER',
    role: 'production_constructor',
    matchers: [
      /(л[её]гк.*шасси|быстр.*рейдер|быстр.*развед|скорост.*робот)/i,
      /(light chassis|fast.*raider|fast.*scout|high speed)/i,
      /(telaio leggero|incursore.*veloce)/i,
    ],
    action: {
      kind: 'blueprint_proposal',
      fixtureId: 'FIXTURE_FAST_LIGHT_RAIDER',
      blueprintPatch: {
        chassis: 'light',
        armor: 'light_plating',
        weapon: 'autocannon',
        drive: 'turbo_drive',
        module: 'radar_module',
      },
      batchSize: 4,
    },
    replies: {
      ru: 'Готовлю лёгкого скоростного рейдера со спаренной автопушкой, турбоприводом и радаром. Партия из 4 машин быстро обойдёт фланг и подсветит цели.',
      en: 'Prepared fast light raider with twin autocannon, turbo drive, and radar module in batches of 4.',
      it: 'Pronto incursore leggero veloce con autocannone, motore turbo e radar in lotti da 4.',
    },
  },
  {
    id: 'FIXTURE_LASER_CRYO',
    role: 'production_constructor',
    matchers: [
      /(лазер|фокус-лазер|охлажд|радиатор)/i,
      /(laser|heatsink|cooling)/i,
      /(laser|raffreddamento|radiatore)/i,
    ],
    action: {
      kind: 'blueprint_proposal',
      fixtureId: 'FIXTURE_LASER_CRYO',
      blueprintPatch: {
        chassis: 'medium',
        armor: 'reinforced_front',
        weapon: 'laser_beam',
        drive: 'turbo_drive',
        module: 'heatsink',
      },
      batchSize: 3,
    },
    replies: {
      ru: 'Устанавливаю фокус-лазер в паре с крио-радиатором и форсированным ядром питания, чтобы исключить перегрев при непрерывной стрельбе.',
      en: 'Mounting precision laser paired with cryo-heatsink and turbo power core for sustained beam fire without overheating.',
      it: 'Installo laser focalizzato con crio-radiatore e nucleo turbo per fuoco continuo senza surriscaldamento.',
    },
  },
  {
    id: 'FIXTURE_SIEGE_ARTILLERY',
    role: 'production_constructor',
    matchers: [
      /(артиллер|мортир|навесн)/i,
      /(artillery|mortar|indirect)/i,
      /(artiglieria|mortaio)/i,
    ],
    action: {
      kind: 'blueprint_proposal',
      fixtureId: 'FIXTURE_SIEGE_ARTILLERY',
      blueprintPatch: {
        chassis: 'heavy',
        armor: 'reinforced_front',
        weapon: 'artillery',
        drive: 'standard_drive',
        module: 'radar_module',
      },
      batchSize: 2,
    },
    replies: {
      ru: 'Собираю осадную мортиру на устойчивом шасси с радарным модулем. Стреляет навесом через лес по разведданным союзников после короткого развёртывания.',
      en: 'Configuring siege mortar on stable heavy chassis with radar module. Fires indirectly over forests at ally-spotted targets.',
      it: 'Configuro mortaio d’assedio su telaio stabile con radar per tiro indiretto oltre la foresta.',
    },
  },
  {
    id: 'FIXTURE_TIER2_TECH',
    role: 'production_constructor',
    matchers: [
      /(плазм|рельсотрон|реактивн.*брон)/i,
      /(plasma|railgun|reactive armor)/i,
      /(plasma|railgun|corazza reattiva)/i,
    ],
    action: {
      kind: 'blueprint_proposal',
      fixtureId: 'FIXTURE_TIER2_TECH',
      blueprintPatch: {
        chassis: 'heavy',
        armor: 'reactive_armor',
        weapon: 'plasma_cannon',
        drive: 'turbo_drive',
        module: 'heatsink',
      },
      batchSize: 2,
    },
    replies: {
      ru: 'Подготовлен штурмовой проект второго уровня: реактивная броня, плазменное орудие и крио-радиатор.',
      en: 'Prepared Tier-2 assault blueprint: reactive armor, plasma cannon, and cryo-heatsink.',
      it: 'Progetto d’assalto T2 pronto: corazza reattiva, cannone al plasma e crio-radiatore.',
    },
  },
  {
    id: 'FIXTURE_BUILD_STRUCTURE',
    role: 'production_constructor',
    matchers: [
      /(построй|возведи|поставить здание).*(турел|док|ремонт|радар|завод|электростанц|генератор|лаборатор|пункт при[её]ма)/i,
      /(build|construct).*(turret|repair dock|radar|factory|power plant|laboratory|forward depot)/i,
      /(costruisci).*(torretta|officina|radar|fabbrica|centrale|laboratorio|deposito)/i,
    ],
    action: {
      kind: 'build_structure',
      fixtureId: 'FIXTURE_BUILD_STRUCTURE',
      buildOrder: { buildingType: 'turret', zone: 'base', builders: 1 },
    },
    replies: {
      ru: 'Заказываю постройку: размещаю каркас на выбранной площадке и направляю свободного добытчика-строителя.',
      en: 'Construction ordered: placing scaffold on pad and assigning nearest low-cargo harvester.',
      it: 'Costruzione avviata: posiziono il cantiere e assegno il raccoglitore più vicino.',
    },
  },
  {
    id: 'FIXTURE_ECONOMY_CRYSTALS',
    role: 'production_constructor',
    matchers: [
      /(кристалл|резерв кристаллов|добытчик|рабоч)/i,
      /(harvest crystal|crystal reserve|train harvester|more harvesters)/i,
      /(cristall|raccoglitore)/i,
    ],
    action: {
      kind: 'economy_order',
      fixtureId: 'FIXTURE_ECONOMY_CRYSTALS',
      crystalReserve: 60,
      trainHarvester: true,
    },
    replies: {
      ru: 'Обновляю экономический приоритет: поднимаю резерв кристаллов и при наличии металла выпускаю дополнительного добытчика.',
      en: 'Updated economy directive: raised crystal reserve target and ordered an extra harvester.',
      it: 'Priorità economica aggiornata: riserva cristalli aumentata e nuovo raccoglitore richiesto.',
    },
  },
  // Combat Tactician Fixtures
  {
    id: 'FIXTURE_TACTIC_KITE_RANGED',
    role: 'combat_tactician',
    matchers: [
      /(дальнобойн.*атак|дальний бой|держи дистанц|кайт|издали)/i,
      /(long[- ]range attack|keep distance|kite|ranged stance)/i,
      /(attacco a distanza|mantieni distanza)/i,
    ],
    action: {
      kind: 'tactical_plan',
      fixtureId: 'FIXTURE_TACTIC_KITE_RANGED',
      tacticalPatch: {
        posture: 'advance',
        formation: 'spread',
        engagementRange: 'max_kite',
        targetPriority: 'heavy_first',
        retreatHpThreshold: 0.3,
      },
    },
    replies: {
      ru: 'Тактик: перестраиваю роботов в рассредоточенный строй, веду огонь с максимальной дистанции с откатом от сближения, приоритет — тяжёлые цели.',
      en: 'Tactician: switching to spread formation and maximum kiting distance, prioritizing heavy targets.',
      it: 'Tattico: ordine sparso e fuoco a massima distanza, priorità bersagli pesanti.',
    },
  },
  {
    id: 'FIXTURE_TACTIC_WALL_ADVANCE',
    role: 'combat_tactician',
    matchers: [
      /(наступ|в атаку|атакуй|стенк|прорыв|штурм)/i,
      /(advance|attack|push|wall formation|assault)/i,
      /(avanza|attacca|sfonda|muro)/i,
    ],
    action: {
      kind: 'tactical_plan',
      fixtureId: 'FIXTURE_TACTIC_WALL_ADVANCE',
      tacticalPatch: {
        posture: 'advance',
        formation: 'wall',
        engagementRange: 'optimal',
        targetPriority: 'nearest',
        retreatHpThreshold: 0.22,
      },
    },
    replies: {
      ru: 'Тактик: общее наступление строем «стенка на стенку»! Тяжёлые машины держат первую линию, стрелки прикрывают сзади.',
      en: 'Tactician: executing full frontline advance in wall formation! Heavy hulls in front, ranged units behind.',
      it: 'Tattico: avanzata generale in formazione a muro! Unità pesanti davanti, fuoco di supporto dietro.',
    },
  },
  {
    id: 'FIXTURE_TACTIC_DEFEND_HARVESTERS',
    role: 'combat_tactician',
    matchers: [
      /(держи позиц|оборон|защищ.*добыт|охраняй базу)/i,
      /(hold position|defend|guard harvesters|protect workers)/i,
      /(tieni posizione|difendi|proteggi raccoglitori)/i,
    ],
    action: {
      kind: 'tactical_plan',
      fixtureId: 'FIXTURE_TACTIC_DEFEND_HARVESTERS',
      tacticalPatch: {
        posture: 'hold',
        formation: 'wall',
        engagementRange: 'optimal',
        protectHarvesters: true,
        retreatHpThreshold: 0.32,
      },
    },
    replies: {
      ru: 'Тактик: закрепляемся на рубеже обороны и усиливаем охрану добытчиков и строителей.',
      en: 'Tactician: holding defensive line and prioritizing escort protection for harvesters and builders.',
      it: 'Tattico: manteniamo la linea difensiva proteggendo raccoglitori e costruttori.',
    },
  },
  {
    id: 'FIXTURE_TACTIC_RETREAT_REPAIR',
    role: 'combat_tactician',
    matchers: [
      /(отступ|отход|на ремонт|к доку)/i,
      /(retreat|fall back|pull back|repair)/i,
      /(ritirata|ripiega|ripara)/i,
    ],
    action: {
      kind: 'tactical_plan',
      fixtureId: 'FIXTURE_TACTIC_RETREAT_REPAIR',
      tacticalPatch: {
        posture: 'retreat',
        retreatHpThreshold: 0.45,
      },
    },
    replies: {
      ru: 'Тактик: отвожу повреждённые машины к ближайшему ремонтному доку и штабу для восстановления прочности.',
      en: 'Tactician: pulling combat units back to the nearest Repair Dock and HQ for repairs.',
      it: 'Tattico: ritirata verso l’officina riparazioni e il QG.',
    },
  },
  {
    id: 'FIXTURE_TACTIC_FLANK_HARASS',
    role: 'combat_tactician',
    matchers: [
      /(рейд|фланг|обход|северн|южн)/i,
      /(flank|raid|harass|north lane|south lane)/i,
      /(aggira|fianco|incursione|nord|sud)/i,
    ],
    action: {
      kind: 'tactical_plan',
      fixtureId: 'FIXTURE_TACTIC_FLANK_HARASS',
      tacticalPatch: {
        posture: 'harass',
        formation: 'spearhead',
        targetPriority: 'harvesters',
        focusLane: 'north',
      },
    },
    replies: {
      ru: 'Тактик: направляю ударную группу в обход по флангу с приоритетом по добытчикам противника.',
      en: 'Tactician: routing spearhead group along the flank to raid enemy harvesters.',
      it: 'Tattico: invio gruppo d’urto sul fianco contro i raccoglitori nemici.',
    },
  },
];

function parseBuildSubDetails(text: string): {
  buildingType: BuildingType;
  zone: PadZone;
  builders: 1 | 2;
} {
  let buildingType: BuildingType = 'turret';
  if (/(ремонт|док|repair|officina)/i.test(text)) buildingType = 'repair_dock';
  else if (/(радар|radar)/i.test(text)) buildingType = 'radar_tower';
  else if (/(электростанц|генератор|power plant|centrale)/i.test(text)) buildingType = 'power_plant';
  else if (/(завод|factory|fabbrica)/i.test(text)) buildingType = 'factory';
  else if (/(лаборатор|laboratory|laboratorio)/i.test(text)) buildingType = 'laboratory';
  else if (/(пункт при[её]ма|forward depot|deposito)/i.test(text)) buildingType = 'forward_depot';
  else if (/(арт-турел|артиллер.*турел|artillery turret)/i.test(text))
    buildingType = 'artillery_turret';

  let zone: PadZone = 'base';
  if (/(передов|центр|forward)/i.test(text)) zone = 'forward';
  else if (/(север|north|nord)/i.test(text)) zone = 'north';
  else if (/(юг|южн|south|sud)/i.test(text)) zone = 'south';

  const builders: 1 | 2 = /(двумя|2 рабоч|two builders|2 builders|due operai)/i.test(text) ? 2 : 1;
  return { buildingType, zone, builders };
}

function parseCostLimitRatio(text: string): number | undefined {
  if (/(четверт|25\s*%|quarter|un quarto)/i.test(text)) return 1.25;
  if (/(трет|33\s*%|third)/i.test(text)) return 1.34;
  if (/(половин|50\s*%|half)/i.test(text)) return 1.5;
  if (/(не увеличивай стоимост|без удорожан|same cost|no more expensive)/i.test(text)) return 1.05;
  return undefined;
}

export class FixtureLLMService {
  private responseCache = new Map<
    string,
    { fixtureId: string; replyText: string; action: StructuredAgentAction }
  >();
  private reqCounter = 1;

  clearCache(): void {
    this.responseCache.clear();
  }

  dispatchPlayerInstruction(params: {
    state: GameState;
    faction?: FactionId;
    instruction: string;
    lang: Lang;
    ledger: AICoinLedger;
    autoConfirmBlueprint?: boolean;
  }): AgentDispatchResult {
    const faction = params.faction ?? 'player';
    const rawText = params.instruction.trim();
    const normText = rawText.toLowerCase().replace(/\s+/g, ' ');

    // Match fixed fixture
    let matched = FIXED_LLM_FIXTURES.find((f) => f.matchers.some((rx) => rx.test(normText)));
    if (!matched) {
      // Fallback default fixture: reinforce front armor + blaster/cannon upgrade
      matched = FIXED_LLM_FIXTURES.find((f) => f.id === 'FIXTURE_FRONT_ARMOR_LONG_CANNON')!;
    }

    const role = matched.role;
    const context = buildCompactAgentContext(params.state, faction, role, rawText, params.lang);
    const cacheKey = `${params.lang}::${role}::${normText}::${context.currentBlueprint.parts}::${context.tactics}`;
    const cachedHit = this.responseCache.get(cacheKey);

    // Check AI Coin budget before billable inference (cache hits are free!)
    if (!cachedHit && !params.ledger.canSpendMore()) {
      const msg =
        params.lang === 'en'
          ? 'AI Coin limit exhausted. Continuing last valid plan under rule-based AI.'
          : params.lang === 'it'
            ? 'Limite monete IA esaurito. Continuo con il piano attuale tramite IA standard.'
            : 'Лимит ИИ-монет исчерпан. Движок продолжает выполнять последний допустимый план обычным игровым ИИ.';
      return {
        ok: false,
        fixtureId: 'AI_BUDGET_EXHAUSTED',
        agentRole: role,
        replyText: msg,
        cached: false,
        chargedCoins: 0,
        exhaustedFallback: true,
        context,
        structuredAction: matched.action,
      };
    }

    // Prepare structured action from fixed fixture (+ deterministic slot refinements if explicitly named)
    const action: StructuredAgentAction = JSON.parse(JSON.stringify(matched.action));
    if (action.kind === 'build_structure') {
      action.buildOrder = parseBuildSubDetails(normText);
    }
    if (action.kind === 'tactical_plan' && action.tacticalPatch) {
      if (/(север|north|nord)/i.test(normText)) action.tacticalPatch.focusLane = 'north';
      else if (/(юг|южн|south|sud)/i.test(normText)) action.tacticalPatch.focusLane = 'south';
      else if (/(центр|center|centro)/i.test(normText)) action.tacticalPatch.focusLane = 'center';
    }
    if (action.kind === 'blueprint_proposal') {
      const limit = parseCostLimitRatio(normText);
      if (limit) action.maxCostRatio = limit;
      if (/(рельсотрон|railgun)/i.test(normText) && action.blueprintPatch) {
        action.blueprintPatch.weapon = 'railgun';
        action.blueprintPatch.module = 'power_cell';
      }
    }

    let replyText = matched.replies[params.lang];

    // Execute / Validate through deterministic game engine!
    const econ = params.state.factions[faction];
    if (action.kind === 'confirm_proposal') {
      const ok = confirmPendingProposal(params.state, faction);
      if (!ok) {
        replyText =
          params.lang === 'en'
            ? 'No pending draft to confirm — current batch blueprint stays active.'
            : params.lang === 'it'
              ? 'Nessun progetto in attesa: il modello attuale resta attivo.'
              : 'Нет ожидающего проекта: завод продолжает выпуск текущей конфигурации.';
      }
    } else if (action.kind === 'cancel_proposal') {
      cancelPendingProposal(params.state, faction);
    } else if (action.kind === 'tactical_plan' && action.tacticalPatch) {
      applyTacticalPlan(params.state, faction, action.tacticalPatch);
    } else if (action.kind === 'build_structure' && action.buildOrder) {
      const res = orderBuilding(
        params.state,
        faction,
        action.buildOrder.buildingType,
        action.buildOrder.zone,
        action.buildOrder.builders
      );
      if (!res.ok) {
        replyText =
          params.lang === 'en'
            ? `Cannot start ${action.buildOrder.buildingType}: ${res.reason}. Check resources, lab requirement, or active scaffolds (max 2).`
            : params.lang === 'it'
              ? `Impossibile costruire ${action.buildOrder.buildingType}: ${res.reason}.`
              : `Не удалось заложить постройку (${res.reason}): проверьте ресурсы, наличие лаборатории и лимит до 2 строек одновременно.`;
      }
    } else if (action.kind === 'economy_order') {
      if (action.crystalReserve !== undefined) {
        econ.crystalReserve = action.crystalReserve;
      }
      if (action.trainHarvester) {
        orderHarvester(params.state, faction);
      }
    } else if (action.kind === 'blueprint_proposal' && action.blueprintPatch) {
      const baseBp = econ.currentBlueprint;
      const candidate: RobotBlueprint = {
        ...baseBp,
        ...action.blueprintPatch,
        name: `МК-${params.state.tick > 0 ? Math.max(2, Math.ceil(params.state.timeSec / 15)) : 2}`,
      };
      const prevCtx = getValidationContextForFaction(params.state, faction);
      const prevStats = computeBlueprintStats(baseBp, prevCtx);
      const valCtx = getValidationContextForFaction(params.state, faction, {
        previousCost: prevStats.cost,
        maxCostRatio: action.maxCostRatio,
      });
      const check = validateBlueprint(candidate, valCtx);

      if (!check.valid || action.forceContradictionCheck) {
        // Engine detected physical constraint or cost-limit violation -> build valid concrete compromise!
        const conflictReasons = check.issues.map((i) => i.code).join(', ') || 'SPEED_VS_ARMOR_COST_CONFLICT';
        const compromise = this.buildValidCompromise(
          baseBp,
          candidate,
          valCtx,
          prevStats.cost,
          action.maxCostRatio
        );
        replyText =
          matched.id === 'FIXTURE_CONTRADICTION_COMPROMISE'
            ? matched.replies[params.lang]
            : this.describeCompromise(params.lang, conflictReasons, compromise);

        proposeBlueprint(params.state, faction, compromise, {
          instruction: rawText,
          explanation: replyText,
          isCompromise: true,
          conflictReason: conflictReasons,
          batchSize: action.batchSize,
          autoConfirm: false,
        });
      } else {
        proposeBlueprint(params.state, faction, candidate, {
          instruction: rawText,
          explanation: replyText,
          maxCostRatio: action.maxCostRatio,
          isCompromise: false,
          batchSize: action.batchSize,
          autoConfirm: Boolean(params.autoConfirmBlueprint),
        });
      }
    }

    const outputTokens = Math.max(38, Math.ceil((replyText.length + JSON.stringify(action).length) / 3.5));
    const service = role === 'production_constructor' ? 'production_llm' : 'combat_llm';
    const charge = params.ledger.recordLlmCall({
      service,
      requestId: `llm_${this.reqCounter++}`,
      inputTokens: context.estimatedTokens,
      outputTokens,
      latencyMs: cachedHit ? 1.2 : 42.0,
      cached: Boolean(cachedHit),
    });

    if (!cachedHit) {
      this.responseCache.set(cacheKey, {
        fixtureId: matched.id,
        replyText,
        action,
      });
    }

    return {
      ok: true,
      fixtureId: matched.id,
      agentRole: role,
      replyText,
      cached: Boolean(cachedHit),
      chargedCoins: charge.chargedCoins,
      exhaustedFallback: false,
      context,
      structuredAction: action,
    };
  }

  private buildValidCompromise(
    baseBp: RobotBlueprint,
    desired: RobotBlueprint,
    valCtx: ReturnType<typeof getValidationContextForFaction>,
    prevCost: { metal: number; components: number; crystals: number },
    maxCostRatio?: number
  ): RobotBlueprint {
    const candidates: RobotBlueprint[] = [
      // Try upgrading drive/power cell on medium chassis
      {
        ...desired,
        chassis: 'medium',
        armor: 'reinforced_front',
        weapon: desired.weapon === 'plasma_cannon' || desired.weapon === 'railgun' ? 'long_cannon' : desired.weapon,
        drive: 'turbo_drive',
        module: 'none',
      },
      // Budget-conscious front armor + long cannon on standard drive
      {
        ...baseBp,
        chassis: baseBp.chassis === 'light' ? 'medium' : baseBp.chassis,
        armor: 'reinforced_front',
        weapon: 'long_cannon',
        drive: 'standard_drive',
        module: 'none',
      },
      // Light budget upgrade
      {
        ...baseBp,
        armor: 'reinforced_front',
        weapon: 'autocannon',
        drive: 'standard_drive',
        module: 'none',
      },
    ];

    const strictCtx = {
      ...valCtx,
      previousCost: prevCost,
      maxCostRatio,
    };

    for (const c of candidates) {
      if (validateBlueprint(c, strictCtx).valid) return c;
    }
    for (const c of candidates) {
      if (validateBlueprint(c, { ...valCtx, maxCostRatio: undefined }).valid) return c;
    }
    return { ...baseBp, armor: 'reinforced_front' };
  }

  private describeCompromise(lang: Lang, reason: string, bp: RobotBlueprint): string {
    if (lang === 'en') {
      return `Constraint conflict (${reason}). Proposing a valid engineering compromise: ${bp.chassis} hull, ${bp.armor}, ${bp.weapon}, ${bp.drive}.`;
    }
    if (lang === 'it') {
      return `Vincolo fisico superato (${reason}). Propongo un compromesso valido: ${bp.chassis}, ${bp.armor}, ${bp.weapon}.`;
    }
    return `Ограничение конструкции (${reason}): исходный вариант превышает лимит шасси, питания, цены или требует лабораторию. Предлагаю допустимый компромисс (${bp.chassis} / ${bp.armor} / ${bp.weapon}).`;
  }
}
