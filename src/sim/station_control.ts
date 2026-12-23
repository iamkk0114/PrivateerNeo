import type { DataDB } from './data_db.ts';
import {
  addVec3,
  lengthVec3,
  lerpVec3,
  normalizeVec3,
  quatLookDirection,
  rotateQuatToward,
  scaleVec3,
  subVec3,
} from './math.ts';
import type { ShipSim } from './ship_sim.ts';
import type { Vec3 } from './types.ts';
import type { EmitEvent } from './world_types.ts';

/** 飛行中會改變、但屬於玩家本人而不是船的狀態；與 GameSession 共用同一個物件 */
export interface PilotState {
  moneyCr: number;
  tags: string[];
  /** 撞擊太空站的違規次數 */
  ramViolations: number;
}

export const TAG_WANTED = 'wanted';

export type DockOffer = 'normal' | 'combat' | null;

interface DockingState {
  elapsedS: number;
  durationS: number;
  from: Vec3;
  via: Vec3;
  to: Vec3;
}

/**
 * StationControl：太空站的通訊、降落許可與自動對接（GDD 第二章第 6 節）。
 * 只實作「可降落」與「通緝犯被拒絕並警告」兩種反應。
 */
export class StationControl {
  public offer: DockOffer = null;
  public docking: DockingState | null = null;
  public docked = false;
  /** 通緝犯被要求離開的倒數；null 代表沒有在倒數 */
  public refuseLeftS: number | null = null;

  private readonly db: DataDB;
  private readonly pilot: PilotState;
  private readonly emit: EmitEvent;
  private saidCloser = false;
  /** 剛起飛還沒離開通訊範圍時不主動通知，但仍可按鍵回港 */
  private justLaunched = true;

  constructor(db: DataDB, pilot: PilotState, emit: EmitEvent) {
    this.db = db;
    this.pilot = pilot;
    this.emit = emit;
  }

  get position(): Vec3 {
    const { nav_id } = this.db.getStation();
    const nav = this.db.getSystem().nav_points.find((n) => n.id === nav_id);
    if (!nav) throw new Error(`system.json 找不到太空站導航點 "${nav_id}"`);
    return nav.position_m;
  }

  get isWanted(): boolean {
    return this.pilot.tags.includes(TAG_WANTED);
  }

  /** HUD 是否要顯示「按鍵降落」提示 */
  get showOffer(): boolean {
    return this.offer !== null && (!this.justLaunched || this.offer === 'combat');
  }

  distanceTo(pos: Vec3): number {
    return lengthVec3(subVec3(pos, this.position));
  }

  /** 能包住整座太空站的球體半徑 */
  getOuterRadiusM(): number {
    return Math.max(
      ...this.db.getStation().parts.map((p) => lengthVec3(p.center_m) + lengthVec3(p.half_m)),
    );
  }

  isInSafeZone(pos: Vec3): boolean {
    return this.distanceTo(pos) < this.db.getStation().safe_radius_m;
  }

  /** 每步更新降落許可與通訊 */
  update(dt: number, player: ShipSim, inCombat: boolean): void {
    if (this.docking || this.docked) return;
    const cfg = this.db.getStation();
    const dist = this.distanceTo(player.position);

    if (this.isWanted) {
      this.offer = null;
      this.updateRefusal(dt, dist < cfg.hail_radius_m);
      return;
    }
    this.refuseLeftS = null;

    const previous = this.offer;
    if (dist >= cfg.hail_radius_m) {
      this.offer = null;
      this.saidCloser = false;
      this.justLaunched = false;
    } else if (!inCombat) {
      this.offer = 'normal';
    } else {
      this.offer = dist < cfg.combat_dock_radius_m ? 'combat' : null;
      if (!this.offer && !this.saidCloser) {
        this.saidCloser = true;
        this.emit('comm', 'STATION_COMBAT_CLOSER', { distance: cfg.combat_dock_radius_m });
      }
    }
    if (this.offer && this.offer !== previous && !this.justLaunched) {
      this.emit('comm', this.offer === 'combat' ? 'STATION_COMBAT_OFFER' : 'STATION_OFFER');
    }
  }

