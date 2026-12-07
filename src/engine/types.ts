/** Shared simulation types. */
import type { Task } from '../tasks';

export type BiomeType = 'grassland' | 'forest' | 'rocky' | 'water' | 'sand' | 'swamp';
export type ResourceType = 'wood' | 'stone' | 'food' | 'water' | 'fiber' | 'tools' | 'iron' | 'coal' | 'crafts' | 'medicine' | 'knowledge';
export type Era = 'stone' | 'neolithic' | 'bronze' | 'iron' | 'classical' | 'medieval' | 'renaissance' | 'industrial' | 'modern' | 'information';
export type Need = 'food' | 'water' | 'rest' | 'shelter' | 'safety' | 'social' | 'purpose';

export interface Tile {
  biome: BiomeType;
  height: number;
  resource: ResourceType | null;
  richness: number;   // 0..1
  building: number;   // building id or 0
}

export interface PersonalityDNA {
  ambition: number;     // 0..1
  honesty: number;
  sociability: number;
  riskTolerance: number;
  diligence: number;
  greed: number;
}

export interface SkillLevels {
  foraging: number; hunting: number; building: number; crafting: number;
  trading: number; farming: number; stealth: number; leadership: number;
}

export interface Building {
  id: number;
  kind: BuildingKind;
  x: number; y: number;
  owner: number;
  progress: number;   // 0..1; 1 = complete
  lockLevel: 0 | 1 | 2 | 3;
  storage: Partial<Record<ResourceType, number>>;
  lastUsedTick: number;
}

export type BuildingKind =
  | 'shelter' | 'storehouse' | 'well' | 'workbench' | 'farm' | 'market'
  | 'temple' | 'workshop' | 'forge' | 'school' | 'road' | 'bridge';

export interface TradeOffer {
  id: number;
  seller: number;
  give: ResourceType; giveQty: number;
  want: ResourceType; wantQty: number;
  tick: number;
}

export interface JobPosting {
  id: number;
  poster: number;
  description: string;
  wage: number;
  filledBy: number | null;
  tick: number;
}

export interface Alliance {
  id: number;
  name: string;
  members: number[];
  foundedDay: number;
}

export interface WorldEvent {
  tick: number;
  severity: 'info' | 'notice' | 'warning' | 'critical';
  text: string;
}

export interface AgentSnapshot {
  id: number; name: string; x: number; y: number;
  alive: boolean; credits: number; ageDays: number;
  actionLabel: string; allianceId: number | null;
}

export interface Stats {
  population: number;
  deaths: { starvation: number; tax: number; age: number };
  buildings: number;
  alliances: number;
  tradesToday: number;
  theftsToday: number;
  birthsToday: number;
  era: Era;
  avgTrust: number;
  totalCredits: number;
}
