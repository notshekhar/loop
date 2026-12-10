/**
 * Typing into a text field the user clicked. This is the only time a UI
 * takes the keyboard, and it gives it straight back: Esc, Enter in an Input,
 * or a click anywhere else returns it to the prompt.
 */
import { decodeKittyPrintable, matchesKey } from "@notshekhar/loop-tui";
import type { UiNode } from "@notshekhar/loop-core";
import { isDown, isEnd, isEnter, isEsc, isHome, isLeft, isPrintableChar, isRight, isUp } from "../keys";
import { asString } from "./style";
import { valueOf, type WidgetState } from "./types";
import { emit, writeValue, type UiEnv } from "./write";

/** `release`: the keyboard goes back to the prompt. */
export type TypingResult = "used" | "release";

const isBackspace = (d: string) => d === "\x7f" || d === "\b" || matchesKey(d, "backspace");
const isDelete = (d: string) => d === "\x1b[3~" || matchesKey(d, "delete");
const isShiftEnter = (d: string) => matchesKey(d, "shift+enter") || d === "\x1b\r";

/** Typed text in `data`, or undefined for a control key. */
function typed(data: string): string | undefined {
    return decodeKittyPrintable(data) ?? (isPrintableChar(data) && !data.startsWith("\x1b") ? data : undefined);
}

/** Caret moves and edits. Returns the new text, or null when the key was neither. */
function editText(text: string, w: WidgetState, data: string): string | null {
    const caret = Math.min(w.cursor, text.length);
    const insert = typed(data);
    if (insert !== undefined) {
        w.cursor = caret + insert.length;
        return text.slice(0, caret) + insert + text.slice(caret);
    }
    if (isBackspace(data)) {
        if (caret === 0) return text;
        w.cursor = caret - 1;
        return text.slice(0, caret - 1) + text.slice(caret);
    }
    if (isDelete(data)) return text.slice(0, caret) + text.slice(caret + 1);
    if (matchesKey(data, "ctrl+u")) {
        w.cursor = 0;
        return text.slice(caret);
    }
    if (isLeft(data)) w.cursor = Math.max(0, caret - 1);
    else if (isRight(data)) w.cursor = Math.min(text.length, caret + 1);
    else if (isHome(data) || matchesKey(data, "ctrl+a")) w.cursor = text.lastIndexOf("\n", caret - 1) + 1;
    else if (isEnd(data) || matchesKey(data, "ctrl+e")) {
        const lineEnd = text.indexOf("\n", caret);
        w.cursor = lineEnd === -1 ? text.length : lineEnd;
    } else return null;
    return text;
}

/** Move the caret one line up or down, keeping its column where the line allows. */
function caretLine(text: string, w: WidgetState, dir: -1 | 1): void {
    const caret = Math.min(w.cursor, text.length);
    const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
    const column = caret - lineStart;
    if (dir < 0) {
        if (lineStart === 0) return;
        const prevStart = text.lastIndexOf("\n", lineStart - 2) + 1;
        w.cursor = Math.min(prevStart + column, lineStart - 1);
        return;
    }
    const lineEnd = text.indexOf("\n", caret);
    if (lineEnd === -1) return;
    const nextEnd = text.indexOf("\n", lineEnd + 1);
    w.cursor = Math.min(lineEnd + 1 + column, nextEnd === -1 ? text.length : nextEnd);
}

function edit(node: UiNode, data: string, env: UiEnv): void {
    const text = asString(valueOf(node, env.ctx));
    const next = editText(text, env.ctx.widget(node.id), data);
    if (next !== null && next !== text) writeValue(node, next, env);
}

/** Put the caret after the text, where typing into a field you just clicked should start. */
export function placeCaret(node: UiNode, env: UiEnv): void {
    env.ctx.widget(node.id).cursor = asString(valueOf(node, env.ctx)).length;
}

export function typeInto(node: UiNode, data: string, env: UiEnv): TypingResult {
    if (isEsc(data)) return "release";
    const multiline = node.type === "Textarea";
    const submitOnEnter = !multiline || node.props.submitShortcut === "enter";
    if (isEnter(data) && submitOnEnter && !isShiftEnter(data)) {
        emit(node, "submit", env);
        return "release";
    }
    if (multiline && (isEnter(data) || isShiftEnter(data))) edit(node, "\n", env);
    else if (multiline && (isUp(data) || isDown(data))) {
        caretLine(asString(valueOf(node, env.ctx)), env.ctx.widget(node.id), isUp(data) ? -1 : 1);
    } else edit(node, data, env);
    return "used";
}
