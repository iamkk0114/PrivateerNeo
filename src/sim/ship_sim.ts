import type { DataDB } from './data_db.ts';
import { applyWeaponHit } from './damage_model.ts';
import {
  DEG_TO_RAD,
  addVec3,
  clamp,
  dotVec3,
  getForward,
  lengthVec3,
  lerp,
  moveToward,
  moveTowardVec3,
  normalizeVec3,
  quatIdentity,
  rotateQuatLocal,
  rotateVec3ByQuat,
  scaleVec3,
  subVec3,
  vec3,
} from './math.ts';
import { PowerSystem } from './power_system.ts';
import type {
  CompartmentId,
  FlightConfig,
  Quat,
  ShipConfig,
  ShipControlInput,
  Vec3,
  WeaponConfig,
} from './types.ts';

export interface FiredProjectileSpec {
  ownerId: string;
  weaponId: string;
  weaponType: 'energy' | 'ballistic';
  position: Vec3;
  velocity: Vec3;
  remainingRangeM: number;
}

export interface HitFeedback {
  compartment: CompartmentId;
  shieldDamage: number;
  armorDamage: number;
  destroyed: boolean;
}

/** 階段 0 預設武器切換清單（按 F 切換雷射／機砲） */
export const STAGE0_WEAPON_LOADOUTS = ['laser_t1', 'autocannon_small'] as const;

/**
 * ShipSim：船艦核心物理、電力、武器與傷害狀態。
 * 玩家船與靶船共用同一套模擬邏輯，完全不依賴 Three.js 或 DOM。
 */
export class ShipSim {
  public readonly id: string;
  public readonly shipId: string;
  public readonly isPlayer: boolean;

  public position: Vec3 = vec3(0, 0, 0);
  public velocity: Vec3 = vec3(0, 0, 0);
  public rotation: Quat = quatIdentity();

  /** 船體半尺寸（公尺），用於 OBB 分區受擊判定與視覺尺寸對齊 */
  public readonly halfExtents: Vec3;

  public throttle = 0;
  public speedMps = 0;
  public flightAssist = true;
  public afterburnerActive = false;
  public bankDeg = 0;

  public readonly power: PowerSystem;

  // 護盾與分區裝甲
  public shield = 0;
  public shieldMax = 0;
  public armor: Record<CompartmentId, number> = {
    front: 0,
    port: 0,
    starboard: 0,
    aft: 0,
    core: 0,
  };
  public armorMax: Record<CompartmentId, number> = {
    front: 0,
    port: 0,
    starboard: 0,
    aft: 0,
    core: 0,
  };
  public alive = true;
  public lastHitCompartment: CompartmentId | null = null;
  public timeSinceLastHitS = 999;

  // 武器狀態（階段 0 預設兩門同型武器，可按 F 切換雷射／機砲）
  public activeWeaponId: string = 'laser_t1';
  public weaponCount = 2;
  public ammoRemaining: Record<string, number> = {};
  private fireCooldownS = 0;

  // 內部飛行參數（快取自 DataDB，熱重載時刷新）
  private flight!: FlightConfig;
  private assistRecoverEnergyEPerMps = 0;
  private abMaxSpeedMult = 1;
  private abAccelMult = 1;
  private abTurnRateMult = 1;
  private abLocked = false;
  private shieldRegenPointsPerS = 10;
  private shieldRegenDelayS = 2.0;

  private yawStrength = 0;
  private pitchStrength = 0;
  private rollStrength = 0;

  private readonly db: DataDB;

  constructor(db: DataDB, id: string, shipId: string, isPlayer: boolean) {
    this.db = db;
    this.id = id;
    this.shipId = shipId;
    this.isPlayer = isPlayer;
    this.halfExtents = shipId === 'pirate_basic' ? vec3(3.0, 1.5, 5.0) : vec3(4.0, 2.0, 7.0);
    this.power = new PowerSystem(db, shipId);

    this.applyData(true);
    this.initWeaponsFromConfig(db.getShip(shipId));
  }

