/**
 * Typed modifiers (ship_build.MODIFIERS) — `modify <target> <value> …` and `note "…"`.
 *
 * `declare modifier "<label>" n …` names what it changes with free text, which only a reader can match. `modify`
 * names it with a typed target from fixed lists, so code can find "every +n to an Investigation test made aboard":
 *
 *   modify stat("manoeuvrability") +5
 *   when aboard then modify test("Investigation") +10 for crew
 *   modify action("silent_running") +15;  modify incoming(stat("detection")) -15
 *   when toggle("military_objective") then modify achievement("Military") +50
 *   modify loss("morale") -1 min 1
 *
 * Everything here is data-in, data-out and has no ship rule in it:
 *   - REGISTERS: the names a target, receiver or condition may use. Fixed ones live here (ship stats, attack fields,
 *     loss pools); the rest are declared in DSL (`register skill { "Investigation" }`) and checked at compile time,
 *     so a misspelt or mis-capitalised name is a compile error, not a rule that never fires.
 *   - STORED CONDITIONS: `aboard`, `in("warp")`, `toggle("id")`, `status("…")`, `below("morale", 70)`, `counter("…") >= 2`,
 *     `arc("prow")`, `within(5)` describe play, not the build. In a branch that only
 *     modifies, they are lifted out of `when` and stored on the entry (never tested while the ship is built).
 *   - evalCondition / selectModifiers: what a consumer (a sheet, a roll) uses to pick the entries that apply.
 */
import { DslError } from './tokenizer.mjs';
import { normName } from '../rules/_util.mjs';

/** The ship stats `stat("…")` may name (the stat line, the two crew pools, and the two budgets). */
export const SHIP_STATS = ['speed', 'manoeuvrability', 'detection', 'armour', 'turrets', 'integrity', 'shields', 'morale', 'population', 'power', 'space',
    'crew_rating', 'attack_craft_rating'];   // crew_rating in points (one level = 10); attack_craft_rating is a squadron's
/** What `attack("…")` may change on a ship weapon attack. */
export const ATTACK_FIELDS = ['bs', 'damage', 'range', 'hits', 'crit', 'strength'];
/** The pools `loss("…")` may name. */
export const LOSS_POOLS = ['morale', 'population', 'integrity'];
export const ARCS = ['prow', 'port', 'starboard', 'aft', 'dorsal', 'keel'];
/** The arcs another ship can be in: what `arc("…")` may ask. */
export const RELATION_ARCS = ['prow', 'port', 'starboard', 'aft'];

/** The registers DSL files declare: kind -> what an entry is. */
export const REGISTER_KINDS = {
    skill: 'a skill or characteristic a test() names',
    ship_action: 'a ship action an action() names',
    objective: 'an Endeavour objective type an achievement() names',
    circumstance: 'a circumstance an in() condition names',
    toggle: 'a switch a toggle() condition names',
    table: 'a rollable table a table() names',
    weapon_type: 'a ship weapon type an attack() may be limited to',
    loss_cause: 'a cause a loss() may be limited to',
    role: 'a crew role a `for role()` receiver names',
    counter: 'a number a ship keeps in play (`set counter`, counter())',
    status: 'a status a ship may have in play',
};
/** When a counter goes back to 0 (`register counter { "id" reset round }`); the first is the default. */
export const COUNTER_RESETS = ['never', 'round'];

/** target kind -> { min, max, how each argument is checked }. `fixed` = a list above; `register` = a DSL register. */
export const TARGET_KINDS = {
    stat: { min: 1, max: 1, args: [{ fixed: SHIP_STATS, what: 'ship stat' }] },
    test: { min: 1, max: 2, args: [{ register: 'skill' }, { free: 'a specialisation' }] },
    action: { min: 1, max: 1, args: [{ register: 'ship_action' }] },
    attack: { min: 1, max: 2, args: [{ fixed: ATTACK_FIELDS, what: 'attack field' }, { register: 'weapon_type' }] },
    achievement: { min: 1, max: 1, args: [{ register: 'objective' }] },
    loss: { min: 1, max: 2, args: [{ fixed: LOSS_POOLS, what: 'pool' }, { register: 'loss_cause' }] },
    table: { min: 1, max: 1, args: [{ register: 'table' }] },
};
/** receiver kind -> its argument: none, a register, or a number (a range in void units). */
export const RECEIVER_KINDS = { ship: null, crew: null, squadrons: null, role: { register: 'role' }, allies: { number: true }, enemies: { number: true },
    ships: { number: true, optional: true }, other_ships: { number: true, optional: true } };   // every ship (this one too) | every other ship; no range = the whole system

