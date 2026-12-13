# TargetShip：靶船。階段 0 用來測試武器：受擊時依 DamageModel 扣護盾與命中分區的裝甲（3-2）。
# 護盾受擊後延遲一段時間開始回充（3-3）。任一分區裝甲歸零即擊毀（暫定，GDD 未明寫），生成爆炸並移除（3-4）。
# 之後會加上移動（3-6）。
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
# 依賴：data/ships/<ship_id>.json 的 shield_max 與 compartments[].id／armor，
#   以及該船裝備（equipment.json）的 regen_points_per_s、regen_delay_s（護盾產生器）。
# 階段 0 靶船不計電力，回充不耗電。
# 擊毀時生成檢查器指定的 Explosion Scene（scenes/weapons/explosion.tscn）。
# 除錯覆蓋層會顯示最近一艘靶船的護盾與四區裝甲。
class_name TargetShip
extends Node3D

## 被擊毀時發出，參數是這艘靶船。
signal ship_destroyed(ship: TargetShip)

## 擊毀時生成的爆炸場景（根節點掛 explosion.gd）。
@export var explosion_scene: PackedScene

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

var _destroyed: bool = false
var _regen_per_s: float = 0.0
var _regen_delay_s: float = 0.0
var _since_hit_s: float = 0.0


func _ready() -> void:
	add_to_group("target_ship")
	_load_data()
	DataDB.data_reloaded.connect(_load_regen_data)


## 從 DataDB 讀取護盾與裝甲，並補滿。
func _load_data() -> void:
	var data: Dictionary = DataDB.get_ship(ship_id)
	shield_max = float(data.get("shield_max", 0.0))
	shield = shield_max
	for compartment: Dictionary in data.get("compartments", []):
		var id: String = String(compartment.get("id", ""))
		armor[id] = float(compartment.get("armor", 0.0))
		armor_max[id] = float(compartment.get("armor", 0.0))
	_load_regen_data()


## 讀取護盾回充數值：把船上所有裝備的回充速度加總，延遲取最大值。JSON 重新讀取（R）後也會再呼叫。
func _load_regen_data() -> void:
	_regen_per_s = 0.0
	_regen_delay_s = 0.0
	for compartment: Dictionary in DataDB.get_ship(ship_id).get("compartments", []):
		for equipment_id: String in compartment.get("equipment", []):
			var equipment: Dictionary = DataDB.get_equipment(equipment_id)
			_regen_per_s += float(equipment.get("regen_points_per_s", 0.0))
			_regen_delay_s = maxf(_regen_delay_s, float(equipment.get("regen_delay_s", 0.0)))


func _physics_process(delta: float) -> void:
	_since_hit_s += delta
	if _since_hit_s >= _regen_delay_s and shield < shield_max:
		shield = minf(shield + _regen_per_s * delta, shield_max)


## 由 Hitbox 呼叫：zone 分區被 weapon 打中。
func take_hit_zone(zone: String, weapon: Dictionary, _hit_position: Vector3) -> void:
	if _destroyed:
		return
	last_hit_zone = zone
	_since_hit_s = 0.0
	var result: Dictionary = DamageModel.apply_hit(weapon, shield, float(armor.get(zone, 0.0)))
	shield = result["shield"]
	armor[zone] = result["armor"]
	# 暫定：任一分區裝甲歸零即擊毀。
	if float(armor[zone]) <= 0.0:
		_destroy()


func _destroy() -> void:
	_destroyed = true
	if explosion_scene != null:
		var explosion: Node3D = explosion_scene.instantiate() as Node3D
		get_tree().current_scene.add_child(explosion)
		explosion.global_position = global_position
	else:
		push_warning("TargetShip：請在檢查器指定 Explosion Scene")
	ship_destroyed.emit(self)
	queue_free()
