/**
 * WorldEngine: the valley itself. Deterministic from a seed —
 *  - a biome field (grassland / forest / highland / water / barren / cliff)
 *    around a river winding down into a lake,
 *  - harvestable resource spots (trees, berry, grain, stone, ore, clay, reed)
 *    with depletion + regrowth,
 *  - the flat water mask the 3D renderer reads to animate rivers/lake.
 *
 * The world is 200 x 200 metres, centred on (0,0), coordinates -100..100.
 */
import { Noise, Rand, clamp } from '../core/utils';
import type { Biome, ResourceSpot } from '../core/types';

export type { ResourceSpot, Biome } from '../core/types';

export const WORLD_SIZE = 200;
export const WORLD_HALF = WORLD_SIZE / 2;
export const GRID = WORLD_SIZE; // 1 cell = 1 metre

export class WorldEngine {
  /** Flat biome grid, row-major [z * GRID + x], offsets +100. */
  biomes: Uint8Array;
  /** Flat water mask (1 byte per cell) — read directly by the 3D renderer. */
  water: Uint8Array;
  /** All resource spots (live objects — mutate amount directly). */
  spots: ResourceSpot[] = [];
  private spotGrid: Map<number, ResourceSpot[]> = new Map();
  private nextSpotId = 1;

  constructor(seed: number) {
    const rand = new Rand(seed);
    const noise = new Noise(new Rand((seed ^ 0x1f2e3d4c) >>> 0));
    const forestNoise = new Noise(new Rand((seed ^ 0xa17b2c3d) >>> 0));
    const barrenNoise = new Noise(new Rand((seed ^ 0x51ab7a) >>> 0));

    this.biomes = new Uint8Array(GRID * GRID);
    this.water = new Uint8Array(GRID * GRID);

    // ---- river: sine path across the valley, top-left to bottom-right ----
    const riverPhase = rand.range(0, Math.PI * 2);
    const riverAmp = rand.range(8, 16);
    const riverWidth = 2.6 + rand.range(0, 1.4);

    // ---- lake: circular blob offset from centre ----
    const lakeAng = rand.range(0, Math.PI * 2);
    const lakeDist = rand.range(30, 48);
    const lakeX = Math.cos(lakeAng) * lakeDist;
    const lakeY = Math.sin(lakeAng) * lakeDist;
    const lakeR = rand.range(11, 17);

    const biomeIndex: Record<Biome, number> = {
      grassland: 0, forest: 1, highland: 2, water: 3, barren: 4, cliff: 5
    };

    for (let z = 0; z < GRID; z++) {
      for (let x = 0; x < GRID; x++) {
        const wx = x - WORLD_HALF;
        const wz = z - WORLD_HALF;
        const r = Math.hypot(wx, wz);
        let biome: Biome = 'grassland';

        // base terrain from noise: highland north, barren east
        const hn = noise.fbm(wx * 0.02, wz * 0.02, 4);
        const bn = barrenNoise.fbm(wx * 0.03, wz * 0.03, 3);

        if (r > 94) biome = 'cliff';
        else if (wz < -60 && hn > 0.18) biome = 'highland';
        else if (wx > 55 && bn > 0.22) biome = 'barren';
        else {
          const fn = forestNoise.fbm(wx * 0.045, wz * 0.045, 3);
          if (fn > 0.14) biome = 'forest';
        }

        // river carve
        const riverZ = Math.sin((wx / WORLD_HALF) * Math.PI * 1.5 + riverPhase) * riverAmp;
        const nearRiver = Math.abs(wz - riverZ) < riverWidth && Math.abs(wx) < 96;
        // lake fill
        const dLake = Math.hypot(wx - lakeX, wz - lakeY);
        if (nearRiver || dLake < lakeR) biome = 'water';

        const idx = z * GRID + x;
        this.biomes[idx] = biomeIndex[biome];
        this.water[idx] = biome === 'water' ? 255 : 0;
      }
    }

    // ---- resource spots ----------------------------------------------------
    const cellOf = (x: number, y: number): number => {
      const cx = clamp(Math.floor(x) + WORLD_HALF, 0, GRID - 1);
      const cz = clamp(Math.floor(y) + WORLD_HALF, 0, GRID - 1);
      return cz * GRID + cx;
    };

    const addSpot = (kind: ResourceSpot['kind'], x: number, y: number, max: number, richness: number): void => {
      // never place on water/cliff
      const c = this.biomes[cellOf(x, y)]!;
      if (c === 3 || c === 5) return;
      const spot: ResourceSpot = { id: this.nextSpotId++, kind, x, y, amount: max, max, richness };
      this.spots.push(spot);
      const arr = this.spotGrid.get(cellOf(x, y));
      if (arr) arr.push(spot);
      else this.spotGrid.set(cellOf(x, y), [spot]);
    };

    // trees in forest clusters
    for (let i = 0; i < 900; i++) {
      const x = rand.range(-96, 96), y = rand.range(-96, 96);
      if (this.biomeAt(x, y) === 'forest') {
        addSpot('tree', x, y, Math.round(rand.range(4, 9)), rand.range(0.7, 1.3));
        // grove spread
        if (rand.chance(0.5)) {
          const jx = x + rand.range(-5, 5), jy = y + rand.range(-5, 5);
          if (this.biomeAt(jx, jy) === 'forest') addSpot('tree', jx, jy, Math.round(rand.range(3, 8)), rand.range(0.6, 1.2));
        }
      }
    }
    // scattered trees on grassland
    for (let i = 0; i < 180; i++) {
      const x = rand.range(-95, 95), y = rand.range(-95, 95);
      if (this.biomeAt(x, y) === 'grassland') addSpot('tree', x, y, Math.round(rand.range(3, 7)), rand.range(0.7, 1.3));
    }
    // berry bushes near forest edges
    for (let i = 0; i < 220; i++) {
      const x = rand.range(-90, 90), y = rand.range(-90, 90);
      const b = this.biomeAt(x, y);
      if (b === 'grassland' || b === 'forest') addSpot('berry', x, y, Math.round(rand.range(3, 6)), rand.range(0.8, 1.4));
    }
    // wild grain on grassland
    for (let i = 0; i < 160; i++) {
      const x = rand.range(-90, 90), y = rand.range(-90, 90);
      if (this.biomeAt(x, y) === 'grassland') addSpot('grain', x, y, Math.round(rand.range(2, 5)), rand.range(0.8, 1.3));
    }
    // boulders on grassland + highland + barren
    for (let i = 0; i < 240; i++) {
      const x = rand.range(-95, 95), y = rand.range(-95, 95);
      const b = this.biomeAt(x, y);
      if (b === 'grassland' || b === 'highland' || b === 'barren') addSpot('stone', x, y, Math.round(rand.range(4, 10)), rand.range(0.8, 1.5));
    }
    // ore veins in highland + barren
    for (let i = 0; i < 90; i++) {
      const x = rand.range(-95, 95), y = rand.range(-95, 95);
      const b = this.biomeAt(x, y);
      if (b === 'highland' || b === 'barren') addSpot('ore', x, y, Math.round(rand.range(2, 5)), rand.range(0.9, 1.5));
    }
    // clay near water edges
    for (let i = 0; i < 120; i++) {
      const x = rand.range(-96, 96), y = rand.range(-96, 96);
      const b = this.biomeAt(x, y);
      if (b === 'grassland' && this.isNearWater(x, y, 4)) addSpot('clay', x, y, Math.round(rand.range(3, 7)), rand.range(0.8, 1.3));
    }
    // reeds at shorelines
    for (let i = 0; i < 150; i++) {
      const x = rand.range(-96, 96), y = rand.range(-96, 96);
      const b = this.biomeAt(x, y);
      if (b === 'grassland' && this.isNearWater(x, y, 2.5)) addSpot('reed', x, y, Math.round(rand.range(2, 5)), rand.range(0.8, 1.2));
    }
  }

