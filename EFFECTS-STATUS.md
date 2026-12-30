# 效果自動化狀態（EFFECTS-STATUS）

> 本文件說明通用效果引擎的格式，以及正式卡表（S01–S12 起始牌組，276 張卡）
> 逐卡效果定義的自動化彙總。`data/effects.json` 為正式定義。

## 原則

- 只對「文字明確、引擎能正確結算」的技能寫定義，寧可少寫不可寫錯：
  複雜效果（選目標、檢索回收、改射程、賦予技能、引擎不支援的條件、比例計算、
  對手回合連鎖等）不寫定義，列入下方未自動清單。
- 沒有自動定義的效果**不會假裝執行**：UI 卡片詳情標示「未自動執行」，
  對戰紀錄中若觸發到未支援的效果類型也會明寫「未自動執行，請手動處理」。
- 手動處理：UI 右側「手動操作」面板提供抽牌、棄牌、戰鬥力 ±10、移動、橫置/重置、
  翻絆（點絆卡）、單位退避、破寶玉、寶玉 +1、移至無限區等基本操作；
  手動操作會寫入對戰紀錄並在 P2P 同步。

## 本次擴充（引擎新增三項能力後）

引擎補上 `condition.supportSide`、`oncePerTurn`（activate）、
`condition.targetAffinity/targetRow/targetColor`，且 activate 與 onSupportSuccess
都會檢查 condition。本次新增 127 條定義、涵蓋 126 個技能：

| 類型 | 新增技能 | 寫法 |
|---|---|---|
| 攻擊紋章／防禦紋章（無顏色限定） | 63（攻 54／防 9） | `onSupportSuccess` + `supportSide` + `target:"supportedUnit"` + power +20 (combat) |
| [起][每回合1次][翻絆1] 自身戰鬥力+X | 21（含 B17-015ST 限前衛，另加 `condition.row`） | `activate` + `cost.flipBond:1` + `oncePerTurn:true` + power (turn) |
| [起] 其他每回合1次／列條件 | 4 | B06-009ST 棄手牌1 +20；S07-002ST 翻絆2 抽1；B13-008ST 後衛時移動自身；B18-013ST 後衛限定、橫置＋翻絆1 抽1 |
| [常] 攻擊飛行／龍／後衛敵方 | 35（飛行 26／龍 8／後衛 1） | `onAttack` + `targetAffinity:"Flying"/"Dragon"` 或 `targetRow:"rearguard"` + power (combat) |
| [常] 受魔道敵人攻擊／與飛行單位戰鬥 | 3 | `onDefense` + `targetAffinity:"Tome"`（2 張）；S05-005ST「與飛行單位戰鬥時 +20」攻防各一條定義、同一技能 |

刻意不寫的近似案例（寫了會結算錯誤）：

- **顏色攻擊紋章 +10（4 個）**：B13-003ST（紫）、B18-006ST／B18-020ST／B18-034ST（茶）。
  條件查的是「被支援單位」的顏色；引擎 `condition.color` 查來源（支援卡本身）、
  `condition.targetColor` 查對手單位，兩者都不是被支援單位，故不寫。
  本卡池亦無「攻擊某顏色敵方」的 [常]，`targetColor` 本次無可用技能。
- **增幅支援（2 個）**：B13-010ST／B13-021ST 可選翻絆重複發動，引擎無可選支付，不寫。
- **非魔道防禦 +20（8 個）**：重甲專精類。`targetAffinity` 只有正向包含、無否定，不寫。
- **攻擊魔物 +20（B09-015ST）**：`cards.json` 的 affinities 無 Monster 值，條件永遠不成立，不寫。
- **攻擊登場費用條件 +X（4 個）**：引擎無 target 費用條件，不寫。
- **[起] 移動自身但橫置時不能使用（5 個）**：引擎 activate 條件無「未橫置」，不寫。
- **費用語意確認**：卡文「翻開絆N／翻面N張絆／反轉N個羈絆」英文原文皆為
  `[Flip N Bond(s)]`，即 Cipher 的翻絆費用（表側絆翻為裏側），與引擎
  `cost.flipBond` 一致；本次逐一核對英文，未發現「翻開裏側絆」為費用的技能。

