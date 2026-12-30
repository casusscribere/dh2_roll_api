/**
 * The rule system reaches every nested d100 test: upkeep tests, on-hit target
 * tests and the opposed resist. Roll 39 against target 45 separates the two
 * policies: 2 degrees in dh2 (1 + tens difference), 0 in rt1 (6 points of margin
 * is not a full 10). node --test.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveAttack, resolveEngagement, resolveFocusPower, withEngagementSystem } from '../lib/engine.mjs';
import { tickEncounter } from '../lib/encounter.mjs';
import { compile } from '../lib/dsl/compiler.mjs';
import { Registry } from '../lib/pipeline.mjs';
import { dispatch } from '../lib/api-router.mjs';
import { riggedDice, d100, die } from './helpers.mjs';

test('an upkeep test counts degrees by the encounter system', () => {
    const enc = (system) => ({ schemaVersion: 1, kind: 'dh2.encounter', system, round: 1, actors: { a: {
        name: 'A', stats: { characteristics: { t: 45 }, unnatural: {} }, conditions: [{ name: 'Probe' }],
        armourDamage: {}, cooldowns: {}, wounds: { taken: 0 } } } });
    const reg = new Registry().addAll(compile('condition "Probe" { on upkeep.TURN_END when has_condition("Probe") then require_test "Toughness" 0 "fails" }'));
    const event = (system, roll = 39) => tickEncounter(enc(system), 'TURN_END', reg, riggedDice([d100(roll)])).events.find((e) => e.type === 'test');
    const dos = (system) => event(system).dos;
    assert.equal(dos('dh2'), 2);
    assert.equal(dos('rt1'), 0);
    assert.equal(dos(undefined), 2);          // an encounter without a system is dh2
    assert.equal(event('dh2', 51).dof, 2);    // failed by 6
    assert.equal(event('rt1', 51).dof, 0);
});

// to-hit 40 vs BS 45 → one hit; 1d10 damage 5; then the target's Toughness test
const onHitRules = () => new Registry().addAll(compile('quality "Probe" { on attack.ON_HIT when has_quality("Probe") then require_test "Toughness" 0 "fails" }'));
const probeGun = { name: 'Probe gun', damage: '1d10', penetration: 0, damageType: 'Impact', qualities: ['Probe'] };
const onHitDice = (roll) => riggedDice([d100(40), die(5, 10), d100(roll)]);

test('an on-hit target test counts degrees by the engagement system', () => {
    const resolved = (system, roll = 39) => resolveEngagement({
        system,
        attacker: { characteristics: { bs: 45 }, weapon: probeGun, action: 'Standard Attack' },
        defender: { characteristics: { t: 45 } },
        options: { autoResolveTests: true },
    }, onHitDice(roll), onHitRules()).attack.hits[0].targetEffects.tests[0].resolved;
    assert.equal(resolved('dh2').dos, 2);
    assert.equal(resolved('rt1').dos, 0);
    assert.equal(resolved(undefined).dos, 2);
    assert.equal(resolved('dh2', 51).dof, 2);
    assert.equal(resolved('rt1', 51).dof, 0);
});

test('an on-hit target test counts degrees by the attack system', () => {
    const dos = (system) => resolveAttack({
        system, characteristics: { bs: 45 }, weapon: probeGun, action: 'Standard Attack',
        target: { armour: 0, toughnessBonus: 0, toughness: 45 }, autoResolveTests: true,
    }, onHitDice(39), onHitRules()).hits[0].targetEffects.tests[0].resolved.dos;
    assert.equal(dos('dh2'), 2);
    assert.equal(dos('rt1'), 0);
});

test('the opposed resist of a Focus Power counts degrees by the input system', () => {
    const opposed = (system) => resolveFocusPower({
        system, characteristics: { wp: 45 }, psyRating: 3,
        power: { name: 'Probe', difficulty: 0, opposed: true }, opposed: { characteristics: { wp: 45 } },
    }, riggedDice([d100(25), d100(39)]), new Registry()).opposed;
    assert.equal(opposed('dh2').test.dos, 2);
    assert.equal(opposed('rt1').test.dos, 0);
    assert.equal(opposed('rt1').margin, 2);   // 20 points of margin vs less than 10
});

// One system for the whole engagement: to-hit 39 vs BS 45, damage 5, then the
// defender's reaction 39 vs 45 — 2 degrees each in dh2, 0 in rt1.
const engagement = (mode, extra = {}) => ({
    attacker: { characteristics: { bs: 45, ws: 45 }, weapon: { ...probeGun, isMelee: mode === 'parry' }, action: 'Standard Attack', ...extra.attacker },
    defender: { characteristics: { ag: 45, ws: 45, t: 45 }, weapon: { name: 'Probe blade', qualities: [] }, evasion: { mode }, ...extra.defender },
    ...('system' in extra ? { system: extra.system } : {}),
});
const degrees = (mode, extra) => {
    const r = resolveEngagement(engagement(mode, extra), riggedDice([d100(39), die(5, 10), d100(39)]), new Registry());
    return [r.attack.test.dos, r.reaction.test.dos];
};

for (const mode of ['dodge', 'parry']) {
    test(`a top-level system reaches to-hit and ${mode}`, () => {
        assert.deepEqual(degrees(mode, { system: 'rt1' }), [0, 0]);
        assert.deepEqual(degrees(mode, { system: 'dh2' }), [2, 2]);
        assert.deepEqual(degrees(mode, {}), [2, 2]);
    });

    test(`an explicit per-side system wins over the top-level one (${mode})`, () => {
        assert.deepEqual(degrees(mode, { system: 'rt1', attacker: { system: 'dh2' } }), [2, 0]);
        assert.deepEqual(degrees(mode, { system: 'rt1', defender: { system: 'dh2' } }), [0, 2]);
    });
}

test('without a top-level system, one side naming its system sets it for the engagement', () => {
    assert.deepEqual(degrees('dodge', { attacker: { system: 'rt1' } }), [0, 0]);
    assert.deepEqual(degrees('parry', { defender: { system: 'rt1' } }), [0, 0]);
});

test('/api/engage: every phase that rolls a test honours the top-level system', async () => {
    const dsl = 'quality "Probe" { on attack.ON_HIT when has_quality("Probe") then require_test "Toughness" 0 "fails" }';
    const phase = async (system, mode, name, roll, state = {}) => {
        const r = await dispatch('POST', '/api/engage', {
            ...engagement(mode, system ? { system } : {}), phase: name, state,
            options: { autoResolveTests: true }, customRules: dsl, forcedRolls: [roll],
        });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        return r.body;
    };
    const state = { attack: { hits: [{ hitNumber: 1, location: 'Body', damage: { total: 5 }, totalPenetration: 0 }] }, evaded: 0 };
    for (const [system, expected] of [['rt1', 0], ['dh2', 2], [undefined, 2]]) {
        // the built-in rules give a Standard Attack +10, so 49 vs 55 keeps the 6-point margin
        assert.equal((await phase(system, 'dodge', 'attack', 49)).test.dos, expected);
        assert.equal((await phase(system, 'dodge', 'evasion', 39)).reaction.test.dos, expected);
        assert.equal((await phase(system, 'parry', 'evasion', 39)).reaction.test.dos, expected);
        assert.equal((await phase(system, 'dodge', 'onhit', 39, state)).hits[0].targetEffects.tests[0].resolved.dos, expected);
    }
});

test('a null side or null options is accepted, as an absent one is', async () => {
    assert.deepEqual(withEngagementSystem({ attacker: { system: 'rt1' }, defender: null, options: null }),
        { attacker: { system: 'rt1' }, defender: { system: 'rt1' }, options: { system: 'rt1' } });
    assert.equal(withEngagementSystem({ attacker: null, defender: null }).attacker.system, 'dh2');

    const attack = async (defender) => {
        const r = await dispatch('POST', '/api/engage', { ...engagement('dodge'), defender, phase: 'attack', forcedRolls: [49] });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        return r.body;
    };
    const out = await attack(null);
    assert.equal(out.test.dos, 2);
    assert.equal(out.hits.length, 1);
    assert.deepEqual(out, await attack(undefined));
});
