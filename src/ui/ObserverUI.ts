/**
 * ObserverUI — the god-view shell around the 3D renderer: HUD stats bar,
 * event ticker, minimap, agent inspector, toasts, keyboard controls,
 * LLM settings dialog and the Canva graphics panel. The observer NEVER
 * issues agent commands (zero-player rule) — only camera + reading.
 */
import type { Simulation } from '../sim/Simulation';
import type { Agent, Building, SimEvent } from '../core/types';
import { ROLE_COLORS, TEAM_COLORS } from '../core/types';
import { View3D } from '../render3d/View3D';
import { GraphicsPanel } from '../render3d/graphicsPanel';
import { LLMQueue, LLMBrainAdapter, DEFAULT_LLM_CONFIG, type LLMConfig } from '../agents/LLMBrainAdapter';
import { UtilityGOAPBrain } from '../agents/UtilityGOAPBrain';

export { ROLE_COLORS, TEAM_COLORS };

const LLM_STORE_KEY = 'zts.llm.cfg';

interface Toast { msg: string; until: number }

export class ObserverUI {
  readonly keys = new Set<string>();
  view3d: View3D;
  sim: Simulation;

  private root: HTMLElement;
  private hud: HTMLCanvasElement;
  private hudCtx: CanvasRenderingContext2D;
  private gfxPanel: GraphicsPanel;
  private inspector: HTMLElement;
  private selectedAgent: Agent | null = null;
  private selectedBuilding: Building | null = null;
  private followId: number | null = null;
  private toasts: Toast[] = [];
  private camInfo = { x: 0, z: 0, zoom: 1 };
  private lastInspectorUpdate = 0;
  private touchMode: 'pan' | 'rotate' = 'rotate';
  private dockEl!: HTMLElement;

  constructor(root: HTMLElement, sim: Simulation) {
    this.root = root;
    this.sim = sim;

    // HUD overlay canvas (above the WebGL canvas)
    this.hud = document.createElement('canvas');
    this.hud.style.position = 'absolute';
    this.hud.style.inset = '0';
    this.hud.style.zIndex = '3';
    this.hud.style.pointerEvents = 'none';
    root.appendChild(this.hud);
    this.hudCtx = this.hud.getContext('2d')!;
    this.resize();

    // 3D view
    this.view3d = new View3D(sim, root, {
      followAgent: () => {
        if (this.followId === null) return null;
        return this.sim.agents.find(a => a.id === this.followId && a.alive) ?? null;
      },
      selectedAgent: () => this.selectedAgent,
      selectedBuilding: () => this.selectedBuilding,
      onSelection: (agent, building) => {
        this.selectedAgent = agent;
        this.selectedBuilding = building;
        if (agent) this.followId = null;
        this.updateInspector(true);
      },
      onCamera: (x, z, zoomApprox) => {
        this.camInfo = { x, z, zoom: zoomApprox };
      },
      toast: (msg) => this.toast(msg)
    });
    this.view3d.setTouchMode(this.touchMode);

    // panels
    this.gfxPanel = new GraphicsPanel(root, (msg) => this.toast(msg));
    this.inspector = this.buildInspector();
    root.appendChild(this.inspector);
    this.dockEl = this.buildTouchDock();
    root.appendChild(this.dockEl);

    this.bindKeys();
    this.applyLLM(this.loadLLMConfig());
    window.addEventListener('resize', () => this.resize());
  }

