import type { Lang } from './llm.ts';

export interface Health { asr: string[]; tts: boolean; llm: { configured: boolean; model: string | null } }
/** Локальный сервер может отсутствовать (статический хостинг) — тогда голос идёт через браузер, а LLM — через фиксированные ответы. */
export async function probeServer(): Promise<Health | null> {
  try {
    const r = await fetch('/api/health', { signal: AbortSignal.timeout(6000) });
    return r.ok && r.headers.get('content-type')?.includes('json') ? await r.json() as Health : null;
  } catch { return null; }
}
export interface Heard { text: string; seconds: number; ms: number }
type SpeechRec = { lang: string; interimResults: boolean; onresult: (e: { results: { 0: { transcript: string } }[] }) => void; onerror: (e: { error: string }) => void; onend: () => void; start(): void; stop(): void };
const browserRec = (): (new () => SpeechRec) | null => { const w = window as unknown as Record<string, new () => SpeechRec>; return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null; };

const RATE = 16000;
const WORKLET = `registerProcessor('pcm', class extends AudioWorkletProcessor { process(i) { const c = i[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; } });`;
export function encodeWav(chunks: Float32Array[], rate: number): ArrayBuffer {
  const n = chunks.reduce((s, c) => s + c.length, 0), b = new ArrayBuffer(44 + n * 2), v = new DataView(b), w = (o: number, s: string): void => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44;
  for (const c of chunks) for (const s of c) { v.setInt16(o, Math.max(-1, Math.min(1, s)) * 32767, true); o += 2; }
  return b;
}

/** Микрофон: запись до паузы в речи или до повторного нажатия, затем локальное распознавание Vosk. */
export class Recorder {
  level = 0; active = false;
  private ctx: AudioContext | null = null; private stream: MediaStream | null = null; private chunks: Float32Array[] = []; private finish: (() => void) | null = null; private rec: SpeechRec | null = null; private ready: () => void = () => {};

  /** onReady срабатывает, когда запись действительно пошла: до этого говорить рано. */
  async listen(lang: Lang, server: Health | null, onReady: () => void = () => {}): Promise<Heard> {
    this.ready = onReady;
    if (server?.asr.includes(lang)) return this.viaServer(lang);
    const R = browserRec();
    if (!R) throw new Error('unavailable');
    return this.viaBrowser(new R(), lang);
  }
  stop(): void { this.finish?.(); this.rec?.stop(); }

  private async viaServer(lang: Lang): Promise<Heard> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('unavailable');
    this.active = true; this.chunks = [];
    try {
      // Сначала звуковой тракт, потом микрофон: иначе первое слово теряется, пока грузится обработчик.
      const ctx = this.ctx = new AudioContext({ sampleRate: RATE }), url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ctx, 'pcm');
      const stream = this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      await new Promise<void>((ok) => {
        this.finish = ok;
        const t0 = performance.now(); let voice = 0, last = t0;
        node.port.onmessage = (e: MessageEvent<Float32Array>) => {
          this.chunks.push(e.data);
          let s = 0; for (const v of e.data) s += v * v;
          const rms = Math.sqrt(s / e.data.length), now = performance.now();
          this.level = Math.max(rms * 6, this.level * 0.9);
          if (rms > 0.015) { voice += e.data.length; last = now; }
          if ((voice > RATE * 0.25 && now - last > 1100) || now - t0 > 12000 || (voice === 0 && now - t0 > 6000)) ok();
        };
        ctx.createMediaStreamSource(stream).connect(node); this.ready();
      });
      if (this.chunks.reduce((n, c) => n + c.length, 0) < RATE * 0.25) throw new Error('short');
      const r = await fetch('/api/asr?lang=' + lang, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: encodeWav(this.chunks, ctx.sampleRate) }), d = await r.json() as { text?: string; seconds?: number; ms?: number; error?: string };
      if (!r.ok) throw new Error(d.error ?? 'asr');
      return { text: d.text ?? '', seconds: d.seconds ?? 0, ms: d.ms ?? 0 };
    } finally { this.release(); }
  }
  private release(): void { this.active = false; this.finish = null; this.level = 0; for (const t of this.stream?.getTracks() ?? []) t.stop(); this.stream = null; void this.ctx?.close(); this.ctx = null; }

  private viaBrowser(rec: SpeechRec, lang: Lang): Promise<Heard> {
    return new Promise((ok, bad) => {
      const t0 = performance.now(); let text = '';
      this.rec = rec; this.active = true; this.level = 0.4;
      rec.lang = { ru: 'ru-RU', en: 'en-US', it: 'it-IT' }[lang]; rec.interimResults = false;
      rec.onresult = (e) => { text = e.results.map((r) => r[0].transcript).join(' '); };
      const done = (e?: string): void => { this.active = false; this.rec = null; this.level = 0; const s = (performance.now() - t0) / 1000; if (e) bad(new Error(e)); else ok({ text, seconds: s, ms: 0 }); };
      rec.onerror = (e) => done(e.error); rec.onend = () => { if (this.active) done(); };
      rec.start(); this.ready();
    });
  }
}

/** Озвучка агента. Повторяющиеся фразы кэшируются и не оплачиваются второй раз. */
export class Speaker {
  enabled = true; volume = 0.8; speaking = false;
  private cache = new Map<string, AudioBuffer>(); private ctx: AudioContext | null = null; private src: AudioBufferSourceNode | null = null;
  /** Возвращает секунды синтезированного аудио, за которые нужно заплатить (0 — кэш или озвучки нет). */
  async say(text: string, lang: Lang, server: Health | null): Promise<{ seconds: number; ms: number }> {
    if (!this.enabled || !text) return { seconds: 0, ms: 0 };
    text = text.slice(0, 260);
    const voice = typeof speechSynthesis !== 'undefined' ? speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang)) : undefined;
    if (voice) {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text); u.voice = voice; u.lang = voice.lang; u.volume = this.volume; u.pitch = 1.25; u.rate = 1.08;
      const t0 = performance.now(); this.speaking = true;
      await new Promise<void>((ok) => { u.onend = u.onerror = () => ok(); speechSynthesis.speak(u); setTimeout(ok, 15000); });
      this.speaking = false;
      return { seconds: (performance.now() - t0) / 1000, ms: 0 };
    }
    if (!server?.tts) return { seconds: 0, ms: 0 };
    const key = lang + text, ctx = this.ctx ??= new AudioContext();
    let b = this.cache.get(key), paid = 0, ms = 0;
    if (!b) {
      const t0 = performance.now(), r = await fetch('/api/tts?lang=' + lang, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      if (!r.ok) throw new Error('tts');
      b = await ctx.decodeAudioData(await r.arrayBuffer()); ms = performance.now() - t0; paid = b.duration;
      if (this.cache.size > 40) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, b);
    }
    this.src?.stop();
    const s = this.src = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    f.type = 'peaking'; f.frequency.value = 1800; f.gain.value = 5; g.gain.value = this.volume; s.buffer = b; s.connect(f).connect(g).connect(ctx.destination);
    this.speaking = true; s.onended = () => { if (this.src === s) this.speaking = false; }; s.start();
    return { seconds: paid, ms };
  }
  stop(): void { this.src?.stop(); this.src = null; this.speaking = false; if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); }
}
