// Локальный API игры: распознавание (Vosk), синтез (espeak-ng) и прокси к LLM. Без внешних зависимостей.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const env = process.env;
const PY = env.VOSK_PYTHON ?? '/opt/web-game/venv/bin/python';
const LANGS = ['ru', 'en', 'it'];
const LLM = { url: (env.LLM_BASE_URL ?? '').replace(/\/+$/, ''), key: env.LLM_API_KEY ?? '', model: env.LLM_MODEL ?? '' };

let worker = null, seq = 0, ready = null;
const waiting = new Map();
/** Процесс распознавателя один на сервер и поднимается при первом обращении: модель грузится около секунды. */
function asr() {
  if (worker) return ready;
  ready = new Promise((ok) => {
    if (!existsSync(PY)) return ok([]);
    const p = spawn(PY, [fileURLToPath(new URL('./asr_worker.py', import.meta.url))], { stdio: ['pipe', 'pipe', 'ignore'] });
    worker = p;
    const fail = () => { worker = null; ok([]); for (const w of waiting.values()) w.bad(new Error('распознаватель остановлен')); waiting.clear(); };
    p.on('error', fail); p.on('exit', fail); p.stdin.on('error', () => {});
    createInterface({ input: p.stdout }).on('line', (l) => {
      let m; try { m = JSON.parse(l); } catch { return; }
      if (m.ready) return ok(m.ready);
      const w = waiting.get(m.id); if (!w) return;
      waiting.delete(m.id); m.error ? w.bad(new Error(m.error)) : w.ok(m);
    });
  });
  return ready;
}
async function recognize(lang, wav) {
  const langs = await asr();
  if (!langs.includes(lang)) throw new Error('распознавание недоступно');
  const id = ++seq;
  return new Promise((ok, bad) => {
    const t = setTimeout(() => { waiting.delete(id); bad(new Error('таймаут распознавания')); }, 20000);
    waiting.set(id, { ok: (v) => { clearTimeout(t); ok(v); }, bad: (e) => { clearTimeout(t); bad(e); } });
    worker.stdin.write(JSON.stringify({ id, lang, wav: wav.toString('base64') }) + '\n');
  });
}
let espeak = null;
const hasEspeak = () => (espeak ??= new Promise((ok) => { const p = spawn('espeak-ng', ['--version'], { stdio: 'ignore' }); p.on('error', () => ok(false)); p.on('exit', (c) => ok(c === 0)); }));
const speak = (lang, text) => new Promise((ok, bad) => {
  const p = spawn('espeak-ng', ['-v', lang === 'en' ? 'en-us' : lang, '-s', '165', '-p', '62', '--stdin', '--stdout'], { stdio: ['pipe', 'pipe', 'ignore'] }), out = [];
  p.stdout.on('data', (d) => out.push(d)); p.on('error', bad); p.on('exit', (c) => (c === 0 ? ok(fixWav(Buffer.concat(out))) : bad(new Error('espeak-ng: код ' + c))));
  p.stdin.on('error', () => {}); p.stdin.end(text);
});
/** espeak-ng пишет в поток WAV с фиктивной длиной; проставляем настоящую, иначе браузер ошибается с длительностью. */
const fixWav = (b) => { if (b.length > 44) { b.writeUInt32LE(b.length - 8, 4); const d = b.indexOf('data', 12, 'latin1'); if (d > 0) b.writeUInt32LE(b.length - d - 8, d + 4); } return b; };
const body = (req, max) => new Promise((ok, bad) => { const c = []; let n = 0; req.on('data', (d) => { n += d.length; if (n > max) { bad(Object.assign(new Error('слишком большой запрос'), { status: 413 })); req.destroy(); } else c.push(d); }); req.on('end', () => ok(Buffer.concat(c))); req.on('error', bad); });
const json = (res, code, v) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(v)); };

/** Возвращает true, если запрос обработан. */
export async function handleApi(req, res) {
  const u = new URL(req.url, 'http://localhost');
  if (!u.pathname.startsWith('/api/')) return false;
  try {
    const lang = LANGS.includes(u.searchParams.get('lang')) ? u.searchParams.get('lang') : 'ru';
    if (u.pathname === '/api/health') json(res, 200, { asr: await asr(), tts: await hasEspeak(), llm: { configured: !!(LLM.url && LLM.model), model: LLM.model || null } });
    else if (req.method !== 'POST') json(res, 405, { error: 'нужен POST' });
    else if (u.pathname === '/api/asr') { const t = Date.now(), r = await recognize(lang, await body(req, 2_000_000)); json(res, 200, { text: r.text, seconds: r.sec, ms: Date.now() - t }); }
    else if (u.pathname === '/api/tts') {
      const text = String(JSON.parse(await body(req, 8000)).text ?? '').slice(0, 400);
      if (!text.trim() || !(await hasEspeak())) return json(res, 503, { error: 'синтез недоступен' }), true;
      const wav = await speak(lang, text); res.writeHead(200, { 'Content-Type': 'audio/wav' }); res.end(wav);
    } else if (u.pathname === '/api/llm') await llm(req, res);
    else json(res, 404, { error: 'нет такого метода' });
  } catch (e) { if (!res.headersSent) json(res, e.status ?? 502, { error: String(e.message ?? e).slice(0, 200) }); }
  return true;
}
/** Прокси к OpenAI-совместимому API: ключ остаётся на сервере, наружу уходит только текст промпта. */
async function llm(req, res) {
  if (!LLM.url || !LLM.model) return json(res, 503, { error: 'LLM не настроена: задайте LLM_BASE_URL и LLM_MODEL' });
  const q = JSON.parse(await body(req, 60_000)), t = Date.now(), ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 25000);
  res.on('close', () => ctl.abort());
  try {
    const r = await fetch(LLM.url + '/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', ...(LLM.key ? { Authorization: 'Bearer ' + LLM.key } : {}), 'Idempotency-Key': String(q.requestId ?? '').slice(0, 64) },
      body: JSON.stringify({ model: LLM.model, messages: [{ role: 'system', content: String(q.system ?? '') }, { role: 'user', content: String(q.user ?? '') }], max_tokens: 500, temperature: 0.2, response_format: { type: 'json_object' } }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return json(res, 502, { error: 'LLM ответила кодом ' + r.status });
    json(res, 200, { text: d.choices?.[0]?.message?.content ?? '', tokensIn: d.usage?.prompt_tokens ?? 0, tokensOut: d.usage?.completion_tokens ?? 0, ms: Date.now() - t });
  } finally { clearTimeout(timer); }
}
export const stopApi = () => { worker?.kill(); };
