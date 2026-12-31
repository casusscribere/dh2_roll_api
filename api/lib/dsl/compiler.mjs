/**
 * DH2 Trait DSL — compiler.
 *
 * Rule AST → executable Effect ({ id, source, checkpoint, priority, when, apply }),
 * the exact shape the engine's Registry runs. This is the SEMANTIC layer: it
 * validates that the checkpoint is real, that every fact/function the rule
 * references exists in the interpreter's whitelist, and that every call passes
 * the number of arguments its vocabulary entry declares — failing with a
 * positioned DslError otherwise. Everything it can catch, it catches HERE, at
 * rule-load time, rather than leaving a bad rule to misbehave mid-combat.
 */
import { parse } from './parser.mjs';
import { DslError } from './tokenizer.mjs';
import { CHECKPOINTS } from '../pipeline.mjs';
import { FACTS, FUNCTIONS, evalNode, applyAction, collectNames } from './interpreter.mjs';
import { policyFor } from '../policies.mjs';
import { Registers, checkRegistered, conditionAtoms, liftConditions, checkTypedAction, typedItem } from './typed-modifiers.mjs';
import { normName } from '../rules/_util.mjs';
import {
    SCOPED_FACTS, SCOPED_FUNCTIONS, SCOPE_NAMES, SLOT_DEFS, FLAG_DEFS, FUNCTION_ARITY, FUNCTION_DEFS,
    INTERCEPTS, SHIP_ACTIONS, SHIP_ONLY_ACTIONS, shipInstead, verbOf,
} from './vocabulary.mjs';

const KNOWN_CHECKPOINTS = new Set(Object.values(CHECKPOINTS));
const NO_REGISTERS = new Registers();
const TYPED = new Set(['modify', 'note']);
/** Is a checkpoint one of a ship in play? Those of `upkeep` are a character's too, except the start of a round. */
const isShipChange = (checkpoint) => checkpoint.startsWith('ship_change.');
const isInPlay = (checkpoint) => isShipChange(checkpoint) || checkpoint.startsWith('upkeep.');
/** Conditions of a `modify` that are no function of a rule in play -> what such a rule asks instead. */
const ASK_INSTEAD = { status: 'has_condition("…")', arc: 'relation.arc == "…"', within: 'relation.range <= n' };

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const ARG_LISTS = Object.fromEntries(FUNCTION_DEFS.filter((d) => d.params.some((p) => p.oneOf)).map((d) => [d.name, d.params.map((p) => (p.oneOf ? { names: p.oneOf, single: !!p.single } : null))]));
const SIGNATURES = Object.fromEntries(FUNCTION_DEFS.map((d) => [d.name, d.signature]));

/** "1 argument" / "2 arguments" / "1 or 2 arguments". */
const arityPhrase = ({ min, max }) => {
    const plural = (n) => `${n} argument${n === 1 ? '' : 's'}`;
    return min === max ? plural(min) : `${min} or ${plural(max)}`;
};

/**
 * Collect every fact/function reference an action makes — not just `a.value`.
 * Actions carry expressions in several fields (`apply_status … duration/location`,
 * `declare_smoke … radius`, `roll_on … area`, `require_test`'s on-fail riders),
 * and shipped content uses them; a call hiding in one of those must be validated
 * like any other. Anything with a string `type` is an expression node.
 */
const collectFromValue = (v, acc) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { for (const x of v) collectFromValue(x, acc); return; }
    if (typeof v.type === 'string') { collectNames(v, acc); return; }
    for (const x of Object.values(v)) collectFromValue(x, acc);
};
const collectFromAction = (a, acc) => {
    for (const [k, v] of Object.entries(a)) {
        if (k === 'type' || k === 'action' || k === 'selector') continue;      // the action's own tag; a component selector is text
        collectFromValue(v, acc);
    }
};

/** An action list with every action nested in it (a `require_test`'s `on_pass` list, a `replace change with` effect, at
 *  any depth). */
const withNested = (actions) => actions.flatMap((a) => [a, ...withNested(a.onPass ?? []), ...withNested(a.effect ? [a.effect] : [])]);

