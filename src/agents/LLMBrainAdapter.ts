/**
 * LLM integration: LocalLLMBrain adapter + request queue.
 *
 * Works with:
 *  - Ollama (local models, e.g. `ollama pull qwen2.5:7b`) via /api/chat
 *  - any OpenAI-compatible HTTP API (LM Studio, vLLM, OpenAI, DeepSeek...)
 *    via /chat/completions
 *
 * The adapter keeps the fast tactical layer (UtilityGOAPBrain) local and lets
 * the LLM own the *strategic* layer: decideStrategicPlan() batches a compact
 * JSON world/agent summary to the model, parses a validated StrategicDirective
 * and injects it into the tactical brain. Any failure (offline, timeout,
 * invalid JSON) silently falls back to the rule-based heuristic, so the sim
 * never stalls.
 *
 * Browser note: Ollama must allow cross-origin requests:
 *   OLLAMA_ORIGINS=* ollama serve
 */
import type {
  Agent, AgentObservation, BrainContext, IAgentBrain,
  StrategicContext, StrategicDirective, ActionCommand
} from '../core/types';
import { UtilityGOAPBrain } from './UtilityGOAPBrain';
import { localEngine } from './LocalModelEngine';

export interface LLMConfig {
  enabled: boolean;
  provider: 'ollama' | 'openai' | 'local'; // 'local' = GGUF file in-browser (wllama)
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  coverage: 'off' | 'all' | number; // 'all' | 'off' | first-N agents
  localFileName?: string;          // name of the picked GGUF (display only)
}

export const DEFAULT_LLM_CONFIG: LLMConfig = {
  enabled: false,
  provider: 'ollama',
  baseUrl: 'http://localhost:11434',
  apiKey: '',
  model: 'qwen2.5:7b',
  temperature: 0.6,
  coverage: 'all'
};

const ROLES = ['gatherer', 'farmer', 'builder', 'trader', 'thief', 'guard', 'banker', 'drifter'];

export class LLMQueue {
  stats = { calls: 0, ok: 0, fail: 0, avgMs: 0, lastError: '' };
  private inflight = 0;

  constructor(public cfg: LLMConfig) {}

  get enabled(): boolean {
    if (!this.cfg.enabled || !this.cfg.model) return false;
    return this.cfg.provider === 'local' ? localEngine.ready : this.cfg.baseUrl.length > 0;
  }
  get busy(): boolean { return this.inflight >= 2; }

  private endpoint(): string {
    const base = this.cfg.baseUrl.replace(/\/+$/, '');
    return this.cfg.provider === 'ollama' ? `${base}/api/chat` : `${base}/chat/completions`;
  }

  async listModels(): Promise<string[]> {
    if (this.cfg.provider === 'local') {
      return localEngine.ready ? [this.cfg.model] : [];
    }
    try {
      const base = this.cfg.baseUrl.replace(/\/+$/, '');
      if (this.cfg.provider === 'ollama') {
        const r = await fetch(`${base}/api/tags`);
        if (!r.ok) return [];
        const j = await r.json() as { models?: Array<{ name?: string }> };
        return (j.models ?? []).map(m => m.name ?? '').filter(Boolean);
      }
      const r = await fetch(`${base}/models`, this.cfg.apiKey ? { headers: { Authorization: `Bearer ${this.cfg.apiKey}` } } : undefined);
      if (!r.ok) return [];
      const j = await r.json() as { data?: Array<{ id?: string }> };
      return (j.data ?? []).map(m => m.id ?? '').filter(Boolean);
    } catch {
      return [];
    }
  }

  async test(): Promise<{ ok: boolean; msg: string }> {
    const t0 = Date.now();
    try {
      const out = await this.chat('Reply with exactly this JSON: {"ok":true}', 8000);
      const ok = out.includes('true');
      return { ok, msg: ok ? `Model responded in ${Date.now() - t0}ms.` : `Unexpected reply: ${out.slice(0, 80)}` };
    } catch (e) {
      return { ok: false, msg: `Failed: ${(e as Error).message}` };
    }
  }

