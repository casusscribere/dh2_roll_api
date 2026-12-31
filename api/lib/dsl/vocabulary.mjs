/**
 * DH2 Trait DSL — the vocabulary (Stage 2, DSL_ARCHITECTURE.md F2/F8).
 *
 * THE single source of truth for every fact and function the DSL exposes. Each
 * entry is defined ONCE with its type, documentation, and per-scope getters;
 * from this table are derived:
 *   - the interpreter whitelists (FACTS / FUNCTIONS / scoped lookup) — interpreter.mjs
 *   - the human-readable reference (facts / functions lists) — docs.mjs
 * so the docs cannot drift from the code by construction.
 *
 * SCOPES: a predicate may read a fact through a scope path — `target.tb`,
 * `weapon.pen`, `opposing_weapon.has_quality("Force")`. The unscoped name is the
 * `attacker` scope (the acting side), preserving all v1 rules. Legacy prefixed
 * names (target_sb, opposing_has_quality, …) are declared as ALIASES onto
 * (scope, base) pairs and remain valid.
 */
import { d } from '../dice.mjs';
import { hasQuality, qualityLevel, normName } from '../rules/_util.mjs';
import { actionType, isReaction, isAction, actionHasSubtype } from '../actions.mjs';
import { LOSS_POOLS } from './typed-modifiers.mjs';

const num = (x) => Number(x) || 0;

/** Display name of a list entry (string or { name } object). */
export const nameOf = (x) => (x && typeof x === 'object') ? String(x.name ?? '') : String(x ?? '');
/** Normalised prefix membership over strings / named objects — spelling-blind
 *  ("Razor Sharp" ↔ "RazorSharp" ↔ "razor_sharp"; see normName). */
const hasNamed = (list, name) => (list ?? [])
    .some((x) => normName(nameOf(x)).startsWith(normName(name)));
/** First entry matching `name` (for reading structured variables). */
const findNamed = (list, name) => (list ?? [])
    .find((x) => normName(nameOf(x)).startsWith(normName(name)));

export const SCOPE_NAMES = ['attacker', 'target', 'weapon', 'opposing_weapon', 'ship', 'component', 'source', 'change', 'relation'];

/**
 * Facts. `scopes.attacker` (when present) is also the UNSCOPED getter.
 * A fact with no attacker getter is reachable only through its scope (or an alias).
 * `nullable` lists the scopes whose getter returns null when the context has no value.
 */
