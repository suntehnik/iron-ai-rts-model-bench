import '@fontsource/roboto-condensed/cyrillic-400.css';
import '@fontsource/roboto-condensed/cyrillic-700.css';
import '@fontsource/roboto-condensed/latin-400.css';
import '@fontsource/roboto-condensed/latin-700.css';
import '@fontsource/russo-one/cyrillic-400.css';
import '@fontsource/russo-one/latin-400.css';
import './style.css';
import { Ledger } from './agents/billing.ts';
import { Recorder, Speaker, probeServer, type Health } from './agents/voice.ts';
import { Match, TestStand, makeClient } from './game.ts';
import { Atlas } from './render/atlas.ts';
import { RobotBank } from './render/robots.ts';
import { Scene } from './render/scene.ts';
import type { Mode } from './sim/match.ts';
import { Hud } from './ui/hud.ts';
import { h } from './ui/dom.ts';
import { setLang, t } from './ui/i18n.ts';
import { Menu } from './ui/menu.ts';
import { Sound } from './ui/sound.ts';
import { loadSettings, saveSettings } from './ui/store.ts';

const ui = document.getElementById('ui')!, canvas = document.getElementById('scene') as HTMLCanvasElement, settings = loadSettings(), save = (): void => saveSettings(settings);
setLang(settings.lang);
const loading = h('div.loading', null, h('b', null, t('title')), h('span', null, t('menu.loading'))); ui.append(loading);

const atlas = new Atlas(), bank = new RobotBank(), scene = new Scene(canvas, atlas, bank), sound = new Sound(), stand = new TestStand(), rec = new Recorder(), speaker = new Speaker();
const ledger = new Ledger(settings.balance, settings.limit, (b) => { settings.balance = b; save(); });
let health: Health | null = null, match: Match | null = null, resumeSpeed = 1, demo = false, seq = 0;
sound.volume = settings.volume; speaker.enabled = settings.tts;

const hud = new Hud({ scene, atlas, bank, settings, ledger, stand, sound, toggleMic: () => void toggleMic(), menu: openPause, bill: () => { freeze(); menu.bill(unfreeze); } });
const menu = new Menu({
  settings, ledger, health: () => health, match: () => match, start: (mode, level) => start(mode, level), resume: unfreeze, toMenu: showHome, click: () => { sound.unlock(); sound.ui('click'); },
  restart: () => { if (match) start(match.mode, match.level.n); },
  changed: (k) => {
    save();
    if (k === 'lang') { setLang(settings.lang); document.documentElement.lang = settings.lang; document.title = t('title'); if (match) { match.agents.lang = settings.lang; if (!demo) hud.rebuild(); } }
    if (k === 'volume') sound.setVolume(settings.volume);
    if (k === 'tts') { speaker.enabled = settings.tts; if (!settings.tts) speaker.stop(); }
    if (k === 'limit') ledger.limit = settings.limit;
    if (k === 'autonomy' && match) match.agents.autonomy = settings.autonomy;
    if (k === 'provider' && match) match.agents.client = makeClient(settings);
  },
});

