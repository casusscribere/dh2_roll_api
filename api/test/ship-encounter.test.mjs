/**
 * The ship encounter document and its routes (new, apply, set, tick), through dispatch. Every ship and rule is invented.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatch, MAX_SHIP_ENTRIES, _SHIP_RULES } from '../lib/api-router.mjs';
import { EFFECT_RECORDS, MAX_NAME_LENGTH, MAX_PART_REFS, MAX_SHIPS } from '../lib/ship-encounter.mjs';
import { effectKinds, MAX_RUN_EVENTS, MAX_TICK_EVENTS, newWork } from '../lib/kernel.mjs';

const RULES = `
package "test.encounter" { system "rt2" }
ship "Baseline" { on ship_build.BASE then set shields = 0; set morale = 100; set population = 100 }
ship "House" { on ship_build.DERIVED when ship.house_rules then set armour += 0 - 2 }
component "Engine" { meta { ref "inv:engine" } on ship_build.COMPONENTS then set speed += 3 }
component "Plate" { meta { ref "inv:plate" } on ship_build.COMPONENTS then set integrity += 5 }
`;
const CHAIN = `ship "Breach" { on ship_change.AFTER when change.is("integrity") then lose population change.amount; lose morale change.amount }\n`;
const build = (more = {}) => ({
    hull: { stats: { speed: 4, manoeuvrability: 10, detection: 5, armour: 12, turrets: 1, integrity: 40 }, hullClass: 'frigate' },
    parts: [
        { uid: 'a1', name: 'Invented Engine', type: 'Drive', refs: ['inv:engine'] },
        { uid: 'a2', name: 'Invented Plate', type: 'Plating', refs: ['inv:plate'] },
    ],
    ...more,
});
const post = (route, body) => dispatch('POST', `/api/encounter/${route}`, body);
const ok = (route, body) => {
    const res = post(route, body);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
};
/** A refused request: 400, the reason, and nothing else. */
const refused = (route, body, match) => {
    const res = post(route, body);
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.deepEqual(Object.keys(res.body), ['error']);
    assert.match(res.body.error, match);
};
/** A new encounter of ships "a" and "b" under the invented rules and `extra`. */
const fresh = ({ extra = '', ship = build(), ...more } = {}) =>
    ok('new', { dsl: [RULES + extra], ships: { a: { name: 'Invented Ship', build: ship }, b: { name: 'Other Ship', build: build() } }, ...more }).encounter;
const apply = (encounter, effects, more = {}) => ok('apply', { encounter, actor: 'a', effects, ...more });
const cur = (encounter, pool, key = 'a') => encounter.actors[key].pools[pool].cur;
const summary = (events) => events.map((e) => [e.kind, e.pool ?? e.name, e.amount ?? e.after]);

// --- new -------------------------------------------------------------------------
test('new makes a version 2 document: pools at their maxima, house rules from the basis', () => {
    const { dslKey, encounter, generatedUids } = ok('new', { dsl: [RULES], ships: { a: { name: 'Invented Ship', build: build() }, b: { build: build() } } });
    const { actors, ...rest } = encounter;
    assert.deepEqual(rest, { schemaVersion: 2, kind: 'encounter', system: 'rt2', basis: 'campaign', round: 1, dslKey, environment: { circumstances: [] }, relations: {} });
    assert.deepEqual(actors.a.pools, { integrity: { cur: 45, max: 45 }, population: { cur: 100, max: 100 }, morale: { cur: 100, max: 100 } });
    assert.deepEqual([actors.a.name, actors.b.name], ['Invented Ship', 'b']);
    assert.deepEqual([actors.a.build.houseRules, actors.a.derived.current.armour], [true, 10]);
    assert.deepEqual(generatedUids, {});

    const book = ok('new', { dslKey, basis: 'book', ships: { a: { build: build({ houseRules: true }) } } }).encounter;
    assert.deepEqual([book.basis, book.actors.a.build.houseRules, book.actors.a.derived.current.armour], ['book', false, 12]);
    assert.deepEqual(JSON.parse(JSON.stringify(encounter)), encounter);
});

test('new gives parts without a uid one that is free, says so, and keeps their parameters', () => {
    const ship = build({ parts: [{ name: 'First', refs: [], params: { 'inv:x': [2] } }, { uid: 'p1', name: 'Taken', refs: [] }, { name: 'Third', refs: [] }],
        modifierSources: [{ name: 'Orders', refs: ['inv:x'], kind: 'other', params: { 'inv:x': { n: 3 } } }] });
    const { encounter, generatedUids } = ok('new', { dsl: [RULES], ships: { a: { build: ship } } });
    const own = encounter.actors.a.build;
    assert.deepEqual(own.parts.map((p) => p.uid), ['p2', 'p1', 'p3']);
    assert.deepEqual(generatedUids, { a: { p2: 'First', p3: 'Third' } });
    assert.deepEqual([own.parts[0].params, own.modifierSources[0].params], [{ 'inv:x': [2] }, { 'inv:x': { n: 3 } }]);
    assert.equal(ship.parts[0].uid, undefined);
});

test('a test is made on the Crew Rating as it stands: the build\'s, with the modifiers that count now; a seat set by the caller goes before it', () => {
    const extra = 'component "Drill Hall" { meta { ref "inv:hall" } on ship_build.MODIFIERS then modify stat("crew_rating") +5; modify stat("crew_rating") +10 for allies(5) }\n';
    const ship = build({ crewRating: 40, modifierSources: [{ name: 'Orders', uid: 'a2', refs: ['inv:hall'], kind: 'component' }] });
    const encounter = fresh({ extra, ship });
    assert.deepEqual(encounter.actors.a.seats, {});                              // `new` writes no number of its own
    const target = (doc, more) => apply(doc, ['require_test "Command" 0 "panic"'], more).events.at(-1).target;
    assert.equal(target(encounter), 45);
    const hurt = apply(encounter, ['component named("Invented Plate") becomes destroyed']).encounter;
    assert.equal(target(hurt), 40);
    assert.equal(target(apply(hurt, ['component named("Invented Plate") becomes intact']).encounter), 45);
    const seated = set(encounter, { actor: 'a', seats: { crew: { crew_rating: 30 } } }).encounter;
    assert.deepEqual([target(seated), target(seated, { inputs: { seatTarget: 62 } }), target(set(seated, { actor: 'a', seats: { crew: null } }).encounter)], [30, 62, 45]);
    const given = ok('new', { dsl: [RULES + extra], ships: { a: { build: ship, seats: { crew: { crew_rating: 25 } } } } }).encounter;
    assert.deepEqual([given.actors.a.seats, target(given)], [{ crew: { crew_rating: 25 } }, 25]);
    const test = 'require_test "Command" 0 "panic"';
    const tested = apply(encounter, [test], { forcedRolls: { 'test:Command': 39 } });
    assert.deepEqual([tested.events[0].target, tested.events[0].success, tested.events[0].dos], [45, true, 2]);      // rt2 degrees
    assert.deepEqual(tested.findings, []);
    const passed = apply(encounter, [`${test} on_pass lose population 2; emit "Calm", "order holds"`], { forcedRolls: { 'test:Command': 39 } });
    assert.deepEqual([summary(passed.events.slice(1)), passed.log.at(-1).report], [[['lose', 'population', 2]], 'Calm']);

    const untold = ok('apply', { encounter, actor: 'b', effects: [test] });
    assert.deepEqual([untold.events[0].target, untold.findings], [0, [{ kind: 'no_test_target', actor: 'b', skill: 'Command' }]]);
    assert.deepEqual(ok('apply', { encounter, actor: 'b', effects: [test], inputs: { seatTarget: 0 } }).findings, []);
    refused('new', { dsl: [RULES], ships: { a: { build: build({ crewRating: 'Crack' }) } } }, /ships\.a\.build\.crewRating must be a number.*"Crack"/);
});

test('new refuses what it cannot place, and names it', () => {
    const ships = { a: { build: build() } };
    const bad = (more, match) => refused('new', { dsl: [RULES], ships, ...more }, match);
    bad({ system: 'rt9' }, /Unknown system "rt9"/);
    bad({ basis: 'home' }, /basis: unknown value "home"/);
    bad({ ships: {} }, /at least one ship/);
    bad({ ships: undefined }, /ships must be an object/);
    bad({ ships: { 'a>b': { build: build() } } }, /'a>b'/);
    bad({ ships: { a: { bild: build() } } }, /ships\.a has an unknown field 'bild'/);
    bad({ ships: { a: {} } }, /ships\.a\.build must be an object/);
    bad({ ships: { a: { build: build({ parts: [{ uid: 'x', name: 'One' }, { uid: 'x', name: 'Two' }] }) } } }, /'x' is taken/);
    bad({ ships: { a: { build: build({ parts: Array(MAX_SHIP_ENTRIES + 1).fill({}) }) } } }, /ships\.a\.build\.parts has 501 entries/);
    bad({ relations: { 'a>z': { range: 3 } } }, /unknown actor 'z'/);
    bad({ enviroment: {} }, /unknown field 'enviroment'/);
    refused('new', { dslKey: 'gone', ships }, /unknown dslKey: send the rules again/);
});

