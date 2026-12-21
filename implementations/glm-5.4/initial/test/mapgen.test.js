import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateMap, checkConnectivity, isMirrorSymmetric, MAP_W, MAP_H } from '../src/mapgen.js';
import { LEVELS, getLevel } from '../src/campaign.js';
import { T, reachableMask, idx, astar, flowField, lineClear, losClear } from '../src/grid.js';

test('grid is 100x60 and every level is fully connected for heavy chassis', () => {
  for (const lvl of LEVELS) {
    for (const seed of [1, 42]) {
      const map = generateMap(lvl, seed);
      assert.equal(map.grid.w, MAP_W); assert.equal(map.grid.h, MAP_H);
      const c = checkConnectivity(map);
      assert.ok(c.player && c.enemy, `${lvl.id} connected`);
      assert.ok(c.deposits.every(Boolean));
    }
  }
});

test('early levels are mirror symmetric, level 7 is not', () => {
  for (const i of [1, 2, 3, 4, 5, 6]) assert.ok(isMirrorSymmetric(generateMap(LEVELS[i], 3)), LEVELS[i].id);
  assert.equal(isMirrorSymmetric(generateMap(LEVELS[7], 3)), false);
});

test('sites: ~8 per base plus 2-4 forward, none overlapping', () => {
  const map = generateMap(LEVELS[2], 5);
  assert.equal(map.sites.filter((s) => s.kind === 'base' && s.side === 0).length, 8);
  assert.ok(map.sites.filter((s) => s.kind === 'forward').length >= 4);
  for (const a of map.sites) for (const b of map.sites) if (a.id < b.id) assert.ok(Math.abs(a.x - b.x) >= 4 || Math.abs(a.y - b.y) >= 4);
});

test('endless levels grow income and garrison', () => {
  const l8 = getLevel(8), l12 = getLevel(12);
  assert.ok(l12.enemyIncome > l8.enemyIncome);
  assert.ok(l12.garrison >= l8.garrison);
  assert.equal(l12.enemySecondFactory, true);
});

test('A* avoids forest and honours clearance class', () => {
  const g = { w: 20, h: 10, cells: new Uint8Array(200), clearance: new Uint8Array(200), blocked: new Uint8Array(200), occ: new Uint8Array(200) };
  for (let y = 0; y < 10; y++) g.cells[idx(g, 8, y)] = T.FOREST;
  g.cells[idx(g, 8, 4)] = T.GROUND; // one-cell gap
  for (let i = 0; i < 200; i++) { g.blocked[i] = g.cells[i] === T.FOREST ? 1 : 0; g.clearance[i] = 1; }
  const light = astar(g, 2.5, 5.5, 17.5, 5.5, { cls: 1 });
  const heavy = astar(g, 2.5, 5.5, 17.5, 5.5, { cls: 2 });
  assert.ok(light && light.length, 'light passes the gap');
  assert.equal(heavy, null, 'heavy cannot squeeze');
  assert.equal(lineClear(g, 2, 5, 17, 5, 1), false);
});

test('flow field leads around obstacles; swamp costs more', () => {
  const g = { w: 20, h: 10, cells: new Uint8Array(200), clearance: new Uint8Array(200).fill(5), blocked: new Uint8Array(200), occ: new Uint8Array(200) };
  for (let y = 0; y < 10; y++) g.cells[idx(g, 10, y)] = T.ROCK;
  g.cells[idx(g, 10, 8)] = T.GROUND; // single gap at the bottom
  g.cells[idx(g, 6, 8)] = T.SWAMP;
  for (let i = 0; i < 200; i++) g.blocked[i] = g.cells[i] === T.ROCK ? 1 : 0;
  const f = flowField(g, 15.5, 5.5, 1, 2);
  assert.ok(isFinite(f[idx(g, 2, 5)]));
  assert.equal(isFinite(f[idx(g, 10, 5)]), false);
});

test('line of sight is blocked by forest only', () => {
  const g = { w: 10, h: 10, cells: new Uint8Array(100), clearance: new Uint8Array(100), blocked: new Uint8Array(100), occ: new Uint8Array(100) };
  g.cells[idx(g, 5, 5)] = T.FOREST;
  assert.equal(losClear(g, 2.5, 5.5, 8.5, 5.5), false);
  g.cells[idx(g, 5, 5)] = T.ROCK;
  assert.equal(losClear(g, 2.5, 5.5, 8.5, 5.5), true);
});
