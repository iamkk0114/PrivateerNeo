import type { DataDB } from './data_db.ts';
import {
  addVec3,
  getForward,
  lengthVec3,
  quatLookDirection,
  scaleVec3,
  segmentHitShipOBB,
  subVec3,
  vec3,
} from './math.ts';
import { SeededRng } from './rng.ts';
import { ShipSim, type FiredProjectileSpec } from './ship_sim.ts';
import type { CompartmentId, ShipControlInput, Vec3 } from './types.ts';

export interface ActiveProjectile extends FiredProjectileSpec {
  id: number;
  prevPosition: Vec3;
}

export interface ExplosionEvent {
  id: number;
  position: Vec3;
  ageS: number;
  durationS: number;
}

export interface HitLogEntry {
  id: number;
  timeS: number;
  targetId: string;
  compartment: CompartmentId;
  hitPoint: Vec3;
  shieldDamage: number;
  shieldAfter: number;
  armorAfter: number;
  destroyed: boolean;
}

/** 靶船繞圈巡航設定（對應 stage0_plan 3-6） */
interface TargetOrbitState {
  center: Vec3;
  radiusM: number;
  angleRad: number;
  angularSpeedRadPerS: number;
  verticalAmplitudeM: number;
  verticalFrequencyRatio: number;
  orbitEnabled: boolean;
}

/**
 * WorldSim：固定時間步長（60Hz）的純 TypeScript 太空模擬世界。
 * 管理玩家船、靶船群（支援 3-5 一鍵生成與 3-6 繞圈巡航）、投射物掃掠碰撞與爆炸事件。
 */
export class WorldSim {
  public readonly db: DataDB;
  public readonly rng: SeededRng;
  public readonly player: ShipSim;
  public targets: ShipSim[] = [];
  public projectiles: ActiveProjectile[] = [];
  public explosions: ExplosionEvent[] = [];
  public recentHits: HitLogEntry[] = [];
  public simTimeS = 0;
  public targetOrbitEnabled = true;

  private nextProjectileId = 1;
  private nextTargetId = 1;
  private nextExplosionId = 1;
  private nextHitId = 1;
  private targetOrbits = new Map<string, TargetOrbitState>();

  constructor(db: DataDB, seed = 42) {
    this.db = db;
    this.rng = new SeededRng(seed);
    this.player = new ShipSim(db, 'player', 'hauler_starter', true);

    // 開局在玩家前方先放一艘靶船方便立即試射
    this.spawnTargetAhead(db.getTargetPractice().initial_spawn_distance_m);

    db.onReload(() => {
      this.player.applyData(false);
      for (const target of this.targets) {
        target.applyData(false);
      }
    });
  }

  /** 在玩家船頭前方 distanceM 公尺處（預設讀 target_practice.json）生成一艘海盜靶船（對應 stage0_plan 3-5，按 T 觸發） */
  spawnTargetAhead(distanceM = this.db.getTargetPractice().spawn_distance_m): ShipSim {
    const id = `target_${this.nextTargetId++}`;
    const target = new ShipSim(this.db, id, 'pirate_basic', false);
    const forward = getForward(this.player.rotation);
    target.position = addVec3(this.player.position, scaleVec3(forward, distanceM));
    // 面向玩家，方便觀察前艙受擊
    target.rotation = quatLookDirection(subVec3(this.player.position, target.position));

    const orbitCfg = this.db.getTargetPractice().orbit;
    const radiusM = orbitCfg.radius_m;
    const pirateMaxSpeed = this.db.getShip('pirate_basic').flight.max_speed_mps;
    // 以海盜極速的固定比例繞圈，讓玩家練習轉向追瞄
    const cruiseSpeed = pirateMaxSpeed * orbitCfg.speed_ratio;
    const center = addVec3(target.position, vec3(radiusM, 0, 0));

    this.targetOrbits.set(id, {
      center,
      radiusM,
      angleRad: Math.PI,
      angularSpeedRadPerS: cruiseSpeed / radiusM,
      verticalAmplitudeM: orbitCfg.vertical_amplitude_m,
      verticalFrequencyRatio: orbitCfg.vertical_frequency_ratio,
      orbitEnabled: this.targetOrbitEnabled,
    });

    this.targets.push(target);
    return target;
  }

