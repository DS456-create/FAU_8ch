# FAU 封裝試量產線｜工程作品集網站（W2-2-R3 候選版）

矽光子 PIC（光子積體電路）與 8 芯 FAU（光纖陣列單元）封裝試量產線的**合成資料**工程分析網站。
這是靜態網站，只用 HTML、CSS 與原生 JavaScript：不需後端伺服器、不需建置工具，可直接部署到 GitHub Pages。唯一的第三方程式庫是本機內附的 reveal.js 6.0.2（MIT，面試展示模式用，見 `assets/vendor/reveal/README.txt`）；不使用任何外部 CDN 或網路字型。

**兩種展示模式**（共用同一份資料與計算模組）：

- **A. 工程分析模式**：完整互動網站（首頁導覽列的所有頁面）。
- **B. 面試展示模式**：<http://127.0.0.1:8000/presentation/>，或按導覽列右側「▶ 面試展示」。13 張連續投影片：← → 或空白鍵逐張換頁（↑ ↓ 同 ← →）、Esc 總覽、F 全螢幕、S 講者備註。不使用逐步顯示：每張投影片的結論進頁即完整顯示。

> **資料性質**：依公開技術資料與明示假設建立之合成製程模擬資料，不是任何真實公司、設備或產線的資料。

> **目前狀態（2026-12-25）**：W2-2-R3 候選版（13 張連續面試簡報），等待審查與人工驗收；未凍結、未部署、未建立 Git 儲存庫。唯一資料基準為 Excel V2（MD5 `171f652b…194d`）。Power BI 已停止開發，網站不再有該頁。

---

## 1. 本機啟動

網站會讀取 JSON，因此**不能直接雙擊 HTML 開啟**（瀏覽器會阻擋 `file://` 讀取資料），必須透過本機伺服器開啟。

1. 雙擊 `serve.bat`（或在此資料夾執行 `python tools/serve_local.py --port 8000`）。
2. 瀏覽器開啟 <http://127.0.0.1:8000/>。
3. 結束時，在命令視窗按 `Ctrl + C`。

`serve.bat` 優先使用 `%LOCALAPPDATA%\Programs\Python\Python312\python.exe`；找不到時改用 `py`。

`tools/serve_local.py` 與 `python -m http.server` 相同，但每個回應加上 `Cache-Control: no-cache`（瀏覽器每次都向伺服器確認，未變更時回 304），並明確指定 `.js`／`.mjs` 的 MIME 類型。W2-2 曾發生「新 HTML 搭配瀏覽器快取的舊 JS 模組」導致產品履歷卡在載入中，原因與修正見第 3.1 節。

## 2. 檔案結構