  private initWeaponsFromConfig(ship: ShipConfig): void {
    const front = ship.compartments.find((c) => c.id === 'front');
    if (front && front.weapons.length > 0) {
      this.activeWeaponId = front.weapons[0];
      this.weaponCount = front.weapons.length;
    }
    // 預先裝滿實彈武器彈倉（每門各自一個彈倉）
    for (const weaponId of STAGE0_WEAPON_LOADOUTS) {
      const w = this.db.getWeapon(weaponId);
      if (w.magazine_rounds !== undefined) {
        this.ammoRemaining[weaponId] = w.magazine_rounds * this.weaponCount;
      }
    }
  }

  /** 套用 DataDB 數值。initial=true 時補滿護盾與裝甲，熱重載時保留目前耐久比例 */
  applyData(initial: boolean): void {
    const ship = this.db.getShip(this.shipId);
    const powerCfg = this.db.getPower();
    const ab = this.db.getEquipment('afterburner');
    const shieldGen = this.db.getEquipment('shield_generator_small');

    this.flight = { ...ship.flight };
    this.assistRecoverEnergyEPerMps = powerCfg.assist_recover_energy_e_per_mps;
    this.abMaxSpeedMult = ab.max_speed_mult ?? 1.8;
    this.abAccelMult = ab.accel_mult ?? 2.0;
    this.abTurnRateMult = ab.turn_rate_mult ?? 0.7;
    this.shieldRegenPointsPerS = shieldGen.regen_points_per_s ?? 10;
    this.shieldRegenDelayS = shieldGen.regen_delay_s ?? powerCfg.shield_regen_delay_s ?? 2.0;

    this.power.applyData(initial);

    if (initial) {
      this.shieldMax = ship.shield_max;
      this.shield = ship.shield_max;
      for (const comp of ship.compartments) {
        this.armor[comp.id] = comp.armor;
        this.armorMax[comp.id] = comp.armor;
      }
    } else {
      const shieldRatio = this.shieldMax > 0 ? this.shield / this.shieldMax : 1;
      this.shieldMax = ship.shield_max;
      this.shield = ship.shield_max * shieldRatio;
      for (const comp of ship.compartments) {
        const oldMax = this.armorMax[comp.id] || comp.armor;
        const ratio = oldMax > 0 ? this.armor[comp.id] / oldMax : 1;
        this.armorMax[comp.id] = comp.armor;
        this.armor[comp.id] = comp.armor * ratio;
      }
    }
  }

  setFlightAssist(enabled: boolean): void {
    if (enabled === this.flightAssist) return;
    this.flightAssist = enabled;
    if (enabled) {
      const forward = getForward(this.rotation);
      this.speedMps = Math.max(dotVec3(this.velocity, forward), 0);
      if (this.flight.max_speed_mps > 0) {
        this.throttle = clamp(this.speedMps / this.flight.max_speed_mps, 0, 1);
      }
    } else {
      this.throttle = 0;
    }
  }

  switchWeapon(): void {
    const idx = STAGE0_WEAPON_LOADOUTS.indexOf(
      this.activeWeaponId as (typeof STAGE0_WEAPON_LOADOUTS)[number],
    );
    const nextIdx = (idx + 1) % STAGE0_WEAPON_LOADOUTS.length;
    this.activeWeaponId = STAGE0_WEAPON_LOADOUTS[nextIdx];
  }

  getActiveWeapon(): WeaponConfig {
    return this.db.getWeapon(this.activeWeaponId);
  }

