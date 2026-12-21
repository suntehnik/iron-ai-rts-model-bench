import assert from 'node:assert/strict';
import { getFlatPrototypeConfig, getLevelConfig } from '../src/engine/campaign.ts';
import {
  computeBlueprintStats,
  createDefaultPlayerBlueprint,
  createHeavyTankBlueprint,
  createLightScoutBlueprint,
} from '../src/engine/catalog.ts';
import { GameSimulation } from '../src/engine/simulation.ts';
import { ENEMY_HQ_POS, PLAYER_HQ_POS } from '../src/engine/terrain.ts';

function stepSeconds(sim: GameSimulation, seconds: number): void {
  const steps = Math.ceil(seconds / 0.05);
  for (let i = 0; i < steps; i++) {
    sim.step(0.05);
  }
}

console.log('--- Running Engine & Section 8/11 Mechanics Tests ---');

// 1. Robot physical constraints & trade-offs (Section 4)
{
  const light = computeBlueprintStats(createLightScoutBlueprint());
  const heavy = computeBlueprintStats(createHeavyTankBlueprint(), {
    crystalsEnabled: true,
    labRequiredForT2: false,
    hasLab: false,
  });
  assert.equal(light.valid, true);
  assert.equal(heavy.valid, true);
  assert.ok(heavy.hp > light.hp * 2.5, 'Heavy tank must have much more HP than light scout');
  assert.ok(light.speed > heavy.speed * 1.4, 'Light scout must be significantly faster than heavy tank');
  assert.ok(heavy.cost.crystals === 20, 'Heavy chassis must cost 20 crystals when crystals enabled');
  assert.ok(heavy.buildTime > light.buildTime * 1.8, 'Heavy tank must take much longer to produce');

  // Invalid railgun on light chassis (stability + power + T2)
  const invalid = computeBlueprintStats(
    {
      id: 'bad',
      name: 'Invalid',
      chassis: 'light',
      armor: 'heavy_frontal',
      weapon: 'railgun',
      drive: 'turbo_drive',
      module: 'radar_pod',
    },
    { crystalsEnabled: true, labRequiredForT2: true, hasLab: false },
  );
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((e) => e.startsWith('STABILITY_')));
  assert.ok(invalid.errors.some((e) => e.startsWith('POWER_')));
  assert.ok(invalid.errors.some((e) => e.startsWith('VOLUME_')));
  assert.ok(invalid.errors.some((e) => e === 'TIER2_REQUIRES_LAB'));
  console.log('PASS: Robot physical constraints (mass/speed/power/volume/stability/T2 lab gate)');
}

// 2. Section 8 Prototype Core Loop: harvesting, batch persistence, design impact
{
  const sim = new GameSimulation({
    mode: 'skirmish_flat',
    levelConfig: getFlatPrototypeConfig(100),
    seed: 100,
    playerUseRuleAi: false,
    enemyUseRuleAi: true,
  });

  const startMetal = sim.factions.player.economy.metal;
  stepSeconds(sim, 22);
  assert.ok(
    sim.factions.player.stats.metalHarvested > 50,
    `Workers should harvest metal, got ${sim.factions.player.stats.metalHarvested}`,
  );
  const initialRobots = sim.robots.filter((r) => r.faction === 'player');
  assert.ok(initialRobots.length >= 1, 'Factory should produce initial batch of robots');
  const firstBotWeapon = initialRobots[0].blueprint.weapon;

  // Upgrade blueprint to heavy frontal + long cannon -> existing robots keep old weapon, new batch gets new!
  const upgraded = {
    id: 'bp-upgraded',
    name: 'Mk-2 Heavy',
    chassis: 'medium' as const,
    armor: 'heavy_frontal' as const,
    weapon: 'long_cannon' as const,
    drive: 'standard_drive' as const,
    module: 'none' as const,
  };
  const applyRes = sim.applyBlueprint('player', upgraded);
  assert.equal(applyRes.ok, true);
  assert.equal(
    initialRobots[0].blueprint.weapon,
    firstBotWeapon,
    'Already-built robots must keep their original loadout',
  );

  stepSeconds(sim, 55);
  const newGen = sim.robots.filter(
    (r) => r.faction === 'player' && r.blueprint.weapon === 'long_cannon',
  );
  assert.ok(newGen.length >= 1, 'New factory batch should produce robots with upgraded blueprint');
  console.log(
    `PASS: Section 8 core loop (metal harvested=${sim.factions.player.stats.metalHarvested}, start=${startMetal}, upgraded bots=${newGen.length})`,
  );
}

