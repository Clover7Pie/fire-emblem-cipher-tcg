/* Fire Emblem Cipher engine — pure logic, no DOM. Works in browser (window.FEC_Engine) and Node (module.exports).
   Rules basis: official comprehensive rules Ver.1.35 (core flow). See README/EFFECTS-STATUS for scope. */
(function (global) {
'use strict';

/* ---------- deterministic RNG (mulberry32) ---------- */
function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

/* ---------- effect definition format ----------
   EFFECTS = { "<card code>": [ {
     id, name_zh, name_en,
     trigger: 'aura'|'onAttack'|'onDefense'|'onSupportSuccess'|'activate'|'onDeploy'|
              'onDestroyEnemy'|'onDestroyed'|'onTurnStart'|'onAttackEnd'|'onTurnEnd'|'spec',
     condition: { row, targetIsMC, targetNotMC, minBonds, maxBonds, faceUpBondsMin,
       faceDownBondsMin, color, symbol, supportSide, targetRow, targetAffinity,
       targetAffinityAny:[..], targetAffinityNot, targetColor, targetSymbol,
       targetDeployCostMin/Max/Equal, untapped, handMin/Max, opponentHandMin/Max,
       orbsMin/Max, opponentOrbsMin/Max, fewerOrbsThanOpponent, moreAlliesThanEnemies,
       otherAlliesMin, allyUnitName, allyUnitNameAny:[..], allyUnitNameAll:[..],
       allyAffinityCount:{affinity,min,other}, allySymbolCount:{symbol,min,other},
       allyDeployCostCount:{minCost,maxCost,min,other}, bondSymbolCount:{symbol,min},
       bondSymbolsEach:{symbols:[..],min}, sameRowAllyUnitNameAny:[..],
       supportedAffinity, supportedAffinityAny, supportedColor, supportedSymbol,
       supportedUnitNameAny, supportedNotMC, supportedSymbolLess,
       supportUnitNameAny, supportAffinity, supportSymbol, stackMin, classChanged,
       ownTurn, opponentTurn, noNonMcEnemies },                              // all optional
     cost: { tap, discard, discardFilter, flipBond, flipBondFilter,
             tapAlly:{count,other,affinity,symbol,unitNameAny,deployCostMax},
             tapMainCharacter, destroySelf, retreatSelf,
             sendBondToRetreat, sendFaceDownBondToRetreat },                // activate only
     target: 'self'|'allAllies'|'otherAllies'|'allEnemies'|'supportedUnit'|'mainCharacter'|
             'chooseAlly'|'chooseOtherAlly'|'chooseEnemy'|'chooseUnit'|
             'chooseRetreatCard'|'chooseHandCard'|'chooseBondCard'|'chooseDeckCard',
     targetFilter: { row, affinity, affinityAny, notMC, isMC, deployCostMin/Max/Equal,
                     unitName, unitNameNot, symbol, color, tapped, untapped,
                     sameRowAsSource, attackedThisTurn, faceUp, faceDown,
                     sameUnitAsMC, sameUnitAsSource },
     targetCount: n | 'any',   // choose* multi-target (action.targetUnitIds/targetUids)
     oncePerTurn: true,        // enforced for every trigger
     optional: true,           // triggered effect: player may decline (pendingChoice)
     effect: { type:'power', amount, duration:'combat'|'turn'|'opponentTurnEnd' }
             | { type:'draw'|'discardChosen'|'drawThenDiscard', amount }
             | { type:'moveSelf'|'moveTarget'|'moveMainCharacter' }
             | { type:'tapTarget'|'untapTarget'|'untapSelf'|'destroyTarget'|'retreatTarget' }
             | { type:'flipBondUp', amount } | { type:'addOrb', amount }
             | { type:'retreatSelf'|'destroySelf' }
             | { type:'range', range:'1-2', duration } | { type:'acquireAffinity', affinity, duration }
             | { type:'noCritical'|'noEvade'|'noEvadeNonMC'|'orbBreak', amount }
             | { type:'chooseMoveAlly', excludeSupported } | { type:'opponentDiscard', amount }
             | { type:'revealOpponentTopMayRetreat' } | { type:'handToBondOptional' }
             | { type:'recoverToHand'|'handToBond'|'bondToHand'|'deckToHand'|'deployChosen' }
             | { type:'composite', steps:[effect..] } | { type:'deployCostEqualsOrbs' }
   } ] }
   Target choice: activate action carries targetUnitId/targetUnitIds (units) or
   targetUid/targetUids (cards) plus cost choices (discardUids/flipBondIndexes/
   costUnitIds/sendBondIndexes). Triggered choices queue in state.pendingChoices;
   resolve with {type:'resolveChoice', player, unitId|uid|null} (null only if optional).
   Skills with no matching definition are NOT auto-executed; UI marks them 未自動執行. */

function rangeIncludes(rangeStr, distance) {
  if (!rangeStr || rangeStr === '-' || rangeStr === '—') return false;
  const s = String(rangeStr).trim();
  const m = s.match(/^(\d+)\s*[-~～]\s*(\d+)$/);
  if (m) return distance >= parseInt(m[1], 10) && distance <= parseInt(m[2], 10);
  const n = parseInt(s, 10);
  return n === distance;
}
function attackDistance(attacker, defender) {
  return (attacker.row === 'rearguard' ? 1 : 0) + (defender.row === 'rearguard' ? 1 : 0) + 1;
}
/* X 數值卡：deployCost/attack/support 為 null（另有 *Raw:"X"）。
   戰鬥力/支援力以 0 計不 crash；費用 null 不可通常出撃（需效果/手動，未自動）。 */
function num(v) { return (typeof v === 'number' && isFinite(v)) ? v : 0; }
function cardColors(card) {
  if (!card) return [];
  const list = (Array.isArray(card.colors) && card.colors.length) ? card.colors : (card.color ? [card.color] : []);
  return list.filter(function (c) { return c && c !== '無色'; });
}
function cardSymbols(card) {
  if (!card) return [];
  const list = (Array.isArray(card.symbols) && card.symbols.length) ? card.symbols
    : (card.symbol_en ? [card.symbol_en] : []);
  return list.filter(function (s) { return s && s !== 'None' && s !== '無色'; });
}

/* 寶玉表裏建模（phase4-A）：orbs 為 {uid, faceUp} 物件陣列（與 bonds 同形）。
   舊資料/測試若塞入 uid 字串，orbUid 仍可讀；新產生的寶玉一律物件。 */
function orbUid(o) { return typeof o === 'string' ? o : o && o.uid; }
function orbFaceUp(o) { return typeof o === 'object' && o !== null && !!o.faceUp; }
function faceUpOrbCount(state, p) {
  return state.players[p].orbs.filter(orbFaceUp).length;
}
function makeOrb(uid) { return { uid, faceUp: false }; }

/* 「視為紋章/屬性/卡名」（treated as，phase4-A）：
   - trigger 'spec' 定義：卡片本身在任何區域都視為（手牌/退避/絆/支援卡）。
   - trigger 'aura' 定義（CONT）：只有在戰場上作為單位時視為。
   effect: {type:'treatedAsSymbol',symbol} / {type:'treatedAsAffinity',affinity}
           / {type:'treatedAsUnitName',unitName}（可帶 condition，僅單位版檢查）。 */
function treatedValues(state, code, type, key, includeAura, unit) {
  const out = [];
  effectsFor(state, code).forEach(function (d) {
    if (!d.effect || d.effect.type !== type) return;
    if (d.trigger === 'spec') { /* card-level: always */ }
    else if (d.trigger === 'aura' && includeAura) {
      if (unit && d.condition && !conditionOk(state, unit, d.condition, null)) return;
    } else return;
    if (d.effect[key] && !out.includes(d.effect[key])) out.push(d.effect[key]);
  });
  return out;
}
function cardSymbolsOf(state, card) {
  const base = cardSymbols(card);
  if (card && card.code) treatedValues(state, card.code, 'treatedAsSymbol', 'symbol', false)
    .forEach(function (x) { if (!base.includes(x)) base.push(x); });
  return base;
}
function cardAffinitiesOf(state, card) {
  const base = ((card && card.affinities) || []).slice();
  if (card && card.code) {
    treatedValues(state, card.code, 'treatedAsAffinity', 'affinity', false)
      .forEach(function (x) { if (!base.includes(x)) base.push(x); });
    // SPEC「取得屬性」卡片層級視為該屬性
    treatedValues(state, card.code, 'acquireAffinity', 'affinity', false)
      .forEach(function (x) { if (!base.includes(x)) base.push(x); });
  }
  return base;
}
function cardUnitNames(state, card) {
  const base = card && card.unit ? [card.unit] : [];
  if (card && card.code) treatedValues(state, card.code, 'treatedAsUnitName', 'unitName', false)
    .forEach(function (x) { if (!base.includes(x)) base.push(x); });
  return base;
}
function unitSymbols(state, unit) {
  const base = cardSymbolsOf(state, topCard(state, unit));
  treatedValues(state, codeOf(state, topUid(unit)), 'treatedAsSymbol', 'symbol', true, unit)
    .forEach(function (x) { if (!base.includes(x)) base.push(x); });
  unitsOf(state, unit.owner).forEach(function (src) {
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect ||
          d.effect.type !== 'treatedAsSymbol') return;
      if (d.target === 'self' && src.id !== unit.id) return;
      if (d.targetFilter &&
          !unitMatchesFilter(state, src, unit, d.targetFilter)) return;
      if (!conditionOk(state, src, d.condition, null)) return;
      (d.effect.symbols || []).forEach(function (x) {
        if (!base.includes(x)) base.push(x); });
    });
  });
  return base;
}
function unitNamesOf(state, unit) {
  const base = cardUnitNames(state, topCard(state, unit));
  treatedValues(state, codeOf(state, topUid(unit)), 'treatedAsUnitName', 'unitName', true, unit)
    .forEach(function (x) { if (!base.includes(x)) base.push(x); });
  return base;
}
function namesIntersect(a, b) { return a.some(function (x) { return b.includes(x); }); }

function affinitiesOf(state, unit) {
  const base = cardAffinitiesOf(state, topCard(state, unit));
  (unit.tempAffinities || []).forEach(function (a) {
    const name = typeof a === 'string' ? a : a.affinity;
    if (name && !base.includes(name)) base.push(name);
  });
  treatedValues(state, codeOf(state, topUid(unit)), 'treatedAsAffinity', 'affinity', true, unit)
    .forEach(function (x) { if (!base.includes(x)) base.push(x); });
  // CONT 取得屬性（aura acquireAffinity，條件成立時）
  effectsFor(state, codeOf(state, topUid(unit))).forEach(function (d) {
    if (d.trigger === 'aura' && d.effect && d.effect.type === 'acquireAffinity' &&
        conditionOk(state, unit, d.condition, null) &&
        d.effect.affinity && !base.includes(d.effect.affinity))
      base.push(d.effect.affinity);
  });
  return base;
}
function effectiveRange(state, unit) {
  // 手動射程修正（manualRange）優先於自動效果/卡面；比照 manualPower 慣例：
  // 回合結束不自動清除，由玩家在效果結束時手動清除（UI/README 明標）。
  if (unit.manualRange) return unit.manualRange;
  if (unit.tempRange) return unit.tempRange;
  let r = topCard(state, unit).range;
  effectsFor(state, codeOf(state, topUid(unit))).forEach(function (d) {
    if (d.trigger === 'aura' && d.effect && d.effect.type === 'range' &&
        conditionOk(state, unit, d.condition, null)) r = d.effect.range;
    if (d.trigger === 'spec' && d.effect && d.effect.type === 'range') r = d.effect.range;
  });
  return r;
}
/* 出撃費用：通常為卡面 deployCost；X 費用卡若有 spec 定義 deployCostEqualsOrbs
   （B22-012SR Gateway：費用＝目前寶玉數），以寶玉數計。無定義的 X 費用回 null。 */
function specConditionOk(state, p, cond) {
  if (!cond) return true;
  const pl = state.players[p], opp = state.players[1 - p];
  if (cond.bondSymbolCount) {
    const c = cond.bondSymbolCount;
    const n = pl.bonds.filter(function (b) {
      return cardSymbolsOf(state, cardOf(state, b.uid)).includes(c.symbol);
    }).length;
    if (n < c.min) return false;
  }
  if (cond.faceUpOrbsMin != null && faceUpOrbCount(state, p) < cond.faceUpOrbsMin) return false;
  if (cond.orbsMax != null && pl.orbs.length > cond.orbsMax) return false;
  if (cond.alliesFewerThanEnemies &&
      !(unitsOf(state, p).length < unitsOf(state, 1 - p).length)) return false;
  if (cond.noAllyUnitNameAny && unitsOf(state, p).some(function (u) {
    return namesIntersect(unitNamesOf(state, u), cond.noAllyUnitNameAny);
  })) return false;
  if (cond.retreatMin != null && pl.retreat.length < cond.retreatMin) return false;
  if (cond.minBonds != null && pl.bonds.length < cond.minBonds) return false;
  if (cond.maxBonds != null && pl.bonds.length > cond.maxBonds) return false;
  if (cond.orbsMin != null && pl.orbs.length < cond.orbsMin) return false;
  if (cond.handMin != null && pl.hand.length < cond.handMin) return false;
  if (cond.handMax != null && pl.hand.length > cond.handMax) return false;
  if (cond.fewerOrEqualBondsThanOpponent && !(pl.bonds.length <= opp.bonds.length)) return false;
  if (cond.fewerBondsThanOpponent && !(pl.bonds.length < opp.bonds.length)) return false;
  if (cond.moreBondsThanOpponent && !(pl.bonds.length > opp.bonds.length)) return false;
  if (cond.allyUnitNameAny && !unitsOf(state, p).some(function (u) {
    return namesIntersect(unitNamesOf(state, u), cond.allyUnitNameAny); })) return false;
  if (cond.allyAffinityCount) {
    const c = cond.allyAffinityCount;
    if (unitsOf(state, p).filter(function (u) {
      return affinitiesOf(state, u).includes(c.affinity); }).length < c.min) return false;
  }
  if (cond.allySymbolCount) {
    const c = cond.allySymbolCount;
    if (unitsOf(state, p).filter(function (u) {
      return unitSymbols(state, u).includes(c.symbol); }).length < c.min) return false;
  }
  if (cond.bondAffinityCount) {
    const c = cond.bondAffinityCount;
    if (pl.bonds.filter(function (b) {
      return b.faceUp && cardAffinitiesOf(state, cardOf(state, b.uid)).includes(c.affinity);
    }).length < c.min) return false;
  }
  if (cond.nonNamedAlliesMin) {
    const c = cond.nonNamedAlliesMin;
    if (unitsOf(state, p).filter(function (u) {
      return !unitNamesOf(state, u).includes(c.unitName); }).length < c.min) return false;
  }
  if (cond.alliesMin != null && unitsOf(state, p).length < cond.alliesMin) return false;
  return true;
}
function deployCostOf(state, p, card) {
  if (!card) return null;
  const defs = effectsFor(state, card.code);
  let cost = card.deployCost != null ? num(card.deployCost) : null;
  if (cost == null && defs.some(function (d) {
    return d.effect && d.effect.type === 'deployCostEqualsOrbs'; }))
    cost = state.players[p].orbs.length;
  if (cost == null) return null;
  defs.forEach(function (d) {
    if (d.trigger !== 'spec' || !d.effect) return;
    const ef = d.effect;
    if (ef.type === 'deployCostSet' && specConditionOk(state, p, d.condition))
      cost = ef.amount;
    if (ef.type === 'deployCostReduce' && !ef.onlyClassChange && specConditionOk(state, p, d.condition))
      cost = Math.max(ef.min != null ? ef.min : 0, cost - ef.amount);
    if (ef.type === 'deployCostReducePerFaceUpOrb')
      cost = Math.max(ef.min != null ? ef.min : 0,
        cost - faceUpOrbCount(state, p));
  });
  return cost;
}
function classChangeCostOf(state, p, card) {
  if (!card || card.classChangeCost == null) return null;
  let cost = num(card.classChangeCost);
  effectsFor(state, card.code).forEach(function (d) {
    if (d.trigger !== 'spec' || !d.effect) return;
    const ef = d.effect;
    if (ef.type === 'classChangeCostSet' && specConditionOk(state, p, d.condition))
      cost = ef.amount;
    if (ef.type === 'classChangeCostReducePerFaceUpOrb')
      cost = Math.max(ef.min != null ? ef.min : 1,
        cost - faceUpOrbCount(state, p));
    if (ef.type === 'deployCostReduce' && (ef.alsoClassChange || ef.onlyClassChange) &&
        specConditionOk(state, p, d.condition))
      cost = Math.max(ef.min != null ? ef.min : 0, cost - ef.amount);
    if (ef.type === 'deployCostSet' && ef.alsoClassChange &&
        specConditionOk(state, p, d.condition))
      cost = ef.amount;
  });
  return cost;
}
function unitDeployCost(state, unit) {
  if (unit.deployCostTemp != null) return unit.deployCostTemp;
  return deployCostOf(state, unit.owner, topCard(state, unit));
}

function createGame(opts) {
  // opts: {cards, decks:[deckDef,deckDef], effects, seed, firstPlayer, names:[..],
  //        mcOverrides:[code|null, code|null]}  // 主人公自選：覆寫 deckDef.mc。
  //        deckDef = {id?, name?/name_zh?, mc, cards:[{code,count}]}（起始牌組或自訂牌組皆可）
  //        mcOverride 若指定，必須在牌組內且出撃費用1，否則 throw（開局前應先以 deck.js 驗證）。
  const cards = opts.cards, effects = opts.effects || {};
  const rng = makeRng(opts.seed == null ? 12345 : opts.seed);
  const state = {
    cards, effects, rngStateSeed: opts.seed == null ? 12345 : opts.seed,
    _rng: rng, nextUid: 1, nextUnitId: 1,
    instances: {}, // uid -> code
    units: {},     // unitId -> unit
    players: [], turn: 0, active: opts.firstPlayer || 0, firstPlayer: opts.firstPlayer || 0,
    phase: 'mulligan', // mulligan|bond|deploy|action|combat|ended
    pendingCombat: null, pendingChoices: [], pendingChoice: null, nextChoiceId: 1,
    winner: null, log: [], deployedCost: 0,
    mulliganDone: [false, false], bondPlaced: false,
  };
  for (let p = 0; p < 2; p++) {
    const deckDef = opts.decks[p];
    const all = [];
    deckDef.cards.forEach(function (e) {
      for (let i = 0; i < e.count; i++) {
        const uid = 'c' + (state.nextUid++);
        state.instances[uid] = e.code; all.push(uid);
      }
    });
    // extract MC: mcOverrides[p] wins over deckDef.mc (主人公自選).
    const mcOverride = opts.mcOverrides && opts.mcOverrides[p];
    const mcCode = mcOverride || deckDef.mc;
    let mcIdx = all.findIndex(function (u) { return state.instances[u] === mcCode; });
    if (mcOverride) {
      const mcCard = cards[mcCode];
      if (mcIdx < 0) throw new Error('主人公 ' + mcCode + ' 不在牌組內，無法開局');
      if (!mcCard || Number(mcCard.deployCost) !== 1)
        throw new Error('主人公 ' + mcCode + ' 出撃費用須為1（目前 ' +
          (mcCard && mcCard.deployCost != null ? mcCard.deployCost : '不明') + '），無法開局');
    }
    if (mcIdx < 0) mcIdx = 0; // legacy fallback for deckDef.mc missing from deck
    const mcUid = all.splice(mcIdx, 1)[0];
    shuffle(all, rng);
    const player = {
      name: (opts.names && opts.names[p]) || ('玩家' + (p + 1)),
      deckId: deckDef.id || '自訂',
      deckName: deckDef.name_zh || deckDef.name || deckDef.name_en || deckDef.id || '自訂牌組',
      mcCode: state.instances[mcUid],
      deck: all, hand: [], bonds: [], orbs: [], retreat: [], infinite: [], support: null,
    };
    state.players.push(player);
    const unit = newUnit(state, p, mcUid, 'vanguard', true);
    log(state, p, '主人公登場：' + cardName(state, mcUid), state.instances[mcUid]);
    void unit;
    drawCards(state, p, 6, true);
    // 官方順序 12.2.1：抽6 → 換手（先攻先決定）→ 放寶玉5。寶玉在雙方換手決定後才放（見 mulligan）。
  }
  log(state, null, '開局：各抽6張。先攻先決定換手、後攻後決定，之後才放寶玉5個。');
  return state;
}

function newUnit(state, owner, uid, row, isMC) {
  const id = 'u' + (state.nextUnitId++);
  // 移動消耗行動狀態（橫置），沒有獨立的 moved 旗標（綜合規則 17.1.2）。
  const unit = { id, owner, stack: [uid], row, tapped: false, isMC: !!isMC, tempPower: 0, manualPower: 0, manualSupport: 0, manualRange: null };
  state.units[id] = unit;
  return unit;
}
function codeOf(state, uid) { return state.instances[uid]; }
function cardOf(state, uid) { return state.cards[state.instances[uid]] || {}; }
function topUid(unit) { return unit.stack[unit.stack.length - 1]; }
function topCard(state, unit) { return cardOf(state, topUid(unit)); }
function cardName(state, uid) { const c = cardOf(state, uid); return c.name_zh || c.name_en || c.code || uid; }
function unitName(state, unit) { return topCard(state, unit).unit || cardName(state, topUid(unit)); }
function unitsOf(state, p) { return Object.values(state.units).filter(function (u) { return u.owner === p; }); }
function log(state, player, text, sourceCode) {
  state.log.push({ turn: state.turn, player, text, source: sourceCode || null });
  if (state.log.length > 500) state.log.splice(0, state.log.length - 500);
}
function err(msg) { return { ok: false, error: msg }; }
function ok(events) { return { ok: true, events: events || [] }; }

function takeTop(state, p) {
  const pl = state.players[p];
  if (!pl.deck.length) {
    if (!pl.retreat.length) return null;
    pl.deck = shuffle(pl.retreat.splice(0), state._rng);
    log(state, p, '牌組用完：將退避區洗牌重組為牌組（' + pl.deck.length + '張）。');
  }
  return pl.deck.pop();
}
function drawCards(state, p, n, silent) {
  const drawn = [];
  for (let i = 0; i < n; i++) { const u = takeTop(state, p); if (!u) break; state.players[p].hand.push(u); drawn.push(u); }
  if (!silent && drawn.length) log(state, p, '抽' + drawn.length + '張牌。');
  return drawn;
}
function faceUpBondColors(state, p) {
  const s = {};
  state.players[p].bonds.forEach(function (b) {
    if (b.faceUp) cardColors(cardOf(state, b.uid)).forEach(function (c) { s[c] = true; });
  });
  return s;
}
function faceUpBondSymbols(state, p) {
  const s = {};
  state.players[p].bonds.forEach(function (b) {
    if (b.faceUp) cardSymbolsOf(state, cardOf(state, b.uid)).forEach(function (sym) { s[sym] = true; });
  });
  return s;
}
/* 絆象徵/顏色檢查（15.1.2）：
   - 卡有 symbols[]（或 symbol_en）時優先以「象徵」比對：卡上全部象徵都須存在於表側絆（15.1.2「全部象徵」），
     雙象徵卡需兩種象徵的表側絆都有。
     注意青色有 Mark of Naga 與 Brand 兩種象徵、顏色相同但象徵不同，
     只看顏色會誤判，故有象徵資料時不可退回顏色比對。
   - 無象徵資料時退回 colors[]（雙色任一色符合即可）/ color 比對。
   - 無色/無象徵卡免檢查。 */
function bondRequirementOk(state, p, card) {
  const symbols = cardSymbols(card); // 需求看卡面象徵；視為象徵不增加需求
  if (symbols.length) {
    const have = faceUpBondSymbols(state, p);
    return symbols.every(function (sym) { return !!have[sym]; });
  }
  const colors = cardColors(card);
  if (!colors.length) return true;
  const haveColors = faceUpBondColors(state, p);
  return colors.some(function (c) { return !!haveColors[c]; });
}
function bondRequirementText(card) {
  const symbols = cardSymbols(card);
  if (symbols.length) return '需要表側絆有象徵 ' + symbols.join(' 與 ');
  const colors = cardColors(card);
  return colors.length ? '需要表側的' + colors.join('或') + '絆' : '';
}
function checkForcedMarch(state, p) {
  // 強制進軍（9.6）只適用非回合玩家；回合玩家前衛可空著（全員退後衛合法）。
  if (p === state.active) return;
  const us = unitsOf(state, p);
  if (us.length && !us.some(function (u) { return u.row === 'vanguard'; })) {
    us.forEach(function (u) { u.row = 'vanguard'; });
    log(state, p, '前衛全滅：後衛全員強制進軍至前衛。');
  }
}
/* 敗北檢查（3.1.2）：牌組與退避區兩者皆空的玩家敗北。
   只在安全時機呼叫（回合開始、戰鬥結算後、效果/手動操作後等），
   不在支援翻牌途中呼叫（支援卡結算後會進退避）。雙方同時皆空時以回合玩家敗北計（明標簡化）。 */
function checkEmptyDeckDefeat(state) {
  if (state.phase === 'ended' || state.phase === 'mulligan') return false;
  const empty = [0, 1].filter(function (p) {
    return !state.players[p].deck.length && !state.players[p].retreat.length;
  });
  if (!empty.length) return false;
  const loser = empty.length === 2 ? state.active : empty[0];
  state.winner = 1 - loser; state.phase = 'ended';
  log(state, loser, '牌組與退避區皆空——敗北。');
  return true;
}
/* 3.1.1：主人公卡不在戰場的玩家敗北（手動/效果退避主人公等情境）。 */
function checkMcDefeat(state) {
  if (state.phase === 'ended' || state.phase === 'mulligan') return false;
  for (let p = 0; p < 2; p++) {
    if (!unitsOf(state, p).some(function (u) { return u.isMC; })) {
      state.winner = 1 - p; state.phase = 'ended';
      log(state, p, '主人公不在戰場——敗北。');
      return true;
    }
  }
  return false;
}