const DEFAULT_GROUP = { stat: 'Ship stats', test: 'Crew tests', action: 'Ship actions', attack: 'Weapon attacks', achievement: 'Achievement Points',
    loss: 'Losses', table: 'Rollable tables' };
const titled = (s) => String(s).replace(/_/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());

// ---- registers ------------------------------------------------------------------------------------------------------
/** Registers: kind -> Map(id -> { id, label, default?, reset? }); `reset` is a counter's. */
export class Registers {
    constructor() { this.kinds = new Map(Object.keys(REGISTER_KINDS).map((k) => [k, new Map()])); }
    /** Add the `register` declarations of a parsed Program (same id twice: the first label wins). */
    add(program) {
        for (const r of program?.registers ?? []) {
            const m = this.kinds.get(r.kind);
            for (const e of r.entries) if (!m.has(e.id)) m.set(e.id, { id: e.id, label: e.label ?? titled(e.id), ...(e.default !== undefined ? { default: e.default } : {}),
                ...(e.reset ? { reset: e.reset } : {}) });
        }
        return this;
    }
    get(kind, id) { return this.kinds.get(kind)?.get(id) ?? null; }
    /** Plain data, for a consumer: { skill: [{id, label}], … } (empty kinds left out). */
    toJSON() { return Object.fromEntries([...this.kinds].filter(([, m]) => m.size).map(([k, m]) => [k, [...m.values()]])); }
}

function near(id, names) {
    const k = String(id).toLowerCase().replace(/[^a-z0-9]/g, '');
    const hit = names.find((n) => n.toLowerCase().replace(/[^a-z0-9]/g, '') === k)
        ?? names.find((n) => n.toLowerCase().startsWith(k.slice(0, 4)) && Math.abs(n.length - String(id).length) <= 2);
    return hit ? ` Did you mean "${hit}"?` : '';
}
function checkFixed(value, list, what, where) {
    if (!list.includes(value)) throw new DslError(`Unknown ${what} "${value}" in ${where} (one of: ${list.join(', ')}).${near(value, list)}`, where.line, where.col);
}
/** `where` prints as the place in the text ("rule …") and carries its line and col. */
export function checkRegistered(registers, kind, id, where) {
    if (registers.get(kind, id)) return;
    const names = [...registers.kinds.get(kind).keys()];
    throw new DslError(`"${id}" is not a registered ${kind} in ${where} — ${names.length ? `known: ${names.slice(0, 12).join(', ')}${names.length > 12 ? ', …' : ''}.` : `no file declares any (add: register ${kind} { "${id}" }).`}${near(id, names)}`, where.line, where.col);
}
/** A `where` for messages: prints as `rule "Name"`, carries the position. */
const whereOf = (rule) => ({ line: rule.line, col: rule.col, toString: () => `rule "${rule.name}"` });

// ---- compile-time checks ----------------------------------------------------------------------------------------------
/** Check a typed target against the lists and registers. */
export function checkTarget(t, registers, where) {
    if (t.kind === 'incoming') return checkTarget(t.of, registers, where);
    const def = TARGET_KINDS[t.kind];
    t.args.forEach((a, i) => {
        const how = def.args[i];
        if (how.fixed) checkFixed(a, how.fixed, how.what, where);
        else if (how.register) checkRegistered(registers, how.register, a, where);
    });
}

