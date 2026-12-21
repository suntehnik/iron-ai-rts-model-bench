// Robot Front server: static SPA + /api/health + /api/asr (vosk worker) + /api/llm (OpenAI-compatible proxy).
// Plain node, no dependencies. Never logs API keys or request bodies.
//
// Env: PORT (8787), HOST (127.0.0.1), STATIC_DIR (<repo>/dist),
//      LLM_BASE_URL, LLM_API_KEY, LLM_MODEL, LLM_TIMEOUT_MS (25000), LLM_JSON_MODE=1 (send response_format json_object),
//      ASR_PYTHON (/opt/web-game/venv/bin/python), ASR_WARM (default "ru"; comma list or "none"), ASR_TIMEOUT_MS (30000).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};
const LANGS = ['ru', 'en', 'it'];
const MAX_PCM_BYTES = 16000 * 2 * 20; // 20 s of 16 kHz s16le (client caps at 15 s)
const MAX_LLM_BODY = 256 * 1024;
const LLM_DEDUPE_TTL_MS = 120_000;

// ---------------------------------------------------------------- ASR worker
export class AsrWorker {
  constructor({ python, script, timeoutMs = 30000, warm = ['ru'] }) {
    this.python = python; this.script = script; this.timeoutMs = timeoutMs; this.warm = warm;
    this.proc = null; this.ready = null; this.langs = []; this.queue = []; this.current = null;
    this.nextId = 1; this.restarts = 0; this.lastError = null; this.closed = false; this.buf = '';
  }

  get available() { return this.langs.length > 0 || (this.proc !== null && !this.lastError); }

  start() {
    if (this.proc || this.closed) return this.ready;
    this.buf = ''; this.gotReady = false;
    let proc;
    try {
      proc = spawn(this.python, [this.script], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      this.lastError = String(e.message || e);
      this.ready = Promise.resolve(false);
      return this.ready;
    }
    this.proc = proc;
    let resolveReady;
    this.ready = new Promise((r) => { resolveReady = r; });
    this._resolveReady = resolveReady;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (d) => this._onData(d));
    proc.stderr.on('data', () => { /* vosk logs: ignore */ });
    proc.stdin.on('error', () => { /* handled by exit */ });
    proc.on('error', (e) => { this.lastError = String(e.message || e); this._onExit(proc); });
    proc.on('exit', () => this._onExit(proc));
    return this.ready;
  }

  _onData(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.ready) {
        this.langs = msg.langs || []; this.lastError = null; this.gotReady = true;
        this._resolveReady?.(true);
        for (const l of this.warm) if (this.langs.includes(l)) this.proc?.stdin.write(JSON.stringify({ id: 0, cmd: 'warm', lang: l }) + '\n');
        this._pump();
      } else if (this.current && msg.id === this.current.id) {
        const job = this.current; this.current = null; clearTimeout(job.timer);
        if (msg.ok) job.resolve(msg); else job.reject(new Error(msg.error || 'asr failed'));
        this._pump();
      }
    }
  }

  _onExit(proc) {
    if (this.proc !== proc) return;
    this.proc = null; this.restarts++;
    this._resolveReady?.(false);
    if (!this.lastError && !this.closed) this.lastError = 'asr worker exited';
    const job = this.current; this.current = null;
    if (job) { clearTimeout(job.timer); job.reject(new Error('asr worker died')); }
    // restart lazily on next request (avoid crash loops); pending jobs trigger a restart now
    if (this.queue.length && !this.closed) {
      if (this.gotReady) this.start();
      else { for (const j of this.queue) j.reject(new Error('asr unavailable: ' + this.lastError)); this.queue = []; }
    }
  }

  _pump() {
    if (this.current || !this.queue.length || !this.proc || !this.langs.length) return;
    const job = this.queue.shift();
    this.current = job;
    job.timer = setTimeout(() => {
      if (this.current !== job) return;
      job.reject(new Error('asr timeout'));
      this.current = null;
      this.lastError = 'asr timeout';
      this.proc?.kill('SIGKILL'); // exit handler restarts if more work is queued
    }, this.timeoutMs);
    try {
      this.proc.stdin.write(JSON.stringify({ id: job.id, lang: job.lang, b64: job.pcm.toString('base64') }) + '\n');
    } catch (e) {
      clearTimeout(job.timer); this.current = null; job.reject(e);
    }
  }

  /** Recognise a 16 kHz mono s16le buffer. Requests are queued and run one at a time. */
  async transcribe(pcm, lang) {
    if (this.closed) throw new Error('asr closed');
    if (!this.proc) this.start();
    const ok = await this.ready;
    if (!ok) throw new Error('asr unavailable: ' + (this.lastError || 'worker failed to start'));
    if (!this.langs.includes(lang)) throw new Error('asr model missing for ' + lang);
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, lang, pcm, resolve, reject, timer: null });
      this._pump();
    });
  }

  close() {
    this.closed = true;
    for (const j of this.queue) j.reject(new Error('asr closed'));
    this.queue = [];
    if (this.proc) { try { this.proc.stdin.end(JSON.stringify({ cmd: 'exit' }) + '\n'); } catch { /* ignore */ } const p = this.proc; setTimeout(() => p.kill('SIGKILL'), 500).unref(); }
  }
}