/* ---------- power calculation (base + aura + temp + manual) ---------- */
function conditionOk(state, unit, cond, ctx) {
  if (!cond) return true;
  ctx = ctx || {};
  const owner = unit.owner, pl = state.players[owner], opp = state.players[1 - owner];
  const card = topCard(state, unit);
  if (cond.row && unit.row !== cond.row) return false;
  if (cond.untapped && unit.tapped) return false;
  if (cond.tapped && !unit.tapped) return false;
  if (cond.ownTurn && state.active !== owner) return false;
  if (cond.opponentTurn && state.active === owner) return false;
  if (cond.minBonds != null && pl.bonds.length < cond.minBonds) return false;
  if (cond.maxBonds != null && pl.bonds.length > cond.maxBonds) return false;
  if (cond.faceUpBondsMin != null && pl.bonds.filter(function (b) { return b.faceUp; }).length < cond.faceUpBondsMin) return false;
  if (cond.faceDownBondsMin != null && pl.bonds.filter(function (b) { return !b.faceUp; }).length < cond.faceDownBondsMin) return false;
  if (cond.handMin != null && pl.hand.length < cond.handMin) return false;
  if (cond.handMax != null && pl.hand.length > cond.handMax) return false;
  if (cond.opponentHandMin != null && opp.hand.length < cond.opponentHandMin) return false;
  if (cond.opponentHandMax != null && opp.hand.length > cond.opponentHandMax) return false;
  if (cond.orbsMin != null && pl.orbs.length < cond.orbsMin) return false;
  if (cond.orbsMax != null && pl.orbs.length > cond.orbsMax) return false;
  if (cond.opponentOrbsMin != null && opp.orbs.length < cond.opponentOrbsMin) return false;
  if (cond.opponentOrbsMax != null && opp.orbs.length > cond.opponentOrbsMax) return false;
  if (cond.fewerOrbsThanOpponent && !(pl.orbs.length < opp.orbs.length)) return false;
  if (cond.fewerOrEqualBondsThanOpponent && !(pl.bonds.length <= opp.bonds.length)) return false;
  if (cond.fewerBondsThanOpponent && !(pl.bonds.length < opp.bonds.length)) return false;
  if (cond.fewerOrEqualOrbsThanOpponent && !(pl.orbs.length <= opp.orbs.length)) return false;
  if (cond.moreOrbsThanOpponent && !(pl.orbs.length > opp.orbs.length)) return false;
  if (cond.faceUpOrbsMin != null && faceUpOrbCount(state, owner) < cond.faceUpOrbsMin) return false;
  if (cond.faceUpOrbsMax != null && faceUpOrbCount(state, owner) > cond.faceUpOrbsMax) return false;
  if (cond.faceDownOrbsMin != null &&
      pl.orbs.length - faceUpOrbCount(state, owner) < cond.faceDownOrbsMin) return false;
  if (cond.opponentFaceUpOrbsMin != null &&
      faceUpOrbCount(state, 1 - owner) < cond.opponentFaceUpOrbsMin) return false;
  if (cond.bondsOdd && pl.bonds.length % 2 === 0) return false;
  if (cond.bondsEven && pl.bonds.length % 2 !== 0) return false;
  if (cond.handMoreThanOpponent && !(pl.hand.length > opp.hand.length)) return false;
  if (cond.handFewerThanOpponent && !(pl.hand.length < opp.hand.length)) return false;
  if (cond.noOtherNonMcAllies && unitsOf(state, owner).some(function (u) {
    return u.id !== unit.id && !u.isMC; })) return false;
  if (cond.targetAffinityAny && !(ctx.targetUnit &&
      cond.targetAffinityAny.some(function (a) {
        return affinitiesOf(state, ctx.targetUnit).includes(a); })))
    return false;
  if (cond.otherAffinityAlliesMin && unitsOf(state, owner).filter(function (u) {
    return u.id !== unit.id &&
      affinitiesOf(state, u).includes(cond.otherAffinityAlliesMin.affinity);
  }).length < cond.otherAffinityAlliesMin.min) return false;
  if (cond.noAffinityAllies && unitsOf(state, owner).some(function (u) {
    return affinitiesOf(state, u).includes(cond.noAffinityAllies);
  })) return false;
  if (cond.affinityAllyCostMin && !unitsOf(state, owner).some(function (u) {
    return affinitiesOf(state, u).includes(cond.affinityAllyCostMin.affinity) &&
      unitDeployCost(state, u) >= cond.affinityAllyCostMin.minCost;
  })) return false;
  if (cond.noFaceUpBonds && pl.bonds.some(function (b) { return b.faceUp; }))
    return false;
  if (cond.allyAttackMin != null && !unitsOf(state, owner).some(function (u) {
    return num(topCard(state, u).attack) >= cond.allyAttackMin;
  })) return false;
  if (cond.bothBackLineUnits &&
      !(unitsOf(state, owner).some(function (u) { return u.row === 'rearguard'; }) &&
        unitsOf(state, 1 - owner).some(function (u) { return u.row === 'rearguard'; })))
    return false;
  if (cond.noOtherFrontAllies && unitsOf(state, owner).some(function (u) {
    return u.id !== unit.id && u.row === 'vanguard';
  })) return false;
  if (cond.targetAttackMin != null && !(ctx.targetUnit &&
      num(topCard(state, ctx.targetUnit).attack) >= cond.targetAttackMin))
    return false;
  if (cond.destroyedByAttack && !ctx.destroyedByAttack) return false;
  if (cond.deployedIsMC && !(ctx.deployedUnit && ctx.deployedUnit.isMC))
    return false;
  if (cond.frontAffinityAlliesMin && unitsOf(state, owner).filter(function (u) {
    return u.id !== unit.id && u.row === 'vanguard' &&
      affinitiesOf(state, u).includes(cond.frontAffinityAlliesMin.affinity);
  }).length < cond.frontAffinityAlliesMin.min) return false;
  if (cond.frontEnemiesMax != null && unitsOf(state, 1 - owner)
      .filter(function (u) { return u.row === 'vanguard'; }).length >
        cond.frontEnemiesMax) return false;
  if (cond.allyAffinityCountEqual && unitsOf(state, owner).filter(function (u) {
    return affinitiesOf(state, u).includes(cond.allyAffinityCountEqual.affinity);
  }).length !== cond.allyAffinityCountEqual.count) return false;
  if (cond.totalUnitsMin != null &&
      unitsOf(state, owner).length + unitsOf(state, 1 - owner).length <
        cond.totalUnitsMin) return false;
  if (cond.backLineAlliesMin != null && unitsOf(state, owner)
      .filter(function (u) { return u.row === 'rearguard'; }).length <
        cond.backLineAlliesMin) return false;
  if (cond.symbolAllyCount) {
    const c2 = cond.symbolAllyCount;
    if (unitsOf(state, owner).filter(function (u) {
      return unitSymbols(state, u).includes(c2.symbol);
    }).length < c2.min) return false;
  }
  if (cond.sameRowAffinity && !unitsOf(state, owner).some(function (u) {
    return u.id !== unit.id && u.row === unit.row &&
      affinitiesOf(state, u).includes(cond.sameRowAffinity);
  })) return false;
  if (cond.backLineAllyAttackMax != null && !unitsOf(state, owner).some(
      function (u) {
        return u.row === 'rearguard' &&
          num(topCard(state, u).attack) <= cond.backLineAllyAttackMax;
      })) return false;
  if (cond.alliesMin != null && unitsOf(state, owner).length < cond.alliesMin) return false;
  if (cond.enemiesMin != null && unitsOf(state, 1 - owner).length < cond.enemiesMin) return false;
  if (cond.otherAlliesMax != null &&
      unitsOf(state, owner).filter(function (u) { return u.id !== unit.id; }).length > cond.otherAlliesMax) return false;
  if (cond.mcUnitName) {
    const mc0 = unitsOf(state, owner).find(function (u) { return u.isMC; });
    if (!mc0 || !unitNamesOf(state, mc0).includes(cond.mcUnitName)) return false;
  }
  if (cond.opponentMcUnitName) {
    const mc1 = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
    if (!mc1 || !unitNamesOf(state, mc1).includes(cond.opponentMcUnitName)) return false;
  }
  if (cond.moreAlliesThanEnemies && !(unitsOf(state, owner).length > unitsOf(state, 1 - owner).length)) return false;
  if (cond.noNonMcEnemies && unitsOf(state, 1 - owner).some(function (u) { return !u.isMC; })) return false;
  if (cond.otherAlliesMin != null &&
      unitsOf(state, owner).filter(function (u) { return u.id !== unit.id; }).length < cond.otherAlliesMin) return false;
  if (cond.color && !cardColors(card).includes(cond.color)) return false;
  if (cond.symbol && !unitSymbols(state, unit).includes(cond.symbol)) return false;
  if (cond.stackMin != null && unit.stack.length < cond.stackMin) return false;
  if (cond.classChanged && !(unit.stack.length > 1 && card.classChangeCost != null)) return false;
  // ally presence / counts (other ally unless stated)
  const allies = unitsOf(state, owner);
  const others = allies.filter(function (u) { return u.id !== unit.id; });
  if (cond.allyUnitName && !others.some(function (u) { return unitNamesOf(state, u).includes(cond.allyUnitName); })) return false;
  if (cond.allyUnitNameAny && !others.some(function (u) {
    return namesIntersect(unitNamesOf(state, u), cond.allyUnitNameAny); })) return false;
  if (cond.noAllyUnitNameAny && others.some(function (u) {
    return namesIntersect(unitNamesOf(state, u), cond.noAllyUnitNameAny); })) return false;
  if (cond.allyUnitNameAll && !cond.allyUnitNameAll.every(function (n) {
    return others.some(function (u) { return unitNamesOf(state, u).includes(n); }); })) return false;
  if (cond.sameRowAllyUnitNameAny && !others.some(function (u) {
    return u.row === unit.row && namesIntersect(unitNamesOf(state, u), cond.sameRowAllyUnitNameAny); })) return false;
  if (cond.allyAffinityCount) {
    const c = cond.allyAffinityCount;
    const pool = c.other ? others : allies;
    if (pool.filter(function (u) { return affinitiesOf(state, u).includes(c.affinity); }).length < c.min) return false;
  }
  if (cond.allySymbolCount) {
    const c = cond.allySymbolCount;
    const pool = c.other ? others : allies;
    if (pool.filter(function (u) { return unitSymbols(state, u).includes(c.symbol); }).length < c.min) return false;
  }
  if (cond.allyDeployCostCount) {
    const c = cond.allyDeployCostCount;
    const pool = c.other ? others : allies;
    const n = pool.filter(function (u) {
      const dc = unitDeployCost(state, u);
      return dc != null && (c.minCost == null || dc >= c.minCost) && (c.maxCost == null || dc <= c.maxCost);
    }).length;
    if (n < c.min) return false;
  }
  if (cond.bondSymbolCount) {
    const c = cond.bondSymbolCount;
    // 絆張數條件看絆區全部卡（含裏側？卡面記述裏側不參照，6.4.4.2；但「N 張 X 絆」
    // 實務以表側計，見 EFFECTS-STATUS 明標）——以表側絆計。
    const n = pl.bonds.filter(function (b) {
      return b.faceUp && cardSymbolsOf(state, cardOf(state, b.uid)).includes(c.symbol);
    }).length;
    if (n < c.min) return false;
  }
  if (cond.bondSymbolsEach) {
    const c = cond.bondSymbolsEach;
    const okEach = c.symbols.every(function (sym) {
      return pl.bonds.filter(function (b) {
        return b.faceUp && cardSymbolsOf(state, cardOf(state, b.uid)).includes(sym);
      }).length >= c.min;
    });
    if (!okEach) return false;
  }
  // combat target (opponent unit) conditions
  const tu = ctx.targetUnit;
  if (cond.targetIsMC && !(tu && tu.isMC)) return false;
  if (cond.targetNotMC && !(tu && !tu.isMC)) return false;
  if (cond.targetRow && !(tu && tu.row === cond.targetRow)) return false;
  if (cond.targetAffinity && !(tu && affinitiesOf(state, tu).includes(cond.targetAffinity))) return false;
  if (cond.targetAffinityAny && !(tu && cond.targetAffinityAny.some(function (a) {
    return affinitiesOf(state, tu).includes(a); }))) return false;
  if (cond.targetAffinityNot && !(tu && !affinitiesOf(state, tu).includes(cond.targetAffinityNot))) return false;
  if (cond.targetColor && !(tu && cardColors(topCard(state, tu)).includes(cond.targetColor))) return false;
  if (cond.targetSymbol && !(tu && unitSymbols(state, tu).includes(cond.targetSymbol))) return false;
  if (cond.targetDeployCostMin != null || cond.targetDeployCostMax != null || cond.targetDeployCostEqual != null) {
    const dc = tu ? unitDeployCost(state, tu) : null;
    if (dc == null) return false;
    if (cond.targetDeployCostMin != null && dc < cond.targetDeployCostMin) return false;
    if (cond.targetDeployCostMax != null && dc > cond.targetDeployCostMax) return false;
    if (cond.targetDeployCostEqual != null && dc !== cond.targetDeployCostEqual) return false;
  }
  // supported unit conditions (onSupportSuccess; ctx.supportedUnit)
  const su = ctx.supportedUnit;
  if (cond.supportSide && ctx.supportSide !== cond.supportSide) return false;
  if (cond.supportedAffinity && !(su && affinitiesOf(state, su).includes(cond.supportedAffinity))) return false;
  if (cond.supportedAffinityAny && !(su && cond.supportedAffinityAny.some(function (a) {
    return affinitiesOf(state, su).includes(a); }))) return false;
  if (cond.supportedColor && !(su && cardColors(topCard(state, su)).includes(cond.supportedColor))) return false;
  if (cond.supportedSymbol && !(su && unitSymbols(state, su).includes(cond.supportedSymbol))) return false;
  if (cond.supportedSymbolLess && !(su && unitSymbols(state, su).length === 0)) return false;
  if (cond.supportedHasSymbol && !(su && unitSymbols(state, su).length > 0)) return false;
  if (cond.supportedSymbolAny && !(su && cond.supportedSymbolAny.some(function (x) {
    return unitSymbols(state, su).includes(x); }))) return false;
  if (cond.supportedUnitNameAny && !(su && namesIntersect(unitNamesOf(state, su), cond.supportedUnitNameAny))) return false;
  if (cond.supportedNotMC && !(su && !su.isMC)) return false;
  if (cond.supportedNameOrAffinity) {
    const c2 = cond.supportedNameOrAffinity;
    const okName = su && c2.names && namesIntersect(unitNamesOf(state, su), c2.names);
    const okAff = su && c2.affinities && c2.affinities.some(function (a) {
      return affinitiesOf(state, su).includes(a); });
    if (!okName && !okAff) return false;
  }
  if (cond.supportedIsMC && !(su && su.isMC)) return false;
  // deployed unit conditions (onAllyDeploy; ctx.deployedUnit)
  const du = ctx.deployedUnit;
  if (cond.deployedAffinity && !(du && affinitiesOf(state, du).includes(cond.deployedAffinity))) return false;
  if (cond.deployedAffinityAny && !(du && cond.deployedAffinityAny.some(function (a) {
    return affinitiesOf(state, du).includes(a); }))) return false;
  if (cond.deployedClassChange && !ctx.deployedClassChange) return false;
  if (cond.supportUnitNameAny && !(ctx.supportCard &&
      namesIntersect(cardUnitNames(state, ctx.supportCard), cond.supportUnitNameAny))) return false;
  if (cond.noAllyUnitNameAny && unitsOf(state, unit.owner).some(function (u) {
    return namesIntersect(unitNamesOf(state, u), cond.noAllyUnitNameAny); })) return false;
  if (cond.attackerRowIs && !(ctx.attackerUnit && ctx.attackerUnit.row === cond.attackerRowIs)) return false;
  if (cond.deployedSymbol && !(du && unitSymbols(state, du).includes(cond.deployedSymbol))) return false;
  if (cond.deployedDeployCostMax != null || cond.deployedDeployCostMin != null ||
      cond.deployedDeployCostEqual != null) {
    const dc = du ? unitDeployCost(state, du) : null;
    if (dc == null) return false;
    if (cond.deployedDeployCostMax != null && dc > cond.deployedDeployCostMax) return false;
    if (cond.deployedDeployCostMin != null && dc < cond.deployedDeployCostMin) return false;
    if (cond.deployedDeployCostEqual != null && dc !== cond.deployedDeployCostEqual) return false;
  }
  if (cond.bondCardAffinity && !(ctx.bondCard &&
      cardAffinitiesOf(state, ctx.bondCard).includes(cond.bondCardAffinity))) return false;
  if (cond.bondCardSymbol && !(ctx.bondCard &&
      cardSymbolsOf(state, ctx.bondCard).includes(cond.bondCardSymbol))) return false;
  if (cond.attackerAffinity && !(ctx.attackerUnit &&
      affinitiesOf(state, ctx.attackerUnit).includes(cond.attackerAffinity)))
    return false;
  if (cond.selfAttackMin != null && num(topCard(state, unit).attack) + (unit.tempPower || 0) < cond.selfAttackMin)
    return false;
  if (cond.deployedClassChanged && !ctx.deployedClassChange) return false;
  if (cond.deployedUnitNameAny && !(du && namesIntersect(unitNamesOf(state, du), cond.deployedUnitNameAny))) return false;
  if (cond.deployedOther && !(du && du.id !== unit.id)) return false;
  if (cond.notClassChanged && unit.stack.length > 1 && card.classChangeCost != null) return false;
  if (cond.moreBondsThanOpponent && !(pl.bonds.length > opp.bonds.length)) return false;
  if (cond.totalUnitsEqual != null &&
      unitsOf(state, owner).length + unitsOf(state, 1 - owner).length !== cond.totalUnitsEqual) return false;
  if (cond.allyColorCount) {
    const c = cond.allyColorCount;
    const pool = c.other ? others : allies;
    if (pool.filter(function (u) {
      return cardColors(topCard(state, u)).includes(c.color); }).length < c.min) return false;
  }
  if (cond.bondAffinityCount) {
    const c = cond.bondAffinityCount;
    if (pl.bonds.filter(function (b) {
      return b.faceUp && cardAffinitiesOf(state, cardOf(state, b.uid)).includes(c.affinity);
    }).length < c.min) return false;
  }
  if (cond.otherAllyAttackMin) {
    const c = cond.otherAllyAttackMin;
    if (others.filter(function (u) {
      return unitPower(state, u) >= c.attack; }).length < (c.min || 1)) return false;
  }
  if (cond.othersOnlyName && others.some(function (u) {
    return !unitNamesOf(state, u).includes(cond.othersOnlyName); })) return false;
  if (cond.enemiesMax != null && unitsOf(state, 1 - owner).length > cond.enemiesMax) return false;
  if (cond.deployedUnitNameNot && !(du && !unitNamesOf(state, du).includes(cond.deployedUnitNameNot))) return false;
  if (cond.alliesFewerThanEnemies && !(allies.length < unitsOf(state, 1 - owner).length)) return false;
  if (cond.allyInRowCount) {
    const c = cond.allyInRowCount;
    const pool = c.other ? others : allies;
    if (pool.filter(function (u) { return u.row === c.row; }).length < c.min) return false;
  }
  if (cond.enemyInRowCount) {
    const c = cond.enemyInRowCount;
    if (unitsOf(state, 1 - owner).filter(function (u) { return u.row === c.row; }).length < c.min) return false;
  }
  if (cond.mcRow) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc || mc.row !== cond.mcRow) return false;
  }
  if (cond.deployedSymbol && !(ctx.deployedUnit &&
      unitSymbols(state, ctx.deployedUnit).includes(cond.deployedSymbol))) return false;
  if (cond.movedUnitName && !(ctx.movedUnit &&
      unitNamesOf(state, ctx.movedUnit).includes(cond.movedUnitName))) return false;
  if (cond.noAllyUnitName && unitsOf(state, unit.owner).some(function (u) {
    return unitNamesOf(state, u).includes(cond.noAllyUnitName); })) return false;
  if (cond.defendingUnitNameNot && !(ctx.defendingUnit &&
      !unitNamesOf(state, ctx.defendingUnit).includes(cond.defendingUnitNameNot))) return false;
  if (cond.attackerUnitNameAny && !(ctx.attackerUnit &&
      namesIntersect(unitNamesOf(state, ctx.attackerUnit), cond.attackerUnitNameAny))) return false;
  if (cond.usedSkillThisTurn) {
    if (!unit.usedSkills || unit.usedSkills[cond.usedSkillThisTurn] !== onceKeyOf(state)) return false;
  }
  // support card conditions (CONT while supported; ctx.supportCard = card object)
  const sc = ctx.supportCard;
  if (cond.supportUnitNameAny && !(sc && namesIntersect(cardUnitNames(state, sc), cond.supportUnitNameAny))) return false;
  if (cond.supportAffinity && !(sc && cardAffinitiesOf(state, sc).includes(cond.supportAffinity))) return false;
  if (cond.supportAffinityAny && !(sc && cond.supportAffinityAny.some(function (a) {
    return cardAffinitiesOf(state, sc).includes(a); }))) return false;
  if (cond.supportValueEqual != null && !(sc && num(sc.support) === cond.supportValueEqual)) return false;
  if (cond.supportSymbol && !(sc && cardSymbolsOf(state, sc).includes(cond.supportSymbol))) return false;
  if (cond.supportColor && !(sc && cardColors(sc).includes(cond.supportColor))) return false;
  if (cond.supportAffinityNot && !(sc && !cardAffinitiesOf(state, sc).includes(cond.supportAffinityNot))) return false;
  if (cond.supportSymbolNot && !(sc && !cardSymbolsOf(state, sc).includes(cond.supportSymbolNot))) return false;
  if (cond.supportHasSkill && !(sc && (sc.skills || []).some(function (sk) {
    return /SUPP|Support/.test(sk.text_en || ''); }))) return false;
  if (cond.supportDeployCostMax != null && !(sc && sc.deployCost != null &&
      num(sc.deployCost) <= cond.supportDeployCostMax)) return false;
  if (cond.supportDeployCostMin != null && !(sc && sc.deployCost != null &&
      num(sc.deployCost) >= cond.supportDeployCostMin)) return false;
  return true;
}
function effectsFor(state, code) { return (state.effects && state.effects[code]) || []; }
function hasAutoEffect(state, code) { return effectsFor(state, code).length > 0; }
/* 比例加成（phase4-A）：effect.per 指定計數來源，amount 為每單位加成。
   per: otherAllies|allies|enemies|otherAffinityAllies|affinityAllies|
        otherSymbolAllies|symbolAllies|bonds|faceUpBonds|faceDownBonds|
        hand|orbs|faceUpOrbs|retreat|otherAlliesDeployCostMax（filter 用 effect 欄位） */
function auraPerCount(state, src, ef) {
  if (!ef.per) return 1;
  const owner = src.owner, pl = state.players[owner];
  const allies = unitsOf(state, owner);
  const others = allies.filter(function (u) { return u.id !== src.id; });
  switch (ef.per) {
    case 'otherAllies': return others.length;
    case 'allies': return allies.length;
    case 'enemies': return unitsOf(state, 1 - owner).length;
    case 'otherAffinityAllies':
      return others.filter(function (u) { return affinitiesOf(state, u).includes(ef.affinity); }).length;
    case 'affinityAllies':
      return allies.filter(function (u) { return affinitiesOf(state, u).includes(ef.affinity); }).length;
    case 'otherSymbolAllies':
      return others.filter(function (u) { return unitSymbols(state, u).includes(ef.symbol); }).length;
    case 'symbolAllies':
      return allies.filter(function (u) { return unitSymbols(state, u).includes(ef.symbol); }).length;
    case 'bonds': return pl.bonds.length;
    case 'faceUpBonds': return pl.bonds.filter(function (b) { return b.faceUp; }).length;
    case 'faceDownBonds': return pl.bonds.filter(function (b) { return !b.faceUp; }).length;
    case 'hand': return pl.hand.length;
    case 'orbs': return pl.orbs.length;
    case 'faceUpOrbs': return faceUpOrbCount(state, owner);
    case 'retreat': return pl.retreat.length;
    case 'otherClassChangedAllies':
      return others.filter(function (u) {
        return u.stack.length > 1 && topCard(state, u).classChangeCost != null;
      }).length;
    case 'otherNamedAllies':
      return others.filter(function (u) {
        return unitNamesOf(state, u).includes(ef.unitName);
      }).length;
    case 'stackUnder':
      return Math.max(0, src.stack.length - 1);
    case 'retreatNameCount':
      return pl.retreat.filter(function (uid) {
        return cardUnitNames(state, cardOf(state, uid)).includes(ef.unitName);
      }).length;
    case 'bondSymbol':
      return pl.bonds.filter(function (b) {
        return b.faceUp && cardSymbolsOf(state, cardOf(state, b.uid)).includes(ef.symbol);
      }).length;
    case 'affinityEnemies':
      return unitsOf(state, 1 - owner).filter(function (u) {
        return affinitiesOf(state, u).includes(ef.affinity); }).length;
    case 'bondAffinity':
      return pl.bonds.filter(function (b) {
        return b.faceUp && cardAffinitiesOf(state, cardOf(state, b.uid)).includes(ef.affinity);
      }).length;
    case 'retreatAffinity':
      return pl.retreat.filter(function (uid) {
        return cardAffinitiesOf(state, cardOf(state, uid)).includes(ef.affinity);
      }).length;
    case 'enemyHand': return state.players[1 - owner].hand.length;
    case 'faceDownOrbs': return pl.orbs.length - faceUpOrbCount(state, owner);
    default: return 1;
  }
}
function auraPower(state, unit) {
  let sum = 0;
  [unit.owner, 1 - unit.owner].forEach(function (srcOwner) {
    unitsOf(state, srcOwner).forEach(function (src) {
      effectsFor(state, codeOf(state, topUid(src))).forEach(function (e) {
        if (e.trigger !== 'aura' || !e.effect || e.effect.type !== 'power') return;
        if (!conditionOk(state, src, e.condition, null)) return;
        const t = e.target || 'self';
        const sameSide = src.owner === unit.owner;
        if (t === 'self' && src.id !== unit.id) return;
        if (t === 'otherAllies' && !(sameSide && src.id !== unit.id)) return;
        if (t === 'allAllies' && !sameSide) return;
        if (t === 'mainCharacter' && !(sameSide && unit.isMC)) return;
        if (t === 'namedAlly' && !(sameSide && src.id !== unit.id &&
            e.targetFilter && unitNamesOf(state, unit).includes(e.targetFilter.unitName))) return;
        if (t === 'allEnemies' && sameSide) return;
        if (e.targetFilter && (t === 'allAllies' || t === 'otherAllies' || t === 'allEnemies') &&
            !unitMatchesFilter(state, src, unit, e.targetFilter)) return;
        if (['self', 'otherAllies', 'allAllies', 'mainCharacter', 'namedAlly', 'allEnemies'].indexOf(t) < 0) return;
        sum += (e.effect.amount || 0) * auraPerCount(state, src, e.effect);
      });
    });
  });
  return sum;
}
/* 支援力（卡面 + 手動修正 manualSupport）。手動修正以「被支援單位」計：
   該單位戰鬥支援成功時加進支援加成；比照 manualPower，回合結束不自動清除。 */
function supportValueOf(state, unit) {
  return num(topCard(state, unit).support) + (unit.manualSupport || 0);
}
function unitPower(state, unit) {
  const c = topCard(state, unit);
  const temp = (unit.tempEffects || []).reduce(function (a, e) { return a + (e.amount || 0); }, 0);
  let v = num(c.attack) + auraPower(state, unit) + (unit.tempPower || 0) + temp + (unit.manualPower || 0);
  if (unit.powerDoubleExpiresAfterPlayer != null) v *= 2;
  return v;
}

/* ---------- target / card choice helpers ---------- */
function unitMatchesFilter(state, srcUnit, unit, f) {
  if (!f) return true;
  const card = topCard(state, unit);
  if (f.row && unit.row !== f.row) return false;
  if (f.sameRowAsSource && srcUnit && unit.row !== srcUnit.row) return false;
  if (f.notMC && unit.isMC) return false;
  if (f.attackedThisTurn && unit.attackedTurnKey !== onceKeyOf(state)) return false;
  if (f.hasSupportSkill) {
    const top = cardOf(state, topUid(unit));
    if (!(top.skills || []).some(function (sk) {
      return /^(SUPP|\[SUPP\]|Support)/.test(sk.text_en || ''); })) return false;
  }
  if (f.hasSkillName) {
    const top = cardOf(state, topUid(unit));
    if (!(top.skills || []).some(function (sk) {
      return sk.name_en === f.hasSkillName; })) return false;
  }
  if (f.isMC && !unit.isMC) return false;
  if (f.affinity && !affinitiesOf(state, unit).includes(f.affinity)) return false;
  if (f.affinityAll && !f.affinityAll.every(function (a) {
    return affinitiesOf(state, unit).includes(a); })) return false;
  if (f.classChanged && !unit.classChanged) return false;
  if (f.other && srcUnit && unit.id === srcUnit.id) return false;
  if (f.untapped && unit.tapped) return false;
  if (f.tapped && !unit.tapped) return false;
  if (f.differentRow && srcUnit && unit.row === srcUnit.row) return false;
  if (f.affinityAny && !f.affinityAny.some(function (a) { return affinitiesOf(state, unit).includes(a); })) return false;
  if (f.symbol && !unitSymbols(state, unit).includes(f.symbol)) return false;
  if (f.symbolAny && !f.symbolAny.some(function (x) { return unitSymbols(state, unit).includes(x); })) return false;
  if (f.symbolAll && !f.symbolAll.every(function (x) { return unitSymbols(state, unit).includes(x); })) return false;
  if (f.symbolLess && unitSymbols(state, unit).length) return false;
  if (f.color && !cardColors(card).includes(f.color)) return false;
  if (f.unitName && !unitNamesOf(state, unit).includes(f.unitName)) return false;
  if (f.unitNameAny && !namesIntersect(unitNamesOf(state, unit), f.unitNameAny)) return false;
  if (f.unitNameNot && unitNamesOf(state, unit).includes(f.unitNameNot)) return false;
  if (f.affinityNot && affinitiesOf(state, unit).includes(f.affinityNot)) return false;
  if (f.attackMin != null && unitPower(state, unit) < f.attackMin) return false;
  if (f.attackMax != null && unitPower(state, unit) > f.attackMax) return false;
  if (f.tapped && !unit.tapped) return false;
  if (f.untapped && unit.tapped) return false;
  if (f.attackedThisTurn && unit.attackedTurnKey !== state.turn + ':' + state.active &&
      !(unit.attackedTurnKey && unit.attackedTurnKey.split(':')[0] === String(state.turn))) return false;
  if (f.deployCostMin != null || f.deployCostMax != null || f.deployCostEqual != null) {
    const dc = unitDeployCost(state, unit);
    if (dc == null) return false;
    if (f.deployCostMin != null && dc < f.deployCostMin) return false;
    if (f.deployCostMax != null && dc > f.deployCostMax) return false;
    if (f.deployCostEqual != null && dc !== f.deployCostEqual) return false;
  }
  return true;
}
function legalTargetUnits(state, srcUnit, def) {
  const owner = srcUnit.owner;
  let pool = [];
  if (def.target === 'chooseAlly') pool = unitsOf(state, owner);
  else if (def.target === 'chooseOtherAlly') pool = unitsOf(state, owner).filter(function (u) { return u.id !== srcUnit.id; });
  else if (def.target === 'chooseEnemy') pool = unitsOf(state, 1 - owner);
  else if (def.target === 'chooseUnit') pool = Object.values(state.units);
  else return [];
  if (def.effect && def.effect.excludeSupported && state.pendingCombat) {
    const c = state.pendingCombat;
    const supportedId = c.attackerPlayer === owner ? c.attackerId : c.defenderId;
    pool = pool.filter(function (u) { return u.id !== supportedId; });
  }
  return pool.filter(function (u) { return unitMatchesFilter(state, srcUnit, u, def.targetFilter); });
}
function cardMatchesFilter(state, srcUnit, uid, f) {
  if (!f) return true;
  const card = cardOf(state, uid);
  if (f.unitName && !cardUnitNames(state, card).includes(f.unitName)) return false;
  if (f.unitNameNot && cardUnitNames(state, card).includes(f.unitNameNot)) return false;
  if (f.unitNameAny && !namesIntersect(cardUnitNames(state, card), f.unitNameAny)) return false;
  if (f.affinity && !cardAffinitiesOf(state, card).includes(f.affinity)) return false;
  if (f.affinityAny && !f.affinityAny.some(function (a) { return cardAffinitiesOf(state, card).includes(a); })) return false;
  if (f.symbol && !cardSymbolsOf(state, card).includes(f.symbol)) return false;
  if (f.symbolAny && !f.symbolAny.some(function (x) { return cardSymbolsOf(state, card).includes(x); })) return false;
  if (f.symbolAll && !f.symbolAll.every(function (x) { return cardSymbolsOf(state, card).includes(x); })) return false;
  if (f.symbolLess && cardSymbolsOf(state, card).length) return false;
  if (f.affinityAll && !f.affinityAll.every(function (a) { return cardAffinitiesOf(state, card).includes(a); })) return false;
  if (f.color && !cardColors(card).includes(f.color)) return false;
  if (f.sameUnitAsMC) {
    const mc = unitsOf(state, srcUnit.owner).find(function (u) { return u.isMC; });
    if (!mc || !namesIntersect(cardUnitNames(state, card), unitNamesOf(state, mc))) return false;
  }
  if (f.sameUnitAsSource && !namesIntersect(cardUnitNames(state, card), unitNamesOf(state, srcUnit))) return false;
  if (f.supportSkillName && !(card.skills || []).some(function (sk) {
    return sk.name_en === f.supportSkillName; })) return false;
  if (f.deployCostMin != null || f.deployCostMax != null || f.deployCostEqual != null) {
    const dc = deployCostOf(state, srcUnit.owner, card);
    if (dc == null) return false;
    if (f.deployCostMin != null && dc < f.deployCostMin) return false;
    if (f.deployCostMax != null && dc > f.deployCostMax) return false;
    if (f.deployCostEqual != null && dc !== f.deployCostEqual) return false;
  }
  return true;
}
function legalTargetCards(state, srcUnit, def) {
  if (def.target === 'chooseHandOrRetreatCard') {
    const pl0 = state.players[srcUnit.owner];
    return pl0.hand.concat(pl0.retreat).filter(function (uid) {
      return cardMatchesFilter(state, srcUnit, uid, def.targetFilter);
    });
  }
  const pl = state.players[srcUnit.owner];
  let pool = [];
  if (def.target === 'chooseRetreatCard') pool = pl.retreat.slice();
  else if (def.target === 'chooseHandCard') pool = pl.hand.slice();
  else if (def.target === 'chooseDeckCard') pool = pl.deck.slice();
  else if (def.target === 'chooseOrbCard') {
    const f2 = def.targetFilter || {};
    pool = pl.orbs.filter(function (o) {
      return (!f2.faceUp || orbFaceUp(o)) && (!f2.faceDown || !orbFaceUp(o));
    }).map(orbUid);
  } else if (def.target === 'chooseOpponentOrbCard') {
    const f3 = def.targetFilter || {};
    pool = state.players[1 - srcUnit.owner].orbs.filter(function (o) {
      return (!f3.faceUp || orbFaceUp(o)) && (!f3.faceDown || !orbFaceUp(o));
    }).map(orbUid);
  } else if (def.target === 'chooseInfiniteCard') pool = pl.infinite.slice();
  else if (def.target === 'chooseBondCard') {
    const f = def.targetFilter || {};
    pool = pl.bonds.filter(function (b) {
      return (!f.faceUp || b.faceUp) && (!f.faceDown || !b.faceUp);
    }).map(function (b) { return b.uid; });
  } else return [];
  return pool.filter(function (uid) { return cardMatchesFilter(state, srcUnit, uid, def.targetFilter); });
}
function isChooseTarget(def) { return def.target && def.target.indexOf('choose') === 0; }
function isCardTarget(def) {
  return ['chooseRetreatCard', 'chooseHandCard', 'chooseBondCard', 'chooseDeckCard',
          'chooseOrbCard', 'chooseOpponentOrbCard', 'chooseInfiniteCard',
          'chooseHandOrRetreatCard'].includes(def.target);
}

