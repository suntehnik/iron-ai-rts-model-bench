import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allDesigns, computeStats, validateDesign, BASIC_RULES, START_DESIGN } from '../src/sim/design.ts';
import type { Design } from '../src/sim/design.ts';
import { solve, costValue } from '../src/sim/solver.ts';
import { standFight } from '../src/sim/stand.ts';
import { POOL } from '../scripts/matchups.ts';

const d = (over: Partial<Design>): Design => ({ ...START_DESIGN, modules: [], ...over });
const codes = (x: Design) => validateDesign(x).map((p) => p.code);

test('armour and a long gun cost speed and money', () => {
  const before = computeStats(d({ chassis: 'medium', weapon: 'cannon' }));
  const after = computeStats(d({ chassis: 'medium', weapon: 'long', armor: 'front' }));
  assert.ok(after.speed < before.speed);
  assert.ok(after.cost.metal > before.cost.metal && after.cost.comp > before.cost.comp);
  assert.ok(after.armorFront > after.armorSide, 'frontal plates protect the front only');
  assert.ok(after.buildSec > before.buildSec);
});

test('a stronger drive is not a free fix', () => {
  const std = computeStats(d({ chassis: 'medium', armor: 'front', weapon: 'cannon' }));
  const turbo = computeStats(d({ chassis: 'medium', armor: 'front', weapon: 'cannon', drive: 'turbo' }));
  assert.ok(turbo.speed > std.speed);
  assert.ok(turbo.power > std.power && turbo.volume > std.volume && turbo.cost.comp > std.cost.comp);
});

test('physical limits are enforced', () => {
  assert.ok(codes(d({ weapon: 'long' })).includes('stability'));
  assert.ok(codes(d({ weapon: 'cannon', drive: 'turbo' })).includes('power'));
  assert.ok(codes(d({ weapon: 'cannon', armor: 'heavy', modules: ['reactor', 'cooling'] })).includes('volume'));
  assert.ok(codes(d({ armor: 'invincible' as never })).includes('unknownPart'));
  assert.ok(codes(d({ modules: ['radar', 'radar'] })).includes('modules'));
  assert.ok(codes(d({ weapon: 'rail', chassis: 'heavy' })).includes('tierLocked'));
});

test('overheating lowers the rate of fire and cooling restores it', () => {
  const rules = { ...BASIC_RULES, tier2: true };
  const hot = computeStats(d({ chassis: 'medium', weapon: 'plasma' }), rules);
  const cooled = computeStats(d({ chassis: 'medium', weapon: 'plasma', modules: ['cooling'] }), rules);
  assert.ok(hot.fireRate < 1);
  assert.equal(cooled.fireRate, 1);
  assert.ok(cooled.mass > hot.mass);
});

test('every listed design is valid and there are many of them', () => {
  const all = allDesigns(BASIC_RULES);
  assert.ok(all.length > 150, String(all.length));
  for (const x of all) assert.equal(validateDesign(x).length, 0);
});

test('solver: the example of the brief yields a concrete compromise', () => {
  const r = solve(START_DESIGN, { armor: 'moreFront', weapon: 'long', speed: 'free', maxCostIncreasePct: 25 }, BASIC_RULES);
  assert.equal(r.best, null);
  assert.equal(r.options.length, 2);
  const [budget, full] = r.options;
  assert.ok(costValue(computeStats(budget.design)) <= costValue(computeStats(START_DESIGN)) * 1.25 + 0.5);
  assert.equal(budget.design.armor, 'front');
  assert.equal(full.design.weapon, 'long');
  assert.equal(full.design.armor, 'front');
  assert.equal(full.design.chassis, 'medium', 'the smallest chassis that can carry the gun');
});

test('solver keeps what the player did not mention', () => {
  const cur = d({ chassis: 'medium', armor: 'plate', weapon: 'cannon' });
  const r = solve(cur, { drive: 'turbo' }, BASIC_RULES);
  assert.deepEqual([r.best!.design.chassis, r.best!.design.armor, r.best!.design.weapon], ['medium', 'plate', 'cannon']);
});

test('no single design wins every equal-cost fight', () => {
  // brief §9: protect against a universally best construction and against cheap swarms
  const wins = POOL.map(([, mine]) =>
    POOL.filter(([, theirs]) => theirs !== mine).filter(([, theirs]) => {
      let score = 0;
      for (const budget of [900, 2000]) {
        const r = standFight(mine, theirs, BASIC_RULES, budget);
        score += r.ownLeft - r.enemyLeft;
      }
      return score > 0;
    }).length);
  for (const [i, n] of wins.entries()) assert.ok(n >= 1 && n <= POOL.length - 2, `${POOL[i][0]} wins ${n} of ${POOL.length - 1}`);
});
