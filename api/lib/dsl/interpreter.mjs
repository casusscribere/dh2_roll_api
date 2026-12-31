/**
 * DH2 Trait DSL — interpreter.
 *
 * Evaluates a parsed AST against a RollContext. Safety is the whole point:
 * predicates/expressions are walked over a WHITELISTED fact + function table —
 * there is no `eval`, no `Function`, and no access to context properties beyond
 * what FACTS/FUNCTIONS expose. User-supplied rule text therefore cannot reach
 * arbitrary state or code.
 *
 * The fact table is the single seam that maps DSL names onto the engine's
 * context shape; growing the vocabulary means adding an entry here (and nothing
 * in the engine changes).
 */
import { d } from '../dice.mjs';
import { qualityLevel } from '../rules/_util.mjs';
import { DslError } from './tokenizer.mjs';
import {
    FLAT_FACTS, FLAT_FUNCTIONS, SCOPED_FACTS, SCOPED_FUNCTIONS, SCOPE_NAMES, nameOf,
    SLOT_DEFS, FLAG_DEFS, SHIP_ACTIONS, emptyShipFacts, shipInstead, verbOf,
} from './vocabulary.mjs';

/** Read-only facts (unscoped + legacy aliases) — DERIVED from vocabulary.mjs
 *  (Stage 2, single source). The scoped tables back `target.tb`-style paths. */
export const FACTS = FLAT_FACTS;
/** Whitelisted functions — derived from vocabulary.mjs. */
export const FUNCTIONS = FLAT_FUNCTIONS;

/** Resolve a possibly-scoped fact getter, or throw. */
const factGetter = (scope, name) => {
    const get = scope ? SCOPED_FACTS[scope]?.[name] : FACTS[name];
    if (!get) {
        throw new DslError(scope
            ? `Unknown fact '${scope}.${name}'${SCOPE_NAMES.includes(scope) ? '' : ` (unknown scope '${scope}')`}`
            : `Unknown fact '${name}'`, 0, 0);
    }
    return get;
};
/** Resolve a possibly-scoped function, or throw. */
const fnGetter = (scope, name) => {
    const fn = scope ? SCOPED_FUNCTIONS[scope]?.[name] : FUNCTIONS[name];
    if (!fn) {
        throw new DslError(scope
            ? `Unknown function '${scope}.${name}()'${SCOPE_NAMES.includes(scope) ? '' : ` (unknown scope '${scope}')`}`
            : `Unknown function '${name}()'`, 0, 0);
    }
    return fn;
};

/** Evaluate any predicate/expression node against the context. */
export function evalNode(node, ctx) {
    switch (node.type) {
        case 'Number':
        case 'String':
        case 'Boolean':
            return node.value;
        case 'Dice': {
            let sum = 0;
            for (let k = 0; k < node.count; k++) sum += d(node.sides, ctx.rng, ctx.rollLabel ?? 'dsl');
            return sum;
        }
        case 'Param':                                      // a keyword's parameter: the number its carrier supplies
            return ctx.params?.[node.name] ?? 0;
        case 'Identifier':
            return factGetter(node.scope ?? null, node.name)(ctx);
        case 'Call':
            return fnGetter(node.scope ?? null, node.name)(ctx, node.args.map((a) => evalNode(a, ctx)));
        case 'Unary':
            return node.op === 'neg' ? -evalNode(node.operand, ctx) : !evalNode(node.operand, ctx);
        case 'Logical':
            return node.op === 'and'
                ? Boolean(evalNode(node.left, ctx)) && Boolean(evalNode(node.right, ctx))
                : Boolean(evalNode(node.left, ctx)) || Boolean(evalNode(node.right, ctx));
        case 'Comparison': {
            const l = evalNode(node.left, ctx);
            const r = evalNode(node.right, ctx);
            switch (node.op) {
                case '==': return l === r;
                case '!=': return l !== r;
                case '>':  return l > r;
                case '<':  return l < r;
                case '>=': return l >= r;
                case '<=': return l <= r;
            }
            break;
        }
        case 'Binary': {
            const l = evalNode(node.left, ctx);
            const r = evalNode(node.right, ctx);
            switch (node.op) {
                case '+': return l + r;
                case '-': return l - r;
                case '*': return l * r;
                // Integer semantics (Stage 3): division rounds UP — the DH2
                // global rounding rule (p.18). Use floor(a / b) for the rare
                // round-down case; half(n) is ceil(n/2).
                case '/': return Math.ceil(l / r);
            }
            break;
        }
    }
    throw new DslError(`Cannot evaluate node '${node.type}'`, 0, 0);
}

