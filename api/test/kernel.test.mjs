/**
 * The event-and-effect kernel: one change at a time, through typed modifiers, ship_change.BEFORE, the pools and
 * ship_change.AFTER, with its chains and their guards. Every rule and actor is invented.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEffect, createRun, MAX_CHAIN_DEPTH, MAX_RUN_EVENTS, MAX_RUN_WORK, newWork } from '../lib/kernel.mjs';
import { compile, compileRegisters, compileTables } from '../lib/dsl/compiler.mjs';
import { Registry } from '../lib/pipeline.mjs';
import { shipModifiers } from '../lib/ship-build.mjs';
import { MAX_DICE, rollScript } from '../lib/dice.mjs';
import { riggedDice, d100, die } from './helpers.mjs';

const before = (name, then, when = '') => `ship "${name}" { on ship_change.BEFORE ${when ? `when ${when} ` : ''}then ${then} }\n`;
const after = (name, then, when = '') => `ship "${name}" { on ship_change.AFTER ${when ? `when ${when} ` : ''}then ${then} }\n`;
const encounter = (pools = {}) => ({ actors: { a: {
    pools: { integrity: { cur: 40, max: 40 }, population: { cur: 100, max: 100 }, morale: { cur: 100, max: 100 }, ...pools },
    statuses: [], counters: {} } } });
/** A run over one actor "a" that every rule in `dsl` reaches; its `modify` lines become the actor's modifier list. */
const start = (dsl = '', { pools, dice = [], doc = encounter(pools), inputs } = {}) => {
    const registry = new Registry().addAll(compile(dsl)).addTables(compileTables(dsl));
    const registers = compileRegisters([dsl]).registers.toJSON();
    const { modifiers } = shipModifiers(registry, { modifierSources: [{ name: 'Test source', text: 'invented' }] });
    return createRun({ encounter: doc, rng: riggedDice(dice), system: 'rt2', inputs,
        rules: { registry, index: null, registers, modifiersFor: () => modifiers, bound: () => registry.all() } });
};
const lose = (pool, amount, cause = null) => ({ kind: 'lose', pool, amount, cause });
const restore = (pool, amount) => ({ kind: 'restore', pool, amount });
const cur = (run, pool) => run.encounter.actors.a.pools[pool].cur;
/** The events as [id, pool, applied amount, parent]. */
const trail = (run) => run.events.map((e) => [e.id, e.pool, e.amount, e.parent]);
const STEADY = 'ship "Steady" { on ship_build.MODIFIERS then modify loss("morale") -1 min 1 }\n';

test('a loss is reduced by a typed modifier but not under its minimum', () => {
    const run = start(STEADY);
    const one = applyEffect(run, 'a', lose('morale', 1));
    assert.deepEqual(one, { id: 'e1', actor: 'a', kind: 'lose', pool: 'morale', requested: 1, amount: 1, before: 100, after: 99,
        cause: null, source: null, parent: null, cancelled: false, rules: [] });
    const three = applyEffect(run, 'a', lose('morale', 3));
    assert.deepEqual([three.requested, three.amount, three.before, three.after], [3, 2, 99, 97]);
    assert.deepEqual(run.events, [one, three]);
    assert.equal(cur(run, 'morale'), 97);
    assert.equal(applyEffect(run, 'a', lose('population', 3)).amount, 3);        // the modifier names morale only
});

test('a loss modifier does not touch a restore, and one with a cause needs that cause', () => {
    const run = start('register loss_cause { "fire" }\nship "Damp" { on ship_build.MODIFIERS then modify loss("morale", "fire") -2 }\n',
        { pools: { morale: { cur: 50, max: 100 } } });
    assert.equal(applyEffect(run, 'a', lose('morale', 5, 'fire')).amount, 3);
    assert.equal(applyEffect(run, 'a', lose('morale', 5)).amount, 5);
    assert.equal(applyEffect(run, 'a', restore('morale', 5)).amount, 5);
});

test('reduce respects the minimum; cancel overrides it', () => {
    const reduced = start(STEADY + before('Brace', 'reduce change by 5'));
    const e = applyEffect(reduced, 'a', lose('morale', 4));
    assert.deepEqual([e.requested, e.amount, e.cancelled, e.rules], [4, 1, false, ['brace']]);

    const own = start(before('Brace', 'reduce change by 5 min 2'));
    assert.equal(applyEffect(own, 'a', lose('morale', 4)).amount, 2);
    assert.equal(applyEffect(own, 'a', lose('morale', 1)).amount, 1);            // a minimum never raises a smaller loss

    const cancelled = start(STEADY + before('Ignore', 'cancel change') + after('Echo', 'lose population 1'));
    const c = applyEffect(cancelled, 'a', lose('morale', 4));
    assert.deepEqual([c.amount, c.cancelled, c.before, c.after, c.rules], [0, true, 100, 100, ['ignore']]);
    assert.equal(cancelled.events.length, 1);                                    // nothing was applied: AFTER does not run
});

