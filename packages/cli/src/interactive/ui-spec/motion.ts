/**
 * Plays a `ui` spec's `animate` block in the terminal: on a timer, every
 * animated path gets its value for "now" (core `tools/ui/animate.ts`), and the
 * session's change notification redraws the row.
 *
 * The terminal cannot tell whether a row is still on screen — and a row that
 * has scrolled into the terminal's history can never be redrawn anyway — so
 * motion here is bounded: it runs at most TERMINAL_FPS, and stops for good
 * after MOTION_BUDGET_MS, on the frame it reached. A spec whose tracks all
 * play once stops as soon as they have played.
 */
import { animationSettled, animationValues, frameIntervalMs, type UiAnimation } from "@notshekhar/loop-core";

/** A terminal redraw per frame is a full row repaint; ten a second reads as motion and stays cheap. */
const TERMINAL_FPS = 10;
/** Long enough to watch a demo through; short enough that a forgotten spinner does not tick all day. */
export const MOTION_BUDGET_MS = 60_000;

type Apply = (values: ReadonlyArray<readonly [path: string, value: unknown]>) => void;

export class UiMotion {
    private timer: ReturnType<typeof setInterval> | null = null;
    private startedAt = 0;

    constructor(
        private readonly animation: UiAnimation,
        private readonly apply: Apply,
        private readonly now: () => number = Date.now,
    ) {}

    start(): void {
        this.startedAt = this.now();
        if (!this.frame()) return;
        const interval = Math.max(frameIntervalMs(this.animation), Math.round(1000 / TERMINAL_FPS));
        this.timer = setInterval(() => this.tick(), interval);
        // A UI must never be what keeps the process alive.
        this.timer.unref?.();
    }

    stop(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
    }

    get running(): boolean {
        return this.timer !== null;
    }

    /** One frame; public so a test can drive the clock. */
    tick(): void {
        if (!this.frame()) this.stop();
    }

    /** Apply this moment's values; false once nothing should move again. */
    private frame(): boolean {
        const elapsed = this.now() - this.startedAt;
        this.apply(animationValues(this.animation, elapsed));
        return elapsed < MOTION_BUDGET_MS && !animationSettled(this.animation, elapsed);
    }
}
