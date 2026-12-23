import type { Lang } from './i18n';
import type { AsrMode } from '../agents/voice';

export interface Settings {
  lang: Lang;
  provider: 'fixture' | 'http';
  httpBaseUrl: string;
  httpModel: string;
  httpKey: string;
  asr: AsrMode | 'auto';
  tts: boolean;
  autoConfirm: boolean;
  autonomous: boolean;
  enemyLlm: boolean;
  matchLimit: number;
  fixtureLatency: number;
}

const KEY = 'roboforge.settings.v1';
const PKEY = 'roboforge.progress.v1';
const BKEY = 'roboforge.balance.v1';

export const DEFAULT_SETTINGS: Settings = {
  lang: 'ru',
  provider: 'fixture',
  httpBaseUrl: 'http://localhost:8000/v1',
  httpModel: 'qwen2.5-7b-instruct',
  httpKey: '',
  asr: 'auto',
  tts: false,
  autoConfirm: false,
  autonomous: false,
  enemyLlm: false,
  matchLimit: 60,
  fixtureLatency: 450,
};

export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...DEFAULT_SETTINGS, ...s };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export interface Progress {
  unlocked: number; // highest level that can be started
  completed: number[];
}
export function loadProgress(): Progress {
  try {
    const p = JSON.parse(localStorage.getItem(PKEY) ?? '{}');
    return { unlocked: p.unlocked ?? 1, completed: p.completed ?? [] };
  } catch {
    return { unlocked: 1, completed: [] };
  }
}
export function saveProgress(p: Progress) {
  localStorage.setItem(PKEY, JSON.stringify(p));
}
export function loadBalance(): number {
  const v = Number(localStorage.getItem(BKEY));
  return isFinite(v) && v > 0 ? v : 500;
}
export function saveBalance(v: number) {
  localStorage.setItem(BKEY, String(Math.max(0, v)));
}
