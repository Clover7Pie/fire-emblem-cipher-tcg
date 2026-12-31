/* Heuristic AI. Works in browser (window.FEC_AI) and Node.
   Strategy notes (phase 3 tuning, measured with data-src/simulate.js):
   - Attacks are chosen by expected value: P(destroy) x target value.
     Breaking an orb feeds the defender a card, so early orb hits are worth
     less than destroying a real unit; orb value rises sharply as orbs fall.
     (The old "always hit the MC" scoring turned games into a 3-4 turn race
     decided by who attacks first.)
   - The MC hides in the rearguard behind a vanguard shield when it has no
     good attack; it only returns to the vanguard when orbs are healthy and
     the enemy board is thin. A range-1 MC in the rearguard cannot attack,
     which is fine: at 40 power it is usually the weakest attacker anyway.
   - Evade/critical duplicates are a resource: do not burn one to save an
     early orb (taking the hit gains a card), save them for low orbs,
     valuable units, or when duplicates are in excess.
   - Deploy/bond choices follow the bond curve and preserve hand size for
     evade/critical instead of emptying the hand onto the board. */
(function (global) {
'use strict';
const E = (typeof module !== 'undefined' && module.exports) ? require('./engine.js') : global.FEC_Engine;

function num(v) { return (typeof v === 'number' && isFinite(v)) ? v : 0; } // X 數值（null）以 0 計
function cardValue(c) { return num(c.attack) + num(c.support) * 0.3 + num(c.deployCost) * 4; }
function rangeOf(c) { return String((c && c.range) || '1'); }
function canHitRear(c) { const r = rangeOf(c); return r === '1-2' || r === '2' || r === '1-3' || r === '2-3' || r === '3'; }

/* P(attacker destroys defender) from base-power difference, before support
   flips. Support averages ~17 with wide variance and ties destroy, so the
   curve is shifted in the attacker's favour. */
function destroyProb(diff) {
  const pts = [[-40, 0.02], [-30, 0.07], [-20, 0.18], [-10, 0.35], [0, 0.55], [10, 0.72], [20, 0.88], [30, 0.95], [40, 0.98]];
  if (diff <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (diff <= pts[i][0]) {
      const a = pts[i - 1], b = pts[i];
      return a[1] + (b[1] - a[1]) * (diff - a[0]) / (b[0] - a[0]);
    }
  }
  return 0.98;
}

/* Value of destroying this defender (or breaking one orb, for the MC). */
function targetValue(state, p, def) {
  const c = E.topCard(state, def);
  if (def.isMC) {
    const orbs = state.players[1 - p].orbs.length;
    if (orbs <= 0) return 10000; // lethal
    const orbValue = [0, 160, 110, 80, 65, 55][Math.min(orbs, 5)];
    return orbValue - 15; // broken orb joins defender's hand: feeding a card
  }
  let v = 25 + num(c.deployCost) * 22 + num(c.attack) * 0.45;
  if (canHitRear(c)) v += 8; // ranged units threaten a hidden MC
  // Killing the sole vanguard shield exposes a rearguard MC to range-1 units
  // (forced march) and to every attacker generally.
  const enemy = E.unitsOf(state, 1 - p);
  const enemyMc = enemy.find(function (u) { return u.isMC; });
  if (def.row === 'vanguard' && enemyMc && enemyMc.row === 'rearguard' &&
      enemy.filter(function (u) { return u.row === 'vanguard'; }).length === 1) v += 35;
  return v;
}

/* Expected value of atk attacking def right now (before support flips). */
function attackScore(state, p, atk, def) {
  const ap = E.unitPower(state, atk), dp = E.unitPower(state, def);
  const prob = destroyProb(ap - dp);
  const value = targetValue(state, p, def);
  let score = prob * value;
  // Critical option: with a duplicate in hand, a failed roll can often be
  // converted after seeing supports (snapshot bonus = current power).
  if (prob < 0.9 && ap > 0 && E.duplicatesInHand(state, p, atk).length) {
    const critProb = destroyProb(ap + ap - dp);
    score += Math.max(0, (critProb - prob) * value - 25) * 0.8;
  }
  score -= ap * 0.12; // prefer the weakest sufficient attacker
  return { score, prob, value };
}
function bestAttackFor(state, p, atk) {
  let best = null;
  E.legalAttackTargets(state, atk.id).forEach(function (tid) {
    const def = state.units[tid];
    if (!def) return;
    const s = attackScore(state, p, atk, def);
    if (!best || s.score > best.score) best = { atk, def, score: s.score, prob: s.prob, value: s.value };
  });
  return best;
}

function decideMulligan(state, p) {
  const hand = state.players[p].hand.map(function (u) { return E.cardOf(state, u); });
  const isFirst = p === state.firstPlayer;
  // Can we deploy a 1-cost unit on turn 1? Need a bond card sharing its
  // symbol (or a symbol-less card, which needs no bond match, e.g. S11).
  let deployable1 = false, cheap = 0, bombs = 0, mid = 0;
  const byUnit = {};
  hand.forEach(function (c) {
    if (c.deployCost != null && c.deployCost <= 1) cheap++;
    if (c.deployCost != null && c.deployCost >= 3) bombs++;
    if (c.deployCost === 2) mid++;
    byUnit[c.unit] = (byUnit[c.unit] || 0) + 1;
  });
  hand.forEach(function (c, i) {
    if (c.deployCost == null || c.deployCost > 1) return;
    const syms = E.cardSymbols(c);
    if (!syms.length) { deployable1 = true; return; }
    const ok = hand.some(function (o, j) {
      return j !== i && syms.every(function (s) { return E.cardSymbols(o).includes(s); });
    });
    if (ok) deployable1 = true;
  });
  const dupes = Object.values(byUnit).reduce(function (a, n) { return a + Math.max(0, n - 2); }, 0);
  let score = 0;
  if (deployable1) score += 3;
  score += Math.min(cheap, 3);
  score += Math.min(bombs, 2) * 1.5;
  score += Math.min(mid, 1);
  score -= dupes;
  // Mulligan is a free redraw of 6, so keep only genuinely good curves.
  // First player especially needs the turn-1 shield deploy.
  if (isFirst && !deployable1) return true;
  // First player wants a shield that can survive the enemy MC's 40 power.
  if (isFirst && !hand.some(function (c) {
    return c.deployCost != null && c.deployCost <= 1 && num(c.attack) >= 40;
  })) return true;
  return score < 6;
}

function chooseBond(state, p) {
  const pl = state.players[p];
  if (!pl.hand.length) return null;
  // Late game: bonds past 7 rarely unlock anything; keep the hand.
  if (pl.bonds.length >= 7 && pl.hand.length <= 4) return null;
  if (pl.bonds.length >= 8) return null;
  const bondSymbols = E.faceUpBondSymbols(state, p);
  const handByUnit = {}, handBySymbol = {};
  pl.hand.forEach(function (u) {
    const c = E.cardOf(state, u);
    handByUnit[c.unit] = (handByUnit[c.unit] || 0) + 1;
    E.cardSymbols(c).forEach(function (s) { handBySymbol[s] = (handBySymbol[s] || 0) + 1; });
  });
  const fieldNames = {};
  E.unitsOf(state, p).forEach(function (u) { fieldNames[E.unitName(state, u)] = true; });
  let best = null, bestScore = -1e9;
  pl.hand.forEach(function (uid) {
    if (E.canBond && !E.canBond(state, uid)) return; // [特] 不可置於絆區
    const c = E.cardOf(state, uid);
    const syms = E.cardSymbols(c);
    let s = -cardValue(c) * 0.25;
    // Unlock a missing symbol that other hand cards need.
    if (syms.some(function (sym) { return !bondSymbols[sym] && handBySymbol[sym] >= 2; })) s += 70;
    // Bond excess duplicates; keep exactly one duplicate of a field unit
    // for critical/evade.
    if (fieldNames[c.unit]) s += handByUnit[c.unit] >= 2 ? 45 : -60;
    else if (handByUnit[c.unit] >= 3) s += 35;
    else if (handByUnit[c.unit] === 2) s += 12;
    // Do not bond away the only bomb early; it is the turn-3/4 play.
    if (c.deployCost != null && c.deployCost >= 3 && pl.bonds.length < 3) s -= 30;
    // Weak 1-costs are fine bond fodder when better deploys exist.
    if (c.deployCost != null && c.deployCost <= 1 && num(c.attack) <= 30) s += 15;
    // Currently deployable cards are worth keeping this turn.
    if (c.deployCost != null && c.deployCost <= pl.bonds.length + 1 && E.bondRequirementOk(state, p, c)) s -= 18;
    if (s > bestScore) { bestScore = s; best = uid; }
  });
  return best;
}

function deployPhase(state, p, act) {
  let guard = 0;
  while (guard++ < 30) {
    const pl = state.players[p];
    const budget = pl.bonds.length - state.deployedCost;
    if (budget <= 0) break;
    const fieldByName = {};
    E.unitsOf(state, p).forEach(function (u) { fieldByName[E.unitName(state, u)] = u; });
    const boardCount = E.unitsOf(state, p).filter(function (u) { return !u.isMC; }).length;
    const mc = E.unitsOf(state, p).find(function (u) { return u.isMC; });
    const hasShield = E.unitsOf(state, p).some(function (u) { return !u.isMC && u.row === 'vanguard'; });
    let best = null;
    pl.hand.forEach(function (uid) {
      const c = E.cardOf(state, uid);
      if (!E.bondRequirementOk(state, p, c)) return;
      let existing = fieldByName[c.unit];
      if (!existing && E.effectsFor) {
        // SPEC 允許自指定角色轉職（如丹維德←德弗丹）
        const fromNames = [];
        E.effectsFor(state, c.code).forEach(function (d) {
          if (d.trigger === 'spec' && d.effect &&
              d.effect.type === 'allowLevelUpFrom')
            (d.effect.fromNames || []).forEach(function (n) { fromNames.push(n); });
        });
        for (const n of fromNames) if (fieldByName[n]) { existing = fieldByName[n]; break; }
      }
      const deployCost = E.deployCostOf ? E.deployCostOf(state, p, c) : c.deployCost;
      if (existing) {
        if (c.classChangeCost == null && deployCost == null) return;
        const cost = c.classChangeCost != null ? c.classChangeCost : num(deployCost);
        if (cost > budget) return;
        const gain = num(c.attack) - num(E.topCard(state, existing).attack);
        if (gain < 0) return;
        if (gain === 0 && c.classChangeCost == null) return;
        // Class change also draws a card; stack keeps row/tapped state.
        const score = gain * 1.1 + (c.classChangeCost != null ? 34 : 6) - cost * 7;
        if (!best || score > best.score) best = { kind: 'classChange', uid, targetUnitId: existing.id, score, card: c, cost };
      } else {
        if (deployCost == null) return;
        const cost = num(deployCost);
        if (cost > budget) return;
        let score = num(c.attack) * 0.85 + cost * 16 + num(c.support) * 0.15;
        if (canHitRear(c)) score += 6;
        // Turn-1 shield for an exposed MC is worth a lot (first player
        // cannot attack, and the MC then retreats behind it).
        if (mc && mc.row === 'vanguard' && !hasShield) score += 22 + num(c.attack) * 0.6;
        const shieldCount = E.unitsOf(state, p).filter(function (u) { return !u.isMC && u.row === 'vanguard'; }).length;
        if (mc && mc.row === 'rearguard' && shieldCount < 2 && rangeOf(c) === '1') score += 18;
        // Efficiency: prefer spending the full curve on one strong unit
        // over two weak ones that drain the hand.
        score -= cost * 4;
        if (!best || score > best.score) best = { kind: 'deploy', uid, score, card: c, cost };
      }
    });
    if (!best) break;
    // Hand preservation: deploying the last cards leaves nothing for
    // evade/critical and stalls future turns. Exceptions: empty board,
    // a genuinely strong unit, or class change (draws back).
    const handAfter = pl.hand.length - 1;
    const strong = num(best.card.attack) >= 60 || best.kind === 'classChange';
    if (handAfter <= 1 && boardCount >= 2 && !strong) break;
    if (handAfter === 0 && boardCount >= 1 && !strong) break;
    let r;
    if (best.kind === 'classChange') {
      r = act({ type: 'classChange', player: p, uid: best.uid, targetUnitId: best.targetUnitId });
    } else {
      const range = rangeOf(best.card);
      let row;
      if (range === '2' || range === '2-3' || range === '3') row = 'rearguard';
      else if (range === '1-2' || range === '1-3') {
        // Ranged-flex units are safe and effective in the rear, unless the
        // vanguard needs a body to shield the MC.
        row = (!hasShield && mc && mc.row === 'vanguard') ? 'vanguard'
          : (num(best.card.attack) >= 60 ? 'vanguard' : 'rearguard');
      } else row = 'vanguard';
      r = act({ type: 'deploy', player: p, uid: best.uid, row });
    }
    if (!r.ok) break;
  }
}

function decideCritical(state, p) {
  const c = state.pendingCombat; if (!c) return null;
  const atk = state.units[c.attackerId], def = state.units[c.defenderId];
  if (!atk || !def) return null;
  if (c.noCritical) return null;
  const ap = E.combatPower(state, 'atk'), dp = E.combatPower(state, 'def');
  if (ap <= 0) return null;
  if (ap >= dp) return null; // already destroys
  if (ap + ap < dp) return null; // snapshot bonus still not enough
  const dupes = E.duplicatesInHand(state, p, atk);
  if (!dupes.length) return null;
  const hand = state.players[p].hand.length;
  if (def.isMC) {
    const orbs = state.players[1 - p].orbs.length;
    if (orbs <= 2) return dupes[0]; // lethal pressure
    if (orbs === 3 && hand >= 4) return dupes[0];
    if (hand >= 6 || dupes.length >= 2) return dupes[0];
    return null; // early orb is not worth a card + feeding one
  }
  const dc = E.topCard(state, def);
  if (num(dc.attack) >= 50 || num(dc.deployCost) >= 3) return dupes[0];
  if (hand >= 6 || dupes.length >= 2) return dupes[0];
  return null;
}

function decideEvade(state, p) {
  const c = state.pendingCombat; if (!c) return null;
  const def = state.units[c.defenderId]; if (!def) return null;
  if (c.noEvade || (c.noEvadeNonMC && !def.isMC)) return null;
  const ap = E.combatPower(state, 'atk'), dp = E.combatPower(state, 'def');
  if (ap < dp) return null; // survives anyway
  const dupes = E.duplicatesInHand(state, p, def);
  if (!dupes.length) return null;
  const hand = state.players[p].hand.length;
  if (def.isMC) {
    const orbs = state.players[p].orbs.length;
    if (orbs <= 1) return dupes[0];
    if (orbs === 2 && hand >= 4) return dupes[0];
    if (orbs >= 3 && hand >= 7) return dupes[0];
    return null; // take the early hit: orb card joins hand
  }
  const dc = E.topCard(state, def);
  // Sole shield in front of a rearguard MC: losing it force-marches the MC.
  const mine = E.unitsOf(state, p);
  const mc = mine.find(function (u) { return u.isMC; });
  const soleShield = def.row === 'vanguard' && mc && mc.row === 'rearguard' &&
    mine.filter(function (u) { return u.row === 'vanguard'; }).length === 1;
  if (soleShield && state.players[p].orbs.length <= 3 && hand >= 3) return dupes[0];
  if ((num(dc.attack) >= 60 || num(dc.deployCost) >= 4) && hand >= 3) return dupes[0];
  if (num(dc.attack) >= 50 && hand >= 5) return dupes[0];
  if (dupes.length >= 2 && num(dc.attack) >= 40) return dupes[0];
  return null;
}

/* 替代費用選擇：無同名手牌時，挑最便宜的可付替代費用（指定
   altCostIndex）。stakes 高（致命/寶玉低/貴重單位）才付貴的；
   sendHandAll/destroyOtherAlly 只在致命或寶玉<=1 時考慮。 */
function altCostScore(state, p, opt) {
  const alt = opt.alt || {}, amt = alt.amount || 1;
  switch (alt.kind) {
    case 'flipBond': case 'flipBondFilter': return 18 * amt;
    case 'flipSelfBond': return 20;
    case 'discardFilter': case 'discardFilterAmount':
    case 'discardCostEqual': case 'discardSelf': case 'discardSelfCard':
      return 30 * amt;
    case 'sendBond': case 'sendBondAmount': return 45 * amt;
    case 'destroyOtherAlly': return 160;
    case 'sendHandAll': return 200;
    default: return 999;
  }
}
function chooseAltCost(state, p, unit, kind, maxScore) {
  if (!E.listCritEvadeAltCosts) return null;
  const opts = E.listCritEvadeAltCosts(state, p, unit, kind, p)
    .filter(function (o) { return o.payable; })
    .sort(function (a, b) {
      return altCostScore(state, p, a) - altCostScore(state, p, b); });
  if (!opts.length || altCostScore(state, p, opts[0]) > maxScore) return null;
  return { altCost: true, altCostIndex: opts[0].index, uid: null };
}
function decideCriticalAction(state, p) {
  const uid = decideCritical(state, p);
  if (uid) return { uid };
  const c = state.pendingCombat; if (!c || c.noCritical) return { uid: null };
  const atk = state.units[c.attackerId], def = state.units[c.defenderId];
  if (!atk || !def) return { uid: null };
  const ap = E.combatPower(state, 'atk'), dp = E.combatPower(state, 'def');
  if (ap <= 0 || ap >= dp || ap + ap < dp) return { uid: null };
  let maxScore = 20;
  if (def.isMC) {
    const orbs = state.players[1 - p].orbs.length;
    maxScore = orbs <= 1 ? 220 : orbs === 2 ? 60 : orbs === 3 ? 35 : 20;
  } else {
    const dc = E.topCard(state, def);
    if (num(dc.attack) >= 60 || num(dc.deployCost) >= 4) maxScore = 50;
    else if (num(dc.attack) >= 50 || num(dc.deployCost) >= 3) maxScore = 35;
  }
  return chooseAltCost(state, p, atk, 'critical', maxScore) || { uid: null };
}
function decideEvadeAction(state, p) {
  const uid = decideEvade(state, p);
  if (uid) return { uid };
  const c = state.pendingCombat; if (!c) return { uid: null };
  const def = state.units[c.defenderId]; if (!def) return { uid: null };
  if (c.noEvade || (c.noEvadeNonMC && !def.isMC)) return { uid: null };
  const ap = E.combatPower(state, 'atk'), dp = E.combatPower(state, 'def');
  if (ap < dp) return { uid: null };
  let maxScore = 20;
  if (def.isMC) {
    const orbs = state.players[p].orbs.length;
    maxScore = orbs <= 1 ? 220 : orbs === 2 ? 60 : orbs === 3 ? 35 : 20;
  } else {
    const dc = E.topCard(state, def);
    const mine = E.unitsOf(state, p);
    const mc = mine.find(function (u) { return u.isMC; });
    const soleShield = def.row === 'vanguard' && mc &&
      mc.row === 'rearguard' &&
      mine.filter(function (u) { return u.row === 'vanguard'; }).length === 1;
    if (soleShield && state.players[p].orbs.length <= 3) maxScore = 60;
    else if (num(dc.attack) >= 60 || num(dc.deployCost) >= 4) maxScore = 50;
    else if (num(dc.attack) >= 50) maxScore = 35;
  }
  return chooseAltCost(state, p, def, 'evade', maxScore) || { uid: null };
}

/* ---------- pending choices (triggered effects) ----------
   Returns a resolveChoice action for state.pendingChoice, or null if the
   choice is not this player's. Only uses public information: candidates,
   own hand/board, and revealed cards named by the choice itself. */
function pickDiscardUid(state, p, candidates) {
  const fieldNames = {};
  E.unitsOf(state, p).forEach(function (u) { fieldNames[E.unitName(state, u)] = true; });
  let best = null, bestScore = -1e9;
  (candidates || []).forEach(function (uid) {
    const c = E.cardOf(state, uid);
    let s = -cardValue(c);
    if (fieldNames[c.unit]) s -= 60; // keep critical/evade duplicates
    if (c.deployCost != null && c.deployCost >= 3) s -= 20; // keep bombs
    if (s > bestScore) { bestScore = s; best = uid; }
  });
  return best;
}
function unitChoiceScore(state, p, u, effectType, amount) {
  const mine = u.owner === p;
  const value = u.isMC ? 120 : targetValue(state, mine ? 1 - p : p, u);
  switch (effectType) {
    case 'destroyTarget': case 'retreatTarget': case 'tapTarget':
    case 'boundlessTarget': case 'supportFailTarget':
    case 'returnToHand': case 'returnToDeck': case 'unitToBond':
    case 'unitToDeckTop': case 'cannotAttack': case 'loseSkills':
      return mine ? -value : value;
    case 'cannotUntap':
      return mine ? -value : (u.tapped ? value : value * 0.3);
    case 'noEvade': case 'noEvadeNonMC': case 'orbBreak': case 'powerDouble':
    case 'tempDefensePower': case 'groupProtection': case 'cannotEvadeSelf':
    case 'antiAffinity': case 'range': case 'acquireAffinity':
    case 'cannotBeAttacked': case 'immuneDestroy':
    case 'acquireSkill': case 'acquireAllSkillsOfChosen':
    case 'copyChosenUnit': case 'levelSkillUsable':
    case 'immuneDestroySkillCost': case 'immuneDestroyByCostMax':
    case 'immuneCritical': case 'noEvadeNextOwnTurn':
      return mine ? value : -value;
    case 'untapTarget': return mine ? (u.tapped ? value : -10) : -value;
    case 'power': return (amount >= 0) === mine ? value : -value;
    case 'moveTarget': case 'chooseMoveAlly': case 'chooseMoveEnemy': {
      if (mine) {
        if (u.isMC && u.row === 'vanguard') return 80; // hide the MC
        if (u.isMC) return -80; // do not expose the MC
        const r = rangeOf(E.topCard(state, u));
        if (r === '1' && u.row === 'rearguard') return 40;
        if ((r === '2' || r === '2-3' || r === '3') && u.row === 'vanguard') return 40;
        return -20;
      }
      // Enemy: drag a shield out of the vanguard, or expose a hidden MC.
      if (u.isMC && u.row === 'rearguard') return 100;
      if (u.row === 'vanguard' && !u.isMC) return 50;
      return -10;
    }
    default: return mine ? value : -value;
  }
}
function decideChoice(state, p) {
  const ch = state.pendingChoice;
  if (!ch || ch.player !== p) return null;
  const action = { type: 'resolveChoice', player: p };
  const decline = function () { action.uid = null; return action; };
  switch (ch.kind) {
    case 'discardHand': case 'discardHandMulti': case 'ninjutsuDiscard':
      // 棄最不重要的一張（保留必殺/迴避同名卡與高費用卡），逐張重選
      action.uid = pickDiscardUid(state, p, ch.candidateUids) || (ch.candidateUids || [])[0] || null;
      return action;
    case 'manualDeckSearch': {
      // 手動搜尋（AI 被要求搜尋自己牌組時）：登場選攻擊最高，其餘選價值最高
      let best = null, bestScore = -1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        const c = E.cardOf(state, uid);
        const sc = (ch.destination === 'deployVanguard' || ch.destination === 'deployRearguard')
          ? num(c.attack) + num(c.deployCost) * 5 : cardValue(c);
        if (sc > bestScore) { bestScore = sc; best = uid; }
      });
      action.uid = best;
      return action;
    }
    case 'flipOrb': case 'lookAtOrb': case 'destroyOrb': {
      // 寶玉候選不看卡面身分（裏側為隱藏資訊）：只依表裏選。
      // flipOrb 優先翻裏側（多為翻表側收益；flipTo='down' 時反之）；
      // destroyOrb 保留表側（已知條件價值），優先破裏側；對手寶玉則破表側。
      const orbOwner = ch.orbOwner != null ? ch.orbOwner : p;
      const orbs = state.players[orbOwner].orbs;
      const faceUpOf = function (uid) {
        const o = orbs.find(function (x) { return (typeof x === 'string' ? x : x && x.uid) === uid; });
        return !!(o && typeof o === 'object' && o.faceUp);
      };
      const cands = ch.candidateUids || [];
      let pick = cands[0] || null;
      if (ch.kind === 'flipOrb') {
        const wantFaceUp = ch.flipTo === 'down';
        pick = cands.find(function (uid) { return faceUpOf(uid) === wantFaceUp; }) || pick;
      } else if (ch.kind === 'destroyOrb') {
        const wantFaceUp = orbOwner !== p;
        pick = cands.find(function (uid) { return faceUpOf(uid) === wantFaceUp; }) || pick;
      }
      action.uid = pick;
      return action;
    }
    case 'recoverDestination': case 'supportDisposition':
      action.uid = (ch.candidateUids || [])[0] || null; // 非空＝加入手牌/改放（收益）
      return action;
    case 'chooseAreaDestroyNonMc': case 'chooseAreaDestroy': {
      // 選對自己損失小、對對手損失大的那一列（非主人公單位價值合計）
      const rowValue = function (row) {
        let mine = 0, theirs = 0;
        Object.values(state.units).forEach(function (u) {
          if (u.row !== row || u.isMC) return;
          const v = targetValue(state, u.owner === p ? 1 - p : p, u);
          if (u.owner === p) mine += v; else theirs += v;
        });
        return theirs - mine;
      };
      action.uid = rowValue('rearguard') > rowValue('vanguard') ? 'back' : 'front';
      return action;
    }
    case 'revealTopPick': {
      let best = null, bestScore = -1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        const sc = cardValue(E.cardOf(state, uid));
        if (sc > bestScore) { bestScore = sc; best = uid; }
      });
      action.uid = best;
      return action;
    }
    case 'lookTopRetreatRest': {
      // 把最差的一張送退避、其餘放回牌組底；全是好牌且可取消就不發動
      let worst = null, worstScore = 1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        const sc = cardValue(E.cardOf(state, uid));
        if (sc < worstScore) { worstScore = sc; worst = uid; }
      });
      if (ch.optional && worst && num(E.cardOf(state, worst).support) >= 20) return decline();
      action.uid = worst;
      return action;
    }
    case 'revealOpponentHand': {
      // 公開自己手牌時公開最不重要的一張，少洩漏資訊
      action.uid = pickDiscardUid(state, p, ch.candidateUids) || (ch.candidateUids || [])[0] || null;
      return action;
    }
    case 'handToDeckTop': {
      // Put back the card we most want next: high support / field duplicate.
      let best = null, bestScore = -1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        const c = E.cardOf(state, uid);
        const s = num(c.support) * 2 + cardValue(c) * 0.2;
        if (s > bestScore) { bestScore = s; best = uid; }
      });
      action.uid = best;
      return action;
    }
    case 'retreatOwnTop': {
      const c = E.cardOf(state, (ch.candidateUids || [])[0]);
      return num(c.support) <= 10 ? (action.uid = ch.candidateUids[0], action) : decline();
    }
    case 'retreatOpponentTop': {
      const c = E.cardOf(state, (ch.candidateUids || [])[0]);
      return num(c.support) >= 20 ? (action.uid = ch.candidateUids[0], action) : decline();
    }
    case 'handToBond': {
      if (state.players[p].bonds.length >= 7 || state.players[p].hand.length <= 3) return decline();
      action.uid = pickDiscardUid(state, p, ch.candidateUids);
      return action.uid ? action : decline();
    }
    case 'moveUnit': case 'keepUnit': case 'effectTargetUnit': {
      const def = ch.def || {};
      const ef = def.effect || {};
      const type = ch.kind === 'keepUnit' ? 'keep' : (ef.type || 'moveTarget');
      let best = null, bestScore = -1e9;
      (ch.candidateUnitIds || []).forEach(function (id) {
        const u = state.units[id];
        if (!u) return;
        const s = type === 'keep'
          ? E.unitPower(state, u) + u.stack.length * 15 + (u.isMC ? 1000 : 0)
          : unitChoiceScore(state, p, u, type, ef.amount || 0);
        if (s > bestScore) { bestScore = s; best = id; }
      });
      if (!best) return decline();
      if (ch.optional && bestScore <= 0) return decline();
      action.unitId = best;
      return action;
    }
    case 'effectTargetCard': {
      const def = ch.def || {};
      const type = (def.effect || {}).type;
      const wantLow = type === 'handToBond' || type === 'discardChosen' ||
        type === 'bondToDeckTop' || type === 'allyToDeckTop';
      let best = null, bestScore = wantLow ? 1e9 : -1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        const s = cardValue(E.cardOf(state, uid));
        if (wantLow ? s < bestScore : s > bestScore) { bestScore = s; best = uid; }
      });
      if (!best) return decline();
      action.uid = best;
      return action;
    }
    case 'optionalEffect': {
      const def = ch.def || {};
      const ef = def.effect || {};
      const cost = def.cost || {};
      if (ef.type === 'interceptAttack') {
        // 代替主人公/味方受擊：自身非主人公才接受
        const src = ch.srcUnitId && state.units[ch.srcUnitId];
        if (src && src.isMC) return decline();
        action.uid = 'activate';
        return action;
      }
      if (ef.type === 'retreatSelf' || ef.type === 'destroySelf' ||
          ef.type === 'boundlessSelf' || ef.type === 'opponentDraw' ||
          ef.type === 'discardDownTo' || ef.type === 'ownDiscard') return decline();
      if (ef.type === 'power' && (ef.amount || 0) < 0 &&
          (def.target === 'self' || def.target === 'allAllies' ||
           def.target === 'otherAllies' || def.target === 'mainCharacter')) return decline();
      if (cost.destroySelf || cost.retreatSelf || cost.destroyMC ||
          cost.destroyAlly || cost.retreatAlly || cost.sendAllyToBoundless) return decline();
      if (cost.discard && state.players[p].hand.length - cost.discard < 2 &&
          !(ef.type === 'draw' && (ef.amount || 1) > cost.discard)) return decline();
      if (cost.sendBondToRetreat && state.players[p].bonds.length <= 4) return decline();
      action.uid = 'activate';
      return action;
    }
    case 'bondToRetreatChoice': {
      // 送裏側絆優先，其次低價值表側絆
      const bonds = state.players[p].bonds;
      const faceUpOf = function (uid) {
        const b = bonds.find(function (x) { return x.uid === uid; });
        return !!(b && b.faceUp);
      };
      let best = null, bestScore = 1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        const sc = (faceUpOf(uid) ? 1000 : 0) + cardValue(E.cardOf(state, uid));
        if (sc < bestScore) { bestScore = sc; best = uid; }
      });
      action.uid = best;
      return action;
    }
    case 'sacrificeChoice': {
      // 犧牲最不重要的一張（手牌/絆/寶玉皆可，寶玉價值最高避免）
      const plx = state.players[p];
      let best = null, bestScore = 1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        let sc = cardValue(E.cardOf(state, uid));
        if (plx.orbs.some(function (o) {
          return (typeof o === 'string' ? o : o && o.uid) === uid; })) sc += 500;
        const b = plx.bonds.find(function (x) { return x.uid === uid; });
        if (b) sc += b.faceUp ? 200 : 50;
        if (sc < bestScore) { bestScore = sc; best = uid; }
      });
      action.uid = best;
      return action;
    }
    case 'handToBondFaceDownChoice':
      action.uid = pickDiscardUid(state, p, ch.candidateUids) ||
        (ch.candidateUids || [])[0] || null;
      return action;
    case 'deployOrHandChoice': case 'deployOrStackChoice':
    case 'bottomDeployOrStack':
      // 登場優先（不選＝入手/疊放）
      action.uid = (ch.candidateUids || [])[0] || null;
      return action;
    case 'chooseMcTop': {
      let best = null, bestScore = -1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        const c = E.cardOf(state, uid);
        const sc = num(c.attack) + num(c.support) * 0.5;
        if (sc > bestScore) { bestScore = sc; best = uid; }
      });
      action.uid = best;
      return action;
    }
    case 'lookTopPick': {
      const picked = ch.picked || [];
      const limit = ch.pickExact || ch.pickMax || 1;
      if (picked.length >= limit) return decline();
      let best = null, bestScore = -1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        if (picked.includes(uid)) return;
        const sc = cardValue(E.cardOf(state, uid));
        if (sc > bestScore) { bestScore = sc; best = uid; }
      });
      if (!best) return decline();
      // 可選且已拿夠好牌就結束，避免把爛牌也拿進手
      if (ch.optional && picked.length && bestScore < 40) return decline();
      action.uid = best;
      return action;
    }
    case 'orderTop': {
      // 先選＝最上方：高支援先抽到
      let best = null, bestScore = -1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        const c = E.cardOf(state, uid);
        const sc = num(c.support) * 2 + cardValue(c) * 0.2;
        if (sc > bestScore) { bestScore = sc; best = uid; }
      });
      action.uid = best;
      return action;
    }
    case 'guessCard': {
      // 無公開資訊可依據：以回合/手牌數做確定性猜測（不看 truth）
      const cands = ch.candidateUids || [];
      const seed = state.turn * 7 + state.players[p].hand.length * 3 +
        state.players[1 - p].hand.length;
      action.uid = cands[seed % cands.length] || null;
      return action;
    }
    case 'chooseAffinity': {
      // 選味方已有最多單位具備的屬性（或第一個）
      const cands = ch.candidateUids || [];
      let best = cands[0] || null, bestN = -1;
      cands.forEach(function (aff) {
        const n = E.unitsOf(state, p).filter(function (u) {
          return E.affinitiesOf && E.affinitiesOf(state, u).includes(aff);
        }).length;
        if (n > bestN) { bestN = n; best = aff; }
      });
      action.uid = best;
      return action;
    }
    case 'discardAnyThen': {
      // 棄低價值手牌換抽牌，至多棄 2 張且保留至少 2 張手牌
      if ((ch.discarded || 0) >= 2 || state.players[p].hand.length <= 2) {
        return decline();
      }
      const pick = pickDiscardUid(state, p, ch.candidateUids);
      if (!pick || cardValue(E.cardOf(state, pick)) >= 90) return decline();
      action.uid = pick;
      return action;
    }
    case 'opponentChooseDeploy': {
      // 讓對手登場最弱的一張
      let best = null, bestScore = 1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        const sc = cardValue(E.cardOf(state, uid));
        if (sc < bestScore) { bestScore = sc; best = uid; }
      });
      action.uid = best;
      return action;
    }
    case 'descendingOrb':
      action.uid = (ch.candidateUids || [])[0] || null;
      return action;
    case 'supportReplaceHand': {
      // 換上高支援力手牌（同名支援失敗者不換）
      let best = null, bestScore = -1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        const c = E.cardOf(state, uid);
        const sc = num(c.support) * 2 + cardValue(c) * 0.1;
        if (sc > bestScore) { bestScore = sc; best = uid; }
      });
      action.uid = best;
      return action;
    }
    case 'deployOrStack': case 'supportHandOrDeploy':
      // 不選＝登場/疊放，預設接受登場（uid 非空）
      action.uid = 'activate';
      return action;
    case 'revealTopBond': case 'revealTopDeploy':
      action.uid = 'activate';
      return action;
    case 'lookOpponentTop': {
      // 把對手最差的牌放回牌組頂，好牌送退避
      let worst = null, worstScore = 1e9;
      (ch.candidateUids || ch.uids || []).forEach(function (uid) {
        const sc = cardValue(E.cardOf(state, uid));
        if (sc < worstScore) { worstScore = sc; worst = uid; }
      });
      action.uid = worst;
      return action;
    }
    case 'revealHandToBond': {
      if (state.players[p].bonds.length >= 7 ||
          state.players[p].hand.length <= 3) return decline();
      action.uid = pickDiscardUid(state, p, ch.candidateCardUids ||
        ch.candidateUids);
      return action.uid ? action : decline();
    }
    case 'handToBondOrBondToHand': {
      if (state.players[p].hand.length > 4 &&
          state.players[p].bonds.length < 7) {
        action.uid = pickDiscardUid(state, p, ch.candidateCardUids ||
          ch.candidateUids);
        return action.uid ? action : decline();
      }
      return decline(); // 不發動＝絆卡入手
    }
    case 'bondToHand': {
      let best = null, bestScore = -1e9;
      (ch.candidateCardUids || ch.candidateUids || []).forEach(
        function (uid) {
          const sc = cardValue(E.cardOf(state, uid));
          if (sc > bestScore) { bestScore = sc; best = uid; }
        });
      action.uid = best;
      return action;
    }
    case 'destroyEnemyOrOrb': {
      // 優先破壞高價值非主人公敵方；無敵方才破寶玉
      let best = null, bestScore = -1e9;
      (ch.candidateUnitIds || []).forEach(function (id) {
        const u = state.units[id];
        if (!u) return;
        const sc = targetValue(state, p, u);
        if (sc > bestScore) { bestScore = sc; best = id; }
      });
      if (best) { action.unitId = best; return action; }
      action.uid = (ch.candidateCardUids || [])[0] || null;
      return action;
    }
    case 'tapChosenAllies': {
      // 橫置低價值味方換破壞敵方，至多 2 名且保留未橫置攻擊者
      if ((ch.tappedCount || 0) >= 2) return decline();
      const enemies = E.unitsOf(state, 1 - p).filter(function (u) {
        return !u.isMC; });
      if (!enemies.length) return decline();
      let best = null, bestScore = 1e9;
      (ch.candidateUnitIds || []).forEach(function (id) {
        const u = state.units[id];
        if (!u || u.isMC) return;
        const sc = E.unitPower(state, u);
        if (sc < bestScore) { bestScore = sc; best = id; }
      });
      if (!best) return decline();
      action.unitId = best;
      return action;
    }
    case 'recoverAndStack': {
      let best = null, bestScore = -1e9;
      (ch.candidateCardUids || []).forEach(function (uid) {
        const sc = cardValue(E.cardOf(state, uid));
        if (sc > bestScore) { bestScore = sc; best = uid; }
      });
      action.uid = best;
      return action;
    }
    case 'chooseTarget': case 'chooseTargetCard': {
      if (ch.candidateUnitIds && ch.candidateUnitIds.length) {
        let best = null, bestScore = -1e9;
        ch.candidateUnitIds.forEach(function (id) {
          const u = state.units[id];
          if (!u) return;
          const sc = u.owner === p ? E.unitPower(state, u)
            : targetValue(state, p, u);
          if (sc > bestScore) { bestScore = sc; best = id; }
        });
        action.unitId = best;
      } else if (ch.candidateCardUids && ch.candidateCardUids.length)
        action.uid = ch.candidateCardUids[0];
      else action.uid = ch.optional ? null : 'activate';
      return action;
    }
    case 'revealHandSupport': case 'deployBeneathChoice':
    case 'stackSameNameChoice': case 'destroyOrbInsteadChoice':
    case 'mcTransferChoice': {
      // accept beneficial dispositions; pick highest-value candidate card
      let best = null, bestScore = -1e9;
      (ch.candidateUids || []).forEach(function (uid) {
        let sc = 0;
        try { sc = cardValue(E.cardOf(state, uid)); } catch (e) { sc = 0; }
        if (sc > bestScore) { bestScore = sc; best = uid; }
      });
      action.uid = best || (ch.candidateUids || [])[0] || 'activate';
      return action;
    }
    default:
      if (ch.candidateUnitIds && ch.candidateUnitIds.length) action.unitId = ch.candidateUnitIds[0];
      else if (ch.candidateCardUids && ch.candidateCardUids.length) action.uid = ch.candidateCardUids[0];
      else if (ch.candidateUids && ch.candidateUids.length) action.uid = ch.candidateUids[0];
      else action.uid = null;
      return action;
  }
}

