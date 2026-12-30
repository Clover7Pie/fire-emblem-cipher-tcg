/* UI layer. Engine: window.FEC_Engine, AI: window.FEC_AI, P2P: window.FEC_P2P */
(function () {
'use strict';
const E = window.FEC_Engine, AI = window.FEC_AI, P2P = window.FEC_P2P;
const $ = function (id) { return document.getElementById(id); };
const COLOR_HEX = { '紅': '#d64541', '藍': '#3d7bd6', '白': '#e8e4d8', '黑': '#3a3a44', '綠': '#3fae6a', '紫': '#8b5cc7', '黃': '#e3c341', '無色': '#9aa3b2' };
const PHASE_ZH = { mulligan: '換手', bond: '絆階段', deploy: '出撃階段', action: '行動階段', combat: '戰鬥中', ended: '對局結束' };

let DATA = null; // {cards, decks, effects}
let state = null;
let mode = 'ai'; // ai | aivsai | p2p
let myPlayer = 0;
let selectedHandUid = null, selectedUnitId = null;
let aiTimer = null, boardBgOn = true;
let p2pRole = null, myDeckId = null, guestDeckId = null;

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function deckById(id) { return DATA.decks.find(function (d) { return d.id === id; }) || DATA.decks[0]; }
function isHumanTurn() {
  if (!state) return false;
  if (mode === 'aivsai') return false;
  if (state.pendingCombat) {
    const c = state.pendingCombat;
    return (c.stage === 'critical' ? c.attackerPlayer : c.defenderPlayer) === myPlayer;
  }
  if (state.phase === 'mulligan') return !state.mulliganDone[myPlayer];
  return state.active === myPlayer;
}
function oppPlayer() { return 1 - myPlayer; }

/* ---------- data load ---------- */
async function loadData() {
  const [cards, decks, effects] = await Promise.all([
    fetch('data/cards.json').then(function (r) { return r.json(); }),
    fetch('data/decks.json').then(function (r) { return r.json(); }),
    fetch('data/effects.json').then(function (r) { return r.json(); }).catch(function () { return {}; }),
  ]);
  DATA = { cards, decks, effects };
  ['deckP1', 'deckP2', 'deckP2p'].forEach(function (id, i) {
    const sel = $(id); sel.innerHTML = '';
    decks.forEach(function (d) {
      const o = document.createElement('option');
      o.value = d.id; o.textContent = d.id + ' ' + (d.name_zh || d.name_en) + (d.provisional ? '（暫定）' : '');
      sel.appendChild(o);
    });
    sel.selectedIndex = Math.min(i, decks.length - 1);
  });
  $('statusBar').textContent = '資料載入完成：' + Object.keys(cards).length + ' 張卡、' + decks.length + ' 副牌組' +
    (decks[0] && decks[0].sample ? '（目前為範例資料 sample）' : '');
}

/* ---------- game start ---------- */
function startGame(opts) {
  // opts: {mode, myPlayer, deckIds:[id0,id1], seed, firstPlayer, names}
  mode = opts.mode; myPlayer = opts.myPlayer;
  selectedHandUid = null; selectedUnitId = null;
  state = E.createGame({
    cards: DATA.cards, effects: DATA.effects,
    decks: [deckById(opts.deckIds[0]), deckById(opts.deckIds[1])],
    seed: opts.seed, firstPlayer: opts.firstPlayer, names: opts.names,
  });
  $('menu').classList.add('hidden');
  $('game').classList.remove('hidden');
  if (mode === 'ai') {
    // AI mulligan decision right away
    applyAction({ type: 'mulligan', player: oppPlayer(), doIt: AI.decideMulligan(state, oppPlayer()) }, { silentAi: true });
  }
  render();
  scheduleAi();
}

function applyAction(action, opts) {
  opts = opts || {};
  const r = E.dispatch(state, action);
  if (!r.ok) { flashPrompt('⚠ ' + r.error); return r; }
  if (mode === 'p2p' && !opts.remote) P2P.send({ kind: 'action', action });
  selectedHandUid = null;
  if (state.phase !== 'action') selectedUnitId = null;
  render();
  scheduleAi();
  return r;
}
function flashPrompt(msg) { $('prompt').textContent = msg; }

/* ---------- AI scheduling ---------- */
function scheduleAi() {
  if (!state || state.phase === 'ended') { render(); return; }
  clearTimeout(aiTimer);
  if (mode === 'ai') {
    const c = state.pendingCombat;
    if (c && c.stage === 'evade' && c.defenderPlayer === oppPlayer()) {
      aiTimer = setTimeout(function () {
        applyAction({ type: 'evade', player: oppPlayer(), uid: AI.decideEvade(state, oppPlayer()) });
      }, 700);
      return;
    }
    if (c && c.stage === 'critical' && c.attackerPlayer === oppPlayer()) {
      aiTimer = setTimeout(function () {
        applyAction({ type: 'critical', player: oppPlayer(), uid: AI.decideCritical(state, oppPlayer()) });
      }, 700);
      return;
    }
    if (!c && state.phase !== 'mulligan' && state.active === oppPlayer()) {
      aiTimer = setTimeout(function () {
        AI.takeTurn(state, oppPlayer(), function (a) {
          const r = E.dispatch(state, a); render(); return r;
        });
        render(); scheduleAi();
      }, 800);
    }
  } else if (mode === 'aivsai') {
    aiTimer = setTimeout(function () {
      if (state.phase === 'mulligan') {
        [0, 1].forEach(function (p) { if (!state.mulliganDone[p]) E.dispatch(state, { type: 'mulligan', player: p, doIt: AI.decideMulligan(state, p) }); });
      } else if (state.pendingCombat) {
        const c = state.pendingCombat;
        if (c.stage === 'critical') E.dispatch(state, { type: 'critical', player: c.attackerPlayer, uid: AI.decideCritical(state, c.attackerPlayer) });
        else E.dispatch(state, { type: 'evade', player: c.defenderPlayer, uid: AI.decideEvade(state, c.defenderPlayer) });
      } else {
        AI.takeTurn(state, state.active, function (a) {
          const r = E.dispatch(state, a);
          let g = 0;
          while (state.pendingCombat && state.pendingCombat.stage === 'evade' && g++ < 5) {
            E.dispatch(state, { type: 'evade', player: state.pendingCombat.defenderPlayer, uid: AI.decideEvade(state, state.pendingCombat.defenderPlayer) });
          }
          return r;
        });
      }
      render(); scheduleAi();
    }, 650);
  }
}

/* ---------- card element ---------- */
function cardEl(code, opts) {
  opts = opts || {};
  const c = DATA.cards[code] || { code, name_zh: code };
  const el = document.createElement('div');
  el.className = 'card' + (opts.mini ? ' mini' : '') + (opts.selected ? ' selected' : '') +
    (opts.targetable ? ' targetable' : '') + (opts.tapped ? ' tapped' : '') + (opts.big ? ' bigCard' : '');
  if (c.image) {
    el.innerHTML = '<img src="' + esc(c.image) + '" alt="' + esc(c.name_zh || c.name_en || code) + '">';
  } else {
    el.innerHTML =
      '<div class="colorBand" style="background:' + (COLOR_HEX[c.color] || '#888') + '"></div>' +
      '<div class="cname">' + esc(c.name_zh || c.name_en || code) + '</div>' +
      '<div class="ccode">' + esc(code) + '・' + esc(c.color || '') + '</div>' +
      '<div class="cstats">費用' + (c.deployCost == null ? '-' : c.deployCost) +
      (c.classChangeCost != null ? ' / 轉職' + c.classChangeCost : '') +
      '<br>戰鬥力' + (opts.power != null ? opts.power : (c.attack == null ? '-' : c.attack)) +
      ' 支援' + (c.support == null ? '-' : c.support) + '<br>射程' + esc(c.range || '-') + '</div>';
  }
  if (opts.badge) el.innerHTML += '<span class="badge">' + esc(opts.badge) + '</span>';
  if (opts.stackCount > 1) el.innerHTML += '<span class="stackBadge">疊' + opts.stackCount + '</span>';
  el.addEventListener('mouseenter', function () { showDetail(code); });
  el.addEventListener('click', function () { showDetail(code); if (opts.onClick) opts.onClick(); });
  return el;
}
function backEl(label) {
  const el = document.createElement('div');
  el.className = 'card back'; el.textContent = label || 'Cipher';
  return el;
}

function showDetail(code) {
  const c = DATA.cards[code]; if (!c) return;
  const auto = E.effectsFor(state || { effects: DATA.effects }, code);
  const box = $('cardDetail');
  box.innerHTML = '';
  box.appendChild(cardEl(code, { big: true }));
  const info = document.createElement('div');
  let skills = '';
  (c.skills || []).forEach(function (s) {
    skills += '<div class="skill"><b>' + esc(s.name_zh || '') + '</b> <span class="en">' + esc(s.name_en || '') + '</span>' +
      '<div>' + esc(s.text_zh || '') + '</div><div class="en">' + esc(s.text_en || '') + '</div></div>';
  });
  info.innerHTML =
    '<h4>' + esc(c.name_zh || '') + ' <span class="hint">' + esc(c.name_en || '') + '</span></h4>' +
    '<div class="hint">' + esc(code) + '・' + esc(c.title_en || '') + '・' + esc(c.type || '') +
    '<br>顏色 ' + esc(c.color || '-') + '（' + esc(c.symbol_en || '') + '）費用 ' + (c.deployCost == null ? '-' : c.deployCost) +
    (c.classChangeCost != null ? ' / 轉職費用 ' + c.classChangeCost : '') +
    '<br>戰鬥力 ' + (c.attack == null ? '-' : c.attack) + '・支援力 ' + (c.support == null ? '-' : c.support) + '・射程 ' + esc(c.range || '-') + '</div>' +
    skills +
    (auto.length
      ? '<p><span class="tag auto">已自動執行</span> ' + auto.map(function (a) { return esc(a.name_zh || a.name_en || a.id); }).join('、') + '</p>'
      : '<p><span class="tag manual">未自動執行</span> 此卡效果尚未自動化，請用手動操作面板處理。</p>');
  box.appendChild(info);
}

/* ---------- rendering ---------- */
function renderPlayerArea(container, p, isMine) {
  const pl = state.players[p];
  container.innerHTML = '';
  const head = document.createElement('div'); head.className = 'areaHead';
  head.innerHTML = '<span>' + esc(pl.name) + '（' + esc(pl.deckId) + '）' + (state.active === p && state.phase !== 'ended' ? '・行動中' : '') + '</span>' +
    '<span class="sub">寶玉 ' + pl.orbs.length + '・手牌 ' + pl.hand.length + '・絆 ' + pl.bonds.length +
    '・牌組 ' + pl.deck.length + '・退避 ' + pl.retreat.length + '</span>';
  container.appendChild(head);
  const zones = document.createElement('div'); zones.className = 'zones';
  const rows = document.createElement('div'); rows.className = 'rows';
  // opponent: rearguard on top, vanguard below (facing); mine: vanguard on top
  const order = isMine ? ['vanguard', 'rearguard'] : ['rearguard', 'vanguard'];
  order.forEach(function (row) {
    const rowEl = document.createElement('div'); rowEl.className = 'unitRow';
    rowEl.innerHTML = '<div class="rowLabel">' + (row === 'vanguard' ? '前衛' : '後衛') + '</div>';
    E.unitsOf(state, p).filter(function (u) { return u.row === row; }).forEach(function (u) {
      const code = E.codeOf(state, E.topUid(u));
      const targetable = isHumanTurn() && state.phase === 'action' && selectedUnitId &&
        E.legalAttackTargets(state, selectedUnitId).includes(u.id);
      rowEl.appendChild(cardEl(code, {
        tapped: u.tapped, power: E.unitPower(state, u), stackCount: u.stack.length,
        badge: u.isMC ? '主人公' : null, selected: selectedUnitId === u.id, targetable,
        onClick: function () { onUnitClick(u); },
      }));
    });
    rows.appendChild(rowEl);
  });
  zones.appendChild(rows);
  const side = document.createElement('div'); side.className = 'sideZones';
  function zoneBox(title, contentFn) {
    const z = document.createElement('div'); z.className = 'zoneBox';
    z.innerHTML = '<b>' + title + '</b>'; contentFn(z); side.appendChild(z);
  }
  zoneBox('寶玉區（' + pl.orbs.length + '）', function (z) { z.innerHTML += '◆'.repeat(pl.orbs.length) || '（無）'; });
  zoneBox('支援區', function (z) {
    if (pl.support) z.appendChild(cardEl(E.codeOf(state, pl.support), { mini: true }));
    else z.innerHTML += '（空）';
  });
  zoneBox('牌組（' + pl.deck.length + '）', function (z) { z.innerHTML += pl.deck.length ? '▦ 卡背' : '（空）'; });
  zoneBox('退避區（' + pl.retreat.length + '）', function (z) {
    if (pl.retreat.length) z.appendChild(cardEl(E.codeOf(state, pl.retreat[pl.retreat.length - 1]), { mini: true }));
    else z.innerHTML += '（空）';
  });
  zoneBox('無限區（' + pl.infinite.length + '）', function (z) {
    pl.infinite.slice(-3).forEach(function (uid) { z.appendChild(cardEl(E.codeOf(state, uid), { mini: true })); });
    if (!pl.infinite.length) z.innerHTML += '（空）';
  });
  zoneBox('絆區（' + pl.bonds.length + '）', function (z) {
    const br = document.createElement('div'); br.className = 'bondRow';
    pl.bonds.forEach(function (b, i) {
      if (b.faceUp) {
        const el = cardEl(E.codeOf(state, b.uid), { mini: true, onClick: function () {
          if (isMine && confirm('手動翻這張絆為裏側？')) applyAction({ type: 'manual', player: p, kind: 'flipBond', index: i });
        } });
        br.appendChild(el);
      } else {
        const el = backEl('絆'); el.classList.add('mini');
        el.title = '裏側絆（點擊手動翻開）';
        el.addEventListener('click', function () {
          if (isMine && confirm('手動翻開這張絆？')) applyAction({ type: 'manual', player: p, kind: 'flipBond', index: i });
        });
        br.appendChild(el);
      }
    });
    z.appendChild(br);
  });
  zones.appendChild(side);
  container.appendChild(zones);
}

function renderHand() {
  const area = $('handArea'); area.innerHTML = '';
  const h = document.createElement('h3');
  if (mode === 'aivsai') {
    h.textContent = '觀戰中（雙方手牌隱藏，僅顯示張數：P1 ' + state.players[0].hand.length + ' / P2 ' + state.players[1].hand.length + '）';
    area.appendChild(h); return;
  }
  const pl = state.players[myPlayer];
  h.textContent = '你的手牌（' + pl.hand.length + '）— 對手手牌 ' + state.players[oppPlayer()].hand.length + ' 張（隱藏）';
  area.appendChild(h);
  const wrap = document.createElement('div'); wrap.className = 'handCards';
  pl.hand.forEach(function (uid) {
    wrap.appendChild(cardEl(E.codeOf(state, uid), {
      selected: selectedHandUid === uid, onClick: function () { onHandClick(uid); },
    }));
  });
  area.appendChild(wrap);
}

function promptText() {
  if (!state) return '';
  if (state.phase === 'ended') return '🏆 ' + state.players[state.winner].name + ' 獲勝！';
  if (mode === 'aivsai') return 'AI 對 AI 觀戰中…';
  const c = state.pendingCombat;
  if (c) {
    const atk = state.units[c.attackerId], def = state.units[c.defenderId];
    const base = '戰鬥：' + (atk ? E.unitName(state, atk) : '?') + ' ' + E.combatPower(state, 'atk') +
      ' vs ' + (def ? E.unitName(state, def) : '?') + ' ' + E.combatPower(state, 'def') + '。';
    if (c.stage === 'critical') return base + (c.attackerPlayer === myPlayer ? '點選同角色手牌宣告必殺攻擊，或按「不宣告」。' : '等待對手宣告必殺攻擊…');
    return base + (c.defenderPlayer === myPlayer ? '點選同角色手牌宣告神速迴避，或按「不迴避」。' : '等待對手宣告神速迴避…');
  }
  if (!isHumanTurn()) return '等待對手行動…';
  switch (state.phase) {
    case 'mulligan': return '是否換手？（手牌洗回重抽6張，只能1次）';
    case 'bond': return '絆階段：點選手牌放1張到絆區，或跳過。';
    case 'deploy': return '出撃階段：點選手牌後選前衛/後衛出撃（已用費用 ' + state.deployedCost + ' / 絆 ' + state.players[myPlayer].bonds.length + '）；點同角色單位可升級/轉職。';
    case 'action': return '行動階段：點選你的單位移動、攻擊或發動[起]技能；完成後結束回合。';
    default: return '';
  }
}

function renderButtons() {
  const box = $('actionBtns'); box.innerHTML = '';
  function btn(label, fn, primary) {
    const b = document.createElement('button'); b.textContent = label;
    if (primary) b.className = 'primary';
    b.addEventListener('click', fn); box.appendChild(b); return b;
  }
  if (!state || state.phase === 'ended') {
    if (state && state.phase === 'ended') btn('回選單', backToMenu, true);
    return;
  }
  if (!isHumanTurn()) return;
  const c = state.pendingCombat;
  if (c) {
    if (c.stage === 'critical' && c.attackerPlayer === myPlayer)
      btn('不宣告必殺攻擊', function () { applyAction({ type: 'critical', player: myPlayer, uid: null }); }, true);
    if (c.stage === 'evade' && c.defenderPlayer === myPlayer)
      btn('不迴避', function () { applyAction({ type: 'evade', player: myPlayer, uid: null }); }, true);
    return;
  }
  if (state.phase === 'mulligan') {
    btn('換手（重抽6張）', function () { applyAction({ type: 'mulligan', player: myPlayer, doIt: true }); });
    btn('不換手', function () { applyAction({ type: 'mulligan', player: myPlayer, doIt: false }); }, true);
  } else if (state.phase === 'bond') {
    btn('跳過放絆', function () { applyAction({ type: 'placeBond', player: myPlayer, uid: null }); });
  } else if (state.phase === 'deploy') {
    if (selectedHandUid) {
      btn('出撃至前衛', function () { applyAction({ type: 'deploy', player: myPlayer, uid: selectedHandUid, row: 'vanguard' }); }, true);
      btn('出撃至後衛', function () { applyAction({ type: 'deploy', player: myPlayer, uid: selectedHandUid, row: 'rearguard' }); });
    }
    btn('結束出撃 → 行動階段', function () { applyAction({ type: 'endDeploy', player: myPlayer }); });
  } else if (state.phase === 'action') {
    const u = selectedUnitId && state.units[selectedUnitId];
    if (u && u.owner === myPlayer) {
      btn('移動至' + (u.row === 'vanguard' ? '後衛' : '前衛'), function () { applyAction({ type: 'move', player: myPlayer, unitId: u.id }); });
      const defs = E.effectsFor(state, E.codeOf(state, E.topUid(u))).filter(function (d) { return d.trigger === 'activate'; });
      defs.forEach(function (d, i) {
        btn('[起] ' + (d.name_zh || d.name_en || '效果'), function () {
          applyAction({ type: 'activate', player: myPlayer, unitId: u.id, effectIndex: i });
        });
      });
      if (!defs.length) {
        const s = document.createElement('span'); s.className = 'hint';
        s.textContent = '（此單位無已自動[起]效果；未自動執行者請用手動面板）';
        box.appendChild(s);
      }
    }
    btn('結束回合', function () { applyAction({ type: 'endTurn', player: myPlayer }); }, true);
  }
}

function renderManual() {
  const box = $('manualBtns'); box.innerHTML = '';
  function btn(label, fn) {
    const b = document.createElement('button'); b.textContent = label;
    b.disabled = !state || mode === 'aivsai' || state.phase === 'ended';
    b.addEventListener('click', fn); box.appendChild(b);
  }
  const p = myPlayer;
  btn('手動抽1', function () { applyAction({ type: 'manual', player: p, kind: 'draw', amount: 1 }); });
  btn('棄選取手牌', function () {
    if (!selectedHandUid) return flashPrompt('先點選一張手牌');
    applyAction({ type: 'manual', player: p, kind: 'discard', uid: selectedHandUid });
  });
  btn('選取手牌→無限區', function () {
    if (!selectedHandUid) return flashPrompt('先點選一張手牌');
    applyAction({ type: 'manual', player: p, kind: 'toInfinite', uid: selectedHandUid });
  });
  btn('選取單位戰鬥力+10', function () {
    if (!selectedUnitId) return flashPrompt('先點選一個單位');
    applyAction({ type: 'manual', player: p, kind: 'adjustPower', unitId: selectedUnitId, amount: 10 });
  });
  btn('選取單位戰鬥力-10', function () {
    if (!selectedUnitId) return flashPrompt('先點選一個單位');
    applyAction({ type: 'manual', player: p, kind: 'adjustPower', unitId: selectedUnitId, amount: -10 });
  });
  btn('手動移動選取單位', function () {
    if (!selectedUnitId) return flashPrompt('先點選一個單位');
    applyAction({ type: 'manual', player: p, kind: 'moveUnit', unitId: selectedUnitId });
  });
  btn('橫置/重置選取單位', function () {
    const u = selectedUnitId && state.units[selectedUnitId];
    if (!u) return flashPrompt('先點選一個單位');
    applyAction({ type: 'manual', player: p, kind: u.tapped ? 'untap' : 'tap', unitId: u.id });
  });
  btn('選取單位退避', function () {
    if (!selectedUnitId) return flashPrompt('先點選一個單位');
    if (confirm('手動讓選取單位退避？')) applyAction({ type: 'manual', player: p, kind: 'retreatUnit', unitId: selectedUnitId });
  });
  btn('手動破寶玉', function () { if (confirm('手動破自己1個寶玉？')) applyAction({ type: 'manual', player: p, kind: 'breakOrb' }); });
  btn('手動寶玉+1', function () { applyAction({ type: 'manual', player: p, kind: 'addOrb' }); });
}

function renderLog() {
  const box = $('log'); box.innerHTML = '';
  state.log.slice(-80).forEach(function (entry) {
    const row = document.createElement('div'); row.className = 'logRow';
    if (entry.source && DATA.cards[entry.source]) row.appendChild(cardEl(entry.source, { mini: true }));
    const txt = document.createElement('div');
    txt.innerHTML = (entry.player != null ? '<span class="who">' + esc(state.players[entry.player].name) + '</span> ' : '') + esc(entry.text);
    row.appendChild(txt);
    box.appendChild(row);
  });
  box.scrollTop = box.scrollHeight;
}

function render() {
  if (!state) return;
  $('boardBg').style.display = boardBgOn ? '' : 'none';
  renderPlayerArea($('oppArea'), oppPlayer(), false);
  renderPlayerArea($('myAreaInner'), myPlayer, true);
  renderHand();
  $('phaseInfo').textContent = '第' + state.turn + '回合・' + (PHASE_ZH[state.phase] || state.phase) +
    '・' + (state.phase === 'ended' ? '結束' : state.players[state.active].name + ' 的回合') +
    (mode === 'p2p' ? '・P2P ' + (p2pRole === 'host' ? '房主' : '加入者') : '');
  $('prompt').textContent = promptText();
  renderButtons(); renderManual(); renderLog();
  $('statusBar').textContent = mode === 'p2p' ? ('P2P ' + (P2P.isConnected() ? '已連線' : '未連線')) :
    mode === 'aivsai' ? 'AI 對 AI 觀戰' : '單機 AI 對戰';
}

/* ---------- clicks ---------- */
function onHandClick(uid) {
  if (!state || mode === 'aivsai') return;
  selectedHandUid = selectedHandUid === uid ? null : uid;
  const c = state.pendingCombat;
  if (c && isHumanTurn()) {
    if (c.stage === 'critical' && c.attackerPlayer === myPlayer) {
      applyAction({ type: 'critical', player: myPlayer, uid }); return;
    }
    if (c.stage === 'evade' && c.defenderPlayer === myPlayer) {
      applyAction({ type: 'evade', player: myPlayer, uid }); return;
    }
  }
  if (state.phase === 'bond' && isHumanTurn()) {
    applyAction({ type: 'placeBond', player: myPlayer, uid }); return;
  }
  render();
}
function onUnitClick(unit) {
  if (!state || mode === 'aivsai') return;
  // deploy phase: selected hand + own same-name unit = class change
  if (state.phase === 'deploy' && isHumanTurn() && selectedHandUid && unit.owner === myPlayer) {
    const card = E.cardOf(state, selectedHandUid);
    if (card.unit === E.unitName(state, unit)) {
      applyAction({ type: 'classChange', player: myPlayer, uid: selectedHandUid, targetUnitId: unit.id });
      return;
    }
  }
  // action phase: selected own unit + enemy target = attack
  if (state.phase === 'action' && isHumanTurn() && selectedUnitId && unit.owner !== myPlayer) {
    if (E.legalAttackTargets(state, selectedUnitId).includes(unit.id)) {
      const atkId = selectedUnitId; selectedUnitId = null;
      applyAction({ type: 'attack', player: myPlayer, attackerId: atkId, targetId: unit.id });
      return;
    }
    flashPrompt('⚠ 射程不足或該單位已橫置，無法攻擊此目標');
    return;
  }
  selectedUnitId = selectedUnitId === unit.id ? null : unit.id;
  render();
}

function backToMenu() {
  clearTimeout(aiTimer);
  if (mode === 'p2p') P2P.disconnect();
  state = null;
  $('game').classList.add('hidden');
  $('menu').classList.remove('hidden');
  $('statusBar').textContent = '選擇模式開始對戰';
}

/* ---------- menu wiring ---------- */
function wire() {
  $('startAi').addEventListener('click', function () {
    const fp = $('firstPlayer').value;
    startGame({
      mode: 'ai', myPlayer: 0, deckIds: [$('deckP1').value, $('deckP2').value],
      seed: Math.floor(Math.random() * 1e9),
      firstPlayer: fp === 'random' ? (Math.random() < 0.5 ? 0 : 1) : parseInt(fp, 10),
      names: ['你', 'AI'],
    });
  });
  $('startAiVsAi').addEventListener('click', function () {
    startGame({
      mode: 'aivsai', myPlayer: 0, deckIds: [$('deckP1').value, $('deckP2').value],
      seed: Math.floor(Math.random() * 1e9), firstPlayer: 0, names: ['AI-1', 'AI-2'],
    });
  });
  $('toggleBoardMenu').addEventListener('click', function () { $('boardPanelMenu').classList.toggle('hidden'); });
  $('toggleBoard').addEventListener('click', function () { boardBgOn = !boardBgOn; render(); });
  $('surrenderBtn').addEventListener('click', function () {
    if (!state || mode === 'aivsai' || state.phase === 'ended') return;
    if (confirm('確定投降？')) applyAction({ type: 'surrender', player: myPlayer });
  });
  $('restartBtn').addEventListener('click', function () {
    if (mode === 'p2p' && p2pRole === 'host' && P2P.isConnected() && confirm('以相同牌組重開一局？（取消則回選單）')) {
      const msg = { kind: 'start', seed: Math.floor(Math.random() * 1e9), deckIds: [myDeckId, guestDeckId], firstPlayer: Math.random() < 0.5 ? 0 : 1 };
      P2P.send(msg);
      startGame({ mode: 'p2p', myPlayer: 0, deckIds: msg.deckIds, seed: msg.seed, firstPlayer: msg.firstPlayer, names: ['你（房主）', '對手'] });
      return;
    }
    backToMenu();
  });

  /* P2P */
  $('hostBtn').addEventListener('click', async function () {
    myDeckId = $('deckP2p').value; p2pRole = 'host';
    const code = P2P.genCode();
    $('roomCodeOut').textContent = code;
    $('p2pStatus').textContent = '建立房間中…把房間碼 ' + code + ' 告訴對手，等待加入。';
    try {
      await P2P.host(code, p2pHandlers());
      $('p2pStatus').textContent = '房間已建立（' + code + '），等待對手加入…';
    } catch (e) {
      $('p2pStatus').textContent = '建立房間失敗：' + (e.type || e.message || e) + '（房間碼可能被占用，請再按一次換新碼）';
    }
  });
  $('joinBtn').addEventListener('click', async function () {
    const code = $('joinCode').value.trim();
    if (!/^\d{4}$/.test(code)) { $('p2pStatus').textContent = '請輸入 4 位數房間碼'; return; }
    myDeckId = $('deckP2p').value; p2pRole = 'guest';
    $('p2pStatus').textContent = '加入房間 ' + code + ' 中…';
    try {
      await P2P.join(code, p2pHandlers());
      P2P.send({ kind: 'hello', deckId: myDeckId });
      $('p2pStatus').textContent = '已連線，等待房主開始…';
    } catch (e) {
      $('p2pStatus').textContent = '加入失敗：' + (e.type || e.message || e) + '（確認房間碼與房主已建立房間）';
    }
  });
}

function p2pHandlers() {
  return {
    onConnect: function () { $('p2pStatus').textContent = '對手已連線…'; },
    onClose: function () { $('statusBar').textContent = 'P2P 連線已中斷'; flashPrompt('⚠ 對手連線中斷'); },
    onError: function (e) { $('p2pStatus').textContent = 'P2P 錯誤：' + (e.type || e.message || e); },
    onMessage: function (msg) {
      if (!msg || !msg.kind) return;
      if (msg.kind === 'hello' && p2pRole === 'host') {
        guestDeckId = msg.deckId;
        const start = { kind: 'start', seed: Math.floor(Math.random() * 1e9), deckIds: [myDeckId, guestDeckId], firstPlayer: Math.random() < 0.5 ? 0 : 1 };
        P2P.send(start);
        startGame({ mode: 'p2p', myPlayer: 0, deckIds: start.deckIds, seed: start.seed, firstPlayer: start.firstPlayer, names: ['你（房主）', '對手'] });
      } else if (msg.kind === 'start' && p2pRole === 'guest') {
        guestDeckId = msg.deckIds[0];
        startGame({ mode: 'p2p', myPlayer: 1, deckIds: msg.deckIds, seed: msg.seed, firstPlayer: msg.firstPlayer, names: ['對手（房主）', '你'] });
      } else if (msg.kind === 'action' && state) {
        applyAction(msg.action, { remote: true });
      }
    },
  };
}

loadData().then(wire).catch(function (e) {
  $('statusBar').textContent = '資料載入失敗：' + e.message + '（請用 http 伺服器或 GitHub Pages 開啟，file:// 無法 fetch JSON）';
});
})();
