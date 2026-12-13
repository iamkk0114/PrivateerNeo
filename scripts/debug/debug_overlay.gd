# DebugOverlay：除錯覆蓋層。在畫面左上角即時顯示速度、油門、飛行輔助與 FPS。
#
# 掛載方式：掛在 scenes/debug/debug_overlay.tscn 的根節點 DebugOverlay (CanvasLayer)。
# 預期節點：
#   DebugOverlay (CanvasLayer)  ← 本腳本
#   └── Label (Label)           ← 顯示文字
# 依賴：場景中有加入 "player_ship" 群組的玩家船（player_ship.gd 會自己加入）。
#
# 這是開發用的除錯文字，直接寫中文，不走翻譯表；正式 HUD 之後會用翻譯鍵。
extends CanvasLayer

@onready var _label: Label = $Label


func _process(_delta: float) -> void:
	var ship: Node = get_tree().get_first_node_in_group("player_ship")
	if ship == null:
		_label.text = "（找不到玩家船）"
		return
	var assist_text: String = "開" if ship.flight_assist else "關"
	var power_text: String = "（無）"
	var power: PowerSystem = ship.get_node_or_null("PowerSystem")
	if power != null:
		power_text = "%d / %d E  （反應爐 %d E/s）" % [
			roundi(power.capacitor_e), roundi(power.capacitor_max_e), roundi(power.reactor_output_e_per_s)]
	var weapon_text: String = "（無）"
	var mount: WeaponMount = ship.get_node_or_null("WeaponMount")
	if mount != null:
		weapon_text = tr(mount.get_weapon_name_key())
		var ammo: int = mount.get_ammo()
		if ammo >= 0:
			weapon_text += "  彈藥 %d" % ammo
	var target_text: String = ""
	var target: TargetShip = _find_nearest_target(ship)
	if target != null:
		target_text = "\n\n靶船  距離 %d m\n護盾  %d / %d\n裝甲  前 %d  左 %d  右 %d  後 %d" % [
			roundi(ship.global_position.distance_to(target.global_position)),
			roundi(target.shield), roundi(target.shield_max),
			roundi(target.armor.get("front", 0.0)), roundi(target.armor.get("port", 0.0)),
			roundi(target.armor.get("starboard", 0.0)), roundi(target.armor.get("aft", 0.0)),
		]
	_label.text = "速度  %d m/s\n油門  %d%%\n飛行輔助  %s\n後燃器  %s\n電容  %s\n武器  %s\nFPS  %d" % [
		roundi(ship.velocity.length()),
		roundi(ship.throttle * 100.0),
		assist_text,
		"開" if ship.afterburner_active else "關",
		power_text,
		weapon_text,
		Engine.get_frames_per_second(),
	] + target_text


## 找離玩家船最近的靶船；場上沒有就回傳 null。
func _find_nearest_target(ship: Node) -> TargetShip:
	var ship_3d: Node3D = ship as Node3D
	if ship_3d == null:
		return null
	var nearest: TargetShip = null
	var best_m: float = INF
	for node: Node in get_tree().get_nodes_in_group("target_ship"):
		var candidate: TargetShip = node as TargetShip
		if candidate == null:
			continue
		var distance_m: float = ship_3d.global_position.distance_to(candidate.global_position)
		if distance_m < best_m:
			best_m = distance_m
			nearest = candidate
	return nearest
