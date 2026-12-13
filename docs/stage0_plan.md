# 階段 0 拆解清單：會動、會打、有核心手感

**目標**：在進入 GDD 第十五章「第一階段：垂直切片」之前，先做出一個一兩週就能玩到的最小雛形：

1. 一艘方塊飛船，能在黑色星空中用鍵盤飛、轉向，看得到太空微塵。
2. 電容條＋兩種武器（雷射耗電、機砲幾乎不耗電）＋後燃器。
3. 一艘會動的靶船：打中先扣護盾、再扣分區裝甲，打爆會炸開。

**規則**：一次做一步。每一步都要能在約 10 分鐘內按 F5 驗證；跑得動就 commit，再做下一步。

**分工標示**

* 🧑 **Sam**：在 Godot 編輯器操作（建節點、存場景、設定）。
* 🤖 **AI**：寫 `.gd` 腳本或改 `data/` 的 JSON。
* ✅ **F5 測試**：按 F5 後要看到的結果。這一項過了才算完成。

**與 GDD 第十五章的對應**：階段 0 只涵蓋第一階段中的「1 種能量武器＋1 種實彈武器」、「電容能量」、「後燃器」、「分區受擊」、「除錯工具（即時改數值、顯示電容、一鍵生成敵船）」與「簡單幾何體加發光材質」。優先模式、子系統開關、碰撞傷害、MFD、海盜 AI 行為表、脫離與躍遷、降落、交易、改裝畫面、Floating Origin 都留到第一階段再做。

---

## 0. 準備

- [x] **0-1 打開專案**
  - 🧑 照 README「第一次打開專案」用 Godot 4.7.2 匯入 `project.godot`。建立主場景 `scenes/main.tscn`（根節點 `Main (Node3D)`）並設為主場景。
  - ✅ 專案管理員裡看得到「Privateer Neo」，打開後編輯器沒有紅字錯誤。

- [x] **0-2 設定按鍵（Input Map）**
  - 🧑 「專案 → 專案設定 → 輸入對應（Input Map）」新增以下動作並綁定按鍵（暫定，之後可改）：

    | 動作名稱 | 按鍵 | 用途 |
    | :--- | :--- | :--- |
    | `throttle_up` | W | 加油門 |
    | `throttle_down` | S | 減油門 |
    | `yaw_left` / `yaw_right` | A / D | 左右轉向（偏航） |
    | `pitch_up` / `pitch_down` | ↓ / ↑ | 抬頭／低頭（俯仰，飛行模擬慣例） |
    | `roll_left` / `roll_right` | Q / E | 翻滾 |
    | `fire_primary` | 空白鍵 | 開火 |
    | `switch_weapon` | F | 切換雷射／機砲 |
    | `afterburner` | 左 Shift | 後燃器（按住） |
    | `toggle_flight_assist` | C | 開關飛行輔助 |
    | `debug_reload_data` | R | 重新讀取 JSON（不用 F9，會和 Godot 編輯器的暫停快捷鍵重疊） |
    | `debug_spawn_target` | T | 生成靶船（不用 F10，避開編輯器的除錯快捷鍵） |
  - ✅ 這一步沒有畫面可看；設定完存檔即可，下一步會用到。

- [x] **0-3 DataDB：統一讀取 JSON**
  - 🤖 寫 `scripts/autoload/data_db.gd`：啟動時讀入 `data/` 底下所有 JSON；提供 `get_ship(id)`、`get_weapon(id)`、`get_equipment(id)`、`get_power()`；提供 `reload()` 並發出 `data_reloaded` 訊號。
  - 🧑 「專案設定 → Autoload」加入 `data_db.gd`，名稱填 `DataDB`。
  - ✅ 暫時在 `_ready()` 印出初始貨船的最高速度，F5 時「輸出」面板顯示 `250`。

---

## 1. 飛起來（方塊飛船＋太空微塵）

