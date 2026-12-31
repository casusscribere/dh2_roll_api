/**
 * Debug "force roll" support — rollScript records every d-roll and can force
 * faces by index or by label, from a seed or not; the engine surfaces a
 * labelled trace. node --test.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { d, MAX_DICE, MAX_ROLLS, MAX_SIDES, rollScript, seededRng } from '../lib/dice.mjs';
import { compile } from '../lib/dsl/compiler.mjs';
import { dispatch } from '../lib/api-router.mjs';
import { engageAttackRoll, resolveEngagement } from '../lib/engine.mjs';
import { buildRegistry } from '../lib/rules/index.mjs';

const gunman = {
    characteristics: { bs: 50, s: 30, t: 30 },
    weapon: { name: 'Gun', isMelee: false, damage: '1d10', pen: 0, damageType: 'Impact', rof: { single: true, burst: 0, full: 0 }, qualities: [] },
    action: 'Standard Attack',
};

test('rollScript forces die faces by index, clamps to range, and records a labelled trace', () => {
    const rng = rollScript([7, undefined, 99]);
    assert.equal(d(10, rng, 'a'), 7);                 // forced face
    const b = d(100, rng, 'b'); assert.ok(b >= 1 && b <= 100);   // unforced → random
    assert.equal(d(5, rng, 'c'), 5);                  // 99 clamped to the d5 max
    assert.equal(rng.trace.length, 3);
    assert.deepEqual(rng.trace.map((t) => [t.sides, t.label, t.forced]),
        [[10, 'a', true], [100, 'b', false], [5, 'c', true]]);
    assert.equal(rng.trace[0].value, 7);
});

test('forcing the to-hit roll drives the engagement outcome; the trace names the roll', () => {
    const rng = rollScript([99]);                     // to-hit 99 → miss
    const attack = engageAttackRoll(gunman, buildRegistry(), rng);
    assert.equal(attack.test.roll, 99);
    assert.equal(attack.success, false);
    assert.equal(rng.trace[0].label, 'to-hit');
    assert.equal(rng.trace[0].sides, 100);
});

test('resolveEngagement records the whole roll sequence in order', () => {
    const rng = rollScript([10]);                     // force a hit
    resolveEngagement({
        attacker: gunman,
        defender: { characteristics: { ag: 30 }, armour: 2, toughnessBonus: 3, evasion: { mode: 'none' } },
        options: {},
    }, rng, buildRegistry());
    assert.ok(rng.trace.length >= 2);                 // to-hit + ≥1 damage die
    assert.equal(rng.trace[0].label, 'to-hit');
    assert.ok(rng.trace.some((t) => t.label.startsWith('damage die')));
});

test('dice can be forced by label, in order per label', () => {
    const rng = rollScript({ 'bs:a': 12, 'damage:a': [7, 3] });
    assert.equal(d(100, rng, 'bs:a'), 12);
    assert.equal(d(10, rng, 'damage:a'), 7);
    assert.equal(d(10, rng, 'damage:a'), 3);
    assert.deepEqual(rng.unused(), []);
});

test('an unrolled label is reported', () => {
    const rng = rollScript({ 'bs:typo': 5 });
    d(100, rng, 'bs:a');
    assert.deepEqual(rng.unused(), ['bs:typo']);
});

test('a seed reproduces the unforced dice', () => {
    const roll = () => { const r = rollScript([], seededRng(42)); return [d(100, r), d(10, r), d(5, r)]; };
    assert.deepEqual(roll(), roll());
});

test('a label holds its value when other dice are rolled around it', () => {
    const rng = rollScript({ target: [7, null, 99] }, seededRng(1));
    d(100, rng, 'extra');
    assert.equal(d(10, rng, 'target'), 7);
    d(100, rng, 'extra');
    d(10, rng, 'target');                             // null leaves this one random
    assert.equal(d(5, rng, 'target'), 5);             // 99 clamped to the d5 max
    d(10, rng, 'target');                             // past the list: random
    assert.deepEqual(rng.trace.map((t) => t.forced), [false, true, false, false, true, false]);
    assert.deepEqual(rng.unused(), []);
});

test('a die labelled like an object method is not forced by accident', () => {
    const rng = rollScript({ a: 1 });
    d(10, rng, 'constructor');
    assert.equal(rng.trace[0].forced, false);
});

test('unused() names leftover label values and leftover positions', () => {
    const byLabel = rollScript({ a: [1, 2] });
    d(10, byLabel, 'a');
    assert.deepEqual(byLabel.unused(), ['a']);        // the second value never landed
    const byPosition = rollScript([4, null, 5, 6]);
    d(10, byPosition); d(10, byPosition); d(10, byPosition);
    assert.deepEqual(byPosition.unused(), ['#3']);    // trace index; the blank #1 is not reported
});

test('different seeds give different streams of fractions in [0, 1)', () => {
    const take = (seed) => { const r = seededRng(seed); return Array.from({ length: 50 }, () => r()); };
    assert.notDeepEqual(take(1), take(2));
    assert.ok(take(1).every((x) => x >= 0 && x < 1));
    assert.throws(() => seededRng(NaN), /seed/);
});

test('chance(n) can be forced by its label', () => {
    const customRules = 'talent "Lucky Probe" { on test.MODIFIERS when chance(30) then add modifier "lucky" = 5 }';
    const run = (face) => dispatch('POST', '/api/test', {
        target: 40, talents: ['Lucky Probe'], customRules, testName: 'Probe',
        forcedRolls: { chance: face, 'Probe test': 20 },
    }).body;
    assert.equal(run(30).modifiedTarget, 45);
    assert.equal(run(31).modifiedTarget, 40);
    assert.equal(run(30).roll, 20);
});

test('every rolling route takes a seed, alone or beside forcedRolls', () => {
    const attacker = gunman;
    const defender = { characteristics: { ag: 30 }, armour: 2, toughnessBonus: 3, evasion: { mode: 'dodge' } };
    const burning = { round: 1, actors: { m: {
        name: 'M', conditions: [{ name: 'On Fire' }], stats: { characteristics: { t: 30, wp: 30, ag: 30 } },
        wounds: { taken: 0, max: 20 },
    } } };
    const requests = {
        '/api/test': { target: 40 },
        '/api/power': { characteristics: { wp: 50 }, psyRating: 3, power: { name: 'Push', difficulty: 0 } },
        '/api/damage': { formula: '5d10' },
        '/api/parry': { characteristics: { ws: 40 } },
        '/api/attack': attacker,
        '/api/resolve': { attacker, defender },
        '/api/engage': { phase: 'attack', attacker, defender },
        '/api/encounter/tick': { encounter: burning, phase: 'TURN_START' },
    };
    for (const [path, body] of Object.entries(requests)) {
        const run = (extra) => {
            const res = dispatch('POST', path, { ...structuredClone(body), ...extra });
            assert.equal(res.status, 200, `${path}: ${JSON.stringify(res.body)}`);
            return JSON.stringify(res.body);
        };
        assert.equal(run({ seed: 7 }), run({ seed: 7 }), `${path} repeats under one seed`);
        const outcomes = new Set(Array.from({ length: 20 }, (_, seed) => run({ seed })));
        assert.ok(outcomes.size > 1, `${path} varies with the seed`);
    }
    const forced = dispatch('POST', '/api/resolve', { attacker, defender, seed: 7, forcedRolls: { 'to-hit': 10 } });
    assert.equal(forced.body.attack.test.roll, 10);
    const bad = dispatch('POST', '/api/test', { target: 40, seed: 'abc' });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /seed/);
});

test('one request rolls at most MAX_ROLLS dice', () => {
    const rng = rollScript();
    for (let i = 0; i < MAX_ROLLS; i++) rng(6);
    assert.throws(() => rng(6), /more than 10000 dice/);
    assert.equal(rng.trace.length, MAX_ROLLS);
    const res = dispatch('POST', '/api/damage', { formula: `${MAX_ROLLS + 1}d10` });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /more than 10000 dice/);
});

test('a dice literal in a rule has at most 100 dice and 1000 sides', () => {
    const rule = (dice) => `talent "T" { on DAMAGE_MODS then add modifier "x" = ${dice} }`;
    assert.equal(compile(rule(`${MAX_DICE}d${MAX_SIDES}`)).length, 1);
    for (const dice of ['101d6', '1d1001', '99999999999999999999d6']) assert.throws(() => compile(rule(dice)), { name: 'DslError', message: /at most 100 dice of at most 1000 sides.*line 1, col/ });
});

test('a blank seed is no seed; anything that is no number is refused', () => {
    const run = (seed) => dispatch('POST', '/api/damage', { formula: '9d10', seed });
    for (const seed of [true, false, [], {}, [7], '  ', '7x']) {
        const res = run(seed);
        assert.equal(res.status, 400, JSON.stringify(seed));
        assert.match(res.body.error, /seed must be a finite number/);
    }
    for (const seed of ['', null]) {
        const totals = new Set(Array.from({ length: 20 }, () => JSON.stringify(run(seed).body)));
        assert.ok(totals.size > 1, `${JSON.stringify(seed)} leaves the dice random`);
    }
    assert.deepEqual(run('7').body, run(7).body);
});
