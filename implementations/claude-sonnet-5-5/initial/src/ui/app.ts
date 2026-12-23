/** Контроллер приложения: цикл игры, ввод, старт/финиш, голос. Отрисовка панелей — в panels.ts. */
import { BUILDINGS, type BuildingId, type PartSlot } from '../engine/catalog.ts';
import { levelDef, LEVELS, MAX_STATIC_LEVEL, DOCTRINE_LINE } from '../engine/campaign.ts';
import { Game, DT } from '../engine/game.ts';
import { makeCommanders, type RuleCommander } from '../engine/ai.ts';
import { type TacticRule } from '../engine/types.ts';
import { AgentManager } from '../agents/manager.ts';
import { Ledger, priceOf } from '../agents/ledger.ts';
import { FixedProvider, HttpProvider, OfflineProvider, type Provider } from '../agents/llm.ts';
import { FixedAsr, ServerAsr, WebSpeechAsr, speak, ttsAvailable, type AsrProvider, type AsrSession } from '../agents/voice.ts';
import { LANGS, detectLang, setLang, t, type Lang } from '../i18n.ts';
import { Renderer } from '../render/renderer.ts';
import { esc, fmt, f1, Panels } from './panels.ts';

export interface Settings {
  lang: Lang; llm: 'offline' | 'fixed' | 'http'; httpUrl: string; httpModel: string;
  asr: 'webspeech' | 'server' | 'fixed'; asrText: string; tts: boolean; balance: number; limit: number; rateScale: number;
}
const DEFAULTS: Settings = { lang: 'ru', llm: 'offline', httpUrl: 'http://127.0.0.1:8000/v1', httpModel: 'qwen2.5-7b-instruct', asr: 'webspeech', asrText: 'Усиль броню, поставь пушку', tts: false, balance: 100, limit: 30, rateScale: 1 };

export type Tab = 'prod' | 'build' | 'tac';

export class App {
  q = new URLSearchParams(location.search);
  settings: Settings;
  canvas = document.getElementById('game') as HTMLCanvasElement;
  game: Game;
  renderer: Renderer;
  mgr!: AgentManager;
  ledger: Ledger;
  provider!: Provider;
  asr!: AsrProvider;
  commanders: RuleCommander[] = [];
  panels: Panels;
  mode: 'arena' | 'campaign' | 'aivai' = 'arena';
  levelId = 0;
  seed = 1;
  paused = false;
  speed = 1;
  acc = 0;
  lastTs = 0;
  lastRefresh = 0;
  dirty = true;
  tab: Tab = 'prod';
  buildMode: BuildingId | null = null;
  keys = new Set<string>();
  drag: { x: number; y: number } | null = null;
  endShown = false;
  running = false;
  listening: AsrSession | null = null;
  micBusy = false;
  pickerSlot: PartSlot | null = null;
  coinOpen = false;
  tacGroup = 'all';
  recognized = '';
  ttsN = 0;
  asrN = 0;
  waveLevel = 0;
  stepsDone = 0;

  constructor() {
    this.settings = this.loadSettings();
    setLang(this.settings.lang);
    this.ledger = new Ledger(this.settings.balance, this.settings.limit);
    this.game = new Game({ seed: 1, levelId: 0, mode: 'arena', record: true });
    this.renderer = new Renderer(this.canvas, this.game);
    this.renderer.opts.fog = false;
    this.renderer.onMsg = (e) => {
      if (e.side !== 0 || this.mode === 'aivai' || e.code === 'victory') return;
      this.mgr.push('system', t('ev.' + e.code, { type: e.params?.type ? t('b.' + e.params.type) : '' }));
    };
    this.panels = new Panels(this);
    this.makeProviders();
    this.bindStatic();
    window.addEventListener('resize', () => this.onResize());
    this.onResize();
    this.mgr = this.newManager();
    requestAnimationFrame((ts) => this.loop(ts));
    const start = this.q.get('start');
    if (start) {
      const seed = Number(this.q.get('seed') ?? 1);
      if (start === 'arena') this.startMatch('arena', 0, seed);
      else if (start === 'aivai') this.startMatch('aivai', Number(this.q.get('level') ?? 1), seed);
      else this.startMatch('campaign', Number(start), seed);
    } else this.showStart();
    (window as unknown as { __rts: App }).__rts = this;
  }

