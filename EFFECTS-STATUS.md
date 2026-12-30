# 效果自動化狀態（EFFECTS-STATUS）

> 全卡池（`data/cards.json`，2,587 張唯一卡、5,478 個技能）的效果自動化彙總。
> `data/effects.json` 為正式定義，由 `data-src/build_effects.py` 嚴格模式比對產生。
> 異圖共用同一 cardCode，不需另寫定義。規則權威：綜合規則 Ver.1.35。

## 原則

- 只對「整段英文技能文字完全符合模式、引擎能正確結算」的技能寫定義；
  比對全段錨定，多一個未支援子句就不自動化，列入未自動分類明標。
- 沒有自動定義的效果不會假裝執行：UI 卡片詳情標示「未自動執行」，
  手動操作面板提供抽牌/棄牌/戰鬥力 ±10/移動/橫置重置/翻絆/退避/破寶玉/
  寶玉 +1/無限區/手牌放絆/退避區回收與登場等基本操作（寫入紀錄、P2P 同步）。

## 正式彙總（2026-12-31，第三階段）

| 項目 | 數量 |
|---|---|
| 卡片總數 | 2,587 張 |
| 技能總數 | 5,478 個 |
| 效果定義總數 | 2,634 條（第二階段 883 條） |
| 已自動技能 | **2,567 個（46.9%）**（第二階段 860 個、15.7%） |
| 未自動技能 | 2,911 個 |
| 至少 1 個技能已自動的卡 | 1,774 張（68.6%） |
| 全部技能皆已自動的卡 | 604 張 |
| 部分自動的卡 | 1,170 張 |
| 完全未自動的卡 | 813 張 |

覆蓋率計算：技能計為已自動，當且僅當 `effects.json` 中該卡號下有 `name_en`
相同的定義（已驗證無同卡同名技能）。一技能可有多條定義，技能數只計一次。
重跑產生腳本為冪等，既有定義逐字保留為前綴（本次修正 7 條不可能條件的
非主人公擊破定義後重新產生，見下方規則例外）。

```sh
python3 data-src/build_effects.py            # 合併產生並印統計
python3 data-src/build_effects.py --dry-run  # 只印統計
python3 data-src/build_effects.py --check    # 驗證 effects.json 欄位在引擎支援集合內
node tests/run.js                            # 241 斷言（含 AI 對 AI 36 局模擬）
```

### 定義依 trigger 統計（2,634 條）

| trigger | 數量 | 說明 |
|---|---|---|
| onSupportSuccess | 856 | 紋章：攻擊/防禦加成、奇蹟、神射、英雄、飛行、魔道、命運、黑暗、盜賊、龍族/聖血、條件加成 |
| activate | 737 | [起] 含選目標（味方/敵方/退避區/手牌/絆/牌組）、複合費用 |
| onAttack | 445 | [常] 攻擊加成（含否定/OR/支援卡條件） |
| aura | 264 | [常] 光環（自身/全體/其他/主人公/指定名味方/敵全體、回合限定、不可擊破、不可被攻擊） |
| onDefense | 156 | [常] 防禦加成 |
| onDestroyEnemy | 79 | 擊破敵方/主人公（破寶玉只觸發主人公專用） |
| onAttackEnd | 30 | 攻擊結束（多為可選移動 Canto） |
| onDeploy | 22 | 登場時（含可選支付費用） |
| onTurnStart / onTurnEnd | 11 / 10 | 回合開始/結束 |
| onEnemyDestroyed | 7 | 敵方單位被擊破時 |
| onAllyDeploy | 6 | 他味方登場/轉職時 |
| onMcAttacked | 5 | 主人公被攻擊時 |
| onOrbDestroyed | 3 | 寶玉被破壞時 |
| onDestroyed | 2 | 自身被擊破時 |
| spec | 1 | X 費用＝寶玉數 |

