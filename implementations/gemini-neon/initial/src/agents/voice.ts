import type { Language } from '../types/game.ts';

export interface VoiceTranscriptionResult {
  text: string;
  source: 'vosk_api' | 'web_speech' | 'manual';
  audioSeconds: number;
  latencyMs: number;
}

/**
 * Encodes Float32 PCM audio samples into a standard 16-bit mono WAV blob (16kHz)
 * so our local Vosk ASR server can transcribe microphone input directly.
 */
function encodeWav16k(samples: Float32Array, sourceRate: number): Blob {
  const targetRate = 16000;
  const ratio = sourceRate / targetRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const buffer = new ArrayBuffer(44 + outLen * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + outLen * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, outLen * 2, true);

  let offset = 44;
  for (let i = 0; i < outLen; i++) {
    const srcIdx = Math.min(samples.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, samples[srcIdx]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export class VoiceController {
  asrBackendAvailable = false;
  ttsBackendAvailable = false;
  isRecording = false;
  ttsEnabled = false;
  waveformLevel = 0;

  private audioCtx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private recordStartMs = 0;

  async probeBackend(): Promise<void> {
    try {
      const res = await fetch('/api/health', { method: 'GET' });
      if (res.ok) {
        const data = (await res.json()) as { asr?: boolean; tts?: boolean };
        this.asrBackendAvailable = Boolean(data.asr);
        this.ttsBackendAvailable = Boolean(data.tts);
      }
    } catch {
      this.asrBackendAvailable = false;
      this.ttsBackendAvailable = false;
    }
  }

  async startRecording(): Promise<boolean> {
    if (this.isRecording) return false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return false;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AudioCtx();
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }
      const source = this.audioCtx.createMediaStreamSource(this.stream);
      this.processor = this.audioCtx.createScriptProcessor(4096, 1, 1);
      this.chunks = [];
      this.recordStartMs = performance.now();
      this.isRecording = true;

      this.processor.onaudioprocess = (ev) => {
        if (!this.isRecording) return;
        const data = ev.inputBuffer.getChannelData(0);
        this.chunks.push(new Float32Array(data));
        let sum = 0;
        for (let i = 0; i < data.length; i += 8) {
          sum += Math.abs(data[i]);
        }
        this.waveformLevel = Math.min(1, (sum / (data.length / 8)) * 5.5);
      };

      source.connect(this.processor);
      this.processor.connect(this.audioCtx.destination);
      return true;
    } catch {
      this.cleanupRecording();
      return false;
    }
  }

  async stopAndTranscribe(lang: Language): Promise<VoiceTranscriptionResult | null> {
    if (!this.isRecording) return null;
    const sampleRate = this.audioCtx?.sampleRate ?? 48000;
    const durationSec = Math.max(0.2, (performance.now() - this.recordStartMs) / 1000);
    const totalLen = this.chunks.reduce((acc, c) => acc + c.length, 0);
    const merged = new Float32Array(totalLen);
    let pos = 0;
    for (const c of this.chunks) {
      merged.set(c, pos);
      pos += c.length;
    }
    this.cleanupRecording();

    if (totalLen === 0) return null;

    const wavBlob = encodeWav16k(merged, sampleRate);
    const t0 = performance.now();

    // 1) Try local offline Vosk ASR endpoint
    if (this.asrBackendAvailable) {
      try {
        const res = await fetch(`/api/asr?lang=${encodeURIComponent(lang)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'audio/wav' },
          body: wavBlob,
        });
        if (res.ok) {
          const data = (await res.json()) as { text?: string };
          const text = (data.text ?? '').trim();
          return {
            text,
            source: 'vosk_api',
            audioSeconds: Number(durationSec.toFixed(2)),
            latencyMs: Math.round(performance.now() - t0),
          };
        }
      } catch {
        // fall through
      }
    }

    return null;
  }

  /**
   * Browser Web Speech API fallback when running without local Vosk server.
   */
  listenWebSpeech(lang: Language): Promise<VoiceTranscriptionResult | null> {
    return new Promise((resolve) => {
      const SR =
        (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike })
          .webkitSpeechRecognition;
      if (!SR) {
        resolve(null);
        return;
      }
      const rec = new SR();
      rec.lang = lang === 'ru' ? 'ru-RU' : lang === 'it' ? 'it-IT' : 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      const t0 = performance.now();
      this.isRecording = true;
      rec.onresult = (ev) => {
        this.isRecording = false;
        const text = ev.results?.[0]?.[0]?.transcript ?? '';
        resolve({
          text: text.trim(),
          source: 'web_speech',
          audioSeconds: Number(((performance.now() - t0) / 1000).toFixed(2)),
          latencyMs: Math.round(performance.now() - t0),
        });
      };
      rec.onerror = () => {
        this.isRecording = false;
        resolve(null);
      };
      rec.onend = () => {
        this.isRecording = false;
      };
      try {
        rec.start();
      } catch {
        this.isRecording = false;
        resolve(null);
      }
    });
  }

  async speak(text: string, lang: Language): Promise<{ seconds: number; latencyMs: number; ok: boolean }> {
    if (!this.ttsEnabled || !text.trim()) return { seconds: 0, latencyMs: 0, ok: false };
    const t0 = performance.now();
    const estSeconds = Math.max(0.8, Number((text.length / 15).toFixed(2)));

    if (this.ttsBackendAvailable) {
      try {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, lang }),
        });
        if (res.ok) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          audio.onended = () => URL.revokeObjectURL(url);
          audio.play().catch(() => {});
          return { seconds: estSeconds, latencyMs: Math.round(performance.now() - t0), ok: true };
        }
      } catch {
        // fallback below
      }
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = lang === 'ru' ? 'ru-RU' : lang === 'it' ? 'it-IT' : 'en-US';
        window.speechSynthesis.speak(utter);
        return { seconds: estSeconds, latencyMs: Math.round(performance.now() - t0), ok: true };
      } catch {
        return { seconds: 0, latencyMs: 0, ok: false };
      }
    }
    return { seconds: 0, latencyMs: 0, ok: false };
  }

  private cleanupRecording(): void {
    this.isRecording = false;
    this.waveformLevel = 0;
    if (this.processor) {
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((tr) => tr.stop());
      this.stream = null;
    }
    this.chunks = [];
  }
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
