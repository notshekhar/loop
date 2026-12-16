/**
 * The UI under a `ui` call's row. While the model is still writing the spec
 * it draws a preview of what has arrived; once the input is complete the row
 * holds a LiveUi for good — live, and the same on a replayed session — that
 * the user clicks around in whenever they like.
 */
import { checkUiSpec, previewUiSpec, resolveUiTree } from "@notshekhar/loop-core";
import { theme } from "../ui/theme";
import type { ToolBlockState } from "../ui/blocks/types";
import { drawUi } from "./draw";
import { LiveUi } from "./live";

/** What a row needs from its call to draw the UI. */
type UiRowState = Pick<ToolBlockState, "args" | "isPartial" | "inputStreaming">;

/**
 * Last preview per args object. While input streams the args object is
 * replaced on every flush (~20/s), but the row re-renders on every frame in
 * between, and re-drawing a spec that has not changed is waste.
 */
const previews = new WeakMap<object, { width: number; lines: string[] }>();

function drawPreview(args: Record<string, unknown>, width: number): string[] {
    const hit = previews.get(args);
    if (hit?.width === width) return hit.lines;
    const spec = previewUiSpec(args.spec);
    const tree = spec ? resolveUiTree(spec, spec.state ?? {}) : null;
    const body = tree ? drawUi(tree, width, { focusId: null, widgets: new Map() }) : [];
    const lines = [...body, theme.fg("dim", "drawing…")];
    previews.set(args, { width, lines });
    return lines;
}

/** The live UI for finished args, or null when they are not a valid spec (the row shows the error instead). */
export function createLiveUi(args: Record<string, unknown>): LiveUi | null {
    const checked = checkUiSpec(args.spec);
    if (!checked.ok) return null;
    const ui = new LiveUi(checked.spec, typeof args.title === "string" ? args.title : "UI");
    if (checked.animation) ui.animate(checked.animation);
    return ui;
}

/** Whether the row should still be showing a streaming preview rather than its live UI. */
export function isStreamingUi(row: UiRowState): boolean {
    return row.isPartial && row.inputStreaming === true;
}

export function uiPreviewLines(row: UiRowState, width: number): string[] {
    return drawPreview(row.args, width);
}
