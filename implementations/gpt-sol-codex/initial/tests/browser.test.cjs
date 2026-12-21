const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { chromium } = require(
  process.env.MECH_PLAYWRIGHT || '/opt/web-game/js/node_modules/playwright',
);

async function appServer() {
  const server = spawn(
    process.env.MECH_PYTHON || '/opt/web-game/venv/bin/python',
    ['-u', 'server.py', '--port', '0'],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const url = await new Promise((resolve, reject) => {
    let output = '';
    let errors = '';
    server.stdout.setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    server.stderr.setEncoding('utf8').on('data', (chunk) => {
      errors += chunk;
    });
    server.on('error', reject);
    server.on('exit', (status) =>
      reject(new Error(`Game server exited (${status})\n${errors}`)),
    );
  });
  return { server, url };
}

(async () => {
  const browser = await chromium.launch({
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-audio-capture=' +
        path.join(__dirname, 'command-ru.wav'),
    ],
  });
  let server;
  try {
    const running = await appServer();
    server = running.server;
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: ['microphone'],
    });
    const page = await context.newPage();
    const errors = [];
    const remote = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (!request.url().startsWith(running.url)) remote.push(request.url());
    });
    await page.goto(running.url);
    await page.locator('#battlefield').waitFor();
    await page.waitForFunction(
      () => document.getElementById('clock').textContent !== '00:00',
    );
    await page.locator('#pause').click();
    assert.equal(await page.locator('#paused-banner').isVisible(), true);
    await page
      .locator('#instruction')
      .fill('Усиль броню и поставь дальнобойную пушку');
    await page
      .locator('#command-form')
      .evaluate((form) => form.requestSubmit());
    await page.locator('#confirmation').waitFor();
    assert.match(await page.locator('#range-stat').textContent(), /18/);
    await page.getByRole('button', { name: 'Уточнить' }).click();
    assert.equal(
      await page
        .locator('#instruction')
        .evaluate((element) => element === document.activeElement),
      true,
    );
    await page
      .locator('#command-form')
      .evaluate((form) => form.requestSubmit());
    await page.getByRole('button', { name: 'Применить' }).click();
    assert.match(
      await page.locator('[data-part="weapon"]').textContent(),
      /Дальняя пушка/,
    );
    await page.locator('[data-do="deploy"]').click();
    await page.locator('#tab-production').click();
    assert.match(await page.locator('#queue-list').textContent(), /× 3/);
    await page.getByRole('button', { name: 'Держи дистанцию' }).click();
    await page.getByRole('button', { name: 'Применить' }).click();
    assert.equal(
      await page.locator('#active-plan').textContent(),
      'Дальний бой',
    );

    await page.locator('#mic').click();
    await page.getByText('Говорите.', { exact: false }).waitFor();
    await page.waitForTimeout(2950);
    await page.locator('#mic').click();
    await page.locator('#voice-text').waitFor({ timeout: 20000 });
    assert.match(await page.locator('#voice-text').textContent(), /броню/);
    assert.match(await page.locator('#voice-text').textContent(), /пушку/);
    await page.locator('#confirmation').waitFor();
    await page.locator('[data-do="cancel"]').click();

    await page.locator('#brand').click();
    await page.locator('[data-level="1"]').click();
    assert.equal(
      await page.locator('#level-number').textContent(),
      'ОПЕРАЦИЯ 01',
    );
    await page.locator('#brand').click();
    await page.locator('#language-select').selectOption('it');
    await page.locator('[data-level="1"]').click();
    assert.equal(await page.locator('html').getAttribute('lang'), 'it');
    assert.equal(
      await page.locator('#mission-name').textContent(),
      'Poligono di addestramento',
    );
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      true,
    );
    assert.equal(await page.locator('#instruction').isVisible(), true);
    assert.deepEqual(errors, []);
    assert.deepEqual(remote, []);
    console.log(
      'Browser: battlefield, text/voice, preview, confirm/refine, production, tactics, campaign, language and mobile width',
    );
  } finally {
    server?.kill();
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