  /** 取得離玩家最近的存活靶船，供 HUD 顯示護盾與分區裝甲 */
  getNearestTarget(): { ship: ShipSim; distanceM: number } | null {
    let best: ShipSim | null = null;
    let bestDist = Infinity;
    for (const t of this.targets) {
      if (!t.alive) continue;
      const d = lengthVec3(subVec3(t.position, this.player.position));
      if (d < bestDist) {
        bestDist = d;
        best = t;
      }
    }
    return best ? { ship: best, distanceM: bestDist } : null;
  }

  /** 推進一個固定步長（建議 dt = 1/60） */
  step(dt: number, playerInput: ShipControlInput): void {
    this.simTimeS += dt;

    // 1. 更新玩家船與開火
    const spawnedProjectiles = this.player.step(dt, playerInput);
    for (const spec of spawnedProjectiles) {
      this.projectiles.push({
        ...spec,
        id: this.nextProjectileId++,
        prevPosition: { ...spec.position },
      });
    }

    // 2. 更新靶船（護盾回充 ＋ 3-6 繞圈巡航）
    for (const target of this.targets) {
      if (!target.alive) continue;

      const orbit = this.targetOrbits.get(target.id);
      if (orbit && this.targetOrbitEnabled) {
        orbit.angleRad += orbit.angularSpeedRadPerS * dt;
        const nextPos: Vec3 = {
          x: orbit.center.x + Math.cos(orbit.angleRad) * orbit.radiusM,
          y:
            orbit.center.y +
            Math.sin(orbit.angleRad * orbit.verticalFrequencyRatio) * orbit.verticalAmplitudeM,
          z: orbit.center.z + Math.sin(orbit.angleRad) * orbit.radiusM,
        };
        const vel = scaleVec3(subVec3(nextPos, target.position), 1 / Math.max(dt, 1e-4));
        target.velocity = vel;
        target.speedMps = lengthVec3(vel);
        target.position = nextPos;
        if (target.speedMps > 1) {
          target.rotation = quatLookDirection(vel);
        }
      } else {
        target.velocity = vec3(0, 0, 0);
        target.speedMps = 0;
      }

      // 靶船護盾回充（階段 0 靶船不計電力，對齊 stage0_plan 3-3）
      const shieldGen = this.db.getEquipment('shield_generator_small');
      const regenDelay = shieldGen.regen_delay_s ?? this.db.getPower().shield_regen_delay_s;
      const regenRate = shieldGen.regen_points_per_s ?? 10;
      target.timeSinceLastHitS += dt;
      if (target.shield < target.shieldMax && target.timeSinceLastHitS >= regenDelay) {
        target.shield = Math.min(target.shieldMax, target.shield + regenRate * dt);
      }
    }

    // 3. 更新投射物並用掃掠線段檢測分區命中
    const survivingProjectiles: ActiveProjectile[] = [];
    for (const proj of this.projectiles) {
      proj.prevPosition = { ...proj.position };
      const stepVec = scaleVec3(proj.velocity, dt);
      proj.position = addVec3(proj.position, stepVec);
      proj.remainingRangeM -= lengthVec3(stepVec);

      let hitTarget = false;
      for (const target of this.targets) {
        if (!target.alive || target.id === proj.ownerId) continue;

        const hit = segmentHitShipOBB(
          proj.prevPosition,
          proj.position,
          target.position,
          target.rotation,
          target.halfExtents,
        );
        if (hit) {
          const weapon = this.db.getWeapon(proj.weaponId);
          const feedback = target.receiveHit(weapon, hit.compartment);
          this.recentHits.unshift({
            id: this.nextHitId++,
            timeS: this.simTimeS,
            targetId: target.id,
            compartment: feedback.compartment,
            hitPoint: hit.point,
            shieldDamage: feedback.shieldDamage,
            shieldAfter: target.shield,
            armorAfter: target.armor[feedback.compartment],
            destroyed: feedback.destroyed,
          });
          if (this.recentHits.length > 8) {
            this.recentHits.pop();
          }

          if (feedback.destroyed) {
            this.explosions.push({
              id: this.nextExplosionId++,
              position: { ...target.position },
              ageS: 0,
              durationS: 1.2,
            });
          }

          hitTarget = true;
          break;
        }
      }

      if (!hitTarget && proj.remainingRangeM > 0) {
        survivingProjectiles.push(proj);
      }
    }
    this.projectiles = survivingProjectiles;

    // 清理已擊毀的靶船
    this.targets = this.targets.filter((t) => t.alive);

    // 4. 更新爆炸事件生命週期
    for (const exp of this.explosions) {
      exp.ageS += dt;
    }
    this.explosions = this.explosions.filter((e) => e.ageS < e.durationS);
  }
}
