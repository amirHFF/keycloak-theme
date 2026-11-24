import { useEffect, useRef, type CSSProperties } from "react";
import { observeFormActivity, observePasswordFocus } from "./FormBridge";
import "./companion.css";

type HairStyle = "pigtails" | "short" | "curly";
type Quirk = "whistle" | "peek" | "nervous";

type Student = {
    x: number;
    scale: number;
    skin: string;
    hair: string;
    uniform: string;
    backpack: string;
    style: HairStyle;
    glasses?: boolean;
    /** Each student reacts to the password field in their own way. */
    quirk: Quirk;
};

export type CompanionProps = {
    /**
     * Hands react while someone types in a regular field (name, email...):
     * one student at a time gives a small arm pump per keystroke.
     * Off by default; the password reaction and the foot tap don't depend on it.
     */
    handsOnFields?: boolean;
    /** Shows the little phoenix (the "ققنوس" bot) hovering above the students. On by default. */
    showPhoenix?: boolean;
};

const VIEW_W = 360;
const GROUND_Y = 282;
/** Head centre and neck pivot, in a student's local coordinates (feet at 0,0). */
const HEAD_Y = -158;
const NECK_Y = -130;

/**
 * Direction the students look when the password field is focused.
 * The form sits on the right, so they look away to the left.
 * 1 = right, -1 = left. Also exposed to CSS as --look (used by the floating notes).
 */
const LOOK = -1;
/** The arm on the form's side; it is the one that lowers when someone peeks. */
const FORM_SIDE: "left" | "right" = LOOK < 0 ? "right" : "left";

/** Where the phoenix hovers, in the SVG's coordinates (centre of its body). */
const BIRD_X = 180;
const BIRD_Y = 42;

/** How far the pupils slide sideways while looking away (SVG units). */
const AWAY_PUPIL_X = 3.7;
const AWAY_PUPIL_Y = 0.5;

/** Delay between students when they start (or stop) looking away. */
const STAGGER_MS = 90;
/** Typing reactions (only with handsOnFields) are throttled to this gap. */
const PUMP_MIN_GAP_MS = 250;

/**
 * Motion tuning. Every movement is a damped spring, so it eases in, overshoots a
 * little and settles, and it can be interrupted at any moment without a jump.
 *  k: stiffness (higher = faster)   c: damping (lower = bouncier)
 *  kick: a small initial push the opposite way, which reads as a wind-up.
 */
const SPRING = {
    body: { k: 170, c: 13, kick: 1.6 },
    head: { k: 135, c: 11, kick: 1.1 }, // trails the body a little
    face: { k: 115, c: 10, kick: 0.7 }, // trails the head a little more
    arms: { k: 150, c: 11, kick: 2.2 },
    peek: { k: 220, c: 22 },
    pump: { k: 260, c: 12 }
};

const STUDENTS: Student[] = [
    {
        x: 74,
        scale: 0.94,
        skin: "#f3c9a5",
        hair: "#3b2418",
        uniform: "#20afa3",
        backpack: "#ff8a5b",
        style: "pigtails",
        quirk: "whistle"
    },
    {
        x: 180,
        scale: 1.06,
        skin: "#e2ab84",
        hair: "#1f1f27",
        uniform: "#2f5d8a",
        backpack: "#ffc857",
        style: "short",
        glasses: true,
        quirk: "peek"
    },
    {
        x: 286,
        scale: 0.98,
        skin: "#c68a60",
        hair: "#5a321b",
        uniform: "#f0b545",
        backpack: "#5b7fd6",
        style: "curly",
        quirk: "nervous"
    }
];

/* ---------- small helpers ---------- */

const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(max, value));
const f = (value: number) => value.toFixed(2);
const smooth = (x: number, from: number, to: number) => {
    const t = clamp((x - from) / (to - from), 0, 1);
    return t * t * (3 - 2 * t);
};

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
const settled = (s: Spring, target: number) =>
    Math.abs(s.x - target) < 0.0015 && Math.abs(s.v) < 0.01;

