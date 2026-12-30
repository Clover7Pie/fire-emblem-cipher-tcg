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
  const unit = { id, owner, stack: [uid], row, tapped: false, isMC: !!isMC, tempPower: 0, manualPower: 0 };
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
    if (b.faceUp) cardSymbols(cardOf(state, b.uid)).forEach(function (sym) { s[sym] = true; });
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
  const symbols = cardSymbols(card);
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
  if (cond.row && unit.row !== cond.row) return false;
  if (cond.minBonds != null && state.players[unit.owner].bonds.length < cond.minBonds) return false;
  if (cond.targetIsMC && !(ctx && ctx.targetUnit && ctx.targetUnit.isMC)) return false;
  if (cond.color && !cardColors(topCard(state, unit)).includes(cond.color)) return false;
  if (cond.supportSide && !(ctx && ctx.supportSide === cond.supportSide)) return false;
  if (cond.targetRow && !(ctx && ctx.targetUnit && ctx.targetUnit.row === cond.targetRow)) return false;
  if (cond.targetAffinity) {
    const tc = ctx && ctx.targetUnit ? topCard(state, ctx.targetUnit) : null;
    if (!tc || !(tc.affinities || []).includes(cond.targetAffinity)) return false;
  }
  if (cond.targetColor) {
    const tc = ctx && ctx.targetUnit ? topCard(state, ctx.targetUnit) : null;
    if (!tc || !cardColors(tc).includes(cond.targetColor)) return false;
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
  return num(c.attack) + auraPower(state, unit) + (unit.tempPower || 0) + (unit.manualPower || 0);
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
      // 9.3.1.2.1：寶玉0時主人公進退避區，之後因主人公不在戰場而敗北（3.1.1）。
      unit.stack.forEach(function (uid) { pl.retreat.push(uid); });
      delete state.units[unit.id];
      state.winner = 1 - owner; state.phase = 'ended';
      log(state, owner, '寶玉0時主人公被擊破，進入退避區——敗北。', codeOf(state, topUid(unit)));
      return 'destroyed';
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
  // 剛結束回合的玩家成為非回合玩家，此時補做強制進軍檢查（9.6）。
  checkForcedMarch(state, 1 - p);
  unitsOf(state, p).forEach(function (u) { u.tapped = false; u.tempPower = 0; });
  const isFirstTurnOfGame = state.turn === 1 && p === state.firstPlayer;
  if (!isFirstTurnOfGame) drawCards(state, p, 1);
  else log(state, p, '先攻第一回合：開始階段不抽牌。');
  unitsOf(state, p).slice().forEach(function (u) { triggerEffects(state, u, 'onTurnStart', {}); });
  state.phase = 'bond';
  log(state, p, '— 第' + state.turn + '回合（' + state.players[p].name + '）絆階段 —');
  checkEmptyDeckDefeat(state);
}

/* 費用選牌預設策略（21.5.1.1.3：費用對象由使用者選擇；
   activate 動作可帶 discardUids / flipBondIndexes 指定，未指定時用此預設，AI 亦用此策略）：
   棄牌優先棄非場上角色同名（保留必殺/迴避用）、費用高者；翻絆優先翻象徵/顏色重複的表側絆。 */
