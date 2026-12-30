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
     trigger: 'aura'|'onAttack'|'onDefense'|'onSupportSuccess'|'activate'|'onDeploy'|'onDestroyEnemy'|'onDestroyed'|'onTurnStart',
     condition: { row:'vanguard'|'rearguard', targetIsMC:true, minBonds:n, color:'紅' },   // all optional
     cost: { tap:true, discard:1, flipBond:1 },                                            // activate only
     target: 'self'|'allAllies'|'otherAllies'|'allEnemies'|'supportedUnit',
     effect: { type:'power', amount:10, duration:'combat'|'turn' }
             | { type:'draw', amount:1 }
             | { type:'moveSelf' } | { type:'untapSelf' } | { type:'flipBondUp', amount:1 }
             | { type:'addOrb', amount:1 } | { type:'retreatSelf' }
   } ] }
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

function createGame(opts) {
  // opts: {cards, decks:[deckDef,deckDef], effects, seed, firstPlayer, names:[..]}
  const cards = opts.cards, effects = opts.effects || {};
  const rng = makeRng(opts.seed == null ? 12345 : opts.seed);
  const state = {
    cards, effects, rngStateSeed: opts.seed == null ? 12345 : opts.seed,
    _rng: rng, nextUid: 1, nextUnitId: 1,
    instances: {}, // uid -> code
    units: {},     // unitId -> unit
    players: [], turn: 0, active: opts.firstPlayer || 0, firstPlayer: opts.firstPlayer || 0,
    phase: 'mulligan', // mulligan|bond|deploy|action|combat|ended
    pendingCombat: null, winner: null, log: [], deployedCost: 0,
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
    // extract MC (first copy of deck.mc, must be deployCost 1 per rules; if missing, first card)
    let mcIdx = all.findIndex(function (u) { return state.instances[u] === deckDef.mc; });
    if (mcIdx < 0) mcIdx = 0;
    const mcUid = all.splice(mcIdx, 1)[0];
    shuffle(all, rng);
    const player = {
      name: (opts.names && opts.names[p]) || ('玩家' + (p + 1)),
      deckId: deckDef.id, mcCode: deckDef.mc,
      deck: all, hand: [], bonds: [], orbs: [], retreat: [], infinite: [], support: null,
    };
    state.players.push(player);
    const unit = newUnit(state, p, mcUid, 'vanguard', true);
    log(state, p, '主人公登場：' + cardName(state, mcUid), state.instances[mcUid]);
    void unit;
    drawCards(state, p, 6, true);
    for (let i = 0; i < 5; i++) { const u = takeTop(state, p); if (u) player.orbs.push(u); }
  }
  log(state, null, '開局：抽6張、寶玉5個。雙方可各換手1次。');
  return state;
}

function newUnit(state, owner, uid, row, isMC) {
  const id = 'u' + (state.nextUnitId++);
  const unit = { id, owner, stack: [uid], row, tapped: false, moved: false, isMC: !!isMC, tempPower: 0, manualPower: 0 };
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
  state.players[p].bonds.forEach(function (b) { if (b.faceUp) { const c = cardOf(state, b.uid); if (c.color) s[c.color] = true; } });
  return s;
}
function checkForcedMarch(state, p) {
  const us = unitsOf(state, p);
  if (us.length && !us.some(function (u) { return u.row === 'vanguard'; })) {
    us.forEach(function (u) { u.row = 'vanguard'; });
    log(state, p, '前衛全滅：後衛全員強制進軍至前衛。');
  }
}