## 正式彙總（2026-12-31，正式卡表）

| 項目 | 數量 |
|---|---|
| 卡片總數 | 276 張 |
| 技能總數 | 559 個 |
| 效果定義總數 | 154 條（S05-005ST 一個技能攻防兩條定義） |
| 已自動技能 | 153 個（27.4%） |
| 已自動卡數（至少 1 個技能已自動） | 121 張 |
| 全部技能皆已自動的卡 | 19 張（B01-014ST、B01-019ST、B01-020ST、S02-003ST、B01-063ST、B02-036ST、B03-015ST、B03-017ST、B05-011ST、B05-012ST、B05-020ST、B05-021ST、B06-009ST、S08-005ST、B13-005ST、B13-008ST、B13-011ST、S12-005ST、B18-036ST） |
| 部分自動的卡 | 102 張 |
| 完全未自動的卡 | 155 張 |
| 未自動技能 | 406 個 |
| 未自動卡數（至少 1 個技能未自動） | 257 張 |

### 已自動定義依觸發類型統計（154 條）

| trigger | 數量 | 說明 |
|---|---|---|
| onAttack | 53 | 含 [常]「我方回合中戰鬥力+X」、攻擊飛行/龍/後衛/主人公特效，皆以攻擊時結算 |
| onSupportSuccess | 63 | 攻擊紋章 54（supportSide:attack）＋防禦紋章 9（supportSide:defense） |
| activate | 32 | [起] 費用引擎支援（翻絆/棄牌/橫置）；含 oncePerTurn 24 條、列條件 3 條 |
| onDefense | 3 | 受魔道敵人攻擊 +20（2）＋與飛行單位戰鬥 +20 的防禦側（1） |
| aura | 2 | [常] 絆張數條件自身戰鬥力+X |
| onDestroyEnemy | 1 | 攻擊破壞敵方時其他味方戰鬥力+X |
| onDeploy / onDestroyed / onTurnStart | 0 | 正式卡表中無符合嚴格條件者 |

註：[常]「我方回合中，此單位戰鬥力+X」以 `onAttack` + `duration:"combat"` 結算。
此加成只在自己攻擊時有意義；若用 `aura` 會在對手回合防禦時也誤加，故不用 aura。
同理 [常]「攻擊主人公時+X」用 `onAttack` + `condition.targetIsMC`，
「我方回合中位於前衛時+X」用 `onAttack` + `condition.row`，
「攻擊飛行/龍時+X」用 `targetAffinity`、「攻擊後衛敵方時+X」用 `targetRow`。

### 已自動技能清單（153 個技能、154 條定義）

