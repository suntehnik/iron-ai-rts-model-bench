const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { mkdir, mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { chromium } = require(
  process.env.MECH_PLAYWRIGHT || '/opt/web-game/js/node_modules/playwright',
);

const outputRoot = path.resolve(
  process.env.MECH_BROWSER_ARTIFACTS || path.join(root, 'artifacts/browser'),
);

function prepareMicrophone(directory) {
  const fixture = path.join(directory, 'microphone.wav');
  // Give Chromium time to start MediaRecorder before the first syllable.
  // The trailing silence keeps the repeated fixture outside the recording.
  const result = spawnSync(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-i',
      path.join(__dirname, 'command-ru.wav'),
      '-af',
      'adelay=600:all=1,apad=pad_dur=2.5',
      '-ar',
      '48000',
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      fixture,
    ],
    { stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  assert.equal(
    result.status,
    0,
    'FFmpeg should prepare the microphone fixture',
  );
  return fixture;
}

function appServer(report) {
  const server = spawn(
    process.env.MECH_PYTHON || '/opt/web-game/venv/bin/python',
    ['-u', 'server.py', '--port', '0'],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const url = new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('Game server startup timed out')),
      15000,
    );
    function done(callback, value) {
      clearTimeout(timeout);
      callback(value);
    }
    server.stdout.setEncoding('utf8').on('data', (chunk) => {
      report.server.stdout += chunk;
      const match = report.server.stdout.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) done(resolve, match[0]);
    });
    server.stderr.setEncoding('utf8').on('data', (chunk) => {
      report.server.stderr += chunk;
    });
    server.once('error', (error) => done(reject, error));
    server.once('exit', (status, signal) =>
      done(
        reject,
        new Error(
          `Game server exited (${status ?? signal})\n${report.server.stderr}`,
        ),
      ),
    );
  });
  return { server, url };
}