/* ---------- pending choices (triggered effects) ---------- */
function queueChoice(state, choice) {
  choice.id = 'ch' + (state.nextChoiceId++);
  state.pendingChoices.push(choice);
  state.pendingChoice = state.pendingChoices[0] || null;
  log(state, choice.player, '等待選擇：' + choice.label + (choice.optional ? '（可取消）' : '（不可取消）') + '。',
    choice.sourceCode || null);
  return choice;
}
function syncPendingChoice(state) {
  state.pendingChoice = state.pendingChoices[0] || null;
}

/* ---------- generic effect application ---------- */
function applyEffect(state, srcUnit, def, ctx) {
  ctx = ctx || {};
  if (def.name_en && state.units[srcUnit.id] === srcUnit) {
    srcUnit.usedSkills = srcUnit.usedSkills || {};
    srcUnit.usedSkills[def.name_en] = onceKeyOf(state);
  }
  const owner = srcUnit.owner, ef = def.effect || {};
  const label = def.name_zh || def.name_en || def.id || '效果';
  const srcCode = ctx.sourceCode || codeOf(state, topUid(srcUnit));
  function expiresAfter(duration) {
    if (duration === 'opponentTurnEnd') return 1 - owner;
    return state.active; // 'turn' / 'combat' fallback: end of current turn
  }
  function powerTo(unit, amount) {
    if (!unit) return;
    if (ef.per) amount = amount * auraPerCount(state, srcUnit, ef);
    if (ef.duration === 'combat' && ctx.combatPowerBonus) {
      ctx.combatPowerBonus[unit.id] = (ctx.combatPowerBonus[unit.id] || 0) + amount;
    } else if (ef.duration) {
      unit.tempEffects = unit.tempEffects || [];
      unit.tempEffects.push({ amount, expiresAfterPlayer: expiresAfter(ef.duration) });
    } else {
      unit.tempPower = (unit.tempPower || 0) + amount;
    }
    log(state, owner, '[' + label + '] ' + unitName(state, unit) + ' 戰鬥力' + (amount >= 0 ? '+' : '') + amount + '。', srcCode);
  }
  function chosenUnits() {
    if (ctx.chosenUnits && ctx.chosenUnits.length) return ctx.chosenUnits;
    if (ctx.chosenUnit) return [ctx.chosenUnit];
    if (def.target === 'attackerUnit' && ctx.attackerUnit) return [ctx.attackerUnit];
    if (def.target === 'deployedUnit' && ctx.deployedUnit) return [ctx.deployedUnit];
    if (def.target === 'defendingUnit' && ctx.defendingUnit) return [ctx.defendingUnit];
    if (def.target === 'movedUnit' && ctx.movedUnit) return [ctx.movedUnit];
    return [];
  }
  function moveUnit(unit) {
    if (!unit || !state.units[unit.id]) return;
    const protectedMove = unit.cannotBeMovedExpiresAfterPlayer != null ||
      unitsOf(state, unit.owner).some(function (src) {
      return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
        return d.trigger === 'aura' && d.effect &&
          d.effect.type === 'cannotBeMoved' &&
          (d.target !== 'self' || src.id === unit.id) &&
          conditionOk(state, src, d.condition, null);
      });
    });
    if (protectedMove) {
      log(state, unit.owner, unitName(state, unit) + ' 不可被技能效果移動。', codeOf(state, topUid(unit)));
      return;
    }
    unit.row = unit.row === 'vanguard' ? 'rearguard' : 'vanguard';
    log(state, owner, '[' + label + '] ' + unitName(state, unit) + ' 移動至' + (unit.row === 'vanguard' ? '前衛' : '後衛') + '。', srcCode);
    triggerEffects(state, unit, 'onMoved', { movedUnit: unit });
    unitsOf(state, unit.owner).slice().forEach(function (u) {
      if (u.id !== unit.id) triggerEffects(state, u, 'onAllyMoved', { movedUnit: unit });
    });
    checkForcedMarch(state, unit.owner);
  }
  switch (ef.type) {
    case 'composite': {
      const steps = ef.steps || [];
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        if (step.condition && !conditionOk(state, srcUnit, step.condition, ctx)) continue;
        const stepDef = Object.assign({}, def, { effect: step });
        if (step.target) stepDef.target = step.target;
        if (step.targetFilter) stepDef.targetFilter = step.targetFilter;
        if (step.type === 'sequential' && i < steps.length - 1) {
          // 後續步驟等此選擇結算後才執行（thenSteps）
          stepDef.effect = Object.assign({}, step,
            { thenSteps: steps.slice(i + 1) });
          applyEffect(state, srcUnit, stepDef, ctx);
          break;
        }
        applyEffect(state, srcUnit, stepDef, ctx);
      }
      break;
    }
    case 'power': {
      const t = def.target || 'self';
      if (t === 'self') powerTo(srcUnit, ef.amount || 0);
      else if (t === 'supportedUnit') powerTo(ctx.supportedUnit, ef.amount || 0);
      else if (t === 'deployedUnit') powerTo(ctx.deployedUnit, ef.amount || 0);
      else if (t === 'defendingUnit') powerTo(ctx.defendingUnit, ef.amount || 0);
      else if (t === 'mainCharacter') powerTo(unitsOf(state, owner).find(function (u) { return u.isMC; }), ef.amount || 0);
      else if (t === 'allAllies') unitsOf(state, owner).forEach(function (u) { powerTo(u, ef.amount || 0); });
      else if (t === 'otherAllies') unitsOf(state, owner).forEach(function (u) { if (u.id !== srcUnit.id) powerTo(u, ef.amount || 0); });
      else if (t === 'allEnemies') unitsOf(state, 1 - owner).forEach(function (u) { powerTo(u, ef.amount || 0); });
      else if (t === 'namedAlly') unitsOf(state, owner).forEach(function (u) {
        if (u.id !== srcUnit.id && def.targetFilter &&
            unitNamesOf(state, u).includes(def.targetFilter.unitName)) powerTo(u, ef.amount || 0); });
      else if (t === 'chosen' || t === 'attackerUnit' || t === 'movedUnit' ||
               isChooseTarget(def)) chosenUnits().forEach(function (u) { powerTo(u, ef.amount || 0); });
      break;
    }
    case 'draw': drawCards(state, owner, ef.amount || 1); log(state, owner, '[' + label + '] 抽' + (ef.amount || 1) + '張。', srcCode); break;
    case 'drawThenDiscard': {
      drawCards(state, owner, ef.amount || 1);
      log(state, owner, '[' + label + '] 抽' + (ef.amount || 1) + '張，請選' + (ef.discard || 1) + '張手牌送退避區。', srcCode);
      if (state.players[owner].hand.length) {
        const nd = Math.min(ef.discard || 1, state.players[owner].hand.length);
        queueChoice(state, {
          player: owner, kind: 'discardHandMulti', optional: false, sourceCode: srcCode,
          remaining: nd,
          label: '[' + label + '] 選' + nd + '張手牌送退避區',
          candidateUids: state.players[owner].hand.slice(),
        });
      }
      break;
    }
    case 'opponentDiscard': {
      const opp = 1 - owner;
      const n = Math.min(ef.amount || 1, state.players[opp].hand.length);
      if (n > 0) {
        queueChoice(state, {
          player: opp, kind: 'discardHandMulti', optional: false,
          sourceCode: srcCode, remaining: n,
          label: '[' + label + '] 對手選' + n + '張手牌送退避區',
          candidateUids: state.players[opp].hand.slice(),
        });
      }
      break;
    }
    case 'boundlessTarget': {
      chosenUnits().slice().forEach(function (u) {
        if (!state.units[u.id]) return;
        u.stack.forEach(function (uid) { state.players[u.owner].infinite.push(uid); });
        delete state.units[u.id];
        log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 送至無限區。', srcCode);
      });
      checkForcedMarch(state, 1 - owner); checkForcedMarch(state, owner);
      checkMcDefeat(state);
      break;
    }
    case 'boundlessSelf': {
      srcUnit.stack.forEach(function (uid) { state.players[owner].infinite.push(uid); });
      delete state.units[srcUnit.id];
      log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) + ' 送至無限區。', srcCode);
      checkMcDefeat(state);
      break;
    }
    case 'millTop': {
      const who = ef.whose === 'opponent' ? 1 - owner : owner;
      for (let i = 0; i < (ef.amount || 1); i++) {
        const uid = takeTop(state, who);
        if (!uid) break;
        if (ef.to === 'boundless') state.players[who].infinite.push(uid);
        else state.players[who].retreat.push(uid);
        log(state, owner, '[' + label + '] ' + (who === owner ? '自己' : '對手') +
          '牌組頂「' + cardName(state, uid) + '」送至' +
          (ef.to === 'boundless' ? '無限區' : '退避區') + '。', codeOf(state, uid));
      }
      break;
    }
    case 'antiAffinity': {
      srcUnit.tempAntiAffinity = { affinity: ef.affinity, amount: ef.amount || 30,
        expiresAfterPlayer: expiresAfter(ef.duration || 'turn') };
      log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) +
        ' 取得特效（對' + ef.affinity + ' +' + (ef.amount || 30) + '）。', srcCode);
      break;
    }
    case 'noEvadeAffinity': {
      if (ctx.combat) ctx.combat.noEvadeAffinity = ef.affinity;
      else {
        srcUnit.noEvadeAffinity = ef.affinity;
        srcUnit.noEvadeAffinityExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
      }
      log(state, owner, '[' + label + '] ' + ef.affinity + ' 敵方不可迴避。', srcCode);
      break;
    }
    case 'recoverSameNameAsChosen': case 'deploySameNameAsChosen':
    case 'stackSameNameAsChosen': {
      const ally = ctx.chosenUnit;
      if (!ally) break;
      const names = unitNamesOf(state, ally);
      const zone = ef.zone || 'retreat';
      const pool = (state.players[owner][zone] || []).filter(function (uid) {
        return namesIntersect(cardUnitNames(state, cardOf(state, uid)), names);
      });
      const times = ef.upTo || ef.amount || 1;
      for (let i = 0; i < times; i++) {
        if (!pool.length) break;
        const subDef = {
          name_zh: def.name_zh, name_en: def.name_en,
          target: zone === 'hand' ? 'chooseHandCard' : 'chooseRetreatCard',
          effect: ef.type === 'recoverSameNameAsChosen' ? { type: 'recoverToHand' }
            : ef.type === 'deploySameNameAsChosen' ? { type: 'deployChosen', tapped: !!ef.tapped }
            : { type: 'stackUnderUnit', unitId: ally.id },
        };
        queueChoice(state, {
          player: owner, kind: 'effectTargetCard',
          optional: !!ef.upTo || !!def.optional, sourceCode: srcCode,
          label: '[' + label + '] 選1張與「' + unitName(state, ally) + '」同名的卡',
          candidateUids: pool.slice(), def: subDef, srcUnit, ctx: {},
        });
      }
      break;
    }
    case 'stackUnderUnit': {
      const pl8 = state.players[owner], uid8 = ctx.chosenUid;
      const target8 = state.units[ef.unitId];
      if (!uid8 || !target8) break;
      let removed8 = false;
      ['retreat', 'hand', 'deck'].forEach(function (zone) {
        const i = pl8[zone].indexOf(uid8);
        if (i >= 0 && !removed8) { pl8[zone].splice(i, 1); removed8 = true; }
      });
      if (!removed8) break;
      target8.stack.unshift(uid8); // Growth：疊在下方
      log(state, owner, '[' + label + '] 將「' + cardName(state, uid8) +
        '」疊在「' + unitName(state, target8) + '」下方（成長）。', srcCode);
      break;
    }
    case 'drawThenDeckTop': {
      drawCards(state, owner, ef.amount || 1);
      const np = Math.min(ef.place || 1, state.players[owner].hand.length);
      log(state, owner, '[' + label + '] 抽' + (ef.amount || 1) + '張，請選' + np + '張手牌放牌組頂。', srcCode);
      if (np > 0) {
        queueChoice(state, {
          player: owner, kind: 'handToDeckTop', optional: false, sourceCode: srcCode,
          remaining: np,
          label: '[' + label + '] 選手牌放牌組頂',
          candidateUids: state.players[owner].hand.slice(),
        });
      }
      break;
    }
    case 'revealOwnTopMayRetreat': {
      const pl = state.players[owner];
      if (!pl.deck.length && pl.retreat.length) {
        pl.deck = shuffle(pl.retreat.splice(0), state._rng);
      }
      if (pl.deck.length) {
        const uid = pl.deck[pl.deck.length - 1];
        log(state, owner, '[' + label + '] 查看牌組頂：' + cardName(state, uid) + '。', codeOf(state, uid));
        queueChoice(state, {
          player: owner, kind: 'retreatOwnTop', optional: true, sourceCode: srcCode,
          label: '[' + label + '] 可將牌組頂「' + cardName(state, uid) + '」送退避區',
          candidateUids: [uid],
        });
      }
      break;
    }
    case 'moveSupportedAtCombatEnd':
      if (ctx.combat) ctx.combat.endMoveUnitId = ctx.supportedUnit ? ctx.supportedUnit.id : null;
      log(state, owner, '[' + label + '] 戰鬥結束時可移動攻擊單位。', srcCode);
      break;
    case 'chooseMoveEnemy': {
      const excludeId = ef.excludeSupported && ctx.targetUnit ? ctx.targetUnit.id : null;
      const cands = unitsOf(state, 1 - owner).filter(function (u) { return u.id !== excludeId; });
      if (cands.length) {
        queueChoice(state, {
          player: owner, kind: 'moveUnit', optional: true, sourceCode: srcCode,
          label: '[' + label + '] 可選1名敵方移動',
          candidateUnitIds: cands.map(function (u) { return u.id; }),
        });
      }
      break;
    }
    case 'canAttackBackLine': {
      const targets = (def.target === 'allAllies' || def.target === 'otherAllies')
        ? unitsOf(state, owner).filter(function (u) {
            return (def.target !== 'otherAllies' || u.id !== srcUnit.id) &&
              unitMatchesFilter(state, srcUnit, u, def.targetFilter);
          })
        : (isChooseTarget(def) || def.target === 'chosen') ? chosenUnits()
        : [srcUnit];
      targets.forEach(function (u) {
        u.canAttackBackLineExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
        if (ef.anyRange) u.canAttackAnyRange = true;
        if (ef.affinity) u.canAttackBackLineAffinity = ef.affinity;
      });
      log(state, owner, '[' + label + '] 可不計射程攻擊後衛。', srcCode);
      break;
    }
    case 'chooseMoveAlly': {
      const excludeId = ef.excludeSupported && ctx.supportedUnit ? ctx.supportedUnit.id : null;
      const cands = unitsOf(state, owner).filter(function (u) { return u.id !== excludeId; });
      if (cands.length) {
        queueChoice(state, {
          player: owner, kind: 'moveUnit', optional: true, sourceCode: srcCode,
          label: '[' + label + '] 可選1名味方移動',
          candidateUnitIds: cands.map(function (u) { return u.id; }),
        });
      }
      break;
    }
    case 'revealOpponentTopMayRetreat': {
      const opp = 1 - owner, pl = state.players[opp];
      if (!pl.deck.length && pl.retreat.length) {
        pl.deck = shuffle(pl.retreat.splice(0), state._rng);
        log(state, opp, '牌組用完：將退避區洗牌重組為牌組。');
      }
      if (pl.deck.length) {
        const uid = pl.deck[pl.deck.length - 1];
        log(state, owner, '[' + label + '] 公開對手牌組頂：' + cardName(state, uid) + '。', codeOf(state, uid));
        queueChoice(state, {
          player: owner, kind: 'retreatOpponentTop', optional: true, sourceCode: srcCode,
          label: '[' + label + '] 可將對手牌組頂「' + cardName(state, uid) + '」送退避區',
          candidateUids: [uid],
        });
      }
      break;
    }
    case 'handToBondOptional': {
      if (state.players[owner].hand.length) {
        queueChoice(state, {
          player: owner, kind: 'handToBond', optional: true, sourceCode: srcCode,
          label: '[' + label + '] 可選1張手牌放絆區',
          candidateUids: state.players[owner].hand.slice(),
        });
      }
      break;
    }
    case 'moveSelf': moveUnit(srcUnit); break;
    case 'moveMainCharacter': moveUnit(unitsOf(state, owner).find(function (u) { return u.isMC; })); break;
    case 'moveTarget': chosenUnits().forEach(moveUnit); break;
    case 'tapTarget': case 'untapTarget': {
      const targets = def.target === 'mainCharacter'
        ? [unitsOf(state, owner).find(function (u) { return u.isMC; })].filter(Boolean)
        : def.target === 'self' ? [srcUnit]
        : def.target === 'deployedUnit' ? [ctx.deployedUnit].filter(Boolean)
        : chosenUnits();
      targets.forEach(function (u) {
        u.tapped = ef.type === 'tapTarget';
        log(state, owner, '[' + label + '] ' + unitName(state, u) + (u.tapped ? ' 橫置。' : ' 重置。'), srcCode);
      });
      break;
    }
    case 'handToDeckTop': {
      const pl6 = state.players[owner], uid6 = ctx.chosenUid;
      const i6 = uid6 ? pl6.hand.indexOf(uid6) : -1;
      if (i6 >= 0) {
        pl6.hand.splice(i6, 1); pl6.deck.push(uid6);
        log(state, owner, '[' + label + '] 將「' + cardName(state, uid6) + '」放牌組頂。', srcCode);
      }
      break;
    }
    case 'untapSelf': srcUnit.tapped = false; log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) + ' 重置。', srcCode); break;
    case 'destroyTarget': chosenUnits().slice().forEach(function (u) {
      if (state.units[u.id]) destroyUnit(state, u, srcUnit, false, 1, true);
    }); break;
    case 'retreatTarget': chosenUnits().slice().forEach(function (u) {
      if (state.units[u.id]) { destroyUnit(state, u, null, true); log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 退避。', srcCode); }
    }); checkMcDefeat(state); break;
    case 'flipBondUp': {
      let n = ef.amount || 1;
      state.players[owner].bonds.forEach(function (b) { if (n > 0 && !b.faceUp) { b.faceUp = true; n--; } });
      log(state, owner, '[' + label + '] 翻開絆。', srcCode); break;
    }
    case 'flipChosenBond': {
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        const b = state.players[owner].bonds.find(function (x) { return x.uid === uid; });
        if (b) {
          b.faceUp = ef.to === 'up' ? true : ef.to === 'down' ? false : !b.faceUp;
          log(state, owner, '[' + label + '] 絆「' + cardName(state, b.uid) + '」翻為' + (b.faceUp ? '表側' : '裏側') + '。', srcCode);
        }
      });
      break;
    }
    case 'addOrb': {
      for (let i = 0; i < (ef.amount || 1); i++) { const u = takeTop(state, owner); if (u) state.players[owner].orbs.push(makeOrb(u)); }
      log(state, owner, '[' + label + '] 寶玉+' + (ef.amount || 1) + '（現' + state.players[owner].orbs.length + '）。', srcCode); break;
    }
    case 'addChosenToOrbs': {
      const pl2 = state.players[owner];
      (ctx.chosenUids && ctx.chosenUids.length ? ctx.chosenUids : (ctx.chosenUid ? [ctx.chosenUid] : []))
        .forEach(function (uid) {
          let removed = false;
          ['hand', 'retreat', 'deck'].forEach(function (zone) {
            const i = pl2[zone].indexOf(uid);
            if (i >= 0 && !removed) { pl2[zone].splice(i, 1); removed = true; if (zone === 'deck') shuffle(pl2.deck, state._rng); }
          });
          if (!removed) {
            const bi = pl2.bonds.findIndex(function (b) { return b.uid === uid; });
            if (bi >= 0) { pl2.bonds.splice(bi, 1); removed = true; }
          }
          if (removed) {
            pl2.orbs.push(makeOrb(uid));
            log(state, owner, '[' + label + '] 將「' + cardName(state, uid) + '」加入寶玉（現' + pl2.orbs.length + '）。', srcCode);
          }
        });
      break;
    }
    case 'flipOrb': {
      // ef.to: 'up'|'down'|'either'；目標由 chooseOrbCard 指定（ctx.chosenUid），
      // 未指定時排待選（候選為符合表裏的寶玉卡，UI/AI 以 candidateUids 選）。
      const pl3 = state.players[ef.whose === 'opponent' ? 1 - owner : owner];
      const applyFlip = function (uid) {
        const o = pl3.orbs.find(function (x) { return orbUid(x) === uid; });
        if (!o || typeof o !== 'object') return;
        if (ef.to === 'up') o.faceUp = true;
        else if (ef.to === 'down') o.faceUp = false;
        else o.faceUp = !o.faceUp;
        log(state, owner, '[' + label + '] 寶玉「' + cardName(state, uid) + '」翻為' + (o.faceUp ? '表側' : '裏側') + '。', srcCode);
      };
      if (ctx.chosenUid) applyFlip(ctx.chosenUid);
      else {
        const cands = pl3.orbs.filter(function (o) {
          return ef.to === 'up' ? !orbFaceUp(o) : ef.to === 'down' ? orbFaceUp(o) : true;
        }).map(orbUid);
        if (cands.length) queueChoice(state, {
          player: owner, kind: 'flipOrb', optional: !!def.optional, sourceCode: srcCode,
          label: '[' + label + '] 選1個寶玉翻面', candidateUids: cands,
          flipTo: ef.to || 'either', orbOwner: ef.whose === 'opponent' ? 1 - owner : owner,
        });
      }
      break;
    }
    case 'lookAtOrb': {
      const pl4 = state.players[ef.whose === 'opponent' ? 1 - owner : owner];
      if (ctx.chosenUid) {
        log(state, owner, '[' + label + '] 查看寶玉：' + cardName(state, ctx.chosenUid) + '。', codeOf(state, ctx.chosenUid));
      } else if (pl4.orbs.length) {
        queueChoice(state, {
          player: owner, kind: 'lookAtOrb', optional: !!def.optional, sourceCode: srcCode,
          label: '[' + label + '] 選1個寶玉查看', candidateUids: pl4.orbs.map(orbUid),
        });
      }
      break;
    }
    case 'destroyOrb': {
      const who = ef.whose === 'opponent' ? 1 - owner : owner;
      const pl5 = state.players[who];
      const doDestroy = function (uid) {
        const i = pl5.orbs.findIndex(function (o) { return orbUid(o) === uid; });
        if (i < 0) return;
        pl5.orbs.splice(i, 1); pl5.hand.push(uid);
        log(state, owner, '[' + label + '] 破壞寶玉「' + cardName(state, uid) + '」加入' +
          (who === owner ? '手牌' : '對手手牌') + '（剩' + pl5.orbs.length + '）。', srcCode);
        unitsOf(state, who).slice().forEach(function (u) { triggerEffects(state, u, 'onOrbDestroyed', {}); });
      };
      if (ctx.chosenUid) doDestroy(ctx.chosenUid);
      else if (pl5.orbs.length) {
        queueChoice(state, {
          player: owner, kind: 'destroyOrb', optional: !!def.optional, sourceCode: srcCode,
          label: '[' + label + '] 選1個寶玉破壞', candidateUids: pl5.orbs.map(orbUid),
          orbOwner: who,
        });
      }
      break;
    }
    case 'destroyAll': case 'retreatAll': case 'tapAll': case 'untapAll': case 'moveAll': {
      const side = ef.side === 'enemies' ? 1 - owner : owner;
      const pool = unitsOf(state, side).filter(function (u) {
        if (ef.other && u.id === srcUnit.id) return false;
        return unitMatchesFilter(state, srcUnit, u, def.targetFilter);
      });
      pool.slice().forEach(function (u) {
        if (!state.units[u.id]) return;
        if (ef.type === 'destroyAll') destroyUnit(state, u, srcUnit, false, 1, true);
        else if (ef.type === 'retreatAll') { destroyUnit(state, u, null, true); log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 退避。', srcCode); }
        else if (ef.type === 'tapAll') { u.tapped = true; log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 橫置。', srcCode); }
        else if (ef.type === 'untapAll') { u.tapped = false; log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 重置。', srcCode); }
        else moveUnit(u);
      });
      if (ef.type === 'retreatAll') checkMcDefeat(state);
      break;
    }
    case 'flipAllBonds': {
      state.players[owner].bonds.forEach(function (b) { b.faceUp = ef.to !== 'down'; });
      log(state, owner, '[' + label + '] 全部絆翻為' + (ef.to === 'down' ? '裏側' : '表側') + '。', srcCode);
      break;
    }
    case 'deploySupportAtCombatEnd': {
      // SUPP 忍術/幻影/抵抗：戰鬥結束時支援卡登場（而非進退避）。
      if (ctx.combat) {
        const spec = {
          player: owner, uid: ctx.supportUid || null,
          tapped: !!ef.tapped, row: ef.row || null,
          sameRowAsUnitName: ef.sameRowAsUnitName || null,
          onlyIfSupportedDestroyed: !!ef.onlyIfSupportedDestroyed,
          toHand: !!ef.toHand, toBondFaceDown: !!ef.toBondFaceDown,
          minBonds: ef.minBonds || null,
        };
        if (ef.discardHandFirst) {
          // 忍術紋章：先可選棄1張手牌，棄了才在戰鬥結束登場。
          if (state.players[owner].hand.length) {
            queueChoice(state, {
              player: owner, kind: 'ninjutsuDiscard', optional: true,
              sourceCode: srcCode,
              label: '[' + label + '] 可選1張手牌送退避區，戰鬥結束時支援卡登場',
              candidateUids: state.players[owner].hand.slice(),
              combat: ctx.combat, endDeploySupport: spec,
            });
          }
        } else {
          ctx.combat.endDeploySupport = spec;
          log(state, owner, '[' + label + '] 戰鬥結束時支援卡' +
            (ef.toHand ? '加入手牌' : ef.toBondFaceDown ? '放絆區' : '登場') + '。', srcCode);
        }
      }
      break;
    }
    case 'supportValue': {
      // 支援力動態值（SUPP）：以計算值取代支援卡支援力。
      if (ctx.combat && ctx.supportSide) {
        const pl7 = state.players[owner];
        let n = 0;
        switch (ef.per) {
          case 'enemies': n = unitsOf(state, 1 - owner).length; break;
          case 'allies': n = unitsOf(state, owner).length; break;
          case 'faceUpBonds': n = pl7.bonds.filter(function (b) { return b.faceUp; }).length; break;
          case 'faceDownBonds': n = pl7.bonds.filter(function (b) { return !b.faceUp; }).length; break;
          case 'orbs': n = pl7.orbs.length; break;
          case 'mcStack': {
            const mc = unitsOf(state, owner).find(function (u) { return u.isMC; });
            n = mc ? mc.stack.length : 0; break;
          }
          case 'supportedDeployCost':
            n = ctx.supportedUnit ? (unitDeployCost(state, ctx.supportedUnit) || 0) : 0; break;
          case 'targetDeployCost':
            n = ctx.targetUnit ? (unitDeployCost(state, ctx.targetUnit) || 0) : 0; break;
          case 'bondAffinity':
            n = pl7.bonds.filter(function (b) {
              return b.faceUp && cardAffinitiesOf(state, cardOf(state, b.uid)).includes(ef.affinity);
            }).length; break;
          default: n = 0;
        }
        const val = n * (ef.multiplier || 10) + (ef.bonus || 0);
        if (ctx.supportSide === 'attack') ctx.combat.atkSupportBonus = val;
        else ctx.combat.defSupportBonus = val;
        log(state, owner, '[' + label + '] 支援力變為 ' + val + '。', srcCode);
      }
      break;
    }
    case 'cannotCritical': {
      if (ctx.combat) { ctx.combat.noCritical = true; log(state, owner, '[' + label + '] 本次戰鬥不可必殺攻擊。', srcCode); }
      else {
        srcUnit.cannotCriticalExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
        log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) + ' 不可必殺攻擊。', srcCode);
      }
      break;
    }
    case 'cannotEvadeSelf': {
      if (ctx.combat) { ctx.combat.noEvade = true; log(state, owner, '[' + label + '] 本次戰鬥不可迴避。', srcCode); }
      else {
        srcUnit.cannotEvadeSelfExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
        log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) + ' 不可迴避。', srcCode);
      }
      break;
    }
    case 'retreatSelf': destroyUnit(state, srcUnit, null, true); log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) + ' 退避。', srcCode); checkMcDefeat(state); break;
    case 'destroySelf': destroyUnit(state, srcUnit, null, false); log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) + ' 被破壞。', srcCode); break;
    case 'range': {
      const targets = (isChooseTarget(def) || def.target === 'chosen') ? chosenUnits()
        : def.target === 'allAllies' ? unitsOf(state, owner).filter(function (u) {
            return unitMatchesFilter(state, srcUnit, u, def.targetFilter); })
        : def.target === 'otherAllies' ? unitsOf(state, owner).filter(function (u) {
            return u.id !== srcUnit.id && unitMatchesFilter(state, srcUnit, u, def.targetFilter); })
        : [srcUnit];
      targets.forEach(function (u) {
        u.tempRange = ef.range; u.tempRangeExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
        log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 取得射程 ' + ef.range + '。', srcCode);
      });
      break;
    }
    case 'acquireAffinity': {
      const targets = (isChooseTarget(def) || def.target === 'chosen') ? chosenUnits()
        : def.target === 'allAllies' ? unitsOf(state, owner).filter(function (u) {
            return unitMatchesFilter(state, srcUnit, u, def.targetFilter); })
        : def.target === 'otherAllies' ? unitsOf(state, owner).filter(function (u) {
            return u.id !== srcUnit.id && unitMatchesFilter(state, srcUnit, u, def.targetFilter); })
        : [srcUnit];
      targets.forEach(function (u) {
        u.tempAffinities = u.tempAffinities || [];
        u.tempAffinities.push({ affinity: ef.affinity, expiresAfterPlayer: expiresAfter(ef.duration || 'turn') });
        log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 取得屬性 ' + ef.affinity + '。', srcCode);
      });
      break;
    }
    case 'noCritical':
      if (ctx.combat) { ctx.combat.noCritical = true; log(state, owner, '[' + label + '] 本次戰鬥對手不可必殺攻擊。', srcCode); }
      break;
    case 'noEvade': case 'noEvadeNonMC':
      if (ctx.combat) {
        if (ef.type === 'noEvade') ctx.combat.noEvade = true; else ctx.combat.noEvadeNonMC = true;
        log(state, owner, '[' + label + '] 本次戰鬥' + (ef.type === 'noEvade' ? '不可迴避' : '非主人公不可迴避') + '。', srcCode);
      } else {
        const targets = (def.target === 'allAllies' || def.target === 'otherAllies')
          ? unitsOf(state, owner).filter(function (u) {
              return (def.target !== 'otherAllies' || u.id !== srcUnit.id) &&
                unitMatchesFilter(state, srcUnit, u, def.targetFilter);
            })
          : def.target === 'namedAlly'
            ? unitsOf(state, owner).filter(function (u) {
                return unitNamesOf(state, u).includes((def.targetFilter || {}).unitName); })
            : def.target === 'chosen' || isChooseTarget(def) ? chosenUnits()
            : [srcUnit];
        targets.forEach(function (u) {
          u.cannotEvadeExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
          u.cannotEvadeNonMCOnly = ef.type === 'noEvadeNonMC';
          u.cannotEvadeTargetCostMax = ef.targetDeployCostMax != null
            ? ef.targetDeployCostMax : null;
          u.cannotEvadeAffinity = ef.targetAffinity || null;
        });
        log(state, owner, '[' + label + '] 攻擊不可迴避。', srcCode);
      }
      break;
    case 'orbBreak': {
      if (ctx.combat && (!def.target || def.target === 'self')) {
        ctx.combat.orbBreak = Math.max(ctx.combat.orbBreak || 1, ef.amount || 2);
        log(state, owner, '[' + label + '] 本次攻擊破壞寶玉數變為 ' + ctx.combat.orbBreak + '。', srcCode);
        break;
      }
      const targets = def.target === 'namedAlly'
        ? unitsOf(state, owner).filter(function (u) {
            return def.targetFilter &&
              unitNamesOf(state, u).includes(def.targetFilter.unitName); })
        : (isChooseTarget(def) || def.target === 'chosen') ? chosenUnits()
        : [srcUnit];
      targets.forEach(function (u) {
        u.orbBreakAmount = ef.amount || 2;
        u.orbBreakExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
        log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 的攻擊破壞寶玉數變為 ' + u.orbBreakAmount + '。', srcCode);
      });
      break;
    }
    case 'moveSelfAndChosen': {
      moveUnit(srcUnit);
      chosenUnits().forEach(moveUnit);
      break;
    }
    case 'supportFailTarget': {
      chosenUnits().forEach(function (u) {
        u.supportFailExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
        log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 的支援失敗。', srcCode);
      });
      break;
    }
    case 'opponentRandomDiscard': {
      const opp2 = state.players[1 - owner];
      const shuffled = shuffle(opp2.hand.slice(), state._rng);
      shuffled.slice(0, ef.amount || 1).forEach(function (uid) {
        opp2.hand.splice(opp2.hand.indexOf(uid), 1);
        opp2.retreat.push(uid);
        log(state, owner, '[' + label + '] 對手隨機棄「' + cardName(state, uid) + '」。', srcCode);
      });
      break;
    }
    case 'shuffleRetreatIntoDeck': {
      const who2 = ef.whose === 'opponent' ? 1 - owner : owner;
      const pl9 = state.players[who2];
      pl9.deck = shuffle(pl9.deck.concat(pl9.retreat.splice(0)), state._rng);
      log(state, owner, '[' + label + '] ' + (who2 === owner ? '自己' : '對手') +
        '退避區洗回牌組。', srcCode);
      break;
    }
    case 'revealTopConditional': {
      const opp3 = state.players[1 - owner];
      if (!opp3.deck.length && opp3.retreat.length)
        opp3.deck = shuffle(opp3.retreat.splice(0), state._rng);
      if (!opp3.deck.length) break;
      const uid9 = opp3.deck[opp3.deck.length - 1];
      const card9 = cardOf(state, uid9);
      log(state, owner, '[' + label + '] 公開對手牌組頂：' + cardName(state, uid9) + '。', codeOf(state, uid9));
      const dc9 = deployCostOf(state, 1 - owner, card9);
      const condMet = ef.affinity
        ? cardAffinitiesOf(state, card9).includes(ef.affinity)
        : (dc9 != null && ef.minCost != null && dc9 >= ef.minCost);
      if (condMet) {
        const subDef = {
          name_zh: def.name_zh, name_en: def.name_en,
          cost: ef.costFlipBond ? { flipBond: ef.costFlipBond }
            : ef.costTapSelf ? { tap: true } : null,
          target: ef.thenTarget || null,
          targetFilter: ef.thenTargetFilter || null,
          effect: ef.thenEffect,
        };
        if (subDef.target && subDef.target.indexOf('choose') === 0) {
          const cands = isCardTarget(subDef)
            ? legalTargetCards(state, srcUnit, subDef)
            : legalTargetUnits(state, srcUnit, subDef);
          if (!cands.length) break;
          queueChoice(state, {
            player: owner,
            kind: isCardTarget(subDef) ? 'effectTargetCard' : 'effectTargetUnit',
            optional: true, sourceCode: srcCode,
            label: '[' + label + '] 可支付費用發動後續效果，選目標',
            candidateUids: isCardTarget(subDef) ? cands : undefined,
            candidateUnitIds: isCardTarget(subDef) ? undefined
              : cands.map(function (u) { return u.id; }),
            def: subDef, srcUnit, ctx: {},
          });
        } else {
          queueChoice(state, {
            player: owner, kind: 'optionalEffect', optional: true,
            sourceCode: srcCode,
            label: '[' + label + '] 是否支付費用發動後續效果',
            def: subDef, srcUnit, ctx: {},
          });
        }
      }
      break;
    }
    case 'addTopToOrbs': {
      const pl10 = state.players[owner];
      for (let i = 0; i < (ef.amount || 1); i++) {
        if (!pl10.deck.length && pl10.retreat.length)
          pl10.deck = shuffle(pl10.retreat.splice(0), state._rng);
        if (!pl10.deck.length) break;
        pl10.orbs.push(makeOrb(pl10.deck.pop()));
      }
      log(state, owner, '[' + label + '] 牌組頂加入寶玉（現有 ' +
        pl10.orbs.length + ' 個）。', srcCode);
      break;
    }
    case 'ownDiscard': {
      const pl11 = state.players[owner];
      if (pl11.hand.length) queueChoice(state, {
        player: owner, kind: 'discardHandMulti', optional: false,
        sourceCode: srcCode, label: '[' + label + '] 選手牌送退避區',
        candidateUids: pl11.hand.slice(),
        remaining: Math.min(ef.amount || 1, pl11.hand.length),
        def, srcUnit, ctx: {},
      });
      break;
    }
    case 'discardDownTo': {
      const pl12 = state.players[owner];
      const excess = pl12.hand.length - (ef.amount || 0);
      if (excess > 0) queueChoice(state, {
        player: owner, kind: 'discardHandMulti', optional: false,
        sourceCode: srcCode,
        label: '[' + label + '] 手牌棄至 ' + ef.amount + ' 張',
        candidateUids: pl12.hand.slice(), remaining: excess,
        def, srcUnit, ctx: {},
      });
      break;
    }
    case 'revealTopChoose': {
      const pl13 = state.players[owner];
      const n = ef.amount || 4;
      const revealed = [];
      for (let i = 0; i < n; i++) {
        if (!pl13.deck.length && pl13.retreat.length)
          pl13.deck = shuffle(pl13.retreat.splice(0), state._rng);
        if (!pl13.deck.length) break;
        revealed.push(pl13.deck.pop());
      }
      revealed.forEach(function (uid) {
        log(state, owner, '[' + label + '] 公開：' + cardName(state, uid) + '。',
          codeOf(state, uid));
      });
      const cands = revealed.filter(function (uid) {
        return cardMatchesFilter(state, srcUnit, uid, def.targetFilter);
      });
      if (cands.length) {
        queueChoice(state, {
          player: owner, kind: 'revealTopPick', optional: true,
          sourceCode: srcCode,
          label: '[' + label + '] 選1張加入手牌（其餘送退避區）',
          candidateUids: cands, revealed, def, srcUnit, ctx: {},
        });
      } else {
        revealed.forEach(function (uid) { pl13.retreat.push(uid); });
      }
      break;
    }
    case 'recoverToDeckTop': {
      const uids = ctx.chosenUids && ctx.chosenUids.length ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        const plx = state.players[owner];
        const i = plx.retreat.indexOf(uid);
        if (i >= 0) { plx.retreat.splice(i, 1); plx.deck.push(uid); }
        log(state, owner, '[' + label + '] 「' + cardName(state, uid) +
          '」放牌組頂。', codeOf(state, uid));
      });
      break;
    }
    case 'recoverChoiceHandOrTop': {
      const uid = ctx.chosenUid;
      if (uid) queueChoice(state, {
        player: owner, kind: 'recoverDestination', optional: true,
        sourceCode: srcCode,
        label: '[' + label + '] 「' + cardName(state, uid) +
          '」加入手牌（選卡）或放牌組頂（不選）',
        candidateUids: [uid], def, srcUnit, ctx: {},
      });
      break;
    }
    case 'bondToDeckTop': {
      const uid = ctx.chosenUid;
      const plx = state.players[owner];
      const i = plx.bonds.findIndex(function (b) { return b.uid === uid; });
      if (i >= 0) {
        plx.bonds.splice(i, 1);
        plx.deck.push(uid);
        log(state, owner, '[' + label + '] 絆「' + cardName(state, uid) +
          '」放牌組頂。', codeOf(state, uid));
      }
      break;
    }
    case 'tempDefensePower': {
      srcUnit.tempDefensePower = ef.amount || 0;
      srcUnit.tempDefensePowerExpiresAfterPlayer =
        expiresAfter(ef.duration || 'opponentNextTurn');
      srcUnit.tempDefenseNonMCOnly = !!ef.nonMCOnly;
      log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) +
        ' 被攻擊時攻擊+' + srcUnit.tempDefensePower + '。', srcCode);
      break;
    }
    case 'destroySelfAfterAttack': {
      srcUnit.destroyAfterAttack = true;
      log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) +
        ' 攻擊結束後破壞自身。', srcCode);
      break;
    }
    case 'destroyAreaChoice': {
      queueChoice(state, {
        player: owner, kind: 'chooseAreaDestroy', optional: false,
        sourceCode: srcCode,
        label: '[' + label + '] 選前衛（front）或後衛（back）全破壞',
        candidateUids: ['front', 'back'], def, srcUnit, ctx: {},
      });
      break;
    }
    case 'immuneDestroyCombat': {
      if (ctx.combat) {
        ctx.combat.defImmune = true;
        log(state, owner, '[' + label + '] 本次攻擊不可破壞防禦單位。', srcCode);
      }
      break;
    }
    case 'increaseSkill': {
      const innerDef = {
        name_zh: def.name_zh, name_en: def.name_en,
        target: ef.innerTarget || null,
        targetFilter: ef.innerTargetFilter || null,
        targetCount: ef.innerTargetCount || null,
        effect: ef.innerEffect,
      };
      if (isChooseTarget(innerDef)) {
        const cands = isCardTarget(innerDef)
          ? legalTargetCards(state, srcUnit, innerDef)
          : legalTargetUnits(state, srcUnit, innerDef);
        if (cands.length) queueChoice(state, {
          player: owner,
          kind: isCardTarget(innerDef) ? 'effectTargetCard' : 'effectTargetUnit',
          optional: true, sourceCode: srcCode,
          label: '[' + label + '] 選目標',
          candidateUids: isCardTarget(innerDef) ? cands : undefined,
          candidateUnitIds: isCardTarget(innerDef) ? undefined
            : cands.map(function (u) { return u.id; }),
          def: innerDef, srcUnit, ctx,
        });
      } else {
        applyEffect(state, srcUnit, innerDef, ctx);
      }
      // 可翻絆重複發動
      const plx = state.players[owner];
      if (plx.bonds.some(function (b) { return b.faceUp; })) {
        queueChoice(state, {
          player: owner, kind: 'optionalEffect', optional: true,
          sourceCode: srcCode,
          label: '[' + label + '] 翻1絆再次發動',
          def: { name_zh: def.name_zh, name_en: def.name_en,
                 cost: { flipBond: 1 }, effect: ef },
          srcUnit, ctx,
        });
      }
      break;
    }
    case 'stackChosenUnderSelf': case 'stackChosenOnTopSelf': {
      const uid = ctx.chosenUid;
      const plx = state.players[owner];
      [plx.hand, plx.retreat].forEach(function (zone) {
        const i = zone.indexOf(uid);
        if (i >= 0) zone.splice(i, 1);
      });
      if (ef.type === 'stackChosenUnderSelf') {
        srcUnit.stack.unshift(uid);
        srcUnit.classChanged = true;
      } else {
        srcUnit.stack.push(uid);
      }
      log(state, owner, '[' + label + '] 「' + cardName(state, uid) +
        '」疊放於' + unitName(state, srcUnit) + '。', codeOf(state, uid));
      break;
    }
    case 'allyToDeckTop': {
      chosenUnits().forEach(function (u) {
        const plx = state.players[u.owner];
        u.stack.forEach(function (uid) { plx.deck.push(uid); });
        log(state, owner, '[' + label + '] ' + unitName(state, u) +
          ' 放牌組頂。', srcCode);
        delete state.units[u.id];
      });
      checkForcedMarch(state, owner);
      break;
    }
    case 'opponentDraw': {
      drawCards(state, 1 - owner, ef.amount || 1);
      break;
    }
    case 'sequential': {
      const subDef2 = {
        name_zh: def.name_zh, name_en: def.name_en,
        target: ef.target, targetFilter: ef.targetFilter,
        targetCount: ef.targetCount, effect: ef.effect,
      };
      if (isCardTarget(subDef2)) {
        const cands = legalTargetCards(state, srcUnit, subDef2);
        if (!cands.length && ef.thenSteps) {
          applyEffect(state, srcUnit,
            Object.assign({}, def, { effect: { type: 'composite', steps: ef.thenSteps } }), ctx);
        }
        if (cands.length) queueChoice(state, {
          player: owner, kind: 'effectTargetCard',
          optional: !!ef.optional || !!(ef.targetCount && ef.targetCount.upTo),
          sourceCode: srcCode, label: '[' + label + '] 選1張卡',
          candidateUids: cands, def: subDef2, srcUnit, ctx: {},
          thenSteps: ef.thenSteps || null,
        });
      } else {
        const cands = legalTargetUnits(state, srcUnit, subDef2);
        if (!cands.length && ef.thenSteps) {
          applyEffect(state, srcUnit,
            Object.assign({}, def, { effect: { type: 'composite', steps: ef.thenSteps } }), ctx);
        }
        if (cands.length) queueChoice(state, {
          player: owner, kind: 'effectTargetUnit',
          optional: !!ef.optional || !!(ef.targetCount && ef.targetCount.upTo),
          sourceCode: srcCode, label: '[' + label + '] 選1名單位',
          candidateUnitIds: cands.map(function (u) { return u.id; }),
          def: subDef2, srcUnit, ctx: {}, thenSteps: ef.thenSteps || null,
        });
      }
      break;
    }
    case 'recoverToHand': case 'bondToHand': case 'deckToHand': {
      const pl = state.players[owner];
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        if (ef.type === 'recoverToHand') {
          const i = pl.retreat.indexOf(uid); if (i < 0) return; pl.retreat.splice(i, 1);
        } else if (ef.type === 'bondToHand') {
          const i = pl.bonds.findIndex(function (b) { return b.uid === uid; }); if (i < 0) return; pl.bonds.splice(i, 1);
        } else {
          const i = pl.deck.indexOf(uid); if (i < 0) return; pl.deck.splice(i, 1);
          shuffle(pl.deck, state._rng);
        }
        pl.hand.push(uid);
        log(state, owner, '[' + label + '] 將「' + cardName(state, uid) + '」加入手牌。', srcCode);
      });
      break;
    }
    case 'handToBond': {
      const pl = state.players[owner];
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        const i = pl.hand.indexOf(uid); if (i < 0) return;
        pl.hand.splice(i, 1); pl.bonds.push({ uid, faceUp: true });
        log(state, owner, '[' + label + '] 將「' + cardName(state, uid) + '」放絆區（絆共' + pl.bonds.length + '）。', srcCode);
      });
      break;
    }
    case 'discardChosen': {
      const pl = state.players[owner];
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        const i = pl.hand.indexOf(uid); if (i < 0) return;
        pl.hand.splice(i, 1); pl.retreat.push(uid);
        log(state, owner, '[' + label + '] 棄「' + cardName(state, uid) + '」。', srcCode);
      });
      break;
    }
    case 'deployChosen': {
      const pl = state.players[owner];
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        let removed = false;
        ['retreat', 'hand', 'deck', 'infinite'].forEach(function (zone) {
          const i = pl[zone].indexOf(uid);
          if (i >= 0 && !removed) {
            pl[zone].splice(i, 1); removed = true;
            if (zone === 'deck') shuffle(pl.deck, state._rng);
          }
        });
        if (!removed) {
          const bi = pl.bonds.findIndex(function (b) { return b.uid === uid; });
          if (bi >= 0) { pl.bonds.splice(bi, 1); removed = true; }
        }
        if (!removed) {
          const oi = pl.orbs.findIndex(function (o) { return orbUid(o) === uid; });
          if (oi >= 0) { pl.orbs.splice(oi, 1); removed = true; }
        }
        if (!removed) return;
        // 登場列（phase4-A）：本文指定列（ef.row）或 action 已指定（ctx.chosenRow）
        // 時直接登場；否則先登場至前衛並排「可移動至後衛」待選（不發動＝前衛），
        // 玩家必須明確選擇，不再預設前衛。待選排在登場觸發之前結算列選擇。
        let row = ef.row || ctx.chosenRow || null;
        if (ef.sameRowAsUnitName) {
          const anchor = unitsOf(state, owner).find(function (u) {
            return unitNamesOf(state, u).includes(ef.sameRowAsUnitName);
          });
          if (anchor) row = anchor.row;
        }
        const unit = newUnit(state, owner, uid, row === 'rearguard' ? 'rearguard' : 'vanguard', false);
        if (ef.tapped) unit.tapped = true;
        log(state, owner, '[' + label + '] 登場：' + cardName(state, uid) +
          (row ? ' 至' + (unit.row === 'vanguard' ? '前衛' : '後衛') : '（請選擇前衛/後衛）') + '。', srcCode);
        if (!row) {
          queueChoice(state, {
            player: owner, kind: 'moveUnit', optional: true, sourceCode: srcCode,
            label: '[' + label + '] 登場列選擇：「' + cardName(state, uid) +
              '」可移動至後衛（不發動＝留在前衛）',
            candidateUnitIds: [unit.id],
          });
        }
        triggerEffects(state, unit, 'onDeploy', {});
        triggerAllyDeploy(state, unit);
        checkSameName(state, owner);
      });
      break;
    }
    case 'bondSelfDeploy': {
      const uid = ctx.sourceUid;
      const bi = state.players[owner].bonds.findIndex(function (b) { return b.uid === uid; });
      if (bi >= 0) {
        state.players[owner].bonds.splice(bi, 1);
        const unit = newUnit(state, owner, uid, ef.row || 'vanguard', false);
        if (ef.tapped) unit.tapped = true;
        log(state, owner, '[' + label + '] 絆區卡登場：' + cardName(state, uid), srcCode);
        if (!ef.row) queueChoice(state, {
          player: owner, kind: 'moveUnit', optional: true, sourceCode: srcCode,
          deployRowChoice: true,
          label: '[' + label + '] 登場列選擇：可移動至後衛（不發動＝留在前衛）',
          candidateUnitIds: [unit.id],
        });
        triggerEffects(state, unit, 'onDeploy', {});
        triggerAllyDeploy(state, unit);
        checkSameName(state, owner);
      }
      break;
    }
    case 'bondSelfToHand': {
      const uid = ctx.sourceUid;
      const bi = state.players[owner].bonds.findIndex(function (b) { return b.uid === uid; });
      if (bi >= 0) {
        state.players[owner].bonds.splice(bi, 1);
        state.players[owner].hand.push(uid);
        log(state, owner, '[' + label + '] 絆區卡回手牌：' + cardName(state, uid), srcCode);
      }
      break;
    }
    case 'bondSelfRetreat': {
      const uid = ctx.sourceUid;
      const bi = state.players[owner].bonds.findIndex(function (b) { return b.uid === uid; });
      if (bi >= 0) {
        state.players[owner].bonds.splice(bi, 1);
        state.players[owner].retreat.push(uid);
        log(state, owner, '[' + label + '] 絆區卡送退避區：' + cardName(state, uid), srcCode);
      }
      break;
    }
    case 'deployFromHandSelf': {
      const uid = ctx.sourceUid;
      const hi = state.players[owner].hand.indexOf(uid);
      if (hi >= 0) {
        state.players[owner].hand.splice(hi, 1);
        const unit = newUnit(state, owner, uid, ef.row || 'vanguard', false);
        if (ef.tapped) unit.tapped = true;
        log(state, owner, '[' + label + '] 手牌卡登場：' + cardName(state, uid), srcCode);
        if (!ef.row) queueChoice(state, {
          player: owner, kind: 'moveUnit', optional: true, sourceCode: srcCode,
          deployRowChoice: true,
          label: '[' + label + '] 登場列選擇：可移動至後衛（不發動＝留在前衛）',
          candidateUnitIds: [unit.id],
        });
        triggerEffects(state, unit, 'onDeploy', {});
        triggerAllyDeploy(state, unit);
        checkSameName(state, owner);
      }
      break;
    }
    case 'deployFromRetreatSelf': {
      const uid = ctx.sourceUid;
      const ri = state.players[owner].retreat.indexOf(uid);
      if (ri >= 0) {
        state.players[owner].retreat.splice(ri, 1);
        const unit = newUnit(state, owner, uid, ef.row || 'vanguard', false);
        if (ef.tapped) unit.tapped = true;
        log(state, owner, '[' + label + '] 退避區卡登場：' + cardName(state, uid), srcCode);
        if (!ef.row) queueChoice(state, {
          player: owner, kind: 'moveUnit', optional: true, sourceCode: srcCode,
          deployRowChoice: true,
          label: '[' + label + '] 登場列選擇：可移動至後衛（不發動＝留在前衛）',
          candidateUnitIds: [unit.id],
        });
        triggerEffects(state, unit, 'onDeploy', {});
        triggerAllyDeploy(state, unit);
        checkSameName(state, owner);
      }
      break;
    }
    case 'stackSelfOnNamedAlly': {
      const uid = ctx.sourceUid;
      const ally = unitsOf(state, owner).find(function (u) {
        return unitNamesOf(state, u).includes(ef.unitName); });
      const ri = state.players[owner].retreat.indexOf(uid);
      const hi = state.players[owner].hand.indexOf(uid);
      if (ally && (ri >= 0 || hi >= 0)) {
        if (ri >= 0) state.players[owner].retreat.splice(ri, 1);
        else state.players[owner].hand.splice(hi, 1);
        ally.stack.push(uid);
        ally.tempPower = 0; ally.tempEffects = []; ally.tempRange = null;
        ally.tempAffinities = []; ally.usedEffects = {};
        log(state, owner, '[' + label + '] 疊放轉職：' + cardName(state, uid), srcCode);
        drawCards(state, owner, 1);
        triggerEffects(state, ally, 'onDeploy', { deployedClassChange: true });
        triggerAllyDeploy(state, ally, true);
      }
      break;
    }
    case 'moveOpponentMC': {
      const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
      if (mc) moveUnit(mc);
      break;
    }
    case 'immuneDestroyEffect': {
      const targets = def.target === 'namedAlly'
        ? unitsOf(state, owner).filter(function (u) {
            return unitNamesOf(state, u).includes((def.targetFilter || {}).unitName); })
        : def.target === 'chosen' || isChooseTarget(def) ? chosenUnits()
        : [srcUnit];
      targets.forEach(function (u) {
        if (state.units[u.id])
          u.tempImmuneDestroySkillExpires = expiresAfter(ef.duration || 'turn');
      });
      log(state, owner, '[' + label + '] 不可被技能破壞。', srcCode);
      break;
    }
    case 'powerDouble': {
      srcUnit.powerDoubleExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
      log(state, owner, '[' + label + '] 攻擊力加倍。', srcCode);
      break;
    }
    case 'destroyAllEnemies': {
      let destroyed = 0;
      unitsOf(state, 1 - owner).slice().forEach(function (u) {
        if (ef.filter && !unitMatchesFilter(state, srcUnit, u, ef.filter)) return;
        const r = destroyUnit(state, u, srcUnit, false, 1, true);
        if (r === 'destroyed' || r === 'orb') destroyed++;
      });
      ctx.destroyedCount = destroyed;
      log(state, owner, '[' + label + '] 破壞敵方' + destroyed + '名。', srcCode);
      checkMcDefeat(state);
      break;
    }
    case 'powerPerDestroyed': {
      const amt = (ef.amount || 10) * (ctx.destroyedCount || 0);
      if (amt) {
        srcUnit.tempPower = (srcUnit.tempPower || 0) + amt;
        srcUnit.tempPowerExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
      }
      log(state, owner, '[' + label + '] 攻擊力+' + amt + '。', srcCode);
      break;
    }
    case 'moveAllToRow': {
      [owner, 1 - owner].forEach(function (pl2) {
        unitsOf(state, pl2).slice().forEach(function (u) {
          if (u.row !== ef.row) moveUnit(u);
        });
      });
      break;
    }
    case 'groupProtection': {
      unitsOf(state, owner).forEach(function (u) {
        if (ef.filter && !unitMatchesFilter(state, srcUnit, u, ef.filter)) return;
        u.tempImmuneDestroySkillExpires = expiresAfter(ef.duration || 'opponentTurnEnd');
        u.cannotBeMovedExpiresAfterPlayer = expiresAfter(ef.duration || 'opponentTurnEnd');
      });
      log(state, owner, '[' + label + '] 味方不可被技能破壞/移動。', srcCode);
      break;
    }
    case 'retreatToBond': {
      (ctx.chosenUids && ctx.chosenUids.length ? ctx.chosenUids : (ctx.chosenUid ? [ctx.chosenUid] : [])).forEach(function (uid) {
        const i = state.players[owner].retreat.indexOf(uid);
        if (i >= 0) {
          state.players[owner].retreat.splice(i, 1);
          state.players[owner].bonds.push({ uid, faceUp: true });
          log(state, owner, '[' + label + '] 退避區卡放絆區：' + cardName(state, uid), srcCode);
          scanZoneTriggers(state, owner, 'bond', 'bondPlacedSelf', { onlyUid: uid });
        }
      });
      break;
    }
    case 'revealOpponentTopCostTapDraw': {
      const opp = 1 - owner;
      const top = state.players[opp].deck[0];
      if (top) {
        const card = cardOf(state, top);
        log(state, owner, '[' + label + '] 公開對手牌組頂「' + cardName(state, top) + '」。', srcCode);
        if ((card.deployCost || 0) >= (ef.minCost || 0) && !srcUnit.tapped) {
          queueChoice(state, {
            player: owner, kind: 'optionalEffect', optional: true,
            sourceCode: srcCode,
            label: '[' + label + '] 可橫置此單位抽' + (ef.draw || 1) + '張',
            def: { name_en: def.name_en, name_zh: def.name_zh,
              effect: { type: 'composite', steps: [
                { type: 'tapSelf' }, { type: 'draw', amount: ef.draw || 1 }] } },
            srcUnit, ctx,
          });
        }
      }
      break;
    }
    case 'deployCostSetTemp': {
      chosenUnits().forEach(function (u) {
        u.deployCostTemp = ef.amount;
        u.deployCostTempExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
      });
      log(state, owner, '[' + label + '] 出撃費用變為' + ef.amount + '。', srcCode);
      break;
    }
    case 'millTopPowerPerName': {
      let gained = 0;
      for (let i = 0; i < (ef.amount || 1); i++) {
        const uid = takeTop(state, owner);
        if (!uid) break;
        state.players[owner].retreat.push(uid);
        log(state, owner, '[' + label + '] 牌組頂「' + cardName(state, uid) + '」送退避區。', srcCode);
        if (cardUnitNames(state, cardOf(state, uid)).includes(ef.unitName))
          gained += ef.power || 10;
      }
      if (gained) {
        srcUnit.tempPower = (srcUnit.tempPower || 0) + gained;
        srcUnit.tempPowerExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
      }
      break;
    }
    case 'lookTopChooseRetreatRestTop': {
      const pl = state.players[owner];
      const revealed = pl.deck.splice(0, Math.min(ef.amount || 2, pl.deck.length));
      if (revealed.length) queueChoice(state, {
        player: owner, kind: 'lookTopRetreatRest', optional: true,
        sourceCode: srcCode,
        label: '[' + label + '] 可選1張牌組頂卡送退避區，其餘放回牌組頂',
        candidateUids: revealed.slice(), revealed,
      });
      break;
    }
    case 'addTopToBond': {
      for (let i = 0; i < (ef.amount || 1); i++) {
        const u = takeTop(state, owner);
        if (u) {
          state.players[owner].bonds.push({ uid: u, faceUp: ef.faceDown ? false : true });
          log(state, owner, '[' + label + '] 牌組頂「' + cardName(state, u) + '」放絆區。', srcCode);
        }
      }
      break;
    }
    case 'opponentRevealHand': {
      const opp = 1 - owner;
      if (state.players[opp].hand.length) queueChoice(state, {
        player: opp, kind: 'revealOpponentHand', optional: false,
        sourceCode: srcCode,
        label: '[' + label + '] 對手選1張手牌公開',
        candidateUids: state.players[opp].hand.slice(),
      });
      break;
    }
    case 'deployCostEqualsOrbs': break; // spec：deployCostOf 參照
    case 'treatedAsSymbol': case 'treatedAsAffinity': case 'treatedAsUnitName':
      break; // 常駐視為：由 unitSymbols/affinitiesOf/unitNamesOf 參照
    default: log(state, owner, '[' + label + '] 效果類型 ' + ef.type + ' 未自動執行，請手動處理。', srcCode);
  }
}

