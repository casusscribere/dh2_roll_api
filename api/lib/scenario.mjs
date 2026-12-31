/**
 * Scenarios: a script of encounter steps, with dice forced by label and what must come of them, so that the behaviour of
 * rules is tested the same way every time. A scenario is JSON:
 *
 *   { schema: 'ship-scenario/1', title, cites: ["…"], system?, basis?, rules: ["<dsl>", …], ships: { [key]: { name, build } },
 *     setup: [step, …], steps: [step, …] }
 *
 *   { set: { actor?, pools?, … } }                                              an edit, as /api/encounter/set takes it
 *   { apply: "<ship>", effects: […], source?, relation?, inputs?, dice?, expect? }
 *   { tick: true, source?, dice?, expect? }
 *
 *   dice: { "<label>": face | [face, …] }. One that is never rolled fails the step. The other dice fall the same way in every run.
 *   expect: { events: [{…}], fired: ["<rule>"], not_fired: ["<rule>"], findings: ["<kind>"], "<path into the encounter>": value }
 *
 * The steps go through dispatch(), as any client's would. Nothing here reads a file or knows a rule.
 */
import { dispatch, shipRuleSet } from './api-router.mjs';       // the router imports this file too: neither calls the other while loading
import { atMost, fail, listAt, nameAt, objectAt, only } from './ship-encounter.mjs';
import { effectsForPhase } from './dsl/compiler.mjs';
import { MAX_RUN_WORK, newWork, own } from './kernel.mjs';

export const SCENARIO_SCHEMA = 'ship-scenario/1';
/** The most steps of one scenario, its setup included. */
export const MAX_SCENARIO_STEPS = 200;
/** A run ends at the step that takes it past this many events in all. */
export const MAX_SCENARIO_EVENTS = 20000;
/** A run ends at the step whose paths have led through this many objects of the encounter, all steps counted. */
export const MAX_PATH_VISITS = 1000000;
/** The most entries of one list of an `expect`, and the most paths; the longest path; the most failures reported for a step. */
const MAX_EXPECTED = 200;
const MAX_PATH = 200;
const MAX_SEGMENTS = 20;
const MAX_FAILURES = 50;

const FIELDS = ['schema', 'title', 'cites', 'system', 'basis', 'rules', 'ships', 'setup', 'steps'];
/** kind of step -> the fields it may have */
const STEPS = { set: ['set'], apply: ['apply', 'effects', 'source', 'relation', 'inputs', 'dice', 'expect'], tick: ['tick', 'source', 'dice', 'expect'] };
const LISTS = ['events', 'fired', 'not_fired', 'findings'];

const isObject = (x) => x !== null && typeof x === 'object';
const cut = (text, most = 100) => (text.length > most ? `${text.slice(0, most)}…` : text);
/** Object.keys, listed once for each object: `lists` is the WeakMap of a run. One wide object may be compared, or shown, many times. */
function keysOf(x, lists) {
    if (!lists.has(x)) lists.set(x, Object.keys(x));
    return lists.get(x);
}
/** The start of a value as JSON: little more than `room` characters of it are ever written. */
function jsonStart(x, room, lists) {
    if (typeof x === 'string') return JSON.stringify(x.slice(0, room + 1));
    if (!isObject(x)) return JSON.stringify(x) ?? String(x);
    const [open, close] = Array.isArray(x) ? '[]' : '{}';
    let out = open;
    for (const key of keysOf(x, lists)) {
        if (out.length > room) break;
        out += `${out === open ? '' : ','}${Array.isArray(x) ? '' : `${jsonStart(key, room, lists)}:`}`;
        out += jsonStart(x[key], Math.max(0, room - out.length), lists);
    }
    return out + close;
}
const show = (x, lists = new WeakMap()) => cut(jsonStart(x, 200, lists), 200);

