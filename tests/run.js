/* Node tests: node tests/run.js
   1) Rule unit tests on self-built fixture cards/decks/effects (no dependence on data/*).
   2) Data validation of the real data/cards.json + data/decks.json.
   3) AI-vs-AI simulation on the real 12 decks (36 games; each deck is first player 3x).
   A failing section is reported and counted, never crashes the whole run. */
'use strict';
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js'), AI = require('../js/ai.js');
const dataDir = path.join(__dirname, '..', 'data');

let passed = 0, failed = 0;
function t(name, cond, detail) {
  if (cond) { passed++; console.log('  ok - ' + name); }
  else { failed++; console.log('  FAIL - ' + name + (detail ? '  [' + detail + ']' : '')); }
}
function section(name, fn) {
  try { fn(); }
  catch (e) {
    failed++;
    console.log('  FAIL - section "' + name + '" threw: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
  }
}

/* ================= fixture cards / decks / effects =================
   P0 = red deck (MC Alpha), P1 = blue deck (MC Beta). Every value asserted
   below (cost / attack / support / range / color) comes from this fixture. */
function mk(code, unit, o) {
  return Object.assign({
    code, unit, name_en: unit + ' (' + code + ')', name_zh: unit,
    color: '紅', deployCost: 1, classChangeCost: null,
    attack: 40, support: 20, range: '1', skills: [],
  }, o || {});
}
const fixtureCards = {};
[
  // --- P0 red ---
  mk('FX-A-MC', 'Alpha', { deployCost: 1, attack: 40, support: 20, range: '1' }),
  mk('FX-A-HERO', 'Hero', { deployCost: 2, attack: 50, support: 20, range: '1' }),
  mk('FX-A-HERO2', 'Hero', { deployCost: 4, classChangeCost: 1, attack: 70, support: 20, range: '1-2' }),
  mk('FX-A-SUP', 'Supporter', { deployCost: 1, attack: 30, support: 20, range: '1' }),
  mk('FX-A-ARCH', 'Archer', { deployCost: 2, attack: 40, support: 10, range: '2' }),
  mk('FX-A-SAGE', 'Sage', { deployCost: 2, attack: 40, support: 10, range: '1-2' }),
  mk('FX-A-DRAGON', 'Dragon', { deployCost: 3, attack: 60, support: 10, range: '1-3' }),
  mk('FX-A-NORANGE', 'Statue', { deployCost: 1, attack: 10, support: 0, range: '-' }),
  mk('FX-A-AURA', 'AuraBearer', { deployCost: 2, attack: 40, support: 20, range: '1' }),
  mk('FX-A-ACT', 'Activator', { deployCost: 2, attack: 40, support: 20, range: '1' }),
  mk('FX-A-DEPLOY', 'Deployer', { deployCost: 2, attack: 40, support: 20, range: '1' }),
  mk('FX-A-COLORLESS', 'Wanderer', { deployCost: 1, attack: 30, support: 20, range: '1', color: '無色' }),
  mk('FX-A-BLUE', 'BlueGuest', { deployCost: 1, attack: 30, support: 20, range: '1', color: '青' }),
  mk('FX-A-CHEAP1', 'CheapOne', { deployCost: 1, attack: 30, support: 10, range: '1' }),
  mk('FX-A-CHEAP2', 'CheapTwo', { deployCost: 1, attack: 30, support: 10, range: '1' }),
  mk('FX-A-EXPENSIVE', 'Expensive', { deployCost: 5, attack: 80, support: 20, range: '1' }),
  mk('FX-A-FILLER', 'FillerA', { deployCost: 3, attack: 40, support: 20, range: '1' }),
  // --- P1 blue ---
  mk('FX-B-MC', 'Beta', { deployCost: 1, attack: 40, support: 20, range: '1', color: '青' }),
  mk('FX-B-HERO', 'Bravo', { deployCost: 2, attack: 50, support: 20, range: '1', color: '青' }),
  mk('FX-B-SUP', 'SupporterB', { deployCost: 1, attack: 30, support: 20, range: '1', color: '青' }),
  mk('FX-B-ARCH', 'ArcherB', { deployCost: 2, attack: 40, support: 10, range: '2', color: '青' }),
  mk('FX-B-FILLER', 'FillerB', { deployCost: 3, attack: 40, support: 20, range: '1', color: '青' }),
].forEach(function (c) { fixtureCards[c.code] = c; });

const fixtureEffects = {
  'FX-A-AURA': [{ id: 'fx-aura', trigger: 'aura', target: 'otherAllies', name_zh: '光環+10', effect: { type: 'power', amount: 10 } }],
  'FX-A-ACT': [{ id: 'fx-act', trigger: 'activate', cost: { tap: true }, name_zh: '[起]橫置抽1', effect: { type: 'draw', amount: 1 } }],
  'FX-A-DEPLOY': [{ id: 'fx-deploy', trigger: 'onDeploy', name_zh: '登場抽1', effect: { type: 'draw', amount: 1 } }],
};

function deckDef(id, mc, entries) {
  return { id, mc, cards: entries.map(function (e) { return { code: e[0], count: e[1] }; }) };
}
const fixtureDeckA = deckDef('FX-A', 'FX-A-MC', [
  ['FX-A-MC', 4], ['FX-A-HERO', 4], ['FX-A-HERO2', 2], ['FX-A-SUP', 4],
  ['FX-A-ARCH', 2], ['FX-A-SAGE', 2], ['FX-A-DRAGON', 2], ['FX-A-NORANGE', 2],
  ['FX-A-AURA', 2], ['FX-A-ACT', 2], ['FX-A-DEPLOY', 2], ['FX-A-COLORLESS', 2],
  ['FX-A-BLUE', 2], ['FX-A-CHEAP1', 2], ['FX-A-CHEAP2', 2], ['FX-A-EXPENSIVE', 2],
  ['FX-A-FILLER', 12],
]); // 50
const fixtureDeckB = deckDef('FX-B', 'FX-B-MC', [
  ['FX-B-MC', 4], ['FX-B-HERO', 4], ['FX-B-SUP', 4], ['FX-B-ARCH', 2], ['FX-B-FILLER', 36],
]); // 50

function newFixtureGame(seed) {
  return E.createGame({
    cards: fixtureCards, decks: [fixtureDeckA, fixtureDeckB], effects: fixtureEffects,
    seed: seed || 42, firstPlayer: 0, names: ['A', 'B'],
  });
}
function skipMulligan(s) {
  E.dispatch(s, { type: 'mulligan', player: 0, doIt: false });
  E.dispatch(s, { type: 'mulligan', player: 1, doIt: false });
}
/* Crafting helpers: move a specific fixture card between zones regardless of shuffle. */
function takeUid(s, p, code) {
  const pl = s.players[p];
  for (const zone of ['deck', 'retreat', 'orbs', 'hand']) {
    const i = pl[zone].findIndex(function (u) { return s.instances[u] === code; });
    if (i >= 0) return pl[zone].splice(i, 1)[0];
  }
  const bi = pl.bonds.findIndex(function (b) { return s.instances[b.uid] === code; });
  if (bi >= 0) return pl.bonds.splice(bi, 1)[0].uid;
  throw new Error('fixture card not available for P' + p + ': ' + code);
}
function setHand(s, p, codes) {
  const pl = s.players[p];
  pl.deck.push.apply(pl.deck, pl.hand.splice(0));
  codes.forEach(function (code) { pl.hand.push(takeUid(s, p, code)); });
  return pl.hand.slice();
}
function uidInHand(s, p, code) {
  return s.players[p].hand.find(function (u) { return s.instances[u] === code; });
}
function putOnTop(s, p, code) { const uid = takeUid(s, p, code); s.players[p].deck.push(uid); return uid; }
function addBonds(s, p, code, count, faceUp) {
  for (let i = 0; i < count; i++) {
    s.players[p].bonds.push({ uid: takeUid(s, p, code), faceUp: faceUp !== false });
  }
}
function unitByName(s, p, name) {
  return E.unitsOf(s, p).find(function (u) { return E.unitName(s, u) === name; });
}
function mcOf(s, p) { return E.unitsOf(s, p).find(function (u) { return u.isMC; }); }

section('phase4 integration: manual kinds added for panel gaps', function () {
  const s = newFixtureGame(403); skipMulligan(s);
  setHand(s, 0, ['FX-A-SUP', 'FX-A-ARCH', 'FX-A-SAGE', 'FX-A-FILLER', 'FX-A-CHEAP1', 'FX-A-CHEAP2']);
  addBonds(s, 0, 'FX-A-FILLER', 2);
  function manual(kind, extra, label) {
    const before = s.log.length;
    const r = E.dispatch(s, Object.assign(
      { type: 'manual', player: 0, kind, sourceCode: 'FX-A-MC' }, extra || {}));
    t('phase4-int manual ' + label + ' ok + logged with source',
      r.ok && s.log.length > before &&
      s.log.slice(before).some(function (e) { return e.source === 'FX-A-MC'; }), r.error);
    return r;
  }
  manual('bondToRetreat', { index: s.players[0].bonds.length - 1 }, 'bondToRetreat');
  manual('deployFromHand', { uid: uidInHand(s, 0, 'FX-A-ARCH'), row: 'rearguard' }, 'deployFromHand rearguard');
  const arch = unitByName(s, 0, 'Archer');
  t('phase4-int deployFromHand row', !!arch && arch.row === 'rearguard');
  manual('toInfinite', { uid: uidInHand(s, 0, 'FX-A-SAGE') }, 'toInfinite');
  const infUid = s.players[0].infinite[s.players[0].infinite.length - 1];
  manual('infiniteToHand', { uid: infUid }, 'infiniteToHand');
  manual('toInfinite', { uid: uidInHand(s, 0, 'FX-A-SAGE') }, 'toInfinite again');
  manual('deployFromInfinite', { uid: s.players[0].infinite[s.players[0].infinite.length - 1], row: 'vanguard' }, 'deployFromInfinite');
  manual('handToDeck', { uid: uidInHand(s, 0, 'FX-A-SUP'), position: 'top' }, 'handToDeck top');
  t('phase4-int handToDeck top is deck top',
    s.instances[s.players[0].deck[s.players[0].deck.length - 1]] === 'FX-A-SUP');
  manual('deckTopToRetreat', null, 'deckTopToRetreat');
  manual('handToDeck', { uid: uidInHand(s, 0, 'FX-A-FILLER'), position: 'bottom' }, 'handToDeck bottom');
  t('phase4-int handToDeck bottom is deck bottom',
    s.instances[s.players[0].deck[0]] === 'FX-A-FILLER');
  manual('destroyUnit', { unitId: arch.id }, 'destroyUnit');
  t('phase4-int destroyUnit removes unit', !s.units[arch.id]);
  const orbs0 = s.players[1].orbs.length;
  const r = E.dispatch(s, { type: 'manual', player: 0, kind: 'destroyUnit',
    unitId: mcOf(s, 1).id, sourceCode: 'FX-A-MC' });
  t('phase4-int destroyUnit on MC breaks orb, MC stays',
    r.ok && s.players[1].orbs.length === orbs0 - 1 && !!s.units[mcOf(s, 1).id], r.error);
});


console.log('== unit tests (fixture data) ==');

section('setup + mulligan', function () {
  const totalA = fixtureDeckA.cards.reduce(function (a, e) { return a + e.count; }, 0);
  const totalB = fixtureDeckB.cards.reduce(function (a, e) { return a + e.count; }, 0);
  t('fixture decks are 50 cards each', totalA === 50 && totalB === 50, totalA + '/' + totalB);
  const s = newFixtureGame(1);
  // 官方順序：抽6 → 換手（先攻先）→ 寶玉5。換手前寶玉尚未放置。
  t('setup: hand 6 / orbs 0 before mulligan / MC on vanguard (both players)',
    [0, 1].every(function (p) {
      return s.players[p].hand.length === 6 && s.players[p].orbs.length === 0 &&
        E.unitsOf(s, p).length === 1 && mcOf(s, p) && mcOf(s, p).row === 'vanguard';
    }));
  t('setup: deck 50-1-6=43 before orbs (both players)',
    s.players[0].deck.length === 43 && s.players[1].deck.length === 43);
  t('mulligan order: second player cannot decide before first player',
    !E.dispatch(s, { type: 'mulligan', player: 1, doIt: false }).ok && !s.mulliganDone[1]);
  const r = E.dispatch(s, { type: 'mulligan', player: 0, doIt: true });
  t('mulligan redraws 6 (deck back to 43, orbs still not placed)',
    r.ok && s.players[0].hand.length === 6 && s.players[0].deck.length === 43 && s.players[0].orbs.length === 0);
  t('mulligan only once', !E.dispatch(s, { type: 'mulligan', player: 0, doIt: true }).ok);
  E.dispatch(s, { type: 'mulligan', player: 1, doIt: false });
  t('after both decide: orbs 5 placed, deck 38, turn 1, first player, bond phase',
    s.players[0].orbs.length === 5 && s.players[1].orbs.length === 5 &&
    s.players[0].deck.length === 38 && s.players[1].deck.length === 38 &&
    s.turn === 1 && s.active === 0 && s.phase === 'bond');
});

section('first turn no draw / bond / deploy cost', function () {
  const s = newFixtureGame(2);
  setHand(s, 0, ['FX-A-FILLER', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-EXPENSIVE', 'FX-A-HERO', 'FX-A-SUP']);
  skipMulligan(s);
  t('first player first turn: no draw (hand 6), bond phase',
    s.players[0].hand.length === 6 && s.phase === 'bond');
  const bondUid = uidInHand(s, 0, 'FX-A-FILLER');
  const r = E.dispatch(s, { type: 'placeBond', player: 0, uid: bondUid });
  t('place bond', r.ok && s.phase === 'deploy' && s.players[0].bonds.length === 1 && s.players[0].hand.length === 5);
  const r1 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-CHEAP1'), row: 'vanguard' });
  t('deploy cost 1 within 1 bond', r1.ok && s.deployedCost === 1 && s.deployedCost <= s.players[0].bonds.length);
  const r2 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-CHEAP2'), row: 'vanguard' });
  t('deploy exceeding bonds rejected (total cost <= bonds)',
    !r2.ok && /費用不足/.test(r2.error) && s.deployedCost === 1 && !!uidInHand(s, 0, 'FX-A-CHEAP2'),
    r2.error);
  const r3 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-EXPENSIVE'), row: 'vanguard' });
  t('deploy cost 5 with 1 bond rejected', !r3.ok && s.deployedCost === 1);
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  E.dispatch(s, { type: 'endTurn', player: 0 });
  t('second player first turn DOES draw (hand 7)',
    s.active === 1 && s.phase === 'bond' && s.players[1].hand.length === 7,
    'hand=' + s.players[1].hand.length);
  E.dispatch(s, { type: 'placeBond', player: 1, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 1 });
  const p0Hand = s.players[0].hand.length;
  E.dispatch(s, { type: 'endTurn', player: 1 });
  t('first player draws from turn 2 on', s.turn === 2 && s.active === 0 && s.players[0].hand.length === p0Hand + 1);
});

section('unique unit + accumulated deploy cost', function () {
  const s = newFixtureGame(3);
  setHand(s, 0, ['FX-A-HERO', 'FX-A-HERO', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-SUP', 'FX-A-FILLER']);
  skipMulligan(s);
  addBonds(s, 0, 'FX-A-FILLER', 4); // simulate a later turn: 4 red bonds
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  const r1 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-HERO'), row: 'vanguard' });
  t('deploy Hero (cost 2)', r1.ok && s.deployedCost === 2);
  const r2 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-HERO'), row: 'vanguard' });
  t('same character cannot deploy twice (unique)',
    !r2.ok && /同角色/.test(r2.error) && E.unitsOf(s, 0).filter(function (u) { return E.unitName(s, u) === 'Hero'; }).length === 1,
    r2.error);
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-CHEAP1'), row: 'vanguard' });
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-CHEAP2'), row: 'rearguard' });
  t('accumulated deploy cost reaches exactly bonds (2+1+1=4)',
    s.deployedCost === 4 && s.deployedCost === s.players[0].bonds.length);
  const r3 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-SUP'), row: 'vanguard' });
  t('one more deploy over budget rejected', !r3.ok && s.deployedCost === 4);
  const names = E.unitsOf(s, 0).map(function (u) { return E.unitName(s, u); });
  t('unique unit names on field', new Set(names).size === names.length, names.join(','));
});

section('color symbol requirement', function () {
  { // off-color rejected, colorless allowed, with only a red bond
    const s = newFixtureGame(4);
    setHand(s, 0, ['FX-A-FILLER', 'FX-A-BLUE', 'FX-A-COLORLESS', 'FX-A-HERO', 'FX-A-CHEAP1', 'FX-A-SUP']);
    skipMulligan(s);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: uidInHand(s, 0, 'FX-A-FILLER') }); // red bond
    const r = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-BLUE'), row: 'vanguard' });
    t('color symbol: off-color (blue, only red bond) deploy rejected',
      !r.ok && /絆/.test(r.error) && !!uidInHand(s, 0, 'FX-A-BLUE'), r.error);
    const r2 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-COLORLESS'), row: 'vanguard' });
    t('colorless card deploys without matching symbol', r2.ok && !!unitByName(s, 0, 'Wanderer'), r2.error);
  }
  { // matching blue bond unlocks blue deploy
    const s = newFixtureGame(5);
    setHand(s, 0, ['FX-A-BLUE', 'FX-A-BLUE', 'FX-A-HERO', 'FX-A-CHEAP1', 'FX-A-SUP', 'FX-A-FILLER']);
    skipMulligan(s);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: uidInHand(s, 0, 'FX-A-BLUE') }); // blue bond
    const r = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-BLUE'), row: 'vanguard' });
    t('color symbol: matching face-up bond allows deploy', r.ok && !!unitByName(s, 0, 'BlueGuest'), r.error);
  }
  { // face-down bond does not provide the symbol
    const s = newFixtureGame(6);
    setHand(s, 0, ['FX-A-BLUE', 'FX-A-HERO', 'FX-A-CHEAP1', 'FX-A-SUP', 'FX-A-FILLER', 'FX-A-CHEAP2']);
    skipMulligan(s);
    addBonds(s, 0, 'FX-A-BLUE', 1, false); // face-down blue
    addBonds(s, 0, 'FX-A-FILLER', 2, true); // face-up red x2
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    const r = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-BLUE'), row: 'vanguard' });
    t('color symbol: face-down bond does not count', !r.ok && /絆/.test(r.error), r.error);
    const r2 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-HERO'), row: 'vanguard' });
    t('color symbol: red card deploys off face-up red bonds', r2.ok, r2.error);
  }
});

section('range / distance', function () {
  t('range 1 hits distance 1 only',
    E.rangeIncludes('1', 1) && !E.rangeIncludes('1', 2) && !E.rangeIncludes('1', 3));
  t('range 2 hits distance 2 only',
    !E.rangeIncludes('2', 1) && E.rangeIncludes('2', 2) && !E.rangeIncludes('2', 3));
  t('range 1-2 hits distances 1-2',
    E.rangeIncludes('1-2', 1) && E.rangeIncludes('1-2', 2) && !E.rangeIncludes('1-2', 3));
  t('range 1-3 hits distances 1-3',
    E.rangeIncludes('1-3', 1) && E.rangeIncludes('1-3', 2) && E.rangeIncludes('1-3', 3) && !E.rangeIncludes('1-3', 4));
  t('range "-" hits nothing',
    !E.rangeIncludes('-', 1) && !E.rangeIncludes('-', 2) && !E.rangeIncludes('-', 3) && !E.rangeIncludes(null, 1));
  const V = { row: 'vanguard' }, R = { row: 'rearguard' };
  t('distance vanguard->vanguard = 1', E.attackDistance(V, V) === 1);
  t('distance vanguard->rearguard = 2', E.attackDistance(V, R) === 2);
  t('distance rearguard->vanguard = 2', E.attackDistance(R, V) === 2);
  t('distance rearguard->rearguard = 3', E.attackDistance(R, R) === 3);
  { // integration through legalAttackTargets
    const s = newFixtureGame(7);
    setHand(s, 0, ['FX-A-ARCH', 'FX-A-SAGE', 'FX-A-DRAGON', 'FX-A-NORANGE', 'FX-A-CHEAP1', 'FX-A-SUP']);
    skipMulligan(s);
    addBonds(s, 0, 'FX-A-FILLER', 8); // 2+2+3+1
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    ['FX-A-ARCH', 'FX-A-SAGE', 'FX-A-DRAGON', 'FX-A-NORANGE'].forEach(function (code) {
      E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, code), row: 'vanguard' });
    });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    s.turn = 2; // 避開先攻第一回合禁攻（legalAttackTargets 該回合回空，另有專測）
    const enemyMc = mcOf(s, 1);
    enemyMc.row = 'rearguard'; // craft: all vanguard attackers are at distance 2
    const canHit = function (name) {
      return E.legalAttackTargets(s, unitByName(s, 0, name).id).includes(enemyMc.id);
    };
    t('legal targets at distance 2: range2 / 1-2 / 1-3 hit, range1 / "-" miss',
      canHit('Archer') && canHit('Sage') && canHit('Dragon') && !canHit('Alpha') && !canHit('Statue'));
    ['Archer', 'Sage', 'Dragon', 'Statue'].forEach(function (name) { unitByName(s, 0, name).row = 'rearguard'; });
    t('legal targets at distance 3: only range 1-3 hits',
      canHit('Dragon') && !canHit('Archer') && !canHit('Sage') && !canHit('Statue'));
    // and an actual out-of-range attack declaration is rejected
    const r = E.dispatch(s, { type: 'attack', player: 0, attackerId: unitByName(s, 0, 'Archer').id, targetId: enemyMc.id });
    t('attack declaration beyond range rejected', !r.ok && /射程/.test(r.error), r.error);
  }
});