function onceKeyOf(state) { return state.turn + ':' + state.active; }
function triggerEffects(state, unit, trigger, ctx) {
  ctx = ctx || {};
  effectsFor(state, codeOf(state, topUid(unit))).forEach(function (def) {
    if (def.trigger !== trigger) return;
    if (/^Anti-/.test(def.name_en || '') && unitsOf(state, 1 - unit.owner)
        .some(function (src) {
          return effectsFor(state, codeOf(state, topUid(src))).some(function (ad) {
            return ad.trigger === 'aura' && ad.effect &&
              ad.effect.type === 'loseAntiAffinity' &&
              conditionOk(state, src, ad.condition, null);
          });
        })) return;
    if (!conditionOk(state, unit, def.condition, ctx)) return;
    if (def.oncePerTurn) {
      unit.usedEffects = unit.usedEffects || {};
      if (unit.usedEffects[def.id] === onceKeyOf(state)) return;
      unit.usedEffects[def.id] = onceKeyOf(state);
    }
    // 觸發型選目標：排入待選佇列（may = optional；無合法目標則不發動）
    if (isChooseTarget(def) && !ctx.chosenUnit && !ctx.chosenUid) {
      if (isCardTarget(def)) {
        const cands = legalTargetCards(state, unit, def);
        if (!cands.length) return;
        queueChoice(state, {
          player: unit.owner, kind: 'effectTargetCard',
          optional: !!def.optional || !!(def.targetCount && def.targetCount.upTo),
          sourceCode: codeOf(state, topUid(unit)),
          label: '[' + (def.name_zh || def.name_en || '效果') + '] 選1張卡',
          candidateUids: cands, def, srcUnit: unit, ctx,
        });
      } else {
        const cands = legalTargetUnits(state, unit, def);
        if (!cands.length) return;
        queueChoice(state, {
          player: unit.owner, kind: 'effectTargetUnit',
          optional: !!def.optional || !!(def.targetCount && def.targetCount.upTo),
          sourceCode: codeOf(state, topUid(unit)),
          label: '[' + (def.name_zh || def.name_en || '效果') + '] 選1名單位',
          candidateUnitIds: cands.map(function (u) { return u.id; }), def, srcUnit: unit, ctx,
        });
      }
      return;
    }
    // 可選支付費用 / 可選發動的觸發效果：先問玩家（pendingChoice），確認才付費用結算
    if (def.optional || def.cost) {
      if (def.cost && !canPayCost(state, unit, def.cost)) return;
      queueChoice(state, {
        player: unit.owner, kind: 'optionalEffect', optional: true,
        sourceCode: codeOf(state, topUid(unit)),
        label: '[' + (def.name_zh || def.name_en || '效果') + '] 是否發動' +
          (def.cost ? '（支付費用）' : ''),
        def, srcUnit: unit, ctx,
      });
      return;
    }
    applyEffect(state, unit, def, ctx);
  });
}

