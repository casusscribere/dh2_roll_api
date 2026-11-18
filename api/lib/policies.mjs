/**
 * System policies (DSL_ARCHITECTURE.md F4): what differs between the FFG lines as engine NUMBERS and PROCEDURES, not
 * as rules. A request selects one (`system: "rt1"`, default "dh2"); rules can read it as the `system` fact.
 *
 * Wired so far: the ship_build pipeline (RT voidships). The d100 flows still use dice.mjs directly; moving their
 * degrees and Righteous Fury onto `degrees` / the policy is the ship_attack step.
 */
import { getDegree } from './dice.mjs';

export const POLICIES = Object.freeze({
    dh2: Object.freeze({
        system: 'dh2',
        /** DH2 p.24: DoS = 1 + tens difference. */
        degrees: (target, roll, success) => (success ? 1 + getDegree(target, roll) : 1 + getDegree(roll, target)),
        modifierCap: 60,
        ship: null,
    }),
    rt1: Object.freeze({
        system: 'rt1',
        /** RT core: one degree for every full 10 points the roll beats (or misses) the target. */
        degrees: (target, roll, success) => (success ? getDegree(target, roll) : getDegree(roll, target)),
        modifierCap: 60,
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
