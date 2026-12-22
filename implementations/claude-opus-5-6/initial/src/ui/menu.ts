import type { Ledger } from '../agents/billing.ts';
import type { Lang } from '../agents/llm.ts';
import type { Autonomy } from '../agents/manager.ts';
import type { Health } from '../agents/voice.ts';
import type { Match } from '../game.ts';
import { levelDef, PROTOTYPE, type LevelDef } from '../sim/levels.ts';
import { generateMap } from '../sim/mapgen.ts';
import type { Mode } from '../sim/match.ts';
import type { Side } from '../sim/world.ts';
import { fill, h, mmss, num } from './dom.ts';
import { billTable } from './hud.ts';
import { t } from './i18n.ts';
import { thumb } from './minimap.ts';
import type { Settings } from './store.ts';

export interface MenuDeps {
  settings: Settings; ledger: Ledger; health: () => Health | null; start: (mode: Mode, level: number) => void; resume: () => void; toMenu: () => void; restart: () => void;
  changed: (k: keyof Settings) => void; click: () => void; match: () => Match | null;
}
type Tab = 'campaign' | 'prototype' | 'spectate';

/** Стартовый экран, пауза, настройки, расходы и окна исхода матча. */
export class Menu {
  root = h('div.menu.off'); d: MenuDeps; tab: Tab = 'campaign'; sel = 1; open = '';
  constructor(d: MenuDeps) { this.d = d; this.sel = d.settings.unlocked; }
  hide(): void { this.root.className = 'menu off'; this.open = ''; }
  private show(kind: string, ...kids: Parameters<typeof fill>[1][]): void { this.open = kind; this.root.className = 'menu ' + kind; fill(this.root, ...kids); }
  private btn(label: string, f: () => void, cls = '', attrs: Record<string, unknown> = {}): HTMLElement { return h('button.btn' + (cls ? '.' + cls : ''), { ...attrs, onclick: () => { this.d.click(); f(); } }, label); }

  // ───────── Стартовый экран ─────────
  home(): void {
    const s = this.d.settings, tabs: [Tab, string][] = [['campaign', 'menu.campaign'], ['prototype', 'menu.proto'], ['spectate', 'menu.spectate']];
    const langs = h('div.langs', null, (['ru', 'en', 'it'] as Lang[]).map((l) => h('button', { class: l === s.lang ? 'on' : '', 'data-lang': l, onclick: () => { s.lang = l; this.d.click(); this.d.changed('lang'); this.home(); } }, l.toUpperCase())));
    this.show('home', h('div.homebox', null,
      h('header', null, h('h1', null, t('title')), h('p', null, t('subtitle')), h('div.corner', null, langs, this.btn(t('menu.help'), () => this.help(() => this.home()), 'small'), this.btn(t('menu.settings'), () => this.settings(() => this.home()), 'small', { 'data-act': 'settings' }))),
      h('nav', null, tabs.map(([k, l]) => h('button', { class: k === this.tab ? 'on' : '', 'data-tab': k, onclick: () => { this.tab = k; this.d.click(); this.home(); } }, t(l)))), this.tab === 'prototype' ? this.proto() : this.levels()));
  }
  private card(L: LevelDef, text: string, title: string, go: HTMLElement): HTMLElement {
    const fair = this.tab === 'spectate', e: string[] = [];
    if (!fair) {
      e.push(t('en.income', { v: L.income.toFixed(2).replace(/0$/, '') }), L.enemyChassis.map((c) => t('p.chassis.' + c).toLowerCase()).join(', ')); if (L.garrison) e.push(t('en.garrison', { n: L.garrison })); if (L.hqMul > 1) e.push(t('en.hq', { v: L.hqMul }));
      if (L.enemyArtillery) e.push(t('en.arty')); if (L.enemySecondFactory) e.push(t('en.fac2')); if (L.n) e.push(t('en.' + L.doctrine));
    }
    const best = this.d.settings.best[L.n], un = L.n === 0 ? '' : L.n > 7 ? t('un.8') : L.n === 7 ? t('un.7') : t('un.' + L.unlock);
    return h('section.brief', null, thumb(generateMap(L.seed, L.layout, L.crystals), 330, 262), h('div', null, h('h2', null, title), h('p', null, text), un && !fair ? h('p.new', null, h('b', null, t('menu.new') + ': '), un) : null, e.length ? h('p.foe', null, h('b', null, t('menu.enemy') + ': '), e.join(' · ')) : null, best && !fair ? h('p.best', null, '★ ' + mmss(best)) : null, go));
  }
  private proto(): HTMLElement { return h('div.levels', null, this.card(PROTOTYPE, t('menu.protoText'), t('lv.0'), this.btn(t('menu.start'), () => this.d.start('prototype', 0), 'big', { 'data-act': 'start' }))); }
  private levels(): HTMLElement {
    const fair = this.tab === 'spectate', max = fair ? Math.max(8, this.d.settings.unlocked) : this.d.settings.unlocked, count = Math.max(8, this.d.settings.unlocked); this.sel = Math.min(this.sel, max);
    const L = levelDef(this.sel), k = Math.min(8, this.sel), from = Math.max(1, count - 11);
    return h('div.levels', null, h('div.list', null, Array.from({ length: count - from + 1 }, (_, i) => i + from).map((n) => h('button.lv', { class: (n === this.sel ? 'on ' : '') + (n > max ? 'locked' : ''), disabled: n > max, 'data-level': n, title: n > max ? t('menu.locked', { n: n - 1 }) : '', onclick: () => { this.sel = n; this.d.click(); this.home(); } }, h('b', null, n), h('span', null, t('lv.' + Math.min(8, n))), n > max ? '🔒' : this.d.settings.best[n] && !fair ? '★' : ''))),
      this.card(L, fair ? t('menu.spectateText') : t('lt.' + k), `${t('menu.level', { n: this.sel })}. ${t('lv.' + k)}${this.sel > 7 ? ` (${t('menu.endless').toLowerCase()})` : ''}`, this.btn(t(fair ? 'menu.watch' : 'menu.start'), () => this.d.start(fair ? 'spectate' : 'campaign', this.sel), 'big', { 'data-act': 'start' })));
  }