// ---------------------------------------------------------------- helpers
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0; let done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > limit) { done = true; reject(Object.assign(new Error('body too large'), { status: 413 })); req.resume(); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
  });
}

function sendJson(res, status, obj, extra = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', ...extra });
  res.end(body);
}

function llmConfig(env) {
  const baseUrl = (env.LLM_BASE_URL || '').trim().replace(/\/+$/, '');
  const model = (env.LLM_MODEL || '').trim();
  const apiKey = (env.LLM_API_KEY || '').trim();
  return { baseUrl, model, apiKey, configured: Boolean(baseUrl && model), timeoutMs: Number(env.LLM_TIMEOUT_MS) || 25000, jsonMode: env.LLM_JSON_MODE === '1' };
}

function validateLlmRequest(r) {
  if (!r || typeof r !== 'object') return 'body must be an object';
  if (r.agent !== 'engineer' && r.agent !== 'commander') return 'agent must be engineer|commander';
  if (!LANGS.includes(r.lang)) return 'lang must be ru|en|it';
  if (typeof r.system !== 'string' || typeof r.user !== 'string') return 'system and user must be strings';
  if (typeof r.requestId !== 'string' || !r.requestId || r.requestId.length > 100) return 'requestId required';
  if (!Number.isFinite(r.maxTokens) || r.maxTokens < 1) return 'maxTokens must be a positive number';
  return null;
}

async function callUpstream(cfg, r) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  try {
    const payload = {
      model: cfg.model,
      messages: [{ role: 'system', content: r.system }, { role: 'user', content: r.user }],
      max_tokens: Math.min(Math.floor(r.maxTokens), 2000),
      temperature: 0.2,
      stream: false,
    };
    if (cfg.jsonMode) payload.response_format = { type: 'json_object' };
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;
    const resp = await fetch(cfg.baseUrl + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(payload), signal: ctrl.signal });
    const raw = await resp.text();
    if (!resp.ok) {
      const err = new Error(`upstream HTTP ${resp.status}`); err.status = 502; err.detail = raw.slice(0, 300).replace(cfg.apiKey || '\u0000', '***'); throw err;
    }
    let data;
    try { data = JSON.parse(raw); } catch { const e = new Error('upstream returned non-JSON'); e.status = 502; throw e; }
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string') { const e = new Error('upstream response has no message content'); e.status = 502; throw e; }
    const u = data.usage || {};
    const inputTokens = Number.isFinite(u.prompt_tokens) ? u.prompt_tokens : Math.ceil((r.system.length + r.user.length) / 3.5);
    const outputTokens = Number.isFinite(u.completion_tokens) ? u.completion_tokens : Math.ceil(text.length / 3.5);
    return { text, inputTokens, outputTokens, latencyMs: Date.now() - t0, provider: 'proxy:' + cfg.model };
  } catch (e) {
    if (e?.name === 'AbortError') { const err = new Error('upstream timeout'); err.status = 504; throw err; }
    if (!e.status) { e.status = 502; e.message = 'upstream unreachable: ' + (e.cause?.code || e.message); }
    throw e;
  } finally { clearTimeout(timer); }
}