async function play(page, origin, output, report, stage) {
  const input = page.getByRole('textbox', { name: 'Приказ агенту' });
  const confirmation = page.locator('#confirmation');
  const apply = confirmation.getByRole('button', { name: 'Применить' });
  const production = page.getByRole('tab', { name: 'Производство' });
  const queue = page.locator('#queue-list .queue-item > span');
  const plans = page.locator('#tactic-suggestions');
  const voice = page.locator('#voice-text');

  await stage('battlefield-and-pause', async () => {
    const navigation = await page.goto(origin);
    assert.equal(navigation.status(), 200);
    await page.locator('#battlefield').waitFor();
    await page.waitForFunction(
      () => document.getElementById('clock').textContent !== '00:00',
    );
    await page.locator('#pause').click();
    assert.equal(await page.locator('#paused-banner').isVisible(), true);
  });

  await stage('text-preview-refine-and-apply', async () => {
    await input.fill('Усиль броню и поставь дальнобойную пушку');
    await input.press('Enter');
    await confirmation.waitFor();
    assert.match(await page.locator('#range-stat').textContent(), /18/);
    await confirmation.getByRole('button', { name: 'Уточнить' }).click();
    assert.equal(
      await input.evaluate((element) => element === document.activeElement),
      true,
    );
    // Keep the armor upgrade for the microphone step so it must change the project.
    await input.fill('Поставь дальнобойную пушку');
    await input.press('Enter');
    await apply.click();
    assert.match(
      await page.locator('[data-part="weapon"]').textContent(),
      /Дальняя пушка/,
    );
    assert.equal(await page.locator('#hp-stat').textContent(), '112');
  });

  await stage('factory-queue', async () => {
    await page.getByRole('button', { name: 'Выпустить партию' }).click();
    await production.click();
    assert.deepEqual(await queue.allTextContents(), ['Шершень × 3']);
  });

  await stage('tactical-plan-and-cancel', async () => {
    await page.getByRole('tab', { name: 'Тактика' }).click();
    await plans
      .getByRole('button', { name: 'Держи дистанцию', exact: true })
      .click();
    await apply.click();
    assert.equal(
      await page.locator('#active-plan').textContent(),
      'Дальний бой',
    );
    await plans
      .getByRole('button', { name: 'Держи оборону', exact: true })
      .click();
    await confirmation.getByRole('button', { name: 'Отмена' }).click();
    assert.equal(await confirmation.isVisible(), false);
    assert.equal(
      await page.locator('#active-plan').textContent(),
      'Дальний бой',
    );
  });

  await stage('microphone-transcribe-and-apply', async () => {
    const microphone = page.locator('#mic');
    await microphone.click();
    await page.getByText('Говорите.', { exact: false }).waitFor();
    // Play the padded WAV into the actual browser MediaRecorder.
    await page.waitForTimeout(4200);
    const [response] = await Promise.all([
      page.waitForResponse(
        (item) =>
          item.url() === origin + '/api/transcribe?lang=ru' &&
          item.request().method() === 'POST',
        { timeout: 20000 },
      ),
      microphone.click(),
    ]);
    const body = await response.text();
    const request = response.request();
    report.microphone = {
      status: response.status(),
      contentType: await request.headerValue('content-type'),
      bytes:
        Number(await request.headerValue('content-length')) ||
        request.postDataBuffer()?.length ||
        null,
      body,
    };
    assert.equal(response.status(), 200, body);
    assert.match(report.microphone.contentType, /^audio\//);
    const { text } = JSON.parse(body);
    assert.match(text, /броню/);
    assert.match(text, /пушку/);
    await voice.waitFor();
    assert.ok((await voice.textContent()).includes(text));
    assert.equal(await input.inputValue(), text);
    await confirmation.waitFor();
    assert.equal(
      await page.locator('#tab-design').getAttribute('aria-selected'),
      'true',
    );
    assert.match(await page.locator('#hp-stat').textContent(), /^150\s+\+38$/);
    await page.screenshot({ path: path.join(output, 'voice-preview.png') });
    await apply.click();
    assert.equal(await confirmation.isVisible(), false);
    assert.equal(await page.locator('#hp-stat').textContent(), '150');
    assert.match(
      await page.locator('#agent-reply').textContent(),
      /Проект принят/,
    );
    assert.equal(
      await page.locator('#active-plan').textContent(),
      'Дальний бой',
    );
  });

  await stage('voice-build-and-previous-batch', async () => {
    await page.getByRole('button', { name: 'Выпустить партию' }).click();
    await production.click();
    assert.deepEqual(await queue.allTextContents(), [
      'Шершень × 3',
      'Бастион × 3',
    ]);
    await page.screenshot({ path: path.join(output, 'production.png') });
  });

  await stage('campaign-language-and-mobile', async () => {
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
    await page.screenshot({ path: path.join(output, 'mobile.png') });
  });

  await stage('local-only-and-no-page-errors', async () => {
    assert.deepEqual(report.pageErrors, []);
    assert.deepEqual(report.externalRequests, []);
  });
}

async function main() {
  await mkdir(outputRoot, { recursive: true });
  const output = await mkdtemp(path.join(outputRoot, 'run-'));
  console.log(`Browser artifacts: ${output}`);
  const report = {
    status: 'failed',
    stage: 'prepare-microphone',
    completed: [],
    pageErrors: [],
    externalRequests: [],
    server: { stdout: '', stderr: '' },
  };
  const stage = async (label, run) => {
    report.stage = label;
    const value = await run();
    report.completed.push(label);
    return value;
  };
  let directory;
  let browser;
  let server;
  let context;
  let page;
  let tracing = false;
  try {
    directory = await mkdtemp(path.join(tmpdir(), 'mechfront-mic-'));
    const fixture = await stage('prepare-microphone', () =>
      prepareMicrophone(directory),
    );
    browser = await stage('launch-chromium', () =>
      chromium.launch({
        timeout: 15000,
        args: [
          '--use-fake-device-for-media-stream',
          '--use-fake-ui-for-media-stream',
          '--use-file-for-fake-audio-capture=' + fixture,
        ],
      }),
    );
    const running = appServer(report);
    server = running.server;
    const origin = await stage('start-local-server', () => running.url);
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: ['microphone'],
    });
    await context.tracing.start({ screenshots: true, snapshots: true });
    tracing = true;
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (new URL(url).origin === origin) return route.continue();
      report.externalRequests.push(url);
      return route.abort();
    });
    page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => report.pageErrors.push(error.message));
    await play(page, origin, output, report, stage);
    report.status = 'passed';
  } catch (error) {
    report.error = error.message.replace(/\u001b\[[0-9;]*m/g, '');
    throw error;
  } finally {
    const saveArtifact = async (name, action) => {
      try {
        await action();
      } catch (error) {
        (report.artifactErrors ??= []).push(`${name}: ${error.message}`);
      }
    };
    if (page && report.status === 'failed') {
      await saveArtifact('failure.png', () =>
        page.screenshot({
          path: path.join(output, 'failure.png'),
          timeout: 5000,
        }),
      );
    }
    if (tracing) {
      await saveArtifact('trace.zip', () =>
        context.tracing.stop({ path: path.join(output, 'trace.zip') }),
      );
    }
    await saveArtifact('close Chromium', () => browser?.close());
    server?.kill();
    if (directory) await rm(directory, { recursive: true, force: true });
    await writeFile(
      path.join(output, 'result.json'),
      JSON.stringify(report, null, 2) + '\n',
    );
  }
  console.log('Browser passed: ' + report.completed.join(', '));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
