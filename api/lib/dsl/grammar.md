# DH2 Trait DSL — grammar

A small, line-oriented language for authoring DH2 rule interpretations (qualities,
talents, traits, conditions, configurations, actions, roll tables, …) as
**checkpoint effects**. Most constructs are *rules* that compile to the same
`{ id, ruleId, source, checkpoint, priority, when, apply }` shape the engine runs
from a `Registry` (see `lib/pipeline.mjs`), so DSL-authored rules and native-JS
rules are interchangeable and the engine never changes. Two constructs —
`roll_table` and `action` — are top-level **declarations** compiled into their own
registries at load (not checkpoint rules).

Pipeline: **text → `tokenize` → tokens → `parse` → AST → `compile` → Effect**.
This document and the tokenizer/parser cover the first half (text → AST). The
compiler/interpreter (AST → executable Effect) is a separate module.

## Design constraints

- **Declarative, not Turing-complete.** No loops, no user-defined functions, no
  assignment beyond the fixed action verbs. This keeps user-supplied rules safe
  to interpret over a whitelisted context (no `eval`, no `Function`).
- **Activation is separate from effect.** The `when` clause is the activation
  predicate ("is this rule in effect right now?"); `then` is the mutation. This
  is what lets e.g. Ambidextrous check *dual-wielding* before cancelling a penalty.
- **Parser is purely syntactic.** It validates structure and reports `line/col`
  errors. Whether a checkpoint / fact / action *name* is meaningful is the
  compiler's job (semantic validation), not the parser's.

## EBNF