export const FACT_DEFS = [
    // --- weapon / actor ------------------------------------------------------
    { name: 'is_melee', type: 'bool', summary: 'The attack is a melee attack.', scopes: {
        attacker: (c) => !!c.isMelee, weapon: (c) => !!c.isMelee } },
    { name: 'is_ranged', type: 'bool', summary: 'The attack is a ranged attack.', scopes: {
        attacker: (c) => (c.isMelee === undefined ? true : !c.isMelee), weapon: (c) => (c.isMelee === undefined ? true : !c.isMelee) } },
    { name: 'pen', type: 'number', summary: 'The hit\'s base armour penetration. Meaningful at PENETRATION.', scopes: {
        attacker: (c) => c.pen ?? 0, weapon: (c) => c.pen ?? 0 } },
    { name: 'sb', type: 'number', summary: 'Strength Bonus (tens digit of Strength). Scoped: attacker (default) or target.', scopes: {
        attacker: (c) => c.strengthBonus ?? Math.floor(num(c.characteristics?.s) / 10),
        target: (c) => c.target?.strengthBonus ?? Math.floor(num(c.target?.strength) / 10) } },
    { name: 'tb', type: 'number', summary: 'Toughness Bonus (tens digit of Toughness). Scoped: attacker (default) or target.', scopes: {
        attacker: (c) => c.toughnessBonus ?? Math.floor(num(c.characteristics?.t) / 10),
        target: (c) => c.target?.toughnessBonus ?? Math.floor(num(c.target?.toughness) / 10) } },
    { name: 'bs_bonus', type: 'number', summary: 'Ballistic Skill bonus (tens digit of BS).', scopes: {
        attacker: (c) => Math.floor(num(c.characteristics?.bs) / 10) } },
    { name: 'ws_bonus', type: 'number', summary: 'Weapon Skill bonus (tens digit of WS).', scopes: {
        attacker: (c) => Math.floor(num(c.characteristics?.ws) / 10) } },
    // --- test / outcome ------------------------------------------------------
    { name: 'roll', type: 'number', summary: 'The d100 to-hit roll (1–100). Available from POST_ROLL onward.', scopes: {
        attacker: (c) => c.test?.roll ?? c.roll ?? 0 } },
    { name: 'dos', type: 'number', summary: 'Degrees of Success on the to-hit test (0 on a miss).', scopes: {
        attacker: (c) => c.test?.dos ?? c.dos ?? 0 } },
    { name: 'dof', type: 'number', summary: 'Degrees of Failure on the to-hit test (0 on a hit).', scopes: {
        attacker: (c) => c.test?.dof ?? c.dof ?? 0 } },
    { name: 'success', type: 'bool', summary: 'Whether the to-hit test passed. Available from POST_ROLL onward.', scopes: {
        attacker: (c) => c.test?.success ?? c.success ?? false } },
    // --- weapon mechanic / craftsmanship -------------------------------------
    { name: 'jam_threshold', type: 'number', summary: 'A ranged weapon jams on a roll greater than this (default 96 → jams on 97+). Adjusted by Reliable/Unreliable and craftsmanship; 100 = never jams.', scopes: {
        attacker: (c) => c.jamThreshold ?? 96, weapon: (c) => c.jamThreshold ?? 96 } },
    { name: 'craftsmanship', type: 'string', summary: 'Craftsmanship: "Poor", "Common", "Good", or "Best". Scopes: attacker/weapon (the weapon); component (ship_build.COMPONENTS: the part\'s Component Craftsmanship, Battlefleet Koronus — an Into the Storm upgrade\'s quality reads here too; "Common" when it has none. Was component.quality, renamed GM 2026-12-21).', scopes: {
        attacker: (c) => c.craftsmanship ?? 'Common', weapon: (c) => c.craftsmanship ?? 'Common',
        component: (c) => { const q = String(c.part?.craftsmanship ?? c.part?.quality ?? '').trim().toLowerCase(); return q ? q[0].toUpperCase() + q.slice(1) : 'Common'; } } },
    // --- action context -------------------------------------------------------
    { name: 'action', type: 'string', summary: 'The current action name, e.g. "Standard Attack", "Called Shot", "Parry", "Dodge" — set in every flow including reactions.', scopes: {
        attacker: (c) => c.action ?? '' } },
    { name: 'test_name', type: 'string', summary: 'The generic test\'s name/tag in the test.* pipeline (e.g. "Fear", "Athletics", "Acquisition") — "" outside it. Gate test-affecting rules on it: when test_name == "Fear" …', scopes: {
        attacker: (c) => c.testName ?? '' } },
    { name: 'action_type', type: 'string', summary: 'The current action\'s type: "Half" | "Full" | "Reaction" | "Free" (from the Actions taxonomy), or "" if unknown.', scopes: {
        attacker: (c) => actionType(c.action) } },
    { name: 'is_attack', type: 'bool', summary: 'The current action carries the "attack" subtype (the key designation, e.g. Standard Attack, Charge). Used by Defensive (-10 to attacks) and many others.', scopes: {
        attacker: (c) => actionHasSubtype(c.action, 'attack') } },
    { name: 'range', type: 'string', nullable: ['relation'], summary: 'The range band, e.g. "Short Range", "Point Blank", "Melee". Scope relation: the distance to the other ship in void units, a number; null when it is not known.', scopes: {
        attacker: (c) => c.rangeBand ?? '', relation: (c) => c.relation?.range ?? null } },
    { name: 'aim', type: 'number', summary: 'Aim bonus value applied (0 = none, 10 = half, 20 = full).', scopes: {
        attacker: (c) => c.aimValue ?? 0 } },
    { name: 'half_aim', type: 'bool', summary: 'Aiming as a Half Action (Aim dropdown = Half, or a "Half Aim" status). The aim bonus is +10.', scopes: {
        attacker: (c) => c.aimValue === 10 || hasNamed(c.statuses, 'Half Aim') } },
    { name: 'full_aim', type: 'bool', summary: 'Aiming as a Full Action (Aim dropdown = Full, or a "Full Aim" status). The aim bonus is +20.', scopes: {
        attacker: (c) => c.aimValue === 20 || hasNamed(c.statuses, 'Full Aim') } },
    { name: 'location', type: 'string', summary: 'The current hit location (e.g. "Head"). Meaningful in the per-hit damage stages. Scope component (ship_build): where the part is fitted ("prow", "essential", "hull", …).', scopes: {
        attacker: (c) => c.location ?? '', component: (c) => String(c.part?.location ?? '') } },
    { name: 'damage_type', type: 'string', summary: 'The weapon damage type: Impact, Energy, Explosive, or Rending (rules may override it, e.g. Sanctified → Holy).', scopes: {
        attacker: (c) => c.damageType ?? '', weapon: (c) => c.damageType ?? '' } },
    { name: 'hit_index', type: 'number', summary: 'Zero-based index of the current hit in a multi-hit attack.', scopes: {
        attacker: (c) => c.hitIndex ?? 0 } },
    // --- per-hit target outcome (ON_HIT) --------------------------------------
    { name: 'damage_dealt', type: 'number', summary: 'This hit\'s total damage (before soak). Meaningful at ON_HIT.', scopes: {
        attacker: (c) => c.damageDealt ?? 0 } },
    { name: 'wounds', type: 'number', summary: 'Wounds this hit inflicted after soak. Meaningful at ON_HIT.', scopes: {
        attacker: (c) => c.woundsInflicted ?? 0 } },
    // --- target-only bases (reachable via target.* or the legacy aliases) -----
    { name: 'armour', type: 'number', summary: 'The struck location\'s current Armour Points (base AP minus any already corroded this attack; 0 if unarmoured). Read at ON_HIT. Scope: target.', scopes: {
        target: (c) => c.targetArmour ?? num(c.target?.armour) } },
    { name: 'unnatural_toughness', type: 'number', summary: 'The target\'s Unnatural Toughness bonus (added to TB when soaking; Felling reduces it). 0 if none. Scope: target.', scopes: {
        target: (c) => num(c.target?.unnaturalToughness) } },
    // --- opposing weapon (Parry context) --------------------------------------
    { name: 'present', type: 'bool', summary: 'In a Parry, an opposing (attacking) weapon was supplied (the engagement provides it). Scope: opposing_weapon. Guards Power Field on a bare /api/parry test.', scopes: {
        opposing_weapon: (c) => !!c.opposingProvided } },
    // --- psyker (Force weapons — static half; the Focus Power rider is Phase 6) --
    { name: 'psy_rating', type: 'number', summary: 'The attacker\'s psy rating (from attacker.psyRating; 0 = not a psyker). Force weapons add it to damage and penetration in a psyker\'s hands (p.145).', scopes: {
        attacker: (c) => Number(c.psyRating) || 0 } },
    { name: 'is_psyker', type: 'bool', summary: 'The attacker has a psy rating > 0.', scopes: {
        attacker: (c) => (Number(c.psyRating) || 0) > 0 } },
    // --- power.* pipeline (Phase 6): the Focus Power flow ---------------------
    { name: 'effective_psy_rating', type: 'number', summary: 'power.*: the psy rating the power manifests at — the psyker\'s chosen strength (≤ base, or above it when pushing) plus any rule bonuses (`set effective_psy_rating += …`) minus the sustaining reduction. 0 outside the power pipeline.', scopes: {
        attacker: (c) => num(c.finalPsyRating) } },
    { name: 'push', type: 'number', summary: 'power.*: points the chosen effective psy rating exceeds the base rating (0 = not pushing). Each point is −10 on the Focus Power test (p.194).', scopes: {
        attacker: (c) => num(c.push) } },
    { name: 'is_pushing', type: 'bool', summary: 'power.*: the psyker is pushing (effective psy rating above base) — Phenomena trigger on anything but doubles (p.194).', scopes: {
        attacker: (c) => num(c.push) > 0 } },
    { name: 'psyker_class', type: 'string', summary: 'power.*: the psyker\'s class per Table 6–1 (p.195): "bound" (sanctioned), "unbound" (wyrds, unsanctioned), "daemonic". "" outside the power pipeline.', scopes: {
        attacker: (c) => c.psykerClass ?? '' } },
    { name: 'sustained', type: 'number', summary: 'power.*: how many powers the psyker is currently sustaining (p.198).', scopes: {
        attacker: (c) => num(c.sustained) } },
    { name: 'power_name', type: 'string', summary: 'power.*: the name of the power being manifested (e.g. "Smite", "Force Weapon"). Prefer is_power("…") for spelling-blind matching.', scopes: {
        attacker: (c) => c.powerName ?? '' } },
    { name: 'is_doubles', type: 'bool', summary: 'power.POST_ROLL onward: the Focus Power d100 came up doubles (tens = ones; 100 counts). The normal Phenomena trigger.', scopes: {
        attacker: (c) => !!c.doubles } },
    { name: 'phenomena', type: 'bool', summary: 'power.POST_ROLL onward: Psychic Phenomena are (currently) going to be rolled. Rules may `flag phenomena` / `flag no_phenomena` at POST_ROLL to override.', scopes: {
        attacker: (c) => !!c.phenomenaTriggered } },
    { name: 'phenomena_roll', type: 'number', summary: 'power.PHENOMENA onward: the modified Table 6–2 result (75+ = Perils). 0 if none.', scopes: {
        attacker: (c) => num(c.phenomenaRoll) } },
    { name: 'perils_roll', type: 'number', summary: 'power.PERILS onward: the modified Table 6–3 result. 0 if none.', scopes: {
        attacker: (c) => num(c.perilsRoll) } },
    { name: 'opposed_won', type: 'bool', summary: 'power.EFFECT (opposed powers): the psyker passed AND out-degreed the resister (p.195). False for unopposed powers.', scopes: {
        attacker: (c) => !!c.opposedWon } },
    { name: 'opposed_dos', type: 'number', summary: 'power.EFFECT (opposed powers): the resister\'s degrees of success (0 on a failed resist).', scopes: {
        attacker: (c) => num(c.opposedDos) } },
    // --- combat state ----------------------------------------------------------
    { name: 'dual_wielding', type: 'bool', summary: 'Wielding two weapons this turn — the "DualWield (main hand)" configuration, or the legacy combat.dualWielding flag.', scopes: {
        attacker: (c) => !!c.combat?.dualWielding || hasNamed(c.configs ?? c.firingModes, 'DualWield (main hand)') } },
    { name: 'firing_offhand', type: 'bool', summary: 'This attack uses the off-hand weapon — the "DualWield (off-hand)" configuration, or the legacy combat.firingOffhand flag.', scopes: {
        attacker: (c) => !!c.combat?.firingOffhand || hasNamed(c.configs ?? c.firingModes, 'DualWield (off-hand)') } },
    { name: 'firing_both', type: 'bool', summary: 'Firing both weapons this turn (set via combat.firingBoth).', scopes: {
        attacker: (c) => !!c.combat?.firingBoth } },
    { name: 'system', type: 'string', summary: 'The rule system in force ("dh2", "rt1", "rt2"): the policy object the request selected (POLICIES, lib/policies.mjs). Gate behaviour that differs between lines on it.', scopes: {
        attacker: (c) => String(c.system ?? 'dh2') } },
    // --- ship_build pipeline (RT voidships): the part being read and the ship --
    { name: 'working', type: 'bool', summary: 'ship_build.COMPONENTS: the part is working: not Disabled (GM ruling V39, 2026-12-21 — a depressurised or burning part still works; RT Core p.223). Stat effects need NOT gate on it: the engine counts a broken part\'s contributions in the nominal line and leaves them out of the current one. Use it for effects that exist only while broken (or only while working, in both lines). Scope: component.', scopes: {
        component: (c) => c.part?.working !== false && !partDisabled(c.part) } },
    { name: 'state', type: 'string', summary: 'ship_build: the part\'s Component State on the RT Core ladder (p.222): "intact", "unpowered", "damaged" or "destroyed" (worse replaces better). Depressurised and On fire are separate flags. Scope: component.', scopes: {
        component: (c) => partState(c.part) } },
    { name: 'disabled', type: 'bool', summary: 'ship_build: the part is Disabled — set directly (BFK p.115: "stopped working for some reason, and must be repaired") or automatically while it is unpowered, damaged or destroyed (GM ruling V39). Scope: component.', scopes: {
        component: (c) => partDisabled(c.part) } },
    { name: 'depressurised', type: 'bool', summary: 'ship_build: the part is depressurised (RT Core p.223). A flag beside the ladder: the part still works for crew in void-suits. Scope: component.', scopes: {
        component: (c) => !!c.part?.depressurised } },
    { name: 'on_fire', type: 'bool', summary: 'ship_build: the part is on fire (RT Core p.223). A flag beside the ladder, like depressurised (GM ruling V40); any burning part puts the ship under the Fire Aboard condition. Scope: component.', scopes: {
        component: (c) => !!c.part?.onFire } },
    { name: 'variable', type: 'number', summary: 'ship_build.COMPONENTS: the part\'s variable amount (e.g. Power allocated to Field Bracing); 0 if none — check component.has_variable. Scope: component.', scopes: {
        component: (c) => num(c.part?.variable) } },
    { name: 'has_variable', type: 'bool', summary: 'ship_build.COMPONENTS: the part has a variable amount set. Scope: component.', scopes: {
        component: (c) => c.part?.variable !== undefined && c.part?.variable !== null } },
    { name: 'house_rules', type: 'bool', summary: 'ship_build: the campaign\'s house rules are switched on for this stat line. Scope: ship.', scopes: {
        ship: (c) => !!c.ship?.houseRules } },
    { name: 'has_hull', type: 'bool', summary: 'ship_build: the ship has a hull with a stat block (else hull stats are unknown and stay blank). Scope: ship.', scopes: {
        ship: (c) => !!c.ship?.hull?.stats } },
    { name: 'first_only', type: 'bool', summary: 'ship_build.MODIFIERS: this source keeps only the first modifier its text gives (a card ability, a printed modifier line). Scope: component.', scopes: {
        component: (c) => !!c.part?.firstOnly } },
    { name: 'is_hull', type: 'bool', summary: 'ship_build: the part is the hull itself. Scope: component.', scopes: {
        component: (c) => !!c.part?.isHull } },
    { name: 'in_weapon_slot', type: 'bool', summary: 'ship_build: the part is fitted in a weapon slot (prow, dorsal, port, starboard, keel, aft). Scope: component.', scopes: {
        component: (c) => ['prow', 'dorsal', 'port', 'starboard', 'keel', 'aft'].includes(c.part?.location) } },
    { name: 'category', type: 'string', summary: 'ship_build: the hull class letter — T, R, F, LC, C, BC, GC, or U (unknown). Scope: ship.', scopes: {
        ship: (c) => String(c.ship?.category ?? 'U') } },
    { name: 'template', type: 'bool', summary: 'ship_build: the ship is a template — a design whose choices may stay open (choose-from weapons, a faction rule to pick), not one built ship. Scope: ship.', scopes: {
        ship: (c) => !!c.ship?.template } },
    { name: 'hull_name', type: 'string', summary: 'ship_build: the ship\'s hull as it names it ("Kestrel-class Frigate"); "" if none. Scope: ship.', scopes: {
        ship: (c) => String(c.ship?.hull?.label ?? '') } },
    { name: 'hull_record', type: 'string', summary: 'ship_build: the hull record\'s name; "" if none. Scope: ship.', scopes: {
        ship: (c) => String(c.ship?.hull?.name ?? '') } },
    { name: 'has_capacity', type: 'bool', summary: 'ship_build: the hull record prints a Weapon Capacity. Scope: ship.', scopes: {
        ship: (c) => !!c.ship?.hull?.capacity } },
    { name: 'capacity_printed', type: 'string', summary: 'ship_build: the hull\'s Weapon Capacity as printed ("Prow 1, Port 1, Starboard 1"). Scope: ship.', scopes: {
        ship: (c) => String(c.ship?.hull?.capacityPrinted ?? '') } },
    { name: 'fire_aboard', type: 'bool', summary: 'ship_build: the ship condition Fire Aboard holds — some part is on fire, or (simplified rules, BFK p.115) the condition was set on the ship itself (GM ruling V40). Scope: ship.', scopes: {
        ship: (c) => shipConditions(c.ship).includes('Fire Aboard') } },
    { name: 'simplified_rules', type: 'bool', summary: 'ship_build: the ship uses BFK\'s simplified NPC rules (p.114–115): Fire Aboard is a ship condition with its own effects and components do not catch fire. Scope: ship.', scopes: {
        ship: (c) => !!c.ship?.simplifiedRules } },
    { name: 'faction', type: 'string', summary: 'ship_build: the vessel\'s Faction tag ("Imperium", "Ork", …; "" if none). Special rules attached to a faction apply to every vessel with that tag. Scope: ship.', scopes: {
        ship: (c) => String(c.ship?.faction ?? '') } },
    { name: 'variant', type: 'string', summary: 'ship_build: the hull classes of the profile (variant) the part is fitted as, e.g. "transport" or "cruiser,battlecruiser"; "" if unknown. Scope: component.', scopes: {
        component: (c) => (Array.isArray(c.part?.variant) ? c.part.variant : String(c.part?.variant ?? '').split(',')).map(classWord).filter(Boolean).join(',') } },
    { name: 'type', type: 'string', summary: 'ship_build: the part\'s component type ("Void Shields", "Plasma Drive", "Macrobattery", …; "" if unknown). Scope: component.', scopes: {
        component: (c) => String(c.part?.type ?? c.part?.role ?? '') } },
    { name: 'hull_class', type: 'string', summary: 'ship_build: the hull class ("transport", "raider", "frigate", "light_cruiser", "cruiser", …; "" if unknown). Scope: ship.', scopes: {
        ship: (c) => String(c.ship?.hull?.hullClass ?? '') } },
    // --- a ship in play (ship_change.*, upkeep.ROUND_*): the change in hand and the other ship ---
    { name: 'kind', type: 'string', summary: 'ship_change: what the change is: "lose", "restore", "component", "status", "clear_status" or "counter"; "" when there is none. Scope: change.', scopes: {
        change: (c) => String(c.change?.kind ?? '') } },
    { name: 'pool', type: 'string', summary: 'ship_change: the pool a loss or restore changes ("integrity", "population", "morale"); "" for other changes. Scope: change. (The function pool("…") reads a pool\'s value.)', scopes: {
        change: (c) => String(c.change?.pool ?? '') } },
    { name: 'amount', type: 'number', summary: 'ship_change: how much is lost or restored; at AFTER, what was applied. 0 for other changes. Scope: change.', scopes: {
        change: (c) => num(c.change?.amount) } },
    { name: 'cause', type: 'string', summary: 'ship_change: the cause a loss names (`lose morale 2 cause "fire"`); "" if none. Scope: change.', scopes: {
        change: (c) => String(c.change?.cause ?? '') } },
    { name: 'to', type: 'string', summary: 'ship_change: what the change leads to: the component\'s new state ("damaged") or the flag it gains ("on_fire"), or the name of the status or counter; "" if none of these. A status and a counter may share a name, so test change.kind too: change.kind == "counter" and change.to == "hits". Scope: change.', scopes: {
        change: (c) => String(c.change?.to ?? '') } },
    { name: 'flag', type: 'string', summary: 'ship_change: the component flag that changes ("on_fire", "depressurised", "disabled"); "" if none. Scope: change.', scopes: {
        change: (c) => String(c.change?.flag ?? '') } },
    { name: 'gained', type: 'bool', summary: 'ship_change: the change raises a component flag (`gains`): change.flag == "on_fire" and change.gained. False when it clears one (`loses`) and for every other change. Scope: change.', scopes: {
        change: (c) => c.change?.gained === true } },
    { name: 'arc', type: 'string', nullable: ['relation'], summary: 'The arc of this ship the other ship is in ("prow", "port", "starboard", "aft"); null when it is not known. Scope: relation.', scopes: {
        relation: (c) => c.relation?.arc ?? null } },
    { name: 'facing', type: 'string', nullable: ['relation'], summary: 'The side the other ship turns to this one ("prow", "port", "starboard", "aft"); null when it is not known. Scope: relation.', scopes: {
        relation: (c) => c.relation?.facing ?? null } },
];
// `source` is the other ship (the one an effect comes from): every `ship` fact, read from ctx.sourceShip.
for (const { scopes } of FACT_DEFS) if (scopes.ship) scopes.source = (c) => scopes.ship({ ship: c.sourceShip });

