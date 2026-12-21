/** Playwright UI tests: run with `npm run test:ui`. Requires build (npm run build). */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { setTimeout as sleep } from 'node:timers/promises';

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '/opt/web-game/browser';
const PORT = 8091;
const server = spawn('node', ['server.mjs', String(PORT)], { cwd: process.cwd(), stdio: 'ignore' });
const asr = spawn('/opt/web-game/venv/bin/python', ['asr/vosk_server.py', '8765'], { cwd: process.cwd(), stdio: 'ignore' });
await sleep(2500);

let failures = 0;
const check = (name, fn) => fn().then(() => console.log('ok -', name)).catch(e => { failures++; console.error('FAIL -', name, '\n', e.message); });

try {
  const browser = await chromium.launch({ chromiumSandbox: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' });

  await check('start screen renders', async () => {
    assert.equal(await page.textContent('h1'), 'ROBOFRONT');
    assert.ok(await page.isVisible('#levelGrid'));
    const levels = await page.locator('.levelBtn').count();
    assert.ok(levels >= 8, `levels: ${levels}`);
  });

  await page.click('#startBtn');
  await sleep(3000);

  await check('simulation runs', async () => {
    const s = await page.evaluate(() => ({ t: window.__game.world.time, u: window.__game.world.units.length }));
    assert.ok(s.t > 2, 'time advances');
    assert.ok(s.u >= 8, 'workers spawned');
  });

  await check('canvas renders factions & terrain', async () => {
    await page.evaluate(() => { const r = window.__game.G.renderer; r.centerOn(50, 30); r.camera.zoom = 0.55; });
    await sleep(400);
    const px = await page.evaluate(() => {
      const c = document.getElementById('game');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let teal = 0, orange = 0, sand = 0;
      for (let i = 0; i < d.length; i += 40) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (g > 120 && b > 110 && r < 90) teal++;
        if (r > 180 && g > 60 && g < 140 && b < 90) orange++;
        if (r > 200 && g > 180 && b > 130 && b < 200) sand++;
      }
      return { teal, orange, sand };
    });
    assert.ok(px.teal > 50, `teal pixels ${px.teal}`);
    assert.ok(px.orange > 50, `orange pixels ${px.orange}`);
    assert.ok(px.sand > 500, `sand pixels ${px.sand}`);
  });

  await check('text instruction -> confirm modal -> design applied', async () => {
    await page.fill('#instrInput', 'усиль переднюю броню и поставь дальнобойную пушку');
    await page.click('#sendBtn');
    await page.waitForSelector('#confirmModal:not(.hidden)', { timeout: 5000 });
    const rows = await page.locator('#confirmBody tr').count();
    assert.ok(rows >= 9, 'stat comparison table');
    await page.click('#confirmOk');
    await sleep(300);
    const d = await page.evaluate(() => window.__game.world.sides[0].design);
    assert.equal(d.weapon, 'cannon');
    assert.equal(d.armor, 'reinforced');
    assert.equal(d.chassis, 'medium');
  });

  await check('design change applies to next batch only', async () => {
    await page.evaluate(() => window.__game.applyActions([{ type: 'production.batch', size: 2 }]));
    await sleep(200);
    const q = await page.evaluate(() => window.__game.world.buildingAt('factory', 0).queue[0]);
    assert.equal(q.design.weapon, 'cannon');
  });

  await check('tactics instruction executed by engine', async () => {
    await page.fill('#instrInput', 'обороняйся и охраняй рабочих');
    await page.click('#sendBtn');
    await sleep(1200);
    const t = await page.evaluate(() => window.__game.world.sides[0].tactics);
    assert.equal(t.stance, 'defend');
    assert.equal(t.guardWorkers, true);
  });

  await check('invalid design rejected by engine', async () => {
    const r = await page.evaluate(() => window.__game.world.validateAction(0, {
      type: 'design.set', design: { chassis: 'light', armor: 'heavy', weapon: 'railgun', engine: 'std', module: 'cooler' },
    }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.includes('volume-exceeded') || r.errors.includes('power-exceeded') || r.errors.includes('chassis-too-light'));
  });

  await check('construction by worker', async () => {
    await page.evaluate(() => window.__game.applyActions([{ type: 'build.place', building: 'power', site: 'base' }]));
    await sleep(300);
    const frames = await page.evaluate(() => window.__game.world.buildings.filter(b => b.side === 0 && !b.built).length);
    assert.equal(frames, 1);
    const assigned = await page.evaluate(() => window.__game.world.units.filter(u => u.side === 0 && u.frameId >= 0).length);
    assert.ok(assigned >= 1, 'worker assigned');
  });

  await check('coin ledger meters AI calls', async () => {
    const l = await page.evaluate(() => window.__game.llm.ledger);
    assert.ok(l.spent > 0, 'coins spent');
    assert.ok(l.services.production.calls >= 1);
    assert.ok(l.services.tactics.calls >= 1);
    assert.ok(l.services.production.tokensIn > 0);
  });

  await check('HUD panels do not overlap', async () => {
    const rects = await page.evaluate(() => {
      const out = {};
      for (const id of ['topbar', 'prodPanel', 'agentPanel', 'minimap']) {
        const r = document.getElementById(id).getBoundingClientRect();
        out[id] = [r.left, r.top, r.right, r.bottom];
      }
      return out;
    });
    const overlap = (a, b) => !(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1]);
    const keys = Object.keys(rects);
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++)
      assert.ok(!overlap(rects[keys[i]], rects[keys[j]]), `${keys[i]} overlaps ${keys[j]}`);
  });

  await check('no console errors', async () => assert.deepEqual(errors, []));
  await page.screenshot({ path: 'tests/shot-game.png' });

  // language switch
  await check('i18n switch en/it', async () => {
    await page.click('#menuBtn');
    await page.click('#lang-en');
    assert.equal(await page.textContent('#startBtn'), 'Start');
    await page.click('#lang-it');
    assert.equal(await page.textContent('#startBtn'), 'Avvia');
    await page.click('#lang-ru');
  });

  // campaign level with terrain + fog
  await check('campaign level 3 loads with terrain and fog', async () => {
    await page.evaluate(() => { window.__game.G.level = 3; window.__game.G.spectate = false; window.__game.startGame(); });
    await sleep(2500);
    const info = await page.evaluate(() => ({
      fog: window.__game.world.fogEnabled,
      forest: window.__game.world.map.terrain.some(t => t === 1),
      swamp: window.__game.world.map.terrain.some(t => t === 3),
      t: window.__game.world.time,
    }));
    assert.ok(info.fog && info.forest && info.swamp && info.t > 1);
    await page.evaluate(() => { const r = window.__game.G.renderer; r.centerOn(50, 30); r.camera.zoom = 0.55; });
    await sleep(400);
    const px = await page.evaluate(() => {
      const c = document.getElementById('game');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let green = 0, dark = 0;
      for (let i = 0; i < d.length; i += 40) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (g > 100 && r < 120 && b < 120 && g > r + 20) green++;
        if (r < 40 && g < 50 && b < 70) dark++;
      }
      return { green, dark };
    });
    assert.ok(px.green > 30, `forest pixels ${px.green}`);
    assert.ok(px.dark > 200, `fog pixels ${px.dark}`);
    await page.screenshot({ path: 'tests/shot-level3.png' });
  });

  // spectator AI-vs-AI mode
  await check('AI vs AI spectator mode', async () => {
    await page.click('#menuBtn');
    await page.check('#spectateChk');
    await page.click('#startBtn');
    await page.evaluate(() => { window.__game.G.speed = 3; });
    await sleep(20000);
    const info = await page.evaluate(() => ({
      ai0: !!window.__game.world.sides[0].ai,
      ai1: !!window.__game.world.sides[1].ai,
      spectate: window.__game.G.renderer.spectate,
      produced: window.__game.world.sides[0].produced + window.__game.world.sides[1].produced,
      panelHidden: document.getElementById('agentPanel').classList.contains('hidden'),
    }));
    assert.ok(info.ai0 && info.ai1 && info.spectate && info.panelHidden);
    assert.ok(info.produced >= 2, `both sides produce: ${info.produced}`);
    await page.screenshot({ path: 'tests/shot-spectate.png' });
    await page.click('#menuBtn');
    await page.uncheck('#spectateChk');
  });

  await browser.close();

  // ---- voice test with fake microphone (fixture WAV) ----
  const browser2 = await chromium.launch({
    chromiumSandbox: true,
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-audio-capture=assets/command-ru.wav',
    ],
  });
  const ctx = await browser2.newContext({ permissions: ['microphone'], viewport: { width: 1600, height: 900 } });
  const page2 = await ctx.newPage();
  const errs2 = [];
  page2.on('pageerror', e => errs2.push(String(e)));
  await page2.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' });
  await page2.click('#startBtn');
  await sleep(1500);
  await check('voice command via offline Vosk ASR', async () => {
    await page2.click('#micBtn');
    await page2.waitForSelector('#confirmModal:not(.hidden)', { timeout: 40000 });
    const transcript = await page2.textContent('#transcript');
    assert.ok(/брон|пушк/i.test(transcript), `transcript: ${transcript}`);
    const ledger = await page2.evaluate(() => window.__game.llm.ledger);
    assert.ok(ledger.services.asr.calls >= 1, 'ASR metered');
    await page2.click('#confirmOk');
    await sleep(300);
    const d = await page2.evaluate(() => window.__game.world.sides[0].design);
    assert.equal(d.weapon, 'cannon', 'voice pipeline changed the design');
    await page2.screenshot({ path: 'tests/shot-voice.png' });
    assert.deepEqual(errs2, []);
  });
  await browser2.close();
} finally {
  server.kill(); asr.kill();
}
console.log(failures ? `\n${failures} FAILURES` : '\nALL UI TESTS PASSED');
process.exit(failures ? 1 : 0);