| 卡號 | 技能名 | trigger | 效果 |
|---|---|---|---|
| S01-001ST | 法爾西昂 | onAttack | power +20 (combat) [targetAffinity=Dragon] |
| B01-008ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B01-010ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B01-012ST | 防禦紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=defense] |
| B01-013ST | 對飛行特效 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B01-014ST | 鋼之弓 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B01-014ST | 對飛行特效 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B01-014ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B01-018ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B01-019ST | 戰士的專精 | onAttack | power +20 (combat) |
| B01-019ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B01-020ST | 戰士的專精 | onAttack | power +20 (combat) |
| B01-020ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B01-021ST | 戰士的專精 | onAttack | power +20 (combat) |
| B01-024ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B01-036ST | 雷電 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| S02-001ST | 封印的法爾西昂 | onAttack | power +20 (combat) [targetAffinity=Dragon] |
| S02-002ST | 防禦紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=defense] |
| S02-003ST | 老師的資歷 | onAttack | power +20 (combat) |
| S02-003ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| S02-004ST | 魔法研究 | activate | draw 1 cost:tap=true,discard=1 |
| B01-062ST | 對飛行特效 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B01-063ST | 鋼之弓 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B01-063ST | 對飛行特效 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B01-063ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B01-065ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B01-067ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B01-071ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| S03-004ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| S03-005ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B02-007ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B02-011ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B02-011ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B02-018ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B02-019ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B02-019ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B02-023ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B02-027ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B02-036ST | 部族的驕傲 | onAttack | power +20 (combat) |
| B02-036ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B02-057ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B02-067ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B02-072ST | 百式拷問招式 | activate | power +10 (turn) cost:flipBond=1 |
| B02-078ST | 英雄的心得 | onAttack | power +20 (combat) |
| B02-079ST | 英雄的心得 | onAttack | power +20 (combat) |
| B02-079ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B02-088ST | 防禦紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=defense] |
| B03-011ST | 風之操者 | onAttack | power +20 (combat) [targetAffinity=Flying] |
| B03-013ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B03-014ST | 戰士的心得 | onAttack | power +20 (combat) |
| B03-015ST | 戰士的心得 | onAttack | power +20 (combat) |
| B03-015ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B03-016ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B03-017ST | 羅爾夫之弓 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B03-017ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B03-017ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B03-020ST | 防禦紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=defense] |
| B03-025ST | 天馬的守護 | onDefense | power +20 (combat) [targetAffinity=Tome] |
| B03-028ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B03-033ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B04-007ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B04-020ST | 屠龍劍 | onAttack | power +20 (combat) [targetAffinity=Dragon] |
| B04-077ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B04-087ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B04-088ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B04-096ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B04-098ST | 長壽的龍族 | aura | power +30 [minBonds=5] |
| B05-008ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B05-010ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B05-011ST | 銀弓 | activate | power +20 (turn) cost:flipBond=1 oncePerTurn |
| B05-011ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B05-012ST | 鋼弓 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B05-012ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B05-012ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B05-014ST | 防禦紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=defense] |
| B05-016ST | 聖女的祝福 | onDefense | power +20 (combat) [targetAffinity=Tome] |
| B05-019ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B05-020ST | 戰士的心得 | onAttack | power +20 (combat) |
| B05-020ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B05-021ST | 戰士的心得 | onAttack | power +20 (combat) |
| B05-021ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B05-026ST | 雷電 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B05-031ST | 戰士紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B05-033ST | 掃清天空 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B06-007ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B06-009ST | 諾迪翁的號令 | activate | power +20 (turn) cost:discard=1 oncePerTurn |
| B06-009ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B06-013ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B06-015ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B06-017ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B06-020ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B06-026ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| S05-005ST | 風之操者 | onAttack | power +20 (combat) [targetAffinity=Flying] |
| S05-005ST | 風之操者 | onDefense | power +20 (combat) [targetAffinity=Flying] |
| S06-003ST | 燃燒的槍兵 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| S06-005ST | 特效：飛行 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| S07-001ST | 封印之劍 | onAttack | power +20 (combat) [targetAffinity=Dragon] |
| S07-002ST | 溢出的魔力 | activate | draw 1 cost:flipBond=2 oncePerTurn |
| S08-002ST | 光輝 | activate | power +20 (turn) cost:flipBond=1 |
| S08-004ST | 防禦紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=defense] |
| S08-005ST | 斧戰士之血 | aura | power +20 [minBonds=6] |
| S09-003ST | 英雄的活力 | activate | power +20 (turn) cost:flipBond=1 oncePerTurn |
| B09-009ST | 出發的決心 | onAttack | power +10 (combat) |
| B09-010ST | 直射之箭 | activate | power +20 (turn) cost:flipBond=1 |
| B09-012ST | 解放軍的薪水 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B09-013ST | 光輝 | activate | power +20 (turn) cost:flipBond=1 oncePerTurn |
| B09-018ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B09-024ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B09-026ST | 雷電 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B09-030ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| S10-002ST | 烈火之劍：迪朗達爾 | onAttack | power +20 (combat) [targetAffinity=Dragon] |
| B13-005ST | 草原的誓言 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B13-005ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B13-008ST | 守護主君之弓 | onAttack | power +10 (combat) [row=vanguard] |
| B13-008ST | 敏捷的狙擊手 | activate | moveSelf [row=rearguard] oncePerTurn |
| B13-008ST | 破翼 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B13-009ST | 鋼弓 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B13-009ST | 破翼 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B13-010ST | 為家人而戰的力量 | onAttack | power +10 (combat) |
| B13-011ST | 戰士的專精 | onAttack | power +20 (combat) |
| B13-011ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B13-018ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B13-020ST | 防禦紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=defense] |
| B13-031ST | 破翼 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B13-032ST | 破翼 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| S11-001ST | 封印之劍 | onAttack | power +20 (combat) [targetAffinity=Dragon] |
| S11-002ST | 平行封印之劍 | onAttack | power +20 (combat) [targetAffinity=Dragon] |
| S11-005ST | 粗獷的大斧 | onAttack | power +10 (combat) [targetIsMC=true] |
| S11-006ST | 封印之劍 | onAttack | power +20 (combat) [targetAffinity=Dragon] |
| B17-015ST | 救世的諸神黃昏 | activate | power +40 (turn) [row=vanguard] cost:flipBond=1 oncePerTurn |
| B17-036ST | 鋼弓 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B17-036ST | 對飛行特效 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B17-077ST | 綠色的禮物 | activate | power +20 (turn) cost:flipBond=1 oncePerTurn |
| B17-087ST | 手環與寶石的共鳴 | activate | power +20 (turn) cost:flipBond=1 oncePerTurn |
| B17-089ST | 敏銳的戰術眼光 | onAttack | power +10 (combat) |
| B17-090ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B17-099ST | 鋼劍 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B17-099ST | 防禦紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=defense] |
| B17-104ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| S12-005ST | 老師的指導 | activate | power +10 (turn) cost:flipBond=1 |
| S12-005ST | 騎士們的領袖 | onDestroyEnemy | power +10 (turn) → otherAllies |
| S12-006ST | 同胞們的戰術 | onAttack | power +10 (combat) [targetRow=rearguard] |
| S12-006ST | 對飛行特效 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B18-009ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B18-013ST | 怕生 | activate | draw 1 [row=rearguard] cost:tap=true,flipBond=1 |
| B18-013ST | 對飛行特效 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B18-015ST | 響亮的歌聲 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B18-020ST | 王國的驕傲 | activate | power +10 (turn) cost:flipBond=1 oncePerTurn |
| B18-022ST | 防禦紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=defense] |
| B18-034ST | 同盟的羈絆 | activate | draw 1 cost:tap=true,discard=1 |
| B18-034ST | 對飛行特效 | onAttack | power +30 (combat) [targetAffinity=Flying] |
| B18-036ST | 點心籃 | activate | power +10 (turn) cost:discard=1 |
| B18-036ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |
| B18-045ST | 攻擊紋章 | onSupportSuccess | power +20 (combat) → supportedUnit [supportSide=attack] |