/** dsl 3: the legacy prefixed fact aliases (target_sb, target_armour,
 *  opposing_present, …) were REMOVED — use the scoped paths (target.sb, …).
 *  tools/migrate-dsl.mjs rewrites old text. */
export const FACT_ALIASES = {};

// ---------------------------------------------------------------------------
// Function parameters (the call CONTRACT).
//
// Each function declares its parameters ONCE, in order. From `params` are
// derived (below): the documented `signature` string, and FUNCTION_ARITY —
// the { min, max } the compiler enforces at load time. There is deliberately no
// second arity table to drift out of step with the docs.
//
//   str(name)  a string literal argument, rendered "Name" in the signature
//   val(name)  any expression, rendered bare
//   opt(p)     marks a parameter OPTIONAL — allowed ONLY where the
//              implementation defines a value for the omitted case.
//
// On optionality: `default` is optional for circumstance_severity /
// condition_severity / condition_duration, whose getters wrap it in num() so an
// omitted default is a well-defined 0. It is REQUIRED for quality_level /
// trait_level, whose getters pass the fallback straight through — omitting it
// returns `undefined`, and `set pen += undefined` writes NaN into the context
// (finding D-2). Optional parameters must be trailing.
// ---------------------------------------------------------------------------
const str = (name) => ({ name, kind: 'string', optional: false });
const val = (name) => ({ name, kind: 'value', optional: false });
const opt = (p) => ({ ...p, optional: true });
/** A string from a fixed list (a literal is checked at load), exactly one of its names. */
const one = (name, names) => ({ ...str(name), oneOf: names, single: true });

