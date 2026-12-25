import {
  avoidObstacles,
  leadDirection,
  steerToward,
  throttleToward,
  type Obstacle,
} from './autopilot.ts';
import { pickBehavior, type BehaviorFacts } from './behavior_table.ts';
import { cargoValueCr } from './cargo.ts';
import type { DataDB } from './data_db.ts';
import {
  addVec3,
  clamp,
  DEG_TO_RAD,
  dotVec3,
  getForward,
  getRight,
  lengthVec3,
  normalizeVec3,
  scaleVec3,
  subVec3,
  vec3,
} from './math.ts';
import type { SeededRng } from './rng.ts';
import type { ShipSim } from './ship_sim.ts';
import {
  IDLE_INPUT,
  type BehaviorRule,
  type BehaviorTable,
  type CompartmentId,
  type ShipControlInput,
  type Vec3,
} from './types.ts';
import type { CargoContainer, EmitEvent } from './world_types.ts';

/** 戰術狀態（GDD 第九章 3-1：狀態機寫在程式，切換規則寫在 JSON） */
export type PirateState =
  | 'approach'
  | 'hail'
  | 'attack'
  | 'break_off'
  | 'loot'
  | 'leave'
  | 'give_up'
  | 'flee'
  | 'ignore';

export interface PirateContext {
  db: DataDB;
  rng: SeededRng;
  player: ShipSim;
  containers: CargoContainer[];
  obstacles: Obstacle[];
  /** 玩家目前的訊號倍率（GDD 第四章 4-2），影響多遠會被發現 */
  playerSignature: number;
  emit: EmitEvent;
}

/** PirateAi：一艘海盜船的決策。每步輸出與玩家相同格式的操控輸入，飛行與電力規則完全共用。 */
export class PirateAi {
  public readonly ship: ShipSim;
  public state: PirateState = 'approach';
  /** 勒索金額與剩餘秒數；只在 hail 狀態有意義 */
  public demandCr = 0;
  public hailLeftS = 0;
  /** 喊話後玩家已拋出的貨物價值 */
  public jettisonedCr = 0;

  private readonly table: BehaviorTable;
  private stateTimeS = 0;
  private detected = false;
  private outOfReachS = 0;
  /** 玩家連續背對這艘船多久；夠久才算逃跑，繞圈時短暫背對不算 */
  private playerRunningS = 0;
  private lootedCr = 0;
  private breakOffDir: Vec3 = vec3(0, 0, -1);
  private aimError = { yaw: 0, pitch: 0, leftS: 0 };
  private wantAfterburner = false;

  constructor(db: DataDB, ship: ShipSim) {
    this.ship = ship;
    this.table = db.getBehavior('pirate');
  }

  /** 還在威脅玩家（算進「戰鬥中」）。搶到貨離開、或不想惹玩家的不算。 */
  get hostile(): boolean {
    return this.state !== 'leave' && this.state !== 'ignore';
  }

  get isHailing(): boolean {
    return this.state === 'hail';
  }

  step(dt: number, ctx: PirateContext): ShipControlInput {
    this.stateTimeS += dt;
    const { ship } = this;
    const toPlayer = subVec3(ctx.player.position, ship.position);
    const dist = lengthVec3(toPlayer);
    const facingAway = dotVec3(getForward(ctx.player.rotation), toPlayer) > 0;
    this.playerRunningS = facingAway ? this.playerRunningS + dt : 0;

    if (!ctx.player.alive && this.state !== 'leave') this.setState('leave');
    if (this.isLowHull() && !['flee', 'leave'].includes(this.state)) {
      this.react('on_low_hull', ctx);
    }

    switch (this.state) {
      case 'approach':
        return this.stepApproach(ctx, toPlayer, dist);
      case 'hail':
        return this.stepHail(dt, ctx, dist);
      case 'attack':
        return this.stepAttack(dt, ctx, dist);
      case 'break_off':
        if (
          this.stateTimeS >= this.table.tuning.break_off_time_s ||
          dist >= this.table.tuning.reengage_distance_m
        ) {
          this.setState('attack');
        }
        return this.fly(ctx, this.breakOffDir, this.closeRangeSpeedRatio(), false);
      case 'loot':
        return this.stepLoot(ctx);
      case 'flee':
        ship.power.priorityMode = 'maneuver';
        if (this.stateTimeS >= this.table.tuning.flee_jump_delay_s) ship.startJumpCharge();
        return this.fly(ctx, scaleVec3(toPlayer, -1), 1, this.afterburnerReady());
      case 'leave':
      case 'give_up':
      case 'ignore':
        return this.fly(ctx, scaleVec3(toPlayer, -1), 1, false);
    }
  }

