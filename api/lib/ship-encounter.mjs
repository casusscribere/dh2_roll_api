/**
 * The ship encounter: the version 2 encounter document, and what the /api/encounter/* routes do with it. The document
 * holds everything about the fight; each call takes one and returns the next, whole, and never changes the one it was given.
 *
 *   { schemaVersion: 2, kind: 'encounter', system, basis: 'campaign' | 'book', round, dslKey,
 *     environment: { circumstances: ["…"] }, relations: { "a>b": { range, arc, facing } }, actors: { [key]: ship actor } }
 *
 * A ship actor is described in ship-actor.mjs; its state changes through the kernel (kernel.mjs). `set` edits the document
 * directly, for setting a scene up, and derives again what depends on the edit. Whatever a request names that does not
 * exist (an actor, a pool, a component, a kind of effect, a field) is an error that names it, raised before anything changes.
 *
 * `derived` on a ship is the engine's answer, for whoever reads the document: every call works it out again from the build.
 *
 * `rules` in the signatures below = { dslKey, entry }: a compiled rule set and its key, as api-router.mjs keeps them.
 */
import { CHECKPOINTS } from './pipeline.mjs';
import {
    MAX_TICK_EVENTS, applyEffect, applyStatement, budgetSpent, createRun, isOpenEnded, own, recordEvent, newWork, runSpent, runUpkeep, startBudget, workSpent,
} from './kernel.mjs';
import { isPlace, isSpent } from './ship-build.mjs';
import { FLAG_FIELDS, PART_FIELDS, actorRules, newShipActor, rederive } from './ship-actor.mjs';
import { LOSS_POOLS, RELATION_ARCS, Registers } from './dsl/typed-modifiers.mjs';
import { COMPONENT_STATES } from './dsl/vocabulary.mjs';
import { checkPlayNames, compileRule } from './dsl/compiler.mjs';
import { parseEffect } from './dsl/parser.mjs';
import { tokenize } from './dsl/tokenizer.mjs';
import { normName } from './rules/_util.mjs';
import { POLICIES } from './policies.mjs';

export const SHIP_ENCOUNTER_VERSION = 2;
const BASES = ['campaign', 'book'];
/** The most ships in one encounter, and the most effects in one request. */
export const MAX_SHIPS = 50;
export const MAX_EFFECTS = 200;
/** The most refs one part or modifier source of a build may carry, and the most characters of its name, uid, location and
 *  ref. */
export const MAX_PART_REFS = 100;
export const MAX_NAME_LENGTH = 200;

export const isShipEncounter = (encounter) => encounter?.schemaVersion === SHIP_ENCOUNTER_VERSION || encounter?.kind === 'encounter';

// ---- checks ---------------------------------------------------------------------------------------------------------
// (those exported serve scenario.mjs too)
export const fail = (message) => { throw new Error(message); };
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isBlank = (x) => x === null || x === undefined;
const show = (x) => JSON.stringify(x) ?? String(x);

export function objectAt(x, what) {
    if (!isObject(x)) fail(`${what} must be an object (received ${show(x)?.slice(0, 80)})`);
    return x;
}
export function listAt(x, what) {
    if (!Array.isArray(x)) fail(`${what} must be an array (received ${show(x)?.slice(0, 80)})`);
    return x;
}
export function atMost(n, most, what) { if (n > most) fail(`${what} has ${n} entries (at most ${most})`); }
/** An object with no field outside `fields`. */
export function only(x, fields, what) {
    const extra = Object.keys(objectAt(x, what)).find((k) => !fields.includes(k));
    if (extra !== undefined) fail(`${what} has an unknown field '${extra}' (known: ${fields.join(', ')})`);
    return x;
}
function numberAt(x, what, min = -Infinity) {
    if (!Number.isFinite(x) || x < min) fail(`${what} must be a number${min > -Infinity ? `, ${min} or more` : ''} (received ${show(x)})`);
    return x;
}
export function nameAt(x, what) {
    if (typeof x !== 'string' || !x.trim()) fail(`${what} must be a name (received ${show(x)})`);
    return x;
}
function oneOf(x, list, what) {
    if (!list.includes(x)) fail(`${what}: unknown value ${show(x)} (one of: ${list.join(', ')})`);
    return x;
}

/** Functions by which a rule asks for a name its rule set need not register -> the kind of that name. */
const ASKED_BY = { has_circumstance: 'circumstance', toggle: 'toggle' };
/**
 * The names a request may use, by kind, for a rule set: those it registers, with those its rules ask for by a function
 * above. A kind the set registers nothing of is left out: any name goes. Worked out once, when the set is compiled
 * (`entry.names`). -> { [kind]: Set }
 */
