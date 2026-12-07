/**
 * Simulation: the zero-player society itself. Owns the clock, the world,
 * the agents and every system effect (physiology, decisions, construction,
 * economy, theft, farms, caravan, births, deaths). The renderer only READS
 * this object — the observer never issues commands (hard rule #1).
 *
 * Loop model: main.ts pumps real time in; the clock converts it to fixed
 * sim ticks; each tick staggers agent work so 240 agents stay 60 FPS-safe.
 */
import { Clock, DAY_TICKS } from '../core/clock';
import { Rand, clamp, hash01 } from '../core/utils';
import type {
  AgentObservation, Building, BuildingTypeId, GroundStash, ItemId,
  Personality, ResourceSpot, Severity, SimEvent, SimStats,
  StrategicContext, Vec2
} from '../core/types';
import { WorldEngine, randomSpawnPoint, WORLD_HALF } from '../world/WorldEngine';
import { BuildingSystem, BUILDING_DEFS } from '../buildings/BuildingSystem';
import { Agent, type AgentActivity } from '../agents/Agent';
import { UtilityGOAPBrain } from '../agents/UtilityGOAPBrain';

const INITIAL_POP = 24;
const MAX_POP = 240;

/** Civic types the village shares instead of everyone building copies. */
const SHARED_TYPES = new Set<string>([
  'campfire', 'market_stall', 'workbench', 'job_board', 'law_board',
  'bank', 'vault', 'watchtower', 'alarm_bell', 'plaza', 'torch'
]);

/** Bootstrapping order: society-critical shared buildings jump the queue. */
const CRITICAL_SHARED: BuildingTypeId[] = ['campfire', 'market_stall', 'workbench', 'job_board'];

/** Metres walked per sim second. */
const WALK_SPEED = 1.5;
/** Metres walked per sim second while fleeing. */
const FLEE_SPEED = 2.4;
/** Physiological rates per sim second. */
const HUNGER_RATE = 100 / (DAY_TICKS * 1.6);   // starve after ~1.6 days unfed
const THIRST_RATE = 100 / (DAY_TICKS * 0.9);   // parched after ~0.9 days
const ENERGY_DRAIN = 100 / (DAY_TICKS * 1.1); // awake round the clock -> collapse

/** Price list for the barter economy. */
const PRICES: Partial<Record<ItemId, number>> = {
  food: 1.2, water: 0.4, wood: 1.2, stone: 1.2, fiber: 0.8,
  clay: 0.8, ore: 1.6, tool: 3.2, plank: 1.8, brick: 1.8,
  grain: 0.9, bread: 2.2, cloth: 2.6
};

const NAMES_A = ['Ka', 'Ro', 'Mi', 'Ta', 'Ve', 'Lu', 'No', 'Sa', 'Ba', 'De', 'Jo', 'Ky', 'Fa', 'Gu', 'Zo', 'Ha'];
const NAMES_B = ['ren', 'lin', 'dor', 'ya', 'mir', 'tek', 'sha', 'na', 'vok', 'li', 'ra', 'den', 'su', 'mo', 'ka'];

interface Caravan {
  active: boolean;
  x: number;
  y: number;
  /** tick when the caravan packs up and leaves. */
  untilTick: number;
  /** next tick a caravan may spawn. */
  nextTick: number;
}

export class Simulation {
  clock = new Clock();
  world: WorldEngine;
  buildings = new BuildingSystem();
  agents: Agent[] = [];
  stashes: GroundStash[] = [];
  events: SimEvent[] = [];
  rng: Rand;
  seed: number;

  stats: SimStats = {
    day: 0, population: 0, births: 0, deaths: 0, buildings: 0, teams: 0,
    tradesToday: 0, theftsToday: 0, avgEnergy: 100, avgHunger: 0,
    totalCredits: 0, era: 'stone', llm: 'off'
  };

  /** Read-only context facade for the renderer (caravan etc.). */
  readonly ctx = {
    caravanPoint: (): { x: number; y: number } | null => {
      const c = this.caravan;
      return c.active ? { x: c.x, y: c.y } : null;
    }
  };

  private caravan: Caravan = { active: false, x: 0, y: 0, untilTick: 0, nextTick: DAY_TICKS * 2 };
  private nextAgentId = 1;
  private nextStashId = 1;
  private nextTeamId = 1;
  private deathTally = 0;
  private birthTally = 0;
  private trust: Map<number, Map<number, number>> = new Map();
  private taxDebt = new Map<number, number>();
  private lastDay = 0;

  constructor(seed = 1337) {
    this.seed = seed;
    this.rng = new Rand(seed);
    this.world = new WorldEngine(seed);

    // founding population around the centre
    for (let i = 0; i < INITIAL_POP; i++) {
      const pos = randomSpawnPoint(this.world, this.rng);
      this.spawnAgent(pos, this.clock.tick);
    }
    this.log('info', `The valley receives ${INITIAL_POP} wanderers (seed ${seed}).`);
    this.updateStats();
  }

  // ---------------------------------------------------------------------------
  // public pump
  // ---------------------------------------------------------------------------

  /** Advance by real seconds; runs all fired sim ticks + day boundaries. */
  advance(realDt: number): void {
    const fired = this.clock.advance(realDt);
    for (let i = 0; i < fired; i++) this.tick();
    if (this.clock.day !== this.lastDay) {
      this.lastDay = this.clock.day;
      this.onNewDay();
    }
  }