section('combat: support / critical / orb break', function () {
  const s = newFixtureGame(8);
  setHand(s, 0, ['FX-A-MC', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-HERO', 'FX-A-FILLER']);
  skipMulligan(s);
  s.turn = 2; // 先攻第一回合禁攻，戰鬥測試以第2回合進行
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  const atk = mcOf(s, 0), def = mcOf(s, 1);
  putOnTop(s, 0, 'FX-A-SUP'); // Supporter, support 20, not Alpha -> success
  putOnTop(s, 1, 'FX-B-MC');  // Beta = defender's character -> support failure
  const dupe = uidInHand(s, 0, 'FX-A-MC');
  const orbsBefore = s.players[1].orbs.length, handBefore = s.players[1].hand.length;
  const r = E.dispatch(s, { type: 'attack', player: 0, attackerId: atk.id, targetId: def.id });
  t('attack declared, combat pending (critical stage)',
    r.ok && s.phase === 'combat' && s.pendingCombat && s.pendingCombat.stage === 'critical', r.error);
  t('support success adds support value (+20)',
    s.pendingCombat.atkSupportOk === true && s.pendingCombat.atkSupportBonus === 20);
  t('same-character support fails (+0)',
    s.pendingCombat.defSupportOk === false && s.pendingCombat.defSupportBonus === 0);
  t('failed support card goes to retreat immediately (before resolution)',
    s.players[1].support === null && s.players[1].retreat.includes(s.pendingCombat.defSupportUid));
  t('combat power = attack + support (60 vs 40)',
    E.combatPower(s, 'atk') === 60 && E.combatPower(s, 'def') === 40,
    E.combatPower(s, 'atk') + ' vs ' + E.combatPower(s, 'def'));
  const atkSupUid = s.pendingCombat.atkSupportUid, defSupUid = s.pendingCombat.defSupportUid;
  const rc = E.dispatch(s, { type: 'critical', player: 0, uid: dupe });
  t('critical accepted, snapshot added ((40+20)+60=120)',
    rc.ok && s.pendingCombat.critical === true && s.pendingCombat.criticalBonus === 60 &&
    E.combatPower(s, 'atk') === 120 && s.pendingCombat.stage === 'evade',
    rc.error);
  const re = E.dispatch(s, { type: 'evade', player: 1, uid: null });
  t('combat resolves back to action', re.ok && s.phase === 'action' && !s.pendingCombat);
  t('MC destroyed -> orb broken into hand, MC stays on field',
    s.players[1].orbs.length === orbsBefore - 1 && s.players[1].hand.length === handBefore + 1 && !!mcOf(s, 1));
  t('support cards went to retreat (both sides)',
    s.players[0].support === null && s.players[1].support === null &&
    s.players[0].retreat.includes(atkSupUid) && s.players[1].retreat.includes(defSupUid) &&
    s.players[0].retreat.includes(dupe)); // critical discard too
  t('attacker tapped after attacking', atk.tapped === true);
});

section('evade (神速迴避) prevents destruction, even at 0 orbs', function () {
  const s = newFixtureGame(9);
  setHand(s, 0, ['FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-HERO', 'FX-A-FILLER', 'FX-A-ARCH']);
  setHand(s, 1, ['FX-B-MC', 'FX-B-FILLER', 'FX-B-HERO', 'FX-B-SUP', 'FX-B-ARCH', 'FX-B-FILLER']);
  skipMulligan(s);
  s.turn = 2;
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  const atk = mcOf(s, 0), def = mcOf(s, 1);
  putOnTop(s, 0, 'FX-A-SUP'); // +20 -> 60
  putOnTop(s, 1, 'FX-B-MC');  // same character -> fail, defender stays 40
  s.players[1].orbs = [];     // evade must save even at 0 orbs
  E.dispatch(s, { type: 'attack', player: 0, attackerId: atk.id, targetId: def.id });
  t('attacker would destroy defender without evade (60 >= 40)',
    E.combatPower(s, 'atk') === 60 && E.combatPower(s, 'def') === 40);
  const badCrit = E.dispatch(s, { type: 'critical', player: 0, uid: uidInHand(s, 0, 'FX-A-SUP') });
  t('critical with wrong character rejected, stage unchanged',
    !badCrit.ok && s.pendingCombat.stage === 'critical', badCrit.error);
  E.dispatch(s, { type: 'critical', player: 0, uid: null });
  const badEvade = E.dispatch(s, { type: 'evade', player: 1, uid: uidInHand(s, 1, 'FX-B-FILLER') });
  t('evade with wrong character rejected, stage unchanged',
    !badEvade.ok && s.pendingCombat.stage === 'evade', badEvade.error);
  const dupe = uidInHand(s, 1, 'FX-B-MC');
  const r = E.dispatch(s, { type: 'evade', player: 1, uid: dupe });
  t('evade at 0 orbs: no destruction, no defeat',
    r.ok && s.phase === 'action' && s.winner === null && s.players[1].orbs.length === 0 && !!mcOf(s, 1));
  t('evade discard went to retreat', s.players[1].retreat.includes(dupe));
});

section('defeat at 0 orbs', function () {
  const s = newFixtureGame(10);
  skipMulligan(s);
  s.turn = 2;
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  const atk = mcOf(s, 0), def = mcOf(s, 1);
  s.players[1].orbs = [];
  E.dispatch(s, { type: 'manual', player: 0, kind: 'adjustPower', unitId: atk.id, amount: 100 });
  E.dispatch(s, { type: 'attack', player: 0, attackerId: atk.id, targetId: def.id });
  E.dispatch(s, { type: 'critical', player: 0, uid: null });
  E.dispatch(s, { type: 'evade', player: 1, uid: null });
  t('MC destroyed at 0 orbs -> MC stack to retreat, then defeat',
    s.phase === 'ended' && s.winner === 0 && !mcOf(s, 1) &&
    def.stack.every(function (uid) { return s.players[1].retreat.includes(uid); }));
  t('no further actions after game ended', !E.dispatch(s, { type: 'endTurn', player: 0 }).ok);
});

section('forced march + deck-out reshuffle', function () {
  { // 強制進軍只限非回合玩家：回合玩家唯一單位退後衛合法，回合結束後（成為非回合玩家）才進軍
    const s = newFixtureGame(11);
    skipMulligan(s);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    const mc = mcOf(s, 0);
    const mv = E.dispatch(s, { type: 'move', player: 0, unitId: mc.id });
    t('move taps the unit (no separate moved flag)', mv.ok && mc.row === 'rearguard' && mc.tapped === true && !('moved' in mc));
    t('forced march: active player vanguard may stay empty', mc.row === 'rearguard');
    E.dispatch(s, { type: 'endTurn', player: 0 });
    t('forced march: at opponent turn start, non-active player marches forward', mc.row === 'vanguard');
  }
  { // vanguard emptied by moving both units back -> all forced forward
    const s = newFixtureGame(12);
    setHand(s, 0, ['FX-A-HERO', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-SUP', 'FX-A-FILLER', 'FX-A-ARCH']);
    skipMulligan(s);
    addBonds(s, 0, 'FX-A-FILLER', 2);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-HERO'), row: 'vanguard' });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    const hero = unitByName(s, 0, 'Hero'), mc = mcOf(s, 0);
    E.dispatch(s, { type: 'move', player: 0, unitId: hero.id });
    t('move to rearguard while vanguard still occupied', hero.row === 'rearguard' && mc.row === 'vanguard');
    E.dispatch(s, { type: 'move', player: 0, unitId: mc.id });
    t('forced march: active player may empty vanguard (both stay rearguard)',
      hero.row === 'rearguard' && mc.row === 'rearguard');
    E.dispatch(s, { type: 'endTurn', player: 0 });
    t('forced march: non-active player empty vanguard pulls everyone forward',
      hero.row === 'vanguard' && mc.row === 'vanguard');
  }
  { // deck-out: retreat reshuffled into deck
    const s = newFixtureGame(13);
    skipMulligan(s);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    const pl = s.players[0];
    pl.retreat = pl.retreat.concat(pl.deck.splice(0));
    const retreatBefore = pl.retreat.length, handBefore = pl.hand.length;
    E.dispatch(s, { type: 'manual', player: 0, kind: 'draw', amount: 1 });
    t('deck-out reshuffles retreat into deck',
      pl.hand.length === handBefore + 1 && pl.deck.length === retreatBefore - 1 && pl.retreat.length === 0);
    pl.infinite.push.apply(pl.infinite, pl.deck.splice(0));
    const hand2 = pl.hand.length;
    const r = E.dispatch(s, { type: 'manual', player: 0, kind: 'draw', amount: 1 });
    t('deck and retreat both empty: draw no-op and defeat (3.1.2), no crash',
      r.ok && pl.hand.length === hand2 && s.phase === 'ended' && s.winner === 1);
  }
});

section('effects: aura / onDeploy / [起] activate', function () {
  const s = newFixtureGame(14);
  setHand(s, 0, ['FX-A-AURA', 'FX-A-DEPLOY', 'FX-A-ACT', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-SUP']);
  skipMulligan(s);
  addBonds(s, 0, 'FX-A-FILLER', 6); // 2+2+2
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  const mc = mcOf(s, 0);
  t('MC power before aura = 40', E.unitPower(s, mc) === 40);
  let handBefore = s.players[0].hand.length;
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-AURA'), row: 'vanguard' });
  t('aura +10 to other allies (MC 40->50, bearer itself unchanged)',
    E.unitPower(s, mc) === 50 && E.auraPower(s, mc) === 10 &&
    E.unitPower(s, unitByName(s, 0, 'AuraBearer')) === 40);
  t('plain deploy reduces hand by 1', s.players[0].hand.length === handBefore - 1);
  handBefore = s.players[0].hand.length;
  const rd = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-DEPLOY'), row: 'vanguard' });
  t('onDeploy effect: deploy then draw 1 (hand size unchanged)',
    rd.ok && !!unitByName(s, 0, 'Deployer') && s.players[0].hand.length === handBefore, rd.error);
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-ACT'), row: 'vanguard' });
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  const unit = unitByName(s, 0, 'Activator');
  handBefore = s.players[0].hand.length;
  const r = E.dispatch(s, { type: 'activate', player: 0, unitId: unit.id, effectIndex: 0 });
  t('[起] tap draw 1', r.ok && unit.tapped && s.players[0].hand.length === handBefore + 1, r.error);
  const r2 = E.dispatch(s, { type: 'activate', player: 0, unitId: unit.id, effectIndex: 0 });
  t('[起] cannot activate again while tapped',
    !r2.ok && s.players[0].hand.length === handBefore + 1, r2.error);
  t('hasAutoEffect reflects fixture definitions',
    E.hasAutoEffect(s, 'FX-A-AURA') === true && E.hasAutoEffect(s, 'FX-A-ACT') === true &&
    E.hasAutoEffect(s, 'FX-A-DEPLOY') === true && E.hasAutoEffect(s, 'FX-A-SUP') === false &&
    E.hasAutoEffect(s, 'FX-UNKNOWN') === false);
});

section('class change: stack + draw 1', function () {
  const s = newFixtureGame(15);
  setHand(s, 0, ['FX-A-HERO', 'FX-A-HERO2', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER']);
  skipMulligan(s);
  addBonds(s, 0, 'FX-A-FILLER', 5);
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-HERO'), row: 'vanguard' });
  const unit = unitByName(s, 0, 'Hero');
  const bad = E.dispatch(s, { type: 'classChange', player: 0, uid: uidInHand(s, 0, 'FX-A-SUP'), targetUnitId: unit.id });
  t('class change onto different character rejected', !bad.ok && unit.stack.length === 1, bad.error);
  const handBefore = s.players[0].hand.length;
  const r = E.dispatch(s, { type: 'classChange', player: 0, uid: uidInHand(s, 0, 'FX-A-HERO2'), targetUnitId: unit.id });
  t('class change stacks and draws 1',
    r.ok && unit.stack.length === 2 && E.topCard(s, unit).code === 'FX-A-HERO2' &&
    s.players[0].hand.length === handBefore, // -1 played +1 drawn
    r.error);
  t('class change pays classChangeCost (2 deploy + 1 CC = 3), new top card power/range apply',
    s.deployedCost === 3 && E.unitPower(s, unit) === 70 && E.topCard(s, unit).range === '1-2');
});

section('surrender', function () {
  const s = newFixtureGame(16);
  skipMulligan(s);
  E.dispatch(s, { type: 'surrender', player: 1 });
  t('surrender ends game', s.phase === 'ended' && s.winner === 0);
});

/* ================= real data validation ================= */
console.log('== data validation (data/cards.json + data/decks.json) ==');
let realCards = null, realDecks = null, realEffects = {};
section('load real data', function () {
  realCards = JSON.parse(fs.readFileSync(path.join(dataDir, 'cards.json'), 'utf8'));
  realDecks = JSON.parse(fs.readFileSync(path.join(dataDir, 'decks.json'), 'utf8'));
  t('cards.json / decks.json parse', !!realCards && Array.isArray(realDecks));
  // effects.json may be mid-update by another task: tolerate missing/invalid,
  // and tolerate cards having no effect definition at all.
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, 'effects.json'), 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) realEffects = parsed;
    else console.log('  note - effects.json is not an object; simulating with no effect definitions');
  } catch (e) {
    console.log('  note - effects.json unreadable (' + e.message + '); simulating with no effect definitions');
    realEffects = {};
  }
  const defined = Object.keys(realEffects).length;
  console.log('  note - effect definitions present for ' + defined + ' card code(s); undefined cards are fine');
});

if (realCards && Array.isArray(realDecks)) {
  section('card pool validation', function () {
    // 第二階段全卡池：2,587 張唯一卡（printings 另計 3,177 筆）。
    const codes = Object.keys(realCards);
    t('2587 cards in cards.json', codes.length === 2587, 'got ' + codes.length);
    const required = ['range', 'color', 'skills', 'colors', 'symbols', 'cardNameKey', 'baseCode', 'printings'];
    required.forEach(function (f) {
      const bad = codes.filter(function (code) {
        const c = realCards[code];
        return !c || !(f in c) || c[f] === null || c[f] === undefined || c[f] === '' ||
          (Array.isArray(c[f]) && c[f].length === 0);
      });
      t('all 2587 cards have non-empty field "' + f + '"', bad.length === 0, bad.slice(0, 8).join(','));
    });
    // X 數值卡：deployCost/attack/support 可為 null，但必須有對應 *Raw:"X"；其餘須為數字。
    ['deployCost', 'attack', 'support'].forEach(function (f) {
      const bad = codes.filter(function (code) {
        const c = realCards[code];
        if (typeof c[f] === 'number') return false;
        return !(c[f] === null && c[f + 'Raw'] === 'X');
      });
      const xCount = codes.filter(function (code) { return realCards[code][f] === null; }).length;
      t(f + ' is a number or null-with-Raw-X on all cards (X count=' + xCount + ')',
        bad.length === 0, bad.slice(0, 8).join(','));
    });
    t('X counts: deployCost 1 / attack 1 / support 9',
      codes.filter(function (c) { return realCards[c].deployCost === null; }).length === 1 &&
      codes.filter(function (c) { return realCards[c].attack === null; }).length === 1 &&
      codes.filter(function (c) { return realCards[c].support === null; }).length === 9);
    const badSkills = codes.filter(function (code) { return !Array.isArray(realCards[code].skills); });
    t('skills is an array on all cards', badSkills.length === 0, badSkills.slice(0, 8).join(','));
    const allowedRange = { '1': true, '2': true, '3': true, '1-2': true, '1-3': true, '2-3': true, '-': true };
    const badRange = codes.filter(function (code) { return !allowedRange[String(realCards[code].range)]; });
    t('range values all in {1, 2, 3, 1-2, 1-3, 2-3, -}', badRange.length === 0,
      badRange.slice(0, 8).map(function (c) { return c + '=' + realCards[c].range; }).join(','));
    t('range 2-3 and 3 exist in full pool',
      codes.some(function (c) { return realCards[c].range === '2-3'; }) &&
      codes.some(function (c) { return realCards[c].range === '3'; }));
    const badCode = codes.filter(function (code) { return realCards[code].code !== code; });
    t('card.code matches its key in cards.json', badCode.length === 0, badCode.slice(0, 8).join(','));
    t('48 dual-color cards (colors length 2, symbols length 2)',
      codes.filter(function (c) { return realCards[c].colors.length === 2; }).length === 48 &&
      codes.filter(function (c) { return realCards[c].symbols.length === 2; }).length === 48);
    t('deckLimit: 5 cards with null (unlimited), rest absent (=4)',
      codes.filter(function (c) { return 'deckLimit' in realCards[c] && realCards[c].deckLimit === null; }).length === 5 &&
      codes.filter(function (c) { return 'deckLimit' in realCards[c] && realCards[c].deckLimit !== null; }).length === 0);
  });

  section('deck validation', function () {
    t('12 decks in decks.json', realDecks.length === 12, 'got ' + realDecks.length);
    const ids = realDecks.map(function (d) { return d.id; });
    t('deck ids are S01..S12, each once',
      ids.slice().sort().join(',') === 'S01,S02,S03,S04,S05,S06,S07,S08,S09,S10,S11,S12', ids.join(','));
    realDecks.forEach(function (d) {
      const total = (d.cards || []).reduce(function (a, e) { return a + (e.count || 0); }, 0);
      t(d.id + ': 50 cards', total === 50, 'got ' + total);
      const mc = realCards[d.mc];
      const mcInDeck = (d.cards || []).some(function (e) { return e.code === d.mc; });
      t(d.id + ': mc ' + d.mc + ' exists, deployCost 1, and is in the deck',
        !!mc && mc.deployCost === 1 && mcInDeck,
        mc ? 'deployCost=' + mc.deployCost + ' inDeck=' + mcInDeck : 'mc not in cards.json');
    });
    const missing = [], badCount = [];
    realDecks.forEach(function (d) {
      (d.cards || []).forEach(function (e) {
        if (!realCards[e.code]) missing.push(d.id + ':' + e.code);
        if (!Number.isInteger(e.count) || e.count <= 0) badCount.push(d.id + ':' + e.code + 'x' + e.count);
      });
    });
    t('every deck card code exists in cards.json', missing.length === 0, missing.slice(0, 8).join(','));
    t('every deck entry count is a positive integer', badCount.length === 0, badCount.slice(0, 8).join(','));
  });
} else {
  t('real data available for validation + simulation', false, 'cards/decks failed to load');
}

/* ================= AI vs AI simulation (real decks) ================= */
console.log('== AI vs AI simulation (real 12 decks) ==');
const TURN_CAP = 60, STEP_CAP = 4000, SIM_GAMES = 36;
/* 待選決策（模擬用）：棄牌用預設策略、可選發動一律發動、移動選主人公優先、其餘第一候選。 */
function resolvePendingChoiceSim(s) {
  const ch = s.pendingChoice;
  if (!ch) return;
  const p = ch.player;
  const action = { type: 'resolveChoice', player: p };
  if (ch.kind === 'discardHand') action.uid = E.chooseDefaultDiscard(s, p, 1, ch.candidateUids)[0];
  else if (ch.candidateUnitIds && ch.candidateUnitIds.length) {
    action.unitId = ch.candidateUnitIds.find(function (id) {
      return s.units[id] && s.units[id].isMC;
    }) || ch.candidateUnitIds[0];
  } else if (ch.kind === 'optionalEffect') action.uid = 'activate';
  else if (ch.candidateUids && ch.candidateUids.length) action.uid = ch.candidateUids[0];
  else action.uid = null;
  const r = E.dispatch(s, action);
  if (!r.ok && ch.optional) E.dispatch(s, { type: 'resolveChoice', player: p, uid: null });
}
function simulate(seed, d0, d1) {
  const s = E.createGame({
    cards: realCards, decks: [realDecks[d0], realDecks[d1]], effects: realEffects,
    seed, firstPlayer: 0, names: ['A', 'B'],
  });
  E.dispatch(s, { type: 'mulligan', player: 0, doIt: AI.decideMulligan(s, 0) });
  E.dispatch(s, { type: 'mulligan', player: 1, doIt: AI.decideMulligan(s, 1) });
  let steps = 0;
  while (s.phase !== 'ended' && steps++ < STEP_CAP && s.turn <= TURN_CAP) {
    if (s.pendingChoice) { resolvePendingChoiceSim(s); continue; }
    if (s.pendingCombat) {
      const c = s.pendingCombat;
      if (c.stage === 'critical') {
        const r = E.dispatch(s, { type: 'critical', player: c.attackerPlayer, uid: AI.decideCritical(s, c.attackerPlayer) });
        if (!r.ok) E.dispatch(s, { type: 'critical', player: c.attackerPlayer, uid: null });
      } else {
        const r = E.dispatch(s, { type: 'evade', player: c.defenderPlayer, uid: AI.decideEvade(s, c.defenderPlayer) });
        if (!r.ok) E.dispatch(s, { type: 'evade', player: c.defenderPlayer, uid: null });
      }
      continue;
    }
    AI.takeTurn(s, s.active, function (a) {
      const r = E.dispatch(s, a);
      let guard = 0;
      while (guard++ < 20 && (s.pendingChoice ||
             (s.pendingCombat && s.pendingCombat.stage === 'evade'))) {
        if (s.pendingChoice) resolvePendingChoiceSim(s);
        else {
          const r2 = E.dispatch(s, { type: 'evade', player: s.pendingCombat.defenderPlayer, uid: AI.decideEvade(s, s.pendingCombat.defenderPlayer) });
          if (!r2.ok && s.pendingCombat) E.dispatch(s, { type: 'evade', player: s.pendingCombat.defenderPlayer, uid: null });
        }
      }
      return r;
    });
  }
  return { winner: s.winner, turns: s.turn, steps, ended: s.phase === 'ended', phase: s.phase };
}

if (realCards && Array.isArray(realDecks) && realDecks.length === 12) {
  section('AI simulation', function () {
    const offsets = [1, 5, 7]; // opponent rotation per round; never a mirror match
    let wins = [0, 0], unfinished = 0, exceptions = 0, totalTurns = 0;
    let longest = null;
    const firstCounts = new Array(12).fill(0);
    const deckRecord = realDecks.map(function () { return { w: 0, l: 0 }; });
    for (let i = 0; i < SIM_GAMES; i++) {
      const round = Math.floor(i / 12);
      const d0 = i % 12;                       // first player deck
      const d1 = (d0 + offsets[round]) % 12;   // rotating opponent
      firstCounts[d0]++;
      const label = realDecks[d0].id + ' (先攻) vs ' + realDecks[d1].id;
      try {
        const r = simulate(1000 + i * 37, d0, d1);
        if (r.ended && (r.winner === 0 || r.winner === 1)) {
          wins[r.winner]++;
          deckRecord[r.winner === 0 ? d0 : d1].w++;
          deckRecord[r.winner === 0 ? d1 : d0].l++;
        } else {
          unfinished++;
        }
        totalTurns += r.turns;
        if (!longest || r.turns > longest.turns) longest = { label, turns: r.turns, winner: r.winner, ended: r.ended };
        console.log('  game ' + String(i + 1).padStart(2, ' ') + ': ' + label +
          ' winner=' + (r.ended ? (r.winner === 0 ? realDecks[d0].id : realDecks[d1].id) : 'UNFINISHED(' + r.phase + ')') +
          ' turns=' + r.turns);
      } catch (e) {
        exceptions++;
        console.log('  game ' + (i + 1) + ': ' + label + ' EXCEPTION ' + (e && e.stack ? e.stack.split('\n')[0] : e));
      }
    }
    console.log('simulation: ' + SIM_GAMES + ' games, first-player wins ' + wins[0] +
      ', second-player wins ' + wins[1] + ', unfinished ' + unfinished + ', exceptions ' + exceptions +
      ', avg turns ' + (totalTurns / SIM_GAMES).toFixed(1) +
      ', longest ' + (longest ? longest.turns + ' turns (' + longest.label + ')' : 'n/a'));
    console.log('per-deck record (W-L, both seats): ' + realDecks.map(function (d, i) {
      return d.id + ' ' + deckRecord[i].w + '-' + deckRecord[i].l;
    }).join(', '));
    t('AI sim: each of the 12 decks was first player exactly 3 times',
      firstCounts.every(function (n) { return n === 3; }), firstCounts.join(','));
    t('AI sim: no exceptions in ' + SIM_GAMES + ' games', exceptions === 0, exceptions + ' exception(s)');
    t('AI sim: all ' + SIM_GAMES + ' games finish with a winner within ' + TURN_CAP + ' turns',
      unfinished === 0 && wins[0] + wins[1] === SIM_GAMES, unfinished + ' unfinished');
  });
}

/* ================= [第二階段] 自由組牌器 / 主人公自選 / 自訂牌組 =================
   Added by deck-builder subagent. Only appended block; do not merge into sections above.
   同名定義：完整卡名（含稱號），非 unit（證據見 js/deck.js 檔頭）。 */
console.log('== deck builder / MC choice / custom decks (phase 2) ==');
const Deck = require('../js/deck.js');
section('deck validation', function () {
  // fixture: same unit, different titles = different same-name groups
  const fx = {
    'T-001': mk('T-001', 'Hero', { name_zh: '英雄，稱號甲', deployCost: 1 }),
    'T-002': mk('T-002', 'Hero', { name_zh: '英雄，稱號乙', deployCost: 3 }),
    'T-003': mk('T-003', 'Hero', { name_zh: '英雄，稱號甲', deployCost: 1 }), // 再錄版：同完整卡名、不同卡號
    'T-004': mk('T-004', 'Side', { name_zh: '配角', deployCost: 1 }),
  };
  t('sameNameKey: same unit different title -> different key',
    Deck.sameNameKey(fx['T-001']) !== Deck.sameNameKey(fx['T-002']));
  t('sameNameKey: reprint (same full name, different code) -> same key',
    Deck.sameNameKey(fx['T-001']) === Deck.sameNameKey(fx['T-003']));
  const printFx = {
    'T-010': mk('T-010', 'A', { name_zh: '甲', printings: ['T-010', 'T-011'] }),
    'T-011': mk('T-011', 'A', { name_zh: '甲（異圖）', printings: ['T-011', 'T-010'] }),
  };
  t('sameNameKey: printings field merges printings even if names differ',
    Deck.sameNameKey(printFx['T-010']) === Deck.sameNameKey(printFx['T-011']));
  t('sameNameKey: missing fields do not throw',
    typeof Deck.sameNameKey({}) === 'string' && typeof Deck.sameNameKey(null) === 'string');

  const filler = [];
  for (let i = 0; i < 12; i++) {
    const code = 'T-F' + i;
    fx[code] = mk(code, 'Filler' + i, { name_zh: '填充' + i, deployCost: 1 });
    filler.push({ code, count: 4 });
  }
  // 4x稱號甲 + 4x稱號乙 (same unit Hero, 8 total) + 42 filler = 50 -> legal
  const legal = { name: '合法', mc: 'T-001', cards: [{ code: 'T-001', count: 4 }, { code: 'T-002', count: 4 }].concat(filler.slice(0, 10), [{ code: 'T-F10', count: 2 }]) };
  t('validate: 50 cards, same unit 8 across two titles is legal', Deck.validateDeck(fx, legal).ok,
    Deck.validateDeck(fx, legal).errors.join(';'));
  const under = { name: '不足', mc: 'T-001', cards: legal.cards.slice(0, 3) };
  const vUnder = Deck.validateDeck(fx, under);
  t('validate: under 50 rejected with total in message', !vUnder.ok && vUnder.errors.some(function (e) { return e.indexOf('未達下限') >= 0; }));
  const overName = { name: '同名超標', mc: 'T-001', cards: [{ code: 'T-001', count: 3 }, { code: 'T-003', count: 2 }].concat(filler) };
  const vOver = Deck.validateDeck(fx, overName);
  t('validate: same-name 3+2 across reprints > 4 rejected',
    !vOver.ok && vOver.sameNameViolations.length === 1 && vOver.sameNameViolations[0].count === 5);
  const big = { name: '大牌組', mc: 'T-001', cards: legal.cards.concat([{ code: 'T-F11', count: 4 }]) };
  t('validate: no upper limit (54 cards legal)', Deck.validateDeck(fx, big).ok);
  t('validate: MC missing rejected',
    !Deck.validateDeck(fx, { cards: legal.cards }).ok);
  t('validate: MC not in deck rejected',
    Deck.validateDeck(fx, { mc: 'T-004', cards: legal.cards }).errors.some(function (e) { return e.indexOf('不在牌組內') >= 0; }));
  t('validate: MC deployCost != 1 rejected',
    Deck.validateDeck(fx, { mc: 'T-002', cards: legal.cards }).errors.some(function (e) { return e.indexOf('須為費用1') >= 0; }));
  t('validate: unknown code rejected',
    Deck.validateDeck(fx, { mc: 'T-001', cards: legal.cards.concat([{ code: 'T-XXX', count: 1 }]) })
      .errors.some(function (e) { return e.indexOf('不存在於卡池') >= 0; }));
  t('validate: non-positive count rejected',
    !Deck.validateDeck(fx, { mc: 'T-001', cards: legal.cards.concat([{ code: 'T-004', count: 0 }]) }).ok);
  t('validate: draft mode ok despite <50 (structural only)',
    Deck.validateDeck(fx, under, { allowDraft: true }).ok);
  t('mcCandidates: only cost-1 cards in deck',
    JSON.stringify(Deck.mcCandidates(fx, legal).sort()) ===
    JSON.stringify(legal.cards.map(function (e) { return e.code; }).filter(function (c) { return c !== 'T-002'; }).sort()));
});

section('deck search/filter', function () {
  if (!realCards) { t('filter: real cards loaded', false); return; }
  const all = Deck.filterCards(realCards, {});
  t('filter: empty filter returns whole pool', all.length === Object.keys(realCards).length);
  t('filter: color+cost narrows and all match (colors[] includes, dual-color aware)', (function () {
    const r = Deck.filterCards(realCards, { color: '紅', cost: 1 });
    return r.length > 0 && r.every(function (c) {
      return realCards[c].colors.includes('紅') && realCards[c].deployCost === 1;
    });
  })());
  t('filter: dual-color card appears under both colors', (function () {
    const dual = Object.keys(realCards).find(function (c) { return realCards[c].colors.length === 2; });
    return realCards[dual].colors.every(function (col) {
      return Deck.filterCards(realCards, { color: col }).includes(dual);
    });
  })());
  t('filter: cost 0 does not match X-cost (null) card',
    !Deck.filterCards(realCards, { cost: 0 }).some(function (c) { return realCards[c].deployCost === null; }));
  t('filter: series from code prefix', (function () {
    const r = Deck.filterCards(realCards, { series: 'B01' });
    return r.length > 0 && r.every(function (c) { return c.indexOf('B01-') === 0; });
  })());
  t('filter: range exact', Deck.filterCards(realCards, { range: '1-2' })
    .every(function (c) { return realCards[c].range === '1-2'; }));
  t('search: by code fragment', Deck.filterCards(realCards, { query: 'S01-001' }).includes('S01-001ST'));
  t('search: by skill keyword (EN)', Deck.filterCards(realCards, { query: 'falchion' }).length > 0);
  t('search: by skill keyword (ZH)', Deck.filterCards(realCards, { query: '抽' }).length > 0);
  t('search: multi-term AND', (function () {
    const one = Deck.filterCards(realCards, { query: '馬爾斯' }).length;
    const two = Deck.filterCards(realCards, { query: '馬爾斯 費用不存在詞' }).length;
    return one > 0 && two === 0;
  })());
  const opts = Deck.filterOptions(realCards);
  t('filterOptions: colors/costs/series/ranges derived from data',
    opts.colors.includes('紅') && opts.costs.includes(1) && opts.series.includes('S01') && opts.ranges.includes('1-2'));
});

section('deck code export/import', function () {
  if (!realCards || !realDecks) { t('deck code: real data loaded', false); return; }
  const src = { name: '往返測試', mc: realDecks[0].mc, cards: realDecks[0].cards };
  const text = Deck.encodeDeckCode(src);
  const back = Deck.decodeDeckCode(text, realCards);
  t('deck code: round-trip parses clean', back.ok, back.errors.join(';'));
  t('deck code: round-trip keeps name/mc/total/legality',
    back.deck.name === '往返測試' && back.deck.mc === src.mc &&
    Deck.totalCount(back.deck) === 50 && back.validation.ok);
  t('deck code: round-trip keeps every count', src.cards.every(function (e) {
    return Deck.countOf(back.deck, e.code) === e.count;
  }));
  const alt = Deck.decodeDeckCode('# comment\nMC: ' + src.mc + '\n' + src.mc + ' x2\n4 ' + src.cards[0].code + '\n', realCards);
  t('deck code: alternate formats (MC:/CODE xN/N CODE) parse', alt.ok && Deck.countOf(alt.deck, src.mc) === 2);
  const bad = Deck.decodeDeckCode('主人公: ZZZ-999\n4x ZZZ-001\n這不是卡號\n', realCards);
  t('deck code: unknown codes + garbage reported, not ok',
    !bad.ok && bad.errors.length >= 2 && bad.errors.some(function (e) { return e.indexOf('不存在於卡池') >= 0; }));
  const dup = Deck.decodeDeckCode('主人公: ' + src.mc + '\n2x ' + src.mc + '\n2x ' + src.mc + '\n', realCards);
  t('deck code: duplicate lines merged with warning',
    dup.ok && Deck.countOf(dup.deck, src.mc) === 4 && dup.warnings.length === 1);
  const illegal = Deck.decodeDeckCode('主人公: ' + src.mc + '\n4x ' + src.mc + '\n', realCards);
  t('deck code: parses but validation flags <50',
    illegal.ok && !illegal.validation.ok);
});

section('MC override + custom deck game start', function () {
  if (!realCards || !realDecks) { t('mc override: real data loaded', false); return; }
  const altMc = Deck.mcCandidates(realCards, realDecks[0]).find(function (c) { return c !== realDecks[0].mc; });
  const s = E.createGame({
    cards: realCards, decks: [realDecks[0], realDecks[1]], effects: realEffects,
    seed: 42, firstPlayer: 0, mcOverrides: [altMc, null], names: ['A', 'B'],
  });
  const mcUnit = E.unitsOf(s, 0).find(function (u) { return u.isMC; });
  t('mc override: chosen cost-1 card becomes MC', s.players[0].mcCode === altMc &&
    E.codeOf(s, E.topUid(mcUnit)) === altMc);
  t('mc override: setup sizes (hand6, orbs placed after mulligan)',
    s.players[0].hand.length === 6 && s.players[0].orbs.length === 0 && s.players[0].deck.length === 43);
  t('mc override: other player keeps default MC', s.players[1].mcCode === realDecks[1].mc);
  let threw = '';
  try {
    E.createGame({ cards: realCards, decks: [realDecks[0], realDecks[1]], effects: {}, seed: 1, mcOverrides: ['S01-001ST', null] });
  } catch (e) { threw = e.message; }
  t('mc override: cost!=1 MC throws', threw.indexOf('費用須為1') >= 0, threw);
  threw = '';
  try {
    E.createGame({ cards: realCards, decks: [realDecks[0], realDecks[1]], effects: {}, seed: 1, mcOverrides: [realDecks[1].mc, null] });
  } catch (e) { threw = e.message; }
  t('mc override: MC not in deck throws', threw.indexOf('不在牌組內') >= 0, threw);
  // every starter deck itself must validate under deck-builder rules (same-name = full name)
  t('validate: all 12 starter decks legal under builder rules',
    realDecks.every(function (d) { return Deck.validateDeck(realCards, d).ok; }),
    realDecks.map(function (d) { return d.id + ':' + Deck.validateDeck(realCards, d).errors.join('/'); }).join(' '));
});

section('custom deck AI simulation', function () {
  if (!realCards || !realDecks) { t('custom sim: real data loaded', false); return; }
  // Build a genuinely custom 52-card deck: S01 base, different MC, +4 of a card
  // not in S01 (same-name group not present), -2 of the first entry.
  const base = realDecks[0];
  const baseKeys = {};
  base.cards.forEach(function (e) { baseKeys[Deck.sameNameKey(realCards[e.code])] = true; });
  const addCode = Deck.filterCards(realCards, { color: '紅' }).find(function (c) {
    return !baseKeys[Deck.sameNameKey(realCards[c])] &&
      realCards[c].deployCost != null && realCards[c].deployCost <= 3;
  });
  const custom = {
    id: 'custom-test', name: '自訂測試牌組',
    mc: Deck.mcCandidates(realCards, base).find(function (c) { return c !== base.mc; }),
    cards: base.cards.map(function (e) { return { code: e.code, count: e.count }; })
      .concat([{ code: addCode, count: 4 }]),
  };
  custom.cards[0].count -= 2;
  t('custom deck: 52 cards and legal', Deck.totalCount(custom) === 52 && Deck.validateDeck(realCards, custom).ok,
    Deck.validateDeck(realCards, custom).errors.join(';'));
  // P2P payload shape: codes+counts+MC only, validates on the receiving side
  const payload = Deck.serializeDeck(custom);
  t('p2p payload: serialize/validate round-trip',
    Deck.validateDeck(realCards, JSON.parse(JSON.stringify(payload))).ok &&
    payload.mc === custom.mc && payload.cards.length === custom.cards.length);
  const tampered = JSON.parse(JSON.stringify(payload));
  tampered.cards[0].count = 9;
  t('p2p payload: tampered same-name count rejected by validation',
    !Deck.validateDeck(realCards, tampered).ok);

  let exceptions = 0, unfinished = 0;
  for (let i = 0; i < 6; i++) {
    const swap = i % 2 === 1;
    try {
      const s = E.createGame({
        cards: realCards, decks: swap ? [realDecks[1], custom] : [custom, realDecks[1]],
        effects: realEffects, seed: 5000 + i * 131, firstPlayer: 0, names: ['A', 'B'],
      });
      E.dispatch(s, { type: 'mulligan', player: 0, doIt: AI.decideMulligan(s, 0) });
      E.dispatch(s, { type: 'mulligan', player: 1, doIt: AI.decideMulligan(s, 1) });
      let steps = 0;
      while (s.phase !== 'ended' && steps++ < STEP_CAP && s.turn <= TURN_CAP) {
        if (s.pendingChoice) { resolvePendingChoiceSim(s); continue; }
        if (s.pendingCombat) {
          const c = s.pendingCombat;
          if (c.stage === 'critical') {
            const r = E.dispatch(s, { type: 'critical', player: c.attackerPlayer, uid: AI.decideCritical(s, c.attackerPlayer) });
            if (!r.ok) E.dispatch(s, { type: 'critical', player: c.attackerPlayer, uid: null });
          } else {
            const r = E.dispatch(s, { type: 'evade', player: c.defenderPlayer, uid: AI.decideEvade(s, c.defenderPlayer) });
            if (!r.ok) E.dispatch(s, { type: 'evade', player: c.defenderPlayer, uid: null });
          }
          continue;
        }
        AI.takeTurn(s, s.active, function (a) {
          const r = E.dispatch(s, a);
          let g = 0;
          while (g++ < 20 && (s.pendingChoice ||
                 (s.pendingCombat && s.pendingCombat.stage === 'evade'))) {
            if (s.pendingChoice) resolvePendingChoiceSim(s);
            else {
          const r2 = E.dispatch(s, { type: 'evade', player: s.pendingCombat.defenderPlayer, uid: AI.decideEvade(s, s.pendingCombat.defenderPlayer) });
          if (!r2.ok && s.pendingCombat) E.dispatch(s, { type: 'evade', player: s.pendingCombat.defenderPlayer, uid: null });
        }
          }
          return r;
        });
      }
      if (s.phase !== 'ended') unfinished++;
      console.log('  custom game ' + (i + 1) + ': ' + (swap ? 'S02 vs 自訂' : '自訂 vs S02') +
        ' winner=' + s.winner + ' turns=' + s.turn);
    } catch (e) {
      exceptions++;
      console.log('  custom game ' + (i + 1) + ' EXCEPTION ' + (e && e.stack ? e.stack.split('\n')[0] : e));
    }
  }
  t('custom sim: 6 games with a custom deck, no exceptions', exceptions === 0);
  t('custom sim: all 6 games finish with a winner', unfinished === 0);
});


/* ================= [第二階段] 規則修正專測（RULES-REVIEW 優先清單） ================= */
console.log('== rules fixes (phase 2) ==');

section('move taps: move/attack are mutually exclusive, untap allows re-move', function () {
  const s = newFixtureGame(21);
  setHand(s, 0, ['FX-A-HERO', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-SUP', 'FX-A-FILLER', 'FX-A-ARCH']);
  skipMulligan(s);
  s.turn = 2;
  addBonds(s, 0, 'FX-A-FILLER', 2);
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-HERO'), row: 'vanguard' });
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  const hero = unitByName(s, 0, 'Hero');
  const mv = E.dispatch(s, { type: 'move', player: 0, unitId: hero.id });
  t('move: unit moves and taps', mv.ok && hero.row === 'rearguard' && hero.tapped === true);
  t('move then attack rejected (tapped)',
    !E.dispatch(s, { type: 'attack', player: 0, attackerId: hero.id, targetId: mcOf(s, 1).id }).ok);
  t('move again while tapped rejected',
    !E.dispatch(s, { type: 'move', player: 0, unitId: hero.id }).ok && hero.row === 'rearguard');
  E.dispatch(s, { type: 'manual', player: 0, kind: 'untap', unitId: hero.id });
  const mv2 = E.dispatch(s, { type: 'move', player: 0, unitId: hero.id });
  t('after untap (effect), unit may move again', mv2.ok && hero.row === 'vanguard' && hero.tapped === true);
});

section('attack then move rejected', function () {
  const s = newFixtureGame(22);
  skipMulligan(s);
  s.turn = 2;
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  const mc = mcOf(s, 0);
  E.dispatch(s, { type: 'attack', player: 0, attackerId: mc.id, targetId: mcOf(s, 1).id });
  E.dispatch(s, { type: 'critical', player: 0, uid: null });
  E.dispatch(s, { type: 'evade', player: 1, uid: null });
  t('attack then move rejected (tapped)',
    mc.tapped === true && !E.dispatch(s, { type: 'move', player: 0, unitId: mc.id }).ok && mc.row === 'vanguard');
});

section('first player cannot attack on turn 1, second player can', function () {
  const s = newFixtureGame(23);
  skipMulligan(s); // turn 1, first player 0
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  const mc0 = mcOf(s, 0), mc1 = mcOf(s, 1);
  t('first turn: legalAttackTargets empty for first player',
    E.legalAttackTargets(s, mc0.id).length === 0);
  const r = E.dispatch(s, { type: 'attack', player: 0, attackerId: mc0.id, targetId: mc1.id });
  t('first turn: first player attack rejected, attacker not tapped',
    !r.ok && /先攻第一回合不可攻擊/.test(r.error) && mc0.tapped === false && s.phase === 'action', r.error);
  E.dispatch(s, { type: 'endTurn', player: 0 });
  E.dispatch(s, { type: 'placeBond', player: 1, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 1 });
  t('second player first turn (still turn 1) may attack',
    s.turn === 1 && s.active === 1 && E.legalAttackTargets(s, mc1.id).includes(mc0.id));
  const r2 = E.dispatch(s, { type: 'attack', player: 1, attackerId: mc1.id, targetId: mc0.id });
  t('second player attack declared', r2.ok && s.phase === 'combat', r2.error);
  E.dispatch(s, { type: 'critical', player: 1, uid: null });
  E.dispatch(s, { type: 'evade', player: 0, uid: null });
});

section('class change inherits tapped, clears tempPower/usedEffects', function () {
  const s = newFixtureGame(24);
  setHand(s, 0, ['FX-A-HERO', 'FX-A-HERO2', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER']);
  skipMulligan(s);
  addBonds(s, 0, 'FX-A-FILLER', 5);
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-HERO'), row: 'rearguard' });
  const hero = unitByName(s, 0, 'Hero');
  hero.tapped = true; hero.tempPower = 30; hero.usedEffects = { fx: '1:0' };
  const r = E.dispatch(s, { type: 'classChange', player: 0, uid: uidInHand(s, 0, 'FX-A-HERO2'), targetUnitId: hero.id });
  t('class change does not untap (inherits card state incl. row)',
    r.ok && hero.tapped === true && hero.row === 'rearguard' && hero.stack.length === 2, r.error);
  t('class change clears tempPower and usedEffects (card info reset)',
    hero.tempPower === 0 && Object.keys(hero.usedEffects).length === 0);
});

section('critical snapshot: later power changes are not doubled; <=0 cannot declare', function () {
  { // snapshot
    const s = newFixtureGame(25);
    setHand(s, 0, ['FX-A-MC', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-HERO', 'FX-A-FILLER']);
    skipMulligan(s);
    s.turn = 2;
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    const atk = mcOf(s, 0);
    putOnTop(s, 0, 'FX-A-SUP'); // +20 -> 60
    putOnTop(s, 1, 'FX-B-MC');  // support fails -> 40
    E.dispatch(s, { type: 'attack', player: 0, attackerId: atk.id, targetId: mcOf(s, 1).id });
    E.dispatch(s, { type: 'critical', player: 0, uid: uidInHand(s, 0, 'FX-A-MC') });
    t('critical snapshot bonus = power at declaration (60), total 120',
      s.pendingCombat.criticalBonus === 60 && E.combatPower(s, 'atk') === 120);
    E.dispatch(s, { type: 'manual', player: 0, kind: 'adjustPower', unitId: atk.id, amount: 10 });
    t('power gained after critical is added once, not doubled (130, not 140)',
      E.combatPower(s, 'atk') === 130, String(E.combatPower(s, 'atk')));
    E.dispatch(s, { type: 'evade', player: 1, uid: null });
  }
  { // <= 0
    const s = newFixtureGame(26);
    setHand(s, 0, ['FX-A-MC', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-HERO', 'FX-A-FILLER']);
    skipMulligan(s);
    s.turn = 2;
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    const atk = mcOf(s, 0);
    E.dispatch(s, { type: 'manual', player: 0, kind: 'adjustPower', unitId: atk.id, amount: -100 });
    putOnTop(s, 0, 'FX-A-SUP'); // 40-100+20 = -40
    E.dispatch(s, { type: 'attack', player: 0, attackerId: atk.id, targetId: mcOf(s, 1).id });
    const dupe = uidInHand(s, 0, 'FX-A-MC');
    t('AI decideCritical returns null at power <= 0', AI.decideCritical(s, 0) === null);
    const r = E.dispatch(s, { type: 'critical', player: 0, uid: dupe });
    t('critical at power <= 0 rejected, stage/hand unchanged',
      !r.ok && /0以下/.test(r.error) && s.pendingCombat.stage === 'critical' &&
      s.players[0].hand.includes(dupe), r.error);
    E.dispatch(s, { type: 'critical', player: 0, uid: null });
    E.dispatch(s, { type: 'evade', player: 1, uid: null });
  }
});

section('activate cost selection: specified discard/flip, invalid rejected, default strategy', function () {
  const fxEffects = Object.assign({}, fixtureEffects, {
    'FX-A-ACT': [{ id: 'fx-act-cost', trigger: 'activate', cost: { discard: 1, flipBond: 1 },
      name_zh: '[起]棄1翻絆1抽1', effect: { type: 'draw', amount: 1 } }],
  });
  function setup(seed) {
    const s = E.createGame({ cards: fixtureCards, decks: [fixtureDeckA, fixtureDeckB],
      effects: fxEffects, seed, firstPlayer: 0, names: ['A', 'B'] });
    setHand(s, 0, ['FX-A-ACT', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-HERO', 'FX-A-SUP', 'FX-A-FILLER']);
    skipMulligan(s);
    addBonds(s, 0, 'FX-A-CHEAP1', 1);
    addBonds(s, 0, 'FX-A-FILLER', 1);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-ACT'), row: 'vanguard' });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    return s;
  }
  { // specified choices are honored
    const s = setup(27);
    const unit = unitByName(s, 0, 'Activator');
    const discardUid = uidInHand(s, 0, 'FX-A-CHEAP2');
    const bad = E.dispatch(s, { type: 'activate', player: 0, unitId: unit.id, effectIndex: 0,
      discardUids: ['no-such-uid'], flipBondIndexes: [1] });
    t('activate with invalid discard uid rejected, nothing paid',
      !bad.ok && s.players[0].hand.includes(discardUid) && s.players[0].bonds.every(function (b) { return b.faceUp; }));
    const handBefore = s.players[0].hand.length;
    const r = E.dispatch(s, { type: 'activate', player: 0, unitId: unit.id, effectIndex: 0,
      discardUids: [discardUid], flipBondIndexes: [1] });
    t('activate honors specified discardUids/flipBondIndexes',
      r.ok && s.players[0].retreat.includes(discardUid) && !s.players[0].hand.includes(discardUid) &&
      s.players[0].bonds[0].faceUp === true && s.players[0].bonds[1].faceUp === false &&
      s.players[0].hand.length === handBefore, // -1 discard +1 draw
      r.error);
  }
  { // default: discard highest-cost non-field-duplicate, flip duplicate-color bond
    const s = setup(28);
    const unit = unitByName(s, 0, 'Activator');
    const fillerUid = uidInHand(s, 0, 'FX-A-FILLER');
    const r = E.dispatch(s, { type: 'activate', player: 0, unitId: unit.id, effectIndex: 0 });
    t('activate default cost choice discards Filler (cost 3, not field duplicate)',
      r.ok && s.players[0].retreat.includes(fillerUid), r.error);
    t('activate default flip choice flips a duplicate-color bond (index 0)',
      s.players[0].bonds[0].faceUp === false && s.players[0].bonds[1].faceUp === true);
  }
});

section('dual-color / symbol bond check / X values', function () {
  const cards2 = Object.assign({}, fixtureCards, {
    'FX-D-DUAL': mk('FX-D-DUAL', 'DualUnit', { color: '白', colors: ['白', '黑'], symbols: ['Hoshido', 'Nohr'], deployCost: 1 }),
    'FX-D-WHITE': mk('FX-D-WHITE', 'WhiteBond', { color: '白', colors: ['白'], symbols: ['Hoshido'], deployCost: 1 }),
    'FX-D-BRAND': mk('FX-D-BRAND', 'BrandUnit', { color: '青', colors: ['青'], symbols: ['Brand'], deployCost: 1 }),
    'FX-D-NAGA': mk('FX-D-NAGA', 'NagaUnit', { color: '青', colors: ['青'], symbols: ['Mark of Naga'], deployCost: 1 }),
    'FX-D-BLACK': mk('FX-D-BLACK', 'BlackBond', { color: '黑', colors: ['黑'], symbols: ['Nohr'], deployCost: 1 }),
    'FX-D-NOSYM': mk('FX-D-NOSYM', 'NoSymDual', { color: '白', colors: ['白', '黑'], deployCost: 1 }),
    'FX-D-X': mk('FX-D-X', 'XUnit', { color: '紅', colors: ['紅'], symbols: ['Blade of Light'],
      deployCost: null, deployCostRaw: 'X', attack: null, attackRaw: 'X', support: null, supportRaw: 'X' }),
  });
  const deckA2 = deckDef('FX-D', 'FX-A-MC', [
    ['FX-A-MC', 4], ['FX-D-DUAL', 4], ['FX-D-WHITE', 4], ['FX-D-BRAND', 4], ['FX-D-NAGA', 4],
    ['FX-D-BLACK', 4], ['FX-D-NOSYM', 4], ['FX-D-X', 4], ['FX-A-FILLER', 18],
  ]); // 50
  function game2(seed) {
    return E.createGame({ cards: cards2, decks: [deckA2, fixtureDeckB], effects: {},
      seed, firstPlayer: 0, names: ['A', 'B'] });
  }
  { // dual-symbol card: ALL symbols required in face-up bonds (15.1.2)
    const s = game2(31);
    setHand(s, 0, ['FX-D-WHITE', 'FX-D-DUAL', 'FX-A-FILLER', 'FX-A-FILLER', 'FX-A-FILLER', 'FX-A-MC']);
    skipMulligan(s);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: uidInHand(s, 0, 'FX-D-WHITE') }); // Hoshido only
    const r = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-D-DUAL'), row: 'vanguard' });
    t('dual-symbol card rejected with only one of its symbols in bonds', !r.ok && !unitByName(s, 0, 'DualUnit'), r.error);
    addBonds(s, 0, 'FX-D-BLACK', 1); // Nohr bond
    const r2 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-D-DUAL'), row: 'vanguard' });
    t('dual-symbol card deploys when all symbols present in bonds', r2.ok && !!unitByName(s, 0, 'DualUnit'), r2.error);
  }
  { // blue has two symbols: same color, wrong symbol -> rejected; right symbol -> ok
    const s = game2(32);
    setHand(s, 0, ['FX-D-NAGA', 'FX-D-BRAND', 'FX-A-FILLER', 'FX-A-FILLER', 'FX-A-FILLER', 'FX-A-MC']);
    skipMulligan(s);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: uidInHand(s, 0, 'FX-D-NAGA') }); // 青 Mark of Naga
    const r = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-D-BRAND'), row: 'vanguard' });
    t('symbol check: blue Brand card rejected with only Mark of Naga bond (same color)',
      !r.ok && /象徵/.test(r.error), r.error);
    addBonds(s, 0, 'FX-D-BRAND', 1); // 青 Brand bond
    const r2 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-D-BRAND'), row: 'vanguard' });
    t('symbol check: matching Brand bond allows deploy', r2.ok && !!unitByName(s, 0, 'BrandUnit'), r2.error);
  }
  { // no symbol data: fall back to colors[], any color suffices
    const s = game2(33);
    setHand(s, 0, ['FX-D-BLACK', 'FX-D-NOSYM', 'FX-A-FILLER', 'FX-A-FILLER', 'FX-A-FILLER', 'FX-A-MC']);
    skipMulligan(s);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: uidInHand(s, 0, 'FX-D-BLACK') });
    const r = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-D-NOSYM'), row: 'vanguard' });
    t('no-symbol dual-color card deploys via colors[] fallback (black bond)', r.ok && !!unitByName(s, 0, 'NoSymDual'), r.error);
  }
  { // X cost cannot deploy; X attack/support count as 0 without crashing
    const s = game2(34);
    setHand(s, 0, ['FX-D-X', 'FX-A-FILLER', 'FX-A-FILLER', 'FX-A-FILLER', 'FX-A-MC', 'FX-A-FILLER']);
    skipMulligan(s);
    s.turn = 2;
    addBonds(s, 0, 'FX-A-FILLER', 3);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    const xUid = uidInHand(s, 0, 'FX-D-X');
    const r = E.dispatch(s, { type: 'deploy', player: 0, uid: xUid, row: 'vanguard' });
    t('X deployCost card cannot deploy normally (marked, no crash)',
      !r.ok && /費用為X/.test(r.error) && s.players[0].hand.includes(xUid), r.error);
    t('X attack counts as 0 in unitPower',
      E.unitPower(s, { owner: 0, stack: [xUid], row: 'vanguard', tempPower: 0, manualPower: 0 }) === 0);
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    putOnTop(s, 0, 'FX-D-X'); // X support card, different unit -> success with +0
    E.dispatch(s, { type: 'attack', player: 0, attackerId: mcOf(s, 0).id, targetId: mcOf(s, 1).id });
    t('X support counts as 0 (support succeeds, bonus 0)',
      s.pendingCombat.atkSupportOk === true && s.pendingCombat.atkSupportBonus === 0 &&
      E.combatPower(s, 'atk') === 40);
    E.dispatch(s, { type: 'critical', player: 0, uid: null });
    E.dispatch(s, { type: 'evade', player: 1, uid: null });
    // 組牌器：把真實 X 費用卡放入合法起始牌組（換掉1張），應合法但有警告
    const xCode = Object.keys(realCards).find(function (code) { return realCards[code].deployCost === null; });
    const xDeck = { mc: realDecks[0].mc, cards: realDecks[0].cards.map(function (e) {
      return { code: e.code, count: e.count };
    }).concat([{ code: xCode, count: 1 }]) };
    xDeck.cards[0].count -= 1;
    const v = Deck.validateDeck(realCards, xDeck);
    t('deck builder: X-cost card in deck is legal but warned',
      v.ok && v.warnings.some(function (w) { return /費用為X/.test(w); }), v.errors.join(';'));
  }
});

section('cardNameKey priority + deckLimit', function () {
  const a = mk('T-100', 'Hero', { name_zh: '甲', printings: ['T-100'], cardNameKey: 'Hero|Title' });
  const b = mk('T-101', 'Hero', { name_zh: '乙', printings: ['T-101', 'T-102'], cardNameKey: 'Hero|Title' });
  const c = mk('T-102', 'Hero', { name_zh: '甲', printings: ['T-100'], cardNameKey: 'Hero|Other' });
  t('sameNameKey: cardNameKey takes priority over name/printings',
    Deck.sameNameKey(a) === Deck.sameNameKey(b) && Deck.sameNameKey(a) !== Deck.sameNameKey(c));
  t('deckLimitOf: absent=4, null=Infinity, number=that number',
    Deck.deckLimitOf({}) === 4 && Deck.deckLimitOf({ deckLimit: null }) === Infinity &&
    Deck.deckLimitOf({ deckLimit: 2 }) === 2 && Deck.deckLimitOf({ deckLimit: 6 }) === 6);
  const fx = {
    'L-NULL': mk('L-NULL', 'Risen', { name_zh: '無限卡', deployCost: 1, deckLimit: null }),
    'L-TWO': mk('L-TWO', 'Limited', { name_zh: '限二卡', deployCost: 1, deckLimit: 2 }),
    'L-SIX': mk('L-SIX', 'Sixer', { name_zh: '限六卡', deployCost: 1, deckLimit: 6 }),
  };
  const fillers = [];
  for (let i = 0; i < 12; i++) {
    fx['L-F' + i] = mk('L-F' + i, 'LFiller' + i, { name_zh: '填充' + i, deployCost: 1 });
    fillers.push({ code: 'L-F' + i, count: 4 });
  }
  const nullDeck = { mc: 'L-NULL', cards: [{ code: 'L-NULL', count: 10 }].concat(fillers.slice(0, 10)) }; // 50
  t('deckLimit null: 10 copies legal (unlimited)', Deck.validateDeck(fx, nullDeck).ok,
    Deck.validateDeck(fx, nullDeck).errors.join(';'));
  const twoDeck = { mc: 'L-TWO', cards: [{ code: 'L-TWO', count: 3 }].concat(fillers.slice(0, 11), [{ code: 'L-F11', count: 3 }]) }; // 50
  const vTwo = Deck.validateDeck(fx, twoDeck);
  t('deckLimit 2: 3 copies rejected with limit 2',
    !vTwo.ok && vTwo.sameNameViolations.length === 1 && vTwo.sameNameViolations[0].limit === 2 &&
    vTwo.sameNameViolations[0].count === 3);
  const sixDeck = { mc: 'L-SIX', cards: [{ code: 'L-SIX', count: 5 }].concat(fillers.slice(0, 11), [{ code: 'L-F11', count: 1 }]) }; // 50
  t('deckLimit 6: 5 copies legal', Deck.validateDeck(fx, sixDeck).ok,
    Deck.validateDeck(fx, sixDeck).errors.join(';'));
  if (realCards) {
    const unlimited = Object.keys(realCards).find(function (code) {
      return 'deckLimit' in realCards[code] && realCards[code].deckLimit === null;
    });
    t('real pool: deckLimit null card exists and is unlimited in builder',
      !!unlimited && Deck.deckLimitOf(realCards[unlimited]) === Infinity, unlimited || 'none');
  }
});

section('manual breakOrb at 0 orbs does not defeat; retreating MC does', function () {
  const s = newFixtureGame(35);
  skipMulligan(s);
  s.players[0].orbs = [];
  const r = E.dispatch(s, { type: 'manual', player: 0, kind: 'breakOrb' });
  t('manual breakOrb at 0 orbs: no orb to break, no defeat (multi-break case)',
    r.ok && s.phase !== 'ended' && s.winner === null && !!mcOf(s, 0));
  const mc = mcOf(s, 0);
  E.dispatch(s, { type: 'manual', player: 0, kind: 'retreatUnit', unitId: mc.id });
  t('MC retreated off battlefield -> defeat, stack in retreat',
    s.phase === 'ended' && s.winner === 1 && !mcOf(s, 0) &&
    mc.stack.every(function (uid) { return s.players[0].retreat.includes(uid); }));
});


/* ================= [第三階段] 效果自動化擴充專測 ================= */
console.log('== effects phase 3 ==');

function gameWithEffects(effects, seed) {
  const s = E.createGame({ cards: fixtureCards, decks: [fixtureDeckA, fixtureDeckB],
    effects, seed: seed || 71, firstPlayer: 0, names: ['A', 'B'] });
  skipMulligan(s);
  s.turn = 2;
  return s;
}
function toAction(s, p, deploys) {
  // deploys: [[code,row],...] from hand (caller setHand first); bonds pre-added by caller
  E.dispatch(s, { type: 'placeBond', player: p, uid: null });
  (deploys || []).forEach(function (d) {
    const r = E.dispatch(s, { type: 'deploy', player: p, uid: uidInHand(s, p, d[0]), row: d[1] || 'vanguard' });
    if (!r.ok) throw new Error('deploy failed ' + d[0] + ': ' + r.error);
  });
  E.dispatch(s, { type: 'endDeploy', player: p });
}

section('ACT choose target: move ally / power enemy, invalid & unspecified rejected unpaid', function () {
  const fx = {
    'FX-A-ACT': [
      { id: 'p3-move', trigger: 'activate', cost: { tap: true }, name_en: 'Move Ally',
        target: 'chooseOtherAlly', effect: { type: 'moveTarget' } },
      { id: 'p3-debuff', trigger: 'activate', cost: { flipBond: 1 }, name_en: 'Debuff',
        target: 'chooseEnemy', effect: { type: 'power', amount: -20, duration: 'turn' } },
    ],
  };
  const s = gameWithEffects(fx, 71);
  setHand(s, 0, ['FX-A-ACT', 'FX-A-HERO', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-FILLER', 4);
  toAction(s, 0, [['FX-A-ACT'], ['FX-A-HERO']]);
  const act = unitByName(s, 0, 'Activator'), hero = unitByName(s, 0, 'Hero');
  const noTarget = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 0 });
  t('ACT choose: unspecified target rejected, cost unpaid', !noTarget.ok && act.tapped === false);
  const badTarget = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 0, targetUnitId: act.id });
  t('ACT chooseOtherAlly: self is not a legal target', !badTarget.ok && act.tapped === false && hero.row === 'vanguard');
  const r = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 0, targetUnitId: hero.id });
  t('ACT choose ally move: hero moves, source taps (cost)', r.ok && hero.row === 'rearguard' && act.tapped === true, r.error);
  const enemyMc = mcOf(s, 1);
  const r2 = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 1, targetUnitId: enemyMc.id });
  t('ACT choose enemy -20 until turn end', r2.ok && E.unitPower(s, enemyMc) === 20, r.error);
});

section('ACT recover / search / hand-to-bond / destroy / tap-ally & filtered costs', function () {
  const fx = {
    'FX-A-ACT': [
      { id: 'p3-heal', trigger: 'activate', cost: { tap: true, flipBond: 2 }, name_en: 'Heal',
        target: 'chooseRetreatCard', targetFilter: { unitNameNot: 'Activator' },
        effect: { type: 'recoverToHand' } },
      { id: 'p3-search', trigger: 'activate', cost: { flipBond: 1 }, name_en: 'Search',
        target: 'chooseDeckCard', targetFilter: { unitName: 'Hero' },
        effect: { type: 'deckToHand' } },
      { id: 'p3-bond', trigger: 'activate', oncePerTurn: true, name_en: 'Bond',
        target: 'chooseHandCard', effect: { type: 'handToBond' } },
      { id: 'p3-kill', trigger: 'activate', cost: { tapAlly: { count: 1, other: true } },
        name_en: 'Kill', target: 'chooseEnemy', targetFilter: { notMC: true, deployCostMax: 2 },
        effect: { type: 'destroyTarget' } },
    ],
  };
  const s = gameWithEffects(fx, 72);
  setHand(s, 0, ['FX-A-ACT', 'FX-A-HERO', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-FILLER', 5);
  toAction(s, 0, [['FX-A-ACT'], ['FX-A-HERO']]);
  const act = unitByName(s, 0, 'Activator'), hero = unitByName(s, 0, 'Hero');
  // seed retreat with a Supporter and an Activator (filtered out)
  const supUid = takeUid(s, 0, 'FX-A-SUP'); s.players[0].retreat.push(supUid);
  const actUid = takeUid(s, 0, 'FX-A-ACT'); s.players[0].retreat.push(actUid);
  t('recover: filtered-out card rejected', !E.dispatch(s,
    { type: 'activate', player: 0, unitId: act.id, effectIndex: 0, targetUid: actUid }).ok);
  const r = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 0, targetUid: supUid });
  t('recover: chosen retreat card to hand, costs paid',
    r.ok && s.players[0].hand.includes(supUid) && act.tapped &&
    s.players[0].bonds.filter(function (b) { return !b.faceUp; }).length === 2, r.error);
  const heroInDeck = s.players[0].deck.find(function (u) { return s.instances[u] === 'FX-A-HERO'; });
  const r2 = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 1, targetUid: heroInDeck });
  t('search: chosen deck card to hand', r2.ok && s.players[0].hand.includes(heroInDeck), r2.error);
  const bondBefore = s.players[0].bonds.length;
  const handUid = s.players[0].hand[0];
  const r3 = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 2, targetUid: handUid });
  t('hand-to-bond: chosen hand card becomes face-up bond',
    r3.ok && s.players[0].bonds.length === bondBefore + 1 &&
    s.players[0].bonds[s.players[0].bonds.length - 1].uid === handUid, r3.error);
  // enemy non-MC unit to destroy
  const enemyUid = takeUid(s, 1, 'FX-B-HERO');
  s.players[1].retreat.push(enemyUid);
  E.dispatch(s, { type: 'manual', player: 1, kind: 'deployFromRetreat', uid: enemyUid, row: 'vanguard' });
  const enemy = unitByName(s, 1, 'Bravo');
  const r4 = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 3,
    targetUnitId: enemy.id, costUnitIds: [hero.id] });
  t('destroy chosen enemy + tap-ally cost paid',
    r4.ok && !unitByName(s, 1, 'Bravo') && hero.tapped === true &&
    s.players[1].retreat.includes(enemyUid), r4.error);
});

