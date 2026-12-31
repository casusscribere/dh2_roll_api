/**
 * The ship actor: a ship in play, its component states and what follows from them. Every ship and rule is invented.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actorRules, deriveActor, newShipActor, playState } from '../lib/ship-actor.mjs';
import { applyEffect, createRun, newWork } from '../lib/kernel.mjs';
import { compile, compileTables } from '../lib/dsl/compiler.mjs';
import { Registry } from '../lib/pipeline.mjs';
import { indexShipRules } from '../lib/ship-build.mjs';
import { riggedDice, die } from './helpers.mjs';

const RULES = `
package "test.actor" { system "rt2" }
ship "Baseline" { on ship_build.BASE then set shields = 0; set morale = 100; set population = 100 }
component "Engine" { meta { ref "inv:engine" } on ship_build.COMPONENTS then set speed += 3 }
component "Shield" { meta { ref "inv:shield" } on ship_build.COMPONENTS then set shields = 1 }
component "Plate" { meta { ref "inv:plate" } on ship_build.COMPONENTS then set armour += 4; set integrity += 5 }
`;
const build = () => ({
    hull: { stats: { speed: 4, manoeuvrability: 10, detection: 5, armour: 12, turrets: 1, integrity: 40 }, hullClass: 'frigate' },
    parts: [
        { uid: 'a1', name: 'Invented Engine', type: 'Drive', refs: ['inv:engine'] },
        { uid: 'a2', name: 'Invented Shield', type: 'Void Screen', refs: ['inv:shield'] },
        { uid: 'a3', name: 'Invented Plate', type: 'Plating', refs: ['inv:plate'] },
    ],
});
const entryFor = (extra = '') => {
    const registry = new Registry().addAll(compile(RULES + extra)).addTables(compileTables(RULES + extra));
    return { registry, index: indexShipRules(registry) };
};
/** A run over one ship "a", built from the invented hull and `extra` rules. */
const start = ({ extra = '', ship = build(), inputs = {}, dice = [] } = {}) => {
    const entry = entryFor(extra);
    const encounter = { actors: { a: newShipActor(ship, entry, { name: 'Invented Ship', system: 'rt2' }) } };
    return createRun({ encounter, rules: actorRules(entry, encounter), rng: riggedDice(dice), system: 'rt2', inputs });
};
const becomes = (selector, state) => ({ kind: 'component', selector, state });
const flag = (selector, name, on = true) => ({ kind: 'component', selector, flag: name, on });
const NAMED = (name) => ({ by: 'named', name });
const CHOSEN = { by: 'chosen' };
const loseMorale = { kind: 'lose', pool: 'morale', amount: 5, cause: null };
const ship = (run) => run.encounter.actors.a;

test('a new actor\'s pools equal the derived maxima, and the caller\'s build is not changed', () => {
    const given = build();
    const actor = newShipActor(given, entryFor(), { name: 'Invented Ship', system: 'rt2', houseRules: true });
    assert.deepEqual(actor.pools, { integrity: { cur: 45, max: 45 }, population: { cur: 100, max: 100 }, morale: { cur: 100, max: 100 } });
    assert.equal(actor.pools.integrity.max, actor.derived.nominal.integrity);
    assert.deepEqual(Object.keys(actor.derived), ['nominal', 'current', 'modifiers', 'facts', 'findings']);
    const { build: own, derived, pools, ...rest } = actor;
    assert.deepEqual(rest, { type: 'ship', name: 'Invented Ship', rules: 'standard', components: {}, statuses: [], counters: {}, toggles: {},
        magazine: {}, squadrons: [], seats: {} });
    assert.equal(own.houseRules, true);
    assert.deepEqual(given, build());
    assert.deepEqual(JSON.parse(JSON.stringify(actor)), actor);                  // the document survives a round trip
});

test('a hull without a stat block has no Hull Integrity pool to lose', () => {
    const run = start({ ship: { hull: { stats: null }, parts: [] } });
    assert.deepEqual(ship(run).pools.integrity, { cur: null, max: null });
    assert.equal(applyEffect(run, 'a', { kind: 'lose', pool: 'integrity', amount: 1 }), null);
    assert.deepEqual(run.findings, [{ kind: 'no_pool', actor: 'a', pool: 'integrity' }]);
});

test('every part needs its own uid', () => {
    const [one, ...others] = build().parts;
    const make = (parts) => () => newShipActor({ ...build(), parts }, entryFor(), { name: 'X', system: 'rt2' });
    assert.throws(make([{ ...one, uid: undefined }]), /Invented Engine.*uid/);
    assert.throws(make([one, { ...others[0], uid: 'a1' }]), /Invented Shield.*uid/);
});

test('a damaged component drops out of the current line and stays in the nominal one', () => {
    const run = start();
    const e = applyEffect(run, 'a', becomes(NAMED('Invented Shield'), 'damaged'));
    assert.deepEqual(e, { id: 'e1', actor: 'a', kind: 'component', uid: 'a2', name: 'Invented Shield', from: 'intact', to: 'damaged',
        source: null, parent: null, cancelled: false, rules: [] });
    assert.deepEqual(run.events, [e]);
    assert.deepEqual([ship(run).derived.current.shields, ship(run).derived.nominal.shields], [0, 1]);
    assert.deepEqual(ship(run).components, { a2: { state: 'damaged' } });

    applyEffect(run, 'a', becomes(NAMED('invented shield'), 'intact'));          // names are case-blind
    assert.equal(ship(run).derived.current.shields, 1);
});