export function playNames(texts, registers) {
    const names = Object.fromEntries(Object.entries(registers).map(([kind, entries]) => [kind, new Set(entries.map((e) => e.id))]));
    for (const text of texts) {
        const tokens = tokenize(text);
        tokens.forEach((t, i) => {
            if (t.type === 'string' && tokens[i - 1]?.value === '(') names[own(ASKED_BY, tokens[i - 2]?.value)]?.add(t.value);
        });
    }
    return names;
}
/** A name of a kind the rule set registers: checked once it registers any. */
function registeredAt(entry, kind, name, what) {
    nameAt(name, what);
    if (!entry.names[kind] || entry.names[kind].has(name)) return name;
    return fail(`${what}: "${name}" is not a registered ${kind} (known: ${entry.registers[kind].map((e) => e.id).join(', ')})`);
}

/** The most circumstances an environment, or a build, may list. */
const MAX_CIRCUMSTANCES = 100;
/** A list of circumstances, each kept once. */
function circumstancesOf(given, entry, what) {
    atMost(listAt(given, what).length, MAX_CIRCUMSTANCES, what);
    given.forEach((c, i) => registeredAt(entry, 'circumstance', c, `${what}[${i}]`));
    return [...new Set(given)];
}
function environmentOf(given, entry) {
    const { circumstances = [] } = only(given ?? {}, ['circumstances'], 'environment');
    return { circumstances: circumstancesOf(circumstances, entry, 'environment.circumstances') };
}

function relationOf(key, given, actors) {
    const pair = key.split('>');
    if (pair.length !== 2 || pair[0] === pair[1]) fail(`relations: '${key}' must name two ships as "a>b"`);
    for (const k of pair) if (!own(actors, k)) fail(`relations['${key}']: unknown actor '${k}' (known: ${Object.keys(actors).join(', ')})`);
    const what = `relations['${key}']`;
    const { range = null, arc = null, facing = null } = only(given, ['range', 'arc', 'facing'], what);
    if (range !== null) numberAt(range, `${what}.range`, 0);
    for (const [field, side] of [['arc', arc], ['facing', facing]]) if (side !== null) oneOf(side, RELATION_ARCS, `${what}.${field}`);
    return { range, arc, facing };
}

/** One seat of a ship, as the caller sets it: the crew's, or that of a registered role. */
function seatOf(seat, holder, entry, what) {
    if (seat !== 'crew') registeredAt(entry, 'role', seat, what);
    return { crew_rating: numberAt(only(holder, ['crew_rating'], `${what}.${seat}`).crew_rating, `${what}.${seat}.crew_rating`) };
}

/** One switch of a ship. */
function toggleOf(id, on, entry, what) {
    registeredAt(entry, 'toggle', id, what);
    return typeof on === 'boolean' ? on : fail(`${what}.${id} must be true or false (received ${show(on)})`);
}

/** The actor a request gives as the source of its effects, or null. */
function sourceOf(source, encounter) {
    if (isBlank(source)) return null;
    if (typeof source !== 'string' || !own(encounter.actors, source)) fail(`source: unknown actor ${show(source)} (known: ${Object.keys(encounter.actors).join(', ')})`);
    return source;
}

/** The actor a request names. */
function actorAt(encounter, key) {
    const actor = typeof key === 'string' ? own(encounter.actors, key) : undefined;
    return actor ?? fail(`Unknown actor ${show(key)} (known: ${Object.keys(encounter.actors).join(', ')})`);
}

function systemOf(system) {
    if (typeof system !== 'string' || !Object.hasOwn(POLICIES, system)) fail(`Unknown system ${show(system)} (one of: ${Object.keys(POLICIES).join(', ')})`);
    return system;
}

/** The key of a ship in an encounter's map of ships. */
function shipKeyAt(key, what) {
    if (!/^[\w-]+$/.test(key) || key === '__proto__') fail(`${what}: the key '${key}' may hold only letters, digits, '_' and '-'`);
}
/** Names that cannot key a part: a plain object has them already. */
const NO_UIDS = ['__proto__', 'constructor', 'prototype'];

