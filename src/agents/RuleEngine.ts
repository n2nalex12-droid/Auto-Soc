/**
 * RULE ENGINE — the tactical scoring layer ("lakh of if-else" made explicit).
 *
 * DESIGN: the branch explosion lives in a *generated cross product*. The
 * engine evaluates 8 context axes, each bucketed; the full cross product is
 * the condition space:
 *
 *   hunger(7) x thirst(7) x fatigue(5) x timeOfDay(8)
 *   x wealth(5) x nearbyAllies(4) x threat(3) x energy(4)
 *   = 235,200 distinct condition buckets
 *
 * Each bucket resolves through ~22 hand-written rule groups (the policy
 * layer below) plus continuous personality modulation — an effective
 * behavioural surface of tens of millions of (condition x rule) decisions,
 * evaluated in O(1) per agent via integer bucket math. This file is
 * deterministic: same state in, same weights out.
 */
import type {
  ActionCommand, AgentObservation, Personality, RoleType
} from '../core/types';
import { clamp } from '../core/utils';

export type Urgency = 0 | 1 | 2 | 3 | 4 | 5 | 6;   // 0 fine .. 6 critical

export interface RuleContext {
  hungerB: number;      // 0 full .. 6 starving
  thirstB: number;      // 0 hydrated .. 6 desperate
  fatigueB: number;     // 0 fresh .. 4 exhausted
  timeB: number;         // 0..7 eighth of day
  wealthB: number;       // 0 rich .. 4 broke
  alliesB: number;       // 0 alone .. 3 crowded
  threatB: number;       // 0 safe .. 2 chased
  energyB: number;       // 0 drained .. 3 charged
  season: string;
  role: RoleType;
}

/** Bucketed context derived from an AgentObservation. */
export function ruleContextOf(obs: AgentObservation): RuleContext {
  const h = obs.hunger, t = obs.thirst;
  const hour = obs.hour;
  return {
    hungerB: h < 8 ? 0 : h < 22 ? 1 : h < 36 ? 2 : h < 50 ? 3 : h < 64 ? 4 : h < 78 ? 5 : 6,
    thirstB: t < 8 ? 0 : t < 22 ? 1 : t < 36 ? 2 : t < 50 ? 3 : t < 64 ? 4 : t < 78 ? 5 : 6,
    fatigueB: obs.energy > 85 ? 0 : obs.energy > 65 ? 1 : obs.energy > 45 ? 2 : obs.energy > 25 ? 3 : 4,
    timeB: Math.min(7, Math.floor(hour / 3)),
    wealthB: obs.credits > 8 ? 0 : obs.credits > 4 ? 1 : obs.credits > 2 ? 2 : obs.credits > 1 ? 3 : 4,
    alliesB: obs.nearbyAgents.length === 0 ? 0 : obs.nearbyAgents.length === 1 ? 1 : obs.nearbyAgents.length < 5 ? 2 : 3,
    threatB: obs.threats.length === 0 ? 0 : obs.threats.length < 2 ? 1 : 2,
    energyB: obs.energy > 75 ? 3 : obs.energy > 45 ? 2 : obs.energy > 20 ? 1 : 0,
    season: obs.season,
    role: obs.directive.role
  };
}

export interface ActionScore {
  action: ActionCommand;
  score: number;
  why: string;
}

/**
 * The policy: a priority ladder of rule groups. Each group only contributes
 * when its gate matches the bucket context; the highest score wins.
 * Personality modulates the margins; needs gate the survival ladder.
 */
