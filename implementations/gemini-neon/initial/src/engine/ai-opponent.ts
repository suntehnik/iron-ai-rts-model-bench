import type { Faction, RobotBlueprint } from '../types/game.ts';
import type { GameSimulation } from './simulation.ts';

const AI_DECISION_COOLDOWN = 6.0; // Equal rate limit for both sides (Section 10)

/**
 * Rule-based Commander & Engineer AI.
 * Strictly uses ONLY scouted intel (Fog of War compliant per Section 11).
 * Used for:
 * 1) Campaign / Skirmish AI Opponent
 * 2) AI vs AI Spectator Mode
 * 3) Fallback player AI when AI compute coins run out (Section 10)
 * 4) Headless balance verification across Campaign Levels 1..7
 */
export function runRuleAiForFaction(sim: GameSimulation, faction: Faction): void {
  const fState = sim.factions[faction];
  if (sim.time - fState.lastAiDecisionTime < AI_DECISION_COOLDOWN) return;
  fState.lastAiDecisionTime = sim.time;

  const lv = sim.config.levelConfig;
  const econ = fState.economy;
  const intel = fState.intel;
  const isEnemy = faction === 'enemy';
  const handicap = isEnemy && !sim.config.handicapDisabled;

  // 1) Economy & Worker scaling
  const workers = sim.workers.filter((w) => w.faction === faction).length;
  const desiredWorkers = isEnemy && handicap && lv.level === 1 ? 4 : isEnemy && handicap && lv.level <= 2 ? 5 : 6;
  if (workers < desiredWorkers && econ.metal >= 85 && sim.time > 10) {
    sim.hireWorker(faction);
  }

  // 2) Construction logic (respects power, level unlocks, and max concurrent builds)
  const myBuildings = sim.buildings.filter((b) => b.faction === faction);
  const factories = myBuildings.filter((b) => b.type === 'factory').length;
  const turrets = myBuildings.filter((b) => b.type === 'turret').length;
  const docks = myBuildings.filter((b) => b.type === 'repair_dock').length;
  const labs = myBuildings.filter((b) => b.type === 'lab').length;
  const radars = myBuildings.filter((b) => b.type === 'radar_tower').length;

  // Power plant first if low efficiency
  if (econ.powerDemand >= econ.powerProduced - 15 && econ.metal >= 110) {
    sim.orderBuilding(faction, 'power_plant', 'base');
  } else if (
    // Turret defense from Level 2+
    (lv.level >= 2 || sim.config.mode === 'skirmish_flat') &&
    turrets < (isEnemy && handicap && lv.enemyDoctrine === 'defensive' ? 2 : 1) &&
    econ.metal >= 150 &&
    econ.components >= 35 &&
    sim.time > 35
  ) {
    sim.orderBuilding(faction, 'turret', 'base');
  } else if (
    // Repair Dock from Level 3+
    lv.level >= 3 &&
    docks < 1 &&
    econ.metal >= 170 &&
    econ.components >= 25 &&
    sim.time > 55
  ) {
    sim.orderBuilding(faction, 'repair_dock', 'base');
  } else if (
    // Radar from Level 4+ when crystals available
    lv.crystalsEnabled &&
    lv.level >= 4 &&
    radars < 1 &&
    econ.metal >= 180 &&
    econ.components >= 45 &&
    econ.crystals >= 25 &&
    sim.time > 80
  ) {
    sim.orderBuilding(faction, 'radar_tower', 'base');
  } else if (
    // Research Lab from Level 6+
    lv.crystalsEnabled &&
    lv.labRequiredForT2 &&
    labs < 1 &&
    econ.metal >= 270 &&
    econ.components >= 85 &&
    econ.crystals >= 45 &&
    sim.time > 105
  ) {
    sim.orderBuilding(faction, 'lab', 'base');
  } else if (
    // Second factory mid-to-late game when booming
    factories < 2 &&
    econ.metal >= 270 &&
    econ.components >= 60 &&
    econ.powerProduced >= econ.powerDemand + 45 &&
    sim.time > (isEnemy && handicap && lv.level <= 2 ? 170 : 95)
  ) {
    sim.orderBuilding(faction, 'factory', 'base');
  }

  // 3) Engineer Blueprint Adaptation (based ONLY on scouted intel!)
  const allowedChassis =
    isEnemy && handicap ? lv.enemyAllowedChassis : (['light', 'medium', 'heavy'] as const);
  const canHeavy =
    allowedChassis.includes('heavy') &&
    (!lv.crystalsEnabled || econ.crystals >= 22);
  const canMedium = allowedChassis.includes('medium');
  const hasLab = sim.hasLab(faction);
  const canT2 = lv.crystalsEnabled && (!lv.labRequiredForT2 || hasLab) && econ.crystals >= 30;

  let nextBp: RobotBlueprint = { ...fState.production.activeBlueprint };

  if (!canMedium) {
    // Level 1 enemy: light chassis only
    nextBp = {
      id: `bp-${faction}-l1`,
      name: 'Scout Mk-1',
      chassis: 'light',
      armor: sim.time > 60 ? 'composite' : 'light_alloy',
      weapon: intel.spottedHeavy > 0 ? 'blaster' : 'autocannon',
      drive: 'standard_drive',
      module: 'none',
    };
  } else if (canT2 && canHeavy && econ.metal >= 180) {
    nextBp = {
      id: `bp-${faction}-t2`,
      name: 'Apex Titan',
      chassis: 'heavy',
      armor: 'reactive',
      weapon: intel.spottedHeavy >= 2 ? 'railgun' : 'plasma',
      drive: 'heavy_torque',
      module: 'cooler',
    };
  } else if (intel.spottedHeavy >= 2 && canMedium) {
    // Counter heavy with long-range armor-piercing cannon or mortar
    nextBp = {
      id: `bp-${faction}-ap`,
      name: 'Armor Breaker',
      chassis: canHeavy && econ.metal >= 170 ? 'heavy' : 'medium',
      armor: 'composite',
      weapon: lv.mapStyle === 'thicket' || lv.mapStyle === 'fortress' ? 'mortar' : 'long_cannon',
      drive: canHeavy ? 'heavy_torque' : 'standard_drive',
      module: 'cooler',
    };
  } else if (intel.spottedRanged >= 2 && canHeavy && econ.metal >= 165) {
    // Counter ranged with heavy frontal armor tank
    nextBp = {
      id: `bp-${faction}-tank`,
      name: 'Iron Bastion',
      chassis: 'heavy',
      armor: 'heavy_frontal',
      weapon: 'long_cannon',
      drive: 'heavy_torque',
      module: 'none',
    };
  } else if (sim.time > 50 && canMedium) {
    // Solid mid-game brawler/cannon mech
    nextBp = {
      id: `bp-${faction}-med`,
      name: 'Vanguard Mk-2',
      chassis: 'medium',
      armor: econ.metal > 140 ? 'composite' : 'light_alloy',
      weapon: sim.time > 90 ? 'long_cannon' : 'autocannon',
      drive: 'standard_drive',
      module: lv.mapStyle === 'thicket' ? 'radar_pod' : 'none',
    };
  }

  const evalNext = sim.evaluateBlueprint(faction, nextBp);
  if (
    evalNext.valid &&
    (nextBp.chassis !== fState.production.activeBlueprint.chassis ||
      nextBp.armor !== fState.production.activeBlueprint.armor ||
      nextBp.weapon !== fState.production.activeBlueprint.weapon ||
      nextBp.drive !== fState.production.activeBlueprint.drive)
  ) {
    sim.applyBlueprint(faction, nextBp);
  }

  // 4) Tactical Commander Decisions (doctrine + scouted intel + base defense)
  const myRobots = sim.robots.filter((r) => r.faction === faction && !r.garrison);
  const myHq = sim.getHq(faction);
  const enemyNearBase =
    myHq &&
    sim.robots.some(
      (r) =>
        r.faction !== faction &&
        sim.fog.isVisible(faction, r.x, r.y) &&
        Math.hypot(r.x - myHq.x, r.y - myHq.y) < 22,
    );

  const doctrine = isEnemy && handicap ? lv.enemyDoctrine : 'balanced';

  if (enemyNearBase) {
    sim.applyTactics(faction, {
      stance: 'defend_base',
      formation: 'line',
      targetPriority: 'nearest',
      retreatHpRatio: 0.15,
    });
  } else if (doctrine === 'defensive' && myRobots.length < 5) {
    sim.applyTactics(faction, {
      stance: 'hold',
      rallyZone: 'base',
      formation: 'screened_ranged',
      targetPriority: 'heavy',
      retreatHpRatio: 0.28,
    });
  } else if (doctrine === 'aggressive' && myRobots.length >= 3) {
    sim.applyTactics(faction, {
      stance: myRobots.length % 2 === 0 ? 'advance' : 'flank_north',
      formation: 'wedge',
      targetPriority: 'structures',
      preferredRange: 'close',
      retreatHpRatio: 0.12,
    });
  } else if (doctrine === 'skirmish') {
    sim.applyTactics(faction, {
      stance: 'skirmish_ranged',
      formation: 'dispersed',
      targetPriority: 'ranged',
      preferredRange: 'max',
      retreatHpRatio: 0.3,
    });
  } else {
    // Balanced commander: rally briefly until small squad forms, then push
    if (myRobots.length < 3 && sim.time < 60) {
      sim.applyTactics(faction, {
        stance: 'hold',
        rallyZone: 'base',
        formation: 'line',
        retreatHpRatio: 0.25,
      });
    } else {
      sim.applyTactics(faction, {
        stance: 'advance',
        formation: 'screened_ranged',
        targetPriority: intel.spottedArtillery > 0 ? 'ranged' : 'nearest',
        preferredRange: 'optimal',
        retreatHpRatio: docks > 0 ? 0.3 : 0.2,
      });
    }
  }
}
