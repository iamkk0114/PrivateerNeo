import {
  addVec3,
  clamp,
  dotVec3,
  inverseRotateVec3ByQuat,
  lengthVec3,
  normalizeVec3,
  scaleVec3,
  subVec3,
} from './math.ts';
import type { ShipSim } from './ship_sim.ts';
import type { Vec3 } from './types.ts';

export interface Obstacle {
  position: Vec3;
  radiusM: number;
}

const AVOID_LOOKAHEAD_S = 3;
const AVOID_MARGIN_M = 35;

/** 把船頭轉向某個世界方向所需的偏航／俯仰輸入，errorRad 為目前夾角 */
export function steerToward(
  ship: ShipSim,
  direction: Vec3,
): { yawAxis: number; pitchAxis: number; errorRad: number } {
  const local = normalizeVec3(inverseRotateVec3ByQuat(direction, ship.rotation));
  const errorRad = Math.acos(clamp(-local.z, -1, 1));
  // 用橫向分量決定往哪邊轉，大小由總夾角決定；目標在正後方時固定往左轉
  const lateral = Math.hypot(local.x, local.y);
  // 剛好能在對準時停住的最大舵量：舵從 s 回正期間會再轉過 s^(指數+1) × 停轉角
  const strength = clamp(
    (errorRad / ship.getTurnStopAngleRad()) ** (1 / (ship.getTurnExponent() + 1)) * 0.95,
    0,
    1,
  );
  if (lateral < 1e-4) return { yawAxis: local.z > 0 ? 1 : 0, pitchAxis: 0, errorRad };
  return {
    yawAxis: (-local.x / lateral) * strength,
    pitchAxis: (local.y / lateral) * strength,
    errorRad,
  };
}

/** 把油門推到指定比例所需的輸入 */
export function throttleToward(ship: ShipSim, ratio: number): number {
  return clamp((ratio - ship.throttle) * 8, -1, 1);
}

/** 前方航線會撞上障礙物時，把飛行方向往外偏開 */
export function avoidObstacles(ship: ShipSim, direction: Vec3, obstacles: Obstacle[]): Vec3 {
  const speed = lengthVec3(ship.velocity);
  const travel = speed > 20 ? normalizeVec3(ship.velocity) : normalizeVec3(direction);
  const reach = Math.max(speed * AVOID_LOOKAHEAD_S, 120);
  let nearest = Infinity;
  let result = direction;
  for (const o of obstacles) {
    const rel = subVec3(o.position, ship.position);
    const along = dotVec3(rel, travel);
    if (along < 0 || along - o.radiusM > reach || along >= nearest) continue;
    const away = subVec3(scaleVec3(travel, along), rel);
    const miss = lengthVec3(away);
    if (miss > o.radiusM + AVOID_MARGIN_M) continue;
    nearest = along;
    const side = miss > 1 ? scaleVec3(away, 1 / miss) : { x: 0, y: 1, z: 0 };
    result = normalizeVec3(addVec3(travel, scaleVec3(side, 1.4)));
  }
  return result;
}

/**
 * 前置預判點：以指定彈速射擊，子彈與等速移動的目標會合的位置（相對射手）與飛行時間。
 * 解 |rel + relVel·t| = 彈速·t；追不上時退回目前距離的飛行時間。
 */
export function leadPoint(
  shooter: ShipSim,
  target: ShipSim,
  projectileSpeedMps: number,
): { offset: Vec3; timeS: number } {
  const rel = subVec3(target.position, shooter.position);
  const relVel = subVec3(target.velocity, shooter.velocity);
  const a = projectileSpeedMps ** 2 - dotVec3(relVel, relVel);
  const b = dotVec3(rel, relVel);
  const timeS =
    a > 1
      ? (b + Math.sqrt(b * b + a * dotVec3(rel, rel))) / a
      : lengthVec3(rel) / projectileSpeedMps;
  return { offset: addVec3(rel, scaleVec3(relVel, timeS)), timeS };
}

/** 海盜用的粗略預判（兩次迭代）：追擊時傳入的速度可能追不上目標，精確解會指向極遠處 */
export function leadDirection(shooter: ShipSim, target: ShipSim, projectileSpeedMps: number): Vec3 {
  const rel = subVec3(target.position, shooter.position);
  const relVel = subVec3(target.velocity, shooter.velocity);
  let t = lengthVec3(rel) / projectileSpeedMps;
  t = lengthVec3(addVec3(rel, scaleVec3(relVel, t))) / projectileSpeedMps;
  return normalizeVec3(addVec3(rel, scaleVec3(relVel, t)));
}
