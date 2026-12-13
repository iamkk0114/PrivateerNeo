# PlayerShip：玩家船。W/S 調整油門，A/D 偏航、↑/↓ 俯仰、Q/E 翻滾。
#
# 掛載方式：掛在 scenes/ships/player_ship.tscn 的根節點 PlayerShip (CharacterBody3D)。
# 預期節點：
#   PlayerShip (CharacterBody3D)  ← 本腳本
#   ├── Mesh (MeshInstance3D)
#   ├── Collision (CollisionShape3D)
#   └── Camera (Camera3D)
# 依賴：DataDB（自動載入）、data/ships/<ship_id>.json 的 flight 區段
#   max_speed_mps、accel_mps2、throttle_change_per_s、turn_rate_dps、turn_ramp_s、
#   bank_max_deg、bank_smooth_per_s、assist_accel_mps2、
#   assist_recover_accel_mps2、assist_fine_range_mps
#   data/equipment.json 的 afterburner：max_speed_mult、accel_mult、turn_rate_mult（階段 0 視為已安裝）
# 依賴的 Input Map 動作：throttle_up、throttle_down、yaw_left、yaw_right、
#   pitch_up、pitch_down、roll_left、roll_right、toggle_flight_assist、afterburner（Shift）
#
# 座標：Godot 的「前方」是 -Z，所以船頭朝向本節點的 -Z 軸。
#
# 飛行輔助（慣性阻尼）的物理設定：
#   - 轉向靠機身多處成對的姿態噴嘴，只產生旋轉力矩，淨推力為 0，所以轉機頭不會改變速度與軌道。
#   - 輔助開：電腦消除「不在船頭方向的速度」，分兩段力道：
#       速度偏差小於 assist_fine_range_mps（平常轉彎）：慣性補償器即時修正，力道 assist_accel_mps2，手感像開車。
#       偏差大（例如全速倒退時重新開啟）：只能靠推進器慢慢修，力道 assist_recover_accel_mps2，需要數秒。
#   - 後燃器（按住 Shift）：最高速度、加速度提高，轉向變慢，每秒大量耗電；電容見底自動關閉，
#     放開 Shift 後才能再次啟動。關閉後超過最高速度的動量不會憑空消失：輔助開時以加速度慢慢降回，
#     輔助關時依慣性滑行（沒有阻力）。
#   - 輔助關（按 C）：主引擎熄火、油門歸 0，依慣性滑行；要加速需按 W 再點火，推力沿船頭方向。
extends CharacterBody3D

## 要讀哪一艘船的數值（對應 data/ships/ 的檔內 "id"）。
@export var ship_id: String = "hauler_starter"

## 目前油門，0.0～1.0。
var throttle: float = 0.0
## 目前實際速度（公尺／秒）。
var speed_mps: float = 0.0
## 飛行輔助（慣性阻尼）。開：速度永遠沿船頭方向，像開車；關：保留動量，可以甩尾與側滑。
var flight_assist: bool = true
## 後燃器目前是否啟動（按住 Shift 且電容未見底）。
var afterburner_active: bool = false

var _max_speed_mps: float = 0.0
var _accel_mps2: float = 0.0
var _throttle_change_per_s: float = 0.0
var _turn_rate_dps: float = 0.0
var _turn_ramp_s: float = 0.4
# 飛行輔助（慣性阻尼）每秒最多能改變多少速度向量。越大，輔助開啟時速度越快對齊船頭。
var _assist_accel_mps2: float = 300.0
# 速度偏差很大時（例如全速倒退再重開輔助），只能用推進器慢慢修正的力道，以及切換兩段力道的偏差門檻。
var _assist_recover_accel_mps2: float = 100.0
var _assist_fine_range_mps: float = 60.0

# 三個轉軸目前的「轉向強度」，-1.0～1.0。按住時逐步靠近 ±1，放開時逐步回到 0。
var _yaw: float = 0.0
var _pitch: float = 0.0
var _roll: float = 0.0