test('intercepts run in priority order on the amount so far; set overrides the minimum; none runs after a cancel', () => {
    const p = (n, name, then, when = '') => `ship "${name}" { on ship_change.BEFORE priority ${n} ${when} then ${then} }\n`;
    const order = start(p(2, 'Second', 'set change = change.amount * 2') + p(1, 'First', 'reduce change by 1'));
    const e = applyEffect(order, 'a', lose('morale', 4));
    assert.deepEqual([e.amount, e.rules], [6, ['first', 'second']]);

    assert.equal(applyEffect(start(STEADY + before('Hush', 'set change = 0')), 'a', lose('morale', 4)).amount, 0);

    const stop = start(p(1, 'First', 'cancel change') + p(2, 'Second', 'set change = 9', 'when chance(50)'));
    assert.deepEqual(applyEffect(stop, 'a', lose('morale', 4)).rules, ['first']);   // and no die is rolled for Second
});

test('a loss clamps at zero and reports what was applied', () => {
    const run = start('', { pools: { morale: { cur: 2, max: 100 } } });
    const e = applyEffect(run, 'a', lose('morale', 5));
    assert.deepEqual([e.requested, e.amount, e.before, e.after], [5, 2, 2, 0]);
    assert.equal(cur(run, 'morale'), 0);
});

test('a restore clamps at the maximum', () => {
    const run = start('', { pools: { integrity: { cur: 38, max: 40 } } });
    const e = applyEffect(run, 'a', restore('integrity', 5));
    assert.deepEqual([e.kind, e.requested, e.amount, e.before, e.after], ['restore', 5, 2, 38, 40]);
    assert.equal(cur(run, 'integrity'), 40);
});

test('a negative or non-numeric amount applies nothing and records a finding', () => {
    for (const amount of [-3, 'x', '3', NaN, Infinity, null, undefined]) {
        const run = start(after('Echo', 'lose population 1'));
        const e = applyEffect(run, 'a', lose('morale', amount));
        assert.deepEqual([e.amount, e.before, e.after, e.rules], [0, 100, 100, []]);
        assert.deepEqual(run.findings, [{ kind: 'bad_amount', actor: 'a', pool: 'morale', amount }]);
        assert.equal(run.events.length, 1);
    }
    const byRule = start(before('Backwards', 'set change = 0 - 2'));             // an intercept may not turn a loss round
    assert.equal(applyEffect(byRule, 'a', lose('morale', 1)).amount, 0);
    assert.deepEqual(byRule.findings, [{ kind: 'bad_amount', actor: 'a', pool: 'morale', amount: -2 }]);
});

test('an effect the kernel cannot place is a finding; an unknown actor is an error', () => {
    const run = start();
    assert.equal(applyEffect(run, 'a', lose('constructor', 1)), null);
    assert.equal(applyEffect(run, 'a', { kind: 'wobble' }), null);
    assert.deepEqual(run.findings, [{ kind: 'no_pool', actor: 'a', pool: 'constructor' }, { kind: 'unknown_effect', actor: 'a', effect: 'wobble' }]);
    assert.deepEqual(run.events, []);
    assert.throws(() => applyEffect(run, 'nobody', lose('morale', 1)), /Unknown actor 'nobody'/);
});

test('an AFTER rule chains a second effect with the first as parent', () => {
    const run = start(after('Breach', 'lose population change.amount; lose morale change.amount', 'change.is("lose") and change.is("integrity")'));
    const first = applyEffect(run, 'a', lose('integrity', 3), { source: 'b' });
    assert.deepEqual(trail(run), [['e1', 'integrity', 3, null], ['e2', 'population', 3, 'e1'], ['e3', 'morale', 3, 'e1']]);
    assert.deepEqual(first.rules, ['breach']);
    assert.deepEqual(run.events.map((e) => e.source), ['b', 'b', 'b']);
    assert.deepEqual([cur(run, 'integrity'), cur(run, 'population'), cur(run, 'morale')], [37, 97, 97]);
    assert.deepEqual(run.log.map((l) => l.effect), ['breach']);

    const clamped = start(after('Breach', 'lose population change.amount', 'change.is("integrity")'), { pools: { integrity: { cur: 2, max: 40 } } });
    applyEffect(clamped, 'a', lose('integrity', 9));
    assert.equal(cur(clamped, 'population'), 98);                                // the chain follows what was applied
    applyEffect(clamped, 'a', lose('integrity', 9));
    assert.equal(clamped.events.length, 3);                                      // nothing left to lose, nothing chained
});

test('AFTER sees the pool before and after the change', () => {
    const run = start(after('Unrest', 'lose population 1', 'crossed_below("morale", 70)'), { pools: { morale: { cur: 72, max: 100 } } });
    for (const n of [1, 3, 3]) applyEffect(run, 'a', lose('morale', n));
    assert.deepEqual(trail(run), [['e1', 'morale', 1, null], ['e2', 'morale', 3, null], ['e3', 'population', 1, 'e2'], ['e4', 'morale', 3, null]]);
});

test('a rule does not fire on a change it caused', () => {
    const run = start(after('Dread', 'lose morale 1', 'change.is("lose") and change.is("morale")'));
    applyEffect(run, 'a', lose('morale', 2));
    assert.deepEqual(trail(run), [['e1', 'morale', 2, null], ['e2', 'morale', 1, 'e1']]);
    assert.deepEqual(run.events.map((e) => e.rules), [['dread'], []]);
    assert.deepEqual(run.findings, []);
    assert.equal(cur(run, 'morale'), 97);
});

