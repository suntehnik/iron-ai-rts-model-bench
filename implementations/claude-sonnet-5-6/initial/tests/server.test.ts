// The local server: static files, offline speech recognition and the LLM proxy. The model
// upstream is a local stub returning a fixed reply, so nothing leaves the machine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { understood } from '../src/agents/parse.ts';

const PYTHON = process.env.FOUNDRY_PYTHON ?? (existsSync('/opt/web-game/venv/bin/python') ? '/opt/web-game/venv/bin/python' : 'python3');
const AUDIO = new URL('./fixtures/command-ru.wav', import.meta.url);

let upstream: Server;
let child: ChildProcess;
let base = '';
const seen: { auth?: string; body: any }[] = [];

const post = (path: string, body: BodyInit, headers: Record<string, string> = { 'X-Foundry': '1' }) =>
  fetch(base + path, { method: 'POST', headers, body });

before(async () => {
  upstream = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      seen.push({ auth: req.headers.authorization, body: JSON.parse(data) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '{"reply":"ok","actions":[]}' } }], usage: { prompt_tokens: 120, completion_tokens: 9 } }));
    });
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const site = mkdtempSync(join(tmpdir(), 'foundry-'));
  writeFileSync(join(site, 'index.html'), '<title>stub</title>');
  child = spawn(PYTHON, ['server/serve.py', '--port', '0', '--static', site], {
    env: { ...process.env, LLM_BASE_URL: `http://127.0.0.1:${(upstream.address() as any).port}/v1`, LLM_MODEL: 'stub', LLM_API_KEY: 'test-key', NO_PROXY: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  base = await new Promise<string>((resolve, reject) => {
    child.stdout!.on('data', (d) => {
      const m = String(d).match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) resolve(m[0]);
    });
    child.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
});

after(() => {
  child?.kill();
  upstream?.close();
});

test('health and static files', async () => {
  const health = await (await fetch(base + 'api/health')).json();
  assert.equal(health.llm, true);
  assert.ok(Array.isArray(health.asr));
  assert.match(await (await fetch(base)).text(), /stub/);
  assert.equal((await fetch(base + '../server/serve.py')).status, 404);
});

test('speech: the recorded Russian command becomes a usable order', async (t) => {
  const health = await (await fetch(base + 'api/health')).json();
  if (!health.asr.includes('ru')) return t.skip('Vosk or the Russian model is not installed');
  const res = await post('api/asr?lang=ru', readFileSync(AUDIO), { 'X-Foundry': '1', 'Content-Type': 'audio/wav' });
  assert.equal(res.status, 200);
  const data = await res.json();
  t.diagnostic(`free: "${data.free}"; game vocabulary: "${data.grammar}"`);
  assert.match(data.grammar, /броню/);
  assert.match(data.grammar, /пушку/);
  assert.ok(understood(data.grammar) >= 4);
});

test('speech: bad uploads are refused', async (t) => {
  const health = await (await fetch(base + 'api/health')).json();
  if (health.asr.includes('ru')) assert.equal((await post('api/asr?lang=ru', 'not a wav')).status, 400);
  else t.diagnostic('no speech model');
  assert.equal((await post('api/asr?lang=ru', new Uint8Array(2_100_000))).status, 413);
});

test('LLM proxy adds the key on the server and caches by request id', async () => {
  const body = JSON.stringify({ id: 'req-1', messages: [{ role: 'user', content: 'hi' }] });
  const a = await (await post('api/llm', body)).json();
  const b = await (await post('api/llm', body)).json();
  assert.deepEqual(a, b);
  assert.deepEqual([a.inputTokens, a.outputTokens], [120, 9]);
  assert.equal(seen.length, 1, 'a retry does not reach the paid service');
  assert.equal(seen[0].auth, 'Bearer test-key');
  assert.equal(seen[0].body.model, 'stub');
});

test('other sites cannot use the API', async () => {
  const body = JSON.stringify({ id: 'x', messages: [] });
  assert.equal((await post('api/llm', body, { 'Content-Type': 'text/plain' })).status, 403);
  const preflight = await fetch(base + 'api/llm', { method: 'OPTIONS' });
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
  assert.equal(seen.length, 1);
});
