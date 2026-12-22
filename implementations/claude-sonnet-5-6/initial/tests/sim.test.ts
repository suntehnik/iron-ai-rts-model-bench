import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, spawnUnit, DT } from '../src/sim/world.ts';
import { applyActions } from '../src/sim/actions.ts';
import { arcOf, fire, updateProjectiles } from '../src/sim/combat.ts';
import { computeStats } from '../src/sim/design.ts';
import type { Design } from '../src/sim/design.ts';
import { arena, run } from './helpers.ts';

const fingerprint = (w: ReturnType<typeof createWorld>) =>
  JSON.stringify([w.tick, w.winner, w.units.map((u) => [u.id, u.x.toFixed(3), u.y.toFixed(3), u.hp.toFixed(2)]), w.sides.map((s) => [s.metal.toFixed(2), s.comp.toFixed(2)])]);

test('the simulation is deterministic', () => {
  const a = run(createWorld({ levelId: 4, seed: 11 }), 200, [0, 1]);
  const b = run(createWorld({ levelId: 4, seed: 11 }), 200, [0, 1]);
  assert.equal(fingerprint(a), fingerprint(b));
});

test('miners gather metal and the factory spends it on batches', () => {
  const w = run(arena(), 90);
  const st = w.sides[0];
  assert.ok(st.stats.metalMined > 500, String(st.stats.metalMined));
  assert.ok(st.stats.produced >= 8, String(st.stats.produced));
  // income per miner is in the range the brief assumes (about 5 metal a second)
  const perMiner = st.stats.metalMined / 4 / 90;
  assert.ok(perMiner > 2 && perMiner < 6, String(perMiner));
});

test('a design change applies to the next batch; built machines keep theirs', () => {
  const w = run(arena(), 8);
  const first = w.units.filter((u) => u.side === 0 && u.role === 'combat').map((u) => u.id);
  assert.ok(first.length >= 1);
  const batch = w.sides[0].factories[0].batch!;
  assert.equal(batch.design.armor, 'none');
  assert.deepEqual(applyActions(w, 0, [{ type: 'set_design', slot: 'A', design: { armor: 'plate' } }]), []);
  assert.equal(w.sides[0].factories[0].batch!.design.armor, 'none', 'current batch is frozen');
  run(w, 60);
  for (const id of first) {
    const u = w.byId.get(id);
    if (u && u.kind === 'unit') assert.equal(u.design!.armor, 'none');
  }
  assert.ok(w.units.some((u) => u.side === 0 && u.design?.armor === 'plate'));
});

test('cancelling a batch refunds the machine on the line', () => {
  const w = arena();
  step(w);
  const before = w.sides[0].metal;
  assert.ok(w.sides[0].factories[0].unitPaid);
  const price = computeStats(w.sides[0].factories[0].batch!.design).cost.metal;
  applyActions(w, 0, [{ type: 'restart_batch' }]);
  assert.ok(Math.abs(w.sides[0].metal - (before + price)) < 2);
});

test('the engine refuses impossible actions', () => {
  const w = arena();
  assert.equal(applyActions(w, 0, [{ type: 'set_design', slot: 'A', design: { weapon: 'long' } }]).length, 1);
  assert.equal(applyActions(w, 0, [{ type: 'build', building: 'turret' }]).length, 1, 'not unlocked in the prototype');
  assert.equal(applyActions(w, 0, [{ type: 'set_production', plan: [{ slot: 'C', count: 3 }] }]).length, 1);
  assert.equal(w.sides[0].designs.A!.weapon, 'mg');
});

test('frontal armour helps from ahead and not from behind', () => {
  assert.equal(arcOf(0, 10, 0, 0, 0), 'front');
  assert.equal(arcOf(0, 0, 10, 0, 0), 'side');
  assert.equal(arcOf(0, -10, 0, 0, 0), 'rear');
  const design: Design = { chassis: 'light', armor: 'front', weapon: 'mg', drive: 'standard', modules: [] };
  const hit = (fromX: number) => {
    const w = arena();
    const u = spawnUnit(w, 1, 'A', design, 50, 30);
    u.heading = 0;
    fire(w, { side: 0, sourceId: 0, weapon: 'mg', x: fromX, y: 30, target: u, damage: 7, pierce: 0, splash: 0, explosive: false, indirect: false, speed: 1000 });
    for (let i = 0; i < 3; i++) updateProjectiles(w);
    return u.stats.hp - u.hp;
  };
  assert.ok(hit(40) > hit(60) * 3, `${hit(40)} vs ${hit(60)}`);
});

test('losing every miner does not end the economy', () => {
  const w = arena();
  w.sides[0].metal = 0;
  for (const u of w.units) if (u.side === 0 && u.role === 'miner') u.hp = 0;
  run(w, 20);
  assert.ok(w.units.some((u) => u.side === 0 && u.role === 'miner'), 'the HQ sends a free miner');
});

test('a power shortage slows the base down', () => {
  const w = arena();
  const plant = w.buildings.find((b) => b.side === 0 && b.type === 'power')!;
  plant.hp = 0;
  applyActions(w, 0, [{ type: 'set_miners', count: 8 }]);
  run(w, 60);
  assert.ok(w.sides[0].powerRatio < 1, String(w.sides[0].powerRatio));
});

test('redesigning changes the outcome against the same opponent', () => {
  // brief §8: a new design must visibly change the battle and help to win
  const front: Design = { chassis: 'light', armor: 'front', weapon: 'cannon', drive: 'standard', modules: [] };
  const trial = (design: Design | null, seed: number) => {
    const w = createWorld({ levelId: 1, seed });
    if (design) applyActions(w, 0, [{ type: 'set_design', slot: 'A', design }, { type: 'restart_batch' }]);
    applyActions(w, 0, [{ type: 'set_tactics', waveSize: 12 }]);
    run(w, 900, [1]);
    const hp = (s: number) => w.buildings.find((b) => b.side === s && b.type === 'hq')?.hp ?? 0;
    return w.sides[0].stats.kills - w.sides[0].stats.lost + (hp(0) - hp(1)) / 100;
  };
  let better = 0;
  for (const seed of [1, 2, 3, 4]) if (trial(front, seed) > trial(null, seed)) better++;
  assert.ok(better >= 3, `redesign helped in ${better} of 4 matches`);
});

test('destroying the HQ wins the match', () => {
  const w = arena();
  w.buildings.find((b) => b.side === 1 && b.type === 'hq')!.hp = 0;
  step(w);
  assert.equal(w.winner, 0);
  const tick = w.tick;
  step(w);
  assert.equal(w.tick, tick, 'a finished match does not advance');
  assert.ok(DT > 0);
});