test('a rule that fired beside the raising rule still fires on the raised change', () => {
    const run = start(after('Breach', 'lose population 1', 'change.is("integrity")') + after('Gloom', 'lose morale 1', 'not change.is("morale")')
        + before('Damper', 'reduce change by 1 min 1'));
    applyEffect(run, 'a', lose('integrity', 3));
    assert.deepEqual(run.events.map((e) => [e.pool, e.amount, e.parent, e.rules]), [
        ['integrity', 2, null, ['damper', 'breach', 'gloom']],
        ['population', 1, 'e1', ['damper', 'gloom']],
        ['morale', 1, 'e2', ['damper']],
        ['morale', 1, 'e1', ['damper']],
    ]);
});

test('two rules that trigger each other stop with a finding', () => {
    const run = start(after('A', 'lose population 1', 'change.is("morale")') + after('B', 'lose morale 1', 'change.is("population")'));
    applyEffect(run, 'a', lose('morale', 1));
    assert.deepEqual(trail(run), [['e1', 'morale', 1, null], ['e2', 'population', 1, 'e1'], ['e3', 'morale', 1, 'e2']]);
    assert.deepEqual(run.events.map((e) => e.rules), [['a'], ['b'], []]);
    assert.deepEqual(run.findings, [{ kind: 'chain_stopped', chain: ['a', 'b', 'a'], actor: 'a', effect: 'lose', name: 'morale' }]);
    assert.deepEqual([cur(run, 'morale'), cur(run, 'population')], [98, 99]);
});

test('a guarded rule that would not have fired leaves no finding, and asking rolls no die', () => {
    const chain = after('A', 'lose population 1', 'change.is("integrity")') + after('B', 'lose morale 1', 'change.is("population")');
    const quiet = start(chain);
    applyEffect(quiet, 'a', lose('integrity', 1));
    assert.equal(quiet.events.length, 3);
    assert.deepEqual(quiet.findings, []);

    const dice = start(after('A', 'lose population 1', 'change.is("morale") and chance(50)') + after('B', 'lose morale 1', 'change.is("population")'),
        { dice: [d100(10)] });                                                   // one die: a second would throw
    applyEffect(dice, 'a', lose('morale', 1));
    assert.deepEqual(dice.findings, [{ kind: 'chain_stopped', chain: ['a', 'b', 'a'], actor: 'a', effect: 'lose', name: 'morale' }]);
});

test('a chain of different rules stops at the maximum depth', () => {
    assert.equal(MAX_CHAIN_DEPTH, 8);
    const run = start(Array.from({ length: 12 }, (_, i) => after(`Step ${i}`, `lose morale 1 cause "s${i + 1}"`, `change.cause == "s${i}"`)).join(''));
    applyEffect(run, 'a', lose('morale', 1, 's0'));
    assert.equal(run.events.length, 8);
    assert.deepEqual(run.findings, [{ kind: 'chain_stopped', chain: Array.from({ length: 8 }, (_, i) => `step-${i}`), actor: 'a', effect: 'lose', name: 'morale' }]);
    assert.equal(cur(run, 'morale'), 92);
});

test('replace applies the replacement and marks the original', () => {
    const run = start(before('Scapegoat', 'replace change with lose population 2 cause "duty"', 'change.is("morale")')
        + after('Echo', 'lose integrity 1', 'change.is("population")'));
    const original = applyEffect(run, 'a', lose('morale', 5));
    const replacement = run.events[1];
    assert.deepEqual([original.cancelled, original.amount, original.after, original.rules], [true, 0, 100, ['scapegoat']]);
    assert.equal(original.replacedBy, replacement.id);
    assert.deepEqual([replacement.pool, replacement.amount, replacement.cause, replacement.parent, replacement.rules], ['population', 2, 'duty', original.id, ['echo']]);
    assert.deepEqual(trail(run)[2], ['e3', 'integrity', 1, 'e2']);
    assert.equal(cur(run, 'morale'), 100);
});

test('no rule that fired on the original fires again on its replacement', () => {
    const run = start('ship "Trim" { on ship_change.BEFORE priority 1 then reduce change by 1 }\n'
        + 'ship "Swap" { on ship_change.BEFORE priority 2 then replace change with lose morale change.amount }\n');
    applyEffect(run, 'a', lose('morale', 5));
    assert.deepEqual(run.events.map((e) => [e.amount, e.rules]), [[0, ['trim', 'swap']], [4, []]]);
    assert.deepEqual(run.findings, []);
});

test('an effect a BEFORE rule raises is applied, even when the rule cancels the change', () => {
    const run = start(before('Trade', 'cancel change; lose population 1', 'change.is("morale")'));
    applyEffect(run, 'a', lose('morale', 5));
    assert.deepEqual(trail(run), [['e1', 'morale', 0, null], ['e2', 'population', 1, 'e1']]);
});

test('what a rule reports reaches the run', () => {
    const run = start(before('Hold', 'cancel change; emit "Hold", "Nobody moves."'));
    applyEffect(run, 'a', lose('morale', 5));
    assert.deepEqual(run.log.at(-1), { checkpoint: 'ship_change.BEFORE', actor: 'a', report: 'Hold', text: 'Nobody moves.' });
});

