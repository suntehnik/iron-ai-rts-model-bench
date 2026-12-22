// Brief §11: terrain, navigation, fog, campaign, construction, buildings and crystals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, spawnUnit, designRules, mapOf, DT } from '../src/sim/world.ts';
import { FOREST, ROCK, SWAMP, H, W, idx, lineOfSight, makeGrid, speedFactor, setOccupied } from '../src/sim/grid.ts';
import { findPath, clearLine, makeFlowField, needClearance } from '../src/sim/nav.ts';
import { generateMap, reachableWide } from '../src/sim/mapgen.ts';
import { getLevel } from '../src/sim/levels.ts';
import { applyActions } from '../src/sim/actions.ts';
import { validateDesign } from '../src/sim/design.ts';
import type { Design } from '../src/sim/design.ts';
import { canSee, updateVision } from '../src/sim/vision.ts';
import { BUILDINGS } from '../src/sim/buildings.ts';
import type { Building, Unit, World } from '../src/sim/types.ts';
import { run } from './helpers.ts';

const MG: Design = { chassis: 'light', armor: 'none', weapon: 'mg', drive: 'standard', modules: [] };
const MORTAR: Design = { chassis: 'medium', armor: 'none', weapon: 'mortar', drive: 'standard', modules: [] };

/** a fogged match with no machines but ours */
function bare(levelId = 2, seed = 1): World {
  const w = createWorld({ levelId, seed });
  w.units = [];
  w.byId = new Map(w.buildings.map((b) => [b.id, b]));
  w.sides[1].productionPaused = true;
  w.sides[0].productionPaused = true;
  return w;
}

function wall(w: World, x: number, type: number) {
  for (let y = 0; y < H; y++) for (let dx = 0; dx < 3; dx++) w.grid.cells[idx(x + dx, y)] = type;
  w.grid.flat = false;
  w.grid.visCache.clear();
}

/** a match where the enemy builds no army, so nothing disturbs the workers */
function quiet(levelId: number, seed = 1): World {
  const w = createWorld({ levelId, seed });
  w.sides[1].productionPaused = true;
  return w;
}

const builders = (w: World, b: Building) => b.builders.map((id) => w.byId.get(id) as Unit);

test('every generated map connects the HQs and all deposits by a corridor six cells wide', () => {
  for (let level = 1; level <= 12; level++)
    for (let seed = 1; seed <= 12; seed++) {
      const l = getLevel(level);
      const m = generateMap(l.map, seed, l.crystals);
      const reach = reachableWide(m.cells, m.hq[0]);
      for (const p of [m.hq[1], ...m.deposits]) assert.ok(reach[idx(p.x | 0, p.y | 0)], `level ${level} seed ${seed} → ${p.x},${p.y}`);
      assert.ok(m.pads.filter((p) => p.side === 0 && p.place === 'base').length === 8);
      const forward = m.pads.filter((p) => p.place === 'forward').length;
      assert.ok(forward >= 2 && forward <= 4);
    }
});

test('early maps are mirrored, late ones favour the enemy; crystals start on level 4', () => {
  for (const level of [1, 2, 3, 4]) {
    const l = getLevel(level);
    const m = generateMap(l.map, 3, l.crystals);
    assert.ok(m.symmetric);
    let diff = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((m.cells[idx(x, y)] === FOREST) !== (m.cells[idx(W - 1 - x, y)] === FOREST)) diff++;
    assert.equal(diff, 0, `level ${level}`);
    assert.equal(m.deposits.filter((d) => d.kind === 'crystals').length, level >= 4 ? 2 : 0);
  }
  assert.ok(!generateMap('gorge', 1, true).symmetric);
});

test('forest blocks sight and fire, rock only movement, swamp slows the heavy more', () => {
  const cells = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    cells[idx(40, y)] = FOREST;
    cells[idx(60, y)] = ROCK;
  }
  cells[idx(10, 10)] = SWAMP;
  const g = makeGrid(cells);
  assert.ok(!lineOfSight(g, 35, 30, 45, 30));
  assert.ok(lineOfSight(g, 55, 30, 65, 30));
  assert.ok(!clearLine(g, 55, 30, 65, 30, 1), 'rock cannot be driven through');
  assert.equal(speedFactor(g, 10.5, 10.5, false), 0.5);
  assert.equal(speedFactor(g, 10.5, 10.5, true), 0.4);
});