/** Check one `modify` / `note` action of a rule; fills in register labels on the stored condition. */
export function checkTypedAction(a, registers, rule) {
    const where = whereOf(rule);
    if (a.action === 'note') return;
    checkTarget(a.target, registers, where);
    if (a.receiver?.kind === 'role') checkRegistered(registers, 'role', a.receiver.name, where);
    if (a.arc !== null && a.arc !== undefined) {
        checkFixed(a.arc, ARCS, 'arc', where);
        if (a.target.kind !== 'stat' && a.target.kind !== 'attack' && a.target.kind !== 'incoming') throw new DslError(`'arc' applies to stat() and attack() targets in ${where}`, where.line, where.col);
    }
    if (a.min !== null && a.min !== undefined && a.target.kind !== 'loss') throw new DslError(`'min' applies to loss() targets in ${where}`, where.line, where.col);
}

const PLAY_FACTS = new Set(['aboard']);
const PLAY_CALLS = new Set(['in', 'undamaged', 'status', 'below', 'arc', 'within']);
const isCounter = (n) => n.type === 'Call' && !n.scope && n.name === 'counter';
const isPlayAtom = (n) => (n.type === 'Identifier' && !n.scope && PLAY_FACTS.has(n.name))
    || (n.type === 'Call' && !n.scope && PLAY_CALLS.has(n.name))
    || (n.type === 'Call' && !n.scope && n.name === 'toggle' && n.args.length === 1)
    || (n.type === 'Comparison' && isCounter(n.left) && classify(n.right) === 'build');
/** 'play' (only play conditions), 'build' (none) or 'mixed'. */
function classify(n) {
    if (!n || typeof n !== 'object') return 'build';
    if (isPlayAtom(n)) return 'play';
    if (isCounter(n)) return 'mixed';                                   // a counter is a number: only its comparison is a condition
    const kids = n.type === 'Logical' ? [n.left, n.right] : n.type === 'Unary' ? [n.operand]
        : n.type === 'Comparison' || n.type === 'Binary' ? [n.left, n.right] : n.type === 'Call' ? n.args : [];
    const kinds = new Set(kids.map(classify));
    if (kinds.has('mixed') || kinds.size > 1) return 'mixed';
    if (kinds.has('play')) return (n.type === 'Logical' || (n.type === 'Unary' && n.op === 'not')) ? 'play' : 'mixed';
    return 'build';
}
/** The value of a number written in the text, else null. */
const plainNumber = (n) => (n?.type === 'Number' ? n.value : null);
function toCondition(n, registers, where) {
    const refuse = (message) => { throw new DslError(`${message} in ${where}`, where.line, where.col); };
    if (n.type === 'Logical') {
        const key = n.op === 'and' ? 'all' : 'any';
        const parts = [toCondition(n.left, registers, where), toCondition(n.right, registers, where)].flatMap((c) => (c[key] ? c[key] : [c]));
        return { [key]: parts };
    }
    if (n.type === 'Unary') return { not: toCondition(n.operand, registers, where) };
    if (n.type === 'Identifier') return { is: n.name };
    const call = n.type === 'Comparison' ? n.left : n;
    const arg = call.args[0];
    if (call.name === 'within') {
        const range = plainNumber(arg);
        if (call.args.length !== 1 || range === null) refuse('within() takes a number (void units)');
        return { within: range };
    }
    if (call.name === 'below') {
        const limit = plainNumber(call.args[1]);
        if (call.args.length !== 2 || arg.type !== 'String' || limit === null) refuse('below() takes a pool and a number');
        checkFixed(arg.value, LOSS_POOLS, 'pool', where);
        return { below: arg.value, n: limit };
    }
    if (call.args.length !== 1 || arg?.type !== 'String') refuse(`${call.name}() takes one quoted name`);
    if (call.name === 'counter') {
        const value = plainNumber(n.right);
        if (value === null) refuse('counter() is compared with a plain number');
        checkRegistered(registers, 'counter', arg.value, where);
        return { counter: arg.value, op: n.op, n: value };
    }
    if (n.name === 'status') {
        checkRegistered(registers, 'status', arg.value, where);
        return { status: arg.value };
    }
    if (n.name === 'arc') {
        checkFixed(arg.value, RELATION_ARCS, 'arc', where);
        return { arc: arg.value };
    }
    if (n.name === 'undamaged') return { undamaged: arg.value.trim().toLowerCase(), label: `The ${titled(arg.value.trim())} is not Damaged` };
    if (n.name === 'in') {
        checkRegistered(registers, 'circumstance', arg.value, where);
        return { in: arg.value, label: registers.get('circumstance', arg.value).label };
    }
    checkRegistered(registers, 'toggle', arg.value, where);
    const t = registers.get('toggle', arg.value);
    return { toggle: arg.value, label: t.label, default: !!t.default };
}