```ebnf
program     = [ pragma ] { rule | roll_table | action_decl | keyword | register | spec_list | package } ;

(* --- v2 file header: version pragma + package provenance (Stage 0) --- *)
pragma      = "dsl" INT ;                        (* grammar version. CURRENT: 3 — pragma-less text
                                                    is treated as current; an explicit dsl 1/2 is
                                                    rejected (tools/migrate-dsl.mjs upgrades it) *)
package     = "package" STRING "{" { "system" STRING | "source" STRING | "requires" STRING } "}" ;
            (* one per file. `system` = rule system id ("dh2", "rt1", "rt2", …);
               `source` = source book; `requires` = package dependency (reserved
               for the Stage-5 layered registry). Compiled effects carry
               package/system/sourceBook and a stable qualifiedId "pkg/rule-id". *)

(* --- rule: compiles to one Effect per branch --- *)
rule        = kind STRING [ "tier" INT ] "{" { clause } "}" ;
kind        = "quality" | "talent" | "trait" | "circumstance" | "condition"
            | "configuration" | "mechanic" | "miscellaneous"
            | "ship" | "component" | "hull" ;      (* voidships: labels only *)
            (* The kind is the player-facing CATEGORY label; gate behaviour with
               the matching has_*()/configuration() function. The v1 aliases
               (status/generic/rule) were REMOVED in dsl 3 — the migrator
               rewrites them. The situational sense is `circumstance`; the
               active sense (On Fire, Aiming, Stunned) is `condition`. *)

(* A rule body has exactly one `on`, an optional `priority`, and one or more
   `when …? then …` branches (any order, but a `when` must be immediately
   followed by its `then`). Each branch compiles to its own effect. A branch with
   no `when` is unconditional. *)
clause      = "on" IDENT [ "." IDENT ]            (* pipeline.checkpoint; required, once.
                                                      A bare name is the default `attack`
                                                      pipeline (an explicit `attack.` prefix
                                                      is normalised away); other pipelines
                                                      are qualified: `on test.MODIFIERS` *)
            | "priority" INT                       (* ordering; optional *)
            | "meta" "{" { "page" INT | "ref" STRING | "source" STRING | "phase" PHASE | "always" } "}"
                                                   (* rule provenance: book page, free-text
                                                      cross-reference, per-rule source-book
                                                      override (else the package's); phase
                                                      (repeatable): when the rule runs, so a
                                                      consumer registers only what it needs.
                                                      Compiled effects carry `phases` (null =
                                                      untagged); effectsForPhase() filters.
                                                      PHASE = "BUILD" | "DERIVE" | "PLAY".
                                                      always: a rule bound to a component runs
                                                      in play even while the component does not
                                                      work (compiled as `always: true`) *)
            | "replaces" STRING                    (* layered override (Phase 3): drop the named
                                                      rule's effects entirely when this rule's
                                                      layer is active. Takes a qualifiedId
                                                      ("dh2.core.mechanics/jam") or bare rule id.
                                                      The static successor to `suppress` — prefer
                                                      it for cross-layer overrides; may repeat *)
            | branch ;
branch      = [ "when" predicate ] "then" action { ";" action } ;

(* --- roll_table: a die + range→outcome rows, invoked by the roll_on action --- *)
roll_table  = "roll_table" STRING "{" "die" DICE { table_row } "}" ;
table_row   = INT [ "-" INT ] ":" STRING [ "=>" STRING { "," STRING } ]
              [ "then" action { ";" action } ] [ ";" ] ;
            (* lo[-hi]: "outcome" [=> "Status", …] [then <action>; …]  — the optional
               statuses are applied to the target when that row is rolled. `then`
               lists effects the row carries: the compiled row and the resolved roll
               hold them as `actions`, for the caller to run. The kernel (a ship in
               play) runs them; the attack, parry and power flows do not.
               These lists, and an action's outcome lists, are checked at load like a
               rule's: an unknown name is an error. `modify` and `note` are refused. *)

(* --- action declaration: the Actions taxonomy, compiled once at load --- *)
action_decl = "action" STRING "{" { "type" IDENT | "attack" | "subtype" IDENT | "granted"
            | "meta" "{" … "}"                     (* as in a rule *)
            | "input" input { "," input }
            | "test" STRING expr [ with_stat ] [ "opposed" STRING [ with_stat ] ]
            | "success" "then" action_list | "per" "degree" "then" action_list
            | "failure" "then" action_list } "}" ;
input       = "component" | "target" | "weapon" | "number" ;
with_stat   = "with" "stat" "(" STRING ")" ;
action_list = action { ";" action } ;
            (* `type` required. `attack` is sugar for `subtype attack` — the key
               subtype, read via is_attack / action_subtype("…") (e.g. Defensive's
               -10 to attacks). Hooked via is_action("…"), action_type, is_reaction().
               The compiler checks the type against the rule system (the package's
               `system`; without one, rt1 for rules sent to /api/ship and dh2
               elsewhere): dh2 has Half, Full, Reaction, Free; rt1 and rt2 add
               Manoeuvre, Shooting, Extended.
               `granted`: the action must be granted before it can be used. `input`:
               what the caller supplies. `test`: the skill, its modifier, and
               optionally a stat to use and an opposing skill. `success`, `per degree`
               and `failure` list the effects of the test. `test` and each outcome may
               appear once. The compiled action holds all of this as data; nothing
               runs it at load. When several files of one rule set declare the same
               action, the later one wins. *)

(* --- keyword: one parameterised definition that expands to rules bound to its ref --- *)
keyword     = "keyword" STRING [ "(" param { "," param } ")" ] [ "for" ( "hull" | "component" | "ship" ) ]
              "{" { kw_item } "}" ;
param       = IDENT [ "=" int ] ;                  (* no default: the carrier must give a value *)
int         = [ "+" | "-" ] INT ;
kw_item     = "meta" "{" … "}"                     (* as in a rule; at most one in a keyword *)
            | [ "when" predicate "then" ] statement { ";" statement }
            | "on" IDENT "." IDENT [ "priority" INT ] [ "when" predicate ] "then" action_list
                                                   (* an event rule: ship_change.* or upkeep.* *)
            | example ;
statement   = modify | note
            | "require" predicate "else" STRING { "kind" STRING | "field" expr }
            | <finding | builtin | counts_as | component_modifier | action | action_modifier, as after "declare"> ;
example     = "example" STRING [ "(" int { "," int } ")" ] "{" { ( given | expect ) [ ";" ] } "}" ;
            (* the numbers are the values of the keyword's parameters, in order *)
given       = "given" ( ( "category" | "hull_class" | "faction" | "location" | "craftsmanship" | "type" ) STRING
            | "variable" int | "house_rules" | "in" STRING | "toggle" STRING ( "on" | "off" )
            | "part" STRING { "count" int | "at" STRING }
            | "pool" STRING int | "status" STRING | "crew_rating" int | "dice" STRING int
            | "apply" ( effect | <apply_status> | <clear_status> | <roll_on> | <require_test> ) | "tick" ) ;
expect      = "expect" ( "stat" "(" STRING ")" int
            | "modify" target ( int | [ "+" | "-" ] DICE [ ( "+" | "-" ) INT ] ) [ "for" receiver ]
            | "finding" [ STRING ] | "no" "finding" | "builtin" STRING [ "count" int ]
            | "event" ( "lose" | "restore" ) [ pool ] int | "pool" STRING int
            | "status" STRING | "no" "status" STRING | "fired" | "not" "fired" ) ;

(* --- names other rules may use, and the options of a specialisation --- *)
register    = "register" reg_kind "{" { STRING [ "as" STRING ] [ "default" ( "on" | "off" ) ]
              [ "reset" ( "round" | "never" ) ] [ "," | ";" ] } "}" ;
reg_kind    = "skill" | "ship_action" | "objective" | "circumstance" | "toggle" | "table" | "weapon_type"
            | "loss_cause" | "role" | "counter" | "status" ;      (* `reset`: counters only *)
spec_list   = "spec_list" STRING [ "open" ] "{" { STRING [ "," ] } "}" ;
            (* `open`: a player may also write one in. Lists of one name in several files are joined *)

(* --- activation predicate: boolean over whitelisted facts --- *)
predicate   = orExpr ;
orExpr      = andExpr { "or" andExpr } ;
andExpr     = notExpr { "and" notExpr } ;
notExpr     = [ "not" ] comparison ;
comparison  = atom [ ( "==" | "!=" | ">=" | "<=" | ">" | "<" ) value ] ;
atom        = "(" predicate ")" | value ;
value       = NUMBER | STRING | DICE | BOOL | call | path ;
path        = IDENT [ "." IDENT ] ;               (* scoped fact (Stage 2): target.tb, weapon.pen;
                                                     unscoped = the attacker scope *)
call        = path "(" [ expr { "," expr } ] ")" ;  (* scoped fn: opposing_weapon.has_quality("Force") *)

(* --- action (dsl 3): three PRIMITIVES + the retained rich verbs.
       The v1 thin-sugar verbs (add_die, keep_highest, add_hits, fail,
       prevent_parry, cannot_parry, detonate, reduce_unnatural_toughness) were
       REMOVED — tools/migrate-dsl.mjs rewrites old text to the primitives. --- *)
action      = "add" "modifier" STRING "=" expr
            | "set" "modifier" STRING "=" expr
            | "cancel" "modifier" STRING
            | "set" IDENT ( "+=" | "=" ) expr       (* PRIMITIVE: write a REGISTERED SLOT (pen,
                                                       jam_threshold, scatter, damage_type,
                                                       extra_dice, extra_hits, rf_threshold,
                                                       unnatural_toughness_reduction,
                                                       effective_psy_rating, phenomena_roll,
                                                       perils_roll, rider_dice);
                                                       compiler validates name + mode *)
            | "flag" IDENT                          (* PRIMITIVE: raise a REGISTERED FLAG (no_parry,
                                                       cannot_parry, detonate, attack_failed,
                                                       keep_highest, phenomena, no_phenomena,
                                                       reroll_phenomena) *)
            | "declare" declaration                 (* PRIMITIVE: structured record the engine resolves *)
            (* --- retained rich verbs (ergonomic surface over the primitives) --- *)
            | "multiply_hits" expr
            | "floor_die" expr                      (* raise any die below N to N (Proven) *)
            | "cap_die" expr                        (* cap any die above N at N (Primitive) *)
            | "emit" STRING [ "," STRING ]          (* = declare event *)
            | "suppress" STRING                     (* skip another rule by name this run — RUNTIME
                                                       conditional override (Overheats → Jam);
                                                       `replaces` is the static cross-layer form *)
            | "corrode" expr                        (* = declare armour_damage (Corrosive) *)
            | "bump_quality" STRING "by" expr       (* raise an existing quality's rating *)
            | "add_quality" STRING                  (* grant a quality this shot (Maximal → Recharge) *)
            | "roll_on" STRING [ "+" expr ] [ "area" expr ] [ "row" STRING ]
                                                    (* = declare table_roll. `row` names the outcome
                                                       by its text (case-insensitive): no die is
                                                       rolled, and an unknown row is an error. A
                                                       miss's scatter direction is always rolled *)
            | "require_test" STRING expr STRING [ "avoids_hit" ]
                  [ "=>" ( "roll_on" STRING | "apply_status" STRING { "value" expr | "duration" expr | "location" expr } ) ]
                  [ "on_pass" action_list ]         (* what a PASSED test does; see below *)
            | "apply_status" STRING { "value" expr | "duration" expr | "location" expr } [ "," STRING ]
            | "clear_status" STRING                 (* the actor loses the named condition (upkeep.*) *)
            | modify | note                         (* ship_build.MODIFIERS only; never with other actions
                                                       in one branch *)
            | effect | intercept ;

(* --- a typed modifier of a ship --- *)
modify      = "modify" target ( [ "+" | "-" ] ( expr | DICE [ ( "+" | "-" ) INT ] ) | "=" expr )
              { "for" receiver | "per" "degree" | "min" expr | "arc" STRING | "group" STRING | "label" STRING
              | "text" STRING } ;
note        = "note" STRING { "group" STRING | "label" STRING } ;
target      = ( "stat" | "action" | "achievement" | "table" ) "(" STRING ")"
            | ( "test" | "attack" | "loss" ) "(" STRING [ "," STRING ] ")"
            | "incoming" "(" target ")" ;          (* not nested *)
receiver    = "ship" | "crew" | "squadrons" | "role" "(" STRING ")" | ( "allies" | "enemies" ) "(" INT ")"
            | ( "ships" | "other_ships" ) [ "(" INT ")" ] ;

(* --- a ship in play --- *)
effect      = "lose" pool expr [ "cause" STRING ]
            | "restore" pool expr
            | "component" selector ( "becomes" state | ( "gains" | "loses" ) part_flag )
            | "set" "counter" STRING ( "=" | "+=" ) expr ;
pool        = "integrity" | "population" | "morale" ;
selector    = "chosen" | "this" | "struck" | "random" [ STRING ]
            | "named" "(" STRING ")" | "of_type" "(" STRING ")" ;
state       = "intact" | "unpowered" | "damaged" | "destroyed" ;
part_flag   = "on_fire" | "depressurised" | "disabled" ;
intercept   = "cancel" "change"
            | "reduce" "change" "by" expr [ "min" expr ]
            | "set" "change" "=" expr
            | "replace" "change" "with" ( effect | <apply_status> | <clear_status> | <roll_on> | <require_test> ) ;
            (* An effect raises one record, which the ship kernel applies; the attack,
               test and power flows do not read it. A wrong pool, state, flag or
               selector is a load-time error, and so is an effect of this list in a rule at a
               checkpoint no ship in play meets (any but ship_change.* and upkeep.*). An intercept acts on the change in hand:
               it is legal only in a rule `on ship_change.BEFORE`, in the rule's own
               `then` list (not in an on_pass list), and a load-time error elsewhere. *)

declaration = "test" <require_test body> | "status" <apply_status body>
            | "table_roll" <roll_on body> | "armour_damage" expr
            | "damage" expr [ "," STRING ]          (* direct damage vs the actor (upkeep ticks —
                                                       On Fire's 1d10/round); reason optional *)
            | "smoke" expr [ "duration" expr ]      (* smokescreen: radius (metres) + optional
                                                       lifetime in rounds (Smoke — 1d10 + 10) *)
            | "scatter_hit" expr                    (* THIS HIT lands off-target by <expr> metres,
                                                       clamped at 0, with a Scatter Diagram
                                                       direction (Indirect: 1d10 - bs_bonus) *)
            | "event" STRING [ "," STRING ] ;
(* require_test's on-fail follow-up also accepts `=> damage <expr>` — the dice
   roll happens ONLY on a failed test (Toxified's end-of-turn 1d10).
   `avoids_hit` (ON_HIT): a PASSED test negates the hit entirely — its wounds
   are voided and the hit is marked avoided (Spray's Agility test; any future
   dodge-like effect).
   `on_pass` comes last. Its list runs to the end of the clause, so put any other
   action before the require_test, or in its own `then`. The list is checked at load
   like the rest of the rule; `modify` and `note` are refused in it. The declared test
   carries it as `onPass` (default []), for the caller to run: the kernel (a ship in
   play) runs it, the attack flows and the upkeep tick do not. *)

(* --- arithmetic expression (action values) --- *)
expr        = addExpr ;
addExpr     = mulExpr { ( "+" | "-" ) mulExpr } ;
mulExpr     = unary { ( "*" | "/" ) unary } ;    (* "/" is integer division rounding UP —
                                                    the DH2 global rule (p.18); use floor()
                                                    for round-down, half(n) = ceil(n/2) *)
unary       = "-" unary | factor ;
factor      = "(" expr ")" | value ;
```