const createMotion = () => ({
    body: makeSpring(),
    head: makeSpring(),
    face: makeSpring(),
    arms: makeSpring(),
    peek: makeSpring(),
    pump: makeSpring(),
    /** 0 = facing the form, 1 = looking away (after the stagger delay). */
    target: 0,
    pendingAt: null as number | null,
    pendingTarget: 0,
    tilt: 0,
    px: 0,
    py: 0,
    tap: 0
});
type Motion = ReturnType<typeof createMotion>;

const armTransform = (pivotX: number, angle: number, scaleY: number) =>
    `translate(${pivotX} -114) rotate(${f(angle)}) scale(1 ${f(scaleY)}) translate(${-pivotX} 114)`;

/* ---------- component ---------- */

export function Companion({ handsOnFields = false, showPhoenix = true }: CompanionProps) {
    const svgRef = useRef<SVGSVGElement>(null);
    const handsRef = useRef(handsOnFields);

    useEffect(() => {
        handsRef.current = handsOnFields;
    }, [handsOnFields]);

    useEffect(() => {
        const svg = svgRef.current;
        if (!svg) return;

        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
        const parts = Array.from(svg.querySelectorAll<SVGGElement>(".sq-student")).map(
            group => {
                const q = (name: string) =>
                    group.querySelector<SVGElement>(`[data-part="${name}"]`);
                return {
                    body: q("body"),
                    head: q("head"),
                    face: q("face"),
                    pupils: q("pupils"),
                    eyesOpen: q("eyes-open"),
                    eyesClosed: q("eyes-closed"),
                    mouthBase: q("mouth-base"),
                    mouthAlt: q("mouth-alt"),
                    brows: q("brows"),
                    cheeks: q("cheeks"),
                    armLeft: q("arm-left"),
                    armRight: q("arm-right"),
                    leg: q("leg-tap"),
                    extras: q("extras")
                };
            }
        );
        const bq = (name: string) =>
            svg.querySelector<SVGElement>(`[data-part="${name}"]`);
        const bird = {
            body: bq("bird"),
            head: bq("bird-head"),
            pupils: bq("bird-pupils"),
            eyesOpen: bq("bird-eyes-open"),
            eyesClosed: bq("bird-eyes-closed"),
            wingLeft: bq("bird-wing-left"),
            wingRight: bq("bird-wing-right"),
            embers: bq("bird-embers")
        };
        const birdMotion = createMotion();
        const setTransform = (el: SVGElement | null, value: string) =>
            el?.setAttribute("transform", value);
        const setOpacity = (el: SVGElement | null, value: number) => {
            if (el) el.style.opacity = value.toFixed(3);
        };

        const motion: Motion[] = STUDENTS.map(createMotion);
        let pointer: { x: number; y: number } | null = null;
        let awayNow = false;
        let engaged = false;
        let peekOn = false;
        let cheer = 0;
        let lastPump = 0;
        let last = 0;
        let frame = 0;
        let peekTimer = 0;

        const kick = () => {
            if (!frame) frame = requestAnimationFrame(step);
        };

        /** Start moving toward a new pose, with a small wind-up push the other way. */
        const retarget = (s: Motion, next: number) => {
            if (next === s.target) return;
            const sign = next > s.target ? -1 : 1;
            s.target = next;
            if (reduce.matches) {
                for (const sp of [s.body, s.head, s.face, s.arms]) {
                    sp.x = next;
                    sp.v = 0;
                }
                return;
            }
            s.body.v += sign * SPRING.body.kick;
            s.head.v += sign * SPRING.head.kick;
            s.face.v += sign * SPRING.face.kick;
            s.arms.v += sign * SPRING.arms.kick;
        };

        const setAway = (next: boolean) => {
            awayNow = next;
            const now = performance.now();
            [...motion, birdMotion].forEach((s, index) => {
                s.pendingTarget = next ? 1 : 0;
                s.pendingAt = reduce.matches ? 0 : now + index * STAGGER_MS;
            });
            kick();
        };

        const cyclePeek = (open: boolean) => {
            peekOn = open;
            kick();
            peekTimer = window.setTimeout(() => cyclePeek(!open), open ? 1100 : 2600);
        };

        function step(time: number) {
            frame = 0;
            const dt = last ? clamp((time - last) / 1000, 0.001, 0.033) : 0.016;
            last = time;
            const t = time / 1000;
            const calm = reduce.matches;
            const easeTilt = 1 - Math.exp(-dt * 11);
            const easePupil = 1 - Math.exp(-dt * 15.5);
            const svgRect = svg!.getBoundingClientRect();
            const unit = svgRect.width / VIEW_W;
            let busy = awayNow && !calm; // the idle sway keeps running while looking away

            motion.forEach((s, i) => {
                const student = STUDENTS[i];
                const p = parts[i];

                // --- stagger: wait for this student's turn to start ---
                if (s.pendingAt !== null) {
                    if (time >= s.pendingAt) {
                        s.pendingAt = null;
                        retarget(s, s.pendingTarget);
                    } else {
                        busy = true;
                    }
                }

                // --- springs ---
                const peekTarget =
                    awayNow && s.target === 1 && peekOn && student.quirk === "peek"
                        ? 1
                        : 0;
                if (calm) {
                    s.peek.x = peekTarget;
                    s.peek.v = 0;
                    s.pump.x = 0;
                    s.pump.v = 0;
                } else {
                    stepSpring(s.body, s.target, SPRING.body.k, SPRING.body.c, dt);
                    stepSpring(s.head, s.target, SPRING.head.k, SPRING.head.c, dt);
                    stepSpring(s.face, s.target, SPRING.face.k, SPRING.face.c, dt);
                    stepSpring(s.arms, s.target, SPRING.arms.k, SPRING.arms.c, dt);
                    stepSpring(s.peek, peekTarget, SPRING.peek.k, SPRING.peek.c, dt);
                    stepSpring(s.pump, 0, SPRING.pump.k, SPRING.pump.c, dt);
                    if (
                        !settled(s.body, s.target) ||
                        !settled(s.head, s.target) ||
                        !settled(s.face, s.target) ||
                        !settled(s.arms, s.target) ||
                        !settled(s.peek, peekTarget) ||
                        !settled(s.pump, 0)
                    ) {
                        busy = true;
                    }
                }

                // --- eyes and head follow the pointer (or glance aside while looking away) ---
                let target = { tilt: 0, px: 0, py: 0 };
                if (awayNow) {
                    const sneaky = peekOn && student.quirk === "peek";
                    target = {
                        tilt: 0,
                        px: AWAY_PUPIL_X * LOOK * (sneaky ? -1 : 1),
                        py: AWAY_PUPIL_Y
                    };
                } else if (pointer && !calm) {
                    const headX = svgRect.left + student.x * unit;
                    const headY =
                        svgRect.top + (GROUND_Y + HEAD_Y * student.scale) * unit;
                    const lookX = clamp((pointer.x - headX) / 160, -1, 1);
                    const lookY = clamp((pointer.y - headY) / 160, -1, 1);
                    target = { tilt: lookX * 9, px: lookX * 3.4, py: lookY * 2.8 };
                }
                s.tilt += (target.tilt - s.tilt) * easeTilt;
                s.px += (target.px - s.px) * easePupil;
                s.py += (target.py - s.py) * easePupil;
                if (
                    Math.abs(target.tilt - s.tilt) > 0.02 ||
                    Math.abs(target.px - s.px) > 0.02 ||
                    Math.abs(target.py - s.py) > 0.02
                ) {
                    busy = true;
                }

                // --- foot tap while a regular field is focused ---
                if (student.quirk === "nervous") {
                    const wantsTap = engaged && !awayNow && !calm;
                    s.tap += ((wantsTap ? 1 : 0) - s.tap) * (1 - Math.exp(-dt * 8));
                    if (wantsTap || s.tap > 0.002) busy = true;
                }

                // --- pose ---
                const a = s.body.x;
                const ac = clamp(a, 0, 1);
                const bell = Math.max(0, 4 * ac * (1 - ac)); // 0 at both ends, 1 mid-turn: the hop
                const idle = calm ? 0 : smooth(a, 0.85, 1);
                const pc = clamp(s.peek.x, 0, 1);

                // body: lean, squash and stretch, a hop mid-turn, a slow bob when settled
                const squash = 0.25 * Math.max(0, -a);
                const bob = -1.5 * Math.sin(t * 2.1 + i * 1.3) * idle;
                setTransform(
                    p.body,
                    `translate(${f(2 * LOOK * a)} ${f(-9 * bell + bob)}) skewX(${f(-3.5 * LOOK * a)}) scale(${f(1 - 0.06 * a - 0.03 * bell)} ${f(1 + 0.05 * bell - squash)})`
                );

                // head: pointer tilt + turn away (trails the body) + a gentle "hmm" sway
                const sway = 2.2 * Math.sin(t * 1.7 + i * 1.1) * idle;
                const headRot = s.tilt + 7 * LOOK * s.head.x + sway;
                setTransform(
                    p.head,
                    `translate(${f(4 * LOOK * s.head.x)} 0) rotate(${f(headRot)} 0 ${NECK_Y})`
                );

                // face: slides across the head and narrows (fake three-quarter turn)
                setTransform(
                    p.face,
                    `translate(${f(6 * LOOK * s.face.x)} 0) scale(${f(1 - 0.1 * s.face.x)} 1)`
                );
                setTransform(p.pupils, `translate(${f(s.px)} ${f(s.py)})`);

                // eyes: shut while looking away, open for the peek; mouth swaps; brows and cheeks follow
                const closed = smooth(a, 0.3, 0.55);
                setOpacity(p.eyesOpen, Math.max(1 - closed, pc));
                setOpacity(p.eyesClosed, closed * (1 - pc));
                const alt = smooth(a, 0.4, 0.7);
                setOpacity(p.mouthBase, 1 - alt);
                setOpacity(p.mouthAlt, alt);
                setTransform(p.brows, `translate(0 ${f(-1.5 * closed - 3.5 * pc)})`);
                setOpacity(p.cheeks, 0.55 + 0.45 * clamp(s.face.x, 0, 1));
                setOpacity(p.extras, smooth(a, 0.5, 0.9));

                // arms: swing up over the eyes; the form-side hand drops when peeking; optional pump
                const ar = s.arms.x;
                const arc = clamp(ar, 0, 1.15);
                const leftUp = 211 + 12 * LOOK;
                const rightUp = -211 + 12 * LOOK;
                const leftScale = 1 + (0.86 + 0.13 * LOOK - 1) * arc;
                const rightScale = 1 + (0.86 - 0.13 * LOOK - 1) * arc;
                const leftAngle =
                    leftUp * ar + (FORM_SIDE === "left" ? 38 * pc : 0) + 30 * s.pump.x;
                const rightAngle =
                    rightUp * ar - (FORM_SIDE === "right" ? 38 * pc : 0) - 30 * s.pump.x;
                setTransform(p.armLeft, armTransform(-36, leftAngle, leftScale));
                setTransform(p.armRight, armTransform(36, rightAngle, rightScale));

                // foot tap
                const lift = s.tap * Math.pow(Math.max(0, Math.sin(t * 11)), 1.4);
                setTransform(p.leg, `translate(0 ${f(-3.5 * lift)})`);
            });

            // --- the phoenix: wings fold over its eyes, head turns away, eyes follow the pointer ---
            const bm = birdMotion;
            if (bm.pendingAt !== null) {
                if (time >= bm.pendingAt) {
                    bm.pendingAt = null;
                    retarget(bm, bm.pendingTarget);
                } else {
                    busy = true;
                }
            }
            if (!calm) {
                stepSpring(bm.body, bm.target, SPRING.body.k, SPRING.body.c, dt);
                stepSpring(bm.head, bm.target, SPRING.head.k, SPRING.head.c, dt);
                stepSpring(bm.arms, bm.target, SPRING.arms.k, SPRING.arms.c, dt);
                if (
                    !settled(bm.body, bm.target) ||
                    !settled(bm.head, bm.target) ||
                    !settled(bm.arms, bm.target)
                )
                    busy = true;
            }
            let birdTarget = { tilt: 0, px: 0, py: 0 };
            if (!awayNow && pointer && !calm) {
                const bx = svgRect.left + BIRD_X * unit;
                const by = svgRect.top + (BIRD_Y - 14) * unit;
                const lookX = clamp((pointer.x - bx) / 160, -1, 1);
                const lookY = clamp((pointer.y - by) / 160, -1, 1);
                birdTarget = { tilt: lookX * 7, px: lookX * 1.5, py: lookY * 1.2 };
            }
            bm.tilt += (birdTarget.tilt - bm.tilt) * easeTilt;
            bm.px += (birdTarget.px - bm.px) * easePupil;
            bm.py += (birdTarget.py - bm.py) * easePupil;
            if (
                Math.abs(birdTarget.tilt - bm.tilt) > 0.02 ||
                Math.abs(birdTarget.px - bm.px) > 0.02 ||
                Math.abs(birdTarget.py - bm.py) > 0.02
            ) {
                busy = true;
            }
            const ba = bm.body.x;
            setTransform(
                bird.body,
                `translate(${f(3 * LOOK * ba)} 0) rotate(${f(5 * LOOK * ba)} 0 12)`
            );
            setTransform(
                bird.head,
                `translate(${f(2.5 * LOOK * bm.head.x)} 0) rotate(${f(bm.tilt + 6 * LOOK * bm.head.x)} 0 -4)`
            );
            setTransform(bird.pupils, `translate(${f(bm.px)} ${f(bm.py)})`);
            const birdClosed = smooth(ba, 0.3, 0.55);
            setOpacity(bird.eyesOpen, 1 - birdClosed);
            setOpacity(bird.eyesClosed, birdClosed);
            const wing = `rotate(${f(-213 * bm.arms.x)}) scale(1 ${f(1 - 0.45 * clamp(bm.arms.x, 0, 1.15))})`;
            setTransform(bird.wingRight, wing);
            setTransform(bird.wingLeft, wing); // mirrored by its parent, so the same angle works
            setOpacity(bird.embers, 1 - 0.65 * clamp(ba, 0, 1));

            if (busy) frame = requestAnimationFrame(step);
            else last = 0;
        }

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

        const stopPassword = observePasswordFocus(isAway => {
            window.clearTimeout(peekTimer);
            peekOn = false;
            setAway(isAway);
            if (isAway && !reduce.matches)
                peekTimer = window.setTimeout(() => cyclePeek(true), 1500);
        });

        const stopFields = observeFormActivity({
            onEngaged: isEngaged => {
                engaged = isEngaged;
                kick();
            },
            onType: () => {
                if (!handsRef.current || awayNow || reduce.matches) return;
                const now = performance.now();
                if (now - lastPump < PUMP_MIN_GAP_MS) return;
                lastPump = now;
                const s = motion[cheer++ % motion.length];
                s.pump.v = Math.min(s.pump.v + 20, 32);
                kick();
            }
        });

        step(performance.now()); // draw the resting pose

        return () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(peekTimer);
            window.removeEventListener("pointermove", onPointerMove);
            document.removeEventListener("mouseout", onPointerLeave);
            stopPassword();
            stopFields();
        };
    }, [showPhoenix]);

    return (
        <aside
            className="sq-companion"
            aria-hidden="true"
            style={{ "--look": LOOK } as CSSProperties}
        >
            <svg
                ref={svgRef}
                viewBox={`0 0 ${VIEW_W} 300`}
                className="sq-companion__art"
                role="presentation"
            >
                <defs>
                    <linearGradient id="sq-bird-body" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0" stopColor="#2dbdb4" />
                        <stop offset="1" stopColor="#2f5d8a" />
                    </linearGradient>
                    <linearGradient id="sq-bird-gold" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0" stopColor="#ffd978" />
                        <stop offset="1" stopColor="#f0a93a" />
                    </linearGradient>
                </defs>
                {showPhoenix && <Phoenix />}
                {STUDENTS.map((student, index) => (
                    <g
                        key={index}
                        className="sq-student"
                        transform={`translate(${student.x} ${GROUND_Y}) scale(${student.scale})`}
                    >
                        <ellipse
                            cx="0"
                            cy="0"
                            rx="36"
                            ry="5"
                            className="sq-student__shadow"
                        />
                        <g data-part="body">
                            <StudentFigure student={student} />
                        </g>
                        <Extras student={student} />
                    </g>
                ))}
            </svg>
        </aside>
    );
}

