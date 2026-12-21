import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../engine.js';
import { context, requestAgent, fixture } from '../agent.js';
import { Meter, order } from '../services.js';
import { stats } from '../design.js';

test('noisy Russian microphone orders stay engineering proposals until confirmed', async () => {
  for (const text of [
    'усиль переднюю броню и поставь обход юге пушку',
    'усиль переднюю броню и поставь автомат юге пушку',
    'усиль переднюю броню и поставь обход и пушку',
    'Поставь на танк дальнюю пушку и усиль лобовую броню',
  ]) {
    const m = new Match();
    const b = m.sides[0];
    const meter = new Meter();
    const old = structuredClone(b.design);
    const money = b.metal;
    const oldQueue = structuredClone(b.queue);
    const plan = b.plan;
    const action = await order(m, meter, text, null, 'ru');
    assert.deepEqual(action, { type: 'design', armor: 1, gun: 1 }, text);
    assert.equal(meter.rows[0].calls, 1);
    assert.equal(meter.rows[1].calls, 0);
    const quote = m.quote(0, action);
    assert.deepEqual(quote.model.d, { ...old, armor: 1, gun: 1 });
    assert.deepEqual(b.design, old);
    assert.deepEqual(b.queue, oldQueue);
    assert.equal(b.metal, money);
    assert(m.execute(0, action));
    assert.equal(b.plan, plan);
    assert.equal(b.metal, money - quote.cost[0]);
    assert.deepEqual(b.queue.slice(0, oldQueue.length), oldQueue);
    assert.equal(b.queue.length, oldQueue.length + quote.count);
    for (const item of b.queue.slice(oldQueue.length)) assert.deepEqual(item.d, quote.model.d);
  }
});

