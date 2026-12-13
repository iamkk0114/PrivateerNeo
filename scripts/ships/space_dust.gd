# SpaceDust：太空微塵。船附近漂浮的小光點，固定在世界座標，船飛過去才看得出速度與方向。
#
# 掛載方式：掛在 PlayerShip 底下的 SpaceDust (Node3D)。不需要設定任何子節點，
#           腳本會自己建立 MultiMeshInstance3D。
# 依賴：DataDB 與 data/effects.json 的 space_dust（count、field_size_m、particle_size_m、color）
#
# 做法：在邊長 field_size_m 的立方體裡放固定數量的微塵，立方體永遠以船為中心，
#       船移動時超出邊界的微塵會從另一側繞回來，所以不管飛多遠周圍都有微塵。
extends Node3D

var _ship: Node3D
var _instance: MultiMeshInstance3D
var _multimesh: MultiMesh
var _offsets: PackedVector3Array = PackedVector3Array()
var _count: int = 0
var _field_size_m: float = 1.0


func _ready() -> void:
	# 先記住船（上一層節點）。開了 top_level 之後 get_parent_node_3d() 會回傳 null，所以要用 get_parent()。
	_ship = get_parent() as Node3D
	if _ship == null:
		push_error("SpaceDust 必須放在 PlayerShip 底下（上一層要是 Node3D）。")
		set_process(false)
		return
	# top_level：不跟著船旋轉或移動，微塵位置直接用世界座標計算。
	top_level = true
	global_transform = Transform3D.IDENTITY
	_build()
	DataDB.data_reloaded.connect(_build)


func _build() -> void:
	var cfg: Dictionary = DataDB.get_effect("space_dust")
	_count = int(cfg.get("count", 500))
	_field_size_m = maxf(float(cfg.get("field_size_m", 240.0)), 1.0)
	var particle_size_m: float = float(cfg.get("particle_size_m", 0.5))
	var color_array: Array = cfg.get("color", [0.8, 0.9, 1.0])
	var color := Color(float(color_array[0]), float(color_array[1]), float(color_array[2]))

	var mesh := BoxMesh.new()
	mesh.size = Vector3.ONE * particle_size_m
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.albedo_color = color
	mesh.material = material

	_multimesh = MultiMesh.new()
	_multimesh.transform_format = MultiMesh.TRANSFORM_3D
	_multimesh.mesh = mesh
	_multimesh.instance_count = _count

	if _instance == null:
		_instance = MultiMeshInstance3D.new()
		add_child(_instance)
	_instance.multimesh = _multimesh

	var rng := RandomNumberGenerator.new()
	rng.seed = 1
	_offsets.resize(_count)
	for i in _count:
		_offsets[i] = Vector3(
			rng.randf_range(0.0, _field_size_m),
			rng.randf_range(0.0, _field_size_m),
			rng.randf_range(0.0, _field_size_m))


func _process(_delta: float) -> void:
	var center: Vector3 = _ship.global_position
	var half := Vector3.ONE * (_field_size_m * 0.5)
	for i in _count:
		var rel: Vector3 = _offsets[i] - center
		rel = Vector3(
			posmod(rel.x, _field_size_m),
			posmod(rel.y, _field_size_m),
			posmod(rel.z, _field_size_m)) - half
		_multimesh.set_instance_transform(i, Transform3D(Basis.IDENTITY, center + rel))
	# 微塵的位置每幀都在變，包圍盒跟著船移動，避免被誤判在畫面外而被裁掉。
	_instance.custom_aabb = AABB(center - half, half * 2.0)
