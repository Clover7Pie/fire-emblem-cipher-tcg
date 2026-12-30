# 效果自動化狀態（EFFECTS-STATUS）

> 全卡池（`data/cards.json`，2,587 張唯一卡、5,478 個技能）的效果自動化彙總。
> `data/effects.json` 為正式定義，由 `data-src/build_effects.py` 嚴格模式比對產生。
> 異圖共用同一 cardCode，不需另寫定義。規則權威：綜合規則 Ver.1.35。

## 原則

- 只對「整段英文技能文字完全符合模式、引擎能正確結算」的技能寫定義；
  比對全段錨定，多一個未支援子句就不自動化，列入未自動分類明標。
- 沒有自動定義的效果不會假裝執行：UI 卡片詳情標示「未自動執行」，
  手動操作面板提供抽牌/棄牌/戰鬥力 ±10±20/支援力 ±10/射程設定/移動/
  橫置重置/翻絆/退避/擊破/破寶玉/寶玉 +1/寶玉翻面/無限區/手牌放絆/
  退避區回收與登場/牌組搜尋（選卡至手牌/登場/絆區，選後自動洗牌）/
  洗牌/對手棄牌（隨機或對手自選，不指定對手手牌內容）等操作
  （寫入紀錄並統一附來源卡、P2P 同步；搜尋候選只呈現給搜尋者本人，
  對手只看到搜尋中/已選張數）。手動修正（戰鬥力/支援力/射程）回合結束
  不自動清除（比照既有戰鬥力修正慣例），效果結束由玩家手動清除。

## 正式彙總（2026-12-31，第五階段）

| 項目 | 數量 |
|---|---|
| 卡片總數 | 2,587 張 |
| 技能總數 | 5,478 個 |
| 效果定義總數 | 3,811 條（第四階段 3,514 條；本階段 +297） |
| 已自動技能 | **3,634 個（66.3%）**（第四階段 3,354 個、61.2%；本階段 +280） |
| 未自動技能 | 1,844 個 |
| 至少 1 個技能已自動的卡 | 2,226 張（86.0%） |
| 全部技能皆已自動的卡 | 1,174 張 |
| 部分自動的卡 | 1,052 張 |
| 完全未自動的卡 | 361 張 |

覆蓋率計算：技能計為已自動，當且僅當 `effects.json` 中該卡號下有 `name_en`
相同的定義（已驗證無同卡同名技能）。一技能可有多條定義，技能數只計一次。
重跑產生腳本為冪等，既有定義逐字保留為前綴（本次修正 7 條不可能條件的
非主人公擊破定義後重新產生，見下方規則例外）。

```sh
python3 data-src/build_effects.py            # 合併產生並印統計
python3 data-src/build_effects.py --dry-run  # 只印統計
python3 data-src/build_effects.py --check    # 驗證 effects.json 欄位在引擎支援集合內
node tests/run.js                            # 317 斷言（含 AI 對 AI 36 局模擬、phase5 專測）
```

### 定義依 trigger 統計（3,811 條）

| trigger | 數量 | 說明 |
|---|---|---|
| activate | 1,094 | [起] 含選目標、複合多段、寶玉費用/效果、Growth 費用 |
| onSupportSuccess | 1,016 | 紋章：含忍術/幻影/抵抗（支援卡登場）、Increase Skill、支援力動態值、費用/選目標紋章 |
| onAttack | 519 | [常] 攻擊加成（含視為屬性/紋章、比例加成、支援卡條件） |
| aura | 503 | [常] 光環（比例、群體 filter、視為、保護、支援去向/失效等） |
| onDefense | 209 | [常] 防禦加成 |
| onDestroyEnemy | 119 | 擊破敵方/主人公 |
| spec | 86 | 視為紋章/屬性/卡名、同名複數、費用修正、登場限制等 |
| onDeploy | 51 | 登場時 |
| onAllyDeploy | 37 | 他味方登場/轉職時 |
| onAttackEnd | 34 | 攻擊結束 |
| onTurnStart / onTurnEnd | 24 / 20 | 回合開始/結束 |
| onDestroyed | 14 | 自身被擊破 |
| handActivate / bondActivate | 11 / 7 | 手牌/絆區 [起]（phase5） |
| onEnemyDestroyed / onUntap / onCritical | 9 / 8 / 6 | 敵方被擊破/重置/必殺 |
| onMcAttacked | 5 | 主人公被攻擊 |
| onMoved / onEnemyDeploy / bondPlacedSelf / onEitherTurnEnd | 4 / 4 / 4 / 4 | 移動/敵登場/絆卡放置自身/任一回合結束 |
| onBondPlaced / onOrbDestroyed | 3 / 3 | 放絆/寶玉破壞 |
| onAllyCritical / onAllyAttacked / onEvade / onAllyAttackEnd / onAllyDestroyed / onAllyMoved | 各 2 | 味方必殺/味方被攻擊/迴避/味方攻擊結束/味方被擊破/味方移動 |
| retreatOnAllyMoved / handOnAllyDeploy / onAllyAttackDestroy / handOnAllyClassChange / onOpponentTurnStart | 各 1 | 退避區/手牌區域觸發（phase5）等 |