### 未自動技能原因分類統計（406 個，依技能標記分組）

| 標記 | 技能數 | 主要未自動原因 |
|---|---|---|
| [起] | 112 | 選目標、退避區回收、改射程/迴避/賦予技能、橫置其他味方等不支援費用、複合效果（抽牌＋加攻、加攻＋改射程，單條定義只能結算一種 effect）、使用條件不支援（橫置時不能用、攻擊力門檻、背面絆張數、場上有特定角色） |
| [常] | 103 | 條件不支援：受特定角色/屬性支援時、場上有特定味方、數量/費用/寶玉/手牌比較、非魔道否定條件（8 個）；改寫規則：不能被攻擊/破壞、寶玉破壞數、必殺倍率、視為其他屬性、無視射程 |
| 支援（[支]/[支援]/[攻支]/[防支]） | 90 | 改戰鬥規則（寶玉數/必殺/迴避，約 35 個）、選目標移動/重置（約 21 個）、抽牌後選棄手牌（16 個，引擎無棄牌 effect）、支援卡登場/入絆、被支援單位顏色條件（4 個）、增幅可選翻絆（2 個）、對手棄牌/看牌組頂等 |
| [自] | 84 | 觸發時機不支援（他人登場/轉職/升級、迴避、移動、重置、攻擊結束、回合結束、受支援時）、可選支付費用、選目標、[每回合1次] 自動效果無次數追蹤（oncePerTurn 僅 activate 檢查，約 19 個） |
| [轉職技能] | 10 | 轉職狀態條件引擎不支援（另含等級技能合計 15 個技能提及轉職/等級狀態） |
| [特] | 5 | 不能置於絆區等特殊規則未實作 |
| [絆] | 2 | 絆區技能引擎未支援 |
| 合計 | 406 | |

