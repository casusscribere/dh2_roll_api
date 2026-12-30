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
 * leads to comes from the rules the caller supplies (`run.rules`).
 */
import { CHECKPOINTS, runCheckpoint } from './pipeline.mjs';
import { RollContext } from './context.mjs';
import { selectModifiers } from './dsl/typed-modifiers.mjs';
import { moraleDamage } from './ship-build.mjs';
import { d } from './dice.mjs';

/** A chain holds at most this many changes, the first included. */
export const MAX_CHAIN_DEPTH = 8;
/** A run records at most this many events, however widely its chains branch. */
export const MAX_RUN_EVENTS = 200;

/**
 * One resolution: a copy of the encounter (the caller's is never changed) and what happened to it.
 * `undecided` lists the typed modifiers whose condition the state of play did not answer: never counted.
 * rules = { registry, index, modifiersFor(actorKey) → modifier list, bound(actorKey) → every Effect that reaches the actor }.
 */
export function createRun({ encounter, rules, rng = Math.random, system = 'dh2' }) {
    return { encounter: structuredClone(encounter), events: [], log: [], findings: [], undecided: [], rng, system, rules };
}

const isAmount = (n) => Number.isFinite(n) && n >= 0;
const own = (table, key) => (table && Object.hasOwn(table, key) ? table[key] : undefined);

/** How many changes led to the one whose parent is this event. */
function depthUnder(run, parent) {
    let depth = 0;
    for (let id = parent; id !== null; id = run.events.find((e) => e.id === id)?.parent ?? null) depth += 1;
    return depth;
}

/** The state of play the stored conditions of an actor's typed modifiers are read against. */
function playState(encounter, actor) {
    return { circumstances: encounter.environment?.circumstances ?? [], toggles: actor.toggles ?? {} };
}

/** A typed modifier with its die, if it carries one ("-1d5+1": minus the roll, plus 1), rolled into its `delta`. */
function rolledModifier(entry, pool, rng) {
    const dice = entry.typed.dice;
    if (!dice) return entry;
    let sum = 0;
    for (let i = 0; i < dice.count; i++) sum += d(dice.sides, rng, `modifier:${pool}`);
    return { ...entry, delta: (dice.negative ? -sum : sum) + dice.bonus };
}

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

/**
 * Run the rules that reach the actor at a ship_change checkpoint, in priority order.
 * -> { fired: qualifiedId[], raised: [{ record, by }] } (`by`: the rule that raised the record).
 * A rule already in `chain` is skipped; `replaced` names those in it only because they met a change that was replaced.
 * `afterEach(change)` runs after every rule that fired.
 */
function runRules(run, checkpoint, actorKey, change, { source, chain, replaced, afterEach = () => {} }) {
    const actor = run.encounter.actors[actorKey];
    const fired = [], raised = [];
    const ctx = new RollContext({
        kernel: true, raised: [], effects: [], findings: run.findings, log: run.log, rng: run.rng, system: run.system,
        actor, statuses: actor.statuses, change,
        ship: actor.build ?? null, sourceShip: own(run.encounter.actors, source)?.build ?? null,     // the `ship` and `source` scopes
    });
    // Could a skipped rule have fired? Asked on copies whose dice all roll lowest, then highest, so the run's own dice
    // are not used up.
    const couldFire = (eff) => !eff.when || [0, 1 - Number.EPSILON].some((face) => eff.when({ ...ctx, rng: () => face }));
    const effects = run.rules.bound(actorKey).filter((e) => e.checkpoint === checkpoint)
        .sort((a, b) => (a.priority - b.priority) || ((a._seq ?? 0) - (b._seq ?? 0)));
    const looped = new Set();
    const guarded = effects.map((eff) => ({
        ...eff,
        when: () => {
            if (change.cancelled || change.replacement) return false;         // the change is off: nothing left to intercept
            const id = eff.qualifiedId;
            if (!chain.includes(id)) return !eff.when || eff.when(ctx);
            // A rule that raised this very change is skipped in silence. One further up the chain means that rules
            // trigger each other, which is reported. A replacement passing the rules of the change it replaces is no loop.
            if (id !== chain.at(-1) && !replaced.includes(id) && !looped.has(id) && couldFire(eff)) {
                looped.add(id);
                run.findings.push({ kind: 'chain_stopped', chain: [...chain, id] });
            }
            return false;
        },
        apply: () => {
            eff.apply(ctx);
            if (!fired.includes(eff.qualifiedId)) fired.push(eff.qualifiedId);
            for (const record of ctx.raised.splice(0)) raised.push({ record, by: eff.qualifiedId });
            afterEach(change);
        },
    }));
    runCheckpoint({ at: () => guarded }, checkpoint, ctx);
    for (const e of ctx.effects) run.log.push({ checkpoint, actor: actorKey, report: e.name, text: e.effect });
    return { fired, raised };
}

