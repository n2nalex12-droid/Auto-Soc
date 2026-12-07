/**
 * TextureSlots: the bridge between Canva designs and the 3D world.
 *
 * A "slot" is one material surface of the 3D renderer (terrain ground, water,
 * tree canopy, wood, stone, agent tunics, sky dome). Any image can fill a
 * slot; the intended workflow is: design something on canva.com, export it as
 * PNG, then either
 *   a) click "Use Canva PNG" in the in-game Graphics panel, or
 *   b) drop it into public/textures/<slot>.png (auto-loaded on every boot).
 *
 * This module is deliberately free of three.js so the settings UI can live in
 * the lightweight main bundle; the 3D renderer converts images to textures.
 */
export type SlotId = 'ground' | 'water' | 'canopy' | 'wood' | 'stone' | 'tunic' | 'sky';

export interface SlotDef {
  id: SlotId;
  label: string;
  hint: string;
  repeat: number;
}

export const SLOT_DEFS: SlotDef[] = [
  { id: 'ground', label: 'Terrain Ground', hint: 'tiled over the whole valley, tinted by biome colors', repeat: 64 },
  { id: 'water', label: 'Water Surface', hint: 'river + lake surface', repeat: 24 },
  { id: 'canopy', label: 'Tree Canopy', hint: 'forest treetops (plain green when empty)', repeat: 3 },
  { id: 'wood', label: 'Wood / Buildings', hint: 'huts, walls, benches, boards', repeat: 2 },
  { id: 'stone', label: 'Stone', hint: 'boulders, stone walls, plaza, vault', repeat: 2 },
  { id: 'tunic', label: 'Agent Tunics', hint: 'agent bodies, tinted by emergent role', repeat: 1 },
  { id: 'sky', label: 'Sky Dome', hint: 'stretched around the horizon', repeat: 1 }
];

export type SlotSource = 'default' | 'canva' | 'folder';

export interface SlotState {
  image: HTMLImageElement | null;
  source: SlotSource;
  name: string;
  thumb: string | null;
  dataUrl: string | null;
}

type SlotListener = (slot: SlotId) => void;

const STORE_KEY = 'zts.gfx.textures';
const FOLDER_EXTS = ['png', 'jpg', 'jpeg', 'webp'];
/** Keep localStorage well under its 5 MB budget. */
const PERSIST_BUDGET = 3_000_000;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = src;
  });
}

function makeThumb(img: HTMLImageElement): string {
  const c = document.createElement('canvas');
  c.width = c.height = 48;
  const g = c.getContext('2d');
  if (!g) return '';
  g.drawImage(img, 0, 0, 48, 48);
  return c.toDataURL('image/png');
}

class TextureSlotStore {
  private states = new Map<SlotId, SlotState>();
  private listeners: SlotListener[] = [];

  constructor() {
    for (const d of SLOT_DEFS) {
      this.states.set(d.id, { image: null, source: 'default', name: '', thumb: null, dataUrl: null });
    }
  }

  get(slot: SlotId): SlotState {
    return this.states.get(slot) ?? { image: null, source: 'default', name: '', thumb: null, dataUrl: null };
  }

  onChange(cb: SlotListener): void {
    this.listeners.push(cb);
  }

  private notify(slot: SlotId): void {
    for (const cb of this.listeners) cb(slot);
  }

  /** User picked an image file (e.g. a Canva PNG export) in the panel. */
  async setFromFile(slot: SlotId, file: File): Promise<boolean> {
    if (!file.type.startsWith('image/')) return false;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('read failed'));
      r.readAsDataURL(file);
    });
    try {
      const img = await loadImage(dataUrl);
      this.apply(slot, img, 'canva', file.name, makeThumb(img), dataUrl);
      this.persist();
      return true;
    } catch {
      return false;
    }
  }

  async setFromDataUrl(slot: SlotId, dataUrl: string, name: string): Promise<void> {
    try {
      const img = await loadImage(dataUrl);
      this.apply(slot, img, 'canva', name, makeThumb(img), dataUrl);
    } catch { /* ignore corrupt persisted data */ }
  }

  private async setFromUrl(slot: SlotId, url: string): Promise<boolean> {
    try {
      const img = await loadImage(url);
      this.apply(slot, img, 'folder', url, makeThumb(img), null);
      return true;
    } catch {
      return false;
    }
  }

  private apply(slot: SlotId, image: HTMLImageElement, source: SlotSource, name: string, thumb: string, dataUrl: string | null): void {
    const st = this.states.get(slot);
    if (!st) return;
    st.image = image; st.source = source; st.name = name; st.thumb = thumb;
    st.dataUrl = source === 'canva' ? dataUrl : null;
    this.notify(slot);
  }

  clear(slot: SlotId): void {
    const st = this.states.get(slot);
    if (!st) return;
    st.image = null; st.source = 'default'; st.name = ''; st.thumb = null; st.dataUrl = null;
    this.notify(slot);
    this.persist();
  }

  /** Restore user-picked images + scan public/textures on boot. */
  async restore(): Promise<void> {
    let saved: Record<string, { dataUrl?: string; name?: string }> = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as typeof saved;
    } catch { /* fresh start */ }
    const jobs: Promise<void>[] = [];
    for (const d of SLOT_DEFS) {
      const entry = saved[d.id];
      if (entry?.dataUrl) jobs.push(this.setFromDataUrl(d.id, entry.dataUrl, entry.name ?? 'saved image'));
    }
    await Promise.all(jobs);
    await this.scanFolder();
  }

  /** Look for public/textures/<slot>.<png|jpg|webp>; fills only empty slots. */
  async scanFolder(): Promise<SlotId[]> {
    const loaded: SlotId[] = [];
    for (const d of SLOT_DEFS) {
      if (this.get(d.id).source === 'canva') continue; // explicit choice wins
      for (const ext of FOLDER_EXTS) {
        const url = `textures/${d.id}.${ext}`;
        try {
          const res = await fetch(url);
          if (res.ok && (res.headers.get('content-type') ?? '').startsWith('image')) {
            const ok = await this.setFromUrl(d.id, url);
            if (ok) { loaded.push(d.id); break; }
          }
        } catch { /* no folder file - fine */ }
      }
    }
    return loaded;
  }

  /** Persist full dataUrls of user-picked images while under the size budget. */
  private persist(): void {
    const out: Record<string, { dataUrl?: string; name?: string }> = {};
    let budget = PERSIST_BUDGET;
    for (const d of SLOT_DEFS) {
      const st = this.get(d.id);
      if (st.source === 'canva' && st.dataUrl && st.dataUrl.length < budget) {
        out[d.id] = { dataUrl: st.dataUrl, name: st.name };
        budget -= st.dataUrl.length;
      }
    }
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(out));
    } catch { /* quota - textures stay for this session only */ }
  }
}

export const textureSlots = new TextureSlotStore();

/** Quality switches shared between the Graphics panel and the renderer. */
export interface GfxQualityState {
  shadows: boolean;
  pixelCap: number;
}

type QualityListener = () => void;

class QualityStore implements GfxQualityState {
  shadows = true;
  pixelCap = 2;
  private listeners: QualityListener[] = [];

  set(patch: Partial<GfxQualityState>): void {
    if (patch.shadows !== undefined) this.shadows = patch.shadows;
    if (patch.pixelCap !== undefined) this.pixelCap = patch.pixelCap;
    for (const cb of this.listeners) cb();
  }

  onChange(cb: QualityListener): void {
    this.listeners.push(cb);
  }
}

export const gfxQuality = new QualityStore();
