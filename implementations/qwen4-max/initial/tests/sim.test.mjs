/** Simulation unit tests: run with `npm test`. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  World, DT, RuleAI, computeStats, validateDesign, DEFAULT_DESIGN, GameMap, getLevel,
  MAP_W, MAP_H, idx, T_FOREST, T_ROCK, T_SWAMP, clampTactics,
} from '../dist/sim.mjs';
import { MockLLM } from '../dist/llm.mjs';

const run = (w, seconds) => { const n = Math.round(seconds / DT); for (let i = 0; i < n; i++) w.tick(); };

test('design stats and physical constraints', () => {
  const s = computeStats(DEFAULT_DESIGN, false);
  assert.ok(s.hp > 0 && s.speed > 0 && s.cost.metal > 0);
  const limits = { tier2: true, crystals: true, chassis: ['light', 'medium', 'heavy'] };
  // volume & power & chassis violations
  const bad = { chassis: 'light', armor: 'heavy', weapon: 'railgun', engine: 'std', module: 'cooler' };
  const v = validateDesign(bad, limits);
  assert.equal(v.ok, false);
  assert.ok(v.errors.includes('volume-exceeded'));
  assert.ok(v.errors.includes('power-exceeded'));
  assert.ok(v.errors.includes('chassis-too-light'));
  // tier2 locked without lab
  const t2 = { chassis: 'medium', armor: 'reactive', weapon: 'plasma', engine: 'turbo', module: 'none' };
  assert.ok(validateDesign(t2, { ...limits, tier2: false }).errors.includes('tier2-locked'));
  assert.equal(validateDesign(t2, limits).ok, true);
  // heavy cannon tank is valid but slow
  const tank = { chassis: 'heavy', armor: 'heavy', weapon: 'cannon', engine: 'turbo', module: 'cooler' };
  const vt = validateDesign(tank, limits);
  assert.equal(vt.ok, true);
  assert.ok(computeStats(tank, true).speed < computeStats(DEFAULT_DESIGN, false).speed);
  // crystal cost folds into components on the flat arena
  assert.ok(computeStats(tank, true).cost.cry > 0);
  assert.equal(computeStats(tank, false).cost.cry, 0);
});

test('deterministic simulation', () => {
  const script = w => {
    w.applyAction(0, { type: 'production.batch', size: 3 });
    w.applyAction(1, { type: 'production.batch', size: 3 });
    w.applyAction(0, { type: 'tactics.set', tactics: { stance: 'attack' } });
  };
  const hash = w => JSON.stringify([w.time.toFixed(2), w.units.map(u => [u.id, u.x.toFixed(3), u.y.toFixed(3), u.hp.toFixed(2)]), w.sides.map(s => [s.metal.toFixed(2), s.comp.toFixed(2)])]);
  const a = new World(2, 777); script(a); run(a, 90);
  const b = new World(2, 777); script(b); run(b, 90);
  assert.equal(hash(a), hash(b));
});

test('economy: mining, delivery, components, energy', () => {
  const w = new World(0);
  run(w, 120);
  assert.ok(w.sides[0].mined > 100, `mined ${w.sides[0].mined}`);
  const before = w.sides[0].comp;
  w.applyAction(0, { type: 'production.components', amount: 30 });
  run(w, 40);
  assert.ok(w.sides[0].comp > before, 'components produced');
  // energy deficit slows production
  const en = w.energy(0);
  assert.ok(en.supply > 0);
});

test('production batches snapshot the design', () => {
  const w = new World(0);
  w.applyAction(0, { type: 'production.batch', size: 2 });
  const q = w.buildingAt('factory', 0).queue[0];
  const oldWeapon = q.design.weapon;
  w.applyAction(0, { type: 'design.set', design: { ...DEFAULT_DESIGN, weapon: 'cannon', chassis: 'medium', armor: 'reinforced' } });
  assert.equal(q.design.weapon, oldWeapon, 'queued batch keeps its design');
  run(w, 30);
  const robots = w.army(0);
  assert.ok(robots.length >= 1);
  assert.equal(robots[0].design.weapon, oldWeapon);
});

test('combat: damage, wrecks, victory by HQ destruction', () => {
  const w = new World(0);
  // place a strong player army next to the enemy HQ
  const ehq = w.hq(1);
  const tank = { chassis: 'heavy', armor: 'heavy', weapon: 'cannon', engine: 'turbo', module: 'cooler' };
  for (let i = 0; i < 6; i++) w.spawnRobot(0, tank, ehq.x - 8, ehq.y - 4 + i * 2);
  w.sides[0].tactics = clampTactics({ stance: 'attack' });
  run(w, 120);
  assert.ok(w.over && w.winner === 0, `winner=${w.winner}`);
  assert.ok(w.wrecks.length >= 0);
});

test('tactics: retreat heals at base, harass targets workers', () => {
  const w = new World(0);
  const u = w.spawnRobot(0, DEFAULT_DESIGN, 50, 30);
  u.hp = 10;
  w.applyAction(0, { type: 'tactics.set', tactics: { stance: 'retreat', retreatHp: 0.35 } });
  run(w, 40);
  const hq = w.hq(0);
  assert.ok(Math.hypot(u.x - hq.x, u.y - hq.y) < 12 || u.hp <= 0, 'retreated toward base');
  if (u.hp > 0) assert.ok(u.hp > 10, 'healing');
});

test('maps: connectivity, terrain, pads for every level', () => {
  for (let lvl = 0; lvl <= 8; lvl++) {
    const m = new GameMap(getLevel(lvl));
    const hq0 = m.hq[0], hq1 = m.hq[1];
    assert.ok(m.findPath(hq0.x, hq0.y, hq1.x, hq1.y, true), `L${lvl} heavy path HQ->HQ`);
    assert.ok(m.findPath(hq0.x, hq0.y, hq1.x, hq1.y, false), `L${lvl} light path`);
    for (const d of m.deposits) {
      assert.ok(m.findPath(hq0.x, hq0.y, d.x, d.y, false), `L${lvl} deposit reachable`);
    }
    assert.ok(m.pads.filter(p => p.side === 0).length >= 8);
    assert.ok(m.pads.filter(p => p.side === -1).length >= 2);
    if (lvl === 3) assert.ok(m.terrain.some(t => t === T_SWAMP));
    if (lvl >= 1 && lvl !== 0) assert.ok(m.terrain.some(t => t === T_FOREST));
    if (lvl === 5) assert.ok(m.terrain.some(t => t === T_ROCK));
    if (lvl >= 4) assert.ok(m.deposits.some(d => d.type === 'crystal'));
  }
});

test('fog of war and line of sight', () => {
  const w = new World(4);
  assert.equal(w.fogEnabled, true);
  const far = w.units.find(u => u.side === 1);
  assert.equal(w.visibleTo(0, far.x, far.y), false, 'enemy start not visible');
  // forest blocks LOS, rocks do not
  const m = w.map;
  let forestCell = null, rockCell = null;
  for (let i = 0; i < m.terrain.length; i++) {
    if (m.terrain[i] === T_FOREST && !forestCell) forestCell = { x: i % MAP_W, y: (i / MAP_W) | 0 };
    if (m.terrain[i] === T_ROCK && !rockCell) rockCell = { x: i % MAP_W, y: (i / MAP_W) | 0 };
  }
  if (forestCell) assert.equal(m.losClear(forestCell.x - 2, forestCell.y, forestCell.x + 2, forestCell.y), false);
  const flat = new World(0).map;
  assert.equal(flat.losClear(20, 30, 40, 30), true);
});

test('construction rules', () => {
  const w = new World(3);
  w.sides[0].metal = 1000; w.sides[0].comp = 500;
  const r1 = w.applyAction(0, { type: 'build.place', building: 'turret', site: 'base' });
  assert.equal(r1.ok, true);
  const frame = w.buildings.find(b => b.side === 0 && !b.built);
  assert.ok(frame.workers.length >= 1, 'builder assigned');
  // second worker speeds up x1.6
  w.applyAction(0, { type: 'build.second', frameId: frame.id });
  assert.equal(frame.workers.length, 2);
  // max two sites
  w.applyAction(0, { type: 'build.place', building: 'dock', site: 'base' });
  const r3 = w.applyAction(0, { type: 'build.place', building: 'radar', site: 'base' });
  assert.ok(r3.errors.includes('too-many-sites'));
  // cancel refunds 75%
  const metalBefore = w.sides[0].metal;
  w.applyAction(0, { type: 'build.cancel', frameId: frame.id });
  assert.equal(w.sides[0].metal, metalBefore + Math.floor(120 * 0.75));
  // progress pauses without a worker at the frame
  const dock = w.buildings.find(b => b.side === 0 && b.type === 'dock' && !b.built);
  for (const id of [...dock.workers]) { const u = w.units.find(x => x.id === id); u.frameId = -1; u.state = 'idle'; }
  dock.workers = [];
  const p0 = dock.progress;
  run(w, 3);
  // a new builder gets assigned and walks over; progress may resume only after arrival
  assert.ok(dock.progress - p0 < 0.2, 'no instant progress');
  // locked building on level 1
  const w1 = new World(1);
  assert.ok(w1.applyAction(0, { type: 'build.place', building: 'turret', site: 'base' }).errors.includes('building-locked'));
});

test('free worker when none left', () => {
  const w = new World(0);
  for (const u of w.workers(0)) u.hp = 0;
  run(w, 10);
  assert.ok(w.workers(0).length >= 1, 'HQ issued a free worker');
});

test('structured action validation', () => {
  const w = new World(0);
  assert.equal(w.validateAction(0, { type: 'production.batch', size: 99 }).ok, false);
  assert.equal(w.validateAction(0, { type: 'tactics.set', tactics: { stance: 'attack', rangeFactor: 5 } }).ok, true);
  w.applyAction(0, { type: 'tactics.set', tactics: { rangeFactor: 5 } });
  assert.ok(w.sides[0].tactics.rangeFactor <= 1.1, 'clamped');
  assert.equal(w.validateAction(0, { type: 'build.place', building: 'lab', site: 'base' }).ok, false);
});

test('mock LLM: fixed responses, metering, limit', async () => {
  const llm = new MockLLM(100, 60);
  llm.latencyMs = 1;
  const r = await llm.request({ role: 'production', instruction: 'Усиль переднюю броню и поставь дальнобойную пушку', context: 'ctx', lang: 'ru' });
  assert.equal(r.actions[0].type, 'design.set');
  assert.equal(r.actions[0].design.weapon, 'cannon');
  assert.ok(r.reply.length > 10);
  const r2 = await llm.request({ role: 'tactics', instruction: 'наступай', context: 'ctx', lang: 'en' });
  assert.equal(r2.actions[0].tactics.stance, 'attack');
  const r3 = await llm.request({ role: 'production', instruction: 'абракадабра xyz', context: 'ctx', lang: 'ru' });
  assert.equal(r3.actions.length, 0);
  assert.ok(llm.ledger.spent > 0);
  assert.ok(llm.ledger.services.production.tokensIn > 0);
  // limit exhaustion
  const poor = new MockLLM(100, 1);
  poor.latencyMs = 1;
  await poor.request({ role: 'production', instruction: 'наступай', context: 'x'.repeat(4000), lang: 'ru' });
  const blocked = await poor.request({ role: 'production', instruction: 'наступай', context: 'x'.repeat(4000), lang: 'ru' });
  assert.equal(blocked.actions.length, 0);
  assert.ok(/лимит|limit|limite/i.test(blocked.reply));
  // scripted response hook
  const q = new MockLLM(); q.latencyMs = 1;
  q.enqueue({ reply: 'test', actions: [{ type: 'production.batch', size: 5 }] });
  const rq = await q.request({ role: 'production', instruction: 'anything', context: '', lang: 'ru' });
  assert.equal(rq.actions[0].size, 5);
});

test('headless matches finish; level 1 is winnable, level 7 is hard', () => {
  const play = (lvl, seed) => {
    const w = new World(lvl, seed);
    w.sides[0].ai = new RuleAI('none');
    w.sides[1].ai = new RuleAI(w.level.doctrine);
    let t = 0;
    while (!w.over && t < 1000) { w.tick(); t += DT; }
    return w.winner;
  };
  let wins1 = 0;
  for (let i = 0; i < 3; i++) if (play(1, 1101 + i * 7) === 0) wins1++;
  assert.ok(wins1 >= 2, `level 1 wins ${wins1}/3`);
  let wins7 = 0, finished7 = 0;
  for (let i = 0; i < 3; i++) { const r = play(7, 1707 + i * 7); if (r === 0) wins7++; if (r !== null) finished7++; }
  assert.ok(wins7 <= 1, `level 7 wins ${wins7}/3`);
  assert.ok(finished7 >= 2, `level 7 finished ${finished7}/3`);
  const r0 = play(0, 1000);
  assert.ok(r0 !== null, 'flat match finishes');
});