# 轉彎時機身的視覺傾斜（只傾斜 Mesh，不影響實際飛行方向與攝影機）。
var _bank_max_deg: float = 0.0
var _bank_smooth_per_s: float = 6.0
var _bank_deg: float = 0.0
@onready var _mesh: Node3D = get_node_or_null("Mesh")
# 電力系統（子節點 PowerSystem）。沒有這個節點時不計耗電。
@onready var _power: PowerSystem = get_node_or_null("PowerSystem")
var _assist_recover_energy_e_per_mps: float = 0.0
# 後燃器倍率（讀自 equipment.json 的 afterburner）。
var _ab_max_speed_mult: float = 1.0
var _ab_accel_mult: float = 1.0
var _ab_turn_rate_mult: float = 1.0
# 電容見底後鎖住後燃器，必須放開按鍵才會解鎖，避免電容在零附近一直抖動啟停。
var _ab_locked: bool = false


func _ready() -> void:
	# 加入群組，讓除錯覆蓋層等不相關的節點能找到玩家船，不必在編輯器接線。
	add_to_group("player_ship")
	_apply_data()
	# JSON 重新讀取（R）後，重新套用飛行數值。
	DataDB.data_reloaded.connect(_apply_data)


## 從 DataDB 讀取飛行數值。啟動時與 JSON 重新讀取後都會呼叫。
func _apply_data() -> void:
	var ship: Dictionary = DataDB.get_ship(ship_id)
	var flight: Dictionary = ship.get("flight", {})
	_max_speed_mps = float(flight.get("max_speed_mps", 0.0))
	_accel_mps2 = float(flight.get("accel_mps2", 0.0))
	_throttle_change_per_s = float(flight.get("throttle_change_per_s", 0.5))
	_turn_rate_dps = float(flight.get("turn_rate_dps", 0.0))
	_turn_ramp_s = maxf(float(flight.get("turn_ramp_s", 0.4)), 0.01)
	_assist_accel_mps2 = float(flight.get("assist_accel_mps2", 300.0))
	_assist_recover_accel_mps2 = float(flight.get("assist_recover_accel_mps2", 100.0))
	_assist_fine_range_mps = float(flight.get("assist_fine_range_mps", 60.0))
	_assist_recover_energy_e_per_mps = float(DataDB.get_power().get("assist_recover_energy_e_per_mps", 0.0))
	var ab: Dictionary = DataDB.get_equipment("afterburner")
	_ab_max_speed_mult = float(ab.get("max_speed_mult", 1.0))
	_ab_accel_mult = float(ab.get("accel_mult", 1.0))
	_ab_turn_rate_mult = float(ab.get("turn_rate_mult", 1.0))
	_bank_max_deg = float(flight.get("bank_max_deg", 0.0))
	_bank_smooth_per_s = float(flight.get("bank_smooth_per_s", 6.0))


## 切換飛行輔助。重新開啟時，油門回到「目前沿船頭方向的分速度」，
## 之後由慣性阻尼以有限的加速度把速度向量拉向船頭，不會瞬間翻轉。
func set_flight_assist(enabled: bool) -> void:
	if enabled == flight_assist:
		return
	flight_assist = enabled
	if enabled:
		speed_mps = maxf(velocity.dot(-global_transform.basis.z), 0.0)
		if _max_speed_mps > 0.0:
			throttle = clampf(speed_mps / _max_speed_mps, 0.0, 1.0)
	else:
		# 主引擎熄火：油門歸 0，之後只靠慣性移動。
		throttle = 0.0
	print_debug("飛行輔助：%s" % ("開" if flight_assist else "關"))