const renderParams = (params) => {
    const req = params.filter((p) => !p.optional);
    const show = (p) => (p.kind === 'string' ? `"${p.name}"` : p.name);
    const tail = params.slice(req.length);
    return `${req.map(show).join(', ')}${tail.length ? `[, ${tail.map(show).join(', ')}]` : ''}`;
};

/** The ship facts a ship_build.HULL run declares (hull keywords, 2026-12-22): built-in components, hull-class grants,
 *  changes to other components' numbers, ship actions and action bonuses, and the switches rules asked about. */
export const emptyShipFacts = () => ({ builtIns: [], grants: [], componentModifiers: [], actions: [], actionModifiers: [], toggles: [] });
/** The facts in force for this context: computed for the ship (ctx.facts) or brought in by the caller (ship.facts). */
const factsOf = (c) => c.facts ?? c.ship?.facts ?? null;
const CLASS_WORDS = { t: 'transport', r: 'raider', f: 'frigate', lc: 'light_cruiser', c: 'cruiser', bc: 'battlecruiser', gc: 'grand_cruiser' };
/** Slot names and hull classes a rule may name (checked at compile time by slot() / hull_at_least() / hull_at_most()). */
export const SLOT_NAMES = ['prow', 'dorsal', 'port', 'starboard', 'keel', 'aft', 'essential', 'supplemental'];
/** The slots a `declare builtin … at "prow,port"` names: lower case, each once. */
export const slotsOf = (at) => [...new Set(String(at ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))];
/** The most it may name: as many as there are. */
export const MAX_BUILTIN_SLOTS = SLOT_NAMES.length;
export const HULL_CLASSES = ['transport', 'raider', 'frigate', 'light_cruiser', 'cruiser', 'battlecruiser', 'grand_cruiser'];
const hullRank = (c) => { const a = HULL_CLASSES.indexOf(classWord(c.ship?.category ?? '')); return a >= 0 ? a : HULL_CLASSES.indexOf(classWord(c.ship?.hull?.hullClass ?? '')); };
const classWord = (x) => { const k = String(x).trim().toLowerCase().replace(/[\s-]+/g, '_'); return CLASS_WORDS[k] ?? k; };
/** A switch a rule reads: the ship's setting (ship.toggles[label]) or the rule's default; every read is registered so
 *  the consumer can list the switch whatever its value. */
function readToggle(c, label, dflt) {
    const name = String(label);
    const set = c.ship?.toggles ?? {};
    const value = Object.hasOwn(set, name) ? !!set[name] : !!dflt;
    const seen = (c.togglesSeen ??= []);
    if (!seen.some((t) => t.label === name)) seen.push({ label: name, default: !!dflt, value, rule: c.ruleName ?? null });
    return value;
}

/** Functions. Same shape: per-scope implementations, attacker = unscoped. */
// --- voidship component states and ship conditions (GM rulings V13, V39, V40; 2026-12-21) ---
export const COMPONENT_STATES = ['intact', 'unpowered', 'damaged', 'destroyed'];
/** The part's rung on the RT Core ladder (p.222); anything else, no state given included, reads as intact. A legacy
 *  `working: false` is no state: newShipActor makes such a part Disabled. */
export function partState(p) {
    const s = String(p?.state ?? '').toLowerCase();
    return COMPONENT_STATES.includes(s) ? s : 'intact';
}
/** Disabled: set directly, or automatically while unpowered, damaged or destroyed (V39). */
export function partDisabled(p) {
    return !!p?.disabled || ['unpowered', 'damaged', 'destroyed'].includes(partState(p));
}
/** Whole-ship conditions: those set on the ship (Crippled, …) plus Fire Aboard while any part burns (V40). */
export function shipConditions(ship) {
    const out = [...(ship?.conditions ?? [])].map(String);
    if (!out.includes('Fire Aboard') && (ship?.parts ?? []).some((p) => p.onFire)) out.push('Fire Aboard');
    return out;
}
/** The structured conditions in force: those of the context or its actor, or in ship_build those of a ship in play. */
const statusesOf = (c) => c.statuses ?? c.actor?.statuses ?? c.ship?.statuses;
/** Did the change in hand move this pool (before and after known) in a way `test` accepts? */
const moved = (c, pool, test) => c.change?.pool === pool && typeof c.change.before === 'number' && typeof c.change.after === 'number'
    && test(c.change.before, c.change.after);
/** A part's flat Origin tags, lower-cased. */
function partTags(p) {
    return (p?.originTags ?? p?.origin_tags ?? []).map((t) => String(t).toLowerCase());
}

