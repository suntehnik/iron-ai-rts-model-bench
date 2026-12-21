// Entry point: UI glue, input/voice handling, persistence, debug API and loop.
import { Game } from './engine.js';
import {
  getLevel, BUILD_ORDER, BUILDING_CATALOG, HQ_POS, isPlayerBuildingAvailable, COST_KEYS,
} from './data.js';
import {
  handleCommand, confirmDesign, describeDesignPreview, designName, fmtCost, fmtMissing, localizeError,
} from './interpreter.js';
import {
  Renderer, drawRobotPreview, drawAvatarCanvas, drawHeroCanvas, drawLevelThumb,
} from './renderer.js';
import { t, fmtTime, buildingName, partName, LANGS  } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = { app: $('app') };
const SAVE_KEY = 'ironFront.save.v1';
const ICON_FOR = { generator: 'boltgen', factory: 'factory', turret: 'turret', repair: 'repair', radar: 'radar', forward: 'forward', lab: 'lab', artillery: 'artillery' };
const SPEECH_LANG = { ru: 'ru-RU', en: 'en-US', it: 'it-IT' };
const LANG_CODES = { ru: 'ru-RU', en: 'en-US', it: 'it-IT' };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ------------------------------------------------------------------ storage
function defaultStore() {
  return { progress: { unlocked: 1, best: {} }, settings: { lang: 'ru', sound: true, tts: false, fog: true } };
}
function loadStore() {
  const def = defaultStore();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw);
    const progress = p.progress || {};
    const settings = p.settings || {};
    const out = defaultStore();
    out.progress.unlocked = clamp(parseInt(progress.unlocked, 10) || 1, 1, 99);
    if (progress.best && typeof progress.best === 'object') {
      for (const [k, v] of Object.entries(progress.best)) if (Number.isFinite(Number(v))) out.progress.best[k] = Number(v);
    }
    if (LANGS.some((l) => l.id === settings.lang)) out.settings.lang = settings.lang;
    for (const k of ['sound', 'tts', 'fog']) if (typeof settings[k] === 'boolean') out.settings[k] = settings[k];
    return out;
  } catch (e) { return def; }
}
function saveStore() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ progress: app.progress, settings: app.settings })); } catch (e) { /* ignore */ }
}

const store = loadStore();
const params = new URLSearchParams(location.search);
if (params.get('unlockAll') === '1') store.progress.unlocked = Math.max(store.progress.unlocked, 8);
if (params.get('lang') && LANGS.some((l) => l.id === params.get('lang'))) store.settings.lang = params.get('lang');

function freshAI() {
  return {
    balance: 1000, limit: 500, spent: 0, calls: 0, tokensIn: 0, tokensOut: 0, latencyMs: 0, asrMs: 0, ttsMs: 0,
    breakdown: {
      engineer: { calls: 0, tin: 0, tout: 0, spent: 0, ms: 0 },
      commander: { calls: 0, tin: 0, tout: 0, spent: 0, ms: 0 },
      asr: { calls: 0, tin: 0, tout: 0, spent: 0, ms: 0 },
      tts: { calls: 0, tin: 0, tout: 0, spent: 0, ms: 0 },
    },
  };
}

const app = {
  progress: store.progress, settings: store.settings, lang: store.settings.lang,
  game: null, attract: null, started: false, screen: 'start', overlay: null, endedShown: false,
  speed: 1, pending: null, batchCount: 1, transcript: { text: '', role: 'engineer' }, listening: false,
  ai: freshAI(), actionLog: [], lastFrame: 0, uiAcc: 0, previewDirty: true, previewSig: '',
  lastHud: {}, lastOverload: false, lastPowerToast: -100, lastHqToast: -100, lastHqHp: null,
  buildButtons: new Map(), buildSig: '', voiceTimer: null, voiceRec: null, endState: null, startedAt: performance.now(),
};

let renderer;
function initRenderer() {
  renderer = new Renderer($('world'), $('minimap'));
  renderer.setLang(app.lang);
  renderer.fogEnabled = app.settings.fog;
  const fit = () => renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
  fit();
  window.addEventListener('resize', fit);
}

