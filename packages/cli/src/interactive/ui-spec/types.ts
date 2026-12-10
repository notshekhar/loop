/**
 * The contract between the UI spec drawers and whoever drives them — the
 * live UI in a transcript row (clicks, a text field being typed into) or a
 * static drawing (a preview while the spec streams).
 */
import type { UiNode } from "@notshekhar/loop-core";

/** Per-widget state that is not in the spec's state model. */
export interface WidgetState {
    /** Caret position in a text field. */
    cursor: number;
    /** First visible line of a ScrollArea. */
    offset: number;
    /** The user has scrolled this ScrollArea, so `stickToEnd` no longer pins it. */
    scrolled?: boolean;
    /** Value of an input with no `$bindState` — it still needs somewhere to live. */
    value?: unknown;
    /** Open/closed of a Dialog whose `open` prop is not bound. */
    open?: boolean;
}

export interface DrawCtx {
    /** The text field being typed into, if any — the only widget that ever holds the keyboard. */
    focusId: string | null;
    widget(id: string): WidgetState;
    /** Draw a child — handed in rather than imported, so drawers never import the dispatcher. */
    draw(node: UiNode, width: number): string[];
}

export type Drawer = (node: UiNode, width: number, ctx: DrawCtx) => string[];

/** A widget's current value: the bound state if bound, else its local value, else the spec's prop. */
export function valueOf(node: UiNode, ctx: Pick<DrawCtx, "widget">): unknown {
    if (node.bindings.value) return node.props.value;
    return ctx.widget(node.id).value ?? node.props.value;
}

/** A Dialog's open state, by the same bound-or-local rule as {@link valueOf}. */
export function isDialogOpen(node: UiNode, ctx: Pick<DrawCtx, "widget">): boolean {
    if (node.bindings.open) return node.props.open === true;
    return ctx.widget(node.id).open ?? node.props.open === true;
}

/** Rows a list or table shows: every one, unless the spec caps it with `size`. */
export function visibleRows(node: UiNode, total: number): number {
    const size = node.props.size;
    return typeof size === "number" && size > 0 ? Math.min(total, Math.floor(size)) : total;
}

/** Whether a widget's first drawn line is its label (lists, inputs, meters with `label`). */
export function labelRows(node: UiNode): number {
    return typeof node.props.label === "string" && node.props.label ? 1 : 0;
}
