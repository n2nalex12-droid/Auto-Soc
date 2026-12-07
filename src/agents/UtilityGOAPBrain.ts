/**
 * UtilityGOAPBrain — the deterministic tactical brain.
 *
 * Layer 1 (strategy): a StrategicDirective, either from the built-in
 * heuristic that reads the agent's stats/role, or from the LLM adapter that
 * overrides it once per day. Layer 2 (tactics): the RuleEngine scores every
 * candidate action for the current observation; this brain picks the best,
 * converts it into an executable ActionCommand, and staggers movement via
 * 'move' steps when the target is far away.
 */
import type {
  ActionCommand, AgentObservation, BrainContext, IAgentBrain,
  RoleType, StrategicContext, StrategicDirective
} from '../core/types';
import { RuleEngine, type ActionScore } from './RuleEngine';

export class UtilityGOAPBrain implements IAgentBrain {
  readonly id = 'utility-goap';
  private rules = new RuleEngine();
  private directive: StrategicDirective | null = null;

  constructor(ctx?: BrainContext) {
    void ctx; // kept for interface parity with the LLM adapter
  }

  /** LLM adapter injects the strategic layer here. */
  setDirectiveOverride(d: StrategicDirective): void {
    this.directive = d;
  }

  /** Heuristic strategic layer (used alone when no LLM is configured). */
  decideStrategicPlan(ctx: StrategicContext): Promise<StrategicDirective> {
    // heuristic reads ctx text-free fields via the events lines
    const lines = ctx.lifeEvents;
    const thiefy = lines.some(l => l.includes('stole') || l.includes('theft'));
    const hermit = lines.some(l => l.includes('alone'));
    return Promise.resolve({
      role: thiefy ? 'thief' : hermit ? 'drifter' : 'gatherer',
      riskTolerance: thiefy ? 0.7 : 0.4,
      tradeMargin: 0.4,
      seekTeam: !hermit,
      blueprints: ['campfire', 'bed', 'market_stall', 'workbench', 'chest', 'job_board', 'farm'],
      notes: 'heuristic'
    });
  }

  decideImmediateAction(obs: AgentObservation): ActionCommand {
    const directive = this.directive ?? obs.directive;
    const scored: ActionScore[] = this.rules.evaluate(obs, directive);
    if (scored.length === 0) return { kind: 'idle' };

    // sort by score, take the winner
    scored.sort((a, b) => b.score - a.score);
    const winner = scored[0]!;

    // convert to an executable command: if it has a far target, insert a
    // move step first (GOAP-ish: walk there, then act)
    const cmd = winner.action;
    const target = this.targetOf(cmd, obs);
    if (target && Math.hypot(target.x - obs.pos.x, target.y - obs.pos.y) > 3.5) {
      return { kind: 'move', x: target.x, y: target.y };
    }
    return cmd;
  }

  /** Where does this action physically happen? (for the walk-first rule) */
  private targetOf(cmd: ActionCommand, obs: AgentObservation): { x: number; y: number } | null {
    if (cmd.kind === 'move') return null; // already a move
    if (cmd.x !== undefined && cmd.y !== undefined) return { x: cmd.x, y: cmd.y };
    if (cmd.spotId !== undefined) {
      const s = obs.nearbySpots.find(sp => sp.id === cmd.spotId);
      if (s) return { x: s.x, y: s.y };
    }
    if (cmd.buildingId !== undefined || cmd.bedId !== undefined) {
      const id = cmd.buildingId ?? cmd.bedId;
      const b = obs.nearbyBuildings.find(bb => bb.id === id);
      if (b) return { x: b.x, y: b.y };
    }
    if (cmd.kind === 'drink') {
      // walking to water is handled by the sim's drink resolver
      return null;
    }
    if (cmd.kind === 'flee' && cmd.fleeFrom) {
      const dx = obs.pos.x - cmd.fleeFrom.x, dy = obs.pos.y - cmd.fleeFrom.y;
      const d = Math.hypot(dx, dy) || 1;
      return { x: obs.pos.x + (dx / d) * 12, y: obs.pos.y + (dy / d) * 12 };
    }
    return null;
  }
}

/** Role ladder for the heuristic layer (exported for the sim's HUD too). */
export const ROLE_LADDER: RoleType[] = [
  'gatherer', 'farmer', 'builder', 'trader', 'thief', 'guard', 'banker', 'drifter'
];
