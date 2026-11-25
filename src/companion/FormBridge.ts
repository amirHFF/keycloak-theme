type AwayListener = (away: boolean) => void;

/** True when the element is a password input or sits inside the password wrapper (e.g. the show/hide toggle). */
function isPasswordZone(element: EventTarget | null): boolean {
    if (!(element instanceof HTMLElement)) return false;
    if (
        element instanceof HTMLInputElement &&
        (element.type === "password" || /password/i.test(element.name))
    ) {
        return true;
    }
    return Boolean(element.closest(".sq-password"));
}

/**
 * Reports whether focus is on the password field, so the students can look away.
 * Only listens to focus events; never touches the form's fields or submission.
 */
export function observePasswordFocus(onChange: AwayListener): () => void {
    const root: HTMLElement | Document =
        document.querySelector<HTMLElement>(".sq-auth") ?? document;
    let current: boolean | undefined;

    const update = (element: EventTarget | null) => {
        const next = isPasswordZone(element);
        if (next === current) return;
        current = next;
        onChange(next);
    };

    const onFocusIn = (event: Event) => update(event.target);
    const onFocusOut = (event: Event) => update((event as FocusEvent).relatedTarget);

    root.addEventListener("focusin", onFocusIn);
    root.addEventListener("focusout", onFocusOut);
    update(document.activeElement);

    return () => {
        root.removeEventListener("focusin", onFocusIn);
        root.removeEventListener("focusout", onFocusOut);
    };
}

type FormActivity = {
    /** A regular (non-password) text field gained or lost focus. */
    onEngaged: (engaged: boolean) => void;
    /** Someone typed into a regular text field. */
    onType: () => void;
};

const NON_TEXT_INPUTS =
    /^(checkbox|radio|button|submit|reset|file|image|range|color|hidden)$/i;

/** True for text-like fields that are not part of the password zone. */
function isRegularField(element: EventTarget | null): boolean {
    if (!(element instanceof HTMLElement) || isPasswordZone(element)) return false;
    if (element instanceof HTMLInputElement) return !NON_TEXT_INPUTS.test(element.type);
    return element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement;
}

/**
 * Reports when another field (name, email...) is focused and when it is typed in,
 * so the students can look curious and cheer. Read-only: never touches the form.
 */
export function observeFormActivity({ onEngaged, onType }: FormActivity): () => void {
    const root: HTMLElement | Document =
        document.querySelector<HTMLElement>(".sq-auth") ?? document;
    let current: boolean | undefined;

    const update = (element: EventTarget | null) => {
        const next = isRegularField(element);
        if (next === current) return;
        current = next;
        onEngaged(next);
    };

    const onFocusIn = (event: Event) => update(event.target);
    const onFocusOut = (event: Event) => update((event as FocusEvent).relatedTarget);
    const onInput = (event: Event) => {
        if (isRegularField(event.target)) onType();
    };

    root.addEventListener("focusin", onFocusIn);
    root.addEventListener("focusout", onFocusOut);
    root.addEventListener("input", onInput);
    update(document.activeElement);

    return () => {
        root.removeEventListener("focusin", onFocusIn);
        root.removeEventListener("focusout", onFocusOut);
        root.removeEventListener("input", onInput);
    };
}

const ERROR_SELECTOR = '[aria-invalid="true"], .sq-error, .sq-alert-error';
/** Several `invalid` events fire for one submit attempt; treat them as one error. */
const ERROR_DEBOUNCE_MS = 400;

/**
 * Reports validation errors so the students can react: errors already on the page
 * (server-side, after a failed submit), browser validation (`invalid` events, e.g. a bad
 * email format) and error markers added later. Read-only: never touches the form.
 */
export function observeFormErrors(onError: () => void): () => void {
    const auth = document.querySelector<HTMLElement>(".sq-auth");
    const root: HTMLElement | Document = auth ?? document;
    let lastAt = -Infinity;
    let timer = 0;

    const fire = () => {
        const now = performance.now();
        if (now - lastAt < ERROR_DEBOUNCE_MS) return;
        lastAt = now;
        onError();
    };

    // Errors rendered with the page: wait until the intro (if any) has finished.
    const checkInitial = (tries: number) => {
        if (auth && auth.dataset.sqIntro !== "done" && tries > 0) {
            timer = window.setTimeout(() => checkInitial(tries - 1), 400);
            return;
        }
        if (root.querySelector(ERROR_SELECTOR)) fire();
    };
    timer = window.setTimeout(() => checkInitial(15), 500);

    const onInvalid = () => fire();
    root.addEventListener("invalid", onInvalid, true); // `invalid` doesn't bubble

    const observer = new MutationObserver(records => {
        for (const record of records) {
            const target = record.target as Element;
            if (
                record.type === "attributes" &&
                target.getAttribute("aria-invalid") === "true"
            )
                return fire();
            for (const node of Array.from(record.addedNodes)) {
                if (
                    node instanceof Element &&
                    (node.matches(ERROR_SELECTOR) || node.querySelector(ERROR_SELECTOR))
                )
                    return fire();
            }
        }
    });
    observer.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["aria-invalid"]
    });

    return () => {
        window.clearTimeout(timer);
        root.removeEventListener("invalid", onInvalid, true);
        observer.disconnect();
    };
}