const FUNCTION_DEFS_RAW = [
    { name: 'has_quality', params: [str('Name')], returns: 'bool', summary: 'Weapon has the named quality. Prefix match — "Proven (3)" matches has_quality("Proven"). Scopes: attacker/weapon (default) or opposing_weapon (the parried weapon).', scopes: {
        attacker: (c, [n]) => hasQuality(c.qualities, String(n)),
        weapon: (c, [n]) => hasQuality(c.qualities, String(n)),
        opposing_weapon: (c, [n]) => hasQuality(c.opposingQualities, String(n)) } },
    { name: 'quality_level', params: [str('Name'), val('default')], returns: 'number', summary: 'Numeric level parsed from a quality like "Proven (3)" → 3; returns default if absent/unnumbered.', scopes: {
        attacker: (c, [n, d]) => qualityLevel(c.qualities, String(n), d),
        weapon: (c, [n, d]) => qualityLevel(c.qualities, String(n), d),
        opposing_weapon: (c, [n, d]) => qualityLevel(c.opposingQualities, String(n), d) } },
    { name: 'has_talent', params: [str('Name')], returns: 'bool', summary: 'Character has the named talent (from the attack\'s talents[] list). Prefix match — the sub-specialty mechanism: has_talent("Weapon Training") matches every specialization (built-in keywords and user-entered text alike), while has_talent("Weapon Training (Las)") or has_talent("Peer (Occult Scholars)") gates on that one spec.', scopes: {
        attacker: (c, [n]) => hasNamed(c.talents ?? c.actor?.talents, n) } },
    { name: 'has_trait', params: [str('Name')], returns: 'bool', summary: 'Character/creature has the named DH2.0 trait (from traits[]). Prefix match — "Brutal Charge (3)" matches has_trait("Brutal Charge"). Scopes: attacker (default) or target (e.g. target.has_trait("Daemonic") — Sanctified).', scopes: {
        attacker: (c, [n]) => hasNamed(c.traits ?? c.actor?.traits, n),
        target: (c, [n]) => hasNamed(c.target?.traits, n) } },
    { name: 'trait_level', params: [str('Name'), val('default')], returns: 'number', summary: 'Numeric level parsed from a trait like "Brutal Charge (3)" → 3; returns default if absent/unnumbered. Scopes: attacker (default) or target.', scopes: {
        attacker: (c, [n, d]) => qualityLevel(c.traits, String(n), d),
        target: (c, [n, d]) => qualityLevel(c.target?.traits, String(n), d) } },
    { name: 'has_condition', params: [str('Name')], returns: 'bool', summary: 'A named Condition is active on the character (from conditions[] / statuses[]), e.g. "On Fire", "Full Aim", "Stunned". In ship_build it reads the ship\'s conditions — whole-ship states: Crippled, and Fire Aboard while any part is on fire (GM rulings V13, V40); for a ship in play also the statuses it has gained.', scopes: {
        attacker: (c, [n]) => (c.ship ? shipConditions(c.ship).some((x) => normName(x) === normName(n))
            : hasNamed(c.statuses ?? c.actor?.statuses, n)) } },
    { name: 'has_circumstance', params: [str('Name')], returns: 'bool', summary: 'A named environmental Circumstance is in effect (from circumstances[]). In ship_build it reads the ship\'s circumstances (ship.circumstances, set by the GM or, in Foundry, by environmental cues such as auras): conditional effects ("+10 Detection while in orbit") gate on it and count only while it holds. With buildShip({ conditional: true }) a circumstance not in force still lets the branch run, and its contributions are kept as "conditional" (listed, never counted). Replaces the voidship-only situation() (GM 2026-12-21).', scopes: {
        attacker: (c, [n]) => {
            if (!c.ship) return hasNamed(c.circumstances ?? c.actor?.circumstances, n);
            if ((c.ship.circumstances ?? c.ship.situations ?? []).includes(String(n))) return true;
            if (c.collectConditional) { c.pendingCircumstance = String(n); return true; }
            return false;
        } } },
    { name: 'circumstance_severity', params: [str('Name'), opt(val('default'))], returns: 'number', summary: 'Severity of a structured Circumstance in circumstances[] (e.g. the Haywire Field strength 1–5), or default.', scopes: {
        attacker: (c, [n, d]) => findNamed(c.circumstances ?? c.actor?.circumstances, n)?.severity ?? num(d) } },
    { name: 'configuration', params: [str('Name')], returns: 'bool', summary: 'A per-character Configuration toggle is on (from configs[] / firingModes[]), e.g. configuration("Maximal").', scopes: {
        attacker: (c, [n]) => hasNamed(c.configs ?? c.firingModes, n) } },
    { name: 'is_action', params: [str('Name')], returns: 'bool', summary: 'The current action is the named one (case-insensitive), e.g. is_action("Parry"). Works in every flow including reactions.', scopes: {
        attacker: (c, [n]) => isAction(c.action, n) } },
    { name: 'is_test', params: [str('Name')], returns: 'bool', summary: 'The generic test (test.* pipeline) is the named one, spelling-blind — is_test("Tech-Use") matches testName "tech_use"/"TechUse". THE way to write "+X to <skill>" item/talent rules: when is_test("Tech-Use") [and <condition>] then add modifier "…" = X.', scopes: {
        attacker: (c, [n]) => normName(c.testName ?? '') === normName(n) } },
    { name: 'is_power', params: [str('Name')], returns: 'bool', summary: 'power.*: the power being manifested is the named one, spelling-blind — is_power("Force Weapon") gates the Force rider (p.145).', scopes: {
        attacker: (c, name) => normName(c.powerName ?? '') === normName(name) } },
    { name: 'is_reaction', params: [], returns: 'bool', summary: 'The current action is a Reaction (Parry, Dodge, …).', scopes: {
        attacker: (c) => isReaction(c.action) } },
    { name: 'action_subtype', params: [str('Name')], returns: 'bool', summary: 'The current action carries the named subtype (declared via `subtype`/`attack` on the action). `is_attack` is shorthand for action_subtype("attack").', scopes: {
        attacker: (c, [n]) => actionHasSubtype(c.action, n) } },
    { name: 'condition_severity', params: [str('Name'), opt(val('default'))], returns: 'number', summary: 'Severity of a structured Condition in conditions[] (e.g. Crippled severity), or default.', scopes: {
        attacker: (c, [n, d]) => findNamed(statusesOf(c), n)?.severity ?? num(d) } },
    { name: 'condition_duration', params: [str('Name'), opt(val('default'))], returns: 'number', summary: 'Remaining duration (rounds) of a structured Condition in conditions[], or default.', scopes: {
        attacker: (c, [n, d]) => findNamed(statusesOf(c), n)?.duration ?? num(d) } },
    { name: 'condition_location', params: [str('Name')], returns: 'string', summary: 'Hit location a structured Condition in conditions[] is bound to, or "".', scopes: {
        attacker: (c, [n]) => findNamed(statusesOf(c), n)?.location ?? '' } },
    { name: 'tens', params: [val('n')], returns: 'number', summary: 'The tens digit of n, i.e. floor(n / 10).', scopes: {
        attacker: (c, [n]) => Math.floor(num(n) / 10) } },
    { name: 'is_natural', params: [val('n')], returns: 'bool', summary: 'True if the d100 roll equals n exactly.', scopes: {
        attacker: (c, [n]) => (c.test?.roll ?? c.roll) === n } },
    { name: 'chance', params: [val('n')], returns: 'bool', summary: 'Rolls a d100 (label "chance" in the roll trace); true when the roll is n or less — chance(25) is a 25% chance. Every evaluation rolls a new die, and `and` / `or` skip it when the left side already decides.', scopes: {
        attacker: (c, [n]) => d(100, c.rng, 'chance') <= num(n) } },
    // --- arithmetic helpers (Stage 3 — DH2 p.18: fractions round UP by default) ---
    { name: 'ceil', params: [val('n')], returns: 'number', summary: 'Round n up to the nearest integer.', scopes: {
        attacker: (c, [n]) => Math.ceil(Number(n) || 0) } },
    { name: 'floor', params: [val('n')], returns: 'number', summary: 'Round n down to the nearest integer.', scopes: {
        attacker: (c, [n]) => Math.floor(Number(n) || 0) } },
    { name: 'half', params: [val('n')], returns: 'number', summary: 'Half of n, rounded UP — the DH2 default rounding (p.18), e.g. half(3) = 2.', scopes: {
        attacker: (c, [n]) => Math.ceil((Number(n) || 0) / 2) } },
    { name: 'min', params: [val('a'), val('b')], returns: 'number', summary: 'The smaller of a and b — a cap, e.g. min(component.variable * 2, 6).', scopes: {
        attacker: (c, [a, b]) => Math.min(num(a), num(b)) } },
    { name: 'max', params: [val('a'), val('b')], returns: 'number', summary: 'The larger of a and b — a floor, e.g. max(0, stat("armour") - 12).', scopes: {
        attacker: (c, [a, b]) => Math.max(num(a), num(b)) } },
    { name: 'stat', params: [str('Name')], returns: 'number', summary: 'ship_build: a ship stat ("armour", "shields", …). At DERIVED, the folded value; before it, the base value. 0 when unknown — check has_stat.', scopes: {
        attacker: (c, [n]) => num(c.shipStats?.[String(n)]) } },
    { name: 'has_stat', params: [str('Name')], returns: 'bool', summary: 'ship_build: the ship stat has a value (a hull without a stat block leaves Speed, Armour, … unknown; Void Shields are known only once a component provides them).', scopes: {
        attacker: (c, [n]) => c.shipStats?.[String(n)] !== null && c.shipStats?.[String(n)] !== undefined } },
    { name: 'weapons_at', params: [str('Location')], returns: 'number', summary: 'ship_build: how many parts (not the hull) are fitted at that weapon location.', scopes: {
        attacker: (c, [l]) => (c.ship?.parts ?? []).filter((p) => !p.isHull && p.location === String(l)).length } },
    { name: 'capacity_at', params: [str('Location')], returns: 'number', summary: 'ship_build: the hull\'s Weapon Capacity at that location (0 if none).', scopes: {
        attacker: (c, [l]) => num(c.ship?.hull?.capacity?.[String(l)]) } },
    { name: 'has_role', params: [str('Role')], returns: 'bool', summary: 'ship_build: some part fills that essential role ("Plasma Drive", "Void Shields", …; the part\'s `role`).', scopes: {
        attacker: (c, [r]) => (c.ship?.parts ?? []).some((p) => p.role === String(r)) } },
    { name: 'extras_count', params: [str('Kind')], returns: 'number', summary: 'ship_build: how many of the ship\'s extras (upgrades, histories, complications) are of that kind.', scopes: {
        attacker: (c, [k]) => (c.ship?.extras ?? []).filter((x) => x.kind === String(k)).length } },
    { name: 'extras_named', params: [str('Kind')], returns: 'list', summary: 'ship_build: the names of the ship\'s extras of that kind (a list; join() makes it text).', scopes: {
        attacker: (c, [k]) => (c.ship?.extras ?? []).filter((x) => x.kind === String(k)).map((x) => x.name) } },
    { name: 'has_extra', params: [str('Record id')], returns: 'bool', summary: 'ship_build: the ship has that extra (upgrade, past history, background, oddity) by record id (extra.ref) — Hidden Predator: has_extra("core/starship_tables/complications/wolf_in_sheeps_clothing"). Matches on ids, never names.', scopes: {
        attacker: (c, [r]) => (c.ship?.extras ?? []).some((x) => x.ref === String(r)) } },
    { name: 'join', params: [val('list'), str('Separator')], returns: 'string', summary: 'The items of a list as text, e.g. join(extras_named("past_history"), ", ").', scopes: {
        attacker: (c, [l, sep]) => (Array.isArray(l) ? l : []).join(String(sep)) } },
    { name: 'has_origin', params: [str('Tag')], returns: 'bool', summary: 'ship_build: the current part carries the Origin tag (flat tags, GM 2026-12-21: an Adeptus Mechanicus part carries Human, Imperium and Adeptus Mechanicus). Case-blind.', scopes: {
        attacker: (c, [t]) => partTags(c.part).includes(String(t).toLowerCase()) } },
    { name: 'parts_with_origin', params: [str('Tag'), opt(str('Kind'))], returns: 'number', summary: 'ship_build: how many parts (not the hull) carry the Origin tag; Kind "weapon" counts only weapon components — e.g. the Deathskulls check: parts_with_origin("Imperium", "weapon") <= 1.', scopes: {
        attacker: (c, [t, k]) => (c.ship?.parts ?? []).filter((p) => !p.isHull && partTags(p).includes(String(t).toLowerCase())
            && (k !== 'weapon' || p.isWeapon || ['prow', 'dorsal', 'port', 'starboard', 'keel', 'aft'].includes(p.location))).length } },
    { name: 'parts_without_origin', params: [opt(str('Kind'))], returns: 'list', summary: 'ship_build: the names of the parts (not the hull) whose Origin tags share none of the faction\'s allowed tags (ship.allowedOrigins); [] when the faction allows anything. Parts with no tags are not judged. Kind "weapon" limits it to weapon components, "other" to the rest.', scopes: {
        attacker: (c, [k]) => {
            const allowed = (c.ship?.allowedOrigins ?? []).map((x) => String(x).toLowerCase());
            if (!allowed.length) return [];
            return (c.ship?.parts ?? []).filter((p) => !p.isHull && partTags(p).length && !partTags(p).some((t) => allowed.includes(t))
                && (!k || (k === 'weapon' ? p.isWeapon : !p.isWeapon))).map((p) => p.name);
        } } },
    { name: 'parts_named', params: [str('Text'), opt(str('Mode'))], returns: 'number', summary: 'ship_build: how many parts (not the hull) have the text in their name (case-blind); Mode "working" counts only parts that are not Disabled — e.g. Cargo Hauler (2): parts_named("Main Cargo Hold", "working") >= 2.', scopes: {
        attacker: (c, [t, m]) => (c.ship?.parts ?? []).filter((p) => !p.isHull && String(p.name ?? '').toLowerCase().includes(String(t).toLowerCase())
            && (m !== 'working' || (p.working !== false && !partDisabled(p)))).length } },
    { name: 'parts_raising', params: [str('Stat')], returns: 'list', summary: 'ship_build: the names of the parts (not the hull) whose rules raise that ship stat (part.raises, arc-only bonuses included) — e.g. Ancient Grand Cruiser: no part may raise "armour".', scopes: {
        attacker: (c, [st]) => (c.ship?.parts ?? []).filter((p) => !p.isHull && (p.raises ?? []).includes(String(st))).map((p) => p.name) } },
    { name: 'has_keyword', params: [str('Name')], returns: 'bool', summary: 'ship_build: the vessel carries the keyword (special rule) by name, spelling-blind.', scopes: {
        attacker: (c, [n]) => (c.ship?.keywords ?? []).some((k) => normName(k.name ?? k) === normName(n)) } },
    { name: 'keyword_count', params: [str('Group')], returns: 'number', summary: 'ship_build: how many of the vessel\'s keywords belong to that group (e.g. "Klan": Da Klanz allows exactly one).', scopes: {
        attacker: (c, [g]) => (c.ship?.keywords ?? []).filter((k) => normName(k.group ?? '') === normName(g)).length } },
    { name: 'toggle', params: [str('Label'), val('default')], returns: 'bool', summary: 'ship_build: a switch on the ship — its setting (ship.toggles[label]) or, when unset, the default. The switch is registered whatever its value, so the ship sheet lists it (GM 2026-12-22, Powered by Stars: on unless the GM switches it off). Any checkpoint.', scopes: {
        attacker: (c, [l, d]) => readToggle(c, l, d) } },
    { name: 'undamaged', params: [str('Component type')], returns: 'bool', summary: 'ship_build: no component of that type (or name) on the ship is Damaged — undamaged("bridge"). In a branch that only modifies it is a stored play condition, read from the ship\'s state (state.damaged) when the entry is used; no switch.', scopes: {
        attacker: (c, [n]) => !(c.ship?.damaged ?? []).some((d) => String(d).trim().toLowerCase() === String(n).trim().toLowerCase()) } },
    { name: 'slot', params: [{ ...str('Slots'), oneOf: SLOT_NAMES }], returns: 'bool', summary: 'ship_build: the part sits in one of these slots — slot("prow") or slot("prow,dorsal"). Names are checked when the rule is compiled: prow, dorsal, port, starboard, keel, aft, essential, supplemental.', scopes: {
        attacker: (c, [names]) => String(names).split(',').map((x) => x.trim()).includes(String(c.part?.location ?? '').toLowerCase()) } },
    { name: 'hull_at_least', params: [{ ...str('Class'), oneOf: HULL_CLASSES }], returns: 'bool', summary: 'ship_build: the hull is this class or larger, in the order transport, raider, frigate, light_cruiser, cruiser, battlecruiser, grand_cruiser (from ship.category, else ship.hull_class). True when the class is unknown, so a check never flags a hull it cannot judge.', scopes: {
        attacker: (c, [cls]) => { const r = hullRank(c); return r < 0 || r >= HULL_CLASSES.indexOf(cls); } } },
    { name: 'hull_at_most', params: [{ ...str('Class'), oneOf: HULL_CLASSES }], returns: 'bool', summary: 'ship_build: the hull is this class or smaller (same order as hull_at_least). True when the class is unknown.', scopes: {
        attacker: (c, [cls]) => { const r = hullRank(c); return r < 0 || r <= HULL_CLASSES.indexOf(cls); } } },
    { name: 'class_granted', params: [str('Classes')], returns: 'bool', summary: 'ship_build.VALIDATE: a hull keyword\'s `declare counts_as` lets this ship use parts of one of these hull classes ("cruiser" or "C,BC"), for the current part\'s type (a grant `for "Void Shields"` covers only that type). The hull-class checks add `and not class_granted(…)`.', scopes: {
        attacker: (c, [cls]) => {
            const want = String(cls).split(',').map(classWord).filter(Boolean);
            const type = String(c.part?.type ?? c.part?.role ?? '').toLowerCase();
            return (factsOf(c)?.grants ?? []).some((g) => want.includes(classWord(g.cls)) && (!g.forType || String(g.forType).toLowerCase() === type));
        } } },
    { name: 'parts_raise_total', params: [str('Stat')], returns: 'number', summary: 'ship_build.DERIVED: the sum of the increases the parts other than the hull made to that stat in this line (nominal or current) — for clamps such as Oversized Monstrosity: `priority 100 then set speed += 0 - parts_raise_total("speed")`. 0 elsewhere.', scopes: {
        attacker: (c, [st]) => (c.shipCounted ?? []).filter((x) => x.stat === String(st) && !x.hull && 'delta' in x && x.delta > 0).reduce((a, x) => a + x.delta, 0) } },
    { name: 'parts_with_ref', params: [str('Record id'), opt(str('Mode'))], returns: 'number', summary: 'ship_build: how many parts (not the hull) are that record (by id: the part\'s ref); Mode "working" counts only parts that are not Disabled. Matches on ids, never names.', scopes: {
        attacker: (c, [r, m]) => (c.ship?.parts ?? []).filter((p) => !p.isHull && p.ref === String(r) && (m !== 'working' || (p.working !== false && !partDisabled(p)))).length } },
    { name: 'parts_fitted_as', params: [str('Class'), str('Also has')], returns: 'list', summary: 'ship_build: the names of the parts (not the hull) fitted as their variant for the first hull class whose record also has a variant for the second — Hybrid Vessel: `parts_fitted_as("transport", "cruiser")` lists parts that must take the cruiser variant instead.', scopes: {
        attacker: (c, [fit, also]) => {
            const has = (v, k) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map(classWord).includes(classWord(k));
            return (c.ship?.parts ?? []).filter((p) => !p.isHull && has(p.variant, fit) && !has(p.variant, also)
                && (p.variants ?? []).some((v) => has(v, also))).map((p) => p.name);
        } } },
    { name: 'has_variant', params: [str('Class')], returns: 'bool', summary: 'ship_build: the current part\'s record has a profile (variant) for that hull class ("cruiser", "transport"). Scope: component (bare call reads the current part).', scopes: {
        attacker: (c, [cls]) => (c.part?.variants ?? []).some((v) => (Array.isArray(v) ? v : String(v).split(',')).map(classWord).includes(classWord(cls))) } },
    { name: 'hull_name_has', params: [str('Text')], returns: 'bool', summary: 'ship_build: the ship\'s hull name contains the text (case-blind) — "Valid hulls: Kestrel-class only".', scopes: {
        attacker: (c, [t]) => String(c.ship?.hull?.label ?? '').toLowerCase().includes(String(t).toLowerCase()) } },
    // --- a ship in play: the ship actor (ctx.actor) and the change in hand ---
    { name: 'pool', params: [one('Pool', LOSS_POOLS)], returns: 'number', summary: 'A ship in play: the current value of a pool: "integrity", "population" or "morale"; 0 when the ship has no such pool.', scopes: {
        attacker: (c, [p]) => num(c.actor?.pools?.[p]?.cur) } },
    { name: 'below', params: [one('Pool', LOSS_POOLS), val('n')], returns: 'bool', summary: 'A ship in play: the pool\'s current value is n or less, below("morale", 70). False when the ship has no such pool.', scopes: {
        attacker: (c, [p, n]) => typeof c.actor?.pools?.[p]?.cur === 'number' && c.actor.pools[p].cur <= n } },
    { name: 'crossed_below', params: [one('Pool', LOSS_POOLS), val('n')], returns: 'bool', summary: 'ship_change.AFTER: this change took the pool from above n to n or less: crossed_below("morale", 70) is true for 72 → 69 and for 71 → 70, false for 69 → 66.', scopes: {
        attacker: (c, [p, n]) => moved(c, p, (before, after) => before > n && after <= n) } },
    { name: 'crossed_above', params: [one('Pool', LOSS_POOLS), val('n')], returns: 'bool', summary: 'ship_change.AFTER: this change took the pool from n or less to above n, the reverse of crossed_below.', scopes: {
        attacker: (c, [p, n]) => moved(c, p, (before, after) => before <= n && after > n) } },
    { name: 'counter', params: [str('Name')], returns: 'number', summary: 'A ship in play: the value of one of its counters (`set counter "name" += 1`); 0 when it was never set.', scopes: {
        attacker: (c, [n]) => num(c.actor?.counters?.[n]) } },
    { name: 'is', params: [one('Kind', ['lose', 'restore', 'component', 'status', ...LOSS_POOLS])], returns: 'bool', summary: 'ship_change: the change is of this kind ("lose", "restore", "component", "status") or changes this pool ("integrity", "population", "morale"): change.is("lose") and change.is("morale"). "status" is a status gained; one cleared has change.kind "clear_status". Scope: change.', scopes: {
        change: (c, [k]) => c.change?.kind === k || c.change?.pool === k } },
];

