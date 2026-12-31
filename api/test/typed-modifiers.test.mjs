/**
 * Typed modifiers (`modify`, `note`, `register`) — node --test. Synthetic rules and ships only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile, compileRegisters } from '../lib/dsl/compiler.mjs';
import { Registry } from '../lib/pipeline.mjs';
import { shipModifiers, buildShip, isSituational, selectModifiers, evalCondition } from '../lib/ship-build.mjs';
import { dispatch, _SHIP_RULES } from '../lib/api-router.mjs';

const REGISTERS = `
register skill { "Investigation", "Navigate", "Command" }
register ship_action { "silent_running" as "Silent Running" }
register objective { "Military", "Trade" }
register circumstance { "warp" as "In the warp", "orbit" as "In orbit" }
register toggle { "military_vs_planet" as "Military Objective against a planet", "lit" as "Running lights" default on }
register table { "warp_travel_encounters" as "Warp Travel Encounters" }
register weapon_type { "Macrobattery" }
register loss_cause { "depressurisation" as "Depressurisation" }
register role { "navigator" as "the Navigator" }
`;
const RULES = `${REGISTERS}
ship "Agile" { meta { ref "agile" } on ship_build.MODIFIERS then modify stat("manoeuvrability") +5 }
ship "Plates" { meta { ref "plates" } on ship_build.MODIFIERS then modify stat("armour") +2 arc "prow" text "+2 Armour in its front arc" }
ship "Data" { meta { ref "data" } on ship_build.MODIFIERS when aboard then modify test("Investigation") +10 for crew }
ship "Charts" { meta { ref "charts" } on ship_build.MODIFIERS when aboard and in("warp") then modify test("Navigate", "Warp") +10 for role("navigator") }
ship "Dampened" { meta { ref "damp" } on ship_build.MODIFIERS then modify action("silent_running") +15; modify incoming(stat("detection")) -15 }
ship "Bombard" { meta { ref "bomb" } on ship_build.MODIFIERS when toggle("military_vs_planet") then modify achievement("Military") +50 }
ship "Geometries" { meta { ref "geo" } on ship_build.MODIFIERS then modify loss("morale") -1 min 1; modify loss("population", "depressurisation") -1d5 }
ship "Guns" { meta { ref "guns" } on ship_build.MODIFIERS then modify attack("damage", "Macrobattery") +1; modify attack("bs") +5 per degree; modify table("warp_travel_encounters") -10 }
ship "Beacon" { meta { ref "beacon" } on ship_build.MODIFIERS when toggle("lit") and not in("warp") then modify test("Command") +5 for allies(10) }
ship "Sized" { meta { ref "sized" } on ship_build.MODIFIERS when component.has_variable and aboard then modify test("Command") component.variable * 5 for crew }
ship "Lore" { meta { ref "lore" } on ship_build.MODIFIERS then note "An ancient and storied vessel." }
`;
const ship = (...refs) => ({ source: 'custom', modifierSources: refs.map((x) => ({ name: x, refs: [x], kind: 'other' })) });
const flat = (out) => out.modifiers.flatMap((m) => m.parsed);
const reg = () => new Registry().addAll(compile(RULES));

test('a typed stat change counts in the tally; an arc totals apart; the old display fields are filled in', () => {
    const out = shipModifiers(reg(), ship('agile', 'plates'), { system: 'rt1' });
    const [a, p] = flat(out);
    assert.deepEqual([a.stat, a.delta, a.core, a.group], ['Manoeuvrability', 5, 'manoeuvrability', 'Ship stats']);
    assert.deepEqual(a.typed, { target: { kind: 'stat', name: 'manoeuvrability' }, for: { kind: 'ship' } });
    assert.equal(p.arc, 'prow');
    assert.deepEqual(out.tally, { manoeuvrability: 5, armour_prow: 2 });
    assert.equal(isSituational(a), false);
});

test('play conditions are stored, not tested at build time; build-time facts still gate the branch', () => {
    const out = shipModifiers(reg(), ship('data', 'charts', 'sized'), { system: 'rt1' });
    const [d, c] = flat(out);
    assert.equal(flat(out).length, 2);                                // "Sized": no variable on the source, so no entry
    assert.deepEqual(d.typed, { target: { kind: 'test', name: 'Investigation' }, for: { kind: 'crew' }, when: { is: 'aboard' } });
    assert.deepEqual([d.stat, d.group, d.gate, d.receivers, d.active], ['Investigation tests', 'Crew tests', 'Aboard', 'the crew', null]);
    assert.deepEqual(c.typed.when, { all: [{ is: 'aboard' }, { in: 'warp', label: 'In the warp' }] });
    assert.deepEqual(c.typed.target, { kind: 'test', name: 'Navigate', spec: 'Warp' });
    assert.deepEqual([c.stat, c.gate, c.receivers], ['Navigate (Warp) tests', 'Aboard, In the warp', 'the Navigator']);
    assert.deepEqual(out.tally, {});
    assert.equal(isSituational(d), true);
    const sized = { source: 'custom', modifierSources: [{ name: 's', refs: ['sized'], kind: 'other', variable: 2 }] };
    assert.equal(flat(shipModifiers(reg(), sized, { system: 'rt1' }))[0].delta, 10);
});

test('actions, incoming, achievement, losses, attacks, tables, dice and per-degree values', () => {
    const by = Object.fromEntries(flat(shipModifiers(reg(), ship('damp', 'bomb', 'geo', 'guns', 'lore'), { system: 'rt1' })).map((p) => [p.stat, p]));
    assert.deepEqual([by['Silent Running'].delta, by['Silent Running'].action, by['Silent Running'].group], [15, 'Silent Running', 'Ship actions']);
    assert.deepEqual([by['Detection against this ship'].against, by['Detection against this ship'].group], [true, 'Against this ship']);
    assert.deepEqual(by['Detection against this ship'].typed.target, { kind: 'incoming', of: { kind: 'stat', name: 'detection' } });
    assert.deepEqual([by['Military Achievement Points'].toggle, by['Military Achievement Points'].active], ['Military Objective against a planet', false]);
    assert.equal(by['Morale damage'].min, 1);
    const dep = by['Crew Population losses (Depressurisation)'];
    assert.deepEqual([dep.delta, dep.typed.dice, dep.typed.target.cause], [0, { count: 1, sides: 5, bonus: 0, negative: true }, 'depressurisation']);
    assert.equal(by['Macrobattery damage'].typed.target.weapon, 'Macrobattery');
    assert.equal(by['Ship weapon Ballistic Skill'].typed.per, 'degree');
    assert.equal(by['Warp Travel Encounters rolls'].delta, -10);
    assert.deepEqual([by.Note.note, by.Note.shown, by.Note.group], [true, true, 'Notes']);
});

test('a toggle a typed entry reads is listed with the ship\'s switches and follows the ship\'s setting', () => {
    const off = buildShip(reg(), { ...ship('bomb', 'beacon'), hull: { stats: null } });
    assert.deepEqual(off.toggles.map((t) => [t.id, t.label, t.default, t.value]),
        [['military_vs_planet', 'Military Objective against a planet', false, false], ['lit', 'Running lights', true, true]]);
    const on = buildShip(reg(), { ...ship('bomb', 'beacon'), hull: { stats: null }, toggles: { military_vs_planet: true }, circumstances: ['warp'] });
    const [m, b] = flat(on);
    assert.deepEqual([m.active, b.active], [true, false]);            // the beacon is off in the warp
});

test('names are checked when the rules are compiled', () => {
    const bad = (line, re) => assert.throws(() => compile(`${REGISTERS}\nship "X" { on ship_build.MODIFIERS ${line} }`), re);
    bad('then modify test("Investigations") +10', /"Investigations" is not a registered skill.*Did you mean "Investigation"/s);
    bad('then modify stat("Armour") +1', /Unknown ship stat "Armour".*Did you mean "armour"/s);
    bad('then modify achievement("Millitary") +50', /not a registered objective/);
    bad('when in("Warp") then modify stat("speed") +1', /"Warp" is not a registered circumstance.*Did you mean "warp"/s);
    bad('when toggle("nope") then modify stat("speed") +1', /not a registered toggle/);
    bad('then modify stat("armour") +1 arc "front"', /Unknown arc "front"/);
    bad('then modify stat("speed") +1 min 1', /'min' applies to loss/);
    bad('then modify stat("speed") +1 for role("cook")', /not a registered role/);
    bad('when aboard or ship.house_rules then modify stat("speed") +1', /can only be joined to build-time facts with 'and'/);
    bad('then modify stat("speed") +1; set speed += 1', /may hold nothing else/);
    bad('then modify bogus("speed") +1', /Expected what is modified/);
    bad('then modify incoming(incoming(stat("speed"))) +1', /cannot be nested/);
    assert.throws(() => compile('ship "X" { on ship_build.COMPONENTS then modify stat("speed") +1 }'), /belongs at ship_build.MODIFIERS/);
    assert.throws(() => compile('ship "X" { on ship_build.MODIFIERS then modify test("Tech-Use") +5 }'), /no file declares any \(add: register skill \{ "Tech-Use" \}\)/);
    assert.throws(() => compile('register colour { "red" }'), /Unknown register 'colour'/);
    assert.throws(() => compile('ship "X" { on ship_build.COMPONENTS when aboard then set speed += 1 }'), /Unknown fact 'aboard'/);
});

test('registers are shared across rule files; compiling a parsed program twice keeps the stored condition', () => {
    const rule = 'ship "Data" { meta { ref "data" } on ship_build.MODIFIERS when aboard then modify test("Investigation") +10 for crew }';
    assert.throws(() => compile(rule), /not a registered skill/);
    const { programs, registers } = compileRegisters([REGISTERS, rule]);
    for (let i = 0; i < 2; i++) {
        const r = new Registry().addAll(programs.flatMap((p) => compile(p, { registers })));
        assert.deepEqual(flat(shipModifiers(r, ship('data'), { system: 'rt1' }))[0].typed.when, { is: 'aboard' });
    }
    assert.deepEqual(registers.toJSON().ship_action, [{ id: 'silent_running', label: 'Silent Running' }]);
});

test('POST /api/ship: registers in one file serve typed rules in another, and are returned with the key', () => {
    _SHIP_RULES.clear();
    const rule = 'ship "Data" { meta { ref "data" } on ship_build.MODIFIERS when aboard then modify test("Investigation") +10 for crew }';
    const r = dispatch('POST', '/api/ship', { dsl: [rule, REGISTERS] });
    assert.equal(r.status, 200);
    assert.equal(r.body.registers.skill.length, 3);
    const b = dispatch('POST', '/api/ship', { dslKey: r.body.dslKey, ship: ship('data') });
    assert.equal(b.body.modifiers[0].parsed[0].typed.for.kind, 'crew');
    assert.equal(dispatch('POST', '/api/ship', { dsl: [rule] }).status, 400);
    _SHIP_RULES.clear();
});

test('evalCondition: three-valued; a toggle left unset reads its default', () => {
    const c = { all: [{ is: 'aboard' }, { any: [{ in: 'warp' }, { toggle: 'lit', label: 'Running lights', default: true }] }] };
    assert.equal(evalCondition(c, {}), null);                         // nobody said who is aboard
    assert.equal(evalCondition(c, { aboard: false }), false);
    assert.equal(evalCondition(c, { aboard: true }), true);           // the toggle's default
    assert.equal(evalCondition(c, { aboard: true, toggles: { lit: false }, circumstances: [] }), false);
    assert.equal(evalCondition(c, { aboard: true, toggles: { lit: false }, circumstances: ['warp'] }), true);
    assert.equal(evalCondition({ not: { in: 'warp' } }, {}), null);
    assert.equal(evalCondition(null, {}), true);
});

test('selectModifiers: the entries that apply to one number, by target, receiver and the state of play', () => {
    const out = shipModifiers(reg(), ship('agile', 'data', 'charts', 'damp', 'geo', 'guns', 'beacon'), { system: 'rt1' });
    const pick = (q, s) => selectModifiers(out.modifiers, q, s);
    assert.equal(pick({ kind: 'test', name: 'Investigation', receiver: 'crew' }, { aboard: true }).total, 10);
    assert.equal(pick({ kind: 'test', name: 'Investigation', receiver: 'crew' }, { aboard: false }).total, 0);
    const unknown = pick({ kind: 'test', name: 'Investigation', receiver: 'crew' }, {});
    assert.deepEqual([unknown.total, unknown.undecided.length], [0, 1]);
    assert.equal(pick({ kind: 'test', name: 'Investigation' }, { aboard: true }).total, 0);           // the ship is not the crew
    assert.equal(pick({ kind: 'test', name: 'Navigate', spec: 'Warp', receiver: { role: 'navigator' } }, { aboard: true, circumstances: ['warp'] }).total, 10);
    assert.equal(pick({ kind: 'test', name: 'Navigate', spec: 'Stellar', receiver: { role: 'navigator' } }, { aboard: true, circumstances: ['warp'] }).total, 0);
    assert.equal(pick({ kind: 'action', name: 'silent_running' }).total, 15);
    assert.equal(pick({ kind: 'stat', name: 'detection', incoming: true }).total, -15);
    assert.equal(pick({ kind: 'stat', name: 'detection' }).total, 0);
    assert.deepEqual([pick({ kind: 'loss', name: 'morale' }).total, pick({ kind: 'loss', name: 'morale' }).min], [-1, 1]);
    assert.deepEqual(pick({ kind: 'loss', name: 'population', cause: 'depressurisation' }).dice, [{ count: 1, sides: 5, bonus: 0, negative: true }]);
    assert.equal(pick({ kind: 'loss', name: 'population', cause: 'fire' }).entries.length, 0);
    assert.equal(pick({ kind: 'attack', name: 'damage', weapon: 'Macrobattery' }).total, 1);
    assert.equal(pick({ kind: 'attack', name: 'damage', weapon: 'Lance' }).total, 0);
    assert.equal(pick({ kind: 'test', name: 'Command', receiver: 'allies' }, { distance: 8, circumstances: [] }).total, 5);
    assert.equal(pick({ kind: 'test', name: 'Command', receiver: 'allies' }, { distance: 12, circumstances: [] }).total, 0);
    assert.equal(pick({ kind: 'stat', name: 'manoeuvrability' }).total, 5);
});

test('declare modifier still compiles and lists beside typed entries', () => {
    const r = new Registry().addAll(compile(`${REGISTERS}
ship "Old" { meta { ref "old" } on ship_build.MODIFIERS then declare modifier "Detection" 5 core "detection" text "+5 Detection" }
ship "New" { meta { ref "new" } on ship_build.MODIFIERS then modify stat("detection") +3 text "+3 Detection" }`));
    const out = shipModifiers(r, ship('old', 'new'), { system: 'rt1' });
    assert.deepEqual(out.tally, { detection: 8 });
    assert.equal(flat(out)[0].typed, undefined);
});

// --- keyword blocks: one parameterised definition, expanded to ordinary rules; require; examples ---
import { parse } from '../lib/dsl/parser.mjs';
import { runKeywordExamples } from '../lib/keyword-examples.mjs';

const KEYWORDS = `${REGISTERS}
keyword "Agile" { modify stat("manoeuvrability") +5 }
keyword "Cargo Hauler" (n) for hull {
  builtin "rec/main_cargo_hold" count n power 2 locked name "Main Cargo Hold"
  note "The hull comes with its Main Cargo Holds."
  example "two holds" (2) { expect builtin "rec/main_cargo_hold" count 2 }
}
keyword "Heavy Weapon" {
  require slot("prow") or (slot("dorsal") and hull_at_least("grand_cruiser")) else "may only be mounted in a Prow slot, or a Dorsal slot on a grand cruiser" kind "placement"
  example "prow" { given location "prow" expect no finding }
  example "dorsal on a cruiser" { given location "dorsal" given category "C" expect finding "placement" }
  example "dorsal on a grand cruiser" { given location "dorsal" given category "GC" expect no finding }
}
keyword "Dampened Drives" {
  modify action("silent_running") +15
  modify incoming(stat("detection")) -15
  example "both" { expect modify action("silent_running") +15  expect modify incoming(stat("detection")) -15 }
}
keyword "Bracing" (per = 2) {
  meta { ref "kw:bracing--abc123" page 12 }
  when component.has_variable then modify stat("integrity") component.variable * per
  when aboard then modify test("Command") +5 for crew
  modify stat("shields") = 2
  example "three power" { given variable 3 expect stat("integrity") +6 expect stat("shields") 2 expect modify test("Command") +5 for crew }
  example "wrong on purpose" (3) { given variable 3 expect stat("integrity") +6 }
}
`;

test('a keyword block expands to one rule per checkpoint, bound to its ref, with phases', () => {
    const prog = parse(KEYWORDS);
    assert.deepEqual(prog.keywords.map((k) => [k.name, k.ref, k.params.map((p) => p.name)]),
        [['Agile', 'kw:agile', []], ['Cargo Hauler', 'kw:cargo-hauler', ['n']], ['Heavy Weapon', 'kw:heavy-weapon', []], ['Dampened Drives', 'kw:dampened-drives', []], ['Bracing', 'kw:bracing--abc123', ['per']]]);
    const fx = compile(prog);
    const of = (name) => fx.filter((e) => e.keyword === name).map((e) => [e.name, e.checkpoint, e.phases.join(',')]);
    assert.deepEqual(of('Agile'), [['Agile (keyword stats)', 'ship_build.COMPONENTS', 'DERIVE'], ['Agile (keyword modifiers)', 'ship_build.MODIFIERS', 'PLAY']]);
    assert.deepEqual(of('Cargo Hauler'), [['Cargo Hauler (keyword built-ins)', 'ship_build.HULL', 'BUILD'], ['Cargo Hauler (keyword modifiers)', 'ship_build.MODIFIERS', 'PLAY']]);
    assert.deepEqual(of('Heavy Weapon'), [['Heavy Weapon (keyword check)', 'ship_build.VALIDATE', 'BUILD']]);
    assert.equal(fx.find((e) => e.keyword === 'Bracing').page, 12);
    assert.ok(fx.filter((e) => e.keyword === 'Bracing').every((e) => e.ref === 'kw:bracing--abc123'));
});

test('one statement feeds the stat line and the modifier list; parameters come from the carrier', () => {
    const r = new Registry().addAll(compile(KEYWORDS));
    const hull = { stats: { speed: 5, manoeuvrability: 10, detection: 0, armour: 0, turrets: 0, integrity: 30 } };
    const part = (name, ref, extra = {}) => ({ name, refs: [ref], working: true, ...extra });
    const s = { source: 'custom', hull,
        parts: [part('a', 'kw:agile'), part('b', 'kw:bracing--abc123', { variable: 2 }), part('h', 'kw:cargo-hauler', { isHull: true, params: { 'kw:cargo-hauler': [4] } })],
        modifierSources: [part('a', 'kw:agile'), part('b', 'kw:bracing--abc123', { variable: 2, kind: 'other' }), part('h', 'kw:cargo-hauler', { params: { 'kw:cargo-hauler': { n: 4 } } })] };
    const out = buildShip(r, s);
    assert.deepEqual([out.nominal.manoeuvrability, out.nominal.integrity, out.nominal.shields], [15, 34, 2]);
    assert.equal(out.tally.manoeuvrability, 5);
    assert.equal(out.tally.integrity, 4);
    assert.equal(out.tally.shields, undefined);                        // a provided value is not a sum
    assert.equal(out.facts.builtIns[0].count, 4);
    const cmd = flat(out).find((p) => p.stat === 'Command tests');
    assert.deepEqual([cmd.typed.when, out.nominal.morale ?? null], [{ is: 'aboard' }, null]);   // stored: no stat-line rule for it
    assert.ok(!out.findings.some((f) => f.kind === 'keyword_parameter'));
});

test('a keyword that needs a number its carrier does not give is skipped and reported', () => {
    const r = new Registry().addAll(compile(KEYWORDS));
    const s = { source: 'custom', hull: { stats: null }, parts: [{ name: 'Hull rule', refs: ['kw:cargo-hauler'], isHull: true }], modifierSources: [] };
    const out = buildShip(r, s);
    assert.deepEqual(out.facts.builtIns, []);
    assert.match(out.findings.find((f) => f.kind === 'keyword_parameter').message, /Cargo Hauler: needs a value for n/);
});

test('require: slot and hull-class names are checked at compile time', () => {
    const bad = (pred, re) => assert.throws(() => compile(`keyword "X" { require ${pred} else "no" }`), re);
    bad('slot("Prow")', /slot\(\): unknown name "Prow"/);
    bad('slot("prow,dorsel")', /unknown name "dorsel"/);
    bad('hull_at_least("grand cruiser")', /hull_at_least\(\): unknown name "grand cruiser"/);
    assert.throws(() => compile('keyword "X" { }'), /does nothing/);
    assert.throws(() => compile('keyword "X" { set speed += 1 }'), /Unexpected 'set' in keyword body/);
    assert.throws(() => compile('keyword "X" (n) { modify stat("speed") n  example "e" (1, 2) { expect stat("speed") 1 } }'), /gives 2 values; the keyword takes 1/);
});

test('examples: each keyword carries its own tests; a wrong one is reported, not thrown', () => {
    const res = runKeywordExamples([KEYWORDS]);
    const by = Object.fromEntries(res.map((x) => [`${x.keyword}/${x.example}`, x]));
    assert.equal(by['Agile/null'].ok, null);                           // no example: listed as untested
    for (const k of ['Cargo Hauler/two holds', 'Heavy Weapon/prow', 'Heavy Weapon/dorsal on a cruiser', 'Heavy Weapon/dorsal on a grand cruiser', 'Dampened Drives/both', 'Bracing/three power']) assert.deepEqual([k, by[k].ok, by[k].failures], [k, true, []]);
    assert.deepEqual(by['Bracing/wrong on purpose'].failures, ['stat("integrity"): expected 6, got 9']);
});

test('examples: a die an entry carries, and a stat the bare hull lacks', () => {
    const res = runKeywordExamples([`${REGISTERS}
keyword "Spike" { modify attack("damage") +1d10  modify loss("population", "depressurisation") -1d5+1
  example "dice" { expect modify attack("damage") +1d10  expect modify loss("population", "depressurisation") -1d5+1 }
  example "wrong die" { expect modify attack("damage") +1d5 } }
keyword "Extra Shield" { modify stat("shields") +1  modify stat("morale") -2  example "one more" { expect stat("shields") +1 expect stat("morale") -2 } }`]);
    assert.deepEqual(res.map((x) => [x.example, x.ok]), [['dice', true], ['wrong die', false], ['one more', true]]);
    assert.match(res[1].failures[0], /expected the die 1d5, got 1d10/);
});

test('every ship as a receiver, squadron and crew-rating stats, and a component state as a stored condition', () => {
    const src = `${REGISTERS}
component "Flare" { meta { ref "x:flare" } on ship_build.MODIFIERS
  then modify stat("detection") -30 for ships; modify test("Command") -10 for other_ships(30); modify stat("crew_rating") +10 for allies(10); modify stat("attack_craft_rating") +2 for squadrons }
component "Station" { meta { ref "x:station" } on ship_build.MODIFIERS
  when aboard and undamaged("bridge") then modify test("Command", "Repair") +10 for crew }`;
    const out = shipModifiers(new Registry().addAll(compile(src)), ship('x:flare', 'x:station'), { system: 'rt1' });
    const items = flat(out);
    assert.deepEqual(items.map((p) => p.typed.for), [{ kind: 'ships' }, { kind: 'other_ships', range: 30 }, { kind: 'allies', range: 10 }, { kind: 'squadrons' }, { kind: 'crew' }]);
    assert.deepEqual(items.map((p) => p.receivers), ['all ships', 'all other ships', 'allied ships', 'its squadrons', 'the crew']);
    assert.equal(items[4].gate, 'Aboard, The Bridge is not Damaged');
    const cond = items[4].typed.when;
    assert.deepEqual(cond, { all: [{ is: 'aboard' }, { undamaged: 'bridge', label: 'The Bridge is not Damaged' }] });
    assert.equal(evalCondition(cond, { aboard: true, damaged: [] }), true);
    assert.equal(evalCondition(cond, { aboard: true, damaged: ['Bridge'] }), false);
    assert.equal(evalCondition(cond, { aboard: true }), null);
    assert.equal(selectModifiers(out.modifiers, { kind: 'stat', name: 'detection', receiver: 'ships' }).total, -30);
    assert.throws(() => compile(`${REGISTERS}\ncomponent "X" { on ship_build.MODIFIERS then modify stat("crew_ratng") +10 }`), /Did you mean "crew_rating"/);
});

test('ship.template: a rule can leave a template alone', () => {
    const r = new Registry().addAll(compile('ship "Pick one" { on ship_build.VALIDATE when not ship.template then declare finding "choice" "Pick one." }'));
    const run = (template) => buildShip(r, { source: 'custom', template, parts: [] }, { system: 'rt1' }).findings.filter((f) => f.kind === 'choice').length;
    assert.deepEqual([run(false), run(true)], [1, 0]);
});

// --- conditions on a ship in play: status(), below(), counter() >= n, arc(), within() ---
const PLAY = `${REGISTERS}
register status { "Crippled", "Lost Contact" as "Contact lost" }
register counter { "hits" as "Hits taken" }
`;
const limp = (when, then = 'modify stat("manoeuvrability") -10') =>
    shipModifiers(new Registry().addAll(compile(`${PLAY}\nship "Limp" { meta { ref "limp" } on ship_build.MODIFIERS when ${when} then ${then} }`)), ship('limp'), { system: 'rt1' });
/** What a query for Manoeuvrability makes of the entry: 'on', 'off' or 'undecided'. */
const verdict = (out, state) => {
    const { entries, undecided, total } = selectModifiers(out.modifiers, { kind: 'stat', name: 'manoeuvrability' }, state);
    assert.equal(total, entries.length ? -10 : 0);
    return entries.length ? 'on' : undecided.length ? 'undecided' : 'off';
};

