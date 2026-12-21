import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/engine.js';
import { runCampaignScenario } from './campaign-scenario.mjs';
import { INITIAL_DESIGN, calculate } from '../public/design.js';
import { interpret, agentContext } from '../public/agent.js';

test('validated engineering affects later units and preserves existing equipment', async () => {
  const game = new Game();
  const first = game.units[0];
  const before = calculate(game.economy[0].design);
  const proposal = await interpret(
    game,
    'Усиль переднюю броню и поставь дальнобойную пушку',
  );
  assert.deepEqual(proposal.action.parts, { armor: 'front', weapon: 'cannon' });
  assert.equal(first.design.weapon, 'pulse');
  assert.equal(game.economy[0].design.weapon, 'pulse');
  assert.equal(game.execute(proposal.action).ok, true);
  const after = calculate(game.economy[0].design);
  assert.ok(after.hp > before.hp && after.range > before.range);
  assert.ok(
    after.speed < before.speed &&
      after.metal > before.metal &&
      after.seconds > before.seconds,
  );
  const startMetal = game.economy[0].metal;
  assert.equal(game.execute({ type: 'produce', count: 3 }).ok, true);
  assert.equal(game.economy[0].metal, startMetal - 3 * after.metal);
  game.execute({ type: 'design', parts: { weapon: 'pulse' } });
  for (let tick = 0; tick < 72; tick++) game.step();
  assert.ok(
    game.units.some(
      (unit) =>
        unit.team === 0 && unit.design.weapon === 'cannon' && unit.id > 24,
    ),
  );
  assert.equal(first.design.weapon, 'pulse');
});

test('a noisy equipment transcript upgrades the blueprint and preserves tactics and queued loadouts', async () => {
  const game = new Game();
  const side = game.economy[0];
  assert.equal(
    game.execute({ type: 'design', parts: { weapon: 'cannon' } }).ok,
    true,
  );
  assert.equal(game.execute({ type: 'produce', count: 3 }).ok, true);
  assert.equal(game.execute({ type: 'tactic', plan: 'range' }).ok, true);

  const response = await interpret(
    game,
    'усиль переднюю броню и поставь обходи пушку',
  );
  assert.deepEqual(response, {
    action: { type: 'design', parts: { armor: 'front', weapon: 'cannon' } },
  });
  const before = calculate(side.design);
  const preview = calculate({ ...side.design, ...response.action.parts });
  assert.equal(before.hp, 112);
  assert.equal(preview.hp, 150);
  assert.equal(preview.hp - before.hp, 38);
  assert.equal(game.execute(response.action).ok, true);
  assert.equal(side.plan.id, 'range');
  assert.equal(game.execute({ type: 'produce', count: 3 }).ok, true);
  assert.deepEqual(
    side.queue.map(({ design, stats }) => [
      design.armor,
      design.weapon,
      stats.hp,
    ]),
    [
      ['light', 'cannon', 112],
      ['front', 'cannon', 150],
    ],
  );
});

test('rejects invalid provider output and arbitrary action fields', async () => {
  const game = new Game();
  assert.equal(
    game.validate({ type: 'design', parts: { weapon: 'toString' } }),
    'unknownPart',
  );
  assert.equal(
    game.validate({ type: 'design', parts: { speed: 500 } }),
    'unknownPart',
  );
  assert.equal(game.validate({ type: 'produce', count: 99 }), 'badAction');
  assert.equal(
    game.validate({ type: 'tactic', plan: 'teleport' }),
    'badAction',
  );
  assert.equal(
    game.validate({ type: 'tactic', plan: 'advance', damage: 9999 }),
    'badAction',
  );
  assert.equal(
    game.validate({ type: 'design', parts: { weapon: 'rail' } }),
    'power',
  );
  const response = await interpret(game, 'anything', {
    provider: async () => ({ type: 'gift', metal: 999 }),
  });
  assert.equal(response.issue, 'badAction');
  const bounded = await interpret(
    game,
    'Усиль броню и поставь пушку, не увеличивай стоимость больше чем на четверть',
  );
  assert.equal(bounded.compromise, 'budget');
  assert.equal(game.validate(bounded.action), null);
  assert.deepEqual(game.economy[0].design, INITIAL_DESIGN);
  assert.equal(agentContext(game).radar, null);
});

