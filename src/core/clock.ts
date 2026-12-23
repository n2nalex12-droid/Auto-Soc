/**
 * Clock: the simulation heartbeat. One tick = one simulated second; a day
 * is DAY_TICKS ticks long. The clock also answers the two questions the 3D
 * renderer asks every frame — hour() and daylight().
 */

/** Ticks per simulated day (75 real seconds at 1x speed, 60 ticks/s). */
export const DAY_TICKS = 4500;

/** Ticks of one hour. */
export const HOUR_TICKS = DAY_TICKS / 24;

/** Supported simulation speeds. */
export const SPEEDS = [1, 5, 10, 20] as const;
export type Speed = (typeof SPEEDS)[number];

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export class Clock {
  /** Whole ticks since boot (start at 09:00 AM so the 3D world opens in bright daylight). */
  tick = Math.round(HOUR_TICKS * 9);
  /** Speed multiplier for real-time advancement. */
  speed: Speed = 1;
  /** Frozen (space bar). */
  paused = false;

  private accumulator = 0;

  get day(): number { return Math.floor(this.tick / DAY_TICKS); }

  /** Hour of day 0..24. */
  hour(): number {
    return ((this.tick % DAY_TICKS) / DAY_TICKS) * 24;
  }

  /** Day of season (0..29) — 12 days per month for faster season turns. */
  dayOfSeason(): number {
    return this.day % 12;
  }

  season(): Season {
    const m = Math.floor(this.day / 12) % 4;
    return (['spring', 'summer', 'autumn', 'winter'] as const)[m]!;
  }

  /** Sun intensity 0..1 — drives sky, terrain and agent behaviour. */
  daylight(): number {
    const h = this.hour();
    // sunrise 6:00, sunset 19:00, smooth cosine window
    if (h < 5 || h > 20) return 0;
    if (h < 6) return (h - 5) / 1 * 0.25;
    if (h > 19) return Math.max(0, 1 - (h - 19) / 1.25);
    return 0.25 + 0.75 * Math.sin(((h - 6) / 13) * Math.PI);
  }

  /** True through the night hours. */
  get night(): boolean {
    return this.daylight() < 0.15;
  }

  /** Human label for the HUD. */
  get timeLabel(): string {
    const h = Math.floor(this.hour());
    const m = Math.floor((this.hour() - h) * 60);
    const day = this.day;
    const season = this.season();
    return `Day ${day} ${season} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  /**
   * Advance by real elapsed seconds; returns how many sim ticks fired.
   * A tick is simulated at fixed rate: speed ticks per real second.
   */
  advance(realDt: number): number {
    if (this.paused) return 0;
    this.accumulator += realDt * this.speed * 60;
    let fired = 0;
    while (this.accumulator >= 1) {
      this.accumulator -= 1;
      this.tick++;
      fired++;
      if (fired > 400) break; // runaway guard on huge frames
    }
    return fired;
  }

  cycleSpeed(): void {
    const i = SPEEDS.indexOf(this.speed);
    this.speed = SPEEDS[(i + 1) % SPEEDS.length]!;
  }

  setSpeed(s: Speed): void {
    this.speed = s;
    this.paused = false;
  }

  togglePause(): void {
    this.paused = !this.paused;
  }
}