  // ───────── Окна поверх боя ─────────
  private dialog(kind: string, title: string, ...kids: Parameters<typeof fill>[1][]): void { this.show(kind + ' over', h('div.dialog.panel', { role: 'dialog', 'aria-label': title }, h('h2', null, title), ...kids)); }
  pause(): void {
    this.dialog('pause', t('menu.pause'), h('div.vbtns', null, this.btn(t('menu.resume'), () => this.d.resume(), 'big', { 'data-act': 'resume' }), this.btn(t('menu.settings'), () => this.settings(() => this.pause()), '', { 'data-act': 'settings' }), this.btn(t('bill.title'), () => this.bill(() => this.pause())), this.btn(t('menu.help'), () => this.help(() => this.pause())), this.btn(t('menu.restart'), () => this.d.restart()), this.btn(t('menu.exit'), () => this.d.toMenu(), '', { 'data-act': 'exit' })));
  }
  help(back: () => void): void { this.dialog('help', t('menu.help'), h('ol.help', null, [1, 2, 3, 4, 5].map((i) => h('li', null, t('help.' + i)))), this.btn(t('menu.close'), back, 'big', { 'data-act': 'close' })); }
  bill(back: () => void): void {
    const l = this.d.ledger;
    this.dialog('billing', t('bill.title'), h('p.dim', null, t('bill.note')), h('div.wallet', null, h('b', null, t('bill.balance', { n: l.balance.toFixed(2) })), h('b', null, t('bill.match', { a: l.spent.toFixed(2), b: l.limit })), this.btn('+100', () => { l.topUp(100); this.bill(back); }, 'small', { title: t('set.topup'), 'data-act': 'topup' })), l.blocked() ? h('p.warn', null, t('ai.' + l.blocked())) : l.low() ? h('p.warn', null, t('ai.lowBalance')) : null, billTable(l), this.btn(t('menu.close'), back, 'big', { 'data-act': 'close' }));
  }
  settings(back: () => void): void {
    const s = this.d.settings, hl = this.d.health(), again = (): void => this.settings(back);
    const seg = <T extends string>(k: keyof Settings, opts: [T, string, boolean?][]): HTMLElement => h('div.segc', { 'data-set': k }, opts.map(([v, l, off]) => h('button', { class: s[k] === v ? 'on' : '', disabled: !!off, 'data-v': v, onclick: () => { (s as unknown as Record<string, unknown>)[k] = v; this.d.click(); this.d.changed(k); again(); } }, l)));
    const row = (l: string, c: HTMLElement, note = ''): HTMLElement => h('div.srow', null, h('label', null, l), h('div', null, c, note ? h('small', null, note) : null));
    const chk = (k: 'tts' | 'enemyLlm'): HTMLElement => h('button.check', { class: s[k] ? 'on' : '', role: 'switch', 'aria-checked': String(s[k]), 'data-set': k, onclick: () => { s[k] = !s[k]; this.d.click(); this.d.changed(k); again(); } }, s[k] ? '✓' : '');
    const limit = h('input', { type: 'number', min: '1', max: '500', value: String(s.limit), 'data-set': 'limit', onchange: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); s.limit = Number.isFinite(v) ? Math.max(1, Math.min(500, Math.round(v))) : 30; this.d.changed('limit'); again(); } });
    const vol = h('input', { type: 'range', min: '0', max: '100', value: String(Math.round(s.volume * 100)), 'aria-label': t('set.sfx'), oninput: (e: Event) => { s.volume = Number((e.target as HTMLInputElement).value) / 100; this.d.changed('volume'); } });
    this.dialog('settings', t('menu.settings'),
      row(t('menu.lang'), seg<Lang>('lang', [['ru', 'Русский'], ['en', 'English'], ['it', 'Italiano']])),
      row(t('set.provider'), seg('provider', [['fixture', t('set.fixture')], ['http', t('set.http'), !hl?.llm.configured]]), hl?.llm.configured ? hl.llm.model ?? '' : t('set.http') + ': ' + t('set.httpOff')),
      row(t('set.autonomy'), seg<Autonomy>('autonomy', [['off', t('set.off')], ['suggest', t('set.suggest')], ['auto', t('set.auto')]])),
      row(t('set.enemyLlm'), chk('enemyLlm')), row(t('set.voice'), chk('tts')), row(t('set.sfx'), vol), row(t('set.limit'), limit),
      row(t('set.server'), h('span.dim', null, hl ? t('set.srvOn', { asr: hl.asr.join(', ') || '—', tts: hl.tts ? 'espeak-ng' : '—' }) : t('set.srvOff'))), this.btn(t('menu.close'), back, 'big', { 'data-act': 'close' }));
  }

  /** Окно исхода: разбор причин поражения и кнопка следующего уровня. */
  end(m: Match, winner: Side): void {
    const w = m.world, watch = m.me < 0, win = winner === 0, a = w.sides[0].stats, L = m.level, coins = this.d.ledger.spent;
    const lost = Object.entries(a.lostTo).sort((x, y) => y[1] - x[1])[0], KIND: Record<string, string> = { bullet: 'bullet', shell: 'shell', flame: 'flame', beam: 'beam', arc: 'arc', plasma: 'plasma', rail: 'rail' };
    const tips: string[] = [];
    if (!win && !watch) { if (lost && lost[1] >= 3 && KIND[lost[0]]) tips.push(t('tip.' + KIND[lost[0]])); if (a.workersLost > 4) tips.push(t('tip.workers')); if (w.sides[0].version < 3) tips.push(t('tip.design')); }
    const row = (k: string, v: string): HTMLElement => h('tr', null, h('th', null, t(k)), h('td', null, v));
    this.dialog('end ' + (watch ? '' : win ? 'win' : 'lose'), watch ? t('end.team', { s: t('side.' + winner) }) : t(win ? 'end.win' : 'end.lose'),
      watch ? null : h('p', null, t(win ? 'end.winText' : 'end.loseText')), tips.length ? h('ul.tips', null, tips.map((s) => h('li', null, s))) : null,
      h('table.sum', null, row('end.time', mmss(w.time)), row('end.kills', `${a.kills} / ${a.losses}`), row('end.trade', `${num(a.killValue)} / ${num(a.lostValue)}`), row('end.mined', num(a.mined)), row('end.workers', String(a.workersLost)), watch ? null : row('end.coins', coins.toFixed(2))),
      h('div.hbtns', null, m.mode === 'campaign' && win ? this.btn(t('end.next'), () => this.d.start('campaign', L.n + 1), 'big', { 'data-act': 'next' }) : null, this.btn(t('end.retry'), () => this.d.restart(), win && m.mode === 'campaign' ? '' : 'big', { 'data-act': 'retry' }), this.btn(t('menu.exit'), () => { this.sel = Math.min(this.d.settings.unlocked, L.n + (win ? 1 : 0)) || 1; this.d.toMenu(); }, '', { 'data-act': 'exit' })));
  }
}
