/**
 * ship_build — a voidship's stat line from its parts (RT voidships; refactor Phase 2).
 *
 * Rules-agnostic like engine.mjs: this file owns only the ORDER and the FOLD. What a hull, component, upgrade or
 * history does is DSL (`on ship_build.*`), loaded into a Registry like every other rule.
 *
 *   ship = {
 *     hull:  { stats: { speed, manoeuvrability, … } | null, hullClass },   // stats null: no stat block → those stay unknown
 *     parts: [{ name, refs: ["text:…", …], working, craftsmanship, variable, location }],   // `quality` still read
 *     circumstances: ["…"],     // conditional effects in force (has_circumstance("…")); `situations` still read
 *     houseRules: bool,         // ship.house_rules (DERIVED rules gate on it)
 *     crewRating: n,            // the crew's base rating, in points (`crew_rating` also read): a ship in an encounter tests on it, with its modifiers
 *     // optional, for the modifier list, the checks and the totals:
 *     source, category, hull: { …, name, label, capacity: {prow: n, …} | null, capacityPrinted },
 *     modifierSources: [{ name, refs, kind: "component" | "card" | "printed" | "other", fromComponent, firstOnly, text,
 *                         uid }],                   // uid: the part it comes from; without one, see sourceParts
 *     extras: [{ name, kind }],                     // upgrades / histories / complications (extras_count, extras_named)
 *     loadout: [{ space, power, powerGenerated, drawsPower, option, isHull }], powerTotal, powerTotalPrinted, spaceTotal,
 *   }
 *
 * Order: BASE (once; base values every vessel has) → COMPONENTS (once per part, running only the rules whose
 * `meta { ref }` the part carries, plus unbound ones) → fold → DERIVED (on the folded line).
 * Fold, per stat: start from the base; the highest value any part PROVIDES (`set x = n`) replaces it; then each
 * contribution (`set x += n`) is added — unless the stat is still unknown (null). "current" counts only working
 * parts; "nominal" counts every part.
 */
import { CHECKPOINTS } from './pipeline.mjs';
import { RollContext } from './context.mjs';
import { policyFor } from './policies.mjs';
import { emptyShipFacts } from './dsl/vocabulary.mjs';
import { evalCondition } from './dsl/typed-modifiers.mjs';
export { evalCondition, selectModifiers } from './dsl/typed-modifiers.mjs';

/** The rng of every context here: the compiler refuses a ship_build rule that rolls, and this stops one that got past it. */
const noDice = () => { throw new Error('A ship_build rule cannot roll dice'); };

const BASE_STATS = ['speed', 'manoeuvrability', 'detection', 'armour', 'turrets', 'integrity'];

/** Index a registry's COMPONENTS effects by their `meta { ref }` (bound) — unbound ones run for every part. */
export function indexShipRules(registry) {
    const one = (checkpoint) => {
        const bound = new Map();
        const unbound = [];
        for (const e of registry.at(checkpoint)) {
            if (e.ref) {
                if (!bound.has(e.ref)) bound.set(e.ref, []);
                bound.get(e.ref).push(e);
            } else unbound.push(e);
        }
        return { bound, unbound };
    };
    const c = one(CHECKPOINTS.SHIP_COMPONENTS);
    const params = new Map();                                 // ref -> a keyword rule that takes parameters (for the missing-value check)
    for (const cp of Object.values(CHECKPOINTS)) if (/^(ship_build|ship_change|upkeep)\./.test(cp)) for (const e of registry.at(cp)) if (e.ref && e.params && !params.has(e.ref)) params.set(e.ref, e);
    return { params, bound: c.bound, unbound: c.unbound, modifiers: one(CHECKPOINTS.SHIP_MODIFIERS), validate: one(CHECKPOINTS.SHIP_VALIDATE),
        hull: one(CHECKPOINTS.SHIP_HULL), derived: one(CHECKPOINTS.SHIP_DERIVED), base: one(CHECKPOINTS.SHIP_BASE) };
}

/** The refs of a part or a modifier source, each once. */
const refsOf = (holder) => new Set([holder.refs ?? []].flat());
/** Parts or modifier sources by the refs they carry: a Map of ref -> [holder, …], in their order. */
export function byRef(holders) {
    const out = new Map();
    for (const holder of holders) for (const ref of refsOf(holder)) {
        if (!out.has(ref)) out.set(ref, []);
        out.get(ref).push(holder);
    }
    return out;
}