  /** 玩家打中這艘船 */
  onAttackedByPlayer(ctx: PirateContext): void {
    if (['attack', 'break_off', 'flee'].includes(this.state)) return;
    ctx.emit('comm', 'PIRATE_PROVOKED');
    this.react('on_attacked', ctx);
  }

  /** 玩家在勒索期間拋出一批貨物 */
  onCargoJettisoned(ctx: PirateContext, valueCr: number): void {
    if (this.state !== 'hail') return;
    this.jettisonedCr += valueCr;
    this.react('on_cargo_jettisoned', ctx);
  }

  onHailRefused(ctx: PirateContext): void {
    if (this.state !== 'hail') return;
    ctx.emit('comm', 'PIRATE_REFUSED');
    this.react('on_hail_refused', ctx);
  }

  onAllyDestroyed(ctx: PirateContext): void {
    if (this.hostile && this.state !== 'flee') this.react('on_ally_destroyed', ctx);
  }

  /** 撿到一個貨櫃 */
  onLooted(valueCr: number): void {
    this.lootedCr += valueCr;
  }

  private setState(next: PirateState): void {
    if (next === this.state) return;
    this.state = next;
    this.stateTimeS = 0;
    this.outOfReachS = 0;
    this.wantAfterburner = false;
    if (next === 'attack') this.ship.power.priorityMode = 'attack';
    if (next !== 'flee') this.ship.cancelJump();
  }

  private facts(ctx: PirateContext): BehaviorFacts {
    const toughness = (s: ShipSim): number =>
      s.shieldMax + Object.values(s.armor).reduce((n, a) => n + a, 0);
    const ratio = toughness(ctx.player) / Math.max(1, toughness(this.ship));
    return {
      ...this.table.defaults,
      player_has_cargo: cargoValueCr(ctx.db, ctx.player.instance) > 0,
      player_much_stronger: ratio >= this.table.tuning.much_stronger_ratio,
      jettisoned_value: this.jettisonedCr,
      demand: this.demandCr,
    };
  }

  /** 查行為表並切換狀態 */
  private react(event: keyof BehaviorTable & `on_${string}`, ctx: PirateContext): void {
    const picked = pickBehavior(this.table[event], this.facts(ctx));
    if (picked) this.perform(picked.action, picked.rule, ctx);
  }

  private perform(action: string, rule: BehaviorRule, ctx: PirateContext): void {
    switch (action) {
      case 'approach_and_hail': {
        const value = cargoValueCr(ctx.db, ctx.player.instance);
        this.demandCr = Math.ceil(value * (rule.demand_cargo_ratio ?? 0.3));
        this.hailLeftS = this.table.tuning.hail_timeout_s;
        this.setState('hail');
        ctx.emit('comm', 'PIRATE_HAIL', { demand: this.demandCr, seconds: this.hailLeftS });
        break;
      }
      case 'attack':
        if (this.state === 'approach') ctx.emit('comm', 'PIRATE_NO_CARGO');
        this.setState('attack');
        break;
      case 'loot_and_leave':
        ctx.emit('comm', 'PIRATE_ACCEPT');
        this.setState('loot');
        break;
      case 'warn':
        ctx.emit('comm', 'PIRATE_WARN', { missing: Math.max(0, this.demandCr - this.jettisonedCr) });
        break;
      case 'flee':
        ctx.emit('comm', 'PIRATE_FLEE');
        this.setState('flee');
        break;
      case 'ignore':
        ctx.emit('comm', 'PIRATE_IGNORE');
        this.setState('ignore');
        break;
      default:
        throw new Error(`海盜行為表：不認得的動作 "${action}"`);
    }
  }