effect.type 分布（前段）：power 1880、moveTarget 200、recoverToHand 178、
composite 141、chooseMoveAlly 140、noCritical 122、drawThenDiscard 104、
draw 90、orbBreak 87、range 84、moveSelf 66、destroyTarget 51、
deployChosen 41、opponentDiscard 41、noEvadeNonMC 38、drawThenDeckTop 31、
deploySupportAtCombatEnd 29、revealOpponentTopMayRetreat 27、untapSelf 26、
untapTarget 25、allowMultipleSameName 24、lookAtOrb 24、immuneDestroy 21、
handToBondOptional 19；其餘含 flipOrb/treatedAs*/supportValue/
increaseSkill 與 phase5 型別（bondSelfDeploy/deployFromHandSelf/
cannotBeMoved/supportToBond 等）。
oncePerTurn 646 條、optional 228 條、選目標 684 條。

### 第四階段 A 新增（phase4-A）

1. **寶玉表裏建模**：`orbs` 改為 `{uid, faceUp}`（與 bonds 同形，新寶玉預設
   裏側）；翻寶玉/看寶玉/破寶玉效果與費用（flipOrbUp/destroyOrb，可指定
   `flipOrbUid(s)`/`destroyOrbUid(s)`，未指定用預設）、表側/裏側寶玉數條件、
   寶玉比較條件、選寶玉 pendingChoice（chooseOrbCard/chooseOpponentOrbCard）。
2. **視為紋章/屬性/卡名**：SPEC（卡片層級，任何區域）與 CONT aura（戰場
   單位層級）分開；整合絆象徵、同名處理/出撃/升級/支援失敗/必殺迴避棄牌、
   條件與 filter、費用橫置指定。同名複數登場（allowMultipleSameName）。
3. **效果登場選列**：未指定列時不再靜默預設前衛——先登場前衛並立即排
   optional moveUnit 待決選擇（label 明示不發動＝留在前衛），玩家明確選
   後衛或留前衛；支援卡戰鬥結束登場同樣處理。指定列/同列登場直接該列。
4. **複合/多段本文通用拆解**：`parse_effect_body2` 條件前綴、多句/子句拆解
   （每段嚴格解析、最多一個選目標、optional 語意一致才合併；AUTO/SUPP
   允許 sequential 後續選目標；「If you do」僅前段必選選目標時合併）、
   持續效果子句組合（取得屬性/射程/不可迴避/破寶玉/視為等）。
5. **其他擴充**：比例加成（per 計數）、群體效果（destroyAll 等）、
   SUPP 忍術/幻影/抵抗/Increase Skill/支援力動態值/費用與選目標紋章改排
   待決選擇、Growth 費用、SPEC 費用修正與登場限制、新觸發時機
   （味方/敵方被擊破、敵登場、支援成功/失敗、迴避、必殺、放絆、
   對手/任一回合結束、味方被攻擊、移動、重置、味方必殺等）、
   破壞改放絆區、支援失敗過濾、特效（Anti-AFF）等。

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

### 第五階段新增（phase5）

1. **多目標待決選擇累積**：exact N / upTo N / any 逐次選取累積結算
   （distinctUnitNames 後續候選排除已選角色名、費用只付一次、upTo 可
   中途結束以已選部分結算）；sequential 複合步驟在前段結算後才計算
   候選（如抽牌後選棄牌含新抽到的牌），optional 後綴可拒絕且後段照常。
2. **[起] 選目標/費用變體**：choose an ally、choose any number/as many
   in row、that ally 後段、抽 N 棄/放頂 M、不同角色名回收、named ally
   操作；費用新增翻指定紋章/顏色/屬性絆、絆送退避（表/裏/指定）、
   橫置指定味方（屬性/同列/名稱/費用）、破壞/退避指定味方、牌組頂
   送退避費用、Growth 多名擇一、公開手牌放牌組頂等。
3. **[自] 觸發/條件擴充**：味方移動/味方攻擊/敵方攻擊/對手回合開始/
   被攻擊/登場費用比較/放絆等觸發；條件新增顏色味方數、屬性絆數、
   列計數、已用技能（usedSkillThisTurn）、支援卡費用/屬性/紋章否定等；
   尾隨限制句（only active/usable/triggers if…、只能在我方/對手回合
   使用、無指定紋章絆不可發動）通用解析。Class Changed instead 拆
   雙定義（未轉職/已轉職）。