/** `lose` and `restore`: a change of one pool, clamped to 0 and its maximum. */
function changePool(run, actorKey, effect, { source, parent, chain, replaced }) {
    const actor = run.encounter.actors[actorKey];
    const pool = own(actor.pools, effect.pool);
    if (typeof pool?.cur !== 'number') {
        run.findings.push({ kind: 'no_pool', actor: actorKey, pool: effect.pool });
        return null;
    }
    const losing = effect.kind === 'lose';
    const event = {
        id: `e${run.events.length + 1}`, actor: actorKey, kind: effect.kind, pool: effect.pool, requested: effect.amount, amount: 0,
        before: pool.cur, after: pool.cur, ...(losing ? { cause: effect.cause ?? null } : {}), source, parent, cancelled: false, rules: [],
    };
    run.events.push(event);
    const badAmount = (amount) => {
        run.findings.push({ kind: 'bad_amount', actor: actorKey, pool: effect.pool, amount });
        return event;
    };
    if (!isAmount(effect.amount)) return badAmount(effect.amount);

    // 1. typed modifiers: only a loss has any
    const change = { kind: effect.kind, pool: effect.pool, amount: effect.amount, cause: effect.cause ?? null };
    let standing = 0;
    if (losing) {
        const { entries, min, undecided } = selectModifiers(run.rules.modifiersFor(actorKey),
            { kind: 'loss', name: effect.pool, cause: effect.cause ?? undefined }, playState(run.encounter, actor));
        change.amount = moraleDamage(effect.amount, entries.map((e) => rolledModifier(e, effect.pool, run.rng)));
        standing = Math.min(effect.amount, min ?? 0);
        if (undecided.length) {
            event.undecided = undecided;
            run.undecided.push(...undecided);
        }
    }

    // 2. intercepts
    const met = runRules(run, CHECKPOINTS.SHIP_CHANGE_BEFORE, actorKey, change, { source, chain, replaced, afterEach: (c) => intercept(c, standing) });
    event.rules = met.fired;
    let raised = met.raised;
    event.cancelled = !!(change.cancelled || change.replacement);

    if (event.cancelled) {
        if (change.replacement) {
            const replacement = applyEffect(run, actorKey, change.replacement, {
                source, parent: event.id, chain: [...chain, ...met.fired], replaced: [...replaced, ...met.fired] });
            if (replacement) event.replacedBy = replacement.id;
        }
    } else if (!isAmount(change.amount)) {
        badAmount(change.amount);
    } else {
        // 3. apply
        const room = losing ? pool.cur : (pool.max ?? Infinity) - pool.cur;
        event.amount = Math.min(change.amount, Math.max(0, room));
        pool.cur += losing ? -event.amount : event.amount;
        event.after = pool.cur;
        // 4. what follows, if anything changed
        if (event.amount > 0) {
            const applied = { kind: effect.kind, pool: effect.pool, amount: event.amount, cause: change.cause, before: event.before, after: event.after };
            const then = runRules(run, CHECKPOINTS.SHIP_CHANGE_AFTER, actorKey, applied, { source, chain, replaced });
            event.rules = [...event.rules, ...then.fired];
            raised = [...raised, ...then.raised];
        }
    }
    for (const { record, by } of raised) applyEffect(run, actorKey, record, { source, parent: event.id, chain: [...chain, by], replaced });
    return event;
}

const HANDLERS = { lose: changePool, restore: changePool };

/**
 * Apply one effect record to an actor, and everything it leads to.
 *   source: the key of the actor that caused it; parent: the id of the event that raised it; chain: the qualified ids
 *   of the rules that led to it, none of which fires on it; replaced: those of them that met a change since replaced.
 * -> the event (also in run.events), or null when there was nothing to change: run.findings says why.
 */
export function applyEffect(run, actorKey, effect, { source = null, parent = null, chain = [], replaced = [] } = {}) {
    if (!own(run.encounter.actors, actorKey)) throw new Error(`Unknown actor '${actorKey}'`);
    const handler = own(HANDLERS, effect.kind);
    if (!handler) {
        run.findings.push({ kind: 'unknown_effect', actor: actorKey, effect: effect.kind });
        return null;
    }
    if (run.events.length >= MAX_RUN_EVENTS) {
        if (!run.findings.some((f) => f.kind === 'event_limit')) run.findings.push({ kind: 'event_limit', limit: MAX_RUN_EVENTS });
        return null;
    }
    if (depthUnder(run, parent) >= MAX_CHAIN_DEPTH) {
        run.findings.push({ kind: 'chain_stopped', chain: [...chain] });
        return null;
    }
    return handler(run, actorKey, effect, { source, parent, chain, replaced });
}
