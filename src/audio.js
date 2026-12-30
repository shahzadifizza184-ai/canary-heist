/** Optional synthesized arcade sound effects via Web Audio API (no external assets). */
export class Sound {
  constructor() {
    this.enabled = false;
    this.ctx = null;
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.ensure();
    return this.enabled;
  }

  ensure() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  tone(freq, duration = 0.09, type = 'square', gain = 0.045, delay = 0) {
    if (!this.enabled) return;
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    amp.gain.setValueAtTime(gain, t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(amp).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + duration + 0.01);
  }

  select() { this.tone(520, 0.04, 'triangle', 0.03); }
  forge() { this.tone(440, 0.08, 'square', 0.04); this.tone(660, 0.11, 'square', 0.04, 0.08); }
  alarm() { this.tone(220, 0.16, 'sawtooth', 0.06); this.tone(165, 0.22, 'sawtooth', 0.06, 0.16); }
  decoy() { this.tone(300, 0.12, 'sawtooth', 0.05); this.tone(190, 0.16, 'sawtooth', 0.05, 0.1); }
  softFail() { this.tone(360, 0.07, 'triangle', 0.04); this.tone(270, 0.09, 'triangle', 0.04, 0.08); }
  end(win) {
    if (win) { this.tone(523, 0.12, 'triangle', 0.05); this.tone(659, 0.12, 'triangle', 0.05, 0.12); this.tone(784, 0.2, 'triangle', 0.05, 0.24); }
    else { this.tone(330, 0.14, 'sawtooth', 0.05); this.tone(247, 0.2, 'sawtooth', 0.05, 0.14); this.tone(185, 0.3, 'sawtooth', 0.05, 0.3); }
  }
}