test('flank, ranged attacks and a switch back to machine guns still work', () => {
  for (const text of ['обход', 'обход с юга', 'обойди по флангу', 'обход тяжёлых танков с пушками']) {
    assert.deepEqual(fixture({ text }), { type: 'tactic', plan: 4 });
  }
  assert.deepEqual(fixture({ text: 'дальнобойная атака' }), { type: 'tactic', plan: 1 });
  assert.equal(fixture({ text: 'замени пушку на автомат' }).gun, 0);
  assert.equal(fixture({ text: 'замени автомат на пушку' }).gun, 1);
});
test('fixed replies and strict validation', async () => {
  const m = new Match(),
    ctx = context(m, 0, 'усиль переднюю броню и поставь дальнюю пушку');
  const a = await requestAgent(ctx);
  assert.deepEqual(a, { type: 'design', armor: 1, gun: 1 });
  for (let reply of [
    'null',
    '{"type":"design","damage":999}',
    '{"type":"design","gun":-1}',
    '{"type":"eval"}',
    '{"type":"tactic","plan":20}',
  ])
    await assert.rejects(requestAgent(ctx, async () => reply));
  assert.equal(fixture({ text: 'дальнобойная атака' }).plan, 1);
  assert.equal(fixture({ text: 'наступай' }).plan, 0);
});
test('old units and queued machines keep their design', () => {
  const m = new Match(),
    b = m.sides[0],
    old = structuredClone(b.army[0].d),
    money = b.metal;
  let a = { type: 'design', gun: 1, armor: 1, count: 2 };
  const q = m.quote(0, a);
  assert.equal(money, b.metal);
  assert(m.execute(0, a));
  assert.equal(b.metal, money - q.cost[0]);
  assert.deepEqual(old, b.army[0].d);
  assert.equal(b.queue[0].d.gun, 0);
  assert.equal(b.queue.at(-1).d.gun, 1);
  assert(!m.execute(0, { type: 'design', count: 12 }));
  assert.equal(b.metal, money - q.cost[0]);
});
test('compromise, spending limit and physical restrictions', () => {
  let m = new Match();
  let q = m.quote(0, { type: 'design', gun: 3, chassis: 0, cap: 25, drive: 1, armor: 2 });
  assert(q.model.reason);
  assert(!q.model.s.error);
  let before = stats(m.sides[0].design);
  assert(q.model.s.metal + q.model.s.comp <= (before.metal + before.comp) * 1.25);
});
test('service limit blocks new orders without changing tactics', async () => {
  const meter = new Meter(5, 1),
    m = new Match();
  let a = await order(m, meter, 'отступай');
  assert(m.execute(0, a));
  await assert.rejects(order(m, meter, 'наступай'));
  assert.equal(m.sides[0].plan, 3);
  assert.equal(meter.spent, 1);
  meter.charge(0, [...meter.ids][0], 0, 10);
  assert.equal(meter.spent, 1);
});
test('income, power, battle and deterministic outcome', () => {
  function run(auto) {
    const m = new Match(),
      b = m.sides[0];
    m.fast = true;
    if (auto) m.execute(0, { type: 'design', gun: 1, armor: 1, repeat: 1 });
    let money = b.metal;
    for (let i = 0; i < 6000 && m.winner === null; i++) {
      m.step();
      if (i === 120) assert(b.metal > money);
    }
    return [m.winner, m.time];
  }
  assert.equal(run(false)[0], 1);
  assert.equal(run(true)[0], 0);
  assert.deepEqual(run(true), run(true));
});
test('generated maps have clear six-cell corridors and navigable routes', () => {
  for (let l = 1; l < 12; l++) {
    const m = new Match(l),
      map = m.map;
    const connected = map.search(2212, -1, 3.01);
    for (let p of [...m.mines, m.sides[1].hq]) assert(connected[p.x + p.y * 100] >= 0);
    for (let i = 0; i < 50; i++) m.step();
    for (let u of m.units)
      assert(map.clearance[Math.floor(u.x) + 100 * Math.floor(u.y)] >= 1 + (u.d?.chassis === 2));
  }
});
test('forest blocks sight and direct fire, rocks only block movement', () => {
  const m = new Match(1),
    [b, e] = m.sides;
  m.map.tiles.fill(0);
  b.army = b.army.slice(0, 1);
  b.sites = [];
  b.workers = [];
  const u = b.army[0],
    t = e.army[0];
  Object.assign(u, { x: 40, y: 20 });
  Object.assign(t, { x: 48, y: 20 });
  m.map.tiles[2044] = 1;
  m.observe(b);
  assert(!m.shown(t));
  assert(m.shown(e.hq));
  m.map.tiles[2044] = 2;
  m.observe(b);
  assert(m.shown(t));
  m.map.tiles[2044] = 1;
  b.workers = [{ x: 49, y: 21, hp: 1 }];
  m.observe(b);
  assert(m.shown(t));
  assert(!m.map.clear(u, t));
  e.all = [t];
  m.battle(u, b, e);
  assert.equal(t.hp, t.max);
  u.d.gun = 4;
  u.s = stats(u.d);
  u.moving = false;
  m.battle(u, b, e);
  assert(t.hp < t.max);
});
test('difficulty and neutral spectator', () => {
  for (let l of [1, 2, 3, 4, 5, 6, 7, 8, 11]) {
    const m = new Match(l),
      e = m.sides[1];
    assert.equal(e.workers.length, 4);
    assert.equal(e.factories.length, l === 11 ? 2 : 1);
    assert.equal(e.hq.max, l >= 6 ? 1313 : 1050);
    if (l === 1) assert(e.army.every((u) => !u.d.chassis));
    const watch = new Match(l, true);
    assert.equal(watch.sides[1].mult, 1);
    assert.equal(watch.sides[1].army.length, 10);
  }
});
test('worker construction, two jobs, damage, cancellation and free recovery', () => {
  let m = new Match(),
    b = m.sides[0];
  m.think = () => {};
  b.metal = 1000;
  for (let u of m.units) if (u.s) u.hp = 0;
  const a = { type: 'build', building: 1, zone: 0, crew: 2 };
  assert(m.execute(0, a));
  assert(m.execute(0, a));
  assert(!m.execute(0, a));
  m.step();
  let u = b.builds[0];
  assert.equal(b.workers.filter((w) => w.job === u).length, 2);
  let before = b.metal;
  assert(m.cancel(b, b.builds[1]));
  assert.equal(b.metal, before + 97);
  for (let w of b.workers) {
    w.hp = 0;
  }
  m.step();
  assert.equal(b.workers.length, 0);
  for (let j = 0; j < 650; j++) m.step();
  assert.equal(u.build, null);
  assert.equal(b.capacity, 285);
});
test('buildings, radar intelligence, tier restrictions and crystal deliveries', () => {
  const m = new Match(6),
    b = m.sides[0];
  m.think = () => {};
  for (let u of m.units) if (u.s || u.kind === 'artillery') u.hp = 0;
  b.metal = 1000;
  b.gems = 0;
  assert(m.quote(0, { type: 'design', gun: 2 }).model.reason);
  assert(!m.execute(0, { type: 'build', building: 4, zone: 0 }));
  for (let i = 0; i < 1300; i++) m.step();
  assert(b.gems >= 40);
  assert(m.execute(0, { type: 'build', building: 6, zone: 0, crew: 2 }));
  for (let i = 0; i < 600; i++) m.step();
  assert(b.lab);
  assert(!m.quote(0, { type: 'design', gun: 2 }).model.reason);
  m.add(0, 'radar', 35, 35, 200);
  m.step();
  assert.equal(b.intel.army, m.sides[1].army.length);
});
test('fixture context, voice-style orders and refinements in three locales', async () => {
  const m = new Match();
  for (let text of [
    'усиль переднюю броню и поставь дальнюю пушку',
    'Add front armor and a long range cannon',
    'Aggiungi corazza frontale e cannone',
  ]) {
    const a = await requestAgent(context(m, 0, text));
    assert.deepEqual(a, { type: 'design', armor: 1, gun: 1 });
  }
  assert.equal(fixture({ text: 'держи дистанцию' }).plan, 1);
  assert.equal(fixture({ text: 'атакуй штаб' }).target, 2);
  const draft = fixture({ text: 'поставь дальнюю пушку' });
  assert.deepEqual(fixture({ text: 'добавь турбо', draft }), { type: 'design', gun: 1, drive: 1 });
  assert.equal(context(m, 0, 'attack', 'en').catalog.gun[1][0], 'Long cannon');
  assert.equal(context(m, 0, 'attacca', 'it').actions.tactic.plans[1], 'A distanza');
});
test('swamp travel, chassis clearance and a heavy detour', () => {
  const m = new Match(3),
    map = m.map;
  map.tiles.fill(0);
  for (let y = 10; y <= 40; y++) for (let x = 10; x < 40; x++) map.tiles[x + y * 100] = 3;
  map.measure();
  const start = { x: 22, y: 22 },
    end = { x: 24, y: 22 };
  for (let chassis of [0, 2]) {
    let u = { ...start, d: { chassis } };
    m.move(u, end, 10);
    assert(Math.abs(Math.hypot(u.x - start.x, u.y - start.y) - (chassis === 2 ? 0.2 : 0.25)) < 1e-6);
  }
  map.tiles.fill(0);
  for (let x = 19; x < 26; x++) {
    map.tiles[2100 + x] = 1;
    map.tiles[2300 + x] = 1;
  }
  map.measure();
  assert(map.clear(start, end, 1));
  assert(!map.clear(start, end, 2));
  const robot = { x: 15, y: 22, d: { chassis: 2 } };
  for (let i = 0; i < 140; i++) {
    m.tick++;
    if (m.move(robot, { x: 30, y: 22 }, 6, 0.25)) break;
  }
  assert(robot.x > 29);
});
test('repeat, construction effects and tier-two parts', () => {
  const m = new Match(6),
    b = m.sides[0];
  m.think = () => {};
  b.metal = 3000;
  b.comp = 2000;
  b.gems = 1000;
  b.queue = [];
  assert(m.execute(0, { type: 'design', repeat: 1, count: 4 }));
  b.queue = [];
  m.tick = 20;
  m.economy(b);
  assert.equal(b.queue.length, 4);
  assert(m.execute(0, { type: 'stop' }));
  m.add(0, 'power', 13, 45, 300);
  m.add(0, 'lab', 14, 45, 300);
  let u = m.add(0, 'dock', 32, 10, 100);
  let patient = b.army[0];
  Object.assign(patient, { hp: 10, x: u.x, y: u.y });
  m.step();
  assert(patient.hp > 10);
  assert(b.lab);
  assert.equal(m.quote(0, { type: 'design', count: 1, gun: 3 }).cost[2], 15);
});
test('counterplay on level 7 with artillery under a rules-based commander', () => {
  const m = new Match(7);
  m.fast = true;
  while (m.time < 220 && m.winner === null) {
    if (m.tick % 20 === 0 && m.sides[0].queue.length < 3)
      m.execute(0, { type: 'design', gun: 4, armor: 1, count: 1 });
    m.step();
  }
  assert.equal(m.winner, 0);
});
