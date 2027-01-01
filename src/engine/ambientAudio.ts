/**
 * Gentle procedural music-box & warm pad soundtrack built with Web Audio API.
 * Plays softly in sync with the bouquet animation without bundling external MP3 files.
 */
const CHORD_PROGRESSION = [
  // Fmaj7
  [174.61, 220.0, 261.63, 329.63, 440.0, 523.25],
  // Cmaj7
  [130.81, 196.0, 246.94, 329.63, 392.0, 493.88],
  // Dm7
  [146.83, 220.0, 261.63, 349.23, 440.0, 523.25],
  // Bbmaj7
  [116.54, 174.61, 220.0, 293.66, 349.23, 440.0],
];

const ARPEGGIO_STEPS = [2, 3, 4, 5, 4, 3, 4, 2];

export class AmbientBouquetAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private timer: number | null = null;
  private step = 0;
  private playing = false;
  private muted = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.28;
      this.masterGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private playNote(freq: number, duration: number, volume: number, isPad = false) {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    if (isPad) {
      osc.type = 'sine';
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(volume, now + 0.85);
      env.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    } else {
      osc.type = 'triangle';
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(volume, now + 0.04);
      env.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    }

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = isPad ? 520 : 1800;

    osc.frequency.setValueAtTime(freq, now);
    osc.connect(filter);
    filter.connect(env);
    env.connect(master);

    osc.start(now);
    osc.stop(now + duration + 0.05);
  }

  private tick() {
    if (!this.playing || !this.ctx) return;

    const barIndex = Math.floor(this.step / ARPEGGIO_STEPS.length) % CHORD_PROGRESSION.length;
    const noteInBar = this.step % ARPEGGIO_STEPS.length;
    const chord = CHORD_PROGRESSION[barIndex];

    // Warm root + fifth pad on beat 1 of each measure
    if (noteInBar === 0) {
      this.playNote(chord[0], 4.8, 0.22, true);
      this.playNote(chord[1], 4.6, 0.14, true);
    }

    // Soft music-box chime arpeggio
    const freq = chord[ARPEGGIO_STEPS[noteInBar]];
    if (freq) {
      const accent = noteInBar === 0 || noteInBar === 3 ? 0.18 : 0.12;
      this.playNote(freq, 2.3, accent, false);
    }

    this.step += 1;
  }

  start() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (this.playing) return;
    this.playing = true;
    this.tick();
    this.timer = window.setInterval(() => this.tick(), 620);
  }

  restart() {
    this.step = 0;
    this.start();
  }

  pause() {
    this.playing = false;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.28, this.ctx.currentTime, 0.06);
    }
  }

  dispose() {
    this.pause();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