function chooseDefaultDiscard(state, p, n) {
  const fieldNames = {};
  unitsOf(state, p).forEach(function (u) { fieldNames[unitName(state, u)] = true; });
  return state.players[p].hand.slice().sort(function (a, b) {
    const ca = cardOf(state, a), cb = cardOf(state, b);
    const score = function (c) {
      return (fieldNames[c.unit] ? -1000 : 0) + (c.deployCost == null ? -100 : num(c.deployCost) * 10) + num(c.attack) * 0.1;
    };
    return score(cb) - score(ca);
  }).slice(0, n);
}
function chooseDefaultFlipBonds(state, p, n) {
  const pl = state.players[p];
  const symCount = {}, colorCount = {};
  pl.bonds.forEach(function (b) {
    if (!b.faceUp) return;
    const c = cardOf(state, b.uid);
    cardSymbols(c).forEach(function (s) { symCount[s] = (symCount[s] || 0) + 1; });
    cardColors(c).forEach(function (col) { colorCount[col] = (colorCount[col] || 0) + 1; });
  });
  return pl.bonds.map(function (b, i) { return { b, i }; })
    .filter(function (x) { return x.b.faceUp; })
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

/* ---------- main dispatch ---------- */
function dispatch(state, action) {
  if (state.phase === 'ended' && action.type !== 'surrender') return err('對局已結束');
  const p = action.player;
  switch (action.type) {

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
          for (let i = 0; i < 5; i++) { const u = takeTop(state, q); if (u) state.players[q].orbs.push(u); }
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
      if (card.deployCost == null)
        return err('出撃費用為' + (card.deployCostRaw || 'X') + '，不可通常出撃（需效果/手動處理，未自動）');
      const cost = num(card.deployCost);
      if (state.deployedCost + cost > pl.bonds.length) return err('費用不足：本回合已用' + state.deployedCost + '＋' + cost + ' > 絆' + pl.bonds.length);
      if (!bondRequirementOk(state, p, card))
        return err(bondRequirementText(card) + '才能出撃' + (card.name_zh || card.name_en));
      if (unitsOf(state, p).some(function (u) { return unitName(state, u) === card.unit; }))
        return err('同角色單位已在場（' + card.unit + '），不可重複出撃；可改升級/轉職');
      pl.hand.splice(i, 1); state.deployedCost += cost;
      const unit = newUnit(state, p, action.uid, action.row === 'rearguard' ? 'rearguard' : 'vanguard', false);
      log(state, p, '出撃：' + cardName(state, action.uid) + '（費用' + cost + '）至' + (unit.row === 'vanguard' ? '前衛' : '後衛') + '。', card.code);
      triggerEffects(state, unit, 'onDeploy', {});
      checkEmptyDeckDefeat(state);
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
      if (!isCC && card.deployCost == null)
        return err('出撃費用為' + (card.deployCostRaw || 'X') + '且無轉職費用，不可升級疊放（需效果/手動處理，未自動）');
      const cost = isCC ? num(card.classChangeCost) : num(card.deployCost);
      if (state.deployedCost + cost > pl.bonds.length) return err('費用不足（需' + cost + '）');
      if (!bondRequirementOk(state, p, card))
        return err(bondRequirementText(card) + '才能升級/轉職');
      pl.hand.splice(i, 1); state.deployedCost += cost;
      // 14.2.2：卡片狀態（含橫置/所在區域）全部繼承，不重置；
      // 14.2.3：被修正的卡片資訊回復（清 tempPower/usedEffects；manualPower 為手動修正工具，保留並明標）。
      target.stack.push(action.uid);
      target.tempPower = 0; target.usedEffects = {};
      log(state, p, (isCC ? '轉職' : '升級疊放') + '：' + cardName(state, action.uid) + '（費用' + cost + '）。', card.code);
      if (isCC) { drawCards(state, p, 1); log(state, p, '轉職獎勵：抽1張。'); }
      triggerEffects(state, target, 'onDeploy', {});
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
      const onceKey = state.turn + ':' + state.active;
      if (def.oncePerTurn && unit.usedEffects && unit.usedEffects[def.id] === onceKey) return err('此效果每回合只能使用1次');
      const cost = def.cost || {};
      if (cost.tap && unit.tapped) return err('單位已橫置，無法支付[橫置]費用');
      const pl = state.players[p];
      // 費用對象由使用者選擇（21.5.1.1.3）：action.discardUids / action.flipBondIndexes
      // （亦接受 flipBondUids）指定；未指定時用預設策略。先全部驗證再支付（21.5.2.1）。
      let discardUids = [];
      if (cost.discard) {
        if (pl.hand.length < cost.discard) return err('手牌不足以支付棄牌費用');
        discardUids = Array.isArray(action.discardUids) ? action.discardUids.slice()
          : chooseDefaultDiscard(state, p, cost.discard);
        if (discardUids.length !== cost.discard || new Set(discardUids).size !== discardUids.length ||
            discardUids.some(function (u) { return pl.hand.indexOf(u) < 0; }))
          return err('棄牌費用指定不正確（須指定手牌中 ' + cost.discard + ' 張）');
      }
      let flipIndexes = [];
      if (cost.flipBond) {
        if (pl.bonds.filter(function (b) { return b.faceUp; }).length < cost.flipBond) return err('表側絆不足以支付翻絆費用');
        if (Array.isArray(action.flipBondIndexes)) flipIndexes = action.flipBondIndexes.slice();
        else if (Array.isArray(action.flipBondUids)) {
          flipIndexes = action.flipBondUids.map(function (uid) {
            return pl.bonds.findIndex(function (b) { return b.uid === uid; });
          });
        } else flipIndexes = chooseDefaultFlipBonds(state, p, cost.flipBond);
        if (flipIndexes.length !== cost.flipBond || new Set(flipIndexes).size !== flipIndexes.length ||
            flipIndexes.some(function (i) { return !pl.bonds[i] || !pl.bonds[i].faceUp; }))
          return err('翻絆費用指定不正確（須指定表側絆 ' + cost.flipBond + ' 張）');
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
      log(state, p, '發動[起] ' + (def.name_zh || def.name_en || ''), codeOf(state, topUid(unit)));
      if (def.oncePerTurn) { unit.usedEffects = unit.usedEffects || {}; unit.usedEffects[def.id] = onceKey; }
      applyEffect(state, unit, def, {});
      checkEmptyDeckDefeat(state);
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
      // 13.5.1.3.2：先攻第一回合不可攻擊（後攻第一回合可攻擊）。
      if (state.turn === 1 && p === state.firstPlayer) return err('先攻第一回合不可攻擊');
      atk.tapped = true;
      const combat = {
        attackerId: atk.id, defenderId: def.id, attackerPlayer: p, defenderPlayer: 1 - p,
        stage: 'critical', critical: false, criticalBonus: 0, evaded: false,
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
          // 18.3.1.4.1.1：支援失敗的卡立即進退避區（不留在支援區到戰後）。
          state.players[owner].support = null;
          state.players[owner].retreat.push(uid);
          log(state, owner, '支援翻牌：' + cardName(state, uid) + ' 與單位同角色，支援失敗，立即進退避區。', sc.code);
        } else {
          combat[side + 'SupportOk'] = true;
          combat[side + 'SupportBonus'] = num(sc.support); // 支援力 X（null）以 0 計
          log(state, owner, '支援成功：' + cardName(state, uid) + '，支援力+' + num(sc.support) + '。', sc.code);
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
        // 18.4.1.2.1.3：攻擊單位戰鬥力 0 以下不可宣告必殺攻擊。
        if (combatPower(state, 'atk') <= 0) return err('攻擊單位戰鬥力0以下，不可宣告必殺攻擊');
        pl.hand.splice(i, 1); pl.retreat.push(action.uid);
        // 18.4.1.2.1.1：把「此時點戰鬥力」（含已加算支援力）固定加算，非即時翻倍；
        // 之後戰鬥力再變動不跟著翻倍。手牌張數修正例外（18.4.1.2.1.1.1）目前無對應自動效果，未處理。
        c.criticalBonus = combatPower(state, 'atk');
        c.critical = true;
        log(state, p, '必殺攻擊！棄' + cardName(state, action.uid) + '，戰鬥力+' + c.criticalBonus + '（合計' + combatPower(state, 'atk') + '）。', codeOf(state, action.uid));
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
  if (side === 'atk' && c.critical) v += (c.criticalBonus || 0); // 必殺快照加算，非即時翻倍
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
  checkEmptyDeckDefeat(state);
  return ok([{ destroyed }]);
}

/* ---------- manual operations (for unautomated effects) ---------- */
function manual(state, action) {
  const p = action.player, pl = state.players[p];
  const note = '（手動處理）';
  switch (action.kind) {
    case 'draw': drawCards(state, p, action.amount || 1); log(state, p, note + '抽' + (action.amount || 1) + '張。'); checkEmptyDeckDefeat(state); return ok();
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
      destroyUnit(state, u, null, true); log(state, p, note + '單位退避。');
      checkMcDefeat(state); checkEmptyDeckDefeat(state); return ok();
    }
    case 'breakOrb': {
      if (pl.orbs.length) { pl.hand.push(pl.orbs.pop()); log(state, p, note + '寶玉破裂加入手牌（剩' + pl.orbs.length + '）。'); }
      // 9.3.1.2.3.1：多破寶玉效果寶玉不足時全破、主人公仍留場，不判負；
      // 敗北只發生在寶玉0時主人公被擊破（進退避）或主人公不在戰場。
      else log(state, p, note + '寶玉已是0，無寶玉可破，主人公仍在場（不判負）。');
      return ok();
    }
    case 'addOrb': {
      const u = takeTop(state, p); if (u) pl.orbs.push(u);
      log(state, p, note + '寶玉+1（現' + pl.orbs.length + '）。'); checkEmptyDeckDefeat(state); return ok();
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
  if (state.turn === 1 && atk.owner === state.firstPlayer) return []; // 先攻第一回合禁攻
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
  unitsOf, topCard, topUid, cardOf, codeOf, cardName, unitName, faceUpBondColors, faceUpBondSymbols,
  bondRequirementOk, bondRequirementText, cardColors, cardSymbols,
  chooseDefaultDiscard, chooseDefaultFlipBonds, checkForcedMarch, checkEmptyDeckDefeat,
  rangeIncludes, attackDistance, effectsFor, hasAutoEffect, makeRng, shuffle,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.FEC_Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