test('conditions on play are stored in the form a consumer reads, and are never decided while the ship is built', () => {
    for (const [when, stored, gate] of [
        ['status("Crippled")', { status: 'Crippled' }, 'Crippled'],
        ['below("morale", 70)', { below: 'morale', n: 70 }, 'Morale 70 or less'],
        ['counter("hits") >= 2', { counter: 'hits', op: '>=', n: 2 }, 'Hits taken >= 2'],
        ['arc("prow")', { arc: 'prow' }, 'Prow arc'],
        ['within(5)', { within: 5 }, 'Within 5 void units'],
        ['within(0)', { within: 0 }, 'Within 0 void units'],
    ]) {
        const out = limp(when), [p] = flat(out);
        assert.deepEqual([p.typed.when, p.gate, p.active, isSituational(p)], [stored, gate, null, true], when);
        assert.deepEqual(out.tally, {}, when);                        // it depends on play: not part of the ship's own total
    }
});

test('a negated condition is listed as such, whatever its form', () => {
    for (const [when, gate, toggle] of [
        ['not status("Crippled")', 'not Crippled'],
        ['not below("morale", 70)', 'not Morale 70 or less'],
        ['not counter("hits") >= 2', 'not Hits taken >= 2'],
        ['not arc("prow")', 'not Prow arc'],
        ['not within(5)', 'not Within 5 void units'],
        ['not in("warp")', 'not In the warp'],
        ['not aboard', 'not Aboard'],
        ['not undamaged("bridge")', 'not The Bridge is not Damaged'],
        ['not toggle("lit")', undefined, 'not Running lights'],
        ['not (status("Crippled") or within(5)) and aboard', 'not Crippled, not Within 5 void units, Aboard'],
        ['not not status("Crippled")', 'Crippled'],
    ]) {
        const [p] = flat(limp(when));
        assert.deepEqual([p.gate, p.toggle], [gate, toggle], when);
    }
});