/* ---------- [起] 發動決策（單位 / 絆區 / 手牌共用） ----------
   覆蓋 effects.json 全部 activate/bondActivate/handActivate 效果類型：
   有收益才發動（移動類須有正收益目標、destroyAll 須對手損失較大等），
   自毀/犧牲味方/讓對手抽牌類不主動發動。選目標與費用一律明確指定
   （engine 對未指定者回錯誤），含 chooseOrbCard/chooseOpponentOrbCard/
   chooseInfiniteCard/chooseHandOrRetreatCard 與 targetCount {upTo}。 */
const AI_CARD_TARGETS = ['chooseRetreatCard', 'chooseHandCard', 'chooseBondCard',
  'chooseDeckCard', 'chooseOrbCard', 'chooseOpponentOrbCard',
  'chooseInfiniteCard', 'chooseHandOrRetreatCard', 'chooseAnyOrbCard',
  'chooseOpponentBondCard', 'chooseOpponentRetreatCard',
  'chooseOpponentInfiniteCard'];
function effectStrength(state, p, ef, def) {
  const t = ef && ef.type;
  if (!t) return { useful: false, strong: false };
  if (t === 'composite' || t === 'sequential') {
    let useful = false, strong = false;
    (ef.steps || []).forEach(function (st) {
      if (st.type === 'destroySelf' || st.type === 'retreatSelf' ||
          st.type === 'boundlessSelf' || st.type === 'destroySelfAfterAttack') {
        useful = false; strong = false; return;
      }
      const r = effectStrength(state, p, st, def);
      if (r.useful) useful = true;
      if (r.strong) strong = true;
    });
    return { useful, strong };
  }
  const strong = ['draw', 'destroyTarget', 'addOrb', 'opponentDiscard',
    'opponentRandomDiscard', 'recoverToHand', 'deckToHand', 'boundlessTarget',
    'deployChosen', 'bondSelfDeploy', 'winGame', 'destroyOpponentMC',
    'transferMC', 'returnToHand', 'returnToDeck', 'unitToBond',
    'opponentChooseDestroyOwn', 'opponentBondToRetreat',
    'opponentSacrificeChoice', 'deployOrHandChoice', 'deployOrStackChoice',
    'stackOnTopChosenAlly', 'mcStackTopToRetreat',
    'descendingEffects'].includes(t);
  if (strong) return { useful: true, strong: true };
  switch (t) {
    case 'power': {
      const amt = ef.amount || 0;
      const tgt = (def && def.target) || ef.target;
      const enemyTgt = tgt === 'chooseEnemy' || tgt === 'allEnemies';
      return { useful: amt !== 0 && (enemyTgt ? amt < 0 : amt > 0), strong: Math.abs(amt) >= 30 };
    }
    case 'destroyAll': case 'destroyAreaChoice': case 'destroyAllUnits': {
      let mine = 0, theirs = 0;
      Object.values(state.units).forEach(function (u) {
        if (u.isMC) return;
        const v = targetValue(state, u.owner === p ? 1 - p : p, u);
        if (u.owner === p) mine += v; else theirs += v;
      });
      return { useful: theirs > mine + 20, strong: theirs > mine + 60 };
    }
    case 'shuffleRetreatIntoDeck':
      return { useful: state.players[p].deck.length <= 12 &&
        state.players[p].retreat.length >= 4, strong: false };
    case 'destroyOrb':
      return { useful: state.players[p].orbs.length >= 3, strong: false };
    case 'millTop':
      return { useful: ef.whose === 'opponent', strong: false };
    case 'bondSelfToHand':
      return { useful: state.players[p].bonds.length >= 5, strong: false };
    case 'lookAtOrb': case 'allyToDeckTop':
      return { useful: false, strong: false }; // 純資訊/回收自身單位，不值得付費用
    default: {
      const useful = ['drawThenDiscard', 'drawThenDeckTop', 'flipBondUp',
        'flipOrb', 'flipAllBonds', 'untapSelf', 'untapTarget', 'tapTarget',
        'retreatTarget', 'bondToHand', 'bondToDeckTop', 'range',
        'canAttackBackLine', 'chooseMoveAlly', 'chooseMoveEnemy', 'moveTarget',
        'moveSelf', 'moveMainCharacter', 'moveSelfAndChosen',
        'revealOpponentTopMayRetreat', 'revealOwnTopMayRetreat',
        'revealTopConditional', 'revealOpponentTopCostTapDraw',
        'handToBondOptional', 'handToBond', 'noEvade', 'noEvadeNonMC',
        'cannotEvadeSelf', 'orbBreak', 'antiAffinity', 'recoverToDeckTop',
        'recoverChoiceHandOrTop', 'addChosenToOrbs', 'opponentRevealHand',
        'supportFailTarget', 'groupProtection', 'tempDefensePower',
        'powerDouble', 'stackSameNameAsChosen', 'acquireAffinity',
        'cannotBeAttacked', 'immuneDestroy', 'moveAllToRow',
        'revealTop', 'lookTop', 'guessCard', 'restriction', 'cannotUntap',
        'cannotAttack', 'loseSkills', 'acquireSkill',
        'acquireAllSkillsOfChosen', 'copyChosenUnit', 'chooseAffinityAcquire',
        'levelSkillUsable', 'noEvadeNextOwnTurn', 'immuneDestroySkillCost',
        'immuneDestroyByCostMax', 'immuneCritical', 'deployCostSetAll',
        'orbToBond', 'orbToRetreat', 'orbToDeckTop', 'flipAllOrbs',
        'drawUntil', 'opponentDiscardDownTo', 'opponentBondDownTo',
        'handReturnDeckDrawSame', 'moveSelfToNamedRow',
        'moveSelfToAffinityArea', 'moveSelfToRow', 'moveChosenToSourceRow',
        'stackUnderChosenAllyCard', 'recoverOrDrawIfBoundlessEmpty',
        'retreatSameNameToBoundless', 'opponentHandRandom',
        'discardAnyDrawPer', 'destroyPerCostDiscard', 'powerPerCostCount',
        'bothRevealTopBoundless', 'bothRevealTop', 'bothDiscardThenDraw',
        'bothDraw', 'optionalPayEffect', 'opponentMayPay', 'ownRandomDiscard',
        'powerSameNameAsRevealed', 'moveSameSymbolAsRevealed',
        'shuffleDeck', 'shuffleOpponentDeck', 'untapAll',
        'opponentRetreatSameNameToDeckTop', 'opponentHandToOrbOptional',
        'opponentHandToBondFaceDown', 'handToBondFaceDown',
        'bondToRetreatChosen', 'chooseOrbRevealCond',
        'opponentChooseDeployBoundless', 'revealBottomDeployOrStack',
        'boundlessAllSameNameAsRevealed', 'destroyAllSameCostAsRevealed',
        'addTopToBondAmount', 'handToDeck', 'handToDeckTop',
        'recoverToDeckBottom', 'boundlessChosen', 'drawPerDestroyed',
        'interceptAttack', 'supportReplace', 'supportSkillNegate',
        'supportForceFail', 'supportSkillBan', 'deploySelfOrStackNamed',
        'stackSelfOnNamedAlly', 'deckChosenToBond', 'opponentHandToDeckTop',
        'revealOpponentTopRecoverLowerCost', 'revealTopNameDestroyDefender',
        'revealTopMayBond', 'revealTopMayDeploy', 'revealTopDestroySameCost',
        'revealTopNameDestroyPer', 'handSizeDiscardBoth', 'lookOpponentTop',
        'revealHandToBondFaceDown', 'stackNamedUnderNamed',
        'handToBondOrBondToHand', 'supportHandOrDeploy', 'destroyEnemyOrOrb',
        'tapChosenAlliesDestroyPer', 'retreatToDeckTop', 'stackChosenOnSelf',
        'deckStackUnderSelf', 'supportToHand', 'deploySupportCard',
        'destroyAllEnemiesExceptDefending', 'destroyOrbOrEnemies',
        'recoverAndStackSameMC', 'flipChosenBond', 'addTopToOrbs',
        'treatNameAlso', 'loseAffinityRange', 'cannotEvadeSelf',
        'opponentDiscardPerDestroyed', 'opponentDiscardPerReturned',
        'drawPerRevealedCostMin', 'unitToDeckTop', 'lookAtOrbs',
        'revealOnly'].includes(t);
      return { useful, strong: false };
    }
  }
}
/* 移動類效果的最佳收益（無正收益目標回 <=0，AI 不發動白移動） */
function moveBenefit(state, p, srcUnit, def) {
  const t = (def.effect || {}).type;
  if (t === 'moveSelf') return unitChoiceScore(state, p, srcUnit, 'moveTarget', 0);
  if (t === 'moveMainCharacter') {
    const mc = E.unitsOf(state, p).find(function (u) { return u.isMC; });
    return mc ? unitChoiceScore(state, p, mc, 'moveTarget', 0) : -1;
  }
  if (def.target && def.target.indexOf('choose') === 0 && E.legalTargetUnits) {
    const legal = E.legalTargetUnits(state, srcUnit, def);
    if (!legal.length) return -1;
    return Math.max.apply(null, legal.map(function (u) {
      return unitChoiceScore(state, p, u, 'moveTarget', 0);
    }));
  }
  return 1;
}
function tryActivate(state, p, act, srcUnit, def, baseAction, gate) {
  gate = gate || {};
  if (state.phase !== 'action' || state.pendingChoice) return false;
  const ef = def.effect || {}, t = ef.type, cost = def.cost || {};
  const strength = effectStrength(state, p, ef, def);
  if (!strength.useful) return false;
  const strong = strength.strong;
  if (cost.destroySelf || cost.retreatSelf || cost.destroyMC || cost.destroyAlly ||
      cost.retreatAlly || cost.sendAllyToBoundless) return false;
  if (E.conditionOk && !E.conditionOk(state, srcUnit, def.condition, {})) return false;
  if (['moveTarget', 'moveSelf', 'moveMainCharacter', 'moveSelfAndChosen',
       'chooseMoveAlly', 'chooseMoveEnemy'].includes(t) &&
      moveBenefit(state, p, srcUnit, def) <= 0) return false;
  const attackUnit = gate.attackUnit || null;
  if (cost.tap) {
    if (srcUnit.tapped) return false;
    if (attackUnit && !strong) {
      const best = bestAttackFor(state, p, attackUnit);
      if (best && best.score >= 22) return false; // 不浪費好攻擊
    }
  }
  if (cost.tapMainCharacter) {
    const mcU = E.unitsOf(state, p).find(function (x) { return x.isMC; });
    if (!mcU || mcU.tapped) return false;
    if (!strong) {
      const mcBest = bestAttackFor(state, p, mcU);
      if (mcBest && mcBest.score >= 22) return false;
    }
  }
  if (cost.discard && state.players[p].hand.length - cost.discard < 2 && !strong) return false;
  const sendBondNeed = (cost.sendBondToRetreat || 0) +
    (cost.sendFaceDownBondToRetreat || 0) + (cost.sendFaceUpBondToRetreat || 0);
  if (sendBondNeed && state.players[p].bonds.length - sendBondNeed < 3 && !strong) return false;
  if (cost.destroyOrb && state.players[p].orbs.length - cost.destroyOrb < 2) return false;
  if (cost.tapAllOtherAllies &&
      E.unitsOf(state, p).filter(function (u) { return u !== srcUnit && !u.tapped; }).length < 1) return false;
  if (cost.discardAllHand && state.players[p].hand.length < 1) return false;
  if (cost.sendOrbToRetreat &&
      state.players[p].orbs.length - cost.sendOrbToRetreat < 1) return false;
  if (cost.boundlessSelf) return false; // 自身送無限區不主動
  const action = Object.assign({}, baseAction);
  // 選目標指定（卡片/單位，含 upTo 多選）
  if (def.target && def.target.indexOf('choose') === 0) {
    let upTo = (def.targetCount && typeof def.targetCount === 'object')
      ? def.targetCount.upTo : null;
    if (upTo == null && def.targetCount && def.targetCount.upToPer) {
      const per = def.targetCount.upToPer;
      if (per === 'faceUpOrbs') upTo = state.players[p].orbs.filter(function (o) {
        return typeof o === 'object' && o.faceUp; }).length;
      else if (per === 'orbs') upTo = state.players[p].orbs.length;
      else if (per === 'bondsDiv4') upTo = Math.floor(state.players[p].bonds.length / 4);
      else if (per === 'classChangedAllies' || per === 'leveledAllies' ||
               per === 'otherLeveledAllies') {
        upTo = E.unitsOf(state, p).filter(function (u) {
          return u.stack.length > 1 && (per !== 'otherLeveledAllies' || u !== srcUnit);
        }).length;
      } else upTo = 1;
      if (upTo < 1) return false;
    }
    const multi = def.targetCount === 'any' || upTo != null || (def.targetCount || 1) > 1;
    const exact = multi && upTo == null && def.targetCount !== 'any'
      ? def.targetCount : null;
    const maxPick = upTo != null ? upTo : (exact || 99);
    if (AI_CARD_TARGETS.includes(def.target)) {
      if (!E.legalTargetCards) return false;
      const legal = E.legalTargetCards(state, srcUnit, def);
      if (!legal.length || (exact && legal.length < exact)) return false;
      const wantLow = t === 'handToBond' || t === 'discardChosen' ||
        t === 'bondToDeckTop';
      const sorted = legal.slice().sort(function (a, b) {
        const va = cardValue(E.cardOf(state, a)), vb = cardValue(E.cardOf(state, b));
        return wantLow ? va - vb : vb - va;
      });
      if (multi) action.targetUids = sorted.slice(0, Math.min(maxPick, sorted.length));
      else action.targetUid = sorted[0];
    } else {
      if (!E.legalTargetUnits) return false;
      const legal = E.legalTargetUnits(state, srcUnit, def);
      if (!legal.length || (exact && legal.length < exact)) return false;
      const sorted = legal.slice().sort(function (a, b) {
        return unitChoiceScore(state, p, b, t, ef.amount || 0) -
               unitChoiceScore(state, p, a, t, ef.amount || 0);
      });
      if (unitChoiceScore(state, p, sorted[0], t, ef.amount || 0) <= 0 && !strong) return false;
      if (multi) {
        let picks = sorted.filter(function (u) {
          return unitChoiceScore(state, p, u, t, ef.amount || 0) > 0;
        }).slice(0, maxPick);
        if (exact && picks.length < exact) picks = sorted.slice(0, exact);
        if (!picks.length) picks = [sorted[0]];
        action.targetUnitIds = picks.map(function (x) { return x.id; });
      } else action.targetUnitId = sorted[0].id;
    }
  }
  // 費用指定
  if (cost.discard) {
    const pool = state.players[p].hand.filter(function (uid) {
      return uid !== gate.consumeUid &&
        (!E.cardMatchesFilter || E.cardMatchesFilter(state, srcUnit, uid, cost.discardFilter));
    });
    if (pool.length < cost.discard) return false;
    const rest = pool.slice();
    action.discardUids = [];
    for (let k = 0; k < cost.discard; k++) {
      const pick = pickDiscardUid(state, p, rest);
      action.discardUids.push(pick);
      rest.splice(rest.indexOf(pick), 1);
    }
  }
  if (cost.flipBond) {
    const poolIdx = state.players[p].bonds.map(function (b, i) { return i; })
      .filter(function (i) {
        return state.players[p].bonds[i].faceUp &&
          (!E.cardMatchesFilter || E.cardMatchesFilter(state, srcUnit,
            state.players[p].bonds[i].uid, cost.flipBondFilter));
      });
    if (poolIdx.length < cost.flipBond) return false;
    // 翻絆費用優先避開有[絆][起]效果的絆（翻裏側就發動不了）
    const noBondSkill = poolIdx.filter(function (i) {
      return !E.effectsFor(state, E.codeOf(state, state.players[p].bonds[i].uid))
        .some(function (d) { return d.trigger === 'bondActivate'; });
    });
    action.flipBondIndexes = E.chooseDefaultFlipBonds(state, p, cost.flipBond,
      noBondSkill.length >= cost.flipBond ? noBondSkill : poolIdx);
  }
  if (sendBondNeed) {
    const poolIdx = state.players[p].bonds.map(function (b, i) { return i; })
      .filter(function (i) {
        const b = state.players[p].bonds[i];
        if (cost.sendFaceDownBondToRetreat && b.faceUp) return false;
        if (cost.sendFaceUpBondToRetreat && !b.faceUp) return false;
        if (cost.sendBondFilter && E.cardMatchesFilter &&
            !E.cardMatchesFilter(state, srcUnit, b.uid, cost.sendBondFilter)) return false;
        return true;
      });
    if (poolIdx.length < sendBondNeed) return false;
    // 優先送裏側絆（不損失表側象徵）
    poolIdx.sort(function (a, b) {
      return (state.players[p].bonds[a].faceUp ? 1 : 0) -
             (state.players[p].bonds[b].faceUp ? 1 : 0);
    });
    action.sendBondIndexes = poolIdx.slice(0, sendBondNeed);
  }
  if (cost.discardAnyNumber) {
    const pool = state.players[p].hand.filter(function (uid) {
      return uid !== gate.consumeUid &&
        (!E.cardMatchesFilter || E.cardMatchesFilter(state, srcUnit, uid,
          cost.discardAnyNumber.filter));
    });
    const sorted = pool.slice().sort(function (a, b) {
      return cardValue(E.cardOf(state, a)) - cardValue(E.cardOf(state, b));
    });
    // 棄至多 2 張低價值卡（效果多為每張換收益）
    action.discardUids = sorted.filter(function (uid) {
      return cardValue(E.cardOf(state, uid)) < 80;
    }).slice(0, 2);
    if (!action.discardUids.length && t === 'destroyPerCostDiscard') return false;
  }
  if (cost.tapAlly && E.costTapAllyCandidates) {
    const pool = E.costTapAllyCandidates(state, srcUnit, cost.tapAlly);
    const needTap = cost.tapAlly.count || 1;
    if (pool.length < needTap) return false;
    const sorted = pool.slice().sort(function (a, b) {
      const ba = bestAttackFor(state, p, a), bb = bestAttackFor(state, p, b);
      return (ba ? ba.score : 0) - (bb ? bb.score : 0);
    });
    if (sorted.slice(0, needTap).some(function (x) {
      const bx = bestAttackFor(state, p, x);
      return bx && bx.score >= 30 && !strong;
    })) return false;
    action.costUnitIds = sorted.slice(0, needTap).map(function (x) { return x.id; });
  }
  return act(action).ok;
}
/* BOND/HAND [起]：絆區表側卡與手牌卡的主動發動（先前 AI 不使用）。
   費用多為翻自身絆/自身送退避，收益門檻比單位 [起] 高：
   翻絆不犧牲唯一象徵來源；手牌自毀只換強效果/高收益移動/大加成。 */
