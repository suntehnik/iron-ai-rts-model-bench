import '@fontsource/russo-one/400.css';
import '@fontsource/rubik/400.css';
import '@fontsource/rubik/500.css';
import '@fontsource/rubik/600.css';
import './ui/styles.css';
import { World, DT, Team } from './sim/world';
import { getLevel, LAST_STORY_LEVEL } from './sim/levels';
import { RuleAI } from './sim/ai';
import { Renderer, drawMinimap, minimapToWorld } from './render/renderer';
import { toWorld } from './render/iso';
import { Hud, GameApi, h } from './ui/hud';
import { t, setLang, LANGS, Lang } from './ui/i18n';
import { AgentHub } from './agents/hub';
import { FixtureProvider, OpenAICompatProvider, LLMProvider } from './agents/provider';
import { Meter } from './agents/metering';
import { Voice, AsrMode } from './agents/voice';
import { AgentRole } from './agents/actions';
import { BuildingType } from './sim/buildings';
import { runTrial, TrialResult } from './sim/trial';
import { Settings, loadSettings, saveSettings, loadProgress, saveProgress, loadBalance, saveBalance } from './ui/settings';
import { calcStats } from './sim/parts';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLElement;
const renderer = new Renderer(canvas);
let settings: Settings = loadSettings();
setLang(settings.lang);
document.documentElement.lang = settings.lang;
const meter = new Meter(loadBalance(), settings.matchLimit);
meter.onChange = () => saveBalance(meter.balance);

function makeProvider(): LLMProvider {
  if (settings.provider === 'http') return new OpenAICompatProvider({ baseUrl: settings.httpBaseUrl, model: settings.httpModel, apiKey: settings.httpKey, timeoutMs: 12000 });
  return new FixtureProvider(settings.fixtureLatency);
}

let resolvedAsr: AsrMode = 'fixture';
async function resolveAsr() {
  if (settings.asr !== 'auto') resolvedAsr = settings.asr;
  else if (await Voice.voskAvailable()) resolvedAsr = 'vosk';
  else if (Voice.webSpeechAvailable()) resolvedAsr = 'webspeech';
  else resolvedAsr = 'fixture';
}
void resolveAsr();

type Mode = 'player' | 'aivsai';

class Game implements GameApi {
  world: World;
  hub: AgentHub;
  enemyHub: AgentHub | null = null;
  meter = meter;
  voice: Voice;
  hud: Hud;
  speed = 1;
  paused = false;
  spectator: boolean;
  enemyAI: RuleAI;
  playerAI: RuleAI | null = null;
  acc = 0;
  last = performance.now();
  running = true;
  endShown = false;
  keys = new Set<string>();
  private lastHud = 0;
  private lostWindow: number[] = [];

  constructor(
    public levelId: number,
    public mode: Mode,
  ) {
    const lv = getLevel(levelId);
    this.spectator = mode === 'aivsai';
    this.world = new World({ level: lv, fair: mode === 'aivsai', spectator: this.spectator });
    meter.matchLimit = settings.matchLimit;
    meter.resetMatch();
    const provider = makeProvider();
    this.hub = new AgentHub(this.world, 0, provider, meter, () => settings.lang, { autoConfirm: settings.autoConfirm, autonomous: settings.autonomous }, (k, v) => t(k, v));
    this.enemyAI = new RuleAI(this.world, 1, mode === 'aivsai' ? 'balanced' : lv.doctrine);
    if (settings.enemyLlm) {
      // enemy general: LLM commander with the same rate limits; economy/design stay rule-based
      this.enemyHub = new AgentHub(this.world, 1, makeProvider(), new Meter(1e6, 1e6), () => 'en', { autoConfirm: true, autonomous: true }, (k, v) => t(k, v));
      this.enemyAI.manageTactics = false;
    }
    if (mode === 'aivsai') this.playerAI = new RuleAI(this.world, 0, 'balanced');
    this.voice = new Voice(meter, () => settings.lang);
    this.voice.mode = resolvedAsr;
    this.voice.ttsEnabled = settings.tts;
    renderer.viewTeam = 0;
    renderer.spectator = this.spectator;
    const hq = this.world.hq(0)!;
    renderer.centerOn(hq.x + 12, hq.y - 8);
    renderer.cam.zoom = window.innerWidth > 1500 ? 1.3 : 1.05;
    this.hud = new Hud(ui, this);
    this.hub.onMessage = (m) => {
      this.hud.addMessage(m);
      if (m.from === 'engineer' || m.from === 'commander') this.voice.speak(m.text);
    };
    this.hub.onPlan = (p) => this.hud.setPlan(p);
    this.world.listeners.push((e) => this.onEvent(e.team, e.type, e.data));
    this.hub.post('system', t('help'), { kind: 'info' });
    if (this.spectator) this.hub.post('system', t('spectator'), { kind: 'info' });
  }

