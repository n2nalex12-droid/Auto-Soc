/**
 * Core type system of the simulation — the shared vocabulary of every
 * module. Pure types + tiny constants; no logic, no imports of other
 * project files (so nothing can cycle back into core).
 */

// ---------------------------------------------------------------------------
// primitives
// ---------------------------------------------------------------------------

export interface Vec2 { x: number; y: number }

/** All carriable items. 'food' | 'water' | 'wood' | 'stone' | 'fiber' ... */
export type ItemId =
  | 'food' | 'water' | 'wood' | 'stone' | 'fiber'
  | 'clay' | 'ore' | 'tool' | 'plank' | 'brick'
  | 'grain' | 'bread' | 'cloth';

/** Emergent social roles — derived from observed behaviour statistics. */
export type RoleType =
  | 'gatherer' | 'farmer' | 'builder' | 'trader'
  | 'thief' | 'guard' | 'banker' | 'drifter';

/** Skill ids. */
export type SkillId =
  | 'gathering' | 'building' | 'farming' | 'crafting'
  | 'stealth' | 'vigilance' | 'trading';

/** Personality DNA — fixed for life, drives behaviour modulation. */
export interface Personality {
  ambition: number;        // 0..1 desire to build/accumulate
  honesty: number;          // 0..1 refrains from theft
  sociability: number;      // 0..1 seeks chat/team play
  riskTolerance: number;   // 0..1 ok with risky actions
  industriousness: number; // 0..1 works long hours
}

// ---------------------------------------------------------------------------
// buildings
// ---------------------------------------------------------------------------

/** The 19 buildable building types. */
export type BuildingTypeId =
  | 'campfire' | 'torch' | 'bed' | 'farm' | 'market_stall'
  | 'workbench' | 'chest' | 'job_board' | 'law_board' | 'bank'
  | 'vault' | 'watchtower' | 'alarm_bell' | 'plaza'
  | 'road_dirt' | 'road_stone' | 'wall_wood' | 'wall_stone' | 'door';

/** Per-type metadata consumed by sim + 3D renderer. */
export interface BuildingDef {
  id: BuildingTypeId;
  label: string;
  /** Materials consumed when finished. */
  cost: Partial<Record<ItemId, number>>;
  /** Builder-seconds (ticks of work) to finish. */
  buildTicks: number;
  /** Footprint radius — also the pick/collision radius in 3D. */
  radius: number;
  /** Fire radius at night (campfires/torches only). */
  light?: number;
  /** Needs a workbench nearby while constructing (advanced items). */
  needsBench?: boolean;
}

/** One building instance. */
export interface Building {
  id: number;
  type: BuildingTypeId;
  x: number;
  y: number;
  owner: number;           // agent id (builders mark their own)
  built: boolean;           // construction finished
  ruined: boolean;          // decayed after abandonment
  /** 0..1 construction progress. */
  progress: number;
  /** Shared storage (chest/vault/market) — item -> qty. */
  storage: Partial<Record<ItemId, number>>;
  /** Per-type live metadata (farm planting state etc.). */
  meta: {
    plantedTick?: number;
    ripe?: boolean;
    litTick?: number;
    jobText?: string;
    jobId?: number;
    offer?: { item: ItemId; qty: number; price: number } | null;
  };
}

// ---------------------------------------------------------------------------
// agents
// ---------------------------------------------------------------------------

/** What the agents carry on them (loot of dead agents becomes a stash). */
export interface GroundStash {
  id: number;
  x: number;
  y: number;
  /** Item -> qty; empty stashes are removed by the sim. */
  items: Partial<Record<ItemId, number>>;
}

/** One remembered event of an agent (rolling window, max 40). */
export interface AgentMemoryEvent {
  tick: number;
  day: number;
  kind: string;   // 'ate' | 'stole' | 'met' | 'built' | 'danger' | ...
  text: string;
  subjectId?: number;
}

/** The strategic layer output: tomorrow's plan for one agent. */
export interface StrategicDirective {
  /** Role the agent will optimise for. */
  role: RoleType;
  /** 0..1 appetite for risky actions (theft, long treks). */
  riskTolerance: number;
  /** Profit margin demanded on trades. */
  tradeMargin: number;
  /** Wants to join / found a team tonight. */
  seekTeam: boolean;
  /** Construction queue the agent will try to realise. */
  blueprints: BuildingTypeId[];
  /** Free-form note (from LLM replies, max ~90 chars). */
  notes?: string;
}

// ---------------------------------------------------------------------------
// brains
// ---------------------------------------------------------------------------

/** Immediate, executable action chosen by the tactical brain. */
export interface ActionCommand {
  /** Coarse action verb. */
  kind:
    | 'move' | 'gather' | 'construct' | 'craft' | 'eat' | 'drink' | 'sleep'
    | 'socialize' | 'trade' | 'steal' | 'teach' | 'farm' | 'job'
    | 'deposit' | 'withdraw' | 'flee' | 'alert' | 'idle';
  /** Move target (kind === 'move'). */
  x?: number;
  y?: number;
  /** Gather target resource spot id. */
  spotId?: number;
  /** Construct target building id. */
  buildingId?: number;
  /** Sleep in this bed (optional). */
  bedId?: number;
  /** Craft recipe output item. */
  recipe?: ItemId;
  /** Socialize / teach / trade / steal target agent id. */
  targetId?: number;
  /** Chat topic seed. */
  topic?: string;
  /** Job posting id (job board). */
  jobId?: number;
  /** Trade offer id (market stall). */
  offerId?: number;
  /** Trade item + quantity. */
  item?: ItemId;
  qty?: number;
  /** Eat/drink/deposit amount. */
  amount?: number;
  /** Sleep speed multiplier (tired agents sleep harder). */
  sleepRate?: number;
  /** Flee direction source (threat position). */
  fleeFrom?: Vec2;
}

