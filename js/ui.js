/* UI layer. Engine: window.FEC_Engine, AI: window.FEC_AI, P2P: window.FEC_P2P */
(function () {
'use strict';
const E = window.FEC_Engine, AI = window.FEC_AI, P2P = window.FEC_P2P, D = window.FEC_Deck;
const $ = function (id) { return document.getElementById(id); };
const COLOR_HEX = { '紅': '#d64541', '藍': '#3d7bd6', '青': '#3d7bd6', '白': '#e8e4d8', '黑': '#3a3a44', '綠': '#3fae6a', '紫': '#8b5cc7', '黃': '#e3c341', '茶': '#a97c50', '無色': '#9aa3b2' };
const CUSTOM_DECKS_KEY = 'fecipher.customDecks.v1';
const PHASE_ZH = { mulligan: '換手', bond: '絆階段', deploy: '出撃階段', action: '行動階段', combat: '戰鬥中', ended: '對局結束' };

let DATA = null; // {cards, decks, effects}
let state = null;
let mode = 'ai'; // ai | aivsai | p2p
let myPlayer = 0;
let selectedHandUid = null, selectedUnitId = null;
/* [起] 費用選牌模式：{unitId, effectIndex, discardNeeded, flipNeeded, discardUids:[], flipBondIndexes:[]}
   點手牌選棄牌、點自己表側絆選翻絆，選滿後按確認發動（動作帶 discardUids/flipBondIndexes，P2P 同步）。 */
let pendingCostSelection = null;
function statText(v, raw) { return v == null ? (raw || 'X') : v; } // X 數值顯示 X，不顯示 -
function colorsText(c) { return ((c.colors && c.colors.length) ? c.colors : [c.color]).filter(Boolean).join('/'); }
let aiTimer = null, boardBgOn = true;
let p2pRole = null, myDeckPayload = null, guestDeckPayload = null; // serializeDeck() 結果（卡號+張數+主人公）
let customDecks = []; // [{id,name,mc,cards:[{code,count}]}]，localStorage 保存
let builder = { id: null, name: '', mc: null, counts: {} }; // counts: code -> count

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function deckById(id) { return DATA.decks.find(function (d) { return d.id === id; }) || DATA.decks[0]; }

/* ---------- 自訂牌組保存（localStorage） ---------- */
function loadCustomDecks() {
  try {
    const raw = localStorage.getItem(CUSTOM_DECKS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    customDecks = Array.isArray(arr) ? arr.filter(function (d) { return d && Array.isArray(d.cards); })
      .map(function (d) { const n = D.normalizeDeck(d); n.id = d.id || ('custom-' + Math.random().toString(36).slice(2, 9)); return n; }) : [];
  } catch (e) { customDecks = []; }
}
function persistCustomDecks() {
  try { localStorage.setItem(CUSTOM_DECKS_KEY, JSON.stringify(customDecks)); return true; }
  catch (e) { return false; }
}

/* 選單值：起始牌組 = id（如 S01）；自訂牌組 = 'custom:<id>'。
   resolveSelection(selId, mcSelId) -> {def, mcOverride, label, validation} */
function selectionDef(value) {
  if (value && value.indexOf('custom:') === 0) {
    const found = customDecks.find(function (d) { return d.id === value.slice(7); });
    if (found) return D.normalizeDeck(found);
  }
  const d = deckById(value);
  return { id: d.id, name: d.name_zh || d.name_en || d.id, mc: d.mc, cards: d.cards.map(function (e) { return { code: e.code, count: e.count }; }) };
}
function resolveSelection(selId, mcSelId) {
  const def = selectionDef($(selId).value);
  const mcVal = mcSelId ? $(mcSelId).value : '';
  const mcOverride = mcVal && mcVal !== def.mc ? mcVal : null;
  const effective = { id: def.id, name: def.name, mc: mcOverride || def.mc, cards: def.cards };
  return { def: effective, mcOverride, label: def.name || def.id, validation: D.validateDeck(DATA.cards, effective) };
}
function deckOptionLabel(def, isCustom) {
  const total = D.totalCount(def);
  const v = D.validateDeck(DATA.cards, def);
  return (isCustom ? '自訂：' + (def.name || '未命名') : def.id + ' ' + (def.name || '')) +
    '（' + total + '張' + (v.ok ? '' : '・未合法') + '）';
}
function refreshDeckSelects(keepValues) {
  const prev = {};
  ['deckP1', 'deckP2', 'deckP2p'].forEach(function (id) { prev[id] = $(id).value; });
  ['deckP1', 'deckP2', 'deckP2p'].forEach(function (id, i) {
    const sel = $(id); sel.innerHTML = '';
    DATA.decks.forEach(function (d) {
      const o = document.createElement('option');
      o.value = d.id;
      o.textContent = d.id + ' ' + (d.name_zh || d.name_en) + (d.provisional ? '（暫定）' : '');
      sel.appendChild(o);
    });
    customDecks.forEach(function (d) {
      const o = document.createElement('option');
      o.value = 'custom:' + d.id;
      o.textContent = deckOptionLabel(d, true);
      sel.appendChild(o);
    });
    if (keepValues && prev[id] && Array.from(sel.options).some(function (o) { return o.value === prev[id]; })) sel.value = prev[id];
    else sel.selectedIndex = Math.min(i, DATA.decks.length - 1);
    refreshMcSelect(id, id + 'Mc');
  });
  $('customDeckSummary').textContent = customDecks.length
    ? '已存 ' + customDecks.length + ' 副自訂牌組，可在上方牌組選單選用。'
    : '尚無自訂牌組，開啟組牌器組一副吧。';
}
/* 主人公選單：預設主人公 + 牌組內所有費用1的卡（起始牌組也可改主人公）。 */
function refreshMcSelect(deckSelId, mcSelId) {
  const def = selectionDef($(deckSelId).value);
  const sel = $(mcSelId); const prev = sel.value;
  sel.innerHTML = '';
  const candidates = D.mcCandidates(DATA.cards, def);
  const ordered = (def.mc && candidates.includes(def.mc))
    ? [def.mc].concat(candidates.filter(function (c) { return c !== def.mc; })) : candidates;
  if (!ordered.length) {
    const o = document.createElement('option');
    o.value = ''; o.textContent = '（牌組內無費用1的卡，無法選主人公）';
    sel.appendChild(o); return;
  }
  ordered.forEach(function (code) {
    const c = DATA.cards[code] || {};
    const o = document.createElement('option');
    o.value = code;
    o.textContent = (code === def.mc ? '預設：' : '') + (c.name_zh || c.name_en || code) + '（' + code + '）';
    sel.appendChild(o);
  });
  sel.value = ordered.includes(prev) ? prev : ordered[0];
}
function mulliganExpected() {
  // 先攻先決定換手（12.2.1.5）
  return !state.mulliganDone[state.firstPlayer] ? state.firstPlayer : 1 - state.firstPlayer;
}
function isHumanTurn() {
  if (!state) return false;
  if (mode === 'aivsai') return false;
  if (state.pendingCombat) {
    const c = state.pendingCombat;
    return (c.stage === 'critical' ? c.attackerPlayer : c.defenderPlayer) === myPlayer;
  }
  if (state.phase === 'mulligan') return mulliganExpected() === myPlayer;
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
  loadCustomDecks();
  refreshDeckSelects(false);
  initBuilder();
  $('statusBar').textContent = '資料載入完成：' + Object.keys(cards).length + ' 張卡、' + decks.length + ' 副牌組' +
    (decks[0] && decks[0].sample ? '（目前為範例資料 sample）' : '');
}

/* ---------- game start ---------- */
function startGame(opts) {
  // opts: {mode, myPlayer, deckDefs:[def0,def1], mcOverrides:[code|null,code|null], seed, firstPlayer, names}
  // def = {id?, name?, mc, cards:[{code,count}]}（起始或自訂牌組皆可）
  mode = opts.mode; myPlayer = opts.myPlayer;
  selectedHandUid = null; selectedUnitId = null; pendingCostSelection = null;
  state = E.createGame({
    cards: DATA.cards, effects: DATA.effects,
    decks: opts.deckDefs,
    mcOverrides: opts.mcOverrides || [null, null],
    seed: opts.seed, firstPlayer: opts.firstPlayer, names: opts.names,
  });
  $('menu').classList.add('hidden');
  $('game').classList.remove('hidden');
  if (mode === 'ai' && mulliganExpected() === oppPlayer()) {
    // AI 是先攻時先決定換手；AI 後攻時等玩家決定後由 scheduleAi 處理。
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
  selectedHandUid = null; pendingCostSelection = null;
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
    if (state.phase === 'mulligan' && mulliganExpected() === oppPlayer()) {
      aiTimer = setTimeout(function () {
        applyAction({ type: 'mulligan', player: oppPlayer(), doIt: AI.decideMulligan(state, oppPlayer()) });
      }, 700);
      return;
    }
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
        const p = mulliganExpected(); // 先攻先換手
        E.dispatch(state, { type: 'mulligan', player: p, doIt: AI.decideMulligan(state, p) });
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
      '<div class="ccode">' + esc(code) + '・' + esc(colorsText(c)) + '</div>' +
      '<div class="cstats">費用' + statText(c.deployCost, c.deployCostRaw) +
      (c.classChangeCost != null ? ' / 轉職' + c.classChangeCost : '') +
      '<br>戰鬥力' + (opts.power != null ? opts.power : statText(c.attack, c.attackRaw)) +
      ' 支援' + statText(c.support, c.supportRaw) + '<br>射程' + esc(c.range || '-') + '</div>';
  }
  if (opts.badge) el.innerHTML += '<span class="badge">' + esc(opts.badge) + '</span>';
  if (opts.stackCount > 1) el.innerHTML += '<span class="stackBadge">疊' + opts.stackCount + '</span>';
  el.addEventListener('mouseenter', function () { showDetail(code, opts.detailTarget); });
  el.addEventListener('click', function () { showDetail(code, opts.detailTarget); if (opts.onClick) opts.onClick(); });
  return el;
}
function backEl(label) {
  const el = document.createElement('div');
  el.className = 'card back'; el.textContent = label || 'Cipher';
  return el;
}

function showDetail(code, targetId) {
  const c = DATA.cards[code]; if (!c) return;
  const auto = E.effectsFor(state || { effects: DATA.effects }, code);
  const box = $(targetId || 'cardDetail'); if (!box) return;
  box.innerHTML = '';
  box.appendChild(cardEl(code, { big: true, detailTarget: targetId }));
  const info = document.createElement('div');
  let skills = '';
  (c.skills || []).forEach(function (s) {
    skills += '<div class="skill"><b>' + esc(s.name_zh || '') + '</b> <span class="en">' + esc(s.name_en || '') + '</span>' +
      '<div>' + esc(s.text_zh || '') + '</div><div class="en">' + esc(s.text_en || '') + '</div></div>';
  });
  info.innerHTML =
    '<h4>' + esc(c.name_zh || '') + ' <span class="hint">' + esc(c.name_en || '') + '</span></h4>' +
    '<div class="hint">' + esc(code) + '・' + esc(c.title_en || '') + '・' + esc(c.type || '') +
    '<br>顏色 ' + esc(colorsText(c) || '-') + '（' + esc(((c.symbols && c.symbols.length) ? c.symbols : [c.symbol_en]).filter(Boolean).join(' / ')) + '）費用 ' + statText(c.deployCost, c.deployCostRaw) +
    (c.classChangeCost != null ? ' / 轉職費用 ' + c.classChangeCost : '') +
    '<br>戰鬥力 ' + statText(c.attack, c.attackRaw) + '・支援力 ' + statText(c.support, c.supportRaw) + '・射程 ' + esc(c.range || '-') +
    ((c.printings && c.printings.length > 1) ? '<br>印刷版本 ' + esc(c.printings.join(' / ')) + '（異圖數值效果相同）' : '') + '</div>' +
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
  head.innerHTML = '<span>' + esc(pl.name) + '（' + esc(pl.deckName || pl.deckId) + '）' + (state.active === p && state.phase !== 'ended' ? '・行動中' : '') + '</span>' +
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
        const el = cardEl(E.codeOf(state, b.uid), {
          mini: true,
          selected: !!(pendingCostSelection && isMine && pendingCostSelection.flipBondIndexes.includes(i)),
          onClick: function () {
            if (pendingCostSelection && isMine) { toggleCostFlipBond(i); return; }
            if (isMine && confirm('手動翻這張絆為裏側？')) applyAction({ type: 'manual', player: p, kind: 'flipBond', index: i });
          },
        });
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
      selected: selectedHandUid === uid ||
        !!(pendingCostSelection && pendingCostSelection.discardUids.includes(uid)),
      onClick: function () { onHandClick(uid); },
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
  if (pendingCostSelection) {
    const sel = pendingCostSelection;
    return '選擇[起]費用：棄手牌 ' + sel.discardUids.length + '/' + sel.discardNeeded +
      '（點手牌）、翻絆 ' + sel.flipBondIndexes.length + '/' + sel.flipNeeded + '（點自己表側絆），選滿後按確認發動。';
  }
  if (!isHumanTurn()) return state.phase === 'mulligan' ? '等待對手決定換手（先攻先決定）…' : '等待對手行動…';
  switch (state.phase) {
    case 'mulligan': return '是否換手？（手牌洗回重抽6張，只能1次；雙方決定後才放寶玉5個）';
    case 'bond': return '絆階段：點選手牌放1張到絆區，或跳過。';
    case 'deploy': return '出撃階段：點選手牌後選前衛/後衛出撃（已用費用 ' + state.deployedCost + ' / 絆 ' + state.players[myPlayer].bonds.length + '）；點同角色單位可升級/轉職。';
    case 'action': return '行動階段：點選你的單位移動（移動後橫置，與攻擊二選一）、攻擊或發動[起]技能' +
      (state.turn === 1 && myPlayer === state.firstPlayer ? '；先攻第一回合不可攻擊' : '') + '；完成後結束回合。';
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
    if (pendingCostSelection) {
      const sel = pendingCostSelection;
      const ready = sel.discardUids.length === sel.discardNeeded && sel.flipBondIndexes.length === sel.flipNeeded;
      const confirmBtn = btn('確認發動[起]（棄' + sel.discardUids.length + '・翻絆' + sel.flipBondIndexes.length + '）', function () {
        applyAction({
          type: 'activate', player: myPlayer, unitId: sel.unitId, effectIndex: sel.effectIndex,
          discardUids: sel.discardUids.slice(), flipBondIndexes: sel.flipBondIndexes.slice(),
        });
      }, true);
      confirmBtn.disabled = !ready;
      btn('取消選牌', function () { pendingCostSelection = null; render(); });
      return;
    }
    const u = selectedUnitId && state.units[selectedUnitId];
    if (u && u.owner === myPlayer) {
      const moveBtn = btn(u.tapped ? '已橫置，無法移動' : '移動至' + (u.row === 'vanguard' ? '後衛' : '前衛') + '（移動後橫置）',
        function () { applyAction({ type: 'move', player: myPlayer, unitId: u.id }); });
      moveBtn.disabled = !!u.tapped;
      const defs = E.effectsFor(state, E.codeOf(state, E.topUid(u))).filter(function (d) { return d.trigger === 'activate'; });
      defs.forEach(function (d, i) {
        const cost = d.cost || {};
        const costLabel = [cost.tap ? '橫置' : '', cost.discard ? '棄' + cost.discard : '', cost.flipBond ? '翻絆' + cost.flipBond : '']
          .filter(Boolean).join('・');
        btn('[起] ' + (d.name_zh || d.name_en || '效果') + (costLabel ? '（費用：' + costLabel + '）' : ''), function () {
          if (cost.discard || cost.flipBond) {
            // 費用對象由玩家選牌，不自動棄第一張/翻第一張。
            pendingCostSelection = {
              unitId: u.id, effectIndex: i,
              discardNeeded: cost.discard || 0, flipNeeded: cost.flipBond || 0,
              discardUids: [], flipBondIndexes: [],
            };
            render();
          } else {
            applyAction({ type: 'activate', player: myPlayer, unitId: u.id, effectIndex: i });
          }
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
  btn('手動破寶玉', function () { if (confirm('手動破自己1個寶玉？（寶玉0時無寶玉可破，不判負）')) applyAction({ type: 'manual', player: p, kind: 'breakOrb' }); });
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
function toggleCostDiscard(uid) {
  const sel = pendingCostSelection; if (!sel) return;
  const i = sel.discardUids.indexOf(uid);
  if (i >= 0) sel.discardUids.splice(i, 1);
  else if (sel.discardUids.length < sel.discardNeeded) sel.discardUids.push(uid);
  render();
}
function toggleCostFlipBond(index) {
  const sel = pendingCostSelection; if (!sel) return;
  const i = sel.flipBondIndexes.indexOf(index);
  if (i >= 0) sel.flipBondIndexes.splice(i, 1);
  else if (sel.flipBondIndexes.length < sel.flipNeeded) sel.flipBondIndexes.push(index);
  render();
}
function onHandClick(uid) {
  if (!state || mode === 'aivsai') return;
  if (pendingCostSelection) { toggleCostDiscard(uid); return; }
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
  state = null; pendingCostSelection = null;
  $('game').classList.add('hidden');
  $('menu').classList.remove('hidden');
  $('statusBar').textContent = '選擇模式開始對戰';
}

/* ---------- menu wiring ---------- */
function checkSelectionsLegal(pairs) {
  // pairs: [[selId, mcSelId, who], ...] -> null if all legal, else error text
  for (const [selId, mcSelId, who] of pairs) {
    const r = resolveSelection(selId, mcSelId);
    if (!r.validation.ok) return who + '的牌組不合法：' + r.validation.errors.join('；');
  }
  return null;
}
function wire() {
  ['deckP1', 'deckP2', 'deckP2p'].forEach(function (id) {
    $(id).addEventListener('change', function () { refreshMcSelect(id, id + 'Mc'); });
  });
  $('startAi').addEventListener('click', function () {
    const bad = checkSelectionsLegal([['deckP1', 'deckP1Mc', '你'], ['deckP2', 'deckP2Mc', 'AI']]);
    if (bad) { $('statusBar').textContent = '⚠ ' + bad + '（請到組牌器修正後再存檔）'; return; }
    const mine = resolveSelection('deckP1', 'deckP1Mc'), ai = resolveSelection('deckP2', 'deckP2Mc');
    const fp = $('firstPlayer').value;
    startGame({
      mode: 'ai', myPlayer: 0, deckDefs: [mine.def, ai.def], mcOverrides: [mine.mcOverride, ai.mcOverride],
      seed: Math.floor(Math.random() * 1e9),
      firstPlayer: fp === 'random' ? (Math.random() < 0.5 ? 0 : 1) : parseInt(fp, 10),
      names: ['你', 'AI'],
    });
  });
  $('startAiVsAi').addEventListener('click', function () {
    const bad = checkSelectionsLegal([['deckP1', 'deckP1Mc', 'AI-1'], ['deckP2', 'deckP2Mc', 'AI-2']]);
    if (bad) { $('statusBar').textContent = '⚠ ' + bad + '（請到組牌器修正後再存檔）'; return; }
    const a = resolveSelection('deckP1', 'deckP1Mc'), b = resolveSelection('deckP2', 'deckP2Mc');
    startGame({
      mode: 'aivsai', myPlayer: 0, deckDefs: [a.def, b.def], mcOverrides: [a.mcOverride, b.mcOverride],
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
    if (mode === 'p2p' && p2pRole === 'host' && P2P.isConnected() && myDeckPayload && guestDeckPayload &&
        confirm('以相同牌組重開一局？（取消則回選單）')) {
      const msg = { kind: 'start', seed: Math.floor(Math.random() * 1e9), decks: [myDeckPayload, guestDeckPayload], firstPlayer: Math.random() < 0.5 ? 0 : 1 };
      P2P.send(msg);
      startGame({ mode: 'p2p', myPlayer: 0, deckDefs: msg.decks, seed: msg.seed, firstPlayer: msg.firstPlayer, names: ['你（房主）', '對手'] });
      return;
    }
    backToMenu();
  });

  /* P2P：開局傳完整牌組內容（卡號+張數+主人公），雙方都驗證合法性，不合法拒絕開局。
     對手手牌仍只顯示張數（renderHand 只畫自己的手牌）。 */
  $('hostBtn').addEventListener('click', async function () {
    const bad = checkSelectionsLegal([['deckP2p', 'deckP2pMc', '你']]);
    if (bad) { $('p2pStatus').textContent = '⚠ ' + bad + '（請到組牌器修正後再存檔）'; return; }
    myDeckPayload = D.serializeDeck(resolveSelection('deckP2p', 'deckP2pMc').def);
    guestDeckPayload = null; p2pRole = 'host';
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
    const bad = checkSelectionsLegal([['deckP2p', 'deckP2pMc', '你']]);
    if (bad) { $('p2pStatus').textContent = '⚠ ' + bad + '（請到組牌器修正後再存檔）'; return; }
    myDeckPayload = D.serializeDeck(resolveSelection('deckP2p', 'deckP2pMc').def);
    guestDeckPayload = null; p2pRole = 'guest';
    $('p2pStatus').textContent = '加入房間 ' + code + ' 中…';
    try {
      await P2P.join(code, p2pHandlers());
      P2P.send({ kind: 'hello', deck: myDeckPayload });
      $('p2pStatus').textContent = '已連線，等待房主開始…';
    } catch (e) {
      $('p2pStatus').textContent = '加入失敗：' + (e.type || e.message || e) + '（確認房間碼與房主已建立房間）';
    }
  });
}

/* 舊版用戶端只傳 deckId 時的相容處理：轉成起始牌組 payload。 */
function payloadFromMsg(msg) {
  if (msg && msg.deck && Array.isArray(msg.deck.cards)) return D.serializeDeck(msg.deck);
  if (msg && msg.deckId) return D.serializeDeck(selectionDef(msg.deckId));
  return null;
}

function p2pHandlers() {
  return {
    onConnect: function () { $('p2pStatus').textContent = '對手已連線…'; },
    onClose: function () { $('statusBar').textContent = 'P2P 連線已中斷'; flashPrompt('⚠ 對手連線中斷'); },
    onError: function (e) { $('p2pStatus').textContent = 'P2P 錯誤：' + (e.type || e.message || e); },
    onMessage: function (msg) {
      if (!msg || !msg.kind) return;
      if (msg.kind === 'hello' && p2pRole === 'host') {
        const guestDeck = payloadFromMsg(msg);
        const v = guestDeck ? D.validateDeck(DATA.cards, guestDeck)
          : { ok: false, errors: ['對手未傳送牌組內容'] };
        if (!v.ok) {
          P2P.send({ kind: 'reject', reason: '你的牌組不合法：' + v.errors.join('；') });
          $('p2pStatus').textContent = '⚠ 已拒絕對手牌組（不合法）：' + v.errors.join('；') + '。等待對手修正後重新加入。';
          return;
        }
        guestDeckPayload = guestDeck;
        const start = { kind: 'start', seed: Math.floor(Math.random() * 1e9), decks: [myDeckPayload, guestDeckPayload], firstPlayer: Math.random() < 0.5 ? 0 : 1 };
        P2P.send(start);
        startGame({ mode: 'p2p', myPlayer: 0, deckDefs: start.decks, seed: start.seed, firstPlayer: start.firstPlayer, names: ['你（房主）', '對手'] });
      } else if (msg.kind === 'start' && p2pRole === 'guest') {
        const decks = Array.isArray(msg.decks) ? msg.decks.map(function (d) { return D.serializeDeck(d); })
          : (Array.isArray(msg.deckIds) ? msg.deckIds.map(function (id) { return D.serializeDeck(selectionDef(id)); }) : null);
        if (!decks || decks.length !== 2) {
          $('p2pStatus').textContent = '⚠ 房主傳來的開局資料不完整，已拒絕開局。';
          return;
        }
        for (let i = 0; i < 2; i++) {
          const v = D.validateDeck(DATA.cards, decks[i]);
          if (!v.ok) {
            P2P.send({ kind: 'reject', reason: (i === 0 ? '房主' : '你的') + '牌組不合法：' + v.errors.join('；') });
            $('p2pStatus').textContent = '⚠ 已拒絕開局：' + (i === 0 ? '房主' : '你的') + '牌組不合法：' + v.errors.join('；');
            return;
          }
        }
        guestDeckPayload = decks[0];
        startGame({ mode: 'p2p', myPlayer: 1, deckDefs: decks, seed: msg.seed, firstPlayer: msg.firstPlayer, names: ['對手（房主）', '你'] });
      } else if (msg.kind === 'reject') {
        $('p2pStatus').textContent = '⚠ 對手拒絕開局：' + (msg.reason || '牌組不合法') + '。修正牌組後請重新建立/加入房間。';
        flashPrompt('⚠ 對手拒絕開局：' + (msg.reason || '牌組不合法'));
      } else if (msg.kind === 'action' && state) {
        applyAction(msg.action, { remote: true });
      }
    },
  };
}

/* ---------- 自由組牌器 ---------- */
function builderDef() {
  return {
    id: builder.id, name: builder.name || '', mc: builder.mc,
    cards: Object.keys(builder.counts).filter(function (c) { return builder.counts[c] > 0; })
      .map(function (c) { return { code: c, count: builder.counts[c] }; }),
  };
}
function setBuilderFromDef(def, keepId) {
  const norm = D.normalizeDeck(def);
  builder = { id: keepId ? (def.id || null) : null, name: norm.name || '', mc: norm.mc, counts: {} };
  norm.cards.forEach(function (e) { builder.counts[e.code] = e.count; });
  $('bName').value = builder.name;
  renderBuilder();
}
function builderMsg(msg) { $('bMsg').textContent = msg; }
function changeBuilderCount(code, delta) {
  const next = (builder.counts[code] || 0) + delta;
  if (next <= 0) delete builder.counts[code]; else builder.counts[code] = Math.min(next, 99);
  if (builder.mc && !builder.counts[builder.mc]) builder.mc = null;
  renderBuilder();
}
function cardMetaLine(c, code) {
  c = c || {};
  return code + '・' + (colorsText(c) || '-') + '・費用' + statText(c.deployCost, c.deployCostRaw) +
    (c.classChangeCost != null ? '/轉職' + c.classChangeCost : '') +
    '・戰鬥力' + statText(c.attack, c.attackRaw) + '・支援' + statText(c.support, c.supportRaw) +
    '・射程' + (c.range || '-');
}
function countBtns(code) {
  const wrap = document.createElement('span'); wrap.className = 'countBtns';
  const minus = document.createElement('button'); minus.textContent = '−'; minus.title = '移除1張';
  minus.addEventListener('click', function () { changeBuilderCount(code, -1); });
  const n = document.createElement('span'); n.className = 'inDeckCount';
  n.textContent = 'x' + (builder.counts[code] || 0);
  const plus = document.createElement('button'); plus.textContent = '＋'; plus.title = '加入1張';
  plus.addEventListener('click', function () { changeBuilderCount(code, 1); });
  wrap.append(minus, n, plus);
  return wrap;
}
function renderBuilder() {
  if (!DATA) return;
  const def = builderDef();
  const v = D.validateDeck(DATA.cards, def);
  // same-name group totals (for pool display)
  const groupTotals = {};
  def.cards.forEach(function (e) {
    const k = D.sameNameKey(DATA.cards[e.code]);
    groupTotals[k] = (groupTotals[k] || 0) + e.count;
  });

  /* pool */
  const codes = D.filterCards(DATA.cards, {
    query: $('bQuery').value, color: $('bColor').value, cost: $('bCost').value,
    series: $('bSeries').value, range: $('bRange').value,
  });
  const CAP = 200;
  $('bPoolCount').textContent = '符合條件 ' + codes.length + ' 張（卡池共 ' + Object.keys(DATA.cards).length + ' 張）' +
    (codes.length > CAP ? '，僅顯示前 ' + CAP + ' 張，請縮小搜尋範圍' : '') + '。懸停看完整效果文。';
  const pool = $('bPool'); pool.innerHTML = '';
  codes.slice(0, CAP).forEach(function (code) {
    const c = DATA.cards[code] || {};
    const row = document.createElement('div'); row.className = 'poolRow';
    row.appendChild(cardEl(code, { mini: true, detailTarget: 'builderDetail' }));
    const info = document.createElement('div'); info.className = 'poolInfo';
    const group = groupTotals[D.sameNameKey(c)] || 0;
    info.innerHTML = '<div class="pname">' + esc(c.name_zh || c.name_en || code) + '</div>' +
      '<div class="pmeta">' + esc(cardMetaLine(c, code)) +
      (group > (builder.counts[code] || 0) ? '・同名合計 ' + group + ' 張' : '') + '</div>';
    info.addEventListener('mouseenter', function () { showDetail(code, 'builderDetail'); });
    row.appendChild(info);
    if (Number(c.deployCost) === 1) {
      const mcBtn = document.createElement('button');
      mcBtn.textContent = builder.mc === code ? '主人公' : '設主人公';
      mcBtn.disabled = builder.mc === code;
      mcBtn.addEventListener('click', function () {
        if (!builder.counts[code]) builder.counts[code] = 1;
        builder.mc = code; renderBuilder();
      });
      row.appendChild(mcBtn);
    }
    row.appendChild(countBtns(code));
    pool.appendChild(row);
  });
  if (!codes.length) pool.innerHTML = '<p class="hint">沒有符合條件的卡，換個關鍵字或放寬篩選。</p>';

  /* legality */
  const mcCard = builder.mc ? DATA.cards[builder.mc] : null;
  const mcOk = !!mcCard && builder.counts[builder.mc] > 0 && Number(mcCard.deployCost) === 1;
  const lines = [
    [v.total >= D.MIN_DECK_SIZE, '總數 ' + v.total + ' 張（至少 ' + D.MIN_DECK_SIZE + ' 張，無上限）'],
    [v.sameNameViolations.length === 0, v.sameNameViolations.length
      ? '同名超標：' + v.sameNameViolations.map(function (g) { return '「' + g.name + '」' + g.count + '張（上限' + g.limit + '）'; }).join('、')
      : '同名卡皆未超上限（預設' + D.MAX_SAME_NAME + '張，deckLimit 例外卡不限/依標示；同名＝完整卡名含稱號）'],
    [mcOk, mcOk ? '主人公：' + (mcCard.name_zh || mcCard.name_en) + '（' + builder.mc + '，費用1）'
      : '主人公未選定（須選牌組內出撃費用1的卡）'],
  ];
  $('bLegality').innerHTML =
    '<div class="' + (v.ok ? 'legal' : 'illegal') + '">' + (v.ok ? '✓ 合法牌組，可存檔對戰' : '✗ 尚未合法（可先存草稿，修正後才能對戰）') + '</div>' +
    lines.map(function (l) { return '<div class="' + (l[0] ? 'okLine' : 'badLine') + '">' + (l[0] ? '✓ ' : '✗ ') + esc(l[1]) + '</div>'; }).join('');

  /* MC select */
  const mcSel = $('bMc'); mcSel.innerHTML = '';
  const candidates = D.mcCandidates(DATA.cards, def);
  const ph = document.createElement('option');
  ph.value = ''; ph.textContent = candidates.length ? '— 請選擇主人公 —' : '（先加入費用1的卡）';
  mcSel.appendChild(ph);
  candidates.forEach(function (code) {
    const c = DATA.cards[code] || {};
    const o = document.createElement('option');
    o.value = code; o.textContent = (c.name_zh || c.name_en || code) + '（' + code + '）x' + builder.counts[code];
    mcSel.appendChild(o);
  });
  mcSel.value = builder.mc && candidates.includes(builder.mc) ? builder.mc : '';

  /* current deck list */
  const deckBox = $('bDeck'); deckBox.innerHTML = '';
  const sorted = def.cards.slice().sort(function (a, b) {
    const ca = DATA.cards[a.code] || {}, cb = DATA.cards[b.code] || {};
    return (ca.deployCost == null ? 99 : Number(ca.deployCost)) - (cb.deployCost == null ? 99 : Number(cb.deployCost)) ||
      String(ca.name_zh || a.code).localeCompare(String(cb.name_zh || b.code));
  });
  sorted.forEach(function (e) {
    const c = DATA.cards[e.code] || {};
    const row = document.createElement('div'); row.className = 'deckRow';
    row.appendChild(cardEl(e.code, { mini: true, detailTarget: 'builderDetail' }));
    const info = document.createElement('div'); info.className = 'deckInfo';
    info.innerHTML = '<div class="pname">' + esc(c.name_zh || c.name_en || e.code) +
      (builder.mc === e.code ? ' <span class="mcBadge">主人公</span>' : '') + '</div>' +
      '<div class="pmeta">' + esc(cardMetaLine(c, e.code)) + '</div>';
    info.addEventListener('mouseenter', function () { showDetail(e.code, 'builderDetail'); });
    row.appendChild(info);
    if (Number(c.deployCost) === 1 && builder.mc !== e.code) {
      const mcBtn = document.createElement('button'); mcBtn.textContent = '設主人公';
      mcBtn.addEventListener('click', function () { builder.mc = e.code; renderBuilder(); });
      row.appendChild(mcBtn);
    }
    row.appendChild(countBtns(e.code));
    deckBox.appendChild(row);
  });
  if (!sorted.length) deckBox.innerHTML = '<p class="hint">牌組是空的，從左邊卡池按「＋」加入，或載入起始牌組範本。</p>';

  renderSavedDecks();
}
function renderSavedDecks() {
  const box = $('bSaved'); box.innerHTML = '';
  if (!customDecks.length) { box.innerHTML = '<p class="hint">尚無已存牌組。</p>'; return; }
  customDecks.forEach(function (d) {
    const v = D.validateDeck(DATA.cards, d);
    const mcCard = d.mc ? DATA.cards[d.mc] : null;
    const row = document.createElement('div'); row.className = 'savedRow';
    const info = document.createElement('div');
    info.innerHTML = '<span class="sname">' + esc(d.name || '未命名') + '</span> ' +
      '<span class="smeta">' + D.totalCount(d) + '張・主人公 ' + esc(mcCard ? (mcCard.name_zh || mcCard.name_en) : '未選') +
      '・' + (v.ok ? '合法' : '未合法') + '</span>';
    const btns = document.createElement('span'); btns.className = 'countBtns';
    const load = document.createElement('button'); load.textContent = '載入編輯';
    load.addEventListener('click', function () { setBuilderFromDef(d, true); builderMsg('已載入「' + (d.name || '未命名') + '」編輯。'); });
    const del = document.createElement('button'); del.textContent = '刪除';
    del.addEventListener('click', function () {
      if (!confirm('刪除自訂牌組「' + (d.name || '未命名') + '」？')) return;
      customDecks = customDecks.filter(function (x) { return x.id !== d.id; });
      if (builder.id === d.id) builder.id = null;
      persistCustomDecks(); refreshDeckSelects(true); renderBuilder();
      builderMsg('已刪除「' + (d.name || '未命名') + '」。');
    });
    btns.append(load, del);
    row.append(info, btns);
    box.appendChild(row);
  });
}
function initBuilder() {
  const opts = D.filterOptions(DATA.cards);
  function fill(id, values, allLabel, labelFn) {
    const sel = $(id); sel.innerHTML = '';
    const o = document.createElement('option'); o.value = 'all'; o.textContent = allLabel; sel.appendChild(o);
    values.forEach(function (val) {
      const op = document.createElement('option');
      op.value = String(val); op.textContent = labelFn ? labelFn(val) : String(val);
      sel.appendChild(op);
    });
  }
  fill('bColor', opts.colors, '全部顏色');
  fill('bCost', opts.costs, '全部費用', function (n) { return '費用' + n; });
  fill('bSeries', opts.series, '全部系列');
  fill('bRange', opts.ranges, '全部射程', function (r) { return '射程' + r; });
  const tpl = $('bTemplate'); tpl.innerHTML = '';
  DATA.decks.forEach(function (d) {
    const o = document.createElement('option');
    o.value = d.id; o.textContent = d.id + ' ' + (d.name_zh || d.name_en);
    tpl.appendChild(o);
  });
  ['bQuery', 'bColor', 'bCost', 'bSeries', 'bRange'].forEach(function (id) {
    $(id).addEventListener('input', renderBuilder);
    $(id).addEventListener('change', renderBuilder);
  });
  $('bName').addEventListener('input', function () { builder.name = $('bName').value; });
  $('bMc').addEventListener('change', function () { builder.mc = $('bMc').value || null; renderBuilder(); });
  $('toggleBuilder').addEventListener('click', function () {
    const box = $('builder');
    box.classList.toggle('hidden');
    $('toggleBuilder').textContent = box.classList.contains('hidden') ? '開啟組牌器' : '收起組牌器';
    if (!box.classList.contains('hidden')) { renderBuilder(); box.scrollIntoView({ behavior: 'smooth' }); }
  });
  $('bNew').addEventListener('click', function () {
    setBuilderFromDef({ name: '', mc: null, cards: [] }, false);
    builderMsg('已新增空白牌組。');
  });
  $('bClear').addEventListener('click', function () {
    builder.counts = {}; builder.mc = null; renderBuilder();
    builderMsg('已清空卡片（名稱保留）。');
  });
  $('bLoadTemplate').addEventListener('click', function () {
    const d = deckById($('bTemplate').value);
    setBuilderFromDef({ name: (d.name_zh || d.id) + ' 改', mc: d.mc, cards: d.cards }, false);
    builderMsg('已載入 ' + d.id + ' 為範本，改完記得存檔。');
  });
  $('bSave').addEventListener('click', function () {
    builder.name = $('bName').value.trim() || '未命名自訂牌組';
    $('bName').value = builder.name;
    const def = builderDef();
    const structural = D.validateDeck(DATA.cards, def, { allowDraft: true });
    if (!structural.ok) { builderMsg('⚠ 無法存檔：' + structural.errors.join('；')); return; }
    if (builder.id && customDecks.some(function (d) { return d.id === builder.id; })) {
      customDecks = customDecks.map(function (d) { return d.id === builder.id ? def : d; });
    } else {
      def.id = 'custom-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      builder.id = def.id;
      customDecks.push(def);
    }
    if (!persistCustomDecks()) { builderMsg('⚠ 存檔失敗：瀏覽器 localStorage 不可用或已滿。'); return; }
    refreshDeckSelects(true);
    ['deckP1', 'deckP2p'].forEach(function (id) { $(id).value = 'custom:' + def.id; refreshMcSelect(id, id + 'Mc'); });
    renderBuilder();
    const v = D.validateDeck(DATA.cards, def);
    builderMsg('已存檔「' + def.name + '」（' + D.totalCount(def) + '張）' +
      (v.ok ? '，合法牌組，已選為你的牌組，可直接開始對戰。' : '，但尚未合法：' + v.errors.join('；')));
  });
  $('bExport').addEventListener('click', function () {
    builder.name = $('bName').value.trim();
    $('bCode').value = D.encodeDeckCode(builderDef());
    builderMsg('已匯出牌組碼，可複製分享。');
  });
  $('bCopyCode').addEventListener('click', function () {
    if (!$('bCode').value) $('bExport').click();
    $('bCode').select();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText($('bCode').value).then(
        function () { builderMsg('牌組碼已複製到剪貼簿。'); },
        function () { builderMsg('複製失敗，請手動複製文字框內容。'); });
    } else builderMsg('已選取牌組碼，請按 Ctrl+C 複製。');
  });
  $('bImport').addEventListener('click', function () {
    const r = D.decodeDeckCode($('bCode').value, DATA.cards);
    if (!r.ok) { builderMsg('⚠ 匯入失敗，未載入：' + r.errors.join('；')); return; }
    setBuilderFromDef(r.deck, false);
    const notes = r.warnings.concat(r.validation && !r.validation.ok ? ['合法性提醒：' + r.validation.errors.join('；')] : []);
    builderMsg('已匯入牌組碼（' + D.totalCount(r.deck) + '張），請確認後存檔。' + (notes.length ? ' ' + notes.join('；') : ''));
  });
  renderBuilder();
}

loadData().then(wire).catch(function (e) {
  $('statusBar').textContent = '資料載入失敗：' + e.message + '（請用 http 伺服器或 GitHub Pages 開啟，file:// 無法 fetch JSON）';
});
})();