  private onEvent(team: Team, type: string, data?: Record<string, string | number>) {
    if (team === 1) {
      if (this.enemyHub && (type === 'hq_attacked' || type === 'enemy_design_spotted')) void this.enemyHub.onEvent(type);
      return;
    }
    switch (type) {
      case 'hq_attacked':
        this.hud.toast(t('hqAttacked'), true);
        void this.hub.onEvent('hq_attacked');
        break;
      case 'batch_launched':
        this.hud.toast(`${t('batchLaunched')}: ${data?.count}× «${data?.name}»`);
        break;
      case 'enemy_design_spotted':
        this.hud.toast(t('newEnemyModel'));
        void this.hub.onEvent('enemy_design_spotted');
        break;
      case 'building_done':
        this.hud.toast(`${t('buildingDone')}: ${t('b.' + data?.type)}`);
        break;
      case 'building_lost':
        this.hud.toast(`${t('buildingLost')}: ${t('b.' + data?.type)}`, true);
        break;
      case 'unit_lost':
        this.lostWindow.push(this.world.t);
        this.lostWindow = this.lostWindow.filter((x) => this.world.t - x < 20);
        if (this.lostWindow.length >= 5) {
          this.lostWindow = [];
          void this.hub.onEvent('heavy_losses');
        }
        break;
    }
  }

  // ---------------------------------------------------------- GameApi
  instruct(text: string, role?: AgentRole) {
    if (this.spectator) return;
    const n = text.trim().toLowerCase();
    // confirmation / cancellation by voice or text is handled locally (no LLM call)
    if (this.hub.pending && /^(да|подтверждаю|подтвердить|ок|yes|confirm|ok|sì|si|conferma)$/.test(n)) return this.confirm();
    if (this.hub.pending && /^(нет|отмена|отменить|no|cancel|annulla)$/.test(n)) return this.cancel();
    void this.hub.instruct(text, role);
  }
  confirm() {
    this.hub.confirm();
  }
  cancel() {
    this.hub.cancel();
  }
  trial(): TrialResult[] | null {
    const p = this.hub.pending;
    if (!p?.design) return null;
    const tm = this.world.teams[0];
    // opponent: most recently seen enemy design, otherwise the enemy starter
    const seen = [...tm.intel.values()].sort((a, b) => b.maxSeen - a.maxSeen)[0];
    const enemy = seen ? seen.design : this.world.activeDesign(1);
    (this.hud as unknown as { trialEnemyName: string }).trialEnemyName = enemy.name;
    const av = { ...tm.available, chassis: ['light', 'medium', 'heavy'] as const } as typeof tm.available;
    void calcStats;
    return [runTrial(p.design.after, enemy, av), runTrial(p.design.before, enemy, av)];
  }
  build(type: BuildingType) {
    const r = this.world.orderBuilding(0, type, 'auto');
    if (!r.ok) this.hud.toast(t('e.' + r.error), true);
  }
  cancelSite(id: number) {
    this.world.cancelSite(0, id);
  }
  trainWorker() {
    this.world.trainWorkers(0, 1);
  }
  setBatch(n: number) {
    this.world.setBatchSize(0, n);
  }
  toggleAuto() {
    this.world.teams[0].autoProduce = !this.world.teams[0].autoProduce;
  }
  setSpeed(s: number) {
    this.speed = s;
    this.paused = false;
  }
  togglePause() {
    this.paused = !this.paused;
  }
  openMenu() {
    this.paused = true;
    showMenu(this);
  }
  openSettings() {
    this.paused = true;
    showSettings(() => {
      this.hub.opts.autoConfirm = settings.autoConfirm;
      this.hub.opts.autonomous = settings.autonomous;
      this.hub.provider = makeProvider();
      this.voice.ttsEnabled = settings.tts;
      this.voice.mode = resolvedAsr;
      meter.matchLimit = settings.matchLimit;
      this.paused = false;
    });
  }
  async micToggle() {
    if (this.spectator) return;
    if (!this.voice.recording) {
      this.voice.mode = resolvedAsr;
      await this.voice.start();
      (this.hud.el.cmd as HTMLInputElement).placeholder = t('listening');
    } else {
      (this.hud.el.cmd as HTMLInputElement).placeholder = t('recognizing');
      const r = await this.voice.stop();
      (this.hud.el.cmd as HTMLInputElement).placeholder = t('agentPlaceholder');
      if (r.text) {
        (this.hud.el.cmd as HTMLInputElement).value = '';
        this.instruct(r.text, this.hud.role === 'auto' ? undefined : this.hud.role);
      } else this.hud.toast('ASR: —', true);
    }
  }

