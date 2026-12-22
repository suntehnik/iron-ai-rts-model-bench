import type { Autonomy } from '../agents/manager.ts';
import type { Lang } from '../agents/llm.ts';

export interface Settings { lang: Lang; provider: 'fixture' | 'http'; autonomy: Autonomy; tts: boolean; volume: number; limit: number; balance: number; unlocked: number; best: Record<string, number>; enemyLlm: boolean; helped: boolean }
const KEY = 'robot-foundry-v1', DEF: Settings = { lang: 'ru', provider: 'fixture', autonomy: 'suggest', tts: true, volume: 0.5, limit: 30, balance: 100, unlocked: 1, best: {}, enemyLlm: false, helped: false };
const pick = <T,>(v: unknown, ok: readonly T[], d: T): T => ok.includes(v as T) ? v as T : d, n = (v: unknown, lo: number, hi: number, d: number): number => typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
/** Прогресс, баланс и настройки в браузере. Повреждённая запись не ломает игру: неверные поля берутся по умолчанию. */
export function loadSettings(raw: string | null = safeGet()): Settings {
  let o: Partial<Record<keyof Settings, unknown>> = {};
  try { const v: unknown = JSON.parse(raw ?? '{}'); if (v && typeof v === 'object') o = v; } catch { /* начинаем заново */ }
  const nav = typeof navigator === 'undefined' ? 'ru' : navigator.language?.slice(0, 2), best: Record<string, number> = {};
  if (o.best && typeof o.best === 'object') for (const [k, v] of Object.entries(o.best)) if (/^\d+$/.test(k) && typeof v === 'number') best[k] = v;
  return { lang: pick(o.lang, ['ru', 'en', 'it'] as const, nav === 'it' ? 'it' : nav === 'en' && raw === null ? 'en' : 'ru'), provider: pick(o.provider, ['fixture', 'http'] as const, DEF.provider), autonomy: pick(o.autonomy, ['off', 'suggest', 'auto'] as const, DEF.autonomy), tts: typeof o.tts === 'boolean' ? o.tts : DEF.tts, volume: n(o.volume, 0, 1, DEF.volume), limit: n(o.limit, 1, 500, DEF.limit), balance: n(o.balance, 0, 1e6, DEF.balance), unlocked: Math.round(n(o.unlocked, 1, 999, 1)), best, enemyLlm: o.enemyLlm === true, helped: o.helped === true };
}
function safeGet(): string | null { try { return localStorage.getItem(KEY); } catch { return null; } }
export function saveSettings(s: Settings): void { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* приватный режим: играем без сохранения */ } }
