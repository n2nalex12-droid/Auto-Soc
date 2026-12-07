/**
 * BuildingSystem — construction, storage, ACCESS LOCKS (theft defense).
 */
import { Building, BuildingKind, ResourceType, Era } from '../engine/types';
import { Agent } from '../agents/Agent';
import { clamp } from '../engine/Rng';

interface Spec {
  kind: BuildingKind;
  era: Era;
  cost: Partial<Record<ResourceType, number>>;
  ticks: number;
  lock: 0 | 1 | 2 | 3;
  capacity: number;
}

export const BUILD_SPECS: Record<BuildingKind, Spec> = {
  shelter:     { kind: 'shelter',     era: 'stone',     cost: { wood: 5 }, ticks: 300, lock: 1, capacity: 5 },
  storehouse:  { kind: 'storehouse',  era: 'stone',     cost: { wood: 8, stone: 3 }, ticks: 480, lock: 2, capacity: 60 },
  well:        { kind: 'well',        era: 'stone',     cost: { stone: 6 }, ticks: 360, lock: 0, capacity: 0 },
  workbench:   { kind: 'workbench',   era: 'neolithic', cost: { wood: 8, stone: 4 }, ticks: 240, lock: 1, capacity: 10 },
  farm:        { kind: 'farm',        era: 'neolithic', cost: { wood: 4, fiber: 8 }, ticks: 420, lock: 0, capacity: 40 },
  market:      { kind: 'market',      era: 'neolithic', cost: { wood: 10, stone: 3 }, ticks: 600, lock: 0, capacity: 0 },
  temple:      { kind: 'temple',      era: 'bronze',    cost: { stone: 25, crafts: 5 }, ticks: 900, lock: 1, capacity: 0 },
  workshop:    { kind: 'workshop',    era: 'bronze',    cost: { wood: 18, stone: 10, tools: 2 }, ticks: 720, lock: 2, capacity: 80 },
  forge:       { kind: 'forge',       era: 'iron',      cost: { stone: 30, tools: 4 }, ticks: 960, lock: 2, capacity: 100 },
  school:      { kind: 'school',      era: 'classical', cost: { stone: 20, crafts: 10 }, ticks: 840, lock: 1, capacity: 0 },
  road:        { kind: 'road',        era: 'neolithic', cost: { stone: 2 }, ticks: 60, lock: 0, capacity: 0 },
  bridge:      { kind: 'bridge',      era: 'bronze',    cost: { wood: 12, stone: 8 }, ticks: 480, lock: 0, capacity: 0 }
};

const ERA_ORDER: Era[] = ['stone', 'neolithic', 'bronze', 'iron', 'classical', 'medieval', 'renaissance', 'industrial', 'modern', 'information'];

let buildingCounter = 1;

export class BuildingSystem {
  buildings = new Map<number, Building>();

  canBuild(kind: BuildingKind, era: Era, inventory: Partial<Record<ResourceType, number>>): boolean {
    const spec = BUILD_SPECS[kind];
    if (ERA_ORDER.indexOf(era) < ERA_ORDER.indexOf(spec.era)) return false;
    return Object.entries(spec.cost).every(([res, qty]) => (inventory[res as ResourceType] ?? 0) >= (qty as number));
  }

  start(kind: BuildingKind, x: number, y: number, owner: Agent, tick: number, era: Era = 'stone'): Building | null {
    const spec = BUILD_SPECS[kind];
    if (!spec) return null;
    if (ERA_ORDER.indexOf(era) < ERA_ORDER.indexOf(spec.era)) return null;
    if (!Object.entries(spec.cost).every(([res, qty]) => (owner.inventory[res as ResourceType] ?? 0) >= (qty as number))) return null;
    // deduct
    for (const [res, qty] of Object.entries(spec.cost)) {
      owner.inventory[res as ResourceType] = (owner.inventory[res as ResourceType] ?? 0) - (qty as number);
    }
    const b: Building = {
      id: buildingCounter++, kind, x: Math.round(x), y: Math.round(y),
      owner: owner.id, progress: 0, lockLevel: spec.lock,
      storage: {}, lastUsedTick: tick
    };
    this.buildings.set(b.id, b);
    return b;
  }