/* ---------- power calculation (base + aura + temp + manual) ---------- */
function conditionOk(state, unit, cond, ctx) {
  if (!cond) return true;
  if (cond.row && unit.row !== cond.row) return false;
  if (cond.minBonds != null && state.players[unit.owner].bonds.length < cond.minBonds) return false;
  if (cond.targetIsMC && !(ctx && ctx.targetUnit && ctx.targetUnit.isMC)) return false;
  if (cond.color && topCard(state, unit).color !== cond.color) return false;
  if (cond.supportSide && !(ctx && ctx.supportSide === cond.supportSide)) return false;
  if (cond.targetRow && !(ctx && ctx.targetUnit && ctx.targetUnit.row === cond.targetRow)) return false;
  if (cond.targetAffinity) {
    const tc = ctx && ctx.targetUnit ? topCard(state, ctx.targetUnit) : null;
    if (!tc || !(tc.affinities || []).includes(cond.targetAffinity)) return false;
  }
  if (cond.targetColor) {
    const tc = ctx && ctx.targetUnit ? topCard(state, ctx.targetUnit) : null;
    if (!tc || tc.color !== cond.targetColor) return false;
  }
  return true;
}
function effectsFor(state, code) { return (state.effects && state.effects[code]) || []; }
function hasAutoEffect(state, code) { return effectsFor(state, code).length > 0; }
function auraPower(state, unit) {
  let sum = 0;
  unitsOf(state, unit.owner).forEach(function (src) {
    effectsFor(state, codeOf(state, topUid(src))).forEach(function (e) {
      if (e.trigger !== 'aura' || !e.effect || e.effect.type !== 'power') return;
      if (!conditionOk(state, src, e.condition, null)) return;
      const t = e.target || 'self';
      if (t === 'self' && src.id !== unit.id) return;
      if (t === 'otherAllies' && src.id === unit.id) return;
      if (t !== 'self' && t !== 'allAllies' && t !== 'otherAllies') return;
      sum += e.effect.amount || 0;
    });
  });
  return sum;
}
function unitPower(state, unit) {
  const c = topCard(state, unit);
  return (c.attack || 0) + auraPower(state, unit) + (unit.tempPower || 0) + (unit.manualPower || 0);
}

/* ---------- generic effect application ---------- */
function applyEffect(state, srcUnit, def, ctx) {
  // ctx: {combatPowerBonus:{unitId:amount}, supportedUnit, targetUnit}
  const owner = srcUnit.owner, ef = def.effect || {};
  const label = def.name_zh || def.name_en || def.id || '效果';
  const srcCode = codeOf(state, topUid(srcUnit));
  function powerTo(unit, amount) {
    if (!unit) return;
    if (ef.duration === 'turn') unit.tempPower = (unit.tempPower || 0) + amount;
    else if (ctx && ctx.combatPowerBonus) ctx.combatPowerBonus[unit.id] = (ctx.combatPowerBonus[unit.id] || 0) + amount;
    else unit.tempPower = (unit.tempPower || 0) + amount;
    log(state, owner, '[' + label + '] ' + unitName(state, unit) + ' 戰鬥力' + (amount >= 0 ? '+' : '') + amount + '。', srcCode);
  }
  switch (ef.type) {
    case 'power': {
      const t = def.target || 'self';
      if (t === 'self') powerTo(srcUnit, ef.amount || 0);
      else if (t === 'supportedUnit') powerTo(ctx && ctx.supportedUnit, ef.amount || 0);
      else if (t === 'allAllies') unitsOf(state, owner).forEach(function (u) { powerTo(u, ef.amount || 0); });
      else if (t === 'otherAllies') unitsOf(state, owner).forEach(function (u) { if (u.id !== srcUnit.id) powerTo(u, ef.amount || 0); });
      else if (t === 'allEnemies') unitsOf(state, 1 - owner).forEach(function (u) { powerTo(u, ef.amount || 0); });
      break;
    }
    case 'draw': drawCards(state, owner, ef.amount || 1); log(state, owner, '[' + label + '] 抽' + (ef.amount || 1) + '張。', srcCode); break;
    case 'moveSelf': srcUnit.row = srcUnit.row === 'vanguard' ? 'rearguard' : 'vanguard'; log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) + ' 移動至' + (srcUnit.row === 'vanguard' ? '前衛' : '後衛') + '。', srcCode); checkForcedMarch(state, owner); break;
    case 'untapSelf': srcUnit.tapped = false; log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) + ' 重置。', srcCode); break;
    case 'flipBondUp': {
      let n = ef.amount || 1;
      state.players[owner].bonds.forEach(function (b) { if (n > 0 && !b.faceUp) { b.faceUp = true; n--; } });
      log(state, owner, '[' + label + '] 翻開絆。', srcCode); break;
    }
    case 'addOrb': {
      for (let i = 0; i < (ef.amount || 1); i++) { const u = takeTop(state, owner); if (u) state.players[owner].orbs.push(u); }
      log(state, owner, '[' + label + '] 寶玉+' + (ef.amount || 1) + '（現' + state.players[owner].orbs.length + '）。', srcCode); break;
    }
    case 'retreatSelf': destroyUnit(state, srcUnit, null, true); log(state, owner, '[' + label + '] ' + unitName(state, srcUnit) + ' 退避。', srcCode); break;
    default: log(state, owner, '[' + label + '] 效果類型 ' + ef.type + ' 未自動執行，請手動處理。', srcCode);
  }
}
function triggerEffects(state, unit, trigger, ctx) {
  effectsFor(state, codeOf(state, topUid(unit))).forEach(function (def) {
    if (def.trigger !== trigger) return;
    if (!conditionOk(state, unit, def.condition, ctx)) return;
    applyEffect(state, unit, def, ctx || {});
  });
}