/** Is a budget of work used up? Never, where there is none. */
export const isSpent = (work) => !!work && work.n >= work.max;
/** Add a finding, which takes one from the budget of work. -> false, and nothing added, when it is used up */
export function addFinding(list, work, finding) {
    if (isSpent(work)) return false;
    if (work) work.n += 1;
    list.push(finding);
    return true;
}
/** Is this the place of a part in a list? */
export const isPlace = (index) => Number.isSafeInteger(index) && index >= 0;
/** A name as a message shows it: cut when it is long. */
export const brief = (name, most = 80) => (String(name).length > most ? `${String(name).slice(0, most)}…` : name);

/** Every rule ref the ship carries (parts and modifier sources), each once, in order. */
const carriedRefs = (ship) => [...new Set([...(ship.parts ?? []), ...(ship.modifierSources ?? [])].flatMap((p) => p.refs ?? []))];

/** Run a checkpoint's unbound rules, then the bound rules whose ref the ship carries (R2, 2026-12-22: a keyword's rule
 *  runs only on ships that carry it, at every checkpoint — DERIVED and BASE included). */
function runCarried(one, ship, ctx) {
    const list = [...one.unbound, ...new Set(carriedRefs(ship).flatMap((ref) => one.bound.get(ref) ?? []))];
    list.sort((a, b) => (a.priority - b.priority) || (a._seq - b._seq));   // priority order across bound and unbound
    runEffects(list, ctx);
}

/**
 * ship_build.HULL (R1, 2026-12-22): the declarations phase. Runs first: the unbound HULL rules once, then for every
 * distinct ref the ship carries the rules bound to it, once (with the first part or source carrying it as the
 * component scope). -> { builtIns, grants, componentModifiers, actions, actionModifiers, toggles }.
 * `work`, here and below: a budget ({ n, max }, newWork of kernel.mjs) that each rule considered and each finding takes one
 * from. Once it is used up nothing more is run, and buildShip says so with a `work_limit` finding: its numbers are not whole.
 */
export function shipFacts(registry, ship, { index = null, system = 'rt1', work = null } = {}) {
    const idx = (index ?? indexShipRules(registry)).hull;
    const ctx = new RollContext({ rng: noDice, ship, system, work, part: null, shipFactsOut: emptyShipFacts() });
    runEffects(idx.unbound, ctx);
    for (const [ref, [holder]] of byRef([...(ship.parts ?? []), ...(ship.modifierSources ?? [])])) {
        const effects = idx.bound.get(ref);
        if (!effects) continue;
        ctx.part = holder;
        runEffects(effects, ctx);
    }
    const facts = ctx.shipFactsOut;
    facts.toggles = ctx.togglesSeen ?? [];
    return facts;
}

/** Merge the switches several runs registered (first registration wins). */
function mergeToggles(...lists) {
    const out = [];
    for (const t of lists.flat()) if (t && !out.some((x) => x.label === t.label)) out.push(t);
    return out;
}

/** The values a keyword rule's parameters take on this part: part.params[ref] = [2] (in order) or { n: 2 }; else the
 *  parameter's default. No value and no default: MISSING (the rule is skipped and a finding says so). */
export const MISSING = Symbol('missing keyword parameter');
export function bindParams(eff, part) {
    const given = part?.params?.[eff.ref];
    const out = {};
    for (const [i, p] of eff.params.entries()) {
        const v = Array.isArray(given) ? given[i] : given?.[p.name];
        if (typeof v === 'number') out[p.name] = v;
        else if (p.default !== null && p.default !== undefined) out[p.name] = p.default;
        else return MISSING;
    }
    return out;
}

function runEffects(effects, ctx) {
    const { work } = ctx;
    for (const eff of effects) {
        if (isSpent(work)) return;
        if (work) work.n += 1;
        ctx.params = eff.params ? bindParams(eff, ctx.part) : null;   // a keyword's parameters, from the part carrying it
        if (ctx.params === MISSING) continue;                 // reported by shipFindings (keyword_parameter)
        ctx.pendingCircumstance = null;                       // set by has_circumstance() when collecting conditional effects
        if (eff.when && !eff.when(ctx)) continue;
        eff.apply(ctx);
        ctx.pendingCircumstance = null;
        ctx.log.push({ checkpoint: eff.checkpoint, effect: eff.id, part: ctx.part?.name ?? null });
    }
}

