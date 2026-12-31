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
  if (s.includes(',')) return s.split(',').some(function (x) {
    return rangeIncludes(x.trim(), distance); });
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

/* ---- phase6-act helpers ---- */
function isLeveledUp(state, unit) {
  return !!unit && (unit.stack.length > 1 || !!unit.classChanged);
}
function isClassChangedUnit(state, unit) {
  return !!unit && unit.stack.length > 1 &&
    topCard(state, unit).classChangeCost != null;
}
function skillsSuppressed(unit) {
  return !!unit && unit.loseSkillsExpiresAfterPlayer != null;
}
function noteOrbDestroyed(state, p) {
  state.orbDestroyedTurnKey = state.orbDestroyedTurnKey || {};
  state.orbDestroyedTurnKey[p] = state.turn + ':' + state.active;
}
function handCardNames(state, uid) {
  const card = cardOf(state, uid);
  const names = cardUnitNames(state, card).slice();
  effectsFor(state, card.code).forEach(function (d) {
    if (d.trigger === 'spec' && d.effect &&
        d.effect.type === 'handTreatedAsUnitName' && d.effect.unitName &&
        !names.includes(d.effect.unitName)) names.push(d.effect.unitName);
  });
  return names;
}
function restrictionActive(state, player, kind, value) {
  return (state.tempRestrictions || []).some(function (r) {
    if (r.player !== player || r.kind !== kind) return false;
    if (value != null && r.value !== value) return false;
    if (r.sourceUnitId && !state.units[r.sourceUnitId]) return false;
    return true;
  });
}
function addRestriction(state, player, kind, value, expiresAfterPlayer, sourceUnitId) {
  state.tempRestrictions = state.tempRestrictions || [];
  state.tempRestrictions.push({ player, kind, value: value || null,
    expiresAfterPlayer: expiresAfterPlayer == null ? null : expiresAfterPlayer,
    sourceUnitId: sourceUnitId || null });
}
/* phase6-D: aura target matching shared by group CONT effects.
   target: self|allAllies|otherAllies|allEnemies|mainCharacter|namedAlly
   (+ targetFilter). namedAlly excludes the source itself (existing
   semantics); use allAllies+unitNameAny when the source is included. */
function auraTargetMatches(state, src, unit, d) {
  const t = d.target || 'self';
  const sameSide = src.owner === unit.owner;
  if (t === 'self' && src.id !== unit.id) return false;
  if (t === 'otherAllies' && !(sameSide && src.id !== unit.id)) return false;
  if (t === 'allAllies' && !sameSide) return false;
  if (t === 'allEnemies' && sameSide) return false;
  if (t === 'mainCharacter' && !(sameSide && unit.isMC)) return false;
  if (t === 'opponentMC' && !(!sameSide && unit.isMC)) return false;
  if (t === 'allUnits') { /* either side */ }
  if (t === 'namedAlly') {
    const f = d.targetFilter || {};
    const names = f.unitNameAny || (f.unitName ? [f.unitName] : []);
    if (!(sameSide && src.id !== unit.id &&
        namesIntersect(unitNamesOf(state, unit), names))) return false;
    const rest = Object.assign({}, f);
    delete rest.unitName; delete rest.unitNameAny;
    if (Object.keys(rest).length &&
        !unitMatchesFilter(state, src, unit, rest)) return false;
    return true;
  }
  if (['self','otherAllies','allAllies','allEnemies','mainCharacter','namedAlly','opponentMC','allUnits'].indexOf(t) < 0) return false;
  if (d.targetFilter &&
      !unitMatchesFilter(state, src, unit, d.targetFilter)) return false;
  return true;
}
function auraAppliesTo(state, unit, type, ctx) {
  // any unit on either side whose aura def of `type` targets `unit`
  let found = null;
  [0, 1].forEach(function (q) {
    unitsOf(state, q).forEach(function (src) {
      if (found || skillsSuppressed(src)) return;
      effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
        if (found || d.trigger !== 'aura' || !d.effect || d.effect.type !== type) return;
        if (!auraTargetMatches(state, src, unit, d)) return;
        if (!conditionOk(state, src, d.condition, ctx || null)) return;
        found = { src, def: d };
      });
    });
  });
  return found;
}
/* ---- phase6-D2 helpers ---- */
function cardSkillTextHas(card, needle) {
  return !!card && (card.skills || []).some(function (sk) {
    return (sk.text_en || '').includes(needle) ||
      (sk.name_en || '').includes(needle); });
}
function auraLoseSkillInfo(state, unit) {
  const names = []; let all = false;
  [0, 1].forEach(function (q) { unitsOf(state, q).forEach(function (src) {
    if (skillsSuppressed(src)) return;
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect) return;
      if (d.effect.type !== 'loseSkill' && d.effect.type !== 'loseAllSkills') return;
      if (!auraTargetMatches(state, src, unit, d)) return;
      if (!conditionOk(state, src, d.condition, null)) return;
      if (d.effect.type === 'loseAllSkills') all = true;
      if (d.effect.skillName) names.push(d.effect.skillName);
      (d.effect.skillNames || []).forEach(function (n) { names.push(n); });
    });
  }); });
  return { all, names };
}
function unitSkillsSuppressed(state, unit) {
  return skillsSuppressed(unit) || auraLoseSkillInfo(state, unit).all;
}
function handDiscardProtected(state, victim, attackerOwner) {
  if (victim === attackerOwner) return false;
  return unitsOf(state, victim).some(function (src) {
    return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
      return d.trigger === 'aura' && d.effect &&
        d.effect.type === 'handDiscardProtection' &&
        conditionOk(state, src, d.condition, null);
    });
  });
}
function cannotBeTargetedBy(state, unit, srcOwner) {
  if (!unit || unit.owner === srcOwner) return false;
  return !!auraAppliesTo(state, unit, 'cannotBeTargeted', null);
}
function supportSameNameAllowed(state, unit) {
  return !!auraAppliesTo(state, unit, 'supportSameNameAllowed', null);
}
function cannotLevelUpBySkill(state, target, srcOwner) {
  return !!target && target.owner !== srcOwner &&
    !!auraAppliesTo(state, target, 'cannotLevelUpBySkill', null);
}
function supportSkillSecondFor(state, unit) {
  return !!auraAppliesTo(state, unit, 'supportSkillSecond', null);
}
function deployBanReason(state, player, card, viaEffect) {
  if (viaEffect && restrictionActive(state, player, 'deployViaEffectBan'))
    return '目前不可透過技能效果登場';
  if (viaEffect && card && card.code) {
    const srcUnit = typeof viaEffect === 'object' ? viaEffect.srcUnit : null;
    const banned = effectsFor(state, card.code).some(function (d) {
      if (d.trigger !== 'spec' || !d.effect ||
          d.effect.type !== 'cannotDeployBySkill') return false;
      if (d.effect.exceptUnitName && srcUnit &&
          unitNamesOf(state, srcUnit).includes(d.effect.exceptUnitName))
        return false;
      return true;
    });
    if (banned) return '此卡不可透過技能效果登場';
  }
  const names = cardUnitNames(state, card);
  for (const n of names)
    if (restrictionActive(state, player, 'deployNameBan', n))
      return '目前不可登場「' + n + '」';
  for (const a of cardAffinitiesOf(state, card))
    if (restrictionActive(state, player, 'deployAffinityBan', a))
      return '目前不可登場' + a + '卡';
  // phase6-D CONT deploy bans: aura deployBan on the opposing side
  // (effect.filter = card filter, effect.row = banned row,
  //  effect.viaEffectOnly, effect.side 'opponent'|'own'|'all')
  for (let q = 0; q < 2; q++) {
    for (const src of unitsOf(state, q)) {
      if (skillsSuppressed(src)) continue;
      for (const d of effectsFor(state, codeOf(state, topUid(src)))) {
        if (d.trigger !== 'aura' || !d.effect || d.effect.type !== 'deployBan') continue;
        const side = d.effect.side || 'opponent';
        if (side === 'opponent' && q === player) continue;
        if (side === 'own' && q !== player) continue;
        if (d.effect.viaEffectOnly && !viaEffect) continue;
        if (!conditionOk(state, src, d.condition, null)) continue;
        // card filter needs a uid; use a synthetic check via card fields
        if (d.effect.filter && !cardFieldsMatch(state, src, card, d.effect.filter)) continue;
        if (d.effect.row) continue; // row bans: deployBanRowReason
        return '目前不可登場此卡（常駐效果）';
      }
    }
  }
  return null;
}
function cardFieldsMatch(state, srcUnit, card, f) {
  if (!f) return true;
  if (f.anyOf) {
    const rest = Object.assign({}, f); delete rest.anyOf;
    return f.anyOf.some(function (sub) { return cardFieldsMatch(state, srcUnit, card, sub); }) &&
      cardFieldsMatch(state, srcUnit, card, rest);
  }
  if (f.affinity && !cardAffinitiesOf(state, card).includes(f.affinity)) return false;
  if (f.affinityAny && !f.affinityAny.some(function (a) { return cardAffinitiesOf(state, card).includes(a); })) return false;
  if (f.affinityNot && cardAffinitiesOf(state, card).includes(f.affinityNot)) return false;
  if (f.symbol && !cardSymbolsOf(state, card).includes(f.symbol)) return false;
  if (f.symbolAny && !f.symbolAny.some(function (x) { return cardSymbolsOf(state, card).includes(x); })) return false;
  if (f.symbolLess && cardSymbolsOf(state, card).length) return false;
  if (f.color && !cardColors(card).includes(f.color)) return false;
  if (f.unitName && !cardUnitNames(state, card).includes(f.unitName)) return false;
  if (f.unitNameAny && !namesIntersect(cardUnitNames(state, card), f.unitNameAny)) return false;
  if (f.unitNameNot && cardUnitNames(state, card).includes(f.unitNameNot)) return false;
  if (f.deployCostMin != null || f.deployCostMax != null || f.deployCostEqual != null) {
    const dc = card.deployCost != null ? num(card.deployCost) : null;
    if (dc == null) return false;
    if (f.deployCostMin != null && dc < f.deployCostMin) return false;
    if (f.deployCostMax != null && dc > f.deployCostMax) return false;
    if (f.deployCostEqual != null && dc !== f.deployCostEqual) return false;
  }
  if (f.supportEqual != null && num(card.support) !== f.supportEqual) return false;
  if (f.supportX && card.support != null && card.support !== 'X') return false;
  if (f.hasSkillName && !hasSkillNamed(card, f.hasSkillName)) return false;
  if (f.affinityAll && !f.affinityAll.every(function (a) {
    return cardAffinitiesOf(state, card).includes(a); })) return false;
  if (f.symbolAll && !f.symbolAll.every(function (x) {
    return cardSymbolsOf(state, card).includes(x); })) return false;
  if (f.colorAny && !f.colorAny.some(function (c) {
    return cardColors(card).includes(c); })) return false;
  if (f.colorNot && cardColors(card).includes(f.colorNot)) return false;
  if (f.hasSupportSkill && !(card.skills || []).some(function (sk) {
    return /SUPP|Support/.test(sk.text_en || ''); })) return false;
  if (f.hasSkillNameAny && !(card.skills || []).some(function (sk) {
    return f.hasSkillNameAny.includes(sk.name_en); })) return false;
  if (f.supportMin != null && num(card.support) < f.supportMin) return false;
  if (f.supportMax != null && num(card.support) > f.supportMax) return false;
  if (f.hasCarnageForm && !cardSkillTextHas(card, 'Carnage Form')) return false;
  if (f.hasUnionSkill && !cardSkillTextHas(card, 'Union Skill')) return false;
  if (f.hasBondSkill && !(card.skills || []).some(function (sk) {
    return /^(BOND|Bond|\[BOND\])/.test(sk.text_en || ''); })) return false;
  // treated retreat symbol (B03-083R): source owner's retreat cards
  if ((f.symbol || f.symbolAny || f.symbolAll) && srcUnit &&
      state.players[srcUnit.owner].retreat.some(function (uid) {
        return cardOf(state, uid) === card; })) {
    const extra = [];
    unitsOf(state, srcUnit.owner).forEach(function (src) {
      effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
        if (d.trigger === 'aura' && d.effect &&
            d.effect.type === 'treatedRetreatSymbol' &&
            conditionOk(state, src, d.condition, null) &&
            (!d.effect.fromSymbol ||
             cardSymbolsOf(state, card).includes(d.effect.fromSymbol)))
          extra.push(d.effect.symbol);
      });
    });
    if (extra.length) {
      const syms = cardSymbolsOf(state, card).concat(extra);
      if (f.symbol && !syms.includes(f.symbol)) return false;
      if (f.symbolAny && !f.symbolAny.some(function (x) {
        return syms.includes(x); })) return false;
      if (f.symbolAll && !f.symbolAll.every(function (x) {
        return syms.includes(x); })) return false;
    }
  }
  return true;
}
function deployBanRowReason(state, player, card, row) {
  for (let q = 0; q < 2; q++) {
    for (const src of unitsOf(state, q)) {
      if (skillsSuppressed(src)) continue;
      for (const d of effectsFor(state, codeOf(state, topUid(src)))) {
        if (d.trigger !== 'aura' || !d.effect || d.effect.type !== 'deployBan') continue;
        if (!d.effect.row || d.effect.row !== row) continue;
        const side = d.effect.side || 'opponent';
        if (side === 'opponent' && q === player) continue;
        if (side === 'own' && q !== player) continue;
        if (!conditionOk(state, src, d.condition, null)) continue;
        if (d.effect.filter && !cardFieldsMatch(state, src, card, d.effect.filter)) continue;
        return '目前不可登場至此列（常駐效果）';
      }
    }
  }
  return null;
}
function dynamicTargetCount(state, srcUnit, def) {
  const tc = def && def.targetCount;
  if (tc && typeof tc === 'object' && tc.per) {
    if (tc.per === 'stackCards') return srcUnit.stack.length;
    if (tc.per === 'stackUnder') return Math.max(0, srcUnit.stack.length - 1);
    if (tc.per === 'classChangedAllies')
      return unitsOf(state, srcUnit.owner).filter(function (u) {
        return u.classChanged || u.stack.length > 1; }).length;
    return 0;
  }
  if (tc && typeof tc === 'object' && tc.upToPer) {
    const owner = srcUnit.owner, pl = state.players[owner];
    let n = 0;
    switch (tc.upToPer) {
      case 'faceUpOrbs': n = faceUpOrbCount(state, owner); break;
      case 'orbs': n = pl.orbs.length; break;
      case 'bondsDiv4': n = Math.floor(pl.bonds.length / 4); break;
      case 'classChangedAllies':
        n = unitsOf(state, owner).filter(function (u) {
          return isClassChangedUnit(state, u); }).length; break;
      case 'leveledAllies':
        n = unitsOf(state, owner).filter(function (u) {
          return isLeveledUp(state, u); }).length; break;
      case 'otherLeveledAllies':
        n = unitsOf(state, owner).filter(function (u) {
          return u.id !== srcUnit.id && isLeveledUp(state, u); }).length; break;
      case 'costDiscard':
        n = (state._lastCostCtx || {}).costDiscardCount || 0; break;
      default: n = 0;
    }
    return { upTo: n };
  }
  return tc;
}
function hasSkillNamed(card, name) {
  return !!card && (card.skills || []).some(function (sk) {
    return sk.name_en === name; });
}
function cardHasCrestPower(card) {
  return !!card && (card.skills || []).some(function (sk) {
    return /Crest Power/.test(sk.text_en || ''); });
}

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
  if (unit.tempCopy && state.cards[unit.tempCopy.code])
    cardSymbolsOf(state, state.cards[unit.tempCopy.code]).forEach(function (x) {
      if (!base.includes(x)) base.push(x); });
  treatedValues(state, codeOf(state, topUid(unit)), 'treatedAsSymbol', 'symbol', true, unit)
    .forEach(function (x) { if (!base.includes(x)) base.push(x); });
  [0, 1].forEach(function (q) { unitsOf(state, q).forEach(function (src) {
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect ||
          d.effect.type !== 'treatedAsSymbol') return;
      if (!auraTargetMatches(state, src, unit, d)) return;
      if (!conditionOk(state, src, d.condition, null)) return;
      const syms = d.effect.symbols || (d.effect.symbol ? [d.effect.symbol] : []);
      syms.forEach(function (x) {
        if (!base.includes(x)) base.push(x); });
    });
  }); });
  // acquire support card symbol (B05-050N)
  if (state.pendingCombat &&
      auraAppliesTo(state, unit, 'acquireSupportSymbol', null)) {
    const c = state.pendingCombat;
    const side = c.attackerId === unit.id ? 'atk'
      : c.defenderId === unit.id ? 'def' : null;
    const uid = side ? c[side + 'SupportUid'] : null;
    if (uid && c[side + 'SupportOk'] !== false)
      cardSymbolsOf(state, cardOf(state, uid)).forEach(function (x) {
        if (!base.includes(x)) base.push(x); });
  }
  // lose symbol aura / boundless opponent MC loses symbols (B22-087R)
  if (unit.isMC && state.players[1 - unit.owner].infinite.some(function (uid) {
    return effectsFor(state, codeOf(state, uid)).some(function (d) {
      return d.trigger === 'spec' && d.effect &&
        d.effect.type === 'boundlessOpponentMcLoseSymbols'; });
  })) return [];
  const lose = auraAppliesTo(state, unit, 'loseSymbol', null);
  if (lose) {
    const syms = lose.def.effect.symbols ||
      (lose.def.effect.symbol ? [lose.def.effect.symbol] : null);
    if (!syms) return [];
    return base.filter(function (x) { return !syms.includes(x); });
  }
  return base;
}
function unitNamesOf(state, unit) {
  const base = cardUnitNames(state, topCard(state, unit));
  treatedValues(state, codeOf(state, topUid(unit)), 'treatedAsUnitName', 'unitName', true, unit)
    .forEach(function (x) { if (!base.includes(x)) base.push(x); });
  if (unit.tempNames && unit.tempNamesExpiresAfterPlayer != null)
    unit.tempNames.forEach(function (x) {
      if (!base.includes(x)) base.push(x); });
  return base;
}
function namesIntersect(a, b) { return a.some(function (x) { return b.includes(x); }); }

function affinitiesOf(state, unit) {
  const _base = affinitiesOfInner(state, unit);
  if (unit.tempLoseAffinity &&
      unit.tempLoseExpiresAfterPlayer != null)
    return _base.filter(function (a) {
      return a !== unit.tempLoseAffinity; });
  return _base;
}
function affinitiesOfInner(state, unit) {
  const base = cardAffinitiesOf(state, topCard(state, unit));
  if (unit.tempCopy && state.cards[unit.tempCopy.code])
    cardAffinitiesOf(state, state.cards[unit.tempCopy.code]).forEach(function (x) {
      if (!base.includes(x)) base.push(x); });
  (unit.tempAffinities || []).forEach(function (a) {
    const name = typeof a === 'string' ? a : a.affinity;
    if (name && !base.includes(name)) base.push(name);
  });
  treatedValues(state, codeOf(state, topUid(unit)), 'treatedAsAffinity', 'affinity', true, unit)
    .forEach(function (x) { if (!base.includes(x)) base.push(x); });
  // CONT 取得屬性（aura acquireAffinity，條件成立時；含群體光環）
  [0, 1].forEach(function (q) { unitsOf(state, q).forEach(function (src) {
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect) return;
      if (d.effect.type !== 'acquireAffinity' && d.effect.type !== 'treatedAsAffinity') return;
      if (!auraTargetMatches(state, src, unit, d)) return;
      if (!conditionOk(state, src, d.condition, null)) return;
      const affs = d.effect.affinities || (d.effect.affinity ? [d.effect.affinity] : []);
      affs.forEach(function (a) { if (!base.includes(a)) base.push(a); });
    });
  }); });
  // SPEC acquire all affinities from allies (B04-083R, own turn)
  effectsFor(state, codeOf(state, topUid(unit))).forEach(function (d) {
    if (d.trigger === 'spec' && d.effect &&
        d.effect.type === 'acquireAllAffinitiesRangesFromAllies' &&
        state.active === unit.owner) {
      unitsOf(state, unit.owner).forEach(function (ally) {
        if (ally.id === unit.id) return;
        if (d.effect.excludeUnitName &&
            unitNamesOf(state, ally).includes(d.effect.excludeUnitName)) return;
        affinitiesOfInner(state, ally).forEach(function (a) {
          if (!base.includes(a)) base.push(a); });
      });
    }
  });
  // lose affinity aura (self)
  effectsFor(state, codeOf(state, topUid(unit))).forEach(function (d) {
    if (d.trigger === 'aura' && d.effect && d.effect.type === 'loseAffinity' &&
        conditionOk(state, unit, d.condition, null)) {
      const i = base.indexOf(d.effect.affinity);
      if (i >= 0) base.splice(i, 1);
    }
  });
  return base;
}
function effectiveRange(state, unit) {
  // 手動射程修正（manualRange）優先於自動效果/卡面；比照 manualPower 慣例：
  // 回合結束不自動清除，由玩家在效果結束時手動清除（UI/README 明標）。
  if (unit.manualRange) return unit.manualRange;
  if (unit.tempRange) return unit.tempRange;
  let r = (unit.tempCopy && state.cards[unit.tempCopy.code])
    ? state.cards[unit.tempCopy.code].range : topCard(state, unit).range;
  [0, 1].forEach(function (q) { unitsOf(state, q).forEach(function (src) {
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      const rv = d.effect && (d.effect.range ||
        (d.effect.min != null ? (d.effect.max != null && d.effect.max !== d.effect.min
          ? d.effect.min + '-' + d.effect.max : String(d.effect.min)) : null));
      if (!rv) return;
      if (d.trigger === 'aura' && d.effect.type === 'range' &&
          auraTargetMatches(state, src, unit, d) &&
          conditionOk(state, src, d.condition, null)) r = rv;
      if (src.id === unit.id && d.trigger === 'spec' &&
          d.effect.type === 'range') r = rv;
    });
  }); });
  // SPEC acquire all ranges from allies (B04-083R, own turn): union list
  const allRanges = effectsFor(state, codeOf(state, topUid(unit))).find(function (d) {
    return d.trigger === 'spec' && d.effect &&
      d.effect.type === 'acquireAllAffinitiesRangesFromAllies'; });
  if (allRanges && state.active === unit.owner) {
    const dists = {};
    const addRange = function (rv) {
      if (!rv) return;
      String(rv).split(',').forEach(function (part) {
        const m = part.trim().match(/^(\d+)-(\d+)$/);
        if (m) for (let i = +m[1]; i <= +m[2]; i++) dists[i] = true;
        else if (/^\d+$/.test(part.trim())) dists[+part.trim()] = true;
      });
    };
    addRange(r);
    unitsOf(state, unit.owner).forEach(function (ally) {
      if (ally.id === unit.id) return;
      if (allRanges.effect.excludeUnitName &&
          unitNamesOf(state, ally).includes(allRanges.effect.excludeUnitName)) return;
      const ac = topCard(state, ally);
      addRange(ac.range);
      effectsFor(state, codeOf(state, topUid(ally))).forEach(function (d) {
        if (d.effect && d.effect.type === 'range')
          addRange(d.effect.range || (d.effect.min != null
            ? (d.effect.max && d.effect.max !== d.effect.min
               ? d.effect.min + '-' + d.effect.max : String(d.effect.min)) : null));
      });
    });
    const list = Object.keys(dists).map(Number).sort(function (a, b) { return a - b; });
    if (list.length) r = list.join(',');
  }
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
  if (cond.faceUpBondsMin != null &&
      pl.bonds.filter(function (b) { return b.faceUp; }).length < cond.faceUpBondsMin) return false;
  if (cond.allyUnitNameAll && !cond.allyUnitNameAll.every(function (n) {
    return unitsOf(state, p).some(function (u) { return unitNamesOf(state, u).includes(n); });
  })) return false;
  if (cond.mcStackMin != null) {
    const mc = unitsOf(state, p).find(function (u) { return u.isMC; });
    if (!mc || mc.stack.length < cond.mcStackMin) return false;
  }
  if (cond.ownTurn && state.active !== p) return false;
  if (cond.opponentTurn && state.active === p) return false;
  if (cond.faceDownBondsMin != null &&
      pl.bonds.filter(function (b) { return !b.faceUp; }).length < cond.faceDownBondsMin) return false;
  if (cond.bondSymbolAnyCount) {
    const c = cond.bondSymbolAnyCount;
    if (pl.bonds.filter(function (b) {
      return b.faceUp && c.symbols.some(function (x) {
        return cardSymbolsOf(state, cardOf(state, b.uid)).includes(x); });
    }).length < c.min) return false;
  }
  if (cond.allyFilterCount) {
    const c = cond.allyFilterCount;
    const mc = unitsOf(state, p).find(function (u) { return u.isMC; });
    const src = mc || { id: '__spec', owner: p, stack: [], row: 'vanguard' };
    if (unitsOf(state, p).filter(function (u) {
      return unitMatchesFilter(state, src, u, c.filter); }).length < (c.min || 1)) return false;
  }
  if (cond.noAllyUnitNameAny && unitsOf(state, p).some(function (u) {
    return namesIntersect(unitNamesOf(state, u), cond.noAllyUnitNameAny); })) return false;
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
  // phase6-D CONT group cost modifiers from units on the battlefield:
  // aura deployCostReduceGroup / deployCostSetGroup with card filter;
  // also opponent-side deployCostIncreaseGroup (retreat/hand cards).
  [p, 1 - p].forEach(function (q) {
    unitsOf(state, q).forEach(function (src) {
      if (skillsSuppressed(src)) return;
      effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
        if (d.trigger !== 'aura' || !d.effect) return;
        const ef = d.effect;
        if (ef.type !== 'deployCostReduceGroup' && ef.type !== 'deployCostSetGroup' &&
            ef.type !== 'deployCostIncreaseGroup') return;
        const side = ef.side || 'own';
        if (side === 'own' && q !== p) return;
        if (side === 'opponent' && q === p) return;
        if (!conditionOk(state, src, d.condition, null)) return;
        if (ef.filter && !cardFieldsMatch(state, src, card, ef.filter)) return;
        if (ef.type === 'deployCostReduceGroup')
          cost = Math.max(ef.min != null ? ef.min : 0, cost - (ef.amount || 1));
        else if (ef.type === 'deployCostSetGroup') cost = ef.amount;
        else cost = cost + (ef.amount || 1);
      });
    });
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
  unitsOf(state, p).forEach(function (src) {
    if (skillsSuppressed(src)) return;
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect) return;
      const ef = d.effect;
      if (ef.type !== 'classChangeCostReduceGroup') return;
      if (!conditionOk(state, src, d.condition, null)) return;
      if (ef.filter && !cardFieldsMatch(state, src, card, ef.filter)) return;
      cost = Math.max(ef.min != null ? ef.min : 1, cost - (ef.amount || 1));
    });
  });
  return cost;
}
function unitDeployCost(state, unit) {
  if (unit.deployCostTemp != null) return unit.deployCostTemp;
  const tdc = state.tempDeployCostAll;
  if (tdc && tdc.player === unit.owner) return tdc.amount;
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
  // phase6-D CONT draw restriction: aura drawBan (opponent side source,
  // effect.handCap = max hand size reachable by drawing)
  unitsOf(state, 1 - p).forEach(function (src) {
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger === 'aura' && d.effect && d.effect.type === 'drawBan' &&
          conditionOk(state, src, d.condition, null)) {
        const cap = d.effect.handCap != null ? d.effect.handCap : 0;
        n = Math.min(n, Math.max(0, cap - state.players[p].hand.length));
      }
    });
  });
  const drawn = [];
  for (let i = 0; i < n; i++) { const u = takeTop(state, p); if (!u) break; state.players[p].hand.push(u); drawn.push(u); }
  if (!silent && drawn.length) log(state, p, '抽' + drawn.length + '張牌。');
  if (!silent && drawn.length && typeof noteDraw === 'function')
    noteDraw(state, p, drawn);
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
  // phase6-D CONT: bond cards treated as also symbol X
  unitsOf(state, p).forEach(function (src) {
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect || d.effect.type !== 'bondTreatedAsSymbol') return;
      if (!conditionOk(state, src, d.condition, null)) return;
      const has = state.players[p].bonds.some(function (b) {
        return b.faceUp && (!d.effect.fromSymbol ||
          cardSymbolsOf(state, cardOf(state, b.uid)).includes(d.effect.fromSymbol)) &&
          (!d.effect.filter || cardFieldsMatch(state, src, cardOf(state, b.uid), d.effect.filter));
      });
      if (has && d.effect.symbol) s[d.effect.symbol] = true;
    });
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
  // phase6-D CONT: deploy/level-up without bond symbols (aura waiver)
  const waived = unitsOf(state, p).some(function (src) {
    return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
      return d.trigger === 'aura' && d.effect &&
        d.effect.type === 'deployWithoutBondSymbolAura' &&
        conditionOk(state, src, d.condition, null);
    });
  });
  if (waived) return true;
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
  if (cond.affinityAllyMin && unitsOf(state, owner).filter(function (u) {
    return (cond.affinityAllyMin.affinityAny || [])
      .some(function (a) { return affinitiesOf(state, u).includes(a); });
  }).length < (cond.affinityAllyMin.count || 1)) return false;
  if (cond.affinityAllyCostMin && !unitsOf(state, owner).some(function (u) {
    return affinitiesOf(state, u).includes(cond.affinityAllyCostMin.affinity) &&
      unitDeployCost(state, u) >= cond.affinityAllyCostMin.minCost;
  })) return false;
  if (cond.noFaceUpBonds && pl.bonds.some(function (b) { return b.faceUp; }))
    return false;
  if (cond.allyAttackMin != null && !unitsOf(state, owner).some(function (u) {
    return unitPower(state, u) >= cond.allyAttackMin;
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
  if (cond.notCondition && conditionOk(state, unit, cond.notCondition, ctx)) return false;
  if (cond.enemiesRowMax && unitsOf(state, 1 - owner).filter(function (u) {
    return u.row === cond.enemiesRowMax.row; }).length > cond.enemiesRowMax.max) return false;
  if (cond.otherAlliesMin != null &&
      unitsOf(state, owner).filter(function (u) { return u.id !== unit.id; }).length < cond.otherAlliesMin) return false;
  if (cond.color && !cardColors(card).includes(cond.color)) return false;
  if (cond.symbol && !unitSymbols(state, unit).includes(cond.symbol)) return false;
  if (cond.stackMin != null && unit.stack.length < cond.stackMin &&
      !(unit.tempLevelSkillWaive >= cond.stackMin) &&
      !unitsOf(state, owner).some(function (src) {
        return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
          return d.trigger === 'aura' && d.effect &&
            d.effect.type === 'levelSkillUsableAura' &&
            (d.effect.maxLevel || 5) >= cond.stackMin &&
            auraTargetMatches(state, src, unit, d) &&
            conditionOk(state, src, d.condition, null);
        });
      })) return false;
  if (cond.classChanged && !(unit.classChanged || (unit.stack.length > 1 && card.classChangeCost != null))) return false;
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
  if (cond.selfAttackMin != null && unitPower(state, unit) < cond.selfAttackMin)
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
  // ---- phase6-act conditions ----
  if (cond.selfAttackMax != null && unitPower(state, unit) > cond.selfAttackMax) return false;
  if (cond.leveledUp && !isLeveledUp(state, unit)) return false;
  if (cond.notLeveledUp && isLeveledUp(state, unit)) return false;
  if (cond.selfNotMC && unit.isMC) return false;
  if (cond.selfIsMC && !unit.isMC) return false;
  if (cond.alliesExact != null && allies.length !== cond.alliesExact) return false;
  if (cond.otherAlliesExact != null && others.length !== cond.otherAlliesExact) return false;
  if (cond.enemiesExact != null && unitsOf(state, 1 - owner).length !== cond.enemiesExact) return false;
  if (cond.opponentBondsMin != null && opp.bonds.length < cond.opponentBondsMin) return false;
  if (cond.opponentBondsMax != null && opp.bonds.length > cond.opponentBondsMax) return false;
  if (cond.opponentHandExact != null && opp.hand.length !== cond.opponentHandExact) return false;
  if (cond.handExact != null && pl.hand.length !== cond.handExact) return false;
  if (cond.orbsEqualOpponent && pl.orbs.length !== opp.orbs.length) return false;
  if (cond.opponentNoOrbs && opp.orbs.length) return false;
  if (cond.noOrbs && pl.orbs.length) return false;
  if (cond.opponentAllBondsFaceDown &&
      !(opp.bonds.length && opp.bonds.every(function (b) { return !b.faceUp; }))) return false;
  if (cond.noBondSymbols && pl.bonds.some(function (b) {
    return b.faceUp && cardSymbolsOf(state, cardOf(state, b.uid)).length; })) return false;
  if (cond.bondNameCount) {
    const c3 = cond.bondNameCount;
    if (pl.bonds.filter(function (b) {
      return b.faceUp && cardUnitNames(state, cardOf(state, b.uid)).includes(c3.unitName);
    }).length < c3.min) return false;
  }
  if (cond.bondColorCount) {
    const c3 = cond.bondColorCount;
    if (pl.bonds.filter(function (b) {
      return b.faceUp && cardColors(cardOf(state, b.uid)).includes(c3.color);
    }).length < c3.min) return false;
  }
  if (cond.enemyAttackMin != null && !unitsOf(state, 1 - owner).some(function (u) {
    return unitPower(state, u) >= cond.enemyAttackMin; })) return false;
  if (cond.enemyAffinityCountExact) {
    const c3 = cond.enemyAffinityCountExact;
    if (unitsOf(state, 1 - owner).filter(function (u) {
      return affinitiesOf(state, u).includes(c3.affinity); }).length !== c3.count) return false;
  }
  if (cond.allyAttackExact) {
    // exactly N allies (incl. self) with each listed attack value, total exact
    const c3 = cond.allyAttackExact;
    if (allies.length !== c3.total) return false;
    for (const grp of c3.groups) {
      if (allies.filter(function (u) {
        return unitPower(state, u) === grp.attack; }).length !== grp.count) return false;
    }
  }
  if (cond.usedSkillCount) {
    const c3 = cond.usedSkillCount;
    const rec = unit.usedSkillCounts && unit.usedSkillCounts[c3.name];
    if (!rec || rec.key !== onceKeyOf(state) || rec.count < c3.min) return false;
  }
  if (cond.usedSkillsAll) {
    for (const nm of cond.usedSkillsAll) {
      const rec = unit.usedSkillCounts && unit.usedSkillCounts[nm];
      if (!rec || rec.key !== onceKeyOf(state) || rec.count < 1) return false;
    }
  }
  if (cond.usedCrestPowerThisTurn) {
    if (!state.crestPowerUsed || state.crestPowerUsed[owner] !== onceKeyOf(state)) return false;
  }
  if (cond.orbDestroyedThisTurn) {
    const who = cond.orbDestroyedThisTurn === 'opponent' ? 1 - owner : owner;
    if (!state.orbDestroyedTurnKey ||
        state.orbDestroyedTurnKey[who] !== onceKeyOf(state)) return false;
  }
  if (cond.mcLeveledUp) {
    const mc2 = allies.find(function (u) { return u.isMC; });
    if (!mc2 || !isLeveledUp(state, mc2)) return false;
  }
  if (cond.opponentMcLeveledUp) {
    const mc2 = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
    if (!mc2 || !isLeveledUp(state, mc2)) return false;
  }
  if (cond.onlyOpponentMcLeveledUp) {
    const mcA = allies.find(function (u) { return u.isMC; });
    const mcB = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
    if (!mcB || !isLeveledUp(state, mcB) || (mcA && isLeveledUp(state, mcA))) return false;
  }
  if (cond.sameRowNamedAlly && !others.some(function (u) {
    return u.row === unit.row && unitNamesOf(state, u).includes(cond.sameRowNamedAlly);
  })) return false;
  if (cond.differentRowAffinityAlly && !others.some(function (u) {
    return u.row !== unit.row &&
      affinitiesOf(state, u).includes(cond.differentRowAffinityAlly); })) return false;
  if (cond.otherLeveledAlliesMin != null && others.filter(function (u) {
    return isLeveledUp(state, u); }).length < cond.otherLeveledAlliesMin) return false;
  if (cond.otherSymbolLeveledAlliesMin) {
    const c3 = cond.otherSymbolLeveledAlliesMin;
    if (others.filter(function (u) {
      return isLeveledUp(state, u) && unitSymbols(state, u).includes(c3.symbol);
    }).length < c3.min) return false;
  }
  if (cond.frontAlliesMin != null && allies.filter(function (u) {
    return u.row === 'vanguard'; }).length < cond.frontAlliesMin) return false;
  if (cond.lacksSkillName && hasSkillNamed(card, cond.lacksSkillName) &&
      !(unit.lostSkillNames || []).includes(cond.lacksSkillName)) return false;
  if (cond.movedSelf && !ctx.movedSelf) return false;
  if (cond.chosenCardSymbol && !(ctx.chosenUid &&
      cardSymbolsOf(state, cardOf(state, ctx.chosenUid))
        .includes(cond.chosenCardSymbol))) return false;
  if (cond.chosenCardCostEqual != null && !(ctx.chosenUid &&
      deployCostOf(state, owner, cardOf(state, ctx.chosenUid)) ===
        cond.chosenCardCostEqual)) return false;
  if (cond.destroyedMin != null &&
      (ctx.destroyedCount || 0) < cond.destroyedMin) return false;
  if (cond.chosenCountMin != null &&
      (ctx.chosenUids || []).length < cond.chosenCountMin) return false;
  if (cond.boundlessEmpty && state.players[owner].infinite.length)
    return false;
  if (cond.costTappedAllSymbol) {
    const ids = ctx.costUnitIds || [];
    if (!ids.length || !ids.every(function (id) {
      const u = state.units[id];
      return u && unitSymbols(state, u).includes(cond.costTappedAllSymbol);
    })) return false;
  }
  if (cond.chosenAttackBoostMin != null && !(ctx.chosenUnit &&
      unitPower(state, ctx.chosenUnit) -
        num(topCard(state, ctx.chosenUnit).attack) >=
        cond.chosenAttackBoostMin)) return false;
  if (cond.chosenAffinity && !(ctx.chosenUnit &&
      affinitiesOf(state, ctx.chosenUnit).includes(cond.chosenAffinity))) return false;
  if (cond.chosenAffinityNot && !(ctx.chosenUnit &&
      !affinitiesOf(state, ctx.chosenUnit).includes(cond.chosenAffinityNot))) return false;
  if (cond.chosenSymbol && !(ctx.chosenUnit &&
      unitSymbols(state, ctx.chosenUnit).includes(cond.chosenSymbol))) return false;
  if (cond.chosenUnitName && !(ctx.chosenUnit &&
      unitNamesOf(state, ctx.chosenUnit).includes(cond.chosenUnitName))) return false;
  if (cond.chosenStackMin != null && !(ctx.chosenUnit &&
      ctx.chosenUnit.stack.length >= cond.chosenStackMin)) return false;
  if (cond.chosenIsMC && !(ctx.chosenUnit && ctx.chosenUnit.isMC)) return false;
  if (cond.classChangedThisTurn &&
      unit.classChangedTurnKey !== onceKeyOf(state)) return false;
  if (cond.faceUpOrbsMin2 != null && faceUpOrbCount(state, owner) < cond.faceUpOrbsMin2) return false;
  // ---- phase6-auto conditions ----
  if (cond.deployedViaSkill && !ctx.deployedViaSkill) return false;
  if (cond.deployedNotViaSkill && ctx.deployedViaSkill) return false;
  if (cond.deployedSkillName && ctx.deployedSkillName !== cond.deployedSkillName) return false;
  if (cond.deployedFromZone && ctx.deployedFromZone !== cond.deployedFromZone) return false;
  if (cond.deployedRow && !(du && du.row === cond.deployedRow)) return false;
  if (cond.deployedSameRowAsSource && !(du && du.row === unit.row)) return false;
  if (cond.deployedSymbolLess && !(du && unitSymbols(state, du).length === 0)) return false;
  if (cond.deployedHasSupportSkill && !(du && (topCard(state, du).skills || [])
      .some(function (sk) { return /^(SUPP|\[SUPP\]|Support)/.test(sk.text_en || ''); }))) return false;
  if (cond.deployedHasSkillName && !(du && hasSkillNamed(topCard(state, du), cond.deployedHasSkillName))) return false;
  if (cond.deployedColor && !(du && cardColors(topCard(state, du)).includes(cond.deployedColor))) return false;
  if (cond.deployedAffinityAll && !(du && cond.deployedAffinityAll.every(function (a) {
      return affinitiesOf(state, du).includes(a); }))) return false;
  if (cond.deployedLeveledUp && !ctx.deployedLevelUp) return false;
  if (cond.bondCardNameAny && !(ctx.bondCard &&
      namesIntersect(cardUnitNames(state, ctx.bondCard), cond.bondCardNameAny))) return false;
  if (cond.bondCardColor && !(ctx.bondCard &&
      cardColors(ctx.bondCard).includes(cond.bondCardColor))) return false;
  if (cond.bondCardSymbolLess && !(ctx.bondCard &&
      cardSymbolsOf(state, ctx.bondCard).length === 0)) return false;
  if (cond.bondFaceUp && !ctx.bondFaceUp) return false;
  if (cond.bondBySkill && !ctx.bondBySkill) return false;
  if (cond.destroyedAffinity && !(ctx.destroyedUnit &&
      affinitiesOf(state, ctx.destroyedUnit).includes(cond.destroyedAffinity))) return false;
  if (cond.destroyedAffinityAny && !(ctx.destroyedUnit &&
      cond.destroyedAffinityAny.some(function (a) {
        return affinitiesOf(state, ctx.destroyedUnit).includes(a); }))) return false;
  if (cond.destroyedNotLeveledUp && !(ctx.destroyedUnit &&
      !isLeveledUp(state, ctx.destroyedUnit))) return false;
  if (cond.destroyedLeveledUp && !(ctx.destroyedUnit &&
      isLeveledUp(state, ctx.destroyedUnit))) return false;
  if (cond.destroyedIsMC && !(ctx.destroyedUnit && ctx.destroyedUnit.isMC)) return false;
  if (cond.destroyedNotMC && !(ctx.destroyedUnit && !ctx.destroyedUnit.isMC)) return false;
  if (cond.destroyedBySkill && !ctx.destroyedBySkill) return false;
  if (cond.destroyedByAttack && !ctx.destroyedByAttack) return false;
  if (cond.destroyedByCritical && !ctx.destroyedByCritical) return false;
  if (cond.skillNameEquals && ctx.skillName !== cond.skillNameEquals) return false;
  if (cond.attackerIsMC && !(ctx.attackerUnit && ctx.attackerUnit.isMC)) return false;
  if (cond.attackerNotMC && !(ctx.attackerUnit && !ctx.attackerUnit.isMC)) return false;
  if (cond.attackerAffinityAny && !(ctx.attackerUnit &&
      cond.attackerAffinityAny.some(function (a) {
        return affinitiesOf(state, ctx.attackerUnit).includes(a); }))) return false;
  if (cond.attackerDeployCostEqual != null && !(ctx.attackerUnit &&
      unitDeployCost(state, ctx.attackerUnit) === cond.attackerDeployCostEqual)) return false;
  if (cond.attackerDeployCostMax != null && !(ctx.attackerUnit &&
      unitDeployCost(state, ctx.attackerUnit) != null &&
      unitDeployCost(state, ctx.attackerUnit) <= cond.attackerDeployCostMax)) return false;
  if (cond.defendingIsMC && !(ctx.defendingUnit && ctx.defendingUnit.isMC)) return false;
  if (cond.defendingNotMC && !(ctx.defendingUnit && !ctx.defendingUnit.isMC)) return false;
  if (cond.defendingUnitNameAny && !(ctx.defendingUnit &&
      namesIntersect(unitNamesOf(state, ctx.defendingUnit), cond.defendingUnitNameAny))) return false;
  if (cond.defendingDeployCostEqual != null && !(ctx.defendingUnit &&
      unitDeployCost(state, ctx.defendingUnit) === cond.defendingDeployCostEqual)) return false;
  if (cond.defendingDeployCostMax != null && !(ctx.defendingUnit &&
      unitDeployCost(state, ctx.defendingUnit) != null &&
      unitDeployCost(state, ctx.defendingUnit) <= cond.defendingDeployCostMax)) return false;
  if (cond.defendingAffinity && !(ctx.defendingUnit &&
      affinitiesOf(state, ctx.defendingUnit).includes(cond.defendingAffinity))) return false;
  if (cond.combatCritical && !(ctx.combat && ctx.combat.critical)) return false;
  if (cond.combatEvaded && !(ctx.combat && ctx.combat.evaded)) return false;
  if (cond.combatDestroyed === true && !ctx.combatDestroyed) return false;
  if (cond.combatDestroyed === false && ctx.combatDestroyed) return false;
  if (cond.combatOpponentSupportFailed && !ctx.combatOpponentSupportFailed) return false;
  if (cond.combatOwnSupportFailed && !ctx.combatOwnSupportFailed) return false;
  if (cond.firstAttackThisTurn && !ctx.firstAttackThisTurn) return false;
  if (cond.drawBySkill && !ctx.drawBySkill) return false;
  if (cond.drawBySupportSkill && !ctx.drawBySupportSkill) return false;
  if (cond.handToRetreatByEnemySkill && !ctx.handToRetreatByEnemySkill) return false;
  if (cond.handToRetreatBySkill && !ctx.handToRetreatBySkill) return false;
  if (cond.handCardAffinity && !(ctx.handCard &&
      cardAffinitiesOf(state, ctx.handCard).includes(cond.handCardAffinity))) return false;
  if (cond.handCardAffinityAny && !(ctx.handCard &&
      cond.handCardAffinityAny.some(function (a) {
        return cardAffinitiesOf(state, ctx.handCard).includes(a); }))) return false;
  if (cond.recoverCardAffinityAny && !(ctx.recoverCard &&
      cond.recoverCardAffinityAny.some(function (a) {
        return cardAffinitiesOf(state, ctx.recoverCard).includes(a); }))) return false;
  if (cond.tappedBySkill && !ctx.tappedBySkill) return false;
  if (cond.tappedByOtherAllySkill && !ctx.tappedByOtherAllySkill) return false;
  if (cond.untappedBySkill && !ctx.untappedBySkill) return false;
  if (cond.movedBySkill && !ctx.movedBySkill) return false;
  if (cond.movedFromRow && ctx.movedFromRow !== cond.movedFromRow) return false;
  if (cond.movedToRow && ctx.movedToRow !== cond.movedToRow) return false;
  if (cond.movedUnitAffinity && !(ctx.movedUnit &&
      affinitiesOf(state, ctx.movedUnit).includes(cond.movedUnitAffinity))) return false;
  if (cond.movedUnitOther && !(ctx.movedUnit && ctx.movedUnit.id !== unit.id)) return false;
  if (cond.orbByAttack && !ctx.orbByAttack) return false;
  if (cond.orbAttackerIsSelf && !(ctx.attackerUnit && ctx.attackerUnit.id === unit.id)) return false;
  if (cond.noOtherAlliesSameRow) {
    if (unitsOf(state, unit.owner).some(function (u) {
      return u.id !== unit.id && u.row === unit.row; })) return false;
  }
  if (cond.allyCostMinExists != null) {
    if (!unitsOf(state, unit.owner).some(function (u) {
      return u.id !== unit.id &&
        (topCard(state, u).deploy_cost || 0) >=
          cond.allyCostMinExists; })) return false;
  }
  if (cond.orbDestroyedByAttack) {
    if (!ctx.orbByAttack) return false;
    if (cond.orbAttackerIsSelf &&
        (!ctx.attackerUnit || ctx.attackerUnit.id !== unit.id))
      return false;
  }
  if (cond.supportSameNameAsSupported) {
    if (!ctx.supportCard || !ctx.supportedUnit ||
        !namesIntersect(cardUnitNames(state, ctx.supportCard),
          unitNamesOf(state, ctx.supportedUnit))) return false;
  }
  if (cond.drawSkillName) {
    if (ctx.skillName !== cond.drawSkillName) return false;
  }
  if (cond.drawnSameMCName) {
    const mc = unitsOf(state, 1 - unit.owner).find(function (u) {
      return u.isMC; });
    const drawn = ctx.drawnUids || [];
    if (!mc || !drawn.some(function (uid) {
      return namesIntersect(cardUnitNames(state, cardOf(state, uid)),
        unitNamesOf(state, mc)); })) return false;
  }
  if (cond.attackerChosenBySkill) {
    const au = ctx.attackerUnit;
    if (!au || !au._chosenBySkill ||
        au._chosenBySkill[cond.attackerChosenBySkill] !== onceKeyOf(state))
      return false;
  }
  if (cond.crestUsedThisTurn) {
    const rec = state._crestUsedTurn || {};
    if (rec[unit.owner] !== onceKeyOf(state)) return false;
  }
  if (cond.stanceInEffect) {
    const ok = (unit.tempSkills || []).some(function (ts) {
      return ts.def && ts.def.name_en === cond.stanceInEffect; }) ||
      (unit.usedSkills &&
       unit.usedSkills[cond.stanceInEffect] === onceKeyOf(state));
    if (!ok) return false;
  }
  if (cond.revealCostMin != null) {
    const rc = ctx.revealedCard ||
      (ctx.revealedUids && ctx.revealedUids.length
        ? cardOf(state, ctx.revealedUids[0]) : null);
    if (!rc || (rc.deploy_cost || 0) < cond.revealCostMin) return false;
  }
  if (cond.revealSameMCName) {
    const rc = ctx.revealedCard ||
      (ctx.revealedUids && ctx.revealedUids.length
        ? cardOf(state, ctx.revealedUids[0]) : null);
    const mc = unitsOf(state, 1 - unit.owner).find(function (u) {
      return u.isMC; });
    if (!rc || !mc || !namesIntersect(
        cardUnitNames(state, rc), unitNamesOf(state, mc))) return false;
  }
  if (cond.noAlliedName) {
    if (unitsOf(state, unit.owner).some(function (u) {
      return unitNamesOf(state, u).includes(cond.noAlliedName); }))
      return false;
  }
  if (cond.selfTapped && !unit.tapped) return false;
  if (cond.otherAffinityAllyExcludingDeployed) {
    const aff = cond.otherAffinityAllyExcludingDeployed;
    const n = unitsOf(state, unit.owner).filter(function (u) {
      return u.id !== unit.id &&
        (!ctx.deployedUnit || u.id !== ctx.deployedUnit.id) &&
        affinitiesOf(state, u).includes(aff); }).length;
    if (n < 1) return false;
  }
  if (cond.allyNameExists) {
    if (!unitsOf(state, unit.owner).some(function (u) {
      return unitNamesOf(state, u).includes(cond.allyNameExists); }))
      return false;
  }
  if (cond.alliesOdd && unitsOf(state, unit.owner).length % 2 === 0)
    return false;
  if (cond.alliesEven && unitsOf(state, unit.owner).length % 2 === 1)
    return false;
  if (cond.selfAttackMin != null &&
      unitPower(state, unit) < cond.selfAttackMin) return false;
  if (cond.noBondWithSymbol) {
    if (pl.bonds.some(function (b) {
      return (cardOf(state, b.uid).symbols || []).length > 0; }))
      return false;
  }
  if (cond.attackerSymbolLess) {
    const au = ctx.attackerUnit;
    if (!au || unitSymbols(state, au).length) return false;
  }
  if (cond.growthIsMC) {
    if (!ctx.stackedUnit || !ctx.stackedUnit.isMC) return false;
  }
  if (cond.handMax != null && pl.hand.length > cond.handMax) return false;
  if (cond.selfRow && unit.row !== cond.selfRow) return false;
  if (cond.defendingAffinityAny) {
    const du = ctx.defendingUnit || ctx.targetUnit;
    if (!du || !cond.defendingAffinityAny.some(function (a) {
      return affinitiesOf(state, du).includes(a); })) return false;
  }
  if (cond.orbsMax != null && pl.orbs.length > cond.orbsMax) return false;
  if (cond.selfNotMC && unit.isMC) return false;
  if (cond.bondsMin != null && pl.bonds.length < cond.bondsMin) return false;
  if (cond.orbsMoreThanOpponent) {
    if (pl.orbs.length <= state.players[1 - unit.owner].orbs.length)
      return false;
  }
  if (cond.stackedCardSymbolAll) {
    const sc = ctx.stackedCard;
    if (!sc || !cond.stackedCardSymbolAll.every(function (sym) {
      return (sc.symbols || []).includes(sym); })) return false;
  }
  if (cond.usedSkillTextContains) {
    const nm = ctx.skillName;
    const used = ctx.usedUnit;
    if (!nm || !used) return false;
    const card = topCard(state, used);
    const ok = (card.skills || []).some(function (sk) {
      return sk.name_en === nm && sk.text_en &&
        sk.text_en.includes(cond.usedSkillTextContains); });
    if (!ok) return false;
  }
  if (cond.selfUntapped && unit.tapped) return false;
  if (cond.targetAttackMin) {
    const tu = ctx.targetUnit || ctx.defendingUnit;
    if (!tu || unitPower(state, tu) < cond.targetAttackMin) return false;
  }
  if (cond.destroyedByBackLine) {
    if (!ctx.killerUnit || ctx.killerUnit.row !== 'rearguard') return false;
  }
  if (cond.noBondNameAny) {
    const has = pl.bonds.some(function (b) {
      return namesIntersect(cardUnitNames(state, cardOf(state, b.uid)), cond.noBondNameAny); });
    if (has) return false;
  }
  if (cond.supportDeployCostMin) {
    const sc = ctx.supportCard;
    if (!sc || (sc.deploy_cost || 0) < cond.supportDeployCostMin) return false;
  }
  if (cond.leveledFromTitle) {
    const has = unit.stack.slice(0, -1).some(function (uid) {
      const c = cardOf(state, uid);
      return c && c.title_en === cond.leveledFromTitle; });
    if (!has) return false;
  }
  if (cond.otherFrontAlliesMin != null &&
        others.filter(function (u) { return u.row === 'vanguard'; }).length <
          cond.otherFrontAlliesMin) return false;
  if (cond.destroyedSymbol) {
      const du2 = ctx.targetUnit;
      if (!du2 || !unitSymbols(state, du2).includes(cond.destroyedSymbol))
        return false;
    }
  if (cond.alliesOdd && allies.length % 2 === 0) return false;
  if (cond.alliesEven && allies.length % 2 !== 0) return false;
  if (cond.alliesMoreThanEnemies && !(allies.length > unitsOf(state, 1 - owner).length)) return false;
  if (cond.noOtherAlliesSameRow && others.some(function (u) { return u.row === unit.row; })) return false;
  if (cond.enemyAffinityExists && !unitsOf(state, 1 - owner).some(function (u) {
      return affinitiesOf(state, u).includes(cond.enemyAffinityExists); })) return false;
  if (cond.noEnemiesInRow && unitsOf(state, 1 - owner)
      .some(function (u) { return u.row === cond.noEnemiesInRow; })) return false;
  if (cond.allAlliesAffinity && !(allies.length &&
      allies.every(function (u) { return affinitiesOf(state, u).includes(cond.allAlliesAffinity); }))) return false;
  if (cond.allAlliesSymbol && !(allies.length &&
      allies.every(function (u) { return unitSymbols(state, u).includes(cond.allAlliesSymbol); }))) return false;
  if (cond.crestUnitNameAny && !(ctx.crestCard &&
      namesIntersect(cardUnitNames(state, ctx.crestCard), cond.crestUnitNameAny))) return false;
  if (cond.supportCardNameAny && !(ctx.supportCard &&
      namesIntersect(cardUnitNames(state, ctx.supportCard), cond.supportCardNameAny))) return false;
  if (cond.supportedOther && !(ctx.supportedUnit && ctx.supportedUnit.id !== unit.id)) return false;
  if (cond.inCombatWithSource && !(ctx.supportedUnit &&
      state.pendingCombat &&
      ((state.pendingCombat.attackerId === unit.id &&
        state.pendingCombat.defenderId === ctx.supportedUnit.id) ||
       (state.pendingCombat.defenderId === unit.id &&
        state.pendingCombat.attackerId === ctx.supportedUnit.id)))) return false;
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
  // ---- phase6-D conditions ----
  if (cond.allyFilterCount2) {
    const c2 = cond.allyFilterCount2;
    if (allies.filter(function (u) { return unitMatchesFilter(state, unit, u, c2.filter); }).length < (c2.min || 1)) return false;
  }
  if (cond.usedSkillNameThisTurn) {
    const rec = unit.usedSkills && unit.usedSkills[cond.usedSkillNameThisTurn];
    if (rec !== onceKeyOf(state)) return false;
  }
  if (cond.bondBySupportSkill && !ctx.bondBySupportSkill) return false;
  if (cond.destroyedByMc && !ctx.destroyedByMc) return false;
  if (cond.allyFilterCount) {
    const c = cond.allyFilterCount;
    const pool = c.other ? others : allies;
    if (pool.filter(function (u) { return unitMatchesFilter(state, unit, u, c.filter); }).length < (c.min || 1)) return false;
  }
  if (cond.enemyFilterCount) {
    const c = cond.enemyFilterCount;
    if (unitsOf(state, 1 - owner).filter(function (u) {
      return unitMatchesFilter(state, unit, u, c.filter); }).length < (c.min || 1)) return false;
  }
  if (cond.fieldFilterCount) {
    const c = cond.fieldFilterCount;
    const n = allies.concat(unitsOf(state, 1 - owner)).filter(function (u) {
      return unitMatchesFilter(state, unit, u, c.filter); }).length;
    if (c.min != null && n < c.min) return false;
    if (c.max != null && n > c.max) return false;
    if (c.exact != null && n !== c.exact) return false;
  }
  if (cond.sameRowAsMC) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc || unit.row !== mc.row) return false;
  }
  if (cond.mcSymbol) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc || !unitSymbols(state, mc).includes(cond.mcSymbol)) return false;
  }
  if (cond.mcSymbolAny) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc || !cond.mcSymbolAny.some(function (x) { return unitSymbols(state, mc).includes(x); })) return false;
  }
  if (cond.mcColor) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc || !cardColors(topCard(state, mc)).includes(cond.mcColor)) return false;
  }
  if (cond.mcStackMin != null) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc || mc.stack.length < cond.mcStackMin) return false;
  }
  if (cond.opponentMcDeployCostMin != null) {
    const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
    const dc = mc ? unitDeployCost(state, mc) : null;
    if (dc == null || dc < cond.opponentMcDeployCostMin) return false;
  }
  if (cond.opponentMcRow) {
    const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
    if (!mc || mc.row !== cond.opponentMcRow) return false;
  }
  if (cond.opponentFaceDownBondsMin != null &&
      opp.bonds.filter(function (b) { return !b.faceUp; }).length < cond.opponentFaceDownBondsMin) return false;
  if (cond.opponentFaceUpBondsMin != null &&
      opp.bonds.filter(function (b) { return b.faceUp; }).length < cond.opponentFaceUpBondsMin) return false;
  if (cond.faceUpBondSymbolCount) {
    const c = cond.faceUpBondSymbolCount;
    if (pl.bonds.filter(function (b) {
      return b.faceUp && cardSymbolsOf(state, cardOf(state, b.uid)).includes(c.symbol);
    }).length < c.min) return false;
  }
  if (cond.bondNameAnyCount) {
    const c = cond.bondNameAnyCount;
    if (pl.bonds.filter(function (b) {
      return b.faceUp && namesIntersect(cardUnitNames(state, cardOf(state, b.uid)), c.names);
    }).length < c.min) return false;
  }
  if (cond.bondSymbolAnyCount) {
    const c = cond.bondSymbolAnyCount;
    if (pl.bonds.filter(function (b) {
      return b.faceUp && c.symbols.some(function (x) {
        return cardSymbolsOf(state, cardOf(state, b.uid)).includes(x); });
    }).length < c.min) return false;
  }
  if (cond.bondAffinityAnyCount) {
    const c = cond.bondAffinityAnyCount;
    if (pl.bonds.filter(function (b) {
      return b.faceUp && c.affinities.some(function (x) {
        return cardAffinitiesOf(state, cardOf(state, b.uid)).includes(x); });
    }).length < c.min) return false;
  }
  if (cond.bondOnlySymbol) {
    // no face-up bond without the symbol (face-down bonds have no text)
    if (pl.bonds.some(function (b) {
      return b.faceUp && !cardSymbolsOf(state, cardOf(state, b.uid)).includes(cond.bondOnlySymbol);
    })) return false;
  }
  if (cond.bondSameNameAsMCCount != null) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc) return false;
    const names = unitNamesOf(state, mc);
    if (pl.bonds.filter(function (b) {
      return b.faceUp && namesIntersect(cardUnitNames(state, cardOf(state, b.uid)), names);
    }).length < cond.bondSameNameAsMCCount) return false;
  }
  if (cond.alliesMoreOrEqualEnemies && !(allies.length >= unitsOf(state, 1 - owner).length)) return false;
  if (cond.alliesFewerOrEqualEnemies && !(allies.length <= unitsOf(state, 1 - owner).length)) return false;
  if (cond.weaponAffinityCountMin != null) {
    const weapons = ['Sword','Lance','Axe','Bow','Tome','Staff','Stone','Shuriken','Fang','Dragonstone','Dagger','Brawl'];
    if (affinitiesOf(state, unit).filter(function (a) { return weapons.includes(a); }).length < cond.weaponAffinityCountMin) return false;
  }
  if (cond.unitNamePresentAnySide) {
    const names = cond.unitNamePresentAnySide;
    const present = allies.concat(unitsOf(state, 1 - owner)).some(function (u) {
      return u.id !== unit.id && namesIntersect(unitNamesOf(state, u), names); });
    if (!present) return false;
  }
  if (cond.enemyUnitNameAny) {
    if (!unitsOf(state, 1 - owner).some(function (u) {
      return namesIntersect(unitNamesOf(state, u), cond.enemyUnitNameAny); })) return false;
  }
  if (cond.supportAffinityAll && !(sc && cond.supportAffinityAll.every(function (a) {
    return cardAffinitiesOf(state, sc).includes(a); }))) return false;
  if (cond.supportSymbolAll && !(sc && cond.supportSymbolAll.every(function (x) {
    return cardSymbolsOf(state, sc).includes(x); }))) return false;
  if (cond.targetLeveledUp && !(tu && isLeveledUp(state, tu))) return false;
  if (cond.targetNotLeveledUp && !(tu && !isLeveledUp(state, tu))) return false;
  if (cond.targetAttackMax != null && !(tu && unitPower(state, tu) <= cond.targetAttackMax)) return false;
  if (cond.targetUnitNameAny && !(tu && namesIntersect(unitNamesOf(state, tu), cond.targetUnitNameAny))) return false;
  if (cond.opponentBoundlessMin != null && opp.infinite.length < cond.opponentBoundlessMin) return false;
  if (cond.boundlessMin != null && pl.infinite.length < cond.boundlessMin) return false;
  if (cond.destroyedEnemyThisTurn && unit.destroyedEnemyTurnKey !== onceKeyOf(state)) return false;
  if (cond.attackedThisTurn && unit.attackedTurnKey !== onceKeyOf(state)) return false;
  if (cond.movedThisTurn && unit.movedTurnKey !== onceKeyOf(state)) return false;
  if (cond.retreatFilterCount) {
    const c = cond.retreatFilterCount;
    if (pl.retreat.filter(function (uid) {
      return cardFieldsMatch(state, unit, cardOf(state, uid), c.filter); }).length < (c.min || 1)) return false;
  }
  if (cond.handFilterCount) {
    const c = cond.handFilterCount;
    if (pl.hand.filter(function (uid) {
      return cardFieldsMatch(state, unit, cardOf(state, uid), c.filter); }).length < (c.min || 1)) return false;
  }
  if (cond.bondFilterCount) {
    const c = cond.bondFilterCount;
    if (pl.bonds.filter(function (b) {
      return b.faceUp && cardFieldsMatch(state, unit, cardOf(state, b.uid), c.filter);
    }).length < (c.min || 1)) return false;
  }
  if (cond.noOtherAlliesExceptNames) {
    if (others.some(function (u) {
      return !namesIntersect(unitNamesOf(state, u), cond.noOtherAlliesExceptNames); })) return false;
  }
  if (cond.onlyUnitsNames) {
    // "this unit and X are your only units": every other ally is a listed
    // name, each listed name is present, and no extra units.
    if (allies.length !== cond.onlyUnitsNames.length + 1) return false;
    if (others.some(function (u) {
      return !namesIntersect(unitNamesOf(state, u), cond.onlyUnitsNames); })) return false;
    if (!cond.onlyUnitsNames.every(function (n) {
      return others.some(function (u) { return unitNamesOf(state, u).includes(n); }); })) return false;
  }
  if (cond.selfAndMcOnly) {
    if (!(allies.length === 2 && allies.some(function (u) { return u.isMC; }) && !unit.isMC)) return false;
  }
  if (cond.enemyAttackMinCount) {
    const c = cond.enemyAttackMinCount;
    if (unitsOf(state, 1 - owner).filter(function (u) {
      return unitPower(state, u) >= c.attack; }).length < (c.min || 1)) return false;
  }
  // ---- phase6-D2 conditions ----
  if (cond.anyOfConditions && !cond.anyOfConditions.some(function (c) {
    return conditionOk(state, unit, c, ctx); })) return false;
  if (cond.allyFilterCount) {
    const c = cond.allyFilterCount;
    const pool = c.other ? others : allies;
    const n = pool.filter(function (u) {
      return unitMatchesFilter(state, unit, u, c.filter); }).length;
    if (c.max != null && n > c.max) return false;
    if (c.exact != null && n !== c.exact) return false;
  }
  if (cond.enemyFilterCount) {
    const c = cond.enemyFilterCount;
    const n = unitsOf(state, 1 - owner).filter(function (u) {
      return unitMatchesFilter(state, unit, u, c.filter); }).length;
    if (c.max != null && n > c.max) return false;
    if (c.exact != null && n !== c.exact) return false;
  }
  if (cond.allAlliesFilter && !(allies.length && allies.every(function (u) {
    return unitMatchesFilter(state, unit, u, cond.allAlliesFilter); }))) return false;
  if (cond.allEnemiesFilter && !(unitsOf(state, 1 - owner).length &&
    unitsOf(state, 1 - owner).every(function (u) {
      return unitMatchesFilter(state, unit, u, cond.allEnemiesFilter); }))) return false;
  if (cond.noAllyFilter && allies.some(function (u) {
    return unitMatchesFilter(state, unit, u, cond.noAllyFilter); })) return false;
  if (cond.noEnemyFilter && unitsOf(state, 1 - owner).some(function (u) {
    return unitMatchesFilter(state, unit, u, cond.noEnemyFilter); })) return false;
  if (cond.mcUnitNameAny) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc || !namesIntersect(unitNamesOf(state, mc), cond.mcUnitNameAny)) return false;
  }
  if (cond.mcAffinity) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc || !affinitiesOf(state, mc).includes(cond.mcAffinity)) return false;
  }
  if (cond.mcRow) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc || mc.row !== cond.mcRow) return false;
  }
  if (cond.opponentMcAffinity) {
    const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
    if (!mc || !affinitiesOf(state, mc).includes(cond.opponentMcAffinity)) return false;
  }
  if (cond.opponentMcSymbol) {
    const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
    if (!mc || !unitSymbols(state, mc).includes(cond.opponentMcSymbol)) return false;
  }
  if (cond.opponentMcDeployCostMax != null) {
    const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
    const dc = mc ? unitDeployCost(state, mc) : null;
    if (dc == null || dc > cond.opponentMcDeployCostMax) return false;
  }
  if (cond.opponentMcAttackGreaterThanSelf) {
    const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
    if (!mc || !(unitPower(state, mc) > unitPower(state, unit))) return false;
  }
  if (cond.selfAffinity && !affinitiesOf(state, unit).includes(cond.selfAffinity)) return false;
  if (cond.selfSymbol && !unitSymbols(state, unit).includes(cond.selfSymbol)) return false;
  if (cond.selfStackMax != null && unit.stack.length > cond.selfStackMax) return false;
  if (cond.selfDeployCostMin != null) {
    const dc = unitDeployCost(state, unit);
    if (dc == null || dc < cond.selfDeployCostMin) return false;
  }
  if (cond.selfDeployCostMax != null) {
    const dc = unitDeployCost(state, unit);
    if (dc == null || dc > cond.selfDeployCostMax) return false;
  }
  if (cond.supportSameNameAsMC) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!sc || !mc || !namesIntersect(cardUnitNames(state, sc),
      unitNamesOf(state, mc))) return false;
  }
  if (cond.supportUnitNameNot && !(sc &&
    !cardUnitNames(state, sc).includes(cond.supportUnitNameNot))) return false;
  if (cond.opponentSupportDeployCostMin != null ||
      cond.opponentSupportDeployCostMax != null ||
      cond.opponentSupportAffinity || cond.opponentSupportSymbol ||
      cond.opponentSupportUnitNameAny) {
    let osc = ctx.opponentSupportCard || null;
    if (!osc && state.pendingCombat) {
      const c = state.pendingCombat;
      const mySide = c.attackerPlayer === owner ? 'atk' : 'def';
      const oppSide = mySide === 'atk' ? 'def' : 'atk';
      const uid = c[oppSide + 'SupportUid'];
      if (uid) osc = cardOf(state, uid);
    }
    if (!osc) return false;
    if (cond.opponentSupportDeployCostMin != null &&
        num(osc.deployCost) < cond.opponentSupportDeployCostMin) return false;
    if (cond.opponentSupportDeployCostMax != null &&
        num(osc.deployCost) > cond.opponentSupportDeployCostMax) return false;
    if (cond.opponentSupportAffinity &&
        !cardAffinitiesOf(state, osc).includes(cond.opponentSupportAffinity)) return false;
    if (cond.opponentSupportSymbol &&
        !cardSymbolsOf(state, osc).includes(cond.opponentSupportSymbol)) return false;
    if (cond.opponentSupportUnitNameAny &&
        !namesIntersect(cardUnitNames(state, osc),
          cond.opponentSupportUnitNameAny)) return false;
  }
  if (cond.attackerAffinityAny && !(ctx.attackerUnit &&
    cond.attackerAffinityAny.some(function (a) {
      return affinitiesOf(state, ctx.attackerUnit).includes(a); }))) return false;
  if (cond.attackerAffinityNot && !(ctx.attackerUnit &&
    !affinitiesOf(state, ctx.attackerUnit).includes(cond.attackerAffinityNot))) return false;
  if (cond.attackerDeployCostMin != null && !(ctx.attackerUnit &&
    unitDeployCost(state, ctx.attackerUnit) != null &&
    unitDeployCost(state, ctx.attackerUnit) >= cond.attackerDeployCostMin)) return false;
  if (cond.attackerDeployCostMax != null && !(ctx.attackerUnit &&
    unitDeployCost(state, ctx.attackerUnit) != null &&
    unitDeployCost(state, ctx.attackerUnit) <= cond.attackerDeployCostMax)) return false;
  if (cond.attackerAttackMin != null && !(ctx.attackerUnit &&
    unitPower(state, ctx.attackerUnit) >= cond.attackerAttackMin)) return false;
  if (cond.attackerAttackMax != null && !(ctx.attackerUnit &&
    unitPower(state, ctx.attackerUnit) <= cond.attackerAttackMax)) return false;
  if (cond.attackerRow && !(ctx.attackerUnit &&
    ctx.attackerUnit.row === cond.attackerRow)) return false;
  if (cond.defendingAffinityAny && !(ctx.defendingUnit &&
    cond.defendingAffinityAny.some(function (a) {
      return affinitiesOf(state, ctx.defendingUnit).includes(a); }))) return false;
  if (cond.defendingSymbol && !(ctx.defendingUnit &&
    unitSymbols(state, ctx.defendingUnit).includes(cond.defendingSymbol))) return false;
  if (cond.targetSymbolAny && !(tu && cond.targetSymbolAny.some(function (x) {
    return unitSymbols(state, tu).includes(x); }))) return false;
  if (cond.targetAffinityAny && !(tu && cond.targetAffinityAny.some(function (a) {
    return affinitiesOf(state, tu).includes(a); }))) return false;
  if (cond.bondOnlyAffinity && pl.bonds.some(function (b) {
    return b.faceUp && !cardAffinitiesOf(state, cardOf(state, b.uid))
      .includes(cond.bondOnlyAffinity); })) return false;
  if (cond.noNonSymbolBond && pl.bonds.some(function (b) {
    return b.faceUp && !cardSymbolsOf(state, cardOf(state, b.uid))
      .includes(cond.noNonSymbolBond); })) return false;
  if (cond.faceDownBondsMin != null &&
      pl.bonds.filter(function (b) { return !b.faceUp; }).length < cond.faceDownBondsMin) return false;
  if (cond.faceUpBondsMax != null &&
      pl.bonds.filter(function (b) { return b.faceUp; }).length > cond.faceUpBondsMax) return false;
  if (cond.bondsLessThanOpponent && !(pl.bonds.length < opp.bonds.length)) return false;
  if (cond.bondsLessOrEqualOpponent && !(pl.bonds.length <= opp.bonds.length)) return false;
  if (cond.handExact != null && pl.hand.length !== cond.handExact) return false;
  if (cond.orbsExact != null && pl.orbs.length !== cond.orbsExact) return false;
  if (cond.opponentRetreatFilterCount) {
    const c = cond.opponentRetreatFilterCount;
    if (opp.retreat.filter(function (uid) {
      return cardFieldsMatch(state, unit, cardOf(state, uid), c.filter);
    }).length < (c.min || 1)) return false;
  }
  if (cond.leveledThisTurnAllyCount) {
    const c = cond.leveledThisTurnAllyCount;
    const pool = c.other ? others : allies;
    if (pool.filter(function (u) {
      return u.leveledTurnKey === onceKeyOf(state) &&
        (!c.filter || unitMatchesFilter(state, unit, u, c.filter));
    }).length < (c.min || 1)) return false;
  }
  if (cond.beginningPhase && !state._inBeginningPhase) return false;
  if (cond.deploymentPhase && state.phase !== 'deploy') return false;
  if (cond.bondPhase && state.phase !== 'bond') return false;
  if (cond.actionPhase && state.phase !== 'action') return false;
  if (cond.mcLacksSkillName) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc) return false;
    const has = effectsFor(state, codeOf(state, topUid(mc))).some(function (d) {
      return d.name_en === cond.mcLacksSkillName; }) ||
      (mc.tempSkills || []).some(function (ts) {
        return ts.def && ts.def.name_en === cond.mcLacksSkillName; }) ||
      dynamicDefsFor(state, mc).some(function (d) {
        return d.name_en === cond.mcLacksSkillName; });
    if (has) return false;
  }
  if (cond.combatDestroyed && !ctx.combatDestroyed) return false;
  if (cond.combatDestroyedMc && !ctx.combatDestroyedMc) return false;
  if (cond.supportedIsAttacker && !(ctx.supportedUnit && ctx.attackerUnit &&
    ctx.supportedUnit.id === ctx.attackerUnit.id)) return false;
  if (cond.supportedIsDefender && !(ctx.supportedUnit && ctx.defendingUnit &&
    ctx.supportedUnit.id === ctx.defendingUnit.id)) return false;
  if (cond.mcSymbolAny2) {
    const mc = allies.find(function (u) { return u.isMC; });
    if (!mc || !cond.mcSymbolAny2.some(function (x) {
      return unitSymbols(state, mc).includes(x); })) return false;
  }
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
    case 'stackUnder': return Math.max(0, src.stack.length - 1);
    case 'stackCards': return src.stack.length;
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
    case 'leveledAllies':
      return allies.filter(function (u) { return isLeveledUp(state, u); }).length;
    case 'otherLeveledAllies':
      return others.filter(function (u) { return isLeveledUp(state, u); }).length;
    case 'opponentFaceDownBonds':
      return state.players[1 - owner].bonds.filter(function (b) { return !b.faceUp; }).length;
    case 'bondNameCount':
      return pl.bonds.filter(function (b) {
        return b.faceUp && cardUnitNames(state, cardOf(state, b.uid)).includes(ef.unitName);
      }).length;
    case 'namedAllies':
      return allies.filter(function (u) {
        return unitNamesOf(state, u).includes(ef.unitName); }).length;
    case 'otherNamedSymbolAllies':
      return others.filter(function (u) {
        return unitSymbols(state, u).includes(ef.symbol); }).length;
    case 'affinityBondCards':
      return pl.bonds.filter(function (b) {
        return b.faceUp && cardAffinitiesOf(state, cardOf(state, b.uid)).includes(ef.affinity);
      }).length;
    case 'symbolBondCards':
      return pl.bonds.filter(function (b) {
        return b.faceUp && cardSymbolsOf(state, cardOf(state, b.uid)).includes(ef.symbol);
      }).length;
    case 'allyFilter':
      return (ef.other ? others : allies).filter(function (u) {
        return unitMatchesFilter(state, src, u, ef.filter); }).length;
    case 'enemyFilter':
      return unitsOf(state, 1 - owner).filter(function (u) {
        return unitMatchesFilter(state, src, u, ef.filter); }).length;
    case 'bondFilter':
      return pl.bonds.filter(function (b) {
        return b.faceUp && cardFieldsMatch(state, src, cardOf(state, b.uid), ef.filter); }).length;
    case 'bondNameAny':
      return pl.bonds.filter(function (b) {
        return b.faceUp && namesIntersect(cardUnitNames(state, cardOf(state, b.uid)), ef.names || []); }).length;
    case 'bondSameNameAsMC': {
      const mc = allies.find(function (u) { return u.isMC; });
      if (!mc) return 0;
      const names = unitNamesOf(state, mc);
      return pl.bonds.filter(function (b) {
        return b.faceUp && namesIntersect(cardUnitNames(state, cardOf(state, b.uid)), names); }).length;
    }
    case 'bondSkillCards':
      return pl.bonds.filter(function (b) {
        return b.faceUp && (cardOf(state, b.uid).skills || []).some(function (sk) {
          return /^(BOND|Bond Skill|\[BOND\])/.test(sk.text_en || ''); }); }).length;
    case 'distinctAffinityNames': {
      const names = {};
      allies.concat(unitsOf(state, 1 - owner)).forEach(function (u) {
        if (affinitiesOf(state, u).includes(ef.affinity))
          unitNamesOf(state, u).forEach(function (n) { names[n] = true; });
      });
      return Object.keys(names).length;
    }
    case 'sameRowOtherAllies':
      return others.filter(function (u) { return u.row === src.row; }).length;
    case 'retreatFilter':
      return pl.retreat.filter(function (uid) {
        return cardFieldsMatch(state, src, cardOf(state, uid), ef.filter); }).length;
    case 'handFilter':
      return pl.hand.filter(function (uid) {
        return cardFieldsMatch(state, src, cardOf(state, uid), ef.filter); }).length;
    case 'opponentFaceDownBonds':
      return state.players[1 - owner].bonds.filter(function (b) {
        return !b.faceUp; }).length;
    case 'leveledThisTurnAllies':
      return allies.filter(function (u) {
        return u.leveledTurnKey === onceKeyOf(state) &&
          (!ef.other || u.id !== src.id); }).length;
    case 'bondNameCount2':
      return pl.bonds.filter(function (b) {
        return b.faceUp && namesIntersect(
          cardUnitNames(state, cardOf(state, b.uid)), ef.names || []); }).length;
    case 'opponentBonds':
      return state.players[1 - owner].bonds.length;
    default: return 1;
  }
}
function auraPower(state, unit) {
  if (state._auraDepth && state._auraDepth[unit.id]) return 0;
  state._auraDepth = state._auraDepth || {};
  state._auraDepth[unit.id] = true;
  let sum = 0;
  try {
  [unit.owner, 1 - unit.owner].forEach(function (srcOwner) {
    unitsOf(state, srcOwner).forEach(function (src) {
      if (skillsSuppressed(src)) return;
      const loseInfo = auraLoseSkillInfo(state, src);
      if (loseInfo.all) return;
      effectsFor(state, codeOf(state, topUid(src))).forEach(function (e) {
        if (e.trigger !== 'aura' || !e.effect || e.effect.type !== 'power') return;
        if (loseInfo.names.includes(e.name_en)) return;
        if (!auraTargetMatches(state, src, unit, e)) return;
        if (!conditionOk(state, src, e.condition, null)) return;
        sum += (e.effect.amount || 0) * auraPerCount(state, src, e.effect);
      });
    });
  });
  dynamicDefsFor(state, unit).forEach(function (e) {
    if (e.trigger === 'aura' && e.effect && e.effect.type === 'power' &&
        conditionOk(state, unit, e.condition, null))
      sum += (e.effect.amount || 0) * auraPerCount(state, unit, e.effect);
  });
  } finally { delete state._auraDepth[unit.id]; }
  return sum;
}
/* 支援力（卡面 + 手動修正 manualSupport）。手動修正以「被支援單位」計：
   該單位戰鬥支援成功時加進支援加成；比照 manualPower，回合結束不自動清除。 */
function supportValueOf(state, unit) {
  const c = (unit.tempCopy && state.cards[unit.tempCopy.code])
    ? state.cards[unit.tempCopy.code] : topCard(state, unit);
  return num(c.support) + (unit.manualSupport || 0);
}
function unitPower(state, unit) {
  const setStack = auraAppliesTo(state, unit, 'powerSetStack', null);
  if (setStack) return unit.stack.length * (setStack.def.effect.amount || 10);
  const c = topCard(state, unit);
  const temp = (unit.tempEffects || []).reduce(function (a, e) { return a + (e.amount || 0); }, 0);
  let v = num(c.attack) + auraPower(state, unit) + (unit.tempPower || 0) + temp + (unit.manualPower || 0);
  if (unit.powerDoubleExpiresAfterPlayer != null) v *= 2;
  return v;
}

/* ---------- target / card choice helpers ---------- */
function unitMatchesFilter(state, srcUnit, unit, f) {
  if (f && f.sameNameAsSkillRetreatCards) {
    const names = state._lastSkillRetreatNames || [];
    if (!namesIntersect(unitNamesOf(state, unit), names)) return false;
  }
  if (f && f.sameNameAsDestroyed) {
    const names = state._lastDestroyedNames || [];
    if (!namesIntersect(unitNamesOf(state, unit), names)) return false;
  }
  if (f && f.tappedAsCostOfSkill) {
    const ids = (state._costTapped || {})[
      f.tappedAsCostOfSkill + ':' + onceKeyOf(state)] || [];
    if (!ids.includes(unit.id)) return false;
  }
  if (!f) return true;
  if (f.anyOf) {
    const rest = Object.assign({}, f); delete rest.anyOf;
    if (!f.anyOf.some(function (sub) {
      return unitMatchesFilter(state, srcUnit, unit, sub); })) return false;
    return unitMatchesFilter(state, srcUnit, unit, rest);
  }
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
  if (f.classChanged && !isClassChangedUnit(state, unit) && !unit.classChanged) return false;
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
  if (f.leveledUp && !isLeveledUp(state, unit)) return false;
  if (f.notLeveledUp && isLeveledUp(state, unit)) return false;
  if (f.notClassChanged && isClassChangedUnit(state, unit)) return false;
  if (f.attackEqual != null && unitPower(state, unit) !== f.attackEqual) return false;
  if (f.attackLessThanSource && srcUnit &&
      !(unitPower(state, unit) < unitPower(state, srcUnit))) return false;
  if (f.attackExceedsSource && srcUnit &&
      !(unitPower(state, unit) > unitPower(state, srcUnit))) return false;
  if (f.attackBoostMin != null &&
      unitPower(state, unit) - num(topCard(state, unit).attack) < f.attackBoostMin) return false;
  if (f.hasSkillNameAny) {
    const top2 = cardOf(state, topUid(unit));
    if (!(top2.skills || []).some(function (sk) {
      return f.hasSkillNameAny.includes(sk.name_en); })) return false;
  }
  if (f.hasLegendarySkill) {
    const top2 = cardOf(state, topUid(unit));
    if (!(top2.skills || []).some(function (sk) {
      return /Legendary/.test(sk.name_en || ''); })) return false;
  }
  if (f.colorAny && !f.colorAny.some(function (c) {
    return cardColors(card).includes(c); })) return false;
  if (f.supportEqual != null && num(card.support) !== f.supportEqual) return false;
  if (f.supportX && card.support != null && card.support !== 'X') return false;
  if (f.hasSkillNameAny2) {
    if (!(card.skills || []).some(function (sk) { return f.hasSkillNameAny2.includes(sk.name_en); })) return false;
  }
  if (f.symbolLess === false && !unitSymbols(state, unit).length) return false;
  if (f.colorNot && cardColors(card).includes(f.colorNot)) return false;
  if (f.supportMin != null && num(card.support) < f.supportMin) return false;
  if (f.supportMax != null && num(card.support) > f.supportMax) return false;
  if (f.leveledThisTurn && unit.leveledTurnKey !== onceKeyOf(state)) return false;
  if (f.movedThisTurn && unit.movedTurnKey !== onceKeyOf(state)) return false;
  if (f.hasUnionSkill && !cardSkillTextHas(card, 'Union Skill')) return false;
  if (f.hasCarnageForm && !cardSkillTextHas(card, 'Carnage Form')) return false;
  if (f.hasBondSkill && !(card.skills || []).some(function (sk) {
    return /^(BOND|Bond|\[BOND\])/.test(sk.text_en || ''); })) return false;
  if (f.hasSkillText && !cardSkillTextHas(card, f.hasSkillText)) return false;
  if (f.notInCombat && state.pendingCombat &&
      (state.pendingCombat.attackerId === unit.id ||
       state.pendingCombat.defenderId === unit.id)) return false;
  if (f.attackBoostMin != null &&
      unitPower(state, unit) - num(card.attack) < f.attackBoostMin) return false;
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
  // B22-008SR: Aether may destroy opponent MC when no non-MC enemies.
  try {
    const aether = effectsFor(state, codeOf(state, topUid(srcUnit))).some(function (d) {
      return d.trigger === 'aura' && d.effect &&
        d.effect.type === 'aetherMcTarget' &&
        d.effect.skillName === def.name_en &&
        conditionOk(state, srcUnit, d.condition, null);
    });
    if (aether && def.target === 'chooseEnemy') {
      const enemies = unitsOf(state, 1 - srcUnit.owner);
      if (!enemies.some(function (u) { return !u.isMC; }))
        return enemies.filter(function (u) { return u.isMC; });
    }
  } catch (e) { /* fall through */ }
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
  return pool.filter(function (u) {
    return unitMatchesFilter(state, srcUnit, u, def.targetFilter) &&
      !cannotBeTargetedBy(state, u, srcUnit.owner); });
}
function bondCardExtraNames(state, uid) {
  for (let q = 0; q < 2; q++) {
    const b = state.players[q].bonds.find(function (x) { return x.uid === uid; });
    if (!b || !b.faceUp) continue;
    const has = effectsFor(state, codeOf(state, uid)).some(function (d) {
      return d.trigger === 'aura' && d.effect &&
        d.effect.type === 'bondSameNameAsMC'; });
    if (!has) return [];
    const mc = unitsOf(state, q).find(function (u) { return u.isMC; });
    return mc ? unitNamesOf(state, mc) : [];
  }
  return [];
}
function bondCannotFlipDown(state, uid) {
  for (let q = 0; q < 2; q++) {
    const b = state.players[q].bonds.find(function (x) { return x.uid === uid; });
    if (!b || !b.faceUp) continue;
    return effectsFor(state, codeOf(state, uid)).some(function (d) {
      return d.trigger === 'aura' && d.effect &&
        d.effect.type === 'bondCannotFlipDown'; });
  }
  return false;
}
function cardMatchesFilter(state, srcUnit, uid, f) {
  if (!f) return true;
  if (f.anyOf) {
    const rest = Object.assign({}, f); delete rest.anyOf;
    if (!f.anyOf.some(function (sub) {
      return cardMatchesFilter(state, srcUnit, uid, sub); })) return false;
    return cardMatchesFilter(state, srcUnit, uid, rest);
  }
  const card = cardOf(state, uid);
  const cardNames = cardUnitNames(state, card).concat(bondCardExtraNames(state, uid));
  if (f.sameNameAsMC) {
    const mc = unitsOf(state, srcUnit.owner).find(function (u) {
      return u.isMC; });
    if (!mc || !namesIntersect(cardNames, unitNamesOf(state, mc)))
      return false;
  }
  if (f.hasSkillName) {
    if (!(card.skills || []).some(function (sk) {
      return sk.name_en === f.hasSkillName; })) return false;
  }
  if (f.hasCrestPower) {
    if (!(card.skills || []).some(function (sk) {
      return sk.text_en && sk.text_en.includes('Crest Power'); }))
      return false;
  }
  if (f.sameNameAsSkillRetreatCards) {
    const names = state._lastSkillRetreatNames || [];
    if (!namesIntersect(cardNames, names)) return false;
  }
  if (f.sameWeaponAffinityAsDestroyed) {
    const affs = state._lastDestroyedWeaponAffinities || [];
    const mine = (card.affinities || []).filter(function (a) {
      return ['Sword','Lance','Axe','Bow','Tome','Staff','Dragonstone','Knife','Beast','Fang','Claw','Breath','Stone'].includes(a); });
    if (!mine.some(function (a) { return affs.includes(a); })) return false;
  }
  if (f.supportEmblem) {
    const ok = (card.skills || []).some(function (sk) {
      return sk.name_en && sk.name_en.includes(f.supportEmblem); });
    if (!ok) return false;
  }
  if (f.unitName && !cardNames.includes(f.unitName)) return false;
  if (f.unitNameNot && cardNames.includes(f.unitNameNot)) return false;
  if (f.unitNameAny && !namesIntersect(cardNames, f.unitNameAny)) return false;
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
  if (f.sameNameAsAlly) {
    const allyNames = [];
    unitsOf(state, srcUnit.owner).filter(function (u) { return u !== srcUnit; })
      .forEach(function (u) { unitNamesOf(state, u).forEach(function (n) { allyNames.push(n); }); });
    if (!namesIntersect(cardUnitNames(state, card), allyNames)) return false;
  }
  if (f.supportSkillName && !(card.skills || []).some(function (sk) {
    return sk.name_en === f.supportSkillName; })) return false;
  if (f.colorAny && !f.colorAny.some(function (c) {
    return cardColors(card).includes(c); })) return false;
  if (f.affinityNot && cardAffinitiesOf(state, card).includes(f.affinityNot)) return false;
  if (f.supportEqual != null && num(card.support) !== f.supportEqual) return false;
  if (f.supportMin != null && num(card.support) < f.supportMin) return false;
  if (f.attackMin != null && num(card.attack) < f.attackMin) return false;
  if (f.attackMax != null && num(card.attack) > f.attackMax) return false;
  if (f.hasClassChangeCost && card.classChangeCost == null) return false;
  if (f.hasSkillName && !hasSkillNamed(card, f.hasSkillName)) return false;
  if (f.hasCrestPower && !cardHasCrestPower(card)) return false;
  if (f.deployCostNotZero) {
    const dc0 = deployCostOf(state, srcUnit.owner, card);
    if (dc0 == null || dc0 === 0) return false;
  }
  if (f.deployCostEqualOrbs) {
    const dc0 = deployCostOf(state, srcUnit.owner, card);
    if (dc0 == null || dc0 !== state.players[srcUnit.owner].orbs.length) return false;
  }
  if (f.sameSymbolAsMC) {
    const mc3 = unitsOf(state, srcUnit.owner).find(function (u) { return u.isMC; });
    if (!mc3 || !cardSymbolsOf(state, card).some(function (x) {
      return unitSymbols(state, mc3).includes(x); })) return false;
  }
  if (f.noSharedSymbolWithAlly) {
    const allySyms = [];
    unitsOf(state, srcUnit.owner).forEach(function (u) {
      unitSymbols(state, u).forEach(function (x) {
        if (!allySyms.includes(x)) allySyms.push(x); }); });
    if (cardSymbolsOf(state, card).some(function (x) {
      return allySyms.includes(x); })) return false;
  }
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
  else if (def.target === 'chooseOpponentBondCard') {
    const f4 = def.targetFilter || {};
    pool = state.players[1 - srcUnit.owner].bonds.filter(function (b) {
      return (!f4.faceUp || b.faceUp) && (!f4.faceDown || !b.faceUp);
    }).map(function (b) { return b.uid; });
  } else if (def.target === 'chooseOpponentRetreatCard') {
    pool = state.players[1 - srcUnit.owner].retreat.slice();
  } else if (def.target === 'chooseOpponentInfiniteCard') {
    pool = state.players[1 - srcUnit.owner].infinite.slice();
  }
  else if (def.target === 'chooseAnyOrbCard') {
    pool = pl.orbs.map(orbUid).concat(
      state.players[1 - srcUnit.owner].orbs.map(orbUid));
  }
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
          'chooseHandOrRetreatCard', 'chooseOpponentBondCard',
          'chooseOpponentRetreatCard', 'chooseOpponentInfiniteCard',
          'chooseAnyOrbCard'].includes(def.target);
}

/* ---------- pending choices (triggered effects) ---------- */
function queueChoice(state, choice) {
  choice.id = 'ch' + (state.nextChoiceId++);
  const top = (state._effectStack || []).slice(-1)[0];
  if (top && choice.effectOwner == null) {
    choice.effectOwner = top.owner;
    choice.effectName = top.name;
    choice.effectTrigger = top.trigger;
  }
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
  state._effectStack = state._effectStack || [];
  state._effectStack.push({ owner: srcUnit.owner, name: def.name_en || null,
    trigger: def.trigger || null, srcUnitId: srcUnit.id });
  try { return applyEffectInner(state, srcUnit, def, ctx); }
  finally { state._effectStack.pop(); }
}
function applyEffectInner(state, srcUnit, def, ctx) {
  if (def.name_en && state.units[srcUnit.id] === srcUnit) {
    srcUnit.usedSkills = srcUnit.usedSkills || {};
    srcUnit.usedSkills[def.name_en] = onceKeyOf(state);
    srcUnit.usedSkillCounts = srcUnit.usedSkillCounts || {};
    const rec = srcUnit.usedSkillCounts[def.name_en];
    if (rec && rec.key === onceKeyOf(state)) rec.count++;
    else srcUnit.usedSkillCounts[def.name_en] = { key: onceKeyOf(state), count: 1 };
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
    if (ef.per) amount = amount * (ef.per === 'costCount' ? (ctx.costCount || 0)
      : ef.per === 'revealedNameCount'
      ? (ctx.revealedNames || []).filter(function (n) {
          return n === ef.unitName; }).length
      : ef.per === 'revealedAffinityCount'
      ? (ctx.revealedUids || []).filter(function (uid) {
          return cardAffinitiesOf(state, cardOf(state, uid))
            .includes(ef.affinity); }).length
      : auraPerCount(state, srcUnit, ef));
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
    const protectedMove = cannotBeMovedAura(state, unit, owner);
    if (protectedMove) {
      log(state, unit.owner, unitName(state, unit) + ' 不可被技能效果移動。', codeOf(state, topUid(unit)));
      return;
    }
    const fromRow = unit.row;
    unit.movedTurnKey = onceKeyOf(state);
    unit.row = unit.row === 'vanguard' ? 'rearguard' : 'vanguard';
    log(state, owner, '[' + label + '] ' + unitName(state, unit) + ' 移動至' + (unit.row === 'vanguard' ? '前衛' : '後衛') + '。', srcCode);
    const moveCtx = { movedUnit: unit, movedBySkill: true,
      movedFromRow: fromRow, movedToRow: unit.row, skillName: def.name_en || null };
    triggerEffects(state, unit, 'onMoved', moveCtx);
    unitsOf(state, unit.owner).slice().forEach(function (u) {
      if (u.id !== unit.id) triggerEffects(state, u, 'onAllyMoved', moveCtx);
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
      else if (t === 'allAllies') unitsOf(state, owner).forEach(function (u) {
        if (unitMatchesFilter(state, srcUnit, u, def.targetFilter))
          powerTo(u, ef.amount || 0); });
      else if (t === 'otherAllies') unitsOf(state, owner).forEach(function (u) { if (u.id !== srcUnit.id && unitMatchesFilter(state, srcUnit, u, def.targetFilter)) powerTo(u, ef.amount || 0); });
      else if (t === 'allEnemies') unitsOf(state, 1 - owner).forEach(function (u) { if (unitMatchesFilter(state, srcUnit, u, def.targetFilter)) powerTo(u, ef.amount || 0); });
      else if (t === 'opponentMC') powerTo(unitsOf(state, 1 - owner).find(function (u) { return u.isMC; }), ef.amount || 0);
      else if (t === 'allUnits') [0, 1].forEach(function (q) { unitsOf(state, q).forEach(function (u) { if (unitMatchesFilter(state, srcUnit, u, def.targetFilter)) powerTo(u, ef.amount || 0); }); });
      else if (t === 'namedAlly') unitsOf(state, owner).forEach(function (u) {
        if (u.id !== srcUnit.id && def.targetFilter &&
            (unitNamesOf(state, u).includes(def.targetFilter.unitName) ||
             (def.targetFilter.unitNameAny &&
              namesIntersect(unitNamesOf(state, u),
                def.targetFilter.unitNameAny)))) powerTo(u, ef.amount || 0); });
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
      if (handDiscardProtected(state, 1 - owner, owner)) {
        log(state, owner, '[' + label + '] 對手手牌不可被技能送退避區。', srcCode); break;
      }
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
      const ally = ctx.chosenUnit || ctx.attackerUnit || ctx.deployedUnit;
      if (!ally) break;
      const names = unitNamesOf(state, ally);
      const zone = ef.zone || 'retreat';
      const pool = (state.players[owner][zone] || []).filter(function (uid) {
        if (!namesIntersect(cardUnitNames(state, cardOf(state, uid)), names)) return false;
        if (ef.filter && !cardMatchesFilter(state, srcUnit, uid, ef.filter)) return false;
        if (ef.requireClassChangeCost && cardOf(state, uid).classChangeCost == null) return false;
        return true;
      });
      const times = ef.upTo === 'any' ? pool.length : (ef.upTo || ef.amount || 1);
      for (let i = 0; i < times; i++) {
        if (!pool.length) break;
        const subDef = {
          name_zh: def.name_zh, name_en: def.name_en,
          target: zone === 'hand' ? 'chooseHandCard'
            : zone === 'deck' ? 'chooseDeckCard' : 'chooseRetreatCard',
          effect: ef.type === 'recoverSameNameAsChosen' ? { type: 'recoverToHand' }
            : ef.type === 'deploySameNameAsChosen' ? { type: 'deployChosen', tapped: !!ef.tapped }
            : ef.onTop ? { type: 'stackCardOnUnit', unitId: ally.id, onTop: true,
                           shuffleDeck: zone === 'deck' }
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
      target8.classChanged = true;
      log(state, owner, '[' + label + '] 將「' + cardName(state, uid8) +
        '」疊在「' + unitName(state, target8) + '」下方（成長）。', srcCode);
      noteStacked(state, target8, false, true, uid8);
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
        : def.target === 'namedAlly'
        ? unitsOf(state, owner).filter(function (u) {
            return unitNamesOf(state, u).includes((def.targetFilter || {}).unitName); })
        : (isChooseTarget(def) || def.target === 'chosen') ? chosenUnits()
        : [srcUnit];
      targets.forEach(function (u) {
        u.canAttackBackLineExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
        if (ef.anyRange) u.canAttackAnyRange = true;
        if (ef.affinity) u.canAttackBackLineAffinity = ef.affinity;
        if (ef.onlyMC) u.canAttackMcAnyRange = true;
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
        noteReveal(state, 1 - owner, [uid]);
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
        const was = u.tapped;
        u.tapped = ef.type === 'tapTarget';
        log(state, owner, '[' + label + '] ' + unitName(state, u) + (u.tapped ? ' 橫置。' : ' 重置。'), srcCode);
        if (u.tapped && !was) noteTapped(state, u);
        if (!u.tapped && was) noteUntapped(state, u);
      });
      break;
    }
    case 'handToDeckTop': {
      const pl6 = state.players[owner];
      const uids6 = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      // chosen order = top to bottom; deck top is array end
      uids6.slice().reverse().forEach(function (uid6) {
        const i6 = pl6.hand.indexOf(uid6);
        if (i6 >= 0) {
          pl6.hand.splice(i6, 1); pl6.deck.push(uid6);
          log(state, owner, '[' + label + '] 將「' + cardName(state, uid6) + '」放牌組頂。', srcCode);
        }
      });
      break;
    }
    case 'tapSelf': { const wasT = srcUnit.tapped; srcUnit.tapped = true;
      log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) + ' 橫置。', srcCode);
      if (!wasT) noteTapped(state, srcUnit); break; }
    case 'untapSelf': { const wasT = srcUnit.tapped; srcUnit.tapped = false;
      log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) + ' 重置。', srcCode);
      if (wasT) noteUntapped(state, srcUnit); break; }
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
        const b = state.players[ef.whose === 'opponent' ? 1 - owner : owner].bonds.find(function (x) { return x.uid === uid; });
        if (b) {
          b.faceUp = ef.to === 'up' ? true : ef.to === 'down' ? false : !b.faceUp;
          log(state, owner, '[' + label + '] 絆「' + cardName(state, b.uid) + '」翻為' + (b.faceUp ? '表側' : '裏側') + '。', srcCode);
        }
      });
      break;
    }
    case 'addOrb': {
      const orbBanned = unitsOf(state, 1 - owner).some(function (src) {
        return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
          return d.trigger === 'aura' && d.effect && d.effect.type === 'addOrbBan' &&
            conditionOk(state, src, d.condition, null);
        });
      });
      if (orbBanned) { log(state, owner, '[' + label + '] 目前不可增加寶玉。', srcCode); break; }
      for (let i = 0; i < (ef.amount || 1); i++) { const u = takeTop(state, owner); if (u) state.players[owner].orbs.push(makeOrb(u)); }
      log(state, owner, '[' + label + '] 寶玉+' + (ef.amount || 1) + '（現' + state.players[owner].orbs.length + '）。', srcCode); break;
    }
    case 'addChosenToOrbs': {
      const pl2 = state.players[ef.whose === 'opponent' ? 1 - owner : owner];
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
          player: ef.chooseByOpponent ? 1 - owner : owner,
          kind: 'flipOrb', optional: !!def.optional, sourceCode: srcCode,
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
        fireOrbDestroyed(state, who, {});
      };
      if (ctx.chosenUids && ctx.chosenUids.length) ctx.chosenUids.forEach(doDestroy);
      else if (ctx.chosenUid) doDestroy(ctx.chosenUid);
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
      const pool0 = ef.side === 'all' ? Object.values(state.units)
        : unitsOf(state, ef.side === 'enemies' ? 1 - owner : owner);
      const pool = pool0.filter(function (u) {
        if (ef.other && u.id === srcUnit.id) return false;
        return unitMatchesFilter(state, srcUnit, u, ef.filter || def.targetFilter);
      });
      pool.slice().forEach(function (u) {
        if (!state.units[u.id]) return;
        if (ef.type === 'destroyAll') destroyUnit(state, u, srcUnit, false, 1, true);
        else if (ef.type === 'retreatAll') { destroyUnit(state, u, null, true); log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 退避。', srcCode); }
        else if (ef.type === 'tapAll') { const was = u.tapped; u.tapped = true;
          log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 橫置。', srcCode);
          if (!was) noteTapped(state, u); }
        else if (ef.type === 'untapAll') { const was = u.tapped; u.tapped = false;
          log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 重置。', srcCode);
          if (was) noteUntapped(state, u); }
        else moveUnit(u);
      });
      if (ef.type === 'retreatAll') checkMcDefeat(state);
      break;
    }
    case 'flipAllBonds': {
      state.players[owner].bonds.forEach(function (b) {
        if (ef.to === 'down' && bondCannotFlipDown(state, b.uid)) return;
        b.faceUp = ef.to !== 'down'; });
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
        if (ef.per === 'opponentUnitDeployCost') {
          const ou = ctx.targetUnit || (ctx.combat
            ? state.units[ctx.supportSide === 'attack'
                ? ctx.combat.defenderId : ctx.combat.attackerId] : null);
          n = ou ? (unitDeployCost(state, ou) || 0) : 0;
        }
        if (ef.per === 'opponentDeckTopSupport') {
          const opl = state.players[1 - owner];
          const uid = opl.deck[opl.deck.length - 1];
          if (uid) { noteReveal(state, 1 - owner, [uid]);
            n = num(cardOf(state, uid).support); }
        }
        if (ef.per === 'revealedHandSupport') {
          // choose hand card to reveal; support = its support (choice)
          const cands = state.players[owner].hand.slice();
          if (cands.length) queueChoice(state, {
            player: owner, kind: 'revealHandSupport', optional: false,
            sourceCode: srcCode, combat: ctx.combat,
            supportSide: ctx.supportSide,
            label: '[' + label + '] 公開1張手牌，支援力等於其支援力',
            candidateUids: cands });
          break;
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
      if (ctx.combat && !def.target) { ctx.combat.noEvade = true; log(state, owner, '[' + label + '] 本次戰鬥不可迴避。', srcCode); }
      else {
        const targets = def.target === 'allEnemies'
          ? unitsOf(state, 1 - owner).filter(function (u) {
              return unitMatchesFilter(state, srcUnit, u, def.targetFilter); })
          : def.target === 'allAllies'
          ? unitsOf(state, owner).filter(function (u) {
              return unitMatchesFilter(state, srcUnit, u, def.targetFilter); })
          : (isChooseTarget(def) || def.target === 'chosen')
          ? chosenUnits() : [srcUnit];
        targets.forEach(function (u) {
          u.cannotEvadeSelfExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
          log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 不可迴避。', srcCode);
        });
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
        u.tempRange = ef.range || (ef.min != null
          ? (ef.max && ef.max !== ef.min ? ef.min + '-' + ef.max : String(ef.min)) : null);
        u.tempRangeExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
        log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 取得射程 ' + u.tempRange + '。', srcCode);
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
        (ef.affinities || [ef.affinity]).forEach(function (a) {
          if (a) u.tempAffinities.push({ affinity: a,
            expiresAfterPlayer: expiresAfter(ef.duration || 'turn') }); });
        log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 取得屬性 ' + (ef.affinities || [ef.affinity]).join('、') + '。', srcCode);
      });
      break;
    }
    case 'noCritical':
      if (ctx.combat) { ctx.combat.noCritical = true; log(state, owner, '[' + label + '] 本次戰鬥對手不可必殺攻擊。', srcCode); }
      break;
    case 'noEvade': case 'noEvadeNonMC':
      if (ctx.combat) {
        if (ef.filter) ctx.combat.noEvadeFilter = ef.filter;
        else if (ef.type === 'noEvade') ctx.combat.noEvade = true; else ctx.combat.noEvadeNonMC = true;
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
          u.cannotEvadeFilter = ef.filter || null;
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
        : (def.target === 'allAllies' || def.target === 'otherAllies')
        ? unitsOf(state, owner).filter(function (u) {
            return (def.target !== 'otherAllies' || u.id !== srcUnit.id) &&
              unitMatchesFilter(state, srcUnit, u, def.targetFilter); })
        : (isChooseTarget(def) || def.target === 'chosen') ? chosenUnits()
        : [srcUnit];
      targets.forEach(function (u) {
        let amt = ef.amount || 2;
        if (ef.per) amt = (ef.base || 1) + (ef.amount || 1) *
          auraPerCount(state, srcUnit, ef);
        if (ef.mode === 'plus') amt = 1 + amt;
        u.orbBreakAmount = amt;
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
      if (handDiscardProtected(state, 1 - owner, owner)) {
        log(state, owner, '[' + label + '] 對手手牌不可被技能送退避區。', srcCode); break;
      }
      const opp2 = state.players[1 - owner];
      const shuffled = shuffle(opp2.hand.slice(), state._rng);
      const discardedR = shuffled.slice(0, ef.amount || 1);
      discardedR.forEach(function (uid) {
        opp2.hand.splice(opp2.hand.indexOf(uid), 1);
        opp2.retreat.push(uid);
        log(state, owner, '[' + label + '] 對手隨機棄「' + cardName(state, uid) + '」。', srcCode);
      });
      if (discardedR.length) noteHandToRetreat(state, 1 - owner, discardedR);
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
      noteReveal(state, 1 - owner, [uid9]);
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
      if (revealed.length) noteReveal(state, owner, revealed);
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
    case 'recoverToDeckTop': case 'recoverToDeckBottom': {
      const uids = ctx.chosenUids && ctx.chosenUids.length ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        let done = false;
        [owner, 1 - owner].forEach(function (px) {
          if (done) return;
          const plx = state.players[px];
          ['retreat', 'hand', 'infinite'].forEach(function (zone) {
            if (done) return;
            const i = plx[zone].indexOf(uid);
            if (i >= 0) {
              plx[zone].splice(i, 1);
              if (ef.type === 'recoverToDeckTop') plx.deck.push(uid);
              else plx.deck.unshift(uid);
              done = true;
            }
          });
          if (!done) {
            const bi = plx.bonds.findIndex(function (b) {
              return b.uid === uid; });
            if (bi >= 0) {
              plx.bonds.splice(bi, 1);
              if (ef.type === 'recoverToDeckTop') plx.deck.push(uid);
              else plx.deck.unshift(uid);
              done = true;
            }
          }
        });
        log(state, owner, '[' + label + '] 「' + cardName(state, uid) +
          (ef.type === 'recoverToDeckTop' ? '」放牌組頂。' : '」放牌組底。'),
          codeOf(state, uid));
      });
      break;
    }
    case 'boundlessChosen': {
      const uids = ctx.chosenUids && ctx.chosenUids.length ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        [owner, 1 - owner].forEach(function (px) {
          const plx = state.players[px];
          ['retreat', 'hand'].forEach(function (zone) {
            const i = plx[zone].indexOf(uid);
            if (i >= 0) { plx[zone].splice(i, 1); plx.infinite.push(uid); }
          });
        });
        log(state, owner, '[' + label + '] 「' + cardName(state, uid) +
          '」送無限區。', codeOf(state, uid));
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
        const defU = state.units[ctx.combat.defenderId];
        if (ef.who === 'mc' && !(defU && defU.isMC)) break;
        if (ef.who === 'self' && (!defU || defU.id !== srcUnit.id)) break;
        if (ef.who === 'named' && !(defU &&
            unitNamesOf(state, defU).includes(ef.unitName))) break;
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
      noteStacked(state, srcUnit, ef.type === 'stackChosenOnTopSelf', true, uid);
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
      if (ef.condition && !conditionOk(state, srcUnit, ef.condition, ctx)) {
        if (ef.thenSteps) applyEffect(state, srcUnit,
          Object.assign({}, def, { effect: { type: 'composite', steps: ef.thenSteps } }), ctx);
        break;
      }
      const subDef2 = {
        name_zh: def.name_zh, name_en: def.name_en,
        target: ef.target, targetFilter: ef.targetFilter,
        targetCount: dynamicTargetCount(state, srcUnit,
          { targetCount: ef.targetCount }), effect: ef.effect,
      };
      if (isCardTarget(subDef2)) {
        let cands = legalTargetCards(state, srcUnit, subDef2);
        if (ef.sameNameAsChosen && ctx.chosenUnit) {
          const cn = unitNamesOf(state, ctx.chosenUnit);
          cands = cands.filter(function (uid) {
            return namesIntersect(cardUnitNames(state, cardOf(state, uid)), cn); });
        }
        if (ef.notSameNameAsChosen && ctx.chosenUnit) {
          const cn = unitNamesOf(state, ctx.chosenUnit);
          cands = cands.filter(function (uid) {
            return !namesIntersect(cardUnitNames(state, cardOf(state, uid)), cn); });
        }
        if (ef.sameNameAsChosenCard && ctx.chosenUid) {
          const cn = cardUnitNames(state, cardOf(state, ctx.chosenUid));
          cands = cands.filter(function (uid) {
            return namesIntersect(cardUnitNames(state, cardOf(state, uid)),
              cn); });
        }
        if (ef.sameNameAsCostDiscard && ctx.costDiscardNames)
          cands = cands.filter(function (uid) {
            return namesIntersect(cardUnitNames(state, cardOf(state, uid)),
              ctx.costDiscardNames); });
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
        let cands = legalTargetUnits(state, srcUnit, subDef2);
        if (ef.sameNameAsChosenCard && ctx.chosenUid) {
          const cn = cardUnitNames(state, cardOf(state, ctx.chosenUid));
          cands = cands.filter(function (u) {
            return namesIntersect(unitNamesOf(state, u), cn); });
        }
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
          let i = pl.retreat.indexOf(uid);
          if (i >= 0) pl.retreat.splice(i, 1);
          else if ((i = pl.infinite.indexOf(uid)) >= 0) pl.infinite.splice(i, 1);
          else return;
        } else if (ef.type === 'bondToHand') {
          const i = pl.bonds.findIndex(function (b) { return b.uid === uid; }); if (i < 0) return; pl.bonds.splice(i, 1);
        } else {
          const i = pl.deck.indexOf(uid); if (i < 0) return; pl.deck.splice(i, 1);
          shuffle(pl.deck, state._rng);
        }
        pl.hand.push(uid);
        log(state, owner, '[' + label + '] 將「' + cardName(state, uid) + '」加入手牌。', srcCode);
        if (ef.type === 'recoverToHand')
          noteRecoverToHand(state, owner, uid, 'retreat');
      });
      break;
    }
    case 'handToBond': {
      const pl = state.players[owner];
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      if (restrictionActive(state, owner, 'bondViaEffectBan')) {
        log(state, owner, '[' + label + '] 目前不可透過技能將手牌放絆區。', srcCode);
        break;
      }
      uids.forEach(function (uid) {
        const i = pl.hand.indexOf(uid); if (i < 0) return;
        pl.hand.splice(i, 1); pl.bonds.push({ uid, faceUp: !ef.faceDown });
        log(state, owner, '[' + label + '] 將「' + cardName(state, uid) + '」放絆區（絆共' + pl.bonds.length + '）。', srcCode);
        noteBondPlaced(state, owner, uid, !ef.faceDown);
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
      if (uids.length) noteHandToRetreat(state, owner, uids);
      break;
    }
    case 'deployChosen': {
      const pl = state.players[owner];
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        let removed = false, fromZone = null;
        ['retreat', 'hand', 'deck', 'infinite'].forEach(function (zone) {
          const i = pl[zone].indexOf(uid);
          if (i >= 0 && !removed) {
            pl[zone].splice(i, 1); removed = true; fromZone = zone;
            if (zone === 'deck') shuffle(pl.deck, state._rng);
          }
        });
        if (!removed) {
          const bi = pl.bonds.findIndex(function (b) { return b.uid === uid; });
          if (bi >= 0) { pl.bonds.splice(bi, 1); removed = true; fromZone = 'bond'; }
        }
        if (!removed) {
          const oi = pl.orbs.findIndex(function (o) { return orbUid(o) === uid; });
          if (oi >= 0) { pl.orbs.splice(oi, 1); removed = true; fromZone = 'orb'; }
        }
        if (!removed) return;
        const banReason = deployBanReason(state, owner, cardOf(state, uid),
          { srcUnit });
        if (banReason) {
          state.players[owner].retreat.push(uid);
          log(state, owner, '[' + label + '] ' + banReason + '，「' +
            cardName(state, uid) + '」送退避區。', srcCode);
          return;
        }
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
        ctx.deployedUnit = unit;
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
        fireDeploy(state, unit, { deployedViaSkill: true,
          deployedSkillName: def.name_en || null, deployedFromZone: fromZone });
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
        fireDeploy(state, unit, { deployedViaSkill: true,
          deployedSkillName: def.name_en || null, deployedFromZone: 'bond' });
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
        fireDeploy(state, unit, { deployedViaSkill: true,
          deployedSkillName: def.name_en || null, deployedFromZone: 'hand' });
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
        fireDeploy(state, unit, { deployedViaSkill: true,
          deployedSkillName: def.name_en || null, deployedFromZone: 'retreat' });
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
        noteStacked(state, ally, true, true, uid);
        fireDeploy(state, ally, { deployedClassChange: true,
          deployedViaSkill: true, deployedSkillName: def.name_en || null,
          deployedLevelUp: true });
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
      const sides2 = ef.side === 'allies' ? [owner]
        : ef.side === 'enemies' ? [1 - owner] : [owner, 1 - owner];
      sides2.forEach(function (pl2) {
        unitsOf(state, pl2).slice().forEach(function (u) {
          if (ef.other && u.id === srcUnit.id) return;
          if (ef.filter && !unitMatchesFilter(state, srcUnit, u, ef.filter)) return;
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
          noteBondPlaced(state, owner, uid, true);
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
          noteBondPlaced(state, owner, u, !ef.faceDown);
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
    /* ---- phase6-act effect types ---- */
    case 'transferMC': {
      const newMc = ef.to === 'chosen' ? chosenUnits()[0] : srcUnit;
      const oldMc = unitsOf(state, owner).find(function (u) { return u.isMC; });
      if (newMc && oldMc && newMc.id !== oldMc.id) {
        oldMc.isMC = false; newMc.isMC = true;
        log(state, owner, '[' + label + '] 主人公轉移至「' +
          unitName(state, newMc) + '」。', srcCode);
        if (ef.returnOldToHand && state.units[oldMc.id]) {
          oldMc.stack.forEach(function (uid) {
            state.players[owner].hand.push(uid); });
          delete state.units[oldMc.id];
          log(state, owner, '[' + label + '] 原主人公回手牌。', srcCode);
          checkForcedMarch(state, owner);
        }
      }
      break;
    }
    case 'returnToHand': case 'returnToDeck': {
      let targets = [];
      if (def.target === 'self' || !def.target) targets = [srcUnit];
      else if (def.target === 'namedAlly')
        targets = unitsOf(state, owner).filter(function (u) {
          return unitNamesOf(state, u).includes((def.targetFilter || {}).unitName); });
      else if (def.target === 'allEnemies')
        targets = unitsOf(state, 1 - owner).filter(function (u) {
          return unitMatchesFilter(state, srcUnit, u, def.targetFilter); });
      else targets = chosenUnits();
      ctx.returnedCount = 0;
      targets.slice().forEach(function (u) {
        if (!state.units[u.id]) return;
        ctx.returnedCount++;
        const plx = state.players[u.owner];
        u.stack.forEach(function (uid) {
          if (ef.type === 'returnToHand') plx.hand.push(uid);
          else plx.deck.push(uid);
        });
        delete state.units[u.id];
        log(state, owner, '[' + label + '] ' + unitName(state, u) +
          (ef.type === 'returnToHand' ? ' 回手牌。' : ' 回牌組。'), srcCode);
        if (ef.type === 'returnToDeck' && ef.shuffle) shuffle(plx.deck, state._rng);
        checkForcedMarch(state, u.owner);
      });
      checkMcDefeat(state);
      break;
    }
    case 'unitToBond': {
      let targets = [];
      if (def.target === 'allEnemies')
        targets = unitsOf(state, 1 - owner).filter(function (u) {
          return unitMatchesFilter(state, srcUnit, u, def.targetFilter); });
      else if (def.target === 'otherAllies')
        targets = unitsOf(state, owner).filter(function (u) {
          return u.id !== srcUnit.id &&
            unitMatchesFilter(state, srcUnit, u, def.targetFilter); });
      else if (def.target === 'allAllies')
        targets = unitsOf(state, owner).filter(function (u) {
          return unitMatchesFilter(state, srcUnit, u, def.targetFilter); });
      else targets = chosenUnits();
      targets.slice().forEach(function (u) {
        if (!state.units[u.id]) return;
        const plx = state.players[u.owner];
        u.stack.forEach(function (uid) {
          plx.bonds.push({ uid, faceUp: !ef.faceDown }); });
        u.stack.forEach(function (uid) {
          noteBondPlaced(state, u.owner, uid, !ef.faceDown); });
        delete state.units[u.id];
        log(state, owner, '[' + label + '] ' + unitName(state, u) +
          ' 放絆區（' + (ef.faceDown ? '裏側' : '表側') + '）。', srcCode);
        checkForcedMarch(state, u.owner);
      });
      checkMcDefeat(state);
      break;
    }
    case 'unitToDeckTop': {
      chosenUnits().slice().forEach(function (u) {
        if (!state.units[u.id]) return;
        const plx = state.players[u.owner];
        u.stack.forEach(function (uid) { plx.deck.push(uid); });
        delete state.units[u.id];
        log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 放牌組頂。', srcCode);
        checkForcedMarch(state, u.owner);
      });
      checkMcDefeat(state);
      break;
    }
    case 'skillTargetCostMax': {
      state.tempSkillMods = state.tempSkillMods || [];
      state.tempSkillMods.push({ player: owner, skillName: ef.skillName,
        targetCostMax: ef.amount,
        expiresAfterPlayer: expiresAfter(ef.duration || 'turn') });
      log(state, owner, '[' + label + '] 「' + ef.skillName +
        '」可選費用' + ef.amount + '以下。', srcCode);
      break;
    }
    case 'levelSkillUsable': {
      const targets = def.target === 'allAllies'
        ? unitsOf(state, owner)
        : (isChooseTarget(def) || def.target === 'chosen') ? chosenUnits()
        : [srcUnit];
      targets.forEach(function (u) {
        u.tempLevelSkillWaive = Math.max(u.tempLevelSkillWaive || 0,
          ef.maxLevel || 5);
        u.tempLevelSkillWaiveExpires = expiresAfter(ef.duration || 'turn');
      });
      log(state, owner, '[' + label + '] Level Skill 暫時可用。', srcCode);
      break;
    }
    case 'ownRandomDiscard': {
      const plx = state.players[owner];
      const shuffled = shuffle(plx.hand.slice(), state._rng);
      const discardedO = shuffled.slice(0, ef.amount || 1);
      discardedO.forEach(function (uid) {
        plx.hand.splice(plx.hand.indexOf(uid), 1);
        plx.retreat.push(uid);
        log(state, owner, '[' + label + '] 隨機棄「' +
          cardName(state, uid) + '」。', codeOf(state, uid));
      });
      if (discardedO.length) noteHandToRetreat(state, owner, discardedO);
      break;
    }
    case 'powerSameNameAsRevealed': {
      unitsOf(state, owner).forEach(function (u) {
        if (!namesIntersect(unitNamesOf(state, u),
            ctx.revealedNames || [])) return;
        u.tempEffects = u.tempEffects || [];
        u.tempEffects.push({ amount: ef.amount || 0,
          expiresAfterPlayer: expiresAfter(ef.duration || 'turn') });
        log(state, owner, '[' + label + '] ' + unitName(state, u) +
          ' 戰鬥力+' + (ef.amount || 0) + '。', srcCode);
      });
      break;
    }
    case 'moveSameSymbolAsRevealed': {
      const syms = [];
      (ctx.revealedUids || []).forEach(function (uid) {
        cardSymbolsOf(state, cardOf(state, uid)).forEach(function (x) {
          if (!syms.includes(x)) syms.push(x); });
      });
      const cands = unitsOf(state, owner).filter(function (u) {
        return unitSymbols(state, u).some(function (x) {
          return syms.includes(x); }); });
      if (cands.length) queueChoice(state, {
        player: owner, kind: 'effectTargetUnit', optional: true,
        sourceCode: srcCode, label: '[' + label + '] 選任意味方移動',
        candidateUnitIds: cands.map(function (u) { return u.id; }),
        def: { name_zh: def.name_zh, name_en: def.name_en,
               target: 'chooseAlly', targetCount: 'any',
               effect: { type: 'moveTarget' } },
        srcUnit, ctx: {},
      });
      break;
    }
    case 'opponentRetreatSameNameToDeckTop': {
      const opp = 1 - owner, plx = state.players[opp];
      const mc = unitsOf(state, opp).find(function (u) { return u.isMC; });
      const names = mc ? unitNamesOf(state, mc) : [];
      const cands = plx.retreat.filter(function (uid) {
        return namesIntersect(cardUnitNames(state, cardOf(state, uid)),
          names); });
      if (cands.length) queueChoice(state, {
        player: opp, kind: 'effectTargetCard', optional: false,
        sourceCode: srcCode, label: '[' + label + '] 選退避區卡放牌組頂',
        candidateUids: cands,
        def: { name_zh: def.name_zh, name_en: def.name_en,
               target: 'chooseOpponentRetreatCard',
               effect: { type: 'recoverToDeckTop' } },
        srcUnit, ctx: {},
      });
      break;
    }
    case 'opponentHandToOrbOptional': {
      const opp = 1 - owner, plx = state.players[opp];
      if (plx.hand.length) queueChoice(state, {
        player: opp, kind: 'effectTargetCard', optional: true,
        sourceCode: srcCode, label: '[' + label + '] 是否將手牌加入寶玉',
        candidateUids: plx.hand.slice(),
        def: { name_zh: def.name_zh, name_en: def.name_en,
               target: 'chooseHandCard',
               effect: { type: 'addChosenToOrbs', whose: 'opponent' } },
        srcUnit, ctx: {},
      });
      break;
    }
    case 'drawPerRevealedCostMin': {
      const n = (ctx.revealedUids || []).filter(function (uid) {
        const dc = deployCostOf(state, owner, cardOf(state, uid));
        return dc != null && dc >= (ef.minCost || 0); }).length;
      if (n > 0) drawCards(state, owner, n);
      break;
    }
    case 'shuffleDeck': {
      shuffle(state.players[owner].deck, state._rng);
      log(state, owner, '[' + label + '] 牌組洗牌。', srcCode);
      break;
    }
    case 'drawPerDestroyed': {
      const n = (ctx.destroyedCount || 0) * (ef.amount || 1);
      if (n > 0) drawCards(state, owner, n);
      break;
    }
    case 'opponentDiscardPerDestroyed': {
      const n = ctx.destroyedCount || 0;
      if (n > 0) {
        const opp = 1 - owner;
        const amt = Math.min(n, state.players[opp].hand.length);
        if (amt > 0) queueChoice(state, {
          player: opp, kind: 'discardHandMulti', optional: false,
          sourceCode: srcCode, remaining: amt,
          label: '[' + label + '] 對手選' + amt + '張手牌送退避區',
          candidateUids: state.players[opp].hand.slice(),
        });
      }
      break;
    }
    case 'opponentDiscardPerReturned': {
      const n = ctx.returnedCount || 0;
      if (n > 0) {
        const opp = 1 - owner;
        const amt = Math.min(n, state.players[opp].hand.length);
        if (amt > 0) queueChoice(state, {
          player: opp, kind: 'discardHandMulti', optional: false,
          sourceCode: srcCode, remaining: amt,
          label: '[' + label + '] 對手選' + amt + '張手牌送退避區',
          candidateUids: state.players[opp].hand.slice(),
        });
      }
      break;
    }
    case 'opponentMayPay': {
      // ef: {cost} or {discardAmount}, elseEffect/elseTarget/elseTargetFilter
      const opp = 1 - owner;
      if (ef.discardAmount) {
        if (!state.players[opp].hand.length) {
          if (ef.elseEffect) applyEffect(state, srcUnit,
            { name_zh: def.name_zh, name_en: def.name_en,
              target: ef.elseTarget || null,
              targetFilter: ef.elseTargetFilter || null,
              effect: ef.elseEffect }, ctx);
          break;
        }
        queueChoice(state, {
          player: opp, kind: 'discardHandMulti', optional: true,
          sourceCode: srcCode, remaining: ef.discardAmount,
          label: '[' + label + '] 是否棄' + ef.discardAmount +
            '張手牌（不棄則對手效果發動）',
          candidateUids: state.players[opp].hand.slice(),
          elseEffect: ef.elseEffect, elseTarget: ef.elseTarget,
          elseTargetFilter: ef.elseTargetFilter, srcUnit, def,
        });
      } else {
        queueChoice(state, {
          player: opp, kind: 'optionalEffect', optional: true,
          sourceCode: srcCode,
          label: '[' + label + '] 是否支付費用（不付則對手效果發動）',
          def: { name_zh: def.name_zh, name_en: def.name_en,
                 cost: ef.cost || {},
                 effect: { type: 'draw', amount: 0 } },
          srcUnit, ctx: {},
          elseEffect: ef.elseEffect, elseTarget: ef.elseTarget,
          elseTargetFilter: ef.elseTargetFilter, elseDef: def,
        });
      }
      break;
    }
    case 'moveSelfToRow': {
      ctx.movedSelf = srcUnit.row !== ef.row;
      if (ctx.movedSelf) moveUnit(srcUnit);
      log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) +
        (ctx.movedSelf ? ' 移動。' : ' 已在該列，未移動。'), srcCode);
      break;
    }
    case 'restriction': {
      const who = ef.targetPlayer === 'opponent' ? 1 - owner : owner;
      const exp = ef.duration === 'game' || ef.duration === 'untilLeaves'
        ? null : expiresAfter(ef.duration || 'turn');
      addRestriction(state, who, ef.kind, ef.value || null, exp,
        ef.duration === 'untilLeaves' ? srcUnit.id : null);
      log(state, owner, '[' + label + '] 暫時限制：' + ef.kind +
        (ef.value ? '「' + ef.value + '」' : '') + '。', srcCode);
      break;
    }
    case 'cannotUntap': {
      const targets = def.target === 'self' || !def.target ? [srcUnit] : chosenUnits();
      targets.forEach(function (u) {
        u.cannotUntapAtStartOf = u.owner;
        log(state, owner, '[' + label + '] ' + unitName(state, u) +
          ' 下個自己回合開始時不可重置。', srcCode);
      });
      break;
    }
    case 'cannotAttack': {
      const targets = (def.target === 'allAllies' || def.target === 'otherAllies')
        ? unitsOf(state, owner).filter(function (u) {
            return (def.target !== 'otherAllies' || u.id !== srcUnit.id) &&
              unitMatchesFilter(state, srcUnit, u, def.targetFilter); })
        : def.target === 'allEnemies'
        ? unitsOf(state, 1 - owner).filter(function (u) {
            return unitMatchesFilter(state, srcUnit, u, def.targetFilter); })
        : (isChooseTarget(def) || def.target === 'chosen') ? chosenUnits()
        : [srcUnit];
      targets.forEach(function (u) {
        u.cannotAttackExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
        log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 不可攻擊。', srcCode);
      });
      break;
    }
    case 'loseSkills': {
      const targets = (isChooseTarget(def) || def.target === 'chosen')
        ? chosenUnits() : [srcUnit];
      targets.forEach(function (u) {
        u.loseSkillsExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
        if (ef.skillName) {
          u.lostSkillNames = u.lostSkillNames || [];
          if (!u.lostSkillNames.includes(ef.skillName))
            u.lostSkillNames.push(ef.skillName);
          u.loseSkillsExpiresAfterPlayer =
            ef.duration === 'untilLeaves' ? -1 : u.loseSkillsExpiresAfterPlayer;
        }
        log(state, owner, '[' + label + '] ' + unitName(state, u) +
          ' 失去技能。', srcCode);
      });
      break;
    }
    case 'acquireSkill': {
      const targets = (isChooseTarget(def) || def.target === 'chosen')
        ? chosenUnits() : [srcUnit];
      targets.forEach(function (u) {
        if (skillsSuppressed(u)) return;
        u.tempSkills = u.tempSkills || [];
        u.tempSkills.push({ def: ef.skillDef,
          expiresAfterPlayer: expiresAfter(ef.duration || 'turn') });
        log(state, owner, '[' + label + '] ' + unitName(state, u) +
          ' 取得技能。', srcCode);
      });
      break;
    }
    case 'acquireAllSkillsOfChosen': {
      const uid = ctx.chosenUid;
      if (uid) {
        const plx = state.players[owner];
        const ii = plx.infinite.indexOf(uid);
        if (ii >= 0) plx.infinite.splice(ii, 1);
        if (ef.sendToRetreat) plx.retreat.push(uid);
        if (!skillsSuppressed(srcUnit)) {
          srcUnit.tempSkills = srcUnit.tempSkills || [];
          effectsFor(state, codeOf(state, uid)).forEach(function (d) {
            if (d.trigger === 'spec') return;
            srcUnit.tempSkills.push({ def: d,
              expiresAfterPlayer: expiresAfter(ef.duration || 'turn') });
          });
        }
        log(state, owner, '[' + label + '] 取得「' + cardName(state, uid) +
          '」的全部技能。', srcCode);
      }
      break;
    }
    case 'copyChosenUnit': {
      const ally = ctx.chosenUnit;
      if (ally) {
        srcUnit.tempCopy = { code: codeOf(state, topUid(ally)),
          expiresAfterPlayer: expiresAfter(ef.duration || 'turn') };
        log(state, owner, '[' + label + '] 成為「' + unitName(state, ally) +
          '」的複製（卡名與戰鬥力除外）。', srcCode);
      }
      break;
    }
    case 'immuneDestroySkillCost': {
      const targets = (def.target === 'allAllies' || def.target === 'otherAllies')
        ? unitsOf(state, owner).filter(function (u) {
            return (def.target !== 'otherAllies' || u.id !== srcUnit.id) &&
              unitMatchesFilter(state, srcUnit, u, def.targetFilter); })
        : def.target === 'namedAlly'
        ? unitsOf(state, owner).filter(function (u) {
            return unitNamesOf(state, u).includes((def.targetFilter || {}).unitName); })
        : (isChooseTarget(def) || def.target === 'chosen') ? chosenUnits()
        : [srcUnit];
      targets.forEach(function (u) {
        u.tempImmuneDestroySkillExpires = expiresAfter(ef.duration || 'turn');
        u.tempImmuneDestroyCost = true;
      });
      log(state, owner, '[' + label + '] 不可被技能費用/效果破壞。', srcCode);
      break;
    }
    case 'immuneDestroyByCostMax': {
      const targets = def.target === 'mainCharacter'
        ? [unitsOf(state, owner).find(function (u) { return u.isMC; })].filter(Boolean)
        : [srcUnit];
      targets.forEach(function (u) {
        u.tempImmuneDestroyByCostMax = ef.maxCost;
        u.tempImmuneDestroyByCostExpires = expiresAfter(ef.duration || 'opponentTurnEnd');
      });
      log(state, owner, '[' + label + '] 不可被費用' + ef.maxCost + '以下敵方破壞。', srcCode);
      break;
    }
    case 'immuneCritical': {
      const targets = def.target === 'mainCharacter'
        ? [unitsOf(state, owner).find(function (u) { return u.isMC; })].filter(Boolean)
        : def.target === 'allAllies' ? unitsOf(state, owner)
        : (isChooseTarget(def) || def.target === 'chosen') ? chosenUnits()
        : [srcUnit];
      targets.forEach(function (u) {
        u.tempImmuneCriticalExpires = expiresAfter(ef.duration || 'turn'); });
      log(state, owner, '[' + label + '] 不可被必殺攻擊破壞。', srcCode);
      break;
    }
    case 'deployCostSetAll': {
      const who = ef.side === 'enemies' ? 1 - owner : owner;
      state.tempDeployCostAll = { player: who, amount: ef.amount,
        expiresAfterPlayer: expiresAfter(ef.duration || 'turn') };
      log(state, owner, '[' + label + '] ' +
        (ef.side === 'enemies' ? '敵方' : '味方') + '全體出撃費用變為' + ef.amount + '。', srcCode);
      break;
    }
    case 'interceptAttack': {
      const c = ctx.combat || state.pendingCombat;
      if (!c || c.stage !== 'intercept') break;
      if (c.defenderId !== c.originalDefenderId) break;
      let newDef = null;
      if (ef.who === 'mc')
        newDef = unitsOf(state, owner).find(function (u) { return u.isMC; });
      else if (ef.who === 'named')
        newDef = unitsOf(state, owner).find(function (u) {
          return unitNamesOf(state, u).includes(ef.unitName); });
      else newDef = srcUnit;
      if (newDef && state.units[newDef.id] && newDef.id !== c.defenderId) {
        c.defenderId = newDef.id;
        log(state, owner, '[' + label + '] ' + unitName(state, newDef) +
          ' 代替承受攻擊。', srcCode);
      }
      break;
    }
    case 'supportSkillNegate': {
      const c = ctx.combat || state.pendingCombat;
      if (!c) break;
      const sides = ef.whose === 'enemy'
        ? [owner === c.attackerPlayer ? 'def' : 'atk']
        : ef.whose === 'both' ? ['atk', 'def']
        : [owner === c.attackerPlayer ? 'atk' : 'def'];
      sides.forEach(function (side) {
        c[side + 'SupportSkillNegated'] = true; });
      log(state, owner, '[' + label + '] 支援技能失效。', srcCode);
      break;
    }
    case 'supportReplace': {
      const c = ctx.combat || state.pendingCombat;
      if (!c || c.stage !== 'supportPlaced') break;
      const mySide = owner === c.attackerPlayer ? 'atk' : 'def';
      const side = ef.whose === 'enemy'
        ? (mySide === 'atk' ? 'def' : 'atk') : mySide;
      const supOwner = side === 'atk' ? c.attackerPlayer : c.defenderPlayer;
      const plx = state.players[supOwner];
      const oldUid = c[side + 'SupportUid'];
      if (!oldUid || plx.support !== oldUid) break;
      if (ef.mode === 'deckTop') {
        plx.retreat.push(oldUid);
        const nu = takeTop(state, supOwner);
        plx.support = nu; c[side + 'SupportUid'] = nu;
        log(state, owner, '[' + label + '] 支援卡送退避區，牌組頂改為支援卡。', srcCode);
      } else if (ef.mode === 'handChoose' || ef.mode === 'sameNameHand') {
        const supported = state.units[side === 'atk' ? c.attackerId : c.defenderId];
        let cands = plx.hand.slice();
        if (ef.mode === 'sameNameHand' && supported)
          cands = cands.filter(function (uid) {
            return namesIntersect(cardUnitNames(state, cardOf(state, uid)),
              unitNamesOf(state, supported)); });
        if (ef.filter) cands = cands.filter(function (uid) {
          return cardMatchesFilter(state, srcUnit, uid, ef.filter); });
        if (!cands.length) break;
        queueChoice(state, {
          player: supOwner, kind: 'supportReplaceHand', optional: false,
          sourceCode: srcCode, side, oldUid,
          label: '[' + label + '] 選1張手牌改為支援卡（原支援卡加入手牌）',
          candidateUids: cands,
        });
      }
      break;
    }
    case 'deploySelfOrStackNamed': {
      const uid = ctx.sourceUid;
      const ally = unitsOf(state, owner).find(function (u) {
        return unitNamesOf(state, u).includes(ef.unitName); });
      if (ally && state.players[owner].hand.includes(uid)) {
        queueChoice(state, {
          player: owner, kind: 'deployOrStack', optional: true,
          sourceCode: srcCode, unitName: ef.unitName, row: ef.row || null,
          label: '[' + label + '] 可疊放於「' + ef.unitName +
            '」之上（不發動＝登場）',
          candidateUids: [uid],
        });
      } else {
        applyEffect(state, srcUnit, Object.assign({}, def,
          { effect: { type: 'deployFromHandSelf', row: ef.row || null } }), ctx);
      }
      break;
    }
    case 'supportSkillBan': {
      chosenUnits().forEach(function (u) {
        u.supportSkillBanName = ef.skillName || null;
        u.supportSkillBanExpires = expiresAfter(ef.duration || 'turn');
        log(state, owner, '[' + label + '] ' + unitName(state, u) +
          ' 的支援卡失去「' + (ef.skillName || '') + '」。', srcCode);
      });
      break;
    }
    case 'bondSameNameAsMC': case 'bondCannotFlipDown': break;
    case 'opponentHandToDeckTop': {
      const opp = state.players[1 - owner];
      if (opp.hand.length) queueChoice(state, {
        player: 1 - owner, kind: 'handToDeckTop', optional: false,
        sourceCode: srcCode, remaining: ef.amount || 1,
        label: '[' + label + '] 對手選手牌放牌組頂',
        candidateUids: opp.hand.slice(),
      });
      break;
    }
    case 'deckChosenToBond': {
      const plx = state.players[owner];
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        const i = plx.deck.indexOf(uid); if (i < 0) return;
        plx.deck.splice(i, 1);
        shuffle(plx.deck, state._rng);
        plx.bonds.push({ uid, faceUp: !ef.faceDown });
        log(state, owner, '[' + label + '] 牌組卡「' + cardName(state, uid) +
          '」放絆區。', srcCode);
        noteBondPlaced(state, owner, uid, !ef.faceDown);
      });
      break;
    }
    case 'recoverAndStackSameMC': {
      const mc = unitsOf(state, owner).find(function (u) { return u.isMC; });
      if (mc) {
        const pool = state.players[owner].retreat.filter(function (uid) {
          return namesIntersect(cardUnitNames(state, cardOf(state, uid)),
            unitNamesOf(state, mc)); });
        if (pool.length >= 2)
          queueChoice(state, { player: owner, kind: 'recoverAndStack',
            optional: false, sourceCode: srcCode, mcId: mc.id,
            label: '[' + label + '] 選 1 張與主人公同名卡加入手牌，另 1 張疊主人公下成長',
            candidateCardUids: pool });
      }
      break;
    }
    case 'drawIfAllyName': {
      if (unitsOf(state, owner).some(function (u) {
        return unitNamesOf(state, u).includes(ef.unitName); }))
        drawCards(state, owner, ef.amount || 1);
      break;
    }
    case 'destroyOrbOrEnemies': {
      const opp = state.players[1 - owner];
      if (opp.orbs.length)
        queueChoice(state, { player: owner, kind: 'chooseTargetCard',
          optional: false, sourceCode: srcCode,
          label: '[' + label + '] 破壞對手 1 顆寶玉',
          candidateCardUids: opp.orbs.slice(),
          onChooseCard: { effect: { type: 'destroyOrb' },
            srcUnitId: srcUnit.id, name_en: def.name_en,
            trigger: def.trigger } });
      else
        for (let i = 0; i < (ef.amount || 1); i++)
          queueChoice(state, { player: owner, kind: 'chooseTarget',
            optional: true, sourceCode: srcCode,
            label: '[' + label + '] 可破壞 1 名非主人公敵方',
            candidateUnitIds: unitsOf(state, 1 - owner).filter(
              function (u) { return !u.isMC; })
              .map(function (u) { return u.id; }),
            onChoose: { effect: { type: 'destroyTarget' },
              srcUnitId: srcUnit.id, name_en: def.name_en,
              trigger: def.trigger } });
      break;
    }
    case 'retreatToDeckTop': {
      chosenCards().forEach(function (uid) {
        const plx = state.players[owner];
        const i = plx.retreat.indexOf(uid);
        if (i >= 0) {
          plx.retreat.splice(i, 1);
          plx.deck.push(uid);
          log(state, owner, '[' + label + '] 退避區卡放牌組頂。', srcCode);
        }
      });
      break;
    }
    case 'stackChosenOnSelf': {
      chosenCards().forEach(function (uid) {
        const plx = state.players[owner];
        const i = plx.retreat.indexOf(uid);
        if (i >= 0) plx.retreat.splice(i, 1);
        srcUnit.stack.push(uid);
        srcUnit.classChanged = true;
        noteStacked(state, srcUnit, true, true, uid);
        fireDeploy(state, srcUnit, { deployedViaSkill: true,
          deployedClassChanged: true, deployedFromZone: 'retreat' });
      });
      break;
    }
    case 'loseAntiFliers': {
      if (ctx.combat) ctx.combat.attackerLoseAntiFliers = true;
      break;
    }
    case 'deployNameBanDestroyed': {
      (state._lastDestroyedNames || []).forEach(function (n) {
        addRestriction(state, 1 - owner, 'deployNameBan', n,
          expiresAfter(ef.duration || 'opponentTurnEnd'), null);
      });
      break;
    }
    case 'treatNameAlso': {
      srcUnit.tempNames = srcUnit.tempNames || [];
      if (!srcUnit.tempNames.includes(ef.unitName))
        srcUnit.tempNames.push(ef.unitName);
      srcUnit.tempNamesExpiresAfterPlayer =
        expiresAfter(ef.duration || 'turn');
      log(state, owner, '[' + label + '] 本回合也視為「' + ef.unitName +
        '」。', srcCode);
      break;
    }
    case 'loseTruePower': {
      srcUnit.loseTruePower = true;
      log(state, owner, '[' + label + '] 失去真之力。', srcCode);
      break;
    }
    case 'stackTopToRetreatSelf': {
      if (srcUnit.stack.length > 1) {
        const uid = srcUnit.stack.pop();
        state.players[owner].retreat.push(uid);
        log(state, owner, '[' + label + '] 堆疊頂送退避區。', srcCode);
      }
      break;
    }
    case 'destroyAllEnemiesExceptDefending': {
      const defId = ctx.combat ? ctx.combat.defenderId : null;
      unitsOf(state, 1 - owner).filter(function (u) {
        return u.id !== defId && !u.isMC; }).slice().forEach(function (u) {
          destroyUnit(state, u, null, false, 1, true); });
      break;
    }
    case 'deploySupportCard': {
      if (ctx.combat) {
        const side = owner === ctx.combat.attackerPlayer ? 'atk' : 'def';
        const uid = ctx.combat[side + 'SupportUid'];
        if (uid) ctx.combat.endDeploySupport = { player: owner, uid,
          row: null };
      }
      break;
    }
    case 'returnAllNonMCToDeck': {
      [0, 1].forEach(function (p) {
        unitsOf(state, p).filter(function (u) { return !u.isMC; })
          .slice().forEach(function (u) {
            u.stack.forEach(function (uid) {
              state.players[p].deck.push(uid); });
            delete state.units[u.id];
          });
        shuffle(state.players[p].deck, state._rng);
        checkForcedMarch(state, p);
      });
      break;
    }
    case 'stackBeneathToHand': {
      const n = Math.min(ef.amount || 2, srcUnit.stack.length - 1);
      for (let i = 0; i < n; i++) {
        const uid = srcUnit.stack.shift();
        state.players[owner].hand.push(uid);
      }
      log(state, owner, '[' + label + '] 堆疊下 ' + n + ' 張加入手牌。',
        srcCode);
      break;
    }
    case 'supportHandOrDeploy': {
      if (ctx.combat) {
        const side = owner === ctx.combat.attackerPlayer ? 'atk' : 'def';
        const uid = ctx.combat[side + 'SupportUid'];
        if (uid) queueChoice(state, { player: owner,
          kind: 'supportHandOrDeploy', optional: true, uid, side,
          sourceCode: srcCode,
          label: '[' + label + '] 可將支援卡「' + cardName(state, uid) +
            '」加入手牌（不發動＝改為登場）' });
      }
      break;
    }
    case 'destroyEnemyOrOrb': {
      queueChoice(state, { player: owner, kind: 'destroyEnemyOrOrb',
        optional: false, sourceCode: srcCode,
        label: '[' + label + '] 選擇：破壞 1 名非主人公敵方，或破壞對手 1 顆寶玉',
        candidateUnitIds: unitsOf(state, 1 - owner).filter(function (u) {
          return !u.isMC; }).map(function (u) { return u.id; }),
        candidateCardUids: state.players[1 - owner].orbs.slice() });
      break;
    }
    case 'tapChosenAlliesDestroyPer': {
      queueChoice(state, { player: owner, kind: 'tapChosenAllies',
        optional: true, sourceCode: srcCode,
        label: '[' + label + '] 可選任意名味方橫置，每橫置 1 名破壞 1 名非主人公敵方',
        candidateUnitIds: unitsOf(state, owner).filter(function (u) {
          return !u.tapped &&
            unitMatchesFilter(state, srcUnit, u, def.targetFilter);
        }).map(function (u) { return u.id; }),
        tappedCount: 0 });
      break;
    }
    case 'revealTopNameDestroyPer': {
      const plx = state.players[owner];
      const uids = [];
      for (let i = 0; i < (ef.amount || 5) && plx.deck.length; i++)
        uids.push(plx.deck.pop());
      noteReveal(state, owner, uids);
      const n = uids.filter(function (uid) {
        return cardUnitNames(state, cardOf(state, uid)).includes(ef.unitName); }).length;
      uids.forEach(function (uid) { plx.retreat.push(uid); });
      log(state, owner, '[' + label + '] 公開牌頂 ' + uids.length +
        ' 張，其中「' + ef.unitName + '」' + n + ' 張，送退避區。', srcCode);
      for (let i = 0; i < n; i++)
        queueChoice(state, { player: owner, kind: 'chooseTarget',
          optional: false, sourceCode: srcCode,
          label: '[' + label + '] 破壞 1 名非主人公敵方（' +
            (i + 1) + '/' + n + '）',
          candidateUnitIds: unitsOf(state, 1 - owner).filter(function (u) {
            return !u.isMC; }).map(function (u) { return u.id; }),
          onChoose: { effect: { type: 'destroyTarget' },
            srcUnitId: srcUnit.id, name_en: def.name_en,
            name_zh: def.name_zh, trigger: def.trigger } });
      break;
    }
    case 'handSizeDiscardBoth': {
      [owner, 1 - owner].forEach(function (p) {
        if (state.players[p].hand.length >= (ef.min || 5))
          queueChoice(state, { player: p, kind: 'discardHand',
            optional: false, sourceCode: srcCode,
            label: '[' + label + '] 手牌 ' + (ef.min || 5) +
              ' 張以上，選 1 張送退避區',
            candidateCardUids: state.players[p].hand.slice() });
      });
      break;
    }
    case 'lookOpponentTop': {
      const opp = state.players[1 - owner];
      const uids = [];
      for (let i = 0; i < (ef.amount || 3) && opp.deck.length; i++)
        uids.push(opp.deck.pop());
      noteReveal(state, 1 - owner, uids);
      if (uids.length)
        queueChoice(state, { player: owner, kind: 'lookOpponentTop',
          optional: false, uids, sourceCode: srcCode,
          label: '[' + label + '] 選 1 張放對手牌組頂，其餘送對手退避區',
          candidateCardUids: uids.slice() });
      break;
    }
    case 'revealHandToBondFaceDown': {
      queueChoice(state, { player: owner, kind: 'revealHandToBond',
        optional: true, sourceCode: srcCode,
        label: '[' + label + '] 可公開至多 ' + (ef.upTo || 3) +
          ' 張手牌，裏側放絆區',
        candidateCardUids: state.players[owner].hand.slice(),
        upTo: ef.upTo || 3, chosenUids: [] });
      break;
    }
    case 'stackNamedUnderNamed': {
      const anchor = unitsOf(state, owner).find(function (u) {
        return unitNamesOf(state, u).includes(ef.unitName); });
      if (anchor)
        queueChoice(state, { player: owner, kind: 'chooseTargetCard',
          optional: true, sourceCode: srcCode,
          label: '[' + label + '] 可選退避區「' + ef.unitName +
            '」疊在味方「' + ef.unitName + '」下成長',
          candidateCardUids: state.players[owner].retreat.filter(
            function (uid) {
              return cardUnitNames(state, cardOf(state, uid)).includes(ef.unitName); }),
          onChooseCard: { effect: { type: 'stackChosenUnderUnit',
              unitId: anchor.id },
            srcUnitId: srcUnit.id, name_en: def.name_en,
            name_zh: def.name_zh, trigger: def.trigger } });
      break;
    }
    case 'stackChosenUnderUnit': {
      chosenCards().forEach(function (uid) {
        const plx = state.players[owner];
        const i = plx.retreat.indexOf(uid);
        if (i >= 0) plx.retreat.splice(i, 1);
        const anchor = state.units[ef.unitId];
        if (anchor) {
          anchor.stack.unshift(uid);
          anchor.classChanged = true;
          noteStacked(state, anchor, false, true, uid);
        }
      });
      break;
    }
    case 'loseAffinityRange': {
      srcUnit.tempLoseAffinity = ef.affinity;
      srcUnit.tempLoseRange = ef.range;
      srcUnit.tempLoseExpiresAfterPlayer = expiresAfter(ef.duration || 'turn');
      log(state, owner, '[' + label + '] 本回合失去屬性與射程。', srcCode);
      break;
    }
    case 'revealTopMayBond': {
      const plx = state.players[owner];
      const uid = plx.deck.pop();
      if (uid) {
        noteReveal(state, owner, [uid]);
        queueChoice(state, { player: owner, kind: 'revealTopBond',
          optional: true, uid, sourceCode: srcCode,
          label: '[' + label + '] 公開牌頂「' + cardName(state, uid) +
            '」，可放絆區（不發動＝送退避區）' });
      }
      break;
    }
    case 'revealTopDestroySameCost': {
      const plx = state.players[owner];
      const uid = plx.deck.pop();
      if (uid) {
        noteReveal(state, owner, [uid]);
        const cost = cardOf(state, uid).deploy_cost || 0;
        plx.retreat.push(uid);
        queueChoice(state, { player: owner, kind: 'chooseTarget',
          optional: true, sourceCode: srcCode,
          label: '[' + label + '] 可破壞 1 名登場費用 ' + cost +
            ' 的非主人公敵方',
          candidateUnitIds: unitsOf(state, 1 - owner).filter(function (u) {
            return !u.isMC &&
              (topCard(state, u).deploy_cost || 0) === cost;
          }).map(function (u) { return u.id; }),
          onChoose: { effect: { type: 'destroyTarget' },
            srcUnitId: srcUnit.id, name_en: def.name_en,
            name_zh: def.name_zh, trigger: def.trigger } });
      }
      break;
    }
    case 'revealOpponentHandRandomIfMCName': {
      const opp = state.players[1 - owner];
      if (opp.hand.length) {
        const uid = opp.hand[Math.floor(state._rng() * opp.hand.length)];
        noteReveal(state, 1 - owner, [uid]);
        const mc = unitsOf(state, 1 - owner).find(function (u) {
          return u.isMC; });
        log(state, owner, '[' + label + '] 公開對手手牌「' +
          cardName(state, uid) + '」。', srcCode);
        if (mc && namesIntersect(cardUnitNames(state, cardOf(state, uid)),
            unitNamesOf(state, mc))) drawCards(state, owner, 1);
      }
      break;
    }
    case 'supportForceFail': {
      if (ctx.combat) {
        const side = owner === ctx.combat.attackerPlayer ? 'def' : 'atk';
        ctx.combat[side + 'SupportForceFail'] = true;
      }
      break;
    }
    case 'destroyAllNonMCIfNoOrbs': {
      if (state.players[1 - owner].orbs.length === 0) {
        unitsOf(state, 1 - owner).filter(function (u) {
          return !u.isMC; }).slice().forEach(function (u) {
            destroyUnit(state, u, null, false, 1, true); });
      }
      break;
    }
    case 'revealTopMayDeploy': {
      const plx = state.players[owner];
      const uid = plx.deck.pop();
      if (uid) {
        noteReveal(state, owner, [uid]);
        queueChoice(state, { player: owner, kind: 'revealTopDeploy',
          optional: true, uid, sourceCode: srcCode,
          label: '[' + label + '] 公開牌頂「' + cardName(state, uid) +
            '」，可登場（不發動＝送退避區）' });
      }
      break;
    }
    case 'handToBondOrBondToHand': {
      queueChoice(state, { player: owner, kind: 'handToBondOrBondToHand',
        optional: true, sourceCode: srcCode,
        label: '[' + label + '] 可選 1 張手牌放絆區（不發動＝選 1 張絆卡加入手牌）',
        candidateCardUids: state.players[owner].hand.slice() });
      break;
    }
    case 'sendSelfBoundless': {
      if (state.units[srcUnit.id] === srcUnit && !srcUnit.isMC) {
        const plx = state.players[owner];
        srcUnit.stack.forEach(function (uid) { plx.infinite.push(uid); });
        delete state.units[srcUnit.id];
        log(state, owner, '[' + label + '] 自身送無限區。', srcCode);
        checkForcedMarch(state, owner);
      }
      break;
    }
    case 'revealTopNameUntapSelf': case 'revealTopNamePower': {
      const plx = state.players[owner];
      const uid = plx.deck.pop();
      if (uid) {
        noteReveal(state, owner, [uid]);
        const c = cardOf(state, uid);
        const hitName = c && namesIntersect(cardUnitNames(state, cardOf(state, uid)),
          ef.unitNameAny || [ef.unitName]);
        plx.retreat.push(uid);
        log(state, owner, '[' + label + '] 公開牌頂' +
          (c ? c.name_en : '') + '送退避區。', srcCode);
        if (hitName && ef.type === 'revealTopNameUntapSelf' &&
            srcUnit.tapped) {
          srcUnit.tapped = false;
          noteUntapped(state, srcUnit, srcUnit);
        }
        if (hitName && ef.type === 'revealTopNamePower')
          powerTo(srcUnit, ef.amount || 0);
      }
      break;
    }
    case 'supportToHand': {
      if (ctx.combat) {
        ctx.combat.supportToHand = ctx.combat.supportToHand || {};
        ctx.combat.supportToHand[owner] = true;
      }
      break;
    }
    case 'deckStackUnderSelf': {
      chosenCards().forEach(function (uid) {
        const plx = state.players[owner];
        const i = plx.deck.indexOf(uid);
        if (i >= 0) plx.deck.splice(i, 1);
        srcUnit.stack.unshift(uid);
        srcUnit.classChanged = true;
        noteStacked(state, srcUnit, false, true, uid);
        log(state, owner, '[' + label + '] 從牌組疊在自身下成長。', srcCode);
      });
      shuffle(state.players[owner].deck, state._rng);
      break;
    }
    case 'revealOpponentTopRecoverLowerCost': {
      const opp = state.players[1 - owner];
      if (!opp.deck.length && opp.retreat.length)
        opp.deck = shuffle(opp.retreat.splice(0), state._rng);
      if (!opp.deck.length) break;
      const uid = opp.deck[opp.deck.length - 1];
      const rc = cardOf(state, uid);
      log(state, owner, '[' + label + '] 公開對手牌組頂：' +
        cardName(state, uid) + '。', codeOf(state, uid));
      noteReveal(state, 1 - owner, [uid]);
      const rcost = deployCostOf(state, 1 - owner, rc);
      const cands = state.players[owner].retreat.filter(function (u) {
        const c = cardOf(state, u);
        if (ef.unitNameNot && cardUnitNames(state, c).includes(ef.unitNameNot))
          return false;
        const dc = deployCostOf(state, owner, c);
        return dc != null && rcost != null && dc < rcost;
      });
      if (cands.length) queueChoice(state, {
        player: owner, kind: 'effectTargetCard', optional: false,
        sourceCode: srcCode,
        label: '[' + label + '] 選1張費用低於公開卡的退避區卡加入手牌',
        candidateUids: cands,
        def: { name_zh: def.name_zh, name_en: def.name_en,
               target: 'chooseRetreatCard',
               effect: { type: 'recoverToHand' } },
        srcUnit, ctx: {},
      });
      break;
    }
    case 'revealTopNameDestroyDefender': {
      const plx = state.players[owner];
      if (!plx.deck.length && plx.retreat.length)
        plx.deck = shuffle(plx.retreat.splice(0), state._rng);
      if (!plx.deck.length) break;
      const uid = plx.deck.pop();
      log(state, owner, '[' + label + '] 公開牌組頂：' +
        cardName(state, uid) + '，送退避區。', codeOf(state, uid));
      noteReveal(state, owner, [uid]);
      plx.retreat.push(uid);
      if (cardUnitNames(state, cardOf(state, uid)).includes(ef.unitName)) {
        const defU = ctx.defendingUnit ||
          (state.pendingCombat && state.units[state.pendingCombat.defenderId]);
        if (defU && state.units[defU.id])
          destroyUnit(state, defU, srcUnit, false, 1, true);
      }
      break;
    }
    case 'winGame': {
      state.winner = owner; state.phase = 'ended';
      log(state, owner, '[' + label + '] 勝利！', srcCode);
      break;
    }
    case 'destroyOpponentMC': {
      const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
      if (mc) destroyUnit(state, mc, srcUnit, false, 1, true);
      break;
    }
    case 'destroyAllUnits': {
      let destroyed = 0;
      const sides = ef.side === 'all' ? [owner, 1 - owner]
        : ef.side === 'allies' ? [owner] : [1 - owner];
      sides.forEach(function (side) {
        unitsOf(state, side).slice().forEach(function (u) {
          if (ef.excludeSelf && u.id === srcUnit.id) return;
          if (ef.filter && !unitMatchesFilter(state, srcUnit, u, ef.filter)) return;
          const r = destroyUnit(state, u, srcUnit, false, 1, true);
          if (r === 'destroyed' || r === 'orb') destroyed++;
        });
      });
      ctx.destroyedCount = destroyed;
      log(state, owner, '[' + label + '] 破壞' + destroyed + '名單位。', srcCode);
      if (ef.opponentDiscardPerDestroyed && destroyed > 0) {
        const opp = 1 - owner;
        const n = Math.min(destroyed * ef.opponentDiscardPerDestroyed,
          state.players[opp].hand.length);
        if (n > 0) queueChoice(state, {
          player: opp, kind: 'discardHandMulti', optional: false,
          sourceCode: srcCode, remaining: n,
          label: '[' + label + '] 對手選' + n + '張手牌送退避區',
          candidateUids: state.players[opp].hand.slice(),
        });
      }
      if (ef.drawPerDestroyed && destroyed > 0)
        drawCards(state, owner, destroyed * ef.drawPerDestroyed);
      checkMcDefeat(state);
      break;
    }
    case 'opponentChooseDestroyOwn': {
      const opp = 1 - owner;
      const cands = unitsOf(state, opp).filter(function (u) {
        return unitMatchesFilter(state, srcUnit, u, ef.filter); });
      if (cands.length) queueChoice(state, {
        player: opp, kind: 'effectTargetUnit', optional: false,
        sourceCode: srcCode,
        label: '[' + label + '] 對手選1名自己的單位破壞',
        candidateUnitIds: cands.map(function (u) { return u.id; }),
        def: { name_zh: def.name_zh, name_en: def.name_en,
               target: 'chooseEnemy', effect: { type: 'destroyTarget' } },
        srcUnit, ctx: {},
      });
      break;
    }
    case 'opponentBondToRetreat': {
      const opp = 1 - owner;
      const n = Math.min(ef.amount || 1, state.players[opp].bonds.length);
      if (n > 0) queueChoice(state, {
        player: opp, kind: 'bondToRetreatChoice', optional: false,
        sourceCode: srcCode, remaining: n,
        label: '[' + label + '] 對手選' + n + '張自己的絆送退避區',
        candidateUids: state.players[opp].bonds.map(function (b) { return b.uid; }),
      });
      break;
    }
    case 'opponentSacrificeChoice': {
      const opp = 1 - owner, opl = state.players[opp];
      const cands = opl.hand.concat(
        opl.bonds.map(function (b) { return b.uid; }),
        opl.orbs.map(orbUid));
      if (cands.length) queueChoice(state, {
        player: opp, kind: 'sacrificeChoice', optional: false,
        sourceCode: srcCode,
        label: '[' + label + '] 對手選1張手牌/絆/寶玉送退避區',
        candidateUids: cands,
      });
      break;
    }
    case 'opponentHandToBondFaceDown': {
      const opp = 1 - owner;
      if (state.players[opp].hand.length) queueChoice(state, {
        player: opp, kind: 'handToBondFaceDownChoice', optional: !!ef.optional,
        sourceCode: srcCode,
        label: '[' + label + '] 對手選1張手牌裏側放絆區',
        candidateUids: state.players[opp].hand.slice(),
      });
      break;
    }
    case 'handToBondFaceDown': {
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        const plx = state.players[owner];
        const i = plx.hand.indexOf(uid); if (i < 0) return;
        plx.hand.splice(i, 1); plx.bonds.push({ uid, faceUp: false });
        log(state, owner, '[' + label + '] 手牌裏側放絆區（絆共' + plx.bonds.length + '）。', srcCode);
        noteBondPlaced(state, owner, uid, false);
      });
      break;
    }
    case 'orbToBond': case 'orbToRetreat': case 'orbToDeckTop': {
      const who = ef.whose === 'opponent' ? 1 - owner : owner;
      const plx = state.players[who];
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        const i = plx.orbs.findIndex(function (o) { return orbUid(o) === uid; });
        if (i < 0) return;
        const faceUp = orbFaceUp(plx.orbs[i]);
        plx.orbs.splice(i, 1);
        if (ef.type === 'orbToBond') { plx.bonds.push({ uid, faceUp: ef.faceDown ? false : faceUp });
          noteBondPlaced(state, who, uid, ef.faceDown ? false : faceUp); }
        else if (ef.type === 'orbToRetreat') plx.retreat.push(uid);
        else plx.deck.push(uid);
        log(state, owner, '[' + label + '] 寶玉移動（剩' + plx.orbs.length + '）。', srcCode);
      });
      break;
    }
    case 'bondToRetreatChosen': {
      const who = ef.whose === 'opponent' ? 1 - owner : owner;
      const plx = state.players[who];
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        const i = plx.bonds.findIndex(function (b) { return b.uid === uid; });
        if (i < 0) return;
        plx.bonds.splice(i, 1); plx.retreat.push(uid);
        log(state, owner, '[' + label + '] 絆「' + cardName(state, uid) + '」送退避區。', srcCode);
      });
      break;
    }
    case 'flipAllOrbs': {
      const plx = state.players[owner];
      plx.orbs = plx.orbs.map(function (o) {
        return { uid: orbUid(o), faceUp: ef.to === 'up' }; });
      log(state, owner, '[' + label + '] 全部寶玉翻為' + (ef.to === 'up' ? '表側' : '裏側') + '。', srcCode);
      break;
    }
    case 'drawUntil': {
      const need = Math.max(0, (ef.handSize || 0) - state.players[owner].hand.length);
      if (need) drawCards(state, owner, need);
      log(state, owner, '[' + label + '] 抽至手牌' + ef.handSize + '張。', srcCode);
      break;
    }
    case 'discardAllHand': {
      const plx = state.players[owner];
      const n = plx.hand.length;
      const allH = plx.hand.splice(0);
      allH.forEach(function (uid) { plx.retreat.push(uid); });
      if (allH.length) noteHandToRetreat(state, owner, allH);
      ctx.discardedCount = n;
      state._lastCostCtx = state._lastCostCtx || {};
      state._lastCostCtx.costDiscardCount = n;
      log(state, owner, '[' + label + '] 手牌' + n + '張全送退避區。', srcCode);
      break;
    }
    case 'opponentDiscardDownTo': {
      const opp = 1 - owner;
      const excess = state.players[opp].hand.length - (ef.keep || 0);
      if (excess > 0) queueChoice(state, {
        player: opp, kind: 'discardHandMulti', optional: false,
        sourceCode: srcCode, remaining: excess,
        label: '[' + label + '] 對手手牌棄至' + ef.keep + '張',
        candidateUids: state.players[opp].hand.slice(),
      });
      break;
    }
    case 'opponentBondDownTo': {
      const opp = 1 - owner;
      const excess = state.players[opp].bonds.length - (ef.keep || 0);
      if (excess > 0) queueChoice(state, {
        player: opp, kind: 'bondToRetreatChoice', optional: false,
        sourceCode: srcCode, remaining: excess,
        label: '[' + label + '] 對手絆送退避區至剩' + ef.keep + '張',
        candidateUids: state.players[opp].bonds.map(function (b) { return b.uid; }),
      });
      break;
    }
    case 'handReturnDeckDrawSame': {
      const plx = state.players[owner];
      const n = plx.hand.length;
      plx.deck.push.apply(plx.deck, plx.hand.splice(0));
      shuffle(plx.deck, state._rng);
      drawCards(state, owner, n);
      log(state, owner, '[' + label + '] 手牌洗回牌組，抽' + n + '張。', srcCode);
      break;
    }
    case 'moveSelfToNamedRow': {
      const anchor = unitsOf(state, owner).find(function (u) {
        return u.id !== srcUnit.id &&
          unitNamesOf(state, u).includes(ef.unitName); });
      if (anchor && anchor.row !== srcUnit.row) {
        moveUnit(srcUnit);
        if (ef.powerIfMoved) {
          srcUnit.tempEffects = srcUnit.tempEffects || [];
          srcUnit.tempEffects.push({ amount: ef.powerIfMoved,
            expiresAfterPlayer: expiresAfter('turn') });
          log(state, owner, '[' + label + '] 戰鬥力+' + ef.powerIfMoved + '。', srcCode);
        }
      }
      break;
    }
    case 'moveSelfToAffinityArea': {
      const rows = {};
      unitsOf(state, owner).forEach(function (u) {
        if (u.id !== srcUnit.id &&
            affinitiesOf(state, u).includes(ef.affinity)) rows[u.row] = true;
      });
      const other = srcUnit.row === 'vanguard' ? 'rearguard' : 'vanguard';
      if (rows[other] && !rows[srcUnit.row]) moveUnit(srcUnit);
      else if (rows[other] && rows[srcUnit.row]) queueChoice(state, {
        player: owner, kind: 'moveUnit', optional: true, sourceCode: srcCode,
        label: '[' + label + '] 可移動至另一列（不發動＝留在原列）',
        candidateUnitIds: [srcUnit.id],
      });
      break;
    }
    case 'moveChosenToSourceRow': {
      chosenUnits().forEach(function (u) {
        if (state.units[u.id] && u.row !== srcUnit.row) moveUnit(u);
      });
      break;
    }
    case 'deployOrHandChoice': case 'deployOrStackChoice': {
      const uid = ctx.chosenUid;
      if (uid && ef.condCostEqual != null &&
          cardOf(state, uid).deployCost !== ef.condCostEqual) {
        const i = state.players[owner].retreat.indexOf(uid);
        if (i >= 0) state.players[owner].retreat.splice(i, 1);
        state.players[owner].hand.push(uid);
        log(state, owner, '[' + label + '] 「' + cardName(state, uid) + '」加入手牌。', codeOf(state, uid));
        break;
      }
      if (uid) queueChoice(state, {
        player: owner, kind: ef.type, optional: true, sourceCode: srcCode,
        label: '[' + label + '] 「' + cardName(state, uid) + '」登場（選卡）或' +
          (ef.type === 'deployOrHandChoice' ? '加入手牌（不選）' : '疊放升級（不選）'),
        candidateUids: [uid], def, srcUnit, ctx: {},
      });
      break;
    }
    case 'stackOnTopChosenAlly': case 'stackUnderChosenAllyCard': {
      // ctx.chosenUnit = ally (main target); card chosen via sequential step
      // stored in ef.cardZone/filter: queue card choice now.
      const ally = ctx.chosenUnit;
      if (!ally) break;
      const zone = ef.zone || 'retreat';
      const names = unitNamesOf(state, ally);
      const pool = (state.players[owner][zone] || []).filter(function (uid) {
        const card = cardOf(state, uid);
        if (!namesIntersect(cardUnitNames(state, card), names)) return false;
        if (ef.requireClassChangeCost && card.classChangeCost == null) return false;
        if (ef.filter && !cardMatchesFilter(state, srcUnit, uid, ef.filter)) return false;
        return true;
      });
      if (pool.length) queueChoice(state, {
        player: owner, kind: 'effectTargetCard', optional: !!ef.optional,
        sourceCode: srcCode,
        label: '[' + label + '] 選1張與「' + unitName(state, ally) + '」同名的卡疊放',
        candidateUids: pool,
        def: { name_zh: def.name_zh, name_en: def.name_en,
               target: zone === 'hand' ? 'chooseHandCard'
                 : zone === 'deck' ? 'chooseDeckCard' : 'chooseRetreatCard',
               effect: { type: 'stackCardOnUnit', unitId: ally.id,
                         onTop: ef.type === 'stackOnTopChosenAlly',
                         classChange: !!ef.requireClassChangeCost,
                         shuffleDeck: zone === 'deck' } },
        srcUnit, ctx: {},
      });
      break;
    }
    case 'stackCardOnUnit': {
      const uid = ctx.chosenUid;
      const target = state.units[ef.unitId];
      if (!uid || !target) break;
      const plx = state.players[owner];
      let removed = false;
      ['retreat', 'hand', 'deck'].forEach(function (zone) {
        const i = plx[zone].indexOf(uid);
        if (i >= 0 && !removed) {
          plx[zone].splice(i, 1); removed = true;
          if (zone === 'deck' && ef.shuffleDeck) shuffle(plx.deck, state._rng);
        }
      });
      if (!removed) break;
      if (ef.onTop) {
        target.stack.push(uid);
        target.tempPower = 0; target.tempEffects = []; target.tempRange = null;
        target.tempAffinities = []; target.usedEffects = {};
        const isCC = cardOf(state, uid).classChangeCost != null;
        if (isCC) {
          target.classChangedTurnKey = onceKeyOf(state);
          drawCards(state, owner, 1);
        }
        log(state, owner, '[' + label + '] 「' + cardName(state, uid) +
          '」疊在「' + unitName(state, target) + '」上方。', srcCode);
        noteStacked(state, target, true, true, uid);
        fireDeploy(state, target, { deployedClassChange: isCC,
          deployedViaSkill: true, deployedLevelUp: true });
      } else {
        target.stack.unshift(uid);
        target.classChanged = true;
        log(state, owner, '[' + label + '] 「' + cardName(state, uid) +
          '」疊在「' + unitName(state, target) + '」下方（成長）。', srcCode);
        noteStacked(state, target, false, true, uid);
      }
      break;
    }
    case 'recoverOrDrawIfBoundlessEmpty': {
      const plx = state.players[owner];
      if (!plx.infinite.length) {
        drawCards(state, owner, 1);
        log(state, owner, '[' + label + '] 無限區無卡，抽1張。', srcCode);
      } else queueChoice(state, {
        player: owner, kind: 'effectTargetCard', optional: false,
        sourceCode: srcCode, label: '[' + label + '] 選1張無限區卡加入手牌',
        candidateUids: plx.infinite.slice(),
        def: { name_zh: def.name_zh, name_en: def.name_en,
               target: 'chooseInfiniteCard', effect: { type: 'recoverToHand' } },
        srcUnit, ctx: {},
      });
      break;
    }
    case 'retreatSameNameToBoundless': {
      const who = ef.whose === 'opponent' ? 1 - owner : owner;
      const plx = state.players[who];
      let names = [];
      if (ef.nameFrom === 'opponentMC') {
        const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
        if (mc) names = unitNamesOf(state, mc);
      } else if (ctx.chosenUnit) names = unitNamesOf(state, ctx.chosenUnit);
      else if (ef.unitName) names = [ef.unitName];
      const moved = [];
      plx.retreat = plx.retreat.filter(function (uid) {
        if (namesIntersect(cardUnitNames(state, cardOf(state, uid)), names)) {
          moved.push(uid); return false;
        }
        return true;
      });
      moved.forEach(function (uid) { plx.infinite.push(uid); });
      log(state, owner, '[' + label + '] 退避區同名卡' + moved.length + '張送無限區。', srcCode);
      break;
    }
    case 'mcStackTopToRetreat': {
      const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
      if (mc && isLeveledUp(state, mc)) {
        const uid = mc.stack.pop();
        state.players[1 - owner].retreat.push(uid);
        log(state, owner, '[' + label + '] 對手主人公最上方卡「' +
          cardName(state, uid) + '」送退避區。', srcCode);
        if (mc.stack.length > 1) queueChoice(state, {
          player: 1 - owner, kind: 'chooseMcTop', optional: false,
          sourceCode: srcCode,
          label: '[' + label + '] 對手選主人公新的最上方卡',
          candidateUids: mc.stack.slice(), mcUnitId: mc.id,
        });
        mc.tempPower = 0; mc.tempEffects = []; mc.tempRange = null;
        mc.tempAffinities = []; mc.usedEffects = {};
      }
      break;
    }
    case 'revealOnly': {
      const who = ef.whose === 'opponent' ? 1 - owner : owner;
      const plx = state.players[who];
      for (let i = 0; i < (ef.amount || 1); i++) {
        const uid = plx.deck[plx.deck.length - 1 - i];
        if (uid) log(state, owner, '[' + label + '] 公開' +
          (who === owner ? '自己' : '對手') + '牌組頂：' + cardName(state, uid) + '。',
          codeOf(state, uid));
      }
      break;
    }
    case 'lookAtOrbs': {
      const plx = state.players[owner];
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : plx.orbs.map(orbUid));
      uids.forEach(function (uid) {
        log(state, owner, '[' + label + '] 查看寶玉：' + cardName(state, uid) + '。',
          codeOf(state, uid));
      });
      break;
    }
    case 'revealTop': {
      // ef: {amount, whose, disposition:'retreat'|'hand'|'bond'|'bondFaceDown'|
      //      'boundless'|'stay'|'bottom'|'deploy', cond:{...}, thenEffect,
      //      thenTarget, thenTargetFilter, elseEffect, payFlipBond,
      //      thenIfCond:'met'|'notMet'|'always'}
      const who = ef.whose === 'opponent' ? 1 - owner : owner;
      const plx = state.players[who];
      const revealed = [];
      for (let i = 0; i < (ef.amount || 1); i++) {
        const uid = takeTop(state, who);
        if (!uid) break;
        revealed.push(uid);
      }
      revealed.forEach(function (uid) {
        log(state, owner, '[' + label + '] 公開' +
          (who === owner ? '自己' : '對手') + '牌組頂：' + cardName(state, uid) + '。',
          codeOf(state, uid));
      });
      const cards = revealed.map(function (uid) { return cardOf(state, uid); });
      let condMet = true;
      const cnd = ef.cond || {};
      if (cnd.minCost != null)
        condMet = cards.length && cards.every(function (c) {
          const dc = deployCostOf(state, who, c);
          return dc != null && dc >= cnd.minCost; });
      if (cnd.maxCost != null)
        condMet = cards.length && cards.every(function (c) {
          const dc = deployCostOf(state, who, c);
          return dc != null && dc <= cnd.maxCost; });
      if (cnd.affinity)
        condMet = cards.some(function (c) {
          return cardAffinitiesOf(state, c).includes(cnd.affinity); });
      if (cnd.allAffinity)
        condMet = cards.length && cards.every(function (c) {
          return cardAffinitiesOf(state, c).includes(cnd.allAffinity); });
      if (cnd.symbol)
        condMet = cards.some(function (c) {
          return cardSymbolsOf(state, c).includes(cnd.symbol); });
      if (cnd.allSymbol)
        condMet = cards.length && cards.every(function (c) {
          return cardSymbolsOf(state, c).includes(cnd.allSymbol); });
      if (cnd.symbolAny)
        condMet = cards.some(function (c) {
          return cnd.symbolAny.some(function (x) {
            return cardSymbolsOf(state, c).includes(x); }); });
      if (cnd.allColor)
        condMet = cards.length && cards.every(function (c) {
          return cardColors(c).includes(cnd.allColor); });
      if (cnd.unitName)
        condMet = cards.some(function (c) {
          return cardUnitNames(state, c).includes(cnd.unitName); });
      if (cnd.notAffinity)
        condMet = cards.length && cards.every(function (c) {
          return !cardAffinitiesOf(state, c).includes(cnd.notAffinity); });
      if (cnd.notSymbol)
        condMet = cards.length && cards.every(function (c) {
          return !cardSymbolsOf(state, c).includes(cnd.notSymbol); });
      if (cnd.hasCrestPower)
        condMet = cards.some(function (c) { return cardHasCrestPower(c); });
      ctx.revealedUids = revealed.slice();
      ctx.revealedNames = [];
      cards.forEach(function (c) {
        cardUnitNames(state, c).forEach(function (n) {
          if (!ctx.revealedNames.includes(n)) ctx.revealedNames.push(n); });
      });
      const dispose = function () {
        if (ef.disposition === 'bondConditionalSymbol') {
          revealed.forEach(function (uid) {
            const faceUp = cardSymbolsOf(state, cardOf(state, uid))
              .includes(ef.bondSymbol);
            plx.bonds.push({ uid, faceUp });
          });
          return;
        }
        revealed.forEach(function (uid) {
          if (ef.disposition === 'hand') plx.hand.push(uid);
          else if (ef.disposition === 'bond') plx.bonds.push({ uid, faceUp: true });
          else if (ef.disposition === 'bondFaceDown') plx.bonds.push({ uid, faceUp: false });
          else if (ef.disposition === 'boundless') plx.infinite.push(uid);
          else if (ef.disposition === 'stay') plx.deck.push(uid);
          else if (ef.disposition === 'bottom') plx.deck.unshift(uid);
          else if (ef.disposition === 'deploy') {
            const unit = newUnit(state, who, uid, 'vanguard', false);
            log(state, owner, '[' + label + '] 登場：' + cardName(state, uid) + '。', srcCode);
            queueChoice(state, {
              player: who, kind: 'moveUnit', optional: true, sourceCode: srcCode,
              deployRowChoice: true,
              label: '[' + label + '] 登場列選擇：可移動至後衛（不發動＝留在前衛）',
              candidateUnitIds: [unit.id],
            });
            triggerEffects(state, unit, 'onDeploy', {});
            triggerAllyDeploy(state, unit);
            checkSameName(state, who);
          } else plx.retreat.push(uid);
        });
      };
      const runThen = function (thenEff, thenTarget, thenFilter) {
        if (!thenEff) return;
        let thenCount = ef.thenTargetCount || null;
        if (thenCount && thenCount.upToPer === 'revealedNameCount') {
          const n = revealed.filter(function (uid) {
            return cardUnitNames(state, cardOf(state, uid))
              .includes(thenCount.unitName); }).length;
          thenCount = { upTo: n };
          if (!n) return;
        }
        const subDef = { name_zh: def.name_zh, name_en: def.name_en,
          target: thenTarget || null, targetFilter: thenFilter || null,
          targetCount: thenCount, effect: thenEff };
        if (thenTarget && thenTarget.indexOf('choose') === 0) {
          let cands = isCardTarget(subDef)
            ? legalTargetCards(state, srcUnit, subDef)
            : legalTargetUnits(state, srcUnit, subDef);
          if (ef.thenFilterRevealedName && !isCardTarget(subDef))
            cands = cands.filter(function (u) {
              return namesIntersect(unitNamesOf(state, u), ctx.revealedNames); });
          if (ef.thenFilterRevealedName && isCardTarget(subDef))
            cands = cands.filter(function (uid) {
              return namesIntersect(cardUnitNames(state, cardOf(state, uid)),
                ctx.revealedNames); });
          if (!cands.length) return;
          queueChoice(state, {
            player: owner,
            kind: isCardTarget(subDef) ? 'effectTargetCard' : 'effectTargetUnit',
            optional: !!ef.thenOptional, sourceCode: srcCode,
            label: '[' + label + '] 選目標',
            candidateUids: isCardTarget(subDef) ? cands : undefined,
            candidateUnitIds: isCardTarget(subDef) ? undefined
              : cands.map(function (u) { return u.id; }),
            def: subDef, srcUnit, ctx: {},
          });
        } else if (ef.payFlipBond) {
          if (!canPayCost(state, srcUnit, { flipBond: ef.payFlipBond })) return;
          queueChoice(state, {
            player: owner, kind: 'optionalEffect', optional: true,
            sourceCode: srcCode,
            label: '[' + label + '] 是否翻' + ef.payFlipBond + '絆發動後續效果',
            def: Object.assign({}, subDef, { cost: { flipBond: ef.payFlipBond } }),
            srcUnit, ctx: {},
          });
        } else {
          applyEffect(state, srcUnit, subDef, ctx);
        }
      };
      const when = ef.thenIfCond || 'met';
      if (ef.dispositionOnlyIfCond && !condMet) {
        // leave revealed cards on top of deck
        revealed.slice().reverse().forEach(function (uid) {
          plx.deck.push(uid); });
        break;
      }
      if (ef.dispositionOptional && ef.disposition === 'retreat' &&
          revealed.length) {
        queueChoice(state, {
          player: owner, kind: 'optionalEffect', optional: true,
          sourceCode: srcCode,
          label: '[' + label + '] 是否將公開的卡送至退避區',
          def: { name_zh: def.name_zh, name_en: def.name_en,
                 effect: { type: 'draw', amount: 0 } },
          srcUnit, ctx: {},
          revealRetreatUids: revealed.slice(), revealWho: who,
        });
        break;
      }
      if (ef.dispositionOptional && ef.disposition === 'hand' &&
          revealed.length) {
        queueChoice(state, {
          player: owner, kind: 'optionalEffect', optional: true,
          sourceCode: srcCode,
          label: '[' + label + '] 是否將公開的卡加入手牌',
          def: { name_zh: def.name_zh, name_en: def.name_en,
                 effect: { type: 'draw', amount: 0 } },
          srcUnit, ctx: {},
          revealHandUids: revealed.slice(),
        });
        break;
      }
      if (ef.dispositionBeforeThen) dispose();
      if (when === 'always' || (when === 'met' && condMet) ||
          (when === 'notMet' && !condMet))
        runThen(ef.thenEffect, ef.thenTarget, ef.thenTargetFilter);
      if (!condMet && ef.elseEffect)
        runThen(ef.elseEffect, ef.elseTarget, ef.elseTargetFilter);
      if (!ef.dispositionBeforeThen) dispose();
      break;
    }
    case 'lookTop': {
      // ef: {amount, pickMax, pickExact, pickFilter, pickDest:'hand'|'top'|
      //      'bottom'|'retreat'|'deploy'|'stackSameName', restDest:'retreat'|
      //      'boundless'|'top'|'bottom', restOrderChoice, pickOptional}
      const plx = state.players[owner];
      const revealed = [];
      for (let i = 0; i < (ef.amount || 1); i++) {
        const uid = takeTop(state, owner);
        if (!uid) break;
        revealed.push(uid);
      }
      if (!revealed.length) break;
      revealed.forEach(function (uid) {
        log(state, owner, '[' + label + '] 查看牌組頂：' + cardName(state, uid) + '。',
          codeOf(state, uid));
      });
      const cands = revealed.filter(function (uid) {
        return cardMatchesFilter(state, srcUnit, uid, ef.pickFilter); });
      const pickMax = ef.pickMax == null ? 1 : ef.pickMax;
      if (pickMax > 0 && cands.length) {
        queueChoice(state, {
          player: owner, kind: 'lookTopPick', optional: ef.pickOptional !== false,
          sourceCode: srcCode, revealed, pickMax,
          pickExact: ef.pickExact || null, picked: [],
          pickDest: ef.pickDest || 'hand', restDest: ef.restDest || 'retreat',
          restOrderChoice: !!ef.restOrderChoice, def, srcUnit,
          label: '[' + label + '] 選至多' + pickMax + '張（其餘' +
            (ef.restDest === 'top' ? '放回牌組頂' :
             ef.restDest === 'boundless' ? '送無限區' :
             ef.restDest === 'bottom' ? '放牌組底' : '送退避區') + '）',
          candidateUids: cands,
        });
      } else {
        // no pick: rest disposition directly (order choice if requested)
        if (ef.restOrderChoice && (ef.restDest || 'top') === 'top' &&
            revealed.length > 1) {
          queueChoice(state, {
            player: owner, kind: 'orderTop', optional: false,
            sourceCode: srcCode, revealed, ordered: [],
            label: '[' + label + '] 依序選放回牌組頂的順序（先選＝最上方）',
            candidateUids: revealed.slice(),
          });
        } else {
          revealed.slice().reverse().forEach(function (uid) {
            if (ef.restDest === 'boundless') plx.infinite.push(uid);
            else if (ef.restDest === 'bottom') plx.deck.unshift(uid);
            else if (ef.restDest === 'top') plx.deck.push(uid);
            else plx.retreat.push(uid);
          });
        }
      }
      break;
    }
    case 'opponentHandRandom': {
      const opp = 1 - owner, opl = state.players[opp];
      if (!opl.hand.length) break;
      const uid = opl.hand[Math.floor(state._rng() * opl.hand.length)];
      const card = cardOf(state, uid);
      log(state, owner, '[' + label + '] 隨機公開對手手牌：' + cardName(state, uid) + '。',
        codeOf(state, uid));
      const dc = deployCostOf(state, opp, card);
      let condMet = true;
      if (ef.maxCost != null) condMet = dc != null && dc <= ef.maxCost;
      if (ef.minCost != null) condMet = dc != null && dc >= ef.minCost;
      if (ef.then === 'retreatThat' && condMet) {
        opl.hand.splice(opl.hand.indexOf(uid), 1);
        opl.retreat.push(uid);
        log(state, owner, '[' + label + '] 該卡送退避區。', srcCode);
      } else if (ef.then === 'draw' && condMet) {
        drawCards(state, owner, ef.drawAmount || 1);
      } else if (ef.then === 'retreatThatThenDestroySameName') {
        opl.hand.splice(opl.hand.indexOf(uid), 1);
        opl.retreat.push(uid);
        const names = cardUnitNames(state, card);
        const cands = unitsOf(state, opp).filter(function (u) {
          return namesIntersect(unitNamesOf(state, u), names); });
        if (cands.length) queueChoice(state, {
          player: owner, kind: 'effectTargetUnit', optional: false,
          sourceCode: srcCode, label: '[' + label + '] 選1名同名敵方破壞',
          candidateUnitIds: cands.map(function (u) { return u.id; }),
          def: { name_zh: def.name_zh, name_en: def.name_en,
                 target: 'chooseEnemy', effect: { type: 'destroyTarget' } },
          srcUnit, ctx: {},
        });
      }
      break;
    }
    case 'guessCard': {
      // chosen hand card (ctx.chosenUid) or random own hand card chosen by
      // player via main target; opponent guesses name / cost parity.
      const uid = ctx.chosenUid;
      if (!uid) break;
      const card = cardOf(state, uid);
      const isName = ef.mode === 'name';
      const truth = isName
        ? cardUnitNames(state, card).includes(ef.unitName)
        : (deployCostOf(state, owner, card) || 0) % 2 === 1;
      queueChoice(state, {
        player: 1 - owner, kind: 'guessCard', optional: false,
        sourceCode: srcCode, truth, thenEffect: ef.thenEffect,
        guessUid: uid, def, srcUnit,
        label: '[' + label + '] 對手猜測：' + (isName
          ? '該卡角色名是否為「' + ef.unitName + '」'
          : '該卡出撃費用是奇數還是偶數'),
        candidateUids: isName ? ['是', '否'] : ['奇數', '偶數'],
      });
      break;
    }
    case 'chooseAffinityAcquire': {
      queueChoice(state, {
        player: owner, kind: 'chooseAffinity', optional: false,
        sourceCode: srcCode, affinities: ef.affinities, range: ef.range,
        target: def.target || 'allAllies', def, srcUnit,
        label: '[' + label + '] 選1種屬性（全體味方取得該屬性' +
          (ef.range ? '與射程' + ef.range : '') + '）',
        candidateUids: ef.affinities.slice(),
      });
      break;
    }
    case 'discardAnyDrawPer': {
      const plx = state.players[owner];
      const cands = plx.hand.filter(function (uid) {
        return cardMatchesFilter(state, srcUnit, uid, ef.filter); });
      if (cands.length) queueChoice(state, {
        player: owner, kind: 'discardAnyThen', optional: true,
        sourceCode: srcCode, discarded: 0, def, srcUnit,
        label: '[' + label + '] 選任意張手牌送退避區（每張抽1，不選＝結束）',
        candidateUids: cands,
      });
      break;
    }
    case 'destroyPerCostDiscard': {
      const n = ctx.costDiscardCount || 0;
      if (n > 0) {
        const cands = unitsOf(state, 1 - owner).filter(function (u) {
          return unitMatchesFilter(state, srcUnit, u, ef.filter); });
        if (cands.length) queueChoice(state, {
          player: owner, kind: 'effectTargetUnit', optional: false,
          sourceCode: srcCode, remainingDestroy: n,
          label: '[' + label + '] 選1名敵方破壞（還可破壞' + n + '名）',
          candidateUnitIds: cands.map(function (u) { return u.id; }),
          def: { name_zh: def.name_zh, name_en: def.name_en,
                 target: 'chooseEnemy', targetCount: n,
                 effect: { type: 'destroyTarget' } },
          srcUnit, ctx: {},
        });
      }
      break;
    }
    case 'powerPerCostCount': {
      const amt = (ef.amount || 0) * (ctx.costCount || 0);
      if (amt) {
        srcUnit.tempEffects = srcUnit.tempEffects || [];
        srcUnit.tempEffects.push({ amount: amt,
          expiresAfterPlayer: expiresAfter(ef.duration || 'turn') });
      }
      log(state, owner, '[' + label + '] 戰鬥力' + (amt >= 0 ? '+' : '') + amt + '。', srcCode);
      break;
    }
    case 'bothRevealTopBoundless': {
      [owner, 1 - owner].forEach(function (who) {
        for (let i = 0; i < (ef.amount || 1); i++) {
          const uid = takeTop(state, who);
          if (!uid) break;
          log(state, owner, '[' + label + '] 公開' +
            (who === owner ? '自己' : '對手') + '牌組頂：' + cardName(state, uid) +
            '，送無限區。', codeOf(state, uid));
          state.players[who].infinite.push(uid);
        }
      });
      break;
    }
    case 'bothRevealTop': {
      [owner, 1 - owner].forEach(function (who) {
        const plx = state.players[who];
        const uid = plx.deck[plx.deck.length - 1];
        if (uid) log(state, owner, '[' + label + '] 公開' +
          (who === owner ? '自己' : '對手') + '牌組頂：' + cardName(state, uid) + '。',
          codeOf(state, uid));
      });
      break;
    }
    case 'bothDiscardThenDraw': {
      [owner, 1 - owner].forEach(function (who) {
        if (state.players[who].hand.length) queueChoice(state, {
          player: who, kind: 'discardHandMulti', optional: false,
          sourceCode: srcCode, remaining: 1,
          label: '[' + label + '] 選1張手牌送退避區',
          candidateUids: state.players[who].hand.slice(),
        });
      });
      // draw after both discards resolve: queue optionalEffect-like marker
      queueChoice(state, {
        player: owner, kind: 'optionalEffect', optional: false,
        sourceCode: srcCode, label: '[' + label + '] 雙方抽1張',
        def: { name_zh: def.name_zh, name_en: def.name_en,
               effect: { type: 'bothDraw', amount: ef.amount || 1 } },
        srcUnit, ctx: {},
      });
      break;
    }
    case 'bothDraw': {
      drawCards(state, owner, ef.amount || 1);
      drawCards(state, 1 - owner, ef.amount || 1);
      break;
    }
    case 'optionalPayEffect': {
      // "You may [cost]. If you do, <effect>" as a body step.
      if (ef.condition && !conditionOk(state, srcUnit, ef.condition, ctx)) break;
      if (ef.cost && !canPayCost(state, srcUnit, ef.cost)) break;
      const subDef = { name_zh: def.name_zh, name_en: def.name_en,
        cost: ef.cost || null, target: ef.target || null,
        targetFilter: ef.targetFilter || null,
        targetCount: ef.targetCount || null, effect: ef.effect };
      if (ef.target && ef.target.indexOf('choose') === 0) {
        const cands = isCardTarget(subDef)
          ? legalTargetCards(state, srcUnit, subDef)
          : legalTargetUnits(state, srcUnit, subDef);
        if (!cands.length) break;
        queueChoice(state, {
          player: owner,
          kind: isCardTarget(subDef) ? 'effectTargetCard' : 'effectTargetUnit',
          optional: true, sourceCode: srcCode,
          label: '[' + label + '] 可支付費用發動，選目標',
          candidateUids: isCardTarget(subDef) ? cands : undefined,
          candidateUnitIds: isCardTarget(subDef) ? undefined
            : cands.map(function (u) { return u.id; }),
          def: subDef, srcUnit, ctx: {},
        });
      } else queueChoice(state, {
        player: owner, kind: 'optionalEffect', optional: true,
        sourceCode: srcCode, label: '[' + label + '] 是否支付費用發動',
        def: subDef, srcUnit, ctx: {},
      });
      break;
    }
    case 'handToDeck': {
      const plh = state.players[owner];
      const uids = (ctx.chosenUids && ctx.chosenUids.length) ? ctx.chosenUids
        : (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        const i = plh.hand.indexOf(uid);
        if (i >= 0) { plh.hand.splice(i, 1); plh.deck.push(uid); }
      });
      if (ef.shuffle) shuffle(plh.deck, state._rng);
      log(state, owner, '[' + label + '] 手牌' + uids.length + '張放回牌組並洗牌。', srcCode);
      break;
    }
    case 'descendingEffects': {
      // 1) reveal opponent top; cost>=3 draw, else stop
      const opp = state.players[1 - owner];
      if (!opp.deck.length) break;
      const topUid = opp.deck[opp.deck.length - 1];
      log(state, owner, '[' + label + '] 公開對手牌組頂：' + cardName(state, topUid) + '。', codeOf(state, topUid));
      if ((cardOf(state, topUid).deployCost || 0) < 3) break;
      drawCards(state, owner, 1);
      // 2) choose opponent face-down orb
      const faceDown = opp.orbs.filter(function (o) { return !orbFaceUp(o); })
        .map(orbUid);
      if (!faceDown.length) break;
      queueChoice(state, { kind: 'descendingOrb', player: owner,
        optional: false, sourceCode: srcCode,
        label: '[' + label + '] 選對手1張裏側寶玉公開',
        candidateUids: faceDown, def, srcUnit, ctx: {} });
      break;
    }
    case 'deployTwoChosen': {
      // sequential handled by parser composite; placeholder no-op
      break;
    }
    case 'noEvadeNextOwnTurn': {
      srcUnit.noEvadeNextOwnTurn = state.turn + 1;
      log(state, owner, '[' + label + '] 下個我方回合攻擊不可迴避。', srcCode);
      break;
    }
    case 'shuffleOpponentDeck': {
      shuffle(state.players[1 - owner].deck, state._rng);
      log(state, owner, '[' + label + '] 對手洗牌。', srcCode);
      break;
    }
    case 'chooseOrbRevealCond': {
      const uids = ctx.chosenUids || (ctx.chosenUid ? [ctx.chosenUid] : []);
      uids.forEach(function (uid) {
        const who = state.players[1 - owner].orbs.includes(uid) ? 1 - owner : owner;
        log(state, owner, '[' + label + '] 公開寶玉「' + cardName(state, uid) + '」。', codeOf(state, uid));
        const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
        if (mc && namesIntersect(cardUnitNames(state, cardOf(state, uid)), unitNamesOf(state, mc))) {
          const i = state.players[who].orbs.indexOf(uid);
          if (i >= 0) state.players[who].orbs.splice(i, 1);
          state.players[who].infinite.push(uid);
          log(state, owner, '[' + label + '] 寶玉送至無限區。', codeOf(state, uid));
        }
      });
      break;
    }
    case 'opponentChooseDeployBoundless': {
      const uids = (ctx.chosenUids || []).slice();
      if (uids.length >= 2) {
        queueChoice(state, { kind: 'opponentChooseDeploy', player: 1 - owner,
          candidateUids: uids, label: '選擇1張讓對手登場（其餘送無限區）',
          srcUnit, def });
      } else if (uids.length === 1) {
        applyEffect(state, srcUnit, { name_zh: def.name_zh, name_en: def.name_en,
          target: 'chooseRetreatCard', effect: { type: 'deployChosen' } },
          Object.assign({}, ctx, { chosenUid: uids[0], chosenUids: uids }));
      }
      break;
    }
    case 'revealBottomDeployOrStack': {
      const plb = state.players[owner];
      if (!plb.deck.length) break;
      const uid = plb.deck[0];
      log(state, owner, '[' + label + '] 公開牌組底「' + cardName(state, uid) + '」。', codeOf(state, uid));
      queueChoice(state, { kind: 'bottomDeployOrStack', player: owner,
        candidateUids: [uid], label: '登場（不選則疊放於此單位下）',
        srcUnit, def });
      break;
    }
    case 'boundlessAllSameNameAsRevealed': {
      const names = ctx.revealedNames || [];
      unitsOf(state, 1 - owner).filter(function (u) {
        return !u.isMC && namesIntersect(unitNamesOf(state, u), names);
      }).forEach(function (u) {
        u.stack.forEach(function (uid) { state.players[u.owner].infinite.push(uid); });
        delete state.units[u.id];
        log(state, owner, '[' + label + '] ' + unitName(state, u) + ' 送至無限區。', srcCode);
      });
      checkForcedMarch(state, 1 - owner); checkForcedMarch(state, owner);
      checkMcDefeat(state);
      break;
    }
    case 'destroyAllSameCostAsRevealed': {
      const uids = ctx.revealedUids || [];
      if (!uids.length) break;
      const cost = cardOf(state, uids[0]).deployCost;
      let n = 0;
      unitsOf(state, 1 - owner).filter(function (u) {
        return !u.isMC && cardOf(state, topUid(u)).deployCost === cost;
      }).forEach(function (u) {
        if (destroyUnit(state, u, srcUnit, false, 1, true)) n++;
      });
      ctx.destroyedCount = n;
      break;
    }
    case 'addTopToBondAmount': {
      for (let i = 0; i < (ef.amount || 1); i++) {
        const plx = state.players[owner];
        if (!plx.deck.length) break;
        const uid = plx.deck.pop();
        plx.bonds.push({ uid, faceUp: true });
        log(state, owner, '[' + label + '] 牌組頂「' + cardName(state, uid) + '」置於絆區。', codeOf(state, uid));
        noteBondPlaced(state, owner, uid, true);
      }
      break;
    }
    case 'masquerade': {
      const plx = state.players[owner];
      const uid = takeTop(state, owner);
      if (!uid) break;
      plx.retreat.push(uid);
      noteReveal(state, owner, [uid]);
      log(state, owner, '[' + label + '] 牌組頂「' + cardName(state, uid) + '」送退避區。', srcCode);
      if (plx.bonds.some(function (b) { return b.faceUp; })) {
        queueChoice(state, {
          player: owner, kind: 'optionalEffect', optional: true,
          sourceCode: srcCode, masqueradeUid: uid,
          label: '[' + label + '] 翻1絆登場該卡（失技能/不可升級/回合結束破壞）',
          def: { name_zh: def.name_zh, name_en: def.name_en,
                 cost: { flipBond: 1 },
                 effect: { type: 'masqueradeDeploy', uid } },
          srcUnit, ctx: {},
        });
      }
      break;
    }
    case 'masqueradeDeploy': {
      const plx = state.players[owner];
      const uid = ef.uid;
      const i = plx.retreat.indexOf(uid);
      if (i < 0) break;
      const ban = deployBanReason(state, owner, cardOf(state, uid),
        { srcUnit });
      if (ban) { log(state, owner, '[' + label + '] ' + ban, srcCode); break; }
      plx.retreat.splice(i, 1);
      const unit = { id: 'u' + (state.nextUnitId++), owner, stack: [uid],
        row: 'vanguard', tapped: false, tempPower: 0, isMC: false,
        loseSkillsExpiresAfterPlayer: state.active,
        cannotLevelUp: true, destroyAtTurnEndPlayer: owner };
      state.units[unit.id] = unit;
      log(state, owner, '[' + label + '] 登場「' + cardName(state, uid) + '」。', srcCode);
      queueChoice(state, {
        player: owner, kind: 'moveUnit', optional: true,
        sourceCode: srcCode, deployRowChoice: true,
        label: '[' + label + '] 可移動至後衛（不發動＝前衛）',
        candidateUnitIds: [unit.id] });
      checkSameName(state, owner);
      break;
    }
    case 'recoverChosen': {
      const uid = ctx.chosenUid;
      const pl = state.players[owner];
      const i = uid ? pl.retreat.indexOf(uid) : -1;
      if (i >= 0) {
        pl.retreat.splice(i, 1); pl.hand.push(uid);
        log(state, owner, '[' + label + '] 「' + cardName(state, uid) + '」加入手牌。', srcCode);
        noteRecoverToHand(state, owner, uid, 'retreat');
      }
      break;
    }
    case 'flipBondTarget': {
      const uid = ctx.chosenUid;
      const opl = state.players[1 - owner];
      const b = opl.bonds.find(function (x) { return x.uid === uid; });
      if (b) { b.faceUp = false; log(state, owner, '[' + label + '] 對手絆卡翻為裏側。', srcCode); }
      break;
    }
    case 'boundlessSelfToRetreat': {
      const uid = ctx.sourceUid;
      const pl = state.players[owner];
      const i = uid ? pl.infinite.indexOf(uid) : -1;
      if (i >= 0) {
        pl.infinite.splice(i, 1); pl.retreat.push(uid);
        log(state, owner, '[' + label + '] 無限區卡送退避區。', srcCode);
      }
      break;
    }
    case 'deployFromBoundlessSelf': {
      const uid = ctx.sourceUid;
      const pl = state.players[owner];
      const i = uid ? pl.infinite.indexOf(uid) : -1;
      if (i >= 0) {
        pl.infinite.splice(i, 1);
        const unit = newUnit(state, owner, uid, 'vanguard', false);
        queueChoice(state, { player: owner, kind: 'moveUnit', optional: true,
          sourceCode: srcCode, deployRowChoice: true,
          label: '[' + label + '] 登場列選擇：可移動至後衛（不發動＝前衛）',
          candidateUnitIds: [unit.id] });
        fireDeploy(state, unit, { deployedViaSkill: true, deployedFromZone: 'infinite' });
        checkSameName(state, owner);
      }
      break;
    }
    case 'interceptDeployFromHand': {
      const uid = ctx.sourceUid;
      const pl = state.players[owner];
      const i = uid ? pl.hand.indexOf(uid) : -1;
      const c = ctx.combat || state.pendingCombat;
      if (i >= 0 && c && c.stage === 'intercept') {
        pl.hand.splice(i, 1);
        const unit = newUnit(state, owner, uid, 'vanguard', false);
        unit.deployedSkillName = ef.skillName || def.name_en;
        if (ef.skillName) addRestriction(state, owner, 'skillBan', ef.skillName, null, null);
        c.defenderId = unit.id;
        log(state, owner, '[' + label + '] ' + unitName(state, unit) + ' 從手牌登場代替承受攻擊。', srcCode);
        fireDeploy(state, unit, { deployedViaSkill: true, deployedFromZone: 'hand',
          deployedSkillName: unit.deployedSkillName });
        checkSameName(state, owner);
      }
      break;
    }
    case 'evadePenaltySameName': {
      const c = ctx.combat || state.pendingCombat;
      if (c) c.evadePenaltySameName = ef.amount || 2;
      break;
    }
    case 'treatedRetreatSymbolAura':
    case 'aetherMcTarget':
    case 'handTreatedAsUnitName':
    case 'allowLevelUpFromAny':
    case 'deckUnlimited':
      break;
    case 'secondPhase': {
      // second Bond/Deployment (and Beginning for B16-066SR)
      state._secondPhase = { player: owner, kind: ef.kind || 'bond',
        beginning: !!ef.beginning, bondOnly: !!ef.bondOnly };
      log(state, owner, '[' + label + '] 本回合進行第二次' +
        (ef.beginning ? '開始/絆/出撃階段' : '絆階段') + '。', srcCode);
      break;
    }
    case 'deployFromStackBeneath': {
      // B19-068SR: deploy Holy War Flag cards beneath self as if hand.
      // Implemented as choice of beneath card + row; cost/bond checked.
      const cands = srcUnit.stack.slice(0, -1).filter(function (uid) {
        return !ef.filter || cardFieldsMatch(state, srcUnit,
          cardOf(state, uid), ef.filter); });
      if (!cands.length) break;
      queueChoice(state, {
        player: owner, kind: 'deployBeneathChoice', optional: true,
        sourceCode: srcCode, srcUnitId: srcUnit.id,
        label: '[' + label + '] 選1張疊下卡登場（不發動＝取消）',
        candidateUids: cands });
      break;
    }
    case 'handAcquireSkillGame': {
      const mc = unitsOf(state, owner).find(function (u) { return u.isMC; });
      if (!mc || !ef.skillDef) break;
      mc.tempSkills = mc.tempSkills || [];
      mc.tempSkills.push({ def: ef.skillDef, expiresAfterPlayer: -2 });
      log(state, owner, '[' + label + '] 主人公本局取得技能。', srcCode);
      break;
    }
    case 'supportStackGrowthChoice': {
      // handled in resolveCombat disposition; aura form is no-op here
      break;
    }
    case 'lookOrbOptional': {
      const plx = state.players[owner];
      if (!plx.orbs.length) break;
      queueChoice(state, {
        player: owner, kind: 'lookAtOrb', optional: true,
        sourceCode: srcCode, orbOwner: owner,
        label: '[' + label + '] 可選1個寶玉查看',
        candidateUids: plx.orbs.map(orbUid) });
      break;
    }
    case 'destroyAreaNonMc': {
      queueChoice(state, {
        player: owner, kind: 'chooseAreaDestroyNonMc', optional: false,
        sourceCode: srcCode,
        label: '[' + label + '] 選前衛或後衛，破壞其中非主人公敵方',
        candidateUids: ['front', 'back'], def, srcUnit, ctx: {} });
      break;
    }
    case 'recoverSameNameAsAlly': {
      // target chosen ally in ctx; choose retreat same-name -> hand/stack
      const ally = ctx.chosenUnit;
      if (!ally) break;
      const names = unitNamesOf(state, ally);
      const cands = state.players[owner].retreat.filter(function (uid) {
        return namesIntersect(cardUnitNames(state, cardOf(state, uid)), names); });
      if (!cands.length) break;
      queueChoice(state, {
        player: owner, kind: ef.stack ? 'stackSameNameChoice' : 'recoverAndStack',
        optional: !!def.optional, sourceCode: srcCode,
        allyId: ally.id, stackUnder: !!ef.stackUnder,
        label: '[' + label + '] 選同名退避卡' + (ef.stack ? '疊放' : '加入手牌'),
        candidateCardUids: cands, candidateUids: cands });
      break;
    }
    case 'searchNamedCost': {
      const plx = state.players[owner];
      const cands = plx.deck.filter(function (uid) {
        const c = cardOf(state, uid);
        return cardUnitNames(state, c).includes(ef.unitName) &&
          (ef.deployCostMax == null || num(c.deployCost) <= ef.deployCostMax); });
      if (!cands.length) { log(state, owner, '[' + label + '] 牌組中無符合卡，洗牌。', srcCode);
        plx.deck = shuffle(plx.deck, state._rng); break; }
      queueChoice(state, {
        player: owner, kind: 'manualDeckSearch', optional: false,
        sourceCode: srcCode, destination: 'hand', shuffleAfter: true,
        label: '[' + label + '] 從牌組選「' + ef.unitName + '」加入手牌',
        candidateUids: cands });
      break;
    }
    case 'deployOrHandRetreat': {
      const uid = ctx.chosenUid;
      if (!uid) break;
      queueChoice(state, {
        player: owner, kind: 'deployOrHandChoice', optional: true,
        sourceCode: srcCode, row: ef.row || null,
        label: '[' + label + '] 可登場該卡（不發動＝加入手牌）',
        candidateUids: [uid] });
      break;
    }
    case 'discardDeployIfCarnage': {
      // P04-011PR second sentence handled via cost ctx in parser composite;
      // here: if last cost discard has Carnage Form, may deploy it.
      const uid = (state._lastCostCtx || {}).discardUids &&
        state._lastCostCtx.discardUids[0];
      if (uid && cardSkillTextHas(cardOf(state, uid), 'Carnage Form') &&
          state.players[owner].retreat.includes(uid)) {
        queueChoice(state, {
          player: owner, kind: 'deployOrHandChoice', optional: true,
          sourceCode: srcCode, deployOnly: true,
          label: '[' + label + '] 可登場剛送退避的 Carnage Form 卡',
          candidateUids: [uid] });
      }
      break;
    }
    case 'powerIfMirageDuration': {
      chosenUnits().forEach(function (u) {
        const isMirage = affinitiesOf(state, u).includes('Sharp');
        const dur = isMirage ? 'opponentTurnEnd' : 'turn';
        u.tempEffects = u.tempEffects || [];
        u.tempEffects.push({ amount: ef.amount || 10,
          expiresAfterPlayer: expiresAfter(dur) });
        log(state, owner, '[' + label + '] ' + unitName(state, u) +
          ' 戰鬥力+' + (ef.amount || 10) + '。', srcCode);
      });
      break;
    }
    case 'powerFrontInstead': {
      const amt = srcUnit.row === 'vanguard'
        ? (ef.frontAmount || ef.amount || 0) : (ef.amount || 0);
      powerTo(srcUnit, amt);
      break;
    }
    case 'powerIfOpponentMcHigher': {
      const mc = unitsOf(state, 1 - owner).find(function (u) { return u.isMC; });
      if (mc && unitPower(state, mc) > unitPower(state, srcUnit))
        powerTo(srcUnit, ef.amount || 10);
      break;
    }
    case 'chooseEnemyCannotEvadeTurn': {
      chosenUnits().forEach(function (u) {
        u.cannotEvadeSelfExpiresAfterPlayer = expiresAfter('turn'); });
      break;
    }
    case 'orbToBoundlessChosen': {
      const uid = ctx.chosenUid;
      const opl = state.players[1 - owner];
      const i = opl.orbs.findIndex(function (o) { return orbUid(o) === uid; });
      if (i >= 0) {
        opl.orbs.splice(i, 1); opl.infinite.push(uid);
        noteReveal(state, 1 - owner, [uid]);
        log(state, owner, '[' + label + '] 對手寶玉「' + cardName(state, uid) + '」送無限區。', srcCode);
        fireOrbDestroyed(state, 1 - owner, { orbByAttack: false });
      }
      break;
    }
    case 'stackTopToRetreatSelf2': {
      if (srcUnit.stack.length > 1) {
        const uid = srcUnit.stack.pop();
        state.players[owner].retreat.push(uid);
        log(state, owner, '[' + label + '] 疊上卡「' + cardName(state, uid) + '」送退避區。', srcCode);
      }
      break;
    }
    default: log(state, owner, '[' + label + '] 效果類型 ' + ef.type + ' 未自動執行，請手動處理。', srcCode);
  }
}

function onceKeyOf(state) { return state.turn + ':' + state.active; }
function triggerEffects(state, unit, trigger, ctx) {
  ctx = ctx || {};
  state._trigDepth = (state._trigDepth || 0) + 1;
  if (state._trigDepth > 60) { state._trigDepth--; return; }
  try { return triggerEffectsInner(state, unit, trigger, ctx); }
  finally { state._trigDepth--; }
}
function triggerEffectsInner(state, unit, trigger, ctx) {
  if (skillsSuppressed(unit) && !(unit.lostSkillNames || []).length) return;
  let defs = effectsFor(state, codeOf(state, topUid(unit))).slice();
  if (unit.tempCopy) defs = defs.concat(effectsFor(state, unit.tempCopy.code));
  (unit.tempSkills || []).forEach(function (ts) { defs.push(ts.def); });
  dynamicDefsFor(state, unit).forEach(function (d) { defs.push(d); });
  if ((unit.lostSkillNames || []).length)
    defs = defs.filter(function (d) {
      return !(unit.lostSkillNames || []).includes(d.name_en); });
  if (state.units[unit.id] === unit) {
    const loseInfo = auraLoseSkillInfo(state, unit);
    if (loseInfo.all) return;
    if (loseInfo.names.length)
      defs = defs.filter(function (d) {
        return !loseInfo.names.includes(d.name_en); });
  }
  if (state._inBeginningPhase && trigger !== 'onTurnStart' &&
      trigger !== 'onOpponentTurnStart' && trigger !== 'onEitherTurnStart' &&
      trigger !== 'onBondPhaseStart' && trigger !== 'onUntap') {
    const banned = [0, 1].some(function (q) {
      return unitsOf(state, q).some(function (src) {
        return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
          return d.trigger === 'aura' && d.effect &&
            d.effect.type === 'beginningAutoBan' &&
            conditionOk(state, src, d.condition, null); }); }); });
    if (banned) return;
  }
  defs.forEach(function (def) {
    if (def.trigger !== trigger) return;
    if (def.name_en && restrictionActive(state, unit.owner, 'skillBan', def.name_en)) return;
    if (trigger === 'handOnMcAttacked') {
      const isIntercept = def.effect && def.effect.type === 'interceptDeployFromHand';
      if (ctx.interceptScan && !isIntercept) return;
      if (!ctx.interceptScan && isIntercept) return;
    }
    if (/^Anti-/.test(def.name_en || '') && unitsOf(state, 1 - unit.owner)
        .some(function (src) {
          return effectsFor(state, codeOf(state, topUid(src))).some(function (ad) {
            return ad.trigger === 'aura' && ad.effect &&
              ad.effect.type === 'loseAntiAffinity' &&
              conditionOk(state, src, ad.condition, null);
          });
        })) return;
    if (!conditionOk(state, unit, def.condition, ctx)) return;
    if (def.oncePerTurn && !loseOncePerTurnFor(state, unit, def.name_en)) {
      if (ctx.sourceUid) {
        state.usedZoneEffects = state.usedZoneEffects || {};
        const zk = ctx.sourceUid + ':' + def.id;
        if (state.usedZoneEffects[zk] === onceKeyOf(state)) return;
        state.usedZoneEffects[zk] = onceKeyOf(state);
      } else {
        unit.usedEffects = unit.usedEffects || {};
        if (unit.usedEffects[def.id] === onceKeyOf(state)) return;
        unit.usedEffects[def.id] = onceKeyOf(state);
      }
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
function triggerAllyDeploy(state, deployedUnit, isClassChange, opts) {
  opts = opts || {};
  const ctx = Object.assign({}, opts,
    { deployedUnit, deployedClassChange: !!isClassChange });
  unitsOf(state, deployedUnit.owner).slice().forEach(function (u) {
    if (u.id === deployedUnit.id) return;
    triggerEffects(state, u, 'onAllyDeploy', ctx);
  });
  unitsOf(state, 1 - deployedUnit.owner).slice().forEach(function (u) {
    triggerEffects(state, u, 'onEnemyDeploy', ctx);
  });
  scanZoneTriggers(state, deployedUnit.owner, 'hand', 'handOnAllyDeploy', ctx);
  if (isClassChange)
    scanZoneTriggers(state, deployedUnit.owner, 'hand',
      'handOnAllyClassChange', ctx);
}
function fireDeploy(state, unit, opts) {
  opts = opts || {};
  triggerEffects(state, unit, 'onDeploy',
    Object.assign({}, opts, { deployedUnit: unit,
      deployedClassChange: !!opts.deployedClassChange }));
  triggerAllyDeploy(state, unit, !!opts.deployedClassChange, opts);
}
/* ---- phase6-auto event helpers ---- */
function effectStackTop(state) {
  const st = state._effectStack || [];
  return st.length ? st[st.length - 1] : null;
}
function noteDraw(state, p, drawn) {
  const _drawnUids = drawn;
  const top = effectStackTop(state);
  const ctx = { drawnCount: drawn.length, drawnUids: drawn,
    drawBySkill: !!(top && top.owner === p),
    drawBySupportSkill: !!(top && top.owner === p &&
      top.trigger === 'onSupportSuccess'),
    skillName: top && top.owner === p ? top.name : null };
  unitsOf(state, p).slice().forEach(function (u) {
    triggerEffects(state, u, 'onDraw', ctx); });
  unitsOf(state, 1 - p).slice().forEach(function (u) {
    triggerEffects(state, u, 'onOpponentDraw', ctx); });
}
function noteHandToRetreat(state, p, uids, srcOverride) {
  const _top0 = srcOverride || effectStackTop(state) || state._costSource;
  if (_top0 && _top0.name)
    state._lastSkillRetreatNames = uids.flatMap(function (uid) {
      return cardUnitNames(state, cardOf(state, uid)); });
  const top = effectStackTop(state);
  const cost = state._costSource || null;
  const src = srcOverride || top || cost;
  const ctx = {
    handCard: uids && uids.length ? cardOf(state, uids[0]) : null,
    handToRetreatBySkill: !!src,
    handToRetreatByEnemySkill: !!(src && src.owner !== p),
    handToRetreatBySupportSkill: !!((src && src.trigger === 'onSupportSuccess')),
    skillName: src ? src.name : null };
  unitsOf(state, p).slice().forEach(function (u) {
    triggerEffects(state, u, 'onHandToRetreat', ctx); });
  unitsOf(state, 1 - p).slice().forEach(function (u) {
    triggerEffects(state, u, 'onOpponentHandToRetreat', ctx); });
  (uids || []).forEach(function (uid) {
    if (state.players[p].retreat.includes(uid))
      scanZoneTriggers(state, p, 'retreat', 'retreatFromHand', 
        Object.assign({}, ctx, { onlyUid: uid, sourceUid: uid }));
  });
}
function noteBoundlessSent(state, p, uids, srcOverride) {
  const top = srcOverride || effectStackTop(state) || state._costSource;
  const ctx = { boundlessBySkill: !!top,
    skillName: top ? top.name : null };
  (uids || []).forEach(function (uid) {
    if (state.players[p].infinite.includes(uid))
      scanZoneTriggers(state, p, 'infinite', 'boundlessSent',
        Object.assign({}, ctx, { onlyUid: uid, sourceUid: uid }));
  });
  unitsOf(state, p).slice().forEach(function (u) {
    triggerEffects(state, u, 'onBoundlessSent', ctx); });
}
function noteRecoverToHand(state, p, uid, fromZone) {
  const top = effectStackTop(state);
  const ctx = { recoverCard: cardOf(state, uid), recoverFromZone: fromZone,
    skillName: top ? top.name : null };
  unitsOf(state, p).slice().forEach(function (u) {
    triggerEffects(state, u, 'onRecoverToHand', ctx); });
}
function noteBondPlaced(state, p, uid, faceUp, bySkillOverride) {
  const top = effectStackTop(state);
  const ctx = { bondCard: cardOf(state, uid), bondFaceUp: !!faceUp,
    bondBySkill: bySkillOverride != null ? !!bySkillOverride : !!top,
    bondBySupportSkill: !!(top && top.trigger === 'onSupportSuccess'),
    skillName: top ? top.name : null };
  unitsOf(state, p).slice().forEach(function (u) {
    triggerEffects(state, u, 'onBondPlaced', ctx); });
  if (faceUp) scanZoneTriggers(state, p, 'bond', 'bondPlacedSelf',
    Object.assign({}, ctx, { onlyUid: uid }));
  scanZoneTriggers(state, 1 - p, 'hand', 'handOnOpponentBondPlaced', ctx);
}
function noteStacked(state, target, onTop, viaSkill, uid) {
  if (!target || !state.units[target.id]) return;
  target.leveledTurnKey = onceKeyOf(state);
  if (onTop) target.classChangedTurnKey = target.classChangedTurnKey || onceKeyOf(state);
  const top = effectStackTop(state);
  const ctx = { stackedUnit: target, stackedCard: uid ? cardOf(state, uid) : null,
    skillName: top ? top.name : null, deployedViaSkill: !!viaSkill };
  triggerEffects(state, target, onTop ? 'onLevelUp' : 'onGrowth', ctx);
  unitsOf(state, target.owner).slice().forEach(function (u) {
    if (u.id !== target.id)
      triggerEffects(state, u, onTop ? 'onAllyLevelUp' : 'onAllyGrowth', ctx);
  });
  scanZoneTriggers(state, target.owner, 'hand',
    onTop ? 'handOnAllyLevelUp' : 'handOnAllyGrowth', ctx);
}
function noteTapped(state, unit) {
  const top = effectStackTop(state);
  const cost = state._costSource || null;
  const src = top || cost;
  if (!src) return;
  if (cost && cost.name) {
    state._costTapped = state._costTapped || {};
    const k = cost.name + ':' + onceKeyOf(state);
    state._costTapped[k] = state._costTapped[k] || [];
    if (!state._costTapped[k].includes(unit.id))
      state._costTapped[k].push(unit.id);
  }
  const ctx = { tappedUnit: unit, tappedBySkill: true,
    tappedByOtherAllySkill: !!(src.srcUnitId && src.srcUnitId !== unit.id &&
      src.owner === unit.owner),
    skillName: src.name || null };
  triggerEffects(state, unit, 'onTapped', ctx);
  unitsOf(state, unit.owner).slice().forEach(function (u) {
    if (u.id !== unit.id) triggerEffects(state, u, 'onAllyTapped', ctx); });
}
function noteUntapped(state, unit) {
  const top = effectStackTop(state);
  const ctx = { untappedUnit: unit, untappedBySkill: !!top,
    untappedBySupportSkill: !!(top && top.trigger === 'onSupportSuccess'),
    skillName: top ? top.name : null };
  triggerEffects(state, unit, 'onUntap', ctx);
  unitsOf(state, unit.owner).slice().forEach(function (u) {
    if (u.id !== unit.id) triggerEffects(state, u, 'onAllyUntap', ctx); });
}
function fireOrbDestroyed(state, owner, ctx) {
  ctx = ctx || {};
  noteOrbDestroyed(state, owner);
  unitsOf(state, owner).slice().forEach(function (u) {
    triggerEffects(state, u, 'onOrbDestroyed', ctx); });
  unitsOf(state, 1 - owner).slice().forEach(function (u) {
    triggerEffects(state, u, 'onOpponentOrbDestroyed', ctx); });
}
function noteReveal(state, owner, uids) {
  const top = effectStackTop(state);
  const ctx = { revealedUids: uids,
    revealedCard: uids && uids.length ? cardOf(state, uids[0]) : null,
    revealedCards: (uids || []).map(function (u) { return cardOf(state, u); }),
    skillName: top ? top.name : null,
    revealBySupportSkill: !!(top && top.trigger === 'onSupportSuccess') };
  unitsOf(state, owner).slice().forEach(function (u) {
    triggerEffects(state, u, 'onReveal', ctx); });
  unitsOf(state, 1 - owner).slice().forEach(function (u) {
    triggerEffects(state, u, 'onOpponentReveal', ctx); });
}
/* 區域觸發（phase5）：手牌/退避區/絆區卡的 SPEC/BOND AUTO 觸發。
   以 pseudo-unit 走 triggerEffects（費用/可選/選目標流程共用）。 */
function scanZoneTriggers(state, player, zone, trigger, ctx) {
  const pl = state.players[player];
  const uids = zone === 'hand' ? pl.hand.slice()
    : zone === 'retreat' ? pl.retreat.slice()
    : zone === 'infinite' ? pl.infinite.slice()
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
    if (spec.deployCostMin != null) {
      const dc = unitDeployCost(state, u);
      if (dc == null || dc < spec.deployCostMin) return false;
    }
    if (spec.filter && !unitMatchesFilter(state, unit, u, spec.filter)) return false;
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
      return b.faceUp && !bondCannotFlipDown(state, b.uid) && cardMatchesFilter(state, unit, b.uid, cost.flipBondFilter);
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
  if (cost.sendRetreatToBoundless) {
    const pool = pl.retreat.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid,
        cost.sendRetreatToBoundless.filter); });
    if (pool.length < cost.sendRetreatToBoundless.count) return false;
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
  if (cost.sendOrbToRetreat && pl.orbs.length < cost.sendOrbToRetreat) return false;
  if (cost.sendBondToBoundless && pl.bonds.length < cost.sendBondToBoundless) return false;
  if (cost.sendHandToBoundless) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.sendHandToBoundlessFilter); });
    if (pool.length < cost.sendHandToBoundless) return false;
  }
  if (cost.discardAnyNumber) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.discardAnyNumber.filter); });
    if (!pool.length && cost.discardAnyNumber.min) return false;
  }
  return true;
}
/* Validate + pay cost. action may specify discardUids/flipBondIndexes/costUnitIds/
   sendBondIndexes; unspecified parts use default strategies. Returns error string or null.
   Nothing is paid when validation fails (21.5.2.1). Destroy/retreat-self costs are
   paid by caller AFTER effect target validation but BEFORE effect application;
   this helper only marks them via return object when opts.deferSelf. */
function validateAndPayCost(state, unit, cost, action, def) {
  if (def && def.name_en && cost) {
    const costMod = skillCostModifyFor(state, unit, def.name_en);
    if (costMod) {
      if (costMod.free) cost = {};
      else if (costMod.altDestroyOtherAlly) {
        cost = Object.assign({}, cost, { flipBond: 0,
          destroyAlly: { count: 1, other: true } });
        delete cost.flipBond;
      } else if (costMod.altTapSelf) {
        cost = Object.assign({}, cost, { tap: true });
        delete cost.flipBond;
      }
      else if (cost.flipBond) {
        let reduce = costMod.flipBondReduce || 0;
        if (costMod.perStackUnder)
          reduce += Math.max(0, unit.stack.length - 1) * costMod.perStackUnder;
        if (reduce) cost = Object.assign({}, cost, {
          flipBond: Math.max(costMod.minFlip != null ? costMod.minFlip : 0,
            cost.flipBond - reduce) });
      }
    }
  }
  if (def && def.name_en &&
      restrictionActive(state, unit.owner, 'skillCostFree', def.name_en)) {
    state._lastCostCtx = {};
    log(state, unit.owner, '「' + def.name_en + '」費用免除（效果）。');
    return null;
  }
  const prev = state._costSource || null;
  state._costSource = { owner: unit.owner,
    name: def ? (def.name_en || null) : null, srcUnitId: unit.id };
  try { return validateAndPayCostInner(state, unit, cost, action); }
  finally { state._costSource = prev; }
}
function validateAndPayCostInner(state, unit, cost, action) {
  cost = cost || {}; action = action || {};
  state._lastCostCtx = {};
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
  let flipBondNeed = cost.flipBond || 0;
  if (cost.flipBondPerTargetDeployCost) {
    const tu = state.units[action.targetUnitId] ||
      (action.targetUnitIds && state.units[action.targetUnitIds[0]]);
    if (!tu) return '須先指定目標單位以計算翻絆費用';
    flipBondNeed = unitDeployCost(state, tu) || 0;
  }
  if (flipBondNeed) {
    const poolIdx = pl.bonds.map(function (b, i) { return i; }).filter(function (i) {
      return pl.bonds[i].faceUp && !bondCannotFlipDown(state, pl.bonds[i].uid) && cardMatchesFilter(state, unit, pl.bonds[i].uid, cost.flipBondFilter);
    });
    if (poolIdx.length < flipBondNeed) return '表側絆不足以支付翻絆費用';
    if (Array.isArray(action.flipBondIndexes)) flipIndexes = action.flipBondIndexes.slice();
    else if (Array.isArray(action.flipBondUids)) {
      flipIndexes = action.flipBondUids.map(function (uid) {
        return pl.bonds.findIndex(function (b) { return b.uid === uid; });
      });
    } else flipIndexes = chooseDefaultFlipBonds(state, p, flipBondNeed, poolIdx);
    if (flipIndexes.length !== flipBondNeed || new Set(flipIndexes).size !== flipIndexes.length ||
        flipIndexes.some(function (i) { return poolIdx.indexOf(i) < 0; }))
      return '翻絆費用指定不正確（須指定符合條件的表側絆 ' + flipBondNeed + ' 張）';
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
      if (cost.destroyAlly && (u.tempImmuneDestroyCost ||
          auraAppliesTo(state, u, 'immuneDestroySkillCost', null))) return false;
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
  // phase6-act cost pre-validation (before any payment)
  if (cost.sendOrbToRetreat && pl.orbs.length < cost.sendOrbToRetreat)
    return '寶玉不足以支付費用';
  if (cost.sendBondToBoundless && pl.bonds.length < cost.sendBondToBoundless)
    return '絆不足以支付費用';
  if (cost.discardAnyNumber && Array.isArray(action.discardUids)) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.discardAnyNumber.filter); });
    if (action.discardUids.some(function (u) { return pool.indexOf(u) < 0; }) ||
        new Set(action.discardUids).size !== action.discardUids.length)
      return '任意棄牌費用指定不正確';
  }
  if (cost.sendHandToBoundless) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.sendHandToBoundlessFilter); });
    if (pool.length < cost.sendHandToBoundless) return '手牌不足以支付費用';
    if (Array.isArray(action.discardUids) &&
        action.discardUids.length === cost.sendHandToBoundless &&
        action.discardUids.some(function (u) { return pool.indexOf(u) < 0; }))
      return '送手牌至無限區費用指定不正確';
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
    growthUids.forEach(function (uid) { noteStacked(state, unit, false, true, uid); });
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
  if (cost.tap && !unit.tapped) { unit.tapped = true; noteTapped(state, unit); }
  if (discardUids.length) {
    discardUids.forEach(function (u) { pl.hand.splice(pl.hand.indexOf(u), 1); pl.retreat.push(u); });
    log(state, p, '支付費用：棄' + discardUids.map(function (u) { return cardName(state, u); }).join('、') + '。');
    noteHandToRetreat(state, p, discardUids);
  }
  if (flipIndexes.length) {
    flipIndexes.forEach(function (i) { pl.bonds[i].faceUp = false; });
    log(state, p, '支付費用：翻' + flipIndexes.length + '張絆為裏側。');
  }
  if (costUnitIds.length) {
    costUnitIds.forEach(function (id) {
      if (!state.units[id].tapped) { state.units[id].tapped = true;
        noteTapped(state, state.units[id]); } });
    log(state, p, '支付費用：橫置' + costUnitIds.map(function (id) {
      return unitName(state, state.units[id]); }).join('、') + '。');
  }
  if (mcToTap) { const wasMc = mcToTap.tapped; mcToTap.tapped = true;
    log(state, p, '支付費用：橫置主人公。'); if (!wasMc) noteTapped(state, mcToTap); }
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
    fireOrbDestroyed(state, p, {});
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
    tapNamedIds.forEach(function (id) {
      if (!state.units[id].tapped) { state.units[id].tapped = true;
        noteTapped(state, state.units[id]); } });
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
  // ---- phase6-act costs ----
  if (cost.tapAllOtherAllies) {
    const tapped = unitsOf(state, p).filter(function (u) {
      return u.id !== unit.id && !u.tapped; });
    tapped.forEach(function (u) { u.tapped = true; noteTapped(state, u); });
    state._lastCostCtx.costCount = tapped.length;
    log(state, p, '支付費用：橫置其他味方' + tapped.length + '名。');
  }
  if (costUnitIds.length) {
    state._lastCostCtx.costCount = costUnitIds.length;
    state._lastCostCtx.costUnitIds = costUnitIds.slice();
  }
  if (discardUids.length) {
    state._lastCostCtx.costDiscardCount = discardUids.length;
    state._lastCostCtx.costCount = discardUids.length;
    state._lastCostCtx.discardUids = discardUids.slice();
    state._lastCostCtx.costDiscardNames = [];
    discardUids.forEach(function (uid) {
      cardUnitNames(state, cardOf(state, uid)).forEach(function (n) {
        if (!state._lastCostCtx.costDiscardNames.includes(n))
          state._lastCostCtx.costDiscardNames.push(n); });
    });
  }
  if (cost.discardAllHand) {
    const n = pl.hand.length;
    const allUids = pl.hand.splice(0);
    allUids.forEach(function (uid) { pl.retreat.push(uid); });
    if (allUids.length) noteHandToRetreat(state, p, allUids);
    state._lastCostCtx.costDiscardCount = n;
    state._lastCostCtx.costCount = n;
    log(state, p, '支付費用：手牌' + n + '張全送退避區。');
  }
  if (cost.discardAnyNumber) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.discardAnyNumber.filter); });
    const chosen = Array.isArray(action.discardUids) ? action.discardUids.slice() : [];
    if (chosen.some(function (u) { return pool.indexOf(u) < 0; }) ||
        new Set(chosen).size !== chosen.length)
      return '任意棄牌費用指定不正確';
    chosen.forEach(function (uid) {
      pl.hand.splice(pl.hand.indexOf(uid), 1); pl.retreat.push(uid); });
    if (chosen.length) noteHandToRetreat(state, p, chosen);
    state._lastCostCtx.costDiscardCount = chosen.length;
    state._lastCostCtx.costCount = chosen.length;
    log(state, p, '支付費用：棄手牌' + chosen.length + '張。');
  }
  if (cost.sendOrbToRetreat) {
    if (pl.orbs.length < cost.sendOrbToRetreat) return '寶玉不足以支付費用';
    for (let i = 0; i < cost.sendOrbToRetreat; i++)
      pl.retreat.push(orbUid(pl.orbs.pop()));
    log(state, p, '支付費用：送' + cost.sendOrbToRetreat + '個寶玉至退避區（剩' + pl.orbs.length + '）。');
  }
  if (cost.sendBondToBoundless) {
    if (pl.bonds.length < cost.sendBondToBoundless) return '絆不足以支付費用';
    for (let i = 0; i < cost.sendBondToBoundless; i++)
      pl.infinite.push(pl.bonds.pop().uid);
    log(state, p, '支付費用：送' + cost.sendBondToBoundless + '張絆至無限區。');
  }
  if (cost.sendHandToBoundless) {
    const pool = pl.hand.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid, cost.sendHandToBoundlessFilter); });
    if (pool.length < cost.sendHandToBoundless) return '手牌不足以支付費用';
    const chosen = Array.isArray(action.discardUids) &&
        action.discardUids.length === cost.sendHandToBoundless
      ? action.discardUids.slice() : pool.slice(0, cost.sendHandToBoundless);
    if (chosen.some(function (u) { return pool.indexOf(u) < 0; }))
      return '送手牌至無限區費用指定不正確';
    chosen.forEach(function (uid) {
      pl.hand.splice(pl.hand.indexOf(uid), 1); pl.infinite.push(uid); });
    log(state, p, '支付費用：送手牌' + chosen.length + '張至無限區。');
  }
  if (cost.sendRetreatToBoundless) {
    const pool = pl.retreat.filter(function (uid) {
      return cardMatchesFilter(state, unit, uid,
        cost.sendRetreatToBoundless.filter); });
    if (pool.length < cost.sendRetreatToBoundless.count)
      return '退避區卡不足以支付費用';
    pool.slice(0, cost.sendRetreatToBoundless.count).forEach(function (uid) {
      pl.retreat.splice(pl.retreat.indexOf(uid), 1);
      pl.infinite.push(uid);
    });
    log(state, p, '支付費用：退避區' + cost.sendRetreatToBoundless.count +
      '張卡送無限區。');
  }
  if (cost.boundlessSelf && state.units[unit.id]) {
    unit.stack.forEach(function (uid) { pl.infinite.push(uid); });
    delete state.units[unit.id];
    log(state, p, '支付費用：將自身送至無限區。');
    checkMcDefeat(state);
  }
  // 破壞/退避自身費用（phase5 集中處理，含選目標待選路徑；目標已先指定）
  if (cost.destroySelf && state.units[unit.id]) destroyUnit(state, unit, null, false);
  if (cost.retreatSelf && state.units[unit.id]) {
    destroyUnit(state, unit, null, true); checkMcDefeat(state);
  }
  return null;
}

function cannotBeMovedAura(state, unit, moverOwner) {
  if (unit.cannotBeMovedExpiresAfterPlayer != null) return true;
  return [0, 1].some(function (q) {
    return unitsOf(state, q).some(function (src) {
      if (skillsSuppressed(src)) return false;
      return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
        if (d.trigger !== 'aura' || !d.effect || d.effect.type !== 'cannotBeMoved') return false;
        if (!auraTargetMatches(state, src, unit, d)) return false;
        if (d.effect.byEnemyOnly && moverOwner === unit.owner) return false;
        if (d.effect.byAllyOnly && moverOwner !== unit.owner) return false;
        return conditionOk(state, src, d.condition, null);
      });
    });
  });
}
function skillCostModifyFor(state, unit, skillName) {
  let mod = null;
  unitsOf(state, unit.owner).forEach(function (src) {
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect ||
          d.effect.type !== 'skillCostModify') return;
      if (d.effect.skillName && d.effect.skillName !== skillName) return;
      if (d.effect.skillNames && !d.effect.skillNames.includes(skillName)) return;
      if (!auraTargetMatches(state, src, unit, d)) return;
      if (!conditionOk(state, src, d.condition, null)) return;
      mod = d.effect;
    });
  });
  return mod;
}
function loseOncePerTurnFor(state, unit, skillName) {
  return unitsOf(state, unit.owner).some(function (src) {
    return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
      return d.trigger === 'aura' && d.effect &&
        d.effect.type === 'loseOncePerTurn' &&
        d.effect.skillName === skillName &&
        auraTargetMatches(state, src, unit, d) &&
        conditionOk(state, src, d.condition, null);
    });
  });
}
/* Critical/evade alternative costs (phase6-D). Sources:
   - aura on a unit (self/ally crits or evades)
   - spec on a hand card (send this card instead)
   - bond aura on a face-up bond card (flip this bond instead)
   effect: {type:'critEvadeAltCost', for:'critical'|'evade'|'both',
            alt:{kind:'flipBond',amount,filter?} |
                {kind:'discardFilter',filter,count?} |
                {kind:'discardSelf'} | {kind:'flipSelfBond'} |
                {kind:'sendBond',amount,filter?} |
                {kind:'sendHandAll'} | {kind:'destroyOtherAlly'} |
                {kind:'discardCostEqual',amount}}}
   Returns list of {alt, sourceUid?}. */
function critEvadeAltCosts(state, p, unit, kind) {
  const out = [];
  const matchFor = function (ef) {
    if (ef.filter && !unitMatchesFilter(state, unit, unit, ef.filter)) return false;
    if (ef.unitName && !unitNamesOf(state, unit).includes(ef.unitName)) return false;
    if (ef.allyCritical && kind !== 'critical') return false;
    return !ef.for || ef.for === 'both' || ef.for === kind;
  };
  unitsOf(state, p).forEach(function (src) {
    if (skillsSuppressed(src)) return;
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect ||
          d.effect.type !== 'critEvadeAltCost' || !matchFor(d.effect)) return;
      if (d.effect.unitName &&
          !unitNamesOf(state, unit).includes(d.effect.unitName)) return;
      if (!d.effect.unitName && !auraTargetMatches(state, src, unit, d)) return;
      if (!conditionOk(state, src, d.condition, null)) return;
      out.push({ alt: d.effect.alt, sourceCode: codeOf(state, topUid(src)),
        sourceKind: 'unit', sourceUnitId: src.id });
    });
  });
  state.players[p].hand.forEach(function (uid) {
    effectsFor(state, codeOf(state, uid)).forEach(function (d) {
      if (d.trigger !== 'spec' || !d.effect ||
          d.effect.type !== 'critEvadeAltCost' || !matchFor(d.effect)) return;
      if (d.effect.unitName &&
          !unitNamesOf(state, unit).includes(d.effect.unitName)) return;
      out.push({ alt: d.effect.alt, sourceUid: uid,
        sourceCode: codeOf(state, uid), sourceKind: 'hand' });
    });
  });
  state.players[p].bonds.forEach(function (b) {
    if (!b.faceUp) return;
    effectsFor(state, codeOf(state, b.uid)).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect ||
          d.effect.type !== 'critEvadeAltCost' || !matchFor(d.effect)) return;
      if (d.effect.alt && d.effect.alt.kind !== 'flipSelfBond') return;
      out.push({ alt: d.effect.alt, sourceUid: b.uid,
        sourceCode: codeOf(state, b.uid), sourceKind: 'bond' });
    });
  });
  return out;
}
function critEvadeAltPayable(state, p, unit, entry) {
  const alt = entry.alt || {}, pl = state.players[p];
  const amt = alt.amount || 1;
  switch (alt.kind) {
    case 'discardFilter':
      return pl.hand.some(function (uid) {
        return cardFieldsMatch(state, unit, cardOf(state, uid), alt.filter); });
    case 'discardFilterAmount':
      return pl.hand.filter(function (uid) {
        return cardFieldsMatch(state, unit, cardOf(state, uid), alt.filter);
      }).length >= amt;
    case 'discardCostEqual':
      return pl.hand.some(function (uid) {
        return deployCostOf(state, p, cardOf(state, uid)) === alt.amount; });
    case 'discardSelf': case 'discardSelfCard':
      return !!entry.sourceUid && pl.hand.includes(entry.sourceUid);
    case 'flipBond':
      return pl.bonds.filter(function (b) {
        return b.faceUp && !bondCannotFlipDown(state, b.uid) &&
          (!alt.filter || cardFieldsMatch(state, unit, cardOf(state, b.uid), alt.filter));
      }).length >= amt;
    case 'flipBondFilter':
      return pl.bonds.filter(function (b) {
        return b.faceUp && cardFieldsMatch(state, unit, cardOf(state, b.uid), alt.filter);
      }).length >= amt;
    case 'flipSelfBond':
      return pl.bonds.some(function (b) {
        return b.uid === entry.sourceUid && b.faceUp; });
    case 'sendBond':
      return pl.bonds.filter(function (b) {
        return !alt.filter ||
          cardFieldsMatch(state, unit, cardOf(state, b.uid), alt.filter);
      }).length >= amt;
    case 'sendBondAmount': return pl.bonds.length >= amt;
    case 'sendHandAll': return pl.hand.length > 0;
    case 'destroyOtherAlly':
      return unitsOf(state, p).some(function (u) {
        return u.id !== unit.id && !u.isMC; });
    default: return false;
  }
}
/* 列舉必殺/迴避替代費用（UI/AI 共用，索引與引擎支付一致）。
   viewer 指定時：viewer !== p 只回公開來源（場上單位/表側絆），
   手牌 SPEC 來源屬隱藏資訊不列、不露卡名。 */
function listCritEvadeAltCosts(state, p, unit, kind, viewer) {
  if (typeof unit === 'string') unit = state.units[unit];
  if (!unit) return [];
  return critEvadeAltCosts(state, p, unit, kind)
    .map(function (entry, index) {
      return Object.assign({}, entry, { index,
        payable: critEvadeAltPayable(state, p, unit, entry) });
    })
    .filter(function (entry) {
      return viewer == null || viewer === p || entry.sourceKind !== 'hand';
    });
}
function payCritEvadeAlt(state, p, unit, kind, action) {
  // action.altCostIndex 指定付哪一種（listCritEvadeAltCosts 的 index）；
  // 未指定時沿用舊行為：altCost 觸發、依列舉順序付第一種可付者。
  // action.uid 可指定棄牌型替代費用的棄哪張；未指定則依手牌順序自動挑
  // 第一張符合者（確定性，P2P 雙方一致）。
  const alts = critEvadeAltCosts(state, p, unit, kind);
  const pl = state.players[p];
  const specified = action.altCostIndex != null;
  if (specified && !alts[action.altCostIndex]) return false;
  if (!specified && !action.altCost && !action.uid) return false;
  const entries = specified ? [alts[action.altCostIndex]] : alts;
  for (const entry of entries) {
    const alt = entry.alt || {};
    const amt = alt.amount || 1;
    if (!critEvadeAltPayable(state, p, unit, entry)) continue;
    const discardUid = function (uid) {
      pl.hand.splice(pl.hand.indexOf(uid), 1);
      pl.retreat.push(uid);
      noteHandToRetreat(state, p, [uid]);
      log(state, p, '替代費用：棄' + cardName(state, uid) + '。',
        entry.sourceCode || null);
      return true;
    };
    if (alt.kind === 'discardFilter' || alt.kind === 'discardCostEqual') {
      const match = function (uid) {
        return alt.kind === 'discardFilter'
          ? cardFieldsMatch(state, unit, cardOf(state, uid), alt.filter)
          : deployCostOf(state, p, cardOf(state, uid)) === alt.amount;
      };
      if (action.uid) {
        if (pl.hand.includes(action.uid) && match(action.uid))
          return discardUid(action.uid);
        if (specified) return false;
        continue;
      }
      if (action.altCost || specified) return discardUid(pl.hand.find(match));
      continue;
    }
    if (alt.kind === 'discardSelf' || alt.kind === 'discardSelfCard') {
      if (action.uid && action.uid !== entry.sourceUid) {
        if (specified) return false;
        continue;
      }
      if (action.altCost || specified || action.uid === entry.sourceUid)
        return discardUid(entry.sourceUid);
      continue;
    }
    if (!action.altCost && !specified) continue;
    if (alt.kind === 'flipBond') {
      const pool = pl.bonds.map(function (b, i) { return i; }).filter(function (i) {
        return pl.bonds[i].faceUp && !bondCannotFlipDown(state, pl.bonds[i].uid) &&
          (!alt.filter || cardFieldsMatch(state, unit, cardOf(state, pl.bonds[i].uid), alt.filter));
      });
      pool.slice(0, amt).forEach(function (i) { pl.bonds[i].faceUp = false; });
      log(state, p, '替代費用：翻' + amt + '張絆為裏側。', entry.sourceCode || null);
      return true;
    }
    if (alt.kind === 'flipSelfBond') {
      const b = pl.bonds.find(function (x) {
        return x.uid === entry.sourceUid && x.faceUp; });
      b.faceUp = false;
      log(state, p, '替代費用：翻絆卡「' + cardName(state, b.uid) + '」為裏側。',
        entry.sourceCode || null);
      return true;
    }
    if (alt.kind === 'sendBond' || alt.kind === 'sendBondAmount') {
      const pool = pl.bonds.map(function (b, i) { return i; }).filter(function (i) {
        return alt.kind === 'sendBondAmount' || !alt.filter ||
          cardFieldsMatch(state, unit, cardOf(state, pl.bonds[i].uid), alt.filter);
      });
      pool.slice(0, amt).sort(function (a, b) { return b - a; })
        .forEach(function (i) { pl.retreat.push(pl.bonds.splice(i, 1)[0].uid); });
      log(state, p, '替代費用：送' + amt + '張絆至退避區。', entry.sourceCode || null);
      return true;
    }
    if (alt.kind === 'sendHandAll') {
      const all = pl.hand.splice(0);
      all.forEach(function (uid) { pl.retreat.push(uid); });
      noteHandToRetreat(state, p, all);
      log(state, p, '替代費用：手牌全部送退避區。', entry.sourceCode || null);
      return true;
    }
    if (alt.kind === 'discardFilterAmount') {
      const pool = pl.hand.filter(function (uid) {
        return cardFieldsMatch(state, unit, cardOf(state, uid), alt.filter); });
      const chosen = pool.slice(0, amt);
      chosen.forEach(function (uid) {
        pl.hand.splice(pl.hand.indexOf(uid), 1); pl.retreat.push(uid); });
      noteHandToRetreat(state, p, chosen);
      log(state, p, '替代費用：棄' + amt + '張符合條件的手牌。',
        entry.sourceCode || null);
      return true;
    }
    if (alt.kind === 'flipBondFilter') {
      const pool = pl.bonds.filter(function (b) {
        return b.faceUp && cardFieldsMatch(state, unit,
          cardOf(state, b.uid), alt.filter); });
      pool.slice(0, amt).forEach(function (b) { b.faceUp = false; });
      log(state, p, '替代費用：翻' + amt + '張絆為裏側。', entry.sourceCode || null);
      return true;
    }
    if (alt.kind === 'destroyOtherAlly') {
      const cand = unitsOf(state, p).find(function (u) {
        return u.id !== unit.id && !u.isMC; });
      log(state, p, '替代費用：破壞' + unitName(state, cand) + '。',
        entry.sourceCode || null);
      destroyUnit(state, cand, null, false);
      return true;
    }
  }
  return false;
}
const DRAGON_BLOOD_SKILLS = ['Unbreakable Blade and Heart',
  'Lightning-Taming Sword', 'Sky-Riding Fighting Spirit',
  'Brighthand Bound to Fujin', 'Peace-Desiring Will',
  'Unwavering Thoughts and Will', 'Conquest-Harboring Soul',
  'Lightpiercing Demon Eye', 'Darkness-Illuminating Smile'];
/* 光環動態取得的技能（含來源）：acquireSkillAura（來源＝光環單位）、
   acquireDragonBlood（來源＝持有龍血技能的味方）、戰鬥中取得對手
   支援技能（來源＝對手支援卡，戰鬥中公開）。 */
function dynamicDefEntriesFor(state, unit) {
  const out = [];
  unitsOf(state, unit.owner).forEach(function (src) {
    if (skillsSuppressed(src)) return;
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect) return;
      if (d.effect.type === 'acquireSkillAura' && d.effect.skillDef &&
          auraTargetMatches(state, src, unit, d) &&
          conditionOk(state, src, d.condition, null))
        out.push({ def: d.effect.skillDef,
          sourceCode: codeOf(state, topUid(src)), sourceUnitId: src.id,
          dynamic: true });
      if (d.effect.type === 'acquireDragonBlood' && src.id === unit.id &&
          conditionOk(state, src, d.condition, null)) {
        const seen = {};
        unitsOf(state, unit.owner).forEach(function (ally) {
          if (ally.id === unit.id) return;
          effectsFor(state, codeOf(state, topUid(ally))).forEach(function (ad) {
            if (!DRAGON_BLOOD_SKILLS.includes(ad.name_en)) return;
            if (seen[ad.name_en]) return;
            seen[ad.name_en] = true;
            out.push({ def: ad, sourceCode: codeOf(state, topUid(ally)),
              sourceUnitId: ally.id, dynamic: true });
          });
        });
      }
    });
  });
  // acquire opponent support skill (B07-044SR): support card gains it;
  // modelled on supported unit during combat (same-name max 1 by name dedupe)
  if (state.pendingCombat &&
      auraAppliesTo(state, unit, 'acquireSupportSkill', null)) {
    const c = state.pendingCombat;
    const side = c.attackerId === unit.id ? 'atk'
      : c.defenderId === unit.id ? 'def' : null;
    if (side) {
      const oppUid = c[(side === 'atk' ? 'def' : 'atk') + 'SupportUid'];
      if (oppUid) {
        const seen = {};
        effectsFor(state, codeOf(state, oppUid)).forEach(function (d) {
          if (d.trigger !== 'onSupportSuccess') return;
          if (seen[d.name_en]) return; seen[d.name_en] = true;
          out.push({ def: d, sourceCode: codeOf(state, oppUid),
            dynamic: true });
        });
      }
    }
  }
  return out;
}
function dynamicDefsFor(state, unit) {
  return dynamicDefEntriesFor(state, unit).map(function (e) { return e.def; });
}
/* 單位可發動的 [起] 列舉（UI/AI/引擎共用，effectIndex 與此順序一致）：
   卡面 [起] → tempSkills 取得 → 光環動態取得；已失去的技能不列。 */
function listActivateSkills(state, unit) {
  if (typeof unit === 'string') unit = state.units[unit];
  if (!unit) return [];
  if (skillsSuppressed(unit) && !(unit.lostSkillNames || []).length) return [];
  const loseInfo = auraLoseSkillInfo(state, unit);
  if (loseInfo.all) return [];
  const lost = (unit.lostSkillNames || []).concat(loseInfo.names);
  const entries = [];
  effectsFor(state, codeOf(state, topUid(unit))).forEach(function (d) {
    if (d.trigger === 'activate')
      entries.push({ def: d, sourceCode: codeOf(state, topUid(unit)),
        sourceUnitId: unit.id, acquired: false, dynamic: false });
  });
  (unit.tempSkills || []).forEach(function (ts) {
    if (ts.def && ts.def.trigger === 'activate')
      entries.push({ def: ts.def, sourceCode: codeOf(state, topUid(unit)),
        sourceUnitId: unit.id, acquired: true, dynamic: false });
  });
  dynamicDefEntriesFor(state, unit).forEach(function (e) {
    if (e.def.trigger === 'activate')
      entries.push(Object.assign({ acquired: true }, e));
  });
  return entries.filter(function (e) {
    return !lost.includes(e.def.name_en);
  }).map(function (e, index) { return Object.assign({ index }, e); });
}
function bondSkillEntriesFor(state, p, bondUid) {
  // B15-076SR: Holy War Flag bond cards possess source unit's Bond Skill
  const out = [];
  const bondCard = cardOf(state, bondUid);
  unitsOf(state, p).forEach(function (src) {
    if (skillsSuppressed(src)) return;
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect ||
          d.effect.type !== 'bondSkillPossession') return;
      if (!conditionOk(state, src, d.condition, null)) return;
      if (d.effect.filter &&
          !cardFieldsMatch(state, src, bondCard, d.effect.filter)) return;
      effectsFor(state, codeOf(state, topUid(src))).forEach(function (bd) {
        if (bd.trigger === 'bondActivate')
          out.push({ def: bd, sourceCode: codeOf(state, topUid(src)),
            sourceUnitId: src.id, possessed: true });
      });
    });
  });
  return out;
}
function bondSkillDefsFor(state, p, bondUid) {
  return bondSkillEntriesFor(state, p, bondUid)
    .map(function (e) { return e.def; });
}
/* 絆卡可發動的 [絆][起] 列舉（UI/AI/引擎共用，effectIndex 與此一致）：
   卡面絆技能 → 持有取得的絆技能（bondSkillPossession）。
   裏側絆不可使用絆技能（亦不列舉，避免露裏側卡名）。 */
function listBondSkills(state, p, bondUid) {
  const bond = state.players[p].bonds.find(function (b) {
    return b.uid === bondUid; });
  if (!bond || !bond.faceUp) return [];
  const entries = effectsFor(state, codeOf(state, bondUid))
    .filter(function (d) { return d.trigger === 'bondActivate'; })
    .map(function (d) {
      return { def: d, sourceCode: codeOf(state, bondUid),
        possessed: false };
    })
    .concat(bondSkillEntriesFor(state, p, bondUid));
  return entries.map(function (e, index) {
    return Object.assign({ index }, e);
  });
}
function destroyUnit(state, unit, killerUnit, isRetreatEffect, orbBreakCount, bySkillEffect) {
  const owner = unit.owner, pl = state.players[owner];
  if (bySkillEffect && unit.tempImmuneDestroySkillExpires != null) {
    log(state, owner, unitName(state, unit) + ' 不可被技能破壞（暫時效果）。',
      codeOf(state, topUid(unit)));
    return 'immune';
  }
  if ((bySkillEffect || state._costSource) &&
      (auraAppliesTo(state, unit, 'immuneDestroyEffect', null) ||
       auraAppliesTo(state, unit, 'immuneDestroySkillCost', null))) {
    log(state, owner, unitName(state, unit) + ' 不可被技能破壞（常駐效果）。',
      codeOf(state, topUid(unit)));
    return 'immune';
  }
  if (bySkillEffect && auraAppliesTo(state, unit, 'immuneDestroyByEnemySkill', null) &&
      state._effectStack && state._effectStack.length &&
      state._effectStack[state._effectStack.length - 1].owner !== owner) {
    log(state, owner, unitName(state, unit) + ' 不可被敵方技能破壞（常駐效果）。',
      codeOf(state, topUid(unit)));
    return 'immune';
  }
  if (killerUnit && !bySkillEffect &&
      auraAppliesTo(state, unit, 'immuneDestroyByAttackerAffinity',
        { attackerUnit: killerUnit })) {
    const hit = auraAppliesTo(state, unit, 'immuneDestroyByAttackerAffinity',
      { attackerUnit: killerUnit });
    const affs = hit.def.effect.affinities ||
      (hit.def.effect.affinity ? [hit.def.effect.affinity] : []);
    if (affs.some(function (a) {
      return affinitiesOf(state, killerUnit).includes(a); })) {
      log(state, owner, unitName(state, unit) + ' 不可被該屬性敵方攻擊破壞。',
        codeOf(state, topUid(unit)));
      return 'immune';
    }
  }
  if (killerUnit && !bySkillEffect) {
    const hit = auraAppliesTo(state, unit, 'immuneDestroyByAttackerCostMax', null);
    if (hit && unitDeployCost(state, killerUnit) != null &&
        unitDeployCost(state, killerUnit) <= hit.def.effect.maxCost) {
      log(state, owner, unitName(state, unit) + ' 不可被低費用敵方攻擊破壞。',
        codeOf(state, topUid(unit)));
      return 'immune';
    }
  }
  if (killerUnit && unit.tempImmuneDestroyByCostMax != null &&
      unitDeployCost(state, killerUnit) != null &&
      unitDeployCost(state, killerUnit) <= unit.tempImmuneDestroyByCostMax) {
    log(state, owner, unitName(state, unit) + ' 不可被低費用敵方破壞（暫時效果）。',
      codeOf(state, topUid(unit)));
    return 'immune';
  }
  if (unit.isMC && !isRetreatEffect) {
    // break orb(s); MC stays. 多破寶玉（9.3.1.2.3）：寶玉不足時全破、主人公仍留場
    // （9.3.1.2.3.1）；寶玉0時被擊破才進退避敗北。
    if (pl.orbs.length) {
      const n = Math.min(orbBreakCount || 1, pl.orbs.length);
      const orbToRetreat = killerUnit &&
        auraAppliesTo(state, killerUnit, 'orbDestroyedToRetreat', null) &&
        (!auraAppliesTo(state, killerUnit, 'orbDestroyedToRetreat', null)
          .def.effect.onlyCritical || state._combatCritical);
      for (let i = 0; i < n; i++) {
        const ouid = orbUid(pl.orbs.pop());
        if (orbToRetreat) pl.retreat.push(ouid); else pl.hand.push(ouid);
      }
      noteOrbDestroyed(state, owner);
      log(state, owner, '主人公被擊破！寶玉破裂' + n + '個（剩' + pl.orbs.length + '），寶玉卡加入手牌。', codeOf(state, topUid(unit)));
      if (bySkillEffect || state._costSource)
        fireOrbDestroyed(state, owner, { orbByAttack: false });
    } else {
      // B22-022R: reveal from hand, deploy, transfer MC instead of losing
      const savior = pl.hand.find(function (uid) {
        return effectsFor(state, codeOf(state, uid)).some(function (d) {
          return d.trigger === 'spec' && d.effect &&
            d.effect.type === 'mcDestroyedTransfer'; }); });
      if (savior && !state._mcTransferUsed) {
        queueChoice(state, {
          player: owner, kind: 'mcTransferChoice', optional: true,
          sourceCode: codeOf(state, savior), saviorUid: savior,
          mcId: unit.id,
          label: '主人公被破壞：可公開手牌登場並轉移主人公（不發動＝敗北）',
          candidateUids: [savior] });
        state._pendingMcDefeat = owner;
        return 'pending';
      }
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
  if (!isRetreatEffect && pl.orbs.length && !unit._orbInsteadDeclined &&
      auraAppliesTo(state, unit, 'destroyedOrbInstead', null)) {
    queueChoice(state, {
      player: owner, kind: 'destroyOrbInsteadChoice', optional: true,
      sourceCode: codeOf(state, topUid(unit)), unitId: unit.id,
      killerId: killerUnit ? killerUnit.id : null,
      label: unitName(state, unit) + ' 被破壞：可改為破壞1個寶玉（不發動＝照常破壞）',
      candidateUids: pl.orbs.map(orbUid) });
    return 'pending';
  }
  const destBoundless = !isRetreatEffect &&
    (auraAppliesTo(state, unit, 'destroyedToBoundless', null) ||
     (killerUnit && killerUnit.owner !== owner &&
      effectsFor(state, codeOf(state, topUid(killerUnit))).some(function (d) {
        return d.trigger === 'aura' && d.effect &&
          d.effect.type === 'enemyDestroyedToBoundless' &&
          conditionOk(state, killerUnit, d.condition, null);
      })) ||
     (bySkillEffect && [0, 1].some(function (q) {
       return unitsOf(state, q).some(function (src) {
         return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
           return d.trigger === 'aura' && d.effect &&
             d.effect.type === 'skillDestroyedToBoundless' &&
             q !== owner &&
             conditionOk(state, src, d.condition, null);
         });
       });
     })));
  const destHand = !isRetreatEffect && !destBoundless &&
    (auraAppliesTo(state, unit, 'destroyedToHand', null) ||
     (bySkillEffect && state._costSource &&
      auraAppliesTo(state, unit, 'destroyedToHandByAllySkill', null) &&
      state._costSource.owner === owner));
  if (destBoundless) {
    const _bUids = unit.stack.slice();
    unit.stack.forEach(function (uid) { pl.infinite.push(uid); });
    log(state, owner, unitName(state, unit) + ' 被破壞，改放無限區。', codeOf(state, topUid(unit)));
    noteBoundlessSent(state, owner, _bUids);
  } else if (destHand) {
    unit.stack.forEach(function (uid) { pl.hand.push(uid); });
    log(state, owner, unitName(state, unit) + ' 被破壞，改回手牌。', codeOf(state, topUid(unit)));
  } else if (toBond) {
    unit.stack.forEach(function (uid) { pl.bonds.push({ uid, faceUp: true }); });
    unit.stack.forEach(function (uid) { noteBondPlaced(state, owner, uid, true); });
    log(state, owner, unitName(state, unit) + ' 被擊破，改放絆區。', codeOf(state, topUid(unit)));
  } else {
    unit.stack.forEach(function (uid) { pl.retreat.push(uid); });
    log(state, owner, unitName(state, unit) + ' 被擊破，進入退避區。', codeOf(state, topUid(unit)));
  }
  const saved = Object.assign({}, unit);
  state._lastDestroyedNames = unitNamesOf(state, unit);
  state._lastDestroyedWeaponAffinities =
      (cardOf(state, topUid(unit)).affinities || []).filter(function (a) {
        return ['Sword','Lance','Axe','Bow','Tome','Staff','Dragonstone','Knife','Beast','Fang','Claw','Breath','Stone'].includes(a); });
  delete state.units[unit.id];
  // 退避（retreat）不是破壞：不觸發 [被破壞時] 效果。
  if (!isRetreatEffect) {
    const top = effectStackTop(state);
    const dctx = { targetUnit: saved,
      destroyedByAttack: !!killerUnit && !bySkillEffect,
      destroyedBySkill: !!bySkillEffect,
      skillName: top ? top.name : null,
      killerUnit: killerUnit || null };
    triggerEffects(state, saved, 'onDestroyed', dctx);
    unitsOf(state, owner).slice().forEach(function (u) {
      triggerEffects(state, u, 'onAllyDestroyed', dctx);
    });
    unitsOf(state, 1 - owner).slice().forEach(function (u) {
      triggerEffects(state, u, 'onEnemyDestroyed', dctx);
    });
    if (bySkillEffect && top) {
      unitsOf(state, top.owner).slice().forEach(function (u) {
        triggerEffects(state, u, 'onSkillDestroyEnemy', dctx); });
      unitsOf(state, 1 - top.owner).slice().forEach(function (u) {
        triggerEffects(state, u, 'onEnemyDestroyedBySkill', dctx); });
    }
  }
  checkForcedMarch(state, owner);
  return 'destroyed';
}

/* ---------- turn flow ---------- */
function startTurn(state, p) {
  state.active = p; state.deployedCost = 0; state.bondPlaced = false;
  state._inBeginningPhase = true;
  // 剛結束回合的玩家成為非回合玩家，此時補做強制進軍檢查（9.6）。
  checkForcedMarch(state, 1 - p);
  const noUntap = restrictionActive(state, p, 'cannotUntap');
  const untapBanned = function (u) {
    return noUntap || !!auraAppliesTo(state, u, 'cannotUntapAura', null);
  };
  const wasTapped = unitsOf(state, p).filter(function (u) {
    return u.tapped && u.cannotUntapAtStartOf !== p && !untapBanned(u); });
  unitsOf(state, p).forEach(function (u) {
    if (untapBanned(u) && u.tapped) {
      log(state, p, unitName(state, u) + ' 不可重置（效果）。',
        codeOf(state, topUid(u)));
    } else if (u.cannotUntapAtStartOf === p) {
      u.cannotUntapAtStartOf = null;
      log(state, p, unitName(state, u) + ' 不可重置（效果）。',
        codeOf(state, topUid(u)));
    } else u.tapped = false;
    u.tempPower = 0;
  });
  wasTapped.forEach(function (u) { triggerEffects(state, u, 'onUntap', {}); });
  const isFirstTurnOfGame = state.turn === 1 && p === state.firstPlayer;
  if (!isFirstTurnOfGame) drawCards(state, p, 1);
  else log(state, p, '先攻第一回合：開始階段不抽牌。');
  unitsOf(state, p).slice().forEach(function (u) { triggerEffects(state, u, 'onTurnStart', {}); });
  unitsOf(state, 1 - p).slice().forEach(function (u) { triggerEffects(state, u, 'onOpponentTurnStart', {}); });
  [p, 1 - p].forEach(function (q) {
    unitsOf(state, q).slice().forEach(function (u) {
      triggerEffects(state, u, 'onEitherTurnStart', {}); }); });
  unitsOf(state, p).slice().forEach(function (u) {
    triggerEffects(state, u, 'onBondPhaseStart', {}); });
  scanZoneTriggers(state, p, 'hand', 'handOnTurnStart', {});
  scanZoneTriggers(state, p, 'hand', 'handOnBondPhaseStart', {});
  scanZoneTriggers(state, p, 'retreat', 'retreatOnBondPhaseStart', {});
  scanZoneTriggers(state, p, 'infinite', 'boundlessOnTurnStart', {});
  state._inBeginningPhase = false;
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
  if (state.tempSkillMods)
    state.tempSkillMods = state.tempSkillMods.filter(function (m) {
      return m.expiresAfterPlayer !== endingPlayer; });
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
    if (u.cannotAttackExpiresAfterPlayer === endingPlayer)
      u.cannotAttackExpiresAfterPlayer = null;
    if (u.loseSkillsExpiresAfterPlayer === endingPlayer) {
      u.loseSkillsExpiresAfterPlayer = null; u.lostSkillNames = []; }
    if (u.tempSkills) u.tempSkills = u.tempSkills.filter(function (ts) {
      return ts.expiresAfterPlayer === -2 ||
        ts.expiresAfterPlayer !== endingPlayer; });
    if (u.tempCopy && u.tempCopy.expiresAfterPlayer === endingPlayer)
      u.tempCopy = null;
    if (u.tempImmuneDestroyByCostExpires === endingPlayer) {
      u.tempImmuneDestroyByCostExpires = null;
      u.tempImmuneDestroyByCostMax = null; }
    if (u.tempImmuneCriticalExpires === endingPlayer)
      u.tempImmuneCriticalExpires = null;
    if (u.tempImmuneDestroySkillExpires == null) u.tempImmuneDestroyCost = false;
    if (u.supportSkillBanExpires === endingPlayer) {
      u.supportSkillBanExpires = null; u.supportSkillBanName = null; }
    if (u.tempLevelSkillWaiveExpires === endingPlayer) {
      u.tempLevelSkillWaiveExpires = null; u.tempLevelSkillWaive = 0; }
  });
  if (state.tempRestrictions)
    state.tempRestrictions = state.tempRestrictions.filter(function (r) {
      return r.expiresAfterPlayer !== endingPlayer; });
  if (state.tempDeployCostAll &&
      state.tempDeployCostAll.expiresAfterPlayer === endingPlayer)
    state.tempDeployCostAll = null;
}
function finishEndTurn(state, p) {
  unitsOf(state, p).slice().forEach(function (u) {
    if (u.destroyAtTurnEndPlayer === p && state.units[u.id])
      destroyUnit(state, u, null, false, 1, true); });
  // boundless end-of-opponent-turn triggers (B22-087R)
  scanZoneTriggers(state, 1 - p, 'infinite', 'boundlessOnOpponentTurnEnd', {});
  unitsOf(state, p).forEach(function (u) { u.tempPower = 0; });
  expireTempEffects(state, p);
  log(state, p, '結束回合。');
  const next = 1 - p;
  if (next === state.firstPlayer) state.turn++;
  startTurn(state, next);
}


/* phase6-auto 戰鬥時序：攔截（支援翻牌前）→ 支援卡置於支援區（可替換/失效）
   → 支援成功判定/支援力/紋章 → 攻擊宣言觸發 → 必殺宣告。 */
function continueCombatSupport(state) {
  const combat = state.pendingCombat;
  if (!combat) return;
  const atk = state.units[combat.attackerId];
  const def = state.units[combat.defenderId];
  const p = combat.attackerPlayer;
  combat.stage = 'supportPlaced';
  [['atk', atk, p], ['def', def, 1 - p]].forEach(function (triple) {
    const side = triple[0], unit = triple[1], owner = triple[2];
    const uid = takeTop(state, owner);
    state.players[owner].support = uid;
    combat[side + 'SupportUid'] = uid;
    if (!uid) log(state, owner, '無支援卡（牌組與退避皆空）。');
  });
  [['atk', atk, p], ['def', def, 1 - p]].forEach(function (triple) {
    const side = triple[0], unit = triple[1], owner = triple[2];
    const uid = combat[side + 'SupportUid'];
    if (!uid || !unit) return;
    const ctx = { combat, supportedUnit: unit, supportSide: side,
      supportCard: cardOf(state, uid), supportUid: uid,
      attackerUnit: atk, defendingUnit: def };
    unitsOf(state, owner).slice().forEach(function (u) {
      triggerEffects(state, u, 'onSupportPlaced', ctx); });
    unitsOf(state, 1 - owner).slice().forEach(function (u) {
      triggerEffects(state, u, 'onEnemySupportPlaced', ctx); });
  });
  // SPEC hand support replace (B08-008HN) + metamorphosis (B12-002SR)
  [['atk', atk, p], ['def', def, 1 - p]].forEach(function (triple) {
    const side = triple[0], unit = triple[1], owner = triple[2];
    const uid = combat[side + 'SupportUid'];
    if (!uid || !unit) return;
    // metamorphosis: support card stacks on allied named unit
    const meta = effectsFor(state, codeOf(state, uid)).find(function (d) {
      return d.trigger === 'spec' && d.effect &&
        d.effect.type === 'supportMetamorphosis'; });
    if (meta) {
      const ally = unitsOf(state, owner).find(function (u) {
        return unitNamesOf(state, u).includes(meta.effect.unitName); });
      if (ally) {
        state.players[owner].support = null;
        combat[side + 'SupportUid'] = null;
        combat[side + 'SupportOk'] = false;
        combat[side + 'SupportBonus'] = 0;
        ally.stack.push(uid);
        ally.leveledTurnKey = onceKeyOf(state);
        log(state, owner, '支援卡「' + cardName(state, uid) +
          '」疊放於「' + unitName(state, ally) + '」之上（變身，不算升級/轉職）。',
          codeOf(state, uid));
        return;
      }
    }
    scanZoneTriggers(state, owner, 'hand', 'handOnSupportPlaced',
      { combat, supportedUnit: unit, supportSide: side,
        supportCard: cardOf(state, uid), supportUid: uid,
        attackerUnit: atk, defendingUnit: def });
    // B22-007SR same-name support replace (unit aura trigger onSupportPlaced
    // already fired; parser uses that trigger with condition)
  });
  if (state.pendingChoice) return;
  finishCombatSupport(state);
}
function finishCombatSupport(state) {
  const combat = state.pendingCombat;
  if (!combat) return;
  const atk = state.units[combat.attackerId];
  const def = state.units[combat.defenderId];
  const p = combat.attackerPlayer;
  combat.stage = 'critical';
  [['atk', atk, p], ['def', def, 1 - p]].forEach(function (triple) {
    const side = triple[0], unit = triple[1], owner = triple[2];
    const uid = combat[side + 'SupportUid'];
    if (!uid || !unit) return;
        const sc = cardOf(state, uid);
        const supportFailByFilter = [0, 1].some(function (q) {
          return unitsOf(state, q).some(function (src) {
            return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
              if (d.trigger !== 'aura' || !d.effect ||
                  d.effect.type !== 'supportFailFilter') return false;
              if (!auraTargetMatches(state, src, unit, d)) return false;
              if (!conditionOk(state, src, d.condition,
                  { combat, supportedUnit: unit, supportCard: sc,
                    attackerUnit: atk, defendingUnit: def })) return false;
              const f = d.effect;
              if (f.always) return true;
              if (f.affinity && cardAffinitiesOf(state, sc).includes(f.affinity)) return true;
              if (f.affinityNot && !cardAffinitiesOf(state, sc).includes(f.affinityNot)) return true;
              if (f.symbolNot && !cardSymbolsOf(state, sc).includes(f.symbolNot)) return true;
              if (f.symbolLess && cardSymbolsOf(state, sc).length === 0) return true;
              if (f.unitNameAny && namesIntersect(cardUnitNames(state, sc), f.unitNameAny)) return true;
              if (f.nonUnitNameAny &&
                  !namesIntersect(cardUnitNames(state, sc), f.nonUnitNameAny)) return true;
              if (f.filter && cardFieldsMatch(state, src, sc, f.filter)) return true;
              if (f.hasSupportSkill && (sc.skills || []).some(function (sk) {
                return /SUPP|Support/.test(sk.text_en || ''); })) return true;
              return false;
            });
          });
        });
        const supportAlwaysOk = effectsFor(state, codeOf(state, topUid(unit)))
          .some(function (d) {
            return (d.trigger === 'spec' || d.trigger === 'aura') && d.effect &&
              d.effect.type === 'supportSuccessName' &&
              cardUnitNames(state, sc).includes(d.effect.unitName);
          });
        if (!supportAlwaysOk && !supportSameNameAllowed(state, unit) &&
            (combat[side + 'SupportForceFail'] ||
             unit.supportFailExpiresAfterPlayer != null || supportFailByFilter ||
            namesIntersect(cardUnitNames(state, sc), unitNamesOf(state, unit)))) {
          // 18.3.1.4.1.1：支援失敗的卡立即進退避區（不留在支援區到戰後）。
          state.players[owner].support = null;
          state.players[owner].retreat.push(uid);
          log(state, owner, '支援翻牌：' + cardName(state, uid) + ' 與單位同角色，支援失敗，立即進退避區。', sc.code);
          combat[side + 'SupportFailed'] = true;
          const failCtx = { supportCard: sc, combat, supportedUnit: unit,
            targetUnit: unit, attackerUnit: atk, defendingUnit: def };
          triggerEffects(state, unit, 'onSupportFail', failCtx);
          unitsOf(state, owner).slice().forEach(function (u) {
            if (u.id !== unit.id)
              triggerEffects(state, u, 'onAllySupportFail', failCtx); });
          unitsOf(state, 1 - owner).slice().forEach(function (u) {
            triggerEffects(state, u, 'onEnemySupportFail', failCtx);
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
          const suppNullifyDefs = [];
          [0, 1].forEach(function (q) {
            unitsOf(state, q).forEach(function (src) {
              if (skillsSuppressed(src)) return;
              effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
                if (d.trigger !== 'aura' || !d.effect ||
                    d.effect.type !== 'supportSkillNullify') return;
                const sideRule = d.effect.side || 'opponent';
                if (sideRule === 'opponent' && q === owner) return;
                if (sideRule === 'own' && q !== owner) return;
                if (d.effect.filterSupported &&
                    !unitMatchesFilter(state, src, unit, d.effect.filterSupported)) return;
                if (d.effect.supportCardFilter &&
                    !cardFieldsMatch(state, src, sc, d.effect.supportCardFilter)) return;
                if (d.effect.supportedFilter &&
                    !unitMatchesFilter(state, src, unit, d.effect.supportedFilter)) return;
                if (d.effect.side === 'opponent' && q === owner) return;
                if (d.effect.side === 'own' && q !== owner) return;
                if (!conditionOk(state, src, d.condition,
                    { combat, supportedUnit: unit, supportCard: sc,
                      attackerUnit: atk, defendingUnit: def })) return;
                suppNullifyDefs.push(d);
              });
            });
          });
          const loseSupp = [0, 1].some(function (q) {
            return unitsOf(state, q).some(function (src) {
              return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
                if (d.trigger !== 'aura' || !d.effect ||
                    d.effect.type !== 'loseSupportSkill') return false;
                if (!conditionOk(state, src, d.condition,
                    { combat, supportedUnit: unit, supportCard: sc,
                      attackerUnit: atk, defendingUnit: def })) return false;
                if (d.effect.side === 'opponent' && q === owner) return false;
                if (d.effect.side === 'own' && q !== owner) return false;
                if (d.effect.filter &&
                    !cardFieldsMatch(state, src, sc, d.effect.filter)) return false;
                if (d.effect.supportedFilter &&
                    !unitMatchesFilter(state, src, unit, d.effect.supportedFilter)) return false;
                return true;
              }); }); });
          const suppNullified = loseSupp || combat[side + 'SupportSkillNegated'] ||
            (unit.supportSkillBanExpires != null &&
             (cardOf(state, uid).skills || []).some(function (sk) {
               return sk.name_en === unit.supportSkillBanName; })) ||
            suppNullifyDefs.some(function (d) { return !d.effect.supportSkillName; });
          if (suppNullified) log(state, owner, '支援技能被失效。', sc.code);
          const _suppDefs = effectsFor(state, sc.code).filter(function (d) {
              return d.trigger === 'onSupportSuccess' &&
                !(combat[side + 'SupportSkillNegated']) &&
                !suppNullifyDefs.some(function (nd) {
                  return nd.effect.supportSkillName &&
                    nd.effect.supportSkillName === d.name_en; }); });
          // acquired opponent support skill (B07-044SR)
          if (auraAppliesTo(state, unit, 'acquireSupportSkill', null)) {
            const oppUid = combat[(side === 'atk' ? 'def' : 'atk') + 'SupportUid'];
            if (oppUid) {
              const seenNames = {};
              _suppDefs.forEach(function (d) { seenNames[d.name_en] = true; });
              effectsFor(state, codeOf(state, oppUid)).forEach(function (d) {
                if (d.trigger === 'onSupportSuccess' && !seenNames[d.name_en]) {
                  seenNames[d.name_en] = true; _suppDefs.push(d); } });
            }
          }
          const _suppTimes = supportSkillSecondFor(state, unit) ? 2 : 1;
          for (let _st = 0; _st < _suppTimes; _st++)
          _suppDefs.forEach(function (d) {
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
      if (combat.atkSupportOk) {
        const sctx = { combatPowerBonus: combat.combatPowerBonus, combat,
          targetUnit: def, supportedUnit: atk, attackerUnit: atk,
          defendingUnit: def, supportCard: cardOf(state, combat.atkSupportUid) };
        triggerEffects(state, atk, 'onSupported', sctx);
        unitsOf(state, p).slice().forEach(function (u) {
          if (u.id !== atk.id) triggerEffects(state, u, 'onAllySupported', sctx); });
        unitsOf(state, 1 - p).slice().forEach(function (u) {
          triggerEffects(state, u, 'onEnemySupported', sctx); });
      }
      if (combat.defSupportOk) {
        const sctx = { combatPowerBonus: combat.combatPowerBonus, combat,
          targetUnit: atk, supportedUnit: def, attackerUnit: atk,
          defendingUnit: def, supportCard: cardOf(state, combat.defSupportUid) };
        triggerEffects(state, def, 'onSupported', sctx);
        unitsOf(state, 1 - p).slice().forEach(function (u) {
          if (u.id !== def.id) triggerEffects(state, u, 'onAllySupported', sctx); });
        unitsOf(state, p).slice().forEach(function (u) {
          triggerEffects(state, u, 'onEnemySupported', sctx); });
      }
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
      // second bond phase: bondPlaced reset by endDeploy handler
      if (action.uid) {
        const pl = state.players[p], i = pl.hand.indexOf(action.uid);
        if (i < 0) return err('手牌中沒有這張卡');
        if (!canBond(state, action.uid)) return err('此卡不可放置於絆區');
        pl.hand.splice(i, 1);
        pl.bonds.push({ uid: action.uid, faceUp: true });
        log(state, p, '放置絆：' + cardName(state, action.uid) + '（絆共' + pl.bonds.length + '）。', codeOf(state, action.uid));
        noteBondPlaced(state, p, action.uid, true);
      } else log(state, p, '跳過放絆。');
      unitsOf(state, p).slice().forEach(function (u) {
        triggerEffects(state, u, 'onBondPhaseEnd', {}); });
      if (state.pendingChoice) { state._pendingBondPhaseEnd = p; return ok(); }
      if (state._secondPhase && state._secondPhase.player === p &&
          state._secondPhase.bondOnly) {
        state._secondPhase = null;
        state.bondPlaced = false; state.phase = 'bond';
        log(state, p, '第二次絆階段。');
        return ok();
      }
      state.bondPlaced = true; state.phase = 'deploy';
      state._deployPhaseEndDone = false;
      log(state, p, '出撃階段（可用費用上限＝絆' + state.players[p].bonds.length + '）。');
      return ok();
    }

    case 'deploy': {
      if (state.phase !== 'deploy' || p !== state.active) return err('不在出撃階段');
      const pl = state.players[p], i = pl.hand.indexOf(action.uid);
      if (i < 0) return err('手牌中沒有這張卡');
      const card = cardOf(state, action.uid);
      const banReason = deployBanReason(state, p, card, false);
      if (banReason) return err(banReason);
      const rowBan = deployBanRowReason(state, p, card,
        action.row === 'rearguard' ? 'rearguard' : 'vanguard');
      if (rowBan) return err(rowBan);
      const onlyMcRow = effectsFor(state, card.code).some(function (d) {
        return d.trigger === 'spec' && d.effect &&
          d.effect.type === 'deployOnlyMcRow';
      });
      if (onlyMcRow) {
        const mc = unitsOf(state, p).find(function (u) { return u.isMC; });
        const row = action.row === 'rearguard' ? 'rearguard' : 'vanguard';
        if (!mc || mc.row !== row)
          return err('此卡只能登場於主人公所在區域');
      }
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
        if (d.trigger === 'spec' && d.effect &&
            d.effect.type === 'allowMultipleSameNameMax') {
          const n = unitsOf(state, p).filter(function (u) {
            return namesIntersect(unitNamesOf(state, u),
              cardUnitNames(state, card)); }).length;
          return n < (d.effect.max || 2);
        }
        return false;
      }) || effectsFor(state, card.code).some(function (d) {
        return d.trigger === 'spec' && d.effect &&
          d.effect.type === 'allowMultipleSameName';
      });
      if (!allowMulti && unitsOf(state, p).some(function (u) {
            return namesIntersect(unitNamesOf(state, u), cardUnitNames(state, card)); }))
        return err('同角色單位已在場（' + card.unit + '），不可重複出撃；可改升級/轉職');
      pl.hand.splice(i, 1); state.deployedCost += cost;
      const unit = newUnit(state, p, action.uid, action.row === 'rearguard' ? 'rearguard' : 'vanguard', false);
      log(state, p, '出撃：' + cardName(state, action.uid) + '（費用' + cost + '）至' + (unit.row === 'vanguard' ? '前衛' : '後衛') + '。', card.code);
      fireDeploy(state, unit, { deployedFromZone: 'hand' });
      checkEmptyDeckDefeat(state);
      return ok();
    }

    case 'classChange': {
      if (state.phase !== 'deploy' || p !== state.active) return err('不在出撃階段');
      const _ccTarget = state.units[action.unitId];
      if (_ccTarget && _ccTarget.cannotLevelUp)
        return err('此單位不可升級');
      if (_ccTarget && auraAppliesTo(state, _ccTarget, 'cannotLevelUp', null))
        return err('此單位不可升級（常駐效果）');
      const pl = state.players[p], i = pl.hand.indexOf(action.uid);
      const target = state.units[action.targetUnitId];
      if (i < 0 || !target || target.owner !== p) return err('升級/轉職目標不正確');
      const card = cardOf(state, action.uid);
      if (!namesIntersect(cardUnitNames(state, card), unitNamesOf(state, target))) {
        const allowFrom = effectsFor(state, card.code).some(function (d) {
          return d.trigger === 'spec' && d.effect &&
            (d.effect.type === 'allowLevelUpFrom' ||
             d.effect.type === 'allowLevelUpFromAny') &&
            (d.effect.type === 'allowLevelUpFromAny' || d.effect.fromAnyAlly ||
             namesIntersect(unitNamesOf(state, target), d.effect.fromNames || [])) &&
            specConditionOk(state, p, d.condition);
        });
        if (!allowFrom) return err('只能疊放在同角色單位上');
      }
      const cannotStack = effectsFor(state, card.code).some(function (d) {
        return d.trigger === 'spec' && d.effect &&
          d.effect.type === 'cannotStackOn' &&
          unitNamesOf(state, target).includes(d.effect.unitName) &&
          (!d.effect.classChangeOnly || card.classChangeCost != null) &&
          (!d.effect.bySkillOnly);
      });
      if (cannotStack) return err('此卡不可疊放在該單位上');
      const ccBan = (_ccTarget && auraAppliesTo(state, _ccTarget,
        'classChangeBan', null)) || unitsOf(state, 1 - p).some(function (src) {
        return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
          return d.trigger === 'aura' && d.effect &&
            d.effect.type === 'classChangeBan' &&
            auraTargetMatches(state, src, target, d) &&
            conditionOk(state, src, d.condition, null);
        });
      });
      if (ccBan && card.classChangeCost != null)
        return err('此單位目前不可轉職（常駐效果）');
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
      if (isCC) target.classChangedTurnKey = onceKeyOf(state);
      log(state, p, (isCC ? '轉職' : '升級疊放') + '：' + cardName(state, action.uid) + '（費用' + cost + '）。', card.code);
      if (isCC) { drawCards(state, p, 1); log(state, p, '轉職獎勵：抽1張。'); }
      noteStacked(state, target, true, false, action.uid);
      fireDeploy(state, target, { deployedClassChange: isCC,
        deployedFromZone: 'hand', deployedLevelUp: true });
      checkEmptyDeckDefeat(state);
      return ok();
    }

    case 'endDeploy': {
      if (state.phase === 'deploy' && p === state.active &&
          !state._deployPhaseEndDone) {
        state._deployPhaseEndDone = true;
        unitsOf(state, p).slice().forEach(function (u) {
          triggerEffects(state, u, 'onDeployPhaseEnd', {}); });
        if (state.pendingChoice) { state._pendingDeployPhaseEnd = p; return ok(); }
      }
      if (state._secondPhase && state._secondPhase.player === p &&
          state.phase === 'deploy') {
        const sp = state._secondPhase; state._secondPhase = null;
        if (sp.beginning) {
          state._inBeginningPhase = true;
          const wasTapped2 = unitsOf(state, p).filter(function (u) {
            return u.tapped && !auraAppliesTo(state, u, 'cannotUntapAura', null); });
          wasTapped2.forEach(function (u) { u.tapped = false; });
          drawCards(state, p, 1);
          unitsOf(state, p).slice().forEach(function (u) {
            triggerEffects(state, u, 'onTurnStart', {}); });
          state._inBeginningPhase = false;
        }
        state.bondPlaced = false; state.deployedCost = 0;
        state.phase = 'bond';
        log(state, p, '第二次絆階段。');
        return ok();
      }
      if (state.phase !== 'deploy' || p !== state.active) return err('不在出撃階段');
      state._deployPhaseEndDone = false;
      state.phase = 'action';
      unitsOf(state, p).slice().forEach(function (u) {
        triggerEffects(state, u, 'onActionPhaseStart', {}); });
      scanZoneTriggers(state, p, 'infinite', 'boundlessOnActionPhaseStart', {}); log(state, p, '行動階段。');
      unitsOf(state, 1 - p).slice().forEach(function (u) {
        triggerEffects(state, u, 'onOpponentActionPhaseStart', {}); });
      return ok();
    }

    case 'move': {
      if (state.phase !== 'action' || p !== state.active) return err('不在行動階段');
      const unit = state.units[action.unitId];
      if (!unit || unit.owner !== p) return err('單位不存在');
      // 17.1.2：選未行動（縱置）單位移動，移動後橫置。移動與攻擊/[起]橫置費用二選一；
      // 被效果重置後可再移動（無 moved 旗標）。
      if (unit.tapped) return err('該單位已橫置（行動済），無法移動');
      const fromRowM = unit.row;
      unit.movedTurnKey = onceKeyOf(state);
      unit.row = unit.row === 'vanguard' ? 'rearguard' : 'vanguard';
      unit.tapped = true;
      const moveCtxM = { movedUnit: unit, movedFromRow: fromRowM,
        movedToRow: unit.row };
      triggerEffects(state, unit, 'onMoved', moveCtxM);
      unitsOf(state, p).slice().forEach(function (u) {
        if (u.id !== unit.id) triggerEffects(state, u, 'onAllyMoved', moveCtxM);
      });
      log(state, p, unitName(state, unit) + ' 移動至' + (unit.row === 'vanguard' ? '前衛' : '後衛') + '並橫置。', codeOf(state, topUid(unit)));
      checkForcedMarch(state, p); // 回合玩家不觸發（9.6 只限非回合玩家）
      return ok();
    }

    case 'activate': {
      if (state.phase !== 'action' || p !== state.active) return err('不在行動階段');
      const unit = state.units[action.unitId];
      if (!unit || unit.owner !== p) return err('單位不存在');
      if (skillsSuppressed(unit) && !(unit.lostSkillNames || []).length)
        return err('此單位技能目前失效');
      const actEntries = listActivateSkills(state, unit);
      if (!actEntries.length && auraLoseSkillInfo(state, unit).all)
        return err('此單位已失去全部技能');
      const actEntry = actEntries[action.effectIndex || 0];
      let def = actEntry && actEntry.def;
      if (!def) return err('此卡沒有已自動定義的[起]效果（未自動執行，請用手動操作）');
      const skillMod = (state.tempSkillMods || []).find(function (m) {
        return m.player === p && m.skillName === def.name_en; });
      if (skillMod && def.targetFilter &&
          def.targetFilter.deployCostMax != null) {
        def = Object.assign({}, def, {
          targetFilter: Object.assign({}, def.targetFilter,
            { deployCostMax: Math.max(def.targetFilter.deployCostMax,
              skillMod.targetCostMax) }) });
      }
      if (def.name_en && restrictionActive(state, p, 'skillBan', def.name_en))
        return err('目前不可使用「' + def.name_en + '」');
      if (!conditionOk(state, unit, def.condition, {})) return err('效果條件未滿足');
      if (def.oncePerTurn && unit.usedEffects && unit.usedEffects[def.id] === onceKeyOf(state) &&
          !loseOncePerTurnFor(state, unit, def.name_en))
        return err('此效果每回合只能使用1次');
      // 選目標先驗證（費用支付前），無合法目標不可發動；UI 須指定，未指定回錯誤不自動亂選。
      const ctx = { chosenRow: action.targetRow };
      if (isChooseTarget(def)) {
        const dynCount = dynamicTargetCount(state, unit, def);
        const upTo = (dynCount && typeof dynCount === 'object')
          ? dynCount.upTo : null;
        const multi = dynCount === 'any' || upTo != null || (dynCount || 1) > 1;
        if (isCardTarget(def)) {
          const legal = legalTargetCards(state, unit, def);
          const chosen = multi ? (action.targetUids || [])
            : (action.targetUid ? [action.targetUid] : []);
          if (!multi && chosen.length !== 1)
            return err('此[起]效果須指定目標卡（targetUid），合法目標 ' + legal.length + ' 張');
          if (multi && upTo != null && chosen.length > upTo)
            return err('此[起]效果最多指定 ' + upTo + ' 張目標卡');
          if (multi && upTo == null && def.targetCount !== 'any' && chosen.length !== dynCount)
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
          if (multi && upTo == null && def.targetCount !== 'any' && chosenIds.length !== dynCount)
            return err('此[起]效果須指定 ' + def.targetCount + ' 名目標單位');
          if (new Set(chosenIds).size !== chosenIds.length ||
              chosenIds.some(function (id) { return !legal.some(function (u) { return u.id === id; }); }))
            return err('目標單位指定不正確（不符合效果條件）');
          ctx.chosenUnits = chosenIds.map(function (id) { return state.units[id]; });
          ctx.chosenUnit = ctx.chosenUnits[0] || null;
        }
      }
      if (def.targetFilter && def.targetFilter.totalDeployCostMax != null &&
          ctx.chosenUnits) {
        const total = ctx.chosenUnits.reduce(function (a, u) {
          return a + (unitDeployCost(state, u) || 0); }, 0);
        if (total > def.targetFilter.totalDeployCostMax)
          return err('目標出撃費用合計超過' + def.targetFilter.totalDeployCostMax);
      }
      if (def.targetFilter && def.targetFilter.deployCostEqualTapCostAlly &&
          ctx.chosenUnit) {
        const tapIds = action.costUnitIds || [];
        const tapUnit = tapIds.length ? state.units[tapIds[0]] : null;
        if (!tapUnit ||
            unitDeployCost(state, ctx.chosenUnit) !==
              unitDeployCost(state, tapUnit))
          return err('目標出撃費用須等於費用橫置味方的出撃費用');
      }
      let actCost = def.cost;
      if (def.name_en && def.cost && def.cost.flipBond &&
          restrictionActive(state, p, 'skillCostReduce', def.name_en))
        actCost = Object.assign({}, def.cost,
          { flipBond: Math.max(0, def.cost.flipBond - 1) });
      const costMod = def.name_en ? skillCostModifyFor(state, unit, def.name_en) : null;
      if (costMod && actCost) {
        if (costMod.free) actCost = {};
        else if (actCost.flipBond) {
          let reduce = costMod.flipBondReduce || 0;
          if (costMod.perStackUnder)
            reduce += Math.max(0, unit.stack.length - 1) * costMod.perStackUnder;
          if (reduce)
            actCost = Object.assign({}, actCost, {
              flipBond: Math.max(costMod.minFlip != null ? costMod.minFlip : 0,
                actCost.flipBond - reduce) });
        }
      }
      const costErr = validateAndPayCost(state, unit, actCost, action, def);
      if (costErr) return err(costErr);
      Object.assign(ctx, state._lastCostCtx || {});
      log(state, p, '發動[起] ' + (def.name_zh || def.name_en || ''),
        actEntry.sourceCode || codeOf(state, topUid(unit)));
      if (def.oncePerTurn) { unit.usedEffects = unit.usedEffects || {}; unit.usedEffects[def.id] = onceKeyOf(state); }
      applyEffect(state, unit, def, ctx);
      unitsOf(state, p).slice().forEach(function (u) {
        triggerEffects(state, u, 'onUseActSkill',
          { skillName: def.name_en || null, usedUnit: unit }); });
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
      if (isBond && !bondEntry.faceUp)
        return err('裏側絆卡不可使用絆技能');
      const zoneEntries = isBond ? listBondSkills(state, p, uid)
        : effectsFor(state, code)
          .filter(function (d) { return d.trigger === 'handActivate'; })
          .map(function (d) { return { def: d, sourceCode: code }; });
      const zoneEntry = zoneEntries[action.effectIndex || 0];
      const def = zoneEntry && zoneEntry.def;
      if (!def) return err('此卡沒有已自動定義的' + (isBond ? '絆區' : '手牌') + '[起]效果');
      if (def.name_en && restrictionActive(state, p, 'skillBan', def.name_en))
        return err('目前不可使用「' + def.name_en + '」');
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
        retreat: pl.retreat.slice(), boundless: pl.infinite.slice(),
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
        pl.infinite.push(uid);
        delete cost.sendSelfBoundless;
      }
      if (cost.selfDeckTop) {
        pl.hand = pl.hand.filter(function (u) { return u !== uid; });
        pl.deck.unshift(uid); delete cost.selfDeckTop;
      }
      const costErr = validateAndPayCost(state, pseudo, cost, action, def);
      if (costErr) {
        pl.hand = snapshot.hand; pl.bonds = snapshot.bonds;
        pl.retreat = snapshot.retreat; pl.infinite = snapshot.boundless;
        pl.deck = snapshot.deck;
        return err(costErr);
      }
      if (!isBond && cardHasCrestPower(cardOf(state, uid))) {
        state.crestPowerUsed = state.crestPowerUsed || {};
        state.crestPowerUsed[p] = onceKeyOf(state);
      }
      log(state, p, '發動' + (isBond ? '[絆]' : '[手]') + ' ' +
        (def.name_zh || def.name_en || ''),
        zoneEntry.sourceCode || code);
      if (def.oncePerTurn) state.usedBondHand[onceKey] = onceKeyOf(state);
      applyEffect(state, pseudo, def, ctx);
      if (!isBond && cardHasCrestPower(cardOf(state, uid))) {
        unitsOf(state, p).slice().forEach(function (u) {
          state._crestUsedTurn = state._crestUsedTurn || {};
        state._crestUsedTurn[p] = onceKeyOf(state);
        triggerEffects(state, u, 'onUseCrestPower',
            { crestCard: cardOf(state, uid), skillName: def.name_en || null }); });
      }
      checkEmptyDeckDefeat(state);
      return ok();
    }

    case 'attack': {
      if (state.phase !== 'action' || p !== state.active) return err('不在行動階段');
      const atk = state.units[action.attackerId], def = state.units[action.targetId];
      if (!atk || atk.owner !== p || !def || def.owner === p) return err('攻擊/防禦單位不正確');
      if (atk.tapped) return err('攻擊單位已橫置');
      if (atk.cannotAttackExpiresAfterPlayer != null)
        return err('此單位目前不可攻擊（效果）');
      const auraNoAttack = unitsOf(state, 1 - p).some(function (src) {
        return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
          return d.trigger === 'aura' && d.effect &&
            d.effect.type === 'cannotAttack' && d.target === 'allEnemies' &&
            conditionOk(state, src, d.condition, null) &&
            unitMatchesFilter(state, src, atk, d.effect.filter);
        });
      });
      if (auraNoAttack) return err('此單位目前不可攻擊（常駐效果）');
      if (cannotAttackAura(state, atk, def))
        return err('此單位目前不可攻擊此目標（常駐效果）');
      if (restrictionActive(state, p, 'cannotAttackRow', atk.row))
        return err('此列單位目前不可攻擊（效果）');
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
        noEvade: !!(atk.cannotEvadeExpiresAfterPlayer != null &&
          unitMatchesFilter(state, atk, def, atk.cannotEvadeFilter) &&
          (atk.cannotEvadeTargetCostMax == null ||
           unitDeployCost(state, def) <= atk.cannotEvadeTargetCostMax) &&
          (!atk.cannotEvadeAffinity ||
           affinitiesOf(state, def).includes(atk.cannotEvadeAffinity)) &&
          (!atk.cannotEvadeNonMCOnly || !def.isMC)),
        noEvadeNonMC: false,
        orbBreak: atk.orbBreakAmount || 1,
      };
      state.pendingCombat = combat; state.phase = 'combat';
      log(state, p, unitName(state, atk) + ' 攻擊 ' + unitName(state, def) + '！', codeOf(state, topUid(atk)));
      combat.stage = 'intercept';
      combat.originalDefenderId = def.id;
      combat.firstAttack = atk.lastAttackTurnKey !== onceKeyOf(state);
      atk.lastAttackTurnKey = onceKeyOf(state);
      unitsOf(state, 1 - p).slice().forEach(function (u) {
        triggerEffects(state, u, 'onIntercept', {
          combat, attackerUnit: atk, defendingUnit: def, targetUnit: atk });
      });
      if (def.isMC && !state.pendingChoice)
        scanZoneTriggers(state, 1 - p, 'hand', 'handOnMcAttacked', {
          combat, attackerUnit: atk, defendingUnit: def,
          interceptScan: true });
      if (state.pendingChoice) return ok();
      continueCombatSupport(state);
      return ok();
    }

    case 'critical': {
      const c = state.pendingCombat;
      if (!c || c.stage !== 'critical' || p !== c.attackerPlayer) return err('不在必殺攻擊宣告時機');
      if (action.uid || action.altCost || action.altCostIndex != null) {
        if (c.noCritical) return err('本次戰鬥不可必殺攻擊（奇蹟紋章等效果）');
        const atk = state.units[c.attackerId], pl = state.players[p];
        // 18.4.1.2.1.3：攻擊單位戰鬥力 0 以下不可宣告必殺攻擊。
        if (combatPower(state, 'atk') <= 0) return err('攻擊單位戰鬥力0以下，不可宣告必殺攻擊');
        const i = action.uid ? pl.hand.indexOf(action.uid) : -1;
        if (action.altCostIndex == null && i >= 0 && namesIntersect(handCardNames(state, action.uid), unitNamesOf(state, atk))) {
          pl.hand.splice(i, 1); pl.retreat.push(action.uid);
          noteHandToRetreat(state, p, [action.uid]);
        } else if (!payCritEvadeAlt(state, p, atk, 'critical', action)) {
          return err('必殺攻擊需棄1張與攻擊單位同角色的手牌（或支付替代費用）');
        }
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
        log(state, p, '必殺攻擊！' + (action.uid ? '棄' + cardName(state, action.uid) + '，' : '') + '戰鬥力+' + c.criticalBonus + '（合計' + combatPower(state, 'atk') + '）。', action.uid ? codeOf(state, action.uid) : null);
        const critCtx = { combat: c, attackerUnit: atk,
          defendingUnit: state.units[c.defenderId] };
        triggerEffects(state, atk, 'onCritical', critCtx);
        unitsOf(state, c.attackerPlayer).slice().forEach(function (u) {
          if (u.id !== atk.id) triggerEffects(state, u, 'onAllyCritical', critCtx);
        });
        unitsOf(state, c.defenderPlayer).slice().forEach(function (u) {
          triggerEffects(state, u, 'onEnemyCritical', critCtx); });
      } else log(state, p, '不宣告必殺攻擊。');
      c.stage = 'evade';
      log(state, null, '防禦方可宣告神速迴避。');
      return ok();
    }

    case 'evade': {
      const c = state.pendingCombat;
      if (!c || c.stage !== 'evade' || p !== c.defenderPlayer) return err('不在神速迴避宣告時機');
      if (action.uid || action.altCost || action.altCostIndex != null) {
        const defUnit = state.units[c.defenderId];
        if (c.noEvade || (c.noEvadeNonMC && defUnit && !defUnit.isMC) ||
            (c.noEvadeFilter && defUnit &&
             unitMatchesFilter(state, state.units[c.attackerId], defUnit,
               c.noEvadeFilter)) ||
            (c.noEvadeAffinity && defUnit &&
             affinitiesOf(state, defUnit).includes(c.noEvadeAffinity)))
          return err('本次戰鬥不可迴避（神射紋章等效果）');
        const def = defUnit, pl = state.players[p];
        const i = action.uid ? pl.hand.indexOf(action.uid) : -1;
        if (action.altCostIndex == null && i >= 0 && namesIntersect(handCardNames(state, action.uid), unitNamesOf(state, def))) {
          pl.hand.splice(i, 1); pl.retreat.push(action.uid);
          noteHandToRetreat(state, p, [action.uid]);
        } else if (!payCritEvadeAlt(state, p, def, 'evade', action)) {
          return err('神速迴避需棄1張與防禦單位同角色的手牌（或支付替代費用）');
        }
        c.evaded = true;
        if (c.evadePenaltySameName && c.evadePenaltySameName > 1) {
          const need = c.evadePenaltySameName - 1;
          const pool = pl.hand.filter(function (uid) {
            return namesIntersect(cardUnitNames(state, cardOf(state, uid)),
              unitNamesOf(state, def)); });
          pool.slice(0, need).forEach(function (uid) {
            pl.hand.splice(pl.hand.indexOf(uid), 1);
            pl.retreat.push(uid);
          });
          if (pool.length) {
            log(state, p, '迴避代價追加：送' + Math.min(need, pool.length) + '張同名卡至退避區。');
            noteHandToRetreat(state, p, pool.slice(0, need));
          }
        }
        const evCtx = { combat: c, defendingUnit: def,
          attackerUnit: state.units[c.attackerId] };
        triggerEffects(state, def, 'onEvade', evCtx);
        unitsOf(state, p).slice().forEach(function (u) {
          if (u.id !== def.id) triggerEffects(state, u, 'onAllyEvade', evCtx); });
        unitsOf(state, c.attackerPlayer).slice().forEach(function (u) {
          triggerEffects(state, u, 'onEnemyEvade', evCtx); });
        if (state.units[c.attackerId])
          triggerEffects(state, state.units[c.attackerId], 'onAttackEvaded', evCtx);
        log(state, p, '神速迴避！' + (action.uid ? '棄' + cardName(state, action.uid) + '，' : '') + '迴避擊破。', action.uid ? codeOf(state, action.uid) : null);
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
  return [0, 1].some(function (q) { return unitsOf(state, q).some(function (src) {
    return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
      if (d.trigger !== 'aura' || !d.effect || d.effect.type !== type) return false;
      // namedAlly protection may include the source itself when it has
      // that name (e.g. "enemies cannot attack allied X" on X's own card
      // is handled by parser emitting self+namedAlly); keep otherAllies
      // exclusion via auraTargetMatches.
      if (!auraTargetMatches(state, src, defender, d) &&
          !(d.target === 'namedAlly' && d.effect.includeSelf &&
            d.targetFilter && unitNamesOf(state, defender).includes(d.targetFilter.unitName)))
        return false;
      if (!conditionOk(state, src, d.condition,
          { targetUnit: attacker, attackerUnit: attacker, defendingUnit: defender })) return false;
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
      if (d.effect.attackerAttackMin != null &&
          !(attacker && unitPower(state, attacker) >= d.effect.attackerAttackMin)) return false;
      if (d.effect.attackerAttackMax != null &&
          !(attacker && unitPower(state, attacker) <= d.effect.attackerAttackMax)) return false;
      if (d.effect.attackerAffinityNot &&
          !(attacker && !affinitiesOf(state, attacker).includes(d.effect.attackerAffinityNot))) return false;
      if (d.effect.attackerFilter &&
          !(attacker && unitMatchesFilter(state, src, attacker, d.effect.attackerFilter))) return false;
      return true;
    });
  }); });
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
  const atkCtx = { targetUnit: def, defendingUnit: def, attackerUnit: atk,
    supportCard: combat.atkSupportOk ? cardOf(state, combat.atkSupportUid) : null };
  [0, 1].forEach(function (q) { unitsOf(state, q).forEach(function (src) {
    if (skillsSuppressed(src)) return;
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect) return;
      if (['orbBreak','noEvade','noEvadeNonMC','cannotCritical','noEvadeFilter']
        .indexOf(d.effect.type) < 0) return;
      if (d.effect.defenderProtect) return;
      if (!auraTargetMatches(state, src, atk, d)) return;
      if (!conditionOk(state, src, d.condition, atkCtx)) return;
      if (d.effect.type === 'orbBreak') {
        if (d.effect.increaseBy)
          combat.orbBreak = (combat.orbBreak || 1) + d.effect.increaseBy;
        else combat.orbBreak = Math.max(combat.orbBreak || 1, d.effect.amount || 2);
      }
      if (d.effect.type === 'noEvade') {
        if (d.effect.filter) combat.noEvadeFilter = d.effect.filter;
        else combat.noEvade = true;
      }
      if (d.effect.type === 'noEvadeFilter') combat.noEvadeFilter = d.effect.filter;
      if (d.effect.type === 'noEvadeNonMC') combat.noEvadeNonMC = true;
      if (d.effect.type === 'cannotCritical') combat.noCritical = true;
    });
  }); });
  // both-MC orbBreak increase auras from either side
  [0, 1].forEach(function (q) {
    unitsOf(state, q).forEach(function (src) {
      effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
        if (d.trigger !== 'aura' || !d.effect ||
            d.effect.type !== 'orbBreakBothMC') return;
        if (!atk.isMC) return;
        if (!conditionOk(state, src, d.condition, atkCtx)) return;
        combat.orbBreak = (combat.orbBreak || 1) + (d.effect.increaseBy || 1);
      });
    });
  });
  if (atk.cannotCriticalExpiresAfterPlayer != null) combat.noCritical = true;
  unitsOf(state, def.owner).forEach(function (src) {
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger === 'aura' && d.effect &&
          d.effect.type === 'cannotCritical' && d.target === 'allEnemies' &&
          conditionOk(state, src, d.condition, null) &&
          unitMatchesFilter(state, src, atk, d.effect.filter))
        combat.noCritical = true;
    });
  });
  if (atk.noEvadeNextOwnTurn != null && state.turn === atk.noEvadeNextOwnTurn &&
      state.active === atk.owner) combat.noEvade = true;
  if (atk.noEvadeAffinityExpiresAfterPlayer != null && atk.noEvadeAffinity)
    combat.noEvadeAffinity = atk.noEvadeAffinity;
  const anti = atk.tempAntiAffinity;
  const printedAnti = anti && effectsFor(state, codeOf(state, topUid(atk))).some(function (d) {
    return d.trigger === 'aura' && d.effect && d.effect.type === 'antiAffinity' &&
      d.effect.affinity === anti.affinity;
  });
  if (anti && !printedAnti && affinitiesOf(state, def).includes(anti.affinity)) {
    combat.combatPowerBonus[atk.id] =
      (combat.combatPowerBonus[atk.id] || 0) + (anti.amount || 30);
  }
  unitsOf(state, atk.owner).forEach(function (src) {
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger === 'aura' && d.effect && d.effect.type === 'antiAffinity' &&
          auraTargetMatches(state, src, atk, d) &&
          conditionOk(state, src, d.condition, atkCtx) &&
          affinitiesOf(state, def).includes(d.effect.affinity)) {
        combat.combatPowerBonus[atk.id] =
          (combat.combatPowerBonus[atk.id] || 0) + (d.effect.amount || 30);
      }
    });
  });
  const defCtx = { targetUnit: atk, attackerUnit: atk, defendingUnit: def,
    supportCard: combat.defSupportOk ? cardOf(state, combat.defSupportUid) : null };
  [0, 1].forEach(function (q) { unitsOf(state, q).forEach(function (src) {
    if (skillsSuppressed(src)) return;
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect) return;
      if (d.effect.type === 'cannotEvadeSelf' &&
          auraTargetMatches(state, src, def, d) &&
          conditionOk(state, src, d.condition, defCtx)) combat.noEvade = true;
      if (d.effect.type === 'noCritical' &&
          auraTargetMatches(state, src, def, d) &&
          conditionOk(state, src, d.condition, defCtx)) {
        if (d.effect.filter &&
            !unitMatchesFilter(state, src, atk, d.effect.filter)) return;
        combat.noCritical = true;
      }
      if (d.effect.type === 'cannotCritical' && d.effect.defenderProtect &&
          auraTargetMatches(state, src, def, d) &&
          conditionOk(state, src, d.condition, defCtx)) {
        if (d.effect.filter &&
            !unitMatchesFilter(state, src, atk, d.effect.filter)) return;
        combat.noCritical = true;
      }
    });
  }); });
  if (def.cannotEvadeSelfExpiresAfterPlayer != null) combat.noEvade = true;
}
function canAttackBackLineAura(state, unit, defender) {
  if (unit.canAttackMcAnyRange && defender && defender.isMC) return true;
  if (unit.canAttackBackLineExpiresAfterPlayer != null) {
    if (unit.canAttackAnyRange) return true;
    if (unit.canAttackBackLineAffinity && !(defender &&
        affinitiesOf(state, defender).includes(unit.canAttackBackLineAffinity)))
      return false;
    return !!(defender && defender.row === 'rearguard');
  }
  return unitsOf(state, unit.owner).some(function (src) {
    return effectsFor(state, codeOf(state, topUid(src))).some(function (d) {
      if (!(d.trigger === 'aura' && d.effect &&
            d.effect.type === 'canAttackBackLine' &&
            auraTargetMatches(state, src, unit, d) &&
            conditionOk(state, src, d.condition, { targetUnit: defender }))) return false;
      if (d.effect.affinity && !(defender &&
          affinitiesOf(state, defender).includes(d.effect.affinity))) return false;
      if (d.effect.affinityAny && !(defender &&
          d.effect.affinityAny.some(function (a) {
            return affinitiesOf(state, defender).includes(a); }))) return false;
      if (d.effect.filter && !(defender &&
          unitMatchesFilter(state, src, defender, d.effect.filter))) return false;
      if (d.effect.mcOnly && !(defender && defender.isMC)) return false;
      if (d.effect.anyRange) return true;
      return !!(defender && defender.row === 'rearguard');
    });
  });
}
function cannotAttackNonMC(state, unit) {
  return !!auraAppliesTo(state, unit, 'cannotAttackNonMC', null);
}
function cannotAttackAura(state, unit, defender) {
  // self/group cannotAttack aura, or only-attack-MC aura vs non-MC
  const hit = auraAppliesTo(state, unit, 'cannotAttack',
    { targetUnit: defender, defendingUnit: defender });
  if (hit) return true;
  if (defender && !defender.isMC &&
      auraAppliesTo(state, unit, 'onlyAttackMC', { targetUnit: defender }))
    return true;
  if (defender && defender.isMC &&
      auraAppliesTo(state, unit, 'cannotAttackMC', { targetUnit: defender }))
    return true;
  return false;
}
function resolveCombat(state) {
  const c = state.pendingCombat;
  const atk = state.units[c.attackerId], def = state.units[c.defenderId];
  const ap = combatPower(state, 'atk'), dp = combatPower(state, 'def');
  log(state, null, '戰鬥結算：' + ap + ' vs ' + dp + (c.evaded ? '（已迴避）' : '') + '。');
  let destroyed = false;
  const immuneCrit = c.critical && def &&
    def.tempImmuneCriticalExpires != null;
  if (!c.evaded && def && ap >= dp &&
      (c.defImmune || immuneCrit || isImmuneToDestroy(state, def, atk))) {
    log(state, null, unitName(state, def) + ' 不可被破壞（常駐效果），未被擊破。');
  } else if (!c.evaded && def && ap >= dp) {
    destroyed = true;
    state._combatCritical = !!c.critical;
    if (atk) atk.destroyedEnemyTurnKey = onceKeyOf(state);
    const wasMC = def.isMC;
    const result = destroyUnit(state, def, atk, false, c.orbBreak || 1);
    if (result === 'orb') {
      fireOrbDestroyed(state, c.defenderPlayer,
        { orbByAttack: true, orbAttackerUnit: atk, combat: c });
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
          triggerEffects(state, atk, 'onDestroyEnemy', { targetUnit: def,
            combat: c, defendingUnit: def, destroyedByCritical: !!c.critical,
            supportCard: c.atkSupportOk ? cardOf(state, c.atkSupportUid) : null });
          state.effects[codeOf(state, topUid(atk))] = saved;
        });
    }
    if (destroyed && atk && state.units[atk.id]) {
      unitsOf(state, c.attackerPlayer).slice().forEach(function (u) {
        if (u.id !== atk.id) triggerEffects(state, u, 'onAllyAttackDestroy', {
          attackerUnit: atk, destroyedUnit: def, targetUnit: def, combat: c,
          destroyedByCritical: !!c.critical,
        });
      });
    }
  } else if (!c.evaded) log(state, null, '戰鬥力不足，未能擊破。');
  if (atk && state.units[atk.id]) {
    unitsOf(state, c.attackerPlayer).slice().forEach(function (u) {
      if (u.id !== atk.id) triggerEffects(state, u, 'onAllyAttackEnd', {
        attackerUnit: atk, defendingUnit: def, combat: c,
        combatDestroyed: destroyed, combatEvaded: !!c.evaded,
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
      fireDeploy(state, unit, { deployedViaSkill: true,
        deployedFromZone: 'support' });
      checkSameName(state, owner);
    } else {
      let disposition = null;
      const supportedOk = owner === c.attackerPlayer ? c.atkSupportOk : c.defSupportOk;
      if (supported && state.units[supported.id] && supportedOk) {
        unitsOf(state, owner).forEach(function (src) {
          effectsFor(state, codeOf(state, topUid(src))).forEach(function (d) {
            if (disposition || d.trigger !== 'aura' || !d.effect) return;
            if (['supportToBond', 'supportToHand', 'supportToDeckTop',
                 'supportDeploy', 'supportStackSameName', 'supportStackGrowth']
              .indexOf(d.effect.type) < 0) return;
            if (!auraTargetMatches(state, src, supported, d)) return;
            if (d.effect.onlyCritical && !c.critical) return;
            if (d.effect.unitName &&
                !cardUnitNames(state, cardOf(state, uid)).includes(d.effect.unitName)) return;
            if (d.effect.filter &&
                !cardFieldsMatch(state, src, cardOf(state, uid), d.effect.filter)) return;
            if (d.effect.flipBond &&
                state.players[owner].bonds.filter(function (b) { return b.faceUp; }).length < d.effect.flipBond) return;
            if (!conditionOk(state, src, d.condition,
                { supportCard: cardOf(state, uid), combat: c,
                  supportedUnit: supported })) return;
            disposition = { type: d.effect.type, name: d.name_zh || d.name_en,
              flipBond: d.effect.flipBond || 0,
              sourceCode: codeOf(state, topUid(src)) };
          });
        });
      }
      if (disposition) {
        queueChoice(state, {
          player: owner, kind: 'supportDisposition', optional: true,
          sourceCode: disposition.sourceCode,
          label: '[' + disposition.name + '] 可將支援卡「' + cardName(state, uid) +
            '」改放' + (disposition.type === 'supportToBond' ? '絆區' :
              disposition.type === 'supportToHand' ? '手牌' : disposition.type === 'supportDeploy' ? '登場' : disposition.type.indexOf('supportStack') === 0 ? '疊放成長' : '牌組頂') +
            '（不發動＝進退避區）',
          candidateUids: [uid], disposition: disposition.type,
          dispositionFlipBond: disposition.flipBond || 0,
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
  const endCtx = { combat: c, attackerUnit: atk, defendingUnit: def,
    combatDestroyed: destroyed, combatEvaded: !!c.evaded,
    combatCritical: !!c.critical,
    combatOpponentSupportFailed: !!c.defSupportFailed,
    combatOwnSupportFailed: !!c.atkSupportFailed,
    firstAttackThisTurn: !!c.firstAttack };
  // SUPP encouragement: support card combat-end triggers
  [['atk', atk, c.attackerPlayer], ['def', def, c.defenderPlayer]].forEach(function (triple) {
    const side = triple[0], supported = triple[1], owner = triple[2];
    const uid = c[side + 'SupportUid'];
    if (!uid || !c[side + 'SupportOk']) return;
    const defs = effectsFor(state, codeOf(state, uid)).filter(function (d) {
      return d.trigger === 'onSupportCombatEnd'; });
    if (!defs.length) return;
    const pseudo = { id: 'support-' + uid, owner, stack: [uid],
      row: supported ? supported.row : 'vanguard', tapped: false, tempPower: 0 };
    triggerEffects(state, pseudo, 'onSupportCombatEnd',
      Object.assign({}, endCtx, { supportedUnit: supported,
        combatDestroyedMc: !!(destroyed && def && def.isMC &&
          side === 'atk'),
        sourceUid: uid, sourceCode: codeOf(state, uid) }));
  });
  if (atk && state.units[atk.id] && state.phase !== 'ended') {
    if (!destroyed) triggerEffects(state, atk, 'onAttackFail', endCtx);
    triggerEffects(state, atk, 'onAttackEnd', endCtx);
  }
  if (state.phase !== 'ended') {
    unitsOf(state, c.defenderPlayer).slice().forEach(function (u) {
      triggerEffects(state, u, 'onEnemyAttackEnd', endCtx); });
    if (def && state.units[def.id]) {
      if (!destroyed) triggerEffects(state, def, 'onDefenseSurvive', endCtx);
      triggerEffects(state, def, 'onDefenseEnd', endCtx);
    if (atk && state.units[atk.id])
      triggerEffects(state, atk, 'onCombatEnd', endCtx);
    if (def && state.units[def.id] && (!atk || def.id !== atk.id))
      triggerEffects(state, def, 'onCombatEnd', endCtx);
    }
  }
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
function finishLookTop(state, choice, picked) {
  const p = choice.player, pl = state.players[p];
  const rest = (choice.revealed || []).filter(function (u) {
    return picked.indexOf(u) < 0; });
  picked.forEach(function (uid) {
    if (choice.pickDest === 'top') pl.deck.push(uid);
    else if (choice.pickDest === 'bottom') pl.deck.unshift(uid);
    else if (choice.pickDest === 'retreat') pl.retreat.push(uid);
    else if (choice.pickDest === 'deploy') {
      const unit = newUnit(state, p, uid, 'vanguard', false);
      log(state, p, '登場：' + cardName(state, uid) + '。', choice.sourceCode || null);
      queueChoice(state, {
        player: p, kind: 'moveUnit', optional: true,
        sourceCode: choice.sourceCode, deployRowChoice: true,
        label: '登場列選擇：可移動至後衛（不發動＝留在前衛）',
        candidateUnitIds: [unit.id],
      });
      fireDeploy(state, unit, { deployedViaSkill: true,
        deployedFromZone: 'deck' });
      checkSameName(state, p);
    } else if (choice.pickDest === 'stackSameName') {
      const ally = unitsOf(state, p).find(function (u) {
        return namesIntersect(unitNamesOf(state, u),
          cardUnitNames(state, cardOf(state, uid))); });
      if (ally) {
        ally.stack.push(uid);
        ally.tempPower = 0; ally.tempEffects = []; ally.tempRange = null;
        ally.tempAffinities = []; ally.usedEffects = {};
        const isCC = cardOf(state, uid).classChangeCost != null;
        if (isCC) { ally.classChangedTurnKey = onceKeyOf(state); drawCards(state, p, 1); }
        log(state, p, '「' + cardName(state, uid) + '」疊放升級。',
          codeOf(state, uid));
        noteStacked(state, ally, true, true, uid);
        fireDeploy(state, ally, { deployedClassChange: isCC,
          deployedViaSkill: true, deployedLevelUp: true });
      } else pl.retreat.push(uid);
    } else pl.hand.push(uid);
  });
  if (picked.length)
    log(state, p, choice.label + '：已選' + picked.length + '張。',
      choice.sourceCode || null);
  if (choice.restOrderChoice && choice.restDest === 'top' && rest.length > 1) {
    queueChoice(state, {
      player: p, kind: 'orderTop', optional: false,
      sourceCode: choice.sourceCode, revealed: rest, ordered: [],
      label: '依序選放回牌組頂的順序（先選＝最上方）',
      candidateUids: rest.slice(),
    });
    const q = state.pendingChoices.pop();
    state.pendingChoices.splice(1, 0, q);
  } else {
    rest.slice().reverse().forEach(function (uid) {
      if (choice.restDest === 'boundless') pl.infinite.push(uid);
      else if (choice.restDest === 'bottom') pl.deck.unshift(uid);
      else if (choice.restDest === 'top') pl.deck.push(uid);
      else pl.retreat.push(uid);
    });
  }
}
function finishDiscardAny(state, choice) {
  const p = choice.player;
  const n = choice.discarded || 0;
  if (n > 0) drawCards(state, p, n);
  const ef = choice.def && choice.def.effect;
  if (n > 0 && ef && ef.powerPerDrawn && choice.srcUnit &&
      state.units[choice.srcUnit.id]) {
    const u = choice.srcUnit;
    u.tempEffects = u.tempEffects || [];
    u.tempEffects.push({ amount: ef.powerPerDrawn * n,
      expiresAfterPlayer: state.active });
    log(state, p, '戰鬥力+' + (ef.powerPerDrawn * n) + '。',
      choice.sourceCode || null);
  }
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
    // bothDraw 標記（bothDiscardThenDraw 的雙方抽牌）非真正選擇：
    // 按「不發動」也照常結算抽牌，不可卡住。
    const isBothDrawMarker = choice.kind === 'optionalEffect' && choice.def &&
      choice.def.effect && choice.def.effect.type === 'bothDraw';
    if (!choice.optional && !isBothDrawMarker)
      return err('此選擇不可取消，必須選1個');
    if (isBothDrawMarker) {
      applyEffect(state, choice.srcUnit, choice.def, choice.ctx || {});
    }
    if (choice.kind === 'deployOrStack') {
      const uid = choice.candidateUids[0];
      const hi = pl.hand.indexOf(uid);
      if (hi >= 0) {
        pl.hand.splice(hi, 1);
        const unit = newUnit(state, p, uid,
          choice.row === 'rearguard' ? 'rearguard' : 'vanguard', false);
        log(state, p, '手牌卡登場：' + cardName(state, uid), choice.sourceCode);
        if (!choice.row) queueChoice(state, {
          player: p, kind: 'moveUnit', optional: true,
          sourceCode: choice.sourceCode, deployRowChoice: true,
          label: '登場列選擇：可移動至後衛（不發動＝留在前衛）',
          candidateUnitIds: [unit.id],
        });
        fireDeploy(state, unit, { deployedViaSkill: true,
          deployedFromZone: 'hand' });
        checkSameName(state, p);
      }
    }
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
    if (choice.kind === 'lookTopPick') {
      finishLookTop(state, choice, choice.picked || []);
    }
    if (choice.kind === 'discardAnyThen') {
      finishDiscardAny(state, choice);
    }
    if (choice.kind === 'deployOrHandChoice') {
      const uid = choice.candidateUids[0];
      const i = pl.retreat.indexOf(uid);
      if (i >= 0) pl.retreat.splice(i, 1);
      pl.hand.push(uid);
      log(state, p, '「' + cardName(state, uid) + '」加入手牌。', codeOf(state, uid));
    }
    if (choice.kind === 'optionalEffect' && choice.elseEffect) {
      applyEffect(state, choice.srcUnit,
        { name_zh: choice.elseDef.name_zh, name_en: choice.elseDef.name_en,
          target: choice.elseTarget || null,
          targetFilter: choice.elseTargetFilter || null,
          effect: choice.elseEffect }, {});
    }
    if (choice.kind === 'discardHandMulti' && choice.elseEffect) {
      applyEffect(state, choice.srcUnit,
        { name_zh: choice.def.name_zh, name_en: choice.def.name_en,
          target: choice.elseTarget || null,
          targetFilter: choice.elseTargetFilter || null,
          effect: choice.elseEffect }, {});
    }
    if (choice.kind === 'optionalEffect' && choice.revealHandUids) {
      choice.revealHandUids.slice().reverse().forEach(function (uid) {
        pl.deck.push(uid); });
    }
    if (choice.kind === 'optionalEffect' && choice.revealRetreatUids) {
      choice.revealRetreatUids.slice().reverse().forEach(function (uid) {
        state.players[choice.revealWho].deck.push(uid); });
    }
    if (choice.kind === 'bottomDeployOrStack') {
      const uid = choice.candidateUids[0];
      const i = pl.deck.indexOf(uid);
      if (i >= 0) pl.deck.splice(i, 1);
      choice.srcUnit.stack.unshift(uid);
      choice.srcUnit.classChanged = true;
      log(state, p, '「' + cardName(state, uid) + '」疊放於單位下。', codeOf(state, uid));
      const mc = unitsOf(state, p).find(function (u) { return u.isMC; });
      if (mc && namesIntersect(cardUnitNames(state, cardOf(state, uid)), unitNamesOf(state, mc))) {
        unitsOf(state, p).slice().forEach(function (u) {
          destroyUnit(state, u, choice.srcUnit, false, 1, true);
        });
      }
    }
    if (choice.kind === 'deployOrStackChoice') {
      const uid = choice.candidateUids[0];
      const ally = unitsOf(state, p).find(function (u) {
        return namesIntersect(unitNamesOf(state, u),
          cardUnitNames(state, cardOf(state, uid))); });
      if (ally) {
        const i = pl.retreat.indexOf(uid);
        if (i >= 0) pl.retreat.splice(i, 1);
        ally.stack.push(uid);
        ally.tempPower = 0; ally.tempEffects = []; ally.tempRange = null;
        ally.tempAffinities = []; ally.usedEffects = {};
        const isCC = cardOf(state, uid).classChangeCost != null;
        if (isCC) { ally.classChangedTurnKey = onceKeyOf(state); drawCards(state, p, 1); }
        log(state, p, '「' + cardName(state, uid) + '」疊放升級。', codeOf(state, uid));
        triggerEffects(state, ally, 'onDeploy', { deployedClassChange: isCC });
        triggerAllyDeploy(state, ally, isCC);
      } else {
        const i = pl.retreat.indexOf(uid);
        if (i >= 0) pl.retreat.splice(i, 1);
        pl.hand.push(uid);
      }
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
        const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action, choice.def);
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
      applyEffect(state, choice.srcUnit, choice.def,
          Object.assign({}, ctx, state._lastCostCtx || {}));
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
        cannotBeMovedAura(state, unit, p)) {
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
          const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action, choice.def);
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
          const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action, choice.def);
          if (costErr) return err(costErr);
        }
        applyEffect(state, choice.srcUnit, choice.def,
          Object.assign({}, ctx, state._lastCostCtx || {}));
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
      noteHandToRetreat(state, p, [action.uid], choice.effectOwner != null
        ? { owner: choice.effectOwner, name: choice.effectName,
            trigger: choice.effectTrigger } : null);
    } else if (choice.kind === 'handToBond') {
      const i = pl.hand.indexOf(action.uid);
      if (i < 0) return err('選擇的卡已不在手牌');
      pl.hand.splice(i, 1); pl.bonds.push({ uid: action.uid, faceUp: true });
      log(state, p, choice.label + '：「' + cardName(state, action.uid) + '」放絆區（絆共' + pl.bonds.length + '）。', choice.sourceCode || null);
      noteBondPlaced(state, p, action.uid, true, choice.effectOwner != null);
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
          const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action, choice.def);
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
          const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action, choice.def);
          if (costErr) return err(costErr);
        }
        applyEffect(state, choice.srcUnit, choice.def,
          Object.assign({}, ctx, state._lastCostCtx || {}));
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
      noteOrbDestroyed(state, orbOwner);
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
    if (choice.dispositionFlipBond) {
      const pool = state.players[p].bonds.filter(function (b) { return b.faceUp; });
      if (pool.length < choice.dispositionFlipBond) {
        state.players[p].retreat.push(uid2);
        log(state, p, choice.label + '：表側絆不足，支援卡進退避區。', codeOf(state, uid2));
        return ok();
      }
      pool.slice(0, choice.dispositionFlipBond).forEach(function (b) { b.faceUp = false; });
    }
    if (choice.disposition === 'supportToBond')
      state.players[p].bonds.push({ uid: uid2, faceUp: true });
    else if (choice.disposition === 'supportToHand') state.players[p].hand.push(uid2);
    else if (choice.disposition === 'supportDeploy') {
      const unit = newUnit(state, p, uid2, 'vanguard', false);
      queueChoice(state, {
        player: p, kind: 'moveUnit', optional: true,
        sourceCode: codeOf(state, uid2), deployRowChoice: true,
        label: '支援卡登場列選擇：可移動至後衛（不發動＝留在前衛）',
        candidateUnitIds: [unit.id],
      });
      fireDeploy(state, unit, { deployedViaSkill: true,
        deployedFromZone: 'support' });
      checkSameName(state, p);
    } else if (choice.disposition === 'supportStackGrowth') {
      const names = cardUnitNames(state, cardOf(state, uid2));
      const ally = unitsOf(state, p).find(function (u) {
        return namesIntersect(unitNamesOf(state, u), names); });
      if (ally) {
        ally.stack.unshift(uid2);
        noteStacked(state, ally, false, true, uid2);
        log(state, p, choice.label + '：疊放於' + unitName(state, ally) + '下方 Growth。', codeOf(state, uid2));
      } else state.players[p].retreat.push(uid2);
    } else if (choice.disposition === 'supportStackSameName') {
      const names = cardUnitNames(state, cardOf(state, uid2));
      const ally = unitsOf(state, p).find(function (u) {
        return namesIntersect(unitNamesOf(state, u), names); });
      if (ally) {
        ally.stack.unshift(uid2);
        ally.classChanged = true;
        noteStacked(state, ally, false, true, uid2);
        log(state, p, choice.label + '：疊放於' + unitName(state, ally) + '下方 Growth。', codeOf(state, uid2));
      } else state.players[p].retreat.push(uid2);
    } else state.players[p].deck.unshift(uid2);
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
    noteHandToRetreat(state, p, [action.uid], choice.effectOwner != null
      ? { owner: choice.effectOwner, name: choice.effectName,
          trigger: choice.effectTrigger } : null);
    if (choice.remaining > 1 && pl.hand.length) {
      queueChoice(state, {
        player: p, kind: 'discardHandMulti', optional: false,
        sourceCode: choice.sourceCode, remaining: choice.remaining - 1,
        label: choice.label, candidateUids: pl.hand.slice(),
        effectOwner: choice.effectOwner, effectName: choice.effectName,
        effectTrigger: choice.effectTrigger,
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
    noteHandToRetreat(state, p, [action.uid], choice.effectOwner != null
      ? { owner: choice.effectOwner, name: choice.effectName,
          trigger: choice.effectTrigger } : null);
    if (choice.combat) choice.combat.endDeploySupport = choice.endDeploySupport;
    log(state, p, choice.label + '：棄「' + cardName(state, action.uid) + '」。', choice.sourceCode || null);
  } else if (choice.kind === 'bondToRetreatChoice') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的絆不在合法候選中');
    const i = pl.bonds.findIndex(function (b) { return b.uid === action.uid; });
    if (i < 0) return err('選擇的絆已不在絆區');
    pl.bonds.splice(i, 1); pl.retreat.push(action.uid);
    log(state, p, choice.label + '：絆「' + cardName(state, action.uid) + '」送退避區。',
      choice.sourceCode || null);
    if (choice.remaining > 1 && pl.bonds.length) {
      queueChoice(state, {
        player: p, kind: 'bondToRetreatChoice', optional: false,
        sourceCode: choice.sourceCode, remaining: choice.remaining - 1,
        label: choice.label,
        candidateUids: pl.bonds.map(function (b) { return b.uid; }),
      });
      const q = state.pendingChoices.pop();
      state.pendingChoices.splice(1, 0, q);
    }
  } else if (choice.kind === 'sacrificeChoice') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    const hi = pl.hand.indexOf(action.uid);
    const bi = pl.bonds.findIndex(function (b) { return b.uid === action.uid; });
    const oi = pl.orbs.findIndex(function (o) { return orbUid(o) === action.uid; });
    if (hi >= 0) pl.hand.splice(hi, 1);
    else if (bi >= 0) pl.bonds.splice(bi, 1);
    else if (oi >= 0) pl.orbs.splice(oi, 1);
    else return err('選擇的卡已不在手牌/絆/寶玉');
    pl.retreat.push(action.uid);
    log(state, p, choice.label + '：送退避區。', choice.sourceCode || null);
  } else if (choice.kind === 'handToBondFaceDownChoice') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    const i = pl.hand.indexOf(action.uid);
    if (i < 0) return err('選擇的卡已不在手牌');
    pl.hand.splice(i, 1); pl.bonds.push({ uid: action.uid, faceUp: false });
    log(state, p, choice.label + '：手牌裏側放絆區。', choice.sourceCode || null);
  } else if (choice.kind === 'lookTopPick') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    const picked = (choice.picked || []).concat([action.uid]);
    const remaining = choice.candidateUids.filter(function (u) {
      return picked.indexOf(u) < 0; });
    if (picked.length < choice.pickMax && remaining.length) {
      requeueAccumulatedChoice(state, choice, {
        candidateUids: remaining, picked,
        optional: !choice.pickExact || picked.length >= choice.pickExact,
        label: (choice.baseLabel || choice.label) + '（已選' + picked.length + '）',
        baseLabel: choice.baseLabel || choice.label,
      });
    } else finishLookTop(state, choice, picked);
  } else if (choice.kind === 'orderTop') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    const ordered = (choice.ordered || []).concat([action.uid]);
    const remaining = choice.candidateUids.filter(function (u) {
      return ordered.indexOf(u) < 0; });
    if (remaining.length) {
      requeueAccumulatedChoice(state, choice, {
        candidateUids: remaining, ordered,
        label: (choice.baseLabel || choice.label) + '（已排' + ordered.length + '）',
        baseLabel: choice.baseLabel || choice.label,
      });
    } else {
      // ordered[0] = topmost; deck top is array end
      ordered.slice().reverse().forEach(function (uid) { pl.deck.push(uid); });
      log(state, p, choice.label + '：放回牌組頂。', choice.sourceCode || null);
    }
  } else if (choice.kind === 'guessCard') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('猜測不在合法候選中');
    const guessedYes = action.uid === '是' || action.uid === '奇數';
    const correct = guessedYes === !!choice.truth;
    const src = choice.srcUnit;
    log(state, p, choice.label + '：猜「' + action.uid + '」，' +
      (correct ? '猜對' : '猜錯') + '（公開：' +
      cardName(state, choice.guessUid) + '）。', codeOf(state, choice.guessUid));
    if (!correct && choice.thenEffect && src)
      applyEffect(state, src,
        { name_zh: choice.def.name_zh, name_en: choice.def.name_en,
          effect: choice.thenEffect }, {});
  } else if (choice.kind === 'chooseAffinity') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的屬性不在合法候選中');
    const src = choice.srcUnit;
    const owner2 = src.owner;
    const targets = unitsOf(state, owner2).filter(function (u) {
      return choice.target !== 'otherAllies' || u.id !== src.id; });
    targets.forEach(function (u) {
      u.tempAffinities = u.tempAffinities || [];
      u.tempAffinities.push({ affinity: action.uid,
        expiresAfterPlayer: state.active });
      if (choice.range) {
        u.tempRange = choice.range;
        u.tempRangeExpiresAfterPlayer = state.active;
      }
    });
    log(state, p, choice.label + '：選' + action.uid + '。', choice.sourceCode || null);
  } else if (choice.kind === 'discardAnyThen') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    const i = pl.hand.indexOf(action.uid);
    if (i < 0) return err('選擇的卡已不在手牌');
    pl.hand.splice(i, 1); pl.retreat.push(action.uid);
    const discarded = (choice.discarded || 0) + 1;
    const remaining = choice.candidateUids.filter(function (u) {
      return u !== action.uid && pl.hand.includes(u); });
    log(state, p, choice.label + '：棄「' + cardName(state, action.uid) + '」。',
      choice.sourceCode || null);
    if (remaining.length) {
      requeueAccumulatedChoice(state, choice, {
        candidateUids: remaining, discarded,
        label: (choice.baseLabel || choice.label) + '（已棄' + discarded + '）',
        baseLabel: choice.baseLabel || choice.label,
      });
    } else finishDiscardAny(state, Object.assign({}, choice, { discarded }));
  } else if (choice.kind === 'descendingOrb') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    const oppP = 1 - p;
    log(state, p, '公開寶玉「' + cardName(state, action.uid) + '」。', codeOf(state, action.uid));
    if ((cardOf(state, action.uid).deployCost || 0) >= 3) {
      const oi = state.players[oppP].orbs.findIndex(function (o) {
        return orbUid(o) === action.uid; });
      if (oi >= 0) {
        state.players[oppP].orbs.splice(oi, 1);
        state.players[oppP].hand.push(action.uid);
        noteOrbDestroyed(state, oppP);
        log(state, p, '寶玉破壞，加入對手手牌。', codeOf(state, action.uid));
      }
      // 3) opponent hand random to retreat; same name as MC -> destroy MC
      const hand = state.players[oppP].hand;
      if (hand.length) {
        const idx = Math.floor((state._rng ? state._rng() : Math.random()) * hand.length);
        const uid = hand.splice(idx, 1)[0];
        state.players[oppP].retreat.push(uid);
        log(state, p, '對手手牌「' + cardName(state, uid) + '」送至退避區。', codeOf(state, uid));
        const mc = unitsOf(state, oppP).find(function (u) { return u.isMC; });
        if (mc && namesIntersect(cardUnitNames(state, cardOf(state, uid)), unitNamesOf(state, mc))) {
          destroyUnit(state, mc, choice.srcUnit, false, 1, true);
        }
      }
    }
  } else if (choice.kind === 'opponentChooseDeploy') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    const ownerP = 1 - p;
    choice.candidateUids.forEach(function (uid) {
      if (uid === action.uid) return;
      const i = state.players[ownerP].retreat.indexOf(uid);
      if (i >= 0) state.players[ownerP].retreat.splice(i, 1);
      state.players[ownerP].infinite.push(uid);
      log(state, p, '「' + cardName(state, uid) + '」送至無限區。', codeOf(state, uid));
    });
    applyEffect(state, choice.srcUnit,
      { name_zh: choice.def.name_zh, name_en: choice.def.name_en,
        target: 'chooseRetreatCard', effect: { type: 'deployChosen' } },
      { chosenUid: action.uid, chosenUids: [action.uid] });
  } else if (choice.kind === 'bottomDeployOrStack') {
    const uid = choice.candidateUids[0];
    const i = pl.deck.indexOf(uid);
    if (i >= 0) pl.deck.splice(i, 1);
    applyEffect(state, choice.srcUnit,
      { name_zh: choice.def.name_zh, name_en: choice.def.name_en,
        target: 'chooseRetreatCard', effect: { type: 'deployChosen' } },
      { chosenUid: uid, chosenUids: [uid] });
  } else if (choice.kind === 'deployOrHandChoice' ||
             choice.kind === 'deployOrStackChoice') {
    const uid = choice.candidateUids[0];
    const src = choice.srcUnit;
    applyEffect(state, src,
      { name_zh: choice.def.name_zh, name_en: choice.def.name_en,
        target: 'chooseRetreatCard', effect: { type: 'deployChosen' } },
      { chosenUid: uid, chosenUids: [uid] });
  } else if (choice.kind === 'chooseMcTop') {
    if (!choice.candidateUids || !choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    const mc = state.units[choice.mcUnitId];
    if (mc) {
      mc.stack = mc.stack.filter(function (u) { return u !== action.uid; });
      mc.stack.push(action.uid);
      log(state, p, choice.label + '：「' + cardName(state, action.uid) + '」。',
        codeOf(state, action.uid));
    }
    } else if (choice.kind === 'recoverAndStack') {
      const plx = state.players[choice.player];
      const mc = state.units[choice.mcId];
      const i = plx.retreat.indexOf(action.uid);
      if (i >= 0) {
        plx.retreat.splice(i, 1);
        plx.hand.push(action.uid);
        const rest = choice.candidateCardUids.filter(function (uid) {
          return uid !== action.uid && plx.retreat.includes(uid); });
        if (mc && rest.length) {
          const uid2 = rest[0];
          plx.retreat.splice(plx.retreat.indexOf(uid2), 1);
          mc.stack.unshift(uid2);
          mc.classChanged = true;
          noteStacked(state, mc, false, true, uid2);
        }
      }
    } else if (choice.kind === 'supportHandOrDeploy') {
      const plx = state.players[choice.player];
      if (state.combat) {
        state.combat.supportToHand = state.combat.supportToHand || {};
        if (accept) state.combat.supportToHand[choice.player] = true;
        else {
          state.combat.endDeploySupport = { player: choice.player,
            uid: choice.uid, row: null };
        }
      }
    } else if (choice.kind === 'destroyEnemyOrOrb') {
      if (action.unitId && state.units[action.unitId])
        destroyUnit(state, state.units[action.unitId], null, false, 1,
          true);
      else if (action.uid) {
        const opp = state.players[1 - choice.player];
        const i = opp.orbs.indexOf(action.uid);
        if (i >= 0) {
          opp.orbs.splice(i, 1);
          opp.hand.push(action.uid);
          fireOrbDestroyed(state, 1 - choice.player,
            { orbByAttack: false });
        }
      }
    } else if (choice.kind === 'tapChosenAllies') {
      if (accept && action.unitId && state.units[action.unitId]) {
        const u = state.units[action.unitId];
        if (!u.tapped) {
          u.tapped = true;
          noteTapped(state, u);
          choice.tappedCount = (choice.tappedCount || 0) + 1;
        }
        const remaining = choice.candidateUnitIds.filter(function (id) {
          return state.units[id] && !state.units[id].tapped; });
        if (remaining.length)
          queueChoice(state, Object.assign({}, choice,
            { candidateUnitIds: remaining }));
        else if (choice.tappedCount)
          for (let i = 0; i < choice.tappedCount; i++)
            queueChoice(state, { player: choice.player,
              kind: 'chooseTarget', optional: false,
              sourceCode: choice.sourceCode,
              label: '破壞 1 名非主人公敵方（' + (i + 1) + '/' +
                choice.tappedCount + '）',
              candidateUnitIds: unitsOf(state, 1 - choice.player)
                .filter(function (x) { return !x.isMC; })
                .map(function (x) { return x.id; }),
              onChoose: { effect: { type: 'destroyTarget' },
                srcUnitId: null, name_en: null, trigger: null } });
      } else if (choice.tappedCount) {
        for (let i = 0; i < choice.tappedCount; i++)
          queueChoice(state, { player: choice.player,
            kind: 'chooseTarget', optional: false,
            sourceCode: choice.sourceCode,
            label: '破壞 1 名非主人公敵方（' + (i + 1) + '/' +
              choice.tappedCount + '）',
            candidateUnitIds: unitsOf(state, 1 - choice.player)
              .filter(function (x) { return !x.isMC; })
              .map(function (x) { return x.id; }),
            onChoose: { effect: { type: 'destroyTarget' },
              srcUnitId: null, name_en: null, trigger: null } });
      }
    } else if (choice.kind === 'lookOpponentTop') {
      const opp = state.players[1 - choice.player];
      choice.uids.forEach(function (uid) {
        if (uid === action.uid) opp.deck.push(uid);
        else opp.retreat.push(uid);
      });
    } else if (choice.kind === 'revealHandToBond') {
      const plx = state.players[choice.player];
      if (accept && action.uid && plx.hand.includes(action.uid)) {
        plx.hand.splice(plx.hand.indexOf(action.uid), 1);
        plx.bonds.push({ uid: action.uid, faceUp: false });
        noteBondPlaced(state, choice.player, action.uid, false);
        choice.chosenUids = (choice.chosenUids || []).concat(action.uid);
        if (choice.chosenUids.length < (choice.upTo || 3) &&
            plx.hand.length)
          queueChoice(state, Object.assign({}, choice, {
            candidateCardUids: plx.hand.slice() }));
      }
    } else if (choice.kind === 'revealTopBond') {
      const plx = state.players[choice.player];
      if (accept) {
        plx.bonds.push({ uid: choice.uid, faceUp: true });
        noteBondPlaced(state, choice.player, choice.uid, true);
      } else plx.retreat.push(choice.uid);
    } else if (choice.kind === 'revealTopDeploy') {
      const plx = state.players[choice.player];
      if (accept) {
        const unit = newUnit(state, choice.player, choice.uid,
          'vanguard', false);
        queueChoice(state, { player: choice.player, kind: 'moveUnit',
          optional: true, deployRowChoice: true,
          sourceCode: choice.sourceCode,
          label: '登場列選擇：可移動至後衛（不發動＝留在前衛）',
          candidateUnitIds: [unit.id] });
        fireDeploy(state, unit, { deployedViaSkill: true,
          deployedFromZone: 'deck' });
        checkSameName(state, choice.player);
      } else plx.retreat.push(choice.uid);
    } else if (choice.kind === 'handToBondOrBondToHand') {
      const plx = state.players[choice.player];
      if (accept && action.uid && plx.hand.includes(action.uid)) {
        plx.hand.splice(plx.hand.indexOf(action.uid), 1);
        plx.bonds.push({ uid: action.uid, faceUp: true });
        noteBondPlaced(state, choice.player, action.uid, true);
      } else if (plx.bonds.length) {
        queueChoice(state, { player: choice.player, kind: 'bondToHand',
          optional: false, sourceCode: choice.sourceCode,
          label: '選 1 張絆卡加入手牌',
          candidateCardUids: plx.bonds.map(function (b) { return b.uid; }) });
      }
    } else if (choice.kind === 'bondToHand') {
      const plx = state.players[choice.player];
      const i = plx.bonds.findIndex(function (b) {
        return b.uid === action.uid; });
      if (i >= 0) {
        plx.bonds.splice(i, 1);
        plx.hand.push(action.uid);
      }
    } else if (choice.kind === 'supportReplaceHand') {
    const c = state.pendingCombat;
    if (!choice.candidateUids.includes(action.uid))
      return err('選擇的卡不在合法候選中');
    const hi = pl.hand.indexOf(action.uid);
    if (hi < 0 || !c) return err('手牌中沒有這張卡');
    pl.hand.splice(hi, 1);
    pl.hand.push(choice.oldUid);
    pl.support = action.uid;
    c[choice.side + 'SupportUid'] = action.uid;
    log(state, p, '支援卡改為手牌中的卡（原支援卡加入手牌）。', choice.sourceCode);
  } else if (choice.kind === 'deployOrStack') {
    const uid = choice.candidateUids[0];
    const ally = unitsOf(state, p).find(function (u) {
      return unitNamesOf(state, u).includes(choice.unitName); });
    const hi = pl.hand.indexOf(uid);
    if (ally && hi >= 0) {
      pl.hand.splice(hi, 1);
      ally.stack.push(uid);
      ally.tempPower = 0; ally.tempEffects = []; ally.tempRange = null;
      ally.tempAffinities = []; ally.usedEffects = {};
      log(state, p, '疊放轉職：' + cardName(state, uid), choice.sourceCode);
      drawCards(state, p, 1);
      noteStacked(state, ally, true, true, uid);
      fireDeploy(state, ally, { deployedClassChange: true,
        deployedViaSkill: true, deployedLevelUp: true });
    }
  } else if (choice.kind === 'revealHandSupport') {
    if (action.uid && pl.hand.includes(action.uid)) {
      noteReveal(state, p, [action.uid]);
      const val = num(cardOf(state, action.uid).support);
      if (choice.combat) {
        if (choice.supportSide === 'attack') choice.combat.atkSupportBonus = val;
        else choice.combat.defSupportBonus = val;
      }
      log(state, p, '公開手牌「' + cardName(state, action.uid) +
        '」，支援力變為 ' + val + '。', choice.sourceCode || null);
    }
  } else if (choice.kind === 'chooseAreaDestroyNonMc') {
    const row = action.uid === 'back' ? 'rearguard' : 'vanguard';
    unitsOf(state, 1 - p).filter(function (u) {
      return u.row === row && !u.isMC; }).slice()
      .forEach(function (u) { destroyUnit(state, u, choice.srcUnit, false, 1, true); });
  } else if (choice.kind === 'deployBeneathChoice') {
    if (action.uid) {
      const src = state.units[choice.srcUnitId];
      if (src && src.stack.includes(action.uid)) {
        const card = cardOf(state, action.uid);
        const cost = deployCostOf(state, p, card);
        if (cost != null && state.deployedCost + cost <= pl.bonds.length &&
            bondRequirementOk(state, p, card)) {
          src.stack.splice(src.stack.indexOf(action.uid), 1);
          state.deployedCost += cost;
          const unit = { id: 'u' + (state.nextUnitId++), owner: p,
            stack: [action.uid], row: 'vanguard', tapped: false,
            tempPower: 0, isMC: false };
          state.units[unit.id] = unit;
          log(state, p, '疊下卡「' + cardName(state, action.uid) + '」登場。',
            choice.sourceCode || null);
          queueChoice(state, { player: p, kind: 'moveUnit', optional: true,
            sourceCode: choice.sourceCode, deployRowChoice: true,
            label: '可移動至後衛（不發動＝前衛）',
            candidateUnitIds: [unit.id] });
          fireDeploy(state, unit, { deployedFromZone: 'stack' });
          checkSameName(state, p);
        } else log(state, p, '費用或絆象徵不足，無法登場疊下卡。',
          choice.sourceCode || null);
      }
    }
  } else if (choice.kind === 'stackSameNameChoice') {
    if (action.uid) {
      const ally = state.units[choice.allyId];
      const i = pl.retreat.indexOf(action.uid);
      if (ally && i >= 0) {
        pl.retreat.splice(i, 1);
        if (choice.stackUnder) ally.stack.unshift(action.uid);
        else ally.stack.push(action.uid);
        noteStacked(state, ally, !choice.stackUnder, true, action.uid);
        log(state, p, '「' + cardName(state, action.uid) + '」疊放於「' +
          unitName(state, ally) + '」。', choice.sourceCode || null);
      }
    }
  } else if (choice.kind === 'destroyOrbInsteadChoice') {
    const unit = state.units[choice.unitId];
    if (action.uid && unit) {
      const i = pl.orbs.findIndex(function (o) { return orbUid(o) === action.uid; });
      if (i >= 0) {
        pl.hand.push(orbUid(pl.orbs.splice(i, 1)[0]));
        noteOrbDestroyed(state, p);
        log(state, p, unitName(state, unit) + ' 改為破壞寶玉，未被破壞。',
          choice.sourceCode || null);
        fireOrbDestroyed(state, p, { orbByAttack: false });
      }
    } else if (unit) {
      // decline: destroy normally, bypass orb-instead by temp flag
      unit._orbInsteadDeclined = true;
      const killer = choice.killerId ? state.units[choice.killerId] : null;
      // temporarily remove aura by marking; destroyUnit checks flag below
      destroyUnit(state, unit, killer, false, 1, !!killer ? false : true);
    }
  } else if (choice.kind === 'mcTransferChoice') {
    const mc = state.units[choice.mcId];
    if (action.uid && mc && pl.hand.includes(action.uid) &&
        !state._mcTransferUsed) {
      state._mcTransferUsed = true; state._pendingMcDefeat = null;
      pl.hand.splice(pl.hand.indexOf(action.uid), 1);
      const unit = { id: 'u' + (state.nextUnitId++), owner: p,
        stack: [action.uid], row: mc.row, tapped: false, tempPower: 0,
        isMC: true };
      // other allies to retreat (including old MC stack)
      unitsOf(state, p).slice().forEach(function (u) {
        u.stack.forEach(function (uid) { pl.retreat.push(uid); });
        delete state.units[u.id]; });
      state.units[unit.id] = unit;
      log(state, p, '「' + cardName(state, action.uid) +
        '」登場並轉移主人公，其他味方退避。', choice.sourceCode || null);
      fireDeploy(state, unit, { deployedFromZone: 'hand' });
    } else if (mc) {
      mc.stack.forEach(function (uid) { pl.retreat.push(uid); });
      delete state.units[mc.id];
      state.winner = 1 - p; state.phase = 'ended';
      log(state, p, '寶玉0時主人公被擊破——敗北。', choice.sourceCode || null);
    }
  } else if (choice.kind === 'supportReplaceHand2') {
    // alias handled by supportReplaceHand
  } else if (choice.kind === 'optionalEffect') {
    // action.uid/unitId 非空表示發動（UI 送 {uid:'activate'} 或目標）；費用選擇隨 action 傳入。
    const costErr = validateAndPayCost(state, choice.srcUnit, choice.def.cost, action, choice.def);
    if (costErr) return err(costErr);
    if (choice.revealHandUids) {
      choice.revealHandUids.forEach(function (uid) { pl.hand.push(uid); });
      log(state, p, choice.label + '：加入手牌。', choice.sourceCode || null);
    }
    if (choice.revealRetreatUids) {
      choice.revealRetreatUids.forEach(function (uid) {
        state.players[choice.revealWho].retreat.push(uid); });
      log(state, p, choice.label + '：送至退避區。', choice.sourceCode || null);
    }
    log(state, p, '發動[' + (choice.def.name_zh || choice.def.name_en || '效果') + ']。', choice.sourceCode || null);
    applyEffect(state, choice.srcUnit, choice.def,
      Object.assign({}, choice.ctx, state._lastCostCtx || {}));
  } else {
    return err('未知的待選類型 ' + choice.kind);
  }
  state.pendingChoices.shift();
  syncPendingChoice(state);
  if (!state.pendingChoice && state.pendingCombat &&
      state.pendingCombat.stage === 'intercept')
    continueCombatSupport(state);
  else if (!state.pendingChoice && state.pendingCombat &&
      state.pendingCombat.stage === 'supportPlaced')
    finishCombatSupport(state);
  if (!state.pendingChoice && state._pendingBondPhaseEnd != null && state.phase === 'bond') {
    const bp = state._pendingBondPhaseEnd; state._pendingBondPhaseEnd = null;
    if (state._secondPhase && state._secondPhase.player === bp && state._secondPhase.bondOnly) {
      state._secondPhase = null; state.bondPlaced = false; state.phase = 'bond';
      log(state, bp, '第二次絆階段。');
    } else {
      state.bondPlaced = true; state.phase = 'deploy';
      state._deployPhaseEndDone = false;
      log(state, bp, '出撃階段（可用費用上限＝絆' + state.players[bp].bonds.length + '）。');
    }
  }
  if (!state.pendingChoice && state._pendingDeployPhaseEnd != null && state.phase === 'deploy') {
    const dp = state._pendingDeployPhaseEnd; state._pendingDeployPhaseEnd = null;
    dispatch(state, { type: 'endDeploy', player: dp });
  }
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
  if (atk.cannotAttackExpiresAfterPlayer != null) return [];
  if (state.turn === 1 && atk.owner === state.firstPlayer) return []; // 先攻第一回合禁攻
  if (cannotAttackAura(state, atk, null) &&
      auraAppliesTo(state, atk, 'cannotAttack', null)) return [];
  return unitsOf(state, 1 - atk.owner).filter(function (d) {
    return (rangeIncludes(effectiveRange(state, atk), attackDistance(atk, d)) ||
      (canAttackBackLineAura(state, atk, d))) &&
      !cannotBeAttacked(state, d, atk) &&
      !cannotAttackAura(state, atk, d) &&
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
  listActivateSkills, listBondSkills, listCritEvadeAltCosts,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.FEC_Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
