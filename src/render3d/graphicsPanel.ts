/**
 * GraphicsPanel: in-game UI for the 3D renderer's Canva texture pipeline
 * and quality settings. Workflow: design on canva.com, download as PNG,
 * click "Use file" on any surface slot - or drop exports into
 * public/textures/<slot>.png for automatic loading. No Canva account
 * connection is required; any image file works.
 */
import { SLOT_DEFS, textureSlots, gfxQuality, type SlotId } from './textures';

const SLOT_ICON: Record<SlotId, string> = {
  ground: 'ground', water: 'water', canopy: 'canopy', wood: 'wood',
  stone: 'stone', tunic: 'tunic', sky: 'sky'
};

export class GraphicsPanel {
  private box: HTMLElement;
  private rows = new Map<SlotId, { prev: HTMLElement; name: HTMLElement }>();

  constructor(root: HTMLElement, private toast: (msg: string) => void) {
    this.box = this.build(root);
    textureSlots.onChange(slot => this.refreshRow(slot));
    void textureSlots.restore().then(() => this.refreshAll());
    gfxQuality.onChange(() => this.refreshQuality());
    this.refreshAll();
  }

  open(): void { this.box.style.display = 'flex'; }
  close(): void { this.box.style.display = 'none'; }
  toggle(): void { this.box.style.display = this.box.style.display === 'flex' ? 'none' : 'flex'; }

  private build(root: HTMLElement): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'panel';
    const rowsHtml = SLOT_DEFS.map(d => `
      <div class="slotrow" data-slot="${d.id}">
        <div class="slotprev ${SLOT_ICON[d.id]}"></div>
        <div class="slotmeta">
          <b>${d.label}</b>
          <span class="hint-text">${d.hint}</span>
          <span class="slotname">default material</span>
        </div>
        <button class="btn gfx-use">Use file</button>
        <input type="file" accept="image/png,image/jpeg,image/webp" style="display:none">
        <button class="btn gfx-reset">Reset</button>
      </div>`).join('');
    wrap.innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:center">
        <h3>3D Graphics - Canva Textures</h3>
        <button class="btn" id="gfx-close" style="padding:3px 10px">Close</button>
      </div>
      <div class="hint">
        Turn any Canva design into world material: create it on canva.com,
        <b>Share &gt; Download &gt; PNG</b>, then "Use file" on a slot below.
        Files also auto-load from <b>public/textures/ground.png, water.png,
        canopy.png, wood.png, stone.png, tunic.png, sky.png</b>.
        Slots apply live and persist across reloads.
      </div>
      ${rowsHtml}
      <div class="gfxq">
        <label style="display:flex;align-items:center;gap:6px">
          <input type="checkbox" id="gfx-shadows" checked style="width:auto"> Shadows
        </label>
        <label style="display:flex;align-items:center;gap:6px">Resolution
          <select id="gfx-res">
            <option value="2">Auto</option>
            <option value="1">Low (fast)</option>
            <option value="1.5">Medium</option>
          </select>
        </label>
        <button class="btn" id="gfx-scan">Rescan folder</button>
      </div>
      <div class="status">Textures marked "Canva" were picked by you; "folder" ones load from public/textures.</div>`;
    root.appendChild(wrap);
    wrap.querySelector<HTMLButtonElement>('#gfx-close')!.addEventListener('click', () => this.close());

    wrap.querySelectorAll<HTMLElement>('.slotrow').forEach(row => {
      const slot = row.dataset.slot as SlotId;
      const fileInput = row.querySelector<HTMLInputElement>('input[type=file]')!;
      const useBtn = row.querySelector<HTMLButtonElement>('.gfx-use')!;
      const resetBtn = row.querySelector<HTMLButtonElement>('.gfx-reset')!;
      this.rows.set(slot, {
        prev: row.querySelector<HTMLElement>('.slotprev')!,
        name: row.querySelector<HTMLElement>('.slotname')!
      });
      useBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        const label = SLOT_DEFS.find(d => d.id === slot)!.label;
        void textureSlots.setFromFile(slot, file).then(ok => {
          this.toast(ok ? `${label}: ${file.name} applied` : 'That file is not a usable image');
        });
        fileInput.value = '';
      });
      resetBtn.addEventListener('click', () => {
        textureSlots.clear(slot);
        this.toast(`${SLOT_DEFS.find(d => d.id === slot)!.label} reset to default`);
      });
    });

    const shadows = wrap.querySelector<HTMLInputElement>('#gfx-shadows')!;
    shadows.addEventListener('change', () => gfxQuality.set({ shadows: shadows.checked }));
    const res = wrap.querySelector<HTMLSelectElement>('#gfx-res')!;
    res.addEventListener('change', () => gfxQuality.set({ pixelCap: Number(res.value) }));
    wrap.querySelector<HTMLButtonElement>('#gfx-scan')!.addEventListener('click', () => {
      void textureSlots.scanFolder().then(loaded => {
        this.toast(loaded.length ? `Loaded from textures folder: ${loaded.join(', ')}` : 'No images found in public/textures');
      });
    });
    return wrap;
  }

  private refreshRow(slot: SlotId): void {
    const row = this.rows.get(slot);
    if (!row) return;
    const st = textureSlots.get(slot);
    if (st.thumb) {
      row.prev.style.backgroundImage = `url(${st.thumb})`;
      row.prev.classList.add('hasimg');
    } else {
      row.prev.style.backgroundImage = '';
      row.prev.classList.remove('hasimg');
    }
    row.name.textContent = st.source === 'default'
      ? 'default material'
      : st.source === 'canva' ? `Canva: ${st.name}` : `folder: ${st.name}`;
    row.name.style.color = st.source === 'canva' ? 'var(--accent)' : 'var(--text-dim)';
  }

  private refreshAll(): void {
    for (const d of SLOT_DEFS) this.refreshRow(d.id);
    this.refreshQuality();
  }

  private refreshQuality(): void {
    const shadows = this.box.querySelector<HTMLInputElement>('#gfx-shadows');
    if (shadows) shadows.checked = gfxQuality.shadows;
    const res = this.box.querySelector<HTMLSelectElement>('#gfx-res');
    if (res) res.value = String(gfxQuality.pixelCap);
  }
}