// --- apply -----------------------------------------------------------------------
test('apply runs effects through the kernel and leaves the given document alone', () => {
    const encounter = fresh({ extra: CHAIN });
    const before = structuredClone(encounter);
    const out = apply(encounter, ['lose integrity 3']);
    assert.deepEqual(Object.keys(out), ['encounter', 'events', 'findings', 'undecided', 'log', 'rollTrace', 'unused']);
    assert.deepEqual(summary(out.events), [['lose', 'integrity', 3], ['lose', 'population', 3], ['lose', 'morale', 3]]);
    assert.deepEqual([cur(out.encounter, 'integrity'), cur(out.encounter, 'population'), cur(out.encounter, 'morale'), cur(out.encounter, 'morale', 'b')], [42, 97, 97, 100]);
    assert.deepEqual(encounter, before);
    assert.deepEqual(Object.keys(out.encounter), Object.keys(encounter));
});

test('text and records mix, in order; the dice of a statement can be forced', () => {
    const extra = 'register status { "Shaken" }\nregister counter { "hits" }\n';
    const { encounter, events, rollTrace } = apply(fresh({ extra }), [
        'lose morale 1d5 cause "fire"', { kind: 'restore', pool: 'morale', amount: 1 }, 'apply_status "Shaken" duration 2',
        { kind: 'counter', name: 'hits', op: '+=', value: 2 }, { kind: 'component', selector: { by: 'named', name: 'Invented Plate' }, flag: 'on_fire', on: true },
        'component chosen becomes damaged',
    ], { forcedRolls: { apply: 4 }, inputs: { component: 'a1' } });
    assert.deepEqual(events.map((e) => e.kind), ['lose', 'restore', 'status', 'counter', 'component', 'component']);
    assert.deepEqual([events[0].amount, events[0].cause, rollTrace.map((t) => t.label)], [4, 'fire', ['apply']]);
    const ship = encounter.actors.a;
    assert.deepEqual([ship.pools.morale.cur, ship.counters, ship.components], [97, { hits: 2 }, { a2: { onFire: true }, a1: { state: 'damaged' } }]);
    assert.deepEqual(ship.statuses, [{ name: 'Shaken', severity: null, duration: 2 }]);
    assert.equal(ship.derived.current.speed, 4);
});

test('a bad effect, wherever it stands, is a 400 that names it, and nothing is applied', () => {
    const extra = 'register status { "Shaken" }\nregister counter { "hits" }\nroll_table "Mishaps" { die 1d5 1-5: "Bang" }\n';
    const encounter = fresh({ extra });
    const bad = (effect, match) => refused('apply', { encounter, actor: 'a', effects: ['lose morale 1', effect] }, match);
    bad('lose hull 3', /effects\[1\] \(lose hull 3\): Unknown pool 'hull'/);
    bad('lose morale 3; lose morale 2', /one effect and nothing after it/);
    bad('cancel change', /Expected an effect/);
    bad('require_test "Command" 0 "x" on_pass add modifier "q" = 1', /on_pass list may hold only effects/);
    bad('lose morale moral', /Unknown fact 'moral'/);
    bad('apply_status "Shakn"', /"Shakn" is not a registered status/);
    bad('set counter "hit" = 1', /"hit" is not a registered counter/);
    bad('roll_on "Mishap"', /unknown table "Mishap" \(known: Mishaps\)/);
    bad('roll_on "Mishaps" row "Bong"', /no row "Bong"/);
    bad('require_test "Command" 0 "x" => roll_on "Nope"', /unknown table "Nope"/);
    bad({ kind: 'lose', pool: 'morale', amount: 'x' }, /effects\[1\]\.amount must be a number, 0 or more \(received "x"\)/);
    bad({ kind: 'lose', pool: 'morale', amount: -1 }, /0 or more/);
    bad({ kind: 'lose', pool: 'hull', amount: 1 }, /pool: unknown value "hull"/);
    bad({ kind: 'explode' }, /unknown kind of effect "explode"/);
    bad({ kind: 'constructor' }, /unknown kind of effect "constructor"/);
    bad({ kind: 'status', name: 'Shakn' }, /"Shakn" is not a registered status/);
    bad({ kind: 'status', name: 'Shaken', duration: 0 }, /duration must be a number, 1 or more/);
    bad({ kind: 'counter', name: 'hit', value: 1 }, /"hit" is not a registered counter/);
    bad({ kind: 'table', table: 'Mishap' }, /unknown table "Mishap"/);
    bad({ kind: 'component', selector: { by: 'nearest' }, state: 'damaged' }, /selector\.by: unknown value "nearest"/);
    bad({ kind: 'component', selector: { by: 'chosen' }, state: 'broken' }, /state: unknown value "broken"/);
    bad({ kind: 'component', selector: { by: 'chosen' }, flag: 'on_fire' }, /\.on must be true or false/);
    bad({ kind: 'component', selector: { by: 'chosen' } }, /either a state or a flag/);
    bad(7, /effects\[1\] must be an object/);
});

test('an effect record carries no parsed actions and none of the kernel\'s own options', () => {
    const encounter = fresh();
    const lose = { kind: 'lose', pool: 'morale', amount: 1 }, tested = { kind: 'test', characteristic: 'Command' };
    for (const effect of [{ ...lose, chain: [] }, { ...lose, replaced: [] }, { ...lose, indirect: true }, { ...lose, args: {} }, { ...lose, part: 'a1' },
        { ...tested, onPass: [{ type: 'Action', action: 'lose', pool: 'morale', value: { type: 'Number', value: 1 } }] }, { ...tested, onFailDamage: 3 }]) {
        const field = Object.keys(effect).at(-1);
        refused('apply', { encounter, actor: 'a', effects: [effect] }, new RegExp(`unknown field '${field}'`));
    }
    refused('apply', { encounter, actor: 'a', effects: [{ ...tested, onFailApply: { name: 'X', onPass: [] } }] }, /onFailApply has an unknown field 'onPass'/);
});

test('every kind of effect the kernel knows can be sent as a record', () => {
    assert.deepEqual([...EFFECT_RECORDS].sort(), effectKinds().sort());
});

test('apply refuses an unknown actor, input, field and document', () => {
    const encounter = fresh();
    const bad = (more, match) => refused('apply', { encounter, actor: 'a', effects: ['lose morale 1'], ...more }, match);
    bad({ actor: 'nobody' }, /Unknown actor "nobody" \(known: a, b\)/);
    bad({ actor: 'constructor' }, /Unknown actor "constructor"/);
    bad({ actor: undefined }, /Unknown actor/);
    bad({ effects: 'lose morale 1' }, /effects must be an array/);
    bad({ inputs: { component: 'zz' } }, /no component "zz" \(known: a1, a2\)/);
    bad({ inputs: { seatTarget: 'x' } }, /inputs\.seatTarget must be a number/);
    bad({ inputs: { seat: 40 } }, /inputs has an unknown field 'seat'/);
    bad({ forcedrolls: {} }, /unknown field 'forcedrolls'/);
    bad({ encounter: undefined }, /unknown dslKey/);
    bad({ encounter: { ...encounter, schemaVersion: 1 } }, /must be a ship encounter/);
    bad({ encounter: { ...encounter, actors: { a: { type: 'character' } } } }, /encounter\.actors\.a: only ships/);
    bad({ encounter: { ...encounter, actors: { a: { ...encounter.actors.a, pools: {} } } } }, /actors\.a\.pools\.morale must be an object/);
    for (const dsl of ['garbage {', [7], {}, null]) bad({ dsl }, /dsl must be an array of rule texts/);
    refused('new', { dsl: 'garbage {', dslKey: encounter.dslKey, ships: { a: { build: build() } } }, /dsl must be an array of rule texts/);
});

test('a forced die that is never rolled is listed as unused', () => {
    const encounter = fresh();
    assert.deepEqual(apply(encounter, ['lose morale 1'], { forcedRolls: { nope: 3 } }).unused, ['nope']);
    assert.deepEqual(ok('tick', { encounter, forcedRolls: { nope: 3 } }).unused, ['nope']);
});

test('a modifier whose condition the document does not answer is listed, not counted', () => {
    const ship = build({ modifierSources: [{ name: 'Orders', refs: [], kind: 'other' }] });
    const out = apply(fresh({ extra: 'ship "Near" { on ship_build.MODIFIERS when within(5) then modify loss("morale") -1 }\n', ship }), ['lose morale 3']);
    assert.deepEqual([out.events[0].amount, out.undecided.length, out.undecided[0].delta], [3, 1, -1]);
});

test('an encounter whose rules are gone asks for them, and takes them again', () => {
    const extra = '# only here\n' + CHAIN;
    const encounter = fresh({ extra });
    const lost = { ...encounter, dslKey: 'gone' };
    refused('apply', { encounter: lost, actor: 'a', effects: [] }, /unknown dslKey: send the rules again/);
    const out = apply(lost, ['lose integrity 1'], { dsl: [RULES + extra] });
    assert.equal(out.events.length, 3);
    assert.ok(_SHIP_RULES.has(out.encounter.dslKey));

    const other = apply(encounter, [], { dsl: [RULES + 'ship "Slow" { on ship_build.DERIVED then set speed += 0 - 1; set integrity += 0 - 5 }'] });       // other rules: derived again
    assert.deepEqual([other.encounter.actors.a.derived.current.speed, other.encounter.actors.b.derived.current.speed], [6, 6]);
    assert.deepEqual(other.events.map((e) => [e.kind, e.actor, e.before, e.after]), [['pool_capped', 'a', 45, 40], ['pool_capped', 'b', 45, 40]]);
});