function destroyUnit(state, unit, killerUnit, isRetreatEffect) {
  const owner = unit.owner, pl = state.players[owner];
  if (unit.isMC && !isRetreatEffect) {
    // break orb; MC stays
    if (pl.orbs.length) {
      const orb = pl.orbs.pop();
      pl.hand.push(orb);
      log(state, owner, '主人公被擊破！寶玉破裂（剩' + pl.orbs.length + '），寶玉卡加入手牌。', codeOf(state, topUid(unit)));
    } else {
      state.winner = 1 - owner; state.phase = 'ended';
      log(state, owner, '寶玉0時主人公被擊破——敗北。');
    }
    return 'orb';
  }
  unit.stack.forEach(function (uid) { pl.retreat.push(uid); });
  log(state, owner, unitName(state, unit) + ' 被擊破，進入退避區。', codeOf(state, topUid(unit)));
  const saved = Object.assign({}, unit);
  delete state.units[unit.id];
  triggerEffects(state, saved, 'onDestroyed', {});
  checkForcedMarch(state, owner);
  return 'destroyed';
}

/* ---------- turn flow ---------- */
function startTurn(state, p) {
  state.active = p; state.deployedCost = 0; state.bondPlaced = false;
  unitsOf(state, p).forEach(function (u) { u.tapped = false; u.moved = false; u.tempPower = 0; });
  const isFirstTurnOfGame = state.turn === 1 && p === state.firstPlayer;
  if (!isFirstTurnOfGame) drawCards(state, p, 1);
  else log(state, p, '先攻第一回合：開始階段不抽牌。');
  unitsOf(state, p).slice().forEach(function (u) { triggerEffects(state, u, 'onTurnStart', {}); });
  state.phase = 'bond';
  log(state, p, '— 第' + state.turn + '回合（' + state.players[p].name + '）絆階段 —');
}