function activateBondHand(state, p, act) {
  const pl = state.players[p];
  const mc = E.unitsOf(state, p).find(function (u) { return u.isMC; });
  const pseudoOf = function (uid, zone) {
    return { id: zone + '-' + uid, owner: p, stack: [uid],
      row: mc ? mc.row : 'vanguard', tapped: false, tempPower: 0, isMC: false };
  };
  pl.bonds.slice().forEach(function (b) {
    if (state.phase !== 'action' || state.pendingChoice || !b.faceUp) return;
    if (!pl.bonds.includes(b)) return;
    const defs = (E.listBondSkills ? E.listBondSkills(state, p, b.uid)
      : []).map(function (e) { return e.def; });
    defs.forEach(function (d, i) {
      if (state.phase !== 'action' || state.pendingChoice || !pl.bonds.includes(b)) return;
      const onceKey = b.uid + ':' + d.id;
      if (d.oncePerTurn && state.usedBondHand &&
          state.usedBondHand[onceKey] === state.turn + ':' + state.active) return;
      if (d.cost && d.cost.flipSelfBond) {
        // 翻自身絆為裏側會失去象徵：唯一來源且絆不多時不翻（強效果除外）
        const syms = E.cardSymbols(E.cardOf(state, b.uid));
        const soleSymbol = syms.some(function (sym) {
          return pl.bonds.filter(function (x) {
            return x.faceUp && E.cardSymbols(E.cardOf(state, x.uid)).includes(sym);
          }).length <= 1;
        });
        const strength = effectStrength(state, p, d.effect || {}, d);
        if (soleSymbol && pl.bonds.length < 6 && !strength.strong) return;
      }
      tryActivate(state, p, act, pseudoOf(b.uid, 'bond'), d,
        { type: 'activateBond', player: p, uid: b.uid, effectIndex: i }, {});
    });
  });
  pl.hand.slice().forEach(function (uid) {
    if (state.phase !== 'action' || state.pendingChoice) return;
    if (!pl.hand.includes(uid)) return;
    const defs = E.effectsFor(state, E.codeOf(state, uid))
      .filter(function (d) { return d.trigger === 'handActivate'; });
    defs.forEach(function (d, i) {
      if (state.phase !== 'action' || state.pendingChoice || !pl.hand.includes(uid)) return;
      const onceKey = uid + ':' + d.id;
      if (d.oncePerTurn && state.usedBondHand &&
          state.usedBondHand[onceKey] === state.turn + ':' + state.active) return;
      const cost = d.cost || {}, ef = d.effect || {};
      const strength = effectStrength(state, p, ef, d);
      if (!strength.useful) return;
      if (cost.sendSelfRetreat || cost.sendSelfBoundless || cost.selfDeckTop) {
        // 自身離開手牌是實質費用：手牌太少/是場上單位同名資源時不換小收益
        if (pl.hand.length < 3) return;
        const c = E.cardOf(state, uid);
        const fieldDupes = E.unitsOf(state, p).some(function (u) {
          return E.unitName(state, u) === c.unit;
        });
        const handDupes = pl.hand.filter(function (x) {
          return E.cardOf(state, x).unit === c.unit;
        }).length;
        if (fieldDupes && handDupes < 2 && ef.type !== 'destroyTarget') return;
        const pseudo = pseudoOf(uid, 'hand');
        const worthwhile = strength.strong ||
          (ef.type === 'power' && (ef.amount || 0) >= 30) ||
          (ef.type === 'power' && (ef.amount || 0) >= 20 &&
            E.unitsOf(state, p).some(function (u) {
              if (u.tapped) return false;
              const best = bestAttackFor(state, p, u);
              return best && best.score >= 18;
            })) ||
          (['moveTarget', 'chooseMoveAlly', 'chooseMoveEnemy'].includes(ef.type) &&
            moveBenefit(state, p, pseudo, d) >= 50) ||
          (ef.type === 'bondToHand' && pl.bonds.length >= 6) ||
          (ef.type === 'composite' && cardValue(c) <= 85);
        if (!worthwhile) return;
      }
      tryActivate(state, p, act, pseudoOf(uid, 'hand'), d,
        { type: 'activateHand', player: p, uid, effectIndex: i },
        { consumeUid: uid });
    });
  });
}

