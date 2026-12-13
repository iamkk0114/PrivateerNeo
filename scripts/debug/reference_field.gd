# ReferenceField：除錯用的遠處參考物。在太空中隨機散布一批大小、灰階不同的方塊，
#                 讓你飛行時有東西可以對照速度、方向與轉向手感。
#
# 掛載方式：掛在 Main 底下的 ReferenceField (Node3D)，位置 0、0、0。不需要子節點。
# 依賴：DataDB 與 data/effects.json 的 reference_field（seed、count、extent_m、size_min_m、size_max_m）
# seed 固定，每次執行位置都一樣。
extends Node3D


func _ready() -> void:
	_generate()
	DataDB.data_reloaded.connect(_generate)


func _generate() -> void:
	for child in get_children():
		child.queue_free()

	var cfg: Dictionary = DataDB.get_effect("reference_field")
	var rng := RandomNumberGenerator.new()
	rng.seed = int(cfg.get("seed", 12345))
	var count: int = int(cfg.get("count", 150))
	var extent_m: float = float(cfg.get("extent_m", 3000.0))
	var size_min_m: float = float(cfg.get("size_min_m", 8.0))
	var size_max_m: float = float(cfg.get("size_max_m", 60.0))

	for i in count:
		var box := MeshInstance3D.new()
		var mesh := BoxMesh.new()
		mesh.size = Vector3(
			rng.randf_range(size_min_m, size_max_m),
			rng.randf_range(size_min_m, size_max_m),
			rng.randf_range(size_min_m, size_max_m))
		var material := StandardMaterial3D.new()
		var gray: float = rng.randf_range(0.35, 0.9)
		material.albedo_color = Color(gray, gray, gray)
		mesh.material = material
		box.mesh = mesh
		box.position = Vector3(
			rng.randf_range(-extent_m, extent_m),
			rng.randf_range(-extent_m, extent_m),
			rng.randf_range(-extent_m, extent_m))
		box.rotation = Vector3(
			rng.randf_range(0.0, TAU),
			rng.randf_range(0.0, TAU),
			rng.randf_range(0.0, TAU))
		add_child(box)
