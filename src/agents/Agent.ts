/**
 * Agent — a person in the society. Personality DNA drives every decision.
 */
import { RNG, generateName, clamp } from '../engine/Rng';
import { PersonalityDNA, SkillLevels, Need, ResourceType, Tile } from '../engine/types';
import { Task } from '../tasks';
import { MAX_AGENTS } from '../engine/constants';

export class Agent {
  static nextId = 1;
  readonly id: number;
  readonly name: string;
  x: number; y: number;
  alive = true;
  ageDays = 18 * 48; // 18 "years" (1 year = 48 days)
  deathCause: string | null = null;

  personality: PersonalityDNA;
  skills: SkillLevels = {
    foraging: 0, hunting: 0, building: 0, crafting: 0,
    trading: 0, farming: 0, stealth: 0, leadership: 0
  };

  needs: Record<Need, number> = { food: 80, water: 80, rest: 90, shelter: 40, safety: 80, social: 60, purpose: 50 };
  health = 100;
  inventory: Partial<Record<ResourceType, number>> = {};
  credits = 8;            // bootstrap runway; survival tax is 1/day
  alertness = 1;          // vigilance against theft

  trust = new Map<number, number>();     // agentId -> -100..+100
  memory = new Map<string, number>();    // failed action kinds -> tick of failure
  currentTask: Task | null = null;
  home = 0;
  allianceId: number | null = null;
  belief: string | null = null;
  employer: number | null = null;

  constructor(x: number, y: number, rng: RNG, dna?: Partial<PersonalityDNA>) {
    this.id = Agent.nextId++;
    this.name = generateName(rng);
    this.x = x; this.y = y;
    this.personality = {
      ambition: dna?.ambition ?? rng.next(),
      honesty: dna?.honesty ?? rng.range(0.35, 1),
      sociability: dna?.sociability ?? rng.next(),
      riskTolerance: dna?.riskTolerance ?? rng.next(),
      diligence: dna?.diligence ?? rng.range(0.3, 1),
      greed: dna?.greed ?? rng.next()
    };
    // one starting skill inclination
    const keys = Object.keys(this.skills) as (keyof SkillLevels)[];
    this.skills[rng.pick(keys)] = rng.range(2, 6);
  }

  get hungerLevel(): number { return 100 - this.needs.food; }

  /** Needs decay per simulated hour. */
  decayNeeds(hours: number): void {
    const n = this.needs;
    n.food = clamp(n.food - 1.2 * hours, 0, 100);
    n.water = clamp(n.water - 1.5 * hours, 0, 100);
    n.rest = clamp(n.rest - 2 * hours, 0, 100);
    n.social = clamp(n.social - 1 * hours, 0, 100);
    n.purpose = clamp(n.purpose - 0.8 * hours, 0, 100);
  }

  addSkill(skill: keyof SkillLevels, xp = 0.5): void {
    this.skills[skill] = clamp(this.skills[skill] + xp, 0, 100);
  }

  trustOf(otherId: number): number { return this.trust.get(otherId) ?? 0; }

  adjustTrust(otherId: number, delta: number): void {
    const t = clamp(this.trustOf(otherId) + delta, -100, 100);
    this.trust.set(otherId, t);
  }

  rememberFailure(label: string, tick: number): void { this.memory.set(label, tick); }

  /** Skill check against difficulty tier. Returns success ratio 0..1. */
  skillCheck(skill: keyof SkillLevels | undefined, difficulty: number): number {
    if (!skill) return 0.75;
    const s = this.skills[skill];
    return clamp(0.3 + s / (difficulty * 12 + s), 0, 1);
  }

  /** Survival health update at day boundary. */
  dailySurvival(): 'ok' | 'starving' | 'dehydrating' | 'dead' {
    if (this.needs.food <= 0) this.health -= 12;
    if (this.needs.water <= 0) this.health -= 18;
    if (this.health < 40) this.health = clamp(this.health + 2, 0, 100);
    if (this.health <= 0) {
      this.alive = false;
      this.deathCause = this.needs.water <= 0 ? 'dehydration' : 'starvation';
      return 'dead';
    }
    if (this.needs.food < 15) return 'starving';
    if (this.needs.water < 15) return 'dehydrating';
    return 'ok';
  }

  ageDay(): void {
    this.ageDays++;
    if (this.ageDays > 60 * 48 && Math.random() < 0.0015) {
      this.alive = false;
      this.deathCause = 'old-age';
    }
  }

  static canSpawn(currentPop: number): boolean { return currentPop < MAX_AGENTS; }

  get label(): string { return this.currentTask ? this.currentTask.label : 'idle'; }
}
