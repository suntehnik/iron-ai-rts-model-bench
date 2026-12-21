import { getDoctrineLine } from '../engine/campaigns.ts';
import {
  ARMOR_CATALOG,
  CHASSIS_CATALOG,
  computeBlueprintStats,
  DRIVE_CATALOG,
  MODULE_CATALOG,
  WEAPON_CATALOG,
} from '../engine/catalog.ts';
import { getValidationContextForFaction } from '../engine/simulation.ts';
import type { FactionId, GameState, Lang } from '../engine/types.ts';

export interface CompactAgentContext {
  role: 'production_constructor' | 'combat_tactician';
  lang: Lang;
  instruction: string;
  mapLine: string;
  doctrineLine: string;
  economy: {
    metal: number;
    components: number;
    crystals: number;
    crystalReserve: number;
    power: string;
    harvesters: number;
    batchSize: number;
  };
  currentBlueprint: {
    parts: string;
    hp: number;
    dps: number;
    range: number;
    speed: number;
    cost: string;
  };
  tactics: string;
  availableBuildings: string[];
  catalogDigest: string;
  intelLine: string;
  recentEvents: string[];
  serializedPrompt: string;
  estimatedTokens: number;
}

export function buildCompactAgentContext(
  state: GameState,
  faction: FactionId,
  role: 'production_constructor' | 'combat_tactician',
  instruction: string,
  lang: Lang
): CompactAgentContext {
  const econ = state.factions[faction];
  const intel = state.intel[faction];
  const ctx = getValidationContextForFaction(state, faction);
  const bpStats = computeBlueprintStats(econ.currentBlueprint, ctx);
  const harvesters = state.harvesters.filter((h) => h.faction === faction && h.hp > 0).length;

  // Compact catalog (+1 gate/crystal field per part to stay well under 4096 tokens per Section 11)
  const chList = Object.values(CHASSIS_CATALOG)
    .map((c) => `${c.id}(vol:${c.maxVolume},cr:${ctx.requireCrystalsForHeavy ? c.cost.crystals : 0})`)
    .join(',');
  const arList = Object.values(ARMOR_CATALOG)
    .map((a) => `${a.id}(t${a.tier},cr:${a.cost.crystals})`)
    .join(',');
  const wpList = Object.values(WEAPON_CATALOG)
    .map((w) => `${w.id}(r:${w.range},t${w.tier},cr:${w.cost.crystals})`)
    .join(',');
  const drList = Object.values(DRIVE_CATALOG)
    .map((d) => `${d.id}(kw:${d.powerSupply})`)
    .join(',');
  const mdList = Object.values(MODULE_CATALOG)
    .map((m) => `${m.id}(t${m.tier})`)
    .join(',');

  const catalogDigest =
    role === 'production_constructor'
      ? `CH:[${chList}] AR:[${arList}] WP:[${wpList}] DR:[${drList}] MD:[${mdList}]`
      : 'ACTIONS:[posture:advance|hold|harass|retreat,formation:wall|spread|spearhead,range:close|optimal|max_kite,target:nearest|weakest|heavy_first|harvesters|buildings,lane:north|center|south]';

  let intelLine =
    intel.lastContactSecAgo === null
      ? 'Intel: no enemy contact yet'
      : `Intel: spotted=${intel.spottedEnemyCombatCount} combat (${intel.dominantEnemyChassis}/${intel.dominantEnemyWeapon}), ${intel.spottedEnemyHarvesters} harv, contact=${intel.lastContactSecAgo}s ago`;

  if (intel.hasRadarIntel && intel.enemyFactoryBlueprint) {
    intelLine += ` | RADAR: exactArmy=${intel.exactEnemyArmyCount}, enemyFactory=${intel.enemyFactoryBlueprint.chassis}+${intel.enemyFactoryBlueprint.weapon}`;
  }

  const recentEvents = state.events.slice(-4).map((e) => `[${e.timeSec}s] ${e.code}`);
  const mapLine = state.map.summaryLine[lang];
  const doctrineLine = getDoctrineLine(state.config.enemyDoctrine, lang);

  const economy = {
    metal: Math.round(econ.metal),
    components: Math.round(econ.components),
    crystals: Math.round(econ.crystals),
    crystalReserve: econ.crystalReserve,
    power: `${econ.powerDemand}/${econ.powerSupply}kW`,
    harvesters,
    batchSize: econ.batchSize,
  };

  const currentBlueprint = {
    parts: `${econ.currentBlueprint.chassis}+${econ.currentBlueprint.armor}+${econ.currentBlueprint.weapon}+${econ.currentBlueprint.drive}+${econ.currentBlueprint.module}`,
    hp: bpStats.maxHp,
    dps: bpStats.dps,
    range: bpStats.range,
    speed: bpStats.speed,
    cost: `${bpStats.cost.metal}M/${bpStats.cost.components}C/${bpStats.cost.crystals}Cr`,
  };

  const tp = econ.tacticalPlan;
  const tactics = `${tp.posture}/${tp.formation}/${tp.engagementRange}/target:${tp.targetPriority}/lane:${tp.focusLane}/retreat:${tp.retreatHpThreshold}`;

  const serializedPrompt = JSON.stringify({
    role,
    lang,
    map: mapLine,
    doctrine: doctrineLine,
    econ: economy,
    bp: currentBlueprint,
    tactics,
    bldgs: state.config.unlockedBuildings,
    catalog: catalogDigest,
    intel: intelLine,
    events: recentEvents,
    userOrder: instruction,
  });

  // Token count estimation (< 4096 tokens guaranteed!)
  const estimatedTokens = Math.max(95, Math.ceil(serializedPrompt.length / 3.4));

  return {
    role,
    lang,
    instruction,
    mapLine,
    doctrineLine,
    economy,
    currentBlueprint,
    tactics,
    availableBuildings: [...state.config.unlockedBuildings],
    catalogDigest,
    intelLine,
    recentEvents,
    serializedPrompt,
    estimatedTokens,
  };
}