  // ---------------------------------------------------------- loop
  frame(now: number) {
    if (!this.running) return;
    const dtReal = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.handleKeys(dtReal);
    if (!this.paused && !this.world.over) {
      this.acc += dtReal * this.speed;
      let steps = 0;
      while (this.acc >= DT && steps < 40) {
        this.enemyAI.update();
        this.playerAI?.update();
        this.world.step();
        this.acc -= DT;
        steps++;
      }
    }
    renderer.render(this.world, this.paused ? 1 : Math.min(1, this.acc / DT), dtReal);
    this.hud.animate(dtReal, now / 1000);
    if (now - this.lastHud > 120) {
      this.lastHud = now;
      this.hud.update();
      drawMinimap(this.hud.minimap, this.world, renderer);
    }
    if (this.world.over && !this.endShown) {
      this.endShown = true;
      setTimeout(() => showEnd(this), 900);
    }
  }

  /** test helper: simulate `seconds` of game time synchronously */
  fastForward(seconds: number) {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n && !this.world.over; i++) {
      this.enemyAI.update();
      this.playerAI?.update();
      this.world.step();
    }
    return { t: this.world.t, over: this.world.over, winner: this.world.winner };
  }

  handleKeys(dt: number) {
    const sp = (700 * dt) / renderer.cam.zoom;
    if (this.keys.has('arrowleft') || this.keys.has('a')) renderer.cam.x -= sp;
    if (this.keys.has('arrowright') || this.keys.has('d')) renderer.cam.x += sp;
    if (this.keys.has('arrowup') || this.keys.has('w')) renderer.cam.y -= sp;
    if (this.keys.has('arrowdown') || this.keys.has('s')) renderer.cam.y += sp;
    renderer.clampCamera();
  }

  destroy() {
    this.running = false;
    this.hud.destroy();
  }
}

let game: Game | null = null;

function startGame(levelId: number, mode: Mode) {
  game?.destroy();
  document.querySelectorAll('.screen').forEach((s) => s.remove());
  game = new Game(levelId, mode);
  (window as unknown as Record<string, unknown>).__game = game;
}

function loop(now: number) {
  game?.frame(now);
  if (!game) {
    // idle background: render menu world
    menuBg?.step();
    if (menuBg) renderer.render(menuBg, 1, 0.016);
  }
  requestAnimationFrame(loop);
}

// ------------------------------------------------------------------ input
function resize() {
  renderer.resize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);