/** The function table, with `signature` rendered from `params` — the docs and
 *  the enforced call contract are the same data by construction. */
export const FUNCTION_DEFS = FUNCTION_DEFS_RAW.map((d) => ({
    ...d, signature: `${d.name}(${renderParams(d.params)})`,
}));

/** name → { min, max } argument count, derived from `params`. The compiler
 *  enforces this at LOAD time, so a mis-called function fails when the rule
 *  file is compiled instead of writing undefined/NaN mid-combat (finding D-2). */
export const FUNCTION_ARITY = Object.fromEntries(FUNCTION_DEFS.map((d) => [d.name, {
    min: d.params.filter((p) => !p.optional).length,
    max: d.params.length,
}]));

/** Legacy prefixed function names → [scope, base]. */
/** dsl 3: the legacy prefixed function aliases (target_has_trait,
 *  opposing_has_quality) were REMOVED — use the scoped calls. */
export const FUNCTION_ALIASES = {};

// ---------------------------------------------------------------------------
// WRITABLE SLOTS and FLAGS (Stage 3, F1) — the `then` side of the vocabulary.
//
// A slot is a named, registered mutation target: `set <slot> (=|+=) <expr>`.
// A flag is a named boolean state: `flag <name>`. Adding a new engine knob is a
// DATA entry here — no parser or interpreter edits. The legacy verbs
// (`set pen += …`, `prevent_parry`, `detonate`, `fail`, `add_die`, …) parse to
// these same slots/flags (sugar), so v1 content is unchanged.
// ---------------------------------------------------------------------------

