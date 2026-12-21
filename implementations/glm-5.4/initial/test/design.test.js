import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeStats, validateDesign, applyChanges, findCompromise, designDiff, ERROR_CODES } from '../src/design.js';
import { DEFAULT_DESIGN } from '../src/catalog.js';

const full = (o) => ({ ...DEFAULT_DESIGN, ...o });

test('stats are computed from parts only', () => {
  const s = computeStats(full({}));
  assert.equal(s.hp, 80);
  assert.equal(s.dps, 24);
  assert.equal(s.range, 7.5);
  assert.ok(s.speed > 6 && s.speed <= 7);
  assert.ok(s.powerDraw <= s.powerCap);
});

test('heavy armor and a long gun make the machine slower (mass trade-off)', () => {
  const base = computeStats(full({ chassis: 'medium', weapon: 'cannon' }));
  const heavy = computeStats(full({ chassis: 'medium', weapon: 'cannon', armor: 'heavy' }));
  assert.ok(heavy.hp > base.hp * 1.3);
  assert.ok(heavy.speed < base.speed);
  assert.ok(heavy.costTotal > base.costTotal);
});

test('volume: a cannon does not fit on a light chassis', () => {
  const d = full({ chassis: 'light', weapon: 'cannon' });
  const errs = validateDesign(d, {});
  assert.ok(errs.some((e) => e.code === ERROR_CODES.VOLUME || e.code === ERROR_CODES.STABILITY));
});

test('power: plasma on a small battery is rejected, large battery fixes it', () => {
  const d = full({ chassis: 'medium', drive: 'tracks', weapon: 'plasma', battery: 'small' });
  const errs = validateDesign(d, { tier2: true });
  assert.ok(errs.some((e) => e.code === ERROR_CODES.POWER));
  // A larger battery needs volume: on a medium chassis it no longer fits, on a heavy one it does.
  assert.ok(validateDesign({ ...d, battery: 'large' }, { tier2: true }).some((e) => e.code === ERROR_CODES.VOLUME));
  assert.equal(validateDesign({ ...d, battery: 'large', chassis: 'heavy' }, { tier2: true }).length, 0);
});

test('stability: mortar needs heavy chassis or tracks', () => {
  assert.ok(validateDesign(full({ chassis: 'medium', drive: 'wheels', weapon: 'mortar', battery: 'small', cooling: 'basic' }), {}).some((e) => e.code === ERROR_CODES.STABILITY));
  assert.equal(validateDesign(full({ chassis: 'medium', drive: 'tracks', weapon: 'mortar', battery: 'small', cooling: 'basic' }), {}).length, 0);
});

test('tier-2 parts are locked without crystals/lab and chassis can be restricted', () => {
  assert.ok(validateDesign(full({ weapon: 'railgun', chassis: 'heavy', drive: 'tracks', battery: 'large', cooling: 'advanced' }), { tier2: false }).some((e) => e.code === ERROR_CODES.TIER_LOCKED));
  assert.ok(validateDesign(full({ chassis: 'heavy' }), { allowedChassis: ['light'] }).some((e) => e.code === ERROR_CODES.CHASSIS_LOCKED));
});

test('applyChanges only touches known groups', () => {
  const d = applyChanges(DEFAULT_DESIGN, { armor: 'heavy', hack: 'x', weapon: 'not-a-weapon' });
  assert.equal(d.armor, 'heavy');
  assert.equal(d.weapon, 'mg');
  assert.equal(d.hack, undefined);
  assert.deepEqual(designDiff(DEFAULT_DESIGN, d), ['armor']);
});

test('compromise: engine upgrades battery and chassis instead of rejecting', () => {
  const r = findCompromise(DEFAULT_DESIGN, { weapon: 'cannon' }, {});
  assert.equal(r.errors.length, 0);
  assert.ok(r.notes.includes('UPGRADE_CHASSIS'));
  assert.equal(r.design.weapon, 'cannon');
});

test('compromise: cost limit is respected by lightening armor', () => {
  const base = full({});
  const r = findCompromise(base, { armor: 'heavy', weapon: 'cannon' }, {}, { maxCostDelta: 0.25 });
  if (r.errors.length) assert.equal(r.errors[0].code, ERROR_CODES.COST_LIMIT);
  else assert.ok(computeStats(r.design).costTotal <= computeStats(base).costTotal * 1.25 + 0.01);
});

test('no single design dominates: swarm is cheaper per dps, heavy is tougher per unit', () => {
  const swarm = computeStats(full({}));
  const heavy = computeStats(full({ chassis: 'heavy', drive: 'tracks', armor: 'heavy', weapon: 'cannon', battery: 'small', cooling: 'advanced' }));
  assert.ok(swarm.dps / swarm.costTotal > heavy.dps / heavy.costTotal);
  assert.ok(heavy.hp / heavy.costTotal > swarm.hp / swarm.costTotal);
});
