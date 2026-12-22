/** Синтезированные звуки: файлов нет, всё собирается в WebAudio. */
export class Sound {
  volume = 0.5; private ctx: AudioContext | null = null; private out: GainNode | null = null; private noise: AudioBuffer | null = null; private last = new Map<string, number>(); private live = 0;
  /** Браузер разрешает звук только после жеста пользователя. */
  unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    try {
      const c = this.ctx = new AudioContext(), comp = c.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 7;
      this.out = c.createGain(); this.out.gain.value = this.volume * 0.7; this.out.connect(comp).connect(c.destination);
      this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    } catch { this.ctx = null; }
  }
  setVolume(v: number): void { this.volume = v; if (this.out) this.out.gain.value = v * 0.7; }
  private go(dur: number, gain: number, pan: number, build: (c: AudioContext, g: GainNode, t: number) => AudioScheduledSourceNode): void {
    const c = this.ctx; if (!c || !this.out || this.live > 26 || gain < 0.01) return;
    const t = c.currentTime, g = c.createGain(), p = c.createStereoPanner(); p.pan.value = Math.max(-0.8, Math.min(0.8, pan));
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); g.connect(p).connect(this.out);
    const s = build(c, g, t); this.live++; s.onended = () => { this.live--; g.disconnect(); p.disconnect(); }; if (s instanceof AudioBufferSourceNode) s.start(t, Math.random() * 0.5); else s.start(t); s.stop(t + dur);
  }
  private nz(dur: number, gain: number, pan: number, type: BiquadFilterType, f0: number, f1: number): void { this.go(dur, gain, pan, (c, g, t) => { const s = c.createBufferSource(), f = c.createBiquadFilter(); s.buffer = this.noise; s.loop = true; f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur); s.connect(f).connect(g); return s; }); }
  private tone(dur: number, gain: number, pan: number, type: OscillatorType, f0: number, f1: number): void { this.go(dur, gain, pan, (c, g, t) => { const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur); o.connect(g); return o; }); }
  /** near — близость к центру экрана 0..1. */
  battle(k: string, near: number, pan: number, big: boolean): void {
    const now = performance.now(), gap = k.startsWith('shot') || k.startsWith('hit') ? 45 : 70; if (now - (this.last.get(k) ?? 0) < gap || near <= 0.02) return; this.last.set(k, now);
    const v = near * near * 0.55, r = 0.9 + Math.random() * 0.2;
    switch (k) {
      case 'shot:bullet': this.nz(0.06, v * 0.35, pan, 'bandpass', 1900 * r, 700); break;
      case 'shot:flame': this.nz(0.22, v * 0.3, pan, 'lowpass', 900 * r, 260); break;
      case 'shot:beam': this.tone(0.13, v * 0.16, pan, 'sawtooth', 1700 * r, 480); break;
      case 'shot:rail': this.tone(0.3, v * 0.3, pan, 'sawtooth', 2600 * r, 90); this.nz(0.22, v * 0.5, pan, 'highpass', 2400, 600); break;
      case 'shot:plasma': this.tone(0.24, v * 0.3, pan, 'square', 520 * r, 120); break;
      case 'shot:shell': this.nz(big ? 0.3 : 0.2, v * 0.75, pan, 'lowpass', 1500 * r, 130); this.tone(0.16, v * 0.6, pan, 'sine', 150 * r, 45); break;
      case 'shot:arc': this.nz(0.35, v * 0.8, pan, 'lowpass', 700 * r, 90); this.tone(0.3, v * 0.7, pan, 'sine', 105 * r, 38); break;
      case 'hit:bullet': this.nz(0.04, v * 0.14, pan, 'highpass', 3600 * r, 2200); break;
      case 'death': this.nz(big ? 0.9 : 0.55, v * 1.1, pan, 'lowpass', 1100 * r, 70); this.tone(0.4, v * 0.9, pan, 'sine', 110 * r, 30); break;
      case 'collapse': this.nz(1.8, v * 1.5, pan, 'lowpass', 900, 50); this.tone(1.1, v, pan, 'sine', 85, 24); break;
      default: this.nz(0.28, v * 0.6, pan, 'lowpass', 1300 * r, 90);
    }
  }
  ui(k: 'click' | 'ok' | 'warn' | 'mic' | 'win' | 'lose' | 'done'): void {
    const seq = { click: [[620, 0.05]], ok: [[520, 0.08], [780, 0.12]], warn: [[330, 0.12], [260, 0.16]], mic: [[700, 0.06], [940, 0.08]], done: [[660, 0.07], [880, 0.07], [1180, 0.12]], win: [[523, 0.16], [659, 0.16], [784, 0.16], [1047, 0.4]], lose: [[392, 0.22], [330, 0.22], [262, 0.5]] }[k];
    let t = 0; for (const [f, d] of seq) { setTimeout(() => this.tone(d! * 1.6, 0.13, 0, 'triangle', f!, f! * 0.98), t); t += d! * 900; }
  }
}