function fold(base, contributions, onlyWorking) {
    const s = { ...base };
    const counted = contributions.filter((c) => !c.conditional && (c.active || !onlyWorking));
    const provided = {};
    for (const c of counted) if ('set' in c) provided[c.stat] = Math.max(provided[c.stat] ?? -Infinity, c.set);
    Object.assign(s, provided);
    for (const c of counted) if ('delta' in c && s[c.stat] !== null && s[c.stat] !== undefined) s[c.stat] += c.delta;
    Object.defineProperty(s, '_counted', { value: counted, enumerable: false });   // for parts_raise_total at DERIVED
    return s;
}

/** The clauses a `declare modifier` may carry (GM 2026-12-21), copied onto each modifier-list entry. */
export const MODIFIER_META = ['group', 'arc', 'min', 'action', 'gate', 'toggle', 'trigger', 'receivers', 'component', 'range', 'duration', 'against', 'shown'];

/** An entry that applies only in some situation (an action, a circumstance, a toggle, a trigger, other ships, tests
 *  against this ship, a component, or shown-only): listed, never added to the always-on stat tally. An arc does not
 *  make it situational. */
export const isSituational = (m) => !!(m.action || m.gate || m.toggle || m.trigger || m.receivers || m.against || m.component || m.shown
    || (m.typed && (m.typed.when || m.typed.for.kind !== 'ship' || m.typed.target.kind !== 'stat' || m.typed.dice || m.typed.per)));

/**
 * Morale damage after modifiers (GM ruling V23, 2026-12-21; Hold Fast! counts as one of them):
 *   result = max(base + Σ deltas, min(base, highest minimum))
 * Each modifier may state its own minimum ("−1, to a minimum of 1"); the highest one applies, and a minimum never
 * raises damage that was already lower (0 stays 0). mods: [{ delta, min? }].
 */
export function moraleDamage(base, mods = []) {
    const b = Math.max(0, Number(base) || 0);
    const sum = mods.reduce((a, m) => a + (Number(m.delta) || 0), 0);
    const mins = mods.map((m) => m.min).filter((x) => typeof x === 'number');
    const floor = mins.length ? Math.min(b, Math.max(...mins)) : 0;
    return Math.max(b + sum, floor, 0);
}

/** What a typed entry (`modify`) adds to its list item: the typed record, and whether its stored condition holds for
 *  the ship as built (`active`: true | false | null — null when it depends on play, e.g. who is aboard). The switches
 *  its condition reads are registered like any other toggle. */
function typedFields(typed, ship, seen) {
    if (!typed.when) return { typed };
    const state = { circumstances: ship.circumstances ?? ship.situations ?? [], toggles: ship.toggles ?? {}, damaged: ship.damaged ?? [] };
    (function walk(c) {
        for (const x of c.all ?? c.any ?? (c.not ? [c.not] : [])) walk(x);
        if (c.toggle && !seen.some((t) => t.label === c.label)) seen.push({ label: c.label, id: c.toggle, default: !!c.default, value: evalCondition(c, state), rule: null });
    })(typed.when);
    return { typed, active: evalCondition(typed.when, state) };
}

/** Does a modifier source come from a component (and not from the ship itself)? */
export const isComponentSource = (src) => !!(src.uid || src.fromComponent || src.kind === 'component');
/**
 * The part each modifier source comes from: a Map of source -> part, for the sources whose part is found. A source names it
 * by `uid`; otherwise a component's source is matched by name ("Component: <part>" or the bare name), the nth of one name
 * with the nth part of that name.
 */
export function sourceParts(ship) {
    const plain = (name) => String(name ?? '').replace(/^component:/i, '').trim().toLowerCase();
    const sources = (ship.modifierSources ?? []).filter(isComponentSource);
    const byNameToo = sources.some((src) => !src.uid);
    const byUid = new Map(), byName = new Map(), out = new Map(), nth = new Map();
    for (const p of ship.parts ?? []) {
        if (p.uid && !byUid.has(p.uid)) byUid.set(p.uid, p);
        if (p.isHull || !byNameToo) continue;
        const name = plain(p.name);
        if (!byName.has(name)) byName.set(name, []);
        byName.get(name).push(p);
    }
    for (const src of sources) {
        if (!byNameToo) {
            if (byUid.has(src.uid)) out.set(src, byUid.get(src.uid));
            continue;
        }
        const key = JSON.stringify([plain(src.name), src.refs ?? [], src.text ?? null]);     // one part may bring several sources
        const n = nth.get(key) ?? 0;
        nth.set(key, n + 1);
        const part = src.uid ? byUid.get(src.uid) : byName.get(plain(src.name))?.[n];
        if (part) out.set(src, part);
    }
    return out;
}