```
FAU_Photonics_PublicSite/
├─ index.html                 首頁
├─ process/index.html         ① FAU 八站製程互動圖
├─ quality/index.html         ② 生產品質儀表板
├─ e01/index.html             ③ E01 設備異常分析（AL-03）
├─ e02/index.html             ④ E02 材料固化分析（ADH-A vs ADH-B）
├─ physics/index.html         ⑤ 光學物理與工程研究限制
├─ powerbi/index.html         已停止，不發布、無任何頁面連結（只保留原始檔）
├─ data/index.html            資料與驗算（瀏覽器端驗收：230 項＋明細驗收）
├─ unit/index.html            ★ 單件產品工程履歷（W2-2；?id=U26MMDD-NNN）
├─ presentation/index.html    面試展示模式（Reveal.js，13 張連續投影片）
├─ assets/
│  ├─ css/site.css            共用樣式（淺色／深色主題、RWD、共用設計變數）
│  ├─ css/present.css         面試展示模式樣式（只作用於 presentation/）
│  ├─ js/core.js              資料載入、格式化、頁首／導覽／頁尾
│  ├─ js/kpi.js               KPI 公式（逐條對應 KPI_CONTRACT）
│  ├─ js/charts.js            輕量 SVG 圖表
│  ├─ js/timeline.js          工程事件時間軸（時點揭露規則）
│  ├─ js/acceptance.js        瀏覽器端驗收案例（原有 230 項，不變）
│  ├─ js/acceptance_detail.js 明細層驗收（W2）
│  ├─ js/trace.js             產品追溯核心：明細按需載入、單件履歷、代表性情境（兩種模式共用）
│  ├─ js/trace_charts.js      四迴路圖（兩種模式共用）
│  ├─ js/context.js           跨頁連結與「返回原分析情境」（頁首返回按鈕由 core.js 產生）
│  ├─ js/story.js             E01 四個關鍵事件摘要（E01 頁與簡報 C1 共用）
│  ├─ js/route_flow.js        八站產品流向圖：前段判退分支、重工迴圈（製程頁與簡報 A2 共用）
│  ├─ vendor/reveal/          reveal.js 6.0.2 已編譯檔（MIT，未修改）
│  ├─ js/pages/*.js           各頁程式
│  ├─ data/*.json             公開資料（由匯出工具產生，請勿手改）
│  └─ content/powerbi_status.json   已停止，不發布
├─ tools/
│  ├─ export_public_json.py   公開 JSON 匯出工具（白名單、遮蔽、掃描、驗收）
│  ├─ verify_detail_export.py 明細層獨立驗證（openpyxl 直接讀 Excel 儲存格逐格比對；產生代表產品預期值）
│  ├─ verify_story_evidence.py 簡報工程證據獨立驗證（直接讀 Excel 計算 Y 偏移、E02、代表產品等預期值）
│  ├─ site_smoke_test.py      全頁載入測試（Chrome 優先；先探測瀏覽器能否輸出 DOM）
│  ├─ stamp_asset_version.py  前端資產版本戳記（所有 CSS／JS 網址加同一個 ?v=）
│  ├─ serve_local.py          本機伺服器（no-cache 標頭）
│  └─ qa/                     互動測試、主控台／版面（4 種解析度、阻擋外部網路）、面試展示模式真實按鍵測試
├─ serve.bat                  本機伺服器（呼叫 tools/serve_local.py）
└─ .nojekyll                  GitHub Pages：關閉 Jekyll 處理
```

## 3. 更新公開資料

資料來源是與本資料夾**並列**的工程資料夾 `FAU_Photonics_Portfolio/` 中的 V2 Excel。匯出工具只**讀取**該 Excel，不會修改它，也不會把它複製進網站。

```
python tools/export_public_json.py                      # 預設來源：..\FAU_Photonics_Portfolio
python tools/export_public_json.py --source-dir <路徑>
```

匯出工具會依序執行以下檢查：

1. 比對 Excel 的 MD5（檔案指紋）是否等於定版值 `171f652b…`。不同時拒絕匯出。
2. 只輸出**欄位白名單**與**參數白名單**內的內容（依 `docs/WEBSITE_DATA_SPEC.md`）。
3. **遮蔽**由生成器參數推導的模擬事件紀錄數值，共 4 處。每條遮蔽規則都必須命中，否則中止。
4. **掃描**輸出內容：
   - 命中以下任一項即中止：隱藏參數代碼、內部真值欄位名、本機路徑、電子郵件。
   - 與事件根因機制相關的敏感關鍵字只列在主控台，由人工確認（不寫入公開的 manifest）。
5. 以輸出的 JSON **重算共同驗收案例**，必須全部通過（目前 230 / 230）；W2-1 起另執行**明細層驗收**（列數、主鍵、外鍵、逐格比對、粒度、固化配對、批次共用時間、SPC 推導；目前 71 / 71），結果寫入 `audit/W2_1_DETAIL_EXPORT_CHECKS.json`。
6. 全部通過後，才取代 `assets/data/`，並寫入 `manifest.json`（每檔的 SHA-256 雜湊值）。

同一份 Excel 執行兩次，輸出的 JSON 位元組完全相同（`manifest.json` 的時間戳除外）。

## 3.1 修改前端檔案後：更新資產版本戳記

**原因**：靜態網站的 CSS 與 ES 模組網址固定時，伺服器若沒有送 `Cache-Control`，瀏覽器會依 `Last-Modified` 推測快取數天；正常重新整理只重新確認 HTML，子資源沿用快取，結果是新頁面搭配舊模組（例如新的產品履歷頁 import 舊 `core.js` 沒有的匯出而停在載入中）。

**修正**：`tools/stamp_asset_version.py` 以全部前端檔案內容計算一個版本號，寫入每個 HTML 的 `<script src>`／`<link href>` 與每個 JS 的相對 import（`?v=版本號`）。任何前端檔案改變 → 全部網址一起改變 → 不會新舊混用。資料 JSON 由 `core.js` 以 `cache: "no-cache"` 讀取。

