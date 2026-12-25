import { lengthVec3, scaleVec3, subVec3, vec3, addVec3 } from './math.ts';
import { SeededRng } from './rng.ts';
import type { AsteroidFieldConfig, Vec3 } from './types.ts';

export interface Asteroid {
  position: Vec3;
  radiusM: number;
  /** 外觀旋轉（弧度），只給畫面層用；碰撞以球體計算 */
  spin: Vec3;
}

/** 依固定種子產生小行星帶或小石塊區；畫面與模擬共用同一份清單 */
export function generateAsteroids(fields: AsteroidFieldConfig[]): Asteroid[] {
  const out: Asteroid[] = [];
  for (const f of fields) {
    const rng = new SeededRng(f.seed);
    for (let i = 0; i < f.count; i++) {
      let offset = vec3(
        rng.range(-f.extent_m, f.extent_m),
        rng.range(-f.extent_m, f.extent_m),
        rng.range(-f.extent_m, f.extent_m),
      );
      const radiusM = rng.range(f.radius_min_m, f.radius_max_m);
      const dist = lengthVec3(offset);
      const minDist = f.clear_radius_m + radiusM;
      if (dist < minDist) offset = scaleVec3(offset, minDist / Math.max(dist, 1e-3));
      out.push({
        position: addVec3(f.center_m, offset),
        radiusM,
        spin: vec3(rng.range(0, Math.PI), rng.range(0, Math.PI), rng.range(0, Math.PI)),
      });
    }
  }
  return out;
}

/** 線段是否碰到球體（投射物打在小行星上） */
export function segmentHitsSphere(a: Vec3, b: Vec3, center: Vec3, radius: number): boolean {
  const d = subVec3(b, a);
  const m = subVec3(center, a);
  const len2 = d.x * d.x + d.y * d.y + d.z * d.z;
  const t = len2 > 0 ? Math.max(0, Math.min(1, (m.x * d.x + m.y * d.y + m.z * d.z) / len2)) : 0;
  return lengthVec3(subVec3(m, scaleVec3(d, t))) <= radius;
}
