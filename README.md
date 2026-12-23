# Privateer Neo

一個人＋AI 協作開發的類《Wing Commander: Privateer》太空貿易與空戰遊戲。不商業化，照「自己玩起來爽不爽」的節奏慢慢做。

* 設計規格書：[`docs/Privateer_Neo_GDD_v1.10.md`](docs/Privateer_Neo_GDD_v1.10.md)
* 瀏覽器版技術對照：[`docs/web_architecture.md`](docs/web_architecture.md)
* 目前進度：**階段 0（Web 版完成，可試飛與自動平衡驗證）**，見 [`docs/stage0_plan.md`](docs/stage0_plan.md)
* 給 AI 的規則：[`CLAUDE.md`](CLAUDE.md)
* 原 Godot 4 階段 0 程式碼已保存於分支：`archive/godot-stage0`

## 技術棧

| 項目 | 選型 |
| :--- | :--- |
| 建置與語言 | **Vite 6 ＋ TypeScript** |
| 3D 太空渲染 | **Three.js（WebGL 2）** |
| 模擬核心 | **純 TypeScript（60Hz 固定步長，Node.js 可直接執行）** |
| 資料來源 | `data/*.json`（Node 平衡腳本與瀏覽器共用單一真相來源） |

## 快速啟動

```bash
# 1. 安裝依賴
npm install

# 2. 啟動瀏覽器開發伺服器（預設 http://localhost:5173）
npm run dev

# 3. 跑 Node.js 自動戰鬥平衡驗證（不需開瀏覽器）
npm run sim:balance

# 4. 型別檢查與正式建置
npm run build
```

> Windows PowerShell 若因執行原則無法直接呼叫 `npm`，改用 `npm.cmd` 即可（例如 `npm.cmd run dev`）。

## 階段 0 操作按鍵

| 按鍵 | 功能 |
| :--- | :--- |
| `W` / `S` | 加減油門 |
| `A` / `D` | 左右偏航 |
| `↓` / `↑` | 抬頭／低頭俯仰（飛行模擬慣例） |
| `Q` / `E` | 左右翻滾 |
| `Space` | 開火 |
| `F` | 切換小型雷射（T1）／小型機砲 |
| `Shift` | 按住啟動後燃器 |
| `C` | 開關飛行輔助（慣性阻尼） |
| `T` | 在前方 800 m 生成一艘海盜靶船 |
| `O` | 開關靶船繞圈巡航（關閉時靜止方便測四區裝甲） |
| `R` | 熱重載 `data/*.json`（改完數值存檔即生效） |

## 資料夾結構

```text
PrivateerNeo/
├── index.html           網頁入口
├── package.json         指令與依賴
├── vite.config.ts       Vite 設定（開發時即時提供 data/*.json）
├── CLAUDE.md            給 AI 的開發規則
├── data/                所有遊戲數值（JSON），調手感只改這裡
│   ├── ships/           船體數值（hauler_starter.json、pirate_basic.json）
│   ├── weapons.json     武器數值
│   ├── equipment.json   設備數值
│   ├── power.json       電力規則
│   ├── effects.json     太空微塵與參考物設定
│   └── target_practice.json  靶船生成距離與巡航設定
├── docs/                GDD、Web 架構對照與階段計畫
├── src/
│   ├── sim/             純 TypeScript 模擬層（不依賴 Three.js 與 DOM）
│   ├── render/          Three.js 3D 渲染層（Camera-relative + Bloom）
│   ├── input/           鍵盤與手把 InputManager
│   ├── ui/              HUD 與除錯面板
│   └── main.ts          60Hz 固定步長主迴圈
└── tools/
    └── sim_balance.ts   Node.js 自動戰鬥平衡驗證腳本
```
