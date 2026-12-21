import { World, DT, BUILDINGS, POP_CAP } from '../sim/world';
import { RuleAI } from '../sim/ai';
import { computeStats, validateDesign, statBars, DEFAULT_DESIGN, type Design, type Stats } from '../sim/catalog';
import { clampTactics, type AgentResponse, type GameAction } from '../sim/actions';
import { getLevel, LEVELS } from '../sim/levels';
import { MockLLM } from '../llm/mock';
import { Renderer, drawMinimap, isoX, isoY } from './render';
import { Voice } from './voice';
import { tr, partName, armorName, LANGS, type Lang } from './i18n';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

interface Pending { response: AgentResponse; design: Design | null }

const G = {
  world: null as World | null,
  llm: new MockLLM(100, 60),
  renderer: null as Renderer | null,
  lang: (localStorage.getItem('robofront.lang') as Lang) || 'ru',
  level: 0,
  spectate: false,
  running: false,
  paused: false,
  speed: 1,
  pending: null as Pending | null,
  manualDesign: { ...DEFAULT_DESIGN } as Design,
  voiceStart: 0,
  ended: false,
  batch: 4,
};

let voice: Voice;
const canvas = $<HTMLCanvasElement>('game');
G.renderer = new Renderer(canvas);

// ---------- i18n ----------
function applyLang() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    el.textContent = tr(G.lang, (el as HTMLElement).dataset.i18n!);
  });
  document.querySelectorAll('[data-i18n-ph]').forEach(el => {
    (el as HTMLInputElement).placeholder = tr(G.lang, (el as HTMLElement).dataset.i18nPh!);
  });
  document.documentElement.lang = G.lang;
  voice?.setLang(G.lang);
  buildLevelGrid();
  if (G.running) { refreshProdPanel(); refreshDesignSelects(); }
}

// ---------- start screen ----------
function unlocked(): number {
  return Number(localStorage.getItem('robofront.progress') ?? 1);
}
function buildLevelGrid() {
  const grid = $('levelGrid');
  grid.innerHTML = '';
  const max = unlocked();
  const items = [...LEVELS.map(l => l.id), Math.max(8, max)];
  for (const id of items) {
    const lvl = getLevel(id);
    const btn = document.createElement('button');
    btn.className = 'levelBtn' + (id === G.level ? ' sel' : '') + (id > max ? ' locked' : '');
    btn.disabled = id > max;
    const name = id >= 8 ? `${tr(G.lang, 'levelN')} ${id - 7}` : tr(G.lang, lvl.nameKey);
    btn.innerHTML = `<span class="lvNum">${id === 0 ? '◆' : id}</span><span>${name}</span>` + (id > max ? `<span class="lock">🔒</span>` : '');
    btn.onclick = () => { G.level = id; buildLevelGrid(); };
    grid.appendChild(btn);
  }
}

function startGame() {
  G.world = new World(G.level, undefined, G.spectate);
  G.world.sides[1].ai = new RuleAI(G.world.level.doctrine);
  if (G.spectate) G.world.sides[0].ai = new RuleAI('none');
  G.llm = new MockLLM(100, Number(($('aiLimitStart') as HTMLSelectElement).value));
  ($('aiLimit') as HTMLSelectElement).value = ($('aiLimitStart') as HTMLSelectElement).value;
  G.running = true; G.ended = false; G.paused = false; G.pending = null;
  G.manualDesign = { ...G.world.sides[0].design };
  G.renderer!.spectate = G.spectate;
  G.renderer!.particles = [];
  const hq = G.world.hq(G.spectate ? 0 : 0)!;
  G.renderer!.centerOn(G.spectate ? 50 : hq.x + 8, G.spectate ? 30 : hq.y);
  G.renderer!.camera.zoom = 0.95;
  $('startScreen').classList.add('hidden');
  $('hud').classList.remove('hidden');
  $('agentPanel').classList.toggle('hidden', G.spectate);
  $('prodPanel').classList.toggle('hidden', G.spectate);
  $('spectatorBanner').classList.toggle('hidden', !G.spectate);
  $('levelName').textContent = G.level >= 8 ? `${tr(G.lang, 'levelN')} ${G.level - 7}` : tr(G.lang, getLevel(G.level).nameKey);
  $('fogHint').classList.toggle('hidden', !G.world.fogEnabled || G.spectate);
  refreshProdPanel(); refreshDesignSelects(); updateHUD(true);
}

