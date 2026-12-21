import assert from 'node:assert/strict';
import { AICoinLedger } from '../src/ai/aiEconomy.ts';
import { FixtureLLMService } from '../src/ai/fixtureLlm.ts';
import {
  createPrototypeConfig,
  getCampaignLevelConfig,
} from '../src/engine/campaigns.ts';
import {
  computeBlueprintStats,
  createDefaultBlueprint,
  validateBlueprint,
} from '../src/engine/catalog.ts';
import { RuleCommanderAI } from '../src/engine/enemyAi.ts';
import { hasLineOfSight, updateFogAndIntel } from '../src/engine/fog.ts';
import { computeClearanceGrid, MAP_WIDTH } from '../src/engine/map.ts';
import { findPathAStar } from '../src/engine/pathfinding.ts';
import {
  cancelScaffold,
  confirmPendingProposal,
  createGameState,
  getValidationContextForFaction,
  orderBuilding,
  setScaffoldBuilders,
  spawnCombatUnit,
  stepSimulation,
} from '../src/engine/simulation.ts';

console.log('Running Core Engine, Section 8 Prototype & Section 11 Expansion unit tests...');

// 1. Robot Physics & Constraints (Section 4)
{
  const baseBp = createDefaultBlueprint('player');
  const baseStats = computeBlueprintStats(baseBp);

  const upgradedBp = {
    ...baseBp,
    armor: 'reinforced_front' as const,
    weapon: 'long_cannon' as const,
  };
  const upStats = computeBlueprintStats(upgradedBp);

  assert.ok(upStats.totalMass > baseStats.totalMass, 'Heavier armor+cannon must increase mass');
  assert.ok(upStats.speed < baseStats.speed, 'Increased mass on same drive must lower speed');
  assert.ok(upStats.frontArmorPct > baseStats.frontArmorPct, 'Front armor must increase mitigation');
  assert.ok(upStats.range > baseStats.range, 'Long cannon must increase range');

  const validWithinQuarter = validateBlueprint(upgradedBp, {
    previousCost: baseStats.cost,
    maxCostRatio: 1.25,
  });
  assert.equal(validWithinQuarter.valid, true);

  const invalidLight = validateBlueprint({
    id: 'bad_light',
    name: 'Overstuffed Light',
    chassis: 'light',
    armor: 'heavy_composite',
    weapon: 'long_cannon',
    drive: 'turbo_drive',
    module: 'none',
  });
  assert.equal(invalidLight.valid, false);
  assert.ok(invalidLight.issues.some((i) => i.code === 'VOLUME_EXCEEDED'));

  const invalidPower = validateBlueprint({
    id: 'bad_pwr',
    name: 'Underpowered',
    chassis: 'heavy',
    armor: 'reactive_armor',
    weapon: 'railgun',
    drive: 'standard_drive',
    module: 'none',
  });
  assert.equal(invalidPower.valid, false);
  assert.ok(invalidPower.issues.some((i) => i.code === 'POWER_EXCEEDED'));

  const invalidStability = validateBlueprint({
    id: 'bad_stab',
    name: 'Unstable Light Mortar',
    chassis: 'light',
    armor: 'light_plating',
    weapon: 'artillery',
    drive: 'standard_drive',
    module: 'none',
  });
  assert.equal(invalidStability.valid, false);
  assert.ok(invalidStability.issues.some((i) => i.code === 'STABILITY_INVALID'));
}