// ---- the shape ------------------------------------------------------------------------------------------------------
/** A list or an object that must hold something: an empty one would check nothing and look as if it did. */
const notEmpty = (x, what) => { if (!Object.keys(x).length) fail(`${what} is empty and checks nothing`); };
function textsAt(given, what) {
    listAt(given, what).forEach((x, i) => { if (typeof x !== 'string') fail(`${what}[${i}] must be text (received ${show(x)})`); });
    return given;
}

function checkDice(dice, what) {
    for (const [label, faces] of Object.entries(objectAt(dice, what))) {
        const at = `${what}.${label}`;
        if (Array.isArray(faces) && !faces.length) fail(`${at} is empty`);
        for (const [i, face] of [faces].flat().entries()) {
            if (!Number.isInteger(face) || face < 1) fail(`${at}${Array.isArray(faces) ? `[${i}]` : ''} must be a whole number, 1 or more (received ${show(face)})`);
        }
    }
}

function checkExpect(expect, what) {
    objectAt(expect, what);
    for (const field of LISTS) {
        if (expect[field] === undefined) continue;
        const at = `${what}.${field}`;
        notEmpty(listAt(expect[field], at), at);
        atMost(expect[field].length, MAX_EXPECTED, at);
        expect[field].forEach((x, i) => {
            if (field === 'events') notEmpty(objectAt(x, `${at}[${i}]`), `${at}[${i}]`);
            else nameAt(x, `${at}[${i}]`);
        });
    }
    const paths = Object.keys(expect).filter((key) => !LISTS.includes(key));
    if (paths.length > MAX_EXPECTED) fail(`${what} has ${paths.length} paths (at most ${MAX_EXPECTED})`);
    for (const path of paths) {
        if (path.length > MAX_PATH) fail(`${what}: the path "${cut(path)}" has ${path.length} characters (at most ${MAX_PATH})`);
        const n = path.split('.').length;
        if (n > MAX_SEGMENTS) fail(`${what}: the path "${cut(path)}" has ${n} segments (at most ${MAX_SEGMENTS})`);
    }
}

function checkStep(step, what) {
    const kinds = Object.keys(STEPS).filter((kind) => kind in objectAt(step, what));
    if (kinds.length !== 1) fail(`${what} must be one of ${Object.keys(STEPS).join(', ')} (received the fields: ${Object.keys(step).join(', ')})`);
    const [kind] = kinds;
    only(step, STEPS[kind], what);
    if (kind === 'set') for (const field of ['encounter', 'dsl']) if (field in objectAt(step.set, `${what}.set`)) fail(`${what}.set cannot hold '${field}'`);
    if (kind === 'apply') { nameAt(step.apply, `${what}.apply`); listAt(step.effects, `${what}.effects`); }
    if (kind === 'tick' && step.tick !== true) fail(`${what}.tick must be true (received ${show(step.tick)})`);
    if (step.dice !== undefined) checkDice(step.dice, `${what}.dice`);
    if (step.expect !== undefined) checkExpect(step.expect, `${what}.expect`);
}

/** Refuse what is no scenario. The ships, the effects and the edits are checked by the routes they go to. */
function checkScenario(scenario) {
    objectAt(scenario, 'scenario');
    if (scenario.schema !== SCENARIO_SCHEMA) fail(`scenario.schema: unknown schema ${show(scenario.schema)} (this engine runs ${SCENARIO_SCHEMA})`);
    only(scenario, FIELDS, 'scenario');
    nameAt(scenario.title, 'scenario.title');
    listAt(scenario.cites, 'scenario.cites').forEach((x, i) => nameAt(x, `scenario.cites[${i}]`));
    textsAt(scenario.rules, 'scenario.rules');
    objectAt(scenario.ships, 'scenario.ships');
    const n = ['setup', 'steps'].reduce((sum, list) => sum + listAt(scenario[list], `scenario.${list}`).length, 0);
    if (n > MAX_SCENARIO_STEPS) fail(`scenario has ${n} steps, the setup included (at most ${MAX_SCENARIO_STEPS})`);
    for (const list of ['setup', 'steps']) scenario[list].forEach((step, i) => checkStep(step, `scenario.${list}[${i}]`));
}

