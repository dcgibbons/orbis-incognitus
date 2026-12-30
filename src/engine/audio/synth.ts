import { CultureId } from '../types.ts';
import type { DiscoveryPayload, TransportMode } from '../types.ts';

export type MusicMode = 'off' | 'title' | 'seville' | 'ocean' | 'village' | 'interior' | 'port' | 'ancient';

const MASTER_GAIN = 0.95;
const MUSIC_BUS_GAIN = 0.44;
const MAX_PENDING_CUES = 4;
const SCHEDULER_INTERVAL_MS = 280;
const SCHEDULE_AHEAD_SEC = 0.48;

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

const NOTE = {
  A2: 110.0,
  C3: 130.81,
  D3: 146.83,
  E3: 164.81,
  F3: 174.61,
  G3: 196.0,
  A3: 220.0,
  Bb3: 233.08,
  B3: 246.94,
  C4: 261.63,
  D4: 293.66,
  Eb4: 311.13,
  E4: 329.63,
  F4: 349.23,
  Fs4: 369.99,
  G4: 392.0,
  A4: 440.0,
  Bb4: 466.16,
  B4: 493.88,
  C5: 523.25,
  D5: 587.33,
  E5: 659.25,
  F5: 698.46,
  Fs5: 739.99,
  G5: 783.99,
  A5: 880.0,
  B5: 987.77,
  D6: 1174.66,
  E6: 1318.51,
} as const;

interface AmbientProfile {
  cutoff: number;
  q: number;
  gain: number;
  lfoFilterFreq: number;
  lfoFilterDepth: number;
  lfoGainFreq: number;
  lfoGainDepth: number;
}

const AMBIENT_PROFILES: Record<MusicMode, AmbientProfile> = {
  off: {
    cutoff: 285,
    q: 0.7,
    gain: 0.088,
    lfoFilterFreq: 0.085,
    lfoFilterDepth: 115,
    lfoGainFreq: 0.068,
    lfoGainDepth: 0.036,
  },
  title: {
    cutoff: 315,
    q: 0.7,
    gain: 0.052,
    lfoFilterFreq: 0.072,
    lfoFilterDepth: 105,
    lfoGainFreq: 0.058,
    lfoGainDepth: 0.02,
  },
  seville: {
    cutoff: 265,
    q: 0.72,
    gain: 0.078,
    lfoFilterFreq: 0.078,
    lfoFilterDepth: 100,
    lfoGainFreq: 0.062,
    lfoGainDepth: 0.03,
  },
  ocean: {
    cutoff: 300,
    q: 0.75,
    gain: 0.095,
    lfoFilterFreq: 0.085,
    lfoFilterDepth: 135,
    lfoGainFreq: 0.068,
    lfoGainDepth: 0.042,
  },
  village: {
    cutoff: 620,
    q: 0.6,
    gain: 0.06,
    lfoFilterFreq: 0.095,
    lfoFilterDepth: 180,
    lfoGainFreq: 0.075,
    lfoGainDepth: 0.022,
  },
  interior: {
    cutoff: 760,
    q: 0.55,
    gain: 0.066,
    lfoFilterFreq: 0.11,
    lfoFilterDepth: 235,
    lfoGainFreq: 0.09,
    lfoGainDepth: 0.025,
  },
  port: {
    cutoff: 380,
    q: 0.7,
    gain: 0.048,
    lfoFilterFreq: 0.08,
    lfoFilterDepth: 110,
    lfoGainFreq: 0.065,
    lfoGainDepth: 0.018,
  },
  ancient: {
    cutoff: 440,
    q: 0.72,
    gain: 0.056,
    lfoFilterFreq: 0.075,
    lfoFilterDepth: 135,
    lfoGainFreq: 0.06,
    lfoGainDepth: 0.022,
  },
};

type AudioContextCtor = typeof AudioContext;
type QueuedCue = (ctx: AudioContext, master: GainNode) => void;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  if (typeof window.AudioContext === 'function') return window.AudioContext;
  const legacy = (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  return typeof legacy === 'function' ? legacy : null;
}

