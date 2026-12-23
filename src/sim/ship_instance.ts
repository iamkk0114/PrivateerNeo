import type { DataDB } from './data_db.ts';
import type { CompartmentConfig, CompartmentId, LoadClassConfig } from './types.ts';

/** 一個武器掛點：weaponId 為 null 代表空掛點；ammo 只對實彈武器有意義 */
export interface WeaponSlot {
  weaponId: string | null;
  ammo: number;
}

export interface CompartmentInstance {
  equipment: string[];
  slots: WeaponSlot[];
  armor: number;
  /** 商品 id → 櫃數 */
  cargo: Record<string, number>;
}

/**
 * ShipInstance：一艘船「目前裝了什麼、剩多少裝甲與彈藥」的純資料（可直接序列化）。
 * 船體固定數值仍在 data/ships/*.json；ShipSim 負責飛行與戰鬥時的即時狀態。
 */
export interface ShipInstance {
  shipId: string;
  compartments: Partial<Record<CompartmentId, CompartmentInstance>>;
}

export function createWeaponSlot(db: DataDB, weaponId: string | null): WeaponSlot {
  return { weaponId, ammo: weaponId ? (db.getWeapon(weaponId).magazine_rounds ?? 0) : 0 };
}

/** 依船體 JSON 的預設裝備建立一艘全新的船 */
export function createShipInstance(db: DataDB, shipId: string): ShipInstance {
  const compartments: ShipInstance['compartments'] = {};
  for (const comp of db.getShip(shipId).compartments) {
    const slots: WeaponSlot[] = [];
    for (let i = 0; i < comp.hardpoints; i++) {
      slots.push(createWeaponSlot(db, comp.weapons[i] ?? null));
    }
    compartments[comp.id] = { equipment: [...comp.equipment], slots, armor: comp.armor, cargo: {} };
  }
  return { shipId, compartments };
}

export function getCompartment(ship: ShipInstance, id: CompartmentId): CompartmentInstance {
  const comp = ship.compartments[id];
  if (!comp) throw new Error(`ShipInstance: ${ship.shipId} 沒有分區 "${id}"`);
  return comp;
}

export function hasEquipment(ship: ShipInstance, equipmentId: string): boolean {
  return Object.values(ship.compartments).some((c) => c.equipment.includes(equipmentId));
}

/** 全船所有設備 id（同一設備裝兩件就出現兩次） */
export function listEquipment(ship: ShipInstance): string[] {
  return Object.values(ship.compartments).flatMap((c) => c.equipment);
}

/** 武器目前重量：mass_u 含滿彈倉，已射出的彈藥要扣掉（GDD 第四章第 2 節） */
function weaponMassU(db: DataDB, slot: WeaponSlot): number {
  if (!slot.weaponId) return 0;
  const w = db.getWeapon(slot.weaponId);
  const spent = (w.magazine_rounds ?? 0) - (w.magazine_rounds !== undefined ? slot.ammo : 0);
  return w.mass_u - spent * (w.round_mass_u ?? 0);
}

function compartmentMassU(db: DataDB, cfg: CompartmentConfig, comp: CompartmentInstance): number {
  const armorMat = db.getEquipmentTable().armor_materials[cfg.armor_material];
  return (
    comp.equipment.reduce((sum, id) => sum + db.getEquipment(id).mass_u, 0) +
    Object.entries(comp.cargo).reduce((sum, [id, n]) => sum + db.getCommodity(id).mass_u * n, 0) +
    comp.slots.reduce((sum, slot) => sum + weaponMassU(db, slot), 0) +
    cfg.armor * (armorMat?.mass_u_per_point ?? 0)
  );
}

/** 船體以外的總重量（設備、武器與剩餘彈藥、裝甲、貨物），單位 mass_u（1 = 100 g） */
export function getPayloadMassU(db: DataDB, ship: ShipInstance): number {
  return db
    .getShip(ship.shipId)
    .compartments.reduce((sum, c) => sum + compartmentMassU(db, c, getCompartment(ship, c.id)), 0);
}

export function getTotalMassU(db: DataDB, ship: ShipInstance): number {
  return db.getShip(ship.shipId).hull_mass_u + getPayloadMassU(db, ship);
}

export function getLoadRatio(db: DataDB, ship: ShipInstance): number {
  return getPayloadMassU(db, ship) / db.getShip(ship.shipId).rated_load_u;
}

export function getLoadClass(db: DataDB, ship: ShipInstance): LoadClassConfig {
  const ratio = getLoadRatio(db, ship);
  const classes = db.getLoadClasses();
  return classes.find((c) => c.max_ratio === null || ratio < c.max_ratio) ?? classes[classes.length - 1];
}
