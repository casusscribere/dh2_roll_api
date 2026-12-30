/**
 * Action-aware predicates — `action` / `action_type` facts and is_action() /
 * is_reaction() functions, usable in `when` blocks across every flow (notably
 * the Parry reaction). node --test.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveParry, resolveAttack } from '../lib/engine.mjs';
import { buildRegistry, availableActionNames, availableQualities } from '../lib/rules/index.mjs';
import { compileActions, compileTables } from '../lib/dsl/compiler.mjs';
import { registerActions, actionType, isReaction, findAction } from '../lib/actions.mjs';
import { dispatch } from '../lib/api-router.mjs';
import { DslError, parse } from '../lib/dsl/parser.mjs';
import { FACTS, FUNCTIONS } from '../lib/dsl/interpreter.mjs';
import { riggedDice, d100, die } from './helpers.mjs';

// --- action subtypes (the `attack` subtype) ----------------------------------
test('is_attack / action_subtype read the action\'s subtype designations', () => {
    assert.equal(FACTS.is_attack({ action: 'Standard Attack' }), true);
    assert.equal(FACTS.is_attack({ action: 'Charge' }), true);
    assert.equal(FACTS.is_attack({ action: 'Parry' }), false);
    assert.equal(FACTS.is_attack({ action: 'Aim' }), false);
    assert.equal(FUNCTIONS.action_subtype({ action: 'Standard Attack' }, ['attack']), true);
    assert.equal(FUNCTIONS.action_subtype({ action: 'Standard Attack' }, ['ranged']), false);
});

test('Defensive applies its -10 only to attack-subtype actions', () => {
    const shield = (action) => resolveAttack({
        characteristics: { ws: 50, s: 30, t: 30 },
        weapon: { name: 'Shield', isMelee: true, damage: '1d5', pen: 0, damageType: 'Impact', rof: { single: true, burst: 0, full: 0 }, qualities: ['Defensive'] },
        action,
    }, riggedDice([d100(20), die(3, 10)]), buildRegistry());
    assert.equal(shield('Standard Attack').test.modifiers.defensive, -10);   // attack subtype → penalty
    assert.equal(FACTS.is_attack({ action: 'Defensive Stance' }), false);     // non-attack action: no penalty
});

/** What an action without the optional clauses compiles to, beside its name, type and subtypes. */
const NO_BODY = {
    system: 'dh2', granted: false, page: null, inputs: [], test: null,
    outcomes: { success: [], perDegree: [], failure: [] },
};

// --- the `action` DSL construct ----------------------------------------------
test('an `action` declaration compiles (with subtypes) and registers into the taxonomy', () => {
    const compiled = compileActions('action "Suppressing Fire" { type Full attack subtype area }\naction "Brace" { type Reaction }');
    assert.deepEqual(compiled, [
        { name: 'Suppressing Fire', type: 'Full', subtypes: ['attack', 'area'], ...NO_BODY },
        { name: 'Brace', type: 'Reaction', subtypes: [], ...NO_BODY },
    ]);
    registerActions(compiled);
    assert.equal(actionType('Suppressing Fire'), 'Full');
    assert.equal(isReaction('Brace'), true);
});

test('the built-in actions.dsl is registered at load (Parry is a Reaction)', () => {
    assert.ok(availableActionNames.includes('Parry'));
    assert.ok(availableActionNames.includes('Standard Attack'));
    assert.equal(actionType('Parry'), 'Reaction');
    assert.equal(actionType('All Out Attack'), 'Full');
});

const sword = { name: 'Sword', isMelee: true, damage: '1d10', pen: 0, damageType: 'Rending', rof: { single: true, burst: 0, full: 0 }, qualities: [] };

test('is_action / is_reaction gate a rule on the Parry reaction', () => {
    const reg = buildRegistry('quality "Riposte" { on PARRY when is_action("Parry") and is_reaction() then add modifier "riposte" = 5 }');
    const r = resolveParry({ characteristics: { ws: 40 }, weapon: { name: 'Sword', qualities: [] } }, riggedDice([d100(30)]), reg);
    assert.equal(r.test.modifiers.riposte, 5);
});

test('an action-gated rule does not fire on a different action', () => {
    const reg = buildRegistry('quality "Riposte" { on MODIFIERS when is_action("Parry") then add modifier "riposte" = 5 }');
    const r = resolveAttack({ characteristics: { ws: 50, s: 30, t: 30 }, weapon: sword, action: 'Standard Attack' },
        riggedDice([d100(20), die(5, 10)]), reg);
    assert.equal(r.test.modifiers.riposte, undefined);
});

test('action_type fact reflects the taxonomy (Parry → Reaction)', () => {
    const reg = buildRegistry('quality "ReactBonus" { on PARRY when action_type == "Reaction" then add modifier "react" = 3 }');
    const r = resolveParry({ characteristics: { ws: 40 }, weapon: { qualities: [] } }, riggedDice([d100(30)]), reg);
    assert.equal(r.test.modifiers.react, 3);
});