function backToMenu() {
  G.running = false;
  $('hud').classList.add('hidden');
  $('endOverlay').classList.add('hidden');
  $('startScreen').classList.remove('hidden');
  buildLevelGrid();
}

// ---------- agent interaction ----------
function detectRole(text: string): 'production' | 'tactics' {
  return /наступ|атак|оборон|отступ|рейд|охран|дистанц|attack|defend|retreat|harass|guard|distance|attacca|difendi|ritira|incurs/i.test(text) ? 'tactics' : 'production';
}

async function sendInstruction(text: string) {
  if (!G.world || G.spectate || !text.trim()) return;
  const replyEl = $('agentReply');
  replyEl.textContent = tr(G.lang, 'thinking');
  $('transcript').textContent = text;
  const role = detectRole(text);
  const res = await G.llm.request({ role, instruction: text, context: G.world.agentContext(0), lang: G.lang });
  replyEl.textContent = res.reply;
  speak(res.reply);
  const designAction = res.actions.find(a => a.type === 'design.set') as Extract<GameAction, { type: 'design.set' }> | undefined;
  if (designAction) {
    G.pending = { response: res, design: designAction.design };
    showConfirm(designAction.design);
  } else if (res.actions.length) {
    applyActions(res.actions);
  }
  updateHUD(true);
}

function applyActions(actions: GameAction[]) {
  if (!G.world) return;
  for (const a of actions) {
    const r = G.world.applyAction(0, a);
    if (!r.ok) {
      const keyMap: Record<string, string> = {
        'no-factory': 'noFactory', 'no-resources': 'noResources', 'no-site': 'noSite',
        'too-many-sites': 'tooManySites', 'building-locked': 'buildingLocked', 'chassis-locked': 'chassisLocked',
        'tier2-locked': 'tier2Locked', 'volume-exceeded': 'volumeExceeded', 'power-exceeded': 'powerExceeded',
        'chassis-too-light': 'chassisTooLight',
      };
      const msg = r.errors.map(e => tr(G.lang, keyMap[e] ?? e)).join('; ');
      $('agentReply').textContent = msg;
    }
  }
  refreshProdPanel();
}

function speak(text: string) {
  try {
    if (!('speechSynthesis' in window)) return;
    const voices = speechSynthesis.getVoices();
    if (!voices.length) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = G.lang === 'ru' ? 'ru-RU' : G.lang === 'it' ? 'it-IT' : 'en-US';
    u.rate = 1.05;
    speechSynthesis.speak(u);
    G.llm.charge('tts', 1, 0);
  } catch { /* TTS unavailable */ }
}

// ---------- confirmation modal ----------
function statRows(s: Stats): [string, string][] {
  return [
    [tr(G.lang, 'hp'), `${s.hp}`],
    [tr(G.lang, 'dps'), `${s.dps}`],
    [tr(G.lang, 'range'), `${s.range}`],
    [tr(G.lang, 'speed'), s.speed.toFixed(2)],
    [tr(G.lang, 'mass'), `${s.mass}`],
    [tr(G.lang, 'powerUse'), `${s.powerUse}/${s.powerSupply}`],
    [tr(G.lang, 'volume'), `${s.volumeUse}/${s.volumeCap}`],
    [tr(G.lang, 'cost'), `${s.cost.metal}⬡ ${s.cost.comp}⚙${s.cost.cry ? ` ${s.cost.cry}◆` : ''}`],
    [tr(G.lang, 'buildTime'), `${s.buildTime.toFixed(1)}s`],
  ];
}

