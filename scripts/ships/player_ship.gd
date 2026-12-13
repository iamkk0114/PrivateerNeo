# PlayerShip：玩家船。W/S 調整油門，船依油門加速到目標速度並沿船頭方向前進。
#
# 掛載方式：掛在 scenes/ships/player_ship.tscn 的根節點 PlayerShip (CharacterBody3D)。
# 預期節點：
#   PlayerShip (CharacterBody3D)  ← 本腳本
#   ├── Mesh (MeshInstance3D)
#   ├── Collision (CollisionShape3D)
#   └── Camera (Camera3D)
# 依賴：DataDB（自動載入）、data/ships/<ship_id>.json 的 flight 區段
#   max_speed_mps、accel_mps2、throttle_change_per_s
# 依賴的 Input Map 動作：throttle_up、throttle_down
#
# 座標：Godot 的「前方」是 -Z，所以船頭朝向本節點的 -Z 軸。
extends CharacterBody3D

## 要讀哪一艘船的數值（對應 data/ships/ 的檔內 "id"）。
@export var ship_id: String = "hauler_starter"

## 目前油門，0.0～1.0。
var throttle: float = 0.0
## 目前實際速度（公尺／秒）。
var speed_mps: float = 0.0

var _max_speed_mps: float = 0.0
var _accel_mps2: float = 0.0
var _throttle_change_per_s: float = 0.0


func _ready() -> void:
	_apply_data()


## 從 DataDB 讀取飛行數值。之後 1-7 會在 JSON 重新載入時再呼叫一次。
func _apply_data() -> void:
	var ship: Dictionary = DataDB.get_ship(ship_id)
	var flight: Dictionary = ship.get("flight", {})
	_max_speed_mps = float(flight.get("max_speed_mps", 0.0))
	_accel_mps2 = float(flight.get("accel_mps2", 0.0))
	_throttle_change_per_s = float(flight.get("throttle_change_per_s", 0.5))


func _physics_process(delta: float) -> void:
	# W 加油門、S 減油門；按住時油門連續增減。
	var throttle_axis: float = Input.get_axis("throttle_down", "throttle_up")
	throttle = clampf(throttle + throttle_axis * _throttle_change_per_s * delta, 0.0, 1.0)

	# 速度以固定加速度靠近「油門 × 最高速度」。
	var target_speed_mps: float = throttle * _max_speed_mps
	speed_mps = move_toward(speed_mps, target_speed_mps, _accel_mps2 * delta)

	# 沿船頭方向前進。
	velocity = -global_transform.basis.z * speed_mps
	move_and_slide()