跨標記的常見阻擋因素（同一技能可同時符合多項，故不加總）：
文字含「選擇」需選目標約 131 個、從退避區回收約 32 個、改射程約 23 個、
受特定支援者加成約 23 個。

## 未自動卡號清單（依牌組分組）

以下為「至少有 1 個技能未自動」的卡號；標 `*` 者為部分自動
（有技能已自動、也有技能未自動，UI 會顯示「已自動執行」並列出已自動的技能名，
未列出的技能仍須手動處理）。未標 `*` 者整張卡的技能皆未自動，
UI 卡片詳情標示「未自動執行」。

### S01 暗黑戰爭篇（未自動 20/23 張卡，其中部分自動 9 張；全部技能皆已自動：B01-014ST、B01-019ST、B01-020ST）

S01-001ST*、S01-002ST、S01-003ST、S01-004ST、S01-005ST、B01-003ST、B01-006ST、B01-007ST、B01-008ST*、B01-009ST、B01-010ST*、B01-012ST*、B01-013ST*、B01-018ST*、B01-021ST*、B01-024ST*、B01-026ST、B01-028ST、B01-029ST、B01-036ST*

### S02 覺醒篇（未自動 21/23 張卡，其中部分自動 7 張；全部技能皆已自動：S02-003ST、B01-063ST）

S02-001ST*、S02-002ST*、S02-004ST*、S02-005ST、B01-053ST、B01-055ST、B01-057ST、B01-058ST、B01-059ST、B01-060ST、B01-061ST、B01-062ST*、B01-064ST、B01-065ST*、B01-066ST、B01-067ST*、B01-069ST、B01-070ST、B01-071ST*、B01-072ST、B01-076ST

### S03 白夜篇（未自動 22/23 張卡，其中部分自動 8 張；全部技能皆已自動：B02-036ST）

S03-001ST、S03-002ST、S03-003ST、S03-004ST*、S03-005ST*、B02-003ST、B02-004ST、B02-005ST、B02-007ST*、B02-009ST、B02-011ST*、B02-013ST、B02-014ST、B02-015ST、B02-018ST*、B02-019ST*、B02-022ST、B02-023ST*、B02-026ST、B02-027ST*、B02-031ST+、B02-038ST

### S04 暗夜篇（未自動 23/23 張卡，其中部分自動 6 張）

S04-001ST、S04-002ST、S04-003ST、S04-004ST、S04-005ST、B02-053ST、B02-054ST、B02-055ST、B02-057ST*、B02-059ST、B02-061ST、B02-063ST、B02-066ST、B02-067ST*、B02-068ST、B02-069ST、B02-072ST*、B02-073ST、B02-078ST*、B02-079ST*、B02-081ST+、B02-082ST、B02-088ST*

### S05 蒼炎之軌跡篇（未自動 21/23 張卡，其中部分自動 9 張；全部技能皆已自動：B03-015ST、B03-017ST）

S05-001ST、S05-002ST、S05-003ST、S05-004ST、S05-005ST*、B03-003ST、B03-005ST、B03-007ST、B03-008ST、B03-011ST*、B03-012ST、B03-013ST*、B03-014ST*、B03-016ST*、B03-018ST、B03-020ST*、B03-025ST*、B03-026ST、B03-028ST*、B03-032ST、B03-033ST*

### S06 幻影篇（未自動 24/24 張卡，其中部分自動 9 張）

S06-001ST、S06-002ST、S06-003ST*、S06-004ST、S06-005ST*、B04-003ST、B04-004ST、B04-007ST*、B04-008ST、B04-017ST、B04-020ST*、B04-021ST、B04-022ST、B04-023ST、B04-024ST、B04-053ST、B04-054ST、B04-076ST、B04-077ST*、B04-087ST*、B04-088ST*、B04-093ST、B04-096ST*、B04-098ST*

