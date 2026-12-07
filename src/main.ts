/**
 * main.ts — bootstrap: fixed-timestep loop, 60 FPS target.
 */
import { Game } from './engine/Game';
import { ObserverUI } from './ui/ObserverUI';
import { FIXED_DT } from './engine/constants';

const canvas = document.getElementById('app') as HTMLCanvasElement;
const game = new Game(1337);
const ui = new ObserverUI(canvas, game);
ui.resize();
window.addEventListener('resize', () => ui.resize());

// preload Canva assets (fallback rendering while absent)
import { Renderer } from './render/Renderer';
new Renderer().preload(() => { /* assets live in the renderer instance above */ });

let last = performance.now();
let lastDay = 1;

function frame(now: number): void {
  game.perf.beginFrame();
  const realDt = Math.min(0.1, (now - last) / 1000);
  last = now;

  game.perf.beginSim();
  const ticks = game.time.advance(realDt);
  for (let i = 0; i < ticks; i++) game.tick();
  if (game.time.state.day !== lastDay) {
    lastDay = game.time.state.day;
    game.onNewDay();
  }
  game.perf.endSim();

  game.perf.beginRender();
  ui.draw();
  game.perf.endRender();

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
void FIXED_DT;