test('disabled stops a component; on fire does not', () => {
    const run = start();
    const lit = applyEffect(run, 'a', flag(NAMED('Invented Shield'), 'on_fire'));
    assert.deepEqual([lit.flag, lit.from, lit.to], ['on_fire', false, true]);
    assert.equal(ship(run).derived.current.shields, 1);
    applyEffect(run, 'a', flag(NAMED('Invented Shield'), 'disabled'));
    assert.equal(ship(run).derived.current.shields, 0);
    applyEffect(run, 'a', flag(NAMED('Invented Shield'), 'disabled', false));
    assert.equal(ship(run).derived.current.shields, 1);
    assert.deepEqual(ship(run).components, { a2: { onFire: true, disabled: false } });
});

test('a rule bound to a component fires while that component works, or always when marked so', () => {
    const rule = (meta) => `component "Brace" { meta { ref "inv:plate" ${meta} } on ship_change.BEFORE when change.is("morale") then reduce change by 2 }`;
    const lost = (meta, state) => {
        const run = start({ extra: rule(meta) });
        if (state) applyEffect(run, 'a', becomes(NAMED('Invented Plate'), state));       // in the same run: the rules follow it
        return applyEffect(run, 'a', loseMorale).amount;
    };
    assert.equal(lost(''), 3);
    assert.equal(lost('', 'destroyed'), 5);
    assert.equal(lost('phase "PLAY" always'), 3);
    assert.equal(lost('phase "PLAY" always', 'destroyed'), 3);
    assert.equal(lost('phase "BUILD"'), 5);                                      // another phase's rule is not run in play

    const absent = start({ extra: rule('phase "PLAY" always').replace('inv:plate', 'inv:elsewhere') });
    assert.equal(applyEffect(absent, 'a', loseMorale).amount, 5);                // `always` still needs the part aboard
});

test('a rule bound to two components runs for each, with its own component in scope', () => {
    const two = build();
    two.parts.push({ uid: 'a4', name: 'Second Plate', type: 'Plating', refs: ['inv:plate'], craftsmanship: 'Best' });
    const run = start({ ship: two, extra: `component "Brace" { meta { ref "inv:plate" } on ship_change.BEFORE
        when change.is("morale") then reduce change by 1
        when change.is("morale") and component.craftsmanship == "Best" then reduce change by 2 }` });
    assert.equal(applyEffect(run, 'a', loseMorale).amount, 1);
});

test('two identical components fire their rule twice', () => {
    const two = build();
    two.parts.push({ ...two.parts[2], uid: 'a4' });
    const run = start({ ship: two, extra: 'component "Leak" { meta { ref "inv:plate" } on ship_change.AFTER when change.is("morale") then lose population 1 }' });
    applyEffect(run, 'a', loseMorale);
    assert.deepEqual(run.events.map((e) => [e.pool, e.amount, e.parent]), [['morale', 5, null], ['population', 1, 'e1'], ['population', 1, 'e1']]);
    applyEffect(run, 'a', becomes(NAMED('Invented Plate'), 'unpowered'));
    applyEffect(run, 'a', loseMorale);
    assert.equal(ship(run).pools.population.cur, 97);                            // only the working one now
});

const CHAPEL = 'component "Chapel" { meta { ref "inv:chapel" } on ship_build.MODIFIERS then modify loss("morale") -2 }\n';
const source = (name, more = {}) => ({ name, refs: ['inv:chapel'], kind: 'component', fromComponent: true, ...more });
const chapel = (uid) => ({ uid, name: 'Invented Chapel', type: 'Chapel', refs: [] });
const withSources = (sources, ...parts) => ({ ...build(), parts: [...build().parts, ...parts], modifierSources: sources });

test('a typed modifier counts while the component it comes from works', () => {
    for (const from of [source('Component: Invented Chapel'), source('Any title', { uid: 'c1' })]) {
        const run = start({ extra: CHAPEL, ship: withSources([from], chapel('c1')) });
        const lost = () => applyEffect(run, 'a', loseMorale).amount;
        assert.equal(ship(run).derived.modifiers[0].parsed[0].uid, 'c1');
        assert.equal(lost(), 3);
        applyEffect(run, 'a', becomes(NAMED('Invented Chapel'), 'destroyed'));
        assert.equal(lost(), 5);
        applyEffect(run, 'a', becomes(NAMED('Invented Chapel'), 'intact'));
        assert.equal(lost(), 3);
    }
});

test('two components of one name each carry their own modifier', () => {
    const run = start({ extra: CHAPEL, ship: withSources([source('Component: Invented Chapel'), source('Component: Invented Chapel')], chapel('c1'), chapel('c2')) });
    assert.deepEqual(ship(run).derived.modifiers.map((m) => m.parsed[0].uid), ['c1', 'c2']);
    assert.equal(applyEffect(run, 'a', loseMorale).amount, 1);
    applyEffect(run, 'a', becomes(NAMED('Invented Chapel'), 'damaged'));
    assert.equal(applyEffect(run, 'a', loseMorale).amount, 3);
});

test('a modifier of the ship itself always counts; one whose component is not aboard counts and is reported', () => {
    const own = start({ extra: CHAPEL, ship: withSources([source('Invented Chapel', { kind: 'other', fromComponent: false })], chapel('c1')) });
    applyEffect(own, 'a', becomes(NAMED('Invented Chapel'), 'destroyed'));
    assert.equal(applyEffect(own, 'a', loseMorale).amount, 3);
    assert.deepEqual(ship(own).derived.findings, []);

    const lost = start({ extra: CHAPEL, ship: withSources([source('Component: Elsewhere')]) });
    assert.equal(applyEffect(lost, 'a', loseMorale).amount, 3);
    assert.deepEqual(ship(lost).derived.findings.map((f) => [f.kind, f.source]), [['modifier_source_unlinked', 'Component: Elsewhere']]);
});