  /** One sim tick (one simulated second). */
  tick(): void {
    const t = this.clock.tick;

    // caravan lifecycle
    this.updateCaravan(t);

    // every agent every tick (1 activity tick = 1 sim second)
    for (const a of this.agents) {
      if (!a.alive) continue;
      this.stepAgent(a, t);
    }
  }

  // ---------------------------------------------------------------------------
  // agent stepping
  // ---------------------------------------------------------------------------

  private stepAgent(a: Agent, t: number): void {
    // physiology
    a.hunger = Math.min(100, a.hunger + HUNGER_RATE);
    a.thirst = Math.min(100, a.thirst + THIRST_RATE);
    const sleeping = a.activity?.kind === 'sleep';
    a.energy = Math.max(0, a.energy - (sleeping ? 0 : ENERGY_DRAIN));

    // lethal physiology
    if (a.hunger >= 100 && this.rng.chance(0.002)) return this.kill(a, 'starved', t);
    if (a.thirst >= 100 && this.rng.chance(0.004)) return this.kill(a, 'dehydrated', t);
    if (a.energy <= 0 && this.rng.chance(0.0004)) return this.kill(a, 'collapsed', t);
    if (a.ageDays(t) > a.lifespanDays && this.rng.chance(0.004)) return this.kill(a, 'old-age', t);

    // activity pipeline
    if (!a.activity || a.activity.ticks <= 0) {
      if (t - a.lastDecisionTick < 3 && !a.forceDecide) return;
      a.lastDecisionTick = t;
      a.forceDecide = false;
      const cmd = a.brain.decideImmediateAction(this.observe(a));
      this.startActivity(a, cmd, t);
      return;
    }
    this.progressActivity(a, t);
  }

  /** Convert a brain command into a multi-tick activity. */
  private startActivity(a: Agent, cmd: import('../core/types').ActionCommand, t: number): void {
    const act: AgentActivity = {
      kind: 'idle', ticks: 2, total: 2, pending: cmd
    };
    const setTarget = (x: number, y: number, reqDist = 1.0, kind = 'approach'): void => {
      act.kind = kind;
      act.x = x; act.y = y; act.reqDist = reqDist;
      const d = Math.hypot(x - a.pos.x, y - a.pos.y);
      act.ticks = act.total = Math.max(2, Math.ceil(d / WALK_SPEED) + 4);
    };

    switch (cmd.kind) {
      case 'move': {
        const x = clamp(cmd.x ?? a.pos.x, -WORLD_HALF + 2, WORLD_HALF - 2);
        const y = clamp(cmd.y ?? a.pos.y, -WORLD_HALF + 2, WORLD_HALF - 2);
        setTarget(x, y, 1.5);
        break;
      }
      case 'gather': {
        const spot = this.world.spots.find(s => s.id === cmd.spotId) ?? this.nearestSpot(a);
        if (spot) setTarget(spot.x, spot.y, 1.6, 'gather');
        else act.kind = 'idle';
        break;
      }
      case 'construct': {
        const b = this.buildings.buildings.get(cmd.buildingId ?? -1);
        if (b) setTarget(b.x, b.y, BUILDING_DEFS[b.type].radius + 0.6, 'construct');
        break;
      }
      case 'craft': {
        const bench = this.buildings.findBuilt('workbench', a.pos.x, a.pos.y, 999);
        act.kind = 'craft';
        act.recipe = cmd.recipe;
        act.ticks = act.total = bench ? 25 : 45;
        if (bench) setTarget(bench.x, bench.y, 1.4, 'craft');
        break;
      }
      case 'eat': {
        act.kind = 'eat'; act.ticks = act.total = 4; act.amount = cmd.amount ?? 1;
        break;
      }
      case 'drink': {
        const w = this.world.waterNear(a.pos.x, a.pos.y, 60);
        if (w) setTarget(w.x, w.y, 1.2, 'drink');
        else act.kind = 'idle';
        break;
      }
      case 'sleep': {
        const bed = this.buildings.buildings.get(cmd.bedId ?? -1);
        if (bed && bed.built) setTarget(bed.x, bed.y, 0.8, 'sleep');
        else {
          const fire = this.buildings.findBuilt('campfire', a.pos.x, a.pos.y, 40);
          if (fire) setTarget(fire.x, fire.y, 2.5, 'sleep');
          else { act.kind = 'sleep'; act.x = a.pos.x; act.y = a.pos.y; }
        }
        act.sleepRate = cmd.sleepRate ?? 1;
        // sleep long enough to actually recharge: 6 ticks per missing point
        act.ticks = act.total = Math.max(50, Math.min(DAY_TICKS / 2, Math.round((100 - a.energy) * 6)));
        break;
      }
      case 'socialize': {
        const other = this.agents.find(o => o.id === cmd.targetId && o.alive);
        if (other) setTarget(other.pos.x, other.pos.y, 1.6, 'socialize');
        break;
      }
      case 'trade': {
        const market = this.buildings.findBuilt('market_stall', a.pos.x, a.pos.y, 999) ?? this.caravanSpot();
        if (market) setTarget(market.x, market.y, 1.6, 'trade');
        act.item = cmd.item; act.qty = cmd.qty ?? 1; act.offerId = cmd.offerId;
        break;
      }
      case 'steal': {
        const target = this.buildings.buildings.get(cmd.buildingId ?? -1);
        if (target) setTarget(target.x, target.y, 1.4, 'steal');
        break;
      }
      case 'teach': {
        const other = this.agents.find(o => o.id === cmd.targetId && o.alive);
        if (other) setTarget(other.pos.x, other.pos.y, 1.6, 'teach');
        break;
      }
      case 'farm': {
        const farm = this.buildings.buildings.get(cmd.buildingId ?? -1);
        if (farm) setTarget(farm.x, farm.y, 1.8, 'farm');
        break;
      }
      case 'job': {
        const board = this.buildings.findBuilt('job_board', a.pos.x, a.pos.y, 999);
        if (board) setTarget(board.x, board.y, 1.4, 'job');
        else act.kind = 'idle';
        break;
      }
      case 'deposit': case 'withdraw': {
        const bank = this.buildings.findBuilt(cmd.kind === 'deposit' ? 'bank' : 'vault', a.pos.x, a.pos.y, 999)
          ?? this.buildings.findBuilt('bank', a.pos.x, a.pos.y, 999);
        if (bank) setTarget(bank.x, bank.y, 1.6, cmd.kind);
        act.amount = cmd.amount ?? 1;
        break;
      }
      case 'flee': {
        act.kind = 'flee';
        const f = cmd.fleeFrom;
        if (f) {
          const dx = a.pos.x - f.x, dy = a.pos.y - f.y;
          const d = Math.hypot(dx, dy) || 1;
          act.x = clamp(a.pos.x + (dx / d) * 18, -WORLD_HALF + 2, WORLD_HALF - 2);
          act.y = clamp(a.pos.y + (dy / d) * 18, -WORLD_HALF + 2, WORLD_HALF - 2);
          act.ticks = act.total = Math.ceil(18 / FLEE_SPEED) + 2;
        } else act.ticks = act.total = 4;
        break;
      }
      case 'alert': {
        const bell = this.buildings.findBuilt('alarm_bell', a.pos.x, a.pos.y, 999)
          ?? this.buildings.findBuilt('watchtower', a.pos.x, a.pos.y, 999);
        if (bell) setTarget(bell.x, bell.y, 1.5, 'alert');
        else act.kind = 'idle';
        break;
      }
      case 'idle':
      default:
        act.kind = 'idle';
        break;
    }

    a.activity = act;
    a.moveTarget = act.x !== undefined && act.y !== undefined ? { x: act.x, y: act.y } : null;
    void t;
  }

