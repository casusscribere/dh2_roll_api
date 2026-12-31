# DH2 Roll API

Minimalist API + HTML front-end for Dark Heresy 2e d100 tests and weapon damage resolution. Mechanics ported from the `dark-heresy-3rd-edition` Foundry VTT system (`module/rolls/*.mjs`, `module/rules/*.mjs`); weapon profiles sourced from `codified-systems/dark_heresy_2e/data/weapons.json` (144 parseable profiles, DH2 core).

## Run

```
npm install
npm start          # Express dev server → http://localhost:3210
npm test           # 1406 tests (engine + pipeline + DSL + docs + rules content + character schema v3/adapters + Foundry actor mapper + phase0–5 suites + fire modes + ammo + name normalization + dependencies + campaign roster + crit table + weapon data + HTTP endpoints + prose + script coverage)
npm run build:static   # bundle a server-free build → ./docs (for GitHub Pages)
npm run serve:static   # preview ./docs as Pages would → http://localhost:8080 (no API)
npm run build:engine-lib # bundle the engine as a host-agnostic library → ./dist (vendored by rogue-trader-2e)
```

> **Foundry integration (OD-1, 2026-08-25):** this repo no longer ships or deploys a
> Foundry module. The former `foundry/dh2-roll-vm` walking skeleton and its
> `build:foundry` / `export:packs` / `deploy:foundry` chain are retired (git history
> is the undo). The engine reaches Foundry solely as the **vendored library bundle**
> inside the `rogue-trader-2e` system (`dist/dh2-engine.mjs` → its
> `module/vendor/dh2-engine.mjs`, hash-guarded there against staleness).

Every build writes to a default path inside the repo, and each of those roots can
be redirected with an environment variable (the same convention as `CORPUS_DIR`)
— useful for building into a scratch directory, and what the
script coverage suite uses to keep real builds off the working tree:

| var | overrides | default |
|---|---|---|
| `DH2_DOCS_DIR` | `build:static` output, `serve:static` document root | `docs/` |
| `DH2_DIST_DIR` | `build:engine-lib` output | `dist/` |
| `DH2_CHARGEN_DIR` | `sync-chargen` output | `api/data/chargen/` |
| `CORPUS_DIR` | corpus `sync-chargen` reads | `../../codified-systems/dark_heresy_2e` |

Open http://localhost:3210 for the UI. It has six pages: **Home** (navigation + status), **Power** (the Focus Power roller — see *Psychic powers (Phase 6)* below), **Builder** (character advancement + creation: the CB-3 panel spends XP on aptitude-costed advances straight from the rulebook tables with a full audited ledger (every entry source-noted) and undo, a **GM override door** that adds any talent/trait/skill rank/psy rating with prerequisites ignored at 0 XP — source-marked `manual override` — and the CB-4 creation flow — **integrated into the sheet since 2026-08-27**: the Origin / Characteristics / Wounds-&-Fate / Divination blocks live in the main panel, appear in sequence for a new Acolyte, stay visible AND editable throughout (loaded characters show their creation choices too), and changing an earlier step re-derives everything after it, replaying purchases at current prices with conflicts surfaced; the build validator now also reports creation findings (unselected origin, unresolved choice points, RAW range violations, fate below threshold, Psyker/Untouchable clashes) — walks origin → characteristics (RAW 2d10+25 with home-world keep-high/low dice and one reroll, or manual entry — method recorded in `extensions.builder.wizard`) → wounds/fate incl. the Emperor's Blessing roll → divination → starting-XP spend (elite advances included — buying one applies its **instant changes** as 0-XP ledger grants sourced to the EA, and unlocks its gated talents) → Equip Acolyte (kit-class guidance + the RAW Influence-bonus acquisition allowance) → validation; every step is applied by the engine through the same dispatch routes, so the headless acceptance suite `builder-flow.test.mjs` drives exactly what the page does), **Roll** (d100 test, raw damage, Parry, and a **Full Attack Resolution — Engagement** checklist with attacker / weapon / actions / defender zones, per-side talent toggles, Conditions/Circumstances/Configurations inputs, Evasion/Field reactions, on-hit target tests, and report controls — a **verbose** detail toggle, a **debug** toggle for per-roll die-forcing + reroll, and pause/skip pacing), **Characters** (the campaign roster as a read-only **character sheet modeled on the Foundry acolyte sheet** — its tab set Main/Combat/Gear/Advances/Psychic/Bio and its panels: characteristics table with unnatural + bonus, wounds/fate pools, per-location armour, force field, talent/trait chips, weapon cards; v2-pending sections shown dimmed with their `source.unmapped` notes; deep-links `characters.html?c=<id>` and a "→ load on Roll page" button that pre-selects the preset via `roll.html?preset=<id>`), and **Rules** (click any built-in rule to toggle it on/off; add, edit, validate, toggle, and remove your own DSL rules; an active/inactive summary; the full active DSL; and the DSL reference). Rule toggles and custom rules are stored per-browser (localStorage); rolls apply only the rules toggled active. **Hover cards (ST-2)**: talent/trait/skill chips and Builder advance rows show the rulebook paragraph on hover in local builds (the git-ignored prose overlay), and degrade to citation-only ("Core Rulebook p.128 — text available in local builds") on the public Pages site, per decision D-N.

