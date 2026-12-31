/**
 * The event-and-effect kernel: the one way play state changes. An effect record (`{ kind, … }`, raised by a rule or
 * sent by a caller) is applied to an actor of an encounter in four steps:
 *
 *   1. typed modifiers of the actor (`modify loss("…")`) adjust the amount;
 *   2. rules at ship_change.BEFORE may reduce, set, cancel or replace it;
 *   3. the state changes, and an event records what was applied;
 *   4. rules at ship_change.AFTER may raise further effects, which go through the same steps as its children.
 *
 * An actor here is anything with `pools`, `statuses` and `counters`. This file holds no rule content: what a change
 * leads to comes from the rules the caller supplies (`run.rules`). The kinds of effect are a table: pools, statuses,
 * counters, table rolls and tests are handled here, and `registerEffectKind` adds others (components: ship-actor.mjs).
 * A table roll and a test change nothing themselves: they are recorded, and what they lead to is applied as their children.
 */
import { CHECKPOINTS, runCheckpoint } from './pipeline.mjs';
import { RollContext } from './context.mjs';
import { selectModifiers } from './dsl/typed-modifiers.mjs';
import { moraleDamage } from './ship-build.mjs';
import { partState, shipConditions } from './dsl/vocabulary.mjs';
import { applyAction } from './dsl/interpreter.mjs';
import { normName } from './rules/_util.mjs';
import { resolveTable } from './tables.mjs';
import { rollTest } from './engine.mjs';
import { MAX_DICE, d } from './dice.mjs';

/** A chain holds at most this many changes, the first included. */
export const MAX_CHAIN_DEPTH = 8;
/** A run applies no further effect once it has this many events, however widely its chains branch. In a tick each ship has
 *  as many at each checkpoint (`startBudget`). */
export const MAX_RUN_EVENTS = 200;
/** A tick stops once it has this many events in all, whatever budget its ships have left. */
export const MAX_TICK_EVENTS = 5000;
/** The most work of one run: each rule considered (also those that derive a ship), each typed modifier looked at, each
 *  entry of the log, each finding and each effect a rule raises counts as one. The steps of a scenario share it. */
export const MAX_RUN_WORK = 1_000_000;
/** A budget of work, for one run or for several that share it: `n` is what they have used. */
export const newWork = (max = MAX_RUN_WORK) => ({ n: 0, max });

/**
 * One resolution: a copy of the encounter (the caller's is never changed) and what happened to it.
 * `undecided` lists the typed modifiers whose condition the state of play did not answer: never counted.
 * rules = { registry, index, modifiersFor(actorKey, encounter) → modifier list, bound(actorKey, encounter, checkpoint, work) →
 * every Effect that reaches the actor at the checkpoint }, both asked about the run's own encounter as it now stands. `bound`
 * may answer with a list in any order and with Effects of other checkpoints in it, or with an iterator that gives those of
 * the checkpoint only, in priority order: a run that stops then never makes the rest. An Effect bound to a part of the ship
 * may carry it as `part`: the `component` scope of its rule, and what `component this` names. A keyword's Effect carries
 * the values of its parameters as `args` ({ n: 2 }).
 * Two more are optional: `registers` (Registers.toJSON(): a counter it does not list cannot be changed) and
 * `derive(run, actorKey, event)`, called when a status of an actor with a build came or went.
 * inputs = what the caller chose for this resolution ({ component: uid, seatTarget: n, … }).
 * relation = what the caller says of the way to the source of the run's effects ({ range?, arc? }): it goes over the
 * relation the encounter declares, for this run only.
 * maxEvents = the most events of the whole run, over all its budgets (a tick: MAX_TICK_EVENTS).
 * work = the budget of work (newWork), when the run shares one.
 */
export function createRun({
    encounter, rules, rng = Math.random, system = 'dh2', inputs = {}, relation = null, maxEvents = Infinity, work = newWork(),
}) {
    return {
        maxEvents, work, stopped: false, encounter: structuredClone(encounter), events: [], log: [], findings: [], undecided: [],
        rng, system, rules, inputs, relation, budget: { from: 0, where: {} }, chainsStopped: new Set(),
    };
}

