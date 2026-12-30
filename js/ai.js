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
      const existing = fieldByName[c.unit];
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
      return mine ? -value : value;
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
    case 'discardHand':
      action.uid = pickDiscardUid(state, p, ch.candidateUids) || (ch.candidateUids || [])[0] || null;
      return action;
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
      const wantLow = type === 'handToBond' || type === 'discardChosen';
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
      if (ef.type === 'retreatSelf' || ef.type === 'destroySelf') return decline();
      if (cost.destroySelf || cost.retreatSelf) return decline();
      if (cost.discard && state.players[p].hand.length - cost.discard < 2 &&
          !(ef.type === 'draw' && (ef.amount || 1) > cost.discard)) return decline();
      if (cost.sendBondToRetreat && state.players[p].bonds.length <= 4) return decline();
      action.uid = 'activate';
      return action;
    }
    default:
      if (ch.candidateUnitIds && ch.candidateUnitIds.length) action.unitId = ch.candidateUnitIds[0];
      else if (ch.candidateUids && ch.candidateUids.length) action.uid = ch.candidateUids[0];
      else action.uid = null;
      return action;
  }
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
  // 2) [起] effects. Beneficial effects are used when their cost does not
  //    waste a good attack or gut the hand; choose-targets and cost
  //    objects are specified explicitly (engine rejects unspecified ones).
  E.unitsOf(state, p).slice().forEach(function (u) {
    if (state.phase !== 'action' || state.pendingChoice) return;
    if (!state.units[u.id]) return;
    const defs = E.effectsFor(state, E.codeOf(state, E.topUid(u))).filter(function (d) { return d.trigger === 'activate'; });
    defs.forEach(function (d, i) {
      if (state.phase !== 'action' || state.pendingChoice || !state.units[u.id]) return;
      const ef = d.effect || {};
      const t = ef.type;
      const cost = d.cost || {};
      const strong = t === 'draw' || t === 'destroyTarget' || t === 'addOrb' ||
        t === 'opponentDiscard' || t === 'recoverToHand' || t === 'deckToHand';
      const useful = strong || t === 'drawThenDiscard' || t === 'flipBondUp' ||
        t === 'untapSelf' || t === 'untapTarget' || t === 'tapTarget' ||
        t === 'retreatTarget' || t === 'bondToHand' || t === 'deployChosen' ||
        t === 'range' || t === 'canAttackBackLine' || t === 'chooseMoveAlly' ||
        t === 'chooseMoveEnemy' || t === 'revealOpponentTopMayRetreat' ||
        t === 'handToBondOptional' || t === 'composite' ||
        (t === 'power' && (ef.amount || 0) > 0);
      if (!useful) return;
      if (cost.destroySelf || cost.retreatSelf) return;
      if (d.oncePerTurn && u.usedEffects && u.usedEffects[d.id] === state.turn + ':' + state.active) return;
      if (E.conditionOk && !E.conditionOk(state, u, d.condition, {})) return;
      const best = bestAttackFor(state, p, u);
      const goodAttack = best && best.score >= 22;
      if (cost.tap && (u.tapped || (goodAttack && !strong))) return;
      if (cost.tapMainCharacter) {
        const mcU = E.unitsOf(state, p).find(function (x) { return x.isMC; });
        if (!mcU || mcU.tapped) return;
        const mcBest = bestAttackFor(state, p, mcU);
        if (mcBest && mcBest.score >= 22 && !strong) return;
      }
      if (cost.discard && state.players[p].hand.length - cost.discard < 2 && !strong) return;
      if ((cost.sendBondToRetreat || cost.sendFaceDownBondToRetreat) &&
          state.players[p].bonds.length <= 4 && !strong) return;
      const action = { type: 'activate', player: p, unitId: u.id, effectIndex: i };
      // Choose-target specification.
      if (d.target && d.target.indexOf('choose') === 0) {
        const multi = d.targetCount === 'any' || (d.targetCount || 1) > 1;
        const need = d.targetCount === 'any' ? 1 : (d.targetCount || 1);
        if (['chooseRetreatCard', 'chooseHandCard', 'chooseBondCard', 'chooseDeckCard'].includes(d.target)) {
          if (!E.legalTargetCards) return;
          const legal = E.legalTargetCards(state, u, d);
          if (legal.length < need) return;
          const wantLow = t === 'handToBond' || t === 'discardChosen';
          const sorted = legal.slice().sort(function (a, b) {
            const va = cardValue(E.cardOf(state, a)), vb = cardValue(E.cardOf(state, b));
            return wantLow ? va - vb : vb - va;
          });
          if (multi) action.targetUids = sorted.slice(0, d.targetCount === 'any' ? sorted.length : need);
          else action.targetUid = sorted[0];
        } else {
          if (!E.legalTargetUnits) return;
          const legal = E.legalTargetUnits(state, u, d);
          if (legal.length < need) return;
          const sorted = legal.slice().sort(function (a, b) {
            return unitChoiceScore(state, p, b, t, ef.amount || 0) -
                   unitChoiceScore(state, p, a, t, ef.amount || 0);
          });
          if (unitChoiceScore(state, p, sorted[0], t, ef.amount || 0) <= 0 && !strong) return;
          if (multi) action.targetUnitIds = sorted.slice(0, d.targetCount === 'any' ? sorted.length : need).map(function (x) { return x.id; });
          else action.targetUnitId = sorted[0].id;
        }
      }
      // Cost object specification (defaults exist, but pick sensibly).
      if (cost.discard) {
        const pool = state.players[p].hand.filter(function (uid) {
          return !E.cardMatchesFilter || E.cardMatchesFilter(state, u, uid, cost.discardFilter);
        });
        if (pool.length < cost.discard) return;
        const rest = pool.slice();
        action.discardUids = [];
        for (let k = 0; k < cost.discard; k++) {
          const pick = pickDiscardUid(state, p, rest);
          action.discardUids.push(pick);
          rest.splice(rest.indexOf(pick), 1);
        }
      }
      if (cost.flipBond) action.flipBondIndexes = E.chooseDefaultFlipBonds(state, p, cost.flipBond);
      if (cost.tapAlly && E.costTapAllyCandidates) {
        const pool = E.costTapAllyCandidates(state, u, cost.tapAlly);
        const needTap = cost.tapAlly.count || 1;
        if (pool.length < needTap) return;
        // Tap allies with the least valuable attack first.
        const sorted = pool.slice().sort(function (a, b) {
          const ba = bestAttackFor(state, p, a), bb = bestAttackFor(state, p, b);
          return (ba ? ba.score : 0) - (bb ? bb.score : 0);
        });
        if (sorted.slice(0, needTap).some(function (x) {
          const bx = bestAttackFor(state, p, x);
          return bx && bx.score >= 30 && !strong;
        })) return;
        action.costUnitIds = sorted.slice(0, needTap).map(function (x) { return x.id; });
      }
      act(action);
    });
  });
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
      act({ type: 'critical', player: p, uid: decideCritical(state, p) });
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

const api = { decideMulligan, chooseBond, decideCritical, decideEvade, decideChoice, takeTurn };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.FEC_AI = api;
})(typeof window !== 'undefined' ? window : globalThis);