// ---- the expectations -----------------------------------------------------------------------------------------------
/** Is `actual` what is expected? `partly`: an object may have more fields than the expected one. */
function matches(expected, actual, partly, lists) {
    if (!isObject(expected) || !isObject(actual)) return expected === actual;
    if (Array.isArray(expected) !== Array.isArray(actual)) return false;
    const keys = keysOf(expected, lists);
    if ((!partly || Array.isArray(expected)) && keys.length !== keysOf(actual, lists).length) return false;
    return keys.every((key) => Object.hasOwn(actual, key) && matches(expected[key], actual[key], partly, lists));
}

/**
 * What a dotted path leads to -> { value }, or null. A key may itself hold dots (a counter "hits.prow"): the longest key that
 * leads on is taken. The node is asked for each start of the path that ends at a dot, never for the list of its keys, which
 * may be long. `visits.n` counts the objects gone through; at MAX_PATH_VISITS the search is given up (`visits.spent`).
 */
export function valueAt(node, path, visits) {
    if (!isObject(node) || visits.spent) return null;
    if (visits.n >= MAX_PATH_VISITS) { visits.spent = true; return null; }
    visits.n += 1;
    for (let end = path.length; end >= 0; end = end > 0 ? path.lastIndexOf('.', end - 1) : -1) {
        const key = path.slice(0, end);
        if (!Object.hasOwn(node, key)) continue;
        const found = end < path.length ? valueAt(node[key], path.slice(end + 1), visits) : node[key] === undefined ? null : { value: node[key] };
        if (found) return found;
    }
    return null;
}
/** A path starts at a ship, by its key, or else at a field of the document. */
const inEncounter = (encounter, path, visits) => valueAt(encounter.actors, path, visits) ?? valueAt(encounter, path, visits);

/** The paths of an `expect`. Once the visits are spent the rest are not looked up. */
function pathFailures(paths, encounter, { visits, lists }) {
    const out = [];
    for (const [path, want] of Object.entries(paths)) {
        const at = inEncounter(encounter, path, visits);
        if (visits.spent) break;
        if (!at) out.push(`${path}: no such path in the encounter`);
        else if (!matches(want, at.value, false, lists)) out.push(`${path}: expected ${show(want, lists)}, got ${show(at.value, lists)}`);
    }
    return out;
}

function eventFailures(expected, events, lists) {
    const out = [];
    let from = 0;
    for (const [i, want] of expected.entries()) {
        const at = events.findIndex((e, k) => k >= from && matches(want, e, true, lists));
        if (at < 0) out.push(`events[${i}]: no event ${from ? `after ${events[from - 1].id} ` : ''}matches ${show(want, lists)}`);
        else from = at + 1;
    }
    return out;
}

/** The rules that can run in a step: those of the rule set at ship_change.* and upkeep.*. A rule goes by its name, its id or its
 *  qualified id ("package/rule-id"). -> { ids: Map of each of these -> Set of qualified ids, known: their names, for a message } */
function rulesInPlay(dslKey) {
    const ids = new Map(), names = new Set();
    for (const e of effectsForPhase(shipRuleSet(dslKey).registry.all(), 'PLAY', { untagged: true })) {
        if (!/^(ship_change|upkeep)\./.test(e.checkpoint)) continue;
        names.add(e.name);
        for (const name of [e.name, e.ruleId, e.qualifiedId]) ids.set(name, (ids.get(name) ?? new Set()).add(e.qualifiedId));
    }
    const known = [...names].slice(0, 20).map((name) => cut(name)).join(', ') || 'none';
    return { ids, known: names.size > 20 ? `${known} … and ${names.size - 20} more` : known };
}

