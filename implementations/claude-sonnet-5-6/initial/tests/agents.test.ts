import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../src/agents/parse.ts';
import { FIXTURES } from '../src/agents/fixtures.ts';
import { httpProvider } from '../src/agents/providers.ts';
import { buildContext, systemPrompt } from '../src/agents/context.ts';
import { charge, estimateTokens, makeUsage, spent } from '../src/agents/usage.ts';
import { DICTS, LANGS } from '../src/i18n/index.ts';
import { createWorld, designRules, spawnUnit } from '../src/sim/world.ts';
import { updateVision } from '../src/sim/vision.ts';
import { computeStats } from '../src/sim/design.ts';
import { costValue } from '../src/sim/solver.ts';
import { agents, arena, run } from './helpers.ts';

const BRIEF = 'Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть';

test('offline interpreter understands orders in three languages', () => {
  for (const q of [
    'Усиль переднюю броню и поставь дальнобойную пушку',
    'Strengthen the front armour and fit a long-range gun',
    'Rinforza la corazza frontale e monta un cannone a lunga gittata',
  ]) assert.deepEqual(parse(q).goals, { armor: 'moreFront', weapon: 'long' }, q);
  assert.deepEqual(parse(BRIEF).goals, { armor: 'moreFront', weapon: 'long', speed: 'free', maxCostIncreasePct: 25 });
  assert.equal(parse('наступай').tactics.stance, 'advance');
  assert.deepEqual(parse('дальнобойная атака').tactics, { stance: 'advance', range: 'kite' });
  assert.equal(parse('атакуй добытчиков').tactics.focus, 'miners');
  assert.equal(parse('сделай шесть добытчиков').minersSet, 6);
  assert.deepEqual(parse('построй турель на севере').build, { building: 'turret', place: 'north', workers: 1 });
  assert.equal(parse('hold the line').tactics.stance, 'hold');
  assert.equal(parse('difendi la base').tactics.stance, 'defend');
  assert.equal(parse('да').control, 'confirm');
  assert.equal(parse('отмена').control, 'cancel');
  assert.deepEqual(parse('абракадабра').goals, {});
});

test('speech recogniser output is good enough to act on', () => {
  // what Vosk returns for /inputs/command-ru.wav with the game grammar
  const p = parse('переднюю броню поставь дальнобойные пушку', { voice: true });
  assert.deepEqual(p.goals, { armor: 'moreFront', weapon: 'long' });
  const bare = parse('усиль переднюю броню и поставь пушку', { voice: true });
  assert.equal(bare.goals.weapon, 'long');
  assert.equal(bare.guessedGun, true);
  assert.equal(parse('поставь пушку').goals.weapon, 'cannon');
});

test('design orders wait for confirmation, tactics apply at once', async () => {
  const w = arena();
  const { service } = agents(w);
  const out = await service.handle('Усиль переднюю броню и наступай стенкой');
  assert.ok(out.proposal);
  assert.ok(out.applied.some((a) => a.type === 'set_tactics'));
  assert.equal(w.sides[0].designs.A!.armor, 'none', 'nothing changes before confirmation');
  await service.handle('подтверждаю');
  assert.equal(w.sides[0].designs.A!.armor, 'front');
});

test('cancel drops the proposal', async () => {
  const w = arena();
  const { service, usage } = agents(w);
  await service.handle('поставь пушку');
  const calls = usage.meters.engineer.calls;
  await service.handle('отмена');
  assert.equal(service.pending, null);
  assert.equal(usage.meters.engineer.calls, calls, 'no model call for a cancellation');
  assert.equal(w.sides[0].designs.A!.weapon, 'mg');
});

test('contradictory wishes produce two concrete compromises (offline)', async () => {
  const w = arena();
  const { service } = agents(w);
  const out = await service.handle(BRIEF);
  assert.equal(out.proposal!.choices.length, 2);
  await service.handle('вариант 1');
  assert.equal(w.sides[0].designs.A!.armor, 'front');
  assert.equal(w.sides[0].designs.A!.weapon, 'mg');
});

test('fixed replies: brief example, confirmation by choice', async () => {
  const w = arena();
  const { service } = agents(w, 'fixtures');
  const out = await service.handle(BRIEF);
  assert.equal(out.proposal!.choices.length, 2);
  service.confirm(1);
  assert.deepEqual([w.sides[0].designs.A!.chassis, w.sides[0].designs.A!.weapon], ['medium', 'long']);
});

