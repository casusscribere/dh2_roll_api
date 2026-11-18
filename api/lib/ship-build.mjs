/**
 * ship_build — a voidship's stat line from its parts (RT voidships; refactor Phase 2).
 *
 * Rules-agnostic like engine.mjs: this file owns only the ORDER and the FOLD. What a hull, component, upgrade or
 * history does is DSL (`on ship_build.*`), loaded into a Registry like every other rule.
 *
 *   ship = {
 *     hull:  { stats: { speed, manoeuvrability, … } | null, hullClass },   // stats null: no stat block → those stay unknown
 *     parts: [{ name, refs: ["text:…", …], working, quality, variable, location }],
 *     situations: ["…"],        // conditional effects in force (situation("…"))
 *     houseRules: bool,         // ship.house_rules (DERIVED rules gate on it)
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

const BASE_STATS = ['speed', 'manoeuvrability', 'detection', 'armour', 'turrets', 'integrity'];

/** Index a registry's COMPONENTS effects by their `meta { ref }` (bound) — unbound ones run for every part. */
export function indexShipRules(registry) {
    const bound = new Map();
    const unbound = [];
    for (const e of registry.at(CHECKPOINTS.SHIP_COMPONENTS)) {
        if (e.ref) {
            if (!bound.has(e.ref)) bound.set(e.ref, []);
            bound.get(e.ref).push(e);
        } else unbound.push(e);
    }
    return { bound, unbound };
}

function runEffects(effects, ctx) {
    for (const eff of effects) {
        if (eff.when && !eff.when(ctx)) continue;
        eff.apply(ctx);
        ctx.log.push({ checkpoint: eff.checkpoint, effect: eff.id, part: ctx.part?.name ?? null });
    }
}

function fold(base, contributions, onlyWorking) {
    const s = { ...base };
    const counted = contributions.filter((c) => c.active || !onlyWorking);
    const provided = {};
    for (const c of counted) if ('set' in c) provided[c.stat] = Math.max(provided[c.stat] ?? -Infinity, c.set);
    Object.assign(s, provided);
    for (const c of counted) if ('delta' in c && s[c.stat] !== null && s[c.stat] !== undefined) s[c.stat] += c.delta;
    return s;
}

/**
 * -> { base, nominal, current, contributions, log }. `index` (from indexShipRules) may be passed in to reuse it
 * across ships.
 */
export function buildShip(registry, ship, { index = null } = {}) {
    const idx = index ?? indexShipRules(registry);
    const stats = ship.hull?.stats ?? null;
    const base = { shields: null, morale: null, population: null };
    for (const k of BASE_STATS) base[k] = stats && typeof stats[k] === 'number' ? stats[k] : null;

    const ctx = new RollContext({ ship, shipStats: base, shipContributions: [], shipFolded: false, part: null });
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
    const contributions = ctx.shipContributions;
    const derived = (line) => {
        const d = new RollContext({ ship, shipStats: { ...line }, shipContributions: [], shipFolded: true, part: null });
        runCheckpoint(registry, CHECKPOINTS.SHIP_DERIVED, d);
        return d.shipStats;
    };
    return {
        base,
        nominal: derived(fold(base, contributions, false)),
        current: derived(fold(base, contributions, true)),
        contributions,
        log: ctx.log,
    };
}