/** Refuse a build (a copy) the engine cannot derive; its circumstances are kept once each. */
function checkBuild(build, what, entry) {
    for (const field of ['conditions', 'damaged']) if (!isBlank(build[field])) listAt(build[field], `${what}.${field}`).forEach((x, i) => nameAt(x, `${what}.${field}[${i}]`));
    for (const field of ['circumstances', 'situations']) if (!isBlank(build[field])) build[field] = circumstancesOf(build[field], entry, `${what}.${field}`);
    for (const field of ['parts', 'modifierSources']) if (build[field] !== undefined) listAt(build[field], `${what}.${field}`).forEach((x, i) => objectAt(x, `${what}.${field}[${i}]`));
    for (const field of ['parts', 'modifierSources']) for (const [i, { refs }] of (build[field] ?? []).entries()) {
        const at = `${what}.${field}[${i}].refs`;
        if (!isBlank(refs)) atMost(listAt(refs, at).length, MAX_PART_REFS, at);
        if (!isBlank(refs)) refs.forEach((ref, j) => { if (typeof ref !== 'string') fail(`${at}[${j}] must be text (received ${show(ref)})`); });
    }
    for (const field of ['parts', 'modifierSources']) for (const [i, entryOf] of (build[field] ?? []).entries()) for (const key of ['name', 'uid', 'location', 'ref']) {
        const text = entryOf[key], at = `${what}.${field}[${i}].${key}`;
        if (key !== 'uid') optionalText(text, at);
        if (typeof text === 'string' && text.length > MAX_NAME_LENGTH) fail(`${at} has ${text.length} characters (at most ${MAX_NAME_LENGTH})`);
    }
    for (const field of ['parts', 'modifierSources']) for (const [i, { index }] of (build[field] ?? []).entries()) {
        if (!isBlank(index) && !isPlace(index)) fail(`${what}.${field}[${i}].index must be a whole number, 0 or more (received ${show(index).slice(0, 80)})`);
    }
    // the engine reads a state whatever its case
    (build.parts ?? []).forEach(({ state }, i) => { if (!isBlank(state)) oneOf(typeof state === 'string' ? state.toLowerCase() : state, COMPONENT_STATES, `${what}.parts[${i}].state`); });
    if (!isBlank(build.toggles)) objectAt(build.toggles, `${what}.toggles`);
    const rating = build.crewRating ?? build.crew_rating;
    if (!isBlank(rating)) numberAt(rating, `${what}.crewRating`);
    const taken = new Set();
    for (const [i, { uid }] of (build.parts ?? []).entries()) {
        if (isBlank(uid) || uid === '') continue;
        const at = `${what}.parts[${i}].uid`;
        if (NO_UIDS.includes(nameAt(uid, at))) fail(`${at}: '${uid}' cannot be a uid`);
        if (taken.has(uid)) fail(`${at}: '${uid}' is taken`);
        taken.add(uid);
    }
}

const DOCUMENT_FIELDS = ['schemaVersion', 'kind', 'system', 'basis', 'round', 'dslKey', 'environment', 'relations', 'actors'];
const SHIP_FIELDS = ['type', 'name', 'rules', 'build', 'derived', 'pools', 'components', 'statuses', 'counters', 'toggles', 'magazine', 'squadrons', 'seats', 'generatedUids'];
/** Each entry of a map, as `read` makes it. */
const mapped = (map, what, read) => Object.fromEntries(Object.entries(objectAt(map, what)).map(([key, value]) => [key, read(key, value)]));

/** Check a document (a copy) all through, by the same checks `set` makes, with the path of what is wrong. What the engine
 *  hands back always passes. `derived` is not looked at: it is never used. */
function readDocument(encounter, entry) {
    only(encounter, DOCUMENT_FIELDS, 'encounter');
    systemOf(encounter.system);
    oneOf(encounter.basis, BASES, 'encounter.basis');
    if (!Number.isInteger(encounter.round)) fail(`encounter.round must be a whole number (received ${show(encounter.round)})`);
    atMost(Object.keys(objectAt(encounter.actors, 'encounter.actors')).length, MAX_SHIPS, 'encounter.actors');
    for (const [key, actor] of Object.entries(encounter.actors)) {
        shipKeyAt(key, 'encounter.actors');
        const at = `encounter.actors.${key}`;
        if (objectAt(actor, at).type !== 'ship') fail(`${at}: only ships take part in this encounter (type ${show(actor.type)})`);
        only(actor, SHIP_FIELDS, at);
        nameAt(actor.name, `${at}.name`);
        checkBuild(objectAt(actor.build, `${at}.build`), `${at}.build`, entry);
        (actor.build.parts ?? []).forEach((p, i) => nameAt(p.uid, `${at}.build.parts[${i}].uid`));
        only(actor.pools, LOSS_POOLS, `${at}.pools`);
        for (const name of LOSS_POOLS) {
            const pool = only(actor.pools[name], ['cur', 'max'], `${at}.pools.${name}`);
            if (pool.max !== null) numberAt(pool.max, `${at}.pools.${name}.max`);
            if (pool.max !== null || pool.cur !== null) numberAt(pool.cur, `${at}.pools.${name}.cur`, 0);   // a hull with no stat block has neither
        }
        actor.components = mapped(actor.components, `${at}.components`, (uid, state) => {
            partAt(actor, uid, `${at}.components`);
            return componentEdit(objectAt(state, `${at}.components.${uid}`), `${at}.components.${uid}`);
        });
        actor.statuses = statusList(actor.statuses, entry, `${at}.statuses`);
        actor.counters = mapped(actor.counters, `${at}.counters`, (id, n) => numberAt(n, `${at}.counters.${id}`));
        actor.toggles = mapped(actor.toggles, `${at}.toggles`, (id, on) => toggleOf(id, on, entry, `${at}.toggles`));
        actor.seats = mapped(actor.seats, `${at}.seats`, (seat, holder) => seatOf(seat, holder, entry, `${at}.seats`));
        listAt(actor.generatedUids ?? [], `${at}.generatedUids`);
    }
    encounter.environment = environmentOf(encounter.environment, entry);
    encounter.relations = mapped(encounter.relations ?? {}, 'encounter.relations', (key, relation) => relationOf(key, relation, encounter.actors));
}