### Tokens
- `IDENT` — `[A-Za-z_][A-Za-z0-9_]*`
- `NUMBER` — non-negative integer (negatives come from unary `-`)
- `DICE` — `INT "d" INT`, e.g. `1d10`, at most 100 dice of at most 1000 sides (rolled at apply time via the injected RNG)
- `STRING` — `"..."` or `'...'`, with `\` escapes
- `BOOL` — `true` | `false`
- operators `== != >= <= += => > < = + - * /`; punctuation `{ } ( ) , ; : .`
  (`.` joins scoped fact paths and pipeline-qualified checkpoints)
- comments: `// ...` or `# ...` to end of line

## Checkpoints (`on`)
`MODIFIERS`, `POST_ROLL`, `ON_MISS`, `HIT_COUNT_MULT`, `HIT_COUNT_BONUS`,
`PENETRATION`, `DAMAGE_POOL`, `DIE_ADJUST`, `DAMAGE_MODS`, `ON_HIT`, `PARRY`,
`POST_PARRY`, `EVASION` (validated by the compiler against `lib/pipeline.mjs`).

**Pipelines:** the ids above are the default **`attack`** pipeline (unqualified).
Other pipelines use qualified ids:
- **`test.MODIFIERS`**, **`test.POST_ROLL`** (Phase 3) — the generic
  characteristic/skill-test pipeline behind `/api/test`; gate rules on `test_name`.