### S07 封印動亂篇（未自動 19/23 張卡，其中部分自動 10 張；全部技能皆已自動：B05-011ST、B05-012ST、B05-020ST、B05-021ST）

S07-001ST*、S07-002ST*、S07-003ST、S07-004ST、S07-005ST、B05-003ST、B05-006ST、B05-007ST、B05-008ST*、B05-009ST、B05-010ST*、B05-014ST*、B05-016ST*、B05-017ST、B05-019ST*、B05-023ST、B05-026ST*、B05-031ST*、B05-033ST*

### S08 聖戰之系譜篇（未自動 21/23 張卡，其中部分自動 8 張；全部技能皆已自動：S08-005ST、B06-009ST）

S08-001ST、S08-002ST*、S08-003ST、S08-004ST*、B06-003ST、B06-005ST、B06-007ST*、B06-011ST、B06-013ST*、B06-014ST、B06-015ST*、B06-016ST、B06-017ST*、B06-018ST、B06-019ST、B06-020ST*、B06-026ST*、B06-035ST、B06-036ST、B06-038ST、B06-039ST

### S09 眾神大地篇（未自動 23/23 張卡，其中部分自動 9 張）

S09-001ST、S09-002ST、S09-003ST*、S09-004ST、S09-005ST、B09-003ST、B09-006ST、B09-008ST、B09-009ST*、B09-010ST*、B09-012ST*、B09-013ST*、B09-014ST、B09-015ST、B09-016ST、B09-018ST*、B09-022ST、B09-024ST*、B09-026ST*、B09-027ST、B09-028ST、B09-029ST、B09-030ST*

### S10 烈火之劍篇（未自動 20/23 張卡，其中部分自動 7 張；全部技能皆已自動：B13-005ST、B13-008ST、B13-011ST）

S10-001ST、S10-002ST*、S10-003ST、S10-004ST、S10-005ST、B13-003ST、B13-007ST、B13-009ST*、B13-010ST*、B13-013ST、B13-015ST、B13-017ST、B13-018ST*、B13-020ST*、B13-021ST、B13-027ST、B13-029ST、B13-030ST、B13-031ST*、B13-032ST*

### S11 羈絆戰士們篇（未自動 22/22 張卡，其中部分自動 12 張）

S11-001ST*、S11-002ST*、S11-003ST、S11-004ST、S11-005ST*、S11-006ST*、S11-007ST、B17-002ST、B17-012ST、B17-015ST*、B17-021ST、B17-029ST、B17-036ST*、B17-050ST、B17-064ST、B17-077ST*、B17-087ST*、B17-089ST*、B17-090ST*、B17-093ST、B17-099ST*、B17-104ST*

### S12 風花雪月篇（未自動 21/23 張卡，其中部分自動 8 張；全部技能皆已自動：S12-005ST、B18-036ST）

S12-001ST、S12-002ST、S12-003ST、S12-004ST、S12-006ST*、S12-007ST、B18-006ST、B18-007ST、B18-008ST、B18-009ST*、B18-013ST*、B18-015ST*、B18-020ST*、B18-022ST*、B18-027ST、B18-028ST、B18-031ST、B18-034ST*、B18-040ST、B18-043ST、B18-045ST*

## UI 標示與手動處理方式

- 點選/懸停卡片開啟詳情：卡上有自動定義時顯示綠色「已自動執行」標籤並列出
  已自動的技能名；完全沒有自動定義時顯示「未自動執行」標籤。
  **部分自動的卡不會逐技能標示**，請對照詳情中列出的已自動技能名，
  其餘技能文字一律視為未自動、需手動處理。
  S05-005ST「風之操者」有攻防兩條定義，詳情中技能名會出現兩次，屬正常。
- [起] 效果：單位選單只列出已自動定義的 [起]；未自動的 [起] 不會出現，
  請自行確認費用後用手動操作面板結算（翻絆、棄牌、橫置、抽牌、戰鬥力調整、
  移動、退避、破寶玉/寶玉 +1、移至無限區）。