/**
 * A run over a copy of the request's encounter. Rules sent again (`dsl`) become the encounter's. Every ship is derived from
 * its build first: what the request sent as `derived` is never used. A pool above the maximum that gives is brought down,
 * with a `pool_capped` event.
 */
function runOver(encounter, { dslKey, entry }, options = {}) {
    if (encounter?.schemaVersion !== SHIP_ENCOUNTER_VERSION || encounter.kind !== 'encounter') fail(`encounter must be a ship encounter (schemaVersion ${SHIP_ENCOUNTER_VERSION}, kind "encounter"); /api/encounter/new makes one`);
    const run = createRun({ ...options, encounter, rules: actorRules(entry, encounter), system: encounter.system });
    readDocument(run.encounter, entry);
    run.encounter.dslKey = dslKey;
    for (const actor of Object.values(run.encounter.actors)) actor.derived = null;
    for (const key of Object.keys(run.encounter.actors)) {
        if (workSpent(run)) break;                                           // the ships that are left stay without `derived`
        rederive(run, key, NO_EVENT);
    }
    return run;
}
const NO_EVENT = { id: null, source: null };

/** What the derivation of each ship found, as the ships now stand, for the `findings` of an answer: each once for its ship,
 *  kind and subject, with the ship's key as `actor`, and marked as derived: nothing in the request need have caused it.
 *  Each takes one from the run's work; when that is used up, the rest are left out. That limit itself is the run's finding. */
function derivedFindings(run) {
    const told = new Map(), names = new Map();
    /** A number for a name, so that no key holds a long one. */
    const nameId = (name) => names.get(name) ?? names.set(name, names.size).get(name);
    for (const [actor, { derived }] of Object.entries(run.encounter.actors)) for (const f of derived?.findings ?? []) {
        if (f.kind === 'work_limit') continue;
        if (workSpent(run)) return [...told.values()];
        run.work.n += 1;
        const part = f.uid !== undefined ? { uid: f.uid } : isPlace(f.partIndex) ? { index: nameId(f.partIndex) } : { name: nameId(f.part) };
        const key = JSON.stringify([actor, f.kind, part, ...[f.field, f.source, f.ref, f.rule].map(nameId)]);
        if (!told.has(key)) told.set(key, { ...f, actor, from: 'derived' });
    }
    workSpent(run);
    return [...told.values()];
}
function resultOf(run) {
    const derived = derivedFindings(run);
    const { encounter, events, findings, undecided, log, rng } = run;
    return { encounter, events, findings: [...findings, ...derived], undecided, log, rollTrace: rng.trace, unused: rng.unused() };
}
/** Refuse a request that only makes or edits ships when its work is used up: half a ship is no answer. */
function notSpent(work) {
    if (isSpent(work)) fail(`these ships take more than the ${work.max} rules and findings one request may consider (work_limit)`);
}

// ---- new ------------------------------------------------------------------------------------------------------------
/** A copy of a build whose parts all have a uid: one without gets `p1`, `p2`, …, passing over those taken. -> { build, generated: { uid: part name } } */
function withUids(given, what, entry) {
    const build = structuredClone(objectAt(given, what));
    checkBuild(build, what, entry);
    const taken = new Set((build.parts ?? []).map((p) => p.uid));
    const generated = {};
    let n = 0;
    for (const part of build.parts ?? []) {
        if (part.uid) continue;
        do n += 1; while (taken.has(`p${n}`));
        part.uid = `p${n}`;
        generated[part.uid] = part.name ?? null;
    }
    return { build, generated };
}

const NEW_FIELDS = ['dsl', 'dslKey', 'system', 'basis', 'ships', 'environment', 'relations'];
/** POST /api/encounter/new -> { dslKey, encounter, generatedUids: { [ship]: { [uid]: part name } } } */
export function newShipEncounter(body, { dslKey, entry }, { work = newWork() } = {}) {
    only(body, NEW_FIELDS, 'the request');
    const system = systemOf(body.system ?? 'rt2');
    const basis = oneOf(body.basis ?? 'campaign', BASES, 'basis');
    const environment = environmentOf(body.environment, entry);
    const ships = Object.entries(objectAt(body.ships, 'ships'));
    if (!ships.length) fail('ships must name at least one ship');
    atMost(ships.length, MAX_SHIPS, 'ships');
    const encounter = { schemaVersion: SHIP_ENCOUNTER_VERSION, kind: 'encounter', system, basis, round: 1, dslKey, environment, relations: {}, actors: {} };
    const generatedUids = {};
    for (const [key, ship] of ships) {
        shipKeyAt(key, 'ships');
        only(ship, ['name', 'build', 'seats'], `ships.${key}`);
        const { build, generated } = withUids(ship.build, `ships.${key}.build`, entry);
        const name = isBlank(ship.name) ? key : nameAt(ship.name, `ships.${key}.name`);
        encounter.actors[key] = newShipActor(build, entry, { name, system, houseRules: basis === 'campaign', environment, work });
        notSpent(work);
        encounter.actors[key].generatedUids = Object.keys(generated);
        editMap(encounter.actors[key].seats, ship.seats ?? {}, `ships.${key}.seats`, (seat, holder) => seatOf(seat, holder, entry, `ships.${key}.seats`));
        if (Object.keys(generated).length) generatedUids[key] = generated;
    }
    for (const [key, relation] of Object.entries(objectAt(body.relations ?? {}, 'relations'))) encounter.relations[key] = relationOf(key, relation, encounter.actors);
    return { dslKey, encounter, generatedUids };
}