// --- action bodies -----------------------------------------------------------
const inSystem = (system, body) => `package "x" { system "${system}" }\n${body}`;
const DRILL = 'action "Invented Drill" { type Extended input component test "Tech-Use" -10 success then emit "Done", "ok" }';
const neg10 = { type: 'Unary', op: 'neg', operand: { type: 'Number', value: 10 } };
/** The DslError `fn` throws, checked for its message and position. */
const throwsAt = (fn, message, line, col) => assert.throws(fn, (e) => {
    assert.ok(e instanceof DslError, `expected a DslError, got ${e}`);
    assert.match(e.rawMessage, message);
    assert.deepEqual([e.line, e.col], [line, col]);
    return true;
});

test('an action without a body compiles with every new field empty', () => {
    assert.deepEqual(compileActions('action "Parry" { type Reaction }'), [{ name: 'Parry', type: 'Reaction', subtypes: [], ...NO_BODY }]);
});

test('an action body compiles: inputs, test and outcomes', () => {
    const [a] = compileActions(inSystem('rt1', DRILL));
    assert.deepEqual(a, {
        name: 'Invented Drill', type: 'Extended', subtypes: [], system: 'rt1', granted: false, page: null,
        inputs: ['component'],
        test: { skill: 'Tech-Use', modifier: neg10, stat: null, opposed: null },
        outcomes: { success: [{ type: 'Action', action: 'emit', name: 'Done', text: 'ok' }], perDegree: [], failure: [] },
    });
});

test('every clause of an action body compiles, in any order, with `;` closing a list', () => {
    const [a] = compileActions(inSystem('rt1', `action "Invented Hail" {
      failure then emit "Lost";
      per degree then emit "More"; emit "And more";
      success then emit "Won"; emit "Again";
      test "Command" 5 + 5 with stat("detection") opposed "Scrutiny" with stat("morale")
      input target, weapon, number, component
      meta { page 12 }
      granted  subtype hail  type Shooting
    }`));
    assert.deepEqual(a.test, {
        skill: 'Command', stat: 'detection', opposed: { skill: 'Scrutiny', stat: 'morale' },
        modifier: { type: 'Binary', op: '+', left: { type: 'Number', value: 5 }, right: { type: 'Number', value: 5 } },
    });
    assert.deepEqual(a.inputs, ['target', 'weapon', 'number', 'component']);
    assert.deepEqual([a.type, a.subtypes, a.granted, a.page], ['Shooting', ['hail'], true, 12]);
    const names = Object.fromEntries(Object.entries(a.outcomes).map(([k, list]) => [k, list.map((x) => x.name)]));
    assert.deepEqual(names, { success: ['Won', 'Again'], perDegree: ['More', 'And more'], failure: ['Lost'] });
    const [plain] = compileActions('action "X" { type Half test "Command" 0 opposed "Scrutiny" }');
    assert.deepEqual([plain.test.stat, plain.test.opposed], [null, { skill: 'Scrutiny', stat: null }]);
});

test('`granted` sets the flag', () => {
    assert.equal(compileActions('action "Invented Gift" { type Free granted }')[0].granted, true);
});

test('action types are checked against the system\'s policy', () => {
    throwsAt(() => compileActions(inSystem('dh2', DRILL)), /Half \| Full \| Reaction \| Free\) for system "dh2"$/, 2, 32);
    throwsAt(() => compileActions(DRILL), /Half \| Full \| Reaction \| Free\) for system "dh2"$/, 1, 32);          // no package: dh2
    throwsAt(() => compileActions(inSystem('rt1', 'action "X" { type Instant }')), /Free \| Manoeuvre \| Shooting \| Extended\) for system "rt1"$/, 2, 19);
    // an explicit system wins over the package's
    assert.equal(compileActions(inSystem('dh2', DRILL), { system: 'rt2' })[0].system, 'rt2');
    assert.equal(parse(DRILL).actions[0].actionType, 'Extended');                               // the parser takes any identifier
});

test('`fallback` is the system of a file that names none', () => {
    assert.equal(compileActions(DRILL, { fallback: 'rt1' })[0].system, 'rt1');
    assert.equal(compileActions(DRILL, { system: 'rt2', fallback: 'rt1' })[0].system, 'rt2');
    throwsAt(() => compileActions(inSystem('dh2', DRILL), { fallback: 'rt1' }), /for system "dh2"$/, 2, 32);   // the package's wins
});

test('the action-type error names the policy checked, never the file\'s own system text', () => {
    const src = inSystem('<b>odd</b>', DRILL);
    throwsAt(() => compileActions(src), /^Expected an action type \(Half \| Full \| Reaction \| Free\) for system "dh2"$/, 2, 32);
    throwsAt(() => compileActions(DRILL, { fallback: '<b>odd</b>' }), /^Expected an action type \(Half \| Full \| Reaction \| Free\) for system "dh2"$/, 1, 32);
});

