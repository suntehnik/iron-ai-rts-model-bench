// Entry point: settings, game loop, input, speech, agent wiring.
import { createGame, TICK_RATE } from './world.js';
import { step } from './sim.js';
import { Renderer, TW, TH } from './render.js';
import { UI } from './ui.js';
import { t } from './i18n.js';
import { loadProgress, saveProgress, getLevel } from './campaign.js';
import { applyActions, confirmProposal } from './actions.js';
import { runAgent, routeInstruction, LocalInterpreter, HttpProvider, AIBudget } from './agents.js';
import { WEAPONS, ARMORS, CHASSIS, DRIVES } from './catalog.js';

const SETTINGS_KEY = 'steel-minds-settings-v1';
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const state = {
  st: null, renderer: null, ui: null, budget: null, provider: null, providerName: '',
  progress: loadProgress(), settings: store.get(SETTINGS_KEY, { mode: 'campaign', levelIndex: 1, lang: 'ru', llmUrl: '', llmModel: 'qwen', limit: 20, balance: 100 }),
  speed: 1, paused: false, last: 0, acc: 0, selectedId: null, drag: null, keys: new Set(),
  recognition: null, listening: false, tts: true, lastUI: 0, lastReview: 0, lastEventCount: 0, speechStart: 0, running: false,
};

const canvas = document.getElementById('world');
state.renderer = new Renderer(canvas);
state.renderer.resize();
window.addEventListener('resize', () => state.renderer.resize());

// ---------------------------------------------------------------------------
// UI callbacks
// ---------------------------------------------------------------------------
const ui = new UI({
  lang: state.settings.lang,
  on: {
    start: (s) => startGame(s),
    instruction: (text, source) => handleInstruction(text, source),
    confirm: () => { const r = applyActions(state.st, 0, [{ type: 'build_design', count: 5 }], {}); state.ui.bubble('', r); if (r[0].ok) state.ui.toast(`${t('batch', state.settings.lang)}: ${r[0].queued}`); },
    copy: () => { const u = state.st.units.find((x) => x.id === state.selectedId && !x.dead); if (u && u.design) { const r = applyActions(state.st, 0, [{ type: 'design', changes: { ...u.design } }], {}); state.ui.bubble('', r); state.ui.showTab('model'); } },
    tactics: (patch) => { const r = applyActions(state.st, 0, [{ type: 'tactics', ...patch }], {}); if (!r[0].ok) state.ui.toast(t('errors.' + r[0].error, state.settings.lang)); },
    quickTactics: (k) => applyActions(state.st, 0, [{ type: k === 'retreat' ? 'retreat_now' : k === 'hold' ? 'hold' : 'attack_now' }], {}),
    build: (type, site) => { const r = applyActions(state.st, 0, [{ type: 'build', building: type, site }], {}); if (!r[0].ok) state.ui.toast(t('errors.' + r[0].error, state.settings.lang)); else state.ui.showTab('production'); },
    worker: () => { const r = applyActions(state.st, 0, [{ type: 'build_worker' }], {}); if (!r[0].ok) state.ui.toast(t('errors.' + r[0].error, state.settings.lang)); },
    componentTarget: (v) => applyActions(state.st, 0, [{ type: 'set_component_target', value: v }], {}),
    crystalReserve: (v) => applyActions(state.st, 0, [{ type: 'set_crystal_reserve', value: v }], {}),
    clearQueue: () => { for (const b of state.st.buildings.filter((x) => x.side === 0 && x.type === 'factory')) applyActions(state.st, 0, [{ type: 'cancel_queue', id: b.id }], {}); },
    cancelSite: (id) => applyActions(state.st, 0, [{ type: 'cancel_building', id }], {}),
    pause: () => { state.paused = !state.paused; document.getElementById('btn-pause').textContent = state.paused ? '▶' : '❚❚'; },
    speed: () => { state.speed = state.speed === 1 ? 2 : state.speed === 2 ? 4 : 1; document.getElementById('btn-speed').textContent = '×' + state.speed; },
    menu: () => { state.running = false; stopListening(); state.ui.showStart(state.progress, state.settings); for (const id of ['topbar', 'left', 'right']) document.getElementById(id).classList.add('hidden'); },
    next: () => { state.settings.levelIndex = Math.min(12, state.settings.levelIndex + 1); state.settings.mode = 'campaign'; startGame({ ...state.settings }); },
    replay: () => startGame({ ...state.settings }),
    language: (lang) => { state.settings.lang = lang; store.set(SETTINGS_KEY, state.settings); state.ui.setLanguage(lang); state.ui.buildStartScreen(state.progress, state.settings); },
    minimap: (e) => { const r = e.target.getBoundingClientRect(); const x = ((e.clientX - r.left) / r.width) * state.st.map.w, y = ((e.clientY - r.top) / r.height) * state.st.map.h; state.renderer.camera.x = x; state.renderer.camera.y = y; },
    mic: () => toggleListening(),
  },
});
state.ui = ui;
ui.buildStartScreen(state.progress, state.settings);
document.getElementById('s-language').value = state.settings.lang;
function fillHelp() {
  const L = state.settings.lang;
  const parts = `${Object.values(CHASSIS).map((p) => p.name[L]).join(' · ')} | ${Object.values(DRIVES).map((p) => p.name[L]).join(' · ')} | ${Object.values(ARMORS).map((p) => p.name[L]).join(' · ')} | ${Object.values(WEAPONS).map((p) => p.name[L]).join(' · ')}`;
  document.getElementById('h-body').innerHTML = `<p>${escape(t('howto', L))}</p><p>${escape(t('howto_examples', L))}</p><p>${escape(t('camera_hint', L))}</p><p><b>${escape(t('chassis', L))}, ${escape(t('drive', L))}, ${escape(t('armor', L))}, ${escape(t('weapon', L))}:</b> ${escape(parts)}</p>`;
}
const escape = (x) => String(x).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
fillHelp();

