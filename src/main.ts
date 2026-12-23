/**
 * main.ts — bootstrap of the real-3D Auto-Society.
 * Fixed-timestep simulation + three.js god view on one RAF loop.
 */
import { Simulation } from './sim/Simulation';
import { ObserverUI } from './ui/ObserverUI';

const seed = Number(new URLSearchParams(location.search).get('seed')) || 42;

const container = document.getElementById('app') as HTMLElement;
const sim = new Simulation(seed);
const ui = new ObserverUI(container, sim);
ui.view3d.show();

let last = performance.now();
let lastDay = 0;

function frame(now: number): void {
  const realDt = Math.min(0.1, (now - last) / 1000);
  last = now;

  // simulation (fixed ticks through the clock)
  sim.advance(realDt);

  // 3D view + HUD
  ui.view3d.render(realDt * 1000, ui.keys);
  ui.draw();

  // day-boundary toast
  if (sim.clock.day !== lastDay) {
    lastDay = sim.clock.day;
    ui.toast(`Day ${lastDay} begins — population ${sim.stats.population}`);
  }

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
