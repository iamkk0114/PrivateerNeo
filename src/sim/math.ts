import type { CompartmentId, Quat, Vec3 } from './types.ts';

/**
 * 純 TypeScript 3D 向量、四元數與分區受擊判定工具。
 * 座標系與 Godot / Three.js 保持一致（右手座標系：前方 -Z、上方 +Y、右方 +X）。
 * 刻意不依賴 Three.js，讓 src/sim/ 可在純 Node 環境無痛執行。
 */

export const DEG_TO_RAD = Math.PI / 180;

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function moveToward(current: number, target: number, maxDelta: number): number {
  const diff = target - current;
  if (Math.abs(diff) <= maxDelta) return target;
  return current + Math.sign(diff) * maxDelta;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function cloneVec3(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

export function addVec3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function subVec3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scaleVec3(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function lengthVec3(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = lengthVec3(v);
  if (len <= 1e-8) return { x: 0, y: 0, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function moveTowardVec3(current: Vec3, target: Vec3, maxDelta: number): Vec3 {
  const diff = subVec3(target, current);
  const dist = lengthVec3(diff);
  if (dist <= maxDelta || dist <= 1e-8) {
    return cloneVec3(target);
  }
  const ratio = maxDelta / dist;
  return {
    x: current.x + diff.x * ratio,
    y: current.y + diff.y * ratio,
    z: current.z + diff.z * ratio,
  };
}

export function quatIdentity(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function normalizeQuat(q: Quat): Quat {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len <= 1e-8) return quatIdentity();
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

export function multiplyQuat(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function quatFromAxisAngle(axis: Vec3, angleRad: number): Quat {
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  return {
    x: axis.x * s,
    y: axis.y * s,
    z: axis.z * s,
    w: Math.cos(half),
  };
}

/** 繞船體自身局部軸旋轉（對應 Godot 的 rotate_object_local） */
export function rotateQuatLocal(q: Quat, localAxis: Vec3, angleRad: number): Quat {
  if (Math.abs(angleRad) <= 1e-9) return q;
  return normalizeQuat(multiplyQuat(q, quatFromAxisAngle(localAxis, angleRad)));
}

/** 用四元數旋轉向量（局部 → 世界） */
export function rotateVec3ByQuat(v: Vec3, q: Quat): Vec3 {
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;
  const ix = qw * v.x + qy * v.z - qz * v.y;
  const iy = qw * v.y + qz * v.x - qx * v.z;
  const iz = qw * v.z + qx * v.y - qy * v.x;
  const iw = -qx * v.x - qy * v.y - qz * v.z;
  return {
    x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
    y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
    z: iz * qw + iw * -qz + ix * -qy - iy * -qx,
  };
}

/** 用四元數逆旋轉向量（世界 → 局部） */
export function inverseRotateVec3ByQuat(v: Vec3, q: Quat): Vec3 {
  return rotateVec3ByQuat(v, { x: -q.x, y: -q.y, z: -q.z, w: q.w });
}

/** 往目標姿態旋轉，最多轉 maxRad 弧度 */
export function rotateQuatToward(from: Quat, to: Quat, maxRad: number): Quat {
  let dot = from.x * to.x + from.y * to.y + from.z * to.z + from.w * to.w;
  // q 與 -q 是同一個姿態，取較近的那一側
  const sign = dot < 0 ? -1 : 1;
  dot = Math.min(1, Math.abs(dot));
  const angle = 2 * Math.acos(dot);
  if (angle <= maxRad || angle < 1e-6) return to;
  const half = angle / 2;
  const t = maxRad / angle;
  const a = Math.sin((1 - t) * half) / Math.sin(half);
  const b = (Math.sin(t * half) / Math.sin(half)) * sign;
  return normalizeQuat({
    x: from.x * a + to.x * b,
    y: from.y * a + to.y * b,
    z: from.z * a + to.z * b,
    w: from.w * a + to.w * b,
  });
}

/** 取得船頭方向（局部 -Z 轉世界座標） */
export function getForward(q: Quat): Vec3 {
  return rotateVec3ByQuat({ x: 0, y: 0, z: -1 }, q);
}

/** 取得船右方（局部 +X 轉世界座標） */
export function getRight(q: Quat): Vec3 {
  return rotateVec3ByQuat({ x: 1, y: 0, z: 0 }, q);
}

/** 取得船上方（局部 +Y 轉世界座標） */
export function getUp(q: Quat): Vec3 {
  return rotateVec3ByQuat({ x: 0, y: 1, z: 0 }, q);
}

/** 讓船頭 (-Z) 朝向目標方向（世界上方近似 +Y） */
export function quatLookDirection(forwardDir: Vec3): Quat {
  const f = normalizeVec3(forwardDir);
  if (lengthVec3(f) <= 1e-8) return quatIdentity();
  // 右手系：z 軸為 -forward
  const zx = -f.x;
  const zy = -f.y;
  const zz = -f.z;
  let upX = 0;
  let upY = 1;
  let upZ = 0;
  if (Math.abs(zy) > 0.99) {
    upY = 0;
    upZ = 1;
  }
  // x = normalize(up × z)
  let xx = upY * zz - upZ * zy;
  let xy = upZ * zx - upX * zz;
  let xz = upX * zy - upY * zx;
  const xLen = Math.hypot(xx, xy, xz) || 1;
  xx /= xLen;
  xy /= xLen;
  xz /= xLen;
  // y = z × x
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  // 3x3 旋轉矩陣轉四元數
  const trace = xx + yy + zz;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1.0);
    return normalizeQuat({
      w: 0.25 / s,
      x: (yz - zy) * s,
      y: (zx - xz) * s,
      z: (xy - yx) * s,
    });
  }
  if (xx > yy && xx > zz) {
    const s = 2.0 * Math.sqrt(1.0 + xx - yy - zz);
    return normalizeQuat({
      w: (yz - zy) / s,
      x: 0.25 * s,
      y: (xy + yx) / s,
      z: (zx + xz) / s,
    });
  }
  if (yy > zz) {
    const s = 2.0 * Math.sqrt(1.0 + yy - xx - zz);
    return normalizeQuat({
      w: (zx - xz) / s,
      x: (xy + yx) / s,
      y: 0.25 * s,
      z: (yz + zy) / s,
    });
  }
  const s = 2.0 * Math.sqrt(1.0 + zz - xx - yy);
  return normalizeQuat({
    w: (xy - yx) / s,
    x: (zx + xz) / s,
    y: (yz + zy) / s,
    z: 0.25 * s,
  });
}

export interface HitResult {
  t: number; // 線段參數 [0, 1]
  point: Vec3; // 世界座標命中點
  compartment: CompartmentId;
}

/**
 * 掃掠線段（prevPos → nextPos）與船體包圍盒（OBB）相交檢測，
 * 並依局部命中點位置決定命中前艙 / 左舷 / 右舷 / 後艙。
 * 用掃掠線段可避免 1,500 m/s 高速雷射穿牆。
 */
export function segmentHitShipOBB(
  segStart: Vec3,
  segEnd: Vec3,
  shipPos: Vec3,
  shipRot: Quat,
  halfExtents: Vec3,
): HitResult | null {
  // 將線段轉到船體局部座標系
  const p0 = inverseRotateVec3ByQuat(subVec3(segStart, shipPos), shipRot);
  const p1 = inverseRotateVec3ByQuat(subVec3(segEnd, shipPos), shipRot);
  const d = subVec3(p1, p0);

  let tMin = 0.0;
  let tMax = 1.0;

  const axes: Array<['x' | 'y' | 'z', number]> = [
    ['x', halfExtents.x],
    ['y', halfExtents.y],
    ['z', halfExtents.z],
  ];

  for (const [axis, half] of axes) {
    const origin = p0[axis];
    const dir = d[axis];
    if (Math.abs(dir) < 1e-8) {
      if (origin < -half || origin > half) return null;
    } else {
      let t1 = (-half - origin) / dir;
      let t2 = (half - origin) / dir;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return null;
    }
  }

  const localHit = addVec3(p0, scaleVec3(d, tMin));
  const worldHit = addVec3(shipPos, rotateVec3ByQuat(localHit, shipRot));

  return { t: tMin, point: worldHit, compartment: classifyCompartment(localHit, halfExtents) };
}

/** 依船體局部座標判斷屬於哪個分區（船頭是 -Z、左舷 -X、右舷 +X、後艙 +Z） */
export function classifyCompartment(local: Vec3, halfExtents: Vec3): CompartmentId {
  const nx = local.x / Math.max(halfExtents.x, 1e-4);
  const nz = local.z / Math.max(halfExtents.z, 1e-4);
  if (Math.abs(nz) >= Math.abs(nx)) return nz <= 0 ? 'front' : 'aft';
  return nx < 0 ? 'port' : 'starboard';
}