test('a heavy chassis does not fit a gap that a light one passes', () => {
  const cells = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) if (y !== 30 && y !== 31 && !(y >= 2 && y <= 9)) cells[idx(50, y)] = ROCK;
  const g = makeGrid(cells);
  const through = (radius: number) => findPath(g, { x: 40, y: 30.5 }, { x: 60, y: 30.5 }, needClearance(radius));
  assert.ok(through(0.8).every((p) => p.y > 25 && p.y < 36), 'light goes straight through the narrow gap');
  assert.ok(through(1.4).some((p) => p.y < 12), 'heavy detours to the wide one');
  assert.ok(Number.isFinite(makeFlowField(g, { x: 60, y: 30 }, 2).dist[idx(40, 30)]));
});

test('buildings block the way and free it when gone', () => {
  const g = makeGrid();
  setOccupied(g, 50, 30, 3, 1);
  assert.ok(!clearLine(g, 40, 30, 60, 30, 1));
  setOccupied(g, 50, 30, 3, -1);
  assert.ok(clearLine(g, 40, 30, 60, 30, 1));
});

test('fog: a forest hides the enemy, and only a spotter lets a mortar shoot over it', () => {
  const w = bare();
  w.grid.cells.fill(0);
  wall(w, 50, FOREST);
  const gun = spawnUnit(w, 0, 'A', MORTAR, 42, 30);
  gun.released = true;
  gun.offset = { x: 0, y: 0 };
  w.sides[0].tactics.stance = 'hold';
  const foe = spawnUnit(w, 1, 'A', MG, 62, 30);
  foe.hp = foe.stats.hp = 100000;
  for (let i = 0; i < 100; i++) {
    foe.x = 62;
    foe.y = 30;
    step(w);
  }
  assert.ok(!canSee(w, 0, foe.x, foe.y));
  assert.equal(foe.hp, 100000, 'not spotted, not shelled');
  const scout = spawnUnit(w, 0, 'A', { ...MG, modules: ['radar'] }, 62, 50);
  scout.released = true;
  scout.hp = scout.stats.hp = 100000;
  for (let i = 0; i < 200; i++) {
    foe.x = 62;
    foe.y = 30;
    scout.x = 62;
    scout.y = 45;
    step(w);
  }
  assert.ok(canSee(w, 0, foe.x, foe.y));
  assert.ok(foe.hp < 100000, 'shelled over the trees');
  assert.ok(w.sides[0].intel.size === 1);
});

test('the radar module widens the view by 1.3', () => {
  const w = bare();
  const plain = spawnUnit(w, 0, 'A', MG, 50, 30);
  const radar = spawnUnit(w, 0, 'A', { ...MG, modules: ['radar'] }, 50, 40);
  assert.ok(Math.abs(radar.stats.sight - plain.stats.sight * 1.3) < 0.01);
  assert.deepEqual([plain.stats.sight], [24]);
});

test('a miner raises a building: paid at once, progress only while the worker is there', () => {
  const w = quiet(2);
  run(w, 30);
  const st = w.sides[0];
  st.metal = 1000;
  st.comp = 500;
  st.compTarget = 0;
  st.productionPaused = true;
  st.minerTarget = 0;
  assert.deepEqual(applyActions(w, 0, [{ type: 'build', building: 'turret' }]), []);
  assert.ok(st.metal <= 1000 - BUILDINGS.turret.metal);
  const site = w.buildings.find((b) => b.type === 'turret')!;
  assert.equal(site.progress, 0);
  step(w);
  const [worker] = builders(w, site);
  assert.equal(worker.task, 'toSite');
  let seconds = 0;
  while (worker.task !== 'building' && seconds < 30) {
    step(w);
    seconds += DT;
  }
  assert.ok(site.progress < 0.05);
  run(w, BUILDINGS.turret.buildSec + 1);
  assert.equal(site.progress, 1);
  assert.notEqual(worker.task, 'building', 'back to mining');
});

test('a builder under fire falls back, a dead one is replaced, the frame keeps its progress', () => {
  const w = quiet(2);
  const st = w.sides[0];
  st.metal = 1000;
  st.comp = 500;
  applyActions(w, 0, [{ type: 'build', building: 'turret' }]);
  const site = w.buildings.find((b) => b.type === 'turret')!;
  for (let i = 0; i < 600 && site.progress < 0.3; i++) step(w);
  const [worker] = builders(w, site);
  const kept = site.progress;
  worker.lastHit = w.time + DT;
  step(w);
  assert.equal(worker.task, 'flee');
  for (let i = 0; i < 40; i++) step(w);
  assert.ok(Math.abs(site.progress - kept) < 0.03, 'paused');
  worker.hp = 0;
  step(w);
  step(w);
  assert.equal(site.builders.length, 1);
  assert.notEqual(site.builders[0], worker.id);
  run(w, 40);
  assert.equal(site.progress, 1);
});

