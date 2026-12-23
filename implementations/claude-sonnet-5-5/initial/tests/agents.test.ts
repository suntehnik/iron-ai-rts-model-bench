// Агенты: NLU, реестр монет, фиксированный и HTTP-провайдеры (петлевой заглушечный сервер), i18n.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { interpret } from '../src/agents/nlu.ts';
import { Ledger, priceOf } from '../src/agents/ledger.ts';
import { DEFAULT_FIXTURES, FixedProvider, HttpProvider, OfflineProvider, parseModelJson, type AgentRequest } from '../src/agents/llm.ts';
import { DICT } from '../src/dict.ts';
import { LANGS, tl } from '../src/i18n.ts';
import { Game } from '../src/engine/game.ts';
import { AgentManager } from '../src/agents/manager.ts';

const req = (text: string, role: 'production' | 'tactics' = 'production', lang: 'ru' | 'en' | 'it' = 'ru'): AgentRequest => ({ role, text, lang, key: 'k-' + text, state: {} });

test('NLU: обязательные русские фразы из брифа распознаются в структурные действия', () => {
  const a = interpret('Больше брони, меньше скорости', 'ru').ops[0] as any;
  assert.equal(a.op, 'design');
  assert.equal(a.goals.armor, 'up');
  assert.equal(a.goals.speed, 'down');

  const b = interpret('Усиль переднюю броню и поставь дальнобойную пушку, но скорость можно потерять и не дороже, чем на 25%', 'ru').ops[0] as any;
  assert.equal(b.op, 'design');
  assert.equal(b.parts.armor, 'frontal');
  assert.equal(b.parts.weapon, 'cannon');
  assert.equal(b.constraints.maxCostIncreasePct, 25);

  const c = interpret('Наступай', 'ru').ops[0] as any;
  assert.equal(c.op, 'tactic');
  assert.equal(c.rule.stance, 'advance');

  const d = interpret('Дальнобойная атака', 'ru').ops[0] as any;
  assert.equal(d.op, 'tactic');
  assert.equal(d.rule.range, 'long');
});
test('NLU: английский и итальянский', () => {
  assert.equal((interpret('more armor, less speed', 'en').ops[0] as any).op, 'design');
  assert.equal((interpret('attack!', 'en').ops.some((o) => o.op === 'tactic')), true);
  assert.equal((interpret('più armatura, meno velocità', 'it').ops[0] as any).op, 'design');
  const it1 = interpret('attacco a lunga distanza', 'it').ops;
  assert.deepEqual(it1.map((o) => o.op), ['tactic'], 'не должно порождать правку конструкции');
  assert.equal((interpret('fai 5 robot', 'it').ops[0] as any).count, 5);
  assert.equal((interpret('armatura più forte e un cannone', 'it').ops[0] as any).goals.armor, 'up');
  assert.deepEqual(interpret('long range attack', 'en').ops.map((o) => o.op), ['tactic']);
});
test('NLU: бессмыслица не порождает действий', () => {
  assert.equal(interpret('абракадабра фыва', 'ru').ops.length, 0);
  assert.equal(interpret('', 'ru').ops.length, 0);
});
test('NLU: подтверждение и отмена', () => {
  assert.equal(interpret('подтверждаю', 'ru').ops[0].op, 'confirm');
  assert.equal(interpret('отмена', 'ru').ops[0].op, 'cancel');
});

test('реестр: тарифы, идемпотентность, лимит матча, баланс', () => {
  const l = new Ledger(10, 1);
  const r1 = l.charge({ service: 'llmProd', key: 'a', inTokens: 1000, outTokens: 1000 });
  assert.ok(r1.ok && !r1.duplicate);
  assert.ok(Math.abs(r1.coins - priceOf({ inTokens: 1000, outTokens: 1000 })) < 1e-12);
  const spent = l.spent;
  const r2 = l.charge({ service: 'llmProd', key: 'a', inTokens: 1000, outTokens: 1000 });
  assert.ok(r2.ok && r2.duplicate, 'повтор с тем же ключом не списывается');
  assert.equal(l.spent, spent);
  const r3 = l.charge({ service: 'asr', key: 'b', seconds: 100 });
  assert.equal(r3.ok, false, 'лимит матча 1 монета — 2 монеты ASR отклонены');
  assert.equal(Object.values(l.usage).reduce((s, u) => s + u.coins, 0), l.spent);
  l.resetMatch();
  assert.equal(l.spent, 0);
  assert.ok(Math.abs(l.balance - 9.8) < 1e-9, 'сброс матча обнуляет траты матча, но потраченный баланс не возвращается');
});

