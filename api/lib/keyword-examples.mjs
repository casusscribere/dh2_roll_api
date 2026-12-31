/**
 * Keyword examples — every `keyword` block may carry `example` tests: a small ship that carries the keyword and
 * what must come out. runKeywordExamples() builds each one with the ordinary ship_build pipeline and reports.
 * An example that gives or expects something in play (`given apply …`, `expect pool …`) is also run as a scenario
 * (scenario.mjs) of that one ship, through the kernel. No rule lives here; the examples are data the DSL files bring.
 */
import { checkPlayNames, compile, compileRegisters } from './dsl/compiler.mjs';
import { LOSS_POOLS } from './dsl/typed-modifiers.mjs';
import { Registry } from './pipeline.mjs';
import { MISSING, bindParams, buildShip, indexShipRules } from './ship-build.mjs';
import { normName } from './rules/_util.mjs';
import { SCENARIO_SCHEMA, runScenario } from './scenario.mjs';
import { shipRuleSet } from './api-router.mjs';

const STATS = ['speed', 'manoeuvrability', 'detection', 'armour', 'turrets', 'integrity'];
const sameTarget = (typed, t) => {
    const want = t.kind === 'incoming' ? t.of : t;
    const have = t.kind === 'incoming' ? (typed.target.kind === 'incoming' ? typed.target.of : null) : typed.target;
    return !!have && have.kind === want.kind && have.name === want.args[0] && (want.args[1] === undefined || [have.spec, have.weapon, have.cause].includes(want.args[1]));
};

/** The synthetic ship of one example: a hull with every stat at 0, the carrier, and the other parts given. */
export function exampleShip(kw, ex) {
    const params = { [kw.ref]: ex.args };
    const carrier = { name: kw.name, refs: [kw.ref], params, working: true, isHull: kw.kind !== 'component', ...ex.given.part };
    const others = ex.given.parts.flatMap((p) => Array.from({ length: p.count }, () => ({ name: p.ref, ref: p.ref, refs: [], working: true, location: p.at ?? 'supplemental' })));
    return {
        source: 'custom', category: 'U', ...ex.given.ship,
        hull: { stats: Object.fromEntries(STATS.map((s) => [s, 0])), hullClass: ex.given.ship.hull_class ?? '' },
        parts: [carrier, ...others],
        modifierSources: [{ name: kw.name, refs: [kw.ref], params, kind: 'other', ...ex.given.part }],
        circumstances: ex.given.circumstances, toggles: ex.given.toggles,
    };
}

// ---- examples in play -------------------------------------------------------------------------------------------------
const PLAY_GIVEN = ['pools', 'statuses', 'play', 'dice'];
const PLAY_EXPECT = ['event', 'pool', 'status', 'no_status', 'fired', 'not_fired'];
/** Does an example give or expect something in play? */
const isPlayed = (ex) => ex.given.crewRating !== null || PLAY_GIVEN.some((field) => ex.given[field].length) || ex.expect.some((e) => PLAY_EXPECT.includes(e.what));
/** What a pool of the example ship holds where the rules give it none; and its hull's integrity. */
const FULL_POOL = 100;
/** The uid of the part that carries the keyword; its modifiers count while that part works. */
const CARRIER = 'carrier';

/** The example ship as a scenario takes it. Its hull has an integrity to lose, and its crew a rating (0, as every other stat). */
function playedShip(kw, ex) {
    const { hull, parts: [carrier, ...others], modifierSources: [source], ...ship } = exampleShip(kw, ex);
    return { crewRating: 0, ...ship, hull: { ...hull, stats: { ...hull.stats, integrity: FULL_POOL } },
        parts: [{ ...carrier, uid: CARRIER }, ...others], modifierSources: [{ ...source, uid: CARRIER }] };
}

/** Faces by label: the dice given for one label, in order. */
function facesOf(dice) {
    const faces = new Map();
    for (const [label, face] of dice) faces.set(label, [...(faces.get(label) ?? []), face]);
    return Object.fromEntries(faces);
}

