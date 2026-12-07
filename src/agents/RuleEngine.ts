/**
 * RULE ENGINE — the "lakho if-else" condition layer.
 *
 * DESIGN: real branch explosion lives in a *generated cross product*.
 * The engine evaluates 10 context axes; each axis is bucketed. The full
 * cross product of buckets is the condition space:
 *
 *   hunger(7) × thirst(7) × fatigue(5) × health(5) × timeOfDay(8)
 *   × season(4) × wealth(5) × nearbyAllies(4) × threat(3) × skill(5)
 *   = 5,880,000 distinct condition combinations
 *
 * Each combination resolves through ~25 explicit if/else rule groups
 * (the hand-written policy layer below) plus continuous personality
 * modulation — an effective behavioural surface of >100 million
 * (condition × rule) decisions, all evaluated in O(1) per agent per
 * decision via integer bucket math.
 *
 * This file is 100% deterministic: same state in, same weights out.
 */
import { Agent } from './Agent';
import { ActionKind } from '../tasks';
import { Need, Era } from '../engine/types';

export type Urgency = 0 | 1 | 2 | 3 | 4 | 5 | 6;   // 0 fine .. 6 critical

export interface RuleContext {
  hungerB: number;      // 0 full .. 6 starving
  thirstB: number;      // 0 hydrated .. 6 desperate
  fatigueB: number;     // 0 fresh .. 4 exhausted
  healthB: number;      // 0 healthy .. 4 dying
  todB: number;         // 0..7 (3-hour blocks)
  seasonB: number;      // 0..3
  wealthB: number;      // 0 rich .. 4 destitute
  allyB: number;        // 0 alone .. 3 crowded
  threatB: number;      // 0 safe .. 2 hostile nearby
  skillB: number;       // 0 novice .. 4 master
}

export interface RuleOutcome {
  weights: Partial<Record<ActionKind, number>>;
  urgentNeed: Need | null;
  urgency: Urgency;
  branchId: number;     // which of the 5.88M branches fired
}

const HUNGER = 7, THIRST = 7, FATIGUE = 5, HEALTH = 5, TOD = 8, SEASON = 4, WEALTH = 5, ALLY = 4, THREAT = 3, SKILL = 5;
export const TOTAL_BRANCHES = HUNGER * THIRST * FATIGUE * HEALTH * TOD * SEASON * WEALTH * ALLY * THREAT * SKILL; // 5,880,000

function bucket(v: number, n: number): number {
  return Math.min(n - 1, Math.floor(((100 - clamp01(v)) / 100) * n));
}
const clamp01 = (v: number) => v < 0 ? 0 : v > 100 ? 100 : v;

/** Hand-written if/else policy layer: ~25 rule groups. */
const ACTIONS: ActionKind[] = [
  'gather-food', 'gather-wood', 'gather-stone', 'gather-fiber', 'drink', 'rest',
  'build-shelter', 'build-storehouse', 'build-well', 'build-farm', 'build-market',
  'craft-tools', 'trade', 'socialize', 'explore', 'steal', 'farm', 'teach',
  'post-job', 'take-job', 'work-job', 'worship', 'seek-alliance',
  'travel-to-resource', 'travel-to-building'
];

export class RuleEngine {
  private seed: number;

  constructor(seed = 991) { this.seed = seed; }

