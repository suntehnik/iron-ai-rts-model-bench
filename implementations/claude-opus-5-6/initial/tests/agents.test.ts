import test from 'node:test'; import assert from 'node:assert/strict';
import { parseActions } from '../src/sim/actions.ts';
import { levelDef, PROTOTYPE } from '../src/sim/levels.ts';
import { createMatch } from '../src/sim/match.ts';
import { Ledger } from '../src/agents/billing.ts';
import { FixtureClient, fixtureReply } from '../src/agents/fixtures.ts';
import { estTokens, parseReply, type LlmClient, type LlmRequest } from '../src/agents/llm.ts';
import { AgentManager, routeOrder } from '../src/agents/manager.ts';
import { brief, catalogText, systemPrompt } from '../src/agents/prompts.ts';
import { QUICK, STR, setLang, t } from '../src/ui/i18n.ts';
import { loadSettings } from '../src/ui/store.ts';
setLang('ru');
const req = (instruction: string, role: 'engineer' | 'tactician', lang: 'ru' | 'en' | 'it' = 'ru'): LlmRequest => ({ id: 'x', role, lang, kind: 'order', system: '', user: '', instruction, hints: { workers: 6, batch: 4, weapon: 'mg' } });
const mk = (client: LlmClient = new FixtureClient(0), limit = 30): AgentManager => new AgentManager(createMatch(PROTOTYPE, 1), 'ru', client, new Ledger(100, limit));

