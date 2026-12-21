import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const SHOT_DIR = path.resolve('test-results');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const PORT = 4289;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const RAW_WAV = fs.existsSync('/inputs/command-ru.wav')
  ? '/inputs/command-ru.wav'
  : path.resolve('public/assets/command-ru.wav');
const AUDIO_WAV = path.join(os.tmpdir(), 'mic_command_48k.wav');
execFileSync('ffmpeg', [
  '-y',
  '-loglevel',
  'error',
  '-i',
  RAW_WAV,
  '-ar',
  '48000',
  '-ac',
  '1',
  AUDIO_WAV,
]);

async function waitForServer(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/api/health`);
      if (r.ok) return;
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not become healthy in time');
}

const serverProc = spawn('node', ['server/prod-server.mjs'], {
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

try {
  await waitForServer(BASE_URL);
  console.log('Server healthy at', BASE_URL);

  const browser = await chromium.launch({
    chromiumSandbox: false,
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture=${AUDIO_WAV}`,
    ],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      permissions: ['microphone'],
    });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('pageerror', (err) => consoleErrors.push(String(err)));

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(SHOT_DIR, '01_start_menu.png') });

    // --- PART A: Section 8 First Prototype (Flat Arena + Voice ASR + Constructor + Tactics) ---
    await page.click('#btn-start-match');
    await page.click('[data-speed="4"]');
    await page.waitForTimeout(2200);
    await page.click('[data-speed="1"]');

    // Trigger real browser microphone -> Vosk offline ASR -> Fixed LLM Constructor
    await page.click('#btn-mic');
    await page.waitForFunction(
      () =>
        !window.__GAME__.speech.isRecording() &&
        document.getElementById('agent-reply')?.textContent !== 'Слушаю...',
      { timeout: 15000 }
    );
    await page.waitForTimeout(200);

    const transcribedCmd = await page.$eval('#cmd-input', (el) => el.value);
    console.log('Vosk ASR transcribed:', transcribedCmd);
    assert.ok(transcribedCmd.length > 3, 'Microphone voice command must be transcribed by Vosk');

    const hasPendingProposal = await page.evaluate(
      () => window.__GAME__.state.factions.player.pendingProposal !== null
    );
    assert.equal(hasPendingProposal, true);
    await page.screenshot({ path: path.join(SHOT_DIR, '02_prototype_voice_proposal.png') });

    await page.click('#btn-confirm-proposal');
    const updatedBp = await page.evaluate(
      () => window.__GAME__.state.factions.player.currentBlueprint
    );
    assert.equal(updatedBp.armor, 'reinforced_front');
    assert.equal(updatedBp.weapon, 'long_cannon');

    // Heavy tank upgrade ("Больше брони, меньше скорости" matching mockup.png) + battle clash screenshot
    await page.fill('#cmd-input', 'Больше брони, меньше скорости');
    await page.click('#btn-send-cmd');
    await page.click('#btn-confirm-proposal');
    await page.click('[data-speed="4"]');
    await page.waitForTimeout(3400);
    await page.click('[data-speed="1"]');
    await page.screenshot({ path: path.join(SHOT_DIR, '03_prototype_heavy_battle.png') });

    // Check AI Economy tab (Section 10)
    await page.click('#tab-btn-economy');
    const aiSnap = await page.evaluate(() => window.__GAME__.ledger.getSnapshot());
    assert.ok(aiSnap.services.asr.calls >= 1);
    assert.ok(aiSnap.services.production_llm.calls >= 2);

    // --- PART B: Section 11 Campaign Level 4 (Forest, Swamp, Fog of War, Crystals, Harvester Scaffold) ---
    await page.goto(`${BASE_URL}/?autostart=campaign&level=4`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);

    // Verify Fog of War & Crystals enabled on Level 4
    const lvl4Info = await page.evaluate(() => ({
      fogEnabled: window.__GAME__.state.config.fogEnabled,
      crystalsEnabled: window.__GAME__.state.config.crystalsEnabled,
      builderEnabled: window.__GAME__.state.config.builderConstructionEnabled,
    }));
    assert.equal(lvl4Info.fogEnabled, true);
    assert.equal(lvl4Info.crystalsEnabled, true);
    assert.equal(lvl4Info.builderEnabled, true);

    // Order a Turret via voice/text instruction -> spawns scaffold & assigns harvester builder!
    await page.fill('#cmd-input', 'Построй турель на передовой');
    await page.click('#btn-send-cmd');
    const scaffoldCount = await page.evaluate(
      () => window.__GAME__.state.buildings.filter((b) => b.faction === 'player' && b.isScaffold).length
    );
    assert.equal(scaffoldCount, 1, 'Engineer agent must place a building scaffold');

    await page.click('#tab-btn-build');
    await page.click('[data-speed="4"]');
    await page.waitForTimeout(2600);
    await page.click('[data-speed="1"]');
    await page.screenshot({ path: path.join(SHOT_DIR, '04_campaign_lvl4_fog_crystals.png') });

    // --- PART C: Trilingual Localization (RU / EN / IT) & AI vs AI Spectator Mode ---
    await page.click('[data-lang="en"]');
    const enHeader = await page.textContent('#lbl-stat-armor');
    assert.equal(enHeader?.trim(), 'ARMOR');

    await page.click('[data-lang="it"]');
    const itHeader = await page.textContent('#lbl-stat-armor');
    assert.equal(itHeader?.trim(), 'CORAZZA');

    await page.goto(`${BASE_URL}/?autostart=aivsai&level=6&lang=ru`, { waitUntil: 'networkidle' });
    await page.click('[data-speed="4"]');
    await page.waitForTimeout(1800);
    await page.click('[data-speed="1"]');
    await page.screenshot({ path: path.join(SHOT_DIR, '05_aivsai_lvl6_fortress.png') });

    assert.equal(consoleErrors.length, 0, `Unexpected page errors: ${consoleErrors.join('; ')}`);
    console.log('FULL SECTION 8 + SECTION 11 BROWSER, VOICE, CAMPAIGN & I18N E2E PASSED!');
  } finally {
    await browser.close();
  }
} finally {
  serverProc.kill('SIGTERM');
}