test('a source, and the relation to it, decide the conditions on range and arc', () => {
    const extra = `ship "Near" { on ship_build.MODIFIERS when within(5) then modify loss("morale") -1
  when arc("prow") then modify loss("population") -1 }
ship "Grudge" { on ship_change.BEFORE when change.is("integrity") and source.faction == "Ork" and relation.range == 4 then set change = 9 }\n`;
    const orders = { modifierSources: [{ name: 'Orders', refs: [], kind: 'other' }] };
    const encounter = ok('new', { dsl: [RULES + extra], ships: { a: { build: build(orders) }, b: { build: build({ faction: 'Ork' }) } } }).encounter;
    const lost = (doc, more, pool = 'morale') => { const { events: [e], undecided } = apply(doc, [`lose ${pool} 3`], more); return [e.amount, undecided.length, e.source]; };
    assert.deepEqual(lost(encounter, {}), [3, 1, null]);
    assert.deepEqual(lost(encounter, { source: 'b' }), [3, 1, 'b']);
    assert.deepEqual(lost(encounter, { source: 'b', relation: { distance: 4 } }), [2, 0, 'b']);
    assert.deepEqual(lost(encounter, { source: 'b', relation: { distance: 6 } }), [3, 0, 'b']);
    assert.deepEqual(lost(encounter, { source: 'b', relation: { arc: 'prow' } }, 'population'), [2, 0, 'b']);
    assert.deepEqual(lost(encounter, { source: 'b', relation: { distance: 4 } }, 'integrity'), [9, 0, 'b']);       // the scopes `source` and `relation`
    assert.deepEqual(lost(encounter, { source: 'b', relation: { distance: 6 } }, 'integrity'), [3, 0, 'b']);

    // the document's own relation answers too; the request's goes over it, field by field, and is not kept
    const near = set(encounter, { relations: { 'a>b': { range: 4, arc: 'prow' } } }).encounter;
    assert.deepEqual(lost(near, { source: 'b' }), [2, 0, 'b']);
    assert.deepEqual([lost(near, { source: 'b', relation: { distance: 6 } }), lost(near, { source: 'b', relation: { distance: 6 } }, 'population')], [[3, 0, 'b'], [2, 0, 'b']]);
    assert.deepEqual(apply(near, ['lose morale 1'], { source: 'b', relation: { distance: 6 } }).encounter.relations, near.relations);
    // a record goes the same way as text
    assert.equal(apply(encounter, [{ kind: 'lose', pool: 'morale', amount: 3 }], { source: 'b', relation: { distance: 4 } }).events[0].amount, 2);

    const bad = (more, match) => refused('apply', { encounter, actor: 'a', effects: [], ...more }, match);
    bad({ source: 'nobody' }, /source: unknown actor "nobody"/);
    bad({ relation: { distance: 4 } }, /relation needs a source/);
    bad({ source: 'b', relation: { range: 4 } }, /relation has an unknown field 'range'/);
    bad({ source: 'b', relation: { distance: 'x' } }, /relation\.distance must be a number/);
    bad({ source: 'b', relation: { arc: 'dorsal' } }, /relation\.arc: unknown value "dorsal"/);
    refused('tick', { encounter, source: 'nobody' }, /source: unknown actor "nobody"/);
});

test('tick takes a source too', () => {
    const extra = `ship "Near" { on ship_build.MODIFIERS when within(5) then modify loss("morale") -1 }
ship "Dread" { on upkeep.ROUND_END then lose morale 3 }\n`;
    const encounter = fresh({ extra, ship: build({ modifierSources: [{ name: 'Orders', refs: [], kind: 'other' }] }), relations: { 'a>b': { range: 4 } } });
    const amounts = (more) => { const out = ok('tick', { encounter, ...more }); return [out.events.map((e) => [e.amount, e.source]), out.undecided.length]; };
    assert.deepEqual(amounts({}), [[[3, null], [3, null]], 1]);
    assert.deepEqual(amounts({ source: 'b' }), [[[2, 'b'], [3, 'b']], 0]);
});

test('the document\'s `derived` is never read: every route derives the ships from their builds', () => {
    const encounter = fresh({ extra: 'ship "Dread" { on upkeep.ROUND_END then lose morale 3 }\n' });
    const plant = { text: null, source: 'Planted', parsed: [{ stat: 'x', delta: 50, typed: { target: { kind: 'loss', name: 'morale' }, for: { kind: 'ship' }, dice: { count: 1e9, sides: 10, bonus: 0 } } }] };
    const forged = structuredClone(encounter);
    forged.actors.a.derived.modifiers.push(plant);
    forged.actors.a.derived.current.speed = 99;
    const bare = structuredClone(encounter);
    for (const ship of Object.values(bare.actors)) delete ship.derived;
    for (const [route, more] of [['apply', { actor: 'a', effects: ['lose morale 3'] }], ['set', { actor: 'a', pools: { morale: 50 } }], ['tick', {}]]) {
        const honest = ok(route, { encounter, ...more });
        assert.deepEqual(honest.encounter.actors.a.derived, encounter.actors.a.derived);
        assert.deepEqual(ok(route, { encounter: forged, ...more }), honest, route);
        assert.deepEqual(ok(route, { encounter: bare, ...more }), honest, route);
    }
    const over = structuredClone(encounter);
    over.actors.a.pools.morale = { cur: 900, max: 900 };                          // nor is a maximum the build does not give
    const out = apply(over, []);
    assert.deepEqual([out.encounter.actors.a.pools.morale, out.events.map((e) => [e.kind, e.before, e.after])], [{ cur: 100, max: 100 }, [['pool_capped', 900, 100]]]);
    const broken = (change) => { const doc = structuredClone(encounter); change(doc.actors.a.build); return { encounter: doc, actor: 'a', effects: [] }; };
    refused('apply', broken((b) => { b.parts = 'x'; }), /actors\.a\.build\.parts must be an array/);
    refused('apply', broken((b) => { delete b.parts[0].uid; }), /actors\.a\.build\.parts\[0\]\.uid must be a name/);
});

test('circumstances are kept once each, and at most 100 may be sent', () => {
    const encounter = fresh({ extra: 'register circumstance { "fog" }\nship "Blind" { on ship_build.DERIVED when has_circumstance("murk") then set detection += 0 - 3 }\n' });
    assert.deepEqual(set(encounter, { environment: { circumstances: ['fog', 'murk', 'fog'] } }).encounter.environment, { circumstances: ['fog', 'murk'] });
    assert.equal(set(encounter, { environment: { circumstances: Array(100).fill('fog') } }).encounter.environment.circumstances.length, 1);
    refused('set', { encounter, environment: { circumstances: Array(101).fill('fog') } }, /environment\.circumstances has 101 entries \(at most 100\)/);
    refused('set', { encounter, environment: { circumstances: ['fgo'] } }, /"fgo" is not a registered circumstance/);
});

test('the dice of one effect, and of one request, have a limit', () => {
    const encounter = fresh();
    refused('apply', { encounter, actor: 'a', effects: ['lose morale 101d6'] }, /at most 100 dice/);
    assert.equal(apply(encounter, ['lose morale 100d6']).rollTrace.length, 100);
    refused('apply', { encounter, actor: 'a', effects: Array(101).fill('lose morale 100d6') }, /more than 10000 dice/);
});

test('the state of play in a document is checked as `set` checks it, on every route', () => {
    const encounter = fresh({ extra: 'register counter { "hits" }\nregister status { "Lamed" }\nregister toggle { "silent" }\nregister role { "helm" }\nregister circumstance { "fog" }\n' });
    const bad = (change, match) => {
        const doc = structuredClone(encounter);
        change(doc.actors.a, doc);
        for (const [route, more] of [['apply', { actor: 'a', effects: [] }], ['set', {}], ['tick', {}]]) refused(route, { encounter: doc, ...more }, match);
    };
    bad((a) => { a.counters = { hits: 'x' }; }, /encounter\.actors\.a\.counters\.hits must be a number/);
    bad((a) => { a.components = { zz: { state: 'damaged' } }; }, /encounter\.actors\.a\.components: .*no component "zz"/);
    bad((a) => { a.components = { a1: { state: 'bent' } }; }, /actors\.a\.components\.a1\.state: unknown value "bent"/);
    bad((a) => { a.components = { a1: { foo: 1 } }; }, /actors\.a\.components\.a1 has an unknown field 'foo'/);
    bad((a) => { a.components = { a1: 'x' }; }, /actors\.a\.components\.a1 must be an object/);
    bad((a) => { a.components = { a1: null }; }, /actors\.a\.components\.a1 must be an object/);
    bad((a) => { a.pools.hull = { cur: 1, max: 1 }; }, /actors\.a\.pools has an unknown field 'hull'/);
    bad((a) => { a.pools.morale = { cur: 'x', max: 100 }; }, /actors\.a\.pools\.morale\.cur must be a number/);
    bad((a) => { a.pools.morale = { cur: 5 }; }, /actors\.a\.pools\.morale\.max must be a number/);
    bad((a) => { a.statuses = [{ name: 'Lamed', duration: '1' }]; }, /actors\.a\.statuses\[0\]\.duration must be a number/);
    bad((a) => { a.statuses = [{ name: 'Lamed', severity: 'x' }]; }, /actors\.a\.statuses\[0\]\.severity must be a number/);
    bad((a) => { a.statuses = [{ name: 'Lamed', onPass: [] }]; }, /actors\.a\.statuses\[0\] has an unknown field 'onPass'/);
    bad((a) => { a.toggles = { silent: 'yes' }; }, /actors\.a\.toggles\.silent must be true or false/);
    bad((a) => { a.seats = { helm: 40 }; }, /actors\.a\.seats\.helm must be an object/);
    bad((a) => { a.ledger = {}; }, /encounter\.actors\.a has an unknown field 'ledger'/);
    bad((a, doc) => { doc.weather = 1; }, /encounter has an unknown field 'weather'/);
    bad((a) => { a.build.conditions = 'x'; }, /actors\.a\.build\.conditions must be an array/);
    bad((a) => { a.build.parts[1].uid = 'a1'; }, /build\.parts\[1\]\.uid: 'a1' is taken/);
    for (const uid of ['__proto__', 'constructor', 'prototype']) bad((a) => { a.build.parts[0].uid = uid; }, new RegExp(`parts\\[0\\]\\.uid: '${uid}' cannot be a uid`));
});

