import { ru } from './ru.ts';
import type { Dict, Key } from './ru.ts';
import { en } from './en.ts';
import { it } from './it.ts';

export type Lang = 'ru' | 'en' | 'it';
export type { Key };
export const LANGS: Lang[] = ['ru', 'en', 'it'];
export const DICTS: Record<Lang, Dict> = { ru, en, it };

let current: Lang = 'ru';
export const setLang = (l: Lang) => {
  current = l;
};
export const getLang = () => current;

export function t(key: Key, params?: Record<string, string | number>, lang: Lang = current): string {
  let s = DICTS[lang][key] ?? DICTS.en[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

/** For keys built from ids, e.g. `weapon.long`. */
export const tk = (prefix: string, id: string, lang: Lang = current) => t(`${prefix}.${id}` as Key, undefined, lang);
