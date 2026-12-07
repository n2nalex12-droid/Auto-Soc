/**
 * Renderer — canvas 2.5D god-view. Canva-3D assets drop into
 * public/assets/canva/ (PNG exports); while missing, colored fallbacks render.
 */
import { WorldEngine, biomeColor } from '../systems/WorldEngine';
import { Agent } from '../agents/Agent';
import { BuildingSystem } from '../systems/BuildingSystem';
import { Game } from '../engine/Game';
import { GRID, PX_PER_M } from '../engine/constants';

interface CanvaAsset { id: string; url: string; w: number; h: number; shadow: boolean; sway?: boolean }

export const CANVA_MANIFEST: CanvaAsset[] = [
  { id: 'tree', url: 'assets/canva/tree.png', w: 3, h: 4.5, shadow: true, sway: true },
  { id: 'rock', url: 'assets/canva/rock.png', w: 2, h: 1.2, shadow: true },
  { id: 'bld-shelter', url: 'assets/canva/bld-shelter.png', w: 4, h: 3, shadow: true },
  { id: 'bld-storehouse', url: 'assets/canva/bld-storehouse.png', w: 5, h: 3.5, shadow: true },
  { id: 'bld-market', url: 'assets/canva/bld-market.png', w: 6, h: 4, shadow: true },
  { id: 'agent', url: 'assets/canva/agent.png', w: 0.8, h: 1.7, shadow: true }
];

export class Renderer {
  private images = new Map<string, HTMLImageElement>();
  camX = GRID / 2; camY = GRID / 2;
  zoom = 1.5;
  private lastPaintTerrainAt = { x: -9999, y: -9999 };

  preload(onDone: () => void): void {
    let left = CANVA_MANIFEST.length;
    if (left === 0) { onDone(); return; }
    for (const a of CANVA_MANIFEST) {
      const img = new Image();
      img.onload = img.onerror = () => { if (--left === 0) onDone(); };
      img.src = a.url;
      this.images.set(a.id, img);
    }
  }

  worldToScreen(x: number, y: number, cw: number, ch: number): [number, number] {
    return [cw / 2 + (x - this.camX) * PX_PER_M * this.zoom, ch / 2 + (y - this.camY) * PX_PER_M * this.zoom];
  }

  screenToWorld(sx: number, sy: number, cw: number, ch: number): [number, number] {
    return [(sx - cw / 2) / (PX_PER_M * this.zoom) + this.camX, (sy - ch / 2) / (PX_PER_M * this.zoom) + this.camY];
  }