/** The modifier list: each source's rules declare entries; a whole-text source (firstOnly) is one entry. An item from a
 *  component whose part has a uid carries it as `uid`. */
export function shipModifiers(registry, ship, { index = null, system = 'rt1', work = null } = {}) {
    const idx = (index ?? indexShipRules(registry)).modifiers;
    const policy = policyFor(system).ship;
    const list = [];
    const facts = ship.facts ?? shipFacts(registry, ship, { index, system, work });
    const seen = [];
    const from = sourceParts(ship);
    for (const src of ship.modifierSources ?? []) {
        const ctx = new RollContext({ rng: noDice, ship, system, work, part: src, declaredModifiers: [], facts, togglesSeen: seen });
        runEffects(idx.unbound, ctx);
        for (const ref of refsOf(src)) runEffects(idx.bound.get(ref) ?? [], ctx);
        const items = ctx.declaredModifiers;
        const uid = from.get(src)?.uid;
        const entry = (text, its) => ({ text, parsed: its.map((x) => ({ stat: x.target, delta: x.delta, core: x.core, ...(x.set !== null ? { set: x.set } : {}),
                ...Object.fromEntries(MODIFIER_META.filter((k) => x[k] !== undefined && x[k] !== null).map((k) => [k, x[k]])),
                ...(uid ? { uid } : {}), ...(x.note ? { note: true } : {}), ...(x.typed ? typedFields(x.typed, ship, seen) : {}) })),
            source: src.name, kind: src.kind, fromComponent: !!src.fromComponent });
        if (src.firstOnly) list.push(entry(src.text ?? null, items));
        else {
            for (const x of items) {                              // consecutive items of one sentence form one entry
                const last = list[list.length - 1];
                if (last && last._src === src && last.text === x.text) last.parsed.push(entry(null, [x]).parsed[0]);
                else list.push(Object.assign(entry(x.text, [x]), { _src: src }));
            }
        }
    }
    const tally = {};
    const powerAdjustments = [];
    for (const m of list) {
        const src = m._src ?? m;
        for (const p of m.parsed) {
            if (policy && policy.countsInTally(ship, src) && p.core && p.set === undefined && !isSituational(p)) {
                const key = p.arc ? `${p.core}_${p.arc}` : p.core;    // an arc-only Armour bonus totals under armour_prow …
                tally[key] = (tally[key] ?? 0) + p.delta;
            }
            if (policy && policy.adjustsPower(src, { target: p.stat })) powerAdjustments.push({ source: String(m.source).split(': ').slice(1).join(': ') || m.source, delta: p.delta, text: m.text });
        }
        delete m._src;
    }
    return { modifiers: list, tally, powerAdjustments, facts, toggles: mergeToggles(facts.toggles, seen) };
}

/** The checks (ship_build.VALIDATE): bound rules per part, then the ship-level rules once -> findings. */
export function shipFindings(registry, ship, { index = null, system = 'rt1', facts = null, work = null } = {}) {
    const all = index ?? indexShipRules(registry);
    const idx = all.validate;
    const own = !ship.facts && !facts;                       // facts from this ship's own parts: check its built-ins too
    const f = facts ?? ship.facts ?? shipFacts(registry, ship, { index: all, system, work });
    const ctx = new RollContext({ rng: noDice, ship, system, work, part: null, findings: [], facts: f });
    (ship.parts ?? []).forEach((part, i) => {
        ctx.part = { ...part, index: isPlace(part.index) ? part.index : i };
        for (const ref of refsOf(part)) runEffects(idx.bound.get(ref) ?? [], ctx);
    });
    ctx.part = null;
    runEffects(idx.unbound, ctx);
    if (own) ctx.findings.push(...builtInFindings(ship, f, work));
    const told = new Map();                                   // a keyword that needs a number its carrier did not give: ref -> the names told
    for (const p of [...(ship.parts ?? []), ...(ship.modifierSources ?? [])]) for (const ref of refsOf(p)) {
        const eff = all.params?.get(ref);
        if (!eff || told.get(ref)?.has(p.name) || bindParams(eff, p) !== MISSING) continue;
        if (!told.has(ref)) told.set(ref, new Set());
        told.get(ref).add(p.name);
        const keyword = eff.keyword ? brief(eff.keyword, 200) : null;
        const missing = eff.params.filter((x) => x.default === null).map((x) => x.name).join(', ');
        if (!addFinding(ctx.findings, work, { kind: 'keyword_parameter',
            message: `${brief(eff.keyword ?? eff.name)}: needs a value for ${brief(missing)}; ${brief(p.name ?? 'this part')} gives none, so the rule was skipped.`,
            value: null, expected: null, field: keyword, source: keyword, part: p.name ?? null, partIndex: isPlace(p.index) ? p.index : null, rule: brief(eff.name, 240) })) return ctx.findings;
    }
    return ctx.findings;
}

