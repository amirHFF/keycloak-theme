import { useEffect, useRef, type CSSProperties } from "react";
import { observeFormActivity, observeFormErrors, observePasswordFocus } from "../FormBridge";
import "./companion.css";

/**
 * Animation model 1 (pick it with <Companion model={1} />, see ../Companion.tsx).
 *
 * The side panel's cast: four flat school things with faces (a book, a chalkboard,
 * a pencil and an apple) standing together on one ground line.
 *
 *  idle     no field focused: eyes and faces follow the pointer, slow breathing and blinks (CSS)
 *  focus    a regular field (email, username...) is focused: everyone leans toward the form,
 *           the pencil's mouth stretches out toward it
 *  excited  the display name field is focused: they lean toward each other, look at each
 *           other with big smiles and bounce; the board draws a star, the pencil a flourish
 *  away     a password field is focused: they turn their heads and eyes away from the form,
 *           politely not looking
 *  error    a validation/server error: sad faces, the book tips over with a red mark on its
 *           label, the board shows a "?", the board looks up nervously
 *
 * Stacked layout (phones, portrait tablets): the form is no longer on the right but below the
 * stage, so "toward the form" means down. In focus they gather over the middle and bow down
 * to peer at it (eyes down, a slight squash), the pencil's mouth opens instead of pointing
 * right; in away they straighten up and look up at the sky, each to a different side.
 *
 * Each character's art (body + details) sits in one group moved by a single transform: a
 * lean (shear that keeps the bottom on the ground), a bow (vertical squash/stretch, also
 * anchored on the ground) and, for the book, a tip-over rotation.
 * Faces are separate so they stay upright and can slide around (a fake head turn).
 *
 * Everything is read-only: the panel only listens to focus/input events and never
 * touches the form, its fields or its submission.
 */

export type SchoolCompanionProps = {
    /** Each keystroke in a regular field makes one character hop (taking turns). Off by default. */
    handsOnFields?: boolean;
};

type State = "idle" | "focus" | "excited" | "away" | "error";
type CharId = "book" | "board" | "pencil" | "apple";

/** Art size in SVG units; the stage keeps this 360:300 ratio (layout.css). */
const VIEW_W = 360;
const VIEW_H = 300;
const GROUND = 280;

/** How long the sad reaction lasts after an error. */
const ERROR_MS = 2400;
/** Delay between characters when the state changes, so they don't move in lockstep. */
const STAGGER_MS = 40;
/** The field that makes everyone excited. */
const DISPLAY_NAME_FIELD = "display_name";
/** Excited bounce: height (SVG units) and speed (bounces per second). */
const BOUNCE_H = 4;
const BOUNCE_HZ = 1.7;
/** How far (px) the pointer must be for the gaze to reach its limit. */
const GAZE_RANGE = 180;
/** How far the book tips over on an error (degrees, negative = to the left). */
const BOOK_TIP_DEG = -8;
/** Bow = 1 squashes a character by this much (peering down); negative bows stretch it up. */
const BOW_SCALE = 0.06;
/**
 * The stacked layout: form below the stage instead of on its right.
 * Keep in sync with the stacked media query in src/login/layout.css.
 */
const STACKED_QUERY = "(max-width: 760px), (max-width: 1024px) and (orientation: portrait)";

type Shape = {
    id: CharId;
    x0: number;
    x1: number;
    top: number;
    /** Resting face centre. */
    face: { x: number; y: number };
    /** How far the face slides sideways with the gaze (a fake head turn). */
    slide: number;
    /** How far the pupils move inside the eyes. */
    pupil: number;
    /** Sideways offset of the top edge (a lean, bottom stays on the ground), per state. */
    lean: Record<State, number>;
    /**
     * Stacked layout (form below): leans toward the middle of the stage (right above the
     * form) in focus, and out toward the sides in away. Other states use `lean`.
     */
    stackedLean: { focus: number; away: number };
    /** Breathing and blinking rhythm: [duration, delay]. */
    breath: [string, string];
    blink: [string, string];
};

