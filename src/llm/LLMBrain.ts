/**
 * LLM DUAL PATH — optional thinking layer for agents.
 *  Path A: HTTP API (OpenAI-compatible /v1/chat/completions)
 *  Path B: local model file (served through Ollama at localhost:11434)
 *
 * The default brain is UtilityGOAP; the LLM overrides strategic planning
 * only (once per in-game day per agent, budget-capped) to protect 60 FPS.
 */
import { Agent } from '../agents/Agent';
import { IAgentBrain, BrainContext } from '../agents/UtilityGOAPBrain';
import { Task, makeTask, ACTION_COSTS } from '../tasks';

export type LlmMode = 'off' | 'api' | 'local';

export interface LlmConfig {
  mode: LlmMode;
  apiUrl?: string;      // e.g. https://api.example.com/v1/chat/completions
  apiKey?: string;
  model?: string;       // e.g. qwen2.5-7b-instruct
  ollamaUrl?: string;   // e.g. http://localhost:11434
  modelFile?: string;   // e.g. qwen2.5-7b-instruct-q4_k_m (Ollama model tag)
  forImmediate?: boolean;
}

const LS_KEY = 'auto-society-llm';

export function loadConfig(): LlmConfig {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw) as LlmConfig;
  } catch { /* fresh */ }
  return { mode: 'off' };
}

export function saveConfig(cfg: LlmConfig): void {
  localStorage.setItem(LS_KEY, JSON.stringify(cfg));
}

const VALID_KINDS = Object.keys(ACTION_COSTS);

export class LLMBrain implements IAgentBrain {
  readonly label = 'llm';
  private lastCall = new Map<number, number>(); // agentId -> tick
  private budget = 0;          // calls left this real second
  private budgetReset = 0;

  constructor(private cfg: LlmConfig, private fallback: IAgentBrain) {}

  decideTask(agent: Agent, ctx: BrainContext): Task | null {
    if (this.cfg.mode === 'off') return this.fallback.decideTask(agent, ctx);
    // throttle: one LLM decision per agent per game day
    const last = this.lastCall.get(agent.id) ?? -999999;
    if (ctx.tick - last < 3600 * 24) return this.fallback.decideTask(agent, ctx);
    // global rate budget: max 4 calls/second (protects FPS)
    const now = performance.now();
    if (now - this.budgetReset > 1000) { this.budgetReset = now; this.budget = 4; }
    if (this.budget <= 0) return this.fallback.decideTask(agent, ctx);
    this.budget--;
    this.lastCall.set(agent.id, ctx.tick);

    const reply = this.call(this.prompt(agent, ctx));
    const task = this.parse(reply, ctx);
    return task ?? this.fallback.decideTask(agent, ctx);
  }

  private prompt(a: Agent, ctx: BrainContext): string {
    return [
      `You are ${a.name} in a zero-player civilization sim (era: ${ctx.era}).`,
      `Needs: food=${a.needs.food.toFixed(0)}/100, water=${a.needs.water.toFixed(0)}, rest=${a.needs.rest.toFixed(0)}, health=${a.health}.`,
      `Credits: ${a.credits.toFixed(1)} (daily tax 1.0 — default dies).`,
      `Inventory: ${JSON.stringify(a.inventory)}.`,
      `Personality: ${JSON.stringify(a.personality)}.`,
      `Time: day-hour ${ctx.hour}, season ${ctx.season}. ${ctx.foodAvailable ? 'Food nearby.' : 'No food nearby.'} ${ctx.waterAvailable ? 'Water nearby.' : 'No water nearby.'}`,
      `Choose ONE action: ${VALID_KINDS.join(', ')}.`,
      `Reply exactly: ACTION: <kind>`
    ].join('\n');
  }

  private call(prompt: string): string | null {
    try {
      if (this.cfg.mode === 'api' && this.cfg.apiUrl) return this.apiCall(prompt);
      if (this.cfg.mode === 'local') return this.ollamaCall(prompt);
    } catch { return null; }
    return null;
  }

  private apiCall(prompt: string): string | null {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', this.cfg.apiUrl!, false);
    xhr.setRequestHeader('Content-Type', 'application/json');
    if (this.cfg.apiKey) xhr.setRequestHeader('Authorization', `Bearer ${this.cfg.apiKey}`);
    xhr.send(JSON.stringify({
      model: this.cfg.model ?? 'qwen2.5-7b-instruct',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.3, max_tokens: 60
    }));
    if (xhr.status !== 200) return null;
    return JSON.parse(xhr.responseText).choices?.[0]?.message?.content ?? null;
  }

