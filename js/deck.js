/* Deck building / validation / deck-code logic — pure, no DOM.
   Browser: window.FEC_Deck. Node: module.exports. Used by ui.js, P2P validation and tests.

   【同名判定定義】官方規則「同名卡最多4張」的「同名」= 完整卡名（稱號＋角色名），
   不是角色（unit）本身。證據（現有276張資料，2026-12-31查核）：
   - unit 只有163個、94個角色有多張不同稱號的卡；name_zh 276個全不重複（每張卡稱號都不同）。
   - 12副起始牌組每副都有同 unit 合計超過4張（例 S01 馬爾斯 4+2=6、S05 艾克7張），
     若同名以 unit 計，官方起始牌組本身就違法，故同名必以完整卡名計。
   因此 sameNameKey(card) 依序取：
   1. card.cardNameKey（全卡池資料的同名鍵，角色名|稱號，最優先）
   2. card.sameNameKey / card.nameKey（其他明確同名鍵）
   3. card.printings（同卡異版/再錄的卡號陣列）→ 以排序後第一個卡號為鍵，
      讓不同卡號的再錄版合併計數
   4. name_zh（完整中文卡名，含稱號）
   5. name_en（完整英文卡名）
   6. unit + title_en / title_zh
   7. code（最後手段）
   同名上限：預設 4 張；card.deckLimit 為數字時以該數字為上限，
   deckLimit 為 null（欄位存在）時不限張數（如 Risen 等例外卡）。
   所有欄位讀取皆防禦性處理：缺欄位不 throw。 */
