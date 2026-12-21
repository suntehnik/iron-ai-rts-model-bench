import type { Lang } from '../sim/types.ts';

const BCP: Record<Lang, string> = { ru: 'ru-RU', en: 'en-US', it: 'it-IT' };

/** Speak with the browser's speechSynthesis when present. Returns estimated spoken seconds (for the ledger). */
export function speak(text: string, lang: Lang): number {
  if (!text) return 0;
  const secs = Math.max(0.5, text.length / 15);
  try {
    const ss = (window as any).speechSynthesis as SpeechSynthesis | undefined;
    if (!ss) return 0;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = BCP[lang];
    const v = ss.getVoices().find(x => x.lang.toLowerCase().startsWith(lang));
    if (v) u.voice = v;
    u.rate = 1.1;
    ss.cancel(); ss.speak(u);
    return secs;
  } catch { return 0; }
}
