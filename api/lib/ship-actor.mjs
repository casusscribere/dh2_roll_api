/**
 * The ship actor: a ship in play. It carries the ship as built (the same object /api/ship accepts), what the ship_build
 * rules derive from it for the present state of its components, its pools, and its play state.
 *
 * A component's state in play is kept in `actor.components[uid]`; after a change the ship is derived again, so what a
 * broken part did for the ship is gone from `derived.current`, and its rules no longer run. No rule content here.
 *
 * `rulesEntry` = { registry, index, … }: a compiled rule set, as api-router.mjs keeps them.
 */
import { MISSING, addFinding, bindParams, brief, buildShip, byRef, isComponentSource, isSpent, sourceParts } from './ship-build.mjs';
import { effectsForPhase } from './dsl/compiler.mjs';
import { LOSS_POOLS } from './dsl/typed-modifiers.mjs';
import { COMPONENT_STATES, partDisabled, partState } from './dsl/vocabulary.mjs';
import { circumstancesNow, own, recordEvent, registerEffectKind, report, resolveChange, shipNow } from './kernel.mjs';
import { d } from './dice.mjs';
import { CHECKPOINTS } from './pipeline.mjs';
export { playState } from './kernel.mjs';

/** The flags an effect may name, and the field each one is on a part. */
export const FLAG_FIELDS = { on_fire: 'onFire', depressurised: 'depressurised', disabled: 'disabled' };
export const PART_FIELDS = ['state', ...Object.values(FLAG_FIELDS)];

const isWorking = (part) => part.working !== false && !partDisabled(part);
const sameText = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** A ship in play from its build (copied, never changed). Its pools start full. A part given only as `working: false` is
 *  Disabled, so that there is something to undo. `environment`: that of the encounter it joins. */
export function newShipActor(build, rulesEntry, { name, system = 'dh2', houseRules, environment, work = null } = {}) {
    const ship = structuredClone(build);
    if (houseRules !== undefined) ship.houseRules = !!houseRules;
    const seen = new Set();
    for (const p of ship.parts ?? []) {
        if (!p.uid || seen.has(p.uid)) throw new Error(`Component '${p.name ?? ''}' needs a uid of its own (${p.uid ? `'${p.uid}' is taken` : 'it has none'})`);
        seen.add(p.uid);
        if (p.working === false && !partDisabled(p)) p.disabled = true;
    }
    const actor = {
        type: 'ship', name, rules: 'standard', build: ship, derived: null,
        pools: Object.fromEntries(LOSS_POOLS.map((pool) => [pool, { cur: null, max: null }])),
        components: {}, statuses: [], counters: {}, toggles: {}, magazine: {}, squadrons: [], seats: {},
    };
    return deriveActor(actor, rulesEntry, system, circumstancesNow({ environment }, actor), work);
}

/**
 * Derive the ship again from the present state of its components, its switches and its statuses. `nominal` is the ship as
 * built, where only the damage and the conditions the build itself lists count; everything else is the ship as it now
 * stands (shipNow). A pool's maximum is the nominal one, or the current one where broken parts have lowered it, and never
 * below 0; the pool comes down to a lowered maximum and never goes up. A pool the ship did not have until now starts
 * full; one whose maximum the rules do not give keeps what it has. A modifier source of a component that is not among the
 * parts is a finding: its modifiers count whatever happens to the ship.
 * `circumstances`: all the ship is in (circumstancesNow); left out, those its build lists.
 * When the budget of `work` is used up on the way, the numbers are not whole: the pools stay as they were, and so does what
 * was derived before; a ship that had nothing derived gets what there is, with a `work_limit` finding.
 */
