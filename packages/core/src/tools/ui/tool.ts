/**
 * The `ui` tool: the model sends a json-render spec, loop draws it in the
 * chat, and the call returns at once. The UI is not held by the turn: it stays
 * live in the transcript, the user clicks around in it whenever they like, and
 * a submission arrives later as a new message (see outcome.ts).
 *
 * The spec is NOT echoed back in the result. It is already the call's input,
 * which the transcript keeps, so the renderer draws it from there.
 */
import { tool } from "ai";
import { z } from "zod";
import { checkUiSpec, UI_TOOL_NAME } from "./catalog";
import { getSetting } from "../../settings";
import { isUiAvailable } from "./surface";
import { UI_SHOWN_RESULT } from "./outcome";
import { uiToolDescription } from "./prompt";

export interface UiToolContext {
    abortSignal?: AbortSignal;
}

/**
 * Deliberately loose: the catalog check in execute is the real validation,
 * and its errors name the element at fault. Spelling all 16 components' props
 * out here as JSON Schema would cost thousands of tokens on every turn and
 * still say less than that check does.
 */
export const uiInputSchema = z.object({
    title: z.string().min(1).max(60).describe("A short name for this UI, shown on its row in the chat (2-6 words)."),
    spec: z
        .object({
            root: z.string().describe("Id of the root element"),
            state: z.record(z.string(), z.unknown()).optional().describe("Initial state the UI reads and binds to"),
            elements: z
                .record(z.string(), z.record(z.string(), z.unknown()))
                .describe("Flat map of element id → { type, props, children, on?, visible?, repeat?, watch? }"),
            animate: z
                .record(z.string(), z.unknown())
                .optional()
                .describe("Motion: { tweens?, cycles?, fps? } that move state values over time — see ANIMATION"),
        })
        .describe("The json-render spec to draw"),
});

/**
 * Whether a turn gets the tool: the `ui` setting, a TUI that can draw it, and
 * an agent allowed it (no allowlist = every tool). One gate, shared by the
 * turn and the context report that measures the turn's tools.
 */
export function isUiToolOffered(allowedTools: string[] | undefined): boolean {
    const allowed = !allowedTools?.length || allowedTools.includes(UI_TOOL_NAME);
    return getSetting("ui") === true && isUiAvailable() && allowed;
}

export function createUiTool(ctx: UiToolContext) {
    return tool({
        description: uiToolDescription(),
        inputSchema: uiInputSchema,
        execute: async ({ spec }, options) => {
            if ((options?.abortSignal ?? ctx.abortSignal)?.aborted) throw new Error("Operation aborted");
            const checked = checkUiSpec(spec);
            if (!checked.ok) throw new Error(checked.error);
            return UI_SHOWN_RESULT;
        },
    });
}
