# TargetShip：靶船。階段 0 用來測試武器；目前（3-1）只回報「哪一個分區被打到」。
# 之後會加上護盾、分區裝甲、爆炸（3-2～3-4）與移動（3-6）。
#
# 掛載方式：掛在 scenes/ships/target_ship.tscn 的根節點 TargetShip (Node3D)。
# 預期節點：
#   TargetShip (Node3D)       ← 本腳本
#   ├── Mesh (MeshInstance3D)  ← BoxMesh，換個顏色好和玩家船區分
#   ├── HitboxFront (Area3D)   ← 掛 scripts/systems/hitbox.gd，Zone = front
#   ├── HitboxPort (Area3D)    ← Zone = port
#   ├── HitboxStarboard (Area3D) ← Zone = starboard
#   └── HitboxAft (Area3D)     ← Zone = aft
#   （每個 Area3D 底下各有一個 CollisionShape3D，Shape 選 BoxShape3D）
# 船頭朝 -Z：front 在 -Z 端，aft 在 +Z 端，port 是左（-X），starboard 是右（+X）。
# 依賴：data/ships/<ship_id>.json（3-2 之後才會讀）。
class_name TargetShip
extends Node3D

## 要讀哪一艘船的數值（對應 data/ships/ 的檔內 "id"）。
@export var ship_id: String = "pirate_basic"

## 最近一次被打到的分區（除錯用）。
var last_hit_zone: String = ""


func _ready() -> void:
	add_to_group("target_ship")


## 由 Hitbox 呼叫：zone 分區被 weapon 打中。
func take_hit_zone(zone: String, weapon: Dictionary, _hit_position: Vector3) -> void:
	last_hit_zone = zone
	print_debug("靶船被命中：%s（武器 %s）" % [zone, weapon.get("name_key", "?")])