- [x] **1-1 黑色太空場景**
  - 🧑 主場景沿用 0-1 建好的 `scenes/main.tscn`（根節點 `Main (Node3D)`）。在裡面加入 `WorldEnvironment`（背景黑色、開啟 Glow）、`DirectionalLight3D`（當作恆星）、幾個散落的 `MeshInstance3D` 方塊當參考物。
  - ✅ F5 看到黑色背景和幾個方塊。

- [x] **1-2 玩家船：油門前進**
  - 🧑 建 `scenes/ships/player_ship.tscn`：`PlayerShip (CharacterBody3D)`，子節點 `Mesh (MeshInstance3D, BoxMesh)`、`Collision (CollisionShape3D)`、`Camera (Camera3D)` 放在船後上方。放進 `main.tscn`。
  - 🤖 寫 `scripts/ships/player_ship.gd`：W/S 調整油門（0～100%），依 `hauler_starter.json` 的 `max_speed_mps`、`accel_mps2` 加速到目標速度。
  - ✅ F5 按 W 方塊往前飛、參考物往後退；按 S 慢下來停住。

- [x] **1-3 轉向與翻滾（含轉向加速曲線）**
  - 🤖 在 `player_ship.gd` 加入 A/D、↑/↓、Q/E 旋轉。短按小幅轉、長按逐步加速到 `turn_rate_dps`（GDD 第十二章）。加速時間放 JSON（暫定 0.4 秒）。
  - ✅ 輕點 A 微調方向；按住 A 轉速越來越快，約 7 秒轉一圈（50°/s）。

- [x] **1-4 飛行輔助（慣性阻尼）**
  - 🤖 預設開啟：船速永遠沿船頭方向。按 C 關閉後主引擎熄火、油門歸 0，保留動量慣性滑行；轉向靠姿態噴嘴（成對噴嘴只產生力矩，不改變速度），要加速需按 W 再點火，推力沿船頭方向，沒有阻力（暫定模型，Sam 已確認保留）。輔助開啟時由推進器以 `assist_accel_mps2` 為上限消除側向與反向速度，之後可接電力系統耗電。重新開啟時把目前實際速度換算回油門，方向立刻對齊船頭。切換時在輸出面板印出狀態（1-6 的覆蓋層做好後改顯示在畫面上）。
  - ✅ 開著時轉彎像開車；按 C 關掉後轉 90°，船會繼續往原方向漂；再按 C 船頭方向立刻帶著速度前進。

- [x] **1-5 太空微塵與參考物**（提前到 1-4 之前做：沒有參考物就看不出飛行手感）
  - 🧑 在 `PlayerShip` 底下加 `SpaceDust (Node3D)` 掛 `scripts/ships/space_dust.gd`；在 `Main` 底下加 `ReferenceField (Node3D)` 掛 `scripts/debug/reference_field.gd`；`WorldEnvironment` 調高環境光。
  - 🤖 `space_dust.gd`：微塵固定在世界座標、永遠以船為中心繞回，才看得出速度感。實作改用 `MultiMeshInstance3D` 在程式裡建立，不用 `GPUParticles3D`（需求是速度參照，不需要粒子系統功能；GDD 第一章寫的是 GPUParticles3D，若日後想換回只改這個腳本）。`reference_field.gd`：在遠處散布 150 個大小灰階不同的方塊。數值在 `data/effects.json`。
  - ✅ 飛行時看到微塵從前方迎面而來；遠處有許多方塊可以對照轉向與速度。

- [x] **1-6 除錯覆蓋層**
  - 🧑 建 `scenes/debug/debug_overlay.tscn`：`DebugOverlay (CanvasLayer)` ＋ 一個 `Label`，放進 `main.tscn`。
  - 🤖 寫 `scripts/debug/debug_overlay.gd`：顯示目前速度、油門、飛行輔助開關、FPS。
  - ✅ 左上角即時顯示數字，加速時速度上升到 250 停住。

- [x] **1-7 JSON 熱重載**
  - 🤖 按 R 呼叫 `DataDB.reload()`；玩家船收到 `data_reloaded` 後重新套用飛行數值。
  - ✅ 遊戲執行中把 `max_speed_mps` 改成 400 存檔，按 R，船能飛到 400。

