/**
 * The ship actor: a ship in play, its component states and what follows from them. Every ship and rule is invented.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actorRules, deriveActor, newShipActor, playState } from '../lib/ship-actor.mjs';
import { applyEffect, createRun } from '../lib/kernel.mjs';
import { compile } from '../lib/dsl/compiler.mjs';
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
    const registry = new Registry().addAll(compile(RULES + extra));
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

test('a component change passes the rules before and after it', () => {
    const guard = 'ship "Guard" { on ship_change.BEFORE when change.is("component") and change.to == "damaged" then cancel change }\n';
    const held = start({ extra: guard });
    const e = applyEffect(held, 'a', becomes(NAMED('Invented Shield'), 'damaged'));
    assert.deepEqual([e.cancelled, e.from, e.to, e.rules], [true, 'intact', 'damaged', ['test.actor/guard']]);
    assert.deepEqual([ship(held).components, ship(held).derived.current.shields], [{}, 1]);

    const blast = start({ extra: `component "Blast" { meta { ref "inv:plate" phase "PLAY" always } on ship_change.AFTER
        when change.is("component") and change.to == "destroyed" and component.state == "destroyed" then lose population 3; component this gains on_fire }` });
    applyEffect(blast, 'a', becomes(NAMED('Invented Plate'), 'destroyed'));
    assert.deepEqual(blast.events.map((x) => [x.kind, x.uid ?? x.pool, x.parent]), [['component', 'a3', null], ['lose', 'population', 'e1'], ['component', 'a3', 'e1']]);
    assert.equal(ship(blast).components.a3.onFire, true);
    applyEffect(blast, 'a', becomes(NAMED('Invented Plate'), 'destroyed'));      // already so: nothing changed, nothing follows
    assert.equal(blast.events.length, 4);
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
    applyEffect(run, 'a', becomes(NAMED('Invented Plate'), 'intact'));
    assert.deepEqual(ship(run).pools.integrity, { cur: 40, max: 45 });

    applyEffect(run, 'a', { kind: 'lose', pool: 'integrity', amount: 10 });
    applyEffect(run, 'a', becomes(NAMED('Invented Plate'), 'destroyed'));
    assert.deepEqual(ship(run).pools.integrity, { cur: 30, max: 40 });           // already under the new maximum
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
