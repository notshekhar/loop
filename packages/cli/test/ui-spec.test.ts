/**
 * The ui tool's terminal side, driven the way the app drives it: a LiveUi
 * draws lines, a click lands on a cell of them (hit-tested through the
 * invisible marks), and keys only reach a text field the user clicked into.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { stripTerminalSequences, visibleWidth } from "@notshekhar/loop-tui";
import { checkUiSpec, previewUiSpec } from "@notshekhar/loop-core";
import { initTheme } from "../src/interactive/ui/theme";
import { LiveUi } from "../src/interactive/ui-spec/live";
import { columnWidths } from "../src/interactive/ui-spec/layout";
import { hitTest, readMarks, stripMarks } from "../src/interactive/ui-spec/marks";
import { setUiHost, type UiKeyboardOwner } from "../src/interactive/ui-spec/host";

const WIDTH = 80;

beforeAll(() => initTheme("night"));

/** What the app would have done: messages sent, who holds the keyboard. */
const host = { sent: [] as string[], keyboard: null as UiKeyboardOwner | null };
afterEach(() => {
    host.sent = [];
    host.keyboard = null;
    setUiHost(null);
});

const leaf = (type: string, props: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    type,
    props,
    children: [] as string[],
    ...extra,
});

function open(spec: unknown) {
    setUiHost({
        submit: (text) => host.sent.push(text),
        requestRender: () => {},
        claimKeyboard: (owner) => {
            host.keyboard = owner;
        },
    });
    const checked = checkUiSpec(spec);
    if (!checked.ok) throw new Error(checked.error);
    const ui = new LiveUi(checked.spec, "Test UI");
    const lines = () => ui.render(WIDTH);
    const text = () => lines().map((l) => stripTerminalSequences(stripMarks(l))).join("\n");
    /** Click the first cell showing `needle`, as the terminal would report it. */
    const click = (needle: string): boolean => {
        const shown = lines().map((l) => stripTerminalSequences(stripMarks(l)));
        const line = shown.findIndex((l) => l.includes(needle));
        if (line < 0) throw new Error(`"${needle}" is not on screen:\n${shown.join("\n")}`);
        const col = visibleWidth(shown[line]!.slice(0, shown[line]!.indexOf(needle)));
        const hit = hitTest(readMarks(lines()), line, col);
        if (!hit) return false;
        ui.click(hit.mark, hit.dy, hit.dx);
        return true;
    };
    const type = (...keys: string[]) => keys.forEach((k) => host.keyboard?.typeKey(k));
    return { ui, text, click, type };
}

const KITCHEN_SINK = {
    root: "root",
    state: { tab: "a", pick: "x", rows: [1, 2, 3] },
    elements: {
        root: { type: "Stack", props: { border: "heavy", title: "A very long title that will not fit", padding: 1, gap: 1 }, children: ["row", "tabs", "md", "table", "chart", "canvas", "scroll"] },
        row: { type: "Stack", props: { direction: "horizontal", gap: 3 }, children: ["meter", "spark", "btn"] },
        meter: leaf("Meter", { value: 87, label: "Disk" }),
        spark: leaf("Sparkline", { values: [1, 9, 2, 8, 3, 7, 4, 6, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5] }),
        btn: leaf("Button", { label: "A button with a long label" }),
        tabs: { type: "Tabs", props: { items: [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }], value: { $bindState: "/tab" } }, children: ["pa", "pb"] },
        pa: leaf("Listbox", { items: [{ value: "x", label: "X".repeat(200) }], value: { $bindState: "/pick" } }),
        pb: leaf("Input", { label: "In B" }),
        md: leaf("Markdown", { content: "# Head\n\nSome **bold** text that goes on and on " + "word ".repeat(40) }),
        table: leaf("Table", { columns: [{ label: "Name" }, { label: "Value", align: "right" }], rows: [{ value: "r", cells: ["n".repeat(90), "12"] }] }),
        chart: leaf("Chart", { series: [{ values: [1, 5, 2, 9] }] }),
        canvas: leaf("Canvas", { mode: "braille", shapes: [{ kind: "circle", x: 20, y: 12, radius: 10, color: "#ff8800" }, { kind: "line", x0: 0, y0: 0, x1: 500, y1: 500, color: 1234 }] }),
        scroll: leaf("ScrollArea", { lines: Array.from({ length: 40 }, (_, i) => `line ${i}`), size: 4 }),
    },
};

