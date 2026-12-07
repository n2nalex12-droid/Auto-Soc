/**
 * BuildingSystem: owns every building instance, its construction lifecycle
 * (blueprint -> ghost -> finished -> decayed ruin) and the shared storage
 * layer (chests, vault, market stalls). The 3D renderer reads the `map`
 * directly plus BUILDING_DEFS for labels and footprints.
 */
import type { Building, BuildingDef, BuildingTypeId, ItemId } from '../core/types';
import { DAY_TICKS } from '../core/clock';

export type { Building, BuildingTypeId, BuildingDef } from '../core/types';

export const BUILDING_DEFS: Record<BuildingTypeId, BuildingDef> = {
  campfire:    { id: 'campfire',    label: 'Campfire',     cost: { wood: 2 },                                 buildTicks: 30,  radius: 0.6, light: 11 },
  torch:       { id: 'torch',       label: 'Torch',        cost: { wood: 1, fiber: 1 },                        buildTicks: 15,  radius: 0.35, light: 7 },
  bed:         { id: 'bed',         label: 'Bed',           cost: { wood: 4 },                                 buildTicks: 35,  radius: 0.7 },
  farm:        { id: 'farm',        label: 'Farm Plot',     cost: { wood: 1, fiber: 2 },                        buildTicks: 25,  radius: 1.3 },
  market_stall:{ id: 'market_stall', label: 'Market Stall', cost: { wood: 4 },                                 buildTicks: 55,  radius: 1.1 },
  workbench:   { id: 'workbench',   label: 'Workbench',    cost: { wood: 5, stone: 2 },                        buildTicks: 60,  radius: 0.9, needsBench: false },
  chest:       { id: 'chest',       label: 'Chest',         cost: { wood: 4 },                                  buildTicks: 40,  radius: 0.6 },
  job_board:   { id: 'job_board',   label: 'Job Board',     cost: { wood: 2, fiber: 1 },                        buildTicks: 20,  radius: 0.5 },
  law_board:   { id: 'law_board',   label: 'Law Board',     cost: { wood: 3 },                                  buildTicks: 30,  radius: 0.6 },
  bank:        { id: 'bank',        label: 'Bank',          cost: { wood: 8, stone: 6 },                        buildTicks: 130, radius: 1.6 },
  vault:       { id: 'vault',       label: 'Vault',         cost: { stone: 12 },                                buildTicks: 150, radius: 1.4 },
  watchtower:  { id: 'watchtower',  label: 'Watchtower',    cost: { wood: 6, stone: 4 },                        buildTicks: 110, radius: 1.1 },
  alarm_bell:  { id: 'alarm_bell',  label: 'Alarm Bell',    cost: { wood: 3, ore: 2 },                          buildTicks: 55,  radius: 0.7 },
  plaza:       { id: 'plaza',       label: 'Plaza',         cost: { stone: 10 },                                buildTicks: 140, radius: 2.4 },
  road_dirt:   { id: 'road_dirt',   label: 'Dirt Path',     cost: {},                                          buildTicks: 8,   radius: 1.0 },
  road_stone:  { id: 'road_stone',  label: 'Stone Road',    cost: { stone: 4 },                                 buildTicks: 30,  radius: 1.0 },
  wall_wood:   { id: 'wall_wood',   label: 'Wood Fence',    cost: { wood: 3 },                                 buildTicks: 25,  radius: 0.5 },
  wall_stone:  { id: 'wall_stone',  label: 'Stone Wall',    cost: { stone: 5 },                                buildTicks: 45,  radius: 0.5 },
  door:        { id: 'door',        label: 'Gate',         cost: { wood: 4 },                                  buildTicks: 25,  radius: 0.7 }
};

export interface JobPosting {
  id: number;
  text: string;
  posterId: number;
  filledBy: number | null;
  wage: number;
  postedTick: number;
}

export interface TradeOffer {
  id: number;
  sellerId: number;
  item: ItemId;
  qty: number;
  price: number;
  postedTick: number;
}

export class BuildingSystem {
  buildings = new Map<number, Building>();
  jobs: JobPosting[] = [];
  offers: TradeOffer[] = [];
  private nextId = 1;
  private nextJobId = 1;
  private nextOfferId = 1;

  /** Blueprint a new building (owner pays/hauled materials separately). */
  start(type: BuildingTypeId, x: number, y: number, owner: number, tick: number): Building {
    const def = BUILDING_DEFS[type];
    const b: Building = {
      id: this.nextId++,
      type,
      x, y,
      owner,
      built: false,
      ruined: false,
      progress: 0,
      storage: {},
      meta: {}
    };
    void def; void tick;
    this.buildings.set(b.id, b);
    return b;
  }

