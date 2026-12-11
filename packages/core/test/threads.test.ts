/**
 * The threads tool: one thread starts, messages and reads another, without a
 * team, and hears when the other has answered. Real turns against a scripted
 * model, and a host that runs them the way the TUI and the RPC server do.
 */
import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { MockLanguageModelV3 } from "ai/test";
import { useTempSessionDb } from "./helpers/temp-db";

useTempSessionDb();

// Delegating mocks, as in teams.test.ts: bun module mocks leak across files.
const settings: Record<string, unknown> = {};
const realSettings = await import("../src/settings");
const realGetSetting = realSettings.getSetting;
mock.module("../src/settings", () => ({
    ...realSettings,
    getSetting: (key: string) => (key in settings ? settings[key] : realGetSetting(key as never)),
}));
let currentModel: MockLanguageModelV3 | null = null;
const realProviders = await import("../src/providers");
const realGetModel = realProviders.getModel;
mock.module("../src/providers", () => ({
    ...realProviders,
    getModel: async (...args: Parameters<typeof realProviders.getModel>) => currentModel ?? realGetModel(...args),
}));

const teams = await import("../src/teams");
const threads = await import("../src/threads");
const { SessionManager } = await import("../src/sessions");
const { runTurn, CostTracker } = await import("../src/agent");

type Session = Awaited<ReturnType<InstanceType<typeof SessionManager>["create"]>>;
type ModelCall = Parameters<NonNullable<ConstructorParameters<typeof MockLanguageModelV3>[0]>["doStream"] & object>[0];
type StreamResult = { stream: ReadableStream<unknown> };
type ToolSet = Record<string, { execute: (input: unknown, opts: unknown) => Promise<string> }>;

const MODEL = "xai/grok-build-0.1";
const usage = {
    inputTokens: { total: 50, noCache: 50, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 5, text: 5, reasoning: 0 },
};
const stream = (parts: unknown[]): StreamResult => ({
    stream: new ReadableStream({
        start(controller) {
            for (const part of parts) controller.enqueue(part);
            controller.close();
        },
    }),
});
const callTool = (toolName: string, input: unknown): StreamResult =>
    stream([
        { type: "tool-call", toolCallId: `${toolName}-${Math.random()}`, toolName, input: JSON.stringify(input) },
        { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage },
    ]);
const say = (text: string): StreamResult =>
    stream([
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: text },
        { type: "text-end", id: "t" },
        { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage },
    ]);

const promptOf = (call: ModelCall): string => JSON.stringify(call.prompt);
const toolResultsOf = (call: ModelCall, name: string): string[] =>
    call.prompt.flatMap((m) =>
        m.role === "tool"
            ? m.content.filter((p) => "toolName" in p && p.toolName === name).map((p) => JSON.stringify(p))
            : [],
    );
/** A turn opened by another thread's message (its first user message is the mail). */
const isMessagedThread = (call: ModelCall): boolean =>
    JSON.stringify(call.prompt.find((m) => m.role === "user") ?? "").includes("<thread-message");

function script(fn: (call: ModelCall, text: string) => StreamResult | Promise<StreamResult>): void {
    currentModel = new MockLanguageModelV3({
        doStream: (async (call: ModelCall) => fn(call, promptOf(call))) as never,
    });
}

async function until(check: () => boolean, what: string, timeoutMs = 5000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (check()) return;
        await Bun.sleep(10);
    }
    throw new Error(`never: ${what}`);
}

let dir: string;
const manager = new SessionManager();
const owner = {};
const running = new Map<string, Promise<void>>();
let restoreRuntime = () => {};

/** What a host does: run the turn, then hand over what arrived while it ran. */
function runHosted(session: Session, input: string, team?: Parameters<typeof runTurn>[0]["team"]): Promise<void> {
    const turn = runTurn({
        session,
        modelId: MODEL,
        userInput: input,
        cwd: dir,
        tracker: new CostTracker(),
        emitter: new EventEmitter() as never,
        ...(team ? { team } : {}),
    })
        .catch(() => {})
        .finally(() => {
            running.delete(session.id);
            threads.wakeThreadWatcher(session.id);
        });
    running.set(session.id, turn);
    return turn;
}

const newSession = () => manager.create({ cwd: dir, provider: "xai", model: MODEL });
const allTurnsEnded = () => until(() => running.size === 0, "every turn ended");
const toolsOf = (session: Session) =>
    threads.createThreadsTool({ sessionId: session.id, cwd: dir, modelId: MODEL }) as unknown as ToolSet[string];

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "loop-threads-"));
    threads.resetThreadWatches();
    restoreRuntime = teams.setTeamRuntimeForTests(owner, {
        deliver: async (sessionId, input, team) => {
            void runHosted(await manager.open(sessionId), input, team);
        },
        isRunning: (sessionId) => running.has(sessionId),
        cancel: () => {},
    });
});

afterEach(() => {
    restoreRuntime();
    currentModel = null;
    running.clear();
    for (const key of Object.keys(settings)) delete settings[key];
});