test('each condition on play follows the state, and is undecided when the state does not answer', () => {
    const ship = (cur) => ({ pools: { morale: { cur, max: 100 } } });
    for (const [when, on, off, unknown] of [
        ['status("Crippled")', [{ statuses: ['Crippled'] }, { statuses: [{ name: 'Shaken' }, { name: 'crippled' }] }], [{ statuses: [] }, { statuses: [{ name: 'Crippled Pride' }] }], [{}, { statuses: null }]],
        ['status("Lost Contact")', [{ statuses: [{ name: 'lost_contact' }] }, { statuses: ['Lost-Contact'] }], [{ statuses: ['Lost'] }], [{}]],
        ['below("morale", 70)', [ship(70), ship(0)], [ship(71)], [{}, { pools: null }, { pools: {} }, ship(null)]],
        ['counter("hits") >= 2', [{ counters: { hits: 2 } }], [{ counters: { hits: 1 } }, { counters: {} }], [{}, { counters: null }, { counters: { hits: 'x' } }]],
        ['counter("hits") < 2', [{ counters: {} }, { counters: { hits: 1 } }], [{ counters: { hits: 2 } }], [{}]],
        ['counter("hits") == 2', [{ counters: { hits: 2 } }], [{ counters: { hits: 3 } }], [{}]],
        ['counter("hits") != 0', [{ counters: { hits: 2 } }], [{ counters: {} }], [{}]],
        ['arc("prow")', [{ arc: 'prow' }], [{ arc: 'aft' }], [{}, { arc: null }]],
        ['within(5)', [{ distance: 5 }, { distance: 0 }], [{ distance: 6 }], [{}, { distance: null }]],
        ['within(0)', [{ distance: 0 }], [{ distance: 1 }], [{ distance: null }]],
        ['not within(5)', [{ distance: 6 }], [{ distance: 5 }], [{}, { distance: null }]],
        ['status("Crippled") and within(5)', [{ statuses: ['Crippled'], distance: 5 }], [{ statuses: [] }, { distance: 6 }], [{ statuses: ['Crippled'] }]],
        ['arc("prow") or counter("hits") >= 2', [{ arc: 'prow' }, { counters: { hits: 2 } }], [{ arc: 'port', counters: {} }], [{ arc: 'port' }]],
    ]) {
        const out = limp(when);
        for (const [want, states] of [['on', on], ['off', off], ['undecided', unknown]]) {
            for (const s of states) assert.equal(verdict(out, s), want, `${when} with ${JSON.stringify(s)}`);
        }
    }
});

