import test from 'node:test'; import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseReply } from '../src/agents/llm.ts';

/** Сетевой путь LLM проверяется на локальной заглушке: внешних вызовов нет. */
const listen = (s: Server): Promise<string> => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));
const text = async (r: IncomingMessage): Promise<string> => { let s = ''; for await (const c of r) s += c; return s; };
const seen: { auth: string | undefined; idem: unknown; body: { model: string; messages: { content: string }[] } }[] = []; let status = 200;
const llm = createServer(async (q, r) => { seen.push({ auth: q.headers.authorization, idem: q.headers['idempotency-key'], body: JSON.parse(await text(q)) }); r.writeHead(status, { 'Content-Type': 'application/json' }); r.end(status === 200 ? JSON.stringify({ choices: [{ message: { content: '{"say":"Ставлю пушку.","actions":[{"type":"modify_design","set":{"weapon":"cannon"}}]}' } }], usage: { prompt_tokens: 321, completion_tokens: 45 } }) : '{}'); });
process.env.LLM_BASE_URL = (await listen(llm)) + '/v1/'; process.env.LLM_MODEL = 'stub'; process.env.LLM_API_KEY = 'test-key';
const { handleApi, stopApi } = await import('../server/api.mjs' as string) as { handleApi: (q: unknown, r: unknown) => Promise<boolean>; stopApi: () => void };
const api = createServer((q, r) => { void handleApi(q, r).then((d) => { if (!d) r.writeHead(404).end(); }); }), base = await listen(api);
const post = (path: string, body: unknown): Promise<Response> => fetch(base + path, { method: 'POST', body: JSON.stringify(body) });
test.after(() => { llm.close(); api.close(); llm.closeAllConnections(); api.closeAllConnections(); stopApi(); });

test('прокси LLM передаёт промпт, возвращает токены и не раскрывает ключ', async () => {
  const r = await post('/api/llm', { requestId: 'abc', system: 'S', user: 'U' }), s = await r.text(), d = JSON.parse(s) as { text: string; tokensIn: number; tokensOut: number };
  assert.equal(r.status, 200); assert.equal(d.tokensIn, 321); assert.equal(d.tokensOut, 45); assert.equal(parseReply(d.text, 'engineer')?.actions[0]?.type, 'modify_design');
  assert.equal(seen[0]!.auth, 'Bearer test-key'); assert.equal(seen[0]!.idem, 'abc'); assert.equal(seen[0]!.body.model, 'stub'); assert.deepEqual(seen[0]!.body.messages.map((m) => m.content), ['S', 'U']); assert.equal(s.includes('test-key'), false);
});
test('ошибка поставщика превращается в 502', async () => { status = 500; assert.equal((await post('/api/llm', { system: '', user: '' })).status, 502); status = 200; });
test('неизвестный метод, GET и слишком большой запрос отклоняются', async () => { assert.equal((await post('/api/none', {})).status, 404); assert.equal((await fetch(base + '/api/llm')).status, 405); const r = await post('/api/llm', { system: 'x'.repeat(70000) }).then((v) => v.status, () => 413); assert.equal(r, 413); });
