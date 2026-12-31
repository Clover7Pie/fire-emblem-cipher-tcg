/* UI layer. Engine: window.FEC_Engine, AI: window.FEC_AI, P2P: window.FEC_P2P */
(function () {
'use strict';
const E = window.FEC_Engine, AI = window.FEC_AI, P2P = window.FEC_P2P, D = window.FEC_Deck;
const $ = function (id) { return document.getElementById(id); };
const COLOR_HEX = { '紅': '#d64541', '藍': '#3d7bd6', '青': '#3d7bd6', '白': '#e8e4d8', '黑': '#3a3a44', '綠': '#3fae6a', '紫': '#8b5cc7', '黃': '#e3c341', '茶': '#a97c50', '無色': '#9aa3b2' };
const CUSTOM_DECKS_KEY = 'fecipher.customDecks.v1';
const PHASE_ZH = { mulligan: '換手', bond: '絆階段', deploy: '出撃階段', action: '行動階段', combat: '戰鬥中', ended: '對局結束' };

let DATA = null; // {cards, decks, effects, images}
let printingChoice = {}; // code -> 選定印刷版本（異圖切換，僅顯示用，不影響狀態/P2P）
let failedImageUrls = new Set(); // 載入失敗的卡圖 URL，fallback 文字佔位卡
let state = null;
let mode = 'ai'; // ai | aivsai | p2p
let myPlayer = 0;
let selectedHandUid = null, selectedUnitId = null;
/* [起]/觸發效果選目標+費用模式：
   {unitId, effectIndex, def, discardNeeded, flipNeeded, tapAllyNeeded, sendBondNeeded,
    discardUids:[], flipBondIndexes:[], costUnitIds:[], sendBondIndexes:[],
    targetUnitId, targetUnitIds:[], targetUid, forChoice:bool}
   點場上單位選目標/橫置費用、點手牌選棄牌、點絆選翻絆/送絆，候選卡以小圖按鈕列出
   （懸停看大圖+完整效果文）；選滿按確認（動作帶全部指定，P2P 同步），可取消。 */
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
  if (state.pendingChoice) return state.pendingChoice.player === myPlayer;
  if (state.pendingCombat) {
    const c = state.pendingCombat;
    // intercept（登場代替/代替承受攻擊）由防禦方決定；實際選擇走 pendingChoice。
    return (c.stage === 'critical' ? c.attackerPlayer : c.defenderPlayer) === myPlayer;
  }
  if (state.phase === 'mulligan') return mulliganExpected() === myPlayer;
  return state.active === myPlayer;
}
function oppPlayer() { return 1 - myPlayer; }

/* ---------- data load ---------- */
async function loadData() {
  const [cards, decks, effects, images] = await Promise.all([
    fetch('data/cards.json').then(function (r) { return r.json(); }),
    fetch('data/decks.json').then(function (r) { return r.json(); }),
    fetch('data/effects.json').then(function (r) { return r.json(); }).catch(function () { return {}; }),
    fetch('data/images.json').then(function (r) { return r.json(); }).catch(function () { return {}; }),
  ]);
  DATA = { cards, decks, effects, images };
  loadCustomDecks();
  refreshDeckSelects(false);
  initBuilder();
  $('statusBar').textContent = '資料載入完成：' + Object.keys(cards).length + ' 張卡、' + decks.length + ' 副牌組、' +
    Object.keys(images).length + ' 張卡圖' +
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
  pendingCostSelection = null;
  selectedHandUid = null;
  if (state.phase !== 'action') selectedUnitId = null;
  render();
  scheduleAi();
  return r;
}
function flashPrompt(msg) { $('prompt').textContent = msg; }

/* AI 待選決策（phase4-B）：一律交給 AI.decideChoice（ai.js 已實作各 kind 的
   期望值決策：棄牌保留必殺/迴避同名卡、移動避開主人公暴露、可選發動依費用
   與手牌判斷等），UI 排程層不再代選。僅保留防卡死安全網：decideChoice 回
   null / 動作被引擎拒絕時，可選者改為不發動；不可選者依序試候選（單位→
   卡片→引擎預設棄牌），確保排程不無限重試同一待決選擇。
   回傳 true 表示待決選擇有進展（已結算或換成下一個）。 */
function aiResolveChoice() {
  const ch = state.pendingChoice;
  if (!ch) return false;
  const p = ch.player;
  const beforeId = ch.id;
  let action = null;
  try { action = AI.decideChoice(state, p); } catch (e) { action = null; }
  if (action) {
    const r = E.dispatch(state, action);
    if (r.ok) return true;
  }
  // 安全網（正常路徑不應走到）：避免 AI 回合/觀戰卡在同一 pendingChoice。
  if (ch.optional) {
    return E.dispatch(state, { type: 'resolveChoice', player: p, uid: null }).ok;
  }
  const fallbacks = [];
  (ch.candidateUnitIds || []).forEach(function (id) {
    fallbacks.push({ type: 'resolveChoice', player: p, unitId: id });
  });
  (ch.candidateUids || []).forEach(function (uid) {
    fallbacks.push({ type: 'resolveChoice', player: p, uid });
  });
  if (ch.kind === 'discardHand') {
    const uid = E.chooseDefaultDiscard(state, p, 1, ch.candidateUids)[0];
    if (uid) fallbacks.push({ type: 'resolveChoice', player: p, uid });
  }
  for (const fb of fallbacks) {
    if (E.dispatch(state, fb).ok) return true;
    if (!state.pendingChoice || state.pendingChoice.id !== beforeId) return true;
  }
  return false;
}
/* 連續結算屬於 player 的待決選擇；無進展即停，避免無限迴圈。 */
function aiResolveChoicesFor(player) {
  let guard = 0;
  while (state.pendingChoice && state.pendingChoice.player === player && guard++ < 20) {
    if (!aiResolveChoice()) break;
  }
}

/* ---------- AI scheduling ---------- */
function scheduleAi() {
  if (!state || state.phase === 'ended') { render(); return; }
  clearTimeout(aiTimer);
  if (mode === 'ai' && state.pendingChoice) {
    // AI 的待決選擇用 decideChoice 結算；人類的待決選擇等玩家點選，
    // 不排 AI 回合（否則 takeTurn 只會回「等對手選擇」並無限重排 timer）。
    if (state.pendingChoice.player === oppPlayer()) {
      aiTimer = setTimeout(function () { aiResolveChoicesFor(oppPlayer()); render(); scheduleAi(); }, 700);
    }
    return;
  }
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
        const r = applyAction({ type: 'evade', player: oppPlayer(), uid: AI.decideEvade(state, oppPlayer()) });
        if (!r.ok) applyAction({ type: 'evade', player: oppPlayer(), uid: null });
      }, 700);
      return;
    }
    if (c && c.stage === 'critical' && c.attackerPlayer === oppPlayer()) {
      aiTimer = setTimeout(function () {
        const r = applyAction({ type: 'critical', player: oppPlayer(), uid: AI.decideCritical(state, oppPlayer()) });
        if (!r.ok) applyAction({ type: 'critical', player: oppPlayer(), uid: null });
      }, 700);
      return;
    }
    if (!c && state.phase !== 'mulligan' && state.active === oppPlayer()) {
      aiTimer = setTimeout(function () {
        AI.takeTurn(state, oppPlayer(), function (a) {
          const r = E.dispatch(state, a);
          // takeTurn 內部已用 decideChoice 結算自己的待決選擇；此處再補一輪
          // （含安全網），確保動作後新排入的 AI 待決選擇不留到下一輪排程。
          aiResolveChoicesFor(oppPlayer());
          render(); return r;
        });
        render(); scheduleAi();
      }, 800);
    }
  } else if (mode === 'aivsai') {
    aiTimer = setTimeout(function () {
      if (state.pendingChoice) {
        aiResolveChoice();
      } else if (state.phase === 'mulligan') {
        const p = mulliganExpected(); // 先攻先換手
        E.dispatch(state, { type: 'mulligan', player: p, doIt: AI.decideMulligan(state, p) });
      } else if (state.pendingCombat) {
        const c = state.pendingCombat;
        if (c.stage === 'critical') {
          const r = E.dispatch(state, { type: 'critical', player: c.attackerPlayer, uid: AI.decideCritical(state, c.attackerPlayer) });
          if (!r.ok) E.dispatch(state, { type: 'critical', player: c.attackerPlayer, uid: null });
        } else {
          const r = E.dispatch(state, { type: 'evade', player: c.defenderPlayer, uid: AI.decideEvade(state, c.defenderPlayer) });
          if (!r.ok) E.dispatch(state, { type: 'evade', player: c.defenderPlayer, uid: null });
        }
      } else {
        AI.takeTurn(state, state.active, function (a) {
          const r = E.dispatch(state, a);
          let g = 0;
          while (g++ < 20 && (state.pendingChoice ||
                 (state.pendingCombat && state.pendingCombat.stage === 'evade'))) {
            if (state.pendingChoice) {
              if (!aiResolveChoice()) break; // decideChoice 結算任一方的待決選擇
            } else {
              const er = E.dispatch(state, { type: 'evade', player: state.pendingCombat.defenderPlayer, uid: AI.decideEvade(state, state.pendingCombat.defenderPlayer) });
              if (!er.ok && state.pendingCombat) {
                E.dispatch(state, { type: 'evade', player: state.pendingCombat.defenderPlayer, uid: null });
              }
            }
          }
          return r;
        });
      }
      render(); scheduleAi();
    }, 650);
  }
}

