// Degrees of success come from the system policy (GM 2026-12-21): each line keeps its own rule, applied to all of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rollTest } from '../lib/engine.mjs';
import { policyFor } from '../lib/policies.mjs';
import { riggedDice, d100 } from './helpers.mjs';

test('DH2 (default): DoS = 1 + tens difference; Unnatural adds half its value on a success', () => {
    const r = rollTest({ target: 45 }, Math.random, 32);
    assert.equal(r.system, 'dh2');
    assert.equal(r.dos, 2);                                   // 1 for passing + (4 - 3)
    assert.equal(rollTest({ target: 45 }, Math.random, 41).dos, 1);
    assert.equal(rollTest({ target: 45 }, Math.random, 67).dof, 3); // 1 + (6 - 4)
    assert.equal(rollTest({ target: 45, unnatural: 3 }, Math.random, 32).dos, 4);
});

test('RT (rt1): one degree per full 10 points, so a narrow pass has 0; Unnatural adds no degrees', () => {
    const r = rollTest({ target: 45, system: 'rt1' }, Math.random, 32);
    assert.equal(r.system, 'rt1');
    assert.equal(r.success, true);
    assert.equal(r.dos, 1);
    assert.equal(rollTest({ target: 45, system: 'rt1' }, Math.random, 41).dos, 0);
    assert.equal(rollTest({ target: 45, system: 'rt1' }, Math.random, 39).dos, 0); // 6 points: not a full 10
    assert.equal(rollTest({ target: 45, system: 'rt1' }, Math.random, 25).dos, 2);
    assert.equal(rollTest({ target: 45, system: 'rt1' }, Math.random, 50).dof, 0); // failed by 5
    assert.equal(rollTest({ target: 45, system: 'rt1' }, Math.random, 67).dof, 2);
    assert.equal(rollTest({ target: 45, unnatural: 3, system: 'rt1' }, Math.random, 32).dos, 1);
});

test('an unknown system falls back to DH2', () => {
    assert.equal(rollTest({ target: 45, system: 'nope' }, Math.random, 32).dos, 2);
});

test('rt2 (campaign): DH2 degrees and no Unnatural bonus degrees, with the RT ship procedures', () => {
    const r = rollTest({ target: 45, system: 'rt2' }, riggedDice([d100(39)]));
    assert.equal(r.system, 'rt2');
    assert.equal(r.dos, 2);                                                        // 1 for passing + (4 - 3)
    assert.equal(rollTest({ target: 45, system: 'rt2' }, riggedDice([d100(67)])).dof, 3);
    assert.equal(rollTest({ target: 45, unnatural: 3, system: 'rt2' }, riggedDice([d100(32)])).dos, 2);
    assert.equal(policyFor('rt2').modifierCap, 60);
    assert.equal(typeof policyFor('rt2').ship.actions['Extended Repairs'], 'function');
});

test('each policy lists its action types: the RT lines add the ship ones', () => {
    const personal = ['Half', 'Full', 'Reaction', 'Free'];
    const ship = [...personal, 'Manoeuvre', 'Shooting', 'Extended'];
    assert.deepEqual(policyFor('dh2').actionTypes, personal);
    assert.deepEqual(policyFor('rt1').actionTypes, ship);
    assert.deepEqual(policyFor('rt2').actionTypes, ship);
});

test('a system named like an inherited property is unknown, so it is DH2', () => {
    for (const name of ['constructor', 'toString', '__proto__', undefined, null]) assert.equal(policyFor(name).system, 'dh2');
});