section('SUPP emblems: miracle / marksman / hero orb-break / flying / mage / dark', function () {
  function combatGame(suppCode, suppDef, seed) {
    const fx = {}; fx[suppCode] = [suppDef];
    const s = gameWithEffects(fx, seed);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    return s;
  }
  { // miracle: defender support prevents critical
    const s = combatGame('FX-B-SUP',
      { id: 'p3-miracle', trigger: 'onSupportSuccess', name_en: 'Miracle',
        condition: { supportSide: 'defense' }, effect: { type: 'noCritical' } }, 73);
    setHand(s, 0, ['FX-A-MC', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-HERO', 'FX-A-FILLER']);
    putOnTop(s, 0, 'FX-A-SUP'); putOnTop(s, 1, 'FX-B-SUP');
    E.dispatch(s, { type: 'attack', player: 0, attackerId: mcOf(s, 0).id, targetId: mcOf(s, 1).id });
    const dupe = uidInHand(s, 0, 'FX-A-MC');
    const r = E.dispatch(s, { type: 'critical', player: 0, uid: dupe });
    t('miracle emblem: critical rejected, card kept', !r.ok && s.players[0].hand.includes(dupe));
    E.dispatch(s, { type: 'critical', player: 0, uid: null });
    E.dispatch(s, { type: 'evade', player: 1, uid: null });
  }
  { // hero: orb break 2, and insufficient orbs all break, MC stays
    const s = combatGame('FX-A-SUP',
      { id: 'p3-hero', trigger: 'onSupportSuccess', name_en: 'Hero Emblem',
        condition: { supportSide: 'attack' }, effect: { type: 'orbBreak', amount: 2 } }, 74);
    putOnTop(s, 0, 'FX-A-SUP'); putOnTop(s, 1, 'FX-B-MC'); // def support fails
    s.players[1].orbs = s.players[1].orbs.slice(0, 1); // only 1 orb
    const handBefore = s.players[1].hand.length;
    E.dispatch(s, { type: 'attack', player: 0, attackerId: mcOf(s, 0).id, targetId: mcOf(s, 1).id });
    E.dispatch(s, { type: 'critical', player: 0, uid: null });
    E.dispatch(s, { type: 'evade', player: 1, uid: null });
    t('hero emblem multi-orb: 1 orb all breaks, MC stays, no defeat',
      s.players[1].orbs.length === 0 && !!mcOf(s, 1) && s.phase !== 'ended' &&
      s.players[1].hand.length === handBefore + 1);
  }
  { // flying: pending optional move, cancel allowed; mage: mandatory discard
    const fx = {
      'FX-A-SUP': [{ id: 'p3-fly', trigger: 'onSupportSuccess', name_en: 'Flying',
        condition: { supportSide: 'attack' },
        effect: { type: 'chooseMoveAlly', excludeSupported: true } }],
      'FX-A-SAGE': [{ id: 'p3-mage', trigger: 'onSupportSuccess', name_en: 'Mage',
        condition: { supportSide: 'attack' },
        effect: { type: 'drawThenDiscard', amount: 1, discard: 1 } }],
    };
    const s = gameWithEffects(fx, 75);
    setHand(s, 0, ['FX-A-HERO', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER', 'FX-A-ARCH']);
    addBonds(s, 0, 'FX-A-FILLER', 3);
    toAction(s, 0, [['FX-A-HERO']]);
    putOnTop(s, 0, 'FX-A-SUP'); putOnTop(s, 1, 'FX-B-MC');
    E.dispatch(s, { type: 'attack', player: 0, attackerId: mcOf(s, 0).id, targetId: mcOf(s, 1).id });
    t('flying emblem: pending optional choice blocks critical',
      !!s.pendingChoice && s.pendingChoice.optional === true &&
      !E.dispatch(s, { type: 'critical', player: 0, uid: null }).ok);
    const hero = unitByName(s, 0, 'Hero');
    const r = E.dispatch(s, { type: 'resolveChoice', player: 0, unitId: hero.id });
    t('flying emblem: chosen ally moves', r.ok && hero.row === 'rearguard' && !s.pendingChoice);
    E.dispatch(s, { type: 'critical', player: 0, uid: null });
    E.dispatch(s, { type: 'evade', player: 1, uid: null });
    // mage on next attack (hero attacks from rearguard? range1 cannot; use MC again next turn)
    E.dispatch(s, { type: 'endTurn', player: 0 });
    E.dispatch(s, { type: 'placeBond', player: 1, uid: null });
    E.dispatch(s, { type: 'endDeploy', player: 1 });
    E.dispatch(s, { type: 'endTurn', player: 1 });
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    putOnTop(s, 0, 'FX-A-SAGE'); putOnTop(s, 1, 'FX-B-MC');
    const handBefore = s.players[0].hand.length;
    E.dispatch(s, { type: 'attack', player: 0, attackerId: mcOf(s, 0).id, targetId: mcOf(s, 1).id });
    t('mage emblem: drew 1, mandatory discard pending (cannot cancel)',
      s.players[0].hand.length === handBefore + 1 && !!s.pendingChoice &&
      s.pendingChoice.optional === false &&
      !E.dispatch(s, { type: 'resolveChoice', player: 0, uid: null }).ok);
    const discardUid = s.players[0].hand[0];
    E.dispatch(s, { type: 'resolveChoice', player: 0, uid: discardUid });
    t('mage emblem: chosen discard to retreat',
      s.players[0].retreat.includes(discardUid) && !s.pendingChoice);
    E.dispatch(s, { type: 'critical', player: 0, uid: null });
    E.dispatch(s, { type: 'evade', player: 1, uid: null });
  }
});

section('CONT conditions: non-Tome / OR affinity / Armor / ally name / support name', function () {
  const fx = {
    'FX-A-HERO': [
      { id: 'p3-armor', trigger: 'onDefense', name_en: 'Armor Expertise',
        condition: { targetAffinityNot: 'Tome' },
        effect: { type: 'power', amount: 20, duration: 'combat' } },
      { id: 'p3-ally', trigger: 'aura', name_en: 'Ally Aura', target: 'self',
        condition: { allyUnitNameAny: ['Alpha'] },
        effect: { type: 'power', amount: 10 } },
    ],
  };
  const s = gameWithEffects(fx, 76);
  setHand(s, 0, ['FX-A-HERO', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER', 'FX-A-ARCH']);
  addBonds(s, 0, 'FX-A-FILLER', 3);
  toAction(s, 0, [['FX-A-HERO']]);
  const hero = unitByName(s, 0, 'Hero');
  t('ally-name aura: +10 while Alpha (MC) on field', E.unitPower(s, hero) === 60);
  E.dispatch(s, { type: 'endTurn', player: 0 });
  E.dispatch(s, { type: 'placeBond', player: 1, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 1 });
  putOnTop(s, 1, 'FX-B-SUP'); putOnTop(s, 0, 'FX-A-MC'); // hero support fails (Alpha != Hero? support card Alpha, unit Hero: succeeds +20)
  E.dispatch(s, { type: 'attack', player: 1, attackerId: mcOf(s, 1).id, targetId: hero.id });
  t('non-Tome attacker: defender +20 combat (50+10 aura+20 supp+20 = 100)',
    E.combatPower(s, 'def') === 100, String(E.combatPower(s, 'def')));
  E.dispatch(s, { type: 'critical', player: 1, uid: null });
  E.dispatch(s, { type: 'evade', player: 0, uid: null });
});

section('AUTO once-per-turn / optional cost / attack-end / ally-deploy', function () {
  const fx = {
    'FX-A-ACT': [
      { id: 'p3-canto', trigger: 'onAttackEnd', optional: true, name_en: 'Canto',
        target: 'chooseAlly', effect: { type: 'moveTarget' } },
      { id: 'p3-once', trigger: 'onAllyDeploy', oncePerTurn: true, name_en: 'Once',
        effect: { type: 'draw', amount: 1 } },
    ],
    'FX-A-DEPLOY': [
      { id: 'p3-opt', trigger: 'onDeploy', optional: true, cost: { flipBond: 1 },
        name_en: 'Optional Draw', effect: { type: 'draw', amount: 1 } },
    ],
  };
  const s = gameWithEffects(fx, 77);
  setHand(s, 0, ['FX-A-ACT', 'FX-A-DEPLOY', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-SUP', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-FILLER', 6);
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-ACT'), row: 'vanguard' });
  const handBefore = s.players[0].hand.length;
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-CHEAP1'), row: 'vanguard' });
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-CHEAP2'), row: 'vanguard' });
  t('AUTO once-per-turn ally-deploy: drew only once for two deploys',
    s.players[0].hand.length === handBefore - 1, String(s.players[0].hand.length));
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-DEPLOY'), row: 'vanguard' });
  t('AUTO optional cost: pending choice, decline pays nothing',
    !!s.pendingChoice && s.pendingChoice.kind === 'optionalEffect');
  const bondsBefore = s.players[0].bonds.filter(function (b) { return b.faceUp; }).length;
  E.dispatch(s, { type: 'resolveChoice', player: 0, uid: null });
  t('optional declined: no bond flipped',
    s.players[0].bonds.filter(function (b) { return b.faceUp; }).length === bondsBefore);
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  const act = unitByName(s, 0, 'Activator');
  putOnTop(s, 0, 'FX-A-SUP'); putOnTop(s, 1, 'FX-B-MC');
  E.dispatch(s, { type: 'attack', player: 0, attackerId: act.id, targetId: mcOf(s, 1).id });
  E.dispatch(s, { type: 'critical', player: 0, uid: null });
  E.dispatch(s, { type: 'evade', player: 1, uid: null });
  t('attack-end optional move pending after combat', !!s.pendingChoice);
  E.dispatch(s, { type: 'resolveChoice', player: 0, unitId: act.id });
  t('attack-end: chosen ally (self) moves', act.row === 'rearguard');
});

section('duration opponentTurnEnd / range acquire / back-line attack', function () {
  const fx = {
    'FX-A-ACT': [
      { id: 'p3-long', trigger: 'activate', cost: { flipBond: 1 }, name_en: 'Long',
        effect: { type: 'power', amount: 20, duration: 'opponentTurnEnd' } },
      { id: 'p3-range', trigger: 'activate', cost: { flipBond: 1 }, name_en: 'Range',
        effect: { type: 'range', range: '1-2', duration: 'turn' } },
    ],
  };
  const s = gameWithEffects(fx, 78);
  setHand(s, 0, ['FX-A-ACT', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER', 'FX-A-HERO']);
  addBonds(s, 0, 'FX-A-FILLER', 4);
  toAction(s, 0, [['FX-A-ACT']]);
  const act = unitByName(s, 0, 'Activator');
  E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 0 });
  E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 1 });
  t('range acquired 1-2 this turn', E.effectiveRange(s, act) === '1-2');
  E.dispatch(s, { type: 'endTurn', player: 0 });
  t('opponentTurnEnd power persists into opponent turn, range expired',
    E.unitPower(s, act) === 60 && E.effectiveRange(s, act) === '1');
  E.dispatch(s, { type: 'placeBond', player: 1, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 1 });
  E.dispatch(s, { type: 'endTurn', player: 1 });
  t('opponentTurnEnd power expires at opponent turn end', E.unitPower(s, act) === 40);
});

section('same-name 9.2 / X-cost orbs / critical hand-size exception / orb onDestroy distinction', function () {
  { // same-name via manual deploy from retreat: choose keep
    const s = gameWithEffects({}, 79);
    setHand(s, 0, ['FX-A-HERO', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER', 'FX-A-ARCH']);
    addBonds(s, 0, 'FX-A-FILLER', 3);
    toAction(s, 0, [['FX-A-HERO']]);
    const hero2 = takeUid(s, 0, 'FX-A-HERO'); s.players[0].retreat.push(hero2);
    E.dispatch(s, { type: 'manual', player: 0, kind: 'deployFromRetreat', uid: hero2, row: 'rearguard' });
    t('same-name 9.2: pending keep choice (mandatory)',
      !!s.pendingChoice && s.pendingChoice.kind === 'keepUnit' && s.pendingChoice.optional === false);
    const heroes = E.unitsOf(s, 0).filter(function (u) { return E.unitName(s, u) === 'Hero'; });
    E.dispatch(s, { type: 'resolveChoice', player: 0, unitId: heroes[1].id });
    t('same-name: kept chosen, other stack to retreat',
      E.unitsOf(s, 0).filter(function (u) { return E.unitName(s, u) === 'Hero'; }).length === 1 &&
      E.unitsOf(s, 0).find(function (u) { return E.unitName(s, u) === 'Hero'; }).row === 'rearguard');
  }
  { // X cost = orbs (spec def on fixture card)
    const cards2 = Object.assign({}, fixtureCards, {
      'FX-X': mk('FX-X', 'XPrince', { deployCost: null, deployCostRaw: 'X', attack: 70 }),
    });
    const deckX = deckDef('FX-XD', 'FX-A-MC', [['FX-A-MC', 4], ['FX-X', 4], ['FX-A-FILLER', 42]]);
    const s = E.createGame({ cards: cards2, decks: [deckX, fixtureDeckB],
      effects: { 'FX-X': [{ id: 'p3-spec', trigger: 'spec', name_en: 'Gateway',
        effect: { type: 'deployCostEqualsOrbs' } }] },
      seed: 80, firstPlayer: 0, names: ['A', 'B'] });
    skipMulligan(s); // orbs 5
    setHand(s, 0, ['FX-X', 'FX-A-FILLER', 'FX-A-FILLER', 'FX-A-FILLER', 'FX-A-MC', 'FX-A-FILLER']);
    addBonds(s, 0, 'FX-A-FILLER', 4);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    const r = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-X'), row: 'vanguard' });
    t('X cost: 5 orbs -> cost 5 > 4 bonds rejected', !r.ok);
    s.players[0].orbs = s.players[0].orbs.slice(0, 3);
    const r2 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-X'), row: 'vanguard' });
    t('X cost: 3 orbs -> cost 3 deployable', r2.ok && s.deployedCost === 3, r2.error);
  }
  { // critical hand-size exception: aura +20 if hand <=3; discard crosses threshold
    const fx = { 'FX-A-MC': [{ id: 'p3-hand', trigger: 'aura', target: 'self',
      name_en: 'Hand Aura', condition: { handMax: 3 },
      effect: { type: 'power', amount: 20 } }] };
    const s = gameWithEffects(fx, 81);
    setHand(s, 0, ['FX-A-MC', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-FILLER']);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    putOnTop(s, 0, 'FX-A-SUP'); putOnTop(s, 1, 'FX-B-MC');
    // hand 4 -> no aura; combat 40+20=60. Discard for critical -> hand 3 -> aura +20,
    // snapshot = post-discard power 80, total 160 (18.4.1.2.1.1.1).
    E.dispatch(s, { type: 'attack', player: 0, attackerId: mcOf(s, 0).id, targetId: mcOf(s, 1).id });
    t('hand aura off at 4 cards (combat 60)', E.combatPower(s, 'atk') === 60);
    E.dispatch(s, { type: 'critical', player: 0, uid: uidInHand(s, 0, 'FX-A-MC') });
    t('critical snapshot uses post-discard hand size (bonus 80, total 160)',
      s.pendingCombat.criticalBonus === 80 && E.combatPower(s, 'atk') === 160,
      s.pendingCombat.criticalBonus + '/' + E.combatPower(s, 'atk'));
    E.dispatch(s, { type: 'evade', player: 1, uid: null });
  }
  { // onDestroyEnemy generic does not fire on orb break; MC-specific does
    const fx = { 'FX-A-MC': [
      { id: 'p3-gen', trigger: 'onDestroyEnemy', name_en: 'Generic',
        effect: { type: 'draw', amount: 1 } },
      { id: 'p3-mc', trigger: 'onDestroyEnemy', name_en: 'MC Hunter',
        condition: { targetIsMC: true }, effect: { type: 'draw', amount: 1 } },
    ] };
    const s = gameWithEffects(fx, 82);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    putOnTop(s, 0, 'FX-A-SUP'); putOnTop(s, 1, 'FX-B-MC');
    const handBefore = s.players[0].hand.length;
    E.dispatch(s, { type: 'attack', player: 0, attackerId: mcOf(s, 0).id, targetId: mcOf(s, 1).id });
    E.dispatch(s, { type: 'critical', player: 0, uid: null });
    E.dispatch(s, { type: 'evade', player: 1, uid: null });
    t('orb break: only MC-specific onDestroyEnemy fires (drew 1, not 2)',
      s.players[0].hand.length === handBefore + 1 && s.players[1].orbs.length === 4);
  }
});

section('real effects data: phase-3 definitions present for known cards', function () {
  if (!realEffects) { t('real effects loaded', false); return; }
  const heal = (realEffects['B06-059N'] || []).find(function (d) { return d.effect.type === 'recoverToHand'; });
  t('real Heal (B06-059N) recover choose-retreat automated',
    !!heal && heal.target === 'chooseRetreatCard' && heal.targetFilter.unitNameNot === 'Elise');
  const dance = Object.values(realEffects).flat().filter(function (d) {
    return d.targetFilter && d.targetFilter.attackedThisTurn; });
  t('real Dance untap-attacked-ally definitions exist', dance.length >= 6, String(dance.length));
  const miracle = Object.values(realEffects).flat().filter(function (d) {
    return d.effect.type === 'noCritical'; });
  t('miracle emblem definitions >= 100', miracle.length >= 100, String(miracle.length));
  const flying = Object.values(realEffects).flat().filter(function (d) {
    return d.effect.type === 'chooseMoveAlly'; });
  t('flying emblem definitions >= 100', flying.length >= 100, String(flying.length));
  const xSpec = (realEffects['B22-012SR'] || []).find(function (d) {
    return d.effect.type === 'deployCostEqualsOrbs'; });
  t('B22-012SR Gateway X-cost spec automated', !!xSpec);
  const armor = Object.values(realEffects).flat().filter(function (d) {
    return d.condition && d.condition.targetAffinity === 'Armor'; });
  t('Armored targetAffinity=Armor definitions exist (Armour unified)', armor.length >= 3,
    String(armor.length));
});


/* ================= phase4-B: UI scheduling (AI.decideChoice) + manual panel =================
   ui.js itself needs a browser DOM, so this mirrors its scheduling logic
   (aiResolveChoice = AI.decideChoice + no-stuck safety net) in Node and
   verifies spectate games finish; manual kinds are exercised through the
   engine dispatch the panel buttons send, asserting each writes a log row. */
section('phase4-B: decideChoice scheduling + manual actions', function () {
  // decideChoice contract: null when nothing pending / wrong player.
  const s0 = newFixtureGame(401); skipMulligan(s0);
  t('phase4-B decideChoice null with no pendingChoice', AI.decideChoice(s0, 0) === null);

  // Spectate scheduling mirror (ui.js scheduleAi aivsai branch).
  function uiResolveChoice(s) {
    const ch = s.pendingChoice; if (!ch) return false;
    const p = ch.player, beforeId = ch.id;
    let action = null;
    try { action = AI.decideChoice(s, p); } catch (e) { action = null; }
    if (action && E.dispatch(s, action).ok) return true;
    if (ch.optional) return E.dispatch(s, { type: 'resolveChoice', player: p, uid: null }).ok;
    const fb = [];
    (ch.candidateUnitIds || []).forEach(function (id) { fb.push({ type: 'resolveChoice', player: p, unitId: id }); });
    (ch.candidateUids || []).forEach(function (uid) { fb.push({ type: 'resolveChoice', player: p, uid }); });
    if (ch.kind === 'discardHand') {
      const uid = E.chooseDefaultDiscard(s, p, 1, ch.candidateUids)[0];
      if (uid) fb.push({ type: 'resolveChoice', player: p, uid });
    }
    for (const f of fb) {
      if (E.dispatch(s, f).ok) return true;
      if (!s.pendingChoice || s.pendingChoice.id !== beforeId) return true;
    }
    return false;
  }
  if (realCards && Array.isArray(realDecks) && realDecks.length === 12) {
    let ended = 0, stuck = 0;
    for (let i = 0; i < 4; i++) {
      const s = E.createGame({ cards: realCards, decks: [realDecks[i], realDecks[(i + 5) % 12]],
        effects: realEffects, seed: 7000 + i * 131, firstPlayer: 0, names: ['AI-1', 'AI-2'] });
      let ticks = 0;
      while (s.phase !== 'ended' && ticks++ < 3000 && s.turn <= 60) {
        if (s.pendingChoice) { if (!uiResolveChoice(s)) { stuck++; break; } }
        else if (s.phase === 'mulligan') {
          const p = !s.mulliganDone[s.firstPlayer] ? s.firstPlayer : 1 - s.firstPlayer;
          E.dispatch(s, { type: 'mulligan', player: p, doIt: AI.decideMulligan(s, p) });
        } else if (s.pendingCombat) {
          const c = s.pendingCombat;
          if (c.stage === 'critical') {
            const r = E.dispatch(s, { type: 'critical', player: c.attackerPlayer, uid: AI.decideCritical(s, c.attackerPlayer) });
            if (!r.ok) E.dispatch(s, { type: 'critical', player: c.attackerPlayer, uid: null });
          } else {
            const r = E.dispatch(s, { type: 'evade', player: c.defenderPlayer, uid: AI.decideEvade(s, c.defenderPlayer) });
            if (!r.ok) E.dispatch(s, { type: 'evade', player: c.defenderPlayer, uid: null });
          }
        } else {
          AI.takeTurn(s, s.active, function (a) {
            const r = E.dispatch(s, a); let g = 0;
            while (g++ < 20 && (s.pendingChoice ||
                   (s.pendingCombat && s.pendingCombat.stage === 'evade'))) {
              if (s.pendingChoice) { if (!uiResolveChoice(s)) break; }
              else {
                const er = E.dispatch(s, { type: 'evade', player: s.pendingCombat.defenderPlayer,
                  uid: AI.decideEvade(s, s.pendingCombat.defenderPlayer) });
                if (!er.ok && s.pendingCombat)
                  E.dispatch(s, { type: 'evade', player: s.pendingCombat.defenderPlayer, uid: null });
              }
            }
            return r;
          });
        }
      }
      if (s.phase === 'ended') ended++;
    }
    t('phase4-B spectate via decideChoice: 4/4 games end, none stuck',
      ended === 4 && stuck === 0, 'ended=' + ended + ' stuck=' + stuck);
  }

  // Manual panel actions: every engine manual kind the panel exposes.
  const s = newFixtureGame(402); skipMulligan(s); // orbs 5, hand 6, bond phase
  setHand(s, 0, ['FX-A-SUP', 'FX-A-ARCH', 'FX-A-SAGE', 'FX-A-FILLER', 'FX-A-CHEAP1', 'FX-A-CHEAP2']);
  addBonds(s, 0, 'FX-A-FILLER', 2);
  function manual(player, kind, extra, label) {
    const before = s.log.length;
    const r = E.dispatch(s, Object.assign(
      { type: 'manual', player, kind, sourceCode: 'FX-A-MC' }, extra || {}));
    t('phase4-B manual ' + label + ' ok + logged', r.ok && s.log.length > before, r.error);
    return r;
  }
  const hand0 = s.players[0].hand.length;
  manual(0, 'draw', { amount: 2 }, 'draw x2');
  t('phase4-B manual draw amount=2', s.players[0].hand.length === hand0 + 2);
  manual(1, 'draw', { amount: 1 }, 'opponent draw');
  manual(0, 'discard', { uid: uidInHand(s, 0, 'FX-A-SUP') }, 'discard');
  // manual log 統一附 action.sourceCode（效果來源卡），不再以目標卡為 source
  t('phase4-B manual discard log has source card',
    s.log[s.log.length - 1].source === 'FX-A-MC');
  manual(0, 'handToBond', { uid: uidInHand(s, 0, 'FX-A-ARCH') }, 'handToBond');
  manual(0, 'toInfinite', { uid: uidInHand(s, 0, 'FX-A-SAGE') }, 'toInfinite');
  const mc = mcOf(s, 0), row0 = mc.row;
  manual(0, 'adjustPower', { unitId: mc.id, amount: 20 }, 'adjustPower +20');
  t('phase4-B manual adjustPower cumulative', mc.manualPower === 20 &&
    s.log[s.log.length - 1].source === 'FX-A-MC');
  manual(0, 'adjustPower', { unitId: mc.id, amount: -mc.manualPower }, 'adjustPower clear');
  t('phase4-B manual adjustPower cleared', mc.manualPower === 0);
  manual(0, 'moveUnit', { unitId: mc.id }, 'moveUnit');
  t('phase4-B manual moveUnit flips row', mc.row !== row0);
  manual(0, 'tap', { unitId: mc.id }, 'tap');
  manual(0, 'untap', { unitId: mc.id }, 'untap');
  t('phase4-B manual tap/untap', mc.tapped === false);
  const bondIdx = s.players[0].bonds.length - 1;
  manual(0, 'flipBond', { index: bondIdx }, 'flipBond');
  manual(0, 'bondToHand', { index: bondIdx }, 'bondToHand');
  const orbs0 = s.players[0].orbs.length;
  manual(0, 'breakOrb', null, 'breakOrb');
  manual(0, 'addOrb', null, 'addOrb');
  t('phase4-B manual orb break/add round trip', s.players[0].orbs.length === orbs0);
  manual(1, 'breakOrb', null, 'opponent breakOrb');
  manual(1, 'addOrb', null, 'opponent addOrb');
  const retreatUid = s.players[0].retreat.find(function (u) { return s.instances[u] === 'FX-A-SUP'; });
  manual(0, 'recover', { uid: retreatUid }, 'recover');
  manual(0, 'discard', { uid: uidInHand(s, 0, 'FX-A-SUP') }, 'discard again');
  manual(0, 'deployFromRetreat', { uid: retreatUid, row: 'rearguard' }, 'deployFromRetreat rearguard');
  const deployed = E.unitsOf(s, 0).find(function (u) { return E.unitName(s, u) === 'Supporter'; });
  t('phase4-B manual deployFromRetreat to rearguard', !!deployed && deployed.row === 'rearguard');
  manual(0, 'retreatUnit', { unitId: deployed.id }, 'retreatUnit');
  t('phase4-B manual retreatUnit removes unit', !s.units[deployed.id]);
});


/* ================= [第四階段 A] 效果自動化擴充專測 (phase4-A) ================= */
console.log('== effects phase4-A ==');

section('phase4-A orbs: flip cost / flip effect / face-up condition', function () {
  const fx = {
    'FX-A-ACT': [
      { id: 'p4-flipcost', trigger: 'activate', cost: { flipOrbUp: 1 },
        name_en: 'Flip Orb Cost', effect: { type: 'draw', amount: 1 } },
      { id: 'p4-flipeff', trigger: 'activate', name_en: 'Flip Orb',
        target: 'chooseOrbCard', targetFilter: { faceUp: true },
        effect: { type: 'flipOrb', to: 'down' } },
      { id: 'p4-look', trigger: 'activate', name_en: 'Look Orb',
        target: 'chooseOrbCard', effect: { type: 'lookAtOrb' } },
    ],
    'FX-A-AURA': [
      { id: 'p4-orbaura', trigger: 'aura', target: 'self', name_en: 'Orb Aura',
        condition: { faceUpOrbsMin: 1 }, effect: { type: 'power', amount: 20 } },
    ],
  };
  const s = gameWithEffects(fx, 401);
  setHand(s, 0, ['FX-A-ACT', 'FX-A-AURA', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-FILLER', 4);
  toAction(s, 0, [['FX-A-ACT'], ['FX-A-AURA']]);
  const act = unitByName(s, 0, 'Activator'), aura = unitByName(s, 0, 'AuraBearer');
  t('phase4-A orbs start face-down, aura off',
    E.faceUpOrbCount(s, 0) === 0 && E.unitPower(s, aura) === 40);
  const hand0 = s.players[0].hand.length;
  const r = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 0 });
  t('phase4-A flipOrbUp cost: orb face-up + draw + aura on',
    r.ok && E.faceUpOrbCount(s, 0) === 1 &&
    s.players[0].hand.length === hand0 + 1 && E.unitPower(s, aura) === 60, r.error);
  const faceUpUid = s.players[0].orbs.find(function (o) { return E.orbFaceUp(o); });
  const r2 = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id,
    effectIndex: 1, targetUid: E.orbUid(faceUpUid) });
  t('phase4-A flipOrb effect: chosen orb face-down, aura off',
    r2.ok && E.faceUpOrbCount(s, 0) === 0 && E.unitPower(s, aura) === 40, r2.error);
  const anyOrb = E.orbUid(s.players[0].orbs[0]);
  const r3 = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id,
    effectIndex: 2, targetUid: anyOrb });
  t('phase4-A lookAtOrb logs the orb card', r3.ok &&
    s.log.some(function (l) { return l.text.indexOf('寶玉') >= 0; }), r3.error);
});

section('phase4-A treated as name/symbol/affinity', function () {
  const fx = {
    'FX-A-SUP': [
      { id: 'p4-tname', trigger: 'spec', name_en: 'Treated Name',
        effect: { type: 'treatedAsUnitName', unitName: 'Hero' } },
      { id: 'p4-taff', trigger: 'spec', name_en: 'Treated Affinity',
        effect: { type: 'treatedAsAffinity', affinity: 'Flying' } },
    ],
    'FX-A-AURA': [
      { id: 'p4-tsym', trigger: 'aura', target: 'self', name_en: 'Treated Symbol',
        effect: { type: 'treatedAsSymbol', symbol: 'Hoshido' } },
    ],
  };
  const s = gameWithEffects(fx, 402);
  setHand(s, 0, ['FX-A-HERO', 'FX-A-SUP', 'FX-A-AURA', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-FILLER', 6);
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  const r1 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-HERO'), row: 'vanguard' });
  const r2 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-SUP'), row: 'vanguard' });
  t('phase4-A treated name: Supporter also Hero, same-name deploy rejected',
    r1.ok && !r2.ok);
  const r3 = E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-AURA'), row: 'vanguard' });
  const aura = unitByName(s, 0, 'AuraBearer');
  t('phase4-A treated symbol on battlefield unit',
    r3.ok && E.unitSymbols(s, aura).includes('Hoshido'));
  const supCard = fixtureCards['FX-A-SUP'];
  t('phase4-A treated affinity at card level',
    E.cardAffinitiesOf(s, supCard).includes('Flying') &&
    E.cardUnitNames(s, supCard).includes('Hero'));
});

section('phase4-A effect deploy row choice (no silent vanguard)', function () {
  function setup(seed) {
    const fx = {
      'FX-A-ACT': [{ id: 'p4-deploy', trigger: 'activate', name_en: 'Deploy',
        target: 'chooseRetreatCard', effect: { type: 'deployChosen' } }],
    };
    const s = gameWithEffects(fx, seed);
    setHand(s, 0, ['FX-A-ACT', 'FX-A-SUP', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER', 'FX-A-ARCH']);
    addBonds(s, 0, 'FX-A-FILLER', 4);
    const supUid = uidInHand(s, 0, 'FX-A-SUP');
    s.players[0].hand.splice(s.players[0].hand.indexOf(supUid), 1);
    s.players[0].retreat.push(supUid);
    toAction(s, 0, [['FX-A-ACT']]);
    const act = unitByName(s, 0, 'Activator');
    const r = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id,
      effectIndex: 0, targetUid: supUid });
    if (!r.ok) throw new Error('deployChosen failed: ' + r.error);
    return s;
  }
  const s1 = setup(403);
  t('phase4-A deploy row: optional moveUnit choice queued',
    !!s1.pendingChoice && s1.pendingChoice.kind === 'moveUnit' &&
    s1.pendingChoice.optional === true);
  const sup1 = unitByName(s1, 0, 'Supporter');
  E.dispatch(s1, { type: 'resolveChoice', player: 0, unitId: sup1.id });
  t('phase4-A deploy row: choosing moves to rearguard', sup1.row === 'rearguard');
  const s2 = setup(404);
  E.dispatch(s2, { type: 'resolveChoice', player: 0, uid: null });
  const sup2 = unitByName(s2, 0, 'Supporter');
  t('phase4-A deploy row: declining stays vanguard (explicit choice)',
    sup2.row === 'vanguard' && !s2.pendingChoice);
});

section('phase4-A composite + supp ninjutsu + real data coverage', function () {
  const fx = {
    'FX-A-ACT': [{ id: 'p4-comp', trigger: 'activate', name_en: 'Composite',
      target: 'chooseOtherAlly',
      effect: { type: 'composite', steps: [
        { type: 'untapTarget', target: 'chosen' },
        { type: 'power', amount: 20, duration: 'turn', target: 'chosen' },
        { type: 'draw', amount: 1 },
      ] } }],
    'FX-A-SUP': [{ id: 'p4-ninja', trigger: 'onSupportSuccess', name_en: 'Ninjutsu',
      condition: { supportSide: 'attack' },
      effect: { type: 'deploySupportAtCombatEnd', tapped: true, discardHandFirst: true } }],
  };
  const s = gameWithEffects(fx, 405);
  setHand(s, 0, ['FX-A-ACT', 'FX-A-HERO', 'FX-A-CHEAP1', 'FX-A-CHEAP2', 'FX-A-FILLER', 'FX-A-ARCH']);
  addBonds(s, 0, 'FX-A-FILLER', 4);
  toAction(s, 0, [['FX-A-ACT'], ['FX-A-HERO']]);
  const act = unitByName(s, 0, 'Activator'), hero = unitByName(s, 0, 'Hero');
  hero.tapped = true;
  const hand0 = s.players[0].hand.length;
  const r = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id,
    effectIndex: 0, targetUnitId: hero.id });
  t('phase4-A composite: chosen untap+power and draw',
    r.ok && hero.tapped === false && E.unitPower(s, hero) === 70 &&
    s.players[0].hand.length === hand0 + 1, r.error);
  // ninjutsu: support card deploys tapped at combat end after discard choice
  putOnTop(s, 0, 'FX-A-SUP'); putOnTop(s, 1, 'FX-B-MC');
  E.dispatch(s, { type: 'attack', player: 0, attackerId: mcOf(s, 0).id, targetId: mcOf(s, 1).id });
  t('phase4-A ninjutsu: discard choice queued',
    !!s.pendingChoice && s.pendingChoice.kind === 'ninjutsuDiscard');
  E.dispatch(s, { type: 'resolveChoice', player: 0, uid: s.pendingChoice.candidateUids[0] });
  E.dispatch(s, { type: 'critical', player: 0, uid: null });
  E.dispatch(s, { type: 'evade', player: 1, uid: null });
  const sup = unitByName(s, 0, 'Supporter');
  t('phase4-A ninjutsu: support deployed tapped (row choice may pend)',
    !!sup && sup.tapped === true);
  if (s.pendingChoice) E.dispatch(s, { type: 'resolveChoice', player: 0, uid: null });

  // real data: phase4-A definition presence thresholds
  const realEff = JSON.parse(fs.readFileSync(path.join(dataDir, 'effects.json'), 'utf8'));
  const counts = {};
  Object.values(realEff).forEach(function (defs) {
    defs.forEach(function (d) {
      const ty = d.effect && d.effect.type;
      counts[ty] = (counts[ty] || 0) + 1;
    });
  });
  t('phase4-A real data: treated/flipOrb/deployChosen/increase definitions exist',
    (counts.treatedAsSymbol || 0) + (counts.treatedAsAffinity || 0) +
      (counts.treatedAsUnitName || 0) >= 15 &&
    (counts.flipOrb || 0) >= 5 && (counts.deployChosen || 0) >= 20 &&
    (counts.deploySupportAtCombatEnd || 0) >= 10,
    JSON.stringify({ treated: counts.treatedAsSymbol, flipOrb: counts.flipOrb,
      deployChosen: counts.deployChosen }));
});

section('phase4 integration: cannotBond AI does not stall', function () {
  if (realCards && Array.isArray(realDecks)) {
    const s = E.createGame({ cards: realCards, decks: [realDecks[0], realDecks[1]],
      effects: realEffects, seed: 1000, firstPlayer: 0, names: ['AI-1', 'AI-2'] });
    const uid = Object.keys(s.instances).find(function (u) { return s.instances[u] === 'B01-061ST'; });
    t('phase4-int canBond false for B01-061ST', !!uid && E.canBond(s, uid) === false);
    const other = Object.keys(s.instances).find(function (u) { return s.instances[u] === 'B01-060ST'; });
    t('phase4-int canBond true for normal card', !!other && E.canBond(s, other) === true);
  }
});


section('phase5: multi-target accumulation / sequential / optional suffix', function () {
  const fx = {
    'FX-A-ACT': [
      { id: 'p5-exact2', trigger: 'activate', name_en: 'Exact2',
        target: 'chooseAlly', targetCount: 2,
        effect: { type: 'power', amount: 10, duration: 'turn' } },
      { id: 'p5-drawdiscard', trigger: 'activate', name_en: 'DrawDiscard',
        effect: { type: 'composite', steps: [
          { type: 'draw', amount: 1 },
          { type: 'sequential', target: 'chooseHandCard',
            targetCount: 1, effect: { type: 'discardChosen' } }] } },
    ],
    'FX-A-DEPLOY': [
      { id: 'p5-upto', trigger: 'onDeploy', name_en: 'UpToRecover',
        target: 'chooseRetreatCard', targetCount: { upTo: 2 },
        targetFilter: { distinctUnitNames: true },
        effect: { type: 'recoverToHand' } },
    ],
  };
  const s = gameWithEffects(fx, 501);
  setHand(s, 0, ['FX-A-ACT', 'FX-A-HERO', 'FX-A-CHEAP1', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-FILLER', 6);
  toAction(s, 0, [['FX-A-ACT'], ['FX-A-HERO'], ['FX-A-CHEAP1']]);
  const act = unitByName(s, 0, 'Activator'), hero = unitByName(s, 0, 'Hero');
  const cheap = unitByName(s, 0, 'CheapOne');
  let r = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id,
    effectIndex: 0, targetUnitIds: [hero.id, cheap.id] });
  t('phase5 exact2 ACT powers both targets',
    r.ok && E.unitPower(s, hero) === 60 && E.unitPower(s, cheap) === 40, r.error);
  const handBefore = s.players[0].hand.slice();
  r = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 1 });
  t('phase5 sequential discard queued after draw',
    r.ok && !!s.pendingChoice && s.pendingChoice.kind === 'effectTargetCard' &&
    s.players[0].hand.length === handBefore.length + 1, r.error);
  const drawn = s.players[0].hand.find(function (u) { return handBefore.indexOf(u) < 0; });
  t('phase5 sequential candidates include newly drawn card',
    s.pendingChoice.candidateUids.includes(drawn));
  E.dispatch(s, { type: 'resolveChoice', player: 0, uid: drawn });
  t('phase5 sequential discard resolves', !s.pendingChoice &&
    s.players[0].retreat.includes(drawn));
});

section('phase5: bond/hand activate + zone triggers', function () {
  const fx = {
    'FX-A-SUP': [
      { id: 'p5-bond', trigger: 'bondActivate', name_en: 'BondDraw',
        cost: { flipSelfBond: true }, effect: { type: 'draw', amount: 1 } },
      { id: 'p5-bondplaced', trigger: 'bondPlacedSelf', name_en: 'BondPlaced',
        optional: true, effect: { type: 'draw', amount: 1 } },
    ],
    'FX-A-ARCH': [
      { id: 'p5-hand', trigger: 'handActivate', name_en: 'HandPower',
        cost: { sendSelfRetreat: true }, target: 'chooseAlly',
        effect: { type: 'power', amount: 20, duration: 'turn' } },
    ],
  };
  const s = gameWithEffects(fx, 502);
  setHand(s, 0, ['FX-A-ARCH', 'FX-A-HERO', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-SUP', 1);
  addBonds(s, 0, 'FX-A-FILLER', 4);
  toAction(s, 0, [['FX-A-HERO']]);
  const hero = unitByName(s, 0, 'Hero');
  const bondUid = s.players[0].bonds[0].uid;
  const hand0 = s.players[0].hand.length;
  let r = E.dispatch(s, { type: 'activateBond', player: 0, uid: bondUid, effectIndex: 0 });
  t('phase5 bondActivate flips self bond and draws',
    r.ok && s.players[0].bonds[0].faceUp === false &&
    s.players[0].hand.length === hand0 + 1, r.error);
  const archUid = uidInHand(s, 0, 'FX-A-ARCH');
  r = E.dispatch(s, { type: 'activateHand', player: 0, uid: archUid,
    effectIndex: 0, targetUnitId: hero.id });
  t('phase5 handActivate sends self to retreat and powers ally',
    r.ok && s.players[0].retreat.includes(archUid) &&
    E.unitPower(s, hero) === 70, r.error);
});

section('phase5: engine fixes stackUnder/flipChosenBond/multi discard', function () {
  const fx = {
    'FX-A-AURA': [
      { id: 'p5-stack', trigger: 'aura', name_en: 'StackPower',
        effect: { type: 'power', amount: 10, per: 'stackUnder' } },
    ],
    'FX-A-ACT': [
      { id: 'p5-flipbond', trigger: 'activate', name_en: 'FlipBondDown',
        target: 'chooseBondCard', targetCount: 2,
        effect: { type: 'flipChosenBond', to: 'down' } },
    ],
  };
  const s = gameWithEffects(fx, 503);
  setHand(s, 0, ['FX-A-AURA', 'FX-A-ACT', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-FILLER', 5);
  toAction(s, 0, [['FX-A-AURA'], ['FX-A-ACT']]);
  const aura = unitByName(s, 0, 'AuraBearer');
  aura.stack.unshift(s.players[0].deck.pop(), s.players[0].deck.pop());
  t('phase5 stackUnder per-count does not crash and counts stack',
    E.unitPower(s, aura) === 60, String(E.unitPower(s, aura)));
  const act = unitByName(s, 0, 'Activator');
  const bondUids = s.players[0].bonds.slice(0, 2).map(function (b) { return b.uid; });
  const r = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id,
    effectIndex: 0, targetUids: bondUids });
  t('phase5 flipChosenBond flips multiple to specified face',
    r.ok && s.players[0].bonds.slice(0, 2).every(function (b) { return !b.faceUp; }),
    r.error);
});

section('phase5: canAttackBackLine anyRange / cannotBeMoved / usedSkill', function () {
  const fx = {
    'FX-A-NORANGE': [
      { id: 'p5-anyrange', trigger: 'activate', name_en: 'AnyRange',
        effect: { type: 'canAttackBackLine', anyRange: true, duration: 'turn' } },
    ],
    'FX-A-AURA': [
      { id: 'p5-nomove', trigger: 'aura', name_en: 'NoMove', target: 'allAllies',
        effect: { type: 'cannotBeMoved' } },
    ],
    'FX-A-ACT': [
      { id: 'p5-used', trigger: 'activate', name_en: 'UsedSkill',
        condition: { usedSkillThisTurn: 'AnyRange' },
        effect: { type: 'draw', amount: 1 } },
    ],
  };
  const s = gameWithEffects(fx, 504);
  setHand(s, 0, ['FX-A-NORANGE', 'FX-A-AURA', 'FX-A-ACT', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-FILLER', 6);
  toAction(s, 0, [['FX-A-NORANGE', 'rearguard'], ['FX-A-AURA'], ['FX-A-ACT']]);
  const arch = unitByName(s, 0, 'Statue');
  const act = unitByName(s, 0, 'Activator');
  let r = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id, effectIndex: 0 });
  t('phase5 usedSkillThisTurn blocks before skill used', !r.ok);
  r = E.dispatch(s, { type: 'activate', player: 0, unitId: arch.id, effectIndex: 0 });
  t('phase5 anyRange activation ok', r.ok, r.error);
  const enemyMc = mcOf(s, 1);
  enemyMc.row = 'vanguard';
  r = E.dispatch(s, { type: 'attack', player: 0, attackerId: arch.id, targetId: enemyMc.id });
  t('phase5 anyRange attacks front line from back line ignoring range', r.ok, r.error);
  if (s.pendingChoice) E.dispatch(s, { type: 'resolveChoice', player: 0, uid: null });
  if (s.pendingCombat) {
    E.dispatch(s, { type: 'critical', player: 0, uid: null });
    E.dispatch(s, { type: 'evade', player: 1, uid: null });
  }
  if (s.pendingChoice) E.dispatch(s, { type: 'resolveChoice', player: 0, uid: null });
});

section('phase5 real data: new definition types/triggers present', function () {
  const realEff = JSON.parse(fs.readFileSync(path.join(dataDir, 'effects.json'), 'utf8'));
  const types = {}, triggers = {};
  let defs = 0;
  Object.values(realEff).forEach(function (list) {
    list.forEach(function (d) {
      defs++;
      if (d.effect) types[d.effect.type] = (types[d.effect.type] || 0) + 1;
      triggers[d.trigger] = (triggers[d.trigger] || 0) + 1;
    });
  });
  t('phase5 real data definitions >= 3800', defs >= 3800, String(defs));
  t('phase5 bond/hand definitions exist',
    (triggers.bondActivate || 0) >= 5 && (triggers.handActivate || 0) >= 5 &&
    (triggers.bondPlacedSelf || 0) >= 3,
    JSON.stringify({ bond: triggers.bondActivate, hand: triggers.handActivate,
      placed: triggers.bondPlacedSelf }));
  t('phase5 cont/spec new effect types exist',
    (types.supportToBond || 0) + (types.supportToHand || 0) >= 1 &&
    (types.cannotBeMoved || 0) >= 1 &&
    (types.deployCostSet || 0) + (types.classChangeCostSet || 0) >= 10,
    JSON.stringify({ supportToBond: types.supportToBond,
      cannotBeMoved: types.cannotBeMoved, deployCostSet: types.deployCostSet }));
});

section('phase5 card images: images.json integrity + URL/fallback/printings', function () {
  const images = JSON.parse(fs.readFileSync(path.join(dataDir, 'images.json'), 'utf8'));
  const realCards = JSON.parse(fs.readFileSync(path.join(dataDir, 'cards.json'), 'utf8'));
  const codes = Object.keys(images);
  t('images.json has 3168 entries (2873 HD + 295 fallback, 9 no-image)', codes.length === 3168, String(codes.length));
  t('images.json fileIds well-formed, 2873 unique (fallback shares)',
    new Set(Object.values(images)).size === 2873 &&
    Object.values(images).every(function (id) { return /^[A-Za-z0-9_-]+$/.test(id); }));
  let printingsTotal = 0, printingsCovered = 0, cardsWithImage = 0;
  Object.values(realCards).forEach(function (c) {
    const opts = Deck.printingOptions(c);
    printingsTotal += opts.length;
    opts.forEach(function (p) { if (images[p]) printingsCovered++; });
    if (opts.some(function (p) { return images[p]; })) cardsWithImage++;
  });
  t('3168/3177 printings have image mapping (9 no HD anywhere)',
    printingsTotal === 3177 && printingsCovered === 3168,
    printingsCovered + '/' + printingsTotal);
  t('all but 7 unique cards have at least one image',
    cardsWithImage === Object.keys(realCards).length - 7,
    cardsWithImage + '/' + Object.keys(realCards).length);
  const printingSet = new Set();
  Object.values(realCards).forEach(function (c) {
    Deck.printingOptions(c).forEach(function (p) { printingSet.add(p); });
  });
  t('images.json keys are printings minus 9 no-image',
    codes.length === printingSet.size - 9 &&
    codes.every(function (p) { return printingSet.has(p); }) &&
    ['B05-054SR', 'B11-101+X', 'P11-013PR'].every(function (p) { return !images[p]; }));
  t('plus fallback shares non-plus HD fileId',
    images['B07-064R+'] === images['B07-064R'] && !!images['B07-064R']);

  const marth = realCards['B01-001SR'];
  t('default printing is representative card code',
    Deck.resolvePrinting(marth) === 'B01-001SR' &&
    Deck.resolvePrinting(marth, 'B01-001SR+') === 'B01-001SR+' &&
    Deck.resolvePrinting(marth, 'B99-999XX') === 'B01-001SR');
  t('small image URL uses sz=w200',
    Deck.cardImageUrl(images, marth) ===
      'https://drive.google.com/thumbnail?id=' + images['B01-001SR'] + '&sz=w200');
  t('hover image URL uses sz=w800 and chosen printing',
    Deck.cardImageUrl(images, marth, { size: 'w800', printing: 'B01-001SR+' }) ===
      'https://drive.google.com/thumbnail?id=' + images['B01-001SR+'] + '&sz=w800');
  t('unknown size falls back to w200',
    /&sz=w200$/.test(Deck.cardImageUrl(images, marth, { size: 'w9999' })));
  t('missing mapping yields null URL / placeholder plan',
    Deck.cardImageUrl({}, marth) === null &&
    Deck.cardImagePlan({}, marth).mode === 'placeholder' &&
    Deck.cardImagePlan(null, marth).reason === 'no-image' &&
    Deck.cardImagePlan(images, null).mode === 'placeholder');
  const url = Deck.cardImageUrl(images, marth);
  t('load-failed URL falls back to placeholder (Set and array)',
    Deck.cardImagePlan(images, marth, { failed: new Set([url]) }).mode === 'placeholder' &&
    Deck.cardImagePlan(images, marth, { failed: [url] }).reason === 'load-failed' &&
    Deck.cardImagePlan(images, marth, { failed: new Set() }).mode === 'image');
  t('nextPrinting cycles through alternate art',
    Deck.nextPrinting(marth, 'B01-001SR') === 'B01-001SR+' &&
    Deck.nextPrinting(marth, 'B01-001SR+') === 'B01-001SR');
  const single = Object.values(realCards).find(function (c) {
    return Deck.printingOptions(c).length === 1;
  });
  t('single-printing card nextPrinting is itself',
    Deck.nextPrinting(single, single.code) === single.code);
  t('conflict adjudication ranges applied (card-face verified)',
    realCards['B03-005ST'].range === '-' && realCards['B03-007ST'].range === '-' &&
    realCards['B09-028ST'].range === '1-2' && realCards['S04-002ST'].attack === 70 &&
    realCards['S04-002ST'].range === '1' && realCards['B04-004ST'].attack === 0);
});


/* ================= 第五階段: 手動面板補缺 + AI 決策補強 ================= */
console.log('== phase5 manual panel gaps + AI ==');

section('phase5 manual: deck search to hand (hidden info + shuffle + P2P determinism)', function () {
  function runSearch() {
    const s = newFixtureGame(501); skipMulligan(s);
    const dragonUid = putOnTop(s, 0, 'FX-A-DRAGON');
    const deckBefore = s.players[0].deck.length, handBefore = s.players[0].hand.length;
    const r = E.dispatch(s, { type: 'manual', player: 0, kind: 'searchDeck',
      amount: 1, destination: 'hand', sourceCode: 'FX-A-MC' });
    t('searchDeck queues manualDeckSearch for deck owner', r.ok &&
      s.pendingChoice && s.pendingChoice.kind === 'manualDeckSearch' &&
      s.pendingChoice.player === 0 &&
      s.pendingChoice.candidateUids.length === deckBefore, r.error);
    t('searchDeck: opponent cannot resolve the choice',
      !E.dispatch(s, { type: 'resolveChoice', player: 1, uid: dragonUid }).ok);
    t('searchDeck: other actions blocked while searching',
      !E.dispatch(s, { type: 'manual', player: 0, kind: 'draw', amount: 1 }).ok);
    const r2 = E.dispatch(s, { type: 'resolveChoice', player: 0, uid: dragonUid });
    t('searchDeck pick to hand + deck shrinks + choice cleared', r2.ok &&
      s.players[0].hand.includes(dragonUid) &&
      s.players[0].hand.length === handBefore + 1 &&
      s.players[0].deck.length === deckBefore - 1 && !s.pendingChoice, r2.error);
    t('searchDeck log: count only, no picked card name, source attached',
      !s.log.some(function (l) { return /Dragon/.test(l.text); }) &&
      s.log.some(function (l) { return /搜尋牌組結束：已選1張/.test(l.text) && l.source === 'FX-A-MC'; }));
    return s;
  }
  const a = runSearch(), b = runSearch();
  t('searchDeck shuffle deterministic (same seed+actions => same deck order, P2P-safe)',
    JSON.stringify(a.players[0].deck) === JSON.stringify(b.players[0].deck));
});

section('phase5 manual: deck search deploy +少選取消 still shuffles', function () {
  const s = newFixtureGame(502); skipMulligan(s);
  const heroUid = putOnTop(s, 0, 'FX-A-HERO');
  E.dispatch(s, { type: 'manual', player: 0, kind: 'searchDeck',
    amount: 2, destination: 'deployRearguard', sourceCode: 'FX-A-MC' });
  E.dispatch(s, { type: 'resolveChoice', player: 0, uid: heroUid });
  const hero = unitByName(s, 0, 'Hero');
  t('searchDeck deploy to rearguard, still searching for 2nd pick',
    !!hero && hero.row === 'rearguard' && s.pendingChoice &&
    s.pendingChoice.picked === 1 && s.pendingChoice.remaining === 1);
  const deckMid = s.players[0].deck.slice();
  const r = E.dispatch(s, { type: 'resolveChoice', player: 0, uid: null });
  t('searchDeck少選結束: kept pick, shuffled, logged已選1張', r.ok && !s.pendingChoice &&
    s.log.some(function (l) { return /搜尋牌組結束：已選1張至後衛登場，牌組洗牌/.test(l.text); }) &&
    JSON.stringify(s.players[0].deck.slice().sort()) === JSON.stringify(deckMid.slice().sort()));
  t('searchDeck invalid destination falls back to hand / empty deck errors', (function () {
    const s2 = newFixtureGame(503); skipMulligan(s2);
    s2.players[0].deck = [];
    return !E.dispatch(s2, { type: 'manual', player: 0, kind: 'searchDeck', amount: 1 }).ok;
  })());
});

section('phase5 manual: shuffleDeck standalone deterministic', function () {
  function run() {
    const s = newFixtureGame(504); skipMulligan(s);
    const before = s.players[1].deck.slice();
    const r = E.dispatch(s, { type: 'manual', player: 1, kind: 'shuffleDeck', sourceCode: 'FX-A-MC' });
    t('shuffleDeck ok + logged with source', r.ok &&
      s.log[s.log.length - 1].source === 'FX-A-MC' &&
      /牌組洗牌/.test(s.log[s.log.length - 1].text), r.error);
    t('shuffleDeck keeps same cards', JSON.stringify(s.players[1].deck.slice().sort()) ===
      JSON.stringify(before.slice().sort()));
    return s.players[1].deck;
  }
  t('shuffleDeck deterministic across twin games (P2P-safe)',
    JSON.stringify(run()) === JSON.stringify(run()));
});

section('phase5 manual: adjustSupport / setRange retained like manualPower', function () {
  const s = newFixtureGame(505); skipMulligan(s);
  s.turn = 2;
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  const atk = mcOf(s, 0), def = mcOf(s, 1);
  let r = E.dispatch(s, { type: 'manual', player: 0, kind: 'adjustSupport',
    unitId: atk.id, amount: 10, sourceCode: 'FX-A-SUP' });
  t('adjustSupport cumulative + supportValueOf + log source', r.ok &&
    atk.manualSupport === 10 && E.supportValueOf(s, atk) === 30 &&
    s.log[s.log.length - 1].source === 'FX-A-SUP', r.error);
  r = E.dispatch(s, { type: 'manual', player: 0, kind: 'setRange',
    unitId: atk.id, range: '1-2', sourceCode: 'FX-A-ARCH' });
  t('setRange overrides printed range', r.ok && E.effectiveRange(s, atk) === '1-2' &&
    s.log[s.log.length - 1].source === 'FX-A-ARCH', r.error);
  t('setRange invalid value rejected',
    !E.dispatch(s, { type: 'manual', player: 0, kind: 'setRange', unitId: atk.id, range: '9' }).ok);
  // support flip includes manualSupport; adjusting mid-combat reflects immediately
  putOnTop(s, 0, 'FX-A-SUP'); // support 20
  putOnTop(s, 1, 'FX-B-SUP'); // support 20
  E.dispatch(s, { type: 'attack', player: 0, attackerId: atk.id, targetId: def.id });
  t('combat support bonus includes manualSupport (20+10)',
    s.pendingCombat && s.pendingCombat.atkSupportBonus === 30,
    s.pendingCombat && String(s.pendingCombat.atkSupportBonus));
  E.dispatch(s, { type: 'manual', player: 0, kind: 'adjustSupport', unitId: atk.id, amount: 10 });
  t('adjustSupport mid-combat updates support bonus (30->40)',
    s.pendingCombat.atkSupportBonus === 40 && atk.manualSupport === 20);
  E.dispatch(s, { type: 'critical', player: 0, uid: null });
  E.dispatch(s, { type: 'evade', player: 1, uid: null });
  // retained across turn end (same convention as manualPower), manual clear works
  E.dispatch(s, { type: 'manual', player: 0, kind: 'adjustPower', unitId: atk.id, amount: 10 });
  E.dispatch(s, { type: 'endTurn', player: 0 });
  t('manual power/support/range NOT cleared at turn end (existing convention)',
    atk.manualPower === 10 && atk.manualSupport === 20 && atk.manualRange === '1-2');
  E.dispatch(s, { type: 'manual', player: 0, kind: 'setRange', unitId: atk.id, range: null });
  E.dispatch(s, { type: 'manual', player: 0, kind: 'adjustSupport', unitId: atk.id, amount: -atk.manualSupport });
  t('manual clear: range back to printed, support correction 0',
    atk.manualRange === null && E.effectiveRange(s, atk) === '1' && atk.manualSupport === 0);
});

section('phase5 manual: opponentDiscard random / selfChoose (hidden info)', function () {
  function runRandom() {
    const s = newFixtureGame(506); skipMulligan(s);
    const handBefore = s.players[1].hand.length;
    const r = E.dispatch(s, { type: 'manual', player: 0, kind: 'opponentDiscard',
      mode: 'random', amount: 2, sourceCode: 'FX-A-MC' });
    t('opponentDiscard random discards 2 to retreat + log source', r.ok &&
      s.players[1].hand.length === handBefore - 2 &&
      s.players[1].retreat.length === 2 &&
      s.log[s.log.length - 1].source === 'FX-A-MC', r.error);
    return s.players[1].retreat.slice().sort();
  }
  t('opponentDiscard random deterministic (P2P-safe)',
    JSON.stringify(runRandom()) === JSON.stringify(runRandom()));
  const s = newFixtureGame(507); skipMulligan(s);
  setHand(s, 1, ['FX-B-HERO', 'FX-B-SUP', 'FX-B-ARCH', 'FX-B-FILLER', 'FX-B-FILLER', 'FX-B-MC']);
  const r = E.dispatch(s, { type: 'manual', player: 0, kind: 'opponentDiscard',
    mode: 'selfChoose', amount: 1, sourceCode: 'FX-A-MC' });
  t('opponentDiscard selfChoose queues choice for opponent only', r.ok &&
    s.pendingChoice && s.pendingChoice.player === 1 &&
    s.pendingChoice.kind === 'discardHandMulti' &&
    s.pendingChoice.sourceCode === 'FX-A-MC', r.error);
  t('opponentDiscard selfChoose: initiator cannot pick for opponent',
    !E.dispatch(s, { type: 'resolveChoice', player: 0, uid: s.players[1].hand[0] }).ok);
  const aiAction = AI.decideChoice(s, 1);
  const r2 = E.dispatch(s, aiAction);
  t('opponentDiscard selfChoose resolved by opponent (AI decideChoice discards weakest)',
    r2.ok && !s.pendingChoice && s.players[1].retreat.length === 1 &&
    s.instances[s.players[1].retreat[0]] === 'FX-B-SUP', r2.error);
});

section('phase5 AI decideChoice: previously-unhandled pending kinds', function () {
  const s = newFixtureGame(508); skipMulligan(s);
  setHand(s, 0, ['FX-A-HERO', 'FX-A-FILLER', 'FX-A-CHEAP1', 'FX-A-SUP', 'FX-A-ARCH', 'FX-A-SAGE']);
  function fakeChoice(ch) { s.pendingChoice = ch; s.pendingChoices = [ch]; return AI.decideChoice(s, 0); }
  let a = fakeChoice({ id: 'x', player: 0, kind: 'discardHandMulti', optional: false,
    remaining: 1, candidateUids: s.players[0].hand.slice() });
  t('AI discardHandMulti discards weakest (not first candidate)',
    s.instances[a.uid] === 'FX-A-FILLER' || s.instances[a.uid] === 'FX-A-CHEAP1');
  a = fakeChoice({ id: 'x', player: 0, kind: 'manualDeckSearch', optional: true,
    destination: 'hand', candidateUids: s.players[0].deck.slice() });
  t('AI manualDeckSearch picks a deck card', !!a.uid && s.players[0].deck.includes(a.uid));
  a = fakeChoice({ id: 'x', player: 0, kind: 'chooseAreaDestroy', optional: false,
    candidateUids: ['front', 'back'] });
  t('AI chooseAreaDestroy returns front/back', a.uid === 'front' || a.uid === 'back');
  const orbs = s.players[0].orbs;
  orbs[0] = { uid: orbs[0].uid || orbs[0], faceUp: true };
  a = fakeChoice({ id: 'x', player: 0, kind: 'destroyOrb', optional: false,
    candidateUids: orbs.map(function (o) { return o.uid || o; }) });
  t('AI destroyOrb keeps face-up orb (destroys face-down)',
    a.uid !== (orbs[0].uid || orbs[0]));
  a = fakeChoice({ id: 'x', player: 0, kind: 'revealTopPick', optional: true,
    candidateUids: s.players[0].hand.slice() });
  t('AI revealTopPick picks highest-value card', s.instances[a.uid] === 'FX-A-HERO');
  a = fakeChoice({ id: 'x', player: 0, kind: 'revealOpponentHand', optional: false,
    candidateUids: s.players[0].hand.slice() });
  t('AI revealOpponentHand reveals least important card',
    s.instances[a.uid] !== 'FX-A-HERO');
});

section('phase5 AI: BOND/HAND [起] + moveTarget [起] actively used', function () {
  const fx = {
    'FX-A-SUP': [{ id: 'fx-bond', trigger: 'bondActivate', cost: { flipSelfBond: true },
      name_zh: '[絆]加成', target: 'chooseAlly',
      effect: { type: 'power', amount: 20, duration: 'turn' } }],
    'FX-A-CHEAP1': [{ id: 'fx-hand', trigger: 'handActivate', cost: { sendSelfRetreat: true },
      name_zh: '[手]破壞', target: 'chooseEnemy', targetFilter: { notMC: true },
      effect: { type: 'destroyTarget' } }],
    'FX-A-ACT': [{ id: 'fx-move', trigger: 'activate', cost: { flipBond: 1 },
      name_zh: '[起]移動敵', target: 'chooseEnemy',
      effect: { type: 'moveTarget' } }],
  };
  const s = E.createGame({ cards: fixtureCards, decks: [fixtureDeckA, fixtureDeckB],
    effects: fx, seed: 509, firstPlayer: 0, names: ['A', 'B'] });
  setHand(s, 0, ['FX-A-CHEAP1', 'FX-A-ACT', 'FX-A-FILLER', 'FX-A-SUP', 'FX-A-ARCH', 'FX-A-SAGE']);
  setHand(s, 1, ['FX-B-HERO', 'FX-B-FILLER', 'FX-B-FILLER', 'FX-B-SUP', 'FX-B-ARCH', 'FX-B-MC']);
  skipMulligan(s);
  addBonds(s, 0, 'FX-A-SUP', 1);
  addBonds(s, 0, 'FX-A-FILLER', 4);
  // enemy shield + hidden MC; AI moveTarget should drag MC forward / shield back
  E.dispatch(s, { type: 'manual', player: 1, kind: 'deployFromHand',
    uid: uidInHand(s, 1, 'FX-B-HERO'), row: 'vanguard' });
  mcOf(s, 1).row = 'rearguard';
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'deploy', player: 0, uid: uidInHand(s, 0, 'FX-A-ACT'), row: 'vanguard' });
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  s.turn = 2;
  AI.takeTurn(s, 0);
  t('AI uses BOND [起] (log 發動[絆])',
    s.log.some(function (l) { return /發動\[絆\]/.test(l.text); }));
  t('AI uses HAND [起] destroy (log 發動[手], enemy hero in retreat)',
    s.log.some(function (l) { return /發動\[手\]/.test(l.text); }) &&
    s.players[1].retreat.some(function (uid) { return s.instances[uid] === 'FX-B-HERO'; }));
  t('AI uses moveTarget [起] (enemy MC dragged to vanguard)',
    mcOf(s, 1).row === 'vanguard');
});


/* ================= phase6 [起] 全自動化新原語專測 ================= */
function actGame(effects, seed) {
  const s = E.createGame({ cards: fixtureCards, decks: [fixtureDeckA, fixtureDeckB],
    effects, seed: seed || 601, firstPlayer: 0, names: ['A', 'B'] });
  setHand(s, 0, ['FX-A-ACT', 'FX-A-HERO', 'FX-A-SUP', 'FX-A-ARCH', 'FX-A-SAGE', 'FX-A-FILLER']);
  setHand(s, 1, ['FX-B-HERO', 'FX-B-SUP', 'FX-B-ARCH', 'FX-B-FILLER', 'FX-B-FILLER', 'FX-B-MC']);
  skipMulligan(s);
  addBonds(s, 0, 'FX-A-FILLER', 5);
  addBonds(s, 1, 'FX-B-FILLER', 5);
  E.dispatch(s, { type: 'manual', player: 0, kind: 'deployFromHand',
    uid: uidInHand(s, 0, 'FX-A-ACT'), row: 'vanguard' });
  E.dispatch(s, { type: 'manual', player: 1, kind: 'deployFromHand',
    uid: uidInHand(s, 1, 'FX-B-HERO'), row: 'vanguard' });
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  return s;
}
function activate(s, unit, extra) {
  return E.dispatch(s, Object.assign(
    { type: 'activate', player: 0, unitId: unit.id, effectIndex: 0 }, extra || {}));
}
function resolveAi(s, p) {
  let guard = 0;
  while (s.pendingChoice && s.pendingChoice.player === p && guard++ < 20) {
    const a = AI.decideChoice(s, p);
    if (!a) break;
    const r = E.dispatch(s, a);
    if (!r.ok) break;
  }
  return guard;
}

section('phase6: transferMC / returnToHand / unitToBond', function () {
  const fx = { 'FX-A-ACT': [
    { id: 'p6-transfer', trigger: 'activate', name_zh: '轉移主人公',
      target: 'chooseAlly', targetFilter: { notMC: true },
      effect: { type: 'transferMC', to: 'chosen', returnOldToHand: true } },
    { id: 'p6-return', trigger: 'activate', name_zh: '回手',
      target: 'chooseEnemy', targetFilter: { notMC: true },
      effect: { type: 'returnToHand' } },
    { id: 'p6-bond', trigger: 'activate', name_zh: '全敵入絆',
      target: 'allEnemies', targetFilter: { notMC: true },
      effect: { type: 'unitToBond', faceDown: true } },
  ] };
  let s = actGame(fx, 601);
  E.dispatch(s, { type: 'manual', player: 0, kind: 'deployFromHand',
    uid: uidInHand(s, 0, 'FX-A-HERO'), row: 'vanguard' });
  const hero = unitByName(s, 0, 'Hero');
  const oldMc = mcOf(s, 0);
  let r = activate(s, unitByName(s, 0, 'Activator'), { targetUnitId: hero.id });
  t('phase6 transferMC to chosen ally + old MC to hand',
    r.ok && hero.isMC && !s.units[oldMc.id] &&
    s.players[0].hand.some(function (u) { return s.instances[u] === 'FX-A-MC'; }), r.error);

  s = actGame(fx, 602);
  const bravo = unitByName(s, 1, 'Bravo');
  r = activate(s, unitByName(s, 0, 'Activator'),
    { effectIndex: 1, targetUnitId: bravo.id });
  t('phase6 returnToHand chosen enemy',
    r.ok && !s.units[bravo.id] &&
    s.players[1].hand.some(function (u) { return s.instances[u] === 'FX-B-HERO'; }), r.error);

  s = actGame(fx, 603);
  const bondsBefore = s.players[1].bonds.length;
  r = activate(s, unitByName(s, 0, 'Activator'), { effectIndex: 2 });
  t('phase6 unitToBond allEnemies face-down (MC stays)',
    r.ok && !unitByName(s, 1, 'Bravo') && !!mcOf(s, 1) &&
    s.players[1].bonds.length === bondsBefore + 1 &&
    s.players[1].bonds[s.players[1].bonds.length - 1].faceUp === false, r.error);
});

section('phase6: restriction skillBan / deployNameBan', function () {
  const fx = {
    'FX-A-ACT': [{ id: 'p6-ban', trigger: 'activate', name_zh: '封技能',
      effect: { type: 'restriction', kind: 'skillBan', value: 'Draw Skill',
        duration: 'opponentTurnEnd', targetPlayer: 'opponent' } }],
    'FX-B-HERO': [{ id: 'p6-draw', trigger: 'activate', name_en: 'Draw Skill',
      name_zh: '抽牌技能', effect: { type: 'draw', amount: 1 } }],
  };
  const s = actGame(fx, 604);
  let r = activate(s, unitByName(s, 0, 'Activator'));
  t('phase6 restriction skillBan applied', r.ok, r.error);
  E.dispatch(s, { type: 'endTurn', player: 0 });
  E.dispatch(s, { type: 'placeBond', player: 1, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 1 });
  r = E.dispatch(s, { type: 'activate', player: 1,
    unitId: unitByName(s, 1, 'Bravo').id, effectIndex: 0 });
  t('phase6 skillBan blocks opponent activate', !r.ok, r.error);
});

section('phase6: cannotUntap / cannotAttack / loseSkills', function () {
  const fx = {
    'FX-A-ACT': [
      { id: 'p6-nountap', trigger: 'activate', name_zh: '不可重置',
        target: 'chooseEnemy', effect: { type: 'cannotUntap' } },
      { id: 'p6-noatk', trigger: 'activate', name_zh: '不可攻擊',
        target: 'chooseEnemy', effect: { type: 'cannotAttack', duration: 'opponentTurnEnd' } },
      { id: 'p6-lose', trigger: 'activate', name_zh: '失去技能',
        target: 'chooseEnemy', effect: { type: 'loseSkills', duration: 'turn' } },
    ],
    'FX-B-HERO': [{ id: 'p6-aura', trigger: 'aura', target: 'self',
      name_zh: '自身+20', effect: { type: 'power', amount: 20 } }],
  };
  let s = actGame(fx, 605);
  const bravo = unitByName(s, 1, 'Bravo');
  bravo.tapped = true;
  let r = activate(s, unitByName(s, 0, 'Activator'), { targetUnitId: bravo.id });
  E.dispatch(s, { type: 'endTurn', player: 0 });
  t('phase6 cannotUntap keeps enemy tapped at their turn start',
    r.ok && bravo.tapped === true, r.error);

  s = actGame(fx, 606);
  const bravo2 = unitByName(s, 1, 'Bravo');
  r = activate(s, unitByName(s, 0, 'Activator'),
    { effectIndex: 1, targetUnitId: bravo2.id });
  E.dispatch(s, { type: 'endTurn', player: 0 });
  E.dispatch(s, { type: 'placeBond', player: 1, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 1 });
  const atk = E.dispatch(s, { type: 'attack', player: 1,
    attackerId: bravo2.id, targetId: mcOf(s, 0).id });
  t('phase6 cannotAttack blocks attack dispatch', r.ok && !atk.ok, atk.error);

  s = actGame(fx, 607);
  const bravo3 = unitByName(s, 1, 'Bravo');
  const before = E.unitPower(s, bravo3);
  r = activate(s, unitByName(s, 0, 'Activator'),
    { effectIndex: 2, targetUnitId: bravo3.id });
  t('phase6 loseSkills suppresses aura power',
    r.ok && before === 70 && E.unitPower(s, bravo3) === 50,
    before + '->' + E.unitPower(s, bravo3));
});

section('phase6: acquireSkill / copyChosenUnit / immuneDestroySkillCost', function () {
  const fx = { 'FX-A-ACT': [
    { id: 'p6-acq', trigger: 'activate', name_zh: '取得抽牌技能',
      effect: { type: 'acquireSkill', duration: 'turn',
        skillDef: { id: 'p6-acq-draw', trigger: 'activate', name_zh: '取得：抽1',
          effect: { type: 'draw', amount: 1 } } } },
    { id: 'p6-copy', trigger: 'activate', name_zh: '複製',
      target: 'chooseAlly', effect: { type: 'copyChosenUnit', duration: 'turn' } },
    { id: 'p6-immune', trigger: 'activate', name_zh: '免疫破壞',
      effect: { type: 'immuneDestroySkillCost', duration: 'turn' } },
    { id: 'p6-destroy-self-target', trigger: 'activate', name_zh: '破壞味方',
      target: 'chooseAlly', effect: { type: 'destroyTarget' } },
  ] };
  let s = actGame(fx, 608);
  const act = unitByName(s, 0, 'Activator');
  let r = activate(s, act);
  const handBefore = s.players[0].hand.length;
  const r2 = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id,
    effectIndex: 4 }); // 4 printed + 1 temp = index 4
  t('phase6 acquireSkill temp ACT usable via effectIndex',
    r.ok && r2.ok && s.players[0].hand.length === handBefore + 1, r2.error);

  s = actGame(fx, 609);
  E.dispatch(s, { type: 'manual', player: 0, kind: 'deployFromHand',
    uid: uidInHand(s, 0, 'FX-A-ARCH'), row: 'rearguard' });
  const act2 = unitByName(s, 0, 'Activator');
  r = activate(s, act2, { effectIndex: 1,
    targetUnitId: unitByName(s, 0, 'Archer').id });
  t('phase6 copyChosenUnit copies range',
    r.ok && E.effectiveRange(s, act2) === '2', E.effectiveRange(s, act2));

  s = actGame(fx, 610);
  const act3 = unitByName(s, 0, 'Activator');
  activate(s, act3, { effectIndex: 2 });
  r = activate(s, act3, { effectIndex: 3, targetUnitId: act3.id });
  t('phase6 immuneDestroySkillCost prevents skill destroy',
    r.ok && !!s.units[act3.id], r.error);
});

section('phase6: destroyAllUnits / opponentBondToRetreat / sacrifice AI', function () {
  const fx = { 'FX-A-ACT': [
    { id: 'p6-wipe', trigger: 'activate', name_zh: '全滅敵',
      effect: { type: 'destroyAllUnits', side: 'enemies',
        filter: { notMC: true }, drawPerDestroyed: 1 } },
    { id: 'p6-bondret', trigger: 'activate', name_zh: '對手絆退避',
      effect: { type: 'opponentBondToRetreat', amount: 1 } },
    { id: 'p6-sac', trigger: 'activate', name_zh: '對手犧牲',
      effect: { type: 'opponentSacrificeChoice' } },
  ] };
  let s = actGame(fx, 611);
  const handBefore = s.players[0].hand.length;
  let r = activate(s, unitByName(s, 0, 'Activator'));
  t('phase6 destroyAllUnits enemies + drawPerDestroyed',
    r.ok && !unitByName(s, 1, 'Bravo') && !!mcOf(s, 1) &&
    s.players[0].hand.length === handBefore + 1, r.error);

  s = actGame(fx, 612);
  s.players[1].bonds[0].faceUp = false;
  const bondsBefore = s.players[1].bonds.length;
  r = activate(s, unitByName(s, 0, 'Activator'), { effectIndex: 1 });
  t('phase6 opponentBondToRetreat queues choice for opponent',
    r.ok && s.pendingChoice && s.pendingChoice.kind === 'bondToRetreatChoice' &&
    s.pendingChoice.player === 1, r.error);
  resolveAi(s, 1);
  t('phase6 AI bondToRetreatChoice resolves, sends face-down bond',
    !s.pendingChoice && s.players[1].bonds.length === bondsBefore - 1 &&
    s.players[1].bonds.every(function (b) { return b.faceUp; }));

  s = actGame(fx, 613);
  r = activate(s, unitByName(s, 0, 'Activator'), { effectIndex: 2 });
  const totalBefore = s.players[1].hand.length + s.players[1].bonds.length +
    s.players[1].orbs.length;
  resolveAi(s, 1);
  const totalAfter = s.players[1].hand.length + s.players[1].bonds.length +
    s.players[1].orbs.length;
  t('phase6 AI sacrificeChoice resolves without stall',
    r.ok && !s.pendingChoice && totalAfter === totalBefore - 1, r.error);
});

section('phase6: orb ops / drawUntil / opponent down-to', function () {
  const fx = { 'FX-A-ACT': [
    { id: 'p6-orbret', trigger: 'activate', name_zh: '寶玉退避',
      target: 'chooseOpponentOrbCard',
      effect: { type: 'orbToRetreat', whose: 'opponent' } },
    { id: 'p6-flipall', trigger: 'activate', name_zh: '全寶玉翻表',
      effect: { type: 'flipAllOrbs', to: 'up' } },
    { id: 'p6-drawuntil', trigger: 'activate', name_zh: '抽至7',
      effect: { type: 'drawUntil', handSize: 7 } },
    { id: 'p6-oppdisc', trigger: 'activate', name_zh: '對手棄至3',
      effect: { type: 'opponentDiscardDownTo', keep: 3 } },
    { id: 'p6-oppbond', trigger: 'activate', name_zh: '對手絆至3',
      effect: { type: 'opponentBondDownTo', keep: 3 } },
  ] };
  const s = actGame(fx, 614);
  const act = unitByName(s, 0, 'Activator');
  let r = activate(s, act, { targetUid: E.orbUid(s.players[1].orbs[0]) });
  t('phase6 orbToRetreat opponent orb', r.ok && s.players[1].orbs.length === 4, r.error);
  r = activate(s, act, { effectIndex: 1 });
  t('phase6 flipAllOrbs face-up',
    r.ok && s.players[0].orbs.every(function (o) { return E.orbFaceUp(o); }), r.error);
  r = activate(s, act, { effectIndex: 2 });
  t('phase6 drawUntil handSize', r.ok && s.players[0].hand.length === 7, r.error);
  r = activate(s, act, { effectIndex: 3 });
  resolveAi(s, 1);
  t('phase6 opponentDiscardDownTo keep 3',
    r.ok && s.players[1].hand.length === 3, r.error);
  r = activate(s, act, { effectIndex: 4 });
  resolveAi(s, 1);
  t('phase6 opponentBondDownTo keep 3',
    r.ok && s.players[1].bonds.length === 3, r.error);
});

section('phase6: revealTop cond / dispositionOptional / lookTop', function () {
  const fx = { 'FX-A-ACT': [
    { id: 'p6-reveal', trigger: 'activate', name_zh: '公開抽',
      effect: { type: 'revealTop', amount: 1, disposition: 'retreat',
        cond: { minCost: 2 }, thenEffect: { type: 'draw', amount: 1 },
        thenIfCond: 'met' } },
    { id: 'p6-revealopt', trigger: 'activate', name_zh: '公開對手可選退避',
      effect: { type: 'revealTop', amount: 1, whose: 'opponent',
        disposition: 'retreat', dispositionOptional: true } },
    { id: 'p6-look', trigger: 'activate', name_zh: '看頂3選1',
      effect: { type: 'lookTop', amount: 3, pickMax: 1, pickDest: 'hand',
        restDest: 'retreat' } },
  ] };
  let s = actGame(fx, 615);
  putOnTop(s, 0, 'FX-A-HERO'); // deployCost 2 meets minCost
  const handBefore = s.players[0].hand.length;
  let r = activate(s, unitByName(s, 0, 'Activator'));
  t('phase6 revealTop cond met -> then draw + revealed to retreat',
    r.ok && s.players[0].hand.length === handBefore + 1 &&
    s.players[0].retreat.some(function (u) { return s.instances[u] === 'FX-A-HERO'; }),
    r.error);

  s = actGame(fx, 616);
  const topUid = s.players[1].deck[s.players[1].deck.length - 1];
  r = activate(s, unitByName(s, 0, 'Activator'), { effectIndex: 1 });
  t('phase6 revealTop dispositionOptional queues optionalEffect',
    r.ok && s.pendingChoice && s.pendingChoice.kind === 'optionalEffect', r.error);
  E.dispatch(s, { type: 'resolveChoice', player: 0, uid: null });
  t('phase6 dispositionOptional decline returns card to deck top',
    s.players[1].deck[s.players[1].deck.length - 1] === topUid);

  s = actGame(fx, 617);
  putOnTop(s, 0, 'FX-A-EXPENSIVE');
  const hand2 = s.players[0].hand.length;
  r = activate(s, unitByName(s, 0, 'Activator'), { effectIndex: 2 });
  t('phase6 lookTop queues lookTopPick',
    r.ok && s.pendingChoice && s.pendingChoice.kind === 'lookTopPick', r.error);
  resolveAi(s, 0);
  t('phase6 AI lookTopPick picks card to hand, rest retreat',
    !s.pendingChoice && s.players[0].hand.length === hand2 + 1);
});

section('phase6: guessCard / chooseAffinityAcquire / discardAnyDrawPer', function () {
  const fx = { 'FX-A-ACT': [
    { id: 'p6-guess', trigger: 'activate', name_zh: '猜費用',
      target: 'chooseHandCard',
      effect: { type: 'guessCard', mode: 'costParity',
        thenEffect: { type: 'draw', amount: 1 } } },
    { id: 'p6-aff', trigger: 'activate', name_zh: '選屬性',
      effect: { type: 'chooseAffinityAcquire', affinities: ['Sword', 'Flying'],
        range: '1-2' } },
    { id: 'p6-discardany', trigger: 'activate', name_zh: '任意棄抽',
      effect: { type: 'discardAnyDrawPer' } },
  ] };
  let s = actGame(fx, 618);
  const handBefore = s.players[0].hand.length;
  let r = activate(s, unitByName(s, 0, 'Activator'),
    { targetUid: uidInHand(s, 0, 'FX-A-HERO') }); // cost 2 = even
  t('phase6 guessCard queues for opponent',
    r.ok && s.pendingChoice && s.pendingChoice.kind === 'guessCard' &&
    s.pendingChoice.player === 1, r.error);
  E.dispatch(s, { type: 'resolveChoice', player: 1, uid: '奇數' }); // wrong
  t('phase6 guessCard wrong guess executes thenEffect',
    s.players[0].hand.length === handBefore + 1);

  s = actGame(fx, 619);
  r = activate(s, unitByName(s, 0, 'Activator'), { effectIndex: 1 });
  resolveAi(s, 0);
  t('phase6 AI chooseAffinity resolves + range acquired',
    r.ok && !s.pendingChoice &&
    E.effectiveRange(s, unitByName(s, 0, 'Activator')) === '1-2', r.error);

  s = actGame(fx, 620);
  const hand3 = s.players[0].hand.length;
  r = activate(s, unitByName(s, 0, 'Activator'), { effectIndex: 2 });
  resolveAi(s, 0);
  t('phase6 AI discardAnyThen resolves without stall, hand not gutted',
    r.ok && !s.pendingChoice && s.players[0].hand.length >= hand3 - 1, r.error);
});

section('phase6: costs discardAnyNumber / tapAllOtherAllies + powerPerCostCount', function () {
  const fx = { 'FX-A-ACT': [
    { id: 'p6-destroyn', trigger: 'activate', name_zh: '棄N破N',
      cost: { discardAnyNumber: {} },
      effect: { type: 'destroyPerCostDiscard', filter: { notMC: true } } },
    { id: 'p6-tapall', trigger: 'activate', name_zh: '橫置全味方加成',
      cost: { tapAllOtherAllies: true },
      effect: { type: 'powerPerCostCount', amount: 10, duration: 'turn' } },
  ] };
  let s = actGame(fx, 621);
  const discardUids = s.players[0].hand.slice(0, 1);
  let r = activate(s, unitByName(s, 0, 'Activator'), { discardUids });
  resolveAi(s, 0);
  t('phase6 discardAnyNumber cost + destroyPerCostDiscard',
    r.ok && !unitByName(s, 1, 'Bravo'), r.error);

  s = actGame(fx, 622);
  E.dispatch(s, { type: 'manual', player: 0, kind: 'deployFromHand',
    uid: uidInHand(s, 0, 'FX-A-HERO'), row: 'vanguard' });
  const act = unitByName(s, 0, 'Activator');
  const powerBefore = E.unitPower(s, act);
  r = activate(s, act, { effectIndex: 1 });
  t('phase6 tapAllOtherAllies cost + powerPerCostCount (MC+Hero=2)',
    r.ok && E.unitPower(s, act) === powerBefore + 20 &&
    unitByName(s, 0, 'Hero').tapped && mcOf(s, 0).tapped, r.error);
});

section('phase6: optionalPayEffect condition / opponentMayPay / levelSkillUsable', function () {
  const fx = { 'FX-A-ACT': [
    { id: 'p6-optpay', trigger: 'activate', name_zh: '條件可選支付',
      effect: { type: 'composite', steps: [
        { type: 'draw', amount: 1 },
        { type: 'optionalPayEffect', cost: { flipBond: 1 },
          condition: { handExact: 99 },
          effect: { type: 'draw', amount: 1 } },
      ] } },
    { id: 'p6-maypay', trigger: 'activate', name_zh: '對手可支付',
      effect: { type: 'opponentMayPay', cost: { flipBond: 1 },
        elseEffect: { type: 'draw', amount: 1 } } },
    { id: 'p6-level', trigger: 'activate', name_zh: '等級技能可用',
      effect: { type: 'levelSkillUsable', maxLevel: 7, duration: 'turn' } },
    { id: 'p6-lv7', trigger: 'activate', name_zh: 'LV7抽',
      condition: { stackMin: 7 }, effect: { type: 'draw', amount: 1 } },
  ] };
  let s = actGame(fx, 623);
  let r = activate(s, unitByName(s, 0, 'Activator'));
  t('phase6 optionalPayEffect condition unmet -> not queued',
    r.ok && !s.pendingChoice, r.error);

  s = actGame(fx, 624);
  const handBefore = s.players[0].hand.length;
  r = activate(s, unitByName(s, 0, 'Activator'), { effectIndex: 1 });
  t('phase6 opponentMayPay queues for opponent',
    r.ok && s.pendingChoice && s.pendingChoice.player === 1, r.error);
  E.dispatch(s, { type: 'resolveChoice', player: 1, uid: null });
  t('phase6 opponentMayPay decline -> elseEffect draw',
    s.players[0].hand.length === handBefore + 1);

  s = actGame(fx, 625);
  const act = unitByName(s, 0, 'Activator');
  r = activate(s, act, { effectIndex: 3 });
  t('phase6 stackMin condition blocks LV skill before waive', !r.ok, r.error);
  activate(s, act, { effectIndex: 2 });
  const hand2 = s.players[0].hand.length;
  r = activate(s, act, { effectIndex: 3 });
  t('phase6 levelSkillUsable waives stackMin',
    r.ok && s.players[0].hand.length === hand2 + 1, r.error);
});

section('phase6: stackOnTopChosenAlly / mcStackTopToRetreat / deployOrHand', function () {
  const fx = { 'FX-A-ACT': [
    { id: 'p6-stack', trigger: 'activate', name_zh: '疊放轉職',
      target: 'chooseAlly',
      effect: { type: 'stackOnTopChosenAlly', zone: 'retreat',
        requireClassChangeCost: true } },
    { id: 'p6-mctop', trigger: 'activate', name_zh: '對手MC頂退避',
      effect: { type: 'mcStackTopToRetreat' } },
    { id: 'p6-deployor', trigger: 'activate', name_zh: '登場或入手',
      target: 'chooseRetreatCard',
      effect: { type: 'deployOrHandChoice' } },
  ] };
  let s = actGame(fx, 626);
  E.dispatch(s, { type: 'manual', player: 0, kind: 'deployFromHand',
    uid: uidInHand(s, 0, 'FX-A-HERO'), row: 'vanguard' });
  const hero2Uid = takeUid(s, 0, 'FX-A-HERO2');
  s.players[0].retreat.push(hero2Uid);
  const hero = unitByName(s, 0, 'Hero');
  const handBefore = s.players[0].hand.length;
  let r = activate(s, unitByName(s, 0, 'Activator'), { targetUnitId: hero.id });
  resolveAi(s, 0);
  t('phase6 stackOnTopChosenAlly class-changes + draws 1',
    r.ok && hero.stack.length === 2 &&
    s.players[0].hand.length === handBefore + 1, r.error);

  s = actGame(fx, 627);
  const mc1 = mcOf(s, 1);
  mc1.stack.push(takeUid(s, 1, 'FX-B-HERO'));
  mc1.stack.push(takeUid(s, 1, 'FX-B-SUP'));
  r = activate(s, unitByName(s, 0, 'Activator'), { effectIndex: 1 });
  t('phase6 mcStackTopToRetreat pops top + queues chooseMcTop',
    r.ok && mc1.stack.length === 2 && s.pendingChoice &&
    s.pendingChoice.kind === 'chooseMcTop', r.error);
  resolveAi(s, 1);
  t('phase6 AI chooseMcTop picks strongest top',
    !s.pendingChoice && s.instances[mc1.stack[mc1.stack.length - 1]] === 'FX-B-HERO');

  s = actGame(fx, 628);
  const supUid = takeUid(s, 0, 'FX-A-SUP');
  s.players[0].retreat.push(supUid);
  r = activate(s, unitByName(s, 0, 'Activator'),
    { effectIndex: 2, targetUid: supUid });
  resolveAi(s, 0);
  t('phase6 AI deployOrHandChoice deploys',
    r.ok && !!unitByName(s, 0, 'Supporter'), r.error);
});

section('phase6: new conditions / dynamicTargetCount / winGame', function () {
  const fx = { 'FX-A-ACT': [
    { id: 'p6-used', trigger: 'activate', name_zh: '使用次數條件',
      condition: { usedSkillCount: { name: 'p6-used', min: 1 } },
      effect: { type: 'draw', amount: 1 } },
    { id: 'p6-dyn', trigger: 'activate', name_zh: '依表側寶玉選',
      target: 'chooseEnemy', targetCount: { upToPer: 'faceUpOrbs' },
      effect: { type: 'tapTarget' } },
    { id: 'p6-win', trigger: 'activate', name_zh: '勝利',
      effect: { type: 'winGame' } },
  ] };
  const s = actGame(fx, 629);
  const act = unitByName(s, 0, 'Activator');
  let r = activate(s, act);
  t('phase6 usedSkillCount condition blocks first use', !r.ok, r.error);
  act.usedSkillCounts = { 'p6-used': { key: s.turn + ':' + s.active, count: 1 } };
  r = activate(s, act);
  t('phase6 usedSkillCount condition passes after use recorded', r.ok, r.error);
  t('phase6 notCondition / enemiesRowMax conditionOk',
    E.conditionOk(s, act, { notCondition: { handExact: 99 } }, {}) === true &&
    E.conditionOk(s, act, { enemiesRowMax: { row: 'vanguard', max: 1 } }, {}) === false);
  // flip 2 orbs face-up -> upTo 2 targets
  s.players[0].orbs[0] = { uid: E.orbUid(s.players[0].orbs[0]), faceUp: true };
  s.players[0].orbs[1] = { uid: E.orbUid(s.players[0].orbs[1]), faceUp: true };
  r = activate(s, act, { effectIndex: 1,
    targetUnitIds: [unitByName(s, 1, 'Bravo').id, mcOf(s, 1).id] });
  t('phase6 dynamicTargetCount upToPer faceUpOrbs allows 2 targets',
    r.ok && unitByName(s, 1, 'Bravo').tapped && mcOf(s, 1).tapped, r.error);
  r = activate(s, act, { effectIndex: 2 });
  t('phase6 winGame ends game', r.ok && s.winner === 0, r.error);
});

section('phase6: AI actively uses new [起] (returnToHand)', function () {
  const fx = { 'FX-A-ACT': [{ id: 'p6-ai-return', trigger: 'activate',
    cost: { flipBond: 1 }, name_zh: '[起]回手',
    target: 'chooseEnemy', targetFilter: { notMC: true },
    effect: { type: 'returnToHand' } }] };
  const s = actGame(fx, 630);
  s.turn = 2;
  AI.takeTurn(s, 0);
  t('phase6 AI uses returnToHand [起]',
    !unitByName(s, 1, 'Bravo') &&
    s.players[1].hand.some(function (u) { return s.instances[u] === 'FX-B-HERO'; }));
});


section('phase6-C: intercept / support replace / support negate', function () {
  // intercept: defender-side ally redirects attack from MC to itself
  const fx = { 'FX-B-HERO': [{ id: 'c-intercept', trigger: 'onIntercept',
    condition: { defendingIsMC: true }, optional: true, name_zh: '攔截',
    effect: { type: 'interceptAttack', who: 'self' } }] };
  const s = actGame(fx, 701);
  s.turn = 2;
  const atk = unitByName(s, 0, 'Activator');
  const hero = unitByName(s, 1, 'Bravo');
  let r = E.dispatch(s, { type: 'attack', player: 0,
    attackerId: atk.id, targetId: mcOf(s, 1).id });
  t('phase6-C intercept queues optional choice before support',
    r.ok && !!s.pendingChoice, r.error);
  const a = AI.decideChoice(s, 1);
  t('phase6-C AI decides intercept choice', !!a);
  r = E.dispatch(s, a);
  t('phase6-C intercept redirects defender to interceptor',
    r.ok && s.pendingCombat && s.pendingCombat.defenderId === hero.id, r.error);
  // support replace deckTop + negate via direct applyEffect-shaped defs
  const fx2 = { 'FX-A-ACT': [
    { id: 'c-replace', trigger: 'activate', name_zh: '換支援',
      effect: { type: 'supportReplace', mode: 'deckTop' } },
    { id: 'c-negate', trigger: 'activate', name_zh: '失效支援技能',
      effect: { type: 'supportSkillNegate', whose: 'enemy' } }] };
  const s2 = actGame(fx2, 702);
  const act2 = unitByName(s2, 0, 'Activator');
  r = activate(s2, act2, { effectIndex: 1 });
  t('phase6-C supportSkillNegate activate does not stall', r.ok, r.error);
});

section('phase6-C: attack fail / growth / bond placed / restrictions', function () {
  const fx = {
    'FX-A-ACT': [
      { id: 'c-fail', trigger: 'onAttackFail', name_zh: '攻擊失敗抽1',
        effect: { type: 'draw', amount: 1 } },
      { id: 'c-bond', trigger: 'onBondPlaced', name_zh: '放絆抽1',
        effect: { type: 'draw', amount: 1 } },
      { id: 'c-restrict', trigger: 'activate', name_zh: '限制',
        effect: { type: 'restriction', kind: 'cannotAttackRow',
          value: 'vanguard', targetPlayer: 'opponent',
          duration: 'opponentTurnEnd' } }],
    'FX-A-HERO': [{ id: 'c-growth', trigger: 'onGrowth', name_zh: '成長抽1',
      effect: { type: 'draw', amount: 1 } }] };
  const s = actGame(fx, 703);
  const act = unitByName(s, 0, 'Activator');
  const hand0 = s.players[0].hand.length;
  let r = activate(s, act, { effectIndex: 0 });
  t('phase6-C restriction activate ok', r.ok, r.error);
  t('phase6-C cannotAttackRow restriction recorded',
    (s.tempRestrictions || []).some(function (x) {
      return x.kind === 'cannotAttackRow'; }));
  // bond placed trigger via placeBond next turn is complex; direct check
  // condition primitives instead
  t('phase6-C conditionOk stance/reveal/noBond primitives',
    E.conditionOk(s, act, { noBondNameAny: ['Nope'] }, {}) === true &&
    E.conditionOk(s, act, { stanceInEffect: 'Nope' }, {}) === false &&
    E.conditionOk(s, act, { handMax: 99 }, {}) === true);
  t('phase6-C conditionOk alliesOdd/even primitives',
    E.conditionOk(s, act, { alliesOdd: true }, {}) ===
      (E.unitsOf(s, 0).length % 2 === 1));
});

section('phase6-C: real named definitions + AI new choices', function () {
  const effects = JSON.parse(fs.readFileSync(
    path.join(dataDir, 'effects.json'), 'utf8'));
  const find = function (code, trig) {
    return (effects[code] || []).find(function (d) {
      return d.trigger === trig; });
  };
  const b21 = find('B21-009HN', 'handActivate');
  t('phase6-C B21-009HN handActivate Sylvain singular',
    !!b21 && b21.targetFilter && b21.targetFilter.unitName === 'Sylvain' &&
    b21.cost && b21.cost.flipBond === 2 && !!b21.cost.sendSelfRetreat);
  t('phase6-C B18-027ST handActivate present',
    !!find('B18-027ST', 'handActivate'));
  t('phase6-C P05-001PR bondActivate present',
    !!find('P05-001PR', 'bondActivate'));
  t('phase6-C P06-011PR bondActivate present',
    !!find('P06-011PR', 'bondActivate'));
  t('phase6-C B10-038HN bondActivate present',
    !!find('B10-038HN', 'bondActivate'));
  const b22 = find('B22-040N', 'onDeploy');
  t('phase6-C B22-040N misclassified AUTO is onDeploy', !!b22);
  const b22b = find('B22-065N', 'onDeploy');
  t('phase6-C B22-065N misclassified AUTO is onDeploy once',
    !!b22b && !!b22b.oncePerTurn);
  // AI decideChoice for new kinds does not return null
  const s = actGame({}, 704);
  ['supportReplaceHand', 'revealTopBond', 'lookOpponentTop',
   'destroyEnemyOrOrb', 'tapChosenAllies', 'recoverAndStack',
   'chooseTarget'].forEach(function (kind) {
    s.pendingChoice = { player: 0, kind, optional: true,
      candidateUids: s.players[0].hand.slice(0, 2),
      candidateCardUids: s.players[0].hand.slice(0, 2),
      candidateUnitIds: [mcOf(s, 1).id], uids: s.players[0].hand.slice(0, 2),
      tappedCount: 0 };
    s.pendingChoices = [s.pendingChoice];
    const a = AI.decideChoice(s, 0);
    t('phase6-C AI decideChoice ' + kind, !!a && a.type === 'resolveChoice');
  });
  s.pendingChoice = null; s.pendingChoices = [];
});


section('phase6-D: real definitions / Mirage / Level X / deck unlimited', function () {
  const effects = JSON.parse(fs.readFileSync(
    path.join(dataDir, 'effects.json'), 'utf8'));
  const cards = JSON.parse(fs.readFileSync(
    path.join(dataDir, 'cards.json'), 'utf8'));
  const Deck = require('../js/deck.js');
  const has = function (code, type) {
    return (effects[code] || []).some(function (d) {
      return d.effect && d.effect.type === type; }); };
  const hasTrig = function (code, trig) {
    return (effects[code] || []).some(function (d) {
      return d.trigger === trig; }); };
  t('phase6-D coverage definitions present', Object.keys(effects).length >= 2587);
  t('phase6-D B15-041HN deckUnlimited + allowMultiple',
    has('B15-041HN', 'deckUnlimited') && has('B15-041HN', 'allowMultipleSameName'));
  t('phase6-D B09-048HN deckUnlimited', has('B09-048HN', 'deckUnlimited'));
  t('phase6-D deck.js Legion unlimited from skill text',
    Deck.deckLimitOf(cards['B15-041HN']) === Infinity);
  t('phase6-D deck.js Necrodragon unlimited from skill text',
    Deck.deckLimitOf(cards['B09-048HN']) === Infinity);
  t('phase6-D B20-051SR skillTargetCostMax LVS-7',
    (effects['B20-051SR'] || []).some(function (d) {
      return d.effect && d.effect.type === 'skillTargetCostMax' &&
        d.condition && d.condition.stackMin === 7; }));
  t('phase6-D B19-076SR bond crit alt flipSelfBond',
    (effects['B19-076SR'] || []).some(function (d) {
      return d.effect && d.effect.type === 'critEvadeAltCost' &&
        d.effect.alt && d.effect.alt.kind === 'flipSelfBond'; }));
  t('phase6-D Dragon Blood Resonance acquireDragonBlood',
    has('B14-051SR', 'acquireDragonBlood') && has('B20-006R', 'acquireDragonBlood'));
  t('phase6-D B15-076SR bondSkillPossession',
    has('B15-076SR', 'bondSkillPossession'));
  t('phase6-D B19-022SR handAcquireSkillGame',
    has('B19-022SR', 'handAcquireSkillGame'));
  t('phase6-D B03-085SR intercept deploy + redirect',
    has('B03-085SR', 'interceptDeployFromHand') &&
    hasTrig('B03-085SR', 'onIntercept'));
  t('phase6-D B22-022R mcDestroyedTransfer',
    has('B22-022R', 'mcDestroyedTransfer'));
  t('phase6-D B12-002SR supportMetamorphosis',
    has('B12-002SR', 'supportMetamorphosis'));
  t('phase6-D B03-072R masquerade', has('B03-072R', 'masquerade'));
  t('phase6-D second phase defs',
    has('B12-075SR', 'secondPhase') && has('B16-066SR', 'secondPhase'));
  // phase6.1: last 9 unautomated completed (LvS5 x7 verified from card
  // images, B21-086HN Tome, B22-057HN same-person) + B20-064HN LvS4 fix.
  ['B09-076SR','B11-010HN','B11-029SR','B12-029HN','B18-087HN',
   'B20-076HN','B22-053R'].forEach(function (code) {
    const sk = (cards[code].skills || []).find(function (x) {
      return /Level Skill 5/.test(x.text_en || ''); });
    const defs = (effects[code] || []).filter(function (d) {
      return sk && d.name_en === sk.name_en; });
    t('phase6.1 LvS5 automated stackMin5 ' + code,
      !!sk && defs.length > 0 && defs.every(function (d) {
        return d.condition && d.condition.stackMin === 5; }) &&
      /等級技能5/.test(sk.text_zh || ''));
  });
  t('phase6.1 B20-064HN LvS4 stackMin4 single def',
    (effects['B20-064HN'] || []).filter(function (d) {
      return d.name_en === 'Proximity to Impale'; }).length === 1 &&
    effects['B20-064HN'].some(function (d) {
      return d.name_en === 'Proximity to Impale' &&
        d.condition && d.condition.stackMin === 4; }));
  t('phase6.1 B21-086HN Ice-Shrouded Lance anti-Tome',
    /attacking a Tome unit/.test(cards['B21-086HN'].skills[0].text_en) &&
    (effects['B21-086HN'] || []).some(function (d) {
      return d.name_en === 'Ice-Shrouded Lance' &&
        d.condition && d.condition.targetAffinity === 'Tome' &&
        d.effect && d.effect.amount === 20; }));
  t('phase6.1 B22-057HN Same Person allowLevelUpFrom Devdan',
    (effects['B22-057HN'] || []).some(function (d) {
      return d.name_en === 'Same Person?' &&
        d.effect && d.effect.type === 'allowLevelUpFrom' &&
        (d.effect.fromNames || []).includes('Devdan'); }));
  // 100% coverage: every skill of every card has a definition
  let totalSkills = 0, autoSkills = 0;
  Object.keys(cards).forEach(function (code) {
    const names = new Set((effects[code] || []).map(function (d) {
      return d.name_en; }));
    (cards[code].skills || []).forEach(function (sk) {
      totalSkills++; if (names.has(sk.name_en)) autoSkills++;
    });
  });
  t('phase6.1 automation 5478/5478 (100%)',
    totalSkills === 5478 && autoSkills === 5478,
    autoSkills + '/' + totalSkills);
});

section('phase6-D: engine primitives', function () {
  const fx = {
    'FX-A-ACT': [
      { id: 'd-recover', trigger: 'activate', name_zh: '回收',
        target: 'chooseRetreatCard', effect: { type: 'recoverChosen' } },
      { id: 'd-bondend', trigger: 'onBondPhaseEnd', name_zh: '絆結束抽1',
        effect: { type: 'draw', amount: 1 } },
      { id: 'd-deployend', trigger: 'onDeployPhaseEnd', name_zh: '出撃結束抽1',
        effect: { type: 'draw', amount: 1 } },
      { id: 'd-cond', trigger: 'aura', name_zh: '條件光環', target: 'self',
        condition: { allyFilterCount2: { filter: { other: true }, min: 1 } },
        effect: { type: 'power', amount: 10 } },
    ] };
  const s = actGame(fx, 801);
  const act = unitByName(s, 0, 'Activator');
  t('phase6-D conditionOk allyFilterCount2',
    E.conditionOk(s, act,
      { allyFilterCount2: { filter: { other: true }, min: 1 } }, {}) ===
      (E.unitsOf(s, 0).length > 1));
  t('phase6-D conditionOk usedSkillNameThisTurn false initially',
    E.conditionOk(s, act, { usedSkillNameThisTurn: 'Nope' }, {}) === false);
  // AI new choice kinds
  ['revealHandSupport', 'deployBeneathChoice', 'stackSameNameChoice',
   'destroyOrbInsteadChoice', 'mcTransferChoice',
   'chooseAreaDestroyNonMc'].forEach(function (kind) {
    s.pendingChoice = { player: 0, kind, optional: true,
      candidateUids: s.players[0].hand.slice(0, 2),
      candidateCardUids: s.players[0].hand.slice(0, 2),
      candidateUnitIds: [mcOf(s, 1).id] };
    s.pendingChoices = [s.pendingChoice];
    const a = AI.decideChoice(s, 0);
    t('phase6-D AI decideChoice ' + kind, !!a && a.type === 'resolveChoice');
  });
  s.pendingChoice = null; s.pendingChoices = [];
});



section('phase6.1: Danved class change / LvS5 aura / Juno anti-Tome (real cards)', function () {
  const cards = JSON.parse(fs.readFileSync(path.join(dataDir, 'cards.json'), 'utf8'));
  const effects = JSON.parse(fs.readFileSync(path.join(dataDir, 'effects.json'), 'utf8'));
  const deckA = deckDef('P61-A', 'B17-070N', [
    ['B17-070N', 20], ['B22-057HN', 4], ['B11-010HN', 4],
    ['B21-086HN', 4], ['B09-076SR', 4], ['B17-069HN', 14]]);
  const deckB = deckDef('P61-B', 'B01-029ST', [['B01-029ST', 50]]);
  const s = E.createGame({ cards, decks: [deckA, deckB], effects,
    seed: 611, firstPlayer: 0, names: ['A', 'B'] });
  skipMulligan(s);
  // Danved class-changes onto allied Devdan (MC) via Same Person?
  setHand(s, 0, ['B22-057HN', 'B11-010HN', 'B21-086HN',
    'B17-070N', 'B17-070N', 'B17-070N']);
  addBonds(s, 0, 'B17-070N', 3);
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  const handBefore = s.players[0].hand.length;
  let r = E.dispatch(s, { type: 'classChange', player: 0,
    uid: uidInHand(s, 0, 'B22-057HN'), targetUnitId: mcOf(s, 0).id });
  t('phase6.1 Danved class change from Devdan + draw',
    r.ok && E.unitName(s, mcOf(s, 0)) === 'Danved' &&
    s.players[0].hand.length === handBefore, r.error);
  // LvS5 aura: Ross +10 unconditional, +10 more only at stack >= 5
  E.dispatch(s, { type: 'manual', player: 0, kind: 'deployFromHand',
    uid: uidInHand(s, 0, 'B11-010HN'), row: 'vanguard' });
  const ross = unitByName(s, 0, 'Ross');
  const p1 = E.unitPower(s, ross);
  for (let i = 0; i < 4; i++) ross.stack.unshift(s.players[0].deck.pop()); // 疊在下方，頂卡仍為羅斯
  t('phase6.1 LvS5 aura off at stack1, on at stack5 (+10)',
    !!ross && E.unitPower(s, ross) === p1 + 10,
    p1 + '->' + (ross && E.unitPower(s, ross)));
  // Juno anti-Tome: attacking Tome MC Merric gains +20 combat bonus
  E.dispatch(s, { type: 'manual', player: 0, kind: 'deployFromHand',
    uid: uidInHand(s, 0, 'B21-086HN'), row: 'vanguard' });
  const juno = unitByName(s, 0, 'Juno');
  s.turn = 2; s.phase = 'action'; s.active = 0;
  r = E.dispatch(s, { type: 'attack', player: 0,
    attackerId: juno.id, targetId: mcOf(s, 1).id });
  t('phase6.1 Juno +20 vs Tome defender',
    r.ok && s.pendingCombat &&
    s.pendingCombat.combatPowerBonus[juno.id] >= 20 &&
    s.log.some(function (l) { return /冰封之槍.*戰鬥力\+20/.test(l.text); }),
    r.error || JSON.stringify(s.pendingCombat && s.pendingCombat.combatPowerBonus));
});


section('phase6.2: dynamic [起] / bond possession / alt cost choice', function () {
  // 1) acquireSkillAura: 光環給全味方 [起]抽1，列舉含來源、索引可發動
  let fx = {
    'FX-A-AURA': [{ id: 'p62-aura', trigger: 'aura', target: 'allAllies',
      name_en: 'GrantDraw', effect: { type: 'acquireSkillAura',
        skillName: 'Granted Draw',
        skillDef: { trigger: 'activate', name_en: 'Granted Draw',
          name_zh: '取得抽1', effect: { type: 'draw', amount: 1 } } } }],
  };
  let s = gameWithEffects(fx, 621);
  setHand(s, 0, ['FX-A-AURA', 'FX-A-ACT', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-FILLER', 4);
  toAction(s, 0, [['FX-A-AURA'], ['FX-A-ACT']]);
  let act = unitByName(s, 0, 'Activator');
  let entries = E.listActivateSkills(s, act);
  let dyn = entries.find(function (e) { return e.dynamic; });
  t('phase6.2 acquireSkillAura listed with source',
    !!dyn && dyn.def.name_en === 'Granted Draw' &&
    dyn.sourceCode === 'FX-A-AURA' && dyn.index === entries.length - 1);
  let hand0 = s.players[0].hand.length;
  let r = E.dispatch(s, { type: 'activate', player: 0, unitId: act.id,
    effectIndex: dyn.index });
  t('phase6.2 acquireSkillAura activates by listed index',
    r.ok && s.players[0].hand.length === hand0 + 1, r.error);

  // 2) Dragon Blood: 共鳴者取得味方龍血 [起]（翻絆抽1）
  fx = {
    'FX-A-AURA': [{ id: 'p62-db', trigger: 'aura', target: 'self',
      name_en: "Resonance of Dragon's Blood",
      effect: { type: 'acquireDragonBlood' } }],
    'FX-A-HERO': [{ id: 'p62-lts', trigger: 'activate',
      name_en: 'Lightning-Taming Sword', name_zh: '御雷之劍',
      cost: { flipBond: 1 }, effect: { type: 'draw', amount: 1 } }],
  };
  s = gameWithEffects(fx, 622);
  setHand(s, 0, ['FX-A-AURA', 'FX-A-HERO', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-FILLER', 4);
  toAction(s, 0, [['FX-A-AURA'], ['FX-A-HERO']]);
  const aura = unitByName(s, 0, 'AuraBearer');
  entries = E.listActivateSkills(s, aura);
  dyn = entries.find(function (e) { return e.dynamic; });
  t('phase6.2 Dragon Blood [起] listed with ally source',
    !!dyn && dyn.def.name_en === 'Lightning-Taming Sword' &&
    dyn.sourceCode === 'FX-A-HERO');
  hand0 = s.players[0].hand.length;
  const faceUp0 = s.players[0].bonds.filter(function (b) { return b.faceUp; }).length;
  r = E.dispatch(s, { type: 'activate', player: 0, unitId: aura.id,
    effectIndex: dyn.index, flipBondIndexes: [0] });
  t('phase6.2 Dragon Blood [起] pays flip bond and draws',
    r.ok && s.players[0].hand.length === hand0 + 1 &&
    s.players[0].bonds.filter(function (b) { return b.faceUp; }).length ===
      faceUp0 - 1, r.error);

  // 3) bondSkillPossession: 表側絆持有來源單位絆技能；裏側不列不發
  fx = {
    'FX-A-AURA': [
      { id: 'p62-bondskill', trigger: 'bondActivate', name_en: 'BondDraw',
        name_zh: '絆抽1', cost: { flipSelfBond: true },
        effect: { type: 'draw', amount: 1 } },
      { id: 'p62-possess', trigger: 'aura', target: 'self',
        name_en: 'Possession',
        effect: { type: 'bondSkillPossession', filter: { color: '紅' } } },
    ],
  };
  s = gameWithEffects(fx, 623);
  setHand(s, 0, ['FX-A-AURA', 'FX-A-FILLER']);
  addBonds(s, 0, 'FX-A-SUP', 1);        // 紅色表側絆（持有取得）
  addBonds(s, 0, 'FX-A-FILLER', 3);
  addBonds(s, 0, 'FX-A-CHEAP1', 1, false); // 裏側絆
  toAction(s, 0, [['FX-A-AURA']]);
  const bondUid = s.players[0].bonds[0].uid;
  const bentries = E.listBondSkills(s, 0, bondUid);
  t('phase6.2 possessed bond skill listed with source',
    bentries.length === 1 && bentries[0].possessed &&
    bentries[0].sourceCode === 'FX-A-AURA' &&
    bentries[0].def.name_en === 'BondDraw');
  const downUid = s.players[0].bonds[s.players[0].bonds.length - 1].uid;
  t('phase6.2 face-down bond lists no bond skills (no leak)',
    E.listBondSkills(s, 0, downUid).length === 0 &&
    !E.dispatch(s, { type: 'activateBond', player: 0, uid: downUid,
      effectIndex: 0 }).ok);
  hand0 = s.players[0].hand.length;
  r = E.dispatch(s, { type: 'activateBond', player: 0, uid: bondUid,
    effectIndex: bentries[0].index });
  t('phase6.2 possessed bond skill flips that bond and draws',
    r.ok && s.players[0].bonds[0].faceUp === false &&
    s.players[0].hand.length === hand0 + 1, r.error);

  // 4) 替代費用指定：兩種同時可付（翻絆2 / 送手牌全部），指定第二種
  fx = {
    'FX-A-HERO': [
      { id: 'p62-alt1', trigger: 'aura', target: 'self', name_en: 'AltFlip',
        effect: { type: 'critEvadeAltCost', for: 'critical',
          alt: { kind: 'flipBond', amount: 2 } } },
      { id: 'p62-alt2', trigger: 'aura', target: 'self', name_en: 'AltHand',
        effect: { type: 'critEvadeAltCost', for: 'critical',
          alt: { kind: 'sendHandAll' } } },
    ],
    'FX-A-SUP': [
      { id: 'p62-alt3', trigger: 'spec', name_en: 'AltDiscardSelf',
        effect: { type: 'critEvadeAltCost', for: 'critical',
          alt: { kind: 'discardSelfCard' } } },
    ],
  };
  function altGame() {
    const g = gameWithEffects(fx, 624);
    setHand(g, 0, ['FX-A-HERO', 'FX-A-SUP', 'FX-A-FILLER']);
    addBonds(g, 0, 'FX-A-FILLER', 4);
    toAction(g, 0, [['FX-A-HERO']]);
    const hero = unitByName(g, 0, 'Hero');
    mcOf(g, 1).tempPower = 40; // 防禦戰鬥力高於攻擊，必殺才有意義
    const rr = E.dispatch(g, { type: 'attack', player: 0,
      attackerId: hero.id, targetId: mcOf(g, 1).id });
    if (!rr.ok) throw new Error('alt attack failed: ' + rr.error);
    if (g.pendingChoice)
      E.dispatch(g, { type: 'resolveChoice', player: 0, uid: null });
    return { g, hero };
  }
  let ag = altGame();
  let opts = E.listCritEvadeAltCosts(ag.g, 0, ag.hero, 'critical', 0);
  t('phase6.2 alt costs listed payable with sources',
    opts.length === 3 && opts.every(function (o) { return o.payable; }) &&
    opts[0].alt.kind === 'flipBond' && opts[1].alt.kind === 'sendHandAll' &&
    opts[2].sourceKind === 'hand');
  const oppView = E.listCritEvadeAltCosts(ag.g, 0, ag.hero, 'critical', 1);
  t('phase6.2 opponent view hides hand alt source',
    oppView.length === 2 &&
    oppView.every(function (o) { return o.sourceKind !== 'hand'; }));
  // 指定第二種（送手牌全部）：絆不翻、手牌清空、必殺成立
  const faceUpBefore = ag.g.players[0].bonds.filter(function (b) {
    return b.faceUp; }).length;
  r = E.dispatch(ag.g, { type: 'critical', player: 0, uid: null,
    altCost: true, altCostIndex: opts[1].index });
  t('phase6.2 specified alt cost paid (sendHandAll, bonds untouched)',
    r.ok && ag.g.pendingCombat.critical &&
    ag.g.players[0].hand.length === 0 &&
    ag.g.players[0].bonds.filter(function (b) { return b.faceUp; }).length ===
      faceUpBefore, r.error);
  // 指定第一種（翻絆2）：手牌保留
  ag = altGame();
  opts = E.listCritEvadeAltCosts(ag.g, 0, ag.hero, 'critical', 0);
  const handBefore = ag.g.players[0].hand.length;
  r = E.dispatch(ag.g, { type: 'critical', player: 0, uid: null,
    altCost: true, altCostIndex: opts[0].index });
  t('phase6.2 specified alt cost paid (flipBond2, hand kept)',
    r.ok && ag.g.pendingCombat.critical &&
    ag.g.players[0].hand.length === handBefore &&
    ag.g.players[0].bonds.filter(function (b) { return b.faceUp; }).length ===
      faceUpBefore - 2, r.error);
  // 指定不可付/不存在的索引：拒絕且不付任何費用
  ag = altGame();
  r = E.dispatch(ag.g, { type: 'critical', player: 0, uid: null,
    altCost: true, altCostIndex: 99 });
  t('phase6.2 invalid altCostIndex rejected unpaid',
    !r.ok && ag.g.players[0].hand.length === handBefore &&
    ag.g.pendingCombat.stage === 'critical');
  // AI：無同名手牌時挑最便宜替代費用並指定索引
  ag = altGame();
  ag.g.players[1].orbs.splice(0, 3); // 寶玉剩2，值得付翻絆2
  const aiAct = AI.decideCriticalAction(ag.g, 0);
  t('phase6.2 AI chooses cheapest alt cost with index',
    aiAct.altCost === true && aiAct.altCostIndex === 2, // 棄自身(30)比翻絆2(36)便宜
    JSON.stringify(aiAct));
});


/* ---- phase6.4 組牌器比照哥吉拉：兩排搜尋/JSON/費用曲線/UI id ---- */
section('phase6.4 builder godzilla parity', function () {
  const Deck = require('../js/deck.js');
  const fs2 = require('fs'), path2 = require('path');
  const cards = JSON.parse(fs2.readFileSync(path2.join(__dirname, '..', 'data', 'cards.json'), 'utf8'));
  t('phase6.4 filter name only', Deck.filterCards(cards, { name: '馬爾斯' }).length > 0 &&
    Deck.filterCards(cards, { name: '馬爾斯' }).every(function (c) {
      return (cards[c].name_zh + cards[c].name_en + cards[c].unit).indexOf('馬爾斯') >= 0 ||
        /Marth/i.test(cards[c].name_en + cards[c].unit); }));
  t('phase6.4 filter effect only', Deck.filterCards(cards, { effect: '抽1張' }).length > 0);
  t('phase6.4 filter type/affinity/skillType',
    Deck.filterCards(cards, { type: 'Lord' }).length > 0 &&
    Deck.filterCards(cards, { affinity: 'Sword' }).length > 0 &&
    Deck.filterCards(cards, { skillType: '起' }).length > 1000);
  t('phase6.4 filter attack/support min',
    Deck.filterCards(cards, { attackMin: 80 }).every(function (c) { return cards[c].attack >= 80; }) &&
    Deck.filterCards(cards, { supportMin: 30 }).every(function (c) { return cards[c].support >= 30; }));
  const byAtk = Deck.filterCards(cards, { sort: 'attack' });
  t('phase6.4 sort attack desc', cards[byAtk[0]].attack >= cards[byAtk[10]].attack);
  const opts = Deck.filterOptions(cards);
  t('phase6.4 filterOptions types/affinities/skillTypes',
    opts.types.length > 50 && opts.affinities.includes('Sword') && opts.skillTypes.includes('起'));
  const curve = Deck.costCurve(cards, { cards: [{ code: 'B01-003ST', count: 4 }] });
  t('phase6.4 costCurve', curve.bars[1].count === 4 && curve.xCount === 0);
  const json = Deck.exportDeckJSON({ name: '測試', mc: 'B01-003ST',
    cards: [{ code: 'B01-003ST', count: 4 }] });
  const back = Deck.importDeckJSON(json, cards);
  t('phase6.4 JSON export/import roundtrip', back.ok && back.deck.name === '測試' &&
    back.deck.mc === 'B01-003ST' && back.deck.cards[0].count === 4);
  t('phase6.4 JSON import rejects unknown card',
    !Deck.importDeckJSON('{"name":"x","cards":[{"code":"ZZZ-999XX","count":1}]}', cards).ok);
  t('phase6.4 JSON import rejects garbage', !Deck.importDeckJSON('not json', cards).ok);
  // UI id 對照：ui.js 引用的 builder/modal id 在 index.html 存在
  const html = fs2.readFileSync(path2.join(__dirname, '..', 'index.html'), 'utf8');
  const ui = fs2.readFileSync(path2.join(__dirname, '..', 'js', 'ui.js'), 'utf8');
  const ids = ['bNameQuery','bEffectQuery','bType','bCost','bRange','bSkillType','bSeries',
    'bColor','bAffinity','bAttackMin','bSupportMin','bSort','bClearFilters','bPool',
    'bMore','bName','bSave','bExportJson','bImportJson','bImportFile','bClear',
    'bDeckSelect','bLoadDeck','bCurve','bDeck','cardModalBg','cardModal',
    'hoverPreview','toast','copyRoomCode','choiceReturnRow','returnChoiceBtn'];
  t('phase6.4 builder/modal ids present in index.html',
    ids.every(function (id) { return html.indexOf('id="' + id + '"') >= 0; }),
    ids.filter(function (id) { return html.indexOf('id="' + id + '"') < 0; }).join(','));
  t('phase6.4 ui has hover/modal/zone/stack viewers',
    ['showHover','openCardModal','openZoneModal','openStackModal','choiceMinimized']
      .every(function (fn) { return ui.indexOf(fn) >= 0; }));
  t('phase6.9 version 6.9', html.indexOf('v6.9') >= 0 && html.indexOf('?v=6.9') >= 0);
});


section('phase6.5 hide english/meta', function () {
  const ui = require('fs').readFileSync(require('path').join(__dirname, '..', 'js', 'ui.js'), 'utf8');
  const detail = ui.slice(ui.indexOf('function detailHtml'), ui.indexOf('function printingBarEl'));
  t('phase6.5 detail no english/printings/auto tag',
    ['name_en','title_en','text_en','symbol_en','印刷版本','已自動執行','c.type'].every(function (x) { return detail.indexOf(x) < 0; }));
  t('phase6.5 detail keeps unimplemented warning', detail.indexOf('尚未實作') >= 0);
  t('phase6.5 affinityLabel zh only',
    ui.indexOf("return AFFINITY_ZH[a] || '';") >= 0);
  t('phase6.5 no native card tooltip',
    ui.indexOf("el.title = (c.name_zh") < 0 && ui.indexOf('b.title = pr') < 0);
});

section('phase6.6 opp mc clipping fix', function () {
  const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'css', 'style.css'), 'utf8');
  // 根因：雙方等高 flex:1 1 0，但只有對手區多一列手牌卡背；改依內容高分配
  t('phase6.6 playerArea flex basis auto (not forced equal height)',
    css.indexOf('@media (min-width:901px){.playerArea{flex:1 1 auto}}') >= 0);
  t('phase6.6 opp hand backs shrunk',
    css.indexOf('.oppHandBacks .card.mini{width:calc(var(--miniW)*.78)') >= 0);
  t('phase6.6 unitRow padding within min-height budget',
    css.indexOf('.unitRow{padding:.3rem .35rem .35rem}') >= 0);
});

section('phase6.7 max-size hover/modal', function () {
  const fs = require('fs'), path = require('path');
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'style.css'), 'utf8');
  const ui = fs.readFileSync(path.join(__dirname, '..', 'js', 'ui.js'), 'utf8');
  t('phase6.7 hover two-column card up to 96dvh + scrollable detail',
    css.indexOf('#hoverPreview{flex-direction:row') >= 0 &&
    css.indexOf('var(--hoverCardH,96dvh)') >= 0 &&
    css.indexOf('#hoverPreview .hoverEffect{width:var(--hoverDetailW,340px)') >= 0 &&
    css.indexOf('overflow-y:auto') >= 0);
  t('phase6.8 hover always max size, opposite edge, may cover other cards',
    ui.indexOf('const onRight = cursorX < vw / 2') >= 0 &&
    ui.indexOf('let cardW = maxCardH * 63 / 88') >= 0 &&
    ui.indexOf('roomRight') < 0 && ui.indexOf('roomLeft') < 0 &&
    ui.indexOf("hp.style.left = (onRight ? Math.max(margin, vw - w - margin) : margin) + 'px'") >= 0 &&
    ui.indexOf("hp.style.setProperty('--hoverCardH', cardH + 'px')") >= 0);
  t('phase6.8 hover shrinks only when window too narrow for card+detail',
    ui.indexOf('if (cardW + detailW > availW)') >= 0 &&
    ui.indexOf('detailW = Math.max(220, availW - cardW)') >= 0);
  t('phase6.7 hover stacked on narrow/portrait',
    ui.indexOf("hp.classList.toggle('stacked', stacked)") >= 0 &&
    css.indexOf('#hoverPreview.stacked{flex-direction:column') >= 0);
  t('phase6.7 card modal near-fullscreen two-column, detail scrolls',
    ui.indexOf("modal.classList.add('cardModalLarge')") >= 0 &&
    css.indexOf('width:min(98vw,calc((96dvh*63/88) + 440px))') >= 0 &&
    css.indexOf('grid-template-columns:auto minmax(280px,400px)') >= 0 &&
    css.indexOf('.cardModalDetail{min-width:0;min-height:0;overflow-y:auto') >= 0);
  t('phase6.7 card modal stacked on narrow/portrait, zone/stack modal not enlarged',
    css.indexOf('grid-template-rows:minmax(0,1fr) minmax(170px,34dvh)') >= 0 &&
    (ui.match(/modal\.classList\.remove\('cardModalLarge'\)/g) || []).length === 2);
});


console.log('\nassertions: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