/** name → { modes, at, summary, apply(ctx, op, value, meta) }.
 *  `meta.penKey` is the rule-named accumulator slot (e.g. "razor sharp"). */
export const SLOT_DEFS = {
    pen: {
        modes: ['=', '+='], at: 'PENETRATION',
        summary: 'Armour penetration. `+=` accumulates under the rule\'s named modifier slot ("+= pen" doubles it); `=` overwrites the base.',
        apply: (ctx, op, v, meta) => {
            if (op === '+=') {
                const key = meta?.penKey ?? 'penetration';
                ctx.penModifiers[key] = (ctx.penModifiers[key] || 0) + v;
            } else ctx.pen = v;
        },
    },
    rf_threshold: {
        modes: ['='], at: 'DIE_ADJUST',
        summary: 'The natural die value that triggers Righteous Fury (default 10; e.g. Vengeful lowers it).',
        apply: (ctx, op, v) => { ctx.rfThreshold = v; },
    },
    jam_threshold: {
        modes: ['='], at: 'POST_ROLL',
        summary: 'A ranged weapon jams on a roll greater than this (default 96). Reliable/Unreliable & craftsmanship set it.',
        apply: (ctx, op, v) => { ctx.jamThreshold = v; },
    },
    scatter: {
        modes: ['=', '+='], at: 'ON_MISS',
        summary: 'Scatter distance: `=` sets the base and activates scatter; `+=` adds a rule-named distance modifier. Final distance = max(0, base + modifiers).',
        apply: (ctx, op, v, meta) => {
            if (op === '+=') {
                const key = meta?.penKey ?? 'scatter';
                ctx.scatterModifiers[key] = (ctx.scatterModifiers[key] || 0) + v;
            } else ctx.scatter = { active: true, base: v };
        },
    },
    damage_type: {
        modes: ['='], at: 'DAMAGE_POOL, DIE_ADJUST',
        summary: 'Override this hit\'s damage type (e.g. Sanctified → "Holy"); surfaced on the damage result.',
        apply: (ctx, op, v) => { ctx.damageType = v; },
    },
    extra_dice: {
        modes: ['+='], at: 'DAMAGE_POOL',
        summary: 'Extra dice added to the damage pool (same size as the weapon die). `add_die N` is sugar for `set extra_dice += N`.',
        apply: (ctx, op, v) => { ctx.extraDice = (ctx.extraDice || 0) + v; },
    },
    extra_hits: {
        modes: ['+='], at: 'HIT_COUNT_BONUS',
        summary: 'Additional hits. `add_hits N` is sugar for `set extra_hits += N`.',
        apply: (ctx, op, v) => { ctx.additionalHits = (ctx.additionalHits || 0) + v; },
    },
    effective_psy_rating: {
        modes: ['+='], at: 'power.MODIFIERS',
        summary: 'power.*: bonus points on the manifested psy rating (Warp Conduit\'s Fate-bought 1d5). Potency only — the push penalty stays on the CHOSEN rating.',
        apply: (ctx, op, v) => { ctx.finalPsyRating = (ctx.finalPsyRating || 0) + v; },
    },
    phenomena_roll: {
        modes: ['+='], at: 'power.POST_ROLL, power.PHENOMENA',
        summary: 'power.*: modifier to the Table 6–2 Psychic Phenomena roll (unbound +10, Warp Conduit +30, sustaining, Warp-tainted).',
        apply: (ctx, op, v) => { ctx.phenomenaModifier = (ctx.phenomenaModifier || 0) + v; },
    },
    perils_roll: {
        modes: ['+='], at: 'power.POST_ROLL, power.PHENOMENA, power.PERILS',
        summary: 'power.*: modifier to the Table 6–3 Perils of the Warp roll (a Warp-tainted psyker\'s permanent +10).',
        apply: (ctx, op, v) => { ctx.perilsModifier = (ctx.perilsModifier || 0) + v; },
    },
    rider_dice: {
        modes: ['+='], at: 'power.EFFECT',
        summary: 'power.EFFECT: d10s of direct rider damage the engine rolls after the power resolves (the Force weapon\'s +1d10 per DoS, p.145); type from `set damage_type` (default Energy), ignoring Armour and Toughness.',
        apply: (ctx, op, v) => { ctx.riderDice = (ctx.riderDice || 0) + v; },
    },
    unnatural_toughness_reduction: {
        modes: ['+='], at: 'PENETRATION',
        summary: 'Reduce the target\'s Unnatural Toughness for this damage calc (Felling; Sanctified vs Daemonic). `reduce_unnatural_toughness N` is sugar.',
        apply: (ctx, op, v) => { ctx.unnaturalToughnessReduction = (ctx.unnaturalToughnessReduction || 0) + v; },
    },
};

/** RT voidship stats (ship_build): `set <stat> += n` adds a contribution from the current part; `set <stat> = n`
 *  provides a value (the highest provided wins — "Provides 2 Void Shields"); at DERIVED both act on the folded
 *  line directly. The fold itself lives in lib/ship-build.mjs. */
const SHIP_STATS = ['speed', 'manoeuvrability', 'detection', 'armour', 'shields', 'turrets', 'integrity', 'morale', 'population'];
for (const stat of SHIP_STATS) {
    SLOT_DEFS[stat] = {
        modes: ['=', '+='], at: 'ship_build.*',
        summary: `Ship ${stat}. At BASE/COMPONENTS: \`+=\` adds a contribution from the current part, \`=\` provides a value (the highest provided wins). At DERIVED: acts on the folded value (+= skipped while it is unknown).`,
        apply: (ctx, op, v, meta) => {
            if (!ctx.shipStats) throw new Error(`Slot '${stat}' is only meaningful in the ship_build pipeline`);
            if (ctx.shipFolded) {
                if (op === '=') ctx.shipStats[stat] = v;
                else if (ctx.shipStats[stat] !== null && ctx.shipStats[stat] !== undefined) ctx.shipStats[stat] += v;
                return;
            }
            ctx.shipContributions.push({ stat, [op === '=' ? 'set' : 'delta']: v, source: ctx.part?.name ?? meta?.ruleName ?? null,
                rule: meta?.ruleName ?? null, uid: ctx.part?.uid ?? null, hull: !!ctx.part?.isHull, active: ctx.part ? ctx.part.working !== false : true,
                conditional: !!ctx.pendingCircumstance, ...(ctx.pendingCircumstance ? { text: ctx.pendingCircumstance } : {}) });
        },
    };
}
export { SHIP_STATS };

