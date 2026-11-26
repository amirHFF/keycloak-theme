import { useEffect, useRef, type CSSProperties } from "react";
import logo from "../../login/assets/simorq-logo.png";
import { observeFormActivity, observeFormErrors, observePasswordFocus } from "../FormBridge";
import "./companion.css";

/**
 * Animation model 3 (pick it with <Companion model={3} />, see ../Companion.tsx).
 *
 * A simple, logo-centred scene: the logo sits on a white disc inside a fine gold double ring,
 * and a ring of small study-aid bots (chat, books, maths, science, languages, ideas) orbits
 * around it, the way the platform's bots gather around the brand.
 *
 * Drawn in the logo's own language: champagne-gold hairlines with a metallic sheen, icons in the
 * feathers' blue-teal-cyan gradient, and gold circuit traces ending in small nodes and hexagons
 * (the circuit motif running through the phoenix's wings).
 *
 *  idle     slow orbit, the logo floats, the scene tilts gently toward the pointer
 *  focus    a regular field is focused: the scene leans toward the form and cyan pulses run
 *           along the circuit traces to the bots; each keystroke makes the next bot pulse
 *  excited  the display name field is focused: the bots hop, gold sparkles rise from the phoenix
 *  away     a password field is focused: the bots stop and tuck in behind the logo, politely
 *           not looking
 *  error    a validation/server error: a quick shake, the gold rings flash red
 *
 * Loops and state changes are CSS (driven by data-sq-state); the script only works out the
 * state, the pointer tilt and the keystroke pulses. Everything is read-only: the panel only
 * listens to focus/input events and never touches the form, its fields or its submission.
 */

export type LogoCompanionProps = {
    /** The logo also gives a small bounce on every keystroke. Off by default. */
    handsOnFields?: boolean;
};

type State = "idle" | "focus" | "excited" | "away" | "error";

/** Art size in SVG units; the stage keeps this 360:300 ratio (layout.css). */
const VIEW_W = 360;
const VIEW_H = 300;
/** Scene centre and the bots' orbit radius. */
const CX = 180;
const CY = 150;
const ORBIT_R = 100;
/** How long the error reaction lasts. */
const ERROR_MS = 2400;
/** The field that makes everyone excited. */
const DISPLAY_NAME_FIELD = "display_name";

type Bot = { id: string; glyph: string };

/**
 * The study-aid bots, clockwise from the right. Glyphs are fine line icons drawn around (0, 0),
 * inside the bot's hexagon medallion.
 */
const BOTS: Bot[] = [
    // chat: the assistant itself
    {
        id: "chat",
        glyph: "M-5.5 -4.5h11a2 2 0 0 1 2 2v4.5a2 2 0 0 1 -2 2h-6l-3.5 2.8v-2.8h-1.5a2 2 0 0 1 -2 -2v-4.5a2 2 0 0 1 2 -2zM-3.5 -0.5h0.01M0 -0.5h0.01M3.5 -0.5h0.01"
    },
    // books / reading
    { id: "book", glyph: "M0 -3.5v9M0 -3.5q-3.6 -2 -7.5 0v9q3.9 -2 7.5 0q3.6 -2 7.5 0v-9q-3.9 -2 -7.5 0" },
    // maths
    { id: "math", glyph: "M4.5 -5.5h-9l4.5 5.5l-4.5 5.5h9" },
    // science
    { id: "science", glyph: "M-3 -6.5h6M-2 -6.5v4.5l-4.5 7.5h13l-4.5 -7.5v-4.5M-3.6 2.5h7.2" },
    // languages
    {
        id: "language",
        glyph: "M-6 0a6 6 0 1 0 12 0a6 6 0 1 0 -12 0M-6 0h12M0 -6q-3.6 6 0 12q3.6 -6 0 -12"
    },
    // ideas
    { id: "ideas", glyph: "M-2.8 5h5.6M-1.8 7.5h3.6M0 -6.5a4.6 4.6 0 0 0 -2.8 8.2v1.3h5.6v-1.3a4.6 4.6 0 0 0 -2.8 -8.2z" }
];

/** Pointy-top hexagon outline of radius r around (0, 0): the bots' medallions, like the logo's nodes. */
const hexagon = (r: number) =>
    `M${Array.from({ length: 6 }, (_, k) => {
        const a = ((-90 + 60 * k) * Math.PI) / 180;
        return `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`;
    }).join("L")}Z`;

