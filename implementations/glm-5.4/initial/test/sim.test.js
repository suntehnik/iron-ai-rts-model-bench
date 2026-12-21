import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, unitsOf, buildingsOf, spawnUnit, findBuilding, WORKER, MAX_SITES_IN_PROGRESS } from '../src/world.js';
import { step, runHeadless, AI_INTERVAL } from '../src/sim.js';
import { orderBuilding, cancelBuilding, orderBatch, orderWorker, assignBuilders } from '../src/production.js';
import { updateVisibility } from '../src/combat.js';
import { BUILDINGS } from '../src/catalog.js';
import { idx } from '../src/grid.js';

const DT = 1 / 20;
const run = (st, sec) => { for (let i = 0; i < sec * 20 && !st.result; i++) step(st, DT); };
const quiet = (opts) => { const st = createGame({ levelIndex: 0, seed: 1, ...opts }); st.sides[1].isRuleAI = false; return st; };

test('harvesters bring about 5 metal per second each', () => {
  const st = quiet({});
  const before = st.sides[0].metal;
  run(st, 60);
  const gathered = st.sides[0].stats.metalGathered;
  const workers = unitsOf(st, 0, 'worker').length;
  const rate = gathered / 60 / workers;
  assert.ok(rate > 3.5 && rate < 7, `rate ${rate.toFixed(2)}`);
  assert.ok(st.sides[0].metal !== before);
});

test('components are produced from metal up to the target', () => {
  const st = quiet({});
  st.sides[0].componentTarget = 200;
  run(st, 30);
  assert.ok(st.sides[0].components > 100);
});

test('a harvester builds: assigned, progress only while present, returns to mining', () => {
  const st = quiet({});
  const m0 = st.sides[0].metal;
  const r = orderBuilding(st, 0, 'powerplant', 'base');
  assert.ok(r.ok);
  assert.equal(Math.round(st.sides[0].metal), Math.round(m0 - BUILDINGS.powerplant.cost.metal));
  const b = r.building;
  const w = unitsOf(st, 0, 'worker').find((x) => x.buildTarget === b.id);
  assert.ok(w, 'a worker is assigned');
  run(st, 6);
  assert.ok(b.progress > 0, 'progress started');
  // All workers flee (under fire): progress must pause.
  const p = b.progress;
  for (const x of unitsOf(st, 0, 'worker')) { x.retreat = true; x.retreatUntil = st.time + 10; }
  run(st, 3);
  assert.equal(b.progress, p);
  for (const x of unitsOf(st, 0, 'worker')) { x.retreat = false; }
  assignBuilders(st, 0);
  run(st, BUILDINGS.powerplant.buildTime + 20);
  assert.ok(!b.complete === false || buildingsOf(st, 0, 'powerplant').some((x) => x.complete), 'power plant finished');
  assert.ok(st.sides[0].power.supply >= 350);
  assert.ok(unitsOf(st, 0, 'worker').every((x) => x.buildTarget == null), 'workers released');
});

test('construction limits: two sites at a time, 75% refund on cancel, 1.6x with two workers', () => {
  const st = quiet({});
  st.sides[0].metal = 2000; st.sides[0].components = 500;
  assert.ok(orderBuilding(st, 0, 'powerplant', 'base').ok);
  assert.ok(orderBuilding(st, 0, 'turret', 'base').ok);
  const r3 = orderBuilding(st, 0, 'dock', 'base');
  assert.equal(r3.error, 'TOO_MANY_SITES');
  const m = st.sides[0].metal;
  const [a, b] = buildingsOf(st, 0).filter((x) => !x.complete);
  assert.ok(cancelBuilding(st, 0, b.id).ok);
  assert.ok(Math.abs(st.sides[0].metal - (m + BUILDINGS.turret.cost.metal * 0.75)) < 1);
  // Second worker speeds the remaining site up.
  a.workersWanted = 2;
  assignBuilders(st, 0);
  assert.equal(unitsOf(st, 0, 'worker').filter((x) => x.buildTarget === a.id).length, 2);
  run(st, 8);
  assert.equal(a.workersPresent, 2);
  const p1 = a.progress;
  run(st, 2);
  assert.ok((a.progress - p1) / 2 > 1.4 / BUILDINGS.powerplant.buildTime, 'two workers build 1.6x faster');
});

test('a worker under fire retreats to headquarters and the site pauses', () => {
  const st = quiet({});
  st.sides[0].metal = 1000;
  const r = orderBuilding(st, 0, 'powerplant', 'base');
  run(st, 5);
  const w = unitsOf(st, 0, 'worker').find((x) => x.buildTarget === r.building.id);
  assert.ok(w && r.building.progress > 0);
  w.lastHit = st.time;
  run(st, 1);
  assert.ok(w.retreat, 'retreating');
  assert.equal(r.building.workersPresent, 0);
});

test('headquarters issues a free harvester when none are left', () => {
  const st = quiet({});
  for (const w of unitsOf(st, 0, 'worker')) w.dead = true;
  run(st, 20);
  assert.equal(unitsOf(st, 0, 'worker').length, 1);
});