test('the input encounter is not mutated', () => {
    const doc = encounter();
    const copy = structuredClone(doc);
    const run = start(after('Breach', 'lose morale 1', 'change.is("integrity")'), { doc });
    applyEffect(run, 'a', lose('integrity', 3));
    assert.deepEqual(doc, copy);
    assert.deepEqual([cur(run, 'integrity'), cur(run, 'morale')], [37, 99]);
});

test('a loop through BEFORE rules stops with one finding', () => {
    const A = before('A', 'lose population 1', 'change.is("morale")');
    for (const B of [before, after].map((at) => at('B', 'lose morale 1', 'change.is("population")'))) {
        const run = start(A + B);
        applyEffect(run, 'a', lose('morale', 1));
        assert.deepEqual(trail(run), [['e1', 'morale', 1, null], ['e2', 'population', 1, 'e1'], ['e3', 'morale', 1, 'e2']]);
        assert.deepEqual(run.findings, [{ kind: 'chain_stopped', chain: ['a', 'b', 'a'], actor: 'a', effect: 'lose', name: 'morale' }]);
    }
    const alone = start(before('Dread', 'lose morale 1', 'change.is("morale")'));   // skipped on its own change: silent
    applyEffect(alone, 'a', lose('morale', 1));
    assert.equal(alone.events.length, 2);
    assert.deepEqual(alone.findings, []);
});

test('a loop of replacements ends in silence', () => {
    const run = start(before('A', 'replace change with lose population 1', 'change.is("morale")')
        + before('B', 'replace change with lose morale 1', 'change.is("population")'));
    applyEffect(run, 'a', lose('morale', 4));
    assert.deepEqual(run.events.map((e) => [e.pool, e.amount, e.cancelled]), [['morale', 0, true], ['population', 0, true], ['morale', 1, false]]);
    assert.deepEqual(run.findings, []);
});

test('a loop is reported when the guarded rule needs a high roll', () => {
    const run = start(after('A', 'lose population 1', 'change.is("morale") and not chance(50)') + after('B', 'lose morale 1', 'change.is("population")'),
        { dice: [d100(90)] });
    applyEffect(run, 'a', lose('morale', 1));
    assert.equal(run.events.length, 3);
    assert.deepEqual(run.findings, [{ kind: 'chain_stopped', chain: ['a', 'b', 'a'], actor: 'a', effect: 'lose', name: 'morale' }]);
});

test('a die-valued modifier is rolled into the loss, under its own label', () => {
    const loss = (modifier, face, amount) => {
        const run = start(`ship "Odds" { on ship_build.MODIFIERS then modify loss("morale") ${modifier} }`);
        run.rng = rollScript({ 'modifier:morale': face });
        const e = applyEffect(run, 'a', lose('morale', amount));
        assert.deepEqual(run.rng.trace.map((t) => [t.sides, t.label, t.value]), [[5, 'modifier:morale', face]]);
        return e.amount;
    };
    assert.equal(loss('-1d5', 3, 4), 1);
    assert.equal(loss('-1d5 min 2', 5, 4), 2);                                   // the same formula, minimum included
    assert.equal(loss('+1d5+1', 3, 4), 8);
    assert.equal(loss('-1d5+1', 3, 4), 2);                                       // -3 + 1
});

test('a modifier list that did not come from the rules rolls no more than the most dice a literal may have', () => {
    const run = start();
    const odds = { delta: 0, typed: { target: { kind: 'loss', name: 'morale' }, for: { kind: 'ship' }, dice: { count: 1e9, sides: 5, bonus: 0 } } };
    run.rules.modifiersFor = () => [odds];
    run.rng = rollScript({}, () => 0);
    assert.equal(applyEffect(run, 'a', lose('morale', 0)).amount, MAX_DICE);
    assert.equal(run.rng.trace.length, MAX_DICE);
});

test('a modifier whose condition the state does not answer is listed, not counted', () => {
    const run = start('ship "Crewed" { on ship_build.MODIFIERS when undamaged("chapel") then modify loss("morale") -2 }');
    const e = applyEffect(run, 'a', lose('morale', 4));
    assert.equal(e.amount, 4);
    assert.equal(e.undecided.length, 1);
    assert.deepEqual([e.undecided[0].delta, e.undecided[0].typed.when.undamaged], [-2, 'chapel']);
    assert.deepEqual(run.undecided, e.undecided);
    assert.equal('undecided' in applyEffect(run, 'a', lose('population', 4)), false);
    assert.equal(run.undecided.length, 1);
});

test('a run stops at its event limit, with one finding', () => {
    assert.equal(MAX_RUN_EVENTS, 200);
    const run = start(Array.from({ length: 6 }, (_, i) => after(`Fan ${i}`, 'lose morale 1; lose population 1')).join(''),
        { pools: { morale: { cur: 5000, max: 5000 }, population: { cur: 5000, max: 5000 } } });
    applyEffect(run, 'a', lose('integrity', 1));
    assert.equal(run.events.length, 200);
    assert.equal(applyEffect(run, 'a', lose('integrity', 1)), null);
    assert.equal(cur(run, 'integrity'), 39);
    assert.deepEqual(run.findings.filter((f) => f.kind === 'event_limit'), [{ kind: 'event_limit', limit: 200 }]);
});

