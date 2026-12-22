// End-to-end check in Chromium against the built game (run `npm run build` first).
//
//   npm run e2e
//
// The microphone is faked with a recording of a Russian order, so the whole voice path is
// exercised: capture, offline recognition on the server, interpretation, confirmation.
// PYTHON selects the interpreter of the server (it needs the `vosk` package for speech).
// SHOTS=<dir> additionally saves screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const python = process.env.PYTHON ?? (existsSync('/opt/web-game/venv/bin/python') ? '/opt/web-game/venv/bin/python' : 'python3');
const audio = path('../fixtures/command-ru.wav');
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
assert.ok(existsSync(path('../../dist/index.html')), 'dist/ is missing: run `npm run build` first');

const server = spawn(python, [path('../../server/serve.py'), '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stderr.on('data', (d) => (serverLog += d));
const url = await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => {
    const found = String(d).match(/http:\/\/127\.0\.0\.1:\d+\//);
    if (found) resolve(found[0]);
  });
  server.on('exit', () => reject(new Error(`server exited:\n${serverLog}`)));
});

const browser = await chromium.launch({
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${audio}%noloop`],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, permissions: ['microphone'] });
const page = await context.newPage();
page.setDefaultTimeout(30_000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

let failed = 0;
let skipped = 0;
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const note = await fn();
    if (note === 'skip') skipped++;
    console.log(`${note === 'skip' ? 'SKIP' : 'ok  '} ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(e.message ?? e).split('\n').slice(0, 6).join('\n     ')}`);
  }
}
const shot = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const game = (fn, arg) => page.evaluate(fn, arg);
const ready = (mode) => page.waitForFunction((m) => window.foundry?.match?.mode === m, mode);

/** Run the simulation faster until the predicate (over the match) holds. */
async function fastForward(predicate, seconds = 1500) {
  return game(
    ([source, limit]) =>
      new Promise((resolve) => {
        const test = new Function('m', `return (${source})(m)`);
        const m = window.foundry.match;
        const end = m.world.time + limit;
        m.speed = 40;
        const tick = () => {
          const hit = test(m);
          if (!hit && m.world.winner === -1 && m.world.time < end) return requestAnimationFrame(tick);
          m.speed = 1;
          resolve(!!hit);
        };
        tick();
      }),
    [predicate.toString(), seconds],
  );
}

async function order(text) {
  // the engine limits how often an agent may be asked
  await page.waitForTimeout(900);
  const before = await game(() => window.foundry.match.agents.log?.length ?? 0);
  await page.fill('#hud input', text);
  await page.press('#hud input', 'Enter');
  return before;
}

await check('menu: campaign, three languages', async () => {
  await page.goto(url);
  assert.equal(await page.locator('.level').count(), 8);
  for (const [lang, title] of [['en', 'Foundry Front'], ['it', 'Fronte della Fucina'], ['ru', 'Кузница фронта']]) {
    await page.click(`[data-menu="lang:${lang}"]`);
    assert.equal(await page.locator('.menu h1').textContent(), title);
  }
  await shot('menu');
});

await check('arena: miners bring metal, the factory builds machines', async () => {
  await page.click('[data-menu="arena"]');
  await ready('arena');
  assert.ok(await fastForward((m) => m.world.sides[0].stats.metalMined >= 150 && m.world.sides[0].stats.produced >= 5, 200));
});

await check('voice order: recognised, shown with cost and stats, not applied before confirmation', async () => {
  const health = await (await fetch(`${url}api/health`)).json();
  if (!health.asr?.length) return 'skip';
  await page.waitForTimeout(900);
  await page.click('[data-cmd="mic"]');
  await page.waitForSelector('[data-cmd^="confirm"]');
  const pending = await game(() => ({
    action: window.foundry.match.agents.pending.choices[0].actions.find((a) => a.type === 'set_design'),
    current: window.foundry.match.world.sides[0].designs.A,
  }));
  assert.equal(pending.action.design.weapon, 'long');
  assert.equal(pending.action.design.armor, 'front');
  assert.equal(pending.current.weapon, 'mg');
  assert.ok((await page.locator('#hud table tr').count()) >= 6, 'comparison table');
  await shot('proposal');
});

await check('confirmation changes the design for the next batches, and the machines reach the field', async () => {
  if (!(await page.locator('[data-cmd^="confirm"]').count())) {
    await order('Усиль переднюю броню и поставь дальнобойную пушку');
    await page.waitForSelector('[data-cmd^="confirm"]');
  }
  const old = await game(() => window.foundry.match.world.units.filter((u) => u.design?.weapon === 'mg').length);
  await page.click('[data-cmd^="confirm"]');
  const after = await game(() => ({
    design: window.foundry.match.world.sides[0].designs.A,
    mg: window.foundry.match.world.units.filter((u) => u.design?.weapon === 'mg').length,
  }));
  assert.equal(after.design.weapon, 'long');
  assert.equal(after.mg, old, 'machines already built keep their design');
  const reached = await fastForward((m) => m.world.units.some((u) => u.side === 0 && u.design?.weapon === 'long'), 300);
  const state = await game(() => {
    const w = window.foundry.match.world;
    const s = w.sides[0];
    return JSON.stringify({ time: w.time | 0, winner: w.winner, metal: s.metal | 0, comp: s.comp | 0, supply: s.supplyUsed, factories: s.factories.map((f) => ({ blocked: f.blocked, batch: f.batch && { done: f.batch.done, size: f.batch.size, weapon: f.batch.design.weapon } })) });
  });
  assert.ok(reached, state);
  await shot('new-design');
});

await check('typed tactical order goes to the commander and is applied at once', async () => {
  await order('Наступайте клином и бейте по добытчикам');
  await page.waitForFunction(() => window.foundry.match.world.sides[0].tactics.focus === 'miners');
  assert.equal(await game(() => window.foundry.match.world.sides[0].tactics.formation), 'wedge');
});

await check('fixed LLM replies: an impossible wish is rejected, a broken reply changes nothing', async () => {
  await page.goto(`${url}?play=1&agents=fixtures&lang=ru`);
  await ready('campaign');
  const design = () => game(() => JSON.stringify(window.foundry.match.world.sides[0].designs));
  const start = await design();
  await order('Дай моим роботам неуязвимость');
  await page.waitForFunction(() => document.querySelector('#hud').textContent.includes('unknown armor invincible'));
  await order('Сломайся');
  await page.waitForTimeout(500);
  assert.equal(await design(), start);
  assert.equal(await page.locator('[data-cmd^="confirm"]').count(), 0);
  await order('Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть');
  await page.waitForSelector('[data-cmd="preview:1"]');
  await page.click('[data-cmd="cancel"]');
  assert.equal(await design(), start);
});

await check('usage window counts the calls made', async () => {
  await page.click('[data-cmd="usage"]');
  assert.match(await page.locator('.dialog').textContent(), /LLM/);
  assert.ok((await game(() => window.foundry.match.usage.entries?.length ?? 1)) >= 1);
  await shot('usage');
  await page.click('.dialog [data-cmd="close"]');
});

await check('campaign: fog of war, victory, next level, saved progress', async () => {
  await page.goto(`${url}?play=1&lang=ru&agents=rules`);
  await ready('campaign');
  assert.ok(await game(() => window.foundry.match.world.fogOn && window.foundry.match.world.sides[0].explored.includes(0)));
  // the rule commander stands in for the player
  await game(() => {
    const m = window.foundry.match;
    m.commanders.push({ ...m.commanders[0], side: 0 });
  });
  await fastForward((m) => m.world.winner !== -1);
  assert.equal(await game(() => window.foundry.match.world.winner), 0, 'level 1 is meant to be won');
  await page.waitForSelector('[data-cmd="next"]');
  await shot('victory');
  await page.click('[data-cmd="next"]');
  await page.waitForFunction(() => window.foundry.match.world.levelId === 2);
  assert.equal(await game(() => JSON.parse(localStorage.getItem('foundry-front.v1')).unlocked), 2);
});

await check('campaign: a building ordered from the panel is raised by a miner', async () => {
  await page.click('[data-cmd="tab:production"]');
  await fastForward((m) => m.world.sides[0].metal > 200 && m.world.sides[0].comp > 60, 200);
  await page.click('[data-cmd="build:turret"]');
  await page.waitForFunction(() => window.foundry.match.world.buildings.some((b) => b.side === 0 && b.type === 'turret'));
  await shot('frame');
  assert.ok(await fastForward((m) => m.world.buildings.some((b) => b.side === 0 && b.type === 'turret' && b.progress >= 1), 120));
});

await check('AI against AI: both sides build and fight, the spectator sees everything', async () => {
  await page.goto(`${url}?play=4&mode=spectate&lang=it`);
  await ready('spectate');
  assert.equal(await game(() => window.foundry.renderer.viewer), -1);
  assert.ok(await fastForward((m) => [0, 1].every((s) => m.world.sides[s].stats.damageDealt > 100), 600));
  await shot('spectate');
});

await check('no errors in the browser console', async () => {
  assert.deepEqual(errors, []);
});

await browser.close();
server.kill();
console.log(failed ? `\n${failed} check(s) failed` : `\nall checks passed${skipped ? `, ${skipped} skipped` : ''}`);
process.exit(failed ? 1 : 0);
