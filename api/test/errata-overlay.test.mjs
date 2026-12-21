/**
 * tools/errata-overlay.mjs — port of codified-systems/dark_heresy_2e/rules/
 * errata_overlay.py. Fixture-based; independent of the live corpus.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    parsePath, getPath, findEntry, checkPrinted, applyTarget,
    applyOverlay, applyOverlayToFile, reportProblems, pyStr, pyEq, MISSING,
} from '../../tools/errata-overlay.mjs';

const tgt = (over) => ({ file: 'data/talents.json', section: 'tier_1', id: 'a', apply: 'yes', ...over });
const patch = (id, targets, status = 'in_scope') => ({ id, status, targets, _source_quote: 'PROSE quote', _source_quote_hash: 'sha256:x' });

function corpus() {
    return {
        'data/talents.json': {
            tier_1: [
                { id: 'a', name: 'A', prerequisites: ['WS 30'], text: 'Gain +10 to Parry. Gain +10 once more.', _errata_applied: ['p'] },
                { id: 'b', name: 'B', profiles: [{ id: 'x', power: 3 }, { id: 'y', power: 5 }], rank: 2 },
            ],
            tier_2: [{ id: 'c', name: 'C', flags: { hidden: true } }],
        },
        'data/weapons.json': { entries: [{ id: 'w', damage: '1d10+2', pen: 0, qualities: [] }] },
    };
}
const loaderFor = (docs) => {
    const calls = [];
    const fn = (rel) => { calls.push(rel); if (!docs[rel]) throw new Error(`ENOENT ${rel}`); return docs[rel]; };
    fn.calls = calls;
    return fn;
};

// ── path grammar ────────────────────────────────────────────────────────────
test('parsePath: dotted keys and key[field=value] selectors', () => {
    assert.deepEqual(parsePath('a.b'), [['a', null], ['b', null]]);
    assert.deepEqual(parsePath('profiles[id=x].power'), [['profiles', ['id', 'x']], ['power', null]]);
    assert.deepEqual(parsePath('rows[n=]'), [['rows', ['n', '']]], 'an empty selector value is legal');
    assert.throws(() => parsePath('a..b'), /bad path segment/);
    assert.throws(() => parsePath('a[b]'), /bad path segment/);
});

test('getPath: selectors match on Python str() of the field', () => {
    const e = findEntry(corpus()['data/talents.json'], 'tier_1', 'b');
    assert.equal(getPath(e, 'profiles[id=y].power'), 5);
    assert.equal(getPath(e, 'profiles[power=3].id'), 'x', 'numeric field compared as str()');
    assert.equal(getPath(e, 'profiles[id=z].power'), MISSING);
    assert.equal(getPath(e, 'rank[id=x]'), MISSING, 'selector on a non-list');
    assert.equal(getPath(e, 'nope.deeper'), MISSING);
    assert.equal(pyStr(true), 'True');
    assert.equal(pyStr(null), 'None');
    const c = { list: [{ k: true }, { k: null }] };
    assert.deepEqual(getPath(c, 'list[k=True]'), { k: true });
    assert.deepEqual(getPath(c, 'list[k=None]'), { k: null });
});

test('findEntry: by section + id; missing section or id gives null', () => {
    const d = corpus()['data/talents.json'];
    assert.equal(findEntry(d, 'tier_2', 'c').name, 'C');
    assert.equal(findEntry(d, 'tier_2', 'a'), null);
    assert.equal(findEntry(d, 'tier_9', 'a'), null);
});

test('pyEq: Python == semantics over JSON (deep, bool == number)', () => {
    assert.ok(pyEq(['a', { b: [1] }], ['a', { b: [1] }]));
    assert.ok(!pyEq(['a'], ['a', 'b']));
    assert.ok(pyEq(true, 1));
    assert.ok(!pyEq('1', 1));
    assert.ok(!pyEq({ a: 1 }, { a: 1, b: 2 }));
});

// ── modes ──────────────────────────────────────────────────────────────────
test('set: printed value checked, errata value deep-copied in', () => {
    const docs = corpus();
    const errata = ['WS 40'];
    const ov = { patches: [patch('p1', [tgt({ path: 'prerequisites', mode: 'set', printed_value: ['WS 30'], errata_value: errata })])] };
    const report = applyOverlay(loaderFor(docs), ov);
    assert.deepEqual(report, { p1: [] });
    const a = findEntry(docs['data/talents.json'], 'tier_1', 'a');
    assert.deepEqual(a.prerequisites, ['WS 40']);
    errata.push('mutated');
    assert.deepEqual(a.prerequisites, ['WS 40'], 'value is copied, not aliased to the overlay');
});

test('set through a selector path; printed_value null means absent-or-null', () => {
    const docs = corpus();
    const ov = { patches: [patch('p', [
        tgt({ id: 'b', path: 'profiles[id=x].power', mode: 'set', printed_value: 3, errata_value: 4 }),
        tgt({ id: 'b', path: 'profiles[id=y].range', mode: 'set', printed_value: null, errata_value: 30 }),
    ])] };
    assert.deepEqual(applyOverlay(loaderFor(docs), ov), { p: [] });
    const b = findEntry(docs['data/talents.json'], 'tier_1', 'b');
    assert.deepEqual(b.profiles, [{ id: 'x', power: 4 }, { id: 'y', power: 5, range: 30 }]);
});

test('set ending in a selector throws (as Python raises)', () => {
    const docs = corpus();
    const t = tgt({ id: 'b', path: 'profiles[id=q]', mode: 'set', printed_value: null, errata_value: {} });
    assert.throws(() => applyOverlay(loaderFor(docs), { patches: [patch('p', [t])] }), /set cannot end in a selector/);
});

test('replace_text: every occurrence replaced when the count matches', () => {
    const docs = corpus();
    const ov = { patches: [patch('p', [tgt({ path: 'text', mode: 'replace_text', printed_excerpt: '+10', errata_text: '+20', occurrences: 2 })])] };
    assert.deepEqual(applyOverlay(loaderFor(docs), ov), { p: [] });
    assert.equal(findEntry(docs['data/talents.json'], 'tier_1', 'a').text, 'Gain +20 to Parry. Gain +20 once more.');
});

test('replace_text: occurrences defaults to 1, so a 2x excerpt is a mismatch (skipped)', () => {
    const docs = corpus();
    const ov = { patches: [patch('p', [tgt({ path: 'text', mode: 'replace_text', printed_excerpt: '+10', errata_text: '+20' })])] };
    const report = applyOverlay(loaderFor(docs), ov);
    assert.deepEqual(report, { p: ['a: text: printed_excerpt occurs 2x, patch says 1x'] });
    assert.match(findEntry(docs['data/talents.json'], 'tier_1', 'a').text, /\+10 to Parry/);
});

test('replace_text: excerpt not found, or the field is not a string, is a problem', () => {
    const docs = corpus();
    const ov = { patches: [patch('p', [
        tgt({ path: 'text', mode: 'replace_text', printed_excerpt: 'Dodge', errata_text: 'X' }),
        tgt({ path: 'prerequisites', mode: 'replace_text', printed_excerpt: 'WS', errata_text: 'X' }),
    ])] };
    assert.deepEqual(applyOverlay(loaderFor(docs), ov).p, [
        'a: text: printed_excerpt not found',
        'a: prerequisites: not a string (["WS 30"])',
    ]);
});

test('add: inserts a missing key, or appends when the path ends in an unmatched selector', () => {
    const docs = corpus();
    const ov = { patches: [patch('p', [
        tgt({ file: 'data/weapons.json', section: 'entries', id: 'w', path: 'special', mode: 'add', errata_value: 'Tearing' }),
        tgt({ file: 'data/weapons.json', section: 'entries', id: 'w', path: 'qualities[id=tearing]', mode: 'add', errata_value: { id: 'tearing' } }),
        tgt({ file: 'data/weapons.json', section: 'entries', id: 'w', path: 'mods[id=m]', mode: 'add', errata_value: { id: 'm' } }),
    ])] };
    assert.deepEqual(applyOverlay(loaderFor(docs), ov), { p: [] });
    const w = docs['data/weapons.json'].entries[0];
    assert.equal(w.special, 'Tearing');
    assert.deepEqual(w.qualities, [{ id: 'tearing' }]);
    assert.deepEqual(w.mods, [{ id: 'm' }], 'missing list is created (setdefault)');
});

test('add: something already printed at the path is a mismatch (skipped)', () => {
    const docs = corpus();
    const ov = { patches: [patch('p', [tgt({ file: 'data/weapons.json', section: 'entries', id: 'w', path: 'damage', mode: 'add', errata_value: '2d10' })])] };
    assert.deepEqual(applyOverlay(loaderFor(docs), ov).p, ['w: damage: expected nothing printed, found "1d10+2"']);
    assert.equal(docs['data/weapons.json'].entries[0].damage, '1d10+2');
    // empty string / empty list / null count as "nothing printed"
    for (const v of ['', [], null]) {
        const e = { id: 'w', damage: v };
        assert.equal(checkPrinted(e, { mode: 'add', path: 'damage' }), null);
    }
});

test('note_only: never changes data; an excerpt, when given, must be found', () => {
    const docs = corpus();
    const before = JSON.stringify(docs);
    const ov = { patches: [patch('p', [
        tgt({ path: 'text', mode: 'note_only' }),
        tgt({ path: 'text', mode: 'note_only', printed_excerpt: 'Parry' }),
        tgt({ path: 'text', mode: 'note_only', printed_excerpt: '+10' }),   // 2x is fine for note_only
        tgt({ path: 'text', mode: 'note_only', printed_excerpt: 'Dodge' }),
    ])] };
    assert.deepEqual(applyOverlay(loaderFor(docs), ov).p, ['a: text: printed_excerpt not found']);
    assert.equal(JSON.stringify(docs), before);
});

test('unknown mode is reported and skipped', () => {
    const docs = corpus();
    const ov = { patches: [patch('p', [tgt({ path: 'name', mode: 'merge', errata_value: 'Z' })])] };
    assert.deepEqual(applyOverlay(loaderFor(docs), ov).p, ['a: unknown mode "merge"']);
    assert.equal(findEntry(docs['data/talents.json'], 'tier_1', 'a').name, 'A');
});

// ── selection: status / apply ───────────────────────────────────────────────
test('held (apply != "yes") targets are skipped unless includeHeld; apply defaults to "yes"', () => {
    const mk = () => ({ patches: [patch('p', [
        tgt({ path: 'name', mode: 'set', printed_value: 'A', errata_value: 'A2', apply: 'hold_for_gm' }),
        { file: 'data/talents.json', section: 'tier_2', id: 'c', path: 'name', mode: 'set', printed_value: 'C', errata_value: 'C2' },
    ])] });
    const docs = corpus();
    assert.deepEqual(applyOverlay(loaderFor(docs), mk()), { p: [] });
    assert.equal(findEntry(docs['data/talents.json'], 'tier_1', 'a').name, 'A', 'held target untouched');
    assert.equal(findEntry(docs['data/talents.json'], 'tier_2', 'c').name, 'C2', 'apply omitted = yes');
    const docs2 = corpus();
    applyOverlay(loaderFor(docs2), mk(), { includeHeld: true });
    assert.equal(findEntry(docs2['data/talents.json'], 'tier_1', 'a').name, 'A2');
});

test('only in_scope patches run: pending_target / out_of_scope are skipped and absent from the report', () => {
    const docs = corpus();
    const load = loaderFor(docs);
    const ov = { patches: [
        { id: 'pend', status: 'pending_target', pending_target: { wave: 'R-X' }, targets: [] },
        patch('oos', [tgt({ path: 'name', mode: 'set', printed_value: 'A', errata_value: 'NO' })], 'out_of_scope'),
        patch('ghost', [tgt({ file: 'data/missing.json', path: 'name', mode: 'set', printed_value: 'A', errata_value: 'NO' })], 'pending_target'),
        patch('ok', []),
    ] };
    assert.deepEqual(applyOverlay(load, ov), { ok: [] });
    assert.deepEqual(load.calls, [], 'files of non-in_scope patches are never loaded');
    assert.equal(findEntry(docs['data/talents.json'], 'tier_1', 'a').name, 'A');
});

// ── mismatch / missing handling (mirrors Python: record + continue) ────────
test('printed-value mismatch: target skipped with a problem, sibling targets still apply', () => {
    const docs = corpus();
    const ov = { patches: [patch('p', [
        tgt({ path: 'prerequisites', mode: 'set', printed_value: ['WS 35'], errata_value: ['WS 40'] }),
        tgt({ path: 'name', mode: 'set', printed_value: 'A', errata_value: 'A2' }),
        tgt({ id: 'zz', path: 'name', mode: 'set', printed_value: 'A', errata_value: 'A2' }),
        tgt({ section: 'tier_2', id: 'c', path: 'name', mode: 'set', printed_value: null, errata_value: 'X' }),
    ])] };
    const report = applyOverlay(loaderFor(docs), ov);
    assert.deepEqual(report.p, [
        'a: prerequisites: printed ["WS 35"] != current ["WS 30"]',
        'data/talents.json:tier_1:zz not found',
        'c: name: expected absent/null, found "C"',
    ]);
    const a = findEntry(docs['data/talents.json'], 'tier_1', 'a');
    assert.deepEqual(a.prerequisites, ['WS 30'], 'mismatched target keeps the book value');
    assert.equal(a.name, 'A2');
    assert.deepEqual(reportProblems(report), report.p.map((m) => `p: ${m}`));
});

test('set against a value that is missing entirely is a mismatch when printed_value is given', () => {
    const e = { id: 'a' };
    assert.equal(checkPrinted(e, { mode: 'set', path: 'x', printed_value: 1 }), 'x: printed 1 != current <missing>');
});

// ── per-file application and metadata hygiene ──────────────────────────────
test('applyOverlayToFile: only targets for that file; union equals applyOverlay', () => {
    const ov = { patches: [
        patch('p1', [
            tgt({ path: 'name', mode: 'set', printed_value: 'A', errata_value: 'A2' }),
            tgt({ file: 'data/weapons.json', section: 'entries', id: 'w', path: 'pen', mode: 'set', printed_value: 0, errata_value: 2 }),
        ]),
        patch('p2', [tgt({ file: 'data/weapons.json', section: 'entries', id: 'w', path: 'damage', mode: 'set', printed_value: '1d9', errata_value: '1d10' })]),
    ] };
    const whole = corpus();
    const r1 = applyOverlay(loaderFor(whole), ov);
    const perFile = corpus();
    const rt = applyOverlayToFile('data/talents.json', perFile['data/talents.json'], ov);
    const rw = applyOverlayToFile('data/weapons.json', perFile['data/weapons.json'], ov);
    assert.deepEqual(rt, { p1: [] });
    assert.deepEqual(rw, { p1: [], p2: ['w: damage: printed "1d9" != current "1d10+2"'] });
    assert.deepEqual(perFile, whole);
    assert.deepEqual(r1, { p1: [], p2: rw.p2 });
    assert.deepEqual(applyOverlayToFile('data/other.json', {}, ov), {});
});

test('no `_`-prefixed patch metadata is copied onto entries; _errata_applied is not stamped', () => {
    const docs = corpus();
    const ov = { patches: [patch('p', [tgt({ id: 'b', path: 'rank', mode: 'set', printed_value: 2, errata_value: 3 })])] };
    applyOverlay(loaderFor(docs), ov);
    const b = findEntry(docs['data/talents.json'], 'tier_1', 'b');
    assert.equal(b.rank, 3);
    assert.deepEqual(Object.keys(b).filter((k) => k.startsWith('_')), []);
    assert.ok(!JSON.stringify(docs).includes('PROSE quote'));
});

test('a missing intermediate container on apply throws (Python KeyError)', () => {
    const e = { id: 'a' };
    assert.throws(() => applyTarget(e, { mode: 'set', path: 'stats.ws', errata_value: 1 }), /not resolvable/);
});
