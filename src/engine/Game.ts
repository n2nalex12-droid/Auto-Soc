/**
 * Game — orchestrates all systems on a fixed-timestep loop.
 */
import { TimeSystem } from './TimeSystem';
import { PerformanceMonitor } from './PerformanceMonitor';
import { WorldEngine } from '../systems/WorldEngine';
import { BuildingSystem } from '../systems/BuildingSystem';
import { EconomySystem } from '../systems/EconomySystem';
import { SocialSystem } from '../systems/SocialSystem';
import { Agent } from '../agents/Agent';
import { UtilityGOAPBrain, computeContext } from '../agents/UtilityGOAPBrain';
import { LLMBrain, loadConfig, LlmConfig } from '../llm/LLMBrain';
import { RNG } from './Rng';
import { Stats, WorldEvent, Era, ResourceType, Building } from './types';
import { Task } from '../tasks';
import { INITIAL_AGENTS, TRUST_ALLY } from './constants';

export class Game {
  time = new TimeSystem();
  perf = new PerformanceMonitor();
  world: WorldEngine;
  buildings = new BuildingSystem();
  economy = new EconomySystem();
  social = new SocialSystem();
  agents: Agent[] = [];
  private rng: RNG;
  private brain: UtilityGOAPBrain = new UtilityGOAPBrain();
  private llm: LLMBrain | null = null;
  stats: Stats = {
    population: 0, deaths: { starvation: 0, tax: 0, age: 0 },
    buildings: 0, alliances: 0, tradesToday: 0, theftsToday: 0, birthsToday: 0,
    era: 'stone', avgTrust: 0, totalCredits: 0
  };
  private tradesAtDayStart = 0;
  private theftsAtDayStart = 0;
  techScore = 0;

  constructor(seed = 1337) {
    this.rng = new RNG(seed);
    this.world = new WorldEngine(seed);
    for (let i = 0; i < INITIAL_AGENTS; i++) {
      const pos = WorldEngine.randomSpawnPoint(this.rng);
      this.agents.push(new Agent(pos.x, pos.y, this.rng));
    }
    const cfg: LlmConfig = loadConfig();
    if (cfg.mode !== 'off') this.llm = new LLMBrain(cfg, this.brain);
  }

  get era(): Era { return this.stats.era; }

  /** One sim tick: advance one agent's task a notch (staggered). */
  tick(): void {
    const alive = this.agents.filter(a => a.alive);
    if (alive.length === 0) return;
    // one tick = one sub-step for EVERY agent (cheap: sub-steps are O(1) math)
    for (const a of alive) this.stepAgent(a);
  }

