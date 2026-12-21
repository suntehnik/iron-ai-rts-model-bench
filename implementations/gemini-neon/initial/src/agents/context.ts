import {
  ARMOR_CATALOG,
  BUILDING_CATALOG,
  CHASSIS_CATALOG,
  DRIVE_CATALOG,
  MODULE_CATALOG,
  WEAPON_CATALOG,
} from '../engine/catalog.ts';
import type { GameSimulation } from '../engine/simulation.ts';
import type { Faction, Language } from '../types/game.ts';
import type { AgentRole } from './types.ts';

/**
 * Compact context builder strictly keeping every LLM prompt well under 4096 tokens
 * (Section 10 & Section 11: 1-line map summary, scouted intel with timestamp,
 * available buildings, crystals, compact 1-line-per-part catalog with 1 extra field).
 */
export function buildCompactAgentPrompt(
  sim: GameSimulation,
  faction: Faction,
  role: AgentRole,
  instruction: string,
  lang: Language,
): { prompt: string; estimatedTokens: number } {
  const fState = sim.factions[faction];
  const econ = fState.economy;
  const intel = fState.intel;
  const lv = sim.config.levelConfig;
  const isRu = lang === 'ru';

  const mapLine = isRu ? sim.terrain.mapDescriptionRu : sim.terrain.mapDescriptionEn;

  const intelLine = intel.radarActive
    ? isRu
      ? `Разведка(РАДАР): врагов=${intel.exactEnemyCount}, завод=${intel.exactEnemyFactoryModel}, замечено(тяж=${intel.spottedHeavy},ср=${intel.spottedMedium},лег=${intel.spottedLight},дальн=${intel.spottedRanged}).`
      : `Recon(RADAR): enemies=${intel.exactEnemyCount}, factory=${intel.exactEnemyFactoryModel}, spotted(H=${intel.spottedHeavy},M=${intel.spottedMedium},L=${intel.spottedLight},R=${intel.spottedRanged}).`
    : intel.lastContactTime === null
      ? isRu
        ? 'Разведка: контакта с противником ещё не было.'
        : 'Recon: no enemy contact yet.'
      : isRu
        ? `Разведка(${Math.round(sim.time - intel.lastContactTime)}с назад): замечено=${intel.spottedRobots} (тяж=${intel.spottedHeavy},ср=${intel.spottedMedium},лег=${intel.spottedLight},дальн=${intel.spottedRanged},арт=${intel.spottedArtillery}), модель=${intel.spottedDesignSummary}.`
        : `Recon(${Math.round(sim.time - intel.lastContactTime)}s ago): spotted=${intel.spottedRobots} (H=${intel.spottedHeavy},M=${intel.spottedMedium},L=${intel.spottedLight},R=${intel.spottedRanged},A=${intel.spottedArtillery}), model=${intel.spottedDesignSummary}.`;

  const bp = fState.production.activeBlueprint;
  const stats = sim.evaluateBlueprint(faction, bp);
  const myArmy = sim.robots.filter((r) => r.faction === faction).length;
  const myWorkers = sim.workers.filter((w) => w.faction === faction).length;

  const econLine = isRu
    ? `Экономика: M=${Math.round(econ.metal)}(+${econ.metalIncomePerSec}/с), C=${Math.round(econ.components)}, Cr=${Math.round(econ.crystals)}(рез=${econ.crystalReserve}), Энергия=${econ.powerDemand}/${econ.powerProduced}кВт, Раб=${myWorkers}, Армия=${myArmy}.`
    : `Economy: M=${Math.round(econ.metal)}(+${econ.metalIncomePerSec}/s), C=${Math.round(econ.components)}, Cr=${Math.round(econ.crystals)}(res=${econ.crystalReserve}), Power=${econ.powerDemand}/${econ.powerProduced}kW, Wrk=${myWorkers}, Army=${myArmy}.`;

  const recentEvents = sim.events
    .slice(-4)
    .map((e) => `[${Math.round(e.time)}s] ${e.text}`)
    .join('; ');

  if (role === 'engineer') {
    const unlockedBuildings =
      faction === 'player' && sim.config.mode === 'campaign'
        ? lv.unlockedPlayerBuildings
        : (Object.keys(BUILDING_CATALOG) as Array<keyof typeof BUILDING_CATALOG>).filter(
            (k) => BUILDING_CATALOG[k].buildableByPlayer,
          );

    const bldList = unlockedBuildings
      .map((b) => {
        const s = BUILDING_CATALOG[b];
        return `${b}(${s.cost.metal}M/${s.cost.components}C/${s.cost.crystals}Cr)`;
      })
      .join(', ');

    // Compact catalog: 1 extra field per part (tier/crystal requirement) per Section 11
    const chassisStr = Object.values(CHASSIS_CATALOG)
      .map((c) => `${c.id}[hp=${c.baseHp},p=${c.powerCap},v=${c.volumeCap},st=${c.stability},cr=${c.crystalCostWhenEnabled}]`)
      .join(' ');
    const armorStr = Object.values(ARMOR_CATALOG)
      .map((a) => `${a.id}[hp+${a.hpBonus},fdr=${Math.round(a.frontDr * 100)}%,m=${a.mass},t${a.tier}]`)
      .join(' ');
    const weaponStr = Object.values(WEAPON_CATALOG)
      .map((w) => `${w.id}[dmg=${w.damage}x${w.fireRate},r=${w.range},p=${w.powerUse},t${w.tier}]`)
      .join(' ');
    const driveStr = Object.values(DRIVE_CATALOG)
      .map((d) => `${d.id}[th=${d.thrust},p=${d.powerUse},t${d.tier}]`)
      .join(' ');
    const modStr = Object.values(MODULE_CATALOG)
      .map((m) => `${m.id}[p+${m.powerBonus},cool+${m.coolingBonus},vis=${m.visionMult},t${m.tier}]`)
      .join(' ');

    const prompt = [
      isRu
        ? 'ROLE: Инженер-конструктор RTS. Верни ТОЛЬКО JSON EngineerActionPayload из разрешённого каталога.'
        : 'ROLE: RTS Robot Engineer. Return ONLY JSON EngineerActionPayload using allowed catalog IDs.',
      mapLine,
      econLine,
      intelLine,
      `ActiveBP: ${bp.chassis}/${bp.armor}/${bp.weapon}/${bp.drive}/${bp.module} cost=${stats.cost.metal}M/${stats.cost.components}C/${stats.cost.crystals}Cr score=${stats.costScore} batch=${fState.production.batchSize}`,
      `Buildings: ${bldList}`,
      `Catalog Chassis: ${chassisStr}`,
      `Catalog Armor: ${armorStr}`,
      `Catalog Weapon: ${weaponStr}`,
      `Catalog Drive: ${driveStr}`,
      `Catalog Module: ${modStr}`,
      `Events: ${recentEvents || 'none'}`,
      `Instruction: ${instruction}`,
    ].join('\n');

    return { prompt, estimatedTokens: Math.ceil(prompt.length / 3.6) };
  }

  // Commander role
  const doctrineLine =
    faction === 'enemy' ? `Doctrine: ${lv.enemyDoctrine}` : `CurrentTactics: ${JSON.stringify(fState.tactics)}`;

  const prompt = [
    isRu
      ? 'ROLE: Тактический командир RTS. Верни ТОЛЬКО JSON CommanderActionPayload (stance, formation, targetPriority, preferredRange, retreatHpRatio, rallyZone).'
      : 'ROLE: RTS Tactical Commander. Return ONLY JSON CommanderActionPayload (stance, formation, targetPriority, preferredRange, retreatHpRatio, rallyZone).',
    mapLine,
    econLine,
    intelLine,
    doctrineLine,
    `ActiveBP: ${bp.chassis}/${bp.armor}/${bp.weapon} range=${stats.range} spd=${stats.speed} indirect=${stats.indirect}`,
    `Events: ${recentEvents || 'none'}`,
    `Instruction: ${instruction}`,
  ].join('\n');

  return { prompt, estimatedTokens: Math.ceil(prompt.length / 3.6) };
}
