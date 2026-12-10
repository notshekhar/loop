/**
 * A dot canvas for Chart and Canvas. Braille packs 2×4 dots into a cell, so a
 * line chart gets four times the vertical resolution of block characters;
 * "blocks" mode packs 1×2 with half blocks for chunkier, solid shapes.
 */

/** Paints one cell's glyph in its colour. */
export type Ink = (text: string) => string;

export type DotMode = "braille" | "blocks";

/** Braille dot bits, indexed [row][column] within a cell (Unicode 2800 block). */
const BRAILLE_BITS = [
    [0x01, 0x08],
    [0x02, 0x10],
    [0x04, 0x20],
    [0x40, 0x80],
];

const BRAILLE_BASE = 0x2800;

export class DotCanvas {
    readonly dotsX: number;
    readonly dotsY: number;
    private readonly bits: Uint8Array;
    private readonly inks: (Ink | undefined)[];
    private readonly cellW: number;
    private readonly cellH: number;

    constructor(
        readonly columns: number,
        readonly rows: number,
        readonly mode: DotMode,
    ) {
        this.cellW = mode === "braille" ? 2 : 1;
        this.cellH = mode === "braille" ? 4 : 2;
        this.dotsX = columns * this.cellW;
        this.dotsY = rows * this.cellH;
        this.bits = new Uint8Array(columns * rows);
        this.inks = new Array(columns * rows);
    }

    set(x: number, y: number, ink: Ink): void {
        const px = Math.round(x);
        const py = Math.round(y);
        if (px < 0 || py < 0 || px >= this.dotsX || py >= this.dotsY) return;
        const cell = Math.floor(py / this.cellH) * this.columns + Math.floor(px / this.cellW);
        const sx = px % this.cellW;
        const sy = py % this.cellH;
        this.bits[cell]! |= this.mode === "braille" ? BRAILLE_BITS[sy]![sx]! : sy === 0 ? 1 : 2;
        this.inks[cell] = ink;
    }

    line(x0: number, y0: number, x1: number, y1: number, ink: Ink): void {
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            this.set(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, ink);
        }
    }

    rect(x: number, y: number, w: number, h: number, ink: Ink): void {
        this.line(x, y, x + w, y, ink);
        this.line(x + w, y, x + w, y + h, ink);
        this.line(x + w, y + h, x, y + h, ink);
        this.line(x, y + h, x, y, ink);
    }

    circle(cx: number, cy: number, r: number, ink: Ink): void {
        const steps = Math.max(8, Math.ceil(2 * Math.PI * r));
        for (let i = 0; i < steps; i++) {
            const a = (2 * Math.PI * i) / steps;
            this.set(cx + r * Math.cos(a), cy + r * Math.sin(a), ink);
        }
    }

    private glyph(bits: number): string {
        if (this.mode === "braille") return String.fromCharCode(BRAILLE_BASE + bits);
        return bits === 3 ? "█" : bits === 1 ? "▀" : "▄";
    }

    lines(): string[] {
        const out: string[] = [];
        for (let row = 0; row < this.rows; row++) {
            let line = "";
            for (let col = 0; col < this.columns; col++) {
                const cell = row * this.columns + col;
                const bits = this.bits[cell]!;
                line += bits === 0 ? " " : (this.inks[cell] ?? ((s: string) => s))(this.glyph(bits));
            }
            out.push(line);
        }
        return out;
    }
}

/** Eighth-block glyphs for the top cell of a filled column, from 1/8 to full. */
const EIGHTHS = "▁▂▃▄▅▆▇█";

/**
 * A filled column chart: one column per value, `rows` tall, each column's top
 * cell an eighth block so heights read finer than whole rows. Returns plain
 * glyph lines for the caller to colour.
 */
export function columnLines(values: readonly number[], rows: number, min: number, max: number): string[] {
    const eighths = values.map((v) => Math.round(((Math.min(max, Math.max(min, v)) - min) / (max - min)) * rows * 8));
    return Array.from({ length: rows }, (_, i) => {
        const floor = (rows - 1 - i) * 8;
        return eighths.map((e) => (e >= floor + 8 ? "█" : e > floor ? EIGHTHS[e - floor - 1]! : " ")).join("");
    });
}

/** `values` stretched or squeezed to exactly `count` samples, by linear interpolation. */
export function resample(values: readonly number[], count: number): number[] {
    if (values.length === 0 || count <= 0) return [];
    if (values.length === 1) return Array.from({ length: count }, () => values[0]!);
    return Array.from({ length: count }, (_, i) => {
        const at = (i / Math.max(1, count - 1)) * (values.length - 1);
        const lo = Math.floor(at);
        const hi = Math.min(values.length - 1, lo + 1);
        return values[lo]! + (values[hi]! - values[lo]!) * (at - lo);
    });
}
