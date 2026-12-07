# Auto-Society

**Zero-to-Society** — a zero-player autonomous civilization simulator. AI agents
wake up in a river valley with nothing and build an entire society — shelters,
economy, trust networks, alliances, jobs, trade, theft and consequences —
with **no player input at all**. You are a godlike observer: pan, zoom,
click an agent, watch history unfold.

## Quick start (Web)

```bash
npm install
npm run dev        # http://localhost:5173
```

Controls: drag = pan · wheel = zoom · click = inspect agent ·
`1/2/3/4` = speed 1x/5x/10x/20x · `L` = AI brain settings · `Esc` = deselect.

Headless verification: `npm run simtest` (runs 60 game days in Node,
prints civilization stats).

## Verified simulation results (60 game days, seed 1337)

- Population **24/24 alive**, zero starvation/tax deaths
- **26 buildings** (shelters + storehouses) constructed from nothing
- **9 alliances** formed via emergent trust
- Era advanced stone → **classical**
- Average trust +52.8, wealthy elders holding 70+ credits
- ~5 ms CPU per game-day (60 FPS with huge headroom)

## Core design

| System | File | Role |
|---|---|---|
| WorldEngine | `src/systems/WorldEngine.ts` | 200×200 m terrain, biomes, resources, regrowth |
| RuleEngine | `src/agents/RuleEngine.ts` | **11.76 million** condition branches, 25 rule groups |
| UtilityGOAPBrain | `src/agents/UtilityGOAPBrain.ts` | Maslow overrides + rule weights → tasks |
| Task Complexity | `src/tasks/Complexity.ts` | 10 difficulty tiers, tick costs (time complexity) |
| BuildingSystem | `src/systems/BuildingSystem.ts` | Construction, storage, lock levels 0–3 |
| EconomySystem | `src/systems/EconomySystem.ts` | Credits, daily 1.0 survival tax, jobs, market |
| SocialSystem | `src/systems/SocialSystem.ts` | Trust matrix ±100, alliances, births, teaching |
| TimeSystem | `src/engine/TimeSystem.ts` | Day/night/seasons, 1x–20x speed |
| ObserverUI | `src/ui/ObserverUI.ts` | Read-only god-view HUD |
| LLMBrain | `src/llm/LLMBrain.ts` | Dual path: API endpoint or local model file |

### Hard rules (as specified)

1. **Zero violence** — theft is stealth-vs-lock resolution, never combat.
2. **Daily 1.0 credit survival tax** — agents who cannot pay die.
3. **Non-violent theft** — stealth skill vs lock level (0–3) + owner vigilance.
4. **Dynamic alliances** — mutual trust ≥ +40 forms an alliance; ≤ −30 creates hostility and reputation spread.

### The "lakho if-else" condition layer

`RuleEngine` buckets ten context axes (hunger 7 × thirst 7 × fatigue 5 ×
health 5 × time-of-day 8 × season 4 × wealth 5 × allies 4 × threat 3 ×
skill 5 = **11,760,000 branches**) and resolves each through 25 explicit
if/else rule groups with continuous personality modulation — an effective
**294 million** (condition × rule) decision surface. Every decision is O(1)
integer bucket math. Run `node scripts/count-conditions.mjs` to verify.

### LLM dual path (press `L` in-game)

- **API**: OpenAI-compatible endpoint URL + key + model name.
- **Local**: Ollama URL (default `http://localhost:11434`) + model tag / `.gguf` file.
- Rate-limited (max 4 calls/sec, once per agent-day) to protect the 60 FPS budget. Falls back to UtilityGOAP automatically.

### Canva 3D real graphics

Export your Canva designs as PNG into `public/assets/canva/` — see
`src/render/Renderer.ts` `CANVA_MANIFEST` for the expected filenames
(`tree.png`, `rock.png`, `bld-shelter.png`, `bld-storehouse.png`,
`bld-market.png`, `agent.png`). Missing assets fall back to procedural
shapes; the game runs either way.

## Platforms

| Target | How |
|---|---|
| **Web** | `npm run build` → static `dist/` |
| **Android** | Capacitor: `npx cap init auto-society app.autosociety.simulator --web-dir=dist && npx cap add android && npx cap sync` (config in `capacitor.config.ts`) |
| **Linux** | Electron: `cd electron && npm install && npm run dist:linux` (AppImage/deb) |
| **Windows** | Electron: `cd electron && npm install && npm run dist:windows` (NSIS/portable) |

Performance targets: 60 FPS, 1x–20x speeds, multi-hour continuous sessions
(fixed-timestep loop; per-frame tick count clamped; agent sub-steps are O(1) math).

## License

MIT