  private buildTouchDock(): HTMLElement {
    const dock = document.createElement('div');
    dock.className = 'touch-dock';
    dock.innerHTML = `
      <button type="button" data-act="pause" title="Pause / Resume">Pause</button>
      <span class="sep"></span>
      <button type="button" data-speed="1">1×</button>
      <button type="button" data-speed="5">5×</button>
      <button type="button" data-speed="10">10×</button>
      <button type="button" data-speed="20">20×</button>
      <span class="sep"></span>
      <button type="button" data-act="mode" title="Toggle 1-finger Orbit / Pan">Orbit</button>
      <button type="button" data-act="camp" title="Center camera on camp">Camp</button>
      <button type="button" data-act="follow" title="Follow selected villager">Follow</button>
      <span class="sep"></span>
      <button type="button" data-act="gfx" title="3D Graphics &amp; Textures">Gfx</button>
      <button type="button" data-act="ai" title="AI Brain Settings">AI</button>
    `;
    dock.addEventListener('pointerdown', (e) => e.stopPropagation());
    dock.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button');
      if (!btn) return;
      const spd = btn.dataset.speed;
      if (spd) {
        this.sim.clock.setSpeed(Number(spd) as 1 | 5 | 10 | 20);
        this.syncDock();
        return;
      }
      switch (btn.dataset.act) {
        case 'pause':
          this.sim.clock.togglePause();
          this.toast(this.sim.clock.paused ? 'paused' : 'resumed');
          break;
        case 'mode':
          this.touchMode = this.touchMode === 'rotate' ? 'pan' : 'rotate';
          this.view3d.setTouchMode(this.touchMode);
          this.toast(`Touch/Drag: ${this.touchMode === 'rotate' ? 'Orbit 3D' : 'Pan Map'}`);
          break;
        case 'camp':
          this.followId = null;
          this.view3d.centerOnCamp();
          this.toast('Camera centered on village');
          break;
        case 'follow':
          if (this.selectedAgent && this.selectedAgent.alive) {
            this.followId = this.followId === this.selectedAgent.id ? null : this.selectedAgent.id;
            this.toast(this.followId === null ? 'camera released' : `following ${this.selectedAgent.name}`);
          } else {
            this.toast('Tap a villager first to follow');
          }
          break;
        case 'gfx':
          this.gfxPanel.toggle();
          break;
        case 'ai':
          this.showLLMSettings();
          break;
      }
      this.syncDock();
    });
    return dock;
  }

  private syncDock(): void {
    if (!this.dockEl) return;
    const pBtn = this.dockEl.querySelector<HTMLButtonElement>('[data-act="pause"]');
    if (pBtn) {
      pBtn.textContent = this.sim.clock.paused ? 'Play' : 'Pause';
      pBtn.classList.toggle('is-active', this.sim.clock.paused);
    }
    this.dockEl.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(b => {
      b.classList.toggle('is-active', Number(b.dataset.speed) === this.sim.clock.speed);
    });
    const mBtn = this.dockEl.querySelector<HTMLButtonElement>('[data-act="mode"]');
    if (mBtn) {
      mBtn.textContent = this.touchMode === 'rotate' ? 'Orbit' : 'Pan';
      mBtn.classList.toggle('is-active', this.touchMode === 'rotate');
    }
    const fBtn = this.dockEl.querySelector<HTMLButtonElement>('[data-act="follow"]');
    if (fBtn) fBtn.classList.toggle('is-active', this.followId !== null);
  }

  // ------------------------------------------------------------------ input

  private bindKeys(): void {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.key.toLowerCase());
      switch (e.key) {
        case ' ':
          e.preventDefault();
          this.sim.clock.togglePause();
          this.toast(this.sim.clock.paused ? 'paused' : 'resumed');
          break;
        case 'Escape':
          this.selectedAgent = null;
          this.selectedBuilding = null;
          this.followId = null;
          this.inspector.style.display = 'none';
          break;
        case 'f': case 'F': {
          if (this.selectedAgent) {
            this.followId = this.followId === this.selectedAgent.id ? null : this.selectedAgent.id;
            this.toast(this.followId === null ? 'camera released' : `following ${this.selectedAgent.name}`);
          }
          break;
        }
        case 'g': case 'G':
          this.gfxPanel.toggle();
          break;
        case 'l': case 'L':
          this.showLLMSettings();
          break;
        case '1': this.sim.clock.setSpeed(1); break;
        case '2': this.sim.clock.setSpeed(5); break;
        case '3': this.sim.clock.setSpeed(10); break;
        case '4': this.sim.clock.setSpeed(20); break;
      }
      this.syncDock();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
    this.syncDock();
  }

  resize(): void {
    this.hud.width = window.innerWidth;
    this.hud.height = window.innerHeight;
  }

  toast(msg: string): void {
    this.toasts.push({ msg, until: performance.now() + 3200 });
    if (this.toasts.length > 4) this.toasts.shift();
  }

  // -------------------------------------------------------------------- HUD

  draw(): void {
    const g = this.hudCtx;
    const w = this.hud.width, h = this.hud.height;
    g.clearRect(0, 0, w, h);
    this.drawStatsBar(g, w);
    this.drawTicker(g, w, h);
    this.drawToasts(g, w, h);
    this.drawMinimap(g, w, h);
    if (this.sim.clock.paused) this.drawPauseOverlay(g, w, h);
    if (performance.now() - this.lastInspectorUpdate > 500) {
      this.updateInspector(false);
    }
  }

  private drawStatsBar(g: CanvasRenderingContext2D, w: number): void {
    const s = this.sim.stats;
    const c = this.sim.clock;
    const narrow = w < 680;
    g.fillStyle = 'rgba(10,14,20,0.85)';
    g.fillRect(0, 0, w, narrow ? 44 : 38);
    g.fillStyle = '#cfe8ff';
    if (narrow) {
      g.font = '600 11.5px system-ui, sans-serif';
      const l1 = `${c.timeLabel} · ${s.era.toUpperCase()} · Pop ${s.population} · Bld ${s.buildings} · ${c.paused ? 'PAUSED' : `${c.speed}x`}`;
      const l2 = `Teams ${s.teams} · Trades ${s.tradesToday} · Credits ${s.totalCredits.toFixed(0)} · Energy ${s.avgEnergy.toFixed(0)}%`;
      g.fillText(l1, 10, 17);
      g.fillStyle = '#9ab8d0';
      g.font = '11px system-ui, sans-serif';
      g.fillText(l2, 10, 35);
      return;
    }
    g.font = '13px system-ui, sans-serif';
    const line = `${c.timeLabel} | ${s.era} era | pop ${s.population} (born ${s.births}, died ${s.deaths})`
      + ` | bld ${s.buildings} | teams ${s.teams} | trades ${s.tradesToday} | thefts ${s.theftsToday}`
      + ` | credits ${s.totalCredits.toFixed(0)} | energy ${s.avgEnergy.toFixed(0)} | hunger ${s.avgHunger.toFixed(0)}`
      + ` | ${c.paused ? 'PAUSED' : `${c.speed}x`} | L=AI G=graphics F=follow 1-4=speed space=pause`;
    g.fillText(line, 12, 24);
  }

  private drawTicker(g: CanvasRenderingContext2D, w: number, h: number): void {
    g.fillStyle = 'rgba(10,14,20,0.74)';
    g.fillRect(0, h - 66, w, 66);
    g.font = '12px system-ui, sans-serif';
    const evts: SimEvent[] = this.sim.events.slice(-4);
    const maxChars = Math.max(42, Math.floor((w - 24) / 6.5));
    evts.forEach((e, i) => {
      g.fillStyle = e.severity === 'critical' ? '#ff7f7f'
        : e.severity === 'warning' ? '#ffcc55'
          : e.severity === 'notice' ? '#7fe8c0' : '#9ab8d0';
      g.fillText(e.text.slice(0, maxChars), 12, h - 48 + i * 15);
    });
  }

  private drawToasts(g: CanvasRenderingContext2D, w: number, h: number): void {
    const now = performance.now();
    this.toasts = this.toasts.filter(t => t.until > now);
    g.font = '13px system-ui, sans-serif';
    g.textAlign = 'center';
    this.toasts.forEach((t, i) => {
      g.fillStyle = 'rgba(10,14,20,0.85)';
      const tw = Math.min(w - 24, g.measureText(t.msg).width + 28);
      g.fillRect(w / 2 - tw / 2, h - 144 - i * 30, tw, 24);
      g.fillStyle = '#ffe6c0';
      g.fillText(t.msg, w / 2, h - 128 - i * 30);
    });
    g.textAlign = 'left';
  }

  private drawMinimap(g: CanvasRenderingContext2D, w: number, h: number): void {
    const narrow = w < 680;
    const size = narrow ? 96 : 148;
    const x0 = w - size - (narrow ? 10 : 14), y0 = narrow ? 54 : 52;
    const world = 200;
    const toMap = (x: number, y: number): [number, number] =>
      [x0 + (x + world / 2) / world * size, y0 + (y + world / 2) / world * size];

    g.fillStyle = 'rgba(10,14,20,0.78)';
    g.fillRect(x0 - 4, y0 - 4, size + 8, size + 8);
    // river/lake
    g.fillStyle = '#2c4a66';
    for (let i = 0; i < this.sim.world.water.length; i += 3) {
      if (this.sim.world.water[i]!) {
        const cx = i % 200, cz = Math.floor(i / 200);
        g.fillRect(x0 + cx / world * size, y0 + cz / world * size, 1.2, 1.2);
      }
    }
    // buildings
    for (const b of this.sim.buildings.buildings.values()) {
      const [bx, by] = toMap(b.x, b.y);
      g.fillStyle = b.built && !b.ruined ? '#c9a06a' : '#6a5a45';
      g.fillRect(bx - 1.5, by - 1.5, 3, 3);
    }
    // agents
    for (const a of this.sim.agents) {
      if (!a.alive) continue;
      const [ax, ay] = toMap(a.pos.x, a.pos.y);
      g.fillStyle = this.followId === a.id ? '#ffffff'
        : ROLE_COLORS[a.roleLabel] ?? '#b0b0a0';
      g.fillRect(ax - 1, ay - 1, 2.4, 2.4);
    }
    // camera
    const [cx, cy] = toMap(this.camInfo.x, this.camInfo.z);
    const r = Math.max(4, 260 / this.camInfo.zoom * 0.1);
    g.strokeStyle = 'rgba(255,230,192,0.85)';
    g.lineWidth = 1;
    g.strokeRect(cx - r / 2, cy - r / 2, r, r);
    void h;
  }

  private drawPauseOverlay(g: CanvasRenderingContext2D, w: number, h: number): void {
    g.fillStyle = 'rgba(10,14,20,0.35)';
    g.fillRect(0, 38, w, h - 104);
    g.fillStyle = '#cfe8ff';
    g.font = 'bold 20px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText('PAUSED — tap ▶ or press space', w / 2, 90);
    g.textAlign = 'left';
  }

  // --------------------------------------------------------------- inspector

  private buildInspector(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'panel inspector';
    el.style.display = 'none';
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('#insp-close')) {
        this.selectedAgent = null;
        this.selectedBuilding = null;
        this.followId = null;
        el.style.display = 'none';
        this.syncDock();
      }
    });
    return el;
  }

  private updateInspector(force: boolean): void {
    this.lastInspectorUpdate = performance.now();
    const el = this.inspector;
    const a = this.selectedAgent;
    if (!a || !a.alive) {
      if (!this.selectedBuilding) { el.style.display = 'none'; return; }
    }
    if (!force && el.style.display === 'none') return;
    el.style.display = 'flex';
    const closeBtn = `<button class="btn" id="insp-close" style="padding:2px 8px">×</button>`;
    if (this.selectedBuilding && !a) {
      const b = this.selectedBuilding;
      el.innerHTML = `
        <div class="row" style="justify-content:space-between;align-items:center">
          <h3>${b.ruined ? 'Ruin' : b.built ? '' : 'Under construction — '}${b.type.replace('_', ' ')}</h3>
          ${closeBtn}
        </div>
        <div class="hint">built by villager #${b.owner} · storage ${Object.entries(b.storage).map(([k, v]) => `${k} ${v}`).join(', ') || 'empty'}</div>`;
      return;
    }
    if (!a) return;
    const inv = Object.entries(a.inventory).map(([k, v]) => `${k} ${v}`).join(', ') || 'empty';
    const act = a.activity ? `${a.activity.kind}${a.activity.x !== undefined && a.activity.y !== undefined ? ` → (${Math.round(a.activity.x)}, ${Math.round(a.activity.y)})` : ''}` : 'thinking…';
    const team = a.teamId === null ? 'none' : `team ${a.teamId}`;
    el.innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:center">
        <h3>${a.name} <span style="color:${ROLE_COLORS[a.roleLabel] ?? '#b0b0a0'}">${a.roleLabel}</span></h3>
        ${closeBtn}
      </div>
      <div class="hint">age ${Math.floor(a.ageDays(this.sim.clock.tick))}/${a.lifespanDays}d · ${team} · brain ${a.brain.id}</div>
      <table>
        <tr><td>energy</td><td>${a.energy.toFixed(0)}</td><td>credits</td><td>${a.credits.toFixed(1)}</td></tr>
        <tr><td>hunger</td><td>${a.hunger.toFixed(0)}</td><td>thirst</td><td>${a.thirst.toFixed(0)}</td></tr>
      </table>
      <div class="hint">activity: ${act}</div>
      <div class="hint">carrying: ${inv}</div>
      <div class="hint">plan: ${a.directive.role} · ${a.directive.notes ?? ''}</div>`;
  }

  // ------------------------------------------------------------- LLM settings

  loadLLMConfig(): LLMConfig {
    try {
      const raw = localStorage.getItem(LLM_STORE_KEY);
      if (raw) return { ...DEFAULT_LLM_CONFIG, ...(JSON.parse(raw) as LLMConfig) };
    } catch { /* fresh */ }
    return { ...DEFAULT_LLM_CONFIG };
  }

  /** Wire LLM-backed brains onto the covered agents (rule brains otherwise). */
  applyLLM(cfg: LLMConfig): void {
    const covered = cfg.enabled && cfg.coverage !== 'off';
    const queue = new LLMQueue(cfg);
    let n = 0;
    for (const a of this.sim.agents) {
      if (!a.alive) continue;
      const wants = covered && (cfg.coverage === 'all' || (typeof cfg.coverage === 'number' && a.id <= cfg.coverage));
      if (wants && a.brain.id !== 'llm-adapter') {
        a.brain = new LLMBrainAdapter(
          { tick: this.sim.clock.tick, hour: this.sim.clock.hour(), season: this.sim.clock.season() },
          queue,
          a
        );
        n++;
      } else if (!wants && a.brain.id === 'llm-adapter') {
        a.brain = new UtilityGOAPBrain();
      }
    }
    this.sim.stats.llm = covered ? `${n} agents (${cfg.provider})` : 'off';
    if (covered) this.toast(`LLM brains attached: ${n}`);
  }

  showLLMSettings(): void {
    const prev = document.querySelector('.llm-settings');
    if (prev) prev.remove();
    const cfg = this.loadLLMConfig();
    const box = document.createElement('div');
    box.className = 'panel llm-settings';
    box.innerHTML = `
      <h3>AI Brains (strategic layer)</h3>
      <div class="hint">Ollama / any OpenAI-compatible API / in-browser GGUF. Tactics stay local; the LLM only plans. Offline or slow models silently fall back to rules.</div>
      <label><input type="checkbox" id="llm-on" ${cfg.enabled ? 'checked' : ''} style="width:auto"> enable LLM brains</label>
      <label>provider
        <select id="llm-provider">
          <option value="ollama" ${cfg.provider === 'ollama' ? 'selected' : ''}>Ollama (local)</option>
          <option value="openai" ${cfg.provider === 'openai' ? 'selected' : ''}>OpenAI-compatible API</option>
          <option value="local" ${cfg.provider === 'local' ? 'selected' : ''}>GGUF in browser (wllama)</option>
        </select></label>
      <label>base URL <input id="llm-url" value="${cfg.baseUrl}" placeholder="http://localhost:11434"></label>
      <label>API key <input id="llm-key" value="${cfg.apiKey}" placeholder="sk-..."></label>
      <label>model <input id="llm-model" value="${cfg.model}" placeholder="qwen2.5:7b"></label>
      <label>coverage
        <select id="llm-cov">
          <option value="all" ${cfg.coverage === 'all' ? 'selected' : ''}>all agents</option>
          <option value="8" ${cfg.coverage === 8 ? 'selected' : ''}>first 8 (fast PCs)</option>
          <option value="4" ${cfg.coverage === 4 ? 'selected' : ''}>first 4</option>
          <option value="off" ${cfg.coverage === 'off' ? 'selected' : ''}>off</option>
        </select></label>
      <div class="row">
        <button class="btn" id="llm-save">Apply</button>
        <button class="btn" id="llm-test">Test</button>
        <button class="btn" id="llm-close">Close</button>
      </div>
      <div class="hint" id="llm-status"></div>`;
    this.root.appendChild(box);

    const status = box.querySelector<HTMLElement>('#llm-status')!;
    box.querySelector('#llm-close')!.addEventListener('click', () => box.remove());
    box.querySelector('#llm-test')!.addEventListener('click', async () => {
      status.textContent = 'testing…';
      const q = new LLMQueue(this.readLLMForm(box));
      const r = await q.test();
      status.textContent = r.ok ? `ok — ${r.msg}` : r.msg;
    });
    box.querySelector('#llm-save')!.addEventListener('click', () => {
      const c = this.readLLMForm(box);
      localStorage.setItem(LLM_STORE_KEY, JSON.stringify(c));
      this.applyLLM(c);
      box.remove();
    });
  }

  private readLLMForm(box: HTMLElement): LLMConfig {
    const val = <T extends HTMLElement>(id: string): T => box.querySelector(id) as T;
    const covRaw = val<HTMLSelectElement>('#llm-cov').value;
    const coverage: LLMConfig['coverage'] = covRaw === 'all' || covRaw === 'off' ? covRaw : Number(covRaw);
    return {
      enabled: val<HTMLInputElement>('#llm-on').checked,
      provider: val<HTMLSelectElement>('#llm-provider').value as LLMConfig['provider'],
      baseUrl: val<HTMLInputElement>('#llm-url').value.trim(),
      apiKey: val<HTMLInputElement>('#llm-key').value.trim(),
      model: val<HTMLInputElement>('#llm-model').value.trim(),
      temperature: 0.6,
      coverage
    };
  }
}