const refuseIntercept = (a, label, where) => {
    throw new DslError(`'${INTERCEPTS[a.action]}' may be used only in a rule at ship_change.BEFORE, not in ${label}`, where.line, where.col);
};

/** Refuse a verb where it means nothing: one for a character in a rule that only a ship meets, and one that changes a ship
 *  in a rule no ship in play meets. At the checkpoints both meet, the kernel reports it when it runs. */
function checkVerbs(rule, checkpoint, actions) {
    const inRule = `rule "${rule.name}" (at ${rule.on})`;
    const onlyShips = isShipChange(checkpoint) || checkpoint === CHECKPOINTS.UPKEEP_ROUND_START || (rule.keyword && isInPlay(checkpoint));
    for (const a of actions) {
        if (onlyShips && !SHIP_ACTIONS.has(a.action)) {
            const instead = shipInstead(a);
            throw new DslError(`'${verbOf(a)}' has no meaning for a ship in play, in ${inRule}${instead ? `: write ${instead}` : ''}`, rule.line, rule.col);
        }
        if (SHIP_ONLY_ACTIONS.has(a.action) && !isInPlay(checkpoint)) {
            throw new DslError(`'${verbOf(a)}' changes a ship in play: it may be used only in a rule at ship_change.* or upkeep.*, not in ${inRule}`, rule.line, rule.col);
        }
    }
}

/**
 * The load-time checks on a list of branches ({ when?, actions }): every fact, function, scope, slot and flag they
 * name exists, and every call passes the arguments its vocabulary entry declares; nested lists included. `where` ({ label, line, col, inPlay? })
 * names the declaration in the error; `inPlay`: a ship in play may meet it.
 */
function checkBranches(branches, where) {
    // Validate every referenced name across all branches.
    const names = { facts: new Set(), calls: new Set(), scopedFacts: new Set(), scopedCalls: new Set(), callNodes: [] };
    for (const br of branches) {
        if (br.when) collectNames(br.when, names);
        for (const a of withNested(br.actions)) collectFromAction(a, names);
    }
    for (const f of names.facts) {
        if (!(f in FACTS)) throw new DslError(`Unknown fact '${f}' in ${where.label}`, where.line, where.col);
    }
    for (const c of names.calls) {
        if (c in FUNCTIONS) continue;
        const instead = where.inPlay && Object.hasOwn(ASK_INSTEAD, c) ? `: ${c}() belongs to the condition of a \`modify\`; here, ask ${ASK_INSTEAD[c]}` : '';
        throw new DslError(`Unknown function '${c}()' in ${where.label}${instead}`, where.line, where.col);
    }
    // Scoped paths (Stage 2): the scope must exist AND the fact/function must be
    // available in that scope (e.g. `target.tb` yes; `target.jam_threshold` no).
    for (const sf of names.scopedFacts) {
        const [scope, f] = sf.split('.');
        if (!SCOPE_NAMES.includes(scope)) throw new DslError(`Unknown scope '${scope}' in ${where.label} (scopes: ${SCOPE_NAMES.join(', ')})`, where.line, where.col);
        if (!(f in SCOPED_FACTS[scope])) throw new DslError(`Fact '${f}' is not available in scope '${scope}' in ${where.label}`, where.line, where.col);
    }
    for (const sc of names.scopedCalls) {
        const [scope, c] = sc.split('.');
        if (!SCOPE_NAMES.includes(scope)) throw new DslError(`Unknown scope '${scope}' in ${where.label} (scopes: ${SCOPE_NAMES.join(', ')})`, where.line, where.col);
        if (!(c in SCOPED_FUNCTIONS[scope])) throw new DslError(`Function '${c}()' is not available in scope '${scope}' in ${where.label}`, where.line, where.col);
    }
    // Call ARITY (finding D-2): the vocabulary declares each function's params,
    // so a mis-called function fails HERE — at rule-load time — instead of
    // evaluating to undefined and writing NaN into the context mid-combat. Runs
    // after the name checks, so an unknown function still reports as unknown.
    for (const node of names.callNodes) {
        const arity = FUNCTION_ARITY[node.name];
        if (!arity) continue;                                // unknown → already reported above
        // a parameter with a fixed list of values (slot names, hull classes): a literal is checked here
        (ARG_LISTS[node.name] ?? []).forEach((list, i) => {
            const arg = node.args[i];
            if (!list || arg?.type !== 'String') return;
            for (const v of (list.single ? [arg.value] : arg.value.split(',').map((x) => x.trim()).filter(Boolean))) {
                if (!list.names.includes(v)) throw new DslError(`${node.name}(): unknown name "${v}" in ${where.label} (one of: ${list.names.join(', ')})`, where.line, where.col);
            }
        });
        const got = node.args.length;
        if (got < arity.min || got > arity.max) {
            throw new DslError(
                `Function '${node.name}()' expects ${arityPhrase(arity)}, got ${got} in ${where.label} (signature: ${SIGNATURES[node.name]})`,
                where.line, where.col);
        }
    }
    // Slots / flags (Stage 3): validate against the registered tables, incl. the
    // slot's allowed modes (e.g. `set jam_threshold += …` is rejected).
    for (const br of branches) {
        for (const a of withNested(br.actions)) {
            if (a.action === 'set_slot') {
                const slot = SLOT_DEFS[a.slot];
                if (!slot) throw new DslError(`Unknown slot '${a.slot}' in ${where.label} (slots: ${Object.keys(SLOT_DEFS).join(', ')})`, where.line, where.col);
                // A hand-built AST may omit `op`; the check and the MESSAGE must
                // name the same operator (finding D-7 — it used to report
                // 'undefined' while actually testing '=').
                const op = a.op ?? '=';
                if (!slot.modes.includes(op)) throw new DslError(`Slot '${a.slot}' does not support '${op}' in ${where.label} (modes: ${slot.modes.join(', ')})`, where.line, where.col);
            } else if (a.action === 'set_flag' && !FLAG_DEFS[a.flag]) {
                throw new DslError(`Unknown flag '${a.flag}' in ${where.label} (flags: ${Object.keys(FLAG_DEFS).join(', ')})`, where.line, where.col);
            }
        }
    }
}