describe("drawing", () => {
    test("no line is ever wider than the width it was drawn at, marks or not", () => {
        const { ui } = open(KITCHEN_SINK);
        for (const width of [12, 30, 57, 80, 140]) {
            for (const line of ui.render(width)) expect(visibleWidth(stripMarks(line))).toBeLessThanOrEqual(width);
        }
    });

    test("a horizontal stack gives text its own width and the rest to flexible children", () => {
        const nodes = [
            { type: "Text", props: { content: "Label:" } },
            { type: "Meter", props: {} },
            { type: "Button", props: { label: "Go" } },
        ] as Parameters<typeof columnWidths>[0];
        expect(columnWidths(nodes, 40, 1)).toEqual([6, 26, 6]);
    });

    test("a half-written spec previews what has arrived", () => {
        const spec = previewUiSpec({
            root: "r",
            elements: { r: { type: "Stack", props: {}, children: ["a", "b"] }, a: { type: "Text", props: { content: "hel" } }, b: {} },
        });
        expect(spec?.elements.a?.children).toEqual([]);
        expect(spec?.elements.b).toBeUndefined();
        expect(previewUiSpec({ root: "r", elements: {} })).toBeNull();
    });
});

describe("clicks", () => {
    test("clicking a tab switches it, and its panel's widgets become clickable", () => {
        const { text, click } = open(KITCHEN_SINK);
        expect(text()).not.toContain("In B");
        expect(click("Beta")).toBe(true);
        expect(text()).toContain("In B");
    });

    test("clicking list rows picks one and ticks several", () => {
        const spec = {
            root: "r",
            state: { plan: "free", extras: [] },
            elements: {
                r: { type: "Stack", props: {}, children: ["plan", "extras"] },
                plan: leaf("Listbox", { label: "Plan", items: [{ value: "free", label: "Free" }, { value: "team", label: "Team" }], value: { $bindState: "/plan" } }),
                extras: leaf("CheckboxGroup", { items: [{ value: "ci", label: "CI" }, { value: "docs", label: "Docs" }], value: { $bindState: "/extras" } }),
            },
        };
        const { ui, text, click } = open(spec);
        click("Team");
        click("CI");
        click("Docs");
        click("CI");
        expect(text()).toContain("● Team");
        expect(text()).toContain("[ ] CI");
        expect(text()).toContain("[x] Docs");
        expect(ui.render(WIDTH).length).toBeGreaterThan(0);
    });

    test("a click on plain text does nothing", () => {
        const { click } = open({ root: "t", elements: { t: leaf("Text", { content: "just words" }) } });
        expect(click("just words")).toBe(false);
    });

    test("clicking a field takes the keyboard; Enter or Esc gives it back", () => {
        const spec = {
            root: "r",
            state: { name: "" },
            elements: {
                r: { type: "Stack", props: {}, children: ["name", "free"] },
                name: leaf("Input", { label: "Name", value: { $bindState: "/name" } }),
                free: leaf("Input", { label: "Unbound", placeholder: "anything" }),
            },
        };
        const { text, click, type } = open(spec);
        expect(host.keyboard).toBeNull();
        click("click to type");
        expect(host.keyboard).not.toBeNull();
        type("a", "b", "\x7f", "c", "\r");
        expect(host.keyboard).toBeNull();
        expect(text()).toContain("› ac");
        click("anything");
        type("z", "\x1b");
        expect(host.keyboard).toBeNull();
        expect(text()).toContain("› z");
    });

    test("a submit button sends the result to the model and the UI stays usable", () => {
        const spec = {
            root: "r",
            state: { n: 1 },
            elements: {
                r: { type: "Stack", props: { direction: "horizontal", gap: 2 }, children: ["more", "send"] },
                more: leaf("Button", { label: "More" }, { on: { press: { action: "setState", params: { statePath: "/n", value: 2 } } } }),
                send: leaf("Button", { label: "Send" }, { on: { press: { action: "exit", params: { result: { $state: "/n" } } } } }),
            },
        };
        const { click } = open(spec);
        click("Send");
        click("More");
        click("Send");
        expect(host.sent).toHaveLength(2);
        expect(host.sent[0]).toStartWith("[ui: Test UI] submitted\n");
        expect(JSON.parse(host.sent[0]!.split("\n")[1]!).result).toBe(1);
        expect(JSON.parse(host.sent[1]!.split("\n")[1]!).result).toBe(2);
    });

    test("an action behind confirm waits for a click on its buttons", async () => {
        const spec = {
            root: "b",
            state: { gone: false },
            elements: {
                b: leaf("Button", { label: "Delete" }, {
                    on: { press: { action: "setState", params: { statePath: "/gone", value: true }, confirm: { title: "Sure?", message: "Really delete", confirmLabel: "Yes, delete" } } },
                }),
            },
        };
        const { text, click } = open(spec);
        click("Delete");
        expect(text()).toContain("Really delete");
        click("Yes, delete");
        await Bun.sleep(0);
        expect(text()).not.toContain("Really delete");
    });
});
