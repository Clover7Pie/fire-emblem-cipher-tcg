# 效果自動化狀態（EFFECTS-STATUS）

> 全卡池（`data/cards.json`，2,587 張唯一卡、5,478 個技能）的效果自動化彙總。
> `data/effects.json` 為正式定義，由 `data-src/build_effects.py` 嚴格模式比對產生。
> 異圖共用同一 cardCode，不需另寫定義。規則權威：綜合規則 Ver.1.35。

## 原則

- 只對「整段英文技能文字完全符合模式、引擎能正確結算」的技能寫定義；
  比對全段錨定，多一個未支援子句就不自動化，列入未自動明標。
- **手動操作面板已於第六階段移除**（歷史階段曾提供手動結算，現已
  全部拿掉，右側只保留卡片詳情＋對戰紀錄）。第六階段收尾（6.1）
  後全部技能皆已自動，無「尚未實作」標示。

## 正式彙總（2026-12-31，第六階段收尾 6.1）

| 項目 | 數量 |
|---|---|
| 卡片總數 | 2,587 張 |
| 技能總數 | 5,478 個 |
| 效果定義總數 | 5,767 條（第五階段 3,811 條；第六階段 +1,946；6.1 +10） |
| 已自動技能 | **5,478 個（100%）**（第五階段 3,634 個、66.3%；第六階段 5,469 個、99.84%） |
| 未自動技能 | 0 個 |
| 至少 1 個技能已自動的卡 | 2,587 張（100%） |
| 全部技能皆已自動的卡 | 2,587 張 |
| 部分自動的卡 | 0 張 |
| 完全未自動的卡 | 0 張 |

覆蓋率計算：技能計為已自動，當且僅當 `effects.json` 中該卡號下有 `name_en`
相同的定義（已驗證無同卡同名技能）。一技能可有多條定義，技能數只計一次。

```sh
python3 data-src/build_effects.py            # 合併產生並印統計
python3 data-src/build_effects.py --dry-run  # 只印統計（本文數字以此核對）
python3 data-src/build_effects.py --check    # 驗證 effects.json 欄位在引擎支援集合內
node tests/run.js                            # 490 斷言全過（第六階段＋6.1/6.2）
```

`--dry-run` 實跑核對（2026-12-31）：coverage before/after 皆為
`auto_skills 5478 / unauto_skills 0 / definitions 5767 / cards_any 2587 /
cards_all 2587 / cards_none 0`，與上表一致（冪等）。

### 定義依 trigger 統計（第六階段 5,757 條；6.1 新增 activate/aura/onAttack/spec 等 10 條）

| trigger | 數量 | 說明 |
|---|---|---|
| activate | 1,687 | [起] 含選目標、複合多段、寶玉費用/效果、Growth 費用、任意張棄牌費用 |
| onSupportSuccess | 1,056 | 紋章：含忍術/幻影/抵抗、Increase Skill、支援力動態值、費用/選目標紋章 |
| aura | 1,016 | [常] 光環（比例、群體 filter、視為、保護、支援去向/失效、必殺/迴避替代費用等） |
| onAttack / onDefense | 593 / 230 | [常] 攻擊/防禦加成 |
| onDestroyEnemy | 231 | 擊破敵方/主人公 |
| spec | 121 | 視為紋章/屬性/卡名、同名複數、費用修正、登場限制、手牌替代費用等 |
| onDeploy / onAllyDeploy | 130 / 95 | 登場時 / 他味方登場・轉職時 |
| onAttackEnd | 56 | 攻擊結束 |
| onTurnEnd / onTurnStart | 51 / 42 | 回合結束/開始 |
| handActivate / bondActivate | 35 / 27 | 手牌/絆區 [起] |
| onDestroyed | 23 | 自身被擊破 |
| bondPlacedSelf / onBondPlaced | 20 / 16 | 絆卡放置自身 / 放絆 |
| onAllyDestroyed / onEnemyDeploy | 15 / 14 | 味方被擊破 / 敵登場 |
| onCritical / onUntap / onEnemyDestroyed / onAllyAttackDestroy | 13 / 12 / 12 / 12 | 必殺/重置/敵被擊破/味方攻擊擊破 |
| onAttackEvaded / onAllyAttacked / onMoved / onIntercept | 11 / 10 / 10 / 10 | 攻擊被迴避/味方被攻擊/移動/登場代替（攔截） |
| 其餘 | 各 ≤9 | 支援成功・失敗、成長、升級、迴避、主人公被攻擊、寶玉破壞、區域觸發等（完整分布見 effects.json） |