/** The most places a finding lists. */
const MAX_LISTED = 10;
/** The automatic check every `declare builtin` brings (R1): the ship has that many of the record (by id), working,
 *  in the slots named. Engine mechanism: the rule declares WHAT the hull comes with; this counts. Each built-in takes one
 *  from the budget of `work`, and so does each part of its record and each slot it names, before it is looked at. */
export function builtInFindings(ship, facts, work = null) {
    const out = [], byRecord = new Map();
    if (!facts?.builtIns?.length) return out;
    for (const p of ship.parts ?? []) {
        if (p.isHull) continue;
        if (!byRecord.has(p.ref)) byRecord.set(p.ref, []);
        byRecord.get(p.ref).push(p);
    }
    const addTo = (finding) => addFinding(out, work, finding);
    const disabled = (p) => p.working === false || !!p.disabled || ['unpowered', 'damaged', 'destroyed'].includes(String(p.state ?? '').toLowerCase());
    for (const b of facts.builtIns) {
        if (isSpent(work)) return out;
        const mine = byRecord.get(b.ref) ?? [], at = b.at ?? [];
        if (work) work.n += 1 + mine.length + at.length;
        const working = mine.filter((p) => !disabled(p)).length;
        const label = brief(b.name ?? mine[0]?.name ?? b.ref, 200);
        const who = b.source ? brief(String(b.source).replace(/^Special rule: /, '')) : 'Built in';
        if (working < b.count) {
            addTo({ kind: 'built_in', message: `${who}: the hull comes with ${b.count} × ${label}${b.power != null ? ` (${b.power} Power each)` : ''}; this ship has ${working} working.`,
                value: working, expected: b.count, field: label, source: null, part: null, partIndex: null, rule: b.rule ? brief(b.rule, 240) : null });
        }
        if (at.length) {
            const slots = new Set(at);
            const wrong = mine.filter((p) => !slots.has(String(p.location ?? '').toLowerCase()));
            const listed = (list, separator) => [...list.slice(0, MAX_LISTED).map((x) => brief(x)),
                ...(list.length > MAX_LISTED ? [`and ${list.length - MAX_LISTED} more`] : [])].join(separator);
            const places = (none) => listed(wrong.map((p) => p.location || none), ', ');
            if (wrong.length) addTo({ kind: 'built_in', message: `${who}: ${label} belongs in the ${listed(at, ' / ')} slot${at.length > 1 ? 's' : ''}; fitted at ${places('—')}.`,
                value: places(''), expected: listed(at, ','), field: `${label} slot`, source: null, part: null, partIndex: null, rule: b.rule ? brief(b.rule, 240) : null });
        }
    }
    return out;
}

