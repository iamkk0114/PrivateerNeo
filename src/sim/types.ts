/**
 * 遊戲資料與模擬狀態型別定義。
 * 欄位命名與 data/*.json 完全一致（snake_case + 單位字尾），
 * 確保 Node 平衡測試與瀏覽器本體共用單一真相來源。
 */

export type CompartmentId = 'front' | 'port' | 'starboard' | 'aft' | 'core';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface FlightConfig {
  max_speed_mps: number;
  accel_mps2: number;
  turn_rate_dps: number;
  turn_ramp_s: number;
  /** 偏航／俯仰的反應曲線指數：1 為線性，越大則輕點轉得越細，滿舵轉速不變 */
  turn_response_exponent: number;
  throttle_change_per_s: number;
  assist_accel_mps2: number;
  assist_recover_accel_mps2: number;
  assist_fine_range_mps: number;
  bank_max_deg: number;
  bank_smooth_per_s: number;
}

export interface CompartmentConfig {
  id: CompartmentId;
  volume_l: number;
  hardpoints: number;
  armor: number;
  armor_max: number;
  armor_material: string;
  equipment: string[];
  weapons: string[];
}

export interface ShipConfig {
  id: string;
  name_key: string;
  hull_mass_u: number;
  rated_load_u: number;
  capacitor_e: number;
  shield_max: number;
  /** 外觀模型，對應 ship_gallery.json 的船艦 id */
  model_id: string;
  /** 受擊範圍（OBB）半尺寸，公尺 */
  hit_half_extents_m: Vec3;
  /** 各掛點的砲口位置（船體座標，公尺），順序同掛點；ships:check 會比對模型 */
  muzzles_m: Vec3[];
  flight: FlightConfig;
  compartments: CompartmentConfig[];
  armor_safety_threshold_ratio: number;
  price_cr_hull?: number;
}

export interface WeaponConfig {
  name_key: string;
  type: 'energy' | 'ballistic';
  damage: number;
  shots_per_s: number;
  energy_per_shot_e: number;
  projectile_speed_mps: number;
  projectile_radius_m: number;
  range_m: number;
  shield_pierce_ratio: number;
  shield_mult: number;
  armor_mult: number;
  magazine_rounds?: number;
  round_mass_u?: number;
  volume_l: number;
  mass_u: number;
  price_cr: number;
  ammo_refill_price_cr?: number;
}

export interface EquipmentItemConfig {
  name_key: string;
  volume_l: number;
  mass_u: number;
  price_cr: number;
  output_e_per_s?: number;
  regen_points_per_s?: number;
  regen_delay_s?: number;
  max_speed_mult?: number;
  accel_mult?: number;
  turn_rate_mult?: number;
  energy_e_per_s?: number;
  detection_range_m?: number;
  base_error_deg?: number;
  /** 預判點在船頭這個角度內時，固定武器自動射向預判點 */
  aim_assist_deg?: number;
  extra_fixed_load_e_per_s?: number;
  performance_mult?: number;
}

export interface ArmorMaterialConfig {
  name_key: string;
  mass_u_per_point: number;
  price_cr_per_point: number;
}

export interface EquipmentTable {
  radar: EquipmentItemConfig;
  fire_control_basic: EquipmentItemConfig;
  reactor_small: EquipmentItemConfig;
  thruster: EquipmentItemConfig;
  shield_generator_small: EquipmentItemConfig;
  afterburner: EquipmentItemConfig;
  armor_materials: Record<string, ArmorMaterialConfig>;
  [key: string]: EquipmentItemConfig | Record<string, ArmorMaterialConfig> | string;
}

export interface PowerConfig {
  fixed_load_e_per_s: number;
  engine_cruise_e_per_s: number;
  engine_full_e_per_s: number;
  engine_min_performance_ratio: number;
  low_power_warning_ratio: number;
  assist_recover_energy_e_per_mps: number;
  shield_regen_e_per_point: number;
  shield_regen_delay_s: number;
  jump_charge: {
    energy_e: number;
    max_rate_e_per_s: number;
    hold_s: number;
  };
  default_priority_mode: string;
  /** 模式 id → 供電順序；另含 _comment 字串，讀取時略過 */
  priority_modes: Record<string, PowerChannel[] | string>;
}