// 2. Section 5 Fixed LLM Constructor, Compromise, Tactics & Section 10 AI Coin Metering
{
  const state = createGameState(createPrototypeConfig());
  const ledger = new AICoinLedger(100, 30);
  const llm = new FixtureLLMService();

  const existingUnit = spawnCombatUnit(
    state,
    'player',
    state.factions.player.currentBlueprint,
    20,
    44
  );
  assert.equal(existingUnit.blueprint.weapon, 'blaster');

  const res1 = llm.dispatchPlayerInstruction({
    state,
    instruction:
      'Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть',
    lang: 'ru',
    ledger,
  });
  assert.equal(res1.ok, true);
  assert.ok(res1.chargedCoins > 0);
  assert.ok(res1.context.estimatedTokens < 4096);
  assert.equal(state.factions.player.pendingProposal?.isCompromise, false);

  assert.equal(confirmPendingProposal(state, 'player'), true);
  assert.equal(state.factions.player.currentBlueprint.armor, 'reinforced_front');
  assert.equal(state.factions.player.currentBlueprint.weapon, 'long_cannon');
  assert.equal(existingUnit.blueprint.weapon, 'blaster');

  // Contradiction -> Compromise
  const resConflict = llm.dispatchPlayerInstruction({
    state,
    instruction: 'Поставь максимум тяжёлой брони, сделай машину быстрее и дешевле',
    lang: 'ru',
    ledger,
  });
  assert.equal(resConflict.ok, true);
  assert.equal(state.factions.player.pendingProposal?.isCompromise, true);

  // Cache hit -> 0 coins
  const snapBefore = ledger.getSnapshot();
  const resCached = llm.dispatchPlayerInstruction({
    state,
    instruction: 'Поставь максимум тяжёлой брони, сделай машину быстрее и дешевле',
    lang: 'ru',
    ledger,
  });
  assert.equal(resCached.cached, true);
  assert.equal(resCached.chargedCoins, 0);
  assert.equal(ledger.getSnapshot().matchSpent, snapBefore.matchSpent);

  // English & Italian voice/text instructions
  const resEn = llm.dispatchPlayerInstruction({
    state,
    instruction: 'Long-range attack, keep distance',
    lang: 'en',
    ledger,
  });
  assert.equal(resEn.agentRole, 'combat_tactician');
  assert.equal(state.factions.player.tacticalPlan.engagementRange, 'max_kite');

  const resIt = llm.dispatchPlayerInstruction({
    state,
    instruction: 'Tieni posizione e proteggi raccoglitori',
    lang: 'it',
    ledger,
  });
  assert.equal(resIt.agentRole, 'combat_tactician');
  assert.equal(state.factions.player.tacticalPlan.posture, 'hold');

  // Budget exhaustion fallback
  ledger.setMatchLimit(0.01);
  const resExhausted = llm.dispatchPlayerInstruction({
    state,
    instruction: 'Наступай стенкой',
    lang: 'ru',
    ledger,
  });
  assert.equal(resExhausted.ok, false);
  assert.equal(resExhausted.exhaustedFallback, true);
}

// 3. Section 11 Terrain, Clearance (Light fits narrow gap, Heavy takes wide detour) & Swamp Slowdown
{
  const state = createGameState(createPrototypeConfig());
  // Build a vertical rock wall at x=50 leaving a 2-cell narrow gap at y=30..31 (clearance=1)
  // and a wide 8-cell opening at y=10..17 (clearance>=2)
  for (let y = 0; y < 60; y++) {
    if (y === 30 || y === 31) continue; // 2-cell narrow gap -> clearance = 1
    if (y >= 10 && y <= 17) continue; // 8-cell wide gate -> clearance >= 2
    state.map.terrain[y * MAP_WIDTH + 50] = 'rock';
  }
  state.map.clearance = computeClearanceGrid(state.map.terrain);
  assert.equal(state.map.clearance[30 * MAP_WIDTH + 50], 1, '2-cell gap has clearance 1');
  assert.ok(state.map.clearance[13 * MAP_WIDTH + 50] >= 2, '8-cell gate has clearance >= 2');

  const lightPath = findPathAStar(state.map, 44, 30, 56, 30, 1, 0.5);
  const heavyPath = findPathAStar(state.map, 44, 30, 56, 30, 2, 0.4);

  const lightMinY = Math.min(...lightPath.map((p) => p.y));
  const heavyMinY = Math.min(...heavyPath.map((p) => p.y));
  assert.ok(lightMinY > 25, 'Light chassis goes straight through 2-cell gap at y=30');
  assert.ok(heavyMinY < 20, 'Heavy chassis cannot squeeze through 2-cell gap and detours via y=10..17');
}

// 4. Section 11 Fog of War, Forest LOS vs Rock LOS, Artillery Indirect Fire & Radar Tower
{
  const state = createGameState(getCampaignLevelConfig(4, 'campaign'));
  // Clear center strip to test exact LOS rules
  for (let y = 26; y <= 34; y++) {
    for (let x = 35; x <= 65; x++) {
      state.map.terrain[y * MAP_WIDTH + x] = 'open';
    }
  }
  // Place rock at (48, 30) -> must NOT block LOS
  state.map.terrain[30 * MAP_WIDTH + 48] = 'rock';
  assert.equal(hasLineOfSight(state.map, 42, 30, 54, 30), true, 'Rocks must not block LOS');

  // Place forest wall at x=50, y=26..34 -> MUST block LOS & direct fire
  for (let y = 26; y <= 34; y++) {
    state.map.terrain[y * MAP_WIDTH + 50] = 'forest';
  }
  assert.equal(hasLineOfSight(state.map, 42, 30, 56, 30), false, 'Forest must block LOS');

  // Clear initial units and place player Siege Artillery behind forest at (42, 30) and enemy at (56, 30)
  state.units = [];
  const artBp = {
    ...createDefaultBlueprint('player'),
    chassis: 'heavy' as const,
    weapon: 'artillery' as const,
    module: 'radar_module' as const,
  };
  const artUnit = spawnCombatUnit(state, 'player', artBp, 42, 30);
  artUnit.deployTimer = 0;
  assert.equal(
    artUnit.stats.visionRadius,
    Number((18 * 1.3).toFixed(1)),
    'Radar module must boost vision by 1.3x'
  );

  const enemyTarget = spawnCombatUnit(state, 'enemy', createDefaultBlueprint('enemy'), 56, 30);
  enemyTarget.isGarrison = true; // stay still at (56,30)
  updateFogAndIntel(state);

  // Without a spotter seeing behind the forest wall, artillery must NOT fire!
  stepSimulation(state, 0.05);
  assert.equal(
    state.projectiles.length,
    0,
    'Artillery must not fire at unspotted target behind forest'
  );

  // Now place an allied light scout on the flank with clear LOS to (56, 30)
  for (let x = 51; x <= 60; x++) {
    for (let y = 20; y <= 32; y++) {
      state.map.terrain[y * MAP_WIDTH + x] = 'open';
    }
  }
  spawnCombatUnit(
    state,
    'player',
    { ...createDefaultBlueprint('player'), chassis: 'light', weapon: 'autocannon' },
    56,
    20
  );
  updateFogAndIntel(state);
  artUnit.deployTimer = 0;
  artUnit.fireCooldown = 0;
  stepSimulation(state, 0.05);
  assert.ok(
    state.projectiles.some((p) => p.indirect && p.faction === 'player'),
    'Artillery must fire indirectly over forest once ally spots the target!'
  );
}

