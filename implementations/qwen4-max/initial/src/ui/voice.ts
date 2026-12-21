/** Microphone capture -> 16 kHz PCM -> WebSocket -> offline Vosk ASR server. */
export interface VoiceHandlers {
  onPartial(text: string): void;
  onFinal(text: string): void;
  onState(state: 'idle' | 'listening' | 'error', detail?: string): void;
  onLevel(level: number): void;
}

export class Voice {
  private ws: WebSocket | null = null;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private proc: ScriptProcessorNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  active = false;

  constructor(private url: string, private h: VoiceHandlers, private lang = 'ru') {}

  setLang(l: string) { this.lang = l; }

  async toggle() {
    if (this.active) { this.stop(); return; }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      this.h.onState('error', 'mic');
      return;
    }
    this.ctx = new AudioContext();
    await this.ctx.resume();
    const rate = this.ctx.sampleRate;
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.proc = this.ctx.createScriptProcessor(4096, 1, 1);
    const ws = new WebSocket(`${this.url}?lang=${this.lang}`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => { this.active = true; this.h.onState('listening'); };
    ws.onerror = () => { this.stop(); this.h.onState('error', 'asr'); };
    ws.onclose = () => { if (this.active) { this.h.onState('idle'); this.stop(); } };
    ws.onmessage = ev => {
      try {
        const m = JSON.parse(ev.data);
        if (m.partial) this.h.onPartial(m.partial);
        if (m.text !== undefined) {
          const text = (m.text || m.free || '').trim();
          if (text) this.h.onFinal(text);
          this.stop();
        }
      } catch { /* ignore */ }
    };
    let carry: number[] = [];
    this.proc.onaudioprocess = ev => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const input = ev.inputBuffer.getChannelData(0);
      // level meter
      let sum = 0;
      for (let i = 0; i < input.length; i += 32) sum += input[i] * input[i];
      this.h.onLevel(Math.min(1, Math.sqrt(sum / (input.length / 32)) * 6));
      // downsample to 16k
      const ratio = rate / 16000;
      const outLen = Math.floor(input.length / ratio);
      const out = new Int16Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const pos = i * ratio;
        const i0 = Math.floor(pos);
        const frac = pos - i0;
        const s = input[i0] * (1 - frac) + (input[i0 + 1] ?? input[i0]) * frac;
        out[i] = Math.max(-32768, Math.min(32767, Math.round(s * 32767)));
      }
      this.ws.send(out.buffer);
    };
    this.src.connect(this.proc);
    this.proc.connect(this.ctx.destination);
  }

  stop() {
    this.active = false;
    try { this.proc?.disconnect(); this.src?.disconnect(); } catch { /* */ }
    this.proc = null; this.src = null;
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    if (this.ws) { const ws = this.ws; this.ws = null; try { ws.close(); } catch { /* */ } }
    this.h.onState('idle');
  }
}