## Endpoints

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/weapons` | — | weapon profile list |
| GET | `/api/options` | — | actions, range bands, aim modes, hit locations, psyker classes (push caps), psychic attack modes |
| GET | `/api/rules` | — | selectable names by category: `qualities[]`, `talents[]`, `traits[]`, `conditions[]`, `circumstances[]`, `configurations[]`, `actions[]` (`statuses[]` kept as a back-compat alias of `conditions[]`) |
| GET | `/api/dsl-docs` | — | full DSL reference (checkpoints, facts, functions, actions) — rendered on the Rules page |
| GET | `/api/rules/source` | — | raw DSL source by category + per-rule list `{id,name,kind,checkpoint,category}` (for the Active DSL panel and built-in toggles) |
| POST | `/api/rules/validate` | `{rules:"<dsl>", system?}` (`system`: the rule system of a file whose `package` names none; default `dh2`) | `{ok, count, effects[]}` or 400 `{ok:false, message, line, col}` |
| POST | `/api/test` | `{target, modifiers:{any:number}, testName?, talents?, traits?, conditions?, circumstances?, foe?}` | roll, modified target (±60 cap), success, DoS/DoF, pipeline effects (`foe` = the creature the test is about, read by `target.*` rules like Fear). `forcedRolls`, when given, must be an object: `false` is a 400 |
| POST | `/api/power` | `{characteristics:{wp}, target?, power:{name, difficulty, opposed?, noPhenomena?, attackMode?}, psyRating, effectivePsyRating?, psykerClass?, sustained?, modifiers?, unnatural?, talents?, traits?, conditions?, configs?, opposed?:{characteristics:{wp}, psyRating?, talents?…}, forcedRolls?}` | a **Focus Power** test through the `power.*` pipeline (Phase 6): `psy {base, effective, push, class, cap, final}`, `test` (+`doubles`), `opposed {test, won, margin}`, `phenomena {triggered, reason, roll, modifier, text, statuses, rolls}`, `perils`, `hits` (attack modes), `rider` (Force), `declaredDamage`, `effects`, `rollTrace` |
| POST | `/api/config/check` | `{talents?, traits?, characteristics?}` | `{warnings[]}` — RAW prerequisite violations in the configuration (prereqs outside the DSL and unsupplied characteristics are skipped) |
| GET | `/api/characters` | — | the campaign preset roster (id, name + full character document each; human player names are stripped at import) — generated by `npm run import:campaign` |
| GET | `/api/chargen/pack` | — | the prose-stripped chargen data pack (aptitudes, cost tables, homeworlds/backgrounds/roles, talent/skill/trait catalogs; every entry carries `citation {book, page, source}`) — generated by `npm run sync:chargen` |
| GET | `/api/prose` | — | `{available, count, prose}` — the sourcebook-text overlay keyed by `dh2:<type>:<id>`, each `{text, sha256, citation}`. **`available:false` unless the git-ignored overlay is present** (see *Sourcebook text* below) |
| POST | `/api/damage` | `{formula, qualities[], …, customRules?}` | dice detail, modifiers, Righteous Fury + crit effect, total |
| POST | `/api/soak` | `{damage, penetration, armour, toughnessBonus}` | reduction, wounds inflicted |
| POST | `/api/attack` | see below | full resolution (+ rule `log`; `scatter` on a Blast miss) |
| POST | `/api/parry` | `{characteristics:{ws}, weapon:{qualities[]}, customModifier?, customRules?, disabledRules?}` | a Parry (WS) test running PARRY rules (Balanced, Defensive) |
| POST | `/api/resolve` | `{attacker, defender, options:{autoResolveTests}, customRules?, disabledRules?}` | full engagement: attack → Evasion/Field reaction → soak → apply → on-hit target effects |
| POST | `/api/engage` | `{phase:'attack'|'damage'|'evasion'|'onhit', attacker, defender, options, state, …}` | resolve ONE engagement phase (the stepped UI). The client holds `state` and posts it back; re-posting a phase rerolls just it (a Fate Point reroll). Composes to `/api/resolve`. |
| POST | `/api/ship` | `{dsl?:["<dsl>", …] \| dslKey?, ship, system?:"rt1", conditional?}` | an RT voidship through the `ship_build` pipeline: `{dslKey, base, nominal, current, contributions, modifiers, tally, powerAdjustments, totals, findings}`. The caller brings the rules (compiled once, cached by content; later calls pass the returned `dslKey`). `conditional` lists situational effects as uncounted contributions. A modifier item that comes from a part with a `uid` carries that `uid`. 400 for more than 500 `parts` or `modifierSources` (also for `/api/ship/action`). Used by the voidship roster (`tools/voidship_roster/ship_engine.mjs`) |
| POST | `/api/ship/action` | `{dsl?:["<dsl>", …] \| dslKey?, ship, action, inputs?, system?:"rt1"}` | one ship action's procedure (`POLICIES.<system>.ship.actions`, e.g. `"Extended Repairs"`) with the ship's `declare action_modifier` bonuses for it: `{dslKey, …result}`; 400 when the system has no procedure for that action. Rules are sent or keyed as for `/api/ship` |
| POST | `/api/encounter/new` | `{dsl?:["<dsl>", …] \| dslKey?, system?:"rt2", basis?:"campaign"\|"book", ships:{<key>:{name?, build, seats?}}, environment?:{circumstances[]}, relations?:{"a>b":{range?, arc?, facing?}}}` | a **ship encounter** (version 2 document, [ship-encounter.mjs](api/lib/ship-encounter.mjs)): `{dslKey, encounter, generatedUids}`. `build` is a ship as `/api/ship` takes it; `basis` switches its house rules on (`campaign`) or off. Parts without a `uid` get `p1`, `p2`, …, listed in `generatedUids`. A part or a modifier source of a build holds at most 100 `refs`, and a `name`, `uid`, `location` and `ref` of at most 200 characters each; an `index`, if any, is a whole number, 0 or more; a ref listed twice counts once. Ships that take more than the work limit of `apply` to derive are a 400. A ship's tests are made on its Crew Rating as it stands: `build.crewRating` with the modifiers that count now, unless `seats.crew.crew_rating` is given |
| POST | `/api/encounter/apply` | `{encounter, actor, source?, relation?:{distance?, arc?}, effects:["lose morale 3 cause \"fire\"" \| {kind, …}], inputs?:{component?, seatTarget?}, dsl?, forcedRolls?, seed?}` | effects applied to a ship through the kernel, with all they lead to: `{encounter, events, findings, undecided, log, rollTrace, unused}` (`source`: the ship they come from; `relation`: the way to it, over the one the document declares and for this request only; `unused`: forced dice that were never rolled; dice in an effect sent as text are labelled `apply`). At most 200 effects; an encounter holds at most 50 ships. A bad effect or an unknown name is a 400 and nothing is applied; so is a cause, a tested skill or a table that the rules do not declare, once they declare any of that kind. `findings` also holds what the derivation of each ship found, once each, marked `from: "derived"`. A request does at most 1,000,000 units of work (rules considered, also those that derive the ships, log entries, findings, derived ones too); at the limit it stops, with one `work_limit` finding that names it, and answers with what was done so far |
| POST | `/api/encounter/set` | `{encounter, relations?, environment?, actor?, build?, toggles?, seats?, components?, pools?, statuses?, dsl?}` | direct edits for setting a scene up; no rule runs: `{encounter, events, generatedUids?}`. In a map, `null` removes the entry (a component: puts it right); `statuses`, `environment` and `build` replace what was there. The ship is derived again; a pool brought down by a lowered maximum is a `pool_capped` event. A request that reaches the work limit of `apply` is a 400. No encounter route reads the `derived` of the document it is sent: each works it out again |
| POST | `/api/encounter/tick` | ship encounter: `{encounter, source?, dsl?, forcedRolls?, seed?}`; character encounter: `{encounter, phase, actorKey?, customRules?, disabledRules?, forcedRolls?, seed?}` | ship encounter: one whole round, answered as `apply` is: `upkeep.ROUND_END`, `upkeep.TURN_END`, the countdown (durations, counters that reset), `upkeep.ROUND_START`, `upkeep.TURN_START`, each step for every ship; a status applied during the tick starts to count down at the next, and one whose duration is text (`"until extinguished"`) never does. A tick stops at 5,000 events, with an `event_limit` finding of `scope: "tick"`, and at the work limit of `apply`, which holds for the whole tick. An `encounter` that is `null` is a 400. Character encounter: one upkeep phase, `{encounter, events, rollTrace}`. The rules of a ship encounter are found by `encounter.dslKey`; when that is no longer known, send them again as `dsl` to any of these routes |
| POST | `/api/scenario/run` | `{scenario, rules?:["<dsl>", …], detail?:"full"}` | a **scenario** (see *Scenarios* below): `{title, ok, expectations, noExpectations, pathVisits, failures, setup:[…], steps:[{index, ok, failures, events, findings, undecided, unused, rollTrace, encounter?}]}`. `encounter` is on the first step that failed and on the last one run; `detail:"full"` puts it on every step. `rules` go before the scenario's own. A failed scenario is a 200 with `ok:false`; a 400 is no scenario, or ships or rules that do not load. Rules come as text only: no file is read |

### Scenarios

A scenario is a script of ship-encounter steps with dice forced by label and what must come of them
([api/lib/scenario.mjs](api/lib/scenario.mjs); example:
[chain-and-threshold.json](api/test/fixtures/scenarios/chain-and-threshold.json)). Run a directory of them with

```bash
node tools/run-scenarios.mjs <dir> [--rules <file.dsl> …] [--full]
```

which exits 1 when one fails or checks nothing (2 when the call itself is wrong). The `--rules` files go before the
`rules` of each scenario, so a scenario file need hold no rule text. `--full` also prints the encounter after every step, as JSON.

```jsonc
{ "schema": "ship-scenario/1", "title": "…", "cites": ["…"], "system": "rt2", "basis": "campaign", "rules": [],
  "ships": { "a": { "name": "…", "build": { } } },
  "setup": [ { "set": { "actor": "a", "pools": { "morale": 91 } } } ],
  "steps": [
    { "apply": "a", "effects": ["lose integrity 1d5"], "dice": { "apply": 4 },      // also: source, relation, inputs
      "expect": { "events": [{ "kind": "lose", "pool": "integrity", "amount": 4 }], "fired": ["Breach"], "a.pools.morale.cur": 87 } },
    { "tick": true, "expect": { "not_fired": ["Embers"], "round": 2 } } ] }          // also: source, dice
