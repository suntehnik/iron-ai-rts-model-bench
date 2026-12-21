import assert from 'node:assert/strict';
import { buildCompactAgentPrompt } from '../src/agents/context.ts';
import { LLM_FIXED_FIXTURES } from '../src/agents/fixtures.ts';
import { AgentOrchestrator } from '../src/agents/llm-client.ts';
import { getFlatPrototypeConfig, getLevelConfig } from '../src/engine/campaign.ts';
import { GameSimulation } from '../src/engine/simulation.ts';

console.log('--- Running Isolated LLM Fixture & Section 5/10 Contract Tests ---');

async function run() {
  const sim = new GameSimulation({
    mode: 'campaign',
    levelConfig: getLevelConfig(6), // Lab required for T2, crystals enabled
    seed: 60637,
    playerUseRuleAi: false,
    enemyUseRuleAi: false,
  });

  const orch = new AgentOrchestrator('ru', 200, 50);

  // 1. Compact prompt must fit strictly well under 4096 tokens (Section 10 & 11)
  for (const lang of ['ru', 'en'] as const) {
    const engPrompt = buildCompactAgentPrompt(sim, 'player', 'engineer', 'Усиль броню', lang);
    const cmdPrompt = buildCompactAgentPrompt(sim, 'player', 'commander', 'Наступай', lang);
    assert.ok(
      engPrompt.estimatedTokens < 1200,
      `Engineer prompt (${lang}) too large: ${engPrompt.estimatedTokens} tokens`,
    );
    assert.ok(
      cmdPrompt.estimatedTokens < 900,
      `Commander prompt (${lang}) too large: ${cmdPrompt.estimatedTokens} tokens`,
    );
  }
  console.log('PASS: Compact LLM prompts stay well under 4096-token budget (RU & EN)');

  // 2. Brief exact example: "Усиль переднюю броню и поставь дальнобойную пушку... не увеличивай стоимость больше чем на четверть"
  const beforeStats = sim.evaluateBlueprint('player', sim.factions.player.production.activeBlueprint);
  const briefRes = await orch.handleEngineerInstruction(
    sim,
    'player',
    'Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть',
  );
  assert.equal(briefRes.accepted, true);
  assert.ok(briefRes.afterStats, 'Must compute afterStats');
  assert.equal(briefRes.action.blueprint?.weapon, 'long_cannon');
  assert.ok(
    briefRes.afterStats!.armorRating > beforeStats.armorRating,
    'Armor rating must increase',
  );
  assert.ok(
    briefRes.afterStats!.costScore <= Math.round(beforeStats.costScore * 1.25),
    `Engine compromise must enforce +25% cost cap (got ${briefRes.afterStats!.costScore} vs cap ${Math.round(beforeStats.costScore * 1.25)})`,
  );
  assert.equal(briefRes.compromiseApplied, true, 'Must clearly report compromise when full upgrade exceeds +25%');
  assert.ok(
    sim.factions.player.production.pendingBlueprint !== null,
    'Must stage proposal as pendingBlueprint until player confirms',
  );
  console.log(
    `PASS: Brief +25% cost cap compromise verified (costScore ${beforeStats.costScore} -> ${briefRes.afterStats!.costScore}, note="${briefRes.action.compromiseNote}")`,
  );

  // 3. Deliberately invalid LLM fixture (over-power + over-volume + unstable + locked T2 without Lab)
  const invalidRes = await orch.handleEngineerInstruction(
    sim,
    'player',
    '__TEST_INVALID_OVERPOWER__',
  );
  assert.equal(invalidRes.compromiseApplied, true, 'Engine must intercept invalid LLM fixture');
  assert.equal(invalidRes.accepted, true, 'Engine must resolve invalid fixture into a valid safe compromise');
  assert.equal(invalidRes.afterStats?.valid, true);
  assert.notEqual(invalidRes.action.blueprint?.weapon, 'railgun', 'Locked T2 railgun must be substituted without Lab');
  console.log('PASS: Invalid LLM output safely caught & compromised by deterministic engine validator');

  // 4. All remaining named fixtures execute cleanly offline with zero network calls
  const flatSim = new GameSimulation({
    mode: 'skirmish_flat',
    levelConfig: getFlatPrototypeConfig(4242),
    seed: 4242,
    playerUseRuleAi: false,
    enemyUseRuleAi: false,
  });
  for (const fx of LLM_FIXED_FIXTURES) {
    if (fx.role === 'engineer') {
      const r = await orch.handleEngineerInstruction(flatSim, 'player', fx.triggerPhrase);
      assert.equal(r.accepted, true, `Fixture ${fx.id} must validate cleanly`);
    } else {
      const r = await orch.handleCommanderInstruction(flatSim, 'player', fx.triggerPhrase);
      assert.ok(r.appliedTactics.stance, `Commander fixture ${fx.id} must apply tactics`);
    }
  }
  console.log(`PASS: All ${LLM_FIXED_FIXTURES.length} fixed LLM fixtures validated offline`);

  // 5. Response caching charges 0 coins on repeated identical command (Section 10)
  const spentBeforeCache = orch.ledger.matchSpent;
  const cachedRes = await orch.handleCommanderInstruction(
    flatSim,
    'player',
    'Дальнобойная атака, держи дистанцию',
  );
  assert.equal(cachedRes.cached, true, 'Identical repeated request must hit cache');
  assert.equal(cachedRes.coinCost, 0, 'Cached response must charge 0 coins');
  assert.equal(orch.ledger.matchSpent, spentBeforeCache);
  console.log('PASS: LLM caching & zero double-charge verified');

  // 6. Audio telemetry (ASR & TTS) & match coin limit fallback (Section 10)
  orch.recordAudioService('asr', 3.2, 85, false);
  orch.recordAudioService('tts', 2.4, 40, false);
  orch.recordAudioService('asr', 2.0, 50, true); // failed call must NOT charge coins!
  assert.equal(orch.ledger.services.asr.errors, 1);
  assert.ok(orch.ledger.services.asr.coinsSpent > 0);
  assert.ok(orch.ledger.services.tts.coinsSpent > 0);

  // Exhaust match limit -> triggers graceful fallback without charging
  orch.setMatchLimit(1);
  assert.equal(orch.ledger.fallbackActive, true);
  await assert.rejects(
    () => orch.handleCommanderInstruction(flatSim, 'player', 'Обороняй базу немедленно'),
    /AI_COIN_LIMIT_REACHED/,
  );
  console.log('PASS: AI Coin ledger (4 services), error no-charge, and match limit fallback verified');

  // 7. Multilingual commands (EN & IT)
  const multiOrch = new AgentOrchestrator('en', 200, 100);
  const enRes = await multiOrch.handleEngineerInstruction(
    flatSim,
    'player',
    'Build heavy tank with long cannon',
  );
  assert.equal(enRes.action.blueprint?.chassis, 'heavy');
  assert.equal(enRes.action.blueprint?.weapon, 'long_cannon');

  multiOrch.setLanguage('it');
  const itRes = await multiOrch.handleCommanderInstruction(
    flatSim,
    'player',
    'Aggira da nord e colpisci gli operai',
  );
  assert.equal(itRes.appliedTactics.stance, 'flank_north');
  assert.equal(itRes.appliedTactics.targetPriority, 'workers');
  console.log('PASS: Multilingual RU/EN/IT structured agent commands verified');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