test('two workers build 1.6× faster; at most two sites; cancelling returns 75%', () => {
  const timeToBuild = (workers: 1 | 2) => {
    const w = quiet(2);
    w.sides[0].metal = 1000;
    w.sides[0].comp = 500;
    applyActions(w, 0, [{ type: 'build', building: 'power', workers }]);
    const site = w.buildings.filter((b) => b.type === 'power' && b.side === 0)[1];
    let t = 0;
    while (builders(w, site).filter((u) => u.task === 'building').length < workers && t < 60) {
      step(w);
      t += DT;
      site.progress = 0;
    }
    const start = w.time;
    while (site.progress < 1) step(w);
    return w.time - start;
  };
  const ratio = timeToBuild(1) / timeToBuild(2);
  assert.ok(Math.abs(ratio - 1.6) < 0.1, String(ratio));

  const w = quiet(2);
  w.sides[0].metal = 2000;
  w.sides[0].comp = 500;
  applyActions(w, 0, [{ type: 'build', building: 'turret' }, { type: 'build', building: 'power' }]);
  const third = applyActions(w, 0, [{ type: 'build', building: 'turret' }]);
  assert.equal(third[0].code === 'build' && third[0].reason, 'sites');
  const metal = w.sides[0].metal;
  applyActions(w, 0, [{ type: 'cancel_build', building: 'turret' }]);
  assert.equal(w.sides[0].metal - metal, BUILDINGS.turret.metal * 0.75);
  step(w);
  assert.equal(w.buildings.filter((b) => b.type === 'turret').length, 0);
});

test('a turret defends, a dock repairs, a drop-off shortens the trip, radar counts the enemy', () => {
  const w = bare(5);
  const finish = (type: 'turret' | 'dock' | 'radar' | 'dropoff') => {
    w.sides[0].metal = 2000;
    w.sides[0].comp = 500;
    w.sides[0].crystals = 100;
    assert.deepEqual(applyActions(w, 0, [{ type: 'build', building: type }]), [], type);
    const b = w.buildings.find((x) => x.type === type && x.side === 0)!;
    b.progress = 1;
    b.hp = b.maxHp;
    return b;
  };
  const turret = finish('turret');
  const foe = spawnUnit(w, 1, 'A', MG, turret.x + 8, turret.y);
  foe.hp = foe.stats.hp = 5000;
  for (let i = 0; i < 200; i++) {
    foe.x = turret.x + 8;
    foe.y = turret.y;
    step(w);
  }
  assert.ok(5000 - foe.hp > 200, `turret damage ${5000 - foe.hp}`);
  foe.hp = 0;

  const dock = finish('dock');
  const hurt = spawnUnit(w, 0, 'A', MG, dock.x + 3, dock.y);
  hurt.released = false;
  hurt.hp = 10;
  step(w);
  hurt.x = dock.x + 3;
  hurt.y = dock.y;
  const before = hurt.hp;
  for (let i = 0; i < 40; i++) {
    hurt.x = dock.x + 3;
    hurt.y = dock.y;
    step(w);
  }
  assert.ok(Math.abs(hurt.hp - before - 50) < 5, `repaired ${hurt.hp - before} in 2 s`);

  finish('radar');
  spawnUnit(w, 1, 'A', MORTAR, 95, 55);
  updateVision(w);
  assert.equal(w.sides[0].radarIntel!.army, 1);
  assert.equal(finish('dropoff').type, 'dropoff');
  assert.ok(w.pads.find((p) => p.id === w.buildings.find((b) => b.type === 'dropoff')!.padId)!.place === 'forward');
});

test('level unlocks: what may be built grows with the campaign', () => {
  const allowed = (level: number) => getLevel(level).buildable;
  assert.ok(!allowed(1).includes('turret'));
  assert.ok(allowed(2).includes('turret') && !allowed(2).includes('dock'));
  assert.ok(allowed(3).includes('dock'));
  assert.ok(allowed(4).includes('radar'));
  assert.ok(allowed(5).includes('dropoff'));
  assert.ok(allowed(6).includes('lab') && !allowed(6).includes('arty'));
});