/** The steps of an example in play, in the written order: effects that follow each other are one step, a tick is another. */
function stepsOf(play) {
    const steps = [];
    for (const { tick, text } of play) {
        if (tick) steps.push({ tick: true });
        else if (steps.at(-1)?.effects) steps.at(-1).effects.push(text);
        else steps.push({ apply: 'ship', effects: [text] });
    }
    return steps.length ? steps : [{ apply: 'ship', effects: [] }];
}

/**
 * Run an example in play. `rules`: the text of every rule file; `ruleSet`: { registry, index } of the same rules.
 * -> { failures, findings }: what the run itself found wrong or failed to meet, and the kinds of finding the kernel reported.
 */
function playExample(kw, ex, rules, { registry, index }, system) {
    const failed = (...failures) => ({ failures, findings: [] });
    if (rules.some((text) => typeof text !== 'string')) return failed('an example in play needs the text of every rule file (parse() keeps it on the program)');
    const build = playedShip(kw, ex);
    if (bindParams(kw, build.parts[0]) === MISSING) {
        const missing = kw.params.filter((p, i) => p.default === null && ex.args[i] === undefined).map((p) => p.name);
        return failed(`the example ship does not carry "${kw.name}": the example gives no value for ${missing.join(', ')}`);
    }
    const { nominal } = buildShip(registry, build, { index, system });
    const pools = { ...Object.fromEntries(LOSS_POOLS.filter((pool) => typeof nominal[pool] !== 'number').map((pool) => [pool, FULL_POOL])), ...Object.fromEntries(ex.given.pools) };
    const { crewRating } = ex.given, steps = stepsOf(ex.given.play);
    let result;
    try {
        result = runScenario({
            schema: SCENARIO_SCHEMA, title: `${kw.name}: ${ex.label}`, cites: [], system, basis: build.houseRules ? 'campaign' : 'book', rules,
            ships: { ship: { name: kw.name, build } },
            setup: [{ set: { actor: 'ship', statuses: ex.given.statuses.map((name) => ({ name })), pools, ...(crewRating === null ? {} : { seats: { crew: { crew_rating: crewRating } } }) } }],
            steps,
        }, { dice: facesOf(ex.given.dice), rulesRan: true });
    } catch (err) { return failed(err.message); }
    // the scenario itself expects nothing: what its steps say is what the run refused or why it stopped
    const ran = [...result.setup, ...result.steps].flatMap((step) => step.failures);
    if (ran.length || result.steps.length < steps.length) return failed(...ran);
    const all = (field) => result.steps.flatMap((step) => step[field]);
    const rolled = [...new Set(all('rollTrace').map((die) => die.label))].join(', ') || 'none';
    // what the ship as built is found to lack is for `expect finding` alone, as in an example that is not played
    const found = all('findings'), findings = found.filter((f) => f.from !== 'derived');
    const wanted = ex.expect.filter((e) => e.what === 'finding');
    const unexpected = findings.filter((f) => !wanted.some((e) => !e.kind || e.kind === f.kind));
    const checked = ex.expect.some((e) => PLAY_EXPECT.includes(e.what)) || (wanted.length && findings.length);
    return {
        failures: [
            ...result.failures.filter((f) => f.startsWith('unused forced die')).map((f) => `${f} (rolled: ${rolled})`),
            ...new Set(unexpected.map(({ kind, actor, ...rest }) => `finding "${kind}": ${JSON.stringify(rest).slice(0, 200)}`)),
            ...new Set(all('undecided').map(undecidedFailure)),
            ...(checked ? [] : ['what is given in play is not checked (add: expect event, pool, status, no status, fired or not fired)']),
            ...playFailures(kw, ex, { events: all('events'), fired: new Set(all('fired')), encounter: result.steps.at(-1).encounter }),
        ],
        findings: found.map((f) => f.kind),
    };
}

/** A typed modifier the state of play did not answer: the example ship is alone, so nothing says how far another is, or where. */
function undecidedFailure({ typed: { target, dice }, delta, gate }) {
    const args = [target.name, target.spec ?? target.weapon ?? target.cause].filter((arg) => arg !== undefined);
    const value = dice ? `${dice.negative ? '-' : '+'}${diceText(dice)}` : `${delta < 0 ? '' : '+'}${delta}`;
    return `${describe({ kind: target.kind, args })} ${value} was not decided: ${gate} (an example cannot give a distance or an arc)`;
}