function load(mode: Mode, level: number, seed: number): void {
  match?.dispose(); rec.stop(); speaker.stop(); ledger.resetMatch(); ledger.limit = settings.limit;
  match = new Match(mode, level, seed, settings, ledger);
  const m = match;
  scene.setWorld(m.world, m.me);
  bank.prepare(m.world.sides[0].design, 0); bank.prepare(m.world.sides[1].design, 1);
  m.onEvents = (ev) => scene.onEvents(ev, (k, x, y, big) => {
    if (demo) return;
    const [sx, sy] = scene.screen(x, y), dx = (sx - scene.vw / 2) / scene.vw, dy = (sy - scene.vh / 2) / scene.vh;
    sound.battle(k, Math.max(0, 1 - Math.hypot(dx, dy) * 1.15), dx * 1.6, big);
  });
}
function start(mode: Mode, level: number, seed = 1000 + (Date.now() % 1e6) + seq++): void {
  demo = false; menu.hide(); load(mode, level, seed);
  const m = match!;
  hud.root.hidden = false; hud.setMatch(m);
  m.onInfo = (e) => hud.onInfo(e);
  m.agents.verify = async (a, b, foe) => { const cr = m.world.cfg.crystals, [x, y] = await Promise.all([stand.run(a, foe, cr), stand.run(b, foe, cr)]); return x.score > y.score + 0.05 && x.score > -0.15; };
  m.agents.onSpeak = (text) => void speak(text);
  m.onEnd = (win) => {
    if (m.mode === 'campaign' && win === 0) { const n = m.level.n; settings.unlocked = Math.max(settings.unlocked, n + 1); settings.best[n] = Math.min(settings.best[n] ?? 1e9, Math.round(m.world.time)); save(); }
    speaker.stop(); rec.stop(); sound.ui(m.me < 0 || win === 0 ? 'win' : 'lose');
    const q = m.world.map.hq[1 - win]!; scene.lookAt(q.x, q.y); // камера показывает гибель штаба, затем появляется окно
    setTimeout(() => { if (match === m) menu.end(m, win); }, 2600);
  };
  if (!settings.helped && mode !== 'spectate') { settings.helped = true; save(); freeze(); menu.help(unfreeze); }
}
/** Стартовый экран: за меню идёт показательный бой на ровной арене. */
function showHome(): void { demo = true; hud.root.hidden = true; hud.closePop(); load('spectate', 0, 7 + seq++); match!.onEnd = () => { if (demo) setTimeout(() => { if (demo) showDemo(); }, 3000); }; for (let i = 0; i < 1500; i++) match!.step(); menu.home(); }
function showDemo(): void { load('spectate', 0, 7 + seq++); match!.onEnd = () => { if (demo) setTimeout(showDemo, 3000); }; }
function freeze(): void { if (match && !demo) { if (match.speed) resumeSpeed = match.speed; match.speed = 0; hud.tick(); } }
function unfreeze(): void { menu.hide(); if (match && !demo) { match.speed = resumeSpeed || 1; hud.tick(); } canvas.focus({ preventScroll: true }); }
function openPause(): void { if (!match || demo || match.ended) return; freeze(); menu.pause(); }

// ───────── Голос ─────────
async function toggleMic(): Promise<void> {
  const m = match; if (!m || demo || m.me < 0) return;
  sound.unlock();
  if (rec.active) { rec.stop(); return; }
  if (hud.mic === 'think') return;
  if (ledger.blocked()) { m.agents.say('system', t('ai.' + ledger.blocked()), 'warn'); return; }
  speaker.stop(); hud.setMic('think');
  const id = 'asr-' + Date.now(), watch = setInterval(() => { if (!rec.active && hud.mic === 'listen') hud.setMic('think'); }, 80);
  try {
    const r = await rec.listen(settings.lang, health, () => { hud.setMic('listen'); sound.ui('mic'); });
    if (match !== m) return;
    ledger.charge(id, 'asr', r); // распознавание оплачивается один раз за фразу
    if (!r.text) { m.agents.say('system', t('ag.silence'), 'warn'); return; }
    hud.heard(r.text); void m.agents.submit(r.text);
  } catch (e) {
    const s = e instanceof Error ? e.message : ''; if (match !== m) return;
    if (s === 'short') m.agents.say('system', t('ag.silence'), 'warn');
    else { ledger.fail('asr'); m.agents.say('system', t(s === 'unavailable' || (e instanceof DOMException && /NotAllowed|NotFound/.test(e.name)) ? 'ag.nomic' : 'ag.noasr'), 'warn'); hud.focusInput(); }
  } finally { clearInterval(watch); hud.setMic('off'); }
}
async function speak(text: string): Promise<void> {
  if (!settings.tts || ledger.blocked() || rec.active) return;
  const id = 'tts-' + Date.now() + '-' + seq++;
  try { const r = await speaker.say(text, settings.lang, health); if (r.seconds > 0) ledger.charge(id, 'tts', r); } catch { ledger.fail('tts'); }
}