test('a ref carried by a modifier source binds event rules: always for the ship\'s own, with its component otherwise', () => {
    const extra = 'ship "Oath" { meta { ref "inv:chapel" phase "PLAY" } on ship_change.BEFORE when change.is("morale") then reduce change by 1 }';
    const lost = (from) => {
        const run = start({ extra, ship: withSources([from], chapel('c1')) });
        const whole = applyEffect(run, 'a', loseMorale).amount;
        applyEffect(run, 'a', becomes(NAMED('Invented Chapel'), 'destroyed'));
        return [whole, applyEffect(run, 'a', loseMorale).amount];
    };
    assert.deepEqual(lost({ name: 'Special rule: Oath', refs: ['inv:chapel'], kind: 'other' }), [4, 4]);
    assert.deepEqual(lost(source('Component: Invented Chapel')), [4, 5]);
    assert.equal(applyEffect(start({ extra }), 'a', loseMorale).amount, 5);      // nothing aboard carries it
});

test('change.gained tells a flag raised from one cleared', () => {
    const run = (when) => start({ extra: `ship "Seal" { on ship_change.BEFORE when change.flag == "depressurised" and ${when} then cancel change }` });
    const both = (r) => [true, false].map((on) => applyEffect(r, 'a', flag(NAMED('Invented Plate'), 'depressurised', on)).cancelled);
    assert.deepEqual(both(run('change.gained')), [true, false]);
    assert.deepEqual(both(run('not change.gained')), [false, true]);
    const state = start({ extra: 'ship "Any" { on ship_change.BEFORE when change.gained then cancel change }' });
    assert.equal(applyEffect(state, 'a', becomes(NAMED('Invented Plate'), 'damaged')).cancelled, false);
    assert.equal(applyEffect(state, 'a', loseMorale).cancelled, false);
});

test('a component change passes the rules before and after it', () => {
    const guard = 'ship "Guard" { on ship_change.BEFORE when change.is("component") and change.to == "damaged" then cancel change }\n';
    const held = start({ extra: guard });
    const e = applyEffect(held, 'a', becomes(NAMED('Invented Shield'), 'damaged'));
    assert.deepEqual([e.cancelled, e.from, e.to, e.rules], [true, 'intact', 'damaged', ['test.actor/guard']]);
    assert.deepEqual([ship(held).components, ship(held).derived.current.shields], [{}, 1]);

    const blast = start({ extra: `component "Blast" { meta { ref "inv:plate" phase "PLAY" always } on ship_change.AFTER
        when change.is("component") and change.to == "destroyed" and component.state == "destroyed" then lose population 3; component this gains on_fire }` });
    applyEffect(blast, 'a', becomes(NAMED('Invented Plate'), 'destroyed'));
    assert.deepEqual(blast.events.map((x) => [x.kind, x.uid ?? x.pool, x.parent]), [['component', 'a3', null],
        ['pool_capped', 'integrity', 'e1'], ['lose', 'population', 'e1'], ['component', 'a3', 'e1']]);
    assert.equal(ship(blast).components.a3.onFire, true);
    applyEffect(blast, 'a', becomes(NAMED('Invented Plate'), 'destroyed'));      // already so: nothing changed, nothing follows
    assert.equal(blast.events.length, 5);
});

test('a replacement may name the component its rule is bound to', () => {
    const run = start({ extra: `component "Decoy" { meta { ref "inv:plate" } on ship_change.BEFORE
        when change.is("component") and change.to == "damaged" then replace change with component this becomes unpowered }` });
    applyEffect(run, 'a', becomes(NAMED('Invented Shield'), 'damaged'));
    assert.deepEqual(ship(run).components, { a3: { state: 'unpowered' } });
});

test('a selector that matches nothing is a finding and changes nothing', () => {
    const cases = [{ by: 'random', type: 'nothing here' }, NAMED('nothing'), { by: 'of_type', type: 'nothing' }, CHOSEN, { by: 'this' }, { by: 'struck' }];
    for (const selector of cases) {
        const run = start();
        const was = structuredClone(run.encounter);
        assert.equal(applyEffect(run, 'a', flag(selector, 'on_fire')), null);
        assert.deepEqual(run.findings, [{ kind: 'no_component', selector }]);
        assert.deepEqual([run.encounter, run.events], [was, []]);
    }
});

test('an unknown state or flag is a finding and changes nothing', () => {
    const run = start();
    assert.equal(applyEffect(run, 'a', becomes(NAMED('Invented Plate'), 'wobbly')), null);
    assert.equal(applyEffect(run, 'a', flag(NAMED('Invented Plate'), 'constructor')), null);
    assert.deepEqual(run.findings.map((f) => f.kind), ['bad_component_change', 'bad_component_change']);
    assert.deepEqual(ship(run).components, {});
});

test('chosen takes the component the caller names', () => {
    const run = start({ inputs: { component: 'a2' } });
    applyEffect(run, 'a', flag(CHOSEN, 'on_fire'));
    assert.equal(ship(run).components.a2.onFire, true);
    assert.equal(ship(run).build.parts[1].onFire, true);
});