  /** Construction progress. Returns true when complete. */
  work(b: Building, worker: Agent, tick: number): boolean {
    // Each build-task visit completes ~1/3 of the structure (diligence-scaled)
    const rate = 0.25 + worker.personality.diligence * 0.15 + worker.skills.building / 200;
    b.progress = clamp(b.progress + rate, 0, 1);
    b.lastUsedTick = tick;
    worker.addSkill('building', 1.5);
    worker.needs.purpose = Math.min(100, worker.needs.purpose + 8);
    return b.progress >= 1;
  }

  deposit(b: Building, agent: Agent, res: ResourceType, qty: number): number {
    if (!this.hasAccess(b, agent)) return 0;
    const cap = BUILD_SPECS[b.kind].capacity;
    const used = Object.values(b.storage).reduce((s, v) => s + (v as number), 0);
    const space = Math.max(0, cap - used);
    const put = Math.min(qty, space, agent.inventory[res] ?? 0);
    if (put > 0) {
      b.storage[res] = (b.storage[res] ?? 0) + put;
      agent.inventory[res] = (agent.inventory[res] ?? 0) - put;
    }
    return put;
  }

  withdraw(b: Building, agent: Agent, res: ResourceType, qty: number): number {
    if (!this.hasAccess(b, agent)) return 0;
    const got = Math.min(qty, b.storage[res] ?? 0);
    b.storage[res] = (b.storage[res] ?? 0) - got;
    agent.inventory[res] = (agent.inventory[res] ?? 0) + got;
    return got;
  }

  /** Owner or access list only. */
  hasAccess(b: Building, agent: Agent): boolean {
    if (b.progress < 1) return false;
    if (b.owner === agent.id) return true;
    const owner = this.ownerOf(b);
    return !!owner && owner.allianceId != null && owner.allianceId === agent.allianceId;
  }

  ownerOf(b: Building): Agent | null { return null; } // wired by Game

  /**
   * THEFT RESOLUTION — non-violent stealth vs (lock + vigilance).
   * Returns stolen qty; on failure the thief is caught (trust penalty).
   */
  attemptTheft(b: Building, thief: Agent, owner: Agent, tick: number, rng: { range: (a: number, b: number) => number }): { res: ResourceType | null; qty: number; caught: boolean } {
    if (b.progress < 1) return { res: null, qty: 0, caught: false };
    const stealth = thief.skills.stealth * (1 + thief.personality.riskTolerance);
    const defense = b.lockLevel * 12 + owner.alertness * 15 + (owner.needs.rest > 30 ? 10 : 0);
    const roll = stealth + rng.range(0, 25);
    if (roll > defense) {
      const res = (Object.keys(b.storage) as ResourceType[]).find(k => (b.storage[k] ?? 0) > 0) ?? null;
      if (!res) return { res: null, qty: 0, caught: false };
      const qty = Math.min(2 + Math.floor(thief.skills.stealth / 15), b.storage[res] ?? 0);
      b.storage[res] = (b.storage[res] ?? 0) - qty;
      thief.inventory[res] = (thief.inventory[res] ?? 0) + qty;
      thief.adjustTrust(owner.id, -5); // guilt
      return { res, qty, caught: false };
    }
    // caught!
    thief.rememberFailure('steal', tick);
    owner.adjustTrust(thief.id, -30);
    thief.adjustTrust(owner.id, -20);
    return { res: null, qty: 0, caught: true };
  }

  static lockLabel(level: 0 | 1 | 2 | 3): string {
    return ['none', 'latch', 'barred', 'locked'][level];
  }
}
