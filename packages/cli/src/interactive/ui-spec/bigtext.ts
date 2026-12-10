/**
 * Big block digits for stat tiles: a Text given `size` ≥ 3 rows draws its
 * numbers three rows tall, the way a dashboard shows a headline figure.
 * `size` is the rows an element takes in json-render's layout anyway, so this
 * needs nothing outside the catalog. Characters without a glyph (units, %)
 * sit on the bottom row at normal size.
 */
import { visibleWidth } from "@notshekhar/loop-tui";

const GLYPHS: Record<string, [string, string, string]> = {
    "0": ["█▀█", "█ █", "▀▀▀"],
    "1": ["▀█ ", " █ ", "▀▀▀"],
    "2": ["▀▀█", "█▀▀", "▀▀▀"],
    "3": ["▀▀█", " ▀█", "▀▀▀"],
    "4": ["█ █", "▀▀█", "  ▀"],
    "5": ["█▀▀", "▀▀█", "▀▀▀"],
    "6": ["█▀▀", "█▀█", "▀▀▀"],
    "7": ["▀▀█", "  █", "  ▀"],
    "8": ["█▀█", "█▀█", "▀▀▀"],
    "9": ["█▀█", "▀▀█", "▀▀▀"],
    ".": [" ", " ", "▀"],
    ",": [" ", " ", "▄"],
    ":": [" ", "▀", "▀"],
    "-": ["  ", "▀▀", "  "],
    "+": [" ▄ ", "▀█▀", "   "],
    " ": [" ", " ", " "],
};

export const BIG_TEXT_ROWS = 3;

/** Whether `text` is worth drawing big: it has digits, and is short enough to be a figure. */
export function isBigFigure(text: string): boolean {
    return /\d/.test(text) && text.length <= 16 && !text.includes("\n");
}

/** Three rows of block digits; other characters stay small on the bottom row. Cut to `width`. */
export function bigTextLines(text: string, width: number): string[] {
    const rows = ["", "", ""];
    for (const ch of text) {
        const glyph = GLYPHS[ch];
        const cells = glyph ?? [" ".repeat(visibleWidth(ch)), " ".repeat(visibleWidth(ch)), ch];
        // One column between big glyphs, none after a small one.
        const gap = glyph && ch !== " " ? " " : "";
        rows.forEach((_, i) => (rows[i] += cells[i] + gap));
    }
    return rows.map((r) => (visibleWidth(r) > width ? r.slice(0, width) : r).trimEnd());
}