/** `fired` and `not_fired`. A name no rule has is a failure in both. `ran`: the qualified ids of the rules that ran. */
function firedFailures(field, names, inPlay, ran) {
    return names.flatMap((name) => {
        const ids = inPlay.ids.get(name);
        if (!ids) return [`${field}: no rule in play is named "${cut(name)}" (known: ${inPlay.known})`];
        const fired = [...ids].some((id) => ran.has(id));
        if (fired === (field === 'fired')) return [];
        return [`${field}: "${cut(name)}" ${fired ? 'fired' : 'did not fire'}`];
    });
}

/** Hold the answer of a step against what it expects. `run`: { visits, lists }, kept from step to step.
 *  -> { failures, checked: how many expectations there were } */
function check({ events: wanted = [], fired = [], not_fired = [], findings = [], ...paths }, { encounter, events, log, findings: found }, inPlay, run) {
    const kinds = new Set(found.map((f) => f.kind)), ran = new Set(log.map((entry) => entry.rule));
    return {
        checked: wanted.length + fired.length + not_fired.length + findings.length + Object.keys(paths).length,
        failures: [
            ...eventFailures(wanted, events, run.lists),
            ...firedFailures('fired', fired, inPlay, ran),
            ...firedFailures('not_fired', not_fired, inPlay, ran),
            ...findings.filter((kind) => !kinds.has(kind)).map((kind) => `findings: no "${cut(kind)}" (found: ${[...kinds].join(', ') || 'none'})`),
            ...pathFailures(paths, encounter, run),
        ],
    };
}

/** The first failures of a step, and how many more there were. */
function firstOf(failures) {
    const more = failures.length - MAX_FAILURES;
    return more > 0 ? [...failures.slice(0, MAX_FAILURES), `… and ${more} more failure${more === 1 ? '' : 's'}`] : failures;
}

// ---- the run --------------------------------------------------------------------------------------------------------
/** The route of a step and its request. `seed`: for the dice that are not forced. */
function requestOf(step, encounter, seed) {
    if ('set' in step) return ['/api/encounter/set', { ...step.set, encounter }];
    const { source, relation, inputs, effects, dice } = step;
    const common = { encounter, source, forcedRolls: dice ?? {}, seed };
    return 'tick' in step ? ['/api/encounter/tick', common] : ['/api/encounter/apply', { ...common, actor: step.apply, effects, relation, inputs }];
}

/** Take the faces a step used off `left` (label -> faces): the nth die rolled with a label took the nth. */
function takeFaces(left, rollTrace) {
    for (const { label } of rollTrace) if (own(left, label)) left[label].shift();
    for (const label of Object.keys(left)) if (!left[label].length) delete left[label];
}

/**
 * Run a scenario. `rules`: DSL texts that go before the scenario's own. `detail: 'full'`: every result has its encounter.
 * `dice`: forced dice, as a step's, for the steps that give none of their own: what one leaves goes on to the next.
 * -> { title, ok, expectations: how many were checked, noExpectations: true when there were none in the whole scenario,
 *      pathVisits: how many objects the paths led through, failures: ["steps[0]: …"], setup: [result], steps: [result] }
 *    a result = { index, ok, failures, events, findings, undecided, unused, rollTrace, encounter?, fired? }: `encounter` on the
 *    first step that failed and on the last one run.
 * `rulesRan: true` (keyword examples; the route and the command do not take it, for its size has no limit): every result also
 * has `fired`, the qualified ids of the rules that ran.
 * `maxWork`: the most work of all the steps together (kernel.mjs), lowered by tests only.
 * A step the engine refuses, or that takes the run past MAX_SCENARIO_EVENTS, MAX_PATH_VISITS or its work, ends the run. A scenario that
 * checks nothing is not `ok`. What is no scenario, and ships or rules the engine refuses, throw.
 */