test('random rolls over the working components of the type, never the hull', () => {
    const two = build();
    two.parts.unshift({ uid: 'h', name: 'Invented Hull', isHull: true, refs: [] });
    two.parts.push({ uid: 'a4', name: 'Second Screen', type: 'Void Screen', refs: [] });
    const run = start({ ship: two, dice: [die(2, 4)] });
    assert.equal(applyEffect(run, 'a', becomes({ by: 'random' }, 'damaged')).uid, 'a2');
    assert.deepEqual(ship(run).components, { a2: { state: 'damaged' } });
    run.rng = riggedDice([die(3, 3), die(1, 1)]);
    assert.equal(applyEffect(run, 'a', flag({ by: 'random' }, 'on_fire')).uid, 'a4');
    assert.equal(applyEffect(run, 'a', flag({ by: 'random', type: 'void screen' }, 'on_fire')).uid, 'a4');   // a2 does not work
});

test('a lowered maximum lowers the pool, and a repaired one does not raise it', () => {
    const run = start();
    assert.equal(ship(run).pools.integrity.cur, 45);
    applyEffect(run, 'a', becomes(NAMED('Invented Plate'), 'destroyed'));
    assert.deepEqual(ship(run).pools.integrity, { cur: 40, max: 40 });
    assert.deepEqual(run.events.slice(1), [{ id: 'e2', actor: 'a', kind: 'pool_capped', pool: 'integrity', before: 45, after: 40,
        source: null, parent: 'e1', cancelled: false, rules: [] }]);             // seen, though no rule runs on it
    applyEffect(run, 'a', becomes(NAMED('Invented Plate'), 'intact'));
    assert.deepEqual(ship(run).pools.integrity, { cur: 40, max: 45 });

    applyEffect(run, 'a', { kind: 'lose', pool: 'integrity', amount: 10 });
    applyEffect(run, 'a', becomes(NAMED('Invented Plate'), 'destroyed'));
    assert.deepEqual(ship(run).pools.integrity, { cur: 30, max: 40 });           // already under the new maximum
    assert.equal(run.events.filter((e) => e.kind === 'pool_capped').length, 1);
});

test('deriveActor reads the component states written on the actor', () => {
    const entry = entryFor();
    const actor = newShipActor(build(), entry, { name: 'X', system: 'rt2' });
    actor.components.a1 = { state: 'unpowered' };
    deriveActor(actor, entry, 'rt2');
    assert.deepEqual([actor.derived.nominal.speed, actor.derived.current.speed], [7, 4]);
});

test('the actor\'s typed modifiers reach its losses, with the state of play', () => {
    const extra = 'ship "Calm" { meta { ref "inv:calm" } on ship_build.MODIFIERS when undamaged("void screen") then modify loss("morale") -1 }';
    const calm = { ...build(), modifierSources: [{ name: 'Calm', refs: ['inv:calm'], kind: 'other' }] };
    const run = start({ extra, ship: calm });
    assert.equal(applyEffect(run, 'a', loseMorale).amount, 4);
    applyEffect(run, 'a', becomes(NAMED('Invented Shield'), 'damaged'));
    assert.equal(applyEffect(run, 'a', loseMorale).amount, 5);
    assert.deepEqual(run.undecided, []);
});

test('playState gathers what a stored condition may ask', () => {
    const run = start({ inputs: { component: 'a3' } });
    applyEffect(run, 'a', becomes(CHOSEN, 'damaged'));
    const doc = run.encounter;
    Object.assign(ship(run), { toggles: { drill: true }, statuses: [{ name: 'Shaken' }], counters: { hits: 2 } });
    Object.assign(doc, { environment: { circumstances: ['fog'] }, relations: { 'a>b': { range: 6, arc: 'prow' } } });
    const { pools } = ship(run);
    const shared = { aboard: true, circumstances: ['fog'], toggles: { drill: true }, damaged: ['plating', 'invented plate'],
        statuses: [{ name: 'Shaken' }], pools, counters: { hits: 2 } };
    assert.deepEqual(playState(doc, 'a', 'b'), { ...shared, distance: 6, arc: 'prow' });
    assert.deepEqual(playState(doc, 'a'), { ...shared, distance: null, arc: null });
    assert.deepEqual(playState(doc, 'a', 'c'), { ...shared, distance: null, arc: null });
});

test('status() in a typed modifier and has_condition() answer from the same conditions', () => {
    const lost = (name, prepare = () => {}, more = {}) => {
        const run = start({ ship: { ...build(), ...more, modifierSources: [{ name: 'Orders', refs: [], kind: 'other' }] }, extra: `register status { "${name}" }
ship "Typed" { on ship_build.MODIFIERS when status("${name}") then modify loss("morale") -1 }
ship "Event" { on ship_change.BEFORE when change.is("morale") and has_condition("${name}") then reduce change by 2 }` });
        prepare(run);
        return applyEffect(run, 'a', loseMorale).amount;
    };
    assert.equal(lost('Lamed'), 5);
    assert.equal(lost('Lamed', undefined, { conditions: ['lamed'] }), 2);        // one the build lists
    assert.equal(lost('Lamed', (run) => applyEffect(run, 'a', { kind: 'status', name: 'Lamed' })), 2);
    assert.equal(lost('Fire Aboard', (run) => applyEffect(run, 'a', flag(NAMED('Invented Plate'), 'on_fire'))), 2);

    const both = start({ ship: { ...build(), conditions: ['Lamed', 'Adrift'] } });
    applyEffect(both, 'a', { kind: 'status', name: 'lamed', value: 2 });
    assert.deepEqual(playState(both.encounter, 'a').statuses, [{ name: 'lamed', severity: 2, duration: null }, { name: 'Adrift' }]);
});