describe("without a team", () => {
    test("a thread starts another, is woken when it answers, and reads the answer", async () => {
        const readResults: string[] = [];
        script((call, text) => {
            if (isMessagedThread(call)) return say("B-ANSWER: the build is green");
            if (text.includes("Thread update")) {
                const reads = toolResultsOf(call, "threads").filter((r) => r.includes("B-ANSWER"));
                if (reads.length === 0) {
                    const id = /Thread update: Thread \\"Checker\\" \(id (\w+)\)/.exec(text)![1];
                    return callTool("threads", { action: "read", id });
                }
                readResults.push(...reads);
                return say("noted");
            }
            if (toolResultsOf(call, "threads").length === 0) {
                return callTool("threads", { action: "start", title: "Checker", message: "is the build green?" });
            }
            return say("started it");
        });
        const lead = await newSession();
        await runHosted(lead, "ask a helper thread");
        await allTurnsEnded();

        expect(readResults.join()).toContain("B-ANSWER: the build is green");
        const helper = threads.findThreads({ limit: 10, exclude: lead.id })[0]!;
        expect(helper.title).toBe("Checker");
        // The helper's opening turn is mail from the lead, drawn as a card, not typed text.
        const opening = (await manager.open(helper.id))
            .entries()
            .find((e) => e.type === "message" && e.role === "user") as {
            team?: { teamId?: string; mail?: { from: { id: string } }[] };
        };
        expect(opening.team?.teamId).toBeUndefined();
        expect(opening.team?.mail?.[0]?.from.id).toBe(lead.id);
    });

    test("a busy sender hears about it on its next step, not in a new turn", async () => {
        const helper = await newSession();
        let lead: Session;
        let leadSawUpdate = false;
        let leadTurns = 0;
        script(async (call, text) => {
            if (isMessagedThread(call)) return say("done here");
            const results = toolResultsOf(call, "threads");
            if (results.length === 0) {
                leadTurns++;
                return callTool("threads", { action: "send", id: helper.id, message: "do the thing" });
            }
            if (results.length === 1) {
                // Still mid-turn while the helper finishes.
                await until(() => threads.hasThreadNotices(lead.id), "the helper answered");
                return callTool("threads", { action: "list" });
            }
            leadSawUpdate ||= text.includes("Thread update");
            return say("ok");
        });
        lead = await newSession();
        await runHosted(lead, "message the helper");
        await allTurnsEnded();

        expect(leadSawUpdate).toBe(true);
        expect(leadTurns).toBe(1);
    });

    test("a read returns only what is new since the last one", async () => {
        script((call) => (isMessagedThread(call) ? say("FIRST") : say("ok")));
        const lead = await newSession();
        const helper = await newSession();
        const tool = toolsOf(lead);
        await tool.execute({ action: "send", id: helper.id, message: "one" }, {});
        await allTurnsEnded();
        expect(await tool.execute({ action: "read", id: helper.id }, {})).toContain("FIRST");
        expect(await tool.execute({ action: "read", id: helper.id }, {})).toContain("No new reply");
    });

    test("only the thread whose message the turn carried is told", () => {
        // "a" is mid-turn, so its notice waits for its next step instead of waking it.
        running.set("a", new Promise(() => {}));
        threads.settleThreadTurn("helper", {
            aborted: false,
            failure: null,
            team: {
                kind: "mail",
                mail: [{ id: -1, from: { id: "a", title: "A" }, kind: "message", text: "x", ts: 0 }],
            },
        });
        expect(threads.takeThreadNotices("a")).toHaveLength(1);
        expect(threads.takeThreadNotices("b")).toHaveLength(0);
        // A turn the user typed, or team mail, tells nobody here.
        threads.settleThreadTurn("helper", { aborted: false, failure: null });
        threads.settleThreadTurn("helper", {
            aborted: false,
            failure: null,
            team: {
                kind: "mail",
                teamId: "t1",
                mail: [{ id: 1, from: { id: "a", title: "A" }, kind: "message", text: "x", ts: 0 }],
            },
        });
        expect(threads.hasThreadNotices("a")).toBe(false);
    });
});

describe("finding threads", () => {
    test("search matches what was said in a thread, and never lists the caller", async () => {
        script((call) => (isMessagedThread(call) ? say("we migrated the billing tables") : say("ok")));
        const lead = await newSession();
        const helper = await newSession();
        await toolsOf(lead).execute({ action: "send", id: helper.id, message: "status?" }, {});
        await allTurnsEnded();

        const found = await toolsOf(lead).execute({ action: "list", query: "billing tables" }, {});
        expect(found).toContain(helper.id);
        expect(found).not.toContain(lead.id);
        expect(await toolsOf(lead).execute({ action: "list", query: "no-such-words" }, {})).toContain("No thread");
    });

    test("send refuses an unknown id and the caller itself", async () => {
        const lead = await newSession();
        await expect(toolsOf(lead).execute({ action: "send", id: "nope", message: "x" }, {})).rejects.toThrow(
            "no thread",
        );
        await expect(toolsOf(lead).execute({ action: "send", id: lead.id, message: "x" }, {})).rejects.toThrow(
            "this thread",
        );
    });
});

describe("where it is offered", () => {
    test("on by default where a host runs turns, off when the setting says so", () => {
        expect(threads.isThreadsToolAvailable()).toBe(true);
        settings.threadTools = false;
        expect(threads.isThreadsToolAvailable()).toBe(false);
    });
});