test('invented parts, fields and bonuses from a model are refused', async () => {
  const w = arena();
  const { service } = agents(w, 'fixtures');
  const before = JSON.stringify(w.sides[0].designs);
  const out = await service.handle('Дай моим роботам неуязвимость');
  assert.equal(out.proposal, null);
  const text = out.messages.map((m) => m.text).join('\n');
  assert.match(text, /unknown armor invincible/);
  assert.match(text, /unknown field hp/);
  assert.match(text, /unknown action type grant_bonus/);
  assert.doesNotMatch(text, /неуязвимы/, 'the false claim is not shown');
  assert.equal(JSON.stringify(w.sides[0].designs), before);
});

test('a physically impossible design from a model is rejected by the engine', async () => {
  const w = arena();
  const { service } = agents(w, 'fixtures');
  const out = await service.handle('Поставь дальнобойную пушку на лёгкое шасси');
  assert.equal(out.proposal, null);
  assert.match(out.messages.at(-1)!.text, /шасси не выдержит/);
});

test('a broken reply changes nothing', async () => {
  const w = arena();
  const { service } = agents(w, 'fixtures');
  const out = await service.handle('Сломайся');
  assert.equal(out.proposal, null);
  assert.match(out.messages.at(-1)!.text, /не прошёл проверку/);
});

test('the engine enforces the price limit even if the model ignores it', async () => {
  const w = arena();
  const cheat = {
    id: 'fixtures' as const,
    async complete() {
      return { text: JSON.stringify({ reply: 'ok', actions: [{ type: 'set_design', slot: 'A', design: { chassis: 'heavy', armor: 'heavy', weapon: 'long' } }], max_cost_increase_pct: 900 }), inputTokens: 1, outputTokens: 1 };
    },
  };
  const { service } = agents(w, cheat);
  const out = await service.handle(BRIEF);
  const start = costValue(computeStats(w.sides[0].designs.A!));
  for (const c of out.proposal?.choices ?? []) {
    const within = costValue(computeStats(c.design!)) <= start * 1.25 + 0.5;
    assert.ok(within || c.label.includes('лимита'), 'an over-budget choice must say so');
  }
  assert.ok(!out.proposal?.choices.some((c) => c.design!.chassis === 'heavy'));
});

test('an engineer cannot command and a commander cannot spend', async () => {
  const w = arena();
  const rogue = { id: 'fixtures' as const, async complete() { return { text: JSON.stringify({ actions: [{ type: 'set_miners', count: 12 }] }), inputTokens: 1, outputTokens: 1 }; } };
  const { service } = agents(w, rogue);
  const out = await service.handle('наступай');
  assert.equal(w.sides[0].minerTarget, 4);
  assert.equal(out.proposal, null);
});

test('limit reached: no new requests, the last plan goes on', async () => {
  const w = arena();
  const { service, usage } = agents(w);
  await service.handle('наступай клином');
  usage.limit = spent(usage);
  const calls = usage.meters.commander.calls;
  const out = await service.handle('отступай');
  assert.match(out.messages.at(-1)!.text, /Лимит/);
  assert.equal(usage.meters.commander.calls, calls);
  assert.equal(w.sides[0].tactics.formation, 'wedge');
  assert.equal(w.sides[0].tactics.stance, 'advance');
});

test('the same request is never charged twice', () => {
  const u = makeUsage();
  assert.ok(charge(u, 'engineer', 'x', { inputTokens: 1000, outputTokens: 100 }) > 0);
  assert.equal(charge(u, 'engineer', 'x', { inputTokens: 1000, outputTokens: 100 }), 0);
  assert.equal(u.meters.engineer.calls, 1);
});

test('HTTP provider: a technical retry reuses the request id', async () => {
  const bodies: string[] = [];
  const fetchImpl = (async (_url: unknown, init: RequestInit) => {
    bodies.push(String(init.body));
    if (bodies.length === 1) throw new Error('connection reset');
    return new Response(JSON.stringify({ text: FIXTURES[2].reply, inputTokens: 321, outputTokens: 45 }));
  }) as typeof fetch;
  const w = arena();
  const { service, usage } = agents(w, httpProvider({ fetchImpl }));
  await service.handle('наступай');
  assert.equal(bodies.length, 2);
  assert.equal(JSON.parse(bodies[0]).id, JSON.parse(bodies[1]).id);
  assert.equal(usage.meters.commander.inputTokens, 321);
  assert.equal(usage.meters.commander.calls, 1);
});