test('a change reduced to nothing runs no AFTER rule', () => {
    const run = start(before('Brace', 'reduce change by 5') + after('Echo', 'lose population 1'));
    const e = applyEffect(run, 'a', lose('morale', 4));
    assert.deepEqual([e.amount, e.cancelled, e.rules], [0, false, ['brace']]);
    assert.deepEqual(run.events, [e]);
    assert.equal(cur(run, 'population'), 100);
});

// --- statuses ------------------------------------------------------------------
const status = (name, more = {}) => ({ kind: 'status', name, value: null, duration: null, location: null, reason: null, ...more });
const statuses = (run) => run.encounter.actors.a.statuses;

test('a status applied twice appears once, as last applied, and is gained once', () => {
    const run = start(after('Echo', 'lose morale 1', 'change.is("status") and change.to == "Shaken"'));
    const first = applyEffect(run, 'a', status('Shaken', { value: 2, duration: 1, reason: 'a near miss' }));
    assert.deepEqual(first, { id: 'e1', actor: 'a', kind: 'status', name: 'Shaken', severity: 2, duration: 1, reason: 'a near miss', had: false,
        source: null, parent: null, cancelled: false, rules: ['echo'] });
    const again = applyEffect(run, 'a', status('Shaken', { value: 2, duration: 4 }));
    assert.deepEqual([again.had, again.rules], [true, []]);
    assert.deepEqual(statuses(run), [{ name: 'Shaken', severity: 2, duration: 4 }]);
    assert.equal(cur(run, 'morale'), 99);
    applyEffect(run, 'a', status('Holed', { location: 'prow' }));
    assert.deepEqual(statuses(run)[1], { name: 'Holed', severity: null, duration: null, location: 'prow' });
});

test('a BEFORE rule that cancels a status makes the actor immune to it', () => {
    const run = start(before('Iron Will', 'cancel change', 'change.is("status") and change.to == "Shaken"'));
    const e = applyEffect(run, 'a', status('Shaken'));
    assert.deepEqual([e.cancelled, e.rules], [true, ['iron-will']]);
    assert.deepEqual(statuses(run), []);
    applyEffect(run, 'a', status('Holed'));
    assert.equal(statuses(run).length, 1);
});

test('clear_status removes the status by its whole name; clearing one the actor lacks changes nothing', () => {
    const run = start(after('Relief', 'restore morale 1', 'change.kind == "clear_status"'), { pools: { morale: { cur: 50, max: 100 } } });
    applyEffect(run, 'a', status('Badly Shaken'));
    const missed = applyEffect(run, 'a', { kind: 'clear_status', name: 'Badly' });
    assert.deepEqual([missed.had, missed.rules, statuses(run).length], [false, [], 1]);
    const e = applyEffect(run, 'a', { kind: 'clear_status', name: 'badly_shaken' });
    assert.deepEqual([e.kind, e.had, e.rules], ['clear_status', true, ['relief']]);
    assert.deepEqual(statuses(run), []);
    assert.equal(cur(run, 'morale'), 51);
});

test('a status without a name is a finding', () => {
    const run = start();
    assert.equal(applyEffect(run, 'a', { kind: 'status' }), null);
    assert.deepEqual(run.findings, [{ kind: 'no_status_name', actor: 'a', effect: 'status' }]);
});

// --- counters ------------------------------------------------------------------
const COUNTERS = 'register counter { "hits" }\n';
const counter = (name, op, value) => ({ kind: 'counter', name, op, value });

test('a counter is set or added to, and goes through both checkpoints', () => {
    const run = start(COUNTERS + after('Rattled', 'lose morale 1', 'change.kind == "counter" and counter("hits") >= 3'));
    const e = applyEffect(run, 'a', counter('hits', '+=', 2));
    assert.deepEqual([e.kind, e.name, e.before, e.after, e.rules], ['counter', 'hits', 0, 2, []]);
    assert.deepEqual(applyEffect(run, 'a', counter('hits', '+=', 1)).rules, ['rattled']);
    applyEffect(run, 'a', counter('hits', '=', 1));
    assert.deepEqual(run.encounter.actors.a.counters, { hits: 1 });
    assert.equal(cur(run, 'morale'), 99);

    const held = start(COUNTERS + before('Hold', 'cancel change', 'change.kind == "counter"'));
    const c = applyEffect(held, 'a', counter('hits', '+=', 1));
    assert.deepEqual([c.cancelled, c.after, held.encounter.actors.a.counters], [true, 0, {}]);
});

test('an unregistered counter, or a value that is no number, is a finding', () => {
    const run = start(COUNTERS);
    assert.equal(applyEffect(run, 'a', counter('misses', '=', 1)), null);
    assert.equal(applyEffect(run, 'a', counter('hits', '+=', 'x')), null);
    assert.deepEqual(run.findings, [{ kind: 'no_counter', actor: 'a', counter: 'misses' }, { kind: 'bad_amount', actor: 'a', counter: 'hits', amount: 'x' }]);
    assert.deepEqual([run.encounter.actors.a.counters, run.events], [{}, []]);
});

// --- tables --------------------------------------------------------------------
const TABLE = 'roll_table "Mishaps" { die 1d10  1-5: "Quiet"  6-9: "Sparks" then lose morale 2  10: "Smoke" => "Shaken" then lose population 1; emit "Smoke", "It spreads." }\n';
const onTable = (more = {}) => ({ kind: 'table', table: 'Mishaps', value: 0, area: null, row: null, ...more });

