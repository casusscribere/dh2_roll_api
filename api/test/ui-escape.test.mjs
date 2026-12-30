/**
 * Error text can carry words from a caller's rule file, so the pages escape it before it reaches innerHTML.
 * A source scan: every `${…}` in the page that prints an error value must call esc() on it. The one exception is the
 * config check's list (`warnings.push(…)`), which is escaped as a whole when it is printed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = (name) => readFileSync(new URL(`../../ui/${name}`, import.meta.url), 'utf8');

for (const name of ['roll.html', 'rules.html']) {
    test(`ui/${name}: no error text is interpolated unescaped`, () => {
        const printed = [...page(name).replace(/^.*warnings\.push\(.*$/gm, '').matchAll(/\$\{([^{}?]*\.(?:error|message)\b[^{}?]*)\}/g)].map((m) => m[1]);
        assert.ok(printed.length > 0, 'the scan finds the error interpolations');
        assert.deepEqual(printed.filter((x) => !/^esc\(.*\)$/.test(x)), []);
    });
}

test('ui/roll.html: the config check escapes its whole list', () => {
    assert.ok(page('roll.html').includes('warnings.map((w) => `<span class="bad">⚠</span> ${esc(w)}`)'));
});

test('ui/roll.html: the names printed beside an error are escaped too', () => {
    const src = page('roll.html');
    assert.ok(src.includes('${esc(e.path)}'));
    const line = src.split('\n').find((l) => l.includes('if (tr.error)'));
    assert.ok(line.includes("${esc(tr.source || 'roll table')}") && line.includes('${esc(tr.table)}'), line);
});
