/**
 * Wall-clock times for the entries a run of work is made of, so its header can
 * say "Working for 12s" / "Worked for 18s".
 *
 * A run's time is its first entry's start to its last entry's end. The first
 * entry of a run starts at the last thing that BROKE the run before it — the
 * prompt that was sent, or the last words of the answer before it — so the
 * time includes the model getting going, not just the calls it made.
 *
 * Live turns stamp entries as they happen. A replayed session passes the
 * times it stored (core transcript/run-times.ts); a time it never stored stays
 * unset, and a header with no time says only "Worked".
 */

import type { EntryClock } from "@notshekhar/loop-core";

export class RunClock {
    /** When the last run-breaking entry (prompt, answer text) happened. */
    private lastBreakAt: number | undefined;
    /** A live thought still streaming — closed by whatever comes next. */
    private openThought: EntryClock | null = null;
    private tools = new Map<string, EntryClock>();

    /** A prompt or the answer's text: the next run starts from here. */
    noteBreak(at: number): void {
        this.closeThought(at);
        this.lastBreakAt = at;
    }

    /** A thought. Live (no `end`) it stays open until something follows it. */
    startThought(firstInRun: boolean, at: { start: number; end?: number }): EntryClock {
        this.closeThought(at.start);
        const clock = { start: this.runStart(firstInRun, at.start), end: at.end };
        if (at.end === undefined) this.openThought = clock;
        return clock;
    }

    startTool(toolCallId: string, firstInRun: boolean, at: number): EntryClock {
        this.closeThought(at);
        const clock: EntryClock = { start: this.runStart(firstInRun, at) };
        this.tools.set(toolCallId, clock);
        return clock;
    }

    endTool(toolCallId: string, at: number): void {
        const clock = this.tools.get(toolCallId);
        if (!clock) return;
        clock.end = at;
        this.tools.delete(toolCallId);
    }

    /** The stream moved on (a step ended): a thought still open is over. */
    closeThought(at: number): void {
        if (this.openThought) this.openThought.end ??= at;
        this.openThought = null;
    }

    private runStart(firstInRun: boolean, at: number): number {
        return firstInRun && this.lastBreakAt !== undefined ? this.lastBreakAt : at;
    }
}
