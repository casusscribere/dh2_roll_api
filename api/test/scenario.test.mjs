/**
 * Scenarios: a JSON script of encounter steps with forced dice and expectations, run by runScenario, by
 * POST /api/scenario/run and by tools/run-scenarios.mjs. Every ship and rule is invented.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatch } from '../lib/api-router.mjs';
import { MAX_PATH_VISITS, MAX_SCENARIO_EVENTS, MAX_SCENARIO_STEPS, runScenario, valueAt } from '../lib/scenario.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const FIXTURES = join(REPO, 'api/test/fixtures/scenarios');
const RULES = readFileSync(join(FIXTURES, 'invented.dsl'), 'utf8');
const FIXTURE = JSON.parse(readFileSync(join(FIXTURES, 'chain-and-threshold.json'), 'utf8'));

/** The fixture scenario, changed. */
const scenario = (change = () => {}) => { const s = structuredClone(FIXTURE); change(s); return s; };
const run = (change, more = {}) => runScenario(scenario(change), { rules: [RULES], ...more });
/** The fixture with these steps in place of its own. */
const steps = (...list) => run((s) => { s.steps = list; });
const lose = (expect, more = {}) => ({ apply: 'a', effects: ['lose integrity 4'], expect, ...more });
const refused = (change, match) => assert.throws(() => run(change), (err) => { assert.match(err.message, match); return true; });

// --- a run -------------------------------------------------------------------------
test('the fixture scenario passes, step by step', () => {
    const given = scenario();
    const out = runScenario(given, { rules: [RULES], detail: 'full' });
    assert.deepEqual([out.title, out.ok, out.failures, out.expectations], [FIXTURE.title, true, [], 19]);
    assert.deepEqual(out.steps.map((s) => [s.index, s.ok, s.failures]), [[0, true, []], [1, true, []], [2, true, []]]);
    assert.deepEqual(out.setup.map((s) => [s.index, s.ok, s.encounter.actors.a.pools.integrity.cur]), [[0, true, 30]]);
    assert.deepEqual(out.steps[0].events.map((e) => [e.kind, e.pool, e.amount]), [['lose', 'integrity', 4], ['lose', 'population', 4], ['lose', 'morale', 3]]);
    assert.equal(out.steps[1].encounter.actors.a.pools.morale.cur, 89);
    assert.deepEqual(given, FIXTURE);
});

test('the rules of the scenario come after those prepended', () => {
    const own = 'ship "Late" { on ship_change.AFTER when change.is("morale") then lose population 1 }';
    const out = run((s) => { s.rules = [own]; s.steps = [lose({ fired: ['Late', 'Breach'] })]; });
    assert.deepEqual([out.ok, out.failures], [true, []]);
    assert.equal(runScenario(scenario((s) => { s.rules = [RULES]; })).ok, true);
});

test('a wrong number fails, with the step, the path, the expected and the actual value', () => {
    const out = run((s) => { s.steps[0].expect['a.pools.morale.cur'] = 96; });
    assert.deepEqual([out.ok, out.steps.map((s) => s.ok)], [false, [false, true, true]]);
    assert.deepEqual(out.steps[0].failures, ['a.pools.morale.cur: expected 96, got 97']);
    assert.deepEqual(out.failures, ['steps[0]: a.pools.morale.cur: expected 96, got 97']);
});

test('a path that is not in the encounter fails, whatever value it expects', () => {
    const failures = (expect) => { const out = steps(lose(expect)); assert.equal(out.ok, false); return out.steps[0].failures; };
    assert.deepEqual(failures({ 'a.pools.moral.cur': 97 }), ['a.pools.moral.cur: no such path in the encounter']);
    assert.deepEqual(failures({ 'z.pools.morale.cur': null }), ['z.pools.morale.cur: no such path in the encounter']);
    assert.deepEqual(failures({ event: [] }), ['event: no such path in the encounter']);
    assert.deepEqual(failures({ 'a.constructor.name': 'Object' }), ['a.constructor.name: no such path in the encounter']);
    assert.deepEqual(failures({ 'a.name.length': 13 }), ['a.name.length: no such path in the encounter']);
});

