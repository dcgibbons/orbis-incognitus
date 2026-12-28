/**
 * SimulationClock tracks year/month/week cadence, pause/speed controls,
 * and hemisphere-aware seasonal calculation.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { ClockSpeed, ClockState, Season } from '../types.ts';

export const MONTH_NAMES = [
  'JAN.',
  'FEB.',
  'MAR.',
  'APR.',
  'MAY',
  'JUNE',
  'JULY',
  'AUG.',
  'SEP.',
  'OCT.',
  'NOV.',
  'DEC.',
] as const;

export const WEEKS_PER_MONTH = 4;
export const MONTHS_PER_YEAR = 12;
export const SECONDS_PER_WEEK_AT_1X = 1.5;

export class SimulationClock {
  private state: ClockState;
  private accumulator = 0;
  private lastActiveSpeed: Exclude<ClockSpeed, 0> = 1;
  private onTick?: (state: ClockState) => void;

  constructor(
    startYear: number,
    endYear: number,
    initialMonth = 0,
    onTick?: (state: ClockState) => void,
  ) {
    const month = ((Math.floor(initialMonth) % MONTHS_PER_YEAR) + MONTHS_PER_YEAR) % MONTHS_PER_YEAR;
    this.state = {
      year: startYear,
      month,
      week: 0,
      totalWeeks: 0,
      speed: 1,
      paused: false,
      endYear,
    };
    this.onTick = onTick;
  }

  getState(): ClockState {
    return { ...this.state };
  }

  setOnTick(cb: ((state: ClockState) => void) | undefined): void {
    this.onTick = cb;
  }

  setSpeed(speed: ClockSpeed): void {
    this.state.speed = speed;
    if (speed === 0) {
      this.state.paused = true;
    } else {
      this.lastActiveSpeed = speed;
      this.state.paused = false;
    }
    this.onTick?.(this.getState());
  }

  togglePause(): boolean {
    if (this.state.paused) {
      this.state.paused = false;
      if (this.state.speed === 0) {
        this.state.speed = this.lastActiveSpeed;
      }
    } else {
      this.state.paused = true;
    }
    this.onTick?.(this.getState());
    return this.state.paused;
  }

  setMonth(month: number): void {
    const normalized =
      ((Math.floor(month) % MONTHS_PER_YEAR) + MONTHS_PER_YEAR) % MONTHS_PER_YEAR;
    this.state.month = normalized;
    this.onTick?.(this.getState());
  }

  /**
   * Advances simulation calendar cleanly by the given number of whole months,
   * rolling years as needed and invoking onTick.
   */
  advanceMonths(months: number): void {
    const whole = Math.floor(months);
    if (!Number.isFinite(whole) || whole <= 0) {
      return;
    }
    const totalMonths = this.state.year * MONTHS_PER_YEAR + this.state.month + whole;
    this.state.year = Math.floor(totalMonths / MONTHS_PER_YEAR);
    this.state.month = ((totalMonths % MONTHS_PER_YEAR) + MONTHS_PER_YEAR) % MONTHS_PER_YEAR;
    this.state.totalWeeks += whole * WEEKS_PER_MONTH;
    this.onTick?.(this.getState());
  }

  /** Copies clock state fields cleanly into this clock instance. */
  setState(next: ClockState): void {
    this.state = {
      year: next.year,
      month: ((Math.floor(next.month) % MONTHS_PER_YEAR) + MONTHS_PER_YEAR) % MONTHS_PER_YEAR,
      week: Math.max(0, Math.min(WEEKS_PER_MONTH - 1, Math.floor(next.week))),
      totalWeeks: Math.max(0, Math.floor(next.totalWeeks)),
      speed: next.speed,
      paused: Boolean(next.paused),
      endYear: next.endYear,
    };
    if (next.speed !== 0) {
      this.lastActiveSpeed = next.speed;
    }
    this.accumulator = 0;
    this.onTick?.(this.getState());
  }

  /**
   * Advances simulation time by dtSeconds. Returns true if one or more weeks ticked.
   */
  advance(dtSeconds: number): boolean {
    if (this.state.paused || this.state.speed === 0 || dtSeconds <= 0) {
      return false;
    }
    this.accumulator += dtSeconds * this.state.speed;
    let ticked = false;
    let safety = 0;

    while (this.accumulator >= SECONDS_PER_WEEK_AT_1X && safety < 520) {
      this.accumulator -= SECONDS_PER_WEEK_AT_1X;
      this.state.week++;
      this.state.totalWeeks++;
      if (this.state.week >= WEEKS_PER_MONTH) {
        this.state.week = 0;
        this.state.month++;
        if (this.state.month >= MONTHS_PER_YEAR) {
          this.state.month = 0;
          this.state.year++;
        }
      }
      ticked = true;
      safety++;
      this.onTick?.(this.getState());
    }

    return ticked;
  }

  /** Hemisphere-aware season for a given latitude in degrees (positive = North). */
  getSeason(latitudeDeg: number): Season {
    const m = this.state.month;
    const isNorth = latitudeDeg >= 0;
    if (m >= 2 && m <= 4) return isNorth ? 'spring' : 'autumn';
    if (m >= 5 && m <= 7) return isNorth ? 'summer' : 'winter';
    if (m >= 8 && m <= 10) return isNorth ? 'autumn' : 'spring';
    return isNorth ? 'winter' : 'summer';
  }

  getDateLabel(): string {
    return `${MONTH_NAMES[this.state.month]} ${this.state.year} · WK ${this.state.week + 1}`;
  }
}
