// Общие помощники e2e: поднимает vite dev-сервер на свободном порту и запускает Chromium (без внутреннего sandbox Chromium —
// он недоступен внутри песочницы CI/агента; изоляцию обеспечивает внешняя среда).
import { createServer } from '/work/node_modules/vite/dist/node/index.js';
import { chromium } from '/work/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
export const ART = path.join(ROOT, 'artifacts');
fs.mkdirSync(ART, { recursive: true });

export async function withApp(fn, { wav = '/inputs/command-ru.wav', viewport = { width: 1600, height: 900 } } = {}) {
  const server = await createServer({ root: ROOT, configFile: path.join(ROOT, 'vite.config.mjs'), configLoader: 'native', logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const port = server.httpServer.address().port;
  const base = `http://127.0.0.1:${port}/`;
  const browser = await chromium.launch({
    chromiumSandbox: false,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'],
  });
  const results = [];
  try {
    const context = await browser.newContext({ viewport, permissions: ['microphone'] });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    // сеть недоступна по условию: любые внешние запросы считаем ошибкой теста
    page.on('request', (r) => { if (!r.url().startsWith(base) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) errors.push('external request: ' + r.url()); });
    await fn({ page, base, errors, context });
    if (errors.length) throw new Error('browser errors:\n' + errors.join('\n'));
  } finally {
    await browser.close();
    await server.close();
  }
  return results;
}

export function check(name, cond, extra = '') {
  if (!cond) throw new Error(`FAIL: ${name} ${extra}`);
  console.log(`  ok  ${name}`);
}
export async function shot(page, name) {
  const f = path.join(ART, name + '.png');
  await page.screenshot({ path: f });
  return f;
}
