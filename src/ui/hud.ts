import type { CameraMode, TargetOverlayState } from '../render/space_renderer.ts';
import type { DataDB } from '../sim/data_db.ts';
import { lengthVec3, subVec3 } from '../sim/math.ts';
import { POWER_CHANNELS } from '../sim/power_system.ts';
import type { ShipSim } from '../sim/ship_sim.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { MfdPanel } from './mfd.ts';
import { formatParams, LEFT_PAGES, RIGHT_PAGES } from './mfd_pages.ts';
import { RadarCanvas } from './radar_canvas.ts';

/** 訊息停留在畫面上的秒數 */
const MESSAGE_VISIBLE_S = 7;

/** 目前火力群組的一行描述：武器名稱、門數與彈藥 */
export function describeFireGroup(ship: ShipSim, db: DataDB): string {
  const active = ship.getActiveMounts();
  if (active.length === 0) return db.text('FIRE_GROUP_NONE');
  const parts = [...new Set(active.map((m) => m.weaponId))].map((id) => {
    const same = active.filter((m) => m.weaponId === id);
    const cfg = same[0].config;
    const detail =
      cfg.magazine_rounds !== undefined
        ? `彈藥 ${same.reduce((n, m) => n + m.slot.ammo, 0)}`
        : `${cfg.energy_per_shot_e}E/發`;
    return `${db.text(cfg.name_key)} ×${same.length}（${detail}）`;
  });
  return parts.join('＋');
}

/**
 * 現代科幻風 HUD：
 * - Layer 1 擋風玻璃全息投影：彈道準心、敵機鎖定框、畫面外邊緣導引箭頭、前置預判點（Lead Pip）
 * - Layer 2 2.5D 駕駛艙框架示意層（含轉向視差晃動與開火微反光，後方視角自動隱藏）
 * - Layer 3 底部中控台：左側電容/武器、中央斜角 3D 立體雷達、右側航行狀態，兩旁為左右 MFD
 */
export class HudView {
  private readonly root: HTMLElement;
  private readonly reticleEl: HTMLElement;
  private readonly targetBoxEl: HTMLElement;
  private readonly targetBoxLabelEl: HTMLElement;
  private readonly offscreenArrowEl: HTMLElement;
  private readonly leadPipEl: HTMLElement;
  private readonly cockpitFrameEl: HTMLElement;
  private readonly muzzleFlashEl: HTMLElement;
  private readonly capFill: HTMLElement;
  private readonly capText: HTMLElement;
  private readonly speedText: HTMLElement;
  private readonly weaponText: HTMLElement;
  private readonly modeBadge: HTMLElement;
  private readonly shieldBadge: HTMLElement;
  private readonly shieldText: HTMLElement;
  private readonly supplyText: HTMLElement;
  private readonly assistBadge: HTMLElement;
  private readonly abBadge: HTMLElement;
  private readonly viewBadge: HTMLElement;
  public readonly leftMfd: MfdPanel;
  public readonly rightMfd: MfdPanel;
  private readonly radar: RadarCanvas;

  private readonly messagesEl: HTMLElement;
  private lastMessages = '';
  private lastStatus = '';
  private readonly navMarkerEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private wasHailing = false;
  private prevProjectileCount = 0;
  private flashDecay = 0;