```
python tools/stamp_asset_version.py           # 修改任何 HTML／CSS／JS 後執行
python tools/stamp_asset_version.py --check   # 檢查（build_publish_candidate.py 會自動檢查，未更新就拒絕建置）
```

驗證：`python tools/qa/cache_version_test.py` 先重現原始問題（無戳記、無 Cache-Control），再測修正後的正常重新整理、一般導覽、雙模式互相跳轉、強制重新整理、新瀏覽器工作階段（本機標頭與 GitHub Pages `max-age=600` 標頭；根路徑與子路徑）。GitHub Pages 對所有檔案送 `max-age=600`：部署後 10 分鐘內，一般導覽可能仍顯示**完整的舊版**（不會混用）；重新整理即取得新版。

## 4. 測試

先啟動伺服器（`serve.bat`），再執行：

```
python tools/verify_detail_export.py                       # 明細層獨立驗證（不需伺服器）
python tools/verify_story_evidence.py                      # 簡報工程證據獨立驗證（不需伺服器）
python tools/site_smoke_test.py --base http://127.0.0.1:8000/
python tools/qa/run_interaction_test.py
python tools/qa/present_cdp_test.py --base http://127.0.0.1:8000/   # 面試展示模式（加 --headed 實測全螢幕）
```

- **全頁載入測試**：9 頁 × 桌面（1366 px）與手機（390 px）。檢查頁面完成載入、沒有 JavaScript 錯誤、沒有資料載入失敗訊息、站內連結有效，並在資料頁執行瀏覽器端驗收。
- **互動測試**：在 390 px 與 1366 px 寬度實際操作頁面：
  - 各頁沒有水平溢出；
  - 手機選單可以展開；
  - 製程站點可以點選；
  - 日期口徑可以切換（對照 AT-D03）；
  - 設備篩選結果正確（AL-03 為 362 件、未對準 14 件）；
  - E01 時間軸回放：拖到 07/17 16:00 之前時，時間軸本身不顯示確認根因（回放語意）；但頁面上方結論、四個關鍵事件、模型假設在任何時點都完整顯示；
  - 計算器與逐步驗算結果正確；
  - E02 可切換分層方式。

- **W2-2-R3 追加**：13 張扁平結構與順序；← → ↑ ↓ 與空白鍵逐張走完全部投影片；C4 與 E01 頁 ④⑤ 逐數一致（件數與 FPY）；E02 實驗設計的計畫時間＝事件紀錄、分配件數可加總回投入件數；物理投影片＝物理頁計算器；驗算投影片即時重算 230/230、研究限制與物理頁相同；C4／物理／驗算 → 工程頁 → 返回原投影片（含 GitHub Pages 子路徑）。
- **W2-2-R2 追加**：簡報新增證據（Y 偏移、處置落差、代表產品、E02、每日低點）與 Excel 獨立預期值比對；A1 → C3 → 產品履歷 → 返回、E02 與 D1 → 深入分析 → 返回、多層返回；方向按鈕與圖表標籤不重疊；工程模式主題切換；Power BI 退場（無連結、候選版 404）。`present_cdp_test.py` 可用 `--viewports`、`--port` 分開平行執行。
- **W2-2-R1 追加**：公開頁面無內部驗收編號與開發文字、資料說明入口、無刻意隱藏、產品流向圖、簡報 C1 四卡同時完整顯示且與 E01 頁同源、簡報總覽全部縮圖可見、每張投影片無溢出截斷、快取版本一致性（`tools/qa/cache_version_test.py`）。
- **W2 追加**：10 件代表產品的產品履歷與 Excel 獨立預期值逐欄比對、搜尋、跨頁連結與返回、Reveal.js 導覽、兩種模式計算一致性、明細驗收。

測試都使用本機已安裝的 Chrome（優先）或 Edge（無頭模式、臨時設定檔），不需要安裝其他套件。Edge 159 起 `--dump-dom` 回傳空白，冒煙測試會自動探測並跳過。

## 4.1 發布候選（W1.2）

部署時只上傳 `publish_candidate/`，不上傳本開發資料夾。步驟：