async function startGame(s) {
  state.settings = { ...state.settings, ...s };
  store.set(SETTINGS_KEY, state.settings);
  ui.setLanguage(state.settings.lang);
  const st = createGame({ levelIndex: s.levelIndex, seed: (Date.now() % 100000) + 1, mode: s.mode, playerRuleAI: s.mode === 'spectate' });
  state.st = st;
  state.budget = new AIBudget({ balance: s.balance, matchLimit: s.limit });
  if (s.llmUrl) { state.provider = new HttpProvider(s.llmUrl, { model: s.llmModel }); state.providerName = t('provider_http', s.lang) + ' · ' + s.llmModel; }
  else { state.provider = new LocalInterpreter(); state.providerName = t('provider_local', s.lang); }
  state.speed = 1; state.paused = false; state.acc = 0; state.selectedId = null; state.lastReview = 0; state.lastEventCount = 0;
  document.getElementById('btn-speed').textContent = '×1'; document.getElementById('btn-pause').textContent = '❚❚';
  const hq = st.buildings.find((b) => b.side === 0 && b.type === 'hq');
  state.renderer.camera.x = hq ? hq.cx + 6 : 20; state.renderer.camera.y = hq ? hq.cy : 30; state.renderer.camera.zoom = 1;
  ui.showGame();
  ui.showTab('model');
  // Opening proposal: the current model, ready to be confirmed as the first batch.
  applyActions(st, 0, [{ type: 'design', changes: {} }], {});
  ui.bubble(s.mode === 'spectate' ? t('spectate_hint', s.lang) : '', []);
  ui.toast(s.mode === 'stand' ? t('stand_hint', s.lang) : `${t('level', s.lang)} ${s.levelIndex}: ${st.level.name[s.lang]}`);
  state.running = true; state.last = performance.now();
  requestAnimationFrame(frame);
}

