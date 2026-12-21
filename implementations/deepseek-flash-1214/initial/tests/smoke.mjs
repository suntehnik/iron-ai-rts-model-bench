// End-to-end browser smoke test: start screen -> voice/text order -> batch ->
// pause/i18n -> victory -> next level -> gatherer construction -> persistence.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('/opt/web-game/browser')) process.env.PLAYWRIGHT_BROWSERS_PATH = '/opt/web-game/browser';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch (e) { pw = require('/opt/web-game/js/node_modules/playwright'); }
const { chromium } = pw;
const EXAMPLE = 'Усиль лобовую броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть';
let browser; let srv;
const step = (name) => console.log('  ok  ' + name);
try {
  srv = await startServer(0, '127.0.0.1', path.resolve(here, '..'));
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + (e.stack || e.message)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
  const state = () => page.evaluate(() => window.__ironFront.getState());

  await page.goto(srv.url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(550);
  assert.match(await page.title(), /Железный рубеж/);
  assert.equal(await page.isVisible('#screenStart'), true);
  assert.equal(await page.locator('.start-hero canvas').count(), 1);
  step('start screen, fonts and attract scene load without errors');

  // Language switch on the start screen.
  await page.click('#startLang button[data-lang="en"]'); await page.waitForTimeout(150);
  assert.equal(await page.textContent('.logo-a'), 'IRON');
  assert.match(await page.textContent('#btnPlayLabel'), /CAMPAIGN/);
  await page.click('#startLang button[data-lang="ru"]'); await page.waitForTimeout(150);
  assert.equal(await page.textContent('.logo-a'), 'ЖЕЛЕЗНЫЙ');
  step('UI language switch RU ↔ EN');

  // Level select: locked card does nothing, unlocked level 1 starts.
  await page.click('#btnLevels'); await page.waitForTimeout(200);
  assert.equal(await page.locator('.level-card').count(), 8);
  assert.equal(await page.locator('.level-card.locked').count(), 7);
  await page.click('.level-card[data-level="2"]'); await page.waitForTimeout(120);
  assert.equal((await state()).screen, 'start');
  await page.click('.level-card[data-level="1"]'); await page.waitForTimeout(650);
  let st = await state();
  assert.equal(st.screen, 'playing'); assert.equal(st.level, 1); assert.ok(st.time > 0.1);
  step('campaign level select respects locks and starts level 1');

  // Voice popover -> fixed speech phrase.
  await page.click('#micBtn'); await page.waitForTimeout(160);
  assert.equal(await page.isVisible('#voicePopover'), true);
  assert.equal(await page.locator('.voice-phrase').count(), 3);
  await page.locator('.voice-phrase').nth(1).click();
  await page.waitForFunction(() => window.__ironFront.getState().stance === 'ranged', null, { timeout: 4000 });
  st = await state();
  assert.equal(st.stance, 'ranged'); assert.equal(st.ai.breakdown.asr.calls, 1); assert.equal(st.ai.breakdown.commander.calls, 1);
  assert.match(st.transcript.text, /дальнобойная атака/i);
  step('voice phrase (fixed ASR) becomes a structured tactic');

  // Voice demo (uses assets/command-ru.wav, fixed transcript) -> design draft.
  await page.click('#micBtn'); await page.waitForTimeout(160);
  assert.equal(await page.isVisible('#voiceDemoBtn'), true);
  await page.click('#voiceDemoBtn');
  await page.waitForFunction(() => !!window.__ironFront.getState().pending, null, { timeout: 8000 });
  st = await state();
  assert.deepEqual(st.pending.config, { chassis: 'light', armor: 'reinforced', weapon: 'long_cannon', drive: 'standard' });
  assert.equal(st.pending.preview.cost.metal, 86);
  assert.ok(st.pending.preview.cost.metal <= st.pending.costCap && Math.abs(st.pending.costCap - 87.5) < 0.01);
  assert.equal(await page.isHidden('#confirmBtn'), false);
  assert.equal(await page.isDisabled('#confirmBtn'), false);
  assert.match(await page.textContent('#transcript'), /Усиленная броня/);
  step('demo voice + fixed engineer response gives a valid draft within +25% cost');

  // Batch chips update the pending preview; then confirm.
  await page.click('#batchChips button[data-count="3"]'); await page.waitForTimeout(180);
  st = await state();
  assert.equal(st.pending.count, 3); assert.equal(st.pending.preview.totalCost.metal, 258);
  assert.match(await page.textContent('#costValue'), /258/);
  await page.click('#batchChips button[data-count="1"]'); await page.waitForTimeout(120);
  const metalBefore = (await state()).resources.metal;
  await page.click('#confirmBtn'); await page.waitForTimeout(250);
  st = await state();
  assert.equal(st.pending, null); assert.equal(st.queue, 1); assert.equal(st.design.weapon, 'long_cannon');
  assert.ok(st.resources.metal < metalBefore - 50); assert.equal(await page.isHidden('#confirmBtn'), true);
  assert.match(await page.textContent('#queueList'), /Дальнобойное орудие/);
  step('confirmation queues the batch, deducts resources and updates the blueprint');

  // Fast-forward: new robot is produced with the new loadout.
  await page.evaluate(() => window.__ironFront.simulate(10));
  await page.waitForTimeout(250);
  st = await state();
  assert.equal(st.queue, 0);
  assert.ok(st.combat.some((u) => u.config.weapon === 'long_cannon' && u.config.armor === 'reinforced'));
  step('factory produces the new robot while the match keeps running');

  // Pause modal: i18n, AI usage accounting, action log.
  await page.click('#pauseBtn'); await page.waitForTimeout(220);
  await page.click('#pauseLang button[data-lang="it"]'); await page.waitForTimeout(220);
  assert.equal((await page.textContent('#screenPause h2')).trim(), 'PAUSA');
  const aiText = await page.textContent('#aiStats');
  assert.match(aiText, /Saldo monete/); assert.match(aiText, /¢|◆/);
  const logText = await page.textContent('#actionLog');
  assert.match(logText, /confirm_batch/); assert.match(logText, /tactic/);
  await page.click('#pauseLang button[data-lang="ru"]'); await page.waitForTimeout(180);
  assert.equal((await page.textContent('#screenPause h2')).trim(), 'ПАУЗА');
  await page.click('#pauseResume'); await page.waitForTimeout(200);
  assert.equal((await state()).screen, 'playing');
  step('pause menu, three-language UI, AI token/coin accounting and structured action log');

  // Victory -> unlock next level -> next level starts with new building.
  await page.evaluate(() => window.__ironFront.destroyHq('enemy')); await page.waitForTimeout(350);
  assert.equal(await page.isVisible('#screenEnd'), true);
  assert.equal((await page.textContent('#endTitle')).trim(), 'ПОБЕДА');
  assert.equal(await page.isVisible('#endNext'), true);
  st = await state();
  assert.equal(st.screen, 'end'); assert.ok(st.progress.unlocked >= 2);
  await page.click('#endNext'); await page.waitForTimeout(650);
  st = await state();
  assert.equal(st.screen, 'playing'); assert.equal(st.level, 2);
  assert.match(await page.textContent('#levelName'), /Перелесок/);
  assert.equal(await page.locator('#buildGrid .build-btn[data-build="turret"]').count(), 1);
  step('victory screen unlocks level 2 and "Next level" starts it');

  // Gatherer-built turret on level 2 through a text order.
  await page.evaluate(() => window.__ironFront.giveResources(600, 200, 0));
  await page.fill('#commandInput', 'Построй турель у базы'); await page.press('#commandInput', 'Enter'); await page.waitForTimeout(220);
  assert.match(await page.textContent('#transcript'), /Каркас заказан/);
  await page.evaluate(() => window.__ironFront.simulate(11));
  await page.waitForTimeout(250);
  st = await state();
  const turret = st.buildings.find((b) => b.type === 'turret');
  assert.ok(turret && turret.built, 'turret constructed by gatherers');
  const turretPos = await page.evaluate(() => { const b = window.__ironFront.game.buildings.find((b) => b.team === 'player' && b.type === 'turret'); return b ? [b.x, b.y] : null; });
  assert.deepEqual(turretPos, [30, 21]);
  assert.ok(st.power.demand >= 20 && st.power.cap >= 150);
  step('text order creates a scaffold; gatherers finish the turret on the front pad');

  // Fog toggle and speed.
  const fog0 = (await state()).fogDisabled; await page.click('#fogBtn'); await page.waitForTimeout(160);
  assert.notEqual((await state()).fogDisabled, fog0); await page.click('#fogBtn'); await page.waitForTimeout(160);
  await page.click('#speedBtn'); assert.equal(await page.textContent('#speedLabel'), '2×'); await page.click('#speedBtn'); await page.click('#speedBtn');
  step('fog-of-war and simulation-speed controls respond');

  // Reload: progress persists in localStorage.
  await page.waitForTimeout(120);
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(550);
  assert.equal(await page.isVisible('#screenStart'), true);
  assert.match(await page.textContent('#btnPlayLabel'), /ПРОДОЛЖИТЬ|НАЧАТЬ/);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ironFront.save.v1') || '{}'));
  assert.ok(saved.progress && saved.progress.unlocked >= 2);
  await page.click('#btnLevels'); await page.waitForTimeout(220);
  assert.equal(await page.locator('.level-card[data-level="2"]').evaluate((el) => el.classList.contains('locked')), false);
  await page.click('#levelsClose'); await page.waitForTimeout(120);
  step('campaign progress persists in localStorage after reload');

  // Defeat flow.
  await page.click('#btnPlay'); await page.waitForTimeout(600);
  st = await state(); assert.equal(st.level, 2);
  await page.evaluate(() => window.__ironFront.destroyHq('player')); await page.waitForTimeout(350);
  assert.equal((await page.textContent('#endTitle')).trim(), 'ПОРАЖЕНИЕ');
  assert.equal(await page.isHidden('#endNext'), true);
  assert.equal(await page.isVisible('#endRetry'), true);
  await page.click('#endMenu'); await page.waitForTimeout(350);
  assert.equal((await state()).screen, 'start');
  step('defeat modal offers retry/menu and returns to the title screen');

  assert.deepEqual(errors, [], 'no console or page errors');
  console.log('\nBrowser smoke test passed.');
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await new Promise((r) => srv.server.close(r));
}
