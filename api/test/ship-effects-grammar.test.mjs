/**
 * The ship_change grammar: effect verbs, intercept verbs, the change / source / relation scopes, the pool functions,
 * the counter and status registers, and `meta { always }`. Nothing here applies an effect to a ship: each verb is run
 * on a bare context and its record is checked. Every rule and name is invented.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPlayNames, compile, compileActions, compileRegisters, compileTables } from '../lib/dsl/compiler.mjs';
import { DslError } from '../lib/dsl/tokenizer.mjs';
import { parse } from '../lib/dsl/parser.mjs';
import { evalNode } from '../lib/dsl/interpreter.mjs';
import { DSL_DOCS } from '../lib/dsl/docs.mjs';
import { FACT_DEFS, SCOPE_NAMES, SCOPED_FACTS } from '../lib/dsl/vocabulary.mjs';
import { CHECKPOINTS, PIPELINES } from '../lib/pipeline.mjs';
import { RollContext } from '../lib/context.mjs';
import { dispatch } from '../lib/api-router.mjs';
import { riggedDice, die } from './helpers.mjs';

const rule = (actions, on = 'ship_change.AFTER', when = '') => `ship "Probe" { on ${on} ${when ? `when ${when} ` : ''}then ${actions} }`;
const context = (init = {}, dice = []) => new RollContext({ raised: [], rng: riggedDice(dice), ...init });
/** Compile the actions into a rule, apply it, and return the context. */
const run = (actions, init, dice, on) => {
    const ctx = context(init, dice);
    for (const eff of compile(rule(actions, on))) eff.apply(ctx);
    return ctx;
};
const raised = (...args) => run(...args).raised;
/** Is the predicate true for this context? */
const holds = (predicate, init) => compile(rule('lose morale 1', 'ship_change.AFTER', predicate))[0].when(context(init));
/** The value of an expression in this context. */
const value = (expr, init) => evalNode(parse(rule(`lose morale ${expr}`)).rules[0].actions[0].value, context(init));
const refused = (fn, message) => assert.throws(fn, (e) => {
    assert.ok(e instanceof DslError, `expected a DslError, got ${e}`);
    assert.match(e.rawMessage, message);
    return true;
});

// --- checkpoints -------------------------------------------------------------
test('the ship_change pipeline and the round-start tick exist', () => {
    assert.equal(CHECKPOINTS.SHIP_CHANGE_BEFORE, 'ship_change.BEFORE');
    assert.equal(CHECKPOINTS.SHIP_CHANGE_AFTER, 'ship_change.AFTER');
    assert.equal(CHECKPOINTS.UPKEEP_ROUND_START, 'upkeep.ROUND_START');
    assert.deepEqual(PIPELINES.ship_change, ['ship_change.BEFORE', 'ship_change.AFTER']);
    assert.ok(PIPELINES.upkeep.includes('upkeep.ROUND_START'));
    assert.equal(compile(rule('lose morale 1', 'upkeep.ROUND_START'))[0].checkpoint, 'upkeep.ROUND_START');
});

// --- effect verbs ------------------------------------------------------------
test('lose and restore push a pool record with the amount rolled', () => {
    assert.deepEqual(raised('lose morale 1d5 cause "fire"', {}, [die(3, 5)]), [{ kind: 'lose', pool: 'morale', amount: 3, cause: 'fire' }]);
    assert.deepEqual(raised('lose integrity 2; restore population 1 + 1'), [
        { kind: 'lose', pool: 'integrity', amount: 2, cause: null },
        { kind: 'restore', pool: 'population', amount: 2 },
    ]);
    assert.deepEqual(raised('lose population change.amount * 2', { change: { amount: 4 } }), [{ kind: 'lose', pool: 'population', amount: 8, cause: null }]);
});

test('component pushes a state or a flag for each kind of selector', () => {
    const states = [
        ['chosen', { by: 'chosen' }], ['this', { by: 'this' }], ['struck', { by: 'struck' }], ['random', { by: 'random' }],
        ['random "void shield"', { by: 'random', type: 'void shield' }],
        ['named("Invented Shield")', { by: 'named', name: 'Invented Shield' }],
        ['of_type("Identifier")', { by: 'of_type', type: 'Identifier' }],      // a type is text, never read as an expression
    ];
    for (const [src, selector] of states) {
        assert.deepEqual(raised(`component ${src} becomes damaged`), [{ kind: 'component', selector, state: 'damaged' }], src);
    }
    assert.deepEqual(raised('component random "void shield" gains on_fire'),
        [{ kind: 'component', selector: { by: 'random', type: 'void shield' }, flag: 'on_fire', on: true }]);
    assert.deepEqual(raised('component this loses depressurised'), [{ kind: 'component', selector: { by: 'this' }, flag: 'depressurised', on: false }]);
    for (const s of ['intact', 'unpowered', 'damaged', 'destroyed']) assert.equal(raised(`component this becomes ${s}`)[0].state, s);
    for (const f of ['on_fire', 'depressurised', 'disabled']) assert.equal(raised(`component this gains ${f}`)[0].flag, f);
});