/** Is the run's work used up? Then a finding says it, once, and the run is stopped: nothing more is applied. */
export function workSpent(run) {
    if (run.work.n < run.work.max) return false;
    if (!run.stopped) run.findings.push({ kind: 'work_limit', limit: run.work.max, ...run.budget.where });
    run.stopped = true;
    return true;
}
/** Count work done. -> whether the run may go on */
function spend(run, units = 1) {
    run.work.n += units;
    return !workSpent(run);
}
/** Add a finding to the run. */
export function report(run, finding) {
    run.findings.push(finding);
    spend(run);
}

/** Count the events of a run from here: another MAX_RUN_EVENTS may follow. `where` ({ actor, checkpoint }) goes on the
 *  finding. */
export function startBudget(run, where = {}) { run.budget = { from: run.events.length, where }; }
/** Is the run stopped, or has it used its work, or has it as many events as it may have in all? A finding says which, once.
 *  No budget is started after this. */
export function runSpent(run) {
    if (run.stopped || workSpent(run)) return true;
    if (run.events.length < run.maxEvents) return false;
    run.stopped = true;
    report(run, { kind: 'event_limit', limit: run.maxEvents, scope: 'tick', ...run.budget.where });
    return true;
}
/** Are the run's events used up, those of this budget or of the whole run? If so a finding says it, once for each budget. */
export function budgetSpent(run) {
    if (runSpent(run)) return true;
    if (run.events.length - run.budget.from < MAX_RUN_EVENTS) return false;
    if (!run.budget.told) report(run, { kind: 'event_limit', limit: MAX_RUN_EVENTS, ...run.budget.where });
    run.budget.told = true;
    return true;
}

const isAmount = (n) => Number.isFinite(n) && n >= 0;
/** A duration in words ("until extinguished"): the status stays until it is cleared. A number in quotes is none, because it
 *  would look like a count of rounds and never count down. */
export const isOpenEnded = (duration) => typeof duration === 'string' && duration.trim() !== '' && Number.isNaN(Number(duration));
/** A table's own entry: never an inherited name such as "constructor". */
export const own = (table, key) => (table && Object.hasOwn(table, key) ? table[key] : undefined);

/** How many changes led to the one whose parent is this event. */
function depthUnder(run, parent) {
    let depth = 0;
    for (let id = parent; id !== null; id = run.events[id.slice(1) - 1]?.parent ?? null) depth += 1;     // e7 is the seventh
    return depth;
}

/**
 * The build of an actor as it now stands, for whatever reads a ship (null for an actor with none). The build itself is
 * not changed.
 *   damaged: the types and the names of the damaged and destroyed parts, lower case, after what the build lists itself
 *   toggles: the build's switches, under those set in play
 *   conditions: those the build lists, then the names of the statuses gained in play
 *   statuses: those statuses, with their severity, duration and location
 */
export function shipNow(actor) {
    const { build } = actor;
    if (!build) return null;
    const broken = (build.parts ?? []).filter((p) => ['damaged', 'destroyed'].includes(partState(p)));
    const damaged = [...(build.damaged ?? []), ...broken.flatMap((p) => [p.type ?? p.role, p.name])];
    return {
        ...build, toggles: { ...build.toggles, ...actor.toggles },
        conditions: [...(build.conditions ?? []), ...(actor.statuses ?? []).map((s) => s.name)],
        statuses: actor.statuses ?? [],
        damaged: [...new Set(damaged.filter(Boolean).map((x) => String(x).trim().toLowerCase()))],
    };
}

/** The circumstances an actor is in: those of the encounter, then those its build lists. */
export const circumstancesNow = (encounter, { build }) =>
    [...new Set([...(encounter.environment?.circumstances ?? []), ...(build?.circumstances ?? build?.situations ?? [])])];

/** The relation of an actor to another, as declared, with what `over` gives in place of its fields; null when neither
 *  says. */
function relationNow(encounter, actorKey, otherKey, over) {
    const declared = own(encounter.relations, `${actorKey}>${otherKey}`);
    return declared || over ? { ...declared, ...over } : null;
}