- **`upkeep.ROUND_START`** — the start of a round for ships in play; the tick of a character encounter below has no
  such phase. The tick of a **ship encounter** (a version 2 document) is one whole round, in which every ship's turn
  passes. Each step takes every ship in turn, in the order of the document:
  1. `upkeep.ROUND_END` rules;
  2. `upkeep.TURN_END` rules;
  3. the countdown: durations and `decay` as below, and counters registered `reset round` back to 0. A status applied
     (or applied again) during the tick does not count down until the next;
  4. the next round begins: `upkeep.ROUND_START` rules;
  5. `upkeep.TURN_START` rules.

  A ship's rules at one checkpoint all see it as they found it; what they raise is then applied in order.
  A `duration` in words (`apply_status "Ablaze" duration "until extinguished"`) never counts down on a ship: the status
  stays until `clear_status`. A number in quotes, and any `value` that is no number, is a `bad_amount` finding and the
  status is not applied. Each ship may add 200 events at one checkpoint and the tick 5,000 in all; a tick that reaches
  the total stops there (no later step, countdown or round) with an `event_limit` finding of `scope: "tick"`.
- **`upkeep.TURN_START`**, **`upkeep.TURN_END`**, **`upkeep.ROUND_END`**
  (Phase 4) — per-actor ticks against the EncounterState (`/api/encounter/tick`).
  Rules read the actor's conditions and `declare damage …` / `require_test … =>
  damage …`; the ENGINE owns duration decrement/expiry, `decay: N` severity
  reduction (Haywire Field), and the Recharge cooldown clear at TURN_END.
  `clear_status "Name"` removes every condition of that name (whole name; case,
  spaces, `-` and `_` ignored) before the declared tests are rolled, and reports a
  `cleared` event when there was one.

- **`power.MODIFIERS`**, **`power.POST_ROLL`**, **`power.PHENOMENA`**,
  **`power.PERILS`**, **`power.EFFECT`** (Phase 6) — the Focus Power flow behind
  `/api/power` (DH2 p.194–198). The ENGINE owns psy strength and the push
  penalty, the class push caps, the d100 + doubles test, the opposed resist
  (run through `test.*` as "Psychic Powers"), the Table 6–2 → 6–3 chain and the
  attack-mode hit counts; rules read `psyker_class`, `push`/`is_pushing`,
  `is_doubles`, `phenomena`, `phenomena_roll`, `opposed_won`, `is_power("…")`
  and steer with `set phenomena_roll += …`, `set perils_roll += …`,
  `set effective_psy_rating += …`, `set rider_dice += …`, `flag phenomena`,
  `flag no_phenomena`, `flag reroll_phenomena`.

- **`ship_build.BASE`**, **`ship_build.COMPONENTS`**, **`ship_build.DERIVED`**, **`ship_build.MODIFIERS`**,
  **`ship_build.VALIDATE`** — an RT voidship's stat line, modifier list and checks
  (`lib/ship-build.mjs` → `buildShip(registry, ship)`; no dice). BASE runs once (base values every vessel has);
  COMPONENTS runs once per part with the `component` scope bound (`component.working`, `component.craftsmanship` ("Poor"/"Common"/"Good"/"Best"),
  `component.variable`, `component.has_variable`, `component.location`) and only the rules whose `meta { ref "…" }`
  the part carries (plus rules with no ref). `set <stat> += n` contributes; `set <stat> = n` provides a value, and
  the highest provided wins. The engine folds two lines: **nominal** (every part) and **current** (only working parts),
  so stat rules need not gate on `component.working`. DERIVED runs on each folded line: `set <stat> = …` overwrites,
  `stat("…")` / `has_stat("…")` read it; `ship.house_rules`, `ship.has_hull`, `ship.hull_class` describe the ship.
  Stat slots: `speed`, `manoeuvrability`, `detection`, `armour`, `shields`, `turrets`, `integrity`, `morale`,
  `population`. Conditional effects gate on `has_circumstance("…")` (from `ship.circumstances`; the voidship `situation()` was renamed 2026-12-21). Rule kinds `component`,
  `hull` and `ship` are labels for these.
  **`ship_build.MODIFIERS`** runs once per modifier source (`ship.modifierSources`): `declare modifier "target" n
  [core "stat"] [set n] [text "…"]` builds the ship's modifier list (`shipModifiers`; a `component.first_only` source
  is one entry with its whole text). **Typed entries** (2026-12-29): `modify <target> <value> [for <receiver>]
  [per degree] [min n] [arc "…"] [group "…"] [label "…"] [text "…"]` names what it changes with a typed target —
  `stat("…")`, `test("Skill"[, "Spec"])`, `action("id")`, `attack("bs"[, "Weapon type"])`, `achievement("Type")`,
  `loss("morale"[, "cause"])`, `table("id")`, `incoming(<target>)` — checked at compile time against fixed lists and
  the top-level `register <kind> { "id" [as "Label"] [default on|off] }` declarations (kinds: skill, ship_action,
  objective, circumstance, toggle, table, weapon_type, loss_cause, role, and for ships in play counter and status; a
  counter may add `reset round | never`, default never). `/api/ship`, `/api/encounter/*` and `/api/rules/validate` refuse a
  counter name (`set counter`, `counter()`) that is not declared. Other names are checked once the rule set declares any of
  their kind: a status (`apply_status`, `clear_status`, a table row's `=> "Status"`, `has_condition()`, which also knows
  "Crippled" and "Fire Aboard"), the `cause` of a `lose` (`register loss_cause`), the skill of a `require_test` or of an action's
  `test` (`register skill`), and the table of a `roll_on` (the set's `roll_table`s). What `change.to` or `change.cause` is
  compared with is not checked. The name in a typed modifier's `status("…")` condition is
  always checked, also when no status is declared. Receivers: `for crew | role("id") |
  squadrons | allies(n) | enemies(n) | ships[(n)] | other_ships[(n)]` (default: the ship; `ships` = every ship, this one
  too, `other_ships` = every other ship; no range = the whole system). `undamaged("bridge")` is a play condition too: read from the ship's state, no switch. In a branch holding only `modify` / `note "…"`, the play
  conditions `aboard`, `in("circumstance")` and `toggle("id")` are lifted out of `when` and STORED on the entry
  (`typed.when`: `{is}`, `{in}`, `{toggle}`, `{all}`, `{any}`, `{not}`), never tested at build time; they may only
  be joined to build-time facts with `and`. So are the conditions on a ship in play, whose numbers are plain numbers:

  | condition | stored as | true when |
  |---|---|---|
  | `status("Crippled")` | `{ status: "Crippled" }` | the ship has that status or condition, as `has_condition` finds it (`register status`) |
  | `below("morale", 70)` | `{ below: "morale", n: 70 }` | the pool's current value is 70 or less |
  | `counter("hits") >= 2` (any comparison, the counter on the left) | `{ counter: "hits", op: ">=", n: 2 }` | the counter compares so (`register counter`; 0 when unset) |
  | `arc("prow")` (prow, port, starboard, aft) | `{ arc: "prow" }` | the other ship is in that arc of this one |
  | `within(5)` | `{ within: 5 }` | the other ship is 5 void units away or less |

  `status()`, `arc()` and `within()` belong to the condition of a `modify`, which is stored and asked later. An event rule
  (`ship_change.*`, `upkeep.*`) asks at once, with `has_condition("…")`, `relation.arc` and `relation.range`; there the three
  are an "Unknown function" error that says so.

  When the state of play does not hold the answer (no relation to another ship, say), the condition is neither true nor
  false and the entry is reported as undecided: never counted, and never taken as met. Each list item carries `typed: { target, for, when?, dice?, per? }`,
  `active` (true | false | null for the ship as built) and the older display fields. `evalCondition(cond, state)`
  and `selectModifiers(modifiers, query, state)` (`lib/ship-build.mjs`) pick the entries that apply to one roll.
  **Keyword blocks** (2026-12-29): `keyword "Name" [(n [= default], …)] [for hull|component|ship] { … }` is one
  parameterised definition that expands to ordinary rules bound to its ref (`meta { ref }`, default `kw:<slug>`):
  `modify`/`note` (MODIFIERS; a plain `modify stat("x") ±n | = n` also writes the stat line at COMPONENTS),
  `builtin | counts_as | component_modifier | action | action_modifier` (HULL, as after `declare`), and
  `require <predicate> else "message" [kind "…"] [field <expr>]` (VALIDATE; `slot("prow,dorsal")`,
  `hull_at_least("cruiser")`, `hull_at_most("frigate")` check their names at compile time). Parameters come from
  the carrier (`part.params[ref]`). A play condition of a `modify` takes plain numbers only: `within(n)` and
  `counter("hits") >= n` with a parameter are compile errors. **Event rules**, for a ship in play:
  `on <checkpoint> [priority INT] [when <predicate>] then <action list>`, each a rule of its own named
  `"<Name> (keyword event <n>)"`, at `ship_change.BEFORE`, `ship_change.AFTER`, `upkeep.TURN_START`, `upkeep.TURN_END`,
  `upkeep.ROUND_START` or `upkeep.ROUND_END`. It binds to whatever carries the keyword, as any rule with a ref does (once for
  each working part; `meta { always }`: working or not), `component this` is that part, and a parameter is a value in
  its conditions and actions, a test's `on_pass` list included; a carrier that gives none, with no default, skips the rule (a
  `keyword_parameter` finding). Its list ends at the block's next `on`, `when`, `meta` or `example`; no `;` goes before any
  other statement, because an action would have to follow. `example "label" [(args)] { given … expect … }` blocks are tests the definition
  carries, run by `runKeywordExamples(sources[, { system }])` (`lib/keyword-examples.mjs`). One that gives or expects something **in
  play** also runs through the ship kernel, as a one-ship scenario under the same checks and limits:

  | in an example | meaning |
  |---|---|
  | `given pool "morale" 75` | the pool starts there; otherwise full: at the maximum the rules give it, or 100, with no maximum, where they give none (the hull has 100 integrity) |
  | `given status "Crippled"` | the ship has the status from the start |
  | `given crew_rating 40` | the rating of the crew's seat, which a `require_test` is made on as it is; otherwise the ship's Crew Rating, which is 0 before modifiers |
  | `given apply lose morale 3` | an effect: `lose`, `restore`, `component`, `set counter`, `apply_status`, `clear_status`, `roll_on` or `require_test`. Several are applied in order |
  | `given tick` | one round passes, as `/api/encounter/tick` has it: ROUND_END, TURN_END, the countdown of statuses and counters, ROUND_START, TURN_START. It stands in the written order with `given apply` |
  | `given dice "apply" 4` | the face of the next die with that label; given again, of the one after it, whatever step rolls it. Dice in a `given apply` are labelled `apply`; for the others see *Labels of dice* |
  | `expect event lose [morale] 2` | an event (`lose` or `restore`) of that amount, after modifiers and rules; several must come in that order |
  | `expect pool "morale" 72` | what the pool holds at the end |
  | `expect status "Shaken"`, `expect no status "Shaken"` | at the end |
  | `expect fired`, `expect not fired` | whether any event rule of this keyword ran; one at `upkeep` can only with a `given tick` |

  The keyword is on one part, named after it: `given apply component named("<keyword>") becomes damaged` breaks it.
  `given pool`, `status` and `crew_rating` are how the ship starts, and go before the first `given apply` or `given tick`.
  A parameter of the keyword cannot be used in `given apply`; write the number. `stat`, `modify`, `builtin` and
  `no finding` still look at the ship as built, `finding` at both. An example fails when a forced die is left over, a
  modifier of the keyword that an effect asks about waits on `within()` or `arc()` (the ship is alone, and no clause gives
  a distance or an arc: use a scenario), the kernel reports a finding the example does not expect (what the ship as built is found to lack is for `finding` and `no finding` alone), the example gives no
  value for a parameter the keyword needs, or an expectation cannot be checked (an unknown pool or status, `fired` on a
  keyword with no event rule that could run, `no status` when no status is registered). The effects of `given apply` are
  checked when the rules are loaded, as a rule's are: a misspelt pool or an undeclared counter is an error there.
  **`ship_build.VALIDATE`** runs the checks: rules bound by ref once per part, then
  unbound rules once — `declare finding "kind" <message> [value <expr>] [expected <expr>] [field <expr>]
  [source "citation"]` (`shipFindings`). `buildShip(…, { conditional: true })` lets a `has_circumstance("…")` branch run
  even when the circumstance is not in force and keeps its contributions as `conditional` (listed, never counted);
  `POST /api/ship` runs it all through `dispatch`. Ship
  facts: `ship.category` (T…GC, U), `ship.hull_name`, `ship.hull_record`, `ship.has_capacity`,
  `ship.capacity_printed`; component facts `component.in_weapon_slot`, `component.is_hull`, `component.first_only`;
  functions `weapons_at`, `capacity_at`, `has_role`, `extras_count`, `extras_named`, `join`, `hull_name_has`.
  Space / Power totals are the engine's sums (`shipTotals`); the tally and the Power adjustments follow the
  system policy (`POLICIES.rt1.ship`, `lib/policies.mjs`; the `system` fact names the policy in force).
  **Modifier clauses (GM 2026-12-21):** `declare modifier` may also carry `group "…"`, `arc "prow|port|starboard|aft"`,
  `min <expr>`, `action "…"`, `gate "circumstance"`, `toggle "label"`, `trigger "…"`, `receivers "…"`,
  `range <expr>`, `duration <expr>`, `component "type"`, `against` and `shown`; they travel on the entry. Entries with
  action, gate, toggle, trigger, receivers, component, against or shown are situational (listed, not tallied); an
  arc-only stat totals under `<core>_<arc>`. `moraleDamage(base, mods)` applies Morale damage modifiers:
  `max(base + Σ delta, min(base, highest min))`.
  **Component states:** `component.state` (the RT Core ladder: intact, unpowered, damaged, destroyed),
  `component.disabled` (set, or automatic while unpowered / damaged / destroyed), `component.depressurised`,
  `component.on_fire`; `component.working` = not disabled. **Ship conditions** (whole-ship states):
  `has_condition("Crippled")`, `has_condition("Fire Aboard")` / `ship.fire_aboard` (any part on fire, or set on a
  ship using the simplified rules, `ship.simplified_rules`). **Origin tags** are flat (`part.originTags`):
  `has_origin("Imperium")`, `parts_with_origin("Imperium", "weapon")`, `parts_without_origin(["weapon"|"other"])` (tagged parts sharing none
  of `ship.allowedOrigins`); `ship.faction`; keywords: `has_keyword("…")`, `keyword_count("Klan")`; `parts_named("Main Cargo Hold", "working")`, `parts_raising("armour")`.

- **`ship_change.BEFORE`**, **`ship_change.AFTER`** — one change to a ship in play: a pool lost or restored, a
  component's state or flag, a status, a counter. A BEFORE rule may intercept it (`cancel change`, `reduce change by n [min n]`,
  `set change = n`, `replace change with …`); an AFTER rule raises further effects. Within one `then` list, `set change`
  acts before every `reduce change`, whatever order they are written in; to reduce first, use two rules with priorities.
  Scope `change`: `change.kind`, `change.pool`, `change.amount`, `change.cause`, `change.to` (the component's new
  state, the flag it gains, as in `change.to == "depressurised"`, or the name of the status or counter: `change.kind == "counter" and change.to == "hits"`), `change.flag`, `change.gained` (true when the flag is raised, false when
  it is cleared and for any other change), and `change.is("lose" | "restore" | "component" | "status" | <pool>)`.
  Scope `component`, in a rule bound to a component (`meta { ref "…" }`): that component; the rule runs once for each
  component of the ship that carries the ref and works (`meta { always }`: works or not). A ref that only a source of the
  ship's modifier list carries binds too, once: always for a source of the ship itself, with its component for a component's.
  A selector picks one component, never the hull: `random` rolls over the working ones, `named` and `of_type` take the first
  whose whole name or type matches (case-blind), `this` is the component the rule is bound to. None: a finding, no change.
  Scope `source`: the other ship, with every `ship` fact (`source.faction`). Scope `relation`: `relation.range` (void
  units), `relation.arc`, `relation.facing`; each is null when it is not known. `relation.range <= 5` counts null as
  0 and is then true; `relation.range >= 1 and relation.range <= 5` is false.
  A status gained is also a condition of the ship (`has_condition("Shaken")`), in play and when its stats are derived
  again, where `condition_severity("Shaken")` reads its severity. Applied a second time it takes the later values and is not gained anew: no AFTER rule runs. `roll_on` applies
  the rolled row's statuses and `then` list; `require_test` rolls against the crew (or the seat chosen), then applies its
  follow-up or its `on_pass` list. Those lists read the `change` and `component` scopes of the rule that led to them.
  `=> damage` and `avoids_hit` have no meaning for a ship: they are reported, not applied.
  A rule at `ship_change.*` or `upkeep.ROUND_START`, and any event rule of a keyword, may hold only the effects (`lose`,
  `restore`, `component …`, `set counter`, `apply_status`, `clear_status`, `roll_on`, `require_test`), `emit`, `declare finding`,
  `suppress` and, at BEFORE, the intercepts: any other verb is a load-time error (`declare damage 3`: write
  `lose integrity 3`). The other `upkeep.*` checkpoints and `roll_table` rows are a character's too, so there such a verb loads,
  and a ship that meets it reports an `unsupported_action` finding and does nothing.
  **Findings** of `/api/encounter/apply` and `tick`, and of a scenario's steps, also hold what the derivation of each ship found
  as it now stands, marked `from: "derived"` with the ship's key as `actor`: a keyword parameter nobody gave
  (`keyword_parameter`), a failed check, or a part whose `modify` rules do not count because no entry of `modifierSources`
  carries its ref (`modifier_source_missing`).
  **Work:** one request may consider 1,000,000 rules, typed modifiers, log entries, findings and raised effects together
  (`MAX_RUN_WORK`), and so may all the steps of a scenario. Then it stops, with a `work_limit` finding; a change whose BEFORE
  rules were cut short is not applied, and its event is marked `stopped`. Rules that derive a ship count, and so does a rule
  left out because its part gives no value for a parameter. A ship whose derivation is cut short keeps its pools;
  `/api/encounter/new` and `set` refuse such a request.
  Functions on the ship itself: `pool("morale")`, `below("morale", 70)` (70 or less), `counter("name")`, and
  `crossed_below("morale", 70)` / `crossed_above("morale", 70)`, true only when this change moved the pool across 70.

```
ship "Thin Walls" { on ship_change.AFTER when change.is("lose") and change.is("integrity") then lose population 1 cause "breach" }
ship "Stout Hearts" { on ship_change.BEFORE when change.is("morale") and change.cause == "fire" then reduce change by 1 min 1 }
keyword "Padded" (n) { modify stat("armour") +1  on ship_change.BEFORE when change.is("integrity") then reduce change by n min 1 }
```

**Labels of dice.** A forced die (`given dice "<label>" n`, a scenario's `dice`, `forcedRolls`) is named by its label:

| the die | its label |
|---|---|
| in an effect sent as text, or in `given apply` | `apply` |
| in an action of a rule | the rule's name: `Embers`; in a keyword, `Fire Drill (keyword event 1)` |
| `chance(n)` | `chance` |
| a `require_test` | `test:<skill>`: `test:Command` |
| in the `on_pass` list of a test | `on_pass:<skill>` |
| a `roll_on` | the table's name |
| in the `then` list of a table's row | `table:<table's name>` |
| `component random` | `component:random` |
| the die a `modify` carries | `modifier:<what is modified>`: `modifier:morale`, `modifier:Command` |

**A keyword from end to end**: a modifier, two event rules, a parameter, and its own tests. It runs as it stands
(`runKeywordExamples([text])`; a test of the engine does so).

```
// worked keyword
register status { "Shaken" }
register loss_cause { "fire" }
ship "Full Pools" { on ship_build.BASE then set morale = 100; set population = 100 }

keyword "Fire Drill" (n = 1) {
  meta { ref "invented:fire-drill" }
  modify loss("morale", "fire") -2 min 1
  on ship_change.BEFORE when change.is("component") and change.to == "on_fire" and chance(50) then cancel change
  on ship_change.AFTER when crossed_below("morale", 50) then apply_status "Shaken" duration 2; lose population n

  example "fire frightens the crew less" {
    given apply lose morale 5 cause "fire"
    expect event lose morale 3  expect pool "morale" 97  expect not fired
  }
  example "the drill puts the fire out" {
    given dice "chance" 50  given apply component named("Fire Drill") gains on_fire
    expect fired
  }
  example "nerves break" (3) {
    given pool "morale" 52  given apply lose morale 4
    expect status "Shaken"  expect pool "population" 97
  }
}
```

Planned per ROADMAP.md: `ship_attack.*`.

## Vocabulary (`when` / expressions)
Facts and functions are exposed to the interpreter over a whitelist. **The
authoritative, always-current list lives in `lib/dsl/docs.mjs`, served at
`/api/dsl-docs` and rendered on the Rules page.** Highlights:

- weapon/actor: `is_melee`, `is_ranged`, `pen`, `sb`, `tb`, `bs_bonus`, `ws_bonus`
- test/outcome: `roll`, `dos`, `dof`, `success`; generic-test tag: `test_name`
- action context: `action`, `action_type`, `is_attack`, `aim`, `half_aim`,
  `full_aim`, `range`, `location`, `damage_type`, `hit_index`
- mechanic: `jam_threshold`, `craftsmanship`
- per-hit outcome: `damage_dealt`, `wounds`
- target scope: `target.sb`, `target.tb`, `target.armour`,
  `target.unnatural_toughness`, `target.has_trait("…")`, `target.trait_level(…)`
- combat state: `dual_wielding`, `firing_offhand`, `firing_both`
- parry (opposing_weapon scope): `opposing_weapon.present`,
  `opposing_weapon.has_quality("…")` (the parried attacking weapon — Power Field)
- psyker (power.* pipeline): `psy_rating`, `is_psyker`, `effective_psy_rating`,
  `push`, `is_pushing`, `psyker_class`, `sustained`, `power_name`, `is_doubles`,
  `phenomena`, `phenomena_roll`, `perils_roll`, `opposed_won`, `opposed_dos`
- functions: `has_quality`, `has_talent`, `has_trait`, `has_condition`,
  `has_circumstance`, `circumstance_severity`, `configuration`, `is_power`,
  `is_action`, `is_reaction`, `action_subtype`, `quality_level`, `trait_level`,
  `condition_severity`, `condition_duration`, `condition_location`, `tens`,
  `is_natural`, `chance`, `ceil`, `floor`, `half`; for a ship in play `pool`, `below`,
  `crossed_below`, `crossed_above`, `counter`, `change.is`
  (dsl 3 removed the prefixed aliases `target_*`/`opposing_*` and the
  `has_status`/`firing_mode` aliases — use the scoped/canonical forms)

**`chance(n)` rolls a die.** It rolls a d100 with the engine RNG and is true when
the roll is `n` or less; the die shows in the roll trace with the label `chance`.
A `ship_build.*` rule may not roll: a ship is derived again on every call and must come
out the same. `chance` or a dice literal there is a load-time error; only the value of
a `modify` may be a die, which the entry carries and play rolls.
Every evaluation rolls again, and `and` / `or` skip the roll when their left side
already decides:

```
mechanic "Odds" { on MODIFIERS when is_melee and chance(25) then add modifier "lucky" = 5 }
```

**Call arity is enforced at compile time.** Every function declares its
parameters in `lib/dsl/vocabulary.mjs` (`FUNCTION_DEFS[].params`); the compiler
rejects a call with too few or too many arguments when the rule file loads,
rather than letting it evaluate to `undefined` (and then `NaN`) mid-combat:

```
set pen += quality_level("Razor Sharp")
// Function 'quality_level()' expects 2 arguments, got 1 in rule "Razor Sharp"
//   (signature: quality_level("Name", default))
```

A `[, arg]` in a documented signature marks an OPTIONAL argument —
`condition_severity("Name"[, default])`, `condition_duration`,
`circumstance_severity`: their omitted `default` is a well-defined 0. The
`default` of `quality_level`/`trait_level` is REQUIRED, because omitting it
returns `undefined`.

## Examples

```
// Tier-1 talent, two independently-activated branches.
talent "Ambidextrous" tier 1 {
  on MODIFIERS
  priority 100                       // run after penalty injectors
  when has_talent("Ambidextrous") and firing_offhand and not dual_wielding
    then cancel modifier "off_hand"
  when has_talent("Ambidextrous") and has_talent("Two-Weapon Wielder") and dual_wielding
    then set modifier "two_weapon" = -10
}

// Stepped effect: one die at DoS>=3, a second only at DoS>=5.
quality "Accurate" {
  on DAMAGE_MODS
  when has_quality("Accurate") and dos >= 3 then add modifier "accurate" = 1d10
  when has_quality("Accurate") and dos >= 5 then add modifier "accurate x 2" = 1d10
}

// An active Condition (was `status`): aiming adds the to-hit bonus.
condition "Full Aim" {
  on MODIFIERS  when has_condition("Full Aim")  then add modifier "aim" = 20
}

// A per-character Configuration toggle that rewrites the profile this shot.
configuration "Maximal" {
  on DAMAGE_MODS  when has_quality("Maximal") and configuration("Maximal")
  then add modifier "maximal" = 1d10; bump_quality "Blast" by 2
}

// On-hit Condition with structured variables (severity + hit location).
quality "Crippling" {
  on ON_HIT  when has_quality("Crippling") and wounds > 0
  then apply_status "Crippled" value quality_level("Crippling", 1) location location, "inflicted a wound"
}

// On-hit test that, on failure, rolls on a table.
quality "Hallucinogenic" {
  on ON_HIT  when has_quality("Hallucinogenic")
  then require_test "Toughness" (-10 * quality_level("Hallucinogenic", 1)) "delusion" => roll_on "Hallucinogenic Effects"
}

// A roll table (invoked by roll_on); rows may apply statuses.
roll_table "Hallucinogenic Effects" {
  die 1d10
  1: "Bugs! He claws at imaginary insects." => "Prone", "Stunned"
  8: "Berserk rage — he attacks the nearest foe." => "Frenzied"
}

// An action declaration — the Actions taxonomy, compiled once at load.
action "Standard Attack" { type Half attack }
action "Parry"           { type Reaction }

// An action with a body (type Extended needs a package with system "rt1" or "rt2",
// except in rules sent to /api/ship, where rt1 is the default).
action "Invented Drill" {
  type Extended  input component
  test "Tech-Use" -10
  success then emit "Done", "The component works again."
  failure then emit "Delayed"
}
```
