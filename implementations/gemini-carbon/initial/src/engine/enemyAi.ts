import { validateBlueprint } from './catalog.ts';
import {
  applyTacticalPlan,
  getValidationContextForFaction,
  orderBuilding,
  orderHarvester,
  proposeBlueprint,
} from './simulation.ts';
import type {
  BuildingType,
  ChassisId,
  FactionId,
  GameState,
  RobotBlueprint,
} from './types.ts';

export class RuleCommanderAI {
  private nextDecisionTime: Record<FactionId, number> = {
    player: 6,
    enemy: 6,
  };
  private decisionIntervalSec = 9.0; // Equal rate-limit cap per Section 10

  reset(): void {
    this.nextDecisionTime = { player: 6, enemy: 6 };
  }

  update(state: GameState, faction: FactionId): void {
    if (state.paused || state.winner) return;
    if (state.timeSec < this.nextDecisionTime[faction]) return;
    this.nextDecisionTime[faction] = state.timeSec + this.decisionIntervalSec;

    const econ = state.factions[faction];
    const intel = state.intel[faction];
    const doctrine =
      faction === 'enemy' ? state.config.enemyDoctrine : 'balanced';

    const harvCount = state.harvesters.filter(
      (h) => h.faction === faction && h.hp > 0
    ).length;
    const desiredHarvs =
      faction === 'enemy' && state.config.level === 1 ? 3 : 4;
    if (harvCount < desiredHarvs && econ.metal >= 240) {
      orderHarvester(state, faction);
    }

    // Start contesting center crystals once an opening squad is on the field
    const myCombatCount = state.units.filter((u) => u.faction === faction && !u.isGarrison).length;
    if (state.config.crystalsEnabled && state.timeSec > 45 && myCombatCount >= 3 && econ.crystalReserve < 40) {
      econ.crystalReserve = 45;
    }

    // Power maintenance
    if (econ.powerDemand + 40 > econ.powerSupply && econ.metal >= 140) {
      const buildingPower = state.buildings.some(
        (b) => b.faction === faction && b.isScaffold && b.type === 'power_plant'
      );
      if (!buildingPower) {
        orderBuilding(state, faction, 'power_plant', 'base', 1);
      }
    }

    // Level-gated defensive & tech buildings (Section 11)
    const allowedBldgs: BuildingType[] =
      faction === 'player'
        ? state.config.unlockedBuildings
        : this.getEnemyUnlockedBuildings(state.config.level);

    const hasType = (t: BuildingType) =>
      state.buildings.some((b) => b.faction === faction && b.hp > 0 && b.type === t);

    const factoryCount = state.buildings.filter(
      (b) => b.faction === faction && b.hp > 0 && b.type === 'factory'
    ).length;
    const maxFactories =
      faction === 'enemy' && state.config.mode === 'campaign' && !state.config.enemyStartsWithSecondFactory
        ? 1
        : 2;
    if (
      allowedBldgs.includes('factory') &&
      factoryCount < maxFactories &&
      state.timeSec > 75 &&
      econ.metal >= 560 &&
      econ.components >= 110
    ) {
      orderBuilding(state, faction, 'factory', 'base', 1);
    }

    if (
      allowedBldgs.includes('turret') &&
      !hasType('turret') &&
      state.timeSec > 38 &&
      econ.metal >= 260
    ) {
      orderBuilding(
        state,
        faction,
        'turret',
        doctrine === 'defensive_gate' ? 'forward' : 'base',
        1
      );
    }

    if (
      allowedBldgs.includes('repair_dock') &&
      !hasType('repair_dock') &&
      state.timeSec > 65 &&
      econ.metal >= 280
    ) {
      orderBuilding(state, faction, 'repair_dock', 'base', 1);
    }

    if (
      allowedBldgs.includes('forward_depot') &&
      !hasType('forward_depot') &&
      state.timeSec > 85 &&
      econ.metal >= 340
    ) {
      orderBuilding(state, faction, 'forward_depot', 'forward', 1);
    }

    if (
      allowedBldgs.includes('laboratory') &&
      !hasType('laboratory') &&
      state.timeSec > 95 &&
      econ.metal >= 360 &&
      econ.crystals >= 40
    ) {
      orderBuilding(state, faction, 'laboratory', 'base', 2);
    }

    // Blueprint adaptation based ONLY on spotted intel & allowed chassis
    const allowedChassis: ChassisId[] =
      faction === 'enemy'
        ? state.config.enemyAllowedChassis
        : ['light', 'medium', 'heavy'];
    const hasLab = hasType('laboratory') && !state.buildings.some((b) => b.faction === faction && b.type === 'laboratory' && b.isScaffold);

    const candidate: RobotBlueprint = { ...econ.currentBlueprint };

    if (doctrine === 'scout_swarm' || allowedChassis.length === 1) {
      candidate.chassis = 'light';
      candidate.armor = state.timeSec > 55 ? 'reinforced_front' : 'light_plating';
      candidate.weapon = intel.dominantEnemyChassis === 'heavy' ? 'laser_beam' : 'autocannon';
      candidate.drive = 'standard_drive';
      candidate.module = 'none';
      econ.batchSize = 4;
    } else if (intel.dominantEnemyChassis === 'heavy') {
      // Counter spotted heavy armor with armor-piercing cannon/plasma/railgun
      candidate.chassis = allowedChassis.includes('heavy') && econ.metal > 320 && (!state.config.crystalsEnabled || econ.crystals >= 25)
        ? 'heavy'
        : 'medium';
      candidate.armor = 'reinforced_front';
      if (hasLab && econ.crystals >= 30) {
        candidate.weapon = 'plasma_cannon';
        candidate.drive = 'turbo_drive';
        candidate.module = 'heatsink';
      } else {
        candidate.weapon = 'long_cannon';
        candidate.drive = 'standard_drive';
        candidate.module = 'none';
      }
      econ.batchSize = candidate.chassis === 'heavy' ? 2 : 3;
    } else if (intel.dominantEnemyChassis === 'light') {
      // Counter light swarm with durable medium rapid/blaster brawler
      candidate.chassis = allowedChassis.includes('medium') ? 'medium' : 'light';
      candidate.armor = 'reinforced_front';
      candidate.weapon = 'blaster';
      candidate.drive = econ.metal > 350 ? 'turbo_drive' : 'standard_drive';
      candidate.module = 'none';
      econ.batchSize = 3;
    } else {
      // Doctrine progression when no specific counter needed
      if (
        (doctrine === 'fortress_artillery' || doctrine === 'aggressive_assault' || state.timeSec > 95) &&
        allowedChassis.includes('heavy') &&
        (!state.config.crystalsEnabled || econ.crystals >= 25) &&
        econ.metal >= 260
      ) {
        candidate.chassis = 'heavy';
        candidate.armor = hasLab && econ.crystals >= 40 ? 'reactive_armor' : 'heavy_composite';
        candidate.weapon =
          doctrine === 'fortress_artillery'
            ? 'artillery'
            : hasLab && econ.crystals >= 45
              ? 'railgun'
              : 'long_cannon';
        candidate.drive = 'turbo_drive';
        candidate.module = candidate.weapon === 'railgun' ? 'power_cell' : 'none';
        econ.batchSize = 2;
      } else if (allowedChassis.includes('medium')) {
        candidate.chassis = 'medium';
        candidate.armor = state.timeSec > 45 ? 'reinforced_front' : 'light_plating';
        candidate.weapon = state.timeSec > 60 ? 'long_cannon' : 'blaster';
        candidate.drive = 'standard_drive';
        candidate.module = 'none';
        econ.batchSize = 3;
      }
    }

    const ctx = getValidationContextForFaction(state, faction);
    const check = validateBlueprint(candidate, ctx);
    if (
      check.valid &&
      (candidate.chassis !== econ.currentBlueprint.chassis ||
        candidate.armor !== econ.currentBlueprint.armor ||
        candidate.weapon !== econ.currentBlueprint.weapon ||
        candidate.drive !== econ.currentBlueprint.drive ||
        candidate.module !== econ.currentBlueprint.module)
    ) {
      proposeBlueprint(state, faction, candidate, {
        instruction: '[RuleAI adaptation]',
        explanation: 'Rule AI blueprint adaptation',
        autoConfirm: true,
      });
    }

    // Tactical adjustments
    const myUnits = state.units.filter((u) => u.faction === faction && !u.isGarrison).length;
    if (doctrine === 'defensive_gate' && state.timeSec < 75 && myUnits < 5) {
      applyTacticalPlan(state, faction, {
        posture: 'hold',
        formation: 'wall',
        engagementRange: 'max_kite',
        retreatHpThreshold: 0.3,
      });
    } else if (doctrine === 'swamp_flank') {
      applyTacticalPlan(state, faction, {
        posture: 'advance',
        formation: 'spearhead',
        focusLane: state.tick % 2 === 0 ? 'north' : 'south',
        retreatHpThreshold: 0.25,
      });
    } else if (doctrine === 'aggressive_assault') {
      applyTacticalPlan(state, faction, {
        posture: 'advance',
        formation: 'wall',
        engagementRange: 'optimal',
        targetPriority: 'weakest',
        retreatHpThreshold: 0.2,
      });
    } else {
      applyTacticalPlan(state, faction, {
        posture: myUnits >= 2 || state.timeSec > 25 ? 'advance' : 'hold',
        formation: 'wall',
        engagementRange: candidate.weapon === 'long_cannon' || candidate.weapon === 'artillery' ? 'max_kite' : 'optimal',
        retreatHpThreshold: hasType('repair_dock') ? 0.32 : 0.2,
      });
    }
  }

  private getEnemyUnlockedBuildings(level: number): BuildingType[] {
    const list: BuildingType[] = ['power_plant', 'factory'];
    if (level >= 2) list.push('turret');
    if (level >= 3) list.push('repair_dock');
    if (level >= 4) list.push('radar_tower');
    if (level >= 5) list.push('forward_depot');
    if (level >= 6) list.push('laboratory', 'artillery_turret');
    return list;
  }
}
