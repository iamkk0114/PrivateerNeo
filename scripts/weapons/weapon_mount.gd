# WeaponMount：武器掛點。按住 fire_primary（空白鍵）連射，按 switch_weapon（F）切換雷射／機砲。
# 依射速冷卻，每發從電容扣電；有彈倉的武器（機砲）每發另扣一發彈藥。
#
# 掛載方式：掛在 PlayerShip 底下的 WeaponMount (Node)。
# 預期節點：
#   PlayerShip (CharacterBody3D)
#   ├── Muzzle1 (Marker3D)   ← 砲口，名稱必須以 "Muzzle" 開頭，-Z 方向就是射擊方向
#   ├── Muzzle2 (Marker3D)
#   ├── PowerSystem (Node)
#   └── WeaponMount (Node)   ← 本腳本；檢查器指定 Bolt Scene（雷射彈）與 Alt Bolt Scene（機砲彈）
# 依賴：data/weapons.json 中 weapon_id、alt_weapon_id 那兩筆
#   （shots_per_s、energy_per_shot_e、projectile_speed_mps、range_m；機砲另有 magazine_rounds）。
# 每個砲口每次開火各射一發、各扣一次電、各扣一發彈藥。
# 電量或彈藥不足的砲口不開火（不扣電）。
class_name WeaponMount
extends Node

## 切換時的武器 0：預設雷射。
@export var weapon_id: String = "laser_t1"
## 彈體場景（武器 0，根節點要掛 projectile.gd）。
@export var bolt_scene: PackedScene
## 切換時的武器 1：預設機砲。
@export var alt_weapon_id: String = "autocannon_small"
## 彈體場景（武器 1）。
@export var alt_bolt_scene: PackedScene

## 目前選用的武器 ID。
var current_weapon_id: String = ""

var _cooldown_s: float = 0.0
var _muzzles: Array[Marker3D] = []
var _ship: CollisionObject3D = null
var _power: PowerSystem = null
var _ammo: Dictionary = {}  # weapon_id -> 剩餘彈藥（只記錄有彈倉的武器）


func _ready() -> void:
	current_weapon_id = weapon_id
	_ship = get_parent() as CollisionObject3D
	if _ship == null:
		push_warning("WeaponMount 必須掛在 PlayerShip（CharacterBody3D）底下")
		return
	_power = _ship.get_node_or_null("PowerSystem") as PowerSystem
	for child: Node in _ship.get_children():
		if child is Marker3D and child.name.begins_with("Muzzle"):
			_muzzles.append(child as Marker3D)
	if _muzzles.is_empty():
		push_warning("WeaponMount：PlayerShip 底下找不到名稱以 Muzzle 開頭的 Marker3D")
	if bolt_scene == null or alt_bolt_scene == null:
		push_warning("WeaponMount：請在檢查器指定 Bolt Scene 與 Alt Bolt Scene")
	for id: String in [weapon_id, alt_weapon_id]:
		var data: Dictionary = DataDB.get_weapon(id)
		if data.has("magazine_rounds"):
			_ammo[id] = int(data["magazine_rounds"])


## 目前武器的剩餘彈藥；沒有彈倉的武器（雷射）回傳 -1。
func get_ammo() -> int:
	return int(_ammo.get(current_weapon_id, -1))


## 目前武器的名稱翻譯鍵（name_key）。
func get_weapon_name_key() -> String:
	return String(DataDB.get_weapon(current_weapon_id).get("name_key", current_weapon_id))


func _physics_process(delta: float) -> void:
	_cooldown_s = maxf(_cooldown_s - delta, 0.0)
	if _ship == null:
		return

	if Input.is_action_just_pressed("switch_weapon"):
		current_weapon_id = alt_weapon_id if current_weapon_id == weapon_id else weapon_id

	if _cooldown_s > 0.0 or not Input.is_action_pressed("fire_primary"):
		return

	var scene: PackedScene = bolt_scene if current_weapon_id == weapon_id else alt_bolt_scene
	var weapon: Dictionary = DataDB.get_weapon(current_weapon_id)
	if scene == null or weapon.is_empty():
		return
	var shots_per_s: float = float(weapon.get("shots_per_s", 1.0))
	var energy_e: float = float(weapon.get("energy_per_shot_e", 0.0))

	var fired: bool = false
	for muzzle: Marker3D in _muzzles:
		if _ammo.has(current_weapon_id) and int(_ammo[current_weapon_id]) <= 0:
			break
		if _power != null and not _power.try_consume(energy_e):
			continue
		if _ammo.has(current_weapon_id):
			_ammo[current_weapon_id] = int(_ammo[current_weapon_id]) - 1
		_spawn_bolt(scene, muzzle, weapon)
		fired = true
	# 沒射出去（電不夠或沒彈藥）就不進入冷卻，下一幀再試
	if fired:
		_cooldown_s += 1.0 / maxf(shots_per_s, 0.001)


func _spawn_bolt(scene: PackedScene, muzzle: Marker3D, weapon: Dictionary) -> void:
	var bolt: Projectile = scene.instantiate() as Projectile
	if bolt == null:
		push_warning("WeaponMount：彈體場景的根節點沒有掛 projectile.gd")
		return
	get_tree().current_scene.add_child(bolt)
	bolt.global_transform = muzzle.global_transform
	bolt.launch(weapon, _ship.get("velocity") as Vector3, _ship)
