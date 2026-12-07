/**
 * TimeSystem — game clock, day/night, seasons, speed control 1x–20x.
 * TIME COMPLEXITY SYSTEM:
 *  - Ticks are simulated work units; every action declares a tick cost.
 *  - Total world time complexity per second = agents × actions/sec.
 *  - The scheduler staggers agents across frames so per-frame cost stays O(n/4).
 */
import { DAY_SECONDS, FIXED_DT, SPEEDS, Speed } from './constants';

export interface ClockState {
  tick: number;        // sim-seconds elapsed at 1x
  day: number;
  hour: number;        // 0..24
  minute: number;
  season: 'spring' | 'summer' | 'autumn' | 'winter';
  year: number;
  daylight: number;    // 0..1
}

const DAY_TICKS = DAY_SECONDS;         // 1 tick = 1 sim-second at 1x
const SEASON_DAYS = 12;
const DAYS_PER_YEAR = SEASON_DAYS * 4;

export class TimeSystem {
  state: ClockState = {
    tick: 0, day: 1, hour: 6, minute: 0, season: 'spring', year: 1, daylight: 1
  };
  speed: Speed = 1;
  private acc = 0;

  /** Advance by real frame delta (seconds). Returns number of sim ticks to run. */
  advance(realDt: number): number {
    this.acc += realDt * this.speed;
    const ticks = Math.min(Math.floor(this.acc / FIXED_DT), 40); // clamp: never more than 40 ticks/frame
    this.acc -= ticks * FIXED_DT;
    for (let i = 0; i < ticks; i++) this.tick();
    return ticks;
  }

  private tick(): void {
    this.state.tick++;
    const dayFrac = (this.state.tick % DAY_TICKS) / DAY_TICKS;
    this.state.hour = Math.floor(dayFrac * 24);
    this.state.minute = Math.floor((dayFrac * 24 % 1) * 60);
    const day = Math.floor(this.state.tick / DAY_TICKS) + 1;
    if (day !== this.state.day) this.onNewDay(day);
    // Smooth daylight curve: 0 at midnight, 1 at noon.
    this.state.daylight = Math.max(0, Math.sin(dayFrac * Math.PI));
  }

  private onNewDay(day: number): void {
    this.state.day = day;
    if ((day - 1) % SEASON_DAYS === 0 && day > 1) {
      const order = ['spring', 'summer', 'autumn', 'winter'] as const;
      this.state.season = order[(order.indexOf(this.state.season) + 1) % 4];
      if (this.state.season === 'spring') this.state.year++;
    }
  }

  setSpeed(s: Speed): void { this.speed = s; }
  cycleSpeed(): void {
    const i = SPEEDS.indexOf(this.speed);
    this.speed = SPEEDS[(i + 1) % SPEEDS.length];
  }

  isNight(): boolean { return this.state.daylight < 0.25; }
  get timeLabel(): string {
    const s = this.state;
    return `Day ${s.day} · ${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')} · ${s.season} Y${s.year}`;
  }
}