test('set counter pushes the operator and the value', () => {
    assert.deepEqual(raised('set counter "hits taken" += 1; set counter "hits taken" = 0'), [
        { kind: 'counter', name: 'hits taken', op: '+=', value: 1 },
        { kind: 'counter', name: 'hits taken', op: '=', value: 0 },
    ]);
});

test('status, table and test verbs push records when the kernel runs them', () => {
    const kernel = { kernel: true };
    assert.deepEqual(raised('apply_status "Shaken" value 1 + 1 duration 1d5, "a near miss"', kernel, [die(4, 5)]),
        [{ kind: 'status', name: 'Shaken', value: 2, duration: 4, location: null, reason: 'a near miss' }]);
    assert.deepEqual(raised('clear_status "Shaken"', kernel), [{ kind: 'clear_status', name: 'Shaken' }]);
    assert.deepEqual(raised('roll_on "Mishaps" + 5 row "Sparks"; roll_on "Mishaps"', kernel), [
        { kind: 'table', table: 'Mishaps', value: 5, area: null, row: 'Sparks' },
        { kind: 'table', table: 'Mishaps', value: 0, area: null, row: null },
    ]);
    const [t] = raised('require_test "Command" -10 "panic" => apply_status "Shaken" duration 2 on_pass restore morale 1', kernel);
    const { onPass, ...rest } = t;
    assert.deepEqual(rest, {
        kind: 'test', characteristic: 'Command', value: -10, onFail: 'panic', onFailRollTable: null,
        onFailApply: { name: 'Shaken', value: null, duration: 2, location: null }, onFailDamage: null, avoidsHit: false,
    });
    assert.deepEqual(onPass.map((a) => a.action), ['restore']);                    // still data: the kernel runs it
    const [d] = raised('require_test "Command" 0 "panic" => damage 1d10', kernel, [die(7, 10)]);
    assert.equal(d.onFailDamage(), 7);                                             // rolled only when asked for
});

test('without a kernel the same verbs keep their old targets', () => {
    const ctx = run('apply_status "Shaken"; clear_status "Shaken"; roll_on "Mishaps"; require_test "Command" 0 "panic"',
        { targetEffects: { tests: [], statuses: [] } });
    assert.deepEqual(ctx.raised, []);
    assert.equal(ctx.targetEffects.statuses[0].status, 'Shaken');
    assert.deepEqual(ctx.targetEffects.cleared, [{ status: 'Shaken' }]);
    assert.equal(ctx.tableRolls[0].table, 'Mishaps');
    assert.equal(ctx.targetEffects.tests[0].modifier, 0);
});