// 3. Terrain generator connectivity & clearance across Levels 1..8 (Section 11)
{
  for (let lv = 1; lv <= 8; lv++) {
    const cfg = getLevelConfig(lv);
    const sim = new GameSimulation({
      mode: 'campaign',
      levelConfig: cfg,
      seed: cfg.seed,
      playerUseRuleAi: false,
      enemyUseRuleAi: false,
    });
    const pathHeavy = sim.terrain.findPathAStar(PLAYER_HQ_POS, ENEMY_HQ_POS, 2);
    assert.ok(pathHeavy.length >= 1, `Level ${lv}: heavy path between HQs must exist`);
    for (const node of sim.terrain.resourceNodes) {
      const p = sim.terrain.findPathAStar(PLAYER_HQ_POS, { x: node.x, y: node.y }, 1);
      assert.ok(p.length >= 1, `Level ${lv}: resource ${node.id} must be reachable`);
    }
    if (lv >= 4) {
      const crystals = sim.terrain.resourceNodes.filter((n) => n.kind === 'crystal');
      assert.equal(crystals.length, 2, `Level ${lv} must have 2 central crystal deposits`);
    }
  }
  console.log('PASS: Terrain generator connectivity, clearance & crystal placement (Levels 1..8)');
}

// 4. Forest LOS blocking vs Rock open LOS & Swamp slowdown (Section 11)
{
  const sim = new GameSimulation({
    mode: 'skirmish_flat',
    levelConfig: getFlatPrototypeConfig(777),
    seed: 777,
    playerUseRuleAi: false,
    enemyUseRuleAi: false,
  });
  // Place a forest wall in center
  for (let y = 20; y <= 40; y++) sim.terrain.setTile(50, y, 'forest');
  assert.equal(sim.terrain.hasLineOfSight(40, 30, 60, 30), false, 'Forest must block LOS');
  // Replace with rock wall -> LOS must be open!
  for (let y = 20; y <= 40; y++) sim.terrain.setTile(50, y, 'rock');
  assert.equal(sim.terrain.hasLineOfSight(40, 30, 60, 30), true, 'Rocks must NOT block LOS');
  // Swamp speed multiplier
  sim.terrain.setTile(45, 30, 'swamp');
  assert.equal(sim.terrain.movementMultiplier(45, 30, 0.5), 0.5);
  assert.equal(sim.terrain.movementMultiplier(45, 30, 0.4), 0.4);
  console.log('PASS: Terrain rules (forest blocks LOS, rock allows LOS, swamp slows x0.5/x0.4)');
}

// 5. Worker-built construction, 2-worker x1.6 boost, cancel 75% refund, power-independent build
{
  const sim = new GameSimulation({
    mode: 'campaign',
    levelConfig: getLevelConfig(2), // Turret unlocked
    seed: 20207,
    playerUseRuleAi: false,
    enemyUseRuleAi: false,
  });
  sim.factions.player.economy.metal = 400;
  sim.factions.player.economy.components = 150;
  sim.factions.player.production.autoProduce = false;

  const beforeMetal = sim.factions.player.economy.metal;
  const order1 = sim.orderBuilding('player', 'turret', 'base');
  assert.equal(order1.ok, true);
  assert.equal(sim.factions.player.economy.metal, beforeMetal - 120);

  // Cancel returns 75% (90 metal)
  const cancelled = sim.cancelBuilding('player', order1.buildingId!);
  assert.equal(cancelled, true);
  assert.equal(sim.factions.player.economy.metal, beforeMetal - 30);

  // Order again and assign 2nd worker -> builds to completion even if power efficiency is low
  const order2 = sim.orderBuilding('player', 'turret', 'base', true);
  assert.equal(order2.ok, true);
  const site = sim.buildings.find((b) => b.id === order2.buildingId)!;
  assert.equal(site.constructed, false);
  assert.equal(site.assignedWorkerIds.length, 2);

  stepSeconds(sim, 20);
  assert.equal(site.constructed, true, '2-worker turret should complete construction within 20s');
  console.log('PASS: Worker construction (frame, 2-worker x1.6, 75% cancel refund, completion)');
}

// 6. Crystals auto-harvesting & Radar Tower exact intel (Level 4)
{
  const sim = new GameSimulation({
    mode: 'campaign',
    levelConfig: getLevelConfig(4),
    seed: 40423,
    playerUseRuleAi: false,
    enemyUseRuleAi: false,
  });
  sim.factions.player.production.autoProduce = false;
  sim.setCrystalReserve('player', 100);
  stepSeconds(sim, 45);
  assert.ok(
    sim.factions.player.stats.crystalsHarvested > 0,
    'Workers should automatically harvest center crystals when below reserve',
  );

  // Build radar tower and verify exact enemy intel unlocks
  sim.factions.player.economy.metal = 300;
  sim.factions.player.economy.components = 100;
  sim.factions.player.economy.crystals = 60;
  const rOrder = sim.orderBuilding('player', 'radar_tower', 'base', true);
  assert.equal(rOrder.ok, true);
  stepSeconds(sim, 22);
  assert.equal(sim.factions.player.intel.radarActive, true, 'Radar tower should activate exact intel');
  assert.notEqual(sim.factions.player.intel.exactEnemyFactoryModel, null);
  console.log(
    `PASS: Crystals auto-harvest (${sim.factions.player.stats.crystalsHarvested}) & Radar exact intel`,
  );
}

console.log('ALL ENGINE TESTS PASSED!');
