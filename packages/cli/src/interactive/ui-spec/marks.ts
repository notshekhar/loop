/**
 * Invisible tags that say where each clickable widget was drawn.
 *
 * A UI is drawn as plain lines, nested through stacks, borders and rows, so
 * by the end nothing knows which cell belongs to which widget. Each clickable
 * widget's first line carries an APC sequence (`ESC _ … ESC \`) naming it and
 * its size: zero columns wide to loop's width functions, carried through every
 * pad, cut and join, and read back from the final lines to hit-test a click.
 * They are stripped before anything reaches the terminal.
 */
import { visibleWidth } from "@notshekhar/loop-tui";

const OPEN = "\x1b_lui:";
const CLOSE = "\x1b\\";
const MARK = /\x1b_lui:([^\x1b]*)\x1b\\/g;

/** Where a clickable widget sits in a block of drawn lines. */
export interface WidgetMark {
    id: string;
    line: number;
    col: number;
    width: number;
    height: number;
}

export function markLine(line: string, id: string, width: number, height: number): string {
    return `${OPEN}${id}:${width}:${height}${CLOSE}${line}`;
}

export function stripMarks(line: string): string {
    return line.includes(OPEN) ? line.replace(MARK, "") : line;
}

function parseMark(body: string): { id: string; width: number; height: number } | null {
    const parts = body.split(":");
    if (parts.length < 3) return null;
    const height = Number(parts.pop());
    const width = Number(parts.pop());
    return Number.isFinite(width) && Number.isFinite(height) ? { id: parts.join(":"), width, height } : null;
}

/** Every mark in `lines`, with its column measured on the line as printed. */
export function readMarks(lines: readonly string[]): WidgetMark[] {
    const marks: WidgetMark[] = [];
    lines.forEach((line, i) => {
        if (!line.includes(OPEN)) return;
        for (const match of line.matchAll(MARK)) {
            const parsed = parseMark(match[1]!);
            if (!parsed) continue;
            const col = visibleWidth(stripMarks(line.slice(0, match.index)));
            marks.push({ ...parsed, line: i, col });
        }
    });
    return marks;
}

/** The widget under a cell, and where in it: the innermost mark whose box holds the cell. */
export function hitTest(marks: readonly WidgetMark[], line: number, col: number): { mark: WidgetMark; dy: number; dx: number } | null {
    let best: WidgetMark | null = null;
    for (const m of marks) {
        const inside = line >= m.line && line < m.line + m.height && col >= m.col && col < m.col + m.width;
        if (inside && (!best || m.line > best.line || (m.line === best.line && m.col > best.col))) best = m;
    }
    return best ? { mark: best, dy: line - best.line, dx: col - best.col } : null;
}
