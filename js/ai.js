/* Heuristic AI. Works in browser (window.FEC_AI) and Node. */
(function (global) {
'use strict';
const E = (typeof module !== 'undefined' && module.exports) ? require('./engine.js') : global.FEC_Engine;

function cardValue(c) { return (c.attack || 0) + (c.support || 0) * 0.3 + (c.deployCost || 0) * 4; }

function decideMulligan(state, p) {
  const hand = state.players[p].hand.map(function (u) { return E.cardOf(state, u); });
  const mcColor = (state.cards[state.players[p].mcCode] || {}).color;
  const hasMcColor = hand.some(function (c) { return c.color === mcColor; });
  const cheap = hand.filter(function (c) { return (c.deployCost || 9) <= 2; }).length;
  return !(hasMcColor && cheap >= 2); // true = mulligan
}

function chooseBond(state, p) {
  const pl = state.players[p];
  if (!pl.hand.length) return null;
  const bondColors = E.faceUpBondColors(state, p);
  const handColors = {};
  pl.hand.forEach(function (u) { const c = E.cardOf(state, u); handColors[c.color] = (handColors[c.color] || 0) + 1; });
  // Prefer: color we still need for deploying (missing face-up), then high deploy cost (least deployable soon),
  // but keep duplicates of field units for critical/evade if possible.
  const fieldNames = {};
  E.unitsOf(state, p).forEach(function (u) { fieldNames[E.unitName(state, u)] = true; });
  let best = null, bestScore = -1e9;
  pl.hand.forEach(function (uid) {
    const c = E.cardOf(state, uid);
    let s = (c.deployCost || 0) * 10 - cardValue(c) * 0.2;
    if (c.color && !bondColors[c.color] && handColors[c.color] >= 2) s += 60; // unlock color
    if (fieldNames[c.unit]) s -= 45; // keep for critical/evade
    if ((c.deployCost || 9) <= pl.bonds.length + 1 && c.color && bondColors[c.color]) s -= 30; // deployable now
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
    const bondColors = E.faceUpBondColors(state, p);
    const fieldByName = {};
    E.unitsOf(state, p).forEach(function (u) { fieldByName[E.unitName(state, u)] = u; });
    let best = null;
    pl.hand.forEach(function (uid) {
      const c = E.cardOf(state, uid);
      if (c.color && c.color !== '無色' && !bondColors[c.color]) return;
      const existing = fieldByName[c.unit];
      if (existing) {
        // class change / stack if stronger
        const cost = c.classChangeCost != null ? c.classChangeCost : (c.deployCost || 0);
        if (cost > budget) return;
        const gain = (c.attack || 0) - (E.topCard(state, existing).attack || 0);
        if (gain <= 0 && c.classChangeCost == null) return;
        const score = gain * 2 + (c.classChangeCost != null ? 25 : 0) - cost * 3;
        if (!best || score > best.score) best = { kind: 'classChange', uid, targetUnitId: existing.id, score };
      } else {
        const cost = c.deployCost || 0;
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
      const row = (range === '2' || (range === '1-2' && (best.card.attack || 0) < 50)) ? 'rearguard' : 'vanguard';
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
  if (ap >= dp) return null; // already destroys
  if (ap * 2 < dp) return null; // critical still not enough (note: engine doubles total incl. support; ap here pre-critical)
  const dupes = E.duplicatesInHand(state, p, atk);
  if (!dupes.length) return null;
  const worth = def.isMC || (E.topCard(state, def).attack || 0) >= 50 || state.players[1 - p].orbs.length <= 1;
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
  if ((E.topCard(state, def).attack || 0) >= 60 && state.players[p].hand.length >= 3) return dupes[0];
  return null;
}

function actionPhase(state, p, act) {
  // protect MC: retreat to rearguard when another vanguard can screen it
  const mc = E.unitsOf(state, p).find(function (u) { return u.isMC; });
  if (mc && mc.row === 'vanguard' && !mc.moved) {
    const othersFront = E.unitsOf(state, p).filter(function (u) { return u.row === 'vanguard' && u.id !== mc.id; }).length;
    const enemyFront = E.unitsOf(state, 1 - p).filter(function (u) { return u.row === 'vanguard'; }).length;
    if (othersFront >= 1 && (state.players[p].orbs.length <= 4 || enemyFront >= 2)) {
      act({ type: 'move', player: p, unitId: mc.id });
    }
  }
  // move ranged units to rearguard / melee to vanguard when sensible (once each)
  E.unitsOf(state, p).slice().forEach(function (u) {
    if (state.phase !== 'action') return;
    const range = String(E.topCard(state, u).range || '1');
    const vanguards = E.unitsOf(state, p).filter(function (x) { return x.row === 'vanguard'; }).length;
    if (range === '2' && u.row === 'vanguard' && vanguards > 1 && !u.moved) act({ type: 'move', player: p, unitId: u.id });
    else if (range === '1' && u.row === 'rearguard' && !u.moved) act({ type: 'move', player: p, unitId: u.id });
  });
  // activate [起] draw/power effects when free-ish
  E.unitsOf(state, p).slice().forEach(function (u) {
    if (state.phase !== 'action' || u.tapped) return;
    const defs = E.effectsFor(state, E.codeOf(state, E.topUid(u))).filter(function (d) { return d.trigger === 'activate'; });
    defs.forEach(function (d, i) {
      if (u.tapped) return;
      const t = d.effect && d.effect.type;
      if (t === 'draw' || t === 'flipBondUp' || t === 'addOrb') act({ type: 'activate', player: p, unitId: u.id, effectIndex: i });
      // power [起] only if unit cannot attack anything
      else if (t === 'power' && !E.legalAttackTargets(state, u.id).length) act({ type: 'activate', player: p, unitId: u.id, effectIndex: i });
    });
  });
  // attacks: strongest attackers first; prefer destroying, then MC, then weakest target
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
        score += (E.topCard(state, def).attack || 0) * 0.5;
        if (ap < dp) score -= 60; // unlikely to destroy; still may attack MC late
        if (!chosen || score > chosen.score) chosen = { atk, def, score, likely: ap >= dp };
      });
    });
    if (!chosen) break;
    // Don't waste attacks that almost certainly fail unless it's the MC and game is late,
    // or attacker has nothing else and hand has critical duplicate.
    const hasDupe = E.duplicatesInHand(state, p, chosen.atk).length > 0;
    if (!chosen.likely && !hasDupe && !(chosen.def.isMC && state.turn >= 8)) {
      // mark this attacker as done by tapping via a no-op: break to avoid loop.
      // Instead try: if no likely attack at all, end action phase.
      break;
    }
    const r = act({ type: 'attack', player: p, attackerId: chosen.atk.id, targetId: chosen.def.id });
    if (!r.ok) break;
    // combat decisions are resolved by caller loop (act wrapper may auto-resolve AI-vs-AI);
    // if still pending and it's our critical decision, decide here.
    if (state.pendingCombat && state.pendingCombat.stage === 'critical' && state.pendingCombat.attackerPlayer === p) {
      act({ type: 'critical', player: p, uid: decideCritical(state, p) });
    }
    if (state.pendingCombat && state.pendingCombat.stage === 'evade') {
      // defender decision belongs to opponent; caller (UI/sim) resolves. Stop attacking until resolved.
      break;
    }
  }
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
