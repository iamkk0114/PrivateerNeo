import type * as THREE from 'three';
import { containerShip, lightHauler, liquidTanker, oreCarrier, passengerLiner } from './merchant_ships.ts';
import { escortFrigate, heavyStriker, mercenaryCustom, patrolCraft, superiorityFighter } from './military_ships.ts';
import { heavyGunboat, lightInterceptor, stealthAmbusher, twinCannonRaider, zealotRam } from './pirate_ships.ts';
import { ShipBuilder, type ShipPalette } from './ship_builder.ts';

/** data/ship_gallery.json 的單艘設定 */
export interface ShipEntry {
  id: string;
  name: string;
  length_m: number;
  /** 細節貼圖重複一次涵蓋的長度；大船放大才不會密密麻麻 */
  trim_tile_m: number;
  palette: string;
  worn: boolean;
  seed: number;
  /** 一句話造型重點 */
  design: string;
}

export interface ShipGroup {
  id: string;
  name: string;
  ships: ShipEntry[];
}

export interface ShipGalleryConfig {
  palettes: Record<string, ShipPalette>;
  groups: ShipGroup[];
}

const DESIGNS: Readonly<Record<string, (b: ShipBuilder) => void>> = {
  pirate_interceptor: lightInterceptor,
  pirate_raider: twinCannonRaider,
  pirate_gunboat: heavyGunboat,
  pirate_ambusher: stealthAmbusher,
  zealot_ram: zealotRam,
  merchant_hauler: lightHauler,
  merchant_container: containerShip,
  merchant_tanker: liquidTanker,
  merchant_ore: oreCarrier,
  merchant_liner: passengerLiner,
  military_patrol: patrolCraft,
  military_fighter: superiorityFighter,
  military_striker: heavyStriker,
  military_frigate: escortFrigate,
  mercenary_custom: mercenaryCustom,
};

/** 只組零件、不合併，給檢查腳本用 */
export function assembleShip(ship: ShipEntry): ShipBuilder {
  const design = DESIGNS[ship.id];
  if (!design) throw new Error(`沒有「${ship.id}」的造型程式`);
  const b = new ShipBuilder(ship.seed);
  design(b);
  return b;
}

export function buildShip(cfg: ShipGalleryConfig, ship: ShipEntry): THREE.BufferGeometry {
  const palette = cfg.palettes[ship.palette];
  if (!palette) throw new Error(`沒有「${ship.palette}」色票`);
  return assembleShip(ship).build(palette, ship.length_m, ship.trim_tile_m);
}
