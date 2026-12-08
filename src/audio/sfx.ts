// Every sound in the game is synthesized with WebAudio — no asset files.

export type SfxName =
  | 'jump'
  | 'doubleJump'
  | 'land'
  | 'pound'
  | 'chew'
  | 'chewDone'
  | 'hackKey'
  | 'hackOk'
  | 'hackFail'
  | 'blow'
  | 'pop'
  | 'pickup'
  | 'checkpoint'
  | 'lever'
  | 'door'
  | 'knock'
  | 'bossHit'
  | 'slam'
  | 'echo'
  | 'steam'
  | 'victory'
  | 'melt'
  | 'badge'
  | 'swap'
  | 'ui'
  | 'boost'
  | 'splash'
  | 'countdown'
  | 'go'
  | 'whoosh'
  | 'tick';

class Sfx {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  musicGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private loops = new Map<string, { src: AudioBufferSourceNode; gain: GainNode }>();
  volume = 0.6;
  musicVolume = 0.22;
  private musicTimer: number | null = null;
  private musicStep = 0;
  private musicNext = 0;

  /** Must be called from a user gesture. */
  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicVolume;
      this.musicGain.connect(this.master);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0): void {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noise(dur: number, vol: number, filter: BiquadFilterType, freq: number, q = 1, delay = 0, freqEnd?: number): void {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = filter;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  play(name: SfxName, vol = 1): void {
    if (!this.ctx || !this.master || vol <= 0.01) return;
    const v = vol;
    switch (name) {
      case 'jump':
        this.tone('sine', 380, 720, 0.14, 0.25 * v);
        break;
      case 'doubleJump':
        this.tone('sine', 520, 1040, 0.14, 0.22 * v);
        this.tone('triangle', 780, 1300, 0.1, 0.1 * v, 0.03);
        break;
      case 'land':
        this.noise(0.08, 0.18 * v, 'lowpass', 600);
        break;
      case 'pound':
        this.tone('sine', 160, 40, 0.35, 0.6 * v);
        this.noise(0.3, 0.35 * v, 'lowpass', 400);
        break;
      case 'chew':
        this.noise(0.05, 0.25 * v, 'bandpass', 2500 + Math.random() * 1500, 3);
        break;
      case 'chewDone':
        this.noise(0.25, 0.3 * v, 'bandpass', 1800, 1);
        this.tone('square', 300, 200, 0.12, 0.06 * v);
        break;
      case 'hackKey':
        this.tone('square', 880 + Math.random() * 200, 880, 0.06, 0.08 * v);
        break;
      case 'hackOk':
        [660, 880, 1320].forEach((f, i) => this.tone('square', f, f, 0.09, 0.08 * v, i * 0.07));
        break;
      case 'whoosh':
        this.noise(0.7, 0.22 * v, 'bandpass', 500, 0.8, 0, 2400);
        break;
      case 'tick':
        this.tone('square', 1400, 1400, 0.04, 0.06 * v);
        break;
      case 'hackFail':
        this.tone('sawtooth', 180, 90, 0.3, 0.12 * v);
        break;
      case 'blow':
        this.tone('sine', 200, 500, 0.3, 0.15 * v);
        this.noise(0.25, 0.1 * v, 'highpass', 3000);
        break;
      case 'pop':
        this.tone('sine', 900, 300, 0.06, 0.25 * v);
        break;
      case 'pickup':
        [523, 659, 784, 1046].forEach((f, i) => this.tone('triangle', f, f, 0.12, 0.15 * v, i * 0.06));
        break;
      case 'badge':
        [784, 988, 1175, 1568].forEach((f, i) => this.tone('sine', f, f, 0.16, 0.16 * v, i * 0.05));
        break;
      case 'checkpoint':
        [392, 494, 587].forEach((f) => this.tone('triangle', f, f * 1.002, 0.6, 0.1 * v));
        this.tone('sine', 784, 784, 0.4, 0.08 * v, 0.15);
        break;
      case 'lever':
        this.noise(0.05, 0.3 * v, 'bandpass', 1200, 4);
        this.tone('square', 140, 100, 0.08, 0.1 * v, 0.05);
        break;
      case 'door':
        this.noise(0.6, 0.2 * v, 'lowpass', 300, 1, 0, 120);
        break;
      case 'knock':
        this.tone('sine', 600, 120, 0.5, 0.25 * v);
        break;
      case 'bossHit':
        this.tone('sawtooth', 220, 55, 0.6, 0.25 * v);
        this.noise(0.6, 0.3 * v, 'lowpass', 2000, 1, 0, 200);
        break;
      case 'slam':
        this.tone('sine', 90, 30, 0.4, 0.6 * v);
        this.noise(0.25, 0.4 * v, 'lowpass', 900);
        break;
      case 'echo':
        this.tone('sine', 440, 440, 0.12, 0.12 * v);
        this.tone('sine', 660, 660, 0.12, 0.12 * v, 0.14);
        break;
      case 'steam':
        this.noise(0.9, 0.18 * v, 'highpass', 2500, 1, 0, 6000);
        break;
      case 'victory':
        [523, 659, 784, 1046, 784, 1046, 1318].forEach((f, i) => this.tone('triangle', f, f, 0.22, 0.14 * v, i * 0.12));
        break;
      case 'melt':
        this.noise(0.5, 0.2 * v, 'bandpass', 900, 2, 0, 300);
        break;
      case 'swap':
        this.tone('triangle', 500, 900, 0.1, 0.12 * v);
        this.tone('triangle', 900, 500, 0.1, 0.12 * v, 0.08);
        break;
      case 'ui':
        this.tone('sine', 700, 700, 0.05, 0.1 * v);
        break;
      case 'boost':
        this.tone('sine', 300, 1200, 0.3, 0.25 * v);
        break;
      case 'splash':
        this.noise(0.4, 0.3 * v, 'bandpass', 800, 1, 0, 300);
        break;
      case 'countdown':
        this.tone('square', 600, 600, 0.12, 0.08 * v);
        break;
      case 'go':
        this.tone('square', 900, 900, 0.3, 0.1 * v);
        break;
    }
  }

  /** Start/stop looping noise (sizzle, spray) keyed by a string. */
  loop(key: string, on: boolean, kind: 'sizzle' | 'spray' | 'river' = 'sizzle', vol = 1): void {
    if (!this.ctx || !this.master) return;
    const existing = this.loops.get(key);
    if (on && existing) {
      existing.gain.gain.setTargetAtTime(this.loopVol(kind) * vol, this.ctx.currentTime, 0.05);
      return;
    }
    if (!on) {
      if (existing) {
        existing.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
        existing.src.stop(this.ctx.currentTime + 0.3);
        this.loops.delete(key);
      }
      return;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = kind === 'river' ? 'lowpass' : 'bandpass';
    f.frequency.value = kind === 'sizzle' ? 3500 : kind === 'spray' ? 6000 : 500;
    f.Q.value = kind === 'river' ? 0.7 : 0.8;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(this.loopVol(kind) * vol, this.ctx.currentTime, 0.05);
    src.connect(f).connect(g).connect(this.master);
    src.start();
    this.loops.set(key, { src, gain: g });
  }

  private loopVol(kind: string): number {
    return kind === 'sizzle' ? 0.12 : kind === 'spray' ? 0.08 : 0.05;
  }

  stopAllLoops(): void {
    for (const k of [...this.loops.keys()]) this.loop(k, false);
  }

  // ---- A tiny lo-fi music loop: soft chords + bass, scheduled ahead. ----
  startMusic(): void {
    if (!this.ctx || this.musicTimer !== null) return;
    this.musicNext = this.ctx.currentTime + 0.1;
    this.musicStep = 0;
    this.musicTimer = window.setInterval(() => this.scheduleMusic(), 100);
  }

  stopMusic(): void {
    if (this.musicTimer !== null) clearInterval(this.musicTimer);
    this.musicTimer = null;
  }

  setMusicVolume(v: number): void {
    this.musicVolume = v;
    if (this.musicGain) this.musicGain.gain.value = v;
  }

  private scheduleMusic(): void {
    const c = this.ctx!;
    const beat = 60 / 84 / 2; // eighth notes at 84 bpm
    // Fmaj7 → Em7 → Dm7 → Cmaj7: a slow, cozy descending loop.
    const chords = [
      [53, 57, 60, 64],
      [52, 55, 59, 62],
      [50, 53, 57, 60],
      [48, 52, 55, 59],
    ];
    const melody = [72, 0, 69, 0, 67, 69, 0, 64, 0, 0, 67, 0, 65, 0, 64, 0];
    while (this.musicNext < c.currentTime + 0.4) {
      const t = this.musicNext;
      const bar = Math.floor(this.musicStep / 16) % 4;
      const step = this.musicStep % 16;
      const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
      if (step === 0) for (const n of chords[bar]) this.musicNote('triangle', midi(n), t, beat * 15, 0.05);
      if (step % 4 === 0) this.musicNote('sine', midi(chords[bar][0] - 12), t, beat * 3, 0.16);
      const mel = melody[(step + bar * 3) % 16];
      if (mel && bar % 2 === 1) this.musicNote('sine', midi(mel), t, beat * 1.5, 0.05);
      if (step % 2 === 1) this.musicHat(t);
      this.musicNext += beat;
      this.musicStep++;
    }
  }

  private musicNote(type: OscillatorType, f: number, t: number, dur: number, vol: number): void {
    const c = this.ctx!;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.musicGain!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private musicHat(t: number): void {
    const c = this.ctx!;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 8000;
    const g = c.createGain();
    g.gain.setValueAtTime(0.02, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    src.connect(f).connect(g).connect(this.musicGain!);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.06);
  }
}

export const sfx = new Sfx();