test('campaign difficulty: income, chassis, garrison, HQ, artillery, second factory', () => {
  assert.equal(getLevel(1).enemyIncome, 0.7);
  assert.deepEqual(getLevel(1).enemyChassis, ['light']);
  assert.deepEqual(getLevel(2).enemyChassis, ['light', 'medium']);
  const l6 = createWorld({ levelId: 6, seed: 1 });
  assert.ok(l6.buildings.some((b) => b.side === 1 && b.type === 'arty'));
  const hq = (w: World, s: number) => w.buildings.find((b) => b.side === s && b.type === 'hq')!.maxHp;
  assert.equal(hq(l6, 1), hq(l6, 0) * 1.25);
  assert.equal(createWorld({ levelId: 5, seed: 1 }).units.filter((u) => u.garrison).length, 2);
  assert.equal(createWorld({ levelId: 7, seed: 1 }).units.filter((u) => u.garrison).length, 3);
  assert.equal(createWorld({ levelId: 10, seed: 1 }).buildings.filter((b) => b.side === 1 && b.type === 'factory').length, 1);
  assert.equal(createWorld({ levelId: 11, seed: 1 }).buildings.filter((b) => b.side === 1 && b.type === 'factory').length, 2);
  assert.ok(Math.abs(getLevel(9).enemyIncome - getLevel(8).enemyIncome - 0.05) < 1e-9);
  const fair = createWorld({ levelId: 7, seed: 1, mirrorMatch: true });
  assert.equal(fair.units.filter((u) => u.garrison).length, 0);
  assert.equal(fair.sides[1].incomeMult, 1);
});

test('the garrison stays home', () => {
  const w = run(createWorld({ levelId: 7, seed: 2 }), 200, [1]);
  for (const u of w.units.filter((u) => u.garrison)) assert.ok(u.x > 65, `garrison at ${u.x}`);
});

test('crystals: only contested, half speed, 25 per trip, gathered up to the reserve', () => {
  const w = createWorld({ levelId: 4, seed: 1 });
  w.sides[1].productionPaused = true;
  w.sides[0].productionPaused = true;
  for (const d of w.deposits.filter((d) => d.kind === 'crystals')) assert.ok(d.x > 40 && d.x < 60);
  applyActions(w, 0, [{ type: 'set_crystal_reserve', amount: 100 }]);
  run(w, 120);
  const st = w.sides[0];
  assert.ok(st.crystals >= 50 && st.crystals % 25 === 0, String(st.crystals));
  assert.ok(st.crystals <= 150, 'switches back to metal after the reserve is met');
  assert.equal(createWorld({ levelId: 3, seed: 1 }).deposits.some((d) => d.kind === 'crystals'), false);
});

test('tier-2 parts cost crystals and need the laboratory from level 6', () => {
  const plasma: Design = { chassis: 'medium', armor: 'front', weapon: 'plasma', drive: 'standard', modules: ['cooling'] };
  const code = (level: number) => validateDesign(plasma, designRules(createWorld({ levelId: level, seed: 1 }), 0)).map((p) => p.code);
  assert.deepEqual(code(3), ['tierLocked']);
  assert.deepEqual(code(4), []);
  assert.deepEqual(code(6), ['needLab']);
  const w = createWorld({ levelId: 6, seed: 1 });
  Object.assign(w.sides[0], { metal: 2000, comp: 500, crystals: 100 });
  applyActions(w, 0, [{ type: 'build', building: 'lab' }]);
  const lab = w.buildings.find((b) => b.type === 'lab')!;
  lab.progress = 1;
  assert.deepEqual(validateDesign(plasma, designRules(w, 0)), []);
});

test('machines do not end up inside forest or rock', () => {
  for (const level of [4, 5, 7]) {
    const w = createWorld({ levelId: level, seed: 4 });
    for (let t = 0; t < 8; t++) {
      run(w, 40, [0, 1]);
      for (const u of w.units) {
        const c = w.grid.cells[idx(Math.floor(u.x), Math.floor(u.y))];
        assert.ok(c !== FOREST && c !== ROCK, `level ${level}: unit inside terrain at ${u.x.toFixed(1)},${u.y.toFixed(1)}`);
      }
    }
    assert.ok(mapOf(w));
  }
});