resize();
let drag: { x: number; y: number; cx: number; cy: number } | null = null;
canvas.addEventListener('mousedown', (e) => {
  drag = { x: e.clientX, y: e.clientY, cx: renderer.cam.x, cy: renderer.cam.y };
});
window.addEventListener('mouseup', () => (drag = null));
window.addEventListener('mousemove', (e) => {
  if (!drag) return;
  const dpr = renderer.cam.w / window.innerWidth;
  renderer.cam.x = drag.cx - ((e.clientX - drag.x) * dpr) / renderer.cam.zoom;
  renderer.cam.y = drag.cy - ((e.clientY - drag.y) * dpr) / renderer.cam.zoom;
  renderer.clampCamera();
});
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const dpr = renderer.cam.w / window.innerWidth;
    const [wx, wy] = toWorld(renderer.cam, e.clientX * dpr, e.clientY * dpr);
    renderer.cam.zoom *= e.deltaY < 0 ? 1.1 : 1 / 1.1;
    renderer.clampCamera();
    // keep point under cursor
    const [wx2, wy2] = toWorld(renderer.cam, e.clientX * dpr, e.clientY * dpr);
    renderer.cam.x += (wx - wx2 + (wy - wy2)) * 16;
    renderer.cam.y += (wy - wy2 - (wx - wx2)) * 8;
  },
  { passive: false },
);
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === ' ') {
    game?.togglePause();
    e.preventDefault();
  }
  if (k === 'enter') {
    (document.getElementById('cmd') as HTMLInputElement | null)?.focus();
    e.preventDefault();
  }
  if (k === 'm') void game?.micToggle();
  game?.keys.add(k);
});
window.addEventListener('keyup', (e) => game?.keys.delete(e.key.toLowerCase()));
document.addEventListener('mousedown', (e) => {
  const mm = (e.target as HTMLElement).id === 'minimap' ? (e.target as HTMLCanvasElement) : null;
  if (!mm) return;
  const move = (ev: MouseEvent) => {
    const r = mm.getBoundingClientRect();
    const [x, y] = minimapToWorld(mm, ((ev.clientX - r.left) / r.width) * mm.width, ((ev.clientY - r.top) / r.height) * mm.height);
    renderer.centerOn(x, y);
    renderer.clampCamera();
  };
  move(e);
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
});

// ------------------------------------------------------------------ screens
let menuBg: World | null = null;

