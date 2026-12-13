# CLAUDE.md — 給 AI 協作者的開發規則

這份檔案是每次 AI 協助開發時都要遵守的規則。開發者 Sam 第一次使用 Godot，一個人開發、不商業化。

## 1. 版本與語言（最重要）

* 引擎固定為 **Godot 4.7.2 stable（標準版，單精度）**，只用 **GDScript**。不寫 C#，不用 GDExtension。
* **只能使用 Godot 4 語法與 API。** 寫程式前先確認不是 Godot 3 的寫法：

| ❌ Godot 3（禁用） | ✅ Godot 4 |
| :--- | :--- |
| `KinematicBody` / `KinematicBody2D` | `CharacterBody3D` / `CharacterBody2D` |
| `Spatial` | `Node3D` |
| `export var x` | `@export var x` |
| `onready var x` | `@onready var x` |
| `tool` | `@tool` |
| `yield(...)` | `await ...` |
| `connect("sig", self, "_on_sig")` | `sig.connect(_on_sig)` |
| `move_and_slide(velocity, up)` | 設定 `velocity` 後呼叫 `move_and_slide()` |
| `Particles` | `GPUParticles3D` |
| `rand_range()` | `randf_range()` |
| `instance()` | `instantiate()` |
| `File.new()` | `FileAccess.open()` |
| `JSON.parse(text).result` | `JSON.parse_string(text)` |
| `deg2rad()` / `rad2deg()` | `deg_to_rad()` / `rad_to_deg()` |

* 不確定某個 API 在 4.7 是否存在時，直接說不確定，並給出查官方文件的關鍵字，不要猜。
* 優先使用靜態型別：`var speed: float = 0.0`、`func get_power() -> int:`。

## 2. 分工：AI 不直接改 `.tscn`

* **`.tscn`、`.tres`、`.import` 檔由 Sam 在 Godot 編輯器建立與修改。** AI 不新增、不編輯這些檔案（裡面有資源 UID 與路徑，手寫很容易讓場景打不開）。
* 需要節點時，AI 要用**節點樹清單**告訴 Sam 怎麼拉，例如：

  ```
  PlayerShip (CharacterBody3D)  ← 掛 scripts/ships/player_ship.gd
  ├── Mesh (MeshInstance3D)     ← Mesh 選 BoxMesh，大小 4×2×8
  ├── Collision (CollisionShape3D) ← Shape 選 BoxShape3D
  └── Camera (Camera3D)
  ```

  並說明每個節點要在「檢查器（Inspector）」改哪些屬性。
* AI 負責：`.gd` 腳本、`data/` 的 JSON、`docs/` 文件。
* `project.godot` 盡量讓 Sam 用編輯器改（Input Map、Autoload、主場景）。若 AI 必須直接改，要在回覆中明講改了哪一行。
* 腳本取得子節點時用 `@onready var mesh: MeshInstance3D = $Mesh` 這種寫法，並在註解寫出預期的節點名稱與型別，讓 Sam 知道要怎麼命名。

## 3. 數值一律放 JSON

* 速度、加速度、電容、耗電、傷害、射速、彈速、護盾、裝甲……**所有可調數值都放 `data/` 的 JSON**，程式碼裡不寫死數字（數學常數與 0、1 這類除外）。
* 數值來源是 GDD 附錄 A；JSON 裡的數值改動要與 GDD 一致，或在 commit 訊息說明為什麼偏離。
* 度量單位照 GDD 第三章 1-1 節：重量內部單位 `1 = 100 g`（kg × 10）、空間 `1 = 1 L`、能量 `1 = 1 E`、貨幣 `1 = 1 Cr`，一律整數。速度、角度等飛行數值可用浮點數（m/s、度/秒）。
* JSON 欄位名稱用 `snake_case`，並加上單位字尾，例如 `max_speed_mps`、`turn_rate_dps`、`mass_u`（內部重量單位）、`volume_l`、`energy_per_shot_e`。
* 所有 JSON 由 Autoload `DataDB` 統一讀取，其他腳本不要自己開檔。`DataDB` 要支援執行中重新讀取（除錯熱鍵），讓 Sam 改完 JSON 不用重開遊戲。
* 介面文字與物品名稱用翻譯鍵（例如 `"name_key": "WEAPON_LASER_T1"`），不要把中文寫死在程式碼裡。

