/**
 * Stack and Dialog: the containers. A terminal chat has a width but no
 * height to fill, so unlike json-render's own renderer (which splits a fixed
 * screen rect) a vertical stack is simply its children one after another,
 * and only horizontal stacks have to share anything — the width.
 */
import { visibleWidth } from "@notshekhar/loop-tui";
import type { UiNode } from "@notshekhar/loop-core";
import { asString, borderName, boxLines, fitTo, toneSlot } from "./style";
import { isDialogOpen, type DrawCtx, type Drawer } from "./types";

/** The narrowest a flexible column in a horizontal stack is squeezed to. */
const MIN_FLEX_COLUMNS = 8;

function cells(value: unknown): number {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) ? Math.max(0, n) : 0;
}

function padding(value: unknown): [number, number] {
    if (Array.isArray(value)) return [cells(value[0]), cells(value[1])];
    return [cells(value), cells(value)];
}

/** A child's natural width in a row, or null when it should flex to share what's left. */
function naturalWidth(node: UiNode): number | null {
    const size = node.props.size;
    if (typeof size === "number" && size > 0) return Math.floor(size);
    if (node.type === "Button") return visibleWidth(asString(node.props.label)) + 4;
    const text = asString(node.props.content);
    if (node.type === "Text" && !text.includes("\n")) return Math.max(1, visibleWidth(text));
    return null;
}

/** Split `inner` columns between a row's children: natural widths first, the rest shared by the flexible ones. */
export function columnWidths(nodes: UiNode[], inner: number, gap: number): number[] {
    const avail = Math.max(0, inner - gap * Math.max(0, nodes.length - 1));
    const natural = nodes.map(naturalWidth);
    const flex = natural.filter((w) => w === null).length;
    const fixed = natural.reduce<number>((sum, w) => sum + (w ?? 0), 0);
    const room = Math.max(0, avail - flex * MIN_FLEX_COLUMNS);
    const scale = fixed > room && fixed > 0 ? room / fixed : 1;
    const sized = natural.map((w) => (w === null ? null : Math.max(1, Math.floor(w * scale))));
    const left = Math.max(0, avail - sized.reduce<number>((s, w) => s + (w ?? 0), 0));
    let flexIndex = 0;
    return sized.map((w) => {
        if (w !== null) return w;
        const share = Math.floor(left / flex) + (flexIndex < left % flex ? 1 : 0);
        flexIndex += 1;
        return share;
    });
}

function drawRow(nodes: UiNode[], inner: number, gap: number, ctx: DrawCtx): string[] {
    const widths = columnWidths(nodes, inner, gap);
    const columns = nodes.map((n, i) => ctx.draw(n, widths[i]!));
    const height = Math.max(0, ...columns.map((c) => c.length));
    const spacer = " ".repeat(gap);
    return Array.from({ length: height }, (_, row) =>
        columns.map((c, i) => fitTo(c[row] ?? "", widths[i]!)).join(spacer),
    );
}

function drawColumn(nodes: UiNode[], inner: number, gap: number, ctx: DrawCtx): string[] {
    const out: string[] = [];
    nodes.forEach((n, i) => {
        const lines = ctx.draw(n, inner);
        if (lines.length === 0) return;
        if (i > 0 && out.length > 0) for (let g = 0; g < gap; g++) out.push("");
        out.push(...lines);
    });
    return out;
}

/** Padding inside, then the border (if any) around it. */
function frame(lines: string[], inner: number, pad: [number, number], border: ReturnType<typeof borderName>, title: string, tone: unknown): string[] {
    const [py, px] = pad;
    const side = " ".repeat(px);
    const blank = Array.from({ length: py }, () => "");
    const padded = [...blank, ...lines.map((l) => side + fitTo(l, inner) + side), ...blank];
    if (!border) return padded;
    return boxLines(padded, inner + px * 2, border, title, toneSlot(tone, "border"));
}

const drawStack: Drawer = (node, width, ctx) => {
    const p = node.props;
    const title = asString(p.title);
    // A title needs an edge to sit in, so a titled stack gets a border even without one.
    const border = borderName(p.border) ?? (title ? "rounded" : null);
    const pad = padding(p.padding);
    // Text touching a border reads as clipped; a box always keeps one column clear inside.
    if (border) pad[1] = Math.max(1, pad[1]);
    const inner = Math.max(1, width - pad[1] * 2 - (border ? 2 : 0));
    const gap = cells(p.gap);
    const flow = node.children.filter((c) => c.type !== "Dialog");
    const body =
        p.direction === "horizontal" ? drawRow(flow, inner, gap, ctx) : drawColumn(flow, inner, gap, ctx);
    // A dialog can't float over an inline transcript, so an open one draws in
    // place, under the content it belongs to.
    const dialogs = node.children.filter((c) => c.type === "Dialog").flatMap((d) => ctx.draw(d, inner));
    return frame([...body, ...dialogs], inner, pad, border, title, p.tone);
};

const drawDialog: Drawer = (node, width, ctx) => {
    if (!isDialogOpen(node, ctx)) return [];
    const inner = Math.max(1, width - 4);
    const w = typeof node.props.width === "number" ? Math.min(inner, Math.max(8, node.props.width - 4)) : inner;
    const body = drawColumn(node.children, w, 0, ctx);
    return frame(body, w, [0, 1], "double", asString(node.props.title), "primary");
};

export const layoutDrawers: Record<string, Drawer> = { Stack: drawStack, Dialog: drawDialog };