export function runScenario(scenario, { rules = [], detail, dice = {}, rulesRan = false, maxWork = MAX_RUN_WORK } = {}) {
    if (detail !== undefined && detail !== 'full') fail(`detail: unknown value ${show(detail)} ("full", or left out)`);
    checkScenario(scenario);
    checkDice(dice, 'dice');
    const forced = Object.fromEntries(Object.entries(dice).map(([label, faces]) => [label, [faces].flat()]));
    const { title, system, basis, ships } = scenario;
    const begun = dispatch('POST', '/api/encounter/new', { dsl: [...textsAt(rules, 'rules'), ...scenario.rules], ships, system, basis });
    if (begun.status !== 200) fail(begun.body.error);
    let { encounter } = begun.body;
    const inPlay = rulesInPlay(begun.body.dslKey);
    const out = { title, ok: false, expectations: 0, noExpectations: false, pathVisits: 0, failures: [], setup: [], steps: [] };
    const run = { visits: { n: 0, spent: false }, lists: new WeakMap() }, work = newWork(maxWork);
    let total = 0, failed = false;
    const todo = ['setup', 'steps'].flatMap((list) => scenario[list].map((step, index) => ({ list, step, index })));

    for (const [n, { list, step, index }] of todo.entries()) {
        const { status, body } = dispatch('POST', ...requestOf('set' in step ? step : { dice: forced, ...step }, encounter, n + 1), { work });
        const refused = status !== 200;
        const answer = { encounter, events: [], findings: [], undecided: [], log: [], rollTrace: [], unused: [], ...(refused ? {} : body) };
        ({ encounter } = answer);
        const { events, findings, undecided, rollTrace } = answer;
        const unused = step.dice ? answer.unused : [];
        if (!step.dice) takeFaces(forced, rollTrace);
        total += events.length;
        const over = total > MAX_SCENARIO_EVENTS;
        const overworked = work.n >= work.max;
        const met = refused ? { failures: [`refused: ${body.error}`], checked: 0 } : check(step.expect ?? {}, answer, inPlay, run);
        const failures = firstOf([
            ...(over ? [`the scenario has ${total} events, more than the ${MAX_SCENARIO_EVENTS} it may have`] : []),
            ...(run.visits.spent ? [`the paths of the scenario led through more than the ${MAX_PATH_VISITS} nodes they may visit`] : []),
            ...(overworked ? [`the scenario has used up the ${work.max} rules, log entries and findings its steps may take together (work_limit)`] : []),
            ...met.failures, ...unused.map((label) => `unused forced die: ${cut(label)}`),
        ]);
        out.expectations += met.checked;
        out.failures.push(...failures.map((f) => `${list}[${index}]: ${f}`));
        out.pathVisits = run.visits.n;
        const stops = refused || over || overworked || run.visits.spent;
        const shown = detail === 'full' || stops || n === todo.length - 1 || (failures.length > 0 && !failed);
        failed ||= failures.length > 0;
        out[list].push({ index, ok: !failures.length, failures, events, findings, undecided, unused, rollTrace, ...(shown ? { encounter } : {}),
            ...(rulesRan ? { fired: [...new Set(answer.log.flatMap((entry) => entry.rule ?? []))] } : {}) });
        if (!stops) continue;
        const left = todo.length - n - 1;
        if (left) out.failures.push(left === 1 ? '1 later step was not run' : `${left} later steps were not run`);
        return out;
    }
    out.failures.push(...Object.keys(forced).map((label) => `unused forced die: ${cut(label)}`));
    out.noExpectations = !out.expectations;
    if (out.noExpectations) out.failures.push('the scenario has no expectations: nothing was checked');
    out.ok = !out.failures.length;
    return out;
}

/** POST /api/scenario/run { scenario, rules?: [texts], detail?: 'full' } -> the result of runScenario. */
export function scenarioRoute(body) {
    const { scenario, rules, detail } = only(body, ['scenario', 'rules', 'detail'], 'the request');
    return runScenario(scenario, { rules, detail });
}