/* ---------- card element ----------
   真卡圖：使用者 Drive 公開資料夾 SAMPLE 圖（308x431），小圖 sz=w200、
   懸停大圖（big）sz=w800。文字佔位卡永遠先鋪底，圖片載入失敗（onerror）
   移除圖片露出佔位卡，不破版。異圖印刷版本由 printingChoice 決定（僅顯示）。
   隱藏資訊（對手手牌/裏側寶玉/裏側絆/牌組頂）一律走 backEl，不經此函式。 */
function cardEl(code, opts) {
  opts = opts || {};
  const c = DATA.cards[code] || { code, name_zh: code };
  const el = document.createElement('div');
  el.className = 'card' + (opts.mini ? ' mini' : '') + (opts.selected ? ' selected' : '') +
    (opts.targetable ? ' targetable' : '') + (opts.tapped ? ' tapped' : '') + (opts.big ? ' bigCard' : '');
  el.title = (c.name_zh || c.name_en || code) + '（' + code + '）';
  el.innerHTML =
    '<div class="colorBand" style="background:' + (COLOR_HEX[c.color] || '#888') + '"></div>' +
    '<div class="cname">' + esc(c.name_zh || c.name_en || code) + '</div>' +
    '<div class="ccode">' + esc(code) + '・' + esc(colorsText(c)) + '</div>' +
    '<div class="cstats">費用' + statText(c.deployCost, c.deployCostRaw) +
    (c.classChangeCost != null ? ' / 轉職' + c.classChangeCost : '') +
    '<br>戰鬥力' + (opts.power != null ? opts.power : statText(c.attack, c.attackRaw)) +
    ' 支援' + statText(c.support, c.supportRaw) + '<br>射程' + esc(c.range || '-') + '</div>';
  const plan = D.cardImagePlan(DATA.images, c, {
    printing: opts.printing || printingChoice[code],
    size: opts.big ? 'w800' : 'w200',
    failed: failedImageUrls,
  });
  if (plan.mode === 'image') {
    const img = document.createElement('img');
    img.className = 'cardImg';
    img.alt = c.name_zh || c.name_en || code;
    img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
    img.draggable = false;
    img.addEventListener('error', function () {
      failedImageUrls.add(plan.url);
      img.remove(); // 露出底層文字佔位卡
      el.classList.remove('hasImg');
    });
    img.src = plan.url;
    el.appendChild(img);
    el.classList.add('hasImg');
  }
  if (opts.power != null) {
    const chip = document.createElement('span');
    chip.className = 'powerChip' + (c.attack != null && opts.power !== Number(c.attack) ? ' modified' : '');
    chip.textContent = '戰鬥力 ' + opts.power;
    el.appendChild(chip);
  }
  if (opts.badge) {
    const b = document.createElement('span'); b.className = 'badge'; b.textContent = opts.badge;
    el.appendChild(b);
  }
  if (opts.stackCount > 1) {
    const s = document.createElement('span'); s.className = 'stackBadge'; s.textContent = '疊' + opts.stackCount;
    el.appendChild(s);
  }
  el.addEventListener('mouseenter', function () { showDetail(code, opts.detailTarget); });
  el.addEventListener('click', function () { showDetail(code, opts.detailTarget); if (opts.onClick) opts.onClick(); });
  return el;
}
function backEl(label) {
  const el = document.createElement('div');
  el.className = 'card back'; el.textContent = label || 'Cipher';
  return el;
}
/* 隱藏資訊檢查：uid 若是任一方的裏側寶玉/裏側絆，回傳位置標籤（不露卡圖/卡名）；
   否則 null。候選清單渲染前先過此檢查，避免效果選目標時洩漏裏側卡身分。 */
function hiddenZoneLabel(uid) {
  if (!state) return null;
  for (let p = 0; p < 2; p++) {
    const pl = state.players[p];
    const oi = pl.orbs.findIndex(function (o) { return (o && o.uid !== undefined ? o.uid : o) === uid; });
    if (oi >= 0 && !(pl.orbs[oi] && pl.orbs[oi].faceUp)) return '寶玉' + (oi + 1) + '（裏側）';
    const bi = pl.bonds.findIndex(function (b) { return b.uid === uid; });
    if (bi >= 0 && !pl.bonds[bi].faceUp) return '絆' + (bi + 1) + '（裏側）';
  }
  return null;
}