test('text tactics change movement using the same clock, without a network call', async () => {
  const game = new Game();
  const plan = await interpret(game, 'Отступай');
  assert.equal(game.execute(plan.action).ok, true);
  const starting = game.units[0].x;
  for (let i = 0; i < 10; i++) game.step();
  assert.ok(game.units[0].x < starting);
  assert.equal(game.economy[0].plan.id, 'retreat');
  const ranged = await interpret(game, 'Дальнобойная атака');
  assert.equal(ranged.action.plan, 'range');
  for (const instruction of ['Обходи', 'Обходи с фланга']) {
    assert.deepEqual(await interpret(game, instruction), {
      action: { type: 'tactic', plan: 'flank' },
    });
  }
  assert.deepEqual(
    await interpret(game, 'Держи дистанцию от танков с бронёй'),
    {
      action: { type: 'tactic', plan: 'range' },
    },
  );
});

test('harvesting, power and queue cancellation operate through the engine', () => {
  const game = new Game();
  game.execute({ type: 'tactic', plan: 'hold' });
  for (let tick = 0; tick < 160; tick++) game.step();
  assert.ok(game.economy[0].mined > 0);
  assert.ok(game.economy[0].metal > 390);
  assert.ok(game.economy[0].parts > 128);
  const account = game.economy[0];
  const cost = game.batchCost(0, 3).metal;
  const before = account.metal;
  assert.ok(game.execute({ type: 'produce', count: 3 }).ok);
  assert.equal(account.metal, before - cost);
  assert.ok(game.execute({ type: 'cancelBatch', id: account.queue[0].id }).ok);
  assert.equal(account.metal, before - cost + Math.trunc(cost * 0.75));
  assert.ok(game.execute({ type: 'produce', count: 3 }).ok);
  game.active(0, 'generator')[0].hp = 0;
  for (let tick = 0; tick < 60; tick++) game.step();
  assert.equal(account.queue[0].remaining, 3);
  assert.equal(account.capacity, 20);
});

function trial() {
  const game = new Game();
  game.execute({ type: 'design', parts: { armor: 'front', weapon: 'cannon' } });
  for (let tick = 0; tick < 2500 && !game.result; tick++) {
    if (tick % 120 === 2) game.execute({ type: 'produce', count: 3 });
    game.step();
  }
  return {
    outcome: game.result,
    time: game.time,
    hq: game.hq(0).hp,
    casualties: game.economy[0].lost,
  };
}

test('repeated matches are deterministic and a reinforced deployment can win', () => {
  const outcome = trial();
  assert.equal(outcome.outcome, 'victory');
  assert.ok(outcome.hq > 0);
  assert.deepEqual(trial(), outcome);
});

test('an unattended match can end in defeat', () => {
  const game = new Game();
  for (let tick = 0; tick < 3500 && !game.result; tick++) game.step();
  assert.equal(game.result, 'defeat');
});

test('campaign terrain is seeded, stays connected and changes movement and fire', async () => {
  const {
    campaignMap,
    route,
    lineVisible,
    wideConnections,
    FOREST,
    ROCK,
    SWAMP,
    tileAt,
  } = await import('../public/map.js');
  const map = campaignMap(3, 123);
  assert.deepEqual(map.tiles, campaignMap(3, 123).tiles);
  assert.ok(map.tiles.includes(SWAMP));
  assert.ok(campaignMap(5).tiles.includes(ROCK));
  assert.notDeepEqual(campaignMap(8, 41).tiles, campaignMap(8, 42).tiles);
  for (let level = 1; level <= 12; level++) {
    for (const seed of [22, 41, 123, 820])
      assert.equal(wideConnections(campaignMap(level, seed)), true);
  }
  const fixture = campaignMap(1);
  fixture.tiles.fill(0);
  fixture.clearance.fill(100);
  const from = { x: 10.5, y: 10.5 };
  const to = { x: 15.5, y: 10.5 };
  fixture.tiles[1012] = FOREST;
  fixture.clearance[1012] = 0;
  assert.equal(lineVisible(fixture, from, to), false);
  assert.ok(route(fixture, from, to).length > 1);
  assert.ok(
    route(fixture, from, to).every(
      (point) => tileAt(fixture, point.x, point.y) !== FOREST,
    ),
  );
  fixture.tiles[1012] = ROCK;
  assert.equal(lineVisible(fixture, from, to), true);
  assert.ok(route(fixture, from, to).length > 1);
  fixture.tiles[1012] = SWAMP;
  const game = new Game({ level: 1, map: fixture });
  const slow = { x: 12.5, y: 10.5, design: { chassis: 'heavy' } };
  const dry = { x: 15.5, y: 10.5, design: { chassis: 'heavy' } };
  game.move(slow, { x: 13.5, y: 10.5 }, 5);
  game.move(dry, { x: 16.5, y: 10.5 }, 5);
  assert.ok(Math.hypot(slow.x - 12.5, slow.y - 10.5) <= 0.21);
  assert.ok(dry.x - 15.5 > 0.4);
});

