# WeaponMount：武器掛點。按住 fire_primary（空白鍵）連射，依射速冷卻，每發從電容扣電。
#
# 掛載方式：掛在 PlayerShip 底下的 WeaponMount (Node)。
# 預期節點：
#   PlayerShip (CharacterBody3D)
#   ├── Muzzle1 (Marker3D)   ← 砲口，名稱必須以 "Muzzle" 開頭，-Z 方向就是射擊方向
#   ├── Muzzle2 (Marker3D)
#   ├── PowerSystem (Node)
#   └── WeaponMount (Node)   ← 本腳本；在檢查器把 Bolt Scene 指定為 laser_bolt.tscn
# 依賴：data/weapons.json 的 weapon_id 那一筆（shots_per_s、energy_per_shot_e、projectile_speed_mps、range_m）。
# 每個砲口每次開火各射一發、各扣一次電（兩門雷射 = 每秒 2 × 4 × 7 = 56 E）。
# 電量不足一發時該砲口不開火（不扣電）。
class_name WeaponMount
extends Node

## 目前使用的武器 ID（對應 data/weapons.json）。
@export var weapon_id: String = "laser_t1"
## 彈體場景（根節點要掛 projectile.gd）。
@export var bolt_scene: PackedScene

var _cooldown_s: float = 0.0
var _muzzles: Array[Marker3D] = []
var _ship: CollisionObject3D = null
var _power: PowerSystem = null


func _ready() -> void:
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
	if bolt_scene == null:
		push_warning("WeaponMount：請在檢查器指定 Bolt Scene")


func _physics_process(delta: float) -> void:
	_cooldown_s = maxf(_cooldown_s - delta, 0.0)
	if _ship == null or bolt_scene == null:
		return
	if _cooldown_s > 0.0 or not Input.is_action_pressed("fire_primary"):
		return

	var weapon: Dictionary = DataDB.get_weapon(weapon_id)
	if weapon.is_empty():
		return
	var shots_per_s: float = float(weapon.get("shots_per_s", 1.0))
	var energy_e: float = float(weapon.get("energy_per_shot_e", 0.0))

	var fired: bool = false
	for muzzle: Marker3D in _muzzles:
		if _power != null and not _power.try_consume(energy_e):
			continue
		_spawn_bolt(muzzle, weapon)
		fired = true
	# 沒射出去（電不夠）就不進入冷卻，下一幀再試
	if fired:
		_cooldown_s += 1.0 / maxf(shots_per_s, 0.001)


func _spawn_bolt(muzzle: Marker3D, weapon: Dictionary) -> void:
	var bolt: Projectile = bolt_scene.instantiate() as Projectile
	if bolt == null:
		push_warning("WeaponMount：Bolt Scene 的根節點沒有掛 projectile.gd")
		return
	get_tree().current_scene.add_child(bolt)
	bolt.global_transform = muzzle.global_transform
	bolt.launch(weapon, _ship.get("velocity") as Vector3, _ship)
