# TargetShip：靶船。階段 0 用來測試武器：受擊時依 DamageModel 扣護盾與命中分區的裝甲（3-2）。
# 之後會加上護盾回充、爆炸（3-3～3-4）與移動（3-6）。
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
# 依賴：data/ships/<ship_id>.json 的 shield_max 與 compartments[].id／armor。
# 除錯覆蓋層會顯示最近一艘靶船的護盾與四區裝甲。
class_name TargetShip
extends Node3D

## 要讀哪一艘船的數值（對應 data/ships/ 的檔內 "id"）。
@export var ship_id: String = "pirate_basic"

## 最近一次被打到的分區（除錯用）。
var last_hit_zone: String = ""
## 目前護盾與上限。
var shield: float = 0.0
var shield_max: float = 0.0
## 各分區目前裝甲與上限，key 是分區 id（front／port／starboard／aft）。
var armor: Dictionary = {}
var armor_max: Dictionary = {}


func _ready() -> void:
	add_to_group("target_ship")
	_load_data()


## 從 DataDB 讀取護盾與裝甲，並補滿。
func _load_data() -> void:
	var data: Dictionary = DataDB.get_ship(ship_id)
	shield_max = float(data.get("shield_max", 0.0))
	shield = shield_max
	for compartment: Dictionary in data.get("compartments", []):
		var id: String = String(compartment.get("id", ""))
		armor[id] = float(compartment.get("armor", 0.0))
		armor_max[id] = float(compartment.get("armor", 0.0))


## 由 Hitbox 呼叫：zone 分區被 weapon 打中。
func take_hit_zone(zone: String, weapon: Dictionary, _hit_position: Vector3) -> void:
	last_hit_zone = zone
	var result: Dictionary = DamageModel.apply_hit(weapon, shield, float(armor.get(zone, 0.0)))
	shield = result["shield"]
	armor[zone] = result["armor"]
