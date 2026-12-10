/**
 * Table, Meter, Sparkline, Chart and Canvas — the components that show
 * numbers and rows. Colours come from tones, so a chart follows the theme.
 */
import { visibleWidth } from "@notshekhar/loop-tui";
import type { UiNode } from "@notshekhar/loop-core";
import { fgHex, theme } from "../ui/theme";
import { columnLines, DotCanvas, resample, type Ink } from "./plot";
import { asNumber, asNumbers, asString, fitTo, hexOf, paintTone, toneSlot } from "./style";
import { labelRows, valueOf, visibleRows, type DrawCtx, type Drawer } from "./types";

/** Rows a Chart or Canvas takes when the spec gives no `size` — json-render's default too. */
const PLOT_ROWS = 8;

const SPARK_GLYPHS = "▁▂▃▄▅▆▇█";

function labelLine(node: UiNode, ctx: DrawCtx): string[] {
    const label = asString(node.props.label);
    if (!label) return [];
    return [theme.fg(ctx.focusId === node.id ? "accent" : "muted", label)];
}

// ---------------------------------------------------------------- Table

interface Column {
    label: string;
    width?: number;
    align?: "left" | "right";
}

interface Row {
    value: string;
    cells: string[];
}

export function tableRows(node: UiNode): Row[] {
    const rows = node.props.rows;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((r) =>
        r && typeof r === "object" && Array.isArray((r as Row).cells)
            ? [{ value: asString((r as Row).value), cells: (r as Row).cells.map(asString) }]
            : [],
    );
}

function tableColumns(node: UiNode): Column[] {
    const cols = node.props.columns;
    return Array.isArray(cols) ? cols.filter((c): c is Column => Boolean(c) && typeof c === "object") : [];
}

/** Natural column widths (widest of header and cells), shrunk evenly from the widest when they don't fit. */
function columnWidths(columns: Column[], rows: Row[], width: number): number[] {
    const gaps = Math.max(0, columns.length - 1) * 2;
    const widths = columns.map((c, i) =>
        typeof c.width === "number" && c.width > 0
            ? Math.floor(c.width)
            : Math.max(visibleWidth(asString(c.label)), ...rows.map((r) => visibleWidth(r.cells[i] ?? ""))),
    );
    let over = widths.reduce((s, w) => s + w, 0) + gaps - (width - 2);
    while (over > 0) {
        const widest = widths.indexOf(Math.max(...widths));
        if (widths[widest]! <= 3) break;
        widths[widest]! -= 1;
        over -= 1;
    }
    return widths;
}

function tableCells(cells: string[], widths: number[], columns: Column[]): string {
    return widths
        .map((w, i) => {
            const cell = cells[i] ?? "";
            const lead = columns[i]?.align === "right" ? " ".repeat(Math.max(0, w - visibleWidth(cell))) : "";
            return fitTo(lead + cell, w);
        })
        .join("  ");
}

/** Lines above a table's first row: its label (if any), the header and the rule under it. */
export function tableHeaderRows(node: UiNode): number {
    return labelRows(node) + 2;
}

const drawTable: Drawer = (node, width, ctx) => {
    const columns = tableColumns(node);
    const rows = tableRows(node);
    const widths = columnWidths(columns, rows, width);
    const selected = asString(valueOf(node, ctx));
    const shown = visibleRows(node, rows.length);
    const header = "  " + theme.bold(theme.fg("muted", tableCells(columns.map((c) => asString(c.label)), widths, columns)));
    const rule = "  " + theme.fg("border", "─".repeat(Math.max(0, widths.reduce((s, x) => s + x, 0) + (widths.length - 1) * 2)));
    const body = rows.slice(0, shown).map((r) => {
        const chosen = Boolean(r.value) && r.value === selected;
        const line = tableCells(r.cells, widths, columns);
        return chosen ? theme.fg("accent", "● ") + theme.bg("selectedBg", line) : "  " + theme.fg("text", line);
    });
    const more = rows.length > shown ? [theme.fg("dim", `  … ${rows.length - shown} more`)] : [];
    return [...labelLine(node, ctx), header, rule, ...body, ...more];
};

// ---------------------------------------------------------------- Meter / Sparkline

/** A meter's value as a 0..1 fraction. Models write both 0.62 and 62, so anything above 1 is read as a percent. */
export function meterFraction(value: unknown): number {
    const v = asNumber(value) ?? 0;
    return Math.max(0, Math.min(1, v > 1 ? v / 100 : v));
}

/**
 * Width a short Meter label is padded to when it sits inline, so a stack of
 * meters ("iad1", "sfo1", …) lines its bars up like a bar chart.
 */
const METER_LABEL_COLUMNS = 8;

const drawMeter: Drawer = (node, width, ctx) => {
    const fraction = meterFraction(node.props.value);
    const pct = ` ${Math.round(fraction * 100)}%`.padStart(5);
    const label = asString(node.props.label);
    // A short label rides on the bar's own line; a long one keeps a line of its own.
    const inline = label !== "" && visibleWidth(label) <= METER_LABEL_COLUMNS && width >= 24;
    const lead = inline ? theme.fg("muted", label.padEnd(METER_LABEL_COLUMNS)) + " " : "";
    const bar = Math.max(1, width - visibleWidth(pct) - visibleWidth(lead));
    const filled = Math.round(fraction * bar);
    const line =
        lead +
        paintTone(node.props.tone, "█".repeat(filled), "accent") +
        paintTone(node.props.trackTone, "░".repeat(bar - filled), "dim") +
        theme.fg("muted", pct);
    return inline ? [line] : [...labelLine(node, ctx), line];
};

