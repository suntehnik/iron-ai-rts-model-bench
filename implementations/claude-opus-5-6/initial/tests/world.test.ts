import test from 'node:test'; import assert from 'node:assert/strict';
import { DEFAULT_PLAN } from '../src/sim/actions.ts';
import { BUILDINGS } from '../src/sim/catalog.ts';
import { Commander, TEMPLATES } from '../src/sim/commander.ts';
import { FOREST, Grid, N, ROCK, SWAMP, W, cellOf } from '../src/sim/grid.ts';
import { levelDef, PROTOTYPE } from '../src/sim/levels.ts';
import { floodWide, generateMap, nearSeen } from '../src/sim/mapgen.ts';
import { createMatch, playHeadless } from '../src/sim/match.ts';
import { World } from '../src/sim/world.ts';
const run = (w: World, sec: number): void => { for (let i = Math.round(sec / 0.05); i > 0; i--) w.step(); };

test('одинаковые seed и команды дают одинаковую партию', () => { const h = (): number => { const w = createMatch(levelDef(4), 5), a = new Commander(0, 'balanced', 1, 5), b = new Commander(1, 'balanced', 1, 6); for (let i = 0; i < 4800; i++) { a.update(w); b.update(w); w.step(); } return w.hash(); }; assert.equal(h(), h()); });
test('добытчики приносят металл, завод тратит его на партии', () => { const w = createMatch(PROTOTYPE, 1); run(w, 60); const S = w.sides[0]; assert.ok(S.stats.mined > 200, `добыто ${S.stats.mined}`); assert.ok(S.stats.built >= 4); assert.ok(w.army(0).length > 0); });
test('изменение проекта действует только на следующие машины', () => {
  const w = createMatch(PROTOTYPE, 1); run(w, 40); const old = w.army(0).map((u) => [u.id, u.key] as const); assert.ok(old.length);
  assert.ok(w.apply(0, { type: 'set_design', design: TEMPLATES.brawler! }).ok); run(w, 5);
  for (const [id, key] of old) { const u = w.units.find((q) => q.id === id); if (u) assert.equal(u.key, key); }
  w.sides[0].metal += 2000; w.sides[0].comps += 500; run(w, 60); assert.ok(w.army(0).some((u) => u.design.chassis === 'medium'));
});
test('потеря всех добытчиков не делает восстановление невозможным', () => { const w = createMatch(PROTOTYPE, 1); for (const u of w.units) if (u.side === 0 && u.kind === 'worker') u.dead = true; w.sides[0].metal = 0; run(w, 30); assert.ok(w.workers(0).length >= 1); });
test('стройка: стоит ресурсов, идёт при рабочем, вдвоём в 1,6 раза быстрее, отмена возвращает 75%', () => {
  const time = (n: number): number => { const w = createMatch(levelDef(3), 1); w.sides[1].plan.stance = 'defend'; w.sides[0].metal = 1000; w.sides[0].comps = 300; run(w, 2); const r = w.apply(0, { type: 'build', building: 'power', place: 'base', workers: n }); assert.ok(r.ok, r.code); const b = r.building!; let from = 0; while (!b.done && w.time < 160) { w.step(); if (!from && b.progress > 0.2) from = w.time; } assert.ok(b.done); return w.time - from; };
  const k = time(1) / time(2); assert.ok(k > 1.45 && k < 1.75, `ускорение ${k.toFixed(2)}`);
  const w = createMatch(levelDef(3), 1), S = w.sides[0]; S.metal = 500; S.comps = 100; S.workerTarget = 4; assert.ok(w.apply(0, { type: 'build', building: 'turret', place: 'base' }).ok); assert.equal(S.metal, 500 - BUILDINGS.turret.metal); assert.ok(w.apply(0, { type: 'cancel_build' }).ok); assert.equal(S.metal, 500 - BUILDINGS.turret.metal * 0.25);
});
test('одновременно не больше двух строек, лишнее отклоняется с причиной', () => { const w = createMatch(levelDef(3), 1); w.sides[0].metal = 5000; w.sides[0].comps = 900; const b = (): string | undefined => w.apply(0, { type: 'build', building: 'turret', place: 'base' }).code; assert.equal(b(), undefined); assert.equal(b(), undefined); assert.equal(b(), 'twoSites'); });
test('нехватка энергии замедляет завод', () => { const w = createMatch(PROTOTYPE, 1); w.buildings.find((b) => b.side === 0 && b.type === 'power')!.dead = true; run(w, 40); assert.ok(w.sides[0].ratio <= 1); assert.ok(w.sides[0].supply < 200); });
test('лес закрывает обзор и прямой огонь, скалы и топь — нет', () => {
  const g = (t: number): Grid => { const a = new Uint8Array(N); for (let y = 10; y < 40; y++) for (let x = 30; x < 33; x++) a[y * W + x] = t; return new Grid(a); };
  assert.equal(g(FOREST).los(20, 25, 45, 25), false); assert.equal(g(ROCK).los(20, 25, 45, 25), true); assert.equal(g(SWAMP).los(20, 25, 45, 25), true);
  const seen = new Uint8Array(N); g(FOREST).reveal(seen, 20, 25, 24); assert.equal(seen[cellOf(40, 25)], 0); assert.equal(seen[cellOf(26, 25)], 1);
});
test('топь замедляет, тяжёлое шасси сильнее', () => {
  const dist = (t: number, d: 'infantry' | 'bulwark'): number => { const m = generateMap(1, 'flat', false); m.grid = new Grid(new Uint8Array(N).fill(t)); const w = new World({ map: m, seed: 1, fog: false, crystals: false, labRequired: false, arena: true, sides: [{}, {}] }), u = w.addUnit(0, TEMPLATES[d]!, 20, 30, ''); w.sides[0].plan = { ...DEFAULT_PLAN, waveSize: 1, retreatHp: 0 }; run(w, 8); return u.x - 20; };
  const a = dist(SWAMP, 'infantry') / dist(0, 'infantry'), b = dist(SWAMP, 'bulwark') / dist(0, 'bulwark'); assert.ok(a > 0.42 && a < 0.62, `среднее ${a.toFixed(2)}`); assert.ok(b > 0.32 && b < 0.5 && b < a, `тяжёлое ${b.toFixed(2)}`);
});
test('карты всех уровней связны проходами не уже шести клеток', () => { for (let n = 1; n <= 20; n++) { const L = levelDef(n), m = generateMap(L.seed, L.layout, L.crystals), f = floodWide(m.grid, m.hq[0]); assert.ok(nearSeen(f, m.hq[1]), `уровень ${n}: штаб`); for (const d of m.deposits) assert.ok(nearSeen(f, d), `уровень ${n}: месторождение`); assert.equal(m.deposits.some((d) => d.kind === 'crystal'), n >= 4); } });
test('кампания: параметры уровней совпадают с брифом', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => levelDef(n).income), [0.7, 0.85, 0.95, 1, 1.1, 1.05, 1.15]); assert.deepEqual([5, 6, 7].map((n) => levelDef(n).garrison), [2, 0, 3]); assert.deepEqual([6, 7].map((n) => levelDef(n).hqMul), [1.25, 1.25]);
  assert.equal(levelDef(9).income - levelDef(8).income > 0.049, true); assert.equal(levelDef(10).enemySecondFactory, false); assert.equal(levelDef(11).enemySecondFactory, true); assert.deepEqual(levelDef(1).enemyChassis, ['light']); assert.deepEqual([4, 5, 6].map((n) => levelDef(n).labRequired), [false, false, true]);
});
test('детали второго уровня на шестом уровне требуют лабораторию', () => { const w = createMatch(levelDef(6), 1), d = { ...TEMPLATES.nova! }; assert.equal(w.apply(0, { type: 'set_design', design: d }).ok, false); w.addBuilding(0, 'lab', w.map.pads[0]!, true, 0); assert.equal(w.apply(0, { type: 'set_design', design: d }).ok, true); });
test('туман: вражеские машины вне обзора не попадают в разведданные', () => { const w = createMatch(levelDef(1), 1); run(w, 20); assert.equal(w.sides[0].seen.size, 0); assert.equal(w.estimate(0).count, 0); const f = w.army(1)[0]!; assert.equal(w.sees(0, f.x, f.y), false); });
test('«ИИ против ИИ» без форы', () => { const w = createMatch(levelDef(7), 1, true); assert.equal(w.sides[0].income, w.sides[1].income); assert.equal(w.hq(0)!.maxHp, w.hq(1)!.maxHp); assert.equal(w.army(1).length, 0); });
test('бездействующий игрок проигрывает, а командир с теми же правилами выигрывает первый уровень', () => {
  const w = createMatch(levelDef(2), 3), foe = new Commander(1, 'balanced', 1, 4); w.sides[0].autoBatch = false; while (w.winner < 0 && w.time < 1500) { foe.update(w); w.step(); } assert.equal(w.winner, 1);
  assert.equal(playHeadless(1, 2).winner, 0);
});