/** checkBranches for action lists outside a rule (table rows, action outcomes), where `modify`, `note` and the
 *  intercept verbs have no meaning. */
function checkLooseBranches(branches, where) {
    for (const br of branches) {
        const typed = withNested(br.actions).find((a) => TYPED.has(a.action));
        if (typed) throw new DslError(`'${typed.action}' belongs in a rule at ship_build.MODIFIERS, not in ${where.label}`, where.line, where.col);
        const intercept = withNested(br.actions).find((a) => INTERCEPTS[a.action]);
        if (intercept) refuseIntercept(intercept, where.label, where);
    }
    checkBranches(branches, { ...where, inPlay: true });
}

/** Does an AST roll a die when it is evaluated? The die a `modify` carries is data ({ count, sides }), no such node. */
const rollsDice = (x) => !!x && typeof x === 'object'
    && (x.type === 'Dice' || (x.type === 'Call' && x.name === 'chance') || Object.values(x).some(rollsDice));

/**
 * Compile one Rule AST node into an array of Effects — one per `when … then …`
 * branch. All branches of a rule share the same `ruleId` (so the UI can toggle
 * the whole rule with one click) but get distinct effect `id`s when there is
 * more than one branch.
 */
export function compileRule(rule, pkg = null, registers = NO_REGISTERS) {
    // Namespaced pipelines (Phase 3): the `attack` pipeline is the default
    // namespace — `on attack.MODIFIERS` normalises to the unqualified id.
    const checkpoint = rule.on?.startsWith('attack.') ? rule.on.slice('attack.'.length) : rule.on;
    if (!KNOWN_CHECKPOINTS.has(checkpoint)) {
        throw new DslError(`Unknown checkpoint '${rule.on}' in rule "${rule.name}"`, rule.line, rule.col);
    }

    // A ship is derived from its build again and again, and must come out the same each time.
    if (checkpoint.startsWith('ship_build.') && rollsDice(rule.branches)) {
        throw new DslError(`A rule at ${rule.on} cannot roll dice (rule "${rule.name}"): only \`modify …\` may carry a die, as its value`, rule.line, rule.col);
    }

    // Typed modifiers (`modify`, `note`): a branch that uses them uses nothing else; its play conditions (aboard,
    // in(), toggle()) are lifted out of `when` and stored on each entry; every name is checked against the registers.
    for (const br of rule.branches) {
        const typed = br.actions.filter((a) => TYPED.has(a.action));
        const inner = br.actions.flatMap((a) => withNested([a]).slice(1));
        const nested = inner.find((a) => TYPED.has(a.action));
        if (nested) throw new DslError(`'${nested.action}' belongs in a rule at ship_build.MODIFIERS, not in an on_pass list in rule "${rule.name}"`, rule.line, rule.col);
        // Intercept verbs act on the change in hand, so they stand in the rule's own list; an on_pass list runs later.
        const late = inner.find((a) => INTERCEPTS[a.action]);
        if (late) refuseIntercept(late, `an on_pass list in rule "${rule.name}"`, rule);
        const intercept = br.actions.find((a) => INTERCEPTS[a.action]);
        if (intercept && checkpoint !== CHECKPOINTS.SHIP_CHANGE_BEFORE) refuseIntercept(intercept, `rule "${rule.name}" (at ${rule.on})`, rule);
        checkVerbs(rule, checkpoint, withNested(br.actions).filter((a) => !TYPED.has(a.action)));
        if (!typed.length || br._typed) continue;
        if (checkpoint !== CHECKPOINTS.SHIP_MODIFIERS) throw new DslError(`'${typed[0].action}' belongs at ship_build.MODIFIERS, not '${rule.on}', in rule "${rule.name}"`, rule.line, rule.col);
        if (typed.length !== br.actions.length) throw new DslError(`A branch that uses 'modify' or 'note' may hold nothing else in rule "${rule.name}" (put other actions in their own 'then')`, rule.line, rule.col);
        const { when, condition } = liftConditions(br.when, registers, rule);
        br.when = when;
        for (const a of typed) {
            a.condition = condition;
            checkTypedAction(a, registers, rule);
            if (a.action === 'modify') a.template = typedItem(a, { delta: 0, registers });
        }
        br._typed = true;
    }

    checkBranches(rule.branches, { label: `rule "${rule.name}"`, line: rule.line, col: rule.col, inPlay: isInPlay(checkpoint) });

    // `set pen += …` writes to a named penetration-modifier slot; default it to
    // the rule's display name (e.g. "Razor Sharp" → "razor sharp").
    const ruleId = slug(rule.name);
    const meta = { penKey: ruleId.replace(/-/g, ' '), ruleName: rule.name };
    const multi = rule.branches.length > 1;

    return rule.branches.map((br, i) => ({
        id: multi ? `${ruleId}#${i + 1}` : ruleId,
        ruleId,
        // Stable qualified id — unique across packages (Stage 5 layering keys on
        // this; ruleId stays the toggle key for back-compat).
        qualifiedId: pkg?.name ? `${pkg.name}/${ruleId}` : ruleId,
        name: rule.name,
        tier: rule.tier ?? null,
        source: rule.kind,
        checkpoint,
        priority: rule.priority ?? 0,            // branch order preserved by insertion order
        // layered-registry override (Phase 3): qualified/rule ids this rule replaces
        replaces: rule.replaces ?? null,
        // Provenance (Stage 0): rule meta + the file's package header.
        page: rule.meta?.page ?? null,
        ref: rule.meta?.ref ?? null,
        package: pkg?.name ?? null,
        system: pkg?.system ?? null,
        sourceBook: rule.meta?.source ?? pkg?.source ?? null,
        // Declared phases (meta { phase "…" }): null = untagged.
        phases: rule.meta?.phases ? [...rule.meta.phases] : null,
        // meta { always }: bound to a component, it runs in play even while that component does not work.
        always: !!rule.meta?.always,
        // A `keyword` block's rules: its name and the parameters its carrier supplies (part.params[ref]).
        keyword: rule.keyword ?? null,
        params: rule.params?.length ? rule.params.map((p) => ({ ...p })) : null,
        when: br.when ? (ctx) => Boolean(evalNode(br.when, ctx)) : undefined,
        apply: (ctx) => { for (const a of br.actions) applyAction(a, ctx, meta); },
    }));
}

