import { defineConfig, type Plugin } from 'vite';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Local offline ASR endpoint for the dev and preview servers:
 *   GET  /api/asr/health      -> { ok, python, models }
 *   POST /api/asr?lang=ru     -> { text, seconds }   (body: any audio ffmpeg can decode)
 * Uses ffmpeg + the Vosk python package and models declared in /opt/web-game.
 */
const PY = process.env.VOSK_PYTHON ?? '/opt/web-game/venv/bin/python';
const MODELS = process.env.VOSK_MODELS ?? '/opt/web-game/models/vosk';

function run(cmd: string, args: string[], timeoutMs = 20000): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { env: { ...process.env, VOSK_MODELS: MODELS } });
    let out = '';
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, out, err: String(e) });
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, out, err });
    });
  });
}

function asrPlugin(): Plugin {
  const handler = async (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: () => void) => {
    const url = req.url ?? '';
    if (!url.startsWith('/api/asr')) return next();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (url.startsWith('/api/asr/health')) {
      res.end(JSON.stringify({ ok: existsSync(PY) && existsSync(MODELS), python: PY, models: MODELS }));
      return;
    }
    if (req.method !== 'POST') {
      res.statusCode = 405;
      res.end('{}');
      return;
    }
    const lang = (new URL(url, 'http://x').searchParams.get('lang') ?? 'ru').replace(/[^a-z]/g, '').slice(0, 2);
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const dir = mkdtempSync(join(tmpdir(), 'asr-'));
    try {
      const input = join(dir, 'in.bin');
      const wav = join(dir, 'in.wav');
      writeFileSync(input, Buffer.concat(chunks));
      const ff = await run('ffmpeg', ['-loglevel', 'error', '-y', '-i', input, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
      if (ff.code !== 0) throw new Error('ffmpeg: ' + ff.err.slice(0, 200));
      const r = await run(PY, [join(process.cwd(), 'server', 'asr_vosk.py'), wav, lang]);
      if (r.code !== 0) throw new Error('vosk: ' + r.err.slice(-300));
      res.end(r.out.trim().split('\n').pop());
    } catch (e) {
      res.statusCode = 500;
      res.end(JSON.stringify({ text: '', error: String(e) }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  return {
    name: 'local-vosk-asr',
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [asrPlugin()],
  server: { port: 5173, strictPort: false },
  preview: { port: 4173 },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
