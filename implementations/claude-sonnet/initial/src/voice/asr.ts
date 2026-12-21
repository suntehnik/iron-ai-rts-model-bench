import type { Lang } from '../sim/types.ts';

export interface AsrResult { text: string; ms: number; audioSec: number }

/** Server-side offline ASR (vosk) via /api/asr. */
export async function transcribe(pcm: Int16Array, lang: Lang): Promise<AsrResult> {
  const t0 = performance.now();
  const body = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const r = await fetch(`/api/asr?lang=${lang}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return { text: String(j.text ?? ''), ms: j.ms ?? Math.round(performance.now() - t0), audioSec: j.audioSec ?? pcm.length / 16000 };
}