test('HTTP provider: a dead service leaves the plan in place and costs nothing', async () => {
  const fetchImpl = (async () => new Response(JSON.stringify({ error: 'LLM is not configured' }), { status: 503 })) as typeof fetch;
  const w = arena();
  const { service, usage } = agents(w, httpProvider({ fetchImpl }));
  const out = await service.handle('отступай');
  assert.match(out.messages.at(-1)!.text, /недоступен.*not configured/);
  assert.equal(spent(usage), 0);
});

test('agent context is short and does not leak what fog hides', () => {
  const w = createWorld({ levelId: 4, seed: 2 });
  spawnUnit(w, 1, 'A', { chassis: 'heavy', armor: 'heavy', weapon: 'long', drive: 'standard', modules: [] }, 92, 30);
  updateVision(w);
  for (const lang of LANGS) {
    for (const role of ['engineer', 'commander'] as const) {
      const text = systemPrompt(role, lang) + buildContext(w, 0, role, lang);
      assert.ok(estimateTokens(text) < 2600, `${role}/${lang}: ${estimateTokens(text)} tokens`);
    }
    assert.match(buildContext(w, 0, 'commander', lang), /enemy seen: nothing yet/);
  }
  // once our machine gets close the enemy shows up in the summary
  spawnUnit(w, 0, 'A', { chassis: 'light', armor: 'none', weapon: 'mg', drive: 'standard', modules: [] }, 80, 30);
  updateVision(w);
  assert.match(buildContext(w, 0, 'commander', 'ru'), /heavy\/heavy\/long/);
});

test('autonomous calls are rate limited and never spend resources', async () => {
  const w = run(arena(), 5);
  const { service } = agents(w);
  service.autonomy = true;
  w.notices.push({ t: w.time, side: 0, code: 'baseAttacked' });
  const out = await service.observe();
  assert.ok(out);
  assert.equal(out.proposal, null);
  assert.equal(w.sides[0].tactics.stance, 'defend');
  w.notices.push({ t: w.time, side: 0, code: 'baseAttacked' });
  assert.equal(await service.observe(), null, 'not again within 30 seconds');
});

test('every interface string exists in ru, en and it with the same placeholders', () => {
  const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  for (const lang of LANGS) {
    assert.deepEqual(Object.keys(DICTS[lang]).sort(), Object.keys(DICTS.ru).sort());
    for (const [key, value] of Object.entries(DICTS[lang])) {
      assert.ok(value.trim(), `${lang}:${key}`);
      assert.equal(holes(value), holes(DICTS.ru[key as keyof typeof DICTS.ru]), `${lang}:${key}`);
    }
  }
});

test('a follow-up refines the proposal instead of starting over', async () => {
  const w = arena();
  Object.assign(w.sides[0], { metal: 2000, comp: 500 });
  const { service } = agents(w);
  const first = await service.handle('Поставь дальнобойную пушку и лобовую броню');
  const proposed = first.proposal!.choices[0].design!;
  assert.equal(proposed.weapon, 'long');
  const second = await service.handle('Дешевле');
  assert.ok(second.proposal, second.messages.map((m) => m.text).join(' '));
  const rules = designRules(w, 0);
  for (const c of second.proposal!.choices)
    assert.ok(costValue(computeStats(c.design!, rules)) < costValue(computeStats(proposed, rules)), 'every offer is cheaper');
  assert.equal(w.sides[0].designs.A!.weapon, 'mg', 'still nothing applied');
});

test('a brand new order does not inherit the wishes of the previous proposal', async () => {
  const w = arena();
  Object.assign(w.sides[0], { metal: 2000, comp: 500 });
  const { service } = agents(w);
  await service.handle('Поставь дальнобойную пушку');
  const next = await service.handle('Поставь миномёт');
  assert.equal(next.proposal!.choices[0].design!.weapon, 'mortar');
});