function showDetail(code, targetId) {
  const c = DATA.cards[code]; if (!c) return;
  const auto = E.effectsFor(state || { effects: DATA.effects }, code);
  const box = $(targetId || 'cardDetail'); if (!box) return;
  box.innerHTML = '';
  box.appendChild(cardEl(code, { big: true, detailTarget: targetId }));
  /* 異圖印刷版本切換（比照哥吉拉異圖按鈕）：只換顯示圖，不影響對局狀態，P2P 不需同步。 */
  const printings = D.printingOptions(c);
  if (printings.length > 1) {
    const current = D.resolvePrinting(c, printingChoice[code]);
    const bar = document.createElement('div'); bar.className = 'printingBar';
    const label = document.createElement('span'); label.className = 'hint';
    label.textContent = '異圖印刷版本：';
    bar.appendChild(label);
    printings.forEach(function (p) {
      const b = document.createElement('button');
      b.textContent = p + (p === code ? '（代表）' : '');
      if (p === current) b.className = 'primary';
      b.addEventListener('click', function () {
        printingChoice[code] = p;
        showDetail(code, targetId);
        if (state && targetId !== 'builderDetail') render(); // 場上/手牌同步換圖（僅顯示）
      });
      bar.appendChild(b);
    });
    box.appendChild(bar);
  }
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
    ((c.printings && c.printings.length > 1) ? '<br>印刷版本 ' + esc(c.printings.join(' / ')) + '（異圖數值效果相同，可用上方按鈕切換卡圖）' : '') + '</div>' +
    skills +
    (auto.length
      ? '<p><span class="tag auto">已自動執行</span> ' + auto.map(function (a) { return esc(a.name_zh || a.name_en || a.id); }).join('、') + '</p>'
      : '<p><span class="tag unimplemented">尚未實作</span> 此卡效果尚未實作，目前不會發動。</p>');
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
      const targetable = isHumanTurn() && (
        (state.pendingChoice && state.pendingChoice.candidateUnitIds &&
          state.pendingChoice.candidateUnitIds.includes(u.id)) ||
        (pendingCostSelection && selectionCandidateUnitIds().includes(u.id)) ||
        (state.phase === 'action' && selectedUnitId &&
          E.legalAttackTargets(state, selectedUnitId).includes(u.id)));
      rowEl.appendChild(cardEl(code, {
        tapped: u.tapped, power: E.unitPower(state, u), stackCount: u.stack.length,
        badge: u.isMC ? '主人公' : null,
        selected: selectedUnitId === u.id ||
          !!(pendingCostSelection && (pendingCostSelection.targetUnitId === u.id ||
            (pendingCostSelection.targetUnitIds || []).includes(u.id) ||
            (pendingCostSelection.costUnitIds || []).includes(u.id))),
        targetable,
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
  zoneBox('寶玉區（' + pl.orbs.length + '）', function (z) {
    if (!pl.orbs.length) { z.innerHTML += '（無）'; return; }
    const br = document.createElement('div'); br.className = 'bondRow';
    pl.orbs.forEach(function (o) {
      const uid = o && o.uid !== undefined ? o.uid : o;
      const faceUp = !!(o && o.faceUp);
      if (faceUp) br.appendChild(cardEl(E.codeOf(state, uid), { mini: true }));
      else { const back = backEl('寶玉'); back.classList.add('mini'); back.title = '裏側寶玉'; br.appendChild(back); }
    });
    z.appendChild(br);
  });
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
          selected: !!(pendingCostSelection && isMine &&
            (pendingCostSelection.flipBondIndexes.includes(i) ||
             (pendingCostSelection.sendBondIndexes || []).includes(i) ||
             pendingCostSelection.targetUid === b.uid)),
          onClick: function () {
            if (pendingCostSelection && isMine) onBondSelectionClick(i, b.uid);
          },
        });
        br.appendChild(el);
      } else {
        const el = backEl('絆'); el.classList.add('mini');
        el.title = '裏側絆';
        el.addEventListener('click', function () {
          if (pendingCostSelection && isMine) onBondSelectionClick(i, b.uid);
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
        !!(pendingCostSelection && (pendingCostSelection.discardUids.includes(uid) ||
          pendingCostSelection.targetUid === uid)),
      onClick: function () { onHandClick(uid); },
    }));
  });
  area.appendChild(wrap);
}

/* ---------- 選目標+費用 helpers ---------- */
function selectionSrcUnit(sel) {
  if (sel && sel.srcUnit) return sel.srcUnit; return state.units[sel.unitId]; }
function selectionCandidateUnitIds() {
  const sel = pendingCostSelection;
  if (!sel || !sel.def) return [];
  const src = selectionSrcUnit(sel);
  if (!src) return [];
  const ids = [];
  if (sel.def.target && sel.def.target.indexOf('choose') === 0 &&
      !['chooseRetreatCard', 'chooseHandCard', 'chooseBondCard', 'chooseDeckCard'].includes(sel.def.target)) {
    E.legalTargetUnits(state, src, sel.def).forEach(function (u) { ids.push(u.id); });
  }
  if (sel.def.cost && sel.def.cost.tapAlly) {
    E.costTapAllyCandidates(state, src, sel.def.cost.tapAlly)
      .forEach(function (u) { if (!ids.includes(u.id)) ids.push(u.id); });
  }
  return ids;
}
function selectionCandidateCardUids() {
  const sel = pendingCostSelection;
  if (!sel || !sel.def) return [];
  const src = selectionSrcUnit(sel);
  if (!src) return [];
  if (['chooseRetreatCard', 'chooseHandCard', 'chooseBondCard', 'chooseDeckCard'].includes(sel.def.target))
    return E.legalTargetCards(state, src, sel.def);
  return [];
}
function selectionReady(sel) {
  // discardAnyNumber：可選 0 至全部符合手牌（至少 discardAnyMin 張），
  // 確認前不付費用，取消選擇即整筆取消。
  if (sel.discardAny) {
    if (sel.discardUids.length < (sel.discardAnyMin || 0)) return false;
  } else if (sel.discardUids.length !== sel.discardNeeded) return false;
  if (sel.flipBondIndexes.length !== sel.flipNeeded) return false;
  if ((sel.costUnitIds || []).length !== (sel.tapAllyNeeded || 0)) return false;
  if ((sel.sendBondIndexes || []).length !== (sel.sendBondNeeded || 0)) return false;
  const def = sel.def || {};
  if (def.target && def.target.indexOf('choose') === 0) {
    if (def.targetCount === 'any') return true;
    if (['chooseRetreatCard', 'chooseHandCard', 'chooseBondCard', 'chooseDeckCard'].includes(def.target))
      return !!sel.targetUid;
    return !!sel.targetUnitId || (sel.targetUnitIds || []).length > 0;
  }
  return true;
}
function startSelection(unit, effectIndex, def, forChoice, zone) {
  const cost = def.cost || {};
  pendingCostSelection = {
    unitId: unit.id, effectIndex, def, forChoice: !!forChoice,
    srcUnit: zone ? unit : null,
    zoneType: zone ? zone.type : null, zoneUid: zone ? zone.uid : null,
    discardNeeded: cost.discard || 0, flipNeeded: cost.flipBond || 0,
    discardAny: !!cost.discardAnyNumber,
    discardAnyMin: cost.discardAnyNumber ? (cost.discardAnyNumber.min || 0) : 0,
    tapAllyNeeded: cost.tapAlly ? (cost.tapAlly.count || 1) : 0,
    sendBondNeeded: (cost.sendBondToRetreat || 0) + (cost.sendFaceDownBondToRetreat || 0),
    discardUids: [], flipBondIndexes: [], costUnitIds: [], sendBondIndexes: [],
    targetUnitId: null, targetUnitIds: [], targetUid: null,
  };
  render();
}
function selectionNeedsChoice(def) {
  const cost = def.cost || {};
  return !!(cost.discard || cost.discardAnyNumber || cost.flipBond || cost.tapAlly ||
    cost.sendBondToRetreat || cost.sendFaceDownBondToRetreat ||
    (def.target && def.target.indexOf('choose') === 0));
}
function costLabelOf(def) {
  const cost = def.cost || {};
  return [cost.tap ? '橫置' : '', cost.discard ? '棄' + cost.discard : '',
    cost.discardAnyNumber ? '棄任意張手牌' +
      (cost.discardAnyNumber.min ? '（至少' + cost.discardAnyNumber.min + '張）' : '（可0張）') : '',
    cost.discardAllHand ? '棄全部手牌' : '',
    cost.flipBond ? '翻絆' + cost.flipBond : '',
    cost.tapAlly ? '橫置味方' + (cost.tapAlly.count || 1) : '',
    cost.tapMainCharacter ? '橫置主人公' : '',
    cost.destroySelf ? '破壞自身' : '', cost.retreatSelf ? '自身退避' : '',
    cost.sendBondToRetreat ? '送絆' + cost.sendBondToRetreat + '至退避' : '',
    cost.sendFaceDownBondToRetreat ? '送裏側絆至退避' : '',
    cost.flipOrbUp ? '翻寶玉' + cost.flipOrbUp + '為表側' : '',
    cost.destroyOrb ? '破壞寶玉' + cost.destroyOrb : '',
    cost.sendOrbToRetreat ? '送寶玉' + cost.sendOrbToRetreat + '至退避' : '',
    cost.destroyAlly ? '破壞味方' + (cost.destroyAlly.count || 1) : '',
    cost.retreatAlly ? '味方' + (cost.retreatAlly.count || 1) + '退避' : '',
    cost.sendAllyToBoundless ? '味方送無限區' : '',
    cost.destroyMC ? '破壞主人公' : '']
    .filter(Boolean).join('・');
}
/* [起] 列舉：與引擎 activate 的 defs 順序一致——卡面 [起] 在前、
   取得的 [起] 技能（unit.tempSkills，如 Increase Skill/取得技能/本局取得）
   依取得順序接在後面，effectIndex 才對得上。引擎另有光環動態取得
   （dynamicDefsFor）接在 tempSkills 之後，UI 無法由匯出 API 列舉，
   故不在此列（不影響前方索引）。 */
