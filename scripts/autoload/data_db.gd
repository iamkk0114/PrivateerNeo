# DataDB：統一讀取 data/ 底下所有 JSON 數值檔的全域單例。
#
# 掛載方式：不用掛在節點上。在「專案設定 → 全域（Globals）→ 自動載入（Autoload）」
#           加入本檔，節點名稱填 DataDB。之後任何腳本都能直接寫 DataDB.get_ship("hauler_starter")。
#
# 讀取的檔案：
#   data/ships/*.json   每艘船一檔，以檔內的 "id" 欄位為鍵
#   data/weapons.json   武器，以最外層的鍵為 id（例如 "laser_t1"）
#   data/equipment.json 設備，以最外層的鍵為 id（例如 "afterburner"）
#   data/power.json     電力規則
#   data/effects.json   視覺效果與除錯輔助（太空微塵、參考物），以最外層的鍵為 id
#
# 注意：Godot 讀 JSON 時，所有數字都會變成 float（1000 會變成 1000.0）。
#       需要整數的地方（電容、裝甲、重量…）請自己用 int() 轉換。
#
# 以 "_" 開頭的欄位（例如 "_comment"）是給人看的說明，取用資料時會被略過。
extends Node

## 重新讀取完成後發出。需要套用新數值的節點可以連接這個訊號。
signal data_reloaded

const DATA_ROOT := "res://data"
const SHIPS_DIR := DATA_ROOT + "/ships"
const WEAPONS_PATH := DATA_ROOT + "/weapons.json"
const EQUIPMENT_PATH := DATA_ROOT + "/equipment.json"
const POWER_PATH := DATA_ROOT + "/power.json"
const EFFECTS_PATH := DATA_ROOT + "/effects.json"

var _ships: Dictionary = {}
var _weapons: Dictionary = {}
var _equipment: Dictionary = {}
var _power: Dictionary = {}
var _effects: Dictionary = {}


func _ready() -> void:
	reload()
	# 0-3 的測試輸出：F5 後「輸出」面板應該看到 250。確認後這行可以留著當載入檢查。
	var hauler: Dictionary = get_ship("hauler_starter")
	print_debug("DataDB 測試：初始貨船最高速度 = %s" % hauler.get("flight", {}).get("max_speed_mps", "（讀不到）"))


## 遊戲執行中按 F9（debug_reload_data）重新讀取全部 JSON，改完數值不用重開遊戲。
func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed("debug_reload_data"):
		reload()


## 重新讀取全部 JSON。
func reload() -> void:
	_ships = _load_ships(SHIPS_DIR)
	_weapons = _strip_comments(_load_json(WEAPONS_PATH))
	_equipment = _strip_comments(_load_json(EQUIPMENT_PATH))
	_power = _load_json(POWER_PATH)
	_effects = _strip_comments(_load_json(EFFECTS_PATH))
	print_debug("DataDB 已載入：船 %d 艘、武器 %d 種、設備 %d 種" % [_ships.size(), _weapons.size(), _equipment.size()])
	data_reloaded.emit()


## 取得船體數值。找不到時回傳空字典並在除錯器顯示錯誤。
func get_ship(id: String) -> Dictionary:
	return _get_entry(_ships, id, "船")


## 取得武器數值，例如 get_weapon("laser_t1")。
func get_weapon(id: String) -> Dictionary:
	return _get_entry(_weapons, id, "武器")


## 取得設備數值，例如 get_equipment("afterburner")。
func get_equipment(id: String) -> Dictionary:
	return _get_entry(_equipment, id, "設備")


## 取得視覺效果設定，例如 get_effect("space_dust")。
func get_effect(id: String) -> Dictionary:
	return _get_entry(_effects, id, "效果")


## 取得電力規則（power.json 整份）。
func get_power() -> Dictionary:
	return _power


func _get_entry(table: Dictionary, id: String, kind: String) -> Dictionary:
	if not table.has(id):
		push_error("DataDB：找不到%s「%s」。請檢查 data/ 的 JSON 拼字。" % [kind, id])
		return {}
	return table[id]


func _load_ships(dir_path: String) -> Dictionary:
	var result: Dictionary = {}
	for file_name in DirAccess.get_files_at(dir_path):
		if not file_name.ends_with(".json"):
			continue
		var ship: Dictionary = _load_json(dir_path + "/" + file_name)
		if ship.is_empty():
			continue
		var ship_id: String = ship.get("id", file_name.get_basename())
		result[ship_id] = ship
	return result


## 讀一個 JSON 檔並回傳最外層字典。格式錯誤時在除錯器顯示檔名、行號與原因。
func _load_json(path: String) -> Dictionary:
	if not FileAccess.file_exists(path):
		push_error("DataDB：找不到檔案 %s" % path)
		return {}
	var text: String = FileAccess.get_file_as_string(path)
	var json := JSON.new()
	var err: Error = json.parse(text)
	if err != OK:
		push_error("DataDB：%s 第 %d 行格式錯誤：%s" % [path, json.get_error_line(), json.get_error_message()])
		return {}
	if typeof(json.data) != TYPE_DICTIONARY:
		push_error("DataDB：%s 最外層必須是 { }" % path)
		return {}
	return json.data


## 去掉最外層以 "_" 開頭的說明欄位，讓 weapons／equipment 的鍵只剩 id。
func _strip_comments(data: Dictionary) -> Dictionary:
	var result: Dictionary = {}
	for key in data:
		if not String(key).begins_with("_"):
			result[key] = data[key]
	return result