effect.type 分布：power 1497、moveTarget 146、recoverToHand 138、
chooseMoveAlly 132、noCritical 122、drawThenDiscard 98、moveSelf 59、
orbBreak 58、draw 51、range 43、composite 41、noEvadeNonMC 35、
opponentDiscard 32、destroyTarget 28、drawThenDeckTop 23、immuneDestroy 21、
revealOpponentTopMayRetreat 20、untapSelf 16、moveSupportedAtCombatEnd 15、
handToBondOptional 7、untapTarget 7、canAttackBackLine 6、noEvade 6、
chooseMoveEnemy 6、revealOwnTopMayRetreat 5、cannotBeAttacked 5、
deployChosen 5、bondToHand 3、handToBond 3、flipBondUp 2、
moveMainCharacter 2、deckToHand 1、deployCostEqualsOrbs 1。
oncePerTurn 397 條（所有 trigger 皆強制）、optional 115 條、選目標 388 條。

### 第三階段新增模式（build_effects.py 模式統計，matched 技能數）

| 模式 | 技能數 | 內容 |
|---|---:|---|
| act（擴充後總計） | 737 | [起] 選目標移動/加成/破壞/退避/橫置重置、回收（Heal 等）、搜尋牌組、手牌放絆、絆回手、登場、取得射程/屬性、不可迴避、破寶玉數、後衛攻擊；費用含棄指定卡、翻指定絆、橫置味方（屬性/紋章/卡名/費用上限）、橫置主人公、送絆退避、自身退避/擊破；條件含列/絆數/表裏絆/未橫置/味方名 |
| supp_general | 547 | 奇蹟（不可必殺）122、飛行/掩護（選味方移動）約 132、魔道抽棄、命運抽放牌頂、黑暗對手棄牌、盜賊看對手牌頂、龍族/聖血手牌放絆、英雄破寶玉 2、神射不可迴避、被支援單位屬性/紋章/顏色/卡名/無紋章條件加成、戰鬥結束移動攻擊單位 |
| cont_general | 368 | 非魔道等否定屬性、OR 屬性、非主人公/登場費用條件、支援卡名/紋章/屬性/顏色、味方名存在/數量、屬性/紋章味方數、手牌/絆/寶玉數、絆紋章數、指定名味方/主人公/全體光環、回合限定光環、不可被擊破、不可被攻擊 |
| auto_general | 168 | 每回合 1 次、可選支付費用（先確認再付）、選目標佇列、攻擊結束、回合結束、他味方登場/轉職、主人公被攻擊、寶玉破壞、敵被擊破、等級/轉職技能門檻 |
| spec | 1 | B22-012SR 出撃費用＝寶玉數 |

Armor：協調者已把 cards.json 的 Armour 統一為 Armor，
`targetAffinity: "Armor"`（重甲熟練/特效）已安全啟用。

## 選目標與待決選擇流程（engine + UI）

- [起] 選目標：UI 點技能後進入選擇模式，合法單位高亮、合法卡片以
  小圖＋名稱列出（懸停/點擊看大圖與完整效果文）；費用選擇（棄牌、翻絆、
  橫置味方、送絆）同流程；「取消選擇」可取消（尚未支付費用）；
  選滿才可確認。引擎在支付前驗證全部目標/費用，非法或未指定直接拒絕、
  不付費用、不隨機代選。
- 觸發效果的待決選擇（state.pendingChoice 佇列）：可選效果顯示
  「發動/不發動」（不發動不付費用）；必選效果（魔道紋章棄牌、同名處理等）
  不可取消。提示附來源卡小圖，候選附小圖，懸停大圖＋完整效果文。
  待決期間其他行動被引擎擋下（投降除外），回合結束效果的選擇完成後才換回合。
- AI 對手/AI 對 AI：UI 排程層以保守策略代選（主人公優先/第一候選、
  可選效果發動、失敗則不發動）；必殺/迴避被不可必殺/不可迴避拒絕時
  自動改為不宣告，避免卡死。ai.js 本身未改（見下方 AI 介面影響）。

## 規則例外四項（第三階段）

1. **必殺手牌張數修正例外（18.4.1.2.1.1.1）**：必殺費用卡先棄至退避區，
   再以棄牌後的手牌張數等狀態計算快照加成；之後的戰鬥力變化不再倍增。
   專測：手牌 ≤3 時 +20 光環，4 張宣告必殺棄至 3 張，快照 80、總計 160。
2. **X 費用特殊出撃**：全池僅 B22-012SR「Gateway」為費用＝寶玉數
   （0 寶玉時 0）。`deployCostOf` 以目前寶玉數計算，登場/轉職/費用篩選
   皆用有效費用；其他 X 費用卡（無定義）仍不可通常登場。專測 5/3 寶玉。
