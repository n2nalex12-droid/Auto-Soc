/**
 * EconomySystem — credits, DAILY 1.0 SURVIVAL TAX (hard rule #2),
 * job board, market trade offers.
 */
import { Agent } from '../agents/Agent';
import { ResourceType, TradeOffer, JobPosting } from '../engine/types';
import { DAILY_SURVIVAL_TAX } from '../engine/constants';

const BASE_PRICE: Record<ResourceType, number> = {
  wood: 0.7, stone: 0.5, food: 0.9, water: 0.2, fiber: 0.4, tools: 2.5,
  iron: 1.5, coal: 0.8, crafts: 2.0, medicine: 3.0, knowledge: 4.0
};

let offerCounter = 1, jobCounter = 1;

export class EconomySystem {
  offers: TradeOffer[] = [];
  jobs: JobPosting[] = [];
  totalTrades = 0;
  totalWages = 0;

  /** Market maker: convert surplus inventory to credits. */
  sell(agent: Agent, res: ResourceType, qty: number): number {
    const have = agent.inventory[res] ?? 0;
    const sellQty = Math.min(qty, have);
    if (sellQty <= 0) return 0;
    const earned = sellQty * BASE_PRICE[res];
    agent.inventory[res] = have - sellQty;
    agent.credits += earned;
    agent.addSkill('trading', 0.2);
    return earned;
  }

  postOffer(agent: Agent, give: ResourceType, giveQty: number, want: ResourceType, wantQty: number, tick: number): TradeOffer | null {
    if ((agent.inventory[give] ?? 0) < giveQty) return null;
    const offer: TradeOffer = { id: offerCounter++, seller: agent.id, give, giveQty, want, wantQty, tick };
    this.offers.push(offer);
    return offer;
  }

  acceptOffer(buyer: Agent, offer: TradeOffer, seller: Agent): boolean {
    if ((buyer.inventory[offer.want] ?? 0) < offer.wantQty) return false;
    if ((seller.inventory[offer.give] ?? 0) < offer.giveQty) return false;
    buyer.inventory[offer.want] = (buyer.inventory[offer.want] ?? 0) - offer.wantQty;
    seller.inventory[offer.want] = (seller.inventory[offer.want] ?? 0) + offer.wantQty;
    seller.inventory[offer.give] = (seller.inventory[offer.give] ?? 0) - offer.giveQty;
    buyer.inventory[offer.give] = (buyer.inventory[offer.give] ?? 0) + offer.giveQty;
    this.offers = this.offers.filter(o => o.id !== offer.id);
    this.totalTrades++;
    buyer.adjustTrust(seller.id, 4);
    seller.adjustTrust(buyer.id, 4);
    buyer.addSkill('trading', 0.3);
    seller.addSkill('trading', 0.3);
    return true;
  }

  /** Best matching offer for a buyer wanting `want` and holding `have`. */
  findOffer(have: ResourceType, want: ResourceType): TradeOffer | undefined {
    return this.offers.find(o => o.give === want && o.want === have);
  }

  postJob(poster: Agent, description: string, wage: number, tick: number): JobPosting | null {
    if (poster.credits < wage) return null;
    const job: JobPosting = { id: jobCounter++, poster: poster.id, description, wage, filledBy: null, tick };
    this.jobs.push(job);
    return job;
  }

  takeJob(worker: Agent, jobId: number): boolean {
    const job = this.jobs.find(j => j.id === jobId && j.filledBy === null);
    if (!job) return false;
    job.filledBy = worker.id;
    worker.employer = job.poster;
    return true;
  }

  payWage(worker: Agent, poster: Agent): void {
    const job = this.jobs.find(j => j.filledBy === worker.id);
    if (!job) return;
    if (poster.credits >= job.wage) {
      poster.credits -= job.wage;
      worker.credits += job.wage;
      this.totalWages += job.wage;
      worker.adjustTrust(poster.id, 5);
    } else {
      poster.adjustTrust(worker.id, -15); // wage default damages trust
    }
    this.jobs = this.jobs.filter(j => j.id !== job.id);
    worker.employer = null;
  }

  /**
   * HARD RULE #2 — daily survival tax.
   * Agents who cannot pay die. Barter fallback: food/water convert to
   * 0.5 credits each before death is declared.
   */
  collectTax(agents: Agent[], onDeath: (a: Agent) => void): number {
    let collected = 0;
    for (const a of agents) {
      if (!a.alive) continue;
      let credit = a.credits;
      // barter fallback
      while (credit < DAILY_SURVIVAL_TAX && ((a.inventory.food ?? 0) + (a.inventory.water ?? 0)) > 0) {
        if ((a.inventory.food ?? 0) > 0) a.inventory.food = (a.inventory.food ?? 0) - 1;
        else if ((a.inventory.water ?? 0) > 0) a.inventory.water = (a.inventory.water ?? 0) - 1;
        credit += 0.5;
      }
      if (credit >= DAILY_SURVIVAL_TAX) {
        a.credits = Math.max(0, credit - DAILY_SURVIVAL_TAX);
        collected += DAILY_SURVIVAL_TAX;
      } else {
        a.credits = 0;
        a.alive = false;
        a.deathCause = 'tax';
        onDeath(a);
      }
    }
    return collected;
  }

  prune(tick: number): void {
    const cutoff = tick - 3600 * 2; // 2 game-hours
    this.offers = this.offers.filter(o => o.tick > cutoff);
    this.jobs = this.jobs.filter(j => j.tick > cutoff || j.filledBy !== null);
  }
}
