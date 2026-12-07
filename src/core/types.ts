/**
 * Auto-Society — Core Type Definitions
 * All shared types for the six simulation systems.
 */

// ---------- World ----------
export type BiomeType =
  | 'grassland' | 'forest' | 'rocky-highland' | 'river' | 'lake' | 'barren-edge';

export interface Biome {
  type: BiomeType;
  /** 0..1 resource richness multiplier */
  richness: number;
  walkable: boolean;
  color: string; // fallback render color when Canva art not loaded
  canvaAssetId?: string; // Canva 3D real-graphics asset
}

export interface Tile {
  x: number; y: number;
  biome: Biome;
  resources: Partial<Record<ResourceType, number>>;
  buildingId?: string;
}

export type ResourceType =
  | 'wood' | 'stone' | 'food' | 'water' | 'fiber'
  | 'tools' | 'iron' | 'coal' | 'crafts' | 'medicine' | 'knowledge';

export type Era =
  | 'stone' | 'neolithic' | 'bronze' | 'iron' | 'classical'
  | 'medieval' | 'renaissance' | 'industrial' | 'modern' | 'information';

// ---------- Agents ----------
export type AgentNeed = 'food' | 'water' | 'rest' | 'shelter' | 'safety' | 'social' | 'purpose';

export interface PersonalityDNA {
  ambition: number;     // 0..1 drive to build/expand/lead
  honesty: number;      // 0..1 chance to keep contracts / not steal
  sociability: number;  // 0..1 seeking others, trade, alliances
  riskTolerance: number; // 0..1 exploring, frontier, stealing despite risk
  diligence: number;    // 0..1 work hours per day, efficiency
  greed: number;        // 0..1 hoarding vs sharing
}

export interface AgentMemory {
  /** who helped/hurt me recently, decays over days */
  interactions: Map<string, Interaction>;
  /** failed plan types with cooldowns */
  failedActions: Map<string, number>;
  /** discovered resource locations */
  knownResources: Array<{ x: number; y: number; type: ResourceType }>;
}

export interface Interaction {
  tick: number;
  delta: number; // trust change
  kind: 'trade' | 'gift' | 'help' | 'theft-attempt' | 'contract' | 'chat';
}

export interface Agent {
  id: string;
  name: string;
  x: number; y: number;
  age: number;
  alive: boolean;
  deathCause?: 'starvation' | 'dehydration' | 'exposure' | 'old-age';
  personality: PersonalityDNA;
  needs: Record<AgentNeed, number>; // 0..100, 100=satisfied
  health: number; // 0..100
  inventory: Partial<Record<ResourceType, number>>;
  credits: number;
  trust: Map<string, number>; // agentId -> -100..+100
  memory: AgentMemory;
  currentTask: Task | null;
  skillXP: Partial<Record<SkillType, number>>;
  home?: string; // building id
  allianceId?: string;
  beliefId?: string;
}

export type SkillType =
  | 'foraging' | 'hunting' | 'woodcutting' | 'mining' | 'building'
  | 'crafting' | 'farming' | 'trading' | 'medicine' | 'leadership' | 'stealth';

// ---------- Time ----------
export interface GameClock {
  tick: number;         // 1 tick = 1 second at 1x speed
  day: number;
  hour: number;         // 0..23
  season: 'spring' | 'summer' | 'autumn' | 'winter';
  year: number;
  speedMultiplier: 1 | 5 | 10 | 20;
  era: Era;
}

// ---------- Buildings ----------
export type BuildingKind =
  | 'shelter' | 'storehouse' | 'well' | 'workbench' | 'farm-plot'
  | 'market' | 'temple' | 'workshop' | 'school' | 'forge' | 'road' | 'bridge';

export interface BuildingSpec {
  kind: BuildingKind;
  era: Era;
  buildCost: Partial<Record<ResourceType, number>>;
  buildTicks: number;
  capacity?: number;
  lockLevel: 0 | 1 | 2 | 3; // door lock strength vs theft
}

export interface Building {
  id: string;
  kind: BuildingKind;
  x: number; y: number;
  owner: string;      // agentId
  hp: number;
  lockLevel: 0 | 1 | 2 | 3;
  storage: Partial<Record<ResourceType, number>>;
  progress: number;   // 0..1 construction progress
  complete: boolean;
  accessList: string[]; // agents allowed through the lock
  lastUsedTick: number;
}

// ---------- Economy ----------
export interface JobPosting {
  id: string;
  poster: string;
  task: Task;
  wage: number;       // credits
  filled?: string;    // agentId
  postedTick: number;
}

export interface TradeOffer {
  id: string;
  seller: string;
  give: { type: ResourceType; qty: number };
  want: { type: ResourceType; qty: number };
  postedTick: number;
}

export interface Contract {
  id: string;
  parties: string[];
  terms: string;      // plain description for LLM readability
  dueDay: number;
  fulfilled: boolean;
  breached: boolean;
}

export interface EconomyState {
  totalCredits: number;
  taxPerAgentPerDay: number; // 1.0 survival tax
  jobBoard: JobPosting[];
  market: TradeOffer[];
  contracts: Contract[];
  priceIndex: Partial<Record<ResourceType, number>>;
  gdpPerDay: number[];
}

// ---------- Social ----------
export interface Alliance {
  id: string;
  name: string;
  members: string[];
  foundedDay: number;
  charter: string;
  treasury: number;
}

export interface Belief {
  id: string;
  name: string;
  followers: string[];
  tenets: string[];
  originAgent: string;
}

// ---------- Brain ----------
export interface WorldState {
  clock: GameClock;
  agents: Map<string, Agent>;
  buildings: Map<string, Building>;
  economy: EconomyState;
  alliances: Map<string, Alliance>;
  beliefs: Map<string, Belief>;
  events: WorldEvent[];
}

export interface WorldEvent {
  tick: number;
  kind: string;
  text: string;
  severity: 'info' | 'notice' | 'warning' | 'critical';
}

export type ActionCategory =
  | 'gather' | 'hunt' | 'build' | 'craft' | 'trade' | 'socialize'
  | 'rest' | 'drink' | 'eat' | 'explore' | 'steal' | 'defend'
  | 'teach' | 'farm' | 'travel' | 'worship' | 'work-job' | 'post-job';

export interface Action {
  category: ActionCategory;
  target?: { x: number; y: number } | string; // coords or entity id
  resource?: ResourceType;
  qty?: number;
  etaTicks: number;
  estimatedGain: number; // utility score estimate
  risk?: number;         // 0..1 chance of failure/harm
}

export interface Task {
  id: string;
  actions: Action[];
  stepIndex: number;
  complexity: TaskComplexity;
  origin: 'self' | 'job' | 'alliance';
  postedBy?: string;
}

export interface TaskComplexity {
  /** 1..10 scale */
  level: number;
  steps: number;
  planningHorizonDays: number;
  failureRisk: number;
  skillRequirements: Partial<Record<SkillType, number>>;
}

export interface ImmediateDecision {
  action: Action | null;
  reason: string;
  urgency: number;
}

export interface StrategicPlan {
  goals: Array<{ description: string; deadlineDay: number; priority: number }>;
  focus: ActionCategory;
  horizonDays: number;
}

/** Pluggable decision layer — replace with LLM adapter for thinking agents. */
export interface IAgentBrain {
  decideImmediateAction(agent: Agent, world: WorldState): ImmediateDecision;
  decideStrategicPlan(agent: Agent, world: WorldState): StrategicPlan;
  readonly label: string;
}