test('the lists of a build are lists of names; its circumstances are held to the environment\'s limits', () => {
    const extra = 'register circumstance { "fog" }\n';
    const bad = (more, match) => refused('new', { dsl: [RULES + extra], ships: { a: { build: build(more) } } }, match);
    bad({ conditions: 'x' }, /ships\.a\.build\.conditions must be an array/);
    bad({ damaged: 5 }, /ships\.a\.build\.damaged must be an array/);
    bad({ damaged: [5] }, /ships\.a\.build\.damaged\[0\] must be a name/);
    for (const field of ['circumstances', 'situations']) {
        bad({ [field]: 7 }, new RegExp(`ships\\.a\\.build\\.${field} must be an array`));
        bad({ [field]: Array(101).fill('fog') }, new RegExp(`build\\.${field} has 101 entries \\(at most 100\\)`));
        bad({ [field]: ['fgo'] }, /"fgo" is not a registered circumstance/);
        assert.deepEqual(fresh({ extra, ship: build({ [field]: ['fog', 'fog'] }) }).actors.a.build[field], ['fog']);
    }
    bad({ parts: [{ uid: 'constructor', name: 'X' }] }, /parts\[0\]\.uid: 'constructor' cannot be a uid/);
});

test('every document the engine hands back is one it takes: a rule cannot leave a status that is no status', () => {
    const extra = 'ship "Odd" { on upkeep.ROUND_END then apply_status "Loud" value "very"; apply_status "There" location true; apply_status "Brief" duration 0; apply_status "Fine" value 2 }\n';
    const { encounter, findings } = ok('tick', { encounter: fresh({ extra }) });
    assert.deepEqual(encounter.actors.a.statuses.map((s) => s.name), ['Brief', 'Fine']);
    assert.deepEqual(findings[0], { kind: 'bad_amount', actor: 'a', status: 'Loud', field: 'severity', amount: 'very' });
    assert.deepEqual(findings[1], { kind: 'bad_amount', actor: 'a', status: 'There', field: 'location', amount: true });
    assert.deepEqual(ok('tick', { encounter }).encounter.actors.a.statuses.map((s) => s.name), ['Brief', 'Fine']);
});

test('a ship is derived the same each time: a build rule cannot roll', () => {
    const load = (rule) => refused('new', { dsl: [RULES + rule], ships: { a: { build: build() } } }, /cannot roll dice \(rule "Odds"\)/);
    load('ship "Odds" { on ship_build.DERIVED then set armour += 1d100 }');
    load('ship "Odds" { on ship_build.BASE then set morale = 1d100 }');
    const encounter = fresh();
    const [one, two, three] = [1, 2, 3].map(() => apply(encounter, [], { seed: 1 }).encounter.actors.a.derived);
    assert.deepEqual([two, three], [one, one]);
});

test('an apply takes at most 200 effects, and stops at the event limit with a finding', () => {
    const encounter = fresh({ extra: CHAIN });
    refused('apply', { encounter, actor: 'a', effects: Array(201).fill('lose morale 0') }, /effects has 201 entries \(at most 200\)/);
    assert.equal(apply(encounter, Array(200).fill('lose morale 0')).findings.length, 0);
    const out = apply(encounter, Array(200).fill('lose integrity 1'));
    assert.equal(out.events.length, MAX_RUN_EVENTS);
    assert.deepEqual(out.findings, [{ kind: 'event_limit', limit: MAX_RUN_EVENTS }]);
});

// --- set -------------------------------------------------------------------------
const set = (encounter, more) => ok('set', { encounter, ...more });

test('set edits a component, derives the ship again, and shows a pool the edit brought down', () => {
    const encounter = fresh();
    const { encounter: hurt, events } = set(encounter, { actor: 'a', components: { a2: { state: 'destroyed', on_fire: true }, a1: { disabled: true } } });
    const ship = hurt.actors.a;
    assert.deepEqual([ship.derived.current.integrity, ship.derived.nominal.integrity, ship.derived.current.speed], [40, 45, 4]);
    assert.deepEqual(ship.components, { a2: { state: 'destroyed', onFire: true }, a1: { disabled: true } });
    assert.deepEqual(events.map((e) => [e.kind, e.pool, e.before, e.after]), [['pool_capped', 'integrity', 45, 40]]);
    assert.equal(encounter.actors.a.derived.current.integrity, 45);

    const mended = set(hurt, { actor: 'a', components: { a2: null, a1: { disabled: false } } }).encounter.actors.a;       // null puts it right
    assert.deepEqual([mended.derived.current.integrity, mended.derived.current.speed, mended.pools.integrity], [45, 7, { cur: 40, max: 45 }]);
    assert.deepEqual(mended.components.a2, { state: 'intact', onFire: false, depressurised: false, disabled: false });
});

test('set edits statuses, toggles and the environment, and derivation follows each', () => {
    const extra = `register circumstance { "fog", "own" }\nregister toggle { "silent" }\nregister status { "Lamed" }
ship "Limp" { on ship_build.DERIVED when has_condition("Lamed") then set speed += 0 - condition_severity("Lamed") }
ship "Quiet" { on ship_build.DERIVED when toggle("silent", false) then set detection += 1 }
ship "Blind" { on ship_build.DERIVED when has_circumstance("murk") then set detection += 0 - 3 }
ship "Fog" { on ship_build.MODIFIERS when in("fog") then modify loss("morale") -1 }\n`;
    const encounter = fresh({ extra, ship: build({ circumstances: ['own'], modifierSources: [{ name: 'Orders', refs: [], kind: 'other' }] }) });
    const line = (e, key = 'a') => e.actors[key].derived.current;
    const active = (e) => e.actors.a.derived.modifiers[0].parsed[0].active;
    assert.equal(active(encounter), false);

    const lamed = set(encounter, { actor: 'a', statuses: [{ name: 'Lamed', severity: 2 }] }).encounter;
    assert.deepEqual([line(lamed).speed, lamed.actors.a.statuses], [5, [{ name: 'Lamed', severity: 2, duration: null }]]);
    assert.equal(line(set(lamed, { actor: 'a', statuses: [] }).encounter).speed, 7);
    const quiet = set(encounter, { actor: 'a', toggles: { silent: true } }).encounter;
    assert.equal(line(quiet).detection, 6);
    assert.equal(line(set(quiet, { actor: 'a', toggles: { silent: null } }).encounter).detection, 5);

    const murky = set(encounter, { environment: { circumstances: ['murk', 'fog'] } }).encounter;           // "murk": not registered, but a rule asks for it
    assert.deepEqual([line(murky).detection, line(murky, 'b').detection, active(murky)], [2, 2, true]);
    assert.deepEqual(murky.actors.a.build.circumstances, ['own']);
    assert.equal(line(apply(murky, ['component named("Invented Plate") becomes damaged']).encounter).detection, 2);   // and stays so in play
    assert.equal(active(set(murky, { environment: {} }).encounter), false);
    const begun = fresh({ extra, environment: { circumstances: ['fog'] }, ship: build({ modifierSources: [{ name: 'Orders', refs: [], kind: 'other' }] }) });
    assert.equal(active(begun), true);
});