## 4. 命名規則

| 對象 | 規則 | 範例 |
| :--- | :--- | :--- |
| 檔案、資料夾 | `snake_case` | `player_ship.gd`、`laser_bolt.tscn` |
| 類別名稱 `class_name` | `PascalCase` | `class_name PowerSystem` |
| 節點名稱 | `PascalCase` | `PlayerShip`、`ShieldBar` |
| 變數、函式 | `snake_case` | `var capacitor_e: int`、`func fire_weapon()` |
| 常數 | `UPPER_SNAKE_CASE` | `const LOW_POWER_RATIO := 0.2` |
| 訊號 | 過去式 `snake_case` | `signal shield_depleted`、`signal ship_destroyed` |
| 私有成員 | 底線開頭 | `var _cooldown: float` |
| Input Map 動作 | `snake_case` | `fire_primary`、`afterburner` |

* 一個場景對應一個同名腳本：`scenes/ships/player_ship.tscn` ↔ `scripts/ships/player_ship.gd`。

## 5. 資料夾放什麼

* `scenes/` 只放 `.tscn`；`scripts/` 只放 `.gd`，子資料夾名稱與 `scenes/` 對應。
* `scripts/systems/`：不綁特定場景的邏輯（電力計算、傷害計算），寫成可被船艦重複使用的節點或類別。玩家與 NPC 船共用同一套系統。
* `scripts/autoload/`：全域單例（`DataDB`、之後的 `GameState`、`WorldManager`）。
* `data/`：JSON 數值。`docs/`：GDD 與開發計畫。`assets/`：美術與音效。

## 6. 工作方式：一次一個可 F5 測試的小步驟

* 每次只做 `docs/stage0_plan.md`（或之後的階段清單）中的**一個**步驟，規模控制在 Sam 約 10 分鐘內能按 F5 驗證。
* 每次回覆要包含：
  1. 要建立或修改的節點（節點樹清單＋檢查器設定），沒有就寫「不用動編輯器」。
  2. 完整的 `.gd` 檔內容（不是片段），或明確的 JSON 修改。
  3. **測試方法**：按 F5 後應該看到什麼、按什麼鍵、預期結果。
* 不一次寫完大系統；不提前做後面階段的功能。設計擴充點可以，實作不行。
* 手感相關（轉向、加速、射擊感）只負責寫出可調的參數，好不好玩由 Sam 試玩決定。
* 遇到 Sam 貼錯誤訊息時，先解釋錯誤原因（白話），再給修正。
* 不清楚 GDD 規則時，引用 GDD 章節並提問，不要自行發明規則。需要暫定值時標註「暫定」。

## 7. 程式碼風格

* GDScript 用 Tab 縮排（Godot 預設）。
* 每個腳本開頭用註解說明用途、要掛在哪種節點上、依賴哪些子節點與 JSON 欄位。
* 物理與移動寫在 `_physics_process(delta)`，視覺更新寫在 `_process(delta)`。
* 除錯輸出統一用 `print_debug()` 或寫到除錯覆蓋層，不要到處 `print()`。

## 8. Git

* `main` 永遠保持可以打開、可以 F5 執行。
* 每完成一個小步驟就 commit，訊息用繁體中文，開頭寫步驟編號，例如 `1-2 玩家船可用 W/S 前後推進`。
* 不 commit `.godot/` 快取（已在 `.gitignore`）。

## 9. 文件語言

* 文件、註解、commit 訊息一律使用**繁體中文**。程式碼識別字用英文。
