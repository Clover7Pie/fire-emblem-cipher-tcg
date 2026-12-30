/* Heuristic AI. Works in browser (window.FEC_AI) and Node. */
(function (global) {
'use strict';
const E = (typeof module !== 'undefined' && module.exports) ? require('./engine.js') : global.FEC_Engine;

function num(v) { return (typeof v === 'number' && isFinite(v)) ? v : 0; } // X 數值（null）以 0 計
function cardValue(c) { return num(c.attack) + num(c.support) * 0.3 + num(c.deployCost) * 4; }

function decideMulligan(state, p) {
  const hand = state.players[p].hand.map(function (u) { return E.cardOf(state, u); });
  const mcColors = E.cardColors(state.cards[state.players[p].mcCode] || {});
  const hasMcColor = hand.some(function (c) {
    return E.cardColors(c).some(function (col) { return mcColors.includes(col); });
  });
  const cheap = hand.filter(function (c) { return c.deployCost != null && c.deployCost <= 2; }).length;
  return !(hasMcColor && cheap >= 2); // true = mulligan
}

function chooseBond(state, p) {
  const pl = state.players[p];
  if (!pl.hand.length) return null;
  const bondColors = E.faceUpBondColors(state, p);
  const handColors = {};
  pl.hand.forEach(function (u) {
    E.cardColors(E.cardOf(state, u)).forEach(function (col) { handColors[col] = (handColors[col] || 0) + 1; });
  });
  // Prefer: color we still need for deploying (missing face-up), then high deploy cost (least deployable soon),
  // but keep duplicates of field units for critical/evade if possible.
  const fieldNames = {};
  E.unitsOf(state, p).forEach(function (u) { fieldNames[E.unitName(state, u)] = true; });
  let best = null, bestScore = -1e9;
  pl.hand.forEach(function (uid) {
    const c = E.cardOf(state, uid);
    const cols = E.cardColors(c);
    let s = (c.deployCost == null ? 30 : num(c.deployCost) * 10) - cardValue(c) * 0.2;
    if (cols.some(function (col) { return !bondColors[col] && handColors[col] >= 2; })) s += 60; // unlock color
    if (fieldNames[c.unit]) s -= 45; // keep for critical/evade
    if (c.deployCost != null && c.deployCost <= pl.bonds.length + 1 && E.bondRequirementOk(state, p, c)) s -= 30; // deployable now
    if (s > bestScore) { bestScore = s; best = uid; }
  });
  // Late game with many bonds, sometimes skip to keep hand for critical/evade
  if (pl.bonds.length >= 7 && pl.hand.length <= 3) return null;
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
    let best = null;
    pl.hand.forEach(function (uid) {
      const c = E.cardOf(state, uid);
      if (!E.bondRequirementOk(state, p, c)) return; // 象徵檢查（全部象徵）
      const existing = fieldByName[c.unit];
      if (existing) {
        // class change / stack if stronger（費用 X 且無轉職費用者不可疊放）
        if (c.classChangeCost == null && c.deployCost == null) return;
        const cost = c.classChangeCost != null ? c.classChangeCost : num(c.deployCost);
        if (cost > budget) return;
        const gain = num(c.attack) - num(E.topCard(state, existing).attack);
        if (gain <= 0 && c.classChangeCost == null) return;
        const score = gain * 2 + (c.classChangeCost != null ? 25 : 0) - cost * 3;
        if (!best || score > best.score) best = { kind: 'classChange', uid, targetUnitId: existing.id, score };
      } else {
        if (c.deployCost == null) return; // 費用 X 不可通常出撃
        const cost = num(c.deployCost);
        if (cost > budget) return;
        const score = cardValue(c) - cost * 2;
        if (!best || score > best.score) best = { kind: 'deploy', uid, score, card: c };
      }
    });
    if (!best) break;
    let r;
    if (best.kind === 'classChange') r = act({ type: 'classChange', player: p, uid: best.uid, targetUnitId: best.targetUnitId });
    else {
      const range = String(best.card.range || '1');
      const row = ((range === '2' || range === '2-3' || range === '3') ||
        (range === '1-2' && num(best.card.attack) < 50)) ? 'rearguard' : 'vanguard';
      r = act({ type: 'deploy', player: p, uid: best.uid, row });
    }
    if (!r.ok) break;
  }
}

function decideCritical(state, p) {
  const c = state.pendingCombat; if (!c) return null;
  const atk = state.units[c.attackerId], def = state.units[c.defenderId];
  if (!atk || !def) return null;
  const ap = E.combatPower(state, 'atk'), dp = E.combatPower(state, 'def');
  if (ap <= 0) return null; // 戰鬥力0以下不可宣告必殺
  if (ap >= dp) return null; // already destroys
  if (ap + ap < dp) return null; // 必殺快照加算 ap 後仍不足（ap 為含支援的此時點戰鬥力）
  const dupes = E.duplicatesInHand(state, p, atk);
  if (!dupes.length) return null;
  const worth = def.isMC || num(E.topCard(state, def).attack) >= 50 || state.players[1 - p].orbs.length <= 1;
  return worth ? dupes[0] : null;
}

function decideEvade(state, p) {
  const c = state.pendingCombat; if (!c) return null;
  const def = state.units[c.defenderId]; if (!def) return null;
  const ap = E.combatPower(state, 'atk'), dp = E.combatPower(state, 'def');
  if (ap < dp) return null; // survives anyway
  const dupes = E.duplicatesInHand(state, p, def);
  if (!dupes.length) return null;
  if (def.isMC) return dupes[0]; // always protect MC / orbs
  if (num(E.topCard(state, def).attack) >= 60 && state.players[p].hand.length >= 3) return dupes[0];
  return null;
}

function actionPhase(state, p, act) {
  /* 移動會橫置（17.1.2）：每個單位移動與攻擊二選一。
     策略：先評估攻擊；只有「沒有可用攻擊」或「保護主人公價值高於其攻擊」時才移動，
     攻擊結束後剩餘未行動單位再移動佈位（不浪費攻擊機會）。 */
  function likelyDestroy(atk) {
    return E.legalAttackTargets(state, atk.id).some(function (tid) {
      const def = state.units[tid];
      return def && E.unitPower(state, atk) + 20 >= E.unitPower(state, def) + 20;
    });
  }
  function tryMove(u) {
    if (!u || u.tapped || state.phase !== 'action') return false;
    return act({ type: 'move', player: p, unitId: u.id }).ok;
  }
  // 1) 主人公保護：有前衛掩護時退後衛，但若主人公有可擊破的攻擊且寶玉不危急，先攻擊不移動。
  const mc = E.unitsOf(state, p).find(function (u) { return u.isMC; });
  if (mc && mc.row === 'vanguard' && !mc.tapped) {
    const othersFront = E.unitsOf(state, p).filter(function (u) { return u.row === 'vanguard' && u.id !== mc.id; }).length;
    const enemyFront = E.unitsOf(state, 1 - p).filter(function (u) { return u.row === 'vanguard'; }).length;
    const orbs = state.players[p].orbs.length;
    if (othersFront >= 1 && (orbs <= 4 || enemyFront >= 2) && (orbs <= 1 || !likelyDestroy(mc))) {
      tryMove(mc);
    }
  }
  // 2) [起]：抽牌/翻絆/加寶玉類先用（可能抽到必殺用同名卡）；費用對象以預設策略指定。
  //    橫置費用的 [起] 會犧牲該單位攻擊：僅在該單位無可用攻擊時使用（power 類同理）。
  E.unitsOf(state, p).slice().forEach(function (u) {
    if (state.phase !== 'action') return;
    const defs = E.effectsFor(state, E.codeOf(state, E.topUid(u))).filter(function (d) { return d.trigger === 'activate'; });
    defs.forEach(function (d, i) {
      if (state.phase !== 'action') return;
      const t = d.effect && d.effect.type;
      const useful = (t === 'draw' || t === 'flipBondUp' || t === 'addOrb') ||
        (t === 'power' && !E.legalAttackTargets(state, u.id).length);
      if (!useful) return;
      if (d.cost && d.cost.tap && (u.tapped || likelyDestroy(u))) return;
      if (u.tapped && d.cost && d.cost.tap) return;
      const action = { type: 'activate', player: p, unitId: u.id, effectIndex: i };
      if (d.cost && d.cost.discard) action.discardUids = E.chooseDefaultDiscard(state, p, d.cost.discard);
      if (d.cost && d.cost.flipBond) action.flipBondIndexes = E.chooseDefaultFlipBonds(state, p, d.cost.flipBond);
      act(action);
    });
  });
  // 3) 攻擊：strongest attackers first; prefer destroying, then MC.
  //    先攻第一回合 legalAttackTargets 為空，自動不攻擊。
  let guard = 0;
  while (guard++ < 30 && state.phase === 'action') {
    const attackers = E.unitsOf(state, p).filter(function (u) { return !u.tapped && E.legalAttackTargets(state, u.id).length; })
      .sort(function (a, b) { return E.unitPower(state, b) - E.unitPower(state, a); });
    if (!attackers.length) break;
    let chosen = null;
    attackers.forEach(function (atk) {
      E.legalAttackTargets(state, atk.id).forEach(function (tid) {
        const def = state.units[tid];
        const ap = E.unitPower(state, atk) + 20; // expected support ~20
        const dp = E.unitPower(state, def) + 20;
        let score = 0;
        if (ap >= dp) score += 100;
        if (def.isMC) score += 80 + (5 - state.players[1 - p].orbs.length) * 15;
        score += num(E.topCard(state, def).attack) * 0.5;
        if (ap < dp) score -= 60; // unlikely to destroy; still may attack MC late
        if (!chosen || score > chosen.score) chosen = { atk, def, score, likely: ap >= dp };
      });
    });
    if (!chosen) break;
    const hasDupe = E.duplicatesInHand(state, p, chosen.atk).length > 0;
    if (!chosen.likely && !hasDupe && !(chosen.def.isMC && state.turn >= 8)) break;
    const r = act({ type: 'attack', player: p, attackerId: chosen.atk.id, targetId: chosen.def.id });
    if (!r.ok) break;
    if (state.pendingCombat && state.pendingCombat.stage === 'critical' && state.pendingCombat.attackerPlayer === p) {
      act({ type: 'critical', player: p, uid: decideCritical(state, p) });
    }
    if (state.pendingCombat && state.pendingCombat.stage === 'evade') break; // defender decides
  }
  if (state.phase !== 'action' || state.pendingCombat) return;
  // 4) 剩餘未行動單位移動佈位（此時移動不再犧牲可用攻擊）：
  //    遠程（射程2/2-3/3）退後衛、近戰（射程1）進前衛、主人公退後衛（需掩護）。
  E.unitsOf(state, p).slice().forEach(function (u) {
    if (state.phase !== 'action' || u.tapped) return;
    const range = String(E.topCard(state, u).range || '1');
    const vanguards = E.unitsOf(state, p).filter(function (x) { return x.row === 'vanguard'; }).length;
    if (u.isMC) {
      const othersFront = E.unitsOf(state, p).filter(function (x) { return x.row === 'vanguard' && x.id !== u.id; }).length;
      if (u.row === 'vanguard' && othersFront >= 1) tryMove(u);
    } else if ((range === '2' || range === '2-3' || range === '3') && u.row === 'vanguard' && vanguards > 1) tryMove(u);
    else if (range === '1' && u.row === 'rearguard') tryMove(u);
  });
}

/* Play one full AI turn. act(action) must dispatch and return result; it may auto-resolve
   opponent AI evade decisions. Returns when turn passes or combat awaits a human decision. */
function takeTurn(state, p, act) {
  act = act || function (a) { return E.dispatch(state, a); };
  let guard = 0;
  while (guard++ < 10) {
    if (state.phase === 'ended' || state.active !== p) return;
    if (state.phase === 'bond') {
      const r = act({ type: 'placeBond', player: p, uid: chooseBond(state, p) });
      if (!r.ok) return;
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

const api = { decideMulligan, chooseBond, decideCritical, decideEvade, takeTurn };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.FEC_AI = api;
})(typeof window !== 'undefined' ? window : globalThis);