function showMenu(current?: Game) {
  document.querySelectorAll('.screen').forEach((s) => s.remove());
  if (!current) {
    menuBg = new World({ level: getLevel(2), fair: true, spectator: true });
    const a = new RuleAI(menuBg, 0),
      b = new RuleAI(menuBg, 1);
    const step = menuBg.step.bind(menuBg);
    menuBg.step = () => {
      a.update();
      b.update();
      step();
    };
    renderer.spectator = true;
    renderer.centerOn(50, 30);
    renderer.cam.zoom = 0.9;
  }
  const prog = loadProgress();
  const lvls = h('div', { class: 'levels' });
  const maxShown = Math.max(LAST_STORY_LEVEL + 1, prog.unlocked + 1);
  for (let i = 1; i <= Math.min(maxShown, prog.unlocked + 2); i++) {
    const lv = getLevel(i);
    const locked = i > prog.unlocked;
    const name = i > LAST_STORY_LEVEL ? t('endless', { n: i - LAST_STORY_LEVEL }) : `${i}. ${t(lv.key)}`;
    lvls.append(
      h(
        'button',
        { class: 'lvlcard' + (prog.completed.includes(i) ? ' done' : ''), disabled: locked, 'data-level': i, onclick: () => startGame(i, 'player') },
        h('b', {}, locked ? `🔒 ${name}` : name),
        h('small', {}, `${t('newMechanic')}: ${t(lv.newMechanic)}`),
      ),
    );
  }
  const aiSel = h('select', { id: 'aiLevel' }) as HTMLSelectElement;
  for (let i = 0; i <= Math.max(LAST_STORY_LEVEL, prog.unlocked); i++) aiSel.append(h('option', { value: i }, i === 0 ? t('lvl0') : `${i}. ${i > LAST_STORY_LEVEL ? t('lvlEndless') : t(getLevel(i).key)}`));
  const langSel = h('select', { id: 'langSel' }) as HTMLSelectElement;
  for (const l of LANGS) langSel.append(h('option', { value: l, ...(l === settings.lang ? { selected: true } : {}) }, l.toUpperCase()));
  langSel.addEventListener('change', () => {
    settings.lang = langSel.value as Lang;
    saveSettings(settings);
    setLang(settings.lang);
    document.documentElement.lang = settings.lang;
    showMenu(current);
  });
  const card = h(
    'div',
    { class: 'card panel' },
    h('h1', { html: `${t('title').split('-')[0]}-<span>${t('title').split('-')[1] ?? ''}</span>` }),
    h('div', { class: 'sub' }, t('subtitle')),
    current ? h('div', { class: 'menurow' }, h('button', { class: 'primary', id: 'btnResume', onclick: () => closeScreens(current) }, '▶ ' + t('resume'))) : null,
    h('div', { class: 'menurow' }, h('button', { class: 'primary', id: 'btnPrototype', onclick: () => startGame(0, 'player') }, '▶ ' + t('prototype'))),
    h('div', { class: 'hdr' }, t('campaign')),
    lvls,
    h('div', { class: 'menurow' }, h('span', {}, t('aivsai') + ':'), aiSel, h('button', { id: 'btnAiVsAi', onclick: () => startGame(Number(aiSel.value), 'aivsai') }, '▶ ' + t('aivsai')), h('span', { class: 'grow', style: 'flex:1' }), h('span', {}, t('language')), langSel, h('button', { id: 'btnSettings', onclick: () => showSettings(() => showMenu(current)) }, '⚙ ' + t('settings'))),
    h('p', { class: 'help' }, t('help')),
  );
  ui.append(h('div', { class: 'screen', id: 'menu' }, card));
}

function closeScreens(g: Game) {
  document.querySelectorAll('.screen').forEach((s) => s.remove());
  g.paused = false;
}

function showSettings(onClose: () => void) {
  document.querySelectorAll('.screen').forEach((s) => s.remove());
  const s = { ...settings };
  const field = (label: string, input: HTMLElement) => h('label', {}, input, label);
  const chk = (key: keyof Settings) => {
    const i = h('input', { type: 'checkbox', ...(s[key] ? { checked: true } : {}) }) as HTMLInputElement;
    i.addEventListener('change', () => ((s as Record<string, unknown>)[key] = i.checked));
    return i;
  };
  const sel = (key: keyof Settings, opts: [string, string][]) => {
    const e = h('select') as HTMLSelectElement;
    for (const [v, l] of opts) e.append(h('option', { value: v, ...(String(s[key]) === v ? { selected: true } : {}) }, l));
    e.addEventListener('change', () => ((s as Record<string, unknown>)[key] = e.value));
    return e;
  };
  const txt = (key: keyof Settings, type = 'text') => {
    const e = h('input', { type, value: String(s[key]) }) as HTMLInputElement;
    e.addEventListener('input', () => ((s as Record<string, unknown>)[key] = type === 'number' ? Number(e.value) : e.value));
    e.addEventListener('keydown', (ev) => ev.stopPropagation());
    return e;
  };
  const card = h(
    'div',
    { class: 'card panel settings' },
    h('h1', {}, t('settings')),
    h('div', { class: 'hdr', style: 'margin-top:12px' }, t('provider')),
    field('', sel('provider', [
      ['fixture', t('providerFixture')],
      ['http', t('providerHttp')],
    ])),
    field('Base URL', txt('httpBaseUrl')),
    field('Model', txt('httpModel')),
    field('API key', txt('httpKey', 'password')),
    h('div', { class: 'hdr', style: 'margin-top:12px' }, t('asrMode')),
    field('', sel('asr', [
      ['auto', 'auto'],
      ['vosk', t('asrVosk')],
      ['webspeech', t('asrWeb')],
      ['fixture', t('asrFixture')],
    ])),
    field(t('tts'), chk('tts')),
    h('div', { class: 'hdr', style: 'margin-top:12px' }, t('engineer') + ' / ' + t('commander')),
    field(t('autoConfirm'), chk('autoConfirm')),
    field(t('autonomous'), chk('autonomous')),
    field(t('enemyLlm'), chk('enemyLlm')),
    field(t('limit') + ' (coins)', txt('matchLimit', 'number')),
    h('div', { class: 'help' }, `${t('balance')}: ${meter.balance.toFixed(2)} — ${t('costsHint')}`),
    h(
      'div',
      { class: 'menurow' },
      h(
        'button',
        {
          class: 'primary',
          id: 'btnSaveSettings',
          onclick: async () => {
            settings = s;
            saveSettings(settings);
            await resolveAsr();
            document.querySelectorAll('.screen').forEach((x) => x.remove());
            onClose();
          },
        },
        '✔ ' + t('close'),
      ),
      h('span', { class: 'help' }, `ASR: ${resolvedAsr}`),
    ),
  );
  ui.append(h('div', { class: 'screen' }, card));
}

