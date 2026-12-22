import test from 'node:test'; import assert from 'node:assert/strict';
import { PARTS, SLOTS, type Design } from '../src/sim/catalog.ts';
import { TEMPLATES } from '../src/sim/commander.ts';
import { DEFAULT_DESIGN, FREE_RULES, computeStats, isValid, resolveDesign, type DesignRules } from '../src/sim/design.ts';
import { trial } from '../src/sim/match.ts';
import { Rng } from '../src/sim/rng.ts';
const T1: DesignRules = { ...FREE_RULES, tier2: false };

test('каталог содержит обязательный набор прототипа', () => {
  const ids = (s: keyof typeof PARTS): string[] => PARTS[s].map((p) => p.id);
  assert.ok(['light', 'heavy'].every((x) => ids('chassis').includes(x))); assert.ok(ids('armorFront').length >= 3); assert.ok(['flamer', 'longgun'].every((x) => ids('weapon').includes(x))); assert.ok(ids('drive').length >= 2);
});
test('броня и дальнобойная пушка делают машину медленнее и дороже', () => {
  const p = resolveDesign(DEFAULT_DESIGN, { set: { weapon: 'longgun' }, adjust: { armorFront: 1 } }, T1)!;
  assert.equal(p.design.weapon, 'longgun'); assert.equal(p.design.armorFront, 'heavy'); assert.ok(p.speedPct < 0); assert.ok(p.costPct > 0); assert.ok(p.stats.range > p.before.range); assert.ok(isValid(p.design, T1));
});
test('лимит цены соблюдается либо явно отмечен', () => {
  for (const d of Object.values(TEMPLATES)) { if (!isValid(d, T1)) continue; const p = resolveDesign(d, { adjust: { armorFront: 1, weapon: 1 }, maxCostIncreasePct: 25 }, T1); if (p) assert.ok(p.costPct <= 25.01 || p.costLimitMissed, JSON.stringify(p.design)); }
});
test('решатель никогда не возвращает недопустимый проект (400 случайных запросов)', () => {
  const r = new Rng(5); let n = 0;
  for (let i = 0; i < 400; i++) {
    const base = r.pick(Object.values(TEMPLATES).filter((d) => isValid(d, T1))), set: Partial<Design> = {}, adjust: Partial<Record<(typeof SLOTS)[number], number>> = {};
    for (let k = r.int(1, 3); k > 0; k--) { const s = r.pick(SLOTS); if (r.chance(0.6)) set[s] = r.pick(PARTS[s]).id; else adjust[s] = r.chance(0.5) ? 1 : -1; }
    const p = resolveDesign(base, { set, adjust, maxCostIncreasePct: r.chance(0.3) ? r.int(0, 50) : null, minSpeedPct: r.chance(0.3) ? r.int(50, 110) : null }, T1);
    if (!p) continue; n++; assert.ok(isValid(p.design, T1), JSON.stringify([set, adjust, p.design]));
  }
  assert.ok(n > 320, `предложений ${n}`);
});
test('решатель не меняет числа деталей: статы равны расчёту движка', () => { const p = resolveDesign(TEMPLATES.infantry!, { adjust: { armorSide: 1 } }, T1)!; assert.deepEqual(p.stats, computeStats(p.design, false)); });
test('нет единственной лучшей конструкции: у каждой модели первого уровня есть контрмодель', () => {
  const list = Object.entries(TEMPLATES).filter(([, d]) => isValid(d, T1));
  for (const [n, d] of list) assert.ok(list.some(([m, e]) => m !== n && [3, 9, 27].reduce((s, q) => s + trial(d, e, 2400, q).score, 0) < 0.15), `${n} выигрывает у всех`);
});
test('контрмодель заметно меняет исход боя при равном бюджете', () => {
  const s = (a: Design, b: Design): number => [1, 2, 3].reduce((n, q) => n + trial(a, b, 2400, q).score, 0) / 3;
  const foe = TEMPLATES.bulwark!, old = s(DEFAULT_DESIGN, foe), next = resolveDesign(DEFAULT_DESIGN, { set: { weapon: 'longgun', chassis: 'medium' } }, T1)!;
  assert.ok(old < 0 && s(next.design, foe) > old + 0.4);
});
