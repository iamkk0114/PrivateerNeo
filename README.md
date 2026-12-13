# Privateer Neo

一個人＋AI 協作開發的類《Wing Commander: Privateer》太空貿易與空戰遊戲。不商業化，照「自己玩起來爽不爽」的節奏慢慢做。

* 設計規格書：[`docs/Privateer_Neo_GDD_v1.10.md`](docs/Privateer_Neo_GDD_v1.10.md)
* 目前進度：**階段 0**，見 [`docs/stage0_plan.md`](docs/stage0_plan.md)
* 給 AI 的規則：[`CLAUDE.md`](CLAUDE.md)

## 版本鎖定

| 項目 | 版本 |
| :--- | :--- |
| 引擎 | **Godot 4.7.2 stable**（官方標準版，單精度，非 .NET／Mono 版） |
| 語言 | **GDScript**（不使用 C#） |
| 渲染 | Forward+ |

升級 Godot 版本前先開分支測試，確認沒問題再改這張表。

## 第一次打開專案

1. 到 Godot 官網下載 **Godot 4.7.2 stable 標準版**（不是 .NET 版），解壓縮後直接執行，不用安裝。
2. 把這個 repo 下載到自己電腦（建議用 [GitHub Desktop](https://desktop.github.com/)：File → Clone repository）。
3. 打開 Godot，在「專案管理員」按 **匯入（Import）**，選 repo 資料夾裡的 `project.godot`，按「匯入並編輯」。
4. 第一次開啟時 Godot 會建立 `.godot/` 快取資料夾，這是正常的，已設定不進版控。
5. 按 **F5** 執行遊戲。還沒設定主場景時，Godot 會請你選一個場景當主場景，照階段 0 清單做即可。

## 資料夾結構

```
PrivateerNeo/
├── project.godot        Godot 專案設定（盡量用編輯器改）
├── CLAUDE.md            給 AI 的開發規則
├── docs/                GDD 與開發計畫
├── data/                所有遊戲數值（JSON），調手感只改這裡
│   ├── ships/           船體數值（一艘一檔）
│   ├── weapons.json     武器數值
│   ├── equipment.json   設備數值（後燃器、反應爐、護盾產生器…）
│   └── power.json       電力規則（固定負載、引擎耗電、警告門檻…）
├── scenes/              .tscn 場景檔（由 Sam 在編輯器建立）
│   ├── space/           太空場景
│   ├── ships/           船艦
│   ├── weapons/         投射物、武器特效
│   ├── ui/              HUD、介面
│   └── debug/           除錯用場景
├── scripts/             .gd 腳本（AI 主要寫這裡），子資料夾對應 scenes/
│   ├── autoload/        全域單例（DataDB、GameState…）
│   ├── ships/
│   ├── weapons/
│   ├── systems/         電力、傷害等與場景無關的邏輯
│   ├── ui/
│   └── debug/
└── assets/              模型、貼圖、音效、字型
```

## 先認識四個 Godot 名詞

看懂這四個，就看得懂 AI 寫的大部分程式碼：

| 名詞 | 一句話解釋 |
| :--- | :--- |
| **Node（節點）** | 遊戲裡的一個零件，例如一個方塊、一盞燈、一台攝影機。節點可以有子節點，組成一棵樹。 |
| **Scene（場景）** | 存成 `.tscn` 檔的一棵節點樹。一艘船是一個場景，整個太空也是一個場景，場景可以放進另一個場景。 |
| **Signal（訊號）** | 節點發出的通知，例如「被打中了」。別的節點可以「連接」這個訊號，收到時執行自己的函式。 |
| **Autoload（全域單例）** | 遊戲一啟動就存在、任何地方都能叫用的腳本，例如讀 JSON 的 `DataDB`。在「專案設定 → Autoload」註冊。 |

## 跟 AI 一起開發的節奏

1. 從 `docs/stage0_plan.md` 挑**下一個**小步驟，一次只做一步。
2. 需要節點的步驟：自己在 Godot 編輯器拉節點、存場景。
3. 請 AI 寫掛在節點上的 `.gd` 腳本，或改 `data/` 裡的 JSON。
4. 按 **F5** 測試。能跑就 commit；不能跑就把 Godot 下方「除錯器／輸出」面板的紅字整段貼給 AI。
5. 在清單上打勾，進下一步。
