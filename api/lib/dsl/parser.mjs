/**
 * DH2 Trait DSL — recursive-descent parser.
 *
 * Tokens → AST. Purely syntactic: it enforces the grammar (grammar.md) and
 * reports line/col errors, but does NOT check whether a checkpoint / fact /
 * action name is meaningful — that semantic validation belongs to the compiler.
 *
 * AST node types:
 *   Program    { rules: Rule[] }
 *   Rule       { kind, name, tier|null, on|null, priority|null, branches:[{when|null, actions}], line, col }
 *              (single-branch rules also expose `when`/`actions` aliases)
 *   Logical    { op:'and'|'or', left, right }
 *   Unary      { op:'not'|'neg', operand }
 *   Comparison { op, left, right }
 *   Binary     { op:'+|-|*|/', left, right }
 *   Call       { name, args: Node[] }
 *   Identifier { name }   Number { value }   String { value }
 *   Boolean    { value }  Dice { count, sides }
 *   Action     { action, ...fields }
 */
import { tokenize, DslError } from './tokenizer.mjs';
import { TARGET_KINDS, RECEIVER_KINDS, REGISTER_KINDS, LOSS_POOLS, COUNTER_RESETS, usesPlayConditions } from './typed-modifiers.mjs';
import { COMPONENT_STATES, EFFECT_ACTIONS, MAX_BUILTIN_SLOTS, slotsOf } from './vocabulary.mjs';
import { CHECKPOINTS } from '../pipeline.mjs';

// Canonical rule kinds (dsl 3 — the v1 aliases status/generic/rule were removed;
// tools/migrate-dsl.mjs rewrites old text).
const RULE_KINDS = new Set([
    'quality', 'talent', 'trait', 'circumstance', 'condition', 'configuration', 'mechanic', 'miscellaneous',
    'component', 'hull', 'ship',                                   // ship_build labels (RT voidships)
]);
// `roll_table` and `action` are top-level DECLARATIONS, not checkpoint rules.
/** What an action declaration's `input` may ask the caller for. */
const ACTION_INPUTS = ['component', 'target', 'weapon', 'number'];
/** The words that open a clause in an action declaration's body. */
const ACTION_BODY_KEYWORDS = new Set(['type', 'attack', 'subtype', 'granted', 'meta', 'input', 'test', 'success', 'per', 'failure']);
/** The current (and only accepted) grammar version. dsl 1/2 text — kind aliases
 *  (status/generic/rule), prefixed alias facts (target_*, opposing_*), and the
 *  thin sugar verbs — was removed; `tools/migrate-dsl.mjs` rewrites old files. */
export const CURRENT_DSL_VERSION = 3;
/** Rule phases a `meta { phase "…" }` may declare (see the meta clause below). */
export const RULE_PHASES = Object.freeze(['BUILD', 'DERIVE', 'PLAY']);
/** Where an event rule in a `keyword` block may run. */
const KEYWORD_CHECKPOINTS = [CHECKPOINTS.SHIP_CHANGE_BEFORE, CHECKPOINTS.SHIP_CHANGE_AFTER, CHECKPOINTS.UPKEEP_TURN_START, CHECKPOINTS.UPKEEP_TURN_END,
    CHECKPOINTS.UPKEEP_ROUND_START, CHECKPOINTS.UPKEEP_ROUND_END];
/** The ship stats a rule may write with `set <stat> …` (the stat-line slots). */
const SHIP_STAT_SLOTS = new Set(['speed', 'manoeuvrability', 'detection', 'armour', 'shields', 'turrets', 'integrity', 'morale', 'population']);
/** The flags `component <selector> gains | loses` may name. */
const COMPONENT_FLAGS = ['on_fire', 'depressurised', 'disabled'];
/** How `component` picks a part: bare words, and the ones that take a name. */
const BARE_SELECTORS = ['chosen', 'this', 'struck'];
const NAMED_SELECTORS = { named: 'name', of_type: 'type' };
const COMPARE_OPS = new Set(['==', '!=', '>=', '<=', '>', '<']);

/** A token as text that reads as that token again. */
const written = (t) => (t.type === 'string' ? `"${t.value.replace(/[\\"]/g, '\\$&')}"` : t.type === 'dice' ? `${t.count}d${t.sides}` : String(t.value));

class Parser {
    constructor(tokens) { this.toks = tokens; this.pos = 0; }

    peek(offset = 0) { return this.toks[this.pos + offset]; }
    next() { return this.toks[this.pos++]; }
    atEof() { return this.peek().type === 'eof'; }

    err(message, tok = this.peek()) { return new DslError(message, tok.line, tok.col); }

    isKw(value, offset = 0) { const t = this.peek(offset); return t.type === 'ident' && t.value === value; }
    isPunct(value, offset = 0) { const t = this.peek(offset); return t.type === 'punct' && t.value === value; }
    isOp(value, offset = 0) { const t = this.peek(offset); return t.type === 'op' && t.value === value; }

    expectPunct(value) { if (!this.isPunct(value)) throw this.err(`Expected '${value}'`); return this.next(); }
    expectKw(value) { if (!this.isKw(value)) throw this.err(`Expected '${value}'`); return this.next(); }
    expectString(what = 'a quoted string') {
        const t = this.peek();
        if (t.type !== 'string') throw this.err(`Expected ${what}`);
        return this.next().value;
    }

    // --- program / rule ------------------------------------------------------
    parseProgram() {
        const rules = [], tables = [], actions = [], packages = [], specLists = [], registers = [], keywords = [];
        let dslVersion = null;
        // `dsl <N>` pragmas and `package` blocks may appear at any top level
        // position (the FIRST of each wins) — several sources are routinely
        // concatenated for cross-file scans (referencedNames/valuedNames), so a
        // joined text contains one header per original file.
        while (!this.atEof()) {
            if (this.isKw('dsl') && this.peek(1)?.type === 'number') {
                const tok = this.peek();
                this.next();
                const v = this.next().value;
                // dsl 3 gate: legacy grammar (v1/v2) was removed — old files get a
                // pointed error instead of confusing parse failures. Pragma-less
                // text is treated as current (the strict grammar applies anyway).
                if (v < CURRENT_DSL_VERSION) {
                    throw new DslError(`dsl ${v} is no longer supported (current: dsl ${CURRENT_DSL_VERSION}) — run \`node tools/migrate-dsl.mjs <file> --write\` to upgrade`, tok.line, tok.col);
                }
                if (dslVersion === null) dslVersion = v;
            }
            else if (this.isKw('roll_table')) tables.push(this.parseTable());
            else if (this.isKw('spec_list')) specLists.push(this.parseSpecList());
            else if (this.isKw('action')) actions.push(this.parseActionDecl());
            else if (this.isKw('package')) packages.push(this.parsePackage());
            else if (this.isKw('register') && this.peek(1)?.type === 'ident') registers.push(this.parseRegister());
            else if (this.isKw('keyword') && this.peek(1)?.type === 'string') { const k = this.parseKeyword(); keywords.push(k); rules.push(...k.rules); }
            else rules.push(this.parseRule());
        }
        return { type: 'Program', rules, tables, actions, specLists, registers, keywords, dslVersion: dslVersion ?? CURRENT_DSL_VERSION, package: packages[0] ?? null, packages };
    }

    // package "dh2.core.weapon-qualities" { system "dh2"  source "Book"  [requires "pkg"]* }
    // File-level provenance: the rule system this content belongs to, the source
    // book, and (future — layered registries) package dependencies.
    parsePackage() {
        const kw = this.expectKw('package');
        const name = this.expectString('a quoted package name');
        this.expectPunct('{');
        let system = null, source = null;
        const requires = [];
        while (!this.isPunct('}')) {
            if (this.atEof()) throw this.err("Unterminated package (expected '}')");
            if (this.isKw('system')) { this.next(); system = this.expectString('a system id (e.g. "dh2")'); }
            else if (this.isKw('source')) { this.next(); source = this.expectString('a source book name'); }
            else if (this.isKw('requires')) { this.next(); requires.push(this.expectString('a package name')); }
            else throw this.err("Unexpected clause in package body (expected 'system', 'source' or 'requires')");
        }
        this.expectPunct('}');
        return { type: 'Package', name, system, source, requires, line: kw.line, col: kw.col };
    }