/**
 * The state of play the stored conditions of an actor's typed modifiers are read against (selectModifiers, evalCondition).
 * `damaged` and `toggles` are those of `shipNow`; `damaged` is left out for an actor with no build, so that a question about
 * its parts stays undecided. `statuses` are those gained in play, then by name alone every other condition has_condition()
 * finds on the ship (those its build lists, Fire Aboard). `distance` and `arc` come from the declared relation of the
 * actor to `otherKey`, with what `over` gives in place of its fields; null when neither says.
 */
export function playState(encounter, actorKey, otherKey = null, over = null) {
    const actor = encounter.actors[actorKey];
    const relation = relationNow(encounter, actorKey, otherKey, over);
    const ship = shipNow(actor);
    const gained = actor.statuses ?? [];
    const known = new Set(gained.map((s) => normName(s.name)));
    const listed = shipConditions(ship).filter((name) => !known.has(normName(name))).map((name) => ({ name }));
    return {
        aboard: true, circumstances: circumstancesNow(encounter, actor), toggles: ship?.toggles ?? actor.toggles ?? {},
        ...(ship ? { damaged: ship.damaged } : {}),
        distance: relation?.range ?? null, arc: relation?.arc ?? null,
        statuses: [...gained, ...listed], pools: actor.pools, counters: actor.counters,
    };
}

/** A typed modifier with its die, if it carries one ("-1d5+1": minus the roll, plus 1), rolled into its `delta`. */
function rolledModifier(entry, name, rng) {
    const dice = entry.typed.dice;
    if (!dice) return entry;
    let sum = 0;
    for (let i = 0; i < Math.min(dice.count, MAX_DICE); i++) sum += d(dice.sides, rng, `modifier:${name}`);
    return { ...entry, delta: (dice.negative ? -sum : sum) + dice.bonus };
}

/** What an effect record, or the event recorded for it, is about, for a finding. */
const effectName = (e) => e.name ?? e.pool ?? e.table ?? e.characteristic ?? e.selector?.name ?? e.selector?.type ?? e.selector?.by ?? null;

/** Report that a chain was stopped at an effect: once in a run for each chain and effect, however often a table row or a
 *  branching chain comes back to it. */
function chainStopped(run, actorKey, effect, chain) {
    const finding = { kind: 'chain_stopped', chain: [...chain], actor: actorKey, effect: effect.kind, name: effectName(effect) };
    const key = JSON.stringify(finding);
    if (run.chainsStopped.has(key)) return;
    run.chainsStopped.add(key);
    report(run, finding);
}

/** The actor's typed modifiers that answer a query, their dice rolled. Those the state leaves undecided go to the run.
 *  -> { entries, min, undecided } */
function typedModifiers(run, actorKey, query, source) {
    const modifiers = run.rules.modifiersFor(actorKey, run.encounter);
    spend(run, modifiers.reduce((sum, m) => sum + (m.parsed?.length ?? 1), 0));
    const { entries, min, undecided } = selectModifiers(modifiers, query, playState(run.encounter, actorKey, source, run.relation));
    run.undecided.push(...undecided);
    return { entries: entries.map((e) => rolledModifier(e, query.name, run.rng)), min, undecided };
}
const sumOf = (entries) => entries.reduce((sum, e) => sum + (Number(e.delta) || 0), 0);

/** The amount after the intercepts one rule has just made. A reduction stops at its own minimum and at the standing
 *  one, and neither raises an amount that is already lower; `set` ignores both. */
function intercept(change, standing) {
    if (change.set !== undefined) change.amount = change.set;
    for (const { by, min } of change.reductions ?? []) {
        change.amount = Math.max(change.amount - Math.max(0, by), Math.min(change.amount, Math.max(min ?? 0, standing)));
    }
    delete change.set;
    delete change.reductions;
}