4. **[常] 擴充**：支援卡條件加成改走 onAttack+onDefense（帶 supportCard
   脈絡，不用永遠不成立的 aura 條件）、不可被攻擊變體（屬性+列、
   自身+指定味方、有支援技能味方）、群體光環條件、Death Blow instead、
   支援卡去向（改放絆區/手牌/牌組頂，待決選擇）、支援值光環變體、
   cannotBeMoved、loseAntiAffinity、supportSkillNullify（對手支援技能
   失效）、criticalMultiplier（必殺倍率）、treatedAsSymbol 群體。
5. **SPEC/BOND/HAND**：SPEC 費用條件（絆數/非指定名味方/屬性味方/
   紋章絆/絆比較等）、同名複數變體、視為卡名；BOND/HAND [起] 正式
   建模（activateBond/activateHand dispatch、flipSelfBond/
   sendSelfRetreat/sendSelfBoundless/selfDeckTop 費用、UI 最小接線：
   選取手牌與表側絆卡按鈕）；BOND 登場觸發（bondPlacedSelf）與手牌/
   退避區區域觸發（主人公被攻擊、味方轉職/登場、回合/絆階段開始、
   味方移動時退避區疊放轉職）。AI 不主動使用 BOND/HAND [起]（待決
   選擇仍由 decideChoice 代選，不卡死）。
6. **引擎修正**：auraPerCount stackUnder 未定義變數、revealTopChoose
   filter 來源、flipChosenBond 多張/指定面、discardChosen/handToBond
   多張、drawThenDiscard 棄多張、canAttackBackLine anyRange/屬性限定、
   auraProtection targetFilter/攻擊者屬性清單/非主人公。

驗證：`node tests/run.js` 317 斷言全過（新增 phase5 專測 14 項）；
`build_effects.py --check` 通過；既有 3,514 條定義逐字保留為前綴
（0 mismatch）；AI 對 AI 264 局（seedBase 1000）全分勝負、0 例外、
0 未完，先攻勝率 43.2%、平均 9.04 回合。


## 未自動技能分類（1,844 個）

`python3 data-src/build_effects.py --dry-run` 可重現（冪等：new defs 0）。
嚴格全段比對未命中就明標未自動，不猜測實作：

| 數量 | 分類 |
|---:|---|
| 330 | [起] 選目標複雜變體（多目標/條件/複合，嚴格模式未命中） |
| 164 | [自] 每回合 1 次複雜觸發/本文 |
| 132 | [自] 支付費用複雜觸發/本文 |
| 129 | [常] 不可被擊破/不可攻擊等限制變體 |
| 113 | SPEC/BOND/HAND/CCS 等特殊技能（組牌/絆區/手牌/轉職條件） |
| 111 | [起] 其他（複合效果/特殊費用/條件） |
| 110 | [常] 味方存在/數量/特定味方複雜條件 |
| 108 | [自] 選目標複雜變體 |
| 73 | [自] 其他觸發/條件/複合效果 |
| 50 | 轉職/等級技能（本文複雜或 Level Skill X 數值缺失） |
| 47 | SUPP 其他紋章 |
| 42 | [常] 取得射程/屬性/技能 |
| 37 | [自] 攻擊結束/回合結束複雜本文 |
| 35 | [起] 取得射程/屬性/技能複雜變體 |
| 32+32 | [自] 他單位登場/轉職複合；[常] 其他條件加成/特殊常駐 |
| 31 | [自] 擊破相關複合/條件 |
| 28 | [常] OR 條件複雜變體 |
| 25 | [常] 比例加成變體 |
| 21+21 | SUPP 條件紋章變體；[起] 破壞單位/寶玉變體 |
| 其餘約 180 | 對手登場費用/手牌寶玉條件/不可迴避/絆種類/支援卡/寶玉操作/橫置味方費用/英雄/奇蹟/飛行/盜賊/神射等變體（逐項見 --dry-run） |

已知引擎/資料限制（明標）：

- Level Skill X：資料無 X 數值，未自動（數字等級與轉職技能已自動）。
- 絆紋章數條件只計表側絆（裏側絆不參照其卡面記述）。
- 搜尋牌組 UI 列出自己牌組候選卡（友誼對局信任模型）。
- Mirage 屬性：cards.json affinities 無 Mirage，相關技能不以永遠不命中的
  屬性自動化。
- 對手支援技能無效化已自動（supportSkillNullify）；支援失敗類與
  同時性複雜變體仍未自動。
- 攔截攻擊（被攻擊代替）：需在支援翻牌前改防禦單位，戰鬥流程未建模，
  未自動。
- 組牌限制類 SPEC（如牌組同名 5 張以上）屬組牌器範圍，引擎不處理；
  同技能的戰場部分（同名複數登場）已自動。
