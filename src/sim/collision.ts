import {
  addVec3,
  classifyCompartment,
  dotVec3,
  inverseRotateVec3ByQuat,
  lengthVec3,
  rotateVec3ByQuat,
  scaleVec3,
  subVec3,
  clamp,
} from './math.ts';
import type { ShipSim } from './ship_sim.ts';
import type { CollisionConfig, CompartmentId, Vec3 } from './types.ts';

export interface ShipContact {
  /** 由障礙物指向船的單位法向量 */
  normal: Vec3;
  penetrationM: number;
  point: Vec3;
  compartment: CompartmentId;
}

/** 船體包圍盒 vs. 球體（小行星、其他船、貨櫃） */
export function shipVsSphere(ship: ShipSim, center: Vec3, radius: number): ShipContact | null {
  const h = ship.halfExtents;
  const rel = subVec3(center, ship.position);
  if (lengthVec3(rel) > lengthVec3(h) + radius) return null;
  const local = inverseRotateVec3ByQuat(rel, ship.rotation);
  const closest = {
    x: clamp(local.x, -h.x, h.x),
    y: clamp(local.y, -h.y, h.y),
    z: clamp(local.z, -h.z, h.z),
  };
  const diff = subVec3(closest, local);
  const dist = lengthVec3(diff);
  if (dist >= radius) return null;
  // 球心已在船體內（極端情況）：直接用兩者中心連線當法向
  const normalLocal = dist > 1e-6 ? scaleVec3(diff, 1 / dist) : scaleVec3(local, -1 / (lengthVec3(local) || 1));
  return {
    normal: rotateVec3ByQuat(normalLocal, ship.rotation),
    penetrationM: radius - dist,
    point: addVec3(ship.position, rotateVec3ByQuat(closest, ship.rotation)),
    compartment: classifyCompartment(closest, h),
  };
}

/** 船（以球體近似）vs. 軸對齊方塊，用於太空站外形 */
export function shipVsBox(ship: ShipSim, center: Vec3, half: Vec3): ShipContact | null {
  const radius = shipCollisionRadius(ship);
  const rel = subVec3(ship.position, center);
  const closest = {
    x: clamp(rel.x, -half.x, half.x),
    y: clamp(rel.y, -half.y, half.y),
    z: clamp(rel.z, -half.z, half.z),
  };
  const diff = subVec3(rel, closest);
  const dist = lengthVec3(diff);
  if (dist >= radius) return null;

  let normal: Vec3;
  let penetrationM: number;
  if (dist > 1e-6) {
    normal = scaleVec3(diff, 1 / dist);
    penetrationM = radius - dist;
  } else {
    // 船心已在方塊內：從最淺的一面推出去
    const axes = (['x', 'y', 'z'] as const).map((k) => ({ k, depth: half[k] - Math.abs(rel[k]) }));
    const { k, depth } = axes.sort((a, b) => a.depth - b.depth)[0];
    normal = { x: 0, y: 0, z: 0, [k]: rel[k] < 0 ? -1 : 1 };
    penetrationM = depth + radius;
  }
  const point = addVec3(center, closest);
  const local = inverseRotateVec3ByQuat(scaleVec3(normal, -1), ship.rotation);
  return { normal, penetrationM, point, compartment: classifyCompartment(local, { x: 1, y: 1, z: 1 }) };
}

/** GDD 第五章第 4 節：傷害 =（法向相對速度 − 20）× 1.5 × 質量比例 */
export function collisionDamage(cfg: CollisionConfig, closingMps: number, massRatio: number): number {
  return Math.max(0, closingMps - cfg.safe_speed_mps) * cfg.damage_per_mps * massRatio;
}

/** 船與船碰撞時，把對方近似成球體的半徑 */
export function shipCollisionRadius(ship: ShipSim): number {
  const h = ship.halfExtents;
  return (h.x + h.y + h.z) / 3;
}

/**
 * 把船推出障礙物並反彈，回傳撞上前的法向接近速度（m/s，分離中為 0）。
 * pushShare 是這艘船要負擔的位移與速度變化比例（撞固定物為 1）。
 */
export function bounceShip(
  ship: ShipSim,
  contact: ShipContact,
  otherVelocity: Vec3,
  pushShare: number,
  restitution: number,
): number {
  const relVel = subVec3(ship.velocity, otherVelocity);
  const closing = -dotVec3(relVel, contact.normal);
  ship.position = addVec3(ship.position, scaleVec3(contact.normal, contact.penetrationM * pushShare));
  if (closing <= 0) return 0;
  ship.applyVelocityChange(scaleVec3(contact.normal, closing * (1 + restitution) * pushShare));
  return closing;
}
