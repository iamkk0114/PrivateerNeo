/**
 * 可控種子的偽亂數產生器（Mulberry32）。
 * 確保 Node 戰鬥平衡模擬與瀏覽器除錯場景在相同種子下 100% 可重現。
 */
export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** 回傳 [0, 1) 浮點數 */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** 回傳 [min, max) 區間浮點數 */
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** 回傳 [min, max] 區間整數 */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** 依權重抽一項 */
  weighted<T extends { weight: number }>(items: readonly T[]): T {
    let roll = this.next() * items.reduce((n, it) => n + it.weight, 0);
    for (const it of items) {
      roll -= it.weight;
      if (roll < 0) return it;
    }
    return items[items.length - 1];
  }
}
