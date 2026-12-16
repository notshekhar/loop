import { beforeEach, describe, expect, test } from "bun:test";
import type { TUI } from "@notshekhar/loop-tui";
import type { Entry } from "@notshekhar/loop-core";

process.env.COLORTERM = "truecolor";

import { initTheme } from "../src/interactive/ui/theme";
import { ChatHistory } from "../src/interactive/components/chat-history";
import { renderBranchEntries } from "../src/interactive/replay";

/**
 * A run of work — every thought and call between two things the model said —
 * as the transcript draws it: one `Worked for 18s · …` header, the step still
 * running under it, and everything back in order when it is opened.
 */

const tui = { requestRender() {}, terminal: { rows: 40, columns: 80 } } as unknown as TUI;
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m|\x1b\][^\x07]*\x07/g, "");
const W = 90;
const rows = (h: ChatHistory) => h.render(W).map(strip);
const text = (h: ChatHistory) => rows(h).join("\n");
const T = 1_790_000_000_000;

beforeEach(() => initTheme("night"));

/** A finished bash call that ran from `start` to `end`. */
function bash(h: ChatHistory, id: string, start: number, end: number): void {
    h.addToolCall("bash", id, { command: `echo ${id}` }, start);
    h.addToolResult(id, id, false, end);
}