```

- At most 200 steps, the setup included, 20,000 events, 1,000,000 units of work for all the steps together (rules
  considered, log entries, findings), and 1,000,000 objects gone through to look up paths. A step that is refused,
  or that takes the run past one of these limits, ends the run and fails it. A step reports its first 50 failures.
- `dice`: a label with a face never rolled fails the step. The labels are in each result's `rollTrace`; a face above the
  die's range counts as its highest. Dice that are not forced fall the same way in every run.
- `events`: each must match an event, in order, by the fields it gives. `findings`: kinds, each of which must be there; those from
  the derivation of a ship count too.
- `fired`, `not_fired`: a rule's name, its id or `package/rule-id`; a name no `ship_change` or `upkeep` rule has fails.
- Any other key is a path into the encounter, from a ship's key or a field of the document (`round`, `a.statuses.length`),
  and its value is compared whole. A path that is not there fails. An empty list is refused: it would check nothing.
- One `expect` holds at most 200 entries in each list and 200 paths, each of at most 200 characters and 20 segments.

### POST /api/attack

```json
{
  "characteristics": { "ws": 35, "bs": 42, "s": 34, "t": 36 },
  "weapon": {
    "name": "Bolt Pistol", "isMelee": false, "damage": "1d10+5",
    "pen": 4, "damageType": "Explosive",
    "rof": { "single": true, "burst": 2, "full": 0 },
    "qualities": ["Tearing"], "sbMultiplier": 0
  },
  "action": "Semi-Auto Burst",
  "aim": "None",
  "rangeBand": "Short Range",
  "customModifier": 0,
  "calledShotLocation": "Head",
  "target": { "armour": 4, "toughnessBonus": 3 },
  "talents": ["Two-Weapon Wielder", "Ambidextrous"],
  "traits": ["Brutal Charge (3)"],
  "conditions": ["Full Aim"],
  "circumstances": ["Darkness"],
  "configs": ["Maximal"],
  "combat": { "dualWielding": true, "firingOffhand": false },
  "customRules": "talent \"Hatred\" { on MODIFIERS when has_talent(\"Hatred\") then add modifier \"hatred\" = 10 }"
}
```

`target` is optional — include it to get per-hit soak and total wounds. `talents`
and `combat` drive the talent rules (e.g. Ambidextrous); `customRules` is DSL text
compiled and merged into the rule set for that request only; `disabledRules` is a list of
built-in rule ids to suppress (e.g. `["tearing"]`). The response includes a `log` array
tracing which rule effects fired.

## Mechanics implemented

- d100 test: modifier sum capped ±60; natural 1 auto-success, 100 auto-failure; DoS = 1 + tens-digit difference (per Foundry `getDegree`).
- Actions: Standard (+10), All Out (+30), Charge (+20), Called Shot (−20), Swift (0), Lightning (−10), Semi-Auto (0), Full Auto (−10).
- Range bands: Point Blank +30, Short +10, Normal 0, Long −10, Extreme −30; aim Half +10 / Full +20 (cancelled on All Out Attack).
- Jam on 97+ (Reliable: only 100); Overheats on 92+.
- Extra hits: semi/Swift = ⌊(DoS−1)/2⌋, full/Lightning = DoS−1, capped at RoF−1; Storm doubles; Twin-Linked +1 at DoS ≥ 2.
- Hit location by reversed attack-roll digits; multi-hit location chains per Table 7-6.
- Damage: Tearing (extra die, keep highest), Righteous Fury on natural 10 (or Vengeful X) with 1d5 crit-effect lookup from the full DH2 critical table (Energy/Explosive/Impact/Rending × location), Proven X (die minimum), Primitive X (die cap), Accurate (requires the Aim action: +10 to hit, and +1d10 damage at DoS 3+, +2d10 at DoS 5+), melee +SB (×2 supported), Razor Sharp, Melta.
- Soak: wounds = damage − (max(0, armour − pen) + TB).
- Parry (`/api/parry`): WS test with Balanced (+10) / Defensive (+15) qualities (Defensive also −10 to attacks).
- Jam is a DSL mechanic: a ranged weapon jams on a roll > `jam_threshold` (default 96). Reliable → only 100; Unreliable → 91+; craftsmanship adjusts it (`set jam_threshold`).
- Weapon craftsmanship (`weapon.craftsmanship`): melee Poor −10 / Good +5 / Best +10 to WS (attacks & parries), Best +1 damage; ranged Poor jams 91+, Good only on 100, Best never jams or overheats.
- Razor Sharp doubles penetration at DoS ≥ 3 on any attack (melee or ranged).
- On-hit target effects (`ON_HIT`): Concussive(X) → target Toughness test at −10×X (fail = Stunned 1/DoF; Prone if damage > target SB); Crippling(X) → Crippled on ≥1 wound. With `autoResolveTests: true` and a target's characteristics, the engine rolls the tests; otherwise it surfaces them for the GM. Pass `target: { …, toughness, strength }`.
- Felling (X) (p.145): reduces the target's **Unnatural Toughness** bonus by X for the damage calc only — never the base Toughness Bonus. The defender carries `unnaturalToughness` (added to TB when soaking; a UI field on the defender); Felling runs at `PENETRATION` via `reduce_unnatural_toughness <expr>`. `target_unnatural_toughness` exposes it to rules.
- **Unnatural Characteristic (X)** (p.139): (1) X adds to that characteristic's **bonus**; (2) a **successful** test using it gains **⌈X/2⌉ bonus degrees of success** (round up, p.18) — the target number is unchanged, and failures gain nothing. Modelled in `rollTest` (which gained an `unnatural` param returning `bonusDos`) and threaded into the to-hit (attacker WS/BS), Parry & Dodge (defender WS/Ag), while attacker **Unnatural Strength** folds into the melee damage Strength Bonus and **Unnatural Toughness** is the existing soak field. Supplied as `unnatural:{ws,bs,s}` (attacker) / `unnatural:{ws,ag}` (defender); the Roll UI exposes the loop-relevant ones (d100 Test box, attacker WS/BS/S, defender WS/Ag). No DSL grammar change — it surfaces through the existing `sb`/`tb` facts. (Target on-hit resist tests, e.g. Concussive, do not yet apply the DoS bonus — a documented limitation.)
- Flame (p.145) + On Fire (p.243): a Flame hit forces an **Agility test or catch fire** — `require_test "Agility" 0 "…" => apply_status "On Fire"` (the `=>` on-fail follow-up now applies a Condition as well as rolling a roll_table). On Fire is a Condition (a burning attacker also takes −10 to its own attacks). RAW Flame is a no-BS area attack; that targeting is out of scope, the test/effect are modelled.
- Overheats (p.146) **overrides Jam**: an Overheats weapon overheats instead of jamming. Generic `suppress "Rule Name"` action — Overheats (POST_ROLL priority 10) suppresses the baseline `Jam` mechanic (priority 50); `runCheckpoint` skips any effect whose name is suppressed.
- Flexible (p.145): an attack from a Flexible weapon **cannot be Parried** — the `prevent_parry` action flags the attack and the engagement's evasion phase **refuses a Parry reaction and notes it** ("Parry — PREVENTED …"). Safeguard works in both the atomic `/api/resolve` and the stepped `/api/engage` flows.
- Graviton (p.146): on a hit, **+damage equal to the target's Armour** at the struck location (effectively negating armour) — `add modifier "graviton" = target_armour`, with the defender's AP threaded into the damage step. The vehicle interaction (facing armour + Motive Systems crits) is deferred — see [POTENTIAL_FEATURES.md](POTENTIAL_FEATURES.md).
- Inaccurate (p.146): the weapon gains **no benefit from the Aim action** — a MODIFIERS rule at canceller priority (`cancel modifier "aim"`) strips the aim bonus after it is applied.
- Lance (p.147): variable penetration — **+base penetration once per degree of success** (`set pen += pen * dos`), e.g. base pen 5 at 3 DoS → +15 → total 20.
- Shocking (p.148): a hit that inflicts **≥1 wound** forces a Toughness test (Challenging) → **Stunned** on a fail (`require_test "Toughness" 0 … => apply_status "Stunned"`, gated on `wounds > 0`; the Fatigue level is descriptive).
- Snare (X) (p.148): on a hit, an **Agility test at −10×X** or the target is **Immobilised** (Helpless until it escapes).
- Scatter (p.148) — the weapon **quality** (distinct from the scatter game mechanic / Scatter Diagram used by Blast on a miss): **+10 to hit & +3 damage** at Point Blank, **+10 to hit** at Short Range, **−3 damage** at any longer range. (Damage rules now read `range` — the damage step carries the weapon's `rangeBand`.)
- Sanctified (p.148): the weapon's **damage counts as Holy** — `set damage_type = "Holy"` (a new action surfacing the overridden type on the result). Its concrete interaction: against a target with the **Daemonic** trait, the Holy attack **negates the target's Unnatural Toughness** (RAW p.135, reusing Felling's reduction) — keyed off the new `target_has_trait("…")` function (the defender's `traits[]` are threaded into the to-hit/PENETRATION context, so it works in both `/api/resolve` and stepped `/api/engage`). Daemonic / From Beyond as first-class traits, and Force/psychic negation, are planned — see [POTENTIAL_FEATURES.md](POTENTIAL_FEATURES.md).
- Toxic (X) (p.150): a wounding hit poisons the target — it gains the **Toxified** condition (severity X). Toxified is a documented **shell** (the recurring end-of-turn Toughness-test-or-1d10-damage needs a turn loop this tool lacks; planned).
- Unbalanced (p.150): **−10 to Parry** (`PARRY` modifier) and a note that it cannot make Lightning Attack actions.
- Unwieldy (p.150): the weapon **cannot Parry** — a `cannot_parry` action makes `resolveParry` refuse the reaction (returns `prevented` with a note, no roll); the engagement evades nothing. Also notes it cannot make Lightning Attack actions.
- Power Field (p.148): on a **successful Parry** against a weapon that **lacks** Power Field (and is not Force/Warp/Natural), rolls 1d100 on the **Power Field Destruction** table — **26+ destroys the attacker's weapon**. Implemented via a new **`POST_PARRY`** checkpoint (fires once the parry's success is known) and the **`opposing_has_quality("…")`** fact (the attacker's weapon is threaded into the parry as `against`); `opposing_present` guards the bare `/api/parry` test so it doesn't fire without an attacker. Verified atomic & stepped.
- **Conflicting-quality system** ("which quality wins"): opposed qualities are **not** collapsed onto a single numeric severity axis (they are asymmetric — different checkpoints, different side-effects). Each quality is its own rule; same-field clashes resolve by checkpoint **priority** and, for outright overrides, the `suppress "Name"` action (Overheats → Jam). A weapon carrying **mutually-exclusive** qualities (Accurate/Inaccurate, Reliable/Unreliable, Balanced/Unbalanced/Unwieldy) is a data error, surfaced as a **"Quality conflict" warning** (native check in `lib/rules/quality-conflicts.mjs`, registered into every registry) rather than silently double-applied.
- Darkness (p.229) — a Circumstance: **WS −20** melee, **BS −30** ranged.
- Haywire Field (p.146) — an environmental **Circumstance with a severity** (1–5 = Insignificant…Prolonged Dead Zone). Modelled as **one** circumstance whose severity thresholds the penalty (2 → −10, 3 → −20, 4–5 → −60), not five separate ones — RAW the field "lessens one step per round", so a degrading severity fits. Powered ranged attacks (non-Primitive) take the penalty; read via `circumstance_severity()`. Supply as `circumstances: [{name:"Haywire Field", severity:N}]`.
- Recharge (p.146): a weapon that must recharge between shots — a quality that emits a note. Firing on **Maximal** grants it dynamically via `add_quality "Recharge"`. (The Maximal config no longer emits two `Maximal`-named effects — the Blast bump now shows as `Blast ↑`, so the log doesn't read as a repeat.)
- Corrosive (p.145): each hit corrodes the struck location's armour via the `corrode <expr>` action (default `1d10`). The loss is permanent and **cumulative per location** (later hits in the attack soak against the reduced AP), and any amount beyond the current AP — or all of it if unarmoured — is dealt as wounds **ignoring Toughness**. The report shows the new AP (`armour 3 → 1`) so it can be carried to the next encounter; the `target_armour` fact exposes the current AP to other rules. Tech-Use repair is GM bookkeeping (out of scope).
- Engagement (`/api/resolve`): attacker vs. defender, resolved as a checklist — ① to-hit → ② defender reaction (Evasion `dodge`/`parry`, or a Force Field that absorbs on a roll ≤ rating and overloads on a low roll) → ③ soak → ④ apply → ⑤ on-hit target effects. A successful Dodge negates 1 + ⌊DoS/2⌋ hits; Parry negates one.
- Stepped engagement (`/api/engage`): the engine is decomposed into four independently re-rollable phases (attack → damage → evasion → on-hit), each rolling its own dice. The Roll UI drives them one at a time, pausing between phases by default so you can inspect or **reroll** a single phase (a Fate Point reroll). The "skip pause after …" boxes auto-advance past a given pause. Composing all four over one rng stream reproduces `/api/resolve` exactly.
- Debug **force rolls**: `/api/resolve` and `/api/engage` accept `forcedRolls` (a sparse array of die *faces* by roll index) and return a `rollTrace` describing every `dN` roll made, in order, with a label (`to-hit`, `damage die 1`, `dodge (Ag)`, `force field`, `Toughness test`, `corrode`, `scatter direction`, …). The Roll UI surfaces this as an editable field per roll under each phase — blank = random, type a face and reroll the phase to pin it. Backed by `rollScript()` (a recording/scripting rng); leaving `forcedRolls` unset is fully random, so normal play is unaffected.
- **Forced by label, and seeds**: every route that takes `forcedRolls` also accepts it as an object, `{"to-hit": 12, "damage die 1": [7, 3]}`: the nth die rolled with a label takes the nth face, so rolls that a rule adds or removes elsewhere do not shift it. Labels are the ones in `rollTrace`; an all-digits label is refused (use the array form for positions). The same routes accept `seed` (a number): dice that are not forced then come from a repeatable stream. The stream restarts on every request, so give each `/api/engage` phase its own seed. In code, `rollScript(...).unused()` lists supplied labels or positions (`#3`, the trace index) that still hold a face no die took.
- Active-rules panel (Roll UI, per side): the attacker and defender each get a **dynamic toggle panel** enumerating the rule set's Talents, Traits, Circumstances, and Conditions (from `/api/rules`). Each row is a checkbox, plus a numeric value box **only when the rule takes a severity/level variable** — computed by `valuedNames()` (a rule that reads `trait_level`/`quality_level`/`circumstance_severity`/`condition_severity` for its own name, surfaced as `valued` in `/api/rules`). So Brutal Charge (X) and Haywire Field get a value box; boolean rules (On Fire, Darkness, Ambidextrous) are toggle-only. The **toggle decides whether the rule is sent in the API call** (and so whether it can fire and appear in the report), and the value sets a level (talents/traits → `Name (X)`, e.g. `Brutal Charge (3)`) or a severity (circumstances/conditions → `{name, severity}`). **Talents & Traits default ON**; Circumstances & Conditions default OFF. Weapon Configurations remain the weapon-gated firing-mode toggles (e.g. Maximal). Unnatural Characteristics are the per-characteristic "Unnatural" inputs.
- Report controls (Roll UI, below "Resolve Engagement"): a **debug** toggle (default off) reveals the force-roll fields and the reroll buttons — with it off the report reads as plain results. A **verbose** toggle (default on) shows every die, modifier, and source; off collapses to totals only (`roll R vs T — HIT`, `dmg N`, wounds), hiding comments. At the end, **reroll whole attack** re-runs the entire engagement (hit → damage → evasion → soak/on-hit) — a full Fate-Point reroll, not just the last phase — by replaying the four `/api/engage` phases from the attack roll.
- On-hit Conditions (e.g. Prone, Crippled) carry the rule, the reason they applied, and optional **structured variables** — `apply_status "name" [value <expr>] [duration <expr>] [location <expr>] [, "reason"]` (value = severity, duration in rounds, location = hit location). Crippling(X) applies Crippled with `value` X bound to the struck `location` — e.g. `Crippled (severity 4, @ Right Leg)`. Conditions supplied as input may be structured objects `{name, severity, duration, location}`, read via `condition_severity/_duration/_location()`. Concussive's Toughness test and any other defender test show the roll vs. the threshold; Crippling/Prone are automatic (no defender test) per RAW, so they display the trigger reason rather than a roll.
- Blast (X): on a miss, scatters per p.230 — base distance **1d5 m** (set first), with a 1d10 direction on the Scatter Diagram; the distance is then DSL-alterable (increase or decrease) via `set scatter += …` (min 0). Blast also **`detonate`s**: it resolves its damage at the scatter point even though the shot missed (it can catch other targets in the area), so a Blast weapon always rolls damage — except on a **jam**, where the rule gates itself out (`roll <= jam_threshold`) because a jammed weapon never fired. `detonate` is a general DSL action: pair it with `set scatter` on any scattering weapon.
- Talents (DSL, activation-gated): Two-Weapon Wielder (−20 dual-wield), Ambidextrous (cancels off-hand −20; with Two-Weapon Wielder reduces dual-wield penalty to −10). Pass `talents: ["…"]` and `combat: { dualWielding | firingOffhand }` to `/api/attack`.
- Rule taxonomy — nine player-facing categories (the DSL `kind`; `KIND_GROUP` maps kind → category; Foundry targets in [FOUNDRY_MIGRATION.md](FOUNDRY_MIGRATION.md)). **Talents and Traits are distinct categories** (a `talent` is XP-bought; a `trait` is innate DH2.0) — kept separate in the taxonomy, the `/api/rules/source` view, and the Roll UI:
  1. **Weapon qualities** — `quality` (`has_quality`), attached to weapons.
  2. **Talents** — `talent` (XP-bought, `has_talent`, `talents[]`); authored in `talents.dsl`.
  3. **Traits** — `trait` (innate DH2.0, `has_trait`, `traits[]`); authored in `traits.dsl`.
  4. **Circumstances** — `circumstance` (`has_circumstance`, `circumstances[]`): environmental modifiers (e.g. Darkness, the Haywire Field); entries may be structured `{name, severity}` (`circumstance_severity()`); toggleable now, map-aware later.
  5. **Conditions** — `condition` (`has_condition`, `conditions[]`): active states (Stunned, On Fire, Prone, Crippled, Aiming) with optional severity/duration/location. (Was `status`; `has_status`/`statuses[]` are aliases.)
  6. **Actions** — `action "Name" { type Half|Full|Reaction|Free [attack] [subtype <name>] }` declarations, compiled at load; hooked via `is_action()`/`action_type`/`is_reaction()` and **subtypes** (`is_attack`, `action_subtype("…")` — `attack` is the key subtype).
  7. **Configurations** — `configuration` (`configuration()`/`firing_mode` alias, `configs[]`): per-character toggles (Maximal, Off-Hand grip, dual-wield).
  8. **Mechanical** — `mechanic`: weapon mechanics & craftsmanship (Jam, Overheats, craftsmanship tiers).
  9. **Miscellaneous** — `miscellaneous` (catch-all; `generic`/`rule` are aliases).

  Roll tables (`roll_table` + `roll_on`) are a DSL construct invoked *by* rules, not a player-facing category (they are not in `KIND_GROUP`) — documented below.
  Aliases normalise in the parser: `status`→`condition`, `generic`/`rule`→`miscellaneous`. Pass `traits[]`, `conditions[]`, `circumstances[]`, `configs[]` to `/api/attack` & `/api/resolve`.
