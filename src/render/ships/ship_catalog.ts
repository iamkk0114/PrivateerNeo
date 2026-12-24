import type * as THREE from 'three';
import type { ShipEntry, ShipGalleryConfig } from '../../sim/types.ts';
import { containerShip, lightHauler, liquidTanker, passengerLiner } from './merchant_ships.ts';
import { escortFrigate, patrolCraft, superiorityFighter } from './military_ships.ts';
import { heavyGunboat, lightInterceptor, stealthAmbusher, twinCannonRaider } from './pirate_ships.ts';
import { ShipBuilder } from './ship_builder.ts';

const DESIGNS: Readonly<Record<string, (b: ShipBuilder) => void>> = {
  pirate_interceptor: lightInterceptor,
  pirate_raider: twinCannonRaider,
  pirate_gunboat: heavyGunboat,
  pirate_ambusher: stealthAmbusher,
  merchant_hauler: lightHauler,
  merchant_container: containerShip,
  merchant_tanker: liquidTanker,
  merchant_liner: passengerLiner,
  military_patrol: patrolCraft,
  military_fighter: superiorityFighter,
  military_frigate: escortFrigate,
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