test('/api/rules/validate checks a file without a package against the `system` it is sent', () => {
    const validate = (body) => dispatch('POST', '/api/rules/validate', body);
    assert.equal(validate({ rules: DRILL, system: 'rt1' }).status, 200);
    const refused = validate({ rules: DRILL });
    assert.equal(refused.status, 400);
    assert.match(refused.body.message, /for system "dh2"$/);
    assert.equal(validate({ rules: inSystem('dh2', DRILL), system: 'rt1' }).status, 400);   // the package's wins
});

test('/api/ship reads a file without a package system as rt1', () => {
    const r = dispatch('POST', '/api/ship', { dsl: [DRILL] });
    assert.equal(r.status, 200, r.body.error);
    assert.ok(r.body.dslKey);
    assert.throws(() => compileActions(DRILL), DslError);
    const dh2 = dispatch('POST', '/api/ship', { dsl: [inSystem('dh2', DRILL)] });
    assert.equal(dh2.status, 400);
    assert.match(dh2.body.error, /for system "dh2"/);
});

test('a malformed action body is a positioned error', () => {
    const bad = (body, message, col) => throwsAt(() => parse(`action "X" { ${body} }`), message, 1, col);
    bad('input crew', /^Unknown input 'crew' \(one of: component, target, weapon, number\)$/, 20);
    bad('test "A" 0 test "B" 0', /^Duplicate 'test' clause$/, 25);
    bad('success then emit "A" success then emit "B"', /^Duplicate 'success' clause$/, 36);
    bad('per round then emit "A"', /^Expected 'degree'$/, 18);
    bad('failure emit "A"', /^Expected 'then'$/, 22);
    bad('test "A" 0 with "detection"', /^Expected 'stat'$/, 30);
});

// --- load-time checks on action lists outside rules --------------------------
test('a misspelt name in an action body is a load-time error', () => {
    for (const clause of ['success', 'per degree', 'failure']) {
        const src = (action) => `action "X" { type Half ${clause} then ${action} }`;
        throwsAt(() => compileActions(src('set extra_dcie += 1')), /^Unknown slot 'extra_dcie' in action "X" \(slots: /, 1, 1);
        throwsAt(() => compileActions(src('set extra_dice += chnace(5)')), /^Unknown function 'chnace\(\)' in action "X"$/, 1, 1);
    }
    throwsAt(() => compileActions('action "X" { type Half test "Command" detectoin }'), /^Unknown fact 'detectoin' in action "X"$/, 1, 1);
});

test('a misspelt name in a table row\'s `then` list is a load-time error', () => {
    const src = (action) => `roll_table "T" { die 1d5 1-4: "Quiet" 5: "Sparks" then ${action} }`;
    throwsAt(() => compileTables(src('set extra_dcie += 1')), /^Unknown slot 'extra_dcie' in table "T" \(slots: /, 1, 1);
    throwsAt(() => compileTables(src('emit "A"; set extra_dice += chnace(5)')), /^Unknown function 'chnace\(\)' in table "T"$/, 1, 1);
    throwsAt(() => compileTables(src('flag detnoate')), /^Unknown flag 'detnoate' in table "T" \(flags: /, 1, 1);
    throwsAt(() => compileTables(src('set extra_dice += chance()')), /^Function 'chance\(\)' expects 1 argument, got 0 in table "T"/, 1, 1);
    assert.equal(compileTables(src('set extra_dice += 1'))[0].rows[1].actions.length, 1);
});

test('`modify` and `note` are refused outside a rule', () => {
    throwsAt(() => compileTables('roll_table "T" { die 1d5 1-5: "Quiet" then note "Hush" }'), /^'note' belongs in a rule at ship_build\.MODIFIERS, not in table "T"$/, 1, 1);
    throwsAt(() => compileActions('action "X" { type Half success then note "Hush" }'), /^'note' belongs in a rule at ship_build\.MODIFIERS, not in action "X"$/, 1, 1);
});

test('custom rules and /api/rules/validate still refuse a bad action, and now a bad table row', () => {
    const badType = 'action "X" { type Instant }';
    const badRow = 'roll_table "T" { die 1d5 1-5: "Quiet" then flag detnoate }\nquality "Q" { on MODIFIERS then add modifier "q" = 1 }';
    for (const [rules, message] of [[badType, /^Expected an action type/], [badRow, /^Unknown flag 'detnoate'/]]) {
        assert.throws(() => buildRegistry(rules), DslError);
        const r = dispatch('POST', '/api/rules/validate', { rules });
        assert.equal(r.status, 400);
        assert.match(r.body.message, message);
    }
});

test('findAction: any case, and the last declaration of a name wins', () => {
    const actions = ['action "Invented Drill" { type Half }', 'action "Other" { type Free }', 'action "INVENTED drill" { type Full }'].flatMap((s) => compileActions(s));
    assert.equal(findAction(actions, 'invented DRILL'), actions[2]);
    assert.equal(findAction(actions, 'other'), actions[1]);
    assert.equal(findAction(actions, 'nope'), undefined);
    assert.equal(findAction(undefined, 'nope'), undefined);
});