effect.type 分布（前段）：power 2344、composite 333、moveTarget 289、
recoverToHand 237、draw 189、chooseMoveAlly 140、noCritical 128、
orbBreak 121、drawThenDiscard 110、range 107、destroyTarget 96、
deployChosen 83、moveSelf 76、noEvadeNonMC 67、opponentDiscard 59、
untapSelf 57、canAttackBackLine 50、revealTop 41、untapTarget 37、
drawThenDeckTop 33、noEvade 32、revealOpponentTopMayRetreat 32、
deploySupportAtCombatEnd 30、cannotBeAttacked 27 等。
oncePerTurn 1,164 條、optional 605 條、選目標（choose*）1,168 條。

## 第六階段新增

1. **自動化衝刺至 99.84%**：[起]/[自]/[常]/SPEC/BOND/HAND/SUPP 各類
   複雜變體（多目標、複合多段、條件與費用變體、區域觸發）逐批建模，
   定義由 3,811 增至 5,757 條，未自動由 1,844 降至 9 條。
2. **手動操作面板移除**：UI 不再提供手動結算；未自動效果懸停明標
   「尚未實作」，右側只保留卡片詳情＋對戰紀錄。
3. **新待決選擇（pendingChoice）與 UI 呈現**（候選附小圖、懸停大圖＋
   完整效果文、來源卡小圖；對手選擇時不顯示 label 與候選）：
   - 取得的 [起] 技能（`tempSkills`）：人類端以「[起・取得]」列舉，
     與卡面 [起] 同一 effectIndex 順序發動。
   - `guessCard`（是/否、奇數/偶數）、`chooseAffinity`（屬性名）、
     `chooseAreaDestroyNonMc`/`chooseAreaDestroy`（前衛/後衛）：
     文字候選以可讀按鈕呈現，不渲染成卡、不露隱藏卡與猜測答案。
   - `lookTopPick`/`orderTop`：呈現已查看的牌組頂、已選/已排進度與
     順序（先選＝最上方），只給選擇者本人。
   - `discardAnyNumber` 費用：人類可選 0 至全部符合手牌（含全選/清除），
     確認後才付費用，費用未付前可取消整筆選擇。
   - 必殺/迴避替代費用（`critEvadeAltCost`）：戰鬥宣告時以附來源小圖
     的按鈕列出（翻絆/送絆/棄牌/棄全部手牌等），送 `{altCost:true, altCostIndex}` 指定付哪一種（6.2）。
   - `revealHandSupport`（公開手牌定支援力）、`deployBeneathChoice`
     （疊下卡登場）、`stackSameNameChoice`（同名疊放）、
     `destroyOrbInsteadChoice`（改破寶玉代替，裏側寶玉只顯示位置）、
     `mcTransferChoice`（主人公轉移）、intercept 登場代替提示、
     `supportDisposition` 新去向（絆區/手牌/牌組頂/登場/疊放成長，
     含翻絆費用）：皆有中文類型標籤、候選後綴與取消後果說明。
4. **隱藏資訊不洩漏**：對手手牌/裏側寶玉/裏側絆/牌組頂/猜測 truth
   不顯示給不該看的人；待決選擇只呈現給選擇者本人，對手只看到
   「等待對手選擇」。

### 歷史階段摘要（第五階段以前）

- 第五階段：多目標待決累積、[起] 選目標/費用變體、[自]/[常] 擴充、
  BOND/HAND [起] 建模（activateBond/activateHand）、支援卡去向待決。
- 第四階段：寶玉表裏建模（`orbs` 為 `{uid, faceUp}`）、視為紋章/屬性/
  卡名、效果登場選列、複合多段通用拆解、比例加成、群體效果。
- 第三階段：[起] 選目標/費用、紋章通用模式、規則例外四項
  （必殺手牌張數修正 18.4.1.2.1.1.1、X 費用 B22-012SR＝寶玉數、
  同名處理 9.2、多破寶玉 9.3.1.2.3.1），皆有專測。

## 選目標與待決選擇流程（engine + UI）

- [起] 選目標：UI 點技能後進入選擇模式，合法單位高亮、合法卡片以
  小圖＋名稱列出（懸停/點擊看大圖與完整效果文）；費用選擇（棄牌、
  任意張棄牌、翻絆、橫置味方、送絆）同流程；「取消選擇」可取消
  （尚未支付費用）；選滿才可確認。引擎在支付前驗證全部目標/費用，
  非法或未指定直接拒絕、不付費用、不隨機代選。