    // register <kind> { "id" [as "Label"] [default on|off] [reset round|never], … } — the names typed modifiers may use (skills, ship
    // actions, objective types, circumstances, toggles, tables, …). Checked when a `modify` is compiled, so a
    // misspelt name is an error. Same-kind declarations merge across files (the first label wins).
    parseRegister() {
        const kw = this.expectKw('register');
        const k = this.next();
        if (!Object.hasOwn(REGISTER_KINDS, k.value)) throw this.err(`Unknown register '${k.value}' (one of: ${Object.keys(REGISTER_KINDS).join(', ')})`, k);
        this.expectPunct('{');
        const entries = [];
        while (!this.isPunct('}')) {
            if (this.atEof()) throw this.err("Unterminated register (expected '}')");
            const e = { id: this.expectString('a quoted name') };
            if (this.isKw('as')) { this.next(); e.label = this.expectString('a label'); }
            if (this.isKw('default')) {
                this.next();
                if (!this.isKw('on') && !this.isKw('off')) throw this.err("Expected 'on' or 'off' after default");
                e.default = this.next().value === 'on';
            }
            if (k.value === 'counter') e.reset = COUNTER_RESETS[0];
            if (this.isKw('reset')) {
                if (k.value !== 'counter') throw this.err("'reset' applies to counters only");
                this.next();
                if (this.peek().type !== 'ident' || !COUNTER_RESETS.includes(this.peek().value)) throw this.err("Expected 'round' or 'never' after reset");
                e.reset = this.next().value;
            }
            entries.push(e);
            if (this.isPunct(',') || this.isPunct(';')) this.next();
        }
        this.expectPunct('}');
        return { type: 'Register', kind: k.value, entries, line: kw.line, col: kw.col };
    }

    // keyword "Name" [(p [= default], …)] [for hull | component | ship] { [meta {…}] <statements> [example …]* }
    //
    // ONE definition of a keyword, bound to every part that carries it (meta ref; default "kw:<name-slug>"). It
    // expands to ordinary rules, one per checkpoint, so nothing downstream is new:
    //   modify … / note …                       -> "<Name> (keyword modifiers)" at ship_build.MODIFIERS
    //   modify stat("x") ±n | = n  (no play condition, receiver, arc or die) ALSO
    //                                           -> "<Name> (keyword stats)" at ship_build.COMPONENTS (set x += n | = n)
    //   builtin | counts_as | component_modifier | action | action_modifier …   (as after `declare`)
    //                                           -> "<Name> (keyword built-ins | component modifiers | actions)" at ship_build.HULL
    //   require <predicate> else "message" [kind "…"] [field <expr>]   |   finding "kind" <message> …  (as after `declare`)
    //                                           -> "<Name> (keyword check)" at ship_build.VALIDATE (a finding when it fails)
    //   on <pipeline.CHECKPOINT> [priority n] [when <predicate>] then <action list>   (KEYWORD_CHECKPOINTS)
    //                                           -> "<Name> (keyword event <n>)" at that checkpoint, one rule each
    // `when <predicate> then a; b` gates the statements joined by ';'. A parameter is a number the carrier supplies
    // (part.params[ref] = [2] or { n: 2 }); inside the block its name is a value.
    parseKeyword() {
        const kw = this.expectKw('keyword');
        const name = this.expectString('a quoted keyword name');
        const params = [];
        if (this.isPunct('(')) {
            this.next();
            while (!this.isPunct(')')) {
                const t = this.peek();
                if (t.type !== 'ident') throw this.err('Expected a parameter name');
                this.next();
                const prm = { name: t.value, default: null };
                if (this.isOp('=')) {
                    this.next();
                    const neg = this.isOp('-') ? (this.next(), -1) : 1;
                    const n = this.peek();
                    if (n.type !== 'number') throw this.err('Expected a number as the default');
                    prm.default = neg * this.next().value;
                }
                if (params.some((x) => x.name === prm.name)) throw this.err(`Duplicate parameter '${prm.name}'`, t);
                params.push(prm);
                if (this.isPunct(',')) this.next();
            }
            this.next();
        }
        let kind = 'component';
        if (this.isKw('for')) {
            this.next();
            const t = this.peek();
            if (t.type !== 'ident' || !['hull', 'component', 'ship'].includes(t.value)) throw this.err("Expected 'hull', 'component' or 'ship' after for");
            kind = this.next().value;
        }
        this.expectPunct('{');
        const outer = this.params;
        this.params = new Map(params.map((x) => [x.name, x]));
        const holder = { meta: null, branches: [] };
        const groups = { stats: [], modifiers: [], builtins: [], componentModifiers: [], actions: [], check: [] };
        const examples = [], events = [];
        const HULL_GROUP = { builtin: 'builtins', counts_as: 'builtins', component_modifier: 'componentModifiers', action: 'actions', action_modifier: 'actions' };
        const and = (l, r) => (l && r ? { type: 'Logical', op: 'and', left: l, right: r } : l ?? r);
        const add = (group, when, action) => {
            const last = groups[group][groups[group].length - 1];
            if (last && last.when === when) last.actions.push(action); else groups[group].push({ when, actions: [action] });
        };
        const statement = (when) => {
            const t = this.peek();
            if (this.isKw('modify')) {
                this.next();
                const a = this.parseModify();
                add('modifiers', when, a);
                const plain = a.target.kind === 'stat' && !a.receiver && !a.arc && !a.dice && !a.per && SHIP_STAT_SLOTS.has(a.target.args[0]);
                if (plain && !(when && usesPlayConditions(when))) add('stats', when, { type: 'Action', action: 'set_slot', slot: a.target.args[0], op: a.set ? '=' : '+=', value: a.set ?? a.value });
            } else if (this.isKw('note')) add('modifiers', when, this.parseAction());
            else if (t.type === 'ident' && Object.hasOwn(HULL_GROUP, t.value)) add(HULL_GROUP[t.value], when, this.parseDeclared());
            else if (this.isKw('finding')) add('check', when, this.parseDeclared());   // a check with its own message, value and field (as after `declare`)
            else if (this.isKw('require')) {
                this.next();
                const pred = this.parsePredicate();
                this.expectKw('else');
                const message = this.expectString('what to report when it fails');
                let fkind = 'requirement', field = null;
                for (;;) {
                    if (this.isKw('kind')) { this.next(); fkind = this.expectString('a finding kind'); }
                    else if (this.isKw('field')) { this.next(); field = this.parseExpr(); }
                    else break;
                }
                groups.check.push({ when: and(when, { type: 'Unary', op: 'not', operand: pred }),
                    actions: [{ type: 'Action', action: 'declare_finding', kind: fkind, message: { type: 'String', value: `${name}: ${message}` }, value: null, expected: null, field, source: name }] });
            } else if (this.isKw('on')) throw this.err("An 'on' rule in a keyword body has a condition of its own (on <checkpoint> when … then …)");
            else throw this.err(`Unexpected '${t.value ?? t.type}' in keyword body (expected modify | note | builtin | counts_as | component_modifier | action | action_modifier | require | finding | on | when | meta | example)`);
        };
        // An event rule's list ends where the block's next clause opens.
        const atEnd = () => this.atClauseKeyword() || this.isKw('meta') || this.isKw('example');
        const eventRule = () => {
            const { line, col } = this.next(), at = this.peek();
            const on = this.parseCheckpointName();
            if (!KEYWORD_CHECKPOINTS.includes(on)) throw this.err(`A keyword's event rule cannot run at '${on}' (one of: ${KEYWORD_CHECKPOINTS.join(', ')})`, at);
            const priority = this.isKw('priority') ? this.parsePriority() : null;
            let when = null;
            if (this.isKw('when')) { this.next(); when = this.parsePredicate(); }
            this.expectKw('then');
            events.push({ on, priority, branches: [{ when, actions: this.parseActionList(atEnd) }], line, col });
        };
        while (!this.isPunct('}')) {
            if (this.atEof()) throw this.err("Unterminated keyword (expected '}')");
            if (this.isKw('meta')) {
                if (holder.meta) throw this.err(`Keyword "${name}" has a second 'meta' block: write everything in one`);
                this.parseClause(holder);
            } else if (this.isKw('example')) examples.push(this.parseExample(params));
            else if (this.isKw('on')) eventRule();
            else {
                let when = null;
                if (this.isKw('when')) { this.next(); when = this.parsePredicate(); this.expectKw('then'); }
                statement(when);
                while (this.isPunct(';')) { this.next(); if (this.isPunct('}') || this.isKw('on')) break; statement(when); }
            }
        }
        this.next();
        this.params = outer;
        const ref = holder.meta?.ref ?? `kw:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`;
        const mk = (suffix, on, phases, branches) => ({ type: 'Rule', kind, name: `${name} (keyword ${suffix})`, tier: null, on, priority: null,
            meta: { page: holder.meta?.page ?? null, ref, source: holder.meta?.source ?? null, phases }, replaces: null, branches,
            params, keyword: name, line: kw.line, col: kw.col });
        const rules = [];
        if (groups.builtins.length) rules.push(mk('built-ins', 'ship_build.HULL', ['BUILD'], groups.builtins));
        if (groups.componentModifiers.length) rules.push(mk('component modifiers', 'ship_build.HULL', ['DERIVE'], groups.componentModifiers));
        if (groups.actions.length) rules.push(mk('actions', 'ship_build.HULL', ['PLAY'], groups.actions));
        if (groups.stats.length) rules.push(mk('stats', 'ship_build.COMPONENTS', ['DERIVE'], groups.stats));
        if (groups.modifiers.length) rules.push(mk('modifiers', 'ship_build.MODIFIERS', ['PLAY'], groups.modifiers));
        if (groups.check.length) rules.push(mk('check', 'ship_build.VALIDATE', ['BUILD'], groups.check));
        events.forEach(({ on, priority, branches, line, col }, i) => {
            const rule = mk(`event ${i + 1}`, on, ['PLAY'], branches);
            rules.push({ ...rule, priority, line, col, meta: { ...rule.meta, ...(holder.meta?.always ? { always: true } : {}) } });
        });
        if (!rules.length) throw new DslError(`Keyword "${name}" does nothing (add a statement, or a note "…")`, kw.line, kw.col);
        return { type: 'Keyword', name, kind, params, ref, examples, rules, line: kw.line, col: kw.col };
    }

