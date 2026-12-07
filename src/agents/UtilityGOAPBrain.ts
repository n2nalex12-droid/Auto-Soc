/**
 * IAgentBrain + UtilityGOAPBrain — decision layer.
 * RuleEngine produces action weights (condition layer); the brain converts
 * them into a scored, executable Task (utility layer).
 */
import { Agent } from './Agent';
import { RuleEngine } from './RuleEngine';
import { Action, ActionKind, ACTION_COSTS, Task, makeTask, planGather } from '../tasks';
import { ResourceType, Era } from '../engine/types';
import { WorldEngine } from '../systems/WorldEngine';
import { TRUST_ENEMY } from '../engine/constants';

export interface BrainContext {
  hour: number;
  season: string;
  era: Era;
  tick: number;
  world: WorldEngine;
  alliesNearby: number;
  hostileNearby: boolean;
  foodAvailable: boolean;
  waterAvailable: boolean;
}

export interface IAgentBrain {
  readonly label: string;
  decideTask(agent: Agent, ctx: BrainContext): Task | null;
}

export class UtilityGOAPBrain implements IAgentBrain {
  readonly label = 'utility-goap';
  private rules = new RuleEngine();

  decideTask(a: Agent, ctx: BrainContext): Task | null {
    // ---- Maslow overrides: physiology before economy ----
    if (a.needs.food < 35 && (a.inventory.food ?? 0) < 1 && ctx.foodAvailable) {
      return planGather('food', 3);
    }
    if (a.needs.water < 35 && !ctx.waterAvailable && (a.inventory.water ?? 0) < 1) {
      return makeTask([{ kind: 'travel-to-resource', resource: 'water' as ResourceType,
        ticks: 20, difficulty: 2 }], 'seek water');
    }
    // ---- Maslow override: solvency first ----
    // Credits below ~2 days of survival tax and no sellable surplus:
    // force market work (gather the highest-priced sellable resource).
    if (a.credits < 2.5) {
      const sellable = (a.inventory.food ?? 0) + (a.inventory.wood ?? 0) + (a.inventory.stone ?? 0) + (a.inventory.fiber ?? 0);
      if (sellable < 3 && a.needs.food > 45 && a.needs.water > 45) {
        // gather the nearest resource that actually exists
        const candidates: ResourceType[] = ['wood', 'stone', 'food'];
        for (const res of candidates) {
          if (ctx.world.findResource(a.x, a.y, res, 60)) return planGather(res, 3);
        }
      }
    }
    const out = this.rules.evaluate(a, ctx);
    // filter actions with positive weight, sort desc
    const entries = Object.entries(out.weights)
      .filter(([k, v]) => (v as number) > 5 && !(a.memory.get(k) && ctx.tick - (a.memory.get(k) as number) < 90))
      .sort((x, y) => (y[1] as number) - (x[1] as number));
    if (entries.length === 0) return null;

    // top-3 lottery: deterministic RNG on agent+tick picks among the best
    const top = entries.slice(0, Math.min(3, entries.length));
    const pick = ((a.id * 31 + ctx.tick) % 100) / 100;
    const chosen = top[Math.min(top.length - 1, Math.floor(pick * top.length))];
    return this.materialize(a, chosen[0] as ActionKind, ctx);
  }

  private materialize(a: Agent, kind: ActionKind, ctx: BrainContext): Task {
    const cost = ACTION_COSTS[kind];
    const eraMult = ({ stone: 1, neolithic: 0.9, bronze: 0.8, iron: 0.75, classical: 0.7,
      medieval: 0.65, renaissance: 0.55, industrial: 0.4, modern: 0.25, information: 0.15 } as Record<string, number>)[ctx.era] ?? 1;
    const skillBoost = 1 - Math.min(0.5, (a.skills[(cost.skill ?? 'foraging') as keyof typeof a.skills] ?? 0) / 100);
    const ticks = Math.max(5, Math.round(cost.ticks * eraMult * (0.7 + skillBoost * 0.3)));

    if (kind.startsWith('gather-') || kind === 'travel-to-resource') {
      const res: ResourceType = kind === 'gather-food' ? 'food'
        : kind === 'gather-wood' ? 'wood'
        : kind === 'gather-stone' ? 'stone'
        : kind === 'gather-fiber' ? 'fiber' : 'food';
      return planGather(res, cost.difficulty);
    }

    if (kind.startsWith('build-')) {
      return makeTask([{ kind, ticks, difficulty: cost.difficulty as any, skill: cost.skill, risk: cost.risk }],
        kind.replace('build-', 'building '));
    }

    if (kind === 'trade') {
      const sell: ResourceType = (a.inventory.food ?? 0) > 4 ? 'food' : (a.inventory.wood ?? 0) > 4 ? 'wood' : 'stone';
      return makeTask([{ kind: 'trade', resource: sell, ticks, difficulty: 3, skill: 'trading' }], `trading ${sell}`);
    }

    if (kind === 'steal') {
      return makeTask([{ kind: 'steal', ticks, difficulty: 8, skill: 'stealth', risk: 0.45 }], 'stealing');
    }

    return makeTask([{ kind, ticks, difficulty: cost.difficulty as any, skill: cost.skill, risk: cost.risk }], kind.replace(/-/g, ' '));
  }
}

/** Reusable context computation shared by all brains. */
export function computeContext(a: Agent, world: WorldEngine, hour: number, season: string, era: Era, tick: number,
  agents: Agent[], stats: { trades: number }): BrainContext {
  let allies = 0, hostile = false;
  for (const o of agents) {
    if (o.id === a.id || !o.alive) continue;
    const d2 = (o.x - a.x) ** 2 + (o.y - a.y) ** 2;
    if (d2 < 400) { // within 20 m
      const t = a.trustOf(o.id);
      if (t >= 10) allies++;
      if (t <= TRUST_ENEMY) hostile = true;
    }
  }
  const food = world.findResource(a.x, a.y, 'food', 15);
  const water = world.findResource(a.x, a.y, 'water', 20);
  return {
    hour, season, era, tick, world, alliesNearby: allies, hostileNearby: hostile,
    foodAvailable: !!food, waterAvailable: !!water
  };
}
