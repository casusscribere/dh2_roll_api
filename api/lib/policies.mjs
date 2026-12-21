/**
 * System policies (DSL_ARCHITECTURE.md F4): what differs between the FFG lines as engine NUMBERS and PROCEDURES, not
 * as rules. A request selects one (`system: "rt1"`, default "dh2"); rules can read it as the `system` fact.
 *
 * Wired: the ship_build pipeline (RT voidships) and every d100 test (engine.mjs rollTest: degrees, modifier cap,
 * Unnatural bonus degrees) — GM 2026-12-21: "a mechanical layer that applies to all of RT or all of DH2". Each
 * line keeps its own degrees rule; a request without `system` is DH2. Righteous Fury is not on the policy yet.
 */
import { getDegree } from './dice.mjs';

export const POLICIES = Object.freeze({
    dh2: Object.freeze({
        system: 'dh2',
        /** DH2 p.24: DoS = 1 + tens difference. */
        degrees: (target, roll, success) => (success ? 1 + getDegree(target, roll) : 1 + getDegree(roll, target)),
        modifierCap: 60,
        /** DH2 p.139: a successful test on an Unnatural characteristic gains half its value (round up) in DoS. */
        unnaturalDos: true,
        ship: null,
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
        }),
    }),
});

export const policyFor = (system) => POLICIES[system] ?? POLICIES.dh2;