    // example "label" [(args)] { given <fact> <value> … expect … } — a small ship carrying the keyword and what must
    // come out (run by runKeywordExamples, lib/keyword-examples.mjs; never part of a ship build).
    //   given category "GC" | hull_class "cruiser" | faction "Ork" | location "dorsal" | craftsmanship "Good" | variable 2
    //         | house_rules | in "circumstance" | toggle "id" on|off | part "<record id>" [count n] [at "prow"]
    //         | pool "morale" 75 | status "Crippled" | crew_rating 40, then apply <effect> | tick, in order; dice "label" n   (in play: run through the kernel)
    //   expect stat("armour") ±n | modify <target> ±n | ±NdM [for …] | finding ["kind"] | no finding | builtin "<record id>" [count n]
    //         | event lose|restore [<pool>] n | pool "morale" 72 | status "Shaken" | no status "Shaken" | fired | not fired
    parseExample(params) {
        const kw = this.expectKw('example');
        const label = this.expectString('a quoted example name');
        const args = [];
        const number = () => {
            const neg = this.isOp('-') ? (this.next(), -1) : (this.isOp('+') ? (this.next(), 1) : 1);
            const n = this.peek();
            if (n.type !== 'number') throw this.err('Expected a number');
            return neg * this.next().value;
        };
        if (this.isPunct('(')) {
            this.next();
            while (!this.isPunct(')')) { args.push(number()); if (this.isPunct(',')) this.next(); }
            this.next();
        }
        if (args.length > params.length) throw this.err(`Example "${label}" gives ${args.length} values; the keyword takes ${params.length}`, kw);
        this.expectPunct('{');
        const given = { ship: {}, part: {}, parts: [], circumstances: [], toggles: {}, pools: [], statuses: [], crewRating: null, play: [], dice: [] }, expect = [];
        const nextClause = () => this.isKw('given') || this.isKw('expect');
        const STRINGS = { category: 'ship', hull_class: 'ship', faction: 'ship', location: 'part', craftsmanship: 'part', type: 'part' };
        while (!this.isPunct('}')) {
            if (this.atEof()) throw this.err("Unterminated example (expected '}')");
            if (this.isKw('given')) {
                this.next();
                const t = this.peek();
                if (t.type !== 'ident') throw this.err('Expected what is given');
                this.next();
                if (['pool', 'status', 'crew_rating'].includes(t.value) && given.play.length) throw this.err(`'given ${t.value}' is how the ship starts: it goes before every 'given apply' and 'given tick'`, t);
                if (Object.hasOwn(STRINGS, t.value)) given[STRINGS[t.value]][t.value] = this.expectString('a quoted value');
                else if (t.value === 'variable') given.part.variable = number();
                else if (t.value === 'house_rules') given.ship.houseRules = true;
                else if (t.value === 'in') given.circumstances.push(this.expectString('a circumstance'));
                else if (t.value === 'toggle') { const id = this.expectString('a toggle id'); if (!this.isKw('on') && !this.isKw('off')) throw this.err("Expected 'on' or 'off'"); given.toggles[id] = this.next().value === 'on'; }
                else if (t.value === 'part') {
                    const o = { ref: this.expectString('a record id'), count: 1, at: null };
                    for (;;) {
                        if (this.isKw('count')) { this.next(); o.count = number(); }
                        else if (this.isKw('at')) { this.next(); o.at = this.expectString('a slot'); }
                        else break;
                    }
                    given.parts.push(o);
                } else if (t.value === 'pool') { const pool = this.expectString('a quoted pool'); given.pools.push([pool, number()]); }
                else if (t.value === 'status') given.statuses.push(this.expectString('a quoted status'));
                else if (t.value === 'crew_rating') given.crewRating = number();
                else if (t.value === 'tick') given.play.push({ tick: true });
                else if (t.value === 'dice') { const die = this.expectString('the label of a die'); given.dice.push([die, number()]); }
                else if (t.value === 'apply') {
                    // the effect goes to the kernel as text, as a caller sends it, so a parameter of the keyword means nothing in it
                    const from = this.pos, outer = this.params;
                    this.params = null;
                    const action = this.parseEffect(nextClause);
                    this.params = outer;
                    given.play.push({ text: this.toks.slice(from, this.pos).map(written).join(' '), action });
                } else throw this.err(`Unknown given '${t.value}' (category, hull_class, faction, location, craftsmanship, type, variable, house_rules, in, toggle, part, pool, status, crew_rating, apply, tick, dice)`, t);
            } else if (this.isKw('expect')) {
                this.next();
                if (this.isKw('no')) {
                    this.next();
                    if (this.isKw('finding')) { this.next(); expect.push({ what: 'no_finding' }); }
                    else if (this.isKw('status')) { this.next(); expect.push({ what: 'no_status', name: this.expectString('a quoted status') }); }
                    else throw this.err("Expected 'finding' or 'status' after 'expect no'");
                } else if (this.isKw('event')) {
                    this.next();
                    const kind = this.parseWord(['lose', 'restore'], 'event kind');
                    const pool = this.peek().type === 'ident' ? this.parsePool() : null;
                    expect.push({ what: 'event', kind, pool, amount: number() });
                } else if (this.isKw('pool')) { this.next(); const pool = this.expectString('a quoted pool'); expect.push({ what: 'pool', pool, value: number() }); }
                else if (this.isKw('status')) { this.next(); expect.push({ what: 'status', name: this.expectString('a quoted status') }); }
                else if (this.isKw('fired')) { this.next(); expect.push({ what: 'fired' }); }
                else if (this.isKw('not')) { this.next(); this.expectKw('fired'); expect.push({ what: 'not_fired' }); }
                else if (this.isKw('finding')) { this.next(); expect.push({ what: 'finding', kind: this.peek().type === 'string' ? this.next().value : null }); }
                else if (this.isKw('builtin')) { this.next(); const e = { what: 'builtin', ref: this.expectString('a record id'), count: null }; if (this.isKw('count')) { this.next(); e.count = number(); } expect.push(e); }
                else if (this.isKw('modify')) {
                    this.next();
                    const target = this.parseTypedTarget();
                    const e = { what: 'modify', target, value: 0, dice: null, receiver: null };
                    const sign = this.isOp('-') ? -1 : 1;
                    if ((this.isOp('-') || this.isOp('+')) && this.peek(1)?.type === 'dice') this.next();
                    if (this.peek().type === 'dice') {              // a die the entry carries (never rolled): +1d5, -1d10+2
                        const d = this.next();
                        let bonus = 0;
                        if ((this.isOp('+') || this.isOp('-')) && this.peek(1)?.type === 'number') { const sg = this.next().value === '-' ? -1 : 1; bonus = sg * this.next().value; }
                        e.dice = { count: d.count, sides: d.sides, bonus, ...(sign < 0 ? { negative: true } : {}) };
                    } else e.value = number();
                    if (this.isKw('for')) { const a = this.parseModifyClauses({ receiver: null }); e.receiver = a.receiver; }
                    expect.push(e);
                } else if (this.isKw('stat')) {
                    const target = this.parseTypedTarget();
                    if (target.kind !== 'stat') throw this.err('Expected stat("…")');
                    expect.push({ what: 'stat', stat: target.args[0], value: number() });
                } else throw this.err("Expected stat(…), modify …, finding, no finding, builtin, event, pool, status, no status, fired or not fired after expect");
            } else throw this.err("Expected 'given' or 'expect' in an example");
            if (this.isPunct(';')) this.next();
        }
        this.next();
        if (!expect.length) throw new DslError(`Example "${label}" expects nothing`, kw.line, kw.col);
        return { label, args, given, expect, line: kw.line, col: kw.col };
    }

