/**
 * ship_build pipeline (RT voidships) — node --test. Synthetic ships only: the golden comparison against the
 * voidship roster's 233 ships lives with the roster (it carries campaign data).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../lib/dsl/compiler.mjs';
import { Registry } from '../lib/pipeline.mjs';
import { buildShip } from '../lib/ship-build.mjs';

const RULES = `
package "test.ships" { system "rt1" }
ship "Crew baseline" {
  on ship_build.BASE
  then set morale = 100; set population = 100
}
component "Auger" {
  meta { ref "auger" }
  on ship_build.COMPONENTS
  then set detection += 5
  when situation("in orbit") then set detection += 10
}
component "Shields" {
  meta { ref "shield2" }
  on ship_build.COMPONENTS
  then set shields = 2
}
component "Single shield" {
  meta { ref "shield1" }
  on ship_build.COMPONENTS
  then set shields = 1
}
component "Field Bracing" {
  meta { ref "bracing" }
  on ship_build.COMPONENTS
  when component.has_variable then set integrity += min(component.variable * 2, 6)
}
component "Training" {
  meta { ref "training" }
  on ship_build.COMPONENTS
  when component.quality == "best" then set morale += 5
  when component.quality == "" then set morale += 2
}
hull "Sturdy" {
  meta { ref "sturdy" }
  on ship_build.COMPONENTS
  then set armour += 1
}
ship "House armour" {
  on ship_build.DERIVED
  when ship.house_rules and has_stat("armour") then set armour = max(0, stat("armour") - 12)
  when ship.house_rules and has_stat("shields") then set shields = stat("shields") * 2
}
`;
const reg = () => new Registry().addAll(compile(RULES));
const hull = { stats: { speed: 8, manoeuvrability: 20, detection: 10, armour: 18, turrets: 1, integrity: 40 }, hullClass: 'frigate' };

test('base, provided and added values fold like the roster', () => {
    const r = buildShip(reg(), { hull, parts: [
        { name: 'Hull', refs: ['sturdy'] },
        { name: 'Auger', refs: ['auger'], working: true },
        { name: 'Shields', refs: ['shield2'], working: true },
        { name: 'Single', refs: ['shield1'], working: true },
        { name: 'Bracing', refs: ['bracing'], working: true, variable: 4 },
        { name: 'Training', refs: ['training'], quality: 'best' },
    ] });
    assert.deepEqual(r.nominal, { speed: 8, manoeuvrability: 20, detection: 15, armour: 19, turrets: 1, integrity: 46, shields: 2, morale: 105, population: 100 });
    assert.deepEqual(r.current, r.nominal);
});

test('broken parts count in nominal only; conditional effects need their situation', () => {
    const ship = { hull, parts: [{ name: 'Auger', refs: ['auger'], working: false }, { name: 'Shields', refs: ['shield2'], working: false }] };
    const r = buildShip(reg(), ship);
    assert.equal(r.nominal.detection, 15);
    assert.equal(r.current.detection, 10);
    assert.equal(r.nominal.shields, 2);
    assert.equal(r.current.shields, null);                    // unknown until something provides it
    const o = buildShip(reg(), { hull, parts: [{ name: 'Auger', refs: ['auger'] }], situations: ['in orbit'] });
    assert.equal(o.current.detection, 25);
});

test('no stat block: hull stats stay unknown, +n is skipped, Morale still counts', () => {
    const r = buildShip(reg(), { hull: { stats: null }, parts: [{ name: 'Auger', refs: ['auger'] }, { name: 'T', refs: ['training'] }] });
    assert.equal(r.nominal.detection, null);
    assert.equal(r.nominal.morale, 102);
});

test('DERIVED rules act on the folded line (house rules)', () => {
    const ship = { hull, houseRules: true, parts: [{ name: 'Shields', refs: ['shield2'] }] };
    const r = buildShip(reg(), ship);
    assert.equal(r.nominal.armour, 6);
    assert.equal(r.nominal.shields, 4);
    assert.equal(buildShip(reg(), { hull: { stats: { ...hull.stats, armour: 5 } }, houseRules: true, parts: [] }).nominal.armour, 0);
});

test('ship stat slots refuse to run outside ship_build', () => {
    assert.throws(() => compile('component "X" { on MODIFIERS then set armour += 1 }')[0].apply({}), /ship_build/);
});