test('a path starts at a ship or at the document, and may go through a key that holds a dot', () => {
    const out = run((s) => {
        s.rules = ['register counter { "hits.prow" }'];
        s.ships.b = { build: { hull: { stats: null }, parts: [] } };
        s.setup = [{ set: { relations: { 'a>b': { range: 4 } } } }];
        s.steps = [lose({ round: 1, 'relations.a>b.range': 4, 'actors.a.pools.morale.cur': 100, 'b.pools.integrity': { max: null, cur: null }, 'a.counters.hits.prow': 2 },
            { effects: ['set counter "hits.prow" = 2'] })];
    });
    assert.deepEqual([out.failures, out.expectations], [[], 5]);
    assert.deepEqual(steps(lose({ 'a.pools.morale': { cur: 97 } })).failures, ['steps[0]: a.pools.morale: expected {"cur":97}, got {"cur":97,"max":100}']);   // a value is compared whole
});

test('expected events must each match one, in order', () => {
    const failures = (...events) => steps(lose({ events })).steps[0].failures;
    assert.deepEqual(failures({ pool: 'integrity' }, { pool: 'morale' }), []);
    assert.deepEqual(failures({ pool: 'morale' }, { pool: 'integrity' }), ['events[1]: no event after e3 matches {"pool":"integrity"}']);
    assert.deepEqual(failures({ pool: 'morale' }, { pool: 'morale' }), ['events[1]: no event after e3 matches {"pool":"morale"}']);
    assert.deepEqual(failures({ pool: 'morale', amount: 4 }), ['events[0]: no event matches {"pool":"morale","amount":4}']);
    assert.deepEqual(failures({ pool: 'integrity', colour: null }), ['events[0]: no event matches {"pool":"integrity","colour":null}']);
    assert.deepEqual(failures({ rules: ['invented.scenario/breach'] }), []);
});

test('fired and not_fired know a rule by its name or its id, and fail on a name no rule in play has', () => {
    const failures = (expect) => steps(lose(expect)).steps[0].failures;
    assert.deepEqual(failures({ fired: ['Breach', 'breach', 'invented.scenario/breach'], not_fired: ['Nerves', 'nerves'] }), []);
    assert.deepEqual(failures({ not_fired: ['Breach'] }), ['not_fired: "Breach" fired']);
    assert.deepEqual(failures({ fired: ['Nerves'] }), ['fired: "Nerves" did not fire']);
    assert.match(failures({ not_fired: ['Breech'] })[0], /^not_fired: no rule in play is named "Breech" \(known: Breach, Nerves, Embers\)$/);
    assert.match(failures({ fired: ['Baseline'] })[0], /^fired: no rule in play is named "Baseline"/);      // a build rule never fires in a step
    // an upkeep rule is on no event
    const tick = steps(lose({ fired: ['Breach'] }, { effects: ['lose integrity 12'] }), { tick: true, expect: { not_fired: ['Embers'] } });
    assert.deepEqual(tick.failures, ['steps[1]: not_fired: "Embers" fired']);
});

test('rules of the same name in two packages are told apart by their id', () => {
    const other = 'package "invented.other" { system "rt2" }\nship "Embers" { on upkeep.ROUND_END then lose population 1 }';
    const out = run((s) => { s.rules = [other]; s.steps = [{ tick: true, expect: { fired: ['Embers', 'invented.other/embers'], not_fired: ['invented.scenario/embers'] } }]; });
    assert.deepEqual(out.failures, []);
});

test('findings are expected by kind', () => {
    const tested = (kinds) => steps({ apply: 'a', effects: ['require_test "Command" 0 "panic"'], expect: { findings: kinds } });
    assert.equal(tested(['no_test_target']).ok, true);
    assert.deepEqual(tested(['event_limit']).failures, ['steps[0]: findings: no "event_limit" (found: no_test_target)']);
});

test('a forced die that is never rolled fails its step, in the setup too', () => {
    const out = steps(lose({ 'a.pools.morale.cur': 97 }, { dice: { 'test:Command': 5 } }));
    assert.deepEqual([out.ok, out.steps[0].failures], [false, ['unused forced die: test:Command']]);
    assert.deepEqual(steps({ apply: 'a', effects: ['lose integrity 1d5'], dice: { apply: [2, 3] }, expect: { 'a.pools.integrity.cur': 28 } }).steps[0].failures, ['unused forced die: apply']);
    const early = run((s) => { s.setup = [{ tick: true, dice: { nope: 1 } }]; });
    assert.deepEqual([early.ok, early.failures[0]], [false, 'setup[0]: unused forced die: nope']);
});

