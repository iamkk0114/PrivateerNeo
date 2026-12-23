import type { DataDB } from './data_db.ts';
import { clamp } from './math.ts';
import type { PowerChannel } from './types.ts';

export const POWER_CHANNELS: readonly PowerChannel[] = ['weapons', 'shield', 'engine', 'jump'];

/** 各系統這一步想要的能量（E，不是 E/s） */
export interface PowerDemand {
  /** 引擎基本需求（巡航或全力），其中 engine_min_performance_ratio 為保底 */
  engineBaseE: number;
  /** 後燃器與飛行輔助大幅修正，屬於引擎類但沒有保底 */
  engineExtraE: number;
  /** 實彈武器耗電極低，電容見底仍照常射擊，因此列為保底 */
  ballisticE: number;
  weaponsE: number;
  shieldE: number;
  jumpE: number;
}

export interface ChannelStatus {
  demandEPerS: number;
  ratio: number;
}

/**
 * PowerSystem：反應爐＋電容的能量分配（GDD 第三章第 5 節）。
 * 每步先付固定負載與保底，再依目前優先模式把「電容＋反應爐出力」分給各系統。
 * 電容夠用時每個系統的供電比都是 1，優先模式只在電力不足時才有差別。
 */
export class PowerSystem {
  public capacitorE = 0;
  public capacitorMaxE = 0;
  public reactorOutputEPerS = 0;
  public priorityMode = 'balanced';
  /** 上一步各系統的需求與供電比，供 HUD、MFD 與除錯面板顯示 */
  public readonly channels: Record<PowerChannel, ChannelStatus> = {
    weapons: { demandEPerS: 0, ratio: 1 },
    shield: { demandEPerS: 0, ratio: 1 },
    engine: { demandEPerS: 0, ratio: 1 },
    jump: { demandEPerS: 0, ratio: 1 },
  };
  /** 上一步的淨出力（E/s）；負值代表正在消耗電容 */
  public netOutputEPerS = 0;

  private readonly db: DataDB;

  constructor(db: DataDB) {
    this.db = db;
    this.priorityMode = db.getPower().default_priority_mode;
  }

  /** 套用船體與設備數值。refill 為 true 時電容充滿，否則保留原本的電量比例。 */
  configure(capacitorMaxE: number, reactorOutputEPerS: number, refill: boolean): void {
    const ratio = !refill && this.capacitorMaxE > 0 ? this.getRatio() : 1;
    this.capacitorMaxE = capacitorMaxE;
    this.reactorOutputEPerS = reactorOutputEPerS;
    this.capacitorE = capacitorMaxE * ratio;
  }

  getModeIds(): string[] {
    const modes = this.db.getPower().priority_modes;
    return Object.keys(modes).filter((id) => Array.isArray(modes[id]));
  }

  cyclePriorityMode(): void {
    const ids = this.getModeIds();
    this.priorityMode = ids[(ids.indexOf(this.priorityMode) + 1) % ids.length];
  }

  getRatio(): number {
    return this.capacitorMaxE > 0 ? this.capacitorE / this.capacitorMaxE : 0;
  }

  /** 分配這一步的能量並更新電容，回傳各系統供電比（0～1） */
  allocate(dt: number, demand: PowerDemand): Record<PowerChannel, number> {
    const cfg = this.db.getPower();
    let pool = this.capacitorE + this.reactorOutputEPerS * dt;
    const poolStart = pool;
    const take = (amount: number): number => {
      const granted = Math.min(amount, pool);
      pool -= granted;
      return granted;
    };

    // 1. 固定負載、引擎保底、實彈擊發：不受優先模式影響
    take(cfg.fixed_load_e_per_s * dt);
    const engineFloorE = demand.engineBaseE * cfg.engine_min_performance_ratio;
    take(engineFloorE);
    take(demand.ballisticE);

    // 2. 其餘需求依優先模式分配
    const wanted: Record<PowerChannel, number> = {
      weapons: demand.weaponsE,
      shield: demand.shieldE,
      engine: demand.engineBaseE - engineFloorE + demand.engineExtraE,
      jump: demand.jumpE,
    };
    const ratios: Record<PowerChannel, number> = { weapons: 1, shield: 1, engine: 1, jump: 1 };
    const order = cfg.priority_modes[this.priorityMode];
    if (Array.isArray(order) && order.length > 0) {
      for (const ch of order) {
        if (wanted[ch] > 0) ratios[ch] = take(wanted[ch]) / wanted[ch];
      }
    } else {
      const total = POWER_CHANNELS.reduce((sum, ch) => sum + wanted[ch], 0);
      const ratio = total > pool ? pool / total : 1;
      take(total);
      for (const ch of POWER_CHANNELS) {
        if (wanted[ch] > 0) ratios[ch] = ratio;
      }
    }

    // 3. 剩餘能量存回電容
    this.netOutputEPerS = this.reactorOutputEPerS - (poolStart - pool) / dt;
    this.capacitorE = clamp(pool, 0, this.capacitorMaxE);

    for (const ch of POWER_CHANNELS) {
      const floorE = ch === 'engine' ? engineFloorE : ch === 'weapons' ? demand.ballisticE : 0;
      this.channels[ch].demandEPerS = (wanted[ch] + floorE) / dt;
      this.channels[ch].ratio = ratios[ch];
    }
    return ratios;
  }
}