// ------------------------------------------------------------------ helpers
function designLabel(cfg) { return designName(app.lang, cfg); }
function compactCost(cost) {
  const parts = [];
  if (Math.round(cost.metal || 0) > 0) parts.push(Math.round(cost.metal) + ' ' + t(app.lang, 'short.metal'));
  if (Math.round(cost.comp || 0) > 0) parts.push(Math.round(cost.comp) + ' ' + t(app.lang, 'short.comp'));
  if (Math.round(cost.crystal || 0) > 0) parts.push(Math.round(cost.crystal) + ' ' + t(app.lang, 'short.crystal'));
  return parts.join(' · ') || '0 ' + t(app.lang, 'short.metal');
}
function fmtInt(n) { return String(Math.floor(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
function fmt1(n) { return (Math.round((Number(n) || 0) * 10) / 10).toString().replace('.', app.lang === 'en' ? '.' : ','); }
function fmtCoins(n) { return (Math.round((Number(n) || 0) * 100) / 100).toFixed(2); }
function fmtTokens(n) { return fmtInt(n); }
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function localeCode() { return app.lang === 'ru' ? 'ru-RU' : app.lang === 'it' ? 'it-IT' : 'en-US'; }

// ------------------------------------------------------------ static i18n
function updateLanguageButtons() {
  for (const wrap of [$('startLang'), $('pauseLang')]) {
    if (!wrap) continue;
    wrap.innerHTML = LANGS.map((l) => `<button type="button" data-lang="${l.id}" class="${l.id === app.lang ? 'active' : ''}" title="${escapeHtml(l.name)}">${l.label}</button>`).join('');
  }
}
function applyI18n() {
  document.documentElement.lang = app.lang;
  document.title = t(app.lang, 'app.title');
  document.querySelectorAll('[data-i18n]').forEach((node) => { node.textContent = t(app.lang, node.dataset.i18n); });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => { node.placeholder = t(app.lang, node.dataset.i18nPlaceholder); });
  document.querySelectorAll('[data-i18n-title]').forEach((node) => { node.title = t(app.lang, node.dataset.i18nTitle); });
  updateLanguageButtons();
  renderStartLabels();
  updateSoundButton();
  if (app.started && app.transcript) $('agentRole').textContent = t(app.lang, app.transcript.role === 'commander' ? 'agent.commander' : 'agent.engineer');
  if (app.started && app.game) refreshQuickBuildChip();
}
function renderStartLabels() {
  const anyProg = app.progress.unlocked > 1 || Object.keys(app.progress.best).length > 0;
  const key = anyProg ? 'start.continue' : 'start.play';
  const lab = $('btnPlayLabel');
  if (lab) { lab.dataset.i18n = key; lab.textContent = t(app.lang, key); }
}
function updateSoundButton() {
  const btn = $('soundBtn');
  if (!btn) return;
  btn.innerHTML = `<svg><use href="#i-${app.settings.sound ? 'sound' : 'mute'}"/></svg>`;
  btn.classList.toggle('off', !app.settings.sound);
  btn.title = t(app.lang, 'hud.sound');
}
function setLanguage(lang) {
  if (!LANGS.some((l) => l.id === lang) || lang === app.lang) return;
  app.lang = lang; app.settings.lang = lang; saveStore();
  renderer.setLang(lang);
  applyI18n();
  if (app.pending) { app.pending.reply = describeDesignPreview(app.game, app.pending, app.lang); setTranscript(app.pending.reply, 'engineer', true); }
  else if (app.started && app.transcript.role === 'welcome') setTranscript(t(app.lang, 'agent.welcome'), 'welcome', true);
  if (app.started && app.game) {
    app.previewDirty = true; app.buildSig = '';
    updateUI(true);
  }
  if (app.overlay === 'levels') renderLevelCards();
  if (app.screen === 'pause') { updatePauseTexts(); renderPauseAI(); renderActionLog(); }
  if (app.screen === 'end' && app.endState) renderEndModal(app.endState);
  if (!$('voicePopover').hidden) renderVoicePopover();
  drawHeroCanvas($('heroCanvas'), performance.now() / 1000);
}

// ------------------------------------------------------------------- audio
let audioCtx = null;
function ensureAudio() {
  if (audioCtx) return audioCtx;
  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audioCtx = null; }
  return audioCtx;
}
function tone(freq, dur, type = 'sine', vol = 0.05, delay = 0, slideTo = null) {
  const ac = ensureAudio(); if (!ac) return;
  try {
    if (ac.state === 'suspended') ac.resume();
    const t0 = ac.currentTime + delay;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(ac.destination); o.start(t0); o.stop(t0 + dur + 0.03);
  } catch (e) { /* audio is optional */ }
}
function sfx(kind) {
  if (!app.settings.sound) return;
  if (kind === 'click') tone(380, 0.05, 'triangle', 0.035);
  else if (kind === 'agent') { tone(520, 0.07, 'triangle', 0.035); tone(700, 0.08, 'triangle', 0.03, 0.06); }
  else if (kind === 'confirm') { tone(520, 0.08, 'sine', 0.05); tone(780, 0.1, 'sine', 0.05, 0.07); tone(1040, 0.14, 'sine', 0.04, 0.14); }
  else if (kind === 'error') { tone(190, 0.13, 'sawtooth', 0.03, 0, 130); }
  else if (kind === 'victory') { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.055, i * 0.13)); }
  else if (kind === 'defeat') { [330, 262, 196].forEach((f, i) => tone(f, 0.28, 'sawtooth', 0.035, i * 0.17, f * 0.9)); }
  else if (kind === 'build') { tone(230, 0.08, 'square', 0.03); tone(300, 0.1, 'square', 0.025, 0.07); }
}
function speak(text) {
  if (!app.settings.tts || !('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text).replace(/[×→·◆]/g, ' ').slice(0, 400));
    u.lang = LANG_CODES[app.lang]; u.rate = 1.03; u.pitch = 1.02;
    const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
    const v = voices.find((vv) => vv.lang && vv.lang.toLowerCase().startsWith(app.lang));
    if (v) u.voice = v;
    window.speechSynthesis.speak(u);
    recordAI('tts', '', String(text), 120);
  } catch (e) { /* optional */ }
}

// ------------------------------------------------------------------ toasts
let activeToasts = 0;
function showToast(text, kind = 'info', ms = 3200) {
  const host = $('toasts'); if (!host || !text) return;
  if (activeToasts >= 4) { host.firstElementChild?.remove(); activeToasts--; }
  const node = document.createElement('div');
  node.className = 'toast ' + (kind || 'info');
  node.textContent = text;
  host.appendChild(node); activeToasts++;
  setTimeout(() => { node.classList.add('out'); setTimeout(() => { node.remove(); activeToasts = Math.max(0, activeToasts - 1); }, 300); }, ms);
}
function formatToastVars(vars) {
  const v = { ...(vars || {}) };
  if (typeof v.building === 'string' && v.building.startsWith('building.')) v.building = buildingName(app.lang, v.building.slice('building.'.length));
  return v;
}
function processEngineToasts() {
  if (!app.game) return;
  for (const tt of app.game.drainToasts()) {
    const vars = formatToastVars(tt.vars);
    let text = tt.localized ? tt.localized : t(app.lang, tt.key, vars);
    if (tt.key === 'toast.tactic') { text = t(app.lang, tt.key, vars); }
    showToast(text, tt.kind || 'info');
    if (tt.key === 'toast.buildDone' || tt.key === 'toast.buildStarted') sfx('build');
  }
}

// ------------------------------------------------------- transcript + usage
function setTranscript(text, role = 'engineer', silent = false) {
  app.transcript = { text: String(text || ''), role };
  const node = $('transcript'); if (!node) return;
  node.textContent = text;
  node.classList.remove('agent-out', 'user-echo');
  void node.offsetWidth;
  node.classList.add(role === 'user' ? 'user-echo' : 'agent-out');
  $('agentRole').textContent = t(app.lang, role === 'commander' ? 'agent.commander' : 'agent.engineer');
  if (!silent && role !== 'user') speak(text);
}
function estimateTokens(text) { return Math.max(1, Math.ceil(String(text || '').length / 3.2)); }
function recordAI(kind, inputText, replyText, ms = 0) {
  const ai = app.ai; if (!ai || !ai.breakdown[kind]) return;
  let cost = 0, tin = 0, tout = 0;
  if (kind === 'engineer' || kind === 'commander') {
    tin = estimateTokens(inputText) + (kind === 'engineer' ? 105 : 85);
    tout = estimateTokens(replyText);
    cost = 0.06 + tin * (kind === 'engineer' ? 0.00085 : 0.00065) + tout * (kind === 'engineer' ? 0.0015 : 0.0011);
  } else if (kind === 'asr') {
    tout = estimateTokens(replyText);
    cost = 0.08 + tout * 0.0005;
  } else if (kind === 'tts') {
    tout = estimateTokens(replyText);
    cost = 0.1 + tout * 0.001;
  }
  cost = Math.max(0.05, Math.round(cost * 1000) / 1000);
  ai.calls++; ai.tokensIn += tin; ai.tokensOut += tout; ai.spent += cost; ai.balance = Math.max(0, ai.balance - cost); ai.latencyMs += Math.max(0, ms);
  const b = ai.breakdown[kind];
  b.calls++; b.tin += tin; b.tout += tout; b.spent += cost; b.ms += Math.max(0, ms);
  if (kind === 'asr') ai.asrMs += Math.max(0, ms);
  if (kind === 'tts') ai.ttsMs += Math.max(0, ms);
}
function aiBlocked() { return app.ai.spent >= app.ai.limit || app.ai.balance <= 0.01; }
function recordAction(resultOrAction, source = 'text') {
  const action = resultOrAction && resultOrAction.action !== undefined ? resultOrAction.action : resultOrAction;
  if (!action) return;
  app.actionLog.unshift({ time: app.game ? fmtTime(app.game.time) : '00:00', source, action });
  if (app.actionLog.length > 26) app.actionLog.length = 26;
}

// ------------------------------------------------------------- voice (ASR)
let voicePhrases = [];
function hasLiveSpeech() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); }
function renderVoicePopover() {
  const host = $('voicePhrases'); if (!host) return;
  voicePhrases = [
    { key: 'voice.phrase1', primary: true },
    { key: 'voice.phrase2', primary: false },
    { key: 'voice.phrase3', primary: false },
  ];
  host.innerHTML = voicePhrases.map((p, i) => `<button type="button" class="voice-phrase ${p.primary ? 'primary' : ''}" data-voice="${i}"><svg><use href="#i-mic"/></svg><span>${escapeHtml(t(app.lang, p.key))}</span><span class="vkey">${i + 1}</span></button>`).join('');
  $('voiceNote').textContent = t(app.lang, hasLiveSpeech() ? 'agent.voiceUnsupported' : 'agent.voiceUnsupported');
  $('voiceLiveBtn').hidden = !hasLiveSpeech();
  $('voiceLiveBtn').innerHTML = `<svg><use href="#i-mic"/></svg><span>${escapeHtml(t(app.lang, 'agent.voiceLive'))}</span>`;
  const demoBtn = $('voiceDemoBtn');
  demoBtn.hidden = app.lang !== 'ru';
  demoBtn.textContent = t(app.lang, 'agent.voiceDemo');
}
function openVoicePopover() {
  cancelVoiceDemo();
  renderVoicePopover();
  const pop = $('voicePopover'); pop.hidden = false;
}
function closeVoicePopover() { $('voicePopover').hidden = true; cancelVoiceDemo(); }
function setListening(on, label) {
  app.listening = on;
  const wrap = document.querySelector('.mic-wrap');
  wrap.classList.toggle('active', on);
  $('micRings').classList.toggle('listening', on);
  $('micLabel').textContent = on ? t(app.lang, 'agent.listening') : t(app.lang, 'agent.mic');
  $('commandInput').classList.toggle('voice-glow', on);
  if (label && on) $('micLabel').textContent = label;
}
function cancelVoiceDemo() {
  if (app.voiceTimer) { clearTimeout(app.voiceTimer); app.voiceTimer = null; }
  if (app.voiceRec) {
    const r = app.voiceRec; app.voiceRec = null;
    try { r.onresult = null; r.onerror = null; r.onend = null; r.abort(); } catch (e) { /* ignore */ }
  }
  const audio = $('voiceDemoAudio');
  if (audio) { try { audio.onended = null; audio.onerror = null; audio.pause(); audio.currentTime = 0; } catch (e) { /* ignore */ } }
  if (app.listening) setListening(false);
}
function speakRecognized(phrase, asrMs = 900) {
  const t0 = performance.now();
  setListening(true, t(app.lang, 'agent.voiceListening'));
  const input = $('commandInput'); input.value = phrase;
  const finish = () => {
    if (!app.listening) return;
    setListening(false);
    recordAI('asr', '', phrase, Math.max(80, performance.now() - t0));
    app.voiceTimer = null;
    closeVoicePopover();
    submitCommand(phrase, 'voice');
  };
  app.voiceTimer = setTimeout(finish, asrMs);
}
function playDemoVoice() {
  if (app.listening) return;
  const pop = $('voicePopover'), audio = $('voiceDemoAudio');
  pop.hidden = true;
  const phrase = t(app.lang, 'voice.phrase1'); const t0 = performance.now();
  setListening(true, t(app.lang, 'agent.voiceListening')); $('commandInput').value = '';
  let finished = false;
  const done = () => {
    if (finished || !app.listening) return; finished = true;
    if (app.voiceTimer) { clearTimeout(app.voiceTimer); app.voiceTimer = null; }
    setListening(false);
    const ms = Math.max(300, performance.now() - t0);
    recordAI('asr', '', phrase, ms);
    $('commandInput').value = phrase;
    submitCommand(phrase, 'voice');
  };
  let played = false;
  try {
    audio.currentTime = 0;
    const p = audio.play();
    if (p && p.then) { played = true; p.then(() => {}).catch(() => { if (app.listening && !finished) app.voiceTimer = setTimeout(done, 700); }); }
    else if (!audio.paused) played = true;
  } catch (e) { played = false; }
  if (played) {
    audio.onended = () => { if (app.listening) done(); };
    app.voiceTimer = setTimeout(() => { if (app.listening) done(); }, 11000);
  } else {
    app.voiceTimer = setTimeout(done, 800);
  }
}
function startLiveRecognition() {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Ctor) { openVoicePopover(); return; }
  closeVoicePopover();
  try {
    const rec = new Ctor(); app.voiceRec = rec;
    rec.lang = SPEECH_LANG[app.lang] || 'ru-RU'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    let finalText = '', interim = '';
    const t0 = performance.now();
    setListening(true, t(app.lang, 'agent.voiceListening'));
    rec.onresult = (ev) => {
      let interimTxt = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) finalText += r[0].transcript + ' '; else interimTxt += r[0].transcript;
      }
      interim = interimTxt;
      $('commandInput').value = (finalText + interim).trim();
    };
    rec.onerror = () => {
      setListening(false);
      if (!finalText) { $('commandInput').value = ''; openVoicePopover(); }
    };
    rec.onend = () => {
      setListening(false);
      const text = (finalText + ' ' + interim).trim();
      if (text) {
        recordAI('asr', '', text, performance.now() - t0);
        $('commandInput').value = text;
        submitCommand(text, 'voice');
      }
    };
    rec.start();
  } catch (e) {
    setListening(false); openVoicePopover();
  }
}