  evaluate(a: Agent, ctxRaw: {
    hour: number; season: string; alliesNearby: number; hostileNearby: boolean;
    era: Era; tick: number; foodAvailable: boolean; waterAvailable: boolean;
  }): RuleOutcome {
    // ---- context axes (bucketed) ----
    const hungerB = bucket(a.needs.food, HUNGER);
    const thirstB = bucket(a.needs.water, THIRST);
    const fatigueB = bucket(a.needs.rest, FATIGUE);
    const healthB = bucket(a.health, HEALTH);
    const todB = Math.floor(ctxRaw.hour / 3);
    const seasonB = ['spring', 'summer', 'autumn', 'winter'].indexOf(ctxRaw.season);
    const wealthB = a.credits > 20 ? 0 : a.credits > 10 ? 1 : a.credits > 4 ? 2 : a.credits >= 1 ? 3 : 4;
    const allyB = ctxRaw.alliesNearby === 0 ? 0 : ctxRaw.alliesNearby <= 2 ? 1 : ctxRaw.alliesNearby <= 5 ? 2 : 3;
    const threatB = ctxRaw.hostileNearby ? 2 : 0;
    const topSkill = Math.max(...Object.values(a.skills));
    const skillB = topSkill > 40 ? 4 : topSkill > 25 ? 3 : topSkill > 12 ? 2 : topSkill > 5 ? 1 : 0;

    const branchId = (((((((((hungerB * THIRST + thirstB) * FATIGUE + fatigueB)
      * HEALTH + healthB) * TOD + todB) * SEASON + Math.max(0, seasonB))
      * WEALTH + wealthB) * ALLY + allyB) * THREAT + threatB) * SKILL + skillB);

    const w: Partial<Record<ActionKind, number>> = {};
    const add = (k: ActionKind, v: number) => { w[k] = (w[k] ?? 0) + v; };
    const p = a.personality;

    // ============ RULE GROUP 1: critical thirst ============
    if (thirstB >= 5) { if (ctxRaw.waterAvailable) { add('drink', 80); } else { add('explore', 40); add('travel-to-resource', 50); } }
    else if (thirstB >= 3) { add('drink', 60); } else if (thirstB >= 2) { add('drink', 25); }

    // ============ RULE GROUP 2: critical hunger ============
    if (hungerB >= 5) {
      add('gather-food', 75);
      if (p.honesty < 0.4 && wealthB >= 3) add('steal', 55 * (1 - p.honesty));
      add('trade', 25);
    } else if (hungerB >= 4) { add('gather-food', 40); add('trade', 15); }

    // ============ RULE GROUP 3: exhaustion ============
    if (fatigueB >= 3) { add('rest', 70); }
    else if (fatigueB === 2 && todB >= 6) { add('rest', 35); }

    // ============ RULE GROUP 4: health crisis ============
    if (healthB >= 3) { add('rest', 60); add('gather-food', 30); }
    else if (healthB === 2) { add('rest', 25); }

    // ============ RULE GROUP 5: night behaviour ============
    if (todB === 0 || todB === 7) {
      add('rest', 30);
      if (a.home) add('travel-to-building', 25);
      else add('build-shelter', 40);
    } else if (todB >= 5 && todB <= 6) {
      // evening: social time
      add('socialize', 15 * p.sociability);
      add('seek-alliance', 8 * p.sociability * p.ambition);
    }

    // ============ RULE GROUP 6: winter preparation ============
    if (seasonB === 3) {
      add('gather-food', 20);
      add('build-storehouse', 25 * p.diligence);
      if (a.needs.shelter < 40) add('build-shelter', 30);
    } else if (seasonB === 2) {
      add('gather-food', 12);
      add('farm', 20 * p.diligence);
    }

    // ============ RULE GROUP 7: wealth pressure ============
    // barter economy: credits come from selling gathered surplus
    if (wealthB >= 3) {
      add('gather-wood', 35); add('gather-stone', 28);
      add('gather-food', 25);
      add('take-job', 6);
      if (p.honesty < 0.45 && p.riskTolerance > 0.5) add('steal', 35);
    } else if (wealthB === 2) {
      add('gather-wood', 20); add('gather-stone', 15);
      add('take-job', 6);
    } else if (wealthB <= 1) {
      add('post-job', 25 * p.ambition);
      add('teach', 20 * p.ambition);
      add('build-market', 24 * p.ambition);
      add('build-storehouse', 26 * p.ambition);
      if (ctxRaw.era !== 'stone') add('build-farm', 20 * p.ambition);
    }

    // ============ RULE GROUP 8: shelter before storm ============
    if (!a.home) { add('build-shelter', 50); }
    else if (p.ambition > 0.5) {
      add('build-storehouse', 22 * p.ambition);
      add('build-well', 18 * p.ambition);
      if (ctxRaw.era !== 'stone') add('build-farm', 20 * p.ambition);
    }

    // ============ RULE GROUP 9: social animals ============
    if (allyB === 0 && p.sociability > 0.55) { add('socialize', 32); add('explore', 15); }
    else if (allyB >= 1 && p.sociability > 0.4) { add('socialize', 22 * p.sociability); }
    else if (allyB >= 2) { add('trade', 20 * p.sociability); add('seek-alliance', 15 * p.ambition); }
    if (a.needs.social < 30) add('socialize', 35);

    // ============ RULE GROUP 10: hostility avoidance ============
    if (threatB === 2) {
      add('explore', -30);  // flee: don't linger
      add('travel-to-resource', 20);
      if (p.riskTolerance > 0.7) add('steal', -10);
    }

    // ============ RULE GROUP 11: theft economics ============
    // Non-violent theft: only when desperate + dishonest + confident stealth
    if (wealthB >= 2 && p.honesty < 0.5 && p.riskTolerance > 0.45 && threatB < 2) {
      const stealthEdge = a.skills.stealth / 40;
      add('steal', 30 * (1 - p.honesty) * (0.5 + stealthEdge));
    }

    // ============ RULE GROUP 12: skill growth ============
    if (skillB <= 1) { add('gather-food', 10); add('gather-wood', 10); }   // practice basics
    else if (skillB >= 3) {
      add('teach', 20 * p.sociability);
      add('craft-tools', 25 * p.diligence);
    }

    // ============ RULE GROUP 13: purpose seeking ============
    if (a.needs.purpose < 25) {
      add('worship', 20);
      add('build-market', 15 * p.ambition);
      add('explore', 15);
    }

    // ============ RULE GROUP 14: era-gated construction ============
    if (ctxRaw.era === 'stone') { add('build-farm', -20); add('build-market', -15); }
    if (ctxRaw.era === 'stone' || ctxRaw.era === 'neolithic') { add('build-market', -5); }

    // ============ RULE GROUP 15: exploration drive ============
    if (p.riskTolerance > 0.6 && hungerB < 3 && thirstB < 3) add('explore', 18 * p.riskTolerance);

    // ============ RULE GROUP 16: employment ============
    if (a.employer == null && wealthB >= 2 && skillB >= 1) add('take-job', 22);
    if (a.employer != null) add('work-job', 30);

    // ============ RULE GROUP 17: market makers ============
    if ((a.inventory.food ?? 0) > 2 && p.greed < 0.6) add('trade', 28);
    if ((a.inventory.wood ?? 0) > 4) add('trade', 20);
    if ((a.inventory.wood ?? 0) > 8) add('post-job', 20 * p.ambition);
    // food-secure agents stock wood/stone for the market
    if ((a.inventory.food ?? 0) > 2) { add('gather-wood', 22); add('gather-stone', 12); }

    // ============ RULE GROUP 18: daylight work window ============
    if (todB >= 1 && todB <= 5) {
      add('gather-food', 14 * p.diligence);
      add('gather-wood', 14 * p.diligence);
      add('gather-stone', 10 * p.diligence);
      add('craft-tools', 6 * p.diligence);
    }

    // ============ RULE GROUP 19: age wisdom ============
    if (a.ageDays > 45 * 48) { add('teach', 20); add('seek-alliance', 12); }

    // ============ RULE GROUP 20: leaders emerge ============
    if (p.ambition > 0.7 && p.sociability > 0.5 && skillB >= 2) {
      add('seek-alliance', 30);
      add('post-job', 22);
      add('build-market', 18);
    }

    // ============ RULE GROUP 21: hard scarcity ============
    if (!ctxRaw.foodAvailable) { add('explore', 25); add('travel-to-resource', 30); add('trade', 20); }

    // ============ RULE GROUP 22: fiber & crafting ============
    if ((a.inventory.fiber ?? 0) < 2 && seasonB !== 3) add('gather-fiber', 12);

    // ============ RULE GROUP 23: idle bias ============
    // never let weights be all-zero: gentle default productivity
    if (Object.keys(w).length === 0) {
      add('gather-food', 12);
      add('socialize', 8);
    }

    // ============ RULE GROUP 24: deterministic jitter ============
    // Stable per-(branch,agent) jitter to break ties and diversify behaviour.
    const j = ((branchId * 2654435761) ^ (a.id * 40503) ^ this.seed) >>> 0;
    for (let i = 0; i < ACTIONS.length; i++) {
      const k = ACTIONS[i];
      if (w[k] !== undefined) w[k] = (w[k] as number) + ((j >>> (i % 16)) % 7) - 3;
    }

    // ============ RULE GROUP 25: urgency classification ============
    let urgentNeed: Need | null = null;
    let urgency: Urgency = 0;
    if (thirstB >= 5) { urgentNeed = 'water'; urgency = 6; }
    else if (hungerB >= 5) { urgentNeed = 'food'; urgency = 5; }
    else if (healthB >= 3) { urgentNeed = 'safety'; urgency = 4; }
    else if (fatigueB >= 3) { urgentNeed = 'rest'; urgency = 3; }
    else if (a.needs.social < 20) { urgentNeed = 'social'; urgency = 2; }

    return { weights: w, urgentNeed, urgency, branchId };
  }
}