export function deriveActor(actor, rulesEntry, system = 'dh2', circumstances = null, work = null) {
    for (const part of actor.build.parts ?? []) {
        const entry = own(actor.components, part.uid) ?? {};
        for (const field of PART_FIELDS) if (field in entry) part[field] = entry[field];
        if (partDisabled(part)) part.working = false;                        // buildShip counts a part by `working`
        else if ('state' in entry || 'disabled' in entry) part.working = true;
    }
    const built = (ship) => buildShip(rulesEntry.registry, ship, { index: rulesEntry.index, system, work });
    const now = { ...shipNow(actor), ...(circumstances ? { circumstances } : {}) };
    const { current, modifiers = [], facts, findings } = built(now);
    const { nominal } = built({ ...now, damaged: actor.build.damaged, conditions: actor.build.conditions, statuses: [] });
    const linked = sourceParts(actor.build);
    for (const src of actor.build.modifierSources ?? []) {
        if (!isComponentSource(src) || linked.has(src)) continue;
        const message = `${brief(src.name)}: no component of this ship has that name or uid, so its modifiers always count.`;
        if (!addFinding(findings, work, { kind: 'modifier_source_unlinked', message, source: src.name })) break;
    }
    tellMissingSources(findings, work, actor.build, rulesEntry.index);
    if (isSpent(work)) {
        if (!findings.some((f) => f.kind === 'work_limit')) findings.push({ kind: 'work_limit', limit: work.max });
        actor.derived ??= { nominal, current, modifiers, facts, findings };
        return actor;
    }
    actor.derived = { nominal, current, modifiers, facts, findings };
    for (const [name, pool] of Object.entries(actor.pools)) {
        if (typeof nominal[name] !== 'number') continue;
        pool.max = Math.max(0, Math.min(nominal[name], current[name] ?? nominal[name]));
        pool.cur = Math.min(pool.cur ?? pool.max, pool.max);
    }
    return actor;
}

/** A finding for each ref a part carries whose rules change numbers (`modify`), when no modifier source carries it: those
 *  rules run once for each source, so none of them counts. Its event rules run all the same. */
function tellMissingSources(findings, work, build, index) {
    const rules = index?.modifiers.bound ?? new Map(), sources = byRef(build.modifierSources ?? []);
    for (const [ref, parts] of byRef(build.parts ?? [])) {
        if (!rules.has(ref) || sources.has(ref)) continue;
        for (const part of parts) {
            const uid = brief(part.uid), of = brief(rules.get(ref)[0].keyword ?? ref);
            const message = `${brief(part.name ?? part.uid)}: the modifiers of ${of} do not count, because no modifier source of this ship carries "${brief(ref)}" (add one to modifierSources, with the uid "${uid}").`;
            if (!addFinding(findings, work, { kind: 'modifier_source_missing', ref, part: part.name ?? null, uid: part.uid, message })) return;
        }
    }
}

/** Derive an actor of a run again after an event ({ id, source }) changed it. A pool that a lowered maximum brings down is
 *  recorded, but no rule runs on it. */
export function rederive(run, actorKey, event) {
    const actor = run.encounter.actors[actorKey];
    const before = Object.entries(actor.pools).map(([pool, { cur }]) => [pool, cur]);
    deriveActor(actor, run.rules, run.system, circumstancesNow(run.encounter, actor), run.work);
    for (const [pool, cur] of before) {
        const after = actor.pools[pool].cur;
        if (cur !== null && after !== cur) recordEvent(run, actorKey, 'pool_capped', { pool, before: cur, after }, { source: event.source, parent: event.id });
    }
}

/**
 * The `rules` a kernel run needs, for the ships of an encounter. The run passes its own copy of the encounter, whose
 * components may have changed since; `encounter` answers a caller that has no run.
 * A rule bound to a part (`meta { ref }`) comes once for each part that carries it and works, with that part; one marked
 * `always` comes whether the part works or not. A ref no part carries may still be carried by a modifier source: the ship's
 * own sources always work, a component's works while its part does. Such a rule comes once.
 * A keyword's rule brings the values of its parameters as `args`, from whatever carries the ref; it is left out where a
 * value is missing (a finding of the derived ship says so).
 * The typed modifiers of a part that does not work are left out.
 * `bound` takes one from the budget of `work` for each rule it leaves out so, and ends when that is used up; whoever asked
 * counts those it gives.
 */