/** What a rule, or an action run on its own, sees and writes to. `change` is the change in hand, if any. */
function kernelContext(run, actorKey, { source, change = null, part = null, args = null }) {
    const actor = run.encounter.actors[actorKey];
    const sourceActor = own(run.encounter.actors, source);
    const inPlay = (a) => (a?.build ? { ...shipNow(a), circumstances: circumstancesNow(run.encounter, a) } : null);
    return new RollContext({
        kernel: true, actorKey, raised: [], effects: [], findings: run.findings, log: run.log, rng: run.rng, system: run.system,
        actor, statuses: actor.statuses, circumstances: circumstancesNow(run.encounter, actor), change, part, params: args,
        ship: inPlay(actor), sourceShip: inPlay(sourceActor),            // the `ship` and `source` scopes
        relation: relationNow(run.encounter, actorKey, source, run.relation),
    });
}

/**
 * Run the rules that reach the actor at a ship_change checkpoint, in priority order, on the change of an event.
 * -> { fired: qualifiedId[], raised: [{ record, by, part, args }], replacedBy: { part, args } } (`by`: the rule that
 * raised the record; `part`: the uid of the part that rule is bound to; `args`: the values of its keyword's parameters;
 * `replacedBy`: those of the rule that replaced the change).
 * A rule already in `chain` is skipped; `replaced` names those in it only because they met a change that was replaced;
 * `indirect`: a table row or a test's result raised the change, not the last rule of the chain itself.
 * `afterEach(change)` runs after every rule that fired. An upkeep checkpoint has no event and no change (both null).
 */
function runRules(run, checkpoint, actorKey, event, change, { source, chain, replaced, indirect, afterEach = () => {} }) {
    const fired = [], raised = [], ran = [];
    let replacedBy = {};
    const ctx = kernelContext(run, actorKey, { source, change });
    // Could a skipped rule have fired? Asked on copies whose dice all roll lowest, then highest, so the run's own dice
    // are not used up.
    const couldFire = (eff) => !eff.when || [0, 1 - Number.EPSILON].some((face) => eff.when({ ...ctx, rng: () => face }));
    const reaching = run.rules.bound(actorKey, run.encounter, checkpoint, run.work);
    const effects = Array.isArray(reaching)
        ? reaching.filter((e) => e.checkpoint === checkpoint).sort((a, b) => (a.priority - b.priority) || ((a._seq ?? 0) - (b._seq ?? 0)))
        : reaching;
    const guard = (eff) => ({
        id: eff.id, name: eff.name, source: eff.source,
        when: () => {
            ctx.part = eff.part ?? null;                                     // the `component` scope
            ctx.params = eff.args ?? null;
            if (change?.cancelled || change?.replacement) return false;        // the change is off: nothing left to intercept
            const id = eff.qualifiedId;
            if (!chain.includes(id)) return !eff.when || eff.when(ctx);
            // A rule that itself raised this very change is skipped in silence. One further up the chain means that rules
            // trigger each other, which is reported. A replacement passing the rules of the change it replaces is no loop.
            if ((indirect || id !== chain.at(-1)) && !replaced.includes(id) && couldFire(eff)) chainStopped(run, actorKey, event, [...chain, id]);
            return false;
        },
        apply: () => {
            const found = run.findings.length, told = ctx.effects.length;
            eff.apply(ctx);
            // 1: its entry in the log
            spend(run, 1 + run.findings.length - found + ctx.effects.length - told + ctx.raised.length);
            ran.push(eff.qualifiedId);
            if (!fired.includes(eff.qualifiedId)) fired.push(eff.qualifiedId);
            const from = { part: eff.part?.uid ?? null, args: eff.args ?? null };
            for (const record of ctx.raised.splice(0)) raised.push({ record, by: eff.qualifiedId, ...from });
            if (change?.replacement) replacedBy = from;                      // the last rule to run: none follows a replacement
            afterEach(change);
        },
    });
    /** The effects one by one, as they are asked for, until the run's work is used up. */
    function* guarded() {
        for (const eff of effects) {
            if (!spend(run)) return;
            yield guard(eff);
        }
        workSpent(run);                                                      // `bound` may have used up the rest
    }
    const logged = run.log.length;
    runCheckpoint({ at: guarded }, checkpoint, ctx);
    // one entry for each rule that ran
    run.log.slice(logged).forEach((entry, i) => { entry.actor = actorKey; entry.rule = ran[i]; });
    for (const e of ctx.effects) run.log.push({ checkpoint, actor: actorKey, report: e.name, text: e.effect });
    return { fired, raised, replacedBy };
}

