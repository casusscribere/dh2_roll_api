// meta { phase "…" }: rules declare when they run (BUILD | DERIVE | PLAY), so a consumer
// registers only the hooks it needs (e.g. a precomputed NPC ship registers PLAY only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DslError } from '../lib/dsl/tokenizer.mjs';
import { parse, RULE_PHASES } from '../lib/dsl/parser.mjs';
import { compile, effectsForPhase } from '../lib/dsl/compiler.mjs';

const SRC = `dsl 3
component "Fixed" {
  meta { ref "text:a" phase "DERIVE" }
  on ship_build.COMPONENTS
  then set speed += 1
}
component "Both" {
  meta { phase "BUILD" phase "PLAY" phase "BUILD" }
  on ship_build.HULL
  then declare builtin "x"
}
component "Untagged" {
  meta { ref "text:b" }
  on ship_build.MODIFIERS
  then declare modifier "Detection" 5
}
`;

test('phase is parsed, repeatable and de-duplicated; absent stays unset', () => {
    const p = parse(SRC);
    assert.deepEqual(p.rules[0].meta, { page: null, ref: 'text:a', source: null, phases: ['DERIVE'] });
    assert.deepEqual(p.rules[1].meta.phases, ['BUILD', 'PLAY']);
    assert.equal('phases' in p.rules[2].meta, false);
    assert.deepEqual([...RULE_PHASES], ['BUILD', 'DERIVE', 'PLAY']);
});

test('an unknown phase is an error at its token', () => {
    assert.throws(() => parse('component "X" {\n  meta { phase "SETUP" }\n  on ship_build.COMPONENTS then set speed += 1\n}'),
        (e) => e instanceof DslError && /^Unknown phase "SETUP"/.test(e.message) && e.line === 2 && e.col === 16);
    assert.throws(() => parse('component "X" {\n  meta { phase DERIVE }\n  on ship_build.COMPONENTS then set speed += 1\n}'), DslError);
});

test('compiled effects carry phases; effectsForPhase filters', () => {
    const fx = compile(SRC);
    assert.deepEqual(fx.map((e) => e.phases), [['DERIVE'], ['BUILD', 'PLAY'], null]);
    assert.deepEqual(effectsForPhase(fx, 'PLAY').map((e) => e.name), ['Both']);
    assert.deepEqual(effectsForPhase(fx, 'DERIVE').map((e) => e.name), ['Fixed']);
    assert.deepEqual(effectsForPhase(fx, 'PLAY', { untagged: true }).map((e) => e.name), ['Both', 'Untagged']);
});