/** The effects a consumer registers for one phase (BUILD | DERIVE | PLAY). Untagged
 *  effects are kept only with { untagged: true } (a consumer that can't yet tell). */
export function effectsForPhase(effects, phase, { untagged = false } = {}) {
    return effects.filter((e) => (e.phases ? e.phases.includes(phase) : untagged));
}

/** Compile DSL source (or a pre-parsed Program) into a flat array of Effects. */
export function compile(src, { registers = null } = {}) {
    const program = typeof src === 'string' ? parse(src) : src;
    const regs = (registers ?? new Registers()).add(program);      // the file's own `register` blocks always count
    for (const { effects, where } of exampleEffects(program)) checkLooseBranches([{ actions: effects }], where);
    return program.rules.flatMap((r) => compileRule(r, program.package ?? null, regs));
}

/** What the examples of a Program's keywords apply (`given apply …`) -> [{ effects: [action], where: { label, line, col } }], one for each effect. */
const exampleEffects = (program) => (program.keywords ?? []).flatMap((k) => k.examples.flatMap((ex) => (ex.given.play ?? []).filter((x) => x.action).map(({ action }) =>
    ({ effects: [action], where: { label: `example "${ex.label}" of keyword "${k.name}"`, line: ex.line, col: ex.col } }))));

