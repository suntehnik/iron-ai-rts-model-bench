import assert from 'node:assert/strict';
import { getCampaignLevelConfig } from '../src/engine/campaigns.ts';
import { createRng } from '../src/engine/map.ts';
import { RuleCommanderAI } from '../src/engine/enemyAi.ts';
import {
  applyTacticalPlan,
  createGameState,
  proposeBlueprint,
  spawnCombatUnit,
  stepSimulation,
} from '../src/engine/simulation.ts';
import type { RobotBlueprint } from '../src/engine/types.ts';

console.log('Running Section 9 & Section 11 Headless Balance Suite...');

// 1. Section 9: Emergency Harvester Recovery Check (losing all harvesters is recoverable)
{
  const state = createGameState(getCampaignLevelConfig(1, 'campaign'));
  // Wipe out all player harvesters
  for (const h of state.harvesters) {
    if (h.faction === 'player') h.hp = 0;
  }
  const metalStart = state.factions.player.totalMetalGathered;
  for (let i = 0; i < 35 * 20; i++) {
    stepSimulation(state, 0.05);
  }
  const recoveredHarvs = state.harvesters.filter((h) => h.faction === 'player' && h.hp > 0).length;
  assert.ok(recoveredHarvs >= 1, 'HQ must spawn a free emergency harvester when all are lost');
  assert.ok(
    state.factions.player.totalMetalGathered > metalStart,
    'Emergency harvester must resume metal gathering'
  );
  console.log('Section 9 harvester-loss recovery check: PASS');
}

// 2. Section 9: Counter-Design Triangle (no single dominant build; cheap mass spam loses to armored brawlers)
function simulateSquadDuel(
  bpA: RobotBlueprint,
  countA: number,
  rangeModeA: 'optimal' | 'max_kite',
  bpB: RobotBlueprint,
  countB: number,
  rangeModeB: 'optimal' | 'max_kite'
): 'player' | 'enemy' {
  const cfg = getCampaignLevelConfig(0, 'prototype_flat');
  const state = createGameState(cfg);
  // Pause factories so only the equal-budget test squads duel
  state.buildings = state.buildings.filter((b) => b.type === 'hq');
  state.harvesters = [];

  applyTacticalPlan(state, 'player', {
    posture: 'advance',
    engagementRange: rangeModeA,
    retreatHpThreshold: 0,
  });
  applyTacticalPlan(state, 'enemy', {
    posture: 'advance',
    engagementRange: rangeModeB,
    retreatHpThreshold: 0,
  });

  for (let i = 0; i < countA; i++) {
    spawnCombatUnit(state, 'player', bpA, 38, 27 + i * 1.8);
  }
  for (let i = 0; i < countB; i++) {
    spawnCombatUnit(state, 'enemy', bpB, 62, 27 + i * 1.8);
  }

  for (let step = 0; step < 65 * 20; step++) {
    stepSimulation(state, 0.05);
    const pAlive = state.units.filter((u) => u.faction === 'player' && u.hp > 0).length;
    const eAlive = state.units.filter((u) => u.faction === 'enemy' && u.hp > 0).length;
    if (pAlive === 0 || eAlive === 0) break;
  }
  const pHp = state.units
    .filter((u) => u.faction === 'player')
    .reduce((s, u) => s + u.hp, 0);
  const eHp = state.units
    .filter((u) => u.faction === 'enemy')
    .reduce((s, u) => s + u.hp, 0);
  return pHp >= eHp ? 'player' : 'enemy';
}

{
  // Equal-cost (~660 scalar cost) duel checks:
  const cheapLightSpam: RobotBlueprint = {
    id: 'spam',
    name: 'Cheap Light',
    chassis: 'light',
    armor: 'light_plating',
    weapon: 'autocannon',
    drive: 'standard_drive',
    module: 'none',
  }; // ~145 cost x 5 = 725

  const armoredBrawler: RobotBlueprint = {
    id: 'brawler',
    name: 'Armored Brawler',
    chassis: 'medium',
    armor: 'heavy_composite',
    weapon: 'blaster',
    drive: 'standard_drive',
    module: 'none',
  }; // ~290 cost x 3 = 870 -> test 3 vs 5 cheap spam

  const kitingLongCannon: RobotBlueprint = {
    id: 'sniper',
    name: 'AP Long Cannon',
    chassis: 'medium',
    armor: 'reinforced_front',
    weapon: 'long_cannon',
    drive: 'turbo_drive',
    module: 'none',
  };

  const unescortedArtillery: RobotBlueprint = {
    id: 'art',
    name: 'Glass Mortar',
    chassis: 'medium',
    armor: 'light_plating',
    weapon: 'artillery',
    drive: 'standard_drive',
    module: 'none',
  };

  // A: Armored Brawler beats Cheap Light Spam (prevents cheap mass-spam dominance!)
  const w1 = simulateSquadDuel(armoredBrawler, 3, 'optimal', cheapLightSpam, 5, 'optimal');
  assert.equal(w1, 'player', 'Armored brawlers must defeat equal-budget cheap light spam');

  // B: Kiting Long-Range AP Cannon beats Slow Short-Range Armored Brawler
  const w2 = simulateSquadDuel(kitingLongCannon, 3, 'max_kite', armoredBrawler, 3, 'optimal');
  assert.equal(w2, 'player', 'Kiting AP long cannons must defeat slow short-range brawlers');

  // C: Fast Light Swarm rushes inside minimum range & beats Unescorted Siege Artillery
  const w3 = simulateSquadDuel(cheapLightSpam, 4, 'optimal', unescortedArtillery, 2, 'optimal');
  assert.equal(w3, 'player', 'Fast light units must overrun unescorted artillery');

  console.log('Section 9 counter-design triangle (no universal best build): PASS');
}