test('a condition on play still joins a build-time fact with and', () => {
    const src = `${PLAY}\nship "Limp" { meta { ref "limp" } on ship_build.MODIFIERS when ship.house_rules and counter("hits") >= 2 then modify stat("speed") -1 }`;
    const build = (houseRules) => flat(shipModifiers(new Registry().addAll(compile(src)), { ...ship('limp'), houseRules }, { system: 'rt1' }));
    assert.deepEqual(build(true).map((p) => p.typed.when), [{ counter: 'hits', op: '>=', n: 2 }]);
    assert.deepEqual(build(false), []);
});

test('the names and numbers of a condition on play are checked when the rules are compiled', () => {
    const bad = (when, re) => assert.throws(() => limp(when), re, when);
    bad('status("Cripled")', /"Cripled" is not a registered status.*Did you mean "Crippled"/s);
    bad('status("crippled")', /not a registered status.*Did you mean "Crippled"/s);
    bad('status("Unregistered")', /"Unregistered" is not a registered status in rule "Limp" — known: Crippled, Lost Contact/);
    bad('counter("hist") >= 2', /"hist" is not a registered counter/);
    bad('below("moral", 70)', /Unknown pool "moral".*Did you mean "morale"/s);
    bad('arc("front")', /Unknown arc "front"/);
    bad('arc("dorsal")', /Unknown arc "dorsal"/);                     // no other ship is ever in it
    bad('below("morale")', /below\(\) takes a pool and a number/);
    bad('below("morale", component.variable)', /below\(\) takes a pool and a number/);
    bad('within("5")', /within\(\) takes a number/);
    bad('within(5, 6)', /within\(\) takes a number/);
    bad('status(2)', /status\(\) takes one quoted name/);
    bad('counter("hits") >= component.variable', /counter\(\) is compared with a plain number/);
    for (const when of ['counter("hits")', '2 <= counter("hits")', 'half(counter("hits")) >= 2', 'within(5) == true', 'status("Crippled") or ship.house_rules']) {
        bad(when, /can only be joined to build-time facts with 'and'.*counter\("name"\) >= n/s);
    }
    assert.throws(() => compile('ship "X" { on ship_build.MODIFIERS when status("Shaken") then modify stat("speed") -1 }'), /no file declares any \(add: register status \{ "Shaken" \}\)/);
});