    // A typed target: stat("armour") | test("Skill"[, "Spec"]) | action("id") | attack("bs"[, "Weapon type"]) |
    // achievement("Type") | loss("morale"[, "cause"]) | table("id") | incoming(<target>). Names are checked by the compiler.
    parseTypedTarget(inner = false) {
        const t = this.peek();
        const kinds = [...Object.keys(TARGET_KINDS), 'incoming'];
        if (t.type !== 'ident' || !kinds.includes(t.value)) throw this.err(`Expected what is modified (${kinds.map((k) => `${k}(…)`).join(', ')})`);
        this.next();
        this.expectPunct('(');
        if (t.value === 'incoming') {
            if (inner) throw this.err('incoming() cannot be nested', t);
            const of = this.parseTypedTarget(true);
            this.expectPunct(')');
            return { kind: 'incoming', of };
        }
        const args = [this.expectString('a quoted name')];
        while (this.isPunct(',')) { this.next(); args.push(this.expectString('a quoted name')); }
        this.expectPunct(')');
        const def = TARGET_KINDS[t.value];
        if (args.length < def.min || args.length > def.max) throw this.err(`${t.value}() takes ${def.min === def.max ? def.min : `${def.min} or ${def.max}`} name${def.max === 1 ? '' : 's'}`, t);
        return { kind: t.value, args };
    }

    // modify <target> ([+|-]<expr | dice> | = <expr>) [for <receiver>] [per degree] [min <expr>] [arc "prow"] [group "…"] [label "…"] [text "…"]
    parseModify() {
        const a = { type: 'Action', action: 'modify', target: this.parseTypedTarget(), value: null, dice: null, receiver: null,
            set: null, per: null, min: null, arc: null, group: null, label: null, text: null, condition: null };
        if (this.isOp('=')) { this.next(); a.set = this.parseExpr(); a.value = { type: 'Number', value: 0 }; return this.parseModifyClauses(a); }
        if (this.isOp('+')) this.next();
        const neg = this.isOp('-') && this.peek(1)?.type === 'dice';
        if (neg) this.next();
        if (this.peek().type === 'dice') {                        // a die is kept, never rolled at build time
            const d = this.next();
            let bonus = 0;
            if ((this.isOp('+') || this.isOp('-')) && this.peek(1)?.type === 'number') { const sign = this.next().value === '-' ? -1 : 1; bonus = sign * this.next().value; }
            a.dice = { count: d.count, sides: d.sides, bonus, ...(neg ? { negative: true } : {}) };
            a.value = { type: 'Number', value: 0 };
        } else a.value = this.parseExpr();
        return this.parseModifyClauses(a);
    }
    parseModifyClauses(a) {
        for (;;) {
            if (this.isKw('for')) {
                this.next();
                const r = this.peek();
                if (r.type !== 'ident' || !Object.hasOwn(RECEIVER_KINDS, r.value)) throw this.err(`Expected who receives it (${Object.keys(RECEIVER_KINDS).join(', ')})`);
                this.next();
                const def = RECEIVER_KINDS[r.value];
                a.receiver = { kind: r.value };
                if (def && !(def.optional && !this.isPunct('('))) {
                    this.expectPunct('(');
                    if (def.number) { const n = this.peek(); if (n.type !== 'number') throw this.err('Expected a range (a number)'); a.receiver.range = this.next().value; }
                    else a.receiver.name = this.expectString('a quoted name');
                    this.expectPunct(')');
                }
            }
            else if (this.isKw('per')) { this.next(); this.expectKw('degree'); a.per = 'degree'; }
            else if (this.isKw('min')) { this.next(); a.min = this.parseExpr(); }
            else if (this.isKw('arc')) { this.next(); a.arc = this.expectString('an arc'); }
            else if (this.isKw('group')) { this.next(); a.group = this.expectString('a modifier group'); }
            else if (this.isKw('label')) { this.next(); a.label = this.expectString('a label'); }
            else if (this.isKw('text')) { this.next(); a.text = this.expectString('the sentence'); }
            else break;
        }
        return a;
    }

    // action "Name" { type <Type>  [attack] [subtype <name>]*  [granted] [meta { … }] [input <kind>, …]
    //                 [test "Skill" <expr> [with stat("…")] [opposed "Skill" [with stat("…")]]]
    //                 [success then …] [per degree then …] [failure then …] }
    //   `attack` is sugar for `subtype attack` — the key subtype many rules read. Which types exist depends on
    //   the rule system, so the compiler checks the type (`typeAt` is its position).
    parseActionDecl() {
        const kw = this.expectKw('action');
        const name = this.expectString('a quoted action name');
        this.expectPunct('{');
        const decl = {
            type: 'ActionDecl', name, actionType: null, typeAt: null, subtypes: [], granted: false, meta: null, inputs: [],
            test: null, outcomes: { success: null, perDegree: null, failure: null }, line: kw.line, col: kw.col,
        };
        const addSub = (s) => { if (!decl.subtypes.includes(s)) decl.subtypes.push(s); };
        const outcome = (key, clause, at) => {
            if (decl.outcomes[key]) throw this.err(`Duplicate '${clause}' clause`, at);
            this.expectKw('then');
            decl.outcomes[key] = this.parseActionList(() => this.atActionBodyKeyword());
        };
        while (!this.isPunct('}')) {
            if (this.atEof()) throw this.err("Unterminated action (expected '}')");
            const at = this.peek();
            if (!this.atActionBodyKeyword()) {
                throw this.err("Unexpected clause in action body (expected 'type', 'attack', 'subtype', 'granted', 'meta', 'input', 'test', 'success', 'per degree' or 'failure')");
            }
            if (at.value === 'meta') { decl.meta = this.parseMeta(); continue; }
            this.next();
            switch (at.value) {
                case 'type': {
                    const t = this.peek();
                    if (t.type !== 'ident') throw this.err('Expected an action type after type');
                    this.next();
                    decl.actionType = t.value;
                    decl.typeAt = { line: t.line, col: t.col };
                    break;
                }
                case 'attack': addSub('attack'); break;
                case 'subtype': {
                    const t = this.peek();
                    if (t.type !== 'ident' && t.type !== 'string') throw this.err('Expected a subtype name after subtype');
                    this.next();
                    addSub(t.value);
                    break;
                }
                case 'granted': decl.granted = true; break;
                case 'input':
                    decl.inputs.push(this.parseInputKind());
                    while (this.isPunct(',')) { this.next(); decl.inputs.push(this.parseInputKind()); }
                    break;
                case 'test':
                    if (decl.test) throw this.err("Duplicate 'test' clause", at);
                    decl.test = this.parseActionTest();
                    break;
                case 'success': outcome('success', 'success', at); break;
                case 'per': this.expectKw('degree'); outcome('perDegree', 'per degree', at); break;
                case 'failure': outcome('failure', 'failure', at); break;
            }
        }
        this.expectPunct('}');
        if (!decl.actionType) throw new DslError(`Action "${name}" is missing a 'type' clause`, kw.line, kw.col);
        return decl;
    }

    atActionBodyKeyword() { const t = this.peek(); return t.type === 'ident' && ACTION_BODY_KEYWORDS.has(t.value); }

    parseInputKind() {
        const t = this.peek();
        if (t.type !== 'ident') throw this.err(`Expected an input (${ACTION_INPUTS.join(', ')})`);
        if (!ACTION_INPUTS.includes(t.value)) throw this.err(`Unknown input '${t.value}' (one of: ${ACTION_INPUTS.join(', ')})`);
        return this.next().value;
    }

    // "Skill" <modifier-expr> [with stat("…")] [opposed "Skill" [with stat("…")]]
    parseActionTest() {
        const skill = this.expectString('the skill or characteristic to test');
        const modifier = this.parseExpr();
        const stat = this.parseWithStat();
        let opposed = null;
        if (this.isKw('opposed')) {
            this.next();
            const other = this.expectString("the opponent's skill or characteristic");
            opposed = { skill: other, stat: this.parseWithStat() };
        }
        return { skill, modifier, stat, opposed };
    }

    // [with stat("…")] — a ship stat used in place of a characteristic; null when absent
    parseWithStat() {
        if (!this.isKw('with')) return null;
        this.next();
        this.expectKw('stat');
        this.expectPunct('(');
        const stat = this.expectString('a stat name');
        this.expectPunct(')');
        return stat;
    }

    // spec_list "Name" [open] { "A", "B", … } — a SPECIALIZATION SET for a
    // specialist talent/skill (e.g. Weapon Training's weapon groups). `open`
    // marks lists the rulebook leaves extensible ("Other…", GM's discretion):
    // consumers offer the options AND a write-in. Same-named declarations
    // MERGE (union) across rule layers, so campaign DSL can add a new weapon
    // group without restating the core list.
    parseSpecList() {
        const kw = this.expectKw('spec_list');
        const name = this.expectString('a quoted specialization-set name');
        const open = this.isKw('open') ? (this.next(), true) : false;
        this.expectPunct('{');
        const options = [];
        while (!this.isPunct('}')) {
            if (this.atEof()) throw this.err("Unterminated spec_list (expected '}')");
            options.push(this.expectString('a quoted specialization option'));
            if (this.isPunct(',')) this.next();
        }
        this.expectPunct('}');
        if (!options.length && !open) throw this.err(`spec_list "${name}" is empty and not open — it can never be satisfied`);
        return { type: 'SpecList', name, options, open, line: kw.line, col: kw.col };
    }