test('dice that are not forced fall the same way every time', () => {
    const step = { apply: 'a', effects: ['lose integrity 3d10'], expect: { round: 1 } };
    const rolled = () => steps(step, step).steps.map((s) => s.rollTrace.map((t) => [t.label, t.value]));
    assert.deepEqual(rolled(), rolled());
    assert.notDeepEqual(rolled()[0], rolled()[1]);
});

test('a scenario that expects nothing has not passed', () => {
    for (const list of [[], [{ tick: true }], [{ tick: true, expect: {} }]]) {
        const out = steps(...list);
        assert.deepEqual([out.ok, out.expectations, out.failures], [false, 0, ['the scenario has no expectations: nothing was checked']]);
        assert.equal(out.noExpectations, true);
    }
    assert.equal(run().noExpectations, false);
    const refusedOnly = steps(lose({ round: 1 }, { effects: ['lose hull 1'] }));         // it had one, but did not come to it
    assert.deepEqual([refusedOnly.expectations, refusedOnly.noExpectations], [0, false]);
});

test('a step the engine refuses fails the scenario and ends it', () => {
    const out = steps(lose({ round: 1 }), lose({ round: 1 }, { effects: ['lose hull 3'] }), lose({ round: 1 }));
    assert.deepEqual([out.ok, out.steps.length, out.steps[1].events, out.failures.length], [false, 2, [], 2]);
    assert.match(out.steps[1].failures[0], /^refused: effects\[0\] \(lose hull 3\): Unknown pool 'hull'/);
    assert.equal(out.steps[1].encounter.actors.a.pools.integrity.cur, 26);       // as it was before the step
    assert.equal(out.failures[1], '1 later step was not run');
    const setup = run((s) => { s.setup = [{ set: { actor: 'nobody', pools: { morale: 1 } } }]; });
    assert.match(setup.failures[0], /^setup\[0\]: refused: Unknown actor "nobody"/);
    assert.deepEqual([setup.steps, setup.failures[1]], [[], '3 later steps were not run']);
});

test('a result carries the encounter of the first failed step and of the last; detail "full" that of every step', () => {
    const carries = (out) => [...out.setup, ...out.steps].map((s) => 'encounter' in s);
    const fields = ['index', 'ok', 'failures', 'events', 'findings', 'undecided', 'unused', 'rollTrace'];
    const brief = run();
    assert.deepEqual([carries(brief), carries(run(undefined, { detail: 'full' }))], [[false, false, false, true], [true, true, true, true]]);
    assert.deepEqual(brief.steps.map((s) => Object.keys(s)), [fields, fields, [...fields, 'encounter']]);
    assert.equal(brief.steps[2].encounter.round, 2);
    const failed = run((s) => { s.steps[1].expect['a.pools.morale.cur'] = 1; s.steps[1].dice.nope = 2; });
    assert.deepEqual([carries(failed), failed.steps[1].encounter.actors.a.pools.morale.cur, failed.steps[1].unused], [[false, false, true, true], 89, ['nope']]);
    const wrong = (s) => { for (const step of s.steps) step.expect = { round: 99 }; };
    assert.deepEqual([carries(run(wrong)), carries(run(wrong, { detail: 'full' }))], [[false, true, false, true], [true, true, true, true]]);
    const early = run((s) => { s.setup[0] = { tick: true, dice: { nope: 1 } }; wrong(s); });       // a failed setup step is the first
    assert.deepEqual(carries(early), [true, false, false, true]);
    const ended = run((s) => { wrong(s); s.steps[1].effects = ['lose hull 1']; });                    // the step that ends the run is its last
    assert.deepEqual(carries(ended), [false, true, true]);
    assert.deepEqual(carries(run((s) => { s.steps = []; })), [true]);             // the setup step is the last there is
    for (const detail of ['brief', '', null, true]) assert.throws(() => run(undefined, { detail }), /detail: unknown value .*"full"/);
});

