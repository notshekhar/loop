/**
 * What a click does to the widget under it. `dy`/`dx` are where in the
 * widget's drawn box it landed, so the same arithmetic the drawers used to
 * lay a widget out says which row, tab or half was hit.
 */
import { visibleWidth } from "@notshekhar/loop-tui";
import type { UiNode } from "@notshekhar/loop-core";
import { scrollContent, scrollRows } from "./content";
import { tableHeaderRows, tableRows } from "./data";
import { activeTab, tabCell, TAB_SEPARATOR, tickedValues } from "./inputs";
import { asItems } from "./style";
import { labelRows, visibleRows } from "./types";
import { emit, writeValue, type UiEnv } from "./write";

export interface ClickEnv extends UiEnv {
    /** The width the widget was drawn at — a ScrollArea's line count depends on it. */
    width: number;
    /** Hand the keyboard to a text field. */
    startTyping(node: UiNode): void;
}

type ClickHandler = (node: UiNode, dy: number, dx: number, env: ClickEnv) => void;

/** The row of a list a click at `dy` hit, or -1 for its label or past its end. */
function rowAt(node: UiNode, dy: number, header: number, total: number): number {
    const row = dy - header;
    return row >= 0 && row < visibleRows(node, total) ? row : -1;
}

const listbox: ClickHandler = (node, dy, _dx, env) => {
    const items = asItems(node.props.items);
    const item = items[rowAt(node, dy, labelRows(node), items.length)];
    if (!item) return;
    if (node.bindings.highlighted) env.session.setValue(node.bindings.highlighted, item.value);
    writeValue(node, item.value, env);
    emit(node, "select", env);
};

const checkboxGroup: ClickHandler = (node, dy, _dx, env) => {
    const items = asItems(node.props.items);
    const item = items[rowAt(node, dy, labelRows(node), items.length)];
    if (!item) return;
    const ticked = tickedValues(node, env.ctx);
    writeValue(node, ticked.includes(item.value) ? ticked.filter((v) => v !== item.value) : [...ticked, item.value], env);
};

const table: ClickHandler = (node, dy, _dx, env) => {
    const rows = tableRows(node);
    const row = rows[rowAt(node, dy, tableHeaderRows(node), rows.length)];
    if (!row) return;
    writeValue(node, row.value, env);
    emit(node, "select", env);
};

/** Which tab label spans column `dx` of the tab bar. */
function tabAt(node: UiNode, dx: number): string | undefined {
    let col = 0;
    for (const item of asItems(node.props.items)) {
        const end = col + visibleWidth(tabCell(item));
        if (dx < end) return item.value;
        col = end + visibleWidth(TAB_SEPARATOR);
    }
    return undefined;
}

const tabs: ClickHandler = (node, dy, dx, env) => {
    if (dy !== 0) return;
    const value = tabAt(node, dx);
    if (value !== undefined && value !== activeTab(node, env.ctx)) writeValue(node, value, env);
};

const button: ClickHandler = (node, _dy, _dx, env) => {
    if (node.props.disabled !== true) emit(node, "press", env);
};

const textField: ClickHandler = (node, _dy, _dx, env) => env.startTyping(node);

/** Top half scrolls up a page, bottom half down — there is no keyboard to scroll with. */
const scrollArea: ClickHandler = (node, dy, _dx, env) => {
    const rows = scrollRows(node);
    const max = Math.max(0, scrollContent(node, env.width - 1).length - rows);
    const w = env.ctx.widget(node.id);
    const step = dy < rows / 2 ? -rows : rows;
    w.offset = Math.max(0, Math.min(max, w.offset + step));
    w.scrolled = true;
};

const HANDLERS: Record<string, ClickHandler> = {
    Listbox: listbox,
    CheckboxGroup: checkboxGroup,
    Table: table,
    Tabs: tabs,
    Button: button,
    Input: textField,
    Textarea: textField,
    ScrollArea: scrollArea,
};

/** Whether clicking a widget does anything — only those get a hit-test mark. */
export function isClickable(node: UiNode, width: number): boolean {
    if (!HANDLERS[node.type]) return false;
    if (node.type === "Button") return node.props.disabled !== true;
    // A table is a display until the spec gives it something to do.
    if (node.type === "Table") return Object.keys(node.on).length > 0 || Boolean(node.bindings.value);
    if (node.type === "ScrollArea") return scrollContent(node, width - 1).length > scrollRows(node);
    return true;
}

export function clickWidget(node: UiNode, dy: number, dx: number, env: ClickEnv): void {
    HANDLERS[node.type]?.(node, dy, dx, env);
}