// 5. Section 11 Harvester Construction, 2 Builders x1.6, Brownout Immunity, Cancel 75% & Tier-2 Lab Gate
{
  const state = createGameState(getCampaignLevelConfig(6, 'campaign'));
  state.factions.player.metal = 900;
  state.factions.player.components = 400;
  state.factions.player.crystals = 150;

  // Before Lab is built on Level 6, Tier-2 Plasma is blocked
  const t2Before = validateBlueprint(
    {
      ...state.factions.player.currentBlueprint,
      weapon: 'plasma_cannon',
      drive: 'turbo_drive',
    },
    getValidationContextForFaction(state, 'player')
  );
  assert.equal(t2Before.valid, false);
  assert.ok(t2Before.issues.some((i) => i.code === 'TIER2_REQUIRES_LAB'));

  // Order 2 scaffolds (Turret with 1 builder, Repair Dock with 2 builders) + verify 3rd is rejected
  const b1 = orderBuilding(state, 'player', 'turret', 'base', 1);
  const b2 = orderBuilding(state, 'player', 'repair_dock', 'base', 2);
  const b3 = orderBuilding(state, 'player', 'laboratory', 'base', 1);
  assert.equal(b1.ok, true);
  assert.equal(b2.ok, true);
  assert.equal(b3.ok, false);
  assert.equal(b3.reason, 'MAX_TWO_SCAFFOLDS');

  // Test 75% refund on cancelling b1
  const metalBeforeCancel = state.factions.player.metal;
  assert.equal(cancelScaffold(state, 'player', b1.buildingId!), true);
  assert.equal(state.factions.player.metal - metalBeforeCancel, Math.round(120 * 0.75));

  // Verify 2 builders construct at 1.6x speed even during base power brownout
  const dock = state.buildings.find((b) => b.id === b2.buildingId)!;
  setScaffoldBuilders(state, 'player', dock.id, 2);
  // Teleport 2 player harvesters next to scaffold and induce severe power brownout
  const playerHarvs = state.harvesters.filter((h) => h.faction === 'player');
  playerHarvs[0].x = dock.x + 1;
  playerHarvs[0].y = dock.y;
  playerHarvs[1].x = dock.x - 1;
  playerHarvs[1].y = dock.y;
  // Remove power plant to force brownout
  const pp = state.buildings.find((b) => b.faction === 'player' && b.type === 'power_plant')!;
  pp.hp = 10;
  stepSimulation(state, 1.0); // 1.0s tick -> 2 builders = +1.6s buildProgress!
  assert.ok(
    Math.abs(dock.buildProgress - 1.6) < 0.15,
    `Expected ~1.6s build progress with 2 builders, got ${dock.buildProgress}`
  );
}

// 6. Section 8 Prototype Full Headless Match Victory Check
{
  const state = createGameState(createPrototypeConfig());
  const enemyAi = new RuleCommanderAI();
  const ledger = new AICoinLedger(500, 200);
  const llm = new FixtureLLMService();

  llm.dispatchPlayerInstruction({
    state,
    instruction: 'Усиль переднюю броню и поставь дальнобойную пушку',
    lang: 'ru',
    ledger,
    autoConfirmBlueprint: true,
  });
  llm.dispatchPlayerInstruction({
    state,
    instruction: 'Дальнобойная атака',
    lang: 'ru',
    ledger,
  });

  for (let i = 0; i < 420 * 20 && !state.winner; i++) {
    stepSimulation(state, 0.05);
    enemyAi.update(state, 'enemy');
  }

  assert.equal(state.winner, 'player');
  console.log(
    `Section 8 Prototype headless match PASS: Player won in ${state.timeSec.toFixed(1)}s`
  );
}

console.log('ALL CORE, SECTION 8 & SECTION 11 UNIT TESTS PASSED!');
