/**
 * What a UI hands back when the user submits it. A UI is not tied to the call
 * that drew it — the call returns at once — so a submission reaches the model
 * the only way something the user does later can: as a new message.
 */
import type { StateModel } from "@json-render/core";

export interface UiSubmission {
    /** The `exit` action's `result` param, already resolved against state. */
    result?: unknown;
    /** The UI's state at that moment — every bound input's value lives here. */
    state: StateModel;
}

/** What the `ui` call returns: the UI is in the chat, and how its answer will come back. */
export const UI_SHOWN_RESULT =
    "Shown in the chat. It stays there and the user can use it whenever they like; if they press a button bound to exit, their input arrives as a new user message.";

/** The message a submitted UI sends to the model. */
export function formatUiSubmission(title: string, submission: UiSubmission): string {
    return `[ui: ${title}] submitted\n${JSON.stringify({ result: submission.result ?? null, state: submission.state })}`;
}