// ------------------------------------------------------------- command flow
function submitCommand(rawText, source = 'text') {
  const text = String(rawText || '').trim();
  if (!text || !app.game || app.screen !== 'playing') return null;
  if (aiBlocked()) {
    const msg = t(app.lang, 'agent.aiLimitReached');
    setTranscript(msg, 'engineer'); showToast(msg, 'warn'); sfx('error'); return { blocked: true };
  }
  const t0 = performance.now();
  const res = handleCommand(app.game, text, { lang: app.lang, batchCount: app.batchCount });
  const ms = performance.now() - t0;
  if (res.kind === 'cancel_pending') {
    app.pending = null; app.previewDirty = true;
    setTranscript(res.reply, 'engineer'); recordAI('engineer', text, res.reply, ms + 25);
    recordAction({ action: { type: 'cancel_pending' } }, source); sfx('click'); updateUI(true);
    return res;
  }
  if (res.kind === 'design') {
    if (res.pending) { res.pending.raw = text; app.pending = res.pending; }
    const reply = res.reply || t(app.lang, 'err.invalid_design');
    setTranscript(reply, 'engineer'); recordAI('engineer', text, reply, ms + 30);
    recordAction({ action: res.action || (res.pending ? res.pending.action : { type: 'design_draft' }) }, source);
    sfx(res.pending ? 'agent' : 'error');
    app.previewDirty = true; updateUI(true);
    return res;
  }
  const role = res.kind === 'tactic' ? 'commander' : 'engineer';
  setTranscript(res.reply, role);
  recordAI(role, text, res.reply, ms + 20);
  recordAction(res, source);
  if (res.applied) sfx(res.kind === 'tactic' ? 'agent' : 'confirm'); else sfx('error');
  if (res.kind === 'build' || res.kind === 'cancel_build' || res.kind === 'hire') app.buildSig = '';
  app.previewDirty = true; updateUI(true);
  return res;
}

function refreshPendingPreview() {
  if (!app.pending || !app.game) return;
  const p = app.game.previewDesign('player', app.pending.preview.config, app.pending.preview.count);
  if (p.ok) { p.baseline = app.pending.preview.baseline; app.pending.preview = p; }
}
function acceptPending() {
  if (!app.pending || !app.game || app.screen !== 'playing') return;
  if (aiBlocked()) { setTranscript(t(app.lang, 'agent.aiLimitReached'), 'engineer'); showToast(t(app.lang, 'agent.aiLimitReached'), 'warn'); sfx('error'); return; }
  const pending = app.pending;
  const res = confirmDesign(app.game, pending, app.lang);
  if (res.ok) {
    recordAction({ action: { type: 'confirm_batch', config: pending.preview.config, count: pending.preview.count } }, 'confirm');
    recordAI('engineer', 'confirm batch ' + pending.preview.count, res.reply, 20);
    app.pending = null; app.previewDirty = true;
    setTranscript(res.reply, 'engineer');
    showToast(t(app.lang, 'agent.confirmed', { n: pending.preview.count }), 'good', 2600);
    sfx('confirm');
    app.buildSig = '';
    updateUI(true);
  } else {
    setTranscript(res.reply, 'engineer'); sfx('error'); refreshPendingPreview(); updateUI(true);
  }
}
function cancelPending() {
  if (!app.pending) return;
  app.pending = null; app.previewDirty = true;
  setTranscript(t(app.lang, 'agent.cancelled'), 'engineer', true);
  sfx('click'); updateUI(true);
  $('commandInput').focus();
}
function refinePending() {
  const input = $('commandInput');
  if (app.pending && app.pending.raw) { input.value = app.pending.raw + ' '; }
  input.focus(); input.setSelectionRange(input.value.length, input.value.length);
  input.classList.add('voice-glow'); setTimeout(() => input.classList.remove('voice-glow'), 700);
}
function changeBatchCount(n) {
  app.batchCount = clamp(Math.floor(Number(n) || 1), 1, 12);
  updateBatchChips();
  if (app.pending && app.game) {
    const pending = app.pending;
    const p = app.game.previewDesign('player', pending.preview.config, app.batchCount);
    if (p.ok) { p.baseline = pending.preview.baseline; pending.preview = p; }
    pending.action.count = app.batchCount;
    pending.reply = describeDesignPreview(app.game, pending, app.lang);
    setTranscript(pending.reply, 'engineer', true);
  }
  app.previewDirty = true;
  updateAgentPanel();
}
function updateBatchChips() {
  document.querySelectorAll('#batchChips button').forEach((b) => b.classList.toggle('active', Number(b.dataset.count) === app.batchCount));
}

// -------------------------------------------------------------- build panel
function buildBuildButtons() {
  const host = $('buildGrid'); host.innerHTML = ''; app.buildButtons.clear();
  if (!app.game) return;
  for (const type of BUILD_ORDER) {
    if (!app.game.level.playerBuildings.includes(type)) continue;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'build-btn'; btn.dataset.build = type;
    btn.innerHTML = `<span class="build-ico"><svg><use href="#i-${ICON_FOR[type] || 'build'}"/></svg></span><span class="build-txt"><span class="build-name">${escapeHtml(buildingName(app.lang, type))}</span><span class="build-cost"></span></span>`;
    host.appendChild(btn); app.buildButtons.set(type, btn);
  }
}
function updateBuildButtons() {
  const g = app.game, team = g.teams.player, level = g.level, lang = app.lang;
  const activeConst = g.buildings.filter((b) => b.team === 'player' && !b.built && !b.dead).length;
  const labExists = team.buildings.some((b) => b.built && !b.dead && b.type === 'lab');
  for (const [type, btn] of app.buildButtons) {
    const def = BUILDING_CATALOG[type];
    let reason = null;
    if (!level.playerBuildings.includes(type)) reason = t(lang, 'err.not_available');
    else if (def.requiresLab && !labExists) reason = t(lang, 'err.lab_required');
    else if (def.maxCount && team.buildings.filter((b) => !b.dead && b.type === type).length >= def.maxCount) reason = t(lang, 'err.max_count');
    else if (activeConst >= 2) reason = t(lang, 'err.too_many_builds');
    else if (!g._findPad('player', type, null)) reason = t(lang, 'err.pad_full');
    else {
      const miss = {}; let lack = false;
      for (const k of COST_KEYS) { const need = (def.cost[k] || 0) - team.resources[k]; if (need > 0.001) { miss[k] = Math.ceil(need); lack = true; } }
      if (lack) reason = t(lang, 'err.resources', { list: fmtMissing(lang, miss) });
    }
    btn.disabled = !!reason;
    btn.classList.toggle('locked-lab', !!def.requiresLab && !labExists);
    btn.querySelector('.build-name').textContent = buildingName(lang, type);
    const costEl = btn.querySelector('.build-cost');
    costEl.innerHTML = reason ? `<i>${escapeHtml(reason)}</i>` : escapeHtml(compactCost(def.cost));
    btn.title = `${buildingName(lang, type)} — ${t(lang, 'building.' + type + '.desc')}  (${compactCost(def.cost)})${reason ? ' · ' + reason : ''}`;
  }
}
function orderBuildFromButton(type) {
  if (!app.game || app.screen !== 'playing') return;
  const res = app.game.orderBuild('player', type, { workers: 1 });
  if (res.ok) {
    recordAction({ action: { type: 'build', building: type, place: 'base', workers: res.workers, via: 'panel' } }, 'panel');
    // The engine already emits the localised toast.buildStarted toast on order.
    if (res.workers === 0) showToast(t(app.lang, 'toast.noWorkers'), 'warn');
    sfx('build'); app.buildSig = '';
  } else {
    showToast(localizeError(app.lang, res.error, res), 'warn'); sfx('error');
  }
  updateUI(true);
}