// ---------------------------------------------------------------- server
export function createApp(opts = {}) {
  const env = opts.env || process.env;
  const staticDir = path.resolve(opts.staticDir || env.STATIC_DIR || path.join(ROOT, 'dist'));
  const warmEnv = (env.ASR_WARM ?? 'ru').trim();
  const asr = opts.asr || new AsrWorker({
    python: env.ASR_PYTHON || (fs.existsSync('/opt/web-game/venv/bin/python') ? '/opt/web-game/venv/bin/python' : 'python3'),
    script: path.join(ROOT, 'tools', 'asr_worker.py'),
    timeoutMs: Number(env.ASR_TIMEOUT_MS) || 30000,
    warm: warmEnv === 'none' || !warmEnv ? [] : warmEnv.split(',').map((s) => s.trim()),
  });
  const llmCfg = llmConfig(env);
  const inflight = new Map(); // requestId -> {promise, at, result}

  async function handleAsr(req, res, url) {
    const lang = url.searchParams.get('lang') || 'ru';
    if (!LANGS.includes(lang)) return sendJson(res, 400, { error: 'lang must be ru|en|it' });
    const body = await readBody(req, MAX_PCM_BYTES);
    if (body.length < 3200) return sendJson(res, 400, { error: 'audio too short (need 16 kHz mono s16le PCM)' });
    const pcm = body.length % 2 ? body.subarray(0, body.length - 1) : body;
    try {
      const r = await asr.transcribe(pcm, lang);
      sendJson(res, 200, { text: r.text, ms: r.ms, audioSec: r.audioSec });
    } catch (e) {
      sendJson(res, String(e.message).startsWith('asr unavailable') || String(e.message).includes('model missing') ? 503 : 500, { error: String(e.message) });
    }
  }

  async function handleLlm(req, res) {
    if (!llmCfg.configured) return sendJson(res, 503, { error: 'LLM is not configured on the server: set LLM_BASE_URL, LLM_MODEL (and LLM_API_KEY). Use the offline fixtures provider instead.' });
    const body = await readBody(req, MAX_LLM_BODY);
    let r;
    try { r = JSON.parse(body.toString('utf8')); } catch { return sendJson(res, 400, { error: 'invalid JSON' }); }
    const bad = validateLlmRequest(r);
    if (bad) return sendJson(res, 400, { error: bad });
    const now = Date.now();
    for (const [k, v] of inflight) if (now - v.at > LLM_DEDUPE_TTL_MS) inflight.delete(k);
    let entry = inflight.get(r.requestId);
    const replay = Boolean(entry);
    if (!entry) {
      entry = { at: now, promise: callUpstream(llmCfg, r) };
      inflight.set(r.requestId, entry);
      entry.promise.catch(() => inflight.delete(r.requestId)); // failures are retryable under the same id
    }
    try {
      const out = await entry.promise;
      sendJson(res, 200, replay ? { ...out, cached: true } : out);
    } catch (e) {
      sendJson(res, e.status || 502, { error: e.message, detail: e.detail });
    }
  }

  function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method not allowed' });
    let rel;
    try { rel = decodeURIComponent(url.pathname); } catch { return sendJson(res, 400, { error: 'bad path' }); }
    if (rel.includes('\0')) return sendJson(res, 400, { error: 'bad path' });
    let file = path.join(staticDir, path.normalize('/' + rel));
    if (!file.startsWith(staticDir)) return sendJson(res, 403, { error: 'forbidden' });
    let st = null;
    try { st = fs.statSync(file); if (st.isDirectory()) { file = path.join(file, 'index.html'); st = fs.statSync(file); } } catch { st = null; }
    if (!st) {
      if (path.extname(rel)) return sendJson(res, 404, { error: 'not found' });
      file = path.join(staticDir, 'index.html'); // SPA fallback
      try { st = fs.statSync(file); } catch { return sendJson(res, 404, { error: 'not found (is the app built? run npm run build)' }); }
    }
    const ext = path.extname(file).toLowerCase();
    const hashed = /[.-][A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(path.basename(file)) && file.includes(path.sep + 'assets' + path.sep);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size,
      'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const run = async () => {
      if (url.pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          asr: { available: asr.available, languages: asr.langs.length ? asr.langs : LANGS, ready: asr.langs.length > 0, restarts: asr.restarts, error: asr.lastError },
          llm: { mode: llmCfg.configured ? 'proxy' : 'unconfigured', model: llmCfg.configured ? llmCfg.model : null },
        });
      }
      if (url.pathname === '/api/asr') return req.method === 'POST' ? handleAsr(req, res, url) : sendJson(res, 405, { error: 'POST only' });
      if (url.pathname === '/api/llm') return req.method === 'POST' ? handleLlm(req, res) : sendJson(res, 405, { error: 'POST only' });
      if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'unknown endpoint' });
      return serveStatic(req, res, url);
    };
    run().catch((e) => {
      if (!res.headersSent) sendJson(res, e.status || 500, { error: e.status ? e.message : 'internal error' });
      else res.end();
    });
  });
  server.requestTimeout = 60000;
  server.headersTimeout = 15000;
  return { server, asr, staticDir };
}

/** Start listening; resolves with {server, port, asr, close()}. Port 0 picks a free one. */
export async function startServer(opts = {}) {
  const env = opts.env || process.env;
  const app = createApp(opts);
  const host = opts.host || env.HOST || '127.0.0.1';
  const rawPort = opts.port ?? env.PORT;
  const port = rawPort === undefined || rawPort === '' ? 8787 : Number(rawPort);
  await new Promise((resolve, reject) => { app.server.once('error', reject); app.server.listen(port, host, resolve); });
  app.asr.start?.();
  return {
    ...app, host, port: app.server.address().port,
    close: () => new Promise((resolve) => { app.asr.close?.(); app.server.close(() => resolve()); app.server.closeAllConnections?.(); }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await startServer();
  console.log(`robot-front server: http://${s.host}:${s.port}  static=${s.staticDir}  llm=${llmConfig(process.env).configured ? 'proxy' : 'unconfigured'}`);
  const stop = () => { s.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
