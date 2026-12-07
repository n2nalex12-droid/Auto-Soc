/**
 * SocialSystem — trust matrix (-100..+100), alliances (>= +40),
 * hostility (<= -30), reproduction, teaching.
 */
import { Agent } from '../agents/Agent';
import { Alliance, WorldEvent } from '../engine/types';
import { TRUST_ALLY, TRUST_ENEMY } from '../engine/constants';

const ALLIANCE_NAMES = ['River Compact', 'Stone Circle', 'Great Hearth', 'Forest Accord',
  'Dawn Assembly', 'Iron Pact', 'Harvest Union', 'Twin Oaks'];

let allianceCounter = 1;

export class SocialSystem {
  alliances = new Map<number, Alliance>();
  totalBirths = 0;

  /** Daily trust decay toward 0; interactions earlier today persist. */
  decayTrust(agents: Agent[]): void {
    for (const a of agents) {
      if (!a.alive) continue;
      for (const [id, t] of a.trust) {
        const near = agents.find(o => o.id === id && o.alive);
        if (!near) { a.trust.delete(id); continue; }
        const d = Math.hypot(near.x - a.x, near.y - a.y);
        const decay = d < 30 ? 0.5 : d < 80 ? 1.2 : 2.5;
        const nt = t > 0 ? Math.max(0, t - decay) : Math.min(0, t + decay * 0.7);
        if (nt !== 0) a.trust.set(id, nt); else a.trust.delete(id);
      }
    }
  }

  chat(a: Agent, b: Agent, rngLike: { next: () => number }): void {
    const compat = 1 - Math.abs(a.personality.honesty - b.personality.honesty) * 0.5
      - Math.abs(a.personality.sociability - b.personality.sociability) * 0.3;
    const delta = Math.round(compat * 5 + rngLike.next() * 4);
    a.adjustTrust(b.id, delta);
    b.adjustTrust(a.id, delta);
    a.needs.social = Math.min(100, a.needs.social + 12);
    b.needs.social = Math.min(100, b.needs.social + 12);
  }

  trade(a: Agent, b: Agent): void {
    a.adjustTrust(b.id, 3);
    b.adjustTrust(a.id, 3);
  }

  teach(teacher: Agent, student: Agent, skill: keyof Agent['skills']): boolean {
    if ((teacher.skills[skill] ?? 0) < 8) return false;
    student.addSkill(skill, (teacher.skills[skill] ?? 0) * 0.12);
    teacher.needs.purpose = Math.min(100, teacher.needs.purpose + 10);
    student.adjustTrust(teacher.id, 5);
    return true;
  }

  /**
   * HARD RULE #4 — alliances form from mutual trust >= +40.
   * Hostile pairs (<= -30) are tracked for reputation spread.
   */
  checkAlliances(agents: Agent[], log: (t: string, sev: WorldEvent['severity']) => void): void {
    const unassigned = agents.filter(a => a.alive && a.allianceId == null);
    for (const a of unassigned) {
      if (a.allianceId != null) continue;
      const partners = unassigned.filter(o =>
        o.id !== a.id && o.allianceId == null &&
        a.trustOf(o.id) >= TRUST_ALLY && o.trustOf(a.id) >= TRUST_ALLY);
      if (partners.length >= 1) {
        const members = [a, ...partners.slice(0, 4)];
        const alliance: Alliance = {
          id: allianceCounter++,
          name: ALLIANCE_NAMES[(allianceCounter - 1) % ALLIANCE_NAMES.length],
          members: members.map(m => m.id),
          foundedDay: 0
        };
        members.forEach(m => m.allianceId = alliance.id);
        this.alliances.set(alliance.id, alliance);
        log(`Alliance formed: "${alliance.name}" (${members.length} members)`, 'notice');
      }
    }
  }

  spreadReputation(agents: Agent[]): void {
    for (const a of agents) {
      if (!a.alive) continue;
      for (const [id, t] of a.trust) {
        if (t <= TRUST_ENEMY) {
          for (const [fid, ft] of a.trust) {
            if (ft >= TRUST_ALLY) {
              const friend = agents.find(x => x.id === fid);
              if (friend) friend.adjustTrust(id, -6);
            }
          }
        }
      }
    }
  }

  /** Reproduction: stable pair, trust >= +50 both ways, food surplus. */
  tryBirth(agents: Agent[], spawn: (x: number, y: number) => Agent, log: (t: string, s: WorldEvent['severity']) => void): void {
    if (agents.filter(a => a.alive).length >= 200) return;
    for (const a of agents) {
      if (!a.alive || a.ageDays < 20 * 48 || a.ageDays > 45 * 48 || a.needs.food < 60) continue;
      for (const [id, t] of a.trust) {
        if (t < 50) continue;
        const b = agents.find(o => o.id === id && o.alive);
        if (!b || b.ageDays < 20 * 48 || b.ageDays > 45 * 48 || b.needs.food < 50) continue;
        if ((b.trust.get(a.id) ?? 0) < 50) continue;
        if ((a.inventory.food ?? 0) + (b.inventory.food ?? 0) < 6) continue;
        const child = spawn((a.x + b.x) / 2, (a.y + b.y) / 2);
        child.ageDays = 0;
        child.trust.set(a.id, 60); child.trust.set(b.id, 60);
        a.trust.set(child.id, 70); b.trust.set(child.id, 70);
        a.inventory.food = Math.max(0, (a.inventory.food ?? 0) - 2);
        b.inventory.food = Math.max(0, (b.inventory.food ?? 0) - 2);
        this.totalBirths++;
        log(`${a.name} and ${b.name} had a child: ${child.name}`, 'info');
        return; // one birth per day-boundary call
      }
    }
  }
}