    // roll_table "Name" { die 1d10  <lo>[-<hi>]: "text" [=> "Status", …] [then <action>; …]  … }
    parseTable() {
        const kw = this.expectKw('roll_table');
        const name = this.expectString('a quoted table name');
        this.expectPunct('{');
        this.expectKw('die');
        const dieTok = this.peek();
        if (dieTok.type !== 'dice') throw this.err('Expected a dice literal (e.g. 1d10) after die');
        this.next();
        const rows = [];
        while (!this.isPunct('}')) {
            if (this.atEof()) throw this.err("Unterminated roll_table (expected '}')");
            rows.push(this.parseTableRow());
        }
        this.expectPunct('}');
        return { type: 'Table', name, die: { count: dieTok.count, sides: dieTok.sides }, rows, line: kw.line, col: kw.col };
    }

    parseTableRow() {
        const lo = this.peek();
        if (lo.type !== 'number') throw this.err('Expected a roll value (e.g. 1 or 1-2) for a table row');
        this.next();
        let hi = lo.value;
        if (this.isOp('-')) {
            this.next();
            const h = this.peek();
            if (h.type !== 'number') throw this.err('Expected the end of a roll range after -');
            this.next();
            hi = h.value;
        }
        this.expectPunct(':');
        const text = this.expectString('the row outcome text');
        const statuses = [];
        if (this.isOp('=>')) {                          // optional statuses applied to the target
            this.next();
            statuses.push(this.expectString('a status name'));
            while (this.isPunct(',')) { this.next(); statuses.push(this.expectString('a status name')); }
        }
        const row = { lo: lo.value, hi, text, statuses };
        if (this.isKw('then')) { this.next(); row.actions = this.parseActionList(); }   // effects the row carries
        if (this.isPunct(';')) this.next();             // optional row separator
        return row;
    }

    parseRule() {
        const kindTok = this.peek();
        if (kindTok.type !== 'ident' || !RULE_KINDS.has(kindTok.value)) {
            throw this.err('Expected a rule kind (quality | talent | trait | circumstance | condition | configuration | mechanic | miscellaneous | component | hull | ship)');
        }
        this.next();
        const name = this.expectString('a quoted rule name');

        const rule = {
            type: 'Rule', kind: kindTok.value, name,
            tier: null, on: null, priority: null, meta: null, replaces: null, branches: [],
            line: kindTok.line, col: kindTok.col,
        };

        if (this.isKw('tier')) {
            this.next();
            const n = this.peek();
            if (n.type !== 'number') throw this.err('Expected an integer after tier');
            this.next();
            rule.tier = n.value;
        }

        this.expectPunct('{');
        while (!this.isPunct('}')) {
            if (this.atEof()) throw this.err("Unterminated rule body (expected '}')");
            this.parseClause(rule);
        }
        this.expectPunct('}');

        if (!rule.on) throw new DslError(`Rule "${name}" is missing an 'on <checkpoint>' clause`, rule.line, rule.col);
        if (!rule.branches.length) throw new DslError(`Rule "${name}" is missing a 'then ...' clause`, rule.line, rule.col);

        // Convenience aliases for the common single-branch case.
        if (rule.branches.length === 1) {
            rule.when = rule.branches[0].when;
            rule.actions = rule.branches[0].actions;
        }
        return rule;
    }

    // The checkpoint after `on`. Namespaced pipelines (Phase 3): `on test.MODIFIERS`. A bare name belongs to the default
    // `attack` pipeline; an explicit `attack.` prefix is accepted and normalised away by the compiler.
    parseCheckpointName() {
        const cp = this.peek();
        if (cp.type !== 'ident') throw this.err('Expected a checkpoint name after on');
        this.next();
        if (!(this.isPunct('.') && this.peek(1)?.type === 'ident')) return cp.value;
        this.next();
        return `${cp.value}.${this.next().value}`;
    }

    // priority <INT>, with the parser at `priority`
    parsePriority() {
        this.next();
        const n = this.peek();
        if (n.type !== 'number') throw this.err('Expected an integer after priority');
        this.next();
        return n.value;
    }

    // Rule-level clauses (`on`, `priority`) and `when …? then …` branches.
    parseClause(rule) {
        const t = this.peek();
        if (this.isKw('on')) {
            this.next();
            const name = this.parseCheckpointName();
            if (rule.on) throw this.err("Duplicate 'on' clause", t);
            rule.on = name;
        } else if (this.isKw('replaces')) {
            // replaces "<package>/<rule-id>" — layered-registry override (Phase 3):
            // when this rule's layer is active, the named rule's effects are
            // dropped entirely (the static, id-based successor to `suppress`).
            this.next();
            (rule.replaces ??= []).push(this.expectString('a qualified rule id (e.g. "dh2.core.mechanics/jam")'));
        } else if (this.isKw('priority')) {
            rule.priority = this.parsePriority();
        } else if (this.isKw('meta')) {
            // meta { page <INT> [ref "…"] [source "…"] [phase "…"]… [always] } — rule-level provenance.
            // `source` overrides the package's source book for this rule. `phase`
            // (repeatable) declares when a rule runs: BUILD (checks, editor only),
            // DERIVE (fixed stat contributions) or PLAY (situational); consumers
            // register only the phases they need. Absent = untagged (meta.phases unset).
            // `always`: a rule bound to a component runs in play even while that component does not work.
            rule.meta = this.parseMeta();
        } else if (this.isKw('when')) {
            this.next();
            const when = this.parsePredicate();
            if (!this.isKw('then')) throw this.err("Expected 'then' after a 'when' condition");
            this.next();
            rule.branches.push({ when, actions: this.parseActionList() });
        } else if (this.isKw('then')) {
            this.next();
            rule.branches.push({ when: null, actions: this.parseActionList() });
        } else {
            throw this.err(`Unexpected '${t.value ?? t.type}' in rule body (expected on | priority | meta | replaces | when | then)`);
        }
    }

    // meta { … }, with the parser at `meta` (rules and action declarations share it)
    parseMeta() {
        this.next();
        this.expectPunct('{');
        const meta = { page: null, ref: null, source: null };
        while (!this.isPunct('}')) {
            if (this.atEof()) throw this.err("Unterminated meta (expected '}')");
            if (this.isKw('page')) {
                this.next();
                const n = this.peek();
                if (n.type !== 'number') throw this.err('Expected a page number after page');
                this.next();
                meta.page = n.value;
            } else if (this.isKw('ref')) { this.next(); meta.ref = this.expectString('a reference string'); }
            else if (this.isKw('source')) { this.next(); meta.source = this.expectString('a source book name'); }
            else if (this.isKw('phase')) {
                this.next();
                const at = this.peek();
                const ph = this.expectString('a phase (BUILD, DERIVE or PLAY)');
                if (!RULE_PHASES.includes(ph)) throw this.err(`Unknown phase "${ph}" (expected BUILD, DERIVE or PLAY)`, at);
                meta.phases ??= [];
                if (!meta.phases.includes(ph)) meta.phases.push(ph);
            }
            else if (this.isKw('always')) { this.next(); meta.always = true; }
            else throw this.err("Unexpected clause in meta body (expected 'page', 'ref', 'source', 'phase' or 'always')");
        }
        this.expectPunct('}');
        return meta;
    }

    /** action { ";" action }. `atEnd` says whether the parser is at a word that opens the surrounding body's next clause.
     *  An action that holds a list of its own (`on_pass`) gets the same `atEnd`, so both lists end at that word. */
    parseActionList(atEnd = () => this.atClauseKeyword()) {
        const actions = [this.parseAction(atEnd)];
        while (this.isPunct(';')) {
            this.next();
            if (this.isPunct('}') || atEnd()) break; // trailing ';' before a new branch / end
            if (this.peek().type === 'number') break;               // … or before a roll_table's next row
            actions.push(this.parseAction(atEnd));
        }
        return actions;
    }

    atClauseKeyword() {
        return this.isKw('on') || this.isKw('priority') || this.isKw('when') || this.isKw('then');
    }

    // --- predicates (boolean) ------------------------------------------------
    parsePredicate() { return this.parseOr(); }

