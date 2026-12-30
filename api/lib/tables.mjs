/**
 * Table resolution — one place every flow rolls a compiled roll_table.
 */
import { d } from './dice.mjs';

/**
 * Roll a compiled roll_table: roll its die (+modifier), find the matching row, and return
 * { table, roll, modifier, text, statuses, actions, fixed }. The die roll is labelled with the table name so it
 * appears in the debug roll trace and is forceable.
 *
 * With `row` no die is rolled: the row whose text is `row` (case-insensitive) is the result, with roll null and
 * fixed true. A table with no such row throws.
 *
 * `actions` is the row's `then` list (AST, not run here): the caller decides whether to run it.
 */
export function resolveTable(table, rng, modifier = 0, { row = null } = {}) {
    if (row != null) {
        const wanted = String(row).toLowerCase();
        const named = table.rows.find((r) => r.text.toLowerCase() === wanted);
        if (!named) throw new Error(`roll_table "${table.name}" has no row "${row}"`);
        return { table: table.name, roll: null, modifier, text: named.text, statuses: named.statuses, actions: named.actions, fixed: true };
    }
    let natural = 0;
    for (let k = 0; k < table.die.count; k++) natural += d(table.die.sides, rng, table.name);
    const roll = natural + modifier;
    const max = table.die.count * table.die.sides;
    const lookup = Math.min(max, Math.max(table.die.count, roll));   // clamp into the table's range
    const hit = table.rows.find((r) => lookup >= r.lo && lookup <= r.hi);
    return { table: table.name, roll, modifier, text: hit?.text ?? '(no matching row)', statuses: hit?.statuses ?? [], actions: hit?.actions ?? [], fixed: false };
}
