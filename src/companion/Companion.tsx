import { SchoolCompanion } from "./model1/Companion";
import { GeometricCompanion } from "./model2/Companion";
import { LogoCompanion } from "./model3/Companion";

/**
 * Which side-panel animation to show. Chosen by the developer where <Companion> is used
 * (see src/login/Template.tsx); visitors never switch it.
 *
 *  1  school characters: a book, a chalkboard, a pencil and an apple  (./model1)
 *  2  geometric characters: two blocks, a capsule and a dome           (./model2)
 *  3  the logo, with study-aid bots orbiting around it                 (./model3)
 *
 * All of them react to the form the same way (pointer, focus, display name, password,
 * errors) and share the read-only form listeners in ./FormBridge. Each model's styles are
 * scoped to its own class (.sq-companion--m1 / --m2 / --m3), so changing one never affects
 * the others.
 */
export type AnimationModel = 1 | 2 | 3;

export type CompanionProps = {
    /** The animation to show. */
    model: AnimationModel;
    /** Each keystroke in a regular field makes one character hop (taking turns). Off by default. */
    handsOnFields?: boolean;
};

export function Companion({ model, handsOnFields }: CompanionProps) {
    if (model === 3) return <LogoCompanion handsOnFields={handsOnFields} />;
    if (model === 2) return <GeometricCompanion handsOnFields={handsOnFields} />;
    return <SchoolCompanion handsOnFields={handsOnFields} />;
}