function showConfirm(design: Design) {
  if (!G.world) return;
  const cur = computeStats(G.world.sides[0].design, G.world.level.crystals);
  const next = computeStats(design, G.world.level.crystals);
  const v = validateDesign(design, G.world.limits(0));
  const modal = $('confirmModal');
  modal.classList.remove('hidden');
  $('confirmBody').innerHTML = '';
  const table = document.createElement('table');
  const ra = statRows(cur), rb = statRows(next);
  table.innerHTML = `<tr><th></th><th>${tr(G.lang, 'current')}</th><th>${tr(G.lang, 'proposed')}</th></tr>` +
    ra.map((r, i) => {
      const changed = r[1] !== rb[i][1];
      return `<tr><td>${r[0]}</td><td>${r[1]}</td><td class="${changed ? 'changed' : ''}">${rb[i][1]}</td></tr>`;
    }).join('');
  $('confirmBody').appendChild(table);
  const warns = [...v.errors.map(e => '⛔ ' + tr(G.lang, ({ 'volume-exceeded': 'volumeExceeded', 'power-exceeded': 'powerExceeded', 'chassis-too-light': 'chassisTooLight', 'tier2-locked': 'tier2Locked', 'chassis-locked': 'chassisLocked' } as Record<string, string>)[e] ?? e)),
    ...v.warnings.filter(w => w !== 'no-change').map(w => '⚠ ' + tr(G.lang, ({ 'very-slow': 'verySlow', 'overheats-fast': 'overheatsFast', expensive: 'expensive' } as Record<string, string>)[w] ?? w))];
  $('confirmWarn').innerHTML = warns.join('<br>');
  $('confirmNote').textContent = tr(G.lang, 'nextBatch');
  $<HTMLButtonElement>('confirmOk').disabled = !v.ok;
  updateBars(next);
}

function confirmPending(ok: boolean) {
  $('confirmModal').classList.add('hidden');
  if (ok && G.pending) applyActions(G.pending.response.actions);
  G.pending = null;
  updateBars(null);
  refreshDesignSelects();
}

function updateBars(proposed: Stats | null) {
  if (!G.world) return;
  const cur = statBars(computeStats(G.world.sides[0].design, G.world.level.crystals));
  const next = proposed ? statBars(proposed) : null;
  for (const k of ['armor', 'power', 'speed'] as const) {
    $(`bar-${k}`).style.width = `${cur[k] * 100}%`;
    const p = $(`barP-${k}`);
    p.style.width = next ? `${next[k] * 100}%` : '0%';
    p.style.opacity = next ? '1' : '0';
  }
}

// ---------- manual designer ----------
const PART_OPTIONS: Record<keyof Design, string[]> = {
  chassis: ['light', 'medium', 'heavy'],
  armor: ['none', 'plates', 'reinforced', 'heavy', 'reactive'],
  weapon: ['blaster', 'cannon', 'plasma', 'railgun', 'howitzer'],
  engine: ['std', 'turbo'],
  module: ['none', 'radar', 'cooler'],
};

function refreshDesignSelects() {
  if (!G.world) return;
  const d = G.world.sides[0].design;
  for (const key of Object.keys(PART_OPTIONS) as (keyof Design)[]) {
    const sel = $<HTMLSelectElement>(`sel-${key}`);
    sel.innerHTML = '';
    for (const id of PART_OPTIONS[key]) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = key === 'armor' ? armorName(G.lang, id) : partName(G.lang, id);
      sel.appendChild(o);
    }
    sel.value = d[key];
  }
  G.manualDesign = { ...d };
}

function manualChanged() {
  for (const key of Object.keys(PART_OPTIONS) as (keyof Design)[]) {
    (G.manualDesign as any)[key] = $<HTMLSelectElement>(`sel-${key}`).value;
  }
  const s = computeStats(G.manualDesign, G.world?.level.crystals ?? false);
  updateBars(s);
}

// ---------- production panel ----------
function refreshProdPanel() {
  if (!G.world) return;
  const w = G.world, s = w.sides[0];
  const buildGrid = $('buildGrid');
  buildGrid.innerHTML = '';
  const site = ($('siteSelect') as HTMLSelectElement).value;
  for (const type of w.level.playerBuildings) {
    const def = BUILDINGS[type];
    const btn = document.createElement('button');
    btn.className = 'buildBtn';
    btn.innerHTML = `<b>${tr(G.lang, type === 'power' ? 'powerPlant' : type)}</b><span>${def.cost.metal}⬡ ${def.cost.comp}⚙${def.cost.cry ? ` ${def.cost.cry}◆` : ''}</span>`;
    btn.onclick = () => { applyActions([{ type: 'build.place', building: type, site }]); };
    buildGrid.appendChild(btn);
  }
  $('crystalRow').classList.toggle('hidden', !w.level.crystals);
  ($('cryReserve') as HTMLInputElement).value = String(s.crystalReserve);
  ($('batchSize') as HTMLSelectElement).value = String(G.batch);
}