test('in a keyword block a condition on play keeps the change out of the stat line', () => {
    const src = `${PLAY}\nkeyword "Faltering" { when status("Crippled") then modify stat("speed") -2  when counter("hits") >= 2 then modify stat("speed") -1 }`;
    const part = { name: 'a', refs: ['kw:faltering'], working: true };
    const out = buildShip(new Registry().addAll(compile(src)), { source: 'custom', hull: { stats: { speed: 5 } }, parts: [part], modifierSources: [part] });
    assert.equal(out.current.speed, 5);
    assert.deepEqual(flat(out).map((p) => p.typed.when), [{ status: 'Crippled' }, { counter: 'hits', op: '>=', n: 2 }]);
});

// --- examples in play: given pool | status | apply | dice, expect event | pool | status | no status | fired | not fired ---
const IN_PLAY = `register status { "Shaken", "Crippled" }
register counter { "hits" }
`;
/** Run the examples written in one keyword block -> { label: failures } (an example is ok when it has none). */
const played = (keyword, more = '', options) => Object.fromEntries(runKeywordExamples([`${IN_PLAY}${more}`, keyword], options)
    .filter((x) => x.example !== null).map((x) => { assert.equal(x.ok, x.failures.length === 0); return [x.example, x.failures]; }));
const STEADY = (examples, head = 'keyword "Steady"') => `${head} { modify loss("morale") -1 min 1  ${examples} }`;

