/**
 * Keyword examples — every `keyword` block may carry `example` tests: a small ship that carries the keyword and
 * what must come out. runKeywordExamples() builds each one with the ordinary ship_build pipeline and reports.
 * No rule lives here; the examples are data the DSL files bring.
 */
import { compile, compileRegisters } from './dsl/compiler.mjs';
import { Registry } from './pipeline.mjs';
import { buildShip, indexShipRules } from './ship-build.mjs';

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

/**
 * Run every example in these rule files (texts or parsed programs).
 * -> [{ keyword, ref, example, ok, failures: ["…"] }]; a keyword with no example is listed with example: null.
 */
export function runKeywordExamples(sources) {
    const { programs, registers } = compileRegisters(sources);
    const registry = new Registry().addAll(programs.flatMap((p) => compile(p, { registers })));
    const index = indexShipRules(registry);
    const out = [];
    for (const kw of programs.flatMap((p) => p.keywords ?? [])) {
        if (!kw.examples.length) { out.push({ keyword: kw.name, ref: kw.ref, example: null, ok: null, failures: [] }); continue; }
        for (const ex of kw.examples) {
            const ship = exampleShip(kw, ex);
            const r = buildShip(registry, ship, { index });
            const entries = (r.modifiers ?? []).flatMap((m) => m.parsed);
            const failures = [];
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
                    if (!r.findings.some((f) => !e.kind || f.kind === e.kind)) failures.push(`expected a finding${e.kind ? ` "${e.kind}"` : ''}, got none`);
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
const describe = (t) => (t.kind === 'incoming' ? `incoming(${describe(t.of)})` : `${t.kind}(${t.args.map((a) => `"${a}"`).join(', ')})`);