test('a scenario stops at the step that takes it past its event total', () => {
    const wild = `roll_table "Swarm" { die 1d5 1-5: "More" then ${Array(9).fill('lose morale 0').join('; ')}; roll_on "Swarm"; roll_on "Swarm" }
ship "Wild" { on upkeep.ROUND_END then roll_on "Swarm" }`;
    const ticks = (n) => run((s) => {
        s.rules = [wild];
        s.ships = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`s${i}`, { build: { hull: { stats: null }, parts: [] } }]));
        s.setup = [];
        s.steps = Array(n).fill({ tick: true, expect: { round: 1 } });
    });
    const out = ticks(7);                                                         // 5000 events a tick
    assert.deepEqual([out.ok, out.steps.length, out.steps.map((s) => s.ok)], [false, 5, [true, true, true, true, false]]);
    assert.deepEqual(out.failures, [`steps[4]: the scenario has 25000 events, more than the ${MAX_SCENARIO_EVENTS} it may have`, '2 later steps were not run']);
    assert.ok('encounter' in out.steps[4]);
    assert.equal(ticks(4).ok, true);                                               // at the limit, not past it
});

test('a path takes the longest key that leads on, and works through lists', () => {
    const out = run((s) => {
        s.rules = ['register counter { "x", "x.y", "x.y.z" }'];
        s.steps = [{ apply: 'a', effects: ['set counter "x" = 1', 'set counter "x.y" = 2', 'set counter "x.y.z" = 3'], expect: {
            'a.counters.x': 1, 'a.counters.x.y': 2, 'a.counters.x.y.z': 3, 'a.build.parts.0.uid': 'p1', 'a.build.parts.length': 1 } }];
    });
    assert.deepEqual(out.failures, []);
    for (const path of ['a.', '.a', 'a..name', 'a.build.parts.1', 'a.build.parts.0.', '']) assert.deepEqual(steps(lose({ [path]: 1 })).steps[0].failures, [`${path}: no such path in the encounter`]);
});

test('a path is looked up by its own segments, however wide the object is', () => {
    const asked = [];
    const watched = (node) => new Proxy(node, {
        ownKeys() { throw new Error('the keys were listed'); },
        getOwnPropertyDescriptor(target, key) { asked.push(key); return Reflect.getOwnPropertyDescriptor(target, key); },
    });
    const visits = { n: 0 };
    assert.deepEqual(valueAt(watched({ a: 0, 'a.b': watched({ c: 7 }) }), 'a.b.c', visits), { value: 7 });
    assert.deepEqual([asked, visits.n], [['a.b.c', 'a.b', 'c'], 2]);

    const wide = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`k${i}`, i]));
    const visited = (x) => run((s) => { s.ships.a.build.x = x; s.steps = [lose({ 'a.build.x.k1': 1, 'a.build.x.none.of.it': 1 })]; });
    assert.deepEqual([visited(wide).steps[0].failures, visited(wide).pathVisits], [['a.build.x.none.of.it: no such path in the encounter'], 9]);
    assert.equal(visited({ k1: 1 }).pathVisits, 9);
});

test('path lookups that branch without end stop the scenario at their limit', () => {
    // every way of splitting a.a.a… leads on, and none to the end
    const tree = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [Array(i + 1).fill('a').join('.'), tree(n - i - 1)]));
    const branching = (paths) => run((s) => {
        s.ships.a.build.x = tree(13);
        const expect = Object.fromEntries(Array.from({ length: paths }, (_, i) => [`a.build.x.${Array(13).fill('a').join('.')}.q${i}`, 1]));
        s.steps = [lose({ round: 1 }), lose(expect), lose({ round: 1 })];
    });
    assert.equal(MAX_PATH_VISITS, 1000000);
    const few = branching(2);
    assert.ok(few.pathVisits > 2 * 2 ** 12 && few.pathVisits < MAX_PATH_VISITS, String(few.pathVisits));
    assert.equal(few.steps.length, 3);
    const out = branching(200);
    assert.deepEqual([out.ok, out.steps.length, out.pathVisits], [false, 2, MAX_PATH_VISITS]);
    assert.equal(out.failures[0], `steps[1]: the paths of the scenario led through more than the ${MAX_PATH_VISITS} nodes they may visit`);
    assert.equal(out.failures.at(-1), '1 later step was not run');
    assert.ok('encounter' in out.steps[1]);
});

