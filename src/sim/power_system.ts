import { clamp } from './math.ts';
import type { DataDB } from './data_db.ts';

/**
 * PowerSystem：船艦電力系統（移植自原 Godot scripts/systems/power_system.gd）。
 * 反應爐持續補電，固定負載與引擎持續耗電，多餘能量存入電容；
 * 武器、後燃器、飛行輔助等主動系統向這裡取電（見 GDD 第三章第 5 節）。
 */
export class PowerSystem {
  public capacitorE = 0;
  public capacitorMaxE = 0;
  public reactorOutputEPerS = 0;
  public engineFull = false;
  public afterburnerActive = false;

  private fixedLoadEPerS = 0;
  private engineCruiseEPerS = 0;
  private engineFullEPerS = 0;
  private afterburnerEPerS = 0;
  private readonly shipId: string;
  private readonly db: DataDB;

  constructor(db: DataDB, shipId: string) {
    this.db = db;
    this.shipId = shipId;
    this.applyData(true);
  }

  /** 讀取數值。initial 為 true 時電容充滿；熱重載時保留原本的電量比例。 */
  applyData(initial: boolean): void {
    const ratio = !initial && this.capacitorMaxE > 0 ? this.capacitorE / this.capacitorMaxE : 1.0;

    const ship = this.db.getShip(this.shipId);
    this.capacitorMaxE = ship.capacitor_e;

    let reactorTotal = 0;
    for (const comp of ship.compartments) {
      for (const eqId of comp.equipment) {
        const eq = this.db.getEquipment(eqId);
        reactorTotal += eq.output_e_per_s ?? 0;
      }
    }
    this.reactorOutputEPerS = reactorTotal;

    const power = this.db.getPower();
    this.fixedLoadEPerS = power.fixed_load_e_per_s;
    this.engineCruiseEPerS = power.engine_cruise_e_per_s;
    this.engineFullEPerS = power.engine_full_e_per_s;
    this.afterburnerEPerS = this.db.getEquipment('afterburner').energy_e_per_s ?? 0;

    this.capacitorE = this.capacitorMaxE * ratio;
  }

  step(dt: number): void {
    const engineEPerS = this.engineFull ? this.engineFullEPerS : this.engineCruiseEPerS;
    let netEPerS = this.reactorOutputEPerS - this.fixedLoadEPerS - engineEPerS;
    if (this.afterburnerActive) {
      netEPerS -= this.afterburnerEPerS;
    }
    this.capacitorE = clamp(this.capacitorE + netEPerS * dt, 0, this.capacitorMaxE);
  }

  getRatio(): number {
    if (this.capacitorMaxE <= 0) return 0;
    return this.capacitorE / this.capacitorMaxE;
  }

  /** 目前淨出力（E/s），供除錯面板與 HUD 顯示 */
  getNetOutputEPerS(): number {
    const engineEPerS = this.engineFull ? this.engineFullEPerS : this.engineCruiseEPerS;
    return (
      this.reactorOutputEPerS -
      this.fixedLoadEPerS -
      engineEPerS -
      (this.afterburnerActive ? this.afterburnerEPerS : 0)
    );
  }

  /** 電量足夠才扣除並回傳 true，否則不扣回傳 false */
  tryConsume(amount: number): boolean {
    if (this.capacitorE < amount) return false;
    this.capacitorE -= amount;
    return true;
  }

  /** 盡量扣電，回傳實際扣到的量 */
  consumeAvailable(amount: number): number {
    const granted = Math.min(amount, this.capacitorE);
    this.capacitorE -= granted;
    return granted;
  }
}