test('workers build, pause under fire, return to mining, and cancel frames at 75 percent', () => {
  const game = new Game({ level: 3 });
  game.execute({ type: 'tactic', plan: 'hold' });
  game.execute({ type: 'tactic', plan: 'retreat' }, 1);
  assert.equal(
    game.execute({ type: 'build', building: 'turret', workers: 2 }).ok,
    true,
  );
  const frame = game.buildings.find((building) => building.construction);
  while (game.time < 14 && frame.construction.progress < 1) game.step();
  assert.ok(frame.construction.progress > 0);
  const builders = game.workers.filter((worker) => worker.building === frame);
  assert.equal(builders.length, 2);
  for (const worker of game.workers.filter((worker) => worker.team === 0))
    worker.danger = game.time + 5;
  const savedProgress = frame.construction.progress;
  game.step();
  assert.equal(frame.construction.progress, savedProgress);
  assert.equal(
    game.workers.filter((worker) => worker.building === frame).length,
    0,
  );
  for (let tick = 0; tick < 230 && frame.construction; tick++) game.step();
  assert.ok(!frame.construction);
  assert.equal(game.active(0, 'turret').length, 1);
  for (let tick = 0; tick < 140; tick++) game.step();
  assert.ok(game.economy[0].mined > 0);
  game.economy[0].metal += 300;
  assert.equal(game.execute({ type: 'build', building: 'generator' }).ok, true);
  const generator = game.buildings.find((building) => building.construction);
  const before = game.economy[0].metal;
  assert.equal(
    game.execute({ type: 'cancelBuild', id: generator.id }).ok,
    true,
  );
  assert.equal(game.economy[0].metal, before + 105);
});

test('crystal deliveries, radar and advanced parts respect campaign prerequisites', () => {
  const game = new Game({ level: 6 });
  const worker = game.workers.filter((worker) => worker.team === 0).at(-1);
  const deposit = game.map.deposits.find(
    (deposit) => deposit.kind === 'crystals',
  );
  Object.assign(worker, { x: deposit.x, y: deposit.y, powered: true });
  for (let i = 0; i < 53; i++) game.work(worker);
  assert.equal(worker.load, 25);
  Object.assign(worker, game.map.bases[0]);
  game.work(worker);
  assert.equal(game.economy[0].crystals, 25);
  assert.equal(
    game.validate({
      type: 'design',
      parts: { chassis: 'heavy', weapon: 'rail' },
    }),
    'technology',
  );
  game.addBuilding(0, 'lab', game.map.sites[0][0]);
  assert.equal(
    game.validate({
      type: 'design',
      parts: { chassis: 'heavy', weapon: 'rail' },
    }),
    null,
  );
  const radar = game.addBuilding(0, 'radar', game.map.sites[0][1]);
  assert.equal(
    agentContext(game).radar.army,
    game.units.filter((unit) => unit.team === 1).length,
  );
  radar.hp = 0;
  assert.equal(agentContext(game).radar, null);
  assert.equal(game.active(1, 'artillery').length, 1);
  assert.equal(new Game({ level: 11 }).active(1, 'factory').length, 2);
});

test('headless campaign strategy clears seven operations with tactical adaptation', () => {
  for (let level = 1; level <= 7; level++) {
    assert.equal(runCampaignScenario(level), 'victory', `Operation ${level}`);
  }
});