  constructor(container: HTMLElement, onCommand: (command: string) => void) {
    this.root = container;
    this.root.innerHTML = `
      <div class="cockpit-frame" id="hud-cockpit-frame" aria-hidden="true">
        <div class="cockpit-strut left"></div>
        <div class="cockpit-strut right"></div>
        <div class="cockpit-canopy-top"></div>
        <div class="cockpit-dash-rim"></div>
        <div class="cockpit-muzzle-glow" id="hud-muzzle-glow"></div>
      </div>

      <!-- Layer 1：擋風玻璃全息投影 -->
      <div class="reticle" id="hud-reticle" aria-hidden="true"></div>
      <div class="target-lock-box hidden" id="hud-target-box" aria-hidden="true">
        <span class="lock-corner tl"></span>
        <span class="lock-corner tr"></span>
        <span class="lock-corner bl"></span>
        <span class="lock-corner br"></span>
        <div class="target-lock-label" id="hud-target-box-label"></div>
      </div>
      <div class="offscreen-arrow hidden" id="hud-offscreen-arrow" aria-hidden="true">▲</div>
      <div class="lead-pip hidden" id="hud-lead-pip" aria-hidden="true"></div>

      <div class="nav-marker" id="hud-nav"></div>
      <div class="hud-status" id="hud-status"></div>
      <div class="hud-messages" id="hud-messages" role="status"></div>

      <!-- Layer 3：底部中控台（左：電容與武器 / 中：3D 立體雷達 / 右：航行狀態） -->
      <div class="bottom-hud">
        <div class="hud-block">
          <div class="hud-label">電容 CAPACITOR</div>
          <div class="cap-bar"><div class="cap-fill" id="hud-cap-fill"></div></div>
          <div class="hud-value" id="hud-cap-text">1000 / 1000 E</div>
          <div class="hud-sub" id="hud-weapon"></div>
          <div class="hud-sub" id="hud-supply"></div>
          <div class="hud-badges">
            <span class="badge active" id="hud-mode"></span>
            <span class="badge active" id="hud-shield-badge"></span>
          </div>
        </div>

        <div class="radar-block">
          <canvas id="hud-radar-canvas" width="180" height="110"></canvas>
          <div class="radar-caption">3D RADAR · 6 km</div>
        </div>

        <div class="hud-block">
          <div class="hud-label">航行 FLIGHT</div>
          <div class="hud-value" id="hud-speed">0 m/s (0%)</div>
          <div class="hud-sub" id="hud-shield"></div>
          <div class="hud-badges">
            <span class="badge active" id="hud-assist">輔助 ON (C)</span>
            <span class="badge" id="hud-ab">後燃器 (Shift)</span>
            <span class="badge active" id="hud-view">駕駛艙 (V)</span>
          </div>
        </div>
      </div>

      <div class="controls-hint">
        W/S 油門 · Q/E 偏航 · ↑/↓ 俯仰 · A/D 翻滾 · Space 開火 · Z 能量模式 · X 護盾 · Shift 後燃器 · J 躍遷 · N 導航點 · G 降落 · V 視角 · Esc 全部按鍵
      </div>
    `;

    this.reticleEl = this.root.querySelector('#hud-reticle') as HTMLElement;
    this.targetBoxEl = this.root.querySelector('#hud-target-box') as HTMLElement;
    this.targetBoxLabelEl = this.root.querySelector('#hud-target-box-label') as HTMLElement;
    this.offscreenArrowEl = this.root.querySelector('#hud-offscreen-arrow') as HTMLElement;
    this.leadPipEl = this.root.querySelector('#hud-lead-pip') as HTMLElement;
    this.cockpitFrameEl = this.root.querySelector('#hud-cockpit-frame') as HTMLElement;
    this.muzzleFlashEl = this.root.querySelector('#hud-muzzle-glow') as HTMLElement;
    this.capFill = this.root.querySelector('#hud-cap-fill') as HTMLElement;
    this.capText = this.root.querySelector('#hud-cap-text') as HTMLElement;
    this.speedText = this.root.querySelector('#hud-speed') as HTMLElement;
    this.weaponText = this.root.querySelector('#hud-weapon') as HTMLElement;
    this.navMarkerEl = this.root.querySelector('#hud-nav') as HTMLElement;
    this.statusEl = this.root.querySelector('#hud-status') as HTMLElement;
    this.messagesEl = this.root.querySelector('#hud-messages') as HTMLElement;
    this.modeBadge = this.root.querySelector('#hud-mode') as HTMLElement;
    this.shieldBadge = this.root.querySelector('#hud-shield-badge') as HTMLElement;
    this.shieldText = this.root.querySelector('#hud-shield') as HTMLElement;
    this.supplyText = this.root.querySelector('#hud-supply') as HTMLElement;
    this.assistBadge = this.root.querySelector('#hud-assist') as HTMLElement;
    this.abBadge = this.root.querySelector('#hud-ab') as HTMLElement;
    this.viewBadge = this.root.querySelector('#hud-view') as HTMLElement;
    this.leftMfd = new MfdPanel(this.root, 'left', LEFT_PAGES, 'M 切換頁面', onCommand);
    this.rightMfd = new MfdPanel(this.root, 'right', RIGHT_PAGES, ', 切換頁面', onCommand);
    this.radar = new RadarCanvas(this.root.querySelector('#hud-radar-canvas') as HTMLCanvasElement);
  }

  /** 每次起飛前清掉上一趟的畫面狀態 */
  reset(): void {
    this.wasHailing = false;
    this.prevProjectileCount = 0;
    this.leftMfd.show('ship');
    this.rightMfd.show('nav');
  }

