import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

mkdirSync('dist', { recursive: true });
const audio = resolve('dist/voice.wav');
const offline = process.env.SMOKE_STDIO === '1' ? await import('./offline/transport.js') : null;
const report = { transport: offline ? 'stdio' : 'tcp', errors: [] };
let disconnect;
const browser = await chromium.launch({
  chromiumSandbox: !offline,
  env: offline?.launch.env,
  args: [
    ...(offline?.launch.args ?? []),
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--use-file-for-fake-audio-capture=' + audio,
  ],
});
try {
  const page = await browser.newPage({ permissions: ['microphone'], viewport: { width: 1440, height: 810 } });
  if (offline) disconnect = await offline.connect(page);
  report.chromium = browser.version();
  page.on('pageerror', (err) => report.errors.push(err.message));
  page.setDefaultTimeout(7500);
  await page.goto(offline?.origin || process.env.URL || 'http://127.0.0.1:8000');
  const click = (selector) => page.locator(selector).click({ timeout: 6000 });
  const resources = async () =>
    page
      .locator('#res0 span, #res1 span')
      .evaluateAll((nodes) => nodes.map((node) => Number(node.textContent)));
  const confirm = async () => {
    await click('#panel [data-act=confirm]');
    await page.locator('#panel').waitFor({ state: 'hidden' });
  };
  await page.waitForSelector('#res0');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: 'dist/play.png' });
  await click('#pause');
  await page.waitForSelector('#pause[data-icon=play]');
  const before = await resources();
  const responsePromise = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/asr' && r.request().method() === 'POST',
    { timeout: 21000 },
  );
  await click('#mic');
  await page.waitForSelector('#mic.listening');
  const response = await responsePromise;
  const pcm = response.request().postDataBuffer();
  const transcript = (await response.text()).trim();
  report.asr = { status: response.status(), transcript, seconds: pcm.length / 32000 };
  console.log('ASR', report.asr);
  writeFileSync('dist/browser.s16le', pcm);
  assert.equal(response.status(), 200);
  assert.match(response.url(), /\/asr\?ru$/);
  assert.ok(pcm.length > 32000 && pcm.some((x) => x !== 0));
  assert.ok(transcript.length > 0);
  await page.waitForSelector('#panel blockquote', { timeout: 21000 });
  assert.equal(await page.textContent('#panel blockquote'), transcript);
  await page.screenshot({ path: 'dist/order.png' });
  assert.equal(await page.textContent('#panel h2'), 'Конструктор');
  report.design = {
    gun: await page.inputValue('[data-key="gun"]'),
    armor: await page.inputValue('[data-key="armor"]'),
    labels: await page
      .locator('#panel [data-key="armor"] option:checked, #panel [data-key="gun"] option:checked')
      .allTextContents(),
    price: (await page.locator('#panel span:has(> .ico)').allTextContents()).map(Number),
  };
  assert.equal(report.design.gun, '1');
  assert.equal(report.design.armor, '1');
  assert.deepEqual(report.design.labels, ['Лобовая', 'Дальняя пушка']);
  assert.equal(report.design.price.length, 2);
  assert.ok(report.design.price.every((v) => v > 0));
  assert.deepEqual(await resources(), before);
  await click('#repeat');
  assert(await page.isChecked('#repeat'));
  await confirm();
  // The model name also changes during preview. Verify payment AND new queue entries.
  await page.waitForFunction(() => document.querySelector('#factory span').textContent.includes('∞'));
  await page.waitForFunction(() => document.querySelector('#modelName').textContent.includes('М-2'));
  report.confirmed = { model: await page.textContent('#modelName'), before, after: await resources() };
  assert.deepEqual(
    report.confirmed.after,
    before.map((v, i) => v - report.design.price[i]),
  );
  await click('#factory');
  const queue = await page.textContent('#panel');
  assert.match(queue, /M1 → M2 → M2 → M2/);
  report.confirmed.queue = queue.match(/M\d+/g);
  console.log('Production', report.confirmed);
  await page.screenshot({ path: 'dist/confirmed.png' });
  await click('#panel [data-act=close]');
  await page.fill('#text', 'дальнобойная атака');
  await page.press('#text', 'Enter');
  assert.equal(await page.inputValue('[data-key=plan]'), '1');
  await confirm();
  await page.waitForFunction(() => document.querySelector('#orders span').textContent === 'Дальний бой');
  report.tactic = await page.textContent('#orders span');
  await click('#level');
  await click('[data-act=level1]');
  await click('#factory');
  await click('[data-act=build]');
  await confirm();
  await page.waitForTimeout(1000);
  await click('#factory');
  await page.waitForSelector('#construction [data-act^=cancel]');
  report.build = await page.textContent('#construction');
  await page.screenshot({ path: 'dist/construction.png' });
  assert.deepEqual(report.errors, []);
  report.ok = true;
  console.log('Browser smoke OK');
} catch (error) {
  report.failure = error.message;
  throw error;
} finally {
  writeFileSync('dist/smoke.json', JSON.stringify(report, null, 2) + '\n');
  disconnect?.();
  await browser.close();
}