  /** 單步更新（固定 dt），回傳本幀射出的投射物清單 */
  step(dt: number, input: ShipControlInput): FiredProjectileSpec[] {
    if (!this.alive) return [];

    if (input.toggleFlightAssistJustPressed) {
      this.setFlightAssist(!this.flightAssist);
    }
    if (input.switchWeaponJustPressed) {
      this.switchWeapon();
    }

    // 1. 後燃器判斷（比照 player_ship.gd：電容見底就鎖住，放開 Shift 才解鎖）
    if (!input.afterburner) {
      this.abLocked = false;
    }
    this.afterburnerActive = input.afterburner && !this.abLocked;
    if (this.afterburnerActive && this.power.capacitorE <= 0.5) {
      this.abLocked = true;
      this.afterburnerActive = false;
    }

    const maxSpeed = this.flight.max_speed_mps * (this.afterburnerActive ? this.abMaxSpeedMult : 1);
    const accel = this.flight.accel_mps2 * (this.afterburnerActive ? this.abAccelMult : 1);
    const turnRateDps =
      this.flight.turn_rate_dps * (this.afterburnerActive ? this.abTurnRateMult : 1);

    // 2. 油門更新
    this.throttle = clamp(
      this.throttle + input.throttleAxis * this.flight.throttle_change_per_s * dt,
      0,
      1,
    );

    // 3. 轉向加速曲線（短按微調、長按加速至全速）
    const rampStep = dt / Math.max(this.flight.turn_ramp_s, 0.01);
    this.yawStrength = moveToward(this.yawStrength, clamp(input.yawAxis, -1, 1), rampStep);
    this.pitchStrength = moveToward(this.pitchStrength, clamp(input.pitchAxis, -1, 1), rampStep);
    this.rollStrength = moveToward(this.rollStrength, clamp(input.rollAxis, -1, 1), rampStep);

    const turnStep = turnRateDps * DEG_TO_RAD * dt;
    this.rotation = rotateQuatLocal(this.rotation, { x: 0, y: 1, z: 0 }, this.yawStrength * turnStep);
    this.rotation = rotateQuatLocal(
      this.rotation,
      { x: 1, y: 0, z: 0 },
      this.pitchStrength * turnStep,
    );
    this.rotation = rotateQuatLocal(
      this.rotation,
      { x: 0, y: 0, z: 1 },
      this.rollStrength * turnStep,
    );

    // 轉彎側傾視覺角度
    const targetBankDeg = this.yawStrength * this.flight.bank_max_deg;
    this.bankDeg = lerp(
      this.bankDeg,
      targetBankDeg,
      1 - Math.exp(-this.flight.bank_smooth_per_s * dt),
    );

    // 4. 飛行輔助與推進
    const forward = getForward(this.rotation);
    let engineBusy = false;

    if (this.flightAssist) {
      const targetSpeed = this.afterburnerActive ? maxSpeed : this.throttle * maxSpeed;
      this.speedMps = moveToward(this.speedMps, targetSpeed, accel * dt);
      const desiredVel = scaleVec3(forward, this.speedMps);
      const errorMps = lengthVec3(subVec3(desiredVel, this.velocity));
      const recovering = errorMps > this.flight.assist_fine_range_mps;
      const authority = recovering
        ? this.flight.assist_recover_accel_mps2
        : this.flight.assist_accel_mps2;
      let stepMps = authority * dt;

      if (recovering && this.assistRecoverEnergyEPerMps > 0 && errorMps > 1e-4) {
        const costE = Math.min(stepMps, errorMps) * this.assistRecoverEnergyEPerMps;
        if (costE > 0) {
          stepMps *= this.power.consumeAvailable(costE) / costE;
        }
      }

      this.velocity = moveTowardVec3(this.velocity, desiredVel, stepMps);
      engineBusy = Math.abs(targetSpeed - this.speedMps) > 0.5;
    } else {
      engineBusy = this.throttle > 0 || this.afterburnerActive;
      const thrustScale = this.afterburnerActive ? 1.0 : this.throttle;
      const oldSpeed = lengthVec3(this.velocity);
      this.velocity = addVec3(this.velocity, scaleVec3(forward, thrustScale * accel * dt));
      const limit = Math.max(maxSpeed, oldSpeed);
      if (lengthVec3(this.velocity) > limit) {
        this.velocity = scaleVec3(normalizeVec3(this.velocity), limit);
      }
      this.speedMps = Math.max(dotVec3(this.velocity, forward), 0);
    }

    // 5. 更新位置與電力
    this.position = addVec3(this.position, scaleVec3(this.velocity, dt));

    const turningHard =
      Math.max(Math.abs(this.yawStrength), Math.abs(this.pitchStrength), Math.abs(this.rollStrength)) >
      0.5;
    // 後燃器啟動時引擎一律視為全力運轉（GDD 第四章 3-2 節：另加引擎全力 30 E/s）
    this.power.engineFull = engineBusy || turningHard || this.afterburnerActive;
    this.power.afterburnerActive = this.afterburnerActive;
    this.power.step(dt);

    // 6. 護盾回充（受擊延遲 2 秒後每秒回充 10 點）
    this.timeSinceLastHitS += dt;
    if (this.shield < this.shieldMax && this.timeSinceLastHitS >= this.shieldRegenDelayS) {
      this.shield = Math.min(this.shieldMax, this.shield + this.shieldRegenPointsPerS * dt);
    }

    // 7. 武器射擊
    const fired: FiredProjectileSpec[] = [];
    this.fireCooldownS = Math.max(0, this.fireCooldownS - dt);

    if (input.firePrimary && this.fireCooldownS <= 0) {
      const weapon = this.getActiveWeapon();
      const muzzleOffsets: Vec3[] =
        this.weaponCount >= 2
          ? [
              { x: -this.halfExtents.x * 0.65, y: -0.3, z: -this.halfExtents.z - 0.8 },
              { x: this.halfExtents.x * 0.65, y: -0.3, z: -this.halfExtents.z - 0.8 },
            ]
          : [{ x: 0, y: -0.3, z: -this.halfExtents.z - 0.8 }];

      let firedAny = false;
      for (const localOffset of muzzleOffsets) {
        // 實彈檢查彈藥
        if (weapon.magazine_rounds !== undefined) {
          const left = this.ammoRemaining[this.activeWeaponId] ?? 0;
          if (left <= 0) continue;
        }
        // 檢查電力
        if (!this.power.tryConsume(weapon.energy_per_shot_e)) {
          continue;
        }
        if (weapon.magazine_rounds !== undefined) {
          this.ammoRemaining[this.activeWeaponId] =
            (this.ammoRemaining[this.activeWeaponId] ?? 0) - 1;
        }

        const worldOffset = rotateVec3ByQuat(localOffset, this.rotation);
        const spawnPos = addVec3(this.position, worldOffset);
        const projVel = addVec3(this.velocity, scaleVec3(forward, weapon.projectile_speed_mps));

        fired.push({
          ownerId: this.id,
          weaponId: this.activeWeaponId,
          weaponType: weapon.type,
          position: spawnPos,
          velocity: projVel,
          remainingRangeM: weapon.range_m,
        });
        firedAny = true;
      }

      if (firedAny) {
        this.fireCooldownS = 1.0 / Math.max(weapon.shots_per_s, 0.1);
      }
    }

    return fired;
  }

  /** 套用來自某把武器的命中傷害（任一分區裝甲歸零即判定擊毀，對齊 stage0_plan 3-4） */
  receiveHit(weapon: WeaponConfig, compartment: CompartmentId): HitFeedback {
    if (!this.alive) {
      return { compartment, shieldDamage: 0, armorDamage: 0, destroyed: false };
    }

    this.timeSinceLastHitS = 0;
    this.lastHitCompartment = compartment;

    const currentArmor = this.armor[compartment] ?? 0;
    const result = applyWeaponHit(weapon, this.shield, currentArmor);
    this.shield = result.shield;
    this.armor[compartment] = result.armor;

    const destroyed = result.armor <= 0;
    if (destroyed) {
      this.alive = false;
    }

    return {
      compartment,
      shieldDamage: result.shieldDamageDealt,
      armorDamage: result.armorDamageDealt,
      destroyed,
    };
  }
}
