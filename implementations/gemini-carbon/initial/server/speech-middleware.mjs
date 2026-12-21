import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PYTHON_BIN = fs.existsSync('/opt/web-game/venv/bin/python')
  ? '/opt/web-game/venv/bin/python'
  : 'python3';
const WORKER_SCRIPT = path.join(__dirname, 'speech_worker.py');

class SpeechBridge {
  constructor() {
    this.proc = null;
    this.pending = new Map();
    this.seq = 0;
  }

  ensureStarted() {
    if (this.proc && !this.proc.killed) return;
    this.proc = spawn(PYTHON_BIN, [WORKER_SCRIPT], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line);
        const waiter = this.pending.get(msg.id);
        if (waiter) {
          this.pending.delete(msg.id);
          waiter.resolve(msg);
        }
      } catch (err) {
        // ignore non-json log lines
      }
    });
    this.proc.on('exit', () => {
      for (const [, waiter] of this.pending) {
        waiter.reject(new Error('Speech worker exited'));
      }
      this.pending.clear();
      this.proc = null;
    });
  }

  call(payload, timeoutMs = 15000) {
    this.ensureStarted();
    const id = `req_${++this.seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Speech worker timeout'));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.proc.stdin.write(JSON.stringify({ ...payload, id }) + '\n');
    });
  }
}

const bridge = new SpeechBridge();

function readRawBody(req, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function createSpeechMiddleware() {
  return async function speechMiddleware(req, res, next) {
    if (!req.url) return next();
    const url = new URL(req.url, 'http://127.0.0.1');

    if (url.pathname === '/api/health' && req.method === 'GET') {
      try {
        const pong = await bridge.call({ cmd: 'ping' }, 5000);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, speech: pong }));
      } catch (err) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, speech: { ok: false, error: String(err) } }));
      }
      return;
    }

    if (url.pathname === '/api/asr' && req.method === 'POST') {
      const lang = url.searchParams.get('lang') || 'ru';
      const ext = url.searchParams.get('ext') || 'webm';
      const tmpFile = path.join(
        os.tmpdir(),
        `asr_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext.replace(/[^a-z0-9]/gi, '') || 'wav'}`
      );
      try {
        const buf = await readRawBody(req);
        if (!buf.length) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: false, error: 'Empty audio body' }));
          return;
        }
        await fs.promises.writeFile(tmpFile, buf);
        const result = await bridge.call({ cmd: 'asr', audioPath: tmpFile, lang });
        res.statusCode = result.ok ? 200 : 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(result));
      } catch (err) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: false, error: String(err) }));
      } finally {
        fs.promises.unlink(tmpFile).catch(() => {});
      }
      return;
    }

    if (url.pathname === '/api/tts' && req.method === 'POST') {
      const tmpOut = path.join(
        os.tmpdir(),
        `tts_${Date.now()}_${Math.random().toString(36).slice(2)}.wav`
      );
      try {
        const raw = await readRawBody(req, 64 * 1024);
        const body = JSON.parse(raw.toString('utf8') || '{}');
        const result = await bridge.call({
          cmd: 'tts',
          text: body.text || 'OK',
          lang: body.lang || 'ru',
          outPath: tmpOut,
        });
        if (!result.ok) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(result));
          return;
        }
        const wavBytes = await fs.promises.readFile(tmpOut);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('X-TTS-Duration-Sec', String(result.durationSec || 1));
        res.setHeader('X-TTS-Latency-Ms', String(result.latencyMs || 10));
        res.end(wavBytes);
      } catch (err) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: false, error: String(err) }));
      } finally {
        fs.promises.unlink(tmpOut).catch(() => {});
      }
      return;
    }

    next();
  };
}