function actionPhase(state, p, act) {
  /* Moving taps the unit (17.1.2): move and attack are mutually exclusive.
     Order: MC positioning decision -> [起] effects -> EV attacks ->
     leftover units reposition. */
  function tryMove(u) {
    if (!u || u.tapped || state.phase !== 'action') return false;
    return act({ type: 'move', player: p, unitId: u.id }).ok;
  }
  const mc = E.unitsOf(state, p).find(function (u) { return u.isMC; });
  // 1) MC positioning.
  if (mc && !mc.tapped) {
    const mine = E.unitsOf(state, p);
    const cover = mine.filter(function (u) { return !u.isMC && u.row === 'vanguard'; }).length;
    const orbs = state.players[p].orbs.length;
    if (mc.row === 'vanguard' && cover >= 1) {
      const best = bestAttackFor(state, p, mc);
      const mcAttackValue = best ? best.score : 0;
      // Hide when orbs are low, or when the MC has no worthwhile attack
      // (includes first player's turn 1, where attacking is illegal).
      if (orbs <= 2 || (orbs <= 3 && mcAttackValue < 22) || mcAttackValue < 10) tryMove(mc);
    } else if (mc.row === 'rearguard') {
      // Return only when healthy and the enemy board is thin; moving taps,
      // so the MC attacks from next turn. Range-1 MC in rear cannot attack.
      const enemyCount = E.unitsOf(state, 1 - p).filter(function (u) { return !u.isMC; }).length;
      if (orbs >= 4 && enemyCount <= 1 && cover >= 1) tryMove(mc);
    }
  }
  // 2) [起] effects (units, then BOND/HAND zone). Beneficial effects are
  //    used when their cost does not waste a good attack or gut the hand;
  //    choose-targets and cost objects are specified explicitly.
  E.unitsOf(state, p).slice().forEach(function (u) {
    if (state.phase !== 'action' || state.pendingChoice) return;
    if (!state.units[u.id]) return;
    const defs = (E.listActivateSkills ? E.listActivateSkills(state, u)
      : []).map(function (e) { return e.def; });
    defs.forEach(function (d, i) {
      if (state.phase !== 'action' || state.pendingChoice || !state.units[u.id]) return;
      if (d.oncePerTurn && u.usedEffects && u.usedEffects[d.id] === state.turn + ':' + state.active) return;
      tryActivate(state, p, act, u, d,
        { type: 'activate', player: p, unitId: u.id, effectIndex: i },
        { attackUnit: u });
    });
  });
  if (state.phase === 'action' && !state.pendingChoice) activateBondHand(state, p, act);
  // 3) Attacks by expected value, re-evaluated after each combat.
  let guard = 0;
  while (guard++ < 30 && state.phase === 'action') {
    let chosen = null;
    E.unitsOf(state, p).filter(function (u) { return !u.tapped; }).forEach(function (atk) {
      const best = bestAttackFor(state, p, atk);
      if (best && (!chosen || best.score > chosen.score)) chosen = best;
    });
    if (!chosen) break;
    // Attacking is nearly free (no counter-damage); only skip truly
    // hopeless swings that would waste a strong attacker's tap.
    if (chosen.score < 6) break;
    const r = act({ type: 'attack', player: p, attackerId: chosen.atk.id, targetId: chosen.def.id });
    if (!r.ok) break;
    if (state.pendingCombat && state.pendingCombat.stage === 'critical' && state.pendingCombat.attackerPlayer === p) {
      act(Object.assign({ type: 'critical', player: p }, decideCriticalAction(state, p)));
    }
    if (state.pendingCombat && state.pendingCombat.stage === 'evade') break; // defender decides
  }
  if (state.phase !== 'action' || state.pendingCombat) return;
  // 4) Leftover untapped units reposition (no attack was worth taking):
  //    pure ranged retreats behind cover, melee advances from the rear.
  E.unitsOf(state, p).slice().forEach(function (u) {
    if (state.phase !== 'action' || u.tapped || u.isMC) return;
    const range = String((E.effectiveRange ? E.effectiveRange(state, u) : null) || rangeOf(E.topCard(state, u)));
    const vanguards = E.unitsOf(state, p).filter(function (x) { return x.row === 'vanguard'; }).length;
    if ((range === '2' || range === '2-3' || range === '3') && u.row === 'vanguard' && vanguards > 1) tryMove(u);
    else if (range === '1' && u.row === 'rearguard') tryMove(u);
  });
}