  /** Walk + resolve one activity tick. */
  private progressActivity(a: Agent, t: number): void {
    const act = a.activity!;
    act.ticks--;

    // movement toward the activity target
    if (act.x !== undefined && act.y !== undefined && act.kind !== 'sleep') {
      const speed = act.kind === 'flee' ? FLEE_SPEED : WALK_SPEED;
      const dx = act.x - a.pos.x, dy = act.y - a.pos.y;
      const d = Math.hypot(dx, dy);
      const arrived = d <= (act.reqDist ?? 1.0);
      if (!arrived && d > 0.01) {
        a.pos.x += (dx / d) * Math.min(d, speed);
        a.pos.y += (dy / d) * Math.min(d, speed);
        a.stuck = d > 0.2 && d < 0.3 ? a.stuck + 1 : 0;
        if (a.stuck > 40) { a.activity = null; a.stuck = 0; return; }
      } else if (arrived) {
        // at the site: do the actual work now (effect fires once)
        this.resolveAtSite(a, act, t);
        return;
      }
    }

    // sleeping happens in place over ticks
    if (act.kind === 'sleep') {
      a.energy = Math.min(100, a.energy + 0.17 * (act.sleepRate ?? 1));
      if (act.ticks <= 0) a.activity = null;
      return;
    }

    if (act.ticks <= 0) {
      if (act.x !== undefined && act.y !== undefined) {
        // walking activity that never arrived (timed out): drop it
        a.activity = null;
      } else {
        // in-place activity (eat / craft / idle): fire the effect once
        this.resolveAtSite(a, act, t);
      }
    }
  }

