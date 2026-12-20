# GDD v1.10 瀏覽器（Web）版技術對照

本文件補充 [`Privateer_Neo_GDD_v1.10.md`](Privateer_Neo_GDD_v1.10.md) 中原本以 Godot 4 撰寫的引擎實作章節，對應為 **Vite + TypeScript + Three.js（WebGL 2）** 實作規格。所有遊戲設計規則（電力、三維限制、武器、分區傷害、經濟、NPC、任務）維持不變。

---

## 一、核心架構原則

1. **模擬層（`src/sim/`）完全脫鉤渲染與瀏覽器 DOM**
   * 固定步長 `dt = 1/60` 秒推進，搭配可控種子亂數（`SeededRng`）。
   * 可直接透過 `npm run sim:balance` 在 Node.js 執行數百場戰鬥模擬，驗證 GDD 附錄 A 的交戰時間與電容耗盡節奏。
2. **Camera-relative Rendering ＋ JS 原生雙精度**
   * 邏輯層直接使用 JavaScript IEEE 754 64-bit 雙精度座標，無遠距精度抖動問題。
   * Three.js 渲染前將所有物體座標扣除玩家座標，維持玩家於渲染原點 `(0, 0, 0)`，省去 Floating Origin 物理平移與重編雙精度引擎的成本。
3. **單一資料來源（`data/*.json`）**
   * Node 平衡腳本與瀏覽器本體讀取同一份 `data/` 目錄；開發模式下按 **R** 直接從磁碟重新 fetch，不經瀏覽器快取。

---

## 二、原 GDD（Godot 4）→ Web 實作對照表

| GDD 章節／原 Godot 規劃 | 瀏覽器（Web）對應實作 |
| :--- | :--- |
| **一、常駐單例** (`Autoload`: `DataDB` / `GameState` / `WorldManager`) | TypeScript 模組實例（`src/sim/data_db.ts` 等），未來接 React UI 時以輕量 Store 橋接 |
| **一、座標精度** (Floating Origin / 雙精度編譯版) | JS 雙精度邏輯座標 ＋ Camera-relative rendering |
| **一、2.5D 駕駛艙分層** (`CanvasLayer 0 ~ 3`) | `Layer 0` WebGL Canvas；`Layer 1` HUD 投影層；`Layer 2` 2D 預渲染駕駛艙框架 PNG ＋ CSS 視差晃動；`Layer 3` MFD 與常駐儀表 |
| **一、太空微塵** (`GPUParticles3D` / `MultiMeshInstance3D`) | `THREE.Points`（世界座標取模繞回玩家周圍） |
| **一、進站釋放 3D 場景** (`queue_free()`) | 呼叫 `SpaceRenderer.dispose()` 完整釋放 geometry / material / composer / renderer |
| **一、改裝廠 3D 預覽** (`SubViewport`) | 改裝頁內嵌小型獨立 Three.js Canvas |
| **一、太空站不規則熱區** (`TextureButton` + `BitMap`) | SVG Overlay 多邊形熱區 |
| **十二、操控** (`InputMap` 鍵盤 ＋ 手把) | `InputManager`（KeyboardEvent ＋ 原生 `Gamepad API`） |
| **十三、存檔與暫存** | `IndexedDB` ＋ 標準 `.json` 匯出／匯入（全瀏覽器相容） |
| **十四、除錯工具** | 左上角浮動除錯面板（FPS、淨電力、命中紀錄、熱重載 JSON、一鍵生成靶船、巡航開關） |
| **十六、小行星帶** (`MultiMeshInstance3D`) | `THREE.InstancedMesh` |
| **十六、泛光** (`WorldEnvironment` Glow) | `EffectComposer` ＋ `UnrealBloomPass` |

---

## 三、跨瀏覽器相容性準則

* 鎖定 **WebGL 2**（桌面 Chrome / Edge / Firefox / Safari 全支援），暫不強制使用 WebGPU。
* 不依賴 Chromium 限定的 `File System Access API`，存檔與 Mod 一律採 `IndexedDB` ＋ 標準檔案匯出／匯入。
* 音效（未來接入 `Web Audio API`）於首次玩家點擊事件中初始化解鎖。
