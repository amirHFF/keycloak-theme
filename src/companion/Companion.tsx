import { useEffect, useRef, type CSSProperties } from "react";
import {
    observeFormActivity,
    observeFormErrors,
    observePasswordFocus
} from "./FormBridge";
import "./companion.css";

type HairStyle = "long" | "short" | "curly";
type Quirk = "whistle" | "peek" | "nervous";

type Student = {
    x: number;
    /** Ground line (feet). A higher line (smaller y) reads as further back. */
    y: number;
    scale: number;
    /** Sits hugging its knees, looking bored. */
    sit?: boolean;
    /** Stretches onto tiptoes to peek at the field while someone types. */
    peeker?: boolean;
    /** Error face: stern (brows down) instead of worried (brows up). */
    stern?: boolean;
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
/** Head centre and neck pivot, in a student's local coordinates (feet at 0,0). */
const HEAD_Y = -158;
const NECK_Y = -130;
/** Hip line: torso stretches and the upper body leans around it. */
const HIP_Y = -46;
/** How far a sitting student's upper body drops (hips on the ground). */
const SIT_DROP = 42;
/**
 * Teen proportions (about 4.4 heads tall): longer legs and a smaller head.
 * Coordinates above the hips are unchanged; the upper body simply sits LEG_EXTRA higher
 * and the head is drawn smaller around the neck, so every pivot keeps working.
 */
const LEG_EXTRA = 20;
const HEAD_SCALE = 0.8;
/** The head sits a little higher on a slimmer, longer neck. */
const HEAD_LIFT = 3;
const NECK_H = 18;
const HEAD_FRAME = `translate(0 ${NECK_Y - HEAD_LIFT}) scale(${HEAD_SCALE}) translate(0 ${-NECK_Y})`;
/** Vertical offset of the upper body: raised on longer legs, or dropped when sitting. */
const baseY = (student: Student) => (student.sit ? SIT_DROP : -LEG_EXTRA);

/** Error reaction length. */
const ERROR_MS = 1200;
/** Typing counts as stopped after this pause between keys. */
const TYPING_IDLE_MS = 900;

/**
 * Direction the students look when the password field is focused.
 * The form sits on the right, so they look away to the left.
 * 1 = right, -1 = left. Also exposed to CSS as --look (used by the floating notes).
 */
const LOOK = -1;
/** The arm on the form's side; it is the one that lowers when someone peeks. */
const FORM_SIDE: "left" | "right" = LOOK < 0 ? "right" : "left";
/** Direction of the form (1 = right): where the peeker stretches to. */
const FORM_DIR = -LOOK;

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
    pump: { k: 260, c: 12 },
    stretch: { k: 70, c: 13 }, // tiptoe peek: slow and soft, a small overshoot
    bob: { k: 320, c: 14 },
    bored: { k: 30, c: 11 }
};

/** Drawn in this order: the first one stands further back. */
const STUDENTS: Student[] = [
    {
        // tall, further back
        x: 192,
        y: 274,
        scale: 0.99,
        skin: "#e2ab84",
        hair: "#1f1f27",
        uniform: "#2f5d8a",
        backpack: "#ffc857",
        style: "short",
        glasses: true,
        quirk: "peek",
        stern: true
    },
    {
        // medium, sitting in front-left, overlapping the tall one
        x: 120,
        y: 286,
        scale: 0.93,
        skin: "#c68a60",
        hair: "#5a321b",
        uniform: "#f0b545",
        backpack: "#5b7fd6",
        style: "curly",
        quirk: "nervous",
        sit: true
    },
    {
        // short, front-right (closest to the form): the one who peeks
        x: 268,
        y: 290,
        scale: 0.8,
        skin: "#f3c9a5",
        hair: "#3b2418",
        uniform: "#20afa3",
        backpack: "#ff8a5b",
        style: "long",
        quirk: "whistle",
        peeker: true
    }
];

/* ---------- small helpers ---------- */