  /* ───────── настройки и провайдеры ───────── */
  loadSettings(): Settings {
    let s: Settings = { ...DEFAULTS, lang: detectLang() };
    try { s = { ...s, ...JSON.parse(localStorage.getItem('rw.settings') ?? '{}') }; } catch { /* ignore */ }
    const q = this.q;
    if (q.get('lang')) s.lang = q.get('lang') as Lang;
    if (q.get('llm')) s.llm = q.get('llm') as Settings['llm'];
    if (q.get('asr')) s.asr = q.get('asr') as Settings['asr'];
    if (q.get('asrText')) s.asrText = q.get('asrText')!;
    if (q.get('balance')) s.balance = Number(q.get('balance'));
    if (q.get('limit')) s.limit = Number(q.get('limit'));
    if (q.get('rate')) s.rateScale = Number(q.get('rate'));
    return s;
  }
  saveSettings(): void {
    try { localStorage.setItem('rw.settings', JSON.stringify(this.settings)); } catch { /* ignore */ }
  }
  makeProviders(): void {
    const s = this.settings;
    this.provider = s.llm === 'fixed' ? new FixedProvider() : s.llm === 'http' ? new HttpProvider(s.httpUrl, s.httpModel) : new OfflineProvider();
    this.asr = s.asr === 'fixed' ? new FixedAsr(s.asrText, 1600) : s.asr === 'server' ? new ServerAsr() : WebSpeechAsr.available() ? new WebSpeechAsr() : new ServerAsr();
  }
  newManager(): AgentManager {
    const m = new AgentManager(this.game, this.ledger, this.provider, this.settings.lang);
    m.rateScale = this.settings.rateScale;
    m.listeners.push(() => { this.dirty = true; });
    m.speak = (text) => {
      if (!this.settings.tts || !ttsAvailable()) return;
      if (!this.ledger.canAfford(priceOf({ chars: text.length }))) return;
      const n = speak(text, this.settings.lang);
      if (n) this.ledger.charge({ service: 'tts', key: 'tts-' + ++this.ttsN, chars: n });
    };
    return m;
  }