/** 可由優先模式排序的四個供電對象（GDD 第三章 5-2） */
export type PowerChannel = 'weapons' | 'shield' | 'engine' | 'jump';

export interface LoadClassConfig {
  id: string;
  name_key: string;
  max_ratio: number | null;
  maneuver_mult: number;
  jump_energy_mult: number;
  can_jump: boolean;
}

export interface EffectsConfig {
  space_dust: {
    count: number;
    field_size_m: number;
    particle_size_m: number;
    color: [number, number, number];
  };
}

export interface CollisionConfig {
  safe_speed_mps: number;
  damage_per_mps: number;
  shield_absorb_ratio: number;
  repeat_cooldown_s: number;
  restitution: number;
}

export interface CommodityConfig {
  name_key: string;
  mass_u: number;
  base_price_cr: number;
}

export interface CommoditiesConfig {
  container_volume_l: number;
  items: Record<string, CommodityConfig>;
}

export interface BehaviorRule {
  if?: string;
  do?: string;
  else?: string;
  demand_cargo_ratio?: number;
}

export interface BehaviorTable {
  role: string;
  defaults: { aggression: number; cowardice_threshold: number; greed: number };
  on_detect_player: BehaviorRule[];
  on_cargo_jettisoned: BehaviorRule[];
  on_hail_refused: BehaviorRule[];
  on_attacked: BehaviorRule[];
  on_ally_destroyed: BehaviorRule[];
  on_low_hull: BehaviorRule[];
  tuning: {
    much_stronger_ratio: number;
    hail_range_m: number;
    hail_timeout_s: number;
    shadow_distance_m: number;
    loot_time_limit_s: number;
    fire_range_m: number;
    fire_cone_deg: number;
    aim_error_deg: number;
    aim_error_hold_s: number;
    close_range_m: number;
    break_off_distance_m: number;
    /** 進入 close_range_m 後的接近速度；越小開火窗口越長 */
    attack_closing_mps: number;
    /** 纏鬥時（close_range_m 內與拉開時）的速度上限 */
    dogfight_speed_mps: number;
    /** 玩家連續背對這麼久就當成逃跑，解除纏鬥速度上限、全速追擊 */
    pursuit_after_s: number;
    break_off_time_s: number;
    reengage_distance_m: number;
    afterburner_min_distance_m: number;
    afterburner_start_ratio: number;
    afterburner_stop_ratio: number;
    give_up_distance_m: number;
    give_up_s: number;
    /** 逃跑時先全力拉開距離，這麼久之後才開始躍遷充能 */
    flee_jump_delay_s: number;
  };
}

export interface EncounterConfig {
  first_delay_s: [number, number];
  next_delay_s: [number, number];
  spawn_distance_m: [number, number];
  group_weights: Array<{ count: number; weight: number }>;
  first_always_single: boolean;
  pirate_cargo_containers: [number, number];
  pirate_cargo_table: Array<{ commodity: string; weight: number }>;
  wreck_drop_ratio: number;
  disengage_distance_m: number;
  disengage_hold_s: number;
  container_pickup_radius_m: number;
  container_lifetime_s: number;
  jettison_speed_mps: number;
  jettison_repick_delay_s: number;
  signature: { normal: number; shield_off: number; afterburner: number; jump_charging: number };
}

export interface NavPointConfig {
  id: string;
  name_key: string;
  position_m: Vec3;
  /** 躍遷抵達時離導航點多遠 */
  arrival_distance_m: number;
}

export interface AsteroidFieldConfig {
  seed: number;
  count: number;
  center_m: Vec3;
  extent_m: number;
  clear_radius_m: number;
  radius_min_m: number;
  radius_max_m: number;
}

export interface SystemConfig {
  jump_arrival_speed_mps: number;
  nav_points: NavPointConfig[];
  /** 會撞上的小行星 */
  asteroid_fields: AsteroidFieldConfig[];
  /** 可直接穿過的小石塊 */
  rock_fields: AsteroidFieldConfig[];
  drift_cargo: {
    nav_id: string;
    containers: [number, number];
    radius_m: [number, number];
    table: Array<{ commodity: string; weight: number }>;
  };
}

