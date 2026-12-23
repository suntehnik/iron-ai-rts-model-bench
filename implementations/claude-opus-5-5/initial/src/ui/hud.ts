import { t } from './i18n';
import type { World } from '../sim/world';
import type { AgentHub, AgentMessage } from '../agents/hub';
import type { Meter } from '../agents/metering';
import { SERVICES } from '../agents/metering';
import type { Plan, AgentRole } from '../agents/actions';
import { costTotal } from '../agents/actions';
import { BUILDINGS, BuildingType, WORKER } from '../sim/buildings';
import { ARMOR_IDS, CHASSIS_IDS, DRIVE_IDS, Design, DesignStats, WEAPON_IDS, calcStats } from '../sim/parts';
import { drawPortrait, drawRobotPreview, drawSlotIcon } from '../render/sprites';
import type { TrialResult } from '../sim/trial';
import type { Voice } from '../agents/voice';

export interface GameApi {
  world: World;
  hub: AgentHub;
  meter: Meter;
  voice: Voice;
  speed: number;
  paused: boolean;
  spectator: boolean;
  instruct(text: string, role?: AgentRole): void;
  confirm(): void;
  cancel(): void;
  trial(): TrialResult[] | null;
  build(type: BuildingType): void;
  cancelSite(id: number): void;
  trainWorker(): void;
  setBatch(n: number): void;
  toggleAuto(): void;
  setSpeed(s: number): void;
  togglePause(): void;
  openMenu(): void;
  openSettings(): void;
  micToggle(): void;
}

type Attrs = Record<string, string | number | boolean | ((e: Event) => void)>;
export function h(tag: string, attrs: Attrs = {}, ...kids: (Node | string | null | undefined)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'html') el.innerHTML = String(v);
    else if (typeof v === 'boolean') {
      if (v) el.setAttribute(k, '');
    } else el.setAttribute(k, String(v));
  }
  for (const c of kids) if (c != null) el.append(c);
  return el;
}

const ICONS = {
  metal: '<svg viewBox="0 0 24 24"><path d="M3 15l5-6h10l3 6-5 4H6z" fill="#b8c2d0" stroke="#1b222c" stroke-width="1.5"/><path d="M8 9l2 6h11" fill="none" stroke="#7d8899" stroke-width="1.3"/></svg>',
  comp: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" fill="#b8c2d0" stroke="#1b222c" stroke-width="1.5"/><circle cx="12" cy="12" r="3" fill="#1b2430"/><g stroke="#b8c2d0" stroke-width="3"><path d="M12 1v4M12 19v4M1 12h4M19 12h4M4 4l3 3M17 17l3 3M20 4l-3 3M4 20l3-3"/></g></svg>',
  power: '<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-2 8 10-13h-7z" fill="#f2b632" stroke="#1b222c" stroke-width="1.3"/></svg>',
  pop: '<svg viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="9" rx="3" fill="#b8c2d0" stroke="#1b222c" stroke-width="1.3"/><circle cx="10" cy="7.5" r="1.4" fill="#2bb6c0"/><circle cx="14" cy="7.5" r="1.4" fill="#2bb6c0"/><rect x="4" y="13" width="16" height="8" rx="3" fill="#8a96a8" stroke="#1b222c" stroke-width="1.3"/></svg>',
  crystal: '<svg viewBox="0 0 24 24"><path d="M12 2l6 7-6 13-6-13z" fill="#8fe9ff" stroke="#1b222c" stroke-width="1.3"/><path d="M6 9h12M12 2v20" stroke="#4fb6c9" stroke-width="1"/></svg>',
  coin: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#f2b632" stroke="#1b222c" stroke-width="1.5"/><text x="12" y="16" font-size="10" text-anchor="middle" fill="#5a3d00" font-family="Russo One">AI</text></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" fill="#fff"/><path d="M6 11a6 6 0 0012 0M12 17v4M9 21h6" stroke="#fff" stroke-width="2" fill="none"/></svg>',
};

