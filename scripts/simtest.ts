/**
 * Headless simulation smoke test (Node, no DOM).
 * Drives the REAL TimeSystem clock so ticks/hours/days advance exactly
 * like the browser loop does, then prints 20-day stats.
 */
import { Game } from '../src/engine/Game';
import { FIXED_DT } from '../src/engine/constants';

async function main(): Promise<void> {
  (globalThis as any).performance = { now: () => Date.now() };
  (globalThis as any).localStorage = { getItem: () => null, setItem: () => {} };

  const game = new Game(1337);
  const t0 = Date.now();

  const DAYS = 60;
  const lastDay = game.time.state.day + DAYS;
  let lastSeenDay = game.time.state.day;

  // 1 game day = 75 ticks at 1x; run until DAYS days pass
  while (game.time.state.day < lastDay) {
    const ticks = game.time.advance(FIXED_DT); // 1x speed
    for (let i = 0; i < ticks; i++) game.tick();
    if (game.time.state.day !== lastSeenDay) {
      lastSeenDay = game.time.state.day;
      game.onNewDay();
    }
  }

  const ms = Date.now() - t0;
  const s = game.stats;
  console.log(`=== ${DAYS}-day headless simulation ===`);
  console.log(`wall time: ${ms} ms (${(ms / DAYS).toFixed(1)} ms/game-day)`);
  console.log(`population: ${s.population}`);
  console.log(`deaths: ${JSON.stringify(s.deaths)}`);
  console.log(`buildings: ${s.buildings}`);
  console.log(`alliances: ${s.alliances}`);
  console.log(`era: ${s.era}`);
  console.log(`avg trust: ${s.avgTrust.toFixed(1)}`);
  console.log(`total trades: ${game.economy.totalTrades}`);
  console.log('recent events:');
  for (const e of game.events.slice(-8)) console.log(`  [${e.severity}] ${e.text}`);
  console.log('sample agents:');
  for (const a of game.agents.filter(x => x.alive).slice(0, 6)) {
    console.log(`  ${a.name}: credits=${a.credits.toFixed(1)} task=${a.currentTask?.label ?? 'idle'} food=${(a.inventory.food ?? 0).toFixed(1)} wood=${(a.inventory.wood ?? 0).toFixed(1)} home=${a.home ? 'yes' : 'no'}`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
