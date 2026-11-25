import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

/**
 * closeup: the camera sits tight on the companion (phoenix + faces), the form is hidden.
 * reveal:  the camera pulls back to the stage's real place and the form slides in.
 * done:    normal page; nothing intro-related is applied any more.
 */
export type IntroPhase = "closeup" | "reveal" | "done";

/** Played once per browser tab session, so a failed login or login -> register doesn't replay it. */
const SEEN_KEY = "sq-intro-seen";
const CLOSEUP_MS = 2000;
/** Must outlast the longest reveal transition/animation in layout.css (~2s). */
const REVEAL_MS = 2150;

/** The companion SVG's viewBox width, and the region the close-up frames (phoenix + three faces). */
const VIEW_W = 360;
const FOCUS = { x: 180, y: 84, w: 264, portraitW: 150, h: 150 };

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

/**
 * Drives the intro. Purely visual: it only sets an attribute value (returned phase) and
 * three CSS variables on the stage. It never touches the form or its fields.
 */
export function useCinematicIntro(
    rootRef: RefObject<HTMLElement>,
    stageRef: RefObject<HTMLElement>
): IntroPhase {
    const [phase, setPhase] = useState<IntroPhase>(() => (shouldPlay() ? "closeup" : "done"));

    // Aim the camera before the first paint so there is no flash of the un-zoomed layout.
    useLayoutEffect(() => {
        if (phase !== "closeup") return;
        const root = rootRef.current;
        const stage = stageRef.current;
        const art = stage?.querySelector<SVGSVGElement>(".sq-companion__art");
        if (!root || !stage || !art) {
            setPhase("done");
            return;
        }

        // Measure with an identity transform (StrictMode runs this twice).
        for (const name of ["--sq-cam-x", "--sq-cam-y", "--sq-cam-s"]) stage.style.removeProperty(name);

        const view = root.getBoundingClientRect();
        const box = stage.getBoundingClientRect();
        const svg = art.getBoundingClientRect();
        const unit = svg.width / VIEW_W;
        if (!unit || !view.width || !view.height) {
            setPhase("done");
            return;
        }

        // Portrait screens frame the phoenix + middle student and let the others crop out,
        // otherwise the width would barely allow any zoom.
        const focusW = view.width < view.height ? FOCUS.portraitW : FOCUS.w;
        const scale = clamp(
            Math.min((view.width * 0.92) / (focusW * unit), (view.height * 0.8) / (FOCUS.h * unit)),
            1.25,
            5
        );
        // Focus point relative to the stage's top-left (the transform origin).
        const fx = svg.left + FOCUS.x * unit - box.left;
        const fy = svg.top + FOCUS.y * unit - box.top;
        const x = view.left + view.width / 2 - box.left - scale * fx;
        const y = view.top + view.height / 2 - box.top - scale * fy;

        stage.style.setProperty("--sq-cam-x", `${x.toFixed(1)}px`);
        stage.style.setProperty("--sq-cam-y", `${y.toFixed(1)}px`);
        stage.style.setProperty("--sq-cam-s", scale.toFixed(3));
        // Only on mount: later phases animate back to the natural position.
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
            window.addEventListener("resize", skip); // the camera was aimed for the old size
            return () => {
                window.clearTimeout(timer);
                events.forEach(e => window.removeEventListener(e, skip, opts));
                window.removeEventListener("resize", skip);
            };
        }

        const timer = window.setTimeout(() => setPhase("done"), REVEAL_MS);
        return () => window.clearTimeout(timer);
    }, [phase]);

    return phase;
}
