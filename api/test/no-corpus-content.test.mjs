/**
 * This repo is public: the scenario fixtures and the tests use invented ships and rules only. The ids below are
 * the record ids of 20 well-known components and hulls of the private corpus (ids, no text). One of them in a fixture
 * or a test means corpus content was copied in. Text is compared as an id is written, so "Command Bridge" is found too.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const CORPUS_IDS = [
    'ryza_pattern_plasma_battery', 'carrack_class_transport', 'jovian_pattern_class_2_drive', 'strelov_1_warp_engine',
    'geller_field', 'single_void_shield_array', 'command_bridge', 'armoured_bridge', 'vitae_pattern_life_sustainer',
    'mark_100_auger_array', 'deep_void_auger_array', 'mars_pattern_macrocannons', 'thunderstrike_macrocannons',
    'sunsear_laser_battery', 'titanforge_lance_weapon', 'murder_servitors', 'lunar_class_cruiser',
    'dauntless_class_light_cruiser', 'sword_class_frigate', 'jericho_class_pilgrim_vessel',
];
const HERE = new URL('./', import.meta.url);
const FIXTURES = 'fixtures/scenarios/';
/** The test files that are not read, each with its reason. A new test file is read without being named anywhere. */
const EXCEPTIONS = {
    'no-corpus-content.test.mjs': 'it holds the ids to look for',
};

const asId = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '_');
/** The corpus ids in a text, as whole ids. */
const idsIn = (text) => { const ids = `_${asId(text)}_`; return CORPUS_IDS.filter((id) => ids.includes(`_${id}_`)); };

test('the check finds an id, the id at the end of a record path, and the printed name', () => {
    assert.equal(new Set(CORPUS_IDS).size, 20);
    assert.deepEqual(idsIn('{ "ref": "core/components/geller_field" }'), ['geller_field']);
    assert.deepEqual(idsIn("name: 'Ryza-Pattern Plasma Battery'"), ['ryza_pattern_plasma_battery']);
    assert.deepEqual(idsIn('Invented Bridge; geller_fieldwork'), []);
});

test('no scenario fixture holds a corpus component or hull', () => {
    const files = readdirSync(new URL(FIXTURES, HERE), { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    assert.ok(files.length >= 2, 'the fixtures were found');
    for (const f of files) assert.deepEqual(idsIn(readFileSync(`${f.parentPath}/${f.name}`, 'utf8')), [], f.name);
});

test('no test holds a corpus component or hull', () => {
    const tests = readdirSync(HERE).filter((name) => name.endsWith('.test.mjs'));
    assert.deepEqual(Object.keys(EXCEPTIONS).filter((name) => !tests.includes(name)), [], 'every exception is a file that exists');
    const read = tests.filter((name) => !(name in EXCEPTIONS));
    assert.ok(read.includes('kernel.test.mjs') && read.includes('typed-modifiers.test.mjs'), 'the tests were found');
    for (const name of read) assert.deepEqual(idsIn(readFileSync(new URL(name, HERE), 'utf8')), [], name);
});
