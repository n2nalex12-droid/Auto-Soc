/**
 * simtest — headless verification: runs N game days of the full society
 * simulation in Node (no DOM) and prints civilization stats.
 *   npm run simtest
 */
import { Simulation } from '../src/sim/Simulation';

const DAYS = Number(process.argv[2] ?? 60);
const SEED = Number(process.argv[3] ?? 42);

const sim = new Simulation(SEED);
sim.clock.setSpeed(20);
console.log(`Auto-Society headless run — seed ${SEED}, ${DAYS} days`);

for (let d = 0; d < DAYS; d++) {
  for (let i = 0; i < 12; i++) sim.advance(0.5);
  if ((d + 1) % 10 === 0) {
    const alive = sim.agents.filter(a => a.alive);
    const built = [...sim.buildings.buildings.values()].filter(b => b.built).length;
    console.log(`day ${String(d + 1).padStart(3)}  pop ${String(alive.length).padStart(3)}  `
      + `buildings ${String(built).padStart(3)}  era ${sim.stats.era}  `
      + `trades ${sim.stats.tradesToday}  credits ${Math.round(sim.stats.totalCredits)}`);
  }
}

const alive = sim.agents.filter(a => a.alive);
const causes: Record<string, number> = {};
for (const e of sim.events) {
  const m = e.text.match(/died \((.+)\)/);
  if (m) causes[m[1]!] = (causes[m[1]!] ?? 0) + 1;
}
console.log('--- civilization summary -------------------------------');
console.log(`population    : ${alive.length}`);
console.log(`births/deaths : ${sim.stats.births}/${sim.stats.deaths}`);
console.log(`death causes  : ${JSON.stringify(causes)}`);
console.log(`buildings     : ${sim.stats.buildings} (${sim.stats.era} era)`);
console.log(`teams         : ${sim.stats.teams}`);
console.log(`total credits : ${sim.stats.totalCredits.toFixed(1)}`);
console.log(`recent events :`);
for (const e of sim.events.slice(-6)) console.log(`  [${e.severity}] ${e.text}`);