function range(values: number[], minProp: unknown, maxProp: unknown): [number, number] {
    const min = asNumber(minProp) ?? Math.min(...values);
    const max = asNumber(maxProp) ?? Math.max(...values);
    return max > min ? [min, max] : [min - 1, max + 1];
}

const drawSparkline: Drawer = (node, width, ctx) => {
    const values = asNumbers(node.props.values).slice(-width);
    if (values.length === 0) return labelLine(node, ctx);
    const [min, max] = range(values, node.props.min, node.props.max);
    // `size` is rows here: more than one draws a small filled area, as under a stat tile.
    const rows = typeof node.props.size === "number" && node.props.size > 1 ? Math.floor(node.props.size) : 1;
    const lines = rows > 1 ? columnLines(values, rows, min, max) : [sparkGlyphs(values, min, max)];
    return [...labelLine(node, ctx), ...lines.map((l) => paintTone(node.props.tone, l, "accent"))];
};

function sparkGlyphs(values: number[], min: number, max: number): string {
    const top = SPARK_GLYPHS.length - 1;
    return values.map((v) => SPARK_GLYPHS[Math.round(((Math.min(max, Math.max(min, v)) - min) / (max - min)) * top)]).join("");
}

// ---------------------------------------------------------------- Chart / Canvas

function plotRows(node: UiNode): number {
    const size = node.props.size;
    return typeof size === "number" && size > 0 ? Math.floor(size) : PLOT_ROWS;
}

function toneInk(tone: unknown, fallback: Parameters<typeof toneSlot>[1]): Ink {
    const slot = toneSlot(tone, fallback);
    return (s) => theme.fg(slot, s);
}

interface Series {
    values: number[];
    ink: Ink;
}

function chartSeries(node: UiNode): Series[] {
    const raw = node.props.series;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((s) => {
        const values = asNumbers((s as { values?: unknown })?.values);
        return values.length > 0 ? [{ values, ink: toneInk((s as { tone?: unknown }).tone, "accent") }] : [];
    });
}

const drawChart: Drawer = (node, width) => {
    const series = chartSeries(node);
    if (series.length === 0) return [];
    const [min, max] = range(series.flatMap((s) => s.values), node.props.min, node.props.max);
    const labels = [String(+max.toFixed(2)), String(+min.toFixed(2))];
    const axis = Math.max(...labels.map((l) => l.length));
    const rows = plotRows(node);
    const plotWidth = Math.max(1, width - axis - 1);
    const axisLine = (row: number) => {
        const label = row === 0 ? labels[0]! : row === rows - 1 ? labels[1]! : "";
        return theme.fg("dim", label.padStart(axis) + "┤");
    };
    // One series reads best as a filled area; several overlap, so they are lines.
    if (series.length === 1) {
        const area = columnLines(resample(series[0]!.values, plotWidth), rows, min, max);
        return area.map((line, row) => axisLine(row) + series[0]!.ink(line));
    }
    const canvas = new DotCanvas(plotWidth, rows, "braille");
    const yOf = (v: number) => (1 - (v - min) / (max - min)) * (canvas.dotsY - 1);
    for (const s of series) {
        const xOf = (i: number) => (s.values.length === 1 ? 0 : (i / (s.values.length - 1)) * (canvas.dotsX - 1));
        if (s.values.length === 1) canvas.set(0, yOf(s.values[0]!), s.ink);
        for (let i = 1; i < s.values.length; i++) {
            canvas.line(xOf(i - 1), yOf(s.values[i - 1]!), xOf(i), yOf(s.values[i]!), s.ink);
        }
    }
    return canvas.lines().map((line, row) => axisLine(row) + line);
};

function shapeInk(color: unknown): Ink {
    const hex = hexOf(color);
    return hex ? (s) => fgHex(hex, s) : (s) => theme.fg("accent", s);
}

type Shape = Record<string, unknown> & { kind?: string };

function drawShape(canvas: DotCanvas, shape: Shape): void {
    const n = (k: string) => asNumber(shape[k]) ?? 0;
    const ink = shapeInk(shape.color);
    if (shape.kind === "point") canvas.set(n("x"), n("y"), ink);
    else if (shape.kind === "line") canvas.line(n("x0"), n("y0"), n("x1"), n("y1"), ink);
    else if (shape.kind === "rect") canvas.rect(n("x"), n("y"), n("width"), n("height"), ink);
    else if (shape.kind === "circle") canvas.circle(n("x"), n("y"), n("radius"), ink);
}

const drawCanvas: Drawer = (node, width) => {
    const canvas = new DotCanvas(Math.max(1, width), plotRows(node), node.props.mode === "braille" ? "braille" : "blocks");
    const shapes = Array.isArray(node.props.shapes) ? node.props.shapes : [];
    for (const shape of shapes) if (shape && typeof shape === "object") drawShape(canvas, shape as Shape);
    return canvas.lines();
};

export const dataDrawers: Record<string, Drawer> = {
    Table: drawTable,
    Meter: drawMeter,
    Sparkline: drawSparkline,
    Chart: drawChart,
    Canvas: drawCanvas,
};
