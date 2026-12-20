# 階段 0 拆解清單：會動、會打、有核心手感（Web 版）

> **引擎轉向說明**：專案已於階段 0 尾聲由 Godot 4 轉向 **Vite + TypeScript + Three.js（WebGL 2）**，並將純模擬層（`src/sim/`）與畫面層（`src/render/`）完全分離。原 Godot 4 實作完整保留於 `archive/godot-stage0` 分支。Web 技術對照見 [`docs/web_architecture.md`](web_architecture.md)。

**目標**：在進入 GDD 第十五章「第一階段：垂直切片」之前，完成可試飛、可自動跑平衡驗證的最小雛形：

1. 一艘方塊飛船，能在黑色星空中用鍵盤／手把飛、轉向，看得到太空微塵與遠處參考物。
2. 電容條＋兩種武器（雷射耗電、機砲幾乎不耗電）＋後燃器。
3. 一艘會移動的靶船：打中先扣護盾、再扣分區裝甲，打爆會炸開；支援一鍵生成與開關巡航。
4. Node.js 自動戰鬥平衡腳本（`npm run sim:balance`），直接讀取 `data/*.json` 驗證 GDD 附錄 A 數值。

---

## 0. 準備與架構

- [x] **0-1 Vite + TypeScript + Three.js 專案骨架**
  - 建立 `package.json`、`tsconfig.json`、`vite.config.ts`（即時提供 `data/*.json` 並關閉快取）。
- [x] **0-2 統一輸入層（`src/input/input_manager.ts`）**
  - 沿用原按鍵配置（`W/S` 油門、`A/D` 偏航、`↓/↑` 俯仰、`Q/E` 翻滾、`Space` 開火、`F` 切換武器、`Shift` 後燃器、`C` 飛行輔助、`R` 熱重載 JSON、`T` 生成靶船、`O` 靶船巡航開關），並支援原生手把 `Gamepad API`。
- [x] **0-3 DataDB 與單一資料來源（`src/sim/data_db.ts`）**
  - 統一讀取 `data/` 底下所有 JSON，Node 與瀏覽器共用同一份檔案，支援執行中按 `R` 熱重載。

---

## 1. 飛起來（方塊飛船＋太空微塵）

- [x] **1-1 黑色太空場景與泛光（`src/render/space_renderer.ts`）**
  - WebGL 2 ＋ 恆星方向光 ＋ `UnrealBloomPass`，採 Camera-relative rendering。
- [x] **1-2 玩家船油門推進（`src/sim/ship_sim.ts`）**
- [x] **1-3 轉向加速曲線與側傾（`turn_ramp_s`、`bank_max_deg`）**
- [x] **1-4 飛行輔助（兩段慣性阻尼 ＋ 大幅修正耗電）**
- [x] **1-5 太空微塵（`THREE.Points`）與遠處參考方塊（`THREE.InstancedMesh`）**
- [x] **1-6 除錯覆蓋層（`src/ui/debug_panel.ts`）**
- [x] **1-7 JSON 熱重載（按 `R` 或點按鈕立即重讀 `data/*.json`）**

---

## 2. 電容、武器、後燃器

- [x] **2-1 電力系統（`src/sim/power_system.ts`）**
- [x] **2-2 電容條 HUD（`src/ui/hud.ts`，低於 20% 變紅）**
- [x] **2-3 小型雷射 T1（掃掠射線防穿牆 ＋ 發光光束）**
- [x] **2-4 小型機砲與按 `F` 切換（240 發×2 彈倉、80% 穿盾）**
- [x] **2-5 電容見底差異（雷射受剩餘出力限制、機砲照常）**
- [x] **2-6 後燃器（按住 `Shift`，電容見底自動鎖住，放開解鎖）**

---

## 3. 靶船：護盾 → 分區裝甲 → 爆炸 → 巡航

- [x] **3-1 靶船與 OBB 四分區受擊判定（`front` / `port` / `starboard` / `aft`）**
- [x] **3-2 護盾與傷害計算（`src/sim/damage_model.ts`）**
- [x] **3-3 護盾回充（受擊 2 秒後每秒回充 10 點）**
- [x] **3-4 擊毀與爆炸粒子（任一分區裝甲歸零即擊毀）**
- [x] **3-5 一鍵生成靶船（按 `T` 在玩家前方 800 m 生成海盜靶船）**
- [x] **3-6 靶船繞圈巡航（以海盜飛行數值繞圈飛行，按 `O` 可切換靜止方便測分區）**
- [x] **3-7 Node.js 自動戰鬥平衡驗證（`tools/sim_balance.ts`）**

> 🏁 **里程碑 3（Web 版階段 0 完成）**：請執行 `npm run dev` 試飛並檢查下方手感問題。

---

## 階段 0 完成後的試飛檢查

1. 用兩門雷射打爆移動中的靶船大約幾秒？（可對照 `npm run sim:balance` 的理論模擬結果）
2. 選雷射與選機砲的手感與戰術是否明顯不同？
3. 後燃器用完沒電可開火時，是不是感受到取捨？
4. 鍵盤轉向順不順手？`turn_ramp_s` 或 `turn_rate_dps` 要不要在 `data/ships/hauler_starter.json` 微調？

把試飛感想記在下方後，即可進入第一階段（垂直切片：太空站 2D 介面、最小改裝、海盜行為表、脫離與降落）。