```
python tools/export_public_json.py
python tools/stamp_asset_version.py --check
python tools/build_publish_candidate.py                                   # 逐檔白名單複製 62 個檔案（含資產版本檢查）
python tools/audit_public_site.py --root publish_candidate --candidate    # 獨立安全掃描
python tools/qa/serve_candidate_for_test.py --root <候選資料夾副本> --port 8770 --log <請求紀錄>
python tools/site_smoke_test.py --base http://127.0.0.1:8770/
python tools/qa/cdp_console_check.py --base http://127.0.0.1:8770/
python tools/qa/run_interaction_test.py http://127.0.0.1:8770/__qa__/interaction_test.html
python tools/qa/present_cdp_test.py --base http://127.0.0.1:8770/
python tools/qa/export_web_acceptance.py --base http://127.0.0.1:8770/ --out audit/WEB_ACCEPTANCE_RESULTS.json --label "publish_candidate（獨立位置）"
python tools/qa/cache_version_test.py
```

`docs/CROSS_PLATFORM_ACCEPTANCE_MATRIX.md`（跨平台驗收矩陣）停在 W2-2-R1，Power BI 停止後不再更新，保留作歷史紀錄。

## 5. 安全原則（公開資料）

公開 JSON、JavaScript 和其他靜態檔案都**可以被任何人直接下載**，所以「不公開」的資料一律不放進本資料夾，而不是只在畫面上隱藏。

- **不在本資料夾的內容**：
  - 完整 Excel、CSV、V1 備份、模擬器內部真值資料夾；
  - 生成程式與設定檔；
  - 16 個模擬器內部真值參數；
  - 隨機種子、雜訊標準差、判退機率、事件劇本等生成參數。
- **工程事件**：只輸出第 1–4 層（現象、品質判定、當時懷疑、確認根因）。第 5 層「模擬器預設真因」不存在於任何輸出。確認根因標有確認時點 `confirmed_at`；時間軸回放到此時點之前不顯示（回放語意），其他頁面區塊一律直接顯示確認後的結論。
- **事件紀錄的數值**：模擬事件紀錄中由生成器參數推導的數值已遮蔽，遮蔽紀錄寫在 `manifest.json`。

## 6. 設計決定（W1）

| 決定 | 理由 |
|---|---|
| 不使用建置工具與外部函式庫（圖表自行以 SVG 繪製） | 維護與部署最簡單；可離線開啟；不用處理版本鎖定 |
| 使用系統中文字型堆疊，不載入網路字型 | 減少外部連線；設計規格建議的字型列在字型堆疊首位 |
| 公式以 HTML 排版，未使用 KaTeX | W1 的公式數量少；需要時可在 W2 加入 |
| 損耗 KPI 使用每件四迴路平均的推導欄（`U_*`） | 每件剛好 4 條迴路，平均值與迴路層級相同（AT-A14），且資料量小很多 |
| 每日 KPI 由產品層即時重算，不使用預先彙總表 | 避免兩種日期口徑同時存在、分母加倍 |

## 7. 狀態與下一步（W2-2-R3，2026-12-25）

W2-2-R3 為候選版：下一步是審查與人工驗收，之後才由使用者決定是否凍結與部署。調整內容與針對性測試見 `audit/W2_2_R3_REPORT.md`；W2-2-R2 見 `audit/W2_2_R2_REPORT.md`。

W2-2-R1 修正內容與回歸測試見 `audit/W2_2_R1_REPORT.md`；W2-1／W2-2 完成內容見 `audit/W2_DEVELOPMENT_REPORT.md`。

### W1 已完成（歷史）

**已完成**：

- 首頁與導覽；
- 六大區塊與兩個附屬頁；
- RWD（桌面、平板、手機）；
- 製程互動導覽；
- 品質儀表板（全域篩選）；
- E01、E02 頁與工程事件時間軸；
- 兩個計算器與逐步驗算；
- 研究限制、來源查證狀態；
- Power BI 待完成頁；
- 公開資料匯出工具；
- 瀏覽器端驗收與自動化測試。

**目前不做**：Power BI（已停止）；獨立 SPC 頁（原 W2-3）與共用篩選／交叉分析（原 W2-4）不在目前範圍。

**凍結後再議**：

- 單一 HTML 離線備份、部署；
- 鍵盤與螢幕閱讀器的完整無障礙檢查；
- 部署前的人工檢查清單（`WEB_PUBLIC_DATA_POLICY` §6.3）。

本資料夾**尚未**建立 Git 儲存庫，也**尚未**部署。