- 支援技能、[常] 條件加成、選目標、回收檢索等未自動效果，戰鬥結算前
  請先用手動操作調整戰鬥力/位置/手牌，再進行攻擊宣告；手動操作會寫入
  對戰紀錄並在 P2P 同步，對手可核對。
- 費用為棄手牌的已自動 [起]（如魔法研究、諾迪翁的號令）：引擎自動棄手牌第一張，
  無法選牌；發動前請留意手牌順序，必要時改用手動處理。

## 引擎限制（讀 js/engine.js 確認，影響自動化範圍）

以下為目前引擎實作的事實，定義已依此取捨；若引擎補上對應支援，可再擴充定義：

- `condition` 支援 `row`/`targetIsMC`/`minBonds`/`color`（來源單位自身顏色）/
  `supportSide`/`targetRow`/`targetAffinity`/`targetColor`（對手單位顏色）。
  仍不支援：被支援單位的顏色/屬性/名稱、支援者身分、對象登場費用/名稱、
  屬性否定（非魔道）、場上數量、寶玉/手牌比較、轉職/等級狀態、橫置狀態、
  攻擊力門檻、背面絆張數、場上有特定角色。`cards.json` affinities 亦無 Monster。
- `oncePerTurn` 僅 activate 檢查：[自][每回合1次]、[常] 攻擊時每回合1次等
  自動觸發效果仍無次數追蹤（約 19 個）。
- 目標僅 self/全體/其他味方/全體敵方/被支援單位，無單體選目標；
  特定顏色/名稱味方全體加成（如所有紫色味方 +10）不支援。
- 單條定義只能結算一種 `effect.type`：抽牌＋加攻、加攻＋改射程、
  抽牌後棄牌（無棄牌 effect）等複合效果不寫。
- `duration` 僅 combat/turn：「直到對手下個回合結束」等跨回合加成不支援。
- 可選支付/可選效果引擎會強制執行：增幅支援、可支付費用類 [自] 不寫。
- `aura` 僅戰鬥力且目標僅 self/allAllies/otherAllies，條件不帶對象資訊。
- `onDestroyEnemy` 在主人公寶玉破裂時也會觸發（引擎未區分擊破與破寶玉）：
  現有 1 個定義（騎士們的領袖）在破寶玉時也會給其他味方 +10，與原卡文字
  「破壞敵方單位時」略有出入，引擎修正後即完全吻合。
- `onDestroyed` 在退避（retreat）時也會觸發、`onDeploy` 在升級/轉職疊放時也會觸發：
  正式卡表中無符合嚴格條件的登場抽牌/被破壞抽牌技能，故無此類定義。
- `cost.discard` 由引擎自動棄手牌第一張，無法選擇棄哪張（見上方手動處理說明）。

## 效果定義格式（data/effects.json）

key = 卡號，value = 效果定義陣列：

```json
{
  "B01-019ST": [
    {
      "id": "b01-019st-0",
      "trigger": "onAttack",
      "name_zh": "戰士的專精",
      "name_en": "Fighter's Expertise",
      "effect": { "type": "power", "amount": 20, "duration": "combat" }
    },
    {
      "id": "b01-019st-1",
      "trigger": "onSupportSuccess",
      "name_zh": "攻擊紋章",
      "name_en": "Attack Emblem",
      "condition": { "supportSide": "attack" },
      "target": "supportedUnit",
      "effect": { "type": "power", "amount": 20, "duration": "combat" }
    }
  ]
}
```

- `trigger`：`aura`（常駐光環）/ `onAttack` / `onDefense` / `onSupportSuccess`（支援成功，
  定義在支援卡上）/ `activate`（[起]）/ `onDeploy`（登場時，含升級/轉職疊放）/
  `onDestroyEnemy`（擊破敵人時）/ `onDestroyed` / `onTurnStart`
