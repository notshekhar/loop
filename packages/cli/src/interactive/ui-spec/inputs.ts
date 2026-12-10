/**
 * The components the user acts on: Listbox, CheckboxGroup, Input, Textarea,
 * Button and Tabs. These only DRAW — what a click does to them lives in
 * click.ts, typing in typing.ts. Every row a click can land on is drawn as
 * its own line, so a click's line inside the widget says which row it hit.
 */
import { visibleWidth, wrapTextWithAnsi } from "@notshekhar/loop-tui";
import chalk from "chalk";
import type { UiNode } from "@notshekhar/loop-core";
import { theme } from "../ui/theme";
import { asItems, asString, fitTo, paintTone, type UiItem } from "./style";
import { valueOf, visibleRows, type DrawCtx, type Drawer } from "./types";

/** Rows a Textarea shows at most before it follows the caret. */
const TEXTAREA_ROWS = 8;

/** The gap drawn between tab labels — click.ts measures tabs with the same width. */
export const TAB_SEPARATOR = "│";

function label(node: UiNode, ctx: DrawCtx): string[] {
    const text = asString(node.props.label);
    if (!text) return [];
    return [theme.fg(ctx.focusId === node.id ? "accent" : "muted", text)];
}

function moreLine(total: number, shown: number): string[] {
    return total > shown ? [theme.fg("dim", `  … ${total - shown} more`)] : [];
}

/** The rows of a pick list: a marker saying whether each is chosen, the label in matching ink. */
function listRows(items: UiItem[], shown: number, width: number, isOn: (item: UiItem) => boolean, marks: [string, string]): string[] {
    return items.slice(0, shown).map((item) => {
        const on = isOn(item);
        const mark = on ? theme.fg("accent", marks[0]) : theme.fg("dim", marks[1]);
        return fitTo(`${mark} ${on ? theme.fg("text", item.label) : theme.fg("muted", item.label)}`, width);
    });
}

const drawListbox: Drawer = (node, width, ctx) => {
    const items = asItems(node.props.items);
    const chosen = asString(valueOf(node, ctx));
    const shown = visibleRows(node, items.length);
    return [...label(node, ctx), ...listRows(items, shown, width, (i) => i.value === chosen, ["●", "○"]), ...moreLine(items.length, shown)];
};

/** The ticked values of a CheckboxGroup. */
export function tickedValues(node: UiNode, ctx: Pick<DrawCtx, "widget">): string[] {
    const value = valueOf(node, ctx);
    return Array.isArray(value) ? value.map(asString) : [];
}

const drawCheckboxGroup: Drawer = (node, width, ctx) => {
    const items = asItems(node.props.items);
    const ticked = new Set(tickedValues(node, ctx));
    const shown = visibleRows(node, items.length);
    return [...label(node, ctx), ...listRows(items, shown, width, (i) => ticked.has(i.value), ["[x]", "[ ]"]), ...moreLine(items.length, shown)];
};

/** Text with an inverse-video caret at `caret` (a code-unit index into `text`). */
function withCaret(text: string, caret: number): string {
    const at = Math.min(Math.max(0, caret), text.length);
    const under = text[at] ?? " ";
    return text.slice(0, at) + chalk.inverse(under === "\n" ? " " : under) + text.slice(at + 1);
}

const drawInput: Drawer = (node, width, ctx) => {
    const text = asString(valueOf(node, ctx));
    const typing = ctx.focusId === node.id;
    const prompt = theme.fg(typing ? "accent" : "dim", "› ");
    const room = Math.max(1, width - 2);
    const placeholder = asString(node.props.placeholder);
    let body: string;
    if (typing) {
        const caret = Math.min(ctx.widget(node.id).cursor, text.length);
        // Scroll the field so the caret is always visible.
        const start = Math.max(0, caret - room + 1);
        body = text ? withCaret(text.slice(start), caret - start) : chalk.inverse(" ") + theme.fg("dim", placeholder);
    } else {
        body = text ? theme.fg("text", text) : theme.fg("dim", placeholder || "click to type");
    }
    return [...label(node, ctx), prompt + fitTo(body, room)];
};

const drawTextarea: Drawer = (node, width, ctx) => {
    const text = asString(valueOf(node, ctx));
    const typing = ctx.focusId === node.id;
    const gutter = theme.fg(typing ? "accent" : "border", "│ ");
    const room = Math.max(1, width - 2);
    const placeholder = asString(node.props.placeholder) || "click to type";
    const shown = typing ? withCaret(text, ctx.widget(node.id).cursor) : text;
    const lines = shown
        ? shown.split("\n").flatMap((l) => (l ? wrapTextWithAnsi(l, room) : [""]))
        : [theme.fg("dim", placeholder)];
    // Follow the caret: the last rows are where typing happens.
    const window = lines.slice(Math.max(0, lines.length - TEXTAREA_ROWS));
    return [...label(node, ctx), ...window.map((l) => gutter + l)];
};

/** A button face, `[ Label ]`. Exported because the confirmation prompt draws the same buttons. */
export function buttonFace(text: string, tone: unknown, disabled = false): string {
    const face = `[ ${text} ]`;
    if (disabled) return theme.fg("dim", face);
    return theme.bold(paintTone(tone ?? "primary", face, "accent"));
}

const drawButton: Drawer = (node, width) => {
    const face = buttonFace(asString(node.props.label), node.props.tone, node.props.disabled === true);
    return [visibleWidth(face) > width ? fitTo(face, width) : face];
};

/** The child a Tabs shows for its active item: matched by key or a `tab` prop, else by position. */
function activeTabChild(node: UiNode, active: string): UiNode | undefined {
    const items = asItems(node.props.items);
    const byName = node.children.find((c) => c.key === active || asString(c.props.tab) === active);
    if (byName) return byName;
    return node.children[items.findIndex((i) => i.value === active)];
}

/** The active tab's value: bound/local value if it names an item, else the first item. */
export function activeTab(node: UiNode, ctx: Pick<DrawCtx, "widget">): string {
    const items = asItems(node.props.items);
    const value = asString(valueOf(node, ctx));
    return items.some((i) => i.value === value) ? value : (items[0]?.value ?? "");
}

/** A tab's label cell, padded one column each side — click.ts measures the same text. */
export function tabCell(item: UiItem): string {
    return ` ${item.label} `;
}

const drawTabs: Drawer = (node, width, ctx) => {
    const items = asItems(node.props.items);
    const active = activeTab(node, ctx);
    const bar = items
        .map((i) =>
            i.value === active
                ? chalk.underline(theme.bold(theme.fg("accent", tabCell(i))))
                : theme.fg("muted", tabCell(i)),
        )
        .join(theme.fg("border", TAB_SEPARATOR));
    const panel = activeTabChild(node, active);
    return [fitTo(bar, width), theme.fg("border", "─".repeat(width)), ...(panel ? ctx.draw(panel, width) : [])];
};

export const inputDrawers: Record<string, Drawer> = {
    Listbox: drawListbox,
    CheckboxGroup: drawCheckboxGroup,
    Input: drawInput,
    Textarea: drawTextarea,
    Button: drawButton,
    Tabs: drawTabs,
};