3. **同名處理（9.2）**：效果登場與手動退避區登場後檢查同角色名單位；
   含主人公時自動保留主人公、其餘退避；不含主人公時強制待決選擇
   保留 1 個、其餘退避（退避不觸發被擊破效果），之後再查強制進軍。專測。
4. **多破寶玉（9.3.1.2.3.1）**：英雄紋章等 orbBreak 2 進戰鬥結算；
   寶玉不足時現有寶玉全破、主人公留在場上；0 寶玉被擊破則主人公
   退避並敗北。專測 1 寶玉被破 2 的情形。
   附帶修正：破寶玉不再觸發泛用「擊破敵方」效果，只觸發主人公專用者；
   退避（retreat）不再觸發被擊破效果；7 條同時帶 targetIsMC 與
   targetNotMC 的不可能條件定義已修正重產。

## 未自動技能分類（2,911 個）

`python3 data-src/build_effects.py --dry-run` 可重現。引擎機制多已具備
（選目標、待決佇列、可選費用、每回合 1 次、對手回合結束持續等），
未自動主因是本文為複合/多段/特殊時機，嚴格全段比對未命中，
寧可明標不寫錯定義：

| 數量 | 分類 |
|---:|---|
| 518 | [起] 選目標複雜變體（多目標/條件/複合） |
| 217 | SPEC/BOND/HAND/CCS 特殊技能（組牌限制、絆區/手牌發動、視為紋章/屬性/卡名、登場限制） |
| 215 | [自] 每回合 1 次複雜觸發/本文 |
| 172 | [常] 味方存在/數量/特定味方複雜條件 |
| 170 | [自] 支付費用複雜觸發/本文 |
| 164 | [起] 其他（複合效果/特殊費用/條件） |
| 144 | [自] 選目標複雜變體 |
| 142 | [常] 不可被擊破/不可攻擊等限制（多數變體；同列指定名/後衛等已自動 26 條） |
| 106 | SUPP 其他紋章（費用支付/時機/選擇） |
| 101 | [自] 其他觸發/條件/複合 |
| 89 | SUPP 條件紋章變體 |
| 78 | [起] 取得射程/屬性/技能複雜變體 |
| 78 | 轉職/等級技能（本文複雜；Level Skill X 的 X 數值資料未提供，不自動） |
| 71 | [常] 取得射程/屬性/技能（視為紋章/屬性/卡名多數未自動） |
| 50 | [自] 攻擊結束/回合結束複雜本文 |
| 49 | [常] OR 條件複雜變體 |
| 47 | [自] 他單位登場/轉職複合 |
| 42 | [常] 其他條件/特殊常駐 |
| 41 | [自] 擊破相關複合/條件 |
| 37 | [常] 比例加成（每名味方/每張卡 +X，動態值未實作） |
| 35 | [起] 破壞單位/寶玉複雜變體 |
| 32+32 | [常] 手牌/寶玉複雜條件；[起] 持續至對手回合結束複雜變體 |
| 25 | SUPP 忍術/幻影/抵抗紋章（支援卡登場，支援卡去向機制未實作） |
| 其餘約 290 | 棄牌/費用值/絆種類/不可迴避/支援卡/看寶玉/寶玉操作/黑暗/英雄/飛行/橫置味方/魔道/龍族/非主人公/光環/未橫置/否定屬性/奇蹟/盜賊/其他等變體（逐項見 --dry-run） |

已知引擎/資料限制（明標）：

- 寶玉表裏狀態未建模：翻寶玉/看寶玉效果未自動。
- 「視為紋章/屬性/卡名」（treated as）未實作。
- Level Skill X：資料無 X 數值，未自動（數字等級與轉職技能已自動，
  轉職以「疊放 >1 且頂卡有轉職費用」近似）。
- 絆紋章數條件只計表側絆（裏側絆不參照其卡面記述）。
- 效果登場（deployChosen）預設前衛，UI 尚未提供列選擇。
- 搜尋牌組 UI 列出自己牌組候選卡（友誼對局信任模型，與 P2P 卡牌身分
  存在於客戶端記憶體的既有取捨一致）。
