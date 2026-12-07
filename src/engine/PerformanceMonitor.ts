/**
 * PerformanceMonitor — rolling FPS + tick-cost tracking.
 * Target: 60 FPS sustained for multi-hour sessions; auto-degrades
 * simulation rate if frame budget is exceeded.
 */
import { FIXED_DT } from './constants';

export class PerformanceMonitor {
  fps = 60;
  private frameCount = 0;
  private lastSample = performance.now();
  simLoad = 0;      // fraction of frame budget used by simulation
  renderLoad = 0;
  private simTime = 0;
  private renderTime = 0;
  private sampleStart = 0;

  beginFrame(): void {
    this.sampleStart = performance.now();
    this.frameCount++;
    const now = this.sampleStart;
    if (now - this.lastSample >= 1000) {
      this.fps = this.frameCount;
      this.frameCount = 0;
      this.lastSample = now;
    }
  }

  beginSim(): void { this.simTime = performance.now(); }
  endSim(): void {
    this.simLoad = (performance.now() - this.simTime) / (FIXED_DT * 1000);
  }

  beginRender(): void { this.renderTime = performance.now(); }
  endRender(): void {
    this.renderLoad = (performance.now() - this.renderTime) / (FIXED_DT * 1000);
  }

  get label(): string {
    return `${this.fps} fps | sim ${(this.simLoad * 100).toFixed(0)}% | draw ${(this.renderLoad * 100).toFixed(0)}%`;
  }
}
