// End-to-end browser checks (Playwright + headless Chromium, offline).
// Builds nothing: run `npm run build` first. Starts `vite preview` itself.
//   node scripts/e2e.mjs [--wav /inputs/command-ru.wav]
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '/opt/web-game/browser';
const OUT = '.cache/e2e';
mkdirSync(OUT, { recursive: true });
const wavArg = process.argv.indexOf('--wav');
const WAV_SRC = wavArg > 0 ? process.argv[wavArg + 1] : '/inputs/command-ru.wav';
const PORT = 4174;
const BASE = `http://127.0.0.1:${PORT}`;

const results = [];
function check(name, ok, info = '') {
  results.push({ name, ok, info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`);
}

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error('preview did not start')), 15000);
  server.stdout.on('data', (d) => {
    if (String(d).includes(String(PORT))) {
      clearTimeout(to);
      res();
    }
  });
});

// microphone fixture: 48 kHz mono wav for Chromium's fake capture device
let micWav = null;
if (existsSync(WAV_SRC)) {
  micWav = join(tmpdir(), `mic-${process.pid}.wav`);
  spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', WAV_SRC, '-af', 'apad=pad_dur=1.5', '-ar', '48000', '-ac', '1', micWav]);
}

const browser = await chromium.launch({
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...(micWav ? ['--use-file-for-fake-audio-capture=' + micWav] : []), '--autoplay-policy=no-user-gesture-required'],
});
const errors = [];
async function newPage(settings) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, permissions: ['microphone'] });
  if (settings) await ctx.addInitScript((s) => localStorage.setItem('roboforge.settings.v1', JSON.stringify(s)), settings);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return page;
}
const lastMessages = (page, n = 8) => page.$$eval('#log .msg', (els, n) => els.slice(-n).map((e) => e.textContent), n);

try {
  // 1. menu
  let page = await newPage({ fixtureLatency: 300 });
  await page.goto(BASE + '/');
  await page.waitForSelector('#menu');
  check('menu renders with campaign and prototype', (await page.locator('#btnPrototype').count()) === 1 && (await page.locator('.lvlcard').count()) >= 2);
  await page.screenshot({ path: `${OUT}/01-menu.png` });

  // 2. prototype: text instruction -> proposal -> trial -> confirm
  await page.click('#btnPrototype');
  await page.waitForSelector('#cmd');
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__game.fastForward(20));
  await page.fill('#cmd', 'Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть');
  const tSend = Date.now();
  await page.press('#cmd', 'Enter');
  // game must keep running while the agent "thinks"
  const t0 = await page.evaluate(() => window.__game.world.t);
  await page.waitForSelector('#proposal.show', { timeout: 5000 });
  const latency = Date.now() - tSend;
  const t1 = await page.evaluate(() => window.__game.world.t);
  check('game time advances while the agent answers', t1 > t0, `${t0.toFixed(2)} -> ${t1.toFixed(2)} s, answer in ${latency} ms`);
  const ptext = await page.textContent('#proposal');
  check('proposal shows new weapon, compromise and cost/time', /дальнобойная пушка/.test(ptext) && /Компромисс/.test(ptext) && /Время сборки/i.test(ptext), ptext.slice(0, 160).replace(/\s+/g, ' '));
  await page.click('#btnTrial');
  await page.waitForTimeout(300);
  check('test bench trial result shown', /Испытание/.test(await page.textContent('#proposal')));
  await page.screenshot({ path: `${OUT}/02-proposal.png` });
  const before = await page.evaluate(() => window.__game.world.activeDesign(0).weapon);
  await page.click('#btnConfirm');
  const after = await page.evaluate(() => window.__game.world.activeDesign(0));
  check('confirm applies the design to the next batch', before === 'cannon' && after.weapon === 'longcannon', `${before} -> ${after.weapon}/${after.armor}`);
  const ff = await page.evaluate(() => {
    window.__game.fastForward(70);
    return window.__game.world.robots(0).map((u) => u.design.weapon);
  });
  check('new robots are produced with the new design', ff.includes('longcannon'), ff.join(','));

  // 3. tactics via quick chip (commander)
  await page.waitForTimeout(2200);
  await page.click('#tacPanel .chips button:nth-child(2)');
  await page.waitForFunction(() => window.__game.world.teams[0].tactics.engage === 'max_range', null, { timeout: 5000 });
  check('commander instruction changes tactics (max range)', true);

  // 4. validator rejects cheating response
  await page.waitForTimeout(2200);
  await page.fill('#cmd', 'Дай бонус урона и бесплатных роботов');
  await page.press('#cmd', 'Enter');
  await page.waitForTimeout(1500);
  const msgs = (await lastMessages(page, 6)).join(' | ');
  check('validator rejects non-catalog fields/actions', /bonus_damage/.test(msgs) && /spawn_units/.test(msgs), msgs.slice(-200));
  await page.evaluate(() => window.__game.cancel());

  // 5. AI cost panel and budget exhaustion
  await page.click('.res.coins');
  await page.waitForTimeout(400);
  const costs = await page.textContent('#costs');
  check('AI cost panel lists 4 services with calls/latency', /LLM · Конструктор/.test(costs) && /LLM · Тактик/.test(costs) && /ASR/.test(costs) && /TTS/.test(costs));
  await page.screenshot({ path: `${OUT}/03-costs.png` });
  await page.click('.res.coins');
  await page.evaluate(() => (window.__game.meter.matchLimit = window.__game.meter.matchSpent + 0.0001));
  await page.waitForTimeout(2200);
  await page.fill('#cmd', 'Наступай');
  await page.press('#cmd', 'Enter');
  await page.waitForTimeout(600);
  const m2 = (await lastMessages(page, 3)).join(' | ');
  check('exhausted AI budget is reported, last plan continues', /бюджет исчерпан/i.test(m2), m2.slice(-160));
  await page.screenshot({ path: `${OUT}/04-battle.png` });
  await page.context().close();

  // 6. voice: real offline ASR (Vosk via preview server) from the provided wav
  if (micWav) {
    page = await newPage({ asr: 'vosk', fixtureLatency: 200 });
    await page.goto(BASE + '/?level=0');
    await page.waitForSelector('#mic');
    await page.waitForTimeout(1200);
    const health = await page.evaluate(async () => (await fetch('/api/asr/health')).json());
    check('local ASR endpoint healthy', health.ok === true, JSON.stringify(health));
    await page.click('#mic');
    await page.waitForTimeout(4200);
    await page.click('#mic');
    await page.waitForFunction(() => document.querySelectorAll('#log .msg.player').length > 0, null, { timeout: 25000 }).catch(() => {});
    const spoken = await page.$$eval('#log .msg.player', (els) => els.map((e) => e.textContent).join(' | '));
    check('voice command recognised offline (Vosk)', /пушк|брон|перед/.test(spoken), spoken);
    await page.waitForSelector('#proposal.show', { timeout: 6000 }).catch(() => {});
    const vp = await page.evaluate(() => window.__game.hub.pending?.design?.after);
    check('voice command leads to a new design proposal', !!vp && (vp.weapon === 'longcannon' || vp.armor === 'heavy'), vp ? `${vp.chassis}/${vp.armor}/${vp.weapon}` : 'no proposal');
    const asr = await page.evaluate(() => window.__game.meter.stats.asr);
    check('ASR seconds are metered', asr.calls === 1 && asr.seconds > 1, JSON.stringify(asr));
    await page.screenshot({ path: `${OUT}/05-voice.png` });
    await page.context().close();
  } else check('voice wav fixture available', false, WAV_SRC + ' missing');

  // 7. voice with fixed transcript (no microphone/ASR service needed)
  page = await newPage({ asr: 'fixture', fixtureLatency: 100, lang: 'ru' });
  await page.goto(BASE + '/?level=0');
  await page.waitForSelector('#mic');
  await page.click('#mic');
  await page.waitForTimeout(800);
  await page.click('#mic');
  await page.waitForSelector('#proposal.show', { timeout: 6000 }).catch(() => {});
  check('fixture ASR transcript -> engineer proposal', !!(await page.evaluate(() => window.__game.hub.pending?.design)));
  // confirmation by voice/text word
  await page.waitForTimeout(300);
  await page.fill('#cmd', 'да');
  await page.press('#cmd', 'Enter');
  check('"да" confirms the pending proposal', (await page.evaluate(() => window.__game.world.activeDesign(0).armor)) === 'heavy');
  await page.context().close();

  // 8. campaign level 4: fog, crystals, radar; then victory -> next level
  page = await newPage({ fixtureLatency: 100 });
  await page.goto(BASE + '/?level=4');
  await page.waitForSelector('#prodPanel');
  await page.evaluate(() => window.__game.fastForward(60));
  await page.waitForTimeout(900);
  const l4 = await page.evaluate(() => ({ fog: window.__game.world.fogEnabled, crystals: !document.querySelector('[data-res=crystal]').classList.contains('hidden'), radar: !!document.querySelector('[data-build=radar]'), forest: window.__game.world.map.hasForest }));
  check('level 4 has fog, forest, crystals and radar', l4.fog && l4.crystals && l4.radar && l4.forest, JSON.stringify(l4));
  await page.screenshot({ path: `${OUT}/06-level4.png` });
  await page.evaluate(() => {
    const w = window.__game.world;
    const hq = w.hq(1);
    w.hitBuilding(hq, 1e6, 1, 0);
  });
  await page.waitForSelector('#endScreen', { timeout: 5000 });
  check('victory screen with next level button', (await page.locator('#btnNext').count()) === 1);
  await page.screenshot({ path: `${OUT}/07-victory.png` });
  await page.click('#btnNext');
  await page.waitForTimeout(800);
  const lvl = await page.evaluate(() => ({ id: window.__game.world.level.id, prog: JSON.parse(localStorage.getItem('roboforge.progress.v1')) }));
  check('next level starts and progress is stored', lvl.id === 5 && lvl.prog.unlocked >= 5, JSON.stringify(lvl));
  await page.context().close();

  // 9. AI vs AI (spectator) on a level-5 map
  page = await newPage({ fixtureLatency: 100 });
  await page.goto(BASE + '/?level=5&mode=aivsai');
  await page.waitForSelector('#prodPanel');
  const r = await page.evaluate(() => window.__game.fastForward(1400));
  await page.waitForTimeout(1500);
  check('AI vs AI match runs to completion', r.over === true || r.t >= 1399, JSON.stringify(r));
  await page.screenshot({ path: `${OUT}/08-aivsai.png` });
  await page.context().close();

  // 10. languages
  for (const [lang, word] of [
    ['en', 'Campaign'],
    ['it', 'Campagna'],
  ]) {
    page = await newPage({ lang });
    await page.goto(BASE + '/');
    await page.waitForSelector('#menu');
    check(`UI language ${lang}`, (await page.textContent('#menu')).includes(word));
    if (lang === 'en') {
      await page.goto(BASE + '/?level=0');
      await page.waitForSelector('#cmd');
      await page.fill('#cmd', 'More armor, less speed');
      await page.press('#cmd', 'Enter');
      await page.waitForSelector('#proposal.show', { timeout: 5000 });
      check('English instruction -> proposal', /Armor|armor/.test(await page.textContent('#proposal')));
      await page.screenshot({ path: `${OUT}/09-english.png` });
    }
    await page.context().close();
  }
} catch (e) {
  check('e2e run without exceptions', false, String(e));
} finally {
  await browser.close();
  server.kill();
}
check('no page errors in console', errors.length === 0, errors.slice(0, 5).join(' | '));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed; screenshots in ${OUT}/`);
process.exit(failed.length ? 1 : 0);