    parseOr() {
        let left = this.parseAnd();
        while (this.isKw('or')) { this.next(); left = { type: 'Logical', op: 'or', left, right: this.parseAnd() }; }
        return left;
    }
    parseAnd() {
        let left = this.parseNot();
        while (this.isKw('and')) { this.next(); left = { type: 'Logical', op: 'and', left, right: this.parseNot() }; }
        return left;
    }
    parseNot() {
        if (this.isKw('not')) { this.next(); return { type: 'Unary', op: 'not', operand: this.parseNot() }; }
        return this.parseComparison();
    }
    parseComparison() {
        const left = this.parseAtomPred();
        const t = this.peek();
        if (t.type === 'op' && COMPARE_OPS.has(t.value)) {
            this.next();
            return { type: 'Comparison', op: t.value, left, right: this.parseValue() };
        }
        return left;
    }
    parseAtomPred() {
        if (this.isPunct('(')) {
            this.next();
            const inner = this.parsePredicate();
            this.expectPunct(')');
            return inner;
        }
        return this.parseValue();
    }

    // --- arithmetic expressions (action values) ------------------------------
    parseExpr() { return this.parseAdd(); }
    parseAdd() {
        let left = this.parseMul();
        while (this.isOp('+') || this.isOp('-')) {
            const op = this.next().value;
            left = { type: 'Binary', op, left, right: this.parseMul() };
        }
        return left;
    }
    parseMul() {
        let left = this.parseUnary();
        while (this.isOp('*') || this.isOp('/')) {
            const op = this.next().value;
            left = { type: 'Binary', op, left, right: this.parseUnary() };
        }
        return left;
    }
    parseUnary() {
        if (this.isOp('-')) { this.next(); return { type: 'Unary', op: 'neg', operand: this.parseUnary() }; }
        return this.parseFactor();
    }
    parseFactor() {
        if (this.isPunct('(')) {
            this.next();
            const e = this.parseExpr();
            this.expectPunct(')');
            return e;
        }
        return this.parseValue();
    }

    // --- shared value/atom ---------------------------------------------------
    parseValue() {
        const t = this.peek();
        if (t.type === 'number') { this.next(); return { type: 'Number', value: t.value }; }
        if (t.type === 'string') { this.next(); return { type: 'String', value: t.value }; }
        if (t.type === 'dice') { this.next(); return { type: 'Dice', count: t.count, sides: t.sides }; }
        if (t.type === 'ident') {
            if (t.value === 'true' || t.value === 'false') { this.next(); return { type: 'Boolean', value: t.value === 'true' }; }
            // a keyword's parameter (keyword "Name" (n) { … }): the number its carrier supplies
            if (this.params?.has(t.value) && !this.isPunct('(', 1) && !this.isPunct('.', 1)) { this.next(); return { type: 'Param', name: t.value }; }
            this.next();
            // Scoped path (Stage 2): `scope.fact` or `scope.fn(args)` — e.g.
            // target.tb, weapon.pen, opposing_weapon.has_quality("Force"). The
            // scope's validity is checked by the compiler, not here.
            let scope = null, name = t.value;
            if (this.isPunct('.') && this.peek(1)?.type === 'ident') {
                this.next();                                   // the '.'
                scope = name;
                name = this.next().value;
            }
            if (this.isPunct('(')) {
                this.next();
                const args = [];
                if (!this.isPunct(')')) {
                    args.push(this.parseExpr());
                    while (this.isPunct(',')) { this.next(); args.push(this.parseExpr()); }
                }
                this.expectPunct(')');
                return scope ? { type: 'Call', scope, name, args } : { type: 'Call', name, args };
            }
            return scope ? { type: 'Identifier', scope, name } : { type: 'Identifier', name };
        }
        throw this.err(`Expected a value, got '${t.value ?? t.type}'`);
    }

    // --- actions -------------------------------------------------------------
    parseAction(atEnd) {
        const t = this.peek();
        if (t.type !== 'ident') throw this.err('Expected an action');
        const kw = t.value;

        switch (kw) {
            case 'add': {
                this.next();
                this.expectKw('modifier');
                const name = this.expectString('a modifier name');
                if (!this.isOp('=')) throw this.err("Expected '=' after modifier name");
                this.next();
                return { type: 'Action', action: 'add_modifier', name, value: this.parseExpr() };
            }
            case 'set': {
                // `set modifier "key" = e` (named to-hit/damage modifier) or the
                // generic Stage-3 form `set <slot> (=|+=) e` over the registered
                // SLOT table (vocabulary.mjs). The old specials (pen,
                // jam_threshold, scatter, damage_type, …) ARE slots now — the
                // grammar is uniform; the compiler validates slot names/modes.
                this.next();
                if (this.isKw('modifier')) {
                    this.next();
                    const name = this.expectString('a modifier name');
                    if (!this.isOp('=')) throw this.err("Expected '=' after modifier name");
                    this.next();
                    return { type: 'Action', action: 'set_modifier', name, value: this.parseExpr() };
                }
                if (this.isKw('change')) {               // set change = e — intercept (ship_change.BEFORE)
                    this.next();
                    if (!this.isOp('=')) throw this.err("Expected '=' after 'set change'");
                    this.next();
                    return { type: 'Action', action: 'set_change', value: this.parseExpr() };
                }
                if (this.isKw('counter')) {              // set counter "name" (=|+=) e
                    this.next();
                    const name = this.expectString('a counter name');
                    if (!this.isOp('=') && !this.isOp('+=')) throw this.err("Expected '=' or '+=' after the counter's name");
                    return { type: 'Action', action: 'set_counter', name, op: this.next().value, value: this.parseExpr() };
                }
                const slotTok = this.peek();
                if (slotTok.type !== 'ident') throw this.err("Expected 'modifier' or a slot name after 'set'");
                this.next();
                let op;
                if (this.isOp('+=')) op = '+=';
                else if (this.isOp('=')) op = '=';
                else throw this.err(`Expected '=' or '+=' after slot '${slotTok.value}'`);
                this.next();
                return { type: 'Action', action: 'set_slot', slot: slotTok.value, op, value: this.parseExpr() };
            }
            case 'cancel': {
                this.next();
                if (this.isKw('change')) { this.next(); return { type: 'Action', action: 'cancel_change' }; }
                this.expectKw('modifier');
                return { type: 'Action', action: 'cancel_modifier', name: this.expectString('a modifier name') };
            }
            case 'multiply_hits': { this.next(); return { type: 'Action', action: 'multiply_hits', value: this.parseExpr() }; }
            case 'floor_die': { this.next(); return { type: 'Action', action: 'floor_die', value: this.parseExpr() }; }
            case 'cap_die': { this.next(); return { type: 'Action', action: 'cap_die', value: this.parseExpr() }; }
            case 'emit': {
                this.next();
                const name = this.expectString('an effect name');
                let text = null;
                if (this.isPunct(',')) { this.next(); text = this.expectString('effect description text'); }
                return { type: 'Action', action: 'emit', name, text };
            }
            case 'suppress': {                           // suppress "Jam" — skip another rule this checkpoint run
                this.next();
                return { type: 'Action', action: 'suppress', name: this.expectString('the name of a rule to suppress') };
            }
            case 'flag': {                               // generic Stage-3 form: flag <name>
                this.next();
                const t2 = this.peek();
                if (t2.type !== 'ident') throw this.err('Expected a flag name after flag');
                this.next();
                return { type: 'Action', action: 'set_flag', flag: t2.value };
            }
            case 'corrode': { this.next(); return { type: 'Action', action: 'corrode', value: this.parseExpr() }; }
            case 'declare': { this.next(); return this.parseDeclared(atEnd); }
            case 'bump_quality': {                       // bump_quality "Blast" by <expr>
                this.next();
                const name = this.expectString('a quality name');
                this.expectKw('by');
                return { type: 'Action', action: 'bump_quality', name, value: this.parseExpr() };
            }
            case 'add_quality': {                        // add_quality "Recharge"
                this.next();
                return { type: 'Action', action: 'add_quality', name: this.expectString('a quality name') };
            }
            case 'modify': { this.next(); return this.parseModify(); }
            case 'note': {                               // note "…" [label "…"] [group "…"] — prose the sheet shows, never a number
                this.next();
                const a = { type: 'Action', action: 'note', text: this.expectString('the note'), group: null, label: null, condition: null };
                for (;;) {
                    if (this.isKw('group')) { this.next(); a.group = this.expectString('a modifier group'); }
                    else if (this.isKw('label')) { this.next(); a.label = this.expectString('a label'); }
                    else break;
                }
                return a;
            }
            case 'require_test': { this.next(); return this.parseRequireTest(atEnd); }
            case 'roll_on': { this.next(); return this.parseRollOn(); }
            case 'apply_status': { this.next(); return this.parseApplyStatus(); }
            case 'clear_status': {                       // clear_status "On Fire" — the actor loses the condition
                this.next();
                return { type: 'Action', action: 'clear_status', name: this.expectString('a status name') };
            }
            // --- a ship in play: effects (one record each) ---
            case 'lose': {                               // lose <pool> <expr> [cause "…"]
                this.next();
                const a = { type: 'Action', action: 'lose', pool: this.parsePool(), value: this.parseExpr(), cause: null };
                if (this.isKw('cause')) { this.next(); a.cause = this.expectString('a cause'); }
                return a;
            }
            case 'restore': { this.next(); return { type: 'Action', action: 'restore', pool: this.parsePool(), value: this.parseExpr() }; }
            case 'component': { this.next(); return this.parseComponentEffect(); }
            // --- and intercepts: what a ship_change.BEFORE rule does to the change (the compiler checks where) ---
            case 'reduce': {                             // reduce change by <expr> [min <expr>]
                this.next();
                this.expectKw('change');
                this.expectKw('by');
                const a = { type: 'Action', action: 'reduce_change', value: this.parseExpr(), min: null };
                if (this.isKw('min')) { this.next(); a.min = this.parseExpr(); }
                return a;
            }
            case 'replace': {                            // replace change with <effect>
                this.next();
                this.expectKw('change');
                this.expectKw('with');
                const at = this.peek();
                const effect = this.parseAction(atEnd);
                if (!EFFECT_ACTIONS.includes(effect.action)) throw this.err("Expected an effect after 'with' (lose, restore, component, set counter, apply_status, clear_status, roll_on or require_test)", at);
                return { type: 'Action', action: 'replace_change', effect };
            }
            default:
                throw this.err(`Unknown action '${kw}'`);
        }
    }

