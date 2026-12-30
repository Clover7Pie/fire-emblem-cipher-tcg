# 聖火降魔錄 Fire Emblem Cipher 網頁對戰遊戲（第二階段）

非官方粉絲作品。卡片與遊戲權利屬 Nintendo / INTELLIGENT SYSTEMS。

線上版：https://clover7pie.github.io/fire-emblem-cipher-tcg/（repo Clover7Pie/fire-emblem-cipher-tcg）

## 啟動方式

靜態網站，無 build 步驟。在本目錄起任一靜態伺服器即可，例如：

```bash
python3 -m http.server 8000
# 開 http://localhost:8000
```

P2P 使用 PeerJS 公共 broker，需連外網路。直接用 file:// 開 index.html 可能因瀏覽器擋 fetch 而讀不到 data/*.json，請用伺服器方式或 GitHub Pages。

## 內容與範圍（第二階段）

- 模式：單機 AI、AI 對 AI 觀戰、P2P 真人（PeerJS、4 位數房間碼；對手手牌只顯示張數）。
- 牌組：S01～S12 起始牌組（各 50 張）＋自由組牌器（全卡池搜尋/篩選、主人公自選、localStorage 存讀、牌組碼匯出入）；自訂牌組可用於 AI/觀戰/P2P，P2P 開局傳牌組內容並驗證合法性。起始牌組開局前也能改主人公。
- 卡池資料：3,177 印刷版本 100% 對應（data/printings.json），2,587 筆唯一卡（data/cards.json），異圖版本共用數值效果、懸停詳情列出印刷版本。來源：Serenes Forest EmblemWiki（主）＋ Fire Emblem Wiki/Fandom（補缺與交叉核對），明細見 data-src/DATA-SOURCES.md；未爬 Cipher Compendium 付費 API。
- 翻譯覆蓋（明標，未全譯）：起始牌組 276 張全譯；全卡池技能 text_zh 1,898/5,478（34.6%），未譯者顯示英文原文；卡名全譯 276、角色名譯出＋稱號英文 1,941、全英文 370。
- 場地：說明版中文場地紙（assets/board-zh.png），選單可看說明圖、場地半透明背景可開關。
- 卡圖：目前為文字佔位卡（卡號＋卡名＋顏色＋數值），待使用者提供卡圖資料夾後接上（方法見下）。

## 已完成

- 規則引擎（依綜合規則 Ver.1.35 複核修正，見 data-src/RULES-REVIEW.md）：開局（主人公費用1取出、抽6、先攻先換手、之後寶玉5）、開始/絆/出撃/行動/結束階段、絆費用總和與象徵檢查（symbols[] 優先、卡上全部象徵須在表側絆 15.1.2、無色不限）、同角色單位唯一、升級疊放、轉職付費＋抽1且繼承橫置、移動後橫置（與攻擊二選一）、先攻第一回合禁攻、攻擊射程（含 1-3/2-3/3）、支援翻牌（同角色支援失敗卡立即進退避）、必殺快照加算（戰鬥力0以下不可宣告）、神速迴避、擊破與破寶玉、寶玉0主人公被擊破進退避後敗北、牌組＋退避皆空敗北、強制進軍只限非回合玩家、[起] 費用選牌（棄牌/翻絆由玩家指定）、牌組用完洗退避重組、投降/重開。X 數值卡費用不可通常出撃（明標需效果/手動）、戰鬥力/支援力以 0 計。
- 組牌規則：牌組至少 50 張無上限、同名（卡名＝單位名＋稱號，cardNameKey）最多 4 張（異圖/重印合併計算，deckLimit 例外卡不限或另定上限）、主人公須為牌組內出撃費用 1 的卡。
- 通用效果引擎：data/effects.json 883 條定義，已自動 860/5,478 個技能（15.7%，涵蓋 767/2,587 張卡）：攻擊/防禦紋章、條件加成、光環、[起] 費用加成/抽牌/移動/重置等。詳見 EFFECTS-STATUS.md（重現：python3 data-src/build_effects.py --check）。
- 未自動效果：UI 懸停明標「未自動執行」，並提供手動操作面板（抽/棄/戰鬥力±10/移動/橫置重置/翻絆/退避/破寶玉/寶玉+1/無限區），手動操作入紀錄且 P2P 同步。
- UI：繁中、雙方完整區域、手牌、階段指示、操作提示、對戰紀錄（每列附來源卡小圖）、懸停放大卡＋完整中英效果文、效果選擇提示附來源卡小圖、組牌器懸停看完整效果。
- AI：啟發式（放絆、出撃、轉職、移動/攻擊二選一、攻擊、必殺/迴避判斷），自訂牌組沿用。

