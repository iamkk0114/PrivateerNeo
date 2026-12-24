import { leadPoint } from './autopilot.ts';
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
import {
  createShipInstance,
  getLoadClass,
  getTotalMassU,
  hasEquipment,
  listEquipment,
  type ShipInstance,
  type WeaponSlot,
} from './ship_instance.ts';
import type {
  CompartmentId,
  FlightConfig,
  LoadClassConfig,
  Quat,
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

/** 一門裝在掛點上的武器：充能與冷卻各自獨立，enabled 由火力群組決定 */
export interface WeaponMount {
  slot: WeaponSlot;
  weaponId: string;
  config: WeaponConfig;
  muzzleLocal: Vec3;
  cooldownS: number;
  /** 已充入的擊發能量；充到 energy_per_shot_e 才能射擊，缺電時自然變慢 */
  chargeE: number;
}

export type JumpPhase = 'idle' | 'charging' | 'ready';

const FIRE_GROUP_ALL = 'all';
const CHARGE_EPSILON_E = 1e-6;

/**
 * ShipSim：船艦核心物理、電力、武器與傷害狀態。
 * 玩家船、海盜與靶船共用同一套模擬邏輯，完全不依賴 Three.js 或 DOM。
 */
export class ShipSim {
  public readonly id: string;
  public readonly shipId: string;
  public readonly isPlayer: boolean;

  public position: Vec3 = vec3(0, 0, 0);
  public velocity: Vec3 = vec3(0, 0, 0);
  public rotation: Quat = quatIdentity();

  /** 船體半尺寸（公尺），用於 OBB 分區受擊判定與視覺尺寸對齊 */
  public halfExtents: Vec3 = vec3(0, 0, 0);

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

  /** 裝備與彈藥（可序列化）；裝甲在飛行中以 armor 為準，進站時寫回 */
  public readonly instance: ShipInstance;
  public mounts: WeaponMount[] = [];
  /** 'all' 或某個 weaponId */
  public fireGroup: string = FIRE_GROUP_ALL;

  // 子系統開關
  public shieldEnabled = true;
  public jumpPhase: JumpPhase = 'idle';
  public jumpChargeE = 0;
  public jumpReadyLeftS = 0;

  public loadClass!: LoadClassConfig;
  public totalMassU = 0;
  public hasAfterburner = false;

  // 內部飛行參數（快取自 DataDB，熱重載時刷新）
  private flight!: FlightConfig;
  private assistRecoverEnergyEPerMps = 0;
  private abMaxSpeedMult = 1;
  private abAccelMult = 1;
  private abTurnRateMult = 1;
  private abLocked = false;
  private aimAssistRad = 0;
  private shieldRegenPointsPerS = 0;
  private shieldRegenDelayS = 2.0;

  private yawStrength = 0;
  private pitchStrength = 0;
  private rollStrength = 0;

  private readonly db: DataDB;

  constructor(
    db: DataDB,
    id: string,
    shipId: string,
    isPlayer: boolean,
    instance: ShipInstance = createShipInstance(db, shipId),
  ) {
    this.db = db;
    this.id = id;
    this.shipId = shipId;
    this.isPlayer = isPlayer;
    this.instance = instance;
    this.power = new PowerSystem(db);
    this.applyData(true);
  }

  /** 套用 DataDB 數值。initial=true 時補滿護盾與電容，熱重載時保留目前比例 */
  applyData(initial: boolean): void {
    const ship = this.db.getShip(this.shipId);
    const powerCfg = this.db.getPower();
    const ab = this.db.getEquipment('afterburner');
    const equipment = listEquipment(this.instance).map((id) => this.db.getEquipment(id));

    this.flight = { ...ship.flight };
    this.halfExtents = { ...ship.hit_half_extents_m };
    this.assistRecoverEnergyEPerMps = powerCfg.assist_recover_energy_e_per_mps;
    this.hasAfterburner = hasEquipment(this.instance, 'afterburner');
    this.abMaxSpeedMult = ab.max_speed_mult ?? 1;
    this.abAccelMult = ab.accel_mult ?? 1;
    this.abTurnRateMult = ab.turn_rate_mult ?? 1;
    this.aimAssistRad = Math.max(0, ...equipment.map((e) => e.aim_assist_deg ?? 0)) * DEG_TO_RAD;
    this.shieldRegenPointsPerS = equipment.reduce((n, e) => n + (e.regen_points_per_s ?? 0), 0);
    this.shieldRegenDelayS =
      equipment.find((e) => e.regen_delay_s !== undefined)?.regen_delay_s ??
      powerCfg.shield_regen_delay_s;

    const reactorE = equipment.reduce((n, e) => n + (e.output_e_per_s ?? 0), 0);
    this.power.configure(ship.capacitor_e, reactorE, initial);

    const shieldRatio = !initial && this.shieldMax > 0 ? this.shield / this.shieldMax : 1;
    this.shieldMax = ship.shield_max;
    this.shield = ship.shield_max * shieldRatio;
    for (const comp of ship.compartments) {
      const oldMax = this.armorMax[comp.id];
      const ratio = initial
        ? (this.instance.compartments[comp.id]?.armor ?? comp.armor) / comp.armor
        : this.armor[comp.id] / (oldMax || comp.armor);
      this.armorMax[comp.id] = comp.armor;
      this.armor[comp.id] = comp.armor * ratio;
    }

    this.rebuildMounts();
    this.refreshLoad();
  }

  /** 依 instance 的掛點重建武器；砲口位置取自船體資料，和模型上的砲管一致 */
  private rebuildMounts(): void {
    const slots = Object.values(this.instance.compartments).flatMap((c) => c.slots);
    const muzzles = this.db.getShip(this.shipId).muzzles_m;
    this.mounts = [];
    slots.forEach((slot, i) => {
      if (!slot.weaponId) return;
      const config = this.db.getWeapon(slot.weaponId);
      this.mounts.push({
        slot,
        weaponId: slot.weaponId,
        config,
        muzzleLocal: { ...muzzles[i % muzzles.length] },
        cooldownS: 0,
        chargeE: config.energy_per_shot_e,
      });
    });
    if (!this.getFireGroups().includes(this.fireGroup)) this.fireGroup = FIRE_GROUP_ALL;
  }

  /** 重量改變（彈藥、貨物）後重算負載等級 */
  refreshLoad(): void {
    this.loadClass = getLoadClass(this.db, this.instance);
    this.totalMassU = getTotalMassU(this.db, this.instance);
  }

  /** 把飛行中的裝甲寫回可序列化的 instance（進站時呼叫） */
  syncInstanceArmor(): void {
    for (const [id, comp] of Object.entries(this.instance.compartments)) {
      comp.armor = this.armor[id as CompartmentId];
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

  /** 可循環的火力群組：只裝一種武器時就只有「全部」 */
  getFireGroups(): string[] {
    const ids = [...new Set(this.mounts.map((m) => m.weaponId))];
    return ids.length > 1 ? [FIRE_GROUP_ALL, ...ids] : [FIRE_GROUP_ALL];
  }

  switchWeapon(): void {
    const groups = this.getFireGroups();
    this.fireGroup = groups[(groups.indexOf(this.fireGroup) + 1) % groups.length];
  }

  isMountActive(mount: WeaponMount): boolean {
    return this.fireGroup === FIRE_GROUP_ALL || mount.weaponId === this.fireGroup;
  }

  getActiveMounts(): WeaponMount[] {
    return this.mounts.filter((m) => this.isMountActive(m));
  }

  /** 目前火力群組的代表武器（前置預判點與 HUD 用）；沒裝武器時回傳 null */
  getActiveWeapon(): WeaponConfig | null {
    const active = this.getActiveMounts();
    return (active.find((m) => this.mountHasAmmo(m)) ?? active[0])?.config ?? null;
  }

  mountHasAmmo(mount: WeaponMount): boolean {
    return mount.config.magazine_rounds === undefined || mount.slot.ammo > 0;
  }

  /** 是否所有武器都打不出東西（沒武器，或只有實彈且彈藥用盡） */
  isOutOfAmmo(): boolean {
    return !this.mounts.some((m) => this.mountHasAmmo(m));
  }

  getMaxSpeedMps(): number {
    return this.flight.max_speed_mps;
  }

  /** 滿舵時放開按鍵，船頭還會再轉過多少（弧度），自動駕駛用來決定何時回舵 */
  getTurnStopAngleRad(): number {
    const fullTurnRad = this.flight.turn_rate_dps * DEG_TO_RAD * Math.max(this.flight.turn_ramp_s, 0.05);
    return fullTurnRad / (this.flight.turn_response_exponent + 1);
  }

  getTurnExponent(): number {
    return this.flight.turn_response_exponent;
  }

  /**
   * 火控自動校正：預判點在船頭容許角度內、而且子彈打得到時，回傳從這門武器砲口射向預判點的方向；
   * 不符合就回傳 null，照船頭方向直射。
   */
  private getAssistedAim(mount: WeaponMount, target: ShipSim): Vec3 | null {
    if (this.aimAssistRad <= 0 || !target.alive) return null;
    const { projectile_speed_mps: speed, range_m: rangeM } = mount.config;
    const { offset, timeS } = leadPoint(this, target, speed);
    const cos = dotVec3(normalizeVec3(offset), getForward(this.rotation));
    if (cos < Math.cos(this.aimAssistRad)) return null;
    const dir = normalizeVec3(subVec3(offset, rotateVec3ByQuat(mount.muzzleLocal, this.rotation)));
    const pathM = lengthVec3(addVec3(this.velocity, scaleVec3(dir, speed))) * timeS;
    return pathM <= rangeM ? dir : null;
  }

  /** 目前火力群組是否有武器能校正到這個目標（HUD 的預判點變色） */
  isAimAssisted(target: ShipSim): boolean {
    return this.getActiveMounts().some((m) => this.mountHasAmmo(m) && this.getAssistedAim(m, target));
  }

  toggleShield(): void {
    this.shieldEnabled = !this.shieldEnabled;
  }

  /** 戰鬥中躍遷所需能量（GDD 第三章 5-4：基本值 × 負載等級修正） */
  getJumpRequiredE(): number {
    return this.db.getPower().jump_charge.energy_e * this.loadClass.jump_energy_mult;
  }

  /** 開始躍遷充能；超載時無法躍遷，回傳 false */
  startJumpCharge(): boolean {
    if (!this.loadClass.can_jump) return false;
    if (this.jumpPhase === 'idle') {
      this.jumpPhase = 'charging';
      this.jumpChargeE = 0;
    }
    return true;
  }

  /** 關閉躍遷充能，已充入的能量散失 */
  cancelJump(): void {
    this.jumpPhase = 'idle';
    this.jumpChargeE = 0;
    this.jumpReadyLeftS = 0;
  }

  private updateJump(dt: number, grantedE: number): void {
    if (this.jumpPhase === 'charging') {
      this.jumpChargeE += grantedE;
      if (this.jumpChargeE >= this.getJumpRequiredE() - 1e-6) {
        this.jumpPhase = 'ready';
        this.jumpReadyLeftS = this.db.getPower().jump_charge.hold_s;
      }
    } else if (this.jumpPhase === 'ready') {
      this.jumpReadyLeftS -= dt;
      if (this.jumpReadyLeftS <= 0) this.cancelJump();
    }
  }

  /**
   * 單步更新（固定 dt），回傳本幀射出的投射物清單。guided 時只跑電力與護盾，飛行由太空站接管。
   * aimTarget 是火控電腦鎖定的船，沒有火控或沒給目標時照船頭方向直射。
   */
  step(
    dt: number,
    input: ShipControlInput,
    guided = false,
    aimTarget: ShipSim | null = null,
  ): FiredProjectileSpec[] {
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
    this.afterburnerActive = this.hasAfterburner && input.afterburner && !this.abLocked;
    if (this.afterburnerActive && this.power.capacitorE <= 0.5) {
      this.abLocked = true;
      this.afterburnerActive = false;
    }

    const maxSpeed = this.flight.max_speed_mps * (this.afterburnerActive ? this.abMaxSpeedMult : 1);
    // 2. 油門更新
    this.throttle = clamp(
      this.throttle + input.throttleAxis * this.flight.throttle_change_per_s * dt,
      0,
      1,
    );

    // 2-1. 能量分配：先算各系統需求，再依優先模式取得供電比（GDD 第三章第 5 節）
    const powerCfg = this.db.getPower();
    const supply = this.allocatePower(dt, input, maxSpeed);
    // 缺電時加速度與轉向依供電比下降，最低保留保底比例
    const enginePerf =
      powerCfg.engine_min_performance_ratio +
      (1 - powerCfg.engine_min_performance_ratio) * supply.engine;
    if (guided) {
      this.throttle = 0;
      return [];
    }
    const maneuver = this.loadClass.maneuver_mult * enginePerf;
    const accel =
      this.flight.accel_mps2 * maneuver * (this.afterburnerActive ? this.abAccelMult : 1);
    const turnRateDps =
      this.flight.turn_rate_dps * maneuver * (this.afterburnerActive ? this.abTurnRateMult : 1);

    // 3. 轉向加速曲線（短按微調、長按加速至全速）
    const rampStep = dt / Math.max(this.flight.turn_ramp_s, 0.01);
    this.yawStrength = moveToward(this.yawStrength, clamp(input.yawAxis, -1, 1), rampStep);
    this.pitchStrength = moveToward(this.pitchStrength, clamp(input.pitchAxis, -1, 1), rampStep);
    this.rollStrength = moveToward(this.rollStrength, clamp(input.rollAxis, -1, 1), rampStep);

    const turnStep = turnRateDps * DEG_TO_RAD * dt;
    const respond = (s: number): number =>
      Math.sign(s) * Math.abs(s) ** this.flight.turn_response_exponent;
    this.rotation = rotateQuatLocal(
      this.rotation,
      { x: 0, y: 1, z: 0 },
      respond(this.yawStrength) * turnStep,
    );
    this.rotation = rotateQuatLocal(
      this.rotation,
      { x: 1, y: 0, z: 0 },
      respond(this.pitchStrength) * turnStep,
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

      if (recovering) stepMps *= supply.engine;

      this.velocity = moveTowardVec3(this.velocity, desiredVel, stepMps);
    } else {
      const thrustScale = this.afterburnerActive ? 1.0 : this.throttle;
      const oldSpeed = lengthVec3(this.velocity);
      this.velocity = addVec3(this.velocity, scaleVec3(forward, thrustScale * accel * dt));
      const limit = Math.max(maxSpeed, oldSpeed);
      if (lengthVec3(this.velocity) > limit) {
        this.velocity = scaleVec3(normalizeVec3(this.velocity), limit);
      }
      this.speedMps = Math.max(dotVec3(this.velocity, forward), 0);
    }

    // 5. 更新位置
    this.position = addVec3(this.position, scaleVec3(this.velocity, dt));

    // 6. 武器射擊
    return this.fireWeapons(dt, input.firePrimary, forward, aimTarget);
  }

  /** 收集各系統需求、向 PowerSystem 取電，並立即套用護盾回充、武器充能與躍遷充能 */
  private allocatePower(
    dt: number,
    input: ShipControlInput,
    maxSpeed: number,
  ): Record<'weapons' | 'shield' | 'engine' | 'jump', number> {
    const cfg = this.db.getPower();

    // 引擎：加減速、急轉或後燃器時全力運轉，否則為巡航
    let engineBusy: boolean;
    let assistRecoverE = 0;
    if (this.flightAssist) {
      const targetSpeed = this.afterburnerActive ? maxSpeed : this.throttle * maxSpeed;
      engineBusy = Math.abs(targetSpeed - this.speedMps) > 0.5;
      const desiredVel = scaleVec3(getForward(this.rotation), this.speedMps);
      const errorMps = lengthVec3(subVec3(desiredVel, this.velocity));
      if (errorMps > this.flight.assist_fine_range_mps) {
        assistRecoverE =
          Math.min(this.flight.assist_recover_accel_mps2 * dt, errorMps) *
          this.assistRecoverEnergyEPerMps;
      }
    } else {
      engineBusy = this.throttle > 0;
    }
    const turningHard =
      Math.max(Math.abs(input.yawAxis), Math.abs(input.pitchAxis), Math.abs(input.rollAxis)) > 0.5;
    const engineEPerS =
      engineBusy || turningHard || this.afterburnerActive
        ? cfg.engine_full_e_per_s
        : cfg.engine_cruise_e_per_s;
    const afterburnerE = this.afterburnerActive
      ? (this.db.getEquipment('afterburner').energy_e_per_s ?? 0) * dt
      : 0;

    // 武器：把上一發用掉的擊發能量充回來，全額供電時剛好趕上射速
    let weaponsE = 0;
    let ballisticE = 0;
    const chargeWants = this.mounts.map((m) => {
      const want = Math.min(
        m.config.energy_per_shot_e - m.chargeE,
        m.config.energy_per_shot_e * m.config.shots_per_s * dt,
      );
      if (m.config.type === 'ballistic') ballisticE += want;
      else weaponsE += want;
      return want;
    });

    // 護盾：受擊延遲過後才回充；關閉護盾產生器時不回充，但已有的護盾仍在
    this.timeSinceLastHitS += dt;
    const regenPoints =
      this.shieldEnabled && this.timeSinceLastHitS >= this.shieldRegenDelayS
        ? Math.min(this.shieldMax - this.shield, this.shieldRegenPointsPerS * dt)
        : 0;

    const jumpE =
      this.jumpPhase === 'charging'
        ? Math.min(
            this.getJumpRequiredE() - this.jumpChargeE,
            cfg.jump_charge.max_rate_e_per_s * dt,
          )
        : 0;

    const supply = this.power.allocate(dt, {
      engineBaseE: engineEPerS * dt,
      engineExtraE: afterburnerE + assistRecoverE,
      ballisticE,
      weaponsE,
      shieldE: regenPoints * cfg.shield_regen_e_per_point,
      jumpE,
    });

    this.mounts.forEach((m, i) => {
      m.chargeE += chargeWants[i] * (m.config.type === 'ballistic' ? 1 : supply.weapons);
    });
    this.shield += regenPoints * supply.shield;
    this.updateJump(dt, jumpE * supply.jump);

    // 後燃器吃不到全額電力就自動關閉，放開按鍵才能再啟動
    if (this.afterburnerActive && supply.engine < 0.999) this.abLocked = true;
    return supply;
  }

  /** 練習靶船不跑飛行與電力，只做護盾回充 */
  regenShieldUnpowered(dt: number): void {
    this.timeSinceLastHitS += dt;
    if (this.timeSinceLastHitS >= this.shieldRegenDelayS) {
      this.shield = Math.min(this.shieldMax, this.shield + this.shieldRegenPointsPerS * dt);
    }
  }

  private fireWeapons(
    dt: number,
    trigger: boolean,
    forward: Vec3,
    aimTarget: ShipSim | null,
  ): FiredProjectileSpec[] {
    const fired: FiredProjectileSpec[] = [];
    for (const m of this.mounts) {
      m.cooldownS = Math.max(0, m.cooldownS - dt);
      if (!trigger || !this.isMountActive(m) || m.cooldownS > 0) continue;
      if (!this.mountHasAmmo(m)) continue;
      if (m.chargeE < m.config.energy_per_shot_e - CHARGE_EPSILON_E) continue;

      m.chargeE = 0;
      m.cooldownS = 1 / Math.max(m.config.shots_per_s, 0.1);
      if (m.config.magazine_rounds !== undefined) {
        m.slot.ammo -= 1;
        this.refreshLoad();
      }
      const aim = (aimTarget && this.getAssistedAim(m, aimTarget)) ?? forward;
      fired.push({
        ownerId: this.id,
        weaponId: m.weaponId,
        weaponType: m.config.type,
        position: addVec3(this.position, rotateVec3ByQuat(m.muzzleLocal, this.rotation)),
        velocity: addVec3(this.velocity, scaleVec3(aim, m.config.projectile_speed_mps)),
        remainingRangeM: m.config.range_m,
      });
    }
    return fired;
  }

  /** 外力（碰撞）造成的速度改變；同步飛行輔助的前進速度，避免下一步又被拉回原速 */
  applyVelocityChange(delta: Vec3): void {
    this.velocity = addVec3(this.velocity, delta);
    this.speedMps = Math.max(dotVec3(this.velocity, getForward(this.rotation)), 0);
  }

  /** 碰撞傷害：護盾吸收 shieldRatio，其餘（含護盾不夠吸收的部分）打在接觸分區裝甲 */
  receiveCollision(damage: number, shieldRatio: number, compartment: CompartmentId): HitFeedback {
    if (!this.alive) return { compartment, shieldDamage: 0, armorDamage: 0, destroyed: false };
    this.timeSinceLastHitS = 0;
    this.lastHitCompartment = compartment;
    const shieldDamage = Math.min(damage * shieldRatio, this.shield);
    const armorDamage = Math.min(damage - shieldDamage, this.armor[compartment]);
    this.shield -= shieldDamage;
    this.armor[compartment] -= armorDamage;
    if (this.armor[compartment] <= 0) this.alive = false;
    return { compartment, shieldDamage, armorDamage, destroyed: !this.alive };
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
