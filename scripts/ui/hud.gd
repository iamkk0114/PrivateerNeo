# HUD：玩家的平視顯示。目前只有電容條，之後會加護盾、武器等。
#
# 掛載方式：掛在 scenes/ui/hud.tscn 的根節點 HUD (CanvasLayer)。
# 預期節點：
#   HUD (CanvasLayer)           ← 本腳本
#   └── CapacitorBar (ProgressBar)  ← Max Value 設 100，Show Percentage 關閉
# 依賴：場景中有 "player_ship" 群組的玩家船，船底下有 PowerSystem 節點；
#       data/power.json 的 low_power_warning_ratio（電容低於這個比例時變紅）。
extends CanvasLayer

const NORMAL_COLOR := Color(0.35, 0.8, 1.0)
const WARNING_COLOR := Color(1.0, 0.25, 0.2)

@onready var _bar: ProgressBar = $CapacitorBar


func _process(_delta: float) -> void:
	var ship: Node = get_tree().get_first_node_in_group("player_ship")
	var power: PowerSystem = null
	if ship != null:
		power = ship.get_node_or_null("PowerSystem")
	if power == null:
		_bar.visible = false
		return
	_bar.visible = true

	var ratio: float = power.get_ratio()
	_bar.value = ratio * 100.0
	var warning_ratio: float = float(DataDB.get_power().get("low_power_warning_ratio", 0.2))
	# 顏色用 modulate 調整整條，先求簡單；之後正式美術再換成自訂樣式。
	_bar.modulate = WARNING_COLOR if ratio < warning_ratio else NORMAL_COLOR
