/**
 * The ship actor: a ship in play. It carries the ship as built (the same object /api/ship accepts), what the ship_build
 * rules derive from it for the present state of its components, its pools, and its play state.
 *
 * A component's state in play is kept in `actor.components[uid]`; after a change the ship is derived again, so what a
 * broken part did for the ship is gone from `derived.current`, and its rules no longer run. No rule content here.
 *
 * `rulesEntry` = { registry, index, … }: a compiled rule set, as api-router.mjs keeps them.
 */
import { buildShip } from './ship-build.mjs';
import { effectsForPhase } from './dsl/compiler.mjs';
import { LOSS_POOLS } from './dsl/typed-modifiers.mjs';
import { COMPONENT_STATES, partDisabled, partState } from './dsl/vocabulary.mjs';
import { own, recordEvent, registerEffectKind, resolveChange } from './kernel.mjs';
import { d } from './dice.mjs';
export { playState } from './kernel.mjs';

/** The flags an effect may name, and the field each one is on a part. */
const FLAG_FIELDS = { on_fire: 'onFire', depressurised: 'depressurised', disabled: 'disabled' };
const PART_FIELDS = ['state', ...Object.values(FLAG_FIELDS)];

const isWorking = (part) => part.working !== false && !partDisabled(part);
const sameText = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** A ship in play from its build (copied, never changed). Its pools start full. */
export function newShipActor(build, rulesEntry, { name, system = 'dh2', houseRules } = {}) {
    const ship = structuredClone(build);
    if (houseRules !== undefined) ship.houseRules = !!houseRules;
    const seen = new Set();
    for (const p of ship.parts ?? []) {
        if (!p.uid || seen.has(p.uid)) throw new Error(`Component '${p.name ?? ''}' needs a uid of its own (${p.uid ? `'${p.uid}' is taken` : 'it has none'})`);
        seen.add(p.uid);
    }
    const actor = {
        type: 'ship', name, rules: 'standard', build: ship, derived: null,
        pools: Object.fromEntries(LOSS_POOLS.map((pool) => [pool, { cur: null, max: null }])),
        components: {}, statuses: [], counters: {}, toggles: {}, magazine: {}, squadrons: [], seats: {},
    };
    deriveActor(actor, rulesEntry, system);
    for (const pool of Object.values(actor.pools)) pool.cur = pool.max;
    return actor;
}

/**
 * Derive the ship again from the present state of its components. A pool's maximum is the nominal one, or the current one
 * where broken parts have lowered it; the pool comes down to a lowered maximum and never goes up. A pool whose maximum
 * the rules do not give keeps what it has.
 */
export function deriveActor(actor, rulesEntry, system = 'dh2') {
    for (const part of actor.build.parts ?? []) {
        const entry = own(actor.components, part.uid) ?? {};
        for (const field of PART_FIELDS) if (field in entry) part[field] = entry[field];
        if (partDisabled(part)) part.working = false;                        // buildShip counts a part by `working`
        else if ('state' in entry || 'disabled' in entry) part.working = true;
    }
    const { nominal, current, modifiers = [], facts, findings } = buildShip(rulesEntry.registry, actor.build, { index: rulesEntry.index, system });
    actor.derived = { nominal, current, modifiers, facts, findings };
    for (const [name, pool] of Object.entries(actor.pools)) {
        if (typeof nominal[name] !== 'number') continue;
        pool.max = Math.min(nominal[name], current[name] ?? nominal[name]);
        if (pool.cur > pool.max) pool.cur = pool.max;
    }
    return actor;
}

/**
 * The `rules` a kernel run needs, for the ships of an encounter. The run passes its own copy of the encounter, whose
 * components may have changed since; `encounter` answers a caller that has no run.
 * A rule bound to a part (`meta { ref }`) comes once for each part that carries it and works, with that part; one marked
 * `always` comes whether the part works or not.
 */
export function actorRules(rulesEntry, encounter) {
    const inPlay = effectsForPhase(rulesEntry.registry.all(), 'PLAY', { untagged: true });
    return {
        registry: rulesEntry.registry,
        index: rulesEntry.index,
        modifiersFor: (key, now = encounter) => now.actors[key].derived.modifiers,
        bound: (key, now = encounter) => inPlay.flatMap((e) => (!e.ref ? [e]
            : (now.actors[key].build.parts ?? []).filter((p) => p.refs?.includes(e.ref) && (e.always || isWorking(p))).map((part) => ({ ...e, part })))),
    };
}

/** The part a selector picks, or undefined. The hull is no component; names and types match whole, case-blind, and the first
 *  match is taken. `struck` picks nothing yet: it waits for the attack that names the part. */
function selectPart(run, actor, selector, carrier) {
    const parts = (actor.build?.parts ?? []).filter((p) => !p.isHull);
    const ofType = (p) => sameText(p.type ?? p.role, selector.type);
    switch (selector?.by) {
        case 'chosen': return parts.find((p) => p.uid === run.inputs.component);
        case 'this': return parts.find((p) => p.uid === carrier);
        case 'named': return parts.find((p) => sameText(p.name, selector.name));
        case 'of_type': return parts.find(ofType);
        case 'random': {
            const working = parts.filter((p) => isWorking(p) && (selector.type === undefined || ofType(p)));
            return working.length ? working[d(working.length, run.rng, 'component:random') - 1] : undefined;
        }
        default: return undefined;
    }
}

/** `component <selector> becomes <state>` and `gains | loses <flag>`. The event's `to` is what was asked for, `cancelled` or
 *  not; for a flag, `from` and `to` are booleans and `flag` names it. */
function changeComponent(run, actorKey, effect, opts) {
    const actor = run.encounter.actors[actorKey];
    const { selector, state, flag } = effect;
    const field = flag === undefined ? 'state' : own(FLAG_FIELDS, flag);
    if (!field || (field === 'state' && !COMPONENT_STATES.includes(state))) {
        run.findings.push({ kind: 'bad_component_change', actor: actorKey, ...(flag === undefined ? { state } : { flag }) });
        return null;
    }
    const part = selectPart(run, actor, selector, opts.part);
    if (!part) {
        run.findings.push({ kind: 'no_component', selector });
        return null;
    }
    const from = field === 'state' ? partState(part) : !!part[field];
    const to = field === 'state' ? state : !!effect.on;
    const event = recordEvent(run, actorKey, 'component', { uid: part.uid, name: part.name, ...(flag === undefined ? {} : { flag }), from, to }, opts);
    const change = { kind: 'component', ...(flag === undefined ? { to } : { flag }) };
    const apply = () => {
        actor.components[part.uid] = { ...own(actor.components, part.uid), [field]: to };
        deriveActor(actor, run.rules, run.system);
        return from === to ? null : { ...change };
    };
    return resolveChange(run, actorKey, event, change, { apply }, opts);
}
registerEffectKind('component', changeComponent);
