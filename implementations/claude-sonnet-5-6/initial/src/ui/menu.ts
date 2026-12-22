// Start screen: level selection with progress kept in the browser.
import { LANGS, getLang, setLang, t } from '../i18n/index.ts';
import type { Key, Lang } from '../i18n/index.ts';
import { CAMPAIGN_LENGTH } from '../sim/levels.ts';
import type { ProviderId } from '../agents/providers.ts';
import type { MatchMode } from '../match.ts';

export interface Settings {
  lang: Lang;
  provider: ProviderId;
  /** highest level that may be played */
  unlocked: number;
  level: number;
  seed: number;
  balance: number;
}

const KEY = 'foundry-front.v1';

export const DEFAULTS: Settings = { lang: 'ru', provider: 'rules', unlocked: 1, level: 1, seed: 1, balance: 1000 };

export function loadSettings(): Settings {
  try {
    const s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } as Settings;
    if (!LANGS.includes(s.lang)) s.lang = 'ru';
    if (!['rules', 'fixtures', 'http'].includes(s.provider)) s.provider = 'rules';
    for (const k of ['unlocked', 'level', 'seed'] as const) s[k] = Math.max(1, Math.floor(Number(s[k]) || 1));
    s.balance = Number.isFinite(s.balance) && s.balance > 0 ? s.balance : DEFAULTS.balance;
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode: progress is simply not kept */
  }
}

const levelName = (id: number) => (id <= CAMPAIGN_LENGTH ? t(`level.${id}.name` as Key) : `${t('level.endless.name')} ${id - CAMPAIGN_LENGTH}`);
const levelText = (id: number) => (id <= CAMPAIGN_LENGTH ? t(`level.${id}.text` as Key) : t('level.endless.text'));

export class Menu {
  root: HTMLElement;
  settings: Settings;
  private start: (mode: MatchMode, level: number) => void;

  constructor(root: HTMLElement, settings: Settings, start: (mode: MatchMode, level: number) => void) {
    this.root = root;
    this.settings = settings;
    this.start = start;
    root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-menu]');
      if (!el) return;
      const [cmd, a] = el.dataset.menu!.split(':');
      const s = this.settings;
      if (cmd === 'lang') {
        s.lang = a as Lang;
        setLang(s.lang);
      } else if (cmd === 'level') s.level = Number(a);
      else if (cmd === 'provider') s.provider = a as ProviderId;
      else if (cmd === 'reset') Object.assign(s, { unlocked: 1, level: 1, balance: DEFAULTS.balance });
      else if (cmd === 'seed') s.seed = Math.max(1, s.seed + Number(a));
      else if (cmd === 'start') return this.start('campaign', s.level);
      else if (cmd === 'arena') return this.start('arena', 0);
      else if (cmd === 'spectate') return this.start('spectate', s.level);
      saveSettings(s);
      this.show();
    });
  }

  show() {
    const s = this.settings;
    setLang(s.lang);
    document.documentElement.lang = getLang();
    document.title = t('game.title');
    s.level = Math.min(s.level, s.unlocked);
    const last = Math.max(CAMPAIGN_LENGTH + 1, s.unlocked);
    const ids = Array.from({ length: CAMPAIGN_LENGTH }, (_, i) => i + 1);
    if (s.unlocked > CAMPAIGN_LENGTH) for (let i = Math.max(CAMPAIGN_LENGTH + 1, last - 3); i <= last; i++) ids.push(i);
    const card = (id: number) => {
      const locked = id > s.unlocked;
      return `<button data-menu="level:${id}" class="level${s.level === id ? ' on' : ''}" ${locked ? 'disabled' : ''}>
        <i>${id}</i><b>${levelName(id)}</b><small>${locked ? t('menu.locked') : levelText(id)}</small></button>`;
    };
    const endless = s.unlocked <= CAMPAIGN_LENGTH ? `<button class="level" disabled><i>∞</i><b>${t('menu.endless')}</b><small>${t('menu.locked')}</small></button>` : '';
    this.root.innerHTML = `<div class="menu panel">
      <div class="head"><div><h1>${t('game.title')}</h1><p>${t('game.tagline')}</p></div>
        <div class="langs">${LANGS.map((l) => `<button data-menu="lang:${l}" class="${l === s.lang ? 'on' : ''}">${l.toUpperCase()}</button>`).join('')}</div></div>
      <h3>${t('menu.campaign')}</h3>
      <div class="levels">${ids.map(card).join('')}${endless}</div>
      <div class="actions">
        <button class="go" data-menu="start">${t('menu.start')}: ${levelName(s.level)}</button>
        <button data-menu="arena">${t('menu.arena')}</button>
        <button data-menu="spectate" title="${t('menu.spectateHint')}">${t('menu.spectate')}</button>
      </div>
      <div class="options">
        <span>${t('menu.provider')}:</span>
        ${(['rules', 'fixtures', 'http'] as const).map((p) => `<button data-menu="provider:${p}" class="${s.provider === p ? 'on' : ''}">${t(`menu.provider.${p}` as Key)}</button>`).join('')}
        <span class="seed">${t('menu.seed')} <button data-menu="seed:-1">−</button><b>${s.seed}</b><button data-menu="seed:1">+</button></span>
        <button data-menu="reset" class="quiet">${t('menu.reset')}</button>
      </div></div>`;
    this.root.style.display = 'flex';
  }

  hide() {
    this.root.style.display = 'none';
  }
}
