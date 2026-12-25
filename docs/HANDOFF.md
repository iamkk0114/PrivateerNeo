# Privateer Neo — 專案交接文件（HANDOFF）

* **更新日期**：2026-12-23（第一階段垂直切片完成，細節見 [`stage1_notes.md`](stage1_notes.md)）
* **專案路徑**：`D:\My Git\PrivateerNeo`
* **目前分支**：`main`（基準 commit：`eee4a65`）
* **歷史備份分支**：`archive/godot-stage0`（完整保留轉向 Web 前的 Godot 4 階段 0 程式碼，供對照參考）
* **開發前提**：個人獨立開發（Sam）＋ AI 協作、非商業化；類《Wing Commander: Privateer》太空貿易與空戰遊戲，視覺定位為「現代邊境工業科幻（Modern Used-Future）」。

---

## 一、關鍵架構決策（接手必讀）

所有開發規範詳見 [`CLAUDE.md`](../CLAUDE.md) 與 [`docs/web_architecture.md`](web_architecture.md)，以下為不可破壞的硬規則：

1. **模擬層與畫面層完全分離**
   * `src/sim/` **嚴禁 import `three` 或任何瀏覽器 DOM / `window` API**。
   * 模擬一律採 **60Hz 固定時間步長（`dt = 1/60`）**，亂數一律走 `SeededRng`（Mulberry32），確保 Node.js 平衡驗證與瀏覽器畫面表現 100% 一致且可重現。
2. **單一資料真相來源（`data/*.json`）**
   * `tools/sim_balance.ts`（Node）與瀏覽器本體讀取同一份 `data/` 目錄。
   * `vite.config.ts` 內建 middleware，開發時直接攔截 `/data/*` 讀磁碟並關閉快取；遊戲中按 **`R`** 可即時熱重載 JSON；正式建置時自動複製 `data/` 至 `dist/data/`。
   * 數值單位嚴格遵守 GDD 第三章 1-1 節：重量 `1 = 100 g`（`mass_u`）、空間 `1 = 1 L`（`volume_l`）、能量 `1 = 1 E`、貨幣 `1 = 1 Cr`（皆為整數）。
3. **JS 雙精度 ＋ Camera-relative Rendering**
   * 邏輯座標直接使用 JS 64-bit 雙精度，渲染前所有物體減去玩家座標（玩家維持在渲染原點 `(0,0,0)`），無需 Floating Origin 物理平移。
4. **跨瀏覽器相容原則**
   * 鎖定 **WebGL 2**（不強追 WebGPU）。
   * 存檔／設定不依賴 `File System Access API`；目前按鍵設定存於 `localStorage`，未來遊戲存檔預計採 `IndexedDB` ＋ 標準 `.json` 匯出／匯入。
   * 未來進出太空站切換 3D／2D 場景時，必須呼叫 `SpaceRenderer.dispose()` 釋放 WebGL 資源。

---

## 二、目前已完成項目（階段 0 全數完成 ＋ 視覺第一步升級）

### 1. 純模擬核心（`src/sim/`）與平衡驗證（`tools/`）
* **電力系統**（`power_system.ts`）：反應爐出力、固定負載、引擎巡航／全力耗電、後燃器耗電（啟動時引擎強制計全力 30 E/s，已修正並對齊 GDD 第四章 3-2 節）、飛行輔助大幅修正耗電。
* **飛行與操控物理**（`ship_sim.ts`）：油門、轉向加速曲線（`turn_ramp_s`）、轉彎側傾（`bank_max_deg`）、兩段飛行輔助（慣性阻尼）、後燃器見底自動鎖住（放開 Shift 解鎖）。
* **武器與分區傷害**（`damage_model.ts`、`math.ts`、`world_sim.ts`）：
  * 小型雷射（T1，耗電、剝盾 ×1.5、對甲 ×0.5）與小型機砲（1 E/發、240×2 彈倉、80% 穿盾）。
  * 高速投射物掃掠線段 vs. 船體 OBB 四分區判定（`front` / `port` / `starboard` / `aft`），防穿牆。
  * 靶船受擊 2 秒後每秒回充 10 點護盾；任一分區裝甲歸零即擊毀並觸發爆炸事件。
  * 靶船一鍵生成（`T`，前方 800 m）與繞圈巡航／靜止切換（`O`）。