/** Run the rules that reach the actor at an upkeep checkpoint, all on the state as the phase found it, then apply what
 *  they raised, in order, with an event budget of its own. `source`: the key of the actor their effects count as coming
 *  from, if any. */
export function runUpkeep(run, checkpoint, actorKey, { source = null } = {}) {
    startBudget(run, { actor: actorKey, checkpoint });
    const { raised } = runRules(run, checkpoint, actorKey, null, null, { source, chain: [], replaced: [], indirect: false });
    for (const { record, by, ...from } of raised) applyEffect(run, actorKey, record, { source, chain: [by], ...from });
}

/** Run one parsed action on an actor on its own, as no rule's, and apply what it raises. `label` names the dice it rolls. */
export function applyStatement(run, actorKey, action, label, { source = null } = {}) {
    const ctx = kernelContext(run, actorKey, { source });
    applyAction(action, ctx, { ruleName: label });
    for (const record of ctx.raised) applyEffect(run, actorKey, record, { source });
}

/** Record a new event of an effect; `fields` are those of its kind. */
export function recordEvent(run, actorKey, kind, fields, { source, parent }) {
    const event = { id: `e${run.events.length + 1}`, actor: actorKey, kind, ...fields, source, parent, cancelled: false, rules: [] };
    run.events.push(event);
    return event;
}

/**
 * Steps 2 to 4 for one recorded event: the BEFORE rules, then what they made of the change, then the AFTER rules, and
 * every effect those rules raised, as children of the event.
 *   change: what the rules see and may intercept
 *   apply: changes the state -> the change as applied, for the AFTER rules, or null when nothing changed
 *   afterEach: runs on the change after every BEFORE rule that fired
 * When the run's work is used up at BEFORE, not every rule has answered: the change is not applied, and the event is
 * `stopped`.
 */
export function resolveChange(run, actorKey, event, change, { apply, afterEach }, { source, chain, replaced, indirect }) {
    const met = runRules(run, CHECKPOINTS.SHIP_CHANGE_BEFORE, actorKey, event, change, { source, chain, replaced, indirect, afterEach });
    event.rules = met.fired;
    let raised = met.raised.map((r) => ({ ...r, change }));
    event.cancelled = !!(change.cancelled || change.replacement);
    if (workSpent(run)) event.stopped = true;
    if (change.replacement) {
        const replacement = applyEffect(run, actorKey, change.replacement, {
            source, parent: event.id, chain: [...chain, ...met.fired], replaced: [...replaced, ...met.fired], ...met.replacedBy, change });
        if (replacement) event.replacedBy = replacement.id;
    }
    const applied = event.cancelled || event.stopped ? null : apply(change);
    if (applied) {
        const then = runRules(run, CHECKPOINTS.SHIP_CHANGE_AFTER, actorKey, event, applied, { source, chain, replaced, indirect });
        event.rules = [...event.rules, ...then.fired];
        raised = [...raised, ...then.raised.map((r) => ({ ...r, change: applied }))];
    }
    for (const { record, by, ...from } of raised) applyEffect(run, actorKey, record, { source, parent: event.id, chain: [...chain, by], replaced, ...from });
    return event;
}