/** The registers several rule files declare together (typed modifiers are checked against all of them):
 *  parse each text once, then `compile(program, { registers })`. -> { programs, registers } */
export function compileRegisters(sources) {
    const programs = sources.map((s) => (typeof s === 'string' ? parse(s) : s));
    const registers = new Registers();
    for (const p of programs) registers.add(p);
    return { programs, registers };
}

/** Functions and verbs whose name is one a `register` block declares. */
const REGISTERED_CALLS = { counter: 'counter', status: 'status' };
const REGISTERED_VERBS = { set_counter: 'counter', apply_status: 'status', clear_status: 'status' };
/** Conditions a ship may have that no `register status` need name. */
const SHIP_CONDITIONS = ['Crippled', 'Fire Aboard'].map(normName);

/**
 * Check the names a parsed Program uses, in its rules, tables, actions and keyword examples, against its whole rule set:
 * the registers (compileRegisters) for counters, statuses (has_condition() too), the cause of a loss and the skill of a test;
 * `tables`, the names of the set's roll tables, for `roll_on`. A counter must be declared. The others are checked only when
 * the set declares any of that kind: DH2 Conditions are not registered. For the consumers that load a whole rule set;
 * `compile` alone does not ask.
 */
export function checkPlayNames(program, registers, { tables = [] } = {}) {
    const known = new Set(tables.map((name) => name.toLowerCase()));
    const checkTable = (name, where) => {
        if (!name || !known.size || known.has(name.toLowerCase())) return;
        throw new DslError(`"${name}" is not a roll_table of this rule set in ${where} (known: ${tables.slice(0, 12).join(', ')}${tables.length > 12 ? ', …' : ''})`, where.line, where.col);
    };
    const at = (label, { line, col }) => ({ line, col, toString: () => label });
    const check = (kind, name, where) => {
        if (kind === 'counter' || registers.kinds.get(kind).size) checkRegistered(registers, kind, name, where);
    };
    const visit = (branches, where) => {
        for (const br of branches) {
            const names = { facts: new Set(), calls: new Set(), scopedFacts: new Set(), scopedCalls: new Set(), callNodes: [] };
            if (br.when) collectNames(br.when, names);
            for (const status of br.statuses ?? []) check('status', status, where);
            for (const a of br.actions ?? []) collectFromAction(a, names);      // nested lists included
            for (const a of withNested(br.actions ?? [])) {
                if (Object.hasOwn(REGISTERED_VERBS, a.action)) check(REGISTERED_VERBS[a.action], a.name, where);
                if (a.onFailApply) check('status', a.onFailApply.name, where);
                if (a.action === 'lose' && a.cause) check('loss_cause', a.cause, where);
                if (a.action === 'require_test') check('skill', a.characteristic, where);
                if (a.action === 'roll_on') checkTable(a.table, where);
                checkTable(a.onFailRollTable, where);
                for (const c of conditionAtoms(a.condition)) {           // what `compile` lifted out of a typed branch's `when`
                    if (c.counter) check('counter', c.counter, where);
                    if (c.status) check('status', c.status, where);
                }
            }
            for (const { name, scope, args } of names.callNodes) {
                if (!scope && Object.hasOwn(REGISTERED_CALLS, name) && args[0]?.type === 'String') check(REGISTERED_CALLS[name], args[0].value, where);
                if (!scope && name === 'has_condition' && args[0]?.type === 'String' && !SHIP_CONDITIONS.includes(normName(args[0].value))) check('status', args[0].value, where);
            }
        }
    };
    for (const r of program.rules) visit(r.branches, at(`rule "${r.name}"`, r));
    for (const t of program.tables ?? []) visit(t.rows, at(`table "${t.name}"`, t));
    for (const a of program.actions ?? []) {
        for (const { skill } of [a.test, a.test?.opposed].filter(Boolean)) check('skill', skill, at(`action "${a.name}"`, a));
        visit([{ when: a.test?.modifier }, ...Object.values(a.outcomes ?? {}).map((actions) => ({ actions: actions ?? [] }))], at(`action "${a.name}"`, a));
    }
    for (const { effects, where } of exampleEffects(program)) visit([{ actions: effects }], at(where.label, where));
}