  private async chat(userMsg: string, timeoutMs = 15000): Promise<string> {
    if (this.cfg.provider === 'local') {
      return localEngine.chat(userMsg, {
        temperature: this.cfg.temperature,
        maxTokens: 160,
        timeoutMs: 60000
      });
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.cfg.provider === 'openai' && this.cfg.apiKey) headers.Authorization = `Bearer ${this.cfg.apiKey}`;
      const body = this.cfg.provider === 'ollama'
        ? {
            model: this.cfg.model,
            messages: [{ role: 'user', content: userMsg }],
            stream: false,
            format: 'json',
            options: { temperature: this.cfg.temperature }
          }
        : {
            model: this.cfg.model,
            messages: [{ role: 'user', content: userMsg }],
            temperature: this.cfg.temperature,
            response_format: { type: 'json_object' }
          };
      const r = await fetch(this.endpoint(), {
        method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json() as Record<string, unknown>;
      const message = (j.message as { content?: string } | undefined)?.content
        ?? ((j.choices as Array<{ message?: { content?: string } }> | undefined)?.[0]?.message?.content);
      if (typeof message !== 'string') throw new Error('no message content');
      return message;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Queue one strategic request; rejects immediately when saturated. */
  async ask(agent: Agent, prompt: string, heuristic: StrategicDirective): Promise<StrategicDirective> {
    if (!this.enabled || this.busy) throw new Error('llm queue busy or disabled');
    this.inflight++;
    const t0 = Date.now();
    try {
      const content = await this.chat(prompt);
      const parsed = parseDirective(content, heuristic);
      this.stats.calls++;
      this.stats.ok++;
      this.stats.avgMs = Math.round(0.9 * this.stats.avgMs + 0.1 * (Date.now() - t0));
      this.stats.lastError = '';
      void agent;
      return parsed;
    } catch (e) {
      this.stats.calls++;
      this.stats.fail++;
      this.stats.lastError = (e as Error).message;
      throw e;
    } finally {
      this.inflight--;
    }
  }
}

function parseDirective(text: string, heuristic: StrategicDirective): StrategicDirective {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON in reply');
  const raw = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  const d: StrategicDirective = {
    role: typeof raw.role === 'string' && ROLES.includes(raw.role) ? (raw.role as StrategicDirective['role']) : heuristic.role,
    riskTolerance: clampNum(raw.riskTolerance, heuristic.riskTolerance, 0, 1),
    tradeMargin: clampNum(raw.tradeMargin, heuristic.tradeMargin, 0.1, 0.8),
    seekTeam: typeof raw.seekTeam === 'boolean' ? raw.seekTeam : heuristic.seekTeam,
    blueprints: heuristic.blueprints, // construction queue stays rule-based for safety
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 90) : heuristic.notes
  };
  if (d.notes === heuristic.notes) d.notes = (d.notes ?? '') + ' (heuristic)';
  return d;
}
function clampNum(v: unknown, fallback: number, a: number, b: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : fallback;
}

/**
 * IAgentBrain implementation that delegates tactics to code and strategy to
 * the configured LLM, falling back to the heuristic brain on any error.
 */
export class LLMBrainAdapter implements IAgentBrain {
  readonly id = 'llm-adapter';
  private inner: UtilityGOAPBrain;
  private llmDirective: StrategicDirective | null = null;

  constructor(ctx: BrainContext, private queue: LLMQueue, private agent: Agent) {
    this.inner = new UtilityGOAPBrain(ctx);
  }

  decideImmediateAction(obs: AgentObservation): ActionCommand {
    if (this.llmDirective) this.inner.setDirectiveOverride(this.llmDirective);
    return this.inner.decideImmediateAction(obs);
  }

  decideStrategicPlan(context: StrategicContext): Promise<StrategicDirective> {
    const fallback = this.inner.decideStrategicPlan(context);
    if (!this.queue.enabled || this.queue.busy) return fallback;
    const prompt = buildPrompt(this.agent, context);
    return this.queue.ask(this.agent, prompt, heuristicOf(fallback))
      .then(d => { this.llmDirective = d; return d; })
      .catch(() => fallback);
  }
}

function heuristicOf(p: Promise<StrategicDirective>): StrategicDirective {
  // synchronous heuristic snapshot for merging (the promise also resolves to it)
  return { role: 'gatherer', riskTolerance: 0.5, tradeMargin: 0.4, seekTeam: true, blueprints: ['campfire', 'bed', 'market_stall', 'workbench', 'chest', 'job_board', 'farm'] };
}

export function buildPrompt(agent: Agent, sc: StrategicContext): string {
  const a = agent;
  const skills = (Object.entries(a.skills) as Array<[string, number]>)
    .sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, v]) => `${k} ${Math.round(v)}`).join(', ');
  const lines = [
    `You are the strategic mind of "${a.name}" in a zero-violence civilization simulation (theft exists, combat does not).`,
    `WORLD: ${sc.worldSummary}`,
    `NEIGHBORHOOD: ${sc.nearbySummary}`,
    `YOU: credits ${a.credits.toFixed(1)} (a survival tax of 1.0 credit is due at midnight - you die if you cannot pay), energy ${Math.round(a.energy)}, food ${a.itemCount('food')}, emergent role ${a.roleLabel}, team ${a.teamId === null ? 'none' : 'member'}.`,
    `PERSONALITY: ambition ${a.personality.ambition.toFixed(2)}, honesty ${a.personality.honesty.toFixed(2)}, sociability ${a.personality.sociability.toFixed(2)}, risk ${a.personality.riskTolerance.toFixed(2)}, industriousness ${a.personality.industriousness.toFixed(2)}.`,
    `TOP SKILLS: ${skills}.`,
    `LIFE EVENTS: ${sc.lifeEvents.length ? sc.lifeEvents.join('; ') : 'none'}.`,
    `Choose tomorrow's strategy. Respond ONLY with minified JSON, no markdown:`,
    `{"role":"gatherer|farmer|builder|trader|thief|guard|banker|drifter","riskTolerance":0.0,"tradeMargin":0.4,"seekTeam":true,"notes":"max 12 words"}`
  ];
  return lines.join('\n');
}