/** name → { at, summary, apply(ctx) }. `flag <name>` sets it. */
export const FLAG_DEFS = {
    no_parry: {
        at: 'POST_ROLL',
        summary: 'The attack cannot be Parried (Flexible); the engagement refuses a Parry reaction and notes it. `prevent_parry` is sugar.',
        apply: (ctx) => { ctx.preventParry = true; },
    },
    cannot_parry: {
        at: 'PARRY',
        summary: 'THIS weapon cannot be used to Parry (Unwieldy); resolveParry refuses the reaction. `cannot_parry` (verb) is sugar.',
        apply: (ctx) => { ctx.cannotParry = true; },
    },
    detonate: {
        at: 'ON_MISS',
        summary: 'Resolve the weapon\'s damage at the scatter point even on a miss (Blast). `detonate` (verb) is sugar.',
        apply: (ctx) => { ctx.detonate = true; },
    },
    attack_failed: {
        at: 'POST_ROLL',
        summary: 'Cancel the attack\'s success (a jam). `fail` is sugar.',
        apply: (ctx) => { ctx.success = false; },
    },
    phenomena: {
        at: 'power.POST_ROLL',
        summary: 'power.*: force a Psychic Phenomena roll regardless of doubles/push (Blood Rain\'s automatic Perils, house rules).',
        apply: (ctx) => { ctx.phenomenaTriggered = true; ctx.phenomenaReason = 'forced by rule'; },
    },
    no_phenomena: {
        at: 'power.POST_ROLL',
        summary: 'power.*: cancel the Psychic Phenomena roll (Warp Lock).',
        apply: (ctx) => { ctx.phenomenaTriggered = false; ctx.phenomenaCancelledBy = ctx.rollLabel ?? 'rule'; },
    },
    reroll_phenomena: {
        at: 'power.PHENOMENA',
        summary: 'power.PHENOMENA: roll Table 6–2 a second time and keep the LOWER result — both are reported (Favoured by the Warp).',
        apply: (ctx) => { ctx.rerollPhenomena = true; },
    },
    keep_highest: {
        at: 'DAMAGE_POOL',
        summary: 'Keep only the original number of damage dice, highest values (pairs with extra dice — Tearing). `keep_highest` (verb) is sugar.',
        apply: (ctx) => { ctx.keepHighest = ctx.parsed.count; ctx.tearing = true; },
    },
};

// ---------------------------------------------------------------------------
// The verbs that mean something for a ship in play (parser, compiler and interpreter share these lists)
// ---------------------------------------------------------------------------
/** The actions that change a ship in play: what `replace change with` may name. */
export const EFFECT_ACTIONS = ['lose', 'restore', 'component', 'set_counter', 'apply_status', 'clear_status', 'roll_on', 'require_test'];
/** Those of them that mean nothing anywhere else. */
export const SHIP_ONLY_ACTIONS = new Set(['lose', 'restore', 'component', 'set_counter']);
/** The verbs that act on the change in hand (rules at ship_change.BEFORE), as written. */
export const INTERCEPTS = { cancel_change: 'cancel change', reduce_change: 'reduce change', set_change: 'set change', replace_change: 'replace change' };
/** Everything a rule may do to a ship in play. */
export const SHIP_ACTIONS = new Set([...EFFECT_ACTIONS, ...Object.keys(INTERCEPTS), 'emit', 'declare_finding', 'suppress']);

/** An action's verb as it is written in a rule. */
export function verbOf(a) {
    if (a.action === 'set_slot') return `set ${a.slot}`;
    if (a.action === 'set_flag') return `flag ${a.flag}`;
    return /^(add|set|cancel)_modifier$|^set_counter$|^declare_/.test(a.action) ? a.action.replace('_', ' ') : INTERCEPTS[a.action] ?? a.action;
}
/** What to write for a ship in place of an action that has no meaning for one, or null where nothing is obvious. */
export function shipInstead(a) {
    if (a.action === 'declare_damage') {
        const { type, value, count, sides } = a.value ?? {};
        return `lose integrity ${type === 'Number' ? value : type === 'Dice' ? `${count}d${sides}` : 'n'}`;
    }
    if (a.action === 'set_slot') return SHIP_STATS.includes(a.slot) ? `modify stat("${a.slot}") +n (at ship_build.MODIFIERS)` : null;
    if (/^(add|set|cancel|declare)_modifier$/.test(a.action)) return 'modify <what> +n (at ship_build.MODIFIERS) or reduce change by n (at ship_change.BEFORE)';
    return null;
}

/** Doc lists for the reference page. */
export const SLOT_DOCS = Object.entries(SLOT_DEFS).map(([name, s]) => ({
    name, modes: s.modes, at: s.at, summary: s.summary,
}));
export const FLAG_DOCS = Object.entries(FLAG_DEFS).map(([name, f]) => ({
    name, at: f.at, summary: f.summary,
}));

// ---------------------------------------------------------------------------
// Derived tables (consumed by interpreter.mjs and docs.mjs)
// ---------------------------------------------------------------------------

const buildFlat = (defs, aliases) => {
    const flat = {};
    for (const d of defs) if (d.scopes.attacker) flat[d.name] = d.scopes.attacker;
    for (const [alias, [scope, base]] of Object.entries(aliases)) {
        const def = defs.find((x) => x.name === base);
        if (def?.scopes[scope]) flat[alias] = def.scopes[scope];
    }
    return flat;
};
const buildScoped = (defs) => {
    const out = {};
    for (const s of SCOPE_NAMES) out[s] = {};
    for (const d of defs) for (const [s, get] of Object.entries(d.scopes)) out[s][d.name] = get;
    return out;
};

/** Flat (unscoped + alias) tables — the v1-compatible whitelists. */
export const FLAT_FACTS = buildFlat(FACT_DEFS, FACT_ALIASES);
export const FLAT_FUNCTIONS = buildFlat(FUNCTION_DEFS, FUNCTION_ALIASES);
/** scope → name → getter. */
export const SCOPED_FACTS = buildScoped(FACT_DEFS);
export const SCOPED_FUNCTIONS = buildScoped(FUNCTION_DEFS);

/** Doc lists (docs.mjs re-exports these — parity with the whitelists is structural). */
export const FACT_DOCS = [
    ...FACT_DEFS.filter((d) => d.scopes.attacker).map((d) => ({
        name: d.name, type: d.type, summary: d.summary,
        scopes: Object.keys(d.scopes),
    })),
    ...Object.entries(FACT_ALIASES).map(([alias, [scope, base]]) => ({
        name: alias, type: FACT_DEFS.find((d) => d.name === base)?.type ?? 'unknown',
        summary: `Alias of ${scope}.${base} (legacy prefixed name).`,
        scopes: [scope],
    })),
];
export const FUNCTION_DOCS = [
    ...FUNCTION_DEFS.filter((d) => d.scopes.attacker).map((d) => ({
        name: d.name, signature: d.signature, returns: d.returns, summary: d.summary,
        scopes: Object.keys(d.scopes),
    })),
    ...Object.entries(FUNCTION_ALIASES).map(([alias, [scope, base]]) => {
        const def = FUNCTION_DEFS.find((d) => d.name === base);
        return {
            name: alias, signature: def ? def.signature.replace(def.name, alias) : `${alias}(…)`,
            returns: def?.returns ?? 'unknown',
            summary: `Alias of ${scope}.${base}(…) (legacy prefixed name).`,
            scopes: [scope],
        };
    }),
];
/** Scoped-only bases (no unscoped form) — documented under "scopes" in the reference. */
export const SCOPED_ONLY_DOCS = FACT_DEFS.filter((d) => !d.scopes.attacker).map((d) => ({
    name: d.name, type: d.type, summary: d.summary, scopes: Object.keys(d.scopes),
}));
/** Scoped-only functions, in the same shape (the name is the call's signature). */
export const SCOPED_ONLY_FUNCTION_DOCS = FUNCTION_DEFS.filter((d) => !d.scopes.attacker).map((d) => ({
    name: d.signature, type: d.returns, summary: d.summary, scopes: Object.keys(d.scopes),
}));
