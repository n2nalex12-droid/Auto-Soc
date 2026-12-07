# Auto-Society 3D

**Zero-to-Society** — a zero-player autonomous civilization simulator in
**real 3D** (three.js). AI agents wake up in a river valley with nothing and
build an entire society — campfires, beds, farms, markets, banks, watchtowers —
with **no player input at all**. You are a godlike observer: orbit, zoom,
follow an agent, inspect anyone, watch history unfold.

## Quick start (Web)

```bash
npm install
npm run dev        # http://localhost:5173
```

Controls: drag = pan · right-drag = orbit · wheel = zoom · WASD/arrows = pan ·
Q/E = rotate · F = follow selected · click = inspect agent/building ·
`1/2/3/4` = speed 1x/5x/10x/20x · space = pause · `G` = 3D graphics/Canva
textures · `L` = AI brain settings · `Esc` = deselect.

URL param `?seed=42` picks the world seed.

Headless verification: `npm run simtest` (runs 60 game days in Node,
prints civilization stats).

## The 3D god view

- low-poly heightfield terrain built from the biome grid, animated river +
  lake water shader, day/night cycle with real sun/moon shadows
- every agent is a capsule avatar with role-colored tunic and team ring;
  sleeping agents lie down, walkers bob and face their direction
- all 19 building types are procedural low-poly models with construction
  ghosts, tilted ruins, flickering campfire lights and growing crops
- instanced trees/bushes/boulders shrink as spots deplete and regrow
- the trade caravan wagon visits the market every few days
- Canva texture pipeline: export any design as PNG and drop it onto the
  terrain, water, canopy, wood, stone, tunic or sky dome (`G` panel, or
  `public/textures/<slot>.png`)

## Verified simulation results (60 days, seed 42)

- population survives the harsh opening act and stabilizes (16 → 12, births
  +30, deaths 53 — starvation, taxes, old age — then recovers via births and
  immigration)
- **41 buildings** constructed from nothing, era advances stone → village →
  town
- shared infrastructure bootstraps itself: campfire → market stall →
  workbench → job board in the first days, then personal beds/chests/farms
- village work program pays wages; agents sell surplus at the market
  (caravan days pay 1.4x) to cover the midnight survival tax
- one 90-day seed reached the **city era** (85 buildings)

## Core design

| System | File | Role |
|---|---|---|
| Simulation | `src/sim/Simulation.ts` | The society: physiology, activities, economy, births, deaths, caravan |
| WorldEngine | `src/world/WorldEngine.ts` | 200×200 m biomes, river + lake, resource spots, regrowth |
| RuleEngine | `src/agents/RuleEngine.ts` | 235,200 condition buckets × 22 rule groups |
| UtilityGOAPBrain | `src/agents/UtilityGOAPBrain.ts` | Tactical layer: rules → walk-first ActionCommands |
| LLMBrainAdapter | `src/agents/LLMBrainAdapter.ts` | Strategic layer: Ollama / OpenAI-compatible / in-browser GGUF |
| BuildingSystem | `src/buildings/BuildingSystem.ts` | 19 building types, shared storage, jobs, market offers |
| Clock | `src/core/clock.ts` | 4500-tick days, seasons, daylight curve, 1x–20x |
| View3D | `src/render3d/View3D.ts` | three.js renderer: terrain, sky, lights, picking, perf guard |
| ObserverUI | `src/ui/ObserverUI.ts` | HUD, minimap, inspector, LLM + graphics panels |

### Hard rules (as specified)

1. **Zero violence** — theft is stealth-vs-vigilance resolution, never combat.
2. **Daily 1.0 credit survival tax** after the grace week — agents who cannot
   pay die (one debt-grace day first).
3. **Non-violent theft** — stealth skill vs owner vigilance; caught thieves
   alert witnesses and guards ring the alarm bell.
4. **Dynamic teams** — trust builds through socializing; mutual trust forms
   work teams with colored rings.

### The "lakho if-else" condition layer

`RuleEngine` buckets eight context axes (hunger 7 × thirst 7 × fatigue 5 ×
time-of-day 8 × wealth 5 × allies 4 × threat 3 × energy 4 = **235,200
branches**) and resolves each through ~22 explicit rule groups with
continuous personality modulation. Every decision is O(1) integer bucket
math. Run `node scripts/count-conditions.mjs` to verify.

### AI brains (optional)

Tactics (every second) always run locally on the rules above. The strategic
layer (once per day) can be delegated to an LLM — configure with `L`:

- **Ollama** (`ollama pull qwen2.5:7b`) — localhost:11434
- any **OpenAI-compatible API** (LM Studio, vLLM, DeepSeek...)
- **GGUF in the browser** (`npm i wllama`, pick a .gguf in settings)

Offline, slow or invalid models silently fall back to the heuristic brain —
the simulation never stalls.

## License

MIT