- 防禦側「此單位不可迴避」常駐未自動。

## 效果定義格式（data/effects.json）

```jsonc
{
  "B06-059N": [{
    "id": "b06-059n-0", "trigger": "activate",
    "name_en": "Heal", "name_zh": "…",
    "cost": { "tap": true, "flipBond": 2 },
    "oncePerTurn": true, "optional": true,
    "condition": { "minBonds": 4 },
    "target": "chooseRetreatCard",
    "targetFilter": { "unitNameNot": "Elise" },
    "targetCount": 2,
    "effect": { "type": "recoverToHand" }
  }]
}
```

- trigger：activate/aura/onAttack/onDefense/onSupportSuccess/onDeploy/
  onDestroyEnemy/onAttackEnd/onTurnStart/onTurnEnd/onAllyDeploy/
  onMcAttacked/onOrbDestroyed/onEnemyDestroyed/onDestroyed/spec。
- target：self/allAllies/otherAllies/mainCharacter/namedAlly/supportedUnit/
  deployedUnit/chooseAlly/chooseOtherAlly/chooseEnemy/chooseUnit/
  chooseRetreatCard/chooseHandCard/chooseBondCard/chooseDeckCard
  （targetCount 可為數字或 "any"）。
- cost：tap、discard(+discardFilter)、flipBond(+flipBondFilter)、
  tapAlly{count,other,affinity,symbol,unitName,deployCostMax}、tapMC、
  sendBond、sendFaceDownBond、destroySelf、retreatSelf。
- condition：列、回合、絆/手牌/寶玉數、味方名/屬性/紋章/費用數、絆紋章數、
  目標屬性（含否定/OR/顏色/紋章/費用）、被支援單位條件、支援卡條件、
  疊放張數、轉職、登場單位條件等（完整集合見 build_effects.py 的
  SUPPORTED_* 與 engine.js conditionOk）。
- effect：power（duration: combat/turn/opponentTurnEnd）、draw、
  drawThenDiscard、drawThenDeckTop、opponentDiscard、moveSelf/moveTarget/
  chooseMoveAlly/chooseMoveEnemy/moveMainCharacter、tapTarget/untapTarget/
  untapSelf、destroyTarget、retreatTarget、recoverToHand、deckToHand、
  handToBond、bondToHand、deployChosen、flipBondUp、flipChosenBond、
  addOrb、range、acquireAffinity、noCritical、noEvade、noEvadeNonMC、
  orbBreak、canAttackBackLine、immuneDestroy、cannotBeAttacked、
  revealOpponentTopMayRetreat、revealOwnTopMayRetreat、handToBondOptional、
  moveSupportedAtCombatEnd、deployCostEqualsOrbs、composite（多段）。

## P2P 相容性

`js/p2p.js` 同步整個 action 物件，新欄位（resolveChoice、targetUnitId(s)、
targetUid(s)、discardUids、flipBondIndexes/Uids、costUnitIds、
sendBondIndexes、manual recover/deploy）皆可 JSON 序列化，p2p.js 無需改碼。
但待決選擇佇列由引擎確定性產生，**雙方必須使用同一版 engine + effects**
（舊版客戶端無法結算新 action/定義），屬需同版。

## AI 介面影響（ai.js 由另一線處理，本次未改）

- ai.js 目前只主動發動 draw/flipBondUp/addOrb/power 且不帶目標欄位：
  選目標型 power 會被引擎拒絕（不付費用、不卡死），AI 不會主動用
  移動/回收/破壞等新 [起]；待決選擇由 UI 排程層代選（AI 對 AI 亦然）。
- decideCritical/decideEvade 應檢查 pendingCombat.noCritical / noEvade /
  noEvadeNonMC；目前 UI 與測試 harness 在被拒絕時改為不宣告。
- X 費用卡 B22-012SR：ai.js 以 deployCost==null 排除，不會登場；
  engine 提供 deployCostOf(state, player, card) 供 AI 線使用。
- engine 新增匯出：legalTargetUnits、legalTargetCards、deployCostOf、
  effectiveRange、affinitiesOf、canPayCost、costTapAllyCandidates、
  checkSameName、conditionOk、cardMatchesFilter、unitMatchesFilter。