- 觸發效果的待決選擇（state.pendingChoice 佇列）：可選效果顯示
  「發動/不發動」（不發動不付費用）；必選效果不可取消。提示附來源卡
  小圖與中文類型標籤，候選附小圖，懸停大圖＋完整效果文；文字候選
  （猜測/屬性/區域）以文字按鈕呈現。待決期間其他行動被引擎擋下
  （投降除外），回合結束效果的選擇完成後才換回合。
- AI 對手/AI 對 AI：UI 排程層交給 AI.decideChoice 結算全部
  pendingChoice 種類；僅保留防卡死安全網（decideChoice 回 null 或被
  引擎拒絕時，可選者不發動、不可選者依序試候選）。

## 未自動技能（0 條）

第六階段收尾（6.1）補齊最後 9 條，達成 5,478/5,478（100%）：

| 卡號 | 技能 | 補齊方式 |
|---|---|---|
| B09-076SR | Showdown Roar | 卡圖查證 LvS5；stackMin 5＋公開牌頂 5 張選任意數量牙卡出撃、其餘退避（lookTop pickDest deploy） |
| B11-010HN | Sword-Smashing Axe | LvS5，stackMin 5 光環 +10 |
| B11-029SR | Determined Lanceplay | LvS5，stackMin 5 光環 +10 |
| B12-029HN | Eyes for Only One Man | LvS5，stackMin 5 光環 +10／破寶玉 2 |
| B18-087HN | Teacher-Surpassing Qualities | LvS5，stackMin 5 [起] 抽 1 |
| B20-076HN | "Stay close to me." | LvS5，stackMin 5 光環 +20 |
| B22-053R | "Now for the clincher!" | LvS5，stackMin 5 [起] 重置 |
| B21-086HN | Ice-Shrouded Lance | 缺字查證為攻擊魔法（Tome）單位時戰鬥力+20（targetAffinity Tome） |
| B22-057HN | Same Person? | allowLevelUpFrom Devdan：玩家選擇將味方德弗丹轉職為丹維德即同一人認定（UI/AI 轉職入口同步放寬） |

另修正 B20-064HN「Proximity to Impale」：卡圖為 LvS4，原 X 本文被
模式剝除而無門檻自動，現 stackMin 4 單一定義；build_effects 已移除
剝除 Level Skill X 的邏輯，避免未來假自動。技能文字中英同步更新
（Level Skill 5／等級技能5 等）。

已知限制（明標）：

- 絆紋章數條件只計表側絆（裏側絆不參照其卡面記述）。
- Mirage 屬性以 alias 解析（Mirage=Sharp 同屬性查證），cards.json
  affinities 無 Mirage 原值。
- 組牌限制類 SPEC（如牌組同名 5 張以上）屬組牌器範圍，引擎不處理；
  同技能的戰場部分（同名複數登場）已自動。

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
  及後續階段新增的 onAllyDestroyed/onEnemyDeploy/onSupported/
  onSupportFail/onEvade/onCritical/onBondPlaced/onIntercept/
  handActivate/bondActivate/bondPlacedSelf 與各區域觸發等
  （完整集合見上方 trigger 統計與 build_effects.py）。
- target：self/allAllies/otherAllies/mainCharacter/namedAlly/supportedUnit/
  deployedUnit/chooseAlly/chooseOtherAlly/chooseEnemy/chooseUnit/
  chooseRetreatCard/chooseHandCard/chooseBondCard/chooseDeckCard/
  chooseOrbCard/chooseOpponentOrbCard/chooseInfiniteCard/
  chooseHandOrRetreatCard/defendingUnit/chosen
  （targetCount 可為數字、"any" 或 {upTo:n}）。
- cost：tap、discard(+discardFilter)、discardAnyNumber、discardAllHand、
  flipBond(+flipBondFilter)、tapAlly、tapMC、sendBondToRetreat、
  sendFaceDownBondToRetreat、destroySelf、retreatSelf、flipOrbUp、
  destroyOrb、sendOrbToRetreat、destroyAlly/retreatAlly/
  sendAllyToBoundless、growthStack、revealHand、handToDeckTopCost、
  flipSelfBond/sendSelfRetreat/sendSelfBoundless、destroyMC 等。
