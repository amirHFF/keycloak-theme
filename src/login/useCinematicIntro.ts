import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

/**
 * closeup: a copy of the logo flies in from off-screen and lands big in the middle of the
 *          screen (the "preview" shot); the frame, stage and form are hidden.
 * reveal:  the logo travels to its real slot above the form while everything else settles in.
 * done:    normal page; the flying copy is gone and the real logo shows in the same place.
 */
export type IntroPhase = "closeup" | "reveal" | "done";

/** Played once per browser tab session, so a failed login or login -> register doesn't replay it. */
const SEEN_KEY = "sq-intro-seen";
/** Fly-in (~1.15s) plus a short hold on the close-up. */
const CLOSEUP_MS = 2300;
/** Must outlast the longest reveal transition/animation in layout.css (~2s). */
const REVEAL_MS = 2150;
/** Close-up size of the logo, as a share of the screen's shorter side. */
const CLOSEUP_SHARE = 0.34;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function shouldPlay(): boolean {
    if (typeof window === "undefined") return false;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
    try {
        return window.sessionStorage.getItem(SEEN_KEY) === null;
    } catch {
        return true; // storage blocked: still play, it just may play again
    }
}

/** The pane slides in during the reveal; its CSS `translate` must be left out of the measurement. */
function translateOf(element: Element | null): [number, number] {
    if (!element) return [0, 0];
    const value = getComputedStyle(element).translate;
    if (!value || value === "none") return [0, 0];
    const [x = 0, y = 0] = value.split(" ").map(parseFloat);
    return [x || 0, y || 0];
}

/**
 * Drives the intro. Purely visual: it only returns the phase (used as an attribute value) and
 * sets a few CSS variables on the flying logo. It never touches the form or its fields.
 */
export function useCinematicIntro(
    rootRef: RefObject<HTMLElement>,
    flyerRef: RefObject<HTMLElement>
): IntroPhase {
    const [phase, setPhase] = useState<IntroPhase>(() => (shouldPlay() ? "closeup" : "done"));

    // Measure the logo's real slot before the first paint, so the flight starts and ends exactly.
    useLayoutEffect(() => {
        if (phase !== "closeup") return;
        const root = rootRef.current;
        const flyer = flyerRef.current;
        const slot = root?.querySelector<HTMLElement>(".sq-card .sq-logo-wrap");
        if (!root || !flyer || !slot) {
            setPhase("done");
            return;
        }

        const view = root.getBoundingClientRect();
        const box = slot.getBoundingClientRect();
        if (!view.width || !view.height || !box.width) {
            setPhase("done");
            return;
        }
        const [tx, ty] = translateOf(root.querySelector(".sq-pane"));

        const w = box.width;
        const h = box.height;
        const scale = clamp((Math.min(view.width, view.height) * CLOSEUP_SHARE) / w, 1.5, 4);
        const vars: Record<string, number> = {
            "--sq-fly-w": w,
            "--sq-fly-h": h,
            // close-up: centred, slightly above the middle (transform-origin is the centre)
            "--sq-fly-cx": view.width / 2 - w / 2,
            "--sq-fly-cy": view.height * 0.46 - h / 2,
            // final: the real logo's slot once the pane has slid into place
            "--sq-fly-fx": box.left - tx - view.left,
            "--sq-fly-fy": box.top - ty - view.top
        };
        for (const [name, value] of Object.entries(vars)) {
            flyer.style.setProperty(name, `${value.toFixed(1)}px`);
        }
        flyer.style.setProperty("--sq-fly-s", scale.toFixed(3));
        // Only on mount: the reveal animates from these values.
    }, []);

    useEffect(() => {
        if (phase === "done") return;

        if (phase === "closeup") {
            try {
                window.sessionStorage.setItem(SEEN_KEY, "1");
            } catch {
                /* ignore */
            }
            // Any deliberate interaction skips straight to the reveal. Listeners are passive
            // and never prevent anything, so a keystroke still reaches the focused field.
            const skip = () => setPhase("reveal");
            const timer = window.setTimeout(skip, CLOSEUP_MS);
            const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
            const opts = { passive: true, capture: true };
            events.forEach(e => window.addEventListener(e, skip, opts));
            window.addEventListener("resize", skip); // the flight was measured for the old size
            return () => {
                window.clearTimeout(timer);
                events.forEach(e => window.removeEventListener(e, skip, opts));
                window.removeEventListener("resize", skip);
            };
        }

        // reveal: finish normally, or right away if the screen size changes mid-flight
        const finish = () => setPhase("done");
        const timer = window.setTimeout(finish, REVEAL_MS);
        window.addEventListener("resize", finish);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener("resize", finish);
        };
    }, [phase]);

    return phase;
}