func _physics_process(delta: float) -> void:
	if Input.is_action_just_pressed("toggle_flight_assist"):
		set_flight_assist(not flight_assist)

	# 後燃器：按住 Shift 啟動；電容見底就自動關閉並鎖住，放開 Shift 才解鎖。
	var ab_wanted: bool = Input.is_action_pressed("afterburner")
	if not ab_wanted:
		_ab_locked = false
	afterburner_active = ab_wanted and not _ab_locked
	if afterburner_active and _power != null and _power.capacitor_e <= 0.5:
		_ab_locked = true
		afterburner_active = false
	var max_speed_mps: float = _max_speed_mps * (_ab_max_speed_mult if afterburner_active else 1.0)
	var accel_mps2: float = _accel_mps2 * (_ab_accel_mult if afterburner_active else 1.0)
	var turn_rate_dps: float = _turn_rate_dps * (_ab_turn_rate_mult if afterburner_active else 1.0)

	# W 加油門、S 減油門；按住時油門連續增減。
	var throttle_axis: float = Input.get_axis("throttle_down", "throttle_up")
	throttle = clampf(throttle + throttle_axis * _throttle_change_per_s * delta, 0.0, 1.0)


	# 轉向：短按只轉一點點，長按越轉越快，約 turn_ramp_s 秒達到全速（GDD 第十二章）。
	# 俯仰：↓ 是抬頭（pitch_up）、↑ 是低頭（pitch_down），比照飛行模擬慣例。
	var ramp_step: float = delta / _turn_ramp_s
	_yaw = move_toward(_yaw, Input.get_axis("yaw_right", "yaw_left"), ramp_step)
	_pitch = move_toward(_pitch, Input.get_axis("pitch_down", "pitch_up"), ramp_step)
	_roll = move_toward(_roll, Input.get_axis("roll_right", "roll_left"), ramp_step)

	var turn_step: float = deg_to_rad(turn_rate_dps) * delta
	rotate_object_local(Vector3.UP, _yaw * turn_step)
	rotate_object_local(Vector3.RIGHT, _pitch * turn_step)
	rotate_object_local(Vector3.BACK, _roll * turn_step)
	# 連續旋轉會累積微小誤差，每幀重新整理一次，避免船體慢慢變形。
	transform = transform.orthonormalized()

	# 轉彎傾斜：向左轉時機身向左傾（左翼下沉），傾斜角度跟著轉向強度，並平滑追上目標角度。
	if _mesh != null:
		var target_bank_deg: float = _yaw * _bank_max_deg
		_bank_deg = lerpf(_bank_deg, target_bank_deg, 1.0 - exp(-_bank_smooth_per_s * delta))
		_mesh.rotation.z = deg_to_rad(_bank_deg)

	var forward: Vector3 = -global_transform.basis.z
	var engine_busy: bool = false  # 這一幀引擎是否在加速（影響耗電）
	if flight_assist:
		# 輔助開：目標速度以固定加速度靠近「油門 × 最高速度」，方向永遠指向船頭；
		# 實際速度向量再以有限的力道追上目標：偏差小用強力補償，偏差大只能慢慢修，所以不會瞬間翻轉。
		# 後燃器啟動時不看油門，直接衝向加成後的最高速度；放開後 target 掉回油門對應的速度，超速部分以加速度慢慢降回。
		var target_speed_mps: float = max_speed_mps if afterburner_active else throttle * max_speed_mps
		speed_mps = move_toward(speed_mps, target_speed_mps, accel_mps2 * delta)
		var desired_velocity: Vector3 = forward * speed_mps
		var error_mps: float = (desired_velocity - velocity).length()
		var recovering: bool = error_mps > _assist_fine_range_mps
		var authority_mps2: float = _assist_recover_accel_mps2 if recovering else _assist_accel_mps2
		var step_mps: float = authority_mps2 * delta
		# 大幅偏差的修正要耗電：電量不夠時，修正力道按比例降低。
		if recovering and _power != null and _assist_recover_energy_e_per_mps > 0.0:
			var cost_e: float = minf(step_mps, error_mps) * _assist_recover_energy_e_per_mps
			step_mps *= _power.consume_available(cost_e) / cost_e
		velocity = velocity.move_toward(desired_velocity, step_mps)
		engine_busy = absf(target_speed_mps - speed_mps) > 0.5
	else:
		# 輔助關：油門變成主引擎推力大小，只沿船頭方向加速；沒有阻力，不推就一直滑行。
		# 後燃器啟動時不看油門，全力沿船頭推進。推力只會把速度加到上限，不會把已有的超速動量削掉。
		engine_busy = throttle > 0.0 or afterburner_active
		var thrust_scale: float = 1.0 if afterburner_active else throttle
		var old_speed_mps: float = velocity.length()
		velocity += forward * (thrust_scale * accel_mps2 * delta)
		if velocity.length() > maxf(max_speed_mps, old_speed_mps):
			velocity = velocity.normalized() * maxf(max_speed_mps, old_speed_mps)
		speed_mps = maxf(velocity.dot(forward), 0.0)
	# 引擎在加速或急轉時全力運轉，耗電較多。
	if _power != null:
		var turning_hard: bool = maxf(maxf(absf(_yaw), absf(_pitch)), absf(_roll)) > 0.5
		_power.engine_full = engine_busy or turning_hard
		_power.afterburner_active = afterburner_active
	move_and_slide()