  private updateRefusal(dt: number, near: boolean): void {
    if (!near) {
      this.refuseLeftS = null;
      return;
    }
    if (this.refuseLeftS === null) {
      this.refuseLeftS = this.db.getStation().refuse_countdown_s;
      this.emit('comm', 'STATION_REFUSED', { seconds: this.refuseLeftS });
      return;
    }
    const before = this.refuseLeftS;
    this.refuseLeftS = Math.max(0, before - dt);
    if (before > 0 && this.refuseLeftS === 0) this.emit('alert', 'STATION_REFUSED_FINAL');
  }

  /** 確認對接。沒有許可時說明原因 */
  requestDock(player: ShipSim): void {
    if (this.docking) return;
    const cfg = this.db.getStation();
    if (this.isWanted) {
      this.emit('comm', 'STATION_DENIED_WANTED', { fine: cfg.wanted_clear_fine_cr });
      return;
    }
    if (!this.offer) {
      this.emit('system', 'STATION_TOO_FAR');
      return;
    }
    const to = addVec3(this.position, cfg.dock_port_m);
    const from = { ...player.position };
    // 機庫口朝 -Z。從背面來時繞到側前方再進港，不穿過站體
    const local = subVec3(from, this.position);
    const behind = local.z > cfg.dock_port_m.z;
    const via = addVec3(to, { x: behind ? (local.x < 0 ? -600 : 600) : 0, y: 0, z: -330 });
    const pathM = lengthVec3(subVec3(via, from)) + lengthVec3(subVec3(to, via));
    this.docking = {
      elapsedS: 0,
      durationS:
        this.offer === 'combat'
          ? cfg.dock_duration_s
          : Math.max(cfg.dock_duration_s, pathM / cfg.dock_max_speed_mps),
      from,
      via,
      to,
    };
    this.offer = null;
    this.emit('comm', 'STATION_DOCKING');
  }

  /** 對接中由太空站接管飛行：沿曲線把船帶進機庫 */
  guide(dt: number, player: ShipSim): void {
    const d = this.docking;
    if (!d) return;
    d.elapsedS += dt;
    const t = Math.min(1, d.elapsedS / d.durationS);
    const next = lerpVec3(lerpVec3(d.from, d.via, t), lerpVec3(d.via, d.to, t), t);
    const vel = scaleVec3(subVec3(next, player.position), 1 / dt);
    player.position = next;
    player.velocity = vel;
    player.speedMps = lengthVec3(vel);
    if (player.speedMps > 1) {
      player.rotation = rotateQuatToward(player.rotation, quatLookDirection(normalizeVec3(vel)), 1.6 * dt);
    }
    if (t >= 1) {
      this.docking = null;
      this.docked = true;
    }
  }

  /** 玩家以超過安全速度撞上太空站：罰款，累積次數達上限即通緝 */
  reportRam(): void {
    const cfg = this.db.getStation();
    this.pilot.moneyCr -= cfg.ram_fine_cr;
    this.pilot.ramViolations++;
    this.emit('comm', 'STATION_RAM_FINE', { fine: cfg.ram_fine_cr });
    if (this.pilot.ramViolations >= cfg.ram_violations_to_wanted && !this.isWanted) {
      this.pilot.tags.push(TAG_WANTED);
      this.emit('alert', 'STATION_NOW_WANTED');
    }
  }

  /** 以通訊繳清罰款，移除通緝；錢不夠先記帳（資金變負），避免只有一座站時卡死 */
  payFine(): void {
    if (!this.isWanted) return;
    const cfg = this.db.getStation();
    this.pilot.moneyCr -= cfg.wanted_clear_fine_cr;
    this.pilot.tags = this.pilot.tags.filter((t) => t !== TAG_WANTED);
    this.pilot.ramViolations = 0;
    this.emit('comm', 'STATION_FINE_PAID', { fine: cfg.wanted_clear_fine_cr });
  }
}