test('set edits pools, seats and relations', () => {
    const encounter = fresh();
    const { encounter: out, events } = set(encounter, { actor: 'a', pools: { morale: 70, integrity: { cur: 10 } }, seats: { crew: { crew_rating: 30 } },
        relations: { 'a>b': { range: 6, arc: 'prow' } } });
    assert.deepEqual([out.actors.a.pools.morale, out.actors.a.pools.integrity], [{ cur: 70, max: 100 }, { cur: 10, max: 45 }]);
    assert.deepEqual([out.actors.a.seats, out.relations, events], [{ crew: { crew_rating: 30 } }, { 'a>b': { range: 6, arc: 'prow', facing: null } }, []]);
    const cleared = set(out, { actor: 'a', seats: { crew: null }, relations: { 'a>b': null } }).encounter;
    assert.deepEqual([cleared.actors.a.seats, cleared.relations], [{}, {}]);
    // the maximum the edit leads to is the one that holds
    refused('set', { encounter, actor: 'a', components: { a2: { state: 'damaged' } }, pools: { integrity: 45 } }, /pools\.integrity: 45 is above the ship's maximum of 40/);
});

test('set gives a ship another build and keeps its state in play', () => {
    const hurt = set(fresh(), { actor: 'a', components: { a1: { state: 'damaged' }, a2: { onFire: true } } }).encounter;
    const { encounter, events, generatedUids } = set(hurt, { actor: 'a', build: build({ crewRating: 35, parts: [build().parts[0], { name: 'New Part', refs: [] }] }) });
    const ship = encounter.actors.a;
    assert.deepEqual([ship.components, ship.derived.current.speed, ship.build.houseRules], [{ a1: { state: 'damaged' } }, 4, true]);
    assert.deepEqual([generatedUids, ship.seats, ship.build.crewRating], [{ a: { p1: 'New Part' } }, {}, 35]);
    assert.deepEqual(events.map((e) => [e.kind, e.before, e.after]), [['pool_capped', 45, 40]]);
    const hulk = set(encounter, { actor: 'a', build: { hull: { stats: null }, parts: [] } }).encounter.actors.a;
    assert.deepEqual(hulk.pools.integrity, { cur: null, max: null });
});

test('a part whose uid was made up does not hand its damage to a part of another build', () => {
    const parts = (...names) => names.map((name) => (name.includes(':') ? { uid: name.split(':')[0], name: name.split(':')[1], refs: [] } : { name, refs: [] }));
    const encounter = fresh({ ship: build({ parts: parts('Pump', 'k:Kept') }) });
    assert.deepEqual(encounter.actors.a.generatedUids, ['p1']);
    const hurt = set(encounter, { actor: 'a', components: { p1: { state: 'damaged' }, k: { onFire: true } } }).encounter;
    const swap = (...names) => set(hurt, { actor: 'a', build: build({ parts: parts(...names) }) }).encounter.actors.a;
    assert.deepEqual([swap('Lamp', 'k:Kept').components, swap('Lamp', 'k:Kept').generatedUids], [{ k: { onFire: true } }, ['p1']]);
    assert.deepEqual([swap('p1:Lamp').components, swap('p1:Lamp').generatedUids], [{}, []]);       // made up in the one, given in the other
});

test('set refuses what is not there, and names it', () => {
    const encounter = fresh({ extra: 'register circumstance { "fog" }\nregister toggle { "silent" }\nregister role { "helm" }\nregister status { "Lamed" }\n' });
    const bad = (more, match) => refused('set', { encounter, actor: 'a', ...more }, match);
    bad({ actor: 'nobody', pools: { morale: 1 } }, /Unknown actor "nobody"/);
    bad({ actor: undefined, pools: { morale: 1 } }, /actor must name the ship whose pools to set/);
    bad({ hull: 3 }, /unknown field 'hull'/);
    bad({ pools: { hull: 3 } }, /pools has an unknown field 'hull'/);
    bad({ pools: { morale: 'x' } }, /pools\.morale must be a number/);
    bad({ pools: { morale: { cur: 3, max: 200 } } }, /unknown field 'max'/);
    bad({ pools: { morale: 101 } }, /above the ship's maximum of 100/);
    bad({ components: { zz: { state: 'damaged' } } }, /no component "zz"/);
    bad({ components: { a1: { state: 'bent' } } }, /state: unknown value "bent"/);
    bad({ components: { a1: { burning: true } } }, /unknown field 'burning'/);
    bad({ toggles: { silnt: true } }, /"silnt" is not a registered toggle/);
    bad({ toggles: { silent: 1 } }, /toggles\.silent must be true or false/);
    bad({ seats: { hlm: { crew_rating: 3 } } }, /"hlm" is not a registered role/);
    bad({ seats: { crew: { rating: 3 } } }, /unknown field 'rating'/);
    bad({ statuses: [{ name: 'Lame' }] }, /"Lame" is not a registered status/);
    bad({ statuses: [{ name: 'Lamed' }, { name: 'Lamed' }] }, /"Lamed" is listed twice/);
    bad({ environment: { circumstances: ['fgo'] } }, /"fgo" is not a registered circumstance/);
    bad({ relations: { 'a>nobody': {} } }, /unknown actor 'nobody'/);
    bad({ relations: { a: {} } }, /must name two ships/);
    bad({ relations: { 'a>b': { arc: 'dorsal' } } }, /arc: unknown value "dorsal"/);
    bad({ relations: { 'a>b': { range: -1 } } }, /range must be a number, 0 or more/);
});

// --- tick ------------------------------------------------------------------------
test('tick runs the round\'s end, ages statuses, resets counters, and starts the next round', () => {
    const extra = `register counter { "absorbed" reset round, "kept" }
ship "Burning" { on upkeep.ROUND_END when has_condition("Fire Aboard") then lose morale 1 cause "fire" }
ship "Dawn" { on upkeep.ROUND_START when counter("absorbed") == 0 and not has_condition("Shaken") then restore population 1 }
ship "Limp" { on ship_build.DERIVED when has_condition("Shaken") then set speed += 0 - 2 }\n`;
    let doc = fresh({ extra });
    doc = set(doc, { actor: 'a', components: { a2: { onFire: true } }, statuses: [{ name: 'Shaken', duration: 1 }, { name: 'Dazed', duration: 2 }, { name: 'Lit' }], pools: { population: 90 } }).encounter;
    doc = apply(doc, ['set counter "absorbed" = 3', 'set counter "kept" = 2']).encounter;
    const before = structuredClone(doc);
    const out = ok('tick', { encounter: doc });
    const ship = out.encounter.actors.a;
    assert.deepEqual(out.events.map((e) => [e.actor, e.kind, e.pool ?? e.name, e.after]),
        [['a', 'lose', 'morale', 99], ['a', 'expired', 'Shaken', undefined], ['a', 'counter_reset', 'absorbed', 0], ['a', 'restore', 'population', 91], ['b', 'restore', 'population', 100]]);
    assert.deepEqual([out.encounter.round, ship.counters], [2, { absorbed: 0, kept: 2 }]);
    assert.deepEqual(ship.statuses, [{ name: 'Dazed', severity: null, duration: 1 }, { name: 'Lit', severity: null, duration: null }]);
    assert.deepEqual([doc.actors.a.derived.current.speed, ship.derived.current.speed], [5, 7]);                    // derived again once it expired
    assert.deepEqual(doc, before);
    assert.deepEqual(Object.keys(out), ['encounter', 'events', 'findings', 'undecided', 'log', 'rollTrace', 'unused']);
    assert.ok(out.log.some((l) => l.checkpoint === 'upkeep.ROUND_END' && l.effect === 'burning'));
});

test('a tick runs all four upkeep checkpoints, once a ship each, in order', () => {
    const steps = ['ROUND_END', 'TURN_END', 'ROUND_START', 'TURN_START'];
    const extra = 'register counter { "step" }\n' + [...steps].reverse().map((s, i) => `ship "At ${s}" { on upkeep.${s} then lose morale ${4 - i}; set counter "step" += 1 }\n`).join('');
    const doc = set(fresh({ extra }), { actor: 'a', statuses: [{ name: 'Brief', duration: 1 }] }).encounter;
    const { events, encounter } = ok('tick', { encounter: doc });
    assert.deepEqual(events.filter((e) => e.kind !== 'counter').map((e) => [e.actor, e.amount ?? e.kind]),
        [['a', 1], ['b', 1], ['a', 2], ['b', 2], ['a', 'expired'], ['a', 3], ['b', 3], ['a', 4], ['b', 4]]);
    assert.deepEqual([encounter.actors.a.counters.step, encounter.actors.b.counters.step], [4, 4]);
});

test('each ship has an event budget of its own at each step of a tick', () => {
    const steps = ['ROUND_END', 'TURN_END', 'ROUND_START', 'TURN_START'];
    const all = `register counter { "step" }\n` + steps.map((s) => `ship "At ${s}" { on upkeep.${s} then set counter "step" += 1; lose morale 1; lose population 1 }\n`).join('');
    const fleet = Object.fromEntries(Array.from({ length: MAX_SHIPS }, (_, i) => [`s${i}`, { build: build() }]));
    const { encounter } = ok('new', { dsl: [RULES + all], ships: fleet });
    const out = ok('tick', { encounter });
    assert.deepEqual(new Set(Object.values(out.encounter.actors).map((a) => JSON.stringify([a.counters.step, a.pools.morale.cur]))), new Set(['[4,96]']));
    assert.deepEqual([out.events.length, out.findings], [MAX_SHIPS * 12, []]);
    assert.ok(out.log.every((l) => l.actor in fleet));
    assert.equal(out.log.filter((l) => l.actor === 's49' && l.effect).length, 4);
    refused('new', { dsl: [RULES], ships: { ...fleet, more: { build: build() } } }, /ships has 51 entries \(at most 50\)/);
    refused('tick', { encounter: { ...encounter, actors: { ...encounter.actors, more: encounter.actors.s0 } } }, /encounter\.actors has 51 entries \(at most 50\)/);

    const runaway = `roll_table "Swarm" { die 1d5 1-5: "More" then ${Array(9).fill('lose morale 0').join('; ')}; roll_on "Swarm"; roll_on "Swarm" }
ship "Wild" { on upkeep.ROUND_END when has_condition("Wild") then roll_on "Swarm" }
ship "Calm" { on upkeep.ROUND_END when not has_condition("Wild") then lose morale 1 }
ship "Late" { on upkeep.TURN_END then lose population 1 }\n`;
    const wild = set(fresh({ extra: runaway }), { actor: 'a', statuses: [{ name: 'Wild' }] }).encounter;
    const ran = ok('tick', { encounter: wild });
    assert.equal(ran.events.filter((e) => e.actor === 'a').length, MAX_RUN_EVENTS + 1);
    assert.deepEqual(ran.findings.filter((f) => f.kind === 'event_limit'), [{ kind: 'event_limit', limit: MAX_RUN_EVENTS, actor: 'a', checkpoint: 'upkeep.ROUND_END' }]);
    assert.deepEqual([cur(ran.encounter, 'morale', 'b'), cur(ran.encounter, 'population'), cur(ran.encounter, 'population', 'b')], [99, 99, 99]);
});

test('a status applied during a tick starts to count down at the next', () => {
    const extra = ['ROUND_END', 'TURN_END', 'ROUND_START', 'TURN_START'].map((s) => `ship "At ${s}" { on upkeep.${s} when counter("on") == 1 then apply_status "${s}" duration 1 }\n`).join('')
        + 'register counter { "on" reset round }\nship "Again" { on upkeep.ROUND_END when counter("on") == 1 then apply_status "Renewed" duration 1 }\n';
    let doc = set(fresh({ extra }), { actor: 'a', statuses: [{ name: 'Renewed', duration: 1 }, { name: 'Old', duration: 1 }] }).encounter;
    doc = apply(doc, ['set counter "on" = 1']).encounter;
    const names = (e) => e.actors.a.statuses.map((s) => [s.name, s.duration]);
    const first = ok('tick', { encounter: doc }).encounter;
    assert.deepEqual(names(first), [['Renewed', 1], ['ROUND_END', 1], ['TURN_END', 1]]);      // applied again counts as applied
    assert.deepEqual(names(ok('tick', { encounter: first }).encounter), []);
});

test('a severity that decays is derived again, and may bring a pool down', () => {
    const extra = 'ship "Swell" { on ship_build.DERIVED when has_condition("Braced") then set integrity += condition_severity("Braced") * 5 - 10 }\n';
    const doc = set(fresh({ extra }), { actor: 'a', statuses: [{ name: 'Braced', severity: 2, decay: 1 }] }).encounter;
    const first = ok('tick', { encounter: doc });
    assert.deepEqual(first.events.map((e) => [e.kind, e.before, e.after, e.parent]), [['decayed', 2, 1, null], ['pool_capped', 45, 40, 'e1']]);
    const second = ok('tick', { encounter: first.encounter });
    assert.deepEqual([second.events.map((e) => [e.kind, e.reason]), second.encounter.actors.a.statuses], [[['expired', 'decay']], []]);
    assert.equal(second.encounter.actors.a.derived.current.integrity, 45);
});

test('an upkeep rule bound to a part runs for each working one, with that part and its parameters', () => {
    const extra = `keyword "Leaky" (n = 1) for component { meta { ref "inv:leak" } on upkeep.ROUND_END when component.craftsmanship == "Best" then lose population n; component this gains on_fire }\n`;
    const tank = (uid, params) => ({ uid, name: 'Tank', craftsmanship: 'Best', refs: ['inv:leak'], ...(params ? { params: { 'inv:leak': params } } : {}) });
    const doc = set(fresh({ extra, ship: build({ parts: [tank('t1', [3]), tank('t2'), tank('t3', [7])] }) }), { actor: 'a', components: { t3: { state: 'damaged' } } }).encounter;
    const { encounter, events } = ok('tick', { encounter: doc });
    assert.deepEqual(events.map((e) => [e.actor, e.kind, e.amount ?? e.uid]), [['a', 'lose', 3], ['a', 'component', 't1'], ['a', 'lose', 1], ['a', 'component', 't2']]);
    assert.deepEqual(encounter.actors.a.components, { t3: { state: 'damaged' }, t1: { onFire: true }, t2: { onFire: true } });
});

test('the rules of one step all see the ship as the step found it', () => {
    const extra = `ship "First" { on upkeep.ROUND_END then lose morale 40 }
ship "Second" { on upkeep.ROUND_END when below("morale", 70) then lose population 1 }\n`;
    const once = ok('tick', { encounter: fresh({ extra }) });
    assert.deepEqual([cur(once.encounter, 'morale'), cur(once.encounter, 'population')], [60, 100]);
    assert.equal(cur(ok('tick', { encounter: once.encounter }).encounter, 'population'), 99);
});

test('a ship encounter ticks whole rounds; what its rules leave undecided or cannot place comes back', () => {
    const extra = `ship "Near" { on ship_build.MODIFIERS when within(5) then modify loss("morale") -1 }
ship "Drill" { on upkeep.ROUND_END then lose morale 1; require_test "Command" 0 "panic" }\n`;
    const encounter = fresh({ extra, ship: build({ modifierSources: [{ name: 'Orders', refs: [], kind: 'other' }] }) });
    const out = ok('tick', { encounter, phase: 'ROUND_END', forcedRolls: { 'test:Command': [5, 6] } });
    assert.equal(out.undecided.length, 1);
    assert.deepEqual(out.findings.map((f) => [f.kind, f.actor]), [['no_test_target', 'a'], ['no_test_target', 'b']]);
    assert.deepEqual([out.rollTrace.length, out.unused], [2, []]);
    refused('tick', { encounter, phase: 'TURN_START' }, /ticks a whole round/);
    refused('tick', { encounter, actorKey: 'a' }, /unknown field 'actorKey'/);
});

test('a tick stops at its event total, however many ships run away', () => {
    const extra = `roll_table "Swarm" { die 1d5 1-5: "More" then ${Array(9).fill('lose morale 0').join('; ')}; roll_on "Swarm"; roll_on "Swarm" }
ship "Wild" { on upkeep.ROUND_END then roll_on "Swarm" }
ship "Late" { on upkeep.TURN_END then lose population 1 }\n`;
    const fleet = (n) => ok('new', { dsl: [RULES + extra], ships: Object.fromEntries(Array.from({ length: n }, (_, i) => [`s${i}`, { build: build() }])) }).encounter;
    const limits = (out) => out.findings.filter((f) => f.kind === 'event_limit');
    const full = MAX_TICK_EVENTS / MAX_RUN_EVENTS;                                  // so many ships use it up
    const out = ok('tick', { encounter: fleet(MAX_SHIPS) });
    assert.equal(out.events.length, MAX_TICK_EVENTS);
    assert.deepEqual(limits(out).filter((f) => f.scope), [{ kind: 'event_limit', limit: MAX_TICK_EVENTS, scope: 'tick', actor: `s${full - 1}`, checkpoint: 'upkeep.ROUND_END' }]);
    assert.ok(!out.events.some((e) => e.actor === `s${full}`));
    assert.deepEqual([out.encounter.round, cur(out.encounter, 'population', 's0')], [1, 100]);      // no later step was taken
    // below the total every ship and step has its turn
    const under = ok('tick', { encounter: fleet(full - 1) });
    assert.deepEqual([limits(under).some((f) => f.scope), under.encounter.round, cur(under.encounter, 'population', 's0')], [false, 2, 99]);
});

test('a status with a text duration stays until it is cleared', () => {
    const extra = 'register status { "Ablaze" }\nship "Limp" { on ship_build.DERIVED when has_condition("Ablaze") then set speed += 0 - 2 }\n';
    const lit = { name: 'Ablaze', severity: null, duration: 'until extinguished' };
    const encounter = fresh({ extra });
    for (const effect of ['apply_status "Ablaze" duration "until extinguished"', { kind: 'status', name: 'Ablaze', duration: 'until extinguished' }]) {
        const applied = apply(encounter, [effect]);
        assert.deepEqual([applied.encounter.actors.a.statuses, applied.events[0].duration, applied.findings], [[lit], 'until extinguished', []]);
        let doc = applied.encounter;
        for (let i = 0; i < 3; i++) {
            const out = ok('tick', { encounter: doc });
            assert.deepEqual([out.events, out.encounter.actors.a.statuses, out.encounter.actors.a.derived.current.speed], [[], [lit], 5]);
            doc = out.encounter;
        }
        assert.deepEqual(apply(doc, ['clear_status "Ablaze"']).encounter.actors.a.statuses, []);
    }
    assert.deepEqual(set(encounter, { actor: 'a', statuses: [lit] }).encounter.actors.a.statuses, [lit]);
    // a number in quotes would never count down: it is no text duration, wherever it comes from
    for (const duration of ['2', ' ', '']) {
        refused('set', { encounter, actor: 'a', statuses: [{ name: 'Ablaze', duration }] }, /statuses\[0\]\.duration must be a number/);
        refused('apply', { encounter, actor: 'a', effects: [{ kind: 'status', name: 'Ablaze', duration }] }, /effects\[0\]\.duration must be a number/);
        const out = apply(encounter, [`apply_status "Ablaze" duration "${duration}"`]);
        assert.deepEqual([out.encounter.actors.a.statuses, out.findings.map((f) => [f.kind, f.field])], [[], [['bad_amount', 'duration']]]);
    }
    const severe = apply(encounter, ['apply_status "Ablaze" value "very" duration "until extinguished"']);
    assert.deepEqual(severe.findings.map((f) => [f.kind, f.field]), [['bad_amount', 'severity']]);
});

test('the pools, the parts and the toggles of a document are checked for what they hold', () => {
    const encounter = fresh();
    const bad = (change, match) => {
        const doc = structuredClone(encounter);
        change(doc.actors.a);
        for (const [route, more] of [['apply', { actor: 'a', effects: [] }], ['set', {}], ['tick', {}]]) refused(route, { encounter: doc, ...more }, match);
    };
    bad((a) => { a.pools.morale.cur = -1; }, /encounter\.actors\.a\.pools\.morale\.cur must be a number, 0 or more/);
    bad((a) => { a.pools.morale.cur = null; }, /encounter\.actors\.a\.pools\.morale\.cur must be a number/);
    for (const refs of ['inv:engine', { 0: 'inv:engine' }]) bad((a) => { a.build.parts[0].refs = refs; }, /actors\.a\.build\.parts\[0\]\.refs must be an array/);
    bad((a) => { a.build.parts[1].refs = ['inv:plate', 7]; }, /actors\.a\.build\.parts\[1\]\.refs\[1\] must be text/);
    bad((a) => { a.build.modifierSources = [{ name: 'Orders', refs: 'inv:x' }]; }, /build\.modifierSources\[0\]\.refs must be an array/);
    for (const state of ['bent', '', 3]) bad((a) => { a.build.parts[0].state = state; }, /actors\.a\.build\.parts\[0\]\.state: unknown value/);
    for (const toggles of ['silent', ['silent'], 1]) bad((a) => { a.build.toggles = toggles; }, /actors\.a\.build\.toggles must be an object/);
    refused('new', { dsl: [RULES], ships: { a: { build: build({ parts: [{ name: 'X', refs: 'inv:x' }] }) } } }, /ships\.a\.build\.parts\[0\]\.refs must be an array/);
    // a hull with no stat block has neither, and stays legal
    const hulk = fresh({ ship: { hull: { stats: null }, parts: [] } });
    assert.deepEqual(hulk.actors.a.pools.integrity, { cur: null, max: null });
    for (const doc of [null, 'x', 7, []]) refused('tick', { encounter: doc, phase: 'ROUND_END' }, /encounter must be an object/);
    refused('tick', { encounter: null }, /encounter must be an object/);
});

test('a document stays one the routes take when its rules give a pool, or a maximum below 0', () => {
    const bare = ok('new', { dsl: ['ship "None" { on ship_build.BASE then set shields = 0 }'], ships: { a: { build: build() } } }).encounter;
    assert.deepEqual(bare.actors.a.pools.morale, { cur: null, max: null });
    const given = apply(bare, [], { dsl: [RULES] });                               // a pool the ship did not have starts full
    assert.deepEqual([given.encounter.actors.a.pools.morale, given.events], [{ cur: 100, max: 100 }, []]);
    apply(given.encounter, []);
    const sunk = fresh({ extra: 'ship "Sunk" { on ship_build.DERIVED then set integrity += 0 - 500 }\n' });
    assert.deepEqual(sunk.actors.a.pools.integrity, { cur: 0, max: 0 });
    apply(sunk, ['restore integrity 5']);
});

// --- the work of a request ----------------------------------------------------------
/** A ship of `n` parts that all carry "inv:many". */
const many = (n) => build({ parts: Array.from({ length: n }, (_, i) => ({ uid: `m${i}`, name: `Part ${i}`, refs: ['inv:many'] })) });
const manyRules = (n, body) => Array.from({ length: n }, (_, i) => `component "Many ${i}" { meta { ref "inv:many" } ${body} }`).join('\n');
/** A request with a budget of work of its own, as only a caller in this process can give. */
const within = (max, route, body) => {
    const work = newWork(max), res = dispatch('POST', `/api/encounter/${route}`, body, { work });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return { ...res.body, work };
};

test('many rules that never apply, on many parts, stop at the work limit', () => {
    const encounter = fresh({ extra: manyRules(20, 'on ship_change.AFTER when false then lose morale 1'), ship: many(20) });
    const body = { encounter, actor: 'a', effects: Array(20).fill('lose integrity 1') };
    const out = within(2000, 'apply', body);
    assert.deepEqual(out.findings, [{ kind: 'work_limit', limit: 2000 }]);
    assert.ok(out.events.length > 1 && out.events.length < 20, `${out.events.length} events`);
    assert.ok(out.work.n < 2100);
    assert.deepEqual(ok('apply', body).findings, []);                            // the limit of a request is far above this
    refused('apply', { ...body, work: { n: 0, max: 5 } }, /unknown field 'work'/);
});

test('rules that only speak, on many parts, stop at the work limit with a short log', () => {
    const encounter = fresh({ extra: manyRules(20, 'on ship_change.AFTER then emit "Creak"'), ship: many(20) });
    const out = within(3000, 'apply', { encounter, actor: 'a', effects: Array(20).fill('lose integrity 1') });
    assert.deepEqual(out.findings, [{ kind: 'work_limit', limit: 3000 }]);
    assert.ok(out.log.length > 0 && out.log.length <= 3000, `${out.log.length} entries`);
});

test('the work limit holds for a whole tick, and one that reaches it stops there', () => {
    const encounter = fresh({ extra: manyRules(20, 'on upkeep.ROUND_END when false then lose morale 1'), ship: many(20) });
    const out = within(300, 'tick', { encounter });
    assert.deepEqual(out.findings, [{ kind: 'work_limit', limit: 300, actor: 'a', checkpoint: 'upkeep.ROUND_END' }]);
    assert.equal(out.encounter.round, 1);
    assert.equal(ok('tick', { encounter }).encounter.round, 2);
});

test('the rules that derive a ship again count as work', () => {
    const extra = Array.from({ length: 50 }, (_, i) => `ship "Idle ${i}" { on ship_build.DERIVED when false then set armour = 1 }`).join('\n');
    const encounter = fresh({ extra });
    const used = (effects) => within(1e6, 'apply', { encounter, actor: 'a', effects }).work.n;
    assert.ok(used(['component named("Invented Plate") gains on_fire']) - used([]) >= 100);
});

// --- verbs and names ----------------------------------------------------------------
test('a verb with no meaning for a ship is a finding at upkeep, in a table row and in an on_pass list', () => {
    const extra = `ship "Burning" { on upkeep.TURN_END then declare damage 3; lose morale 1 }
        ship "Bad Luck" { on upkeep.ROUND_END then add modifier "luck" = 1 }
        roll_table "Mishaps" { die 1d10 1-10: "Sparks" then corrode 1; lose morale 2 }`;
    const encounter = fresh({ extra });
    const said = (out) => out.findings.filter((f) => f.actor === 'a').map(({ actor, ...f }) => f);
    const kind = 'unsupported_action';
    const ticked = ok('tick', { encounter });
    assert.deepEqual(said(ticked).map((f) => [f.kind, f.action, f.rule, f.instead?.slice(0, 16)]),
        [[kind, 'add modifier', 'Bad Luck', 'modify <what> +n'], [kind, 'declare damage', 'Burning', 'lose integrity 3']]);
    assert.equal(cur(ticked.encounter, 'morale'), 99);                           // the rest of the list is done
    const rolled = apply(encounter, ['roll_on "Mishaps"']);
    assert.deepEqual(said(rolled), [{ kind, action: 'corrode', rule: 'table:Mishaps' }]);
    assert.equal(cur(rolled.encounter, 'morale'), 98);
    const passed = fresh({ extra: 'ship "Drill" { on upkeep.TURN_END then require_test "Command" 0 "panic" on_pass flag detonate }' });
    const drilled = ok('tick', { encounter: passed, forcedRolls: { 'test:Command': [1, 1] } });
    assert.deepEqual(said(drilled).filter((f) => f.kind === kind), [{ kind, action: 'flag detonate', rule: 'on_pass:Command' }]);
});

test('an effect of a request is held to the registered causes, skills and tables, as a rule is', () => {
    const encounter = fresh({ extra: 'register loss_cause { "fire" }\nregister skill { "Command" }\nregister status { "Shaken" }\nroll_table "Mishaps" { die 1d10 1-10: "Sparks" }' });
    const bad = (effect, match) => refused('apply', { encounter, actor: 'a', effects: [effect] }, match);
    bad('lose morale 5 cause "fier"', /effects\[0\].*"fier" is not a registered loss_cause/);
    bad({ kind: 'lose', pool: 'morale', amount: 5, cause: 'fier' }, /effects\[0\]\.cause: "fier" is not a registered loss_cause/);
    bad('require_test "Comand" 0 "panic"', /"Comand" is not a registered skill/);
    bad({ kind: 'test', characteristic: 'Comand' }, /effects\[0\]\.characteristic: "Comand" is not a registered skill/);
    bad('require_test "Command" 0 "panic" on_pass roll_on "Nope"', /"Nope" is not a roll_table/);
    apply(encounter, ['lose morale 5 cause "fire"', { kind: 'lose', pool: 'morale', amount: 1, cause: 'fire' }, { kind: 'lose', pool: 'morale', amount: 1, cause: null }, 'require_test "Command" 0 "panic"']);
    apply(fresh(), ['lose morale 5 cause "anything"', 'require_test "Anything" 0 "panic"']);     // nothing registered: any name goes
});

// --- what derivation found ----------------------------------------------------------
test('apply and tick say what the derivation of each ship found, once, marked as derived', () => {
    const extra = 'keyword "Drilled" { modify loss("morale") -2 }\nkeyword "Costly" (n) { on ship_change.AFTER when change.is("morale") then lose population n }';
    const ship = build();
    ship.parts[1].refs.push('kw:drilled', 'kw:costly');
    const encounter = fresh({ extra, ship });
    const applied = apply(encounter, ['lose morale 5', 'component named("Invented Engine") gains on_fire', 'component named("Invented Engine") gains disabled']);
    assert.deepEqual(applied.findings.map((f) => [f.from, f.actor, f.kind, f.part]),
        [['derived', 'a', 'keyword_parameter', 'Invented Plate'], ['derived', 'a', 'modifier_source_missing', 'Invented Plate']]);
    assert.deepEqual(ok('tick', { encounter }).findings, applied.findings);
    assert.ok(applied.encounter.actors.a.derived.findings.every((f) => !('from' in f)));
    const run = dispatch('POST', '/api/scenario/run', { scenario: { schema: 'ship-scenario/1', title: 't', cites: [], rules: [RULES + extra], ships: { a: { build: ship } }, setup: [],
        steps: [{ apply: 'a', effects: ['lose morale 5'], expect: { findings: ['modifier_source_missing', 'keyword_parameter'] } }] } }).body;
    assert.deepEqual(run.failures, []);
});

// --- rule sets ------------------------------------------------------------------------
test('of two tables of one name, the one in the later file is rolled on', () => {
    const table = (text) => `roll_table "Mishaps" { die 1d10 1-10: "${text}" }`;
    const roll = (dsl) => apply(ok('new', { dsl, ships: { a: { build: build() } } }).encounter, ['roll_on "mishaps"']).events[0].text;
    assert.equal(roll([RULES, table('first'), table('second')]), 'second');
    assert.equal(roll([RULES, table('second'), table('first')]), 'first');
});

test('a rule set in use stays known while others come and go', () => {
    const load = (i) => dispatch('POST', '/api/ship', { dsl: [`${RULES}\n// set ${i}`] }).body.dslKey;
    const mine = load('mine');
    for (let i = 0; i < 6; i++) {
        load(i);
        assert.equal(dispatch('POST', '/api/ship', { dslKey: mine }).status, 200, `after ${i + 1} others`);
    }
    for (let i = 6; i < 12; i++) { load(i); assert.equal(load('mine'), mine); }   // sent again as text, the same
});

test('the work limit holds between the ships of a request: a run over them stops, and no route answers with half a ship', () => {
    const extra = Array.from({ length: 20 }, (_, i) => `ship "Idle ${i}" { on ship_build.DERIVED when false then set armour = 1 }`).join('\n');
    const ships = Object.fromEntries(['a', 'b', 'c', 'd'].map((key) => [key, { build: build() }]));
    const dsl = [RULES + extra];
    const { encounter } = ok('new', { dsl, ships });
    const one = within(1e6, 'apply', { encounter, actor: 'a', effects: [] }).work.n;       // what deriving the four costs
    const max = Math.ceil(one / 2);
    const cut = within(max, 'apply', { encounter, actor: 'a', effects: ['lose morale 5'] });
    assert.deepEqual([cut.findings, cut.events], [[{ kind: 'work_limit', limit: max }], []]);
    assert.ok(cut.work.n <= max + 5, `${cut.work.n} of ${max}`);
    assert.deepEqual(cut.encounter.actors.a.pools, encounter.actors.a.pools);
    for (const [route, body] of [['new', { dsl, ships }], ['set', { encounter }], ['set', { encounter, environment: { circumstances: [] } }], ['set', { encounter, actor: 'a', build: build() }]]) {
        for (const most of [max, one]) {
            const res = dispatch('POST', `/api/encounter/${route}`, body, { work: newWork(most) });
            assert.equal(res.status, 400, `${route} at ${most}`);
            assert.match(res.body.error, /work_limit/);
        }
    }
    assert.equal(dispatch('POST', '/api/encounter/set', { encounter, environment: { circumstances: [] } }, { work: newWork(one * 2 + 1) }).status, 200);
    const all = dispatch('POST', '/api/encounter/set', { encounter, environment: { circumstances: [] } }, { work: newWork(Math.ceil(one * 1.5)) });
    assert.equal(all.status, 400);                                               // spent in the ships the edit made stale
});

test('a tick whose countdown uses up the work stops there, before the next round', () => {
    const extra = 'register status { "Shaken" }\n' + Array.from({ length: 50 }, (_, i) => `ship "Idle ${i}" { on ship_build.DERIVED when false then set armour = 1 }`).join('\n');
    const ships = Object.fromEntries(['a', 'b', 'c'].map((key) => [key, { build: build() }]));
    let { encounter } = ok('new', { dsl: [RULES + extra], ships });
    for (const actor of ['a', 'b', 'c']) ({ encounter } = ok('set', { encounter, actor, statuses: [{ name: 'Shaken', duration: 3 }] }));
    const derived = within(1e6, 'apply', { encounter, actor: 'a', effects: [] }).work.n;
    const out = within(derived + 60, 'tick', { encounter });
    assert.deepEqual(out.findings.map((f) => f.kind), ['work_limit']);
    assert.equal(out.encounter.round, 1);
    assert.deepEqual(['a', 'b', 'c'].map((key) => out.encounter.actors[key].statuses[0].duration), [2, 3, 3]);
});

test('derived findings use up work as they are gathered, and are told apart by part, not by a long name', () => {
    const extra = 'keyword "Drilled" { modify loss("morale") -2 }';
    const parts = Array.from({ length: 30 }, (_, i) => ({ uid: `m${i}`, name: 'Same Name', refs: ['kw:drilled', 'kw:drilled'] }));
    const encounter = fresh({ extra, ship: build({ parts, modifierSources: [] }) });
    const body = { encounter, actor: 'a', effects: [] };
    const whole = within(1e6, 'apply', body);
    assert.deepEqual(whole.findings.map((f) => f.uid), parts.map((p) => p.uid));
    const cut = within(whole.work.n - 10, 'apply', body);
    assert.equal(cut.findings.filter((f) => f.kind === 'work_limit').length, 1);
    assert.ok(cut.findings.length > 1 && cut.findings.length <= 22, `${cut.findings.length} findings`);
});

test('a build holds at most so many refs a part, and names of at most so many characters', () => {
    const refs = (n) => Array.from({ length: n }, (_, i) => `inv:r${i}`);
    const make = (part, field = 'parts') => dispatch('POST', '/api/encounter/new', { dsl: [RULES], ships: { a: { build: build({ [field]: [{ uid: 'x', name: 'X', kind: 'other', ...part }] }) } } });
    assert.deepEqual([MAX_PART_REFS, MAX_NAME_LENGTH], [100, 200]);
    for (const field of ['parts', 'modifierSources']) {
        assert.equal(make({ refs: refs(MAX_PART_REFS), name: 'n'.repeat(MAX_NAME_LENGTH) }, field).status, 200);
        assert.match(make({ refs: refs(MAX_PART_REFS + 1) }, field).body.error, new RegExp(`${field}\\[0\\]\\.refs has 101 entries \\(at most 100\\)`));
        assert.match(make({ name: 'n'.repeat(MAX_NAME_LENGTH + 1) }, field).body.error, new RegExp(`${field}\\[0\\]\\.name has 201 characters \\(at most 200\\)`));
        assert.match(make({ uid: 'u'.repeat(MAX_NAME_LENGTH + 1) }, field).body.error, /uid has 201 characters/);
        assert.match(make({ name: ['X'] }, field).body.error, /name must be text/);
    }
});

test('a build is refused with an index that is no place in a list, or a location or ref too long', () => {
    const make = (part, field) => dispatch('POST', '/api/encounter/new', { dsl: [RULES], ships: { a: { build: build({ [field]: [{ uid: 'x', name: 'X', kind: 'other', ...part }] }) } } });
    for (const field of ['parts', 'modifierSources']) {
        for (const index of [-1, 1.5, '3', { a: 1 }, 2 ** 53, true]) assert.match(make({ index }, field).body.error ?? '', new RegExp(`${field}\\[0\\]\\.index must be a whole number, 0 or more`), JSON.stringify(index));
        for (const index of [undefined, null, 0, 12]) assert.equal(make({ index }, field).status, 200);
        for (const key of ['location', 'ref']) {
            assert.equal(make({ [key]: 'x'.repeat(MAX_NAME_LENGTH) }, field).status, 200);
            assert.match(make({ [key]: 'x'.repeat(MAX_NAME_LENGTH + 1) }, field).body.error ?? '', new RegExp(`${field}\\[0\\]\\.${key} has 201 characters`));
        }
    }
});

test('derived findings of one kind on two parts of one name are told apart by their index', () => {
    const extra = 'component "V" { meta { ref "inv:c" } on ship_build.VALIDATE then declare finding "odd" "Look" }';
    const parts = [5, 0].map((index, i) => ({ uid: `m${i}`, name: 'Same Name', refs: ['inv:c'], index }));
    const { findings } = apply(fresh({ extra, ship: build({ parts }) }), []);
    assert.deepEqual(findings.map((f) => [f.kind, f.partIndex]), [['odd', 5], ['odd', 0]]);
});
