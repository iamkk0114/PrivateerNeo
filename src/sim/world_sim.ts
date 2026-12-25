import { generateAsteroids, segmentHitsSphere, type Asteroid } from './asteroids.ts';
import {
  bounceShip,
  collisionDamage,
  shipCollisionRadius,
  shipVsBox,
  shipVsSphere,
  type ShipContact,
} from './collision.ts';
import { addCargo, pickCargoWorth, removeCargo, totalCargo } from './cargo.ts';
import type { Obstacle } from './autopilot.ts';
import type { DataDB } from './data_db.ts';
import {
  addVec3,
  classifyCompartment,
  getForward,
  inverseRotateVec3ByQuat,
  lengthVec3,
  normalizeVec3,
  quatIdentity,
  quatLookDirection,
  scaleVec3,
  segmentHitShipOBB,
  subVec3,
  vec3,
} from './math.ts';
import { PirateAi, type PirateContext } from './pirate_ai.ts';
import { SeededRng } from './rng.ts';
import type { ShipInstance } from './ship_instance.ts';
import { ShipSim, type FiredProjectileSpec, type HitFeedback } from './ship_sim.ts';
import { StationControl, type PilotState } from './station_control.ts';
import {
  IDLE_INPUT,
  type CompartmentId,
  type NavPointConfig,
  type ShipControlInput,
  type Vec3,
} from './types.ts';
import type { CargoContainer, EmitEvent, WorldEvent } from './world_types.ts';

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
  /** 會撞上、會擋子彈的小行星 */
  public asteroids: Asteroid[] = [];
  /** 純點綴的小石塊：船與子彈直接穿過，AI 也不閃避 */
  public rocks: Asteroid[] = [];
  public containers: CargoContainer[] = [];
  /** 海盜 AI，以船的 id 對應；不在這裡的 targets 是練習靶船 */
  public readonly pirates = new Map<string, PirateAi>();
  /** 最近的通訊與系統訊息，新的在前 */
  public events: WorldEvent[] = [];
  public simTimeS = 0;
  /** 測試場沒有太空站時為 null */
  public readonly station: StationControl | null;
  public targetOrbitEnabled = true;

  private readonly disposeReload: () => void;
  private nextProjectileId = 1;
  private nextTargetId = 1;
  private nextExplosionId = 1;
  private nextHitId = 1;
  private nextEventId = 1;
  private nextContainerId = 1;
  /** 選定的導航點（system.json 的索引） */
  public navIndex = 0;
  /** 打過幾場戰鬥（遊戲日曆每場 +0.5 天） */
  public battleCount = 0;
  /** 與所有敵人保持在脫離距離外的秒數 */
  public disengageS = 0;
  private inCombat = false;
  private encounterCount = 0;
  private encounterInS = 0;
  /** 同一對物體上次計算碰撞傷害的時間，避免連續扣血 */
  private collisionTimes = new Map<string, number>();
  private targetOrbits = new Map<string, TargetOrbitState>();

  /**
   * pilot 有給時代表正式遊玩：放入太空站、漂流貨櫃，玩家從太空站外的出發點起飛。
   * 不給時是空曠的測試場，玩家在原點。
   */
  constructor(db: DataDB, seed = 42, playerInstance?: ShipInstance, pilot?: PilotState) {
    this.db = db;
    this.rng = new SeededRng(seed);
    this.player = new ShipSim(db, 'player', 'hauler_starter', true, playerInstance);

    this.placeRocks();
    this.encounterInS = this.rng.range(...db.getEncounters().first_delay_s);

    this.station = pilot ? new StationControl(db, pilot, this.emit) : null;
    if (this.station) {
      this.placeAtLaunchPoint(this.station);
      this.spawnDriftCargo();
    }

    this.disposeReload = db.onReload(() => {
      this.player.applyData(false);
      for (const target of this.targets) {
        target.applyData(false);
      }
      this.placeRocks();
    });
  }

  private placeRocks(): void {
    const system = this.db.getSystem();
    this.asteroids = generateAsteroids(system.asteroid_fields);
    this.rocks = generateAsteroids(system.rock_fields);
  }

  /** 進站或重來時呼叫：不再接收熱重載通知 */
  dispose(): void {
    this.disposeReload();
  }

  private placeAtLaunchPoint(station: StationControl): void {
    const cfg = this.db.getStation();
    const p = this.player;
    p.position = addVec3(station.position, cfg.launch_point_m);
    p.rotation = quatLookDirection(subVec3(p.position, addVec3(station.position, cfg.dock_port_m)));
    p.speedMps = cfg.launch_speed_mps;
    p.throttle = cfg.launch_speed_mps / p.getMaxSpeedMps();
    p.velocity = scaleVec3(getForward(p.rotation), p.speedMps);
    // 起飛後預設指向最近的非太空站導航點
    const navs = this.db.getSystem().nav_points;
    this.navIndex = Math.max(0, navs.findIndex((n) => n.id !== cfg.nav_id));
  }

  /** 漂流貨櫃區的無主貨櫃，每次起飛重新補充 */
  private spawnDriftCargo(): void {
    const { drift_cargo: cfg, nav_points: navs } = this.db.getSystem();
    const nav = navs.find((n) => n.id === cfg.nav_id);
    if (!nav) return;
    const count = this.rng.int(...cfg.containers);
    for (let i = 0; i < count; i++) {
      const dir = normalizeVec3(
        vec3(this.rng.range(-1, 1), this.rng.range(-0.5, 0.5), this.rng.range(-1, 1)),
      );
      const pos = addVec3(nav.position_m, scaleVec3(dir, this.rng.range(...cfg.radius_m)));
      this.spawnContainer(this.rng.weighted(cfg.table).commodity, pos, vec3(), 0, null);
    }
  }

  /** 按下對接鍵 */
  requestDock(): void {
    this.station?.requestDock(this.player);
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

  emit: EmitEvent = (kind, key, params = {}) => {
    this.events.unshift({ id: this.nextEventId++, timeS: this.simTimeS, kind, key, params });
    if (this.events.length > 12) this.events.pop();
  };

  /** 在玩家周圍的雷達範圍內生成一組海盜。count 不給時依權重表抽 */
  spawnPirates(count?: number): void {
    const cfg = this.db.getEncounters();
    const single = this.encounterCount === 0 && cfg.first_always_single;
    const n = count ?? (single ? 1 : this.rng.weighted(cfg.group_weights).count);
    this.encounterCount++;

    // 多半從前方半球來，玩家比較看得到
    const forward = getForward(this.player.rotation);
    const dir = normalizeVec3(
      addVec3(
        scaleVec3(forward, 0.7),
        vec3(this.rng.range(-1, 1), this.rng.range(-0.4, 0.4), this.rng.range(-1, 1)),
      ),
    );
    let base = addVec3(this.player.position, scaleVec3(dir, this.rng.range(...cfg.spawn_distance_m)));
    if (this.station?.isInSafeZone(base)) {
      // 不在太空站安全區內生成：改到玩家背向太空站的那一側
      const outward = normalizeVec3(subVec3(this.player.position, this.station.position));
      base = addVec3(this.player.position, scaleVec3(outward, cfg.spawn_distance_m[0]));
    }
    for (let i = 0; i < n; i++) {
      const ship = new ShipSim(this.db, `pirate_${this.nextTargetId++}`, 'pirate_basic', false);
      ship.position = addVec3(base, vec3(i * 160, i * 40, 0));
      ship.rotation = quatLookDirection(subVec3(this.player.position, ship.position));
      ship.throttle = 1;
      ship.speedMps = ship.getMaxSpeedMps();
      ship.velocity = scaleVec3(getForward(ship.rotation), ship.speedMps);
      const crates = this.rng.int(...cfg.pirate_cargo_containers);
      for (let c = 0; c < crates; c++) {
        addCargo(this.db, ship.instance, this.rng.weighted(cfg.pirate_cargo_table).commodity, 1);
      }
      ship.refreshLoad();
      this.targets.push(ship);
      this.pirates.set(ship.id, new PirateAi(this.db, ship));
    }
    this.emit('alert', 'SYS_CONTACT', { count: n });
  }

  getSelectedNav(): NavPointConfig {
    const navs = this.db.getSystem().nav_points;
    return navs[this.navIndex % navs.length];
  }

  cycleNav(): void {
    this.navIndex = (this.navIndex + 1) % this.db.getSystem().nav_points.length;
  }

  selectNav(id: string): void {
    const i = this.db.getSystem().nav_points.findIndex((n) => n.id === id);
    if (i >= 0) this.navIndex = i;
  }

  /** 躍遷鍵：閒置時開始充能、充能中取消、就緒時啟動（GDD 第三章 5-4） */
  pressJump(): void {
    const p = this.player;
    if (p.jumpPhase === 'charging') {
      p.cancelJump();
      this.emit('system', 'SYS_JUMP_CANCELLED');
    } else if (p.jumpPhase === 'ready') {
      this.executeEmergencyJump();
    } else if (this.getHostiles().length === 0) {
      this.emit('system', 'SYS_JUMP_NOT_NEEDED');
    } else if (!p.startJumpCharge()) {
      this.emit('alert', 'SYS_JUMP_OVERLOAD');
    } else {
      this.emit('system', 'SYS_JUMP_CHARGING', { energy: Math.round(p.getJumpRequiredE()) });
    }
  }

  /** 跳到最近、且離這裡夠遠的導航點；都不夠遠時選最遠的 */
  private executeEmergencyJump(): void {
    const minDist = this.db.getEncounters().disengage_distance_m;
    const p = this.player;
    const options = this.db
      .getSystem()
      .nav_points.map((nav) => ({ nav, dist: lengthVec3(subVec3(nav.position_m, p.position)) }))
      .sort((a, b) => a.dist - b.dist);
    const { nav } = options.find((o) => o.dist >= minDist) ?? options[options.length - 1];

    p.cancelJump();
    p.position = this.findArrivalPoint(nav);
    p.rotation = quatLookDirection(subVec3(nav.position_m, p.position));
    p.throttle = 0;
    p.speedMps = this.db.getSystem().jump_arrival_speed_mps;
    p.velocity = scaleVec3(getForward(p.rotation), p.speedMps);
    this.projectiles = [];
    this.emit('system', 'SYS_JUMP_DONE', { name: this.db.text(nav.name_key) });
    this.leaveCombat();
  }

  /** 導航點周圍的隨機抵達位置，避開小行星 */
  private findArrivalPoint(nav: NavPointConfig): Vec3 {
    let candidate = nav.position_m;
    for (let i = 0; i < 40; i++) {
      const dir = normalizeVec3(
        vec3(this.rng.range(-1, 1), this.rng.range(-0.3, 0.3), this.rng.range(-1, 1)),
      );
      candidate = addVec3(nav.position_m, scaleVec3(dir, nav.arrival_distance_m));
      const spot = candidate;
      if (!this.asteroids.some((a) => lengthVec3(subVec3(a.position, spot)) < a.radiusM + 80)) break;
    }
    return candidate;
  }

  /** 所有脫離方式共用的收尾：敵人留在原地、不再追來 */
  private leaveCombat(): void {
    for (const id of [...this.pirates.keys()]) this.removeShip(id);
    this.disengageS = 0;
    this.finishCombat();
  }

  private finishCombat(): void {
    if (!this.inCombat) return;
    this.inCombat = false;
    this.battleCount++;
    if (this.player.jumpPhase !== 'idle') this.player.cancelJump();
  }

  /** 速度脫離判定與戰鬥開始／結束（GDD 第二章第 4 節） */
  private updateCombatState(dt: number): void {
    const cfg = this.db.getEncounters();
    const hostiles = this.getHostiles();
    if (hostiles.length === 0) {
      this.disengageS = 0;
      if (this.inCombat) this.emit('system', 'SYS_COMBAT_END');
      this.finishCombat();
      return;
    }
    this.inCombat = true;
    const nearest = Math.min(
      ...hostiles.map((ai) => lengthVec3(subVec3(ai.ship.position, this.player.position))),
    );
    this.disengageS = nearest > cfg.disengage_distance_m ? this.disengageS + dt : 0;
    if (this.disengageS >= cfg.disengage_hold_s) {
      this.emit('system', 'SYS_ESCAPED', { km: cfg.disengage_distance_m / 1000 });
      this.leaveCombat();
    }
  }

  /** 正在勒索玩家的海盜（有多艘時取剩餘時間最短的） */
  getHailingPirate(): PirateAi | null {
    const hailing = [...this.pirates.values()].filter((ai) => ai.isHailing);
    return hailing.sort((a, b) => a.hailLeftS - b.hailLeftS)[0] ?? null;
  }

  /** 威脅玩家的船（算進戰鬥中）；練習靶船不算 */
  getHostiles(): PirateAi[] {
    return [...this.pirates.values()].filter((ai) => ai.ship.alive && ai.hostile);
  }

  /** 答應勒索：自動拋出剛好足額的貨櫃 */
  complyWithHail(): void {
    const ai = this.getHailingPirate();
    if (!ai) return;
    const missing = ai.demandCr - ai.jettisonedCr;
    this.jettison(pickCargoWorth(this.db, this.player.instance, missing));
  }

  refuseHail(): void {
    const ctx = this.pirateContext();
    for (const ai of this.pirates.values()) ai.onHailRefused(ctx);
  }

  /** 拋出一櫃最便宜的貨（減重或應付勒索） */
  jettisonOne(): void {
    const cheapest = Object.keys(totalCargo(this.player.instance)).sort(
      (a, b) => this.db.getCommodity(a).base_price_cr - this.db.getCommodity(b).base_price_cr,
    )[0];
    if (cheapest) this.jettison([cheapest]);
    else this.emit('system', 'SYS_NOTHING_TO_JETTISON');
  }

  private jettison(commodityIds: string[]): void {
    const cfg = this.db.getEncounters();
    const p = this.player;
    const back = scaleVec3(getForward(p.rotation), -1);
    let valueCr = 0;
    for (const [i, id] of commodityIds.entries()) {
      if (removeCargo(p.instance, id, 1) === 0) continue;
      const item = this.db.getCommodity(id);
      valueCr += item.base_price_cr;
      const spread = vec3(this.rng.range(-3, 3), this.rng.range(-3, 3), 0);
      this.spawnContainer(
        id,
        addVec3(p.position, scaleVec3(back, p.halfExtents.z + 4 + i * 5)),
        addVec3(addVec3(p.velocity, scaleVec3(back, cfg.jettison_speed_mps)), spread),
        cfg.jettison_repick_delay_s,
      );
      this.emit('system', 'SYS_JETTISON', { name: this.db.text(item.name_key) });
    }
    p.refreshLoad();
    if (valueCr === 0) return;
    const ctx = this.pirateContext();
    for (const ai of this.pirates.values()) ai.onCargoJettisoned(ctx, valueCr);
  }

  private spawnContainer(
    commodityId: string,
    position: Vec3,
    velocity: Vec3,
    noPlayerPickupS = 0,
    lifetimeS: number | null = this.db.getEncounters().container_lifetime_s,
  ): void {
    this.containers.push({
      id: this.nextContainerId++,
      commodityId,
      position,
      velocity,
      ageS: 0,
      lifetimeS,
      noPlayerPickupS,
    });
  }

  private getPlayerSignature(): number {
    const sig = this.db.getEncounters().signature;
    const p = this.player;
    let mult = sig.normal;
    if (!p.shieldEnabled) mult *= sig.shield_off;
    if (p.afterburnerActive) mult *= sig.afterburner;
    if (p.jumpPhase !== 'idle') mult *= sig.jump_charging;
    return mult;
  }

  private pirateContext(): PirateContext {
    return {
      db: this.db,
      rng: this.rng,
      player: this.player,
      containers: this.containers,
      obstacles: this.obstacles(),
      playerSignature: this.getPlayerSignature(),
      emit: this.emit,
    };
  }

  /** 自動駕駛要避開的東西：小行星，以及用一個大球代表的太空站 */
  obstacles(): Obstacle[] {
    if (!this.station) return this.asteroids;
    return [
      ...this.asteroids,
      { position: this.station.position, radiusM: this.station.getOuterRadiusM() },
    ];
  }

  /** 海盜決策、飛行與開火；躍遷完成或離開後移除 */
  private updatePirates(dt: number): void {
    const ctx = this.pirateContext();
    const leaveDistance = this.db.getEncounters().disengage_distance_m;
    for (const [id, ai] of this.pirates) {
      if (!ai.ship.alive) continue;
      this.addProjectiles(ai.ship.step(dt, ai.step(dt, ctx)));
      if (ai.state === 'flee' && ai.ship.jumpPhase === 'ready') {
        this.emit('system', 'SYS_PIRATE_JUMPED');
        this.removeShip(id);
      } else if (
        !ai.hostile &&
        lengthVec3(subVec3(ai.ship.position, this.player.position)) > leaveDistance
      ) {
        this.removeShip(id);
      }
    }
  }

  private removeShip(id: string): void {
    this.pirates.delete(id);
    this.targets = this.targets.filter((t) => t.id !== id);
  }

  /** 貨櫃漂流、消失，以及被玩家或海盜撿走 */
  private updateContainers(dt: number): void {
    const radius = this.db.getEncounters().container_pickup_radius_m;
    const touches = (ship: ShipSim, c: CargoContainer): boolean =>
      ship.alive && lengthVec3(subVec3(ship.position, c.position)) <= radius;
    this.containers = this.containers.filter((c) => {
      c.ageS += dt;
      c.noPlayerPickupS = Math.max(0, c.noPlayerPickupS - dt);
      c.position = addVec3(c.position, scaleVec3(c.velocity, dt));
      if (c.lifetimeS !== null && c.ageS > c.lifetimeS) return false;

      const item = this.db.getCommodity(c.commodityId);
      for (const ai of this.pirates.values()) {
        if (ai.state !== 'loot' || !touches(ai.ship, c)) continue;
        if (addCargo(this.db, ai.ship.instance, c.commodityId, 1) === 0) continue;
        ai.ship.refreshLoad();
        ai.onLooted(item.base_price_cr);
        return false;
      }
      if (c.noPlayerPickupS > 0 || !touches(this.player, c)) return true;
      const name = this.db.text(item.name_key);
      if (addCargo(this.db, this.player.instance, c.commodityId, 1) === 0) {
        this.emit('system', 'SYS_HOLD_FULL', { name });
        c.noPlayerPickupS = this.db.getEncounters().jettison_repick_delay_s;
        return true;
      }
      this.player.refreshLoad();
      this.emit('system', 'SYS_PICKUP', { name });
      return false;
    });
  }

  /** 遭遇計時：附近沒有海盜時才前進，時間到就生成一組 */
  private updateEncounters(dt: number): void {
    if (this.pirates.size > 0 || !this.player.alive) return;
    if (this.station?.docking || this.station?.isInSafeZone(this.player.position)) return;
    this.encounterInS -= dt;
    if (this.encounterInS > 0) return;
    this.encounterInS = this.rng.range(...this.db.getEncounters().next_delay_s);
    this.spawnPirates();
  }

  /** 船被擊毀：掉出部分貨物、通知同伴 */
  reportDestroyed(ship: ShipSim): void {
    if (!this.pirates.has(ship.id)) return;
    this.emit('system', 'SYS_PIRATE_DESTROYED');
    this.pirates.delete(ship.id);
    const dropRatio = this.db.getEncounters().wreck_drop_ratio;
    for (const [id, n] of Object.entries(totalCargo(ship.instance))) {
      for (let i = 0; i < n; i++) {
        if (this.rng.next() > dropRatio) continue;
        const burst = vec3(this.rng.range(-8, 8), this.rng.range(-8, 8), this.rng.range(-8, 8));
        // 殘骸保留一小部分原船速度，方便玩家追上
        this.spawnContainer(id, { ...ship.position }, addVec3(scaleVec3(ship.velocity, 0.15), burst));
      }
    }
    const ctx = this.pirateContext();
    for (const ai of this.pirates.values()) ai.onAllyDestroyed(ctx);
  }

  private addProjectiles(specs: FiredProjectileSpec[]): void {
    for (const spec of specs) {
      this.projectiles.push({
        ...spec,
        id: this.nextProjectileId++,
        prevPosition: { ...spec.position },
      });
    }
  }

  /** 取得離玩家最近的存活船艦，供 HUD 顯示護盾與分區裝甲 */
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
    const phaseBefore = this.player.jumpPhase;
    const docking = this.station?.docking != null;
    const aimTarget = this.getNearestTarget()?.ship ?? null;
    this.addProjectiles(
      this.player.step(dt, docking ? IDLE_INPUT : playerInput, docking, aimTarget),
    );
    if (this.player.alive) {
      this.station?.guide(dt, this.player);
      this.station?.update(dt, this.player, this.getHostiles().length > 0);
    }
    if (phaseBefore === 'charging' && this.player.jumpPhase === 'ready') {
      this.emit('alert', 'SYS_JUMP_READY', { seconds: this.db.getPower().jump_charge.hold_s });
    } else if (phaseBefore === 'ready' && this.player.jumpPhase === 'idle') {
      this.emit('system', 'SYS_JUMP_LOST');
    }

    // 2. 更新海盜與練習靶船（護盾回充 ＋ 繞圈巡航）
    this.updateEncounters(dt);
    this.updatePirates(dt);
    for (const target of this.targets) {
      if (!target.alive || this.pirates.has(target.id)) continue;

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

    // 3. 碰撞、貨櫃、投射物與爆炸
    this.updateContainers(dt);
    this.resolveCollisions();
    this.updateProjectiles(dt);
    this.targets = this.targets.filter((t) => t.alive);

    for (const exp of this.explosions) {
      exp.ageS += dt;
    }
    this.explosions = this.explosions.filter((e) => e.ageS < e.durationS);
    this.updateCombatState(dt);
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
    const station = this.station;
    if (station) {
      const hitsPart = this.db
        .getStation()
        .parts.some((part) =>
          segmentHitShipOBB(
            proj.prevPosition,
            proj.position,
            addVec3(station.position, part.center_m),
            quatIdentity(),
            part.half_m,
          ),
        );
      if (hitsPart) return true;
    }
    return this.asteroids.some((a) =>
      segmentHitsSphere(proj.prevPosition, proj.position, a.position, a.radiusM),
    );
  }

  private projectileHitsShip(proj: ActiveProjectile): boolean {
    const r = this.db.getWeapon(proj.weaponId).projectile_radius_m;
    for (const ship of this.aliveShips()) {
      if (ship.id === proj.ownerId) continue;
      const hit = segmentHitShipOBB(
        proj.prevPosition,
        proj.position,
        ship.position,
        ship.rotation,
        addVec3(ship.halfExtents, vec3(r, r, r)),
      );
      if (!hit) continue;
      const feedback = ship.receiveHit(this.db.getWeapon(proj.weaponId), hit.compartment);
      this.recordHit(ship, hit.point, feedback);
      if (proj.ownerId === this.player.id) {
        this.pirates.get(ship.id)?.onAttackedByPlayer(this.pirateContext());
      }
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
      this.reportDestroyed(ship);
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
      this.collideWithStation(ship);
      for (let j = i + 1; j < ships.length; j++) {
        this.collideShips(ship, ships[j]);
      }
    }
  }

  /** 太空站不受損；玩家對接中關閉碰撞，平常撞太快會被罰款 */
  private collideWithStation(ship: ShipSim): void {
    const station = this.station;
    if (!station || (ship.isPlayer && station.docking)) return;
    if (station.distanceTo(ship.position) > station.getOuterRadiusM() + 50) return;
    for (const part of this.db.getStation().parts) {
      const contact = shipVsBox(ship, addVec3(station.position, part.center_m), part.half_m);
      if (contact && this.hitStaticBody(ship, contact, 'station') && ship.isPlayer) station.reportRam();
    }
  }

  /** 撞上固定物：對方質量視為無限大，自己承受全部傷害。回傳這次有沒有造成傷害 */
  private hitStaticBody(ship: ShipSim, contact: ShipContact, bodyId: string): boolean {
    const cfg = this.db.getCollision();
    const closing = bounceShip(ship, contact, vec3(), 1, cfg.restitution);
    return this.damageByCollision(ship, contact, closing, 1, bodyId);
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
  ): boolean {
    const cfg = this.db.getCollision();
    const damage = collisionDamage(cfg, closingMps, massRatio);
    if (damage <= 0) return false;
    const pairKey = `${ship.id}|${otherId}`;
    const last = this.collisionTimes.get(pairKey) ?? -Infinity;
    if (this.simTimeS - last < cfg.repeat_cooldown_s) return false;
    this.collisionTimes.set(pairKey, this.simTimeS);
    const feedback = ship.receiveCollision(damage, cfg.shield_absorb_ratio, contact.compartment);
    this.recordHit(ship, contact.point, feedback);
    return true;
  }
}
