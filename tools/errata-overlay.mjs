/**
 * DH2 Living Errata overlay applier — a faithful JS port of the corpus's
 * reference engine, codified-systems/dark_heresy_2e/rules/errata_overlay.py
 * (`apply_overlay` and its helpers; schema v2.0 of _errata_overrides.json).
 *
 * Book entries keep their PRINTED values; the overlay's top-level `patches[]`
 * carries the errata value next to the printed one. Selection rules, exactly as
 * the Python default:
 *   - only patches with `status === 'in_scope'` are considered
 *     (pending_target / out_of_scope / … are skipped silently);
 *   - a target whose `apply` is not "yes" (default "yes") is skipped unless
 *     `includeHeld` — so `hold_for_gm` targets are never applied by default;
 *   - entry lookup: doc[section] list, element with `id === target.id`;
 *     a missing entry is reported ("… not found") and skipped;
 *   - the target's CURRENT value is checked against what the patch says is
 *     printed (checkPrinted). On mismatch the target is NOT applied: the problem
 *     is recorded in the report and the next target proceeds (Python: append to
 *     the patch's problem list, `continue`). Nothing is ever force-overwritten.
 *
 * Path grammar: dot-separated keys; a key may carry one list selector
 * `key[field=value]` (the element whose `str(el[field]) == value`, Python str()).
 *
 * Modes: set | replace_text | add | note_only (see the Python docstring).
 * The applier copies only `errata_value` / `errata_text` into entries — never
 * any `_`-prefixed patch metadata (quotes, hashes, notes) — so no errata prose
 * reaches a consumer through it. Like Python, it does not stamp
 * `_errata_applied` (the corpus entries already carry that list).
 *
 * Throws where Python raises (bad path segment, `set` ending in a selector,
 * a missing intermediate container on apply).
 */

export const MODES = Object.freeze(['set', 'replace_text', 'add', 'note_only']);
export const MISSING = Symbol('errata-overlay.missing');
const SEG = /^([^[\]]+)(?:\[([^=\]]+)=([^\]]*)\])?$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const deepCopy = (v) => (v === undefined ? v : structuredClone(v));

/** Python str() of a JSON scalar (selector matching uses `str(el.get(f)) == v`). */
export function pyStr(v) {
    if (v === undefined || v === null) return 'None';
    if (v === true) return 'True';
    if (v === false) return 'False';
    if (typeof v === 'string') return v;
    if (typeof v === 'number') return String(v);   // JSON ints; "1.0" floats are indistinguishable in JS
    return JSON.stringify(v);
}

/** Python `==` over JSON values (bool/number compare numerically, like True == 1). */
export function pyEq(a, b) {
    const numish = (x) => typeof x === 'number' || typeof x === 'boolean';
    if (numish(a) && numish(b)) return Number(a) === Number(b);
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
        return a.every((x, i) => pyEq(x, b[i]));
    }
    if (isObj(a) || isObj(b)) {
        if (!isObj(a) || !isObj(b)) return false;
        const ka = Object.keys(a), kb = Object.keys(b);
        if (ka.length !== kb.length) return false;
        return ka.every((k) => hasOwn(b, k) && pyEq(a[k], b[k]));
    }
    return a === b;
}

/** Python `str.count` (non-overlapping; an empty needle counts len+1). */
function pyCount(hay, needle) {
    if (typeof needle !== 'string') throw new TypeError('printed_excerpt must be a string');
    if (needle === '') return [...hay].length + 1;
    return hay.split(needle).length - 1;
}

export function parsePath(path) {
    return path.split('.').map((seg) => {
        const m = SEG.exec(seg);
        if (!m) throw new Error(`bad path segment ${JSON.stringify(seg)} in ${JSON.stringify(path)}`);
        return [m[1], m[2] !== undefined ? [m[2], m[3]] : null];
    });
}

function step(node, key, sel) {
    if (!isObj(node) || !hasOwn(node, key)) return MISSING;
    const child = node[key];
    if (sel === null) return child;
    if (!Array.isArray(child)) return MISSING;
    for (const el of child) {
        if (isObj(el) && pyStr(el[sel[0]]) === sel[1]) return el;
    }
    return MISSING;
}

export function getPath(entry, path) {
    let node = entry;
    for (const [key, sel] of parsePath(path)) {
        node = step(node, key, sel);
        if (node === MISSING) return MISSING;
    }
    return node;
}

export function findEntry(doc, section, entryId) {
    const list = doc?.[section];
    if (!Array.isArray(list)) return null;
    for (const e of list) if (isObj(e) && e.id === entryId) return e;
    return null;
}

const repr = (v) => (v === MISSING ? '<missing>' : JSON.stringify(v));

