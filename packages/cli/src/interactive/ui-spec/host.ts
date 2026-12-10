/**
 * What a live UI needs from the app around it, injected at startup (the
 * same pattern as core's bridges). Absent in tests and print mode, where a UI
 * is only ever drawn.
 */
export interface UiKeyboardOwner {
    typeKey(data: string): void;
    stopTyping(): void;
}

export interface UiHost {
    /** Send a UI submission to the model as the user's next message. */
    submit(text: string): void;
    requestRender(): void;
    /** Route keys to a UI's text field (with a hint saying so), or back to the prompt with null. */
    claimKeyboard(owner: UiKeyboardOwner | null, hint?: string): void;
}

let host: UiHost | null = null;

export function setUiHost(h: UiHost | null): void {
    host = h;
}

export function getUiHost(): UiHost | null {
    return host;
}
