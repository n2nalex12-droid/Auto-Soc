# Auto-soc

**A zero-player, fully autonomous 2D civilization simulator.** Forty AI agents wake in a stone-age valley and build an entire society by themselves - huts, granaries, farms, markets, alliances, crime, culture - while you watch as a read-only god.

Runs on **Web (PWA), Android, Linux and Windows** from one codebase.

---

## Quick start (web)

```bash
npm install
npm run dev          # http://localhost:3000 (preview gateway port)
npm run build        # production bundle in dist/
npm run test:sim     # headless 6-day simulation sanity test
```

Then open `http://localhost:3000?seed=1234` for a reproducible world.

## Platforms

| Platform | Command | Notes |
| --- | --- | --- |
| Web / PWA | `npm run build` + any static host | service worker + manifest included, installable/offline |
| Android | `npm run android:add` then `npm run android:open` | Capacitor 6, or install the PWA directly from Chrome |
| Linux | `npm run electron:dist` | AppImage + `.deb` via electron-builder |
| Windows | `npm run electron:dist` | NSIS installer via electron-builder |
| Dev desktop | `npm run electron:dev` | Electron window loading the Vite build |

One Vite bundle (`dist/`, relative base `./`) feeds every target. Mobile gets an automatic low-DPR / low-particle quality preset via `src/platform/Platform.ts`.

## The six systems

| System | File | Responsibility |
| --- | --- | --- |
| WorldEngine | `src/world/WorldEngine.ts` | 200x200m grid, biomes (grassland/forest/rocky/water/barren + river), resource nodes with regrowth, weather, seasons |
| BuildingSystem | `src/systems/BuildingSystem.ts` | placement rules, construction, granary stocks, storage access locks 0-3 |
| EconomySystem | `src/systems/EconomySystem.ts` | daily 1.0-credit survival tax, public work board with wages, market prices with scarcity, public fund + dividend |
| SocialSystem | `src/systems/SocialSystem.ts` | trust matrix (-100..+100), alliances (>= +40), hostility (<= -30), non-violent theft resolution, births |
| AgentBrain | `src/agents/brains/` | `IAgentBrain` interface + default `UtilityGOAPBrain` + LLM adapters |
| ObserverUI | `src/render/ObserverUI.ts` | read-only HUD, agent inspector, event log, sparklines, LLM settings, save/load |

## The rule engine - 384,000 compiled conditions

The user-facing promise: *lakhs of if/else conditions*. Delivered in two layers:

1. **Compiled bank** (`src/rules/RuleBank.ts`)
   `12 condition axes x 10 severity levels x 80 context classes x 40 action tags = 384,000`
   if-then rules, generated once at startup (~20 ms) into a flat `Float32Array`.
   A context class is `biome(5) x day phase(4) x weather(2) x season(2)`.
   Evaluation per decision: quantize 12 axes, add 12x40 typed-array slices - about 480 additions, so even 120 agents deciding several times per game-day stays far inside the 16.6 ms frame budget.

2. **Handwritten cascade** (`src/rules/RuleEngine.ts`)
   A dense, readable if/else-if chain layered on top for edge cases the table cannot express: poverty suppressing leisure, crime calculus vs. guards, culture when life is good, hoarders sharing, critical pre-dawn tax panic, and so on.

## Task complexity & time complexity

Every project an agent can commit to lives in `src/tasks/TaskRegistry.ts` (28 templates).

**Task complexity** (design-time):

```
score = 1 + log2(1 + resourceCost) * 0.55 + (cooperative ? 1 : 0)
        + baseMinutes / 90 + (needsSite ? 0.3 : 0)
tier   = clamp(round(score), 1, 5)        // Trivial .. Epic
```

**Time complexity** (runtime - how long THIS agent takes):

```
minutes = baseMin * TIER_MULT[tier] * (1.7 - skill * 0.8)
          * (hasTools ? 0.75 : 1) * (1.25 - diligence * 0.5)
TIER_MULT = [1.0, 1.35, 1.8, 2.4, 3.2]
```

Skilled, diligent, well-tooled agents finish Epic projects ~5x faster than novices. Long tasks are interruptible: a critical need (thirst > 88, hunger > 92, warmth < 12, energy < 6) aborts the project so no agent dies for a deadline.

## The four hard rules

1. **Zero violence** - conflict resolves socially (confrontation, shunning, trust loss), never physically.
2. **Daily survival tax** - every agent pays 1.0 credit per day; failure means death (rescue attempts: alliance granary, then a rich neighbour).
3. **Non-violent theft** - stealth vs. alertness of nearby guards vs. storage lock level 0-3. Getting caught is social punishment only.
4. **Dynamic alliances** - average pairwise trust >= +40 forms an alliance (shared granary access, cooperative builds, feasts); <= -30 marks hostility.

## LLM brains (optional, three paths)

The simulation is fully autonomous without any LLM. If you want model-driven strategy:

- **Ollama (local)**: install [Ollama](https://ollama.com), run e.g. `ollama pull qwen2.5:7b`, open the LLM modal, `fetch models`, pick one. Default URL `http://localhost:11434`.
- **API**: any OpenAI-compatible `/chat/completions` endpoint (base URL + key + model name).
- **Local policy file**: click `download sample policy`, edit the JSON if/then rules, load it - runs fully offline.

LLMs choose only the *strategic plan* (which task template to commit to, a few consults per day). Reflexes always run on the local 384,000-rule engine, so a slow or failing LLM can never stall the simulation.

Swappable via the `IAgentBrain` interface (`decideImmediateAction` / `decideStrategicPlan`).

## Observer controls

- drag = pan, wheel / pinch = zoom, click an agent = inspect
- keys `1-5` = speed 1x/2x/5x/10x/20x, `space` = pause
- save / load world (localStorage), LLM settings, live sparklines (population, fund)

## Performance

- Fixed 1-sim-minute steps; 1 game day = 1440 min = 75 real seconds at 1x.
- 60 FPS target with automatic quality degradation (`src/core/Perf.ts`) for 3-4+ hour sessions.
- Headless throughput measured at **~3,400-27,000 sim-minutes/real-second** (20x speed needs 384), i.e. order-of-magnitude headroom; per-tick cost ~0.1-0.6 ms at 40-76 agents.
- Big-O: needs O(A), staggered decisions O(A/10) per tick, buildings O(B), rule eval O(480) per decision, neighbor queries via spatial hash.

## Emergent behaviors to watch for

Tax-rescue donations, gossip spreading distrust, known-thief shunning, hoarders forced to share, night stargazing cultures, feasts after good harvests, birth booms after granary surplus, austerity when the public fund runs dry, and era progression: **Stone Age -> Settled -> Agricultural -> Commercial -> Civilized**.

## Project layout

```
src/
  core/      types, clock, rng, perf, Simulation (headless core), Engine (renderer shell)
  world/     terrain, biomes, resources
  agents/    Agent, personality DNA, brains (UtilityGOAP + IAgentBrain interface)
  rules/     RuleBank (384k compiled), RuleEngine (eval + handwritten cascade)
  tasks/     TaskRegistry (28 templates + complexity), TaskScheduler
  systems/   Survival, Building, Economy, Social
  llm/       LlmOrchestrator (Ollama / API / policy file)
  render/    Pseudo3DRenderer (canvas 2D, sun shadows, day/night), ObserverUI
  platform/  runtime detection + adaptive quality
electron/    Linux/Windows shell
scripts/     simtest.ts - headless CI test
```

## License

MIT