  /** The action effect once the agent stands at its target. */
  private resolveAtSite(a: Agent, act: AgentActivity, t: number): void {
    a.activity = null; // one-shot
    switch (act.kind) {
      case 'gather': {
        const spot = this.world.spots.find(s => Math.hypot(s.x - a.pos.x, s.y - a.pos.y) < 2.2 && s.amount > 0)
          ?? this.nearestSpot(a);
        if (spot) {
          const want = 2 + Math.round(a.skills.gathering / 20);
          const got = this.world.harvest(spot, want);
          const item = this.itemOfSpot(spot);
          a.addItem(item, Math.max(1, Math.round(got * spot.richness)));
          a.skillUp('gathering', 0.5);
          a.actStats.gather += 2;
          a.remember('gather', `gathered ${item}`, t, spot.id);
        }
        break;
      }
      case 'construct': {
        const b = this.buildings.buildings.get(this.buildingAt(a) ?? -1);
        if (b && !b.built && !b.ruined) {
          // one arrival = one focused work session (~10 builder-seconds)
          const power = (1 + a.skills.building / 30) * 10;
          const done = this.buildings.work(b, power, t);
          a.skillUp('building', 0.6);
          a.actStats.build += 2;
          if (done) {
            this.log('info', `${a.name} finished the ${BUILDING_DEFS[b.type].label}.`);
            a.remember('built', `built ${b.type}`, t, b.id);
            if (b.type === 'bed') a.memory.push({ tick: t, day: 0, kind: 'bed', text: 'own bed' });
          }
        }
        break;
      }
      case 'craft': {
        const r = act.recipe;
        if (r === 'tool' && a.takeItem('stone', 1) + a.takeItem('wood', 1) > 0) {
          a.addItem('tool', 1);
          a.skillUp('crafting', 0.8);
          a.actStats.craft += 2;
        } else if (r === 'plank' && a.takeItem('wood', 2) >= 2) {
          a.addItem('plank', 1);
          a.skillUp('crafting', 0.5);
          a.actStats.craft += 1;
        } else if (r === 'bread' && a.takeItem('grain', 2) >= 2) {
          a.addItem('bread', 1);
          a.skillUp('crafting', 0.4);
        } else if (r === 'brick' && a.takeItem('clay', 2) >= 2) {
          a.addItem('brick', 1);
          a.skillUp('crafting', 0.5);
        }
        break;
      }
      case 'eat': {
        const got = a.takeItem('food', act.amount ?? 1);
        if (got > 0) {
          a.hunger = Math.max(0, a.hunger - 45 * got);
          a.energy = Math.min(100, a.energy + 8);
          a.remember('ate', 'ate a meal', t);
        }
        break;
      }
      case 'drink': {
        if (this.world.isNearWater(a.pos.x, a.pos.y, 1.5)) {
          a.thirst = 0;
          a.addItem('water', 1);
          a.remember('drank', 'drank from the river', t);
        }
        break;
      }
      case 'socialize': {
        const other = this.nearestAgent(a);
        if (other) {
          this.socialize(a, other, t);
        }
        break;
      }
      case 'trade': {
        this.trade(a, act, t);
        break;
      }
      case 'steal': {
        this.steal(a, t);
        break;
      }
      case 'teach': {
        const other = this.nearestAgent(a);
        if (other) {
          const skill = (Object.entries(a.skills) as Array<[string, number]>).sort((x, y) => y[1] - x[1])[0]![0];
          other.skillUp(skill as keyof typeof other.skills, 1.2);
          a.skillUp('trading', 0.1);
          a.remember('taught', `taught ${other.name} ${skill}`, t, other.id);
        }
        break;
      }
      case 'farm': {
        const farm = this.buildings.buildings.get(this.buildingAt(a) ?? -1);
        if (farm && farm.type === 'farm' && farm.built) {
          if (farm.meta.ripe) {
            farm.meta.ripe = false;
            farm.meta.plantedTick = undefined;
            a.addItem('food', 6);
            a.actStats.farm += 3;
            a.remember('harvest', 'harvested the farm', t, farm.id);
            this.log('notice', `${a.name} harvested a plot of grain.`);
          } else if (farm.meta.plantedTick === undefined) {
            if (a.takeItem('fiber', 2) >= 2 || a.takeItem('grain', 2) >= 2) {
              farm.meta.plantedTick = t;
              a.actStats.farm += 2;
              a.remember('planted', 'sowed the farm', t, farm.id);
            }
          }
        }
        break;
      }
      case 'job': {
        const job = this.buildings.jobs.find(j => j.filledBy === null);
        if (job) {
          this.buildings.takeJob(job.id, a.id);
          a.actStats.trade += 1;
          // the day's labour delivers goods + wage
          const goods: ItemId = job.text.includes('stone') ? 'stone'
            : job.text.includes('fiber') ? 'fiber' : 'wood';
          a.addItem(goods, 2);
          a.credits += job.wage;
          const poster = this.agents.find(p => p.id === job.posterId && p.alive);
          if (poster) poster.credits = Math.max(0, poster.credits - job.wage);
          a.remember('job', `worked: ${job.text}`, t);
        }
        break;
      }
      case 'deposit': {
        const bank = this.buildings.buildings.get(this.buildingAt(a) ?? -1);
        if (bank && (bank.type === 'bank' || bank.type === 'vault') && bank.built) {
          const amt = Math.min(act.amount ?? 1, Math.floor(a.credits));
          if (amt > 0) {
            a.credits -= amt;
            this.buildings.deposit(bank, 'food', 0); // touch (storage by items, credits tracked below)
            (bank.storage as Record<string, number>)['credits'] = ((bank.storage as Record<string, number>)['credits'] ?? 0) + amt;
            a.actStats.bank += 2;
          }
        }
        break;
      }
      case 'withdraw': {
        const bank = this.buildings.buildings.get(this.buildingAt(a) ?? -1);
        if (bank && bank.built && bank.owner === a.id) {
          const store = bank.storage as Record<string, number>;
          const amt = Math.min(act.amount ?? 1, store['credits'] ?? 0);
          if (amt > 0) {
            store['credits'] -= amt;
            if (store['credits'] <= 0) delete store['credits'];
            a.credits += amt;
          }
        }
        break;
      }
      case 'alert': {
        const bell = this.buildings.buildings.get(this.buildingAt(a) ?? -1);
        if (bell && bell.built) {
          a.alertUntil = t + 600;
          this.log('warning', `${a.name} rings the alarm bell!`);
          for (const g of this.agents) {
            if (!g.alive || g.roleLabel !== 'guard') continue;
            if (Math.hypot(g.pos.x - a.pos.x, g.pos.y - a.pos.y) < 60) {
              g.forceDecide = true;
            }
          }
        }
        break;
      }
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // social + economy actions
  // ---------------------------------------------------------------------------

  private socialize(a: Agent, other: Agent, t: number): void {
    a.actStats.guard += a.roleLabel === 'guard' ? 1 : 0;
    const gain = 1 + a.personality.sociability + other.personality.sociability;
    this.trustBetween(a.id, other.id, gain);
    a.lastSocialTick = t;
    a.remember('met', `chatted with ${other.name}`, t, other.id);
    a.actStats.bank += 0; // no-op keeps shape

    // team formation
    if (a.teamId === null && other.teamId === null && a.directive.seekTeam && other.directive.seekTeam) {
      const affinity = this.trustOf(a.id, other.id);
      if (affinity > 8 && this.rng.chance(0.25)) {
        const team = this.nextTeamId++;
        a.teamId = team;
        other.teamId = team;
        this.log('notice', `${a.name} and ${other.name} form a work team.`);
      }
    } else if (a.teamId === null && other.teamId !== null && this.trustOf(a.id, other.id) > 12) {
      a.teamId = other.teamId;
    }

    // teaching flows through chat too
    if (a.personality.ambition > 0.5) {
      const skill = (Object.entries(a.skills) as Array<[string, number]>).sort((x, y) => y[1] - x[1])[0]![0];
      other.skillUp(skill as keyof typeof other.skills, 0.4);
    }
  }

  private trade(a: Agent, act: AgentActivity, t: number): void {
    const item: ItemId = act.item && (a.inventory[act.item] ?? 0) > 0 ? act.item
      : (['food', 'wood', 'stone', 'fiber'] as const).find(i => (a.inventory[i] ?? 0) > 1) ?? 'food';
    const qty = Math.max(1, act.qty ?? 1);
    const have = a.inventory[item] ?? 0;
    if (have > qty) {
      const caravanBonus = this.caravan.active ? 1.4 : 1; // visiting merchant pays better
      const price = (PRICES[item] ?? 0.5) * (1 + a.directive.tradeMargin * 0.3) * caravanBonus;
      const earn = price * qty;
      a.takeItem(item, qty);
      a.credits += earn;
      a.skillUp('trading', 0.5);
      a.actStats.trade += 2;
      a.remember('sold', `sold ${qty} ${item}`, t);
      this.stats.tradesToday++;
    } else if (a.credits >= 2 && (a.inventory.food ?? 0) < 2) {
      // buy food at the market
      const cost = 0.9;
      if (a.credits >= cost) {
        a.credits -= cost;
        a.addItem('food', 1);
        a.actStats.trade += 1;
        a.remember('bought', 'bought food', t);
        this.stats.tradesToday++;
      }
    }
  }

  private steal(a: Agent, t: number): void {
    const b = this.buildings.buildings.get(this.buildingAt(a) ?? -1);
    if (!b || !b.built || b.ruined) return;
    if (b.type !== 'chest' && b.type !== 'vault' && b.type !== 'market_stall') return;
    const owner = this.agents.find(o => o.id === b.owner && o.alive);
    const stealth = a.skills.stealth / 100;
    const vigilance = owner ? owner.skills.vigilance / 100 : 0.2;
    a.actStats.steal += 1;
    if (stealth > vigilance * (0.8 + this.rng.next() * 0.6)) {
      const keys = Object.keys(b.storage) as ItemId[];
      const loot = keys.length > 0 ? keys[Math.floor(this.rng.next() * keys.length)]! : null;
      if (loot && (b.storage[loot] ?? 0) > 0) {
        const qty = Math.min(2, b.storage[loot]!);
        this.buildings.withdraw(b, loot, qty);
        a.addItem(loot, qty);
        a.skillUp('stealth', 1.2);
        a.remember('stole', `stole ${qty} ${loot}`, t, b.id);
        this.stats.theftsToday++;
        this.log('warning', `Something went missing from a ${BUILDING_DEFS[b.type].label}...`);
      }
    } else if (owner) {
      // caught! witnesses panic, guards alerted
      a.remember('caught', 'caught stealing!', t, b.id);
      this.log('critical', `${a.name} was caught stealing from the ${BUILDING_DEFS[b.type].label}!`);
      this.trustBetween(a.id, owner.id, -25);
      owner.forceDecide = true;
      owner.remember('danger', `saw ${a.name} steal`, t, a.id);
      for (const w of this.agents) {
        if (!w.alive || w.id === a.id || w.id === owner.id) continue;
        if (Math.hypot(w.pos.x - a.pos.x, w.pos.y - a.pos.y) < 18) {
          w.remember('danger', `saw the theft`, t, a.id);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // observation (read-only brain input)
  // ---------------------------------------------------------------------------

  private observe(a: Agent): AgentObservation {
    const t = this.clock.tick;
    const nearby: AgentObservation['nearbyAgents'] = [];
    const threats: AgentObservation['threats'] = [];
    for (const o of this.agents) {
      if (o.id === a.id || !o.alive) continue;
      const d = Math.hypot(o.pos.x - a.pos.x, o.pos.y - a.pos.y);
      if (d > 22) continue;
      const trusted = this.trustOf(a.id, o.id) > 5;
      nearby.push({ id: o.id, name: o.name, role: o.roleLabel, teamId: o.teamId, trusted });
      // vigilance spots known thieves
      const seenThief = o.memory.some(m => m.kind === 'stole' || m.kind === 'caught');
      if (seenThief && a.skills.vigilance > 30) threats.push({ id: o.id, x: o.pos.x, y: o.pos.y });
    }
    const homeBed = a.memory.find(m => m.kind === 'bed');
    let homeBedId: number | null = null;
    if (homeBed?.subjectId !== undefined) homeBedId = homeBed.subjectId;
    // find own bed building
    const bed = this.buildings.findBuilt('bed', a.pos.x, a.pos.y, 999, a.id) ?? this.buildings.findBuilt('bed', a.pos.x, a.pos.y, 40);
    if (bed) homeBedId = bed.id;

    const market = this.buildings.findBuilt('market_stall', a.pos.x, a.pos.y, 999);
    const board = this.buildings.findBuilt('job_board', a.pos.x, a.pos.y, 999);

    // nearest own unfinished site — drives construction commitment
    let ownUnfinished: { id: number; type: BuildingTypeId; x: number; y: number } | null = null;
    let ownD = Infinity;
    for (const b of this.buildings.buildings.values()) {
      if (!b.built && !b.ruined && b.owner === a.id) {
        const d = Math.hypot(b.x - a.pos.x, b.y - a.pos.y);
        if (d < ownD) { ownD = d; ownUnfinished = { id: b.id, type: b.type, x: b.x, y: b.y }; }
      }
    }

    return {
      selfId: a.id,
      ownUnfinished,
      marketPos: market ? { x: market.x, y: market.y } : null,
      jobBoardPos: board && this.buildings.jobs.some(j => j.filledBy === null) ? { x: board.x, y: board.y } : null,
      tick: t,
      hour: this.clock.hour(),
      daylight: this.clock.daylight(),
      season: this.clock.season(),
      pos: { x: a.pos.x, y: a.pos.y },
      energy: a.energy,
      hunger: a.hunger,
      thirst: a.thirst,
      credits: a.credits,
      inventory: { ...a.inventory },
      skills: { ...a.skills },
      personality: a.personality,
      directive: a.directive,
      roleLabel: a.roleLabel,
      teamId: a.teamId,
      homeBedId,
      nearbyAgents: nearby.slice(0, 8),
      nearbySpots: this.world.spotsNear(a.pos.x, a.pos.y, 26).slice(0, 10)
        .map(s => ({ id: s.id, kind: s.kind, x: s.x, y: s.y, amount: s.amount, max: s.max })),
      nearbyBuildings: this.buildingsNear(a).slice(0, 10),
      threats: threats.slice(0, 3),
      events: a.memory.slice(-4).map(m => m.text)
    };
  }

  private buildingsNear(a: Agent): Array<{ id: number; type: BuildingTypeId; built: boolean; ruined: boolean; x: number; y: number; owner: number; progress: number }> {
    const out: Array<{ id: number; type: BuildingTypeId; built: boolean; ruined: boolean; x: number; y: number; owner: number; progress: number }> = [];
    for (const b of this.buildings.buildings.values()) {
      if (Math.hypot(b.x - a.pos.x, b.y - a.pos.y) < 30) {
        out.push({ id: b.id, type: b.type, built: b.built, ruined: b.ruined, x: b.x, y: b.y, owner: b.owner, progress: b.progress });
      }
    }
    return out;
  }

  /** Strategic snapshot for the LLM / heuristic brain. */
  strategicContext(a: Agent): StrategicContext {
    const t = this.clock.tick;
    const alive = this.agents.filter(x => x.alive);
    const worldSummary = `Day ${this.clock.day}, ${this.clock.season()}, ${alive.length} alive, ${this.buildings.buildings.size} buildings, era ${this.stats.era}.`;
    const near = this.nearestAgent(a);
    const nearbySummary = near ? `nearest neighbour ${near.name} (${near.roleLabel})` : 'alone in the wilds';
    const lifeEvents = a.memory.slice(-6).map(m => `${m.kind}: ${m.text}`);
    void t;
    return { worldSummary, nearbySummary, lifeEvents };
  }

  // ---------------------------------------------------------------------------
  // day boundary
  // ---------------------------------------------------------------------------

  onNewDay(): void {
    const t = this.clock.tick;
    this.stats.tradesToday = 0;
    this.stats.theftsToday = 0;

    // ---- survival tax (hard rule #2; first week free, then debt grace) ----
    if (this.clock.day >= 8) {
      for (const a of this.agents) {
        if (!a.alive) continue;
        if (a.credits >= 1) {
          a.credits -= 1;
          this.taxDebt.delete(a.id);
        } else {
          const debt = (this.taxDebt.get(a.id) ?? 0) + 1;
          this.taxDebt.set(a.id, debt);
          if (debt >= 2) {
            this.kill(a, 'could not pay the survival tax', t);
          } else {
            this.log('warning', `${a.name} cannot pay the survival tax — one day of grace left.`);
          }
        }
      }
    }

    // ---- physiology, roles, memory ----
    for (const a of this.agents) {
      if (!a.alive) continue;
      a.dailyRoleDecay();
      a.remember('day', `day ${this.clock.day} began`, t);
    }

    // ---- strategic replan (staggered over the morning) ----
    for (const a of this.agents) {
      if (!a.alive) continue;
      const ctx = this.strategicContext(a);
      void a.brain.decideStrategicPlan(ctx).then(d => {
        if (a.alive) a.directive = d;
      }).catch(() => { /* keep heuristic directive */ });
    }

    // ---- builders post jobs on the board ----
    const board = this.buildings.findBuilt('job_board', 0, 0, 999);
    if (board && this.buildings.jobs.filter(j => j.filledBy === null).length === 0) {
      this.buildings.postJob(board.owner, 'gather wood 6', 2, t);
      this.buildings.postJob(board.owner, 'haul stone 4', 2, t);
    }

    // ---- founders build new blueprints each morning ----
    for (const a of this.agents) {
      if (!a.alive) continue;
      const bp = a.directive.blueprints;
      if (bp.length === 0) continue;
      // First blueprint actually needed. Critical shared infrastructure
      // (campfire -> market -> bench -> job board) jumps the queue while the
      // village has NONE of it anywhere; personal items follow after.
      const critical = CRITICAL_SHARED.find(tt => bp.includes(tt)
        && !this.buildings.findBuilt(tt, a.pos.x, a.pos.y, 999)
        && !this.buildings.findAnyIncomplete(tt, a.pos.x, a.pos.y, 60));
      let myType: BuildingTypeId | undefined = critical ?? undefined;
      if (!myType) {
        myType = bp.find(tt => {
          if (SHARED_TYPES.has(tt)) {
            return !this.buildings.findBuilt(tt, a.pos.x, a.pos.y, 60)
              && !this.buildings.findAnyIncomplete(tt, a.pos.x, a.pos.y, 60);
          }
          return !this.buildings.findBuilt(tt, a.pos.x, a.pos.y, 999, a.id);
        });
      }
      if (!myType) continue; // nothing needed right now
      // continue own unfinished of this type first
      const unfinished = this.buildings.findOwnIncomplete(myType, a.id);
      if (unfinished) continue;
      // material gate: require half the cost in inventory, else gather first
      const def = BUILDING_DEFS[myType];
      const afford = Object.entries(def.cost).every(([item, qty]) => (a.inventory[item as ItemId] ?? 0) >= Math.ceil((qty ?? 0) / 2));
      if (afford) {
        const spawn = randomSpawnPoint(this.world, this.rng);
        const x = clamp(a.pos.x + (spawn.x - a.pos.x) * 0.1 + this.rng.range(-3, 3), -95, 95);
        const y = clamp(a.pos.y + (spawn.y - a.pos.y) * 0.1 + this.rng.range(-3, 3), -95, 95);
        if (this.world.biomeAt(x, y) !== 'water' && this.world.biomeAt(x, y) !== 'cliff') {
          this.buildings.start(myType, x, y, a.id, t);
          this.log('info', `${a.name} starts a ${def.label}.`);
        }
      }
    }

    // ---- farms ripen ----
    for (const b of this.buildings.buildings.values()) {
      if (b.type === 'farm' && b.built && b.meta.plantedTick !== undefined && !b.meta.ripe) {
        if (t - b.meta.plantedTick > 1200) b.meta.ripe = true;
      }
    }

    // ---- births ----
    const alive = this.agents.filter(a => a.alive);

    // ---- immigration: the valley repopulates when nearly empty ----
    if (alive.length > 0 && alive.length < 6 && this.clock.day > 10 && this.rng.chance(0.4)) {
      const n = 2 + Math.floor(this.rng.next() * 2);
      for (let i = 0; i < n; i++) {
        const pos = randomSpawnPoint(this.world, this.rng);
        this.spawnAgent(pos, t);
      }
      this.log('notice', `${n} new wanderers arrive in the valley.`);
    }
    const foodRich = alive.reduce((s, a) => s + a.itemCount('food'), 0) > alive.length;
    if (alive.length < MAX_POP && foodRich && this.rng.chance(0.65)) {
      const mother = alive[Math.floor(this.rng.next() * alive.length)]!;
      const pos = randomSpawnPoint(this.world, this.rng);
      const child = this.spawnAgent({ x: clamp(mother.pos.x + pos.x * 0.02, -95, 95), y: clamp(mother.pos.y + pos.y * 0.02, -95, 95) }, t);
      this.log('notice', `A child is born: ${child.name}.`);
      this.birthTally++;
    }

    // ---- deaths of old age sweep + stash cleanup ----
    this.stashes = this.stashes.filter(s => Object.keys(s.items).length > 0);

    // ---- world regrowth + building decay + market pruning ----
    this.world.regrow(this.clock.season());
    this.buildings.decay(t);
    this.buildings.pruneJobs(t);

    // ---- prune corpses ----
    this.agents = this.agents.filter(a => a.alive);

    this.updateStats();
  }

  // ---------------------------------------------------------------------------
  // agents' lives
  // ---------------------------------------------------------------------------

  private spawnAgent(pos: Vec2, tick: number): Agent {
    const name = NAMES_A[Math.floor(this.rng.next() * NAMES_A.length)]! + NAMES_B[Math.floor(this.rng.next() * NAMES_B.length)]!;
    const personality: Personality = {
      ambition: this.rng.next(),
      honesty: 0.3 + this.rng.next() * 0.7,
      sociability: this.rng.next(),
      riskTolerance: this.rng.next(),
      industriousness: this.rng.next()
    };
    const a = new Agent(this.nextAgentId++, name, { x: pos.x, y: pos.y }, personality, tick, this.rng);
    a.brain = new UtilityGOAPBrain();
    this.agents.push(a);
    return a;
  }

  private kill(a: Agent, cause: string, t: number): void {
    if (!a.alive) return;
    a.alive = false;
    a.deathCause = cause;
    this.deathTally++;
    this.log('critical', `${a.name} died (${cause}).`);
    // corpse drops a stash
    const items = { ...a.inventory };
    if (Object.keys(items).length > 0) {
      this.stashes.push({ id: this.nextStashId++, x: a.pos.x, y: a.pos.y, items });
    }
    void t;
  }

  // ---------------------------------------------------------------------------
  // small helpers
  // ---------------------------------------------------------------------------

  private nearestSpot(a: Agent): ResourceSpot | null {
    let best: ResourceSpot | null = null;
    let bestD = 70;
    for (const s of this.world.spots) {
      if (s.amount <= 0) continue;
      const d = Math.hypot(s.x - a.pos.x, s.y - a.pos.y);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  private itemOfSpot(s: ResourceSpot): ItemId {
    switch (s.kind) {
      case 'berry': return 'food';
      case 'grain': return 'grain';
      case 'tree': return 'wood';
      case 'stone': return 'stone';
      case 'ore': return 'ore';
      case 'clay': return 'clay';
      case 'reed': return 'fiber';
      default: return 'wood';
    }
  }

  private nearestAgent(a: Agent): Agent | null {
    let best: Agent | null = null;
    let bestD = 20;
    for (const o of this.agents) {
      if (o.id === a.id || !o.alive) continue;
      const d = Math.hypot(o.pos.x - a.pos.x, o.pos.y - a.pos.y);
      if (d < bestD) { bestD = d; best = o; }
    }
    return best;
  }

  private buildingAt(a: Agent): number | null {
    for (const b of this.buildings.buildings.values()) {
      if (Math.hypot(b.x - a.pos.x, b.y - a.pos.y) <= BUILDING_DEFS[b.type].radius + 1) return b.id;
    }
    return null;
  }

  private trustOf(a: number, b: number): number {
    return this.trust.get(a)?.get(b) ?? 0;
  }

  private trustBetween(a: number, b: number, delta: number): void {
    let row = this.trust.get(a);
    if (!row) { row = new Map(); this.trust.set(a, row); }
    row.set(b, clamp((row.get(b) ?? 0) + delta, -50, 50));
    let rowB = this.trust.get(b);
    if (!rowB) { rowB = new Map(); this.trust.set(b, rowB); }
    rowB.set(a, clamp((rowB.get(a) ?? 0) + delta, -50, 50));
  }

  private updateCaravan(t: number): void {
    const c = this.caravan;
    if (c.active) {
      if (t > c.untilTick) {
        c.active = false;
        c.nextTick = t + DAY_TICKS * (2 + Math.floor(this.rng.next() * 3));
        this.log('info', 'The trade caravan departs.');
      }
      return;
    }
    if (t >= c.nextTick && this.buildings.findBuilt('market_stall', 0, 0, 999)) {
      const market = this.buildings.findBuilt('market_stall', 0, 0, 999)!;
      c.active = true;
      c.x = market.x;
      c.y = market.y + 2.2;
      c.untilTick = t + Math.round(DAY_TICKS / 3);
      this.log('notice', 'A trade caravan has arrived at the market!');
    }
  }

  private caravanSpot(): Building | null {
    return this.buildings.findBuilt('market_stall', 0, 0, 999);
  }

  log(severity: Severity, text: string): void {
    this.events.push({ tick: this.clock.tick, day: this.clock.day, severity, text });
    if (this.events.length > 160) this.events.splice(0, this.events.length - 160);
  }

  updateStats(): void {
    const alive = this.agents.filter(a => a.alive);
    let builtCount = 0;
    for (const b of this.buildings.buildings.values()) if (b.built && !b.ruined) builtCount++;
    this.stats.day = this.clock.day;
    this.stats.population = alive.length;
    this.stats.births = this.birthTally;
    this.stats.deaths = this.deathTally;
    this.stats.buildings = builtCount;
    this.stats.teams = new Set(alive.filter(a => a.teamId !== null).map(a => a.teamId)).size;
    this.stats.avgEnergy = alive.length ? alive.reduce((s, a) => s + a.energy, 0) / alive.length : 0;
    this.stats.avgHunger = alive.length ? alive.reduce((s, a) => s + a.hunger, 0) / alive.length : 0;
    this.stats.totalCredits = alive.reduce((s, a) => s + a.credits, 0);
    this.stats.era = builtCount >= 60 ? 'city' : builtCount >= 25 ? 'town' : builtCount >= 8 ? 'village' : 'stone';
    void hash01;
  }

  /** Era readout for the HUD. */
  get era(): SimStats['era'] { return this.stats.era; }
}
