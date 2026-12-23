export type Lang = 'ru' | 'en' | 'it';
export const LANGS: Lang[] = ['ru', 'en', 'it'];
import { DICT } from './dict.ts';

let current: Lang = 'ru';
export function setLang(l: Lang): void {
  current = l;
  try { localStorage.setItem('rw.lang', l); } catch { /* ignore */ }
}
export function getLang(): Lang {
  return current;
}
export function detectLang(): Lang {
  try {
    const saved = localStorage.getItem('rw.lang') as Lang | null;
    if (saved && LANGS.includes(saved)) return saved;
  } catch { /* ignore */ }
  const n = (typeof navigator !== 'undefined' ? navigator.language : 'ru').slice(0, 2);
  return n === 'it' ? 'it' : n === 'en' ? 'en' : 'ru';
}
export function t(key: string, params?: Record<string, string | number>): string {
  const e = DICT[key];
  let s = e ? e[current] ?? e.en ?? key : key;
  if (params) for (const k of Object.keys(params)) s = s.split(`{${k}}`).join(String(params[k]));
  return s;
}
export function tl(key: string, lang: Lang, params?: Record<string, string | number>): string {
  const e = DICT[key];
  let s = e ? e[lang] ?? e.en ?? key : key;
  if (params) for (const k of Object.keys(params)) s = s.split(`{${k}}`).join(String(params[k]));
  return s;
}
