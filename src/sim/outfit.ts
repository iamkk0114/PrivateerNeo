import { getFreeVolumeL } from './cargo.ts';
import type { DataDB } from './data_db.ts';
import type { GameState } from './game_session.ts';
import {
  createWeaponSlot,
  getCompartment,
  hasEquipment,
  listEquipment,
  type ShipInstance,
} from './ship_instance.ts';
import { canAfford, pay } from './shop.ts';
import type { CompartmentId } from './types.ts';

/** 一項改裝：換武器（weaponId 為 null 代表拆下）或裝／拆設備 */
export type OutfitChange =
  | { kind: 'weapon'; compartment: CompartmentId; slot: number; weaponId: string | null }
  | { kind: 'equipment'; compartment: CompartmentId; equipmentId: string; install: boolean };

export interface OutfitQuote {
  /** 要付的錢；負數代表退款 */
  costCr: number;
  /** 改裝後的船（複本），供介面預覽 */
  ship: ShipInstance;
  problem: 'no_space' | 'no_money' | null;
}

/** 估價並產生改裝後的船；不改動 state */
export function quoteOutfit(db: DataDB, state: GameState, change: OutfitChange): OutfitQuote {
  const ship = structuredClone(state.ship);
  const comp = getCompartment(ship, change.compartment);
  const tradeIn = db.getMarket().outfit_trade_in_ratio;
  let costCr = 0;
  if (change.kind === 'weapon') {
    const old = comp.slots[change.slot];
    if (!old) throw new Error(`outfit: ${change.compartment} 沒有掛點 ${change.slot}`);
    if (old.weaponId !== change.weaponId) {
      if (old.weaponId) costCr -= db.getWeapon(old.weaponId).price_cr * tradeIn;
      if (change.weaponId) costCr += db.getWeapon(change.weaponId).price_cr;
      comp.slots[change.slot] = createWeaponSlot(db, change.weaponId);
    }
  } else {
    const price = db.getEquipment(change.equipmentId).price_cr;
    const index = comp.equipment.indexOf(change.equipmentId);
    if (change.install && index < 0) {
      comp.equipment.push(change.equipmentId);
      costCr += price;
    } else if (!change.install && index >= 0) {
      comp.equipment.splice(index, 1);
      costCr -= price * tradeIn;
    }
  }
  costCr = Math.round(costCr);
  const problem =
    getFreeVolumeL(db, ship, change.compartment) < 0
      ? 'no_space'
      : canAfford(state, costCr)
        ? null
        : 'no_money';
  return { costCr, ship, problem };
}

export function applyOutfit(db: DataDB, state: GameState, change: OutfitChange): boolean {
  const quote = quoteOutfit(db, state, change);
  if (quote.problem || !pay(state, quote.costCr)) return false;
  state.ship = quote.ship;
  return true;
}

export interface PowerBudget {
  /** 巡航、不開火時的淨出力（E/s） */
  cruiseNetE: number;
  /** 巡航＋全部武器連續開火 */
  firingNetE: number;
  /** 全速轉向＋後燃器；沒裝則為 null */
  afterburnerNetE: number | null;
  /** 滿電連續開火幾秒後見底；撐得住則為 null */
  firingEnduranceS: number | null;
}

/** 改裝廠的電力試算（GDD 附錄 A-5） */
export function getPowerBudget(db: DataDB, ship: ShipInstance): PowerBudget {
  const power = db.getPower();
  const items = listEquipment(ship).map((id) => db.getEquipment(id));
  const output = items.reduce((n, e) => n + (e.output_e_per_s ?? 0), 0);
  const fixed = power.fixed_load_e_per_s + items.reduce((n, e) => n + (e.extra_fixed_load_e_per_s ?? 0), 0);
  const weapons = Object.values(ship.compartments)
    .flatMap((c) => c.slots)
    .reduce((n, s) => {
      if (!s.weaponId) return n;
      const w = db.getWeapon(s.weaponId);
      return n + w.shots_per_s * w.energy_per_shot_e;
    }, 0);
  const cruiseNetE = output - fixed - power.engine_cruise_e_per_s;
  const firingNetE = cruiseNetE - weapons;
  const afterburnerNetE = hasEquipment(ship, 'afterburner')
    ? output - fixed - power.engine_full_e_per_s - (db.getEquipment('afterburner').energy_e_per_s ?? 0)
    : null;
  return {
    cruiseNetE,
    firingNetE,
    afterburnerNetE,
    firingEnduranceS: firingNetE < 0 ? db.getShip(ship.shipId).capacitor_e / -firingNetE : null,
  };
}
