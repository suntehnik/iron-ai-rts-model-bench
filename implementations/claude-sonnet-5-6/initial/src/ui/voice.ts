// Push-to-talk. Audio is recorded in the browser and recognised by the local server (Vosk,
// offline). If the server has no recogniser, the browser's own speech API is used instead.
import { understood } from '../agents/parse.ts';
import type { Lang } from '../i18n/index.ts';

export interface Heard {
  text: string;
  /** seconds of audio sent for recognition */
  seconds: number;
  latencyMs: number;
}

export type VoiceState = 'idle' | 'listening' | 'recognizing';

const WORKLET = `class Tap extends AudioWorkletProcessor {
  process(inputs) { const c = inputs[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; }
}
registerProcessor('tap', Tap);`;

export function encodeWav(chunks: Float32Array[], inputRate: number, rate = 16000): Blob {
  const length = chunks.reduce((s, c) => s + c.length, 0);
  const all = new Float32Array(length);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  const n = Math.floor((length * rate) / inputRate);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  const step = inputRate / rate;
  for (let i = 0; i < n; i++) {
    // average over the source window: a cheap low-pass before downsampling
    let sum = 0;
    let k = 0;
    for (let j = Math.floor(i * step); j < Math.min(length, Math.floor((i + 1) * step)); j++) {
      sum += all[j];
      k++;
    }
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, k ? sum / k : 0)) * 32767, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export class Voice {
  state: VoiceState = 'idle';
  /** null until the server has been asked */
  server: { asr: string[]; llm: boolean } | null = null;
  level = new Float32Array(32);
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private chunks: Float32Array[] = [];
  private analyser: AnalyserNode | null = null;
  private timer = 0;
  private spoke = false;
  private quietSince = 0;
  private browserRec: { stop(): void } | null = null;
  onState: (s: VoiceState) => void = () => {};
  onHeard: (h: Heard) => void = () => {};
  onError: (kind: 'denied' | 'unavailable' | 'empty') => void = () => {};

  async probe() {
    try {
      const r = await fetch('api/health');
      this.server = r.ok ? await r.json() : { asr: [], llm: false };
    } catch {
      this.server = { asr: [], llm: false };
    }
    return this.server!;
  }

  private set(s: VoiceState) {
    this.state = s;
    this.onState(s);
  }

  async toggle(lang: Lang) {
    if (this.state === 'listening') return this.stop(lang);
    if (this.state !== 'idle') return;
    if (!this.server) await this.probe();
    if (this.server!.asr.includes(lang)) return this.startRecording(lang);
    this.startBrowser(lang);
  }

  private startBrowser(lang: Lang) {
    const w = window as unknown as Record<string, any>;
    const Rec = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Rec) return this.onError('unavailable');
    const rec = new Rec();
    rec.lang = { ru: 'ru-RU', en: 'en-US', it: 'it-IT' }[lang];
    const started = performance.now();
    let got = false;
    rec.onresult = (e: any) => {
      got = true;
      const seconds = (performance.now() - started) / 1000;
      this.onHeard({ text: e.results[0][0].transcript, seconds, latencyMs: 0 });
    };
    rec.onerror = (e: any) => this.onError(e.error === 'not-allowed' ? 'denied' : 'unavailable');
    rec.onend = () => {
      this.browserRec = null;
      if (!got && this.state === 'listening') this.onError('empty');
      this.set('idle');
    };
    this.browserRec = rec;
    rec.start();
    this.set('listening');
  }

  private async startRecording(lang: Lang) {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true } });
    } catch {
      return this.onError('denied');
    }
    try {
      // the browser resamples to the recogniser's rate with a proper filter
      this.ctx = new AudioContext({ sampleRate: 16000 });
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await this.ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      const tap = new AudioWorkletNode(this.ctx, 'tap');
      this.chunks = [];
      this.spoke = false;
      this.quietSince = 0;
      tap.port.onmessage = (e: MessageEvent<Float32Array>) => this.chunks.push(e.data);
      src.connect(this.analyser);
      src.connect(tap);
      this.set('listening');
      const started = performance.now();
      // stop by itself after a pause, or after 12 seconds
      this.timer = window.setInterval(() => {
        let peak = 0;
        const last = this.chunks.slice(-30);
        for (const c of last) for (let i = 0; i < c.length; i += 8) peak = Math.max(peak, Math.abs(c[i]));
        const now = performance.now();
        if (peak > 0.06) {
          this.spoke = true;
          this.quietSince = 0;
        } else if (this.spoke && !this.quietSince) this.quietSince = now;
        if ((this.spoke && this.quietSince && now - this.quietSince > 1100) || now - started > 12000) void this.stop(lang);
      }, 120);
    } catch {
      this.release();
      this.onError('unavailable');
      this.set('idle');
    }
  }

  private release() {
    clearInterval(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close();
    this.ctx = null;
    this.stream = null;
    this.analyser = null;
  }

  async stop(lang: Lang) {
    if (this.browserRec) {
      this.browserRec.stop();
      return;
    }
    if (this.state !== 'listening' || !this.ctx) return;
    const rate = this.ctx.sampleRate;
    this.release();
    const seconds = this.chunks.reduce((s, c) => s + c.length, 0) / rate;
    if (seconds < 0.3) {
      this.set('idle');
      return this.onError('empty');
    }
    this.set('recognizing');
    const started = performance.now();
    try {
      const res = await fetch(`api/asr?lang=${lang}`, {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav', 'X-Foundry': '1' },
        body: encodeWav(this.chunks, rate),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { free: string; grammar: string };
      // two passes: open vocabulary and game vocabulary; keep what the game understands better
      const text = understood(data.grammar) >= understood(data.free) && data.grammar.trim() ? data.grammar : data.free;
      this.set('idle');
      if (!text.trim()) return this.onError('empty');
      this.onHeard({ text, seconds, latencyMs: performance.now() - started });
    } catch {
      this.set('idle');
      this.onError('unavailable');
    }
  }

  /** bar heights for the waveform, 0..1 */
  spectrum(): Float32Array {
    if (this.analyser) {
      const data = new Uint8Array(this.analyser.frequencyBinCount);
      this.analyser.getByteFrequencyData(data);
      for (let i = 0; i < this.level.length; i++) this.level[i] = data[i % data.length] / 255;
    } else for (let i = 0; i < this.level.length; i++) this.level[i] *= 0.85;
    return this.level;
  }
}
