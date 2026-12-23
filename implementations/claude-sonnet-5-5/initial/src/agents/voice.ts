/**
 * Голосовой ввод/вывод. ASR: webspeech (браузер), server (локальный vosk через tools/asr_server.py), fixed (тест: микрофон
 * записывается, но текст фиксирован — без сети). TTS: speechSynthesis (если есть).
 */
import type { Lang } from '../i18n.ts';

export interface AsrResult { text: string; seconds: number; provider: string }
export interface ListenOpts { lang: Lang; onLevel?: (v: number) => void; maxMs?: number }
export interface AsrSession { result: Promise<AsrResult>; stop(): void }
export interface AsrProvider { name: string; start(o: ListenOpts): AsrSession }

const LOCALE: Record<Lang, string> = { ru: 'ru-RU', en: 'en-US', it: 'it-IT' };

/** Запись с микрофона в PCM 16 кГц mono. */
export async function recordPcm(o: { maxMs: number; silenceMs?: number; onLevel?: (v: number) => void; stopSignal: { stop: boolean } }): Promise<{ pcm: Int16Array; seconds: number; peak: number }> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  let speech = false, lastVoice = performance.now(), peak = 0;
  const t0 = performance.now();
  proc.onaudioprocess = (e) => {
    const d = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(d));
    let sum = 0;
    for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
    const rms = Math.sqrt(sum / d.length);
    peak = Math.max(peak, rms);
    o.onLevel?.(Math.min(1, rms * 6));
    if (rms > 0.02) { speech = true; lastVoice = performance.now(); }
  };
  const mute = ctx.createGain();
  mute.gain.value = 0;
  src.connect(proc);
  proc.connect(mute);
  mute.connect(ctx.destination);
  await new Promise<void>((res) => {
    const iv = setInterval(() => {
      const el = performance.now() - t0;
      if (o.stopSignal.stop || el >= o.maxMs || (o.silenceMs && speech && performance.now() - lastVoice > o.silenceMs)) { clearInterval(iv); res(); }
    }, 50);
  });
  proc.disconnect(); src.disconnect(); mute.disconnect();
  stream.getTracks().forEach((t) => t.stop());
  const rate = ctx.sampleRate;
  await ctx.close();
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const all = new Float32Array(total);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.length; }
  const ratio = rate / 16000, outLen = Math.floor(total / ratio), pcm = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const a = Math.floor(i * ratio), b = Math.min(total, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = a; j < b; j++) s += all[j];
    const v = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
    pcm[i] = v * 32767;
  }
  return { pcm, seconds: total / rate, peak };
}

export class FixedAsr implements AsrProvider {
  name = 'fixed';
  text: string;
  durationMs: number;
  constructor(text: string, durationMs = 1500) {
    this.text = text;
    this.durationMs = durationMs;
  }
  start(o: ListenOpts): AsrSession {
    const sig = { stop: false };
    const result = (async () => {
      const r = await recordPcm({ maxMs: o.maxMs ?? this.durationMs, onLevel: o.onLevel, stopSignal: sig });
      return { text: this.text, seconds: r.seconds, provider: this.name };
    })();
    return { result, stop: () => { sig.stop = true; } };
  }
}

export class ServerAsr implements AsrProvider {
  name = 'server';
  url: string;
  constructor(url = '/api/asr') {
    this.url = url;
  }
  start(o: ListenOpts): AsrSession {
    const sig = { stop: false };
    const result = (async () => {
      const r = await recordPcm({ maxMs: o.maxMs ?? 8000, silenceMs: 1100, onLevel: o.onLevel, stopSignal: sig });
      const res = await fetch(`${this.url}?lang=${o.lang}&rate=16000`, { method: 'POST', body: new Uint8Array(r.pcm.buffer as ArrayBuffer), headers: { 'Content-Type': 'application/octet-stream' } });
      if (!res.ok) throw new Error('asr http ' + res.status);
      const j = await res.json();
      return { text: String(j.text ?? ''), seconds: r.seconds, provider: this.name };
    })();
    return { result, stop: () => { sig.stop = true; } };
  }
}

interface SRLike {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { results: { 0: { transcript: string } }[] & { length: number } }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
export class WebSpeechAsr implements AsrProvider {
  name = 'webspeech';
  static available(): boolean {
    const w = window as unknown as Record<string, unknown>;
    return !!(w.SpeechRecognition || w.webkitSpeechRecognition);
  }
  start(o: ListenOpts): AsrSession {
    const w = window as unknown as Record<string, new () => SRLike>;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    const rec = new SR();
    rec.lang = LOCALE[o.lang];
    rec.interimResults = false;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    const t0 = performance.now();
    const result = new Promise<AsrResult>((res, rej) => {
      let text = '';
      rec.onresult = (e) => { text = e.results[0][0].transcript; };
      rec.onerror = (e) => rej(new Error(e.error));
      rec.onend = () => res({ text, seconds: (performance.now() - t0) / 1000, provider: this.name });
      rec.start();
    });
    return { result, stop: () => rec.stop() };
  }
}

export function ttsAvailable(): boolean {
  return typeof speechSynthesis !== 'undefined';
}
export function speak(text: string, lang: Lang): number {
  if (!ttsAvailable()) return 0;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = LOCALE[lang];
    u.rate = 1.1;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    return text.length;
  } catch {
    return 0;
  }
}