> 🏁 **里程碑 1**：commit 並試飛 5 分鐘。轉向快慢、加速感先在 JSON 調到順手再往下。

---

## 2. 電容、武器、後燃器

- [x] **2-1 電力系統**
  - 🤖 寫 `scripts/systems/power_system.gd`（掛在船底下的 `PowerSystem (Node)`）：反應爐每秒補 `output_e_per_s`（把船上設備的出力加總），扣固定負載 10 E/s、引擎巡航 5 E/s／全力 30 E/s，電容上限讀船體 JSON。提供 `try_consume(amount) -> bool` 與 `consume_available(amount) -> float`。
  - 🤖 順便接上飛行輔助的耗電（Sam 提出）：大幅偏差修正（超過 `assist_fine_range_mps`）時每修正 1 m/s 耗 `assist_recover_energy_e_per_mps` E，電量不夠時修正力道按比例降低。
  - 🧑 在 `PlayerShip` 下加 `PowerSystem (Node)` 並掛腳本。
  - ✅ 除錯覆蓋層顯示電容數字；全力加速時電容仍滿（反應爐有餘），數字合理。

- [x] **2-2 電容條**
  - 🧑 建 `scenes/ui/hud.tscn`：`HUD (CanvasLayer)` ＋ `CapacitorBar (ProgressBar)`，放進 `main.tscn`。
  - 🤖 寫 `scripts/ui/hud.gd`：電容條跟著 `PowerSystem` 更新，低於 20% 變紅色（`low_power_warning_ratio`）。
  - ✅ 暫時沒有武器可以耗電，改用「飛行輔助大幅修正」扣電：把 `assist_recover_energy_e_per_mps` 調到 10，按 R，做一次全速倒退再重開輔助，看到條變短、低於 20% 變紅。2-3 有了雷射再用武器測。

- [x] **2-3 雷射**
  - 🧑 建 `scenes/weapons/laser_bolt.tscn`：`LaserBolt (Node3D)` ＋ 拉長的 `MeshInstance3D`（自發光材質，配合 Glow 會發光）。不需要碰撞節點（改用射線偵測，高速彈不會穿透）。在 `PlayerShip` 前方加兩個 `Marker3D` 當砲口（Muzzle1、Muzzle2），再加 `WeaponMount (Node)`。
  - 🤖 寫 `scripts/weapons/projectile.gd`（直線飛行、超過射程消失）與 `scripts/weapons/weapon_mount.gd`（依 `shots_per_s` 冷卻、每發從電容扣 `energy_per_shot_e`）。
  - ✅ 按住空白鍵兩門雷射連射，光束會發光；電容幾乎不掉（T1 ×2 每秒 56 E，反應爐撐得住）。

- [ ] **2-4 機砲與切換**
  - 🧑 建 `scenes/weapons/cannon_round.tscn`（短小的黃色發光彈）。
  - 🤖 `weapon_mount.gd` 支援機砲：每發 1 E、彈倉 240 發。按 F 切換雷射／機砲，覆蓋層顯示目前武器與剩餘彈數。
  - ✅ 機砲射速較快、彈速較慢；打完 240 發後不能再射。

- [ ] **2-5 電容見底的差異**
  - 🤖 暫時在 JSON 把雷射 `energy_per_shot_e` 調高（例如 65，模擬電漿砲）測試：電容見底後雷射只能靠反應爐剩餘出力斷續射擊；機砲照常。測完改回 7。
  - ✅ 雷射射速明顯掉下來，切機砲仍正常射擊。這就是「混搭有意義」的手感。

- [ ] **2-6 後燃器**
  - 🤖 階段 0 先把後燃器視為已安裝。按住 Shift：最高速度 ×1.8、加速度 ×2、轉向 ×0.7，每秒從電容扣 120 E（另加引擎全力 30 E）；電容見底自動關閉，放開後速度慢慢降回上限。數值讀 `equipment.json` 的 `afterburner`。
  - ✅ 按住 Shift 速度衝到約 450，約 16 秒後電容見底自動熄火；邊開後燃器邊開雷射約 9 秒見底。