/** Drawn in this order: the first one stands furthest back. */
const SHAPES: Shape[] = [
    {
        id: "book",
        x0: 111,
        x1: 225,
        top: 32,
        face: { x: 154, y: 62 },
        slide: 18,
        pupil: 2.8,
        lean: { idle: 0, focus: 18, excited: 12, away: -18, error: 0 },
        stackedLean: { focus: 4, away: -10 },
        breath: ["4.6s", "0s"],
        blink: ["5.4s", "0.6s"]
    },
    {
        id: "board",
        x0: 192,
        x1: 263,
        top: 104,
        face: { x: 222, y: 124 },
        slide: 12,
        pupil: 2.8,
        lean: { idle: 0, focus: 14, excited: -10, away: -14, error: 0 },
        stackedLean: { focus: -7, away: 9 },
        breath: ["3.9s", "-1.2s"],
        blink: ["6.1s", "2.2s"]
    },
    {
        id: "pencil",
        x0: 245,
        x1: 324,
        top: 150,
        face: { x: 282, y: 214 },
        slide: 6,
        pupil: 2,
        lean: { idle: 0, focus: 12, excited: -10, away: -10, error: -5 },
        stackedLean: { focus: -10, away: 10 },
        breath: ["4.2s", "-2.4s"],
        blink: ["4.8s", "3.4s"]
    },
    {
        id: "apple",
        x0: 35,
        x1: 226,
        top: 180,
        face: { x: 118, y: 222 },
        slide: 22,
        pupil: 3,
        lean: { idle: 0, focus: 8, excited: 8, away: -8, error: 0 },
        stackedLean: { focus: 8, away: -8 },
        breath: ["5.2s", "-0.8s"],
        blink: ["5.8s", "1.3s"]
    }
];

type Gaze = { x: number; y: number };

/** Where each character looks in the non-idle states (x: 1 = toward the form, y: 1 = down). */
const GAZE: Record<Exclude<State, "idle" | "excited">, Gaze> = {
    focus: { x: 1, y: 0.35 },
    away: { x: -1, y: -0.55 }, // heads and eyes turned away from the form
    error: { x: 0, y: 0.6 }
};
const ERROR_GAZE: Partial<Record<CharId, Gaze>> = {
    board: { x: -0.25, y: -1 }, // nervously looks up
    pencil: { x: 0.5, y: 0.4 }
};
/** Excited: everyone looks at a neighbour. */
const EXCITED_GAZE: Record<CharId, Gaze> = {
    book: { x: 1, y: 0.7 }, // down at the board
    board: { x: -1, y: -0.8 }, // up at the book
    pencil: { x: -1, y: -0.6 }, // over at the board
    apple: { x: 0.6, y: -1 } // up at the book
};

/**
 * Stacked layout (form below the stage). Focus: everyone looks down at the form, eyes
 * converging on the middle. Away: they look up, each turned to a different side.
 */
const STACKED_GAZE: Record<"focus" | "away", Record<CharId, Gaze>> = {
    focus: {
        book: { x: 0.15, y: 1 },
        board: { x: -0.3, y: 1 },
        pencil: { x: -0.5, y: 1 },
        apple: { x: 0.35, y: 1 }
    },
    away: {
        book: { x: -0.6, y: -1 },
        board: { x: 0.5, y: -1 },
        pencil: { x: 0.85, y: -0.8 },
        apple: { x: -0.8, y: -0.9 }
    }
};
const STACKED_ERROR_GAZE: Partial<Record<CharId, Gaze>> = {
    board: { x: -0.25, y: -1 }, // still looks up nervously
    pencil: { x: -0.2, y: 0.8 } // down at the form, not to the side
};
/** Stacked: bow down over the form in focus, stand up tall (stretch) while looking away. */
const STACKED_BOW: Partial<Record<State, number>> = { focus: 1, away: -0.5 };