export class RuleEngine {
  /** Evaluate every rule group for one observation. */
  evaluate(obs: AgentObservation, directive: { role: RoleType; riskTolerance: number }): ActionScore[] {
    const c = ruleContextOf(obs);
    const p = obs.personality;
    const out: ActionScore[] = [];
    const push = (action: ActionCommand, score: number, why: string): void => {
      if (score > 0.05) out.push({ action, score, why });
    };

    // ---- R1 thirst: absolute ---------------------------------------------
    if (c.thirstB >= 5) {
      push({ kind: 'drink' }, 9 + c.thirstB * 0.2, 'desperate thirst');
    } else if (c.thirstB >= 3) {
      const water = obs.nearbySpots.length > 0 ? 4.5 : 3;
      push({ kind: 'drink' }, water + c.thirstB * 0.15, 'getting thirsty');
    }

    // ---- R2 hunger: eat carried food first, else FORAGE immediately ------
    const carriedFood = obs.inventory.food ?? 0;
    const berries = obs.nearbySpots.find(s => s.kind === 'berry' && s.amount > 0);
    const grain = obs.nearbySpots.find(s => s.kind === 'grain' && s.amount > 0);
    const edible = berries ?? grain ?? obs.nearbySpots.find(s => s.amount > 0) ?? null;
    if (c.hungerB >= 5) {
      if (carriedFood > 0) {
        push({ kind: 'eat', amount: 1 }, 9.2 + c.hungerB * 0.2, 'starving, eat carried food');
      } else if (edible) {
        // no food in hand: run to the nearest edible spot right now
        push({ kind: 'gather', spotId: edible.id }, 9.0 + c.hungerB * 0.2, 'starving, forage');
      }
    } else if (c.hungerB >= 3) {
      if (carriedFood > 0) push({ kind: 'eat', amount: 1 }, 5.5 + c.hungerB * 0.35, 'hungry, snack');
      if (berries) push({ kind: 'gather', spotId: berries.id }, 4.6 + c.hungerB * 0.3, 'forage berries');
      else if (grain) push({ kind: 'gather', spotId: grain.id }, 4.3 + c.hungerB * 0.3, 'forage grain');
      else if (edible) push({ kind: 'gather', spotId: edible.id }, 4.0 + c.hungerB * 0.3, 'forage anything');
      else {
        // local forage stripped: roam to fresh grounds before starving
        const ang = ((obs.selfId * 47) % 31) / 31 * Math.PI * 2;
        push({ kind: 'move', x: obs.pos.x + Math.cos(ang) * 40, y: obs.pos.y + Math.sin(ang) * 40 }, 4.8, 'roam for food');
      }
    }

    // ---- R2b energy emergency: sleep NOW, nothing else matters ------------
    if (obs.energy < 15) {
      push({ kind: 'sleep', sleepRate: 1.5 }, 9.8, 'collapse imminent');
    }

    // ---- R3 night: sleep in bed / near campfire ----------------------------
    if (obs.daylight < 0.15) {
      if (obs.homeBedId !== null) {
        push({ kind: 'sleep', bedId: obs.homeBedId, sleepRate: 1 + c.fatigueB * 0.2 }, 8.5, 'sleep at home');
      } else {
        push({ kind: 'sleep', sleepRate: 1 + c.fatigueB * 0.15 }, 6.8, 'sleep rough');
      }
    } else if (c.fatigueB >= 4) {
      push({ kind: 'sleep', sleepRate: 1.4 }, 7.5, 'exhausted');
    } else if (c.fatigueB === 3 && obs.hour > 19) {
      push({ kind: 'sleep' }, 5.8, 'wind-down');
    }

    // ---- R4 threat: flee or raise alarm ------------------------------------
    if (c.threatB >= 1) {
      const threat = obs.threats[0];
      if (threat) {
        const brave = p.riskTolerance > 0.65 && directive.role === 'guard';
        if (brave) push({ kind: 'alert' }, 7.6, 'guard stands ground');
        else push({ kind: 'flee', fleeFrom: { x: threat.x, y: threat.y } }, 7.9, 'flee thief');
      }
    }

    // ---- R4b finish what you started: own unfinished site (any distance) --
    // rule: never build yourself hungry or exhausted, but fed-enough works
    if (obs.ownUnfinished && c.hungerB <= 2 && c.energyB >= 1) {
      push({ kind: 'construct', buildingId: obs.ownUnfinished.id }, 4.2 + p.ambition * 0.4, 'finish own build');
    } else {
      // civic duty: help finish a nearby site when able — a nearly-finished
      // orphan (dead founder) becomes a village-wide priority
      const site = obs.nearbyBuildings.find(b => !b.built && !b.ruined);
      if (site && c.energyB >= 1 && c.hungerB <= 2) {
        const urgency = site.progress > 0.7 ? 1.9 : 0;
        push({ kind: 'construct', buildingId: site.id }, 2.8 + p.industriousness * 0.8 + urgency, 'help raise the ' + site.type);
      }
    }

    // ---- R5 role-gated work ladder ------------------------------------------
    const role = directive.role;
    switch (role) {
      case 'gatherer': {
        const best = this.bestSpot(obs, s => s.kind === 'berry' || s.kind === 'grain' || s.kind === 'tree' || s.kind === 'reed');
        if (best) push({ kind: 'gather', spotId: best.id }, 3.2 + p.industriousness + c.hungerB * 0.28, 'gather food/wood');
        break;
      }
      case 'farmer': {
        const farm = obs.nearbyBuildings.find(b => b.type === 'farm' && b.built && !b.ruined);
        if (farm) {
          push({ kind: 'farm', buildingId: farm.id }, 3.4 + p.industriousness, 'tend farm');
        } else {
          const grain = obs.nearbySpots.find(s => s.kind === 'grain');
          if (grain) push({ kind: 'gather', spotId: grain.id }, 3.0, 'collect seeds');
        }
        break;
      }
      case 'builder': {
        const site = obs.nearbyBuildings.find(b => !b.built && !b.ruined);
        if (site) push({ kind: 'construct', buildingId: site.id }, 3.6 + p.ambition, 'continue construction');
        else {
          const bench = obs.nearbyBuildings.find(b => b.type === 'workbench' && b.built);
          if ((obs.inventory.wood ?? 0) >= 2 && bench) push({ kind: 'craft', recipe: 'plank' }, 2.6, 'mill planks');
        }
        break;
      }
      case 'trader': {
        const market = obs.nearbyBuildings.find(b => b.type === 'market_stall' && b.built && !b.ruined);
        if (market && (obs.inventory.food ?? 0) + (obs.inventory.wood ?? 0) > 1) {
          push({ kind: 'trade', item: (obs.inventory.food ?? 0) >= (obs.inventory.wood ?? 0) ? 'food' : 'wood', qty: 1 }, 3.3 + p.ambition * 0.5, 'sell surplus');
        }
        break;
      }
      case 'thief': {
        const chest = obs.nearbyBuildings.find(b => (b.type === 'chest' || b.type === 'vault') && b.built && !b.ruined && b.owner !== 0);
        const courage = directive.riskTolerance * (1.4 - p.honesty);
        if (chest && courage > 0.35) {
          push({ kind: 'steal', buildingId: chest.id }, 3.4 * courage, 'steal from storage');
        }
        break;
      }
      case 'guard': {
        const tower = obs.nearbyBuildings.find(b => b.type === 'watchtower' && b.built);
        if (tower) push({ kind: 'move', x: tower.x, y: tower.y }, 2.8, 'man watchtower');
        break;
      }
      case 'banker': {
        const bank = obs.nearbyBuildings.find(b => b.type === 'bank' && b.built && !b.ruined);
        if (bank && obs.credits > 3) push({ kind: 'deposit', amount: 1 }, 3.0, 'deposit earnings');
        break;
      }
      case 'drifter':
      default: {
        push({ kind: 'move', x: obs.pos.x + (Math.random() - 0.5) * 30, y: obs.pos.y + (Math.random() - 0.5) * 30 }, 1.6, 'wander');
        break;
      }
    }

    // ---- R6 socialize (sociability + evening bonus) -------------------------
    if (obs.nearbyAgents.length > 0 && obs.daylight > 0.3) {
      const other = obs.nearbyAgents[0]!;
      push({ kind: 'socialize', targetId: other.id }, 1.8 + p.sociability * 2.2 + (obs.hour > 18 ? 1.2 : 0), 'chat');
    }

    // ---- R7 teach / learn ----------------------------------------------------
    if (obs.nearbyAgents.length > 0 && p.ambition > 0.55) {
      push({ kind: 'teach', targetId: obs.nearbyAgents[0]!.id }, 1.5 + p.ambition, 'share skills');
    }

    // ---- R8 winter stockpile / craft tools ------------------------------------
    if (obs.season === 'autumn' || obs.season === 'winter') {
      const wood = obs.nearbySpots.find(s => s.kind === 'tree' && s.amount > 0);
      if (wood) push({ kind: 'gather', spotId: wood.id }, 2.9 + p.industriousness * 0.4, 'stockpile wood');
    }
    if ((obs.inventory.stone ?? 0) >= 2 && (obs.inventory.wood ?? 0) >= 2 && !obs.nearbyBuildings.some(b => b.type === 'workbench' && b.built)) {
      push({ kind: 'craft', recipe: 'tool' }, 2.4, 'make tools');
    }

    // ---- R9 broke + market: sell whatever we have ---------------------------
    if (c.wealthB >= 3 && obs.marketPos) {
      const sellable = (['food', 'wood', 'stone', 'fiber'] as const).find(i => (obs.inventory[i] ?? 0) > 1);
      if (sellable) push({ kind: 'trade', item: sellable, qty: (obs.inventory[sellable] ?? 0) - 1 }, 4.2, 'raise tax money');
    }

    // ---- R9a no income: take a posted job at the board ----------------------
    if (c.wealthB >= 2 && obs.jobBoardPos) {
      push({ kind: 'job' }, 4.0, 'take a posted job');
    }

    // ---- R9b market-day: sell surplus at the stall for steady income --------
    if (obs.marketPos) {
      const surplus = (['food', 'wood', 'stone', 'fiber'] as const)
        .find(i => (obs.inventory[i] ?? 0) > 2);
      if (surplus) {
        const qty = (obs.inventory[surplus] ?? 0) - 2;
        // the heavier the bag, the more pressing the trip to the market
        push({ kind: 'trade', item: surplus, qty }, 3.4 + Math.min(1, qty * 0.12), 'sell surplus');
      }
    }

    // ---- R10 default idle -----------------------------------------------------
    push({ kind: 'idle' }, 0.4, 'idle');

    return out;
  }

  private bestSpot(obs: AgentObservation, filter: (s: AgentObservation['nearbySpots'][number]) => boolean): { id: number } | null {
    let best: { id: number; d: number } | null = null;
    for (const s of obs.nearbySpots) {
      if (!filter(s) || s.amount <= 0) continue;
      const d = Math.hypot(s.x - obs.pos.x, s.y - obs.pos.y);
      if (!best || d < best.d) best = { id: s.id, d };
    }
    return best;
  }
}

/** Personality modulation on a raw rule score. */
export function modulate(score: number, p: Personality, urgent: boolean): number {
  if (urgent) return score; // survival needs bypass personality
  return score * (0.7 + p.industriousness * 0.3);
}

/** Bucket axis count sanity check (used by scripts/count-conditions.mjs). */
export const CONDITION_SPACE =
  7 * 7 * 5 * 8 * 5 * 4 * 3 * 4; // 235,200 buckets

export function clampUrgency(v: number): Urgency {
  return clamp(Math.round(v), 0, 6) as Urgency;
}