function StudentFigure({ student }: { student: Student }) {
    const { skin, hair, uniform, backpack, style, glasses, quirk } = student;

    return (
        <>
            {/* Legs and shoes (the nervous student's right foot taps) */}
            <rect x="-15" y="-50" width="11" height="46" rx="4" fill="#2c3a52" />
            <ellipse cx="-10" cy="-4" rx="11" ry="5" fill="#23262e" />
            <g data-part={quirk === "nervous" ? "leg-tap" : undefined}>
                <rect x="4" y="-50" width="11" height="46" rx="4" fill="#2c3a52" />
                <ellipse cx="10" cy="-4" rx="11" ry="5" fill="#23262e" />
            </g>

            {/* Neck and torso */}
            <rect x="-7" y="-134" width="14" height="16" fill={skin} />
            <path
                d="M-32 -46V-100Q-32 -122 -10 -122H10Q32 -122 32 -100V-46Z"
                fill={uniform}
            />

            {/* Collar and backpack straps */}
            <path d="M-13 -122L0 -106L13 -122Z" fill="#fff" />
            <rect x="-25" y="-120" width="7" height="52" rx="3.5" fill={backpack} />
            <rect x="18" y="-120" width="7" height="52" rx="3.5" fill={backpack} />
            <circle cx="0" cy="-92" r="2.2" className="sq-student__ink" />
            <circle cx="0" cy="-78" r="2.2" className="sq-student__ink" />
            {/* A small feather crest: the phoenix's school badge */}
            <path d="M10 -88Q4 -96 10 -106Q16 -96 10 -88Z" fill="#fff" opacity=".92" />
            <path
                d="M10 -90V-102"
                stroke="#000"
                strokeOpacity=".18"
                strokeWidth="1"
                strokeLinecap="round"
            />

            {/* Head: tilts toward the pointer, turns aside while the password is focused */}
            <g data-part="head">
                {style === "pigtails" && (
                    <g fill={hair}>
                        <ellipse cx="-37" cy="-150" rx="9" ry="15" />
                        <ellipse cx="37" cy="-150" rx="9" ry="15" />
                        <circle cx="-31" cy="-163" r="3.5" fill={backpack} />
                        <circle cx="31" cy="-163" r="3.5" fill={backpack} />
                    </g>
                )}
                <circle cx="-28" cy={HEAD_Y + 2} r="6" fill={skin} />
                <circle cx="28" cy={HEAD_Y + 2} r="6" fill={skin} />

                <circle cx="0" cy={HEAD_Y} r="28" fill={skin} />
                <FrontHair style={style} hair={hair} />

                <g data-part="face">
                    <path
                        d="M-15 -168q5 -3 10 0M5 -168q5 -3 10 0"
                        className="sq-student__brow"
                        stroke={hair}
                        data-part="brows"
                    />
                    <g data-part="eyes-open">
                        <g data-part="pupils">
                            <circle
                                cx="-10"
                                cy="-157"
                                r="3.8"
                                className="sq-student__ink"
                            />
                            <circle
                                cx="10"
                                cy="-157"
                                r="3.8"
                                className="sq-student__ink"
                            />
                            <circle cx="-8.8" cy="-158.4" r="1.1" fill="#fff" />
                            <circle cx="11.2" cy="-158.4" r="1.1" fill="#fff" />
                        </g>
                    </g>
                    <path
                        d="M-15 -156q5 -6 10 0M5 -156q5 -6 10 0"
                        className="sq-student__eyes-closed"
                        data-part="eyes-closed"
                        style={{ opacity: 0 }}
                    />
                    {glasses && (
                        <g className="sq-student__glasses">
                            <circle cx="-10" cy="-157" r="8" />
                            <circle cx="10" cy="-157" r="8" />
                            <path d="M-2 -157h4M-18 -158l-9 -2M18 -158l9 -2" />
                        </g>
                    )}
                    <g data-part="cheeks" style={{ opacity: 0.55 }}>
                        <circle
                            cx="-17"
                            cy="-146"
                            r="4.5"
                            className="sq-student__cheek"
                        />
                        <circle cx="17" cy="-146" r="4.5" className="sq-student__cheek" />
                    </g>
                    <path
                        d="M-7 -143q7 6 14 0"
                        className="sq-student__mouth"
                        data-part="mouth-base"
                    />
                    <AltMouth quirk={quirk} />
                </g>

                {style === "curly" && (
                    <g fill={hair}>
                        <circle cx="-22" cy="-174" r="10" />
                        <circle cx="-8" cy="-184" r="11" />
                        <circle cx="8" cy="-184" r="11" />
                        <circle cx="22" cy="-174" r="10" />
                        <circle cx="-28" cy="-161" r="7" />
                        <circle cx="28" cy="-161" r="7" />
                    </g>
                )}
            </g>

            {/* Arms: drawn last so they can come up over the face (hands over eyes). */}
            <g data-part="arm-left">
                <rect x="-42" y="-114" width="12" height="58" rx="6" fill={uniform} />
                <rect
                    x="-42"
                    y="-114"
                    width="12"
                    height="58"
                    rx="6"
                    className="sq-student__shade"
                />
                <circle cx="-36" cy="-55" r="7" fill={skin} />
            </g>
            <g data-part="arm-right">
                <rect x="30" y="-114" width="12" height="58" rx="6" fill={uniform} />
                <rect
                    x="30"
                    y="-114"
                    width="12"
                    height="58"
                    rx="6"
                    className="sq-student__shade"
                />
                <circle cx="36" cy="-55" r="7" fill={skin} />
            </g>
        </>
    );
}

