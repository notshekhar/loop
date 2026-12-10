/**
 * Text, Markdown and ScrollArea — the components that show words. Markdown
 * goes through loop's own Markdown component, so a spec's markdown looks
 * exactly like the assistant's.
 */
import { Markdown, truncateToWidth, wrapTextWithAnsi } from "@notshekhar/loop-tui";
import type { UiNode } from "@notshekhar/loop-core";
import { getMarkdownTheme, theme } from "../ui/theme";
import { BIG_TEXT_ROWS, bigTextLines, isBigFigure } from "./bigtext";
import { asString, styleText } from "./style";
import { type Drawer } from "./types";

/** Rows a ScrollArea shows when the spec gives no `size`. */
const SCROLL_ROWS = 10;

function markdownLines(content: string, width: number): string[] {
    return new Markdown(content, 0, 0, getMarkdownTheme()).render(Math.max(1, width));
}

function wrapped(text: string, width: number, wrap: boolean): string[] {
    return text.split("\n").flatMap((line) => {
        if (!wrap) return [truncateToWidth(line, width, "…")];
        const lines = wrapTextWithAnsi(line, Math.max(1, width));
        return lines.length > 0 ? lines : [""];
    });
}

const drawText: Drawer = (node, width) => {
    const content = asString(node.props.content);
    const size = node.props.size;
    // A figure given three or more rows is a headline number: draw it big.
    if (typeof size === "number" && size >= BIG_TEXT_ROWS && isBigFigure(content)) {
        return bigTextLines(content, width).map((l) => styleText(node.props, l));
    }
    return wrapped(content, width, node.props.wrap !== false).map((l) => styleText(node.props, l));
};

const drawMarkdown: Drawer = (node, width) => markdownLines(asString(node.props.content), width);

function diffLine(line: string): string {
    if (line.startsWith("+++") || line.startsWith("---")) return theme.bold(line);
    if (line.startsWith("@@")) return theme.fg("accent", line);
    if (line.startsWith("+")) return theme.fg("toolDiffAdded", line);
    if (line.startsWith("-")) return theme.fg("toolDiffRemoved", line);
    return theme.fg("toolDiffContext", line);
}

/** Every line a ScrollArea holds, styled by its mode, before the window is cut from it. */
export function scrollContent(node: UiNode, width: number): string[] {
    const p = node.props;
    const raw = Array.isArray(p.lines) ? p.lines.filter((l): l is string => typeof l === "string") : null;
    const content = typeof p.content === "string" ? p.content : (raw ?? []).join("\n");
    if (p.mode === "markdown") return markdownLines(content, width);
    const lines = (raw ?? content.split("\n")).flatMap((l) => wrapped(l, width, true));
    return p.mode === "diff" ? lines.map(diffLine) : lines.map((l) => theme.fg("toolOutput", l));
}

export function scrollRows(node: UiNode): number {
    const size = node.props.size;
    return typeof size === "number" && size > 0 ? Math.floor(size) : SCROLL_ROWS;
}

const drawScrollArea: Drawer = (node, width, ctx) => {
    const lines = scrollContent(node, width - 1);
    const rows = scrollRows(node);
    if (lines.length <= rows) return lines;
    const max = lines.length - rows;
    const w = ctx.widget(node.id);
    // stickToEnd starts at the bottom (a log tail); the user's clicks move it from there.
    if (node.props.stickToEnd === true && !w.scrolled) w.offset = max;
    const offset = Math.min(Math.max(0, w.offset), max);
    const footer = theme.fg("dim", `↕ ${offset + 1}-${offset + rows} of ${lines.length} · click top/bottom half to scroll`);
    return [...lines.slice(offset, offset + rows), footer];
};

export const contentDrawers: Record<string, Drawer> = {
    Text: drawText,
    Markdown: drawMarkdown,
    ScrollArea: drawScrollArea,
};