/* 同名處理（9.2）：同角色單位2名以上時選1名保留、其餘進退避區；主人公必須保留。
   正常出撃已擋重複，此處理供效果登場造成重複時使用。 */
function triggerAllyDeploy(state, deployedUnit, isClassChange) {
  unitsOf(state, deployedUnit.owner).slice().forEach(function (u) {
    if (u.id === deployedUnit.id) return;
    triggerEffects(state, u, 'onAllyDeploy',
      { deployedUnit, deployedClassChange: !!isClassChange });
  });
  // 敵方登場觸發（onEnemyDeploy）
  unitsOf(state, 1 - deployedUnit.owner).slice().forEach(function (u) {
    triggerEffects(state, u, 'onEnemyDeploy', { deployedUnit });
  });
  scanZoneTriggers(state, deployedUnit.owner, 'hand', 'handOnAllyDeploy',
    { deployedUnit, deployedClassChange: !!isClassChange });
  if (isClassChange)
    scanZoneTriggers(state, deployedUnit.owner, 'hand',
      'handOnAllyClassChange', { deployedUnit });
}
/* 區域觸發（phase5）：手牌/退避區/絆區卡的 SPEC/BOND AUTO 觸發。
   以 pseudo-unit 走 triggerEffects（費用/可選/選目標流程共用）。 */
function scanZoneTriggers(state, player, zone, trigger, ctx) {
  const pl = state.players[player];
  const uids = zone === 'hand' ? pl.hand.slice()
    : zone === 'retreat' ? pl.retreat.slice()
    : pl.bonds.map(function (b) { return b.uid; });
  uids.forEach(function (uid) {
    if (ctx && ctx.onlyUid && uid !== ctx.onlyUid) return;
    const defs = effectsFor(state, codeOf(state, uid))
      .filter(function (d) { return d.trigger === trigger; });
    if (!defs.length) return;
    const mc = unitsOf(state, player).find(function (u) { return u.isMC; });
    const pseudo = { id: zone + '-' + uid, owner: player, stack: [uid],
      row: mc ? mc.row : 'vanguard', tapped: false, tempPower: 0,
      isMC: false };
    triggerEffects(state, pseudo, trigger,
      Object.assign({}, ctx || {}, { sourceUid: uid }));
  });
}
function allowsMultipleSameName(state, unit, name) {
  return effectsFor(state, codeOf(state, topUid(unit))).some(function (d) {
    return d.trigger === 'spec' && d.effect &&
      d.effect.type === 'allowMultipleSameName' &&
      (!d.effect.unitName || d.effect.unitName === name);
  });
}
function checkSameName(state, p) {
  const byName = {};
  unitsOf(state, p).forEach(function (u) {
    unitNamesOf(state, u).forEach(function (n) {
      (byName[n] = byName[n] || []).push(u);
    });
  });
  Object.keys(byName).forEach(function (name) {
    const group = byName[name];
    if (group.length < 2) return;
    if (group.some(function (u) { return allowsMultipleSameName(state, u, name); })) return;
    const mc = group.find(function (u) { return u.isMC; });
    if (mc) {
      group.filter(function (u) { return u.id !== mc.id; }).forEach(function (u) {
        u.stack.forEach(function (uid) { state.players[p].retreat.push(uid); });
        delete state.units[u.id];
        log(state, p, '同名處理（9.2）：主人公「' + name + '」保留，同名單位進退避區。');
      });
      checkForcedMarch(state, p);
    } else {
      queueChoice(state, {
        player: p, kind: 'keepUnit', optional: false, sourceCode: null,
        label: '同名處理（9.2）：選1名「' + name + '」保留，其餘進退避區',
        candidateUnitIds: group.map(function (u) { return u.id; }),
      });
    }
  });
}

/* ---------- cost payment (activate + optional triggered) ---------- */
function costTapAllyCandidates(state, unit, spec) {
  return unitsOf(state, unit.owner).filter(function (u) {
    if (spec.other && u.id === unit.id) return false;
    if (u.tapped) return false;
    if (spec.affinity && !affinitiesOf(state, u).includes(spec.affinity)) return false;
    if (spec.affinityAny && !spec.affinityAny.some(function (a) { return affinitiesOf(state, u).includes(a); })) return false;
    if (spec.symbol && !unitSymbols(state, u).includes(spec.symbol)) return false;
    if (spec.symbolAny && !spec.symbolAny.some(function (x) { return unitSymbols(state, u).includes(x); })) return false;
    if (spec.sameRowAsSource && u.row !== unit.row) return false;
    if (spec.color && !cardColors(topCard(state, u)).includes(spec.color)) return false;
    if (spec.unitNameAny && !namesIntersect(unitNamesOf(state, u), spec.unitNameAny)) return false;
    if (spec.deployCostMax != null) {
      const dc = unitDeployCost(state, u);
      if (dc == null || dc > spec.deployCostMax) return false;
    }
    return true;
  });
}
function canPayCost(state, unit, cost) {
  if (!cost) return true;
  const pl = state.players[unit.owner];
  if (cost.tap && unit.tapped) return false;
  if (cost.discard) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.discardFilter);
    });
    if (pool.length < cost.discard) return false;
  }
  if (cost.flipBond) {
    const pool = pl.bonds.filter(function (b) {
      return b.faceUp && cardMatchesFilter(state, unit, b.uid, cost.flipBondFilter);
    });
    if (pool.length < cost.flipBond) return false;
  }
  if (cost.tapAlly && costTapAllyCandidates(state, unit, cost.tapAlly).length < (cost.tapAlly.count || 1)) return false;
  if (cost.tapMainCharacter) {
    const mc = unitsOf(state, unit.owner).find(function (u) { return u.isMC; });
    if (!mc || mc.tapped) return false;
  }
  if (cost.sendBondToRetreat) {
    const pool = pl.bonds.filter(function (b) {
      return cardMatchesFilter(state, unit, b.uid, cost.sendBondFilter); });
    if (pool.length < cost.sendBondToRetreat) return false;
  }
  if (cost.sendFaceUpBondToRetreat &&
      pl.bonds.filter(function (b) { return b.faceUp; }).length < cost.sendFaceUpBondToRetreat) return false;
  if (cost.millTopCost && !pl.deck.length && !pl.retreat.length) return false;
  if (cost.sendFaceDownBondToRetreat &&
      pl.bonds.filter(function (b) { return !b.faceUp; }).length < cost.sendFaceDownBondToRetreat) return false;
  if (cost.flipOrbUp && pl.orbs.filter(function (o) { return !orbFaceUp(o); }).length < cost.flipOrbUp) return false;
  if (cost.revealHand) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.revealHand.filter);
    });
    if (pool.length < cost.revealHand.count) return false;
  }
  if (cost.handToDeckTopCost) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.handToDeckTopCost.filter);
    });
    if (pool.length < cost.handToDeckTopCost.count) return false;
  }
  if (cost.flipBondDownAffinity) {
    const pool = pl.bonds.filter(function (b) {
      return b.faceUp && cardAffinitiesOf(state, cardOf(state, b.uid))
        .includes(cost.flipBondDownAffinity);
    });
    if (!pool.length) return false;
  }
  if (cost.growthStack) {
    const g = cost.growthStack;
    const zone = g.zone === 'hand' ? pl.hand : pl.retreat;
    const pool = zone.filter(function (uid) {
      return g.unitNames
        ? namesIntersect(cardUnitNames(state, cardOf(state, uid)), g.unitNames)
        : cardUnitNames(state, cardOf(state, uid)).includes(g.unitName);
    });
    if (pool.length < g.count) return false;
  }
  if (cost.destroyMC && !unitsOf(state, unit.owner).some(function (u) { return u.isMC; })) return false;
  if (cost.destroyOrb && pl.orbs.length < cost.destroyOrb) return false;
  if (cost.sendAllyToBoundless || cost.destroyAlly || cost.retreatAlly) {
    const spec = cost.sendAllyToBoundless || cost.destroyAlly || cost.retreatAlly;
    const pool = unitsOf(state, unit.owner).filter(function (u) {
      return (!spec.other || u.id !== unit.id) && (!spec.notMC || !u.isMC) &&
        unitMatchesFilter(state, unit, u, spec.filter);
    });
    if (pool.length < (spec.count || 1)) return false;
  }
  if (cost.tapAllyNames) {
    const used = {};
    for (const name of cost.tapAllyNames) {
      const cand = unitsOf(state, unit.owner).find(function (u) {
        return !u.tapped && !used[u.id] && unitNamesOf(state, u).includes(name);
      });
      if (!cand) return false;
      used[cand.id] = true;
    }
  }
  return true;
}
/* Validate + pay cost. action may specify discardUids/flipBondIndexes/costUnitIds/
   sendBondIndexes; unspecified parts use default strategies. Returns error string or null.
   Nothing is paid when validation fails (21.5.2.1). Destroy/retreat-self costs are
   paid by caller AFTER effect target validation but BEFORE effect application;
   this helper only marks them via return object when opts.deferSelf. */
function validateAndPayCost(state, unit, cost, action) {
  cost = cost || {}; action = action || {};
  const p = unit.owner, pl = state.players[p];
  if (cost.tap && unit.tapped) return '單位已橫置，無法支付[橫置]費用';
  let discardUids = [];
  if (cost.discard) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.discardFilter);
    });
    if (pool.length < cost.discard) return '手牌不足以支付棄牌費用';
    discardUids = Array.isArray(action.discardUids) ? action.discardUids.slice()
      : chooseDefaultDiscard(state, p, cost.discard, pool);
    if (discardUids.length !== cost.discard || new Set(discardUids).size !== discardUids.length ||
        discardUids.some(function (u) { return pool.indexOf(u) < 0; }))
      return '棄牌費用指定不正確（須指定符合條件的手牌 ' + cost.discard + ' 張）';
  }
  let flipIndexes = [];
  if (cost.flipBond) {
    const poolIdx = pl.bonds.map(function (b, i) { return i; }).filter(function (i) {
      return pl.bonds[i].faceUp && cardMatchesFilter(state, unit, pl.bonds[i].uid, cost.flipBondFilter);
    });
    if (poolIdx.length < cost.flipBond) return '表側絆不足以支付翻絆費用';
    if (Array.isArray(action.flipBondIndexes)) flipIndexes = action.flipBondIndexes.slice();
    else if (Array.isArray(action.flipBondUids)) {
      flipIndexes = action.flipBondUids.map(function (uid) {
        return pl.bonds.findIndex(function (b) { return b.uid === uid; });
      });
    } else flipIndexes = chooseDefaultFlipBonds(state, p, cost.flipBond, poolIdx);
    if (flipIndexes.length !== cost.flipBond || new Set(flipIndexes).size !== flipIndexes.length ||
        flipIndexes.some(function (i) { return poolIdx.indexOf(i) < 0; }))
      return '翻絆費用指定不正確（須指定符合條件的表側絆 ' + cost.flipBond + ' 張）';
  }
  let costUnitIds = [];
  if (cost.tapAlly) {
    const need = cost.tapAlly.count || 1;
    const pool = costTapAllyCandidates(state, unit, cost.tapAlly);
    if (pool.length < need) return '可橫置的味方不足以支付費用';
    costUnitIds = Array.isArray(action.costUnitIds) ? action.costUnitIds.slice()
      : pool.slice(0, need).map(function (u) { return u.id; });
    if (costUnitIds.length !== need || new Set(costUnitIds).size !== costUnitIds.length ||
        costUnitIds.some(function (id) { return !pool.some(function (u) { return u.id === id; }); }))
      return '橫置味方費用指定不正確（須指定未橫置味方 ' + need + ' 名）';
  }
  let mcToTap = null;
  if (cost.tapMainCharacter) {
    mcToTap = unitsOf(state, p).find(function (u) { return u.isMC; });
    if (!mcToTap || mcToTap.tapped) return '主人公已橫置，無法支付費用';
  }
  let sendBondIndexes = [];
  const sendBondNeed = (cost.sendBondToRetreat || 0) +
    (cost.sendFaceDownBondToRetreat || 0) + (cost.sendFaceUpBondToRetreat || 0);
  if (sendBondNeed) {
    const poolIdx = pl.bonds.map(function (b, i) { return i; }).filter(function (i) {
      if (cost.sendFaceDownBondToRetreat && pl.bonds[i].faceUp) return false;
      if (cost.sendFaceUpBondToRetreat && !pl.bonds[i].faceUp) return false;
      if (cost.sendBondFilter &&
          !cardMatchesFilter(state, unit, pl.bonds[i].uid, cost.sendBondFilter)) return false;
      return true;
    });
    if (poolIdx.length < sendBondNeed) return '絆不足以支付費用';
    sendBondIndexes = Array.isArray(action.sendBondIndexes) ? action.sendBondIndexes.slice()
      : poolIdx.slice(0, sendBondNeed);
    if (sendBondIndexes.length !== sendBondNeed ||
        new Set(sendBondIndexes).size !== sendBondIndexes.length ||
        sendBondIndexes.some(function (i) { return poolIdx.indexOf(i) < 0; }))
      return '送絆至退避區費用指定不正確（須指定絆 ' + sendBondNeed + ' 張）';
  }
  let flipOrbUids = [];
  if (cost.flipOrbUp) {
    const pool = pl.orbs.filter(function (o) { return !orbFaceUp(o); }).map(orbUid);
    if (pool.length < cost.flipOrbUp) return '裏側寶玉不足以支付翻寶玉費用';
    flipOrbUids = Array.isArray(action.flipOrbUids) ? action.flipOrbUids.slice()
      : (action.flipOrbUid ? [action.flipOrbUid] : pool.slice(0, cost.flipOrbUp));
    if (flipOrbUids.length !== cost.flipOrbUp ||
        flipOrbUids.some(function (u) { return pool.indexOf(u) < 0; }))
      return '翻寶玉費用指定不正確（須指定裏側寶玉 ' + cost.flipOrbUp + ' 個）';
  }
  let destroyOrbUids = [];
  if (cost.destroyOrb) {
    const pool = pl.orbs.map(orbUid);
    if (pool.length < cost.destroyOrb) return '寶玉不足以支付破寶玉費用';
    destroyOrbUids = Array.isArray(action.destroyOrbUids) ? action.destroyOrbUids.slice()
      : (action.destroyOrbUid ? [action.destroyOrbUid] : pool.slice(pool.length - cost.destroyOrb));
    if (destroyOrbUids.length !== cost.destroyOrb ||
        destroyOrbUids.some(function (u) { return pool.indexOf(u) < 0; }))
      return '破寶玉費用指定不正確（須指定寶玉 ' + cost.destroyOrb + ' 個）';
  }
  let tapNamedIds = [];
  if (cost.tapAllyNames) {
    const used = {};
    for (const name of cost.tapAllyNames) {
      const cand = unitsOf(state, p).find(function (u) {
        return !u.tapped && !used[u.id] && unitNamesOf(state, u).includes(name);
      });
      if (!cand) return '可橫置的指定味方「' + name + '」不在場或已橫置';
      used[cand.id] = true; tapNamedIds.push(cand.id);
    }
  }
  let allyCostIds = [];
  const allyCostSpec = cost.sendAllyToBoundless || cost.destroyAlly || cost.retreatAlly;
  if (allyCostSpec) {
    const pool = unitsOf(state, p).filter(function (u) {
      return (!allyCostSpec.other || u.id !== unit.id) &&
        (!allyCostSpec.notMC || !u.isMC) &&
        unitMatchesFilter(state, unit, u, allyCostSpec.filter);
    });
    allyCostIds = Array.isArray(action.costUnitIds) ? action.costUnitIds.slice()
      : pool.slice(0, allyCostSpec.count || 1).map(function (u) { return u.id; });
    if (allyCostIds.length !== (allyCostSpec.count || 1) ||
        allyCostIds.some(function (id) {
          return !pool.some(function (u) { return u.id === id; }); }))
      return '味方費用指定不正確';
  }
  let growthUids = [];
  if (cost.growthStack) {
    const g = cost.growthStack;
    const zone = g.zone === 'hand' ? pl.hand : pl.retreat;
    const pool = zone.filter(function (uid) {
      return g.unitNames
        ? namesIntersect(cardUnitNames(state, cardOf(state, uid)), g.unitNames)
        : cardUnitNames(state, cardOf(state, uid)).includes(g.unitName);
    });
    if (pool.length < g.count) return 'Growth 費用卡不足';
    growthUids = pool.slice(0, g.count);
  }
  if (cost.revealHand) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.revealHand.filter);
    });
    if (pool.length < cost.revealHand.count) return '手牌不足以支付公開費用';
  }
  let handTopUids = [];
  if (cost.handToDeckTopCost) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.handToDeckTopCost.filter);
    });
    if (pool.length < cost.handToDeckTopCost.count) return '手牌不足以支付費用';
    handTopUids = pool.slice(0, cost.handToDeckTopCost.count);
  }
  let flipBondDownIdx = -1;
  if (cost.flipBondDownAffinity) {
    flipBondDownIdx = pl.bonds.findIndex(function (b) {
      return b.faceUp && cardAffinitiesOf(state, cardOf(state, b.uid))
        .includes(cost.flipBondDownAffinity);
    });
    if (flipBondDownIdx < 0) return '無符合屬性的表側絆可翻裏';
  }
  // all validated: pay
  if (growthUids.length) {
    const zone = cost.growthStack.zone === 'hand' ? pl.hand : pl.retreat;
    growthUids.forEach(function (uid) {
      zone.splice(zone.indexOf(uid), 1);
      unit.stack.unshift(uid);
    });
    unit.classChanged = true; // Growthed 視為 Level Up
    log(state, p, '支付費用：Growth（疊' + growthUids.length + '張於' +
      unitName(state, unit) + '下方）。');
  }
  if (handTopUids.length) {
    handTopUids.forEach(function (uid) {
      pl.hand.splice(pl.hand.indexOf(uid), 1);
      pl.deck.push(uid);
    });
    log(state, p, '支付費用：手牌放牌組頂。');
  }
  if (flipBondDownIdx >= 0) {
    pl.bonds[flipBondDownIdx].faceUp = false;
    log(state, p, '支付費用：翻1張絆為裏側。');
  }
  if (cost.destroyMC) {
    const mc = unitsOf(state, p).find(function (u) { return u.isMC; });
    if (mc) { log(state, p, '支付費用：破壞主人公。'); destroyUnit(state, mc, null, false); }
  }
  if (cost.tap) unit.tapped = true;
  if (discardUids.length) {
    discardUids.forEach(function (u) { pl.hand.splice(pl.hand.indexOf(u), 1); pl.retreat.push(u); });
    log(state, p, '支付費用：棄' + discardUids.map(function (u) { return cardName(state, u); }).join('、') + '。');
  }
  if (flipIndexes.length) {
    flipIndexes.forEach(function (i) { pl.bonds[i].faceUp = false; });
    log(state, p, '支付費用：翻' + flipIndexes.length + '張絆為裏側。');
  }
  if (costUnitIds.length) {
    costUnitIds.forEach(function (id) { state.units[id].tapped = true; });
    log(state, p, '支付費用：橫置' + costUnitIds.map(function (id) {
      return unitName(state, state.units[id]); }).join('、') + '。');
  }
  if (mcToTap) { mcToTap.tapped = true; log(state, p, '支付費用：橫置主人公。'); }
  if (sendBondIndexes.length) {
    sendBondIndexes.slice().sort(function (a, b) { return b - a; }).forEach(function (i) {
      pl.retreat.push(pl.bonds.splice(i, 1)[0].uid);
    });
    log(state, p, '支付費用：送' + sendBondIndexes.length + '張絆至退避區。');
  }
  if (flipOrbUids.length) {
    flipOrbUids.forEach(function (uid) {
      const o = pl.orbs.find(function (x) { return orbUid(x) === uid; });
      if (o && typeof o === 'object') o.faceUp = true;
      else if (o) pl.orbs[pl.orbs.indexOf(o)] = { uid, faceUp: true };
    });
    log(state, p, '支付費用：翻' + flipOrbUids.length + '個寶玉為表側（表側寶玉' + faceUpOrbCount(state, p) + '）。');
  }
  if (destroyOrbUids.length) {
    destroyOrbUids.forEach(function (uid) {
      const i = pl.orbs.findIndex(function (o) { return orbUid(o) === uid; });
      if (i >= 0) { pl.orbs.splice(i, 1); pl.hand.push(uid); }
    });
    log(state, p, '支付費用：破壞' + destroyOrbUids.length + '個寶玉加入手牌（剩' + pl.orbs.length + '）。');
    unitsOf(state, p).slice().forEach(function (u) { triggerEffects(state, u, 'onOrbDestroyed', {}); });
  }
  if (allyCostIds.length) {
    allyCostIds.forEach(function (id) {
      const u = state.units[id]; if (!u) return;
      if (cost.sendAllyToBoundless) {
        u.stack.forEach(function (uid) { pl.infinite.push(uid); });
        delete state.units[id];
        log(state, p, '支付費用：將' + unitName(state, u) + '送至無限區。');
      } else if (cost.destroyAlly) {
        log(state, p, '支付費用：破壞' + unitName(state, u) + '。');
        destroyUnit(state, u, null, false);
      } else {
        log(state, p, '支付費用：' + unitName(state, u) + '退避。');
        destroyUnit(state, u, null, true);
      }
    });
    checkForcedMarch(state, p);
  }
  if (tapNamedIds.length) {
    tapNamedIds.forEach(function (id) { state.units[id].tapped = true; });
    log(state, p, '支付費用：橫置' + tapNamedIds.map(function (id) {
      return unitName(state, state.units[id]); }).join('、') + '。');
  }
  if (cost.millTopCost) {
    for (let i = 0; i < (cost.millTopCost.amount || 1); i++) {
      const uid = takeTop(state, p);
      if (!uid) break;
      if (cost.millTopCost.to === 'boundless') pl.infinite.push(uid);
      else pl.retreat.push(uid);
      log(state, p, '支付費用：牌組頂「' + cardName(state, uid) + '」送至' +
        (cost.millTopCost.to === 'boundless' ? '無限區' : '退避區') + '。');
    }
  }
  // 破壞/退避自身費用（phase5 集中處理，含選目標待選路徑；目標已先指定）
  if (cost.destroySelf && state.units[unit.id]) destroyUnit(state, unit, null, false);
  if (cost.retreatSelf && state.units[unit.id]) {
    destroyUnit(state, unit, null, true); checkMcDefeat(state);
  }
  return null;
}

function destroyUnit(state, unit, killerUnit, isRetreatEffect, orbBreakCount, bySkillEffect) {
  const owner = unit.owner, pl = state.players[owner];
  if (bySkillEffect && unit.tempImmuneDestroySkillExpires != null) {
    log(state, owner, unitName(state, unit) + ' 不可被技能破壞（暫時效果）。',
      codeOf(state, topUid(unit)));
    return 'immune';
  }
  if (bySkillEffect && effectsFor(state, codeOf(state, topUid(unit))).some(
      function (d) {
        return d.trigger === 'aura' && d.effect &&
          d.effect.type === 'immuneDestroyEffect' &&
          conditionOk(state, unit, d.condition, null);
      })) {
    log(state, owner, unitName(state, unit) + ' 不可被技能破壞（常駐效果）。',
      codeOf(state, topUid(unit)));
    return 'immune';
  }
  if (unit.isMC && !isRetreatEffect) {
    // break orb(s); MC stays. 多破寶玉（9.3.1.2.3）：寶玉不足時全破、主人公仍留場
    // （9.3.1.2.3.1）；寶玉0時被擊破才進退避敗北。
    if (pl.orbs.length) {
      const n = Math.min(orbBreakCount || 1, pl.orbs.length);
      for (let i = 0; i < n; i++) pl.hand.push(orbUid(pl.orbs.pop()));
      log(state, owner, '主人公被擊破！寶玉破裂' + n + '個（剩' + pl.orbs.length + '），寶玉卡加入手牌。', codeOf(state, topUid(unit)));
    } else {
      // 9.3.1.2.1：寶玉0時主人公進退避區，之後因主人公不在戰場而敗北（3.1.1）。
      unit.stack.forEach(function (uid) { pl.retreat.push(uid); });
      delete state.units[unit.id];
      state.winner = 1 - owner; state.phase = 'ended';
      log(state, owner, '寶玉0時主人公被擊破，進入退避區——敗北。', codeOf(state, topUid(unit)));
      return 'destroyed';
    }
    return 'orb';
  }
  // 破壞改放絆區（phase4-A CONT 替代去向）
  let toBond = false;
  if (!isRetreatEffect && killerUnit && killerUnit.owner !== owner) {
    toBond = effectsFor(state, codeOf(state, topUid(unit))).some(function (d) {
      return d.trigger === 'aura' && d.effect &&
        d.effect.type === 'destroyedToBond' &&
        conditionOk(state, unit, d.condition, null);
    }) || effectsFor(state, codeOf(state, topUid(killerUnit))).some(function (d) {
      return d.trigger === 'aura' && d.effect &&
        d.effect.type === 'enemyDestroyedToBond' &&
        conditionOk(state, killerUnit, d.condition, null);
    });
  }
  if (toBond) {
    unit.stack.forEach(function (uid) { pl.bonds.push({ uid, faceUp: true }); });
    log(state, owner, unitName(state, unit) + ' 被擊破，改放絆區。', codeOf(state, topUid(unit)));
  } else {
    unit.stack.forEach(function (uid) { pl.retreat.push(uid); });
    log(state, owner, unitName(state, unit) + ' 被擊破，進入退避區。', codeOf(state, topUid(unit)));
  }
  const saved = Object.assign({}, unit);
  delete state.units[unit.id];
  // 退避（retreat）不是破壞：不觸發 [被破壞時] 效果。
  if (!isRetreatEffect) {
    triggerEffects(state, saved, 'onDestroyed',
      { destroyedByAttack: !!killerUnit });
    unitsOf(state, owner).slice().forEach(function (u) {
      triggerEffects(state, u, 'onAllyDestroyed', { targetUnit: saved });
    });
    unitsOf(state, 1 - owner).slice().forEach(function (u) {
      triggerEffects(state, u, 'onEnemyDestroyed', { targetUnit: saved });
    });
  }
  checkForcedMarch(state, owner);
  return 'destroyed';
}

/* ---------- turn flow ---------- */
function startTurn(state, p) {
  state.active = p; state.deployedCost = 0; state.bondPlaced = false;
  // 剛結束回合的玩家成為非回合玩家，此時補做強制進軍檢查（9.6）。
  checkForcedMarch(state, 1 - p);
  const wasTapped = unitsOf(state, p).filter(function (u) { return u.tapped; });
  unitsOf(state, p).forEach(function (u) { u.tapped = false; u.tempPower = 0; });
  wasTapped.forEach(function (u) { triggerEffects(state, u, 'onUntap', {}); });
  const isFirstTurnOfGame = state.turn === 1 && p === state.firstPlayer;
  if (!isFirstTurnOfGame) drawCards(state, p, 1);
  else log(state, p, '先攻第一回合：開始階段不抽牌。');
  unitsOf(state, p).slice().forEach(function (u) { triggerEffects(state, u, 'onTurnStart', {}); });
  unitsOf(state, 1 - p).slice().forEach(function (u) { triggerEffects(state, u, 'onOpponentTurnStart', {}); });
  scanZoneTriggers(state, p, 'hand', 'handOnTurnStart', {});
  scanZoneTriggers(state, p, 'hand', 'handOnBondPhaseStart', {});
  scanZoneTriggers(state, p, 'retreat', 'retreatOnBondPhaseStart', {});
  state.phase = 'bond';
  log(state, p, '— 第' + state.turn + '回合（' + state.players[p].name + '）絆階段 —');
  checkEmptyDeckDefeat(state);
}