function activateDefsOf(unit) {
  const defs = E.effectsFor(state, E.codeOf(state, E.topUid(unit)))
    .filter(function (d) { return d.trigger === 'activate'; })
    .map(function (d) { return { def: d, acquired: false }; });
  (unit.tempSkills || []).forEach(function (ts) {
    if (ts.def && ts.def.trigger === 'activate')
      defs.push({ def: ts.def, acquired: true });
  });
  return defs;
}
const AFFINITY_ZH = { Sword: '劍', Lance: '槍', Axe: '斧', Bow: '弓', Tome: '魔道',
  Staff: '杖', Dragon: '龍', Dragonstone: '龍石', Stone: '石', Fang: '牙',
  Beast: '獸', Flying: '飛行', Mounted: '騎馬', Armor: '重甲', Shuriken: '手裏劍',
  Dagger: '短劍', Brawl: '格鬥', Sharp: '銳利', Monster: '魔物',
  Medallion: '紋章', Male: '男性', Female: '女性' };
function affinityLabel(a) { return AFFINITY_ZH[a] ? AFFINITY_ZH[a] + '（' + a + '）' : a; }
/* 新 pendingChoice kind 的中文標籤（提示列前綴，讓玩家知道在選什麼；
   引擎 label 已含效果名與說明，此處只補類型）。 */
const CHOICE_KIND_ZH = {
  revealHandSupport: '公開手牌定支援力',
  deployBeneathChoice: '疊下卡登場',
  stackSameNameChoice: '同名卡疊放',
  destroyOrbInsteadChoice: '改破寶玉代替破壞',
  mcTransferChoice: '主人公轉移',
  chooseAreaDestroyNonMc: '選區域破壞非主人公',
  chooseAreaDestroy: '選區域破壞',
  guessCard: '猜測',
  chooseAffinity: '選屬性',
  lookTopPick: '看牌組頂選卡',
  orderTop: '排牌組頂順序',
  supportDisposition: '支援卡去向',
  discardAnyThen: '任意棄牌',
};
function choiceKindLabel(ch) {
  if (state.pendingCombat && state.pendingCombat.stage === 'intercept')
    return '登場代替（攔截攻擊）';
  return CHOICE_KIND_ZH[ch.kind] || null;
}
/* 文字候選（candidateUids 不是卡 uid）：guessCard 的是/否・奇數/偶數、
   chooseAffinity 的屬性名、區域破壞的 front/back。不可當卡渲染
   （會洩漏/誤顯示），一律以可讀文字按鈕呈現；未知字串候選同理。 */
function textCandidateLabel(ch, uid) {
  if (ch.kind === 'guessCard') return '猜「' + uid + '」';
  if (ch.kind === 'chooseAffinity') return '屬性：' + affinityLabel(uid);
  if (ch.kind === 'chooseAreaDestroyNonMc' || ch.kind === 'chooseAreaDestroy')
    return uid === 'front' ? '前衛（破壞其中非主人公敵方）'
      : uid === 'back' ? '後衛（破壞其中非主人公敵方）' : String(uid);
  return String(uid);
}
function isTextCandidate(ch, uid) {
  return ['guessCard', 'chooseAffinity', 'chooseAreaDestroyNonMc',
    'chooseAreaDestroy'].includes(ch.kind) || !E.codeOf(state, uid);
}
/* 必殺/迴避替代費用（critEvadeAltCost）列舉：比照引擎 critEvadeAltCosts
   的來源（場上光環/手牌 SPEC/表側絆光環）與 for/unitName/filter/condition
   過濾；光環目標以 target 欄位近似判定（self/allAllies/otherAllies/
   mainCharacter/namedAlly）。回傳 [{label, sourceCode}]，點擊送
   {altCost:true}（棄牌型替代費用引擎亦接受 altCost 觸發其自動挑選；
   discardSelfCard 需 sourceUid 在手牌）。多種替代費用同時可付時，
   引擎依其列舉順序付第一種可付者，UI 無法指定付哪一種。 */
