# DamageModel：武器傷害對護盾與分區裝甲的計算（GDD 第五章第 1 節）。純計算，不綁任何節點，
# 玩家船與 NPC 船共用。傷害數字都來自 data/weapons.json 的那筆武器資料：
#   damage          單發基礎傷害
#   shield_pierce_ratio  直接穿透護盾、打到分區裝甲的比例（雷射 0，機砲 0.8）
#   shield_mult     對護盾的傷害倍率（雷射 1.5）
#   armor_mult      對裝甲的傷害倍率（雷射 0.5）
#
# 計算順序：
#   1. 穿透部分 = damage × pierce：直接打裝甲，裝甲扣 穿透部分 × armor_mult。
#   2. 其餘部分 = damage × (1 − pierce)：由護盾吸收，護盾扣 其餘部分 × shield_mult。
#   3. 護盾不夠吸收時，不夠的部分換算回基礎傷害，改打裝甲（× armor_mult）。
class_name DamageModel
extends RefCounted


## 回傳 { "shield": 新護盾值, "armor": 新裝甲值 }。裝甲與護盾不會低於 0。
static func apply_hit(weapon: Dictionary, shield: float, armor: float) -> Dictionary:
	var damage: float = float(weapon.get("damage", 0.0))
	var pierce: float = clampf(float(weapon.get("shield_pierce_ratio", 0.0)), 0.0, 1.0)
	var shield_mult: float = maxf(float(weapon.get("shield_mult", 1.0)), 0.001)
	var armor_mult: float = float(weapon.get("armor_mult", 1.0))

	var armor_damage: float = damage * pierce * armor_mult

	var shield_needed: float = damage * (1.0 - pierce) * shield_mult
	var absorbed: float = minf(shield_needed, shield)
	shield -= absorbed
	if shield_needed > absorbed:
		# 護盾已被打穿，剩下的傷害（換算回基礎傷害）打在裝甲上。
		armor_damage += (shield_needed - absorbed) / shield_mult * armor_mult

	return {
		"shield": maxf(shield, 0.0),
		"armor": maxf(armor - armor_damage, 0.0),
	}