test('a circumstance of the encounter and one of the ship both hold in play', () => {
    const extra = 'register circumstance { "fog", "warp" }\n'
        + 'ship "Fog" { on ship_build.MODIFIERS when in("fog") then modify loss("morale") -1 }\nship "Warp" { on ship_build.MODIFIERS when in("warp") then modify loss("morale") -1 }\n'
        + ['fog', 'warp'].map((c) => `ship "Calm ${c}" { on ship_change.BEFORE when change.is("population") and has_circumstance("${c}") then reduce change by 1 }\n`).join('');
    const given = { ...build(), modifierSources: [{ name: 'Orders', refs: [], kind: 'other' }] };
    for (const [environment, own, held] of [[['fog'], ['warp', 'fog'], ['fog', 'warp']], [['fog'], undefined, ['fog']], [undefined, ['warp'], ['warp']], [undefined, undefined, []]]) {
        const run = start({ extra, ship: { ...given, ...(own ? { circumstances: own } : {}) } });
        if (environment) run.encounter.environment = { circumstances: environment };
        assert.deepEqual(playState(run.encounter, 'a').circumstances, held);
        assert.equal(applyEffect(run, 'a', loseMorale).amount, 5 - held.length);                                 // typed modifiers
        assert.equal(applyEffect(run, 'a', { ...loseMorale, pool: 'population' }).amount, 5 - held.length);      // event rules
    }
});

test('an actor without a build still meets the circumstances of the encounter', () => {
    const entry = entryFor('ship "Calm" { on ship_change.BEFORE when has_circumstance("fog") then reduce change by 1 }');
    const encounter = { environment: { circumstances: ['fog'] }, actors: { a: { pools: { morale: { cur: 10, max: 10 } }, statuses: [], counters: {} } } };
    const run = createRun({ encounter, rng: riggedDice([]), rules: { ...actorRules(entry, encounter), modifiersFor: () => [], bound: () => entry.registry.all() } });
    assert.equal(applyEffect(run, 'a', loseMorale).amount, 4);
});

test('a loss modifier with a condition on play reads the encounter; without a relation it is undecided', () => {
    const REG = 'register status { "Shaken" }\nregister counter { "hits" }\n';
    const lost = (when, change = () => {}, source = 'b') => {
        const run = start({ extra: `${REG}ship "Calm" { on ship_build.MODIFIERS when ${when} then modify loss("morale") -1 }`,
            ship: { ...build(), modifierSources: [{ name: 'Orders', refs: [], kind: 'other' }] } });
        change(run.encounter, ship(run));
        const e = applyEffect(run, 'a', loseMorale, { source });
        assert.equal(run.undecided.length, e.undecided?.length ?? 0);
        return [e.amount, run.undecided.length];
    };
    const near = (range, arc) => (doc) => { doc.relations = { 'a>b': { range, arc } }; };
    const [on, off, open] = [[4, 0], [5, 0], [5, 1]];
    assert.deepEqual(lost('status("Shaken")', (_, a) => a.statuses.push({ name: 'shaken' })), on);
    assert.deepEqual(lost('status("Shaken")'), off);
    assert.deepEqual(lost('counter("hits") >= 2', (_, a) => { a.counters.hits = 2; }), on);
    assert.deepEqual(lost('counter("hits") >= 2'), off);
    assert.deepEqual(lost('below("morale", 70)', (_, a) => { a.pools.morale.cur = 70; }), on);
    assert.deepEqual(lost('below("morale", 70)'), off);
    assert.deepEqual(lost('within(5)', near(5)), on);
    assert.deepEqual(lost('within(5)', near(6)), off);
    assert.deepEqual(lost('arc("prow")', near(5, 'prow')), on);
    assert.deepEqual(lost('arc("prow")', near(5)), open);                       // a relation that does not give the arc
    for (const when of ['within(5)', 'arc("prow")', 'not within(5)']) {
        assert.deepEqual(lost(when), open, when);
        assert.deepEqual(lost(when, near(5, 'prow'), null), open, when);         // no other ship in the matter
    }
});

// ---- the ship as it now stands: what is damaged, which switches are set ----
const SCREEN = 'undamaged("void screen")';
const screenDown = (run) => applyEffect(run, 'a', becomes(NAMED('Invented Shield'), 'damaged'));
const screenUp = (run) => applyEffect(run, 'a', becomes(NAMED('Invented Shield'), 'intact'));

test('undamaged() in a ship_build rule sees damage taken in play, in the current line only', () => {
    for (const at of [`ship "Clear" { on ship_build.DERIVED when ${SCREEN} then set speed += 3 }`,
        `component "Clear" { meta { ref "inv:plate" } on ship_build.COMPONENTS when ${SCREEN} then set speed += 3 }`]) {
        const run = start({ extra: at });
        const speeds = () => [ship(run).derived.nominal.speed, ship(run).derived.current.speed];
        assert.deepEqual(speeds(), [10, 10]);
        screenDown(run);
        assert.deepEqual(speeds(), [10, 7]);
        screenUp(run);
        assert.deepEqual(speeds(), [10, 10]);
    }
});

test('undamaged() in an event rule sees damage taken in play', () => {
    const run = start({ extra: `ship "Calm" { on ship_change.BEFORE when change.is("morale") and ${SCREEN} then reduce change by 2 }` });
    const lost = () => applyEffect(run, 'a', loseMorale).amount;
    assert.equal(lost(), 3);
    screenDown(run);
    assert.equal(lost(), 5);
    screenUp(run);
    assert.equal(lost(), 3);
});

test('a stored condition on a component is active as long as that component is undamaged', () => {
    const extra = `ship "Calm" { meta { ref "inv:calm" } on ship_build.MODIFIERS when ${SCREEN} then modify loss("morale") -1 }`;
    const run = start({ extra, ship: { ...build(), modifierSources: [{ name: 'Calm', refs: ['inv:calm'], kind: 'other' }] } });
    const active = () => ship(run).derived.modifiers[0].parsed[0].active;
    assert.equal(active(), true);
    screenDown(run);
    assert.equal(active(), false);
    screenUp(run);
    assert.equal(active(), true);
});

