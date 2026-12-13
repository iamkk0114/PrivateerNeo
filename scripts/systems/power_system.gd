# PowerSystem：船的電力系統。反應爐持續補電，固定負載與引擎持續耗電，多出來的存進電容。
# 武器、後燃器、飛行輔助等主動系統向這裡取電（見 GDD 第三章第 5 節）。
#
# 掛載方式：掛在 PlayerShip 底下的 PowerSystem (Node)。
# 依賴：
#   - 上一層節點（PlayerShip）有 ship_id 屬性
#   - data/ships/<ship_id>.json 的 capacitor_e，以及各分區 equipment 清單
#   - data/equipment.json 中設備的 output_e_per_s（反應爐出力，加總）
#   - data/power.json 的 fixed_load_e_per_s、engine_cruise_e_per_s、engine_full_e_per_s
#   - data/equipment.json 的 afterburner.energy_e_per_s（後燃器啟動時每秒額外耗電）
#
# 單位：能量 E（整數意義，內部用 float 方便每幀累積）。
class_name PowerSystem
extends Node

## 目前電容儲存的能量（E）。
var capacitor_e: float = 0.0
## 電容上限（E）。
var capacitor_max_e: float = 0.0
## 反應爐出力（E／秒），把船上所有設備的 output_e_per_s 加總。
var reactor_output_e_per_s: float = 0.0
## 引擎目前是否全力運轉（加速或急轉）。由玩家船每幀設定，影響引擎耗電。
var engine_full: bool = false
## 後燃器是否啟動。由玩家船每幀設定；啟動時每秒額外扣 afterburner.energy_e_per_s。
var afterburner_active: bool = false

var _fixed_load_e_per_s: float = 0.0
var _engine_cruise_e_per_s: float = 0.0
var _engine_full_e_per_s: float = 0.0
var _afterburner_e_per_s: float = 0.0


func _ready() -> void:
	_apply_data(true)
	DataDB.data_reloaded.connect(_apply_data.bind(false))


## 讀取數值。initial 為 true（剛啟動）時電容充滿；重新讀取 JSON 時保留原本的電量比例。
func _apply_data(initial: bool) -> void:
	var ratio: float = 1.0
	if not initial and capacitor_max_e > 0.0:
		ratio = capacitor_e / capacitor_max_e

	var parent: Node = get_parent()
	var ship_id: String = String(parent.get("ship_id")) if parent != null and parent.get("ship_id") != null else "hauler_starter"
	var ship: Dictionary = DataDB.get_ship(ship_id)
	capacitor_max_e = float(ship.get("capacitor_e", 0.0))

	reactor_output_e_per_s = 0.0
	for compartment: Dictionary in ship.get("compartments", []):
		for equipment_id: String in compartment.get("equipment", []):
			reactor_output_e_per_s += float(DataDB.get_equipment(equipment_id).get("output_e_per_s", 0.0))

	var power: Dictionary = DataDB.get_power()
	_fixed_load_e_per_s = float(power.get("fixed_load_e_per_s", 0.0))
	_engine_cruise_e_per_s = float(power.get("engine_cruise_e_per_s", 0.0))
	_engine_full_e_per_s = float(power.get("engine_full_e_per_s", 0.0))

	_afterburner_e_per_s = float(DataDB.get_equipment("afterburner").get("energy_e_per_s", 0.0))

	capacitor_e = capacitor_max_e * ratio


func _physics_process(delta: float) -> void:
	var engine_e_per_s: float = _engine_full_e_per_s if engine_full else _engine_cruise_e_per_s
	var net_e_per_s: float = reactor_output_e_per_s - _fixed_load_e_per_s - engine_e_per_s
	if afterburner_active:
		net_e_per_s -= _afterburner_e_per_s
	capacitor_e = clampf(capacitor_e + net_e_per_s * delta, 0.0, capacitor_max_e)


## 電容目前的比例，0.0～1.0。
func get_ratio() -> float:
	if capacitor_max_e <= 0.0:
		return 0.0
	return capacitor_e / capacitor_max_e


## 嘗試一次扣掉 amount 的電。電量足夠才扣並回傳 true，不夠就一點都不扣、回傳 false。
func try_consume(amount: float) -> bool:
	if capacitor_e < amount:
		return false
	capacitor_e -= amount
	return true


## 盡量扣電，最多扣 amount，回傳實際扣到的量（電容不夠時會少於 amount）。
func consume_available(amount: float) -> float:
	var granted: float = minf(amount, capacitor_e)
	capacitor_e -= granted
	return granted
