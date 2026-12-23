// Реальный конвейер микрофона: подменённый микрофон (wav) → запись PCM в браузере → vite-прокси → локальный vosk → текст → команда агенту.
// Содержимое распознавания проверяется мягко: маленькая модель vosk на этом файле ошибается (см. README), поэтому проверяем сам конвейер и учёт ASR.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { withApp, check, shot, ROOT } from './lib.mjs';

const PY = '/opt/web-game/venv/bin/python';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function portOpen(port) {
  return new Promise((res) => { const s = net.connect(port, '127.0.0.1'); s.on('connect', () => { s.destroy(); res(true); }); s.on('error', () => res(false)); });
}

export default async function run() {
  const proc = spawn(PY, ['-I', `${ROOT}/tools/asr_server.py`, '8765'], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    for (let i = 0; i < 100 && !(await portOpen(8765)); i++) await wait(200);
    check('ASR-сервер vosk запущен', await portOpen(8765));
    await withApp(async ({ page, base }) => {
      await page.goto(`${base}?start=arena&llm=offline&asr=server&lang=ru&seed=1&rate=0.02`);
      await page.waitForSelector('[data-testid=topbar]');
      await page.click('[data-testid=mic]');
      await page.waitForFunction(() => window.__rts.recognized && window.__rts.recognized.length > 0, null, { timeout: 60000 });
      const text = await page.evaluate(() => window.__rts.recognized);
      console.log('  распознано vosk (small-ru):', JSON.stringify(text));
      check('микрофон → vosk вернул непустой текст', text.length > 0);
      const asr = await page.evaluate(() => window.__rts.ledger.usage.asr);
      check('ASR учтён в реестре монет (секунды и монеты)', asr.calls === 1 && asr.seconds > 1 && asr.coins > 0, JSON.stringify(asr));
      await shot(page, 'asr-server');
    });
  } finally {
    proc.kill();
  }
}
if (import.meta.url === `file://${process.argv[1]}`) run().then(() => console.log('OK'), (e) => { console.error(e.message); process.exit(1); });
