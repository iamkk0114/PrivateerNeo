import type { DataDB } from './data_db.ts';
import type { GameState } from './game_session.ts';
import { getCompartment, type ShipInstance } from './ship_instance.ts';

/** 太空站的付費服務。所有函式直接修改 GameState，錢不夠或條件不符時回傳 false 且不做任何事。 */

export function canAfford(state: GameState, costCr: number): boolean {
  // 退款（負數）永遠允許，欠債時也能賣設備還錢
  return costCr <= 0 || state.moneyCr >= costCr;
}

export function pay(state: GameState, costCr: number): boolean {
  if (!canAfford(state, costCr)) return false;
  state.moneyCr -= costCr;
  return true;
}

/** 修復全部裝甲的費用：缺損點數 × 材質單價 × 修理折扣 */
export function getRepairCostCr(db: DataDB, ship: ShipInstance): number {
  const ratio = db.getStation().repair_price_ratio;
  const cost = db.getShip(ship.shipId).compartments.reduce((sum, cfg) => {
    const missing = cfg.armor - getCompartment(ship, cfg.id).armor;
    const pricePerPoint =
      db.getEquipmentTable().armor_materials[cfg.armor_material]?.price_cr_per_point ?? 0;
    return sum + missing * pricePerPoint * ratio;
  }, 0);
  return Math.ceil(cost);
}

export function repairAll(db: DataDB, state: GameState): boolean {
  if (!pay(state, getRepairCostCr(db, state.ship))) return false;
  for (const cfg of db.getShip(state.ship.shipId).compartments) {
    getCompartment(state.ship, cfg.id).armor = cfg.armor;
  }
  return true;
}

/** 補滿所有實彈武器彈倉的費用 */
export function getAmmoCostCr(db: DataDB, ship: ShipInstance): number {
  let cost = 0;
  for (const slot of Object.values(ship.compartments).flatMap((c) => c.slots)) {
    if (!slot.weaponId) continue;
    const w = db.getWeapon(slot.weaponId);
    if (!w.magazine_rounds) continue;
    cost += ((w.magazine_rounds - slot.ammo) / w.magazine_rounds) * (w.ammo_refill_price_cr ?? 0);
  }
  return Math.ceil(cost);
}

export function refillAmmo(db: DataDB, state: GameState): boolean {
  if (!pay(state, getAmmoCostCr(db, state.ship))) return false;
  for (const slot of Object.values(state.ship.compartments).flatMap((c) => c.slots)) {
    if (slot.weaponId) slot.ammo = db.getWeapon(slot.weaponId).magazine_rounds ?? 0;
  }
  return true;
}
