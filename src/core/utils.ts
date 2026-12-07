/**
 * Core utilities: deterministic RNG, value noise (fbm), math helpers.
 * Pure functions only — no DOM, no three.js.
 */

/** Clamp v into [a, b]. */
export function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

/** Linear interpolation. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Distance in the 2D world plane. */
export function dist2(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

/**
 * Rand — small, fast, seedable PRNG (mulberry32). Deterministic across
 * reloads so a seed always reproduces the same civilization.
 */
export class Rand {
  private s: number;

  constructor(seed: number) {
    this.s = seed >>> 0;
    if (this.s === 0) this.s = 0x9e3779b9;
  }

  /** Float in [0, 1). */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Float in [a, b). */
  range(a: number, b: number): number {
    return a + this.next() * (b - a);
  }

  /** Integer in [a, b] inclusive. */
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }

  /** True with probability p. */
  chance(p: number): boolean {
    return this.next() < p;
  }

  /** Random element of arr (arr must be non-empty). */
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)]!;
  }

  /** Approximately-normal float (mean 0, sd ~1) via central limit. */
  gauss(): number {
    return (this.next() + this.next() + this.next() + this.next() - 2) * 0.8;
  }
}

/** Hash an integer into [0, 1) — stable per id, no state needed. */
export function hash01(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Noise — 2D value noise with fractal octaves (fbm). Deterministic from the
 * seed, smooth in space, used for terrain / biome generation.
 */
export class Noise {
  private perm: Uint8Array;

  constructor(rand: Rand) {
    this.perm = new Uint8Array(512);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rand.next() * (i + 1));
      const t = p[i]!;
      p[i] = p[j]!;
      p[j] = t;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255]!;
  }

  private grad(hash: number, x: number, y: number): number {
    switch (hash & 7) {
      case 0: return x + y;
      case 1: return x - y;
      case 2: return -x + y;
      case 3: return -x - y;
      case 4: return x;
      case 5: return -x;
      case 6: return y;
      default: return -y;
    }
  }

  /** Perlin-ish noise in ~[-1, 1]. */
  private value(x: number, y: number): number {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const aa = this.perm[(this.perm[xi & 255]! + yi) & 255]!;
    const ba = this.perm[(this.perm[(xi + 1) & 255]! + yi) & 255]!;
    const ab = this.perm[(this.perm[xi & 255]! + (yi + 1)) & 255]!;
    const bb = this.perm[(this.perm[(xi + 1) & 255]! + (yi + 1)) & 255]!;
    const d1 = this.grad(aa, xf, yf);
    const d2 = this.grad(ba, xf - 1, yf);
    const d3 = this.grad(ab, xf, yf - 1);
    const d4 = this.grad(bb, xf - 1, yf - 1);
    const x1 = lerp(d1, d2, u);
    const x2 = lerp(d3, d4, u);
    return lerp(x1, x2, v) * 0.7; // keep inside [-1, 1]
  }

  /** Fractal Brownian motion — octaves layers of value noise. */
  fbm(x: number, y: number, octaves = 3): number {
    let sum = 0, amp = 0.5, freq = 1, norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.value(x * freq, y * freq);
      norm += amp;
      amp *= 0.5;
      freq *= 2.03;
    }
    return sum / norm; // ~[-1, 1]
  }
}