function frame(now) {
  if (!state.running) return;
  const dtReal = Math.min(0.1, (now - state.last) / 1000);
  state.last = now;
  const st = state.st;
  if (!state.paused && !st.result) {
    state.acc += dtReal * state.speed;
    const stepDt = 1 / TICK_RATE;
    let n = 0;
    while (state.acc >= stepDt && n < 12) { step(st, stepDt); state.acc -= stepDt; n++; }
    if (n === 12) state.acc = 0;
  }
  const view = { side: 0, fog: st.mode !== 'spectate', selectedId: state.selectedId, showAll: st.mode === 'spectate' };
  handleKeys(dtReal);
  state.renderer.draw(st, view);
  if (now - state.lastUI > 120) {
    state.lastUI = now;
    state.renderer.drawMinimap(document.getElementById('minimap'), st, view);
    ui.update(st, view, state.budget, state.providerName);
    if (st.result) finish(st);
    reviewEvents(st);
  }
  requestAnimationFrame(frame);
}

function finish(st) {
  state.running = false;
  stopListening();
  const won = st.winner === 0;
  if (st.mode === 'campaign') {
    if (won) { state.progress.unlocked = Math.max(state.progress.unlocked, st.levelIndex + 1); state.progress.wins[st.levelIndex] = (state.progress.wins[st.levelIndex] || 0) + 1; }
    saveProgress(state.progress);
  }
  ui.showResult(st, state.progress, st.mode === 'campaign' && won);
}

// ---------------------------------------------------------------------------
// Input: camera, selection
// ---------------------------------------------------------------------------
canvas.addEventListener('pointerdown', (e) => { state.drag = { x: e.clientX, y: e.clientY, moved: false, cam: { x: state.renderer.camera.x, y: state.renderer.camera.y } }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  const d = state.drag; if (!d) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y;
  if (Math.abs(dx) + Math.abs(dy) > 4) {
    d.moved = true; canvas.classList.add('dragging');
    const cam = state.renderer.camera, k = 1 / cam.zoom;
    // Screen offset -> world offset (inverse of the isometric projection).
    const ox = dx * k, oy = dy * k;
    cam.x = d.cam.x - (ox / TW + oy / TH);
    cam.y = d.cam.y - (oy / TH - ox / TW);
  }
});
canvas.addEventListener('pointerup', (e) => {
  const d = state.drag; state.drag = null; canvas.classList.remove('dragging');
  if (!d || d.moved || !state.st) return;
  const w = state.renderer.camera.toWorld(e.clientX, e.clientY);
  let best = null, bd = 1.4;
  for (const u of state.st.units) {
    if (u.dead) continue;
    if (state.st.mode !== 'spectate' && u.side !== 0 && !u.visibleTo[0]) continue;
    const dd = Math.hypot(u.x - w.x, u.y - w.y);
    if (dd < bd) { bd = dd; best = u; }
  }
  state.selectedId = best ? best.id : null;
  if (best && best.kind === 'bot') ui.showTab('model');
});
canvas.addEventListener('wheel', (e) => { e.preventDefault(); const cam = state.renderer.camera; cam.zoom = Math.max(0.5, Math.min(1.8, cam.zoom * (e.deltaY < 0 ? 1.1 : 0.9))); }, { passive: false });
function handleKeys(dt) {
  const cam = state.renderer.camera, k = 420 * dt / cam.zoom, ks = state.keys;
  if (ks.has('w') || ks.has('arrowup')) { cam.x -= k * 0.7; cam.y -= k * 0.7; }
  if (ks.has('s') || ks.has('arrowdown')) { cam.x += k * 0.7; cam.y += k * 0.7; }
  if (ks.has('a') || ks.has('arrowleft')) { cam.x -= k * 0.7; cam.y += k * 0.7; }
  if (ks.has('d') || ks.has('arrowright')) { cam.x += k * 0.7; cam.y -= k * 0.7; }
  if (state.st) { cam.x = Math.max(0, Math.min(state.st.map.w, cam.x)); cam.y = Math.max(0, Math.min(state.st.map.h, cam.y)); }
}
window.addEventListener('keydown', (e) => { if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return; state.keys.add(e.key.toLowerCase()); if (e.key === ' ') { e.preventDefault(); state.paused = !state.paused; } });
window.addEventListener('keyup', (e) => state.keys.delete(e.key.toLowerCase()));

