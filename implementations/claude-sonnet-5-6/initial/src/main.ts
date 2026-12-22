// Entry point: screens, camera controls and the frame loop.
import '@fontsource/rubik/latin-600.css';
import '@fontsource/rubik/latin-800.css';
import '@fontsource/rubik/cyrillic-600.css';
import '@fontsource/rubik/cyrillic-800.css';
import '@fontsource/roboto-condensed/latin-400.css';
import '@fontsource/roboto-condensed/latin-700.css';
import '@fontsource/roboto-condensed/cyrillic-400.css';
import '@fontsource/roboto-condensed/cyrillic-700.css';
import './style.css';
import { setLang } from './i18n/index.ts';
import { Match } from './match.ts';
import type { MatchMode } from './match.ts';
import { Renderer } from './render/renderer.ts';
import { Minimap } from './render/minimap.ts';
import { Hud } from './ui/hud.ts';
import { Menu, loadSettings, saveSettings } from './ui/menu.ts';
import { Voice } from './ui/voice.ts';
import { Audio } from './ui/audio.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#field')!;
const hudRoot = document.querySelector<HTMLElement>('#hud')!;
const settings = loadSettings();
setLang(settings.lang);

const renderer = new Renderer(canvas);
const voice = new Voice();
const audio = new Audio();
const params = new URLSearchParams(location.search);

let match: Match;
let minimap: Minimap | null = null;
let recorded = false;

const hud = new Hud(hudRoot, renderer, voice, audio, {
  menu: () => openMenu(),
  restart: () => begin(match.mode, match.levelId),
  next: () => {
    settings.level = match.levelId + 1;
    begin('campaign', settings.level);
  },
});

const menu = new Menu(document.querySelector<HTMLElement>('#menu')!, settings, (mode, level) => {
  audio.unlock();
  begin(mode, level);
});

function create(mode: MatchMode, levelId: number) {
  keepBalance();
  match = new Match({ mode, levelId, seed: settings.seed, provider: settings.provider, balance: settings.balance, limit: 100 });
  match.onStep = (w) => {
    renderer.ingest();
    if (mode !== 'demo') audio.events(w.events);
  };
  renderer.viewer = mode === 'spectate' || mode === 'demo' ? -1 : 0;
  renderer.setWorld(match.world);
  recorded = false;
}

function keepBalance() {
  if (!match || match.mode === 'demo') return;
  settings.balance = match.usage.balance;
  saveSettings(settings);
}

function begin(mode: MatchMode, levelId: number) {
  menu.hide();
  create(mode, levelId);
  hudRoot.style.display = 'block';
  hud.attach(match);
  minimap = new Minimap(hudRoot.querySelector<HTMLCanvasElement>('#minimap')!);
  const mapCanvas = minimap.canvas;
  const jump = (e: PointerEvent) => {
    const r = mapCanvas.getBoundingClientRect();
    const [x, y] = minimap!.toWorld(((e.clientX - r.left) * mapCanvas.width) / r.width, ((e.clientY - r.top) * mapCanvas.height) / r.height);
    renderer.centreOn(x, y);
  };
  mapCanvas.addEventListener('pointerdown', (e) => {
    mapCanvas.setPointerCapture(e.pointerId);
    jump(e);
  });
  mapCanvas.addEventListener('pointermove', (e) => {
    if (e.buttons) jump(e);
  });
}

/** A spectator battle plays behind the start screen. */
function openMenu() {
  create('demo', 4);
  // let the armies meet before anyone looks
  for (let i = 0; i < 20 * 75; i++) match.update(0.05);
  renderer.setWorld(match.world);
  hudRoot.style.display = 'none';
  hudRoot.innerHTML = '';
  hud.match = null;
  menu.show();
}

// ------------------------------------------------------------------ input

const keys = new Set<string>();
let drag: { x: number; y: number } | null = null;
let mouse = { x: -1, y: -1 };

canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointerup', () => (drag = null));
canvas.addEventListener('pointercancel', () => (drag = null));
canvas.addEventListener('pointerleave', () => (mouse = { x: -1, y: -1 }));
canvas.addEventListener('pointermove', (e) => {
  mouse = { x: e.clientX, y: e.clientY };
  if (drag) {
    renderer.pan(drag.x - e.clientX, drag.y - e.clientY);
    drag = { x: e.clientX, y: e.clientY };
  }
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  renderer.zoomAt(Math.exp(-e.deltaY * 0.0012), e.clientX, e.clientY);
}, { passive: false });

window.addEventListener('keydown', (e) => {
  const typing = e.target instanceof HTMLInputElement;
  if (e.code === 'Space' && e.ctrlKey && match.mode !== 'demo') {
    e.preventDefault();
    hudRoot.querySelector<HTMLButtonElement>('#mic')?.click();
    return;
  }
  if (typing) {
    if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
    return;
  }
  if (match.mode === 'demo') return;
  if (e.code === 'Space') {
    e.preventDefault();
    match.paused = !match.paused;
    hud.refresh();
  } else if (e.code === 'KeyF') renderer.toggleFit();
  else if (e.code === 'Enter') {
    e.preventDefault();
    hudRoot.querySelector<HTMLInputElement>('#order-text')?.focus();
  } else keys.add(e.code);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());
window.addEventListener('resize', () => renderer.resize());
window.addEventListener('beforeunload', keepBalance);

// ------------------------------------------------------------------ loop

let previous = performance.now();

function frame(now: number) {
  const dt = Math.min(0.1, (now - previous) / 1000);
  previous = now;
  const speed = 700 * dt;
  const dx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  const dy = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
  if (dx || dy) renderer.pan(dx * speed, dy * speed);

  const alpha = match.update(dt);
  if (match.mode === 'demo' && match.world.winner !== -1) openMenu();
  renderer.draw(alpha, match.paused ? 0 : dt);
  if (match.mode !== 'demo') {
    hud.frame(dt);
    minimap?.draw(match.world, renderer.viewer, renderer.camera);
    const e = mouse.x >= 0 && !drag ? renderer.pick(mouse.x, mouse.y) : null;
    renderer.hoverId = e?.id ?? 0;
    hud.tooltip(mouse.x, mouse.y);
    if (match.world.winner !== -1 && !recorded) {
      recorded = true;
      keepBalance();
      if (match.mode === 'campaign' && match.world.winner === 0) {
        settings.unlocked = Math.max(settings.unlocked, match.levelId + 1);
        saveSettings(settings);
      }
      hud.refresh();
    }
  }
  requestAnimationFrame(frame);
}

// URL shortcuts, handy for testing: ?play=3&mode=spectate&lang=en&agents=fixtures&seed=2
const lang = params.get('lang');
if (lang === 'ru' || lang === 'en' || lang === 'it') settings.lang = lang;
const agents = params.get('agents');
if (agents === 'rules' || agents === 'fixtures' || agents === 'http') settings.provider = agents;
if (params.get('seed')) settings.seed = Math.max(1, Number(params.get('seed')) || 1);
setLang(settings.lang);

openMenu();
const play = params.get('play');
if (play !== null) {
  const level = Math.max(0, Number(play) || 0);
  begin(params.get('mode') === 'spectate' ? 'spectate' : level === 0 ? 'arena' : 'campaign', level);
}
void voice.probe();
requestAnimationFrame(frame);

// read-only window into the running match for automated checks
(window as unknown as Record<string, unknown>).foundry = {
  get match() {
    return match;
  },
  renderer,
};
