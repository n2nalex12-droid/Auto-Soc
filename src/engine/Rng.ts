/**
 * Seeded RNG (mulberry32) — deterministic worlds.
 */
export class RNG {
  private s: number;
  constructor(seed: number) { this.s = seed >>> 0; }

  next(): number {
    this.s = (this.s + 0x6D2B79F5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number { return min + this.next() * (max - min); }
  int(min: number, max: number): number { return Math.floor(this.range(min, max + 1)); }
  chance(p: number): boolean { return this.next() < p; }
  pick<T>(arr: readonly T[]): T { return arr[this.int(0, arr.length - 1)]; }
}

/** Deterministic hash-based pseudo-random from coordinates (for terrain). */
export function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise built on hash2. */
export function valueNoise(x: number, y: number, seed: number, scale = 0.05): number {
  const fx = x * scale, fy = y * scale;
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = fx - x0, ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
  const a = hash2(x0, y0, seed), b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed), d = hash2(x0 + 1, y0 + 1, seed);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}

export const clamp = (v: number, lo: number, hi: number) => v < lo ? lo : v > hi ? hi : v;
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) ** 2 + (ay - by) ** 2;

const NAME_A = ['Ka', 'Or', 'Br', 'Ti', 'Ne', 'Ur', 'Ve', 'Mi', 'Se', 'Do', 'It', 'Ry', 'Os', 'Pe', 'Lu', 'Ga', 'Ni', 'To', 'Es', 'Wy'];
const NAME_B = ['ak', 'ith', 'or', 'una', 'esh', 'arn', 'il', 'ok', 'ari', 'um', 'eth', 'ora', 'ik', 'al', 'ir'];
export function generateName(rng: RNG): string {
  return rng.pick(NAME_A) + rng.pick(NAME_B);
}