  render(ctx: CanvasRenderingContext2D, cw: number, ch: number, world: WorldEngine,
    agents: Agent[], buildings: BuildingSystem, daylight: number, tick: number, game: Game): void {
    ctx.fillStyle = '#0a0d12';
    ctx.fillRect(0, 0, cw, ch);
    const px = PX_PER_M * this.zoom;
    const viewM = { w: cw / px, h: ch / px };
    const x0 = Math.max(0, Math.floor(this.camX - viewM.w / 2) - 2);
    const x1 = Math.min(GRID, Math.ceil(this.camX + viewM.w / 2) + 2);
    const y0 = Math.max(0, Math.floor(this.camY - viewM.h / 2) - 2);
    const y1 = Math.min(GRID, Math.ceil(this.camY + viewM.h / 2) + 2);

    // terrain
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const t = world.grid[y * GRID + x];
        const [sx, sy] = this.worldToScreen(x, y, cw, ch);
        ctx.fillStyle = biomeColor[t.biome];
        ctx.fillRect(sx, sy, px + 1, px + 1);
        // resource marks
        if (t.resource && this.zoom > 0.6) {
          ctx.fillStyle = 'rgba(255,255,255,0.15)';
          ctx.fillRect(sx + px * 0.3, sy + px * 0.3, px * 0.4, px * 0.4);
        }
      }
    }

    // buildings (pseudo-3D: body + roof + shadow)
    for (const b of buildings.buildings.values()) {
      if (b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) continue;
      const [sx, sy] = this.worldToScreen(b.x, b.y, cw, ch);
      const w = px * 3, h = px * 2.2;
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath(); ctx.ellipse(sx, sy + h * 0.4, w * 0.45, h * 0.2, 0, 0, Math.PI * 2); ctx.fill();
      const img = this.images.get(`bld-${b.kind === 'shelter' ? 'shelter' : b.kind === 'storehouse' ? 'storehouse' : b.kind === 'market' ? 'market' : 'shelter'}`);
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, sx - w / 2, sy - h, w, h);
      } else {
        ctx.fillStyle = b.progress < 1 ? '#5a4a35' : '#8a6d4a';
        ctx.fillRect(sx - w / 2, sy - h * 0.8, w, h * 0.8);
        ctx.fillStyle = b.progress < 1 ? '#3a3025' : '#6d4a2f';
        ctx.beginPath(); ctx.moveTo(sx - w / 2, sy - h * 0.8); ctx.lineTo(sx, sy - h * 1.1); ctx.lineTo(sx + w / 2, sy - h * 0.8); ctx.fill();
        if (b.progress < 1) {
          ctx.fillStyle = '#ffcc55';
          ctx.fillRect(sx - w / 2, sy - h * 0.8 - 4, w * b.progress, 4);
        }
      }
    }

    // trees on forest tiles (sampled for perf)
    if (this.zoom > 0.8) {
      for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
        const t = world.grid[y * GRID + x];
        if (t.biome !== 'forest') continue;
        const [sx, sy] = this.worldToScreen(x, y, cw, ch);
        const img = this.images.get('tree');
        if (img && img.complete && img.naturalWidth > 0) {
          const sway = Math.sin(tick * 0.05 + x) * 0.04;
          ctx.save(); ctx.translate(sx, sy); ctx.rotate(sway);
          ctx.drawImage(img, -px * 0.8, -px * 3.2, px * 1.6, px * 3.4);
          ctx.restore();
        } else {
          ctx.fillStyle = '#2e5428';
          ctx.beginPath(); ctx.arc(sx, sy - px, px * 0.7, 0, Math.PI * 2); ctx.fill();
        }
      }
    }

    // agents
    for (const a of agents) {
      if (!a.alive || a.x < x0 || a.x > x1 || a.y < y0 || a.y > y1) continue;
      const [sx, sy] = this.worldToScreen(a.x, a.y, cw, ch);
      const color = a.allianceId != null ? '#ffd27f' : '#e8f4ff';
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.ellipse(sx, sy, px * 0.35, px * 0.12, 0, 0, Math.PI * 2); ctx.fill();
      const img = this.images.get('agent');
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, sx - px * 0.3, sy - px * 1.3, px * 0.6, px * 1.3);
      } else {
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(sx, sy - px * 0.5, px * 0.28, 0, Math.PI * 2); ctx.fill();
      }
      if (this.selectedAgent === a.id) {
        ctx.strokeStyle = '#00ffcc'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(sx, sy - px * 0.5, px * 0.55, 0, Math.PI * 2); ctx.stroke();
        this.drawInfoCard(ctx, a, sx + 16, sy - 90, game);
      }
    }

    // night overlay
    if (daylight < 0.5) {
      ctx.fillStyle = `rgba(8,12,30,${(0.5 - daylight) * 0.9})`;
      ctx.fillRect(0, 0, cw, ch);
    }
    // world boundary
    const [bx, by] = this.worldToScreen(0, 0, cw, ch);
    ctx.strokeStyle = 'rgba(200,180,255,0.4)'; ctx.lineWidth = 3;
    ctx.strokeRect(bx, by, GRID * px, GRID * px);
    void this.lastPaintTerrainAt;
  }

  selectedAgent: number | null = null;

  private drawInfoCard(ctx: CanvasRenderingContext2D, a: Agent, x: number, y: number, game: Game): void {
    const lines = [
      `${a.name} · age ${Math.floor(a.ageDays / 48)} · ${a.currentTask?.label ?? 'idle'}`,
      `HP ${a.health.toFixed(0)} · credits ${a.credits.toFixed(1)}`,
      `food ${a.needs.food.toFixed(0)} · water ${a.needs.water.toFixed(0)} · rest ${a.needs.rest.toFixed(0)}`,
      `inventory: ${Object.entries(a.inventory).filter(([, v]) => (v as number) > 0).map(([k, v]) => `${k}×${v}`).join(' ') || 'empty'}`,
      `alliance: ${a.allianceId ? 'yes' : 'none'} · skills: foraging ${a.skills.foraging.toFixed(0)}, building ${a.skills.building.toFixed(0)}`,
      `era ${game.era}`
    ];
    ctx.fillStyle = 'rgba(10,14,20,0.92)';
    ctx.strokeStyle = '#3a6ea5';
    const w = 240, h = 20 + lines.length * 15;
    ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = '#cfe8ff'; ctx.font = '11px system-ui';
    lines.forEach((l, i) => ctx.fillText(l, x + 8, y + 18 + i * 15));
  }
}
