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
import { fail, listAt, nameAt, objectAt, only } from './ship-encounter.mjs';
import { effectsForPhase } from './dsl/compiler.mjs';
import { own } from './kernel.mjs';

export const SCENARIO_SCHEMA = 'ship-scenario/1';
/** The most steps of one scenario, its setup included. */
export const MAX_SCENARIO_STEPS = 200;

const FIELDS = ['schema', 'title', 'cites', 'system', 'basis', 'rules', 'ships', 'setup', 'steps'];
/** kind of step -> the fields it may have */
const STEPS = { set: ['set'], apply: ['apply', 'effects', 'source', 'relation', 'inputs', 'dice', 'expect'], tick: ['tick', 'source', 'dice', 'expect'] };
const LISTS = ['events', 'fired', 'not_fired', 'findings'];

const show = (x) => { const s = JSON.stringify(x) ?? String(x); return s.length > 200 ? `${s.slice(0, 200)}…` : s; };
const isObject = (x) => x !== null && typeof x === 'object';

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
        expect[field].forEach((x, i) => {
            if (field === 'events') notEmpty(objectAt(x, `${at}[${i}]`), `${at}[${i}]`);
            else nameAt(x, `${at}[${i}]`);
        });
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
function matches(expected, actual, partly) {
    if (!isObject(expected) || !isObject(actual)) return expected === actual;
    if (Array.isArray(expected) !== Array.isArray(actual)) return false;
    const keys = Object.keys(expected);
    if ((!partly || Array.isArray(expected)) && keys.length !== Object.keys(actual).length) return false;
    return keys.every((key) => Object.hasOwn(actual, key) && matches(expected[key], actual[key], partly));
}

/** What a dotted path leads to -> { value }, or null. A key may itself hold dots (a counter "hits.prow"): the longest key that leads on is taken. */
function valueAt(node, keys) {
    if (!keys.length) return node === undefined ? null : { value: node };
    if (!isObject(node)) return null;
    for (let n = keys.length; n > 0; n--) {
        const key = keys.slice(0, n).join('.');
        const found = Object.hasOwn(node, key) ? valueAt(node[key], keys.slice(n)) : null;
        if (found) return found;
    }
    return null;
}
/** A path starts at a ship, by its key, or else at a field of the document. */
const inEncounter = (encounter, path) => valueAt(encounter.actors, path.split('.')) ?? valueAt(encounter, path.split('.'));

function eventFailures(expected, events) {
    const out = [];
    let from = 0;
    for (const [i, want] of expected.entries()) {
        const at = events.findIndex((e, k) => k >= from && matches(want, e, true));
        if (at < 0) out.push(`events[${i}]: no event ${from ? `after ${events[from - 1].id} ` : ''}matches ${show(want)}`);
        else from = at + 1;
    }
    return out;
}

/** The rules that can run in a step: those of the rule set at ship_change.* and upkeep.*. */
const rulesInPlay = (dslKey) => effectsForPhase(shipRuleSet(dslKey).registry.all(), 'PLAY', { untagged: true })
    .filter((e) => /^(ship_change|upkeep)\./.test(e.checkpoint));

/** `fired` and `not_fired`: a rule goes by its name, its id or its qualified id ("package/rule-id"). A name no rule has is a failure in both. */
function firedFailures(field, names, inPlay, log) {
    const fired = new Set(log.map((entry) => entry.rule));
    return names.flatMap((name) => {
        const ids = inPlay.filter((e) => [e.name, e.ruleId, e.qualifiedId].includes(name)).map((e) => e.qualifiedId);
        if (!ids.length) return [`${field}: no rule in play is named "${name}" (known: ${[...new Set(inPlay.map((e) => e.name))].join(', ') || 'none'})`];
        const ran = ids.some((id) => fired.has(id));
        if (ran === (field === 'fired')) return [];
        return [`${field}: "${name}" ${ran ? 'fired' : 'did not fire'}`];
    });
}

