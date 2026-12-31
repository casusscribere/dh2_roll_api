/**
 * ship_build pipeline (RT voidships) — node --test. Synthetic ships only: the golden comparison against the
 * voidship roster's 233 ships lives with the roster (it carries campaign data).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../lib/dsl/compiler.mjs';
import { Registry } from '../lib/pipeline.mjs';
import { buildShip, builtInFindings } from '../lib/ship-build.mjs';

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
  when has_circumstance("in orbit") then set detection += 10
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
  when component.craftsmanship == "Best" then set morale += 5
  when component.craftsmanship == "Common" then set morale += 2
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

test('broken parts count in nominal only; conditional effects need their circumstance', () => {
    const ship = { hull, parts: [{ name: 'Auger', refs: ['auger'], working: false }, { name: 'Shields', refs: ['shield2'], working: false }] };
    const r = buildShip(reg(), ship);
    assert.equal(r.nominal.detection, 15);
    assert.equal(r.current.detection, 10);
    assert.equal(r.nominal.shields, 2);
    assert.equal(r.current.shields, null);                    // unknown until something provides it
    const o = buildShip(reg(), { hull, parts: [{ name: 'Auger', refs: ['auger'] }], circumstances: ['in orbit'] });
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

// --- modifier list, totals, checks, policy -----------------------------------------------------------------------
import { shipModifiers, shipTotals, shipFindings } from '../lib/ship-build.mjs';
import { POLICIES, policyFor } from '../lib/policies.mjs';

const MORE = `
component "Gunnery deck" {
  meta { ref "gun" }
  on ship_build.MODIFIERS
  when not component.first_only then declare modifier "Ballistic Skill Tests" 10 text "+10 BS."; declare modifier "Detection" 5 core "detection" text "+5 Detection."
  when component.first_only then declare modifier "Ballistic Skill Tests" 10 text "+10 BS."
}
ship "Leaky reactor" {
  meta { ref "leak" }
  on ship_build.MODIFIERS
  then declare modifier "Power" -2 text "The ship suffers -2 Power."
}
component "Lance (checks)" {
  meta { ref "rec:lance" }
  on ship_build.VALIDATE
  when component.in_weapon_slot and (ship.category == "F" or ship.category == "R") and not (component.location == "prow") then declare finding "slot" "Lances go in the prow on small ships." value component.location expected "prow"
}
ship "Weapon capacity" {
  on ship_build.VALIDATE
  when ship.has_capacity and weapons_at("prow") > capacity_at("prow") then declare finding "capacity" ship.hull_record + " has " + capacity_at("prow") + " prow weapon slot(s)." value weapons_at("prow") expected capacity_at("prow")
}
ship "Essentials" {
  on ship_build.VALIDATE
  when not has_role("Warp Engine") then declare finding "essential_missing" "No Warp Engine." value "Warp Engine"
}
ship "One history" {
  on ship_build.VALIDATE
  when extras_count("past_history") > 1 then declare finding "complication_limit" "Lists " + extras_count("past_history") + ": " + join(extras_named("past_history"), ", ") + "." value extras_named("past_history")
}
mechanic "System gate" {
  on ship_build.VALIDATE
  when system == "rt1" then declare finding "note" "rt1 rules"
}
`;
const reg2 = () => new Registry().addAll(compile(MORE));

test('modifier list: sentences become entries; first-only sources keep their whole text; tally and Power per policy', () => {
    const ship = { source: 'book', modifierSources: [
        { name: 'Component: Gunnery deck', refs: ['gun'], kind: 'component', fromComponent: true },
        { name: 'Card ability', refs: ['gun'], kind: 'card', firstOnly: true, text: 'Gunnery deck: +10 BS, +5 Detection' },
        { name: 'Hull: Rusty — Leaky reactor', refs: ['leak'], kind: 'other' },
    ] };
    const m = shipModifiers(reg2(), ship);
    assert.deepEqual(m.modifiers.map((x) => [x.source, x.text, x.parsed.length]), [
        ['Component: Gunnery deck', '+10 BS.', 1], ['Component: Gunnery deck', '+5 Detection.', 1],
        ['Card ability', 'Gunnery deck: +10 BS, +5 Detection', 1], ['Hull: Rusty — Leaky reactor', 'The ship suffers -2 Power.', 1]]);
    assert.deepEqual(m.tally, {});                               // a book ship's stat line already has its components
    assert.deepEqual(shipModifiers(reg2(), { ...ship, source: 'custom' }).tally, { detection: 5 });
    assert.deepEqual(m.powerAdjustments, [{ source: 'Rusty — Leaky reactor', delta: -2, text: 'The ship suffers -2 Power.' }]);
});

test('totals: Space and Power sums, unchosen options free, generated Power, adjustments', () => {
    const t = shipTotals({ spaceTotal: 40, loadout: [
        { space: 12, powerGenerated: 40 }, { space: 5, power: 10 }, { space: 2, power: 3, drawsPower: false },
        { space: 9, power: 9, option: true }, { isHull: true, space: 99 }, {}] }, [{ delta: -2 }]);
    assert.deepEqual(t, { space_used: 19, power_used: 13, power_total: 38, space_remaining: 21, power_remaining: 25, components_without_values: 1, power_idle: 3 });
});

test('checks: per-part rules, ship rules, text built from facts; the system fact', () => {
    const ship = { category: 'F', hull: { name: 'Invented-class Frigate', capacity: { prow: 1 } },
        parts: [{ name: 'Lance', refs: ['rec:lance'], location: 'dorsal' }, { name: 'Macro', location: 'prow' }, { name: 'Macro 2', location: 'prow' },
            { name: 'Warp drive', role: 'Plasma Drive' }],
        extras: [{ name: 'Wolf in Sheep\'s Clothing', kind: 'past_history' }, { name: 'Haunted', kind: 'past_history' }] };
    const f = shipFindings(reg2(), ship);
    assert.deepEqual(f.map((x) => [x.kind, x.message, x.value, x.expected]), [
        ['slot', 'Lances go in the prow on small ships.', 'dorsal', 'prow'],
        ['capacity', 'Invented-class Frigate has 1 prow weapon slot(s).', 2, 1],
        ['essential_missing', 'No Warp Engine.', 'Warp Engine', null],
        ['complication_limit', 'Lists 2: Wolf in Sheep\'s Clothing, Haunted.', ['Wolf in Sheep\'s Clothing', 'Haunted'], null],
        ['note', 'rt1 rules', null, null]]);
    assert.ok(!shipFindings(reg2(), ship, { system: 'dh2' }).some((x) => x.kind === 'note'));
});

test('POLICIES: DH2 and RT count degrees differently; unknown systems fall back to dh2', () => {
    assert.equal(POLICIES.dh2.degrees(45, 23, true), 3);       // 1 + (4 − 2)
    assert.equal(POLICIES.rt1.degrees(45, 23, true), 2);       // tens difference
    assert.equal(policyFor('nope'), POLICIES.dh2);
    assert.equal(POLICIES.dh2.ship, null);
});

// --- Phase 3: the /api/ship route (the roster's transport) and conditional contributions ---------------------------
import { dispatch, MAX_SHIP_ENTRIES, _SHIP_RULES } from '../lib/api-router.mjs';

test('POST /api/ship: rules sent once, then by key; conditional effects listed but not counted', () => {
    const dsl = [RULES];
    const first = dispatch('POST', '/api/ship', { dsl });
    assert.equal(first.status, 200);
    const r = dispatch('POST', '/api/ship', { dslKey: first.body.dslKey, conditional: true,
        ship: { hull, parts: [{ name: 'Auger', uid: 'u1', refs: ['auger'] }] } });
    assert.equal(r.status, 200);
    assert.equal(r.body.nominal.detection, 15);
    assert.deepEqual(r.body.contributions.map((c) => [c.stat, c.delta, c.uid, c.conditional, c.text ?? null]),
        [['detection', 5, 'u1', false, null], ['detection', 10, 'u1', true, 'in orbit']]);
    assert.equal(dispatch('POST', '/api/ship', { dslKey: 'missing', ship: { hull, parts: [] } }).status, 400);
    assert.equal(dispatch('POST', '/api/ship', { dsl: ['component "X" { on ship_build.NOPE then set armour += 1 }'] }).status, 400);
});

test('findings carry field and source', () => {
    const reg = new Registry().addAll(compile('ship "Cap" { on ship_build.VALIDATE when weapons_at("prow") > capacity_at("prow") then declare finding "capacity" "too many" value weapons_at("prow") field "prow" source "RT p200" }'));
    const f = shipFindings(reg, { hull: { capacity: { prow: 0 } }, parts: [{ location: 'prow' }] });
    assert.deepEqual([f[0].field, f[0].source, f[0].value], ['prow', 'RT p200', 1]);
});

test('POST /api/ship: a later package can replace a rule by its qualified id', () => {
    const base = 'package "book" { system "rt1" }\ncomponent "Auger" { meta { ref "auger" } on ship_build.COMPONENTS then set detection += 5 }';
    const mine = 'package "mine" { system "rt1" }\ncomponent "Better auger" { meta { ref "auger" } replaces "book/auger" on ship_build.COMPONENTS then set detection += 7 }';
    const r = dispatch('POST', '/api/ship', { dsl: [base, mine], ship: { hull, parts: [{ name: 'A', refs: ['auger'] }] } });
    assert.equal(r.body.nominal.detection, 17);
});

test('POST /api/ship: a replacing rule bound to a part replaces only that part\'s rule of the name', () => {
    const base = 'package "book" { system "rt1" }\ncomponent "Twin" { meta { ref "a" } on ship_build.COMPONENTS then set detection += 5 }\n'
        + 'component "Twin" { meta { ref "b" } on ship_build.COMPONENTS then set detection += 1 }';
    const mine = 'package "mine" { system "rt1" }\ncomponent "Mine" { meta { ref "a" } replaces "book/twin" on ship_build.COMPONENTS then set detection += 7 }';
    const r = dispatch('POST', '/api/ship', { dsl: [base, mine], ship: { hull, parts: [{ name: 'A', refs: ['a'] }, { name: 'B', refs: ['b'] }] } });
    assert.equal(r.body.nominal.detection, 18);              // 10 + 7 (a, replaced) + 1 (b, kept)
});

test('POST /api/ship: a rule set whose hash collides with another is never served the other\'s rules', () => {
    // FNV-1a is not collision-resistant, so a crafted rule set can share the hash of the GM's rules. Simulate that
    // by planting an impostor entry under the hash of RULES; sending RULES must not reuse it.
    const fnv = (str) => {
        let h = 0xcbf29ce484222325n;
        for (let i = 0; i < str.length; i++) { h ^= BigInt(str.charCodeAt(i)); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
        return h.toString(16).padStart(16, '0');
    };
    _SHIP_RULES.clear();
    const impostor = { text: 'impostor', registry: new Registry(), index: { byRef: new Map(), unbound: [] } };
    _SHIP_RULES.set(fnv(RULES), impostor);
    const r = dispatch('POST', '/api/ship', { dsl: [RULES], ship: { hull, parts: [{ name: 'Auger', uid: 'u1', refs: ['auger'] }] } });
    assert.equal(r.status, 200);
    assert.equal(r.body.nominal.detection, 15);                        // RULES' own effects, not the empty impostor
    assert.notEqual(r.body.dslKey, fnv(RULES));                        // a fresh key, the impostor's left alone
    assert.equal(_SHIP_RULES.get(fnv(RULES)), impostor);
    // the same text again finds its own entry; different text gets a different key
    assert.equal(dispatch('POST', '/api/ship', { dsl: [RULES] }).body.dslKey, r.body.dslKey);
    assert.notEqual(dispatch('POST', '/api/ship', { dsl: [RULES + '\n'] }).body.dslKey, r.body.dslKey);
    _SHIP_RULES.clear();
});

test('POST /api/ship: the rule set\'s roll_tables and actions are loaded with its effects', () => {
    const dsl = ['roll_table "Invented Mishaps" { die 1d5 1-5: "Nothing" }', 'action "Invented Drill" { type Free }'];
    const r = dispatch('POST', '/api/ship', { dsl });
    assert.equal(r.status, 200);
    const entry = _SHIP_RULES.get(r.body.dslKey);
    assert.equal(entry.registry.table('invented mishaps')?.rows.length, 1);
    assert.equal(entry.actions?.[0]?.name, 'Invented Drill');
});

// --- GM voidship keyword review (2026-12-21): modifier clauses, Morale damage, component states, origin tags ---
import { moraleDamage, isSituational } from '../lib/ship-build.mjs';

test('declare modifier clauses travel on the entry; situational ones stay out of the tally; arcs total apart', () => {
    const r = new Registry().addAll(compile(`
ship "Plates" { meta { ref "p" } on ship_build.MODIFIERS then declare modifier "Armour (prow)" 2 core "armour" arc "prow" group "Ship stats" text "+2 Armour in its front arc only"; declare modifier "Ramming damage" 0 group "Ramming and Boarding" action "Ramming" text "1d5 additional damage when ramming" }
ship "Tomes" { meta { ref "t" } on ship_build.MODIFIERS then declare modifier "Forbidden Lore tests" 10 group "Crew tests" gate "Aboard" toggle "GM deems applicable" text "t" }
ship "Geo" { meta { ref "g" } on ship_build.MODIFIERS then declare modifier "Morale damage" -1 min 1 group "Morale damage" text "g" }
ship "Dark" { meta { ref "d" } on ship_build.MODIFIERS then declare modifier "Augury against this ship" -20 group "Against this ship" against action "Active Augury" text "d" }
ship "Aura" { meta { ref "a" } on ship_build.MODIFIERS then declare modifier "Piloting and Navigation tests" 5 group "Auras" receivers "allied ships" range 10 duration 2 text "a" }
ship "Misc" { meta { ref "m" } on ship_build.MODIFIERS then declare modifier "Core Architecture" 0 group "Miscellaneous" shown text "m" }`));
    const ship = { source: 'custom', modifierSources: ['p', 't', 'g', 'd', 'a', 'm'].map((x) => ({ name: x, refs: [x], kind: 'other' })) };
    const out = shipModifiers(r, ship, { system: 'rt1' });
    const by = Object.fromEntries(out.modifiers.flatMap((m) => m.parsed).map((p) => [p.stat, p]));
    assert.equal(by['Armour (prow)'].arc, 'prow');
    assert.equal(by['Ramming damage'].action, 'Ramming');
    assert.deepEqual([by['Forbidden Lore tests'].gate, by['Forbidden Lore tests'].toggle], ['Aboard', 'GM deems applicable']);
    assert.equal(by['Morale damage'].min, 1);
    assert.equal(by['Augury against this ship'].against, true);
    assert.deepEqual([by['Piloting and Navigation tests'].range, by['Piloting and Navigation tests'].duration], [10, 2]);
    assert.equal(by['Core Architecture'].shown, true);
    assert.deepEqual(out.tally, { armour_prow: 2 });
    assert.equal(isSituational(by['Armour (prow)']), false);
    assert.equal(isSituational(by['Forbidden Lore tests']), true);
});

test('moraleDamage: sum the deltas, then the highest minimum, never raising lower damage (V23)', () => {
    const mods = [{ delta: 2 }, { delta: -4, min: 0 }, { delta: -1, min: 1 }];
    assert.equal(moraleDamage(2, mods), 1);          // the GM's examples
    assert.equal(moraleDamage(7, mods), 4);
    assert.equal(moraleDamage(0, mods), 0);          // a minimum never raises damage that was lower
    assert.equal(moraleDamage(5, [{ delta: -1, min: 1 }, { delta: -3, min: 1 }]), 1);   // Hold Fast! with 2 DoS + Bizarre Geometries
    assert.equal(moraleDamage(5, []), 5);
});

test('component states: Disabled follows the ladder; depressurised and burning parts still work; Fire Aboard', () => {
    const r = new Registry().addAll(compile(`
component "Probe" { on ship_build.VALIDATE then declare finding "state" component.state value component.disabled expected component.working field component.on_fire }
ship "Fire" { on ship_build.VALIDATE when ship.fire_aboard and has_condition("Fire Aboard") then declare finding "fire" "Fire Aboard" }
ship "Crip" { on ship_build.VALIDATE when has_condition("Crippled") then declare finding "crippled" "Crippled" }`));
    const parts = [
        { name: 'a', refs: ['x'], state: 'unpowered' },
        { name: 'b', refs: ['x'], depressurised: true },
        { name: 'c', refs: ['x'], onFire: true },
        { name: 'd', refs: ['x'], disabled: true },
        { name: 'e', refs: ['x'], state: 'destroyed' },
    ];
    // bind the probe to the parts: index it as unbound component rule run per part via a ref
    const probe = new Registry().addAll(compile('component "Probe" { meta { ref "x" } on ship_build.VALIDATE then declare finding "state" component.state value component.disabled expected component.working field component.on_fire }'));
    const f = shipFindings(probe, { parts });
    assert.deepEqual(f.map((x) => [x.part, x.message, x.value, x.expected, x.field]), [
        ['a', 'unpowered', true, false, false],
        ['b', 'intact', false, true, false],
        ['c', 'intact', false, true, true],
        ['d', 'intact', true, false, false],
        ['e', 'destroyed', true, false, false],
    ]);
    const kinds = shipFindings(r, { parts, conditions: ['Crippled'] }).map((x) => x.kind);
    assert.ok(kinds.includes('fire') && kinds.includes('crippled'));
    assert.ok(!shipFindings(r, { parts: [{ name: 'z', refs: [] }] }).some((x) => x.kind === 'fire'));
    assert.ok(shipFindings(r, { parts: [], conditions: ['Fire Aboard'], simplifiedRules: true }).some((x) => x.kind === 'fire'));
});

test('origin tags are flat; the Deathskulls check counts Imperium weapons; faction parts; klan count', () => {
    const r = new Registry().addAll(compile(`
ship "Deathskulls" { on ship_build.VALIDATE when parts_with_origin("Imperium", "weapon") > 1 then declare finding "faction" "Deathskulls: at most one Imperium weapon" value parts_with_origin("Imperium", "weapon") }
ship "Faction parts" { on ship_build.VALIDATE when join(parts_without_origin(), ", ") != "" then declare finding "faction" join(parts_without_origin(), ", ") }
ship "Da Klanz" { on ship_build.VALIDATE when keyword_count("Klan") != 1 then declare finding "klan" "exactly one klan" value keyword_count("Klan") }`));
    const ship = (parts, keywords = []) => ({ faction: 'Ork', allowedOrigins: ['Ork'], keywords, parts });
    const macro = (n, tags) => ({ name: n, refs: [], isWeapon: true, originTags: tags });
    const one = shipFindings(r, ship([macro('m1', ['Human', 'Imperium']), macro('m2', ['Xenos', 'Ork'])], [{ name: 'Deathskulls', group: 'Klan' }]));
    assert.deepEqual(one.map((x) => x.kind), ['faction']);          // only the Faction-parts check: m1 is not Ork
    assert.equal(one[0].message, 'm1');
    const two = shipFindings(r, ship([macro('m1', ['Human', 'Imperium']), macro('m2', ['Human', 'Imperium', 'Adeptus Mechanicus'])]));
    assert.deepEqual(two.map((x) => x.kind).sort(), ['faction', 'faction', 'klan']);
});

test('built-ins present and powered; parts raising a stat', () => {
    const r = new Registry().addAll(compile(`
ship "Cargo Hauler (2)" { on ship_build.VALIDATE when parts_named("Main Cargo Hold", "working") < 2 then declare finding "built_in" "needs 2 powered Main Cargo Holds" value parts_named("Main Cargo Hold", "working") expected 2 }
ship "Ancient" { on ship_build.VALIDATE when join(parts_raising("armour"), ", ") != "" then declare finding "restricted" join(parts_raising("armour"), ", ") }`));
    const f = shipFindings(r, { parts: [{ name: 'Main Cargo Hold', refs: [] }, { name: 'Main Cargo Hold', refs: [], state: 'unpowered' },
        { name: 'Armour Plating', refs: [], raises: ['armour'] }, { name: 'Hull', isHull: true, raises: ['armour'] }] });
    assert.deepEqual(f.map((x) => [x.kind, x.value ?? x.message]), [['built_in', 1], ['restricted', 'Armour Plating']]);
});

// ---- hull keywords (2026-12-22): the HULL declarations phase, ref-gated DERIVED, toggles, grants, actions ----
const KW_RULES = `
package "test.hullkw" { system "rt1" }
hull "Cargo Hauler (2)" {
  meta { ref "kw:cargo2" }
  on ship_build.HULL
  then declare builtin "core/main_cargo_hold" count 2 power 2 locked
}
hull "Carrier" {
  meta { ref "kw:carrier" }
  on ship_build.HULL
  then declare builtin "bk/landing_bay" count 2 at "port,starboard" power 1 locked
}
hull "Fiery Temperament" {
  meta { ref "kw:fiery" }
  on ship_build.HULL
  then declare component_modifier type "Plasma Drive" power_generated 2 text "+2 Power Generated."
}
hull "Powered by Stars" {
  meta { ref "kw:stars" }
  on ship_build.HULL
  when toggle("Plasma harvested this year", true) then declare component_modifier type "Plasma Drive" power_generated 10
}
hull "Outfitted for War" {
  meta { ref "kw:outfitted" }
  on ship_build.HULL
  then declare counts_as "cruiser" for "Void Shields"
}
component "Cruiser-only shield (checks)" {
  meta { ref "rec:cshield" }
  on ship_build.VALIDATE
  when ship.category == "F" and not class_granted("C") then declare finding "eligibility" "Valid hulls: Cruiser; this vessel is a frigate."
}
hull "Oversized Monstrosity" {
  meta { ref "kw:oversized" }
  on ship_build.DERIVED
  priority 100
  then set speed += 0 - parts_raise_total("speed")
}
component "Thrusters" {
  meta { ref "thrusters" }
  on ship_build.COMPONENTS
  then set speed += 1
}
hull "Easy to Repair" {
  meta { ref "kw:easy" }
  on ship_build.HULL
  then declare action_modifier "Extended Repairs" hull_integrity 2; declare action "Harvest plasma" text "Three days."
}
`;
const kwReg = () => new Registry().addAll(compile(KW_RULES));
const hullStats = { speed: 4, manoeuvrability: 10, detection: 10, armour: 15, turrets: 1, integrity: 40 };

test('HULL: built-ins are declared by record id and checked automatically (count, working, slot)', () => {
    const ship = { hull: { stats: hullStats }, parts: [{ name: 'Special rule: Carrier', isHull: true, refs: ['kw:carrier'] },
        { name: 'Jovian bay', ref: 'bk/landing_bay', location: 'port' }, { name: 'Jovian bay', ref: 'bk/landing_bay', location: 'dorsal' }] };
    const r = buildShip(kwReg(), ship);
    assert.equal(r.facts.builtIns.length, 1);
    assert.deepEqual(r.facts.builtIns[0].at, ['port', 'starboard']);
    const bi = r.findings.filter((f) => f.kind === 'built_in');
    assert.equal(bi.length, 1, 'two present, one in the wrong slot');
    assert.match(bi[0].message, /port \/ starboard slots; fitted at dorsal/);
    // a broken one doesn't count; names never match
    ship.parts[1].state = 'destroyed'; ship.parts[2] = { name: 'Landing Bay', ref: 'other', location: 'starboard' };
    assert.match(buildShip(kwReg(), ship).findings.find((f) => f.kind === 'built_in').message, /has 0 working/);
});

test('HULL: component modifiers change Power generated; a toggle defaults on and can be switched off', () => {
    const loadout = [{ type: 'Plasma Drive', powerGenerated: 40 }, { type: 'Macrobattery', power: 4, space: 2 }];
    const ship = { hull: { stats: hullStats }, loadout, parts: [{ name: 'Special rule: Fiery', isHull: true, refs: ['kw:fiery'] },
        { name: 'Special rule: Stars', isHull: true, refs: ['kw:stars'] }] };
    let r = buildShip(kwReg(), ship);
    assert.equal(r.totals.power_total, 52);
    assert.equal(r.totals.component_adjustments.length, 2);
    assert.deepEqual(r.toggles.map((t) => [t.label, t.default, t.value]), [['Plasma harvested this year', true, true]]);
    r = buildShip(kwReg(), { ...ship, toggles: { 'Plasma harvested this year': false } });
    assert.equal(r.totals.power_total, 42);
    assert.equal(r.toggles[0].value, false, 'still listed while off');
});

test('HULL: counts_as grants reach class_granted for the part type only; facts can be brought in', () => {
    const parts = (type) => [{ name: 'Special rule: Outfitted', isHull: true, refs: ['kw:outfitted'] }, { name: 'Shield', type, refs: ['rec:cshield'] }];
    assert.equal(buildShip(kwReg(), { category: 'F', hull: { stats: hullStats }, parts: parts('Void Shields') }).findings.length, 0);
    assert.equal(buildShip(kwReg(), { category: 'F', hull: { stats: hullStats }, parts: parts('Macrobattery') }).findings.length, 1);
    const facts = buildShip(kwReg(), { hull: { stats: hullStats }, parts: parts('Void Shields').slice(0, 1) }).facts;
    // a per-component check call: one part, the hull's facts passed in (no built-in checks from a partial ship)
    assert.equal(buildShip(kwReg(), { category: 'F', facts, parts: [{ name: 'Shield', type: 'Void Shields', refs: ['rec:cshield'] }] }).findings.length, 0);
});

test('DERIVED rules bound to a ref run only where carried; parts_raise_total clamps in priority order', () => {
    const base = { hull: { stats: hullStats }, parts: [{ name: 'Thrusters', refs: ['thrusters'] }] };
    assert.equal(buildShip(kwReg(), base).current.speed, 5, 'not carried: no clamp');
    const r = buildShip(kwReg(), { ...base, parts: [...base.parts, { name: 'Special rule: Oversized', isHull: true, refs: ['kw:oversized'] }] });
    assert.equal(r.current.speed, 4);
    assert.equal(r.nominal.speed, 4);
});

test('ship actions: Extended Repairs (RT Core p.228) with action_modifier bonuses, via /api/ship/action', async () => {
    const { dispatch } = await import('../lib/api-router.mjs');
    const ship = { parts: [{ name: 'Special rule: Easy', isHull: true, refs: ['kw:easy'] }] };
    let r = await dispatch('POST', '/api/ship/action', { dsl: [KW_RULES], ship, action: 'Extended Repairs',
        inputs: { weeks: [{ dos: 2, dof: 0 }, { dos: 0, dof: 1 }], roll: 3, integrity: 30, maxIntegrity: 40 } });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.success, r.body.restored, r.body.bonus, r.body.integrity], [true, 5, 2, 35]);
    r = await dispatch('POST', '/api/ship/action', { dsl: [KW_RULES], ship, action: 'Extended Repairs', inputs: { dos: 1, dof: 1, roll: 5 } });
    assert.deepEqual([r.body.success, r.body.restored], [false, 0]);
    r = await dispatch('POST', '/api/ship/action', { dsl: [KW_RULES], ship, action: 'Extended Repairs', inputs: { dos: 3, dof: 0, roll: 5, integrity: 38, maxIntegrity: 40 } });
    assert.deepEqual([r.body.restored, r.body.capped], [2, true]);
    const f = buildShip(kwReg(), { ...ship, hull: { stats: hullStats } }).facts;
    assert.deepEqual(f.actions.map((a) => a.name), ['Harvest plasma']);
});

test('VALIDATE: parts_fitted_as (Hybrid Vessel) and has_extra (Hidden Predator) match variants and record ids', () => {
    const reg = new Registry().addAll(compile(`
package "test.hullkw2" { system "rt1" }
hull "Hybrid" {
  meta { ref "kw:hybrid" }
  on ship_build.VALIDATE
  when join(parts_fitted_as("transport", "cruiser"), ", ") != "" then declare finding "hull_type" "Take the cruiser variant: " + join(parts_fitted_as("transport", "cruiser"), ", ")
}
hull "Hidden" {
  meta { ref "kw:hidden" }
  on ship_build.VALIDATE
  when not has_extra("hist/wisc") then declare finding "restricted" "Needs Wolf in Sheep's Clothing"
}`));
    const parts = [{ name: 'Special rule', isHull: true, refs: ['kw:hybrid', 'kw:hidden'] },
        { name: 'Hold', variant: 'transport', variants: [['transport'], ['cruiser']] },
        { name: 'Bridge', variant: 'T', variants: [['T']] },
        { name: 'Quarters', variant: 'cruiser', variants: [['transport'], ['cruiser']] }];
    let f = shipFindings(reg, { parts, extras: [{ name: 'Wolf', ref: 'other', kind: 'past_history' }] });
    assert.deepEqual(f.map((x) => x.message).sort(), ["Needs Wolf in Sheep's Clothing", 'Take the cruiser variant: Hold']);
    f = shipFindings(reg, { parts: parts.slice(0, 3).filter((p) => p.name !== 'Hold'), extras: [{ name: 'Wolf', ref: 'hist/wisc', kind: 'past_history' }] });
    assert.deepEqual(f, []);
});

test('the ship routes refuse a ship with too many parts or modifier sources', () => {
    assert.equal(MAX_SHIP_ENTRIES, 500);
    const many = (n) => Array.from({ length: n }, (_, i) => ({ name: `Part ${i}`, refs: [] }));
    const { dslKey } = dispatch('POST', '/api/ship', { dsl: [RULES] }).body;
    for (const field of ['parts', 'modifierSources']) {
        for (const [path, more] of [['/api/ship', {}], ['/api/ship/action', { action: 'Extended Repairs' }]]) {
            const send = (n) => dispatch('POST', path, { dslKey, ship: { [field]: many(n) }, ...more });
            const refused = send(MAX_SHIP_ENTRIES + 1);
            assert.equal(refused.status, 400);
            assert.match(refused.body.error, new RegExp(`${field}.*501.*500`));
            assert.doesNotMatch(String(send(MAX_SHIP_ENTRIES).body.error ?? ''), /500/);
        }
    }
});

test('a modifier item names the part it comes from, when that part has a uid', () => {
    const src = { name: 'Component: Gunnery deck', refs: ['gun'], kind: 'component', fromComponent: true };
    const uids = (part) => shipModifiers(reg2(), { parts: [part], modifierSources: [src] }).modifiers.flatMap((m) => m.parsed).map((p) => p.uid);
    assert.deepEqual(uids({ uid: 'g1', name: 'Gunnery deck' }), ['g1', 'g1']);
    assert.deepEqual(uids({ name: 'Gunnery deck' }), [undefined, undefined]);
});

test('a ship_build rule cannot roll dice: an error when it is compiled, and again if one is run', () => {
    const refuse = (rule) => assert.throws(() => compile(rule), { name: 'DslError', message: /cannot roll dice \(rule "Odds/ });
    refuse('ship "Odds" { on ship_build.DERIVED then set armour += 1d100 }');
    refuse('ship "Odds" { on ship_build.BASE then set morale = 50 + 1d100 }');
    refuse('ship "Odds" { on ship_build.COMPONENTS when chance(25) then set speed += 1 }');
    refuse('ship "Odds" { on ship_build.COMPONENTS when 1d10 > 5 then set speed += 1 }');
    refuse('ship "Odds" { on ship_build.MODIFIERS then modify loss("morale") -1 min 1d5 }');
    refuse('ship "Odds" { on ship_build.VALIDATE then declare finding "odd" "Odd" value max(1, 1d5) }');
    refuse('keyword "Odds" { modify stat("speed") = 1d5 }');
    assert.ok(compile('keyword "Spiteful" { modify loss("morale") -1d5 }').length > 0);            // the die is data: the entry carries it
    assert.ok(compile('ship "Fire" { on upkeep.ROUND_END when chance(50) then lose morale 1d5 }').length > 0);

    const [eff] = compile('ship "Plain" { on ship_build.BASE then set speed = 1 }');
    const registry = new Registry().add({ ...eff, apply: (ctx) => ctx.rng(6) });
    assert.throws(() => buildShip(registry, { hull: { stats: null }, parts: [] }), /cannot roll dice/);
});

// --- a budget of work ------------------------------------------------------------------
test('building a ship stops where its budget of work is spent, and says so', () => {
    const rules = Array.from({ length: 10 }, (_, i) => `component "Many ${i}" { meta { ref "inv:many" } on ship_build.COMPONENTS then set armour += 1 }`).join('\n');
    const registry = new Registry().addAll(compile(rules));
    const ship = { hull: { stats: { armour: 0 } }, parts: Array.from({ length: 10 }, (_, i) => ({ name: `Part ${i}`, refs: ['inv:many'], working: true })) };
    const work = { n: 0, max: 25 };
    const cut = buildShip(registry, ship, { work });
    assert.deepEqual([work.n, cut.log.length, cut.findings], [25, 25, [{ kind: 'work_limit', limit: 25 }]]);
    const enough = { n: 0, max: 1000 };
    const whole = buildShip(registry, ship, { work: enough });
    assert.deepEqual([enough.n, whole.current.armour, whole.findings], [100, 100, []]);
    assert.deepEqual(buildShip(registry, ship).current, whole.current);
});

test('a ref listed twice on one part or source counts once', () => {
    const registry = new Registry().addAll(compile(`component "C" { meta { ref "inv:c" } on ship_build.COMPONENTS then set armour += 1 }
        component "M" { meta { ref "inv:c" } on ship_build.MODIFIERS then declare modifier "Morale" 1 }
        component "V" { meta { ref "inv:c" } on ship_build.VALIDATE then declare finding "odd" "Look" }`));
    const out = buildShip(registry, { hull: { stats: { armour: 0 } }, parts: [{ name: 'P', refs: ['inv:c', 'inv:c'], working: true }],
        modifierSources: [{ name: 'P', refs: ['inv:c', 'inv:c'], kind: 'component' }] });
    assert.deepEqual([out.current.armour, out.modifiers.length, out.findings.length], [1, 1, 1]);
});

test('each built-in declared costs work before it is looked at, with the parts it is compared with', () => {
    // one rule that declares twenty built-ins, and ten parts of the record they all name, none where it belongs
    const registry = new Registry().addAll(compile(`hull "H" { on ship_build.HULL then ${Array(20).fill('declare builtin "inv:x" count 99 at "prow"').join('; ')} }`));
    const ship = { hull: { stats: null }, parts: Array.from({ length: 10 }, (_, i) => ({ name: `P${i}`, ref: 'inv:x', location: 'aft', working: true })) };
    const { facts } = buildShip(registry, ship);
    assert.equal(facts.builtIns.length, 20);
    const told = (max) => { const work = { n: 0, max }; return [builtInFindings(ship, facts, work).length, work.n]; };
    assert.deepEqual(told(1e6), [40, 20 * (1 + 10 + 1 + 2)]);                      // the built-in, its ten parts, its slot, its two findings
    assert.deepEqual([told(0), told(1), told(14), told(15)], [[0, 0], [0, 12], [2, 14], [2, 26]]);
    assert.equal(builtInFindings(ship, facts).length, 40);
    const cut = buildShip(registry, ship, { work: { n: 0, max: 30 } }).findings;
    assert.deepEqual([cut.filter((f) => f.kind === 'work_limit').length, cut.filter((f) => f.kind === 'built_in').length < 10], [1, true]);
});

test('a built-in fitted in many wrong places lists only some of them, each cut short', () => {
    const facts = { builtIns: [{ ref: 'inv:x', count: 1, at: ['prow'] }] };
    const placed = (n, location) => builtInFindings({ parts: Array.from({ length: n }, () => ({ name: 'P', ref: 'inv:x', location })) }, facts)[0];
    assert.match(placed(3, 'aft').message, /fitted at aft, aft, aft\.$/);
    assert.equal(placed(3, 'aft').value, 'aft, aft, aft');
    assert.match(placed(300, 'aft').message, /fitted at (aft, ){10}and 290 more\.$/);
    assert.ok(JSON.stringify(placed(300, 'x'.repeat(5000))).length < 2500);
});

test('a check names a part by its place in the list when its index is no whole number', () => {
    const registry = new Registry().addAll(compile('component "V" { meta { ref "inv:c" } on ship_build.VALIDATE then declare finding "odd" "Look" }'));
    const at = (index) => buildShip(registry, { hull: { stats: null }, parts: [{ name: 'A', refs: [] }, { name: 'B', refs: ['inv:c'], index }] }).findings[0].partIndex;
    assert.deepEqual([undefined, null, 7, 0, 'x', 1.5, -1, { long: 'x' }].map(at), [1, 1, 7, 0, 1, 1, 1, 1]);
});

test('the slots of a built-in are at most eight, each kept once, and a finding lists only some of a longer list', () => {
    const rule = (at) => `hull "H" { on ship_build.HULL then declare builtin "inv:x" at "${at}" }`;
    const parts = [{ name: 'P', ref: 'inv:x', location: 'keel', working: true }];
    const built = (at) => buildShip(new Registry().addAll(compile(rule(at))), { hull: { stats: null }, parts });
    assert.deepEqual(built('Prow, port,prow').facts.builtIns[0].at, ['prow', 'port']);
    const eight = Array.from({ length: 8 }, (_, i) => `s${i}`);
    assert.equal(built([...eight, 's0'].join(',')).facts.builtIns[0].at.length, 8);
    assert.throws(() => compile(rule([...eight, 's8'].join(','))), /names 9 slots \(at most 8\)/);
    assert.throws(() => compile(`keyword "K" { builtin "inv:x" at "${[...eight, 's8'].join(',')}" }`), /names 9 slots/);
    // facts a caller brings are not compiled
    const work = { n: 0, max: 1e6 };
    const [found] = builtInFindings({ parts }, { builtIns: [{ ref: 'inv:x', count: 1, at: Array.from({ length: 5000 }, (_, i) => `slot${i}${'x'.repeat(200)}`) }] }, work);
    assert.equal(work.n, 1 + 1 + 5000 + 1);
    assert.match(found.message, / and 4990 more slots; fitted at keel\.$/);
    assert.ok(JSON.stringify(found).length < 2500);
});