// ---- apply ----------------------------------------------------------------------------------------------------------
const poolAt = (e, at) => oneOf(e.pool, LOSS_POOLS, `${at}.pool`);
const optionalNumber = (x, what, min) => { if (!isBlank(x)) numberAt(x, what, min); };
/** How long a status lasts: a number of rounds, or words, for one that stays until it is cleared. */
const optionalDuration = (x, what, min) => { if (!isOpenEnded(x)) optionalNumber(x, what, min); };
const optionalText = (x, what) => { if (!isBlank(x) && typeof x !== 'string') fail(`${what} must be text (received ${show(x)})`); };
function statusAt(e, at, entry) {
    registeredAt(entry, 'status', e.name, `${at}.name`);
    optionalNumber(e.value, `${at}.value`);
    optionalDuration(e.duration, `${at}.duration`, 1);
    if (!isBlank(e.location) && typeof e.location !== 'number') optionalText(e.location, `${at}.location`);
}
function tableAt(name, at, entry, row = null) {
    const table = entry.registry.table(nameAt(name, at)) ?? fail(`${at}: unknown table "${name}" (known: ${entry.registry.tables().map((t) => t.name).join(', ') || 'none'})`);
    if (!isBlank(row) && !table.rows.some((r) => r.text.toLowerCase() === String(row).toLowerCase())) fail(`${at}: table "${table.name}" has no row ${show(row)}`);
}
/** How each selector picks a component -> the field that says which. */
const SELECTORS = { chosen: [], this: [], struck: [], random: ['type'], named: ['name'], of_type: ['type'] };
/** kind -> the fields a caller may send, and the check of their values. */
const EFFECTS = {
    lose: { fields: ['pool', 'amount', 'cause'], check(e, at, entry) {
        poolAt(e, at);
        numberAt(e.amount, `${at}.amount`, 0);
        if (!isBlank(e.cause)) registeredAt(entry, 'loss_cause', e.cause, `${at}.cause`);
    } },
    restore: { fields: ['pool', 'amount'], check(e, at) { poolAt(e, at); numberAt(e.amount, `${at}.amount`, 0); } },
    component: { fields: ['selector', 'state', 'flag', 'on'], check(e, at) {
        const by = oneOf(objectAt(e.selector, `${at}.selector`).by, Object.keys(SELECTORS), `${at}.selector.by`);
        only(e.selector, ['by', ...SELECTORS[by]], `${at}.selector`);
        for (const field of SELECTORS[by]) if (by !== 'random' || field in e.selector) nameAt(e.selector[field], `${at}.selector.${field}`);
        if (('state' in e) === ('flag' in e)) fail(`${at} must give either a state or a flag`);
        if ('state' in e) oneOf(e.state, COMPONENT_STATES, `${at}.state`);
        else oneOf(e.flag, Object.keys(FLAG_FIELDS), `${at}.flag`);
        if ('state' in e ? 'on' in e : typeof e.on !== 'boolean') fail(`${at}.on must be true or false, and goes with a flag`);
    } },
    status: { fields: ['name', 'value', 'duration', 'location', 'reason'], check(e, at, entry) { statusAt(e, at, entry); optionalText(e.reason, `${at}.reason`); } },
    clear_status: { fields: ['name'], check(e, at, entry) { registeredAt(entry, 'status', e.name, `${at}.name`); } },
    counter: { fields: ['name', 'op', 'value'], check(e, at, entry) {
        const known = (entry.registers?.counter ?? []).map((c) => c.id);
        if (!known.includes(e.name)) fail(`${at}.name: ${show(e.name)} is not a registered counter (known: ${known.join(', ') || 'none'})`);
        if ('op' in e) oneOf(e.op, ['=', '+='], `${at}.op`);
        numberAt(e.value, `${at}.value`);
    } },
    table: { fields: ['table', 'value', 'area', 'row'], check(e, at, entry) {
        tableAt(e.table, `${at}.table`, entry, e.row);
        optionalNumber(e.value, `${at}.value`);
        optionalNumber(e.area, `${at}.area`);
    } },
    test: { fields: ['characteristic', 'value', 'onFail', 'onFailRollTable', 'onFailApply'], check(e, at, entry) {
        registeredAt(entry, 'skill', e.characteristic, `${at}.characteristic`);
        optionalNumber(e.value, `${at}.value`);
        optionalText(e.onFail, `${at}.onFail`);
        if (!isBlank(e.onFailRollTable)) tableAt(e.onFailRollTable, `${at}.onFailRollTable`, entry);
        if (!isBlank(e.onFailApply)) statusAt(only(e.onFailApply, ['name', 'value', 'duration', 'location'], `${at}.onFailApply`), `${at}.onFailApply`, entry);
    } },
};
/** The kinds of effect a caller may send as a record. */
export const EFFECT_RECORDS = Object.keys(EFFECTS);
/** The dice a statement sent as text rolls (`lose morale 1d5`) carry this label. */
const STATEMENT = 'apply';