function altCostLabel(alt) {
  const n = alt.amount || 1;
  switch (alt.kind) {
    case 'flipBond': case 'flipBondFilter': return '翻' + n + '張絆為裏側';
    case 'flipSelfBond': return '翻該絆卡為裏側';
    case 'sendBond': case 'sendBondAmount': return '送' + n + '張絆至退避區';
    case 'sendHandAll': return '手牌全部送退避區';
    case 'discardFilter': case 'discardFilterAmount': return '棄' + n + '張符合條件的手牌';
    case 'discardCostEqual': return '棄1張出撃費用' + alt.amount + '的手牌';
    case 'discardSelf': case 'discardSelfCard': return '棄該手牌本身';
    case 'destroyOtherAlly': return '破壞1名其他味方';
    default: return '替代費用（' + alt.kind + '）';
  }
}
function critEvadeAltOptions(unit, kind) {
  const out = [], p = myPlayer;
  function matchFor(ef) {
    if (ef.filter && !E.unitMatchesFilter(state, unit, unit, ef.filter)) return false;
    if (ef.unitName && !E.unitNamesOf(state, unit).includes(ef.unitName)) return false;
    if (ef.allyCritical && kind !== 'critical') return false;
    return !ef.for || ef.for === 'both' || ef.for === kind;
  }
  function auraTargets(src, d) {
    const t = d.target || 'self';
    if (t === 'self') return src.id === unit.id;
    if (t === 'otherAllies') return src.id !== unit.id;
    if (t === 'allAllies' || t === 'allUnits') return true;
    if (t === 'mainCharacter') return !!unit.isMC;
    if (t === 'namedAlly') {
      const f = d.targetFilter || {};
      const names = f.unitNameAny || (f.unitName ? [f.unitName] : []);
      return src.id !== unit.id &&
        E.unitNamesOf(state, unit).some(function (n) { return names.includes(n); });
    }
    return false;
  }
  E.unitsOf(state, p).forEach(function (src) {
    E.effectsFor(state, E.codeOf(state, E.topUid(src))).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect ||
          d.effect.type !== 'critEvadeAltCost' || !matchFor(d.effect)) return;
      if (!d.effect.unitName && !auraTargets(src, d)) return;
      // flipSelfBond 須由絆區該卡支付，場上單位來源不列（見下方絆區掃描）。
      if (d.effect.alt && d.effect.alt.kind === 'flipSelfBond') return;
      if (!E.conditionOk(state, src, d.condition, null)) return;
      out.push({ label: altCostLabel(d.effect.alt || {}),
        sourceCode: E.codeOf(state, E.topUid(src)) });
    });
  });
  state.players[p].hand.forEach(function (uid) {
    E.effectsFor(state, E.codeOf(state, uid)).forEach(function (d) {
      if (d.trigger !== 'spec' || !d.effect ||
          d.effect.type !== 'critEvadeAltCost' || !matchFor(d.effect)) return;
      out.push({ label: altCostLabel(d.effect.alt || {}),
        sourceCode: E.codeOf(state, uid) });
    });
  });
  state.players[p].bonds.forEach(function (b) {
    if (!b.faceUp) return;
    E.effectsFor(state, E.codeOf(state, b.uid)).forEach(function (d) {
      if (d.trigger !== 'aura' || !d.effect ||
          d.effect.type !== 'critEvadeAltCost' || !matchFor(d.effect)) return;
      if (!d.effect.alt || d.effect.alt.kind !== 'flipSelfBond') return;
      out.push({ label: altCostLabel(d.effect.alt),
        sourceCode: E.codeOf(state, b.uid) });
    });
  });
  return out;
}
function onBondSelectionClick(index, uid) {
  const sel = pendingCostSelection; if (!sel) return;
  const pl = state.players[myPlayer];
  if (sel.def && sel.def.target === 'chooseBondCard' &&
      selectionCandidateCardUids().includes(uid)) {
    sel.targetUid = sel.targetUid === uid ? null : uid; render(); return;
  }
  if ((sel.sendBondNeeded || 0) > 0 &&
      (!(sel.def.cost && sel.def.cost.sendFaceDownBondToRetreat) || !pl.bonds[index].faceUp)) {
    const i = sel.sendBondIndexes.indexOf(index);
    if (i >= 0) sel.sendBondIndexes.splice(i, 1);
    else if (sel.sendBondIndexes.length < sel.sendBondNeeded) sel.sendBondIndexes.push(index);
    render(); return;
  }
  toggleCostFlipBond(index);
}

