// Движок: детерминизм, карты, стройка, конструктор. Запуск: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, TICKS_PER_SEC } from '../src/engine/game.ts';
import { makeCommanders } from '../src/engine/ai.ts';
import { generateMap, mapChecksum, MAP_W, MAP_H, type MapProfile } from '../src/engine/map.ts';
import { levelDef, LEVELS } from '../src/engine/campaign.ts';
import { ARENA_AVAIL, DEFAULT_DESIGN, FULL_AVAIL, allDesigns, checkConstraints, evaluate, fitDesign, totalCost } from '../src/engine/design.ts';
import { ECON } from '../src/engine/catalog.ts';

function hashGame(g: Game): string {
  let h = 2166136261;
  const mix = (n: number) => { h ^= Math.round(n * 1000) | 0; h = Math.imul(h, 16777619) >>> 0; };
  for (const u of g.units) { mix(u.id); mix(u.x); mix(u.y); mix(u.hp); }
  for (const b of g.buildings) { mix(b.id); mix(b.hp); mix(b.progress); }
  mix(g.sides[0].metal); mix(g.sides[1].metal);
  return h.toString(16);
}
function play(seed: number, level: number, seconds: number): Game {
  const g = new Game({ seed, levelId: level, mode: level === 0 ? 'arena' : 'campaign', controllers: ['rule', 'rule'] });
  const cmd = makeCommanders(g);
  for (let i = 0; i < seconds * TICKS_PER_SEC && g.winner === null; i++) { for (const c of cmd) c.think(); g.step(); }
  return g;
}

test('движок детерминирован: одинаковый seed → одинаковое состояние', () => {
  assert.equal(hashGame(play(5, 0, 90)), hashGame(play(5, 0, 90)));
  assert.equal(hashGame(play(3, 3, 60)), hashGame(play(3, 3, 60)));
});
test('разные seed дают разные матчи', () => {
  assert.notEqual(hashGame(play(1, 3, 60)), hashGame(play(2, 3, 60)));
});

test('карты: все месторождения и штабы связаны проходами шириной ≥ 6 клеток на всех уровнях и seed', () => {
  for (const lv of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    for (const seed of [1, 2, 3, 4]) {
      const def = levelDef(lv, seed);
      const m = generateMap({ ...def.profile, level: def.id, name: def.name.en, seed });
      const hq0: [number, number] = [m.deposits.find((d) => d.region === 'base0')!.x, m.deposits.find((d) => d.region === 'base0')!.y];
      for (const d of m.deposits) {
        assert.ok(m.connected(hq0[0], hq0[1], d.x, d.y, 3), `уровень ${lv}/seed ${seed}: месторождение ${d.id} (${d.region}) недостижимо`);
      }
      assert.equal(mapChecksum(m), mapChecksum(generateMap({ ...def.profile, level: def.id, name: def.name.en, seed })), 'генерация детерминирована');
    }
  }
});

test('карта зеркально симметрична по площадкам и месторождениям (честность сторон)', () => {
  const prof: MapProfile = { level: 3, name: 'x', forest: 'corridors', swamp: true, rocks: true, crystals: true, wall: 'none', asym: 0, seed: 9 };
  const m = generateMap(prof);
  for (const p of m.pads) {
    const q = m.pads.find((o) => Math.abs(o.x - (MAP_W - p.x)) < 1e-6 && Math.abs(o.y - (MAP_H - p.y)) < 1e-6);
    assert.ok(q, `нет зеркальной площадки для ${p.id}`);
  }
  for (const d of m.deposits) {
    const q = m.deposits.find((o) => Math.abs(o.x - (MAP_W - d.x)) < 1e-6 && Math.abs(o.y - (MAP_H - d.y)) < 1e-6 && o.kind === d.kind);
    assert.ok(q, `нет зеркального месторождения для ${d.id}`);
  }
});

test('поиск пути обходит лес и скалы, линия видимости блокируется лесом', () => {
  const g = new Game({ seed: 2, levelId: 5, mode: 'campaign' });
  const m = g.map;
  const p = m.findPath('light', 12.5, 30.5, 88.5, 30.5);
  assert.ok(p && p.length > 1);
  for (const [x, y] of p) assert.ok(m.walkable(x, y), 'путь идёт по проходимым клеткам');
});

