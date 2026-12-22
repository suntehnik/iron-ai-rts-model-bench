// Сквозная проверка собранной игры в Chromium: npm run build && npm run e2e [часть…]
// Части независимы и идут параллельно на одном сервере: play, voice, screens, limits.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url)), out = root + 'test-results/', port = 4300 + (process.pid % 500), url = `http://127.0.0.1:${port}/`;
const WAV = process.env.E2E_WAV ?? root + 'tests/fixtures/command-ru.wav', only = process.argv.slice(2);
mkdirSync(out, { recursive: true });
// Поддельный микрофон играет файл с момента открытия устройства. Тишина в начале повторяет игрока, который ждёт сигнала «говорите».
const MIC = out + 'mic.wav';
if (existsSync(WAV)) {
  const w = readFileSync(WAV), at = w.indexOf('data') + 8, pad = Buffer.alloc(Math.round(w.readUInt32LE(28) * 0.8 / 2) * 2), r = Buffer.concat([w.subarray(0, at), pad, w.subarray(at)]);
  r.writeUInt32LE(r.length - 8, 4); r.writeUInt32LE(r.length - at, at - 4); writeFileSync(MIC, r);
}
const srv = spawn('node', [root + 'server/index.mjs'], { env: { ...process.env, PORT: String(port), LLM_BASE_URL: '', LLM_MODEL: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ok, bad) => { srv.stdout.once('data', ok); srv.once('exit', () => bad(new Error('сервер не запустился'))); });

let failed = 0; const t0 = Date.now();
const G = (p, f, a) => p.evaluate(f, a);
async function part(name, args, set, run, viewport = { width: 1672, height: 941 }) {
  if (only.length && !only.includes(name)) return;
  const errors = [], ok = (c, s) => { console.log(`${c ? '  ✓' : '  ✗'} [${name}] ${s}`); if (!c) failed++; }, b = await chromium.launch({ args });
  try {
    const p = await (await b.newContext({ viewport, locale: 'ru-RU', permissions: ['microphone'] })).newPage();
    p.setDefaultTimeout(20000);
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); p.on('pageerror', (e) => errors.push(String(e)));
    await p.addInitScript((s) => { if (!localStorage.getItem('robot-foundry-v1')) localStorage.setItem('robot-foundry-v1', JSON.stringify(s)); }, { lang: 'ru', helped: true, volume: 0, tts: false, ...set });
    await p.goto(url); await p.waitForSelector('.homebox');
    await run(p, ok, (n) => p.screenshot({ path: `${out}e2e-${n}.png` }), errors);
    ok(!errors.length, 'в консоли нет ошибок' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  } catch (e) { ok(false, String(e.message ?? e).split('\n')[0]); for (const c of b.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${out}e2e-${name}-fail.png` }).catch(() => {}); }
  await b.close();
}
const order = async (p, text) => { await p.fill('.bubble', text); await p.press('.bubble', 'Enter'); await p.waitForFunction(() => window.__game.match.agents.busy === 0); };

await Promise.all([
  // Прототип из раздела 8: приказ → подтверждение → новая модель в поле → победа → следующий уровень.
  part('play', [], {}, async (p, ok, shot) => {
    ok(await p.locator('[data-level="2"]').isDisabled(), 'второй уровень закрыт до победы');
    await p.click('[data-level="1"]'); await p.click('[data-act=start]');
    await G(p, () => { window.__game.start('campaign', 1, 77); window.__game.settings.autonomy = 'off'; window.__game.match.agents.autonomy = 'off'; window.__game.fast(45); });
    const s0 = await G(p, () => { const S = window.__game.match.world.sides[0]; return { mined: S.stats.mined, built: S.stats.built }; });
    ok(s0.mined > 100 && s0.built > 0, `экономика идёт: добыто ${Math.round(s0.mined)}, выпущено ${s0.built}`);
    await order(p, 'Среднее шасси, поставь пушку и усиль лобовую броню');
    await p.waitForSelector('[data-act=confirm]'); await p.waitForFunction(() => document.querySelectorAll('.trial b.up, .trial b.down').length > 0);
    ok(await p.locator('.cmp tr').count() === 6 && await p.locator('.diff .d').count() >= 2, 'карточка показывает сравнение, детали, цену и время'); await shot('confirm');
    ok(await G(p, () => window.__game.match.world.sides[0].design.weapon) === 'mg', 'до подтверждения проект прежний');
    await p.click('[data-act=confirm]');
    ok(await G(p, () => window.__game.match.world.sides[0].design.chassis) === 'medium', 'подтверждённый проект принят');
    await order(p, 'Построй ещё один завод'); await order(p, 'Наступай');
    await G(p, () => { window.__game.fast(110); window.__game.hud.toFront(); }); await p.waitForTimeout(1500); await shot('battle');
    ok(await G(p, () => window.__game.match.world.units.some((u) => u.side === 0 && u.design.weapon === 'cannon' && u.design.chassis === 'medium')), 'новая модель вышла на поле');
    ok(await G(p, () => window.__game.match.world.buildings.filter((b) => b.side === 0 && b.type === 'factory').length) === 2, 'второй завод построен по приказу');
    for (let i = 0; i < 60 && !(await G(p, () => { window.__game.fast(20); return window.__game.match.ended; })); i++);
    const r = await G(p, () => ({ win: window.__game.match.world.winner, t: window.__game.match.world.time }));
    ok(r.win === 0, `победа за ${(r.t / 60).toFixed(1)} мин игрового времени`);
    await p.waitForSelector('[data-act=next]'); await shot('victory'); await p.click('[data-act=next]');
    ok(await G(p, () => window.__game.match.level.n) === 2, 'кнопка «Следующий уровень» открывает уровень 2');
    await p.reload(); await p.waitForSelector('.homebox'); ok(await p.locator('[data-level="2"]').isEnabled(), 'прогресс сохранился после перезагрузки');
  }),
  // Голос: файл подаётся в виртуальный микрофон, распознаёт локальный Vosk.
  part('voice', ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${MIC}%noloop`], { tts: true }, async (p, ok, shot) => {
    if (!existsSync(WAV)) { console.log('  – [voice] нет файла', WAV); return; }
    await p.waitForFunction(() => window.__game.health); const h = await G(p, () => window.__game.health);
    ok(h.asr.includes('ru') && h.tts, `локальный сервер: распознавание ${h.asr.join(', ')}, синтез ${h.tts}`);
    await p.click('[data-tab=prototype]'); await p.click('[data-act=start]'); const at = Date.now(); await p.click('[data-act=mic]');
    await p.waitForSelector('.mic.listen'); await p.waitForTimeout(700); await shot('listening');
    await p.waitForFunction(() => window.__game.match.agents.lastInstruction || window.__game.match.agents.log.some((l) => l.tone === 'warn'), null, { timeout: 25000 });
    const text = await G(p, () => window.__game.match.agents.lastInstruction); ok(/^усиль переднюю броню и поставь дальнобойную пушку$/.test(text), `распознано: «${text}» за ${((Date.now() - at) / 1000).toFixed(1)} с вместе с речью`);
    await p.waitForSelector('[data-act=confirm]'); const d = await G(p, () => window.__game.match.agents.pending.proposal.design); ok(d.weapon === 'longgun' && d.armorFront === 'heavy', `голосовой приказ дал проект: ${d.chassis}, ${d.weapon}, лоб ${d.armorFront}`); await shot('voice'); ok(await p.locator('[data-act=mic]').isVisible(), 'после записи микрофон снова доступен');
    await p.waitForFunction(() => window.__game.ledger.use.tts.calls > 0); const u = await G(p, () => window.__game.ledger.use); ok(u.asr.calls === 1 && u.asr.seconds > 1 && u.engineer.tokensIn > 0 && u.tts.seconds > 0, `учёт: ASR ${u.asr.seconds.toFixed(1)} с, TTS ${u.tts.seconds.toFixed(1)} с, токены ${u.engineer.tokensIn}/${u.engineer.tokensOut}`);
  }),
  // Экраны на трёх языках и разных размерах: нет непереведённых ключей и выпадающих панелей.
  part('screens', [], { unlocked: 8 }, async (p, ok, shot) => {
    const raw = () => G(p, () => (document.body.innerText.match(/\b(menu|res|st|slot|p|b|bt|pr|pl|ag|grp|card|is|ta|stance|formation|distance|target|route|ai|x|why|ev|end|tip|set|bill|help|unit|dep|role|lv|lt|un|en)\.[a-zA-Z0-9]+/g) ?? []).join());
    const overflow = () => G(p, () => { const bad = [], box = [...document.querySelectorAll('.top,.sys,.minimap,.prod,.preview,.agent,.dialog,.homebox')].filter((e) => e.offsetParent !== null).map((e) => [e.className, e.getBoundingClientRect()]); for (const [c, r] of box) if (r.left < -2 || r.right > innerWidth + 2 || r.bottom > innerHeight + 14 || r.top < -2) bad.push(c); for (let i = 0; i < box.length; i++) for (let j = i + 1; j < box.length; j++) { const a = box[i][1], b = box[j][1]; if (!/dialog|homebox/.test(box[i][0] + box[j][0]) && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 8) bad.push(box[i][0] + '×' + box[j][0]); } return bad.join('; '); });
    for (const [l, say] of [['ru', 'Больше брони, меньше скорости'], ['en', 'More armor, less speed'], ['it', 'Più corazza, meno velocità']]) {
      await p.click(`[data-lang=${l}]`); let keys = await raw(); await p.click('[data-level="6"]'); await shot('home-' + l); await p.click('[data-act=start]');
      await G(p, () => { window.__game.match.agents.autonomy = 'off'; window.__game.fast(40); }); await order(p, say); await p.waitForSelector('[data-act=confirm]'); await p.waitForTimeout(700); await shot('match-' + l); keys += await raw();
      await p.click('[data-act=menu]'); await p.click('[data-act=settings]'); keys += await raw(); await p.click('[data-act=close]'); await p.click('[data-act=exit]'); await p.waitForSelector('.homebox'); ok(!keys, `${l}: все строки переведены ${keys}`);
    }
    await p.click('[data-lang=ru]');
    for (const [w, h] of [[1672, 941], [1280, 720], [1920, 1080], [1024, 768]]) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(150); const a = await overflow(); await G(p, () => { window.__game.start('campaign', 6, 5); window.__game.match.agents.autonomy = 'off'; window.__game.fast(20); }); await p.waitForTimeout(700); const b = await overflow(); await shot(`size-${w}`); ok(!a && !b, `${w}×${h}: панели на месте ${a} ${b}`); await G(p, () => { window.__game.menu.d.toMenu(); }); await p.waitForSelector('.homebox'); }
  }),
  // Лимиты, отказ модели, стройка, туман, режим наблюдения и производительность.
  part('limits', [], { unlocked: 8, limit: 1 }, async (p, ok, shot, errors) => {
    await G(p, () => { window.__game.start('campaign', 4, 9); window.__game.match.agents.autonomy = 'off'; window.__game.fast(30); });
    const fog = await G(p, () => { const w = window.__game.match.world, e = w.units.filter((u) => u.side === 1); return { hidden: e.filter((u) => !w.sees(0, u.x, u.y)).length, all: e.length }; }); ok(fog.hidden > 0, `туман скрывает ${fog.hidden} из ${fog.all} машин противника`);
    for (let i = 0; i < 8 && !(await G(p, () => window.__game.ledger.blocked())); i++) await order(p, i % 2 ? 'Держи линию' : 'Наступай');
    const plan = await G(p, () => JSON.stringify(window.__game.match.world.sides[0].plan)), calls = await G(p, () => window.__game.ledger.use.tactician.calls); await order(p, 'Отступай');
    ok(await G(p, () => window.__game.ledger.blocked()) === 'limit' && await G(p, () => JSON.stringify(window.__game.match.world.sides[0].plan)) === plan && await G(p, () => window.__game.ledger.use.tactician.calls) === calls, 'лимит монет: новых запросов нет, прежний план действует');
    await p.click('[data-act=bill]'); ok(await p.locator('.bill tr[data-service]').count() === 4, 'детализация по четырём сервисам'); await shot('bill'); await p.click('[data-act=close]');
    await G(p, () => { const g = window.__game, S = g.match.world.sides[0]; g.ledger.limit = 99; S.metal += 600; S.comps += 200; }); await p.waitForTimeout(300); await p.click('[data-build=turret]'); await G(p, () => window.__game.fast(8)); await p.waitForTimeout(400);
    ok(await p.locator('.site').count() === 1, 'кнопка постройки ставит каркас, статус виден'); await shot('scaffold'); await G(p, () => window.__game.fast(60)); ok(await G(p, () => window.__game.match.world.buildings.some((b) => b.side === 0 && b.type === 'turret' && b.done)), 'добытчик достроил турель');
    await G(p, () => { const g = window.__game; g.settings.provider = 'http'; g.menu.d.changed('provider'); }); const bal = await G(p, () => window.__game.ledger.balance), old = await G(p, () => window.__game.match.world.sides[0].design.weapon); await order(p, 'Поставь лазер');
    ok(await G(p, () => window.__game.ledger.balance) === bal && await G(p, () => window.__game.match.world.sides[0].design.weapon) === old && await G(p, () => window.__game.ledger.use.engineer.errors) === 2, 'сбой сетевой LLM (503): монеты не списаны, игра продолжается');
    errors.splice(0, errors.length, ...errors.filter((e) => !/503/.test(e))); // ожидаемый отказ ненастроенного прокси
    await G(p, () => { const g = window.__game; g.settings.provider = 'fixture'; g.settings.enemyLlm = true; g.start('spectate', 7, 3); }); for (let i = 0; i < 12; i++) { await G(p, () => window.__game.fast(20)); await p.waitForTimeout(500); }
    const s = await G(p, () => window.__game.match.generals.map((g) => g.decisions)); ok(s.length === 2 && s.every((n) => n > 1) && Math.abs(s[0] - s[1]) <= 3, `ИИ против ИИ: решений LLM-генералов ${s.join(' и ')}`); await shot('spectate');
    await G(p, () => { window.__game.perf.worst = 0; }); await p.waitForTimeout(3000); const f = await G(p, () => ({ ...window.__game.perf, items: window.__game.scene.stats.items, units: window.__game.match.world.units.length })); console.log(`    кадр ${f.frame.toFixed(1)} мс в среднем, худший ${f.worst.toFixed(1)} мс, объектов ${f.items}, машин ${f.units} (программный рендер без GPU)`);
  }),
]);
srv.kill();
console.log(failed ? `Ошибок: ${failed}` : 'Все сквозные проверки пройдены', `(${((Date.now() - t0) / 1000).toFixed(0)} с)`);
process.exit(failed ? 1 : 0);