> 🏁 **里程碑 2**：commit。試試「後燃器衝刺 → 電量不夠開火」的取捨感覺對不對。

---

## 3. 靶船：護盾 → 分區裝甲 → 爆炸

- [ ] **3-1 靶船與分區受擊判定**
  - 🧑 建 `scenes/ships/target_ship.tscn`：`TargetShip (Node3D)`，方塊外型（換個顏色）＋四個 `Area3D` 受擊箱 `HitboxFront`、`HitboxPort`、`HitboxStarboard`、`HitboxAft`。
  - 🤖 寫 `scripts/ships/target_ship.gd` 與受擊箱腳本：投射物打中時回報命中分區。
  - ✅ 射擊靶船不同側，輸出面板印出 `front`／`port`／`starboard`／`aft`。

- [ ] **3-2 護盾與傷害計算**
  - 🤖 寫 `scripts/systems/damage_model.gd`：依武器的 `shield_pierce_ratio`、`shield_mult`、`armor_mult` 計算（GDD 第五章 1 節）：
    - 雷射：先打護盾（×1.5），護盾歸零後才打裝甲（×0.5）。
    - 機砲：80% 直接打命中分區裝甲，20% 打護盾。
  - 靶船數值讀 `pirate_basic.json`（護盾 200；裝甲 前 150／左 100／右 100／後 200）。
  - ✅ 除錯覆蓋層或靶船上方顯示護盾與四區裝甲；雷射先扣護盾，機砲護盾還在時就會扣裝甲。

- [ ] **3-3 護盾回充**
  - 🤖 靶船受擊 2 秒後開始回充護盾，每秒 10 點（`shield_regen_delay_s`、`regen_points_per_s`）。階段 0 靶船不計電力。
  - ✅ 打掉一半護盾後停火，2 秒後護盾慢慢補回。

- [ ] **3-4 擊毀與爆炸**
  - 🧑 建 `scenes/weapons/explosion.tscn`：一次性 `GPUParticles3D`（`one_shot` 開啟、發光材質）。
  - 🤖 任一分區裝甲歸零即判定擊毀（**暫定**，依 GDD 第四章 1-1 節「前艙打光」驗算推定）：生成爆炸、靶船消失、發出 `ship_destroyed` 訊號。
  - ✅ 持續射擊同一面，靶船炸開消失。

- [ ] **3-5 一鍵生成靶船**
  - 🤖 寫 `scripts/debug/debug_spawner.gd`：按 T 在玩家前方 800 m 生成一艘新靶船。
  - 🧑 在 `main.tscn` 加 `DebugSpawner (Node)` 並掛腳本。
  - ✅ 打爆後按 T 馬上再來一艘。

- [ ] **3-6 讓靶船動起來**
  - 🤖 靶船以 `pirate_basic.json` 的飛行數值，在玩家附近繞大圈飛行（或在幾個點之間巡航）。還不攻擊玩家，那是第一階段的海盜行為表。
  - ✅ 靶船會移動，需要轉向追瞄才打得中；機砲彈速較慢，要稍微打在前方。

> 🏁 **里程碑 3（階段 0 完成）**：commit 並打個標籤 `stage-0`。

---

## 階段 0 完成後的檢查

照 GDD 第十五章的檢查問題，先回答能回答的部分：

1. 用兩門雷射打爆靶船大約幾秒？（目標：剝盾約 10 秒＋打穿前艙約 21 秒，合計約 30 秒；靶船會動時命中率約 35% 是假設值，要實測）
2. 選雷射與選機砲的手感與戰術是否明顯不同？
3. 後燃器用完沒電可開火時，是不是感受到取捨？
4. 鍵盤轉向順不順手？轉向加速曲線要不要調？

把答案記在這份檔案下方，再開始第一階段（垂直切片）的拆解清單。