/**
 * Split a branch's `when` for a branch that only modifies: the play conditions joined by `and` at the top level are
 * lifted into a stored condition; the rest stays a build-time test. -> { when, condition } (either may be null).
 * A play condition joined to a build-time fact by `or`, or compared with something, cannot be split: an error.
 */
export function liftConditions(when, registers, rule) {
    if (!when) return { when: null, condition: null };
    const where = whereOf(rule);
    const terms = [];
    (function flat(n) { if (n.type === 'Logical' && n.op === 'and') { flat(n.left); flat(n.right); } else terms.push(n); })(when);
    const build = [], play = [];
    for (const t of terms) {
        const c = classify(t);
        if (c === 'mixed') throw new DslError(`A condition about play (aboard, in(), toggle(), undamaged(), status(), below(), arc(), within()) can only be joined to build-time facts with 'and' in ${where}; a counter is asked as counter("name") >= n`, where.line, where.col);
        (c === 'play' ? play : build).push(t);
    }
    const stored = play.map((t) => toCondition(t, registers, where));
    return {
        when: build.length ? build.reduce((l, r) => ({ type: 'Logical', op: 'and', left: l, right: r })) : null,
        condition: stored.length === 0 ? null : stored.length === 1 ? stored[0] : { all: stored.flatMap((c) => (c.all ? c.all : [c])) },
    };
}
/** Does this `when` use a play condition at all? (for a pointed error where they are not allowed) */
export const usesPlayConditions = (when) => classify(when) !== 'build';

// ---- labels (what the modifier list prints) -----------------------------------------------------------------------------
/** The printed name of a typed target: "Investigation tests", "Detection against this ship", … */
export function targetLabel(t, registers = null) {
    const lab = (kind, id) => registers?.get(kind, id)?.label ?? titled(id);
    const [a, b] = t.args ?? [];
    switch (t.kind) {
        case 'stat': return titled(a);
        case 'test': return `${lab('skill', a)}${b ? ` (${b})` : ''} tests`;
        case 'action': return lab('ship_action', a);
        case 'attack': return `${b ? `${lab('weapon_type', b)} ` : 'Ship weapon '}${{ bs: 'Ballistic Skill', damage: 'damage', range: 'range', hits: 'hits', crit: 'Critical Hit result', strength: 'Strength' }[a]}`;
        case 'achievement': return `${lab('objective', a)} Achievement Points`;
        case 'loss': return `${{ morale: 'Morale damage', population: 'Crew Population losses', integrity: 'Hull Integrity damage' }[a]}${b ? ` (${lab('loss_cause', b)})` : ''}`;
        case 'table': return `${lab('table', a)} rolls`;
        case 'incoming': return `${targetLabel(t.of, registers)} against this ship`;
        default: return String(t.kind);
    }
}
const RECEIVER_LABEL = { crew: 'the crew', squadrons: 'its squadrons', allies: 'allied ships', enemies: 'enemy ships', ships: 'all ships', other_ships: 'all other ships' };
const AURA = new Set(['allies', 'enemies', 'ships', 'other_ships']);
/** The single conditions of a stored condition, in order, each with whether it is negated. */
const signedAtoms = (c, negated = false) => {
    if (!c) return [];
    if (c.all || c.any) return (c.all ?? c.any).flatMap((x) => signedAtoms(x, negated));
    return c.not ? signedAtoms(c.not, !negated) : [{ atom: c, negated }];
};
/** The single conditions of a stored condition, in order. */
export const conditionAtoms = (c) => signedAtoms(c).map((x) => x.atom);

/** The printed name of a single stored condition. */
function gateLabel(x, registers) {
    const lab = (kind, id) => registers?.get(kind, id)?.label ?? id;
    if (x.is) return titled(x.is);
    if (x.status) return lab('status', x.status);
    if (x.below) return `${titled(x.below)} ${x.n} or less`;
    if (x.counter) return `${lab('counter', x.counter)} ${x.op} ${x.n}`;
    if (x.arc) return `${titled(x.arc)} arc`;
    if (x.within !== undefined) return `Within ${x.within} void units`;
    return x.label;
}