function launchBatch() {
  applyActions([{ type: 'production.batch', size: G.batch }]);
}

// ---------- HUD ----------
let hudT = 0;
function updateHUD(force = false) {
  if (!G.world) return;
  const w = G.world, s = w.sides[0];
  const en = w.energy(0);
  $('resMetal').textContent = String(Math.floor(s.metal));
  $('resComp').textContent = String(Math.floor(s.comp));
  $('resCry').textContent = String(Math.floor(s.cry));
  $('cryBox').classList.toggle('hidden', !w.level.crystals);
  $('resEnergy').textContent = `${en.supply}/${en.draw}`;
  $('resEnergy').classList.toggle('warn', en.eff < 1);
  $('resPop').textContent = `${w.pop(0)}/${POP_CAP}`;
  $('coinBalance').textContent = String(G.llm.ledger.balance);
  $('coinSpent').textContent = `${G.llm.ledger.spent}/${G.llm.ledger.limit}`;
  $('coinSpent2').textContent = `${G.llm.ledger.spent}/${G.llm.ledger.limit}`;
  $('gameTime').textContent = `${Math.floor(w.time / 60)}:${String(Math.floor(w.time % 60)).padStart(2, '0')}`;
  // queue
  const f = w.buildingAt('factory', 0);
  const qEl = $('queueList');
  const q: string[] = [];
  if (f) for (const item of f.queue) {
    const pct = item.kind === 'batch' ? Math.round((item.total - item.remaining + item.t) / item.total * 100) : Math.round(item.t * 100);
    q.push(item.kind === 'batch' ? `${tr(G.lang, 'batch')} ×${item.remaining} · ${pct}%` : item.kind === 'components' ? `${tr(G.lang, 'components')} ×${item.remaining * 10} · ${pct}%` : `${tr(G.lang, 'workers')} · ${pct}%`);
  }
  const hq = w.hq(0);
  if (hq) for (const item of hq.queue) q.push(`${tr(G.lang, 'workers')} · ${Math.round(item.t * 100)}%`);
  qEl.textContent = q.length ? q.join(' | ') : tr(G.lang, 'empty');
  $('workerCount').textContent = String(w.workers(0).length);
  // frames
  const frames = w.buildings.filter(b => b.side === 0 && !b.built);
  const fEl = $('frameList');
  fEl.innerHTML = '';
  for (const b of frames) {
    const row = document.createElement('div');
    row.className = 'frameRow';
    row.innerHTML = `<span>${tr(G.lang, b.type === 'power' ? 'powerPlant' : b.type)} ${Math.round(b.progress * 100)}%</span>`;
    const second = document.createElement('button');
    second.textContent = '×2';
    second.title = '+1 worker (×1.6 speed)';
    second.disabled = b.workers.length >= 2;
    second.onclick = () => applyActions([{ type: 'build.second', frameId: b.id }]);
    row.appendChild(second);
    const cancel = document.createElement('button');
    cancel.textContent = tr(G.lang, 'cancelFrame');
    cancel.onclick = () => applyActions([{ type: 'build.cancel', frameId: b.id }]);
    row.appendChild(cancel);
    fEl.appendChild(row);
  }
  // build button availability
  const site = ($('siteSelect') as HTMLSelectElement).value;
  document.querySelectorAll<HTMLButtonElement>('.buildBtn').forEach((btn, i) => {
    const type = w.level.playerBuildings[i];
    const def = BUILDINGS[type];
    const r = w.validateAction(0, { type: 'build.place', building: type, site });
    btn.disabled = !r.ok;
    btn.title = r.errors.map(e => tr(G.lang, e)).join(', ');
  });
  $<HTMLButtonElement>('launchBatch').disabled = w.validateAction(0, { type: 'production.batch', size: G.batch }).ok === false;
  // log
  const logEl = $('log');
  const recent = w.log.filter(l => l.side === 0 || l.key === 'victory' || l.key === 'defeat').slice(-5);
  logEl.innerHTML = recent.map(l => `<div>${tr(G.lang, l.key)}${l.params?.building ? `: ${tr(G.lang, l.params.building === 'power' ? 'powerPlant' : l.params.building)}` : ''}</div>`).join('');
  // coin details
  const led = G.llm.ledger;
  $('coinDetails').innerHTML = (['asr', 'tts', 'production', 'tactics'] as const).map(k => {
    const u = led.services[k];
    const name = tr(G.lang, k === 'asr' ? 'asrService' : k === 'tts' ? 'ttsService' : k === 'production' ? 'prodService' : 'tacService');
    return `<div>${name}: ${u.coins}🪙 · ${u.calls} ${tr(G.lang, 'calls')}${u.tokensIn ? ` · ${u.tokensIn}→${u.tokensOut} tok` : ''}</div>`;
  }).join('');
  const intel = w.sides[0].intel;
  $('intelRow').classList.toggle('hidden', !intel);
  if (intel) {
    const d = intel.enemyDesign;
    const dn = d ? `${partName(G.lang, d.chassis)} / ${armorName(G.lang, d.armor)} / ${partName(G.lang, d.weapon)}` : '—';
    $('intelRow').textContent = `📡 ${tr(G.lang, 'intel')}: ${tr(G.lang, 'intelEnemy')} ≈ ${intel.enemyCount} · ${tr(G.lang, 'intelDesign')}: ${dn}`;
  }
  if (!G.pending) updateBars(null);
}

