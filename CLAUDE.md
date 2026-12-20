# CLAUDE.md — 給 AI 協作者的開發規則（Web 版）

這份檔案是每次 AI 協助開發時都要遵守的規則。開發者 Sam 一個人透過 AI 協作開發、不商業化。
> 原 Godot 4 階段 0 實作已完整保留在 git 分支 `archive/godot-stage0`。

## 1. 技術棧與分層（最重要）

* **前端建置與語言**：`Vite 6` ＋ `TypeScript`（strict 模式）
* **3D 渲染**：`Three.js`（鎖定 **WebGL 2**，先不追 WebGPU）
* **2D 介面**：階段 0 先用極簡 DOM/CSS；第一階段進入太空站複雜介面時再引入 React
* **架構硬規則：模擬層與畫面層完全分離**
  * `src/sim/`：**嚴禁 import `three` 或任何瀏覽器 DOM / `window` API**。必須能在 Node.js 下直接執行（用於自動戰鬥平衡驗證與單元測試）。
  * `src/render/`：只讀 `WorldSim` 狀態並渲染，採 Camera-relative rendering（渲染前減去玩家座標，搭配 JS 雙精度邏輯座標，不需 Floating Origin 平移）。
  * `src/ui/`：只負責顯示狀態與發送操作事件，不直接改寫物理與模擬公式。
  * **固定時間步長**：模擬層一律以 `dt = 1/60` 推進，亂數必須透過 `SeededRng` 傳入，禁止在模擬核心中直接呼叫 `Math.random()`。

## 2. 數值一律放 JSON（單一真相來源）

* 所有可調數值放專案根目錄 `data/`，程式碼裡不寫死平衡數字。
* **Node 平衡測試腳本與瀏覽器遊戲讀取同一份 `data/*.json`**。
* 度量單位照 GDD 第三章 1-1 節：重量 `1 = 100 g`（`mass_u`）、空間 `1 = 1 L`（`volume_l`）、能量 `1 = 1 E`、貨幣 `1 = 1 Cr`，一律整數；速度與角度可用浮點數（`m/s`、`dps`）。
* JSON 欄位用 `snake_case` 並加單位字尾（例如 `max_speed_mps`、`turn_rate_dps`、`energy_per_shot_e`）。
* 執行中按 **R** 可熱重載全部 `data/*.json`（Vite middleware 關閉快取直接讀磁碟）。

## 3. 跨瀏覽器避坑原則

* 鎖定 WebGL 2（Chrome / Edge / Firefox / Safari 全支援）。
* 存檔與 Mod 一律採 `IndexedDB` ＋ 標準 `.json` 下載／上傳，不依賴 Chromium 限定的 `File System Access API`。
* 進出太空站卸載 3D 場景時，必須透過 `SpaceRenderer.dispose()` 釋放 WebGL 幾何、材質與後處理資源。

## 4. 命名與資料夾結構

* 檔案與資料夾：`snake_case`（如 `power_system.ts`、`world_sim.ts`）
* 類別與介面：`PascalCase`（如 `PowerSystem`、`ShipConfig`）
* 函式與變數：`camelCase`（對齊 TypeScript 慣例）；JSON 欄位維持 `snake_case`
* 目錄分工：
  * `data/`：所有 JSON 數值
  * `docs/`：GDD、Web 架構對照、階段計畫
  * `src/sim/`：純 TS 模擬核心（Node 可跑）
  * `src/render/`：Three.js 3D 渲染
  * `src/input/`：鍵盤＋手把輸入
  * `src/ui/`：HUD、除錯面板、未來太空站 2D 介面
  * `tools/`：Node 自動平衡驗證與開發腳本

## 5. 工作方式與 Git

* 每次只做一個小步驟，做完執行 `npm run typecheck`、`npm run build` 與 `npm run sim:balance` 驗證，確認通過再 commit。
* `main` 永遠保持可建置、可執行。
* 文件、註解、commit 訊息一律使用**繁體中文**，程式碼識別字用英文。