/* ---------- main dispatch ---------- */
function dispatch(state, action) {
  if (state.phase === 'ended' && action.type !== 'surrender') return err('對局已結束');
  const p = action.player;
  switch (action.type) {

    case 'mulligan': {
      if (state.phase !== 'mulligan') return err('不在換手階段');
      if (state.mulliganDone[p]) return err('已決定換手');
      state.mulliganDone[p] = true;
      if (action.doIt) {
        const pl = state.players[p];
        pl.deck = shuffle(pl.deck.concat(pl.hand.splice(0)), state._rng);
        drawCards(state, p, 6, true);
        log(state, p, '換手：手牌洗回牌組，重新抽6張。');
      } else log(state, p, '不換手。');
      if (state.mulliganDone[0] && state.mulliganDone[1]) { state.turn = 1; startTurn(state, state.firstPlayer); }
      return ok();
    }

    case 'placeBond': {
      if (state.phase !== 'bond' || p !== state.active) return err('不在絆階段');
      if (action.uid) {
        const pl = state.players[p], i = pl.hand.indexOf(action.uid);
        if (i < 0) return err('手牌中沒有這張卡');
        pl.hand.splice(i, 1);
        pl.bonds.push({ uid: action.uid, faceUp: true });
        log(state, p, '放置絆：' + cardName(state, action.uid) + '（絆共' + pl.bonds.length + '）。', codeOf(state, action.uid));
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
      const cost = card.deployCost || 0;
      if (state.deployedCost + cost > pl.bonds.length) return err('費用不足：本回合已用' + state.deployedCost + '＋' + cost + ' > 絆' + pl.bonds.length);
      if (card.color && card.color !== '無色' && !faceUpBondColors(state, p)[card.color])
        return err('需要表側的' + card.color + '絆才能出撃' + (card.name_zh || card.name_en));
      if (unitsOf(state, p).some(function (u) { return unitName(state, u) === card.unit; }))
        return err('同角色單位已在場（' + card.unit + '），不可重複出撃；可改升級/轉職');
      pl.hand.splice(i, 1); state.deployedCost += cost;
      const unit = newUnit(state, p, action.uid, action.row === 'rearguard' ? 'rearguard' : 'vanguard', false);
      log(state, p, '出撃：' + cardName(state, action.uid) + '（費用' + cost + '）至' + (unit.row === 'vanguard' ? '前衛' : '後衛') + '。', card.code);
      triggerEffects(state, unit, 'onDeploy', {});
      return ok();
    }

    case 'classChange': {
      if (state.phase !== 'deploy' || p !== state.active) return err('不在出撃階段');
      const pl = state.players[p], i = pl.hand.indexOf(action.uid);
      const target = state.units[action.targetUnitId];
      if (i < 0 || !target || target.owner !== p) return err('升級/轉職目標不正確');
      const card = cardOf(state, action.uid);
      if (card.unit !== unitName(state, target)) return err('只能疊放在同角色單位上');
      const isCC = card.classChangeCost != null;
      const cost = isCC ? card.classChangeCost : (card.deployCost || 0);
      if (state.deployedCost + cost > pl.bonds.length) return err('費用不足（需' + cost + '）');
      if (card.color && card.color !== '無色' && !faceUpBondColors(state, p)[card.color])
        return err('需要表側的' + card.color + '絆');
      pl.hand.splice(i, 1); state.deployedCost += cost;
      target.stack.push(action.uid); target.tapped = false;
      log(state, p, (isCC ? '轉職' : '升級疊放') + '：' + cardName(state, action.uid) + '（費用' + cost + '）。', card.code);
      if (isCC) { drawCards(state, p, 1); log(state, p, '轉職獎勵：抽1張。'); }
      triggerEffects(state, target, 'onDeploy', {});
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
      if (unit.moved) return err('該單位本回合已移動過');
      unit.moved = true;
      unit.row = unit.row === 'vanguard' ? 'rearguard' : 'vanguard';
      log(state, p, unitName(state, unit) + ' 移動至' + (unit.row === 'vanguard' ? '前衛' : '後衛') + '。', codeOf(state, topUid(unit)));
      checkForcedMarch(state, p);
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
      const onceKey = state.turn + ':' + state.active;
      if (def.oncePerTurn && unit.usedEffects && unit.usedEffects[def.id] === onceKey) return err('此效果每回合只能使用1次');
      const cost = def.cost || {};
      if (cost.tap && unit.tapped) return err('單位已橫置，無法支付[橫置]費用');
      const pl = state.players[p];
      if (cost.discard && pl.hand.length < cost.discard) return err('手牌不足以支付棄牌費用');
      if (cost.flipBond && pl.bonds.filter(function (b) { return b.faceUp; }).length < cost.flipBond) return err('表側絆不足以支付翻絆費用');
      if (cost.tap) unit.tapped = true;
      if (cost.discard) { const d = pl.hand.splice(0, cost.discard); d.forEach(function (u) { pl.retreat.push(u); }); log(state, p, '支付費用：棄' + cost.discard + '張手牌。'); }
      if (cost.flipBond) { let n = cost.flipBond; pl.bonds.forEach(function (b) { if (n > 0 && b.faceUp) { b.faceUp = false; n--; } }); log(state, p, '支付費用：翻' + cost.flipBond + '張絆為裏側。'); }
      log(state, p, '發動[起] ' + (def.name_zh || def.name_en || ''), codeOf(state, topUid(unit)));
      if (def.oncePerTurn) { unit.usedEffects = unit.usedEffects || {}; unit.usedEffects[def.id] = onceKey; }
      applyEffect(state, unit, def, {});
      return ok();
    }

    case 'attack': {
      if (state.phase !== 'action' || p !== state.active) return err('不在行動階段');
      const atk = state.units[action.attackerId], def = state.units[action.targetId];
      if (!atk || atk.owner !== p || !def || def.owner === p) return err('攻擊/防禦單位不正確');
      if (atk.tapped) return err('攻擊單位已橫置');
      const dist = attackDistance(atk, def);
      if (!rangeIncludes(topCard(state, atk).range, dist))
        return err('射程不足：距離' + dist + '，射程' + (topCard(state, atk).range || '-'));
      atk.tapped = true;
      const combat = {
        attackerId: atk.id, defenderId: def.id, attackerPlayer: p, defenderPlayer: 1 - p,
        stage: 'critical', critical: false, evaded: false,
        atkSupportUid: null, defSupportUid: null, atkSupportBonus: 0, defSupportBonus: 0,
        atkSupportOk: false, defSupportOk: false, combatPowerBonus: {},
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
        if (sc.unit && sc.unit === unitName(state, unit)) {
          log(state, owner, '支援翻牌：' + cardName(state, uid) + ' 與單位同角色，支援失敗。', sc.code);
        } else {
          combat[side + 'SupportOk'] = true;
          combat[side + 'SupportBonus'] = sc.support || 0;
          log(state, owner, '支援成功：' + cardName(state, uid) + '，支援力+' + (sc.support || 0) + '。', sc.code);
          // support-success effects defined on the support card itself
          effectsFor(state, sc.code).filter(function (d) { return d.trigger === 'onSupportSuccess'; })
            .forEach(function (d) {
              // temporary pseudo-unit so applyEffect can log/owner correctly
              const pseudo = { id: 'support-' + uid, owner, stack: [uid], row: unit.row, tapped: false, tempPower: 0 };
              const ctx = { combatPowerBonus: combat.combatPowerBonus, supportedUnit: unit, targetUnit: side === 'atk' ? def : atk, supportSide: side === 'atk' ? 'attack' : 'defense' };
              if (!conditionOk(state, pseudo, d.condition, ctx)) return;
              applyEffect(state, pseudo, d, ctx);
            });
        }
      });
      triggerEffects(state, atk, 'onAttack', { combatPowerBonus: combat.combatPowerBonus, targetUnit: def });
      triggerEffects(state, def, 'onDefense', { combatPowerBonus: combat.combatPowerBonus, targetUnit: atk });
      log(state, null, '目前戰鬥力：攻擊方' + combatPower(state, 'atk') + ' vs 防禦方' + combatPower(state, 'def') + '。攻擊方可宣告必殺攻擊。');
      return ok();
    }

    case 'critical': {
      const c = state.pendingCombat;
      if (!c || c.stage !== 'critical' || p !== c.attackerPlayer) return err('不在必殺攻擊宣告時機');
      if (action.uid) {
        const atk = state.units[c.attackerId], pl = state.players[p], i = pl.hand.indexOf(action.uid);
        if (i < 0) return err('手牌中沒有這張卡');
        if (cardOf(state, action.uid).unit !== unitName(state, atk)) return err('必殺攻擊需棄1張與攻擊單位同角色的手牌');
        pl.hand.splice(i, 1); pl.retreat.push(action.uid); c.critical = true;
        log(state, p, '必殺攻擊！棄' + cardName(state, action.uid) + '，戰鬥力翻倍（' + combatPower(state, 'atk') + '）。', codeOf(state, action.uid));
      } else log(state, p, '不宣告必殺攻擊。');
      c.stage = 'evade';
      log(state, null, '防禦方可宣告神速迴避。');
      return ok();
    }

    case 'evade': {
      const c = state.pendingCombat;
      if (!c || c.stage !== 'evade' || p !== c.defenderPlayer) return err('不在神速迴避宣告時機');
      if (action.uid) {
        const def = state.units[c.defenderId], pl = state.players[p], i = pl.hand.indexOf(action.uid);
        if (i < 0) return err('手牌中沒有這張卡');
        if (cardOf(state, action.uid).unit !== unitName(state, def)) return err('神速迴避需棄1張與防禦單位同角色的手牌');
        pl.hand.splice(i, 1); pl.retreat.push(action.uid); c.evaded = true;
        log(state, p, '神速迴避！棄' + cardName(state, action.uid) + '，迴避擊破。', codeOf(state, action.uid));
      }
      return resolveCombat(state);
    }

    case 'endTurn': {
      if ((state.phase !== 'action' && state.phase !== 'deploy') || p !== state.active) return err('現在不能結束回合');
      unitsOf(state, p).forEach(function (u) { u.tempPower = 0; });
      log(state, p, '結束回合。');
      const next = 1 - p;
      if (next === state.firstPlayer) state.turn++;
      startTurn(state, next);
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
  const c = state.pendingCombat; if (!c) return 0;
  const unit = state.units[side === 'atk' ? c.attackerId : c.defenderId];
  if (!unit) return 0;
  let v = unitPower(state, unit) + (side === 'atk' ? c.atkSupportBonus : c.defSupportBonus) + (c.combatPowerBonus[unit.id] || 0);
  if (side === 'atk' && c.critical) v *= 2;
  return v;
}

function resolveCombat(state) {
  const c = state.pendingCombat;
  const atk = state.units[c.attackerId], def = state.units[c.defenderId];
  const ap = combatPower(state, 'atk'), dp = combatPower(state, 'def');
  log(state, null, '戰鬥結算：' + ap + ' vs ' + dp + (c.evaded ? '（已迴避）' : '') + '。');
  let destroyed = false;
  if (!c.evaded && def && ap >= dp) {
    destroyed = true;
    const wasMC = def.isMC;
    destroyUnit(state, def, atk, false);
    if (atk && state.units[atk.id]) triggerEffects(state, atk, 'onDestroyEnemy', { targetUnit: def });
    void wasMC;
  } else if (!c.evaded) log(state, null, '戰鬥力不足，未能擊破。');
  // support cards to retreat
  [c.attackerPlayer, c.defenderPlayer].forEach(function (owner) {
    const pl = state.players[owner];
    if (pl.support) { pl.retreat.push(pl.support); pl.support = null; }
  });
  log(state, null, '支援卡進入退避區。');
  state.pendingCombat = null;
  if (state.phase !== 'ended') state.phase = 'action';
  return ok([{ destroyed }]);
}

/* ---------- manual operations (for unautomated effects) ---------- */
function manual(state, action) {
  const p = action.player, pl = state.players[p];
  const note = '（手動處理）';
  switch (action.kind) {
    case 'draw': drawCards(state, p, action.amount || 1); log(state, p, note + '抽' + (action.amount || 1) + '張。'); return ok();
    case 'discard': {
      const i = pl.hand.indexOf(action.uid); if (i < 0) return err('手牌中沒有這張卡');
      pl.hand.splice(i, 1); pl.retreat.push(action.uid);
      log(state, p, note + '棄掉' + cardName(state, action.uid) + '。', codeOf(state, action.uid)); return ok();
    }
    case 'adjustPower': {
      const u = state.units[action.unitId]; if (!u) return err('單位不存在');
      u.manualPower = (u.manualPower || 0) + (action.amount || 0);
      log(state, p, note + unitName(state, u) + ' 戰鬥力調整' + (action.amount >= 0 ? '+' : '') + action.amount + '（手動修正累計' + u.manualPower + '）。', codeOf(state, topUid(u)));
      return ok();
    }
    case 'moveUnit': {
      const u = state.units[action.unitId]; if (!u) return err('單位不存在');
      u.row = u.row === 'vanguard' ? 'rearguard' : 'vanguard';
      log(state, p, note + unitName(state, u) + ' 移動至' + (u.row === 'vanguard' ? '前衛' : '後衛') + '。', codeOf(state, topUid(u)));
      checkForcedMarch(state, u.owner); return ok();
    }
    case 'tap': case 'untap': {
      const u = state.units[action.unitId]; if (!u) return err('單位不存在');
      u.tapped = action.kind === 'tap';
      log(state, p, note + unitName(state, u) + (u.tapped ? ' 橫置。' : ' 重置。'), codeOf(state, topUid(u))); return ok();
    }
    case 'flipBond': {
      const b = pl.bonds[action.index]; if (!b) return err('絆不存在');
      b.faceUp = !b.faceUp;
      log(state, p, note + '絆翻為' + (b.faceUp ? '表側' : '裏側') + '。', codeOf(state, b.uid)); return ok();
    }
    case 'retreatUnit': {
      const u = state.units[action.unitId]; if (!u) return err('單位不存在');
      destroyUnit(state, u, null, true); log(state, p, note + '單位退避。'); return ok();
    }
    case 'breakOrb': {
      if (pl.orbs.length) { pl.hand.push(pl.orbs.pop()); log(state, p, note + '寶玉破裂加入手牌（剩' + pl.orbs.length + '）。'); }
      else { state.winner = 1 - p; state.phase = 'ended'; log(state, p, note + '寶玉0再破——敗北。'); }
      return ok();
    }
    case 'addOrb': {
      const u = takeTop(state, p); if (u) pl.orbs.push(u);
      log(state, p, note + '寶玉+1（現' + pl.orbs.length + '）。'); return ok();
    }
    case 'toInfinite': {
      const i = pl.hand.indexOf(action.uid); if (i < 0) return err('手牌中沒有這張卡');
      pl.hand.splice(i, 1); pl.infinite.push(action.uid);
      log(state, p, note + cardName(state, action.uid) + ' 移至無限區。', codeOf(state, action.uid)); return ok();
    }
    default: return err('未知手動操作 ' + action.kind);
  }
}

/* ---------- helpers for UI/AI ---------- */
function legalAttackTargets(state, attackerId) {
  const atk = state.units[attackerId]; if (!atk || atk.tapped) return [];
  return unitsOf(state, 1 - atk.owner).filter(function (d) {
    return rangeIncludes(topCard(state, atk).range, attackDistance(atk, d));
  }).map(function (d) { return d.id; });
}
function duplicatesInHand(state, p, unit) {
  const name = unitName(state, unit);
  return state.players[p].hand.filter(function (uid) { return cardOf(state, uid).unit === name; });
}

const api = {
  createGame, dispatch, combatPower, unitPower, auraPower, legalAttackTargets, duplicatesInHand,
  unitsOf, topCard, topUid, cardOf, codeOf, cardName, unitName, faceUpBondColors,
  rangeIncludes, attackDistance, effectsFor, hasAutoEffect, makeRng, shuffle,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.FEC_Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