test('a table row runs its effects as children of the table event', () => {
    const run = start(TABLE, { dice: [die(6, 10), die(10, 10)] });
    const e = applyEffect(run, 'a', onTable());
    assert.deepEqual(e, { id: 'e1', actor: 'a', kind: 'table', table: 'Mishaps', roll: 6, modifier: 0, text: 'Sparks', source: null, parent: null, cancelled: false, rules: [] });
    assert.deepEqual([run.events[1].pool, run.events[1].amount, run.events[1].parent], ['morale', 2, 'e1']);
    applyEffect(run, 'a', onTable());
    assert.deepEqual(run.events.slice(2).map((x) => [x.kind, x.parent]), [['table', null], ['status', 'e3'], ['lose', 'e3']]);
    assert.equal(statuses(run)[0].name, 'Shaken');
    assert.deepEqual(run.log.at(-1), { event: 'e3', actor: 'a', report: 'Smoke', text: 'It spreads.' });
});

test('a named row rolls no die, not even that of a modifier', () => {
    const run = start('register table { "Mishaps" }\n' + TABLE + 'ship "Odds" { on ship_build.MODIFIERS then modify table("Mishaps") +1d5 }');
    const e = applyEffect(run, 'a', onTable({ row: 'Sparks' }));               // an empty queue: any die would throw
    assert.deepEqual([e.roll, e.text], [null, 'Sparks']);
    assert.equal(cur(run, 'morale'), 98);
});

test('typed table modifiers and the effect\'s own add up', () => {
    const run = start('register table { "Mishaps" }\n' + TABLE + 'ship "Odds" { on ship_build.MODIFIERS then modify table("Mishaps") +2; modify table("Mishaps") +1d5 }',
        { dice: [die(1, 5), die(2, 10)] });
    const e = applyEffect(run, 'a', onTable({ value: 1 }));
    assert.deepEqual([e.modifier, e.roll, e.text], [4, 6, 'Sparks']);
});

test('an unknown table, an unknown row and a bad modifier are findings', () => {
    const run = start(TABLE);
    for (const more of [{ table: 'Elsewhere' }, { row: 'Nope' }, { value: 'x' }]) assert.equal(applyEffect(run, 'a', onTable(more)), null);
    assert.deepEqual(run.findings, [{ kind: 'no_table', actor: 'a', table: 'Elsewhere' }, { kind: 'no_row', actor: 'a', table: 'Mishaps', row: 'Nope' },
        { kind: 'bad_amount', actor: 'a', table: 'Mishaps', amount: 'x' }]);
    assert.deepEqual(run.events, []);
});

test('a table that rolls on itself stops at the maximum depth', () => {
    const run = start('roll_table "Loop" { die 1d5 1-5: "Again" then roll_on "Loop" }', { dice: Array.from({ length: 8 }, () => die(1, 5)) });
    applyEffect(run, 'a', onTable({ table: 'Loop' }));
    assert.equal(run.events.length, 8);
    assert.deepEqual(run.findings.map((f) => f.kind), ['chain_stopped']);
});

test('a row sees the change that led to the roll', () => {
    const run = start('roll_table "Toll" { die 1d5 1-5: "Dead" then lose population change.amount }\n'
        + after('Breach', 'roll_on "Toll"', 'change.is("integrity")'), { dice: [die(1, 5)] });
    applyEffect(run, 'a', lose('integrity', 3));
    assert.deepEqual(run.events.map((e) => [e.kind, e.parent]), [['lose', null], ['table', 'e1'], ['lose', 'e2']]);
    assert.equal(cur(run, 'population'), 97);
});

// --- tests ---------------------------------------------------------------------
const crewed = (rating = 40) => { const doc = encounter(); doc.actors.a.seats = { crew: { crew_rating: rating } }; return doc; };
/** Lose 1 Hull Integrity; the rule then demands the test. -> the test event */
const demand = (test, opts, extra = '') => {
    const run = start(extra + after('Alarm', test, 'change.is("integrity")'), { doc: crewed(), ...opts });
    applyEffect(run, 'a', lose('integrity', 2));
    return { run, e: run.events[1] };
};

test('a failed test applies its follow-up and counts its degrees', () => {
    const { run, e } = demand('require_test "Command" 0 "panic" => apply_status "Shaken" duration 2 on_pass restore morale 1', { dice: [d100(80)] });
    assert.deepEqual([e.kind, e.skill, e.roll, e.target, e.success, e.dos, e.dof, e.outcome, e.parent], ['test', 'Command', 80, 40, false, 0, 5, 'panic', 'e1']);
    assert.deepEqual(statuses(run), [{ name: 'Shaken', severity: null, duration: 2 }]);
    assert.deepEqual([run.events.length, run.events[2].parent], [3, 'e2']);

    const table = demand('require_test "Command" 0 "panic" => roll_on "Mishaps"', { dice: [d100(80), die(6, 10)] }, TABLE).run;
    assert.deepEqual(table.events.map((x) => [x.kind, x.parent]), [['lose', null], ['test', 'e1'], ['table', 'e2'], ['lose', 'e3']]);
});