/* 費用選牌預設策略（21.5.1.1.3：費用對象由使用者選擇；
   activate 動作可帶 discardUids / flipBondIndexes 指定，未指定時用此預設，AI 亦用此策略）：
   棄牌優先棄非場上角色同名（保留必殺/迴避用）、費用高者；翻絆優先翻象徵/顏色重複的表側絆。 */
function chooseDefaultDiscard(state, p, n, pool) {
  const fieldNames = {};
  unitsOf(state, p).forEach(function (u) { fieldNames[unitName(state, u)] = true; });
  return (pool || state.players[p].hand).slice().sort(function (a, b) {
    const ca = cardOf(state, a), cb = cardOf(state, b);
    const score = function (c) {
      return (fieldNames[c.unit] ? -1000 : 0) + (c.deployCost == null ? -100 : num(c.deployCost) * 10) + num(c.attack) * 0.1;
    };
    return score(cb) - score(ca);
  }).slice(0, n);
}
function chooseDefaultFlipBonds(state, p, n, poolIdx) {
  const pl = state.players[p];
  const symCount = {}, colorCount = {};
  pl.bonds.forEach(function (b) {
    if (!b.faceUp) return;
    const c = cardOf(state, b.uid);
    cardSymbols(c).forEach(function (s) { symCount[s] = (symCount[s] || 0) + 1; });
    cardColors(c).forEach(function (col) { colorCount[col] = (colorCount[col] || 0) + 1; });
  });
  return pl.bonds.map(function (b, i) { return { b, i }; })
    .filter(function (x) { return x.b.faceUp && (!poolIdx || poolIdx.includes(x.i)); })
    .sort(function (x, y) {
      const dup = function (b) {
        const c = cardOf(state, b.uid);
        const symDup = cardSymbols(c).some(function (s) { return symCount[s] > 1; });
        const colDup = cardColors(c).some(function (col) { return colorCount[col] > 1; });
        return (symDup ? 2 : 0) + (colDup ? 1 : 0);
      };
      return dup(y.b) - dup(x.b) || x.i - y.i;
    }).slice(0, n).map(function (x) { return x.i; });
}

function expireTempEffects(state, endingPlayer) {
  Object.values(state.units).forEach(function (u) {
    if (u.tempEffects) u.tempEffects = u.tempEffects.filter(function (e) {
      return e.expiresAfterPlayer !== endingPlayer;
    });
    if (u.tempRangeExpiresAfterPlayer === endingPlayer) {
      u.tempRange = null; u.tempRangeExpiresAfterPlayer = null;
    }
    if (u.tempAffinities) u.tempAffinities = u.tempAffinities.filter(function (a) {
      return typeof a === 'string' || a.expiresAfterPlayer !== endingPlayer;
    });
    if (u.cannotEvadeExpiresAfterPlayer === endingPlayer) u.cannotEvadeExpiresAfterPlayer = null;
    if (u.canAttackBackLineExpiresAfterPlayer === endingPlayer) {
      u.canAttackBackLineExpiresAfterPlayer = null;
      u.canAttackAnyRange = null; u.canAttackBackLineAffinity = null;
    }
    if (u.orbBreakExpiresAfterPlayer === endingPlayer) {
      u.orbBreakAmount = null; u.orbBreakExpiresAfterPlayer = null;
    }
    if (u.cannotCriticalExpiresAfterPlayer === endingPlayer) u.cannotCriticalExpiresAfterPlayer = null;
    if (u.cannotEvadeSelfExpiresAfterPlayer === endingPlayer) u.cannotEvadeSelfExpiresAfterPlayer = null;
    if (u.tempAntiAffinity && u.tempAntiAffinity.expiresAfterPlayer === endingPlayer) u.tempAntiAffinity = null;
    if (u.tempImmuneDestroySkillExpires === endingPlayer) u.tempImmuneDestroySkillExpires = null;
    if (u.powerDoubleExpiresAfterPlayer === endingPlayer) u.powerDoubleExpiresAfterPlayer = null;
    if (u.cannotBeMovedExpiresAfterPlayer === endingPlayer) u.cannotBeMovedExpiresAfterPlayer = null;
    if (u.deployCostTempExpiresAfterPlayer === endingPlayer) {
      u.deployCostTempExpiresAfterPlayer = null; u.deployCostTemp = null; }

    if (u.supportFailExpiresAfterPlayer === endingPlayer) u.supportFailExpiresAfterPlayer = null;
    if (u.tempDefensePowerExpiresAfterPlayer === endingPlayer) {
      u.tempDefensePower = 0; u.tempDefensePowerExpiresAfterPlayer = null;
    }
    if (u.noEvadeAffinityExpiresAfterPlayer === endingPlayer) {
      u.noEvadeAffinityExpiresAfterPlayer = null; u.noEvadeAffinity = null;
    }
  });
}
function finishEndTurn(state, p) {
  unitsOf(state, p).forEach(function (u) { u.tempPower = 0; });
  expireTempEffects(state, p);
  log(state, p, '結束回合。');
  const next = 1 - p;
  if (next === state.firstPlayer) state.turn++;
  startTurn(state, next);
}

/* ---------- main dispatch ---------- */
function dispatch(state, action) {
  if (state.phase === 'ended' && action.type !== 'surrender') return err('對局已結束');
  const p = action.player;
  if (state.pendingChoice && action.type !== 'resolveChoice' && action.type !== 'surrender')
    return err('等待選擇：' + state.pendingChoice.label);
  switch (action.type) {

    case 'resolveChoice': return resolveChoice(state, action);

    case 'mulligan': {
      if (state.phase !== 'mulligan') return err('不在換手階段');
      if (state.mulliganDone[p]) return err('已決定換手');
      // 12.2.1.5：先攻先決定換手，後攻後決定。
      const expected = !state.mulliganDone[state.firstPlayer] ? state.firstPlayer : 1 - state.firstPlayer;
      if (p !== expected) return err('換手順序：先攻先決定，尚未輪到你');
      state.mulliganDone[p] = true;
      if (action.doIt) {
        const pl = state.players[p];
        pl.deck = shuffle(pl.deck.concat(pl.hand.splice(0)), state._rng);
        drawCards(state, p, 6, true);
        log(state, p, '換手：手牌洗回牌組，重新抽6張。');
      } else log(state, p, '不換手。');
      if (state.mulliganDone[0] && state.mulliganDone[1]) {
        // 12.2.1.6：換手決定後才各放寶玉5個。
        [0, 1].forEach(function (q) {
          for (let i = 0; i < 5; i++) { const u = takeTop(state, q); if (u) state.players[q].orbs.push(makeOrb(u)); }
        });
        log(state, null, '雙方換手決定完畢，各放寶玉5個。');
        state.turn = 1; startTurn(state, state.firstPlayer);
      }
      return ok();
    }

    case 'placeBond': {
      if (state.phase !== 'bond' || p !== state.active) return err('不在絆階段');
      if (action.uid) {
        const pl = state.players[p], i = pl.hand.indexOf(action.uid);
        if (i < 0) return err('手牌中沒有這張卡');
        if (!canBond(state, action.uid)) return err('此卡不可放置於絆區');
        pl.hand.splice(i, 1);
        pl.bonds.push({ uid: action.uid, faceUp: true });
        log(state, p, '放置絆：' + cardName(state, action.uid) + '（絆共' + pl.bonds.length + '）。', codeOf(state, action.uid));
        unitsOf(state, p).slice().forEach(function (u) {
          triggerEffects(state, u, 'onBondPlaced', { bondCard: cardOf(state, action.uid) });
        });
        scanZoneTriggers(state, p, 'bond', 'bondPlacedSelf', { onlyUid: action.uid });
      } else log(state, p, '跳過放絆。');
      state.bondPlaced = true; state.phase = 'deploy';
      log(state, p, '出撃階段（可用費用上限＝絆' + state.players[p].bonds.length + '）。');
      return ok();
    }

    case 'deploy': {
      if (state.phase !== 'deploy' || p !== state.active) return err('不在出撃階段');
      const pl = state.players[p], i = pl.hand.indexOf(action.uid);
      if (i < 0) return err('手牌中沒有這張卡');
      const card = cardOf(state, action.uid);
      const cost = deployCostOf(state, p, card);
      if (cost == null)
        return err('出撃費用為' + (card.deployCostRaw || 'X') + '，不可通常出撃（需效果/手動處理，未自動）');
      if (state.deployedCost + cost > pl.bonds.length) return err('費用不足：本回合已用' + state.deployedCost + '＋' + cost + ' > 絆' + pl.bonds.length);
      const specDefs = effectsFor(state, card.code).filter(function (d) {
        return d.trigger === 'spec' && d.effect;
      });
      const onlyDef = specDefs.find(function (d) {
        return d.effect.type === 'onlyDeployableIf';
      });
      if (onlyDef && !specConditionOk(state, p, onlyDef.condition))
        return err('此卡出撃條件未滿足');
      const sameAreaDef = specDefs.find(function (d) {
        return d.effect.type === 'cannotDeploySameAreaAs';
      });
      if (sameAreaDef && unitsOf(state, p).some(function (u) {
        return u.row === (action.row === 'rearguard' ? 'rearguard' : 'vanguard') &&
          unitNamesOf(state, u).includes(sameAreaDef.effect.unitName);
      })) return err('不可與「' + sameAreaDef.effect.unitName + '」同區域出撃');
      const bondWaiver = specDefs.some(function (d) {
        return d.effect.type === 'deployWithoutBondSymbol' &&
          specConditionOk(state, p, d.condition);
      });
      if (!bondWaiver && !bondRequirementOk(state, p, card))
        return err(bondRequirementText(card) + '才能出撃' + (card.name_zh || card.name_en));
      const allowMulti = effectsFor(state, card.code).some(function (d) {
        return d.trigger === 'spec' && d.effect &&
          d.effect.type === 'allowMultipleSameName';
      });
      if (!allowMulti && unitsOf(state, p).some(function (u) {
            return namesIntersect(unitNamesOf(state, u), cardUnitNames(state, card)); }))
        return err('同角色單位已在場（' + card.unit + '），不可重複出撃；可改升級/轉職');
      pl.hand.splice(i, 1); state.deployedCost += cost;
      const unit = newUnit(state, p, action.uid, action.row === 'rearguard' ? 'rearguard' : 'vanguard', false);
      log(state, p, '出撃：' + cardName(state, action.uid) + '（費用' + cost + '）至' + (unit.row === 'vanguard' ? '前衛' : '後衛') + '。', card.code);
      triggerEffects(state, unit, 'onDeploy', {});
      triggerAllyDeploy(state, unit);
      checkEmptyDeckDefeat(state);
      return ok();
    }

    case 'classChange': {
      if (state.phase !== 'deploy' || p !== state.active) return err('不在出撃階段');
      const pl = state.players[p], i = pl.hand.indexOf(action.uid);
      const target = state.units[action.targetUnitId];
      if (i < 0 || !target || target.owner !== p) return err('升級/轉職目標不正確');
      const card = cardOf(state, action.uid);
      if (!namesIntersect(cardUnitNames(state, card), unitNamesOf(state, target))) {
        const allowFrom = effectsFor(state, card.code).some(function (d) {
          return d.trigger === 'spec' && d.effect &&
            d.effect.type === 'allowLevelUpFrom' &&
            namesIntersect(unitNamesOf(state, target), d.effect.fromNames) &&
            specConditionOk(state, p, d.condition);
        });
        if (!allowFrom) return err('只能疊放在同角色單位上');
      }
      const isCC = card.classChangeCost != null;
      const deployCost = deployCostOf(state, p, card);
      if (!isCC && deployCost == null)
        return err('出撃費用為' + (card.deployCostRaw || 'X') + '且無轉職費用，不可升級疊放（需效果/手動處理，未自動）');
      const cost = isCC ? classChangeCostOf(state, p, card) : deployCost;
      if (state.deployedCost + cost > pl.bonds.length) return err('費用不足（需' + cost + '）');
      if (!bondRequirementOk(state, p, card))
        return err(bondRequirementText(card) + '才能升級/轉職');
      pl.hand.splice(i, 1); state.deployedCost += cost;
      // 14.2.2：卡片狀態（含橫置/所在區域）全部繼承，不重置；
      // 14.2.3：被修正的卡片資訊回復（清 tempPower/usedEffects；manualPower/manualSupport/manualRange 為手動修正工具，保留並明標，玩家自行清除）。
      target.stack.push(action.uid);
      target.tempPower = 0; target.tempEffects = []; target.tempRange = null;
      target.tempAffinities = []; target.usedEffects = {};
      log(state, p, (isCC ? '轉職' : '升級疊放') + '：' + cardName(state, action.uid) + '（費用' + cost + '）。', card.code);
      if (isCC) { drawCards(state, p, 1); log(state, p, '轉職獎勵：抽1張。'); }
      triggerEffects(state, target, 'onDeploy', { deployedClassChange: isCC });
      triggerAllyDeploy(state, target, isCC);
      checkEmptyDeckDefeat(state);
      return ok();
    }

    case 'endDeploy': {
      if (state.phase !== 'deploy' || p !== state.active) return err('不在出撃階段');
      state.phase = 'action'; log(state, p, '行動階段。'); return ok();
    }

    case 'move': {
      if (state.phase !== 'action' || p !== state.active) return err('不在行動階段');
      const unit = state.units[action.unitId];
      if (!unit || unit.owner !== p) return err('單位不存在');
      // 17.1.2：選未行動（縱置）單位移動，移動後橫置。移動與攻擊/[起]橫置費用二選一；
      // 被效果重置後可再移動（無 moved 旗標）。
      if (unit.tapped) return err('該單位已橫置（行動済），無法移動');
      unit.row = unit.row === 'vanguard' ? 'rearguard' : 'vanguard';
      unit.tapped = true;
      triggerEffects(state, unit, 'onMoved', { movedUnit: unit });
      unitsOf(state, p).slice().forEach(function (u) {
        if (u.id !== unit.id) triggerEffects(state, u, 'onAllyMoved', { movedUnit: unit });
      });
      log(state, p, unitName(state, unit) + ' 移動至' + (unit.row === 'vanguard' ? '前衛' : '後衛') + '並橫置。', codeOf(state, topUid(unit)));
      checkForcedMarch(state, p); // 回合玩家不觸發（9.6 只限非回合玩家）
      return ok();
    }

    case 'activate': {
      if (state.phase !== 'action' || p !== state.active) return err('不在行動階段');
      const unit = state.units[action.unitId];
      if (!unit || unit.owner !== p) return err('單位不存在');
      const defs = effectsFor(state, codeOf(state, topUid(unit))).filter(function (d) { return d.trigger === 'activate'; });
      const def = defs[action.effectIndex || 0];
      if (!def) return err('此卡沒有已自動定義的[起]效果（未自動執行，請用手動操作）');
      if (!conditionOk(state, unit, def.condition, {})) return err('效果條件未滿足');
      if (def.oncePerTurn && unit.usedEffects && unit.usedEffects[def.id] === onceKeyOf(state))
        return err('此效果每回合只能使用1次');
      // 選目標先驗證（費用支付前），無合法目標不可發動；UI 須指定，未指定回錯誤不自動亂選。
      const ctx = { chosenRow: action.targetRow };
      if (isChooseTarget(def)) {
        const upTo = (def.targetCount && typeof def.targetCount === 'object')
          ? def.targetCount.upTo : null;
        const multi = def.targetCount === 'any' || upTo != null || (def.targetCount || 1) > 1;
        if (isCardTarget(def)) {
          const legal = legalTargetCards(state, unit, def);
          const chosen = multi ? (action.targetUids || [])
            : (action.targetUid ? [action.targetUid] : []);
          if (!multi && chosen.length !== 1)
            return err('此[起]效果須指定目標卡（targetUid），合法目標 ' + legal.length + ' 張');
          if (multi && upTo != null && chosen.length > upTo)
            return err('此[起]效果最多指定 ' + upTo + ' 張目標卡');
          if (multi && upTo == null && def.targetCount !== 'any' && chosen.length !== def.targetCount)
            return err('此[起]效果須指定 ' + def.targetCount + ' 張目標卡');
          if (new Set(chosen).size !== chosen.length ||
              chosen.some(function (u) { return legal.indexOf(u) < 0; }))
            return err('目標卡指定不正確（不符合效果條件）');
          if (def.targetFilter && def.targetFilter.distinctUnitNames) {
            const names = chosen.map(function (u) { return cardOf(state, u).unit; });
            if (new Set(names).size !== names.length)
              return err('目標卡須為不同角色名');
          }
          ctx.chosenUid = chosen[0] || null; ctx.chosenUids = chosen;
        } else {
          const legal = legalTargetUnits(state, unit, def);
          const chosenIds = multi ? (action.targetUnitIds || [])
            : (action.targetUnitId ? [action.targetUnitId] : []);
          if (!multi && chosenIds.length !== 1)
            return err('此[起]效果須指定目標單位（targetUnitId），合法目標 ' + legal.length + ' 名');
          if (multi && upTo != null && chosenIds.length > upTo)
            return err('此[起]效果最多指定 ' + upTo + ' 名目標單位');
          if (multi && upTo == null && def.targetCount !== 'any' && chosenIds.length !== def.targetCount)
            return err('此[起]效果須指定 ' + def.targetCount + ' 名目標單位');
          if (new Set(chosenIds).size !== chosenIds.length ||
              chosenIds.some(function (id) { return !legal.some(function (u) { return u.id === id; }); }))
            return err('目標單位指定不正確（不符合效果條件）');
          ctx.chosenUnits = chosenIds.map(function (id) { return state.units[id]; });
          ctx.chosenUnit = ctx.chosenUnits[0] || null;
        }
      }
      const costErr = validateAndPayCost(state, unit, def.cost, action);
      if (costErr) return err(costErr);
      log(state, p, '發動[起] ' + (def.name_zh || def.name_en || ''), codeOf(state, topUid(unit)));
      if (def.oncePerTurn) { unit.usedEffects = unit.usedEffects || {}; unit.usedEffects[def.id] = onceKeyOf(state); }
      applyEffect(state, unit, def, ctx);
      checkEmptyDeckDefeat(state);
      return ok();
    }

    case 'activateBond':
    case 'activateHand': {
      if (state.phase !== 'action' || p !== state.active) return err('不在行動階段');
      const pl = state.players[p];
      const isBond = action.type === 'activateBond';
      const uid = action.uid;
      let bondEntry = null;
      if (isBond) {
        bondEntry = pl.bonds.find(function (b) { return b.uid === uid; });
        if (!bondEntry) return err('絆區中沒有這張卡');
      } else if (!pl.hand.includes(uid)) return err('手牌中沒有這張卡');
      const code = codeOf(state, uid);
      const defs = effectsFor(state, code).filter(function (d) {
        return d.trigger === (isBond ? 'bondActivate' : 'handActivate'); });
      const def = defs[action.effectIndex || 0];
      if (!def) return err('此卡沒有已自動定義的' + (isBond ? '絆區' : '手牌') + '[起]效果');
      if (isBond && def.cost && def.cost.flipSelfBond && !bondEntry.faceUp)
        return err('此絆卡為裏側，無法翻面支付費用');
      const mc = unitsOf(state, p).find(function (u) { return u.isMC; });
      const pseudo = { id: (isBond ? 'bond-' : 'hand-') + uid, owner: p,
        stack: [uid], row: mc ? mc.row : 'vanguard', tapped: false,
        tempPower: 0, isMC: false };
      if (!conditionOk(state, pseudo, def.condition, {})) return err('效果條件未滿足');
      state.usedBondHand = state.usedBondHand || {};
      const onceKey = uid + ':' + def.id;
      if (def.oncePerTurn && state.usedBondHand[onceKey] === onceKeyOf(state))
        return err('此效果每回合只能使用1次');
      const ctx = { chosenRow: action.targetRow, sourceUid: uid };
      if (isChooseTarget(def)) {
        const upTo = (def.targetCount && typeof def.targetCount === 'object')
          ? def.targetCount.upTo : null;
        const multi = def.targetCount === 'any' || upTo != null || (def.targetCount || 1) > 1;
        if (isCardTarget(def)) {
          const legal = legalTargetCards(state, pseudo, def);
          const chosen = multi ? (action.targetUids || [])
            : (action.targetUid ? [action.targetUid] : []);
          if (!multi && chosen.length !== 1)
            return err('此效果須指定目標卡（targetUid），合法目標 ' + legal.length + ' 張');
          if (multi && upTo != null && chosen.length > upTo)
            return err('此效果最多指定 ' + upTo + ' 張目標卡');
          if (multi && upTo == null && def.targetCount !== 'any' && chosen.length !== def.targetCount)
            return err('此效果須指定 ' + def.targetCount + ' 張目標卡');
          if (new Set(chosen).size !== chosen.length ||
              chosen.some(function (u) { return legal.indexOf(u) < 0; }))
            return err('目標卡指定不正確（不符合效果條件）');
          ctx.chosenUid = chosen[0] || null; ctx.chosenUids = chosen;
        } else {
          const legal = legalTargetUnits(state, pseudo, def);
          const chosenIds = multi ? (action.targetUnitIds || [])
            : (action.targetUnitId ? [action.targetUnitId] : []);
          if (!multi && chosenIds.length !== 1)
            return err('此效果須指定目標單位（targetUnitId），合法目標 ' + legal.length + ' 名');
          if (multi && upTo != null && chosenIds.length > upTo)
            return err('此效果最多指定 ' + upTo + ' 名目標單位');
          if (multi && upTo == null && def.targetCount !== 'any' && chosenIds.length !== def.targetCount)
            return err('此效果須指定 ' + def.targetCount + ' 名目標單位');
          if (new Set(chosenIds).size !== chosenIds.length ||
              chosenIds.some(function (id) { return !legal.some(function (u) { return u.id === id; }); }))
            return err('目標單位指定不正確（不符合效果條件）');
          ctx.chosenUnits = chosenIds.map(function (id) { return state.units[id]; });
          ctx.chosenUnit = ctx.chosenUnits[0] || null;
        }
      }
      // self cost first (with rollback if other costs fail)
      const snapshot = {
        hand: pl.hand.slice(), bonds: pl.bonds.map(function (b) {
          return { uid: b.uid, faceUp: b.faceUp }; }),
        retreat: pl.retreat.slice(), boundless: (pl.boundless || []).slice(),
        deck: pl.deck.slice(),
      };
      const cost = Object.assign({}, def.cost || {});
      if (cost.flipSelfBond) { bondEntry.faceUp = false; delete cost.flipSelfBond; }
      if (cost.sendSelfRetreat) {
        pl.hand = pl.hand.filter(function (u) { return u !== uid; });
        pl.retreat.push(uid); delete cost.sendSelfRetreat;
      }
      if (cost.sendSelfBoundless) {
        pl.hand = pl.hand.filter(function (u) { return u !== uid; });
        pl.boundless = pl.boundless || []; pl.boundless.push(uid);
        delete cost.sendSelfBoundless;
      }
      if (cost.selfDeckTop) {
        pl.hand = pl.hand.filter(function (u) { return u !== uid; });
        pl.deck.unshift(uid); delete cost.selfDeckTop;
      }
      const costErr = validateAndPayCost(state, pseudo, cost, action);
      if (costErr) {
        pl.hand = snapshot.hand; pl.bonds = snapshot.bonds;
        pl.retreat = snapshot.retreat; pl.boundless = snapshot.boundless;
        pl.deck = snapshot.deck;
        return err(costErr);
      }
      log(state, p, '發動' + (isBond ? '[絆]' : '[手]') + ' ' +
        (def.name_zh || def.name_en || ''), code);
      if (def.oncePerTurn) state.usedBondHand[onceKey] = onceKeyOf(state);
      applyEffect(state, pseudo, def, ctx);
      checkEmptyDeckDefeat(state);
      return ok();
    }

    case 'attack': {
      if (state.phase !== 'action' || p !== state.active) return err('不在行動階段');
      const atk = state.units[action.attackerId], def = state.units[action.targetId];
      if (!atk || atk.owner !== p || !def || def.owner === p) return err('攻擊/防禦單位不正確');
      if (atk.tapped) return err('攻擊單位已橫置');
      const dist = attackDistance(atk, def);
      if (!rangeIncludes(effectiveRange(state, atk), dist) &&
          !canAttackBackLineAura(state, atk, def))
        return err('射程不足：距離' + dist + '，射程' + (effectiveRange(state, atk) || '-'));
      if (cannotBeAttacked(state, def, atk)) return err('該單位不可被攻擊（常駐效果）');
      if (!def.isMC && cannotAttackNonMC(state, atk))
        return err('此單位不可攻擊非主人公敵方（常駐效果）');
      // 13.5.1.3.2：先攻第一回合不可攻擊（後攻第一回合可攻擊）。
      if (state.turn === 1 && p === state.firstPlayer) return err('先攻第一回合不可攻擊');
      atk.tapped = true;
      atk.attackedTurnKey = onceKeyOf(state);
      const combat = {
        attackerId: atk.id, defenderId: def.id, attackerPlayer: p, defenderPlayer: 1 - p,
        stage: 'critical', critical: false, criticalBonus: 0, evaded: false,
        atkSupportUid: null, defSupportUid: null, atkSupportBonus: 0, defSupportBonus: 0,
        atkSupportOk: false, defSupportOk: false, combatPowerBonus: {},
        noCritical: false,
        noEvade: !!(atk.cannotEvadeExpiresAfterPlayer != null && !atk.cannotEvadeNonMCOnly &&
          (atk.cannotEvadeTargetCostMax == null ||
           unitDeployCost(state, def) <= atk.cannotEvadeTargetCostMax) &&
          (!atk.cannotEvadeAffinity ||
           affinitiesOf(state, def).includes(atk.cannotEvadeAffinity))),
        noEvadeNonMC: !!(atk.cannotEvadeExpiresAfterPlayer != null && atk.cannotEvadeNonMCOnly),
        orbBreak: atk.orbBreakAmount || 1,
      };
      state.pendingCombat = combat; state.phase = 'combat';
      log(state, p, unitName(state, atk) + ' 攻擊 ' + unitName(state, def) + '！', codeOf(state, topUid(atk)));
      // support flips
      [['atk', atk, p], ['def', def, 1 - p]].forEach(function (triple) {
        const side = triple[0], unit = triple[1], owner = triple[2];
        const uid = takeTop(state, owner);
        state.players[owner].support = uid;
        combat[side + 'SupportUid'] = uid;
        if (!uid) { log(state, owner, '無支援卡（牌組與退避皆空）。'); return; }
        const sc = cardOf(state, uid);
        const supportFailByFilter = effectsFor(state, codeOf(state, topUid(unit)))
          .some(function (d) {
            if (d.trigger !== 'aura' || !d.effect ||
                d.effect.type !== 'supportFailFilter') return false;
            if (!conditionOk(state, unit, d.condition, null)) return false;
            const f = d.effect;
            if (f.affinity && cardAffinitiesOf(state, sc).includes(f.affinity)) return true;
            if (f.unitNameAny && namesIntersect(cardUnitNames(state, sc), f.unitNameAny)) return true;
            if (f.nonUnitNameAny &&
                !namesIntersect(cardUnitNames(state, sc), f.nonUnitNameAny)) return true;
            return false;
          });
        const supportAlwaysOk = effectsFor(state, codeOf(state, topUid(unit)))
          .some(function (d) {
            return (d.trigger === 'spec' || d.trigger === 'aura') && d.effect &&
              d.effect.type === 'supportSuccessName' &&
              cardUnitNames(state, sc).includes(d.effect.unitName);
          });
        if (!supportAlwaysOk &&
            (unit.supportFailExpiresAfterPlayer != null || supportFailByFilter ||
            namesIntersect(cardUnitNames(state, sc), unitNamesOf(state, unit)))) {
          // 18.3.1.4.1.1：支援失敗的卡立即進退避區（不留在支援區到戰後）。
          state.players[owner].support = null;
          state.players[owner].retreat.push(uid);
          log(state, owner, '支援翻牌：' + cardName(state, uid) + ' 與單位同角色，支援失敗，立即進退避區。', sc.code);
          triggerEffects(state, unit, 'onSupportFail', { supportCard: sc, combat });
          unitsOf(state, 1 - owner).slice().forEach(function (u) {
            triggerEffects(state, u, 'onEnemySupportFail',
              { supportCard: sc, combat, targetUnit: unit });
          });
        } else {
          combat[side + 'SupportOk'] = true;
          combat[side + 'SupportBonus'] = num(sc.support) + (unit.manualSupport || 0); // 支援力 X（null）以 0 計；含手動支援力修正
          unitsOf(state, owner).forEach(function (src) {
            effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
              if (d.trigger !== 'aura' || !d.effect ||
                  d.effect.type !== 'supportValueAura') return;
              if (d.effect.selfOnly) { if (src.id !== unit.id) return; }
              else if (src.id === unit.id) return;
              if (!conditionOk(state, src, d.condition, null)) return;
              if (d.effect.affinity &&
                  !cardAffinitiesOf(state, sc).includes(d.effect.affinity)) return;
              if (d.effect.symbol &&
                  !cardSymbolsOf(state, sc).includes(d.effect.symbol)) return;
              combat[side + 'SupportBonus'] += d.effect.amount || 0;
              log(state, owner, '[' + (d.name_zh || d.name_en) + '] 支援力+' +
                (d.effect.amount || 0) + '。', codeOf(state, topUid(src)));
            });
          });
          log(state, owner, '支援成功：' + cardName(state, uid) + '，支援力+' + num(sc.support) +
            (unit.manualSupport ? '（含手動修正' + (unit.manualSupport > 0 ? '+' : '') + unit.manualSupport + '）' : '') + '。', sc.code);
          // support-success effects defined on the support card itself
          const suppNullified = unitsOf(state, 1 - owner).some(function (src) {
            return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
              return d.trigger === 'aura' && d.effect &&
                d.effect.type === 'supportSkillNullify' &&
                conditionOk(state, src, d.condition, null);
            });
          });
          if (suppNullified) log(state, owner, '支援技能被失效。', sc.code);
          effectsFor(state, sc.code).filter(function (d) {
            return d.trigger === 'onSupportSuccess' && !suppNullified; })
            .forEach(function (d) {
              // temporary pseudo-unit so applyEffect can log/owner correctly
              const pseudo = { id: 'support-' + uid, owner, stack: [uid], row: unit.row, tapped: false, tempPower: 0 };
              const ctx = { combatPowerBonus: combat.combatPowerBonus, combat, supportedUnit: unit, targetUnit: side === 'atk' ? def : atk, supportSide: side === 'atk' ? 'attack' : 'defense', sourceCode: sc.code, supportUid: uid };
              if (!conditionOk(state, pseudo, d.condition, ctx)) return;
              if (d.oncePerTurn) {
                unit.usedEffects = unit.usedEffects || {};
                const key = 'supp:' + d.id;
                if (unit.usedEffects[key] === onceKeyOf(state)) return;
                unit.usedEffects[key] = onceKeyOf(state);
              }
              // 費用/選目標紋章（phase4-A）：排待選，確認才付費用結算
              if (isChooseTarget(d)) {
                if (isCardTarget(d)) {
                  const cands = legalTargetCards(state, pseudo, d);
                  if (!cands.length) return;
                  queueChoice(state, {
                    player: owner, kind: 'effectTargetCard',
                    optional: !!d.optional, sourceCode: sc.code,
                    label: '[' + (d.name_zh || d.name_en || '紋章') + '] 選1張卡',
                    candidateUids: cands, def: d, srcUnit: pseudo, ctx,
                  });
                } else {
                  const cands = legalTargetUnits(state, pseudo, d);
                  if (!cands.length) return;
                  queueChoice(state, {
                    player: owner, kind: 'effectTargetUnit',
                    optional: !!d.optional, sourceCode: sc.code,
                    label: '[' + (d.name_zh || d.name_en || '紋章') + '] 選1名單位',
                    candidateUnitIds: cands.map(function (u) { return u.id; }),
                    def: d, srcUnit: pseudo, ctx,
                  });
                }
                return;
              }
              if (d.cost || d.optional) {
                if (d.cost && !canPayCost(state, pseudo, d.cost)) return;
                queueChoice(state, {
                  player: owner, kind: 'optionalEffect', optional: true,
                  sourceCode: sc.code,
                  label: '[' + (d.name_zh || d.name_en || '紋章') + '] 是否發動' +
                    (d.cost ? '（支付費用）' : ''),
                  def: d, srcUnit: pseudo, ctx,
                });
                return;
              }
              applyEffect(state, pseudo, d, ctx);
            });
        }
      });
      applyAuraCombatFlags(state, combat, atk, def);
      if (combat.atkSupportOk) triggerEffects(state, atk, 'onSupported', {
        combatPowerBonus: combat.combatPowerBonus, combat, targetUnit: def,
        supportCard: cardOf(state, combat.atkSupportUid) });
      if (combat.defSupportOk) triggerEffects(state, def, 'onSupported', {
        combatPowerBonus: combat.combatPowerBonus, combat, targetUnit: atk,
        supportCard: cardOf(state, combat.defSupportUid) });
      triggerEffects(state, atk, 'onAttack', {
        combatPowerBonus: combat.combatPowerBonus, combat, targetUnit: def,
        supportCard: combat.atkSupportOk ? cardOf(state, combat.atkSupportUid) : null,
      });
      triggerEffects(state, def, 'onDefense', {
        combatPowerBonus: combat.combatPowerBonus, combat, targetUnit: atk,
        supportCard: combat.defSupportOk ? cardOf(state, combat.defSupportUid) : null,
      });
      if (def.isMC) {
        unitsOf(state, 1 - p).slice().forEach(function (u) {
          if (u.id !== def.id) triggerEffects(state, u, 'onMcAttacked', {
            combatPowerBonus: combat.combatPowerBonus, combat, targetUnit: atk,
          });
        });
      }
      unitsOf(state, 1 - p).slice().forEach(function (u) {
        if (u.id !== def.id) triggerEffects(state, u, 'onAllyAttacked', {
          combatPowerBonus: combat.combatPowerBonus, combat,
          targetUnit: atk, defendingUnit: def,
        });
      });
      if (def.isMC) scanZoneTriggers(state, 1 - p, 'hand', 'handOnMcAttacked', {
        attackerUnit: atk, defendingUnit: def, combat });
      unitsOf(state, p).slice().forEach(function (u) {
        if (u.id !== atk.id) triggerEffects(state, u, 'onAllyAttack', {
          combatPowerBonus: combat.combatPowerBonus, combat,
          attackerUnit: atk, defendingUnit: def, targetUnit: def,
        });
      });
      unitsOf(state, 1 - p).slice().forEach(function (u) {
        if (u.id !== def.id) triggerEffects(state, u, 'onEnemyAttack', {
          combatPowerBonus: combat.combatPowerBonus, combat,
          attackerUnit: atk, defendingUnit: def, targetUnit: atk,
        });
      });
      log(state, null, '目前戰鬥力：攻擊方' + combatPower(state, 'atk') + ' vs 防禦方' + combatPower(state, 'def') + '。攻擊方可宣告必殺攻擊。');
      return ok();
    }

    case 'critical': {
      const c = state.pendingCombat;
      if (!c || c.stage !== 'critical' || p !== c.attackerPlayer) return err('不在必殺攻擊宣告時機');
      if (action.uid) {
        if (c.noCritical) return err('本次戰鬥不可必殺攻擊（奇蹟紋章等效果）');
        const atk = state.units[c.attackerId], pl = state.players[p], i = pl.hand.indexOf(action.uid);
        if (i < 0) return err('手牌中沒有這張卡');
        if (!namesIntersect(cardUnitNames(state, cardOf(state, action.uid)), unitNamesOf(state, atk)))
          return err('必殺攻擊需棄1張與攻擊單位同角色的手牌');
        // 18.4.1.2.1.3：攻擊單位戰鬥力 0 以下不可宣告必殺攻擊。
        if (combatPower(state, 'atk') <= 0) return err('攻擊單位戰鬥力0以下，不可宣告必殺攻擊');
        pl.hand.splice(i, 1); pl.retreat.push(action.uid);
        // 18.4.1.2.1.1：把「此時點戰鬥力」（含已加算支援力）固定加算，非即時翻倍；
        // 之後戰鬥力再變動不跟著翻倍。手牌張數修正例外（18.4.1.2.1.1.1）：
        // 費用牌已先棄掉，此時 combatPower 以棄牌後手牌張數計算光環，正是條文要求。
        let critMult = 2;
        unitsOf(state, p).forEach(function (src) {
          if (src.id !== atk.id) return;
          effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
            if (d.trigger === 'aura' && d.effect &&
                d.effect.type === 'criticalMultiplier' &&
                conditionOk(state, src, d.condition, null))
              critMult = Math.max(critMult, d.effect.multiplier || 2);
          });
        });
        c.criticalBonus = combatPower(state, 'atk') * (critMult - 1);
        c.critical = true;
        log(state, p, '必殺攻擊！棄' + cardName(state, action.uid) + '，戰鬥力+' + c.criticalBonus + '（合計' + combatPower(state, 'atk') + '）。', codeOf(state, action.uid));
        triggerEffects(state, atk, 'onCritical', { combat: c });
        unitsOf(state, c.attackerPlayer).slice().forEach(function (u) {
          if (u.id !== atk.id) triggerEffects(state, u, 'onAllyCritical',
            { combat: c, attackerUnit: atk });
        });
      } else log(state, p, '不宣告必殺攻擊。');
      c.stage = 'evade';
      log(state, null, '防禦方可宣告神速迴避。');
      return ok();
    }

    case 'evade': {
      const c = state.pendingCombat;
      if (!c || c.stage !== 'evade' || p !== c.defenderPlayer) return err('不在神速迴避宣告時機');
      if (action.uid) {
        const defUnit = state.units[c.defenderId];
        if (c.noEvade || (c.noEvadeNonMC && defUnit && !defUnit.isMC) ||
            (c.noEvadeAffinity && defUnit &&
             affinitiesOf(state, defUnit).includes(c.noEvadeAffinity)))
          return err('本次戰鬥不可迴避（神射紋章等效果）');
        const def = defUnit, pl = state.players[p], i = pl.hand.indexOf(action.uid);
        if (i < 0) return err('手牌中沒有這張卡');
        if (!namesIntersect(cardUnitNames(state, cardOf(state, action.uid)), unitNamesOf(state, def)))
          return err('神速迴避需棄1張與防禦單位同角色的手牌');
        pl.hand.splice(i, 1); pl.retreat.push(action.uid); c.evaded = true;
        triggerEffects(state, def, 'onEvade', { combat: c });
        log(state, p, '神速迴避！棄' + cardName(state, action.uid) + '，迴避擊破。', codeOf(state, action.uid));
      }
      return resolveCombat(state);
    }

    case 'endTurn': {
      if ((state.phase !== 'action' && state.phase !== 'deploy') || p !== state.active) return err('現在不能結束回合');
      // [自] 回合結束時效果先觸發；有待選（可選支付等）時延後切換回合，選完才 finishEndTurn。
      unitsOf(state, p).slice().forEach(function (u) { triggerEffects(state, u, 'onTurnEnd', {}); });
      unitsOf(state, 1 - p).slice().forEach(function (u) { triggerEffects(state, u, 'onOpponentTurnEnd', {}); });
      [p, 1 - p].forEach(function (q) {
        unitsOf(state, q).slice().forEach(function (u) { triggerEffects(state, u, 'onEitherTurnEnd', {}); });
      });
      if (state.pendingChoice) { state.pendingEndTurn = p; return ok(); }
      finishEndTurn(state, p);
      return ok();
    }

    case 'surrender': {
      state.winner = 1 - p; state.phase = 'ended';
      log(state, p, state.players[p].name + ' 投降。');
      return ok();
    }

    case 'manual': return manual(state, action);
    default: return err('未知動作 ' + action.type);
  }
}

