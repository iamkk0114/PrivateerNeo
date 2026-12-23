import { inverseRotateVec3ByQuat, subVec3 } from '../sim/math.ts';
import type { WorldSim } from '../sim/world_sim.ts';

/**
 * 斜角圓盤 3D 立體雷達（2D Canvas 繪製，靈感融合 Privateer 與 Elite Dangerous）。
 * - 玩家永遠在圓盤正中央、船頭朝上（-Z）。
 * - 每個目標先畫出投影在雷達平面上的底點，再用一條垂直高度線連到實際高度點：
 *   往上長＝目標在船上方，往下長＝目標在船下方，一眼看懂 3D 空間方位。
 */
export class RadarCanvas {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法取得雷達 2D Canvas Context');
    this.ctx = ctx;
  }

  render(world: WorldSim): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.54;
    const rx = w * 0.44;
    const ry = h * 0.31; // 壓扁成斜角透視橢圓
    const radarRangeM = world.db.getEquipment('radar').detection_range_m ?? 6000;

    ctx.clearRect(0, 0, w, h);

    // 1. 雷達底盤微光
    const bgGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
    bgGrad.addColorStop(0, 'rgba(32, 180, 235, 0.22)');
    bgGrad.addColorStop(0.7, 'rgba(12, 64, 108, 0.14)');
    bgGrad.addColorStop(1, 'rgba(4, 16, 28, 0.02)');
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. 同心距離環（外圈 / 中圈 / 內圈）
    ctx.strokeStyle = 'rgba(56, 224, 255, 0.34)';
    ctx.lineWidth = 1;
    for (const scale of [1, 0.66, 0.33]) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * scale, ry * scale, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 3. 十字刻度與前方視野扇形
    ctx.strokeStyle = 'rgba(56, 224, 255, 0.18)';
    ctx.beginPath();
    ctx.moveTo(cx - rx, cy);
    ctx.lineTo(cx + rx, cy);
    ctx.moveTo(cx, cy - ry);
    ctx.lineTo(cx, cy + ry);
    ctx.stroke();

    // 前方 60° 視野扇形（朝上）
    ctx.fillStyle = 'rgba(72, 232, 255, 0.09)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx - rx * 0.46, cy - ry * 0.88);
    ctx.lineTo(cx + rx * 0.46, cy - ry * 0.88);
    ctx.closePath();
    ctx.fill();

    // 4. 玩家中心點
    ctx.fillStyle = '#58f3ff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 4);
    ctx.lineTo(cx - 4, cy + 3);
    ctx.lineTo(cx + 4, cy + 3);
    ctx.closePath();
    ctx.fill();

    // 5. 漂流貨櫃（黃色小點）與雷達範圍內的船
    const p = world.player;
    ctx.fillStyle = '#ffd36a';
    for (const c of world.containers) {
      const local = inverseRotateVec3ByQuat(subVec3(c.position, p.position), p.rotation);
      if (Math.hypot(local.x, local.y, local.z) > radarRangeM) continue;
      ctx.fillRect(cx + (local.x / radarRangeM) * rx - 1, cy + (local.z / radarRangeM) * ry - 1, 2, 2);
    }

    const nearest = world.getNearestTarget();
    const nearestId = nearest?.ship.id ?? '';

    for (const target of world.targets) {
      if (!target.alive) continue;
      const worldRel = subVec3(target.position, p.position);
      const dist = Math.hypot(worldRel.x, worldRel.y, worldRel.z);
      if (dist > radarRangeM) continue;

      // 轉到玩家船局部座標：+X 右、+Y 上、-Z 前（畫面往上）
      const local = inverseRotateVec3ByQuat(worldRel, p.rotation);
      const nx = Math.max(-1, Math.min(1, local.x / radarRangeM));
      const nz = Math.max(-1, Math.min(1, local.z / radarRangeM));
      const ny = Math.max(-0.85, Math.min(0.85, local.y / (radarRangeM * 0.6)));

      // 平面投影點（nz < 0 代表在前方，映射到螢幕上方）
      const px = cx + nx * rx;
      const pyBase = cy + nz * ry;
      const pyHeight = pyBase - ny * (h * 0.34);

      const isLocked = target.id === nearestId;
      const color = isLocked ? '#ff6448' : '#ffaa44';

      // 高度垂直線
      ctx.strokeStyle = isLocked ? 'rgba(255, 100, 72, 0.8)' : 'rgba(255, 170, 68, 0.55)';
      ctx.lineWidth = isLocked ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(px, pyBase);
      ctx.lineTo(px, pyHeight);
      ctx.stroke();

      // 平面底點
      ctx.fillStyle = 'rgba(255, 120, 80, 0.45)';
      ctx.beginPath();
      ctx.arc(px, pyBase, 2, 0, Math.PI * 2);
      ctx.fill();

      // 目標光點（最近目標外加鎖定方框）
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(px, pyHeight, isLocked ? 3.5 : 2.6, 0, Math.PI * 2);
      ctx.fill();

      if (isLocked) {
        ctx.strokeStyle = '#ff8b72';
        ctx.lineWidth = 1;
        ctx.strokeRect(px - 6, pyHeight - 6, 12, 12);
      }
    }
  }
}