- condition：列、回合、絆/手牌/寶玉數、味方名/屬性/紋章/費用數、絆紋章數、
  目標屬性（含否定/OR/顏色/紋章/費用）、被支援單位條件、支援卡條件、
  疊放張數、轉職、登場單位條件等（完整集合見 build_effects.py 的
  SUPPORTED_* 與 engine.js conditionOk）。
- effect：power、draw、drawThenDiscard、opponentDiscard、moveSelf/
  moveTarget/chooseMoveAlly、tapTarget/untapTarget、destroyTarget、
  retreatTarget、recoverToHand、deployChosen、flipBondUp、addOrb、
  range、noCritical、noEvade、orbBreak、canAttackBackLine、
  immuneDestroy、cannotBeAttacked、composite/sequential（多段）、
  flipOrb/lookAtOrb/destroyOrb、treatedAs*、allowMultipleSameName、
  supportValue、increaseSkill、lookTop、guessCard、chooseAffinityAcquire、
  interceptAttack/interceptDeployFromHand、critEvadeAltCost、
  destroyAreaNonMc、deployFromStackBeneath、recoverSameNameAsAlly、
  supportDisposition 相關 aura 等（完整集合見 build_effects.py
  EFFECT_TYPES 與 engine.js applyEffect）。

## P2P 相容性

`js/p2p.js` 同步整個 action 物件，新欄位（resolveChoice、targetUnitId(s)、
targetUid(s)、discardUids、flipBondIndexes、costUnitIds、sendBondIndexes、
critical/evade 的 altCost 等）皆可 JSON 序列化，p2p.js 無需改碼。
但待決選擇佇列由引擎確定性產生，**雙方必須使用同一版 engine + effects + ui**
（舊版客戶端無法結算新 action/定義/待決選擇，會 desync），屬需同版。

## AI 現況

- ai.js 主動發動 [起]（含選目標、費用指定、取得的 [起] 技能）與
  BOND/HAND [起]；decideChoice 處理全部 pendingChoice 種類（含
  guessCard/chooseAffinity/lookTopPick/orderTop/revealHandSupport/
  deployBeneathChoice/stackSameNameChoice/destroyOrbInsteadChoice/
  mcTransferChoice/chooseAreaDestroyNonMc/supportDisposition）。
- decideCritical/decideEvade 檢查 pendingCombat.noCritical / noEvade /
  noEvadeNonMC；被拒絕時 UI 與測試 harness 改為不宣告，避免卡死。
- X 費用卡 B22-012SR 以 deployCostOf 計算有效費用。

## UI 呈現現況（第六階段）

1. 寶玉顯示：`orbs` 為 `{uid, faceUp}`；表側寶玉卡名/小圖公開，
   裏側只顯示數量或背面；翻/看/破寶玉與改破寶玉代替的候選以寶玉
   位置/表裏呈現，不洩漏裏側卡名。
2. 費用指定：棄牌（定額與任意張）、翻絆、橫置味方、送絆皆由玩家
   在選擇模式指定，確認後才支付，取消不付費用；其餘費用
   （翻/破寶玉、破壞/退避味方等）由引擎依定義結算，費用標籤列明。
3. 效果登場列選擇：以 optional moveUnit 呈現，label 明示不發動＝前衛。
4. 多目標（exact/upTo/any）：逐次選取累積，upTo/any 可中途結束。
5. 戰鬥中待決選擇（紋章、登場代替、公開手牌定支援力等）在必殺宣告前
   先結算，UI 排程可處理戰鬥中 pendingChoice。
6. 取得的 [起] 技能（tempSkills）與光環動態取得（acquireSkillAura/
   Dragon Blood）皆可列舉發動（6.2）：引擎 listActivateSkills 統一
   列舉（卡面→tempSkills→光環動態，含來源卡），UI 以「[起・光環]」
   附來源小圖呈現，AI 同步使用。
7. 絆區持有取得的絆技能（bondSkillPossession，B15-076SR 類）可列舉
   發動（6.2）：listBondSkills（卡面絆技能→持有取得，含來源單位），
   UI「[絆・取得]」附來源小圖；裏側絆不列舉、不可發動（不露卡名）。
8. 必殺/迴避替代費用可指定付哪一種（6.2）：listCritEvadeAltCosts
   列舉（含 payable 與來源，viewer 非本人時不列手牌 SPEC 來源），
   action.altCostIndex 指定支付，P2P 隨 action 同步；AI 以
   decideCriticalAction/decideEvadeAction 挑最便宜合理替代費用。