test('a passed test runs on_pass, which still sees the change', () => {
    const { run, e } = demand('require_test "Command" 0 "panic" => apply_status "Shaken" on_pass lose population change.amount; lose morale 1d5',
        { dice: [d100(20), die(3, 5)] });
    assert.deepEqual([e.success, e.dos, e.dof, e.outcome], [true, 3, 0, null]);
    assert.deepEqual(statuses(run), []);
    assert.deepEqual(run.events.slice(2).map((x) => [x.pool, x.amount, x.parent]), [['population', 2, 'e2'], ['morale', 3, 'e2']]);
});

test('the seat chosen for the test goes before the crew; modifiers of the ship and of its crew count', () => {
    const mods = 'register skill { "Command" }\nship "Bridge" { on ship_build.MODIFIERS then modify test("Command") +5; modify test("Command") +10 for crew; modify test("Command") +20 for squadrons }\n';
    const { e } = demand('require_test "Command" -10 "panic"', { dice: [d100(45)] }, mods);
    assert.deepEqual([e.target, e.modifiers, e.modifiedTarget, e.success, e.dos], [40, { declared: -10, ship: 5, crew: 10 }, 45, true, 1]);
    assert.equal(demand('require_test "Command" 0 "panic"', { dice: [d100(45)], inputs: { seatTarget: 55 } }).e.target, 55);
    assert.equal(demand('require_test "Command" 0 "panic"', { dice: [d100(45)], doc: encounter() }).e.target, 0);
});

test('a test rolls under its own label', () => {
    const run = start('', { doc: crewed() });
    run.rng = rollScript({ 'test:Command': 80 });
    applyEffect(run, 'a', { kind: 'test', characteristic: 'Command', value: 0 });
    assert.deepEqual(run.rng.trace.map((t) => [t.label, t.value]), [['test:Command', 80]]);
});

test('a test\'s damage follow-up has no meaning for an actor with pools: a finding, and no die', () => {
    const { run } = demand('require_test "Command" 0 "panic" => damage 1d10', { dice: [d100(80)] });
    assert.deepEqual(run.findings, [{ kind: 'unsupported_follow_up', actor: 'a', skill: 'Command', followUp: 'damage' }]);
});

// --- loops, gaps and clauses that would otherwise pass in silence ----------------
test('a loop through a test or a table is reported; a rule that raises its own change directly is not', () => {
    const TOLL = 'roll_table "Toll" { die 1d5 1-5: "Cracks" then lose integrity 1 }\n';
    for (const [then, dice] of [
        ['require_test "Command" 0 "panic" on_pass lose integrity 1', [d100(20)]],
        ['require_test "Command" 0 "panic" => roll_on "Toll"', [d100(80), die(1, 5)]],
        ['roll_on "Toll"', [die(1, 5)]],
    ]) {
        const run = start(TOLL + after('Alarm', then, 'change.is("integrity")'), { doc: crewed(), dice });
        applyEffect(run, 'a', lose('integrity', 3));
        assert.deepEqual(run.findings, [{ kind: 'chain_stopped', chain: ['alarm', 'alarm'], actor: 'a', effect: 'lose', name: 'integrity' }], then);
        assert.equal(cur(run, 'integrity'), 36);
    }
    const replaced = start(TOLL + before('Swap', 'replace change with roll_on "Toll"', 'change.is("integrity")'), { dice: [die(1, 5)] });
    applyEffect(replaced, 'a', lose('integrity', 3));
    assert.deepEqual(replaced.findings, [{ kind: 'chain_stopped', chain: ['swap', 'swap'], actor: 'a', effect: 'lose', name: 'integrity' }]);

    const direct = start(after('Alarm', 'lose integrity 1', 'change.is("integrity")'));
    applyEffect(direct, 'a', lose('integrity', 3));
    assert.deepEqual([direct.findings, cur(direct, 'integrity')], [[], 36]);
});

test('a branching table loop is reported once, by the name of what was refused', () => {
    const run = start('roll_table "Loop" { die 1d5 1-5: "Again" then roll_on "Loop"; roll_on "Loop" }', { dice: Array.from({ length: 200 }, () => die(1, 5)) });
    applyEffect(run, 'a', onTable({ table: 'Loop' }));
    assert.deepEqual(run.findings, [{ kind: 'chain_stopped', chain: [], actor: 'a', effect: 'table', name: 'Loop' }, { kind: 'event_limit', limit: 200 }]);
});

test('a row that raises a guarded change several times is reported once for each distinct cause', () => {
    const run = start('roll_table "Toll" { die 1d5 1-5: "Cracks" then lose integrity 1; lose integrity 1; lose morale 1; lose morale 1 }\n'
        + after('Alarm', 'roll_on "Toll"', 'change.kind == "lose"'), { dice: [die(1, 5), die(1, 5)] });
    const stopped = ['integrity', 'morale'].map((name) => ({ kind: 'chain_stopped', chain: ['alarm', 'alarm'], actor: 'a', effect: 'lose', name }));
    applyEffect(run, 'a', lose('integrity', 1));
    assert.deepEqual(run.findings, stopped);
    applyEffect(run, 'a', lose('integrity', 1));                                 // the same causes later in the run
    assert.deepEqual(run.findings, stopped);
});