* **Node 自動戰鬥平衡驗證**（`tools/sim_balance.ts`）：目前 200 場平均（命中率 35%）基準值：
  * 初始貨船（T1 ×2）→ 海盜船前艙：剝盾 **10.1 秒**（目標 ~10 秒）、擊毀 **32.9 秒**（目標 30~45 秒）。
  * 海盜船（機砲 ×2）→ 初始貨船前艙：跌破 35% 閾值 **18.8 秒**（目標 15~20 秒）、擊毀 **28.9 秒**（目標 ~27 秒）。
  * 後燃器見底時間：初始貨船單開 **16.7 秒**、後燃器＋T1 ×2 **8.9 秒**、海盜船 **8.3 秒**（全數符合 GDD 附錄 A 驗算）。

### 2. 輸入與自訂綁定（`src/input/`、`src/ui/controls_modal.ts`）
* 同時支援鍵盤與原生手把（`Gamepad API`），按 **`Esc`** 開啟設定視窗。
* 所有動作可各自綁定鍵盤鍵與手把按鈕；支援手把類比軸（偏航／俯仰／翻滾／油門）自動推動偵測、軸反轉（Invert）、死區（Deadzone）調整、恢復預設，並持久化至 `localStorage`（key: `privateer_neo_input_bindings_v1`）。

### 3. 3D 渲染與現代科幻視覺第一步（`src/render/`、`src/ui/`）
* **深空星雲天空盒 ＋ PMREM 金屬環境反射**（`nebula_skybox.ts`）：程序生成 2048×1024 星雲與 3,000 顆星點、背景恆星光暈。
* **速度線太空微塵 ＋ 後燃器 FOV 拉伸**（`space_renderer.ts`）：`LineSegments` 依船速拉伸；後燃器啟動時 FOV 平滑由 `68° → 76°`、尾焰變橘拉長。
* **護盾受擊波紋 GLSL Shader**（`shield_shader.ts`）：從精準受擊點往外展開青藍菲涅耳與網格波紋；護盾耗盡打裝甲改閃琥珀橘。
* **雙視角即時切換（`V` / 手把 `R3`）**：預設為**駕駛艙內視角**（附 2.5D 示意框架、視差晃動與開火反光），可一鍵切至**後方追尾視角**；準心採 3D 彈道點（前方 600 m）投影，雙視角無高低視差。
* **全息 HUD 與 3D 立體雷達**（`hud.ts`、`radar_canvas.ts`）：敵機四角鎖定框、畫面外邊緣方向箭頭、依武器彈速即時計算的前置預判點（Lead Pip，雷射青／機砲黃）、中央斜角圓盤 3D 雷達（含目標上下高度線）。

---

### 4. 第一階段新增的主要模組
* `src/sim/game_session.ts`：停靠與飛行的切換、港口快照；`GameState` 是整份遊戲進度。
* `src/sim/ship_instance.ts`、`cargo.ts`：每艘船裝了什麼、載了什麼的純資料。
* `src/sim/pirate_ai.ts`、`behavior_table.ts`、`autopilot.ts`：海盜行為（規則在 `data/behaviors/pirate.json`）。
* `src/sim/station_control.ts`、`collision.ts`、`asteroids.ts`：降落管制、碰撞、小行星。
* `src/sim/shop.ts`、`market.ts`、`outfit.ts`：站內服務、買賣、改裝。
* `src/ui/station/`：React 太空站介面；`src/ui/mfd*.ts`：左右 MFD。
* 新增 JSON 檔時，只要在 `src/sim/data_manifest.ts` 登記一次。

---

## 三、檔案地圖（階段 0 時的版本，第一階段新增檔案見上一節）