(function (global) {
'use strict';

var MIN_DECK_SIZE = 50;
var MAX_SAME_NAME = 4;

function str(v) { return v == null ? '' : String(v); }
function normName(s) { return str(s).trim().replace(/\s+/g, ' ').toLowerCase(); }

function sameNameKey(card) {
  if (!card || typeof card !== 'object') return '';
  if (card.cardNameKey) return 'key:' + normName(card.cardNameKey);
  if (card.sameNameKey) return 'key:' + normName(card.sameNameKey);
  if (card.nameKey) return 'key:' + normName(card.nameKey);
  if (Array.isArray(card.printings) && card.printings.length) {
    var codes = card.printings.map(str).filter(Boolean).sort();
    if (codes.length) return 'print:' + codes[0];
  }
  if (card.name_zh) return 'zh:' + normName(card.name_zh);
  if (card.name_en) return 'en:' + normName(card.name_en);
  if (card.unit) return 'unit:' + normName(card.unit) + '|' + normName(card.title_zh || card.title_en || '');
  return 'code:' + str(card.code);
}
/* 同名上限：deckLimit 欄位不存在 → 4；為 null → 不限（Infinity）；為數字 → 該數字。 */
function deckLimitOf(card) {
  if (!card || typeof card !== 'object') return MAX_SAME_NAME;
  // SPEC deck-unlimited in skill text (e.g. Legion B15-041HN, Necrodragon
  // B09-048HN) even when cards.json has no deckLimit field.
  var skills = Array.isArray(card.skills) ? card.skills : [];
  for (var i = 0; i < skills.length; i++) {
    var tx = str(skills[i] && (skills[i].text_en || skills[i].text || ''));
    if (/5 or more (copies|cards)[^.]*in your Deck/i.test(tx)) return Infinity;
  }
  if (!('deckLimit' in card) || card.deckLimit === undefined)
    return MAX_SAME_NAME;
  if (card.deckLimit === null) return Infinity;
  var n = Number(card.deckLimit);
  return isFinite(n) && n >= 0 ? n : MAX_SAME_NAME;
}
function displayName(card, code) {
  if (!card) return code || '?';
  return card.name_zh || card.name_en || card.unit || card.code || code || '?';
}
function seriesOf(code, card) {
  if (card && (card.series || card.set)) return str(card.series || card.set);
  var m = str(code).match(/^([A-Za-z]+\d+)/);
  return m ? m[1].toUpperCase() : str(code).split('-')[0].toUpperCase();
}

/* Normalize any deck-ish input into {id,name,mc,cards:[{code,count}]} with
   duplicate codes merged (first-seen order kept). Counts coerced to integers;
   non-positive / non-numeric entries are dropped here and reported by validateDeck
   when it inspects the raw input. */
function normalizeDeck(deck) {
  var out = { id: null, name: '', mc: null, cards: [] };
  if (!deck || typeof deck !== 'object') return out;
  out.id = deck.id || null;
  out.name = str(deck.name || deck.name_zh || deck.name_en || '');
  out.mc = deck.mc || null;
  var byCode = {}, order = [];
  (Array.isArray(deck.cards) ? deck.cards : []).forEach(function (e) {
    if (!e || !e.code) return;
    var code = str(e.code).trim();
    var count = Math.floor(Number(e.count));
    if (!code || !isFinite(count)) return;
    if (!(code in byCode)) { byCode[code] = 0; order.push(code); }
    byCode[code] += count;
  });
  out.cards = order.filter(function (c) { return byCode[c] > 0; })
    .map(function (c) { return { code: c, count: byCode[c] }; });
  return out;
}
function totalCount(deck) {
  return normalizeDeck(deck).cards.reduce(function (s, e) { return s + e.count; }, 0);
}
function countOf(deck, code) {
  var found = normalizeDeck(deck).cards.filter(function (e) { return e.code === code; })[0];
  return found ? found.count : 0;
}
/* Distinct deployCost-1 cards present in the deck = legal MC candidates. */
function mcCandidates(cards, deck) {
  cards = cards || {};
  return normalizeDeck(deck).cards
    .filter(function (e) { var c = cards[e.code]; return c && Number(c.deployCost) === 1; })
    .map(function (e) { return e.code; });
}

/* validateDeck(cards, deck, opts?) -> {ok, errors[], warnings[], total, sameNameViolations[]}
   Rules: total >= 50 (no upper limit), same-name (see header) <= 4,
   MC chosen, present in deck, deployCost === 1, every code exists, counts positive integers.
   opts.allowDraft: still reports everything, but ok only reflects structural soundness
   (codes exist / counts sane) — used when saving an unfinished draft. */
function validateDeck(cards, deck, opts) {
  cards = cards || {}; opts = opts || {};
  var errors = [], warnings = [];
  if (!deck || typeof deck !== 'object' || !Array.isArray(deck.cards)) {
    return { ok: false, errors: ['牌組格式不正確（缺少 cards 清單）'], warnings: warnings, total: 0, sameNameViolations: [] };
  }
  // raw-entry checks (before merging hides them)
  var seen = {};
  deck.cards.forEach(function (e, i) {
    if (!e || !e.code) { errors.push('第' + (i + 1) + '筆卡片缺少卡號'); return; }
    var code = str(e.code).trim();
    if (!cards[code]) errors.push('卡號不存在於卡池：' + code);
    if (!Number.isInteger(Number(e.count)) || Number(e.count) <= 0)
      errors.push(code + ' 的張數不正確（' + e.count + '），須為正整數');
    if (seen[code]) warnings.push(code + ' 重複列出，已合併計數');
    seen[code] = true;
  });
  var norm = normalizeDeck(deck);
  var total = norm.cards.reduce(function (s, e) { return s + e.count; }, 0);
  if (total < MIN_DECK_SIZE) errors.push('牌組總數 ' + total + ' 張，未達下限 ' + MIN_DECK_SIZE + ' 張');

  var byName = {};
  norm.cards.forEach(function (e) {
    var c = cards[e.code]; if (!c) return;
    var k = sameNameKey(c);
    if (!byName[k]) byName[k] = { name: displayName(c, e.code), count: 0, codes: [], limit: MAX_SAME_NAME, limitExplicit: null };
    // 同名群組上限：任一版 deckLimit:null（不限）即整群不限；
    // 有明確數字上限時取最小的明確數字；皆未指定時預設 4。
    if ('deckLimit' in c && c.deckLimit === null) byName[k].limit = Infinity;
    else if ('deckLimit' in c && c.deckLimit != null && isFinite(Number(c.deckLimit))) {
      var lim = Number(c.deckLimit);
      byName[k].limitExplicit = byName[k].limitExplicit == null ? lim : Math.min(byName[k].limitExplicit, lim);
      if (byName[k].limit !== Infinity) byName[k].limit = byName[k].limitExplicit;
    }
    byName[k].count += e.count; byName[k].codes.push(e.code);
    if (c.deployCost == null)
      warnings.push(displayName(c, e.code) + '（' + e.code + '）出撃費用為' +
        (c.deployCostRaw || 'X') + '，不可通常出撃（需效果/手動處理，未自動）');
  });
  var violations = Object.keys(byName).map(function (k) { return byName[k]; })
    .filter(function (g) { return g.count > g.limit; });
  violations.forEach(function (g) {
    errors.push('同名卡「' + g.name + '」共 ' + g.count + ' 張，超過上限 ' + g.limit +
      ' 張（' + g.codes.join('、') + '）');
  });

  var mc = deck.mc || null;
  if (!mc) errors.push('尚未選擇主人公');
  else if (!cards[mc]) errors.push('主人公卡號不存在於卡池：' + mc);
  else {
    if (countOf(norm, mc) < 1) errors.push('主人公 ' + displayName(cards[mc], mc) + '（' + mc + '）不在牌組內');
    if (Number(cards[mc].deployCost) !== 1)
      errors.push('主人公 ' + displayName(cards[mc], mc) + '（' + mc + '）出撃費用為 ' +
        (cards[mc].deployCost == null ? '不明' : cards[mc].deployCost) + '，須為費用1的卡');
  }
  var structural = errors.filter(function (e) {
    return /不存在|張數不正確|格式不正確|缺少卡號/.test(e);
  });
  return {
    ok: opts.allowDraft ? structural.length === 0 : errors.length === 0,
    errors: errors, warnings: warnings, total: total, sameNameViolations: violations,
  };
}

/* ---------- search / filter ---------- */
function cardSearchText(code, card) {
  card = card || {};
  var parts = [code, card.code, card.baseCode, card.unit, card.name_zh, card.name_en, card.title_zh, card.title_en,
    card.color, card.type, card.symbol_en, card.cardNameKey, seriesOf(code, card)];
  (Array.isArray(card.colors) ? card.colors : []).forEach(function (c) { parts.push(c); });
  (Array.isArray(card.symbols) ? card.symbols : []).forEach(function (s) { parts.push(s); });
  (Array.isArray(card.affinities) ? card.affinities : []).forEach(function (a) { parts.push(a); });
  (Array.isArray(card.skills) ? card.skills : []).forEach(function (s) {
    if (!s) return;
    parts.push(s.name_zh, s.name_en, s.text_zh, s.text_en);
  });
  return parts.filter(Boolean).join(' ').toLowerCase();
}
/* 技能類型：取技能文開頭 [起]/[自]/[常]/[支]/[特] 等標籤（半形括號）。 */
function skillTypesOf(card) {
  var out = [];
  (Array.isArray(card && card.skills) ? card.skills : []).forEach(function (s) {
    var m = str(s && s.text_zh).match(/^\[([^\]]+)\]/);
    if (m && out.indexOf(m[1]) < 0) out.push(m[1]);
  });
  return out;
}
function nameSearchText(code, card) {
  card = card || {};
  return [code, card.code, card.baseCode, card.unit, card.unit_zh, card.name_zh, card.name_en,
    card.title_zh, card.title_en].filter(Boolean).join(' ').toLowerCase();
}
function effectSearchText(card) {
  var parts = [];
  (Array.isArray(card && card.skills) ? card.skills : []).forEach(function (s) {
    if (s) parts.push(s.name_zh, s.name_en, s.text_zh, s.text_en);
  });
  return parts.filter(Boolean).join(' ').toLowerCase();
}
function termsMatch(hay, query) {
  var terms = str(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
  for (var i = 0; i < terms.length; i++) if (hay.indexOf(terms[i]) < 0) return false;
  return true;
}
/* filterCards(cards, {query,name,effect,color,cost,series,range,type,skillType,
   affinity,attackMin,supportMin,sort}) -> [code...]
   query=全欄位（舊行為）；name=卡名/卡號；effect=技能名+效果文。
   sort: code（預設，費用→顏色→卡名→卡號）/ cost / attack / support / name。 */
function filterCards(cards, f) {
  cards = cards || {}; f = f || {};
  var out = Object.keys(cards).filter(function (code) {
    var c = cards[code] || {};
    var cols = (Array.isArray(c.colors) && c.colors.length) ? c.colors : (c.color ? [c.color] : []);
    if (f.color && f.color !== 'all' && cols.indexOf(f.color) < 0) return false;
    if (f.cost != null && f.cost !== '' && f.cost !== 'all' &&
        (c.deployCost == null || Number(c.deployCost) !== Number(f.cost))) return false;
    if (f.series && f.series !== 'all' && seriesOf(code, c) !== str(f.series).toUpperCase()) return false;
    if (f.range && f.range !== 'all' && str(c.range) !== str(f.range)) return false;
    if (f.type && f.type !== 'all' && str(c.type) !== str(f.type)) return false;
    if (f.affinity && f.affinity !== 'all' &&
        (Array.isArray(c.affinities) ? c.affinities : []).indexOf(f.affinity) < 0) return false;
    if (f.skillType && f.skillType !== 'all' && skillTypesOf(c).indexOf(f.skillType) < 0) return false;
    if (f.attackMin != null && f.attackMin !== '' &&
        (c.attack == null || Number(c.attack) < Number(f.attackMin))) return false;
    if (f.supportMin != null && f.supportMin !== '' &&
        (c.support == null || Number(c.support) < Number(f.supportMin))) return false;
    if (f.name && !termsMatch(nameSearchText(code, c), f.name)) return false;
    if (f.effect && !termsMatch(effectSearchText(c), f.effect)) return false;
    if (f.query && !termsMatch(cardSearchText(code, c), f.query)) return false;
    return true;
  });
  var costOf = function (c) { return c.deployCost == null ? 99 : Number(c.deployCost); };
  var numDesc = function (key) { return function (a, b) {
    var va = cards[a][key] == null ? -1 : Number(cards[a][key]);
    var vb = cards[b][key] == null ? -1 : Number(cards[b][key]);
    return vb - va || a.localeCompare(b); }; };
  if (f.sort === 'attack') out.sort(numDesc('attack'));
  else if (f.sort === 'support') out.sort(numDesc('support'));
  else if (f.sort === 'name') out.sort(function (a, b) {
    return displayName(cards[a], a).localeCompare(displayName(cards[b], b)) || a.localeCompare(b); });
  else if (f.sort === 'code') out.sort(function (a, b) { return a.localeCompare(b); });
  else out.sort(function (a, b) {
    var ca = cards[a] || {}, cb = cards[b] || {};
    return costOf(ca) - costOf(cb) ||
      str(ca.color).localeCompare(str(cb.color)) ||
      displayName(ca, a).localeCompare(displayName(cb, b)) ||
      a.localeCompare(b);
  });
  return out;
}
function filterOptions(cards) {
  cards = cards || {};
  var colors = {}, costs = {}, series = {}, ranges = {}, types = {}, affinities = {}, skillTypes = {};
  Object.keys(cards).forEach(function (code) {
    var c = cards[code] || {};
    ((Array.isArray(c.colors) && c.colors.length) ? c.colors : (c.color ? [c.color] : []))
      .forEach(function (col) { colors[col] = true; });
    if (c.deployCost != null && isFinite(Number(c.deployCost))) costs[Number(c.deployCost)] = true;
    series[seriesOf(code, c)] = true;
    if (c.range != null && c.range !== '') ranges[str(c.range)] = true;
    if (c.type) types[str(c.type)] = true;
    (Array.isArray(c.affinities) ? c.affinities : []).forEach(function (a) { affinities[a] = true; });
    skillTypesOf(c).forEach(function (s) { if (s.length <= 3) skillTypes[s] = true; });
  });
  return {
    colors: Object.keys(colors).sort(),
    costs: Object.keys(costs).map(Number).sort(function (a, b) { return a - b; }),
    series: Object.keys(series).sort(),
    ranges: Object.keys(ranges).sort(),
    types: Object.keys(types).sort(),
    affinities: Object.keys(affinities).sort(),
    skillTypes: Object.keys(skillTypes).sort(),
  };
}
/* 費用曲線：[{cost:0..max, count}]，X費用另計 xCount。 */
function costCurve(cards, deck) {
  var norm = normalizeDeck(deck), byCost = {}, max = 0, xCount = 0;
  norm.cards.forEach(function (e) {
    var c = (cards || {})[e.code] || {};
    if (c.deployCost == null) { xCount += e.count; return; }
    var k = Number(c.deployCost);
    byCost[k] = (byCost[k] || 0) + e.count;
    if (k > max) max = k;
  });
  var bars = [];
  for (var i = 0; i <= max; i++) bars.push({ cost: i, count: byCost[i] || 0 });
  return { bars: bars, xCount: xCount };
}
/* JSON 匯出/匯入（比照哥吉拉匯出JSON/匯入JSON；牌組碼文字版仍保留）。 */
function exportDeckJSON(deck) {
  var norm = normalizeDeck(deck);
  return JSON.stringify({ game: 'fire-emblem-cipher', version: 1,
    name: norm.name, mc: norm.mc, cards: norm.cards }, null, 2);
}
function importDeckJSON(text, cards) {
  var data;
  try { data = JSON.parse(str(text)); } catch (e) {
    return { ok: false, errors: ['JSON 解析失敗：' + e.message], deck: null, validation: null };
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.cards))
    return { ok: false, errors: ['JSON 格式不正確：需要 {name, mc, cards:[{code,count}]}'], deck: null, validation: null };
  var errors = [];
  data.cards.forEach(function (e, i) {
    if (!e || !e.code) errors.push('第' + (i + 1) + '筆缺卡號');
    else if (cards && !cards[str(e.code).toUpperCase()]) errors.push('卡號不存在於卡池：' + e.code);
    if (e && !(Number(e.count) > 0)) errors.push('第' + (i + 1) + '筆張數不正確');
  });
  var deck = normalizeDeck({ name: data.name, mc: data.mc ? str(data.mc).toUpperCase() : null,
    cards: data.cards.map(function (e) {
      return { code: str(e && e.code).toUpperCase(), count: Number(e && e.count) }; }) });
  if (!deck.cards.length && !errors.length) errors.push('牌組中沒有任何卡片');
  if (deck.mc && cards && !cards[deck.mc]) errors.push('主人公卡號不存在於卡池：' + deck.mc);
  return { ok: errors.length === 0, errors: errors, deck: deck,
    validation: cards ? validateDeck(cards, deck) : null };
}

/* ---------- deck code (plain text export / import) ----------
   Format:
     # FECipher 牌組碼 v1
     名稱: 我的牌組
     主人公: B01-003ST
     4x S01-001ST
     2x B01-003ST
   Parser also accepts: MC:/Name: headers, full/half-width colon,
   "4 CODE", "CODE x4", "CODE 4", bare "CODE" (=1), comments (# or //),
   trailing card names after the code are ignored. */
function encodeDeckCode(deck) {
  var norm = normalizeDeck(deck);
  var lines = ['# FECipher 牌組碼 v1'];
  if (norm.name) lines.push('名稱: ' + norm.name);
  if (norm.mc) lines.push('主人公: ' + norm.mc);
  norm.cards.slice().sort(function (a, b) { return a.code.localeCompare(b.code); })
    .forEach(function (e) { lines.push(e.count + 'x ' + e.code); });
  return lines.join('\n');
}
var CODE_RE = /[A-Za-z]{1,5}\d{0,3}-\d{1,4}[A-Za-z]{0,4}/;
function decodeDeckCode(text, cards) {
  var errors = [], warnings = [];
  var deck = { id: null, name: '', mc: null, cards: [] };
  var byCode = {}, order = [];
  str(text).split(/\r?\n/).forEach(function (raw, idx) {
    var line = raw.trim(), lineNo = idx + 1;
    if (!line || line[0] === '#' || line.indexOf('//') === 0) return;
    var m;
    if ((m = line.match(/^(?:名稱|牌組名|name)\s*[:：]\s*(.+)$/i))) { deck.name = m[1].trim(); return; }
    if ((m = line.match(/^(?:主人公|mc|main\s*character)\s*[:：]?\s*(\S+)/i))) {
      var mcCode = (m[1].match(CODE_RE) || [m[1]])[0].toUpperCase();
      deck.mc = mcCode; return;
    }
    var count = null, code = null;
    if ((m = line.match(/^(\d+)\s*[xX×]?\s+(\S+)/))) { count = parseInt(m[1], 10); code = (m[2].match(CODE_RE) || [])[0]; }
    else if ((m = line.match(/^(\S+)\s*[xX×]\s*(\d+)/))) { code = (m[1].match(CODE_RE) || [])[0]; count = parseInt(m[2], 10); }
    else if ((m = line.match(/^(\S+)\s+(\d+)\s*$/))) { code = (m[1].match(CODE_RE) || [])[0]; count = parseInt(m[2], 10); }
    else if ((m = line.match(/^(\S+)/))) { code = (m[1].match(CODE_RE) || [])[0]; count = 1; }
    if (!code) { errors.push('第' + lineNo + '行無法解析：' + raw.trim()); return; }
    code = code.toUpperCase();
    if (!count || count <= 0) { errors.push('第' + lineNo + '行張數不正確：' + raw.trim()); return; }
    if (cards && !cards[code]) { errors.push('第' + lineNo + '行卡號不存在於卡池：' + code); return; }
    if (code in byCode) warnings.push('第' + lineNo + '行 ' + code + ' 重複，已合併計數');
    else { byCode[code] = 0; order.push(code); }
    byCode[code] += count;
  });
  deck.cards = order.map(function (c) { return { code: c, count: byCode[c] }; });
  if (!deck.cards.length && !errors.length) errors.push('牌組碼中沒有任何卡片');
  if (deck.mc && cards && !cards[deck.mc]) errors.push('主人公卡號不存在於卡池：' + deck.mc);
  var validation = cards ? validateDeck(cards, deck) : null;
  return { ok: errors.length === 0, deck: deck, errors: errors, warnings: warnings, validation: validation };
}

/* Payload sent over P2P: card codes + counts + MC only (no card data). */
function serializeDeck(deck) {
  var norm = normalizeDeck(deck);
  return { id: norm.id, name: norm.name, mc: norm.mc, cards: norm.cards };
}

/* ---------- 卡圖（使用者 Drive 公開資料夾 SAMPLE 圖 308x431） ----------
   data/images.json：印刷版本卡號 -> Drive fileId（3,177 筆）。
   直連 https://drive.google.com/thumbnail?id={fileId}&sz=w200（小圖）/ w800（懸停大圖）。
   純函式供 ui.js 與 tests 共用；載入失敗 fallback 由 cardImagePlan 判定。 */
var IMAGE_SIZES = { w200: 'w200', w800: 'w800', 200: 'w200', 800: 'w800' };

/* 卡的印刷版本清單（異圖）；無 printings 時退回代表卡號。 */
function printingOptions(card) {
  if (card && Array.isArray(card.printings) && card.printings.length)
    return card.printings.map(str).filter(Boolean);
  return card && card.code ? [str(card.code)] : [];
}
/* 選定印刷版本：preferred 須在清單內，否則代表印刷版（card.code，須在清單內），
   再否則清單第一個。組牌/對戰預設代表印刷版；切換只影響顯示。 */
function resolvePrinting(card, preferred) {
  var opts = printingOptions(card);
  if (!opts.length) return null;
  if (preferred && opts.indexOf(str(preferred)) >= 0) return str(preferred);
  if (card && card.code && opts.indexOf(str(card.code)) >= 0) return str(card.code);
  return opts[0];
}
/* 異圖切換：回傳下一個印刷版本（循環）；單一印刷版回傳自身。 */
function nextPrinting(card, current) {
  var opts = printingOptions(card);
  if (!opts.length) return null;
  var i = opts.indexOf(str(current));
  return opts[(i + 1) % opts.length];
}
/* images 對照表 -> 圖片 URL；無對照或 fileId 不合法回傳 null（走文字佔位卡）。
   size 只接受 w200/w800（或 200/800），其餘預設 w200。 */
function cardImageUrl(images, card, opts) {
  opts = opts || {};
  if (!images || typeof images !== 'object' || !card) return null;
  var printing = resolvePrinting(card, opts.printing);
  var id = printing ? images[printing] : null;
  if (!id || !/^[A-Za-z0-9_-]+$/.test(str(id))) return null;
  var size = IMAGE_SIZES[opts.size] || 'w200';
  return 'https://drive.google.com/thumbnail?id=' + id + '&sz=' + size;
}
/* 呈現計畫：{mode:'image', url, printing} 或 {mode:'placeholder', reason, printing}。
   opts.failed：已載入失敗的 URL 集合（Set 或陣列），命中即 fallback 文字佔位卡。 */
function cardImagePlan(images, card, opts) {
  opts = opts || {};
  var printing = resolvePrinting(card, opts.printing);
  var url = cardImageUrl(images, card, opts);
  if (!url) return { mode: 'placeholder', reason: 'no-image', printing: printing, url: null };
  var failed = opts.failed;
  var isFailed = failed && (typeof failed.has === 'function'
    ? failed.has(url) : Array.isArray(failed) && failed.indexOf(url) >= 0);
  if (isFailed) return { mode: 'placeholder', reason: 'load-failed', printing: printing, url: url };
  return { mode: 'image', reason: null, printing: printing, url: url };
}

var api = {
  MIN_DECK_SIZE: MIN_DECK_SIZE, MAX_SAME_NAME: MAX_SAME_NAME,
  printingOptions: printingOptions, resolvePrinting: resolvePrinting,
  nextPrinting: nextPrinting, cardImageUrl: cardImageUrl, cardImagePlan: cardImagePlan,
  sameNameKey: sameNameKey, deckLimitOf: deckLimitOf, displayName: displayName, seriesOf: seriesOf,
  normalizeDeck: normalizeDeck, totalCount: totalCount, countOf: countOf,
  mcCandidates: mcCandidates, validateDeck: validateDeck,
  filterCards: filterCards, filterOptions: filterOptions, cardSearchText: cardSearchText,
  encodeDeckCode: encodeDeckCode, decodeDeckCode: decodeDeckCode, serializeDeck: serializeDeck,
  skillTypesOf: skillTypesOf, costCurve: costCurve,
  exportDeckJSON: exportDeckJSON, importDeckJSON: importDeckJSON,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.FEC_Deck = api;
})(typeof window !== 'undefined' ? window : globalThis);