  /* ───────── матч ───────── */
  startMatch(mode: 'arena' | 'campaign' | 'aivai', level: number, seed: number): void {
    this.mode = mode;
    this.levelId = level;
    this.seed = seed;
    const g = new Game({ seed, levelId: level, mode, controllers: mode === 'aivai' ? ['rule', 'rule'] : ['human', 'rule'], record: true });
    this.game = g;
    this.renderer.setGame(g);
    this.renderer.opts.fog = mode !== 'aivai';
    this.renderer.opts.buildMode = null;
    this.renderer.opts.selected = -1;
    this.commanders = makeCommanders(g);
    this.ledger.limit = this.settings.limit;
    this.ledger.resetMatch();
    this.makeProviders();
    this.mgr = this.newManager();
    this.buildMode = null;
    this.paused = false;
    this.endShown = false;
    this.acc = 0;
    this.tab = 'prod';
    this.running = true;
    this.recognized = '';
    document.getElementById('start')!.classList.add('hidden');
    document.getElementById('endmodal')!.classList.add('hidden');
    document.getElementById('hud')!.classList.remove('hidden');
    this.panels.reset();
    this.pushIntro();
    this.dirty = true;
    this.panels.refresh(true);
  }
  pushIntro(): void {
    const g = this.game, T = (k: string, p?: Record<string, string | number>) => this.mgr.T(k, p);
    if (this.mode === 'aivai') this.mgr.push('system', T('intro.aivai'));
    else {
      this.mgr.push('system', T('intro.hello'));
      if (this.mode === 'campaign') {
        this.mgr.push('system', DOCTRINE_LINE[g.level.doctrine][this.settings.lang]);
        this.mgr.push('system', t('lvl.grace', { s: g.level.grace }));
      }
    }
  }
  showStart(): void {
    this.running = false;
    document.getElementById('hud')!.classList.add('hidden');
    document.getElementById('endmodal')!.classList.add('hidden');
    document.getElementById('start')!.classList.remove('hidden');
    this.renderStart();
  }
  progress(): { unlocked: number; best: Record<string, number> } {
    try { return { unlocked: 1, best: {}, ...JSON.parse(localStorage.getItem('rw.progress') ?? '{}') }; } catch { return { unlocked: 1, best: {} }; }
  }
  saveProgress(level: number, time: number): void {
    const p = this.progress();
    p.unlocked = Math.max(p.unlocked, level + 1);
    p.best[level] = Math.min(p.best[level] ?? 1e9, Math.round(time));
    try { localStorage.setItem('rw.progress', JSON.stringify(p)); } catch { /* ignore */ }
  }
  renderStart(): void {
    const el = document.getElementById('start')!;
    const prog = this.progress();
    const L = this.settings.lang;
    const lv = (n: number, def = levelDef(n)) => {
      const locked = n > prog.unlocked;
      const done = prog.best[n] !== undefined;
      return `<button class="btn ${locked ? 'locked' : ''}" data-act="lv" data-n="${n}" ${locked ? 'disabled' : ''} data-testid="level-${n}"><b>${n}. ${esc(def.name[L])}</b> ${done ? '<span class="done">✔</span>' : locked ? '🔒' : ''}<small>${t('start.income')} ×${def.enemyIncome}${def.garrison ? ' · ' + t('start.garrison') + ' ' + def.garrison : ''}${def.newBuilding ? ' · +' + t('b.' + def.newBuilding) : ''}</small></button>`;
    };
    const endless = prog.unlocked > MAX_STATIC_LEVEL ? Array.from({ length: prog.unlocked - MAX_STATIC_LEVEL }, (_, i) => lv(MAX_STATIC_LEVEL + 1 + i)).join('') : '';
    const s = this.settings;
    el.innerHTML = `<div class="card">
      <h1>${t('title.a')} <span>${t('title.b')}</span></h1>
      <p class="sub">${t('title.sub')}</p>
      <h2>${t('start.campaign')}</h2>
      <div class="lv">${LEVELS.slice(1).map((d) => lv(d.id, d)).join('')}${endless}</div>
      <h2>${t('start.other')}</h2>
      <div class="chips">
        <button class="btn primary" data-act="arena" data-testid="mode-arena">${t('start.arena')}</button>
        <button class="btn" data-act="aivai" data-testid="mode-aivai">${t('start.aivai')}</button>
        <select id="aivai-level" data-testid="aivai-level">${LEVELS.slice(1).map((d) => `<option value="${d.id}">${d.id}. ${esc(d.name[L])}</option>`).join('')}</select>
      </div>
      <h2>${t('start.settings')}</h2>
      <div class="set">
        <label>${t('set.lang')}<select data-set="lang" data-testid="set-lang">${LANGS.map((l) => `<option value="${l}" ${l === s.lang ? 'selected' : ''}>${{ ru: 'Русский', en: 'English', it: 'Italiano' }[l]}</option>`).join('')}</select></label>
        <label>${t('set.llm')}<select data-set="llm" data-testid="set-llm">${(['offline', 'fixed', 'http'] as const).map((k) => `<option value="${k}" ${k === s.llm ? 'selected' : ''}>${t('llm.' + k)}</option>`).join('')}</select></label>
        <label>${t('set.asr')}<select data-set="asr" data-testid="set-asr">${(['webspeech', 'server', 'fixed'] as const).map((k) => `<option value="${k}" ${k === s.asr ? 'selected' : ''}>${t('asr.' + k)}</option>`).join('')}</select></label>
        <label>${t('set.url')}<input data-set="httpUrl" value="${esc(s.httpUrl)}" /></label>
        <label>${t('set.model')}<input data-set="httpModel" value="${esc(s.httpModel)}" /></label>
        <label>${t('set.balance')}<input data-set="balance" type="number" value="${s.balance}" data-testid="set-balance" /></label>
        <label>${t('set.limit')}<input data-set="limit" type="number" value="${s.limit}" data-testid="set-limit" /></label>
        <label>${t('set.fixedText')}<input data-set="asrText" value="${esc(s.asrText)}" /></label>
        <label>${t('set.seed')}<input data-set="seed" type="number" value="${this.seed}" /></label>
      </div>
      <p class="sub" style="margin-top:14px">${t('start.note')}</p>
    </div>`;
  }

