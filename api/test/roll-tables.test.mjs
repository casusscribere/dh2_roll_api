/**
 * roll_table category + roll_on action — Scatter Diagram, Haywire, and
 * Hallucinogenic tables invoked from rules. node --test.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveAttack, resolveParry } from '../lib/engine.mjs';
import { resolveTable } from '../lib/tables.mjs';
import { parseRule } from '../lib/dsl/parser.mjs';
import { compileTables } from '../lib/dsl/compiler.mjs';
import { applyAction } from '../lib/dsl/interpreter.mjs';
import { buildRegistry } from '../lib/rules/index.mjs';
import { riggedDice, d100, die } from './helpers.mjs';

const ranged = (qualities, damage = '1d10') => ({ name: 'Device', isMelee: false, damage, pen: 0, damageType: 'Energy', rof: { single: true, burst: 0, full: 0 }, qualities });

test('Haywire rolls on the Haywire Field Effects table on a hit', () => {
    const r = resolveAttack({
        characteristics: { bs: 50, s: 30, t: 30 }, weapon: ranged(['Haywire (3)']),
        action: 'Standard Attack', target: { armour: 0, toughnessBonus: 0 },
    }, riggedDice([d100(20), die(5, 10), die(7, 10)]), buildRegistry());   // hit, dmg, table 1d10 = 7
    const tr = r.hits[0].targetEffects.tableRolls[0];
    assert.equal(tr.table, 'Haywire Field Effects');
    assert.equal(tr.roll, 7);
    assert.match(tr.text, /Dead Zone/);
});

test('Hallucinogenic rolls the table only when the Toughness test FAILS, and applies its conditions', () => {
    // T 30, −10×2 = −20 → threshold 10; test roll 50 fails → roll Hallucinogenic (1d10 = 1 → Prone, Stunned)
    const r = resolveAttack({
        characteristics: { bs: 50, s: 30, t: 30 }, weapon: ranged(['Hallucinogenic (2)']),
        action: 'Standard Attack', autoResolveTests: true, target: { armour: 0, toughnessBonus: 0, toughness: 30 },
    }, riggedDice([d100(20), die(5, 10), d100(50), die(1, 10)]), buildRegistry());
    const t = r.hits[0].targetEffects.tests[0];
    assert.equal(t.resolved.success, false);
    assert.equal(t.resolved.tableRoll.table, 'Hallucinogenic Effects');
    assert.equal(t.resolved.tableRoll.roll, 1);
    assert.match(t.resolved.tableRoll.text, /Bugs/);
    // the delusion's conditions land on the target
    assert.deepEqual(r.hits[0].targetEffects.statuses.map((s) => s.status), ['Prone', 'Stunned']);
});

test('Hallucinogenic does NOT roll the table when the test passes', () => {
    // threshold 10; test roll 5 passes → no table roll
    const r = resolveAttack({
        characteristics: { bs: 50, s: 30, t: 30 }, weapon: ranged(['Hallucinogenic (2)']),
        action: 'Standard Attack', autoResolveTests: true, target: { armour: 0, toughnessBonus: 0, toughness: 30 },
    }, riggedDice([d100(20), die(5, 10), d100(5)]), buildRegistry());
    const t = r.hits[0].targetEffects.tests[0];
    assert.equal(t.resolved.success, true);
    assert.equal(t.resolved.tableRoll, undefined);
});

test('Blast scatter direction comes from the Scatter Diagram table', () => {
    const FRAG = { name: 'Frag', isMelee: false, damage: '2d10', pen: 0, damageType: 'Explosive', rof: { single: true, burst: 0, full: 0 }, qualities: ['Blast (3)'] };
    const r = resolveAttack({ characteristics: { bs: 40, s: 30, t: 30 }, weapon: FRAG, action: 'Standard Attack', rangeBand: 'Normal Range' },
        riggedDice([d100(80), die(3, 5), die(7, 10), die(4, 10), die(6, 10)]), buildRegistry());
    assert.equal(r.scatter.direction, 7);             // the Scatter Diagram 1d10
    assert.match(r.scatter.directionText, /left/);    // row 7 = "to the left"
});

test('roll_on an unknown table records an error rather than crashing', () => {
    const reg = buildRegistry('quality "Bogus" { on ON_HIT when has_quality("Bogus") then roll_on "Nonexistent" }');
    const r = resolveAttack({ characteristics: { ws: 50, s: 30, t: 30 }, weapon: { name: 'X', isMelee: true, damage: '1d10', pen: 0, damageType: 'Impact', rof: { single: true, burst: 0, full: 0 }, qualities: ['Bogus'] }, action: 'Standard Attack', target: { armour: 0, toughnessBonus: 0 } },
        riggedDice([d100(20), die(5, 10)]), reg);
    assert.equal(r.hits[0].targetEffects.tableRolls[0].error, 'unknown roll_table');
});

test('Haywire surfaces the field area (radius = Haywire X) with the table roll', () => {
    const r = resolveAttack({
        characteristics: { bs: 50, s: 30, t: 30 }, weapon: ranged(['Haywire (3)']),
        action: 'Standard Attack', target: { armour: 0, toughnessBonus: 0 },
    }, riggedDice([d100(20), die(5, 10), die(7, 10)]), buildRegistry());
    const tr = r.hits[0].targetEffects.tableRolls[0];
    assert.equal(tr.table, 'Haywire Field Effects');
    assert.equal(tr.area, 3);   // Haywire (3) → 3 m radius
});

// --- rows that do things, and fixed rows ------------------------------------

test('a row can carry effects and a fixed row rolls no die', () => {
    const [t] = compileTables('roll_table "Invented" { die 1d5\n 1-4: "Quiet"\n 5: "Sparks" then emit "Sparks", "A shower of sparks." }');
    assert.equal(t.rows[1].actions.length, 1);
    const rng = riggedDice([]);                                   // a fixed row must not ask for a die
    const r = resolveTable(t, rng, 0, { row: 'sparks' });
    assert.deepEqual([r.text, r.roll, r.fixed], ['Sparks', null, true]);
    assert.equal(r.actions, t.rows[1].actions);
    assert.throws(() => resolveTable(t, rng, 0, { row: 'nope' }), /^Error: roll_table "Invented" has no row "nope"$/);
});

test('a rolled row returns its effects; a table without `then` compiles with no actions', () => {
    const [t] = compileTables('roll_table "Invented" { die 1d5\n 1-4: "Quiet" => "Stunned"\n 5: "Sparks" then emit "Sparks" }');
    assert.deepEqual(resolveTable(t, riggedDice([die(5, 5)])), {
        table: 'Invented', roll: 5, modifier: 0, text: 'Sparks', statuses: [],
        actions: [{ type: 'Action', action: 'emit', name: 'Sparks', text: null }], fixed: false,
    });
    const [plain] = compileTables('roll_table "Plain" { die 1d5\n 1-3: "Quiet"; 4: "Loud" => "Stunned" }');
    assert.deepEqual(plain.rows.map((r) => r.actions), [[], []]);
    // a gap in the table has no effects either
    assert.deepEqual(resolveTable(plain, riggedDice([die(5, 5)])).actions, []);
});

test('a row lists several effects, and a `;` after them may close the row', () => {
    const [t] = compileTables(`roll_table "Invented" { die 1d5
      1-2: "Both" => "Stunned" then emit "A"; emit "B";
      3-4: "One" then emit "C";
      5: "Last" then roll_on "Invented" row "One"; }`);
    assert.deepEqual(t.rows.map((r) => [r.text, r.statuses, r.actions.map((a) => a.name ?? a.row)]), [
        ['Both', ['Stunned'], ['A', 'B']], ['One', [], ['C']], ['Last', [], ['One']],
    ]);
});

test('roll_on parses a fixed row and its declaration carries it', () => {
    const act = (body) => parseRule(`quality "X" { on ON_HIT then ${body} }`).actions[0];
    const { action, table, row } = act('roll_on "Invented" row "Sparks"');
    assert.deepEqual({ action, table, row }, { action: 'roll_on', table: 'Invented', row: 'Sparks' });
    assert.equal(act('declare table_roll "Invented" + 1 area 2 row "Sparks"').row, 'Sparks');
    assert.throws(() => act('roll_on "Invented" row 5'), /Expected a row's outcome text/);

    const ctx = {};
    applyAction(act('roll_on "Invented" row "Sparks"'), ctx, { ruleName: 'X' });
    applyAction(act('roll_on "Invented"'), ctx, { ruleName: 'X' });
    assert.deepEqual(ctx.tableRolls.map((r) => r.row), ['Sparks', null]);
});

test('the attack and parry flows honour a fixed row, and leave its effects alone', () => {
    const reg = buildRegistry(`
roll_table "Invented" { die 1d5
  1-4: "Quiet"
  5: "Sparks" => "Stunned" then emit "Sparks fly"
}
quality "Sparky" { on ON_HIT when has_quality("Sparky") then roll_on "Invented" row "Sparks" }
quality "Sparky Guard" { on POST_PARRY when has_quality("Sparky Guard") then roll_on "Invented" row "Sparks" }`);
    const hit = resolveAttack({
        characteristics: { bs: 50, s: 30, t: 30 }, weapon: ranged(['Sparky']),
        action: 'Standard Attack', target: { armour: 0, toughnessBonus: 0 },
    }, riggedDice([d100(20), die(5, 10)]), reg);                  // hit, damage — no table die
    const te = hit.hits[0].targetEffects;
    assert.deepEqual([te.tableRolls[0].text, te.tableRolls[0].roll], ['Sparks', null]);
    assert.deepEqual(te.statuses.map((s) => [s.status, s.reason]), [['Stunned', '"Sparks" on Invented']]);
    assert.ok(!hit.effects.some((e) => e.name === 'Sparks fly'));

    const parry = resolveParry({ characteristics: { ws: 40 }, weapon: { name: 'Probe', qualities: ['Sparky Guard'] } },
        riggedDice([d100(10)]), reg);
    assert.equal(parry.tableRolls[0].text, 'Sparks');
});