  update(
    world: WorldSim,
    cameraMode: CameraMode,
    aimPos: { xPct: number; yPct: number },
    targetOverlay: TargetOverlayState,
    navPos: { xPct: number; yPct: number; onScreen: boolean },
  ): void {
    const p = world.player;
    const weapon = p.getActiveWeapon();

    // 1. 準心對齊 3D 彈道投影
    this.reticleEl.style.left = `${aimPos.xPct.toFixed(2)}%`;
    this.reticleEl.style.top = `${aimPos.yPct.toFixed(2)}%`;

    // 2. 敵機追蹤鎖定框 / 畫面外箭頭 / 前置預判點
    if (!targetOverlay.hasTarget) {
      this.targetBoxEl.classList.add('hidden');
      this.offscreenArrowEl.classList.add('hidden');
      this.leadPipEl.classList.add('hidden');
    } else {
      if (targetOverlay.onScreen) {
        this.targetBoxEl.classList.remove('hidden');
        this.targetBoxEl.style.left = `${targetOverlay.xPct.toFixed(2)}%`;
        this.targetBoxEl.style.top = `${targetOverlay.yPct.toFixed(2)}%`;
        this.targetBoxLabelEl.textContent = `${world.db.text(targetOverlay.nameKey)} · ${Math.round(targetOverlay.distanceM)}m`;
        this.offscreenArrowEl.classList.add('hidden');
      } else {
        this.targetBoxEl.classList.add('hidden');
        this.offscreenArrowEl.classList.remove('hidden');
        this.offscreenArrowEl.style.left = `${targetOverlay.edgeXPct.toFixed(1)}%`;
        this.offscreenArrowEl.style.top = `${targetOverlay.edgeYPct.toFixed(1)}%`;
        this.offscreenArrowEl.style.transform = `translate(-50%, -50%) rotate(${targetOverlay.edgeAngleDeg.toFixed(1)}deg)`;
      }

      if (targetOverlay.leadVisible) {
        this.leadPipEl.classList.remove('hidden');
        this.leadPipEl.style.left = `${targetOverlay.leadXPct.toFixed(2)}%`;
        this.leadPipEl.style.top = `${targetOverlay.leadYPct.toFixed(2)}%`;
        this.leadPipEl.classList.toggle('ballistic', weapon?.type === 'ballistic');
        this.leadPipEl.classList.toggle('locked', targetOverlay.leadLocked);
      } else {
        this.leadPipEl.classList.add('hidden');
      }
    }

    // 3. 駕駛艙 2.5D 框架視差晃動 ＋ 開火環境反光
    const isCockpit = cameraMode === 'cockpit';
    this.cockpitFrameEl.classList.toggle('hidden', !isCockpit);
    if (world.projectiles.length > this.prevProjectileCount) {
      this.flashDecay = 1.0;
    }
    this.prevProjectileCount = world.projectiles.length;
    this.flashDecay = Math.max(0, this.flashDecay - 0.14);

    if (isCockpit) {
      const swayX = -p.bankDeg * 0.45;
      const swayRot = p.bankDeg * 0.08;
      this.cockpitFrameEl.style.transform = `translate3d(${swayX.toFixed(1)}px, 0, 0) rotate(${swayRot.toFixed(2)}deg)`;
      this.muzzleFlashEl.style.opacity = (this.flashDecay * 0.42).toFixed(2);
      this.muzzleFlashEl.classList.toggle('ballistic', weapon?.type === 'ballistic');
    }
    this.viewBadge.textContent = isCockpit ? '駕駛艙 (V)' : '後方視角 (V)';

    // 4. 電容、速度、武器狀態
    const ratio = p.power.getRatio();
    const lowThreshold = world.db.getPower().low_power_warning_ratio;

    this.capFill.style.width = `${(ratio * 100).toFixed(1)}%`;
    this.capFill.classList.toggle('low', ratio < lowThreshold);
    this.capText.textContent = `${Math.round(p.power.capacitorE)} / ${Math.round(p.power.capacitorMaxE)} E (${Math.round(ratio * 100)}%)`;

    const actualSpeed = Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z);
    this.speedText.textContent = `${Math.round(actualSpeed)} m/s · 油門 ${Math.round(p.throttle * 100)}%`;

    this.assistBadge.textContent = p.flightAssist ? '輔助 ON (C)' : '輔助 OFF (C)';
    this.assistBadge.classList.toggle('active', p.flightAssist);
    this.abBadge.classList.toggle('warn', p.afterburnerActive);
    this.abBadge.textContent = p.hasAfterburner ? '後燃器 (Shift)' : '未裝後燃器';