test('damage the caller lists stands in both lines and does not pile up', () => {
    const given = { ...build(), damaged: ['Bridge'] };
    const run = start({ ship: given, extra: 'ship "Helm" { on ship_build.DERIVED when undamaged("bridge") then set speed += 3 }' });
    screenDown(run);
    assert.deepEqual([ship(run).derived.nominal.speed, ship(run).derived.current.speed], [7, 7]);
    assert.deepEqual(playState(run.encounter, 'a').damaged, ['bridge', 'void screen', 'invented shield']);
    screenUp(run);
    assert.deepEqual(playState(run.encounter, 'a').damaged, ['bridge']);
    assert.deepEqual([ship(run).build.damaged, given.damaged], [['Bridge'], ['Bridge']]);
});

test('a toggle set in play goes over the one the ship was built with', () => {
    const extra = 'register toggle { "drill" }\nship "Burn" { on ship_build.DERIVED when toggle("Hard burn", false) then set speed += 2 }\n'
        + 'ship "Drill" { on ship_build.MODIFIERS when toggle("drill") then modify loss("morale") -1 }\n'
        + 'ship "Vent" { on ship_change.BEFORE when change.is("population") and toggle("Hard burn", false) then cancel change }';
    const entry = entryFor(extra);
    const actor = newShipActor({ ...build(), toggles: { drill: true }, modifierSources: [{ name: 'Orders', refs: [], kind: 'other' }] }, entry, { name: 'X', system: 'rt2' });
    assert.deepEqual([actor.derived.current.speed, actor.derived.modifiers[0].parsed[0].active], [7, true]);
    assert.equal(playState({ actors: { a: actor } }, 'a').toggles.drill, true);
    actor.toggles = { drill: false, 'Hard burn': true };
    deriveActor(actor, entry, 'rt2');
    assert.deepEqual([actor.derived.current.speed, actor.derived.nominal.speed, actor.derived.modifiers[0].parsed[0].active], [9, 9, false]);
    assert.deepEqual(actor.build.toggles, { drill: true });

    const encounter = { actors: { a: actor } };
    const run = createRun({ encounter, rules: actorRules(entry, encounter), system: 'rt2' });
    assert.equal(applyEffect(run, 'a', loseMorale).amount, 5);
    assert.equal(applyEffect(run, 'a', { kind: 'lose', pool: 'population', amount: 1 }).cancelled, true);
});

test('a part given only as not working is disabled, and enabling it is a change', () => {
    const given = build();
    given.parts[1].working = false;
    const run = start({ ship: given, extra: 'ship "Relief" { on ship_change.AFTER when change.flag == "disabled" and not change.gained then lose population 1 }' });
    assert.equal(ship(run).build.parts[1].disabled, true);
    assert.equal(ship(run).derived.current.shields, 0);
    const e = applyEffect(run, 'a', flag(NAMED('Invented Shield'), 'disabled', false));
    assert.deepEqual([e.from, e.to, e.rules], [true, false, ['test.actor/relief']]);
    assert.equal(ship(run).derived.current.shields, 1);
    assert.equal(run.events.length, 2);
});

test('a status gained in play is a condition of the ship: for event rules, for derivation, and until it is cleared', () => {
    const run = start({ extra: `
ship "Limp" { on ship_build.DERIVED when has_condition("Lamed") then set speed += 0 - 2; set integrity += 0 - 10 }
ship "Dread" { on ship_change.BEFORE when has_condition("Lamed") and condition_severity("Lamed") == 2 and change.is("morale") then set change = 1 }` });
    const { speed } = ship(run).derived.current;
    assert.equal(applyEffect(run, 'a', loseMorale).amount, 5);
    applyEffect(run, 'a', { kind: 'status', name: 'Lamed', value: 2, duration: null });
    assert.equal(applyEffect(run, 'a', loseMorale).amount, 1);
    assert.deepEqual([ship(run).derived.current.speed, ship(run).derived.nominal.speed], [speed - 2, speed]);
    assert.deepEqual(ship(run).pools.integrity, { cur: 35, max: 35 });
    assert.deepEqual(run.events.filter((e) => e.kind === 'pool_capped').map((e) => [e.before, e.after, e.parent]), [[45, 35, 'e2']]);
    applyEffect(run, 'a', { kind: 'clear_status', name: 'lamed' });
    assert.equal(ship(run).derived.current.speed, speed);
    assert.equal(ship(run).build.conditions, undefined);
    assert.equal(applyEffect(run, 'a', loseMorale).amount, 5);
});

test('a table row and a test pass on the component whose rule raised them', () => {
    const extra = `roll_table "Overload" { die 1d5 1-5: "Burnt" then component this becomes damaged }
component "Fuse" { meta { ref "inv:shield" } on ship_change.AFTER when change.is("morale") then `;
    const rolled = start({ extra: `${extra} roll_on "Overload" }`, dice: [die(1, 5)] });
    applyEffect(rolled, 'a', loseMorale);
    assert.deepEqual(ship(rolled).components, { a2: { state: 'damaged' } });

    const tested = start({ extra: `${extra} require_test "Tech" 0 "trips" on_pass component this gains on_fire; lose population 1 }`, dice: [{ v: 1, sides: 100 }] });
    applyEffect(tested, 'a', loseMorale);
    assert.deepEqual(ship(tested).components, { a2: { onFire: true } });

    const failed = start({ extra: `${extra} require_test "Tech" 0 "trips" => roll_on "Overload" }`, dice: [{ v: 90, sides: 100 }, die(1, 5)] });
    applyEffect(failed, 'a', loseMorale);
    assert.deepEqual(ship(failed).components, { a2: { state: 'damaged' } });
});

