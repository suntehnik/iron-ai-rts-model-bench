// Short synthesized effects. No audio context is created before user interaction.
export class Effects {
  enabled = true;
  last = -1;
  start() {
    if (!this.enabled || typeof AudioContext === 'undefined') return;
    this.ac ??= new AudioContext();
    if (this.ac.state === 'suspended') this.ac.resume().catch(() => {});
  }
  note(start, end, seconds, volume, kind = 'sine', delay = 0) {
    if (!this.enabled || this.ac?.state !== 'running') return;
    const ac = this.ac,
      t = ac.currentTime + delay,
      source = ac.createOscillator(),
      amp = ac.createGain();
    source.type = kind;
    source.frequency.setValueAtTime(start, t);
    source.frequency.exponentialRampToValueAtTime(end, t + seconds);
    amp.gain.setValueAtTime(0.00001, t);
    amp.gain.exponentialRampToValueAtTime(volume, t + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.00001, t + seconds);
    source.connect(amp);
    amp.connect(ac.destination);
    source.start(t);
    source.stop(t + seconds + 0.01);
  }
  confirm() {
    this.note(450, 530, 0.13, 0.06);
    this.note(740, 870, 0.16, 0.05, 'sine', 0.075);
  }
  play(m, quiet) {
    if (m.tick === this.last) return;
    const prev = this.last;
    this.last = m.tick;
    if (quiet || !this.enabled || !this.ac) return;
    const events = m.fx.filter(
      (f) => f.t > prev * 0.05 && (!m.level || m.spectate || !f.side || m.sides[0].seen.has(f.id)),
    );
    if (events.some((f) => f.type === 'boom')) {
      this.note(159, 29, 0.59, 0.22, 'triangle');
      this.note(90, 27, 0.73, 0.11, 'sawtooth', 0.04);
    }
    const fire = events.find((f) => f.type === 'shot');
    if (fire) this.note(fire.side ? 314 : 580, fire.side ? 41 : 130, 0.155, 0.046, 'triangle');
    if (events.some((f) => f.type === 'spawn' && !f.side)) this.note(213, 430, 0.18, 0.036);
  }
}
