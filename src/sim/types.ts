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
  /** 受擊範圍（OBB）半尺寸，公尺 */
  hit_half_extents_m: Vec3;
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
  priority_modes: Record<string, string[]>;
}

export interface EffectsConfig {
  space_dust: {
    count: number;
    field_size_m: number;
    particle_size_m: number;
    color: [number, number, number];
  };
  reference_field: {
    seed: number;
    count: number;
    extent_m: number;
    size_min_m: number;
    size_max_m: number;
  };
}

/** 練習用靶船的生成與繞圈巡航數值 */
export interface TargetPracticeConfig {
  initial_spawn_distance_m: number;
  spawn_distance_m: number;
  orbit: {
    radius_m: number;
    speed_ratio: number;
    vertical_amplitude_m: number;
    vertical_frequency_ratio: number;
  };
}

export interface GameDataBundle {
  ships: Record<string, ShipConfig>;
  weapons: Record<string, WeaponConfig>;
  equipment: EquipmentTable;
  power: PowerConfig;
  effects: EffectsConfig;
  target_practice: TargetPracticeConfig;
}

/** 船艦控制輸入（每幀餵給 ShipSim，與鍵盤／手把／AI 完全解耦） */
export interface ShipControlInput {
  throttleAxis: number; // -1 (S) ~ +1 (W)
  yawAxis: number; // -1 (D 右轉) ~ +1 (A 左轉)
  pitchAxis: number; // -1 (↑ 低頭) ~ +1 (↓ 抬頭)
  rollAxis: number; // -1 (E 右滾) ~ +1 (Q 左滾)
  afterburner: boolean;
  firePrimary: boolean;
  toggleFlightAssistJustPressed: boolean;
  switchWeaponJustPressed: boolean;
}
