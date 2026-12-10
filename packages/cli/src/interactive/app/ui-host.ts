/**
 * Gives custom UIs (the `ui` tool) what they need from the app: a way to send
 * a submission to the model, to repaint, and to borrow the keyboard while
 * the user types into one of their text fields.
 */
import { setUiAvailable } from "@notshekhar/loop-core";
import { setUiHost } from "../ui-spec/host";
import type { AppCore } from "./context";
import type { Layout } from "./layout";

export function registerUiHost(core: AppCore, layout: Layout): void {
    const { tui, state, statusLine } = core;
    setUiHost({
        // The same path as pressing Enter in the prompt: sent now when idle,
        // queued behind a running turn.
        submit: (text) => void layout.editor.onSubmit?.(text),
        requestRender: () => tui.requestRender(),
        claimKeyboard: (owner, hint) => {
            state.uiKeyboard = owner;
            statusLine.setHint(owner ? (hint ?? null) : null);
            tui.requestRender();
        },
    });
    // Registering the host is what makes runTurn offer the tool at all.
    setUiAvailable(true);
}