  private stepAgent(a: Agent): void {
    const t = this.time.state;
    // needs decay continuously (per tick ≈ 1 sim-second)
    a.decayNeeds(1 / 3600);
    // reflexive consumption: eat/drink from inventory when hungry/thirsty
    if (a.needs.food < 42 && (a.inventory.food ?? 0) >= 1) {
      a.inventory.food = (a.inventory.food ?? 0) - 1;
      a.needs.food = Math.min(100, a.needs.food + 40);
    }
    if (a.needs.water < 50 && (a.inventory.water ?? 0) >= 1) {
      a.inventory.water = (a.inventory.water ?? 0) - 1;
      a.needs.water = Math.min(100, a.needs.water + 45);
    }
    if (!a.currentTask) {
      const ctx = computeContext(a, this.world, t.hour, t.season, this.era, t.tick,
        this.agents, { trades: this.economy.totalTrades });
      const brain = this.llm ?? this.brain;
      a.currentTask = brain.decideTask(a, ctx);
      if (!a.currentTask) {
        a.currentTask = this.brain.decideTask(a, ctx); // guaranteed fallback
      }
      return;
    }
    // advance task
    const task = a.currentTask;
    const step = task.steps[task.stepIndex];
    if (!step) { a.currentTask = null; return; }
    task.ticksLeft--;
    // move toward target if any
    if (step.targetX != null && step.targetY != null) {
      const dx = step.targetX - a.x, dy = step.targetY - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.5) {
        const speed = 0.5; // m per tick (≈37 m/day — crossable valley)
        a.x += dx / d * Math.min(d, speed); a.y += dy / d * Math.min(d, speed);
      }
    }
    if (task.ticksLeft <= 0) {
      this.resolveAction(a, step, task);
      task.stepIndex++;
      if (task.stepIndex >= task.steps.length) {
        if (task.origin === 'job') this.economy.payWage(a, this.agents.find(x => x.id === a.employer) ?? a);
        a.currentTask = null;
      } else {
        task.ticksLeft = task.steps[task.stepIndex].ticks;
      }
    }
  }

  private resolveAction(a: Agent, step: any, task: Task): void {
    const t = this.time.state;
    switch (step.kind) {
      case 'gather-food': case 'gather-wood': case 'gather-stone': case 'gather-fiber': {
        const res: ResourceType = step.resource ?? 'food';
        let found = this.world.findResource(a.x, a.y, res, 40);
        if (found) {
          const gain = 1 + found.richness + a.skills.foraging / 25;  // 1.3..2.7 units per trip
          const got = this.world.harvest(found.x, found.y, gain);
          a.inventory[res] = (a.inventory[res] ?? 0) + (got as number);
          a.addSkill('foraging', 0.4);
          a.needs.purpose = Math.min(100, a.needs.purpose + 2);
          // foragers graze in the field: some intake restores need directly
          if (res === 'food' && a.needs.food < 75) a.needs.food = Math.min(100, a.needs.food + (got as number) * 18);
          if (task.stepIndex >= task.steps.length - 1) a.memory.delete('gather-' + res);
        } else {
          // walk toward the nearest known resource (self-correcting search)
          const f2 = this.world.findResource(a.x, a.y, res, 80);
          if (f2) {
            const dx = f2.x - a.x, dy = f2.y - a.y, d = Math.hypot(dx, dy) || 1;
            a.x += dx / d * Math.min(d, 10);
            a.y += dy / d * Math.min(d, 10);
            // close enough now? harvest immediately
            found = this.world.findResource(a.x, a.y, res, 12);
            if (found) {
              const gain = 1 + found.richness + a.skills.foraging / 25;
              const got = this.world.harvest(found.x, found.y, gain);
              a.inventory[res] = (a.inventory[res] ?? 0) + (got as number);
              a.addSkill('foraging', 0.4);
              if (res === 'food' && a.needs.food < 75) a.needs.food = Math.min(100, a.needs.food + (got as number) * 18);
            } else {
              a.rememberFailure('gather-' + res, t.tick);
            }
          } else {
            a.rememberFailure('gather-' + res, t.tick);
          }
        }
        break;
      }
      case 'drink': {
        const here = this.world.tileAt(a.x, a.y);
        const atWater = here && (here.biome === 'water' || here.biome === 'swamp');
        const w = atWater ? { x: a.x, y: a.y } : this.world.findResource(a.x, a.y, 'water', 50);
        if (w) {
          if (Math.hypot(w.x - a.x, w.y - a.y) < 2) {
            a.needs.water = 100;
            a.inventory.water = Math.min(3, (a.inventory.water ?? 0) + 1);
          } else {
            const dx = w.x - a.x, dy = w.y - a.y, d = Math.hypot(dx, dy) || 1;
            a.x += dx / d * Math.min(d, 6); a.y += dy / d * Math.min(d, 6);
          }
        } else {
          a.rememberFailure('drink', t.tick);
        }
        break;
      }
      case 'rest': {
        a.needs.rest = Math.min(100, a.needs.rest + 50);
        if (a.home) a.needs.shelter = 100;
        a.health = Math.min(100, a.health + 3);
        break;
      }
      case 'travel-to-resource': {
        const res: ResourceType = step.resource ?? 'food';
        const f = this.world.findResource(a.x, a.y, res, 90);
        if (f) {
          const dx = f.x - a.x, dy = f.y - a.y, d = Math.hypot(dx, dy) || 1;
          a.x += dx / d * Math.min(d, 15); a.y += dy / d * Math.min(d, 15);
          a.needs.rest = Math.max(0, a.needs.rest - 6); // travel costs energy
        } else a.rememberFailure('travel-to-resource', t.tick);
        break;
      }
      case 'build-shelter': case 'build-storehouse': case 'build-well': case 'build-farm': case 'build-market': {
        const kind = step.kind.replace('build-', '');
        // shelter: work own home to completion
        if (step.kind === 'build-shelter' && a.home) {
          const b = this.buildings.buildings.get(a.home);
          if (b) {
            const done = this.buildings.work(b, a, t.tick);
            if (done) this.world.log('info', `${a.name} finished the ${b.kind}.`);
          }
          break;
        }
        // find own incomplete building of this kind and continue it
        let own: Building | undefined;
        for (const b of this.buildings.buildings.values()) {
          if (b.owner === a.id && b.kind === (kind as any) && b.progress < 1) { own = b; break; }
        }
        if (own) {
          const done = this.buildings.work(own, a, t.tick);
          if (done) this.world.log('info', `${a.name} finished the ${own.kind}.`);
        } else {
          const b = this.buildings.start(kind as any, a.x, a.y, a, t.tick, this.era);
          if (b) {
            if (step.kind === 'build-shelter') a.home = b.id;
            this.world.log('info', `${a.name} started a ${kind}.`);
          } else {
            a.rememberFailure(step.kind, t.tick);
          }
        }
        break;
      }
      case 'craft-tools': {
        if ((a.inventory.stone ?? 0) >= 2 && (a.inventory.wood ?? 0) >= 2) {
          a.inventory.stone = (a.inventory.stone ?? 0) - 2;
          a.inventory.wood = (a.inventory.wood ?? 0) - 2;
          a.inventory.tools = (a.inventory.tools ?? 0) + 1;
          a.addSkill('crafting', 0.6);
        } else a.rememberFailure('craft-tools', t.tick);
        break;
      }
      case 'trade': {
        // sell the most abundant surplus (keep 1 unit for self)
        const sellable = (['food', 'wood', 'stone', 'fiber'] as const)
          .filter(r => (a.inventory[r] ?? 0) > 0.8)
          .sort((r1, r2) => (a.inventory[r2] ?? 0) - (a.inventory[r1] ?? 0));
        const sellRes: ResourceType | undefined = (step.resource && (a.inventory[step.resource as ResourceType] ?? 0) > 0.8)
          ? (step.resource as ResourceType) : sellable[0];
        let got = 0;
        if (sellRes) got = this.economy.sell(a, sellRes, Math.max(0.5, (a.inventory[sellRes] ?? 0) - 1));
        if (got > 0) {
          this.stats.tradesToday = this.economy.totalTrades - this.tradesAtDayStart;
        } else {
          const offer = sellRes ? this.economy.findOffer(sellRes, sellRes === 'food' ? 'wood' : 'food') : undefined;
          if (offer) {
            const seller = this.agents.find(x => x.id === offer.seller && x.alive);
            if (seller) this.economy.acceptOffer(a, offer, seller);
          } else {
            a.rememberFailure('trade', t.tick);
          }
        }
        break;
      }
      case 'socialize': {
        const near = this.agents.filter(o => o.alive && o.id !== a.id &&
          (o.x - a.x) ** 2 + (o.y - a.y) ** 2 < 225);
        if (near.length > 0) {
          const other = near[(a.id + t.tick) % near.length];
          this.social.chat(a, other, this.rng);
        }
        break;
      }
      case 'explore': {
        const ang = this.rng.next() * Math.PI * 2;
        const stepLen = 10 + this.rng.range(0, 15);
        a.x = Math.max(2, Math.min(198, a.x + Math.cos(ang) * stepLen));
        a.y = Math.max(2, Math.min(198, a.y + Math.sin(ang) * stepLen));
        a.needs.rest = Math.max(0, a.needs.rest - 8);
        break;
      }
      case 'steal': {
        // find nearby completed storehouse owned by non-ally
        const targets = [...this.buildings.buildings.values()]
          .filter(b => b.progress >= 1 && b.owner !== a.id &&
            (b.x - a.x) ** 2 + (b.y - a.y) ** 2 < 400 &&
            Object.values(b.storage).some(v => (v as number) > 0));
        if (targets.length > 0) {
          const b = targets[(a.id + t.tick) % targets.length];
          const owner = this.agents.find(x => x.id === b.owner && x.alive);
          if (owner) {
            const r = this.buildings.attemptTheft(b, a, owner, t.tick, this.rng);
            if (r.caught) {
              this.world.log('warning', `${a.name} was caught stealing from building #${b.id}!`);
              this.stats.theftsToday++;
            } else if (r.qty > 0) {
              this.world.log('notice', `${a.name} stole ${r.qty} ${r.res} undetected.`);
              this.stats.theftsToday++;
            }
            a.addSkill('stealth', 0.8);
          }
        } else a.rememberFailure('steal', t.tick);
        break;
      }
      case 'farm': {
        if ((a.inventory.fiber ?? 0) >= 2) {
          a.inventory.fiber = (a.inventory.fiber ?? 0) - 2;
          a.inventory.food = (a.inventory.food ?? 0) + 3;
          a.addSkill('farming', 0.5);
        } else a.rememberFailure('farm', t.tick);
        break;
      }
      case 'teach': {
        const near = this.agents.filter(o => o.alive && o.id !== a.id &&
          (o.x - a.x) ** 2 + (o.y - a.y) ** 2 < 100);
        if (near.length > 0) {
          const student = near[0];
          const skills = Object.keys(a.skills) as (keyof typeof a.skills)[];
          const best = skills.sort((x, y) => a.skills[y] - a.skills[x])[0];
          this.social.teach(a, student, best);
        }
        break;
      }
      case 'post-job': {
        this.economy.postJob(a, 'gather wood 6', 2, t.tick);
        break;
      }
      case 'take-job': {
        const job = this.economy.jobs.find(j => j.filledBy === null);
        if (job) this.economy.takeJob(a, job.id);
        else a.rememberFailure('take-job', t.tick); // no jobs: stop retrying constantly
        break;
      }
      case 'work-job': {
        a.inventory.wood = (a.inventory.wood ?? 0) + 2;
        a.addSkill('foraging', 0.3);
        break;
      }
      case 'worship': {
        a.needs.purpose = Math.min(100, a.needs.purpose + 20);
        break;
      }
      case 'seek-alliance': {
        const candidates = this.agents.filter(o => o.alive && o.id !== a.id && a.trustOf(o.id) >= TRUST_ALLY - 15);
        for (const c of candidates) a.adjustTrust(c.id, 3);
        break;
      }
      case 'travel-to-building': {
        if (a.home) {
          const b = this.buildings.buildings.get(a.home);
          if (b) { step.targetX = b.x; step.targetY = b.y; }
        }
        break;
      }
    }
  }

  /** Day boundary: taxes, trust decay, alliances, births, era. */
  onNewDay(): void {
    const t = this.time.state;
    // village market day: sell surplus, keeping a construction buffer
    for (const a of this.agents) {
      if (!a.alive) continue;
      const desperate = a.credits < 2; // tax emergency: liquidate
      for (const res of ['food', 'wood', 'stone', 'fiber'] as const) {
        const have = a.inventory[res] ?? 0;
        const keep = desperate ? 1 : a.credits > 15 ? (res === 'wood' ? 18 : res === 'stone' ? 10 : 4) : (res === 'wood' ? 6 : res === 'stone' ? 4 : 2);
        if (have > keep) this.economy.sell(a, res, have - keep);
      }
    }
    this.economy.collectTax(this.agents, (a) => {
      this.stats.deaths.tax++;
      this.world.log('critical', `${a.name} could not pay the survival tax and died.`);
    });
    for (const a of this.agents) {
      if (!a.alive) continue;
      const r = a.dailySurvival();
      if (r === 'dead') {
        this.stats.deaths[a.deathCause === 'old-age' ? 'age' : 'starvation']++;
        this.world.log('warning', `${a.name} died of ${a.deathCause}.`);
      }
      a.ageDay();
      a.decayNeeds(24);
    }
    this.agents = this.agents.filter(a => a.alive || this.agents.indexOf(a) < 0);
    this.social.decayTrust(this.agents);
    this.social.checkAlliances(this.agents, (text, sev) => this.world.log(sev, text));
    this.social.spreadReputation(this.agents);
    this.social.tryBirth(this.agents, (x, y) => {
      const child = new Agent(x, y, this.rng, { honesty: this.rng.range(0.4, 1) });
      this.agents.push(child);
      return child;
    }, (text, sev) => this.world.log(sev, text));
    this.world.regrow(t.season);
    this.economy.prune(t.tick);
    this.tradesAtDayStart = this.economy.totalTrades;
    this.theftsAtDayStart = this.stats.theftsToday;
    this.stats.tradesToday = 0;
    this.stats.theftsToday = 0;
    // era
    this.techScore = this.buildings.buildings.size * 8 +
      this.agents.reduce((s, a) => s + Object.values(a.skills).reduce((x, v) => x + v, 0), 0) * 0.5;
    this.stats.era = WorldEngine.eraFor(this.agents.filter(a => a.alive).length, this.techScore);
    this.updateStats();
  }

  updateStats(): void {
    const alive = this.agents.filter(a => a.alive);
    this.stats.population = alive.length;
    this.stats.buildings = this.buildings.buildings.size;
    this.stats.alliances = this.social.alliances.size;
    this.stats.totalCredits = alive.reduce((s, a) => s + a.credits, 0);
    let trustSum = 0, trustCount = 0;
    for (const a of alive) for (const v of a.trust.values()) { trustSum += v; trustCount++; }
    this.stats.avgTrust = trustCount ? trustSum / trustCount : 0;
  }

  get events(): WorldEvent[] { return this.world.events; }
}