/**
 * Motion tuning (damped springs, close to critically damped): k = stiffness, c = damping.
 * Pose changes settle in roughly 300ms.
 */
const SPRING = {
    lean: { k: 210, c: 24 },
    gaze: { k: 240, c: 27 },
    tip: { k: 190, c: 19 },
    beak: { k: 230, c: 26 },
    bow: { k: 200, c: 25 },
    hop: { k: 320, c: 14 },
    bounce: { k: 210, c: 27 }
};

/* ---------- helpers ---------- */

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const f = (value: number) => value.toFixed(2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

type Spring = { x: number; v: number };
const makeSpring = (): Spring => ({ x: 0, v: 0 });

function stepSpring(s: Spring, target: number, k: number, c: number, dt: number) {
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
        s.v += (k * (target - s.x) - c * s.v) * h;
        s.x += s.v * h;
    }
}
const settled = (s: Spring, target: number) => Math.abs(s.x - target) < 0.002 && Math.abs(s.v) < 0.01;

type Pose = { lean: number; tip: number; gx: number; gy: number; bow: number };
type Placement = { transform: string; fx: number; fy: number; rot: number };

/**
 * Where a character's art and face go for a pose. The lean is a shear that keeps the bottom
 * on the ground (x moves by lean * height-above-ground / total height); the bow scales the
 * height around the ground line (squash = peering down, stretch = standing tall); the book
 * can also tip over around its bottom-left corner. The face follows the same mapping but
 * stays upright and unscaled (apart from the tip), so it never gets skewed.
 */
function place(shape: Shape, pose: Pose): Placement {
    const k = pose.lean / (GROUND - shape.top);
    const sy = 1 - BOW_SCALE * pose.bow;
    let transform = `matrix(1 0 ${(-k).toFixed(5)} ${sy.toFixed(5)} ${f(k * GROUND)} ${f(GROUND * (1 - sy))})`;
    const faceX = shape.face.x + pose.gx * shape.slide;
    const faceY = shape.face.y + pose.gy * 4;
    let fx = faceX + k * (GROUND - faceY);
    let fy = GROUND - sy * (GROUND - faceY);
    let rot = shape.id === "apple" ? -3 * pose.gx : 0;

    if (shape.id === "book" && Math.abs(pose.tip) > 0.0005) {
        const angle = BOOK_TIP_DEG * pose.tip;
        const rad = (angle * Math.PI) / 180;
        const [px, py] = [shape.x0, GROUND];
        const dx = fx - px;
        const dy = fy - py;
        fx = px + dx * Math.cos(rad) - dy * Math.sin(rad);
        fy = py + dx * Math.sin(rad) + dy * Math.cos(rad);
        transform = `rotate(${f(angle)} ${px} ${py}) ${transform}`;
        rot += angle;
    }
    return { transform, fx, fy, rot };
}

const REST: Pose = { lean: 0, tip: 0, gx: 0, gy: 0, bow: 0 };
const faceTransform = (p: Placement) => `translate(${f(p.fx)} ${f(p.fy)}) rotate(${f(p.rot)})`;

/**
 * The pencil's mouth: a short line at rest; when curious, a long "beak" toward the form
 * (side by side) or, with the form below (stacked), a wider mouth centred under its eye.
 */
const beakLine = (t: number, stacked = false) =>
    stacked ? { x1: mix(-29, -18, t), x2: mix(4, 18, t) } : { x1: mix(-29, -6, t), x2: mix(4, 50, t) };

/* ---------- component ---------- */

