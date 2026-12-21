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
 *     // optional, for the modifier list, the checks and the totals:
 *     source, category, hull: { …, name, label, capacity: {prow: n, …} | null, capacityPrinted },
 *     modifierSources: [{ name, refs, kind: "component" | "card" | "printed" | "other", fromComponent, firstOnly, text }],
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
import { CHECKPOINTS, runCheckpoint } from './pipeline.mjs';
import { RollContext } from './context.mjs';
import { policyFor } from './policies.mjs';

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
    return { bound: c.bound, unbound: c.unbound, modifiers: one(CHECKPOINTS.SHIP_MODIFIERS), validate: one(CHECKPOINTS.SHIP_VALIDATE) };
}

function runEffects(effects, ctx) {
    for (const eff of effects) {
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
    return s;
}

/** The clauses a `declare modifier` may carry (GM 2026-12-21), copied onto each modifier-list entry. */
export const MODIFIER_META = ['group', 'arc', 'min', 'action', 'gate', 'toggle', 'trigger', 'receivers', 'component', 'range', 'duration', 'against', 'shown'];

/** An entry that applies only in some situation (an action, a circumstance, a toggle, a trigger, other ships, tests
 *  against this ship, a component, or shown-only): listed, never added to the always-on stat tally. An arc does not
 *  make it situational. */
export const isSituational = (m) => !!(m.action || m.gate || m.toggle || m.trigger || m.receivers || m.against || m.component || m.shown);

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

/** The modifier list: each source's rules declare entries; a whole-text source (firstOnly) is one entry. */
export function shipModifiers(registry, ship, { index = null, system = 'rt1' } = {}) {
    const idx = (index ?? indexShipRules(registry)).modifiers;
    const policy = policyFor(system).ship;
    const list = [];
    for (const src of ship.modifierSources ?? []) {
        const ctx = new RollContext({ ship, system, part: src, declaredModifiers: [] });
        runEffects(idx.unbound, ctx);
        for (const ref of src.refs ?? []) runEffects(idx.bound.get(ref) ?? [], ctx);
        const items = ctx.declaredModifiers;
        const entry = (text, its) => ({ text, parsed: its.map((x) => ({ stat: x.target, delta: x.delta, core: x.core, ...(x.set !== null ? { set: x.set } : {}),
                ...Object.fromEntries(MODIFIER_META.filter((k) => x[k] !== undefined && x[k] !== null).map((k) => [k, x[k]])) })),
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
    return { modifiers: list, tally, powerAdjustments };
}

/** The checks (ship_build.VALIDATE): bound rules per part, then the ship-level rules once -> findings. */
export function shipFindings(registry, ship, { index = null, system = 'rt1' } = {}) {
    const idx = (index ?? indexShipRules(registry)).validate;
    const ctx = new RollContext({ ship, system, part: null, findings: [] });
    (ship.parts ?? []).forEach((part, i) => {
        ctx.part = { ...part, index: part.index ?? i };
        for (const ref of part.refs ?? []) runEffects(idx.bound.get(ref) ?? [], ctx);
    });
    ctx.part = null;
    runEffects(idx.unbound, ctx);
    return ctx.findings;
}

/** Space and Power: sums over the loadout (engine mechanism; the rules' Power adjustments come from shipModifiers). */
export function shipTotals(ship, powerAdjustments = []) {
    let usedS = 0, usedP = 0, gen = 0, unknown = 0, idle = 0;
    for (const c of ship.loadout ?? []) {
        if (c.isHull || c.option) continue;                  // an unchosen option costs nothing
        if (c.powerGenerated != null) gen += c.powerGenerated;
        else if (c.power != null) usedP += c.power;
        if (c.space != null) usedS += c.space;
        if (c.space == null && c.power == null && c.powerGenerated == null) unknown += 1;
        if (c.drawsPower === false && c.power != null) idle += c.power;
    }
    let total = ship.powerTotal != null ? ship.powerTotal : (gen || ship.powerTotalPrinted) ?? null;
    if (total != null && powerAdjustments.length) total += powerAdjustments.reduce((a, x) => a + x.delta, 0);
    return {
        space_used: usedS, power_used: usedP, power_total: total,
        space_remaining: ship.spaceTotal != null ? ship.spaceTotal - usedS : null,
        power_remaining: total != null ? total - usedP : null,
        components_without_values: unknown, power_idle: idle,
    };
}

/**
 * -> { base, nominal, current, contributions, log }. `index` (from indexShipRules) may be passed in to reuse it
 * across ships.
 */
export function buildShip(registry, ship, { index = null, system = 'rt1', conditional = false } = {}) {
    const idx = index ?? indexShipRules(registry);
    const stats = ship.hull?.stats ?? null;
    const base = { shields: null, morale: null, population: null };
    for (const k of BASE_STATS) base[k] = stats && typeof stats[k] === 'number' ? stats[k] : null;

    const ctx = new RollContext({ ship, system, shipStats: base, shipContributions: [], shipFolded: false, part: null,
        collectConditional: conditional });
    runCheckpoint(registry, CHECKPOINTS.SHIP_BASE, ctx);      // e.g. Morale and Crew Population start at 100
    // BASE contributions with no part are the base itself
    for (const c of ctx.shipContributions.splice(0)) {
        if ('set' in c) base[c.stat] = c.set;
        else if (base[c.stat] !== null) base[c.stat] += c.delta;
    }
    for (const part of ship.parts ?? []) {
        ctx.part = part;
        runEffects(idx.unbound, ctx);
        for (const ref of part.refs ?? []) runEffects(idx.bound.get(ref) ?? [], ctx);
    }
    ctx.part = null;
    ctx.collectConditional = false;
    const contributions = ctx.shipContributions;
    const derived = (line) => {
        const d = new RollContext({ ship, system, shipStats: { ...line }, shipContributions: [], shipFolded: true, part: null });
        runCheckpoint(registry, CHECKPOINTS.SHIP_DERIVED, d);
        return d.shipStats;
    };
    const out = {
        base,
        nominal: derived(fold(base, contributions, false)),
        current: derived(fold(base, contributions, true)),
        contributions,
        log: ctx.log,
    };
    if (ship.modifierSources) Object.assign(out, shipModifiers(registry, ship, { index: idx, system }));
    if (ship.loadout) out.totals = shipTotals(ship, out.powerAdjustments ?? []);
    out.findings = shipFindings(registry, ship, { index: idx, system });
    return out;
}