/** Space and Power: sums over the loadout (engine mechanism; the rules' Power adjustments come from shipModifiers). */
export function shipTotals(ship, powerAdjustments = [], facts = null) {
    let usedS = 0, usedP = 0, gen = 0, unknown = 0, idle = 0;
    const adjustments = [];
    const mods = (facts ?? ship.facts)?.componentModifiers ?? [];
    (ship.loadout ?? []).forEach((c, i) => {
        if (c.isHull || c.option) return;                     // an unchosen option costs nothing
        const add = { power_generated: 0, power: 0, space: 0 };
        for (const m of mods) {                               // `declare component_modifier` (R1): another component's numbers
            if (!(m.field in add)) continue;
            const hit = m.by === 'ref' ? c.ref === m.sel : String(c.type ?? c.role ?? '').toLowerCase() === String(m.sel).toLowerCase();
            if (!hit) continue;
            if (m.field === 'power_generated' && c.powerGenerated == null) continue;     // only a part that generates Power
            if (m.field === 'power' && (c.powerGenerated != null || c.power == null)) continue;
            add[m.field] += Number(m.value) || 0;
            adjustments.push({ index: i, field: m.field, delta: Number(m.value) || 0, source: m.source, rule: m.rule, text: m.text ?? null });
        }
        if (c.powerGenerated != null) gen += c.powerGenerated + add.power_generated;
        else if (c.power != null) usedP += c.power + add.power;
        if (c.space != null) usedS += c.space + add.space;
        if (c.space == null && c.power == null && c.powerGenerated == null) unknown += 1;
        if (c.drawsPower === false && c.power != null) idle += c.power;
    });
    let total = ship.powerTotal != null ? ship.powerTotal : (gen || ship.powerTotalPrinted) ?? null;
    if (total != null && powerAdjustments.length) total += powerAdjustments.reduce((a, x) => a + x.delta, 0);
    return {
        space_used: usedS, power_used: usedP, power_total: total,
        space_remaining: ship.spaceTotal != null ? ship.spaceTotal - usedS : null,
        power_remaining: total != null ? total - usedP : null,
        components_without_values: unknown, power_idle: idle,
        ...(adjustments.length ? { component_adjustments: adjustments } : {}),
    };
}

/**
 * -> { base, nominal, current, contributions, log }. `index` (from indexShipRules) may be passed in to reuse it
 * across ships. With a budget of `work`, see shipFacts.
 */
export function buildShip(registry, ship, { index = null, system = 'rt1', conditional = false, work = null } = {}) {
    const idx = index ?? indexShipRules(registry);
    const facts = ship.facts ?? shipFacts(registry, ship, { index: idx, system, work });
    const seen = [...(facts.toggles ?? [])];
    const stats = ship.hull?.stats ?? null;
    const base = { shields: null, morale: null, population: null };
    for (const k of BASE_STATS) base[k] = stats && typeof stats[k] === 'number' ? stats[k] : null;

    const ctx = new RollContext({ rng: noDice, ship, system, work, shipStats: base, shipContributions: [], shipFolded: false, part: null,
        collectConditional: conditional, facts, togglesSeen: seen });
    runCarried(idx.base, ship, ctx);                          // e.g. Morale and Crew Population start at 100
    // BASE contributions with no part are the base itself
    for (const c of ctx.shipContributions.splice(0)) {
        if ('set' in c) base[c.stat] = c.set;
        else if (base[c.stat] !== null) base[c.stat] += c.delta;
    }
    for (const part of ship.parts ?? []) {
        ctx.part = part;
        runEffects(idx.unbound, ctx);
        for (const ref of refsOf(part)) runEffects(idx.bound.get(ref) ?? [], ctx);
    }
    ctx.part = null;
    ctx.collectConditional = false;
    const contributions = ctx.shipContributions;
    const derived = (line) => {
        const d = new RollContext({ rng: noDice, ship, system, work, shipStats: { ...line }, shipContributions: [], shipFolded: true, part: null,
            shipCounted: line._counted ?? [], facts, togglesSeen: seen });
        runCarried(idx.derived, ship, d);
        return d.shipStats;
    };
    const out = {
        base,
        nominal: derived(fold(base, contributions, false)),
        current: derived(fold(base, contributions, true)),
        contributions,
        log: ctx.log,
    };
    const withFacts = ship.facts ? ship : { ...ship, facts };
    if (ship.modifierSources) Object.assign(out, shipModifiers(registry, withFacts, { index: idx, system, work }));
    if (ship.loadout) out.totals = shipTotals(ship, out.powerAdjustments ?? [], facts);
    out.findings = shipFindings(registry, ship, { index: idx, system, work, facts: ship.facts ? null : facts });
    if (!ship.facts) out.findings.push(...builtInFindings(ship, facts, work));
    if (isSpent(work)) out.findings.push({ kind: 'work_limit', limit: work.max });
    out.facts = facts;
    out.toggles = mergeToggles(seen, out.toggles ?? []);
    return out;
}