test('derivation reads a status\'s severity, and follows a later application', () => {
    const fast = build();
    fast.hull.stats.speed = 17;                                                  // and 3 from the engine: 20
    const run = start({ ship: fast, extra: `
ship "Limp" { on ship_build.DERIVED when has_condition("Lamed") then set speed += 0 - condition_severity("Lamed", 9) }
ship "Echo" { on ship_change.AFTER when change.is("status") then lose morale 1 }` });
    const speeds = () => [ship(run).derived.current.speed, ship(run).derived.nominal.speed];
    const lame = (value) => applyEffect(run, 'a', { kind: 'status', name: 'Lamed', value, duration: null });
    assert.deepEqual(speeds(), [20, 20]);
    lame(2);
    assert.deepEqual(speeds(), [18, 20]);
    assert.deepEqual(lame(5).rules, []);                                         // changed, but not gained anew
    assert.deepEqual(speeds(), [15, 20]);
    assert.equal(ship(run).pools.morale.cur, 99);
});

// --- event rules in a keyword block ------------------------------------------
/** The invented ship with a keyword on its plate; `n` is what the plate gives for it. */
const plated = (n, ref = 'kw:padded') => { const b = build(); Object.assign(b.parts[2], { refs: ['inv:plate', ref], ...(n === undefined ? {} : { params: { [ref]: n } }) }); return b; };
const PADDED = 'keyword "Padded" (n) { on ship_change.BEFORE when change.is("morale") then reduce change by n }';

test('a keyword\'s event rule fires while the part that carries it works, or always when marked so', () => {
    const lost = (meta, state) => {
        const run = start({ ship: plated(), extra: `keyword "Padded" { ${meta} modify loss("morale") -1  on ship_change.BEFORE when change.is("morale") then reduce change by 2 }` });
        if (state) applyEffect(run, 'a', becomes(NAMED('Invented Plate'), state));
        return applyEffect(run, 'a', loseMorale).amount;
    };
    assert.equal(lost(''), 3);
    assert.equal(lost('', 'destroyed'), 5);
    assert.equal(lost('meta { always }', 'destroyed'), 3);
    const bare = start({ extra: PADDED });                                       // no part carries it
    assert.equal(applyEffect(bare, 'a', loseMorale).amount, 5);
});

test('component this in a keyword\'s event rule is the part that carries it', () => {
    const run = start({ ship: plated(), extra: 'keyword "Padded" { on ship_change.AFTER when change.is("morale") then component this becomes damaged }' });
    applyEffect(run, 'a', loseMorale);
    assert.deepEqual(ship(run).components, { a3: { state: 'damaged' } });
});

test('a keyword\'s parameter in an event rule is the number its carrier gives, else the default', () => {
    const lost = (given, extra = PADDED) => applyEffect(start({ ship: given, extra }), 'a', loseMorale).amount;
    assert.equal(lost(plated([2])), 3);
    assert.equal(lost(plated({ n: 4 })), 1);
    assert.equal(lost(plated(undefined), PADDED.replace('(n)', '(n = 3)')), 2);

    const two = plated([2]);
    two.parts.push({ ...two.parts[2], uid: 'a4', params: { 'kw:padded': [1] } });
    assert.equal(lost(two), 2);                                                  // each part with its own number
    const gated = PADDED.replace('change.is("morale")', 'change.is("morale") and change.amount > n');
    assert.deepEqual([lost(plated([4]), gated), lost(plated([5]), gated)], [1, 5]);
});

test('a keyword\'s event rule whose parameter has no value is skipped and reported', () => {
    const run = start({ ship: plated(undefined), extra: PADDED });
    assert.equal(applyEffect(run, 'a', loseMorale).amount, 5);
    assert.deepEqual(ship(run).derived.findings.map((f) => [f.kind, f.field, f.part]), [['keyword_parameter', 'Padded', 'Invented Plate']]);
});

test('a keyword carried by a modifier source takes its parameters from the source', () => {
    const lost = (more, state) => {
        const run = start({ ship: { ...build(), modifierSources: [{ name: 'Orders', refs: ['kw:padded'], params: { 'kw:padded': [2] }, ...more }] }, extra: PADDED });
        if (state) applyEffect(run, 'a', becomes(NAMED('Invented Plate'), state));
        return applyEffect(run, 'a', loseMorale).amount;
    };
    assert.equal(lost({ kind: 'other' }), 3);                                    // the ship's own
    assert.equal(lost({ kind: 'component', uid: 'a3' }), 3);                     // a component's, which has none itself
    assert.equal(lost({ kind: 'component', uid: 'a3' }, 'damaged'), 5);
});

test('a keyword\'s parameter reaches what its rule leads to: a passed test, also one that replaced the change', () => {
    const test = 'require_test "Command" 0 "panic" on_pass lose population n';
    for (const rule of [`on ship_change.AFTER when change.is("morale") then ${test}`, `on ship_change.BEFORE when change.is("morale") then replace change with ${test}`]) {
        const run = start({ ship: plated([3]), extra: `keyword "Padded" (n) { ${rule} }`, dice: [{ v: 1, sides: 100 }] });
        applyEffect(run, 'a', loseMorale);
        assert.equal(ship(run).pools.population.cur, 97, rule);
    }
});