/**
 * Circuit trace from the logo's ring out to a bot (in the bot's direction, along +x). It ends
 * under the bot's medallion, so it always looks connected whatever the bot's size or angle.
 */
const TRACE = "M70 0H77L80.5 -3.5H92";

/** Sparkles rising from the phoenix when excited: x offset, start delay, and kind. */
const EMBERS = [
    { x: -26, delay: 0, kind: "star" },
    { x: -12, delay: 0.55, kind: "dot" },
    { x: 6, delay: 0.25, kind: "star" },
    { x: 22, delay: 0.85, kind: "dot" },
    { x: -2, delay: 1.1, kind: "star" }
] as const;

/** Four-point sparkle, like a glint on gold. */
const SPARKLE = "M0 -6Q0.7 -0.7 6 0Q0.7 0.7 0 6Q-0.7 0.7 -6 0Q-0.7 -0.7 0 -6Z";

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function LogoCompanion({ handsOnFields = false }: LogoCompanionProps) {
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
        const pulses = Array.from(svg.querySelectorAll<SVGGElement>('[data-part="pulse"]'));
        const logoPulse = svg.querySelector<SVGGElement>('[data-part="logo-pulse"]');

        let passwordFocus = false;
        let displayNameFocus = false;
        let engaged = false;
        let errorAt = -Infinity;
        let current: State = "idle";
        let errorTimer = 0;
        let pointer: { x: number; y: number } | null = null;
        let frame = 0;
        let turn = 0;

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
            const next = overall(performance.now());
            if (next === current) return;
            current = next;
            host.setAttribute("data-sq-state", next);
        };

        // --- pointer tilt: two CSS variables (-1..1), the CSS turns them into small offsets ---
        const applyPointer = () => {
            frame = 0;
            let px = 0;
            let py = 0;
            if (pointer && !reduce.matches) {
                const r = svg.getBoundingClientRect();
                if (r.width && r.height) {
                    px = clamp((pointer.x - (r.left + r.width / 2)) / (r.width / 2), -1, 1);
                    py = clamp((pointer.y - (r.top + r.height / 2)) / (r.height / 2), -1, 1);
                }
            }
            host.style.setProperty("--sq-m3-px", px.toFixed(3));
            host.style.setProperty("--sq-m3-py", py.toFixed(3));
        };
        const schedulePointer = () => {
            if (!frame) frame = requestAnimationFrame(applyPointer);
        };
        const onPointerMove = (event: PointerEvent) => {
            pointer = { x: event.clientX, y: event.clientY };
            schedulePointer();
        };
        const onPointerLeave = (event: MouseEvent) => {
            if (event.relatedTarget) return;
            pointer = null;
            schedulePointer();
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
        const pulse = (el: Element | null | undefined, peak: number) =>
            el?.animate(
                [{ transform: "scale(1)" }, { transform: `scale(${peak})` }, { transform: "scale(1)" }],
                { duration: 320, easing: "ease-out" }
            );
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
                if (reduce.matches || current === "away") return;
                // each keystroke wakes the next bot in turn, as if it is processing the input
                pulse(pulses[turn++ % pulses.length], 1.22);
                if (handsRef.current) pulse(logoPulse, 1.04);
            }
        });
        const stopErrors = observeFormErrors(() => {
            errorAt = performance.now();
            refresh();
            window.clearTimeout(errorTimer);
            errorTimer = window.setTimeout(refresh, ERROR_MS + 30);
        });

        refresh();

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

    // Logo PNG is 1408x768 with the emblem in the middle; this size fits the emblem in the disc.
    const logoW = 190;
    const logoH = 104;

    return (
        <aside
            ref={hostRef}
            className="sq-companion sq-companion--m3"
            aria-hidden="true"
            data-sq-state="idle"
        >
            <svg
                ref={svgRef}
                viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                className="sq-companion__art"
                role="presentation"
            >
                {/* The logo's palette as gradients (colours come from CSS, see companion.css). */}
                <defs>
                    {/* champagne gold with a soft metallic sheen, like the emblem's rings */}
                    <linearGradient id="sq-m3-gold" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0" className="sq-m3-stop--gold-light" />
                        <stop offset="0.45" className="sq-m3-stop--gold" />
                        <stop offset="0.7" className="sq-m3-stop--gold-light" />
                        <stop offset="1" className="sq-m3-stop--gold-deep" />
                    </linearGradient>
                    {/* the feathers: deep blue to teal to cyan */}
                    <linearGradient id="sq-m3-feather" x1="0" y1="1" x2="1" y2="0">
                        <stop offset="0" className="sq-m3-stop--blue" />
                        <stop offset="0.6" className="sq-m3-stop--teal" />
                        <stop offset="1" className="sq-m3-stop--cyan" />
                    </linearGradient>
                </defs>

                {/* Everything is drawn around the scene centre: each moving part's origin is (0, 0). */}
                <g transform={`translate(${CX} ${CY})`}>
                    <g className="sq-m3-shake">
                        <g className="sq-m3-shift">
                            {/* faint outer arcs, like the segments of the emblem's double ring */}
                            <circle className="sq-m3-arcs" r="128" pathLength={100} />

                            {/* the orbit's fine dotted track, with small circuit nodes */}
                            <g className="sq-m3-track">
                                <circle className="sq-m3-track__line" r={ORBIT_R} />
                                {BOTS.map((bot, i) => (
                                    <circle
                                        key={bot.id}
                                        className="sq-m3-node"
                                        transform={`rotate(${(360 / BOTS.length) * (i + 0.5)})`}
                                        cx={ORBIT_R}
                                        cy="0"
                                        r="1.6"
                                    />
                                ))}
                            </g>

                            {/* the bots' orbit */}
                            <g>
                                <g className="sq-m3-orbit">
                                    {BOTS.map((bot, i) => {
                                        const angle = (360 / BOTS.length) * i;
                                        return (
                                            <g key={bot.id}>
                                                {/* gold circuit trace from the logo to this bot;
                                                    a cyan pulse runs along it while a field is in use */}
                                                <g transform={`rotate(${angle})`}>
                                                    <path className="sq-m3-trace" d={TRACE} />
                                                    <path className="sq-m3-signal" d={TRACE} pathLength={1} />
                                                    <circle className="sq-m3-node" cx="70" cy="0" r="1.8" />
                                                </g>
                                                <g
                                                    transform={`rotate(${angle}) translate(${ORBIT_R} 0) rotate(${-angle})`}
                                                >
                                                    <g className="sq-m3-upright">
                                                        <g
                                                            className="sq-m3-bot"
                                                            style={{ "--i": i } as CSSProperties}
                                                        >
                                                            <g data-part="pulse">
                                                                {/* hexagon medallion: gold hairline frame,
                                                                    a fainter inner line, a fine line icon */}
                                                                <path className="sq-m3-bot__frame" d={hexagon(15)} />
                                                                <path className="sq-m3-bot__inner" d={hexagon(12)} />
                                                                <path className="sq-m3-bot__glyph" d={bot.glyph} />
                                                            </g>
                                                        </g>
                                                    </g>
                                                </g>
                                            </g>
                                        );
                                    })}
                                </g>
                            </g>

                            {/* the logo on its disc, in a fine gold double ring like the emblem's own */}
                            <g>
                                <g className="sq-m3-logo">
                                    <g data-part="logo-pulse">
                                        <circle className="sq-m3-disc" r="60" />
                                        <circle className="sq-m3-ring sq-m3-ring--inner" r="60.5" />
                                        <circle className="sq-m3-ring sq-m3-ring--main" r="66" />
                                        <circle className="sq-m3-ring sq-m3-ring--hair" r="70.5" />
                                        <image
                                            href={logo}
                                            x={-logoW / 2}
                                            y={-logoH / 2}
                                            width={logoW}
                                            height={logoH}
                                            preserveAspectRatio="xMidYMid meet"
                                        />
                                    </g>
                                    {/* gold sparkles and cyan glints rising from the phoenix (excited) */}
                                    {EMBERS.map((ember, n) => (
                                        <g key={n} transform={`translate(${ember.x} -72)`}>
                                            {ember.kind === "star" ? (
                                                <path
                                                    className="sq-m3-ember sq-m3-ember--star"
                                                    style={{ "--d": `${ember.delay}s` } as CSSProperties}
                                                    d={SPARKLE}
                                                />
                                            ) : (
                                                <circle
                                                    className="sq-m3-ember sq-m3-ember--glint"
                                                    style={{ "--d": `${ember.delay}s` } as CSSProperties}
                                                    r="1.8"
                                                />
                                            )}
                                        </g>
                                    ))}
                                </g>
                            </g>
                        </g>
                    </g>
                </g>
            </svg>
        </aside>
    );
}