  /** Biome at a world coordinate. */
  biomeAt(x: number, y: number): Biome {
    const ix = clamp(Math.round(x) + WORLD_HALF, 0, GRID - 1);
    const iz = clamp(Math.round(y) + WORLD_HALF, 0, GRID - 1);
    const v = this.biomes[iz * GRID + ix]!;
    return (['grassland', 'forest', 'highland', 'water', 'barren', 'cliff'] as const)[v]!;
  }

  isWater(x: number, y: number): boolean {
    return this.biomeAt(x, y) === 'water';
  }

  isNearWater(x: number, y: number, radius: number): boolean {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (this.isWater(x + dx, y + dz)) return true;
      }
    }
    return false;
  }

  /** Spots of any kind within radius of (x, y), nearest first. */
  spotsNear(x: number, y: number, radius: number, kind?: ResourceSpot['kind']): ResourceSpot[] {
    const out: Array<{ s: ResourceSpot; d: number }> = [];
    const r2 = radius * radius;
    for (const s of this.spots) {
      if (kind && s.kind !== kind) continue;
      const d2 = (s.x - x) ** 2 + (s.y - y) ** 2;
      if (d2 <= r2) out.push({ s, d: Math.sqrt(d2) });
    }
    out.sort((a, b) => a.d - b.d);
    return out.map(o => o.s);
  }

  /** Take up to `want` units from a spot (returns what was actually taken). */
  harvest(spot: ResourceSpot, want: number): number {
    const got = Math.min(spot.amount, want);
    spot.amount -= got;
    return got;
  }

  /** Find the nearest spot with remaining amount, within radius. */
  findSpot(x: number, y: number, radius: number, kind: ResourceSpot['kind']): ResourceSpot | null {
    let best: ResourceSpot | null = null;
    let bestD = radius;
    for (const s of this.spots) {
      if (s.kind !== kind || s.amount <= 0) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  /** Water access point within radius (any water cell). */
  waterNear(x: number, y: number, radius: number): Vec2ish | null {
    const r = Math.ceil(radius);
    let best: Vec2ish | null = null;
    let bestD = Infinity;
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const px = x + dx, py = y + dz;
        if (px < -99 || px > 99 || py < -99 || py > 99) continue;
        if (!this.isWater(px, py)) continue;
        const d = Math.hypot(dx, dz);
        if (d < bestD) { bestD = d; best = { x: px, y: py }; }
      }
    }
    return best;
  }

  /** Seasonal regrowth — called at each new day. */
  regrow(season: string): void {
    const rate = season === 'spring' ? 0.22 : season === 'summer' ? 0.18
      : season === 'autumn' ? 0.11 : 0.06;
    for (const s of this.spots) {
      if (s.amount < s.max) {
        s.amount = Math.min(s.max, s.amount + s.max * rate);
      }
    }
  }
}

interface Vec2ish { x: number; y: number }

/** A valid spawn point on land near the centre (used at boot + births). */
export function randomSpawnPoint(world: WorldEngine, rand: Rand): { x: number; y: number } {
  for (let i = 0; i < 500; i++) {
    const x = rand.range(-45, 45);
    const y = rand.range(-45, 45);
    const b = world.biomeAt(x, y);
    if (b === 'grassland' || b === 'forest') return { x, y };
  }
  return { x: 0, y: 0 };
}