test('the size of an expectation is limited', () => {
    const bad = (expect, match) => refused((s) => { s.steps = [lose(expect)]; }, match);
    const at = 'scenario\\.steps\\[0\\]\\.expect';
    bad({ ['a'.repeat(201)]: 1 }, new RegExp(`^${at}: the path "a{100}…" has 201 characters \\(at most 200\\)`));
    bad({ [Array(21).fill('a').join('.')]: 1 }, new RegExp(`^${at}: the path "a\\.a.*" has 21 segments \\(at most 20\\)`));
    bad(Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`p${i}`, 1])), new RegExp(`^${at} has 201 paths \\(at most 200\\)`));
    assert.equal(steps(lose({ [Array(20).fill('a').join('.')]: 1, ['a'.repeat(200)]: 1 })).steps[0].failures.length, 2);
    for (const [field, x] of [['events', { kind: 'lose' }], ['fired', 'Breach'], ['not_fired', 'Nerves'], ['findings', 'x']]) {
        bad({ [field]: Array(201).fill(x) }, new RegExp(`^${at}\\.${field} has 201 entries \\(at most 200\\)`));
    }
});

test('the failures of a step are limited in number and in length', () => {
    const wrong = (n) => steps(lose(Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, 1]))));
    assert.equal(wrong(50).steps[0].failures.length, 50);
    const out = wrong(53);
    assert.deepEqual([out.steps[0].failures.length, out.steps[0].failures.at(-1), out.failures.length], [51, '… and 3 more failures', 51]);
    assert.equal(wrong(51).steps[0].failures.at(-1), '… and 1 more failure');

    const long = 'N'.repeat(5000);
    const many = run((s) => {
        s.rules = [Array.from({ length: 30 }, (_, i) => `ship "Extra ${i}" { on ship_change.AFTER when change.is("status") then lose morale 1 }`).join('\n')];
        s.steps = [lose({ fired: [long], findings: [long], events: [{ kind: long }], 'a.name': long, 'a.build': 1 }, { dice: { [long]: 1 } })];
    });
    const [event, fired, finding, name, build, die] = many.steps[0].failures;
    const cut = `${'N'.repeat(100)}…`;
    assert.match(fired, new RegExp(`^fired: no rule in play is named "${cut}" \\(known: Breach, Nerves, Extra 0, .*, Extra 17 … and 13 more\\)$`));
    assert.equal(finding, `findings: no "${cut}" (found: none)`);
    assert.equal(die, `unused forced die: ${cut}`);
    for (const f of [event, name, build]) assert.ok(f.length < 300 && f.includes('…'), f);
});

test('a source, a relation and inputs go to the engine', () => {
    const near = 'ship "Near" { on ship_change.BEFORE when change.is("integrity") and relation.range == 4 then set change = 1 }\nship "Glare" { on upkeep.ROUND_END when source.faction == "Ork" then lose population 5 }';
    const out = run((s) => {
        s.rules = [near];
        s.ships.b = { build: { hull: { stats: null }, parts: [], faction: 'Ork' } };
        s.steps = [
            lose({ fired: ['Near'], 'a.pools.integrity.cur': 29 }, { source: 'b', relation: { distance: 4 } }),
            { apply: 'a', effects: ['component chosen becomes damaged'], inputs: { component: 'p1' }, expect: { 'a.components.p1.state': 'damaged' } },
            { tick: true, source: 'b', expect: { fired: ['Glare'] } },
        ];
    });
    assert.deepEqual(out.failures, []);
});