function showEnd(g: Game) {
  const w = g.world;
  const win = w.winner === 0;
  const prog = loadProgress();
  if (win && g.mode === 'player' && g.levelId > 0) {
    if (!prog.completed.includes(g.levelId)) prog.completed.push(g.levelId);
    prog.unlocked = Math.max(prog.unlocked, g.levelId + 1);
    saveProgress(prog);
  }
  const s0 = w.teams[0].stats,
    s1 = w.teams[1].stats;
  const tm = Math.floor(w.t);
  const card = h(
    'div',
    { class: 'card panel end' },
    h('h1', {}, g.mode === 'aivsai' ? (win ? 'Teal' : 'Orange') + ' — ' + t('victory') : win ? t('victory') : t('defeat')),
    h(
      'div',
      { class: 'stats2' },
      h('div', {}, `${t('matchTime')}: ${Math.floor(tm / 60)}:${String(tm % 60).padStart(2, '0')}`),
      h('div', {}, `${t('metal')}: ${Math.round(s0.mined)} / ${Math.round(s1.mined)}`),
      h('div', {}, `${t('batch')}: ${s0.batches} / ${s1.batches}`),
      h('div', {}, `Kills: ${s0.kills} / ${s1.kills}`),
      h('div', {}, `Losses: ${s0.losses} / ${s1.losses}`),
      h('div', {}, `${t('coins')}: ${meter.matchSpent.toFixed(2)}`),
    ),
    h(
      'div',
      { class: 'menurow', style: 'justify-content:center' },
      win && g.mode === 'player' && g.levelId > 0 ? h('button', { class: 'primary', id: 'btnNext', onclick: () => startGame(g.levelId + 1, 'player') }, '▶ ' + t('nextLevel')) : null,
      h('button', { id: 'btnReplay', onclick: () => startGame(g.levelId, g.mode) }, '↻ ' + t('replay')),
      h(
        'button',
        {
          id: 'btnToMenu',
          onclick: () => {
            g.destroy();
            game = null;
            showMenu();
          },
        },
        t('toMenu'),
      ),
    ),
  );
  ui.append(h('div', { class: 'screen', id: 'endScreen' }, card));
}

// test hooks for automated browser checks
(window as unknown as Record<string, unknown>).__app = { startGame, showMenu, settings: () => settings, meter, resolvedAsr: () => resolvedAsr };
(window as unknown as Record<string, unknown>).__renderer = renderer;
(window as unknown as Record<string, unknown>).__sim = { calcStats };

const params = new URLSearchParams(location.search);
if (params.has('level')) startGame(Number(params.get('level')), params.get('mode') === 'aivsai' ? 'aivsai' : 'player');
else showMenu();
requestAnimationFrame(loop);