/**
 * The ققنوس bot: a small phoenix in the logo's teal, blue and gold.
 * Static drawing + a few CSS idle loops (hover, wing twitch, rising sparks).
 * Reactions (hiding its eyes behind its wings, looking at the pointer) come from the script.
 * Each moving part sits in its own <g> whose origin is its pivot, so CSS and script never fight.
 */
function Phoenix() {
    const sparks = [
        { x: -30, dx: "-8px", delay: 0, star: true },
        { x: -14, dx: "5px", delay: 1.1, star: false },
        { x: 16, dx: "-4px", delay: 0.6, star: false },
        { x: 32, dx: "9px", delay: 1.7, star: true }
    ];
    const wing = (
        <g className="sq-bird__flap">
            <path
                d="M-3 -4Q10 -2 13 12Q15 22 11 28Q9 20 3 14Q-3 8 -3 -4Z"
                fill="url(#sq-bird-body)"
            />
            <path d="M12 12Q14 22 11 28Q10 22 12 12Z" fill="url(#sq-bird-gold)" />
        </g>
    );

    return (
        <g transform={`translate(${BIRD_X} ${BIRD_Y})`}>
            <g data-part="bird-embers">
                {sparks.map((spark, n) => (
                    <g key={n} transform={`translate(${spark.x} 18)`}>
                        <g
                            className="sq-spark"
                            style={
                                {
                                    "--dx": spark.dx,
                                    "--t": `${spark.delay}s`
                                } as CSSProperties
                            }
                        >
                            {spark.star ? (
                                <path
                                    d="M0 -4.5L1.3 -1.3L4.5 0L1.3 1.3L0 4.5L-1.3 1.3L-4.5 0L-1.3 -1.3Z"
                                    fill="#ffc857"
                                />
                            ) : (
                                <circle r="2" fill="#2dbdb4" />
                            )}
                        </g>
                    </g>
                ))}
            </g>

            <g className="sq-bird__float">
                <g data-part="bird">
                    {/* Tail: three flame feathers */}
                    <path
                        d="M-8 8Q-20 18 -14 28Q-7 22 -3 12Z"
                        fill="url(#sq-bird-body)"
                    />
                    <path d="M8 8Q20 18 14 28Q7 22 3 12Z" fill="url(#sq-bird-body)" />
                    <path d="M-4 10Q-6 24 0 31Q6 24 4 10Z" fill="url(#sq-bird-gold)" />

                    {/* Body */}
                    <ellipse cx="0" cy="2" rx="15" ry="17" fill="url(#sq-bird-body)" />
                    <ellipse cx="0" cy="6" rx="9" ry="11" fill="#d9fbf6" opacity=".8" />

                    {/* Head */}
                    <g data-part="bird-head">
                        <path
                            d="M0 -24Q-5 -31 0 -37Q5 -31 0 -24Z"
                            fill="url(#sq-bird-gold)"
                        />
                        <path
                            d="M-4 -24Q-12 -28 -11 -35Q-4 -31 -2 -24Z"
                            fill="url(#sq-bird-gold)"
                        />
                        <path
                            d="M4 -24Q12 -28 11 -35Q4 -31 2 -24Z"
                            fill="url(#sq-bird-gold)"
                        />
                        <circle cx="0" cy="-14" r="11" fill="#2dbdb4" />
                        <g data-part="bird-eyes-open">
                            <circle cx="-4.5" cy="-15" r="3.4" fill="#fff" />
                            <circle cx="4.5" cy="-15" r="3.4" fill="#fff" />
                            <g data-part="bird-pupils">
                                <circle
                                    cx="-4.5"
                                    cy="-15"
                                    r="1.9"
                                    className="sq-student__ink"
                                />
                                <circle
                                    cx="4.5"
                                    cy="-15"
                                    r="1.9"
                                    className="sq-student__ink"
                                />
                            </g>
                        </g>
                        <path
                            d="M-7.5 -15q3 -3.5 6 0M1.5 -15q3 -3.5 6 0"
                            className="sq-student__eyes-closed"
                            data-part="bird-eyes-closed"
                            style={{ opacity: 0, strokeWidth: 1.8 }}
                        />
                        <path d="M-2.5 -11L0 -6.5L2.5 -11Z" fill="url(#sq-bird-gold)" />
                        <circle cx="-8" cy="-10" r="2" fill="#ff7a85" opacity=".45" />
                        <circle cx="8" cy="-10" r="2" fill="#ff7a85" opacity=".45" />
                    </g>

                    {/* Wings: drawn last so they can fold up over the eyes */}
                    <g transform="translate(13 -2)">
                        <g data-part="bird-wing-right">{wing}</g>
                    </g>
                    <g transform="translate(-13 -2) scale(-1 1)">
                        <g data-part="bird-wing-left">{wing}</g>
                    </g>
                </g>
            </g>
        </g>
    );
}