test('an example in play runs its effects through the kernel and checks what came of them', () => {
    assert.deepEqual(played(STEADY(`
        example "right" { given apply lose morale 3  expect event lose morale 2  expect pool "morale" 98 }
        example "wrong" { given apply lose morale 3  expect event lose morale 3  expect pool "morale" 97 }
        example "no such event" { given apply lose morale 3  expect event restore morale 3 }
        example "in order" { given apply lose morale 3  given apply lose morale 5; expect event lose morale 4 expect event lose 2 }
        example "one event answers one expectation" { given apply lose morale 3 expect event lose morale 2 expect event lose morale 2 }`)), {
        right: [],
        wrong: ['event lose morale: expected 3, got 2', 'pool "morale": expected 97, got 98'],
        'no such event': ['event restore morale: expected 3, got none'],
        'in order': ['event lose: expected 2 after event 2, got 2, 4'],
        'one event answers one expectation': ['event lose morale: expected 2 after event 1, got 2'],
    });
});

test('an example in play may start with a pool lowered and a status, and force its dice', () => {
    assert.deepEqual(played(`keyword "Grim" {
        when status("Crippled") then modify loss("morale") -2
        on ship_change.AFTER when change.is("morale") and change.kind == "lose" and pool("morale") <= 70 then apply_status "Shaken"
        example "above" { given apply lose morale 3  expect pool "morale" 97  expect no status "Shaken"  expect not fired }
        example "down to it" { given pool "morale" 75  given apply lose morale 1d10  given dice "apply" 5  expect pool "morale" 70  expect status "Shaken"  expect fired }
        example "crippled" { given pool "morale" 72  given status "Crippled"  given apply lose morale 3  expect pool "morale" 71  expect status "Crippled"  expect not fired }
        example "all wrong" { given apply lose morale 30  expect no status "Shaken"  expect status "Crippled"  expect not fired }
        example "did not fire" { given apply lose morale 3  expect fired }
        example "two dice" { given apply lose morale 2d10  given dice "apply" 3  given dice "apply" 4  expect event lose morale 7 }
    }`), {
        above: [], 'down to it': [], crippled: [], 'two dice': [],
        'all wrong': ['no status "Shaken": the ship has it', 'status "Crippled": the ship does not have it (it has: Shaken)', 'not fired: Grim (keyword event 1) fired'],
        'did not fire': ['fired: no event rule of the keyword ran'],
    });
});

test('the pools of an example in play: what the rules give, else 100, and the hull has an integrity of 100', () => {
    const BASE = 'ship "Baseline" { on ship_build.BASE then set morale = 60 }';
    assert.deepEqual(played(STEADY(`example "e" { given apply restore morale 5  given apply lose integrity 4 given apply lose population 2
        expect pool "morale" 60  expect pool "integrity" 96  expect pool "population" 98 expect stat("integrity") 0 }`), BASE), { e: [] });
});

test('the ship of an example in play carries the keyword on one part, with its parameter', () => {
    const src = `keyword "Padded" (n) { on ship_change.BEFORE when change.is("morale") then reduce change by n
        example "two" (2) { given apply lose morale 5  expect event lose morale 3  expect fired }
        example "broken" (2) { given apply component named("Padded") becomes damaged; given apply lose morale 5  expect event lose morale 5  expect not fired }
        example "none given" { given apply lose morale 5  expect event lose morale 5  expect not fired } }`;
    assert.deepEqual(played(src), { two: [], broken: [], 'none given': ['the example ship does not carry "Padded": the example gives no value for n'] });
    assert.deepEqual(played(STEADY('example "broken" { given apply component named("Steady") becomes damaged  given apply lose morale 5  expect event lose morale 5 }')), { broken: [] });
    assert.deepEqual(played(STEADY('example "hull" { given apply lose morale 5  expect event lose morale 4 }', 'keyword "Steady" for hull')), { hull: [] });
});

test('an example in play that cannot be checked is reported as failed, with the reason', () => {
    const one = (body, keyword = STEADY) => { const [failures] = Object.values(played(keyword(`example "e" { ${body} }`))); return failures; };
    assert.deepEqual(one('given apply lose morale 3  given dice "aply" 3  expect pool "morale" 98'), ['unused forced die: aply (rolled: none)']);
    assert.deepEqual(one('given apply lose morale 1d5  given dice "apply" 3 given dice "apply" 4  expect pool "morale" 98'), ['unused forced die: apply (rolled: apply)']);
    assert.deepEqual(one('given dice "apply" 3  expect pool "morale" 100'), ['unused forced die: apply (rolled: none)']);
    assert.match(one('given apply lose morale 1d5  given dice "apply" 0  expect pool "morale" 98').join(), /^dice\.apply\[0\] must be a whole number, 1 or more/);
    assert.deepEqual(one('given apply lose morale 3  expect pool "moral" 98'), ['pool "moral": no such pool (one of: morale, population, integrity)']);
    assert.match(one('given pool "moral" 9  given apply lose morale 3  expect pool "morale" 98').join(), /^refused: pools has an unknown field 'moral'/);
    assert.match(one('given pool "integrity" 101  expect pool "integrity" 101').join(), /^refused: pools.integrity: 101 is above/);
    assert.deepEqual(one('given apply lose morale 3  expect no status "Shakn"'), ['no status "Shakn": not a registered status (known: Shaken, Crippled)']);
    assert.deepEqual(one('given apply lose morale 3  expect status "Shakn"'), ['status "Shakn": not a registered status (known: Shaken, Crippled)']);
    assert.match(one('given status "Shakn"  expect pool "morale" 100').join(), /^refused: statuses\[0\]\.name: "Shakn" is not a registered status/);
    assert.match(one('given apply roll_on "Nowhere"  expect not fired').join(), /^refused: .*unknown table "Nowhere"/);
    for (const what of ['fired', 'not fired']) {
        assert.deepEqual(one(`given apply lose morale 3  expect ${what}`), [`${what}: the keyword has no event rule`]);
        const upkeep = (examples) => `keyword "Slow" { on upkeep.ROUND_END then lose morale 1  ${examples} }`;
        assert.deepEqual(one(`given apply lose morale 3  expect ${what}`, upkeep), [`${what}: the event rules of the keyword run at upkeep (add: given tick)`]);
        const quick = (examples) => `keyword "Quick" { on ship_change.AFTER when change.is("morale") then lose population 1  ${examples} }`;
        assert.deepEqual(one(`expect ${what}`, quick), [`${what}: nothing happened to the ship (add: given apply …)`]);
    }
    assert.deepEqual(one('given apply lose morale 3  expect modify loss("morale") -1'), ['what is given in play is not checked (add: expect event, pool, status, no status, fired or not fired)']);
});