- **Provenance (Roadmap Phase 0 / Stage 0):** every built-in rule file opens with a `dsl 2` pragma and a `package "dh2.core.…" { system "dh2" source "…" }` header; rules carry `meta { page N }` (verified against `_pdf_text/dh19_core.txt` footer markers). Compiled effects expose `page`/`package`/`system`/`sourceBook` and a stable `qualifiedId` (`pkg/rule-id` — the Stage-5 layering key); `/api/rules/source` and the Rules page surface them (page cites on the toggle chips, package + book on each Active-DSL subcategory).
- **Canonical levels (Stage 1):** qualities/talents/traits are `{ name, level }` objects internally — strings like `"Proven (3)"`/`"Vengeful 9"` are parsed once at the API boundary (`canonList` in `lib/rules/_util.mjs`); both forms are accepted as input everywhere, and `bump_quality`/`add_quality` now produce objects (1:1 with Foundry `attackSpecial` items).
- **Scoped facts (Phase 1 / Stage 2):** predicates may read through scope paths — `target.tb`, `weapon.pen`, `opposing_weapon.has_quality("Force")` — with the unscoped name meaning the attacker. The whole vocabulary (facts + functions, with types, scopes, and doc strings) is defined ONCE in `lib/dsl/vocabulary.mjs`; the interpreter whitelists **and** the DSL reference derive from it, so they cannot drift. Legacy prefixed names (`target_sb`, `opposing_has_quality`, …) remain as aliases. Scope×name validity is checked at compile time. The `target` block is now threaded into the damage checkpoints too (so `target.*` works at `DAMAGE_MODS`, not just `ON_HIT`).
- **Slots / flags / declarations (Phase 1 / Stage 3):** the `then` side now rests on three primitives — `set <slot> (=|+=) <expr>` over a registered slot table (pen, jam_threshold, rf_threshold, scatter, damage_type, extra_dice, extra_hits, unnatural_toughness_reduction), `flag <name>` over a flag table (no_parry, cannot_parry, detonate, attack_failed, keep_highest), and `declare test|status|table_roll|armour_damage|event …`. All v1 verbs (`set pen +=`, `add_die`, `prevent_parry`, `fail`, `corrode`, …) parse to these — **adding a new engine knob is now a data entry in `vocabulary.mjs`, not parser/interpreter edits**. Slot modes are validated at compile time (`set jam_threshold += …` is rejected). Expression `/` is integer division rounding **up** (DH2 p.18); `ceil()`/`floor()`/`half()` are available (`half(n)` = round-up half).
- **Character schema v1 + importers (Phase 2):** the canonical, versioned character document ([api/lib/character-schema.mjs](api/lib/character-schema.mjs)) — nine characteristics, `unnatural`, per-location armour, wounds/fate, the four rule lists, weapons, force field, `schemaVersion` + migrations. Single-sourced: the FIELDS table drives `validateCharacter` (field-level errors), `GET /api/character/schema` (reference + template), and `characterToCombatant` (THE schema→engine mapping, shared by the Roll UI, tests, and the Foundry importer). `POST /api/character/validate` migrates + validates + previews the combatant. **Adapters** in [tools/](tools/): `google-sheets.mjs` (key/value CSV template — [tools/templates/google-sheet-template.csv](tools/templates/google-sheet-template.csv)) and `roll20.mjs` (attribute-JSON, candidate-driven mapping + repeating sections), driven by `node tools/import-character.mjs <file> [--adapter=…] [--out=…]`. The Roll page gains **Character import/export** (load JSON → attacker/defender panels incl. rule toggles with levels; export panels → JSON); the Foundry module gains `game.dh2vm.importCharacter(json)` (canonical JSON → acolyte Actor with embedded weapon/talent/trait Items).
- **EncounterState + upkeep pipeline (Phase 4):** a serialisable encounter document ([api/lib/encounter.mjs](api/lib/encounter.mjs)) carries mutable state ACROSS engagements and turns — the five state-blocked features are now real: **Corrosive AP loss persists** (per-location `armourDamage` seeds later soaks), **applied conditions persist** (a defender set On Fire attacks at −10 next engagement), **Recharge** sets a cooldown on firing (warning effect if you fire while recharging) and clears at turn end, **On Fire burns 1d10 at turn start** (DSL: `declare damage 1d10, "…"` on `upkeep.TURN_START`), **Toxified tests Toughness at turn end** with the 1d10 rolled only on failure (`require_test … => damage 1d10`), and **durations expire / Haywire-style severities `decay`** at round end (engine mechanism). Opt-in: pass `encounter` + `attackerKey`/`defenderKey` to `/api/resolve`//`/api/engage` (returns the updated document); `POST /api/encounter/tick` runs a phase (`TURN_START|TURN_END|ROUND_END`) and returns `{encounter, events}`. The Roll page gains an **Encounter Tracker** (enable → state persists in localStorage, tick buttons, event log); the Foundry module gains the **ActiveEffect mirror** (`syncEncounterToActor`/`readEncounterFromActor` — duration→AE rounds, severity/location/decay→flags) with a round-trip parity check in the join smoke.
- **Psychic powers (Phase 6):** the `power.*` pipeline (`power.MODIFIERS` → `POST_ROLL` → `PHENOMENA` → `PERILS` → `EFFECT`) behind **`POST /api/power`** and the new **Power** page, all RAW-cited to Chapter VI. **Psychic strength** (p.194): choose an effective psy rating at or below the base rating (+10 per point under) or **push** above it (−10 per point), capped per class by Table 6–1 (bound +2, unbound +4, daemonic +3 — [api/lib/rules/psychic-strength.mjs](api/lib/rules/psychic-strength.mjs)); sustaining ≥2 powers lowers the final rating by the count (p.198). **Focus Power test** on Willpower (or an explicit target for Perception/Psyniscience powers) with the power's difficulty; **doubles** (tens = ones; 100 counts) trigger **Psychic Phenomena**, and pushing inverts it (anything BUT doubles). **Table 6–2 Psychic Phenomena** (26 rows) and **Table 6–3 Perils of the Warp** (18 rows, chained on 75+) are `roll_table`s in [roll-tables.dsl](api/data/rules/roll-tables.dsl), verbatim from pp.196–197 with the conditions they impose. The class and sustaining modifiers to the Phenomena roll, the Warp-tainted condition (+10/+10, p.197) and the psychic talents are DSL content in the new [psychic.dsl](api/data/rules/psychic.dsl): **Favoured by the Warp** (roll twice, lower kept, both reported; never on a Perils result), **Warp Conduit** (configuration "Warp Conduit (Fate)" while pushing: +1d5 final rating — potency only, the push penalty stays on the chosen rating — and +30 to Phenomena), **Warp Lock** (configuration "Warp Lock": Phenomena ignored, 1d5 Energy to the Head), **Bastion of Iron Will** (+5 × psy rating) and **Strong Minded** (re-roll advisory) on the resist side. **Opposed powers** (p.195): the resister's Willpower test runs through the `test.*` pipeline as **"Psychic Powers"** (so Resistance (Psychic Powers) fires) with **double the psy rating** of a resisting psyker; the psyker wins only by passing AND out-degreeing the resister. **Psychic Bolt / Barrage / Storm / Blast** (p.198) hit counts via `power.attackMode` (1 / 1 + ⌊(DoS−1)/2⌋ / DoS, capped at the effective rating / area). **Force weapon rider** (p.145): manifest the power "Force Weapon" (opposed, no Phenomena, base rating) — on a win the DSL rule in weapon-qualities.dsl declares `rider_dice += dos` and the engine rolls +1d10 Energy per DoS ignoring Armour and Toughness. New vocabulary: facts `effective_psy_rating`, `push`, `is_pushing`, `psyker_class`, `sustained`, `power_name`, `is_doubles`, `phenomena`, `phenomena_roll`, `perils_roll`, `opposed_won`, `opposed_dos`; function `is_power("…")`; slots `effective_psy_rating`, `phenomena_roll`, `perils_roll`, `rider_dice`; flags `phenomena`, `no_phenomena`, `reroll_phenomena`. `resolveTest` now exposes `psy_rating` (the resister side). The **Power page** loads a roster/custom character (WP, psy rating, class, sustaining, talents, known powers), picks the power/difficulty/opposed/attack mode and the effective rating (with the modifier previewed), and prints the whole chain — test, opposed result, Phenomena (both rolls when Favoured), Perils, hits, rider damage — with an optional forced-dice field.
- **Attack-loop content sweep (Phase 5):** the last four DH2 weapon qualities and an attack-relevant talent/trait tranche, all RAW-cited. **Force** (p.145, static half): +psy rating damage & pen and Energy type in a psyker's hands (`psyRating` input / `psy_rating`/`is_psyker` facts; the Focus Power rider is Phase 6). **Indirect** (p.147): −10 to hit, every hit lands `1d10 − BSB` metres off (`declare scatter_hit`, clamped ≥ 0, Scatter Diagram direction), misses scatter X d10. **Smoke** (p.149): `declare smoke <radius> duration 1d10+10` on hit or at the miss scatter point — composes with Blast (one scatter, both payloads). **Spray** (p.149): no attack roll (auto-hit, always Body, Called Shot ignored), targets roll Agility with the generic **`avoids_hit`** flavor of `require_test` (a pass voids the hit's wounds), natural 9 on a damage die jams. **Talents** (talents.dsl): Marksman cancels the Long/Extreme range penalty, Precision Killer removes the Called-Shot −20 (specialised or bare entries), Mighty Shot/Crushing Blow add `half(bs_bonus)`/`half(ws_bonus)` damage, Two-Weapon Master erases the dual-wield penalty, Hatred (+10 WS vs a "Hated Foe"-flagged engagement), Iron Jaw & Die Hard as upkeep policy (Die Hard `suppress`es the Blood Loss Fatigue and rolls Willpower instead). **Traits** (traits.dsl): Auto-Stabilised cancels the Unbraced configuration (−30, p.219 — a per-shot stance toggle), Fear rolls its rating penalty in the `test.*` pipeline against the new `foe` input on `/api/test`, From Beyond surfaces its immunity, Sturdy +20 vs Grapple/Knock Down/Takedown, Regeneration ticks a Toughness test each TURN_START. Encounter actors now carry `stats.talents`/`stats.traits` so upkeep rules can gate on them; the Rules page gained a **search/filter bar** (text, category, active/inactive/replaced state) over the built-in rule browser.
- **Attack actions as first-class fire/attack modes (Phase 5):** the Roll page's action dropdown is now a **weapon- and talent-aware radio group** — melee weapons offer Standard/All Out/Charge/Called Shot plus the multi-attacks, ranged weapons offer only the fire modes their RoF supports (Semi-Auto Burst and Suppressing Fire (Semi) need a semi RoF; Full Auto Burst and Suppressing Fire (Full) need a full RoF); talent-gated actions (Swift/Lightning Attack, via the action's `talent` field) are **disabled (⚠) until the matching talent is toggled on** in the attacker's Active-rules panel, re-rendering live as toggles change. The combat log prints a **🌫 SMOKE SCREEN line** (radius, duration, placement) whenever a Smoke weapon deploys its screen — at the point of impact on a hit, at the scatter point on a miss. **Name matching is spelling-blind** across the whole surface (DSL predicates, API input lists, action names): case, spaces, underscores, and hyphens are ignored, so `Razor Sharp` ≡ `RazorSharp` ≡ `razor_sharp` and `action: "swift_attack"` canonicalises to `Swift Attack` (`normName` in `rules/_util.mjs`; prefix semantics unchanged). New RAW content: **Suppressing Fire** (p.224) in both modes — Hard (−20) BS, per-2-DoS hits capped at the mode's RoF (`hitAccrual` decouples accrual from cap), and the kill-zone Pinning effect (Difficult −10 semi / Hard −20 full) fires **even on a miss**; the **auto-fire 94+ jam** (p.223–224) on bursts and Suppressing Fire (defers to Best craftsmanship and Reliable); **Swift/Lightning Attack corrected to Half Actions** (Table 7-1) with their hit cap fixed to the **WS bonus** instead of the (zero) melee RoF, plus advisory rules for the RAW talent gates and Lightning's Unbalanced/Unwieldy restriction — all authored in `actions.dsl`, whose rules now compile into the registry alongside its action declarations.
- **Actions panel + configuration warnings (Phase 5):** the Roll page's engagement grid is now **Attacker · Weapon · Actions · Defender** — the Actions column holds the attack-action radios, Aim, Range band, Other modifier, Called-shot location, and the combat-state toggles. The weapon's Rate of Fire is explicit **S/x/y** (p.144): a **Single-shot checkbox** (untick for weapons with no single-shot mode — Standard Attack/Called Shot then disappear from the radios) and **0–10 selects** for the semi and full rates (0 = the weapon lacks that mode; a ranged weapon with no mode at all is flagged). Below the grid, a **Warnings/errors log** re-checks the active configuration live (toggles, stats, weapon changes): RAW **talent/trait prerequisite violations** via `POST /api/config/check` backed by the dependency table in [api/lib/rules/dependencies.mjs](api/lib/rules/dependencies.mjs) — e.g. a toggled Lightning Attack without Swift Attack (p.129), Two-Weapon Master's compound prereqs, characteristic thresholds (WS 40 etc., checked against the panel's stats). The table is **enumerated ahead of the DSL** (Hammer Blow, Double Tap, Hip Shooting, Deathdealer are already listed): a prerequisite that is not a DSL-known name is skipped, a characteristic that was not supplied is skipped, and authoring the DSL rule later makes the pre-enumerated dependency live with no checker change.
- **Configurations reorganised:** **Unbraced** moved from Circumstances to **Configurations** (a per-shot stance the player chooses, not an environment), and the old Off-Hand entry became the **DualWield (main hand)** / **DualWield (off-hand)** pair (p.228): off-hand alone = a single weapon in the off hand (−20, Ambidextrous cancels); main hand = fighting with two weapons (Two-Weapon Wielder −20 keys off it, with a RAW advisory when the talent is missing); both = the off-hand half of a dual-wield turn. The dual_wielding/firing_offhand facts read the configs OR the legacy combat flags, and the Roll page Combat-state checkboxes send the configuration names.
- **Character-sheet input mode + item rules (browser edits):** the Characters page gains an **✎ input mode** — advances steppers and a **manual ±100 modifier** (stored as a distinct `source: "manual"` entry, never merged with derived sources) on every characteristic and skill/speciality, a **movement modifier** (an AgB-delta for the brackets only), insanity/corruption steppers, and **talent/trait toggles** (disabled entries are skipped when the preset loads onto the Roll page). The **equipped/stored badge is now a click-toggle** — encumbrance, derived armour, and item effects recalculate live. Edits persist per-browser (**CharStore**, ui/char-store.js) as an overlay on the server roster (↺ reset any time; the Roll page's preset dropdown marks edited characters ✎ and always applies the edited document). Vitals add **Size, Psy Rating, and the movement brackets**; the armour box became **Defenses** (per-location AP + TB + soak, force field folded in). Weapon cards gain a **→ Roll button** (deep-links roll.html?preset=<id>&weapon=<i> and auto-applies). An **Add-item editor** (name/subtype/quality/weight/description) accepts optional **item-granted DSL rules**, engine-validated and applied at roll time **only while the item is equipped** — with the new **`is_test("Skill")`** DSL function for spelling-blind "+X to <skill> [when <condition>]" modifiers (e.g. a Good Auspex granting +20 Tech-Use).
- **Reverse adapter (Task 7.1, Phase 4/E-3):** the Foundry actor mapper is **bidirectional** — `foundryActorToCharacter` inverts the exported mapping tables and round-trips the entire campaign roster losslessly (`normalizeForRoundTrip` defines the canonical comparison form; engine-only fields ride `flags['dh2-roll-vm']`). The old in-Foundry export command (7.1.4) is moot: the module lane is retired (OD-1) — an export surface belongs to `rogue-trader-2e` via the vendored bundle.
- **Character↔Roll plumbing (Delta 2) + Foundry importer v3:** loading a preset now offers a **weapon picker** (every PC carries several weapons — name/damage/clip per option) instead of silently taking the first; the attacker panel gains a **Psy Rating** input auto-filled from the document (and threaded into the engagement, so Force weapons work from the UI); and the d100 box gains a **Skill picker** listing the applied attacker's skills and specialities with RAW `skillTarget` targets — picking one sets the test target AND the test name, so `test.*` rules (Sturdy, Resistance…) gate correctly. The **Foundry importer is v3**: a pure mapper ([api/lib/foundry-actor.mjs](api/lib/foundry-actor.mjs), headlessly tested against the DH3 template shapes) turns a character document into the full acolyte Actor — characteristics with advances + summed **modifiers-by-source** (per-source breakdown preserved in module flags), camelCase **skills with specialist specialities**, xp → experience, tarot → `bio.divination`, fatigue with the derived threshold, and embedded Items for weapons (clip/equipped/weight), gear, aptitudes, talents, traits, psychic powers (loadout flag), disorders/malignancies/mutations, critical injuries, and the force field. `game.dh2vm.importCharacter(<roster doc>)` in Foundry now yields a fully-populated Actor.
- **Ammo tracking + psychic loadouts + named afflictions:** every ranged attack now reports **`ammoUsed`** (p.144: the RoF number IS the shots fired — 1 single / burst on semi / full on full-auto, hit, miss, or jam; **Maximal ×3** p.146). The Roll page's weapon panel gains a **Clip counter** linked to the loaded character's `weapon.clip` — rounds tick down per attack (debug rerolls don't double-spend), the combat log prints `🔻 ammo −N (X left)`, the Warnings log flags *insufficient ammo for the selected action* and *empty clip*, and a **⟳ reload** button refills. Psychic powers support **`equipped`** (active loadout vs shelved — the Characters page's Psychic tab shows the Power/Discipline/Notes/Loadout table). The importer now captures **weapon clips** from the ARMAMENTS Clip column, the **PSY POWERS block** (Talvdin 25 powers, Uriel 12, with disciplines), and **named disorders/malignancies/mutations** from the MUTATIONS/MALIGNANCIES and DISORDERS sections.
- **Character schema v3 — equipment + full DH2 state:** **inventory with an equip toggle** — weapons gain `weight`/`equipped`/`clip`, `armourItems[]` (AP + covered locations; equipped items derive per-location armour, highest wins, flat `armour` as fallback), `gear[]` (weight × quantity; `equipped: false` = stored). **Encumbrance is derived RAW** (`encumbrance()` — Table 7-26 p.248 carry/lift/push from SB+TB incl. unnatural, Encumbered flag), as are **fatigue threshold** (TB+WB, p.233) and **movement** (AgB ×1/2/3/6, p.245). Remaining DH2 state blocks: `fatigue`, `psy { rating, class, sustained }` (flows to the combatant's `psyRating` — Force weapons read it), `psychicPowers[]`, `insanity { points, disorders }`, `corruption { points, malignancies, mutations }`, `wounds.critical`, `criticalInjuries[]`, and `amputations[]` (validated part list, p.251). The importer fills gear from the EQUIPMENT block (per-unit weights, quantities from "3 Smoke Grenades" names) and the **Stored Inventory tab as unequipped**, plus psy rating and insanity/corruption from the stats block. The Characters page gains real **Gear** (encumbrance bar + inventory tables with equipped/stored badges) and **Psychic** tabs, and Fatigue & Movement / Insanity & Corruption / Critical Wounds & Injuries panels on Main.
- **Character schema v2 (CHARACTER_MODEL.md §4):** the canonical character document now models the Foundry acolyte Actor. **Characteristics are `{ base, advances, modifiers[] }`** with the total derived (base + 5×advances + Σ modifiers) — v1 flat ints migrate losslessly. **Skills** including specialist categories (Scholastic Lore (X), Forbidden Lore (X), Linguistics, Navigate, Operate, Trade) carry per-speciality advances; targets derive RAW via `skillTarget` (untrained = ½ characteristic; +0/+10/+20/+30 at advances 1–4; unknown specialities are untrained). **Modifiers are tied to their source everywhere** — `{ value: 20, source: "Good Bionic Eyes" }` on Tech-Use marks exactly which item grants the +20, on characteristics and skills alike. Plus **XP tracking** (total/spent + a per-purchase ledger with origin), **aptitudes** `[{ name, source }]`, and the **Emperor's Tarot** (`tarot { card, text, effect }` ⇄ Foundry `bio.divination`). The campaign importer fills all of it from the workbooks (skill table incl. the side-table lore lists and "Trade: Linguist" names, the Upgrades column → advances, the Misc column → a sourced modifier, the APTITUDES block, the Experience-Spending tab → ledger); the Characters page renders the full Foundry column set (Base/Advances/Modifiers/Current/Unnatural/Bonus), the skills table with hover-able per-source modifier breakdowns, the XP ledger, and the Tarot panel.
- **Campaign preset roster (CHARACTER_MODEL.md §6b):** the Roll page's character panel gains a **Preset dropdown** — the ten active PCs from the RT campaign's spreadsheet workbooks (`ORIGINAL MATERIALS/RT_GDRIVE/Character Sheets/`), imported by **`npm run import:campaign`** ([tools/import-campaign.mjs](tools/import-campaign.mjs), anchor-label parsing so layout drift between players' sheets doesn't break it) into [api/data/characters/roster.mjs](api/data/characters/roster.mjs) and served by `GET /api/characters`. Selecting a preset routes through the SAME validate/apply path as a JSON file upload (picking one clears the other); the status panel lists what schema v1 does not carry (`source.unmapped` — skills, XP, psy powers, clip/mods, house content — all land with schema v2). Spot-checks are pinned in `roster.test.mjs` (Augustine's S is 34, not the Skills-table's Athletics 44; Ogg carries Unnatural S/T 2).
- **dsl 3 — v1 support removed (pre-Phase-4 cleanup):** the DSL now runs entirely on the refactored surface. Removed: the prefixed alias facts/functions (`target_sb`, `target_armour`, `opposing_present`, `target_has_trait`, `opposing_has_quality`, …— use scoped paths `target.armour`, `opposing_weapon.present`), the `has_status`/`firing_mode` aliases, the kind aliases (`status`/`generic`/`rule`), and the thin sugar verbs (`add_die`, `keep_highest`, `add_hits`, `fail`, `prevent_parry`, `cannot_parry`, `detonate`, `reduce_unnatural_toughness` — use `set <slot>` / `flag <name>`). Kept by design: bare checkpoints (= the `attack` namespace), the rich verbs (`require_test`/`apply_status`/`roll_on`/`corrode`/`emit`/`bump_quality`), `suppress` (runtime conditional override — distinct from static `replaces`), and string-level input canonicalization. An explicit `dsl 1`/`dsl 2` pragma is rejected with a pointer to **`node tools/migrate-dsl.mjs <file> --write`** (comment/string-safe codemod; `--all` migrated the built-ins).
- **Pipelines + rule layers (Phase 3):** checkpoints are namespaced by **pipeline** — bare ids are the default `attack` pipeline; the **`test.*` pipeline** (`test.MODIFIERS`, `test.POST_ROLL`) backs `/api/test`, so generic characteristic/skill tests run rule effects gated on the new `test_name` fact plus talents/conditions/circumstances (the d100 box gained Test-name and Talents/Conditions inputs and reports pipeline effects). **Layered overrides:** a user/campaign rule with `replaces "dh2.core.mechanics/jam"` (qualifiedId or bare rule id) statically drops the named core rule — the id-based successor to the runtime `suppress` (kept for same-layer overrides). The Rules page strikes through replaced built-ins with a "⇐ replaced by" note.
- **Pack export v1 (Phase 3 / Lane C)** *(retired 2026-08-25 with the module lane — OD-1)***:** `npm run export:packs` generated Foundry compendia **from the DSL source** — `roll_table` declarations → native **RollTable** documents, weapon-quality rules → **`attackSpecial` Items** (with `hasLevel` from the valued-names analysis and package · book · page provenance in the description) — written as source JSON under `foundry/dh2-roll-vm/packs-src/` and compiled to **v12+ LevelDB** via `@foundryvtt/foundryvtt-cli` (no legacy NeDB), with deterministic name-hashed ids for stable diffs. `deploy:foundry` ships them; the join smoke asserts both packs load and Corrosive carries its p.145 cite.
- **Foundry walking skeleton (Phase 1 / Lane C)** *(retired 2026-08-25 — OD-1: `dark-heresy-3rd-edition` became reference-only and the module lane was dropped; the engine now reaches Foundry only as the library bundle vendored by `rogue-trader-2e`)*: `npm run build:foundry` bundled the whole VM as a Foundry esmodule into `foundry/dh2-roll-vm/`; `npm run deploy:foundry` built + copied it into the live install. Dual-target: `dark-heresy-3rd-edition` (Foundry v14, primary) + `dark-heresy-2nd` (v12, compat). Exposed `game.dh2vm` (VM + `importCharacter` + `mapActor`) and the `/dh2attack` chat command, with a Playwright join smoke. Findings recorded in [FOUNDRY_MIGRATION.md](FOUNDRY_MIGRATION.md).
- **Roll tables** (`roll_table` + `roll_on`): a roll_table names a die and `<lo>[-<hi>]: "outcome" [=> "Status", …]` rows; a rule invokes one with `roll_on "Table" [+ <expr>]` (the engine rolls, finds the row, applies any statuses). Built-ins (data, p.145/146/230): **Scatter Diagram** (Blast's miss direction), **Haywire Field Effects**, **Hallucinogenic Effects** (rolled via `require_test … => roll_on` only when the Toughness test fails). The table die is labelled, so it shows in the force-roll trace.
- **Action-aware predicates**: the `action` fact is set in every flow (including the **Parry** and **Dodge** reactions); `action_type` ("Half"/"Full"/"Reaction"/"Free"), `is_action("Parry")`, `is_reaction()`, and **action subtypes** (`is_attack`, `action_subtype("…")`) let `when` blocks gate on the action. Actions carry subtype designations (`attack` is the key one, referenced by many rules) — e.g. Defensive's −10 applies only `when is_attack` (`quality "Defensive" { on MODIFIERS when has_quality("Defensive") and is_attack then add modifier "defensive" = -10 }`), while its +15 is `on PARRY`.
- **Configurations** (`configuration("…")` / `firing_mode` alias + `configs[]`): per-character toggles that rewrite the profile, distinct from an Action. **Maximal** (p.146) toggles +1d10 damage, +2 Pen, and `bump_quality "Blast" by 2`; its +10 m range / ×3 ammo / Recharge are surfaced as a note (range-in-metres and ammo tracking are deferred — see [POTENTIAL_FEATURES.md](POTENTIAL_FEATURES.md)). The Roll UI offers a Configurations toggle for each one the weapon enables (`/api/options` → `firingModes`, `/api/rules` → `configurations`).

## Project layout

The backend (API logic) and frontend (UI/interface logic) live in two parallel
directories:

```
dh2_roll_api/
  api/                 ← API: Express server, roll engine, rules, DSL, tests
    server.mjs  lib/  data/  test/
  ui/                  ← UI: static front-end (no build step)
    index.html  roll.html  power.html  characters.html  builder.html  rules.html
    style.css  rules-store.js  char-store.js  prose-tip.mjs  builder-core.mjs
  package.json  .gitignore  README.md
```

The server (`api/server.mjs`) serves the static UI from the sibling `ui/` directory.

## Static / GitHub Pages build

The whole tool runs **server-free in the browser** — GitHub Pages serves only static
files, and this backend is a pure-function library over static data (no DB, no secrets,
no persistence; custom rules already live in `localStorage`). `npm run build:static`
produces a deployable `./docs` folder.

**How it works.** The route behaviour is defined once in `api/lib/api-router.mjs`
(`dispatch(method, path, body) → { status, body }`), shared verbatim by two transports —
so they cannot drift:

- **Dev:** `api/server.mjs` (Express) wraps each route around `dispatch`.
- **Static:** `api/lib/pages-api.mjs` patches `window.fetch` so every `/api/*` request is
  answered in-process by `dispatch`. The front-end is unchanged — it still calls
  `fetch('/api/resolve', …)`, but there is no server.

The build (`scripts/build-static.mjs`):

1. **Inlines the data.** The on-disk rule (`.dsl`) and weapon (`.json`) files are loaded
   only through `api/lib/rules/sources.mjs` (the one place that touches `fs`). The build
   generates an inlined twin and esbuild aliases `sources.mjs` → it, so the bundle carries
   the data with no filesystem.
2. **Bundles** `pages-api.mjs` (engine + DSL + data + fetch patch) into `docs/dh2-engine.js`
   — a single classic IIFE (~230 KB).
3. **Copies** the UI into `docs/`, injecting `<script src="dh2-engine.js">` as the first
   element in `<head>` so the `fetch` patch is installed **before** the page's app script
   runs (the app's scripts are classic and call the API at load).
4. Emits `.nojekyll` so Pages serves files verbatim.

It also **swaps `api/lib/prose.mjs` for a cite-only stub**, so the sourcebook-text overlay
can never be inlined into the published bundle (see *Sourcebook text* below).

**Preview locally** exactly as Pages would (a plain static server, no API backend):
`npm run serve:static` → http://localhost:8080. A request to `/api/*` on that server 404s —
proving the API exists only in the browser bundle.

**Deploy** — two options:

- **GitHub Actions** (recommended): the included `.github/workflows/pages.yml` runs the
  tests, `npm run build:static`, and publishes `docs/` to Pages on every push to `main`.
  Set *Settings → Pages → Source = GitHub Actions*. `docs/` need not be committed.
- **Branch folder:** commit `docs/` and set *Settings → Pages → Source = Deploy from a
  branch → main / docs*.

Because Pages serves under `https://<user>.github.io/<repo>/`, all asset/link paths are
**relative** (they already are). The Express server and the test suite are untouched —
local dev and CI still use the real server; only the published artifact is static.

## Sourcebook text (ST-1, decision D-N)

Verbatim rulebook text is copyrighted expression; page citations are facts. This repo is
**public** and publishes `docs/` to Pages, so the two are split:

| Surface | Gets |
|---|---|
| This repo, `api/data/chargen/pack.mjs`, the published Pages build | **Citations only** — every pack entry carries `citation { book, page, source }`, e.g. `{ book: 'Core Rulebook', page: 120, source: 'src_dh2_core_p121' }` |
| A local checkout that has run `npm run sync:chargen` against the corpus | Full verbatim text, through `GET /api/prose` |

`npm run sync:chargen` emits two files: the committed `api/data/chargen/pack.mjs` and the
**git-ignored** `api/data/chargen/prose.local.mjs` (567 DH2 entries — talents, traits,
weapons, armour, gear, cybernetics, skills, characteristics, conditions, psychic powers,
and the 25 Table 2-9 Divination rows keyed `dh2:divination:<lo>`).
The overlay is never committed and never built into `docs/`; `GET /api/prose` reports
`{ available: false, count: 0, prose: {} }` without it, exactly as it does on Pages, and
UI surfaces fall back to showing the citation alone.

`api/lib/prose.mjs` exposes the runtime seam — `loadProseOverlay()` (async, memoised) plus
the pure `bookLabel()` / `citationOf()` helpers re-exported from `api/lib/prose-citation.mjs`.
Set `DH2_PROSE_OVERLAY` to an absolute path to point the loader elsewhere (tests do).

Guards: `api/test/chargen-pack.test.mjs` walks the pack for prose keys, over-long strings
and malformed citations, and walks a built `docs/` for text leaks; `api/test/prose.test.mjs`
checks the overlay gate both ways plus the `.gitignore` and `build:static` exclusions.

**Privacy (D9):** no player name or personal information ships in this public repo.
Player-identifying campaign facts (the importer's workbook-folder map, the strip-regex,
the scan denylist) live only in the git-ignored `tools/campaign-roster.local.mjs`;
`api/test/privacy-guard.test.mjs` enforces the structure on every run, and
`npm run privacy:scan` runs the full denylist + heuristic sweep — anything *doubtful* is
logged to the git-ignored `_privacy_review.local.json` for the user to rule on
(`verdict: "ok"` acknowledges a false positive) and keeps the scan red until ruled.

## Architecture

The roll logic (under `api/`) is split into three layers joined by a **checkpoint
pipeline**: an **engine** (pure mechanism), a **rules layer** (interpretation), and a
**DSL** (rules-as-text). The engine never references any specific trait/talent/quality
by name: at fixed checkpoints it runs whatever effects a `Registry` holds, so the rule
set can be swapped without touching the engine.

> **Forward plan:** [ROADMAP.md](ROADMAP.md) — the unified refactor/build/migration
> plan: eight phases, each landing an Engine/DSL stage, a **deployed GitHub Pages
> increment**, and a **gradual Foundry increment** (skeleton → importer → packs →
> ActiveEffect mirror → distributable module; Lane C retired 2026-08-25 per OD-1 —
> the engine ships to Foundry only as the `rogue-trader-2e` vendored bundle now).
> Architecture rationale and the
> **DSL v2 schema** behind it: [DSL_ARCHITECTURE.md](DSL_ARCHITECTURE.md)
> (slots/flags/declarations, scoped facts, named pipelines, per-system policy
> objects, packages/layers, EncounterState↔ActiveEffect mirror).

```
api/lib (engine + rules + dsl)                                       api/data (rule content)
  dice.mjs        d100/damage math   rules/combat-actions.mjs native   data/weapons.json
  hit-locations.mjs  location tables rules/index.mjs  assembles reg     data/rules/weapon-qualities.dsl
  pipeline.mjs    checkpoints+Registry rules/_util.mjs quality parsing  data/rules/talents.dsl
  context.mjs     RollContext + log  dsl/{tokenizer,parser}.mjs → AST   data/rules/{traits,conditions}.dsl
  engine.mjs      orchestrates flow  dsl/{interpreter,compiler}.mjs     data/rules/{circumstances,configurations}.dsl
  actions.mjs     Actions taxonomy   rules/index.mjs registers actions  data/rules/{mechanics,actions,roll-tables}.dsl
```

Checkpoints (see `api/lib/pipeline.mjs`): `MODIFIERS`, `POST_ROLL`, `ON_MISS`, `HIT_COUNT_MULT`,
`HIT_COUNT_BONUS`, `PENETRATION`, `DAMAGE_POOL`, `DIE_ADJUST`, `DAMAGE_MODS`, `ON_HIT`, `PARRY`, `POST_PARRY`, `EVASION`. An effect is
`{ id, source, checkpoint, priority?, when?(ctx), apply(ctx) }` — `when` is the activation
predicate ("is this rule in effect right now?"), `apply` mutates the shared `RollContext`.
A DSL rule may have several `when … then …` **branches**, each compiling to its own effect
(e.g. Accurate adds one die at DoS≥3 and a second only at DoS≥5); branches share a `ruleId`
so one toggle controls them all.

### Trait DSL

Rule interpretations can be authored as text and compiled to effects. The built-in
weapon qualities are themselves authored this way in `api/data/rules/weapon-qualities.dsl`
(compiled at load time), which dogfoods the language. Pipeline: `tokenize → parse →
compile`. Predicates/expressions are evaluated over a **whitelisted** fact + function
table (`api/lib/dsl/interpreter.mjs`) — no `eval`/`Function` — so user-supplied rules are
safe to interpret. See `api/lib/dsl/grammar.md` for syntax. A rule may have several
`when … then …` branches. Example:

```
talent "Ambidextrous" tier 1 {
  on MODIFIERS
  priority 100
  when has_talent("Ambidextrous") and firing_offhand and not dual_wielding
    then cancel modifier "off_hand"
  when has_talent("Ambidextrous") and has_talent("Two-Weapon Wielder") and dual_wielding
    then set modifier "two_weapon" = -10
}
```

## Files

### `api/` — backend
- `api/server.mjs` — Express server (no deps beyond express); thin HTTP transport over `dispatch`; exports `app` for tests, listens only when run directly; serves the `ui/` static front-end
- `api/lib/api-router.mjs` — **transport-agnostic** `dispatch(method, path, body)` — the single source of truth for every `/api/*` endpoint, shared by the Express server and the static browser build
- `api/lib/pages-api.mjs` — static-build entry: patches `window.fetch` to answer `/api/*` from `dispatch` in-process (bundled into the GitHub Pages site)
- `api/lib/rules/sources.mjs` — the only filesystem touch: loads the `.dsl` rule files + `weapons.json`. The static build swaps in a generated inlined twin (esbuild alias) so the bundle carries the data with no `fs`.
- `api/lib/engine.mjs` — orchestrator + pure d100/damage/soak math; injectable RNG and registry (fully unit-testable). Re-exports the public surface.
- `api/lib/dice.mjs`, `api/lib/hit-locations.mjs` — pure primitives + DH2 location tables
- `api/lib/pipeline.mjs` — checkpoint constants, `Registry`, and the `runCheckpoint` runner (no rule content)
- `api/lib/context.mjs` — `RollContext` (shared state + audit `log`)
- `api/lib/rules/` — rule interpretations: `combat-actions.mjs` (native effects), `_util.mjs` (quality parsing), assembled by `index.mjs`
- `api/lib/actions.mjs` — the combat Actions taxonomy (type + subtypes like `attack`), populated from `actions.dsl` at load and read by `is_action`/`action_type`/`is_reaction`/`is_attack`/`action_subtype`
- `api/lib/dsl/` — trait DSL: `grammar.md` (spec), `tokenizer.mjs`, `parser.mjs` (→ AST + roll_table/action declarations), `interpreter.mjs` (whitelisted facts/actions), `compiler.mjs` (→ Effect/Table/Action), `docs.mjs` (reference metadata served at `/api/dsl-docs`)
- `api/data/rules/*.dsl` — rule content authored in the DSL, compiled into the default registry: `weapon-qualities.dsl`, `talents.dsl`, `traits.dsl` (DH2.0 traits), `conditions.dsl`, `circumstances.dsl`, `configurations.dsl` (Maximal), `mechanics.dsl` (Jam + craftsmanship), `actions.dsl` (the Actions taxonomy), `roll-tables.dsl` (Scatter/Haywire/Hallucinogenic)
- `api/lib/kernel.mjs` — the event kernel: the one way a ship's play state changes (see [DSL_ARCHITECTURE.md](DSL_ARCHITECTURE.md) §3.5)
- `api/lib/ship-actor.mjs`, `api/lib/ship-encounter.mjs` — a ship in play, and the version 2 encounter document with its routes
- `api/lib/scenario.mjs`, `api/lib/keyword-examples.mjs` — scenarios with forced dice and expectations, and the `example` tests of keyword blocks; `tools/run-scenarios.mjs` runs a directory of scenarios
- `api/lib/tables.mjs` — `resolveTable`: a roll on a `roll_table`, or a named row of it
- `api/lib/critical-damage.mjs` — crit table copied verbatim from the Foundry system
- `api/data/weapons.json` — generated from the codified DH2 corpus (provenance preserved per entry)
- `api/lib/rules/psychic-strength.mjs` — Table 6–1 push caps per psyker class + Psychic Bolt/Barrage/Storm/Blast hit counts (native rule data for the power.* pipeline)

### `ui/` — frontend
- `ui/` — multi-page UI: `index.html` (home/nav), `roll.html` (roller), `power.html` (Focus Power roller, Phase 6), `characters.html`, `builder.html`, `rules.html` (rule manager), `style.css` (shared), `rules-store.js` (localStorage rule store + server validation, shared by the roll & rules pages)

### `scripts/` — static build (GitHub Pages)
- `scripts/build-static.mjs` — `npm run build:static`: inlines the data, esbuild-bundles the engine + fetch shim into `docs/dh2-engine.js`, assembles `docs/` (see "Static / GitHub Pages build")
- `scripts/serve-static.mjs` — `npm run serve:static`: zero-dependency static server for previewing `docs/` with no API backend
- `.github/workflows/pages.yml` — CI: test → build → deploy `docs/` to GitHub Pages on push to `main`

### `api/test/` — Node built-in test runner (`node --test`)
- `engine.test.mjs` — deterministic rigged-dice tests for the roll engine (now exercising DSL-driven qualities)
- `pipeline.test.mjs` — checkpoint runner contract + registry extension (rules change rolls without engine edits)
- `dsl.test.mjs` — tokenizer + parser (text → AST), precedence, multi-branch rules, error reporting
- `dsl-compiler.test.mjs` — compiler + interpreter (AST → Effect), branch-per-effect, predicate/action evaluation, semantic validation
- `dsl-docs.test.mjs` — parity: the DSL reference documents exactly the engine's checkpoints/facts/functions
- `talents.test.mjs` — DSL talents end-to-end (Ambidextrous activation: dual-wield / off-hand gating)
- `categories.test.mjs` — rule kinds & alias normalisation; Condition/Circumstance activation + structured-Condition variables; built-in toggling; Accurate aim-gating
- `dsl-actions.test.mjs` — action-aware predicates (`is_action`/`action_type`/`is_reaction`) and the `action` declaration construct
- `firing-modes.test.mjs` — Configurations: Maximal via `configuration()`/`configs[]`, and `bump_quality`
- `target-effects.test.mjs` — on-hit effects: Concussive/Crippling tests & statuses, Corrosive, Felling, Flame/On Fire (incl. condition duration)
- `quality-extensions.test.mjs` — Overheats-overrides-Jam (suppress), Flexible (prevent_parry), Graviton, Darkness & Haywire-Field circumstances, Off-Hand as a Configuration
- `quality-extensions2.test.mjs` — Inaccurate (cancel aim), Lance (pen×DoS), Shocking, Snare, Scatter (range mods), Sanctified (Holy + Daemonic UT negation, atomic & stepped), Toxic/Toxified, Unbalanced/Unwieldy (parry), Power Field (`POST_PARRY` weapon destruction + Force immunity), Lance+Melta independent base-pen scaling, and the mutually-exclusive quality-conflict detector
- `unnatural.test.mjs` — Unnatural Characteristic (p.139): `rollTest` bonus DoS (⌈X/2⌉, success-only), to-hit WS/BS DoS, Strength → SB, Dodge Ag DoS → more hits evaded; and Talents/Traits as distinct taxonomy categories
- `phase0.test.mjs` — `dsl` pragma / `package` headers / rule `meta` provenance on effects & builtins; canonical `{name, level}` (string/object equivalence, `bump_quality` objects)
- `phase1.test.mjs` — scoped fact paths (`target.*`, `weapon.*`, `opposing_weapon.*`) + aliases; slot/flag/`declare` primitives and verb-sugar equivalence; `ceil`/`floor`/`half` and round-up `/`
- `phase2.test.mjs` — character schema v1 (validation, migration, `characterToCombatant`), `/api/character/*` endpoints, Google-Sheets & Roll20 adapters, cross-adapter engine round-trip
- `phase3.test.mjs` — `test.*` pipeline (test_name gating, Unnatural DoS, POST_ROLL effects, `/api/test` shape), `attack.` namespace normalisation, layered `replaces` overrides
- `phase4.test.mjs` — EncounterState + upkeep: On Fire burn, Toxified end-of-turn test (lazy on-fail damage), duration expiry + Haywire decay, Recharge cooldown lifecycle, Corrosive AP persistence across engagements, condition merge, /api/encounter/tick
- `phase6.test.mjs` — the power.* pipeline: psy strength ±10/pt and class push caps, doubles/push Phenomena triggers (100 = doubles), Phenomena → Perils chain with row conditions, class/sustaining/Warp-tainted modifiers, Favoured by the Warp / Warp Conduit / Warp Lock, opposed resist (double PR, tie ≠ win, Resistance/Bastion/Strong Minded through test.*), the Force rider dice, attack-mode hits, custom power.* rules, `/api/power` + `/api/options` + combatant fields
- `phase5.test.mjs` — the last four weapon qualities (Force psyker vs mundane, Indirect per-hit scatter + clamp, Smoke hit/miss/Blast-compose, Spray auto-hit / `avoids_hit` / natural-9 jam / Body-only) and the talent/trait tranche (Marksman, Mighty Shot, Crushing Blow, Precision Killer, Two-Weapon Master, Hatred, Auto-Stabilised vs Unbraced, Fear via `foe`, From Beyond, Sturdy; upkeep: Iron Jaw, Die Hard suppressing Blood Loss, Regeneration)
- `fire-modes.test.mjs` — attack actions as fire modes: Suppressing Fire semi/full (−20, per-2-DoS accrual vs RoF cap, Pinning zone even on a miss), the auto-fire 94+ jam (deferring to Best/Reliable), Swift/Lightning WS-bonus hit caps, the RAW talent-gate warnings, Lightning's Unbalanced/Unwieldy restriction, and the Half-Action taxonomy
- `name-normalization.test.mjs` — spelling-blind matching: `normName` folding, hasQuality/qualityLevel across spellings, camelCase quality driving its rule, snake_case talent/condition satisfying gates, `swift_attack` action canonicalisation, snake_case custom DSL vs standard input
- `dependencies.test.mjs` — the prerequisite checker: Lightning ← Swift Attack, skip-when-not-in-DSL, characteristic thresholds (checked when supplied, skipped when not), `anyOf` branches, Two-Weapon Master's compound prereqs, spelling-blind matching, advance-enumerated subjects (Hammer Blow), `/api/config/check`
- `roll-tables.test.mjs` — `roll_table` + `roll_on`: Scatter Diagram, Haywire (with field `area`), Hallucinogenic (test-gated)
- `craftsmanship-jam.test.mjs` — Jam mechanic + craftsmanship tiers (melee WS / ranged jam threshold)
- `parry-scatter.test.mjs` — Parry flow (Balanced/Defensive at PARRY) and Blast scatter/detonation on a miss
- `engagement.test.mjs`, `engagement-steps.test.mjs` — full + stepped (`/api/engage`) engagement resolution
- `ship-encounter.test.mjs` — the ship encounter document and its routes: new, apply, set, tick, and what each refuses
- `scenario.test.mjs` — scenarios: every kind of expectation and how it fails, unused forced dice, the shape checks, `/api/scenario/run` and `tools/run-scenarios.mjs`
- `kernel.test.mjs`, `ship-actor.test.mjs` — the event kernel (pools, intercepts, chains and their limits, statuses, counters, tables, tests) and the ship actor (component changes, derivation, rules bound to working parts)
- `ship-effects-grammar.test.mjs` — effect and intercept verbs, the `ship_change` checkpoints and their scopes
- `system-threading.test.mjs` — the rule system reaches every test of an engagement, the on-hit tests and upkeep; `ui-escape.test.mjs` — pages escape error text
- `no-corpus-content.test.mjs` — the scenario fixtures and every `*.test.mjs` (but this one) hold none of 20 well-known component and hull ids of the private corpus; it cannot find others
- `roll-script.test.mjs` — debug force-rolls: `rollScript` trace + face-forcing by index and by label, `unused()`, `seededRng`, and `seed` on the routes
- `critical-damage.test.mjs` — crit-table lookups, fuzzy location mapping, clamping
- `weapons-data.test.mjs` — integrity checks on the 144 weapon profiles
- `server.test.mjs` — HTTP endpoint tests (app booted on an ephemeral port)
- `helpers.mjs` — shared deterministic-RNG utilities (imported, not run as a test)
