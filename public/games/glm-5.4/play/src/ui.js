// DOM user interface: start screen, HUD, constructor/tactics/production panels, agent bar.
import { t } from './i18n.js';
import { computeStats, designHash } from './design.js';
import { BUILDINGS, partName, buildingName } from './catalog.js';
import { TACTIC_VALUES } from './actions.js';
import { drawRobot, drawAgentPortrait } from './render.js';
import { formatNumber, formatTime } from './util.js';
import { LEVELS, DOCTRINES } from './campaign.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor(opts) {
    this.lang = opts.lang || 'ru';
    this.on = opts.on || {};
    this.lastTab = 'model';
    this.toastTimer = null;
    this.previewTick = 0;
    this.applyStaticText();
    this.bind();
  }

  setLanguage(lang) { this.lang = lang; this.applyStaticText(); }

  applyStaticText() {
    const L = this.lang;
    const set = (id, key) => { const e = $(id); if (e) e.textContent = t(key, L); };
    set('tab-model', 'constructor'); set('tab-tactics', 'tactics'); set('tab-production', 'production');
    set('btn-confirm', 'confirm_batch'); set('btn-copy', 'copy_to_constructor'); set('btn-clear-queue', 'clear_queue');
    set('btn-send', 'send'); set('btn-worker', 'build_worker'); set('btn-retreat', 'retreat_now'); set('btn-hold', 'hold_now'); set('btn-attack', 'attack_now');
    set('ct-label', 'component_target'); set('cr-label', 'crystal_reserve'); set('q-label', 'queue');
    set('s-title', 'title'); set('s-subtitle', 'subtitle'); set('s-howto', 'howto'); set('s-examples', 'howto_examples'); set('s-lang', 'language');
    set('s-llm', 'llm_endpoint'); set('s-model', 'llm_model'); set('s-limit', 'ai_limit'); set('s-balance', 'ai_balance'); set('btn-start', 'start');
    set('btn-next', 'next_level'); set('btn-replay', 'replay'); set('btn-tomenu', 'to_menu'); set('h-title', 'help'); set('btn-help-close', 'close');
    const inp = $('inp-text'); if (inp) inp.placeholder = t('type_instruction', L);
    document.documentElement.lang = L;
  }

  bind() {
    const on = this.on;
    for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => this.showTab(b.dataset.tab));
    $('btn-confirm').addEventListener('click', () => on.confirm && on.confirm());
    $('btn-copy').addEventListener('click', () => on.copy && on.copy());
    $('btn-send').addEventListener('click', () => this.sendText());
    $('inp-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') this.sendText(); });
    $('btn-mic').addEventListener('click', () => on.mic && on.mic());
    $('btn-worker').addEventListener('click', () => on.worker && on.worker());
    $('btn-clear-queue').addEventListener('click', () => on.clearQueue && on.clearQueue());
    $('inp-ct').addEventListener('change', (e) => on.componentTarget && on.componentTarget(Number(e.target.value)));
    $('inp-cr').addEventListener('change', (e) => on.crystalReserve && on.crystalReserve(Number(e.target.value)));
    for (const [id, stance] of [['btn-retreat', 'retreat'], ['btn-hold', 'hold'], ['btn-attack', 'attack']]) $(id).addEventListener('click', () => on.quickTactics && on.quickTactics(stance));
    $('btn-pause').addEventListener('click', () => on.pause && on.pause());
    $('btn-speed').addEventListener('click', () => on.speed && on.speed());
    $('btn-help').addEventListener('click', () => this.showHelp(true));
    $('btn-help-close').addEventListener('click', () => this.showHelp(false));
    $('btn-menu').addEventListener('click', () => on.menu && on.menu());
    $('btn-start').addEventListener('click', () => on.start && on.start(this.readSettings()));
    $('btn-next').addEventListener('click', () => on.next && on.next());
    $('btn-replay').addEventListener('click', () => on.replay && on.replay());
    $('btn-tomenu').addEventListener('click', () => on.menu && on.menu());
    $('s-language').addEventListener('change', (e) => { on.language && on.language(e.target.value); });
    $('minimap').addEventListener('click', (e) => on.minimap && on.minimap(e));
  }

  sendText() {
    const inp = $('inp-text');
    const text = inp.value.trim();
    if (!text) return;
    inp.value = '';
    if (this.on.instruction) this.on.instruction(text);
  }

  readSettings() {
    return {
      mode: this.mode, levelIndex: this.levelIndex,
      lang: $('s-language').value,
      llmUrl: $('s-llm-url').value.trim(), llmModel: $('s-llm-model').value.trim() || 'local',
      limit: Number($('s-limit').value) || 20, balance: Number($('s-balance').value) || 100,
    };
  }

  buildStartScreen(progress, settings) {
    this.mode = settings.mode || 'campaign';
    this.levelIndex = settings.levelIndex ?? 1;
    const modes = $('s-modes');
    modes.innerHTML = '';
    for (const [m, key] of [['campaign', 'mode_campaign'], ['spectate', 'mode_spectate'], ['stand', 'mode_stand']]) {
      const b = document.createElement('button');
      b.className = 'mode' + (m === this.mode ? ' active' : '');
      b.textContent = t(key, this.lang);
      b.addEventListener('click', () => { this.mode = m; if (m === 'stand') this.levelIndex = 0; else if (this.levelIndex === 0) this.levelIndex = 1; this.buildStartScreen(progress, settings); });
      modes.appendChild(b);
    }
    const grid = $('s-levels');
    grid.innerHTML = '';
    const maxLvl = this.mode === 'campaign' ? Math.max(7, progress.unlocked) : 12;
    for (let i = 1; i <= maxLvl; i++) {
      const lvl = LEVELS[i] || null;
      const locked = this.mode === 'campaign' && i > progress.unlocked;
      const div = document.createElement('div');
      div.className = 'lvl' + (i === this.levelIndex ? ' active' : '') + (locked ? ' locked' : '');
      const name = lvl ? lvl.name[this.lang] : (this.lang === 'ru' ? `Бесконечный режим · ${i}` : this.lang === 'it' ? `Modalità infinita · ${i}` : `Endless · ${i}`);
      const wins = progress.wins && progress.wins[i] ? ` · ${progress.wins[i]} ${t('wins', this.lang)}` : '';
      const doctrine = locked ? t('locked', this.lang) : `${DOCTRINES[lvl ? lvl.doctrine : 'balanced'][this.lang]}${wins}`;
      div.innerHTML = `<b>${i}. ${name}</b><small class="doctrine">${doctrine}</small>`;
      if (!locked) div.addEventListener('click', () => { this.levelIndex = i; this.buildStartScreen(progress, settings); });
      grid.appendChild(div);
    }
    const lvl = LEVELS[this.levelIndex];
    $('s-brief').textContent = `${t('brief_label', this.lang)}: ${lvl.brief[this.lang]} ${this.mode === 'spectate' ? '· ' + t('spectate_hint', this.lang) : ''} ${this.mode === 'stand' ? '· ' + t('stand_hint', this.lang) : ''}`;
    $('s-language').value = this.lang;
    if (settings.llmUrl != null) $('s-llm-url').value = settings.llmUrl;
    if (settings.llmModel) $('s-llm-model').value = settings.llmModel;
  }

  showStart(progress, settings) { this.buildStartScreen(progress, settings); $('screen-start').classList.remove('hidden'); $('screen-result').classList.add('hidden'); }
  showGame() { $('screen-start').classList.add('hidden'); $('screen-result').classList.add('hidden'); for (const id of ['topbar', 'left', 'right']) $(id).classList.remove('hidden'); }
  showHelp(v) { $('screen-help').classList.toggle('hidden', !v); }
  showTab(name) {
    this.lastTab = name;
    for (const b of document.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.tab === name);
    for (const p of ['model', 'tactics', 'production']) $('panel-' + p).classList.toggle('hidden', p !== name);
  }

  setListening(v) { $('btn-mic').classList.toggle('listening', v); $('bubble').innerHTML = `<span class="said">${v ? t('listening', this.lang) : ''}</span>`; }
  setWave(level) {
    const c = $('wave'), ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#4FE3F7'; ctx.lineWidth = 2; ctx.beginPath();
    for (let x = 0; x < c.width; x += 3) { const h = 2 + Math.abs(Math.sin(x * 0.4 + this.previewTick * 0.6)) * (4 + level * 14); ctx.moveTo(x, c.height / 2 - h); ctx.lineTo(x, c.height / 2 + h); }
    ctx.stroke();
  }

  bubble(said, results) {
    const el = $('bubble');
    let html = '';
    if (said) html += `<span class="said">${escapeHtml(said)}</span>`;
    if (results && results.length) {
      for (const r of results) {
        if (r.type === 'design' && r.ok && r.proposal) {
          const p = r.proposal;
          const notes = p.notes.map((n) => t('notes.' + n, this.lang)).join(', ');
          html += `<div>${escapeHtml(designLabel(p.design, this.lang))} · ${notes ? escapeHtml(notes) : ''}</div>`;
        } else if (!r.ok) html += `<div class="err">${escapeHtml(t('errors.' + (r.error || 'UNKNOWN_ACTION'), this.lang))}</div>`;
        else if (r.type === 'build_design') html += `<div>${escapeHtml(t('batch', this.lang))}: ${r.queued} ${escapeHtml(t('units_count', this.lang))}</div>`;
      }
    }
    el.innerHTML = html || `<span class="said">${escapeHtml(t('speak_now', this.lang))}</span>`;
  }

  toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.classList.remove('hidden');
    el.style.opacity = '1';
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.classList.add('hidden'), 400); }, 2200);
  }

  update(st, view, budget, providerName) {
    const L = this.lang, s = st.sides[view.side];
    $('r-metal').textContent = formatNumber(s.metal);
    $('r-components').textContent = formatNumber(s.components);
    $('r-crystals').textContent = formatNumber(s.crystals);
    $('r-crystals-wrap').classList.toggle('hidden', !st.map.hasCrystals);
    $('r-power').textContent = `${Math.round(s.power.demand)}/${Math.round(s.power.supply)}`;
    $('r-power').parentElement.classList.toggle('low', s.power.ratio < 0.999);
    let pop = 0; for (const u of st.units) if (!u.dead && u.side === view.side) pop++;
    for (const b of st.buildings) if (!b.dead && b.side === view.side) pop += b.queue.length;
    $('r-pop').textContent = `${pop}/80`;
    $('l-level').textContent = `${t('level', L)} ${st.levelIndex}: ${st.level.name[L]}`;
    $('l-time').textContent = formatTime(st.time);
    // events
    const evs = st.events.filter((e) => e.side === view.side || e.type === 'building_destroyed').slice(-6);
    $('eventlog').innerHTML = evs.map((e) => `<div class="${/destroyed|attack|wiped|losses/.test(e.type) ? 'warn' : ''}">${formatTime(e.t)} ${escapeHtml(t('events.' + e.type, L))}${e.type === 'building_destroyed' && e.data ? ' · ' + escapeHtml(buildingName(e.data.type, L)) : ''}</div>`).reverse().join('');
    // production
    const factories = st.buildings.filter((b) => !b.dead && b.side === view.side && b.type === 'factory');
    const hq = st.buildings.find((b) => !b.dead && b.side === view.side && b.type === 'hq');
    const q = $('queue');
    const items = [];
    for (const f of factories) for (const it of f.queue) items.push({ it, b: f });
    if (hq) for (const it of hq.queue) items.push({ it, b: hq });
    q.innerHTML = items.length ? items.slice(0, 8).map(({ it, b }, i) => `<div class="qitem"><span>${it.kind === 'worker' ? t('workers', L) : escapeHtml(designLabel(it.design, L))}</span><div class="bar"><i style="width:${i === 0 ? Math.round((b.progressTimer / it.time) * 100) : 0}%"></i></div><span>${it.time}s</span></div>`).join('') : `<div class="info">${t('empty_queue', L)}</div>`;
    const sites = st.buildings.filter((b) => !b.dead && b.side === view.side && !b.complete);
    $('sites').innerHTML = sites.map((b) => `<div class="qitem"><span>${escapeHtml(buildingName(b.type, L))} ${Math.round(b.progress * 100)}%</span><span>${b.workersPresent || 0}⚙</span><button class="btn small" data-cancel="${b.id}">${t('cancel', L)}</button></div>`).join('');
    for (const btn of $('sites').querySelectorAll('[data-cancel]')) btn.addEventListener('click', () => this.on.cancelSite && this.on.cancelSite(Number(btn.dataset.cancel)));
    const bw = $('buildings');
    if (bw.dataset.level !== String(st.levelIndex)) {
      bw.dataset.level = String(st.levelIndex);
      bw.innerHTML = '';
      for (const type of ['turret', 'dock', 'radar', 'outpost', 'lab', 'artillery', 'factory', 'powerplant']) {
        const def = BUILDINGS[type];
        const b = document.createElement('button');
        b.className = 'bbtn'; b.dataset.type = type;
        b.innerHTML = `<span>${escapeHtml(buildingName(type, L))}</span><small>${def.cost.metal}m ${def.cost.components}c ${def.cost.crystals ? def.cost.crystals + 'x' : ''} · ${def.power ? def.power + 'kW' : ''}${def.supply ? '+' + def.supply + 'kW' : ''}</small>`;
        b.addEventListener('click', () => this.on.build && this.on.build(type, $('site-select').value));
        bw.appendChild(b);
      }
      const siteSel = document.createElement('select');
      siteSel.id = 'site-select';
      siteSel.title = t('building_sites', L);
      siteSel.innerHTML = ['base', 'forward', 'north', 'south'].map((v) => `<option value="${v}">${t('site_' + v, L)}</option>`).join('');
      bw.appendChild(siteSel);
    }
    for (const b of bw.querySelectorAll('button')) {
      const type = b.dataset.type, def = BUILDINGS[type];
      const unlocked = st.modifiers.playerUnlocks.includes(type);
      b.disabled = !unlocked || s.metal < def.cost.metal || s.components < def.cost.components || s.crystals < def.cost.crystals;
      b.title = unlocked ? def.desc[L] : t('errors.LOCKED', L);
    }
    $('btn-worker').disabled = s.metal < 50 || pop >= 80;
    if (document.activeElement !== $('inp-ct')) $('inp-ct').value = Math.round(s.componentTarget);
    $('cr-wrap').classList.toggle('hidden', !st.map.hasCrystals);
    if (document.activeElement !== $('inp-cr')) $('inp-cr').value = Math.round(s.crystalReserve);
    // tactics controls
    this.renderTactics(st, view.side);
    // model panel
    this.renderModel(st, view);
    // provider + budget
    $('provider').textContent = `${providerName}`;
    const ab = $('aibudget');
    if (budget) {
      ab.classList.remove('hidden');
      const snap = budget.snapshot();
      ab.innerHTML = `<span>${t('ai_budget', L)}: <b>${snap.spent.toFixed(2)}</b>/${snap.limit}</span><span>${t('ai_balance', L)}: <b>${snap.balance.toFixed(2)}</b></span><span>${t('calls', L)}: ${snap.calls}</span><span>${t('tokens', L)}: ${snap.byService.llm.tokensIn}/${snap.byService.llm.tokensOut}</span><span>${t('latency', L)}: ${Math.round(snap.byService.llm.latencyMs / Math.max(1, snap.byService.llm.calls))}ms</span>${snap.available ? '' : `<span class="err">${t('exhausted', L)}</span>`}`;
    }
    // portrait + wave
    drawAgentPortrait($('portrait').getContext('2d'), 72, 72, st.time);
    this.setWave(this.listening ? 1 : 0.15);
  }

  renderTactics(st, side) {
    const L = this.lang, tac = st.sides[side].tactics;
    const grid = $('tactics-grid');
    if (!grid.dataset.built) {
      grid.innerHTML = '';
      for (const k of ['stance', 'range', 'priority']) {
        const lbl = document.createElement('label');
        lbl.innerHTML = `<span>${t(k === 'range' ? 'range_mode' : k === 'stance' ? 'stance' : 'priority', L)}</span>`;
        const sel = document.createElement('select');
        sel.dataset.tac = k;
        for (const v of TACTIC_VALUES[k]) sel.innerHTML += `<option value="${v}">${t(k + '_' + v, L)}</option>`;
        sel.addEventListener('change', () => this.on.tactics && this.on.tactics({ [k]: sel.value }));
        lbl.appendChild(sel); grid.appendChild(lbl);
      }
      for (const [k, label, min, max, step] of [['retreatAt', 'retreat_at', 0, 0.9, 0.05], ['groupSize', 'group_size', 1, 8, 1]]) {
        const lbl = document.createElement('label');
        lbl.innerHTML = `<span>${t(label, L)}</span>`;
        const inp = document.createElement('input');
        inp.type = 'number'; inp.min = min; inp.max = max; inp.step = step; inp.dataset.tac = k;
        inp.addEventListener('change', () => this.on.tactics && this.on.tactics({ [k]: Number(inp.value) }));
        lbl.appendChild(inp); grid.appendChild(lbl);
      }
      grid.dataset.built = '1';
    }
    for (const el of grid.querySelectorAll('[data-tac]')) if (document.activeElement !== el) el.value = tac[el.dataset.tac];
  }

  renderModel(st, view) {
    const L = this.lang;
    const side = st.sides[view.side];
    let sel = view.selectedId ? st.units.find((u) => u.id === view.selectedId && !u.dead) : null;
    if (sel && !sel.design) sel = null; // harvesters have no configurable design
    const proposal = side.proposal;
    const after = proposal && !proposal.status ? proposal : null;
    const base = sel ? computeStats(sel.design) : after ? after.before : computeStats(side.design);
    const cmp = after ? after.after : null;
    const design = sel ? sel.design : after ? after.design : side.design;
    const stats = $('stats');
    const rows = [['hp', 'hp', 420], ['dps', 'dps', 70], ['range', 'range', 22], ['speed', 'speed', 8], ['sight', 'sight', 32]];
    stats.innerHTML = rows.map(([k, label, max]) => {
      const b = base[k], a = cmp ? cmp[k] : null;
      const cls = a != null && a < b ? 'delta-down' : 'after';
      return `<div class="stat"><span class="name">${t(label, L)}</span><div class="bar"><i class="before" style="width:${Math.min(100, (b / max) * 100)}%"></i>${a != null ? `<i class="${cls}" style="width:${Math.min(100, (a / max) * 100)}%; opacity:0.85"></i>` : ''}</div><span class="val">${Math.round(b)}${a != null && a !== b ? ' → ' + Math.round(a) : ''}</span></div>`;
    }).join('') + `<div class="stat"><span class="name">${t('mass', L)}</span><span class="val">${base.mass}/${base.massLimit}${cmp ? ' → ' + cmp.mass + '/' + cmp.massLimit : ''}</span></div>` +
      `<div class="stat"><span class="name">${t('power_use', L)}</span><span class="val">${base.powerDraw}/${base.powerCap}${cmp ? ' → ' + cmp.powerDraw + '/' + cmp.powerCap : ''}</span></div>` +
      `<div class="stat"><span class="name">${t('volume', L)}</span><span class="val">${base.volUsed}/${base.volCap}${cmp ? ' → ' + cmp.volUsed + '/' + cmp.volCap : ''}</span></div>`;
    const info = $('proposal-info');
    if (sel) {
      info.innerHTML = `<b>${escapeHtml(designLabel(sel.design, L))}</b> · ${t('hp', L)} ${Math.round(sel.hp)}/${sel.maxHp}${sel.retreat ? ' · ' + t('retreat_now', L) : ''}`;
    } else if (after) {
      const notes = after.notes.map((n) => t('notes.' + n, L)).join(', ');
      const cost = (c) => `${c.metal}m/${c.components}c/${c.crystals ? c.crystals + 'x' : ''}`;
      info.innerHTML = `<b>${t('proposal', L)}</b>: ${escapeHtml(designLabel(after.design, L))}<br/>${t('cost', L)} ${cost(after.after.cost)} (${after.costDelta >= 0 ? '+' : ''}${Math.round(after.costDelta * 100)}%) · ${t('build_time', L)} ${after.after.buildTime}s<br/><span class="muted">${escapeHtml(notes)}</span>`;
    } else {
      info.innerHTML = `<b>${t('current_model', L)}</b>: ${escapeHtml(designLabel(side.design, L))} · ${t('cost', L)} ${computeStats(side.design).cost.metal}m/${computeStats(side.design).cost.components}c · ${t('build_time', L)} ${computeStats(side.design).buildTime}s<br/><span class="muted">${escapeHtml(t('select_unit', L))}</span>`;
    }
    $('btn-confirm').disabled = !after;
    $('btn-confirm').textContent = after ? `${t('confirm_batch', L)} (5)` : t('confirm_batch', L);
    $('btn-copy').disabled = !sel;
    // preview
    const c = $('preview'), ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(0, c.height - 18, c.width, 18);
    if (after) {
      ctx.globalAlpha = 0.6; drawRobot(ctx, c.width * 0.28, c.height * 0.72, after.base || side.design, 0, -0.5, 2.2); ctx.globalAlpha = 1;
      ctx.fillStyle = '#9DB3BB'; ctx.font = '12px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(t('before', L), c.width * 0.28, c.height - 5);
      drawRobot(ctx, c.width * 0.74, c.height * 0.72, after.design, 0, -0.5, 2.4);
      ctx.fillStyle = '#4FE3F7'; ctx.fillText(t('after', L), c.width * 0.74, c.height - 5);
    } else {
      drawRobot(ctx, c.width / 2, c.height * 0.72, design, sel ? sel.side : view.side, -0.5 + Math.sin(st.time) * 0.2, 2.8);
    }
  }

  showResult(st, progress, hasNext) {
    const L = this.lang;
    const won = st.winner === 0;
    $('res-title').textContent = won ? t('victory', L) : t('defeat', L);
    $('res-title').style.color = won ? '#4FE3F7' : '#FF7A3D';
    $('res-text').textContent = won ? t('victory_text', L) : t('defeat_text', L);
    const s0 = st.sides[0].stats, s1 = st.sides[1].stats;
    const rows = [[t('time', L), formatTime(st.time), ''], [t('built', L), s0.built, s1.built], [t('lost', L), s0.lost, s1.lost], [t('kills', L), s0.kills, s1.kills], [t('gathered', L), Math.round(s0.metalGathered), Math.round(s1.metalGathered)]];
    $('res-stats').innerHTML = `<tr><th></th><th>${t('mode_campaign', L)}</th><th>${t('mode_spectate', L).replace('AI vs AI', 'AI')}${st.levelIndex > 0 ? ' · ' + (st.level.doctrine ? DOCTRINES[st.level.doctrine][L] : '') : ''}</th></tr>` +
      rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('');
    $('btn-next').classList.toggle('hidden', !hasNext || !won);
    $('screen-result').classList.remove('hidden');
  }
}

export function designLabel(d, lang) {
  return `${partName('chassis', d.chassis, lang)} · ${partName('weapon', d.weapon, lang)} · ${partName('armor', d.armor, lang)} · ${partName('drive', d.drive, lang)}`;
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