## 驗證結果

- `node tests/run.js`：203 項斷言全通過（規則、組牌驗證、主人公自選、牌組碼、P2P payload、正式資料、AI 模擬）。
- AI 對 AI：起始牌組 36 局全分勝負、0 例外、0 未完，平均 5.8 回合（先攻禁攻＋移動橫置後節奏改變，先攻勝 10/後攻勝 26，AI 未針對平衡調校，僅記錄）；自訂牌組模擬 6 局＋額外 12 局（含雙色/X 費用/deckLimit 例外卡）0 例外。
- 本機 HTTP 逐檔檢查皆 200；全部 JS 語法檢查通過；卡池驗證腳本 data-src/validate_cards.py 硬檢查全過。

## 未完成 / 未驗證（明標）

- **P2P 雙裝置未實測**：程式碼完成（含自訂牌組傳輸/驗證/reject），但未用兩台裝置驗證 PeerJS 連線與同步一致性。雙方必須同版（開局順序、移動語意、必殺計算已改，舊版會 desync）。動作同步架構下卡片身分存在雙方瀏覽器記憶體（UI 只顯示對手手牌張數），屬好友信任模型、非防作弊。
- **瀏覽器視覺未驗證**：建置環境無瀏覽器截圖工具，組牌器與費用選牌版面未經截圖檢查，需實際開頁確認；localStorage 存讀未在使用者裝置實測。
- 翻譯未全譯（見上）；效果自動化 15.7%（全卡池分母），選目標、檢索回收、條件紋章等未自動，見 EFFECTS-STATUS.md。
- 細則未完成（明標）：必殺「手牌張數修正」例外（18.4.1.2.1.1.1）未處理；X 費用卡特殊出撃方式未自動（需手動面板）；同名處理（9.2）未自動；多破寶玉效果未自動（手動破寶玉在寶玉0時不判負，可手動處理）。
- 卡池資料衝突：既有 276 張與 Serenes 有 14 個欄位不一致（保留既有值，明細 data-src/validation-report.json，待對卡圖裁決）；Serenes 與 Fandom 210 處不一致以 Serenes 為準，仍可能有未發現錯誤。屬性同義詞未統一（Armor/Armour 等），影響篩選與部分效果自動化。
- S11 為無色牌組；B02-031ST+ 等只有閃版的卡以實際卡號記錄。cards.json 約 3.4MB，載入未最佳化。

## 接卡圖的方法（使用者提供後）

1. 卡圖放使用者自己的 Drive 公開資料夾，檔名用卡號（如 B01-001SR.webp，+ 改 plus 如 B01-001SRplus.webp）。
2. 把 data/cards.json 每張卡的 "image": null 改為該卡圖片 URL，或寫小腳本依卡號批次填入；異圖版本可依 data/printings.json 對應。
3. image 有值時 UI 自動顯示圖片、懸停顯示大圖；null 時顯示文字佔位卡。不要 hotlink Cipher Compendium 卡圖（未授權）。

## 檔案結構

- index.html / css/style.css
- js/engine.js（規則引擎，Node 可載入）/ js/deck.js（組牌邏輯）/ js/ai.js / js/ui.js / js/p2p.js
- data/cards.json（2,587 張）/ data/printings.json（3,177 印刷版本）/ data/decks.json（12 副）/ data/effects.json（883 條效果定義）
- assets/board-zh.png（說明版場地紙；deploy 版內嵌於首頁）
- tests/run.js（node tests/run.js）
- EFFECTS-STATUS.md（效果自動化彙總）
- data-src/（資料來源、規則複核、原始研究檔與建置腳本，部署時可不帶）