// ---------------------------------------------------------------- HUD update
function setText(id, text) { const n = $(id); if (n && n.textContent !== text) n.textContent = text; }
function updateHud() {
  const g = app.game; if (!g) return;
  const team = g.teams.player, lang = app.lang;
  setText('hudMetal', fmtInt(team.resources.metal));
  setText('hudComp', fmtInt(team.resources.comp));
  setText('hudCrystal', fmtInt(team.resources.crystal));
  $('resCrystalItem').hidden = !g.crystalsActive; $('crystalSep').hidden = !g.crystalsActive;
  const alive = g.units.reduce((n, u) => n + (u.team === 'player' && !u.dead ? 1 : 0), 0);
  setText('hudUnits', String(alive + team.queue.length));
  setText('hudUnitsCap', '80');
  setText('hudPower', String(Math.round(team.power.demand)));
  setText('hudPowerCap', String(team.power.cap));
  setText('hudTime', fmtTime(g.time));
  const lvl = g.level;
  const kicker = lvl.id >= 8 ? `${t(lang, 'hud.level')} ${lvl.id} · ${t(lang, 'tag.endless')}` : `${t(lang, 'hud.level')} ${lvl.id}`;
  setText('levelKicker', kicker); setText('levelName', t(lang, lvl.nameKey));
  const pill = $('stancePill'); pill.textContent = t(lang, 'stance.' + team.stance).toUpperCase(); pill.dataset.stance = team.stance;
  setText('factoryCount', `${g.factoryCount('player')} / 2`);
  // queue
  const q = team.queue, qEl = $('queueList');
  if (!q.length) {
    if (app.lastHud.queue !== 'empty') { qEl.innerHTML = `<div class="queue-empty">${escapeHtml(t(lang, 'base.emptyQueue'))}</div>`; app.lastHud.queue = 'empty'; }
  } else {
    const fc = Math.max(1, g.factoryCount('player'));
    const groups = []; const map = new Map();
    for (const job of q) {
      let gr = map.get(job.batchId);
      if (!gr) { gr = { batchId: job.batchId, config: job.config, count: job.count, jobs: [] }; map.set(job.batchId, gr); groups.push(gr); }
      gr.jobs.push(job);
    }
    let html = '';
    groups.slice(0, 3).forEach((gr, i) => {
      const jobs = gr.jobs, done = gr.count - jobs.length;
      const avg = jobs.reduce((s, j) => s + clamp(j.progress / j.time, 0, 1), 0);
      const frac = clamp((done + avg) / Math.max(1, gr.count), 0, 1);
      const remain = jobs.reduce((s, j) => s + Math.max(0, j.time - j.progress), 0) / (Math.max(1, Math.min(fc, jobs.length)) * Math.max(0.35, team.power.eff));
      const active = i < fc;
      html += `<div class="queue-item ${active ? '' : 'parallel'}"><span class="q-name"><b>${active ? '▶' : '·'}</b>${escapeHtml(designLabel(gr.config))} ×${gr.count}</span><span class="q-time">${Math.max(1, Math.ceil(remain))} ${t(lang, 'base.sec')}</span><div class="q-bar"><i style="width:${Math.round(frac * 100)}%"></i></div></div>`;
    });
    if (groups.length > 3) html += `<div class="queue-more">+${groups.length - 3} …</div>`;
    const sig = html;
    if (app.lastHud.queue !== sig) { qEl.innerHTML = html; app.lastHud.queue = sig; }
  }
  // power
  setText('powerText', `${Math.round(team.power.demand)} / ${team.power.cap} ${t(lang, 'res.kw')}`);
  const pf = $('powerFill'); const pct = clamp((team.power.demand / Math.max(1, team.power.cap)) * 100, 0, 100);
  pf.style.width = pct + '%'; pf.classList.toggle('over', team.power.overload); pf.classList.toggle('warn', !team.power.overload && pct > 80);
  $('powerWarn').hidden = !team.power.overload;
  // toasts for overload / HQ under attack
  if (team.power.overload && !app.lastOverload && g.time - app.lastPowerToast > 14) { app.lastPowerToast = g.time; showToast(t(lang, 'toast.lowPower'), 'warn'); }
  app.lastOverload = team.power.overload;
  const hq = g.hq('player');
  if (hq) {
    if (app.lastHqHp != null && hq.hp < app.lastHqHp - 12 && g.time - app.lastHqToast > 14) { app.lastHqToast = g.time; showToast(t(lang, 'toast.hqAttack'), 'warn'); }
    app.lastHqHp = hq.hp;
  }
  // gatherers
  const gs = g.units.filter((u) => u.team === 'player' && u.role === 'gatherer' && !u.dead);
  const free = gs.filter((u) => u.state !== 'building' && u.state !== 'flee').length;
  const onSite = gs.filter((u) => u.state === 'building').length;
  const flee = gs.filter((u) => u.state === 'flee').length;
  setText('gathererCount', `${gs.length} / 8`);
  const info = `${free} ${t(lang, 'base.free')} · ${onSite} ${t(lang, 'base.onSite')}${flee ? ` · ${flee} !` : ''}`;
  setText('gathererInfo', info);
  const hire = $('hireBtn');
  hire.disabled = team.resources.metal < 55 || gs.length >= 8 || !hq;
  hire.title = t(lang, 'base.hireTip');
  // crystals reserve
  const rs = $('reserveSec'); rs.hidden = !g.crystalsActive;
  if (g.crystalsActive) {
    setText('reserveVal', String(team.crystalReserve));
    $('reserveFill').style.width = clamp(team.crystalReserve, 0, 100) + '%';
  }
  // build buttons & scaffolds
  updateBuildButtons();
  const cs = team.buildings.filter((b) => !b.built && !b.dead);
  setText('buildActive', `${cs.length} / 2`);
  const cHost = $('constructionList');
  let cHtml = '';
  if (!cs.length) cHtml = `<div class="construction-empty">${escapeHtml(t(lang, 'base.noConstructions'))}</div>`;
  else {
    cHtml = cs.map((b) => {
      const pctB = Math.round(clamp(b.buildProgress, 0, 1) * 100);
      const crew = b.workers.length, on = b._crew || 0;
      const status = on > 0 ? `${pctB}% · ${on}/${b.desiredWorkers} ${t(lang, 'base.crew')}` : `${t(lang, 'base.waiting')} · ${crew}/${b.desiredWorkers} ${t(lang, 'base.crew')}`;
      return `<div class="construction-item ${on > 0 ? '' : 'paused'}"><div class="ci-name">${escapeHtml(buildingName(lang, b.type))}<small>${pctB}%</small></div><button type="button" class="ci-cancel" data-cancel="${b.id}">${escapeHtml(t(lang, 'base.cancel'))}</button><div class="ci-bar"><i style="width:${pctB}%"></i></div><div class="ci-state"><span>${escapeHtml(status)}</span><span>${on > 0 ? '⛏' : '…'}</span></div></div>`;
    }).join('');
  }
  if (app.lastHud.constructions !== cHtml) { cHost.innerHTML = cHtml; app.lastHud.constructions = cHtml; }
  // fog button
  const fogBtn = $('fogBtn');
  fogBtn.textContent = t(lang, app.settings.fog ? 'map.fogOn' : 'map.fogOff');
  fogBtn.classList.toggle('off', !app.settings.fog);
}

