// Synthesised battle sounds (no audio files) and the agents' spoken replies.
import type { GameEvent } from '../sim/types.ts';
import type { Lang } from '../i18n/index.ts';

export class Audio {
  muted = false;
  voiceOut = false;
  private ctx: AudioContext | null = null;
  private last: Record<string, number> = {};
  private noise: AudioBuffer | null = null;

  /** browsers only allow sound after a gesture */
  unlock() {
    if (this.ctx) return;
    try {
      this.ctx = new AudioContext();
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch {
      this.ctx = null;
    }
  }

  private gate(key: string, gap: number): AudioContext | null {
    const c = this.ctx;
    if (!c || this.muted || c.currentTime - (this.last[key] ?? -1) < gap) return null;
    this.last[key] = c.currentTime;
    return c;
  }

  private tone(c: AudioContext, type: OscillatorType, from: number, to: number, dur: number, gain: number) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, c.currentTime);
    o.frequency.exponentialRampToValueAtTime(to, c.currentTime + dur);
    g.gain.setValueAtTime(gain, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    o.connect(g).connect(c.destination);
    o.start();
    o.stop(c.currentTime + dur);
  }

  private hiss(c: AudioContext, freq: number, dur: number, gain: number) {
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    s.connect(f).connect(g).connect(c.destination);
    s.start();
    s.stop(c.currentTime + dur);
  }

  events(list: GameEvent[]) {
    for (const e of list) {
      let c: AudioContext | null;
      if (e.type === 'shot') {
        if (e.weapon === 'mg' && (c = this.gate('mg', 0.09))) this.hiss(c, 2600, 0.05, 0.035);
        else if (e.weapon !== 'mg' && (c = this.gate('gun', 0.12))) {
          this.tone(c, 'square', 220, 60, 0.12, 0.035);
          this.hiss(c, 1400, 0.14, 0.05);
        }
      } else if (e.type === 'death' && (c = this.gate('boom', 0.14))) this.hiss(c, 600, 0.5, 0.11);
      else if (e.type === 'buildingDown' && (c = this.gate('crash', 0.3))) this.hiss(c, 350, 1.4, 0.25);
      else if (e.type === 'built' && (c = this.gate('built', 0.3))) this.tone(c, 'triangle', 500, 900, 0.3, 0.07);
    }
  }

  blip(kind: 'ok' | 'ask' | 'bad') {
    const c = this.gate('blip', 0.1);
    if (!c) return;
    const f = kind === 'ok' ? [660, 990] : kind === 'ask' ? [520, 700] : [300, 180];
    this.tone(c, 'sine', f[0], f[1], 0.16, 0.06);
  }

  /** Speaks a reply; reports the spoken duration so that it can be metered. */
  speak(text: string, lang: Lang, done: (seconds: number) => void) {
    if (!this.voiceOut || this.muted || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text.slice(0, 240));
    u.lang = { ru: 'ru-RU', en: 'en-US', it: 'it-IT' }[lang];
    u.rate = 1.1;
    let started = 0;
    u.onstart = () => (started = performance.now());
    u.onend = () => {
      if (started) done((performance.now() - started) / 1000);
    };
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }
}