  /* ───────── цикл ───────── */
  loop(ts: number): void {
    const dt = Math.min(0.1, (ts - (this.lastTs || ts)) / 1000);
    this.lastTs = ts;
    const g = this.game;
    if (this.running && !this.paused && g.winner === null) {
      this.acc += dt * this.speed;
      let n = 0;
      while (this.acc >= DT && n < 12) {
        for (const c of this.commanders) c.think();
        this.mgr.autopilot?.think();
        g.step();
        this.acc -= DT;
        n++;
        this.stepsDone++;
      }
      if (n === 12) this.acc = 0;
    }
    const sp = (28 * dt) / this.renderer.cam.zoom;
    const cam = this.renderer.cam;
    if (this.keys.has('a') || this.keys.has('arrowleft')) { cam.x -= sp; cam.y += sp; }
    if (this.keys.has('d') || this.keys.has('arrowright')) { cam.x += sp; cam.y -= sp; }
    if (this.keys.has('w') || this.keys.has('arrowup')) { cam.x -= sp; cam.y -= sp; }
    if (this.keys.has('s') || this.keys.has('arrowdown')) { cam.x += sp; cam.y += sp; }
    cam.clamp(g.map.w, g.map.h);
    this.renderer.opts.buildMode = this.buildMode;
    this.renderer.frame(Math.min(1, this.acc / DT));
    if (this.running && (this.dirty || ts - this.lastRefresh > 250)) {
      this.lastRefresh = ts;
      this.panels.refresh();
    }
    if (this.running && g.winner !== null && !this.endShown) this.showEnd();
    requestAnimationFrame((t2) => this.loop(t2));
  }
  onResize(): void {
    this.renderer.resize(window.innerWidth, window.innerHeight);
  }