/** `lose` and `restore`: a change of one pool, clamped to 0 and its maximum. */
function changePool(run, actorKey, effect, opts) {
    const actor = run.encounter.actors[actorKey];
    const pool = own(actor.pools, effect.pool);
    if (typeof pool?.cur !== 'number') {
        report(run, { kind: 'no_pool', actor: actorKey, pool: effect.pool });
        return null;
    }
    const losing = effect.kind === 'lose';
    const event = recordEvent(run, actorKey, effect.kind, { pool: effect.pool, requested: effect.amount, amount: 0,
        before: pool.cur, after: pool.cur, ...(losing ? { cause: effect.cause ?? null } : {}) }, opts);
    const badAmount = (amount) => {
        report(run, { kind: 'bad_amount', actor: actorKey, pool: effect.pool, amount });
        return event;
    };
    if (!isAmount(effect.amount)) return badAmount(effect.amount);

    // 1. typed modifiers: only a loss has any
    const change = { kind: effect.kind, pool: effect.pool, amount: effect.amount, cause: effect.cause ?? null };
    let standing = 0;
    if (losing) {
        const { entries, min, undecided } = typedModifiers(run, actorKey, { kind: 'loss', name: effect.pool, cause: effect.cause ?? undefined }, opts.source);
        change.amount = moraleDamage(effect.amount, entries);
        standing = Math.min(effect.amount, min ?? 0);
        if (undecided.length) event.undecided = undecided;
    }

    // 2. to 4. intercepts, the pool, and what follows if anything changed
    const apply = () => {
        if (!isAmount(change.amount)) { badAmount(change.amount); return null; }
        const room = losing ? pool.cur : (pool.max ?? Infinity) - pool.cur;
        event.amount = Math.min(change.amount, Math.max(0, room));
        pool.cur += losing ? -event.amount : event.amount;
        event.after = pool.cur;
        return event.amount > 0
            ? { kind: effect.kind, pool: effect.pool, amount: event.amount, cause: change.cause, before: event.before, after: event.after } : null;
    };
    return resolveChange(run, actorKey, event, change, { apply, afterEach: (c) => intercept(c, standing) }, opts);
}

const STATUS_FIELDS = ['name', 'severity', 'duration', 'location'];
/** `apply_status` and `clear_status`. A status is one entry per name (whole name, spelling-blind): applied again, it
 *  takes the values of the later application (the ship is derived again if they differ), and is not gained anew, so no
 *  AFTER rule runs. `had` on the event: whether the actor had the status before. */
function changeStatus(run, actorKey, effect, opts) {
    const actor = run.encounter.actors[actorKey];
    const { kind, name } = effect;
    if (typeof name !== 'string' || !name.trim()) {
        report(run, { kind: 'no_status_name', actor: actorKey, effect: kind });
        return null;
    }
    const gaining = kind === 'status';
    const entry = { name, severity: effect.value ?? null, duration: effect.duration ?? null, ...(effect.location != null ? { location: effect.location } : {}) };
    // a rule may compute these from anything; no route would take back a document that holds something else
    const isText = { location: (x) => typeof x === 'string', duration: isOpenEnded };
    const bad = (field) => !Number.isFinite(entry[field]) && !isText[field]?.(entry[field]);
    for (const field of ['severity', 'duration', 'location']) if ((entry[field] ?? null) !== null && bad(field)) {
        report(run, { kind: 'bad_amount', actor: actorKey, status: name, field, amount: entry[field] });
        return null;
    }
    const at = actor.statuses.findIndex((s) => normName(s.name) === normName(name));
    const had = at >= 0, old = actor.statuses[at];
    const event = recordEvent(run, actorKey, kind, { ...(gaining ? { ...entry, reason: effect.reason ?? null } : { name }), had }, opts);
    const change = { kind, to: name };
    const apply = () => {
        if (!had && gaining) actor.statuses.push(entry);
        else if (had) actor.statuses.splice(at, 1, ...(gaining ? [entry] : []));
        const changed = gaining ? !had || STATUS_FIELDS.some((f) => (old[f] ?? null) !== (entry[f] ?? null)) : had;
        if (changed && actor.build) run.rules.derive?.(run, actorKey, event);
        return gaining === had ? null : { ...change };                       // gained again, or nothing to clear
    };
    return resolveChange(run, actorKey, event, change, { apply }, opts);
}

/** `set counter "name" = n` and `+= n`, for a registered counter. */
function changeCounter(run, actorKey, effect, opts) {
    const { counters } = run.encounter.actors[actorKey];
    const { name, value } = effect;
    if (!run.rules.registers?.counter?.some((c) => c.id === name)) {
        report(run, { kind: 'no_counter', actor: actorKey, counter: name });
        return null;
    }
    if (!Number.isFinite(value)) {
        report(run, { kind: 'bad_amount', actor: actorKey, counter: name, amount: value });
        return null;
    }
    const before = own(counters, name) ?? 0;
    const event = recordEvent(run, actorKey, 'counter', { name, before, after: before }, opts);
    const change = { kind: 'counter', to: name };
    const apply = () => {
        event.after = effect.op === '+=' ? before + value : value;
        counters[name] = event.after;
        return event.after === before ? null : { ...change };
    };
    return resolveChange(run, actorKey, event, change, { apply }, opts);
}