const evalOrNull = (node, ctx) => (node != null ? evalNode(node, ctx) : null);
/** The variables of an apply_status (or of a require_test's on-fail condition), evaluated. */
const statusFields = (a, ctx) => ({
    name: a.name, value: evalOrNull(a.value, ctx), duration: evalOrNull(a.duration, ctx), location: evalOrNull(a.location, ctx),
});
/** The fields of a require_test, evaluated: the on-fail condition's variables too (Flame → On Fire with a duration), so
 *  the consumer only attaches them. */
const testFields = (a, ctx) => ({
    characteristic: a.characteristic,
    value: evalNode(a.value, ctx),
    onFail: a.onFail,
    onFailRollTable: a.onFailRollTable ?? null,
    onFailApply: a.onFailApply ? statusFields(a.onFailApply, ctx) : null,
    // LAZY: dice roll only if the test actually fails (Toxified's 1d10)
    onFailDamage: a.onFailDamage ? () => evalNode(a.onFailDamage, ctx) : null,
    // a PASSED test negates the hit entirely (Spray, p.149)
    avoidsHit: !!a.avoidsHit,
    // actions a PASSED test runs, as data: the consumer that resolves the test runs them
    onPass: a.onPass ?? [],
});

/** The effect record of a verb that changes a ship in play, its expressions evaluated: what the kernel applies. The
 *  status, table and test records carry the fields their verbs parse (a table's `value` is the roll's modifier). */
function effectRecord(a, ctx) {
    switch (a.action) {
        case 'lose': return { kind: 'lose', pool: a.pool, amount: evalNode(a.value, ctx), cause: a.cause ?? null };
        case 'restore': return { kind: 'restore', pool: a.pool, amount: evalNode(a.value, ctx) };
        case 'component': return { kind: 'component', selector: { ...a.selector }, ...(a.state ? { state: a.state } : { flag: a.flag, on: a.on }) };
        case 'set_counter': return { kind: 'counter', name: a.name, op: a.op, value: evalNode(a.value, ctx) };
        case 'apply_status': return { kind: 'status', ...statusFields(a, ctx), reason: a.reason ?? null };
        case 'clear_status': return { kind: 'clear_status', name: a.name };
        case 'roll_on': return { kind: 'table', table: a.table, value: evalOrNull(a.value, ctx) ?? 0, area: evalOrNull(a.area, ctx), row: a.row ?? null };
        case 'require_test': return { kind: 'test', ...testFields(a, ctx) };
        default: throw new DslError(`'${a.action}' is not an effect`, 0, 0);
    }
}
/** Verbs older than the kernel: they raise an effect record only when a kernel runs the rule (ctx.kernel). */
const KERNEL_VERBS = new Set(['apply_status', 'clear_status', 'roll_on', 'require_test']);

/** Apply one action node's mutation to the context. `meta.penKey` names the
 *  penetration-modifier slot for `set pen += …` (defaults from the rule name). */