  /* ───────── ввод ───────── */
  bindStatic(): void {
    const $ = (id: string) => document.getElementById(id)!;
    // кнопки реагируют на pointerdown: перерисовка панели между нажатием и отпусканием не должна терять клик
    document.addEventListener('pointerdown', (e) => {
      const tgt = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
      if (!tgt || (tgt as HTMLButtonElement).disabled) {
        if (!(e.target as HTMLElement).closest('#picker,#parts')) { this.pickerSlot = null; this.dirty = true; }
        return;
      }
      this.onAct(tgt.dataset.act!, tgt, e);
    });
    document.addEventListener('change', (e) => {
      const el = e.target as HTMLInputElement | HTMLSelectElement;
      if (el.dataset.set) this.onSetting(el.dataset.set, el.value);
      if (el.dataset.tac) this.onTacticInput(el);
    });
    document.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.dataset.tac === 'retreatHp') this.onTacticInput(el);
    });
    $('cmdform').addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = $('cmdinput') as HTMLInputElement;
      const v = inp.value.trim();
      if (!v) return;
      inp.value = '';
      this.recognized = v;
      this.dirty = true;
      void this.mgr.submit(v, 'text');
    });
    $('mic').addEventListener('click', () => void this.onMic());
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => this.onCanvasDown(e));
    window.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', () => { this.drag = null; });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const cam = this.renderer.cam;
      const [wx, wy] = cam.toWorld(e.offsetX, e.offsetY);
      cam.zoom *= e.deltaY < 0 ? 1.12 : 1 / 1.12;
      cam.clamp(this.game.map.w, this.game.map.h);
      const [nx, ny] = cam.toWorld(e.offsetX, e.offsetY);
      cam.x += wx - nx; cam.y += wy - ny;
      cam.clamp(this.game.map.w, this.game.map.h);
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      this.keys.add(k);
      if (k === ' ') { this.paused = !this.paused; this.dirty = true; e.preventDefault(); }
      if (k === 'escape') { this.buildMode = null; this.pickerSlot = null; this.mgr.cancel(); this.dirty = true; }
      if (k === 'enter' && this.mgr.proposal) this.mgr.confirm();
      if (k === 'm') void this.onMic();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    const mm = $('minimap');
    const mmMove = (e: PointerEvent) => {
      const r = mm.getBoundingClientRect();
      this.renderer.cam.x = ((e.clientX - r.left) / r.width) * this.game.map.w;
      this.renderer.cam.y = ((e.clientY - r.top) / r.height) * this.game.map.h;
      this.renderer.cam.clamp(this.game.map.w, this.game.map.h);
    };
    mm.addEventListener('pointerdown', (e) => {
      mmMove(e);
      window.addEventListener('pointermove', mmMove);
      window.addEventListener('pointerup', () => window.removeEventListener('pointermove', mmMove), { once: true });
    });
  }
  onMove(e: PointerEvent): void {
    const cam = this.renderer.cam;
    if (this.drag) {
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      this.drag = { x: e.clientX, y: e.clientY };
      const [wx0, wy0] = cam.toWorld(0, 0), [wx1, wy1] = cam.toWorld(dx, dy);
      cam.x -= wx1 - wx0; cam.y -= wy1 - wy0;
      cam.clamp(this.game.map.w, this.game.map.h);
    }
    if (this.buildMode && e.target === this.canvas) {
      const [wx, wy] = cam.toWorld(e.clientX, e.clientY);
      this.renderer.opts.hoverPad = this.padAt(wx, wy);
    }
  }
  padAt(wx: number, wy: number): number {
    let best = -1, bd = Infinity;
    const fp = this.buildMode ? BUILDINGS[this.buildMode].fp : 3;
    for (const p of this.game.map.pads) {
      if (p.building !== null || (p.owner !== -1 && p.owner !== 0)) continue;
      const d = Math.hypot(p.x - wx, p.y - wy);
      if (d < fp / 2 + 1.2 && d < bd) { bd = d; best = p.id; }
    }
    return best;
  }
  onCanvasDown(e: PointerEvent): void {
    if (e.button === 1 || e.button === 2) { this.drag = { x: e.clientX, y: e.clientY }; return; }
    const cam = this.renderer.cam;
    const [wx, wy] = cam.toWorld(e.offsetX, e.offsetY);
    if (this.buildMode) {
      const id = this.padAt(wx, wy);
      if (id >= 0 && this.mgr.buildAt(this.buildMode, id)) this.buildMode = null;
      this.dirty = true;
      return;
    }
    let best = -1, bd = 1.8;
    for (const u of this.game.units) {
      if (u.hp <= 0 || this.renderer.hidden(u.x, u.y, u.side)) continue;
      const d = Math.hypot(u.x - wx, u.y - wy);
      if (d < bd) { bd = d; best = u.id; }
    }
    this.renderer.opts.selected = best;
    if (best < 0) this.drag = { x: e.clientX, y: e.clientY };
    this.dirty = true;
  }
  onSetting(key: string, value: string): void {
    const s = this.settings as unknown as Record<string, unknown>;
    if (key === 'seed') { this.seed = Number(value) || 1; return; }
    if (['balance', 'limit', 'rateScale'].includes(key)) s[key] = Number(value);
    else s[key] = value;
    if (key === 'lang') {
      setLang(value as Lang);
      this.mgr.lang = value as Lang;
      this.panels.reset();
      if (!this.running) this.renderStart(); else this.dirty = true;
    }
    if (key === 'balance') this.ledger.balance = Number(value);
    if (key === 'limit') this.ledger.limit = Number(value);
    this.saveSettings();
    this.makeProviders();
    this.mgr.provider = this.provider;
  }
  onAct(act: string, el: HTMLElement, e: PointerEvent): void {
    const d = el.dataset;
    const m = this.mgr;
    switch (act) {
      case 'lv': this.startMatch('campaign', Number(d.n), this.seed); break;
      case 'arena': this.startMatch('arena', 0, this.seed); break;
      case 'aivai': this.startMatch('aivai', Number((document.getElementById('aivai-level') as HTMLSelectElement).value), this.seed); break;
      case 'menu': this.showStart(); break;
      case 'retry': this.startMatch(this.mode, this.levelId, this.seed + (this.mode === 'campaign' ? 0 : 1)); break;
      case 'next': this.startMatch('campaign', this.levelId + 1, this.seed); break;
      case 'tab': this.tab = d.tab as Tab; break;
      case 'pause': this.paused = !this.paused; break;
      case 'speed': this.speed = Number(d.v); break;
      case 'lang': this.onSetting('lang', LANGS[(LANGS.indexOf(this.settings.lang) + 1) % LANGS.length]); break;
      case 'tts': this.settings.tts = !this.settings.tts; this.saveSettings(); break;
      case 'coin': this.coinOpen = !this.coinOpen; break;
      case 'autopilot': m.setAutopilot(!m.autopilot); break;
      case 'slot': this.pickerSlot = this.pickerSlot === d.slot ? null : (d.slot as PartSlot); e.stopPropagation(); break;
      case 'pick': m.pickPart(d.slot as PartSlot, d.id!); this.pickerSlot = null; break;
      case 'accept': m.accept(); break;
      case 'launch': m.launch(); break;
      case 'confirm': m.confirm(); break;
      case 'cancel': m.cancel(); break;
      case 'autofix': m.autoFix(); break;
      case 'alt': m.useAlt(); break;
      case 'cnt': m.setCount((m.proposal?.count ?? m.lastCount) + Number(d.v)); break;
      case 'requestBatch': m.requestBatch(); break;
      case 'build': this.buildMode = this.buildMode === d.b ? null : (d.b as BuildingId); break;
      case 'cancelBuild': this.game.command(0, { type: 'cancel_build', id: Number(d.id) }); break;
      case 'addBuilder': { const r = this.game.command(0, { type: 'add_builder', id: Number(d.id) }); if (!r.ok) m.push('error', m.cmdText(r.code, r.params)); break; }
      case 'cancelBatch': this.game.command(0, { type: 'cancel_batch', factoryId: Number(d.f), batchId: Number(d.id) }); break;
      case 'worker': m.doWorkers(1); break;
      case 'comp': this.game.command(0, { type: 'set_economy', compReserve: this.game.sides[0].compReserve + Number(d.v) }); break;
      case 'crys': this.game.command(0, { type: 'set_economy', crystalReserve: this.game.sides[0].crystalReserve + Number(d.v) }); break;
      case 'tacgrp': this.tacGroup = d.g!; break;
      case 'stance': m.push('system', m.doTactic(this.tacGroup, { stance: d.v })); break;
      case 'range': m.push('system', m.doTactic(this.tacGroup, { range: d.v })); break;
      case 'tacreset': this.game.command(0, { type: 'reset_plan' }); m.push('system', m.T('tac.reset')); break;
      case 'close': this.coinOpen = false; break;
    }
    this.dirty = true;
  }
  onTacticInput(el: HTMLInputElement | HTMLSelectElement): void {
    const k = el.dataset.tac!;
    const rule: Partial<TacticRule> = {};
    if (k === 'focus') rule.focus = el.value as TacticRule['focus'];
    if (k === 'objective') rule.objective = el.value as TacticRule['objective'];
    if (k === 'formation') rule.formation = el.value as TacticRule['formation'];
    if (k === 'retreatHp') rule.retreatHp = Number(el.value) / 100;
    if (k === 'waveSize') rule.waveSize = Number(el.value);
    if (k === 'escort') rule.escort = (el as HTMLInputElement).checked;
    const text = this.mgr.doTactic(this.tacGroup, rule);
    if (k !== 'retreatHp') this.mgr.push('system', text);
    this.dirty = true;
  }

  /* ───────── голос ───────── */
  async onMic(): Promise<void> {
    if (!this.running || this.mode === 'aivai') return;
    if (this.listening) { this.listening.stop(); return; }
    if (this.micBusy) return;
    if (!this.ledger.canAfford(priceOf({ seconds: 2 }))) { this.mgr.push('error', this.mgr.T('ai.unavailable')); return; }
    const mic = document.getElementById('mic')!;
    try {
      this.micBusy = true;
      this.listening = this.asr.start({ lang: this.settings.lang, onLevel: (v) => { this.waveLevel = v; } });
      mic.classList.add('rec');
      this.recognized = '';
      this.dirty = true;
      const r = await this.listening.result;
      this.listening = null;
      mic.classList.remove('rec');
      this.waveLevel = 0;
      const ch = this.ledger.charge({ service: 'asr', key: 'asr-' + ++this.asrN, seconds: r.seconds, latencyMs: 0 });
      this.micBusy = false;
      if (!ch.ok) { this.mgr.push('error', this.mgr.T('ai.unavailable')); return; }
      if (!r.text.trim()) { this.mgr.push('system', this.mgr.T('voice.empty')); this.dirty = true; return; }
      this.recognized = r.text;
      this.dirty = true;
      await this.mgr.submit(r.text, 'voice');
    } catch (err) {
      this.listening = null;
      this.micBusy = false;
      this.waveLevel = 0;
      mic.classList.remove('rec');
      this.ledger.recordFailure('asr');
      this.mgr.push('error', this.mgr.T('voice.error', { e: String((err as Error).message ?? err) }));
    }
  }

  /* ───────── конец матча ───────── */
  showEnd(): void {
    this.endShown = true;
    const g = this.game;
    const el = document.getElementById('endmodal')!;
    const win = g.winner === 0;
    const spect = this.mode === 'aivai';
    if (this.mode === 'campaign' && win) this.saveProgress(this.levelId, g.time);
    const S0 = g.sides[0].stats;
    const mm = Math.floor(g.time / 60), ss = Math.floor(g.time % 60).toString().padStart(2, '0');
    el.classList.remove('hidden');
    el.innerHTML = `<div class="card" style="max-width:560px;text-align:center">
      <h1 data-testid="end-title">${spect ? t('end.aivai', { w: g.winner === 0 ? t('side.teal') : t('side.orange') }) : win ? t('end.win') : t('end.lose')}</h1>
      <p class="sub">${t('end.time')}: ${mm}:${ss} · ${t('end.kills')}: ${S0.kills} · ${t('end.losses')}: ${S0.losses} · ${t('end.mined')}: ${fmt(S0.mined)}</p>
      <p class="sub">${t('end.ai')}: ${f1(this.ledger.spent)} ${t('coins')}</p>
      <div class="chips" style="justify-content:center;margin-top:16px">
        ${this.mode === 'campaign' && win ? `<button class="btn primary" data-act="next" data-testid="next-level">${t('end.next')}</button>` : ''}
        ${this.mode !== 'aivai' && !win ? `<button class="btn primary" data-act="retry" data-testid="retry">${t('end.retry')}</button>` : `<button class="btn" data-act="retry">${t('end.again')}</button>`}
        <button class="btn" data-act="menu" data-testid="to-menu">${t('end.menu')}</button>
      </div></div>`;
  }
}
