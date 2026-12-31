/**
 * Pure dice + arithmetic primitives. No game-rule interpretation lives here —
 * this is mechanism only (the engine layer), safe to share with every flow.
 */

/** The most dice, and the most sides, one dice literal may have (`100d1000`). */
export const MAX_DICE = 100;
export const MAX_SIDES = 1000;
/** The most dice one request may roll. */
export const MAX_ROLLS = 10000;

/** Roll a single dN. RNG is injectable so the engine stays deterministically
 *  testable. `sides`/`label` are passed to the rng so a tracing rng (rollScript)
 *  can record what each roll was for; Math.random and the test rng ignore them. */
export const d = (sides, rng = Math.random, label = '') => Math.floor(rng(sides, label) * sides) + 1;

/** A seeded random source (mulberry32): the same seed gives the same stream of
 *  fractions in [0, 1). A seed that is not a number is an error, because it
 *  would otherwise quietly become seed 0. */
export function seededRng(seed) {
    if (!Number.isFinite(seed)) throw new Error('seed must be a finite number');
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const isBlank = (f) => f === null || f === undefined || f === '';

/** `{ [label]: face | face[] }` as a Map of label → faces. Throws on anything
 *  else. An all-digits key is refused: `{ 0: 5 }` is a position written as an
 *  object, and read as a label it would match no die. */
function facesByLabel(forced) {
    if (Object.prototype.toString.call(forced) !== '[object Object]') {
        throw new Error(
            `forcedRolls must be an array of die results or an object of results by label (received ${typeof forced})`);
    }
    const numeric = Object.keys(forced).find((key) => /^\d+$/.test(key));
    if (numeric !== undefined) {
        throw new Error(`forcedRolls by label cannot use the number '${numeric}' as a label; use an array to force by position`);
    }
    return new Map(Object.entries(forced).map(([label, faces]) => [label, Array.isArray(faces) ? faces : [faces]]));
}

/**
 * A recording, optionally-scripting RNG for the debug "force roll" feature.
 * Every `d(sides, rng, label)` call appends `{ index, sides, label, value, forced }`
 * to `.trace`. `forced` supplies die FACES (clamped to the die's range), either
 * - an array: the face at `forced[index]` is for the die rolled at that index; or
 * - an object `{ [label]: face | face[] }`: the nth die rolled with that label
 *   takes the nth face, so rolls added or removed elsewhere do not shift it.
 * A die with no face supplied (or a blank one) is random, drawn from `base`.
 * Returns the fraction that makes `d(sides)` yield the chosen face, so it
 * composes with the existing engine.
 *
 * It throws rather than roll more than MAX_ROLLS dice.
 *
 * `.unused()` lists what was supplied but forced no die: each label with a face
 * left over, or each position as `#<trace index>`.
 */
export function rollScript(forced = [], base = Math.random) {
    // A string here used to be indexed by character: rollScript("5,10")
    // read forced[0] === '5', forcing die 1 to 5 and randomising the rest.
    // Half-applied determinism is worse than none, because the caller sees a
    // plausible result and no signal, so this is a hard error.
    forced = forced ?? [];
    const byLabel = Array.isArray(forced) ? null : facesByLabel(forced);
    const rolled = new Map();      // label → dice rolled with it so far
    const used = new Set();        // supplied faces that forced a die: position, or `<nth> <label>`
    const trace = [];
    const fn = (sides = 100, label = '') => {
        const index = trace.length;
        if (index >= MAX_ROLLS) throw new Error(`One request cannot roll more than ${MAX_ROLLS} dice`);
        const nth = rolled.get(label) ?? 0;
        rolled.set(label, nth + 1);
        const faces = byLabel ? byLabel.get(label) : forced;
        const at = byLabel ? nth : index;
        const f = faces?.[at];
        const want = (!isBlank(f) && Number.isFinite(+f)) ? +f : null;
        if (want !== null) used.add(byLabel ? `${at} ${label}` : at);
        const value = want !== null
            ? Math.min(sides, Math.max(1, Math.floor(want)))
            : Math.floor(base() * sides) + 1;
        trace.push({ index, sides, label, value, forced: want !== null });
        return (value - 0.5) / sides;
    };
    fn.trace = trace;
    fn.unused = () => (byLabel
        ? [...byLabel].filter(([label, faces]) => faces.some((f, i) => !isBlank(f) && !used.has(`${i} ${label}`))).map(([label]) => label)
        : [...forced.keys()].filter((i) => !isBlank(forced[i]) && !used.has(i)).map((i) => `#${i}`));
    return fn;
}

/** Parse "XdY+Z" / "XdY-Z" / "XdY". Returns {count, sides, flat} or null. */
export function parseDamageFormula(formula) {
    const m = /^\s*(\d+)\s*d\s*(\d+)\s*(?:([+-])\s*(\d+))?\s*$/i.exec(String(formula));
    if (!m) return null;
    return {
        count: parseInt(m[1]),
        sides: parseInt(m[2]),
        flat: m[3] ? (m[3] === '-' ? -1 : 1) * parseInt(m[4]) : 0,
    };
}

/** Degrees helper — identical to Foundry roll-helpers.mjs getDegree(). */
export const getDegree = (a, b) => Math.floor(a / 10) - Math.floor(b / 10);