/** Check one effect of a request -> what applies it. Text is parsed and checked as a rule's statement would be; a record may
 *  hold plain data only, so nothing in it can reach the kernel's own options or carry parsed actions. */
function readEffect(given, at, entry) {
    if (typeof given === 'string') {
        /** Do it; what it throws names the effect. */
        const asRule = (check) => { try { return check(); } catch (err) { return fail(`${at} (${given}): ${err.message}`); } };
        const registers = new Registers().add({ registers: Object.entries(entry.registers ?? {}).map(([kind, entries]) => ({ kind, entries })) });
        const { action, rule } = asRule(() => {
            const action = parseEffect(given);
            const rule = { type: 'Rule', kind: 'ship', name: STATEMENT, on: CHECKPOINTS.UPKEEP_ROUND_END, branches: [{ when: null, actions: [action] }], line: 1, col: 1 };
            compileRule(rule, null, registers);
            return { action, rule };
        });
        if (action.action === 'roll_on') tableAt(action.table, at, entry, action.row);
        if (action.onFailRollTable) tableAt(action.onFailRollTable, at, entry);
        asRule(() => checkPlayNames({ rules: [rule] }, registers, { tables: entry.registry.tables().map((t) => t.name) }));   // an on_pass list's too
        return (run, key, opts) => applyStatement(run, key, action, STATEMENT, opts);
    }
    const { kind } = objectAt(given, at);
    const how = (typeof kind === 'string' ? own(EFFECTS, kind) : null) ?? fail(`${at}: unknown kind of effect ${show(kind)} (one of: ${EFFECT_RECORDS.join(', ')})`);
    only(given, ['kind', ...how.fields], at);
    how.check(given, at, entry);
    return (run, key, opts) => applyEffect(run, key, structuredClone(given), opts);
}

function inputsOf(given, actor) {
    const inputs = only(given ?? {}, ['component', 'seatTarget'], 'inputs');
    if (!isBlank(inputs.component)) partAt(actor, inputs.component, 'inputs.component');
    optionalNumber(inputs.seatTarget, 'inputs.seatTarget');
    return { ...inputs };
}
/** The component of a ship with this uid. */
function partAt(actor, uid, what) {
    const parts = (actor.build.parts ?? []).filter((p) => !p.isHull);
    return parts.find((p) => p.uid === uid) ?? fail(`${what}: '${actor.name}' has no component ${show(uid)} (known: ${parts.map((p) => p.uid).join(', ')})`);
}

/** What a request says of the way from the ship to the source of its effects, for this request only: { distance, arc }, as
 *  the fields of a declared relation. A field left out is not said. */
function relationGiven(given, source, actorKey) {
    if (isBlank(given)) return null;
    if (source === null || source === actorKey) fail('relation needs a source: another ship, whose key goes in `source`');
    const { distance, arc } = only(given, ['distance', 'arc'], 'relation');
    if (!isBlank(distance)) numberAt(distance, 'relation.distance', 0);
    if (!isBlank(arc)) oneOf(arc, RELATION_ARCS, 'relation.arc');
    return { ...(isBlank(distance) ? {} : { range: distance }), ...(isBlank(arc) ? {} : { arc }) };
}

const APPLY_FIELDS = ['encounter', 'actor', 'source', 'relation', 'effects', 'inputs', 'dsl', 'forcedRolls', 'seed'];
/** POST /api/encounter/apply -> { encounter, events, findings, undecided, log, rollTrace, unused } */
export function applyToShip(body, rules, rng, { work } = {}) {
    only(body, APPLY_FIELDS, 'the request');
    atMost(listAt(body.effects, 'effects').length, MAX_EFFECTS, 'effects');
    const run = runOver(body.encounter, rules, { rng, work });
    run.inputs = inputsOf(body.inputs, actorAt(run.encounter, body.actor));
    const source = sourceOf(body.source, run.encounter);
    run.relation = relationGiven(body.relation, source, body.actor);
    const effects = body.effects.map((e, i) => readEffect(e, `effects[${i}]`, rules.entry));
    startBudget(run);
    for (const apply of effects) {
        if (budgetSpent(run)) break;
        apply(run, body.actor, { source });
    }
    return resultOf(run);
}