- Growth 費用已自動；「Increase Skill」已自動（翻絆重複發動排待決選擇）。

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
  onMcAttacked/onOrbDestroyed/onEnemyDestroyed/onDestroyed/spec，
  及 phase4-A：onAllyDestroyed/onEnemyDeploy/onSupported/onSupportFail/
  onEnemySupportFail/onEvade/onCritical/onBondPlaced/onOpponentTurnEnd/
  onEitherTurnEnd/onAllyAttacked/onMoved/onUntap/onAllyCritical/
  onAllyAttackDestroy/onAllyAttackEnd。
- target：self/allAllies/otherAllies/mainCharacter/namedAlly/supportedUnit/
  deployedUnit/chooseAlly/chooseOtherAlly/chooseEnemy/chooseUnit/
  chooseRetreatCard/chooseHandCard/chooseBondCard/chooseDeckCard/
  chooseOrbCard/chooseOpponentOrbCard/chooseInfiniteCard/
  chooseHandOrRetreatCard/defendingUnit/chosen
  （targetCount 可為數字、"any" 或 {upTo:n}）。
- cost：tap、discard(+discardFilter)、flipBond(+flipBondFilter)、
  tapAlly{count,other,affinity,symbol,unitName,deployCostMax}、tapMC、
  sendBond、sendFaceDownBond、destroySelf、retreatSelf，及 phase4-A：
  flipOrbUp、destroyOrb、tapAllyNames、sendAllyToBoundless/destroyAlly/
  retreatAlly、revealHand、handToDeckTopCost、flipBondDownAffinity、
  growthStack、destroyMC。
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
  moveSupportedAtCombatEnd、deployCostEqualsOrbs、composite（多段），
  及 phase4-A：flipOrb/lookAtOrb/destroyOrb/addChosenToOrbs、
  treatedAsSymbol/Affinity/UnitName、allowMultipleSameName、
  deploySupportAtCombatEnd、supportValue、increaseSkill、sequential、
  destroyAll/retreatAll/tapAll/untapAll/moveAll、antiAffinity、
  supportFailFilter、destroyedToBond/enemyDestroyedToBond、
  revealTopChoose/revealTopConditional、SPEC 費用修正/登場限制等
  （完整集合見 build_effects.py EFFECT_TYPES 與 engine.js applyEffect）。

## P2P 相容性

`js/p2p.js` 同步整個 action 物件，新欄位（resolveChoice、targetUnitId(s)、
targetUid(s)、discardUids、flipBondIndexes/Uids、costUnitIds、
sendBondIndexes、manual recover/deploy）皆可 JSON 序列化，p2p.js 無需改碼。
但待決選擇佇列由引擎確定性產生，**雙方必須使用同一版 engine + effects**
（舊版客戶端無法結算新 action/定義），屬需同版。phase4-A 新 action 欄位
（flipOrbUid(s)/destroyOrbUid(s)/costUnitIds 等）與新 pendingChoice kind
（flipOrb/lookAtOrb/destroyOrb/ninjutsuDiscard/discardHandMulti/
revealTopPick/recoverDestination/chooseAreaDestroy）同理需同版；
orbs 物件形狀屬 state、由雙方確定性產生，不直接同步。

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

## UI 配合需求（phase4-A，ui.js 由另一線處理）

1. 寶玉顯示：`orbs` 已是 `{uid, faceUp}`；顯示表側寶玉張數，表側寶玉
   卡名/小圖可公開，裏側只顯示數量或背面。
2. 翻/看/破寶玉 pendingChoice 候選為寶玉 uid：須以寶玉位置/表裏呈現，
   不可把裏側寶玉卡名洩漏給玩家（lookAtOrb 選擇前尤其重要；通用候選
   UI 若直接顯示卡名會洩漏資訊）。
3. 費用指定：flipOrbUp 送 `flipOrbUid(s)`、destroyOrb 送
   `destroyOrbUid(s)`、sendAllyToBoundless/destroyAlly/retreatAlly 送
   `costUnitIds`；未指定時引擎用預設（前幾張裏側寶玉/最後幾張寶玉/
   合法前幾名味方）。
4. 效果登場列選擇：目前以 optional moveUnit 呈現，label 明示不發動＝
   前衛；UI 可改善為明確「前衛/後衛」二選一。
5. ACT upTo 多目標：允許選 0 至 N 個並確認（引擎已允許 0）。
6. SUPP 費用/選目標紋章在戰鬥中排 pendingChoice，必殺宣告前須先結算；
   UI 排程須能處理戰鬥中待決選擇。
7. AI：通用 candidateUids/UnitIds 可處理多數新選擇；寶玉資訊、upTo、
   費用指定、登場列策略品質待 AI 線優化；AI 主動發動新 [起] 型別未做。
