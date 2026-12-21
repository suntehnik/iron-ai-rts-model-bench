import assert from 'node:assert/strict';
import { getFlatPrototypeConfig, getLevelConfig } from '../src/engine/campaign.ts';
import { GameSimulation } from '../src/engine/simulation.ts';

function runHeadlessMatch(level: number, seed: number, maxSimSeconds = 420): {
  winner: 'player' | 'enemy' | null;
  time: number;
  playerHqHp: number;
  enemyHqHp: number;
} {
  const levelConfig = level === 0 ? getFlatPrototypeConfig(seed) : getLevelConfig(level);
  const sim = new GameSimulation({
    mode: level === 0 ? 'skirmish_flat' : 'campaign',
    levelConfig,
    seed,
    playerUseRuleAi: true,
    enemyUseRuleAi: true,
    handicapDisabled: false,
  });

  const steps = Math.ceil(maxSimSeconds / 0.05);
  for (let i = 0; i < steps && !sim.winner; i++) {
    sim.step(0.05);
  }
  const pHq = sim.getHq('player');
  const eHq = sim.getHq('enemy');
  return {
    winner: sim.winner,
    time: Math.round(sim.time),
    playerHqHp: pHq ? Math.round(pHq.hp) : 0,
    enemyHqHp: eHq ? Math.round(eHq.hp) : 0,
  };
}

console.log('--- Running Headless Balance Verification (Flat Arena + Campaign Levels 1..7) ---');

const SEEDS = [101, 202, 303, 404, 505, 606, 707, 808];

// Flat arena check
let flatWins = 0;
let flatFinished = 0;
for (const seed of SEEDS.slice(0, 4)) {
  const res = runHeadlessMatch(0, seed, 450);
  if (res.winner) flatFinished++;
  if (res.winner === 'player') flatWins++;
}
console.log(`Flat Prototype (0.9x enemy income): player wins ${flatWins}/4, finished ${flatFinished}/4`);
assert.ok(flatFinished >= 3, 'Flat arena matches must resolve decisively');

const levelWinRates: Record<number, number> = {};
for (const lv of [1, 2, 3, 4, 5, 6, 7]) {
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let avgTime = 0;
  for (const seed of SEEDS) {
    const res = runHeadlessMatch(lv, seed, 460);
    avgTime += res.time;
    if (res.winner === 'player') wins++;
    else if (res.winner === 'enemy') losses++;
    else draws++;
  }
  const winRate = wins / SEEDS.length;
  levelWinRates[lv] = winRate;
  console.log(
    `Level ${lv}: wins=${wins}/${SEEDS.length} (${Math.round(winRate * 100)}%), losses=${losses}, timeouts=${draws}, avgTime=${Math.round(avgTime / SEEDS.length)}s`,
  );
}

// Section 11 target balance curve:
// Level 1 rule-AI player wins almost always (>= 75%), Level 7 is tough (<= 40%) and harder than Level 1!
assert.ok(
  levelWinRates[1] >= 0.75,
  `Level 1 should be very winnable for rule AI (got ${Math.round(levelWinRates[1] * 100)}%)`,
);
assert.ok(
  levelWinRates[7] <= 0.38,
  `Level 7 should be very challenging for rule AI (got ${Math.round(levelWinRates[7] * 100)}%)`,
);
assert.ok(
  levelWinRates[1] > levelWinRates[7],
  'Difficulty must clearly escalate from Level 1 to Level 7',
);

console.log('HEADLESS BALANCE VERIFICATION PASSED!');