// --- the file ----------------------------------------------------------------------
test('a scenario of another shape is refused, with the path of what is wrong', () => {
    assert.throws(() => runScenario(null), /scenario must be an object/);
    refused((s) => { s.schema = 'ship-scenario/2'; }, /scenario\.schema: .*"ship-scenario\/2".*ship-scenario\/1/);
    refused((s) => { s.rulesFile = 'x.dsl'; }, /scenario has an unknown field 'rulesFile'/);
    refused((s) => { s.title = ''; }, /scenario\.title must be a name/);
    refused((s) => { s.cites = 'p.1'; }, /scenario\.cites must be an array/);
    refused((s) => { s.cites = [1]; }, /scenario\.cites\[0\] must be a name/);
    refused((s) => { s.rules = [1]; }, /scenario\.rules\[0\] must be text/);
    refused((s) => { delete s.steps; }, /scenario\.steps must be an array/);
    refused((s) => { s.steps = Array(MAX_SCENARIO_STEPS).fill({ tick: true }); }, /has 201 steps, the setup included \(at most 200\)/);
    refused((s) => { s.ships = []; }, /scenario\.ships must be an object/);
    refused((s) => { s.ships.a.build.parts = 'x'; }, /ships\.a\.build\.parts must be an array/);
    refused((s) => { s.rules = ['ship "Broken" {']; }, /./);
    const step = (given, match) => refused((s) => { s.steps[1] = given; }, match);
    step('tick', /scenario\.steps\[1\] must be an object/);
    step({ act: 'a' }, /scenario\.steps\[1\] must be one of set, apply, tick/);
    step({ tick: true, apply: 'a', effects: [] }, /scenario\.steps\[1\] must be one of set, apply, tick/);
    step({ tick: false }, /scenario\.steps\[1\]\.tick must be true/);
    step({ tick: true, effects: [] }, /scenario\.steps\[1\] has an unknown field 'effects'/);
    step({ apply: 3, effects: [] }, /scenario\.steps\[1\]\.apply must be a name/);
    step({ apply: 'a' }, /scenario\.steps\[1\]\.effects must be an array/);
    step({ set: 'a' }, /scenario\.steps\[1\]\.set must be an object/);
    for (const field of ['encounter', 'dsl']) step({ set: { [field]: {} } }, new RegExp(`scenario\\.steps\\[1\\]\\.set cannot hold '${field}'`));
    step({ tick: true, dice: [5] }, /scenario\.steps\[1\]\.dice must be an object/);
    for (const face of ['x', 0, 1.5, null]) step({ tick: true, dice: { d: [3, face] } }, /scenario\.steps\[1\]\.dice\.d\[1\] must be a whole number, 1 or more/);
    step({ tick: true, dice: { d: [] } }, /scenario\.steps\[1\]\.dice\.d is empty/);
    step({ tick: true, expect: [] }, /scenario\.steps\[1\]\.expect must be an object/);
    for (const field of ['events', 'fired', 'not_fired', 'findings']) {
        step({ tick: true, expect: { [field]: [] } }, new RegExp(`scenario\\.steps\\[1\\]\\.expect\\.${field} is empty and checks nothing`));
        step({ tick: true, expect: { [field]: 'x' } }, new RegExp(`scenario\\.steps\\[1\\]\\.expect\\.${field} must be an array`));
    }
    step({ tick: true, expect: { events: [{}] } }, /scenario\.steps\[1\]\.expect\.events\[0\] is empty and checks nothing/);
    step({ tick: true, expect: { fired: [''] } }, /scenario\.steps\[1\]\.expect\.fired\[0\] must be a name/);
});

// --- the route ---------------------------------------------------------------------
test('POST /api/scenario/run gives what runScenario gives; it reads no file', () => {
    const post = (body) => dispatch('POST', '/api/scenario/run', body);
    const { status, body } = post({ scenario: scenario((s) => { s.rules = [RULES]; }) });
    assert.deepEqual([status, body.ok, body.title, body.steps.length], [200, true, FIXTURE.title, 3]);
    assert.equal(post({ scenario: FIXTURE, rules: [RULES] }).body.ok, true);
    assert.ok(!('encounter' in body.steps[0]) && 'encounter' in post({ scenario: FIXTURE, rules: [RULES], detail: 'full' }).body.steps[0]);
    const failed = post({ scenario: FIXTURE });                                    // no rules: a failed scenario, not a failed request
    assert.deepEqual([failed.status, failed.body.ok], [200, false]);
    assert.equal(post({ scenario: FIXTURE, rules: [join(FIXTURES, 'invented.dsl')] }).status, 400);      // a path is no rule text
    for (const [bad, match] of [[{}, /scenario must be an object/], [{ scenario: FIXTURE, rulesFile: 'x' }, /unknown field 'rulesFile'/], [{ scenario: FIXTURE, rules: 'x' }, /rules must be an array/], [{ scenario: FIXTURE, detail: 'all' }, /detail: unknown value "all"/],
        [{ scenario: { ...FIXTURE, steps: 3 } }, /scenario\.steps must be an array/]]) {
        const res = post(bad);
        assert.equal(res.status, 400);
        assert.match(res.body.error, match);
    }
});