test('a finding of the kernel fails an example in play that does not expect it', () => {
    const failures = played(STEADY(`example "unexpected" { given apply component this becomes damaged  expect pool "morale" 100 }
        example "expected" { given apply component this becomes damaged  expect pool "morale" 100  expect finding "no_component" }`));
    assert.deepEqual(failures, { unexpected: ['finding "no_component": {"selector":{"by":"this"}}'], expected: [] });
});

test('without a registered status, the absence of one cannot be checked', () => {
    const run = (expect) => runKeywordExamples([STEADY(`example "e" { given apply apply_status "Dazed"  expect ${expect} }`)])[0].failures;
    assert.deepEqual(run('status "Dazed"'), []);
    assert.deepEqual(run('no status "Dazd"'), ['no status "Dazd": no status is registered, so the name cannot be checked (add: register status { "Dazd" })']);
});

test('an example in play runs under the rule system asked for', () => {
    const src = `keyword "Drilled" { on ship_change.AFTER when change.kind == "test" then lose population 1
        example "e" { given pool "morale" 50  given apply require_test "Command" 45 "shaken" on_pass restore morale 1; lose morale 2
            given dice "test:Command" 39  expect event restore morale 1  expect event lose morale 2  expect pool "morale" 49 } }`;
    for (const system of [undefined, 'rt1', 'rt2']) assert.deepEqual(played(src, '', { system }), { e: [] });
    assert.match(played(src, '', { system: 'rt9' }).e.join(), /Unknown system "rt9"/);
});

test('examples in play run from parsed programs too', () => {
    const src = `${IN_PLAY}${STEADY('example "right" { given apply lose morale 3  expect event lose morale 2 }')}`;
    const program = parse(src);
    compile(program);
    assert.deepEqual(runKeywordExamples([program]), runKeywordExamples([src]));
    assert.equal(runKeywordExamples([program])[0].ok, true);
    delete program.text;
    assert.deepEqual(runKeywordExamples([program])[0].failures, ['an example in play needs the text of every rule file (parse() keeps it on the program)']);
});

