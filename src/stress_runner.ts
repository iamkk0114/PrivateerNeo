import type { StressScene } from './render/stress/stress_scene.ts';
import { SHIP_STYLES, type StressConfig, type StressSetup } from './render/stress/stress_types.ts';

export interface StressResult extends StressSetup {
  fps: number;
  /** 最慢 5% 幀的時間，看得出有沒有頓 */
  p95Ms: number;
  cpuMs: number;
  gpuMs: number | null;
}

const median = (v: number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;

/** 逐項量測：每項先暖機，再取樣。每幀由主迴圈呼叫 onFrame。 */
export class StressRunner {
  readonly results = new Map<string, StressResult>();
  current: StressSetup | null = null;
  doneSteps = 0;
  totalSteps = 0;

  private queue: StressSetup[] = [];
  private elapsedS = 0;
  private sampling = false;
  private frameMs: number[] = [];
  private cpuMs: number[] = [];

  constructor(
    private readonly scene: StressScene,
    private readonly cfg: StressConfig,
    private readonly onChange: () => void,
  ) {}

  static key(s: StressSetup): string {
    return `${s.style}/${s.batched}/${s.count}`;
  }

  get running(): boolean {
    return this.current !== null;
  }

  /** findLimit＝true 時接著往上加架數，直到某一列低於門檻 */
  start(findLimit: boolean): void {
    this.results.clear();
    const counts = findLimit
      ? [...this.cfg.ship_counts, ...this.cfg.limit_counts]
      : this.cfg.ship_counts;
    this.queue = SHIP_STYLES.flatMap((style) =>
      [false, true].flatMap((batched) => counts.map((count) => ({ style, batched, count }))),
    );
    this.doneSteps = 0;
    this.totalSteps = this.queue.length;
    this.next();
  }

  stop(): void {
    this.queue = [];
    this.current = null;
    this.onChange();
  }

  /** 分頁被切走或視窗改大小時，這一項的數字不可信，整項重來 */
  restartStep(): void {
    this.elapsedS = 0;
    this.sampling = false;
  }

  onFrame(frameMs: number, cpuMs: number): void {
    if (!this.current) return;
    this.elapsedS += frameMs / 1000;
    if (!this.sampling) {
      if (this.elapsedS < this.cfg.settle_s) return;
      this.sampling = true;
      this.elapsedS = 0;
      this.frameMs = [];
      this.cpuMs = [];
      this.scene.gpuTimer.reset();
      return;
    }
    this.frameMs.push(frameMs);
    this.cpuMs.push(cpuMs);
    if (this.elapsedS < this.cfg.sample_s) return;

    const done: StressResult = {
      ...this.current,
      fps: (this.frameMs.length * 1000) / this.frameMs.reduce((a, b) => a + b, 0),
      p95Ms: [...this.frameMs].sort((a, b) => a - b)[Math.floor(this.frameMs.length * 0.95)],
      cpuMs: median(this.cpuMs),
      gpuMs: this.scene.gpuTimer.medianMs(),
    };
    this.results.set(StressRunner.key(done), done);
    this.doneSteps++;
    if (done.fps < this.cfg.pass_fps) this.skipHigherLimits(done);
    this.next();
  }

  /** 已經跑不動的那一列不必再加架數；基本架數（20／50／100）仍會量完 */
  private skipHigherLimits(r: StressResult): void {
    const before = this.queue.length;
    this.queue = this.queue.filter(
      (q) =>
        q.style !== r.style || q.batched !== r.batched || this.cfg.ship_counts.includes(q.count),
    );
    this.totalSteps -= before - this.queue.length;
  }

  private next(): void {
    this.current = this.queue.shift() ?? null;
    if (this.current) this.scene.setFleet(this.current);
    this.restartStep();
    this.onChange();
  }
}
