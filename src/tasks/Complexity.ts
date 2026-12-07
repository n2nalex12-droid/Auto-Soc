/**
 * TASK COMPLEXITY SYSTEM.
 * Every action has a tick cost (time complexity) and a difficulty tier 1–10.
 * Complex goals decompose into multi-step GOAP-style plans.
 */
import { SkillLevels, ResourceType } from '../engine/types';

export type ActionKind =
  | 'gather-food' | 'gather-wood' | 'gather-stone' | 'gather-fiber' | 'drink'
  | 'rest' | 'build-shelter' | 'build-storehouse' | 'build-well' | 'build-farm'
  | 'build-market' | 'craft-tools' | 'trade' | 'socialize' | 'explore'
  | 'steal' | 'farm' | 'teach' | 'post-job' | 'take-job' | 'work-job' | 'worship'
  | 'seek-alliance' | 'travel-to-resource' | 'travel-to-building';

export interface Action {
  kind: ActionKind;
  resource?: ResourceType;
  targetX?: number; targetY?: number;
  ticks: number;                        // TIME complexity
  difficulty: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;  // TASK complexity
  skill?: keyof SkillLevels;
  risk?: number;
}

export interface Task {
  id: number;
  steps: Action[];
  stepIndex: number;
  ticksLeft: number;
  origin: 'self' | 'job' | 'alliance';
  label: string;
}

export const ACTION_COSTS: Record<ActionKind, { ticks: number; difficulty: number; skill?: keyof SkillLevels; risk?: number }> = {
  'gather-food':   { ticks: 6,  difficulty: 2, skill: 'foraging' },
  'gather-wood':   { ticks: 7,  difficulty: 3, skill: 'foraging' },
  'gather-stone':  { ticks: 7,  difficulty: 3, skill: 'foraging' },
  'gather-fiber':  { ticks: 5,  difficulty: 2, skill: 'foraging' },
  'drink':         { ticks: 2,  difficulty: 1 },
  'rest':          { ticks: 15, difficulty: 1 },
  'build-shelter':     { ticks: 40, difficulty: 4, skill: 'building' },
  'build-storehouse':  { ticks: 60, difficulty: 6, skill: 'building' },
  'build-well':        { ticks: 50, difficulty: 5, skill: 'building' },
  'build-farm':        { ticks: 55, difficulty: 6, skill: 'building' },
  'build-market':      { ticks: 75, difficulty: 7, skill: 'building' },
  'craft-tools':   { ticks: 25, difficulty: 5, skill: 'crafting' },
  'trade':         { ticks: 4,  difficulty: 3, skill: 'trading' },
  'socialize':     { ticks: 3,  difficulty: 1 },
  'explore':       { ticks: 18, difficulty: 2 },
  'steal':         { ticks: 12, difficulty: 8, skill: 'stealth', risk: 0.45 },
  'farm':          { ticks: 30, difficulty: 6, skill: 'farming' },
  'teach':         { ticks: 12, difficulty: 4, skill: 'leadership' },
  'post-job':      { ticks: 2,  difficulty: 2 },
  'take-job':      { ticks: 2,  difficulty: 2 },
  'work-job':      { ticks: 22, difficulty: 5 },
  'worship':       { ticks: 8,  difficulty: 1 },
  'seek-alliance': { ticks: 12, difficulty: 5, skill: 'leadership' },
  'travel-to-resource': { ticks: 25, difficulty: 2 },
  'travel-to-building': { ticks: 25, difficulty: 2 },
};

/** Era progress compresses task time (technology = time complexity reduction). */
export const ERA_TIME_MULT: Record<string, number> = {
  stone: 1, neolithic: 0.9, bronze: 0.8, iron: 0.75, classical: 0.7,
  medieval: 0.65, renaissance: 0.55, industrial: 0.4, modern: 0.25, information: 0.15
};

let taskCounter = 1;
export function makeTask(steps: Action[], label: string, origin: Task['origin'] = 'self'): Task {
  return { id: taskCounter++, steps, stepIndex: 0, ticksLeft: steps[0]?.ticks ?? 1, label, origin };
}

/** Compose a multi-step task for complex goals (GOAP decomposition). */
export function planGather(res: ResourceType, difficulty: number): Task {
  const kinds: Partial<Record<ResourceType, ActionKind>> = {
    food: 'gather-food', wood: 'gather-wood', stone: 'gather-stone', fiber: 'gather-fiber', water: 'drink'
  };
  const kind = kinds[res] ?? 'gather-food';
  const base = ACTION_COSTS[kind];
  const steps: Action[] = difficulty >= 6
    ? [
        { kind: 'travel-to-resource', resource: res, ticks: Math.round(base.ticks * 0.5), difficulty: 2 },
        { kind, resource: res, ticks: base.ticks, difficulty: base.difficulty as any, skill: base.skill, risk: base.risk }
      ]
    : [{ kind, resource: res, ticks: base.ticks, difficulty: base.difficulty as any, skill: base.skill, risk: base.risk }];
  return makeTask(steps, `gather ${res}`);
}