function promptText() {
  if (!state) return '';
  if (state.phase === 'ended') return '🏆 ' + state.players[state.winner].name + ' 獲勝！';
  if (mode === 'aivsai') return 'AI 對 AI 觀戰中…';
  if (state.pendingChoice) {
    const ch = state.pendingChoice;
    /* 對手選擇時不顯示 label：label 可能含對手牌組頂/手牌等隱藏資訊卡名。 */
    if (ch.player !== myPlayer) return '等待對手選擇…';
    const kindZh = choiceKindLabel(ch);
    let guide = '點場上單位/手牌或下方候選卡（懸停看大圖與完整效果文）';
    if (ch.kind === 'guessCard')
      guide = '對手的卡不公開，依提示猜測（答案不顯示）';
    else if (ch.kind === 'chooseAffinity') guide = '點選要取得的屬性';
    else if (ch.kind === 'lookTopPick')
      guide = '已查看牌組頂' + ((ch.revealed || []).length) + '張，點候選卡選取' +
        (ch.pickMax ? '（至多' + ch.pickMax + '張，已選' + ((ch.picked || []).length) + '張）' : '') +
        '，懸停看大圖與完整效果文';
    else if (ch.kind === 'orderTop')
      guide = '依序點選放回牌組頂的順序（先選＝最上方，已排' +
        ((ch.ordered || []).length) + '/' + ((ch.revealed || []).length) + '）';
    else if (ch.kind === 'revealHandSupport')
      guide = '點1張自己的手牌公開，支援力等於其支援力';
    else if (ch.kind === 'destroyOrbInsteadChoice')
      guide = '點1個寶玉改為破壞寶玉代替此單位被破壞（裏側寶玉不露卡名），或取消照常破壞';
    else if (ch.kind === 'mcTransferChoice')
      guide = '點該手牌登場並轉移主人公（其他味方退避），或取消則敗北';
    else if (ch.kind === 'supportDisposition')
      guide = '點支援卡改放指定去向，或取消進退避區';
    return '請選擇' + (kindZh ? '【' + kindZh + '】' : '') + '：' + ch.label +
      (ch.optional ? '（可取消）' : '（不可取消）') + '。' + guide + '。';
  }
  const c = state.pendingCombat;
  if (c) {
    const atk = state.units[c.attackerId], def = state.units[c.defenderId];
    const base = '戰鬥：' + (atk ? E.unitName(state, atk) : '?') + ' ' + E.combatPower(state, 'atk') +
      ' vs ' + (def ? E.unitName(state, def) : '?') + ' ' + E.combatPower(state, 'def') + '。';
    if (c.stage === 'intercept')
      return base + (c.defenderPlayer === myPlayer
        ? '登場代替（攔截攻擊）確認中：若有可代替承受攻擊的效果，會在此選擇。'
        : '等待對手確認登場代替（攔截攻擊）…');
    if (c.stage === 'critical') return base + (c.noCritical ? '本次戰鬥不可必殺攻擊（奇蹟紋章等）。' : '') +
      (c.attackerPlayer === myPlayer ? '點選同角色手牌宣告必殺攻擊，或以替代費用宣告（若有按鈕），或按「不宣告」。' : '等待對手宣告必殺攻擊…');
    const defUnit = state.units[c.defenderId];
    const noEv = c.noEvade || (c.noEvadeNonMC && defUnit && !defUnit.isMC);
    return base + (noEv ? '本次戰鬥不可迴避（神射紋章等）。' : '') +
      (c.defenderPlayer === myPlayer ? '點選同角色手牌宣告神速迴避，或以替代費用宣告（若有按鈕），或按「不迴避」。' : '等待對手宣告神速迴避…');
  }
  if (pendingCostSelection) {
    const sel = pendingCostSelection;
    const parts = [];
    if (sel.def && sel.def.target && sel.def.target.indexOf('choose') === 0)
      parts.push('目標' + (sel.targetUnitId || sel.targetUid ? '已選' : '未選') + '（點場上單位或候選卡）');
    if (sel.discardAny) parts.push('棄任意張手牌：已選 ' + sel.discardUids.length +
      ' 張（可0至全部' + (sel.discardAnyMin ? '，至少' + sel.discardAnyMin + '張' : '') +
      '，點手牌增減）');
    else if (sel.discardNeeded) parts.push('棄手牌 ' + sel.discardUids.length + '/' + sel.discardNeeded + '（點手牌）');
    if (sel.flipNeeded) parts.push('翻絆 ' + sel.flipBondIndexes.length + '/' + sel.flipNeeded + '（點表側絆）');
    if (sel.tapAllyNeeded) parts.push('橫置味方 ' + sel.costUnitIds.length + '/' + sel.tapAllyNeeded + '（點味方單位）');
    if (sel.sendBondNeeded) parts.push('送絆至退避 ' + sel.sendBondIndexes.length + '/' + sel.sendBondNeeded + '（點絆）');
    return '選擇[' + (sel.def.name_zh || sel.def.name_en || '效果') + '] ' +
      parts.join('、') + '，按確認發動後才支付費用；取消選擇不付費用。';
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
  // 待選（觸發效果）：來源卡小圖 + 候選卡小圖按鈕（懸停大圖），可取消依規則
  if (state.pendingChoice && !pendingCostSelection) {
    const ch = state.pendingChoice;
    if (ch.sourceCode && DATA.cards[ch.sourceCode])
      box.appendChild(cardEl(ch.sourceCode, { mini: true }));
    if (ch.kind === 'optionalEffect') {
      btn('發動[' + (ch.def.name_zh || ch.def.name_en || '效果') + ']' +
        (costLabelOf(ch.def) ? '（費用：' + costLabelOf(ch.def) + '）' : ''), function () {
        if (selectionNeedsChoice(ch.def)) startSelection(ch.srcUnit, 0, ch.def, true);
        else applyAction({ type: 'resolveChoice', player: myPlayer, uid: 'activate' });
      }, true);
      btn('不發動', function () {
        applyAction({ type: 'resolveChoice', player: myPlayer, uid: null });
      });
      return;
    }
    if ((ch.kind === 'lookTopPick' || ch.kind === 'orderTop') &&
        (ch.revealed || []).length) {
      // 查看到的牌組頂只呈現給選擇者本人（對手只看到等待選擇）。
      const info = document.createElement('span'); info.className = 'hint';
      info.textContent = ch.kind === 'orderTop'
        ? '已排順序：' + ((ch.ordered || []).map(function (uid) {
            return E.cardName(state, uid); }).join(' → ') || '（尚未選）') + '；'
        : '查看到的牌組頂（已選' + ((ch.picked || []).length) + '張）：';
      box.appendChild(info);
      (ch.revealed || []).forEach(function (uid) {
        const picked = (ch.picked || []).includes(uid) ||
          (ch.ordered || []).includes(uid);
        box.appendChild(cardEl(E.codeOf(state, uid),
          { mini: true, selected: picked, badge: picked ? '已選' : null }));
      });
    }
    (ch.candidateUnitIds || []).forEach(function (id) {
      const u = state.units[id]; if (!u) return;
      const code = E.codeOf(state, E.topUid(u));
      const wrap = document.createElement('span'); wrap.className = 'choiceCand';
      wrap.appendChild(cardEl(code, { mini: true, onClick: function () {
        applyAction({ type: 'resolveChoice', player: myPlayer, unitId: id });
      } }));
      const b = btn(E.unitName(state, u) + '（' + (u.row === 'vanguard' ? '前衛' : '後衛') + '）', function () {
        applyAction({ type: 'resolveChoice', player: myPlayer, unitId: id });
      });
      wrap.appendChild(b); box.appendChild(wrap);
    });
    (ch.candidateUids || []).forEach(function (uid, candIdx) {
      const wrap = document.createElement('span'); wrap.className = 'choiceCand';
      if (isTextCandidate(ch, uid)) {
        // 猜測/屬性/區域等文字候選：不渲染卡圖、不露隱藏卡身分。
        btn(textCandidateLabel(ch, uid), function () {
          applyAction({ type: 'resolveChoice', player: myPlayer, uid });
        });
        return;
      }
      if (['flipOrb', 'lookAtOrb', 'destroyOrb', 'destroyOrbInsteadChoice'].includes(ch.kind)) {
        // 寶玉候選：只顯示位置與表裏，裏側不露卡名（lookAtOrb 選擇前尤其不可洩漏）
        const orbs = state.players[ch.player].orbs;
        const oi = orbs.findIndex(function (o) { return (o && o.uid !== undefined ? o.uid : o) === uid; });
        const faceUp = oi >= 0 && !!(orbs[oi] && orbs[oi].faceUp);
        if (faceUp) wrap.appendChild(cardEl(E.codeOf(state, uid), { mini: true, onClick: function () {
          applyAction({ type: 'resolveChoice', player: myPlayer, uid });
        } }));
        else { const back = backEl('寶玉'); back.classList.add('mini'); back.title = '裏側寶玉'; wrap.appendChild(back); }
        const b = btn('寶玉' + (oi >= 0 ? oi + 1 : candIdx + 1) + '（' + (faceUp ? '表側' : '裏側') + '）' +
          (ch.kind === 'destroyOrbInsteadChoice' ? '：破壞此寶玉代替' : ''), function () {
          applyAction({ type: 'resolveChoice', player: myPlayer, uid });
        });
        wrap.appendChild(b); box.appendChild(wrap); return;
      }
      const hidden = hiddenZoneLabel(uid);
      if (hidden) { // 裏側寶玉/絆候選：只顯示位置，不露卡圖/卡名
        const back = backEl(hidden.indexOf('寶玉') === 0 ? '寶玉' : '絆');
        back.classList.add('mini'); back.title = hidden;
        back.addEventListener('click', function () {
          applyAction({ type: 'resolveChoice', player: myPlayer, uid });
        });
        wrap.appendChild(back);
        const hb = btn(hidden, function () {
          applyAction({ type: 'resolveChoice', player: myPlayer, uid });
        });
        wrap.appendChild(hb); box.appendChild(wrap); return;
      }
      const code = E.codeOf(state, uid);
      wrap.appendChild(cardEl(code, { mini: true, onClick: function () {
        applyAction({ type: 'resolveChoice', player: myPlayer, uid });
      } }));
      let suffix = '';
      if (ch.kind === 'lookTopPick')
        suffix = '（選取至' + ({ hand: '手牌', top: '牌組頂', bottom: '牌組底',
          retreat: '退避區', deploy: '登場', stackSameName: '疊放同名' }[ch.pickDest] || '手牌') + '）';
      else if (ch.kind === 'orderTop')
        suffix = '（排第' + (((ch.ordered || []).length) + 1) + '位）';
      else if (ch.kind === 'revealHandSupport')
        suffix = '（公開，支援力' + statText((DATA.cards[code] || {}).support,
          (DATA.cards[code] || {}).supportRaw) + '）';
      else if (ch.kind === 'deployBeneathChoice') suffix = '（疊下卡登場）';
      else if (ch.kind === 'stackSameNameChoice')
        suffix = ch.stackUnder ? '（疊放於同名單位下方）' : '（疊放於同名單位上方）';
      else if (ch.kind === 'mcTransferChoice') suffix = '（登場並轉移主人公）';
      else if (ch.kind === 'supportDisposition')
        suffix = '（支援卡改放' + ({ supportToBond: '絆區', supportToHand: '手牌',
          supportToDeckTop: '牌組頂', supportDeploy: '登場',
          supportStackSameName: '疊放成長', supportStackGrowth: '疊放成長' }[ch.disposition] || '指定去向') +
          (ch.dispositionFlipBond ? '，費用翻絆' + ch.dispositionFlipBond : '') + '）';
      const b = btn(E.cardName(state, uid) + suffix, function () {
        applyAction({ type: 'resolveChoice', player: myPlayer, uid });
      });
      wrap.appendChild(b); box.appendChild(wrap);
    });
    if (ch.optional) btn(
      ch.kind === 'lookTopPick' ? '結束選取（已選' + ((ch.picked || []).length) + '張，其餘依效果處理）'
      : ch.kind === 'destroyOrbInsteadChoice' ? '取消（照常破壞此單位）'
      : ch.kind === 'mcTransferChoice' ? '取消（不轉移，敗北）'
      : ch.kind === 'supportDisposition' ? '取消（支援卡進退避區）'
      : ch.kind === 'deployBeneathChoice' ? '取消（不登場）'
      : '取消（不發動）', function () {
      applyAction({ type: 'resolveChoice', player: myPlayer, uid: null });
    });
    return;
  }
  if (pendingCostSelection) {
    const sel = pendingCostSelection;
    const src = selectionSrcUnit(sel);
    if (src) box.appendChild(cardEl(E.codeOf(state, E.topUid(src)), { mini: true }));
    // 候選卡（回收/搜尋/手牌/絆目標）：小圖+名稱，懸停看大圖完整效果文
    selectionCandidateCardUids().forEach(function (uid) {
      const wrap = document.createElement('span'); wrap.className = 'choiceCand';
      const hidden = hiddenZoneLabel(uid);
      if (hidden) { // 裏側絆等候選：只顯示位置，不露卡圖/卡名
        const back = backEl(hidden.indexOf('寶玉') === 0 ? '寶玉' : '絆');
        back.classList.add('mini'); back.title = hidden;
        if (sel.targetUid === uid) back.classList.add('selected');
        back.addEventListener('click', function () {
          sel.targetUid = sel.targetUid === uid ? null : uid; render();
        });
        wrap.appendChild(back);
      } else {
        wrap.appendChild(cardEl(E.codeOf(state, uid), { mini: true, selected: sel.targetUid === uid,
          onClick: function () { sel.targetUid = sel.targetUid === uid ? null : uid; render(); } }));
      }
      const b = btn(hidden || E.cardName(state, uid), function () {
        sel.targetUid = sel.targetUid === uid ? null : uid; render();
      });
      if (sel.targetUid === uid) b.className = 'primary';
      wrap.appendChild(b); box.appendChild(wrap);
    });
    if (sel.discardAny) {
      const info = document.createElement('span'); info.className = 'hint';
      info.textContent = '任意棄牌費用：已選' + sel.discardUids.length +
        '張（點手牌增減，可0張；確認後才付費用）';
      box.appendChild(info);
      btn('全選符合手牌', function () {
        const src = selectionSrcUnit(sel);
        const filter = sel.def.cost.discardAnyNumber.filter;
        sel.discardUids = state.players[myPlayer].hand.filter(function (uid) {
          return !src || !filter || E.cardMatchesFilter(state, src, uid, filter);
        });
        render();
      });
      btn('清除棄牌選擇（0張）', function () { sel.discardUids = []; render(); });
    }
    const confirmBtn = btn('確認發動[' + (sel.def.name_zh || sel.def.name_en || '效果') + ']', function () {
      const payload = {
        discardUids: sel.discardUids.slice(), flipBondIndexes: sel.flipBondIndexes.slice(),
        costUnitIds: sel.costUnitIds.slice(), sendBondIndexes: sel.sendBondIndexes.slice(),
        targetUnitId: sel.targetUnitId, targetUnitIds: sel.targetUnitIds.slice(),
        targetUid: sel.targetUid,
      };
      if (sel.forChoice) {
        applyAction(Object.assign({ type: 'resolveChoice', player: myPlayer,
          uid: sel.targetUid || 'activate', unitId: sel.targetUnitId }, payload));
      } else if (sel.zoneType) {
        applyAction(Object.assign({ type: sel.zoneType, player: myPlayer,
          uid: sel.zoneUid, effectIndex: sel.effectIndex }, payload));
      } else {
        applyAction(Object.assign({ type: 'activate', player: myPlayer,
          unitId: sel.unitId, effectIndex: sel.effectIndex }, payload));
      }
    }, true);
    confirmBtn.disabled = !selectionReady(sel);
    btn('取消選擇', function () { pendingCostSelection = null; render(); });
    return;
  }
  const c = state.pendingCombat;
  if (c) {
    // 必殺/迴避替代費用：列出可用替代費用（附來源卡小圖，懸停大圖+完整效果）。
    const altKind = c.stage === 'critical' && c.attackerPlayer === myPlayer ? 'critical'
      : c.stage === 'evade' && c.defenderPlayer === myPlayer ? 'evade' : null;
    if (altKind) {
      const unit = state.units[altKind === 'critical' ? c.attackerId : c.defenderId];
      if (unit) critEvadeAltOptions(unit, altKind).forEach(function (opt) {
        if (opt.sourceCode && DATA.cards[opt.sourceCode])
          box.appendChild(cardEl(opt.sourceCode, { mini: true }));
        btn((altKind === 'critical' ? '必殺攻擊' : '神速迴避') +
          '（替代費用：' + opt.label + '）', function () {
          applyAction({ type: altKind, player: myPlayer, uid: null, altCost: true });
        });
      });
    }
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
      const moveBtn = btn(u.tapped ? '已橫置，無法移動' : '移動至' + (u.row === 'vanguard' ? '後衛' : '前衛') + '（移動後橫置）',
        function () { applyAction({ type: 'move', player: myPlayer, unitId: u.id }); });
      moveBtn.disabled = !!u.tapped;
      const defs = activateDefsOf(u); // 卡面[起]＋取得的[起]技能（tempSkills）
      defs.forEach(function (entry, i) {
        const d = entry.def;
        const costLabel = costLabelOf(d);
        const targetLabel = d.target && d.target.indexOf('choose') === 0 ? '・選目標' : '';
        btn((entry.acquired ? '[起・取得] ' : '[起] ') + (d.name_zh || d.name_en || '效果') +
          (costLabel ? '（費用：' + costLabel + '）' : '') + targetLabel, function () {
          if (selectionNeedsChoice(d)) startSelection(u, i, d, false);
          else applyAction({ type: 'activate', player: myPlayer, unitId: u.id, effectIndex: i });
        });
      });
      if (!defs.length) {
        const s = document.createElement('span'); s.className = 'hint';
        s.textContent = '（此單位目前無可發動的[起]效果）';
        box.appendChild(s);
      }
    }
    // phase5: HAND/BOND [起]（選取手牌 / 表側絆卡）
    if (selectedHandUid && state.players[myPlayer].hand.includes(selectedHandUid)) {
      const hdefs = E.effectsFor(state, E.codeOf(state, selectedHandUid))
        .filter(function (d) { return d.trigger === 'handActivate'; });
      hdefs.forEach(function (d, i) {
        btn('[手] ' + (d.name_zh || d.name_en || '效果'), function () {
          const mc = Object.values(state.units).find(function (x) {
            return x.owner === myPlayer && x.isMC; });
          const pseudo = { id: 'hand-' + selectedHandUid, owner: myPlayer,
            stack: [selectedHandUid], row: mc ? mc.row : 'vanguard',
            tapped: false, tempPower: 0, isMC: false };
          if (selectionNeedsChoice(d))
            startSelection(pseudo, i, d, false,
              { type: 'activateHand', uid: selectedHandUid });
          else applyAction({ type: 'activateHand', player: myPlayer,
            uid: selectedHandUid, effectIndex: i });
        });
      });
    }
    state.players[myPlayer].bonds.forEach(function (b) {
      if (!b.faceUp) return;
      const bdefs = E.effectsFor(state, E.codeOf(state, b.uid))
        .filter(function (d) { return d.trigger === 'bondActivate'; });
      bdefs.forEach(function (d, i) {
        btn('[絆] ' + E.cardName(state, b.uid) + '：' +
          (d.name_zh || d.name_en || '效果'), function () {
          const mc = Object.values(state.units).find(function (x) {
            return x.owner === myPlayer && x.isMC; });
          const pseudo = { id: 'bond-' + b.uid, owner: myPlayer,
            stack: [b.uid], row: mc ? mc.row : 'vanguard',
            tapped: false, tempPower: 0, isMC: false };
          if (selectionNeedsChoice(d))
            startSelection(pseudo, i, d, false,
              { type: 'activateBond', uid: b.uid });
          else applyAction({ type: 'activateBond', player: myPlayer,
            uid: b.uid, effectIndex: i });
        });
      });
    });
    btn('結束回合', function () { applyAction({ type: 'endTurn', player: myPlayer }); }, true);
  }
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
  document.querySelectorAll('.boardBgImg').forEach(function (img) {
    if (!img.getAttribute('src')) img.src = $('boardBg').src; // 對手區底圖複用同一張場地紙（deploy 只內嵌一份）
    img.style.display = boardBgOn ? '' : 'none';
  });
  renderPlayerArea($('oppAreaInner'), oppPlayer(), false);
  renderPlayerArea($('myAreaInner'), myPlayer, true);
  renderHand();
  $('phaseInfo').textContent = '第' + state.turn + '回合・' + (PHASE_ZH[state.phase] || state.phase) +
    '・' + (state.phase === 'ended' ? '結束' : state.players[state.active].name + ' 的回合') +
    (mode === 'p2p' ? '・P2P ' + (p2pRole === 'host' ? '房主' : '加入者') : '');
  $('prompt').textContent = promptText();
  renderButtons(); renderLog();
  $('statusBar').textContent = mode === 'p2p' ? ('P2P ' + (P2P.isConnected() ? '已連線' : '未連線')) :
    mode === 'aivsai' ? 'AI 對 AI 觀戰' : '單機 AI 對戰';
}

