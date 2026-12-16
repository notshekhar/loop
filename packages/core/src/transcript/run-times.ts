/**
 * When each thought and call of a run of work happened, so a run's header can
 * say "Working for 12s" / "Worked for 18s" — in the terminal, the desktop app
 * and the phone alike.
 *
 * A run is everything the model did between two things it said. Its time runs
 * from its first entry's start to its last entry's end, and its first entry
 * starts at the last thing that BROKE the run before it — the prompt that was
 * sent, or the last words of the answer before it — so the time includes the
 * model getting going, not just the calls it made.
 *
 * Runtime-import-free like the rest of transcript/.
 */

import { isToolPart, type EntryClock, type TranscriptPart } from "./types";

export type { EntryClock };

/**
 * Where a new thought or call starts its run's clock. Following another
 * thought or call it continues that run and starts at its own time, `at`;
 * otherwise it OPENS a run, which starts at the break before it — the
 * answer text last written in this reply, or the prompt (`promptAt`).
 */
export function runEntryStart(parts: readonly TranscriptPart[], promptAt: number | undefined, at: number): number {
    for (let i = parts.length - 1; i >= 0; i--) {
        const part = parts[i]!;
        if (part.type === "reasoning" || isToolPart(part)) return at;
        // A blank answer (a bare "\n" before a call) says nothing and breaks nothing.
        if (part.type === "text" && part.text.trim() === "") continue;
        if (part.type === "text") return part.writtenAt ?? at;
        return at;
    }
    return promptAt ?? at;
}

/**
 * How long a run took: earliest start to latest end, or to `now` while it is
 * still working. Undefined when the times needed were never recorded — and a
 * zero-length run is one whose times were never told apart, so it is
 * undefined too rather than "0s".
 */
export function runElapsedMs(clocks: readonly EntryClock[], working: boolean, now: number): number | undefined {
    let start: number | undefined;
    let end: number | undefined;
    for (const c of clocks) {
        if (c.start !== undefined) start = start === undefined ? c.start : Math.min(start, c.start);
        if (c.end !== undefined) end = end === undefined ? c.end : Math.max(end, c.end);
    }
    if (start === undefined) return undefined;
    const stop = working ? now : end;
    if (stop === undefined || stop <= start) return undefined;
    return stop - start;
}

/** A saved step's wall clock, as the session stores it (core types.ts StepTiming). */
export interface StoredStepTiming {
    readonly startedAt: number;
    readonly modelEndedAt: number;
    readonly endedAt: number;
    readonly tools?: ReadonlyArray<{ readonly toolCallId: string; readonly startedAt: number; readonly endedAt?: number }>;
}

/** The stored shape of an assistant message the replay reads. */
export interface TimedStep {
    readonly ts?: number;
    readonly timing?: StoredStepTiming;
    readonly reasoningMs?: readonly number[];
}

/**
 * One saved assistant step's times, handed out in the order replay meets its
 * parts. Two sources, best first:
 *   - the step's own `timing` (recorded since v0.19.26): when the request
 *     went out, and when each tool started and ended;
 *   - the time every row was written (`ts`). A step is written the moment it
 *     finishes, so the previous row's time is when this step began, and its
 *     own time is when it — and its tools — were done.
 * Nothing is guessed beyond those.
 */
export class StepTimes {
    private readonly start: number;
    private readonly end: number;
    /** Where the next thought begins: thoughts run back to back from the step's start. */
    private thoughtCursor: number;
    private readonly reasoningMs: number[];

    constructor(
        private readonly step: TimedStep,
        previousRowTs: number | undefined,
    ) {
        this.end = step.ts ?? 0;
        this.start = step.timing?.startedAt ?? previousRowTs ?? this.end;
        this.thoughtCursor = this.start;
        this.reasoningMs = [...(step.reasoningMs ?? [])];
    }

    /** The next thought: its stored duration (for "Thought for 2s") and when it ran. */
    nextThought(): { durationMs: number | undefined; at: { start: number; end: number } } {
        const durationMs = this.reasoningMs.shift();
        const start = this.thoughtCursor;
        const end = durationMs !== undefined ? start + durationMs : this.modelEnd();
        this.thoughtCursor = end;
        return { durationMs, at: { start, end } };
    }

    /** When the answer text was done — the first tool started after it, or the model stopped. */
    textAt(): number {
        return this.step.timing?.tools?.[0]?.startedAt ?? this.modelEnd();
    }

    toolStart(toolCallId: string): number {
        return this.toolTiming(toolCallId)?.startedAt ?? this.start;
    }

    /** A tool's recorded end, if the step recorded one. */
    toolEnd(toolCallId: string): number | undefined {
        return this.toolTiming(toolCallId)?.endedAt;
    }

    private modelEnd(): number {
        return this.step.timing?.modelEndedAt ?? this.end;
    }

    private toolTiming(toolCallId: string) {
        return this.step.timing?.tools?.find((t) => t.toolCallId === toolCallId);
    }
}

/** A branch's step times in order; tool ends carry across to the result row after their step. */
export class ReplayTimes {
    private previousRowTs: number | undefined;
    private readonly toolEnds = new Map<string, number>();

    /** An assistant step, read from where the previous row left off. */
    step(step: TimedStep, toolCallIds: readonly string[]): StepTimes {
        const times = new StepTimes(step, this.previousRowTs);
        for (const id of toolCallIds) {
            const end = times.toolEnd(id);
            if (end !== undefined) this.toolEnds.set(id, end);
        }
        return times;
    }

    /** A tool's end: its recorded one, else when its result row was written. */
    toolEnd(toolCallId: string, resultRowTs: number): number {
        const end = this.toolEnds.get(toolCallId) ?? resultRowTs;
        this.toolEnds.delete(toolCallId);
        return end;
    }

    /** Every message row moves the clock on. */
    noteRow(ts: number): void {
        this.previousRowTs = ts;
    }
}