test('the answer of the route stays small however many rules run: it does not list them', () => {
    const upkeep = Array.from({ length: 1000 }, (_, i) => `ship "Watch ${i}" { on upkeep.ROUND_END then emit "x" }`).join('\n');
    const long = `ship "${'L'.repeat(20000)}" { on upkeep.ROUND_END then emit "x" }`;
    for (const [rules, name] of [[upkeep, 'Watch 999'], [long, 'L'.repeat(20000)]]) {
        const ticks = scenario((s) => { s.rules = [rules]; s.setup = []; s.steps = Array(200).fill({ tick: true }); s.steps[199] = { tick: true, expect: { fired: [name] } }; });
        const { status, body } = dispatch('POST', '/api/scenario/run', { scenario: ticks });
        assert.deepEqual([status, body.ok, body.failures, body.steps.length], [200, true, [], 200]);
        assert.ok(body.steps.every((step) => !('fired' in step)));
        assert.ok(JSON.stringify(body).length < 100000, `${JSON.stringify(body).length} characters`);
    }
    const asked = dispatch('POST', '/api/scenario/run', { scenario: FIXTURE, rules: [RULES], rulesRan: true });
    assert.deepEqual([asked.status, /unknown field 'rulesRan'/.test(asked.body.error)], [400, true]);
});

// --- the command -------------------------------------------------------------------
const cli = (...args) => {
    const r = spawnSync(process.execPath, [join(REPO, 'tools/run-scenarios.mjs'), ...args], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout, err: r.stderr };
};
const DSL = join(FIXTURES, 'invented.dsl');

test('the command exits 0 on the fixtures', () => {
    const r = cli(FIXTURES, '--rules', DSL);
    assert.deepEqual([r.code, r.err], [0, '']);
    assert.match(r.out, /^PASS {2}chain-and-threshold\.json: Lost integrity .* \(19 expectations\)\n1 scenario, 1 passed\n$/);
});

test('the command prints the encounter after every step with --full', () => {
    const r = cli(FIXTURES, '--full', '--rules', DSL);
    const lines = r.out.split('\n');
    assert.deepEqual([r.code, lines.length], [0, 7]);
    assert.deepEqual(lines.slice(1, 5).map((l) => l.trim().split(' ')[0]), ['setup[0]', 'steps[0]', 'steps[1]', 'steps[2]']);
    assert.equal(JSON.parse(lines[3].slice(lines[3].indexOf('{'))).actors.a.pools.morale.cur, 89);
    assert.equal(cli(FIXTURES, '--rules', DSL, '--full').out, r.out);
});