/**
 * The modifier-list item a `modify` produces (run time, ship_build.MODIFIERS). Carries the typed fields
 * (target, for, when, dice, per) and the older display fields (group, core, gate, toggle, receivers, against, action)
 * so a consumer written for `declare modifier` lists it unchanged.
 */
export function typedItem(a, { delta, min = null, registers = null }) {
    const t = a.target, inner = t.kind === 'incoming' ? t.of : t;
    const target = t.kind === 'incoming' ? { kind: 'incoming', of: plainTarget(t.of) } : plainTarget(t);
    const atoms = signedAtoms(a.condition);
    const printed = (list) => list.map(({ atom, negated }) => `${negated ? 'not ' : ''}${gateLabel(atom, registers)}`);
    const gates = printed(atoms.filter((x) => !x.atom.toggle));
    const toggles = printed(atoms.filter((x) => x.atom.toggle));
    const recv = a.receiver && a.receiver.kind !== 'ship' ? a.receiver : null;
    return {
        target: a.label ?? targetLabel(t, registers), delta, set: null, text: a.text ?? null,
        core: t.kind === 'stat' && !recv ? t.args[0] : null,   // another receiver's stat is never tallied into this ship's
        group: a.group ?? (t.kind === 'incoming' ? 'Against this ship' : recv && AURA.has(recv.kind) ? 'Auras' : DEFAULT_GROUP[inner.kind]),
        ...(a.arc ? { arc: a.arc } : {}),
        ...(min !== null ? { min } : {}),
        ...(t.kind === 'incoming' ? { against: true } : {}),
        ...(inner.kind === 'action' ? { action: targetLabel(inner, registers) } : {}),
        ...(gates.length ? { gate: gates.join(', ') } : {}),
        ...(toggles.length ? { toggle: toggles.join(', ') } : {}),
        ...(recv ? { receivers: recv.kind === 'role' ? (registers?.get('role', recv.name)?.label ?? titled(recv.name)) : RECEIVER_LABEL[recv.kind] } : {}),
        ...(recv?.range !== undefined ? { range: recv.range } : {}),
        typed: { target, for: recv ? { ...recv } : { kind: 'ship' }, ...(a.condition ? { when: a.condition } : {}),
            ...(a.dice ? { dice: { ...a.dice } } : {}), ...(a.per ? { per: a.per } : {}) },
    };
}
const plainTarget = (t) => ({ kind: t.kind, name: t.args[0], ...(t.args[1] !== undefined ? { [SECOND_ARG[t.kind]]: t.args[1] } : {}) });
const SECOND_ARG = { test: 'spec', attack: 'weapon', loss: 'cause' };

// ---- play: which entries apply -------------------------------------------------------------------------------------------
const COMPARE = {
    '==': (a, b) => a === b, '!=': (a, b) => a !== b, '>': (a, b) => a > b, '<': (a, b) => a < b, '>=': (a, b) => a >= b, '<=': (a, b) => a <= b,
};
/** `test(value)` for a number, null for anything else: an unknown number decides nothing. */
const ifNumber = (value, test) => (Number.isFinite(value) ? test(value) : null);
/**
 * A stored condition against the state of play -> true | false | null (null: the state does not say).
 * state = { aboard: bool, circumstances: ["warp", …], toggles: { id: bool }, damaged: ["bridge", …],
 *           statuses: [{ name } | "name", …], pools: { morale: { cur } }, counters: { id: n }, arc: "prow", distance: void units };
 * a toggle left unset reads its default, a counter left unset is 0. `damaged` lists the component types (or names) that are
 * Damaged, lower case. A status matches by its whole name (case, spaces, `-` and `_` ignored). A field that is absent or null is
 * not known: `arc` and `distance` are null when no relation to another ship is declared.
 */