/** The mouth shown while looking away: whistling, nervous, or smirking. */
function AltMouth({ quirk }: { quirk: Quirk }) {
    const common = {
        className: "sq-student__mouth",
        "data-part": "mouth-alt",
        style: { opacity: 0 }
    } as const;
    if (quirk === "whistle") return <circle cx="0" cy="-142" r="2.8" {...common} />;
    if (quirk === "nervous")
        return <path d="M-8 -143q2 -3.5 4 0t4 0t4 0t4 0" {...common} />;
    return <path d="M-8 -144q9 8 16 -3" {...common} />;
}

/** Floating music notes for the whistler, a sweat drop for the nervous one. */
function Extras({ student }: { student: Student }) {
    if (student.quirk === "whistle") {
        return (
            <g data-part="extras" style={{ opacity: 0 }}>
                <g transform={`translate(${LOOK * 34} -172)`}>
                    {[0, 1].map(n => (
                        <g
                            key={n}
                            className="sq-note"
                            style={{ "--n": n } as CSSProperties}
                        >
                            <circle cx="0" cy="0" r="3.4" fill={student.uniform} />
                            <path
                                d="M3.4 0V-12q5 1 6 7"
                                fill="none"
                                stroke={student.uniform}
                                strokeWidth="2.2"
                                strokeLinecap="round"
                            />
                        </g>
                    ))}
                </g>
            </g>
        );
    }
    if (student.quirk === "nervous") {
        return (
            <g data-part="extras" style={{ opacity: 0 }}>
                <g transform={`translate(${-LOOK * 34} -150)`}>
                    <path
                        className="sq-sweat"
                        d="M0 0Q6 9 0 12Q-6 9 0 0Z"
                        fill="#7cc8f5"
                    />
                </g>
            </g>
        );
    }
    return null;
}

function FrontHair({ style, hair }: { style: HairStyle; hair: string }) {
    if (style === "pigtails") {
        return (
            <path
                d="M-29 -160Q-30 -188 0 -188Q30 -188 29 -160Q22 -170 12 -168Q4 -176 -6 -169Q-18 -174 -29 -160Z"
                fill={hair}
            />
        );
    }
    if (style === "short") {
        return (
            <path
                d="M-29 -158Q-31 -190 0 -189Q30 -189 29 -160Q16 -174 -2 -170Q-18 -168 -29 -158Z"
                fill={hair}
            />
        );
    }
    return null;
}