  /** One second of construction work; returns true when finished. */
  work(b: Building, power: number, tick: number): boolean {
    if (b.built || b.ruined) return false;
    b.progress = Math.min(1, b.progress + power / BUILDING_DEFS[b.type].buildTicks);
    if (b.progress >= 1) {
      b.built = true;
      b.meta.litTick = tick;
      return true;
    }
    return false;
  }

  /** The building whose footprint contains the world point (nearest). */
  buildingAt(x: number, z: number): Building | null {
    let best: Building | null = null;
    let bestD = Infinity;
    for (const b of this.buildings.values()) {
      if (b.ruined) continue;
      const def = BUILDING_DEFS[b.type];
      const d = Math.hypot(b.x - x, b.y - z);
      if (d <= def.radius + 0.35 && d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  /** Nearest built building of a type within radius. */
  findBuilt(type: BuildingTypeId, x: number, y: number, radius: number, owner?: number): Building | null {
    let best: Building | null = null;
    let bestD = radius;
    for (const b of this.buildings.values()) {
      if (b.type !== type || !b.built || b.ruined) continue;
      if (owner !== undefined && b.owner !== owner) continue;
      const d = Math.hypot(b.x - x, b.y - y);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  /** Any incomplete building of a type within radius (shared civic works). */
  findAnyIncomplete(type: BuildingTypeId, x: number, y: number, radius: number): Building | null {
    let best: Building | null = null;
    let bestD = radius;
    for (const b of this.buildings.values()) {
      if (b.type !== type || b.built || b.ruined) continue;
      const d = Math.hypot(b.x - x, b.y - y);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  /** Own incomplete building of a kind to continue. */
  findOwnIncomplete(type: BuildingTypeId, owner: number): Building | null {
    for (const b of this.buildings.values()) {
      if (b.type === type && b.owner === owner && !b.built && !b.ruined) return b;
    }
    return null;
  }

  /** Fire sources for the 3D light pool: built campfires + torches. */
  lightSources(): Array<{ b: Building; r: number }> {
    const out: Array<{ b: Building; r: number }> = [];
    for (const b of this.buildings.values()) {
      if (!b.built || b.ruined) continue;
      const light = BUILDING_DEFS[b.type].light;
      if (light) out.push({ b, r: light });
    }
    return out;
  }

  // ---- shared storage ------------------------------------------------------

  deposit(b: Building, item: ItemId, qty: number): number {
    if (!b.built || b.ruined) return 0;
    b.storage[item] = (b.storage[item] ?? 0) + qty;
    return qty;
  }

  withdraw(b: Building, item: ItemId, qty: number): number {
    if (!b.built || b.ruined) return 0;
    const have = b.storage[item] ?? 0;
    const got = Math.min(have, qty);
    if (got > 0) {
      b.storage[item] = have - got;
      if (b.storage[item] === 0) delete b.storage[item];
    }
    return got;
  }

  // ---- job board -----------------------------------------------------------

  postJob(posterId: number, text: string, wage: number, tick: number): JobPosting {
    const job: JobPosting = {
      id: this.nextJobId++,
      text,
      posterId,
      filledBy: null,
      wage,
      postedTick: tick
    };
    this.jobs.push(job);
    return job;
  }

  takeJob(jobId: number, takerId: number): boolean {
    const j = this.jobs.find(x => x.id === jobId);
    if (!j || j.filledBy !== null) return false;
    j.filledBy = takerId;
    return true;
  }

  pruneJobs(tick: number): void {
    // unfilled offers expire after 1.5 days
    this.jobs = this.jobs.filter(j => j.filledBy !== null || tick - j.postedTick < DAY_TICKS * 1.5);
    this.offers = this.offers.filter(o => tick - o.postedTick < DAY_TICKS);
  }

  // ---- market ---------------------------------------------------------------

  postOffer(offer: Omit<TradeOffer, 'id' | 'postedTick'>, tick: number): TradeOffer {
    const o: TradeOffer = { ...offer, id: this.nextOfferId++, postedTick: tick };
    this.offers.push(o);
    return o;
  }

  acceptOffer(offerId: number): TradeOffer | null {
    const i = this.offers.findIndex(o => o.id === offerId);
    if (i < 0) return null;
    return this.offers.splice(i, 1)[0] ?? null;
  }

  // ---- decay ----------------------------------------------------------------

  /** Daily decay: abandoned community buildings crumble into ruins. */
  decay(tick: number): void {
    for (const b of this.buildings.values()) {
      if (b.built && !b.ruined && BUILDING_DEFS[b.type].buildTicks >= 40) {
        const age = (tick - (b.meta.litTick ?? tick)) / DAY_TICKS;
        if (age > 30 && Math.random() < 0.02) {
          b.ruined = true;
          b.storage = {};
        }
      }
    }
    // clear ruins fully after they've been ruins for a while (keep list small)
    for (const [id, b] of [...this.buildings.entries()]) {
      if (b.ruined && b.progress === 0 && Math.random() < 0.2) this.buildings.delete(id);
    }
  }
}

