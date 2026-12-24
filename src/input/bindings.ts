/**
 * 鍵盤與手把（Gamepad API）可自訂綁定資料與 localStorage 持久化。
 * 對應 GDD 第十二章：所有按鍵皆可自訂。
 */

export type ActionId =
  | 'throttle_up'
  | 'throttle_down'
  | 'yaw_left'
  | 'yaw_right'
  | 'pitch_up'
  | 'pitch_down'
  | 'roll_left'
  | 'roll_right'
  | 'fire_primary'
  | 'switch_weapon'
  | 'afterburner'
  | 'toggle_flight_assist'
  | 'toggle_camera_view'
  | 'cycle_priority_mode'
  | 'toggle_shield'
  | 'jump_drive'
  | 'cycle_nav'
  | 'request_dock'
  | 'pay_fine'
  | 'comply_hail'
  | 'refuse_hail'
  | 'jettison_cargo'
  | 'debug_spawn_pirate'
  | 'cycle_left_mfd'
  | 'cycle_right_mfd'
  | 'debug_reload_data'
  | 'debug_spawn_target'
  | 'debug_toggle_orbit';

export type AxisActionId = 'yaw' | 'pitch' | 'roll' | 'throttle';

export interface ActionBinding {
  keyboard: string | null; // KeyboardEvent.code，例如 'KeyW'、'Space'
  gamepadButton: number | null; // Gamepad button index，例如 0 (A)、7 (RT)
}

export interface AxisBinding {
  axisIndex: number | null; // Gamepad axis index，例如 0 (左搖桿 X)
  invert: boolean;
}

export interface InputBindings {
  actions: Record<ActionId, ActionBinding>;
  axes: Record<AxisActionId, AxisBinding>;
  deadzone: number;
}

export interface ActionMeta {
  id: ActionId;
  label: string;
}

export const ACTION_META_LIST: ActionMeta[] = [
  { id: 'throttle_up', label: '加油門' },
  { id: 'throttle_down', label: '減油門' },
  { id: 'yaw_left', label: '左偏航' },
  { id: 'yaw_right', label: '右偏航' },
  { id: 'pitch_up', label: '抬頭（俯仰＋）' },
  { id: 'pitch_down', label: '低頭（俯仰－）' },
  { id: 'roll_left', label: '左翻滾' },
  { id: 'roll_right', label: '右翻滾' },
  { id: 'fire_primary', label: '開火' },
  { id: 'switch_weapon', label: '切換火力群組' },
  { id: 'afterburner', label: '後燃器（按住）' },
  { id: 'toggle_flight_assist', label: '開關飛行輔助' },
  { id: 'toggle_camera_view', label: '切換視角（駕駛艙／後方）' },
  { id: 'cycle_priority_mode', label: '循環能量優先模式' },
  { id: 'toggle_shield', label: '開關護盾回充' },
  { id: 'jump_drive', label: '緊急躍遷（充能／取消／啟動）' },
  { id: 'cycle_nav', label: '切換導航點' },
  { id: 'request_dock', label: '確認對接' },
  { id: 'pay_fine', label: '通訊繳清罰款' },
  { id: 'comply_hail', label: '答應勒索（交貨）' },
  { id: 'refuse_hail', label: '拒絕勒索' },
  { id: 'jettison_cargo', label: '拋棄一櫃貨物' },
  { id: 'debug_spawn_pirate', label: '生成海盜（除錯）' },
  { id: 'cycle_left_mfd', label: '切換左螢幕頁面' },
  { id: 'cycle_right_mfd', label: '切換右螢幕頁面' },
  { id: 'debug_spawn_target', label: '生成靶船（除錯）' },
  { id: 'debug_toggle_orbit', label: '靶船巡航開關（除錯）' },
  { id: 'debug_reload_data', label: '熱重載 JSON（除錯）' },
];

export const AXIS_META_LIST: Array<{ id: AxisActionId; label: string }> = [
  { id: 'yaw', label: '偏航軸（左右轉）' },
  { id: 'pitch', label: '俯仰軸（抬頭／低頭）' },
  { id: 'roll', label: '翻滾軸（左右翻滾）' },
  { id: 'throttle', label: '油門軸（推桿／搖桿）' },
];

const STORAGE_KEY = 'privateer_neo_input_bindings_v1';
/** 存檔內的預設配置版本；2 = 偏航改 Q/E、翻滾改 A/D */
const LAYOUT_VERSION = 2;

type SavedBindings = Partial<InputBindings> & { layout_version?: number };

/** 舊版存檔若偏航／翻滾仍是當時的預設鍵，就跟著換成新預設；自行改過的鍵不動 */
function migrateYawRollKeys(actions: InputBindings['actions'], defaults: InputBindings['actions']): void {
  const isOldDefault =
    actions.yaw_left.keyboard === 'KeyA' &&
    actions.yaw_right.keyboard === 'KeyD' &&
    actions.roll_left.keyboard === 'KeyQ' &&
    actions.roll_right.keyboard === 'KeyE';
  if (!isOldDefault) return;
  for (const id of ['yaw_left', 'yaw_right', 'roll_left', 'roll_right'] as const) {
    actions[id].keyboard = defaults[id].keyboard;
  }
}