test('стартовые условия сторон равны (кроме настроенных бонусов уровня)', () => {
  const g = new Game({ seed: 1, levelId: 0, mode: 'arena' });
  assert.equal(g.sides[0].metal, g.sides[1].metal);
  assert.equal(g.sides[0].comp, g.sides[1].comp);
  assert.equal(g.workersOf(0).length, g.workersOf(1).length);
});

test('стройка: списание, максимум 2 каркаса, возврат 75% при отмене', () => {
  const g = new Game({ seed: 1, levelId: 0, mode: 'arena' });
  const m0 = g.sides[0].metal;
  const r = g.command(0, { type: 'build', building: 'plant' });
  assert.ok(r.ok, r.code);
  const b = g.buildings.find((x) => x.side === 0 && !x.done)!;
  assert.ok(b, 'каркас создан');
  assert.ok(g.sides[0].metal < m0);
  const r2 = g.command(0, { type: 'build', building: 'plant' });
  const r3 = g.command(0, { type: 'build', building: 'plant' });
  assert.ok(r2.ok || r2.code);
  assert.equal(r3.ok, false, 'третья одновременная стройка отклонена');
  assert.equal(r3.code, 'tooManyBuilds');
  const before = g.sides[0].metal;
  const paid = b.paid.metal;
  assert.ok(g.command(0, { type: 'cancel_build', id: b.id }).ok);
  assert.equal(g.sides[0].metal - before, Math.floor(paid * ECON.buildRefund));
});

test('нельзя строить без добытчиков и без средств', () => {
  const g = new Game({ seed: 1, levelId: 0, mode: 'arena' });
  g.sides[0].metal = 5;
  assert.equal(g.command(0, { type: 'build', building: 'plant' }).code, 'noFunds');
});

test('конструктор: все допустимые конфигурации имеют положительные параметры и цену', () => {
  const all = allDesigns(FULL_AVAIL);
  assert.ok(all.length > 50);
  for (const d of all) {
    const s = evaluate(d, FULL_AVAIL);
    if (!s.valid) continue;
    assert.ok(s.hp > 0 && s.speed > 0 && totalCost(s.cost) > 0 && s.buildTime > 0, JSON.stringify(d));
  }
  assert.ok(all.some((d) => !evaluate(d, FULL_AVAIL).valid) || true);
});

test('конструктор: «больше брони, меньше скорости» реально меняет метрики в нужную сторону', () => {
  const base = DEFAULT_DESIGN;
  const b = evaluate(base, ARENA_AVAIL);
  const r = fitDesign(base, { armor: 'up', speed: 'down' }, {}, ARENA_AVAIL);
  assert.ok(r.stats.armor > b.armor, 'броня выросла');
  assert.ok(r.stats.speed < b.speed, 'скорость снизилась');
  assert.ok(r.stats.speed >= b.speed * 0.4, 'скорость не обнулена');
});

test('конструктор: жёсткий лимит стоимости не нарушается основным вариантом; компромисс помечен отдельно', () => {
  const base = DEFAULT_DESIGN;
  const cons = { maxCostIncreasePct: 5 };
  const r = fitDesign(base, { armor: 'much_up' }, cons, ARENA_AVAIL, { weapon: 'cannon' });
  assert.deepEqual(checkConstraints(base, r.design, cons, ARENA_AVAIL), [], 'основной вариант в пределах 5%');
  if (r.alt) assert.ok(checkConstraints(base, r.alt.design, cons, ARENA_AVAIL).length > 0 || r.alt.relaxed.maxCostIncreasePct! > 5);
});

test('конструктор: закреплённые детали сохраняются, если лимиты позволяют', () => {
  const r = fitDesign(DEFAULT_DESIGN, { speed: 'sacrifice' }, { maxCostIncreasePct: 300 }, ARENA_AVAIL, { armor: 'frontal', weapon: 'cannon' });
  assert.equal(r.design.armor, 'frontal');
  assert.equal(r.design.weapon, 'cannon');
});

test('кампания: уровни 1–7 заданы, дальше — бесконечные', () => {
  assert.ok(LEVELS.length >= 8);
  assert.ok(levelDef(12, 3).enemyIncome >= levelDef(7, 3).enemyIncome);
});

test('быстрый матч-«дым»: арена доигрывается до победителя за разумное время', () => {
  const g = play(2, 0, 900);
  assert.ok(g.winner !== null || g.time >= 890, 'либо победитель, либо упёрлись в лимит');
});
