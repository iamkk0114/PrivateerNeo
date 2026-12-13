# Hitbox：船艦的受擊分區。彈體（projectile.gd）的射線打到它時呼叫 take_hit()，
# 它再把「哪一區被打、用什麼武器」轉交給所屬的船。玩家船與 NPC 船共用。
#
# 掛載方式：掛在 Area3D 節點上，Area3D 要是船艦根節點的「直接子節點」，底下放 CollisionShape3D。
# 預期節點（以靶船為例）：
#   TargetShip (Node3D)       ← 掛 target_ship.gd，需有 take_hit_zone(zone, weapon, hit_position) 方法
#   └── HitboxFront (Area3D)  ← 掛本腳本，檢查器的 Zone 選 front
#       └── CollisionShape3D  ← Shape 選 BoxShape3D
# 分區名稱對應 data/ships/*.json 的 compartments[].id：front／port／starboard／aft。
class_name Hitbox
extends Area3D

## 這個受擊箱代表哪一個分區。
@export_enum("front", "port", "starboard", "aft") var zone: String = "front"


## 由彈體呼叫。weapon 是 data/weapons.json 的那筆武器資料。
func take_hit(weapon: Dictionary, hit_position: Vector3) -> void:
	var ship: Node = get_parent()
	if ship != null and ship.has_method("take_hit_zone"):
		ship.take_hit_zone(zone, weapon, hit_position)
