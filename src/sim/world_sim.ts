import { generateAsteroids, segmentHitsSphere, type Asteroid } from './asteroids.ts';
import {
  bounceShip,
  collisionDamage,
  shipCollisionRadius,
  shipVsSphere,
  type ShipContact,
} from './collision.ts';
import type { DataDB } from './data_db.ts';
import {
  addVec3,
  classifyCompartment,
  getForward,
  inverseRotateVec3ByQuat,
  lengthVec3,
  quatLookDirection,
  scaleVec3,
  segmentHitShipOBB,
  subVec3,
  vec3,
} from './math.ts';
import { SeededRng } from './rng.ts';
import { ShipSim, type FiredProjectileSpec, type HitFeedback } from './ship_sim.ts';
import type { ShipControlInput, Vec3, CompartmentId } from './types.ts';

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
  public asteroids: Asteroid[] = [];
  public simTimeS = 0;
  public targetOrbitEnabled = true;

  private nextProjectileId = 1;
  private nextTargetId = 1;
  private nextExplosionId = 1;
  private nextHitId = 1;
  /** 同一對物體上次計算碰撞傷害的時間，避免連續扣血 */
  private collisionTimes = new Map<string, number>();
  private targetOrbits = new Map<string, TargetOrbitState>();

  constructor(db: DataDB, seed = 42) {
    this.db = db;
    this.rng = new SeededRng(seed);
    this.player = new ShipSim(db, 'player', 'hauler_starter', true);

    this.asteroids = generateAsteroids(db.getSystem().asteroid_fields);

    // 開局在玩家前方先放一艘靶船方便立即試射
    this.spawnTargetAhead(db.getTargetPractice().initial_spawn_distance_m);

    db.onReload(() => {
      this.player.applyData(false);
      for (const target of this.targets) {
        target.applyData(false);
      }
      this.asteroids = generateAsteroids(db.getSystem().asteroid_fields);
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

      target.regenShieldUnpowered(dt);
    }

    // 3. 碰撞、投射物與爆炸
    this.resolveCollisions();
    this.updateProjectiles(dt);
    this.targets = this.targets.filter((t) => t.alive);

    for (const exp of this.explosions) {
      exp.ageS += dt;
    }
    this.explosions = this.explosions.filter((e) => e.ageS < e.durationS);
  }

  private aliveShips(): ShipSim[] {
    return [this.player, ...this.targets].filter((s) => s.alive);
  }

  /** 用掃掠線段檢測投射物打中哪艘船的哪個分區；小行星會擋下子彈 */
  private updateProjectiles(dt: number): void {
    const surviving: ActiveProjectile[] = [];
    for (const proj of this.projectiles) {
      proj.prevPosition = { ...proj.position };
      const stepVec = scaleVec3(proj.velocity, dt);
      proj.position = addVec3(proj.position, stepVec);
      proj.remainingRangeM -= lengthVec3(stepVec);
      if (this.projectileHitsShip(proj) || this.projectileHitsObstacle(proj)) continue;
      if (proj.remainingRangeM > 0) surviving.push(proj);
    }
    this.projectiles = surviving;
  }

  private projectileHitsObstacle(proj: ActiveProjectile): boolean {
    return this.asteroids.some((a) =>
      segmentHitsSphere(proj.prevPosition, proj.position, a.position, a.radiusM),
    );
  }

  private projectileHitsShip(proj: ActiveProjectile): boolean {
    for (const ship of this.aliveShips()) {
      if (ship.id === proj.ownerId) continue;
      const hit = segmentHitShipOBB(
        proj.prevPosition,
        proj.position,
        ship.position,
        ship.rotation,
        ship.halfExtents,
      );
      if (!hit) continue;
      const feedback = ship.receiveHit(this.db.getWeapon(proj.weaponId), hit.compartment);
      this.recordHit(ship, hit.point, feedback);
      return true;
    }
    return false;
  }

  private recordHit(ship: ShipSim, hitPoint: Vec3, feedback: HitFeedback): void {
    this.recentHits.unshift({
      id: this.nextHitId++,
      timeS: this.simTimeS,
      targetId: ship.id,
      compartment: feedback.compartment,
      hitPoint,
      shieldDamage: feedback.shieldDamage,
      shieldAfter: ship.shield,
      armorAfter: ship.armor[feedback.compartment],
      destroyed: feedback.destroyed,
    });
    if (this.recentHits.length > 8) this.recentHits.pop();
    if (feedback.destroyed) {
      this.explosions.push({
        id: this.nextExplosionId++,
        position: { ...ship.position },
        ageS: 0,
        durationS: 1.2,
      });
    }
  }

  private resolveCollisions(): void {
    const ships = this.aliveShips();
    for (let i = 0; i < ships.length; i++) {
      const ship = ships[i];
      this.asteroids.forEach((a, idx) => {
        const contact = shipVsSphere(ship, a.position, a.radiusM);
        if (contact) this.hitStaticBody(ship, contact, `asteroid_${idx}`);
      });
      for (let j = i + 1; j < ships.length; j++) {
        this.collideShips(ship, ships[j]);
      }
    }
  }

  /** 撞上固定物（小行星、太空站）：對方質量視為無限大，自己承受全部傷害。回傳撞擊速度 */
  private hitStaticBody(ship: ShipSim, contact: ShipContact, bodyId: string): number {
    const cfg = this.db.getCollision();
    const closing = bounceShip(ship, contact, vec3(), 1, cfg.restitution);
    this.damageByCollision(ship, contact, closing, 1, bodyId);
    return closing;
  }

  private collideShips(a: ShipSim, b: ShipSim): void {
    const contactA = shipVsSphere(a, b.position, shipCollisionRadius(b));
    if (!contactA) return;
    const cfg = this.db.getCollision();
    // 質量比例 = 對方質量 ÷ 雙方總質量，同時決定誰被彈開比較多
    const shareA = b.totalMassU / (a.totalMassU + b.totalMassU);
    const contactB: ShipContact = {
      ...contactA,
      normal: scaleVec3(contactA.normal, -1),
      compartment: classifyCompartment(
        inverseRotateVec3ByQuat(subVec3(contactA.point, b.position), b.rotation),
        b.halfExtents,
      ),
    };
    const velA = a.velocity;
    const closing = bounceShip(a, contactA, b.velocity, shareA, cfg.restitution);
    bounceShip(b, contactB, velA, 1 - shareA, cfg.restitution);
    this.damageByCollision(a, contactA, closing, shareA, b.id);
    this.damageByCollision(b, contactB, closing, 1 - shareA, a.id);
  }

  private damageByCollision(
    ship: ShipSim,
    contact: ShipContact,
    closingMps: number,
    massRatio: number,
    otherId: string,
  ): void {
    const cfg = this.db.getCollision();
    const damage = collisionDamage(cfg, closingMps, massRatio);
    if (damage <= 0) return;
    const pairKey = `${ship.id}|${otherId}`;
    const last = this.collisionTimes.get(pairKey) ?? -Infinity;
    if (this.simTimeS - last < cfg.repeat_cooldown_s) return;
    this.collisionTimes.set(pairKey, this.simTimeS);
    const feedback = ship.receiveCollision(damage, cfg.shield_absorb_ratio, contact.compartment);
    this.recordHit(ship, contact.point, feedback);
  }
}
