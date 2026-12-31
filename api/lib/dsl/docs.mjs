/**
 * DH2 Trait DSL — human-readable reference metadata.
 *
 * Single source of truth for the documentation surfaced on the Rules page
 * (/api/dsl-docs). A parity test (test/dsl-docs.test.mjs) asserts that this
 * file documents EXACTLY the checkpoints, facts and functions the engine
 * actually exposes, so the docs cannot silently drift from the code.
 */

import { FACT_DOCS, FUNCTION_DOCS, SCOPED_ONLY_DOCS, SCOPED_ONLY_FUNCTION_DOCS, SCOPE_NAMES, SLOT_DOCS, FLAG_DOCS } from './vocabulary.mjs';

export const DSL_DOCS = {
    structure: {
        template:
`dsl 3                             // version pragma (dsl 1/2 text is rejected — tools/migrate-dsl.mjs upgrades it)
package "dh2.core.example" {      // optional, one per file — provenance for every rule in it
  system "dh2"                    // rule system id
  source "Dark Heresy 2e Core Rulebook"
}

<kind> "<name>" [tier N] {
  meta { page <N> [ref "…"] }     // optional — rule provenance (book page / cross-ref); also phase "…", always
  on <PIPELINE.>CHECKPOINT        // required — where the rule fires (bare = attack pipeline)
  priority <N>                    // optional — order within a checkpoint (default 0)
  replaces "<pkg>/<rule-id>"      // optional — layered override: drop the named rule
  [when <predicate>] then <action> [; <action> ...]   // one or more branches
  [when <predicate>] then <action> [; <action> ...]
}`,
        kinds: [
            { name: 'quality', note: 'A weapon quality. Usually gated on has_quality("…").' },
            { name: 'talent', note: 'A character talent (bought with XP). Usually gated on has_talent("…").' },
            { name: 'trait', note: 'A DH2.0 trait — innate ability, like a talent but not purchasable with XP. Usually gated on has_trait("…").' },
            { name: 'circumstance', note: 'An environmental/situational modifier (Darkness, Haywire Field). Gated on has_circumstance("…").' },
            { name: 'condition', note: 'An active state on the character (On Fire, Stunned, Aiming). Gated on has_condition("…").' },
            { name: 'configuration', note: 'A per-character toggle for a shot/turn (Maximal, grip). Gated on configuration("…").' },
            { name: 'mechanic', note: 'A base weapon/system mechanic (Jam, craftsmanship tiers).' },
            { name: 'miscellaneous', note: 'A generic/custom rule with no particular source semantics.' },
            { name: 'component', note: 'ship_build: what a voidship component (or upgrade, history) does. Bound to its parts by meta { ref "…" }.' },
            { name: 'hull', note: 'ship_build: a hull\'s special rules. Bound to the hull part by meta { ref "…" }.' },
            { name: 'ship', note: 'ship_build: a rule for the whole ship (base values, house rules on the folded line).' },
        ],
        notes: [
            'The kind is a label/grouping; it does not change execution. Gate a rule with the matching function: talent→has_talent, trait→has_trait, condition→has_condition, quality→has_quality. (The v1 kind aliases status/generic/rule were removed in dsl 3.)',
            'Name matching is spelling-blind: case, spaces, underscores, and hyphens are ignored on both sides, so has_quality("razor_sharp"), has_quality("RazorSharp"), and has_quality("Razor Sharp") all match a weapon carrying any of those spellings (prefix semantics unchanged — "Proven" still matches "Proven (3)"). The same applies to action names ("swift_attack" ≡ "Swift Attack").',
            'Character inputs to an attack: talents[], traits[], statuses[] (and the weapon\'s qualities[]).',
            'priority: lower runs first within a checkpoint. Convention — injectors 0–49, additive bonuses 50–99, cancellers/clamps 100+.',
            'tier N is optional metadata (e.g. talent tier); it does not affect execution.',
            'Comments run from // or # to end of line.',
            'Provenance (Stage 0): a file may open with a `dsl 2` pragma and one `package "name" { system "…" source "…" }` block; rules may carry `meta { page N }`. Compiled effects then expose page/package/system/sourceBook and a stable qualifiedId ("pkg/rule-id").',
            'Pipelines (Phase 3): `on` takes `pipeline.CHECKPOINT`. A bare checkpoint is the default `attack` pipeline; the generic-test pipeline is `test.MODIFIERS` / `test.POST_ROLL` (behind /api/test — gate on test_name); the Focus Power pipeline is `power.MODIFIERS` / `power.POST_ROLL` / `power.PHENOMENA` / `power.PERILS` / `power.EFFECT` (behind /api/power — gate on is_power("…"), psyker_class, is_pushing, is_doubles).',
            'Layered overrides (Phase 3): `replaces "<package>/<rule-id>"` drops the named rule\'s effects entirely when this rule\'s layer (custom rules) is active — the static, id-based successor to the runtime `suppress` (which remains for same-layer overrides like Overheats→Jam).',
            'Levelled entries (Stage 1): qualities/talents/traits are canonically { name, level } objects internally; strings like "Proven (3)" or "Vengeful 9" are accepted at the API boundary and parsed once. Both forms work everywhere (has_quality, quality_level, bump_quality, …).',
            'A rule may have several "when … then …" branches; each is evaluated independently (compiles to its own effect, in order). A branch with no "when" is unconditional. Use this for stepped effects — e.g. Accurate adds one die at DoS≥3 and a second only at DoS≥5.',
            'Action declarations: action "Name" { type <Type> [attack] [subtype <name>] [granted] [meta { page N }] [input component, target, weapon, number] [test "Skill" <expr> [with stat("…")] [opposed "Skill" [with stat("…")]]] [success then …] [per degree then …] [failure then …] }. Only `type` is required. Types depend on the package\'s system (without one: rt1 for rules sent to /api/ship, dh2 elsewhere): Half, Full, Reaction, Free; rt1 and rt2 add Manoeuvre, Shooting, Extended. The later of two declarations with the same name in a rule set wins.',
            'Effects in a roll_table row or an action\'s outcome lists are checked when the rules load, like a rule\'s: an unknown fact, function, slot or flag is an error, and `modify` and `note` are refused there.',
            'meta { phase "PLAY" always }: a rule bound to a component runs in play even while that component does not work. The compiled effect carries `always: true`.',
            'Within a branch, several actions may be separated by ";". Multiple rules may share a file/snippet.',
        ],
    },

    // Ordered by the sequence in which they fire during an attack.
    checkpoints: [
        { name: 'MODIFIERS', group: 'To-hit test', summary: 'Accumulate to-hit modifiers before the d100 is rolled. Modifiers are summed and capped at ±60.', use: 'Attack bonuses/penalties (talents, off-hand, custom buffs).' },
        { name: 'POST_ROLL', group: 'To-hit test', summary: 'Immediately after the d100, once roll / success / DoS / DoF are known, before hits are counted.', use: 'Jams, overheats; emit narrative effects or fail (cancel) the attack.' },
        { name: 'ON_MISS', group: 'To-hit test', summary: 'After a missed attack. A rule sets a base scatter distance (set scatter = …) and may alter it (set scatter += …); the engine rolls the 1d10 direction.', use: 'Blast (X) scatter on a miss (p.230).' },
        { name: 'HIT_COUNT_MULT', group: 'Hit count', summary: 'Multiply the number of extra hits — runs BEFORE the weapon Rate-of-Fire cap.', use: 'Storm (doubles extra hits).' },
        { name: 'HIT_COUNT_BONUS', group: 'Hit count', summary: 'Add flat extra hits — runs AFTER the Rate-of-Fire cap.', use: 'Twin-Linked (+1 hit at DoS ≥ 2).' },
        { name: 'PENETRATION', group: 'Per hit', summary: 'Adjust the hit\'s armour penetration, before damage is rolled.', use: 'Razor Sharp / Melta (double penetration).' },
        { name: 'DAMAGE_POOL', group: 'Per hit', summary: 'Shape the damage dice pool before it is rolled (extra dice, keep-highest).', use: 'Tearing (extra die, keep highest).' },
        { name: 'DIE_ADJUST', group: 'Per hit', summary: 'After dice are rolled: per-die transforms and the Righteous Fury threshold.', use: 'Proven (floor_die), Primitive (cap_die), Vengeful (rf_threshold).' },
        { name: 'DAMAGE_MODS', group: 'Per hit', summary: 'Add flat or bonus-dice modifiers to the damage total.', use: 'Accurate (+1d10 by DoS), flat blessings.' },
        { name: 'ON_HIT', group: 'Per hit', summary: 'After a hit\'s damage and soak. Declare target tests (require_test) or statuses (apply_status); auto-resolved when the toggle is on and target stats are supplied.', use: 'Concussive (Toughness test → Stunned/Prone), Crippling (Crippled).' },
        { name: 'PARRY', group: 'Defensive reaction', summary: 'Modifiers for a Parry (a WS test made to negate an incoming melee attack). Runs in the Parry flow and in Engagement (parry evasion).', use: 'Balanced (+10), Defensive (+15), Unbalanced (−10), Unwieldy (cannot_parry).' },
        { name: 'POST_PARRY', group: 'Defensive reaction', summary: 'After the Parry test, once its success is known. The opposing (attacking) weapon\'s qualities are readable via opposing_has_quality().', use: 'Power Field (roll to destroy the attacker\'s weapon on a successful parry).' },
        { name: 'EVASION', group: 'Defensive reaction', summary: 'Modifiers for a Dodge (Agility) evasion test in an Engagement (POST /api/resolve).', use: 'Dodge bonuses from defender talents/conditions.' },
        { name: 'test.MODIFIERS', group: 'Generic test pipeline', summary: 'Accumulate modifiers before a GENERIC characteristic/skill test (the test.* pipeline behind /api/test). Gate on test_name, talents, conditions, circumstances.', use: 'Test-affecting talents (e.g. Resistance), condition penalties on any test.' },
        { name: 'test.POST_ROLL', group: 'Generic test pipeline', summary: 'After a generic test resolves (roll/success/DoS known). May emit narrative effects or fail the result.', use: 'Narrative riders on generic tests.' },
        { name: 'upkeep.ROUND_START', group: 'Upkeep pipeline', summary: 'Start of the round, for ships in play. A ship encounter\'s tick (/api/encounter/tick) is one round: ROUND_END, TURN_END, the countdown (durations, counters), ROUND_START, TURN_START, each for every ship. The tick of a character encounter has no such phase.', use: 'Effects that repeat each round on a ship (a fire that spreads).' },
        { name: 'upkeep.TURN_START', group: 'Upkeep pipeline', summary: 'Start of an actor\'s turn (for a ship, the last step of the encounter\'s tick), run against the EncounterState (Phase 4). Rules read the actor\'s active conditions and declare damage/tests; the engine owns duration/decay/cooldown mechanics.', use: 'On Fire (declare damage 1d10 per round).' },
        { name: 'upkeep.TURN_END', group: 'Upkeep pipeline', summary: 'End of an actor\'s turn; for a ship, the step of the encounter\'s tick after ROUND_END. The Recharge cooldown clears here (mechanism).', use: 'Toxified (Toughness test → 1d10 damage on failure).' },
        { name: 'upkeep.ROUND_END', group: 'Upkeep pipeline', summary: 'End of the round; the first step of a ship encounter\'s tick, whose countdown comes after TURN_END. Durations tick down and expire; severities with `decay` reduce (Haywire Field) — engine mechanism.', use: 'Round-scale condition riders.' },
        { name: 'power.MODIFIERS', group: 'Power pipeline', summary: 'Before the Focus Power d100 (Phase 6, /api/power). The engine has already applied the ±10-per-point psy-strength modifier and the power\'s difficulty; rules add modifiers or bonus rating (`set effective_psy_rating += …`).', use: 'Warp Conduit (+1d5 rating when pushing with Fate), situational Focus Power bonuses.' },
        { name: 'power.POST_ROLL', group: 'Power pipeline', summary: 'The Focus Power roll is known (roll/success/DoS, is_doubles) and the Phenomena decision is made (doubles, or anything but doubles when pushing). Rules may `flag phenomena` / `flag no_phenomena` and add `set phenomena_roll += …`.', use: 'Class modifiers (unbound +10), sustaining, Warp Lock (cancel + 1d5 to the Head).' },
        { name: 'power.PHENOMENA', group: 'Power pipeline', summary: 'After the Table 6–2 roll (phenomena_roll). `flag reroll_phenomena` rolls again and keeps the lower; 75+ chains into Perils.', use: 'Favoured by the Warp.' },
        { name: 'power.PERILS', group: 'Power pipeline', summary: 'After the Table 6–3 Perils of the Warp roll (perils_roll).', use: 'Narrative riders on a Perils result.' },
        { name: 'ship_build.HULL', group: 'Ship build pipeline', summary: 'First (R1, 2026-12-22): the declarations phase. Unbound HULL rules once, then the rules bound to each distinct ref the ship carries (parts and modifier sources), once. `declare builtin | counts_as | component_modifier | action | action_modifier` declare ship FACTS (shipFacts()) that every later phase reads: built-in components (with an automatic VALIDATE check), hull-class grants (class_granted), changes to other components\' Power/Space (shipTotals), ship actions and their bonuses (/api/ship/action). toggle() registers the switches a rule reads. Rules bound by meta { ref } run only on ships that carry the ref — at every ship_build checkpoint.', use: 'Cargo Hauler (two Main Cargo Holds built in), Battlecruiser (counts as a cruiser), Fiery Temperament (+2 Power from the Plasma Drive), Easy to Repair (+2 Hull Integrity on Extended Repairs).' },
        { name: 'ship_build.BASE', group: 'Ship build pipeline', summary: 'Once per voidship, before its parts: base values every vessel has (`set morale = 100`). lib/ship-build.mjs (buildShip) runs the pipeline; it rolls no dice.', use: 'Morale and Crew Population start at 100 (RT).' },
        { name: 'ship_build.COMPONENTS', group: 'Ship build pipeline', summary: 'Once per part (hull, component, upgrade, history) with the component scope bound (component.working, component.craftsmanship, component.variable, component.location). Only the rules whose meta { ref } the part carries run (plus rules with no ref). `set <stat> += n` contributes; `set <stat> = n` provides a value, the highest provided wins.', use: 'Mark-201.b Auger Array (+5 Detection), Field Bracing (+2 Integrity per Power, max 6), void shield counts.' },
        { name: 'ship_build.DERIVED', group: 'Ship build pipeline', summary: 'After the fold, once per stat line (nominal and current): `set <stat> = …` overwrites the folded value; stat("…") reads it.', use: 'House rules on the finished line (armour − 12, shields × 2) gated on ship.house_rules.' },
        { name: 'ship_build.MODIFIERS', group: 'Ship build pipeline', summary: 'Once per modifier source (a rules text on the ship, with the component scope bound to the source): `declare modifier "target" n [core "stat"] [set n] [text "…"]` adds entries to the ship\'s modifier list. shipModifiers() then tallies them and finds the Power adjustments per the system policy (POLICIES.rt1).', use: '"+10 to Ballistic Skill Tests", "the ship suffers −2 Power" (Wolf in Sheep\'s Clothing).' },
        { name: 'ship_build.VALIDATE', group: 'Ship build pipeline', summary: 'The checks: bound rules once per part carrying their ref (component scope), then unbound rules once for the ship. `declare finding "kind" <message> [value <expr>] [expected <expr>]` reports a problem; the consumer overlays the GM\'s decision.', use: 'Lances in the prow on frigates; hull-class eligibility; weapon capacity; a missing essential; two Past Histories.' },
        { name: 'ship_change.BEFORE', group: 'Ship change pipeline', summary: 'One change to a ship in play is known and not yet applied. Rules read the `change` scope and may intercept it: `cancel change`, `reduce change by n [min n]`, `set change = n`, `replace change with <effect>`. These verbs are a load-time error anywhere else.', use: 'Armour against a kind of loss, immunity to a status.' },
        { name: 'ship_change.AFTER', group: 'Ship change pipeline', summary: 'The change is applied. Rules raise further effects (lose, restore, component, set counter, apply_status, roll_on, require_test); crossed_below / crossed_above tell whether this change moved a pool across a value.', use: 'A Hull Integrity loss that also costs crew; a status gained when Morale falls to 70.' },
        { name: 'power.EFFECT', group: 'Power pipeline', summary: 'The power resolves: success/DoS, opposed_won/opposed_dos for opposed powers, effective_psy_rating final. `set rider_dice += …` rolls d10s of direct damage afterwards.', use: 'Force weapon rider (+1d10 Energy per DoS on an opposed win, p.145).' },
    ],

    // Read-only variables usable in `when` predicates and action expressions.
    // DERIVED from vocabulary.mjs (Stage 2 — single source): the unscoped facts
    // plus legacy scoped aliases. Each entry lists the scopes it is available in.
    facts: FACT_DOCS,
    // Scoped-only bases (no unscoped form): reach them via <scope>.<name>.
    scopes: {
        names: SCOPE_NAMES,
        summary: 'A fact/function may be read through a scope path — target.tb, weapon.pen, opposing_weapon.has_quality("Force"). The unscoped name is the attacker scope. Legacy prefixed names (target_sb, opposing_has_quality, …) remain as aliases. For a ship in play, `change` is the change in hand, `source` is the other ship (every ship.* fact, e.g. source.faction) and `relation` is where that ship lies.',
        scopedOnly: [...SCOPED_ONLY_DOCS, ...SCOPED_ONLY_FUNCTION_DOCS],
    },

    // DERIVED from vocabulary.mjs (Stage 2 — single source), incl. legacy aliases.
    functions: FUNCTION_DOCS,

    // Registered mutation targets (Stage 3): `set <slot> (=|+=) <expr>` and
    // `flag <name>` — the primitives every set-verb/flag-verb is sugar for.
    // DERIVED from vocabulary.mjs.
    slots: SLOT_DOCS,
    flags: FLAG_DOCS,

    actions: [
        { syntax: 'set <slot> (= | +=) <expr>', at: 'per slot', summary: 'THE generic mutation (Stage 3): write a registered slot — see the slots table. The specific set-verbs below (set pen, add_die, reduce_unnatural_toughness, …) are sugar for this.' },
        { syntax: 'flag <name>', at: 'per flag', summary: 'THE generic boolean state (Stage 3): raise a registered flag — see the flags table. prevent_parry/cannot_parry/detonate/fail/keep_highest are sugar for this.' },
        { syntax: 'declare test|status|table_roll|armour_damage|damage|event …', at: 'ON_HIT, POST_ROLL, upkeep.*, …', summary: 'THE generic declaration namespace (Stage 3): alternative surface syntax for require_test / apply_status / roll_on / corrode / emit — plus `declare damage <expr> [, "reason"]` (Phase 4): direct damage against the actor, used by upkeep ticks (On Fire\'s 1d10/round).' },
        { syntax: 'require_test … => damage <expr>', at: 'ON_HIT, upkeep.*', summary: 'On-fail damage follow-up (Phase 4): the expression (e.g. 1d10) rolls ONLY when the test fails — Toxified\'s end-of-turn Toughness test.' },
        { syntax: 'require_test "Char" <expr> "text" avoids_hit', at: 'ON_HIT', summary: 'INVERTED stakes (Phase 5): a PASSED test negates the hit entirely (wounds voided) — Spray\'s Challenging (+0) Agility test.' },
        { syntax: 'require_test … [=> …] on_pass <action>; <action> …', at: 'ON_HIT, upkeep.*', summary: 'What a PASSED test does. It comes last, and its list runs to the end of the clause. The declared test carries the list as `onPass` for the caller to run: a ship in play runs it, the attack flows and the upkeep tick do not. `modify` and `note` are refused in it.' },
        { syntax: 'declare smoke <radius> [duration <expr>]', at: 'ON_HIT, ON_MISS', summary: 'A smokescreen at the impact/scatter point (Smoke (X), p.149): radius in metres, duration in rounds (1d10+10). On a miss it lands at the scatter point without damage unless the weapon also detonates (Blast).' },
        { syntax: 'declare scatter_hit <distance-expr>', at: 'ON_HIT', summary: 'This HIT scatters (Indirect (X), p.147): the engine rolls the Scatter Diagram direction and attaches {direction, distance} to the hit (distance clamped at 0, e.g. 1d10 − bs_bonus).' },
        { syntax: 'declare builtin "<record id>" [count <expr>] [at "prow,port,…"] [power <expr>] [space <expr>] [locked] [name "…"] [text "…"]', at: 'ship_build.HULL', summary: 'A component the hull comes with (its Space already in the hull\'s; power: per item). Matched on the record id, never the name. Brings an automatic check (kind built_in): that many working, in the slots named.' },
        { syntax: 'declare counts_as "<hull class>" [for "<component type>"] [text "…"]', at: 'ship_build.HULL', summary: 'The ship may use components of another hull class (all parts, or one type: Outfitted for War, "cruiser" for "Void Shields"). Read by class_granted() in the hull-class checks.' },
        { syntax: 'modify <target> [+|-]<expr | dice> [for crew | role("id") | squadrons | allies(n) | enemies(n) | ships[(n)] | other_ships[(n)]] [per degree] [min <expr>] [arc "prow"] [group "…"] [label "…"] [text "…"]', at: 'ship_build.MODIFIERS', summary: 'A TYPED entry of the ship\'s modifier list. The target says what kind of number changes, with names from fixed lists and registers: stat("armour"), test("Skill"[, "Specialisation"]), action("ship action id"), attack("bs|damage|range|hits|crit|strength"[, "weapon type"]), achievement("objective"), loss("morale|population|integrity"[, "cause"]), table("id"), and incoming(<target>) for the same number on tests made against this ship. A wrong name is a compile error. In a branch that only modifies, the play conditions in `when` — aboard, in("circumstance"), toggle("id"), undamaged("bridge"), status("Name"), below("morale", 70), counter("name") >= 2 (any comparison with a plain number), arc("prow|port|starboard|aft") and within(5) (void units to the other ship) — are not tested while the ship is built: they are stored on the entry (typed.when) and tested when a roll is made (evalCondition / selectModifiers in lib/ship-build.mjs), which lists an entry apart as undecided when the state does not hold the answer; build-time facts joined with `and` still gate the branch. A die (1d5) is carried, never rolled. A stat() entry with no condition and no receiver counts in the tally like `declare modifier … core`. The entry also carries the older display fields (group, core, gate, toggle, receivers, against, action).' },
        { syntax: 'keyword "Name" [(p [= default], …)] [for hull | component | ship] { [meta {…}] <statements> [on <checkpoint> [priority n] [when <predicate>] then <actions>] [example …] }', at: 'top level', summary: 'ONE definition of a keyword, bound to every part that carries it (meta ref; default "kw:<name-slug>"). It expands to ordinary rules, one per checkpoint: `modify` / `note` -> "<Name> (keyword modifiers)" at ship_build.MODIFIERS; a plain `modify stat("x") ±n` or `= n` (no play condition, receiver, arc or die) ALSO -> "<Name> (keyword stats)" at ship_build.COMPONENTS, so one statement feeds the stat line and the list; `builtin | counts_as | component_modifier | action | action_modifier …` (as after `declare`) -> ship_build.HULL; `require <predicate> else "message" [kind "…"] [field <expr>]` -> "<Name> (keyword check)" at ship_build.VALIDATE (a finding when it fails; `finding "kind" <message> …` states a check in full, as after `declare`; slot("prow,dorsal"), hull_at_least("cruiser") and hull_at_most("frigate") check their names at compile time). `when <predicate> then a; b` gates the statements joined by ";". A parameter is a number the carrier supplies (part.params[ref] = [2] or { n: 2 }); a missing value with no default skips the rule and reports a keyword_parameter finding. `on <checkpoint> [priority n] [when <predicate>] then <actions>` is an event rule for a ship in play -> "<Name> (keyword event <n>)" at ship_change.BEFORE | ship_change.AFTER | upkeep.TURN_START | upkeep.TURN_END | upkeep.ROUND_START | upkeep.ROUND_END; it runs once for each working part that carries the keyword (meta { always }: working or not), `component this` is that part, and a parameter is a value in it (reduce change by n). In the play conditions of a `modify` a parameter cannot stand for the number. `example "label" [(args)] { given category|hull_class|faction|location|craftsmanship|type "…" | variable n | house_rules | in "circumstance" | toggle "id" on|off | part "<record id>" [count n] [at "slot"]   expect stat("x") n | modify <target> n [for …] | finding ["kind"] | no finding | builtin "<record id>" [count n] }` is a test the definition carries: runKeywordExamples(sources) (lib/keyword-examples.mjs) builds a small ship for each and reports. An example may also be played through the ship kernel: `given pool "morale" 75 | status "Crippled" | crew_rating 40, then apply <effect> | tick in the written order, dice "label" n   expect event lose|restore [<pool>] n | pool "morale" 72 | status "Shaken" | no status "Shaken" | fired | not fired` (tick: one round passes; fired: an event rule of this keyword ran). A pool the rules give no maximum starts at 100. It fails when a forced die is left over, when the kernel reports a finding it does not expect, or when an expectation cannot be checked.' },
        { syntax: 'note "<text>" [label "…"] [group "…"]', at: 'ship_build.MODIFIERS', summary: 'Prose the ship sheet shows and nothing computes (a shown entry with no number).' },
        { syntax: 'register <kind> { "id" [as "Label"] [default on|off] [reset round|never], … }', at: 'top level', summary: 'The names typed modifiers may use. Kinds: skill, ship_action, objective, circumstance, toggle, table, weapon_type, loss_cause, role, counter, status. `reset` belongs to counters: back to 0 each round, or never (the default). Declarations of one kind merge across files (POST /api/ship checks every file against all of them and returns them as `registers`). A counter must be declared to be used; status names are checked once any status is declared, and the name in a typed modifier\'s status("…") condition always.' },
        { syntax: 'declare component_modifier type "<type>" | ref "<record id>" power_generated|power|space|capacity_percent <expr> [text "…"]', at: 'ship_build.HULL', summary: 'A change to other components\' numbers: power_generated (only parts that generate Power), power, space — counted in shipTotals (component_adjustments) — or capacity_percent (the consumer\'s torpedo magazine).' },
        { syntax: 'declare action "<name>" [text "…"]', at: 'ship_build.HULL', summary: 'A ship action the hull or a component grants (Harvest plasma); listed by the consumer.' },
        { syntax: 'declare action_modifier "<action>" <field> <expr> [text "…"]', at: 'ship_build.HULL', summary: 'A bonus to a ship action\'s procedure (POLICIES.rt1.ship.actions, POST /api/ship/action): Extended Repairs hull_integrity 2 (Easy to Repair), test n.' },
        { syntax: 'declare finding "kind" <message-expr> [value <expr>] [expected <expr>] [field <expr>] [source "citation"]', at: 'ship_build.VALIDATE', summary: 'Report a check the ship fails (field: what it is about, e.g. the location; source: the rule\'s citation) (slot, eligibility, capacity, essential_missing, complication_limit, …): the message may join text and facts with +, e.g. ship.hull_record + " has " + capacity_at("prow") + " prow weapon slot(s)".' },
        { syntax: 'declare modifier "target" <expr> [core "stat"] [set <expr>] [text "sentence"] [group "…"] [arc "prow|port|starboard|aft"] [min <expr>] [action "…"] [gate "circumstance"] [toggle "label"] [trigger "…"] [receivers "…"] [range <expr>] [duration <expr>] [component "type"] [against] [shown]', at: 'ship_build.MODIFIERS', summary: 'An entry of the ship\'s modifier list: what it modifies, by how much, the ship stat it counts toward (core), a value it provides (set), and the sentence it comes from. Consecutive entries with one sentence form one line. The other clauses (GM 2026-12-21) say where and when it applies and travel on the entry: group (the modifier group: Ship stats, Crew tests, Morale damage, …), arc (an arc-only stat: totals as armour_prow …), min (its own minimum, e.g. Morale damage "to a minimum of 1"), action (a Voidship Extended Action, Manoeuvre or Ramming/Boarding action), gate (a circumstance that must hold where it is applied, e.g. "Aboard"), toggle (offered as an opt-in toggle; GM can override), trigger (the programmatic condition that exposes the toggle, e.g. "Crippled"), receivers / range / duration (an aura on others), component (a component type it modifies), against (applies to tests made against this ship), shown (shown on the ship sheet, no number). An entry with action, gate, toggle, trigger, receivers, component, against or shown is situational: listed, never added to the stat tally.' },
        { syntax: 'lose <pool> <expr> [cause "…"]', at: 'ship_change.AFTER, upkeep.*', summary: 'A ship in play loses points from a pool: integrity, population or morale. `cause` names why ("fire"), for typed modifiers and for change.cause. Like the four effects below it, it raises one record for the ship kernel to apply; the attack, test and power flows do not read it.' },
        { syntax: 'restore <pool> <expr>', at: 'ship_change.AFTER, upkeep.*', summary: 'A ship in play regains points in a pool.' },
        { syntax: 'component <selector> becomes intact|unpowered|damaged|destroyed', at: 'ship_change.AFTER, upkeep.*', summary: 'Sets a component\'s state. The selector is chosen (the caller\'s input), this (the component the rule is bound to), struck (the one that was hit), random ["type"] (rolled over the working ones), named("…") or of_type("…") (the first whose whole name or type matches, case-blind). None matching is a finding and changes nothing.' },
        { syntax: 'component <selector> gains|loses on_fire|depressurised|disabled', at: 'ship_change.AFTER, upkeep.*', summary: 'Raises or lowers a component\'s flag, with the same selectors. A rule tells the two apart by change.gained.' },
        { syntax: 'set counter "name" (= | +=) <expr>', at: 'ship_change.AFTER, upkeep.*', summary: 'Sets or adds to one of the ship\'s counters, declared with `register counter`; counter("name") reads it. A ship_change rule tells counters apart by change.kind == "counter" and change.to == "name".' },
        { syntax: 'cancel change', at: 'ship_change.BEFORE', summary: 'The change in hand does not happen.' },
        { syntax: 'reduce change by <expr> [min <expr>]', at: 'ship_change.BEFORE', summary: 'Lowers the change in hand; `min` is the least that remains after this reduction. In one `then` list it acts after any `set change`, whatever the written order.' },
        { syntax: 'set change = <expr>', at: 'ship_change.BEFORE', summary: 'Gives the change in hand this amount. In one `then` list it acts before every `reduce change`, whatever the written order.' },
        { syntax: 'replace change with <effect>', at: 'ship_change.BEFORE', summary: 'Another effect happens instead: lose, restore, component, set counter, apply_status, clear_status, roll_on or require_test.' },
        { syntax: 'add modifier "key" = <expr>', at: 'MODIFIERS, DAMAGE_MODS', summary: 'Add a named modifier (to-hit or damage) with the given value.' },
        { syntax: 'set modifier "key" = <expr>', at: 'MODIFIERS, DAMAGE_MODS', summary: 'Set/overwrite a named modifier\'s value.' },
        { syntax: 'cancel modifier "key"', at: 'MODIFIERS, DAMAGE_MODS', summary: 'Remove a named modifier entirely.' },
        { syntax: 'multiply_hits <expr>', at: 'HIT_COUNT_MULT', summary: 'Multiply the number of extra hits by N.' },
        { syntax: 'set pen += <expr>  /  set pen = <expr>', at: 'PENETRATION', summary: 'Increase (or set) the hit\'s armour penetration. "+= pen" doubles it.' },
        { syntax: 'set rf_threshold = <expr>', at: 'DIE_ADJUST', summary: 'Set the natural die value that triggers Righteous Fury (default 10; e.g. Vengeful lowers it).' },
        { syntax: 'set jam_threshold = <expr>', at: 'POST_ROLL', summary: 'Set the ranged jam threshold (jams on roll > threshold; default 96). Reliable/Unreliable & craftsmanship use this.' },
        { syntax: 'set damage_type = <expr>', at: 'DAMAGE_POOL, DIE_ADJUST', summary: 'Override this hit\'s damage type (e.g. Sanctified → "Holy", Force → "Energy"); surfaced on the damage result. Set it before damage is rolled.' },
        { syntax: 'set scatter = <expr>  /  set scatter += <expr>', at: 'ON_MISS', summary: 'Set the base scatter distance (activates scatter) / add a DSL-alterable distance modifier. Final distance = max(0, base + modifiers); the engine rolls the 1d10 direction.' },
        { syntax: 'floor_die <expr>', at: 'DIE_ADJUST', summary: 'Raise any damage die below N up to N (Proven).' },
        { syntax: 'cap_die <expr>', at: 'DIE_ADJUST', summary: 'Cap any damage die above N at N (Primitive).' },
        { syntax: 'emit "name", "text"', at: 'POST_ROLL', summary: 'Attach a named narrative effect (with optional description) to the result.' },
        { syntax: 'suppress "Rule Name"', at: 'any', summary: 'Skip another rule by name for the rest of this checkpoint run (must run at lower priority than the target). E.g. Overheats suppresses the baseline Jam mechanic.' },
        { syntax: 'require_test "Characteristic" <expr> "on-fail" [=> roll_on "Table" | => apply_status "Cond" [value/duration/location <expr>]]', at: 'ON_HIT', summary: 'Declare a test the target must pass (modifier = expr) or suffer the on-fail consequence. Auto-rolled when enabled. The optional => follow-up on a FAILED test rolls a roll_table (Hallucinogenic) or applies a Condition with optional structured vars (Flame → On Fire duration "until extinguished").' },
        { syntax: 'roll_on "Table Name" [+ <expr>] [area <expr>] [row "Outcome text"]', at: 'ON_HIT, ON_MISS', summary: 'Roll on a roll_table (defined with the roll_table block); the engine rolls its die (+ optional modifier), records the matching row, and applies any statuses it carries. Optional `area` surfaces a radius with the result (Haywire field area). Optional `row` names the outcome by its text (case-insensitive) instead of rolling; an unknown row is an error. A table row may also carry effects — 5: "Sparks" then emit "Sparks" — returned with the result as `actions`; the attack, parry and power flows do not run them. Used by Haywire and by Blast (Scatter Diagram).' },
        { syntax: 'apply_status "name" [value <expr>] [duration <expr>] [location <expr>] [, "reason"]', at: 'ON_HIT', summary: 'Apply a Condition to the target (e.g. Prone, Crippled) with optional structured variables — severity value (e.g. Crippling(X) → value X), duration in rounds, and hit location — plus an optional reason shown in the report. On a ship in play a duration in words ("until extinguished") never counts down: the status stays until clear_status.' },
        { syntax: 'clear_status "name"', at: 'upkeep.*', summary: 'The actor loses the named Condition. The match is on the whole name, ignoring case, spaces, "-" and "_"; the tick reports a `cleared` event when there was one to remove.' },
        { syntax: 'corrode <expr>', at: 'ON_HIT', summary: 'Corrosive: reduce the struck location\'s Armour Points by <expr> (cumulative across hits); any overflow beyond current AP — or all of it if unarmoured — is dealt to the target as wounds, ignoring Toughness.' },
        { syntax: 'bump_quality "Name" by <expr>', at: 'DAMAGE_POOL, PENETRATION', summary: 'Increase an existing weapon quality\'s rating in place, e.g. Maximal raising Blast (3) → Blast (5). No-op if the weapon lacks the quality.' },
        { syntax: 'add_quality "Name"', at: 'any', summary: 'Grant the weapon a quality this shot (e.g. Maximal granting Recharge), so has_quality("Name") becomes true for later checkpoints. No-op if already present.' },
    ],

    expressions: [
        'Numbers: 10, 0, etc. Negatives via unary minus: -20.',
        'Dice literals: 1d10, 2d6 — rolled when the action runs, using the engine RNG.',
        'Percentage chance: chance(25) rolls a d100 and is true on 25 or less, e.g. when chance(25) then ….',
        'Arithmetic: + - * / with parentheses, e.g. (sb * 2) + 1.',
        'Facts and functions may appear in expressions, e.g. quality_level("Proven", 2).',
        'Strings use double or single quotes; booleans are true / false.',
    ],

    operators: {
        logical: ['and', 'or', 'not'],
        comparison: ['==', '!=', '>', '<', '>=', '<='],
        arithmetic: ['+', '-', '*', '/'],
        grouping: ['( )'],
    },
};

/** Convenience name lists used by the parity test. */
export const DOCUMENTED_CHECKPOINTS = DSL_DOCS.checkpoints.map((c) => c.name);
export const DOCUMENTED_FACTS = DSL_DOCS.facts.map((f) => f.name);
export const DOCUMENTED_FUNCTIONS = DSL_DOCS.functions.map((f) => f.signature.split('(')[0]);
