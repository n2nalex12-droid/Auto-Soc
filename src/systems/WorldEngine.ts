/**
 * WorldEngine — terrain generation, resource management, seasons.
 * World is a 200×200 grid (1 m cells) inside a 100 m radius circle.
 * Rendering scales: 1 m = 32 px.
 */
import { GRID, WORLD_RADIUS_M } from '../engine/constants';
import { hash2, valueNoise, RNG, clamp } from '../engine/Rng';
import { BiomeType, ResourceType, Tile, Era, WorldEvent } from '../engine/types';

export class WorldEngine {
  readonly grid: Tile[] = new Array(GRID * GRID);
  readonly center = GRID / 2;
  events: WorldEvent[] = [];
  private idCounter = 0;

  constructor(public seed = 1337) {
    this.generate();
  }

  private generate(): void {
    const s = this.seed;
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const idx = y * GRID + x;
        const dx = x - this.center, dy = y - this.center;
        const r = Math.sqrt(dx * dx + dy * dy) / WORLD_RADIUS_M; // 0 center, 1 edge
        const height = valueNoise(x, y, s, 0.02) * 0.6 + valueNoise(x, y, s + 7, 0.09) * 0.4 - r * 0.35;
        const moisture = valueNoise(x, y, s + 99, 0.03);
        let biome: BiomeType;
        if (r >= 0.98) biome = 'sand';                       // barren edge
        else if (height < 0.28 && r < 0.9) biome = 'water';   // river / lake
        else if (height < 0.34) biome = 'swamp';
        else if (height > 0.62) biome = 'rocky';
        else if (moisture > 0.62) biome = 'forest';
        else biome = 'grassland';

        const tile: Tile = { biome, height, resource: null, richness: 0, building: 0 };
        const r2 = hash2(x, y, s + 31);
        if (biome === 'forest' && r2 < 0.5) { tile.resource = 'wood'; tile.richness = 0.5 + hash2(x, y, s + 32) * 0.5; }
        else if (biome === 'grassland' && r2 < 0.35) { tile.resource = 'food'; tile.richness = 0.3 + hash2(x, y, s + 33) * 0.4; }
        else if (biome === 'rocky' && r2 < 0.45) { tile.resource = 'stone'; tile.richness = 0.5 + hash2(x, y, s + 34) * 0.5; }
        else if (biome === 'swamp' && r2 < 0.25) { tile.resource = 'fiber'; tile.richness = 0.4; }
        else if (biome === 'grassland' && r2 > 0.93) { tile.resource = 'water'; tile.richness = 0.6; }
        this.grid[idx] = tile;
      }
    }
    this.log('info', 'The valley awakens. 24 agents with nothing but their hands.');
  }

  tileAt(x: number, y: number): Tile | null {
    const gx = Math.floor(x), gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= GRID || gy >= GRID) return null;
    return this.grid[gy * GRID + gx];
  }

  walkable(x: number, y: number): boolean {
    const t = this.tileAt(x, y);
    return !!t && t.biome !== 'water' && !t.building;
  }

  /** Nearest resource tile within radius (meters), spiraling out. */
  findResource(cx: number, cy: number, res: ResourceType, maxR = 30): { x: number; y: number; richness: number } | null {
    for (let r = 0; r <= maxR; r += 2) {
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const x = Math.round(cx + Math.cos(ang) * r), y = Math.round(cy + Math.sin(ang) * r);
        const t = this.tileAt(x, y);
        if (!t) continue;
        if (res === 'water' && (t.biome === 'water' || t.biome === 'swamp')) {
          return { x, y, richness: 0.8 };
        }
        if (t.resource === res && t.richness > 0.1) return { x, y, richness: t.richness };
      }
    }
    return null;
  }

  /** Deplete a tile a bit; regrow over days. */
  harvest(x: number, y: number, amount: number): number {
    const t = this.tileAt(x, y);
    if (!t || !t.resource) return 0;
    // yield scales with richness; depletion is gentle so tiles regenerate
    const got = Math.max(0.5, t.richness * amount);
    t.richness = Math.max(0, t.richness - 0.02 * got);
    return got;
  }

  regrow(season: string): void {
    const mult = season === 'spring' ? 0.02 : season === 'summer' ? 0.015 : season === 'autumn' ? 0.008 : 0.002;
    for (let i = 0; i < this.grid.length; i += 7) { // sparse update for perf
      const t = this.grid[i];
      if (t.resource && t.richness < 1) t.richness = Math.min(1, t.richness + mult);
    }
  }

  log(severity: WorldEvent['severity'], text: string): void {
    this.events.push({ tick: ++this.idCounter, severity, text });
    if (this.events.length > 200) this.events.shift();
  }

  /** Era advancement from population + tech score. */
  static eraFor(pop: number, tech: number): Era {
    if (pop >= 45 && tech >= 2200) return 'information';
    if (pop >= 40 && tech >= 1600) return 'modern';
    if (pop >= 35 && tech >= 1100) return 'industrial';
    if (pop >= 30 && tech >= 700) return 'renaissance';
    if (pop >= 25 && tech >= 400) return 'medieval';
    if (pop >= 20 && tech >= 220) return 'classical';
    if (pop >= 15 && tech >= 120) return 'iron';
    if (pop >= 10 && tech >= 60) return 'bronze';
    if (pop >= 5 && tech >= 20) return 'neolithic';
    return 'stone';
  }

  static randomSpawnPoint(rng: RNG): { x: number; y: number } {
    for (let tries = 0; tries < 50; tries++) {
      const ang = rng.next() * Math.PI * 2;
      const r = rng.next() * 0.5; // within half radius
      const x = 100 + Math.cos(ang) * r * 100;
      const y = 100 + Math.sin(ang) * r * 100;
      if (x > 2 && x < 198 && y > 2 && y < 198) return { x, y };
    }
    return { x: 100, y: 100 };
  }

  static inBounds(x: number, y: number): boolean {
    return x >= 0 && x < GRID && y >= 0 && y < GRID;
  }
}

export const biomeColor: Record<BiomeType, string> = {
  grassland: '#7aa860', forest: '#3e6b3a', rocky: '#8d8d99',
  water: '#4a90c2', sand: '#b5a582', swamp: '#5d7a50'
};

export function clampPos(x: number, y: number): { x: number; y: number } {
  return { x: clamp(x, 1, GRID - 2), y: clamp(y, 1, GRID - 2) };
}
