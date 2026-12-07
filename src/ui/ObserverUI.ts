/**
 * ObserverUI — read-only god view: HUD, event ticker, camera input.
 * The observer NEVER controls agents (zero-player rule).
 */
import { Game } from '../engine/Game';
import { Renderer } from '../render/Renderer';
import { showLLMSettings } from '../llm/LLMBrain';
import { Agent } from '../agents/Agent';

export class ObserverUI {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private renderer = new Renderer();
  private game: Game;
  private keys = new Set<string>();

  constructor(canvas: HTMLCanvasElement, game: Game) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.game = game;
    this.bindInput();
  }

  private bindInput(): void {
    const c = this.canvas;
    let dragging = false, lastX = 0, lastY = 0;
    const down = (x: number, y: number) => { dragging = true; lastX = x; lastY = y; };
    const move = (x: number, y: number) => {
      if (!dragging) return;
      const px = 32 * this.renderer.zoom;
      this.renderer.camX -= (x - lastX) / px;
      this.renderer.camY -= (y - lastY) / px;
      lastX = x; lastY = y;
    };
    c.addEventListener('mousedown', e => down(e.clientX, e.clientY));
    window.addEventListener('mousemove', e => move(e.clientX, e.clientY));
    window.addEventListener('mouseup', () => dragging = false);
    c.addEventListener('touchstart', e => { const t = e.touches[0]; down(t.clientX, t.clientY); });
    c.addEventListener('touchmove', e => { const t = e.touches[0]; move(t.clientX, t.clientY); }, { passive: true });
    c.addEventListener('touchend', () => dragging = false);

    c.addEventListener('wheel', e => {
      e.preventDefault();
      this.renderer.zoom = Math.max(0.3, Math.min(6, this.renderer.zoom * (e.deltaY < 0 ? 1.12 : 0.89)));
    }, { passive: false });

    c.addEventListener('click', e => {
      const rect = c.getBoundingClientRect();
      const [wx, wy] = this.renderer.screenToWorld(e.clientX - rect.left, e.clientY - rect.top, c.width, c.height);
      let best: Agent | null = null, bestD = 4;
      for (const a of this.game.agents) {
        if (!a.alive) continue;
        const d = Math.hypot(a.x - wx, a.y - wy);
        if (d < bestD) { bestD = d; best = a; }
      }
      this.renderer.selectedAgent = best?.id ?? null;
    });

    window.addEventListener('keydown', e => {
      this.keys.add(e.key);
      if (e.key === ' ') { e.preventDefault(); this.game.time.cycleSpeed(); }
      if (e.key === 'l' || e.key === 'L') showLLMSettings(document.body, () => location.reload());
      if (e.key === 'Escape') this.renderer.selectedAgent = null;
      const sp: Record<string, number> = { '1': 1, '2': 5, '3': 10, '4': 20 };
      if (sp[e.key]) this.game.time.setSpeed(sp[e.key] as any);
    });
    window.addEventListener('keyup', e => this.keys.delete(e.key));
  }

  resize(): void {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  draw(): void {
    const g = this.game, t = g.time.state;
    this.renderer.render(this.ctx, this.canvas.width, this.canvas.height,
      g.world, g.agents, g.buildings, t.daylight, t.tick, g);
    this.drawHud();
  }

  private drawHud(): void {
    const ctx = this.ctx, g = this.game, s = g.stats;
    ctx.fillStyle = 'rgba(10,14,20,0.85)';
    ctx.fillRect(0, 0, this.canvas.width, 38);
    ctx.fillStyle = '#cfe8ff';
    ctx.font = '13px system-ui';
    ctx.fillText(
      `${g.time.timeLabel} | ${g.era} era | pop ${s.population} | bld ${s.buildings} | alliances ${s.alliances} | trades ${s.tradesToday} | thefts ${s.theftsToday} | deaths ${s.deaths.starvation + s.deaths.tax + s.deaths.age} | avg trust ${s.avgTrust.toFixed(0)} | ${g.time.speed}x | ${g.perf.label} | L=AI settings`,
      12, 24);
    // event ticker
    ctx.fillStyle = 'rgba(10,14,20,0.7)';
    ctx.fillRect(0, this.canvas.height - 66, this.canvas.width, 66);
    ctx.font = '12px system-ui';
    const evts = g.events.slice(-4);
    evts.forEach((e, i) => {
      ctx.fillStyle = e.severity === 'critical' ? '#ff7f7f' : e.severity === 'warning' ? '#ffcc55'
        : e.severity === 'notice' ? '#7fe8c0' : '#9ab8d0';
      ctx.fillText(e.text.slice(0, 110), 12, this.canvas.height - 48 + i * 15);
    });
  }
}