function combatPower(state, side) {
  const c0 = state.pendingCombat;
  if (side === 'def' && c0) {
    const defU = state.units[c0.defenderId];
    const atkU = state.units[c0.attackerId];
    if (defU && defU.tempDefensePower &&
        (!defU.tempDefenseNonMCOnly || (atkU && !atkU.isMC))) {
      return combatPowerBase(state, side) + defU.tempDefensePower;
    }
  }
  return combatPowerBase(state, side);
}
function combatPowerBase(state, side) {
  const c = state.pendingCombat; if (!c) return 0;
  const unit = state.units[side === 'atk' ? c.attackerId : c.defenderId];
  if (!unit) return 0;
  let v = unitPower(state, unit) + (side === 'atk' ? c.atkSupportBonus : c.defSupportBonus) + (c.combatPowerBonus[unit.id] || 0);
  if (side === 'atk' && c.critical) v += (c.criticalBonus || 0); // 必殺快照加算，非即時翻倍
  return v;
}

/* 常駐保護（phase4-A 擴充）：來源可以是防禦單位自身，或同側其他單位的
   光環（target: otherAllies/allAllies/namedAlly/mainCharacter/self）。
   effect 可帶 defenderDeployCostMax（被保護單位費用上限）、attackerRow、
   attackerDeployCostMax、attackerAffinity（僅該屬性攻擊者受限）。 */
function auraProtection(state, defender, attacker, type) {
  return unitsOf(state, defender.owner).some(function (src) {
    return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
      if (d.trigger !== 'aura' || !d.effect || d.effect.type !== type) return false;
      const t = d.target || 'self';
      if (t === 'self' && src.id !== defender.id) return false;
      if (t === 'otherAllies' && src.id === defender.id) return false;
      if (t === 'mainCharacter' && !defender.isMC) return false;
      if (t === 'namedAlly' && !(d.targetFilter &&
          unitNamesOf(state, defender).includes(d.targetFilter.unitName))) return false;
      if (['self', 'otherAllies', 'allAllies', 'mainCharacter', 'namedAlly'].indexOf(t) < 0) return false;
      if (d.targetFilter && t !== 'namedAlly' &&
          !unitMatchesFilter(state, src, defender, d.targetFilter)) return false;
      if (!conditionOk(state, src, d.condition, { targetUnit: attacker })) return false;
      if (d.effect.attackerAffinityAny && !(attacker &&
          d.effect.attackerAffinityAny.some(function (a) {
            return affinitiesOf(state, attacker).includes(a); }))) return false;
      if (d.effect.attackerNotMC && (!attacker || attacker.isMC)) return false;
      if (d.effect.defenderAffinity && !affinitiesOf(state, defender).includes(d.effect.defenderAffinity)) return false;
      if (d.effect.defenderDeployCostMax != null) {
        const dc = unitDeployCost(state, defender);
        if (dc == null || dc > d.effect.defenderDeployCostMax) return false;
      }
      if (d.effect.attackerDeployCostMax != null) {
        const dc = attacker ? unitDeployCost(state, attacker) : null;
        if (dc == null || dc > d.effect.attackerDeployCostMax) return false;
      }
      if (d.effect.attackerDeployCostMin != null) {
        const dc = attacker ? unitDeployCost(state, attacker) : null;
        if (dc == null || dc < d.effect.attackerDeployCostMin) return false;
      }
      if (d.effect.attackerRow && (!attacker || attacker.row !== d.effect.attackerRow)) return false;
      if (d.effect.attackerAffinity &&
          !(attacker && affinitiesOf(state, attacker).includes(d.effect.attackerAffinity))) return false;
      return true;
    });
  });
}
function isImmuneToDestroy(state, defender, attacker) {
  return auraProtection(state, defender, attacker, 'immuneDestroy');
}
function cannotBeAttacked(state, defender, attacker) {
  return auraProtection(state, defender, attacker, 'cannotBeAttacked');
}
/* 攻擊單位常駐戰鬥修正（CONT 破寶玉數/不可迴避/後衛攻擊/不可必殺）與
   防禦單位不可迴避常駐；supportCard 供「被 X 支援時」條件。 */
function applyAuraCombatFlags(state, combat, atk, def) {
  const atkCtx = { targetUnit: def,
    supportCard: combat.atkSupportOk ? cardOf(state, combat.atkSupportUid) : null };
  effectsFor(state, codeOf(state, topUid(atk))).forEach(function (d) {
    if (d.trigger !== 'aura' || !d.effect) return;
    if (!conditionOk(state, atk, d.condition, atkCtx)) return;
    if (d.effect.type === 'orbBreak')
      combat.orbBreak = Math.max(combat.orbBreak || 1, d.effect.amount || 2);
    if (d.effect.type === 'noEvade') combat.noEvade = true;
    if (d.effect.type === 'noEvadeNonMC') combat.noEvadeNonMC = true;
    if (d.effect.type === 'cannotCritical') combat.noCritical = true;
  });
  if (atk.cannotCriticalExpiresAfterPlayer != null) combat.noCritical = true;
  if (atk.noEvadeAffinityExpiresAfterPlayer != null && atk.noEvadeAffinity)
    combat.noEvadeAffinity = atk.noEvadeAffinity;
  const anti = atk.tempAntiAffinity;
  if (anti && affinitiesOf(state, def).includes(anti.affinity)) {
    combat.combatPowerBonus[atk.id] =
      (combat.combatPowerBonus[atk.id] || 0) + (anti.amount || 30);
  }
  effectsFor(state, codeOf(state, topUid(atk))).forEach(function (d) {
    if (d.trigger === 'aura' && d.effect && d.effect.type === 'antiAffinity' &&
        conditionOk(state, atk, d.condition, atkCtx) &&
        affinitiesOf(state, def).includes(d.effect.affinity)) {
      combat.combatPowerBonus[atk.id] =
        (combat.combatPowerBonus[atk.id] || 0) + (d.effect.amount || 30);
    }
  });
  const defCtx = { targetUnit: atk,
    supportCard: combat.defSupportOk ? cardOf(state, combat.defSupportUid) : null };
  effectsFor(state, codeOf(state, topUid(def))).forEach(function (d) {
    if (d.trigger !== 'aura' || !d.effect) return;
    if (!conditionOk(state, def, d.condition, defCtx)) return;
    if (d.effect.type === 'cannotEvadeSelf') combat.noEvade = true;
    if (d.effect.type === 'noCritical') combat.noCritical = true;
  });
  if (def.cannotEvadeSelfExpiresAfterPlayer != null) combat.noEvade = true;
}
function canAttackBackLineAura(state, unit, defender) {
  if (unit.canAttackBackLineExpiresAfterPlayer != null) {
    if (unit.canAttackAnyRange) return true;
    if (unit.canAttackBackLineAffinity && !(defender &&
        affinitiesOf(state, defender).includes(unit.canAttackBackLineAffinity)))
      return false;
    return !!(defender && defender.row === 'rearguard');
  }
  return effectsFor(state, codeOf(state, topUid(unit))).some(function (d) {
    if (!(d.trigger === 'aura' && d.effect &&
          d.effect.type === 'canAttackBackLine' &&
          conditionOk(state, unit, d.condition, null))) return false;
    if (d.effect.affinity && !(defender &&
        affinitiesOf(state, defender).includes(d.effect.affinity))) return false;
    if (d.effect.anyRange) return true;
    return !!(defender && defender.row === 'rearguard');
  });
}
function cannotAttackNonMC(state, unit) {
  return effectsFor(state, codeOf(state, topUid(unit))).some(function (d) {
    return d.trigger === 'aura' && d.effect &&
      d.effect.type === 'cannotAttackNonMC' &&
      conditionOk(state, unit, d.condition, null);
  });
}
function resolveCombat(state) {
  const c = state.pendingCombat;
  const atk = state.units[c.attackerId], def = state.units[c.defenderId];
  const ap = combatPower(state, 'atk'), dp = combatPower(state, 'def');
  log(state, null, '戰鬥結算：' + ap + ' vs ' + dp + (c.evaded ? '（已迴避）' : '') + '。');
  let destroyed = false;
  if (!c.evaded && def && ap >= dp && (c.defImmune || isImmuneToDestroy(state, def, atk))) {
    log(state, null, unitName(state, def) + ' 不可被破壞（常駐效果），未被擊破。');
  } else if (!c.evaded && def && ap >= dp) {
    destroyed = true;
    const wasMC = def.isMC;
    const result = destroyUnit(state, def, atk, false, c.orbBreak || 1);
    if (result === 'orb') {
      unitsOf(state, c.defenderPlayer).slice().forEach(function (u) {
        triggerEffects(state, u, 'onOrbDestroyed', {});
      });
    } // onEnemyDestroyed 由 destroyUnit 統一觸發（避免重複）
    if (atk && state.units[atk.id]) {
      // 破寶玉（主人公留場）只觸發「擊破主人公」型定義；一般「擊破敵方單位」
      // 定義須真的破壞單位才觸發（先前破寶玉也誤觸發，已修正）。
      effectsFor(state, codeOf(state, topUid(atk)))
        .filter(function (d) { return d.trigger === 'onDestroyEnemy'; })
        .forEach(function (d) {
          const mcOrb = wasMC && result === 'orb';
          if (mcOrb && !(d.condition && d.condition.targetIsMC)) return;
          if (!mcOrb && d.condition && d.condition.targetIsMC && !wasMC) return;
          // reuse triggerEffects machinery for this single def via a temp filter:
          const saved = state.effects[codeOf(state, topUid(atk))];
          state.effects[codeOf(state, topUid(atk))] = [d];
          triggerEffects(state, atk, 'onDestroyEnemy', { targetUnit: def, supportCard: c.atkSupportOk ? cardOf(state, c.atkSupportUid) : null });
          state.effects[codeOf(state, topUid(atk))] = saved;
        });
    }
    if (destroyed && atk && state.units[atk.id]) {
      unitsOf(state, c.attackerPlayer).slice().forEach(function (u) {
        if (u.id !== atk.id) triggerEffects(state, u, 'onAllyAttackDestroy', {
          attackerUnit: atk, destroyedUnit: def,
        });
      });
    }
  } else if (!c.evaded) log(state, null, '戰鬥力不足，未能擊破。');
  if (atk && state.units[atk.id]) {
    unitsOf(state, c.attackerPlayer).slice().forEach(function (u) {
      if (u.id !== atk.id) triggerEffects(state, u, 'onAllyAttackEnd', {
        attackerUnit: atk,
      });
    });
  }
  // support cards to retreat（忍術/幻影/抵抗紋章：支援卡改為登場）
  [c.attackerPlayer, c.defenderPlayer].forEach(function (owner) {
    const pl = state.players[owner];
    if (!pl.support) return;
    const uid = pl.support; pl.support = null;
    const eds = c.endDeploySupport;
    const supported = owner === c.attackerPlayer ? atk : def;
    const supportedDestroyed = !supported || !state.units[supported.id] ||
      (owner === c.defenderPlayer && destroyed && !c.evaded);
    if (eds && eds.player === owner && eds.uid === uid && eds.toHand &&
        (!eds.onlyIfSupportedDestroyed || supportedDestroyed)) {
      pl.hand.push(uid);
      log(state, owner, '支援卡加入手牌：' + cardName(state, uid) + '。', codeOf(state, uid));
    } else if (eds && eds.player === owner && eds.uid === uid &&
        eds.toBondFaceDown && (eds.minBonds == null || pl.bonds.length >= eds.minBonds)) {
      pl.bonds.push({ uid, faceUp: false });
      log(state, owner, '支援卡裏側放絆區：' + cardName(state, uid) + '。', codeOf(state, uid));
    } else if (eds && eds.player === owner && eds.uid === uid &&
        (!eds.onlyIfSupportedDestroyed || supportedDestroyed)) {
      let row = eds.row || null;
      if (eds.sameRowAsUnitName) {
        const anchor = unitsOf(state, owner).find(function (u) {
          return unitNamesOf(state, u).includes(eds.sameRowAsUnitName);
        });
        if (!anchor) { pl.retreat.push(uid); log(state, owner, '支援卡登場失敗（指定味方不在場），進入退避區。', codeOf(state, uid)); return; }
        row = anchor.row;
      }
      const unit = newUnit(state, owner, uid, row === 'rearguard' ? 'rearguard' : 'vanguard', false);
      if (eds.tapped) unit.tapped = true;
      log(state, owner, '支援卡登場：' + cardName(state, uid) +
        (row ? ' 至' + (unit.row === 'vanguard' ? '前衛' : '後衛') : '（請選擇前衛/後衛）') + '。', codeOf(state, uid));
      if (!row) queueChoice(state, {
        player: owner, kind: 'moveUnit', optional: true, sourceCode: codeOf(state, uid),
        deployRowChoice: true, label: '支援卡登場列選擇：「' + cardName(state, uid) + '」可移動至後衛（不發動＝留在前衛）',
        candidateUnitIds: [unit.id],
      });
      triggerEffects(state, unit, 'onDeploy', {});
      triggerAllyDeploy(state, unit);
      checkSameName(state, owner);
    } else {
      let disposition = null;
      const supportedOk = owner === c.attackerPlayer ? c.atkSupportOk : c.defSupportOk;
      if (supported && state.units[supported.id] && supportedOk) {
        effectsFor(state, codeOf(state, topUid(supported))).forEach(function (d) {
          if (disposition || d.trigger !== 'aura' || !d.effect) return;
          if (['supportToBond', 'supportToHand', 'supportToDeckTop']
            .indexOf(d.effect.type) < 0) return;
          if (d.effect.onlyCritical && !c.critical) return;
          if (d.effect.unitName &&
              !cardUnitNames(state, cardOf(state, uid)).includes(d.effect.unitName)) return;
          if (!conditionOk(state, supported, d.condition,
              { supportCard: cardOf(state, uid), combat: c })) return;
          disposition = { type: d.effect.type, name: d.name_zh || d.name_en,
            sourceCode: codeOf(state, topUid(supported)) };
        });
      }
      if (disposition) {
        queueChoice(state, {
          player: owner, kind: 'supportDisposition', optional: true,
          sourceCode: disposition.sourceCode,
          label: '[' + disposition.name + '] 可將支援卡「' + cardName(state, uid) +
            '」改放' + (disposition.type === 'supportToBond' ? '絆區' :
              disposition.type === 'supportToHand' ? '手牌' : '牌組頂') +
            '（不發動＝進退避區）',
          candidateUids: [uid], disposition: disposition.type,
        });
      } else {
        pl.retreat.push(uid);
      }
    }
  });
  if (atk && state.units[atk.id] && atk.destroyAfterAttack) {
    atk.destroyAfterAttack = false;
    log(state, c.attackerPlayer, unitName(state, atk) + ' 攻擊結束，破壞自身。');
    destroyUnit(state, atk, null, false);
  }
  log(state, null, '支援卡進入退避區。');
  state.pendingCombat = null;
  if (state.phase !== 'ended') state.phase = 'action';
  if (c.endMoveUnitId && state.units[c.endMoveUnitId] && state.phase !== 'ended') {
    queueChoice(state, {
      player: c.attackerPlayer, kind: 'moveUnit', optional: true, sourceCode: null,
      label: '戰鬥結束：可移動攻擊單位',
      candidateUnitIds: [c.endMoveUnitId],
    });
  }
  // [自] 攻擊結束時效果（Canto 類可選移動等）：戰鬥結算後觸發，待選會擋下後續行動。
  if (atk && state.units[atk.id] && state.phase !== 'ended')
    triggerEffects(state, atk, 'onAttackEnd', {});
  checkEmptyDeckDefeat(state);
  return ok([{ destroyed }]);
}

/* ---------- pending choice resolution ---------- */
/* 多目標待選（phase5）：effectTargetUnit/Card 依 def.targetCount 累積選擇。
   exact N 必選滿（候選不足時以已選結算）；upTo N / any 可隨時以不選結束，
   已選部分照常結算。費用只在第一次選擇時支付。 */
function choicePickLimits(def) {
  const tc = def && def.targetCount;
  if (tc === 'any') return { max: Infinity, exact: null };
  if (tc && typeof tc === 'object' && tc.upTo != null)
    return { max: tc.upTo, exact: null };
  if (typeof tc === 'number' && tc > 1) return { max: tc, exact: tc };
  return { max: 1, exact: 1 };
}
function requeueAccumulatedChoice(state, choice, extra) {
  const next = Object.assign({}, choice, extra);
  queueChoice(state, next);
  const q = state.pendingChoices.pop();
  state.pendingChoices.splice(1, 0, q);
}
/* 手動牌組搜尋（manualDeckSearch）：選擇者看自己牌組選卡，對手只從 log/prompt
   看到「搜尋牌組中/已選N張」，不露卡名卡圖（加入手牌/裏側絆時 log 不寫卡名）。
   結束（選滿/少選取消）一律以 state._rng 洗牌：P2P 雙方同種子+同 action 序列，
   RNG 消耗順序一致，洗牌結果雙方一致、不 desync。 */
const MANUAL_SEARCH_DEST_ZH = { hand: '手牌', bond: '絆區（表側）',
  bondFaceDown: '絆區（裏側）', retreat: '退避區', infinite: '無限區',
  deployVanguard: '前衛登場', deployRearguard: '後衛登場' };
