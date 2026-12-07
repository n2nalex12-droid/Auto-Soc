/** Global simulation constants — tuned for 60 FPS and 3-4 hour sessions. */

/** World is a 100 m radius circle => 200 m across. */
export const WORLD_RADIUS_M = 100;
/** 1 world meter = 32 screen pixels at zoom 1. */
export const PX_PER_M = 32;
/** Simulation grid: 1 cell = 1 meter. */
export const GRID = 200;
/** Length of one game day at 1x speed, in real seconds (60–90 s band). */
export const DAY_SECONDS = 75;
/** Fixed timestep of the simulation in seconds. */
export const FIXED_DT = 1 / 60;
/** Supported time speeds. */
export const SPEEDS = [1, 5, 10, 20] as const;
export type Speed = (typeof SPEEDS)[number];

/** Hard rule #2: daily survival tax in credits. */
export const DAILY_SURVIVAL_TAX = 1.0;
/** Trust thresholds: >= +40 alliance, <= -30 hostility. */
export const TRUST_ALLY = 40;
export const TRUST_ENEMY = -30;
/** Initial population. */
export const INITIAL_AGENTS = 24;
/** Population cap for performance. */
export const MAX_AGENTS = 240;

export const COLORS = {
  grass: '#7aa860', forest: '#3e6b3a', rock: '#8d8d99',
  water: '#4a90c2', deep: '#3a6fa8', sand: '#b5a582',
  agent: '#e8f4ff', allied: '#ffd27f', hostile: '#ff8f8f',
  building: '#8a6d4a', incomplete: '#5a4a35'
} as const;
