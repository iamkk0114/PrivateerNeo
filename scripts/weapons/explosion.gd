# Explosion：一次性爆炸特效。生成後自己播放粒子，播完自動移除。
#
# 掛載方式：掛在 scenes/weapons/explosion.tscn 的根節點 Explosion (Node3D)。
# 預期節點：
#   Explosion (Node3D)            ← 本腳本
#   └── Particles (GPUParticles3D) ← One Shot 開啟、Emitting 關閉（腳本會在 _ready 啟動）、發光材質
extends Node3D

@onready var _particles: GPUParticles3D = $Particles


func _ready() -> void:
	_particles.one_shot = true
	_particles.restart()
	_particles.emitting = true
	# 粒子壽命加一點餘裕後移除（不依賴 finished 訊號，避免版本差異）。
	var life_s: float = _particles.lifetime / maxf(_particles.speed_scale, 0.01) + 0.5
	await get_tree().create_timer(life_s).timeout
	queue_free()