/** The options for what a table row or a test's result leads to. No rule in the chain raised it itself, so one that is
 *  skipped on it is always reported, also when it is there because of a change since replaced. */
const under = (opts, event) => ({ ...opts, parent: event.id, indirect: true, replaced: [] });

/** Run an action list on its own (a table row's, a passed test's), one action after the other, what it raises applied
 *  as children of the event. `label` names the dice it rolls. */
function runActions(run, actorKey, actions, event, opts, label) {
    const part = run.encounter.actors[actorKey].build?.parts?.find((p) => p.uid === opts.part) ?? null;
    for (const action of actions) {
        if (!spend(run)) return;
        const found = run.findings.length;
        const ctx = kernelContext(run, actorKey, { source: opts.source, change: opts.change, part, args: opts.args });
        applyAction(action, ctx, { ruleName: label });
        spend(run, run.findings.length - found + ctx.effects.length);
        for (const e of ctx.effects) run.log.push({ event: event.id, actor: actorKey, report: e.name, text: e.effect });
        for (const record of ctx.raised) applyEffect(run, actorKey, record, under(opts, event));
    }
}

/** `roll_on`: a roll on a table of the rule set, with the actor's `modify table("…")`, then the effects of its row. A row
 *  named outright takes no modifier and no die. */
function rollOnTable(run, actorKey, effect, opts) {
    const table = run.rules.registry.table(effect.table);
    const row = effect.row ?? null, declared = effect.value ?? 0;
    const refuse = (finding) => { report(run, { ...finding, actor: actorKey, table: effect.table }); return null; };
    if (!table) return refuse({ kind: 'no_table' });
    if (row !== null && !table.rows.some((r) => r.text.toLowerCase() === String(row).toLowerCase())) return refuse({ kind: 'no_row', row });
    if (!Number.isFinite(declared)) return refuse({ kind: 'bad_amount', amount: declared });
    const { entries, undecided } = row !== null ? { entries: [], undecided: [] } : typedModifiers(run, actorKey, { kind: 'table', name: table.name }, opts.source);
    const modifier = row !== null ? 0 : declared + sumOf(entries);
    const { roll, text, statuses, actions } = resolveTable(table, run.rng, modifier, { row });
    const event = recordEvent(run, actorKey, 'table', { table: table.name, roll, modifier, text, ...(effect.area != null ? { area: effect.area } : {}),
        ...(undecided.length ? { undecided } : {}) }, opts);
    if (row === null && !table.rows.some((r) => r.text === text)) report(run, { kind: 'no_matching_row', actor: actorKey, table: table.name, roll });
    for (const name of statuses) applyEffect(run, actorKey, { kind: 'status', name }, under(opts, event));
    runActions(run, actorKey, actions, event, opts, `table:${table.name}`);
    return event;
}

/** The Crew Rating of an actor as it stands: what its build states (`crewRating`), with the modifiers that count now.
 *  -> { rating, undecided }; `rating` is null when the build states none. */
function crewRating(run, actorKey, source) {
    const { build } = run.encounter.actors[actorKey];
    const base = build?.crewRating ?? build?.crew_rating ?? null;
    if (!Number.isFinite(base)) return { rating: base, undecided: [] };
    const { entries, undecided } = typedModifiers(run, actorKey, { kind: 'stat', name: 'crew_rating' }, source);
    return { rating: base + sumOf(entries), undecided };
}

/** `require_test`: a d100 test, then what its result leads to. Its target is the seat target the caller chose, else the
 *  rating set on the crew's seat, else the ship's Crew Rating now. With none of them it is rolled against 0, and a finding
 *  says so. */