// ---------------------------------------------------------------------------
// Speech (Web Speech API when available; typed text always works)
// ---------------------------------------------------------------------------
const SPEECH_LANG = { ru: 'ru-RU', en: 'en-US', it: 'it-IT' };
function toggleListening() {
  if (state.listening) { stopListening(); return; }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { ui.toast(t('mic_unavailable', state.settings.lang)); document.getElementById('inp-text').focus(); return; }
  const rec = new SR();
  rec.lang = SPEECH_LANG[state.settings.lang] || 'en-US';
  rec.interimResults = false; rec.maxAlternatives = 1;
  rec.onresult = (ev) => {
    const text = ev.results[0][0].transcript;
    const seconds = (performance.now() - state.speechStart) / 1000;
    if (state.budget) state.budget.record({ service: 'asr', seconds, latencyMs: 0 });
    handleInstruction(text, 'voice');
  };
  rec.onerror = () => { ui.toast(t('mic_unavailable', state.settings.lang)); stopListening(); };
  rec.onend = () => { state.listening = false; ui.setListening(false); };
  try { rec.start(); state.recognition = rec; state.listening = true; state.speechStart = performance.now(); ui.setListening(true); } catch { ui.toast(t('mic_unavailable', state.settings.lang)); }
}
function stopListening() { if (state.recognition) { try { state.recognition.stop(); } catch { /* ignore */ } } state.recognition = null; state.listening = false; ui.setListening(false); }
function speak(text) {
  if (!state.tts || !text || typeof speechSynthesis === 'undefined') return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = SPEECH_LANG[state.settings.lang] || 'en-US';
  u.onend = () => { if (state.budget) state.budget.record({ service: 'tts', seconds: u.duration || text.length / 14, latencyMs: 0 }); };
  speechSynthesis.speak(u);
}

// ---------------------------------------------------------------------------
// Agent instructions
// ---------------------------------------------------------------------------
async function handleInstruction(text, source) {
  const st = state.st; if (!st || st.result) return;
  const lang = state.settings.lang;
  const route = routeInstruction(text);
  const roles = route === 'both' ? ['production', 'tactics'] : [route];
  ui.bubble(t('recognized', lang) + ': ' + text, []);
  const all = [];
  for (const role of roles) {
    const res = await runAgent(st, 0, role, state.provider, state.budget, text, { lang });
    if (res.error) { ui.toast(t('errors.' + res.error, lang)); if (res.error === 'BUDGET_EXHAUSTED') break; continue; }
    if (res.results.length) all.push(...res.results);
    if (res.say) speak(res.say);
    if (res.results.some((r) => r.type === 'design' && r.ok)) ui.showTab('model');
    if (res.results.some((r) => r.type === 'tactics' && r.ok)) ui.showTab('tactics');
  }
  const said = all.find((r) => r.ok && r.type === 'design');
  ui.bubble(said && said.proposal ? '' : '', all);
  if (all.some((r) => r.type === 'design' && r.ok)) ui.toast(t('proposal', lang) + ' → ' + t('confirm_batch', lang));
}

/** Event-driven review by the commander (only for network LLM providers; rate limited). */
async function reviewEvents(st) {
  if (!(state.provider instanceof HttpProvider) || !state.budget || !state.budget.canCall()) return;
  if (st.time - state.lastReview < 10) return;
  const evs = st.events.filter((e) => e.side === 0).slice(-3);
  if (st.events.length === state.lastEventCount || !evs.length) return;
  state.lastReview = st.time; state.lastEventCount = st.events.length;
  const summary = evs.map((e) => `${e.type}@${Math.round(e.t)}s`).join(', ');
  const res = await runAgent(st, 0, 'tactics', state.provider, state.budget, `Event review: ${summary}. Adjust the plan if needed.`, { lang: state.settings.lang });
  if (res.say) ui.toast(res.say);
}