    this.weaponText.textContent = `武器：${describeFireGroup(p, world.db)}`;

    const db = world.db;
    this.modeBadge.textContent = `${db.text(`MODE_${p.power.priorityMode.toUpperCase()}`)}模式 (Z)`;
    this.shieldBadge.textContent = p.shieldEnabled ? '護盾回充 ON (X)' : '護盾回充 OFF (X)';
    this.shieldBadge.classList.toggle('active', p.shieldEnabled);
    this.shieldBadge.classList.toggle('warn', !p.shieldEnabled);
    this.shieldText.textContent = `護盾 ${Math.round(p.shield)} / ${Math.round(p.shieldMax)} · 負載 ${db.text(p.loadClass.name_key)}`;
    this.supplyText.innerHTML = POWER_CHANNELS.filter((ch) => p.power.channels[ch].demandEPerS > 0)
      .map((ch) => {
        const pct = Math.round(p.power.channels[ch].ratio * 100);
        return `<span class="${pct < 99 ? 'supply-short' : ''}">${db.text(`CHANNEL_${ch.toUpperCase()}`)} ${pct}%</span>`;
      })
      .join(' ');

    // 5. 繪製 3D 立體雷達
    this.radar.render(world);

    // 5-1. 導航點標示與躍遷／脫離進度
    const nav = world.getSelectedNav();
    const navKm = lengthVec3(subVec3(nav.position_m, p.position)) / 1000;
    this.navMarkerEl.style.left = `${navPos.xPct.toFixed(1)}%`;
    this.navMarkerEl.style.top = `${navPos.yPct.toFixed(1)}%`;
    this.navMarkerEl.classList.toggle('offscreen', !navPos.onScreen);
    this.navMarkerEl.textContent = `◇ ${db.text(nav.name_key)} ${navKm.toFixed(1)} km`;
    this.updateStatus(world);

    // 6. 訊息列與左右 MFD；被勒索時自動切到通訊頁
    this.updateMessages(world);
    const hailing = world.getHailingPirate() !== null;
    if (hailing !== this.wasHailing) this.rightMfd.show(hailing ? 'comms' : 'target');
    this.wasHailing = hailing;
    this.leftMfd.update(world);
    this.rightMfd.update(world);
  }

  /** 畫面中下方的進度條：躍遷充能與速度脫離倒數 */
  private updateStatus(world: WorldSim): void {
    const p = world.player;
    const lines: string[] = [];
    const bar = (label: string, ratio: number): string =>
      `<div class="status-bar"><span>${label}</span><div><i style="width:${Math.round(ratio * 100)}%"></i></div></div>`;
    if (p.jumpPhase === 'charging') {
      lines.push(bar('躍遷充能（J 取消）', p.jumpChargeE / p.getJumpRequiredE()));
    } else if (p.jumpPhase === 'ready') {
      lines.push(bar('躍遷就緒，按 J 啟動', p.jumpReadyLeftS / world.db.getPower().jump_charge.hold_s));
    }
    const { station } = world;
    if (station?.docking) {
      lines.push(bar('自動對接中', station.docking.elapsedS / station.docking.durationS));
    } else if (station?.showOffer) {
      lines.push('<div class="status-bar">按 G 降落</div>');
    } else if (station?.refuseLeftS != null) {
      const left = Math.ceil(station.refuseLeftS);
      lines.push(
        `<div class="status-bar">拒絕降落（通緝犯）。${left > 0 ? `${left} 秒內離開，或` : ''}按 P 繳清罰款</div>`,
      );
    }
    if (world.disengageS > 0) {
      lines.push(bar('脫離中', world.disengageS / world.db.getEncounters().disengage_hold_s));
    }
    const html = lines.join('');
    if (html !== this.lastStatus) {
      this.lastStatus = html;
      this.statusEl.innerHTML = html;
    }
  }

  /** 畫面上方的短暫訊息：通訊、系統與警告 */
  private updateMessages(world: WorldSim): void {
    const html = world.events
      .filter((e) => world.simTimeS - e.timeS < MESSAGE_VISIBLE_S)
      .slice(0, 4)
      .reverse()
      .map((e) => `<div class="hud-msg ${e.kind}">${world.db.text(e.key, formatParams(e.params))}</div>`)
      .join('');
    if (html === this.lastMessages) return;
    this.lastMessages = html;
    this.messagesEl.innerHTML = html;
  }
}