function takeTest(run, actorKey, effect, opts) {
    const skill = effect.characteristic, declared = effect.value ?? 0;
    if (!Number.isFinite(declared)) {
        report(run, { kind: 'bad_amount', actor: actorKey, skill, amount: declared });
        return null;
    }
    const seat = run.inputs.seatTarget ?? run.encounter.actors[actorKey].seats?.crew?.crew_rating ?? null;
    const rated = seat === null ? crewRating(run, actorKey, opts.source) : null;
    const given = rated ? rated.rating : seat;
    if (given === null) report(run, { kind: 'no_test_target', actor: actorKey, skill });
    const target = given ?? 0;
    if (!Number.isFinite(target)) {
        report(run, { kind: 'bad_amount', actor: actorKey, skill, field: 'target', amount: target });
        return null;
    }
    const [ship, crew] = ['ship', 'crew'].map((receiver) => typedModifiers(run, actorKey, { kind: 'test', name: skill, receiver }, opts.source));
    const undecided = [...(rated?.undecided ?? []), ...ship.undecided, ...crew.undecided];
    const t = rollTest({ target, modifiers: { declared, ship: sumOf(ship.entries), crew: sumOf(crew.entries) }, system: run.system, label: `test:${skill}` }, run.rng);
    const event = recordEvent(run, actorKey, 'test', { skill, roll: t.roll, target: t.target, modifiers: t.modifiers, modifiedTarget: t.modifiedTarget,
        success: t.success, dos: t.dos, dof: t.dof, outcome: t.success ? null : effect.onFail ?? null, ...(undecided.length ? { undecided } : {}) }, opts);
    const unsupported = (followUp) => report(run, { kind: 'unsupported_follow_up', actor: actorKey, skill, followUp });
    if (effect.avoidsHit) unsupported('avoids_hit');                         // there is no hit to avoid
    if (t.success) runActions(run, actorKey, effect.onPass ?? [], event, opts, `on_pass:${skill}`);
    else {
        if (effect.onFailRollTable) applyEffect(run, actorKey, { kind: 'table', table: effect.onFailRollTable }, under(opts, event));
        if (effect.onFailApply) applyEffect(run, actorKey, { kind: 'status', ...effect.onFailApply }, under(opts, event));
        // which pool `=> damage` would hit is a rule, and the clause names none
        if (effect.onFailDamage) unsupported('damage');
    }
    return event;
}

const HANDLERS = { lose: changePool, restore: changePool, status: changeStatus, clear_status: changeStatus, counter: changeCounter, table: rollOnTable, test: takeTest };
/** Add a kind of effect: handler(run, actorKey, effect, { source, parent, chain, replaced, part, args, change, indirect
 *  }) -> its event, or null (see applyEffect). */
export function registerEffectKind(kind, handler) { HANDLERS[kind] = handler; }
/** The kinds of effect there are. */
export const effectKinds = () => Object.keys(HANDLERS);

/**
 * Apply one effect record to an actor, and everything it leads to.
 *   source: the key of the actor that caused it; parent: the id of the event that raised it; chain: the qualified ids
 *   of the rules that led to it, none of which fires on it; replaced: those of them that met a change since replaced;
 *   part: the uid of the part whose rule raised it (`component this`); args: the values of that rule's keyword
 *   parameters; change: the change that rule met, which the actions of a table row or a passed test read as their
 *   `change` scope; indirect: a table row or a test's result raised it.
 * -> the event (also in run.events), or null when there was nothing to change: run.findings says why.
 */
export function applyEffect(run, actorKey, effect, { source = null, parent = null, chain = [], replaced = [], part = null, args = null, change = null, indirect = false } = {}) {
    if (!own(run.encounter.actors, actorKey)) throw new Error(`Unknown actor '${actorKey}'`);
    const handler = own(HANDLERS, effect.kind);
    if (!handler) {
        report(run, { kind: 'unknown_effect', actor: actorKey, effect: effect.kind });
        return null;
    }
    if (budgetSpent(run)) return null;
    if (depthUnder(run, parent) >= MAX_CHAIN_DEPTH) {
        chainStopped(run, actorKey, effect, chain);
        return null;
    }
    return handler(run, actorKey, effect, { source, parent, chain, replaced, part, args, change, indirect });
}