  /** 護盾歸零且任一分區裝甲低於逃跑閾值，或彈藥打光（GDD 第九章第 3 節） */
  private isLowHull(): boolean {
    if (this.ship.isOutOfAmmo()) return true;
    if (this.ship.shield > 0) return false;
    const { armor, armorMax } = this.ship;
    return (Object.keys(armorMax) as CompartmentId[]).some(
      (id) => armorMax[id] > 0 && armor[id] / armorMax[id] < this.table.defaults.cowardice_threshold,
    );
  }

  private stepApproach(ctx: PirateContext, toPlayer: Vec3, dist: number): ShipControlInput {
    const radarM = ctx.db.getEquipment('radar').detection_range_m ?? 0;
    if (dist <= radarM * ctx.playerSignature) this.detected = true;
    // 還沒發現玩家前，先往目擊方向慢速巡航
    if (!this.detected) return this.fly(ctx, toPlayer, 0.5, false);
    if (dist <= this.table.tuning.hail_range_m) this.react('on_detect_player', ctx);
    const chase = dist > this.table.tuning.afterburner_min_distance_m * 1.5;
    return this.fly(ctx, leadDirection(this.ship, ctx.player, 400), 1, chase && this.afterburnerReady());
  }

  /** 並排跟在玩家旁邊等他交貨 */
  private stepHail(dt: number, ctx: PirateContext, dist: number): ShipControlInput {
    this.hailLeftS -= dt;
    if (this.hailLeftS <= 0) this.onHailRefused(ctx);
    const p = ctx.player;
    const side = scaleVec3(getRight(p.rotation), this.table.tuning.shadow_distance_m);
    const slot = addVec3(addVec3(p.position, side), scaleVec3(getForward(p.rotation), 120));
    const toSlot = subVec3(slot, this.ship.position);
    const gap = lengthVec3(toSlot);
    const playerSpeed = lengthVec3(p.velocity);
    // 越靠近並排位置就越接近玩家的速度與航向
    const wantVel = addVec3(p.velocity, scaleVec3(toSlot, 0.5));
    const maxSpeed = this.ship.getMaxSpeedMps();
    const ratio = Math.min(1, lengthVec3(wantVel) / maxSpeed);
    const dir = gap < 60 && playerSpeed < 10 ? subVec3(p.position, this.ship.position) : wantVel;
    return this.fly(ctx, dir, gap < 60 && playerSpeed < 10 ? 0 : ratio, dist > 2500 && this.afterburnerReady());
  }

  private stepAttack(dt: number, ctx: PirateContext, dist: number): ShipControlInput {
    const t = this.table.tuning;
    const weapon = this.ship.getActiveWeapon();

    // 一直追不進射程就放棄（執著度由 aggression 決定）
    this.outOfReachS = dist > t.give_up_distance_m ? this.outOfReachS + dt : 0;
    if (this.outOfReachS > t.give_up_s * (0.4 + this.table.defaults.aggression)) {
      ctx.emit('comm', 'PIRATE_GIVE_UP');
      this.setState('give_up');
    }

    // 太近就拉開，避免互撞，也製造玩家的反擊空檔
    if (dist < t.break_off_distance_m) {
      const away = normalizeVec3(
        vec3(ctx.rng.range(-1, 1), ctx.rng.range(-0.7, 0.7), ctx.rng.range(-1, 1)),
      );
      this.breakOffDir = normalizeVec3(addVec3(getForward(this.ship.rotation), away));
      this.setState('break_off');
      return this.fly(ctx, this.breakOffDir, this.closeRangeSpeedRatio(), false);
    }

    const aim = this.applyAimError(
      dt,
      ctx.rng,
      leadDirection(this.ship, ctx.player, weapon?.projectile_speed_mps ?? 1000),
    );
    // 進入交戰距離後控制接近速度，留出持續開火的時間，而不是一衝而過
    const toPlayer = normalizeVec3(subVec3(ctx.player.position, this.ship.position));
    const playerAway = dotVec3(ctx.player.velocity, toPlayer);
    const speedRatio =
      dist > t.close_range_m
        ? 1
        : clamp(
            (playerAway + t.attack_closing_mps) / this.ship.getMaxSpeedMps(),
            0.1,
            this.closeRangeSpeedRatio(),
          );
    const input = this.fly(
      ctx,
      aim,
      speedRatio,
      dist > t.afterburner_min_distance_m && this.afterburnerReady(),
    );
    const { errorRad } = steerToward(this.ship, aim);
    input.firePrimary = dist < t.fire_range_m && errorRad < t.fire_cone_deg * DEG_TO_RAD;
    return input;
  }