export function SchoolCompanion({ handsOnFields = false }: SchoolCompanionProps) {
    const hostRef = useRef<HTMLElement>(null);
    const svgRef = useRef<SVGSVGElement>(null);
    const handsRef = useRef(handsOnFields);

    useEffect(() => {
        handsRef.current = handsOnFields;
    }, [handsOnFields]);

    useEffect(() => {
        const host = hostRef.current;
        const svg = svgRef.current;
        if (!host || !svg) return;

        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
        const stackedMq = window.matchMedia(STACKED_QUERY);
        const chars = SHAPES.map(shape => {
            const el = svg.querySelector<SVGGElement>(`[data-char="${shape.id}"]`)!;
            const q = (name: string) => el.querySelector<SVGElement>(`[data-part="${name}"]`);
            const initial = place(shape, REST);
            return {
                shape,
                el,
                hopEl: q("hop"),
                art: q("art"),
                face: q("face"),
                pupils: q("pupils"),
                beak: q("beak"),
                state: "idle" as State,
                pendingAt: null as number | null,
                pendingState: "idle" as State,
                lean: makeSpring(),
                gx: makeSpring(),
                gy: makeSpring(),
                tip: makeSpring(),
                beakS: makeSpring(),
                bow: makeSpring(),
                hop: makeSpring(),
                /** 0..1: how much of the excited bounce shows (eases it in and out). */
                bounce: makeSpring(),
                fx: initial.fx,
                fy: initial.fy
            };
        });

        let pointer: { x: number; y: number } | null = null;
        let passwordFocus = false;
        let displayNameFocus = false;
        let engaged = false;
        let errorAt = -Infinity;
        let current: State = "idle";
        let hopTurn = 0;
        let last = 0;
        let frame = 0;
        let errorTimer = 0;

        const kick = () => {
            if (!frame) frame = requestAnimationFrame(step);
        };

        const overall = (now: number): State =>
            now - errorAt < ERROR_MS
                ? "error"
                : passwordFocus
                  ? "away"
                  : displayNameFocus
                    ? "excited"
                    : engaged
                      ? "focus"
                      : "idle";

        const refresh = () => {
            const now = performance.now();
            const next = overall(now);
            if (next !== current) {
                current = next;
                host.setAttribute("data-sq-state", next);
                chars.forEach((c, i) => {
                    c.pendingState = next;
                    c.pendingAt = reduce.matches ? 0 : now + i * STAGGER_MS;
                });
            }
            kick();
        };

        function step(time: number) {
            frame = 0;
            const dt = last ? clamp((time - last) / 1000, 0.001, 0.033) : 0.016;
            last = time;
            const calm = reduce.matches;
            const stacked = stackedMq.matches; // form below the stage instead of on its right
            const rect = svg!.getBoundingClientRect();
            const unit = rect.width / VIEW_W;
            let busy = false;

            chars.forEach((c, i) => {
                const { shape } = c;

                // stagger: wait for this character's turn
                if (c.pendingAt !== null) {
                    if (time >= c.pendingAt) {
                        c.pendingAt = null;
                        c.state = c.pendingState;
                        c.el.setAttribute("data-state", c.state);
                    } else {
                        busy = true;
                    }
                }
                const st = c.state;

                // targets
                let gaze = { x: 0, y: 0 };
                if (st === "idle") {
                    if (pointer && !calm && unit) {
                        gaze = {
                            x: clamp((pointer.x - (rect.left + c.fx * unit)) / GAZE_RANGE, -1, 1),
                            y: clamp((pointer.y - (rect.top + c.fy * unit)) / GAZE_RANGE, -1, 1)
                        };
                    }
                } else if (st === "excited") {
                    gaze = EXCITED_GAZE[shape.id];
                } else if (stacked && st !== "error") {
                    gaze = STACKED_GAZE[st][shape.id];
                } else {
                    const errorGaze = stacked ? STACKED_ERROR_GAZE : ERROR_GAZE;
                    gaze = (st === "error" && errorGaze[shape.id]) || GAZE[st];
                }
                const leanT =
                    stacked && (st === "focus" || st === "away")
                        ? shape.stackedLean[st]
                        : shape.lean[st] + (st === "idle" ? 5 * gaze.x : 0);
                const tipT = st === "error" && shape.id === "book" ? 1 : 0;
                const beakT = st === "focus" ? 1 : 0;
                const bowT = stacked ? (STACKED_BOW[st] ?? 0) : 0;
                const bounceT = st === "excited" && !calm ? 1 : 0;

                const moves: [Spring, number, { k: number; c: number }][] = [
                    [c.lean, leanT, SPRING.lean],
                    [c.gx, gaze.x, SPRING.gaze],
                    [c.gy, gaze.y, SPRING.gaze],
                    [c.tip, tipT, SPRING.tip],
                    [c.beakS, beakT, SPRING.beak],
                    [c.bow, bowT, SPRING.bow],
                    [c.hop, 0, SPRING.hop],
                    [c.bounce, bounceT, SPRING.bounce]
                ];
                for (const [s, target, cfg] of moves) {
                    if (calm) {
                        s.x = target;
                        s.v = 0;
                    } else {
                        stepSpring(s, target, cfg.k, cfg.c, dt);
                        if (!settled(s, target)) busy = true;
                    }
                }

                // draw
                const p = place(shape, {
                    lean: c.lean.x,
                    tip: c.tip.x,
                    gx: c.gx.x,
                    gy: c.gy.x,
                    bow: c.bow.x
                });
                c.fx = p.fx;
                c.fy = p.fy;
                c.art?.setAttribute("transform", p.transform);
                c.face?.setAttribute("transform", faceTransform(p));
                c.pupils?.setAttribute(
                    "transform",
                    `translate(${f(c.gx.x * shape.pupil)} ${f(c.gy.x * shape.pupil * 0.8)})`
                );
                // excited: little hops, each character slightly out of phase; keeps the loop alive
                const amount = clamp(c.bounce.x, 0, 1);
                const bounce =
                    amount > 0.001
                        ? -BOUNCE_H *
                          amount *
                          Math.abs(Math.sin((time / 1000) * Math.PI * BOUNCE_HZ + i * 0.9))
                        : 0;
                if (amount > 0.001) busy = true;
                c.hopEl?.setAttribute("transform", `translate(0 ${f(c.hop.x + bounce)})`);
                if (c.beak) {
                    const line = beakLine(clamp(c.beakS.x, 0, 1.2), stacked);
                    c.beak.setAttribute("x1", f(line.x1));
                    c.beak.setAttribute("x2", f(line.x2));
                }
            });

            if (busy) frame = requestAnimationFrame(step);
            else last = 0;
        }

        // --- pointer (idle gaze) ---
        const onPointerMove = (event: PointerEvent) => {
            pointer = { x: event.clientX, y: event.clientY };
            kick();
        };
        const onPointerLeave = (event: MouseEvent) => {
            if (event.relatedTarget) return;
            pointer = null;
            kick();
        };
        window.addEventListener("pointermove", onPointerMove);
        document.addEventListener("mouseout", onPointerLeave);

        // --- layout switches between side-by-side and stacked (resize / rotation) ---
        stackedMq.addEventListener("change", kick);

        // --- display name focused? (focusin/focusout on the page wrapper; read-only) ---
        const auth: HTMLElement | Document = document.querySelector<HTMLElement>(".sq-auth") ?? document;
        const isDisplayName = (el: EventTarget | null) =>
            el instanceof HTMLElement &&
            (el.id === DISPLAY_NAME_FIELD || el.getAttribute("name") === DISPLAY_NAME_FIELD);
        const updateDisplayName = (el: EventTarget | null) => {
            const next = isDisplayName(el);
            if (next === displayNameFocus) return;
            displayNameFocus = next;
            refresh();
        };
        const onFocusIn = (event: Event) => updateDisplayName(event.target);
        const onFocusOut = (event: Event) => updateDisplayName((event as FocusEvent).relatedTarget);
        auth.addEventListener("focusin", onFocusIn);
        auth.addEventListener("focusout", onFocusOut);
        displayNameFocus = isDisplayName(document.activeElement);

        // --- form signals (read-only) ---
        const stopPassword = observePasswordFocus(isPassword => {
            passwordFocus = isPassword;
            refresh();
        });
        const stopFields = observeFormActivity({
            onEngaged: isEngaged => {
                engaged = isEngaged;
                refresh();
            },
            onType: () => {
                if (reduce.matches) return;
                // the pencil nods along with every key; optionally the others take turns hopping
                const pencil = chars.find(c => c.shape.id === "pencil");
                if (pencil) pencil.hop.v = Math.max(pencil.hop.v - 40, -70);
                if (handsRef.current) {
                    const c = chars[hopTurn++ % chars.length];
                    c.hop.v = Math.max(c.hop.v - 60, -90);
                }
                kick();
            }
        });
        const stopErrors = observeFormErrors(() => {
            errorAt = performance.now();
            refresh();
            window.clearTimeout(errorTimer);
            errorTimer = window.setTimeout(refresh, ERROR_MS + 30);
        });

        refresh();
        step(performance.now()); // draw the resting pose

        return () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(errorTimer);
            window.removeEventListener("pointermove", onPointerMove);
            document.removeEventListener("mouseout", onPointerLeave);
            stackedMq.removeEventListener("change", kick);
            auth.removeEventListener("focusin", onFocusIn);
            auth.removeEventListener("focusout", onFocusOut);
            stopPassword();
            stopFields();
            stopErrors();
        };
    }, []);

    return (
        <aside ref={hostRef} className="sq-companion sq-companion--m1" aria-hidden="true" data-sq-state="idle">
            <svg
                ref={svgRef}
                viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                className="sq-companion__art"
                role="presentation"
            >
                {SHAPES.map(shape => {
                    const p = place(shape, REST);
                    return (
                        <g
                            key={shape.id}
                            className={`sq-char sq-char--${shape.id}`}
                            data-char={shape.id}
                            data-state="idle"
                        >
                            <g data-part="hop">
                                <g
                                    className="sq-breath"
                                    style={
                                        {
                                            "--sq-breath": shape.breath[0],
                                            "--sq-breath-delay": shape.breath[1]
                                        } as CSSProperties
                                    }
                                >
                                    <g data-part="art" transform={p.transform}>
                                        <Art id={shape.id} />
                                    </g>
                                    <g data-part="face" transform={faceTransform(p)}>
                                        <Face shape={shape} />
                                    </g>
                                </g>
                            </g>
                        </g>
                    );
                })}
            </svg>
        </aside>
    );
}