/* Play one full AI turn. act(action) must dispatch and return result; it may auto-resolve
   opponent AI evade decisions. Returns when turn passes or combat awaits a human decision. */
function takeTurn(state, p, act) {
  const rawAct = act || function (a) { return E.dispatch(state, a); };
  // Resolve this player's pending choices as they arise (triggered effects
  // can queue them after any action); opponent choices are the caller's.
  act = function (a) {
    const r = rawAct(a);
    let g = 0;
    while (state.pendingChoice && state.pendingChoice.player === p && g++ < 20) {
      const r2 = rawAct(decideChoice(state, p));
      if (!r2.ok) {
        if (state.pendingChoice && state.pendingChoice.optional) {
          rawAct({ type: 'resolveChoice', player: p, uid: null });
        } else break;
      }
    }
    return r;
  };
  let guard = 0;
  while (guard++ < 40) {
    if (state.pendingChoice) {
      if (state.pendingChoice.player === p) { act(decideChoice(state, p)); continue; }
      return; // waiting on opponent choice
    }
    if (state.phase === 'ended' || state.active !== p) return;
    if (state.phase === 'bond') {
      const r = act({ type: 'placeBond', player: p, uid: chooseBond(state, p) });
      if (!r.ok) { // 防卡死：放絆被拒就跳過放絆推進階段
        const r2 = act({ type: 'placeBond', player: p, uid: null });
        if (!r2.ok) return;
      }
    } else if (state.phase === 'deploy') {
      deployPhase(state, p, act);
      if (state.phase === 'deploy') act({ type: 'endDeploy', player: p });
    } else if (state.phase === 'action') {
      actionPhase(state, p, act);
      if (state.pendingCombat) return; // waiting on defender (human or caller)
      if (state.phase === 'action' && state.active === p) act({ type: 'endTurn', player: p });
      return;
    } else return;
  }
}

const api = { decideMulligan, chooseBond, decideCritical, decideEvade,
  decideCriticalAction, decideEvadeAction, decideChoice, takeTurn };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.FEC_AI = api;
})(typeof window !== 'undefined' ? window : globalThis);