    /** One effect statement outside a rule. Its `on_pass` list may hold effects and `emit` only: nothing else has a meaning there. */
    parseEffect(atEnd) {
        const at = this.peek();
        const action = this.parseAction(atEnd);
        if (!EFFECT_ACTIONS.includes(action.action)) throw this.err('Expected an effect (lose, restore, component, set counter, apply_status, clear_status, roll_on or require_test)', at);
        const check = (actions) => {
            for (const a of actions) {
                if (a.action !== 'emit' && !EFFECT_ACTIONS.includes(a.action)) throw this.err(`An effect's on_pass list may hold only effects and 'emit', not '${a.action}'`, at);
                check(a.onPass ?? []);
            }
        };
        check(action.onPass ?? []);
        return action;
    }

    /** One word from a fixed list, or an error that shows the list. */
    parseWord(list, what) {
        const t = this.peek();
        if (t.type !== 'ident') throw this.err(`Expected a ${what} (one of: ${list.join(', ')})`);
        if (!list.includes(t.value)) throw this.err(`Unknown ${what} '${t.value}' (one of: ${list.join(', ')})`);
        return this.next().value;
    }
    parsePool() { return this.parseWord(LOSS_POOLS, 'pool'); }

    // component <selector> ( becomes <state> | gains <flag> | loses <flag> )
    parseComponentEffect() {
        const selector = this.parseSelector();
        const a = { type: 'Action', action: 'component', selector };
        if (this.isKw('becomes')) { this.next(); a.state = this.parseWord(COMPONENT_STATES, 'component state'); }
        else if (this.isKw('gains') || this.isKw('loses')) { a.on = this.next().value === 'gains'; a.flag = this.parseWord(COMPONENT_FLAGS, 'component flag'); }
        else throw this.err("Expected 'becomes', 'gains' or 'loses' after the component");
        return a;
    }

    // chosen | this | struck | random ["type"] | named("…") | of_type("…")
    parseSelector() {
        const t = this.peek();
        const word = t.type === 'ident' ? t.value : null;
        if (BARE_SELECTORS.includes(word)) { this.next(); return { by: word }; }
        if (word === 'random') {
            this.next();
            return this.peek().type === 'string' ? { by: 'random', type: this.next().value } : { by: 'random' };
        }
        if (word === null || !Object.hasOwn(NAMED_SELECTORS, word)) throw this.err('Expected a component selector (chosen, this, struck, random ["type"], named("…"), of_type("…"))');
        this.next();
        this.expectPunct('(');
        const text = this.expectString(`a component ${NAMED_SELECTORS[word]}`);
        this.expectPunct(')');
        return { by: word, [NAMED_SELECTORS[word]]: text };
    }

    // What follows `declare` (also the bare statements of a `keyword` block: builtin, counts_as, …).
    // Stage-3 declaration namespace — alternative surface syntax for
    // the record-producing verbs: declare test | status | table_roll |
    // armour_damage | damage | event.
    parseDeclared(atEnd) {
                if (this.isKw('test')) { this.next(); return this.parseRequireTest(atEnd); }
                if (this.isKw('status')) { this.next(); return this.parseApplyStatus(); }
                if (this.isKw('table_roll')) { this.next(); return this.parseRollOn(); }
                if (this.isKw('armour_damage')) { this.next(); return { type: 'Action', action: 'corrode', value: this.parseExpr() }; }
                if (this.isKw('damage')) {
                    // declare damage <expr> [, "reason"] — direct damage declared
                    // against the actor (Phase 4: upkeep ticks — On Fire's 1d10/round)
                    this.next();
                    const value = this.parseExpr();
                    let reason = null;
                    if (this.isPunct(',')) { this.next(); reason = this.expectString('a reason'); }
                    return { type: 'Action', action: 'declare_damage', value, reason };
                }
                if (this.isKw('smoke')) {
                    // declare smoke <radius-expr> [duration <expr>] — a smokescreen
                    // at the impact/scatter point (Smoke (X), p.149)
                    this.next();
                    const radius = this.parseExpr();
                    let duration = null;
                    if (this.isKw('duration')) { this.next(); duration = this.parseExpr(); }
                    return { type: 'Action', action: 'declare_smoke', radius, duration };
                }
                if (this.isKw('scatter_hit')) {
                    // declare scatter_hit <distance-expr> — this HIT scatters: the
                    // engine rolls the Scatter Diagram direction and attaches the
                    // displacement to the hit (Indirect (X), p.147)
                    this.next();
                    return { type: 'Action', action: 'declare_scatter_hit', value: this.parseExpr() };
                }
                if (this.isKw('finding')) {
                    // declare finding "kind" <message-expr> [value <expr>] [expected <expr>] [field <expr>] [source "…"]
                    // — a check the ship fails (ship_build.VALIDATE): slot, hull class, capacity, missing essential, …
                    // `field` names what it is about ("prow", "Plasma Drive"); `source` cites the rule.
                    this.next();
                    const kind = this.expectString('a finding kind');
                    if (this.isPunct(',')) this.next();
                    const message = this.parseExpr();
                    let value = null, expected = null, field = null, source = null;
                    for (;;) {
                        if (this.isKw('value')) { this.next(); value = this.parseExpr(); }
                        else if (this.isKw('expected')) { this.next(); expected = this.parseExpr(); }
                        else if (this.isKw('field')) { this.next(); field = this.parseExpr(); }
                        else if (this.isKw('source')) { this.next(); source = this.expectString('a citation'); }
                        else break;
                    }
                    return { type: 'Action', action: 'declare_finding', kind, message, value, expected, field, source };
                }
                if (this.isKw('modifier')) {
                    // declare modifier "target" <delta-expr> [core "stat"] [set <expr>] [text "sentence"] — one entry of the
                    // ship's modifier list (ship_build.MODIFIERS): "+10 to Ballistic Skill Tests", "+5 Detection"
                    this.next();
                    const target = this.expectString('what the modifier applies to');
                    if (this.isPunct(',')) this.next();
                    const value = this.parseExpr();
                    let core = null, set = null, text = null;
                    // GM 2026-12-21 (voidship keyword review): where and when the entry applies. Strings name it,
                    // expressions give numbers; `against` and `shown` are bare flags. None of them changes `value`.
                    const meta = {};
                    const STR = { group: 'a modifier group', arc: 'an arc (prow, port, starboard, aft)', action: 'an action name',
                        gate: 'a circumstance name', toggle: 'a toggle label', trigger: 'a trigger name', receivers: 'who receives it',
                        component: 'a component type' };
                    const EXPR = new Set(['min', 'range', 'duration']);
                    const FLAG = new Set(['against', 'shown']);
                    for (;;) {
                        if (this.isKw('core')) { this.next(); core = this.expectString('a ship stat'); }
                        else if (this.isKw('set')) { this.next(); set = this.parseExpr(); }
                        else if (this.isKw('text')) { this.next(); text = this.expectString('the sentence'); }
                        else {
                            const t = this.peek();
                            const k = t.type === 'ident' ? t.value : null;
                            if (k && Object.hasOwn(STR, k)) { this.next(); meta[k] = this.expectString(STR[k]); }
                            else if (k && EXPR.has(k)) { this.next(); meta[k] = this.parseExpr(); }
                            else if (k && FLAG.has(k)) { this.next(); meta[k] = true; }
                            else break;
                        }
                    }
                    return { type: 'Action', action: 'declare_modifier', target, value, core, set, text, meta };
                }
                // ship_build.HULL declarations (hull keywords, 2026-12-22): ship facts every later phase reads
                if (this.isKw('builtin')) {
                    // declare builtin "<record id>" [count <expr>] [at "prow,port"] [power <expr>] [space <expr>] [locked] [name "…"] [text "…"]
                    this.next();
                    const ref = this.expectString('the built-in component\'s record id');
                    const a = { type: 'Action', action: 'declare_builtin', ref, count: null, at: null, power: null, space: null, locked: false, name: null, text: null };
                    for (;;) {
                        if (this.isKw('count')) { this.next(); a.count = this.parseExpr(); }
                        else if (this.isKw('at')) {
                            this.next();
                            a.at = this.expectString('slot locations, e.g. "port,starboard"');
                            const n = slotsOf(a.at).length;
                            if (n > MAX_BUILTIN_SLOTS) throw this.err(`declare builtin: 'at' names ${n} slots (at most ${MAX_BUILTIN_SLOTS})`);
                        }
                        else if (this.isKw('power')) { this.next(); a.power = this.parseExpr(); }
                        else if (this.isKw('space')) { this.next(); a.space = this.parseExpr(); }
                        else if (this.isKw('locked')) { this.next(); a.locked = true; }
                        else if (this.isKw('name')) { this.next(); a.name = this.expectString('a display name'); }
                        else if (this.isKw('text')) { this.next(); a.text = this.expectString('the sentence'); }
                        else break;
                    }
                    return a;
                }
                if (this.isKw('counts_as')) {
                    // declare counts_as "<hull class>" [for "<component type>"] [text "…"]
                    this.next();
                    const cls = this.expectString('a hull class (transport, raider, frigate, light_cruiser, cruiser, …)');
                    let forType = null, text = null;
                    for (;;) {
                        if (this.isKw('for')) { this.next(); forType = this.expectString('a component type'); }
                        else if (this.isKw('text')) { this.next(); text = this.expectString('the sentence'); }
                        else break;
                    }
                    return { type: 'Action', action: 'declare_counts_as', cls, forType, text };
                }
                if (this.isKw('component_modifier')) {
                    // declare component_modifier type "<type>" | ref "<id>" <field> <expr> [text "…"]
                    this.next();
                    let by;
                    if (this.isKw('type')) by = 'type';
                    else if (this.isKw('ref')) by = 'ref';
                    else throw this.err("Expected 'type' or 'ref' after component_modifier");
                    this.next();
                    const sel = this.expectString(by === 'type' ? 'a component type' : 'a record id');
                    const f = this.peek();
                    const FIELDS = ['power_generated', 'power', 'space', 'capacity_percent'];
                    if (f.type !== 'ident' || !FIELDS.includes(f.value)) throw this.err(`Expected a component field (${FIELDS.join(', ')})`);
                    this.next();
                    const value = this.parseExpr();
                    let text = null;
                    if (this.isKw('text')) { this.next(); text = this.expectString('the sentence'); }
                    return { type: 'Action', action: 'declare_component_modifier', by, sel, field: f.value, value, text };
                }
                if (this.isKw('action_modifier')) {
                    // declare action_modifier "<action>" <field> <expr> [text "…"]
                    this.next();
                    const name = this.expectString('an action name');
                    const f = this.peek();
                    if (f.type !== 'ident') throw this.err('Expected what the modifier changes (hull_integrity, test, …)');
                    this.next();
                    const value = this.parseExpr();
                    let text = null;
                    if (this.isKw('text')) { this.next(); text = this.expectString('the sentence'); }
                    return { type: 'Action', action: 'declare_action_modifier', name, field: f.value, value, text };
                }
                if (this.isKw('action')) {
                    // declare action "<name>" [text "…"] — a ship action the hull (or a component) grants
                    this.next();
                    const name = this.expectString('an action name');
                    let text = null;
                    if (this.isKw('text')) { this.next(); text = this.expectString('the sentence'); }
                    return { type: 'Action', action: 'declare_action', name, text };
                }
                if (this.isKw('event')) {
                    this.next();
                    const name = this.expectString('an event name');
                    let text = null;
                    if (this.isPunct(',')) { this.next(); text = this.expectString('event description text'); }
                    return { type: 'Action', action: 'emit', name, text };
                }
                throw this.err("Expected 'test', 'status', 'table_roll', 'armour_damage', 'damage', 'smoke', 'scatter_hit', 'finding', 'modifier', 'builtin', 'counts_as', 'component_modifier', 'action', 'action_modifier' or 'event' after declare");
    }