export function evalCondition(c, state = {}) {
    if (!c) return true;
    if (c.all) { let out = true; for (const x of c.all) { const v = evalCondition(x, state); if (v === false) return false; if (v === null) out = null; } return out; }
    if (c.any) { let out = false; for (const x of c.any) { const v = evalCondition(x, state); if (v === true) return true; if (v === null) out = null; } return out; }
    if (c.not) { const v = evalCondition(c.not, state); return v === null ? null : !v; }
    if (c.is) return typeof state[c.is] === 'boolean' ? state[c.is] : null;
    if (c.in) return Array.isArray(state.circumstances) ? state.circumstances.includes(c.in) : null;
    if (c.undamaged) return Array.isArray(state.damaged) ? !state.damaged.some((d) => String(d).trim().toLowerCase() === c.undamaged) : null;
    if (c.toggle) { const v = state.toggles?.[c.toggle] ?? state.toggles?.[c.label]; return typeof v === 'boolean' ? v : !!c.default; }
    if (c.status) return Array.isArray(state.statuses) ? state.statuses.some((s) => normName(s?.name ?? s) === normName(c.status)) : null;
    if (c.below) return ifNumber(state.pools?.[c.below]?.cur, (cur) => cur <= c.n);
    if (c.counter) return state.counters ? ifNumber(Object.hasOwn(state.counters, c.counter) ? state.counters[c.counter] : 0, (v) => COMPARE[c.op](v, c.n)) : null;
    if (c.arc) return typeof state.arc === 'string' ? state.arc === c.arc : null;
    if (c.within !== undefined) return ifNumber(state.distance, (d) => d <= c.within);
    return null;
}

const sameTarget = (have, want) => have.kind === want.kind && have.name === want.name
    && (have.spec === undefined || have.spec === want.spec)             // an entry with no specialisation covers them all
    && (have.weapon === undefined || have.weapon === want.weapon)
    && (have.cause === undefined || have.cause === want.cause);

/**
 * The typed entries that apply to one number.
 *   modifiers: a ship's modifier list (buildShip(...).modifiers) or its flat `parsed` items
 *   query: { kind, name, spec?, weapon?, cause?, incoming?: bool, arc?, receiver?: "ship" | "crew" | "squadrons" | "allies" | "enemies" | "ships" | "other_ships" | { role } }
 *   state: see evalCondition; its distance also decides whether a receiver with a range (allies(10)) is reached
 * -> { entries, total, dice: [{count, sides, bonus}], min }   (min: the highest minimum the entries state, or null)
 * Entries whose condition the state leaves undecided are returned apart, as `undecided`, and never counted.
 */
export function selectModifiers(modifiers, query, state = {}) {
    const flat = (modifiers ?? []).flatMap((m) => (Array.isArray(m?.parsed) ? m.parsed.map((p) => ({ ...p, source: m.source ?? null, text: m.text ?? null })) : [m]));
    const want = { kind: query.kind, name: query.name, spec: query.spec, weapon: query.weapon, cause: query.cause };
    const recv = typeof query.receiver === 'object' && query.receiver ? { kind: 'role', name: query.receiver.role } : { kind: query.receiver ?? 'ship' };
    const entries = [], undecided = [];
    for (const p of flat) {
        const t = p?.typed;
        if (!t) continue;
        const incoming = t.target.kind === 'incoming';
        if (incoming !== !!query.incoming) continue;
        if (!sameTarget(incoming ? t.target.of : t.target, want)) continue;
        if (t.for.kind !== recv.kind || (recv.kind === 'role' && t.for.name !== recv.name)) continue;
        if (t.for.range !== undefined && typeof state.distance === 'number' && state.distance > t.for.range) continue;
        if (p.arc && query.arc && p.arc !== query.arc) continue;
        const v = evalCondition(t.when, state);
        if (v === true) entries.push(p);
        else if (v === null) undecided.push(p);
    }
    const mins = entries.map((p) => p.min).filter((x) => typeof x === 'number');
    return {
        entries, undecided,
        total: entries.reduce((a, p) => a + (t_(p).dice ? 0 : Number(p.delta) || 0), 0),
        dice: entries.filter((p) => t_(p).dice).map((p) => t_(p).dice),
        min: mins.length ? Math.max(...mins) : null,
    };
}
const t_ = (p) => p.typed;