test('FixedProvider: фиксированные ответы, сбои для повторов', async () => {
  const p = new FixedProvider(DEFAULT_FIXTURES, 0);
  const r = await p.complete(req('Больше брони, меньше скорости'));
  assert.equal(r.ops[0].op, 'design');
  assert.ok(r.inTokens > 0 && r.outTokens > 0);
  const u = await p.complete(req('Сделай что-нибудь непонятное'));
  assert.equal(u.ops.length, 0);
  assert.ok(u.question);
  p.failNext = 1;
  await assert.rejects(() => p.complete(req('Наступай', 'tactics')));
  assert.equal((await p.complete(req('Наступай', 'tactics'))).ops[0].op, 'tactic');
});

test('OfflineProvider и FixedProvider дают совместимые структурные действия', async () => {
  const o = await new OfflineProvider().complete(req('Больше брони, меньше скорости'));
  assert.equal(o.ops[0].op, 'design');
});

test('parseModelJson: ограждения кода, мусор вокруг, неизвестные поля отбрасываются', () => {
  const r = parseModelJson('Конечно!\n```json\n{"say":"ок","actions":[{"op":"batch","count":3},{"bad":1},"x"]}\n```');
  assert.equal(r.say, 'ок');
  assert.equal(r.ops.length, 1);
  assert.throws(() => parseModelJson('нет json'));
});

test('HttpProvider: OpenAI-совместимый ответ локального заглушечного сервера', async () => {
  const seen: any[] = [];
  const srv = http.createServer((rq, rs) => {
    let body = '';
    rq.on('data', (c) => (body += c));
    rq.on('end', () => {
      seen.push(JSON.parse(body));
      rs.setHeader('Content-Type', 'application/json');
      rs.end(JSON.stringify({ choices: [{ message: { content: '{"say":"Готово","actions":[{"op":"design","goals":{"armor":"up"}}]}' } }], usage: { prompt_tokens: 321, completion_tokens: 12 } }));
    });
  });
  await new Promise<void>((res) => srv.listen(0, '127.0.0.1', res));
  const port = (srv.address() as { port: number }).port;
  try {
    const p = new HttpProvider(`http://127.0.0.1:${port}/v1`, 'test-model');
    const r = await p.complete(req('Больше брони'));
    assert.equal(r.ops[0].op, 'design');
    assert.equal(r.inTokens, 321);
    assert.equal(seen[0].model, 'test-model');
    assert.match(seen[0].messages[0].content, /JSON/i);
  } finally {
    srv.close();
  }
});

test('менеджер: предложение требует подтверждения; движок не меняется до confirm', async () => {
  const g = new Game({ seed: 1, levelId: 0, mode: 'arena' });
  const led = new Ledger(100, 30);
  const m = new AgentManager(g, led, new FixedProvider(DEFAULT_FIXTURES, 0), 'ru');
  m.rateScale = 0;
  const before = JSON.stringify(m.activeDesign);
  await m.submit('Больше брони, меньше скорости');
  assert.ok(m.proposal, 'есть предложение');
  assert.equal(JSON.stringify(m.activeDesign), before, 'активная конструкция не изменилась до подтверждения');
  m.accept();
  assert.notEqual(JSON.stringify(m.activeDesign), before);
  assert.ok(led.spent > 0);
});

test('i18n: все статические ключи, используемые в коде, есть во всех трёх языках', () => {
  const root = path.resolve(import.meta.dirname, '../src');
  const files: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.ts') && !p.endsWith('dict.ts')) files.push(p); } };
  walk(root);
  const missing = new Set<string>();
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\b(?:t|tl|T|this\.T|m\.T|tr)\(\s*'([a-zA-Z0-9_.]+)'/g)) {
      const k = m[1];
      if (k.endsWith('.')) continue;
      if (!DICT[k]) missing.add(k);
    }
  }
  assert.deepEqual([...missing], [], 'ключи без перевода: ' + [...missing].join(', '));
  for (const [k, e] of Object.entries(DICT)) for (const l of LANGS) assert.ok(e[l] && e[l].trim().length > 0, `пустой перевод ${k}/${l}`);
  assert.notEqual(tl('title.sub', 'ru'), tl('title.sub', 'en'));
});
