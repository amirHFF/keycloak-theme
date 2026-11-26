import { useEffect, useRef, type CSSProperties } from "react";
import { observeFormActivity, observeFormErrors, observePasswordFocus } from "../FormBridge";
import "./companion.css";

/**
 * Animation model 2 (pick it with <Companion model={2} />, see ../Companion.tsx).
 *
 * The side panel's cast: four flat geometric characters (a tall block, a short block,
 * a capsule and a dome) in the brand colours, standing together on one ground line.
 *
 *  idle     no field focused: eyes and faces follow the pointer, slow breathing and blinks (CSS)
 *  focus    a regular field (email, username...) is focused: everyone leans toward the form,
 *           the capsule's mouth stretches out toward it
 *  excited  the display name field is focused: they lean toward each other, look at each
 *           other with big smiles and bounce, as if they've been waiting for this
 *  away     a password field is focused: they turn their heads and eyes away from the form,
 *           politely not looking
 *  error    a validation/server error: sad faces, the tall one buckles, the short one looks up
 *
 * Everything is read-only: the panel only listens to focus/input events and never
 * touches the form, its fields or its submission.
 */

export type GeometricCompanionProps = {
    /** Each keystroke in a regular field makes one character hop (taking turns). Off by default. */
    handsOnFields?: boolean;
};

type State = "idle" | "focus" | "excited" | "away" | "error";
type CharId = "tall" | "block" | "pill" | "dome";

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
    /** Breathing and blinking rhythm: [duration, delay]. */
    breath: [string, string];
    blink: [string, string];
};

