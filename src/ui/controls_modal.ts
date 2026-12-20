import {
  ACTION_META_LIST,
  AXIS_META_LIST,
  formatGamepadAxis,
  formatGamepadButton,
  formatKeyCode,
  type ActionId,
  type AxisActionId,
} from '../input/bindings.ts';
import type { InputManager } from '../input/input_manager.ts';

type CaptureTarget =
  | { kind: 'keyboard'; action: ActionId }
  | { kind: 'gamepadButton'; action: ActionId }
  | { kind: 'gamepadAxis'; axis: AxisActionId }
  | null;

/**
 * ControlsModal：鍵盤與手把自訂綁定視窗。
 * 支援「點選後按下任意鍵／推動搖桿」自動偵測綁定、軸反轉、死區調整與恢復預設。
 */
export class ControlsModal {
  private readonly overlay: HTMLElement;
  private readonly input: InputManager;
  private isOpen = false;
  private capture: CaptureTarget = null;
  private pollRafId: number | null = null;

  constructor(container: HTMLElement, input: InputManager) {
    this.input = input;
    this.overlay = document.createElement('div');
    this.overlay.className = 'controls-modal-backdrop hidden';
    container.appendChild(this.overlay);

    window.addEventListener('keydown', (e) => {
      if (this.isOpen && this.capture?.kind === 'keyboard') {
        e.preventDefault();
        e.stopPropagation();
        if (e.code !== 'Escape') {
          this.input.bindings.actions[this.capture.action].keyboard = e.code;
          this.input.persistBindings();
        }
        this.capture = null;
        this.render();
        return;
      }
      if (e.code === 'Escape') {
        if (this.isOpen) {
          this.close();
        } else {
          this.open();
        }
      }
    });
  }

  open(): void {
    this.isOpen = true;
    this.capture = null;
    this.input.paused = true;
    this.overlay.classList.remove('hidden');
    this.render();
    this.startPolling();
  }