function showEnd() {
  if (!G.world || G.ended) return;
  G.ended = true;
  const win = G.world.winner === 0;
  const overlay = $('endOverlay');
  overlay.classList.remove('hidden');
  $('endTitle').textContent = G.spectate ? `${tr(G.lang, G.world.winner === 0 ? 'you' : 'enemy')}: ${tr(G.lang, 'victory')}` : tr(G.lang, win ? 'victory' : 'defeat');
  $('endTitle').className = win || G.spectate ? 'win' : 'lose';
  const s = G.world.sides[0];
  $('endStats').innerHTML = [
    `${tr(G.lang, 'time')}: ${Math.floor(G.world.time / 60)}:${String(Math.floor(G.world.time % 60)).padStart(2, '0')}`,
    `${tr(G.lang, 'produced')}: ${s.produced}`,
    `${tr(G.lang, 'lost')}: ${s.lost}`,
    `${tr(G.lang, 'mined')}: ${Math.floor(s.mined)}`,
    `${tr(G.lang, 'aiSpent')}: ${G.llm.ledger.spent}🪙`,
  ].map(x => `<div>${x}</div>`).join('');
  $('nextLevelBtn').classList.toggle('hidden', !win || G.spectate || G.level === 0);
  if (win && !G.spectate && G.level >= 1) {
    const next = G.level + 1;
    if (next > unlocked()) localStorage.setItem('robofront.progress', String(next));
  }
}

