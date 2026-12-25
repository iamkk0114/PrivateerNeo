# Privateer Neo

一個人＋AI 協作開發的類《Wing Commander: Privateer》太空貿易與空戰遊戲。不商業化，照「自己玩起來爽不爽」的節奏慢慢做。

* 設計規格書：[`docs/Privateer_Neo_GDD_v1.10.md`](docs/Privateer_Neo_GDD_v1.10.md)
* 瀏覽器版技術對照：[`docs/web_architecture.md`](docs/web_architecture.md)
* 目前進度：**第一階段垂直切片（可玩完整一輪）**，試玩順序與暫定做法見 [`docs/stage1_notes.md`](docs/stage1_notes.md)
* 給 AI 的規則：[`CLAUDE.md`](CLAUDE.md)
* 原 Godot 4 階段 0 程式碼已保存於分支：`archive/godot-stage0`

## 技術棧

| 項目 | 選型 |
| :--- | :--- |
| 建置與語言 | **Vite 6 ＋ TypeScript** |
| 3D 太空渲染 | **Three.js（WebGL 2）** |
| 太空站介面 | **React 19** |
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

# 4. 規則檢查、遭遇戰統計、完整一輪自動試玩
npm run sim:checks
npm run sim:encounter
npm run sim:loop

# 5. 型別檢查與正式建置
npm run build

# 6. 敵機架數壓力測試頁（自動開瀏覽器，設定在 data/stress_test.json）
npm run stress

# 7. 船艦展示頁：11 艘船旋轉近看（自動開瀏覽器，尺寸與配色在 data/ship_gallery.json）
npm run ships

# 8. 檢查每艘船的面數，砲口會不會打到自己、推力線有沒有對準重心，遊戲的受擊範圍與砲口有沒有對上模型
npm run ships:check

# 9. 把船艦展示頁打包成免安裝的單一 HTML（dist/ship_gallery_single.html）
npm run ships:single
```

> Windows PowerShell 若因執行原則無法直接呼叫 `npm`，改用 `npm.cmd` 即可（例如 `npm.cmd run dev`）。

## 操作按鍵

全部可按 `Esc` 自訂，也支援手把。

| 按鍵 | 功能 |
| :--- | :--- |
| `W` / `S` | 加減油門 |
| `Q` / `E` | 左右偏航 |
| `↓` / `↑` | 抬頭／低頭俯仰（飛行模擬慣例） |
| `A` / `D` | 左右翻滾 |
| `Space` | 開火 |
| `F` | 切換火力群組（全部／只用雷射／只用機砲） |
| `Shift` | 按住啟動後燃器 |
| `C` | 開關飛行輔助（慣性阻尼） |
| `Z` | 切換能量優先模式（均衡／攻擊／防禦／機動） |
| `X` | 開關護盾回充 |
| `J` | 緊急躍遷：充能、就緒後再按一次啟動 |
| `N` | 切換導航點 |
| `G` | 請求降落（太空站 1,500 m 內，戰鬥中 500 m 內） |
| `P` | 繳清罰款（通緝犯） |
| `Y` / `U` | 接受／拒絕海盜勒索 |
| `B` | 拋棄一櫃貨物 |
| `M` / `,` | 切換左／右 MFD 頁面 |
| `V` | 駕駛艙／後方視角 |

除錯用：

| 按鍵 | 功能 |
| :--- | :--- |
| `I` | 在附近生成一艘海盜 |
| `T` | 在前方生成一艘靶船 |
| `O` | 開關靶船繞圈巡航 |
| `R` | 熱重載 `data/*.json`（改完數值存檔即生效） |

## 資料夾結構

```text
PrivateerNeo/
├── index.html           網頁入口
├── stress.html          敵機架數壓力測試頁（不影響遊戲）
├── ship_gallery.html    船艦展示頁（和遊戲共用 src/render/ships/ 的模型）
├── package.json         指令與依賴
├── vite.config.ts       Vite 設定（開發時即時提供 data/*.json）
├── CLAUDE.md            給 AI 的開發規則
├── data/                所有遊戲數值（JSON），調手感只改這裡
│   ├── ships/           船體數值（hauler_starter.json、pirate_basic.json）
│   ├── weapons.json     武器數值
│   ├── equipment.json   設備數值
│   ├── power.json       電力規則
│   ├── behaviors/       海盜行為表
│   ├── encounters.json  遭遇生成與脫離
│   ├── system.json      星系、導航點、小石塊與小行星、漂流貨櫃
│   ├── station.json     太空站外形、降落與罰款
│   ├── commodities.json、market.json  商品、行情與折抵
│   ├── strings_zh_tw.json  遊戲文字
│   ├── effects.json     太空微塵設定
│   └── target_practice.json  靶船生成距離與巡航設定
├── docs/                GDD、Web 架構對照與階段計畫
├── src/
│   ├── sim/             純 TypeScript 模擬層（不依賴 Three.js 與 DOM）
│   ├── render/          Three.js 3D 渲染層（Camera-relative + Bloom）
│   ├── input/           鍵盤與手把 InputManager
│   ├── ui/              HUD、MFD、除錯面板；station/ 是 React 太空站介面
│   └── main.ts          60Hz 固定步長主迴圈
└── tools/
    ├── sim_balance.ts   戰鬥平衡驗證
    ├── sim_checks.ts    規則檢查
    ├── sim_encounter.ts 遭遇戰統計
    └── sim_loop.ts      完整一輪自動試玩
```
