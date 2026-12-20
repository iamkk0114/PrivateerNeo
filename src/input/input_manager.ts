import { clamp } from '../sim/math.ts';
import type { ShipControlInput } from '../sim/types.ts';
import {
  createDefaultBindings,
  loadBindings,
  saveBindings,
  type ActionId,
  type AxisActionId,
  type InputBindings,
} from './bindings.ts';

export interface DebugActions {
  reloadDataJustPressed: boolean;
  spawnTargetJustPressed: boolean;
  toggleOrbitJustPressed: boolean;
  toggleCameraJustPressed: boolean;
}

/**
 * InputManager：鍵盤＋原生手把（Gamepad API）統一輸入層。
 * 所有鍵盤與手把對應皆從 InputBindings 讀取，支援執行中即時修改並寫入 localStorage。
 */
export class InputManager {
  public bindings: InputBindings;
  /** 開啟設定彈窗時設為 true，暫停把按鍵送入飛船 */
  public paused = false;

  private pressedKeys = new Set<string>();
  private justPressedKeys = new Set<string>();
  private prevGamepadButtons = new Set<number>();

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (
      !this.paused &&
      (e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight')
    ) {
      e.preventDefault();
    }
    if (!this.pressedKeys.has(e.code)) {
      this.justPressedKeys.add(e.code);
    }
    this.pressedKeys.add(e.code);
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.pressedKeys.delete(e.code);
  };

  private readonly handleBlur = (): void => {
    this.pressedKeys.clear();
    this.justPressedKeys.clear();
  };

  constructor() {
    this.bindings = loadBindings();
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
  }

  persistBindings(): void {
    saveBindings(this.bindings);
  }

  resetBindings(): void {
    this.bindings = createDefaultBindings();
    saveBindings(this.bindings);
  }

  /** 取得第一支已連線的手把（若無回傳 null） */
  getActiveGamepad(): Gamepad | null {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (pad && pad.connected) return pad;
    }
    return null;
  }

  private isButtonPressed(pad: Gamepad | null, index: number | null): boolean {
    if (!pad || index === null) return false;
    const btn = pad.buttons[index];
    return Boolean(btn && (btn.pressed || btn.value > 0.5));
  }

  private isActionDown(action: ActionId, pad: Gamepad | null): boolean {
    const b = this.bindings.actions[action];
    const keyDown =
      b.keyboard !== null &&
      (this.pressedKeys.has(b.keyboard) ||
        (b.keyboard === 'ShiftLeft' && this.pressedKeys.has('ShiftRight')));
    const padDown = this.isButtonPressed(pad, b.gamepadButton);
    return keyDown || padDown;
  }

  private consumeActionJustPressed(action: ActionId, pad: Gamepad | null): boolean {
    const b = this.bindings.actions[action];
    let triggered = false;
    if (b.keyboard !== null && this.justPressedKeys.has(b.keyboard)) {
      this.justPressedKeys.delete(b.keyboard);
      triggered = true;
    }
    if (b.gamepadButton !== null) {
      const nowDown = this.isButtonPressed(pad, b.gamepadButton);
      const wasDown = this.prevGamepadButtons.has(b.gamepadButton);
      if (nowDown && !wasDown) {
        triggered = true;
      }
    }
    return triggered;
  }

  private readAxis(axisAction: AxisActionId, pad: Gamepad | null): number {
    if (!pad) return 0;
    const cfg = this.bindings.axes[axisAction];
    if (cfg.axisIndex === null) return 0;
    const raw = pad.axes[cfg.axisIndex] ?? 0;
    if (Math.abs(raw) <= this.bindings.deadzone) return 0;
    // 扣掉死區後重新線性映射到 0~1，避免剛過死區突然跳動
    const normalized =
      (Math.sign(raw) * (Math.abs(raw) - this.bindings.deadzone)) /
      Math.max(1 - this.bindings.deadzone, 0.05);
    return clamp(cfg.invert ? -normalized : normalized, -1, 1);
  }

  /** 每幀尾端更新手把按鍵上一幀狀態，供邊緣觸發判斷 */
  commitGamepadFrame(): void {
    const pad = this.getActiveGamepad();
    this.prevGamepadButtons.clear();
    if (!pad) return;
    for (let i = 0; i < pad.buttons.length; i++) {
      if (this.isButtonPressed(pad, i)) {
        this.prevGamepadButtons.add(i);
      }
    }
  }

  sampleShipInput(): ShipControlInput {
    if (this.paused) {
      return {
        throttleAxis: 0,
        yawAxis: 0,
        pitchAxis: 0,
        rollAxis: 0,
        afterburner: false,
        firePrimary: false,
        toggleFlightAssistJustPressed: false,
        switchWeaponJustPressed: false,
      };
    }

    const pad = this.getActiveGamepad();

    const btnThrottle =
      (this.isActionDown('throttle_up', pad) ? 1 : 0) -
      (this.isActionDown('throttle_down', pad) ? 1 : 0);
    const btnYaw =
      (this.isActionDown('yaw_left', pad) ? 1 : 0) -
      (this.isActionDown('yaw_right', pad) ? 1 : 0);
    const btnPitch =
      (this.isActionDown('pitch_up', pad) ? 1 : 0) -
      (this.isActionDown('pitch_down', pad) ? 1 : 0);
    const btnRoll =
      (this.isActionDown('roll_left', pad) ? 1 : 0) -
      (this.isActionDown('roll_right', pad) ? 1 : 0);

    const axisThrottle = this.readAxis('throttle', pad);
    const axisYaw = this.readAxis('yaw', pad);
    const axisPitch = this.readAxis('pitch', pad);
    const axisRoll = this.readAxis('roll', pad);

    return {
      throttleAxis: axisThrottle !== 0 ? axisThrottle : btnThrottle,
      yawAxis: axisYaw !== 0 ? axisYaw : btnYaw,
      pitchAxis: axisPitch !== 0 ? axisPitch : btnPitch,
      rollAxis: axisRoll !== 0 ? axisRoll : btnRoll,
      afterburner: this.isActionDown('afterburner', pad),
      firePrimary: this.isActionDown('fire_primary', pad),
      toggleFlightAssistJustPressed: this.consumeActionJustPressed('toggle_flight_assist', pad),
      switchWeaponJustPressed: this.consumeActionJustPressed('switch_weapon', pad),
    };
  }

  sampleDebugActions(): DebugActions {
    if (this.paused) {
      return {
        reloadDataJustPressed: false,
        spawnTargetJustPressed: false,
        toggleOrbitJustPressed: false,
        toggleCameraJustPressed: false,
      };
    }
    const pad = this.getActiveGamepad();
    return {
      reloadDataJustPressed: this.consumeActionJustPressed('debug_reload_data', pad),
      spawnTargetJustPressed: this.consumeActionJustPressed('debug_spawn_target', pad),
      toggleOrbitJustPressed: this.consumeActionJustPressed('debug_toggle_orbit', pad),
      toggleCameraJustPressed: this.consumeActionJustPressed('toggle_camera_view', pad),
    };
  }
}