  /** 近距離的油門上限：纏鬥時放慢讓玩家咬得住，玩家逃跑時才全速追 */
  private closeRangeSpeedRatio(): number {
    const t = this.table.tuning;
    if (this.playerRunningS >= t.pursuit_after_s) return 1;
    return Math.min(1, t.dogfight_speed_mps / this.ship.getMaxSpeedMps());
  }

  private stepLoot(ctx: PirateContext): ShipControlInput {
    const t = this.table.tuning;
    const nearest = ctx.containers
      .map((c) => ({ c, dist: lengthVec3(subVec3(c.position, this.ship.position)) }))
      .filter((x) => x.dist < 6000)
      .sort((a, b) => a.dist - b.dist)[0];
    if (!nearest || this.lootedCr >= this.demandCr || this.stateTimeS > t.loot_time_limit_s) {
      this.setState('leave');
      return { ...IDLE_INPUT };
    }
    // 朝貨櫃飛並抵銷側向速度，接近時減速以免衝過頭
    const { c, dist } = nearest;
    const toContainer = subVec3(c.position, this.ship.position);
    const wantVel = addVec3(c.velocity, scaleVec3(normalizeVec3(toContainer), Math.min(200, dist * 0.6 + 15)));
    return this.fly(ctx, wantVel, Math.min(1, lengthVec3(wantVel) / this.ship.getMaxSpeedMps()), false);
  }

  /** 瞄準誤差每隔一小段時間換一次，讓彈著點自然散開 */
  private applyAimError(dt: number, rng: SeededRng, dir: Vec3): Vec3 {
    const t = this.table.tuning;
    this.aimError.leftS -= dt;
    if (this.aimError.leftS <= 0) {
      const max = Math.tan(t.aim_error_deg * DEG_TO_RAD);
      this.aimError = { yaw: rng.range(-max, max), pitch: rng.range(-max, max), leftS: t.aim_error_hold_s };
    }
    const right = normalizeVec3({ x: -dir.z, y: 0, z: dir.x });
    const up = {
      x: right.y * dir.z - right.z * dir.y,
      y: right.z * dir.x - right.x * dir.z,
      z: right.x * dir.y - right.y * dir.x,
    };
    return normalizeVec3(
      addVec3(dir, addVec3(scaleVec3(right, this.aimError.yaw), scaleVec3(up, this.aimError.pitch))),
    );
  }

  /** 後燃器用遲滯開關：電充到夠才開，燒到低點就關，避免一閃一閃 */
  private afterburnerReady(): boolean {
    const ratio = this.ship.power.getRatio();
    const t = this.table.tuning;
    if (ratio >= t.afterburner_start_ratio) this.wantAfterburner = true;
    else if (ratio <= t.afterburner_stop_ratio) this.wantAfterburner = false;
    return this.wantAfterburner;
  }

  private fly(
    ctx: PirateContext,
    direction: Vec3,
    throttleRatio: number,
    afterburner: boolean,
  ): ShipControlInput {
    const safeDir = avoidObstacles(this.ship, direction, ctx.obstacles);
    const { yawAxis, pitchAxis, errorRad } = steerToward(this.ship, safeDir);
    return {
      ...IDLE_INPUT,
      yawAxis,
      pitchAxis,
      throttleAxis: throttleToward(this.ship, throttleRatio),
      // 方向還沒對準就開後燃器只會衝錯方向
      afterburner: afterburner && errorRad < 0.35,
    };
  }
}
