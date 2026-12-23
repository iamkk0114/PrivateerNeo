import type { DataDB } from './data_db.ts';
import { getCompartment, type ShipInstance } from './ship_instance.ts';
import type { CompartmentId } from './types.ts';

export type CargoCount = Record<string, number>;

/** 分區剩餘空間（L）：容積 − 設備 − 武器 − 貨櫃 */
export function getFreeVolumeL(db: DataDB, ship: ShipInstance, id: CompartmentId): number {
  const cfg = db.getShip(ship.shipId).compartments.find((c) => c.id === id);
  if (!cfg) return 0;
  const comp = getCompartment(ship, id);
  let used = comp.equipment.reduce((n, eq) => n + db.getEquipment(eq).volume_l, 0);
  for (const slot of comp.slots) {
    if (slot.weaponId) used += db.getWeapon(slot.weaponId).volume_l;
  }
  const containers = Object.values(comp.cargo).reduce((n, c) => n + c, 0);
  return cfg.volume_l - used - containers * db.getContainerVolumeL();
}

export function getFreeContainers(db: DataDB, ship: ShipInstance): number {
  return db
    .getShip(ship.shipId)
    .compartments.reduce(
      (n, c) => n + Math.max(0, Math.floor(getFreeVolumeL(db, ship, c.id) / db.getContainerVolumeL())),
      0,
    );
}

/** 裝貨：自動優先放進目前裝甲最厚的分區（GDD 第三章第 3 節）。回傳實際裝入的櫃數 */
export function addCargo(db: DataDB, ship: ShipInstance, commodityId: string, count: number): number {
  const order = [...db.getShip(ship.shipId).compartments].sort(
    (a, b) => getCompartment(ship, b.id).armor - getCompartment(ship, a.id).armor,
  );
  let left = count;
  for (const cfg of order) {
    const fits = Math.floor(getFreeVolumeL(db, ship, cfg.id) / db.getContainerVolumeL());
    const n = Math.min(left, Math.max(0, fits));
    if (n > 0) {
      const { cargo } = getCompartment(ship, cfg.id);
      cargo[commodityId] = (cargo[commodityId] ?? 0) + n;
      left -= n;
    }
  }
  return count - left;
}

/** 卸貨：從裝甲最薄的分區先拿。回傳實際移除的櫃數 */
export function removeCargo(ship: ShipInstance, commodityId: string, count: number): number {
  const comps = Object.values(ship.compartments).sort((a, b) => a.armor - b.armor);
  let left = count;
  for (const { cargo } of comps) {
    const n = Math.min(left, cargo[commodityId] ?? 0);
    if (n <= 0) continue;
    cargo[commodityId] -= n;
    if (cargo[commodityId] === 0) delete cargo[commodityId];
    left -= n;
  }
  return count - left;
}

/** 全船各商品櫃數 */
export function totalCargo(ship: ShipInstance): CargoCount {
  const out: CargoCount = {};
  for (const { cargo } of Object.values(ship.compartments)) {
    for (const [id, n] of Object.entries(cargo)) out[id] = (out[id] ?? 0) + n;
  }
  return out;
}

export function countContainers(ship: ShipInstance): number {
  return Object.values(totalCargo(ship)).reduce((n, c) => n + c, 0);
}

/** 以基準價估算的貨物總值，海盜勒索時以此計算 */
export function cargoValueCr(db: DataDB, ship: ShipInstance): number {
  return Object.entries(totalCargo(ship)).reduce(
    (n, [id, c]) => n + c * db.getCommodity(id).base_price_cr,
    0,
  );
}

/** 挑出總值剛好達到 targetCr 的貨櫃（盡量少賠）：先挑不超過差額的最貴者，最後補一櫃最便宜的 */
export function pickCargoWorth(db: DataDB, ship: ShipInstance, targetCr: number): string[] {
  const left = { ...totalCargo(ship) };
  const picked: string[] = [];
  let remaining = targetCr;
  const price = (id: string): number => db.getCommodity(id).base_price_cr;
  while (remaining > 0) {
    const available = Object.keys(left)
      .filter((id) => left[id] > 0)
      .sort((a, b) => price(a) - price(b));
    if (available.length === 0) break;
    const covering = available.find((id) => price(id) >= remaining);
    const id = covering ?? available[available.length - 1];
    left[id] -= 1;
    remaining -= price(id);
    picked.push(id);
  }
  return picked;
}