function nowMilliseconds(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Pure procedural WebAudio synthesizer for maritime ambience, parchment UI
 * textures, movement taps, pentatonic discovery chimes, hazard brass cues,
 * Episode II cues, and generative background music with zero external assets.
 */
export class AudioSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private ambientSource: AudioBufferSourceNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private ambientGain: GainNode | null = null;
  private lfoFilter: OscillatorNode | null = null;
  private lfoFilterGain: GainNode | null = null;
  private lfoGain: OscillatorNode | null = null;
  private lfoGainDepth: GainNode | null = null;

  private muted = false;
  private musicMuted = false;
  private musicMode: MusicMode = 'off';
  private disposed = false;
  private lastMoveMs = -Infinity;

  private unlockListenersAttached = false;
  private resumeInFlight = false;
  private pendingCues: QueuedCue[] = [];

  private musicIntervalId: number | null = null;
  private nextNoteTime = 0;
  private musicStep = 0;

  private readonly handleGlobalUnlock = (): void => {
    this.unlock();
  };

  /**
   * Attach capture-phase passive global gesture listeners so the AudioContext
   * unlocks synchronously on the very first pointer, key, or touch interaction.
   */
  public attachGlobalUnlock(): void {
    if (this.disposed || this.unlockListenersAttached || typeof window === 'undefined') return;
    const opts: AddEventListenerOptions = { passive: true, capture: true };
    window.addEventListener('pointerdown', this.handleGlobalUnlock, opts);
    window.addEventListener('keydown', this.handleGlobalUnlock, opts);
    window.addEventListener('touchstart', this.handleGlobalUnlock, opts);
    this.unlockListenersAttached = true;
  }

  /** Lazily create or resume the AudioContext on first user gesture. */
  public unlock(): void {
    if (this.disposed) return;

    if (!this.ctx) {
      const Ctor = getAudioContextCtor();
      if (!Ctor) return;
      try {
        const ctx = new Ctor();
        const masterGain = ctx.createGain();
        masterGain.gain.value = this.muted ? 0 : MASTER_GAIN;

        const musicGain = ctx.createGain();
        musicGain.gain.value = this.shouldPlayMusicGain() ? MUSIC_BUS_GAIN : 0;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -14;
        compressor.knee.value = 18;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.005;
        compressor.release.value = 0.16;

        musicGain.connect(masterGain);
        masterGain.connect(compressor);
        compressor.connect(ctx.destination);

        this.ctx = ctx;
        this.masterGain = masterGain;
        this.musicGain = musicGain;
        this.compressor = compressor;
        this.noiseBuffer = this.createNoiseBuffer(ctx, 4.0);
        this.startAmbientBed();
        this.applyAmbientProfile(this.musicMode, true);
      } catch {
        this.ctx = null;
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ensureResume();
      return;
    }

    if (this.ctx.state === 'running') {
      this.flushPendingCues();
      this.syncMusicScheduler();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.pendingCues = [];
    }
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : MASTER_GAIN, now, 0.045);
    }
    this.updateMusicBusGain();
    this.syncMusicScheduler();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMusicMode(mode: MusicMode): void {
    if (this.musicMode === mode) {
      this.applyAmbientProfile(mode, false);
      this.syncMusicScheduler();
      return;
    }
    this.musicMode = mode;
    this.musicStep = 0;
    if (this.ctx) {
      this.nextNoteTime = this.ctx.currentTime + 0.08;
    } else {
      this.nextNoteTime = 0;
    }
    this.applyAmbientProfile(mode, false);
    this.updateMusicBusGain();
    this.syncMusicScheduler();
  }

  public setMusicMuted(muted: boolean): void {
    this.musicMuted = muted;
    this.updateMusicBusGain();
    this.syncMusicScheduler();
  }

  public isMusicMuted(): boolean {
    return this.musicMuted;
  }

  public getMusicMode(): MusicMode {
    return this.musicMode;
  }

  public playMoveStep(mode: TransportMode): void {
    const nowMs = nowMilliseconds();
    const minInterval = MOVE_MIN_INTERVAL_MS[mode];
    if (this.lastMoveMs !== -Infinity && nowMs - this.lastMoveMs < minInterval) return;

    this.withAudio(
      (ctx, master) => {
        this.lastMoveMs = nowMs;
        const t = ctx.currentTime;
        const jitter = 0.92 + Math.random() * 0.16;

        if (mode === 'ship') {
          // Hull water-lap + soft low timber creak
          this.playNoiseBurst(t, 0.14, 290 * jitter, 1.4, 'bandpass', 0.095, master);
          this.playTone(t, 108 * jitter, 72 * jitter, 0.13, 'triangle', 0.08, master);
        } else if (mode === 'canoe') {
          // Gentle paddle dip
          this.playNoiseBurst(t, 0.11, 560 * jitter, 1.8, 'bandpass', 0.09, master);
          this.playTone(t, 220 * jitter, 155 * jitter, 0.09, 'sine', 0.065, master);
        } else {
          // Warm wood/earth footstep tap
          this.playNoiseBurst(t, 0.06, 360 * jitter, 0.9, 'lowpass', 0.11, master);
          this.playTone(t, 148 * jitter, 78 * jitter, 0.075, 'triangle', 0.11, master);
        }
      },
      false,
    );
  }

  public playMapToggle(isWorldMap: boolean): void {
    this.withAudio((ctx, master) => {
      const noise = this.noiseBuffer;
      if (!noise) return;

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
      env.gain.linearRampToValueAtTime(0.22, t + 0.028);
      env.gain.exponentialRampToValueAtTime(0.055, t + 0.1);
      env.gain.linearRampToValueAtTime(0.15, t + 0.13);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);

      src.connect(filter);
      filter.connect(env);
      env.connect(master);

      src.start(t, Math.random() * 2.5, 0.26);
      src.stop(t + 0.26);

      // Subtle crisp paper-edge snap
      this.playNoiseBurst(t + 0.015, 0.045, isWorldMap ? 3400 : 2400, 2.2, 'highpass', 0.06, master);
    });
  }

  public playDiscovery(kind: DiscoveryPayload['kind']): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;

      switch (kind) {
        case 'village':
          this.playChimeSequence(
            t,
            [
              { freq: PENTATONIC_HZ.D4, delay: 0, dur: 0.65, gain: 0.15 },
              { freq: PENTATONIC_HZ.Fs4, delay: 0.11, dur: 0.72, gain: 0.165 },
              { freq: PENTATONIC_HZ.A4, delay: 0.22, dur: 0.95, gain: 0.19 },
            ],
            master,
          );
          break;

        case 'river_mouth':
        case 'river_source':
          this.playChimeSequence(
            t,
            [
              { freq: PENTATONIC_HZ.E4, delay: 0, dur: 0.6, gain: 0.14 },
              { freq: PENTATONIC_HZ.A4, delay: 0.09, dur: 0.65, gain: 0.15 },
              { freq: PENTATONIC_HZ.B4, delay: 0.18, dur: 0.7, gain: 0.15 },
              { freq: PENTATONIC_HZ.E5, delay: 0.28, dur: 1.05, gain: 0.165 },
            ],
            master,
          );
          break;

        case 'mine':
          this.playChimeSequence(
            t,
            [
              { freq: PENTATONIC_HZ.Fs4, delay: 0, dur: 0.55, gain: 0.15 },
              { freq: PENTATONIC_HZ.A4, delay: 0.08, dur: 0.65, gain: 0.165 },
              { freq: PENTATONIC_HZ.D5, delay: 0.16, dur: 0.85, gain: 0.18 },
              { freq: PENTATONIC_HZ.Fs5, delay: 0.25, dur: 1.0, gain: 0.15 },
              { freq: PENTATONIC_HZ.A5, delay: 0.33, dur: 1.25, gain: 0.12, sparkle: true },
            ],
            master,
          );
          break;

        case 'landmark':
          this.playChimeSequence(
            t,
            [
              { freq: PENTATONIC_HZ.D4, delay: 0, dur: 1.15, gain: 0.15 },
              { freq: PENTATONIC_HZ.A4, delay: 0.12, dur: 1.05, gain: 0.165 },
              { freq: PENTATONIC_HZ.D5, delay: 0.24, dur: 1.15, gain: 0.18 },
              { freq: PENTATONIC_HZ.Fs5, delay: 0.38, dur: 1.35, gain: 0.15, sparkle: true },
              { freq: PENTATONIC_HZ.A5, delay: 0.5, dur: 1.45, gain: 0.115, sparkle: true },
            ],
            master,
          );
          break;

        case 'new_world':
          this.playChimeSequence(
            t,
            [
              { freq: PENTATONIC_HZ.D4, delay: 0, dur: 1.5, gain: 0.165 },
              { freq: PENTATONIC_HZ.Fs4, delay: 0.1, dur: 1.4, gain: 0.15 },
              { freq: PENTATONIC_HZ.A4, delay: 0.2, dur: 1.45, gain: 0.165 },
              { freq: PENTATONIC_HZ.B4, delay: 0.31, dur: 1.2, gain: 0.14 },
              { freq: PENTATONIC_HZ.D5, delay: 0.42, dur: 1.5, gain: 0.18 },
              { freq: PENTATONIC_HZ.Fs5, delay: 0.55, dur: 1.65, gain: 0.15, sparkle: true },
              { freq: PENTATONIC_HZ.A5, delay: 0.68, dur: 1.9, gain: 0.125, sparkle: true },
            ],
            master,
          );
          break;
      }
    });
  }

  public playHazard(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;

      // Short muted low brass warning (sawtooth + triangle fifth through sweeping lowpass)
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 2.0;
      filter.frequency.setValueAtTime(540, t);
      filter.frequency.exponentialRampToValueAtTime(140, t + 0.44);

      const brassEnv = ctx.createGain();
      brassEnv.gain.setValueAtTime(0.0001, t);
      brassEnv.gain.linearRampToValueAtTime(0.24, t + 0.032);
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
      this.playTone(t, 88, 42, 0.24, 'sine', 0.19, master);
    });
  }

  /**
   * Warm low hand-drum pulse + pentatonic marimba/wood motif when entering a settlement.
   * Higher tiers (Aztec 0x6, Inca 0x8–0x9, Lost City 0xA) add deeper resonance and shimmer.
   */
  public playVillageEnter(cultureCode: number): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;

      const isLostCity = cultureCode === CultureId.LOST_CITY;
      const isIncaCapital = cultureCode === CultureId.INCA_CAPITAL;
      const isInca = cultureCode === CultureId.INCA || isIncaCapital;
      const isAztec = cultureCode === CultureId.AZTEC;
      const isHighTier = isAztec || isInca || isLostCity;

      // Warm low hand-drum pulse (double heartbeat on higher tiers)
      const drumRoot = isLostCity ? 72 : isInca ? 78 : isAztec ? 84 : 98;
      const drumGain = isHighTier ? 0.22 : 0.175;
      this.playHandDrumHit(t, drumRoot, drumGain, isHighTier ? 0.28 : 0.2, master);
      if (isHighTier) {
        this.playHandDrumHit(t + 0.19, drumRoot * 1.18, drumGain * 0.68, 0.22, master);
      }

      // Pentatonic marimba / wood motif
      const notes: Array<{ freq: number; delay: number; dur: number; gain: number }> = isLostCity
        ? [
            { freq: PENTATONIC_HZ.D4, delay: 0.04, dur: 0.55, gain: 0.125 },
            { freq: PENTATONIC_HZ.A4, delay: 0.16, dur: 0.62, gain: 0.135 },
            { freq: PENTATONIC_HZ.B4, delay: 0.28, dur: 0.68, gain: 0.13 },
            { freq: PENTATONIC_HZ.D5, delay: 0.4, dur: 0.85, gain: 0.145 },
            { freq: PENTATONIC_HZ.A5, delay: 0.54, dur: 1.25, gain: 0.11 },
          ]
        : isInca
          ? [
              { freq: PENTATONIC_HZ.D4, delay: 0.04, dur: 0.42, gain: 0.13 },
              { freq: PENTATONIC_HZ.Fs4, delay: 0.15, dur: 0.46, gain: 0.135 },
              { freq: PENTATONIC_HZ.A4, delay: 0.27, dur: 0.55, gain: 0.145 },
              { freq: isIncaCapital ? PENTATONIC_HZ.D5 : PENTATONIC_HZ.B4, delay: 0.39, dur: 0.78, gain: 0.135 },
              ...(isIncaCapital ? [{ freq: PENTATONIC_HZ.Fs5, delay: 0.52, dur: 1.05, gain: 0.105 }] : []),
            ]
          : isAztec
            ? [
                { freq: PENTATONIC_HZ.E4, delay: 0.05, dur: 0.38, gain: 0.13 },
                { freq: PENTATONIC_HZ.Fs4, delay: 0.16, dur: 0.42, gain: 0.135 },
                { freq: PENTATONIC_HZ.A4, delay: 0.28, dur: 0.52, gain: 0.145 },
                { freq: PENTATONIC_HZ.B4, delay: 0.4, dur: 0.68, gain: 0.125 },
              ]
            : [
                { freq: PENTATONIC_HZ.D4, delay: 0.05, dur: 0.32, gain: 0.13 },
                { freq: PENTATONIC_HZ.E4, delay: 0.17, dur: 0.34, gain: 0.13 },
                { freq: PENTATONIC_HZ.A4, delay: 0.3, dur: 0.52, gain: 0.14 },
              ];

      for (const note of notes) {
        this.playMarimbaNote(t + note.delay, note.freq, note.dur, note.gain, master);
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
        const shimmerGain = isLostCity ? 0.075 : isIncaCapital ? 0.062 : 0.044;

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
    });
  }

  /** Crisp warm two-note metallic coin / clink chime for barter and trade actions. */
  public playTrade(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;

      const coins = [
        { delay: 0, baseFreq: 1318.51, dur: 0.22, gain: 0.115 }, // E6
        { delay: 0.085, baseFreq: 1760.0, dur: 0.34, gain: 0.13 }, // A6
      ];

      for (const coin of coins) {
        const start = t + coin.delay;

        const oscA = ctx.createOscillator();
        oscA.type = 'sine';
        oscA.frequency.setValueAtTime(coin.baseFreq, start);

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

      this.playNoiseBurst(t, 0.035, 2100, 2.0, 'bandpass', 0.038, master);
    });
  }

  /** Short dramatic timpani + muted brass chord stab (rising on victory, falling fifth on defeat). */
  public playCombat(victory: boolean): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;

      if (victory) {
        this.playTimpaniHit(t, 98.0, 73.42, 0.26, 0.19, master);
        this.playTimpaniHit(t + 0.14, 146.83, 110.0, 0.42, 0.22, master);

        this.playBrassChord(t + 0.02, [146.83, 220.0], 0.18, 720, 420, 0.13, master);
        this.playBrassChord(t + 0.16, [146.83, 185.0, 220.0, 293.66], 0.62, 1150, 380, 0.16, master);
      } else {
        this.playTimpaniHit(t, 110.0, 65.41, 0.36, 0.22, master);
        this.playTimpaniHit(t + 0.22, 82.41, 55.0, 0.55, 0.21, master);

        this.playBrassChord(t + 0.01, [110.0, 164.81, 220.0], 0.28, 620, 260, 0.145, master);
        this.playBrassChord(t + 0.23, [73.42, 110.0, 146.83], 0.72, 460, 150, 0.16, master);
      }

      this.playNoiseBurst(t, 0.06, 900, 1.1, 'bandpass', 0.065, master);
    });
  }

  /** Resonant chapel bell harmonic chime for MISSION; sturdy drum + low brass call for FORT. */
  public playOutpostBuilt(kind: 'FORT' | 'MISSION'): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;

      if (kind === 'MISSION') {
        const strikes = [
          { delay: 0, baseFreq: 392.0, dur: 1.55, gain: 0.135 }, // G4
          { delay: 0.42, baseFreq: 523.25, dur: 1.85, gain: 0.115 }, // C5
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
      this.playHandDrumHit(t, 92, 0.23, 0.24, master);
      this.playHandDrumHit(t + 0.15, 86, 0.2, 0.22, master);
      this.playHandDrumHit(t + 0.3, 110, 0.25, 0.32, master);

      this.playBrassChord(t + 0.06, [98.0, 146.83], 0.26, 560, 320, 0.135, master); // G2-D3
      this.playBrassChord(t + 0.3, [146.83, 220.0, 293.66], 0.65, 920, 360, 0.165, master); // D3-A3-D4
    });
  }

  /**
   * Royal court audience cue:
   * - `jailed === true`: somber falling minor descent (brass + harpsichord + low timpani toll).
   * - `promoted === true`: stately royal brass/harpsichord fanfare in D major.
   * - otherwise: dignified warm triad on steady audience.
   */
  public playCourtFanfare(promoted: boolean, jailed: boolean): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;

      if (jailed) {
        this.playTimpaniHit(t, 110.0, 73.42, 0.42, 0.185, master);
        this.playTimpaniHit(t + 0.92, 73.42, 55.0, 0.72, 0.21, master);

        this.playBrassChord(t, [146.83, 174.61, 220.0], 0.34, 680, 290, 0.14, master);
        this.playBrassChord(t + 0.3, [116.54, 146.83, 174.61], 0.34, 560, 240, 0.14, master);
        this.playBrassChord(t + 0.6, [110.0, 130.81, 164.81], 0.36, 460, 200, 0.14, master);
        this.playBrassChord(t + 0.92, [73.42, 110.0, 146.83], 0.95, 420, 150, 0.15, master);

        const lament: ReadonlyArray<{ freq: number; delay: number; dur: number; gain: number }> = [
          { freq: 349.23, delay: 0.0, dur: 0.42, gain: 0.082 }, // F4
          { freq: 329.63, delay: 0.16, dur: 0.4, gain: 0.075 }, // E4
          { freq: 293.66, delay: 0.3, dur: 0.42, gain: 0.078 }, // D4
          { freq: 261.63, delay: 0.46, dur: 0.4, gain: 0.075 }, // C4
          { freq: 233.08, delay: 0.6, dur: 0.45, gain: 0.078 }, // Bb3
          { freq: 220.0, delay: 0.76, dur: 0.48, gain: 0.075 }, // A3
          { freq: 146.83, delay: 0.92, dur: 0.95, gain: 0.088 }, // D3
        ];
        for (const n of lament) {
          this.playHarpsichordPluck(t + n.delay, n.freq, n.dur, n.gain, master);
        }
        return;
      }

      if (promoted) {
        this.playTimpaniHit(t, 110.0, 98.0, 0.22, 0.16, master);
        this.playTimpaniHit(t + 0.18, 146.83, 110.0, 0.24, 0.175, master);
        this.playTimpaniHit(t + 0.56, 146.83, 110.0, 0.32, 0.2, master);
        this.playTimpaniHit(t + 0.92, 146.83, 73.42, 0.62, 0.22, master);

        this.playBrassChord(t, [146.83, 220.0], 0.19, 1080, 520, 0.145, master);
        this.playBrassChord(t + 0.18, [146.83, 220.0], 0.16, 1160, 560, 0.15, master);
        this.playBrassChord(t + 0.34, [146.83, 185.0, 220.0], 0.24, 1340, 620, 0.165, master);
        this.playBrassChord(t + 0.56, [196.0, 246.94, 293.66], 0.36, 1440, 650, 0.175, master);
        this.playBrassChord(
          t + 0.92,
          [146.83, 185.0, 220.0, 293.66, 369.99],
          1.25,
          1750,
          520,
          0.185,
          master,
        );

        const flourish: ReadonlyArray<{ freq: number; delay: number; dur: number; gain: number }> = [
          { freq: PENTATONIC_HZ.D4, delay: 0.02, dur: 0.35, gain: 0.075 },
          { freq: PENTATONIC_HZ.Fs4, delay: 0.09, dur: 0.35, gain: 0.075 },
          { freq: PENTATONIC_HZ.A4, delay: 0.18, dur: 0.38, gain: 0.082 },
          { freq: PENTATONIC_HZ.D5, delay: 0.34, dur: 0.48, gain: 0.085 },
          { freq: PENTATONIC_HZ.A4, delay: 0.92, dur: 0.85, gain: 0.075 },
          { freq: PENTATONIC_HZ.D5, delay: 0.99, dur: 0.92, gain: 0.082 },
          { freq: PENTATONIC_HZ.Fs5, delay: 1.07, dur: 1.0, gain: 0.078 },
          { freq: PENTATONIC_HZ.A5, delay: 1.15, dur: 1.15, gain: 0.07 },
        ];
        for (const n of flourish) {
          this.playHarpsichordPluck(t + n.delay, n.freq, n.dur, n.gain, master);
        }
        return;
      }

      // Steady audience: dignified warm D major triad
      this.playBrassChord(t, [146.83, 220.0], 0.28, 820, 380, 0.11, master);
      this.playBrassChord(t + 0.22, [146.83, 185.0, 220.0, 293.66], 1.05, 960, 340, 0.13, master);

      this.playHarpsichordPluck(t + 0.22, PENTATONIC_HZ.D4, 0.72, 0.068, master);
      this.playHarpsichordPluck(t + 0.3, PENTATONIC_HZ.Fs4, 0.7, 0.068, master);
      this.playHarpsichordPluck(t + 0.38, PENTATONIC_HZ.A4, 0.74, 0.07, master);
      this.playHarpsichordPluck(t + 0.48, PENTATONIC_HZ.D5, 0.85, 0.065, master);
    });
  }

  /** Cozy warm wood/bell double chime for Pub save/restore. */
  public playSaveChime(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;

      this.playNoiseBurst(t, 0.035, 620, 1.4, 'bandpass', 0.042, master);

      const chimes = [
        { freq: PENTATONIC_HZ.A4, delay: 0.0, marimbaDur: 0.45, bellDur: 0.65, gain: 0.13, sparkle: false },
        { freq: PENTATONIC_HZ.D5, delay: 0.13, marimbaDur: 0.65, bellDur: 0.95, gain: 0.145, sparkle: true },
      ];

      for (const c of chimes) {
        const start = t + c.delay;
        this.playMarimbaNote(start, c.freq, c.marimbaDur, c.gain * 0.9, master);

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
    });
  }

  /** Crisp wave/rigging whoosh (bandpass noise swell) + bright rising departure fifth. */
  public playSailOut(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;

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
        waveEnv.gain.linearRampToValueAtTime(0.19, t + 0.2);
        waveEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);

        waveSrc.connect(waveFilter);
        waveFilter.connect(waveEnv);
        waveEnv.connect(master);

        waveSrc.start(t, Math.random() * 2.2, 0.74);
        waveSrc.stop(t + 0.74);

        const breezeSrc = ctx.createBufferSource();
        breezeSrc.buffer = noise;

        const breezeFilter = ctx.createBiquadFilter();
        breezeFilter.type = 'bandpass';
        breezeFilter.Q.value = 2.8;
        breezeFilter.frequency.setValueAtTime(920, t + 0.04);
        breezeFilter.frequency.exponentialRampToValueAtTime(2250, t + 0.36);

        const breezeEnv = ctx.createGain();
        breezeEnv.gain.setValueAtTime(0.0001, t + 0.04);
        breezeEnv.gain.linearRampToValueAtTime(0.065, t + 0.14);
        breezeEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);

        breezeSrc.connect(breezeFilter);
        breezeFilter.connect(breezeEnv);
        breezeEnv.connect(master);

        breezeSrc.start(t + 0.04, Math.random() * 2.2, 0.44);
        breezeSrc.stop(t + 0.44);
      }

      this.playChimeSequence(
        t + 0.06,
        [
          { freq: PENTATONIC_HZ.D4, delay: 0.0, dur: 0.62, gain: 0.13, sparkle: true },
          { freq: PENTATONIC_HZ.A4, delay: 0.18, dur: 0.92, gain: 0.155, sparkle: true },
        ],
        master,
      );
      this.playBrassChord(t + 0.24, [146.83, 220.0], 0.78, 1220, 460, 0.115, master);
    });
  }

  /**
   * Dual-detuned warm steamboat whistle chord (F4 + A4 + C5) with soft breathy
   * steam hiss swell for Ticket Office fast travel.
   */
  public playSteamWhistle(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;
      const chord = [NOTE.F4, NOTE.A4, NOTE.C5];
      const blasts = [
        { offset: 0, dur: 0.56, gain: 0.155 },
        { offset: 0.66, dur: 0.88, gain: 0.17 },
      ];

      for (const blast of blasts) {
        const start = t + blast.offset;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 1.6;
        filter.frequency.setValueAtTime(640, start);
        filter.frequency.exponentialRampToValueAtTime(1180, start + 0.12);
        filter.frequency.exponentialRampToValueAtTime(760, start + blast.dur);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, start);
        env.gain.linearRampToValueAtTime(blast.gain, start + 0.09);
        env.gain.setValueAtTime(blast.gain * 0.92, start + blast.dur * 0.68);
        env.gain.exponentialRampToValueAtTime(0.0001, start + blast.dur);

        filter.connect(env);
        env.connect(master);

        const perVoice = 1 / (chord.length * 2);
        for (const freq of chord) {
          // Warm dual-detuned pair per whistle pipe
          const oscSaw = ctx.createOscillator();
          oscSaw.type = 'sawtooth';
          oscSaw.frequency.setValueAtTime(freq * 0.996, start);
          oscSaw.frequency.linearRampToValueAtTime(freq * 0.998, start + 0.09);

          const oscTri = ctx.createOscillator();
          oscTri.type = 'triangle';
          oscTri.frequency.setValueAtTime(freq * 1.003, start);
          oscTri.frequency.linearRampToValueAtTime(freq * 1.002, start + 0.09);

          const vSaw = ctx.createGain();
          vSaw.gain.value = perVoice * 0.52;
          const vTri = ctx.createGain();
          vTri.gain.value = perVoice * 1.15;

          oscSaw.connect(vSaw);
          vSaw.connect(filter);
          oscTri.connect(vTri);
          vTri.connect(filter);

          oscSaw.start(start);
          oscTri.start(start);
          oscSaw.stop(start + blast.dur + 0.04);
          oscTri.stop(start + blast.dur + 0.04);
        }

        // Breathy steam hiss wrapping the pipe swell
        if (this.noiseBuffer) {
          const steam = ctx.createBufferSource();
          steam.buffer = this.noiseBuffer;

          const steamFilter = ctx.createBiquadFilter();
          steamFilter.type = 'bandpass';
          steamFilter.Q.value = 1.9;
          steamFilter.frequency.setValueAtTime(1450, start);
          steamFilter.frequency.exponentialRampToValueAtTime(1950, start + blast.dur * 0.6);

          const steamEnv = ctx.createGain();
          steamEnv.gain.setValueAtTime(0.0001, start);
          steamEnv.gain.linearRampToValueAtTime(0.068, start + 0.08);
          steamEnv.gain.exponentialRampToValueAtTime(0.0001, start + blast.dur + 0.04);

          steam.connect(steamFilter);
          steamFilter.connect(steamEnv);
          steamEnv.connect(master);
          steam.start(start, Math.random() * 2.1, blast.dur + 0.08);
          steam.stop(start + blast.dur + 0.08);
        }
      }
    });
  }

  /** Crisp brass compass click + tiny glass ping for bearings and Diary clues. */
  public playCompassTick(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;

      // Crisp brass detent click
      this.playNoiseBurst(t, 0.022, 3100, 2.8, 'bandpass', 0.09, master);
      this.playTone(t, 920, 420, 0.028, 'triangle', 0.075, master);

      // Tiny clear compass-glass ping
      const ping = ctx.createOscillator();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(2637.02, t + 0.006); // E7

      const pingEnv = ctx.createGain();
      pingEnv.gain.setValueAtTime(0.0001, t + 0.006);
      pingEnv.gain.linearRampToValueAtTime(0.055, t + 0.01);
      pingEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);

      ping.connect(pingEnv);
      pingEnv.connect(master);
      ping.start(t + 0.006);
      ping.stop(t + 0.18);
    });
  }

  /** Radiant ascending bell/kalimba arpeggio with shimmer for field relics / Royal Relic. */
  public playRelicFound(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;
      const arp = [
        { freq: NOTE.G4, delay: 0.0, dur: 0.68, gain: 0.145 },
        { freq: NOTE.B4, delay: 0.095, dur: 0.72, gain: 0.145 },
        { freq: NOTE.D5, delay: 0.19, dur: 0.85, gain: 0.155 },
        { freq: NOTE.G5, delay: 0.29, dur: 1.05, gain: 0.16 },
        { freq: NOTE.B5, delay: 0.4, dur: 1.25, gain: 0.135 },
        { freq: NOTE.D6, delay: 0.52, dur: 1.55, gain: 0.12 },
      ];

      for (const n of arp) {
        this.playKalimbaNote(t + n.delay, n.freq, n.dur * 0.72, n.gain * 0.85, master);
      }

      this.playChimeSequence(
        t + 0.04,
        arp.map((n, idx) => ({
          freq: n.freq,
          delay: n.delay,
          dur: n.dur,
          gain: n.gain * (idx >= 3 ? 0.82 : 0.68),
          sparkle: idx >= 2,
        })),
        master,
      );

      // Shimmering open-fifth halo chord
      this.playBrassChord(t + 0.18, [NOTE.G3, NOTE.D4, NOTE.B4], 1.45, 1180, 440, 0.09, master);
    });
  }

  /** Soothing warm resolving chord + soft breath swell for resting/curing fever. */
  public playRestHeal(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;

      // Soft warm breath swell
      if (this.noiseBuffer) {
        const breath = ctx.createBufferSource();
        breath.buffer = this.noiseBuffer;

        const bFilter = ctx.createBiquadFilter();
        bFilter.type = 'bandpass';
        bFilter.Q.value = 1.0;
        bFilter.frequency.setValueAtTime(340, t);
        bFilter.frequency.exponentialRampToValueAtTime(780, t + 0.45);
        bFilter.frequency.exponentialRampToValueAtTime(300, t + 1.25);

        const bEnv = ctx.createGain();
        bEnv.gain.setValueAtTime(0.0001, t);
        bEnv.gain.linearRampToValueAtTime(0.075, t + 0.36);
        bEnv.gain.exponentialRampToValueAtTime(0.0001, t + 1.32);

        breath.connect(bFilter);
        bFilter.connect(bEnv);
        bEnv.connect(master);
        breath.start(t, Math.random() * 2.1, 1.36);
        breath.stop(t + 1.36);
      }

      // Warm resolving progression: Csus4/G -> G major bloom
      this.playWarmPadChord(t, [NOTE.G3, NOTE.C4, NOTE.D4], 0.68, 0.115, master);
      this.playWarmPadChord(t + 0.34, [NOTE.G3, NOTE.B3, NOTE.D4, NOTE.G4], 1.42, 0.145, master);

      // Delicate soothing harp/kalimba resolution
      this.playKalimbaNote(t + 0.08, NOTE.C5, 0.62, 0.075, master);
      this.playKalimbaNote(t + 0.24, NOTE.D5, 0.72, 0.08, master);
      this.playKalimbaNote(t + 0.44, NOTE.B4, 0.92, 0.085, master);
      this.playKalimbaNote(t + 0.6, NOTE.G5, 1.15, 0.075, master);
    });
  }

  /** Subtle crisp parchment/brass button tap. */
  public playUiClick(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;
      this.playNoiseBurst(t, 0.02, 2400, 2.2, 'bandpass', 0.068, master);
      this.playTone(t, 640, 260, 0.032, 'triangle', 0.065, master);
    });
  }

  /** Crisp echo-sounder ping for the −120 m Glacial Bathymetry Lens & Diving Bell. */
  public playSonarPing(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;
      this.playTone(t, 1320, 1295, 0.58, 'sine', 0.14, master);
      this.playTone(t + 0.02, 2640, 2610, 0.24, 'sine', 0.045, master);
      this.playTone(t + 0.34, 1312, 1290, 0.36, 'sine', 0.055, master);
    });
  }

  /** Shimmering harmonic precessional chord for decoding a Megalith Star-Tablet or Triangulation. */
  public playSolsticeChord(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;
      const freqs = [NOTE.D4, NOTE.A4, NOTE.Fs5, NOTE.A5, NOTE.D6];
      for (let i = 0; i < freqs.length; i++) {
        this.playTone(t + i * 0.075, freqs[i], freqs[i], 1.65 - i * 0.12, 'triangle', 0.085 - i * 0.008, master);
      }
      this.playTone(t, NOTE.D3, NOTE.D3, 1.8, 'sine', 0.09, master);
    });
  }

  /** Pitch-mapped acoustic return echo when an active Sonar / Survey pulse crosses a target. */
  public playSonarEcho(
    kind: 'shelf' | 'masonry' | 'megalith' | 'settlement',
    strength: number,
  ): void {
    const s = Math.max(0.25, Math.min(1, strength));
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;
      if (kind === 'shelf') {
        const f = 310 + s * 80;
        this.playTone(t, f, f * 0.94, 0.28, 'sine', 0.055 * s, master);
      } else if (kind === 'settlement') {
        this.playTone(t, 440, 434, 0.22, 'triangle', 0.05 * s, master);
      } else if (kind === 'masonry') {
        const f = 560 + s * 120;
        this.playTone(t, f, f * 0.99, 0.42, 'triangle', 0.095 * s, master);
        this.playTone(t + 0.04, f * 1.5, f * 1.49, 0.3, 'sine', 0.045 * s, master);
      } else {
        this.playTone(t, 784, 780, 0.72, 'triangle', 0.12 * s, master);
        this.playTone(t + 0.03, 1175, 1170, 0.65, 'sine', 0.085 * s, master);
      }
    });
  }

  /** Mechanical winch transient + ascending tension tone during Push-Your-Luck strata pulls. */
  public playFieldPullTension(layer: 1 | 2 | 3, hazardPct: number): void {
    const h = Math.max(0, Math.min(1, hazardPct / 100));
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;
      this.playNoiseBurst(t, 0.08, 650 + layer * 240, 1.4, 'bandpass', 0.09, master);
      const base = 180 + layer * 55 + h * 190;
      this.playTone(t + 0.04, base, base * 1.18, 0.32, 'triangle', 0.11, master);
      if (h >= 0.65) {
        this.playTone(t + 0.14, base * 1.06, base * 0.96, 0.28, 'sawtooth', 0.045, master);
      }
    });
  }

  /** Warm brass-and-bell chord when banking field survey haul safely. */
  public playFieldBankSuccess(): void {
    this.withAudio((ctx, master) => {
      const t = ctx.currentTime;
      this.playTone(t, NOTE.D4, NOTE.D4, 0.42, 'triangle', 0.1, master);
      this.playTone(t + 0.08, NOTE.Fs4, NOTE.Fs4, 0.48, 'triangle', 0.1, master);
      this.playTone(t + 0.16, NOTE.A4, NOTE.A4, 0.65, 'sine', 0.12, master);
    });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.stopMusicScheduler();
    this.pendingCues = [];

    if (this.unlockListenersAttached && typeof window !== 'undefined') {
      const opts: EventListenerOptions = { capture: true };
      window.removeEventListener('pointerdown', this.handleGlobalUnlock, opts);
      window.removeEventListener('keydown', this.handleGlobalUnlock, opts);
      window.removeEventListener('touchstart', this.handleGlobalUnlock, opts);
      this.unlockListenersAttached = false;
    }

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
    this.musicGain?.disconnect();
    this.masterGain?.disconnect();
    this.compressor?.disconnect();

    this.ambientSource = null;
    this.ambientFilter = null;
    this.ambientGain = null;
    this.lfoFilter = null;
    this.lfoFilterGain = null;
    this.lfoGain = null;
    this.lfoGainDepth = null;
    this.musicGain = null;
    this.masterGain = null;
    this.compressor = null;
    this.noiseBuffer = null;

    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => {
        // Context may already be closed.
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Unlock, Resume & Queue Management
  // ---------------------------------------------------------------------------

  private withAudio(fn: QueuedCue, queueIfSuspended = true): void {
    if (this.muted || this.disposed) return;

    if (!this.ctx) {
      this.unlock();
    }
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;

    if (ctx.state === 'running') {
      fn(ctx, master);
      return;
    }

    if (ctx.state === 'suspended') {
      if (queueIfSuspended) {
        if (this.pendingCues.length >= MAX_PENDING_CUES) {
          this.pendingCues.shift();
        }
        this.pendingCues.push(fn);
      }
      this.ensureResume();
    }
  }

  private ensureResume(): void {
    const ctx = this.ctx;
    if (!ctx || this.disposed || this.resumeInFlight || ctx.state !== 'suspended') return;
    this.resumeInFlight = true;
    try {
      const result = ctx.resume();
      if (result && typeof result.then === 'function') {
        result
          .then(() => {
            this.resumeInFlight = false;
            if (this.disposed || !this.ctx || this.ctx.state !== 'running') return;
            this.flushPendingCues();
            this.applyAmbientProfile(this.musicMode, false);
            this.updateMusicBusGain();
            this.syncMusicScheduler();
          })
          .catch(() => {
            this.resumeInFlight = false;
            // Browser autoplay policy may defer resume until a stronger gesture.
          });
      } else {
        this.resumeInFlight = false;
      }
    } catch {
      this.resumeInFlight = false;
    }
  }

  private flushPendingCues(): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running' || this.muted || this.disposed) return;
    if (this.pendingCues.length === 0) return;

    const queued = this.pendingCues;
    this.pendingCues = [];
    for (const cue of queued) {
      try {
        cue(ctx, master);
      } catch {
        // Never let one cue abort subsequent queued cues.
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Ambient Bed & Generative Procedural Music Scheduler
  // ---------------------------------------------------------------------------

  private shouldPlayMusicGain(): boolean {
    return !this.muted && !this.musicMuted && this.musicMode !== 'off';
  }

  private updateMusicBusGain(): void {
    if (!this.ctx || !this.musicGain) return;
    const now = this.ctx.currentTime;
    const target = this.shouldPlayMusicGain() ? MUSIC_BUS_GAIN : 0;
    this.musicGain.gain.cancelScheduledValues(now);
    this.musicGain.gain.setTargetAtTime(target, now, 0.22);
  }

  private applyAmbientProfile(mode: MusicMode, immediate: boolean): void {
    const ctx = this.ctx;
    const filter = this.ambientFilter;
    const gain = this.ambientGain;
    const lfoFilter = this.lfoFilter;
    const lfoFilterGain = this.lfoFilterGain;
    const lfoGain = this.lfoGain;
    const lfoGainDepth = this.lfoGainDepth;
    if (!ctx || !filter || !gain || !lfoFilter || !lfoFilterGain || !lfoGain || !lfoGainDepth) {
      return;
    }

    const p = AMBIENT_PROFILES[mode];
    const now = ctx.currentTime;
    const tc = immediate ? 0.01 : 0.35;

    filter.Q.setTargetAtTime(p.q, now, tc);
    filter.frequency.setTargetAtTime(p.cutoff, now, tc);
    gain.gain.setTargetAtTime(p.gain, now, tc);
    lfoFilter.frequency.setTargetAtTime(p.lfoFilterFreq, now, tc);
    lfoFilterGain.gain.setTargetAtTime(p.lfoFilterDepth, now, tc);
    lfoGain.frequency.setTargetAtTime(p.lfoGainFreq, now, tc);
    lfoGainDepth.gain.setTargetAtTime(p.lfoGainDepth, now, tc);
  }

  private syncMusicScheduler(): void {
    if (typeof window === 'undefined') return;
    const active =
      !this.disposed &&
      !this.muted &&
      !this.musicMuted &&
      this.musicMode !== 'off' &&
      this.ctx !== null &&
      this.musicGain !== null &&
      this.ctx.state === 'running';

    if (!active) {
      this.stopMusicScheduler();
      return;
    }

    if (this.musicIntervalId !== null) return;
    if (this.ctx && this.nextNoteTime < this.ctx.currentTime) {
      this.nextNoteTime = this.ctx.currentTime + 0.08;
    }

    this.musicIntervalId = window.setInterval(() => {
      this.tickMusicScheduler();
    }, SCHEDULER_INTERVAL_MS);
    this.tickMusicScheduler();
  }

  private stopMusicScheduler(): void {
    if (this.musicIntervalId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.musicIntervalId);
    }
    this.musicIntervalId = null;
  }

  private tickMusicScheduler(): void {
    if (
      this.disposed ||
      this.muted ||
      this.musicMuted ||
      this.musicMode === 'off' ||
      !this.ctx ||
      !this.musicGain ||
      this.ctx.state !== 'running'
    ) {
      this.stopMusicScheduler();
      return;
    }

    const now = this.ctx.currentTime;
    if (this.nextNoteTime < now - 0.02) {
      this.nextNoteTime = now + 0.06;
    }

    let guard = 0;
    while (this.nextNoteTime < now + SCHEDULE_AHEAD_SEC && guard < 8) {
      const stepDur = this.scheduleMusicStep(this.musicMode, this.musicStep, this.nextNoteTime, this.musicGain);
      this.nextNoteTime += Math.max(0.14, stepDur);
      this.musicStep = (this.musicStep + 1) % 64;
      guard++;
    }
  }

  private scheduleMusicStep(mode: MusicMode, step: number, t: number, bus: GainNode): number {
    switch (mode) {
      case 'title':
        return this.scheduleTitleStep(step, t, bus);
      case 'seville':
        return this.scheduleSevilleStep(step, t, bus);
      case 'ocean':
        return this.scheduleOceanStep(step, t, bus);
      case 'village':
        return this.scheduleVillageStep(step, t, bus);
      case 'interior':
        return this.scheduleInteriorStep(step, t, bus);
      case 'port':
        return this.schedulePortStep(step, t, bus);
      case 'ancient':
        return this.scheduleAncientStep(step, t, bus);
      case 'off':
        return 0.5;
    }
  }

  /** 1920s archaeological mystery ostinato: deep pulse + celesta/harp precessional motif. */
  private scheduleAncientStep(step: number, t: number, bus: GainNode): number {
    const stepDur = 0.42;
    const motif: ReadonlyArray<number> = [
      NOTE.A3, NOTE.E4, NOTE.C5, NOTE.B4,
      NOTE.A4, NOTE.E4, NOTE.F4, NOTE.D4,
      NOTE.E4, NOTE.B4, NOTE.G4, NOTE.E4,
      NOTE.A4, NOTE.C5, NOTE.E5, NOTE.B4,
    ];
    const bass: ReadonlyArray<number> = [NOTE.A2, NOTE.F3, NOTE.G3, NOTE.E3];
    const idx = step % 16;
    const bar = Math.floor(idx / 4);
    const freq = motif[idx];

    this.playTone(t, freq, freq * 0.998, 0.52, 'triangle', 0.052, bus);
    if (idx % 2 === 0) {
      this.playTone(t, freq * 2, freq * 2, 0.24, 'sine', 0.022, bus);
    }
    if (idx % 4 === 0) {
      this.playTone(t, bass[bar], bass[bar], 1.45, 'sine', 0.068, bus);
    }
    if (step % 32 === 12) {
      this.playTone(t, 1320, 1300, 0.48, 'sine', 0.028, bus);
    }
    return stepDur;
  }

  /** Compass-rose harp/marimba D-major pentatonic ostinato. */
  private scheduleTitleStep(step: number, t: number, bus: GainNode): number {
    const stepDur = 0.34;
    const arpA: ReadonlyArray<number> = [
      NOTE.D4, NOTE.A4, NOTE.Fs4, NOTE.D5,
      NOTE.E4, NOTE.B4, NOTE.A4, NOTE.E5,
      NOTE.Fs4, NOTE.A4, NOTE.D5, NOTE.Fs5,
      NOTE.E5, NOTE.D5, NOTE.A4, NOTE.Fs4,
    ];
    const arpB: ReadonlyArray<number> = [
      NOTE.D4, NOTE.Fs4, NOTE.A4, NOTE.D5,
      NOTE.B3, NOTE.Fs4, NOTE.A4, NOTE.D5,
      NOTE.G3, NOTE.D4, NOTE.A4, NOTE.B4,
      NOTE.A4, NOTE.E4, NOTE.Fs4, NOTE.D4,
    ];
    const idx = step % 16;
    const barGroup = Math.floor(step / 16) % 2;
    const freq = (barGroup === 0 ? arpA : arpB)[idx];
    const accent = idx % 4 === 0 ? 1.15 : 0.85;

    this.playHarpPluck(t, freq, 1.15, 0.125 * accent, bus);
    if (idx % 2 === 1) {
      this.playMarimbaNote(t, freq * 0.5, 0.42, 0.068, bus);
    }
    if (idx === 0) {
      const pad = barGroup === 0 ? [NOTE.D3, NOTE.A3, NOTE.Fs4] : [NOTE.G3, NOTE.D4, NOTE.A4];
      this.playWarmPadChord(t, pad, 2.8, 0.095, bus);
    } else if (idx === 8) {
      const pad = barGroup === 0 ? [NOTE.A3, NOTE.E4] : [NOTE.A3, NOTE.D4, NOTE.Fs4];
      this.playWarmPadChord(t, pad, 2.5, 0.075, bus);
    }
    if (idx === 12 && (step % 32 === 12 || step % 32 === 28)) {
      this.playHarpPluck(t + stepDur * 0.5, NOTE.A5, 1.5, 0.06, bus);
    }
    return stepDur;
  }

  /** Warm Renaissance lute/harpsichord Andalusian motif (D minor / Phrygian flavor). */
  private scheduleSevilleStep(step: number, t: number, bus: GainNode): number {
    const stepDur = 0.295;
    const bar = Math.floor(step / 8) % 4; // Andalusian cadence: Dm -> C -> Bb -> A
    const beat = step % 8;

    const bassRoots = [NOTE.D3, NOTE.C3, NOTE.Bb3 * 0.5, NOTE.A2];
    const chordArps: ReadonlyArray<ReadonlyArray<number>> = [
      [NOTE.D4, NOTE.F4, NOTE.A4, NOTE.D5, NOTE.A4, NOTE.F4, NOTE.E4, NOTE.D4],
      [NOTE.C4, NOTE.E4, NOTE.G4, NOTE.C5, NOTE.G4, NOTE.E4, NOTE.F4, NOTE.E4],
      [NOTE.Bb3, NOTE.D4, NOTE.F4, NOTE.Bb4, NOTE.F4, NOTE.D4, NOTE.Eb4, NOTE.D4],
      [NOTE.A3, NOTE.D4, NOTE.E4, NOTE.A4, NOTE.G4, NOTE.F4, NOTE.E4, NOTE.D4],
    ];

    if (beat === 0 || beat === 4) {
      this.playHarpsichordPluck(t, bassRoots[bar], 0.85, beat === 0 ? 0.135 : 0.095, bus);
    }
    const mel = chordArps[bar][beat];
    if (mel && (beat !== 6 || Math.floor(step / 32) % 2 === 0)) {
      const gain = beat % 2 === 0 ? 0.115 : 0.088;
      this.playHarpsichordPluck(t, mel, 0.58, gain, bus);
    }
    if (beat === 3 || beat === 7) {
      this.playNoiseBurst(t, 0.032, 3200, 2.2, 'highpass', 0.022, bus);
    }
    return stepDur;
  }

  /** Airy drifting sustained open-fifth maritime chords + sparse bell notes. */
  private scheduleOceanStep(step: number, t: number, bus: GainNode): number {
    const stepDur = 0.78;
    const cycle = step % 16;
    const chords: ReadonlyArray<ReadonlyArray<number>> = [
      [NOTE.D3, NOTE.A3, NOTE.E4],
      [NOTE.G3, NOTE.D4],
      [NOTE.C3, NOTE.G3, NOTE.D4],
      [NOTE.A2, NOTE.E3, NOTE.A3],
    ];

    if (cycle % 4 === 0) {
      this.playWarmPadChord(t, chords[cycle / 4], 3.5, 0.105, bus);
    }

    const bellNotes: ReadonlyArray<number | null> = [
      NOTE.A4, null, NOTE.E5, null,
      null, NOTE.D5, null, NOTE.G5,
      NOTE.E5, null, null, NOTE.A4,
      NOTE.D5, null, null, null,
    ];
    const bell = bellNotes[cycle];
    if (bell !== null) {
      const drift = step % 32 >= 16 && cycle === 7 ? NOTE.A5 : bell;
      this.playBellNote(t + 0.06, drift, 2.6, 0.072, bus);
    }
    return stepDur;
  }

  /** Rhythmic warm hand-drum + pentatonic marimba groove. */
  private scheduleVillageStep(step: number, t: number, bus: GainNode): number {
    const stepDur = 0.268;
    const idx = step % 16;

    // Warm hand-drum pattern
    if (idx === 0 || idx === 6 || idx === 8 || idx === 14) {
      this.playHandDrumHit(t, idx === 0 || idx === 8 ? 96 : 114, idx % 8 === 0 ? 0.15 : 0.11, 0.2, bus);
    } else if (idx === 3 || idx === 11) {
      this.playHandDrumHit(t, 165, 0.072, 0.11, bus);
    }
    if (idx % 2 === 1) {
      this.playNoiseBurst(t, 0.028, 4200, 1.8, 'highpass', 0.026, bus);
    }

    // Pentatonic marimba groove
    const patternA: ReadonlyArray<number | null> = [
      NOTE.D4, null, NOTE.Fs4, NOTE.A4,
      NOTE.B4, null, NOTE.A4, null,
      NOTE.D5, null, NOTE.B4, NOTE.A4,
      NOTE.Fs4, null, NOTE.E4, null,
    ];
    const patternB: ReadonlyArray<number | null> = [
      NOTE.A4, null, NOTE.B4, NOTE.D5,
      NOTE.E5, null, NOTE.D5, NOTE.B4,
      NOTE.A4, null, NOTE.Fs4, NOTE.A4,
      NOTE.D4, null, null, NOTE.Fs4,
    ];
    const note = (Math.floor(step / 16) % 2 === 0 ? patternA : patternB)[idx];
    if (note !== null) {
      this.playMarimbaNote(t, note, 0.36, 0.125, bus);
    }
    return stepDur;
  }

  /** African-inspired kalimba/mbira polyrhythm + airy woodwind motif (G major pentatonic). */
  private scheduleInteriorStep(step: number, t: number, bus: GainNode): number {
    const stepDur = 0.272;
    const idx = step % 16;

    // 4/4 interlocking kalimba ostinato
    const kalimbaLow: ReadonlyArray<number | null> = [
      NOTE.G3, null, NOTE.D4, null,
      NOTE.G3, NOTE.B3, null, NOTE.D4,
      NOTE.E3, null, NOTE.B3, null,
      NOTE.A3, null, NOTE.D4, null,
    ];
    // 3-against-4 upper mbira polyrhythm
    const kalimbaHigh: ReadonlyArray<number> = [
      NOTE.B4, NOTE.D5, NOTE.G4,
      NOTE.E5, NOTE.D5, NOTE.A4,
    ];
    const kLow = kalimbaLow[idx];
    if (kLow !== null) {
      this.playKalimbaNote(t, kLow, 0.48, 0.105, bus);
    }
    if (step % 3 === 0 || step % 16 === 10) {
      const kHigh = kalimbaHigh[Math.floor(step / 2) % kalimbaHigh.length];
      this.playKalimbaNote(t, kHigh, 0.44, 0.088, bus);
    }

    // Soft shaker / gourd pulse
    if (idx % 2 === 0) {
      this.playNoiseBurst(t, 0.025, 4800, 1.6, 'highpass', idx % 4 === 0 ? 0.026 : 0.018, bus);
    }
    if (idx === 0 || idx === 10) {
      this.playHandDrumHit(t, idx === 0 ? 84 : 108, 0.095, 0.22, bus);
    }

    // Airy wooden flute/woodwind motif drifting on long breaths
    const fluteIdx = step % 32;
    if (fluteIdx === 0) {
      this.playFluteNote(t, NOTE.G4, 1.1, 0.072, bus);
    } else if (fluteIdx === 8) {
      this.playFluteNote(t, NOTE.B4, 1.05, 0.068, bus);
    } else if (fluteIdx === 16) {
      this.playFluteNote(t, NOTE.D5, 1.35, 0.068, bus);
    } else if (fluteIdx === 24) {
      this.playFluteNote(t, NOTE.A4, 1.25, 0.062, bus);
    }
    return stepDur;
  }

  /** Jaunty 1890s harbor waltz (3/4 feel) with marimba + soft brass pulse. */
  private schedulePortStep(step: number, t: number, bus: GainNode): number {
    const stepDur = 0.34;
    const bar = Math.floor(step / 3) % 4; // G -> D -> C -> G waltz
    const beat = step % 3;

    const basses = [NOTE.G3 * 0.5, NOTE.D3, NOTE.C3, NOTE.G3 * 0.5];
    const chords: ReadonlyArray<ReadonlyArray<number>> = [
      [NOTE.B3, NOTE.D4],
      [NOTE.A3, NOTE.Fs4],
      [NOTE.G3, NOTE.E4],
      [NOTE.B3, NOTE.D4],
    ];
    const melody: ReadonlyArray<ReadonlyArray<number | null>> = [
      [NOTE.G4, NOTE.B4, NOTE.D5],
      [NOTE.D5, NOTE.A4, NOTE.Fs4],
      [NOTE.E4, NOTE.G4, NOTE.C5],
      [NOTE.B4, null, NOTE.G4],
    ];

    if (beat === 0) {
      // Oom: warm low brass/marimba bass
      this.playBrassChord(t, [basses[bar]], 0.28, 360, 180, 0.11, bus);
      this.playMarimbaNote(t, basses[bar] * 2, 0.28, 0.075, bus);
    } else {
      // Pah-pah: soft brass chord pulse
      this.playBrassChord(t, chords[bar], 0.19, 640, 290, 0.078, bus);
    }

    const m = melody[bar][beat];
    if (m !== null) {
      this.playMarimbaNote(t, m, 0.34, beat === 0 ? 0.125 : 0.1, bus);
    }
    return stepDur;
  }

  // ---------------------------------------------------------------------------
  // Voice Synthesis Primitives
  // ---------------------------------------------------------------------------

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
    filter.frequency.value = 300;
    filter.Q.value = 0.75;

    const gain = ctx.createGain();
    gain.gain.value = 0.095;

    // Slow LFO modulating ocean/breeze cutoff swell
    const lfoFilter = ctx.createOscillator();
    lfoFilter.type = 'sine';
    lfoFilter.frequency.value = 0.085;
    const lfoFilterGain = ctx.createGain();
    lfoFilterGain.gain.value = 135;
    lfoFilter.connect(lfoFilterGain);
    lfoFilterGain.connect(filter.frequency);

    // Slightly offset LFO modulating surf volume
    const lfoGain = ctx.createOscillator();
    lfoGain.type = 'sine';
    lfoGain.frequency.value = 0.068;
    const lfoGainDepth = ctx.createGain();
    lfoGainDepth.gain.value = 0.042;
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
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const target = dest ?? this.masterGain;
    if (!ctx || !target) return;

    for (const note of notes) {
      const start = baseTime + note.delay;

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, start);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(note.gain, start + 0.016);
      env.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);

      osc.connect(env);
      env.connect(target);
      osc.start(start);
      osc.stop(start + note.dur + 0.04);

      const overtone = ctx.createOscillator();
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(note.freq * (note.sparkle ? 3 : 2), start);

      const overEnv = ctx.createGain();
      overEnv.gain.setValueAtTime(0.0001, start);
      overEnv.gain.linearRampToValueAtTime(note.gain * (note.sparkle ? 0.34 : 0.16), start + 0.01);
      overEnv.gain.exponentialRampToValueAtTime(0.0001, start + note.dur * (note.sparkle ? 0.7 : 0.45));

      overtone.connect(overEnv);
      overEnv.connect(target);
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
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const target = dest ?? this.masterGain;
    if (!ctx || !target) return;

    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + durationSec);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(env);
    env.connect(target);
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
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const noise = this.noiseBuffer;
    const target = dest ?? this.masterGain;
    if (!ctx || !noise || !target) return;

    const src = ctx.createBufferSource();
    src.buffer = noise;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freqHz;
    filter.Q.value = q;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    src.connect(filter);
    filter.connect(env);
    env.connect(target);
    src.start(startTime, Math.random() * 2.5, durationSec + 0.02);
    src.stop(startTime + durationSec + 0.02);
  }

  private playHandDrumHit(
    startTime: number,
    baseFreq: number,
    peakGain: number,
    durationSec: number,
    dest?: AudioNode,
  ): void {
    this.playTone(startTime, baseFreq * 1.42, baseFreq * 0.68, durationSec, 'sine', peakGain, dest);
    this.playNoiseBurst(startTime, 0.04, baseFreq * 3.8, 1.5, 'bandpass', peakGain * 0.28, dest);
  }

  private playMarimbaNote(
    startTime: number,
    freq: number,
    durationSec: number,
    peakGain: number,
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const target = dest ?? this.masterGain;
    if (!ctx || !target) return;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.007);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    const wood = ctx.createOscillator();
    wood.type = 'triangle';
    wood.frequency.setValueAtTime(freq * 3.98, startTime);

    const woodEnv = ctx.createGain();
    woodEnv.gain.setValueAtTime(0.0001, startTime);
    woodEnv.gain.linearRampToValueAtTime(peakGain * 0.24, startTime + 0.003);
    woodEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.min(0.09, durationSec * 0.28));

    osc.connect(env);
    env.connect(target);
    wood.connect(woodEnv);
    woodEnv.connect(target);

    osc.start(startTime);
    wood.start(startTime);
    osc.stop(startTime + durationSec + 0.03);
    wood.stop(startTime + Math.min(0.11, durationSec * 0.32) + 0.02);
  }

  private playKalimbaNote(
    startTime: number,
    freq: number,
    durationSec: number,
    peakGain: number,
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const target = dest ?? this.masterGain;
    if (!ctx || !target) return;

    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(freq, startTime);

    const bodyEnv = ctx.createGain();
    bodyEnv.gain.setValueAtTime(0.0001, startTime);
    bodyEnv.gain.linearRampToValueAtTime(peakGain, startTime + 0.004);
    bodyEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    // Metallic thumb-piano tine overtone
    const tine = ctx.createOscillator();
    tine.type = 'triangle';
    tine.frequency.setValueAtTime(freq * 5.4, startTime);

    const tineEnv = ctx.createGain();
    tineEnv.gain.setValueAtTime(0.0001, startTime);
    tineEnv.gain.linearRampToValueAtTime(peakGain * 0.16, startTime + 0.002);
    tineEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.min(0.08, durationSec * 0.25));

    body.connect(bodyEnv);
    bodyEnv.connect(target);
    tine.connect(tineEnv);
    tineEnv.connect(target);

    body.start(startTime);
    tine.start(startTime);
    body.stop(startTime + durationSec + 0.03);
    tine.stop(startTime + Math.min(0.1, durationSec * 0.3) + 0.02);
  }

  private playHarpPluck(
    startTime: number,
    freq: number,
    durationSec: number,
    peakGain: number,
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const target = dest ?? this.masterGain;
    if (!ctx || !target) return;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(3600, freq * 4.5), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(260, freq * 1.15), startTime + durationSec);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    const oscA = ctx.createOscillator();
    oscA.type = 'triangle';
    oscA.frequency.setValueAtTime(freq, startTime);

    const oscB = ctx.createOscillator();
    oscB.type = 'sine';
    oscB.frequency.setValueAtTime(freq * 2, startTime);
    const gB = ctx.createGain();
    gB.gain.value = 0.22;

    oscA.connect(filter);
    oscB.connect(gB);
    gB.connect(filter);
    filter.connect(env);
    env.connect(target);

    oscA.start(startTime);
    oscB.start(startTime);
    oscA.stop(startTime + durationSec + 0.04);
    oscB.stop(startTime + durationSec + 0.04);
  }

  private playBellNote(
    startTime: number,
    freq: number,
    durationSec: number,
    peakGain: number,
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const target = dest ?? this.masterGain;
    if (!ctx || !target) return;

    const partials = [
      { ratio: 1.0, weight: 1.0, decay: 1.0 },
      { ratio: 2.0, weight: 0.35, decay: 0.65 },
      { ratio: 3.01, weight: 0.14, decay: 0.42 },
    ];
    for (const p of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * p.ratio, startTime);

      const dur = durationSec * p.decay;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peakGain * p.weight, startTime + 0.025);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

      osc.connect(env);
      env.connect(target);
      osc.start(startTime);
      osc.stop(startTime + dur + 0.04);
    }
  }

  private playFluteNote(
    startTime: number,
    freq: number,
    durationSec: number,
    peakGain: number,
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const target = dest ?? this.masterGain;
    if (!ctx || !target) return;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 0.992, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq, startTime + 0.08);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.12);
    env.gain.setValueAtTime(peakGain * 0.85, startTime + durationSec * 0.65);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(env);
    env.connect(target);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.04);

    // Subtle airy breath overtone
    this.playNoiseBurst(startTime, Math.min(0.26, durationSec * 0.4), freq * 2.2, 4.0, 'bandpass', peakGain * 0.25, target);
  }

  private playWarmPadChord(
    startTime: number,
    freqs: ReadonlyArray<number>,
    durationSec: number,
    peakGain: number,
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const target = dest ?? this.masterGain;
    if (!ctx || !target) return;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.8;
    filter.frequency.setValueAtTime(520, startTime);
    filter.frequency.exponentialRampToValueAtTime(860, startTime + durationSec * 0.35);
    filter.frequency.exponentialRampToValueAtTime(380, startTime + durationSec);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.32, durationSec * 0.3));
    env.gain.setValueAtTime(peakGain * 0.8, startTime + durationSec * 0.68);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    filter.connect(env);
    env.connect(target);

    const perVoice = 1 / Math.max(1, freqs.length);
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], startTime);

      const vg = ctx.createGain();
      vg.gain.value = perVoice;
      osc.connect(vg);
      vg.connect(filter);
      osc.start(startTime);
      osc.stop(startTime + durationSec + 0.05);
    }
  }

  private playTimpaniHit(
    startTime: number,
    startFreq: number,
    endFreq: number,
    durationSec: number,
    peakGain: number,
    dest?: AudioNode,
  ): void {
    this.playTone(startTime, startFreq, endFreq, durationSec, 'triangle', peakGain, dest);
    this.playTone(startTime, startFreq * 0.5, endFreq * 0.5, durationSec * 1.05, 'sine', peakGain * 0.65, dest);
    this.playNoiseBurst(startTime, 0.055, 280, 1.0, 'lowpass', peakGain * 0.35, dest);
  }

  private playBrassChord(
    startTime: number,
    freqs: ReadonlyArray<number>,
    durationSec: number,
    cutoffStart: number,
    cutoffEnd: number,
    peakGain: number,
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const target = dest ?? this.masterGain;
    if (!ctx || !target) return;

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
    env.connect(target);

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
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const target = dest ?? this.masterGain;
    if (!ctx || !target) return;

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
    env.connect(target);

    saw.start(startTime);
    tri.start(startTime);
    saw.stop(startTime + durationSec + 0.03);
    tri.stop(startTime + durationSec + 0.03);
  }
}
