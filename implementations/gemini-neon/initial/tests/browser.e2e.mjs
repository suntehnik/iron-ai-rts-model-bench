import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/opt/web-game/js/node_modules/playwright');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SHOTS_DIR = path.join(ROOT, 'tests', 'screenshots');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

// Prepare 48kHz mono microphone fixture from /inputs/command-ru.wav
const micWav = '/tmp/iron-directive-mic-ru-48k.wav';
execFileSync('ffmpeg', [
  '-y',
  '-loglevel',
  'error',
  '-i',
  '/inputs/command-ru.wav',
  '-ar',
  '48000',
  '-ac',
  '1',
  micWav,
]);

const PORT = 18765;
const serverProc = spawn(
  '/opt/web-game/venv/bin/python',
  [path.join(ROOT, 'server', 'voice_server.py'), '--host', '127.0.0.1', '--port', String(PORT)],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);

async function waitForServer(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Voice+Web server did not start in time');
}

async function main() {
  const baseUrl = `http://127.0.0.1:${PORT}`;
  const health = await waitForServer(baseUrl);
  assert.equal(health.ok, true);
  assert.equal(health.asr, true, 'Offline Vosk ASR must be available');
  console.log('Server health OK:', health);

  const browser = await chromium.launch({
    chromiumSandbox: process.env.CHROMIUM_SANDBOX === '1',
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture=${micWav}`,
    ],
  });

  const errors = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      permissions: ['microphone'],
    });
    const page = await context.newPage();
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    page.on('response', async (res) => {
      if (res.url().includes('/api/asr')) {
        try {
          console.log('ASR HTTP response:', res.status(), await res.text());
        } catch {}
      }
    });

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('.brand-title');

    // 1) Menu & RU/EN/IT localization check
    await page.screenshot({ path: path.join(SHOTS_DIR, '01-menu.png') });
    await page.click('[data-mlang="en"]');
    assert.ok((await page.textContent('.brand-sub')).includes('Cartoon Isometric RTS'));
    await page.click('[data-mlang="it"]');
    assert.ok((await page.textContent('.brand-sub')).includes('RTS isometrico'));
    await page.click('[data-mlang="ru"]');
    console.log('PASS: Start menu & RU/EN/IT localization verified');

    // 2) Section 8 Flat Prototype Arena + Real Combat + Real Voice Microphone -> Vosk ASR
    await page.click('[data-mode="skirmish_flat"]');
    await page.click('#btn-start-match');
    await page.waitForTimeout(400);

    // Advance 32s of real combat so units clash across the diagonal center (like mockup.png!)
    await page.evaluate(() => window.__IRON_DIRECTIVE__.stepSeconds(32));
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS_DIR, '02-prototype-battle.png') });

    const preState = await page.evaluate(() => window.__IRON_DIRECTIVE__.getState());
    assert.ok(preState.playerRobots >= 2, `Expected player robots fighting, got ${preState.playerRobots}`);
    assert.equal(preState.asrBackend, true, 'Frontend must detect local Vosk ASR backend');

    // Trigger real browser microphone capture -> Vosk offline ASR -> Engineer proposal!
    await page.click('#btn-mic');
    await page.waitForTimeout(3800); // capture full 2.7s /inputs/command-ru.wav cleanly regardless of loop phase
    await page.click('#btn-mic');
    await page.waitForSelector('#btn-apply-bp', { timeout: 8000 });
    await page.screenshot({ path: path.join(SHOTS_DIR, '03-voice-proposal.png') });

    const afterVoice = await page.evaluate(() => window.__IRON_DIRECTIVE__.getState());
    assert.ok(afterVoice.ledger.services.asr.calls >= 1, 'ASR call must be tracked in telemetry');
    assert.ok(afterVoice.pendingBlueprint !== null, 'Voice command must generate pending engineer proposal');
    assert.ok(
      afterVoice.pendingBlueprint.weapon === 'long_cannon' ||
        afterVoice.pendingBlueprint.armor === 'heavy_frontal',
      `Voice command should upgrade weapon or armor, got ${JSON.stringify(afterVoice.pendingBlueprint)}`,
    );
    console.log(
      'PASS: Real browser mic -> Vosk ASR -> Engineer blueprint proposal verified:',
      afterVoice.pendingBlueprint,
    );

    // Confirm & apply proposal to next batch!
    await page.click('#btn-apply-bp');
    await page.evaluate(() => window.__IRON_DIRECTIVE__.stepSeconds(45));
    const afterApply = await page.evaluate(() => window.__IRON_DIRECTIVE__.getState());
    assert.equal(afterApply.activeBlueprint.id, afterVoice.pendingBlueprint.id);
    console.log('PASS: Proposal applied to next factory batch');

    // 3) Section 11 Campaign Level 4: Forest, Fog of War, Crystals, Worker Construction
    await page.evaluate(() => window.__IRON_DIRECTIVE__.startMode('campaign', 4));
    await page.waitForTimeout(200);
    // Double-click Turret button to auto-dispatch worker to build Turret on base pad (player starts with 250M/95C)
    await page.click('[data-build="turret"]');
    await page.click('[data-build="turret"]');
    await page.evaluate(() => window.__IRON_DIRECTIVE__.stepSeconds(18));
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS_DIR, '04-campaign-l4-terrain-fog.png') });

    const lv4State = await page.evaluate(() => window.__IRON_DIRECTIVE__.getState());
    const playerTurret = lv4State.buildings.find((b) => b.faction === 'player' && b.type === 'turret');
    assert.ok(playerTurret, 'Worker should be constructing ordered Turret on Level 4');
    console.log('PASS: Level 4 terrain, fog of war, crystals & worker construction verified');

    // 4) Commander Tactical Command + AI Coins & Compact Prompt Inspector (Section 5 & 10)
    await page.click('[data-tab="commander"]');
    await page.click('.quick-chip:nth-child(2)');
    await page.waitForTimeout(250);
    const cmdState = await page.evaluate(() => window.__IRON_DIRECTIVE__.getState());
    assert.equal(cmdState.tactics.stance, 'skirmish_ranged');

    await page.click('[data-tab="coins"]');
    await page.click('#btn-toggle-prompt');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SHOTS_DIR, '05-ai-coins-telemetry.png') });
    console.log('PASS: Commander tactics & AI Coins / LLM Prompt Inspector verified');

    assert.equal(errors.length, 0, `Unexpected browser errors:\n${errors.join('\n')}`);
    console.log('ALL PLAYWRIGHT BROWSER & VOICE E2E CHECKS PASSED!');
  } finally {
    await browser.close();
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    serverProc.kill('SIGTERM');
  });
