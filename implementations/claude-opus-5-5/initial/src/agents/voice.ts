/**
 * Voice input/output.
 *  - 'vosk': records the microphone with MediaRecorder and sends audio to the local
 *    dev-server endpoint /api/asr (offline Vosk model + game vocabulary).
 *  - 'webspeech': browser SpeechRecognition (if available).
 *  - 'fixture': records (to measure duration) and returns a fixed transcript.
 * TTS uses speechSynthesis when available. All usage is metered.
 */
import type { Meter } from './metering';
import { VOICE_FIXTURE_TRANSCRIPT } from './fixtures';
import type { Lang } from '../ui/i18n';

export type AsrMode = 'vosk' | 'webspeech' | 'fixture';

const BCP47: Record<Lang, string> = { ru: 'ru-RU', en: 'en-US', it: 'it-IT' };

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

let reqN = 1;

export class Voice {
  mode: AsrMode = 'fixture';
  recording = false;
  level = 0;
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private audioCtx: AudioContext | null = null;
  private startT = 0;
  private sr: SpeechRecognitionLike | null = null;
  private srText = '';
  ttsEnabled = false;
  fixtureTranscript = VOICE_FIXTURE_TRANSCRIPT;

  constructor(
    public meter: Meter,
    public lang: () => Lang,
  ) {}

  static async voskAvailable(): Promise<boolean> {
    try {
      const r = await fetch('/api/asr/health');
      if (!r.ok) return false;
      const j = await r.json();
      return !!j.ok;
    } catch {
      return false;
    }
  }

  static webSpeechAvailable(): boolean {
    const w = window as unknown as Record<string, unknown>;
    return !!(w.SpeechRecognition || w.webkitSpeechRecognition);
  }

  async start(): Promise<void> {
    if (this.recording) return;
    this.recording = true;
    this.startT = performance.now();
    if (this.mode === 'webspeech') {
      const w = window as unknown as Record<string, new () => SpeechRecognitionLike>;
      const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
      this.sr = new Ctor();
      this.sr.lang = BCP47[this.lang()];
      this.sr.interimResults = false;
      this.srText = '';
      this.sr.onresult = (e) => {
        for (let i = 0; i < e.results.length; i++) this.srText += e.results[i][0].transcript + ' ';
      };
      this.sr.onerror = () => {};
      this.sr.start();
      return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.audioCtx = new AudioContext();
      const src = this.audioCtx.createMediaStreamSource(this.stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 256;
      src.connect(this.analyser);
      this.chunks = [];
      this.rec = new MediaRecorder(this.stream);
      this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
      this.rec.start(250);
    } catch {
      // no microphone: fixture mode can still work
      this.stream = null;
    }
  }

  /** current input level 0..1 for the waveform */
  sampleLevel(): number {
    if (!this.analyser) return this.recording ? 0.3 + 0.3 * Math.sin(performance.now() / 90) : 0;
    const a = new Uint8Array(this.analyser.fftSize);
    this.analyser.getByteTimeDomainData(a);
    let m = 0;
    for (const v of a) m = Math.max(m, Math.abs(v - 128));
    this.level = m / 128;
    return this.level;
  }

  /** Stop recording and return the transcript ('' if nothing recognised). */
  async stop(): Promise<{ text: string; seconds: number; latencyMs: number }> {
    if (!this.recording) return { text: '', seconds: 0, latencyMs: 0 };
    this.recording = false;
    const seconds = (performance.now() - this.startT) / 1000;
    const t0 = performance.now();
    let text = '';
    if (this.mode === 'webspeech' && this.sr) {
      const sr = this.sr;
      await new Promise<void>((res) => {
        sr.onend = () => res();
        sr.stop();
        setTimeout(res, 2500);
      });
      text = this.srText.trim();
    } else {
      const blob = await this.finishRecording();
      if (this.mode === 'vosk' && blob && blob.size > 0) {
        try {
          const r = await fetch(`/api/asr?lang=${this.lang()}`, { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'audio/webm' } });
          const j = await r.json();
          text = (j.text ?? '').trim();
        } catch {
          text = '';
        }
      } else if (this.mode === 'fixture') {
        text = this.fixtureTranscript;
      }
    }
    const latencyMs = performance.now() - t0;
    if (text) this.meter.charge('asr', `asr${reqN++}`, { seconds, latencyMs });
    else this.meter.recordError('asr', latencyMs);
    return { text, seconds, latencyMs };
  }

  private async finishRecording(): Promise<Blob | null> {
    const rec = this.rec;
    if (!rec) return null;
    await new Promise<void>((res) => {
      rec.onstop = () => res();
      rec.stop();
    });
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.audioCtx?.close();
    this.analyser = null;
    this.rec = null;
    return new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' });
  }

  speak(text: string) {
    if (!this.ttsEnabled || !text) return;
    const seconds = Math.max(0.5, text.length / 14);
    if ('speechSynthesis' in window) {
      try {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = BCP47[this.lang()];
        u.rate = 1.1;
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
      } catch {
        /* ignore */
      }
    }
    this.meter.charge('tts', `tts${reqN++}`, { seconds, latencyMs: 0 });
  }
}
