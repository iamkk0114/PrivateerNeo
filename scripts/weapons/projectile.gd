# Projectile：直線飛行的彈體（雷射光束、機砲彈共用）。
#
# 掛載方式：掛在 scenes/weapons/laser_bolt.tscn 的根節點 LaserBolt (Node3D)。
# 預期節點：
#   LaserBolt (Node3D)          ← 本腳本
#   └── Mesh (MeshInstance3D)   ← 拉長的方塊，長邊沿 Z 軸（彈頭朝 -Z）
# 不需要碰撞節點：每個物理幀用「射線」檢查上一幀到這一幀的路徑，
# 高速彈體（1500 m/s）也不會穿過薄的目標。
#
# 由 WeaponMount 生成後呼叫 launch()。速度 = 砲口朝向 × 彈速 + 發射當下的船速（彈體繼承船速，物理上才合理）。
# 命中時：若被擊中的物體有 take_hit(weapon: Dictionary, hit_position: Vector3) 方法就呼叫它（第 3 部分靶船會實作），然後消失。
# 超過 range_m 的飛行距離也會消失。
class_name Projectile
extends Node3D

var _velocity: Vector3 = Vector3.ZERO
var _life_s: float = 0.0
var _weapon: Dictionary = {}
var _shooter: CollisionObject3D = null


## 必須在加入場景樹並設好 global_transform 之後呼叫。
func launch(weapon: Dictionary, ship_velocity: Vector3, shooter: CollisionObject3D) -> void:
	_weapon = weapon
	_shooter = shooter
	var speed_mps: float = float(weapon.get("projectile_speed_mps", 1.0))
	_velocity = -global_transform.basis.z * speed_mps + ship_velocity
	_life_s = float(weapon.get("range_m", 0.0)) / maxf(speed_mps, 0.001)


func _physics_process(delta: float) -> void:
	_life_s -= delta
	if _life_s <= 0.0:
		queue_free()
		return

	var from: Vector3 = global_position
	var to: Vector3 = from + _velocity * delta
	var query := PhysicsRayQueryParameters3D.create(from, to)
	# 船艦的受擊分區是 Area3D（Hitbox），射線要同時偵測 Area 與實體。
	query.collide_with_areas = true
	if _shooter != null:
		query.exclude = [_shooter.get_rid()]
	var hit: Dictionary = get_world_3d().direct_space_state.intersect_ray(query)
	if not hit.is_empty():
		var collider: Object = hit["collider"]
		if collider != null and collider.has_method("take_hit"):
			collider.take_hit(_weapon, hit["position"])
		queue_free()
		return

	global_position = to