/** File-level info: the `dsl` version pragma and `package` header (or defaults).
 *  Used to surface per-file provenance without recompiling effects. */
export function programInfo(src) {
    const program = typeof src === 'string' ? parse(src) : src;
    return {
        dslVersion: program.dslVersion ?? 1,
        package: program.package
            ? { name: program.package.name, system: program.package.system, source: program.package.source, requires: program.package.requires ?? [] }
            : null,
    };
}

/** Compile one roll_table AST node into a runtime table: { name, die, rows }.
 *  Rows are sorted; a reversed range is rejected, and so is a `then` list that names something unknown.
 *  Each row carries `actions` (its `then` list, or []). */
export function compileTable(table) {
    const rows = table.rows.map((r) => ({ ...r, actions: r.actions ?? [] })).sort((a, b) => a.lo - b.lo);
    for (const r of rows) {
        if (r.hi < r.lo) throw new DslError(`Table "${table.name}" has a reversed range ${r.lo}-${r.hi}`, table.line, table.col);
    }
    checkLooseBranches(rows, { label: `table "${table.name}"`, line: table.line, col: table.col });
    return { name: table.name, die: table.die, rows };
}

/** Compile the roll_tables in DSL source (or a pre-parsed Program). */
export function compileTables(src) {
    const program = typeof src === 'string' ? parse(src) : src;
    return (program.tables ?? []).map(compileTable);
}

/** Compile spec_list declarations, MERGING same-named lists (union of
 *  options; open if any layer says open) — campaign DSL extends core lists. */
export function compileSpecLists(src, base = []) {
    const program = typeof src === 'string' ? parse(src) : src;
    const merged = new Map(base.map((l) => [l.name.toLowerCase(), { name: l.name, options: [...l.options], open: !!l.open }]));
    for (const sl of program.specLists ?? []) {
        const key = sl.name.toLowerCase();
        const prev = merged.get(key);
        if (!prev) { merged.set(key, { name: sl.name, options: [...sl.options], open: !!sl.open }); continue; }
        for (const o of sl.options) if (!prev.options.some((x) => x.toLowerCase() === o.toLowerCase())) prev.options.push(o);
        prev.open = prev.open || !!sl.open;
    }
    return [...merged.values()];
}

/** Compile the action declarations: [{ name, type, subtypes, system, granted, page, inputs, test, outcomes }].
 *  `name`/`type`/`subtypes` are the Actions taxonomy (hooked via is_action()/action_type()), compiled once at load.
 *  The type must be one the rule system knows: `system`, else the file's package system, else `fallback`. */