export function actorRules(rulesEntry, encounter) {
    const inPlay = new Map();                                                // checkpoint -> its effects, in priority order
    for (const checkpoint of Object.values(CHECKPOINTS)) {
        inPlay.set(checkpoint, effectsForPhase(rulesEntry.registry.at(checkpoint), 'PLAY', { untagged: true }));
    }
    // build -> what carries each ref, which never changes in a run
    const carriers = new WeakMap();
    const carriersOf = (build) => ({ parts: byRef(build.parts ?? []), sources: byRef(build.modifierSources ?? []), linked: sourceParts(build) });
    return {
        registry: rulesEntry.registry,
        index: rulesEntry.index,
        registers: rulesEntry.registers,
        derive: rederive,
        modifiersFor: (key, now = encounter) => {
            const { build, derived } = now.actors[key];
            const broken = new Set((build.parts ?? []).filter((p) => !isWorking(p)).map((p) => p.uid));
            // the items of an entry share a source
            return derived.modifiers.filter((m) => !m.parsed.some((x) => broken.has(x.uid)));
        },
        *bound(key, now, checkpoint, work = null) {
            const { build } = now.actors[key];
            if (!carriers.has(build)) carriers.set(build, carriersOf(build));
            const { parts, sources, linked } = carriers.get(build);
            const partOf = (s) => linked.get(s) ?? s;                        // a source of the ship itself has no state: it works
            const working = new Map();                                       // ref -> the parts that work, asked for once
            const workingWith = (ref) => working.get(ref) ?? working.set(ref, parts.get(ref).filter(isWorking)).get(ref);
            const workingSource = new Map();                                 // ref -> its first source that works, asked for once
            const sourceWith = (ref) => {
                if (!workingSource.has(ref)) workingSource.set(ref, sources.get(ref)?.find((s) => isWorking(partOf(s))));
                return workingSource.get(ref);
            };
            for (const e of inPlay.get(checkpoint) ?? []) {
                if (!e.ref) { yield e; continue; }
                let from;                                                    // [the part, what gives its values]
                if (parts.has(e.ref)) from = (e.always ? parts.get(e.ref) : workingWith(e.ref)).map((part) => [part, part]);
                else {
                    const source = e.always ? sources.get(e.ref)?.[0] : sourceWith(e.ref);
                    from = source ? [[partOf(source), source]] : [];
                }
                for (const [part, carrier] of from) {
                    const args = e.params ? bindParams(e, carrier) : null;
                    if (args !== MISSING) { yield { ...e, part, args }; continue; }
                    if (isSpent(work)) return;
                    if (work) work.n += 1;
                }
            }
        },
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
        report(run, { kind: 'bad_component_change', actor: actorKey, ...(flag === undefined ? { state } : { flag }) });
        return null;
    }
    const part = selectPart(run, actor, selector, opts.part);
    if (!part) {
        report(run, { kind: 'no_component', selector });
        return null;
    }
    const from = field === 'state' ? partState(part) : !!part[field];
    const to = field === 'state' ? state : !!effect.on;
    const event = recordEvent(run, actorKey, 'component', { uid: part.uid, name: part.name, ...(flag === undefined ? {} : { flag }), from, to }, opts);
    // for a flag gained, `to` is its name too: change.to == "on_fire" reads as change.to == "damaged" does
    const change = { kind: 'component', ...(flag === undefined ? { to } : { flag, gained: to, to: to ? flag : '' }) };
    const apply = () => {
        actor.components[part.uid] = { ...own(actor.components, part.uid), [field]: to };
        rederive(run, actorKey, event);
        return from === to ? null : { ...change };
    };
    return resolveChange(run, actorKey, event, change, { apply }, opts);
}
registerEffectKind('component', changeComponent);