// ---------- camera ----------
let dragging = false, dragX = 0, dragY = 0, moved = 0;
canvas.addEventListener('mousedown', e => { dragging = true; dragX = e.clientX; dragY = e.clientY; moved = 0; });
window.addEventListener('mousemove', e => {
  if (!dragging) return;
  const dx = e.clientX - dragX, dy = e.clientY - dragY;
  moved += Math.abs(dx) + Math.abs(dy);
  G.renderer!.camera.x -= dx / G.renderer!.camera.zoom;
  G.renderer!.camera.y -= dy / G.renderer!.camera.zoom;
  dragX = e.clientX; dragY = e.clientY;
});
window.addEventListener('mouseup', () => { dragging = false; });
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  const cam = G.renderer!.camera;
  const before = G.renderer!.screenToWorld(e.clientX, e.clientY);
  cam.zoom = Math.min(2.2, Math.max(0.45, cam.zoom * (e.deltaY > 0 ? 0.9 : 1.1)));
  const after = G.renderer!.screenToWorld(e.clientX, e.clientY);
  cam.x += isoX(before.x, before.y) - isoX(after.x, after.y);
  cam.y += isoY(before.x, before.y) - isoY(after.x, after.y);
}, { passive: false });
$('minimap').addEventListener('mousedown', e => {
  const rect = $('minimap').getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width * 100;
  const y = (e.clientY - rect.top) / rect.height * 60;
  G.renderer!.centerOn(x, y);
});
window.addEventListener('keydown', e => {
  if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'SELECT' || (e.target as HTMLElement).tagName === 'TEXTAREA') return;
  const cam = G.renderer!.camera;
  const pan = 40 / cam.zoom;
  if (e.key === 'ArrowLeft' || e.key === 'a') cam.x -= pan;
  if (e.key === 'ArrowRight' || e.key === 'd') cam.x += pan;
  if (e.key === 'ArrowUp' || e.key === 'w') cam.y -= pan;
  if (e.key === 'ArrowDown' || e.key === 's') cam.y += pan;
  if (e.key === ' ') { e.preventDefault(); togglePause(); }
});
window.addEventListener('resize', () => G.renderer!.resize());

function togglePause() {
  G.paused = !G.paused;
  $('pauseBtn').textContent = G.paused ? '▶' : '⏸';
  $('pausedTag').classList.toggle('hidden', !G.paused);
}

// ---------- wiring ----------
function wire() {
  voice = new Voice('ws://127.0.0.1:8765/', {
    onPartial: t => { $('transcript').textContent = t + '…'; },
    onFinal: t => {
      const ms = performance.now() - G.voiceStart;
      G.llm.charge('asr', 1, Math.round(ms));
      $('transcript').textContent = t;
      ($('instrInput') as HTMLInputElement).value = t;
      sendInstruction(t);
      updateHUD(true);
    },
    onState: (st, detail) => {
      $('micBtn').classList.toggle('active', st === 'listening');
      $('micStatus').textContent = st === 'listening' ? tr(G.lang, 'listening') : detail === 'asr' ? tr(G.lang, 'asrOffline') : tr(G.lang, 'micHint');
      if (st !== 'listening') drawWave(0);
    },
    onLevel: l => drawWave(l),
  }, G.lang);
  $('micBtn').onclick = () => { G.voiceStart = performance.now(); voice.toggle(); };
  $('sendBtn').onclick = () => {
    const v = ($('instrInput') as HTMLInputElement).value;
    ($('instrInput') as HTMLInputElement).value = '';
    sendInstruction(v);
  };
  $('instrInput').addEventListener('keydown', e => { if (e.key === 'Enter') $('sendBtn').click(); });
  $('confirmOk').onclick = () => confirmPending(true);
  $('confirmCancel').onclick = () => confirmPending(false);
  $('launchBatch').onclick = launchBatch;
  $('batchSize').onchange = () => { G.batch = Number(($('batchSize') as HTMLSelectElement).value); };
  $('orderWorker').onclick = () => applyActions([{ type: 'production.workers', count: 1 }]);
  $('makeComp').onclick = () => applyActions([{ type: 'production.components', amount: 30 }]);
  $('siteSelect').onchange = refreshProdPanel;
  $('cryReserve').onchange = () => applyActions([{ type: 'economy.crystalReserve', value: Number(($('cryReserve') as HTMLInputElement).value) }]);
  $('applyDesign').onclick = () => {
    if (!G.world) return;
    G.pending = { response: { reply: '', actions: [{ type: 'design.set', design: { ...G.manualDesign } }] }, design: { ...G.manualDesign } };
    showConfirm(G.manualDesign);
  };
  for (const key of Object.keys(PART_OPTIONS)) $(`sel-${key}`).onchange = manualChanged;
  const tacBtns: [string, any][] = [
    ['tacAttack', { stance: 'attack' }], ['tacDefend', { stance: 'defend', guardWorkers: true }],
    ['tacRetreat', { stance: 'retreat', retreatHp: 0.35 }], ['tacHarass', { stance: 'harass', targetPriority: 'workers' }],
  ];
  for (const [id, t] of tacBtns) $(id).onclick = () => { applyActions([{ type: 'tactics.set', tactics: t }]); $('agentReply').textContent = tr(G.lang, 'tacticsChanged'); };
  $('pauseBtn').onclick = togglePause;
  $('speedBtn').onclick = () => { G.speed = G.speed === 1 ? 2 : G.speed === 2 ? 3 : 1; $('speedBtn').textContent = `${G.speed}×`; };
  $('menuBtn').onclick = backToMenu;
  $('startBtn').onclick = () => { G.spectate = ($('spectateChk') as HTMLInputElement).checked; startGame(); };
  $('retryBtn').onclick = () => { $('endOverlay').classList.add('hidden'); startGame(); };
  $('nextLevelBtn').onclick = () => { G.level += 1; $('endOverlay').classList.add('hidden'); startGame(); };
  $('endMenuBtn').onclick = backToMenu;
  $('coinToggle').onclick = () => $('coinDetails').classList.toggle('hidden');
  for (const l of LANGS) {
    $(`lang-${l}`).onclick = () => {
      G.lang = l; localStorage.setItem('robofront.lang', l);
      document.querySelectorAll('.langBtn').forEach(b => b.classList.remove('sel'));
      $(`lang-${l}`).classList.add('sel');
      applyLang();
    };
  }
  $(`lang-${G.lang}`).classList.add('sel');
  $('aiLimit').onchange = () => { G.llm.ledger.limit = Number(($('aiLimit') as HTMLSelectElement).value); };
  buildLevelGrid();
  applyLang();
  drawPortrait();
}