export interface StationConfig {
  nav_id: string;
  safe_radius_m: number;
  hail_radius_m: number;
  combat_dock_radius_m: number;
  dock_duration_s: number;
  dock_max_speed_mps: number;
  dock_port_m: Vec3;
  launch_point_m: Vec3;
  launch_speed_mps: number;
  refuse_countdown_s: number;
  ram_fine_cr: number;
  ram_violations_to_wanted: number;
  wanted_clear_fine_cr: number;
  repair_price_ratio: number;
  days_per_landing: number;
  days_per_battle: number;
  parts: Array<{ center_m: Vec3; half_m: Vec3 }>;
}

/** 太空站停機坪場景；純外觀，模擬不使用 */
export interface HangarSceneConfig {
  max_fps: number;
  exposure: number;
  camera: { position_m: Vec3; look_at_m: Vec3; fov_deg: number; min_aspect: number };
  ship: { position_m: Vec3; yaw_deg: number };
  beacon: { period_s: number; min_ratio: number };
  sign_brightness: number;
  sign_brightness_hover: number;
  lights: {
    environment_ratio: number;
    ambient: number;
    key_candela: number;
    fill_candela: number;
    door_candela: number;
    background_ratio: number;
  };
  colors: { market: string; outfit: string; beacon: string; field: string };
  trim_tile_m: number;
  palette: ShipPalette;
}

export interface StartConfig {
  ship_id: string;
  money_cr: number;
  cargo: Record<string, number>;
}

export interface MarketConfig {
  step_days: number;
  step_change_ratio: number;
  mean_revert_ratio: number;
  max_drift_ratio: number;
  spread_ratio: number;
  outfit_trade_in_ratio: number;
  outfit_weapons: string[];
  outfit_equipment: Array<{ id: string; compartment: CompartmentId }>;
}

/** 練習用靶船的生成與繞圈巡航數值 */
export interface TargetPracticeConfig {
  spawn_distance_m: number;
  orbit: {
    radius_m: number;
    speed_ratio: number;
    vertical_amplitude_m: number;
    vertical_frequency_ratio: number;
  };
}

/** data/ship_gallery.json 的單艘設定（遊戲與展示頁共用） */
export interface ShipEntry {
  id: string;
  name: string;
  length_m: number;
  /** 細節貼圖重複一次涵蓋的長度；大船放大才不會密密麻麻 */
  trim_tile_m: number;
  palette: string;
  worn: boolean;
  seed: number;
  /** 一句話造型重點 */
  design: string;
}

export interface ShipGroup {
  id: string;
  name: string;
  ships: ShipEntry[];
}

/** 色票：名稱 → 色碼 */
export type ShipPalette = Readonly<Record<string, string>>;

export interface ShipGalleryConfig {
  palettes: Record<string, ShipPalette>;
  groups: ShipGroup[];
}

export interface GameDataBundle {
  ships: Record<string, ShipConfig>;
  ship_models: ShipGalleryConfig;
  weapons: Record<string, WeaponConfig>;
  equipment: EquipmentTable;
  power: PowerConfig;
  effects: EffectsConfig;
  target_practice: TargetPracticeConfig;
  collision: CollisionConfig;
  system: SystemConfig;
  commodities: CommoditiesConfig;
  behaviors: Record<string, BehaviorTable>;
  encounters: EncounterConfig;
  station: StationConfig;
  hangar: HangarSceneConfig;
  start: StartConfig;
  market: MarketConfig;
  load_classes: { classes: LoadClassConfig[] };
  strings: Record<string, string>;
}

/** 船艦控制輸入（每幀餵給 ShipSim，與鍵盤／手把／AI 完全解耦） */
export interface ShipControlInput {
  throttleAxis: number; // -1 (S) ~ +1 (W)
  yawAxis: number; // -1 (E 右轉) ~ +1 (Q 左轉)
  pitchAxis: number; // -1 (↑ 低頭) ~ +1 (↓ 抬頭)
  rollAxis: number; // -1 (D 右滾) ~ +1 (A 左滾)
  afterburner: boolean;
  firePrimary: boolean;
  toggleFlightAssistJustPressed: boolean;
  switchWeaponJustPressed: boolean;
}

export const IDLE_INPUT: Readonly<ShipControlInput> = {
  throttleAxis: 0,
  yawAxis: 0,
  pitchAxis: 0,
  rollAxis: 0,
  afterburner: false,
  firePrimary: false,
  toggleFlightAssistJustPressed: false,
  switchWeaponJustPressed: false,
};
