import { AICoinLedger } from './aiEconomy.ts';
import type { Lang } from '../engine/types.ts';

export class OfflineSpeechClient {
  private recording = false;
  private activeRecorder: MediaRecorder | null = null;
  private currentLevel = 0;
  private reqSeq = 1;
  public ttsEnabled = true;

  isRecording(): boolean {
    return this.recording;
  }

  getAudioLevel(): number {
    return this.currentLevel;
  }

  async recordVoiceClip(
    maxDurationMs = 3200,
    onLevel?: (rms: number) => void
  ): Promise<{ blob: Blob; ext: string }> {
    if (this.recording) {
      this.stopRecordingEarly();
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.recording = true;

    // Optional live analyser for waveform UI animation
    let audioCtx: AudioContext | null = null;
    let levelTimer: number | null = null;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      const src = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      levelTimer = window.setInterval(() => {
        if (!this.recording) return;
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.min(1, Math.sqrt(sum / buf.length) * 4.5);
        this.currentLevel = rms;
        if (onLevel) onLevel(rms);
      }, 60);
    } catch {
      // Waveform fallback animation if AudioContext unavailable
    }

    const mimeCandidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
    ];
    const chosenMime =
      mimeCandidates.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) || '';

    const recorder = chosenMime
      ? new MediaRecorder(stream, { mimeType: chosenMime })
      : new MediaRecorder(stream);
    this.activeRecorder = recorder;
    const parts: BlobPart[] = [];

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        parts.push(ev.data);
      }
    };

    return new Promise<{ blob: Blob; ext: string }>((resolve) => {
      let finished = false;
      const cleanup = () => {
        if (finished) return;
        finished = true;
        this.recording = false;
        this.currentLevel = 0;
        this.activeRecorder = null;
        if (levelTimer !== null) clearInterval(levelTimer);
        stream.getTracks().forEach((t) => t.stop());
        if (audioCtx) audioCtx.close().catch(() => {});
        const ext = chosenMime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(parts, { type: chosenMime || 'audio/webm' });
        resolve({ blob, ext });
      };

      recorder.onstop = cleanup;
      recorder.start(150);

      setTimeout(() => {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        } else {
          cleanup();
        }
      }, maxDurationMs);
    });
  }

  stopRecordingEarly(): void {
    if (this.activeRecorder && this.activeRecorder.state !== 'inactive') {
      this.activeRecorder.stop();
    }
  }

  async transcribeBlob(
    audio: { blob: Blob; ext: string },
    lang: Lang,
    ledger: AICoinLedger
  ): Promise<{ ok: boolean; text: string; durationSec: number; latencyMs: number; error?: string }> {
    if (!ledger.canSpendMore()) {
      return { ok: false, text: '', durationSec: 0, latencyMs: 0, error: 'AI_LIMIT_EXHAUSTED' };
    }
    const t0 = performance.now();
    const res = await fetch(
      `/api/asr?lang=${encodeURIComponent(lang)}&ext=${encodeURIComponent(audio.ext)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': audio.blob.type || 'application/octet-stream' },
        body: audio.blob,
      }
    );
    const data = await res.json();
    const latencyMs = Number((performance.now() - t0).toFixed(1));
    if (!res.ok || !data.ok) {
      ledger.recordAudioCall({
        service: 'asr',
        requestId: `asr_err_${this.reqSeq++}`,
        durationSec: 0,
        latencyMs,
        failed: true,
      });
      return { ok: false, text: '', durationSec: 0, latencyMs, error: data.error || 'ASR failed' };
    }

    ledger.recordAudioCall({
      service: 'asr',
      requestId: `asr_${this.reqSeq++}`,
      durationSec: Number(data.durationSec || 1.5),
      latencyMs: Number(data.latencyMs || latencyMs),
    });

    return {
      ok: true,
      text: String(data.text || '').trim(),
      durationSec: Number(data.durationSec || 1.5),
      latencyMs: Number(data.latencyMs || latencyMs),
    };
  }

  async speakReply(text: string, lang: Lang, ledger: AICoinLedger): Promise<void> {
    if (!this.ttsEnabled || !text.trim() || !ledger.canSpendMore()) return;
    const t0 = performance.now();
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, lang }),
      });
      if (!res.ok) return;
      const durationSec = Number(res.headers.get('X-TTS-Duration-Sec') || '1.8');
      const latencyMs = Number(
        res.headers.get('X-TTS-Latency-Ms') || (performance.now() - t0).toFixed(1)
      );
      const buf = await res.arrayBuffer();
      ledger.recordAudioCall({
        service: 'tts',
        requestId: `tts_${this.reqSeq++}`,
        durationSec,
        latencyMs,
      });
      const blob = new Blob([buf], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.volume = 0.7;
      audio.onended = () => URL.revokeObjectURL(url);
      audio.onerror = () => URL.revokeObjectURL(url);
      await audio.play().catch(() => URL.revokeObjectURL(url));
    } catch {
      // Non-fatal in silent/headless environments
    }
  }
}
