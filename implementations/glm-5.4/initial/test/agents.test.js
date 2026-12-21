import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, unitsOf, buildingsOf } from '../src/world.js';
import { applyActions, confirmProposal, describeState, allowedParts, allowedBuildings } from '../src/actions.js';
import { FixedProvider, LocalInterpreter, AIBudget, runAgent, parseActions, routeInstruction, buildRequest, estimateTokens } from '../src/agents.js';
import { BUILDINGS } from '../src/catalog.js';

const game = () => { const st = createGame({ levelIndex: 4, seed: 2 }); st.sides[1].isRuleAI = false; return st; };

test('structured actions are validated: unknown building and bad tactics are rejected', () => {
  const st = game();
  const r = applyActions(st, 0, [{ type: 'build', building: 'deathstar' }, { type: 'tactics', stance: 'sideways' }, { type: 'tactics', stance: 'defend', range: 'long' }]);
  assert.equal(r[0].error, 'UNKNOWN_BUILDING');
  assert.equal(r[1].error, 'INVALID_VALUE');
  assert.ok(r[2].ok);
  assert.equal(st.sides[0].tactics.stance, 'defend');
  assert.equal(st.sides[0].tactics.range, 'long');
});

test('design proposal needs confirmation before a batch is ordered', () => {
  const st = game();
  const tight = applyActions(st, 0, [{ type: 'design', changes: { armor: 'heavy', weapon: 'cannon' }, constraints: { maxCostDelta: 0.25 } }]);
  assert.equal(tight[0].error, 'INVALID_DESIGN', 'a hard cost limit cannot be met');
  const r = applyActions(st, 0, [{ type: 'design', changes: { armor: 'heavy', weapon: 'cannon' }, constraints: { maxCostDelta: 2.0 } }]);
  assert.ok(r[0].ok, JSON.stringify(r[0].errors));
  const p = st.sides[0].proposal;
  assert.ok(p && p.after.hp > p.before.hp);
  const r2 = applyActions(st, 0, [{ type: 'build_design', count: 2 }]);
  assert.equal(r2[0].error, 'NOT_CONFIRMED');
  assert.ok(confirmProposal(st, 0));
  const r3 = applyActions(st, 0, [{ type: 'build_design', count: 2 }]);
  assert.ok(r3[0].ok, r3[0].error);
  assert.ok(buildingsOf(st, 0, 'factory')[0].queue.length >= 1);
});

test('engine proposes a compromise instead of accepting an impossible request', () => {
  const st = game();
  const r = applyActions(st, 0, [{ type: 'design', changes: { weapon: 'railgun', chassis: 'light' } }]);
  const p = st.sides[0].proposal;
  assert.ok(p.notes.length > 0, 'compromise notes');
  assert.ok(p.design.chassis !== 'light' || p.errors.length > 0);
});

test('fixed provider: scripted JSON response drives the engine; usage and coins are recorded', async () => {
  const st = game();
  const provider = new FixedProvider([{ match: 'брон', text: '```json\n{"say":"Усиляю броню","actions":[{"type":"design","changes":{"armor":"heavy"}}]}\n```' }]);
  const budget = new AIBudget({ balance: 10, matchLimit: 5 });
  const res = await runAgent(st, 0, 'production', provider, budget, 'усиль броню', { lang: 'ru' });
  assert.ok(res.ok, res.error);
  assert.equal(res.say, 'Усиляю броню');
  assert.equal(st.sides[0].proposal.design.armor, 'heavy');
  assert.ok(budget.spent > 0 && budget.byService.llm.calls === 1 && budget.byService.llm.tokensIn > 0);
  assert.ok(res.latencyMs >= 0);
});

test('fixed provider: malformed JSON and provider errors are reported, never applied', async () => {
  const st = game();
  const bad = new FixedProvider([{ match: () => true, text: 'I think we should build tanks' }]);
  const res = await runAgent(st, 0, 'production', bad, new AIBudget(), 'x');
  assert.equal(res.error, 'BAD_JSON');
  const broken = new FixedProvider([]);
  const res2 = await runAgent(st, 0, 'production', broken, new AIBudget(), 'x');
  assert.equal(res2.error, 'PROVIDER_ERROR');
});