/* ---------- art: the school things, drawn at rest (the script moves them as a whole) ---------- */

/** Five-point star outline around (cx, cy), for the board's chalk doodle. */
function starPath(cx: number, cy: number, outer: number, inner: number) {
    const points = Array.from({ length: 10 }, (_, i) => {
        const angle = ((-90 + i * 36) * Math.PI) / 180;
        const r = i % 2 ? inner : outer;
        return `${f(cx + r * Math.cos(angle))} ${f(cy + r * Math.sin(angle))}`;
    });
    return `M${points.join("L")}Z`;
}

/** Layers with data-show are cross-faded by CSS, like the face expressions. */
function Art({ id }: { id: CharId }) {
    if (id === "book") {
        // Standing upright, cover facing us, seen a little from above and from the right: the
        // spine (on the right, bound like a Persian book) and the top of the page block show
        // that it has thickness, which is what makes it read as a book rather than a box.
        return (
            <>
                {/* spine, turned a little toward us, with raised gold bands */}
                <path className="sq-book__spine" d="M209 32L225 22V270L209 280Z" />
                <path className="sq-book__band" d="M209 44L225 34V38L209 48Z" />
                <path className="sq-book__band" d="M209 52L225 42V44L209 54Z" />
                <path className="sq-book__band" d="M209 92L225 82V84L209 94Z" />
                {/* top: the edges of the covers with the pages between them */}
                <path className="sq-book__spine" d="M111 32H209L225 22H127Z" />
                <path className="sq-book__pages" d="M117 30.75H211L223 23.25H129Z" />
                <path className="sq-book__page-lines" d="M121 28.25H215M125 25.75H219" />
                {/* front cover: an embossed frame, the hinge groove next to the spine, gold corners */}
                <rect className="sq-char__body" x="111" y="32" width="98" height="248" />
                <rect className="sq-book__frame" x="120" y="40" width="78" height="232" rx="3" />
                <path className="sq-book__hinge" d="M204 32V280" />
                <path className="sq-book__corner" d="M111 32H127L111 48Z" />
                <path className="sq-book__corner" d="M111 280H127L111 264Z" />
                <rect className="sq-book__label" x="133" y="100" width="54" height="26" rx="4" />
                <path className="sq-book__title" d="M141 109h38M141 118h24" />
                {/* error: a red correction mark on the label */}
                <path className="sq-x sq-mark" data-show="error" d="M147 104l26 18M173 104l-26 18" />
                {/* a ribbon bookmark comes out of the pages and drapes over the front */}
                <path className="sq-book__ribbon" d="M194 26H201V72L197.5 67L194 72Z" />
            </>
        );
    }

    if (id === "board") {
        return (
            <>
                <rect className="sq-char__body" x="192" y="104" width="71" height="176" />
                <rect className="sq-board__frame" x="195.5" y="107.5" width="64" height="169" rx="2" />
                {/* chalk: a little sum, a star when excited, a question mark on an error */}
                <g className="sq-x" data-show="idle focus away">
                    <path
                        className="sq-chalk"
                        d="M203 146l3 -3v12M211 149h8M215 145v8M223 145q3 -3 6 0q2 3 -6 10h7"
                    />
                    <path className="sq-chalk sq-chalk--faint" d="M202 165q6 -3 12 0t12 0" />
                </g>
                <path className="sq-x sq-chalk" data-show="excited" d={starPath(216, 154, 10, 4.2)} />
                <path
                    className="sq-x sq-chalk"
                    data-show="error"
                    d="M211 148q0 -6 6 -6q6 0 6 5.5q0 3.5 -6 5.5v4M217 162.5v.5"
                />
            </>
        );
    }

    if (id === "pencil") {
        // Standing on its eraser, sharpened tip up.
        return (
            <>
                <path className="sq-pencil__wood" d="M245 210V204L284.5 150L324 204V210Z" />
                <path className="sq-pencil__lead" d="M274.6 164L284.5 150L294.4 164Z" />
                <path
                    className="sq-char__body"
                    d="M245 280V200q6.58 9 13.17 0q6.58 9 13.17 0q6.58 9 13.17 0q6.58 9 13.17 0q6.58 9 13.17 0q6.58 9 13.15 0V280Z"
                />
                <rect className="sq-pencil__facet" x="262.5" y="204" width="3" height="52" />
                <rect className="sq-pencil__facet" x="303.5" y="204" width="3" height="52" />
                <rect className="sq-pencil__ferrule" x="245" y="256" width="79" height="10" />
                <path className="sq-pencil__ferrule-line" d="M245 261h79" />
                <rect className="sq-pencil__eraser" x="245" y="266" width="79" height="14" />
                {/* excited: a little flourish, as if signing a name */}
                <path
                    className="sq-x sq-pencil__flourish"
                    data-show="excited"
                    pathLength={1}
                    d="M290 146q10 -16 20 -8q8 8 -4 10q-10 1 -2 -10q8 -10 22 -6"
                />
            </>
        );
    }

    // apple: a half apple sitting on the ground (the stem is behind the body)
    return (
        <>
            <path className="sq-apple__stem" d="M130 184q-1 -12 4 -20" />
            <path className="sq-apple__leaf" d="M134 168q12 -15 30 -9q-10 15 -30 9z" />
            <path
                className="sq-char__body"
                d="M35 280C35 224.77 77.76 180 130.5 180C183.24 180 226 224.77 226 280Z"
            />
            <path className="sq-apple__shine" d="M54 250q4 -24 24 -40" />
        </>
    );
}