  private ollamaCall(prompt: string): string | null {
    const base = this.cfg.ollamaUrl ?? 'http://localhost:11434';
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}/api/generate`, false);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.send(JSON.stringify({
      model: this.cfg.modelFile ?? 'qwen2.5:7b',
      prompt, stream: false, options: { temperature: 0.3, num_predict: 60 }
    }));
    if (xhr.status !== 200) return null;
    return JSON.parse(xhr.responseText).response ?? null;
  }

  private parse(reply: string | null, ctx: BrainContext): Task | null {
    if (!reply) return null;
    const m = reply.match(/ACTION:\s*([a-z-]+)/i);
    const kind = (m?.[1] ?? '').toLowerCase();
    if (!VALID_KINDS.includes(kind)) return null;
    const cost = ACTION_COSTS[kind as keyof typeof ACTION_COSTS];
    const eraMult = ({ stone: 1, neolithic: 0.9, bronze: 0.8, iron: 0.75, classical: 0.7,
      medieval: 0.65, renaissance: 0.55, industrial: 0.4, modern: 0.25, information: 0.15 } as Record<string, number>)[ctx.era] ?? 1;
    return makeTask([{
      kind: kind as any, ticks: Math.max(5, Math.round(cost.ticks * eraMult)),
      difficulty: cost.difficulty as any, skill: cost.skill, risk: cost.risk
    }], `${kind} (LLM)`);
  }
}

/** In-game settings panel for the dual path. */
export function showLLMSettings(parent: HTMLElement, onChange: (cfg: LlmConfig) => void): void {
  const cfg = loadConfig();
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;top:48px;right:8px;z-index:99;background:#141a22;color:#cfe8ff;' +
    'padding:14px;border-radius:10px;font:12px system-ui;min-width:260px;border:1px solid #2c3a4a';
  el.innerHTML = `
    <b>AI Brain Settings</b><br/><br/>
    <label>Mode <select id="llm-mode">
      <option value="off">Built-in (GOAP)</option>
      <option value="api">API endpoint</option>
      <option value="local">Local model (Ollama)</option>
    </select></label><br/><br/>
    <div id="llm-api" style="display:none">
      API URL<br/><input id="llm-url" style="width:100%" placeholder="https://host/v1/chat/completions"/><br/><br/>
      API Key<br/><input id="llm-key" type="password" style="width:100%"/><br/><br/>
      Model<br/><input id="llm-model" style="width:100%" placeholder="qwen2.5-7b-instruct"/><br/><br/>
    </div>
    <div id="llm-local" style="display:none">
      Ollama URL<br/><input id="llm-ollama" style="width:100%" placeholder="http://localhost:11434"/><br/><br/>
      Model tag / .gguf file<br/><input id="llm-file" style="width:100%" placeholder="qwen2.5:7b"/><br/><br/>
    </div>
    <button id="llm-save">Save</button>
    <button id="llm-cancel">Cancel</button>`;
  parent.appendChild(el);
  const $ = (id: string) => el.querySelector('#' + id) as HTMLInputElement;
  $('llm-mode').value = cfg.mode;
  ($('llm-url') as HTMLInputElement).value = cfg.apiUrl ?? '';
  ($('llm-key') as HTMLInputElement).value = cfg.apiKey ?? '';
  ($('llm-model') as HTMLInputElement).value = cfg.model ?? '';
  ($('llm-ollama') as HTMLInputElement).value = cfg.ollamaUrl ?? 'http://localhost:11434';
  ($('llm-file') as HTMLInputElement).value = cfg.modelFile ?? 'qwen2.5:7b';
  const toggle = () => {
    ($('llm-api') as HTMLElement).style.display = $('llm-mode').value === 'api' ? 'block' : 'none';
    ($('llm-local') as HTMLElement).style.display = $('llm-mode').value === 'local' ? 'block' : 'none';
  };
  $('llm-mode').onchange = toggle; toggle();
  $('llm-save').onclick = () => {
    const next: LlmConfig = {
      mode: $('llm-mode').value as LlmMode,
      apiUrl: $('llm-url').value || undefined,
      apiKey: $('llm-key').value || undefined,
      model: $('llm-model').value || undefined,
      ollamaUrl: $('llm-ollama').value || undefined,
      modelFile: $('llm-file').value || undefined
    };
    saveConfig(next);
    el.remove();
    onChange(next);
  };
  $('llm-cancel').onclick = () => el.remove();
}