function finishManualSearch(state, choice) {
  const pl = state.players[choice.player];
  shuffle(pl.deck, state._rng);
  log(state, choice.player, '（手動處理）搜尋牌組結束：已選' + (choice.picked || 0) +
    '張至' + (MANUAL_SEARCH_DEST_ZH[choice.destination] || '手牌') +
    '，牌組洗牌（剩' + pl.deck.length + '張）。', choice.sourceCode || null);
}
function resolveChoice(state, action) {
  const choice = state.pendingChoice;
  function applyThenSteps() {
    if (choice.thenSteps && choice.thenSteps.length && choice.srcUnit) {
      applyEffect(state, choice.srcUnit,
        Object.assign({}, choice.def,
          { effect: { type: 'composite', steps: choice.thenSteps } }),
        choice.ctx || {});
    }
  }
  if (!choice) return err('目前沒有待選擇的效果');
  if (action.player !== choice.player) return err('現在由對手選擇，請等待');
  const p = choice.player, pl = state.players[p];
  const hasUnit = !!action.unitId, hasUid = !!action.uid;
  if (!hasUnit && !hasUid) {
    if (!choice.optional) return err('此選擇不可取消，必須選1個');
    if (choice.kind === 'supportDisposition') {
      state.players[p].retreat.push(choice.candidateUids[0]);
      log(state, p, '支援卡進入退避區：' + cardName(state, choice.candidateUids[0]) + '。',
        codeOf(state, choice.candidateUids[0]));
    }
    if (choice.kind === 'lookTopRetreatRest') {
      choice.revealed.slice().reverse().forEach(function (u) {
        state.players[p].deck.unshift(u); });
    }
    if (choice.kind === 'revealTopPick') {
      (choice.revealed || []).forEach(function (uid) { pl.retreat.push(uid); });
    }
    if (choice.kind === 'recoverDestination') {
      const uid = choice.candidateUids[0];
      const i = pl.retreat.indexOf(uid);
      if (i >= 0) pl.retreat.splice(i, 1);
      pl.deck.push(uid);
      log(state, p, '「' + cardName(state, uid) + '」放牌組頂。', codeOf(state, uid));
    }
    if ((choice.kind === 'effectTargetUnit' || choice.kind === 'effectTargetCard') &&
        ((choice.accumulatedUnitIds || []).length ||
         (choice.accumulatedUids || []).length)) {
      if (choice.def.cost && !choice.costPaid) {
        const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action);
        if (costErr) return err(costErr);
      }
      const ctx = Object.assign({}, choice.ctx, {
        chosenUnit: (choice.accumulatedUnitIds || [])
          .map(function (id) { return state.units[id]; }).filter(Boolean)[0] || null,
        chosenUnits: (choice.accumulatedUnitIds || [])
          .map(function (id) { return state.units[id]; }).filter(Boolean),
        chosenUid: (choice.accumulatedUids || [])[0] || null,
        chosenUids: choice.accumulatedUids || [],
      });
      log(state, p, choice.label + '：已選' +
        (ctx.chosenUnits.length || ctx.chosenUids.length) + '個，結束選擇。',
        choice.sourceCode || null);
      applyEffect(state, choice.srcUnit, choice.def, ctx);
      applyThenSteps();
    } else if (choice.kind === 'manualDeckSearch') {
      finishManualSearch(state, choice); // 少選/取消：保留已選，照樣洗牌
    } else {
      log(state, p, '不發動：' + choice.label + '。', choice.sourceCode || null);
      applyThenSteps();
    }
  } else if (choice.kind === 'moveUnit' || choice.kind === 'keepUnit' ||
             choice.kind === 'effectTargetUnit') {
    if (!choice.candidateUnitIds || !choice.candidateUnitIds.includes(action.unitId))
      return err('選擇的單位不在合法候選中');
    const unit = state.units[action.unitId];
    if (!unit) return err('選擇的單位已不在場');
    if (choice.kind === 'moveUnit' && !choice.deployRowChoice &&
        unitsOf(state, unit.owner).some(function (src) {
          return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
            return d.trigger === 'aura' && d.effect &&
              d.effect.type === 'cannotBeMoved' &&
              (d.target !== 'self' || src.id === unit.id) &&
              conditionOk(state, src, d.condition, null);
          });
        })) {
      log(state, p, choice.label + '：不可被技能效果移動。');
    } else if (choice.kind === 'moveUnit') {
      unit.row = unit.row === 'vanguard' ? 'rearguard' : 'vanguard';
      if (!choice.deployRowChoice) {
        triggerEffects(state, unit, 'onMoved', { movedUnit: unit });
        unitsOf(state, unit.owner).slice().forEach(function (u) {
          if (u.id !== unit.id) triggerEffects(state, u, 'onAllyMoved', { movedUnit: unit });
        });
      }
      log(state, p, choice.label + '：' + unitName(state, unit) + ' 移動至' +
        (unit.row === 'vanguard' ? '前衛' : '後衛') + '。', choice.sourceCode || null);
      checkForcedMarch(state, unit.owner);
    } else if (choice.kind === 'keepUnit') {
      choice.candidateUnitIds.filter(function (id) { return id !== action.unitId; })
        .forEach(function (id) {
          const u = state.units[id]; if (!u) return;
          u.stack.forEach(function (uid) { state.players[u.owner].retreat.push(uid); });
          delete state.units[id];
        });
      log(state, p, '同名處理（9.2）：保留「' + unitName(state, unit) + '」，其餘進退避區。');
      checkForcedMarch(state, p);
    } else {
      const acc = (choice.accumulatedUnitIds || []).concat([action.unitId]);
      const lim = choicePickLimits(choice.def);
      const remaining = (choice.candidateUnitIds || []).filter(function (id) {
        return acc.indexOf(id) < 0 && state.units[id];
      });
      if (acc.length < lim.max && remaining.length) {
        if (choice.def.cost && !choice.costPaid) {
          const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action);
          if (costErr) return err(costErr);
        }
        requeueAccumulatedChoice(state, choice, {
          candidateUnitIds: remaining,
          accumulatedUnitIds: acc, costPaid: true,
          optional: lim.exact == null,
          label: (choice.baseLabel || choice.label) + '（已選' + acc.length +
            (lim.exact ? '/' + lim.exact : '') + '）',
          baseLabel: choice.baseLabel || choice.label,
        });
      } else {
        const units = acc.map(function (id) { return state.units[id]; })
          .filter(Boolean);
        const ctx = Object.assign({}, choice.ctx,
          { chosenUnit: units[0] || null, chosenUnits: units });
        if (choice.def.cost && !choice.costPaid) {
          const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action);
          if (costErr) return err(costErr);
        }
        applyEffect(state, choice.srcUnit, choice.def, ctx);
        applyThenSteps();
      }
    }
  } else if (choice.kind === 'discardHand' || choice.kind === 'handToBond' ||
             choice.kind === 'handToDeckTop' || choice.kind === 'retreatOwnTop' ||
             choice.kind === 'retreatOpponentTop' || choice.kind === 'effectTargetCard') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    if (choice.kind === 'discardHand') {
      const i = pl.hand.indexOf(action.uid);
      if (i < 0) return err('選擇的卡已不在手牌');
      pl.hand.splice(i, 1); pl.retreat.push(action.uid);
      log(state, p, choice.label + '：棄「' + cardName(state, action.uid) + '」。', choice.sourceCode || null);
    } else if (choice.kind === 'handToBond') {
      const i = pl.hand.indexOf(action.uid);
      if (i < 0) return err('選擇的卡已不在手牌');
      pl.hand.splice(i, 1); pl.bonds.push({ uid: action.uid, faceUp: true });
      log(state, p, choice.label + '：「' + cardName(state, action.uid) + '」放絆區（絆共' + pl.bonds.length + '）。', choice.sourceCode || null);
    } else if (choice.kind === 'handToDeckTop') {
      const i = pl.hand.indexOf(action.uid);
      if (i < 0) return err('選擇的卡已不在手牌');
      pl.hand.splice(i, 1); pl.deck.push(action.uid);
      log(state, p, choice.label + '：「' + cardName(state, action.uid) + '」放牌組頂。', choice.sourceCode || null);
      if (choice.remaining > 1 && pl.hand.length) {
        queueChoice(state, {
          player: p, kind: 'handToDeckTop', optional: false,
          sourceCode: choice.sourceCode, remaining: choice.remaining - 1,
          label: choice.label, candidateUids: pl.hand.slice(),
        });
        const q = state.pendingChoices.pop();
        state.pendingChoices.splice(1, 0, q);
      }
    } else if (choice.kind === 'retreatOwnTop') {
      const i = pl.deck.indexOf(action.uid);
      if (i < 0) return err('該卡已不在牌組');
      pl.deck.splice(i, 1); pl.retreat.push(action.uid);
      log(state, p, choice.label + '：送退避區。', choice.sourceCode || null);
    } else if (choice.kind === 'retreatOpponentTop') {
      const opp = state.players[1 - p];
      const i = opp.deck.indexOf(action.uid);
      if (i < 0) return err('該卡已不在對手牌組');
      opp.deck.splice(i, 1); opp.retreat.push(action.uid);
      log(state, p, choice.label + '：送退避區。', choice.sourceCode || null);
    } else {
      const acc = (choice.accumulatedUids || []).concat([action.uid]);
      const lim = choicePickLimits(choice.def);
      const distinct = choice.def.targetFilter &&
        choice.def.targetFilter.distinctUnitNames;
      const accNames = acc.map(function (u) { return cardOf(state, u).unit; });
      const remaining = (choice.candidateUids || []).filter(function (uid) {
        if (acc.indexOf(uid) >= 0) return false;
        if (distinct && accNames.includes(cardOf(state, uid).unit)) return false;
        return true;
      });
      if (acc.length < lim.max && remaining.length) {
        if (choice.def.cost && !choice.costPaid) {
          const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action);
          if (costErr) return err(costErr);
        }
        requeueAccumulatedChoice(state, choice, {
          candidateUids: remaining,
          accumulatedUids: acc, costPaid: true,
          optional: lim.exact == null,
          label: (choice.baseLabel || choice.label) + '（已選' + acc.length +
            (lim.exact ? '/' + lim.exact : '') + '）',
          baseLabel: choice.baseLabel || choice.label,
        });
      } else {
        const ctx = Object.assign({}, choice.ctx,
          { chosenUid: acc[0] || null, chosenUids: acc,
            chosenRow: action.targetRow });
        if (choice.def.cost && !choice.costPaid) {
          const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action);
          if (costErr) return err(costErr);
        }
        applyEffect(state, choice.srcUnit, choice.def, ctx);
        applyThenSteps();
      }
    }
  } else if (choice.kind === 'flipOrb' || choice.kind === 'lookAtOrb' ||
             choice.kind === 'destroyOrb') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的寶玉不在合法候選中');
    const orbOwner = choice.orbOwner != null ? choice.orbOwner : p;
    const opl = state.players[orbOwner];
    if (choice.kind === 'lookAtOrb') {
      log(state, p, choice.label + '：' + cardName(state, action.uid) + '。', codeOf(state, action.uid));
    } else if (choice.kind === 'flipOrb') {
      const o = opl.orbs.find(function (x) { return orbUid(x) === action.uid; });
      if (!o) return err('選擇的寶玉已不在寶玉區');
      const idx = opl.orbs.indexOf(o);
      const cur = orbFaceUp(o);
      const next = choice.flipTo === 'up' ? true : choice.flipTo === 'down' ? false : !cur;
      opl.orbs[idx] = { uid: action.uid, faceUp: next };
      log(state, p, choice.label + '：「' + cardName(state, action.uid) + '」翻為' + (next ? '表側' : '裏側') + '。', choice.sourceCode || null);
    } else {
      const i = opl.orbs.findIndex(function (x) { return orbUid(x) === action.uid; });
      if (i < 0) return err('選擇的寶玉已不在寶玉區');
      opl.orbs.splice(i, 1); opl.hand.push(action.uid);
      log(state, p, choice.label + '：破壞「' + cardName(state, action.uid) + '」加入手牌（剩' + opl.orbs.length + '）。', choice.sourceCode || null);
      unitsOf(state, orbOwner).slice().forEach(function (u) { triggerEffects(state, u, 'onOrbDestroyed', {}); });
    }
  } else if (choice.kind === 'recoverDestination') {
    const uid = choice.candidateUids[0];
    const i = pl.retreat.indexOf(uid);
    if (i >= 0) pl.retreat.splice(i, 1);
    pl.hand.push(uid);
    log(state, p, '「' + cardName(state, uid) + '」加入手牌。', codeOf(state, uid));
  } else if (choice.kind === 'chooseAreaDestroy') {
    const row = action.uid === 'back' ? 'rearguard' : 'vanguard';
    [0, 1].forEach(function (side) {
      unitsOf(state, side).slice().forEach(function (u) {
        if (u.row === row && !u.isMC) destroyUnit(state, u, null, false);
      });
    });
    log(state, p, choice.label + '：' + (row === 'vanguard' ? '前衛' : '後衛') +
      '非主人公單位全破壞。', choice.sourceCode || null);
  } else if (choice.kind === 'revealTopPick') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    (choice.revealed || []).forEach(function (uid) {
      if (uid === action.uid) pl.hand.push(uid);
      else pl.retreat.push(uid);
    });
    log(state, p, '「' + cardName(state, action.uid) +
      '」加入手牌，其餘公開卡送退避區。', codeOf(state, action.uid));
  } else if (choice.kind === 'lookTopRetreatRest') {
    if (!choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    state.players[p].retreat.push(action.uid);
    choice.revealed.filter(function (u) { return u !== action.uid; })
      .reverse().forEach(function (u) { state.players[p].deck.unshift(u); });
    log(state, p, choice.label + '：「' + cardName(state, action.uid) + '」送退避區。',
      codeOf(state, action.uid));
  } else if (choice.kind === 'supportDisposition') {
    const uid2 = choice.candidateUids[0];
    if (choice.disposition === 'supportToBond')
      state.players[p].bonds.push({ uid: uid2, faceUp: true });
    else if (choice.disposition === 'supportToHand') state.players[p].hand.push(uid2);
    else state.players[p].deck.unshift(uid2);
    log(state, p, choice.label + '：已改放。', codeOf(state, uid2));
  } else if (choice.kind === 'revealOpponentHand') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    log(state, p, choice.label + '：公開「' + cardName(state, action.uid) + '」。',
      codeOf(state, action.uid));
  } else if (choice.kind === 'manualDeckSearch') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在牌組候選中');
    const di = pl.deck.indexOf(action.uid);
    if (di < 0) return err('選擇的卡已不在牌組');
    pl.deck.splice(di, 1);
    const dest = choice.destination || 'hand';
    const picked = (choice.picked || 0) + 1;
    if (dest === 'bond' || dest === 'bondFaceDown') {
      const faceUp = dest === 'bond';
      pl.bonds.push({ uid: action.uid, faceUp });
      log(state, p, '（手動處理）搜尋牌組：已選' + picked + '張' +
        (faceUp ? '「' + cardName(state, action.uid) + '」放絆區（表側）。' : '放絆區（裏側，不露卡名）。'),
        choice.sourceCode || null);
    } else if (dest === 'retreat' || dest === 'infinite') {
      pl[dest].push(action.uid);
      log(state, p, '（手動處理）搜尋牌組：已選' + picked + '張「' +
        cardName(state, action.uid) + '」至' + MANUAL_SEARCH_DEST_ZH[dest] + '。',
        choice.sourceCode || null);
    } else if (dest === 'deployVanguard' || dest === 'deployRearguard') {
      const row = dest === 'deployRearguard' ? 'rearguard' : 'vanguard';
      const unit = newUnit(state, p, action.uid, row, false);
      log(state, p, '（手動處理）搜尋牌組：已選' + picked + '張「' +
        cardName(state, action.uid) + '」登場（' + (row === 'vanguard' ? '前衛' : '後衛') + '）。',
        choice.sourceCode || null);
      triggerEffects(state, unit, 'onDeploy', {});
      triggerAllyDeploy(state, unit);
      checkSameName(state, p);
    } else { // hand：隱藏資訊，log 只寫張數
      pl.hand.push(action.uid);
      log(state, p, '（手動處理）搜尋牌組：已選' + picked + '張加入手牌（不露卡名）。',
        choice.sourceCode || null);
    }
    const remaining = (choice.remaining || 1) - 1;
    if (remaining > 0 && pl.deck.length) {
      queueChoice(state, {
        player: p, kind: 'manualDeckSearch', optional: true,
        sourceCode: choice.sourceCode, remaining, picked, destination: dest,
        label: '（手動處理）搜尋牌組中（已選' + picked + '張，還可選' + remaining + '張至' +
          (MANUAL_SEARCH_DEST_ZH[dest] || '手牌') + '）',
        candidateUids: pl.deck.slice(),
      });
      const q = state.pendingChoices.pop();
      state.pendingChoices.splice(1, 0, q);
    } else {
      finishManualSearch(state, Object.assign({}, choice, { picked }));
    }
  } else if (choice.kind === 'discardHandMulti') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    const i = pl.hand.indexOf(action.uid);
    if (i < 0) return err('選擇的卡已不在手牌');
    pl.hand.splice(i, 1); pl.retreat.push(action.uid);
    log(state, p, choice.label + '：棄「' + cardName(state, action.uid) + '」。', choice.sourceCode || null);
    if (choice.remaining > 1 && pl.hand.length) {
      queueChoice(state, {
        player: p, kind: 'discardHandMulti', optional: false,
        sourceCode: choice.sourceCode, remaining: choice.remaining - 1,
        label: choice.label, candidateUids: pl.hand.slice(),
      });
      // 新排的選擇移到佇列最前（緊接本選擇之後結算）
      const q = state.pendingChoices.pop();
      state.pendingChoices.splice(1, 0, q);
    }
  } else if (choice.kind === 'ninjutsuDiscard') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    const i = pl.hand.indexOf(action.uid);
    if (i < 0) return err('選擇的卡已不在手牌');
    pl.hand.splice(i, 1); pl.retreat.push(action.uid);
    if (choice.combat) choice.combat.endDeploySupport = choice.endDeploySupport;
    log(state, p, choice.label + '：棄「' + cardName(state, action.uid) + '」。', choice.sourceCode || null);
  } else if (choice.kind === 'optionalEffect') {
    // action.uid/unitId 非空表示發動（UI 送 {uid:'activate'} 或目標）；費用選擇隨 action 傳入。
    const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action);
    if (costErr) return err(costErr);
    log(state, p, '發動[' + (choice.def.name_zh || choice.def.name_en || '效果') + ']。', choice.sourceCode || null);
    applyEffect(state, choice.srcUnit, choice.def, choice.ctx || {});
  } else {
    return err('未知的待選類型 ' + choice.kind);
  }
  state.pendingChoices.shift();
  syncPendingChoice(state);
  if (!state.pendingChoice && state.pendingEndTurn != null && state.phase !== 'ended') {
    const ending = state.pendingEndTurn;
    state.pendingEndTurn = null;
    finishEndTurn(state, ending);
  }
  checkEmptyDeckDefeat(state);
  return ok();
}

/* ---------- manual operations (for unautomated effects) ----------
   log 統一附 sourceCode（action.sourceCode＝效果來源卡，UI 以選取單位帶入）；
   無來源時才以公開的目標卡為 source。隱藏資訊（手牌/牌組/裏側寶玉/裏側絆）
   不寫卡名、不以該卡為 log source，避免對手從 log 小圖/文字洩漏。
   手動修正（manualPower/manualSupport/manualRange）比照既有慣例：回合結束
   不自動清除，效果結束由玩家按清除（UI/README 明標）。 */
function manual(state, action) {
  const p = action.player, pl = state.players[p];
  const note = '（手動處理）';
  const src = action.sourceCode || null;
  switch (action.kind) {
    case 'draw': drawCards(state, p, action.amount || 1); log(state, p, note + '抽' + (action.amount || 1) + '張。', action.sourceCode); checkEmptyDeckDefeat(state); return ok();
    case 'discard': {
      const i = pl.hand.indexOf(action.uid); if (i < 0) return err('手牌中沒有這張卡');
      pl.hand.splice(i, 1); pl.retreat.push(action.uid);
      log(state, p, note + '棄掉' + cardName(state, action.uid) + '。', src || codeOf(state, action.uid)); return ok();
    }
    case 'adjustPower': {
      const u = state.units[action.unitId]; if (!u) return err('單位不存在');
      u.manualPower = (u.manualPower || 0) + (action.amount || 0);
      log(state, p, note + unitName(state, u) + ' 戰鬥力調整' + (action.amount >= 0 ? '+' : '') + action.amount + '（手動修正累計' + u.manualPower + '，回合結束不自動清除）。', src || codeOf(state, topUid(u)));
      return ok();
    }
    case 'moveUnit': {
      const u = state.units[action.unitId]; if (!u) return err('單位不存在');
      u.row = u.row === 'vanguard' ? 'rearguard' : 'vanguard';
      log(state, p, note + unitName(state, u) + ' 移動至' + (u.row === 'vanguard' ? '前衛' : '後衛') + '。', src || codeOf(state, topUid(u)));
      checkForcedMarch(state, u.owner); return ok();
    }
    case 'tap': case 'untap': {
      const u = state.units[action.unitId]; if (!u) return err('單位不存在');
      u.tapped = action.kind === 'tap';
      log(state, p, note + unitName(state, u) + (u.tapped ? ' 橫置。' : ' 重置。'), src || codeOf(state, topUid(u))); return ok();
    }
    case 'flipBond': {
      const b = pl.bonds[action.index]; if (!b) return err('絆不存在');
      b.faceUp = !b.faceUp;
      // 翻裏側後不以該卡為 log source（小圖會洩漏裏側絆）
      log(state, p, note + '絆翻為' + (b.faceUp ? '表側' : '裏側') + '。',
        src || (b.faceUp ? codeOf(state, b.uid) : null)); return ok();
    }
    case 'retreatUnit': {
      const u = state.units[action.unitId]; if (!u) return err('單位不存在');
      destroyUnit(state, u, null, true); log(state, p, note + '單位退避。', src || codeOf(state, topUid(u)));
      checkMcDefeat(state); checkEmptyDeckDefeat(state); return ok();
    }
    case 'breakOrb': {
      if (pl.orbs.length) { pl.hand.push(orbUid(pl.orbs.pop())); log(state, p, note + '寶玉破裂加入手牌（剩' + pl.orbs.length + '）。', action.sourceCode); }
      // 9.3.1.2.3.1：多破寶玉效果寶玉不足時全破、主人公仍留場，不判負；
      // 敗北只發生在寶玉0時主人公被擊破（進退避）或主人公不在戰場。
      else log(state, p, note + '寶玉已是0，無寶玉可破，主人公仍在場（不判負）。', action.sourceCode);
      return ok();
    }
    case 'addOrb': {
      const u = takeTop(state, p); if (u) pl.orbs.push(makeOrb(u));
      log(state, p, note + '寶玉+1（現' + pl.orbs.length + '）。', action.sourceCode); checkEmptyDeckDefeat(state); return ok();
    }
    case 'flipOrb': {
      const o = pl.orbs[action.index]; if (!o) return err('寶玉不存在');
      const next = !orbFaceUp(o);
      pl.orbs[action.index] = { uid: orbUid(o), faceUp: next };
      log(state, p, note + '寶玉翻為' + (next ? '表側' : '裏側') + '。',
        src || (next ? codeOf(state, orbUid(o)) : null)); return ok();
    }
    case 'recover': {
      const i = pl.retreat.indexOf(action.uid); if (i < 0) return err('退避區中沒有這張卡');
      pl.retreat.splice(i, 1); pl.hand.push(action.uid);
      log(state, p, note + '從退避區回收' + cardName(state, action.uid) + '到手牌。', src || codeOf(state, action.uid)); return ok();
    }
    case 'deployFromRetreat': {
      const i = pl.retreat.indexOf(action.uid); if (i < 0) return err('退避區中沒有這張卡');
      pl.retreat.splice(i, 1);
      const unit = newUnit(state, p, action.uid, action.row === 'rearguard' ? 'rearguard' : 'vanguard', false);
      log(state, p, note + '從退避區登場：' + cardName(state, action.uid) + '。', src || codeOf(state, action.uid));
      triggerEffects(state, unit, 'onDeploy', {});
      triggerAllyDeploy(state, unit);
      checkSameName(state, p);
      return ok();
    }
    case 'handToBond': {
      const i = pl.hand.indexOf(action.uid); if (i < 0) return err('手牌中沒有這張卡');
      pl.hand.splice(i, 1); pl.bonds.push({ uid: action.uid, faceUp: true });
      log(state, p, note + cardName(state, action.uid) + ' 放絆區。', src || codeOf(state, action.uid)); return ok();
    }
    case 'bondToHand': {
      const b = pl.bonds[action.index]; if (!b) return err('絆不存在');
      pl.bonds.splice(action.index, 1); pl.hand.push(b.uid);
      // 裏側絆回手不露卡名（手牌為隱藏資訊）
      log(state, p, note + (b.faceUp ? '絆「' + cardName(state, b.uid) + '」加入手牌。' : '裏側絆加入手牌（不露卡名）。'),
        src || (b.faceUp ? codeOf(state, b.uid) : null)); return ok();
    }
    case 'toInfinite': {
      const i = pl.hand.indexOf(action.uid); if (i < 0) return err('手牌中沒有這張卡');
      pl.hand.splice(i, 1); pl.infinite.push(action.uid);
      log(state, p, note + cardName(state, action.uid) + ' 移至無限區。', action.sourceCode || codeOf(state, action.uid)); return ok();
    }
    case 'bondToRetreat': {
      const b = pl.bonds[action.index]; if (!b) return err('絆不存在');
      pl.bonds.splice(action.index, 1); pl.retreat.push(b.uid);
      log(state, p, note + '絆「' + cardName(state, b.uid) + '」送入退避區。', action.sourceCode || codeOf(state, b.uid)); return ok();
    }
    case 'deployFromHand': case 'deployFromInfinite': {
      const zone = action.kind === 'deployFromHand' ? pl.hand : pl.infinite;
      const i = zone.indexOf(action.uid); if (i < 0) return err('該區域中沒有這張卡');
      zone.splice(i, 1);
      const unit = newUnit(state, p, action.uid, action.row === 'rearguard' ? 'rearguard' : 'vanguard', false);
      log(state, p, note + '登場：' + cardName(state, action.uid) + '（' + (unit.row === 'vanguard' ? '前衛' : '後衛') + '）。', action.sourceCode || codeOf(state, action.uid));
      triggerEffects(state, unit, 'onDeploy', {});
      triggerAllyDeploy(state, unit);
      checkSameName(state, p); checkForcedMarch(state, p);
      return ok();
    }
    case 'infiniteToHand': {
      const i = pl.infinite.indexOf(action.uid); if (i < 0) return err('無限區中沒有這張卡');
      pl.infinite.splice(i, 1); pl.hand.push(action.uid);
      log(state, p, note + '從無限區回收' + cardName(state, action.uid) + '到手牌。', action.sourceCode || codeOf(state, action.uid)); return ok();
    }
    case 'handToDeck': {
      const i = pl.hand.indexOf(action.uid); if (i < 0) return err('手牌中沒有這張卡');
      pl.hand.splice(i, 1);
      if (action.position === 'bottom') pl.deck.unshift(action.uid); else pl.deck.push(action.uid);
      // 放回牌組頂/底為隱藏資訊：不寫卡名，source 若就是該卡也不附小圖
      log(state, p, note + '手牌1張放回牌組' + (action.position === 'bottom' ? '底' : '頂') + '（不露卡名）。',
        (src && src !== codeOf(state, action.uid)) ? src : null); return ok();
    }
    case 'deckTopToRetreat': {
      const u = takeTop(state, p); if (!u) return err('牌組已空');
      pl.retreat.push(u);
      log(state, p, note + '牌組最上方「' + cardName(state, u) + '」送入退避區。', action.sourceCode || codeOf(state, u));
      checkEmptyDeckDefeat(state); return ok();
    }
    case 'destroyUnit': {
      const u = state.units[action.unitId]; if (!u) return err('單位不存在');
      log(state, p, note + '擊破' + unitName(state, u) + '。', action.sourceCode || codeOf(state, topUid(u)));
      destroyUnit(state, u, null, false, action.orbBreakCount || 1, true);
      checkMcDefeat(state); checkEmptyDeckDefeat(state); checkForcedMarch(state, u.owner);
      return ok();
    }
    case 'searchDeck': {
      // 看自己牌組選卡（選擇者＝牌組持有者 p）；對手只看到搜尋中/已選張數。
      if (!pl.deck.length) return err('牌組已空，無法搜尋');
      const dest = MANUAL_SEARCH_DEST_ZH[action.destination] ? action.destination : 'hand';
      const amount = Math.max(1, Math.min(action.amount || 1, pl.deck.length));
      log(state, p, note + '搜尋牌組中（選' + amount + '張至' +
        MANUAL_SEARCH_DEST_ZH[dest] + '，選後洗牌）。', src);
      queueChoice(state, {
        player: p, kind: 'manualDeckSearch', optional: true, sourceCode: src,
        remaining: amount, picked: 0, destination: dest,
        label: note + '搜尋牌組中（已選0張，還可選' + amount + '張至' +
          MANUAL_SEARCH_DEST_ZH[dest] + '）',
        candidateUids: pl.deck.slice(),
      });
      return ok();
    }
    case 'shuffleDeck': {
      // 獨立洗牌；state._rng 決定性洗牌，P2P 雙方結果一致。
      shuffle(pl.deck, state._rng);
      log(state, p, note + '牌組洗牌（' + pl.deck.length + '張）。', src);
      return ok();
    }
    case 'adjustSupport': {
      const u = state.units[action.unitId]; if (!u) return err('單位不存在');
      const amt = action.amount || 0;
      u.manualSupport = (u.manualSupport || 0) + amt;
      // 戰鬥中調整：該單位支援已成功時即時反映到本次支援加成。
      const c = state.pendingCombat;
      if (c && amt) {
        if (c.attackerId === u.id && c.atkSupportOk) c.atkSupportBonus += amt;
        if (c.defenderId === u.id && c.defSupportOk) c.defSupportBonus += amt;
      }
      log(state, p, note + unitName(state, u) + ' 支援力調整' + (amt >= 0 ? '+' : '') + amt +
        '（手動修正累計' + u.manualSupport + '，回合結束不自動清除）。',
        src || codeOf(state, topUid(u)));
      return ok();
    }
    case 'setRange': {
      const u = state.units[action.unitId]; if (!u) return err('單位不存在');
      const valid = ['1', '1-2', '2', '1-3', '2-3', '3', '-'];
      if (action.range != null && !valid.includes(action.range))
        return err('射程須為 1 / 1-2 / 2 / 1-3 / 2-3 / 3 / -，或 null 清除修正');
      u.manualRange = action.range || null;
      log(state, p, note + unitName(state, u) + ' 射程' +
        (u.manualRange ? '調整為' + u.manualRange + '（手動修正，回合結束不自動清除）'
                       : '手動修正已清除（回到' + effectiveRange(state, u) + '）') + '。',
        src || codeOf(state, topUid(u)));
      return ok();
    }
    case 'opponentDiscard': {
      // 對手棄牌（隱藏資訊）：發動者不指定對手手牌內容。
      // mode 'random'：以 state._rng 隨機棄（P2P 雙方一致，棄後進退避區公開）；
      // mode 'selfChoose'：排 pendingChoice 由對手自選（走 discardHandMulti 同步，
      // 發動者只看到等待選擇，候選只呈現給對手本人）。
      const opp = 1 - p, opl = state.players[opp];
      const n = Math.min(action.amount || 1, opl.hand.length);
      if (n <= 0) return err('對手手牌為空，無法棄牌');
      if (action.mode === 'selfChoose') {
        queueChoice(state, {
          player: opp, kind: 'discardHandMulti', optional: false, sourceCode: src,
          remaining: n,
          label: note + '對手選' + n + '張手牌送退避區',
          candidateUids: opl.hand.slice(),
        });
        return ok();
      }
      const discarded = [];
      for (let i = 0; i < n; i++) {
        const idx = Math.floor(state._rng() * opl.hand.length);
        discarded.push(opl.hand.splice(idx, 1)[0]);
      }
      discarded.forEach(function (uid) { opl.retreat.push(uid); });
      log(state, p, note + '對手隨機棄' + n + '張：' +
        discarded.map(function (uid) { return cardName(state, uid); }).join('、') + '。', src);
      return ok();
    }
    default: return err('未知手動操作 ' + action.kind);
  }
}

function canBond(state, uid) {
  return !effectsFor(state, codeOf(state, uid)).some(function (d) {
    return d.trigger === 'spec' && d.effect && d.effect.type === 'cannotBond';
  });
}

/* ---------- helpers for UI/AI ---------- */
function legalAttackTargets(state, attackerId) {
  const atk = state.units[attackerId]; if (!atk || atk.tapped) return [];
  if (state.turn === 1 && atk.owner === state.firstPlayer) return []; // 先攻第一回合禁攻
  return unitsOf(state, 1 - atk.owner).filter(function (d) {
    return (rangeIncludes(effectiveRange(state, atk), attackDistance(atk, d)) ||
      (canAttackBackLineAura(state, atk, d))) &&
      !cannotBeAttacked(state, d, atk) &&
      (d.isMC || !cannotAttackNonMC(state, atk));
  }).map(function (d) { return d.id; });
}
function duplicatesInHand(state, p, unit) {
  const names = unitNamesOf(state, unit);
  return state.players[p].hand.filter(function (uid) {
    return namesIntersect(cardUnitNames(state, cardOf(state, uid)), names);
  });
}

const api = {
  createGame, dispatch, combatPower, unitPower, auraPower, legalAttackTargets, duplicatesInHand,
  unitsOf, topCard, topUid, cardOf, codeOf, cardName, unitName, faceUpBondColors, faceUpBondSymbols,
  bondRequirementOk, bondRequirementText, cardColors, cardSymbols,
  chooseDefaultDiscard, chooseDefaultFlipBonds, checkForcedMarch, checkEmptyDeckDefeat,
  rangeIncludes, attackDistance, effectsFor, hasAutoEffect, makeRng, shuffle, canBond,
  legalTargetUnits, legalTargetCards, deployCostOf, effectiveRange, affinitiesOf,
  canPayCost, costTapAllyCandidates, checkSameName, conditionOk,
  cardMatchesFilter, unitMatchesFilter,
  orbUid, orbFaceUp, faceUpOrbCount, unitSymbols, unitNamesOf, supportValueOf,
  cardSymbolsOf, cardAffinitiesOf, cardUnitNames, canAttackBackLineAura,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.FEC_Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