// ---- set ------------------------------------------------------------------------------------------------------------
/** An edit of a map: each entry that is null is removed, the others are set to what `read` makes of them. */
function editMap(map, edits, what, read) {
    for (const [key, value] of Object.entries(objectAt(edits, what))) {
        if (value === null) delete map[key];
        else Object.defineProperty(map, key, { value: read(key, value), enumerable: true, configurable: true, writable: true });
    }
}

/** What an edit writes for a component: states and flags by their name in the rules (on_fire) or in the document (onFire).
 *  null puts the component right: intact, no flag. */
function componentEdit(given, what) {
    if (given === null) return Object.fromEntries(PART_FIELDS.map((f) => [f, f === 'state' ? 'intact' : false]));
    const out = {};
    for (const [field, value] of Object.entries(only(given, ['state', ...new Set(Object.entries(FLAG_FIELDS).flat())], what))) {
        if (field === 'state') oneOf(value, COMPONENT_STATES, `${what}.state`);
        else if (typeof value !== 'boolean') fail(`${what}.${field} must be true or false (received ${show(value)})`);
        out[own(FLAG_FIELDS, field) ?? field] = value;
    }
    return out;
}

function statusList(given, entry, what = 'statuses') {
    const seen = new Set();
    return listAt(given, what).map((s, i) => {
        const at = `${what}[${i}]`;
        const { name, severity = null, duration = null, location, decay } = only(s, ['name', 'severity', 'duration', 'location', 'decay'], at);
        statusAt({ name, location }, at, entry);
        optionalDuration(duration, `${at}.duration`);
        optionalNumber(severity, `${at}.severity`);
        optionalNumber(decay, `${at}.decay`, 0);
        if (seen.has(normName(name))) fail(`${at}: "${name}" is listed twice`);
        seen.add(normName(name));
        return { name, severity, duration, ...(isBlank(location) ? {} : { location }), ...(isBlank(decay) ? {} : { decay }) };
    });
}

/** Give a ship another build. Its state in play stays, for the components whose uid the caller gave in both. -> the uids generated */
function replaceBuild(run, key, given, entry) {
    const actor = run.encounter.actors[key];
    const { build, generated } = withUids(given, 'build', entry);
    const { system, basis, environment } = run.encounter;
    const fresh = newShipActor(build, entry, { name: actor.name, system, houseRules: basis === 'campaign', environment, work: run.work });
    notSpent(run.work);
    actor.build = fresh.build;
    // a uid made up for one build says nothing about the part that has it in another
    const aboard = new Set((build.parts ?? []).map((p) => p.uid).filter((uid) => !Object.hasOwn(generated, uid) && !actor.generatedUids?.includes(uid)));
    actor.generatedUids = Object.keys(generated);
    actor.components = Object.fromEntries(Object.entries(actor.components).filter(([uid]) => aboard.has(uid)));
    // a pool the old build did not have starts full; one the new build does not have is gone
    for (const pool of LOSS_POOLS) if (actor.pools[pool].cur === null || fresh.pools[pool].max === null) actor.pools[pool] = fresh.pools[pool];
    return generated;
}

const ACTOR_FIELDS = ['build', 'toggles', 'seats', 'components', 'pools', 'statuses'];
const SET_FIELDS = ['encounter', 'relations', 'environment', 'actor', ...ACTOR_FIELDS, 'dsl'];
/**
 * POST /api/encounter/set -> { encounter, events, generatedUids? }. Direct edits, no rule runs. `relations`, `toggles`, `seats` and `components`
 * change the entries they name (null removes one, or puts a component right); `statuses`, `environment` and `build` replace
 * what was there. The ship is derived again before its pools are set, so a pool is held to the maximum the edit leads to;
 * one brought down by a lowered maximum is a `pool_capped` event. A request that uses up its work is refused.
 */
