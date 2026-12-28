import { CultureId } from '../types.ts';
import type { DiscoveryPayload, TransportMode } from '../types.ts';

const MOVE_MIN_INTERVAL_MS: Record<TransportMode, number> = {
  ship: 260,
  canoe: 220,
  land: 175,
};

const PENTATONIC_HZ = {
  D4: 293.66,
  E4: 329.63,
  Fs4: 369.99,
  A4: 440.0,
  B4: 493.88,
  D5: 587.33,
  E5: 659.25,
  Fs5: 739.99,
  A5: 880.0,
} as const;

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  if (typeof window.AudioContext === 'function') return window.AudioContext;
  const legacy = (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  return typeof legacy === 'function' ? legacy : null;
}

/**
 * Pure procedural WebAudio synthesizer for maritime ambience, parchment UI
 * textures, movement taps, pentatonic discovery chimes, and hazard brass cues.
 */
export class AudioSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private ambientSource: AudioBufferSourceNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private ambientGain: GainNode | null = null;
  private lfoFilter: OscillatorNode | null = null;
  private lfoFilterGain: GainNode | null = null;
  private lfoGain: OscillatorNode | null = null;
  private lfoGainDepth: GainNode | null = null;

  private muted = false;
  private disposed = false;
  private lastMoveMs = 0;

  /** Lazily create or resume the AudioContext on first user gesture. */
  public unlock(): void {
    if (this.disposed) return;

    if (!this.ctx) {
      const Ctor = getAudioContextCtor();
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.72;
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer(this.ctx, 4.0);
        this.startAmbientBed();
      } catch {
        this.ctx = null;
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // Browser autoplay policy may defer resume until a stronger gesture.
      });
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, now, 0.045);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public playMoveStep(mode: TransportMode): void {
    if (this.muted || this.disposed) return;
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') return;

    const nowMs = performance.now();
    const minInterval = MOVE_MIN_INTERVAL_MS[mode];
    if (nowMs - this.lastMoveMs < minInterval) return;
    this.lastMoveMs = nowMs;

    const t = ctx.currentTime;
    const jitter = 0.92 + Math.random() * 0.16;

    if (mode === 'ship') {
      // Soft hull water-lap + faint low timber creak
      this.playNoiseBurst(t, 0.14, 290 * jitter, 1.4, 'bandpass', 0.055);
      this.playTone(t, 108 * jitter, 72 * jitter, 0.13, 'triangle', 0.045);
    } else if (mode === 'canoe') {
      // Gentle paddle dip
      this.playNoiseBurst(t, 0.11, 560 * jitter, 1.8, 'bandpass', 0.05);
      this.playTone(t, 220 * jitter, 155 * jitter, 0.09, 'sine', 0.032);
    } else {
      // Soft warm wood/earth footstep tap
      this.playNoiseBurst(t, 0.055, 360 * jitter, 0.9, 'lowpass', 0.05);
      this.playTone(t, 148 * jitter, 78 * jitter, 0.07, 'triangle', 0.06);
    }
  }

  public playMapToggle(isWorldMap: boolean): void {
    if (this.muted || this.disposed) return;
    const ctx = this.ctx;
    const noise = this.noiseBuffer;
    const master = this.masterGain;
    if (!ctx || !noise || !master || ctx.state !== 'running') return;

    const t = ctx.currentTime;

    // Two layered filtered-noise sweeps evoke crisp parchment unfolding/rolling.
    const src = ctx.createBufferSource();
    src.buffer = noise;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.6;
    const startFreq = isWorldMap ? 1200 : 2800;
    const endFreq = isWorldMap ? 2900 : 1050;
    filter.frequency.setValueAtTime(startFreq, t);
    filter.frequency.exponentialRampToValueAtTime(endFreq, t + 0.18);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.16, t + 0.028);
    env.gain.exponentialRampToValueAtTime(0.04, t + 0.1);
    env.gain.linearRampToValueAtTime(0.11, t + 0.13);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);

    src.connect(filter);
    filter.connect(env);
    env.connect(master);

    src.start(t, Math.random() * 2.5, 0.26);
    src.stop(t + 0.26);

    // Subtle crisp paper-edge snap
    this.playNoiseBurst(t + 0.015, 0.045, isWorldMap ? 3400 : 2400, 2.2, 'highpass', 0.035);
  }

  public playDiscovery(kind: DiscoveryPayload['kind']): void {
    if (this.muted || this.disposed) return;
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') return;

    const t = ctx.currentTime;

    switch (kind) {
      case 'village':
        this.playChimeSequence(t, [
          { freq: PENTATONIC_HZ.D4, delay: 0, dur: 0.65, gain: 0.11 },
          { freq: PENTATONIC_HZ.Fs4, delay: 0.11, dur: 0.72, gain: 0.12 },
          { freq: PENTATONIC_HZ.A4, delay: 0.22, dur: 0.95, gain: 0.14 },
        ]);
        break;

      case 'river_mouth':
      case 'river_source':
        this.playChimeSequence(t, [
          { freq: PENTATONIC_HZ.E4, delay: 0, dur: 0.6, gain: 0.1 },
          { freq: PENTATONIC_HZ.A4, delay: 0.09, dur: 0.65, gain: 0.11 },
          { freq: PENTATONIC_HZ.B4, delay: 0.18, dur: 0.7, gain: 0.11 },
          { freq: PENTATONIC_HZ.E5, delay: 0.28, dur: 1.05, gain: 0.12 },
        ]);
        break;

      case 'mine':
        this.playChimeSequence(t, [
          { freq: PENTATONIC_HZ.Fs4, delay: 0, dur: 0.55, gain: 0.11 },
          { freq: PENTATONIC_HZ.A4, delay: 0.08, dur: 0.65, gain: 0.12 },
          { freq: PENTATONIC_HZ.D5, delay: 0.16, dur: 0.85, gain: 0.13 },
          { freq: PENTATONIC_HZ.Fs5, delay: 0.25, dur: 1.0, gain: 0.11 },
          { freq: PENTATONIC_HZ.A5, delay: 0.33, dur: 1.25, gain: 0.085, sparkle: true },
        ]);
        break;

      case 'landmark':
        this.playChimeSequence(t, [
          { freq: PENTATONIC_HZ.D4, delay: 0, dur: 1.15, gain: 0.11 },
          { freq: PENTATONIC_HZ.A4, delay: 0.12, dur: 1.05, gain: 0.12 },
          { freq: PENTATONIC_HZ.D5, delay: 0.24, dur: 1.15, gain: 0.13 },
          { freq: PENTATONIC_HZ.Fs5, delay: 0.38, dur: 1.35, gain: 0.11, sparkle: true },
          { freq: PENTATONIC_HZ.A5, delay: 0.5, dur: 1.45, gain: 0.08, sparkle: true },
        ]);
        break;

      case 'new_world':
        this.playChimeSequence(t, [
          { freq: PENTATONIC_HZ.D4, delay: 0, dur: 1.5, gain: 0.12 },
          { freq: PENTATONIC_HZ.Fs4, delay: 0.1, dur: 1.4, gain: 0.11 },
          { freq: PENTATONIC_HZ.A4, delay: 0.2, dur: 1.45, gain: 0.12 },
          { freq: PENTATONIC_HZ.B4, delay: 0.31, dur: 1.2, gain: 0.1 },
          { freq: PENTATONIC_HZ.D5, delay: 0.42, dur: 1.5, gain: 0.13 },
          { freq: PENTATONIC_HZ.Fs5, delay: 0.55, dur: 1.65, gain: 0.11, sparkle: true },
          { freq: PENTATONIC_HZ.A5, delay: 0.68, dur: 1.9, gain: 0.09, sparkle: true },
        ]);
        break;
    }
  }

  public playHazard(): void {
    if (this.muted || this.disposed) return;
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') return;

    const t = ctx.currentTime;

    // Short muted low brass warning (sawtooth + triangle fifth through sweeping lowpass)
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 2.0;
    filter.frequency.setValueAtTime(520, t);
    filter.frequency.exponentialRampToValueAtTime(140, t + 0.44);

    const brassEnv = ctx.createGain();
    brassEnv.gain.setValueAtTime(0.0001, t);
    brassEnv.gain.linearRampToValueAtTime(0.18, t + 0.032);
    brassEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.48);

    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.setValueAtTime(98.0, t); // G2
    oscA.frequency.exponentialRampToValueAtTime(87.31, t + 0.42); // F2 dip

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(146.83, t); // D3
    oscB.frequency.exponentialRampToValueAtTime(130.81, t + 0.42); // C3 dip

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(brassEnv);
    brassEnv.connect(master);

    oscA.start(t);
    oscB.start(t);
    oscA.stop(t + 0.5);
    oscB.stop(t + 0.5);

    // Subtle dull drum/hull thud underneath
    this.playTone(t, 88, 42, 0.24, 'sine', 0.14);
  }

  /**
   * Warm low hand-drum pulse + pentatonic marimba/wood motif when entering a settlement.
   * Higher tiers (Aztec 0x6, Inca 0x8–0x9, Lost City 0xA) add deeper resonance and shimmer.
   */
  public playVillageEnter(cultureCode: number): void {
    const active = this.getActiveAudio();
    if (!active) return;

    const { ctx, master } = active;
    const t = ctx.currentTime;

    const isLostCity = cultureCode === CultureId.LOST_CITY;
    const isIncaCapital = cultureCode === CultureId.INCA_CAPITAL;
    const isInca = cultureCode === CultureId.INCA || isIncaCapital;
    const isAztec = cultureCode === CultureId.AZTEC;
    const isHighTier = isAztec || isInca || isLostCity;

    // Warm low hand-drum pulse (double heartbeat on higher tiers)
    const drumRoot = isLostCity ? 72 : isInca ? 78 : isAztec ? 84 : 98;
    const drumGain = isHighTier ? 0.17 : 0.13;
    this.playHandDrumHit(t, drumRoot, drumGain, isHighTier ? 0.28 : 0.2);
    if (isHighTier) {
      this.playHandDrumHit(t + 0.19, drumRoot * 1.18, drumGain * 0.68, 0.22);
    }

    // Pentatonic marimba / wood motif
    const notes: Array<{ freq: number; delay: number; dur: number; gain: number }> = isLostCity
      ? [
          { freq: PENTATONIC_HZ.D4, delay: 0.04, dur: 0.55, gain: 0.09 },
          { freq: PENTATONIC_HZ.A4, delay: 0.16, dur: 0.62, gain: 0.1 },
          { freq: PENTATONIC_HZ.B4, delay: 0.28, dur: 0.68, gain: 0.095 },
          { freq: PENTATONIC_HZ.D5, delay: 0.4, dur: 0.85, gain: 0.105 },
          { freq: PENTATONIC_HZ.A5, delay: 0.54, dur: 1.25, gain: 0.08 },
        ]
      : isInca
        ? [
            { freq: PENTATONIC_HZ.D4, delay: 0.04, dur: 0.42, gain: 0.095 },
            { freq: PENTATONIC_HZ.Fs4, delay: 0.15, dur: 0.46, gain: 0.1 },
            { freq: PENTATONIC_HZ.A4, delay: 0.27, dur: 0.55, gain: 0.105 },
            { freq: isIncaCapital ? PENTATONIC_HZ.D5 : PENTATONIC_HZ.B4, delay: 0.39, dur: 0.78, gain: 0.1 },
            ...(isIncaCapital ? [{ freq: PENTATONIC_HZ.Fs5, delay: 0.52, dur: 1.05, gain: 0.075 }] : []),
          ]
        : isAztec
          ? [
              { freq: PENTATONIC_HZ.E4, delay: 0.05, dur: 0.38, gain: 0.095 },
              { freq: PENTATONIC_HZ.Fs4, delay: 0.16, dur: 0.42, gain: 0.1 },
              { freq: PENTATONIC_HZ.A4, delay: 0.28, dur: 0.52, gain: 0.105 },
              { freq: PENTATONIC_HZ.B4, delay: 0.4, dur: 0.68, gain: 0.09 },
            ]
          : [
              { freq: PENTATONIC_HZ.D4, delay: 0.05, dur: 0.32, gain: 0.095 },
              { freq: PENTATONIC_HZ.E4, delay: 0.17, dur: 0.34, gain: 0.095 },
              { freq: PENTATONIC_HZ.A4, delay: 0.3, dur: 0.52, gain: 0.1 },
            ];

    for (const note of notes) {
      this.playMarimbaNote(t + note.delay, note.freq, note.dur, note.gain);
    }

    // Deeper harmonic shimmer bed for Aztec / Inca / Lost City
    if (isHighTier) {
      const shimmerFreqs = isLostCity
        ? [PENTATONIC_HZ.D4, PENTATONIC_HZ.A4, PENTATONIC_HZ.Fs5]
        : isIncaCapital
          ? [PENTATONIC_HZ.D4, PENTATONIC_HZ.A4, PENTATONIC_HZ.D5]
          : isInca
            ? [PENTATONIC_HZ.D4, PENTATONIC_HZ.A4]
            : [PENTATONIC_HZ.E4, PENTATONIC_HZ.B4];
      const shimmerDur = isLostCity ? 1.55 : isIncaCapital ? 1.25 : 0.9;
      const shimmerGain = isLostCity ? 0.055 : isIncaCapital ? 0.045 : 0.032;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(isLostCity ? 1800 : 1200, t);
      filter.frequency.exponentialRampToValueAtTime(480, t + shimmerDur);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t + 0.06);
      env.gain.linearRampToValueAtTime(shimmerGain, t + 0.24);
      env.gain.exponentialRampToValueAtTime(0.0001, t + shimmerDur);

      filter.connect(env);
      env.connect(master);

      for (const freq of shimmerFreqs) {
        const osc = ctx.createOscillator();
        osc.type = isLostCity ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq * (isLostCity ? 1.002 : 0.5), t + 0.05);
        osc.connect(filter);
        osc.start(t + 0.05);
        osc.stop(t + shimmerDur + 0.05);
      }
    }
  }

  /** Crisp warm two-note metallic coin / clink chime for barter and trade actions. */
  public playTrade(): void {
    const active = this.getActiveAudio();
    if (!active) return;

    const { ctx, master } = active;
    const t = ctx.currentTime;

    const coins = [
      { delay: 0, baseFreq: 1318.51, dur: 0.22, gain: 0.085 }, // E6
      { delay: 0.085, baseFreq: 1760.0, dur: 0.34, gain: 0.095 }, // A6
    ];

    for (const coin of coins) {
      const start = t + coin.delay;

      // Fundamental warm metallic ring
      const oscA = ctx.createOscillator();
      oscA.type = 'sine';
      oscA.frequency.setValueAtTime(coin.baseFreq, start);

      // Subtle inharmonic shimmer overtone for coin clink realism
      const oscB = ctx.createOscillator();
      oscB.type = 'triangle';
      oscB.frequency.setValueAtTime(coin.baseFreq * 2.02, start);

      const envA = ctx.createGain();
      envA.gain.setValueAtTime(0.0001, start);
      envA.gain.linearRampToValueAtTime(coin.gain, start + 0.004);
      envA.gain.exponentialRampToValueAtTime(0.0001, start + coin.dur);

      const envB = ctx.createGain();
      envB.gain.setValueAtTime(0.0001, start);
      envB.gain.linearRampToValueAtTime(coin.gain * 0.28, start + 0.003);
      envB.gain.exponentialRampToValueAtTime(0.0001, start + coin.dur * 0.48);

      oscA.connect(envA);
      envA.connect(master);
      oscB.connect(envB);
      envB.connect(master);

      oscA.start(start);
      oscB.start(start);
      oscA.stop(start + coin.dur + 0.03);
      oscB.stop(start + coin.dur * 0.55 + 0.03);
    }

    // Very soft leather-pouch tap underneath
    this.playNoiseBurst(t, 0.035, 2100, 2.0, 'bandpass', 0.025);
  }

  /** Short dramatic timpani + muted brass chord stab (rising on victory, falling fifth on defeat). */
  public playCombat(victory: boolean): void {
    const active = this.getActiveAudio();
    if (!active) return;

    const { ctx } = active;
    const t = ctx.currentTime;

    if (victory) {
      // Timpani roll + punch
      this.playTimpaniHit(t, 98.0, 73.42, 0.26, 0.14);
      this.playTimpaniHit(t + 0.14, 146.83, 110.0, 0.42, 0.17);

      // Rising muted brass major triad stab (G2/D3 -> D3/F#3/A3)
      this.playBrassChord(t + 0.02, [146.83, 220.0], 0.18, 720, 420, 0.095);
      this.playBrassChord(t + 0.16, [146.83, 185.0, 220.0, 293.66], 0.62, 1150, 380, 0.12);
    } else {
      // Heavy dramatic timpani strike
      this.playTimpaniHit(t, 110.0, 65.41, 0.36, 0.17);
      this.playTimpaniHit(t + 0.22, 82.41, 55.0, 0.55, 0.16);

      // Somber falling open fifth (A2/E3 -> D2/A2)
      this.playBrassChord(t + 0.01, [110.0, 164.81, 220.0], 0.28, 620, 260, 0.11);
      this.playBrassChord(t + 0.23, [73.42, 110.0, 146.83], 0.72, 460, 150, 0.12);
    }

    // Subtle crisp snare/impact transient
    this.playNoiseBurst(t, 0.06, 900, 1.1, 'bandpass', 0.045);
  }

  /** Resonant chapel bell harmonic chime for MISSION; sturdy drum + low brass call for FORT. */
  public playOutpostBuilt(kind: 'FORT' | 'MISSION'): void {
    const active = this.getActiveAudio();
    if (!active) return;

    const { ctx, master } = active;
    const t = ctx.currentTime;

    if (kind === 'MISSION') {
      // Warm two-stroke chapel bell with classic bell partial ratios
      const strikes = [
        { delay: 0, baseFreq: 392.0, dur: 1.55, gain: 0.1 }, // G4
        { delay: 0.42, baseFreq: 523.25, dur: 1.85, gain: 0.085 }, // C5
      ];
      const partials = [
        { ratio: 1.0, weight: 1.0, decay: 1.0 },
        { ratio: 2.0, weight: 0.48, decay: 0.72 },
        { ratio: 2.4, weight: 0.26, decay: 0.5 },
        { ratio: 3.0, weight: 0.22, decay: 0.42 },
        { ratio: 4.2, weight: 0.1, decay: 0.26 },
      ];

      for (const strike of strikes) {
        const start = t + strike.delay;
        for (const p of partials) {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(strike.baseFreq * p.ratio, start);

          const env = ctx.createGain();
          const noteDur = strike.dur * p.decay;
          env.gain.setValueAtTime(0.0001, start);
          env.gain.linearRampToValueAtTime(strike.gain * p.weight, start + 0.008);
          env.gain.exponentialRampToValueAtTime(0.0001, start + noteDur);

          osc.connect(env);
          env.connect(master);
          osc.start(start);
          osc.stop(start + noteDur + 0.04);
        }
      }
      return;
    }

    // FORT: sturdy double drum cadence + resolute low brass fifth call
    this.playHandDrumHit(t, 92, 0.18, 0.24);
    this.playHandDrumHit(t + 0.15, 86, 0.15, 0.22);
    this.playHandDrumHit(t + 0.3, 110, 0.2, 0.32);

    this.playBrassChord(t + 0.06, [98.0, 146.83], 0.26, 560, 320, 0.1); // G2-D3
    this.playBrassChord(t + 0.3, [146.83, 220.0, 293.66], 0.65, 920, 360, 0.125); // D3-A3-D4
  }

  /**
   * Royal court audience cue:
   * - `jailed === true`: somber falling minor descent (brass + harpsichord + low timpani toll).
   * - `promoted === true`: stately royal brass/harpsichord fanfare in D major.
   * - otherwise: dignified warm triad on steady audience.
   */
  public playCourtFanfare(promoted: boolean, jailed: boolean): void {
    const active = this.getActiveAudio();
    if (!active) return;

    const { ctx } = active;
    const t = ctx.currentTime;

    if (jailed) {
      this.playTimpaniHit(t, 110.0, 73.42, 0.42, 0.14);
      this.playTimpaniHit(t + 0.92, 73.42, 55.0, 0.72, 0.16);

      // Somber falling minor brass progression: Dm -> Bb -> Am -> low open D
      this.playBrassChord(t, [146.83, 174.61, 220.0], 0.34, 680, 290, 0.105);
      this.playBrassChord(t + 0.3, [116.54, 146.83, 174.61], 0.34, 560, 240, 0.105);
      this.playBrassChord(t + 0.6, [110.0, 130.81, 164.81], 0.36, 460, 200, 0.105);
      this.playBrassChord(t + 0.92, [73.42, 110.0, 146.83], 0.95, 420, 150, 0.115);

      // Descending harpsichord minor lament line
      const lament: ReadonlyArray<{ freq: number; delay: number; dur: number; gain: number }> = [
        { freq: 349.23, delay: 0.0, dur: 0.42, gain: 0.06 }, // F4
        { freq: 329.63, delay: 0.16, dur: 0.4, gain: 0.055 }, // E4
        { freq: 293.66, delay: 0.3, dur: 0.42, gain: 0.058 }, // D4
        { freq: 261.63, delay: 0.46, dur: 0.4, gain: 0.055 }, // C4
        { freq: 233.08, delay: 0.6, dur: 0.45, gain: 0.058 }, // Bb3
        { freq: 220.0, delay: 0.76, dur: 0.48, gain: 0.055 }, // A3
        { freq: 146.83, delay: 0.92, dur: 0.95, gain: 0.065 }, // D3
      ];
      for (const n of lament) {
        this.playHarpsichordPluck(t + n.delay, n.freq, n.dur, n.gain);
      }
      return;
    }

    if (promoted) {
      // Ceremonial timpani cadence
      this.playTimpaniHit(t, 110.0, 98.0, 0.22, 0.12);
      this.playTimpaniHit(t + 0.18, 146.83, 110.0, 0.24, 0.13);
      this.playTimpaniHit(t + 0.56, 146.83, 110.0, 0.32, 0.15);
      this.playTimpaniHit(t + 0.92, 146.83, 73.42, 0.62, 0.17);

      // Stately royal brass fanfare in D major
      this.playBrassChord(t, [146.83, 220.0], 0.19, 1080, 520, 0.11);
      this.playBrassChord(t + 0.18, [146.83, 220.0], 0.16, 1160, 560, 0.115);
      this.playBrassChord(t + 0.34, [146.83, 185.0, 220.0], 0.24, 1340, 620, 0.125);
      this.playBrassChord(t + 0.56, [196.0, 246.94, 293.66], 0.36, 1440, 650, 0.13);
      this.playBrassChord(
        t + 0.92,
        [146.83, 185.0, 220.0, 293.66, 369.99],
        1.25,
        1750,
        520,
        0.14,
      );

      // Harpsichord regal pickup & crowning arpeggio
      const flourish: ReadonlyArray<{ freq: number; delay: number; dur: number; gain: number }> = [
        { freq: PENTATONIC_HZ.D4, delay: 0.02, dur: 0.35, gain: 0.055 },
        { freq: PENTATONIC_HZ.Fs4, delay: 0.09, dur: 0.35, gain: 0.055 },
        { freq: PENTATONIC_HZ.A4, delay: 0.18, dur: 0.38, gain: 0.06 },
        { freq: PENTATONIC_HZ.D5, delay: 0.34, dur: 0.48, gain: 0.062 },
        { freq: PENTATONIC_HZ.A4, delay: 0.92, dur: 0.85, gain: 0.055 },
        { freq: PENTATONIC_HZ.D5, delay: 0.99, dur: 0.92, gain: 0.06 },
        { freq: PENTATONIC_HZ.Fs5, delay: 1.07, dur: 1.0, gain: 0.058 },
        { freq: PENTATONIC_HZ.A5, delay: 1.15, dur: 1.15, gain: 0.052 },
      ];
      for (const n of flourish) {
        this.playHarpsichordPluck(t + n.delay, n.freq, n.dur, n.gain);
      }
      return;
    }

    // Steady audience: dignified warm D major triad
    this.playBrassChord(t, [146.83, 220.0], 0.28, 820, 380, 0.08);
    this.playBrassChord(t + 0.22, [146.83, 185.0, 220.0, 293.66], 1.05, 960, 340, 0.095);

    this.playHarpsichordPluck(t + 0.22, PENTATONIC_HZ.D4, 0.72, 0.05);
    this.playHarpsichordPluck(t + 0.3, PENTATONIC_HZ.Fs4, 0.7, 0.05);
    this.playHarpsichordPluck(t + 0.38, PENTATONIC_HZ.A4, 0.74, 0.052);
    this.playHarpsichordPluck(t + 0.48, PENTATONIC_HZ.D5, 0.85, 0.048);
  }

  /** Cozy warm wood/bell double chime for Pub save/restore. */
  public playSaveChime(): void {
    const active = this.getActiveAudio();
    if (!active) return;

    const { ctx, master } = active;
    const t = ctx.currentTime;

    // Subtle warm wood-table tap
    this.playNoiseBurst(t, 0.035, 620, 1.4, 'bandpass', 0.028);

    const chimes = [
      { freq: PENTATONIC_HZ.A4, delay: 0.0, marimbaDur: 0.45, bellDur: 0.65, gain: 0.095, sparkle: false },
      { freq: PENTATONIC_HZ.D5, delay: 0.13, marimbaDur: 0.65, bellDur: 0.95, gain: 0.105, sparkle: true },
    ];

    for (const c of chimes) {
      const start = t + c.delay;
      this.playMarimbaNote(start, c.freq, c.marimbaDur, c.gain * 0.9);

      // Warm bell fundamental
      const bell = ctx.createOscillator();
      bell.type = 'sine';
      bell.frequency.setValueAtTime(c.freq, start);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(c.gain * 0.8, start + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, start + c.bellDur);

      bell.connect(env);
      env.connect(master);
      bell.start(start);
      bell.stop(start + c.bellDur + 0.04);

      // Soft harmonic bell gleam
      const overtone = ctx.createOscillator();
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(c.freq * (c.sparkle ? 3 : 2), start);

      const overEnv = ctx.createGain();
      overEnv.gain.setValueAtTime(0.0001, start);
      overEnv.gain.linearRampToValueAtTime(c.gain * (c.sparkle ? 0.16 : 0.22), start + 0.008);
      overEnv.gain.exponentialRampToValueAtTime(0.0001, start + c.bellDur * 0.44);

      overtone.connect(overEnv);
      overEnv.connect(master);
      overtone.start(start);
      overtone.stop(start + c.bellDur * 0.5 + 0.03);
    }
  }

  /** Crisp wave/rigging whoosh (bandpass noise swell) + bright rising departure fifth. */
  public playSailOut(): void {
    const active = this.getActiveAudio();
    if (!active) return;

    const { ctx, master } = active;
    const t = ctx.currentTime;

    // Bandpass noise swell evoking sail fill, bow wave, and rigging breeze
    const noise = this.noiseBuffer;
    if (noise) {
      const waveSrc = ctx.createBufferSource();
      waveSrc.buffer = noise;

      const waveFilter = ctx.createBiquadFilter();
      waveFilter.type = 'bandpass';
      waveFilter.Q.value = 1.15;
      waveFilter.frequency.setValueAtTime(280, t);
      waveFilter.frequency.exponentialRampToValueAtTime(1450, t + 0.24);
      waveFilter.frequency.exponentialRampToValueAtTime(520, t + 0.68);

      const waveEnv = ctx.createGain();
      waveEnv.gain.setValueAtTime(0.0001, t);
      waveEnv.gain.linearRampToValueAtTime(0.145, t + 0.2);
      waveEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);

      waveSrc.connect(waveFilter);
      waveFilter.connect(waveEnv);
      waveEnv.connect(master);

      waveSrc.start(t, Math.random() * 2.2, 0.74);
      waveSrc.stop(t + 0.74);

      // Crisp upper rigging/canvas snap
      const breezeSrc = ctx.createBufferSource();
      breezeSrc.buffer = noise;

      const breezeFilter = ctx.createBiquadFilter();
      breezeFilter.type = 'bandpass';
      breezeFilter.Q.value = 2.8;
      breezeFilter.frequency.setValueAtTime(920, t + 0.04);
      breezeFilter.frequency.exponentialRampToValueAtTime(2250, t + 0.36);

      const breezeEnv = ctx.createGain();
      breezeEnv.gain.setValueAtTime(0.0001, t + 0.04);
      breezeEnv.gain.linearRampToValueAtTime(0.045, t + 0.14);
      breezeEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);

      breezeSrc.connect(breezeFilter);
      breezeFilter.connect(breezeEnv);
      breezeEnv.connect(master);

      breezeSrc.start(t + 0.04, Math.random() * 2.2, 0.44);
      breezeSrc.stop(t + 0.44);
    }

    // Bright rising departure fifth (D4 -> A4) with gentle open-fifth brass lift
    this.playChimeSequence(t + 0.06, [
      { freq: PENTATONIC_HZ.D4, delay: 0.0, dur: 0.62, gain: 0.095, sparkle: true },
      { freq: PENTATONIC_HZ.A4, delay: 0.18, dur: 0.92, gain: 0.115, sparkle: true },
    ]);
    this.playBrassChord(t + 0.24, [146.83, 220.0], 0.78, 1220, 460, 0.085);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const safeStop = (node: OscillatorNode | AudioBufferSourceNode | null): void => {
      if (!node) return;
      try {
        node.stop();
      } catch {
        // Node may already be stopped.
      }
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors on teardown.
      }
    };

    safeStop(this.ambientSource);
    safeStop(this.lfoFilter);
    safeStop(this.lfoGain);

    this.ambientFilter?.disconnect();
    this.ambientGain?.disconnect();
    this.lfoFilterGain?.disconnect();
    this.lfoGainDepth?.disconnect();
    this.masterGain?.disconnect();

    this.ambientSource = null;
    this.ambientFilter = null;
    this.ambientGain = null;
    this.lfoFilter = null;
    this.lfoFilterGain = null;
    this.lfoGain = null;
    this.lfoGainDepth = null;
    this.masterGain = null;
    this.noiseBuffer = null;

    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => {
        // Context may already be closed.
      });
    }
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleCount = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    // Pink-weighted noise for a warm, organic ocean & parchment bed
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < sampleCount; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.04) * 1.4));
    }

    return buffer;
  }

  private startAmbientBed(): void {
    const ctx = this.ctx;
    const noise = this.noiseBuffer;
    const master = this.masterGain;
    if (!ctx || !noise || !master) return;

    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 265;
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.value = 0.055;

    // Slow LFO modulating ocean cutoff swell
    const lfoFilter = ctx.createOscillator();
    lfoFilter.type = 'sine';
    lfoFilter.frequency.value = 0.085;
    const lfoFilterGain = ctx.createGain();
    lfoFilterGain.gain.value = 115;
    lfoFilter.connect(lfoFilterGain);
    lfoFilterGain.connect(filter.frequency);

    // Slightly offset LFO modulating surf volume
    const lfoGain = ctx.createOscillator();
    lfoGain.type = 'sine';
    lfoGain.frequency.value = 0.068;
    const lfoGainDepth = ctx.createGain();
    lfoGainDepth.gain.value = 0.026;
    lfoGain.connect(lfoGainDepth);
    lfoGainDepth.connect(gain.gain);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);

    src.start();
    lfoFilter.start();
    lfoGain.start();

    this.ambientSource = src;
    this.ambientFilter = filter;
    this.ambientGain = gain;
    this.lfoFilter = lfoFilter;
    this.lfoFilterGain = lfoFilterGain;
    this.lfoGain = lfoGain;
    this.lfoGainDepth = lfoGainDepth;
  }

  private playChimeSequence(
    baseTime: number,
    notes: ReadonlyArray<{ freq: number; delay: number; dur: number; gain: number; sparkle?: boolean }>,
  ): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;

    for (const note of notes) {
      const start = baseTime + note.delay;

      // Warm fundamental bell tone
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, start);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(note.gain, start + 0.016);
      env.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);

      osc.connect(env);
      env.connect(master);
      osc.start(start);
      osc.stop(start + note.dur + 0.04);

      // Gentle wooden/brass overtone harmonic
      const overtone = ctx.createOscillator();
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(note.freq * (note.sparkle ? 3 : 2), start);

      const overEnv = ctx.createGain();
      overEnv.gain.setValueAtTime(0.0001, start);
      overEnv.gain.linearRampToValueAtTime(note.gain * (note.sparkle ? 0.34 : 0.16), start + 0.01);
      overEnv.gain.exponentialRampToValueAtTime(0.0001, start + note.dur * (note.sparkle ? 0.7 : 0.45));

      overtone.connect(overEnv);
      overEnv.connect(master);
      overtone.start(start);
      overtone.stop(start + note.dur + 0.04);
    }
  }

  private playTone(
    startTime: number,
    startFreq: number,
    endFreq: number,
    durationSec: number,
    type: OscillatorType,
    peakGain: number,
  ): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;

    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + durationSec);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(env);
    env.connect(master);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.02);
  }

  private playNoiseBurst(
    startTime: number,
    durationSec: number,
    freqHz: number,
    q: number,
    filterType: BiquadFilterType,
    peakGain: number,
  ): void {
    const ctx = this.ctx;
    const noise = this.noiseBuffer;
    const master = this.masterGain;
    if (!ctx || !noise || !master) return;

    const src = ctx.createBufferSource();
    src.buffer = noise;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freqHz;
    filter.Q.value = q;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    src.connect(filter);
    filter.connect(env);
    env.connect(master);
    src.start(startTime, Math.random() * 2.5, durationSec + 0.02);
    src.stop(startTime + durationSec + 0.02);
  }

  private getActiveAudio(): { ctx: AudioContext; master: GainNode } | null {
    if (this.muted || this.disposed) return null;
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') return null;
    return { ctx, master };
  }

  private playHandDrumHit(
    startTime: number,
    baseFreq: number,
    peakGain: number,
    durationSec: number,
  ): void {
    this.playTone(startTime, baseFreq * 1.42, baseFreq * 0.68, durationSec, 'sine', peakGain);
    this.playNoiseBurst(startTime, 0.04, baseFreq * 3.8, 1.5, 'bandpass', peakGain * 0.28);
  }

  private playMarimbaNote(
    startTime: number,
    freq: number,
    durationSec: number,
    peakGain: number,
  ): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.007);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    // Warm woody fourth-harmonic mallet knock
    const wood = ctx.createOscillator();
    wood.type = 'triangle';
    wood.frequency.setValueAtTime(freq * 3.98, startTime);

    const woodEnv = ctx.createGain();
    woodEnv.gain.setValueAtTime(0.0001, startTime);
    woodEnv.gain.linearRampToValueAtTime(peakGain * 0.24, startTime + 0.003);
    woodEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.min(0.09, durationSec * 0.28));

    osc.connect(env);
    env.connect(master);
    wood.connect(woodEnv);
    woodEnv.connect(master);

    osc.start(startTime);
    wood.start(startTime);
    osc.stop(startTime + durationSec + 0.03);
    wood.stop(startTime + Math.min(0.11, durationSec * 0.32) + 0.02);
  }

  private playTimpaniHit(
    startTime: number,
    startFreq: number,
    endFreq: number,
    durationSec: number,
    peakGain: number,
  ): void {
    this.playTone(startTime, startFreq, endFreq, durationSec, 'triangle', peakGain);
    this.playTone(startTime, startFreq * 0.5, endFreq * 0.5, durationSec * 1.05, 'sine', peakGain * 0.65);
    this.playNoiseBurst(startTime, 0.055, 280, 1.0, 'lowpass', peakGain * 0.35);
  }

  private playBrassChord(
    startTime: number,
    freqs: ReadonlyArray<number>,
    durationSec: number,
    cutoffStart: number,
    cutoffEnd: number,
    peakGain: number,
  ): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.8;
    filter.frequency.setValueAtTime(cutoffStart, startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(90, cutoffEnd), startTime + durationSec);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.026);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    filter.connect(env);
    env.connect(master);

    const perVoice = 1 / Math.max(1, freqs.length);
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freqs[i], startTime);

      const vGain = ctx.createGain();
      vGain.gain.value = perVoice;
      osc.connect(vGain);
      vGain.connect(filter);

      osc.start(startTime);
      osc.stop(startTime + durationSec + 0.04);
    }
  }

  private playHarpsichordPluck(
    startTime: number,
    freq: number,
    durationSec: number,
    peakGain: number,
  ): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(Math.min(4800, freq * 6.5), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(240, freq * 1.4), startTime + durationSec);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(freq, startTime);

    const tri = ctx.createOscillator();
    tri.type = 'triangle';
    tri.frequency.setValueAtTime(freq * 2, startTime);

    const triGain = ctx.createGain();
    triGain.gain.value = 0.28;

    saw.connect(filter);
    tri.connect(triGain);
    triGain.connect(filter);
    filter.connect(env);
    env.connect(master);

    saw.start(startTime);
    tri.start(startTime);
    saw.stop(startTime + durationSec + 0.03);
    tri.stop(startTime + durationSec + 0.03);
  }
}