test('валидатор отбрасывает придуманные бонусы, детали и действия', () => {
  const r = parseActions([{ type: 'modify_design', set: { weapon: 'deathray', armorFront: 'heavy' }, damageBonus: 500 }, { type: 'win_game' }, { type: 'start_batch', count: 9999 }], 'engineer');
  assert.ok(r.errors.length >= 3); assert.equal(JSON.stringify(r.actions).includes('damageBonus'), false); assert.equal(JSON.stringify(r.actions).includes('deathray'), false); const b = r.actions.find((a) => a.type === 'start_batch'); assert.ok(b?.type === 'start_batch' && b.count <= 12);
  assert.equal(parseActions([{ type: 'set_plan', stance: 'advance' }], 'engineer').actions.length, 0); // чужая роль
  const p = parseActions([{ type: 'set_plan', retreatHp: 5, stance: 'fly' }], 'tactician').actions[0] as { retreatHp?: number; stance?: string }; assert.equal(p.retreatHp, 0.7); assert.equal(p.stance, undefined);
});
test('ответ модели разбирается с размышлениями и ограждениями, мусор — null', () => { const r = parseReply('<think>{"a":1}</think>```json\n{"say":"Есть {броня}","actions":[{"type":"start_batch","count":3}]}\n```', 'engineer'); assert.equal(r?.actions.length, 1); assert.equal(parseReply('извините', 'engineer'), null); assert.equal(parseReply('{"say":', 'engineer'), null); });
test('команда из брифа: броня, дальнобойная пушка и лимит цены', () => { const s = 'Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть'; assert.deepEqual(routeOrder(s), ['engineer']); const a = parseReply(fixtureReply(req(s, 'engineer')), 'engineer')!.actions[0]!; assert.ok(a.type === 'modify_design' && a.set?.weapon === 'longgun' && a.adjust?.armorFront === 1 && a.maxCostIncreasePct === 25); });
test('все быстрые приказы понимаются на трёх языках', () => { for (const [g, rows] of Object.entries(QUICK)) for (const r of rows) (['ru', 'en', 'it'] as const).forEach((l, i) => { const role = g === 'tactics' ? 'tactician' : 'engineer', p = parseReply(fixtureReply(req(r[i]!, role, l)), role); assert.deepEqual(routeOrder(r[i]!), [role], r[i]); assert.ok(p?.actions.length && p.actions[0]!.type !== 'clarify' && !p.errors.length, r[i]); }); });
test('приказ → подтверждение → новая партия', async () => {
  const m = mk(), w = m.world; await m.submit('Усиль переднюю броню и поставь дальнобойную пушку'); assert.ok(m.pending?.proposal); assert.equal(w.sides[0].design.weapon, 'mg', 'до подтверждения проект не меняется');
  await m.submit('да'); assert.equal(m.pending, null); assert.equal(w.sides[0].design.weapon, 'longgun'); assert.ok(w.sides[0].queue.some((q) => q.design.weapon === 'longgun')); assert.equal(m.ledger.use.engineer.calls, 1, '«да» не тратит монеты');
});
test('отмена и уточнение предложения', async () => { const m = mk(); await m.submit('Поставь пушку'); await m.submit('Добавь ещё лобовой брони'); assert.equal(m.pending?.proposal?.design.weapon, 'cannon'); assert.equal(m.pending?.proposal?.design.armorFront, 'heavy'); await m.submit('отмена'); assert.equal(m.pending, null); assert.equal(m.world.sides[0].design.weapon, 'mg'); });
test('противоречивое требование вызывает уточнение с вариантами', async () => { const m = mk(); await m.submit('Максимум брони, максимальная скорость и огромная дальность'); assert.ok(m.clarify && m.clarify.options.length >= 2); await m.submit(m.clarify!.options[0]!); assert.ok(m.pending); });
test('тактический приказ меняет план и отменяется', async () => { const m = mk(), P = m.world.sides[0]; const old = { ...P.plan }; await m.submit('Дальнобойная атака'); assert.equal(P.plan.distance, 'max'); m.undoPlan(); assert.deepEqual(P.plan, old); });
test('ошибка сервиса: монеты не списаны, повтор один, план действует', async () => { let n = 0; const m = mk({ name: 'http', complete: async () => { n++; throw new Error('сеть'); } }); const plan = { ...m.world.sides[0].plan }; await m.submit('Наступай'); assert.equal(n, 2); assert.equal(m.ledger.balance, 100); assert.equal(m.ledger.use.tactician.errors, 2); assert.deepEqual(m.world.sides[0].plan, plan); });
test('списание идемпотентно, лимит останавливает запросы', async () => { const l = new Ledger(10, 1); assert.ok(l.charge('a', 'asr', { seconds: 4 }) > 0); assert.equal(l.charge('a', 'asr', { seconds: 4 }), 0); l.charge('b', 'engineer', { tokensIn: 3000, tokensOut: 100 }); assert.equal(l.blocked(), 'limit'); const m = mk(undefined, 0.0001); await m.submit('Поставь пушку'); await m.submit('Поставь лазер'); assert.equal(m.ledger.use.engineer.calls, 1); assert.match(m.log.at(-1)!.text, /лимит/i); });
test('промпты укладываются в 4096 токенов на всех языках', () => { const w = createMatch(levelDef(7), 1); for (let i = 0; i < 4000; i++) w.step(); for (const l of ['ru', 'en', 'it'] as const) for (const r of ['engineer', 'tactician'] as const) { const n = estTokens(systemPrompt(r, l, r === 'engineer' ? catalogText(w, 0) : '') + brief(w, 0, r, l, ['a', 'b', 'c'], 'aggressive')); assert.ok(n < 3500, `${r}/${l}: ${n}`); } });
test('все строки переведены на три языка и подстановки совпадают', () => { for (const [k, r] of Object.entries(STR)) { assert.equal(r.length, 3, k); const v = r.map((s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join()); assert.ok(r.every((s) => s.length), k); assert.equal(v[0], v[1], k); assert.equal(v[0], v[2], k); } assert.equal(t('нет.такого'), 'нет.такого'); });
test('повреждённые настройки не ломают запуск', () => { assert.equal(loadSettings('{"lang":"xx","unlocked":"many","balance":-5}').unlocked, 1); assert.equal(loadSettings('не json').lang, 'ru'); assert.equal(loadSettings('{"unlocked":5}').unlocked, 5); });
test('живые формулировки: замены, описания врага и просьбы своими словами', () => {
  const first = (s: string, l: 'ru' | 'en' | 'it' = 'ru'): string => { const role = routeOrder(s)[0]!; let p = parseReply(fixtureReply(req(s, role, l)), role)!; if (p.handoff) p = parseReply(fixtureReply(req(s, p.handoff, l)), p.handoff)!; assert.deepEqual(p.errors, [], s); return JSON.stringify(p.actions); };
  const cases: [string, RegExp, RegExp?, ('en' | 'it')?][] = [
    ['Замени пушку на лазер', /"weapon":"laser"/, /cannon/], ['Замени колёса на гусеницы', /"drive":"tracks"/, /wheels/], ['Вместо пулемёта поставь огнемёт', /"weapon":"flamer"/, /"mg"/], ['Replace the cannon with a laser', /"weapon":"laser"/, /cannon/, 'en'], ['Sostituisci il cannone con il laser', /"weapon":"laser"/, /cannon/, 'it'],
    ['Враг использует огнемёты', /"distance":"max"/, /weapon/], ['У них артиллерия', /"formation":"spread"/, /weapon/], ['Против нас тяжёлые танки, что делать', /"weapon":"longgun"/, /"chassis":"heavy"/], ['Нас давят количеством', /"weapon":"flamer"/],
    ['Все переднюю броню и поставь дальнобойную пушку', /"armorFront":1/], ['Убери переднюю броню', /"armorFront":-1/],
    ['Больше урона', /"prefer":"firepower"/], ['Увеличь дальность', /"longgun"/], ['Сделай десять роботов', /"start_batch","count":10/], ['Назад на базу', /"stance":"retreat"/], ['Вперёд', /"stance":"advance"/], ['Построй две турели', /turret.*turret/], ['Make it tougher', /armorFront/, undefined, 'en'], ['Avanti', /"stance":"advance"/, undefined, 'it'],
  ];
  for (const [s, yes, no, l] of cases) { const a = first(s, l); assert.match(a, yes, s); if (no) assert.doesNotMatch(a, no, s); }
});