/** null when the target's current (printed) value matches what the patch replaces; else a problem string. */
export function checkPrinted(entry, t) {
    const { mode, path } = t;
    const cur = getPath(entry, path);
    if (mode === 'set') {
        const pv = t.printed_value;
        if (pv === undefined || pv === null) {
            return cur === MISSING || cur === null ? null : `${path}: expected absent/null, found ${repr(cur)}`;
        }
        return cur !== MISSING && pyEq(cur, pv) ? null : `${path}: printed ${repr(pv)} != current ${repr(cur)}`;
    }
    if (mode === 'add') {
        if (cur === MISSING || cur === null || cur === '' || (Array.isArray(cur) && cur.length === 0)) return null;
        return `${path}: expected nothing printed, found ${repr(cur)}`;
    }
    if (mode === 'replace_text' || mode === 'note_only') {
        const ex = t.printed_excerpt;
        if (mode === 'note_only' && (ex === undefined || ex === null)) return null;
        if (typeof cur !== 'string') return `${path}: not a string (${repr(cur)})`;
        const n = pyCount(cur, ex);
        const want = mode === 'replace_text' ? (t.occurrences ?? 1) : null;
        if (n === 0) return `${path}: printed_excerpt not found`;
        if (want !== null && n !== want) return `${path}: printed_excerpt occurs ${n}x, patch says ${want}x`;
        return null;
    }
    return `unknown mode ${JSON.stringify(mode)}`;
}

function parentAndLeaf(entry, path) {
    const segs = parsePath(path);
    let node = entry;
    for (const [key, sel] of segs.slice(0, -1)) {
        node = step(node, key, sel);
        if (node === MISSING) throw new Error(`errata path not resolvable: ${path}`);
    }
    return [node, segs[segs.length - 1]];
}

/** Perform one target's mode on `entry` (call only after checkPrinted passed). */
export function applyTarget(entry, t) {
    const { mode } = t;
    if (mode === 'note_only') return;
    const [parent, [key, sel]] = parentAndLeaf(entry, t.path);
    if (mode === 'set') {
        if (sel !== null) throw new Error('set cannot end in a selector');
        parent[key] = deepCopy(t.errata_value);
    } else if (mode === 'replace_text') {
        parent[key] = parent[key].replaceAll(t.printed_excerpt, t.errata_text);
    } else if (mode === 'add') {
        if (sel === null) {
            parent[key] = deepCopy(t.errata_value);
        } else {
            if (!hasOwn(parent, key)) parent[key] = [];
            parent[key].push(deepCopy(t.errata_value));
        }
    }
}

/** Iterate the (patch, target) pairs the default overlay applies, in overlay order. */
function* selectedTargets(overlay, includeHeld) {
    for (const p of overlay?.patches ?? []) {
        if (p?.status !== 'in_scope') continue;
        for (const t of p.targets ?? []) {
            if ((t.apply ?? 'yes') !== 'yes' && !includeHeld) continue;
            yield [p, t];
        }
    }
}

function applyOne(report, p, t, doc) {
    const probs = report[p.id];
    const entry = findEntry(doc, t.section, t.id);
    if (entry === null) { probs.push(`${t.file}:${t.section}:${t.id} not found`); return; }
    const bad = checkPrinted(entry, t);
    if (bad) { probs.push(`${t.id}: ${bad}`); return; }
    applyTarget(entry, t);
}

/**
 * Python `apply_overlay(load_doc, overlay, include_held)`. `loadDoc(relPath)`
 * returns the (mutable) loaded JSON for a corpus file — the same object for
 * repeated calls. Returns { patchId: [problems] } for every in_scope patch
 * (an empty list means the patch applied cleanly).
 */
export function applyOverlay(loadDoc, overlay, { includeHeld = false } = {}) {
    const report = {};
    for (const p of overlay?.patches ?? []) if (p?.status === 'in_scope') report[p.id] ??= [];
    for (const [p, t] of selectedTargets(overlay, includeHeld)) applyOne(report, p, t, loadDoc(t.file));
    return report;
}

/**
 * Apply only the targets whose `file` equals `relPath` to the already-loaded
 * `doc`. Running this once for every corpus file is equivalent to
 * applyOverlay (targets in different files are independent; per-file order is
 * the overlay order). Returns { patchId: [problems] } for the patches that
 * touch this file.
 */
export function applyOverlayToFile(relPath, doc, overlay, { includeHeld = false } = {}) {
    const report = {};
    for (const [p, t] of selectedTargets(overlay, includeHeld)) {
        if (t.file !== relPath) continue;
        report[p.id] ??= [];
        applyOne(report, p, t, doc);
    }
    return report;
}

/** Flatten a report into "patchId: problem" lines (empty when everything applied). */
export const reportProblems = (report) =>
    Object.entries(report).flatMap(([id, probs]) => probs.map((m) => `${id}: ${m}`));
