/**
 * Deterministic seeded PRNG (Mulberry32) with Irwin-Hall bell-curve helper.
 *
 * Boundary: zero Three.js or DOM imports.
 */

export function hashSeed(seed: string | number): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (seed | 0) >>> 0;
  }
  const str = String(seed);
  let h = 0x811c9dc5; // FNV-1a 32-bit offset basis
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export class SeededRng {
  readonly seed: string | number;
  private state: number;

  constructor(seed: string | number = 1492) {
    this.seed = seed;
    this.state = hashSeed(seed);
  }

  /** Returns a uniform float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns an integer in [min, maxInclusive]. */
  int(min: number, maxInclusive: number): number {
    const lo = Math.ceil(Math.min(min, maxInclusive));
    const hi = Math.floor(Math.max(min, maxInclusive));
    if (lo === hi) return lo;
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  /** Returns a float in [min, max). */
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Returns true with probability p (clamped conceptually to [0, 1]). */
  chance(p: number): boolean {
    if (p <= 0) return false;
    if (p >= 1) return true;
    return this.next() < p;
  }

  /**
   * Returns an Irwin-Hall bell-curve sample in [0, 1] by averaging `samples`
   * uniform draws (default 12).
   */
  bell(samples = 12): number {
    const count = Math.max(1, Math.floor(samples));
    let sum = 0;
    for (let i = 0; i < count; i++) {
      sum += this.next();
    }
    return sum / count;
  }

  /** Picks a uniform random element from a non-empty array. */
  pick<T>(arr: readonly T[]): T {
    if (arr.length === 0) {
      throw new Error('SeededRng.pick called with empty array');
    }
    return arr[Math.floor(this.next() * arr.length)];
  }
}