/** Hold the answer of a step against what it expects. -> { failures, checked: how many expectations there were } */
function check({ events: wanted = [], fired = [], not_fired = [], findings = [], ...paths }, { encounter, events, log, findings: found }, inPlay) {
    const kinds = new Set(found.map((f) => f.kind));
    return {
        checked: wanted.length + fired.length + not_fired.length + findings.length + Object.keys(paths).length,
        failures: [
            ...eventFailures(wanted, events),
            ...firedFailures('fired', fired, inPlay, log),
            ...firedFailures('not_fired', not_fired, inPlay, log),
            ...findings.filter((kind) => !kinds.has(kind)).map((kind) => `findings: no "${kind}" (found: ${[...kinds].join(', ') || 'none'})`),
            ...Object.entries(paths).flatMap(([path, want]) => {
                const at = inEncounter(encounter, path);
                if (!at) return [`${path}: no such path in the encounter`];
                return matches(want, at.value, false) ? [] : [`${path}: expected ${show(want)}, got ${show(at.value)}`];
            }),
        ],
    };
}

// ---- the run --------------------------------------------------------------------------------------------------------
/** The route of a step and its request. `seed`: for the dice that are not forced. */
function requestOf(step, encounter, seed) {
    if ('set' in step) return ['/api/encounter/set', { ...step.set, encounter }];
    const { source, relation, inputs, effects, dice } = step;
    const common = { encounter, source, forcedRolls: dice ?? {}, seed };
    return 'tick' in step ? ['/api/encounter/tick', common] : ['/api/encounter/apply', { ...common, actor: step.apply, effects, relation, inputs }];
}

/**
 * Run a scenario. `rules`: DSL texts that go before the scenario's own.
 * -> { title, ok, expectations: how many were checked, failures: ["steps[0]: …"], setup: [result], steps: [result] }, a result being
 *    { index, ok, failures, events, findings, rollTrace, encounter }.
 * A step the engine refuses ends the run. A scenario that checks nothing is not `ok`. What is no scenario, and ships or rules
 * the engine refuses, throw.
 */
export function runScenario(scenario, { rules = [] } = {}) {
    checkScenario(scenario);
    const { title, system, basis, ships } = scenario;
    const begun = dispatch('POST', '/api/encounter/new', { dsl: [...textsAt(rules, 'rules'), ...scenario.rules], ships, system, basis });
    if (begun.status !== 200) fail(begun.body.error);
    let { encounter } = begun.body;
    const inPlay = rulesInPlay(begun.body.dslKey);
    const out = { title, ok: false, expectations: 0, failures: [], setup: [], steps: [] };
    const todo = ['setup', 'steps'].flatMap((list) => scenario[list].map((step, index) => ({ list, step, index })));

    for (const [n, { list, step, index }] of todo.entries()) {
        const { status, body } = dispatch('POST', ...requestOf(step, encounter, n + 1));
        const refused = status !== 200;
        const answer = { encounter, events: [], findings: [], log: [], rollTrace: [], unused: [], ...(refused ? {} : body) };
        ({ encounter } = answer);
        const { failures, checked } = refused ? { failures: [`refused: ${body.error}`], checked: 0 } : check(step.expect ?? {}, answer, inPlay);
        failures.push(...answer.unused.map((label) => `unused forced die: ${label}`));
        out.expectations += checked;
        out.failures.push(...failures.map((f) => `${list}[${index}]: ${f}`));
        out[list].push({ index, ok: !failures.length, failures, events: answer.events, findings: answer.findings, rollTrace: answer.rollTrace, encounter });
        if (!refused) continue;
        const left = todo.length - n - 1;
        if (left) out.failures.push(left === 1 ? '1 later step was not run' : `${left} later steps were not run`);
        return out;
    }
    if (!out.expectations) out.failures.push('the scenario has no expectations: nothing was checked');
    out.ok = !out.failures.length;
    return out;
}

/** POST /api/scenario/run { scenario, rules?: [texts] } -> the result of runScenario. */
export function scenarioRoute(body) {
    const { scenario, rules = [] } = only(body, ['scenario', 'rules'], 'the request');
    return runScenario(scenario, { rules });
}
