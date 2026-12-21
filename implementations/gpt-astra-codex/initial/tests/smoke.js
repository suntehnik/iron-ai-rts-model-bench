import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
mkdirSync('dist', { recursive: true });
const audio = resolve('dist/voice.wav');
const browser = await chromium.launch({
  chromiumSandbox: true,
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--use-file-for-fake-audio-capture=' + audio,
  ],
});
try {
  const page = await browser.newPage({ permissions: ['microphone'], viewport: { width: 1440, height: 810 } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(process.env.URL || 'http://127.0.0.1:8000');
  const click = (selector) => page.locator(selector).click({ timeout: 6000 });
  await page.waitForSelector('#res0');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: 'dist/play.png' });
  await click('#pause');
  await click('#mic');
  await page.waitForSelector('#panel blockquote', { timeout: 21000 });
  assert.equal(await page.inputValue('[data-key="gun"]'), '1');
  assert.equal(await page.inputValue('[data-key="armor"]'), '1');
  await page.screenshot({ path: 'dist/order.png' });
  await click('#repeat');
  await click('[data-act=confirm]');
  await page.waitForFunction(() => document.querySelector('#modelName').textContent.includes('М-2'));
  await page.fill('#text', 'дальнобойная атака');
  await page.press('#text', 'Enter');
  assert.equal(await page.inputValue('[data-key=plan]'), '1');
  await click('[data-act=confirm]');
  await click('#level');
  await click('[data-act=level1]');
  await click('#factory');
  await click('[data-act=build]');
  await click('[data-act=confirm]');
  await page.waitForTimeout(1000);
  assert.deepEqual(errors, []);
  console.log('Browser smoke OK');
} finally {
  await browser.close();
}
