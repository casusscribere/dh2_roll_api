// Degrees of success come from the system policy (GM 2026-12-21): each line keeps its own rule, applied to all of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rollTest } from '../lib/engine.mjs';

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