/** Read-only snapshot of one agent's world view — brains decide on this. */
export interface AgentObservation {
  selfId: number;
  tick: number;
  hour: number;
  daylight: number;
  season: 'spring' | 'summer' | 'autumn' | 'winter';
  /** Position in world metres. */
  pos: Vec2;
  /** 0..100 (100 = fresh). */
  energy: number;
  /** 0..100 (0 = fed, rises when starving). */
  hunger: number;
  /** 0..100 (0 = hydrated). */
  thirst: number;
  credits: number;
  inventory: Partial<Record<ItemId, number>>;
  skills: Record<SkillId, number>;
  personality: Personality;
  directive: StrategicDirective;
  roleLabel: RoleType;
  teamId: number | null;
  homeBedId: number | null;
  /** Nearest building the agent itself left unfinished (any distance). */
  ownUnfinished: { id: number; type: BuildingTypeId; x: number; y: number } | null;
  /** Nearest built market stall (village-wide) — the economy anchor. */
  marketPos: { x: number; y: number } | null;
  /** Nearest built job board (village-wide) with open postings. */
  jobBoardPos: { x: number; y: number } | null;
  nearbyAgents: Array<{ id: number; name: string; role: RoleType; teamId: number | null; trusted: boolean }>;
  nearbySpots: Array<{ id: number; kind: string; x: number; y: number; amount: number; max: number }>;
  nearbyBuildings: Array<{ id: number; type: BuildingTypeId; built: boolean; ruined: boolean; x: number; y: number; owner: number; progress: number }>;
  /** Known thieves spotted nearby (vigilance-dependent). */
  threats: Array<{ id: number; x: number; y: number }>;
  events: string[];
}

/** World snapshot for the strategic layer (LLM prompt input). */
export interface StrategicContext {
  worldSummary: string;
  nearbySummary: string;
  lifeEvents: string[];
}

/** Boot-time context handed to brain constructors. */
export interface BrainContext {
  tick: number;
  hour: number;
  season: 'spring' | 'summer' | 'autumn' | 'winter';
}

/** The replaceable decision unit — rule brain, or LLM-backed adapter. */
export interface IAgentBrain {
  readonly id: string;
  /** Tactical layer: pick the next immediate action. */
  decideImmediateAction(obs: AgentObservation): ActionCommand;
  /** Strategic layer: tomorrow's directive (async — may call an LLM). */
  decideStrategicPlan(ctx: StrategicContext): Promise<StrategicDirective>;
}

/** Re-export the concrete Agent class as a type (type-only, no runtime cycle). */
export type { Agent } from '../agents/Agent';

// ---------------------------------------------------------------------------
// world
// ---------------------------------------------------------------------------

/** A harvestable resource site in the world. */
export interface ResourceSpot {
  id: number;
  kind: 'tree' | 'berry' | 'grain' | 'stone' | 'ore' | 'clay' | 'reed';
  x: number;
  y: number;
  /** Current amount (depleted spots shrink in 3D, regrow over days). */
  amount: number;
  /** Full amount — regrowth ceiling. */
  max: number;
  /** Yield richness 0.5..1.5. */
  richness: number;
}

/** Biome ids. */
export type Biome =
  | 'grassland' | 'forest' | 'highland' | 'water' | 'barren' | 'cliff';

// ---------------------------------------------------------------------------
// misc
// ---------------------------------------------------------------------------

/** Public log event severities. */
export type Severity = 'info' | 'notice' | 'warning' | 'critical';

/** One line of the observer event ticker. */
export interface SimEvent {
  tick: number;
  day: number;
  severity: Severity;
  text: string;
}

/** Aggregated HUD stats. */
export interface SimStats {
  day: number;
  population: number;
  births: number;
  deaths: number;
  buildings: number;
  teams: number;
  tradesToday: number;
  theftsToday: number;
  avgEnergy: number;
  avgHunger: number;
  totalCredits: number;
  era: 'stone' | 'village' | 'town' | 'city';
  llm: string;
}

/** Role accent colors shared by the HUD and the 3D avatars. */
export const ROLE_COLORS: Record<RoleType, string> = {
  gatherer: '#8fbf6a',
  farmer: '#c2b04e',
  builder: '#c98a4a',
  trader: '#6ab4c2',
  thief: '#b45a5a',
  guard: '#7a8fc0',
  banker: '#d9a83a',
  drifter: '#b0b0a0'
};

/** Team ring colors (index = teamId % length). */
export const TEAM_COLORS: string[] = [
  '#ffd27f', '#7fd0c0', '#c0a0ff', '#ff9ac0', '#a0ffc0',
  '#ffc07f', '#9fc0ff', '#e0e07f'
];