test('two unrelated chains that both reach the maximum depth are both reported', () => {
    const steps = (letter) => Array.from({ length: 8 }, (_, i) => after(`${letter} ${i}`, `lose morale 1 cause "${letter}${i + 1}"`, `change.cause == "${letter}${i}"`)).join('');
    const run = start(steps('p') + steps('q'));
    for (const letter of ['p', 'q', 'p']) applyEffect(run, 'a', lose('morale', 1, `${letter}0`));
    assert.deepEqual(run.findings, ['p', 'q'].map((letter) => ({ kind: 'chain_stopped', chain: Array.from({ length: 8 }, (_, i) => `${letter}-${i}`),
        actor: 'a', effect: 'lose', name: 'morale' })));
});

test('a target that is no number is a finding, and nothing is rolled', () => {
    for (const seatTarget of ['x', NaN, '55']) {
        const { run } = demand('require_test "Command" 0 "panic" => apply_status "Shaken"', { inputs: { seatTarget } });    // no dice: a roll would throw
        assert.deepEqual(run.findings, [{ kind: 'bad_amount', actor: 'a', skill: 'Command', field: 'target', amount: seatTarget }]);
        assert.deepEqual([run.events.length, statuses(run)], [1, []]);
    }
});

test('a roll that no row covers is a finding', () => {
    const run = start('roll_table "Gaps" { die 1d5 1-2: "Quiet" 5: "Loud" }', { dice: [die(3, 5)] });
    const e = applyEffect(run, 'a', onTable({ table: 'Gaps' }));
    assert.deepEqual([e.roll, run.findings], [3, [{ kind: 'no_matching_row', actor: 'a', table: 'Gaps', roll: 3 }]]);
});

test('a rule tells one counter from another by change.to', () => {
    const run = start('register counter { "hits", "heat" }\n' + before('Cooled', 'cancel change', 'change.kind == "counter" and change.to == "heat"'));
    applyEffect(run, 'a', counter('heat', '+=', 1));
    applyEffect(run, 'a', counter('hits', '+=', 1));
    assert.deepEqual(run.encounter.actors.a.counters, { hits: 1 });
    assert.deepEqual(run.events.map((e) => e.cancelled), [true, false]);
});

test('avoids_hit has no meaning for a ship\'s test: a finding', () => {
    const { run, e } = demand('require_test "Command" 0 "panic" avoids_hit', { dice: [d100(20)] });
    assert.equal(e.success, true);
    assert.deepEqual(run.findings, [{ kind: 'unsupported_follow_up', actor: 'a', skill: 'Command', followUp: 'avoids_hit' }]);
});

// --- the work of a run ---------------------------------------------------------------
/** A run of `n` rules, each bound to actor "a", with a budget of `max` units of work. */
const limited = (n, then, max, { on = after, when = '' } = {}) => {
    const run = start(Array.from({ length: n }, (_, i) => on(`Rule ${i}`, then, when)).join(''));
    run.work = newWork(max);
    return run;
};

test('a run stops when its work is used up, with one finding, however little its rules do', () => {
    assert.equal(MAX_RUN_WORK, 1_000_000);
    const idle = limited(40, 'lose morale 1', 100, { when: 'chance(50) and false' });
    idle.rules.registry.all().forEach((e) => { e.when = () => false; });
    for (let i = 0; i < 20; i++) applyEffect(idle, 'a', lose('integrity', 1));
    assert.deepEqual(idle.findings, [{ kind: 'work_limit', limit: 100 }]);
    assert.equal(idle.events.length, 3);                                         // 40 rules an event: the third has no room for all
    assert.equal(cur(idle, 'integrity'), 37);
    assert.equal(idle.work.n, 100);
});

test('what rules only say counts as work: the log and the findings are never longer than the budget', () => {
    const talk = limited(30, 'emit "Creak"', 200);
    for (let i = 0; i < 200; i++) applyEffect(talk, 'a', lose('integrity', 0.1));
    assert.ok(talk.log.length > 100 && talk.log.length <= 200, `${talk.log.length} entries`);
    assert.deepEqual(talk.findings, [{ kind: 'work_limit', limit: 200 }]);

    const found = limited(30, 'declare finding "odd" "Look here"', 200);
    for (let i = 0; i < 200; i++) applyEffect(found, 'a', lose('integrity', 0.1));
    assert.ok(found.findings.length <= 201, `${found.findings.length} findings`);
    assert.equal(found.findings.filter((f) => f.kind === 'work_limit').length, 1);
});

test('a change whose BEFORE rules were cut short is not applied, and its event says so', () => {
    const run = limited(10, 'reduce change by 1', 5, { on: before });
    const e = applyEffect(run, 'a', lose('morale', 20));
    assert.deepEqual([e.amount, e.stopped, e.cancelled, cur(run, 'morale')], [0, true, false, 100]);
    assert.equal(applyEffect(run, 'a', lose('morale', 20)), null);
    assert.deepEqual(run.findings, [{ kind: 'work_limit', limit: 5 }]);
});

test('runs that share a budget of work use it up together', () => {
    const work = newWork(100), runs = [0, 1].map(() => Object.assign(limited(20, 'emit "Creak"', 0), { work }));
    applyEffect(runs[0], 'a', lose('integrity', 1));
    assert.deepEqual(runs[0].findings, []);
    applyEffect(runs[1], 'a', lose('integrity', 1));
    assert.deepEqual(runs[1].findings, [{ kind: 'work_limit', limit: 100 }]);
});