/** Hold what came of the steps against what the example expects of it. The expected events must each match one, in order. */
function playFailures(kw, ex, { events, fired, encounter }) {
    const { registers, registry } = shipRuleSet(encounter.dslKey);
    const { pools, statuses } = encounter.actors.ship;
    const failures = [];
    let from = 0;
    for (const e of ex.expect) {
        if (e.what === 'event') {
            const same = events.filter((x) => x.kind === e.kind && (!e.pool || x.pool === e.pool));
            const at = events.findIndex((x, i) => i >= from && same.includes(x) && x.amount === e.amount);
            if (at >= 0) from = at + 1;
            else failures.push(`event ${e.kind}${e.pool ? ` ${e.pool}` : ''}: expected ${e.amount}${from ? ` after event ${from}` : ''}, got ${same.map((x) => x.amount).join(', ') || 'none'}`);
        } else if (e.what === 'pool') {
            if (!LOSS_POOLS.includes(e.pool)) failures.push(`pool "${e.pool}": no such pool (one of: ${LOSS_POOLS.join(', ')})`);
            else if (pools[e.pool].cur !== e.value) failures.push(`pool "${e.pool}": expected ${e.value}, got ${pools[e.pool].cur}`);
        } else if (e.what === 'status' || e.what === 'no_status') {
            const wanted = e.what === 'status', what = `${wanted ? '' : 'no '}status "${e.name}"`;
            const has = statuses.some((s) => normName(s.name) === normName(e.name));
            const known = registers.status?.map((s) => s.id);
            if (known && !known.includes(e.name)) failures.push(`${what}: not a registered status (known: ${known.join(', ')})`);
            else if (!known && !wanted && !has) failures.push(`${what}: no status is registered, so the name cannot be checked (add: register status { "${e.name}" })`);
            else if (has !== wanted) failures.push(`${what}: the ship ${has ? 'has it' : `does not have it (it has: ${statuses.map((s) => s.name).join(', ') || 'none'})`}`);
        } else if (e.what === 'fired' || e.what === 'not_fired') failures.push(...firedFailures(e.what === 'fired', kw, registry, { events, fired, ticked: ex.given.play.some((x) => x.tick) }));
    }
    return failures;
}

/** `expect fired` / `expect not fired`: did any event rule of the keyword run? Those at upkeep can only when a round passes (`ticked`). */
function firedFailures(wanted, kw, registry, { events, fired, ticked }) {
    const what = wanted ? 'fired' : 'not fired';
    const rules = registry.all().filter((r) => r.keyword === kw.name && r.ref === kw.ref && /^(ship_change|upkeep)\./.test(r.checkpoint));
    const atUpkeep = rules.filter((r) => r.checkpoint.startsWith('upkeep.'));
    if (!rules.length) return [`${what}: the keyword has no event rule`];
    if (!ticked && atUpkeep.length === rules.length) return [`${what}: the event rules of the keyword run at upkeep (add: given tick)`];
    if (!events.length && !(ticked && atUpkeep.length)) return [`${what}: nothing happened to the ship (add: given apply …)`];
    const ran = rules.filter((r) => fired.has(r.qualifiedId));
    if (wanted === ran.length > 0) return [];
    return [wanted ? 'fired: no event rule of the keyword ran' : `not fired: ${ran.map((r) => r.name).join(', ')} fired`];
}

// ---- the run ------------------------------------------------------------------------------------------------------------
/**
 * Run every example in these rule files (texts or parsed programs).
 * -> [{ keyword, ref, example, ok, failures: ["…"] }]; a keyword with no example is listed with example: null.
 * `system`: the rule system the examples run under, as built and in play (left out: rt2, that of a new encounter). Rules that do not compile throw.
 */