test('the rules of a ship are asked for by checkpoint, in priority order, and only as far as they are read', () => {
    const extra = `component "Late" { meta { ref "inv:plate" } on ship_change.AFTER priority 9 then lose morale 1 }
        component "Early" { meta { ref "inv:plate" } on ship_change.AFTER priority 1 then lose morale 1 }
        ship "Other" { on ship_change.BEFORE then cancel change }`;
    const run = start({ extra });
    const names = (checkpoint) => [...run.rules.bound('a', run.encounter, checkpoint)].map((e) => e.name);
    assert.deepEqual([names('ship_change.AFTER'), names('ship_change.BEFORE'), names('upkeep.ROUND_END')], [['Early', 'Late'], ['Other'], []]);
    assert.equal(run.rules.bound('a', run.encounter, 'ship_change.AFTER').next().value.part.uid, 'a3');
});

// --- a flag gained goes by its name in change.to too --------------------------------
test('change.to is the flag a component gains, and empty when it loses one', () => {
    const say = (to) => `ship "Seen" { on ship_change.AFTER when change.is("component") and change.to == "${to}" then lose morale 1 }`;
    for (const name of ['on_fire', 'depressurised', 'disabled']) {
        const run = start({ extra: say(name) });
        applyEffect(run, 'a', flag(NAMED('Invented Plate'), name));
        assert.equal(ship(run).pools.morale.cur, 99, name);
        applyEffect(run, 'a', flag(NAMED('Invented Plate'), name, false));
        assert.equal(ship(run).pools.morale.cur, 99, name);
    }
});

test('the first event rule of the design runs as it is written there', () => {
    const extra = 'keyword "Sealed" { on ship_change.BEFORE when change.is("component") and change.to == "depressurised" and chance(50) then cancel change }';
    const sealed = build();
    sealed.parts[2].refs.push('kw:sealed');
    const opened = (face) => {
        const run = start({ ship: sealed, extra, dice: [die(face, 100)] });
        const e = applyEffect(run, 'a', flag(NAMED('Invented Plate'), 'depressurised'));
        return [e.cancelled, !!ship(run).components.a3?.depressurised];
    };
    assert.deepEqual([opened(50), opened(51)], [[true, false], [false, true]]);
});

// --- what derivation finds ----------------------------------------------------------
test('a part whose keyword changes numbers is a finding when no modifier source carries the keyword', () => {
    const extra = 'keyword "Drilled" { modify loss("morale") -2 }\nkeyword "Loud" { on ship_change.AFTER when change.is("integrity") then lose morale 1 }';
    const found = (modifierSources) => {
        const drilled = { ...build(), modifierSources };
        drilled.parts[2].refs.push('kw:drilled', 'kw:loud');
        const run = start({ ship: drilled, extra });
        return [applyEffect(run, 'a', loseMorale).amount, ship(run).derived.findings.map((f) => [f.kind, f.ref, f.part, f.uid])];
    };
    assert.deepEqual(found(undefined), [5, [['modifier_source_missing', 'kw:drilled', 'Invented Plate', 'a3']]]);
    assert.deepEqual(found([{ name: 'Invented Plate', uid: 'a3', refs: ['kw:drilled'], kind: 'component' }]), [3, []]);
});

test('a rule left out because its part gives no value for a parameter costs work all the same', () => {
    const extra = 'keyword "Costly" (n) { on ship_change.AFTER then lose population n }\nkeyword "Dear" (n) { on ship_change.AFTER then lose population n }';
    const ship = { ...build(), parts: Array.from({ length: 10 }, (_, i) => ({ uid: `m${i}`, name: `Part ${i}`, refs: ['kw:costly', 'kw:dear'] })) };
    const run = start({ ship, extra });
    const candidates = (max) => { const work = newWork(max); return [[...run.rules.bound('a', run.encounter, 'ship_change.AFTER', work)].length, work.n]; };
    assert.deepEqual([candidates(1000), candidates(7)], [[0, 20], [0, 7]]);
    run.work = newWork(5);
    applyEffect(run, 'a', loseMorale);
    assert.deepEqual(run.findings, [{ kind: 'work_limit', limit: 5 }]);
});

test('a derivation cut short by the work limit leaves the pools and the last whole derivation as they were', () => {
    const run = start({ extra: Array.from({ length: 20 }, (_, i) => `ship "Idle ${i}" { on ship_build.DERIVED when false then set armour = 1 }`).join('\n') });
    const { derived, pools } = structuredClone(ship(run));
    deriveActor(ship(run), run.rules, 'rt2', null, newWork(3));
    assert.deepEqual([ship(run).derived, ship(run).pools], [derived, pools]);
    ship(run).derived = null;
    deriveActor(ship(run), run.rules, 'rt2', null, newWork(3));
    assert.deepEqual([ship(run).derived.findings, ship(run).pools], [[{ kind: 'work_limit', limit: 3 }], pools]);
});

test('findings about missing modifier sources stop at the work limit, and cut long names short', () => {
    const extra = 'keyword "Drilled" { modify loss("morale") -2 }';
    const ship = { ...build(), parts: Array.from({ length: 30 }, (_, i) => ({ uid: `m${i}`, name: `${i} ${'x'.repeat(150)}`, refs: ['kw:drilled'] })), modifierSources: [] };
    const missing = (work) => newShipActor(ship, entryFor(extra), { name: 'S', system: 'rt2', work }).derived.findings.filter((f) => f.kind === 'modifier_source_missing');
    const all = newWork(1e6), whole = missing(all);
    assert.equal(whole.length, 30);
    assert.ok(whole.every((f) => f.message.length < 300), whole[0].message);
    const cut = missing(newWork(all.n - 10));
    assert.ok(cut.length > 0 && cut.length <= 20, `${cut.length} findings`);
});