// -------------------------------------------------------------- agent panel
function setStatRow(key, oldV, newV, maxV, pending, digits = 0) {
  const ids = { armor: ['statArmor', 'barArmor', 'barArmorDelta'], power: ['statPower', 'barPower', 'barPowerDelta'], speed: ['statSpeed', 'barSpeed', 'barSpeedDelta'] }[key];
  const b = $(ids[0]), em = $(ids[0] + 'New'), fill = $(ids[1]), delta = $(ids[2]);
  const fmt = (v) => digits ? fmt1(v) : String(Math.round(v));
  b.textContent = fmt(oldV);
  const diff = newV - oldV;
  if (pending && Math.abs(diff) > (digits ? 0.05 : 0.5)) {
    em.textContent = '→ ' + fmt(newV); em.className = diff > 0 ? 'good' : 'bad';
    const lo = Math.min(oldV, newV), hi = Math.max(oldV, newV);
    fill.style.width = clamp(lo / maxV, 0, 1) * 100 + '%';
    delta.style.display = 'block';
    delta.style.width = clamp((hi - lo) / maxV, 0, 1) * 100 + '%';
    delta.classList.toggle('neg', diff < 0);
  } else {
    em.textContent = ''; em.className = '';
    fill.style.width = clamp(oldV / maxV, 0, 1) * 100 + '%';
    delta.style.display = 'none';
  }
}
function updateAgentPanel() {
  const g = app.game; if (!g) return;
  const team = g.teams.player, lang = app.lang;
  const pending = app.pending;
  if (pending) refreshPendingPreview();
  const p = pending ? pending.preview : g.previewDesign('player', team.design, app.batchCount);
  const cfg = pending ? pending.preview.config : team.design;
  const stats = (p && p.ok) ? p.stats : team.blueprintStats;
  const base = pending ? pending.preview.baseline : stats;
  const changed = !!pending;
  // labels
  setText('statsMode', t(lang, changed ? 'agent.pending' : 'agent.current'));
  $('pendingBadge').hidden = !changed;
  setText('unitName', designLabel(cfg));
  if (stats && base) {
    setStatRow('armor', base.armor, stats.armor, 80, changed, 0);
    setStatRow('power', base.dps, stats.dps, 32, changed, 0);
    setStatRow('speed', base.speed, stats.speed, 10.5, changed, 1);
    const armEl = $('statArmorNew'), spEl = $('statSpeedNew');
    void armEl; void spEl;
    const dp = $('deltaPill');
    if (changed) {
      const pct = base.cost.metal > 0 ? ((stats.cost.metal - base.cost.metal) / base.cost.metal) * 100 : 0;
      dp.hidden = false; dp.textContent = `${t(lang, 'agent.cost')} ${pct > 0 ? '+' : ''}${Math.round(pct)}%`;
      dp.style.color = pct > 0 ? '#ffc37d' : pct < 0 ? '#9aecac' : '#bfe4e8';
    } else dp.hidden = true;
    $('microRange').innerHTML = `${escapeHtml(t(lang, 'agent.range'))} <b>${fmt1(stats.range)}</b>`;
    $('microHeat').innerHTML = `${escapeHtml(t(lang, 'agent.heat'))} <b>${fmt1(stats.heatPerShot)}</b>`;
    $('microMass').innerHTML = `${escapeHtml(t(lang, 'agent.mass'))} <b>${fmt1(stats.mass)}/${stats.maxMass}</b>`;
  }
  // order card
  const costEl = $('costValue'), timeEl = $('timeValue');
  const okPreview = p && p.ok;
  costEl.textContent = okPreview ? compactCost(p.totalCost) : '—';
  costEl.parentElement.classList.toggle('warn', !!(changed && okPreview && !p.affordable));
  timeEl.textContent = okPreview ? `~${Math.max(1, Math.round(p.totalTime))} ${t(lang, 'agent.sec')}` : '—';
  const note = $('orderNote'), confirmBtn = $('confirmBtn'), refineBtn = $('refineBtn'), cancelBtn = $('cancelPendingBtn');
  if (changed) {
    let reason = '';
    if (!okPreview) reason = t(lang, 'err.invalid_design');
    else if (!p.affordable) reason = t(lang, 'agent.notEnough', { list: fmtMissing(lang, p.missing) });
    else if (!p.popOk) reason = t(lang, 'agent.popFull');
    else if (!p.queueRoom) reason = t(lang, 'err.queue_full');
    note.hidden = !reason; note.textContent = reason; note.classList.toggle('warn', !!reason);
    confirmBtn.hidden = false; refineBtn.hidden = false; cancelBtn.hidden = false;
    confirmBtn.disabled = !!reason;
    confirmBtn.title = reason || '';
  } else {
    confirmBtn.hidden = true; refineBtn.hidden = true; cancelBtn.hidden = true;
    note.hidden = false; note.textContent = t(lang, 'agent.noPending'); note.classList.remove('warn');
  }
  // preview canvas
  const sig = JSON.stringify(cfg) + '|' + lang + '|' + (stats ? stats.dps : 0);
  if (sig !== app.previewSig || app.previewDirty) {
    if (stats) drawRobotPreview($('previewCanvas'), cfg, stats, 'player', { time: performance.now() / 1000, showGrid: true });
    app.previewSig = sig; app.previewDirty = false;
  }
}
function updateUI() {
  if (!app.started || !app.game) return;
  updateHud();
  updateAgentPanel();
}

// ------------------------------------------------------------ screen flow
function hideAllScreens() {
  for (const id of ['screenStart', 'screenLevels', 'screenHow', 'screenPause', 'screenEnd']) $(id).hidden = true;
}
function syncScreens() {
  $('screenStart').hidden = app.screen !== 'start';
  $('screenLevels').hidden = app.overlay !== 'levels';
  $('screenHow').hidden = app.overlay !== 'how';
  $('screenPause').hidden = app.screen !== 'pause';
  $('screenEnd').hidden = app.screen !== 'end';
  el.app.classList.toggle('app-in-menu', app.screen === 'start');
}
function makeAttract() {
  app.attract = new Game(1);
  app.attract.fogDisabled = true;
  renderer.fogEnabled = true;
  renderer.setGame(app.attract);
}
function showStartScreen() {
  app.screen = 'start'; app.overlay = null; app.started = false; app.endedShown = false; app.pending = null;
  cancelVoiceDemo(); closeVoicePopover();
  makeAttract();
  syncScreens();
  renderStartLabels();
  drawHeroCanvas($('heroCanvas'), performance.now() / 1000);
}
function goMenu() {
  if (app.screen === 'pause') { /* no special */ }
  app.transcript = { text: '', role: 'welcome' };
  showStartScreen();
}
function startLevel(levelNumber, opts = {}) {
  const n = Math.max(1, Math.floor(Number(levelNumber) || 1));
  cancelVoiceDemo(); closeVoicePopover();
  app.game = new Game(n);
  app.game.fogDisabled = !app.settings.fog;
  renderer.fogEnabled = !!app.settings.fog;
  renderer.setLang(app.lang);
  renderer.setGame(app.game);
  app.started = true; app.screen = 'playing'; app.overlay = null; app.endedShown = false;
  app.pending = null; app.batchCount = 1; app.endState = null;
  const sp = Number(opts.speed || params.get('speed') || app.speed || 1);
  app.speed = clamp(Math.round(sp) || 1, 1, 3);
  $('speedLabel').textContent = app.speed + '×';
  app.ai = freshAI(); app.actionLog = []; app.lastHud = {}; app.lastOverload = false; app.lastHqHp = null;
  app.lastPowerToast = -100; app.lastHqToast = -100;
  app.previewDirty = true; app.previewSig = ''; app.buildSig = '';
  app.transcript = { text: '', role: 'welcome' };
  $('buildGrid').innerHTML = ''; app.buildButtons.clear();
  $('queueList').innerHTML = ''; $('constructionList').innerHTML = '';
  $('commandInput').value = ''; $('commandInput').classList.remove('voice-glow');
  buildBuildButtons(); updateBatchChips(); refreshQuickBuildChip();
  const welcome = t(app.lang, 'agent.welcome');
  app.transcript = { text: welcome, role: 'welcome' };
  setTranscript(welcome, 'engineer', true);
  syncScreens();
  updateUI(true);
  $('agentPanel').classList.remove('pulse'); void $('agentPanel').offsetWidth;
}
function refreshQuickBuildChip() {
  if (!app.game) return;
  const btn = document.querySelector('#quickChips [data-quick="build"]'); if (!btn) return;
  const key = app.game.level.playerBuildings.includes('turret') ? 'agent.quickBuild' : 'agent.quickBuildAlt';
  btn.dataset.i18n = key; btn.textContent = t(app.lang, key);
}
function overlayLevels() { app.overlay = 'levels'; renderLevelCards(); syncScreens(); sfx('click'); }
function overlayHow() { app.overlay = 'how'; syncScreens(); sfx('click'); }
function closeOverlay() { if (app.overlay) { app.overlay = null; syncScreens(); sfx('click'); } }