/* ---------- faces: expressions are layered and cross-faded by CSS (data-show = states) ---------- */

function Face({ shape }: { shape: Shape }) {
    const blink = {
        "--sq-blink": shape.blink[0],
        "--sq-blink-delay": shape.blink[1]
    } as CSSProperties;

    if (shape.id === "book") {
        return (
            <>
                <g className="sq-x" data-show="idle focus excited away error">
                    <g className="sq-blink" style={blink}>
                        <circle className="sq-char__sclera" cx="-14" cy="0" r="6.5" />
                        <circle className="sq-char__sclera" cx="14" cy="-3" r="6.5" />
                        <g data-part="pupils">
                            <circle className="sq-char__ink" cx="-14" cy="0" r="3.2" />
                            <circle className="sq-char__ink" cx="14" cy="-3" r="3.2" />
                        </g>
                    </g>
                </g>
                <path className="sq-x sq-char__line" data-show="idle" d="M-4 14h8" />
                <path className="sq-x sq-char__line" data-show="focus" d="M1 9v10" />
                {/* away: a small, innocent "o" (whistling, not looking) */}
                <circle className="sq-x sq-char__line" data-show="away" cx="-2" cy="15" r="2.6" />
                <path className="sq-x sq-char__ink" data-show="excited" d="M-9 11a9 8 0 0 0 18 0z" />
                <path className="sq-x sq-char__line" data-show="error" d="M-7 18q7 -7 14 0" />
            </>
        );
    }

    if (shape.id === "board") {
        return (
            <>
                <g className="sq-x" data-show="idle focus excited away error">
                    <g className="sq-blink" style={blink}>
                        <circle className="sq-char__sclera" cx="-9" cy="0" r="6.5" />
                        <circle className="sq-char__sclera" cx="9" cy="1" r="6.5" />
                        <g data-part="pupils">
                            <circle className="sq-char__ink" cx="-9" cy="0" r="3.2" />
                            <circle className="sq-char__ink" cx="9" cy="1" r="3.2" />
                        </g>
                    </g>
                </g>
                <path
                    className="sq-x sq-char__line sq-char__line--light"
                    data-show="excited"
                    d="M-7 13q7 7 14 0"
                />
            </>
        );
    }

    if (shape.id === "pencil") {
        const rest = beakLine(0);
        return (
            <>
                <g className="sq-x" data-show="idle focus excited away error">
                    <g className="sq-blink" style={blink}>
                        <g data-part="pupils">
                            <circle className="sq-char__ink" cx="0" cy="0" r="3.6" />
                        </g>
                    </g>
                </g>
                <path className="sq-x sq-char__ink" data-show="excited" d="M-22 12a8 7 0 0 0 16 0z" />
                <line
                    className="sq-x sq-char__line"
                    data-show="idle focus away"
                    data-part="beak"
                    x1={rest.x1}
                    y1="14"
                    x2={rest.x2}
                    y2="14"
                />
                <path
                    className="sq-x sq-char__line"
                    data-show="error"
                    d="M-22 15q4 -5 8 0t8 0t8 0"
                />
            </>
        );
    }

    // apple
    return (
        <>
            <g className="sq-x" data-show="idle focus excited away error">
                <g className="sq-blink" style={blink}>
                    <g data-part="pupils">
                        <circle className="sq-char__ink" cx="-19" cy="0" r="4.4" />
                        <circle className="sq-char__ink" cx="19" cy="0" r="4.4" />
                    </g>
                </g>
            </g>
            <path className="sq-x sq-char__ink" data-show="idle focus" d="M-8 9a8 8 0 0 0 16 0z" />
            <path className="sq-x sq-char__ink" data-show="excited" d="M-11 8a11 10 0 0 0 22 0z" />
            <path className="sq-x sq-char__line" data-show="away" d="M-5 11q5 4 10 0" />
            <path className="sq-x sq-char__line" data-show="error" d="M-7 15q7 -7 14 0" />
        </>
    );
}
