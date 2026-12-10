/**
 * Draw a resolved UI tree to terminal lines at a width — the one entry point
 * both the live form and the transcript use.
 */
import type { UiNode } from "@notshekhar/loop-core";
import { theme } from "../ui/theme";
import { contentDrawers } from "./content";
import { dataDrawers } from "./data";
import { inputDrawers } from "./inputs";
import { layoutDrawers } from "./layout";
import { isClickable } from "./click";
import { markLine } from "./marks";
import { fitTo } from "./style";
import type { DrawCtx, Drawer, WidgetState } from "./types";

const DRAWERS: Record<string, Drawer> = { ...layoutDrawers, ...contentDrawers, ...dataDrawers, ...inputDrawers };

export interface DrawOptions {
    focusId: string | null;
    widgets: Map<string, WidgetState>;
    /** Tag clickable widgets for hit-testing — only a live UI can be clicked. */
    marks?: boolean;
}

export function widgetOf(widgets: Map<string, WidgetState>, id: string): WidgetState {
    let w = widgets.get(id);
    if (!w) {
        w = { cursor: 0, offset: 0 };
        widgets.set(id, w);
    }
    return w;
}

export function drawUi(root: UiNode, width: number, opts: DrawOptions): string[] {
    const ctx: DrawCtx = {
        focusId: opts.focusId,
        widget: (id) => widgetOf(opts.widgets, id),
        draw: (node, w) => {
            const drawer = DRAWERS[node.type];
            if (!drawer) return [theme.fg("dim", `[${node.type}]`)];
            // Every line is cut to the width it was given: an overflowing line
            // trips the TUI's width guard and takes the whole screen down.
            const width = Math.max(1, w);
            const lines = drawer(node, width, ctx).map((l) => fitTo(l, width).trimEnd());
            // Tag where a clickable widget landed, so a click can find it again (marks.ts).
            if (opts.marks && lines.length > 0 && isClickable(node, width)) {
                lines[0] = markLine(lines[0]!, node.id, width, lines.length);
            }
            return lines;
        },
    };
    return ctx.draw(root, width);
}