test('the command exits 1 on any failure and names it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scenarios-'));
    const write = (name, s) => writeFileSync(join(dir, name), typeof s === 'string' ? s : JSON.stringify(s));
    try {
        cpSync(FIXTURES, dir, { recursive: true });
        write('broken.json', scenario((s) => { s.steps[0].expect['a.pools.morale.cur'] = 96; }));
        write('garbage.json', '{');
        write('refused.json', scenario((s) => { s.title = 'Refused'; s.steps = [lose({ round: 1 }, { effects: ['lose hull 1'] })]; }));
        write('nothing.json', scenario((s) => { s.title = 'Checks nothing'; s.steps = [{ tick: true }]; }));
        const r = cli(dir, '--rules', DSL);
        assert.equal(r.code, 1);
        const lines = r.out.split('\n');
        assert.match(lines[0], /^FAIL {2}broken\.json: Lost integrity/);
        assert.equal(lines[1], '      steps[0]: a.pools.morale.cur: expected 96, got 97');
        assert.match(lines[2], /^PASS {2}chain-and-threshold\.json/);
        assert.match(lines[3], /^FAIL {2}garbage\.json$/);
        assert.deepEqual(lines.slice(5, 8), ['NONE  nothing.json: Checks nothing', '      the scenario has no expectations: nothing was checked', 'FAIL  refused.json: Refused']);
        assert.deepEqual(lines.slice(9), ['5 scenarios, 1 passed', '']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the command says NONE only when having no expectations is all that is wrong', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scenarios-'));
    try {
        const nothing = (more) => JSON.stringify(scenario((s) => { s.title = 'T'; s.steps = [{ tick: true, ...more }]; }));
        writeFileSync(join(dir, 'a.json'), nothing({}));
        writeFileSync(join(dir, 'b.json'), nothing({ dice: { 'never rolled': 1 } }));
        const r = cli(dir, '--rules', DSL);
        assert.equal(r.code, 1);
        assert.deepEqual(r.out.split('\n').slice(0, 5), ['NONE  a.json: T', '      the scenario has no expectations: nothing was checked',
            'FAIL  b.json: T', '      steps[0]: unused forced die: never rolled', '      the scenario has no expectations: nothing was checked']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the command takes several rule files, and refuses a call that would run nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scenarios-'));
    try {
        assert.deepEqual([cli(dir).code, cli(dir).err], [1, `no scenario (*.json) in ${dir}\n`]);
        const extra = join(dir, 'extra.dsl');
        writeFileSync(extra, 'ship "Late" { on ship_change.AFTER when change.is("morale") then lose population 1 }');
        writeFileSync(join(dir, 's.json'), JSON.stringify(scenario((s) => { s.steps = [lose({ fired: ['Late', 'Breach'] })]; })));
        assert.equal(cli(dir, '--rules', DSL, '--rules', extra).code, 0);
        assert.equal(cli(dir, '--rules', DSL, extra).code, 0);
        assert.equal(cli(dir, '--rules', DSL).code, 1);
        for (const args of [[], [dir, dir], [dir, '--rules'], [dir, '--rulez', DSL], [join(dir, 'gone')], [dir, '--rules', join(dir, 'gone.dsl')]]) {
            const r = cli(...args);
            assert.deepEqual([r.code, r.out], [2, ''], args.join(' '));
            assert.ok(r.err.length > 0 && !/^\s+at /m.test(r.err), r.err);
        }
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('dice given for the whole run go from step to step, and a result names the rules that ran only when asked to', () => {
    const s = (dice, ...effects) => runScenario(scenario((x) => { x.steps = effects.map((e) => ({ apply: 'a', effects: [e], expect: { round: 1 } })); }), { rules: [RULES], dice, rulesRan: true });
    const out = s({ apply: [2, 3] }, 'lose integrity 1d5', 'lose integrity 1d5');
    assert.deepEqual([out.ok, out.steps.map((r) => r.events[0].amount)], [true, [2, 3]]);
    assert.ok(out.steps[0].fired.some((id) => /breach/.test(id)));
    assert.ok([...run().setup, ...run().steps].every((r) => !('fired' in r)));
    assert.deepEqual(s({ apply: [2, 3, 4] }, 'lose integrity 1d5', 'lose integrity 1d5').failures, ['unused forced die: apply']);
    assert.throws(() => s({ apply: 0 }, 'lose integrity 1d5'), /^Error: dice\.apply must be a whole number/);
});

test('the steps of a scenario share one budget of work; the run ends at the step that uses it up', () => {
    const list = Array(30).fill(lose({ round: 1 }, { effects: ['lose integrity 1'] }));
    const out = run((s) => { s.steps = list; }, { maxWork: 200 });
    assert.equal(out.ok, false);
    assert.ok(out.steps.length > 1 && out.steps.length < 30, `${out.steps.length} steps`);
    assert.deepEqual(out.steps.map((s) => s.findings.map((f) => f.kind)).filter((kinds) => kinds.length), [['work_limit']]);
    assert.match(out.failures[0], /the scenario has used up the 200 rules, log entries and findings/);
    assert.match(out.failures.at(-1), /later steps? (was|were) not run/);
    assert.equal(run((s) => { s.steps = list; }).ok, true);
    assert.equal(dispatch('POST', '/api/scenario/run', { scenario: scenario(), rules: [RULES], maxWork: 5 }).status, 400);
});