const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(max, value));
const f = (value: number) => value.toFixed(2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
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
    /** Tiptoe peek (0 = flat feet, 1 = fully stretched toward the form). */
    stretch: makeSpring(),
    /** Small up/down bob per keystroke while peeking. */
    bob: makeSpring(),
    /** How much of the bored idle loop shows (sitting student). */
    bored: makeSpring(),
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
                    browLeft: q("brow-left"),
                    browRight: q("brow-right"),
                    lids: q("lids"),
                    cheeks: q("cheeks"),
                    upper: q("upper"),
                    torso: q("torso"),
                    neck: q("neck"),
                    arms: q("arms"),
                    armLeft: q("arm-left"),
                    armRight: q("arm-right"),
                    shinLeft: q("shin-left"),
                    shinRight: q("shin-right"),
                    shoeLeft: q("shoe-left"),
                    shoeRight: q("shoe-right"),
                    shadow: q("shadow"),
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
        /** What the students react to (the password "away" pose is handled separately). */
        let mode: "idle" | "typing" | "error" = "idle";
        let typing = false;
        let typingTimer = 0;
        let errorAt = -Infinity;
        const peekerIndex = STUDENTS.findIndex(student => student.peeker);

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

            // one state at a time: an error reaction wins over typing, typing over idle
            mode = time - errorAt < ERROR_MS ? "error" : typing ? "typing" : "idle";
            if (time - errorAt < ERROR_MS + 200) busy = true; // + a frame or two to settle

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
                const stretchTarget =
                    student.peeker && mode === "typing" && !awayNow ? 1 : 0;
                const boredTarget = student.sit && mode !== "error" && !awayNow ? 1 : 0;
                if (calm) {
                    s.peek.x = peekTarget;
                    s.peek.v = 0;
                    for (const sp of [s.pump, s.stretch, s.bob, s.bored]) {
                        sp.x = 0;
                        sp.v = 0;
                    }
                } else {
                    stepSpring(
                        s.stretch,
                        stretchTarget,
                        SPRING.stretch.k,
                        SPRING.stretch.c,
                        dt
                    );
                    stepSpring(s.bob, 0, SPRING.bob.k, SPRING.bob.c, dt);
                    stepSpring(s.bored, boredTarget, SPRING.bored.k, SPRING.bored.c, dt);
                    // the bored loop never settles; the others stop the frame loop when done
                    if (
                        s.bored.x > 0.002 ||
                        !settled(s.stretch, stretchTarget) ||
                        !settled(s.bob, 0) ||
                        !settled(s.bored, boredTarget)
                    )
                        busy = true;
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
                    const headLocalY = HEAD_Y + baseY(student);
                    const headY =
                        svgRect.top + (student.y + headLocalY * student.scale) * unit;
                    const lookX = clamp((pointer.x - headX) / 160, -1, 1);
                    const lookY = clamp((pointer.y - headY) / 160, -1, 1);
                    target = { tilt: lookX * 9, px: lookX * 3.4, py: lookY * 2.8 };
                }
                if (!awayNow) {
                    // peeking: eyes and head go to the field; bored: barely follows, looks down
                    const st = clamp(s.stretch.x, 0, 1);
                    const bd = clamp(s.bored.x, 0, 1);
                    target = {
                        tilt: mix(target.tilt * (1 - 0.65 * bd), 10 * FORM_DIR, st),
                        px: mix(target.px * (1 - 0.5 * bd), 3.4 * FORM_DIR, st),
                        py: mix(mix(target.py, 1.3, 0.7 * bd), -1.2, st)
                    };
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
                    const wantsTap = engaged && !awayNow && !calm && mode !== "error";
                    s.tap += ((wantsTap ? 1 : 0) - s.tap) * (1 - Math.exp(-dt * 8));
                    if (wantsTap || s.tap > 0.002) busy = true;
                }

                // --- pose ---
                const a = s.body.x;
                const ac = clamp(a, 0, 1);
                const bell = Math.max(0, 4 * ac * (1 - ac)); // 0 at both ends, 1 mid-turn: the hop
                const idle = calm ? 0 : smooth(a, 0.85, 1);
                const pc = clamp(s.peek.x, 0, 1);
                const st = Math.max(0, s.stretch.x); // tiptoe peek (may overshoot a little)
                const bd = clamp(s.bored.x, 0, 1);

                // error: a quick "no" head shake and a body wobble that die out in ERROR_MS;
                // students start ~60ms apart so they don't move in lockstep
                const et = (time - errorAt - i * 60) / ERROR_MS;
                const inErr = et > 0 && et < 1;
                const errFace = inErr ? smooth(et, 0, 0.1) * (1 - smooth(et, 0.7, 1)) : 0;
                const decay = inErr && !calm ? (1 - et) ** 1.6 * smooth(et, 0, 0.06) : 0;
                const secs = (et * ERROR_MS) / 1000;
                const shake = decay * Math.sin(secs * Math.PI * 2 * 3);
                const wobble = decay * Math.sin(secs * Math.PI * 2 * 1.8 - 0.6);

                // bored (sitting): slow sway, a sigh every few seconds, slow blinks
                const sighT = (t + i * 2.3) % 6.8;
                const sigh =
                    bd * 2.4 * (sighT < 2 ? Math.sin((Math.PI * sighT) / 2) ** 2 : 0);
                const blinkT = (t + 1.7) % 5.2;
                const blink =
                    bd * (blinkT < 0.6 ? Math.sin((Math.PI * blinkT) / 0.6) ** 2 : 0);

                // body: lean, squash and stretch, a hop mid-turn (not when sitting), a slow bob
                const squash = 0.25 * Math.max(0, -a);
                const hop = student.sit ? 0 : bell;
                const bob = student.sit ? 0 : -1.5 * Math.sin(t * 2.1 + i * 1.3) * idle;
                const rock = 3 * wobble + 1.6 * bd * Math.sin(t * 0.95 + 1);
                setTransform(
                    p.body,
                    `translate(${f(2 * LOOK * a)} ${f(-9 * hop + bob)}) rotate(${f(rock)}) skewX(${f(-3.5 * LOOK * a)}) scale(${f(1 - 0.06 * a - 0.03 * hop)} ${f(1 + 0.05 * hop - squash)})`
                );

                // posture: tiptoes (rise), longer torso (shoulders up), longer neck, lean to the form
                const rise = 8 * st;
                const shoulder = 5 * st + sigh;
                const neckUp = 12 * st;
                const drop = baseY(student);
                setTransform(
                    p.upper,
                    `translate(0 ${f(drop - rise + (student.peeker ? 1.6 * s.bob.x : 0))}) rotate(${f(6 * FORM_DIR * st)} 0 ${HIP_Y})`
                );
                setTransform(
                    p.torso,
                    `translate(0 ${HIP_Y}) scale(1 ${(1 + shoulder / 76).toFixed(4)}) translate(0 ${-HIP_Y})`
                );
                setTransform(
                    p.neck,
                    `translate(0 ${f(-shoulder - 118)}) scale(1 ${(1 + neckUp / NECK_H).toFixed(4)}) translate(0 118)`
                );
                setTransform(p.arms, `translate(0 ${f(-shoulder)})`);
                setTransform(p.shinLeft, `translate(0 ${f(-rise)})`);
                setTransform(p.shinRight, `translate(0 ${f(-rise)})`);
                const shoe = `scale(${f(1 - 0.3 * Math.min(1, st))} ${f(1 + rise / 10)})`;
                setTransform(p.shoeLeft, `translate(-10 1) ${shoe} translate(10 -1)`);
                setTransform(p.shoeRight, `translate(10 1) ${shoe} translate(-10 -1)`);
                setTransform(p.shadow, `scale(${f(1 - 0.12 * Math.min(1, st))} 1)`);

                // head: pointer tilt + turn away (trails the body) + a gentle "hmm" sway
                // + bored tilt away from the form + the error shake
                const sway = 2.2 * Math.sin(t * 1.7 + i * 1.1) * idle;
                const boredTilt = bd * LOOK * (4 + 3 * Math.sin(t * 0.84));
                const headRot =
                    s.tilt + 7 * LOOK * s.head.x + sway + boredTilt + 4 * shake;
                setTransform(
                    p.head,
                    `translate(${f(4 * LOOK * s.head.x + 2.2 * shake)} ${f(-shoulder - neckUp)}) rotate(${f(headRot)} 0 ${NECK_Y})`
                );

                // face: slides across the head and narrows (fake three-quarter turn; also the "no")
                setTransform(
                    p.face,
                    `translate(${f(6 * LOOK * s.face.x + 4.5 * shake)} 0) scale(${f(1 - 0.1 * s.face.x - 0.06 * Math.abs(shake))} 1)`
                );
                setTransform(p.pupils, `translate(${f(s.px)} ${f(s.py)})`);

                // eyes: shut while looking away, open for the peek; mouth swaps; brows and cheeks follow
                const closed = smooth(a, 0.3, 0.55);
                setOpacity(p.eyesOpen, Math.max(1 - closed, pc));
                setOpacity(p.eyesClosed, closed * (1 - pc));
                // error: stern squint or worried wide eyes; bored: slow blink under heavy lids
                const eyeY = 1 - 0.9 * blink + (student.stern ? -0.25 : 0.12) * errFace;
                setTransform(
                    p.eyesOpen,
                    `translate(0 -157) scale(1 ${f(eyeY)}) translate(0 157)`
                );
                setOpacity(p.lids, (calm ? 1 : bd) * (1 - errFace));
                const alt = smooth(a, 0.4, 0.7);
                setOpacity(p.mouthBase, 1 - alt);
                setOpacity(p.mouthAlt, alt);
                // error: the smile flips into a small frown
                setTransform(
                    p.mouthBase,
                    `translate(0 -141.5) scale(1 ${f(1 - 1.8 * errFace)}) translate(0 141.5)`
                );
                const browTurn = (student.stern ? 15 : -16) * errFace; // inner ends down / up
                setTransform(
                    p.brows,
                    `translate(0 ${f(-1.5 * closed - 3.5 * pc + (student.stern ? 1.2 : -1.5) * errFace + bd)})`
                );
                setTransform(p.browLeft, `rotate(${f(browTurn)} -10 -168)`);
                setTransform(p.browRight, `rotate(${f(-browTurn)} 10 -168)`);
                setOpacity(p.cheeks, 0.3 + 0.45 * clamp(s.face.x, 0, 1));
                setOpacity(p.extras, smooth(a, 0.5, 0.9));

                // arms: swing up over the eyes; the form-side hand drops when peeking; optional pump.
                // Sitting: they rest hugging the knees and come straight up to the face from there.
                // Peeking: a little out to the sides, for balance.
                const ar = s.arms.x;
                const arc = clamp(ar, 0, 1.15);
                const hug = student.sit ? 45 : 0;
                const hugScale = student.sit ? 0.72 : 1;
                const leftUp = 211 + 12 * LOOK - (student.sit ? 360 : 0);
                const rightUp = -211 + 12 * LOOK + (student.sit ? 360 : 0);
                const leftScale = mix(hugScale, 0.86 + 0.13 * LOOK, arc);
                const rightScale = mix(hugScale, 0.86 - 0.13 * LOOK, arc);
                const balance = 10 * Math.min(1, st);
                const leftAngle =
                    mix(-hug, leftUp, ar) +
                    (FORM_SIDE === "left" ? 38 * pc : 0) +
                    30 * s.pump.x +
                    balance;
                const rightAngle =
                    mix(hug, rightUp, ar) -
                    (FORM_SIDE === "right" ? 38 * pc : 0) -
                    30 * s.pump.x -
                    balance;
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

        const stopTyping = () => {
            window.clearTimeout(typingTimer);
            typing = false;
            kick();
        };

        const stopFields = observeFormActivity({
            onEngaged: isEngaged => {
                engaged = isEngaged;
                if (!isEngaged) stopTyping();
                kick();
            },
            onType: () => {
                typing = true;
                window.clearTimeout(typingTimer);
                typingTimer = window.setTimeout(stopTyping, TYPING_IDLE_MS);
                // the peeker bobs a little on every key
                const peeker = motion[peekerIndex];
                if (peeker && !awayNow && !reduce.matches)
                    peeker.bob.v = Math.max(peeker.bob.v - 38, -60);
                kick();
                if (!handsRef.current || awayNow || reduce.matches) return;
                const now = performance.now();
                if (now - lastPump < PUMP_MIN_GAP_MS) return;
                lastPump = now;
                const s = motion[cheer++ % motion.length];
                s.pump.v = Math.min(s.pump.v + 20, 32);
                kick();
            }
        });

        const stopErrors = observeFormErrors(() => {
            errorAt = performance.now();
            kick();
        });

        step(performance.now()); // draw the resting pose

        return () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(peekTimer);
            window.clearTimeout(typingTimer);
            stopErrors();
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
                        transform={`translate(${student.x} ${student.y}) scale(${student.scale})`}
                    >
                        <ellipse
                            cx="0"
                            cy="0"
                            rx={student.sit ? 42 : 36}
                            ry="5"
                            className="sq-student__shadow"
                            data-part="shadow"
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
    const { skin, hair, uniform, backpack, style, glasses, quirk, sit } = student;
    const tap = quirk === "nervous" ? "leg-tap" : undefined;

    return (
        <>
            {/* Legs and shoes (the nervous student's right foot taps). Shins and shoes are
                separate so the peeker can rise onto tiptoes: shins go up, shoes tip onto the toes. */}
            {!sit && (
                <>
                    <rect
                        data-part="shin-left"
                        x="-15"
                        y={-50 - LEG_EXTRA}
                        width="11"
                        height={46 + LEG_EXTRA}
                        rx="4"
                        fill="#2c3a52"
                    />
                    <ellipse
                        data-part="shoe-left"
                        cx="-10"
                        cy="-4"
                        rx="11"
                        ry="5"
                        fill="#23262e"
                    />
                    <g data-part={tap}>
                        <rect
                            data-part="shin-right"
                            x="4"
                            y={-50 - LEG_EXTRA}
                            width="11"
                            height={46 + LEG_EXTRA}
                            rx="4"
                            fill="#2c3a52"
                        />
                        <ellipse
                            data-part="shoe-right"
                            cx="10"
                            cy="-4"
                            rx="11"
                            ry="5"
                            fill="#23262e"
                        />
                    </g>
                </>
            )}

            {/* Everything above the hips: rises on tiptoes, leans, or sits down (SIT_DROP). */}
            <g data-part="upper" transform={`translate(0 ${baseY(student)})`}>
                {/* Neck (stretches) and torso (stretches from the hips) */}
                <rect
                    data-part="neck"
                    x="-6"
                    y={-118 - NECK_H}
                    width="12"
                    height={NECK_H}
                    fill={skin}
                />
                <g data-part="torso">
                    <path
                        d="M-32 -46V-100Q-32 -122 -10 -122H10Q32 -122 32 -100V-46Z"
                        fill={uniform}
                    />

                    {/* Collar and backpack straps */}
                    <path d="M-13 -122L0 -106L13 -122Z" fill="#fff" />
                    <rect
                        x="-25"
                        y="-120"
                        width="7"
                        height="52"
                        rx="3.5"
                        fill={backpack}
                    />
                    <rect
                        x="18"
                        y="-120"
                        width="7"
                        height="52"
                        rx="3.5"
                        fill={backpack}
                    />
                    <circle cx="0" cy="-92" r="2.2" className="sq-student__ink" />
                    <circle cx="0" cy="-78" r="2.2" className="sq-student__ink" />
                    {/* School tie */}
                    <g fill="#a8414f">
                        <path d="M-4.5 -116H4.5L3 -110H-3Z" />
                        <path d="M-3 -110H3L5 -87L0 -81L-5 -87Z" />
                    </g>
                    {/* A small feather crest: the phoenix's school badge */}
                    <path
                        d="M10 -88Q4 -96 10 -106Q16 -96 10 -88Z"
                        fill="#fff"
                        opacity=".92"
                    />
                    <path
                        d="M10 -90V-102"
                        stroke="#000"
                        strokeOpacity=".18"
                        strokeWidth="1"
                        strokeLinecap="round"
                    />
                </g>

                {/* Head: tilts toward the pointer, turns aside while the password is focused */}
                <g data-part="head">
                    <g transform={HEAD_FRAME}>
                        {style === "long" && (
                            // long hair falling to the shoulders, behind the head
                            <path
                                d="M-31 -160Q-33 -192 0 -192Q33 -192 31 -160L34 -118Q22 -112 16 -126Q8 -133 0 -133Q-8 -133 -16 -126Q-22 -112 -34 -118Z"
                                fill={hair}
                            />
                        )}
                        <circle cx="-27" cy={HEAD_Y + 2} r="5" fill={skin} />
                        <circle cx="27" cy={HEAD_Y + 2} r="5" fill={skin} />

                        {/* Oval face with a soft jaw (older than a round baby face) */}
                        <path
                            d="M-27 -160Q-27 -187 0 -187Q27 -187 27 -160Q27 -141 15 -132Q8 -127 0 -127Q-8 -127 -15 -132Q-27 -141 -27 -160Z"
                            fill={skin}
                        />
                        <FrontHair style={style} hair={hair} />
                        {style === "long" && (
                            // hair clip
                            <rect
                                x="-24"
                                y="-176"
                                width="9"
                                height="3.2"
                                rx="1.6"
                                fill={backpack}
                                transform="rotate(-28 -19.5 -174.4)"
                            />
                        )}

                        <g data-part="face">
                            <g
                                className="sq-student__brow"
                                stroke={hair}
                                data-part="brows"
                            >
                                <path
                                    d="M-15 -167.5q5 -2.2 10 -0.4"
                                    data-part="brow-left"
                                />
                                <path
                                    d="M5 -167.9q5 -1.8 10 0.4"
                                    data-part="brow-right"
                                />
                            </g>
                            <g data-part="eyes-open">
                                <g data-part="pupils">
                                    <circle
                                        cx="-10"
                                        cy="-157"
                                        r="3.1"
                                        className="sq-student__ink"
                                    />
                                    <circle
                                        cx="10"
                                        cy="-157"
                                        r="3.1"
                                        className="sq-student__ink"
                                    />
                                    <circle cx="-9" cy="-158.1" r="0.85" fill="#fff" />
                                    <circle cx="11" cy="-158.1" r="0.85" fill="#fff" />
                                </g>
                                {sit && (
                                    // heavy, bored eyelids
                                    <g data-part="lids" style={{ opacity: 0 }}>
                                        <path
                                            d="M-15.6 -156.6a5.6 5.6 0 0 1 11.2 0zM4.4 -156.6a5.6 5.6 0 0 1 11.2 0z"
                                            fill={skin}
                                        />
                                        <path
                                            d="M-15.4 -156.4q5.4 1 10.8 0M4.6 -156.4q5.4 1 10.8 0"
                                            className="sq-student__eyes-closed"
                                            style={{ strokeWidth: 1.8 }}
                                        />
                                    </g>
                                )}
                            </g>
                            <path
                                d="M-15 -156q5 -6 10 0M5 -156q5 -6 10 0"
                                className="sq-student__eyes-closed"
                                data-part="eyes-closed"
                                style={{ opacity: 0 }}
                            />
                            {glasses && (
                                <g className="sq-student__glasses">
                                    <circle cx="-10" cy="-157" r="7.5" />
                                    <circle cx="10" cy="-157" r="7.5" />
                                    <path d="M-2 -157h4M-18 -158l-9 -2M18 -158l9 -2" />
                                </g>
                            )}
                            <path
                                d="M0.6 -151.5q2.4 4.4 -1.6 5.2"
                                fill="none"
                                stroke="#1d1e22"
                                strokeOpacity=".28"
                                strokeWidth="1.9"
                                strokeLinecap="round"
                            />
                            <g data-part="cheeks" style={{ opacity: 0.3 }}>
                                <circle
                                    cx="-17"
                                    cy="-146"
                                    r="4"
                                    className="sq-student__cheek"
                                />
                                <circle
                                    cx="17"
                                    cy="-146"
                                    r="4"
                                    className="sq-student__cheek"
                                />
                            </g>
                            <path
                                d={
                                    sit
                                        ? "M-5.5 -141q5.5 1.4 11 0"
                                        : "M-6 -141.5q6 4.5 12 0"
                                }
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
                </g>

                {/* Sitting: knees pulled up in front of the chest (ground is at y = -SIT_DROP here). */}
                {sit && (
                    <g fill="#2c3a52">
                        {/* seat: hips and thighs on the floor, covering the shirt hem */}
                        <ellipse cx="0" cy={-9 - SIT_DROP} rx="35" ry="11" />
                        <SitLeg side={-1} />
                        <g data-part={tap}>
                            <SitLeg side={1} />
                        </g>
                    </g>
                )}

                {/* Arms: drawn last so they can come up over the face (hands over eyes). */}
                <g data-part="arms">
                    <g data-part="arm-left">
                        <rect
                            x="-42"
                            y="-114"
                            width="12"
                            height="58"
                            rx="6"
                            fill={uniform}
                        />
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
                        <rect
                            x="30"
                            y="-114"
                            width="12"
                            height="58"
                            rx="6"
                            fill={uniform}
                        />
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
                </g>
            </g>
        </>
    );
}

/** One leg of a sitting student, seen from the front: shin, knee cap and shoe. */
function SitLeg({ side }: { side: -1 | 1 }) {
    const g = -SIT_DROP; // the floor, in the upper body's coordinates
    return (
        <>
            <rect x={side < 0 ? -17 : 3} y={g - 64} width="14" height="58" rx="7" />
            <circle cx={side * 10} cy={g - 66} r="8.5" />
            <ellipse
                cx={side * 10 - side * 1.5}
                cy={g - 70}
                rx="4.5"
                ry="2.4"
                fill="#fff"
                opacity=".12"
            />
            <ellipse cx={side * 12} cy={g - 4} rx="11.5" ry="5.5" fill="#23262e" />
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
                <g transform={`translate(${LOOK * 34} ${-172 + baseY(student)})`}>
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
                <g transform={`translate(${-LOOK * 34} ${-150 + baseY(student)})`}>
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
    if (style === "long") {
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
