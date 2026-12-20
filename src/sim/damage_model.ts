import { clamp } from './math.ts';
import type { WeaponConfig } from './types.ts';

export interface DamageResult {
  shield: number;
  armor: number;
  shieldDamageDealt: number;
  armorDamageDealt: number;
}

/**
 * DamageModel：武器傷害對護盾與分區裝甲的計算（移植自 scripts/systems/damage_model.gd）。
 * 對應 GDD 第五章第 1 節：
 * 1. 穿透部分 = damage * pierce：直接作用於命中分區裝甲（× armor_mult）。
 * 2. 其餘部分 = damage * (1 - pierce)：優先由護盾吸收（× shield_mult）。
 * 3. 護盾不足吸收時，剩餘量換算回基礎傷害再轉打裝甲（× armor_mult）。
 */
export function applyWeaponHit(weapon: WeaponConfig, shield: number, armor: number): DamageResult {
  const damage = weapon.damage;
  const pierce = clamp(weapon.shield_pierce_ratio, 0, 1);
  const shieldMult = Math.max(weapon.shield_mult, 0.001);
  const armorMult = weapon.armor_mult;

  let armorDamage = damage * pierce * armorMult;

  const shieldNeeded = damage * (1.0 - pierce) * shieldMult;
  const absorbed = Math.min(shieldNeeded, shield);
  const nextShield = Math.max(shield - absorbed, 0);

  if (shieldNeeded > absorbed) {
    armorDamage += ((shieldNeeded - absorbed) / shieldMult) * armorMult;
  }

  const nextArmor = Math.max(armor - armorDamage, 0);

  return {
    shield: nextShield,
    armor: nextArmor,
    shieldDamageDealt: shield - nextShield,
    armorDamageDealt: armor - nextArmor,
  };
}
