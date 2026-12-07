/**
 * Agent: full state of one simulated person - personality DNA, skills,
 * inventory, memory, current activity and its (replaceable) brain.
 */
import { Rand, clamp } from '../core/utils';
import { DAY_TICKS } from '../core/clock';
import type {
  ActionCommand, AgentMemoryEvent, IAgentBrain, ItemId, Personality,
  RoleType, SkillId, StrategicDirective, Vec2
} from '../core/types';

export type Inventory = Partial<Record<ItemId, number>>;

export interface AgentActivity {
  kind: string; // 'approach' | 'gather' | 'construct' | 'craft' | 'eat' | 'drink' | 'sleep' | 'socialize' | 'flee' | 'idle'
  ticks: number;
  total: number;
  targetKind?: 'agent' | 'building' | 'spot' | 'stash' | 'pos';
  targetId?: number;
  pending?: ActionCommand | null;
  x?: number;
  y?: number;
  reqDist?: number;
  spotId?: number;
  buildingId?: number;
  jobId?: number;
  recipe?: ItemId;
  topic?: string;
  amount?: number;
  offerId?: number;
  item?: ItemId;
  qty?: number;
  bedId?: number;
  sleepRate?: number;
  fleeFrom?: Vec2;
}

export const CARRY_CAP = 18;

export class Agent {
  id: number;
  name: string;
  bornTick: number;
  lifespanDays: number;
  credits = 5.0;
  energy = 100;
  hunger = 0;
  thirst = 0;
  pos: Vec2;
  teamId: number | null = null;
  guardTeamId: number | null = null;
  /** Emergent role label, derived from observed behavior statistics. */
  roleLabel: RoleType = 'drifter';
  directive: StrategicDirective;
  inventory: Inventory = { food: 3 };
  skills: Record<SkillId, number> = {
    gathering: 5, building: 5, farming: 5, crafting: 5, stealth: 5, vigilance: 5, trading: 5
  };
  personality: Personality;
  memory: AgentMemoryEvent[] = [];
  brain!: IAgentBrain;
  activity: AgentActivity | null = null;
  moveTarget: Vec2 | null = null;
  stuck = 0;
  lastDecisionTick = -999;
  lastStrategicTick = -9999;
  lastSocialTick = -999;
  lastCaravanDay = -1;
  forceDecide = true;
  alive = true;
  deathCause = '';
  alertUntil = 0;
  /** Rolling activity counters -> emergent role label. */
  actStats = { gather: 0, build: 0, farm: 0, trade: 0, steal: 0, guard: 0, craft: 0, bank: 0 };

  constructor(id: number, name: string, pos: Vec2, personality: Personality, bornTick: number, rng: Rand) {
    this.id = id;
    this.name = name;
    this.pos = pos;
    this.personality = personality;
    this.bornTick = bornTick;
    this.lifespanDays = 45 + rng.range(0, 25);
    for (const k of Object.keys(this.skills) as SkillId[]) {
      this.skills[k] = 3 + rng.range(0, 12);
    }
    this.directive = {
      role: 'gatherer',
      riskTolerance: personality.riskTolerance,
      tradeMargin: 0.4,
      seekTeam: true,
      blueprints: ['campfire', 'bed', 'market_stall', 'workbench', 'chest', 'job_board', 'farm']
    };
  }

  ageDays(tick: number): number { return (tick - this.bornTick) / DAY_TICKS; }

  itemCount(item: ItemId): number { return this.inventory[item] ?? 0; }
  carryCount(): number {
    let n = 0;
    for (const k of Object.keys(this.inventory) as ItemId[]) n += this.inventory[k] ?? 0;
    return n;
  }
  addItem(item: ItemId, n: number): void { this.inventory[item] = (this.inventory[item] ?? 0) + n; }
  takeItem(item: ItemId, n: number): number {
    const have = this.inventory[item] ?? 0;
    const t = Math.min(have, n);
    if (t > 0) {
      this.inventory[item] = have - t;
      if (this.inventory[item] === 0) delete this.inventory[item];
    }
    return t;
  }
  hasTool(tool: ItemId): boolean { return (this.inventory[tool] ?? 0) > 0; }

  remember(kind: string, text: string, tick: number, subjectId?: number): void {
    this.memory.push({ tick, day: Math.floor(tick / DAY_TICKS), kind, text, subjectId });
    if (this.memory.length > 40) this.memory.shift();
  }

  skillUp(skill: SkillId, xp: number): void {
    const v = this.skills[skill];
    this.skills[skill] = clamp(v + xp * (1 - v / 130), 0, 100);
  }

  dailyRoleDecay(): void {
    const s = this.actStats;
    for (const k of Object.keys(s) as (keyof typeof s)[]) s[k] *= 0.55;
    let best: RoleType = 'drifter'; let bestV = 1;
    const map: Array<[RoleType, number]> = [
      ['gatherer', s.gather], ['farmer', s.farm], ['builder', s.build + s.craft],
      ['trader', s.trade], ['thief', s.steal], ['guard', s.guard], ['banker', s.bank]
    ];
    for (const [role, v] of map) if (v > bestV) { bestV = v; best = role; }
    this.roleLabel = best;
  }
}