test('the effects of an example are checked when the rules are loaded', () => {
    const src = (body) => `${IN_PLAY}${STEADY(`\nexample "e" { ${body}  expect pool "morale" 1 }`)}`;
    const bad = (body, re) => {
        assert.throws(() => runKeywordExamples([src(body)]), re, body);
        assert.match(dispatch('POST', '/api/ship', { dsl: [src(body)] }).body.error ?? '', re, body);
        const v = dispatch('POST', '/api/rules/validate', { rules: src(body) }).body;
        assert.deepEqual([v.ok, v.line], [false, 4], body);
        assert.match(v.error, re, body);
    };
    bad('given apply lose moral 3', /Unknown pool 'moral'/);
    bad('given apply set counter "hist" = 1', /"hist" is not a registered counter in example "e" of keyword "Steady"/);
    bad('given apply apply_status "Shakn"', /"Shakn" is not a registered status in example "e"/);
    bad('given apply require_test "Command" 0 "x" on_pass set counter "hist" += 1; lose morale 1', /"hist" is not a registered counter/);
    bad('given apply lose morale bogus', /Unknown fact 'bogus' in example "e" of keyword "Steady"/);
    bad('given apply lose morale half(1, 2)', /half\(\)' expects 1 argument, got 2/);
    bad('given apply lose morale 101d10', /at most 100 dice/);
    bad('given apply cancel change', /Expected an effect/);
    bad('given apply require_test "Command" 0 "x" on_pass cancel change', /on_pass list may hold only effects/);
    bad('given apply modify stat("speed") 1', /Expected an effect/);
    assert.equal(dispatch('POST', '/api/rules/validate', { rules: src('given apply lose morale 1') }).body.ok, true);
    // a parameter is no number the effect can use: the example gives it itself
    assert.throws(() => compile('keyword "K" (n) { modify loss("morale") n  example "e" (2) { given apply lose morale n  expect event lose morale 1 } }'), /Unknown fact 'n'/);
});

test('what an example in play may say is checked by the grammar', () => {
    const bad = (body, re) => assert.throws(() => parse(`keyword "K" { modify loss("morale") -1 example "e" { ${body} } }`), re, body);
    bad('given apply lose morale 1', /expects nothing/);
    bad('expect event gain morale 1', /Unknown event kind 'gain' \(one of: lose, restore\)/);
    bad('expect event lose moral 1', /Unknown pool 'moral'/);
    bad('expect event lose morale', /Expected a number/);
    bad('expect pool morale 1', /Expected a quoted pool/);
    bad('expect no pool "morale"', /Expected 'finding' or 'status' after 'expect no'/);
    bad('expect not status "Shaken"', /Expected 'fired'/);
    bad('given pol "morale" 1', /Unknown given 'pol' .*pool, status, crew_rating, apply, tick, dice/);
});

test('given tick lets a round pass, in the written order', () => {
    const rally = (examples) => `keyword "Rally" { on upkeep.ROUND_START then restore morale 1d5  ${examples} }`;
    assert.deepEqual(played(rally(`
        example "fires" { given pool "morale" 50  given tick  given dice "Rally (keyword event 1)" 3  expect fired  expect event restore morale 3  expect pool "morale" 53 }
        example "before and after" { given pool "morale" 90  given tick  given apply lose morale 10  given tick
            given dice "Rally (keyword event 1)" 2  given dice "Rally (keyword event 1)" 4
            expect event restore morale 2  expect event lose morale 10  expect event restore morale 4  expect pool "morale" 86 }
        example "not fired" { given tick  given apply component named("Rally") becomes damaged  given tick  expect not fired }
        example "broken first" { given apply component named("Rally") becomes damaged  given tick  expect not fired }
        example "die left" { given pool "morale" 50  given tick  given dice "Rally (keyword event 1)" 3  given dice "Rally (keyword event 1)" 3  expect fired }
        example "die of a later step" { given apply lose morale 10  given tick  given dice "Rally (keyword event 1)" 2  expect pool "morale" 92 }
    `)), {
        fires: [], 'before and after': [], 'broken first': [], 'die of a later step': [],
        'not fired': ['not fired: Rally (keyword event 1) fired'],
        'die left': ['unused forced die: Rally (keyword event 1) (rolled: Rally (keyword event 1))'],
    });
    assert.deepEqual(played(STEADY(`
        example "gone" { given apply apply_status "Shaken" duration 1  given tick  given tick  expect no status "Shaken" }
        example "still there" { given apply apply_status "Shaken" duration 2  given tick  expect status "Shaken" }
        example "after the ticks" { given tick  given tick  given apply apply_status "Shaken" duration 1  expect status "Shaken" }
        example "faces run on" { given apply lose morale 1d10  given tick  given apply lose morale 1d10  given dice "apply" 5  given dice "apply" 7  expect event lose 4  expect event lose 6 }
        example "no rule" { given tick  expect not fired }`)), {
        gone: [], 'still there': [], 'after the ticks': [], 'faces run on': [], 'no rule': ['not fired: the keyword has no event rule'],
    });
});

test('given tick runs under the limits of a scenario, and what it starts from comes first', () => {
    const long = STEADY(`example "e" { ${'given tick '.repeat(200)} expect pool "morale" 100 }`);
    assert.match(played(long).e.join(), /^scenario has 201 steps, the setup included \(at most 200\)$/);
    for (const [what, clause] of [['pool', 'pool "morale" 5'], ['status', 'status "Shaken"'], ['crew_rating', 'crew_rating 40']]) for (const play of ['tick', 'apply lose morale 1']) {
        assert.throws(() => parse(STEADY(`example "e" { given ${play} given ${clause} expect pool "morale" 1 }`)), new RegExp(`'given ${what}' is how the ship starts: it goes before every 'given apply' and 'given tick'`));
    }
    const bad = `${IN_PLAY}${STEADY('example "e" { given tick  given apply set counter "hist" = 1  expect pool "morale" 1 }')}`;
    assert.throws(() => runKeywordExamples([bad]), /"hist" is not a registered counter in example "e"/);
    assert.throws(() => parse(STEADY('example "e" { given tick 2 expect pool "morale" 1 }')), /Expected 'given' or 'expect'/);
});

test('given crew_rating is the target of a test in an example', () => {
    const test = (given) => `given ${given}  given apply require_test "Command" 0 "shaken" => apply_status "Shaken" on_pass restore morale 1`;
    assert.deepEqual(played(STEADY(`
        example "passed" { given pool "morale" 50 ${test('crew_rating 45')}  given dice "test:Command" 39  expect event restore morale 1  expect no status "Shaken" }
        example "failed" { ${test('crew_rating 38')}  given dice "test:Command" 39  expect status "Shaken" }`)), { passed: [], failed: [] });
    assert.throws(() => parse(STEADY('example "e" { given crew_rating "good" expect pool "morale" 1 }')), /Expected a number/);
});

test('an example in play fails when a modifier of the keyword was left undecided, and says which and why', () => {
    const none = '(an example cannot give a distance or an arc)';
    const one = (statement, body) => played(`keyword "Near" { ${statement}  example "e" { ${body} } }`, 'register skill { "Command" }').e;
    const unmoved = 'given apply lose morale 3  expect event lose morale 3  expect pool "morale" 97';
    assert.deepEqual(one('when within(5) then modify loss("morale") -1', unmoved), [`loss("morale") -1 was not decided: Within 5 void units ${none}`]);
    assert.deepEqual(one('when arc("prow") then modify loss("morale") -1', unmoved), [`loss("morale") -1 was not decided: Prow arc ${none}`]);
    assert.deepEqual(one('when not within(5) then modify loss("morale") 1d5', unmoved), [`loss("morale") +1d5 was not decided: not Within 5 void units ${none}`]);
    // an expectation it fails is reported too, and a modifier left undecided in several steps is named once
    assert.deepEqual(one('when within(5) then modify loss("morale") -1', 'given apply lose morale 3  given tick  given apply lose morale 3  expect event lose morale 2'),
        [`loss("morale") -1 was not decided: Within 5 void units ${none}`, 'event lose morale: expected 2, got 3, 3']);
    assert.deepEqual(one('when within(5) then modify test("Command") +10 for crew', 'given crew_rating 40  given apply require_test "Command" 0 "x" on_pass lose morale 1  given dice "test:Command" 39  expect event lose morale 1'),
        [`test("Command") +10 was not decided: Within 5 void units ${none}`]);
    // what the rest of the condition settles, and a loss the modifier does not touch, are decided
    assert.deepEqual(one('when within(5) and status("Crippled") then modify loss("morale") -1', unmoved), []);
    assert.deepEqual(one('when within(5) then modify loss("morale") -1', 'given apply lose integrity 3  expect event lose integrity 3'), []);
});

test('both halves of a keyword example run under one rule system', () => {
    const rule = 'keyword "Plated" { when system == "rt2" then modify stat("armour") +3  example "e" { expect stat("armour") 3 } }';
    assert.deepEqual(runKeywordExamples([rule], { system: 'rt2' })[0].failures, []);
    assert.deepEqual(runKeywordExamples([rule])[0].failures, []);                // left out: rt2, that of a new encounter
    assert.deepEqual(runKeywordExamples([rule], { system: 'rt1' })[0].failures, ['stat("armour"): expected 3, got 0']);
});

test('the worked keyword of grammar.md loads, and its examples pass', () => {
    const grammar = readFileSync(new URL('../lib/dsl/grammar.md', import.meta.url), 'utf8');
    const [, text] = grammar.match(/```\n(\/\/ worked keyword\n[\s\S]*?)```/);
    const out = runKeywordExamples([text]);
    assert.deepEqual(out.map((r) => [r.keyword, r.example, r.failures]),
        [['Fire Drill', 'fire frightens the crew less', []], ['Fire Drill', 'the drill puts the fire out', []], ['Fire Drill', 'nerves break', []]]);
    assert.ok(out.every((r) => r.ok));
    assert.equal(dispatch('POST', '/api/rules/validate', { rules: text, system: 'rt2' }).status, 200);
});