/* ---------- clicks ---------- */
function toggleCostDiscard(uid) {
  const sel = pendingCostSelection; if (!sel) return;
  const i = sel.discardUids.indexOf(uid);
  if (i >= 0) sel.discardUids.splice(i, 1);
  else if (sel.discardAny) {
    // 任意張：0 至全部符合 filter 的手牌皆可，確認前可自由增減/取消。
    const src = selectionSrcUnit(sel);
    const filter = sel.def.cost && sel.def.cost.discardAnyNumber &&
      sel.def.cost.discardAnyNumber.filter;
    if (!src || !filter || E.cardMatchesFilter(state, src, uid, filter))
      sel.discardUids.push(uid);
    else { flashPrompt('⚠ 此手牌不符合任意棄牌費用的條件'); return; }
  }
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
  if (state.pendingChoice && state.pendingChoice.player === myPlayer &&
      (state.pendingChoice.candidateUids || []).includes(uid)) {
    applyAction({ type: 'resolveChoice', player: myPlayer, uid }); return;
  }
  if (pendingCostSelection) {
    const sel = pendingCostSelection;
    if (sel.def && sel.def.target === 'chooseHandCard' &&
        selectionCandidateCardUids().includes(uid)) {
      sel.targetUid = sel.targetUid === uid ? null : uid; render(); return;
    }
    toggleCostDiscard(uid); return;
  }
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
  if (state.pendingChoice && state.pendingChoice.player === myPlayer &&
      (state.pendingChoice.candidateUnitIds || []).includes(unit.id) &&
      !pendingCostSelection) {
    applyAction({ type: 'resolveChoice', player: myPlayer, unitId: unit.id }); return;
  }
  if (pendingCostSelection) {
    const sel = pendingCostSelection;
    const src = selectionSrcUnit(sel);
    const isTargetCand = src && sel.def.target && sel.def.target.indexOf('choose') === 0 &&
      E.legalTargetUnits(state, src, sel.def).some(function (u) { return u.id === unit.id; });
    if (isTargetCand) {
      if (sel.def.targetCount === 'any') {
        const i = sel.targetUnitIds.indexOf(unit.id);
        if (i >= 0) sel.targetUnitIds.splice(i, 1); else sel.targetUnitIds.push(unit.id);
      } else {
        sel.targetUnitId = sel.targetUnitId === unit.id ? null : unit.id;
        sel.targetUnitIds = sel.targetUnitId ? [sel.targetUnitId] : [];
      }
      render(); return;
    }
    if (sel.tapAllyNeeded && src && sel.def.cost && sel.def.cost.tapAlly &&
        E.costTapAllyCandidates(state, src, sel.def.cost.tapAlly)
          .some(function (u) { return u.id === unit.id; })) {
      const i = sel.costUnitIds.indexOf(unit.id);
      if (i >= 0) sel.costUnitIds.splice(i, 1);
      else if (sel.costUnitIds.length < sel.tapAllyNeeded) sel.costUnitIds.push(unit.id);
      render(); return;
    }
    return;
  }
  // deploy phase: selected hand + own same-name unit = class change
  if (state.phase === 'deploy' && isHumanTurn() && selectedHandUid && unit.owner === myPlayer) {
    const card = E.cardOf(state, selectedHandUid);
    // 同名升級/轉職，或 SPEC 允許自指定角色轉職（如丹維德←德弗丹「同一個人？」）
    const allowFrom = E.effectsFor(state, card.code).some(function (d) {
      return d.trigger === 'spec' && d.effect &&
        (d.effect.type === 'allowLevelUpFromAny' ||
         (d.effect.type === 'allowLevelUpFrom' &&
          (d.effect.fromAnyAlly ||
           (d.effect.fromNames || []).includes(E.unitName(state, unit)))));
    });
    if (card.unit === E.unitName(state, unit) || allowFrom) {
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
        function () { builderMsg('複製失敗，請自行複製文字框內容。'); });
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