export function runKeywordExamples(sources, { system = 'rt2' } = {}) {
    const { programs, registers } = compileRegisters(sources);
    const registry = new Registry().addAll(programs.flatMap((p) => compile(p, { registers })));
    const index = indexShipRules(registry);
    const keywords = programs.flatMap((p) => p.keywords ?? []);
    if (keywords.some((kw) => kw.examples.some(isPlayed))) for (const p of programs) checkPlayNames(p, registers, { tables: programs.flatMap((x) => x.tables).map((t) => t.name) });   // as the routes the examples go to do
    const rules = programs.map((p) => p.text);
    const out = [];
    for (const kw of keywords) {
        if (!kw.examples.length) { out.push({ keyword: kw.name, ref: kw.ref, example: null, ok: null, failures: [] }); continue; }
        for (const ex of kw.examples) {
            const ship = exampleShip(kw, ex);
            const r = buildShip(registry, ship, { index, system });
            const entries = (r.modifiers ?? []).flatMap((m) => m.parsed);
            const { failures, findings } = isPlayed(ex) ? playExample(kw, ex, rules, { registry, index }, system) : { failures: [], findings: [] };
            for (const e of ex.expect) {
                if (e.what === 'stat') {
                    // a stat the bare example hull does not have (shields, morale, population): what the keyword gives it
                    const mine = r.contributions.filter((c) => c.stat === e.stat && !c.conditional);
                    const given = mine.some((c) => 'set' in c) ? Math.max(...mine.filter((c) => 'set' in c).map((c) => c.set)) : mine.reduce((a, c) => a + (c.delta ?? 0), 0);
                    const got = STATS.includes(e.stat) ? (r.nominal[e.stat] ?? 0) : given;
                    if (got !== e.value) failures.push(`stat("${e.stat}"): expected ${e.value}, got ${got}`);
                } else if (e.what === 'modify') {
                    const hit = entries.filter((p) => p.typed && sameTarget(p.typed, e.target) && (!e.receiver || (p.typed.for.kind === e.receiver.kind && (p.typed.for.name ?? null) === (e.receiver.name ?? null))));
                    if (!hit.length) failures.push(`no entry for ${describe(e.target)}`);
                    else if (e.dice) { if (!hit.some((p) => JSON.stringify(p.typed.dice ?? null) === JSON.stringify(e.dice))) failures.push(`${describe(e.target)}: expected the die ${e.dice.negative ? '-' : ''}${e.dice.count}d${e.dice.sides}${e.dice.bonus ? (e.dice.bonus > 0 ? '+' : '') + e.dice.bonus : ''}, got ${hit.map((p) => (p.typed.dice ? `${p.typed.dice.negative ? '-' : ''}${p.typed.dice.count}d${p.typed.dice.sides}` : p.delta)).join(', ')}`); }
                    else if (!hit.some((p) => p.delta === e.value && !p.typed.dice)) failures.push(`${describe(e.target)}: expected ${e.value}, got ${hit.map((p) => p.delta).join(', ')}`);
                } else if (e.what === 'finding') {
                    if (![...r.findings.map((f) => f.kind), ...findings].some((kind) => !e.kind || kind === e.kind)) failures.push(`expected a finding${e.kind ? ` "${e.kind}"` : ''}, got none`);
                } else if (e.what === 'no_finding') {
                    const f = r.findings.filter((x) => x.kind !== 'built_in');
                    if (f.length) failures.push(`expected no finding, got: ${f.map((x) => x.message).join(' | ')}`);
                } else if (e.what === 'builtin') {
                    const b = (r.facts?.builtIns ?? []).filter((x) => x.ref === e.ref);
                    if (!b.length) failures.push(`no built-in "${e.ref}"`);
                    else if (e.count !== null && !b.some((x) => x.count === e.count)) failures.push(`built-in "${e.ref}": expected count ${e.count}, got ${b.map((x) => x.count).join(', ')}`);
                }
            }
            out.push({ keyword: kw.name, ref: kw.ref, example: ex.label, ok: failures.length === 0, failures });
        }
    }
    return out;
}
/** A die without its sign: "2d10+3". */
const diceText = ({ count, sides, bonus }) => `${count}d${sides}${bonus ? (bonus > 0 ? '+' : '') + bonus : ''}`;
const describe = (t) => (t.kind === 'incoming' ? `incoming(${describe(t.of)})` : `${t.kind}(${t.args.map((a) => `"${a}"`).join(', ')})`);
