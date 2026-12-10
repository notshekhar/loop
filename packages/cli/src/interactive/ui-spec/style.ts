/**
 * How a json-render spec's styling words map onto loop's theme, plus the
 * line helpers every drawer shares. A spec says `tone: "success"`; the theme
 * decides what green that is, so a UI looks native in every loop theme.
 */
import { truncateToWidth, visibleWidth } from "@notshekhar/loop-tui";
import chalk from "chalk";
import { bgHex, fgHex, theme, type ThemeColor } from "../ui/theme";

/** json-render tone → loop theme slot. `selected` is a background, handled in {@link paintTone}. */
const TONE_SLOT: Record<string, ThemeColor> = {
    default: "text",
    primary: "accent",
    success: "success",
    destructive: "error",
    muted: "muted",
    highlight: "warning",
    selected: "text",
    code: "mdCode",
    link: "mdLink",
    heading: "mdHeading",
    border: "border",
    match: "warning",
};

export function toneSlot(tone: unknown, fallback: ThemeColor = "text"): ThemeColor {
    return (typeof tone === "string" && TONE_SLOT[tone]) || fallback;
}

/** Paint text in a tone; `heading` is bold too, `selected` sits on the selection background. */
export function paintTone(tone: unknown, text: string, fallback: ThemeColor = "text"): string {
    const painted = theme.fg(toneSlot(tone, fallback), text);
    if (tone === "heading") return theme.bold(painted);
    if (tone === "selected") return theme.bg("selectedBg", painted);
    return painted;
}

/** A spec colour: `#rrggbb` or a 0xRRGGBB number. Anything else (incl. "default") is no colour. */
export function hexOf(color: unknown): string | null {
    if (typeof color === "number" && Number.isFinite(color)) {
        return `#${Math.max(0, Math.min(0xffffff, Math.floor(color))).toString(16).padStart(6, "0")}`;
    }
    return typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color) ? color : null;
}

/** Text props (bold, italic, fg, bg, …) on top of the tone. */
export function styleText(props: Record<string, unknown>, text: string): string {
    let out = paintTone(props.tone, text);
    const fg = hexOf(props.fg);
    if (fg) out = fgHex(fg, out);
    const bg = hexOf(props.bg);
    if (bg) out = bgHex(bg, out);
    if (props.bold === true) out = chalk.bold(out);
    if (props.dim === true) out = chalk.dim(out);
    if (props.italic === true) out = chalk.italic(out);
    if (props.underline === true) out = chalk.underline(out);
    if (props.strikethrough === true) out = chalk.strikethrough(out);
    return out;
}

/** Cut or pad a line to exactly `width` columns, so side-by-side columns line up. */
export function fitTo(line: string, width: number): string {
    if (width <= 0) return "";
    const w = visibleWidth(line);
    if (w > width) return truncateToWidth(line, width, "…");
    return line + " ".repeat(width - w);
}

export function asString(value: unknown): string {
    return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

export function asNumber(value: unknown): number | undefined {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function asNumbers(value: unknown): number[] {
    return Array.isArray(value) ? value.filter((v): v is number => typeof v === "number" && Number.isFinite(v)) : [];
}

export interface UiItem {
    value: string;
    label: string;
}

export function asItems(value: unknown): UiItem[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((v) =>
        v && typeof v === "object" && typeof (v as UiItem).value === "string"
            ? [{ value: (v as UiItem).value, label: asString((v as UiItem).label) || (v as UiItem).value }]
            : [],
    );
}

/** Box-drawing glyphs per json-render border name. */
const BORDERS = {
    rounded: { tl: "╭", tr: "╮", bl: "╰", br: "╯", h: "─", v: "│" },
    single: { tl: "┌", tr: "┐", bl: "└", br: "┘", h: "─", v: "│" },
    double: { tl: "╔", tr: "╗", bl: "╚", br: "╝", h: "═", v: "║" },
    heavy: { tl: "┏", tr: "┓", bl: "┗", br: "┛", h: "━", v: "┃" },
} as const;

export type BorderName = keyof typeof BORDERS;

export function borderName(value: unknown): BorderName | null {
    return typeof value === "string" && value in BORDERS ? (value as BorderName) : null;
}

/**
 * Wrap content lines in a border with an optional title in the top edge.
 * `inner` is the content width; the box is `inner + 2` wide.
 */
export function boxLines(lines: string[], inner: number, border: BorderName, title: string, slot: ThemeColor = "border"): string[] {
    const g = BORDERS[border];
    const paint = (s: string) => theme.fg(slot, s);
    const label = title ? ` ${truncateToWidth(title, Math.max(0, inner - 3), "…")} ` : "";
    const topRun = Math.max(0, inner - visibleWidth(label) - 1);
    const top = label
        ? paint(g.tl + g.h) + theme.bold(theme.fg("mdHeading", label)) + paint(g.h.repeat(topRun) + g.tr)
        : paint(g.tl + g.h.repeat(inner) + g.tr);
    const body = lines.map((l) => paint(g.v) + fitTo(l, inner) + paint(g.v));
    return [top, ...body, paint(g.bl + g.h.repeat(inner) + g.br)];
}
