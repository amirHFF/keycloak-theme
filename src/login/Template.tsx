import { useEffect, useRef, type ReactNode } from "react";
import type { KcContext } from "./KcContext";
import type { I18n } from "./i18n";
import logo from "./assets/simorq-logo.png";
import { Companion } from "../companion/Companion";
import { observeFormActivity, observePasswordFocus } from "../companion/FormBridge";
import { useCinematicIntro } from "./useCinematicIntro";
import "./login.css";
import "./layout.css";

type Props = {
    kcContext: KcContext;
    i18n: I18n;
    title: string;
    subtitle?: string;
    children: ReactNode;
    footer?: ReactNode;
};

export default function Template({ kcContext, i18n, title, subtitle, children, footer }: Props) {
    const { currentLanguage, enabledLanguages, msgStr } = i18n;
    const currentLanguageTag = currentLanguage.languageTag;
    const isRtl = ["fa", "ar", "he", "ur"].includes(currentLanguageTag);
    const message = "message" in kcContext ? kcContext.message : undefined;

    const rootRef = useRef<HTMLDivElement>(null);
    const flyerRef = useRef<HTMLDivElement>(null);
    const intro = useCinematicIntro(rootRef, flyerRef);

    useEffect(() => {
        document.documentElement.lang = currentLanguageTag;
        document.documentElement.dir = isRtl ? "rtl" : "ltr";
    }, [currentLanguageTag, isRtl]);

    // Mirror the companion's state on the page (stage lighting, seam, logo ring) so the
    // stage and the form react together. Read-only focus/input listeners; set imperatively
    // so it never re-renders the form.
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        let away = false;
        let engaged = false;
        const apply = () => {
            root.dataset.sqMood = away ? "private" : engaged ? "typing" : "idle";
        };
        const stopPassword = observePasswordFocus(isAway => {
            away = isAway;
            apply();
        });
        const stopFields = observeFormActivity({
            onEngaged: isEngaged => {
                engaged = isEngaged;
                apply();
            },
            onType: () => {}
        });
        return () => {
            stopPassword();
            stopFields();
        };
    }, []);

    return (
        <div ref={rootRef} className="sq-auth" dir={isRtl ? "rtl" : "ltr"} data-sq-intro={intro}>
            {intro !== "done" && <div className="sq-intro-veil" aria-hidden="true" />}
            {/* Intro only: a copy of the logo that flies in, then lands on the real one's slot. */}
            {intro !== "done" && (
                <div ref={flyerRef} className="sq-intro-logo" aria-hidden="true">
                    <div className="sq-logo-wrap">
                        <div className="sq-logo-ring" />
                        <img src={logo} alt="" className="sq-logo" />
                    </div>
                </div>
            )}

            <div className="sq-frame">
                {enabledLanguages.length > 1 && (
                    <select
                        className="sq-lang"
                        aria-label="Language"
                        value={currentLanguageTag}
                        onChange={e => {
                            const l = enabledLanguages.find(x => x.languageTag === e.target.value);
                            if (l) window.location.href = l.href;
                        }}
                    >
                        {enabledLanguages.map(l => (
                            <option key={l.languageTag} value={l.languageTag}>
                                {l.label}
                            </option>
                        ))}
                    </select>
                )}

                {/* The stage never scrolls: the animation always stays in view. */}
                <section className="sq-stage" aria-hidden="true">
                    <div className="sq-stage__glow" />
                    {/* Side-panel animation: 1 = school characters, 2 = geometric characters, 3 = logo. */}
                    <Companion model={1} handsOnFields={false} />
                    <div className="sq-stage__seam" />
                </section>

                {/* Only this pane scrolls when the form is taller than the screen. */}
                <div className="sq-pane">
                    <main className="sq-card">
                        <div className="sq-logo-wrap">
                            <div className="sq-logo-ring" />
                            <img src={logo} alt={msgStr("sqWelcomeBack")} className="sq-logo" />
                        </div>

                        <h1 className="sq-title">{title}</h1>
                        {subtitle && <p className="sq-subtitle">{subtitle}</p>}

                        {message && (
                            <div className={`sq-alert sq-alert-${message.type}`} role="alert">
                                <span dangerouslySetInnerHTML={{ __html: message.summary }} />
                            </div>
                        )}

                        {children}

                        {footer && <div className="sq-footer">{footer}</div>}
                    </main>
                </div>
            </div>
        </div>
    );
}