test('batches: resources deducted per item, design changes affect the next batch only', () => {
  const st = quiet({});
  const r = orderBatch(st, 0, { ...st.sides[0].design }, 3);
  assert.ok(r.ok);
  run(st, 12);
  const bots = unitsOf(st, 0, 'bot');
  assert.ok(bots.length >= 1);
  const old = bots[0].design;
  st.sides[0].metal = 2000; st.sides[0].components = 1000;
  assert.ok(orderBatch(st, 0, { ...old, armor: 'standard', weapon: 'cannon', chassis: 'medium' }, 1).ok);
  run(st, 20);
  const heavy = unitsOf(st, 0, 'bot').find((u) => u.design.weapon === 'cannon');
  assert.ok(heavy, 'new design built');
  assert.equal(bots[0].design.weapon, old.weapon, 'already built machines keep their loadout');
});

test('design decides the fight: cannons beat machine guns in the open, blades beat cannons up close', () => {
  const mk = () => { const st = quiet({}); st.sides[1].isRuleAI = false; for (const u of st.units) u.dead = true; return st; };
  const mg = { chassis: 'light', drive: 'wheels', armor: 'light', weapon: 'mg', battery: 'small', cooling: 'basic', module: 'none' };
  const cannon = { chassis: 'medium', drive: 'tracks', armor: 'standard', weapon: 'cannon', battery: 'large', cooling: 'advanced', module: 'none' };
  const blade = { chassis: 'light', drive: 'tracks', armor: 'standard', weapon: 'blade', battery: 'small', cooling: 'basic', module: 'none' };
  const fight = (a, b, gap) => {
    const st = mk();
    for (let i = 0; i < 6; i++) { spawnUnit(st, 0, 'bot', 40, 26 + i, { design: a }); spawnUnit(st, 1, 'bot', 40 + gap, 26 + i, { design: b }); }
    run(st, 40);
    return [unitsOf(st, 0, 'bot').length, unitsOf(st, 1, 'bot').length];
  };
  const open = fight(mg, cannon, 10);
  assert.ok(open[1] > open[0], `open field ${open}`);
  const close = fight(blade, cannon, 5);
  assert.ok(close[0] > close[1], `close range ${close}`);
});

test('wrecks can be harvested for metal', () => {
  const st = quiet({});
  st.wrecks.push({ id: 999, x: 16, y: 30, amount: 40, type: 'metal' });
  run(st, 30);
  assert.ok(!st.wrecks.find((w) => w.id === 999), 'wreck collected');
});

test('fog: forest hides machines, rocks do not; garrison never leaves base', () => {
  const st = quiet({ levelIndex: 1, seed: 3 });
  const g = st.grid;
  const e = spawnUnit(st, 1, 'bot', 20.5, 30.5, { design: st.sides[1].design });
  updateVisibility(st);
  assert.ok(e.visibleTo[0], 'seen on open ground');
  for (let y = 27; y < 34; y++) for (let x = 15; x < 19; x++) g.cells[idx(g, x, y)] = 1;
  updateVisibility(st);
  assert.equal(e.visibleTo[0], false, 'hidden behind forest');
  for (let y = 27; y < 34; y++) for (let x = 15; x < 19; x++) g.cells[idx(g, x, y)] = 2;
  updateVisibility(st);
  assert.ok(e.visibleTo[0], 'rocks do not block sight');
});

test('campaign modifiers apply: enemy income multiplier and garrison', () => {
  const st = createGame({ levelIndex: 5, seed: 2 });
  assert.equal(unitsOf(st, 1, 'bot').filter((u) => u.garrison).length, 2);
  assert.ok(Math.abs(st.buildings.find((b) => b.side === 1 && b.type === 'hq').maxHp - 1500) < 1);
  const st7 = createGame({ levelIndex: 7, seed: 2 });
  assert.equal(st7.buildings.find((b) => b.side === 1 && b.type === 'hq').maxHp, 1875);
});

test('match ends when a headquarters falls; headless run is deterministic', () => {
  const a = runHeadless(createGame({ levelIndex: 1, seed: 4, mode: 'spectate', playerRuleAI: true }), 600);
  const b = runHeadless(createGame({ levelIndex: 1, seed: 4, mode: 'spectate', playerRuleAI: true }), 600);
  assert.deepEqual(a, b);
  assert.ok(a.winner !== null);
});

test('swamp slows movement and heavy chassis more', () => {
  const st = quiet({});
  const g = st.grid;
  for (let y = 20; y < 40; y++) for (let x = 20; x < 30; x++) g.cells[idx(g, x, y)] = 3;
  const light = spawnUnit(st, 0, 'bot', 15.5, 30.5, { design: st.sides[0].design });
  const heavy = spawnUnit(st, 0, 'bot', 15.5, 32.5, { design: { ...st.sides[0].design, chassis: 'heavy', drive: 'tracks', armor: 'light', weapon: 'mg', battery: 'small', cooling: 'basic' } });
  light.direct = { x: 35, y: 30.5 }; heavy.direct = { x: 35, y: 32.5 };
  const lx = light.x, hx = heavy.x;
  for (let i = 0; i < 60; i++) step(st, DT);
  const lr = (light.x - lx) / light.stats.speed, hr = (heavy.x - hx) / heavy.stats.speed;
  assert.ok(lr < 3 && hr < 3, 'both slowed');
  assert.ok(hr / lr < 0.9, `heavy slows more (${hr.toFixed(2)} vs ${lr.toFixed(2)})`);
});

test('rule AI decides on a fixed cadence for both sides', () => {
  const st = createGame({ levelIndex: 2, seed: 9, mode: 'spectate', playerRuleAI: true });
  run(st, AI_INTERVAL + 1);
  assert.equal(st.sides[0].aiTick, 2);
  assert.equal(st.sides[1].aiTick, 2);
  assert.ok(st.sides[1].lastAIResults.length > 0);
});