test('a wrong pool, state, flag or selector is a load-time error that lists the right ones', () => {
    const bad = (action, message) => refused(() => compile(rule(action)), message);
    for (const verb of ['lose', 'restore']) bad(`${verb} hull 1`, /^Unknown pool 'hull' \(one of: (?=.*integrity)(?=.*population)(?=.*morale)/);
    bad('component this becomes broken', /^Unknown component state 'broken' \(one of: intact, unpowered, damaged, destroyed\)$/);
    bad('component this gains fire', /^Unknown component flag 'fire' \(one of: on_fire, depressurised, disabled\)$/);
    bad('component any becomes damaged', /^Expected a component selector \(chosen, this, struck, random \["type"\], named\("…"\), of_type\("…"\)\)$/);
    bad('component this burns', /^Expected 'becomes', 'gains' or 'loses' after the component$/);
    bad('set counter "hits" 1', /^Expected '=' or '\+=' after the counter's name$/);
    bad('lose morale chnace(5)', /^Unknown function 'chnace\(\)' in rule "Probe"$/);
    bad('set counter "hits" = chnge.amount', /^Unknown scope 'chnge' in rule "Probe"/);
});

// --- action lists outside a rule's own branch --------------------------------
test('the new verbs are checked in table rows, action outcomes and on_pass lists', () => {
    const table = (a) => `roll_table "T" { die 1d5 1-4: "Quiet" 5: "Sparks" then ${a} }`;
    const action = (a) => `action "X" { type Half success then ${a} }`;
    const passed = (a) => rule(`require_test "Command" 0 "panic" on_pass ${a}`);
    const replaced = (a) => rule(`replace change with ${a}`, 'ship_change.BEFORE');
    for (const [compiler, src] of [[compileTables, table], [compileActions, action], [compile, passed], [compile, replaced]]) {
        refused(() => compiler(src('lose hull 1')), /^Unknown pool 'hull'/);
        refused(() => compiler(src('lose morale chnace(5)')), /^Unknown function 'chnace\(\)' in /);
        refused(() => compiler(src('set counter "x" += detectoin')), /^Unknown fact 'detectoin' in /);
        refused(() => compiler(src('lose morale pool("hull")')), /^pool\(\): unknown name "hull" in /);
        assert.equal(compiler(src('component of_type("Call") gains on_fire')).length, 1);
    }
    const [t] = compileTables(table('lose morale 2; component random gains on_fire'));
    assert.deepEqual(t.rows[1].actions.map((a) => a.action), ['lose', 'component']);
    refused(() => compile(replaced('require_test "Command" 0 "panic" on_pass lose morale chnace(5)')), /^Unknown function 'chnace\(\)'/);
    refused(() => compile(replaced('require_test "Command" 0 "panic" on_pass note "Hush"')), /^'note' belongs in a rule at ship_build\.MODIFIERS/);
});

// --- intercept verbs ---------------------------------------------------------
const intercept = (actions, dice) => run(actions, { change: { kind: 'lose', pool: 'morale', amount: 5, reductions: [] } }, dice, 'ship_change.BEFORE');

test('intercept verbs write onto the change', () => {
    assert.equal(intercept('cancel change').change.cancelled, true);
    assert.deepEqual(intercept('reduce change by 1d5 min 1; reduce change by 2', [die(3, 5)]).change.reductions, [{ by: 3, min: 1 }, { by: 2, min: null }]);
    assert.equal(intercept('set change = change.amount - 1').change.set, 4);
    const ctx = intercept('replace change with lose integrity 1d5 cause "fire"', [die(2, 5)]);
    assert.deepEqual(ctx.change.replacement, { kind: 'lose', pool: 'integrity', amount: 2, cause: 'fire' });
    assert.deepEqual(ctx.raised, []);                                              // the replacement is not also raised
    assert.deepEqual(intercept('replace change with apply_status "Shaken"').change.replacement,
        { kind: 'status', name: 'Shaken', value: null, duration: null, location: null, reason: null });
    assert.deepEqual(intercept('replace change with set counter "saved" += 1').change.replacement, { kind: 'counter', name: 'saved', op: '+=', value: 1 });
});

test('intercept verbs belong only in a rule at ship_change.BEFORE', () => {
    for (const verb of ['cancel change', 'reduce change by 1', 'set change = 1', 'replace change with lose morale 1']) {
        const elsewhere = /only .* ship_change\.BEFORE/;
        refused(() => compile(rule(verb)), elsewhere);
        refused(() => compile(rule(verb, 'upkeep.ROUND_START')), elsewhere);
        refused(() => compile(rule(`require_test "Command" 0 "panic" on_pass ${verb}`, 'ship_change.BEFORE')), elsewhere);
        refused(() => compileTables(`roll_table "T" { die 1d5 1-5: "Quiet" then ${verb} }`), elsewhere);
        refused(() => compileActions(`action "X" { type Half success then ${verb} }`), elsewhere);
    }
});

test('malformed intercepts are refused', () => {
    const bad = (action, message) => refused(() => compile(rule(action, 'ship_change.BEFORE')), message);
    bad('set change += 1', /^Expected '=' after 'set change'$/);
    bad('reduce change 1', /^Expected 'by'$/);
    bad('replace change with emit "x"', /^Expected an effect after 'with'/);
    bad('replace change with cancel change', /^Expected an effect after 'with'/);
    bad('cancel morale', /^Expected 'modifier'$/);
});

// --- scopes ------------------------------------------------------------------
test('the change scope reads the change in hand', () => {
    const change = { kind: 'component', pool: null, amount: 0, cause: null, to: 'damaged', flag: 'on_fire' };
    assert.ok(holds('change.kind == "component" and change.to == "damaged" and change.flag == "on_fire"', { change }));
    assert.ok(holds('change.pool == "" and change.cause == "" and change.amount == 0', { change }));
    assert.ok(holds('change.pool == "morale" and change.cause == "fire" and change.amount == 3', { change: { kind: 'lose', pool: 'morale', amount: 3, cause: 'fire' } }));
    assert.ok(holds('change.kind == "" and change.amount == 0', {}));              // no change in hand
});

test('change.is matches a kind or a pool, and checks the word', () => {
    const lose = { change: { kind: 'lose', pool: 'morale' } };
    assert.ok(holds('change.is("lose") and change.is("morale")', lose));
    assert.ok(!holds('change.is("restore") or change.is("component") or change.is("status") or change.is("integrity")', lose));
    assert.ok(holds('change.is("status")', { change: { kind: 'status', to: 'Shaken' } }));
    assert.ok(!holds('change.is("lose")', {}));
    refused(() => compile(rule('lose morale 1', 'ship_change.AFTER', 'change.is("loose")')), /^is\(\): unknown name "loose"/);
    refused(() => compile(rule('lose morale 1', 'ship_change.AFTER', 'change.is("lose,morale")')), /^is\(\): unknown name "lose,morale"/);
});

test('the source scope has every ship fact, read from the other ship', () => {
    assert.ok(SCOPE_NAMES.includes('source'));
    assert.deepEqual(Object.keys(SCOPED_FACTS.source), Object.keys(SCOPED_FACTS.ship));
    const ships = { ship: { faction: 'Azure', category: 'F' }, sourceShip: { faction: 'Umber', category: 'C', parts: [{ onFire: true }] } };
    assert.ok(holds('ship.faction == "Azure" and source.faction == "Umber" and source.category == "C"', ships));
    assert.ok(holds('source.fire_aboard and not ship.fire_aboard', ships));
    assert.ok(holds('source.faction == ""', { ship: ships.ship }));                // no source ship: not this one's facts
});

test('relation facts read ctx.relation, and are null without one', () => {
    assert.ok(holds('relation.range <= 5 and relation.arc == "prow" and relation.facing == "aft"', { relation: { range: 4, arc: 'prow', facing: 'aft' } }));
    for (const f of ['range', 'arc', 'facing']) {
        assert.equal(SCOPED_FACTS.relation[f]({}), null);
        assert.equal(SCOPED_FACTS.relation[f]({ relation: {} }), null);
    }
});

// --- functions ---------------------------------------------------------------
const actor = { pools: { morale: { cur: 70, max: 100 }, integrity: { cur: 31, max: 40 } }, counters: { hits: 2 } };

test('pool, below and counter read the ship actor', () => {
    assert.equal(value('pool("morale")', { actor }), 70);
    assert.equal(value('pool("morale")', {}), 0);
    assert.equal(value('counter("hits")', { actor }), 2);
    assert.equal(value('counter("misses")', { actor }), 0);
    assert.ok(holds('below("morale", 70)', { actor }));
    assert.ok(!holds('below("morale", 69)', { actor }));
    assert.ok(!holds('below("population", 70)', { actor }));                       // a pool the actor lacks is not low
    refused(() => compile(rule('lose morale 1', 'ship_change.AFTER', 'below("hull", 70)')), /^below\(\): unknown name "hull"/);
    refused(() => compile(rule('lose morale pool("morale,integrity")')), /^pool\(\): unknown name "morale,integrity"/);
});

test('crossed_below and crossed_above are true only when the change moved the pool across the value', () => {
    const moved = (before, after, pool = 'morale') => ({ actor, change: { kind: after < before ? 'lose' : 'restore', pool, before, after } });
    for (const [fn, before, after, want] of [
        ['crossed_below', 72, 69, true], ['crossed_below', 69, 66, false], ['crossed_below', 71, 70, true], ['crossed_below', 70, 69, false], ['crossed_below', 69, 72, false],
        ['crossed_above', 69, 72, true], ['crossed_above', 72, 75, false], ['crossed_above', 70, 71, true], ['crossed_above', 69, 70, false], ['crossed_above', 72, 69, false],
    ]) assert.equal(holds(`${fn}("morale", 70)`, moved(before, after)), want, `${fn} ${before} → ${after}`);
    assert.ok(!holds('crossed_below("integrity", 70)', moved(72, 69)));            // another pool moved
    assert.ok(!holds('crossed_below("morale", 70)', { actor }));                   // no change in hand
    assert.ok(!holds('crossed_below("morale", 70)', { actor, change: { kind: 'lose', pool: 'morale', amount: 5 } }));   // not applied yet
});

// --- registers and meta ------------------------------------------------------
test('counter and status registers; a counter resets each round or never', () => {
    const { registers } = compileRegisters(['register counter { "hits" as "Hits taken" reset round, "scars", "kills" reset never }  register status { "Shaken" }']);
    assert.deepEqual(registers.toJSON(), {
        counter: [{ id: 'hits', label: 'Hits taken', reset: 'round' }, { id: 'scars', label: 'Scars', reset: 'never' }, { id: 'kills', label: 'Kills', reset: 'never' }],
        status: [{ id: 'Shaken', label: 'Shaken' }],
    });
    refused(() => parse('register counter { "hits" reset daily }'), /^Expected 'round' or 'never' after reset$/);
    refused(() => parse('register status { "Shaken" reset round }'), /^'reset' applies to counters only$/);
});

/** What the ship routes and rules/validate say about a text: the error, or null. */
const loadErrors = (text) => [dispatch('POST', '/api/ship', { dsl: [text] }), dispatch('POST', '/api/rules/validate', { rules: text })].map((r) => r.body.error ?? null);
/** The places a name may stand in; `a` is an action. */
const PLACES = [(a) => rule(a), (a) => rule(`require_test "Command" 0 "panic" on_pass ${a}`), (a) => rule(`replace change with ${a}`, 'ship_change.BEFORE'),
    (a) => `roll_table "T" { die 1d5 1-5: "Sparks" then ${a} }`, (a) => `action "X" { type Half success then ${a} }`];

test('an undeclared counter is an error where a rule set is loaded', () => {
    const declared = 'register counter { "hits" }\n';
    for (const place of PLACES) {
        assert.deepEqual(loadErrors(declared + place('set counter "hits" += 1')), [null, null]);
        for (const e of loadErrors(declared + place('set counter "hist" += 1'))) assert.match(e, /"hist" is not a registered counter in (rule|table|action) "/);
    }
    for (const src of [rule('lose morale counter("hist")'), rule('lose morale 1', 'ship_change.AFTER', 'counter("hist") >= 2')]) {
        for (const e of loadErrors(src)) assert.match(e, /"hist" is not a registered counter in rule "Probe" — no file declares any/);
    }
    const across = dispatch('POST', '/api/ship', { dsl: [declared, rule('set counter "hits" += 1')] });       // declared in another file
    assert.equal(across.status, 200);
});

test('status names are checked only when the rule set declares statuses', () => {
    const declared = 'register status { "Shaken" }\n';
    const places = [...PLACES.flatMap((p) => ['apply_status', 'clear_status'].map((verb) => (n) => p(`${verb} "${n}"`))),
        (n) => rule(`require_test "Command" 0 "panic" => apply_status "${n}"`), (n) => `roll_table "T" { die 1d5 1-5: "Sparks" => "${n}" }`];
    for (const place of places) {
        assert.deepEqual(loadErrors(place('Shakne')), [null, null]);
        assert.deepEqual(loadErrors(declared + place('Shaken')), [null, null]);
        for (const e of loadErrors(declared + place('Shakne'))) assert.match(e, /"Shakne" is not a registered status in /);
    }
});

test('the counter and status names in a typed modifier\'s conditions are checked as well', () => {
    const declared = 'register counter { "hits" } register status { "Shaken" }\n';
    const modifier = (when) => `ship "Probe" { on ship_build.MODIFIERS when ${when} then modify stat("speed") -1 }`;
    assert.deepEqual(loadErrors(declared + modifier('counter("hits") >= 2 or not status("Shaken")')), [null, null]);
    for (const [when, re] of [['counter("hist") >= 2', /"hist" is not a registered counter in rule "Probe"/], ['ship.house_rules and not status("Shakne")', /"Shakne" is not a registered status in rule "Probe"/]]) {
        for (const e of loadErrors(declared + modifier(when))) assert.match(e, re);
        for (const e of loadErrors(modifier(when))) assert.match(e, re);          // nothing declared at all
    }
    // checked by checkPlayNames itself too, on a program whose conditions are already lifted out of `when`
    const { programs: [program], registers } = compileRegisters([declared + modifier('aboard and (counter("hits") >= 2 or status("Shaken"))')]);
    compile(program, { registers });
    checkPlayNames(program, registers);
    refused(() => checkPlayNames(program, compileRegisters(['register counter { "heat" } register status { "Shaken" }']).registers), /"hits" is not a registered counter/);
    refused(() => checkPlayNames(program, compileRegisters(['register counter { "hits" } register status { "Crippled" }']).registers), /"Shaken" is not a registered status/);
});

test('meta { always } marks the compiled effect', () => {
    const [marked] = compile('ship "Probe" { meta { phase "PLAY" always } on ship_change.BEFORE then cancel change }');
    assert.equal(marked.always, true);
    assert.deepEqual(marked.phases, ['PLAY']);
    assert.equal(compile(rule('lose morale 1'))[0].always, false);
});

// --- event rules in a keyword block ------------------------------------------
const KEYWORD_CHECKPOINTS = ['ship_change.BEFORE', 'ship_change.AFTER', 'upkeep.TURN_START', 'upkeep.TURN_END', 'upkeep.ROUND_START', 'upkeep.ROUND_END'];

test('an event rule in a keyword block compiles beside its modifiers, bound to the same ref', () => {
    const effects = compile(`keyword "Baffled Hull" {
        modify loss("morale") -1
        on ship_change.BEFORE when change.is("component") and chance(50) then cancel change
    }`);
    assert.deepEqual(effects.map((e) => [e.name, e.checkpoint, e.ref, e.phases, e.keyword]), [
        ['Baffled Hull (keyword modifiers)', 'ship_build.MODIFIERS', 'kw:baffled-hull', ['PLAY'], 'Baffled Hull'],
        ['Baffled Hull (keyword event 1)', 'ship_change.BEFORE', 'kw:baffled-hull', ['PLAY'], 'Baffled Hull'],
    ]);
    const meets = (kind, roll) => effects[1].when(context({ change: { kind } }, [{ v: roll, sides: 100 }]));
    assert.deepEqual([meets('component', 50), meets('component', 51), meets('lose', 50)], [true, false, false]);
});

test('a keyword may hold several event rules, each with its own checkpoint and priority', () => {
    for (const on of KEYWORD_CHECKPOINTS) assert.equal(compile(`keyword "K" { on ${on} then lose morale 1 }`)[0].checkpoint, on);
    const effects = compile(`keyword "K" {
        on ship_change.BEFORE priority 5 when change.is("morale") then lose population 1; reduce change by 1;
        on upkeep.ROUND_END then require_test "Command" 0 "panic" on_pass lose morale 1; restore morale 1
        when aboard then modify loss("morale") -1
        on ship_change.AFTER then lose morale 2;
        example "plain" { expect modify loss("morale") -1 }
        on upkeep.TURN_START then lose morale 3;
        meta { ref "inv:last" } }`);
    assert.deepEqual(effects.map((e) => [e.id, e.checkpoint, e.priority, e.ref]), [
        ['k-keyword-modifiers', 'ship_build.MODIFIERS', 0, 'inv:last'],
        ['k-keyword-event-1', 'ship_change.BEFORE', 5, 'inv:last'],
        ['k-keyword-event-2', 'upkeep.ROUND_END', 0, 'inv:last'],
        ['k-keyword-event-3', 'ship_change.AFTER', 0, 'inv:last'],
        ['k-keyword-event-4', 'upkeep.TURN_START', 0, 'inv:last'],
    ]);
});

test('a keyword\'s event rule belongs at a ship_change or upkeep checkpoint', () => {
    for (const on of ['ship_build.DERIVED', 'MODIFIERS', 'ship_change.DURING']) {
        refused(() => parse(`keyword "K" { on ${on} then lose morale 1 }`), new RegExp(`'${on}'.*${KEYWORD_CHECKPOINTS.join(', ')}`));
    }
    refused(() => parse('keyword "K" { on ship_change.AFTER when change.is("lose") lose morale 1 }'), /^Expected 'then'/);
    refused(() => parse('keyword "K" { on ship_change.AFTER priority high then lose morale 1 }'), /^Expected an integer after priority$/);
    refused(() => parse('keyword "K" { lose morale 1 }'), /in keyword body \(expected .*\bon\b/);
});

test('always in a keyword\'s meta marks its event rules', () => {
    const always = (meta) => compile(`keyword "K" { ${meta} modify loss("morale") -1  on ship_change.AFTER then lose morale 1 }`).map((e) => e.always);
    assert.deepEqual(always('meta { phase "PLAY" always }'), [false, true]);
    assert.deepEqual(always(''), [false, false]);
});

test('an event rule in a keyword block passes the same load-time checks as any other', () => {
    const declared = 'register counter { "hits" } register status { "Shaken" }\n';
    const keyword = (body) => `${declared}keyword "K" (n) { on ship_change.AFTER ${body} }`;
    const where = 'rule "K \\(keyword event 1\\)"';
    assert.deepEqual(loadErrors(keyword('when counter("hits") >= n then apply_status "Shaken"; set counter "hits" += n')), [null, null]);
    for (const [body, message] of [
        ['then lose moral 1', "Unknown pool 'moral'"],
        ['when pool("moral") < 5 then lose morale 1', 'unknown name "moral" in ' + where],
        ['then require_test "Command" 0 "panic" on_pass lose morale pool("moral")', 'unknown name "moral" in ' + where],
        ['when nonsense then lose morale 1', "Unknown fact 'nonsense' in " + where],
        ['then set counter "hist" += 1', '"hist" is not a registered counter in ' + where],
        ['when counter("hist") >= 1 then lose morale 1', '"hist" is not a registered counter in ' + where],
        ['then apply_status "Shakne"', '"Shakne" is not a registered status in ' + where],
        ['then cancel change', "'cancel change' may be used only in a rule at ship_change.BEFORE, not in " + where],
        ['then modify stat("speed") +1', "'modify' belongs at ship_build.MODIFIERS"],
    ]) {
        for (const e of loadErrors(keyword(body))) assert.match(e ?? '', new RegExp(message), body);
    }
    for (const e of loadErrors('keyword "K" { on ship_change.BEFORE then require_test "Command" 0 "panic" on_pass cancel change }')) assert.match(e, /'cancel change' may be used only/);
});

// --- docs --------------------------------------------------------------------
test('every new verb, scoped fact and scoped function is in the reference', () => {
    const syntax = DSL_DOCS.actions.map((a) => a.syntax).join('\n');
    for (const verb of ['lose <pool>', 'restore <pool>', 'component <selector>', 'set counter', 'cancel change', 'reduce change by', 'set change =', 'replace change with', 'on <checkpoint> [priority n]']) {
        assert.ok(syntax.includes(verb), verb);
    }
    const scoped = DSL_DOCS.scopes.scopedOnly.map((f) => f.name);
    for (const def of FACT_DEFS.filter((d) => d.scopes.change)) assert.ok(scoped.includes(def.name), def.name);
    assert.ok(scoped.includes('is("Kind")'));
});

// --- verbs and names a ship's rules may use -----------------------------------------
test('a verb with no meaning for a ship is refused where only ships are met', () => {
    const bad = {
        'declare damage 3': /'declare damage' has no meaning for a ship in play, in rule "X" \(at .*\): write lose integrity 3$/,
        'declare damage 1d10, "fire"': /write lose integrity 1d10$/, 'declare damage change.amount': /write lose integrity n$/,
        'add modifier "x" = 1': /'add modifier' .*write modify <what> \+n .*reduce change by n/, 'cancel modifier "x"': /'cancel modifier'/,
        'set pen += 1': /'set pen' has no meaning[^:]*$/, 'set armour += 1': /'set armour' .*write modify stat\("armour"\) \+n/, 'corrode 1': /'corrode'/, 'floor_die 2': /'floor_die'/,
        'flag detonate': /'flag detonate'/, 'multiply_hits 2': /'multiply_hits'/, 'bump_quality "Q" by 1': /'bump_quality'/, 'add_quality "Q"': /'add_quality'/,
        'declare smoke 3': /'declare smoke'/, 'declare scatter_hit 3': /'declare scatter_hit'/, 'declare modifier "x" 1': /'declare modifier'/, 'declare builtin "x"': /'declare builtin'/,
        'require_test "Command" 0 "panic" on_pass declare damage 1': /write lose integrity 1$/,
    };
    for (const [then, message] of Object.entries(bad)) for (const on of ['ship_change.BEFORE', 'ship_change.AFTER', 'upkeep.ROUND_START']) {
        refused(() => compile(`ship "X" { on ${on} then ${then} }`), message);
    }
    for (const on of KEYWORD_CHECKPOINTS) refused(() => compile(`keyword "K" { on ${on} then declare damage 3 }`), /write lose integrity 3$/);
    for (const on of ['upkeep.TURN_START', 'upkeep.TURN_END', 'upkeep.ROUND_END']) compile(`condition "X" { on ${on} then declare damage 3 }`);     // a character's too
});

test('the effects, emit, declare finding, suppress and the intercepts are what a ship\'s rule may do', () => {
    const fine = ['lose morale 1', 'restore morale 1', 'component this gains on_fire', 'set counter "c" = 1', 'apply_status "S"', 'clear_status "S"', 'roll_on "T"',
        'require_test "Command" 0 "panic" on_pass emit "Calm"', 'emit "x"', 'declare finding "odd" "Look"', 'suppress "Y"'];
    for (const on of KEYWORD_CHECKPOINTS) for (const then of fine) compile(`keyword "K" { on ${on} then ${then} }`);
    for (const then of ['cancel change', 'reduce change by 1', 'set change = 1', 'replace change with lose morale 1']) compile(`keyword "K" { on ship_change.BEFORE then ${then} }`);
});

test('an effect that only a ship in play has is refused in a rule no ship in play meets', () => {
    for (const then of ['lose morale 1', 'restore morale 1', 'component this gains on_fire', 'set counter "c" = 1', 'require_test "T" 0 "x" on_pass lose morale 1']) {
        for (const on of ['MODIFIERS', 'ON_HIT', 'attack.ON_MISS', 'test.POST_ROLL', 'power.EFFECT', 'ship_build.DERIVED']) {
            refused(() => compile(`quality "X" { on ${on} then ${then} }`), /'(lose|restore|component|set counter)' changes a ship in play: .*ship_change\.\* or upkeep\.\*, not in rule "X" \(at /);
        }
    }
    compile('quality "X" { on ON_HIT then apply_status "S"; roll_on "T"; require_test "Toughness" 0 "x" }');
});

test('the names a rule uses are checked against its set, once the set declares any of the kind', () => {
    const NAMES = 'register loss_cause { "fire" }\nregister skill { "Command" }\nregister status { "Ablaze" }\nroll_table "Mishaps" { die 1d10 1-10: "Sparks" }\n';
    const load = (text) => { const res = dispatch('POST', '/api/ship', { dsl: [text] }); return res.status === 200 ? 'ok' : res.body.error; };
    const rule = (then, when = '') => `ship "X" { on ship_change.AFTER ${when} then ${then} }`;
    const cases = [
        [rule('lose morale 5 cause "fier"'), /"fier" is not a registered loss_cause in rule "X".*known: fire/],
        [rule('require_test "Comand" 0 "panic"'), /"Comand" is not a registered skill in rule "X".*known: Command/],
        [rule('lose morale 1', 'when has_condition("Abalze")'), /"Abalze" is not a registered status in rule "X"/],
        [rule('roll_on "Nope"'), /"Nope" is not a roll_table of this rule set in rule "X" \(known: Mishaps\)/],
        [rule('require_test "Command" 0 "panic" => roll_on "Nope"'), /"Nope" is not a roll_table/],
        [rule('require_test "Command" 0 "panic" on_pass lose morale 1 cause "fier"'), /"fier" is not a registered loss_cause/],
        ['roll_table "Other" { die 1d10 1-10: "Bang" then lose morale 1 cause "fier" }', /"fier" .* in table "Other"/],
        ['action "Rally" { type Extended test "Comand" 0 }', /"Comand" .* in action "Rally"/],
        ['keyword "K" { note "x" example "e" { given apply lose morale 1 cause "fier" expect event lose 1 } }', /"fier" .* in example "e" of keyword "K"/],
    ];
    for (const [text, message] of cases) {
        assert.match(load(NAMES + text), message);
        assert.equal(load(text), 'ok', text);                                    // a set that declares none is not held to any
    }
    const right = rule('lose morale 5 cause "fire"; roll_on "mishaps"; require_test "Command" 0 "panic"',
        'when has_condition("Ablaze") or has_condition("Crippled") or has_condition("Fire Aboard") or change.to == "damged"');
    assert.equal(load(NAMES + right), 'ok');
    const validate = (rules) => dispatch('POST', '/api/rules/validate', { rules }).status;
    assert.deepEqual([validate(NAMES + rule('roll_on "Nope"')), validate(NAMES + rule('roll_on "Scatter Diagram"'))], [400, 200]);     // a built-in table
});

test('status(), arc() and within() in an event rule are refused with what to ask instead', () => {
    const asked = (call) => () => compile(`keyword "K" { on ship_change.AFTER when ${call} then lose morale 1 }`);
    refused(asked('status("S")'), /Unknown function 'status\(\)'.*belongs to the condition of a `modify`; here, ask has_condition/);
    refused(asked('arc("prow")'), /Unknown function 'arc\(\)'.*ask relation\.arc/);
    refused(asked('within(5)'), /Unknown function 'within\(\)'.*ask relation\.range/);
    refused(() => compile('quality "X" { on ON_HIT when within(5) then emit "x" }'), /Unknown function 'within\(\)' in rule "X"$/);
});

test('a keyword has one meta block', () => {
    refused(() => parse('keyword "K" { meta { always } on ship_change.AFTER then lose morale 1; meta { ref "inv:k" } }'), /Keyword "K" has a second 'meta' block/);
});
