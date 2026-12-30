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

console.log('== unit tests (fixture data) ==');

section('setup + mulligan', function () {
  const totalA = fixtureDeckA.cards.reduce(function (a, e) { return a + e.count; }, 0);
  const totalB = fixtureDeckB.cards.reduce(function (a, e) { return a + e.count; }, 0);
  t('fixture decks are 50 cards each', totalA === 50 && totalB === 50, totalA + '/' + totalB);
  const s = newFixtureGame(1);
  t('setup: hand 6 / orbs 5 / MC on vanguard (both players)',
    [0, 1].every(function (p) {
      return s.players[p].hand.length === 6 && s.players[p].orbs.length === 5 &&
        E.unitsOf(s, p).length === 1 && mcOf(s, p) && mcOf(s, p).row === 'vanguard';
    }));
  t('setup: deck 50-1-6-5=38 (both players)',
    s.players[0].deck.length === 38 && s.players[1].deck.length === 38);
  const r = E.dispatch(s, { type: 'mulligan', player: 0, doIt: true });
  t('mulligan redraws 6 (deck back to 38, orbs untouched)',
    r.ok && s.players[0].hand.length === 6 && s.players[0].deck.length === 38 && s.players[0].orbs.length === 5);
  t('mulligan only once', !E.dispatch(s, { type: 'mulligan', player: 0, doIt: true }).ok);
  E.dispatch(s, { type: 'mulligan', player: 1, doIt: false });
  t('after both decide: turn 1, first player, bond phase',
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
  t('combat power = attack + support (60 vs 40)',
    E.combatPower(s, 'atk') === 60 && E.combatPower(s, 'def') === 40,
    E.combatPower(s, 'atk') + ' vs ' + E.combatPower(s, 'def'));
  const atkSupUid = s.pendingCombat.atkSupportUid, defSupUid = s.pendingCombat.defSupportUid;
  const rc = E.dispatch(s, { type: 'critical', player: 0, uid: dupe });
  t('critical accepted, power doubled ((40+20)*2=120)',
    rc.ok && s.pendingCombat.critical === true && E.combatPower(s, 'atk') === 120 && s.pendingCombat.stage === 'evade',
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
  E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
  E.dispatch(s, { type: 'endDeploy', player: 0 });
  const atk = mcOf(s, 0), def = mcOf(s, 1);
  s.players[1].orbs = [];
  E.dispatch(s, { type: 'manual', player: 0, kind: 'adjustPower', unitId: atk.id, amount: 100 });
  E.dispatch(s, { type: 'attack', player: 0, attackerId: atk.id, targetId: def.id });
  E.dispatch(s, { type: 'critical', player: 0, uid: null });
  E.dispatch(s, { type: 'evade', player: 1, uid: null });
  t('MC destroyed at 0 orbs -> defeat', s.phase === 'ended' && s.winner === 0);
  t('no further actions after game ended', !E.dispatch(s, { type: 'endTurn', player: 0 }).ok);
});

section('forced march + deck-out reshuffle', function () {
  { // sole unit moving to rearguard is forced back
    const s = newFixtureGame(11);
    skipMulligan(s);
    E.dispatch(s, { type: 'placeBond', player: 0, uid: null });
    E.dispatch(s, { type: 'endDeploy', player: 0 });
    const mc = mcOf(s, 0);
    E.dispatch(s, { type: 'move', player: 0, unitId: mc.id });
    t('forced march: sole unit returns to vanguard', mc.row === 'vanguard');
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
    t('forced march: empty vanguard pulls everyone forward',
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
    t('deck and retreat both empty: draw is a no-op, no crash', r.ok && pl.hand.length === hand2);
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
    const codes = Object.keys(realCards);
    t('276 cards in cards.json', codes.length === 276, 'got ' + codes.length);
    const required = ['deployCost', 'attack', 'support', 'range', 'color', 'skills'];
    required.forEach(function (f) {
      const bad = codes.filter(function (code) {
        const c = realCards[code];
        return !c || !(f in c) || c[f] === null || c[f] === undefined || c[f] === '';
      });
      t('all 276 cards have field "' + f + '"', bad.length === 0, bad.slice(0, 8).join(','));
    });
    const badNum = codes.filter(function (code) {
      const c = realCards[code];
      return typeof c.deployCost !== 'number' || typeof c.attack !== 'number' || typeof c.support !== 'number';
    });
    t('deployCost/attack/support are numbers on all cards', badNum.length === 0, badNum.slice(0, 8).join(','));
    const badSkills = codes.filter(function (code) { return !Array.isArray(realCards[code].skills); });
    t('skills is an array on all cards', badSkills.length === 0, badSkills.slice(0, 8).join(','));
    const allowedRange = { '1': true, '2': true, '1-2': true, '1-3': true, '-': true };
    const badRange = codes.filter(function (code) { return !allowedRange[String(realCards[code].range)]; });
    t('range values all in {1, 2, 1-2, 1-3, -}', badRange.length === 0,
      badRange.slice(0, 8).map(function (c) { return c + '=' + realCards[c].range; }).join(','));
    const badCode = codes.filter(function (code) { return realCards[code].code !== code; });
    t('card.code matches its key in cards.json', badCode.length === 0, badCode.slice(0, 8).join(','));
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
function simulate(seed, d0, d1) {
  const s = E.createGame({
    cards: realCards, decks: [realDecks[d0], realDecks[d1]], effects: realEffects,
    seed, firstPlayer: 0, names: ['A', 'B'],
  });
  E.dispatch(s, { type: 'mulligan', player: 0, doIt: AI.decideMulligan(s, 0) });
  E.dispatch(s, { type: 'mulligan', player: 1, doIt: AI.decideMulligan(s, 1) });
  let steps = 0;
  while (s.phase !== 'ended' && steps++ < STEP_CAP && s.turn <= TURN_CAP) {
    if (s.pendingCombat) {
      const c = s.pendingCombat;
      if (c.stage === 'critical') E.dispatch(s, { type: 'critical', player: c.attackerPlayer, uid: AI.decideCritical(s, c.attackerPlayer) });
      else E.dispatch(s, { type: 'evade', player: c.defenderPlayer, uid: AI.decideEvade(s, c.defenderPlayer) });
      continue;
    }
    AI.takeTurn(s, s.active, function (a) {
      const r = E.dispatch(s, a);
      let guard = 0;
      while (s.pendingCombat && s.pendingCombat.stage === 'evade' && guard++ < 5) {
        E.dispatch(s, { type: 'evade', player: s.pendingCombat.defenderPlayer, uid: AI.decideEvade(s, s.pendingCombat.defenderPlayer) });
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

console.log('\nassertions: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