- `condition`（皆可選）：`row`、`targetIsMC`、`minBonds`、`color`（來源單位自身顏色）、
  `supportSide`（`"attack"`/`"defense"`，onSupportSuccess 用）、
  `targetRow`（`"vanguard"`/`"rearguard"`）、`targetAffinity`（對象 affinities 英文值，
  如 `"Dragon"`/`"Flying"`/`"Tome"`）、`targetColor`（對手單位顏色）。
  activate 與 onSupportSuccess 皆會檢查 condition；注意 `color` 查來源單位、
  `targetColor` 查對手單位，皆非被支援單位。
- `oncePerTurn`：`true` 時 activate 每回合限用 1 次（引擎追蹤；其他 trigger 不檢查，勿用）。
- `cost`（[起] 用）：`tap`（橫置）、`discard`（棄手牌張數）、`flipBond`（翻表側絆為裏側張數）
- `target`：`self` / `allAllies` / `otherAllies` / `allEnemies` / `supportedUnit`（支援成功時被支援單位）
- `effect.type`：`power`（可加 `duration:"combat"|"turn"`）/ `draw` / `moveSelf` /
  `untapSelf` / `flipBondUp` / `addOrb` / `retreatSelf`

## 已自動執行的泛化類型（引擎支援範圍）

| 類型 | 說明 |
|---|---|
| 攻擊/防禦時戰鬥力 +X | `onAttack`/`onDefense` + `power`（`duration:"combat"`），可加 `targetIsMC`、`row`、`minBonds`、`targetAffinity`、`targetRow`、`targetColor` 條件 |
| 常駐光環戰鬥力 +X | `aura` + `power`，目標 self / allAllies / otherAllies，計入 `unitPower` |
| 支援成功時效果 | `onSupportSuccess`（定義在支援卡上）+ `supportSide` 分攻/防支援；攻擊/防禦紋章給被支援單位 +20 |
| [起] 橫置抽 1 | `activate` + `cost.tap` + `draw` |
| [起] 移動 / 戰鬥力 +X（本回合） | `activate` + `moveSelf` / `power`（`duration:"turn"`），可加 `oncePerTurn` 與 `row` 等 condition |
| [起] 費用支付 | 棄手牌（自動棄第一張）、翻絆、橫置，引擎檢查並扣除 |
| 登場時效果 | `onDeploy` + `draw` / `addOrb` / `power` / `moveSelf` 等（含升級/轉職疊放） |
| 擊破敵人時效果 | `onDestroyEnemy` + `draw` 等（破寶玉時亦觸發，見引擎限制） |
| 被擊破時效果 | `onDestroyed`（退避時亦觸發；主人公破寶玉不觸發） |
| 回合開始效果 | `onTurnStart`（自己回合開始） |
| 其他結算類型 | `untapSelf`（重置）、`flipBondUp`（翻開絆）、`addOrb`（寶玉+1）、`retreatSelf`（自身退避） |

## 未自動執行（需手動處理或後續擴充）

以下類型目前**沒有**自動定義，遇到時請用手動操作面板（原因統計見上方彙總）：

- 需要選擇目標的效果（指定 1 名敵軍/友軍移動、退避、戰鬥力增減、橫置等）。
- 檢索牌組、看牌組頂、從退避區回收、從絆區回收、成長疊放等區域移動類效果。
- 改變射程、賦予/移除技能、複製技能、變身、特殊勝利條件、寶玉破壞數/迴避/必殺限制。
- 支援技能中改規則、選目標、抽後棄牌、顏色條件、增幅可選翻絆者（無色攻擊/防禦紋章已自動）。
- 支援失敗時、絆放置時、迴避時、移動時、轉職/升級時、其他味方登場/被破壞時等觸發時機。
- 費用為「橫置其他味方」「棄指定卡」「翻寶玉」「將單位退避」等未列入 `cost` 的支付方式。
- [自] 的 [每回合1次]（引擎僅追蹤 activate）、activate 不支援的使用條件（未橫置、攻擊力門檻等）。
- 依場上單位數/絆張數/退避張數等比例計算的數值（僅支援固定值與 `minBonds` 條件）。
- [特] 不能置於絆區、[絆] 絆區技能、轉職技能/等級技能的狀態條件。