// ───────── Управление ─────────
const keys = new Set<string>(); let drag: { x: number; y: number; moved: number } | null = null;
const typing = (e: Event): boolean => e.target instanceof HTMLInputElement;
canvas.addEventListener('pointerdown', (e) => { sound.unlock(); if (demo) return; (document.activeElement as HTMLElement | null)?.blur(); hud.closePop(); drag = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY; if (drag.moved > 5) { scene.pan(-dx, -dy, true); canvas.classList.add('drag'); } });
const drop = (e: PointerEvent): void => { if (drag && drag.moved <= 5 && match) { const r = canvas.getBoundingClientRect(); hud.picked = scene.pick(e.clientX - r.left, e.clientY - r.top); hud.tick(); } drag = null; canvas.classList.remove('drag'); };
canvas.addEventListener('pointerup', drop); canvas.addEventListener('pointercancel', () => { drag = null; canvas.classList.remove('drag'); });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (!demo) scene.zoom(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0014), e.clientX, e.clientY); }, { passive: false });
window.addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.code === 'Escape') { if (typing(e)) (e.target as HTMLElement).blur(); else if (menu.open.startsWith('pause')) unfreeze(); else if (!menu.open) openPause(); return; }
  if (typing(e) || demo || menu.open || !match || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target instanceof HTMLButtonElement && (e.code === 'Space' || e.code === 'Enter')) return;
  keys.add(e.code);
  if (e.repeat) return;
  if (e.code === 'KeyV') void toggleMic();
  else if (e.code === 'KeyP') hud.setSpeed(match.speed ? 0 : 1);
  else if (e.code === 'Space') { e.preventDefault(); hud.toFront(); }
  else if (e.code === 'KeyT' || e.code === 'Enter') { e.preventDefault(); hud.focusInput(); }
  else if (/^Digit[123]$/.test(e.code)) hud.setSpeed(Number(e.code[5]));
  else if (e.code === 'Equal') scene.zoom(1.2); else if (e.code === 'Minus') scene.zoom(1 / 1.2);
});
window.addEventListener('keyup', (e: KeyboardEvent) => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
addEventListener('resize', () => scene.resize());
document.addEventListener('visibilitychange', () => { if (document.hidden && match && !demo && !menu.open && !match.ended) openPause(); });

let last = performance.now(), hudT = 0; const perf = { fps: 60, frame: 0, worst: 0 };
function loop(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000), real = now - last; last = now; const t0 = performance.now();
  if (match) {
    if (keys.size) { const v = 900 * dt, dx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0), dy = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0); if (dx || dy) scene.pan(dx * v, dy * v); }
    match.advance(dt);
    scene.render(dt, match.speed ? match.alpha : 1, match.ended ? 1 : match.speed);
    if (!demo) { hud.level = rec.level; hud.frame(dt); hudT += dt; if (hudT > 0.16) { hudT = 0; hud.tick(); } }
  }
  if (real > 0) perf.fps = perf.fps * 0.95 + (1000 / real) * 0.05; const f = performance.now() - t0; perf.frame = perf.frame * 0.95 + f * 0.05; perf.worst = Math.max(perf.worst * 0.995, f);
  requestAnimationFrame(loop);
}
/** Точка доступа для автоматических проверок (scripts/e2e.mjs). */
Object.assign(window, { __game: { get match() { return match; }, scene, hud, menu, ledger, settings, bank, perf, start, get health() { return health; }, fast(sec: number) { const m = match!; const n = Math.round(sec / 0.05); for (let i = 0; i < n && !m.ended; i++) m.step(); } } });

document.documentElement.lang = settings.lang; document.title = t('title');
try {
  await Promise.all([atlas.load(), document.fonts.load('400 16px "Roboto Condensed"'), document.fonts.load('700 16px "Roboto Condensed"'), document.fonts.load('400 30px "Russo One"')]);
  hud.root.hidden = true; ui.append(hud.root, menu.root); scene.resize(); showHome(); loading.remove(); requestAnimationFrame(loop);
  void probeServer().then((v) => { health = v; if (settings.provider === 'http' && !v?.llm.configured) { settings.provider = 'fixture'; if (match) match.agents.client = makeClient(settings); } });
} catch (e) { loading.replaceChildren(h('b', null, 'Ошибка загрузки'), h('span', null, String(e))); console.error(e); }
