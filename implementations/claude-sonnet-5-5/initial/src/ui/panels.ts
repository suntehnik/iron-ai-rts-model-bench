/** Отрисовка панелей HUD: верхняя панель, монеты, вкладки, конструктор, подтверждение, мини-карта. */
import { ARMORS, BUILDINGS, CHASSIS, DRIVES, MODULES, PART_IDS, WEAPONS, type BuildingId, type PartSlot } from '../engine/catalog.ts';
import { evaluate, partLocked, type DesignStats } from '../engine/design.ts';
import { buildingCost, pickPad } from '../engine/actions.ts';
import { TACTIC_GROUPS, type TacticRule } from '../engine/types.ts';
import { SERVICES, TARIFFS } from '../agents/ledger.ts';
import { ttsAvailable } from '../agents/voice.ts';
import { t } from '../i18n.ts';
import { ICON, PORTRAIT } from './icons.ts';
import type { App } from './app.ts';

export const fmt = (n: number) => String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009');
export const f1 = (n: number) => (Math.round(n * 10) / 10).toString();
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class Panels {
  app: App;
  cache = new Map<string, string>();
  mmBase: HTMLCanvasElement | null = null;
  mmKey = '';
  constructor(app: App) {
    this.app = app;
  }
  reset(): void {
    this.cache.clear();
    this.mmBase = null;
    const body = document.getElementById('tabbody');
    if (body) { body.innerHTML = ''; body.dataset.tab = ''; }
    const pv = document.getElementById('dz-preview') as HTMLCanvasElement | null;
    if (pv) pv.dataset.k = '';
  }
  set(id: string, html: string): void {
    if (this.cache.get(id) === html) return;
    this.cache.set(id, html);
    document.getElementById(id)!.innerHTML = html;
  }

  refresh(force = false): void {
    this.app.dirty = false;
    if (force) this.cache.clear();
    this.top();
    this.controls();
    this.coin();
    this.tabs();
    this.designer();
    this.log();
    this.banner();
    this.minimap();
    this.wave();
    this.syncStatic();
  }

  top(): void {
    const a = this.app, g = a.game, S = g.sides[0], L = a.settings.lang;
    const over = S.powerDemand > S.powerSupply;
    const label = a.mode === 'arena' ? t('mode.arena') : a.mode === 'aivai' ? t('mode.aivai') + ' · ' + g.level.id : `${t('level')} ${g.level.id}`;
    const mm = Math.floor(g.time / 60), ss = Math.floor(g.time % 60).toString().padStart(2, '0');
    const E = g.sides[1];
    this.set('topbar', `
      <div class="res" data-testid="res-metal" title="${t('res.metal')}">${ICON.metal}<div><b>${fmt(S.metal)}</b><small>+${f1(S.income)}/${t('sec')}</small></div></div>
      <div class="res" data-testid="res-comp" title="${t('res.comp')}">${ICON.comp}<div><b>${fmt(S.comp)}</b><small>${t('reserve')} ${S.compReserve}</small></div></div>
      ${g.level.crystals ? `<div class="res" data-testid="res-crystal" title="${t('res.crystal')}">${ICON.crystal}<div><b>${fmt(S.crystal)}</b><small>${t('reserve')} ${S.crystalReserve}</small></div></div>` : ''}
      <div class="res ${over ? 'bad' : ''}" data-testid="res-power" title="${t('res.power')}">${ICON.power}<div><b>${Math.round(S.powerDemand)}/${S.powerSupply}</b><small>${t('kw')}${over ? ' · ' + Math.round(S.powerEff * 100) + '%' : ''}</small></div></div>
      <div class="res ${S.pop >= S.popCap ? 'bad' : ''}" data-testid="res-pop" title="${t('res.pop')}">${ICON.pop}<div><b>${S.pop}/${S.popCap}</b><small>${t('workers')} ${g.workersOf(0).length}</small></div></div>
      <div class="lvl" data-testid="level-label">${esc(label)}<br><b style="color:#fff">${esc(g.level.name[L])}</b> · ${mm}:${ss}</div>
      ${a.mode === 'aivai' ? `<div class="res" style="color:#f08a3a"><div><b>${fmt(E.metal)}</b><small>${t('side.orange')}</small></div></div>` : ''}`);
  }
  controls(): void {
    const a = this.app;
    this.set('controls', `
      <button class="btn ${a.paused ? 'on' : ''}" data-act="pause" data-testid="pause">${a.paused ? '▶' : '⏸'}</button>
      ${[1, 2, 4].map((v) => `<button class="btn ${a.speed === v ? 'on' : ''}" data-act="speed" data-v="${v}" data-testid="speed-${v}">×${v}</button>`).join('')}
      <button class="btn" data-act="lang" data-testid="lang">${a.settings.lang.toUpperCase()}</button>
      <button class="btn ${a.settings.tts ? 'on' : ''}" data-act="tts" title="TTS" ${ttsAvailable() ? '' : 'disabled'}>🔊</button>
      <button class="btn" data-act="menu" data-testid="menu">☰</button>`);
  }
  coin(): void {
    const a = this.app, L = a.ledger;
    const btn = document.getElementById('coinbtn')!;
    btn.dataset.act = 'coin';
    this.set('coinbtn', `<span style="font-size:20px">🪙</span><div><b data-testid="coin-balance">${f1(L.balance)}</b> <small>${t('coins')}</small><br><small>${t('coin.match')}: <span data-testid="coin-spent">${f1(L.spent)}</span>/${f1(L.limit)}</small></div>`);
    const detail = document.getElementById('coindetail')!;
    detail.classList.toggle('hidden', !a.coinOpen);
    if (!a.coinOpen) return;
    const rows = SERVICES.map((s) => {
      const u = L.usage[s];
      const vol = s === 'asr' ? `${f1(u.seconds)} ${t('sec')}` : s === 'tts' ? `${u.chars} ${t('chars')}` : `${u.inTokens}/${u.outTokens}`;
      return `<tr data-testid="svc-${s}"><td>${t('svc.' + s)}</td><td>${u.calls}${u.cached ? ' (' + u.cached + '⚡)' : ''}${u.failed ? ' ✖' + u.failed : ''}</td><td>${vol}</td><td>${Math.round(L.avgLatency(s))}ms</td><td>${u.coins.toFixed(3)}</td></tr>`;
    }).join('');
    this.set('coindetail', `<h4>${t('coin.title')}</h4>
      <table><tr><th></th><th>${t('coin.calls')}</th><th>${t('coin.volume')}</th><th>${t('coin.latency')}</th><th>${t('coins')}</th></tr>${rows}
      <tr><td><b>${t('coin.total')}</b></td><td></td><td></td><td></td><td><b data-testid="coin-total">${L.spent.toFixed(3)}</b></td></tr></table>
      <p style="margin:6px 0;color:var(--dim)">${t('coin.tariff', { i: TARIFFS.inPer1k, o: TARIFFS.outPer1k, a: TARIFFS.asrPerSec, s: TARIFFS.ttsPerChar })}</p>
      <p style="margin:6px 0;color:var(--dim)">${t('coin.rate', { p: 3 * a.settings.rateScale, a: 5 * a.settings.rateScale })}</p>
      <div class="chips"><button class="btn ${a.mgr.autopilot ? 'on' : ''}" data-act="autopilot" data-testid="autopilot">${t('ai.autopilot')}</button><button class="btn" data-act="close">✕</button></div>`);
  }
  banner(): void {
    const a = this.app, el = document.getElementById('banner')!;
    let msg = '', kind = '';
    if (a.mode === 'aivai') { msg = t('banner.aivai'); kind = 'aivai'; }
    else if (a.ledger.exhausted() && !a.mgr.autopilot) { msg = t('banner.exhausted'); kind = 'exhausted'; }
    else if (a.paused) { msg = t('banner.paused'); kind = 'paused'; }
    else if (a.buildMode) { msg = t('banner.pickPad', { b: t('b.' + a.buildMode) }); kind = 'build'; }
    else if ((['production', 'tactics'] as const).some((r) => a.mgr.busy[r])) { msg = t('banner.thinking'); kind = 'thinking'; }
    el.classList.toggle('hidden', !msg);
    el.dataset.kind = kind;
    this.set('banner', msg ? `${esc(msg)}${kind === 'exhausted' ? ` <button class="btn" data-act="autopilot" data-testid="autopilot-offer">${t('ai.autopilot')}</button>` : ''}` : '');
  }
  log(): void {
    const a = this.app, log = document.getElementById('log')!;
    const msgs = a.mgr.log.slice(-14);
    const html = msgs.map((m) => `<div class="m ${m.kind}" data-kind="${m.kind}">${esc(m.text)}</div>`).join('');
    if (this.cache.get('log') !== html) {
      this.cache.set('log', html);
      log.innerHTML = html;
      log.scrollTop = log.scrollHeight;
    }
    log.style.display = msgs.length && a.mode !== 'aivai' ? '' : 'none';
  }

  /* ─ вкладки ─ */
  tabs(): void {
    const a = this.app;
    const list: [string, string][] = [['prod', t('tab.prod')], ['build', t('tab.build')], ['tac', t('tab.tac')]];
    this.set('tabs', list.map(([k, n]) => `<div class="tab ${a.tab === k ? 'on' : ''}" data-act="tab" data-tab="${k}" data-testid="tab-${k}">${n}</div>`).join(''));
    const body = document.getElementById('tabbody')!;
    if (a.tab === 'tac') {
      if (body.dataset.tab !== 'tac') { body.innerHTML = this.tacticsHTML(); body.dataset.tab = 'tac'; this.cache.delete('tabbody'); }
      return;
    }
    if (body.dataset.tab === 'tac') { body.innerHTML = ''; body.dataset.tab = ''; this.cache.delete('tabbody'); }
    body.dataset.tab = a.tab;
    this.set('tabbody', a.tab === 'prod' ? this.prodHTML() : this.buildHTML());
  }
  prodHTML(): string {
    const a = this.app, g = a.game, S = g.sides[0], m = a.mgr;
    const facs = g.doneOf(0, 'factory');
    const hq = g.doneOf(0, 'hq')[0];
    const income = `<div class="chips"><span class="q">⛏ ${t('workers')}: <b>${g.workersOf(0).length}</b></span><span class="q">${t('income')}: <b>+${f1(S.income)}</b>/${t('sec')}</span><span class="q">${t('mined')}: <b>${fmt(S.stats.mined)}</b></span>
      <span class="q">${t('res.comp')} ${t('reserve')}: <button class="btn" data-act="comp" data-v="-30">−</button> <b>${S.compReserve}</b> <button class="btn" data-act="comp" data-v="30">+</button></span>
      ${g.level.crystals ? `<span class="q">${t('res.crystal')} ${t('reserve')}: <button class="btn" data-act="crys" data-v="-20">−</button> <b>${S.crystalReserve}</b> <button class="btn" data-act="crys" data-v="20">+</button></span>` : ''}</div>`;
    const fh = facs.map((f, i) => {
      const status = f.blocked === 'pop' ? `<span class="dn">${t('fac.popFull')}</span>` : S.powerEff < 0.99 && f.active ? `<span style="color:var(--warn)">${t('fac.lowPower')} ${Math.round(S.powerEff * 100)}%</span>` : f.queue.length ? `<span class="up">${t('fac.working')}</span>` : `<span class="eq">${t('fac.idle')}</span>`;
      const q = f.queue.map((b) => {
        const cur = b.done < b.count ? Math.min(1, b.progress / (b.stats.buildTime * (1 - 0.08 * Math.min(b.done, 4)))) : 1;
        return `<div style="margin-top:3px" data-testid="batch"><b>${esc(b.name || m.designName(b.design))}</b> ×${b.count} <span class="eq">(${b.done}/${b.count})</span> <button class="btn danger" style="padding:0 6px;float:right" data-act="cancelBatch" data-f="${f.id}" data-id="${b.id}">✕</button><div class="prog"><i style="width:${Math.round(((b.done + cur) / b.count) * 100)}%"></i></div></div>`;
      }).join('');
      return `<div class="q" data-testid="factory-${i}"><b>${t('b.factory')} ${i + 1}</b> · ${status}${q || `<div class="eq" style="margin-top:3px">${t('fac.empty')}</div>`}</div>`;
    }).join('');
    const wq = hq && hq.wq > 0 ? `<span class="eq">(${t('queue')}: ${hq.wq})</span>` : '';
    return `${income}${fh}<div class="chips"><button class="btn" data-act="worker" data-testid="order-worker">+ ${t('worker')} (45) ${wq}</button><button class="btn primary" data-act="requestBatch" data-testid="order-batch">▶ ${t('fac.order')}</button></div>`;
  }
  buildHTML(): string {
    const a = this.app, g = a.game;
    const types = g.buildingsFor(0);
    const btns = types.map((b: BuildingId) => {
      const def = BUILDINGS[b];
      const pad = pickPad(g, 0, b, b === 'depot' ? 'forward' : undefined);
      const cost = pad ? buildingCost(g, 0, b, pad) : def.cost;
      const afford = g.canAfford(0, cost);
      const locked = (b === 'lab' && g.buildings.some((x) => x.side === 0 && x.type === 'lab')) || (b === 'factory' && g.buildings.filter((x) => x.side === 0 && x.type === 'factory').length >= 2);
      const dis = !pad || locked;
      return `<button class="btn bb ${a.buildMode === b ? 'on' : ''} ${afford && !dis ? '' : 'disabled'}" data-act="build" data-b="${b}" ${dis ? 'disabled' : ''} data-testid="build-${b}"><b>${t('b.' + b)}</b><small>${cost.metal}⛭${cost.comp ? ' · ' + cost.comp + '⚙' : ''}${cost.crystal ? ' · ' + cost.crystal + '◆' : ''} · ${def.buildTime}${t('sec')}${def.power ? ' · ' + def.power + t('kw') : def.supply ? ' · +' + def.supply + t('kw') : ''}</small></button>`;
    }).join('');
    const sc = g.buildings.filter((b) => b.side === 0 && !b.done).map((b) => {
      const st = b.builders.length === 0 ? `<span class="dn">${t('scaf.noBuilder')}</span>` : b.paused ? `<span style="color:var(--warn)">${t('scaf.paused')}</span>` : `<span class="up">${t('scaf.building')} ×${b.builders.length}</span>`;
      return `<div class="q" data-testid="scaffold"><b>${t('b.' + b.type)}</b> · ${Math.round(b.progress * 100)}% · ${st}
        <div class="prog"><i style="width:${Math.round(b.progress * 100)}%"></i></div>
        <div class="chips" style="margin:4px 0 0"><button class="btn" data-act="addBuilder" data-testid="add-builder" data-id="${b.id}" ${b.builders.length >= 2 ? 'disabled' : ''}>+ ${t('scaf.worker')} (×1.6)</button><button class="btn danger" data-act="cancelBuild" data-testid="cancel-build" data-id="${b.id}">${t('scaf.cancel')}</button></div></div>`;
    }).join('');
    return `<div class="grid2">${btns}</div><div class="chips" style="margin-top:6px"><span class="eq">${t('build.hint', { n: 2 })}</span></div>${sc || `<div class="eq">${t('scaf.none')}</div>`}`;
  }
  tacticsHTML(): string {
    const groups = TACTIC_GROUPS.map((gname) => `<button class="btn" data-act="tacgrp" data-g="${gname}" data-testid="grp-${gname}">${t('grp.' + gname)}</button>`).join('');
    const st = (['advance', 'hold', 'defend', 'retreat', 'raid'] as const).map((s) => `<button class="btn" data-act="stance" data-v="${s}" data-testid="stance-${s}">${t('stance.' + s)}</button>`).join('');
    const rg = (['long', 'close', 'auto'] as const).map((s) => `<button class="btn" data-act="range" data-v="${s}" data-testid="range-${s}">${t('range.' + s)}</button>`).join('');
    const sel = (k: string, vals: string[], pre: string) => `<select data-tac="${k}" data-testid="tac-${k}">${vals.map((v) => `<option value="${v}">${t(pre + '.' + v)}</option>`).join('')}</select>`;
    return `<div data-tac-root>
      <div class="chips" id="tac-groups">${groups}</div>
      <div class="chips">${st}</div><div class="chips">${rg}</div>
      <div class="set" style="grid-template-columns:repeat(2,1fr);gap:6px 10px">
        <label>${t('tac.focus')}${sel('focus', ['nearest', 'weakest', 'strongest', 'ranged', 'workers', 'buildings'], 'focus')}</label>
        <label>${t('tac.objective')}${sel('objective', ['hq', 'mines', 'center'], 'obj')}</label>
        <label>${t('tac.formation')}${sel('formation', ['screen', 'tight', 'spread'], 'form')}</label>
        <label>${t('tac.wavesize')}<input data-tac="waveSize" type="number" min="1" max="20" value="5" data-testid="tac-wave" /></label>
        <label>${t('tac.retreat')} <span id="retv">25%</span><input data-tac="retreatHp" type="range" min="0" max="80" value="25" data-testid="tac-retreat" /></label>
        <label style="flex-direction:row;align-items:center;gap:6px"><input data-tac="escort" type="checkbox" checked /> ${t('tac.escort')}</label>
      </div>
      <div class="chips"><button class="btn" data-act="tacreset" data-testid="tac-reset">${t('tac.resetBtn')}</button></div>
      <div id="tac-plan" class="eq" data-testid="tac-plan"></div></div>`;
  }
  syncStatic(): void {
    const a = this.app;
    (document.getElementById('cmdinput') as HTMLInputElement).placeholder = t('cmd.placeholder');
    const mic = document.getElementById('mic')!;
    if (!mic.firstChild) mic.innerHTML = ICON.mic;
    mic.title = t('mic.title');
    const body = document.getElementById('tabbody')!;
    if (body.dataset.tab !== 'tac') return;
    const plan = a.game.sides[0].plan.rules;
    const merged = { stance: 'advance', range: 'auto', focus: 'nearest', retreatHp: 0.25, objective: 'hq', formation: 'screen', escort: true, waveSize: 5, ...(plan.all ?? {}), ...(plan[a.tacGroup] ?? {}) } as TacticRule;
    body.querySelectorAll('#tac-groups .btn').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.g === a.tacGroup));
    body.querySelectorAll('[data-act=stance]').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.v === merged.stance));
    body.querySelectorAll('[data-act=range]').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.v === merged.range));
    const setv = (k: string, v: string) => { const e = body.querySelector(`[data-tac=${k}]`) as HTMLInputElement | null; if (e && document.activeElement !== e) e.value = v; };
    setv('focus', merged.focus); setv('objective', merged.objective); setv('formation', merged.formation); setv('waveSize', String(merged.waveSize)); setv('retreatHp', String(Math.round(merged.retreatHp * 100)));
    const es = body.querySelector('[data-tac=escort]') as HTMLInputElement | null;
    if (es) es.checked = merged.escort;
    const rv = body.querySelector('#retv');
    if (rv) rv.textContent = Math.round(merged.retreatHp * 100) + '%';
    const pl = body.querySelector('#tac-plan');
    if (pl) pl.textContent = t('tac.current') + ': ' + Object.entries(plan).map(([k, v]) => `${t('grp.' + k)}: ${a.mgr.ruleText(v) || '—'}`).join(' | ');
  }

  /* ─ панель конструктора ─ */
  statBars(s: DesignStats, base: DesignStats | null): string {
    const bars: [string, number, number | null][] = [
      [t('bar.armor'), Math.min(1, s.toughness / 900), base ? Math.min(1, base.toughness / 900) : null],
      [t('bar.power'), Math.min(1, s.dps / 40), base ? Math.min(1, base.dps / 40) : null],
      [t('bar.speed'), Math.min(1, s.speed / 8.5), base ? Math.min(1, base.speed / 8.5) : null],
    ];
    return bars.map(([n, v, b]) => {
      const N = 10, fv = Math.round(v * N), fb = b === null ? fv : Math.round(b * N);
      let segs = '';
      for (let i = 0; i < N; i++) {
        let cls = i < Math.min(fv, fb) ? 'f' : '';
        if (i >= fb && i < fv) cls = 'up';
        else if (i >= fv && i < fb) cls = 'dn';
        segs += `<i class="${cls}"></i>`;
      }
      return `<div class="bar"><label>${n}</label><div class="seg">${segs}</div></div>`;
    }).join('');
  }
  designer(): void {
    const a = this.app, g = a.game, m = a.mgr, S = g.sides[0];
    const spect = a.mode === 'aivai';
    document.getElementById('designer')!.classList.toggle('hidden', spect);
    document.getElementById('center')!.classList.toggle('hidden', spect);
    if (spect) return;
    const shown = m.proposal ? m.proposal.design : m.activeDesign;
    const stats = m.proposal ? m.proposal.stats : evaluate(m.activeDesign, S.avail);
    const base = m.proposal ? m.proposal.baseStats : null;
    const key = `${shown.chassis}|${shown.armor}|${shown.weapon}|${shown.drive}|${shown.module}`;
    const pv = document.getElementById('dz-preview') as HTMLCanvasElement;
    if (pv.dataset.k !== key) {
      pv.dataset.k = key;
      const c = pv.getContext('2d')!;
      c.clearRect(0, 0, pv.width, pv.height);
      c.drawImage(a.renderer.previewCanvas(shown, 0, 240), (pv.width - pv.height) / 2, 0, pv.height, pv.height);
    }
    this.set('dz-bars', this.statBars(stats, base) + `<div class="eq" style="font-size:11px" data-testid="design-name">${esc(m.designName(shown))}${m.proposal ? ' · ' + t('design.draft') : ''}</div>`);
    const bub = document.getElementById('bubble')!;
    bub.classList.toggle('idle', !a.recognized);
    bub.textContent = a.listening ? t('voice.listening') : a.recognized ? '«' + a.recognized + '»' : t('voice.hint');
    bub.dataset.text = a.recognized;
    document.getElementById('mic')!.classList.toggle('busy', a.micBusy && !a.listening);
    const portrait = document.getElementById('portrait')!;
    if (!portrait.firstChild) portrait.innerHTML = PORTRAIT;
    const slots: [PartSlot, string][] = [['armor', ICON.armor], ['weapon', ICON.weapon], ['drive', ICON.drive], ['chassis', ICON.chassis], ['module', ICON.module]];
    this.set('parts', slots.map(([s, ic]) => `<button class="pbtn ${a.pickerSlot === s ? 'on' : ''}" data-act="slot" data-slot="${s}" data-testid="slot-${s}">${ic}<span>${t('slot.' + s)}</span><b>${t('part.' + shown[s])}</b></button>`).join(''));
    const pk = document.getElementById('picker')!;
    pk.classList.toggle('hidden', !a.pickerSlot);
    if (a.pickerSlot) this.set('picker', this.pickerHTML(a.pickerSlot, shown[a.pickerSlot]));
    const cf = document.getElementById('confirm')!;
    cf.classList.toggle('hidden', !m.proposal);
    if (m.proposal) this.set('confirm', this.confirmHTML());
    else this.cache.delete('confirm');
  }
  partLines(slot: PartSlot, id: string): string {
    const c = (x: { metal: number; comp: number; crystal: number }) => `${x.metal}⛭${x.comp ? ' ' + x.comp + '⚙' : ''}${x.crystal ? ' ' + x.crystal + '◆' : ''}`;
    switch (slot) {
      case 'chassis': { const p = CHASSIS[id as keyof typeof CHASSIS]; return `${t('stat.hp')} ${p.hp} · ${t('stat.mass')} ${p.mass} · ${t('stat.volume')} ${p.volume} · ${t('stat.view')} ${p.vision} · ${t('stat.pop')} ${p.pop} · ${c(p.cost)}`; }
      case 'armor': { const p = ARMORS[id as keyof typeof ARMORS]; return `${t('stat.armor')} ${p.rating}${p.front ? ' (+' + p.front + ' ' + t('stat.front') + ')' : ''} · ${t('stat.mass')} ${p.mass} · ${c(p.cost)}`; }
      case 'weapon': { const p = WEAPONS[id as keyof typeof WEAPONS]; return `${t('stat.range')} ${p.range} · ${t('stat.dps')} ${f1(p.damage / p.cooldown)} · ${t('stat.heat')} ${p.heat} · ${t('stat.stab')} ${p.stability} · ${c(p.cost)}`; }
      case 'drive': { const p = DRIVES[id as keyof typeof DRIVES]; return `${t('stat.thrust')} ${p.thrust} · ${t('stat.power')} ${p.power}${t('kw')} · ${t('stat.mass')} ${p.mass} · ${c(p.cost)}`; }
      case 'module': { const p = MODULES[id as keyof typeof MODULES]; return id === 'none' ? '—' : `${p.cooling ? t('stat.cool') + ' +' + p.cooling + ' · ' : ''}${p.batt ? t('stat.power') + ' +' + p.batt + ' · ' : ''}${p.vision > 1 ? t('stat.view') + ' ×' + p.vision + ' · ' : ''}${c(p.cost)}`; }
    }
  }
  pickerHTML(slot: PartSlot, cur: string): string {
    const S = this.app.game.sides[0];
    return PART_IDS[slot].map((id) => {
      const lock = partLocked(slot, id, S.avail);
      return `<div class="pk ${id === cur ? 'cur' : ''} ${lock ? 'lock' : ''}" ${lock ? '' : 'data-act="pick"'} data-slot="${slot}" data-id="${id}" data-testid="pick-${id}"><h5>${t('part.' + id)} ${lock ? '🔒 ' + t('lock.' + lock) : ''}</h5><small>${this.partLines(slot, id)}</small></div>`;
    }).join('');
  }
  confirmHTML(): string {
    const m = this.app.mgr, p = m.proposal!;
    const tt = m.totals(p);
    const rows = p.diffs.filter((d) => ['hp', 'armor', 'dps', 'range', 'speed', 'cost', 'time'].includes(d.key)).map((d) => {
      const lowerBetter = d.key === 'cost' || d.key === 'time';
      const diff = d.after - d.before;
      const cls = Math.abs(diff) < 0.05 ? 'eq' : (diff > 0) !== lowerBetter ? 'up' : 'dn';
      const arrow = Math.abs(diff) < 0.05 ? '=' : diff > 0 ? '▲' : '▼';
      const pct = d.before ? Math.round((diff / d.before) * 100) : 0;
      return `<tr data-stat="${d.key}"><td>${t('stat.' + d.key)}</td><td>${f1(d.before)}</td><td class="${cls}">${f1(d.after)}</td><td class="${cls}">${arrow} ${pct > 0 ? '+' : ''}${pct}%</td></tr>`;
    }).join('');
    const chg = p.changed.length ? p.changed.map((s) => `<span class="chg">${t('slot.' + s)}: ${t('part.' + p.base[s])} → <b>${t('part.' + p.design[s])}</b></span>`).join('') : `<span class="eq">${t('design.noChange')}</span>`;
    const warns = [...p.stats.warnings.map((w) => `<div class="warn">⚠ ${m.T('warn.' + w.code, (w.params ?? {}) as Record<string, number>)}</div>`), ...p.stats.errors.map((w) => `<div class="err">✖ ${m.T('issue.' + w.code, (w.params ?? {}) as Record<string, number>)}</div>`)].join('');
    const notes: string[] = [];
    if (p.unmet.length) notes.push(`<div class="warn">${m.T('design.unmet', { goals: p.unmet.map((x) => m.T('goal.' + x)).join(', ') })}</div>`);
    for (const c of p.conflict) if (c.code === 'pinsDropped' || c.code === 'nofit') notes.push(`<div class="warn">${m.issuesText([c])}</div>`);
    for (const c of p.constraintIssues) notes.push(`<div class="warn">${m.issuesText([c])}</div>`);
    if (p.alt) notes.push(`<div data-testid="alt-offer">${m.T('design.altOffer', { text: m.altText(p) })} <button class="btn" data-act="alt" data-testid="alt">${t('design.altBtn')}</button></div>`);
    const afford = tt.affordable;
    const total = `${fmt(tt.cost)}⛭${tt.comp ? ' · ' + fmt(tt.comp) + '⚙' : ''}${tt.crystal ? ' · ' + fmt(tt.crystal) + '◆' : ''}`;
    return `<h4>${p.launch ? t('design.confirmBatch') : t('design.confirmDesign')}</h4>
      <div>${chg}</div>
      <table>${rows}</table>${warns}${notes.join('')}
      <div class="row"><span class="cnt">${t('design.count')} <button data-act="cnt" data-v="-1">−</button><b data-testid="batch-count">${p.count}</b><button data-act="cnt" data-v="1">+</button></span>
        <span>${t('design.total')}: <b class="${afford ? '' : 'dn'}" data-testid="batch-total">${total}</b> · ${t('stat.time')}: <b data-testid="batch-time">${Math.round(tt.time)}${t('sec')}</b></span></div>
      ${afford ? '' : `<div class="err">${t('design.noFunds')}</div>`}
      <div class="row">
        <button class="btn primary ${p.stats.valid && afford ? '' : 'disabled'}" data-act="launch" ${p.stats.valid && afford ? '' : 'disabled'} data-testid="launch">${t('design.launch', { n: p.count })}</button>
        <button class="btn ${p.stats.valid ? '' : 'disabled'}" data-act="accept" ${p.stats.valid ? '' : 'disabled'} data-testid="accept">${t('design.accept')}</button>
        ${p.stats.valid ? '' : `<button class="btn" data-act="autofix" data-testid="autofix">${t('design.autofix')}</button>`}
        <button class="btn danger" data-act="cancel" data-testid="cancel">${t('design.cancel')}</button>
      </div><div class="eq" style="margin-top:4px;font-size:11px">${t('design.applyNote')}</div>`;
  }

  /* ─ мини-карта ─ */
  minimap(): void {
    const a = this.app, cv = document.getElementById('minimap') as HTMLCanvasElement;
    const c = cv.getContext('2d')!;
    const g = a.game, m = g.map, W = cv.width, H = cv.height, sx = W / m.w, sy = H / m.h;
    const key = `${m.profile.seed}|${g.level.id}|${a.mode}`;
    if (!this.mmBase || this.mmKey !== key) {
      this.mmKey = key;
      const b = document.createElement('canvas'); b.width = W; b.height = H;
      const bc = b.getContext('2d')!;
      bc.fillStyle = '#d9c79f'; bc.fillRect(0, 0, W, H);
      for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
        const tt = m.terrain[y * m.w + x];
        if (tt === 0) continue;
        bc.fillStyle = tt === 1 ? '#3f8a52' : tt === 2 ? '#7d7771' : '#8a9660';
        bc.fillRect(x * sx, y * sy, Math.ceil(sx), Math.ceil(sy));
      }
      this.mmBase = b;
    }
    c.drawImage(this.mmBase, 0, 0);
    for (const d of m.deposits) { c.fillStyle = d.kind === 'metal' ? '#e5a93a' : '#5ec8ff'; c.fillRect(d.x * sx - 2, d.y * sy - 2, 4, 4); }
    const show = (x: number, y: number, side: number) => !a.renderer.opts.fog || side === 0 || g.fog.seen(0, x, y);
    for (const b of g.buildings) {
      c.fillStyle = b.side === 0 ? '#12c5c5' : '#f26a1c';
      const s = b.type === 'hq' ? 7 : 4;
      c.fillRect(b.x * sx - s / 2, b.y * sy - s / 2, s, s);
      if (!b.done) { c.strokeStyle = '#fff'; c.strokeRect(b.x * sx - s / 2, b.y * sy - s / 2, s, s); }
    }
    for (const u of g.units) {
      if (u.hp <= 0 || !show(u.x, u.y, u.side)) continue;
      c.fillStyle = u.side === 0 ? '#5ff4f4' : '#ff8a3a';
      const s = u.kind === 'robot' ? 3 : 2;
      c.fillRect(u.x * sx - 1, u.y * sy - 1, s, s);
    }
    if (a.renderer.opts.fog) {
      const vis = g.fog.vis[0], ex = g.fog.explored[0];
      for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
        const i = y * m.w + x;
        if (vis[i]) continue;
        c.fillStyle = ex[i] ? 'rgba(10,20,40,0.35)' : 'rgba(10,20,40,0.75)';
        c.fillRect(x * sx, y * sy, Math.ceil(sx), Math.ceil(sy));
      }
    }
    const cam = a.renderer.cam;
    const pts = [cam.toWorld(0, 0), cam.toWorld(cam.w, 0), cam.toWorld(cam.w, cam.h), cam.toWorld(0, cam.h)];
    c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x * sx, y * sy) : c.moveTo(x * sx, y * sy)));
    c.closePath(); c.stroke();
  }
  wave(): void {
    const a = this.app, cv = document.getElementById('wave') as HTMLCanvasElement;
    const c = cv.getContext('2d')!;
    c.clearRect(0, 0, cv.width, cv.height);
    c.fillStyle = a.listening ? '#ff8a7a' : '#4fe0f0';
    for (let i = 0; i < 14; i++) {
      const h = a.listening ? 3 + a.waveLevel * 22 * (0.5 + 0.5 * Math.sin(i * 1.7 + performance.now() / 90)) : 3 + 2 * Math.sin(i + performance.now() / 600);
      c.fillRect(i * 5, 15 - h / 2, 3, h);
    }
  }
}
export type { BuildingId };