export function createDefaultBindings(): InputBindings {
  return {
    deadzone: 0.15,
    actions: {
      throttle_up: { keyboard: 'KeyW', gamepadButton: 7 }, // RT
      throttle_down: { keyboard: 'KeyS', gamepadButton: 6 }, // LT
      yaw_left: { keyboard: 'KeyQ', gamepadButton: null },
      yaw_right: { keyboard: 'KeyE', gamepadButton: null },
      pitch_up: { keyboard: 'ArrowDown', gamepadButton: null },
      pitch_down: { keyboard: 'ArrowUp', gamepadButton: null },
      roll_left: { keyboard: 'KeyA', gamepadButton: 4 }, // LB
      roll_right: { keyboard: 'KeyD', gamepadButton: 5 }, // RB
      fire_primary: { keyboard: 'Space', gamepadButton: 0 }, // A / Cross
      switch_weapon: { keyboard: 'KeyF', gamepadButton: 2 }, // X / Square
      afterburner: { keyboard: 'ShiftLeft', gamepadButton: 1 }, // B / Circle
      toggle_flight_assist: { keyboard: 'KeyC', gamepadButton: 3 }, // Y / Triangle
      toggle_camera_view: { keyboard: 'KeyV', gamepadButton: 11 }, // R3
      cycle_priority_mode: { keyboard: 'KeyZ', gamepadButton: 12 }, // D-Pad ↑
      toggle_shield: { keyboard: 'KeyX', gamepadButton: 10 }, // L3
      jump_drive: { keyboard: 'KeyJ', gamepadButton: 14 }, // D-Pad ←
      cycle_nav: { keyboard: 'KeyN', gamepadButton: 15 }, // D-Pad →
      request_dock: { keyboard: 'KeyG', gamepadButton: 13 }, // D-Pad ↓
      pay_fine: { keyboard: 'KeyP', gamepadButton: null },
      comply_hail: { keyboard: 'KeyY', gamepadButton: null },
      refuse_hail: { keyboard: 'KeyU', gamepadButton: null },
      jettison_cargo: { keyboard: 'KeyB', gamepadButton: null },
      debug_spawn_pirate: { keyboard: 'KeyI', gamepadButton: null },
      cycle_left_mfd: { keyboard: 'KeyM', gamepadButton: null },
      cycle_right_mfd: { keyboard: 'Comma', gamepadButton: null },
      debug_reload_data: { keyboard: 'KeyR', gamepadButton: null },
      debug_spawn_target: { keyboard: 'KeyT', gamepadButton: 9 }, // Start
      debug_toggle_orbit: { keyboard: 'KeyO', gamepadButton: 8 }, // Select/Back
    },
    axes: {
      yaw: { axisIndex: 0, invert: true }, // 左搖桿左右（向左為正偏航）
      pitch: { axisIndex: 1, invert: false }, // 左搖桿上下（往後拉為抬頭）
      roll: { axisIndex: 2, invert: true }, // 右搖桿左右
      throttle: { axisIndex: null, invert: true }, // 預設用 LT/RT 按鍵控制油門，可自行改綁搖桿
    },
  };
}

export function loadBindings(): InputBindings {
  const defaults = createDefaultBindings();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as SavedBindings;
    const actions = { ...createDefaultBindings().actions, ...(parsed.actions ?? {}) };
    if ((parsed.layout_version ?? 1) < LAYOUT_VERSION) migrateYawRollKeys(actions, defaults.actions);
    return {
      deadzone: typeof parsed.deadzone === 'number' ? parsed.deadzone : defaults.deadzone,
      actions,
      axes: { ...defaults.axes, ...(parsed.axes ?? {}) },
    };
  } catch {
    return defaults;
  }
}

export function saveBindings(bindings: InputBindings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...bindings, layout_version: LAYOUT_VERSION }));
  } catch {
    // 忽略無痕模式或儲存空間受限錯誤
  }
}

const STANDARD_GAMEPAD_BUTTON_NAMES: Record<number, string> = {
  0: 'A / × (0)',
  1: 'B / ○ (1)',
  2: 'X / □ (2)',
  3: 'Y / △ (3)',
  4: 'LB / L1 (4)',
  5: 'RB / R1 (5)',
  6: 'LT / L2 (6)',
  7: 'RT / R2 (7)',
  8: 'Back / Share (8)',
  9: 'Start / Opt (9)',
  10: 'L3 (10)',
  11: 'R3 (11)',
  12: 'D-Pad ↑ (12)',
  13: 'D-Pad ↓ (13)',
  14: 'D-Pad ← (14)',
  15: 'D-Pad → (15)',
};

export function formatGamepadButton(index: number | null): string {
  if (index === null) return '未綁定';
  return STANDARD_GAMEPAD_BUTTON_NAMES[index] ?? `Btn ${index}`;
}

export function formatGamepadAxis(index: number | null): string {
  if (index === null) return '未綁定';
  const labels: Record<number, string> = {
    0: '左搖桿 X (軸 0)',
    1: '左搖桿 Y (軸 1)',
    2: '右搖桿 X (軸 2)',
    3: '右搖桿 Y (軸 3)',
  };
  return labels[index] ?? `軸 ${index}`;
}

export function formatKeyCode(code: string | null): string {
  if (!code) return '未綁定';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'Comma') return ',';
  return code;
}
