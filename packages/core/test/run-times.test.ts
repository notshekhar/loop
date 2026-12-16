/**
 * The times a run of work is measured by — "Worked for 18s" in the terminal
 * and the desktop app — as the transcript carries them, live and replayed.
 */
import { describe, expect, test } from "bun:test";

import {
    applyEvent,
    emptyTranscript,
    fromEntries,
    runElapsedMs,
    type ToolPart,
    type Transcript,
    type TranscriptEvent,
    type TranscriptPart,
} from "../src/transcript";

const ev = (type: string, data?: unknown): TranscriptEvent => ({ type, data });

/** Apply each event at its own time. */
function stream(events: ReadonlyArray<readonly [number, TranscriptEvent]>): Transcript {
    let t = emptyTranscript();
    for (const [at, event] of events) t = applyEvent(t, event, at);
    return t;
}

const replyParts = (t: Transcript): TranscriptPart[] => t.messages.find((m) => m.role === "assistant")!.parts;
const clocks = (parts: readonly TranscriptPart[]) =>
    parts.flatMap((p) => (p.type === "reasoning" || p.type.startsWith("tool-") ? [(p as ToolPart).clock ?? {}] : []));

describe("runElapsedMs", () => {
    test("first start to last end", () => {
        expect(runElapsedMs([{ start: 100, end: 300 }, { start: 200, end: 900 }], false, 0)).toBe(800);
    });
    test("to now while it is still working", () => {
        expect(runElapsedMs([{ start: 100 }], true, 1100)).toBe(1000);
    });
    test("unknown when never recorded, or when the times cannot be told apart", () => {
        expect(runElapsedMs([{}], false, 0)).toBeUndefined();
        expect(runElapsedMs([{ start: 100 }], false, 0)).toBeUndefined();
        expect(runElapsedMs([{ start: 100, end: 100 }], false, 0)).toBeUndefined();
    });
});

describe("a live turn stamps its run", () => {
    test("the run starts at the prompt and ends with its last call", () => {
        const t = stream([
            [1000, ev("user-message", { id: "u1", text: "look", ts: 1000 })],
            [1000, ev("session-running", { running: true })],
            [1500, ev("reasoning-delta", "first I list")],
            [1800, ev("tool-input-start", { toolCallId: "c1", toolName: "bash" })],
            [1900, ev("tool-call", { toolCallId: "c1", toolName: "bash", input: { command: "ls" } })],
            [3000, ev("tool-result", { toolCallId: "c1", output: "a.ts" })],
            [3200, ev("text-delta", "Done.")],
        ]);
        const parts = replyParts(t);
        // The thought opens the run, so it starts at the prompt — the model
        // getting going counts — and ends where the call began.
        expect(clocks(parts)).toEqual([
            { start: 1000, end: 1800 },
            { start: 1800, end: 3000 },
        ]);
        expect(runElapsedMs(clocks(parts), false, 0)).toBe(2000);
    });

    test("a run after the answer's words starts where they were written", () => {
        const t = stream([
            [1000, ev("user-message", { id: "u1", text: "look", ts: 1000 })],
            [1000, ev("session-running", { running: true })],
            [1200, ev("text-delta", "Reading it.")],
            [1400, ev("tool-input-start", { toolCallId: "c1", toolName: "read" })],
            [2400, ev("tool-result", { toolCallId: "c1", output: "x" })],
        ]);
        expect(clocks(replyParts(t))).toEqual([{ start: 1200, end: 2400 }]);
    });

    test("a blank answer before a call does not restart the run", () => {
        // Some models send "\n" before every call; it says nothing.
        const t = stream([
            [1000, ev("user-message", { id: "u1", text: "look", ts: 1000 })],
            [1000, ev("session-running", { running: true })],
            [1300, ev("text-delta", "\n")],
            [1400, ev("tool-input-start", { toolCallId: "c1", toolName: "bash" })],
        ]);
        expect(clocks(replyParts(t))).toEqual([{ start: 1000 }]);
    });
});

describe("a saved session replays its run's times", () => {
    const user = { type: "message", role: "user", content: "look", ts: 1000 };
    const result = (ts: number) => ({
        type: "message",
        role: "tool",
        ts,
        content: [{ type: "tool-result", toolCallId: "c1", toolName: "bash", output: { type: "text", value: "x" } }],
    });
    const step = (ts: number, extra: Record<string, unknown> = {}) => ({
        type: "message",
        role: "assistant",
        ts,
        content: [
            { type: "reasoning", text: "thinking" },
            { type: "tool-call", toolCallId: "c1", toolName: "bash", input: { command: "ls" } },
        ],
        ...extra,
    });

    test("from the step's own timing", () => {
        const timing = {
            startedAt: 1100,
            modelEndedAt: 1900,
            endedAt: 5000,
            tools: [{ toolCallId: "c1", toolName: "bash", startedAt: 2000, endedAt: 5000 }],
        };
        const t = fromEntries([user, step(5000, { timing, reasoningMs: [400] }), result(5000)]);
        expect(clocks(replyParts(t))).toEqual([
            { start: 1000, end: 1500 },
            { start: 2000, end: 5000 },
        ]);
    });

    test("from when each row was written, when the step has no timing", () => {
        const t = fromEntries([user, step(3000), result(3000)]);
        expect(runElapsedMs(clocks(replyParts(t)), false, 0)).toBe(2000);
    });
});