```text
PrivateerNeo/
├── index.html                   網頁入口
├── package.json                 依賴（three, vite, typescript, tsx）與腳本
├── tsconfig.json                TypeScript strict 設定
├── vite.config.ts               Vite 設定（/data/* 即時讀磁碟＋build 複製）
├── CLAUDE.md                    AI 協作硬規則（Web 版）
├── README.md                    專案說明與操作按鍵
├── data/                        【單一真相來源】所有 JSON 數值
│   ├── ships/
│   │   ├── hauler_starter.json  初始貨船數值
│   │   └── pirate_basic.json    最低階海盜船數值
│   ├── weapons.json             小型雷射 T1、小型機砲
│   ├── equipment.json           雷達、火控、反應爐、推進器、護盾、後燃器、裝甲材質
│   ├── power.json               電力規則與優先模式定義
│   ├── effects.json             太空微塵與遠處參考方塊參數
│   └── target_practice.json     靶船生成距離與繞圈巡航參數
├── docs/
│   ├── Privateer_Neo_GDD_v1.10.md  完整遊戲設計規格書
│   ├── web_architecture.md         GDD 對應 Web 實作對照表
│   ├── stage0_plan.md              階段 0 拆解清單（已全數打勾）
│   └── HANDOFF.md                  本交接文件
├── src/
│   ├── main.ts                  瀏覽器入口：60Hz 固定步長迴圈與模組串接
│   ├── styles.css               HUD、駕駛艙示意層、除錯面板、設定彈窗樣式
│   ├── sim/                     【純 TS 模擬層，零 Three.js / DOM 依賴】
│   │   ├── types.ts             JSON 與模擬狀態型別
│   │   ├── rng.ts               SeededRng（Mulberry32）
│   │   ├── math.ts              3D 向量、四元數、OBB 分區掃掠命中
│   │   ├── data_db.ts           統一資料讀取與熱重載通知
│   │   ├── power_system.ts      電容能量模型
│   │   ├── damage_model.ts      護盾穿透與分區裝甲傷害公式
│   │   ├── ship_sim.ts          船艦飛行、輔助、後燃器、武器與受擊狀態
│   │   └── world_sim.ts         世界模擬、靶船生成與繞圈巡航
│   ├── input/
│   │   ├── bindings.ts          預設鍵盤／手把綁定與 localStorage 持久化
│   │   └── input_manager.ts     鍵盤＋Gamepad API 統一採樣與邊緣觸發
│   ├── render/
│   │   ├── nebula_skybox.ts     程序生成深空星雲天空盒與 PMREM 環境貼圖
│   │   ├── shield_shader.ts     護盾受擊波紋 GLSL Shader
│   │   └── space_renderer.ts    Three.js 主渲染器、雙視角、瞄準與鎖定框投影
│   └── ui/
│       ├── hud.ts               全息 HUD、鎖定框、前置預判點、駕駛艙示意層
│       ├── radar_canvas.ts      斜角圓盤 3D 立體雷達
│       ├── debug_panel.ts       左上角除錯面板（FPS、淨出力、命中紀錄、快捷按鈕）
│       └── controls_modal.ts    Esc 鍵盤／手把自訂綁定視窗
└── tools/
    └── sim_balance.ts           Node.js 200 場自動戰鬥平衡驗證腳本
```

---

## 四、開發與驗證指令

> **Windows PowerShell 注意**：本機 PowerShell 執行原則擋 `npm.ps1`，請統一改用 `npm.cmd`。

```powershell
cd "D:\My Git\PrivateerNeo"

# 啟動瀏覽器開發伺服器（http://localhost:5173）
npm.cmd run dev

# 型別檢查
npm.cmd run typecheck

# 型別檢查 ＋ 正式建置（驗證無錯誤）
npm.cmd run build

# Node.js 自動戰鬥平衡驗證
npm.cmd run sim:balance

# 規則檢查、遭遇戰統計、完整一輪自動試玩
npm.cmd run sim:checks
npm.cmd run sim:encounter
npm.cmd run sim:loop
```

---

## 五、建議的下一步工作（依既有討論順序）

### 視覺美化路線（接續已完成的「第一步」）
* **第二步：2.5D 駕駛艙框架與左右嵌入式 MFD**
  * 將目前的 CSS 示意框架換成初始貨船專屬的 2.5D 工業科幻駕駛艙外框（透空擋風玻璃 PNG／SVG），加入受擊護盾波紋與玻璃裂紋疊層。
  * 在左右凹槽實作可切換頁面的現代 MFD（船艦四分區狀態線框圖、武器與彈藥、能量優先模式、目標掃描資訊），對齊 GDD 第十一章。
* **第三步：船艦模組與太空站 2D 互動**
  * 將方塊飛船替換為低多邊形硬表面 `.glb` 模型（或模組化幾何拼接），搭配掛點自動綁定。（2026-12-24：玩家貨船與海盜已換成程式組成的模型，見 `src/render/ships/`）
  * 實作第一座太空站 2D 場景（預渲染／AI 插畫 ＋ SVG 多邊形熱區），切入進站釋放 3D（`SpaceRenderer.dispose()`）的混合雙模式。（2026-12-25：停機坪已改為固定鏡頭的即時多邊形 3D，見 `src/render/station/`，設定在 `data/hangar.json`）

### 系統開發路線
第一階段垂直切片已完成（[`stage1_notes.md`](stage1_notes.md)）。試玩後依回饋調整數值，再從這些項目挑：
1. **存檔**：`GameState` 已是可序列化的純資料，接上 `IndexedDB` 與 `.json` 匯出／匯入即可。
2. **Web Audio API 音效**：雷射、機砲、護盾受擊、爆炸、低電量警告與引擎低頻音（於首次點擊解鎖）。
3. GDD 第十五章後續階段：多星系、自動導航、完整經濟等。