    // --- declaration bodies (shared by the legacy verbs and `declare …`) ------

    // require_test "Char" <modifier-expr> "on-fail" [avoids_hit] [=> roll_on "T" | apply_status … | damage e]
    //              [on_pass action {";" action}] — the list runs to the end of the clause
    parseRequireTest(atEnd) {
        const characteristic = this.expectString('a characteristic name (e.g. "Toughness")');
        const value = this.parseExpr();                       // the test modifier
        const onFail = this.expectString('the on-fail consequence text');
        // avoids_hit: INVERTED stakes — a PASSED test negates the hit entirely
        // (Spray's Agility test, p.149). The engine voids the hit's wounds.
        let avoidsHit = false;
        if (this.isKw('avoids_hit')) { this.next(); avoidsHit = true; }
        // optional follow-up on a FAILED test: roll on a roll_table, apply a
        // condition (Flame → On Fire), or suffer damage (Toxified's 1d10).
        let onFailRollTable = null, onFailApply = null, onFailDamage = null;
        if (this.isOp('=>')) {
            this.next();
            if (this.isKw('damage')) { this.next(); onFailDamage = this.parseExpr(); }
            else if (this.isKw('roll_on') || this.isKw('table_roll')) { this.next(); onFailRollTable = this.expectString('a roll_table name'); }
            else if (this.isKw('apply_status') || this.isKw('status')) {
                this.next();
                const name = this.expectString('a condition name');
                let value = null, duration = null, location = null;   // same optional vars as apply_status
                while (this.isKw('value') || this.isKw('duration') || this.isKw('location')) {
                    if (this.isKw('value')) { this.next(); value = this.parseExpr(); }
                    else if (this.isKw('duration')) { this.next(); duration = this.parseExpr(); }
                    else { this.next(); location = this.parseExpr(); }
                }
                onFailApply = { name, value, duration, location };
            } else throw this.err("Expected 'roll_on', 'apply_status' or 'damage' after =>");
        }
        let onPass = [];                                      // what a PASSED test does
        if (this.isKw('on_pass')) { this.next(); onPass = this.parseActionList(atEnd); }
        return { type: 'Action', action: 'require_test', characteristic, value, onFail, onFailRollTable, onFailApply, onFailDamage, avoidsHit, onPass };
    }

    // roll_on "Table" [+ <modifier>] [area <expr>] [row "Outcome text"]
    parseRollOn() {
        const table = this.expectString('a roll_table name');
        let value = null, area = null;
        if (this.isOp('+')) { this.next(); value = this.parseExpr(); }
        if (this.isKw('area')) { this.next(); area = this.parseExpr(); }
        const action = { type: 'Action', action: 'roll_on', table, value, area };
        if (this.isKw('row')) { this.next(); action.row = this.expectString("a row's outcome text"); }
        return action;
    }

    // apply_status "Name" [value e] [duration e] [location e] [, "reason"]
    parseApplyStatus() {
        const name = this.expectString('a status name');
        let value = null, duration = null, location = null, reason = null;
        while (this.isKw('value') || this.isKw('duration') || this.isKw('location')) {
            if (this.isKw('value')) { this.next(); value = this.parseExpr(); }
            else if (this.isKw('duration')) { this.next(); duration = this.parseExpr(); }
            else { this.next(); location = this.parseExpr(); }
        }
        if (this.isPunct(',')) { this.next(); reason = this.expectString('a reason'); }
        return { type: 'Action', action: 'apply_status', name, value, duration, location, reason };
    }
}

/** Tokenize + parse DSL source into a Program AST, which keeps the source as `text`. Throws DslError on failure. */
export function parse(src) {
    return { ...new Parser(tokenize(src)).parseProgram(), text: String(src) };
}

/** Parse a single rule (convenience for tests / one-off snippets). */
export function parseRule(src) {
    const program = parse(src);
    if (program.rules.length !== 1) {
        throw new DslError(`Expected exactly one rule, found ${program.rules.length}`, 1, 1);
    }
    return program.rules[0];
}

/** Parse one effect statement on its own (`lose morale 3 cause "fire"`) into its action. */
export function parseEffect(src) {
    const p = new Parser(tokenize(src));
    const action = p.parseEffect(() => p.atEof());
    if (!p.atEof()) throw p.err('Expected one effect and nothing after it');
    return action;
}

export { DslError };