describe("a run of work", () => {
    test("a blank answer before the first call still gets the run its header", () => {
        // The bug: models that send "\n" before every call put the header on
        // that blank answer, which draws nothing — the whole run vanished.
        const h = new ChatHistory(tui, "/repo");
        h.addUser("look", T);
        h.appendAssistantDelta("\n", "p", "m", T + 100);
        bash(h, "a", T + 200, T + 1000);
        h.appendAssistantDelta("\n", "p", "m", T + 1100);
        bash(h, "b", T + 1200, T + 3000);
        h.appendAssistantDelta("Done.", "p", "m", T + 3100);
        h.finishAssistant();

        const out = text(h);
        expect(out).toContain("◈ Worked for 3s · 2 commands");
        expect(out).not.toContain("◆ bash");
        expect(out).toContain("Done.");
    });

    test("thoughts join the calls around them, in the order they happened", () => {
        const h = new ChatHistory(tui, "/repo");
        h.addUser("look", T);
        h.appendAssistantThinking("first I list", "p", "m", 100, { start: T + 10, end: T + 110 });
        bash(h, "a", T + 200, T + 500);
        h.appendAssistantThinking("then I read", "p", "m", 100, { start: T + 600, end: T + 700 });
        h.addToolCall("read", "r", { path: "/repo/x.ts" }, T + 800);
        h.addToolResult("r", "x", false, T + 2000);
        h.appendAssistantDelta("Answer.", "p", "m", T + 2100);
        h.finishAssistant();

        expect(text(h)).toContain("Worked for 2s · 2 thoughts, 1 command, 1 file");

        // Opened, everything comes back in its original order.
        h.selectLast();
        h.moveSelection(-1);
        h.setSelectedExpanded(true);
        const out = rows(h);
        const order = ["Thought for", "bash echo a", "Thought for", "read x.ts"].map((needle, i, all) =>
            out.findIndex((l, at) => l.includes(needle) && at > (i > 0 ? out.findIndex((x) => x.includes(all[i - 1]!)) : -1)),
        );
        expect(order.every((n) => n > 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    test("a thought on its own keeps its own row", () => {
        const h = new ChatHistory(tui, "/repo");
        h.addUser("hi", T);
        h.appendAssistantThinking("just chatting", "p", "m", 300, { start: T, end: T + 300 });
        h.appendAssistantDelta("Hello.", "p", "m", T + 400);
        h.finishAssistant();
        expect(text(h)).toContain("◆ Thought for 0.3s");
        expect(text(h)).not.toContain("◈");
    });

    test("text the model says ends one run and starts the next", () => {
        const h = new ChatHistory(tui, "/repo");
        h.addUser("look", T);
        bash(h, "a", T + 100, T + 1000);
        h.appendAssistantDelta("Found it, reading more.", "p", "m", T + 1100);
        bash(h, "b", T + 1200, T + 2200);
        h.appendAssistantDelta("Done.", "p", "m", T + 2300);
        h.finishAssistant();
        expect(rows(h).filter((l) => l.includes("◈ Worked"))).toHaveLength(2);
    });
});

describe("while the turn is running", () => {
    test("the run reads Working until the turn ends, then Worked", () => {
        const h = new ChatHistory(tui, "/repo");
        h.addUser("look");
        h.ensureAssistant("p", "m");
        h.beginTurn();
        h.addToolCall("read", "r", { path: "/repo/x.ts" });
        h.addToolResult("r", "x");
        // Between two steps nothing is running, but the turn is: still working.
        expect(text(h)).toContain("◈ Working");
        h.finishAssistant();
        h.endTurn();
        expect(text(h)).toContain("◈ Worked");
        expect(text(h)).not.toContain("Working");
    });

    test("the call being worked on shows under the header", () => {
        const h = new ChatHistory(tui, "/repo");
        h.addUser("look");
        h.beginTurn();
        h.addToolCall("read", "r", { path: "/repo/x.ts" });
        h.addToolResult("r", "x");
        h.addToolCall("bash", "b", { command: "bun test" });
        const out = rows(h);
        const header = out.findIndex((l) => l.includes("◈ Working"));
        expect(out[header]).toContain("1 file, 1 command");
        expect(out[header + 1]).toContain("◆ bash bun test");
    });
});

describe("opening and closing a run", () => {
    function workedRun(): ChatHistory {
        const h = new ChatHistory(tui, "/repo");
        h.addUser("look", T);
        h.appendAssistantThinking("plan the listing", "p", "m", 100, { start: T, end: T + 100 });
        bash(h, "a", T + 200, T + 500);
        bash(h, "b", T + 600, T + 900);
        h.appendAssistantDelta("Answer.", "p", "m", T + 1000);
        h.finishAssistant();
        h.selectLast();
        h.moveSelection(-1); // the run's header
        return h;
    }

    test("opening the first thought keeps the header above it", () => {
        const h = workedRun();
        h.setSelectedExpanded(true); // open the run
        h.setSelectedExpanded(true); // open its first thought
        const out = rows(h);
        const header = out.findIndex((l) => l.includes("Worked for"));
        const thoughtBody = out.findIndex((l) => l.includes("plan the listing"));
        expect(header).toBeGreaterThan(-1);
        expect(thoughtBody).toBeGreaterThan(header);
        // Opening an entry does not change what the header says the run did.
        expect(out[header]).toContain("1 thought, 2 commands");
    });

    test("closing the run closes what was opened inside it", () => {
        const h = workedRun();
        h.setSelectedExpanded(true);
        h.setSelectedExpanded(true);
        h.setSelectedExpanded(false); // fold the thought
        h.setSelectedExpanded(false); // close the run
        const out = text(h);
        expect(out).toContain("› Worked");
        expect(out).not.toContain("plan the listing");
        expect(out).not.toContain("◆ bash");
    });

    test("no blank row between an open header and its first entry", () => {
        const h = workedRun();
        h.setSelectedExpanded(true);
        const out = rows(h);
        const header = out.findIndex((l) => l.includes("⌄ Worked"));
        expect(out[header + 1]).toContain("Thought for");
    });

    test("the selection never lands on a blank answer", () => {
        const h = new ChatHistory(tui, "/repo");
        h.addUser("look", T);
        h.appendAssistantDelta("\n", "p", "m", T + 100);
        bash(h, "a", T + 200, T + 1000);
        h.appendAssistantDelta("Done.", "p", "m", T + 1100);
        h.finishAssistant();
        h.selectLast();
        h.moveSelection(-1);
        expect(text(h)).toContain("› Worked");
    });
});

describe("a resumed session's runs keep their time", () => {
    const user = (ts: number): Entry => ({ type: "message", role: "user", content: "look", ts });
    const step = (ts: number, extra: Record<string, unknown> = {}): Entry =>
        ({
            type: "message",
            role: "assistant",
            ts,
            content: [
                { type: "reasoning", text: "thinking it over" },
                { type: "tool-call", toolCallId: "c1", toolName: "bash", input: { command: "ls" } },
            ],
            ...extra,
        }) as Entry;
    const result = (ts: number): Entry => ({
        type: "message",
        role: "tool",
        ts,
        content: [{ type: "tool-result", toolCallId: "c1", toolName: "bash", output: { type: "text", value: "x" } }],
    });
    const answer = (ts: number): Entry => ({
        type: "message",
        role: "assistant",
        ts,
        content: [{ type: "text", text: "Answer." }],
    });
    const replay = (path: Entry[]): string => {
        const h = new ChatHistory(tui, "/repo");
        renderBranchEntries(path, "s-replay", h, "p/m");
        return text(h);
    };

    test("step timing gives the run its exact time", () => {
        const timing = {
            startedAt: T + 100,
            modelEndedAt: T + 900,
            endedAt: T + 4000,
            tools: [{ toolCallId: "c1", toolName: "bash", startedAt: T + 1000, endedAt: T + 4000 }],
        };
        expect(replay([user(T), step(T + 4000, { timing, reasoningMs: [500] }), result(T + 4000), answer(T + 6000)])).toContain(
            "Worked for 4s · 1 thought, 1 command",
        );
    });

    test("without step timing, the times rows were written give it", () => {
        expect(replay([user(T), step(T + 2000), result(T + 2000), answer(T + 3000)])).toContain("Worked for 2s");
    });

    test("with no times to tell apart, it says only Worked", () => {
        const out = replay([user(T), step(T), result(T), answer(T)]);
        expect(out).toContain("◈ Worked · 1 thought, 1 command");
    });
});