export function applyAction(action, ctx, meta = {}) {
    // label any dice rolled while evaluating this action's value (corrode, scatter
    // base, bonus dice) so the debug roll trace can name them.
    ctx.rollLabel = meta.ruleName ?? action.name ?? action.action;
    if (ctx.kernel && !SHIP_ACTIONS.has(action.action)) {        // a rule written for a character: said, not run
        const instead = shipInstead(action);
        ctx.findings.push({ kind: 'unsupported_action', actor: ctx.actorKey, action: verbOf(action), rule: meta.ruleName ?? null, ...(instead ? { instead } : {}) });
        return;
    }
    if (ctx.kernel && KERNEL_VERBS.has(action.action)) { ctx.raised.push(effectRecord(action, ctx)); return; }
    switch (action.action) {
        case 'add_modifier':
        case 'set_modifier':
            ctx.modifiers[action.name] = evalNode(action.value, ctx);
            break;
        case 'cancel_modifier':
            delete ctx.modifiers[action.name];
            break;
        case 'set_slot': {
            // Generic Stage-3 mutation over the registered SLOT table
            // (vocabulary.mjs). All the old set-verbs (set pen, add_die,
            // reduce_unnatural_toughness, …) parse to this one case.
            const slot = SLOT_DEFS[action.slot];
            if (!slot) throw new DslError(`Unknown slot '${action.slot}'`, 0, 0);
            slot.apply(ctx, action.op ?? '=', evalNode(action.value, ctx), meta);
            break;
        }
        case 'set_flag': {
            // Generic boolean state over the registered FLAG table.
            const flag = FLAG_DEFS[action.flag];
            if (!flag) throw new DslError(`Unknown flag '${action.flag}'`, 0, 0);
            flag.apply(ctx);
            break;
        }
        // --- a ship in play: one effect record each, applied by the kernel
        case 'lose':
        case 'restore':
        case 'component':
        case 'set_counter':
            (ctx.raised ??= []).push(effectRecord(action, ctx));
            break;
        // --- intercepts (ship_change.BEFORE only, checked at load): what happens to the change in hand
        case 'cancel_change':
            ctx.change.cancelled = true;
            break;
        case 'reduce_change':
            (ctx.change.reductions ??= []).push({ by: evalNode(action.value, ctx), min: evalOrNull(action.min, ctx) });
            break;
        case 'set_change':
            ctx.change.set = evalNode(action.value, ctx);
            break;
        case 'replace_change':
            ctx.change.replacement = effectRecord(action.effect, ctx);
            break;
        case 'multiply_hits':
            ctx.additionalHits = (ctx.additionalHits || 0) * evalNode(action.value, ctx);
            break;
        case 'floor_die': {
            const n = evalNode(action.value, ctx);
            ctx.proven = n;
            ctx.dieTransforms.push((v) => (v < n ? n : v));
            break;
        }
        case 'cap_die': {
            const n = evalNode(action.value, ctx);
            ctx.primitive = n;
            ctx.dieTransforms.push((v) => (v > n ? n : v));
            break;
        }
        case 'emit':
            ctx.effects.push({ name: action.name, effect: action.text ?? '' });
            break;
        case 'suppress':
            // suppress another rule by name for the rest of this checkpoint run
            // (e.g. Overheats suppressing the baseline Jam mechanic). runCheckpoint
            // skips any effect whose name is in ctx.suppressed.
            (ctx.suppressed ??= new Set()).add(action.name);
            break;
        case 'bump_quality': {
            // increase an existing weapon quality's rating in place (e.g. Maximal
            // raising Blast (3) → Blast (5)). No-op if the weapon lacks it.
            // Canonical form is { name, level } (Stage 1); tolerate raw strings.
            const by = evalNode(action.value, ctx);
            const list = ctx.qualities ?? [];
            const idx = list.findIndex((q) => nameOf(q).toLowerCase().startsWith(String(action.name).toLowerCase()));
            if (idx >= 0) {
                const cur = qualityLevel([list[idx]], action.name, 0);
                // replace with a fresh array — never mutate the caller's weapon.qualities
                ctx.qualities = list.map((q, i) => (i === idx ? { name: action.name, level: cur + by } : q));
                // named after the bumped quality (not the rule) so it doesn't read
                // as a duplicate of the rule's own note (e.g. "Blast ↑", not "Maximal")
                (ctx.effects ??= []).push({ name: `${action.name} ↑`, effect: `${action.name} (${cur}) → (${cur + by})` });
            }
            break;
        }
        case 'add_quality': {
            // add a weapon quality this shot (e.g. Maximal granting Recharge).
            // Fresh array — never mutate the caller's weapon.qualities. No-op if present.
            const list = ctx.qualities ?? [];
            if (!list.some((q) => nameOf(q).toLowerCase().startsWith(String(action.name).toLowerCase()))) {
                ctx.qualities = [...list, { name: action.name, level: null }];
            }
            break;
        }
        case 'require_test': {
            // declare a test the target must pass, or suffer `onFail`; on failure,
            // optionally roll a roll_table (onFailRollTable) or apply a Condition
            // (onFailApply, e.g. Flame → On Fire).
            const { value, ...fields } = testFields(action, ctx);
            ctx.targetEffects.tests.push({ source: meta.ruleName ?? meta.penKey, ...fields, modifier: value });
            break;
        }
        case 'declare_damage':
            // direct damage declared against the actor (Phase 4 — upkeep ticks,
            // e.g. On Fire's 1d10 per round). Resolved dice roll NOW (the rule
            // already decided it applies); the consumer records/applies it.
            (ctx.declaredDamage ??= []).push({
                source: meta.ruleName ?? meta.penKey,
                amount: evalNode(action.value, ctx),
                reason: action.reason ?? null,
            });
            break;
        case 'declare_smoke':
            // a smokescreen at the impact/scatter point (Smoke (X), p.149):
            // radius in metres + duration in rounds, resolved now.
            (ctx.smokeScreens ??= []).push({
                source: meta.ruleName ?? meta.penKey,
                radius: evalNode(action.radius, ctx),
                duration: action.duration != null ? evalNode(action.duration, ctx) : null,
            });
            break;
        case 'declare_finding':
            // a check the ship fails (ship_build.VALIDATE); the consumer overlays the GM's decision on it
            (ctx.findings ??= []).push({
                kind: action.kind, message: evalNode(action.message, ctx),
                value: action.value ? evalNode(action.value, ctx) : null,
                expected: action.expected ? evalNode(action.expected, ctx) : null,
                field: action.field ? evalNode(action.field, ctx) : null, source: action.source ?? null,
                part: ctx.part?.name ?? null, partIndex: ctx.part?.index ?? null, rule: meta.ruleName ?? null,
            });
            break;
        case 'declare_modifier':
            // one entry of the ship's modifier list (ship_build.MODIFIERS)
            {
                const m = {
                    target: action.target, delta: evalNode(action.value, ctx), core: action.core ?? null,
                    set: action.set ? evalNode(action.set, ctx) : null, text: action.text ?? null,
                };
                for (const [k, v] of Object.entries(action.meta ?? {})) m[k] = (v && typeof v === 'object') ? evalNode(v, ctx) : v;
                (ctx.declaredModifiers ??= []).push(m);
            }
            break;
        case 'modify':
            // a typed entry of the ship's modifier list: the compiler built its template (target, receiver, stored
            // condition, display fields); only the numbers are worked out here. A die is carried, never rolled.
            (ctx.declaredModifiers ??= []).push({ ...action.template, delta: evalNode(action.value, ctx),
                ...(action.set ? { set: evalNode(action.set, ctx) } : {}), ...(action.min ? { min: evalNode(action.min, ctx) } : {}) });
            break;
        case 'note':
            (ctx.declaredModifiers ??= []).push({ target: action.label ?? 'Note', delta: 0, core: null, set: null, text: action.text, group: action.group ?? 'Notes', shown: true, note: true });
            break;
        // ship_build.HULL declarations (2026-12-22): ship facts, read by every later phase and by the consumer
        case 'declare_builtin':
        case 'declare_counts_as':
        case 'declare_component_modifier':
        case 'declare_action':
        case 'declare_action_modifier': {
            const facts = (ctx.shipFactsOut ??= emptyShipFacts());
            const src = { source: ctx.part?.name ?? null, rule: meta.ruleName ?? null };
            const num = (n) => (n ? evalNode(n, ctx) : null);
            if (action.action === 'declare_builtin') {
                facts.builtIns.push({ ref: action.ref, count: num(action.count) ?? 1,
                    at: action.at ? String(action.at).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) : [],
                    power: num(action.power), space: num(action.space) ?? 0, locked: !!action.locked, name: action.name, text: action.text, ...src });
            } else if (action.action === 'declare_counts_as') {
                facts.grants.push({ cls: String(action.cls).toLowerCase(), forType: action.forType, text: action.text, ...src });
            } else if (action.action === 'declare_component_modifier') {
                facts.componentModifiers.push({ by: action.by, sel: action.sel, field: action.field, value: evalNode(action.value, ctx), text: action.text, ...src });
            } else if (action.action === 'declare_action') {
                facts.actions.push({ name: action.name, text: action.text, ...src });
            } else {
                facts.actionModifiers.push({ action: action.name, field: action.field, value: evalNode(action.value, ctx), text: action.text, ...src });
            }
            break;
        }
        case 'declare_scatter_hit':
            // this HIT scatters (Indirect (X), p.147): the engine rolls the
            // Scatter Diagram direction and clamps the distance at 0.
            ctx.hitScatterDistance = Math.max(0, evalNode(action.value, ctx));
            break;
        case 'roll_on':
            // declare a roll on a named roll_table; the engine resolves it after
            // the checkpoint (works in any flow — ON_HIT effects, ON_MISS scatter).
            // `area` (e.g. Haywire's X-metre radius) is surfaced with the result;
            // `row` names the outcome outright, so no die is rolled.
            (ctx.tableRolls ??= []).push({
                source: meta.ruleName ?? meta.penKey,
                table: action.table,
                modifier: action.value != null ? evalNode(action.value, ctx) : 0,
                area: action.area != null ? evalNode(action.area, ctx) : null,
                row: action.row ?? null,
            });
            break;
        case 'corrode':
            // declare Corrosive armour damage; the engine resolves the AP loss
            // and the Toughness-ignoring excess after ON_HIT (see resolveCorrosion)
            (ctx.targetEffects.armour ??= []).push({ source: meta.ruleName ?? meta.penKey, amount: evalNode(action.value, ctx) });
            break;
        case 'apply_status':
            // apply a Condition with optional structured variables (severity,
            // duration in rounds, hit location)
            ctx.targetEffects.statuses.push({
                source: meta.ruleName ?? meta.penKey, status: action.name,
                value: action.value != null ? evalNode(action.value, ctx) : null,
                duration: action.duration != null ? evalNode(action.duration, ctx) : null,
                location: action.location != null ? evalNode(action.location, ctx) : null,
                reason: action.reason ?? null,
            });
            break;
        case 'clear_status':
            // the actor loses a Condition; the consumer removes it (tickEncounter)
            (ctx.targetEffects.cleared ??= []).push({ status: action.name });
            break;
        default:
            throw new DslError(`Unknown action '${action.action}'`, 0, 0);
    }
}

/** Collect Identifier (fact) and Call (function) names used in a node, for
 *  compile-time validation against the whitelists. `callNodes` keeps the Call
 *  nodes themselves (names dedupe into a Set; ARITY has to see every call). */
export function collectNames(node, acc = { facts: new Set(), calls: new Set(), scopedFacts: new Set(), scopedCalls: new Set(), callNodes: [] }) {
    if (!node || typeof node !== 'object') return acc;
    switch (node.type) {
        case 'Identifier':
            if (node.scope) acc.scopedFacts.add(`${node.scope}.${node.name}`);
            else acc.facts.add(node.name);
            break;
        case 'Call':
            if (node.scope) acc.scopedCalls.add(`${node.scope}.${node.name}`);
            else acc.calls.add(node.name);
            (acc.callNodes ??= []).push(node);
            node.args.forEach((a) => collectNames(a, acc));
            break;
        case 'Logical':
        case 'Comparison':
        case 'Binary': collectNames(node.left, acc); collectNames(node.right, acc); break;
        case 'Unary': collectNames(node.operand, acc); break;
    }
    return acc;
}