test('budget: requests stop at the match limit and the last plan keeps running', async () => {
  const st = game();
  const provider = new FixedProvider([{ match: () => true, text: '{"say":"","actions":[{"type":"hold"}]}' }]);
  const budget = new AIBudget({ balance: 1, matchLimit: 0.05 });
  let calls = 0;
  while (budget.canCall() && calls < 50) { await runAgent(st, 0, 'tactics', provider, budget, 'hold'); calls++; }
  assert.ok(calls < 50 && !budget.canCall());
  const res = await runAgent(st, 0, 'tactics', provider, budget, 'hold');
  assert.equal(res.error, 'BUDGET_EXHAUSTED');
  assert.ok(Math.abs(budget.spent - 0.05) < 1e-6);
  const snap = budget.snapshot();
  assert.equal(snap.remaining, 0);
  assert.ok(snap.byService.llm.coins > 0);
});

test('ASR/TTS usage is billed per second and shown per service', () => {
  const b = new AIBudget({ balance: 100, matchLimit: 10 });
  b.record({ service: 'asr', seconds: 2, latencyMs: 300 });
  b.record({ service: 'tts', seconds: 1.5, latencyMs: 120 });
  assert.ok(b.byService.asr.coins > 0 && b.byService.tts.coins > 0);
  assert.equal(b.byService.llm.calls, 0);
});

test('local interpreter maps ru/en/it instructions to actions', async () => {
  const li = new LocalInterpreter();
  const st = game();
  const run = async (role, text) => { const req = buildRequest(st, 0, role, text, 'ru'); req.role = role; return parseActions((await li.complete(req)).text); };
  let out = await run('production', 'усиль броню и поставь дальнобойную пушку, стоимостью не больше чем на 25%');
  assert.equal(out.actions[0].changes.armor, 'standard');
  assert.equal(out.actions[0].changes.weapon, 'cannon');
  assert.equal(out.actions[0].constraints.maxCostDelta, 0.25);
  out = await run('production', 'построй турель на севере');
  assert.deepEqual(out.actions[0], { type: 'build', building: 'turret', site: 'north' });
  out = await run('production', 'build 3 heavy armor robots');
  assert.equal(out.actions[0].changes.armor, 'heavy');
  assert.equal(out.actions[1].count, 3);
  out = await run('tactics', 'наступай');
  assert.equal(out.actions[0].stance, 'attack');
  out = await run('tactics', 'keep distance and target workers');
  assert.equal(out.actions[0].range, 'long');
  out = await run('tactics', 'защищай добытчиков');
  assert.equal(out.actions[0].stance, 'defend');
  out = await run('tactics', 'attacca i lavoratori');
  assert.equal(out.actions[0].stance, 'harass');
  assert.equal(routeInstruction('наступай'), 'tactics');
  assert.equal(routeInstruction('построй турель'), 'production');
});

test('agent context stays compact and only contains spotted information', () => {
  const st = game();
  const d = describeState(st, 0, 'en');
  const json = JSON.stringify(d);
  assert.ok(estimateTokens(buildRequest(st, 0, 'production', 'x')) < 4096, 'fits a 4096-token context');
  assert.equal(d.intel.enemySeenNow, 0);
  assert.equal(d.intel.exactArmy, null);
  assert.ok(allowedParts(st, 0).weapon.join(' ').includes('mg'));
  assert.ok(allowedParts(st, 0).weapon.join(' ').includes('railgun'), 'tier 2 available with crystals on level 4');
  const st1 = createGame({ levelIndex: 1, seed: 2 });
  assert.ok(!allowedParts(st1, 0).weapon.join(' ').includes('railgun'), 'tier 2 locked without crystals');
  const st6 = createGame({ levelIndex: 6, seed: 2 });
  assert.ok(!allowedParts(st6, 0).weapon.join(' ').includes('railgun'), 'tier 2 needs a laboratory from level 6');
  assert.ok(allowedBuildings(st, 0).join(' ').includes('turret'));
  assert.ok(!allowedBuildings(st, 0).join(' ').includes('outpost'), 'locked on level 4');
});