export function setShipEncounter(body, rules, { work } = {}) {
    only(body, SET_FIELDS, 'the request');
    const { entry } = rules;
    const run = runOver(body.encounter, rules, { work });
    notSpent(run.work);
    const { encounter } = run;
    const given = (field) => body[field] !== undefined;
    let generated = null;
    if (given('relations')) editMap(encounter.relations, body.relations, 'relations', (key, r) => relationOf(key, r, encounter.actors));
    if (given('environment')) encounter.environment = environmentOf(body.environment, entry);
    const stale = new Set(given('environment') ? Object.keys(encounter.actors) : []);

    const edits = ACTOR_FIELDS.filter(given);
    if (edits.length && !given('actor')) fail(`actor must name the ship whose ${edits.join(', ')} to set`);
    const actor = given('actor') ? actorAt(encounter, body.actor) : null;
    if (edits.some((field) => field !== 'seats' && field !== 'pools')) stale.add(body.actor);
    if (given('build')) generated = replaceBuild(run, body.actor, body.build, entry);
    if (given('toggles')) editMap(actor.toggles, body.toggles, 'toggles', (id, on) => toggleOf(id, on, entry, 'toggles'));
    if (given('components')) for (const [uid, edit] of Object.entries(objectAt(body.components, 'components'))) {
        partAt(actor, uid, 'components');
        actor.components[uid] = { ...own(actor.components, uid), ...componentEdit(edit, `components.${uid}`) };
    }
    if (given('statuses')) actor.statuses = statusList(body.statuses, entry);
    for (const key of stale) { rederive(run, key, NO_EVENT); notSpent(run.work); }

    if (given('seats')) editMap(actor.seats, body.seats, 'seats', (seat, holder) => seatOf(seat, holder, entry, 'seats'));
    if (given('pools')) for (const [name, edit] of Object.entries(only(body.pools, LOSS_POOLS, 'pools'))) {
        const pool = actor.pools[name];
        const cur = numberAt(isObject(edit) ? only(edit, ['cur'], `pools.${name}`).cur : edit, `pools.${name}`, 0);
        if (pool.max !== null && cur > pool.max) fail(`pools.${name}: ${cur} is above the ship's maximum of ${pool.max}`);
        pool.cur = cur;
    }
    return { encounter, events: run.events, ...(generated && Object.keys(generated).length ? { generatedUids: { [body.actor]: generated } } : {}) };
}

// ---- tick -----------------------------------------------------------------------------------------------------------
/** A round passes for a ship's statuses: a duration counts down, a severity falls by its `decay`; one that reaches 0 ends the
 *  status. Only those in `held` (the entries it had when the tick began) are counted: one applied during the tick, or applied
 *  again, is a new entry. No rule runs on this; the ship is derived again, once, if anything changed. */
function ageStatuses(run, key, held) {
    const actor = run.encounter.actors[key];
    const record = (kind, fields) => recordEvent(run, key, kind, fields, { source: null, parent: null });
    let last = null, changed = false;
    actor.statuses = actor.statuses.filter((s) => {
        if (!held.has(s)) return true;
        if (typeof s.duration === 'number') {
            changed = true;
            s.duration -= 1;
            if (s.duration <= 0) { last = record('expired', { name: s.name, reason: 'duration' }); return false; }
        }
        if (typeof s.decay === 'number' && s.decay > 0 && typeof s.severity === 'number') {
            changed = true;
            const before = s.severity;
            s.severity -= s.decay;
            if (s.severity <= 0) { last = record('expired', { name: s.name, reason: 'decay' }); return false; }
            last = record('decayed', { name: s.name, before, after: s.severity });
        }
        return true;
    });
    if (changed) rederive(run, key, last ?? NO_EVENT);
}

/** Counters registered `reset round` go back to 0. */
function resetCounters(run, key) {
    const { counters } = run.encounter.actors[key];
    for (const { id, reset } of run.rules.registers?.counter ?? []) {
        const before = reset === 'round' ? own(counters, id) : 0;
        if (!before) continue;
        counters[id] = 0;
        recordEvent(run, key, 'counter_reset', { name: id, before, after: 0 }, { source: null, parent: null });
    }
}

const TICK_FIELDS = ['encounter', 'phase', 'source', 'dsl', 'forcedRolls', 'seed'];
/** POST /api/encounter/tick for a ship encounter: one whole round, in which every ship's turn passes -> the same fields
 *  as `apply`. The order: ROUND_END, TURN_END, the countdown (statuses, counters), the next round, ROUND_START, TURN_START.
 *  Every ship is taken through a step, in the order of the document, before the next step begins. A tick with
 *  MAX_TICK_EVENTS events stops where it is, with an `event_limit` finding: what was still to come is left out, the
 *  countdown and the next round too. */
export function tickShipEncounter(body, rules, rng, { work } = {}) {
    only(body, TICK_FIELDS, 'the request');
    if (!isBlank(body.phase) && body.phase !== 'ROUND_END') fail(`phase ${show(body.phase)}: a ship encounter ticks a whole round (leave phase out, or send ROUND_END)`);
    const run = runOver(body.encounter, rules, { rng, work, maxEvents: MAX_TICK_EVENTS });
    const ships = Object.keys(run.encounter.actors);
    const source = sourceOf(body.source, run.encounter);
    const held = new Set(Object.values(run.encounter.actors).flatMap((actor) => actor.statuses));
    const step = (checkpoint) => { for (const key of ships) if (!runSpent(run)) runUpkeep(run, checkpoint, key, { source }); };
    step(CHECKPOINTS.UPKEEP_ROUND_END);
    step(CHECKPOINTS.UPKEEP_TURN_END);
    if (workSpent(run) || run.stopped) return resultOf(run);
    for (const key of ships) {
        ageStatuses(run, key, held);
        resetCounters(run, key);
        if (workSpent(run)) return resultOf(run);
    }
    run.encounter.round += 1;
    step(CHECKPOINTS.UPKEEP_ROUND_START);
    step(CHECKPOINTS.UPKEEP_TURN_START);
    return resultOf(run);
}
