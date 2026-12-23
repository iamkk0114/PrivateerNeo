import type { WorldSim } from '../sim/world_sim.ts';

export interface DebugPanelCallbacks {
  onReloadData: () => void;
  onSpawnTarget: () => void;
  onToggleOrbit: () => void;
  onToggleCamera: () => void;
  onSpawnPirate: () => void;
  onToggleWanted: () => void;
  onGiveMoney: () => void;
  onOpenControls: () => void;
}

/**
 * 左上角除錯覆蓋層（對應 stage0_plan 1-6、1-7、3-5、3-6）。
 */
export class DebugPanel {
  private readonly rootEl: HTMLElement;
  private readonly statsEl: HTMLElement;
  private readonly logEl: HTMLElement;
  private readonly statusEl: HTMLElement;

  constructor(container: HTMLElement, callbacks: DebugPanelCallbacks) {
    container.innerHTML = `
      <div class="debug-panel">
        <div class="debug-header">
          <strong>除錯面板</strong>
          <div class="debug-btns">
            <button id="dbg-reload" title="熱重載 data/*.json (R)">重載 JSON (R)</button>
            <button class="flight-only" id="dbg-spawn" title="在前方生成靶船 (T)">生成靶船 (T)</button>
            <button class="flight-only" id="dbg-pirate" title="在附近生成一艘海盜 (I)">生成海盜 (I)</button>
            <button class="flight-only" id="dbg-orbit" title="切換靶船靜止/繞圈 (O)">巡航開關 (O)</button>
            <button class="flight-only" id="dbg-camera" title="切換駕駛艙／後方視角 (V)">視角 (V)</button>
            <button id="dbg-wanted" title="加上／移除通緝犯標籤，測試被拒絕降落">通緝犯</button>
            <button id="dbg-money" title="增加 1,000,000 Cr，測試改裝">+100 萬 Cr</button>
            <button id="dbg-controls" title="自訂鍵盤與手把對應 (Esc)">按鍵／手把 (Esc)</button>
          </div>
        </div>
        <pre class="debug-stats" id="dbg-stats"></pre>
        <div class="debug-status" id="dbg-status"></div>
        <div class="debug-log" id="dbg-log"></div>
      </div>
    `;

    this.rootEl = container.querySelector('.debug-panel') as HTMLElement;
    this.statsEl = container.querySelector('#dbg-stats') as HTMLElement;
    this.statusEl = container.querySelector('#dbg-status') as HTMLElement;
    this.logEl = container.querySelector('#dbg-log') as HTMLElement;

    container.querySelector('#dbg-reload')?.addEventListener('click', callbacks.onReloadData);
    container.querySelector('#dbg-spawn')?.addEventListener('click', callbacks.onSpawnTarget);
    container.querySelector('#dbg-pirate')?.addEventListener('click', callbacks.onSpawnPirate);
    container.querySelector('#dbg-wanted')?.addEventListener('click', callbacks.onToggleWanted);
    container.querySelector('#dbg-money')?.addEventListener('click', callbacks.onGiveMoney);
    container.querySelector('#dbg-orbit')?.addEventListener('click', callbacks.onToggleOrbit);
    container.querySelector('#dbg-camera')?.addEventListener('click', callbacks.onToggleCamera);
    container.querySelector('#dbg-controls')?.addEventListener('click', callbacks.onOpenControls);
  }

  /** 停在太空站時縮成右下角的小面板，只留還有用的按鈕 */
  setFlightMode(inFlight: boolean): void {
    this.rootEl.classList.toggle('docked', !inFlight);
  }

  setStatus(message: string): void {
    this.statusEl.textContent = message;
  }

  update(world: WorldSim, fps: number): void {
    const p = world.player;
    const netPower = p.power.netOutputEPerS;
    const pos = p.position;

    this.statsEl.textContent = [
      `FPS: ${fps.toFixed(0)} | 其他船: ${world.targets.length} | 靶船巡航: ${world.targetOrbitEnabled ? '開' : '關'}`,
      `海盜狀態: ${[...world.pirates.values()].map((ai) => ai.state).join('、') || '—'}`,
      `座標(m): (${pos.x.toFixed(0)}, ${pos.y.toFixed(0)}, ${pos.z.toFixed(0)})`,
      `反應爐: ${p.power.reactorOutputEPerS} E/s | 淨出力: ${netPower >= 0 ? '+' : ''}${netPower.toFixed(0)} E/s`,
      `投射物: ${world.projectiles.length}`,
    ].join('\n');

    if (world.recentHits.length === 0) {
      this.logEl.textContent = '命中紀錄：尚無';
      return;
    }

    this.logEl.innerHTML = world.recentHits
      .slice(0, 4)
      .map(
        (h) =>
          `<div>[${h.timeS.toFixed(1)}s] ${h.targetId} <b>${h.compartment}</b> 盾:${Math.round(h.shieldAfter)} 甲:${Math.round(h.armorAfter)}${h.destroyed ? ' 💥擊毀' : ''}</div>`,
      )
      .join('');
  }
}
