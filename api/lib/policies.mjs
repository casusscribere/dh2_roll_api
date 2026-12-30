/**
 * System policies (DSL_ARCHITECTURE.md F4): what differs between the FFG lines as engine NUMBERS and PROCEDURES, not
 * as rules. A request selects one (`system: "rt1"`, default "dh2"); rules can read it as the `system` fact.
 *
 * Wired: the ship_build pipeline (RT voidships) and every d100 test (engine.mjs rollTest: degrees, modifier cap,
 * Unnatural bonus degrees) — GM 2026-12-21: "a mechanical layer that applies to all of RT or all of DH2". Each
 * line keeps its own degrees rule; a request without `system` is DH2. `rt2` is the campaign's hybrid: DH2 degrees,
 * no Unnatural bonus degrees, RT ship procedures. `actionTypes` lists the action types a line knows. Righteous Fury is not on the policy yet.
 */
import { getDegree } from './dice.mjs';

const PERSONAL_ACTIONS = Object.freeze(['Half', 'Full', 'Reaction', 'Free']);
const SHIP_ACTIONS = Object.freeze([...PERSONAL_ACTIONS, 'Manoeuvre', 'Shooting', 'Extended']);

const LINES = {
    dh2: Object.freeze({
        system: 'dh2',
        /** DH2 p.24: DoS = 1 + tens difference. */
        degrees: (target, roll, success) => (success ? 1 + getDegree(target, roll) : 1 + getDegree(roll, target)),
        modifierCap: 60,
        /** DH2 p.139: a successful test on an Unnatural characteristic gains half its value (round up) in DoS. */
        unnaturalDos: true,
        ship: null,
        actionTypes: PERSONAL_ACTIONS,
    }),
    rt1: Object.freeze({
        system: 'rt1',
        /** RT core: one degree for every full 10 points the roll beats (or misses) the target. */
        /*  (RT Core "The Core Mechanic": "For each full 10 points by which the Characteristic was exceeded"). The margin,
         *  not the tens digits: 39 vs 45 is 0 degrees, where a tens-digit count would give 1. */
        degrees: (target, roll, success) => Math.max(0, Math.floor((success ? target - roll : roll - target) / 10)),
        modifierCap: 60,
        /** RT: an Unnatural characteristic multiplies its bonus; it grants no extra degrees. */
        unnaturalDos: false,
        ship: Object.freeze({
            /** A modifier source counts toward the stat tally unless its stat line already includes it: a book ship's
             *  printed stats already contain its components' effects. */
            countsInTally: (ship, source) => !(ship.source === 'book' && source.fromComponent),
            /** Power the ship gains or loses from its rules ("the ship suffers −2 Power"): not from components, card
             *  abilities or the printed modifier line. */
            adjustsPower: (source, item) => item.target === 'Power' && !['component', 'card', 'printed'].includes(source.kind),
            /** Ship actions (R5, 2026-12-22): RT procedures, resolved with the ship's `declare action_modifier` facts
             *  (mods: [{ field, value, source, text }]). The rules' bonuses come from the DSL; the procedure is RT's. */
            actions: Object.freeze({
                /** RT Core p.228 Extended Repairs: a Tech-Use Test per week, degrees of success and failure tallied.
                 *  Success (DoS > DoF): 1d5 Hull Integrity back (never above the maximum) and every damaged,
                 *  depressurised and unpowered Component restored; destroyed ones must be replaced. Bonuses:
                 *  action_modifier "Extended Repairs" hull_integrity n (Easy to Repair: +2), test n (to each Tech-Use Test). */
                'Extended Repairs': (inp = {}, mods = [], rng = Math.random) => {
                    const weeks = Array.isArray(inp.weeks) ? inp.weeks : [];
                    const dos = weeks.length ? weeks.reduce((a, w) => a + (Number(w.dos) || 0), 0) : Number(inp.dos) || 0;
                    const dof = weeks.length ? weeks.reduce((a, w) => a + (Number(w.dof) || 0), 0) : Number(inp.dof) || 0;
                    const sum = (f) => mods.filter((m) => m.field === f).reduce((a, m) => a + (Number(m.value) || 0), 0);
                    const success = dos > dof;
                    const roll = inp.roll != null ? Math.max(1, Math.min(5, Number(inp.roll) || 1)) : 1 + Math.floor(rng() * 5);
                    const bonus = sum('hull_integrity');
                    let restored = success ? roll + bonus : 0;
                    const cur = inp.integrity != null ? Number(inp.integrity) : null;
                    const max = inp.maxIntegrity != null ? Number(inp.maxIntegrity) : null;
                    let capped = false;
                    if (success && cur != null && max != null && cur + restored > max) { restored = Math.max(0, max - cur); capped = true; }
                    return {
                        action: 'Extended Repairs', success, dos, dof, roll: success ? roll : null, bonus, restored, capped,
                        integrity: cur != null ? cur + restored : null, testModifier: sum('test'),
                        restoresComponents: success, modifiers: mods,
                        text: success
                            ? `Repairs succeed (${dos} DoS vs ${dof} DoF): +${restored} Hull Integrity (1d5 = ${roll}${bonus ? ` ${bonus > 0 ? '+' : '−'} ${Math.abs(bonus)} from the ship's rules` : ''}${capped ? ', capped at the maximum' : ''}); damaged, depressurised and unpowered Components are restored.`
                            : `Repairs fail (${dos} DoS vs ${dof} DoF): nothing is repaired.`,
                    };
                },
            }),
        }),
        actionTypes: SHIP_ACTIONS,
    }),
};

export const POLICIES = Object.freeze({
    ...LINES,
    rt2: Object.freeze({
        system: 'rt2',
        degrees: LINES.dh2.degrees,
        modifierCap: 60,
        unnaturalDos: false,
        ship: LINES.rt1.ship,
        actionTypes: SHIP_ACTIONS,
    }),
});

export const policyFor = (system) => (Object.hasOwn(POLICIES, system) ? POLICIES[system] : POLICIES.dh2);