export function compileActions(src, { system = null, fallback = 'dh2' } = {}) {
    const program = typeof src === 'string' ? parse(src) : src;
    const line = system ?? program.package?.system ?? fallback;
    const policy = policyFor(line);
    const types = policy.actionTypes;
    return (program.actions ?? []).map((a) => {
        if (!types.includes(a.actionType)) {
            const at = a.typeAt ?? a;
            throw new DslError(`Expected an action type (${types.join(' | ')}) for system "${policy.system}"`, at.line, at.col);
        }
        const test = a.test ?? null;
        const outcomes = {
            success: a.outcomes?.success ?? [],
            perDegree: a.outcomes?.perDegree ?? [],
            failure: a.outcomes?.failure ?? [],
        };
        checkLooseBranches(
            [{ when: test?.modifier, actions: [] }, ...Object.values(outcomes).map((actions) => ({ actions }))],
            { label: `action "${a.name}"`, line: a.line, col: a.col });
        return {
            name: a.name, type: a.actionType, subtypes: a.subtypes ?? [], system: line,
            granted: a.granted ?? false, page: a.meta?.page ?? null, inputs: a.inputs ?? [], test, outcomes,
        };
    });
}

/**
 * Extract the player-facing names a rule set references via has_talent("…"),
 * has_trait("…"), has_quality("…") and has_status("…"). These are the names the
 * system understands — used to populate the UI's selectable lists without
 * leaking the internal rule names.
 */
export function referencedNames(src) {
    const program = typeof src === 'string' ? parse(src) : src;
    const buckets = { talents: new Set(), traits: new Set(), qualities: new Set(), conditions: new Set(), circumstances: new Set(), configurations: new Set() };
    const byFn = {
        has_talent: 'talents', has_trait: 'traits', has_quality: 'qualities',
        has_condition: 'conditions', has_status: 'conditions', has_circumstance: 'circumstances',
        configuration: 'configurations', firing_mode: 'configurations',
    };

    const visit = (node) => {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'Call') {
            const lit = node.args[0]?.type === 'String' ? node.args[0].value : null;
            const bucket = byFn[node.name];
            if (lit && bucket) buckets[bucket].add(lit);
            node.args.forEach(visit);
        } else {
            for (const k of ['left', 'right', 'operand']) if (node[k]) visit(node[k]);
        }
    };

    for (const rule of program.rules) {
        for (const br of rule.branches) {
            if (br.when) visit(br.when);
            for (const a of br.actions) if (a.value) visit(a.value);
        }
    }
    return {
        talents: [...buckets.talents].sort(),
        traits: [...buckets.traits].sort(),
        qualities: [...buckets.qualities].sort(),
        conditions: [...buckets.conditions].sort(),
        circumstances: [...buckets.circumstances].sort(),
        configurations: [...buckets.configurations].sort(),
    };
}

/**
 * Extract the names of rules that take a numeric severity / level variable — i.e.
 * whose DSL reads a level/severity accessor keyed by name (`trait_level("X")`,
 * `quality_level("X")`, `circumstance_severity("X")`, `condition_severity("X")`).
 * The UI uses this to show a value input ONLY for those rules (e.g. Brutal Charge,
 * Haywire Field), not boolean ones (On Fire, Darkness, Ambidextrous).
 */
export function valuedNames(src) {
    const program = typeof src === 'string' ? parse(src) : src;
    const LEVEL_FNS = new Set(['quality_level', 'trait_level', 'circumstance_severity', 'condition_severity']);
    const valued = new Set();

    const visit = (node) => {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'Call') {
            if (LEVEL_FNS.has(node.name)) {
                const lit = node.args[0]?.type === 'String' ? node.args[0].value : null;
                if (lit) valued.add(lit);
            }
            node.args.forEach(visit);
        } else {
            for (const k of ['left', 'right', 'operand']) if (node[k]) visit(node[k]);
        }
    };

    for (const rule of program.rules) {
        for (const br of rule.branches) {
            if (br.when) visit(br.when);
            for (const a of br.actions) if (a.value) visit(a.value);
        }
    }
    return [...valued].sort();
}