  close(): void {
    this.isOpen = false;
    this.capture = null;
    this.input.paused = false;
    this.overlay.classList.add('hidden');
    if (this.pollRafId !== null) {
      cancelAnimationFrame(this.pollRafId);
      this.pollRafId = null;
    }
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  private startPolling(): void {
    const tick = () => {
      if (!this.isOpen) return;

      const pad = this.input.getActiveGamepad();
      const statusEl = this.overlay.querySelector('#ctrl-pad-status');
      if (statusEl) {
        statusEl.textContent = pad
          ? `已連線手把：${pad.id}（${pad.buttons.length} 鍵 / ${pad.axes.length} 軸）`
          : '未偵測到手把（接上手把後請按一下手把任意鍵喚醒）';
      }

      if (pad && this.capture?.kind === 'gamepadButton') {
        for (let i = 0; i < pad.buttons.length; i++) {
          const btn = pad.buttons[i];
          if (btn && (btn.pressed || btn.value > 0.65)) {
            this.input.bindings.actions[this.capture.action].gamepadButton = i;
            this.input.persistBindings();
            this.capture = null;
            this.render();
            break;
          }
        }
      } else if (pad && this.capture?.kind === 'gamepadAxis') {
        for (let i = 0; i < pad.axes.length; i++) {
          if (Math.abs(pad.axes[i] ?? 0) > 0.65) {
            this.input.bindings.axes[this.capture.axis].axisIndex = i;
            this.input.persistBindings();
            this.capture = null;
            this.render();
            break;
          }
        }
      }

      this.pollRafId = requestAnimationFrame(tick);
    };
    this.pollRafId = requestAnimationFrame(tick);
  }

  private render(): void {
    const b = this.input.bindings;

    const axisRows = AXIS_META_LIST.map(({ id, label }) => {
      const cfg = b.axes[id];
      const capturing = this.capture?.kind === 'gamepadAxis' && this.capture.axis === id;
      return `
        <div class="ctrl-row">
          <span class="ctrl-name">${label}</span>
          <button class="ctrl-bind-btn ${capturing ? 'listening' : ''}" data-bind-axis="${id}">
            ${capturing ? '請推動搖桿…' : formatGamepadAxis(cfg.axisIndex)}
          </button>
          <label class="ctrl-check">
            <input type="checkbox" data-invert-axis="${id}" ${cfg.invert ? 'checked' : ''} /> 反轉
          </label>
          <button class="ctrl-clear-btn" data-clear-axis="${id}" title="清除">✕</button>
        </div>
      `;
    }).join('');

    const actionRows = ACTION_META_LIST.map(({ id, label }) => {
      const cfg = b.actions[id];
      const capKey = this.capture?.kind === 'keyboard' && this.capture.action === id;
      const capPad = this.capture?.kind === 'gamepadButton' && this.capture.action === id;
      return `
        <div class="ctrl-row">
          <span class="ctrl-name">${label}</span>
          <button class="ctrl-bind-btn ${capKey ? 'listening' : ''}" data-bind-key="${id}">
            ${capKey ? '請按鍵盤…' : formatKeyCode(cfg.keyboard)}
          </button>
          <button class="ctrl-bind-btn ${capPad ? 'listening' : ''}" data-bind-pad="${id}">
            ${capPad ? '請按手把鍵…' : formatGamepadButton(cfg.gamepadButton)}
          </button>
          <button class="ctrl-clear-btn" data-clear-pad="${id}" title="清除手把綁定">✕</button>
        </div>
      `;
    }).join('');

    this.overlay.innerHTML = `
      <div class="controls-modal">
        <div class="controls-modal-header">
          <strong>按鍵與手把對應設定（Esc 關閉）</strong>
          <button id="ctrl-close" class="ctrl-clear-btn">✕</button>
        </div>
        <div id="ctrl-pad-status" class="ctrl-pad-status">偵測手把中…</div>

        <div class="ctrl-section">
          <div class="ctrl-section-title">
            <span>手把類比軸</span>
            <label class="ctrl-deadzone">
              死區 Deadzone: <b>${Math.round(b.deadzone * 100)}%</b>
              <input id="ctrl-deadzone" type="range" min="0.05" max="0.4" step="0.01" value="${b.deadzone}" />
            </label>
          </div>
          ${axisRows}
        </div>

        <div class="ctrl-section">
          <div class="ctrl-section-title">
            <span>動作綁定（左：鍵盤 ／ 右：手把按鈕）</span>
          </div>
          <div class="ctrl-action-list">${actionRows}</div>
        </div>

        <div class="controls-modal-footer">
          <button id="ctrl-reset">恢復預設值</button>
          <button id="ctrl-done" class="primary">完成並繼續飛行</button>
        </div>
      </div>
    `;

    this.overlay.querySelector('#ctrl-close')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#ctrl-done')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#ctrl-reset')?.addEventListener('click', () => {
      this.capture = null;
      this.input.resetBindings();
      this.render();
    });

    this.overlay.querySelector('#ctrl-deadzone')?.addEventListener('input', (e) => {
      const val = Number((e.target as HTMLInputElement).value);
      this.input.bindings.deadzone = val;
      this.input.persistBindings();
      this.render();
    });

    this.overlay.querySelectorAll<HTMLElement>('[data-bind-key]').forEach((el) => {
      el.addEventListener('click', () => {
        this.capture = { kind: 'keyboard', action: el.dataset.bindKey as ActionId };
        this.render();
      });
    });

    this.overlay.querySelectorAll<HTMLElement>('[data-bind-pad]').forEach((el) => {
      el.addEventListener('click', () => {
        this.capture = { kind: 'gamepadButton', action: el.dataset.bindPad as ActionId };
        this.render();
      });
    });

    this.overlay.querySelectorAll<HTMLElement>('[data-clear-pad]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.clearPad as ActionId;
        this.input.bindings.actions[id].gamepadButton = null;
        this.input.persistBindings();
        this.render();
      });
    });

    this.overlay.querySelectorAll<HTMLElement>('[data-bind-axis]').forEach((el) => {
      el.addEventListener('click', () => {
        this.capture = { kind: 'gamepadAxis', axis: el.dataset.bindAxis as AxisActionId };
        this.render();
      });
    });

    this.overlay.querySelectorAll<HTMLInputElement>('[data-invert-axis]').forEach((el) => {
      el.addEventListener('change', () => {
        const id = el.dataset.invertAxis as AxisActionId;
        this.input.bindings.axes[id].invert = el.checked;
        this.input.persistBindings();
      });
    });

    this.overlay.querySelectorAll<HTMLElement>('[data-clear-axis]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.clearAxis as AxisActionId;
        this.input.bindings.axes[id].axisIndex = null;
        this.input.persistBindings();
        this.render();
      });
    });
  }
}