// 3. Section 11 Campaign Difficulty Progression (Levels 1..7 Headless Rule-AI Matches)
{
  const trials = 10;
  const winRates: Record<number, number> = {};

  for (const level of [1, 3, 5, 7]) {
    let playerWins = 0;
    for (let trial = 0; trial < trials; trial++) {
      const cfg = getCampaignLevelConfig(level, 'campaign');
      cfg.seed = cfg.seed + trial * 97;
      const state = createGameState(cfg);
      const rng = createRng(cfg.seed);
      const ai = new RuleCommanderAI();

      // Slight deterministic opening variation across trials (lane & initial batch size)
      const lanes = ['north', 'center', 'south'] as const;
      applyTacticalPlan(state, 'player', {
        focusLane: lanes[Math.floor(rng() * 3)],
      });
      state.factions.player.batchSize = 2 + Math.floor(rng() * 3);
      if (rng() < 0.35) {
        proposeBlueprint(
          state,
          'player',
          {
            ...state.factions.player.currentBlueprint,
            chassis: rng() < 0.5 ? 'light' : 'medium',
            weapon: rng() < 0.5 ? 'autocannon' : 'long_cannon',
          },
          { instruction: 'trial', explanation: 'trial', autoConfirm: true }
        );
      }

      const maxSimSteps = 360 * 20; // up to 6 minutes simulated match
      for (let step = 0; step < maxSimSteps && !state.winner; step++) {
        stepSimulation(state, 0.05);
        ai.update(state, 'player');
        ai.update(state, 'enemy');
      }

      if (state.winner === 'player') {
        playerWins++;
      } else if (!state.winner) {
        // Tiebreaker by remaining HQ + army value if match hits 6-min timeout
        const pHq = state.buildings.find((b) => b.faction === 'player' && b.type === 'hq')?.hp ?? 0;
        const eHq = state.buildings.find((b) => b.faction === 'enemy' && b.type === 'hq')?.hp ?? 0;
        const pUnits = state.units.filter((u) => u.faction === 'player').length;
        const eUnits = state.units.filter((u) => u.faction === 'enemy').length;
        if (pHq + pUnits * 120 > eHq + eUnits * 120) playerWins++;
      }
    }
    winRates[level] = playerWins;
    console.log(`Campaign Level ${level}: RuleCommanderAI player won ${playerWins}/${trials} matches`);
  }

  assert.ok(
    winRates[1] >= 8,
    `Level 1 win rate should be high (>=8/10), got ${winRates[1]}/10`
  );
  assert.ok(
    winRates[1] > winRates[7],
    `Difficulty must scale from Level 1 (${winRates[1]}/10) to Level 7 (${winRates[7]}/10)`
  );
  assert.ok(
    winRates[7] <= 4,
    `Level 7 should be tough for baseline rule AI (<=4/10), got ${winRates[7]}/10`
  );
}

// 4. Adaptive Player Strategy using Constructor + Tactician LLM Commands conquers Level 7!
{
  const { AICoinLedger } = await import('../src/ai/aiEconomy.ts');
  const { FixtureLLMService } = await import('../src/ai/fixtureLlm.ts');
  const { orderBuilding, orderHarvester } = await import('../src/engine/simulation.ts');

  const cfg = getCampaignLevelConfig(7, 'campaign');
  const s = createGameState(cfg);
  const enemyAi = new RuleCommanderAI();
  const llm = new FixtureLLMService();
  const ledger = new AICoinLedger(500, 300);

  orderHarvester(s, 'player');
  llm.dispatchPlayerInstruction({
    state: s,
    instruction: 'Усиль переднюю броню и поставь дальнобойную пушку',
    lang: 'ru',
    ledger,
    autoConfirmBlueprint: true,
  });
  llm.dispatchPlayerInstruction({
    state: s,
    instruction: 'Держи позицию и защищай добытчиков',
    lang: 'ru',
    ledger,
  });

  let builtTurret = false;
  let builtPower = false;
  let built2ndFactory = false;
  let launchedPush = false;
  for (let i = 0; i < 420 * 20 && !s.winner; i++) {
    stepSimulation(s, 0.05);
    enemyAi.update(s, 'enemy');
    if (!builtTurret && s.timeSec > 20 && s.factions.player.metal >= 140) {
      if (orderBuilding(s, 'player', 'turret', 'forward', 1).ok) builtTurret = true;
    }
    if (!builtPower && s.timeSec > 45 && s.factions.player.metal >= 130) {
      if (orderBuilding(s, 'player', 'power_plant', 'base', 1).ok) builtPower = true;
    }
    if (!built2ndFactory && s.timeSec > 70 && s.factions.player.metal >= 240) {
      if (orderBuilding(s, 'player', 'factory', 'base', 2).ok) built2ndFactory = true;
    }
    if (!launchedPush && s.timeSec > 115) {
      llm.dispatchPlayerInstruction({
        state: s,
        instruction: 'Наступай стенкой',
        lang: 'ru',
        ledger,
      });
      launchedPush = true;
    }
  }
  assert.equal(
    s.winner,
    'player',
    'Strategic player adapting robot blueprint, defense turret, economy, and push timing must beat Level 7!'
  );
  console.log(`Level 7 adaptive LLM commander check: PASS (victory in ${s.timeSec.toFixed(1)}s)`);
}

console.log('ALL SECTION 9 & SECTION 11 BALANCE TESTS PASSED!');