function fmtIncome(v) {
  const s = parseFloat((Number(v) || 0).toFixed(2)).toString();
  return app.lang === 'en' ? s : s.replace('.', ',');
}
function renderLevelCards() {
  const host = $('levelGrid'); if (!host) return;
  const lang = app.lang, unlocked = app.progress.unlocked;
  const count = Math.max(8, Math.min(20, unlocked));
  let html = '';
  for (let n = 1; n <= count; n++) {
    const lvl = getLevel(n), isOpen = n <= unlocked;
    const best = app.progress.best[n];
    const tags = [];
    tags.push(`<span class="level-tag">${escapeHtml(t(lang, 'tag.income', { x: fmtIncome(lvl.enemyIncome) }))}</span>`);
    tags.push(`<span class="level-tag">${escapeHtml(lvl.enemyChassis.length >= 3 ? t(lang, 'tag.allChassis') : lvl.enemyChassis.map((c) => t(lang, 'part.chassis.' + c)).join(' + '))}</span>`);
    if (lvl.garrison > 0) tags.push(`<span class="level-tag warn">${escapeHtml(t(lang, 'tag.garrison', { n: lvl.garrison }))}</span>`);
    if (lvl.hqMul > 1) tags.push(`<span class="level-tag warn">${escapeHtml(t(lang, 'tag.noHqBonus', { x: fmtIncome(lvl.hqMul) }))}</span>`);
    if (lvl.terrain === 'woods') tags.push(`<span class="level-tag">${escapeHtml(t(lang, 'building.turret'))}</span>`);
    else if (lvl.terrain === 'swamp') { tags.push(`<span class="level-tag">${escapeHtml(t(lang, 'tag.swamp'))}</span>`); tags.push(`<span class="level-tag">${escapeHtml(t(lang, 'building.repair'))}</span>`); }
    else if (lvl.terrain === 'thicket') { tags.push(`<span class="level-tag">${escapeHtml(t(lang, 'tag.crystals'))}</span>`); tags.push(`<span class="level-tag">${escapeHtml(t(lang, 'building.radar'))}</span>`); }
    else if (lvl.terrain === 'gorge') { tags.push(`<span class="level-tag">${escapeHtml(t(lang, 'tag.gate'))}</span>`); tags.push(`<span class="level-tag">${escapeHtml(t(lang, 'building.forward'))}</span>`); }
    else if (lvl.terrain === 'fortress') { tags.push(`<span class="level-tag warn">${escapeHtml(t(lang, 'tag.artillery'))}</span>`); tags.push(`<span class="level-tag">${escapeHtml(t(lang, 'building.lab'))}</span>`); }
    else if (lvl.terrain === 'frontier') { tags.push(`<span class="level-tag">${escapeHtml(t(lang, 'tag.crystals'))}</span>`); tags.push(`<span class="level-tag warn">${escapeHtml(t(lang, 'tag.tier2'))}</span>`); }
    else if (lvl.terrain === 'endless') { if (lvl.enemySecondFactory) tags.push(`<span class="level-tag warn">${escapeHtml(t(lang, 'tag.secondFactory'))}</span>`); tags.push(`<span class="level-tag">${escapeHtml(t(lang, 'tag.crystals'))}</span>`); }
    const title = n >= 8 ? (n === 8 ? t(lang, 'level.endless.name') : `${t(lang, 'level.endless.name')} · ${n}`) : t(lang, lvl.nameKey);
    const status = !isOpen ? t(lang, 'start.locked') : best ? `★ ${fmtTime(best)}` : t(lang, 'start.unlocked');
    const desc = n >= 8 ? t(lang, 'level.endless.desc') : t(lang, lvl.descKey);
    const hard = lvl.enemyIncome > 1.0 || lvl.enemyMode === 'aggressive' || lvl.aiMode === 'aggressive' || lvl.id >= 6;
    html += `<button type="button" class="level-card ${isOpen ? '' : 'locked'} ${isOpen && hard ? 'hard' : ''}" data-level="${n}" data-open="${isOpen ? 1 : 0}" title="${isOpen ? escapeHtml(title) : escapeHtml(t(lang, 'start.locked'))}">
      <canvas class="level-thumb" width="260" height="86" data-thumb="${n}"></canvas>
      ${isOpen ? '' : `<div class="level-lock"><span><svg><use href="#i-lock"/></svg>${escapeHtml(t(lang, 'start.locked'))}</span></div>`}
      <div class="level-body">
        <div class="level-topline"><span class="level-num">${escapeHtml(t(lang, 'hud.level'))} ${n}${n >= 8 ? ' · ∞' : ''}</span><span class="level-status">${escapeHtml(status)}</span></div>
        <div class="level-title">${escapeHtml(title)}</div>
        <div class="level-desc">${escapeHtml(desc)}</div>
        <div class="level-meta">${tags.join('')}</div>
        <div class="level-best"><span>${escapeHtml(best ? t(lang, 'start.best', { t: fmtTime(best) }) : t(lang, 'start.noBest'))}</span><span>${isOpen ? '▶' : '🔒'}</span></div>
      </div>
    </button>`;
  }
  host.innerHTML = html;
  host.querySelectorAll('canvas[data-thumb]').forEach((cv) => { const n = Number(cv.dataset.thumb); try { drawLevelThumb(cv, getLevel(n)); } catch (e) { /* */ } });
  const done = Object.keys(app.progress.best).length;
  setText('levelsProgress', t(lang, 'start.levelsProgress', { n: Math.max(0, unlocked - 1), done }));
}
function clickLevelCard(ev) {
  const card = ev.target.closest('.level-card'); if (!card) return;
  const n = Number(card.dataset.level);
  if (card.dataset.open !== '1') {
    sfx('error');
    try { card.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(0)' }], { duration: 220 }); } catch (e) { /* */ }
    return;
  }
  sfx('confirm');
  startLevel(n);
}

// ------------------------------------------------------------------- pause
function applyFogSetting() {
  if (app.game) { app.game.fogDisabled = !app.settings.fog; }
  renderer.fogEnabled = !!app.settings.fog;
  renderer._fogTime = -10;
  const opt = $('optFog'); if (opt) opt.checked = !!app.settings.fog;
  if (app.started) updateUI(true);
}
function openPause() {
  if (app.screen !== 'playing' || !app.game || app.game.over) return;
  app.screen = 'pause';
  if (app.listening) cancelVoiceDemo();
  closeVoicePopover();
  syncScreens();
  updateLanguageButtons();
  $('optSound').checked = app.settings.sound; $('optTts').checked = app.settings.tts; $('optFog').checked = app.settings.fog;
  const g = app.game;
  $('pauseSub').textContent = `${t(app.lang, 'hud.level')} ${g.level.id} · ${t(app.lang, g.level.nameKey)} · ${fmtTime(g.time)}`;
  renderPauseAI(); renderActionLog();
  sfx('click');
}
function closePause() {
  if (app.screen !== 'pause') return;
  app.screen = 'playing'; syncScreens(); updateUI(true); sfx('click');
}
function updatePauseTexts() {
  if (!app.game) return;
  const g = app.game;
  $('pauseSub').textContent = `${t(app.lang, 'hud.level')} ${g.level.id} · ${t(app.lang, g.level.nameKey)} · ${fmtTime(g.time)}`;
}
function renderPauseAI() {
  const ai = app.ai, lang = app.lang;
  const avg = ai.calls ? Math.round(ai.latencyMs / Math.max(1, ai.calls)) : 0;
  const nearLimit = ai.spent / Math.max(0.01, ai.limit) > 0.8 || ai.balance <= 0.01;
  const rows = [
    [t(lang, 'pause.aiBalance'), `${fmtCoins(ai.balance)} ◆`],
    [t(lang, 'pause.aiSpent'), `${fmtCoins(ai.spent)} ◆ (${Math.round((ai.spent / Math.max(0.01, ai.limit)) * 100)}%)`],
    [t(lang, 'pause.aiLimit'), `${fmtCoins(ai.limit)} ◆`],
    [t(lang, 'pause.aiCalls'), String(ai.calls)],
    [t(lang, 'pause.aiTokens'), `${fmtTokens(ai.tokensIn)} / ${fmtTokens(ai.tokensOut)}`],
    [t(lang, 'pause.aiLatency'), `~${avg} ms · ASR ${Math.round(ai.asrMs)} ms · TTS ${Math.round(ai.ttsMs)} ms`],
  ];
  $('aiStats').innerHTML = rows.map(([k, v], i) => `<span>${escapeHtml(k)}</span><b class="${i === 1 && nearLimit ? 'warn' : ''}">${escapeHtml(v)}</b>`).join('');
  const total = Math.max(0.0001, ai.spent);
  const keys = [['engineer', 'ai.engineer'], ['commander', 'ai.commander'], ['asr', 'ai.asr'], ['tts', 'ai.tts']];
  $('aiBreak').innerHTML = keys.map(([k, key]) => {
    const b = ai.breakdown[k]; const share = b.spent / total;
    return `<div class="ai-break-row"><span>${escapeHtml(t(lang, key))}</span><div class="ai-break-bar"><i style="width:${b.spent > 0 ? Math.max(4, Math.round(share * 100)) : 0}%"></i></div><b>${fmtCoins(b.spent)} ◆ · ${b.calls}</b></div>`;
  }).join('');
}
function renderActionLog() {
  const host = $('actionLog'), lang = app.lang;
  if (!app.actionLog.length) { host.innerHTML = `<div class="action-empty">${escapeHtml(t(lang, 'pause.noActions'))}</div>`; return; }
  host.innerHTML = app.actionLog.map((it) => {
    let json = JSON.stringify(it.action);
    if (json.length > 190) json = json.slice(0, 187) + '…';
    return `<div class="action-item"><span class="a-time">${escapeHtml(it.time)}</span><code>${escapeHtml(json)}</code></div>`;
  }).join('');
}

// --------------------------------------------------------------------- end
function onGameOver() {
  if (app.endedShown || !app.game) return;
  const g = app.game; app.endedShown = true;
  const win = g.winner === 'player'; const lvl = g.level.id;
  let newly = null; let newBest = false;
  if (win) {
    if (lvl + 1 > app.progress.unlocked) { app.progress.unlocked = lvl + 1; newly = lvl + 1; }
    const tsec = Math.round(g.time * 10) / 10;
    const prev = app.progress.best[lvl];
    if (prev == null || tsec < prev) { app.progress.best[lvl] = tsec; newBest = prev != null; }
    saveStore();
  }
  app.screen = 'end'; app.pending = null; closeVoicePopover(); setListening(false);
  const state = { win, lvl, newly, newBest, nextLevel: lvl + 1, time: g.time };
  app.endState = state;
  renderEndModal(state);
  syncScreens();
  sfx(win ? 'victory' : 'defeat');
  renderStartLabels();
}
function renderEndModal(state) {
  const lang = app.lang, g = app.game; if (!g) return;
  const { win, lvl, newly, newBest } = state;
  const modal = $('endModal');
  modal.classList.toggle('victory', win); modal.classList.toggle('defeat', !win);
  $('endKicker').textContent = `${t(lang, 'hud.level')} ${lvl}${lvl >= 8 ? ' · ' + t(lang, 'tag.endless') : ''}`;
  $('endTitle').textContent = t(lang, win ? 'end.victory' : 'end.defeat');
  let text = t(lang, win ? 'end.victoryText' : 'end.defeatText');
  if (win && newly) text += ' ' + t(lang, 'end.unlocked', { n: newly });
  if (win && newBest) text += ' ' + t(lang, 'end.best');
  if (win && lvl >= 7) text += ' ' + t(lang, 'end.endlessNote');
  $('endText').textContent = text;
  $('endMedal').innerHTML = `<svg><use href="#i-${win ? 'check' : 'skull'}"/></svg>`;
  const st = g.teams.player.stats;
  const items = [
    [fmtTime(state.time), t(lang, 'end.time')],
    [String(st.kills), t(lang, 'end.kills')],
    [String(st.unitsLost), t(lang, 'end.lost')],
    [fmtInt(st.metalMined), t(lang, 'end.mined')],
    [String(st.unitsBuilt), t(lang, 'end.built')],
    [fmtInt(st.scrap), t(lang, 'end.scrap')],
  ];
  $('endStats').innerHTML = items.map(([v, k]) => `<div class="end-stat"><b>${escapeHtml(v)}</b><span>${escapeHtml(k)}</span></div>`).join('');
  const nextBtn = $('endNext');
  nextBtn.hidden = !win;
  nextBtn.innerHTML = `<svg><use href="#i-play"/></svg><span>${escapeHtml(t(lang, 'end.next'))}</span>`;
  $('endRetry').innerHTML = `<span>${escapeHtml(t(lang, 'end.retry'))}</span>`;
  $('endMenu').innerHTML = `<span>${escapeHtml(t(lang, 'end.menu'))}</span>`;
}

// ------------------------------------------------------------------ events
function toggleFog() {
  app.settings.fog = !app.settings.fog; saveStore(); applyFogSetting(); sfx('click');
}
function bindEvents() {
  $('startLang').addEventListener('click', (e) => { const b = e.target.closest('button[data-lang]'); if (b) { setLanguage(b.dataset.lang); sfx('click'); } });
  $('pauseLang').addEventListener('click', (e) => { const b = e.target.closest('button[data-lang]'); if (b) { setLanguage(b.dataset.lang); sfx('click'); } });
  $('btnPlay').addEventListener('click', () => { sfx('confirm'); startLevel(app.progress.unlocked); });
  $('btnLevels').addEventListener('click', overlayLevels);
  $('btnHow').addEventListener('click', overlayHow);
  $('levelsClose').addEventListener('click', closeOverlay);
  $('levelsBack').addEventListener('click', closeOverlay);
  $('howClose').addEventListener('click', closeOverlay);
  $('howOk').addEventListener('click', closeOverlay);
  $('screenLevels').addEventListener('click', (e) => { if (e.target === $('screenLevels')) closeOverlay(); });
  $('screenHow').addEventListener('click', (e) => { if (e.target === $('screenHow')) closeOverlay(); });
  $('levelGrid').addEventListener('click', clickLevelCard);
  $('pauseBtn').addEventListener('click', openPause);
  $('menuBtn').addEventListener('click', openPause);
  $('pauseClose').addEventListener('click', closePause);
  $('pauseResume').addEventListener('click', closePause);
  $('screenPause').addEventListener('click', (e) => { if (e.target === $('screenPause')) closePause(); });
  $('pauseRestart').addEventListener('click', () => { const n = app.game ? app.game.levelNumber : 1; sfx('confirm'); startLevel(n); });
  $('pauseMenu').addEventListener('click', () => { sfx('click'); goMenu(); });
  $('pauseReset').addEventListener('click', () => {
    app.progress.unlocked = 1; app.progress.best = {}; saveStore(); renderStartLabels();
    $('pauseSub').textContent = t(app.lang, 'pause.resetDone'); sfx('click');
    if (app.overlay === 'levels') renderLevelCards();
  });
  $('optSound').addEventListener('change', (e) => { app.settings.sound = e.target.checked; saveStore(); updateSoundButton(); if (e.target.checked) sfx('click'); });
  $('optTts').addEventListener('change', (e) => { app.settings.tts = e.target.checked; saveStore(); if (!e.target.checked && window.speechSynthesis) window.speechSynthesis.cancel(); });
  $('optFog').addEventListener('change', (e) => { app.settings.fog = e.target.checked; saveStore(); applyFogSetting(); sfx('click'); });
  $('endNext').addEventListener('click', () => { sfx('confirm'); startLevel((app.game ? app.game.levelNumber : 1) + 1); });
  $('endRetry').addEventListener('click', () => { sfx('confirm'); startLevel(app.game ? app.game.levelNumber : 1); });
  $('endMenu').addEventListener('click', () => { sfx('click'); goMenu(); });
  $('soundBtn').addEventListener('click', () => { app.settings.sound = !app.settings.sound; saveStore(); updateSoundButton(); if (app.settings.sound) sfx('click'); });
  $('speedBtn').addEventListener('click', () => { app.speed = app.speed >= 3 ? 1 : app.speed + 1; $('speedLabel').textContent = app.speed + '×'; sfx('click'); });
  $('fogBtn').addEventListener('click', toggleFog);
  $('baseToggle').addEventListener('click', () => { const p = $('basePanel'); const col = p.classList.toggle('collapsed'); $('baseToggle').setAttribute('aria-expanded', String(!col)); sfx('click'); });
  $('hireBtn').addEventListener('click', () => {
    if (!app.game || app.screen !== 'playing') return;
    const res = app.game.queueGatherer('player');
    if (res.ok) { recordAction({ action: { type: 'hire_gatherer', via: 'panel' } }, 'panel'); showToast(t(app.lang, 'toast.gathererHired'), 'info'); sfx('confirm'); }
    else { showToast(localizeError(app.lang, res.error, res), 'warn'); sfx('error'); }
    updateUI(true);
  });
  $('reserveMinus').addEventListener('click', () => { if (!app.game) return; app.game.setCrystalReserve('player', app.game.teams.player.crystalReserve - 5); sfx('click'); updateUI(true); });
  $('reservePlus').addEventListener('click', () => { if (!app.game) return; app.game.setCrystalReserve('player', app.game.teams.player.crystalReserve + 5); sfx('click'); updateUI(true); });
  $('buildGrid').addEventListener('click', (e) => { const b = e.target.closest('button[data-build]'); if (b && !b.disabled) orderBuildFromButton(b.dataset.build); });
  $('constructionList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cancel]'); if (!b || !app.game) return;
    const res = app.game.cancelConstruction(b.dataset.cancel, 'player');
    if (res.ok) { recordAction({ action: { type: 'cancel_construction', via: 'panel' } }, 'panel'); showToast(t(app.lang, 'toast.buildCancelled'), 'info'); sfx('click'); app.buildSig = ''; }
    else { showToast(localizeError(app.lang, res.error, res), 'warn'); sfx('error'); }
    updateUI(true);
  });
  $('confirmBtn').addEventListener('click', acceptPending);
  $('cancelPendingBtn').addEventListener('click', cancelPending);
  $('refineBtn').addEventListener('click', refinePending);
  $('batchChips').addEventListener('click', (e) => { const b = e.target.closest('button[data-count]'); if (!b) return; sfx('click'); changeBatchCount(Number(b.dataset.count)); });
  $('quickChips').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-quick]'); if (!b || app.screen !== 'playing') return;
    sfx('click'); submitCommand(b.textContent, 'quick');
  });
  $('commandForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('commandInput'); const val = input.value;
    if (app.screen !== 'playing') return;
    if (!val.trim()) { sfx('error'); return; }
    input.value = '';
    submitCommand(val, 'text');
  });
  $('micBtn').addEventListener('click', () => {
    if (app.screen !== 'playing') return;
    sfx('click');
    if (app.listening) { cancelVoiceDemo(); }
    else if (!$('voicePopover').hidden) closeVoicePopover();
    else openVoicePopover();
  });
  $('voicePhrases').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-voice]'); if (!b) return;
    const idx = Number(b.dataset.voice); const key = voicePhrases[idx] ? voicePhrases[idx].key : 'voice.phrase1';
    const phrase = t(app.lang, key);
    $('voicePopover').hidden = true; sfx('click');
    speakRecognized(phrase, 620 + idx * 90);
  });
  $('voiceDemoBtn').addEventListener('click', () => { sfx('click'); playDemoVoice(); });
  $('voiceLiveBtn').addEventListener('click', () => { sfx('click'); startLiveRecognition(); });
  $('voiceClose').addEventListener('click', () => { closeVoicePopover(); sfx('click'); });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('voicePopover').hidden) { closeVoicePopover(); return; }
      if (app.overlay) { closeOverlay(); return; }
      if (app.screen === 'pause') { closePause(); return; }
      return;
    }
    const tag = (e.target && e.target.tagName ? e.target.tagName : '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.code === 'Space') {
      if (tag === 'button') return;
      if (app.screen === 'playing') { e.preventDefault(); openPause(); }
      else if (app.screen === 'pause') { e.preventDefault(); closePause(); }
      else if (e.key === ' ' && app.overlay) { e.preventDefault(); closeOverlay(); }
      return;
    }
    if ((e.key === 'f' || e.key === 'F' || e.key === 'а' || e.key === 'А') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (app.started && (app.screen === 'playing' || app.screen === 'pause')) { toggleFog(); }
      return;
    }
    if (app.screen === 'playing' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (['1', '2', '3', '5'].includes(e.key)) changeBatchCount(Number(e.key));
    }
  });
  document.addEventListener('visibilitychange', () => { /* keep running; real-time match */ });
}