/** Drawn in this order: the first one stands furthest back. */
const SHAPES: Shape[] = [
    {
        id: "tall",
        x0: 111,
        x1: 225,
        top: 32,
        face: { x: 154, y: 62 },
        slide: 18,
        pupil: 2.8,
        lean: { idle: 0, focus: 18, excited: 12, away: -18, error: -4 },
        breath: ["4.6s", "0s"],
        blink: ["5.4s", "0.6s"]
    },
    {
        id: "block",
        x0: 192,
        x1: 263,
        top: 104,
        face: { x: 222, y: 124 },
        slide: 12,
        pupil: 2.8,
        lean: { idle: 0, focus: 14, excited: -10, away: -14, error: 0 },
        breath: ["3.9s", "-1.2s"],
        blink: ["6.1s", "2.2s"]
    },
    {
        id: "pill",
        x0: 245,
        x1: 324,
        top: 150,
        face: { x: 282, y: 178 },
        slide: 6,
        pupil: 2,
        lean: { idle: 0, focus: 8, excited: -10, away: -10, error: -5 },
        breath: ["4.2s", "-2.4s"],
        blink: ["4.8s", "3.4s"]
    },
    {
        id: "dome",
        x0: 35,
        x1: 226,
        top: 180,
        face: { x: 118, y: 222 },
        slide: 22,
        pupil: 3,
        lean: { idle: 0, focus: 8, excited: 8, away: -8, error: 0 },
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
    block: { x: -0.25, y: -1 }, // nervously looks up
    pill: { x: 0.5, y: 0.4 }
};
/** Excited: everyone looks at a neighbour. */
const EXCITED_GAZE: Record<CharId, Gaze> = {
    tall: { x: 1, y: 0.7 }, // down at the short block
    block: { x: -1, y: -0.8 }, // up at the tall one
    pill: { x: -1, y: -0.6 }, // over at the short block
    dome: { x: 0.6, y: -1 } // up at the tall one
};

/**
 * Motion tuning (damped springs, close to critically damped): k = stiffness, c = damping.
 * Pose changes settle in roughly 300ms.
 */
const SPRING = {
    lean: { k: 210, c: 24 },
    gaze: { k: 240, c: 27 },
    bend: { k: 190, c: 19 },
    beak: { k: 230, c: 26 },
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

type Pose = { lean: number; bend: number; gx: number; gy: number };
type Geometry = { d: string; fx: number; fy: number; rot: number };

const poly = (points: [number, number][]) =>
    `M${points.map(([x, y]) => `${f(x)} ${f(y)}`).join("L")}Z`;

/**
 * Outline and face placement of a character for a pose. The lean is a shear that keeps the
 * bottom on the ground; the tall block can also buckle (bend) around a joint.
 */
function geometry(shape: Shape, pose: Pose): Geometry {
    const { x0, x1, top } = shape;
    const h = GROUND - top;
    const sx = (x: number, y: number) => x + (pose.lean * (GROUND - y)) / h;
    const faceX = shape.face.x + pose.gx * shape.slide;
    const faceY = shape.face.y + pose.gy * 4;

    if (shape.id === "tall") {
        // lower part slants one way, the upper part tips the other: a buckled block
        const joint = GROUND - 0.42 * h;
        const shift = -18 * pose.bend;
        const angle = 14 * pose.bend;
        const cos = Math.cos((angle * Math.PI) / 180);
        const sin = Math.sin((angle * Math.PI) / 180);
        const jx = sx((x0 + x1) / 2, joint) + shift;
        const up = (x: number, y: number): [number, number] => {
            const dx = sx(x, y) + shift - jx;
            const dy = y - joint;
            return [jx + dx * cos - dy * sin, joint + dx * sin + dy * cos];
        };
        const [fx, fy] = up(faceX, faceY);
        return {
            d: poly([
                [x0, GROUND],
                [x1, GROUND],
                [sx(x1, joint) + shift, joint],
                up(x1, top),
                up(x0, top),
                [sx(x0, joint) + shift, joint]
            ]),
            fx,
            fy,
            rot: angle
        };
    }

    if (shape.id === "block") {
        return {
            d: poly([
                [x0, GROUND],
                [x1, GROUND],
                [sx(x1, top), top],
                [sx(x0, top), top]
            ]),
            fx: sx(faceX, faceY),
            fy: faceY,
            rot: 0
        };
    }

    if (shape.id === "pill") {
        const r = (x1 - x0) / 2;
        const cy = top + r;
        return {
            d: `M${x0} ${GROUND}L${f(sx(x0, cy))} ${cy}A${r} ${r} 0 0 1 ${f(sx(x1, cy))} ${cy}L${x1} ${GROUND}Z`,
            fx: sx(faceX, faceY),
            fy: faceY,
            rot: 0
        };
    }

    // dome: half an ellipse sitting on the ground
    const rx = (x1 - x0) / 2;
    const cx = x0 + rx;
    const k = 0.5523;
    const side = GROUND - k * h;
    const p = (x: number, y: number) => `${f(sx(x, y))} ${f(y)}`;
    return {
        d:
            `M${x0} ${GROUND}C${p(x0, side)} ${p(cx - k * rx, top)} ${p(cx, top)}` +
            `C${p(cx + k * rx, top)} ${p(x1, side)} ${x1} ${GROUND}Z`,
        fx: sx(faceX, faceY),
        fy: faceY,
        rot: -3 * pose.gx
    };
}

const REST: Pose = { lean: 0, bend: 0, gx: 0, gy: 0 };
const faceTransform = (g: Geometry) => `translate(${f(g.fx)} ${f(g.fy)}) rotate(${f(g.rot)})`;

/** The capsule's mouth: a short line at rest, a long "beak" toward the form when curious. */
const beakLine = (t: number) => ({ x1: mix(-29, -6, t), x2: mix(4, 50, t) });

/* ---------- component ---------- */

export function GeometricCompanion({ handsOnFields = false }: GeometricCompanionProps) {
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
        const chars = SHAPES.map(shape => {
            const el = svg.querySelector<SVGGElement>(`[data-char="${shape.id}"]`)!;
            const q = (name: string) => el.querySelector<SVGElement>(`[data-part="${name}"]`);
            const initial = geometry(shape, REST);
            return {
                shape,
                el,
                hopEl: q("hop"),
                body: q("body"),
                face: q("face"),
                pupils: q("pupils"),
                beak: q("beak"),
                state: "idle" as State,
                pendingAt: null as number | null,
                pendingState: "idle" as State,
                lean: makeSpring(),
                gx: makeSpring(),
                gy: makeSpring(),
                bend: makeSpring(),
                beakS: makeSpring(),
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
                } else {
                    gaze = (st === "error" && ERROR_GAZE[shape.id]) || GAZE[st];
                }
                const leanT = shape.lean[st] + (st === "idle" ? 5 * gaze.x : 0);
                const bendT = st === "error" && shape.id === "tall" ? 1 : 0;
                const beakT = st === "focus" ? 1 : 0;
                const bounceT = st === "excited" && !calm ? 1 : 0;

                const moves: [Spring, number, { k: number; c: number }][] = [
                    [c.lean, leanT, SPRING.lean],
                    [c.gx, gaze.x, SPRING.gaze],
                    [c.gy, gaze.y, SPRING.gaze],
                    [c.bend, bendT, SPRING.bend],
                    [c.beakS, beakT, SPRING.beak],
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
                const g = geometry(shape, {
                    lean: c.lean.x,
                    bend: c.bend.x,
                    gx: c.gx.x,
                    gy: c.gy.x
                });
                c.fx = g.fx;
                c.fy = g.fy;
                c.body?.setAttribute("d", g.d);
                c.face?.setAttribute("transform", faceTransform(g));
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
                    const line = beakLine(clamp(c.beakS.x, 0, 1.2));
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
                // the capsule nods along with every key; optionally the others take turns hopping
                const pill = chars.find(c => c.shape.id === "pill");
                if (pill) pill.hop.v = Math.max(pill.hop.v - 40, -70);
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
            auth.removeEventListener("focusin", onFocusIn);
            auth.removeEventListener("focusout", onFocusOut);
            stopPassword();
            stopFields();
            stopErrors();
        };
    }, []);

    return (
        <aside ref={hostRef} className="sq-companion sq-companion--m2" aria-hidden="true" data-sq-state="idle">
            <svg
                ref={svgRef}
                viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                className="sq-companion__art"
                role="presentation"
            >
                {SHAPES.map(shape => {
                    const g = geometry(shape, REST);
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
                                    <path className="sq-char__body" data-part="body" d={g.d} />
                                    <g data-part="face" transform={faceTransform(g)}>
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

/** Expressions are layered and cross-faded by CSS: each one lists the states it shows in. */
function Face({ shape }: { shape: Shape }) {
    const blink = {
        "--sq-blink": shape.blink[0],
        "--sq-blink-delay": shape.blink[1]
    } as CSSProperties;

    if (shape.id === "tall") {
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

    if (shape.id === "block") {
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

    if (shape.id === "pill") {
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

    // dome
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
