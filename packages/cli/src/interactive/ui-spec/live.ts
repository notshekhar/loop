/**
 * One UI living in a transcript row. Nothing about it is modal: it is drawn
 * like any other row, a click acts on the widget under it, and only a text
 * field the user clicked takes the keyboard — until Esc, Enter or a click
 * elsewhere. An `exit` action sends a message to the model and leaves the UI
 * as it is, still usable.
 */
import { visibleWidth, wrapTextWithAnsi } from "@notshekhar/loop-tui";
import {
    createUiSession,
    type UiAnimation,
    formatUiSubmission,
    resolveUiTree,
    type UiConfirmation,
    type UiNode,
    type UiSession,
    type UiSpec,
} from "@notshekhar/loop-core";
import { clickWidget, type ClickEnv } from "./click";
import { drawUi, widgetOf } from "./draw";
import { getUiHost } from "./host";
import { buttonFace } from "./inputs";
import { UiMotion } from "./motion";
import { markLine, type WidgetMark } from "./marks";
import { boxLines } from "./style";
import { placeCaret, typeInto } from "./typing";
import type { WidgetState } from "./types";
import type { UiEnv } from "./write";

/** Mark ids for the confirmation prompt's buttons — not element ids, so they can't collide with one. */
const CONFIRM_YES = "\u0000confirm-yes";
const CONFIRM_NO = "\u0000confirm-no";

function findNode(node: UiNode | null, id: string): UiNode | null {
    if (!node) return null;
    if (node.id === id) return node;
    for (const child of node.children) {
        const hit = findNode(child, id);
        if (hit) return hit;
    }
    return null;
}

export class LiveUi {
    private readonly session: UiSession;
    private readonly widgets = new Map<string, WidgetState>();
    private typingId: string | null = null;
    /** Last drawing, reused until something changes — the row re-renders every frame. */
    private drawn: { width: number; lines: string[] } | null = null;
    private motion: UiMotion | null = null;

    constructor(
        spec: UiSpec,
        private readonly title: string,
    ) {
        this.session = createUiSession(spec);
        this.session.subscribe(() => this.changed());
        this.session.onSubmit((submission) => getUiHost()?.submit(formatUiSubmission(this.title, submission)));
    }

    /** Start the spec's `animate` block; it stops by itself (motion.ts). */
    animate(animation: UiAnimation, now: () => number = Date.now): UiMotion {
        this.motion?.stop();
        this.motion = new UiMotion(animation, (values) => this.session.setValues(values), now);
        this.motion.start();
        return this.motion;
    }

    private changed(): void {
        this.drawn = null;
        getUiHost()?.requestRender();
    }

    private env(width: number): ClickEnv & UiEnv {
        return {
            session: this.session,
            ctx: { widget: (id) => widgetOf(this.widgets, id) },
            width,
            startTyping: (node) => this.startTyping(node),
        };
    }

    /** The UI's lines, with clickable widgets tagged (marks.ts) — the row strips the tags. */
    render(width: number): string[] {
        if (this.drawn?.width === width) return this.drawn.lines;
        const tree = resolveUiTree(this.session.spec, this.session.state);
        const body = tree ? drawUi(tree, width, { focusId: this.typingId, widgets: this.widgets, marks: true }) : [];
        const confirm = this.session.confirmation;
        const lines = confirm ? [...body, "", ...this.confirmLines(confirm, width)] : body;
        this.drawn = { width, lines };
        return lines;
    }

    private confirmLines(c: UiConfirmation, width: number): string[] {
        const yes = buttonFace(c.confirmLabel ?? "Confirm", c.variant === "danger" ? "destructive" : "primary");
        const no = buttonFace(c.cancelLabel ?? "Cancel", "muted");
        const inner = Math.max(10, Math.min(width - 2, 60));
        const gap = "  ";
        const buttons = ` ${markLine(yes, CONFIRM_YES, visibleWidth(yes), 1)}${gap}${markLine(no, CONFIRM_NO, visibleWidth(no), 1)}`;
        const body = [...wrapTextWithAnsi(c.message, inner - 2).map((l) => ` ${l}`), "", buttons];
        return boxLines(body, inner, "rounded", c.title, c.variant === "danger" ? "error" : "accent");
    }

    /** A click landed on one of this UI's marks. */
    click(mark: WidgetMark, dy: number, dx: number): void {
        const confirm = this.session.confirmation;
        if (mark.id === CONFIRM_YES) return confirm?.accept();
        if (mark.id === CONFIRM_NO) return confirm?.cancel();
        const tree = resolveUiTree(this.session.spec, this.session.state);
        const node = findNode(tree, mark.id);
        if (node?.type !== "Input" && node?.type !== "Textarea") this.stopTyping();
        if (node) clickWidget(node, dy, dx, this.env(mark.width));
        this.changed();
    }

    private startTyping(node: UiNode): void {
        this.typingId = node.id;
        placeCaret(node, this.env(0));
        getUiHost()?.claimKeyboard(this, `typing into ${String(node.props.label || "a field")} · Enter/Esc done`);
    }

    /** Give the keyboard back to the prompt. Safe to call when not typing. */
    stopTyping(): void {
        if (this.typingId === null) return;
        this.typingId = null;
        getUiHost()?.claimKeyboard(null);
        this.changed();
    }

    /** A key while this UI holds the keyboard. */
    typeKey(data: string): void {
        const tree = resolveUiTree(this.session.spec, this.session.state);
        const node = this.typingId ? findNode(tree, this.typingId) : null;
        if (!node || typeInto(node, data, this.env(0)) === "release") this.stopTyping();
        this.changed();
    }
}

