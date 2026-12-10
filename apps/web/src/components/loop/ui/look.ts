/**
 * How the terminal's vocabulary reads in the app: tones become the app's own
 * colour tokens, numbered colours become CSS, and the terminal's cells and
 * rows become rem. A spec is written once for both surfaces, so every number
 * in it means "terminal cells" and is translated here, in one place.
 */

/** Text colour for each tone the catalog names. */
const TONE_TEXT: Record<string, string> = {
  default: "text-foreground",
  primary: "text-primary",
  success: "text-success",
  destructive: "text-destructive",
  muted: "text-muted-foreground",
  highlight: "text-warning",
  selected: "text-primary",
  code: "font-mono text-foreground",
  link: "text-info underline underline-offset-2",
  heading: "font-semibold text-foreground",
  border: "text-border",
  match: "text-warning",
};

export function toneText(tone: unknown, fallback = "default"): string {
  return TONE_TEXT[typeof tone === "string" ? tone : fallback] ?? TONE_TEXT[fallback]!;
}

/** A tone as a CSS colour, for SVG strokes and bar fills. */
export function toneColor(tone: unknown, fallback = "primary"): string {
  const name = typeof tone === "string" && tone !== "default" ? tone : fallback;
  const token: Record<string, string> = {
    primary: "--primary",
    selected: "--primary",
    success: "--success",
    destructive: "--destructive",
    highlight: "--warning",
    match: "--warning",
    link: "--info",
    muted: "--muted-foreground",
    border: "--border",
  };
  return `var(${token[name] ?? "--foreground"})`;
}

/** The 16 base colours of the terminal palette, for numbered colours under 16. */
const ANSI_BASE = [
  "#000000", "#cd3131", "#0dbc79", "#e5e510", "#2472c8", "#bc3fbc", "#11a8cd", "#e5e5e5",
  "#666666", "#f14c4c", "#23d18b", "#f5f543", "#3b8eea", "#d670d6", "#29b8db", "#ffffff",
];

/**
 * A catalog colour (a CSS colour string, or a 256-colour palette number) as
 * CSS; undefined for "default" or anything unreadable.
 */
export function cssColor(value: unknown): string | undefined {
  if (typeof value === "string") return value === "default" || value === "" ? undefined : value;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255) {
    return undefined;
  }
  if (value < 16) return ANSI_BASE[value];
  if (value >= 232) {
    const level = 8 + (value - 232) * 10;
    return `rgb(${level} ${level} ${level})`;
  }
  const cube = value - 16;
  const step = (n: number) => (n === 0 ? 0 : 55 + n * 40);
  return `rgb(${step(Math.floor(cube / 36))} ${step(Math.floor(cube / 6) % 6)} ${step(cube % 6)})`;
}

/** One terminal row or column of spacing, in rem — a gap of 1 is one line's breathing room. */
const CELL_REM = 0.5;

/** A spec's `gap`/`padding` (terminal cells) as CSS. */
export function cells(value: unknown): string | undefined {
  return typeof value === "number" && value > 0 ? `${value * CELL_REM}rem` : undefined;
}

/** The height of one terminal row, in px, for charts and scroll areas sized in rows. */
export const ROW_PX = 18;

/** A `size` prop (rows) as px, or the fallback when it is missing. */
export function rowsPx(size: unknown, fallbackRows: number): number {
  const rows = typeof size === "number" && size > 0 ? size : fallbackRows;
  return Math.round(rows * ROW_PX);
}

export function asNumbers(value: unknown): number[] {
  return Array.isArray(value) ? value.filter((v): v is number => typeof v === "number" && Number.isFinite(v)) : [];
}

export interface UiItem {
  readonly value: string;
  readonly label: string;
}

export function asItems(value: unknown): UiItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const item = raw as Record<string, unknown>;
    const val = typeof item.value === "string" ? item.value : String(item.value ?? "");
    return [{ value: val, label: typeof item.label === "string" ? item.label : val }];
  });
}

export function asText(value: unknown): string {
  return typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
}