function drawWave(level: number) {
  const c = $<HTMLCanvasElement>('wave');
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#3ee6ff';
  const n = 14;
  for (let i = 0; i < n; i++) {
    const h = 2 + level * 18 * (0.4 + 0.6 * Math.abs(Math.sin(i * 1.7 + performance.now() / 120)));
    ctx.fillRect(i * (c.width / n) + 1, (c.height - h) / 2, c.width / n - 3, h);
  }
}

function drawPortrait() {
  const c = $<HTMLCanvasElement>('portrait');
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0d1420'; ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#18a79b'; ctx.beginPath(); ctx.roundRect(12, 14, 40, 34, 8); ctx.fill();
  ctx.fillStyle = '#efe6d0'; ctx.beginPath(); ctx.roundRect(16, 20, 32, 16, 5); ctx.fill();
  ctx.fillStyle = '#2bd9ff'; ctx.fillRect(22, 25, 8, 6); ctx.fillRect(36, 25, 8, 6);
  ctx.fillStyle = '#0e7c73'; ctx.fillRect(20, 42, 24, 4);
  ctx.strokeStyle = '#5fd6c8'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(32, 14); ctx.lineTo(32, 6); ctx.stroke();
  ctx.fillStyle = '#ffd23c'; ctx.beginPath(); ctx.arc(32, 5, 3, 0, 7); ctx.fill();
  ctx.fillStyle = '#e8622c'; ctx.fillRect(8, 24, 4, 12); ctx.fillRect(52, 24, 4, 12);
}

// ---------- main loop ----------
let acc = 0, last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (G.running && G.world) {
    if (!G.paused && !G.world.over) {
      acc += dt * G.speed;
      let steps = 0;
      while (acc >= DT && steps < 12) { G.world.tick(); acc -= DT; steps++; }
      if (steps >= 12) acc = 0;
    }
    G.renderer!.consumeEvents(G.world);
    G.renderer!.draw(G.world, acc / DT, 0, dt);
    drawMinimap($<HTMLCanvasElement>('minimap'), G.world, 0, G.renderer!.camera, G.spectate);
    hudT -= dt;
    if (hudT <= 0) { hudT = 0.15; updateHUD(); }
    if (G.world.over) showEnd();
  }
  requestAnimationFrame(frame);
}

wire();
requestAnimationFrame(frame);

// test hooks
(window as any).__game = {
  get world() { return G.world; },
  get llm() { return G.llm; },
  G,
  sendInstruction,
  confirmPending,
  startGame,
  applyActions,
  tr: (k: string) => tr(G.lang, k),
};
