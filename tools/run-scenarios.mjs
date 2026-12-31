/**
 * Scenario runner CLI (api/lib/scenario.mjs has the format).
 *
 *   node tools/run-scenarios.mjs <dir> [--rules <file.dsl> …] [--full]
 *
 * Runs every *.json in the directory and prints one line for each, with its failures below it. The rules in the --rules
 * files go before those each scenario carries. --full also prints the encounter after every step, as JSON.
 * Exit code: 0 when every scenario passed, 1 when one failed, checked nothing or there was none to run, 2 when the call is
 * wrong or a file cannot be read.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runScenario } from '../api/lib/scenario.mjs';

function stop(message) { console.error(message); process.exit(2); }
const USAGE = 'usage: node tools/run-scenarios.mjs <dir> [--rules <file.dsl> …] [--full]';

const dirs = [], ruleFiles = [];
const args = process.argv.slice(2);
let detail;
while (args.length) {
    const arg = args.shift();
    if (arg === '--full') { detail = 'full'; continue; }
    if (arg !== '--rules') { if (arg.startsWith('--')) stop(`unknown option ${arg}\n${USAGE}`); dirs.push(arg); continue; }
    if (!args.length || args[0].startsWith('--')) stop(`--rules needs a file\n${USAGE}`);
    while (args.length && !args[0].startsWith('--')) ruleFiles.push(args.shift());
}
if (dirs.length !== 1) stop(USAGE);
const [dir] = dirs;

let rules, files;
try {
    rules = ruleFiles.map((file) => readFileSync(file, 'utf8'));
    files = readdirSync(dir).filter((name) => name.endsWith('.json')).sort();
} catch (err) { stop(err.message); }
if (!files.length) { console.error(`no scenario (*.json) in ${dir}`); process.exit(1); }

let passed = 0;
for (const file of files) {
    let result;
    try { result = runScenario(JSON.parse(readFileSync(join(dir, file), 'utf8')), { rules, detail }); }
    catch (err) { result = { ok: false, failures: [err.message] }; }                // no JSON, no scenario, or rules that do not load
    const { ok, title, expectations, noExpectations, failures } = result;
    if (ok) passed += 1;
    console.log(`${ok ? 'PASS' : noExpectations && failures.length === 1 ? 'NONE' : 'FAIL'}  ${file}${title ? `: ${title}` : ''}${ok ? ` (${expectations} expectation${expectations === 1 ? '' : 's'})` : ''}`);
    for (const failure of failures) console.log(`      ${failure}`);
    if (detail) for (const list of ['setup', 'steps']) for (const { index, encounter } of result[list] ?? []) console.log(`      ${list}[${index}] ${JSON.stringify(encounter)}`);
}
console.log(`${files.length} scenario${files.length === 1 ? '' : 's'}, ${passed} passed`);
process.exitCode = passed === files.length ? 0 : 1;
