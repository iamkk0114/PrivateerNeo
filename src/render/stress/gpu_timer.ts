/** EXT_disjoint_timer_query_webgl2 的常數（TypeScript 內建型別沒有收錄） */
interface TimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

/**
 * 量每幀顯示卡實際花的時間。FPS 會被螢幕更新率鎖住，這個數字才看得出還剩多少餘裕。
 * 瀏覽器不支援時 supported 為 false。
 */
export class GpuTimer {
  private readonly ext: TimerExt | null;
  private readonly pending: Array<{ query: WebGLQuery; epoch: number }> = [];
  private readonly free: WebGLQuery[] = [];
  private epoch = 0;
  private samples: number[] = [];

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null;
  }

  get supported(): boolean {
    return this.ext !== null;
  }

  /** 丟掉舊樣本；還沒回來的舊查詢也不會算進新的一輪 */
  reset(): void {
    this.epoch++;
    this.samples = [];
  }

  medianMs(): number | null {
    if (this.samples.length === 0) return null;
    const s = [...this.samples].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  measure(draw: () => void): void {
    this.collect();
    const query = this.ext ? (this.free.pop() ?? this.gl.createQuery()) : null;
    if (!this.ext || !query) {
      draw();
      return;
    }
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    draw();
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push({ query, epoch: this.epoch });
  }

  private collect(): void {
    if (!this.ext) return;
    const { gl } = this;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean;
    while (this.pending.length > 0) {
      const { query, epoch } = this.pending[0];
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      const ns = gl.getQueryParameter(query, gl.QUERY_RESULT) as number;
      if (!disjoint && epoch === this.epoch) this.samples.push(ns / 1e6);
      this.free.push(query);
    }
  }

  dispose(): void {
    for (const { query } of this.pending) this.gl.deleteQuery(query);
    for (const q of this.free) this.gl.deleteQuery(q);
  }
}