// -------------------------------------------------------------------- loop
function frame(now) {
  const perf = window.__perfOn ? { t0: performance.now() } : null;
  const dt = clamp((now - app.lastFrame) / 1000, 0.001, 0.05);
  app.lastFrame = now;
  if (app.screen === 'playing' && app.game && !app.game.over) {
    for (let i = 0; i < app.speed && !app.game.over; i++) app.game.tick(dt);
    if (app.game.over) onGameOver();
  }
  if (perf) perf.tick = performance.now();
  if (app.screen === 'start') {
    if (!app.attract || app.attract.over) {
      app.attract = new Game(1); app.attract.fogDisabled = true; renderer.setGame(app.attract);
    }
    app.attract.tick(dt * 0.6);
  }
  const viewGame = app.screen === 'start' ? app.attract : app.game;
  if (viewGame) {
    if (renderer.game !== viewGame) renderer.setGame(viewGame);
    const rdt = (app.screen === 'pause' || app.screen === 'end') ? 0 : (app.screen === 'start' ? dt * 0.6 : dt);
    renderer.render(viewGame, rdt);
    if (perf) perf.render = performance.now();
    if (app.started) renderer.drawMinimap(viewGame);
  }
  if (perf) perf.minimap = performance.now();
  if (app.started && viewGame) drawAvatarCanvas($('avatarCanvas'), now / 1000, app.listening);
  if (perf) perf.avatar = performance.now();
  if (app.started && app.screen === 'playing') {
    processEngineToasts();
    app.uiAcc += dt;
    if (app.uiAcc >= 0.085) { app.uiAcc = 0; updateUI(); }
  }
  if (perf) {
    perf.update = performance.now();
    const out = window.__framePerf || (window.__framePerf = { n: 0, tick: 0, render: 0, minimap: 0, avatar: 0, update: 0, total: 0, maxUpdate: 0, maxRender: 0 });
    out.n++; out.tick += perf.tick - perf.t0; out.render += perf.render - perf.tick; out.minimap += perf.minimap - perf.render; out.avatar += perf.avatar - perf.minimap; out.update += perf.update - perf.avatar; out.total += perf.update - perf.t0;
    out.maxUpdate = Math.max(out.maxUpdate, perf.update - perf.avatar); out.maxRender = Math.max(out.maxRender, perf.render - perf.tick);
  }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- debug API
function debugSimulate(seconds) {
  if (!app.game) return;
  const steps = Math.min(6000, Math.round((Number(seconds) || 0) * 30));
  for (let i = 0; i < steps && !app.game.over; i++) app.game.tick(1 / 30);
  processEngineToasts();
  if (app.game.over && !app.endedShown) onGameOver();
  updateUI(true);
  return { time: app.game.time, over: app.game.over, winner: app.game.winner };
}

function installDebug() {
  window.__ironFront = {
    get app() { return app; },
    get game() { return app.game; },
    get renderer() { return renderer; },
    startLevel: (n, opts) => startLevel(n, opts),
    menu: goMenu,
    submit: (text, source = 'text') => submitCommand(text, source),
    confirm: acceptPending,
    cancel: cancelPending,
    refine: refinePending,
    setBatch: changeBatchCount,
    pause: openPause,
    resume: closePause,
    simulate: debugSimulate,
    setSpeed: (n) => { app.speed = clamp(Math.round(Number(n) || 1), 1, 3); $('speedLabel').textContent = app.speed + '×'; },
    unlockAll: () => { app.progress.unlocked = Math.max(app.progress.unlocked, 8); saveStore(); renderStartLabels(); if (app.overlay === 'levels') renderLevelCards(); },
    resetProgress: () => { app.progress.unlocked = 1; app.progress.best = {}; saveStore(); renderStartLabels(); },
    giveResources: (metal = 0, comp = 0, crystal = 0) => { const r = app.game.teams.player.resources; r.metal += metal; r.comp += comp; r.crystal += crystal; updateUI(true); },
    damageHq: (team, amount) => { const hq = app.game.hq(team); if (hq) { hq.hp = Math.max(1, hq.hp - amount); updateUI(true); } return hq ? hq.hp : null; },
    destroyHq: (team) => { const hq = app.game.hq(team); if (hq) { hq.hp = 0; hq.dead = true; app.game._killEntity(hq, { team: team === 'enemy' ? 'player' : 'enemy' }); app.game._checkEnd(); if (app.game.over) onGameOver(); updateUI(true); } },
    getState: () => {
      const g = app.game, p = g ? g.teams.player : null;
      return {
        screen: app.screen, overlay: app.overlay, started: app.started, level: g ? g.levelNumber : null, time: g ? g.time : 0,
        over: g ? g.over : false, winner: g ? g.winner : null,
        resources: p ? { metal: p.resources.metal, comp: p.resources.comp, crystal: p.resources.crystal } : null,
        power: p ? { ...p.power } : null, design: p ? { ...p.design } : null,
        queue: p ? p.queue.length : 0, units: g ? g.units.filter((u) => u.team === 'player' && !u.dead).length : 0,
        combat: g ? g.units.filter((u) => u.team === 'player' && u.role === 'combat' && !u.dead).map((u) => ({ config: { ...u.config }, hp: u.hp })) : [],
        buildings: g ? g.buildings.filter((b) => b.team === 'player').map((b) => ({ type: b.type, built: b.built, progress: b.buildProgress, hp: b.hp })) : [],
        enemyBuildings: g ? g.buildings.filter((b) => b.team === 'enemy').map((b) => ({ type: b.type, hp: b.hp })) : [],
        pending: app.pending ? {
          config: { ...app.pending.preview.config }, count: app.pending.preview.count, preview: app.pending.preview, reply: app.pending.reply,
          costCap: app.pending.info.costCap, speedMin: app.pending.info.speedMin, raw: app.pending.raw,
        } : null,
        progress: { unlocked: app.progress.unlocked, best: { ...app.progress.best } },
        ai: app.ai, transcript: app.transcript, batchCount: app.batchCount, actionLog: app.actionLog,
        stance: p ? p.stance : null, focus: p ? p.focus : null, fogDisabled: g ? g.fogDisabled : null,
      };
    },
  };
}

// --------------------------------------------------------------------- init
function init() {
  initRenderer();
  bindEvents();
  app.lang = LANGS.some((l) => l.id === app.lang) ? app.lang : 'ru';
  applyI18n();
  drawAvatarCanvas($('avatarCanvas'), 0, false);
  drawHeroCanvas($('heroCanvas'), 0);
  showStartScreen();
  installDebug();
  app.lastFrame = performance.now();
  const auto = params.get('autostart') === '1' || params.get('play') === '1';
  if (auto) startLevel(Number(params.get('level')) || app.progress.unlocked, { speed: Number(params.get('speed')) || 1 });
  if (params.get('screen') === 'levels') { app.overlay = 'levels'; renderLevelCards(); syncScreens(); }
  if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
    document.fonts.ready.then(() => {
      app.previewSig = ''; app.previewDirty = true;
      if (app.started) updateUI(true); else drawHeroCanvas($('heroCanvas'), performance.now() / 1000);
      drawAvatarCanvas($('avatarCanvas'), 0, false);
    }).catch(() => {});
  }
  requestAnimationFrame(frame);
}

init();