export class Hud {
  root: HTMLElement;
  el: Record<string, HTMLElement> = {};
  previewCanvas!: HTMLCanvasElement;
  portraitCanvas!: HTMLCanvasElement;
  waveCanvas!: HTMLCanvasElement;
  minimap!: HTMLCanvasElement;
  role: 'auto' | AgentRole = 'auto';
  talkT = 0;
  private lastPreviewSig = '';
  private toastsEl!: HTMLElement;
  private plan: Plan | null = null;
  private trialRes: TrialResult[] | null = null;

  constructor(
    public ui: HTMLElement,
    public g: GameApi,
  ) {
    this.root = ui;
    this.build();
  }

  destroy() {
    this.root.innerHTML = '';
  }

  private build() {
    const g = this.g;
    const r = this.root;
    r.innerHTML = '';
    // top bar
    const res = (key: string, icon: string, title: string) => {
      const e = h('div', { class: 'res', title, 'data-res': key, html: icon + '<span>0</span>' });
      this.el['res_' + key] = e;
      return e;
    };
    const top = h('div', { id: 'topbar', class: 'panel' }, res('metal', ICONS.metal, t('metal')), res('comp', ICONS.comp, t('comp')), res('power', ICONS.power, t('power')), res('crystal', ICONS.crystal, t('crystal')), res('pop', ICONS.pop, t('pop')), res('coins', ICONS.coin, t('coins')));
    this.el.res_coins.classList.add('coins');
    this.el.res_coins.addEventListener('click', () => this.el.costs.classList.toggle('show'));
    r.append(top);
    const speeds = [1, 2, 4].map((s) => h('button', { 'data-speed': s, onclick: () => g.setSpeed(s) }, `x${s}`));
    this.el.pauseBtn = h('button', { onclick: () => g.togglePause() }, '❚❚');
    this.el.lvl = h('span', { class: 'lvl' });
    this.el.clock = h('span', { class: 'clock' });
    r.append(h('div', { id: 'topright', class: 'panel' }, this.el.lvl, this.el.clock, this.el.pauseBtn, ...speeds, h('button', { onclick: () => g.openSettings(), title: t('settings') }, '⚙'), h('button', { onclick: () => g.openMenu() }, t('menu'))));
    this.el.speedBtns = h('span');
    speeds.forEach((b) => this.el.speedBtns.append(b));

    // left column
    this.el.prod = h('div', { class: 'panel', id: 'prodPanel' });
    this.el.tac = h('div', { class: 'panel', id: 'tacPanel' });
    this.el.intel = h('div', { class: 'panel', id: 'intelPanel' });
    r.append(h('div', { id: 'left' }, this.el.prod, this.el.tac, this.el.intel));

    // minimap
    this.minimap = h('canvas', { id: 'minimap', width: 520, height: 336 }) as HTMLCanvasElement;
    r.append(h('div', { id: 'minimapWrap', class: 'panel' }, this.minimap));

    // log & costs & toasts
    this.el.log = h('div', { id: 'log', class: 'panel' }, h('div', { class: 'hdr' }, t('log')));
    r.append(this.el.log);
    this.el.costs = h('div', { id: 'costs', class: 'panel' });
    r.append(this.el.costs);
    this.toastsEl = h('div', { id: 'toasts' });
    r.append(this.toastsEl);

    // designer
    this.previewCanvas = h('canvas', { id: 'preview', width: 460, height: 264 }) as HTMLCanvasElement;
    const bar = (key: string, label: string) => {
      const seg = h('div', { class: 'seg' });
      for (let i = 0; i < 10; i++) seg.append(h('i'));
      const lbl = h('div', { class: 'lbl' }, label, h('em'));
      const e = h('div', { class: 'stat', 'data-stat': key }, lbl, seg);
      this.el['stat_' + key] = e;
      return e;
    };
    this.el.dname = h('div', { class: 'dname' });
    this.el.dcost = h('div', { class: 'dcost' });
    const dTop = h('div', { id: 'dTop', class: 'panel' }, this.previewCanvas, h('div', { class: 'stats' }, h('div', { class: 'row' }, this.el.dname, h('span', { class: 'grow' }), this.el.dcost), bar('armor', t('armor').toUpperCase()), bar('power', t('firepower').toUpperCase()), bar('speed', t('speed').toUpperCase()), bar('range', t('range').toUpperCase())));
    this.portraitCanvas = h('canvas', { id: 'portrait', width: 192, height: 192 }) as HTMLCanvasElement;
    this.waveCanvas = h('canvas', { id: 'wave', width: 112, height: 60 }) as HTMLCanvasElement;
    const mic = h('button', { id: 'mic', title: t('micHold'), html: ICONS.mic, onclick: () => g.micToggle() });
    this.el.mic = mic;
    const input = h('input', { id: 'cmd', type: 'text', placeholder: t('agentPlaceholder'), autocomplete: 'off' }) as HTMLInputElement;
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && input.value.trim()) {
        g.instruct(input.value, this.role === 'auto' ? undefined : this.role);
        input.value = '';
      }
    });
    this.el.cmd = input;
    const roles = h('div', { class: 'roles' });
    for (const rl of ['auto', 'engineer', 'commander'] as const) {
      roles.append(
        h(
          'button',
          {
            'data-role': rl,
            onclick: () => {
              this.role = rl;
              this.syncRoles();
            },
          },
          t(rl),
        ),
      );
    }
    this.el.roles = roles;
    const slots = h('div', { class: 'slots' });
    for (const s of ['chassis', 'armor', 'weapon', 'drive'] as const) {
      const c = h('canvas', { width: 68, height: 52 }) as HTMLCanvasElement;
      drawSlotIcon(c.getContext('2d')!, s, 68, 52);
      const lbl = h('span');
      const slot = h('div', { class: 'slot', 'data-slot': s, onclick: (e: Event) => this.slotMenu(s, e.currentTarget as HTMLElement) }, c, lbl);
      this.el['slot_' + s] = lbl;
      slots.append(slot);
    }
    const chips = h('div', { class: 'chips' });
    for (const k of ['quick_armor', 'quick_cheap', 'quick_brief']) {
      chips.append(h('button', { onclick: () => g.instruct(t(k), 'engineer'), title: t(k) }, k === 'quick_brief' ? '★ ' + t(k).slice(0, 34) + '…' : t(k)));
    }
    const dBottom = h(
      'div',
      { id: 'dBottom', class: 'panel' },
      this.portraitCanvas,
      h('div', { class: 'voice' }, h('div', { class: 'vrow' }, mic, this.waveCanvas, h('div', { class: 'bubble' }, input)), h('div', { class: 'vrow' }, slots, h('span', { class: 'grow' }), roles), chips),
    );
    this.el.proposal = h('div', { id: 'proposal', class: 'panel' });
    r.append(h('div', { id: 'designer' }, this.el.proposal, dTop, dBottom));
    this.syncRoles();
  }

  private syncRoles() {
    for (const b of Array.from(this.el.roles.children) as HTMLElement[]) b.classList.toggle('on', b.dataset.role === this.role);
  }

  private slotMenu(slot: 'chassis' | 'armor' | 'weapon' | 'drive', anchor: HTMLElement) {
    // The player does not edit the design directly: options become a phrase for the engineer agent.
    const old = anchor.querySelector('.slotmenu');
    document.querySelectorAll('.slotmenu').forEach((m) => m.remove());
    if (old) return;
    const ids = slot === 'chassis' ? CHASSIS_IDS : slot === 'armor' ? ARMOR_IDS : slot === 'weapon' ? WEAPON_IDS : DRIVE_IDS;
    const menu = h('div', { class: 'slotmenu panel' });
    const verb: Record<string, string> = { ru: 'Поставь', en: 'Use', it: 'Monta' };
    const lang = document.documentElement.lang as 'ru' | 'en' | 'it';
    for (const id of ids) {
      menu.append(
        h(
          'button',
          {
            onclick: (e: Event) => {
              e.stopPropagation();
              menu.remove();
              this.g.instruct(`${verb[lang] ?? verb.ru} ${t(`${slot}.${id}`)}`, 'engineer');
            },
          },
          t(`${slot}.${id}`),
        ),
      );
    }
    anchor.append(menu);
  }

  // ------------------------------------------------------------------ updates

  private lastToast = new Map<string, number>();
  toast(text: string, bad = false) {
    const now = performance.now();
    if (now - (this.lastToast.get(text) ?? -1e9) < 4000) return;
    this.lastToast.set(text, now);
    const e = h('div', { class: 'toast panel' + (bad ? ' bad' : '') }, text);
    this.toastsEl.append(e);
    setTimeout(() => e.remove(), 3200);
    while (this.toastsEl.children.length > 4) this.toastsEl.firstChild?.remove();
  }

  addMessage(m: AgentMessage) {
    const who = m.from === 'player' ? t('you') : m.from === 'engine' ? t('engine') : m.from === 'system' ? 'AI' : t(m.from);
    const e = h('div', { class: `msg ${m.from} ${m.kind ?? ''}` }, h('span', { class: 'who' }, who), m.text, m.source ? h('span', { class: 'src' }, `[${m.source}]`) : null);
    this.el.log.append(e);
    while (this.el.log.children.length > 60) this.el.log.children[1].remove();
    this.el.log.scrollTop = this.el.log.scrollHeight;
    if (m.from === 'engineer' || m.from === 'commander') this.talkT = Math.min(4, m.text.length / 18);
  }

  setPlan(p: Plan | null) {
    this.plan = p;
    this.trialRes = null;
    this.renderProposal();
  }

  setTrial(r: TrialResult[] | null) {
    this.trialRes = r;
    this.renderProposal();
  }

  private renderProposal() {
    const el = this.el.proposal;
    const p = this.plan;
    if (!p) {
      el.classList.remove('show');
      el.innerHTML = '';
      return;
    }
    el.innerHTML = '';
    el.classList.add('show');
    el.append(h('h3', {}, t('proposal')));
    if (p.say) el.append(h('div', { class: 'say' }, p.say));
    if (p.design) {
      const d = p.design;
      if (!d.resolution.exact) el.append(h('div', { class: 'warnbox' }, this.g.hub.describeCompromise(p)));
      const rows: [string, number, number, number, boolean][] = [
        [t('armor') + ' (HP/a)', d.beforeStats.hp, d.afterStats.hp, 0, true],
        [t('firepower') + ' (dps)', d.beforeStats.sustainedDps, d.afterStats.sustainedDps, 1, true],
        [t('speed'), d.beforeStats.speed, d.afterStats.speed, 2, true],
        [t('range'), d.beforeStats.range, d.afterStats.range, 0, true],
        [t('cost'), costTotal(d.beforeStats), costTotal(d.afterStats), 0, false],
        [t('buildTime') + ', ' + t('sec'), d.beforeStats.buildTime, d.afterStats.buildTime, 1, false],
      ];
      const tbl = h('table');
      tbl.append(h('tr', {}, h('td', {}, `«${d.before.name}» → «${d.after.name}»`), h('td', { class: 'n' }, ''), h('td', { class: 'n' }, ''), h('td', { class: 'n' }, `${d.costDeltaPct > 0 ? '+' : ''}${d.costDeltaPct}%`)));
      for (const [name, a, b, dec, higherBetter] of rows) {
        const diff = b - a;
        const cls = Math.abs(diff) < 1e-6 ? '' : diff > 0 === higherBetter ? 'up' : 'down';
        tbl.append(h('tr', {}, h('td', {}, name), h('td', { class: 'n' }, a.toFixed(dec)), h('td', { class: 'n' }, '→'), h('td', { class: 'n ' + cls }, b.toFixed(dec))));
      }
      el.append(tbl);
      const ch = d.changes.map((c) => {
        const [slot, rest] = c.split(':');
        const [a, b] = rest.split('->');
        const nm = (x: string) => (slot === 'modules' ? x.split('+').map((m) => (m === '-' ? '—' : t(`module.${m}`))).join('+') : t(`${slot}.${x}`));
        return `${t('slot.' + slot)}: ${nm(a)} → ${nm(b)}`;
      });
      el.append(h('div', { class: 'dcost' }, ch.join(' · ') || t('noChanges')));
      el.append(h('div', { class: 'dcost' }, `${t('cost')}: ${d.afterStats.cost.metal} ${t('metal').toLowerCase()} + ${d.afterStats.cost.comp} ${t('comp').toLowerCase()}${d.afterStats.cost.crystal ? ` + ${d.afterStats.cost.crystal} ${t('crystal').toLowerCase()}` : ''} · ${t('buildTime').toLowerCase()} ${d.afterStats.buildTime} ${t('sec')} · ${t('nextBatch')}`));
    }
    for (const a of p.other) {
      if (a.type === 'build') el.append(h('div', { class: 'dcost' }, `${t('build')}: ${t('b.' + a.building)} (${BUILDINGS[a.building].cost.metal} ${t('metal').toLowerCase()}${BUILDINGS[a.building].cost.comp ? ' + ' + BUILDINGS[a.building].cost.comp + ' ' + t('comp').toLowerCase() : ''})`));
      if (a.type === 'train_workers') el.append(h('div', { class: 'dcost' }, `${t('workers')}: +${a.count} (${a.count * WORKER.cost} ${t('metal').toLowerCase()})`));
      if (a.type === 'set_batch') el.append(h('div', { class: 'dcost' }, `${t('batchSize')}: ${a.size}`));
    }
    if (p.errors.length) el.append(h('div', { class: 'errbox' }, `${t('rejected')}: ${p.errors.join('; ')}`));
    if (this.trialRes) {
      const [after, before] = this.trialRes;
      const fmt = (r: TrialResult) => (r.winner === 0 ? `✔ ${r.survivorsA}/5 (${Math.round(r.hpLeftA * 100)}% HP, ${r.time}${t('sec')})` : r.winner === 1 ? `✘ 0/5 (${r.survivorsB} ${t('unitsWord')})` : `= ${r.survivorsA}:${r.survivorsB}`);
      el.append(h('div', { class: 'warnbox', style: 'border-color:#4fd8e0;color:#cdf6fa;background:rgba(79,216,224,.08)' }, `${t('testResult')} ${t('vs')} «${(this as unknown as { trialEnemyName?: string }).trialEnemyName ?? ''}»: ${p.design?.after.name ?? ''} ${fmt(after)}; ${p.design?.before.name ?? ''} ${before ? fmt(before) : ''}`));
    }
    el.append(
      h(
        'div',
        { class: 'btns' },
        h('button', { class: 'primary', id: 'btnConfirm', onclick: () => this.g.confirm() }, '✔ ' + t('confirm')),
        h('button', { class: 'danger', id: 'btnCancel', onclick: () => this.g.cancel() }, '✘ ' + t('cancel')),
        p.design ? h('button', { id: 'btnTrial', onclick: () => this.setTrial(this.g.trial()) }, '⚗ ' + t('test')) : null,
        h('button', { onclick: () => (this.el.cmd as HTMLInputElement).focus() }, '✎ ' + t('refine')),
      ),
    );
  }

  /** called ~8 times per second */
  update() {
    const g = this.g;
    const w = g.world;
    const tm = w.teams[0];
    const set = (key: string, txt: string, cls = '') => {
      const e = this.el['res_' + key];
      e.querySelector('span')!.innerHTML = txt;
      e.classList.remove('warn', 'bad');
      if (cls) e.classList.add(cls);
    };
    set('metal', String(Math.floor(tm.metal)));
    set('comp', String(Math.floor(tm.comp)));
    set('power', `${Math.round(tm.powerDemand)}<small>/${tm.powerSupply} kW</small>`, tm.powerEff < 0.7 ? 'bad' : tm.powerEff < 1 ? 'warn' : '');
    this.el.res_crystal.classList.toggle('hidden', !tm.available.crystalsEnabled);
    set('crystal', String(Math.floor(tm.crystal)));
    set('pop', `${w.pop(0)}/${w.popCap(0)}`);
    const st = g.meter.status();
    set('coins', `${g.meter.matchSpent.toFixed(1)}<small>/${Number(g.meter.matchLimit.toFixed(1))}</small>`, st === 'exhausted' ? 'bad' : st === 'low' ? 'warn' : '');
    this.el.lvl.textContent = w.level.id === 0 ? t('lvl0') : w.level.id > 7 ? t('endless', { n: w.level.id - 7 }) : `${t('levelOf', { n: w.level.id })}: ${t(w.level.key)}`;
    const s = Math.floor(w.t);
    this.el.clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    this.el.pauseBtn.textContent = g.paused ? '▶' : '❚❚';
    for (const b of Array.from(this.el.speedBtns.children) as HTMLElement[]) b.classList.toggle('on', Number(b.dataset.speed) === g.speed);
    this.updateProduction();
    this.updateTactics();
    this.updateIntel();
    this.updateDesigner();
    if (this.el.costs.classList.contains('show')) this.updateCosts();
    this.el.mic.classList.toggle('rec', g.voice.recording);
    // keep the agent log above the designer/proposal stack
    const top = (document.getElementById('designer')?.getBoundingClientRect().top ?? 600) - 70;
    this.el.log.style.maxHeight = `${Math.max(70, Math.min(top, window.innerHeight * 0.45))}px`;
  }

  private updateProduction() {
    const g = this.g;
    const w = g.world;
    const tm = w.teams[0];
    const el = this.el.prod;
    const fac = w.buildings.filter((b) => b.team === 0 && b.type === 'factory' && b.built >= 1);
    const parts: (HTMLElement | string)[] = [h('div', { class: 'hdr' }, t('production'))];
    for (const f of fac) {
      const status = f.prod ? (f.prod.paid ? `«${f.prod.design.name}» ${Math.round(f.prod.progress * 100)}%` : t('waitingRes')) : t('idle');
      parts.push(
        h('div', { class: 'row' }, h('span', {}, `${t('factory')}:`), h('b', { class: 'grow' }, status)),
        h('div', { class: 'bar' }, h('i', { style: `width:${Math.round((f.prod?.progress ?? 0) * 100)}%` })),
        h('div', { class: 'row' }, h('span', { class: 'grow' }, `${t('batch')}: ${Math.min(tm.batchSize, f.batchIds.length)}/${tm.batchSize}`)),
      );
    }
    parts.push(
      h(
        'div',
        { class: 'row' },
        h('span', { class: 'grow' }, t('batchSize')),
        h('button', { onclick: () => g.setBatch(tm.batchSize - 1) }, '−'),
        h('b', {}, String(tm.batchSize)),
        h('button', { onclick: () => g.setBatch(tm.batchSize + 1) }, '+'),
        h('button', { class: tm.autoProduce ? 'on' : '', onclick: () => g.toggleAuto(), title: t('autoProduce') }, tm.autoProduce ? '⏵ ' + t('auto') : '⏸'),
      ),
    );
    const hq = w.hq(0);
    parts.push(
      h(
        'div',
        { class: 'row' },
        h('span', { class: 'grow' }, `${t('workers')}: ${w.workers(0).length}/${tm.workerTarget}${hq && hq.trainQueue ? ` (+${hq.trainQueue})` : ''}`),
        h('button', { onclick: () => (tm.workerTarget = Math.max(1, tm.workerTarget - 1)) }, '−'),
        h('button', { id: 'btnWorker', onclick: () => g.trainWorker(), title: `${WORKER.cost} ${t('metal')}` }, `${t('trainWorker')}`),
      ),
    );
    parts.push(h('div', { class: 'hdr', style: 'margin-top:8px' }, t('build')));
    const grid = h('div', { class: 'bgrid' });
    const types: BuildingType[] = ['power', 'factory', ...(['turret', 'dock', 'radar', 'depot', 'lab', 'artillery'] as BuildingType[]).filter((x) => tm.unlocks.includes(x))];
    for (const ty of types) {
      const c = BUILDINGS[ty].cost;
      const cr = tm.available.crystalsEnabled ? c.crystal : 0;
      const can = tm.metal >= c.metal && tm.comp >= c.comp && tm.crystal >= cr;
      grid.append(h('button', { 'data-build': ty, disabled: !can, onclick: () => g.build(ty) }, t('b.' + ty), h('small', {}, `${c.metal}m${c.comp ? ` ${c.comp}c` : ''}${cr ? ` ${cr}k` : ''}${BUILDINGS[ty].power ? ` · ${BUILDINGS[ty].power > 0 ? '+' : ''}${BUILDINGS[ty].power}kW` : ''}`)));
    }
    parts.push(grid);
    const sites = w.buildings.filter((b) => b.team === 0 && b.built < 1);
    if (sites.length) {
      parts.push(h('div', { class: 'hdr', style: 'margin-top:8px' }, t('sites')));
      for (const s of sites) {
        const worker = s.builders.length ? `${t('assignedWorker')}×${s.builders.length}` : t('noWorker');
        parts.push(h('div', { class: 'row site' }, h('span', { class: 'grow' }, `${t('b.' + s.type)} ${Math.round(s.built * 100)}% · ${worker}`), h('button', { onclick: () => g.cancelSite(s.id), title: '75%' }, '✘')));
      }
    }
    el.replaceChildren(...parts);
  }

  private updateTactics() {
    const g = this.g;
    const tac = g.world.teams[0].tactics;
    const el = this.el.tac;
    const quick = h('div', { class: 'chips' });
    for (const k of ['quick_advance', 'quick_longrange', 'quick_defend', 'quick_raid', 'quick_retreat']) quick.append(h('button', { onclick: () => g.instruct(t(k), 'commander') }, t(k)));
    el.replaceChildren(
      h('div', { class: 'hdr' }, t('tactics')),
      h(
        'div',
        { class: 'kv' },
        t('stanceLbl'),
        h('b', {}, t('stance.' + tac.stance)),
        t('engageLbl'),
        h('b', {}, t('engage.' + tac.engage)),
        t('targetLbl'),
        h('b', {}, t('target.' + tac.target)),
        t('retreatLbl'),
        h('b', {}, `${Math.round(tac.retreatHp * 100)}%`),
        t('rallyLbl'),
        h('b', {}, String(tac.rallySize)),
        t('formationLbl'),
        h('b', {}, t('formation.' + tac.formation)),
      ),
      h('div', { style: 'height:6px' }),
      quick,
      g.hub.undoTactics ? h('button', { style: 'margin-top:5px', onclick: () => g.hub.undo() }, '↶ ' + t('undo')) : '',
    );
  }

  private updateIntel() {
    const w = this.g.world;
    const tm = w.teams[0];
    const list = [...tm.intel.values()].sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 4);
    const robots = w.robots(0);
    const byName = new Map<string, number>();
    for (const u of robots) byName.set(u.design!.name, (byName.get(u.design!.name) ?? 0) + 1);
    this.el.intel.replaceChildren(
      h('div', { class: 'hdr' }, `${t('pop')}: ${robots.length}`),
      h('div', { class: 'dcost' }, [...byName.entries()].map(([n, c]) => `${c}× ${n}`).join(', ') || '—'),
      h('div', { class: 'hdr', style: 'margin-top:6px' }, t('intel')),
      ...(list.length
        ? list.map((e) => h('div', { class: 'dcost' }, `${t('chassis.' + e.design.chassis)}, ${t('weapon.' + e.design.weapon)}, ${t('armor.' + e.design.armor)} — ${t('seen')} ${e.seenNow || e.maxSeen}, ${Math.round(w.t - e.lastSeen)} ${t('sec')} ${t('ago')}`))
        : [h('div', { class: 'dcost' }, '—')]),
    );
  }

  private updateDesigner() {
    const w = this.g.world;
    const tm = w.teams[0];
    const d = this.plan?.design ? this.plan.design.after : w.activeDesign(0);
    const cur = w.activeDesign(0);
    const st = calcStats(cur, tm.available);
    const after: DesignStats | null = this.plan?.design ? this.plan.design.afterStats : null;
    const sig = `${d.chassis}${d.armor}${d.weapon}${d.drive}${d.modules.join()}`;
    if (sig !== this.lastPreviewSig) {
      drawRobotPreview(this.previewCanvas.getContext('2d')!, d, 0, this.previewCanvas.width, this.previewCanvas.height);
      this.lastPreviewSig = sig;
    }
    this.el.dname.textContent = `«${d.name}»${after ? ' *' : ''}`;
    const cs = (after ?? st).cost;
    this.el.dcost.textContent = `${cs.metal}m ${cs.comp}c${cs.crystal ? ` ${cs.crystal}k` : ''} · ${(after ?? st).buildTime}${t('sec')} · HP ${(after ?? st).hp}`;
    const fill = (key: 'armor' | 'power' | 'speed' | 'range', label: string) => {
      const e = this.el['stat_' + key];
      const a = Math.round(st.bars[key] * 10);
      const b = after ? Math.round(after.bars[key] * 10) : a;
      const segs = Array.from(e.querySelectorAll('.seg i'));
      segs.forEach((s, i) => {
        s.className = '';
        if (i < Math.min(a, b)) s.classList.add('on');
        else if (i < b) s.classList.add('up');
        else if (i < a) s.classList.add('down');
      });
      e.querySelector('em')!.textContent = label;
    };
    const S = after ?? st;
    fill('armor', `${S.hp} HP · a${S.armor}`);
    fill('power', `${S.sustainedDps.toFixed(1)} dps`);
    fill('speed', `${S.speed.toFixed(2)}`);
    fill('range', `${S.range}${S.needsDeploy ? ' ⚓' : ''}${S.indirect ? ' ⤴' : ''}`);
    for (const s of ['chassis', 'armor', 'weapon', 'drive'] as const) this.el['slot_' + s].textContent = t(`${s}.${(d as Design)[s]}`);
  }

  private updateCosts() {
    const m = this.g.meter;
    const names: Record<string, string> = { llm_commander: `LLM · ${t('commander')}`, llm_engineer: `LLM · ${t('engineer')}`, asr: 'ASR', tts: 'TTS' };
    const rows = SERVICES.map((s) => {
      const x = m.stats[s];
      const usage = s === 'asr' || s === 'tts' ? `${x.seconds.toFixed(1)} ${t('sec')}` : `${x.tokensIn}/${x.tokensOut}`;
      return h('tr', {}, h('td', {}, names[s]), h('td', {}, String(x.calls)), h('td', {}, String(x.cached)), h('td', {}, String(x.errors)), h('td', {}, usage), h('td', {}, `${Math.round(m.avgLatency(s))} ms`), h('td', {}, x.coins.toFixed(2)));
    });
    this.el.costs.replaceChildren(
      h('div', { class: 'hdr' }, t('aiCosts')),
      h('div', { class: 'kv' }, t('balance'), h('b', {}, m.balance.toFixed(2)), t('spent'), h('b', {}, m.matchSpent.toFixed(2)), t('limit'), h('b', {}, String(m.matchLimit))),
      h('table', {}, h('tr', {}, h('th', {}, ''), h('th', {}, t('calls')), h('th', {}, t('sourceCache')), h('th', {}, 'err'), h('th', {}, `${t('tokens')} / ${t('sec')}`), h('th', {}, t('latency')), h('th', {}, 'coins')), ...rows),
      h('div', { class: 'dcost', style: 'margin-top:6px' }, t('costsHint')),
    );
  }

  /** per animation frame (portrait / waveform) */
  animate(dt: number, time: number) {
    this.talkT = Math.max(0, this.talkT - dt);
    drawPortrait(this.portraitCanvas.getContext('2d')!, this.portraitCanvas.width, this.portraitCanvas.height, this.talkT > 0 ? 1 : 0, time);
    const c = this.waveCanvas.getContext('2d')!;
    const W = this.waveCanvas.width,
      H = this.waveCanvas.height;
    c.clearRect(0, 0, W, H);
    const lvl = this.g.voice.recording ? this.g.voice.sampleLevel() : this.talkT > 0 ? 0.4 : 0.05;
    c.fillStyle = this.g.voice.recording ? '#ff8a7a' : '#4fd8e0';
    for (let i = 0; i < 9; i++) {
      const amp = (0.15 + lvl * (0.5 + 0.5 * Math.sin(time * 14 + i * 1.7))) * H * 0.9;
      c.fillRect(6 + i * 11, H / 2 - amp / 2, 6, Math.max(3, amp));
    }
  }
}
